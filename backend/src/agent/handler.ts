// Server side of the AI waiter (POST /api/agent). The OpenRouter key, model,
// system prompt and tool list live only here: the browser sends the guest's words
// and order state, never a prompt, so the endpoint can't be used as a free
// general-purpose chatbot. The menu, prices and stock come from the database
// (loaded into the shared catalogue before each call), and every tool call the
// model makes is checked against them before it reaches the guest's screen.
import { CATEGORIES, PRODUCTS, PRODUCT_MAP } from '@/data/menu'
import { LANGS, type Lang, type LineItem } from '@/data/types'
import { lineDetails, lineTitle, lineTotal, linesTotal, normaliseLine } from '@/lib/pricing'
import { applyPatch, buildLine } from '@/lib/lines'
import { itemGap, itemQuestion } from '@/lib/itemQuestion'
import { DEAL_MAP, dealHints, fitFor, fittingDeals, orderTotal } from '@/lib/deals'
import { isOrderable, stockLeft, stockNeeds } from '@/lib/stock'
import { planCounts } from '@/lib/plan'
import type { AppliedDeal } from '@/data/types'
import { buildSystemPrompt } from '@/ai/systemPrompt'
import { detectLanguage } from '@/ai/mock/language'
import { soundsLikeFood } from '@/ai/mock/mockAgent'
import { parse, type ItemMention } from '@/ai/mock/parser'
import { say } from '@/ai/copy'
import { OPENAI_TOOLS } from '@/ai/tools'
import type { AddItemArgs, AgentContext, TokenUsage } from '@/ai/types'
import type { AgentEnv } from '../env'

export type { AgentEnv }

/** Upstream call, replaceable in tests. */
export let fetchModel: typeof fetch = (...a) => fetch(...a)
export function setModelFetch(f: typeof fetch) {
  fetchModel = f
}

export interface AgentResult {
  status: number
  body: unknown
}

const LIMITS = {
  textChars: 500,
  // Whole visit (sessions are capped at 30 guest messages); this only stops abuse.
  historyItems: 80,
  historyChars: 800,
  cartLines: 30,
  orders: 5,
  maxOutputTokens: 600,
  // Per address: a full restaurant on one Wi-Fi (each guest is also capped at 30 messages per visit).
  perIpPerWindow: 600,
  windowMs: 10 * 60_000,
}

// Basic in-memory limits. They reset when the server (or a Vercel instance)
// restarts, so the OpenRouter key's credit limit is the real ceiling.
const ipHits = new Map<string, number[]>()
const sessionCounts = new Map<string, number>()

function rateLimited(ip: string, now: number): boolean {
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < LIMITS.windowMs)
  recent.push(now)
  ipHits.set(ip, recent)
  if (ipHits.size > 5000) ipHits.clear()
  return recent.length > LIMITS.perIpPerWindow
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Keeps only lines that point at real menu items, re-normalised against the menu. */
function cleanLines(v: unknown): LineItem[] {
  if (!Array.isArray(v)) return []
  const out: LineItem[] = []
  for (const raw of v.slice(0, LIMITS.cartLines)) {
    if (!isObj(raw) || typeof raw.productId !== 'string' || !PRODUCT_MAP[raw.productId]) continue
    try {
      out.push(
        normaliseLine({
          id: str(raw.id, 40) ?? 'l_x',
          productId: raw.productId,
          qty: Math.min(50, Math.max(1, Math.round(Number(raw.qty) || 1))),
          mode: raw.mode === 'meal' ? 'meal' : 'alacarte',
          size: raw.size === 'L' ? 'L' : raw.size === 'M' ? 'M' : undefined,
          drinkId: str(raw.drinkId, 40),
          sideId: str(raw.sideId, 40),
          flavour: str(raw.flavour, 40),
          modifiers: Array.isArray(raw.modifiers) ? raw.modifiers.filter((m): m is string => typeof m === 'string').slice(0, 10) : [],
          note: str(raw.note, 120),
        }),
      )
    } catch {
      /* skip malformed line */
    }
  }
  return out
}

interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

function parseRequest(body: unknown): { text: string; sessionId: string; history: ChatTurn[]; ctx: AgentContext } | string {
  if (!isObj(body)) return 'Body must be a JSON object'
  const text = str(body.text, LIMITS.textChars)?.trim()
  if (!text) return 'Missing text'
  const sessionId = str(body.sessionId, 64) ?? 'anon'
  const c = isObj(body.context) ? body.context : {}
  const screenLang: Lang = LANGS.includes(c.lang as Lang) ? (c.lang as Lang) : 'en'
  // Reply in the language of this message (script for 中文, word scoring for BM vs EN, mixed messages by the dominant language).
  const lang = detectLanguage(text, screenLang).lang
  const lines = cleanLines(isObj(c.cart) ? c.cart.lines : undefined)
  const cartObj = isObj(c.cart) ? c.cart : {}
  const deals: AppliedDeal[] = (Array.isArray(cartObj.deals) ? cartObj.deals : [])
    .filter(isObj)
    .slice(0, 10)
    .map((d) => ({ dealId: str(d.dealId, 60) ?? '', lineIds: (Array.isArray(d.lineIds) ? d.lineIds : []).map((x) => str(x, 40) ?? '').slice(0, 20) }))
    .filter((d) => DEAL_MAP[d.dealId])
  const openOffers = (Array.isArray(cartObj.openOffers) ? cartObj.openOffers : []).map((x) => str(x, 60) ?? '').filter((x) => DEAL_MAP[x]).slice(0, 10)
  const declinedDeals = (Array.isArray(cartObj.declinedDeals) ? cartObj.declinedDeals : []).map((x) => str(x, 200) ?? '').filter(Boolean).slice(0, 30)

  const orders = (Array.isArray(c.orders) ? c.orders : []).slice(0, LIMITS.orders).filter(isObj).map((o) => ({
    id: str(o.id, 40) ?? '',
    number: str(o.number, 12) ?? '',
    status: str(o.status, 16) ?? 'new',
    lines: cleanLines(o.lines),
    payment: isObj(o.payment)
      ? { method: str(o.payment.method, 12) ?? 'card', amount: Number(o.payment.amount) || 0, paidAt: Number(o.payment.paidAt) || 0, ref: str(o.payment.ref, 24) ?? '' }
      : undefined,
  }))

  const history: ChatTurn[] = (Array.isArray(body.history) ? body.history : [])
    .slice(-LIMITS.historyItems)
    .filter(isObj)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role as ChatTurn['role'], content: (m.text as string).slice(0, LIMITS.historyChars) }))

  // The order before the AI's latest change, sent while "undo" can still put it back.
  const undoObj = isObj(c.undo) ? c.undo : undefined
  const undo = undoObj
    ? {
        lines: cleanLines(undoObj.lines),
        deals: (Array.isArray(undoObj.deals) ? undoObj.deals : [])
          .filter(isObj)
          .slice(0, 10)
          .map((d) => ({ dealId: str(d.dealId, 60) ?? '', lineIds: (Array.isArray(d.lineIds) ? d.lineIds : []).map((x) => str(x, 40) ?? '').slice(0, 20) }))
          .filter((d) => DEAL_MAP[d.dealId]),
      }
    : undefined

  const ctx = {
    lang,
    table: str(c.table, 8) ?? '?',
    sessionId,
    cart: { lines, editingOrderId: str(cartObj.editingOrderId, 40), total: linesTotal(lines), deals, declinedDeals, openOffers },
    orders,
    awaitingPayment: c.awaitingPayment === true,
    undo,
    history: [],
    now: Date.now(),
  } as unknown as AgentContext
  return { text, sessionId, history, ctx }
}

interface RawToolCall {
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

interface OpenRouterResponse {
  model?: string
  provider?: string
  choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: RawToolCall[] } }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    cost?: number
    prompt_tokens_details?: { cached_tokens?: number }
    completion_tokens_details?: { reasoning_tokens?: number }
  }
  error?: { code?: number; message?: string }
}

/** First-party models (OpenAI, Anthropic, Google) report "unknown", so they need "any". */
function quantizationFilter(raw?: string): { quantizations?: string[] } {
  const value = raw?.trim() || 'fp8,fp16,bf16'
  if (value.toLowerCase() === 'any') return {}
  return { quantizations: value.split(',').map((q) => q.trim()).filter(Boolean) }
}

let lineSeq = 0

/** Keep mode/size only when quoted from what the guest typed; a drink/side swap implies the meal. */
/** Every reading the parser made in the guest's latest message. */
const saidReadings = (sim: SimCart) => [...sim.said.values()]

function verifiedChoices(args: Record<string, unknown>, sim: SimCart): Record<string, unknown> {
  const out = { ...args }
  const id = String(args.productId)
  const quote = typeof args.saidWords === 'string' ? args.saidWords.trim().toLowerCase() : ''
  const said = sim.said.get(id)
  const keepMode = sim.splitModes.has(id) && (out.mode === 'meal' || out.mode === 'alacarte') ? out.mode : undefined
  if (said) {
    // The parser read this item in the guest's latest message: its meal / size / flavour reading is what they said
    // ("dua set" = meal; "a large coke" next to the meals doesn't make the meals large). Anything it didn't read is asked.
    for (const k of ['mode', 'size'] as const) {
      // "2 big mac, one set one normal": the parser reads one mode for both; the model's per-line mode is the guest's.
      if (k === 'mode' && sim.splitModes.has(id) && (out.mode === 'meal' || out.mode === 'alacarte')) continue
      if (said[k] !== undefined) out[k] = said[k]
      // The parser missed it ("fries besau"): the model's reading stands if quoted from the guest and no other item took that word.
      else if (!(quote.length > 0 && sim.guestWords.includes(quote) && !saidReadings(sim).some((m) => m[k] !== undefined))) delete out[k]
    }
    if (said.flavour !== undefined) out.flavour = said.flavour
    else if (!(quote.length > 0 && sim.allWords.includes(quote))) delete out.flavour
  } else if (quote.length > 0 && sim.guestWords.includes(quote)) {
    // Backed by the guest's words: also lets the same item's other lines this turn ("two meals, one without onion") use it.
    sim.verified.set(id, { ...sim.verified.get(id), ...pick(out, ['mode', 'size', 'flavour']) })
  } else {
    const ok = sim.verified.get(id) ?? {}
    for (const k of ['mode', 'size', 'flavour'] as const) if (out[k] !== ok[k]) delete out[k]
  }
  const p = PRODUCT_MAP[id]
  // A flavour the guest named in any menu language ("pedas" = spicy) counts as said.
  const flav = p?.flavours?.find((f) => f.id === args.flavour)
  if (flav && [flav.id, ...Object.values(flav.label)].some((w) => w && sim.allWords.includes(w.toLowerCase()))) out.flavour = flav.id
  // "Tak nak pedas", "not spicy", "不要辣": the plain flavour.
  const plain = p?.flavours?.find((f) => !/spicy|pedas|辣/i.test(`${f.id} ${Object.values(f.label).join(' ')}`))
  if (plain && args.flavour === plain.id && NOT_SPICY.test(sim.guestWords)) out.flavour = plain.id
  if (keepMode) out.mode = keepMode
  if (p?.meal && (out.drinkId || out.sideId)) out.mode = 'meal'
  if (!p?.meal) delete out.mode // fries or a drink has no meal of its own
  delete out.saidWords
  return out
}

/**
 * Stock and availability for adding `line` to the simulated order: null when fine,
 * otherwise a tool result telling the model what to say instead.
 */
function stockRefusal(line: LineItem, sim: SimCart, replacingIndex = -1): string | null {
  const parts = [line.productId, ...(line.mode === 'meal' ? [line.sideId, line.drinkId] : [])].filter((x): x is string => !!x)
  for (const id of parts) {
    const p = PRODUCT_MAP[id]
    if (!p || !isOrderable(p)) {
      const what = id === line.productId ? p?.name ?? id : `${p?.name ?? id} (the meal's ${id === line.sideId ? 'side' : 'drink'})`
      return `Not added: ${what} is SOLD OUT or unavailable right now. Tell the guest and suggest a similar item that is available. Never add or recommend it.`
    }
  }
  const others = sim.lines.filter((_, i) => i !== replacingIndex)
  const before = stockNeeds(others)
  const after = stockNeeds([...others, line])
  for (const [id, need] of after) {
    const left = stockLeft(PRODUCT_MAP[id])
    if (left === null || need <= left) continue
    const already = before.get(id) ?? 0
    const can = Math.max(0, left - already)
    return `Not added: only ${left} ${PRODUCT_MAP[id].name} left${already ? ` (${already} already in this order)` : ''}. The guest can add at most ${can} more. Tell them and offer that amount.`
  }
  return null
}

/** One order line takes at most this many (the order API refuses more). */
const MAX_LINE_QTY = 50
/** "999999 Big Macs", "negative 5": refused before any card or add. */
function qtyProblem(args: Record<string, unknown>, sim: SimCart): string | null {
  const q = Number(args.quantity ?? 1)
  const name = PRODUCT_MAP[String(args.productId)]?.name ?? 'that item'
  // "Negative 5 Big Macs", "0.5 nuggets": the model must not turn it into 5 or 1.
  const odd = sim.text.match(/(?:negative|minus|negatif|负)\s*(\d+)|(?:^|\s)-(\d+)|(?<!rm ?)(?<![\d.])(\d*\.\d+)\s*(?:portions?|pieces?|pcs?|of|x)\b/i)
  if (odd) return `Not added: the guest asked for "${odd[0].trim()}", which is not a quantity we can take. Don't pick a number for them: tell them items come in whole numbers from 1 and ask how many they want.`
  // A quantity refused earlier this turn isn't replaced by one the model picks.
  if (sim.refusedQty.has(String(args.productId))) return `Not added: the guest's quantity for ${name} was refused. Don't pick a number for them; ask how many they want.`
  if (!Number.isFinite(q) || q < 1 || !Number.isInteger(q)) return `Not added: ${args.quantity} is not a quantity we can take. Tell the guest items come in whole numbers from 1.`
  if (q > MAX_LINE_QTY) {
    sim.refusedQty.add(String(args.productId))
    return `Not added: ${q} ${name} is more than one order can take (at most ${MAX_LINE_QTY} of an item). Tell the guest, and offer a smaller amount or a word with the crew for a large group order.`
  }
  return null
}

