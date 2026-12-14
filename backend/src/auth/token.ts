import { createHmac, timingSafeEqual } from 'node:crypto'

export type Role = 'admin' | 'kitchen'

export interface TokenClaims {
  /** Admin user id, or "kitchen" for a kitchen device. */
  sub: string
  role: Role
  name: string
  /** Version stamp: changing a password signs every old token out. */
  v: number
  exp: number
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')

export function signToken(claims: Omit<TokenClaims, 'exp'>, secret: string, ttlSeconds: number): string {
  const body = b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ttlSeconds }))
  const sig = b64(createHmac('sha256', secret).update(body).digest())
  return `${body}.${sig}`
}

export function verifyToken(token: string, secret: string): TokenClaims | null {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const want = createHmac('sha256', secret).update(body).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenClaims
    if (typeof claims.exp !== 'number' || claims.exp < Date.now() / 1000) return null
    if (claims.role !== 'admin' && claims.role !== 'kitchen') return null
    return claims
  } catch {
    return null
  }
}
