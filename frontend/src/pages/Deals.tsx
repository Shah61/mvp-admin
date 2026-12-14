import { useState } from 'react'
import { Percent, Plus, Trash2, X } from 'lucide-react'
import type { Deal, DealSlot, Product } from '@/data/types'
import { api, errorText } from '../lib/api'
import { activeProducts, useStore } from '../lib/store'
import { rm } from '../lib/format'
import { PageHeader } from '../app/Shell'
import { Badge, Button, Card, Empty, Field, IconButton, Input, Modal, Select, Switch, Thumb, cx, useFeedback } from '../ui/kit'

/** The cheapest regular price of what a deal covers, to show the saving. */
function regularPrice(d: Deal, byId: Map<string, Product>): number | null {
  let total = 0
  for (const s of d.slots) {
    const prices = s.from
      .map((id) => byId.get(id))
      .filter((p): p is Product => !!p)
      .map((p) => (s.mode === 'meal' && p.meal ? p.meal.price + (s.size === 'L' ? (p.meal.largeUpcharge ?? 0) : 0) : s.size === 'L' && p.sizes ? p.sizes.L : p.price))
    if (!prices.length) return null
    total += Math.min(...prices) * s.pick
  }
  return Math.round(total * 100) / 100
}

function describeSlot(s: DealSlot, byId: Map<string, Product>) {
  const names = s.from.map((id) => byId.get(id)?.name ?? id)
  const what = names.length === 1 ? names[0] : names.length <= 3 ? names.join(' / ') : `${names.slice(0, 2).join(' / ')} +${names.length - 2} more`
  const size = s.size === 'L' ? ' Large' : s.size === 'M' ? ' Medium' : ''
  const kind = s.mode === 'meal' ? ' meal' : ''
  return `${s.pick} × ${what}${size}${kind}`
}

export function DealsPage() {
  const { catalog } = useStore()
  const { toast } = useFeedback()
  const [editing, setEditing] = useState<Deal | 'new' | null>(null)
  if (!catalog) return null
  const byId = new Map(catalog.products.map((p) => [p.id, p]))
  const deals = catalog.deals

  const toggle = async (d: Deal, active: boolean) => {
    try {
      await api(`/api/admin/deals/${d.id}`, { method: 'PUT', body: { ...d, active } })
      toast(active ? `${d.name} is on` : `${d.name} is paused`)
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <div>
      <PageHeader
        title="Deals & combos"
        sub="Bundles and promotions. The AI waiter suggests a deal when a guest's order fits one."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            New deal
          </Button>
        }
      />
      {!deals.length ? (
        <Card>
          <Empty icon={<Percent className="size-6" />} title="No deals yet" text="Create a combo like “2 burgers for RM 15” and guests will be offered it automatically." action={<Button variant="primary" onClick={() => setEditing('new')}>New deal</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {deals.map((d) => {
            const regular = regularPrice(d, byId)
            const off = d.active === false
            return (
              <Card key={d.id} className={cx('flex flex-col p-5 transition', off && 'opacity-70')}>
                <div className="flex items-start gap-4">
                  <Thumb src={byId.get(d.image)?.image} alt="" className="size-16" />
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => setEditing(d)} className="text-left font-display text-[17px] leading-snug font-semibold hover:underline">
                      {d.name}
                    </button>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <span className="tnum text-[16px] font-bold">{rm(d.price)}</span>
                      {regular && regular > d.price && <span className="tnum text-[13px] text-muted line-through">{rm(regular)}</span>}
                      {regular && regular > d.price && <Badge tone="green">Save {rm(regular - d.price)}</Badge>}
                    </div>
                  </div>
                </div>
                <ul className="mt-4 flex-1 space-y-1 text-[13.5px] text-ink-2">
                  {d.slots.map((s, i) => (
                    <li key={i}>{describeSlot(s, byId)}</li>
                  ))}
                </ul>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                  <span className={cx('text-[13px] font-semibold', off ? 'text-muted' : 'text-green')}>{off ? 'Paused' : 'On — offered to guests'}</span>
                  <Switch checked={!off} onChange={(v) => toggle(d, v)} />
                </div>
              </Card>
            )
          })}
        </div>
      )}
      {editing && <DealEditor deal={editing === 'new' ? null : editing} products={activeProducts(catalog)} onClose={() => setEditing(null)} />}
    </div>
  )
}

interface SlotForm {
  pick: number
  from: string[]
  mode: 'alacarte' | 'meal'
  size: '' | 'M' | 'L'
  upcharge?: Record<string, number>
}

