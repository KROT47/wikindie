import jwt from 'jsonwebtoken'

export const roles = ['admin', 'editor', 'readonly'] as const
export type Role = (typeof roles)[number]

const roleRank = {
  readonly: 0,
  editor: 1,
  admin: 2,
} satisfies Record<Role, number>

export function sessionSecret() {
  const configured = process.env.JWT_SECRET
  if (configured) return configured
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production')
  return 'dev-secret-change-me'
}

export interface SessionUser {
  id: string
  username: string
  role: Role
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (roles as readonly string[]).includes(value)
}

export function roleExceeds(role: Role, maxRole: Role) {
  return roleRank[role] > roleRank[maxRole]
}

export function capRole(role: Role, maxRole: Role) {
  return roleExceeds(role, maxRole) ? maxRole : role
}

export interface SessionOptions {
  ttlSeconds: number
  /** Matches the user's sessionVersion in users.json; bumping it there revokes the token. */
  sessionVersion?: number
}

export function signSession(user: SessionUser, options: SessionOptions) {
  return jwt.sign({ ...user, sv: options.sessionVersion ?? 0 }, sessionSecret(), { expiresIn: options.ttlSeconds })
}

export function verifySession(token: string): SessionUser & { sessionVersion: number } {
  const payload = jwt.verify(token, sessionSecret())
  if (!payload || typeof payload !== 'object') throw new Error('Invalid session payload')

  const { id, username, role, sv } = payload as Record<string, unknown>
  if (typeof id !== 'string' || typeof username !== 'string' || !isRole(role)) {
    throw new Error('Invalid session payload')
  }

  return { id, username, role, sessionVersion: typeof sv === 'number' ? sv : 0 }
}
