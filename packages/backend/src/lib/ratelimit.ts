import type { NextFunction, Request, Response } from 'express'
import { AppError } from './errors.js'

/** Fixed-window per-IP limiter held in memory (valid for the single-container deployment). */
export function ipRateLimit(max: number, windowMs: number, message: string) {
  const hits = new Map<string, { count: number; resetAt: number }>()
  let calls = 0
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now()
    if (++calls % 50 === 0) for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key)
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const current = hits.get(key)
    const entry = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs }
    entry.count += 1
    hits.set(key, entry)
    if (entry.count > max) throw new AppError(429, message)
    next()
  }
}