function DealEditor({ deal, products, onClose }: { deal: Deal | null; products: Product[]; onClose: () => void }) {
  const { toast, confirm } = useFeedback()
  const [name, setName] = useState(deal?.name ?? '')
  const [price, setPrice] = useState(deal ? String(deal.price) : '')
  const [image, setImage] = useState(deal?.image ?? '')
  const [slots, setSlots] = useState<SlotForm[]>(deal?.slots.map((s) => ({ pick: s.pick, from: s.from, mode: s.mode ?? 'alacarte', size: s.size ?? '', upcharge: s.upcharge })) ?? [{ pick: 1, from: [], mode: 'alacarte', size: '' }])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const byId = new Map(products.map((p) => [p.id, p]))

  const save = async () => {
    if (!name.trim()) return setErr('Give the deal a name.')
    if (!(Number(price) > 0)) return setErr('Enter the deal price.')
    if (slots.some((s) => !s.from.length)) return setErr('Every part of the deal needs at least one item.')
    if (slots.some((s) => s.mode === 'meal' && s.from.some((id) => !byId.get(id)?.meal))) return setErr('A “meal” part can only include items that come as a meal set.')
    setBusy(true)
    setErr(null)
    try {
      const body = {
        name: name.trim(),
        price: Number(price),
        image: image || slots[0].from[0],
        active: deal?.active ?? true,
        slots: slots.map((s) => ({ pick: s.pick, from: s.from, mode: s.mode === 'meal' ? 'meal' : undefined, size: s.size || undefined, upcharge: s.upcharge })),
      }
      if (deal) await api(`/api/admin/deals/${deal.id}`, { method: 'PUT', body })
      else await api('/api/admin/deals', { body })
      toast(deal ? 'Deal saved' : 'Deal created')
      onClose()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!deal || !(await confirm({ title: `Delete ${deal.name}?`, text: 'Guests will no longer be offered it. Orders that already used it are not affected.', confirm: 'Delete deal', danger: true }))) return
    try {
      await api(`/api/admin/deals/${deal.id}`, { method: 'DELETE' })
      toast('Deal deleted')
      onClose()
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const regular = regularPrice({ id: '', name, price: Number(price) || 0, image, slots: slots.map((s) => ({ ...s, size: s.size || undefined })) }, byId)
  return (
    <Modal
      open
      onClose={onClose}
      title={deal ? 'Edit deal' : 'New deal'}
      size="lg"
      footer={
        <>
          {deal && (
            <Button variant="quiet-danger" className="mr-auto" icon={<Trash2 className="size-4" />} onClick={remove}>
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            {deal ? 'Save deal' : 'Create deal'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label="Deal name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lunch for two" maxLength={80} />
          </Field>
          <Field label="Deal price" hint={regular ? `Separately: ${rm(regular)}` : undefined}>
            <Input prefix="RM" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
        </div>

        <div>
          <div className="mb-2 text-[13px] font-semibold text-ink-2">What's included</div>
          <div className="flex flex-col gap-3">
            {slots.map((s, i) => (
              <div key={i} className="rounded-2xl border border-line bg-canvas p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Select aria-label="How many" value={s.pick} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, pick: Number(e.target.value) } : x)))} className="h-9 w-20">
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} ×
                      </option>
                    ))}
                  </Select>
                  <Select aria-label="As" value={s.mode} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, mode: e.target.value as SlotForm['mode'] } : x)))} className="h-9 w-36">
                    <option value="alacarte">single item</option>
                    <option value="meal">meal set</option>
                  </Select>
                  <Select aria-label="Size" value={s.size} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, size: e.target.value as SlotForm['size'] } : x)))} className="h-9 w-32">
                    <option value="">any size</option>
                    <option value="M">Medium</option>
                    <option value="L">Large</option>
                  </Select>
                  {slots.length > 1 && (
                    <IconButton label="Remove this part" className="ml-auto" onClick={() => setSlots(slots.filter((_, j) => j !== i))}>
                      <X className="size-4" />
                    </IconButton>
                  )}
                </div>
                <div className="mt-3 text-[12.5px] text-muted">{s.from.length > 1 ? 'Guest picks from:' : 'Choose the item (add more to let guests pick):'}</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {s.from.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1 rounded-full bg-ink py-1 pr-1 pl-3 text-[13px] font-semibold text-paper">
                      {byId.get(id)?.name ?? id}
                      <button type="button" aria-label={`Remove ${byId.get(id)?.name ?? id}`} onClick={() => setSlots(slots.map((x, j) => (j === i ? { ...x, from: x.from.filter((y) => y !== id) } : x)))} className="grid size-5 place-items-center rounded-full opacity-70 hover:opacity-100">
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                  <Select
                    aria-label="Add an item"
                    value=""
                    onChange={(e) => e.target.value && setSlots(slots.map((x, j) => (j === i ? { ...x, from: [...x.from, e.target.value] } : x)))}
                    className="h-8 w-48 text-[13px]"
                  >
                    <option value="">+ Add item…</option>
                    {products
                      .filter((p) => !s.from.includes(p.id) && (s.mode !== 'meal' || p.meal))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>
            ))}
          </div>
          {slots.length < 8 && (
            <Button size="sm" className="mt-3" icon={<Plus className="size-3.5" />} onClick={() => setSlots([...slots, { pick: 1, from: [], mode: 'alacarte', size: '' }])}>
              Add another part
            </Button>
          )}
        </div>

        <Field label="Photo" hint="Uses the photo of one of the items">
          <Select value={image || slots[0]?.from[0] || ''} onChange={(e) => setImage(e.target.value)}>
            {[...new Set(slots.flatMap((s) => s.from))].map((id) => (
              <option key={id} value={id}>
                {byId.get(id)?.name ?? id}
              </option>
            ))}
          </Select>
        </Field>
        {err && (
          <p role="alert" className="rounded-xl bg-red-soft px-4 py-3 text-[14px] font-medium text-red-dark">
            {err}
          </p>
        )}
      </div>
    </Modal>
  )
}
