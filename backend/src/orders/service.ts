import { z } from 'zod'
import { PRODUCT_MAP } from '@/data/menu'
import { LANGS, type AppliedDeal, type Lang, type LineItem } from '@/data/types'
import { DEAL_MAP, activeDeals } from '@/lib/deals'
import { diffForKitchen } from '@/lib/orderDiff'
import { linesTotal, normaliseLine, round, unitPrice } from '@/lib/pricing'
import { isOrderable, stockNeeds } from '@/lib/stock'
import type { Amendment, Order, OrderDeal, OrderStatus, PayMethod, StaffCall } from '@/services/orderTypes'
import type { Sql, Tx } from '../db/client'
import { bumpVersion, type CatalogStore } from '../catalog/store'
import { ApiError, badRequest, conflict, notFound } from '../lib/errors'
import { newId } from '../lib/ids'
import { publish } from '../realtime/bus'

// Orders and stock. Prices and totals are always worked out here from the
// database menu, never taken from the browser. Stock changes run inside one
// transaction with row locks, so two guests can't both buy the last portion.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

const ms = (d: unknown) => (d instanceof Date ? d.getTime() : Number(d))

export function rowToOrder(r: Row): Order {
  return {
    id: r.id,
    number: r.number,
    table: r.table_no,
    sessionId: r.session_id,
    lines: r.lines,
    note: r.note ?? undefined,
    total: Number(r.total),
    status: r.status,
    createdAt: ms(r.created_at),
    updatedAt: ms(r.updated_at),
    statusAt: r.status_at ?? {},
    lang: r.lang,
    amendments: r.amendments ?? [],
    cancelAcknowledged: r.cancel_acknowledged ?? undefined,
    payment: r.payment ?? undefined,
    deals: r.deals ?? undefined,
    checked: r.checked ?? [],
    cancelledBy: r.cancelled_by ?? undefined,
    restocked: r.restocked ?? false,
  } as Order
}

const rowToCall = (r: Row): StaffCall => ({
  id: r.id,
  table: r.table_no,
  sessionId: r.session_id ?? undefined,
  at: ms(r.created_at),
  reason: r.reason ?? undefined,
  acknowledged: r.acknowledged,
  ackAt: r.ack_at ? ms(r.ack_at) : undefined,
})

// ───────── Input validation ─────────

const id40 = z.string().trim().min(1).max(40)
export const LineInput = z.object({
  id: id40,
  productId: z.string().min(1).max(60),
  qty: z.number().int().min(1).max(50),
  mode: z.enum(['alacarte', 'meal']).default('alacarte'),
  size: z.enum(['M', 'L']).optional(),
  drinkId: z.string().max(60).optional(),
  sideId: z.string().max(60).optional(),
  flavour: z.string().max(40).optional(),
  modifiers: z.array(z.string().max(40)).max(12).default([]),
  note: z.string().trim().max(120).optional(),
})

export const SessionId = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/, 'Invalid guest session')
export const TableNo = z.string().trim().regex(/^[A-Za-z0-9-]{1,8}$/, 'Invalid table')

export const NewOrderInput = z.object({
  table: TableNo,
  sessionId: SessionId,
  lines: z.array(LineInput).min(1).max(30),
  note: z.string().trim().max(200).optional(),
  lang: z.enum(LANGS as [Lang, ...Lang[]]).default('en'),
  payment: z.object({ method: z.enum(['duitnow', 'card', 'ewallet']) }).optional(),
  deals: z.array(z.object({ dealId: z.string().max(80), lineIds: z.array(id40).max(30) })).max(10).default([]),
  /** What the guest saw. If the server's total differs (a price changed), the order is refused with the new total. */
  expectedTotal: z.number().min(0).max(100000).optional(),
  /** The guest app's reference for this checkout. Sent again on a retry, it returns the order already made. */
  clientRef: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).optional(),
})
export type NewOrder = z.infer<typeof NewOrderInput>

export const AmendInput = z.object({
  lines: z.array(LineInput).min(1).max(30),
  note: z.string().trim().max(200).optional(),
  expectedTotal: z.number().min(0).max(100000).optional(),
})

