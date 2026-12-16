import { PRODUCTS, PRODUCT_MAP } from '../../data/menu'
import type { CategoryId, LineMode, Size } from '../../data/types'
import {
  ALACARTE_WORDS,
  CATEGORY_WORDS,
  CONNECTORS,
  FLAVOUR_WORDS,
  KIND_WORDS,
  MEAL_WORDS,
  MOD_PATTERNS,
  NUMBER_WORDS,
  ORDINAL_WORDS,
  QUALIFIERS,
  SIZE_L,
  SIZE_M,
  W,
} from './lexicon'
import { blank, findAll, has, isCjk, normalise, type Span } from './text'

export type Qualifier = keyof typeof QUALIFIERS
export type Kind = keyof typeof KIND_WORDS

export interface ItemMention {
  productId: string
  start: number
  end: number
  qty: number
  qtyExplicit: boolean
  mode?: LineMode
  size?: Size
  drinkId?: string
  sideId?: string
  flavour?: string
  modifiers: string[]
  /** Sub-groups with their own modifiers, e.g. "two burgers, one without lettuce". */
  splits: { qty: number; modifiers: string[] }[]
  question: boolean
  removal: boolean
}

export interface Parsed {
  norm: string
  items: ItemMention[]
  /** Drink the customer wants inside their meal(s) ("air tukar Milo"). */
  drinkSwap?: string
  sideSwap?: string
  /** Modifiers that didn't attach to any item in this message. */
  looseMods: string[]
  looseModQty?: number
  looseSize?: Size
  looseMeal?: boolean
  looseAlacarte?: boolean
  looseFlavour?: string
  ordinal?: number
  kind?: Kind
  all: boolean
  budget?: number
  categories: CategoryId[]
  qualifiers: Set<Qualifier>
  f: Record<
    | 'add' | 'remove' | 'modify' | 'cancel' | 'clear' | 'review' | 'checkout' | 'status' | 'staff' | 'thanks' | 'greet'
    | 'help' | 'yes' | 'no' | 'question' | 'recommend' | 'menu' | 'it',
    boolean
  >
  /** Message is very short and only affirmative/negative. */
  shortAnswer?: 'yes' | 'no'
}

// alias → productId (first product wins on collisions)
const ALIAS_INDEX = new Map<string, string>()
for (const p of PRODUCTS) {
  for (const a of [p.name, ...p.aliases]) {
    const k = normalise(a).trim()
    if (!ALIAS_INDEX.has(k)) ALIAS_INDEX.set(k, p.id)
  }
}
// Plurals ("sundaes", "big macs", "cheeseburgers") read as the item.
for (const [k, id] of [...ALIAS_INDEX]) {
  if (!/[a-z]$/.test(k) || k.endsWith('s')) continue
  for (const plural of [`${k}s`, `${k}es`]) if (!ALIAS_INDEX.has(plural)) ALIAS_INDEX.set(plural, id)
}
const ALL_ALIASES = [...ALIAS_INDEX.keys()]

const drinkIds = () => new Set(PRODUCTS.filter((p) => p.category === 'drinks' || p.category === 'mccafe').map((p) => p.id))
const SIDE_IDS = new Set(['fries', 'corn-cup', 'hash-brown'])
const MEASURE = /^[\s]*(个|份|杯|块|件|盒|只|粒|套|碗|瓶)/

interface NumSpan extends Span {
  value: number
  used: boolean
}

function findBudget(s: string): { value: number; span: Span } | undefined {
  const patterns: RegExp[] = [
    /(under|below|less than|within|max|maximum|budget|not more than|bawah|kurang dari|kurang daripada|tak lebih|dalam|bajet)\s*(of\s*)?(rm|myr|\$)?\s*(\d+(?:\.\d+)?)/,
    /(rm|myr)\s*(\d+(?:\.\d+)?)\s*(and below|or less|or below|ke bawah|kebawah|below|max|je|sahaja|budget|以下|以内|之内)/,
    /(\d+(?:\.\d+)?)\s*(ringgit|块|令吉|马币|元)?\s*(以下|以内|之内|左右)/,
    /(rm|myr)\s*(\d+(?:\.\d+)?)/,
  ]
  for (const [i, re] of patterns.entries()) {
    const m = re.exec(s)
    if (!m) continue
    const num = Number(m.slice(1).find((g) => g && /^\d/.test(g)))
    if (!num || num < 3) continue
    // A bare "RM20" only counts as a budget alongside a budget-ish cue.
    if (i === 3 && !/(under|below|less|budget|within|what can|can i get|murah|bawah|kurang|cheap|only|je\b|apa|ada|有什么|什么)/.test(s)) continue
    return { value: num, span: { start: m.index, end: m.index + m[0].length, word: m[0] } }
  }
}

