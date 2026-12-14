import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ImagePlus, Languages, Link2, Plus, Trash2, X } from 'lucide-react'
import type { Lang, Product, ProductStatus, Tag } from '@/data/types'
import { api, errorText } from '../lib/api'
import { activeModifiers, activeProducts, useStore } from '../lib/store'
import { preparePhoto } from '../lib/image'
import { rm, timeAgo } from '../lib/format'
import { Badge, Button, ChipsInput, Drawer, Field, Input, Segmented, Select, Spinner, Stepper, Switch, Textarea, Thumb, cx, useFeedback } from '../ui/kit'
import { STATUS_OPTIONS } from './Menu'

const TAGS: { id: Tag; label: string }[] = [
  { id: 'bestseller', label: 'Bestseller' },
  { id: 'new', label: 'New' },
  { id: 'spicy', label: 'Spicy' },
  { id: 'value', label: 'Good value' },
  { id: 'kids', label: 'For kids' },
  { id: 'sharing', label: 'For sharing' },
  { id: 'light', label: 'Light' },
  { id: 'sweet', label: 'Sweet' },
  { id: 'local', label: 'Local favourite' },
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'chicken', label: 'Chicken' },
  { id: 'beef', label: 'Beef' },
  { id: 'fish', label: 'Fish' },
]

type Text3 = Record<Lang, string>
interface Form {
  name: string
  nameZh: string
  nameMs: string
  category: string
  image: string
  price: string
  wasPrice: string
  desc: Text3
  status: ProductStatus
  track: boolean
  stock: number
  hasSizes: boolean
  largePrice: string
  hasMeal: boolean
  meal: { price: string; largeUpcharge: string; drinkChoices: string[]; sideChoices: string[]; defaultDrink: string; defaultSide: string; only: boolean; label: string }
  flavours: { id: string; label: Text3 }[]
  modifiers: string[]
  tags: Tag[]
  aliases: string[]
  kcal: string
  bundle: string[]
  mealUpcharge: string
}

const num = (s: string) => (s.trim() === '' ? null : Number(s))
const str = (n: number | null | undefined) => (n == null ? '' : String(n))
const cash = (n: number | null | undefined) => (n == null ? '' : n.toFixed(2))
const other = (l: Text3, k: 'ms' | 'zh') => (l[k] && l[k] !== l.en ? l[k] : '')

function toForm(p: Product | null, category: string): Form {
  return {
    name: p?.name ?? '',
    nameZh: p?.localName?.zh ?? '',
    nameMs: p?.localName?.ms ?? '',
    category: p?.category ?? category,
    image: p?.image ?? '',
    price: cash(p?.price),
    wasPrice: cash(p?.wasPrice),
    desc: p ? { en: p.desc.en, ms: other(p.desc, 'ms'), zh: other(p.desc, 'zh') } : { en: '', ms: '', zh: '' },
    status: p?.status ?? 'available',
    track: typeof p?.stock === 'number',
    stock: typeof p?.stock === 'number' ? p.stock : 20,
    hasSizes: !!p?.sizes,
    largePrice: cash(p?.sizes?.L),
    hasMeal: !!p?.meal,
    meal: {
      price: cash(p?.meal?.price),
      largeUpcharge: cash(p?.meal?.largeUpcharge),
      drinkChoices: p?.meal?.drinkChoices ?? [],
      sideChoices: p?.meal?.sideChoices ?? [],
      defaultDrink: p?.meal?.defaultDrink ?? '',
      defaultSide: p?.meal?.defaultSide ?? '',
      only: !!p?.meal?.only,
      label: p?.meal?.label ?? '',
    },
    flavours: (p?.flavours ?? []).map((f) => ({ id: f.id, label: { en: f.label.en, ms: other(f.label, 'ms'), zh: other(f.label, 'zh') } })),
    modifiers: p?.modifiers ?? [],
    tags: p?.tags ?? [],
    aliases: p?.aliases ?? [],
    kcal: str(p?.kcal),
    bundle: p?.bundle ?? [],
    mealUpcharge: cash(p?.mealUpcharge),
  }
}