/** Rebuilds lines against the live menu and rejects anything a guest can't order. */
function checkLines(raw: z.infer<typeof LineInput>[]): LineItem[] {
  const seen = new Set<string>()
  const lines: LineItem[] = []
  for (const r of raw) {
    if (seen.has(r.id)) throw badRequest(`Duplicate line id ${r.id}`)
    seen.add(r.id)
    const p = PRODUCT_MAP[r.productId]
    if (!p || p.archived) throw new ApiError(422, 'unknown_item', `Unknown menu item: ${r.productId}`, { productId: r.productId })
    const line = normaliseLine({ ...r, unitPrice: undefined, modifiers: [...r.modifiers] })
    delete line.unitPrice
    lines.push(line)
  }
  return lines
}

function unavailable(lines: LineItem[]): { productId: string; name: string; need: number; left: number }[] {
  const out: { productId: string; name: string; need: number; left: number }[] = []
  for (const [id, need] of stockNeeds(lines)) {
    if (!isOrderable(PRODUCT_MAP[id])) out.push({ productId: id, name: PRODUCT_MAP[id]?.name ?? id, need, left: 0 })
  }
  return out
}

/** Accepted deals that still fit these lines, with what they really save. */
function checkedDeals(lines: LineItem[], claimed: AppliedDeal[]): OrderDeal[] {
  const valid = claimed.filter((d) => DEAL_MAP[d.dealId])
  return activeDeals(lines, valid).fits.map((f) => ({ dealId: f.deal.id, name: DEAL_MAP[f.deal.id].name, saving: f.saving, lineIds: f.lineIds }))
}

const totalOf = (lines: LineItem[], deals: OrderDeal[]) => round(linesTotal(lines) - deals.reduce((n, d) => n + d.saving, 0))

interface StockRow {
  id: string
  name: string
  stock: number | null
  status: string
  archived: boolean
}

/**
 * Applies stock changes for the given per-product deltas (negative = take, positive = give back).
 * Locks the product rows in id order (no deadlocks between concurrent orders) and checks
 * availability with the locked, current values. Returns new counts for tracked items.
 */
async function moveStock(tx: Tx, deltas: Map<string, number>, reason: string, orderId: string, actor: string, checkTaken: boolean): Promise<Record<string, number | null>> {
  const ids = [...deltas.keys()].filter((id) => deltas.get(id) !== 0).sort()
  if (!ids.length) return {}
  const rows = await tx<StockRow[]>`select id, name, stock, status, archived from products where id = any(${ids}) order by id for update`
  const byId = new Map(rows.map((r) => [r.id, r]))
  const short: { productId: string; name: string; need: number; left: number }[] = []
  for (const id of ids) {
    const d = deltas.get(id)!
    const r = byId.get(id)
    if (d >= 0 || !checkTaken) continue
    if (!r || r.archived || r.status !== 'available') short.push({ productId: id, name: r?.name ?? id, need: -d, left: 0 })
    else if (r.stock !== null && r.stock < -d) short.push({ productId: id, name: r.name, need: -d, left: r.stock })
  }
  if (short.length) {
    const names = short.map((s) => (s.left ? `${s.name} (only ${s.left} left)` : `${s.name} (sold out)`)).join(', ')
    throw conflict('out_of_stock', `Not enough stock: ${names}`, { items: short })
  }
  const changed: Record<string, number | null> = {}
  for (const id of ids) {
    const r = byId.get(id)
    if (!r || r.stock === null) continue
    const d = deltas.get(id)!
    const [u] = await tx`update products set stock = greatest(0, stock + ${d}), updated_at = now() where id = ${id} returning stock`
    changed[id] = Number(u.stock)
    await tx`insert into stock_movements (product_id, delta, stock_after, reason, order_id, actor) values (${id}, ${d}, ${u.stock}, ${reason}, ${orderId}, ${actor})`
  }
  return changed
}

const negate = (m: Map<string, number>) => new Map([...m].map(([k, v]) => [k, -v]))

function stockDelta(before: LineItem[], after: LineItem[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, n] of stockNeeds(before)) out.set(id, (out.get(id) ?? 0) + n)
  for (const [id, n] of stockNeeds(after)) out.set(id, (out.get(id) ?? 0) - n)
  return out
}

export type Actor = { kind: 'guest'; sessionId: string } | { kind: 'staff'; name: string }

export class OrderService {
  constructor(
    private readonly sql: Sql,
    private readonly catalog: CatalogStore,
  ) {}

  private async finish(order: Order, stock: Record<string, number | null>, version: number | null) {
    if (version) this.catalog.stockChanged(stock, version)
    publish({ type: 'order', order })
    return order
  }

