import * as client from 'openid-client'
import { randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import type { Request, Response } from 'express'
import { oidcConfig } from './config.js'
import { AppError } from './errors.js'
import { roles, sessionSecret, type Role, type SessionUser } from './jwt.js'
import type { OidcConfig } from './oidc-config.js'

const cookieName = 'wikindie_oidc'
const cookiePath = '/api/auth/oidc'
const loginStateTtlSeconds = 10 * 60
const exchangeCodeTtlMs = 60 * 1000
const clockToleranceSeconds = 60

export type OidcErrorCode = 'provider_error' | 'invalid_state' | 'no_role' | 'login_failed' | 'unavailable'

let configuration: client.Configuration | null = null
let discovering: Promise<client.Configuration> | null = null

export function requireOidcConfig(): OidcConfig {
  if (!oidcConfig) throw new AppError(404, 'OIDC is not enabled')
  return oidcConfig
}

/** Discovery is lazy and retried on failure, so an offline provider never blocks startup or local-admin login. */
export async function getConfiguration() {
  const config = requireOidcConfig()
  if (configuration) return configuration
  discovering ??= (async () => {
    const issuerUrl = new URL(config.issuer)
    const found = await client.discovery(
      issuerUrl,
      config.clientId,
      { [client.clockTolerance]: clockToleranceSeconds },
      config.clientSecret ? client.ClientSecretPost(config.clientSecret) : client.None(),
      issuerUrl.protocol === 'http:' ? { execute: [client.allowInsecureRequests] } : undefined,
    )
    configuration = found
    return found
  })().finally(() => {
    discovering = null
  })
  return discovering
}

function secureCookies(config: OidcConfig) {
  return config.redirectUri.startsWith('https:') || process.env.NODE_ENV === 'production'
}

interface LoginState {
  typ: 'oidc-login'
  state: string
  nonce: string
  verifier: string
  returnTo: string
}

/** Only same-app relative paths are accepted, so the login flow cannot be used as an open redirect. */
export function sanitizeReturnTo(value: unknown) {
  if (typeof value !== 'string') return '/'
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\u0000-\u001f]/.test(value)) return '/'
  return value
}

export async function buildLoginRedirect(res: Response, returnTo: unknown) {
  const config = requireOidcConfig()
  const conf = await getConfiguration()
  const verifier = client.randomPKCECodeVerifier()
  const state = client.randomState()
  const nonce = client.randomNonce()
  const payload: LoginState = { typ: 'oidc-login', state, nonce, verifier, returnTo: sanitizeReturnTo(returnTo) }
  const signed = jwt.sign(payload, sessionSecret(), { expiresIn: loginStateTtlSeconds })
  res.cookie(cookieName, signed, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(config),
    path: cookiePath,
    maxAge: loginStateTtlSeconds * 1000,
  })

  return client.buildAuthorizationUrl(conf, {
    redirect_uri: config.redirectUri,
    scope: config.scopes.join(' '),
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
  })
}

function readCookie(req: Request, name: string) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const index = part.indexOf('=')
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim())
  }
  return null
}

export function takeLoginState(req: Request, res: Response): LoginState | null {
  const raw = readCookie(req, cookieName)
  res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', secure: secureCookies(requireOidcConfig()), path: cookiePath })
  if (!raw) return null
  try {
    const payload = jwt.verify(raw, sessionSecret()) as Partial<LoginState>
    if (payload.typ !== 'oidc-login' || !payload.state || !payload.nonce || !payload.verifier) return null
    return payload as LoginState
  } catch {
    return null
  }
}

function lookupClaim(claims: Record<string, unknown>, path: string): unknown {
  if (path in claims) return claims[path]
  let current: unknown = claims
  for (const key of path.split('.')) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

/** Accepts an array of strings, a single string, or an object whose keys are the roles. */
export function claimValues(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[\s,]+/).filter(Boolean)
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  if (value && typeof value === 'object') return Object.keys(value)
  return []
}