/** Checks the form like the server will, in plain words, before sending. */
function validate(f: Form): Record<string, string> {
  const e: Record<string, string> = {}
  const money = (s: string) => s.trim() !== '' && Number.isFinite(Number(s)) && Number(s) >= 0
  if (!f.name.trim()) e.name = 'Give the item a name.'
  if (!money(f.price)) e.price = 'Enter a price, e.g. 12.90'
  if (f.wasPrice && !money(f.wasPrice)) e.wasPrice = 'Enter a number or leave empty.'
  if (!f.desc.en.trim()) e.desc = 'A short English description helps guests and the AI waiter.'
  if (f.hasSizes) {
    if (!money(f.largePrice)) e.largePrice = 'Enter the Large price.'
    else if (Number(f.largePrice) < Number(f.price)) e.largePrice = 'Large should not cost less than the regular price.'
  }
  if (f.hasMeal) {
    if (!money(f.meal.price)) e.mealPrice = 'Enter the meal price.'
    if (f.meal.largeUpcharge && !money(f.meal.largeUpcharge)) e.mealPrice = 'Enter a number for the Large extra, or leave empty.'
    if (!f.meal.drinkChoices.length) e.mealDrinks = 'Pick at least one drink.'
    if (!f.meal.sideChoices.length) e.mealSides = 'Pick at least one side.'
  }
  if (f.flavours.some((x) => !x.label.en.trim())) e.flavours = 'Every flavour needs an English name.'
  if (f.kcal && (!Number.isInteger(Number(f.kcal)) || Number(f.kcal) < 0)) e.kcal = 'Whole number of calories, or leave empty.'
  if (f.mealUpcharge && !money(f.mealUpcharge)) e.mealUpcharge = 'Enter a number or leave empty.'
  return e
}

const slug = (s: string, i: number) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || `flavour-${i + 1}`

function toBody(f: Form, sendStock: boolean) {
  const loc = (l: Text3) => ({ en: l.en.trim(), ms: l.ms.trim() || undefined, zh: l.zh.trim() || undefined })
  const body: Record<string, unknown> = {
    name: f.name.trim(),
    localName: f.nameZh.trim() || f.nameMs.trim() ? { zh: f.nameZh.trim() || undefined, ms: f.nameMs.trim() || undefined } : null,
    category: f.category,
    image: f.image.trim(),
    price: Number(f.price),
    wasPrice: num(f.wasPrice),
    desc: loc(f.desc),
    status: f.status,
    sizes: f.hasSizes ? { M: Number(f.price), L: Number(f.largePrice) } : null,
    meal: f.hasMeal
      ? {
          price: Number(f.meal.price),
          largeUpcharge: num(f.meal.largeUpcharge),
          drinkChoices: f.meal.drinkChoices,
          sideChoices: f.meal.sideChoices,
          defaultDrink: f.meal.drinkChoices.includes(f.meal.defaultDrink) ? f.meal.defaultDrink : f.meal.drinkChoices[0],
          defaultSide: f.meal.sideChoices.includes(f.meal.defaultSide) ? f.meal.defaultSide : f.meal.sideChoices[0],
          only: f.meal.only || undefined,
          label: f.meal.label.trim() || undefined,
        }
      : null,
    flavours: f.flavours.length ? f.flavours.map((x, i) => ({ id: x.id || slug(x.label.en, i), label: loc(x.label) })) : null,
    modifiers: f.modifiers,
    tags: f.tags,
    aliases: f.aliases.map((a) => a.toLowerCase()),
    kcal: num(f.kcal),
    bundle: f.bundle.length ? f.bundle : null,
    mealUpcharge: num(f.mealUpcharge),
  }
  // Stock is only sent when the owner changed it here, so portions sold while the
  // editor was open are not silently put back.
  if (sendStock) body.stock = f.track ? f.stock : null
  return body
}

