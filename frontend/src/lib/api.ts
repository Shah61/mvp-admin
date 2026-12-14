// Every call goes to the one shared backend. In development Vite forwards /api to it;
// in production VITE_API_URL points at the deployed API.
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
export const CUSTOMER_APP_URL = (import.meta.env.VITE_CUSTOMER_APP_URL ?? '').replace(/\/$/, '')
export const apiUrl = (path: string) => `${API_URL}${path}`

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

let token: string | null = null
let onUnauthorized: (() => void) | null = null

export function setAuth(t: string | null, onExpired?: () => void) {
  token = t
  if (onExpired) onUnauthorized = onExpired
}
export const authHeader = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {})

export interface ApiOptions {
  method?: string
  body?: unknown
  /** Raw bytes (photo upload). */
  raw?: Blob
  timeoutMs?: number
}

export async function api<T>(path: string, o: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeader() }
  let body: BodyInit | undefined
  if (o.raw) {
    headers['Content-Type'] = o.raw.type
    body = o.raw
  } else if (o.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(o.body)
  }
  let res: Response
  try {
    res = await fetch(apiUrl(path), {
      method: o.method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      body,
      signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
    })
  } catch (e) {
    throw new ApiError(0, 'network', (e as Error).name === 'TimeoutError' ? 'The server took too long to answer. It may be waking up — try again in a moment.' : 'Could not reach the server. Check your connection.')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    if (res.status === 401 && token && path !== '/api/auth/login') onUnauthorized?.()
    const { error, message, ...rest } = data
    throw new ApiError(res.status, typeof error === 'string' ? error : 'error', typeof message === 'string' ? message : `Request failed (${res.status})`, rest)
  }
  return data as T
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')