function barriers(s: string): number[] {
  const out: number[] = []
  for (let i = 0; i < s.length; i++) if (/[,，、.。!?！？;；]/.test(s[i])) out.push(i)
  for (const c of CONNECTORS) {
    let from = 0
    for (;;) {
      const i = s.indexOf(c, from)
      if (i < 0) break
      out.push(i)
      from = i + 1
    }
  }
  return out.sort((a, b) => a - b)
}

export function parse(text: string): Parsed {
  const norm = normalise(text)

  // 1 ── products
  const productSpans = findAll(norm, ALL_ALIASES)
  let rest = blank(norm, productSpans)

  // 2 ── budget (before numbers so "RM20" isn't read as a quantity)
  const budget = findBudget(norm)
  if (budget) rest = blank(rest, [budget.span])

  // 3 ── ordinals
  const ordSpans = findAll(rest, Object.keys(ORDINAL_WORDS))
  rest = blank(rest, ordSpans)
  const ordinal = ordSpans.length ? ORDINAL_WORDS[ordSpans[0].word] : undefined

  // 4 ── modifiers ("tak nak sayur", "不要生菜", "less ice")
  const modSpans: (Span & { mod: string })[] = []
  for (const mp of MOD_PATTERNS) {
    for (const sp of findAll(rest, mp.phrases, modSpans)) modSpans.push({ ...sp, mod: mp.mod })
  }
  modSpans.sort((a, b) => a.start - b.start)
  const restNoMods = blank(rest, modSpans)

  // 5 ── numbers
  const nums: NumSpan[] = []
  for (const m of restNoMods.matchAll(/(?<![a-z0-9.])x?(\d{1,2})x?(?![0-9.]|\s*(?:pc|ringgit|%|块|令吉|元|minit|min))/g)) {
    nums.push({ start: m.index!, end: m.index! + m[0].length, word: m[0], value: Number(m[1]), used: false })
  }
  for (const sp of findAll(restNoMods, Object.keys(NUMBER_WORDS))) {
    if (isCjk(sp.word)) {
      const after = norm.slice(sp.end)
      const productSoon = productSpans.some((p) => p.start >= sp.end && p.start - sp.end <= 2)
      if (!MEASURE.test(after) && !productSoon) continue
      if (norm[sp.start - 1] === '第') continue
    }
    nums.push({ ...sp, value: NUMBER_WORDS[sp.word], used: false })
  }
  nums.sort((a, b) => a.start - b.start)

  // 6 ── clause structure
  const bars = barriers(norm)
  const clause = (pos: number) => bars.filter((b) => b < pos).length

  // 7 ── config words
  const sizeL = findAll(restNoMods, SIZE_L)
  const sizeM = findAll(restNoMods, SIZE_M)
  const mealW = findAll(restNoMods, MEAL_WORDS)
  const alaW = findAll(restNoMods, ALACARTE_WORDS)
  const flavourSpans: (Span & { flavour: string })[] = []
  for (const [flavour, words] of Object.entries(FLAVOUR_WORDS)) {
    for (const sp of findAll(restNoMods, words, flavourSpans)) flavourSpans.push({ ...sp, flavour })
  }

  // 8 ── classify product mentions: items vs drink/side swaps
  const meanings = productSpans.map((sp) => ({ sp, id: ALIAS_INDEX.get(sp.word)! }))
  const hasMealContext = meanings.some((m) => PRODUCT_MAP[m.id].meal && !drinkIds().has(m.id)) || mealW.length > 0
  let drinkSwap: string | undefined
  let sideSwap: string | undefined
  const swapSpans = new Set<Span>()
  for (const m of meanings) {
    const before = norm.slice(Math.max(0, m.sp.start - (isCjk(m.sp.word) ? 6 : 22)), m.sp.start)
    const after = norm.slice(m.sp.end, m.sp.end + 18)
    const swapCue = has(before, [...W.swap, ' to ', ' ke ']) || has(after, ['instead', 'pula'])
    if (drinkIds().has(m.id) && (swapCue || has(before, W.drinkIntro))) {
      drinkSwap = m.id
      swapSpans.add(m.sp)
      // "change coke to milo": the earlier drink in the clause is the source, not an order.
      for (const o of meanings) {
        if (o !== m && drinkIds().has(o.id) && o.sp.start < m.sp.start && clause(o.sp.start) === clause(m.sp.start)) swapSpans.add(o.sp)
      }
    } else if (SIDE_IDS.has(m.id) && (swapCue || has(before, W.sideIntro))) {
      sideSwap = m.id
      swapSpans.add(m.sp)
      for (const o of meanings) {
        if (o !== m && SIDE_IDS.has(o.id) && o.sp.start < m.sp.start && clause(o.sp.start) === clause(m.sp.start)) swapSpans.add(o.sp)
      }
    }
  }
  // A swap only makes sense with a meal around (in this message or the cart — decided by the agent).
  void hasMealContext

  const removeSpans = findAll(restNoMods, W.remove)
  const questionSpans = findAll(norm, W.question)

  const items: ItemMention[] = meanings
    .filter((m) => !swapSpans.has(m.sp))
    .map((m) => {
      const before = norm.slice(Math.max(0, m.sp.start - 24), m.sp.start)
      const removal =
        removeSpans.some((r) => r.end <= m.sp.start && m.sp.start - r.end <= 14 && clause(r.start) === clause(m.sp.start))
      const question = questionSpans.some((q) => Math.abs(q.start - m.sp.start) < 40) || /\?\s*$/.test(norm.trim()) && /^(\s)*(ada|got|do|is|any|有)/.test(norm)
      void before
      return {
        productId: m.id,
        start: m.sp.start,
        end: m.sp.end,
        qty: 1,
        qtyExplicit: false,
        modifiers: [],
        splits: [],
        question,
        removal,
      } satisfies ItemMention
    })

  // Flavour hints inside the alias itself ("ayam pedas", "strawberry sundae").
  for (const it of items) {
    const p = PRODUCT_MAP[it.productId]
    if (!p.flavours) continue
    const alias = norm.slice(it.start, it.end)
    for (const [flavour, words] of Object.entries(FLAVOUR_WORDS)) {
      if (p.flavours.some((f) => f.id === flavour) && has(alias, words)) it.flavour = flavour
    }
  }

  // 9 ── attach a config span to the most plausible item
  const target = (pos: number, preferFollowing = false): ItemMention | undefined => {
    if (!items.length) return undefined
    const c = clause(pos)
    const same = items.filter((it) => clause(it.start) === c)
    const dist = (it: ItemMention) => (pos >= it.end ? pos - it.end : it.start - pos)
    if (same.length) {
      if (preferFollowing) {
        const next = same.find((it) => it.start >= pos && it.start - pos <= 12)
        if (next) return next
      }
      return [...same].sort((a, b) => dist(a) - dist(b))[0]
    }
    const prev = [...items].reverse().find((it) => it.end <= pos)
    return prev ?? items.find((it) => it.start >= pos)
  }

  // quantities: closest unused number before the item (within its stretch), else right after it
  items.forEach((it, i) => {
    const lo = i > 0 ? items[i - 1].end : 0
    const before = nums.filter((n) => !n.used && n.start >= lo && n.end <= it.start && clause(n.start) === clause(it.start))
    let pick: NumSpan | undefined = before[before.length - 1]
    if (!pick) {
      const hi = i < items.length - 1 ? items[i + 1].start : norm.length
      pick = nums.find((n) => !n.used && n.start >= it.end && n.start - it.end <= 6 && n.end <= hi && clause(n.start) === clause(it.start))
    }
    if (pick) {
      pick.used = true
      it.qty = Math.min(pick.value, 50) // the server takes up to 50 of an item
      it.qtyExplicit = true
    }
  })

  const looseMods: string[] = []
  let looseModQty: number | undefined
  let lastSplit: { split: ItemMention['splits'][number]; end: number; c: number } | undefined
  for (const ms of modSpans) {
    const it = target(ms.start)
    // "satu tak nak sayur" → number right before the modifier = how many units it applies to
    const n = nums.find((x) => !x.used && x.end <= ms.start && ms.start - x.end <= 3)
    if (n) n.used = true
    if (!it) {
      looseMods.push(ms.mod)
      if (n) looseModQty = n.value
      continue
    }
    if (n && n.value < it.qty) {
      const split = { qty: n.value, modifiers: [ms.mod] }
      it.splits.push(split)
      lastSplit = { split, end: ms.end, c: clause(ms.start) }
    } else if (!n && lastSplit && lastSplit.c === clause(ms.start) && ms.start - lastSplit.end <= 4) {
      // "satu tak nak sayur, tak nak sos" → same unit
      lastSplit.split.modifiers.push(ms.mod)
      lastSplit.end = ms.end
    } else it.modifiers.push(ms.mod)
  }

  let looseSize: Size | undefined
  let looseMeal = false
  let looseAlacarte = false
  let looseFlavour: string | undefined
  for (const sp of sizeL) {
    const it = target(sp.start, true)
    if (it) it.size = 'L'
    else looseSize = 'L'
  }
  for (const sp of sizeM) {
    const it = target(sp.start, true)
    if (it) it.size = it.size ?? 'M'
    else looseSize = looseSize ?? 'M'
  }
  for (const sp of mealW) {
    const it = target(sp.start)
    if (it) it.mode = 'meal'
    else looseMeal = true
  }
  for (const sp of alaW) {
    const it = target(sp.start)
    if (it && it.mode !== 'meal') it.mode = 'alacarte'
    else if (!it) looseAlacarte = true
  }
  for (const sp of flavourSpans) {
    const it = target(sp.start, true)
    if (it && PRODUCT_MAP[it.productId].flavours?.some((f) => f.id === sp.flavour)) it.flavour = sp.flavour
    else if (!it) looseFlavour = sp.flavour
  }
  // "Big Mac meal with Milo": a "with <drink>" right after an explicit meal goes inside it.
  for (const m of meanings) {
    if (!drinkIds().has(m.id) || swapSpans.has(m.sp)) continue
    const before = norm.slice(Math.max(0, m.sp.start - 12), m.sp.start)
    if (!has(before, W.with)) continue
    const host = [...items].reverse().find((it) => it.end <= m.sp.start && it.productId !== m.id)
    if (host && (host.mode === 'meal' || PRODUCT_MAP[host.productId].meal?.only)) {
      host.drinkId = m.id
      const idx = items.findIndex((it) => it.start === m.sp.start)
      if (idx >= 0) items.splice(idx, 1)
    }
  }

  // 10 ── intents & topics (on text without product names, so "spicy" in a name doesn't count)
  const f: Parsed['f'] = {
    add: has(restNoMods, W.add) || has(norm, ['one more', 'satu lagi', 'lagi satu', '再来']),
    remove: removeSpans.length > 0,
    modify: has(restNoMods, W.modify),
    cancel: has(restNoMods, W.cancelOrder),
    clear: has(restNoMods, W.clear),
    review: has(restNoMods, W.review),
    checkout: has(restNoMods, W.checkout),
    status: has(restNoMods, W.status),
    staff: has(restNoMods, W.staff),
    thanks: has(restNoMods, W.thanks),
    greet: has(restNoMods, W.greet),
    help: has(restNoMods, W.help),
    yes: has(restNoMods, W.yes),
    no: has(restNoMods, W.no),
    question: questionSpans.length > 0 || /\?/.test(norm),
    recommend: has(restNoMods, W.recommend),
    menu: has(restNoMods, W.menu),
    it: has(restNoMods, W.it),
  }

  const qualifiers = new Set<Qualifier>()
  for (const [q, words] of Object.entries(QUALIFIERS)) if (has(restNoMods, words)) qualifiers.add(q as Qualifier)
  if (qualifiers.has('mild')) qualifiers.delete('spicy')

  const categories: CategoryId[] = []
  for (const [cat, words] of Object.entries(CATEGORY_WORDS)) if (has(restNoMods, words!)) categories.push(cat as CategoryId)

  let kind: Kind | undefined
  for (const [k, words] of Object.entries(KIND_WORDS)) {
    if (has(restNoMods, words)) {
      kind = k as Kind
      break
    }
  }

  const words = norm.trim().split(/\s+/).filter((w) => !/^[,，、.。!?！？]$/.test(w))
  let shortAnswer: Parsed['shortAnswer']
  if (words.length <= 4 && !items.length && !modSpans.length && !sizeL.length && !mealW.length) {
    if (f.no && !f.yes) shortAnswer = 'no'
    else if (f.yes) shortAnswer = 'yes'
  }

  return {
    norm,
    items,
    drinkSwap,
    sideSwap,
    looseMods,
    looseModQty,
    looseSize,
    looseMeal,
    looseAlacarte,
    looseFlavour,
    ordinal,
    kind,
    all: has(restNoMods, W.all),
    budget: budget?.value,
    categories,
    qualifiers,
    f,
    shortAnswer,
  }
}