  async create(input: NewOrder): Promise<Order> {
    const already = input.clientRef ? await this.byClientRef(input.sessionId, input.clientRef) : null
    if (already) return already
    await this.catalog.fresh()
    const lines = checkLines(input.lines)
    const gone = unavailable(lines)
    if (gone.length) throw conflict('out_of_stock', `Not available: ${gone.map((g) => g.name).join(', ')}`, { items: gone })
    const deals = checkedDeals(lines, input.deals)
    const total = totalOf(lines, deals)
    if (input.expectedTotal !== undefined && Math.abs(input.expectedTotal - total) > 0.009) {
      throw conflict('price_changed', `The total is now RM${total.toFixed(2)}.`, { total, lines: lines.map((l) => ({ id: l.id, unitPrice: unitPrice(l) })) })
    }
    const priced = lines.map((l) => ({ ...l, unitPrice: unitPrice(l) }))
    const id = newId('o_')
    const now = Date.now()
    const payment = input.payment
      ? { method: input.payment.method as PayMethod, amount: total, paidAt: now, ref: `MOCK-${id.slice(-6).toUpperCase()}` }
      : null

    const made = await this.sql
      .begin(async (tx) => {
      const stock = await moveStock(tx, negate(stockNeeds(lines)), 'order', id, `table ${input.table}`, true)
      const [{ n }] = await tx`select nextval('order_number_seq')::int as n`
      const [row] = await tx`
        insert into orders (id, number, table_no, session_id, lines, note, total, status, lang, payment, deals, status_at, client_ref)
        values (${id}, ${'A' + n}, ${input.table}, ${input.sessionId}, ${tx.json(priced as never)}, ${input.note || null}, ${total}, 'new', ${input.lang},
          ${payment ? tx.json(payment as never) : null}, ${deals.length ? tx.json(deals as never) : null}, ${tx.json({ new: now })}, ${input.clientRef ?? null})
        returning *`
      const version = Object.keys(stock).length ? await bumpVersion(tx) : null
      return { row, stock, version }
      })
      .catch(async (e: unknown) => {
        // The same checkout sent twice at once: the first one won and its stock was taken once; return it.
        const dup = (e as { code?: string })?.code === '23505' && input.clientRef ? await this.byClientRef(input.sessionId, input.clientRef) : null
        if (dup) return { dup }
        throw e
      })
    if ('dup' in made) return made.dup
    const { row, stock, version } = made
    return this.finish(rowToOrder(row), stock, version)
  }

  private async byClientRef(sessionId: string, clientRef: string): Promise<Order | null> {
    const [row] = await this.sql`select * from orders where session_id = ${sessionId} and client_ref = ${clientRef}`
    return row ? rowToOrder(row) : null
  }

  private async lockOrder(tx: Tx, orderId: string, actor: Actor): Promise<Order> {
    const [row] = await tx`select * from orders where id = ${orderId} for update`
    if (!row) throw notFound('Order not found')
    if (actor.kind === 'guest' && row.session_id !== actor.sessionId) throw notFound('Order not found')
    return rowToOrder(row)
  }

  async amend(orderId: string, actor: Actor, input: z.infer<typeof AmendInput>): Promise<Order> {
    await this.catalog.fresh()
    const lines = checkLines(input.lines)
    const { row, stock, version } = await this.sql.begin(async (tx) => {
      const o = await this.lockOrder(tx, orderId, actor)
      if (o.status !== 'new') throw conflict('too_late', 'The kitchen has already started this order.')
      // Items already in the order stay valid even if they sold out since; new ones must be orderable.
      const before = new Map(stockNeeds(o.lines))
      const gone = unavailable(lines).filter((g) => (before.get(g.productId) ?? 0) < g.need)
      if (gone.length) throw conflict('out_of_stock', `Not available: ${gone.map((g) => g.name).join(', ')}`, { items: gone })
      const deals = checkedDeals(lines, (o.deals ?? []).map((d) => ({ dealId: d.dealId, lineIds: d.lineIds })))
      const total = totalOf(lines, deals)
      if (input.expectedTotal !== undefined && Math.abs(input.expectedTotal - total) > 0.009) throw conflict('price_changed', `The total is now RM${total.toFixed(2)}.`, { total })
      const stock = await moveStock(tx, stockDelta(o.lines, lines), 'order changed', o.id, actor.kind === 'guest' ? `table ${o.table}` : actor.name, true)
      const diff = diffForKitchen(o.lines, lines)
      const note = input.note?.trim() || undefined
      if (note !== o.note && note) diff.push({ kind: 'changed', text: `Note: “${note}”` })
      const amendments: Amendment[] = diff.length ? [...o.amendments, { at: Date.now(), lines: diff, acknowledged: false }] : o.amendments
      const priced = lines.map((l) => ({ ...l, unitPrice: unitPrice(l) }))
      const checked = o.checked.filter((id) => lines.some((l) => l.id === id))
      const [row] = await tx`
        update orders set lines = ${tx.json(priced as never)}, note = ${note ?? null}, total = ${total}, deals = ${deals.length ? tx.json(deals as never) : null},
          amendments = ${tx.json(amendments as never)}, checked = ${tx.json(checked)}, updated_at = now()
        where id = ${o.id} returning *`
      const version = Object.keys(stock).length ? await bumpVersion(tx) : null
      return { row, stock, version }
    })
    return this.finish(rowToOrder(row), stock, version)
  }