export function resolveRole(config: OidcConfig, claims: Record<string, unknown>): Role | null {
  const present = config.rolesClaim ? new Set(claimValues(lookupClaim(claims, config.rolesClaim))) : new Set<string>()
  for (const role of [...roles].reverse()) {
    if (config.roleValues[role].some((value) => present.has(value))) return role
  }
  return config.defaultRole === 'deny' ? null : config.defaultRole
}

export function hasRolesClaim(config: OidcConfig, claims: Record<string, unknown>) {
  return Boolean(config.rolesClaim) && lookupClaim(claims, config.rolesClaim) !== undefined
}

export interface CompletedLogin {
  issuer: string
  sub: string
  email?: string
  preferredUsername?: string
  role: Role
  idToken?: string
}

export async function completeLogin(req: Request, login: LoginState): Promise<CompletedLogin> {
  const config = requireOidcConfig()
  const conf = await getConfiguration()
  const callbackUrl = new URL(config.redirectUri)
  callbackUrl.search = new URL(req.originalUrl, 'http://localhost').search

  const tokens = await client.authorizationCodeGrant(conf, callbackUrl, {
    pkceCodeVerifier: login.verifier,
    expectedState: login.state,
    expectedNonce: login.nonce,
    idTokenExpected: true,
  })
  const idClaims = tokens.claims()
  if (!idClaims) throw new Error('The provider returned no ID token')

  let claims: Record<string, unknown> = { ...idClaims }
  if (config.rolesClaim && !hasRolesClaim(config, claims)) {
    // Many providers keep group/role claims in userinfo only; fall back to it when the ID token lacks them.
    try {
      const info = await client.fetchUserInfo(conf, tokens.access_token, idClaims.sub)
      claims = { ...info, ...claims }
    } catch (error) {
      console.warn('OIDC userinfo request failed:', error instanceof Error ? error.message : error)
    }
  }

  const role = resolveRole(config, claims)
  if (!role) throw new OidcDenied()
  return {
    issuer: config.issuer,
    sub: idClaims.sub,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    preferredUsername: typeof claims.preferred_username === 'string' ? claims.preferred_username : undefined,
    role,
    idToken: tokens.id_token,
  }
}

export class OidcDenied extends Error {}

// Kept in memory only: after a restart logout still works, just without id_token_hint.
const idTokenHints = new Map<string, string>()

export function rememberIdToken(userId: string, idToken?: string) {
  if (idToken) idTokenHints.set(userId, idToken)
}

/** RP-initiated logout URL at the provider, or null when it has no end_session_endpoint. */
export async function buildLogoutUrl(userId: string) {
  const config = requireOidcConfig()
  const hint = idTokenHints.get(userId)
  idTokenHints.delete(userId)
  try {
    const conf = await getConfiguration()
    if (!conf.serverMetadata().end_session_endpoint) return null
    return client.buildEndSessionUrl(conf, {
      post_logout_redirect_uri: config.postLogoutRedirectUri,
      ...(hint ? { id_token_hint: hint } : {}),
    }).href
  } catch (error) {
    console.warn('OIDC logout URL failed:', error instanceof Error ? error.message : error)
    return null
  }
}

interface PendingExchange {
  user: SessionUser
  idToken?: string
  expiresAt: number
}

const pendingExchanges = new Map<string, PendingExchange>()

export function createExchangeCode(user: SessionUser, idToken?: string) {
  const now = Date.now()
  for (const [code, entry] of pendingExchanges) if (entry.expiresAt <= now) pendingExchanges.delete(code)
  const code = randomBytes(32).toString('base64url')
  pendingExchanges.set(code, { user, idToken, expiresAt: now + exchangeCodeTtlMs })
  return code
}

/** One-time: the code is removed on first use, whether or not it had expired. */
export function consumeExchangeCode(code: unknown) {
  if (typeof code !== 'string') return null
  const entry = pendingExchanges.get(code)
  pendingExchanges.delete(code)
  if (!entry || entry.expiresAt <= Date.now()) return null
  return entry
}
