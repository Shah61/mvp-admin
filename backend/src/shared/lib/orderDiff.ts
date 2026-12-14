import type { LineItem } from '../data/types'
import type { AmendmentLine } from '../services/orderTypes'
import { kitchenLine, sameConfig } from './pricing'

/** Human-readable kitchen summary of a line, e.g. "2× Big Mac · MEAL · LARGE". */
export function kitchenSummary(line: LineItem) {
  const k = kitchenLine(line)
  const flags = k.details.filter((d) => d.tone !== 'info').map((d) => d.text)
  return [`${k.qty}× ${k.title}`, ...k.badges, ...flags].join(' · ')
}

/** What changed between two versions of an order, for the kitchen's "Updated by guest" notice. */
export function diffForKitchen(before: LineItem[], after: LineItem[]): AmendmentLine[] {
  const out: AmendmentLine[] = []
  const afterById = new Map(after.map((l) => [l.id, l]))
  const beforeById = new Map(before.map((l) => [l.id, l]))
  for (const b of before) {
    const a = afterById.get(b.id)
    if (!a) out.push({ kind: 'removed', text: kitchenSummary(b) })
    else if (!sameConfig(a, b) || a.qty !== b.qty) {
      if (sameConfig(a, b) && a.qty > b.qty) out.push({ kind: 'added', text: kitchenSummary({ ...a, qty: a.qty - b.qty }) })
      else if (sameConfig(a, b) && a.qty < b.qty) out.push({ kind: 'removed', text: kitchenSummary({ ...b, qty: b.qty - a.qty }) })
      else out.push({ kind: 'changed', text: `${kitchenSummary(b)}  →  ${kitchenSummary(a)}` })
    }
  }
  for (const a of after) if (!beforeById.has(a.id)) out.push({ kind: 'added', text: kitchenSummary(a) })
  return out
}
