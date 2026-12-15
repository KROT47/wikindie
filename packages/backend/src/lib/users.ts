import argon2 from 'argon2'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { downgradeApiKeysForUser, revokeApiKeysForUser } from './apikeys.js'
import { AppError, notFound } from './errors.js'
import { safePath } from './files.js'
import { isRole, type Role } from './jwt.js'

export interface StoredUser {
  id: string
  username: string
  /** Absent for OIDC users, who have no password. */
  passwordHash?: string
  /** Missing means 'local' so older users.json files keep working. */
  auth?: 'local' | 'oidc'
  oidc?: OidcIdentity
  role: Role
  /** Bumped on logout to revoke every session JWT issued before. Missing means 0. */
  sessionVersion?: number
  createdAt: string
  updatedAt: string
}

export interface OidcIdentity {
  issuer: string
  sub: string
  email?: string
}

export function isLocalUser(user: StoredUser) {
  return user.auth !== 'oidc'
}

export type PublicUser = Omit<StoredUser, 'passwordHash' | 'auth' | 'sessionVersion'> & { auth: 'local' | 'oidc' }

interface UsersFile {
  version: 1
  users: StoredUser[]
}

let usersStore: UsersFile | null = null
let usersWriteLock: Promise<unknown> = Promise.resolve()

function usersPath() {
  return safePath('.wikindie/users.json')
}

function publicUser(user: StoredUser): PublicUser {
  const { passwordHash: _passwordHash, sessionVersion: _sessionVersion, auth, ...safeUser } = user
  return { ...safeUser, auth: auth ?? 'local' }
}

function isOidcIdentity(value: unknown): value is OidcIdentity {
  if (!value || typeof value !== 'object') return false
  const { issuer, sub, email } = value as Record<string, unknown>
  return typeof issuer === 'string' && typeof sub === 'string' && (email === undefined || typeof email === 'string')
}

function localAdminCount(store: UsersFile) {
  return store.users.filter((item) => item.role === 'admin' && isLocalUser(item)).length
}

function ensureUsersFile(value: unknown): UsersFile {
  if (!value || typeof value !== 'object') throw new Error('Invalid users.json')
  const users = (value as { users?: unknown }).users
  if (!Array.isArray(users)) throw new Error('Invalid users.json')
  for (const user of users) {
    if (!user || typeof user !== 'object') throw new Error('Invalid users.json')
    const candidate = user as Record<string, unknown>
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.username !== 'string' ||
      (candidate.auth !== undefined && candidate.auth !== 'local' && candidate.auth !== 'oidc') ||
      (candidate.auth === 'oidc'
        ? !isOidcIdentity(candidate.oidc)
        : typeof candidate.passwordHash !== 'string') ||
      !isRole(candidate.role) ||
      typeof candidate.createdAt !== 'string' ||
      typeof candidate.updatedAt !== 'string'
    ) {
      throw new Error('Invalid users.json')
    }
  }

  return { version: 1, users: users as StoredUser[] }
}

async function loadUsersFile() {
  const raw = await fs.readFile(usersPath(), 'utf8')
  return ensureUsersFile(JSON.parse(raw))
}

async function loadUsersStore() {
  if (usersStore) return usersStore
  usersStore = await loadUsersFile()
  return usersStore
}

async function saveUsersStore(store: UsersFile) {
  const fullPath = usersPath()
  await fs.mkdir(path.dirname(fullPath), { recursive: true })
  await fs.writeFile(fullPath, JSON.stringify(store, null, 2) + '\n', 'utf8')
  usersStore = store
}

