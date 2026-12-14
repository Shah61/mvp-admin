import { getProduct } from '../data/menu'
import type { LineItem } from '../data/types'
import type { AddItemArgs, LinePatch } from '../ai/types'
import { uid } from './id'
import { normaliseLine } from './pricing'

// Pure line builders, shared by the cart (browser) and the agent server.

export function buildLine(args: AddItemArgs): LineItem {
  const p = getProduct(args.productId)
  return normaliseLine({
    id: args.lineId ?? uid('l_'),
    productId: args.productId,
    qty: Math.max(1, Math.round(args.quantity ?? 1)),
    mode: args.mode ?? (p.meal?.only ? 'meal' : 'alacarte'),
    size: args.size,
    drinkId: args.drinkId,
    sideId: args.sideId,
    flavour: args.flavour,
    modifiers: args.modifiers ?? [],
    note: args.note,
  })
}

export function applyPatch(line: LineItem, patch: LinePatch): LineItem {
  const next: LineItem = { ...line, modifiers: [...line.modifiers] }
  if (patch.mode) next.mode = patch.mode
  if (patch.size) next.size = patch.size
  if (patch.drinkId) {
    next.drinkId = patch.drinkId
    if (next.mode !== 'meal' && getProduct(line.productId).meal) next.mode = 'meal'
  }
  if (patch.sideId) {
    next.sideId = patch.sideId
    if (next.mode !== 'meal' && getProduct(line.productId).meal) next.mode = 'meal'
  }
  if (patch.flavour) next.flavour = patch.flavour
  if (patch.addModifiers) next.modifiers = [...new Set([...next.modifiers, ...patch.addModifiers])]
  if (patch.removeModifiers) next.modifiers = next.modifiers.filter((m) => !patch.removeModifiers!.includes(m))
  if (patch.quantity != null) next.qty = Math.max(0, Math.round(patch.quantity))
  if (patch.note != null) next.note = patch.note || undefined
  // Leaving meal mode for a sized item resets to the item's own size.
  if (patch.mode === 'alacarte') {
    delete next.drinkId
    delete next.sideId
    next.size = undefined
  }
  return next.qty === 0 ? next : normaliseLine(next)
}
