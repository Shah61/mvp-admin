import { DEALS, PRODUCTS, getProduct, onCatalogChange } from '../data/menu'
import type { AppliedDeal, Deal, LineItem, LineMode, Product, Size } from '../data/types'
import { MEAL_DRINK_UPCHARGE, MEAL_SIDE_UPCHARGE } from '../data/menu'
import { linesTotal, round } from './pricing'

// Generic deal engine: works from deal data and menu data only, no vendor rules.
// The AI decides whether to offer a deal; this code decides whether it really fits
// the order and what it really saves.

/** Meal deals derived from each product's meal config: main + side + drink. */
function mealDeals(products: Product[]): Deal[] {
  const out: Deal[] = []
  for (const p of products) {
    if (!p.meal || p.meal.only) continue
    const sizes: Size[] = p.meal.largeUpcharge ? ['M', 'L'] : ['M']
    for (const size of sizes) {
      out.push({
        id: `meal:${p.id}:${size}`,
        name: `${p.name} ${p.meal.label ?? 'Meal'}${sizes.length > 1 && size === 'L' ? ' (Large)' : ''}`,
        price: round(p.meal.price + (size === 'L' ? (p.meal.largeUpcharge ?? 0) : 0)),
        image: p.id,
        slots: [
          { pick: 1, from: [p.id] },
          { pick: 1, from: p.meal.sideChoices, size: getProduct(p.meal.defaultSide).sizes ? size : undefined, upcharge: MEAL_SIDE_UPCHARGE },
          { pick: 1, from: p.meal.drinkChoices, size: getProduct(p.meal.defaultDrink).sizes ? size : undefined, upcharge: MEAL_DRINK_UPCHARGE },
        ],
      })
    }
  }
  return out
}

/** Every deal the order can use: the restaurant's deals plus each product's meal. Rebuilt when the menu changes. */
export const ALL_DEALS: Deal[] = []
export const DEAL_MAP: Record<string, Deal> = {}

function rebuildDeals() {
  ALL_DEALS.splice(0, ALL_DEALS.length, ...DEALS, ...mealDeals(PRODUCTS))
  for (const k of Object.keys(DEAL_MAP)) delete DEAL_MAP[k]
  for (const d of ALL_DEALS) DEAL_MAP[d.id] = d
}
rebuildDeals()
onCatalogChange(rebuildDeals)

interface Unit {
  lineId: string
  productId: string
  mode: LineMode
  size?: Size
  /** Standard price of one unit, before drink/side upcharges and modifiers. */
  base: number
}

function basePrice(l: LineItem): number {
  const p = getProduct(l.productId)
  if (p.meal && l.mode === 'meal') return p.meal.price + (l.size === 'L' ? (p.meal.largeUpcharge ?? 0) : 0)
  if (p.sizes) return p.sizes[l.size ?? 'M']
  return p.price
}

function units(lines: LineItem[], used: Map<string, number>, only?: Set<string>): Unit[] {
  const out: Unit[] = []
  for (const l of lines) {
    if (only && !only.has(l.id)) continue
    const free = l.qty - (used.get(l.id) ?? 0)
    for (let i = 0; i < free; i++) out.push({ lineId: l.id, productId: l.productId, mode: l.mode, size: l.size, base: basePrice(l) })
  }
  return out
}

export interface DealFit {
  deal: Deal
  /** Units taken from each line. */
  take: Map<string, number>
  lineIds: string[]
  /** Normal price of the covered units minus the deal price. */
  saving: number
}

/** Try to fill every slot from the free units, preferring the priciest (biggest saving). */
function match(deal: Deal, pool: Unit[]): DealFit | null {
  const left = [...pool].sort((a, b) => b.base - a.base)
  const take = new Map<string, number>()
  let normal = 0
  let cost = deal.price
  for (const slot of deal.slots) {
    for (let n = 0; n < slot.pick; n++) {
      const i = left.findIndex((u) => slot.from.includes(u.productId) && u.mode === (slot.mode ?? 'alacarte') && (!slot.size || (u.size ?? 'M') === slot.size))
      if (i < 0) return null
      const [u] = left.splice(i, 1)
      take.set(u.lineId, (take.get(u.lineId) ?? 0) + 1)
      normal += u.base
      cost += slot.upcharge?.[u.productId] ?? 0
    }
  }
  const saving = round(normal - cost)
  return saving > 0 ? { deal, take, lineIds: [...take.keys()], saving } : null
}

