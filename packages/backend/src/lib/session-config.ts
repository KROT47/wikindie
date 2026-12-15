const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 }

function parseDuration(name: string, fallbackSeconds: number) {
  const raw = process.env[name]?.trim().toLowerCase()
  if (!raw) return fallbackSeconds
  const match = /^(\d+)\s*([smhd]?)$/.exec(raw)
  const seconds = match ? Number(match[1]) * units[match[2] || 's'] : NaN
  if (!Number.isFinite(seconds) || seconds < 60) throw new Error(`${name} must be a duration of at least 1 minute such as 30m, 12h or 7d`)
  return seconds
}

/** Lifetime of a session JWT. OIDC sessions are shorter by default, so a user disabled at the provider loses access soon. */
export const localSessionTtlSeconds = parseDuration('WIKINDIE_SESSION_TTL', 7 * 86400)
export const oidcSessionTtlSeconds = parseDuration('WIKINDIE_OIDC_SESSION_TTL', 12 * 3600)
