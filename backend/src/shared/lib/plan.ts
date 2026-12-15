import { PRODUCTS, PRODUCT_MAP } from '../data/menu'
import type { LineItem, Product } from '../data/types'

/**
 * What a group plan covers, counted from the menu data (no hardcoded dish names):
 * a meal is one main and one drink; a drink is anything a meal can come with, or another item of
 * that category; a main is anything that can be a meal, or another item of that category; a bundle
 * counts what its contents list ("2× Spicy Chicken McDeluxe Meal (M)", "2× Coca-Cola (L)").
 */
function kinds() {
  const drinkIds = new Set(PRODUCTS.flatMap((p) => p.meal?.drinkChoices ?? []))
  const drinkCats = new Set(PRODUCTS.filter((p) => drinkIds.has(p.id)).map((p) => p.category))
  const mainCats = new Set(PRODUCTS.filter((p) => p.meal && !p.bundle).map((p) => p.category))
  const isDrink = (p: Product) => drinkIds.has(p.id) || drinkCats.has(p.category)
  const isMain = (p: Product) => !isDrink(p) && !p.bundle && (!!p.meal || mainCats.has(p.category))
  return { isDrink, isMain }
}

/** The product a bundle entry names: the longest product name or alias it contains. */
function bundleEntry(entry: string): { qty: number; product?: Product; meal: boolean } {
  const m = entry.match(/^\s*(\d+)\s*[×x]\s*(.*)$/i)
  const qty = m ? Number(m[1]) : 1
  const text = (m ? m[2] : entry).toLowerCase()
  let best: { product: Product; len: number } | undefined
  for (const p of PRODUCTS) {
    if (p.bundle) continue
    for (const key of [p.name.replace(/\s*\([^)]*\)/g, ''), ...p.aliases].map((k) => k.toLowerCase().trim())) {
      if (key.length > 2 && text.includes(key) && (!best || key.length > best.len)) best = { product: p, len: key.length }
    }
  }
  return { qty, product: best?.product, meal: /\b(?:meal|set)\b/i.test(text) }
}

/** "for 3–4 people", "untuk 3–4 orang": how many a bundle says it serves (the larger number). */
function bundleServes(p: Product): number {
  const m = p.desc.en.match(/(\d+)\s*(?:[–-]|to)\s*(\d+)\s*people|(\d+)\s*people/i)
  return m ? Number(m[2] ?? m[3]) : 0
}

export interface PlanCounts {
  mains: number
  drinks: number
  /** A bundle is in the plan: it says itself how many people it serves. */
  bundles: number
}

export function planCounts(lines: Pick<LineItem, 'productId' | 'qty' | 'mode'>[]): PlanCounts {
  const { isDrink, isMain } = kinds()
  const out: PlanCounts = { mains: 0, drinks: 0, bundles: 0 }
  for (const l of lines) {
    const p = PRODUCT_MAP[l.productId]
    if (!p) continue
    if (p.bundle) {
      // Bundles list a meal's contents too ("2× … Meal", "2× Fries", "2× Coca-Cola"): count each kind once.
      out.bundles += l.qty
      let mains = 0
      let meals = 0
      let drinks = 0
      for (const e of p.bundle) {
        const b = bundleEntry(e)
        if (!b.product) continue
        if (b.meal) meals += b.qty
        else if (isDrink(b.product)) drinks += b.qty
        else if (isMain(b.product)) mains += b.qty
      }
      out.mains += Math.max(mains + meals, bundleServes(p)) * l.qty
      out.drinks += Math.max(drinks, meals) * l.qty
    } else if (l.mode === 'meal') {
      out.mains += l.qty
      out.drinks += l.qty
    } else if (isDrink(p)) out.drinks += l.qty
    else if (isMain(p)) out.mains += l.qty
  }
  return out
}