export function ItemEditor({ product, defaultCategory, onClose }: { product: Product | null; defaultCategory?: string; onClose: () => void }) {
  const { catalog, putProduct } = useStore()
  const { toast, confirm } = useFeedback()
  const initial = useMemo(() => toForm(product, defaultCategory ?? ''), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState<Form>(initial)
  const [stockTouched, setStockTouched] = useState(!product)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [more, setMore] = useState(false)
  const dirty = JSON.stringify(f) !== JSON.stringify(initial)

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const setStock = (patch: Partial<Pick<Form, 'track' | 'stock'>>) => {
    setStockTouched(true)
    setF((x) => ({ ...x, ...patch }))
  }

  if (!catalog) return null
  const products = activeProducts(catalog).filter((p) => p.id !== product?.id)
  const mods = activeModifiers(catalog)
  const cats = catalog.categories.filter((c) => c.active !== false)

  const close = async () => {
    if (dirty && !(await confirm({ title: 'Discard your changes?', text: 'What you changed in this item has not been saved.', confirm: 'Discard', danger: true }))) return
    onClose()
  }

  const save = async () => {
    const e = validate(f)
    setErrors(e)
    setServerError(null)
    if (Object.keys(e).length) return
    setSaving(true)
    try {
      const body = toBody(f, stockTouched)
      const r = product
        ? await api<{ product: Product }>(`/api/admin/products/${product.id}`, { method: 'PUT', body })
        : await api<{ product: Product }>('/api/admin/products', { body })
      putProduct(r.product)
      toast(product ? `${r.product.name} saved` : `${r.product.name} added to the menu`)
      onClose()
    } catch (err) {
      setServerError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!product) return
    const ok = await confirm({
      title: `Remove ${product.name} from the menu?`,
      text: 'Guests and the AI waiter will stop offering it straight away. Past orders keep showing it. Meal sets and deals that included it will no longer offer it.',
      confirm: 'Remove item',
      danger: true,
    })
    if (!ok) return
    try {
      await api(`/api/admin/products/${product.id}`, { method: 'DELETE' })
      toast(`${product.name} removed`)
      onClose()
    } catch (err) {
      toast(errorText(err), 'error')
    }
  }

  const err = (k: string) => errors[k] ?? null
  // Anything sold on its own can be a meal's drink or side; drinks are listed first.
  const drinkOptions = products.filter((p) => !p.meal).sort((a, b) => Number(b.category === 'drinks') - Number(a.category === 'drinks'))

  return (
    <Drawer
      open
      wide
      onClose={close}
      title={product ? product.name : 'New menu item'}
      subtitle={product ? 'Changes go live for guests and the AI waiter as soon as you save.' : 'Fill in the basics — you can add more later.'}
      footer={
        <>
          {product && (
            <Button variant="quiet-danger" icon={<Trash2 className="size-4" />} onClick={remove}>
              <span className="hidden sm:inline">Remove from menu</span>
              <span className="sm:hidden">Remove</span>
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={save} disabled={!dirty && !!product}>
              {product ? 'Save changes' : 'Add to menu'}
            </Button>
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-7">
        {(serverError || Object.keys(errors).length > 0) && (
          <div role="alert" className="rounded-xl bg-red-soft px-4 py-3 text-[14px] font-medium text-red-dark">
            {serverError ?? 'Please fix the highlighted fields.'}
          </div>
        )}

        <PhotoField value={f.image} onChange={(v) => set('image', v)} name={f.name} />

        <Section title="Basics">
          <Field label="Name" error={err('name')} htmlFor="name">
            <Input id="name" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Nasi Lemak Ayam" maxLength={80} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Chinese name" hint="Optional, shown to Chinese-speaking guests">
              <Input value={f.nameZh} onChange={(e) => set('nameZh', e.target.value)} placeholder="例如 椰浆饭" maxLength={80} />
            </Field>
            <Field label="Category">
              <Select value={f.category} onChange={(e) => set('category', e.target.value)}>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label.en}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={f.hasSizes ? 'Price (Medium)' : 'Price'} error={err('price')}>
              <Input prefix="RM" inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value.replace(/[^\d.]/g, ''))} placeholder="0.00" />
            </Field>
            <Field label="Usual price" hint="Optional: shows a promo saving" error={err('wasPrice')}>
              <Input prefix="RM" inputMode="decimal" value={f.wasPrice} onChange={(e) => set('wasPrice', e.target.value.replace(/[^\d.]/g, ''))} placeholder="—" />
            </Field>
          </div>
          <Localized label="Description" value={f.desc} onChange={(v) => set('desc', v)} error={err('desc')} multiline />
        </Section>

        <Section title="Availability" hint="Guests and the AI waiter only offer what's available, and never more than you have.">
          <Segmented label="Availability" value={f.status} onChange={(v) => set('status', v)} options={STATUS_OPTIONS} />
          <div className="rounded-2xl border border-line bg-paper p-4">
            <Switch checked={f.track} onChange={(v) => setStock({ track: v })} label="Count portions" description="Each order takes from this number. At zero the item shows as sold out." />
            {f.track && (
              <div className="mt-4 flex items-center gap-3">
                <Stepper value={f.stock} onChange={(v) => setStock({ stock: v })} label="portions in stock" />
                <span className="text-[13.5px] text-muted">portions left</span>
              </div>
            )}
          </div>
          {product && <StockHistory productId={product.id} />}
        </Section>

        <Section title="Sizes and meal set">
          <Toggle checked={f.hasSizes} onChange={(v) => set('hasSizes', v)} label="Comes in Medium and Large" description="For drinks, fries and similar items.">
            <Field label="Large price" error={err('largePrice')} className="sm:max-w-[220px]">
              <Input prefix="RM" inputMode="decimal" value={f.largePrice} onChange={(e) => set('largePrice', e.target.value.replace(/[^\d.]/g, ''))} />
            </Field>
          </Toggle>
          <Toggle checked={f.hasMeal} onChange={(v) => set('hasMeal', v)} label="Can be ordered as a meal set" description="The item plus a side and a drink, at a set price.">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Meal price" error={err('mealPrice')}>
                <Input prefix="RM" inputMode="decimal" value={f.meal.price} onChange={(e) => set('meal', { ...f.meal, price: e.target.value.replace(/[^\d.]/g, '') })} />
              </Field>
              <Field label="Extra for Large meal" hint="Leave empty if there's no Large meal">
                <Input prefix="RM" inputMode="decimal" value={f.meal.largeUpcharge} onChange={(e) => set('meal', { ...f.meal, largeUpcharge: e.target.value.replace(/[^\d.]/g, '') })} />
              </Field>
            </div>
            <ProductPick label="Drinks guests can choose" error={err('mealDrinks')} options={drinkOptions} value={f.meal.drinkChoices} onChange={(v) => set('meal', { ...f.meal, drinkChoices: v })} defaultId={f.meal.defaultDrink || f.meal.drinkChoices[0]} onDefault={(id) => set('meal', { ...f.meal, defaultDrink: id })} />
            <ProductPick label="Sides guests can choose" error={err('mealSides')} options={products.filter((p) => !p.meal)} value={f.meal.sideChoices} onChange={(v) => set('meal', { ...f.meal, sideChoices: v })} defaultId={f.meal.defaultSide || f.meal.sideChoices[0]} onDefault={(id) => set('meal', { ...f.meal, defaultSide: id })} />
            <Switch checked={f.meal.only} onChange={(v) => set('meal', { ...f.meal, only: v })} label="Only sold as a meal" description="Like a kids' meal: there's no single-item price." />
          </Toggle>
        </Section>

        <Section title="Flavours" hint="Optional. For example Original and Spicy.">
          {err('flavours') && <p className="text-[12.5px] font-medium text-red-dark">{err('flavours')}</p>}
          {f.flavours.map((fl, i) => (
            <div key={i} className="flex items-start gap-2">
              <div className="grid flex-1 gap-2 sm:grid-cols-3">
                <Input value={fl.label.en} placeholder="English" aria-label={`Flavour ${i + 1} in English`} onChange={(e) => set('flavours', f.flavours.map((x, j) => (j === i ? { ...x, label: { ...x.label, en: e.target.value } } : x)))} />
                <Input value={fl.label.ms} placeholder="Bahasa Melayu" aria-label={`Flavour ${i + 1} in Malay`} onChange={(e) => set('flavours', f.flavours.map((x, j) => (j === i ? { ...x, label: { ...x.label, ms: e.target.value } } : x)))} />
                <Input value={fl.label.zh} placeholder="中文" aria-label={`Flavour ${i + 1} in Chinese`} onChange={(e) => set('flavours', f.flavours.map((x, j) => (j === i ? { ...x, label: { ...x.label, zh: e.target.value } } : x)))} />
              </div>
              <Button variant="ghost" aria-label={`Remove flavour ${i + 1}`} onClick={() => set('flavours', f.flavours.filter((_, j) => j !== i))} className="px-2.5">
                <X className="size-4" />
              </Button>
            </div>
          ))}
          {f.flavours.length < 8 && (
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('flavours', [...f.flavours, { id: '', label: { en: '', ms: '', zh: '' } }])} className="self-start">
              Add flavour
            </Button>
          )}
        </Section>

        <Section title="Add-ons and changes" hint="What guests can add or leave out. Manage the list under Add-ons.">
          {mods.length ? (
            <div className="flex flex-col gap-3">
              {(['extra', 'remove', 'drink'] as const).map((kind) => {
                const list = mods.filter((m) => m.kind === kind)
                if (!list.length) return null
                return (
                  <div key={kind}>
                    <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-faint uppercase">{kind === 'extra' ? 'Extras' : kind === 'remove' ? 'Leave out' : 'Drink options'}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.map((m) => (
                        <Chip key={m.id} on={f.modifiers.includes(m.id)} onClick={() => set('modifiers', f.modifiers.includes(m.id) ? f.modifiers.filter((x) => x !== m.id) : [...f.modifiers, m.id])}>
                          {m.label.en}
                          {m.price ? <span className="opacity-60"> +{rm(m.price)}</span> : null}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="text-[13.5px] text-muted">No add-ons yet.</p>
          )}
        </Section>

        <Section title="Labels" hint="Help guests (and the AI waiter) find and recommend it.">
          <div className="flex flex-wrap gap-1.5">
            {TAGS.map((t) => (
              <Chip key={t.id} on={f.tags.includes(t.id)} onClick={() => set('tags', f.tags.includes(t.id) ? f.tags.filter((x) => x !== t.id) : [...f.tags, t.id])}>
                {t.label}
              </Chip>
            ))}
          </div>
          <Field label="Other names guests use" hint="Nicknames and spellings in any language, e.g. “nasi lemak”, “椰浆饭”, “NL”. The AI waiter matches these.">
            <ChipsInput values={f.aliases} onChange={(v) => set('aliases', v)} placeholder="Type a name and press Enter" />
          </Field>
        </Section>

        <div>
          <button type="button" onClick={() => setMore((m) => !m)} className="flex items-center gap-1.5 text-[14px] font-semibold text-ink-2 hover:text-ink" aria-expanded={more}>
            <ChevronDown className={cx('size-4 transition', more && 'rotate-180')} /> More options
          </button>
          {more && (
            <div className="mt-4 flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Malay name" hint="Optional, if different from the name">
                  <Input value={f.nameMs} onChange={(e) => set('nameMs', e.target.value)} />
                </Field>
                <Field label="Calories (kcal)" error={err('kcal')}>
                  <Input inputMode="numeric" value={f.kcal} onChange={(e) => set('kcal', e.target.value.replace(/[^\d]/g, ''))} />
                </Field>
              </div>
              <Field label="Extra charge when picked inside a meal" hint="E.g. a premium drink that costs RM 1.00 more in a meal set" error={err('mealUpcharge')}>
                <Input prefix="RM" inputMode="decimal" value={f.mealUpcharge} onChange={(e) => set('mealUpcharge', e.target.value.replace(/[^\d.]/g, ''))} className="sm:max-w-[220px]" />
              </Field>
              <Field label="What's inside (for bundles)" hint="Shown to the kitchen, e.g. “2 × McChicken”, “1 × Large Fries”">
                <ChipsInput values={f.bundle} onChange={(v) => set('bundle', v)} max={12} placeholder="Type and press Enter" />
              </Field>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  )
}

// ───────── Pieces ─────────

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5">
      <div>
        <h3 className="font-display text-[16px] font-semibold">{title}</h3>
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Toggle({ checked, onChange, label, description, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; description: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <Switch checked={checked} onChange={onChange} label={label} description={description} />
      {checked && <div className="mt-4 flex flex-col gap-4 border-t border-line pt-4">{children}</div>}
    </div>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx('h-8 rounded-full border px-3 text-[13px] font-semibold transition', on ? 'border-ink bg-ink text-paper' : 'border-line-2/80 bg-white text-ink-2 hover:border-ink/40')}
    >
      {children}
    </button>
  )
}

function Localized({ label, value, onChange, error, multiline }: { label: string; value: Text3; onChange: (v: Text3) => void; error?: string | null; multiline?: boolean }) {
  const { toast } = useFeedback()
  const [busy, setBusy] = useState(false)
  const C = multiline ? Textarea : Input
  const translate = async () => {
    if (!value.en.trim()) return toast('Write the English text first.', 'error')
    setBusy(true)
    try {
      const r = await api<{ ms: string; zh: string }>('/api/admin/translate', { body: { text: value.en } })
      onChange({ ...value, ms: r.ms, zh: r.zh })
      toast('Translated — please check the wording')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <span className="text-[13px] font-semibold text-ink-2">{label}</span>
        <Button size="sm" variant="ghost" loading={busy} icon={<Languages className="size-3.5" />} onClick={translate}>
          Translate to BM & 中文
        </Button>
      </div>
      <C value={value.en} onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange({ ...value, en: e.target.value })} placeholder="English" aria-label={`${label} in English`} maxLength={400} />
      {error && <p className="text-[12.5px] font-medium text-red-dark">{error}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <C value={value.ms} onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange({ ...value, ms: e.target.value })} placeholder="Bahasa Melayu (optional)" aria-label={`${label} in Malay`} maxLength={400} className={multiline ? 'min-h-[68px]' : ''} />
        <C value={value.zh} onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange({ ...value, zh: e.target.value })} placeholder="中文（可选）" aria-label={`${label} in Chinese`} maxLength={400} className={multiline ? 'min-h-[68px]' : ''} />
      </div>
    </div>
  )
}

function ProductPick({ label, options, value, onChange, defaultId, onDefault, error }: { label: string; options: Product[]; value: string[]; onChange: (v: string[]) => void; defaultId?: string; onDefault: (id: string) => void; error?: string | null }) {
  const [q, setQ] = useState('')
  const shown = options.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 40)
  return (
    <Field label={label} error={error} hint="Tap to include. The one marked “default” is used unless the guest picks another.">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => {
            const p = options.find((x) => x.id === id)
            const isDefault = id === defaultId
            return (
              <span key={id} className={cx('inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-[13px] font-semibold', isDefault ? 'bg-ink text-paper' : 'bg-cream-2 text-ink')}>
                <button type="button" onClick={() => onDefault(id)} title="Make default">
                  {p?.name ?? id}
                  {isDefault && <span className="ml-1.5 text-[11px] text-gold">default</span>}
                </button>
                <button type="button" aria-label={`Remove ${p?.name ?? id}`} onClick={() => onChange(value.filter((x) => x !== id))} className="grid size-5 place-items-center rounded-full opacity-70 hover:opacity-100">
                  <X className="size-3" />
                </button>
              </span>
            )
          })}
        </div>
      )}
      <div className="rounded-xl border border-line-2/80 bg-white">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items to add…" className="h-10 w-full rounded-t-xl border-b border-line bg-transparent px-3.5 text-[14px] focus:outline-none" />
        <div className="scroll-thin flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-2">
          {shown.filter((p) => !value.includes(p.id)).map((p) => (
            <button key={p.id} type="button" onClick={() => onChange([...value, p.id])} className="inline-flex h-7 items-center gap-1 rounded-full border border-line-2/70 px-2.5 text-[12.5px] font-medium text-ink-2 hover:border-ink/40 hover:text-ink">
              <Plus className="size-3" /> {p.name}
            </button>
          ))}
        </div>
      </div>
    </Field>
  )
}

