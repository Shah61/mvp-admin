import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Ban, ReceiptText, RotateCcw, Search } from 'lucide-react'
import type { Order, OrderStatus } from '@/services/orderTypes'
import { STATUS_FLOW } from '@/services/orderTypes'
import { lineDetails, lineTitle } from '@/lib/pricing'
import { PRODUCT_MAP } from '@/data/menu'
import { api, errorText } from '../lib/api'
import { useStore } from '../lib/store'
import { clock, dateTime, plural, rm, startOfToday, timeAgo } from '../lib/format'
import { PageHeader } from '../app/Shell'
import { Badge, Button, Card, Drawer, Empty, Input, Modal, Segmented, Spinner, Switch, cx, useFeedback } from '../ui/kit'

type Filter = 'open' | 'all' | 'completed' | 'cancelled'
const STATUS_META: Record<OrderStatus, { label: string; tone: 'blue' | 'amber' | 'green' | 'gray' | 'red' }> = {
  new: { label: 'New', tone: 'blue' },
  preparing: { label: 'Preparing', tone: 'amber' },
  ready: { label: 'Ready', tone: 'green' },
  completed: { label: 'Served', tone: 'gray' },
  cancelled: { label: 'Cancelled', tone: 'red' },
}
const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { new: 'Start preparing', preparing: 'Mark ready', ready: 'Mark served' }

interface Summary {
  orders: number
  revenue: number
  open: number
  cancelled: number
}

const matches = (o: Order, f: Filter) =>
  f === 'all' ? true : f === 'open' ? ['new', 'preparing', 'ready'].includes(o.status) : o.status === f

/** Safe even when an item was later removed from the menu. */
function title(l: Order['lines'][number]) {
  if (!PRODUCT_MAP[l.productId]) return l.productId
  try {
    return lineTitle(l)
  } catch {
    return l.productId
  }
}
function details(l: Order['lines'][number]) {
  try {
    return PRODUCT_MAP[l.productId] ? lineDetails(l) : []
  } catch {
    return []
  }
}
const itemsSummary = (o: Order) => o.lines.map((l) => `${l.qty}× ${title(l)}`).join(', ')

