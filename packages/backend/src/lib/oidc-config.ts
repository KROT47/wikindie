import { isRole, type Role } from './jwt.js'

export type PasswordLoginMode = 'on' | 'admin-only'
export type OidcDefaultRole = 'deny' | Role

export interface OidcConfig {
  issuer: string
  clientId: string
  /** Absent for a public client (authorization code + PKCE only). */
  clientSecret?: string
  redirectUri: string
  scopes: string[]
  rolesClaim: string
  roleValues: Record<Role, string[]>
  defaultRole: OidcDefaultRole
  buttonLabel: string
  postLogoutRedirectUri: string
}

function env(name: string) {
  return process.env[name]?.trim() ?? ''
}

function listEnv(name: string) {
  return env(name)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

/**
 * Parses and validates OIDC settings from the environment. Returns null when OIDC is
 * not configured at all, and throws a readable error when the configuration is partial
 * or inconsistent so the server fails at startup instead of at the first login.
 */
export function parseOidcConfig(): OidcConfig | null {
  const issuer = env('WIKINDIE_OIDC_ISSUER')
  const clientId = env('WIKINDIE_OIDC_CLIENT_ID')
  const anyOidcVar = Object.keys(process.env).some((key) => key.startsWith('WIKINDIE_OIDC_') && env(key))
  if (!issuer && !clientId) {
    if (anyOidcVar) {
      throw new Error('OIDC is partially configured: set both WIKINDIE_OIDC_ISSUER and WIKINDIE_OIDC_CLIENT_ID, or remove the WIKINDIE_OIDC_* variables')
    }
    return null
  }
  if (!issuer) throw new Error('WIKINDIE_OIDC_ISSUER is required when WIKINDIE_OIDC_CLIENT_ID is set')
  if (!clientId) throw new Error('WIKINDIE_OIDC_CLIENT_ID is required when WIKINDIE_OIDC_ISSUER is set')

  let issuerUrl: URL
  try {
    issuerUrl = new URL(issuer)
  } catch {
    throw new Error('WIKINDIE_OIDC_ISSUER must be an absolute URL')
  }
  if (issuerUrl.protocol !== 'https:' && issuerUrl.protocol !== 'http:') {
    throw new Error('WIKINDIE_OIDC_ISSUER must be an http(s) URL')
  }

  let redirectUri = env('WIKINDIE_OIDC_REDIRECT_URI')
  if (!redirectUri) {
    const publicUrl = env('WIKINDIE_PUBLIC_URL')
    if (!publicUrl) throw new Error('Set WIKINDIE_OIDC_REDIRECT_URI or WIKINDIE_PUBLIC_URL for OIDC')
    redirectUri = `${publicUrl.replace(/\/+$/, '')}/api/auth/oidc/callback`
  }
  try {
    new URL(redirectUri)
  } catch {
    throw new Error('The OIDC redirect URI must be an absolute URL')
  }

  const scopes = (env('WIKINDIE_OIDC_SCOPES') || 'openid profile email').split(/[\s,]+/).filter(Boolean)
  if (!scopes.includes('openid')) throw new Error('WIKINDIE_OIDC_SCOPES must include "openid"')

  const defaultRoleRaw = (env('WIKINDIE_OIDC_DEFAULT_ROLE') || 'deny').toLowerCase()
  if (defaultRoleRaw !== 'deny' && !isRole(defaultRoleRaw)) {
    throw new Error('WIKINDIE_OIDC_DEFAULT_ROLE must be deny, readonly, editor or admin')
  }
  if (defaultRoleRaw === 'admin') {
    throw new Error('WIKINDIE_OIDC_DEFAULT_ROLE must not be admin: grant admin through explicit claim values')
  }
  const defaultRole = defaultRoleRaw as OidcDefaultRole

  const rolesClaim = env('WIKINDIE_OIDC_ROLES_CLAIM')
  const roleValues: Record<Role, string[]> = {
    admin: listEnv('WIKINDIE_OIDC_ADMIN_VALUES'),
    editor: listEnv('WIKINDIE_OIDC_EDITOR_VALUES'),
    readonly: listEnv('WIKINDIE_OIDC_READONLY_VALUES'),
  }
  const hasMapping = Object.values(roleValues).some((values) => values.length > 0)
  if (rolesClaim && !hasMapping && defaultRole === 'deny') {
    throw new Error('WIKINDIE_OIDC_ROLES_CLAIM is set but no WIKINDIE_OIDC_*_VALUES map to a role, so nobody could sign in')
  }
  if (!rolesClaim && hasMapping) {
    throw new Error('WIKINDIE_OIDC_*_VALUES require WIKINDIE_OIDC_ROLES_CLAIM')
  }
  if (!rolesClaim && defaultRole === 'deny') {
    throw new Error('Set WIKINDIE_OIDC_ROLES_CLAIM with role values, or WIKINDIE_OIDC_DEFAULT_ROLE=readonly|editor, otherwise nobody could sign in')
  }

  return {
    issuer,
    clientId,
    clientSecret: env('WIKINDIE_OIDC_CLIENT_SECRET') || undefined,
    redirectUri,
    scopes,
    rolesClaim,
    roleValues,
    defaultRole,
    buttonLabel: env('WIKINDIE_OIDC_BUTTON_LABEL') || 'Sign in with SSO',
    postLogoutRedirectUri: env('WIKINDIE_OIDC_POST_LOGOUT_URI') || `${new URL(redirectUri).origin}/login`,
  }
}

export function parsePasswordLoginMode(oidcEnabled: boolean): PasswordLoginMode {
  const raw = env('WIKINDIE_PASSWORD_LOGIN').toLowerCase()
  if (!raw) return oidcEnabled ? 'admin-only' : 'on'
  if (raw !== 'on' && raw !== 'admin-only') throw new Error('WIKINDIE_PASSWORD_LOGIN must be "on" or "admin-only"')
  if (raw === 'admin-only' && !oidcEnabled) return 'on'
  return raw
}

export function describeOidcMapping(config: OidcConfig) {
  const parts = (['admin', 'editor', 'readonly'] as const).map((role) => `${role}=[${config.roleValues[role].join(', ')}]`)
  return `claim="${config.rolesClaim || '(none)'}" ${parts.join(' ')} default=${config.defaultRole}`
}
