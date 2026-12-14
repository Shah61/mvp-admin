import { SEED_CATALOG } from '@/data/seedMenu'
import type { Config } from '../env'
import { hashPassword } from '../auth/password'
import { newId } from '../lib/ids'
import type { Sql } from './client'
import { bumpVersion } from '../catalog/store'

/** Loads the sample menu into an empty database. Never touches a menu that already has data. */
export async function seedMenu(sql: Sql): Promise<boolean> {
  const [{ n }] = await sql`select count(*)::int as n from categories`
  if (n > 0) return false
  const c = SEED_CATALOG
  await sql.begin(async (tx) => {
    for (const cat of c.categories) {
      await tx`insert into categories (id, label, icon, sort, active) values (${cat.id}, ${tx.json(cat.label)}, ${cat.icon}, ${cat.sort ?? 0}, true)`
    }
    for (const m of c.modifiers) {
      await tx`insert into modifiers (id, label, kitchen, price, kind, sort, active) values (${m.id}, ${tx.json(m.label)}, ${m.kitchen}, ${m.price ?? null}, ${m.kind}, ${m.sort ?? 0}, true)`
    }
    for (const p of c.products) {
      await tx`insert into products (id, name, local_name, category_id, image, price, sizes, meal, flavours, description, tags, modifier_ids, aliases, kcal, bundle, was_price, meal_upcharge, status, stock, sort)
        values (${p.id}, ${p.name}, ${p.localName ? tx.json(p.localName) : null}, ${p.category}, ${p.image}, ${p.price}, ${p.sizes ? tx.json(p.sizes) : null},
          ${p.meal ? tx.json(p.meal as never) : null}, ${p.flavours ? tx.json(p.flavours as never) : null}, ${tx.json(p.desc)}, ${p.tags}, ${p.modifiers ?? []}, ${p.aliases},
          ${p.kcal ?? null}, ${p.bundle ?? null}, ${p.wasPrice ?? null}, ${p.mealUpcharge ?? null}, ${p.status ?? 'available'}, ${p.stock ?? null}, ${p.sort ?? 0})`
    }
    for (const d of c.deals) {
      await tx`insert into deals (id, name, price, image, slots, demo, active, sort) values (${d.id}, ${d.name}, ${d.price}, ${d.image}, ${tx.json(d.slots as never)}, ${d.demo ?? false}, true, ${d.sort ?? 0})`
    }
    await tx`insert into settings (key, value) values ('restaurant', ${tx.json(c.restaurant as never)}) on conflict (key) do nothing`
    await bumpVersion(tx)
  })
  return true
}

/** Creates the first admin account from environment variables. */
export async function seedAccess(sql: Sql, config: Config): Promise<string[]> {
  const notes: string[] = []
  const [{ n }] = await sql`select count(*)::int as n from admin_users`
  if (n === 0) {
    const { email, password } = config.seedAdmin
    if (!email || !password) {
      throw new Error('No admin account yet: set ADMIN_EMAIL and ADMIN_PASSWORD for the first start.')
    }
    if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.')
    await sql`insert into admin_users (id, email, name, password_hash) values (${newId('u_')}, ${email.toLowerCase()}, ${config.seedAdmin.name}, ${await hashPassword(password)})`
    notes.push(`Admin account ready for ${email}`)
  }
  await sql`delete from settings where key = 'kitchen_pin'` // left over from when the kitchen had a PIN
  return notes
}