export function OrdersPage() {
  const { onOrder } = useStore()
  const [filter, setFilter] = useState<Filter>('open')
  const [q, setQ] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [, tick] = useState(0)
  const [nonce, setNonce] = useState(0)
  const reqId = useRef(0)

  const query = useCallback(
    (before?: number) => {
      const p = new URLSearchParams({ limit: '30' })
      if (filter !== 'all') p.set('status', filter)
      if (q.trim()) p.set('q', q.trim())
      if (before) p.set('before', String(before))
      return api<{ orders: Order[]; hasMore: boolean }>(`/api/admin/orders?${p}`)
    },
    [filter, q],
  )

  const loadSummary = useCallback(() => {
    api<Summary>(`/api/admin/summary?from=${startOfToday()}`).then(setSummary, () => {})
  }, [])

  useEffect(() => {
    const id = ++reqId.current
    setLoading(true)
    const t = window.setTimeout(
      () =>
        query()
          .then((r) => {
            if (id !== reqId.current) return
            setOrders(r.orders)
            setHasMore(r.hasMore)
            setError(null)
          })
          .catch((e) => id === reqId.current && setError(errorText(e)))
          .finally(() => id === reqId.current && setLoading(false)),
      q ? 250 : 0,
    )
    return () => window.clearTimeout(t)
  }, [query, q, nonce])

  useEffect(loadSummary, [loadSummary])

  // Live: new orders appear at the top, changes update in place.
  useEffect(
    () =>
      onOrder((o) => {
        loadSummary()
        setOrders((list) => {
          const i = list.findIndex((x) => x.id === o.id)
          if (i >= 0) return matches(o, filter) ? list.map((x) => (x.id === o.id ? o : x)) : list.filter((x) => x.id !== o.id)
          return matches(o, filter) && !q ? [o, ...list] : list
        })
      }),
    [onOrder, filter, q, loadSummary],
  )

  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000)
    return () => window.clearInterval(t)
  }, [])

  const loadMore = async () => {
    const last = orders[orders.length - 1]
    if (!last) return
    setMore(true)
    try {
      const r = await query(last.createdAt)
      setOrders((l) => [...l, ...r.orders.filter((o) => !l.some((x) => x.id === o.id))])
      setHasMore(r.hasMore)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setMore(false)
    }
  }

  const open = orders.find((o) => o.id === openId) ?? null
  const replace = (o: Order) => setOrders((l) => l.map((x) => (x.id === o.id ? o : x)))

  return (
    <div>
      <PageHeader title="Orders" sub="New orders appear here the moment a guest pays." />

      <section aria-label="Today" className="mb-7 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-4">
        {[
          { k: 'Orders today', v: summary ? String(summary.orders) : '–' },
          { k: 'Sales today', v: summary ? rm(summary.revenue) : '–' },
          { k: 'In the kitchen', v: summary ? String(summary.open) : '–', hot: !!summary?.open },
          { k: 'Cancelled', v: summary ? String(summary.cancelled) : '–' },
        ].map((s) => (
          <div key={s.k} className="bg-paper px-5 py-4">
            <div className="text-[12.5px] font-semibold text-muted">{s.k}</div>
            <div className={cx('tnum mt-1 font-display text-[24px] font-semibold tracking-tight', s.hot && 'text-amber')}>{s.v}</div>
          </div>
        ))}
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="no-scrollbar -mx-1 max-w-full overflow-x-auto px-1">
          <Segmented
            label="Show orders"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'open', label: 'In progress' },
              { value: 'all', label: 'All' },
              { value: 'completed', label: 'Served' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
          />
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order no., table or item" className="h-10 pl-10" aria-label="Search orders" />
        </div>
      </div>

      <Card className="overflow-hidden">
        {loading && !orders.length ? (
          <div className="grid place-items-center py-20">
            <Spinner />
          </div>
        ) : error && !orders.length ? (
          <Empty title="Orders could not load" text={error} action={<Button onClick={() => setNonce((n) => n + 1)}>Try again</Button>} />
        ) : !orders.length ? (
          <Empty
            icon={<ReceiptText className="size-6" />}
            title={q ? 'No matching orders' : filter === 'open' ? 'Nothing in the kitchen' : 'No orders yet'}
            text={filter === 'open' && !q ? 'When a guest orders from their table, it shows up here and on the kitchen screen.' : undefined}
          />
        ) : (
          <ul className="divide-y divide-line">
            {orders.map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => setOpenId(o.id)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 text-left transition hover:bg-cream/50 sm:grid-cols-[88px_minmax(0,1fr)_110px_110px] sm:px-5">
                  <div className="row-span-2 sm:row-span-1">
                    <div className="font-mono text-[15px] font-bold">{o.number}</div>
                    <div className="text-[12.5px] text-muted">Table {o.table}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[14.5px] font-medium">{itemsSummary(o)}</div>
                    <div className="mt-0.5 text-[12.5px] text-muted">
                      {timeAgo(o.createdAt)} · {clock(o.createdAt)}
                      {o.amendments.some((a) => !a.acknowledged) && <span className="ml-2 font-semibold text-amber">Changed by guest</span>}
                    </div>
                  </div>
                  <div className="tnum text-right text-[15px] font-semibold sm:order-last">{rm(o.total)}</div>
                  <div className="col-start-2 sm:col-start-auto sm:text-right">
                    <Badge tone={STATUS_META[o.status].tone} dot>
                      {STATUS_META[o.status].label}
                    </Badge>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
        {hasMore && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" size="sm" loading={more} onClick={loadMore}>
              Show older orders
            </Button>
          </div>
        )}
      </Card>

      <OrderDrawer order={open} onClose={() => setOpenId(null)} onChange={replace} />
    </div>
  )
}

function OrderDrawer({ order, onClose, onChange }: { order: Order | null; onClose: () => void; onChange: (o: Order) => void }) {
  const { toast } = useFeedback()
  const [busy, setBusy] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [restock, setRestock] = useState(true)

  const steps = useMemo(() => STATUS_FLOW, [])
  if (!order) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>
  const next = order.status !== 'cancelled' && order.status !== 'completed' ? steps[steps.indexOf(order.status) + 1] : undefined

  const advance = async () => {
    if (!next) return
    setBusy(true)
    try {
      const r = await api<{ order: Order }>(`/api/staff/orders/${order.id}/status`, { body: { status: next } })
      onChange(r.order)
      toast(`${order.number} → ${STATUS_META[next].label}`)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const cancel = async () => {
    setBusy(true)
    try {
      const r = await api<{ order: Order }>(`/api/staff/orders/${order.id}/cancel`, { body: { restock } })
      onChange(r.order)
      setCancelOpen(false)
      toast(`${order.number} cancelled${restock ? ' · items back in stock' : ''}`)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={
          <span className="flex items-center gap-3">
            <span className="font-mono">{order.number}</span>
            <Badge tone={STATUS_META[order.status].tone} dot>
              {STATUS_META[order.status].label}
            </Badge>
          </span>
        }
        subtitle={`Table ${order.table} · ${dateTime(order.createdAt)} · ordered in ${order.lang === 'ms' ? 'Bahasa Melayu' : order.lang === 'zh' ? 'Chinese' : 'English'}`}
        footer={
          order.status === 'cancelled' || order.status === 'completed' ? (
            <p className="text-[13px] text-muted">
              {order.status === 'cancelled'
                ? `Cancelled by ${order.cancelledBy === 'guest' ? 'the guest' : (order.cancelledBy ?? 'staff')}${order.restocked ? ' · items went back into stock' : ''}`
                : 'Served. Nothing left to do.'}
            </p>
          ) : (
            <>
              <Button
                variant="quiet-danger"
                icon={<Ban className="size-4" />}
                onClick={() => {
                  setRestock(order.status === 'new')
                  setCancelOpen(true)
                }}
              >
                Cancel order
              </Button>
              {next && (
                <Button variant="primary" className="ml-auto" loading={busy} onClick={advance} icon={<ArrowRight className="size-4" />}>
                  {NEXT_LABEL[order.status]}
                </Button>
              )}
            </>
          )
        }
      >
        <ol className="mb-6 grid grid-cols-4 gap-1.5" aria-label="Progress">
          {steps.map((s, i) => {
            const at = order.statusAt[s]
            const reached = order.status !== 'cancelled' && steps.indexOf(order.status) >= i
            return (
              <li key={s}>
                <div className={cx('h-1.5 rounded-full', reached ? 'bg-green' : 'bg-line')} />
                <div className={cx('mt-1.5 text-[12px] font-semibold', reached ? 'text-ink' : 'text-faint')}>{STATUS_META[s].label}</div>
                <div className="tnum text-[11.5px] text-muted">{at ? clock(at) : ''}</div>
              </li>
            )
          })}
        </ol>

        {order.amendments.length > 0 && (
          <div className="mb-5 rounded-2xl bg-amber-soft/70 px-4 py-3">
            <div className="text-[13px] font-semibold text-amber">The guest changed this order</div>
            <ul className="mt-1 text-[13.5px] text-ink-2">
              {order.amendments.flatMap((a) => a.lines).map((l, i) => (
                <li key={i}>
                  {l.kind === 'added' ? '+ ' : l.kind === 'removed' ? '− ' : '~ '}
                  {l.text}
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul className="divide-y divide-line rounded-2xl border border-line bg-paper">
          {order.lines.map((l) => {
            const d = details(l)
            return (
              <li key={l.id} className="flex gap-3 px-4 py-3">
                <span className="tnum w-7 shrink-0 text-[15px] font-bold">{l.qty}×</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-semibold">{title(l)}</div>
                  {d.length > 0 && <div className="mt-0.5 text-[13px] text-muted">{d.join(' · ')}</div>}
                </div>
                <span className="tnum text-[14px] font-medium">{l.unitPrice != null ? rm(l.unitPrice * l.qty) : ''}</span>
              </li>
            )
          })}
        </ul>

        <dl className="mt-4 space-y-1.5 px-1 text-[14px]">
          {(order.deals ?? []).map((d) => (
            <div key={d.dealId + d.lineIds.join()} className="flex justify-between text-green">
              <dt>{d.name}</dt>
              <dd className="tnum">− {rm(d.saving)}</dd>
            </div>
          ))}
          <div className="flex justify-between pt-1 text-[16px] font-semibold">
            <dt>Total</dt>
            <dd className="tnum">{rm(order.total)}</dd>
          </div>
          {order.payment && (
            <div className="flex justify-between text-[13px] text-muted">
              <dt>Paid by {order.payment.method === 'duitnow' ? 'DuitNow QR' : order.payment.method === 'card' ? 'card' : 'e-wallet'} (demo)</dt>
              <dd className="font-mono">{order.payment.ref}</dd>
            </div>
          )}
        </dl>
        {order.note && <p className="mt-4 rounded-xl bg-cream px-4 py-3 text-[14px]">“{order.note}”</p>}
        <p className="mt-6 text-[12.5px] text-faint">{plural(order.lines.reduce((s, l) => s + l.qty, 0), 'item')} · updated {timeAgo(order.updatedAt)}</p>
      </Drawer>

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={`Cancel ${order.number}?`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>
              Keep order
            </Button>
            <Button variant="danger" loading={busy} onClick={cancel}>
              Cancel order
            </Button>
          </>
        }
      >
        <p className="text-[14.5px] text-ink-2">The guest's screen will show that the order was cancelled. Refunds for real payments are handled outside this demo.</p>
        <div className="mt-5 rounded-2xl border border-line p-4">
          <Switch
            checked={restock}
            onChange={setRestock}
            label={
              <span className="inline-flex items-center gap-1.5">
                <RotateCcw className="size-4" /> Put items back in stock
              </span>
            }
            description={order.status === 'new' ? 'Nothing has been cooked yet, so the portions can be sold again.' : 'The kitchen already started — turn this on only if the food can still be sold.'}
          />
        </div>
      </Modal>
    </>
  )
}
