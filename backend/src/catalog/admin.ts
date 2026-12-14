import { z } from 'zod'
import { CATEGORY_ICONS, type Localized, type Product } from '@/data/types'
import type { Sql } from '../db/client'
import { badRequest, conflict, notFound } from '../lib/errors'
import { slugify } from '../lib/ids'
import { bumpVersion, readCatalog, type CatalogStore } from './store'

// Menu changes made in the admin. Every write bumps the menu version, reloads the
// cache and tells open guest/kitchen screens (and the AI) about it at once.

export const TAGS = ['bestseller', 'spicy', 'kids', 'value', 'new', 'beef', 'chicken', 'fish', 'breakfast', 'light', 'sharing', 'sweet', 'local'] as const

const text = (max: number) => z.string().trim().max(max)
/** English is required; Malay and Chinese fall back to English when left empty. */
const LocalizedInput = z.object({ en: text(400).min(1, 'English text is required'), ms: text(400).optional(), zh: text(400).optional() })
const fill = (l: z.infer<typeof LocalizedInput>): Localized => ({ en: l.en, ms: l.ms || l.en, zh: l.zh || l.en })
const money = z.number().finite().min(0).max(100_000).transform((n) => Math.round(n * 100) / 100)
const ref = z.string().trim().min(1).max(60)
const imageUrl = z
  .string()
  .trim()
  .max(600)
  .refine((u) => u === '' || /^https:\/\//i.test(u) || /^http:\/\/localhost(:\d+)?\//i.test(u) || /^\/api\/images\/[a-z0-9]+$/i.test(u), 'Image must be an https:// link or an uploaded photo')

export const ProductInput = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'Use lowercase letters, numbers and dashes').optional(),
  name: text(80).min(1, 'Name is required'),
  localName: z.object({ zh: text(80).optional(), ms: text(80).optional() }).nullable().optional(),
  category: ref,
  image: imageUrl.default(''),
  price: money,
  sizes: z.object({ M: money, L: money }).nullable().optional(),
  meal: z
    .object({
      price: money,
      largeUpcharge: money.nullable().optional(),
      drinkChoices: z.array(ref).min(1).max(30),
      sideChoices: z.array(ref).min(1).max(30),
      defaultDrink: ref,
      defaultSide: ref,
      only: z.boolean().optional(),
      label: text(40).optional(),
    })
    .nullable()
    .optional(),
  flavours: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,30}$/), label: LocalizedInput })).max(8).nullable().optional(),
  desc: LocalizedInput,
  tags: z.array(z.enum(TAGS)).max(10).default([]),
  modifiers: z.array(ref).max(30).default([]),
  aliases: z.array(text(60).min(1)).max(40).default([]),
  kcal: z.number().int().min(0).max(5000).nullable().optional(),
  bundle: z.array(text(80).min(1)).max(12).nullable().optional(),
  wasPrice: money.nullable().optional(),
  mealUpcharge: money.nullable().optional(),
  status: z.enum(['available', 'unavailable', 'sold_out']).default('available'),
  stock: z.number().int().min(0).max(100_000).nullable().optional(),
  sort: z.number().int().min(0).max(100_000).optional(),
})
export type ProductInputT = z.infer<typeof ProductInput>

export const CategoryInput = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional(),
  label: LocalizedInput,
  icon: z.enum(CATEGORY_ICONS).default('general'),
  sort: z.number().int().min(0).max(10_000).optional(),
  active: z.boolean().optional(),
})

export const ModifierInput = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional(),
  label: LocalizedInput,
  kitchen: text(40).min(1, 'Kitchen label is required'),
  price: money.nullable().optional(),
  kind: z.enum(['remove', 'extra', 'drink']),
  sort: z.number().int().min(0).max(10_000).optional(),
})

