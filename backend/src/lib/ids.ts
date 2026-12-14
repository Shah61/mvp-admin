import { randomBytes } from 'node:crypto'

/** Random id with a readable prefix, e.g. o_8f3k2m9q1x7d. */
export const newId = (prefix: string) => prefix + randomBytes(9).toString('base64url').replace(/[-_]/g, '').slice(0, 12).toLowerCase()

/** Turns a name into a url-safe id: "Spicy Chicken Burger" → "spicy-chicken-burger". */
export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return s || 'item'
}