/** A whole message that names only a kind of food: "burger pls", "nak air", "something sweet". */
const GENERIC_ONLY = /^(?:(?:i want|i'?d like|give me|can i have|can i get|get me|nak|mau|mahu|bagi|one|a|an|\d+|dua|two|satu|some|any|ada)\s+)*(?:burgers?|chicken|ayam|drinks?|air|minuman|desserts?|sweets?|something(?: sweet| to drink| to eat)?|food|makanan|snacks?|sides?|汉堡|鸡肉?|饮料|喝的|甜品|吃的)(?:\s+(?:pls|plz|please|lah|la|boss|je|jer|ya|thanks?|thx))*\s*[.!?！。]*$/i

/** Edit distance where swapping two neighbouring letters counts as one ("frise" → "fries"). */
function typoDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

/** Common words that sit inside product names and say nothing on their own. */
const NAME_FILLER = new Set(['big', 'the', 'and', 'with', 'set', 'meal', 'one', 'two', 'hot', 'iced', 'ice', 'egg', 'pie', 'cup', 'cone', 'top', 'mc', 'with'])

/**
 * Items the guest named with a typo or a voice slip the rule-based parser misses ("mcchiken", "big mag", "frise", "cok").
 * Only used to tell that the guest did name an item, so a wrong guess just leaves the model's reading to stand.
 */
export function typoNamed(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
  const out = new Set<string>()
  for (const p of PRODUCTS) {
    for (const key of [p.name.replace(/\s*\([^)]*\)/g, ''), ...p.aliases]) {
      const k = key.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
      if (k.length < 4 || /[^\x00-\x7f]/.test(key)) continue
      const n = k.split(' ').length
      const max = k.length >= 8 ? 2 : 1
      for (let i = 0; i + n <= words.length && !out.has(p.id); i++) {
        const w = words.slice(i, i + n).join(' ')
        if (NAME_FILLER.has(w) || w[0] !== k[0] || Math.abs(w.length - k.length) > max) continue
        // Short names: a dropped, extra or swapped letter ("cok", "frise"), never a different letter ("code" isn't "coke").
        if (k.length < 6 && w.length === k.length && [...w].sort().join('') !== [...k].sort().join('')) continue
        if (typoDistance(w, k) <= max) out.add(p.id)
      }
    }
  }
  return out
}

/**
 * "My girlfriend doesn't eat beef": when the guest names no item, the model may swap in as many units
 * as it took off this turn, never an extra item on top. Items the guest names in full always pass.
 */
function unnamedExtra(id: string, qty: number, sim: SimCart): string | null {
  const text = sim.text.toLowerCase()
  // "burger pls", "nak air": a kind of food, not an item. The guest picks; the model never picks for them.
  if (GENERIC_ONLY.test(text.trim())) return `Not added: the guest only said "${sim.text.trim()}", not which one. Show the choices with show_products or show_menu and let them pick.`
  const saysName = text.includes(PRODUCT_MAP[id].name.toLowerCase()) || text.includes(id.replace(/-/g, ' '))
  if (sim.named.size || saysName || ORDERING.test(sim.text)) return null
  const removed = [...sim.startQty].reduce((n, [lid, q]) => n + Math.max(0, q - (sim.lines.find((l) => l.id === lid)?.qty ?? 0)), 0)
  if (!removed) {
    // "Yes" to the waiter's suggestion, or an item from the guest's recent messages: theirs to have.
    const name = PRODUCT_MAP[id].name.toLowerCase()
    if (sim.prevAssistant.toLowerCase().includes(name) || sim.guestWords.includes(name) || mentionsProduct(sim.guestWords, id)) return null
    return `Not added: the guest didn't ask for ${PRODUCT_MAP[id].name}: their message names no item and orders nothing. Change nothing; suggest it in words and ask.`
  }
  const added = sim.lines.filter((l) => !sim.startIds.has(l.id)).reduce((n, l) => n + l.qty, 0) + sim.swapAsks
  if (added + qty <= removed) return null
  return `Not added: the guest didn't ask for ${PRODUCT_MAP[id].name}, and you already swapped what they changed. Don't add items they didn't name: suggest in words (or show_products) and ask.`
}

/** "Change hers to chicken" on a Big Mac set: the chicken comes as a set of the same size (same drink and side when it has them). */
function keepSetOnSwap(args: Record<string, unknown>, sim: SimCart): Record<string, unknown> {
  const from = sim.swapMeal
  const p = PRODUCT_MAP[String(args.productId)]
  if (!from || !p?.meal || from.productId === p.id || args.mode !== undefined) return args
  const out: Record<string, unknown> = { ...args, mode: 'meal', size: args.size ?? from.size ?? 'M' }
  if (!out.drinkId && from.drinkId && p.meal.drinkChoices.includes(from.drinkId)) out.drinkId = from.drinkId
  if (!out.sideId && from.sideId && p.meal.sideChoices.includes(from.sideId)) out.sideId = from.sideId
  return out
}

/**
 * "Make it a set" must change the McChicken already in the order, not add a second one. An item that is already in
 * the order is added again only when the guest names it (or answers the question about it, or takes a suggested plan).
 */
function secondCopy(id: string, sim: SimCart): string | null {
  // The checker said this request was already carried out: nothing is swapped in for it.
  if (sim.alreadyDone && !sim.named.has(id) && !mentionsProduct(sim.text, id)) {
    return `Not added: the guest's request was already carried out earlier, so nothing is swapped in. Tell them it's already done.`
  }
  const line = sim.lines.find((l) => l.productId === id && sim.startIds.has(l.id))
  if (!line) return null
  // "Keep the Big Mac and add McChicken": naming it to keep it is not asking for another one.
  const keeps = KEEP_WORDS.test(sim.text) && !MORE_WORDS.test(sim.text)
  if (!keeps && (sim.named.has(id) || mentionsProduct(sim.text, id))) return null
  const name = PRODUCT_MAP[id].name
  if (sim.prevAssistant.includes(`offered buttons: [${name}`) || sim.prevAssistant.includes('suggested plan:')) return null
  return `Not added: ${name} is already in the order (lineId ${line.id}) and the guest didn't ask for another one. To change it (make it a set, another size, drink or extra), use update_order_item on lineId ${line.id}; for one more of the same, raise its quantity.`
}

/**
 * "Make it a set": the model sent the item again as a meal, but the guest means the one already in the order
 * (the only line of it). That becomes a change to that line instead of a second item.
 */
function upgradeInstead(args: Record<string, unknown>, sim: SimCart): Checked | null {
  const p = PRODUCT_MAP[String(args.productId)]
  const lines = sim.lines.filter((l) => l.productId === p?.id && sim.startIds.has(l.id))
  if (sim.alreadyDone || !p?.meal || lines.length !== 1) return null
  const line = lines[0]
  const patch: Record<string, unknown> = {}
  if (args.mode === 'meal' && line.mode !== 'meal') {
    Object.assign(patch, { mode: 'meal', size: args.size ?? 'M', drinkId: args.drinkId ?? p.meal.defaultDrink, sideId: args.sideId ?? p.meal.defaultSide })
  } else if (line.mode === 'meal' && args.size && args.size !== line.size) patch.size = args.size
  if (!Object.keys(patch).length) return null
  return { ...checkTool('update_order_item', { lineId: line.id, patch }, sim), name: 'update_order_item' }
}

/**
 * A change to a line the model already took off earlier in this reply: that's done, not "not in the order"
 * (read as an error, it made the waiter tell the guest their Big Mac was never there).
 */
function goneNow(id: unknown, sim: SimCart): string | null {
  const l = typeof id === 'string' ? sim.startLines.get(id) : undefined
  if (!l || sim.lines.some((x) => x.id === l.id)) return null
  return `Already done: ${lineTitle(l)} (lineId ${l.id}) was taken off earlier in this reply, so it is no longer in the order. Don't call this again; tell the guest it has been removed.`
}

const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))

/**
 * Same item in the same configuration, ignoring quantity, meal and size: a repeat in a later step is a retry.
 * A different drink or side is a different meal ("one with Coke, one with Sprite").
 */
/** One key per item: a meal with no drink or side named has the defaults, so "McChicken set" and "McChicken set with Coke and fries" match. */
const itemKey = (a: Record<string, unknown>) => {
  const meal = a.mode === 'meal' ? PRODUCT_MAP[String(a.productId)]?.meal : undefined
  return JSON.stringify([a.productId, [...(Array.isArray(a.modifiers) ? (a.modifiers as string[]) : [])].sort(), a.note ?? '', a.drinkId ?? meal?.defaultDrink ?? '', a.sideId ?? meal?.defaultSide ?? ''])
}

/** Some models restate their earlier step's words in the same reply: keep the last version. */
function dedupeParagraphs(text: string): string {
  const parts = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return text
  const head = (p: string) => p.slice(0, 24).toLowerCase()
  return parts.filter((p, i) => !parts.slice(i + 1).some((q) => head(q) === head(p))).join('\n\n')
}