export const DealInput = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
  name: text(80).min(1, 'Name is required'),
  price: money,
  image: z.string().trim().min(1).max(600),
  slots: z
    .array(
      z.object({
        pick: z.number().int().min(1).max(10),
        from: z.array(ref).min(1).max(40),
        mode: z.enum(['alacarte', 'meal']).optional(),
        size: z.enum(['M', 'L']).optional(),
        upcharge: z.record(ref, money).optional(),
      }),
    )
    .min(1)
    .max(8),
  active: z.boolean().default(true),
  sort: z.number().int().min(0).max(10_000).optional(),
})

async function uniqueId(sql: Sql, table: 'products' | 'categories' | 'modifiers' | 'deals', base: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const id = i ? `${base}-${i + 1}` : base
    const [row] = await sql`select 1 from ${sql(table)} where id = ${id}`
    if (!row) return id
  }
  throw conflict('id_taken', 'Could not find a free id')
}

export class CatalogAdmin {
  constructor(
    private readonly sql: Sql,
    private readonly catalog: CatalogStore,
  ) {}

  /** References a product makes must exist (category, meal parts, add-ons). */
  private async validateProduct(p: ProductInputT, selfId?: string) {
    const c = await readCatalog(this.sql)
    const products = new Map(c.products.filter((x) => !x.archived).map((x) => [x.id, x]))
    if (!c.categories.some((x) => x.id === p.category)) throw badRequest(`Unknown category "${p.category}"`, { field: 'category' })
    const mods = new Set(c.modifiers.filter((m) => m.active !== false).map((m) => m.id))
    const badMod = p.modifiers.find((m) => !mods.has(m))
    if (badMod) throw badRequest(`Unknown add-on "${badMod}"`, { field: 'modifiers' })
    if (p.meal) {
      const bad = [...p.meal.drinkChoices, ...p.meal.sideChoices].find((id) => id === selfId || !products.has(id))
      if (bad) throw badRequest(`Meal choice "${bad}" is not a menu item`, { field: 'meal' })
      if (!p.meal.drinkChoices.includes(p.meal.defaultDrink)) throw badRequest('The default drink must be one of the drink choices', { field: 'meal' })
      if (!p.meal.sideChoices.includes(p.meal.defaultSide)) throw badRequest('The default side must be one of the side choices', { field: 'meal' })
    }
    if (p.sizes && p.sizes.L < p.sizes.M) throw badRequest('Large should not cost less than Medium', { field: 'sizes' })
  }

  private productRow(p: ProductInputT) {
    const sql = this.sql
    return {
      name: p.name,
      local_name: p.localName && (p.localName.zh || p.localName.ms) ? sql.json(p.localName) : null,
      category_id: p.category,
      image: p.image,
      price: p.price,
      sizes: p.sizes ? sql.json(p.sizes) : null,
      meal: p.meal ? sql.json({ ...p.meal, largeUpcharge: p.meal.largeUpcharge ?? undefined } as never) : null,
      flavours: p.flavours?.length ? sql.json(p.flavours.map((f) => ({ id: f.id, label: fill(f.label) })) as never) : null,
      description: sql.json(fill(p.desc)),
      tags: p.tags as string[],
      modifier_ids: [...new Set(p.modifiers)],
      aliases: [...new Set(p.aliases.map((a) => a.toLowerCase()))],
      kcal: p.kcal ?? null,
      bundle: p.bundle?.length ? p.bundle : null,
      was_price: p.wasPrice ?? null,
      meal_upcharge: p.mealUpcharge ?? null,
      status: p.status,
      stock: p.stock ?? null,
    }
  }

  async createProduct(input: unknown, actor: string): Promise<Product> {
    const p = ProductInput.parse(input)
    await this.validateProduct(p)
    const id = p.id ?? (await uniqueId(this.sql, 'products', slugify(p.name)))
    const [{ next }] = await this.sql`select coalesce(max(sort), 0) + 1 as next from products`
    await this.sql.begin(async (tx) => {
      const [exists] = await tx`select 1 from products where id = ${id}`
      if (exists) throw conflict('id_taken', `An item with id "${id}" already exists`)
      await tx`insert into products ${tx({ id, sort: p.sort ?? next, ...this.productRow(p) } as never)}`
      if (typeof p.stock === 'number') await tx`insert into stock_movements (product_id, delta, stock_after, reason, actor) values (${id}, ${p.stock}, ${p.stock}, 'new item', ${actor})`
      await bumpVersion(tx)
    })
    const c = await this.catalog.changed()
    return c.products.find((x) => x.id === id)!
  }