function PhotoField({ value, onChange, name }: { value: string; onChange: (v: string) => void; name: string }) {
  const { toast } = useFeedback()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [linkMode, setLinkMode] = useState(false)
  const [drag, setDrag] = useState(false)

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const blob = await preparePhoto(file)
      const r = await api<{ url: string }>('/api/admin/images', { raw: blob, timeoutMs: 60_000 })
      onChange(r.url)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div
      className={cx('flex items-center gap-4 rounded-2xl border border-dashed p-3 transition', drag ? 'border-ink bg-cream' : 'border-line-2')}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void upload(e.dataTransfer.files[0])
      }}
    >
      <div className="relative">
        <Thumb src={value} alt={name ? `Photo of ${name}` : 'Item photo'} className="size-24 rounded-2xl" />
        {busy && (
          <div className="absolute inset-0 grid place-items-center rounded-2xl bg-paper/80">
            <Spinner />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">Photo</div>
        <p className="text-[12.5px] text-muted">A clear photo on a plain background works best. Drop a file here or choose one.</p>
        {linkMode ? (
          <div className="mt-2 flex gap-2">
            <Input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" className="h-9 text-[13px]" aria-label="Photo link" />
            <Button size="sm" variant="ghost" onClick={() => setLinkMode(false)}>
              Done
            </Button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" icon={<ImagePlus className="size-3.5" />} onClick={() => input.current?.click()} disabled={busy}>
              {value ? 'Change photo' : 'Upload photo'}
            </Button>
            <Button size="sm" variant="ghost" icon={<Link2 className="size-3.5" />} onClick={() => setLinkMode(true)}>
              Use a link
            </Button>
            {value && (
              <Button size="sm" variant="ghost" onClick={() => onChange('')}>
                Remove
              </Button>
            )}
          </div>
        )}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/avif" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
      </div>
    </div>
  )
}

