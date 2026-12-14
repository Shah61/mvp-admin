import { patchStock, setCatalog } from '@/data/menu'
import type { CatalogData, Category, Deal, Modifier, Product, Restaurant } from '@/data/types'
import type { Sql, Tx } from '../db/client'
import { publish } from '../realtime/bus'

// The menu as the database has it, cached in memory and pushed into the shared
// ordering rules (pricing, deals, stock, AI prompt). Every change made through
// this server updates the cache straight away; a short refresh interval covers
// changes made by anything else (another instance, a manual SQL edit).

const REFRESH_MS = 15_000

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v))

export function rowToProduct(r: Row): Product {
  const p: Product = {
    id: r.id,
    name: r.name,
    category: r.category_id,
    image: r.image,
    price: Number(r.price),
    desc: r.description,
    tags: r.tags ?? [],
    aliases: r.aliases ?? [],
    modifiers: r.modifier_ids ?? [],
    status: r.status,
    stock: r.stock === null || r.stock === undefined ? null : Number(r.stock),
    archived: r.archived === true,
    sort: r.sort,
  }
  if (r.local_name) p.localName = r.local_name
  if (r.sizes) p.sizes = r.sizes
  if (r.meal) p.meal = r.meal
  if (r.flavours?.length) p.flavours = r.flavours
  if (r.kcal !== null && r.kcal !== undefined) p.kcal = r.kcal
  if (r.bundle?.length) p.bundle = r.bundle
  if (r.was_price !== null && r.was_price !== undefined) p.wasPrice = num(r.was_price)
  if (r.meal_upcharge !== null && r.meal_upcharge !== undefined) p.mealUpcharge = num(r.meal_upcharge)
  return p
}

const rowToCategory = (r: Row): Category => ({ id: r.id, label: r.label, icon: r.icon, sort: r.sort, active: r.active })
const rowToModifier = (r: Row): Modifier => ({
  id: r.id,
  label: r.label,
  kitchen: r.kitchen,
  kind: r.kind,
  ...(r.price !== null && r.price !== undefined ? { price: Number(r.price) } : {}),
  sort: r.sort,
  active: r.active,
})
const rowToDeal = (r: Row): Deal => ({ id: r.id, name: r.name, price: Number(r.price), image: r.image, slots: r.slots, demo: r.demo, active: r.active, sort: r.sort })

export const DEFAULT_RESTAURANT: Restaurant = { name: 'Our Restaurant', branch: 'Main', baseEtaMinutes: 8 }

export async function readCatalog(sql: Sql | Tx): Promise<CatalogData> {
  const [categories, modifiers, products, deals, settings] = await Promise.all([
    sql`select * from categories order by sort, id`,
    sql`select * from modifiers order by sort, id`,
    sql`select * from products order by sort, name`,
    sql`select * from deals order by sort, id`,
    sql`select key, value from settings where key in ('restaurant', 'catalog_version')`,
  ])
  const s = Object.fromEntries(settings.map((r) => [r.key, r.value]))
  return {
    version: Number(s.catalog_version?.v ?? 1),
    restaurant: { ...DEFAULT_RESTAURANT, ...(s.restaurant ?? {}) },
    categories: categories.map(rowToCategory),
    modifiers: modifiers.map(rowToModifier),
    products: products.map(rowToProduct),
    deals: deals.map(rowToDeal),
  }
}

/** Marks the menu as changed; returns the new version. Call inside the same transaction as the change. */
export async function bumpVersion(tx: Sql | Tx): Promise<number> {
  const [row] = await tx`
    insert into settings (key, value) values ('catalog_version', jsonb_build_object('v', (extract(epoch from clock_timestamp()) * 1000)::bigint))
    on conflict (key) do update set value = jsonb_build_object('v', greatest((settings.value->>'v')::bigint + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint)), updated_at = now()
    returning (value->>'v')::bigint as v`
  return Number(row.v)
}

export class CatalogStore {
  private data: CatalogData | null = null
  private loadedAt = 0
  private loading: Promise<CatalogData> | null = null

  constructor(private readonly sql: Sql) {}

  /** Re-reads the whole menu from the database. */
  async reload(): Promise<CatalogData> {
    this.loading ??= readCatalog(this.sql)
      .then((d) => {
        this.data = d
        this.loadedAt = Date.now()
        setCatalog(d, true)
        return d
      })
      .finally(() => (this.loading = null))
    return this.loading
  }

  /** The menu, re-read if it might be stale. If the database is down, the last copy is used. */
  async fresh(): Promise<CatalogData> {
    if (this.data && Date.now() - this.loadedAt < REFRESH_MS) return this.data
    try {
      return await this.reload()
    } catch (e) {
      if (this.data) {
        console.warn('[catalog] database unreachable, serving the last menu:', (e as Error).message)
        return this.data
      }
      throw e
    }
  }

  current(): CatalogData | null {
    return this.data
  }

  /** After an admin change: reload and tell every open screen to refresh its menu. */
  async changed(): Promise<CatalogData> {
    const d = await this.reload()
    publish({ type: 'catalog', version: d.version })
    return d
  }

  /** After orders change stock: update counts in memory and push them out, no full reload. */
  stockChanged(stock: Record<string, number | null>, version: number): void {
    if (!Object.keys(stock).length) return
    if (this.data) {
      this.data = {
        ...this.data,
        version,
        products: this.data.products.map((p) => (p.id in stock ? { ...p, stock: stock[p.id] } : p)),
      }
    }
    patchStock(stock, version)
    publish({ type: 'catalog', version, stock })
  }
}
