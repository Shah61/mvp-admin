import type { Lang, LineItem } from '@/data/types'

export type OrderStatus = 'new' | 'preparing' | 'ready' | 'completed' | 'cancelled'

export const STATUS_FLOW: OrderStatus[] = ['new', 'preparing', 'ready', 'completed']

export interface AmendmentLine {
  kind: 'added' | 'removed' | 'changed'
  text: string
}

export interface Amendment {
  at: number
  lines: AmendmentLine[]
  acknowledged: boolean
}

export interface Order {
  id: string
  number: string
  table: string
  sessionId: string
  lines: LineItem[]
  note?: string
  total: number
  status: OrderStatus
  createdAt: number
  updatedAt: number
  statusAt: Partial<Record<OrderStatus, number>>
  lang: Lang
  amendments: Amendment[]
  cancelAcknowledged?: boolean
  payment?: Payment
  deals?: OrderDeal[]
  /** Kitchen-side checklist of finished line ids. */
  checked: string[]
  /** "guest", or the staff member who cancelled. */
  cancelledBy?: string
  /** Stock was given back when the order was cancelled. */
  restocked?: boolean
}

export interface StaffCall {
  id: string
  table: string
  sessionId?: string
  at: number
  reason?: string
  acknowledged: boolean
  ackAt?: number
}

export type PayMethod = 'duitnow' | 'card' | 'ewallet'

/** Mock payment, taken before the order reaches the kitchen. */
export interface Payment {
  method: PayMethod
  amount: number
  paidAt: number
  ref: string
}

export interface OrderDraft {
  table: string
  sessionId: string
  lines: LineItem[]
  note?: string
  lang: Lang
  payment?: Payment
  deals?: OrderDeal[]
  /** Same reference on a retry: the server returns the order it already made. */
  clientRef?: string
}

/** A deal the guest accepted, as sent to the kitchen. */
export interface OrderDeal {
  dealId: string
  name: string
  saving: number
  lineIds: string[]
}

export interface OrderDb {
  orders: Order[]
  staffCalls: StaffCall[]
  counter: number
  /** Demo switch: make the next submit fail to show the error state. */
  failNextSubmit?: boolean
  /** False until the first full load from the server: what arrives then is not "new". */
  loaded?: boolean
}

export interface StockShortage {
  productId: string
  name: string
  need: number
  left: number
}

export class OrderError extends Error {
  code: 'too_late' | 'not_found' | 'network' | 'out_of_stock' | 'price_changed' | 'unknown_item' | 'unauthorized'
  /** out_of_stock: what ran short. */
  items?: StockShortage[]
  /** price_changed: the total the server worked out. */
  total?: number
  constructor(code: OrderError['code'], message: string, extra: { items?: StockShortage[]; total?: number } = {}) {
    super(message)
    this.code = code
    this.items = extra.items
    this.total = extra.total
  }
}

/**
 * Anything that can store and sync orders. The MVP ships a localStorage +
 * BroadcastChannel implementation; a real deployment would implement this
 * against a REST/WebSocket API, Firestore, Supabase, etc.
 */
export interface OrderService {
  read(): OrderDb
  subscribe(listener: (db: OrderDb) => void): () => void
  submit(draft: OrderDraft): Promise<Order>
  amend(orderId: string, lines: OrderDraft['lines'], note?: string): Promise<Order>
  cancel(orderId: string): Promise<Order>
  setStatus(orderId: string, status: OrderStatus): void
  acknowledgeAmendments(orderId: string): void
  acknowledgeCancel(orderId: string): void
  toggleChecked(orderId: string, lineId: string): void
  callStaff(table: string, sessionId?: string, reason?: string): Promise<StaffCall>
  acknowledgeStaff(callId: string): void
  setFailNextSubmit(on: boolean): void
  reset(seed?: boolean): void
}