interface Movement {
  id: number
  delta: number
  stock_after: number | null
  reason: string
  actor: string | null
  createdAt: number
}

function StockHistory({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Movement[] | null>(null)
  const load = async () => {
    setOpen((o) => !o)
    if (rows) return
    try {
      setRows((await api<{ movements: Movement[] }>(`/api/admin/stock-movements?productId=${encodeURIComponent(productId)}&limit=15`)).movements)
    } catch {
      setRows([])
    }
  }
  return (
    <div>
      <button type="button" onClick={load} className="flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink" aria-expanded={open}>
        <ChevronDown className={cx('size-3.5 transition', open && 'rotate-180')} /> Recent stock changes
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-line bg-paper">
          {!rows ? (
            <div className="grid place-items-center py-4">
              <Spinner className="size-4" />
            </div>
          ) : !rows.length ? (
            <p className="px-4 py-3 text-[13px] text-muted">No changes recorded yet.</p>
          ) : (
            <ul className="divide-y divide-line text-[13px]">
              {rows.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-4 py-2">
                  <Badge tone={m.delta < 0 ? 'gray' : 'green'} className="tnum">
                    {m.delta > 0 ? '+' : ''}
                    {m.delta}
                  </Badge>
                  <span className="flex-1 truncate text-ink-2">
                    {m.reason}
                    {m.actor ? ` · ${m.actor}` : ''}
                  </span>
                  <span className="tnum text-muted">{m.stock_after ?? '∞'} left</span>
                  <span className="w-16 text-right text-faint">{timeAgo(m.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
