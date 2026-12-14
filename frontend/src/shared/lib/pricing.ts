import { MEAL_DRINK_UPCHARGE, MEAL_SIDE_UPCHARGE, MODIFIERS, PRODUCT_MAP, getProduct } from '../data/menu'
import type { Lang, LineItem, Product } from '../data/types'

export const money = (n: number) => `RM ${n.toFixed(2)}`
export const moneyShort = (n: number) => `RM${n.toFixed(2)}`

export function isMealCapable(p: Product) {
  return !!p.meal
}

export function unitPrice(line: LineItem): number {
  const p = getProduct(line.productId)
  let price: number
  if (p.meal && line.mode === 'meal') {
    price = p.meal.price
    if (line.size === 'L' && p.meal.largeUpcharge) price += p.meal.largeUpcharge
    price += MEAL_DRINK_UPCHARGE[line.drinkId ?? p.meal.defaultDrink] ?? 0
    price += MEAL_SIDE_UPCHARGE[line.sideId ?? p.meal.defaultSide] ?? 0
  } else if (p.sizes) {
    price = p.sizes[line.size ?? 'M']
  } else {
    price = p.price
  }
  for (const m of line.modifiers) price += MODIFIERS[m]?.price ?? 0
  return round(price)
}

export const lineTotal = (line: LineItem) => round((line.unitPrice ?? unitPrice(line)) * line.qty)
export const linesTotal = (lines: LineItem[]) => round(lines.reduce((s, l) => s + lineTotal(l), 0))
export const linesCount = (lines: LineItem[]) => lines.reduce((s, l) => s + l.qty, 0)

export function round(n: number) {
  return Math.round(n * 100) / 100
}

const MEAL_WORD: Record<Lang, string> = { en: 'Meal', ms: 'Set', zh: '套餐' }
const SIZE_WORD: Record<Lang, { M: string; L: string }> = {
  en: { M: 'Medium', L: 'Large' },
  ms: { M: 'Sederhana', L: 'Besar' },
  zh: { M: '中份', L: '大份' },
}
const DRINK_WORD: Record<Lang, string> = { en: 'Drink', ms: 'Air', zh: '饮料' }
const SIDE_WORD: Record<Lang, string> = { en: 'Side', ms: 'Sampingan', zh: '小食' }

export const sizeWord = (lang: Lang, s: 'M' | 'L') => SIZE_WORD[lang][s]

/** Customer-facing title, e.g. "Spicy Chicken McDeluxe Meal". */
export function lineTitle(line: LineItem, lang: Lang = 'en'): string {
  const p = getProduct(line.productId)
  if (p.meal && line.mode === 'meal' && !p.meal.only) {
    const word = p.meal.label === 'Breakfast Meal' ? (lang === 'en' ? 'Breakfast Meal' : MEAL_WORD[lang]) : MEAL_WORD[lang]
    return lang === 'zh' ? `${p.name} ${word}` : `${p.name} ${word}`
  }
  return p.name
}

/** Customer-facing detail chips: size, drink, side, flavour, modifiers. */
export function lineDetails(line: LineItem, lang: Lang = 'en'): string[] {
  const p = getProduct(line.productId)
  const out: string[] = []
  if (p.meal && line.mode === 'meal') {
    if (p.meal.largeUpcharge) out.push(SIZE_WORD[lang][line.size ?? 'M'])
    const drink = PRODUCT_MAP[line.drinkId ?? p.meal.defaultDrink]
    const side = PRODUCT_MAP[line.sideId ?? p.meal.defaultSide]
    if (drink) out.push(`${DRINK_WORD[lang]}: ${drink.name}`)
    if (side) out.push(`${SIDE_WORD[lang]}: ${side.name}`)
  } else if (p.sizes) {
    out.push(SIZE_WORD[lang][line.size ?? 'M'])
  }
  if (line.flavour && p.flavours) {
    const f = p.flavours.find((x) => x.id === line.flavour)
    if (f) out.push(f.label[lang])
  }
  for (const m of line.modifiers) {
    const mod = MODIFIERS[m]
    if (mod) out.push(mod.label[lang])
  }
  if (line.note) out.push(`“${line.note}”`)
  return out
}