const addUsed = (used: Map<string, number>, take: Map<string, number>) => {
  for (const [id, n] of take) used.set(id, (used.get(id) ?? 0) + n)
}

/** Applied deals that still fit the cart (lines may have changed since), with their savings. */
export function activeDeals(lines: LineItem[], applied: AppliedDeal[] = []): { fits: DealFit[]; used: Map<string, number> } {
  const used = new Map<string, number>()
  const fits: DealFit[] = []
  for (const a of applied) {
    const deal = DEAL_MAP[a.dealId]
    if (!deal) continue
    const fit = match(deal, units(lines, used, new Set(a.lineIds)))
    if (!fit) continue
    addUsed(used, fit.take)
    fits.push(fit)
  }
  return { fits, used }
}

export const dealKey = (dealId: string, lineIds: string[]) => `${dealId}@${[...lineIds].sort().join(',')}`

/** Cheaper deals that fit the items not already in a deal, best saving first. Declined offers stay out. */
export function fittingDeals(lines: LineItem[], applied: AppliedDeal[] = [], declined: string[] = []): DealFit[] {
  const { used } = activeDeals(lines, applied)
  const pool = units(lines, used)
  const out: DealFit[] = []
  for (const deal of ALL_DEALS) {
    const fit = match(deal, pool)
    if (fit && !declined.includes(dealKey(deal.id, fit.lineIds)) && !declined.includes(deal.id)) out.push(fit)
  }
  return out.sort((a, b) => b.saving - a.saving)
}

export function fitFor(dealId: string, lines: LineItem[], applied: AppliedDeal[] = []): DealFit | null {
  const deal = DEAL_MAP[dealId]
  if (!deal) return null
  return match(deal, units(lines, activeDeals(lines, applied).used))
}

export const dealSavings = (lines: LineItem[], applied: AppliedDeal[] = []) =>
  round(activeDeals(lines, applied).fits.reduce((n, f) => n + f.saving, 0))

/** What the guest pays: items minus savings from deals that still fit. */
export const orderTotal = (lines: LineItem[], applied: AppliedDeal[] = []) => round(linesTotal(lines) - dealSavings(lines, applied))

/** Checked deal facts for the AI: what's applied, and what else fits (never declined ones). */
export function dealHints(lines: LineItem[], applied: AppliedDeal[] = [], declined: string[] = []): string {
  const active = activeDeals(lines, applied).fits
  const fits = fittingDeals(lines, applied, declined).slice(0, 3)
  const out: string[] = []
  if (active.length) out.push(`Deals applied: ${active.map((f) => `${f.deal.name} (save RM${f.saving.toFixed(2)})`).join('; ')}`)
  out.push(
    fits.length
      ? `DEALS THAT FIT (prices checked): ${fits.map((f) => `${f.deal.id} = ${f.deal.name}, save RM${f.saving.toFixed(2)}`).join('; ')}`
      : 'DEALS THAT FIT: none',
  )
  const declinedFits = ALL_DEALS.map((d) => fitFor(d.id, lines, applied)).filter(
    (f): f is DealFit => !!f && !fits.some((x) => x.deal.id === f.deal.id) && (declined.includes(f.deal.id) || declined.includes(dealKey(f.deal.id, f.lineIds))),
  )
  if (declinedFits.length) out.push(`DECLINED EARLIER (offer again only if the guest asks for it now): ${declinedFits.map((f) => `${f.deal.id} = ${f.deal.name}`).join('; ')}`)
  return out.join('\n')
}