  async updateProduct(id: string, input: unknown, actor: string): Promise<Product> {
    const current = (await readCatalog(this.sql)).products.find((x) => x.id === id && !x.archived)
    if (!current) throw notFound('Menu item not found')
    // Partial updates: merge over the current item, then validate the whole.
    const merged = { ...toInput(current), ...(input as object), id: undefined }
    const p = ProductInput.parse(merged)
    await this.validateProduct(p, id)
    // Stock is only written when the editor sent it, and compared with the locked
    // row, so an order that sold a portion a moment ago is never overwritten.
    const touchesStock = !!input && typeof input === 'object' && 'stock' in input
    await this.sql.begin(async (tx) => {
      const [locked] = await tx`select stock from products where id = ${id} for update`
      const row: Record<string, unknown> = { ...this.productRow(p), ...(p.sort !== undefined ? { sort: p.sort } : {}) }
      if (!touchesStock) delete row.stock
      await tx`update products set ${tx(row as never)}, updated_at = now() where id = ${id}`
      if (touchesStock && (p.stock ?? null) !== (locked?.stock ?? null)) {
        await tx`insert into stock_movements (product_id, delta, stock_after, reason, actor) values (${id}, ${(p.stock ?? 0) - (locked?.stock ?? 0)}, ${p.stock ?? null}, 'stock set', ${actor})`
      }
      await bumpVersion(tx)
    })
    const c = await this.catalog.changed()
    return c.products.find((x) => x.id === id)!
  }

  /** Quick stock change: an exact count, "not tracked" (null), or +/- an amount. */
  async setStock(id: string, body: { stock?: number | null; delta?: number }, actor: string): Promise<Product> {
    const parsed = z
      .object({ stock: z.number().int().min(0).max(100_000).nullable().optional(), delta: z.number().int().min(-100_000).max(100_000).optional() })
      .refine((b) => b.stock !== undefined || b.delta !== undefined, 'Send stock or delta')
      .parse(body)
    await this.sql.begin(async (tx) => {
      const [row] = await tx`select stock, archived from products where id = ${id} for update`
      if (!row || row.archived) throw notFound('Menu item not found')
      const next = parsed.stock !== undefined ? parsed.stock : Math.max(0, (row.stock ?? 0) + (parsed.delta ?? 0))
      await tx`update products set stock = ${next}, updated_at = now() where id = ${id}`
      await tx`insert into stock_movements (product_id, delta, stock_after, reason, actor) values (${id}, ${(next ?? 0) - (row.stock ?? 0)}, ${next}, ${parsed.stock === null ? 'stopped tracking' : 'stock adjusted'}, ${actor})`
      await bumpVersion(tx)
    })
    const c = await this.catalog.changed()
    return c.products.find((x) => x.id === id)!
  }

  async setStatus(id: string, status: unknown): Promise<Product> {
    const s = z.enum(['available', 'unavailable', 'sold_out']).parse(status)
    await this.sql.begin(async (tx) => {
      const [row] = await tx`update products set status = ${s}, updated_at = now() where id = ${id} and not archived returning id`
      if (!row) throw notFound('Menu item not found')
      await bumpVersion(tx)
    })
    const c = await this.catalog.changed()
    return c.products.find((x) => x.id === id)!
  }