async function withUsersWriteLock<T>(fn: () => Promise<T>) {
  const run = usersWriteLock.catch(() => undefined).then(fn)
  usersWriteLock = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function configuredAdminCredentials() {
  const configured = process.env.WIKINDIE_USER
  if (!configured) return null

  const separator = configured.indexOf(':')
  if (separator <= 0) throw new Error('WIKINDIE_USER must use username:password format')
  return [configured.slice(0, separator), configured.slice(separator + 1)] as const
}

async function createInitialAdmin(username: string, password: string) {
  const now = new Date().toISOString()
  const user: StoredUser = {
    id: randomUUID(),
    username,
    passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
    role: 'admin',
    createdAt: now,
    updatedAt: now,
  }
  await saveUsersStore({ version: 1, users: [user] })
}

export async function initUserStore() {
  try {
    usersStore = await loadUsersFile()
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const configured = configuredAdminCredentials()
  if (configured) {
    await createInitialAdmin(configured[0], configured[1])
    return
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('WIKINDIE_USER is required in production until users.json exists')
  }

  await createInitialAdmin('dev', 'dev')
}

export async function findUserByUsername(username: string) {
  const normalized = username.trim().toLowerCase()
  const store = await loadUsersStore()
  return store.users.find((user) => user.username.toLowerCase() === normalized) ?? null
}

export async function findUserById(id: string) {
  const store = await loadUsersStore()
  return store.users.find((user) => user.id === id) ?? null
}

export async function findUserByOidc(issuer: string, sub: string) {
  const store = await loadUsersStore()
  return store.users.find((user) => user.auth === 'oidc' && user.oidc?.issuer === issuer && user.oidc.sub === sub) ?? null
}

export interface OidcProfile {
  issuer: string
  sub: string
  email?: string
  preferredUsername?: string
  role: Role
}

/**
 * Finds the user for issuer + sub (never by email or username) or creates one, and
 * writes the role computed from the provider's claims. Lowering a role also lowers the
 * user's API keys.
 */
export async function upsertOidcUser(profile: OidcProfile) {
  return withUsersWriteLock(async () => {
    const store = await loadUsersStore()
    const now = new Date().toISOString()
    const existing = store.users.find(
      (user) => user.auth === 'oidc' && user.oidc?.issuer === profile.issuer && user.oidc.sub === profile.sub,
    )

    if (existing) {
      const email = profile.email ?? existing.oidc?.email
      const changed = existing.role !== profile.role || existing.oidc?.email !== email
      if (!changed) return existing
      const updated: StoredUser = {
        ...existing,
        role: profile.role,
        oidc: { issuer: profile.issuer, sub: profile.sub, ...(email ? { email } : {}) },
        updatedAt: now,
      }
      await saveUsersStore({ ...store, users: store.users.map((item) => (item.id === existing.id ? updated : item)) })
      if (existing.role !== profile.role) await downgradeApiKeysForUser(existing.id, profile.role)
      return updated
    }

    const base = (profile.preferredUsername || profile.email || profile.sub).trim() || profile.sub
    const taken = new Set(store.users.map((user) => user.username.toLowerCase()))
    let username = base
    for (let n = 2; taken.has(username.toLowerCase()); n += 1) username = `${base}-${n}`

    const user: StoredUser = {
      id: randomUUID(),
      username,
      auth: 'oidc',
      oidc: { issuer: profile.issuer, sub: profile.sub, ...(profile.email ? { email: profile.email } : {}) },
      role: profile.role,
      createdAt: now,
      updatedAt: now,
    }
    await saveUsersStore({ ...store, users: [...store.users, user] })
    return user
  })
}

export async function bumpSessionVersion(id: string) {
  return withUsersWriteLock(async () => {
    const store = await loadUsersStore()
    const user = store.users.find((item) => item.id === id)
    if (!user) throw notFound('User not found')
    const updated = { ...user, sessionVersion: (user.sessionVersion ?? 0) + 1 }
    await saveUsersStore({ ...store, users: store.users.map((item) => (item.id === id ? updated : item)) })
  })
}

export async function listUsers() {
  const store = await loadUsersStore()
  return store.users.map(publicUser)
}

export async function createUser(username: string, password: string, role: Role) {
  return withUsersWriteLock(async () => {
    const cleanUsername = username.trim()
    if (!cleanUsername) throw new AppError(400, 'Username is required')
    if (!password) throw new AppError(400, 'Password is required')

    const store = await loadUsersStore()
    if (store.users.some((user) => user.username.toLowerCase() === cleanUsername.toLowerCase())) {
      throw new AppError(409, 'Username already exists')
    }

    const now = new Date().toISOString()
    const user: StoredUser = {
      id: randomUUID(),
      username: cleanUsername,
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      role,
      createdAt: now,
      updatedAt: now,
    }
    await saveUsersStore({ ...store, users: [...store.users, user] })
    return publicUser(user)
  })
}

export async function updateUserRole(id: string, role: Role) {
  return withUsersWriteLock(async () => {
    const store = await loadUsersStore()
    const user = store.users.find((item) => item.id === id)
    if (!user) throw notFound('User not found')
    if (!isLocalUser(user)) throw new AppError(400, 'The role of an SSO user comes from the identity provider')
    if (user.role === 'admin' && role !== 'admin' && localAdminCount(store) <= 1) {
      throw new AppError(400, 'Cannot demote the last local admin user')
    }

    const updated = { ...user, role, updatedAt: new Date().toISOString() }
    await saveUsersStore({ ...store, users: store.users.map((item) => (item.id === id ? updated : item)) })
    await downgradeApiKeysForUser(id, role)
    return publicUser(updated)
  })
}

export async function deleteUser(id: string) {
  return withUsersWriteLock(async () => {
    const store = await loadUsersStore()
    const user = store.users.find((item) => item.id === id)
    if (!user) throw notFound('User not found')
    if (user.role === 'admin' && isLocalUser(user) && localAdminCount(store) <= 1) {
      throw new AppError(400, 'Cannot delete the last local admin user')
    }

    await saveUsersStore({ ...store, users: store.users.filter((item) => item.id !== id) })
    await revokeApiKeysForUser(id)
  })
}

export async function verifyPassword(user: StoredUser, password: string) {
  if (!user.passwordHash || !isLocalUser(user)) return false
  return argon2.verify(user.passwordHash, password)
}

export async function changeUserPassword(id: string, newPassword: string) {
  return withUsersWriteLock(async () => {
    const store = await loadUsersStore()
    const user = store.users.find((item) => item.id === id)
    if (!user) throw notFound('User not found')
    if (!isLocalUser(user)) throw new AppError(400, 'SSO users have no password')

    const updated = {
      ...user,
      passwordHash: await argon2.hash(newPassword, { type: argon2.argon2id }),
      updatedAt: new Date().toISOString(),
    }
    await saveUsersStore({ ...store, users: store.users.map((item) => (item.id === id ? updated : item)) })
    return publicUser(updated)
  })
}
