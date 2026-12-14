import { CategoryIcon, IconPicker } from '../ui/CategoryIcon'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, FolderCog, Infinity as InfinityIcon, Plus, Search, Trash2, UtensilsCrossed, X } from 'lucide-react'
import type { Category, Product, ProductStatus } from '@/data/types'
import { api, errorText } from '../lib/api'
import { activeProducts, useStore } from '../lib/store'
import { plural, rm } from '../lib/format'
import { PageHeader } from '../app/Shell'
import { Badge, Button, Card, Empty, Field, IconButton, Input, Modal, Segmented, Stepper, Thumb, cx, useFeedback } from '../ui/kit'
import { ItemEditor } from './ItemEditor'

type View = 'all' | 'attention' | 'hidden'
export const LOW_STOCK = 5

export const STATUS_OPTIONS = [
  { value: 'available' as const, label: 'Available', tone: 'green' as const },
  { value: 'sold_out' as const, label: 'Sold out', tone: 'red' as const },
  { value: 'unavailable' as const, label: 'Hidden', tone: 'gray' as const },
]

const needsAttention = (p: Product) => p.status === 'sold_out' || (typeof p.stock === 'number' && p.stock <= LOW_STOCK)

export function MenuPage() {
  const { catalog } = useStore()
  const [q, setQ] = useState('')
  const [view, setView] = useState<View>('all')
  const [cat, setCat] = useState<string>('all')
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [catsOpen, setCatsOpen] = useState(false)

  const products = useMemo(() => (catalog ? activeProducts(catalog) : []), [catalog])
  const categories = useMemo(() => (catalog ? catalog.categories.filter((c) => c.active !== false) : []), [catalog])
  const counts = useMemo(
    () => ({
      attention: products.filter(needsAttention).length,
      hidden: products.filter((p) => p.status === 'unavailable').length,
    }),
    [products],
  )

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return products.filter((p) => {
      if (cat !== 'all' && p.category !== cat) return false
      if (view === 'attention' && !needsAttention(p)) return false
      if (view === 'hidden' && p.status !== 'unavailable') return false
      if (!needle) return true
      return [p.name, p.localName?.zh, p.localName?.ms, ...p.aliases].some((s) => s?.toLowerCase().includes(needle))
    })
  }, [products, q, view, cat])

  const groups = useMemo(
    () =>
      categories
        .map((c) => ({ c, items: shown.filter((p) => p.category === c.id) }))
        .filter((g) => g.items.length),
    [categories, shown],
  )
  // Keep the editor on the latest copy (stock may change while it's open).
  const editingProduct = editing && editing !== 'new' ? (products.find((p) => p.id === editing.id) ?? editing) : null

  if (!catalog) return null
  return (
    <div>
      <PageHeader
        title="Menu & stock"
        sub={`${plural(products.length, 'item')} in ${plural(categories.length, 'category', 'categories')}. Every change is live for guests and the AI waiter.`}
        actions={
          <>
            <Button icon={<FolderCog className="size-4" />} onClick={() => setCatsOpen(true)}>
              Categories
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              Add item
            </Button>
          </>
        }
      />

      <div className="sticky top-[57px] z-20 -mx-4 mb-5 flex flex-col gap-3 bg-canvas/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:py-0 lg:backdrop-blur-none">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item" aria-label="Find an item" className="h-10 pl-10" />
          </div>
          <Segmented
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: 'all', label: 'All' },
              { value: 'attention', label: <>Low or sold out{counts.attention ? <span className="ml-1.5 opacity-70">{counts.attention}</span> : null}</> },
              { value: 'hidden', label: <>Hidden{counts.hidden ? <span className="ml-1.5 opacity-70">{counts.hidden}</span> : null}</> },
            ]}
          />
        </div>
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {[{ id: 'all', icon: undefined, label: { en: 'Everything' } } as { id: string; icon?: string; label: { en: string } }, ...categories].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              aria-pressed={cat === c.id}
              className={cx(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition',
                cat === c.id ? 'border-ink bg-ink text-paper' : 'border-line-2/70 bg-paper text-ink-2 hover:border-ink/30',
              )}
            >
              {c.icon && <CategoryIcon icon={c.icon} className="size-3.5" />}
              {c.label.en}
            </button>
          ))}
        </div>
      </div>

      {!groups.length ? (
        <Card>
          <Empty
            icon={<UtensilsCrossed className="size-6" />}
            title={q || view !== 'all' || cat !== 'all' ? 'Nothing matches' : 'Your menu is empty'}
            text={q || view !== 'all' || cat !== 'all' ? 'Try another search or filter.' : 'Add your first dish and it will appear on every table straight away.'}
            action={
              q || view !== 'all' || cat !== 'all' ? (
                <Button
                  onClick={() => {
                    setQ('')
                    setView('all')
                    setCat('all')
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
                  Add item
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-7">
          {groups.map(({ c, items }) => (
            <section key={c.id} aria-labelledby={`cat-${c.id}`}>
              <h2 id={`cat-${c.id}`} className="mb-2.5 flex items-center gap-2 px-1 font-display text-[17px] font-semibold">
                <span className="grid size-7 place-items-center rounded-lg bg-cream text-ink-2">
                  <CategoryIcon icon={c.icon} className="size-4" />
                </span>
                {c.label.en}
                <span className="text-[13px] font-medium text-faint">{items.length}</span>
              </h2>
              <Card className="divide-y divide-line overflow-hidden">
                {items.map((p) => (
                  <ItemRow key={p.id} p={p} onOpen={() => setEditing(p)} />
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}

      {editing && <ItemEditor key={editing === 'new' ? 'new' : editing.id} product={editing === 'new' ? null : editingProduct} defaultCategory={cat !== 'all' ? cat : categories[0]?.id} onClose={() => setEditing(null)} />}
      <CategoriesModal open={catsOpen} onClose={() => setCatsOpen(false)} />
    </div>
  )
}

// ───────── One row: photo, price, availability and stock, all editable in place ─────────

function ItemRow({ p, onOpen }: { p: Product; onOpen: () => void }) {
  const { putProduct } = useStore()
  const { toast } = useFeedback()
  const [trackOpen, setTrackOpen] = useState(false)
  const pending = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const tracked = typeof p.stock === 'number'

  const setStatus = async (status: ProductStatus) => {
    const before = p
    putProduct({ ...p, status })
    try {
      putProduct((await api<{ product: Product }>(`/api/admin/products/${p.id}/status`, { method: 'PATCH', body: { status } })).product)
      toast(`${p.name}: ${STATUS_OPTIONS.find((o) => o.value === status)!.label.toLowerCase()}`)
    } catch (e) {
      putProduct(before)
      toast(errorText(e), 'error')
    }
  }

  /** Stepper clicks are sent as +/- changes (batched), so they never undo portions sold meanwhile. */
  const nudge = (next: number) => {
    const delta = next - (p.stock ?? 0)
    if (!delta) return
    pending.current += delta
    putProduct({ ...p, stock: next })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      const d = pending.current
      pending.current = 0
      try {
        putProduct((await api<{ product: Product }>(`/api/admin/products/${p.id}/stock`, { method: 'PATCH', body: { delta: d } })).product)
      } catch (e) {
        toast(errorText(e), 'error')
      }
    }, 450)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const setStock = async (stock: number | null) => {
    const before = p
    putProduct({ ...p, stock })
    try {
      putProduct((await api<{ product: Product }>(`/api/admin/products/${p.id}/stock`, { method: 'PATCH', body: { stock } })).product)
      toast(stock === null ? `${p.name}: stock no longer counted` : `${p.name}: ${stock} in stock`)
    } catch (e) {
      putProduct(before)
      toast(errorText(e), 'error')
    }
  }

  const outOfStock = tracked && (p.stock as number) <= 0
  return (
    <div className={cx('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5', p.status === 'unavailable' && 'bg-cream/40')}>
      <button type="button" onClick={onOpen} className="group flex min-w-0 flex-1 items-center gap-3.5 text-left">
        <Thumb src={p.image} alt="" className={cx('size-14', p.status !== 'available' && 'opacity-60 grayscale-[40%]')} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold group-hover:underline">{p.name}</span>
            {p.tags.includes('new') && <Badge tone="gold">New</Badge>}
          </div>
          <div className="tnum mt-0.5 truncate text-[13px] text-muted">
            {rm(p.price)}
            {p.sizes && ` · Large ${rm(p.sizes.L)}`}
            {p.meal && !p.meal.only && ` · Meal ${rm(p.meal.price)}`}
            {p.localName?.zh && <span className="ml-2 text-faint">{p.localName.zh}</span>}
          </div>
        </div>
      </button>

      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <div className="flex items-center gap-2">
          {tracked ? (
            <div className="flex items-center gap-1.5">
              <Stepper size="sm" value={p.stock as number} onChange={nudge} label={`portions of ${p.name}`} />
              <span className={cx('w-14 text-[12.5px] font-semibold', outOfStock ? 'text-red-dark' : (p.stock as number) <= LOW_STOCK ? 'text-amber' : 'text-muted')}>{outOfStock ? 'none left' : 'left'}</span>
              <IconButton label={`Stop counting stock for ${p.name}`} className="size-7" onClick={() => setStock(null)}>
                <X className="size-3.5" />
              </IconButton>
            </div>
          ) : (
            <button type="button" onClick={() => setTrackOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-dashed border-line-2 px-2.5 text-[12.5px] font-semibold text-muted hover:border-ink/40 hover:text-ink" title="Count portions so guests can't order more than you have">
              <InfinityIcon className="size-3.5" /> No limit
            </button>
          )}
        </div>
        <Segmented size="sm" label={`Availability of ${p.name}`} value={p.status ?? 'available'} onChange={setStatus} options={STATUS_OPTIONS} />
      </div>

      <TrackStockModal open={trackOpen} name={p.name} onClose={() => setTrackOpen(false)} onSave={(n) => (setTrackOpen(false), setStock(n))} />
    </div>
  )
}

function TrackStockModal({ open, name, onClose, onSave }: { open: boolean; name: string; onClose: () => void; onSave: (n: number) => void }) {
  const [n, setN] = useState(20)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`How many ${name} can you sell?`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onSave(n)}>
            Start counting
          </Button>
        </>
      }
    >
      <p className="text-[14px] text-muted">Each order takes portions off this number. At zero the item shows as sold out, and guests (and the AI waiter) can't order more than what's left.</p>
      <div className="mt-5 flex justify-center">
        <Stepper value={n} onChange={setN} label="portions" />
      </div>
    </Modal>
  )
}

// ───────── Categories ─────────

function CategoriesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { catalog } = useStore()
  const { toast, confirm } = useFeedback()
  const [edit, setEdit] = useState<{ id?: string; icon: string; en: string; ms: string; zh: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!catalog) return null
  const cats = catalog.categories.filter((c) => c.active !== false)
  const count = (id: string) => catalog.products.filter((p) => p.category === id && !p.archived).length

  const move = async (i: number, dir: -1 | 1) => {
    const ids = cats.map((c) => c.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    try {
      await api('/api/admin/categories/reorder', { body: { ids } })
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }
  const save = async () => {
    if (!edit) return
    if (!edit.en.trim()) return setErr('Give the category a name.')
    setBusy(true)
    setErr(null)
    try {
      const body = { label: { en: edit.en, ms: edit.ms, zh: edit.zh }, icon: edit.icon || 'general' }
      if (edit.id) await api(`/api/admin/categories/${edit.id}`, { method: 'PUT', body })
      else await api('/api/admin/categories', { body })
      toast(edit.id ? 'Category saved' : 'Category added')
      setEdit(null)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (c: Category) => {
    if (!(await confirm({ title: `Delete “${c.label.en}”?`, text: 'Guests will no longer see this category.', confirm: 'Delete', danger: true }))) return
    try {
      await api(`/api/admin/categories/${c.id}`, { method: 'DELETE' })
      toast('Category deleted')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Categories" size="md">
      {edit ? (
        <div className="flex flex-col gap-4">
          <Field label="Name (English)">
            <Input autoFocus value={edit.en} onChange={(e) => setEdit({ ...edit, en: e.target.value })} placeholder="e.g. Rice meals" />
          </Field>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Icon</p>
            <IconPicker value={edit.icon} onChange={(icon) => setEdit({ ...edit, icon })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bahasa Melayu" hint="Optional — English is used if empty">
              <Input value={edit.ms} onChange={(e) => setEdit({ ...edit, ms: e.target.value })} />
            </Field>
            <Field label="中文" hint="Optional">
              <Input value={edit.zh} onChange={(e) => setEdit({ ...edit, zh: e.target.value })} />
            </Field>
          </div>
          {err && <p className="text-[13px] font-medium text-red-dark">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Back
            </Button>
            <Button variant="primary" loading={busy} onClick={save}>
              Save category
            </Button>
          </div>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {cats.map((c, i) => (
              <li key={c.id} className="flex items-center gap-2 py-2 pr-2 pl-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-cream text-ink-2">
                  <CategoryIcon icon={c.icon} className="size-[18px]" />
                </span>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEdit({ id: c.id, icon: c.icon, en: c.label.en, ms: c.label.ms === c.label.en ? '' : c.label.ms, zh: c.label.zh === c.label.en ? '' : c.label.zh })}>
                  <div className="truncate text-[14.5px] font-semibold hover:underline">{c.label.en}</div>
                  <div className="text-[12.5px] text-muted">{plural(count(c.id), 'item')}</div>
                </button>
                <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp className="size-4" />
                </IconButton>
                <IconButton label="Move down" disabled={i === cats.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown className="size-4" />
                </IconButton>
                <IconButton label={`Delete ${c.label.en}`} disabled={count(c.id) > 0} title={count(c.id) > 0 ? 'Move or remove its items first' : `Delete ${c.label.en}`} onClick={() => remove(c)} className="hover:text-red-dark">
                  <Trash2 className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
          <Button className="mt-4 w-full" icon={<Plus className="size-4" />} onClick={() => setEdit({ icon: 'general', en: '', ms: '', zh: '' })}>
            New category
          </Button>
          <p className="mt-3 text-[12.5px] text-faint">The order here is the order guests see. A category can be deleted once it has no items.</p>
        </>
      )}
    </Modal>
  )
}