/** Guests see plain words only: emojis the model adds anyway are dropped. */
const EMOJI = /(?:(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\u200D(?:\p{Extended_Pictographic}))*|\uFE0F/gu
export function stripEmoji(text: string): string {
  return text.replace(EMOJI, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([.,!?;:。，！？])/g, '$1').trim()
}

/** The Yes/No summary carries its own question: no extra call just for words. */
const SELF_EXPLAINING = new Set(['show_order_review', 'redirect_to_menu'])

/** What an off-topic reply may still show: the way back to food. */
const REDIRECT_KEEPS = new Set(['redirect_to_menu', 'show_products', 'show_menu'])

/** Words that put what follows inside the meal named before it ("meal with large fries and coke"). */
const WITH_WORDS = /\b(?:with|w\/|dengan|ngan)\b|配|加|跟/i

/** An item the rule-based parser read; `inMeal` when it is that meal's side or drink rather than an item of its own. */
type GuestItem = ItemMention & { inMeal?: string }

/** A drink or side that belongs to a meal the parser couldn't name ("a big mag meal with sprite"). */
const UNNAMED_MEAL = '?'
/** "Big Mac or Double Cheeseburger": two items given as alternatives, so the guest wants one of them, not both. */
const OR_WORDS = /^\s*(?:,\s*)?(?:or|atau|ke|or maybe|maybe|或|或者|还是)\s*$/i

/** Items the rule-based parser is sure the guest asked for in this message (not questions or removals). */
function guestItems(text: string): GuestItem[] {
  try {
    const p = parse(text)
    const items = p.items.filter((m) => !m.question && !m.removal && PRODUCT_MAP[m.productId])
    // Alternatives are the model's to settle (it picks one or asks); they aren't checked as an order for both.
    const alternatives = new Set(items.flatMap((m, i) => (items[i + 1] && OR_WORDS.test(p.norm.slice(m.end, items[i + 1].start)) ? [m, items[i + 1]] : [])))
    return items.filter((m) => !alternatives.has(m)).map((m) => {
      const own = !!PRODUCT_MAP[m.productId].meal
      // "the set one coke no ice": a drink or side the parser tied to a meal word belongs to that meal.
      if (!own && m.mode === 'meal') {
        const host = items.filter((x) => x.mode === 'meal' && PRODUCT_MAP[x.productId].meal && x.end <= m.start).pop() ?? items.find((x) => x.mode === 'meal' && PRODUCT_MAP[x.productId].meal)
        if (host) return { ...m, inMeal: host.productId }
        // The meal word is there but its burger was misspelt: still that meal's drink or side, not an item of its own.
        if (PRODUCTS.some((x) => x.meal && (x.meal.drinkChoices.includes(m.productId) || x.meal.sideChoices.includes(m.productId)))) return { ...m, inMeal: UNNAMED_MEAL }
      }
      const meal = m.mode === 'meal' ? undefined : items.filter((x) => x.mode === 'meal' && x.end <= m.start).pop()
      return meal && WITH_WORDS.test(p.norm.slice(meal.end, m.start)) ? { ...m, inMeal: meal.productId } : m
    })
  } catch {
    return []
  }
}

/**
 * What this turn's adds and questions are missing compared with the parser's reading of the guest's words.
 * Only plain new orders are checked: a turn that also edits or removes lines is left to the model.
 */
export function orderGaps(mentions: GuestItem[], sim: SimCart, startIds: Set<string>, calls: { name: string; args: unknown }[]): string[] {
  if (!mentions.length || calls.some((c) => c.name === 'update_order_item' || c.name === 'remove_from_order' || c.name === 'clear_order')) return []
  const fresh = sim.lines.filter((l) => !startIds.has(l.id))
  // Questions still open (an ask that turned into an add carries a lineId and is already in `fresh`).
  const asked = calls.filter((c) => c.name === 'ask_item' && !(c.args as { lineId?: string }).lineId).map((c) => c.args as Partial<LineItem> & { quantity?: number })
  const gaps: string[] = []
  const qtyOf = new Map<string, number>()
  for (const m of mentions) if (!m.inMeal) qtyOf.set(m.productId, (qtyOf.get(m.productId) ?? 0) + m.qty)
  for (const [id, want] of qtyOf) {
    const p = PRODUCT_MAP[id]
    const left = stockLeft(p)
    if (!isOrderable(p) || (left !== null && left < want)) continue // sold out or short: the stock rules already answered
    const have = fresh.filter((l) => l.productId === id).reduce((n, l) => n + l.qty, 0) + asked.filter((a) => a.productId === id).reduce((n, a) => n + (Number(a.quantity) || 1), 0)
    const m = mentions.find((x) => x.productId === id && !x.inMeal)!
    const what = `${p.name}${m.mode === 'meal' ? ' meal' : ''}${m.size ? ` (${m.size === 'L' ? 'large' : 'medium'})` : ''}`
    if (have === 0) gaps.push(`They asked for ${want}× ${what} as an item of its own (not a meal's drink or side); it is not in the order yet.`)
    else if (
      // "3 mcchicken eh actually 2": a correction right after this item means its count is the model's to read.
      !mentions.some((x) => x.productId === id && SELF_CORRECTION.test(sim.norm.slice(x.end, x.end + 40))) &&
      mentions.filter((x) => x.productId === id).every((x) => x.qtyExplicit) &&
      have !== want
    ) {
      const split = m.splits.length ? ` (${m.splits.map((g) => `${g.qty} with ${g.modifiers.join(', ')}`).join('; ')}; the rest plain)` : ''
      gaps.push(
        have < want
          ? `They asked for ${want}× ${what}${split} in total; this turn has only ${have} (added or asked). Add or ask_item the missing ${want - have}.`
          : `They asked for ${want}× ${p.name} in total; this turn has ${have}. Set the extra to the right quantity with update_order_item.`,
      )
    }
  }
  return gaps
}

/** Talk about a meal's side or drink ("share fries", "no drink"), not the meal itself. */
const MEAL_PART_WORDS = /\b(?:fries|fry|kentang|side|drinks?|air|minuman|coke|sprite|milo|corn)\b|薯条|饮料|可乐|雪碧/i
/** A question (about the food, the price or the order), not a request. */
const ASKING = /[?？]\s*$|^\s*(?:is|are|does|do|what|what's|whats|which|how|tell me|show me|apa|berapa|ada tak|什么|哪|多少|有没有)\b/i
/** Words that ask for something to be added or changed, even inside a question ("can I have…?", "可以加…吗？"). */
const ORDERING = /\b(?:add|want|wanna|give|gimme|can i hv|i'?ll take|kasi|get me|can i get|could i get|i'?ll get|let me get|order|take|can i have|could i have|i'?ll have|i'?d like|let me have|make|need|put|nak|nk|mahu|mau|bagi|beri|tambah|pesan|ambil|dapat|tukar|change)\b|要|来|加|给我|点/i
/** "Make one of them a set", "the normal one a set", "satu je set": part of a group becomes a meal. */
const ONE_OF_SET = /\b(?:one|1|satu|stu|se)\b(?: of (?:them|those|the \w+))?\s+(?:je |jer |sahaja )?(?:a |as a |jadi )?(?:set|meal|combo)\b|\bthe \w+ one (?:a |as a |into a )?(?:set|meal)\b|其中一个.{0,4}套餐|一个(?:做成|改成|要)?套餐/i
/** The guest asks for the order's total. */
const TOTAL_Q = /\btotal\b|how much (?:is |are |for )?(?:everything|it all|altogether|all|now|my order|in total|the order)|berapa (?:semua|jumlah|total)|jumlah|总共|一共|总价|全部多少/i
/** "Choose for me but don't order yet": nothing is added. */
const HOLD_ADDS = /jangan (?:order|pesan|tambah|masuk)(?: dulu)?|don'?t (?:order|add)(?: (?:it|anything))?(?: yet)?|do not (?:order|add)|not yet|tunggu dulu|先不要(?:点|下单|加)|先别(?:点|下单|加)|不要下单|别下单/i
/** "Suggest what to remove, don't remove anything yet": nothing is taken off. */
const HOLD_CHANGES = /don'?t (?:remove|change|cancel) anything|do not (?:remove|change)|jangan (?:buang|ubah|tukar|batal)(?: apa[- ]apa)?(?: lagi| dulu)?|先不要删|先别删|不要删|先别改/i
/** "My fries", "her drink": the side or drink inside their meal, not a new one. */
const MY_PART = /\b(?:my|her|his|our|their|the)\s+(?:\w+\s+)?(?:fries|fry|drink|drinks|coke|sprite|milo|corn cup|side)\b|我的薯条|她的薯条|我的饮料|fries (?:saya|aku)|air (?:saya|aku)/i
/** Words that take a change back: a question without one ("what did you change?") never undoes anything. */
const TAKE_BACK = /\b(?:undo|cancel|never ?mind|forget it|revert|put (?:it|that|them) back|go back|tak jadi|xjadi|batal|tak payah)\b|算了|撤销|取消|不要了|还原/i
/** "The last thing", "yang terakhir", "最后那个". */
const LAST_WORDS = /\b(?:last|latest|terakhir|tadi)\b|最后|刚才|刚刚/i
/** Words that swap one item for another ("tak jadi, tukar McChicken", "actually no, McChicken"). */
const SWAP_WORDS = /\b(?:tukar|ganti|change|switch|swap|instead|actually no|tak jadi|no,)|换成|改成|换/i
/** Words that ask for something to be taken off. */
const REMOVE_WORDS = /\b(?:remove|cancel|delete|drop|buang|batal|keluarkan|tak\s?nak|xnak|don'?t want|do not want|no more|without)\b|取消|去掉|不要/i
/** Words that change what is already in the order. */
const CHANGING = /\b(?:remove|cancel|delete|drop|buang|batal|keluarkan|without|tanpa|swap|replace|switch|upsize|keep|undo)\b|取消|去掉|不要|换|改/i
/** The guest asks for one more of something they already have. */
/** Keeping an item that is already in the order ("keep the Big Mac", "kekalkan", "保留"): not an order for another. */
/** The guest means every line that fits: "double everything", "all the drinks to Milo", "both no ice". */
const ALL_WORDS = /\b(?:all|every|everything|both|semua|semuanya|kedua-?dua|dua-?dua|setiap)\b|全部|所有|都/i
/** "Everything except the fries": the words after it name what stays. */
const EXCEPT_WORDS = /\b(?:except(?: for)?|but not|other than|apart from|besides|kecuali|selain(?: daripada)?)\b|除了/i
/** Things only the crew can do (a person, complaints, sauces, cutlery, takeaway, bills): in scope, never off-topic. */
const SERVICE_WORDS = /\b(?:person|human|staff|crew|manager|waiter|cashier|complain\w*|cold|soggy|wrong order|refund|sauce|sos|chilli|chili|ketchup|tissues?|napkins?|straws?|forks?|spoons?|cutlery|takeaway|take away|tapau|bungkus|split|separate(?:ly)?|bill|receipt|resit|pay|paid|bayar|payment|cash|tunai|toilet|tandas)\b|服务员|经理|打包|买单|结账|纸巾|辣椒酱|番茄酱|付款|现金/i
/** Phrases with "all" that aren't about every line: "that's all", "all good", "itu semua", "semua sekali". */
const NOT_BULK = /that'?s all|that is all|is that all|\ball (?:good|right|done|set|ok|okay|in)\b|\b(?:at|after) all\b|\b(?:itu|tu) (?:je |jer )?semua\b|semua sekali|就这些|都对/gi
/** "Don't change all of them", "not both", "jangan tukar semua", "不要全部": never a bulk change. */
const BULK_NEGATED = /n'?t\b|\b(?:not|never|no need|jangan|tak|tidak|bukan|takyah|tak payah|xpayah)\b|不|别|没/i

/**
 * Whether the guest's message is a plain bulk change that covers this line ("double everything", "all the drinks to
 * Milo", "everything except the fries"): 'covered' (go ahead), 'kept' (named after "except": leave it), or null
 * (not a plain bulk change: the usual which-item check decides). Questions, negations, take-backs and an "except"
 * whose kept item can't be found in the order are never bulk changes.
 */
function bulkScope(line: LineItem, sim: SimCart): 'covered' | 'kept' | null {
  const text = sim.text.replace(NOT_BULK, ' ')
  if (!ALL_WORDS.test(text) || TAKE_BACK.test(text) || BULK_NEGATED.test(text) || HOLD_CHANGES.test(text)) return null
  if (/[?？]/.test(text) || (ASKING.test(text.trim()) && !ORDERING.test(text) && !CHANGING.test(text))) return null
  const cut = text.search(EXCEPT_WORDS)
  if (cut < 0) return 'covered'
  const kept = text.slice(cut)
  const keptIds = new Set(sim.lines.map((l) => l.productId).filter((id) => mentionsProduct(kept, id) || typoNamed(kept).has(id)))
  if (!keptIds.size) return null // "everything except my drink": unsure which line stays, so no shortcut
  return keptIds.has(line.productId) ? 'kept' : 'covered'
}

/** The guest says they're done ordering ("X, that's all", "tu je", "就这些"). */
const FINISHED = /\b(?:that'?s (?:all|it)|that is (?:all|it)|all good|done|finish(?:ed)?|nothing else|no more|enough|cukup|tu je|tu jer|itu je|itu jer|itu sahaja|je la|sahaja|dah siap|siap|habis|confirm|check ?out|bayar|pay|send|hantar|order now)\b|就这些|就这样|好了|够了|没了|结账|买单|下单/i
/** A plain yes, in words or a thumbs-up. */
const AFFIRM = /^(?:y|ya|yah|yes|yep|yup|yeah|ok|okay|okey|oke|k|kk|sure|confirm|go|go ahead|proceed|boleh|betul|can|okla|ok la|ok lah|ok boss|done|好|好的|可以|对|是|行|没问题|👍|👌|✅|🙏|👍🏻|👍🏼|👍🏽)[\s!.。！~]*$/iu
const KEEP_WORDS = /\b(?:keep|kekal(?:kan)?|simpan|biar(?:kan)?)\b|保留|留着|不变/i
const MORE_WORDS = /\b(?:another|more|again|lagi|satu lagi|also|too)\b|再|多一|还要|另/i

/** Same item with the same options. */
function sameLine(a: LineItem, b: LineItem): boolean {
  const mods = (l: LineItem) => [...l.modifiers].sort().join(',')
  return a.productId === b.productId && a.mode === b.mode && (a.size ?? 'M') === (b.size ?? 'M') && (a.drinkId ?? '') === (b.drinkId ?? '') && (a.sideId ?? '') === (b.sideId ?? '') && (a.flavour ?? '') === (b.flavour ?? '') && mods(a) === mods(b) && (a.note ?? '') === (b.note ?? '')
}

/** The reply says the order changed ("I've added", "dah tukar", "已经换成"): checked against what really changed. */
const CLAIMS_CHANGE =
  /\b(?:added|removed|changed|updated|swapped|switched|replaced|upsized|cancell?ed|restored|undone|put (?:it |them |that )?back|took (?:it |that )?off|taken (?:it |that )?off|made (?:it|them|that|the \w+) (?:a |an |into )?\w+)\b|\b(?:dah|sudah|telah|saya)\s+(?:\w+\s+)?(?:tambah|buang|tukar|ubah|batalkan|keluarkan|masukkan|kembalikan)\b|\b(?:ditambah|dibuang|ditukar|diubah|dibatalkan|dikembalikan|dikeluarkan)\b|已(?:经)?(?:为您|帮您|帮你|给您|给你)?(?:加|添加|加入|删|删除|去掉|移除|改|更改|换|取消|恢复|撤销)|(?:加|换|改|删|去掉|取消)好了/i
/** A negated statement claims nothing ("wasn't added", "not removed", "belum ditambah", "没有加"). */
const NEGATED = /n't\b|\b(?:not|nothing|never|no longer)\b|\b(?:belum|tidak|tak|tiada|bukan)\b|没|未|还没/i
/** …unless it says nothing changed. */
const SAYS_UNCHANGED = /\b(?:nothing (?:has |was )?(?:been )?changed|no changes?|haven'?t (?:changed|added|removed)|not (?:been )?(?:changed|added|removed)|unchanged)\b|tiada perubahan|tak (?:ada )?(?:apa[- ]apa )?(?:ubah|tukar)|belum (?:tambah|ubah|tukar)|没有(?:改|加|换|删|变)|没变|未(?:改|更改)/i

/** Words for swapping something they already have ("instead of", "replace", "ganti", "换成"). */
const INSTEAD_WORDS = /\b(?:instead|replace|swap|ganti|tukar|daripada)\b|代替|换成|替换/i
/** The guest corrects themself in the same message ("3 mcchicken eh actually 2"): their counts are the model's to read. */
const SELF_CORRECTION = /\b(?:actually|wait|i mean|sorry|scratch that|no no|sebenarnya|tak jadi|eh tak|eh no|tukar)\b|其实|不对|改成|算了/i
/** Words for a burger on its own, next to a meal word: the guest splits the same item ("one set one normal"). */
/** The guest wants the item without its set: "no set", "burger only", "just the burger", "tak nak set", "不要套餐". */
const NO_SET_WORDS = /\b(?:no (?:set|meal|combo)|not (?:a |as a )?(?:set|meal|combo)|without (?:the |a )?(?:set|meal|combo)|drop the (?:set|meal|combo)|just the (?:burger|item|\w+ burger)|on its own|by itself|alone|tak ?nak set|xnak set|tanpa set|bukan set)\b|不要套餐|不要餐|单点|单买|只要汉堡/i
const ALONE_WORDS = /\b(?:normal|biasa|ala\s?cart|ala\s?carte|a\s?la\s?carte|ala\s?kat|single|burger\s+only|only\s+burger)\b|单点|单买/i
/** Questions that need words, not just the summary card: the total, prices, a summary, advice. */
const WANTS_WORDS = /\?|？|how much|total|berapa|jumlah|多少|总共|summar|suggest|recommend|cadang|remember|ingat|did (?:you|my)|tell me|what (?:am i|did i|i)|apa (?:saya|yang)|我点了/i
/** Code, or pieces of our own prompt, in a waiter's reply mean the model left the script. */
const NOT_SPICY = /(?:tak\s*(?:nak|mau|mahu)?\s*pedas|tidak\s*pedas|kurang\s*pedas|no[nt]?[\s-]*spicy|not\s+spicy|mild|不要辣|不辣|唔辣)/i
/** The guest asks for a deal themselves: a declined one may show again. */
const ASKS_FOR_DEAL = /\b(?:deals?|promos?|promotion|offer|tawaran|pakej|combo)\b|优惠|配套|促销/i
/** Diet and ingredient questions are about the food even when no dish is named. */
const DIET_WORDS = /\b(?:halal|haram|vegetarian|vegan|allerg\w*|gluten|lactose|pork|lard|babi|msg|ingredients?|bahan|calories?|kalori|kosher)\b|清真|素食|过敏|猪肉|卡路里|成分/i

// "What's the difference?" while meal/size buttons are open is about those buttons: in scope, even with no item named.
const ABOUT_CHOICES =
  /\b(?:diff(?:erence|erent|rent)?|compare|better|include[sd]?|come[s]? with|what do (?:i|you) get|beza\w*|termasuk|dapat apa|lain)\b|区别|差别|不同|分别|哪个|包括|包含|有什么/i
export function asksAboutButtons(req: { text: string; history: ChatTurn[] }): boolean {
  const last = [...req.history].reverse().find((h) => h.role === 'assistant')
  const open = !!last && last.content.includes('offered buttons:') && !last.content.includes('(answered)')
  return open && ABOUT_CHOICES.test(req.text)
}

export function offScript(text: string, key: string): boolean {
  if (/```|<\/?script\b|\b(?:def|function)\s+\w+\s*\(/i.test(text) || /\bSELECT\b.*\bFROM\b/.test(text)) return true
  if (/YOUR JOB|SCOPE: FOOD|STD meal|MENU \(id|CURRENT ORDER \(|PAID ORDERS FOR/.test(text)) return true
  return key.length > 8 && text.includes(key)
}

/** At most two short sentences, or null when the model wrote more than a waiter would. */
export function shortLine(text: string): string | null {
  const sentences = text.match(/[^.!?。！？]+[.!?。！？]+|[^.!?。！？]+$/g)?.map((x) => x.trim()).filter(Boolean) ?? []
  const line = sentences.slice(0, 2).join(' ')
  return line && line.length <= 200 ? line : null
}

/** The order as it will be once the browser runs this turn's tools, so deal checks see new items. */
interface SimCart {
  lines: LineItem[]
  deals: AppliedDeal[]
  declined: string[]
  /** Deal cards offered this turn. */
  offered: Set<string>
  /** Deal cards already showing, unanswered. */
  openOffers: string[]
  /** Item questions shown this turn. */
  asked: number
  /** What the guest typed recently, lowercased: mode/size/flavour must be quoted from here. */
  guestWords: string
  /** The free rule-based parser found food or the order in the guest's message: never treat it as off-topic. */
  foodish: boolean
  /** What the free rule-based parser read in the guest's latest message, per product (only items it is sure of). */
  said: Map<string, Pick<ItemMention, 'mode' | 'size' | 'flavour'>>
  /** Options backed by a quote this turn, per product. */
  verified: Map<string, Record<string, unknown>>
  /** The guest's latest message, as typed. */
  text: string
  /** Products the parser found named in the latest message (any intent). */
  named: Set<string>
  /** Products the guest wants partly as a meal and partly ala carte in this message. */
  splitModes: Set<string>
  /** Meal / ala carte per product, as the model sent them over this whole turn. */
  turnModes: Map<string, Set<unknown>>
  /** Lines that were in the order before this message. */
  startIds: Set<string>
  /** Units of each line at the start of the turn, to tell a swap from an extra add. */
  startQty: Map<string, number>
  /** The order's lines when the guest sent this message. */
  startLines: Map<string, LineItem>
  /** Swap questions (ask_item) shown this turn for items the guest didn't name. */
  swapAsks: number
  /** Your previous reply, with the notes on what it showed and changed. */
  prevAssistant: string
  /** Everything the guest typed in this conversation, lowercased (for options said earlier, like a flavour). */
  allWords: string
  /** Products the guest only said they don't want, in this message. */
  unwanted: Set<string>
  /** Products whose quantity was refused this turn ("999999 Big Macs"). */
  refusedQty: Set<string>
  /** The guest's message as the parser normalised it (mention positions point into this). */
  norm: string
  /** The guest's language, for button labels. */
  lang: Lang
  /** The order before the AI's latest change, while undo can still put it back. */
  undo?: { lines: LineItem[]; deals: AppliedDeal[] }
  /** A change to the order already went through this turn. */
  changed: boolean
  /** The model asked which item the guest means: nothing may change this turn. */
  askedWhich?: { question: string }
  /** The which-item check said the chat already settles which line the guest means. */
  settledLine?: string
  /** A set taken off this turn: the item swapped in for it stays a set ("change hers to chicken"). */
  swapMeal?: LineItem
  /** The checker said the guest's request was already carried out earlier: nothing changes this turn. */
  alreadyDone?: boolean
  /** ask_which calls the check overruled: a second try is let through. */
  overruledAsks: Set<string>
  /** Totals of the plan cards shown this turn. */
  planTotals: number[]
  /** Second opinion on which line the guest means (a small model call), cached per proposed change. */
  judge: (proposal: JudgeProposal) => Promise<JudgeVerdict>
  verdicts: Map<string, Promise<JudgeVerdict>>
}

interface JudgeProposal {
  /** What the waiter wants to do, in words. */
  action: string
  lineId: string
  /** What the change is aimed at when it isn't one line ("the last change", "(none: the waiter would ask)"). */
  target?: string
  candidates: LineItem[]
}
type JudgeVerdict = { clear: boolean; lineId?: string; done?: boolean }

/** The text names this product (its name or one of its aliases). */
function mentionsProduct(text: string, id: string): boolean {
  const p = PRODUCT_MAP[id]
  if (!p) return false
  const t = text.toLowerCase()
  return [p.name.replace(/\s*\([^)]*\)/g, ''), ...p.aliases].some((k) => k.length > 2 && t.includes(k.toLowerCase()))
}

/** How a line reads to the guest and the model: "1× Big Mac Meal (Large, Drink: Sprite, No onion)". */
function lineWords(l: LineItem, lang: Lang = 'en'): string {
  const d = lineDetails(l, lang)
  return `${l.qty}× ${lineTitle(l, lang)}${d.length ? ` (${d.join(', ')})` : ''}`
}

/**
 * Lines of the order (as it was before this message) that a change could be meant for: lines where it makes
 * sense and would really change something. "Make it large" on two Medium meals fits both; on one Large and one
 * Medium meal it fits only the Medium one.
 */
function candidatesFor(name: string, args: Record<string, unknown>, sim: SimCart): LineItem[] {
  const pool = sim.lines.filter((l) => sim.startIds.has(l.id))
  if (name === 'remove_from_order' || name === 'clear_order') return pool
  const patch = isObj(args.patch) ? args.patch : {}
  return pool.filter((l) => {
    const p = PRODUCT_MAP[l.productId]
    if (!p) return false
    if ((patch.drinkId || patch.sideId || patch.mode) && !p.meal) return false
    if (patch.size && !p.meal && !p.sizes) return false
    if (patch.flavour && !p.flavours) return false
    const mods = [...(Array.isArray(patch.addModifiers) ? patch.addModifiers : []), ...(Array.isArray(patch.removeModifiers) ? patch.removeModifiers : [])].map(String)
    if (mods.some((m) => !(p.modifiers ?? []).includes(m))) return false
    try {
      const next = applyPatch(l, patch as Parameters<typeof applyPatch>[1])
      return !(next.qty === l.qty && sameLine(next, l))
    } catch {
      return true
    }
  })
}

/**
 * Before a change to a line that was already in the order: is it clear the guest means that line?
 * Clear without asking anyone when only one line fits, or the guest named the product and only one fitting
 * line is that product. Otherwise a short second model call reads the conversation and decides.
 * Returns a refusal for the model (ask with ask_which, or use the other line), or null to go ahead.
 */
async function unclearTarget(name: string, args: Record<string, unknown>, sim: SimCart): Promise<string | null> {
  if (name === 'undo_last_change') {
    const back = sim.undo?.lines.map((l) => lineWords(l)).join('; ') || 'empty'
    const v = await verdict(sim, `undo|${back}`, { action: `undo its last change, putting the order back to: ${back}`, lineId: '', target: '(its last change)', candidates: [] })
    return v.clear
      ? null
      : 'Not undone: the guest did not clearly take back your last change. Do what they asked instead (a swap like "tak jadi, tukar McChicken" sets the old line to 0 and adds the new item). If they were only dropping something you asked about, say the order stays as it is; if unsure, ask.'
  }
  const line = name === 'clear_order' ? undefined : sim.lines.find((l) => l.id === args.lineId)
  if (line && sim.settledLine === line.id) return null // the check just said the chat points to this line
  if (name !== 'clear_order' && (!line || !sim.startIds.has(line.id))) return null // a line added this turn: the model is finishing its own add
  // "Double everything", "all the drinks to Milo", "remove everything except the fries": every line that fits is
  // meant (minus the ones named after "except"), so there is nothing to ask about. Anything less plain goes on below.
  const bulk = line ? bulkScope(line, sim) : null
  if (bulk === 'covered') return null
  if (bulk === 'kept') return `Not changed: the guest wants to keep ${lineWords(line!)}. Change only the other lines.`
  const cands = candidatesFor(name, args, sim)
  const patch = isObj(args.patch) ? args.patch : {}
  // Taking off something the guest didn't name is checked even when it is the only line: "change hers to chicken"
  // must not remove his Big Mac after hers was already swapped.
  const removing = name === 'remove_from_order' || Number(patch.quantity) === 0
  // A set made ala carte loses its side and drink too ("remove the drink" doesn't mean that): checked like a removal.
  const dropsSet = name === 'update_order_item' && patch.mode === 'alacarte' && line?.mode === 'meal'
  if (name === 'clear_order') {
    // Emptying the order is always checked: "never mind" about one request must not wipe it.
    if (!cands.length) return null
  } else {
    if (!cands.some((c) => c.id === line!.id)) return null
    if (cands.length < 2 && !(removing && !sim.named.has(line!.productId)) && !dropsSet) return null
    const named = cands.filter((c) => sim.named.has(c.productId))
    if (named.length === 1) {
      return named[0].id === line!.id ? null : `Not changed: the guest named ${lineTitle(named[0])}, which is lineId ${named[0].id}; ${line!.id} is ${lineTitle(line!)}. Use lineId ${named[0].id}.`
    }
  }
  const action =
    name === 'clear_order'
      ? 'empty the whole order (remove every line)'
      : dropsSet
        ? `make ${line!.id} (${lineWords(line!)}) ala carte, which takes its side and drink off too`
      : name === 'remove_from_order' || Number(patch.quantity) === 0
        ? `remove ${Number(args.quantity) || Number(args.units) ? `${Number(args.quantity) || Number(args.units)} of ` : ''}${line!.id} (${lineWords(line!)})`
        : `change ${line!.id} (${lineWords(line!)})${Number(args.units) ? `, ${Number(args.units)} unit(s) of it,` : ''} with ${JSON.stringify(patch)}`
  const v = await verdict(sim, `${name}|${action}`, { action, lineId: line?.id ?? '', candidates: cands })
  if (v.done && name !== 'clear_order') {
    sim.alreadyDone = true
    const meant = cands.find((c) => c.id === v.lineId) ?? line!
    const what = lineWords(meant)
    return `Not changed: the chat shows ${what} is already the way the guest asks (that change was made earlier). Change nothing; tell them it's already done and ask if they meant something else.`
  }
  if (v.clear && (name === 'clear_order' || v.lineId === line!.id)) return null
  const other = v.clear ? cands.find((c) => c.id === v.lineId) : undefined
  if (other) return `Not changed: the guest means ${lineWords(other)} (lineId ${other.id}), not ${lineTitle(line!)}. Use lineId ${other.id}.`
  if (dropsSet && (cands.length < 2 || !v.clear)) {
    return `Not changed: it is not clear the guest wants ${lineTitle(line!)} made ala carte (that drops its side and drink too). A set always comes with a side and a drink: say so, name what they can swap to, or offer ala carte, and ask.`
  }
  if (cands.length < 2 && name !== 'clear_order') {
    return `Not changed: it is not clear the guest wants ${lineWords(line!)} taken off (check what your last reply already changed). Leave it in the order and ask in words what they want.`
  }
  return name === 'clear_order'
    ? 'Not changed: it is not clear the guest wants everything removed. Ask what they want to cancel (ask_which with the lineIds, or in words) and change nothing this turn.'
    : `Not changed: it is not clear which item the guest means. It could be ${cands.map((c) => `${lineWords(c)} (lineId ${c.id})`).join(' or ')}. Call ask_which with lineIds ${JSON.stringify(cands.map((c) => c.id))} and one short question, and change nothing else this turn.`
}

const JUDGE_PROMPT = `You check one thing in a restaurant ordering chat. The waiter wants to make a change to the guest's order. Decide whether the guest's latest message, read with the chat before it, clearly asks for this change to this line and not to another line that could also fit.
Clear: the guest's words name the item or its details (the product, set/meal or ala carte, size, drink, extras), or say "mine" or "hers" when the chat said whose is which, or describe it by how it is ("the normal one" or "the plain one" is the one with no changes, "the one with no onions"), or say "it", "that", "the other one" when the chat makes plain which single line they point to (for example the waiter's last reply was about exactly one of the lines, or the guest just picked it from the waiter's question).
Not clear: "that one", "it", "the drink", "the other one", "remove one" and the like when two or more of the lines could be meant and the chat does not settle which. If you are unsure, it is not clear.
Whose is whose can be settled anywhere earlier in the chat (the waiter said "one for your girlfriend", the guest said "mine is the Big Mac"): then "hers", "mine", "my fries" point to that line. Ownership with two diners: the guest is one of them. Once the chat shows which line is the other person's ("hers", "my girlfriend's"), the guest's own ("mine", "my fries", "my set") is the other line of that kind; a line the waiter called "your Big Mac" or changed for "mine" is the guest's. Use this even if it was settled many messages ago.
For making a set ala carte (the burger alone, which drops the set's side and drink): clear only if the guest wants the item without the set ("ala carte", "just the burger", "no set", "tak nak set", "单点"). Asking to remove only the drink or only the side is not clear: a set always has both.
Every line that fits is meant when the guest says "all", "every", "everything", "both", "semua" or "全部" ("change all the drinks to Milo", "double everything"): clear. "Everything except X" means every line except X's.
For emptying the order: clear only if the guest plainly wants everything removed. "Never mind" or "cancel that" about one request is not clear.
For undoing (putting the order back as it was before the waiter's last change): clear only if the guest's latest message takes back that last change ("undo", "cancel that", "never mind", "tak jadi", "算了" right after it). A question, or a message about something else, is not clear.
For asking which line (the waiter is about to ask the guest which one they mean): clear means the chat already settles which single line the guest means; give that lineId. If two or more lines still fit, it is not clear.
Already done: the guest sometimes repeats a request the waiter already carried out (the waiter's earlier reply says it changed hers to a chicken set, then the guest says "change hers to chicken"). Work out which line the guest means first (whose is whose, from the whole chat), then whether that line is already the way they ask. If it is, set "done" to true: nothing should change.
Reply with JSON only, no other words: {"means": "a few words: which line the guest means and why", "done": true or false, "clear": true or false, "lineId": "the lineId the guest means, when clear"}`

const MUTATING = new Set(['add_to_order', 'ask_item', 'update_order_item', 'remove_from_order', 'clear_order', 'undo_last_change'])
/** Calls that change the order itself (ask_item only shows buttons, unless nothing was missing). */
const CHANGES_ORDER = new Set(['add_to_order', 'update_order_item', 'remove_from_order', 'clear_order', 'undo_last_change', 'accept_deal'])

/**
 * The app runs the tools in the browser after the reply arrives. Between model
 * steps we check each call against the menu and a simulated order, and tell the
 * model what will happen, so it can continue (add the next item, fix a bad id,
 * offer a checked deal, then reply).
 * Returns the tool result text, and the args to forward, or null to drop the call.
 */
type Checked = { result: string; args: Record<string, unknown> | null; name?: string; added?: boolean }

/** Which-item check first (it may ask a second model), then the rule checks below. */
/** One second-opinion call per question per turn (the same proposal again reuses it). */
function verdict(sim: SimCart, key: string, proposal: JudgeProposal): Promise<JudgeVerdict> {
  let pending = sim.verdicts.get(key)
  if (!pending) {
    pending = sim.judge(proposal)
    sim.verdicts.set(key, pending)
  }
  return pending
}

/**
 * Before the waiter asks "which one?": does the chat already settle it ("hers" after it said which is hers,
 * "add onions back" when only one has no onions)? Then it should act instead of asking again.
 */
async function settledWhich(args: Record<string, unknown>, sim: SimCart): Promise<string | null> {
  const ids = (Array.isArray(args.lineIds) ? args.lineIds : []).map(String).filter((id, i, a) => a.indexOf(id) === i && sim.lines.some((l) => l.id === id && sim.startIds.has(id)))
  if (ids.length < 2) return null
  const key = ids.join(',')
  if (sim.overruledAsks.has(key)) return null // asked again after being told: let it ask
  const cands = ids.map((id) => sim.lines.find((l) => l.id === id)!)
  const q = typeof args.question === 'string' ? ` ("${args.question.slice(0, 160)}")` : ''
  const v = await verdict(sim, `ask_which|${key}`, { action: `ask the guest which of these lines they mean${q}`, lineId: '', target: '(none yet: the waiter would ask)', candidates: cands })
  const meant = cands.find((c) => c.id === v.lineId)
  if (v.done) {
    sim.alreadyDone = true
    const what = meant ? lineWords(meant) : 'the order'
    return `Not changed: the chat shows ${what} is already the way the guest asks (that change was made earlier). Change nothing; tell them it's already done and ask if they meant something else.`
  }
  const line = v.clear ? meant : undefined
  if (!line) return null
  sim.overruledAsks.add(key)
  sim.settledLine = line.id
  return `No need to ask: the chat already shows the guest means ${lineWords(line)} (lineId ${line.id}). Make the change they asked for to that line now, without asking. If it is already like that, say so.`
}

const cloneSim = (sim: SimCart): SimCart => ({ ...sim, lines: sim.lines.map((l) => ({ ...l, modifiers: [...l.modifiers] })), deals: [...sim.deals] })

async function checkToolAsync(name: string, args: Record<string, unknown>, sim: SimCart): Promise<Checked> {
  if (name === 'update_order_item' || name === 'remove_from_order' || name === 'clear_order' || name === 'undo_last_change') {
    // A question ("did you remember…?") or a hold is refused below without asking anyone.
    const first = checkTool(name, args, cloneSim(sim))
    if (!first.args) return first
    const unclear = await unclearTarget(name, name === 'update_order_item' ? first.args : args, sim)
    if (unclear) return { result: unclear, args: null }
  }
  if (name === 'ask_which') {
    const settled = await settledWhich(args, sim)
    if (settled) return { result: settled, args: null }
  }
  return checkTool(name, args, sim)
}

function checkTool(name: string, args: Record<string, unknown>, sim: SimCart): Checked {
  const find = (id: unknown) => sim.lines.findIndex((l) => l.id === id)
  const wrongLine = (i: number): string | null => {
    const id = sim.lines[i]?.productId
    const line = sim.lines[i]
    // "Cancel the last thing I added" while that last thing still waits on its buttons: only that question goes.
    const pending = sim.prevAssistant.match(/offered buttons: \[([^\]]+?), not in the order until answered\]/g)?.pop()?.match(/\[([^\]]+?),/)?.[1]
    if (pending && LAST_WORDS.test(sim.text) && REMOVE_WORDS.test(sim.text)) {
      return `Not removed: the last thing the guest asked for was ${pending}, which is still waiting on its buttons and is not in the order. Drop that question only, keep the order as it is, and tell them.`
    }
    // "Remove everything except the fries": what's named is what stays; the which-line check already kept it.
    if (line && EXCEPT_WORDS.test(sim.text) && bulkScope(line, sim) === 'covered') return null
    if (line?.mode === 'meal' && id && !sim.named.has(id) && MEAL_PART_WORDS.test(sim.text)) {
      return `Not removed: the guest talked about the meal's side or drink, not the whole ${PRODUCT_MAP[id]?.name ?? id} meal. A meal always comes with a side and a drink: say so, offer to swap the side or drink (name the choices) or to make the burger ala carte, and ask. Change nothing yet.`
    }
    // "Tak jadi, tukar McChicken": a swap takes the old item off even though only the new one is named.
    if (SWAP_WORDS.test(sim.text) && !REMOVE_WORDS.test(sim.text)) return null
    if (!id || !sim.named.size || sim.named.has(id)) return null
    const asked = [...sim.named].map((n) => PRODUCT_MAP[n]?.name ?? n).join(', ')
    const inOrder = [...sim.named].filter((n) => sim.lines.some((l) => l.productId === n))
    return inOrder.length
      ? `Not removed: the guest named ${asked}; this line is ${PRODUCT_MAP[id]?.name ?? id}. Use the lineId of the item they named.`
      : `Not removed: the guest named ${asked}, which is not in the order. Leave the order as it is and tell them it isn't in their order.`
  }
  // "Did you remember no vegetables?", "is that right?": a question changes nothing in the order.
  const onlyAsking = ASKING.test(sim.text) && !ORDERING.test(sim.text) && !CHANGING.test(sim.text)
  if (HOLD_CHANGES.test(sim.text) && (name === 'update_order_item' || name === 'remove_from_order' || name === 'clear_order')) {
    return { result: "Not changed: the guest asked you not to change anything yet. Only suggest, in words.", args: null }
  }
  if (name === 'undo_last_change' && ASKING.test(sim.text) && !TAKE_BACK.test(sim.text)) {
    return { result: 'Not undone: the guest only asked a question. Answer it in words from CURRENT ORDER and the chat; change nothing.', args: null }
  }
  if (onlyAsking && (name === 'update_order_item' || name === 'remove_from_order' || name === 'clear_order' || name === 'undo_last_change')) {
    return { result: 'Not changed: the guest only asked a question. Answer it in words from CURRENT ORDER; change the order only when they ask for a change.', args: null }
  }
  switch (name) {
    case 'add_to_order': {
      const id = args.productId
      if (typeof id !== 'string' || !PRODUCT_MAP[id]) return { result: `Error: unknown productId ${JSON.stringify(id)}. Use an id from the menu.`, args: null }
      // Never assume: meal/ala carte or a size counts only if the guest's own words (saidWords) back it up.
      // A drink or side swap means the meal. Anything still missing → ask instead of adding.
      if (!args._checked) args = keepSetOnSwap(verifiedChoices(args, sim), sim)
      delete args._checked
      const again = secondCopy(id, sim)
      if (again) return upgradeInstead(args, sim) ?? { result: again, args: null }
      const badQty = qtyProblem(args, sim)
      if (badQty) return { result: badQty, args: null }
      if (itemGap({ ...(args as unknown as AddItemArgs), mode: args.mode === 'meal' || args.mode === 'alacarte' ? args.mode : undefined })) {
        return { ...checkTool('ask_item', args, sim), name: 'ask_item' }
      }
      const lineId = typeof args.lineId === 'string' && args.lineId ? args.lineId : `l_ai${Date.now().toString(36)}${lineSeq++}`
      const next = { ...args, lineId }
      try {
        const line = buildLine({
          lineId,
          productId: id,
          quantity: Number(args.quantity) || 1,
          mode: args.mode === 'meal' ? 'meal' : args.mode === 'alacarte' ? 'alacarte' : undefined,
          size: args.size === 'L' || args.size === 'M' ? args.size : undefined,
          drinkId: args.drinkId as string | undefined,
          sideId: args.sideId as string | undefined,
          flavour: args.flavour as string | undefined,
          modifiers: Array.isArray(args.modifiers) ? (args.modifiers as string[]) : [],
        })
        const refused = stockRefusal(line, sim)
        if (refused) return { result: refused, args: null }
        // "Pilihkan, tapi jangan order dulu": suggest only.
        if (HOLD_ADDS.test(sim.text)) {
          return { result: `Not added: the guest asked you not to order yet. Show your picks with show_products and say why, in words; add only when they say so.`, args: null }
        }
        const extra = unnamedExtra(id, Number(args.quantity) || 1, sim)
        if (extra) return { result: extra, args: null }
        // "Make my fries large": the fries in their meal. Upsize that meal instead of adding fries.
        const host = MY_PART.test(sim.text) && !MORE_WORDS.test(sim.text) && sim.lines.find((l) => l.mode === 'meal' && (l.sideId === id || l.drinkId === id))
        if (host) {
          return { result: `Not added: the guest means the ${PRODUCT_MAP[id].name} inside their ${PRODUCT_MAP[host.productId]?.name ?? ''} meal (lineId ${host.id}). To make it large, update_order_item that meal with size "L" (a Large meal has a large side and drink); to swap it, set its sideId or drinkId.`, args: null }
        }
        // "Taknak fries" names only what they don't want: nothing else gets added either.
        if (sim.unwanted.size && [...sim.named].every((n) => sim.unwanted.has(n)) && !sim.named.has(id)) {
          return { result: `Not added: the guest only said what they don't want; they didn't ask for ${PRODUCT_MAP[id].name}. Offer the choices in words and wait.`, args: null }
        }
        // "Taknak fries", "I don't want the fries": never answered by adding fries.
        if (sim.unwanted.has(id)) {
          return { result: `Not added: the guest said they don't want ${PRODUCT_MAP[id].name}. If it is a meal's side or drink, say a meal always comes with a side and a drink, and offer to swap it (name the choices) or make the burger ala carte.`, args: null }
        }
        // "Is the sundae nice?", "how much is a Big Mac?", "tell me what I ordered": asking is not ordering.
        if (ASKING.test(sim.text) && !ORDERING.test(sim.text)) {
          return { result: `Not added: the guest only asked about ${PRODUCT_MAP[id].name}; nothing was ordered. Answer the question in words; add it only when they ask for it.`, args: null }
        }
        // "Keep the Big Mac and add McChicken": an item already in the order exactly like this stays; it isn't added twice.
        const twin = sim.lines.find((l) => sim.startIds.has(l.id) && sameLine(l, line))
        const counted = guestItems(sim.text).some((m) => m.productId === id && m.qtyExplicit)
        if (twin && !MORE_WORDS.test(sim.text) && !counted) {
          return { result: `Not added: ${twin.qty}× ${lineTitle(twin)} is already in the order exactly like this (lineId ${twin.id}). Keeping it needs no call. Add another only if the guest clearly asks for one more.`, args: null }
        }
        // "Share fries instead of two", "replace the fries": the guest means the side or drink inside their meal, not one more.
        const meal = INSTEAD_WORDS.test(sim.text) && sim.lines.find((l) => l.mode === 'meal' && (l.sideId === id || l.drinkId === id))
        if (meal) {
          return { result: `Not added: the guest is talking about the ${PRODUCT_MAP[id].name} inside their ${PRODUCT_MAP[meal.productId]?.name ?? ''} meal (lineId ${meal.id}), not ordering another. To swap it, update_order_item that meal's sideId or drinkId; if they don't want it, say a meal always comes with a side and a drink and ask what they'd like.`, args: null }
        }
        sim.lines.push(line)
        return { result: `Added ${line.qty}× ${lineTitle(line)} as lineId ${lineId}. Add every other item the guest asked for before you reply; only say what was really added.`, args: next }
      } catch {
        return { result: 'Error: could not add that item. Check the ids.', args: null }
      }
    }
    case 'ask_item': {
      args = keepSetOnSwap(verifiedChoices(args, sim), sim)
      const id = args.productId
      if (typeof id !== 'string' || !PRODUCT_MAP[id]) return { result: `Error: unknown productId ${JSON.stringify(id)}. Use an id from the menu.`, args: null }
      const again = secondCopy(id, sim)
      if (again) return upgradeInstead(args, sim) ?? { result: again.replace('Not added', 'Not asked'), args: null }
      const badQty = qtyProblem(args, sim)
      if (badQty) return { result: badQty.replace('Not added', 'Not asked'), args: null }
      const extra = unnamedExtra(id, Number(args.quantity) || 1, sim)
      if (extra) return { result: extra.replace('Not added', 'Not asked'), args: null }
      if (!isOrderable(PRODUCT_MAP[id])) return { result: `Not asked: ${PRODUCT_MAP[id].name} is SOLD OUT or unavailable right now. Tell the guest and suggest a similar available item.`, args: null }
      const q = itemQuestion(args as unknown as AddItemArgs, 'en')
      if (!q) return { ...checkTool('add_to_order', { ...args, _checked: true }, sim), name: 'ask_item', added: true }
      sim.asked++
      if (!sim.named.size && !ORDERING.test(sim.text)) sim.swapAsks += Number(args.quantity) || 1
      return { result: `Buttons shown for ${q.title}: ${q.options.map((o) => o.label).join(' / ')}. Not added yet; the guest taps or types the answer. Don't list the options in text. Handle every other item the guest asked for in this turn too (add_to_order or ask_item).`, args }
    }
    case 'update_order_item': {
      const i = find(args.lineId)
      if (i < 0) return { result: goneNow(args.lineId, sim) ?? `Error: no line with lineId ${JSON.stringify(args.lineId)} in the current order.`, args: null }
      const note = isObj(args.patch) && typeof args.patch.note === 'string' ? args.patch.note.toLowerCase() : ''
      const named = note && Object.values(PRODUCT_MAP).find((p) => p.id !== sim.lines[i].productId && note.includes(p.name.toLowerCase()))
      if (named) return { result: `Not changed: a note can't turn this item into ${named.name}. To swap, set its quantity to 0 and add or ask_item the new item.`, args: null }
      // "modifiers": [...] is read as the item's new list, so it reaches the guest's order as adds and removals.
      if (isObj(args.patch) && Array.isArray(args.patch.modifiers)) {
        const want = (args.patch.modifiers as unknown[]).map(String)
        const cur = sim.lines[i].modifiers
        const { modifiers: _, ...rest } = args.patch
        const add = [...(Array.isArray(rest.addModifiers) ? (rest.addModifiers as string[]) : []), ...want.filter((m) => !cur.includes(m))]
        const remove = [...(Array.isArray(rest.removeModifiers) ? (rest.removeModifiers as string[]) : []), ...cur.filter((m) => !want.includes(m))]
        args = { ...args, patch: { ...rest, ...(add.length ? { addModifiers: add } : {}), ...(remove.length ? { removeModifiers: remove } : {}) } }
      }
      // removeModifiers ["no-lettuce"] on a burger that has lettuce: the model meant to leave the lettuce out.
      if (isObj(args.patch) && Array.isArray(args.patch.removeModifiers)) {
        const cur = sim.lines[i].modifiers
        const flipped = (args.patch.removeModifiers as unknown[]).map(String).filter((m) => /^(?:no|less)-/.test(m) && !cur.includes(m))
        if (flipped.length) {
          const rest = (args.patch.removeModifiers as unknown[]).map(String).filter((m) => !flipped.includes(m))
          const adds = [...(Array.isArray(args.patch.addModifiers) ? (args.patch.addModifiers as string[]) : []), ...flipped]
          const { removeModifiers: _r, ...patch } = args.patch
          args = { ...args, patch: { ...patch, addModifiers: adds, ...(rest.length ? { removeModifiers: rest } : {}) } }
        }
      }
      const product = PRODUCT_MAP[sim.lines[i].productId]
      const asked = isObj(args.patch) && Array.isArray(args.patch.addModifiers) ? (args.patch.addModifiers as string[]) : []
      const unknown = asked.filter((m) => !(product?.modifiers ?? []).includes(m))
      if (unknown.length) {
        return { result: `Not changed: ${unknown.join(', ')} is not an option for ${product?.name}. Its options: ${(product?.modifiers ?? []).join(', ') || 'none'}. Use one of these, or tell the guest it can't be done.`, args: null }
      }
      // "Remove the drink" must not become water: a new drink or side has to come from the guest (or your own offer).
      const patchNow = isObj(args.patch) ? args.patch : {}
      for (const [field, kind] of [['drinkId', 'drink'], ['sideId', 'side']] as const) {
        const want = typeof patchNow[field] === 'string' ? (patchNow[field] as string) : ''
        const meal = product?.meal
        if (!want || !meal || want === sim.lines[i][field] || want === (field === 'drinkId' ? meal.defaultDrink : meal.defaultSide)) continue
        if (sim.named.has(want) || mentionsProduct(`${sim.text}\n${sim.prevAssistant}`, want)) continue
        const choices = (field === 'drinkId' ? meal.drinkChoices : meal.sideChoices).map((id) => PRODUCT_MAP[id]?.name ?? id).join(', ')
        return { result: `Not changed: the guest didn't ask for ${PRODUCT_MAP[want]?.name ?? want}. A set always comes with a ${kind}; never pick one for them. Say so, name the ${kind}s they can choose (${choices}), or offer the burger ala carte, and ask.`, args: null }
      }
      // "One of them without the drink": a set always has its drink and side, so it only becomes the burger alone when the
      // guest says so. Otherwise ask; never guess. (Lines already in the order get the which-item check for this.)
      if (patchNow.mode === 'alacarte' && sim.lines[i].mode === 'meal' && !sim.startIds.has(sim.lines[i].id) && !ALONE_WORDS.test(sim.text) && !NO_SET_WORDS.test(sim.text)) {
        return { result: `Not changed: the guest didn't ask for the ${product?.name ?? 'item'} on its own. A set always comes with a side and a drink: say so in a few words and ask whether they want to keep the set or have the burger ala carte. Change nothing else for it.`, args: null }
      }
      try {
        const next = applyPatch(sim.lines[i], (isObj(args.patch) ? args.patch : {}) as Parameters<typeof applyPatch>[1])
        if (next.qty === sim.lines[i].qty && sameLine(next, sim.lines[i]) && next.qty > 0) {
          const l = sim.lines[i]
          return { result: `Nothing changed: that patch leaves ${lineTitle(l)} as it is (options now: ${l.modifiers.join(', ') || 'none'}). To leave something out, use addModifiers with one of: ${(product?.modifiers ?? []).join(', ') || 'none'}.`, args: null }
        }
        const units = Number(args.units) || 0
        if (next.qty === 0) {
          const wrong = wrongLine(i)
          if (wrong) return { result: wrong, args: null }
          // "Take one of the two off": only those units go, as in the guest's order tray.
          if (units && units < sim.lines[i].qty) sim.lines[i] = { ...sim.lines[i], qty: sim.lines[i].qty - units }
          else sim.lines.splice(i, 1)
        }
        else {
          const refused = stockRefusal(next, sim, i)
          if (refused) return { result: refused.replace('Not added', 'Not changed'), args: null }
          sim.lines[i] = next
        }
      } catch {
        /* the browser re-validates; keep the old line in the simulation */
      }
      return { result: 'Done.', args }
    }
    case 'remove_from_order': {
      const i = find(args.lineId)
      if (i < 0) return { result: goneNow(args.lineId, sim) ?? `Error: no line with lineId ${JSON.stringify(args.lineId)} in the current order.`, args: null }
      const qty = Number(args.quantity) || 0
      const wrong = wrongLine(i)
      if (wrong) return { result: wrong, args: null }
      if (qty && qty < sim.lines[i].qty) sim.lines[i] = { ...sim.lines[i], qty: sim.lines[i].qty - qty }
      else sim.lines.splice(i, 1)
      return { result: 'Done.', args }
    }
    case 'clear_order':
      sim.lines = []
      sim.deals = []
      return { result: 'Order cleared.', args }
    case 'ask_which': {
      const ids = (Array.isArray(args.lineIds) ? args.lineIds : []).map(String).filter((id, i, a) => a.indexOf(id) === i && sim.lines.some((l) => l.id === id))
      const question = typeof args.question === 'string' ? args.question.trim().slice(0, 240) : ''
      if (ids.length < 2) return { result: ids.length ? 'Only one line fits, so it is clear which one they mean: make the change to that line.' : 'Error: use lineIds from CURRENT ORDER.', args: null }
      if (!question) return { result: 'Error: write the short question in the question field.', args: null }
      sim.askedWhich = { question }
      const lines = ids.map((id) => sim.lines.find((l) => l.id === id)!).slice(0, 4)
      const plain = lines.map((l) => `${l.qty > 1 ? `${l.qty}× ` : ''}${lineTitle(l, sim.lang)}`)
      // Two lines with the same title get their details too ("Big Mac (No onion)" / "Big Mac (Extra cheese)").
      const labels = lines.map((l, i) => (plain.filter((x) => x === plain[i]).length > 1 ? `${plain[i]} (${lineDetails(l, sim.lang).join(', ') || '-'})` : plain[i]))
      return { result: 'Buttons shown, one per item. Nothing changes this turn; make the change after they answer.', args: { options: labels.map((label) => ({ label })) } }
    }
    case 'undo_last_change': {
      if (!sim.undo || !/order now:|: (?:accepted|applied)\b/.test(sim.prevAssistant)) {
        return { result: 'Nothing to undo: your last reply changed nothing in the order, or the guest changed it since. Change nothing; tell them the order stays as CURRENT ORDER shows.', args: null }
      }
      if (sim.changed) return { result: 'Not undone: call undo_last_change first, before any other change in this turn.', args: null }
      sim.lines = sim.undo.lines.map((l) => ({ ...l, modifiers: [...l.modifiers] }))
      sim.deals = [...sim.undo.deals]
      sim.undo = undefined
      return { result: `Done: the order is back to how it was before your last change: ${sim.lines.map((l) => `${lineWords(l)} lineId ${l.id}`).join('; ') || 'empty'}.`, args: {} }
    }
    case 'suggest_plan': {
      const items = (Array.isArray(args.items) ? args.items : []).filter(isObj).slice(0, 12)
      if (!items.length) return { result: 'Error: give the items of the plan.', args: null }
      const problems: string[] = []
      const lines: LineItem[] = []
      for (const it of items) {
        const p = PRODUCT_MAP[String(it.productId)]
        const qty = Number(it.quantity ?? 1)
        if (!p) problems.push(`unknown productId ${JSON.stringify(it.productId)}`)
        else if (!isOrderable(p)) problems.push(`${p.name} is sold out`)
        else if (!Number.isInteger(qty) || qty < 1 || qty > MAX_LINE_QTY) problems.push(`${it.quantity} is not a quantity for ${p.name}`)
        else
          lines.push(
            buildLine({
              productId: p.id,
              quantity: qty,
              mode: it.mode === 'meal' || it.mode === 'alacarte' ? it.mode : undefined,
              size: it.size === 'M' || it.size === 'L' ? it.size : undefined,
              drinkId: typeof it.drinkId === 'string' ? it.drinkId : undefined,
              sideId: typeof it.sideId === 'string' ? it.sideId : undefined,
              flavour: typeof it.flavour === 'string' ? it.flavour : undefined,
            }),
          )
      }
      for (const [id, need] of stockNeeds(lines)) {
        const left = stockLeft(PRODUCT_MAP[id])
        if (!isOrderable(PRODUCT_MAP[id])) problems.push(`${PRODUCT_MAP[id].name} is sold out`)
        else if (left !== null && need > left) problems.push(`only ${left} ${PRODUCT_MAP[id].name} left`)
      }
      if (problems.length) return { result: `Not shown: ${[...new Set(problems)].join('; ')}. Fix the plan and call suggest_plan again.`, args: null }
      const people = Math.round(Number(args.people) || 0)
      const counts = planCounts(lines)
      if (people > 0 && people <= 30) {
        if (counts.mains < people) {
          return { result: `Not shown: this plan has food for ${counts.mains} of the ${people} people. Give everyone a main (burger, chicken, a meal or a bundle that serves them) and call suggest_plan again.`, args: null }
        }
        if (args.drinks === true && counts.drinks < people) {
          return { result: `Not shown: the guest wants drinks, and this plan has ${counts.drinks} drink${counts.drinks === 1 ? '' : 's'} for ${people} people (a meal or a bundle's drinks count). Add ${people - counts.drinks} more (drinks, or make burgers meals) and call suggest_plan again.`, args: null }
        }
      }
      const total = linesTotal(lines)
      const budget = Number(args.budget) || 0
      if (budget > 0 && total > budget + 0.001) {
        return { result: `Not shown: this plan costs RM${total.toFixed(2)}, RM${(total - budget).toFixed(2)} over the RM${budget.toFixed(2)} budget. Choose cheaper items (ala carte, cheaper meals, fewer extras) and call suggest_plan again.`, args: null }
      }
      sim.planTotals.push(total)
      const priced = lines.map((l) => `${lineWords(l)}${PRODUCT_MAP[l.productId]?.bundle ? ` (contains ${PRODUCT_MAP[l.productId].bundle!.join(', ')})` : ''} RM${lineTotal(l).toFixed(2)}`)
      const title = lines.map((l) => `${l.qty}× ${lineTitle(l, sim.lang)}`).join(', ')
      return {
        result: `Plan card shown: ${priced.join('; ')}. Total RM${total.toFixed(2)}${budget > 0 ? ` (budget RM${budget.toFixed(2)}: RM${(budget - total).toFixed(2)} left)` : ''}. In your reply say what it covers and the total RM${total.toFixed(2)}. Nothing is added until the guest agrees.`,
        name: 'show_combos',
        args: { combos: [{ title, total, items: lines.map((l) => ({ productId: l.productId, quantity: l.qty, mode: l.mode, size: l.size, drinkId: l.drinkId, sideId: l.sideId, flavour: l.flavour })) }] },
      }
    }
    case 'offer_deal': {
      const dealId = typeof args.dealId === 'string' ? args.dealId : ''
      const fit = fitFor(dealId, sim.lines, sim.deals)
      if (!fit) {
        const ids = fittingDeals(sim.lines, sim.deals, sim.declined).slice(0, 3).map((f) => f.deal.id)
        return {
          result: ids.length
            ? `Not offered: ${dealId || 'that id'} doesn't fit. Deal ids that fit: ${ids.join(', ')}. Use one of these exactly.`
            : `Not offered: no deal fits the order or is cheaper. Keep the items as they are and don't mention deals.`,
          args: null,
        }
      }
      const declinedIt = sim.declined.includes(dealId) || sim.declined.some((k) => k.startsWith(`${dealId}@`))
      if (declinedIt && !ASKS_FOR_DEAL.test(sim.text)) return { result: 'Not offered: the guest already declined this deal.', args: null }
      if (sim.offered.has(dealId) || (sim.openOffers.includes(dealId) && !ASKS_FOR_DEAL.test(sim.text))) return { result: 'The deal card is already showing to the guest; no need to show it again.', args: null }
      sim.offered.add(dealId)
      return { result: `Deal card shown: ${fit.deal.name}, save RM${fit.saving.toFixed(2)}, with Yes / No. Nothing changes unless the guest says yes.`, args }
    }
    case 'accept_deal': {
      const dealId = typeof args.dealId === 'string' ? args.dealId : ''
      const askedBack = ASKS_FOR_DEAL.test(sim.text) && (sim.declined.includes(dealId) || sim.declined.some((k) => k.startsWith(`${dealId}@`)))
      if (!sim.openOffers.includes(dealId) && !sim.offered.has(dealId) && !askedBack) return { result: 'Not applied: no card for that deal is showing. Call offer_deal so the guest can choose on the card.', args: null }
      const fit = fitFor(dealId, sim.lines, sim.deals)
      if (!fit) return { result: "Not applied: that deal doesn't fit the order now.", args: null }
      sim.deals.push({ dealId, lineIds: fit.lineIds })
      return { result: `Deal applied: ${fit.deal.name}, save RM${fit.saving.toFixed(2)}.`, args }
    }
    case 'show_menu': {
      // The card lists the live menu itself, so the model can't leave dishes out or show hidden ones.
      const wanted = typeof args.category === 'string' ? args.category.trim().toLowerCase() : ''
      const category = CATEGORIES.find((c) => c.id === wanted || Object.values(c.label).some((l) => l.toLowerCase() === wanted))
      const onSale = PRODUCTS.filter((p) => isOrderable(p))
      const soldOut = PRODUCTS.filter((p) => !isOrderable(p)).map((p) => p.name)
      const counts = CATEGORIES.map((c) => `${c.label.en} ${PRODUCTS.filter((p) => p.category === c.id).length}`).filter((x) => !x.endsWith(' 0'))
      return {
        result: `Showing the full menu card: ${onSale.length} dishes on sale (${counts.join(', ')})${category ? `, opened at ${category.label.en}` : ''}.${soldOut.length ? ` Marked sold out: ${soldOut.join(', ')}.` : ''} Don't list the dishes in your text.`,
        args: category ? { category: category.id } : {},
      }
    }
    case 'show_products': {
      const asked = (Array.isArray(args.productIds) ? args.productIds : []).filter((p): p is string => typeof p === 'string' && !!PRODUCT_MAP[p])
      // Never recommend what can't be ordered: sold-out and hidden items are dropped.
      const ids = asked.filter((p) => isOrderable(PRODUCT_MAP[p]))
      const dropped = asked.filter((p) => !ids.includes(p)).map((p) => PRODUCT_MAP[p].name)
      if (!ids.length) return { result: dropped.length ? `Not shown: ${dropped.join(', ')} ${dropped.length > 1 ? 'are' : 'is'} sold out or unavailable. Suggest available items instead.` : 'Error: none of those productIds exist. Use ids from the menu.', args: null }
      if (dropped.length) return { result: `Showing ${ids.length} product cards: ${ids.map((p) => PRODUCT_MAP[p].name).join(', ')}. Not shown (sold out): ${dropped.join(', ')}; don't offer those.`, args: { ...args, productIds: ids } }
      return { result: `Showing ${ids.length} product cards with photos: ${ids.map((p) => PRODUCT_MAP[p].name).join(', ')}.`, args: { ...args, productIds: ids } }
    }
    case 'show_choices':
      return { result: "Buttons shown. Wait for the customer's answer.", args }
    case 'show_order_review':
      if (sim.asked) return { result: 'Not shown: an item question is open. Wait for that answer first.', args: null }
      // "30 cheeseburgers for my office": still ordering. The review comes when they say they're done.
      if (sim.lines.some((l) => !sim.startIds.has(l.id)) && !FINISHED.test(sim.text)) {
        return { result: 'Not shown: the guest is still ordering and did not say they are done. Say what you added and end with a short "Is that all?" in their language.', args: null }
      }
      if (!sim.lines.length) return { result: "Not shown: the current order is empty, so there is nothing to review. Ask what they'd like (paid orders are in PAID ORDERS).", args: null }
      return { result: 'Order review with Yes / No buttons is shown. Wait for the guest.', args }
    case 'submit_order':
      if (sim.asked) return { result: 'Not opened: an item question is open. Wait for that answer first.', args: null }
      {
        const short = [...stockNeeds(sim.lines)].filter(([id, n]) => !isOrderable(PRODUCT_MAP[id]) || (stockLeft(PRODUCT_MAP[id]) ?? Infinity) < n)
        if (short.length) return { result: `Not opened: ${short.map(([id]) => PRODUCT_MAP[id].name).join(', ')} ${short.length > 1 ? 'have' : 'has'} run out or ${short.length > 1 ? 'are' : 'is'} short. Tell the guest and help them change the order first.`, args: null }
      }
      if (!sim.lines.length) return { result: 'Not opened: nothing to pay. The current order is empty and earlier orders are already paid (see PAID ORDERS). Correct your reply.', args: null }
      return { result: 'Payment card is open (DuitNow QR, card, e-wallet). The kitchen gets the order once the guest pays.', args }
    case 'call_staff':
      return { result: 'A crew member has been notified.', args }
    case 'redirect_to_menu':
      if (sim.foodish) return { result: 'Not shown: this message is about the food or the order, so it is in scope. Answer it normally (allergens and halal: suggest the crew at the counter).', args: null }
      return { result: 'Menu buttons are shown. Reply with one short friendly sentence that you can only help with food and their order here. Do not answer the request.', args: {} }
    default:
      return { result: 'Done.', args }
  }
}

export async function handleAgent(body: unknown, env: AgentEnv, ip: string): Promise<AgentResult> {
  const key = env.OPENROUTER_API_KEY
  if (!key) return { status: 503, body: { error: 'not_configured', message: 'OPENROUTER_API_KEY is not set on the server.' } }

  const now = Date.now()
  if (rateLimited(ip, now)) return { status: 429, body: { error: 'rate_limited', message: 'Too many messages. Wait a few minutes.' } }

  const req = parseRequest(body)
  if (typeof req === 'string') return { status: 400, body: { error: 'bad_request', message: req } }

  const maxPerSession = Number(env.AGENT_MAX_MESSAGES_PER_SESSION) || 30
  const used = (sessionCounts.get(req.sessionId) ?? 0) + 1
  sessionCounts.set(req.sessionId, used)
  if (sessionCounts.size > 5000) sessionCounts.clear()
  if (used > maxPerSession) return { status: 429, body: { error: 'session_limit', message: 'Message limit for this visit reached. Please call the crew.' } }

  const model = env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash'
  const maxSteps = Math.min(6, Math.max(1, Math.round(Number(env.AGENT_MAX_STEPS) || 6)))
  const messages: unknown[] = [{ role: 'system', content: buildSystemPrompt(req.ctx) }, ...req.history, { role: 'user', content: req.text }]
  const provider = {
    sort: 'price',
    ...quantizationFilter(env.OPENROUTER_QUANTIZATIONS),
    max_price: {
      prompt: Number(env.OPENROUTER_MAX_PRICE_PROMPT) || 0.15,
      completion: Number(env.OPENROUTER_MAX_PRICE_COMPLETION) || 0.6,
    },
  }
  const startedAt = Date.now()
  const usage: TokenUsage = { input: 0, output: 0, cached: 0, reasoning: 0, cost: null, model, steps: 0, checks: { calls: 0, ms: 0, cost: 0 }, rewrites: { calls: 0, ms: 0, cost: 0 } }
  const addUsage = (u: OpenRouterResponse['usage'] = {}) => {
    usage.input += u.prompt_tokens ?? 0
    usage.output += u.completion_tokens ?? 0
    usage.cached = (usage.cached ?? 0) + (u.prompt_tokens_details?.cached_tokens ?? 0)
    usage.reasoning = (usage.reasoning ?? 0) + (u.completion_tokens_details?.reasoning_tokens ?? 0)
    if (typeof u.cost === 'number') usage.cost = (usage.cost ?? 0) + u.cost
  }
  /** One plain model call (no tools), for the which-item check and reply rewrites. Its time and cost are counted apart. */
  const plainCall = async (msgs: unknown[], maxTokens: number, extra: Record<string, unknown> = {}, kind: 'checks' | 'rewrites' = 'rewrites'): Promise<string | null> => {
    const t0 = Date.now()
    const cost0 = usage.cost ?? 0
    const meter = usage[kind]!
    meter.calls++
    try {
      const res = await fetchModel('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-OpenRouter-Title': 'Order by Chat' },
        body: JSON.stringify({ model, messages: msgs, temperature: 0, max_tokens: maxTokens, reasoning: { effort: env.OPENROUTER_REASONING || 'none' }, provider, ...extra }),
        signal: AbortSignal.timeout(20_000),
      })
      const data = (await res.json().catch(() => ({}))) as OpenRouterResponse
      addUsage(data.usage)
      if (!res.ok || data.error) return null
      return (data.choices?.[0]?.message?.content ?? '').trim()
    } catch (e) {
      console.warn('[agent] extra model call failed:', (e as Error).message)
      return null
    } finally {
      meter.ms += Date.now() - t0
      meter.cost += (usage.cost ?? 0) - cost0
    }
  }
  const sim: SimCart = {
    lang: detectLanguage(req.text, req.ctx.lang).lang,
    undo: (req.ctx as AgentContext & { undo?: SimCart['undo'] }).undo,
    changed: false,
    planTotals: [],
    verdicts: new Map(),
    overruledAsks: new Set(),
    judge: async () => ({ clear: false }),
    refusedQty: new Set<string>(),
    lines: req.ctx.cart.lines.map((l) => ({ ...l, modifiers: [...l.modifiers] })),
    deals: [...(req.ctx.cart.deals ?? [])],
    declined: req.ctx.cart.declinedDeals ?? [],
    offered: new Set(),
    openOffers: req.ctx.cart.openOffers ?? [],
    asked: 0,
    verified: new Map(),
    foodish: (() => {
      try {
        return asksAboutButtons(req) || DIET_WORDS.test(req.text) || SERVICE_WORDS.test(req.text) || soundsLikeFood(req.text, req.ctx)
      } catch {
        return false
      }
    })(),
    said: new Map(),
    text: req.text,
    named: (() => {
      try {
        return new Set([...parse(req.text).items.map((i) => i.productId), ...typoNamed(req.text)].filter((id) => !!PRODUCT_MAP[id]))
      } catch {
        return new Set<string>()
      }
    })(),
    splitModes: new Set(),
    turnModes: new Map(),
    startIds: new Set(req.ctx.cart.lines.map((l) => l.id)),
    startQty: new Map(req.ctx.cart.lines.map((l) => [l.id, l.qty])),
    startLines: new Map(req.ctx.cart.lines.map((l) => [l.id, l])),
    swapAsks: 0,
    prevAssistant: [...req.history].reverse().find((h) => h.role === 'assistant')?.content ?? '',
    allWords: [req.text, ...req.history.filter((h) => h.role === 'user').map((h) => h.content)].join('\n').toLowerCase(),
    ...(() => {
      try {
        const p = parse(req.text)
        const wanted = new Set(p.items.filter((i) => !i.removal).map((i) => i.productId))
        return { norm: p.norm, unwanted: new Set(p.items.filter((i) => i.removal && !wanted.has(i.productId)).map((i) => i.productId)) }
      } catch {
        return { norm: req.text.toLowerCase(), unwanted: new Set<string>() }
      }
    })(),
    guestWords: [req.text, ...req.history.filter((h) => h.role === 'user').slice(-3).map((h) => h.content)].join('\n').toLowerCase(),
  }
  // "Which one do you mean?" gets a second opinion: a short call that only reads the chat and the order lines.
  sim.judge = async (p) => {
    // Whose is whose may have been said many turns ago ("one for your girlfriend"), so it reads well back.
    const chat = req.history.slice(-60).map((h) => `${h.role === 'user' ? 'Guest' : 'Waiter'}: ${h.content.slice(0, h.role === 'user' ? 300 : 400)}`).join('\n')
    const order = sim.lines.filter((l) => sim.startIds.has(l.id)).map((l) => `${l.id}: ${lineWords(l)}`).join('\n')
    const content = `CHAT BEFORE (oldest first):\n${chat || '(none)'}\n\nORDER LINES:\n${order}\n\nGUEST'S LATEST MESSAGE: ${JSON.stringify(req.text)}\n\nTHE WAITER WANTS TO: ${p.action}\nPROPOSED LINE: ${p.lineId || p.target || '(whole order)'}\nLINES THIS CHANGE COULD FIT: ${p.candidates.map((c) => c.id).join(', ')}`
    const out = await plainCall([{ role: 'system', content: JUDGE_PROMPT }, { role: 'user', content }], 160, {}, 'checks')
    try {
      const v = JSON.parse(out?.match(/\{[\s\S]*\}/)?.[0] ?? 'null') as { clear?: unknown; lineId?: unknown; done?: unknown } | null
      if (v && typeof v.clear === 'boolean') return { clear: v.clear, lineId: typeof v.lineId === 'string' ? v.lineId : undefined, done: v.done === true }
    } catch {
      /* unreadable: treated as unclear below */
    }
    console.warn('[agent] which-item check unreadable; asking the guest instead')
    return { clear: false } // unsure: ask the guest rather than guess
  }
  // A plan card from the last reply: its options count as said when the guest takes it ("ok, add that").
  for (const m of sim.prevAssistant.matchAll(/suggested plan: (.*?) = RM[\d.]+, not added/g)) {
    for (const part of m[1].split('; ')) {
      const x = part.match(/^\d+× ([a-z0-9-]+) \(([^)]*)\)$/)
      if (!x) continue
      const kv = Object.fromEntries(x[2].split(' ').filter((t) => t.includes('=')).map((t) => t.split('=') as [string, string]))
      sim.verified.set(x[1], { ...sim.verified.get(x[1]), ...pick(kv, ['mode', 'size', 'flavour']) })
    }
  }
  const mentions = guestItems(req.text)
  for (const m of mentions) {
    if (m.inMeal) {
      if (m.inMeal === UNNAMED_MEAL) continue
      // "meal with large fries": the size is the meal's.
      const meal = sim.said.get(m.inMeal) ?? {}
      if (m.size && !meal.size) sim.said.set(m.inMeal, { ...meal, size: m.size })
      continue
    }
    sim.said.set(m.productId, { ...sim.said.get(m.productId), ...pick(m as unknown as Record<string, unknown>, ['mode', 'size', 'flavour']) })
  }
  const startIds = new Set(sim.lines.map((l) => l.id))
  let crossChecks = 0
  let gapsBefore = Infinity
  let totalChecked = false
  let hintGiven = ''
  let mutated = false
  let planShown = false
  /** Adds from earlier steps of this turn, by configuration: a repeat in a later step is a model retry. */
  const addedBefore = new Map<string, string>()
  /** Questions from earlier steps, by item: a later re-ask replaces the earlier one (keeps the more precise). */
  const askedBefore = new Map<string, number>()

  const toolCalls: { name: string; args: unknown }[] = []
  /** Lines taken off (or down) this turn, so a swap whose new item is refused can put them back. */
  const takenOff: { call: { name: string; args: unknown }; line: LineItem; pos: number }[] = []
  const texts: string[] = []
  let truncated = false

  for (let step = 0; step < maxSteps; step++) {
    const last = step === maxSteps - 1
    let res: Response
    try {
      res = await fetchModel('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'X-OpenRouter-Title': 'Order by Chat',
        },
        body: JSON.stringify({
          model,
          messages,
          tools: OPENAI_TOOLS,
          // The last allowed step must end with words for the guest.
          tool_choice: last ? 'none' : 'auto',
          // Low: the same message should get the same handling every time.
          temperature: 0.2,
          max_tokens: LIMITS.maxOutputTokens,
          // DeepSeek V4.1 Flash "thinks" at high effort by default; thinking is billed as output.
          reasoning: { effort: env.OPENROUTER_REASONING || 'none' },
          provider,
        }),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (e) {
      console.error('[agent] OpenRouter unreachable:', (e as Error).message)
      if (step === 0) return { status: 502, body: { error: 'upstream_unreachable', message: 'AI service did not respond.' } }
      break
    }

    const data = (await res.json().catch(() => ({}))) as OpenRouterResponse
    if (!res.ok || data.error) {
      const status = res.ok ? 502 : res.status
      console.error(`[agent] OpenRouter ${status}:`, data.error?.message ?? res.statusText)
      if (step > 0) break // keep what earlier steps already did
      const error = status === 402 ? 'out_of_credits' : status === 429 ? 'rate_limited' : 'upstream_error'
      return { status: status === 402 || status === 429 ? status : 502, body: { error, message: data.error?.message ?? 'AI service error.' } }
    }

    addUsage(data.usage)
    usage.model = data.model ?? model
    usage.provider = data.provider
    usage.steps = step + 1

    const choice = data.choices?.[0]
    if (choice?.finish_reason === 'length') truncated = true
    const text = (choice?.message?.content ?? '').trim()
    // Later steps see the earlier words and usually restate them: keep the latest reply only.
    if (text) texts.splice(0, texts.length, stripEmoji(dedupeParagraphs(text)))
    const raw = choice?.message?.tool_calls ?? []
    if (!raw.length) {
      // "How much now?": the total in the reply must be the order's real total, worked out by code.
      const real = sim.lines.length ? orderTotal(sim.lines, sim.deals).toFixed(2) : ''
      const amounts: string[] = text.match(/\d+\.\d{2}/g) ?? []
      // A plan card shown this turn: the reply's total is the card's. Otherwise "how much now?" is the order's total.
      const plans = sim.planTotals.map((t) => t.toFixed(2))
      const wrong = plans.length
        ? amounts.length && !amounts.some((a) => plans.includes(a)) ? `the plan card's total is RM${plans.join(' / RM')}` : ''
        : real && TOTAL_Q.test(req.text) && !amounts.includes(real) && (amounts.length || ASKING.test(req.text.trim()))
          ? `the order total is RM${real}` // a wrong total, or none at all when the guest asked for it
          : ''
      if (!totalChecked && !last && wrong) {
        totalChecked = true
        messages.push({ role: 'assistant', content: choice?.message?.content ?? '' })
        messages.push({ role: 'user', content: `(System check, not from the guest: ${wrong}. Your reply gave a different total or none. Write the reply again with that total, in the same language, changing nothing else.)` })
        continue
      }
      break
    }

    raw.forEach((t, i) => (t.id ||= `call_${step}_${i}`))
    // The same item both as a meal and ala carte in this step, or the guest's words split it: keep the model's per-line modes.
    const modes = sim.turnModes
    for (const t of raw) {
      if (t.function?.name !== 'add_to_order' && t.function?.name !== 'ask_item') continue
      try {
        const a = JSON.parse(t.function.arguments || '{}') as { productId?: string; mode?: unknown }
        if (a.productId) modes.set(a.productId, (modes.get(a.productId) ?? new Set()).add(a.mode))
      } catch {
        /* reported below */
      }
    }
    for (const [id, set] of modes) if (set.has('meal') && set.has('alacarte')) sim.splitModes.add(id)
    // A set taken off in this step (whatever order the calls come in): what's swapped in for it stays a set.
    for (const t of raw) {
      const nm = t.function?.name
      if (nm !== 'remove_from_order' && nm !== 'update_order_item') continue
      try {
        const a = JSON.parse(t.function?.arguments || '{}') as { lineId?: string; units?: unknown; patch?: { quantity?: unknown } }
        const l = sim.lines.find((x) => x.id === a.lineId && sim.startIds.has(x.id))
        const q = a.patch && a.patch.quantity != null ? Number(a.patch.quantity) : NaN
        if (l?.mode === 'meal' && (nm === 'remove_from_order' || q === 0 || (q < l.qty && Number(a.units) > 0))) sim.swapMeal = l
      } catch {
        /* reported below */
      }
    }
    if (ALONE_WORDS.test(req.text)) for (const m of mentions) if (m.mode === 'meal' && m.qty > 1) sim.splitModes.add(m.productId)
    // "Make one of them a set": that one is a meal and the rest ala carte, as the model sends them.
    if (ONE_OF_SET.test(req.text)) for (const id of modes.keys()) sim.splitModes.add(id)
    const addedNow = new Map<string, string>()
    /** Lines added in this step, by their exact configuration as the model sent it. */
    const stepLines = new Map<string, string>()
    let refused = false
    messages.push({ role: 'assistant', content: choice?.message?.content ?? null, tool_calls: raw })
    for (const t of raw) {
      let args: Record<string, unknown> = {}
      try {
        const parsed: unknown = JSON.parse(t.function?.arguments || '{}')
        if (isObj(parsed)) args = parsed
      } catch {
        messages.push({ role: 'tool', tool_call_id: t.id, content: 'Error: arguments were not valid JSON.' })
        continue
      }
      const name = t.function?.name ?? ''
      const sig = name === 'add_to_order' || name === 'ask_item' ? itemKey(args) : ''
      // A meal and an ala carte of the same item in a split order are two lines, not a retry.
      const retryKey = sig && sim.splitModes.has(String(args.productId)) ? `${sig}|${String(args.mode ?? '')}` : sig
      if (retryKey && addedBefore.has(retryKey)) {
        messages.push({ role: 'tool', tool_call_id: t.id, content: `Already added earlier in this turn as lineId ${addedBefore.get(retryKey)}. Not added again; use update_order_item to change it.` })
        continue
      }
      const stepSig = sig ? JSON.stringify([sig, args.mode ?? '', args.size ?? '', args.flavour ?? '']) : ''
      const same = stepSig ? stepLines.get(stepSig) : undefined
      const sameLine = same ? sim.lines.find((l) => l.id === same) : undefined
      if (sameLine) {
        // The same item twice in one step: one line. Two calls of 1 are the guest's 2; a repeated 2 is still 2.
        const said = mentions.filter((m) => m.productId === sameLine.productId && m.qtyExplicit && !m.inMeal).reduce((n, m) => n + m.qty, 0)
        const sum = sameLine.qty + (Number(args.quantity) || 1)
        sameLine.qty = said ? Math.min(sum, Math.max(said, sameLine.qty)) : sum
        const call = toolCalls.find((c) => (c.args as { lineId?: string })?.lineId === same)
        if (call) call.args = { ...(call.args as Record<string, unknown>), quantity: sameLine.qty }
        messages.push({ role: 'tool', tool_call_id: t.id, content: `Same item as lineId ${same}: now ${sameLine.qty}× in total.` })
        continue
      }
      const plansBefore = sim.planTotals.length
      const takePos = name === 'remove_from_order' || name === 'update_order_item' ? sim.lines.findIndex((l) => l.id === args.lineId && sim.startIds.has(l.id)) : -1
      const takeLine = takePos >= 0 ? { ...sim.lines[takePos] } : undefined
      const checked = await checkToolAsync(name, args, sim)
      const finalName = checked.name ?? name
      // A swap is all or nothing: when the item swapped in is refused because the order already has it (the swap was
      // made earlier), the line taken off for it this turn goes back as it was.
      if (!checked.args && /already in the order|already carried out/.test(checked.result) && takenOff.length) {
        const back = takenOff.pop()!
        const ci = toolCalls.indexOf(back.call)
        if (ci >= 0) toolCalls.splice(ci, 1)
        const li = sim.lines.findIndex((l) => l.id === back.line.id)
        if (li >= 0) sim.lines[li] = back.line
        else sim.lines.splice(Math.min(back.pos, sim.lines.length), 0, back.line)
        sim.changed = toolCalls.some((c) => CHANGES_ORDER.has(c.name) || (c.name === 'ask_item' && isObj(c.args) && c.args.lineId))
        checked.result += ` So the ${lineTitle(back.line)} you took off for this swap is put back too: the order already had this change. Tell the guest the order as it is now, and ask if they meant something else.`
      }
      if (checked.args && (CHANGES_ORDER.has(finalName) || checked.added)) sim.changed = true
      if (sim.planTotals.length > plansBefore) planShown = true
      if (sig && checked.args && (finalName === 'add_to_order' || checked.added)) {
        addedNow.set(sig, String(checked.args.lineId))
        addedNow.set(`${sig}|${String(checked.args.mode ?? '')}`, String(checked.args.lineId))
        stepLines.set(stepSig, String(checked.args.lineId))
      }
      if (checked.args && finalName === 'ask_item' && !checked.args.lineId) {
        const a = checked.args
        const key = JSON.stringify([a.productId, [...((a.modifiers as string[]) ?? [])].sort(), a.note ?? '', a.flavour ?? ''])
        const prev = askedBefore.get(key)
        if (prev !== undefined) {
          const i = toolCalls.findIndex((t) => t.name === 'ask_item' && (t as { key?: string }).key === key)
          if (i >= 0) {
            let merged = a
            if (prev === step) {
              // The same question twice in one step: one card. Two calls of 1 are the guest's 2; a repeated 2 is still 2.
              const before = Number((toolCalls[i].args as { quantity?: unknown }).quantity) || 1
              const sum = before + (Number(a.quantity) || 1)
              const said = mentions.filter((m) => m.productId === a.productId && m.qtyExplicit && !m.inMeal).reduce((n, m) => n + m.qty, 0)
              merged = { ...a, quantity: said ? Math.min(sum, Math.max(said, before)) : sum }
            }
            toolCalls[i] = { name: 'ask_item', args: merged, key } as (typeof toolCalls)[number]
          }
          messages.push({ role: 'tool', tool_call_id: t.id, content: 'Updated the question already shown for this item.' })
          continue
        }
        askedBefore.set(key, step)
        toolCalls.push({ name: 'ask_item', args: a, key } as (typeof toolCalls)[number])
      } else if (checked.args && SELF_EXPLAINING.has(finalName) && toolCalls.some((c) => c.name === finalName)) {
        // The summary card is already showing this turn: one is enough.
      } else if (checked.args) {
        const call = { name: finalName, args: checked.args }
        toolCalls.push(call)
        const now = takeLine && sim.lines.find((l) => l.id === takeLine.id)
        if (takeLine && (!now || now.qty < takeLine.qty)) takenOff.push({ call, line: takeLine, pos: takePos })
      }
      else if (checked.result.startsWith('Not ')) refused = true
      messages.push({ role: 'tool', tool_call_id: t.id, content: checked.result })
    }
    for (const [k, v] of addedNow) addedBefore.set(k, v)
    if (raw.some((t) => MUTATING.has(t.function?.name ?? ''))) mutated = true
    // After the order changed, tell the model which deals now fit (code-checked), once per new set.
    let newHint = ''
    if (raw.some((t) => MUTATING.has(t.function?.name ?? ''))) {
      const hint = dealHints(sim.lines, sim.deals, [...sim.declined, ...sim.offered])
      if (hint !== hintGiven && hint.includes('save RM') && hint.includes('DEALS THAT FIT (')) {
        hintGiven = hint
        newHint = hint
        const lastTool = messages[messages.length - 1] as { content: string }
        const best = hint.match(/DEALS THAT FIT \(prices checked\): ([^\s=]+)/)?.[1]
        lastTool.content += `\n${hint}\nNext: call offer_deal {"dealId":"${best}"} so the guest can choose on the card. Don't apply it yourself.`
      }
    }
    // Check this turn's adds against what the parser read in the guest's words ("two meals and a large coke"):
    // a missing item or a wrong count goes back to the model once, before it answers.
    // A model that fixes one item per step keeps getting checked while the gaps keep shrinking.
    if (!last && raw.some((t) => t.function?.name === 'add_to_order' || t.function?.name === 'ask_item')) {
      const gaps = orderGaps(mentions, sim, startIds, toolCalls)
      if (gaps.length && (crossChecks < 2 || gaps.length < gapsBefore)) {
        crossChecks++
        gapsBefore = gaps.length
        const lastTool = messages[messages.length - 1] as { content: string }
        lastTool.content += `\nCHECK AGAINST THE GUEST'S WORDS: ${gaps.join(' ')} Fix the order now: one add_to_order or ask_item for EVERY missing item, all in this one step (several tool calls at once), or update_order_item with the lineIds above. Then reply with only what is really in the order.`
        continue
      }
    }
    // Done when the model already wrote its reply (DeepSeek usually does), or when it
    // ended on a card that speaks for itself: no extra call just to get words.
    // A fresh deal hint, or a refused tool, gets one more step so the model can act on it / fix its words.
    // A plan card was priced: the reply has to be written knowing its total.
    if ((newHint || refused || planShown) && !last) {
      planShown = false
      continue
    }
    // The summary card can stand alone, but not when items changed this turn: the guest needs to hear what was added.
    // A question ("how much now?", "did you remember…?") needs words too, not the card alone.
    if (text || (!mutated && !WANTS_WORDS.test(req.text) && raw.every((t) => SELF_EXPLAINING.has(t.function?.name ?? '')))) break
  }

  // Safety net: the order changed, a checked deal fits and the model forgot to offer it.
  // Still only a card: nothing changes unless the guest says yes.
  if (hintGiven && !toolCalls.some((t) => t.name === 'offer_deal')) {
    const best = fittingDeals(sim.lines, sim.deals, [...sim.declined, ...sim.openOffers])[0]
    if (best) toolCalls.push({ name: 'offer_deal', args: { dealId: best.deal.id } })
  }

  // "👍", "ok", "boleh" right after the order review is the yes: the payment card opens, not the review again.
  if (AFFIRM.test(req.text.trim()) && sim.prevAssistant.includes('showed order review') && !toolCalls.some((t) => t.name === 'submit_order' || MUTATING.has(t.name))) {
    const pay = checkTool('submit_order', {}, sim)
    if (pay.args) {
      toolCalls.splice(0, toolCalls.length, ...toolCalls.filter((t) => t.name !== 'show_order_review'), { name: 'submit_order', args: pay.args })
      // Words written for the review ("Shall I send it?") no longer fit: the payment card speaks for itself.
      if (toolCalls.length === 1) texts.splice(0, texts.length)
    }
  }

  // Asking which item they mean: nothing changes this turn, and the reply is that question.
  if (sim.askedWhich) {
    const keep = toolCalls.filter((t) => !MUTATING.has(t.name) && !['accept_deal', 'offer_deal', 'submit_order', 'show_order_review'].includes(t.name))
    toolCalls.splice(0, toolCalls.length, ...keep)
    texts.splice(0, texts.length, sim.askedWhich.question)
    sim.changed = false
  }
  // Never "I've changed it" when nothing in the order changed: the reply is written again once.
  const orderMoved = sim.changed || toolCalls.some((t) => ['submit_order', 'cancel_submitted_order', 'edit_submitted_order'].includes(t.name))
  // Only statements that say something changed count: not questions ("Which set should have onions added back?")
  // and not negated ones ("I haven’t removed anything", "the Sundae wasn’t added", "belum ditambah").
  const claims = texts
    .join(' ')
    .replace(/[’‘]/g, "'")
    .split(/(?<=[.!?。！？;；])\s*/)
    .filter((x) => x.trim() && !/[?？]\s*$/.test(x) && CLAIMS_CHANGE.test(x) && !SAYS_UNCHANGED.test(x) && !NEGATED.test(x))
  if (!orderMoved && claims.length) {
    const before = texts.join(' ')
    const order = sim.lines.length ? `${sim.lines.map((l) => `${lineWords(l)} RM${lineTotal(l).toFixed(2)}`).join('; ')}; total RM${orderTotal(sim.lines, sim.deals).toFixed(2)}` : 'empty'
    const fixed = await plainCall(
      [
        ...messages,
        { role: 'assistant', content: before },
        { role: 'user', content: `(System check, not from the guest: nothing in the order changed this turn. The order is still: ${order}. Your reply says something was added, removed or changed now. Write the reply again in the same language without claiming a change in this turn (if the guest asked about an earlier change, describe it as earlier); keep any question you asked. Reply with the new text only.)` },
      ],
      LIMITS.maxOutputTokens,
      { tools: OPENAI_TOOLS, tool_choice: 'none' },
    )
    if (fixed) texts.splice(0, texts.length, stripEmoji(dedupeParagraphs(fixed)))
    console.warn('[agent] reply claimed a change that did not happen; rewritten:', JSON.stringify(before.slice(0, 120)))
  }

  // Off-topic guard. The model flags off-topic messages with redirect_to_menu; code keeps that reply short and on
  // food. A reply carrying code or pieces of the prompt is replaced, whatever the model flagged.
  const guestLang = detectLanguage(req.text, req.ctx.lang).lang
  let text = texts.join(' ')
  let calls = toolCalls
  const changed = calls.some((t) => MUTATING.has(t.name) || t.name === 'submit_order')
  if (offScript(text, key)) {
    console.warn('[agent] off-script reply replaced')
    text = changed ? '' : say(guestLang, 'offTopic')
    if (!changed) calls = [{ name: 'redirect_to_menu', args: {} }]
  } else if (calls.some((t) => t.name === 'redirect_to_menu')) {
    // Food and something else in one message: the food part wins and the order tools stay.
    if (changed) calls = calls.filter((t) => t.name !== 'redirect_to_menu')
    else {
      calls = calls.filter((t) => REDIRECT_KEEPS.has(t.name))
      text = shortLine(text) ?? say(guestLang, 'offTopic')
    }
  }

  // Nothing usable (unreadable answer, or the model said nothing): let the guest app
  // show its "try again" message instead of an empty bubble.
  if (!text.trim() && !calls.length) {
    console.error('[agent] empty or unreadable reply from the model')
    return { status: 502, body: { error: 'empty_reply', message: 'The AI waiter did not answer. Please try again.' } }
  }
  usage.ms = Date.now() - startedAt
  return { status: 200, body: { text, toolCalls: calls, usage, truncated } }
}
