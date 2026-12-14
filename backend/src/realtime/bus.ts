import type { Order, StaffCall } from '@/services/orderTypes'

// Live updates for every open screen (server-sent events). One process, one bus:
// the backend runs as a single instance, so no external broker is needed.

export type BusEvent =
  | { type: 'order'; order: Order }
  | { type: 'staff'; call: StaffCall }
  /** Menu changed. `stock` alone = only counts changed; otherwise reload the menu. */
  | { type: 'catalog'; version: number; stock?: Record<string, number | null> }

export interface Subscriber {
  /** Staff see every order; guests only their own session's. */
  staff: boolean
  sessionId?: string
  send: (e: BusEvent) => void
}

const subs = new Set<Subscriber>()

export function subscribe(s: Subscriber): () => void {
  subs.add(s)
  return () => subs.delete(s)
}

export function publish(e: BusEvent): void {
  for (const s of subs) {
    if (e.type === 'order' && !s.staff && e.order.sessionId !== s.sessionId) continue
    if (e.type === 'staff' && !s.staff && e.call.sessionId !== s.sessionId) continue
    try {
      s.send(e)
    } catch {
      subs.delete(s)
    }
  }
}

export const subscriberCount = () => subs.size