  /** Removes an item from the menu. It's kept (archived) so earlier orders still show it. */
  async archiveProduct(id: string): Promise<void> {
    await this.sql.begin(async (tx) => {
      const [row] = await tx`update products set archived = true, status = 'unavailable', updated_at = now() where id = ${id} and not archived returning id`
      if (!row) throw notFound('Menu item not found')
      // Meals and deals that offered it no longer do.
      const meals = await tx`select id, meal from products where meal is not null and not archived`
      for (const m of meals) {
        const meal = m.meal
        if (!meal.drinkChoices.includes(id) && !meal.sideChoices.includes(id)) continue
        const drinkChoices = meal.drinkChoices.filter((x: string) => x !== id)
        const sideChoices = meal.sideChoices.filter((x: string) => x !== id)
        const next = drinkChoices.length && sideChoices.length
          ? { ...meal, drinkChoices, sideChoices, defaultDrink: drinkChoices.includes(meal.defaultDrink) ? meal.defaultDrink : drinkChoices[0], defaultSide: sideChoices.includes(meal.defaultSide) ? meal.defaultSide : sideChoices[0] }
          : null
        await tx`update products set meal = ${next ? tx.json(next) : null}, updated_at = now() where id = ${m.id}`
      }
      const deals = await tx`select id, slots from deals`
      for (const d of deals) {
        const slots = d.slots.map((s: { from: string[] }) => ({ ...s, from: s.from.filter((x) => x !== id) }))
        if (JSON.stringify(slots) === JSON.stringify(d.slots)) continue
        if (slots.some((s: { from: string[] }) => !s.from.length)) await tx`update deals set active = false, slots = ${tx.json(slots)}, updated_at = now() where id = ${d.id}`
        else await tx`update deals set slots = ${tx.json(slots)}, updated_at = now() where id = ${d.id}`
      }
      await bumpVersion(tx)
    })
    await this.catalog.changed()
  }

  async reorder(table: 'products' | 'categories', ids: unknown): Promise<void> {
    const list = z.array(ref).min(1).max(500).parse(ids)
    await this.sql.begin(async (tx) => {
      for (const [i, id] of list.entries()) await tx`update ${tx(table)} set sort = ${i}, updated_at = now() where id = ${id}`
      await bumpVersion(tx)
    })
    await this.catalog.changed()
  }

  // ───────── Categories ─────────
  async saveCategory(id: string | null, input: unknown) {
    const c = CategoryInput.parse(input)
    const catId = id ?? c.id ?? (await uniqueId(this.sql, 'categories', slugify(c.label.en)))
    await this.sql.begin(async (tx) => {
      if (id) {
        const [row] = await tx`update categories set label = ${tx.json(fill(c.label))}, icon = ${c.icon}, active = ${c.active ?? true}, updated_at = now() where id = ${id} returning id`
        if (!row) throw notFound('Category not found')
      } else {
        const [exists] = await tx`select 1 from categories where id = ${catId}`
        if (exists) throw conflict('id_taken', `A category with id "${catId}" already exists`)
        const [{ next }] = await tx`select coalesce(max(sort), 0) + 1 as next from categories`
        await tx`insert into categories (id, label, icon, sort, active) values (${catId}, ${tx.json(fill(c.label))}, ${c.icon}, ${c.sort ?? next}, ${c.active ?? true})`
      }
      await bumpVersion(tx)
    })
    await this.catalog.changed()
    return catId
  }

  async deleteCategory(id: string) {
    await this.sql.begin(async (tx) => {
      const [{ n }] = await tx`select count(*)::int as n from products where category_id = ${id} and not archived`
      if (n > 0) throw conflict('category_not_empty', `Move or remove the ${n} item${n === 1 ? '' : 's'} in this category first.`)
      const [{ old }] = await tx`select count(*)::int as old from products where category_id = ${id}`
      // Removed items still point at it (for old orders): hide the category instead of deleting it.
      const [row] = old
        ? await tx`update categories set active = false, updated_at = now() where id = ${id} returning id`
        : await tx`delete from categories where id = ${id} returning id`
      if (!row) throw notFound('Category not found')
      await bumpVersion(tx)
    })
    await this.catalog.changed()
  }