export interface KitchenLine {
  qty: number
  title: string
  badges: string[]
  details: { text: string; tone: 'remove' | 'extra' | 'swap' | 'info' }[]
  note?: string
}

/** Kitchen-facing representation (always English, uppercase flags). */
export function kitchenLine(line: LineItem): KitchenLine {
  const p = getProduct(line.productId)
  const badges: string[] = []
  const details: KitchenLine['details'] = []
  if (p.meal && line.mode === 'meal') {
    badges.push(p.meal.only ? 'HAPPY MEAL' : 'MEAL')
    if (p.meal.largeUpcharge) badges.push(line.size === 'L' ? 'LARGE' : 'MED')
    const drinkId = line.drinkId ?? p.meal.defaultDrink
    const sideId = line.sideId ?? p.meal.defaultSide
    details.push({
      text: `Drink: ${PRODUCT_MAP[drinkId]?.name ?? drinkId}`,
      tone: drinkId !== p.meal.defaultDrink ? 'swap' : 'info',
    })
    details.push({
      text: `Side: ${PRODUCT_MAP[sideId]?.name ?? sideId}`,
      tone: sideId !== p.meal.defaultSide ? 'swap' : 'info',
    })
  } else if (p.sizes) {
    badges.push(line.size === 'L' ? 'LARGE' : 'MED')
  }
  if (line.flavour && p.flavours) {
    const f = p.flavours.find((x) => x.id === line.flavour)
    if (f) badges.push(f.label.en.toUpperCase())
  }
  for (const m of line.modifiers) {
    const mod = MODIFIERS[m]
    if (mod) details.push({ text: mod.kitchen, tone: mod.kind === 'extra' ? 'extra' : 'remove' })
  }
  if (p.bundle) for (const b of p.bundle) details.push({ text: b, tone: 'info' })
  return { qty: line.qty, title: p.name, badges, details, note: line.note }
}

/** Two lines describe the same configured item (used to merge duplicates). */
export function sameConfig(a: LineItem, b: LineItem) {
  return (
    a.productId === b.productId &&
    a.mode === b.mode &&
    (a.size ?? 'M') === (b.size ?? 'M') &&
    (a.drinkId ?? '') === (b.drinkId ?? '') &&
    (a.sideId ?? '') === (b.sideId ?? '') &&
    (a.flavour ?? '') === (b.flavour ?? '') &&
    (a.note ?? '') === (b.note ?? '') &&
    [...a.modifiers].sort().join() === [...b.modifiers].sort().join()
  )
}

/** Normalise a line so meal defaults are explicit. */
export function normaliseLine(line: LineItem): LineItem {
  const p = getProduct(line.productId)
  const out: LineItem = { ...line, modifiers: [...new Set(line.modifiers)] }
  if (p.meal?.only) out.mode = 'meal'
  if (!p.meal) out.mode = 'alacarte'
  if (out.mode === 'meal' && p.meal) {
    out.drinkId = out.drinkId ?? p.meal.defaultDrink
    out.sideId = out.sideId ?? p.meal.defaultSide
    if (!p.meal.drinkChoices.includes(out.drinkId)) out.drinkId = p.meal.defaultDrink
    if (!p.meal.sideChoices.includes(out.sideId)) out.sideId = p.meal.defaultSide
    out.size = p.meal.largeUpcharge ? (out.size ?? 'M') : undefined
  } else {
    delete out.drinkId
    delete out.sideId
    out.size = p.sizes ? (out.size ?? 'M') : undefined
  }
  if (p.flavours && !out.flavour) out.flavour = p.flavours[0].id
  if (!p.flavours) delete out.flavour
  // Drop modifiers the product doesn't support.
  const allowed = new Set(p.modifiers ?? [])
  out.modifiers = out.modifiers.filter((m) => allowed.has(m))
  return out
}
