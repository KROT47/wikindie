import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { safeInternalReturnPath } from '../lib/paths'
import { useAuthStore } from '../lib/store'

// The one-time code can be redeemed only once, so React StrictMode's double effect must share one request.
const inflight = new Map<string, ReturnType<typeof api.oidcExchange>>()

export function LoginCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const setSession = useAuthStore((state) => state.setSession)
  const [error, setError] = useState('')
  const code = params.get('code')
  const returnTo = safeInternalReturnPath(params.get('returnTo'))

  useEffect(() => {
    if (!code) {
      setError('The sign-in link is incomplete.')
      return
    }
    let request = inflight.get(code)
    if (!request) {
      request = api.oidcExchange(code)
      inflight.set(code, request)
    }
    let cancelled = false
    request
      .then((session) => {
        if (cancelled) return
        setSession(session.token, session.user.username, session.user.role, 'oidc')
        navigate(returnTo, { replace: true })
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Sign-in failed.')
      })
    return () => {
      cancelled = true
    }
  }, [code, navigate, returnTo, setSession])

  return (
    <main className="grid min-h-screen place-items-center bg-body px-4 text-text">
      {error ? (
        <div className="max-w-md text-center">
          <p className="text-sm text-danger">{error}</p>
          <Link className="mt-3 inline-block text-sm font-medium text-accent hover:opacity-80" to="/login">
            Back to sign in
          </Link>
        </div>
      ) : (
        <p className="text-sm text-text-muted">Signing you in...</p>
      )}
    </main>
  )
}
