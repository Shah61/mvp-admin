import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, setAuth } from './api'

export interface AdminUser {
  id: string
  email: string
  name: string
}

interface Session {
  token: string
  user: AdminUser
  expiresAt: number
}

interface AuthValue {
  session: Session | null
  signIn: (email: string, password: string) => Promise<void>
  signOut: (reason?: string) => void
  /** Why the last session ended (shown on the sign-in screen). */
  notice: string | null
  replaceToken: (token: string) => void
}

const KEY = 'admin.session.v1'
const Ctx = createContext<AuthValue | null>(null)

function load(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null
    if (s && s.expiresAt > Date.now() + 60_000) return s
  } catch {
    /* corrupted: start fresh */
  }
  localStorage.removeItem(KEY)
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    const s = load()
    setAuth(s?.token ?? null)
    return s
  })
  const [notice, setNotice] = useState<string | null>(null)

  const signOut = useCallback((reason?: string) => {
    localStorage.removeItem(KEY)
    setAuth(null)
    setSession(null)
    setNotice(reason ?? null)
  }, [])

  useEffect(() => {
    setAuth(session?.token ?? null, () => signOut('Your session ended. Please sign in again.'))
  }, [session, signOut])

  // Sign out on expiry even if the tab stays open.
  useEffect(() => {
    if (!session) return
    const t = window.setTimeout(() => signOut('Your session ended. Please sign in again.'), Math.max(0, session.expiresAt - Date.now()))
    return () => window.clearTimeout(t)
  }, [session, signOut])

  // Signing out in one tab signs out the others.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return
      const s = load()
      setAuth(s?.token ?? null)
      setSession(s)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await api<{ token: string; user: AdminUser; expiresIn: number }>('/api/auth/login', { body: { email, password } })
    const s: Session = { token: r.token, user: r.user, expiresAt: Date.now() + r.expiresIn * 1000 }
    localStorage.setItem(KEY, JSON.stringify(s))
    setAuth(s.token)
    setNotice(null)
    setSession(s)
  }, [])

  const replaceToken = useCallback((token: string) => {
    setSession((s) => {
      if (!s) return s
      const next = { ...s, token, expiresAt: Date.now() + 12 * 3600_000 }
      localStorage.setItem(KEY, JSON.stringify(next))
      setAuth(token)
      return next
    })
  }, [])

  const value = useMemo(() => ({ session, signIn, signOut, notice, replaceToken }), [session, signIn, signOut, notice, replaceToken])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}