  /**
   * Guests can cancel only before the kitchen starts; everything goes back into stock.
   * Staff can cancel anything not yet served. Stock goes back if the kitchen hadn't
   * started (food not made), unless staff choose otherwise.
   */
  async cancel(orderId: string, actor: Actor, restock?: boolean): Promise<Order> {
    const { row, stock, version } = await this.sql.begin(async (tx) => {
      const o = await this.lockOrder(tx, orderId, actor)
      if (o.status === 'cancelled') throw conflict('already_cancelled', 'This order is already cancelled.')
      if (o.status === 'completed') throw conflict('too_late', 'This order has already been served.')
      if (actor.kind === 'guest' && o.status !== 'new') throw conflict('too_late', 'The kitchen has already started this order.')
      const giveBack = actor.kind === 'guest' ? true : (restock ?? o.status === 'new')
      const stock = giveBack ? await moveStock(tx, stockNeeds(o.lines), 'order cancelled', o.id, actor.kind === 'guest' ? `table ${o.table}` : actor.name, false) : {}
      const statusAt = { ...o.statusAt, cancelled: Date.now() }
      const [row] = await tx`
        update orders set status = 'cancelled', status_at = ${tx.json(statusAt)}, cancelled_by = ${actor.kind === 'guest' ? 'guest' : actor.name},
          cancel_acknowledged = ${actor.kind === 'guest' ? false : true}, restocked = ${giveBack}, updated_at = now()
        where id = ${o.id} returning *`
      const version = Object.keys(stock).length ? await bumpVersion(tx) : null
      return { row, stock, version }
    })
    return this.finish(rowToOrder(row), stock, version)
  }

  async setStatus(orderId: string, status: Exclude<OrderStatus, 'cancelled'>): Promise<Order> {
    const row = await this.sql.begin(async (tx) => {
      const [o] = await tx`select status, status_at from orders where id = ${orderId} for update`
      if (!o) throw notFound('Order not found')
      if (o.status === 'cancelled') throw conflict('cancelled', 'This order was cancelled.')
      const statusAt = { ...(o.status_at ?? {}), [status]: Date.now() }
      const [row] = await tx`
        update orders set status = ${status}, status_at = ${tx.json(statusAt)}, updated_at = now(),
          amendments = case when ${status} <> 'new' then (select coalesce(jsonb_agg(a || '{"acknowledged": true}'), '[]'::jsonb) from jsonb_array_elements(amendments) a) else amendments end
        where id = ${orderId} returning *`
      return row
    })
    const order = rowToOrder(row)
    publish({ type: 'order', order })
    return order
  }

  private async patch(orderId: string, fn: (o: Order, tx: Tx) => Promise<Row>): Promise<Order> {
    const row = await this.sql.begin(async (tx) => fn(await this.lockOrder(tx, orderId, { kind: 'staff', name: 'kitchen' }), tx))
    const order = rowToOrder(row)
    publish({ type: 'order', order })
    return order
  }

  acknowledgeAmendments(orderId: string) {
    return this.patch(orderId, async (o, tx) => {
      const a = o.amendments.map((x) => ({ ...x, acknowledged: true }))
      const [row] = await tx`update orders set amendments = ${tx.json(a as never)}, updated_at = now() where id = ${o.id} returning *`
      return row
    })
  }

