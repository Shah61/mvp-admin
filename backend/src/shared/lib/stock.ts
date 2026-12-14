import { PRODUCT_MAP } from '../data/menu'
import type { LineItem, Product } from '../data/types'

// Stock rules shared by the guest app, the AI server and order placement.
// A product's stock counts portions; a meal also uses one of its side and drink.

/** Units of each product these lines use, meal sides and drinks included. */
export function stockNeeds(lines: LineItem[]): Map<string, number> {
  const out = new Map<string, number>()
  const add = (id: string | undefined, n: number) => id && out.set(id, (out.get(id) ?? 0) + n)
  for (const l of lines) {
    add(l.productId, l.qty)
    if (l.mode === 'meal') {
      add(l.sideId, l.qty)
      add(l.drinkId, l.qty)
    }
  }
  return out
}

/** Portions left, or null when the restaurant doesn't count this item. */
export function stockLeft(p: Product | undefined): number | null {
  return p && typeof p.stock === 'number' ? Math.max(0, p.stock) : null
}

/** Can a guest order this item right now? */
export function isOrderable(p: Product | undefined): boolean {
  return !!p && !p.hidden && !p.soldOut && p.status !== 'sold_out' && p.status !== 'unavailable' && !p.archived
}

export interface StockProblem {
  productId: string
  name: string
  need: number
  /** 0 when sold out or unavailable. */
  left: number
}

/** Items in these lines that can't be served in the asked quantity. */
export function stockProblems(lines: LineItem[]): StockProblem[] {
  const out: StockProblem[] = []
  for (const [id, need] of stockNeeds(lines)) {
    const p: Product | undefined = PRODUCT_MAP[id]
    if (!p || !isOrderable(p)) out.push({ productId: id, name: p?.name ?? id, need, left: 0 })
    else {
      const left = stockLeft(p)
      if (left !== null && left < need) out.push({ productId: id, name: p.name, need, left })
    }
  }
  return out
}
