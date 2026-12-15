// Server side of the AI waiter (POST /api/agent). The OpenRouter key, model,
// system prompt and tool list live only here: the browser sends the guest's words
// and order state, never a prompt, so the endpoint can't be used as a free
// general-purpose chatbot. The menu, prices and stock come from the database
// (loaded into the shared catalogue before each call), and every tool call the
// model makes is checked against them before it reaches the guest's screen.
import { CATEGORIES, PRODUCTS, PRODUCT_MAP } from '@/data/menu'
import { LANGS, type Lang, type LineItem } from '@/data/types'
import { lineTitle, linesTotal, normaliseLine } from '@/lib/pricing'
import { applyPatch, buildLine } from '@/lib/lines'
import { itemGap, itemQuestion } from '@/lib/itemQuestion'
import { DEAL_MAP, dealHints, fitFor, fittingDeals } from '@/lib/deals'
import { isOrderable, stockLeft, stockNeeds } from '@/lib/stock'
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

  const ctx = {
    lang,
    table: str(c.table, 8) ?? '?',
    sessionId,
    cart: { lines, editingOrderId: str(cartObj.editingOrderId, 40), total: linesTotal(lines), deals, declinedDeals, openOffers },
    orders,
    awaitingPayment: c.awaitingPayment === true,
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
function verifiedChoices(args: Record<string, unknown>, sim: SimCart): Record<string, unknown> {
  const out = { ...args }
  const id = String(args.productId)
  const quote = typeof args.saidWords === 'string' ? args.saidWords.trim().toLowerCase() : ''
  const said = sim.said.get(id)
  if (said) {
    // The parser read this item in the guest's latest message: its meal / size / flavour reading is what they said
    // ("dua set" = meal; "a large coke" next to the meals doesn't make the meals large). Anything it didn't read is asked.
    for (const k of ['mode', 'size', 'flavour'] as const) {
      if (said[k] !== undefined) out[k] = said[k]
      else delete out[k]
    }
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
  if (flav && [flav.id, ...Object.values(flav.label)].some((w) => w && sim.guestWords.includes(w.toLowerCase()))) out.flavour = flav.id
  if (p?.meal && (out.drinkId || out.sideId)) out.mode = 'meal'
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

const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))

/** Same item in the same configuration, ignoring quantity and the chosen options: a repeat in a later step is a retry. */
const itemKey = (a: Record<string, unknown>) =>
  JSON.stringify([a.productId, [...(Array.isArray(a.modifiers) ? (a.modifiers as string[]) : [])].sort(), a.note ?? ''])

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

/** Items the rule-based parser is sure the guest asked for in this message (not questions or removals). */
function guestItems(text: string): GuestItem[] {
  try {
    const p = parse(text)
    const items = p.items.filter((m) => !m.question && !m.removal && PRODUCT_MAP[m.productId])
    return items.map((m) => {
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
    else if (mentions.filter((x) => x.productId === id).every((x) => x.qtyExplicit) && have !== want) {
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

/** Code, or pieces of our own prompt, in a waiter's reply mean the model left the script. */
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
}

const MUTATING = new Set(['add_to_order', 'ask_item', 'update_order_item', 'remove_from_order', 'clear_order'])

/**
 * The app runs the tools in the browser after the reply arrives. Between model
 * steps we check each call against the menu and a simulated order, and tell the
 * model what will happen, so it can continue (add the next item, fix a bad id,
 * offer a checked deal, then reply).
 * Returns the tool result text, and the args to forward, or null to drop the call.
 */
function checkTool(name: string, args: Record<string, unknown>, sim: SimCart): { result: string; args: Record<string, unknown> | null; name?: string; added?: boolean } {
  const find = (id: unknown) => sim.lines.findIndex((l) => l.id === id)
  switch (name) {
    case 'add_to_order': {
      const id = args.productId
      if (typeof id !== 'string' || !PRODUCT_MAP[id]) return { result: `Error: unknown productId ${JSON.stringify(id)}. Use an id from the menu.`, args: null }
      // Never assume: meal/ala carte or a size counts only if the guest's own words (saidWords) back it up.
      // A drink or side swap means the meal. Anything still missing → ask instead of adding.
      if (!args._checked) args = verifiedChoices(args, sim)
      delete args._checked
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
        sim.lines.push(line)
        return { result: `Added ${line.qty}× ${lineTitle(line)} as lineId ${lineId}. Add every other item the guest asked for before you reply; only say what was really added.`, args: next }
      } catch {
        return { result: 'Error: could not add that item. Check the ids.', args: null }
      }
    }
    case 'ask_item': {
      args = verifiedChoices(args, sim)
      const id = args.productId
      if (typeof id !== 'string' || !PRODUCT_MAP[id]) return { result: `Error: unknown productId ${JSON.stringify(id)}. Use an id from the menu.`, args: null }
      if (!isOrderable(PRODUCT_MAP[id])) return { result: `Not asked: ${PRODUCT_MAP[id].name} is SOLD OUT or unavailable right now. Tell the guest and suggest a similar available item.`, args: null }
      const q = itemQuestion(args as unknown as AddItemArgs, 'en')
      if (!q) return { ...checkTool('add_to_order', { ...args, _checked: true }, sim), name: 'ask_item', added: true }
      sim.asked++
      return { result: `Buttons shown for ${q.title}: ${q.options.map((o) => o.label).join(' / ')}. Not added yet; the guest taps or types the answer. Don't list the options in text. Handle every other item the guest asked for in this turn too (add_to_order or ask_item).`, args }
    }
    case 'update_order_item': {
      const i = find(args.lineId)
      if (i < 0) return { result: `Error: no line with lineId ${JSON.stringify(args.lineId)} in the current order.`, args: null }
      const note = isObj(args.patch) && typeof args.patch.note === 'string' ? args.patch.note.toLowerCase() : ''
      const named = note && Object.values(PRODUCT_MAP).find((p) => p.id !== sim.lines[i].productId && note.includes(p.name.toLowerCase()))
      if (named) return { result: `Not changed: a note can't turn this item into ${named.name}. To swap, set its quantity to 0 and add or ask_item the new item.`, args: null }
      try {
        const next = applyPatch(sim.lines[i], (isObj(args.patch) ? args.patch : {}) as Parameters<typeof applyPatch>[1])
        if (next.qty === 0) sim.lines.splice(i, 1)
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
      if (i < 0) return { result: `Error: no line with lineId ${JSON.stringify(args.lineId)} in the current order.`, args: null }
      const qty = Number(args.quantity) || 0
      if (qty && qty < sim.lines[i].qty) sim.lines[i] = { ...sim.lines[i], qty: sim.lines[i].qty - qty }
      else sim.lines.splice(i, 1)
      return { result: 'Done.', args }
    }
    case 'clear_order':
      sim.lines = []
      sim.deals = []
      return { result: 'Order cleared.', args }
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
      if (sim.declined.includes(dealId) || sim.declined.some((k) => k.startsWith(`${dealId}@`))) return { result: 'Not offered: the guest already declined this deal.', args: null }
      if (sim.offered.has(dealId)) return { result: 'The deal card is already showing to the guest.', args: null }
      sim.offered.add(dealId)
      return { result: `Deal card shown: ${fit.deal.name}, save RM${fit.saving.toFixed(2)}, with Yes / No. Nothing changes unless the guest says yes.`, args }
    }
    case 'accept_deal': {
      const dealId = typeof args.dealId === 'string' ? args.dealId : ''
      if (!sim.openOffers.includes(dealId) && !sim.offered.has(dealId)) return { result: 'Not applied: no card for that deal is showing. Call offer_deal so the guest can choose on the card.', args: null }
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
  const maxSteps = Math.min(6, Math.max(1, Math.round(Number(env.AGENT_MAX_STEPS) || 4)))
  const messages: unknown[] = [{ role: 'system', content: buildSystemPrompt(req.ctx) }, ...req.history, { role: 'user', content: req.text }]
  const sim: SimCart = {
    lines: req.ctx.cart.lines.map((l) => ({ ...l, modifiers: [...l.modifiers] })),
    deals: [...(req.ctx.cart.deals ?? [])],
    declined: req.ctx.cart.declinedDeals ?? [],
    offered: new Set(),
    openOffers: req.ctx.cart.openOffers ?? [],
    asked: 0,
    verified: new Map(),
    foodish: (() => {
      try {
        return soundsLikeFood(req.text, req.ctx)
      } catch {
        return false
      }
    })(),
    said: new Map(),
    guestWords: [req.text, ...req.history.filter((h) => h.role === 'user').slice(-3).map((h) => h.content)].join('\n').toLowerCase(),
  }
  const mentions = guestItems(req.text)
  for (const m of mentions) {
    if (m.inMeal) {
      // "meal with large fries": the size is the meal's.
      const meal = sim.said.get(m.inMeal) ?? {}
      if (m.size && !meal.size) sim.said.set(m.inMeal, { ...meal, size: m.size })
      continue
    }
    sim.said.set(m.productId, { ...sim.said.get(m.productId), ...pick(m as unknown as Record<string, unknown>, ['mode', 'size', 'flavour']) })
  }
  const startIds = new Set(sim.lines.map((l) => l.id))
  let crossChecks = 0
  let hintGiven = ''
  let mutated = false
  /** Adds from earlier steps of this turn, by configuration: a repeat in a later step is a model retry. */
  const addedBefore = new Map<string, string>()
  /** Questions from earlier steps, by item: a later re-ask replaces the earlier one (keeps the more precise). */
  const askedBefore = new Map<string, number>()

  const toolCalls: { name: string; args: unknown }[] = []
  const texts: string[] = []
  const usage: TokenUsage = { input: 0, output: 0, cached: 0, reasoning: 0, cost: null, model, steps: 0 }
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
          temperature: 0.4,
          max_tokens: LIMITS.maxOutputTokens,
          // DeepSeek V4.1 Flash "thinks" at high effort by default; thinking is billed as output.
          reasoning: { effort: env.OPENROUTER_REASONING || 'none' },
          provider: {
            sort: 'price',
            ...quantizationFilter(env.OPENROUTER_QUANTIZATIONS),
            max_price: {
              prompt: Number(env.OPENROUTER_MAX_PRICE_PROMPT) || 0.15,
              completion: Number(env.OPENROUTER_MAX_PRICE_COMPLETION) || 0.6,
            },
          },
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

    const u = data.usage ?? {}
    usage.input += u.prompt_tokens ?? 0
    usage.output += u.completion_tokens ?? 0
    usage.cached = (usage.cached ?? 0) + (u.prompt_tokens_details?.cached_tokens ?? 0)
    usage.reasoning = (usage.reasoning ?? 0) + (u.completion_tokens_details?.reasoning_tokens ?? 0)
    if (typeof u.cost === 'number') usage.cost = (usage.cost ?? 0) + u.cost
    usage.model = data.model ?? model
    usage.provider = data.provider
    usage.steps = step + 1

    const choice = data.choices?.[0]
    if (choice?.finish_reason === 'length') truncated = true
    const text = (choice?.message?.content ?? '').trim()
    // Later steps see the earlier words and usually restate them: keep the latest reply only.
    if (text) texts.splice(0, texts.length, stripEmoji(dedupeParagraphs(text)))
    const raw = choice?.message?.tool_calls ?? []
    if (!raw.length) break

    raw.forEach((t, i) => (t.id ||= `call_${step}_${i}`))
    const addedNow = new Map<string, string>()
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
      if (sig && addedBefore.has(sig)) {
        messages.push({ role: 'tool', tool_call_id: t.id, content: `Already added earlier in this turn as lineId ${addedBefore.get(sig)}. Not added again; use update_order_item to change it.` })
        continue
      }
      const checked = checkTool(name, args, sim)
      const finalName = checked.name ?? name
      if (sig && checked.args && (finalName === 'add_to_order' || checked.added)) addedNow.set(sig, String(checked.args.lineId))
      if (checked.args && finalName === 'ask_item' && !checked.args.lineId) {
        const a = checked.args
        const key = JSON.stringify([a.productId, [...((a.modifiers as string[]) ?? [])].sort(), a.note ?? '', a.flavour ?? ''])
        const prev = askedBefore.get(key)
        if (prev !== undefined && prev < step) {
          const i = toolCalls.findIndex((t) => t.name === 'ask_item' && (t as { key?: string }).key === key)
          if (i >= 0) toolCalls[i] = { name: 'ask_item', args: a, key } as (typeof toolCalls)[number]
          messages.push({ role: 'tool', tool_call_id: t.id, content: 'Updated the question already shown for this item.' })
          continue
        }
        askedBefore.set(key, step)
        toolCalls.push({ name: 'ask_item', args: a, key } as (typeof toolCalls)[number])
      } else if (checked.args) toolCalls.push({ name: finalName, args: checked.args })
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
    if (crossChecks < 2 && !last && raw.some((t) => t.function?.name === 'add_to_order' || t.function?.name === 'ask_item')) {
      crossChecks++
      const gaps = orderGaps(mentions, sim, startIds, toolCalls)
      if (gaps.length) {
        const lastTool = messages[messages.length - 1] as { content: string }
        lastTool.content += `\nCHECK AGAINST THE GUEST'S WORDS: ${gaps.join(' ')} Fix the order now (add_to_order, ask_item, or update_order_item with the lineIds above), then reply with only what is really in the order.`
        continue
      }
    }
    // Done when the model already wrote its reply (DeepSeek usually does), or when it
    // ended on a card that speaks for itself: no extra call just to get words.
    // A fresh deal hint, or a refused tool, gets one more step so the model can act on it / fix its words.
    if ((newHint || refused) && !last) continue
    // The summary card can stand alone, but not when items changed this turn: the guest needs to hear what was added.
    if (text || (!mutated && raw.every((t) => SELF_EXPLAINING.has(t.function?.name ?? '')))) break
  }

  // Safety net: the order changed, a checked deal fits and the model forgot to offer it.
  // Still only a card: nothing changes unless the guest says yes.
  if (hintGiven && !toolCalls.some((t) => t.name === 'offer_deal')) {
    const best = fittingDeals(sim.lines, sim.deals, [...sim.declined, ...sim.openOffers])[0]
    if (best) toolCalls.push({ name: 'offer_deal', args: { dealId: best.deal.id } })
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
  return { status: 200, body: { text, toolCalls: calls, usage, truncated } }
}