  // ───────── Add-ons and customisations ─────────
  async saveModifier(id: string | null, input: unknown) {
    const m = ModifierInput.parse(input)
    const modId = id ?? m.id ?? (await uniqueId(this.sql, 'modifiers', slugify(m.label.en)))
    await this.sql.begin(async (tx) => {
      if (id) {
        const [row] = await tx`update modifiers set label = ${tx.json(fill(m.label))}, kitchen = ${m.kitchen.toUpperCase()}, price = ${m.price ?? null}, kind = ${m.kind}, updated_at = now() where id = ${id} and active returning id`
        if (!row) throw notFound('Add-on not found')
      } else {
        const [exists] = await tx`select 1 from modifiers where id = ${modId}`
        if (exists) throw conflict('id_taken', `An add-on with id "${modId}" already exists`)
        const [{ next }] = await tx`select coalesce(max(sort), 0) + 1 as next from modifiers`
        await tx`insert into modifiers (id, label, kitchen, price, kind, sort) values (${modId}, ${tx.json(fill(m.label))}, ${m.kitchen.toUpperCase()}, ${m.price ?? null}, ${m.kind}, ${m.sort ?? next})`
      }
      await bumpVersion(tx)
    })
    await this.catalog.changed()
    return modId
  }

  /** Add-ons are switched off rather than deleted, so open tickets still show "NO ONION" etc. */
  async deleteModifier(id: string) {
    await this.sql.begin(async (tx) => {
      const [row] = await tx`update modifiers set active = false, updated_at = now() where id = ${id} and active returning id`
      if (!row) throw notFound('Add-on not found')
      await tx`update products set modifier_ids = array_remove(modifier_ids, ${id}), updated_at = now() where ${id} = any(modifier_ids)`
      await bumpVersion(tx)
    })
    await this.catalog.changed()
  }

  // ───────── Deals and combos ─────────
  async saveDeal(id: string | null, input: unknown) {
    const d = DealInput.parse(input)
    const c = await readCatalog(this.sql)
    const live = new Set(c.products.filter((p) => !p.archived).map((p) => p.id))
    const bad = d.slots.flatMap((s) => s.from).find((x) => !live.has(x))
    if (bad) throw badRequest(`Deal item "${bad}" is not on the menu`, { field: 'slots' })
    const dealId = id ?? d.id ?? (await uniqueId(this.sql, 'deals', slugify(d.name)))
    await this.sql.begin(async (tx) => {
      if (id) {
        const [row] = await tx`update deals set name = ${d.name}, price = ${d.price}, image = ${d.image}, slots = ${tx.json(d.slots as never)}, active = ${d.active}, updated_at = now() where id = ${id} returning id`
        if (!row) throw notFound('Deal not found')
      } else {
        const [exists] = await tx`select 1 from deals where id = ${dealId}`
        if (exists) throw conflict('id_taken', `A deal with id "${dealId}" already exists`)
        const [{ next }] = await tx`select coalesce(max(sort), 0) + 1 as next from deals`
        await tx`insert into deals (id, name, price, image, slots, active, sort) values (${dealId}, ${d.name}, ${d.price}, ${d.image}, ${tx.json(d.slots as never)}, ${d.active}, ${d.sort ?? next})`
      }
      await bumpVersion(tx)
    })
    await this.catalog.changed()
    return dealId
  }

  async deleteDeal(id: string) {
    await this.sql.begin(async (tx) => {
      const [row] = await tx`delete from deals where id = ${id} returning id`
      if (!row) throw notFound('Deal not found')
      await bumpVersion(tx)
    })
    await this.catalog.changed()
  }
}

/** A stored product in the shape the admin form sends back. */
export function toInput(p: Product): ProductInputT {
  return {
    name: p.name,
    localName: p.localName ?? null,
    category: p.category,
    image: p.image,
    price: p.price,
    sizes: p.sizes ?? null,
    meal: p.meal ? { ...p.meal, largeUpcharge: p.meal.largeUpcharge ?? null } : null,
    flavours: p.flavours ?? null,
    desc: p.desc,
    tags: p.tags as ProductInputT['tags'],
    modifiers: p.modifiers ?? [],
    aliases: p.aliases,
    kcal: p.kcal ?? null,
    bundle: p.bundle ?? null,
    wasPrice: p.wasPrice ?? null,
    mealUpcharge: p.mealUpcharge ?? null,
    status: p.status ?? 'available',
    stock: p.stock ?? null,
    sort: p.sort,
  }
}
