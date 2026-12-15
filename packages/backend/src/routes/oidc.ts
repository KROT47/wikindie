import { Router } from 'express'
import { AppError } from '../lib/errors.js'
import { signSession } from '../lib/jwt.js'
import { oidcSessionTtlSeconds } from '../lib/session-config.js'
import {
  buildLoginRedirect,
  completeLogin,
  consumeExchangeCode,
  createExchangeCode,
  OidcDenied,
  rememberIdToken,
  requireOidcConfig,
  sanitizeReturnTo,
  takeLoginState,
  type OidcErrorCode,
} from '../lib/oidc.js'
import { ipRateLimit } from '../lib/ratelimit.js'
import { findUserById, upsertOidcUser } from '../lib/users.js'

export const oidcRouter = Router()

const limit = ipRateLimit(30, 15 * 60 * 1000, 'Too many sign-in attempts. Try again later.')

function failure(code: OidcErrorCode) {
  return `/login?oidcError=${code}`
}

oidcRouter.get('/login', limit, async (req, res) => {
  requireOidcConfig()
  try {
    res.redirect(302, (await buildLoginRedirect(res, req.query.returnTo)).href)
  } catch (error) {
    console.error('OIDC login start failed:', error instanceof Error ? error.message : error)
    res.redirect(302, failure('unavailable'))
  }
})

oidcRouter.get('/callback', limit, async (req, res) => {
  requireOidcConfig()
  const login = takeLoginState(req, res)
  if (!login) return res.redirect(302, failure('invalid_state'))
  if (typeof req.query.error === 'string') return res.redirect(302, failure('provider_error'))

  try {
    const result = await completeLogin(req, login)
    const user = await upsertOidcUser(result)
    const code = createExchangeCode({ id: user.id, username: user.username, role: user.role }, result.idToken)
    res.redirect(302, `/login/callback?code=${encodeURIComponent(code)}&returnTo=${encodeURIComponent(sanitizeReturnTo(login.returnTo))}`)
  } catch (error) {
    if (error instanceof OidcDenied) return res.redirect(302, failure('no_role'))
    console.warn('OIDC callback failed:', error instanceof Error ? error.message : error)
    res.redirect(302, failure('login_failed'))
  }
})

oidcRouter.post('/exchange', limit, async (req, res) => {
  requireOidcConfig()
  const entry = consumeExchangeCode((req.body as { code?: unknown } | undefined)?.code)
  if (!entry) throw new AppError(400, 'Invalid or expired sign-in code')
  const stored = await findUserById(entry.user.id)
  if (!stored) throw new AppError(400, 'Invalid or expired sign-in code')
  rememberIdToken(stored.id, entry.idToken)
  res.json({
    token: signSession(entry.user, { ttlSeconds: oidcSessionTtlSeconds, sessionVersion: stored.sessionVersion }),
    user: entry.user,
  })
})
