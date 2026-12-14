import { CATEGORY_ICONS, type CatalogData, type Category, type CategoryId, type Deal, type Modifier, type Product, type Restaurant } from './types'
import { SEED_CATALOG } from './seedMenu'

// The live menu. The backend (database) is the source of truth: these containers
// are filled from GET /api/menu and refreshed whenever the restaurant changes
// something, so every module that imports them sees current prices and stock.
// They start with the seed menu so code that runs before the first fetch works.

export const CATEGORIES: Category[] = []
export const MODIFIERS: Record<string, Modifier> = {}
/** Extra charge when a drink is chosen inside a meal. */
export const MEAL_DRINK_UPCHARGE: Record<string, number> = {}
/** Extra charge when a side is chosen inside a meal. */
export const MEAL_SIDE_UPCHARGE: Record<string, number> = {}
/** Products guests and the AI may see (not unavailable, not deleted), in menu order. */
export const PRODUCTS: Product[] = []
/** Every product, hidden ones included, so earlier orders still show their items. */
export const PRODUCT_MAP: Record<string, Product> = {}
/** Active deals (bundles, mix & match). Meal deals are derived in lib/deals. */
export const DEALS: Deal[] = []
export const RESTAURANT: Restaurant = { ...SEED_CATALOG.restaurant }

export const catalogState = {
  version: 0,
  /** True once the menu came from the backend (not the bundled seed). */
  live: false,
}

const listeners = new Set<() => void>()

/** Run after every catalogue change (rebuild derived data, re-render). */
export function onCatalogChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const bySort = <T extends { sort?: number }>(a: T, b: T) => (a.sort ?? 0) - (b.sort ?? 0)
const clear = (o: Record<string, unknown>) => Object.keys(o).forEach((k) => delete o[k])

/** Replace the whole catalogue in place. */
export function setCatalog(data: CatalogData, live = true): void {
  // Older databases may still send an emoji here; anything that isn't a known icon key becomes the plain one.
  const cats = data.categories.map((c) => ({ ...c, icon: (CATEGORY_ICONS as readonly string[]).includes(c.icon) ? c.icon : ('general' as const) }))
  CATEGORIES.splice(0, CATEGORIES.length, ...cats.filter((c) => c.active !== false).sort(bySort))
  clear(MODIFIERS)
  for (const m of [...data.modifiers].sort(bySort)) MODIFIERS[m.id] = m
  clear(PRODUCT_MAP)
  clear(MEAL_DRINK_UPCHARGE)
  clear(MEAL_SIDE_UPCHARGE)
  const visible: Product[] = []
  for (const raw of [...data.products].sort(bySort)) {
    const tracked = typeof raw.stock === 'number'
    const p: Product = {
      ...raw,
      soldOut: raw.status === 'sold_out' || (tracked && (raw.stock as number) <= 0),
      hidden: raw.archived === true || raw.status === 'unavailable',
    }
    PRODUCT_MAP[p.id] = p
    if (!p.hidden) visible.push(p)
    if (typeof p.mealUpcharge === 'number') {
      MEAL_DRINK_UPCHARGE[p.id] = p.mealUpcharge
      MEAL_SIDE_UPCHARGE[p.id] = p.mealUpcharge
    }
  }
  PRODUCTS.splice(0, PRODUCTS.length, ...visible)
  DEALS.splice(0, DEALS.length, ...[...data.deals].filter((d) => d.active !== false).sort(bySort))
  Object.assign(RESTAURANT, data.restaurant)
  catalogState.version = data.version
  catalogState.live = live
  for (const fn of listeners) fn()
}

/** Update stock counts only (after orders), without a full reload. */
export function patchStock(stock: Record<string, number | null>, version?: number): void {
  for (const [id, left] of Object.entries(stock)) {
    const p = PRODUCT_MAP[id]
    if (!p) continue
    const next = { ...p, stock: left, soldOut: p.status === 'sold_out' || (typeof left === 'number' && left <= 0) }
    PRODUCT_MAP[id] = next
    const i = PRODUCTS.findIndex((x) => x.id === id)
    if (i >= 0) PRODUCTS[i] = next
  }
  if (version) catalogState.version = version
  for (const fn of listeners) fn()
}

export function getProduct(id: string): Product {
  const p = PRODUCT_MAP[id]
  if (!p) throw new Error(`Unknown product: ${id}`)
  return p
}

export function productsIn(category: CategoryId): Product[] {
  return PRODUCTS.filter((p) => p.category === category)
}

setCatalog(SEED_CATALOG, false)
