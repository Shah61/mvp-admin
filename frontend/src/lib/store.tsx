import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CatalogData, Product } from '@/data/types'
import type { Order } from '@/services/orderTypes'
import { patchStock, setCatalog } from '@/data/menu'
import { api } from './api'
import { openLiveStream, type LiveStatus } from './live'
import { useAuth } from './auth'

type OrderListener = (o: Order) => void

interface StoreValue {
  catalog: CatalogData | null
  loadError: string | null
  live: LiveStatus
  reload: () => Promise<void>
  /** Apply a product the server just returned, without waiting for the live event. */
  putProduct: (p: Product) => void
  onOrder: (fn: OrderListener) => () => void
  /** Bumps when orders change (for the sidebar badge). */
  newOrders: number
}

const Ctx = createContext<StoreValue | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const { signOut } = useAuth()
  const [catalog, setData] = useState<CatalogData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [live, setLive] = useState<LiveStatus>('connecting')
  const [newOrders, setNewOrders] = useState(0)
  const listeners = useRef(new Set<OrderListener>())
  const loading = useRef<Promise<void> | null>(null)

  const reload = useCallback(() => {
    loading.current ??= api<CatalogData>('/api/admin/catalog', { timeoutMs: 75_000 })
      .then((d) => {
        setCatalog(d, true)
        setData(d)
        setLoadError(null)
      })
      .catch((e: Error) => setLoadError(e.message))
      .finally(() => (loading.current = null))
    return loading.current
  }, [])

  const refreshCount = useCallback(() => {
    api<{ orders: Order[] }>('/api/admin/orders?status=new&limit=100')
      .then((r) => setNewOrders(r.orders.length))
      .catch(() => {})
  }, [])

  useEffect(() => {
    void reload()
    refreshCount()
    return openLiveStream({
      path: '/api/staff/events',
      onStatus: setLive,
      onOpen: () => {
        void reload()
        refreshCount()
      },
      onUnauthorized: () => signOut('Your session ended. Please sign in again.'),
      onEvent: (type, data) => {
        if (type === 'catalog') {
          const e = data as { version: number; stock?: Record<string, number | null> }
          if (e.stock) {
            patchStock(e.stock, e.version)
            setData((d) =>
              d ? { ...d, version: e.version, products: d.products.map((p) => (p.id in e.stock! ? { ...p, stock: e.stock![p.id] } : p)) } : d,
            )
          } else void reload()
        } else if (type === 'order') {
          const o = (data as { order: Order }).order
          for (const fn of listeners.current) fn(o)
          refreshCount()
        }
      },
    })
  }, [reload, refreshCount, signOut])

  const putProduct = useCallback((p: Product) => {
    setData((d) => {
      if (!d) return d
      const exists = d.products.some((x) => x.id === p.id)
      return { ...d, products: exists ? d.products.map((x) => (x.id === p.id ? p : x)) : [...d.products, p] }
    })
  }, [])

  const onOrder = useCallback((fn: OrderListener) => {
    listeners.current.add(fn)
    return () => void listeners.current.delete(fn)
  }, [])

  const value = useMemo(() => ({ catalog, loadError, live, reload, putProduct, onOrder, newOrders }), [catalog, loadError, live, reload, putProduct, onOrder, newOrders])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore(): StoreValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}

/** Products the owner manages (removed items are hidden). */
export const activeProducts = (c: CatalogData) => c.products.filter((p) => !p.archived)
export const activeModifiers = (c: CatalogData) => c.modifiers.filter((m) => m.active !== false)