  acknowledgeCancel(orderId: string) {
    return this.patch(orderId, async (o, tx) => {
      const [row] = await tx`update orders set cancel_acknowledged = true, updated_at = now() where id = ${o.id} returning *`
      return row
    })
  }

  toggleChecked(orderId: string, lineId: string) {
    return this.patch(orderId, async (o, tx) => {
      if (!o.lines.some((l) => l.id === lineId)) throw badRequest('No such line on this order')
      const checked = o.checked.includes(lineId) ? o.checked.filter((x) => x !== lineId) : [...o.checked, lineId]
      const [row] = await tx`update orders set checked = ${tx.json(checked)}, updated_at = now() where id = ${o.id} returning *`
      return row
    })
  }

  async guestOrders(sessionId: string): Promise<{ orders: Order[]; staffCalls: StaffCall[] }> {
    const [orders, calls] = await Promise.all([
      this.sql`select * from orders where session_id = ${sessionId} and created_at > now() - interval '24 hours' order by created_at desc limit 20`,
      this.sql`select * from staff_calls where session_id = ${sessionId} and created_at > now() - interval '24 hours' order by created_at desc limit 20`,
    ])
    return { orders: orders.map(rowToOrder), staffCalls: calls.map(rowToCall) }
  }

  /** What the kitchen board needs: open orders, plus anything that changed in the last 12 hours. */
  async staffOrders(): Promise<{ orders: Order[]; staffCalls: StaffCall[] }> {
    const [orders, calls] = await Promise.all([
      this.sql`select * from orders where status in ('new', 'preparing', 'ready') or updated_at > now() - interval '12 hours' order by created_at desc limit 300`,
      this.sql`select * from staff_calls where created_at > now() - interval '12 hours' order by created_at desc limit 100`,
    ])
    return { orders: orders.map(rowToOrder), staffCalls: calls.map(rowToCall) }
  }

  async history(f: { status?: string; q?: string; from?: number; to?: number; limit: number; before?: number }): Promise<{ orders: Order[]; hasMore: boolean }> {
    const q = f.q?.trim().replace(/^#/, '')
    const rows = await this.sql`
      select * from orders
      where true
        ${f.status === 'open' ? this.sql`and status in ('new', 'preparing', 'ready')` : f.status ? this.sql`and status = ${f.status}` : this.sql``}
        ${f.from ? this.sql`and created_at >= to_timestamp(${f.from / 1000})` : this.sql``}
        ${f.to ? this.sql`and created_at < to_timestamp(${f.to / 1000})` : this.sql``}
        ${f.before ? this.sql`and created_at < to_timestamp(${f.before / 1000})` : this.sql``}
        ${q ? this.sql`and (number ilike ${q + '%'} or table_no = ${q} or lines::text ilike ${'%' + q.replace(/[%_\\]/g, '') + '%'})` : this.sql``}
      order by created_at desc
      limit ${f.limit + 1}`
    return { orders: rows.slice(0, f.limit).map(rowToOrder), hasMore: rows.length > f.limit }
  }

  async summary(fromMs: number): Promise<{ orders: number; revenue: number; open: number; cancelled: number }> {
    const [r] = await this.sql`
      select count(*) filter (where status <> 'cancelled')::int as orders,
             coalesce(sum(total) filter (where status <> 'cancelled'), 0)::float as revenue,
             count(*) filter (where status in ('new', 'preparing', 'ready'))::int as open,
             count(*) filter (where status = 'cancelled')::int as cancelled
      from orders where created_at >= to_timestamp(${fromMs / 1000})`
    return { orders: r.orders, revenue: round(r.revenue), open: r.open, cancelled: r.cancelled }
  }

  async callStaff(table: string, sessionId: string | undefined, reason?: string): Promise<StaffCall> {
    const [row] = await this.sql`insert into staff_calls (id, table_no, session_id, reason) values (${newId('s_')}, ${table}, ${sessionId ?? null}, ${reason?.slice(0, 200) ?? null}) returning *`
    const call = rowToCall(row)
    publish({ type: 'staff', call })
    return call
  }

  async acknowledgeStaff(callId: string): Promise<StaffCall> {
    const [row] = await this.sql`update staff_calls set acknowledged = true, ack_at = now() where id = ${callId} returning *`
    if (!row) throw notFound('Call not found')
    const call = rowToCall(row)
    publish({ type: 'staff', call })
    return call
  }
}
