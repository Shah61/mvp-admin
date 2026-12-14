import type { Context, MiddlewareHandler } from 'hono'
import type { Sql } from '../db/client'
import { ApiError } from '../lib/errors'
import { verifyToken, type Role, type TokenClaims } from './token'

export type AppVars = { user: TokenClaims }

/** Current token version for a signed-in identity (bumped by password changes). */
async function currentVersion(sql: Sql, claims: TokenClaims): Promise<number | null> {
  if (claims.role === 'kitchen') return 1 // the kitchen screen has no PIN
  const [row] = await sql`select token_version from admin_users where id = ${claims.sub}`
  return row ? Number(row.token_version) : null
}

/** Requires a valid admin or kitchen token with one of the given roles. */
export function requireRole(sql: Sql, secret: string, roles: Role[]): MiddlewareHandler<{ Variables: AppVars }> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const claims = token ? verifyToken(token, secret) : null
    if (!claims) throw new ApiError(401, 'unauthorized', 'Please sign in.')
    if (!roles.includes(claims.role)) throw new ApiError(403, 'forbidden', 'You do not have access to this.')
    const v = await currentVersion(sql, claims)
    if (v === null || v !== claims.v) throw new ApiError(401, 'unauthorized', 'Your sign-in has expired. Please sign in again.')
    c.set('user', claims)
    await next()
  }
}

export function clientIp(c: Context): string {
  const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  if (fwd) return fwd
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
  return incoming?.socket?.remoteAddress ?? 'unknown'
}
