import { CATEGORIES, PRODUCTS, getProduct, productsIn } from '../../data/menu'
import type { CategoryId, Lang, LineItem, Product } from '../../data/types'
import { uid, sleep } from '../../lib/id'
import { lineTitle, linesCount, linesTotal, money, moneyShort } from '../../lib/pricing'
import type { Order } from '../../services/orderTypes'
import { MODIFIERS, PRODUCT_MAP } from '../../data/menu'
import type {
  AddItemArgs,
  AgentContext,
  AgentInput,
  AgentReply,
  ChoiceOption,
  ComboSuggestion,
  LinePatch,
  OrderingAgent,
  Suggestion,
  ToolCall,
} from '../types'
import { chips, joinList, label, menuChips, note, ordinalWord, say } from '../copy'
import { detectLanguage } from './language'
import { parse, type ItemMention, type Kind, type Parsed } from './parser'

/**
 * A deterministic, rule-based stand-in for Gemini. It understands quantities,
 * per-unit customisations, drink/side swaps, ordinal edits ("the second
 * burger"), budgets and recommendations in EN / BM / 中文 (and
 * Manglish), and answers with the same tool calls a real LLM would emit.
 */

const DRINK_CATS: CategoryId[] = ['drinks', 'mccafe']
const SIDE_IDS = new Set(['fries', 'corn-cup', 'hash-brown'])

let failNext = false
/** Demo switch: make the next reply fail so the error state can be shown. */
export function failNextAgentReply(on = true) {
  failNext = on
}

const opt = (o: Omit<ChoiceOption, 'id'>): ChoiceOption => ({ id: uid('c_'), ...o })

function activeOrder(ctx: AgentContext): Order | undefined {
  return ctx.orders.find((o) => o.status === 'new' || o.status === 'preparing' || o.status === 'ready')
}

/** Where edits should go: the cart, an order that can still be amended, or nowhere. */
function editTarget(ctx: AgentContext): { lines: LineItem[]; load: ToolCall[]; locked?: Order; amending?: Order } {
  if (ctx.cart.lines.length) return { lines: ctx.cart.lines, load: [] }
  const o = activeOrder(ctx)
  if (o?.status === 'new') return { lines: o.lines, load: [{ name: 'edit_submitted_order', args: { orderId: o.id } }], amending: o }
  if (o) return { lines: [], load: [], locked: o }
  return { lines: [], load: [] }
}

function reply(lang: Lang, text: string, toolCalls: ToolCall[] = [], suggestions?: Suggestion[]): AgentReply {
  return { lang, text, toolCalls, suggestions }
}

const GREET_PREFIX: Record<Lang, string> = { en: 'Hi! ', ms: 'Hai! ', zh: '您好！' }

function groupSummary(lang: Lang, args: AddItemArgs[]): string {
  // Collapse split lines of the same product back into one phrase.
  const groups = new Map<string, AddItemArgs[]>()
  for (const a of args) {
    const k = `${a.productId}|${a.mode}|${a.size}|${a.drinkId}|${a.sideId}|${a.flavour}`
    groups.set(k, [...(groups.get(k) ?? []), a])
  }
  const parts: string[] = []
  for (const g of groups.values()) {
    const first = g[0]
    const qty = g.reduce((s, a) => s + (a.quantity ?? 1), 0)
    const line: LineItem = { id: 'x', productId: first.productId, qty, mode: first.mode ?? 'alacarte', size: first.size, modifiers: [] }
    let s = `${qty}× ${lineTitle(line, lang)}`
    const p = getProduct(first.productId)
    if (first.size === 'L' && (p.sizes || first.mode === 'meal')) s += ` (${lang === 'en' ? 'Large' : lang === 'ms' ? 'Besar' : '大份'})`
    if (first.flavour && p.flavours) s += ` · ${p.flavours.find((f) => f.id === first.flavour)?.label[lang]}`
    if (first.mode === 'meal' && first.drinkId && first.drinkId !== p.meal?.defaultDrink) s += ` · ${PRODUCT_MAP[first.drinkId].name}`
    if (first.mode === 'meal' && first.sideId && first.sideId !== p.meal?.defaultSide) s += ` · ${PRODUCT_MAP[first.sideId].name}`
    const withMods = g.filter((a) => a.modifiers?.length)
    for (const a of withMods) {
      const labels = a.modifiers!.map((m) => MODIFIERS[m]?.label[lang]).filter(Boolean)
      s += withMods.length === g.length && g.length === 1 ? ` · ${labels.join(', ')}` : ` (${a.quantity ?? 1}× ${labels.join(', ')})`
    }
    parts.push(s)
  }
  return joinList(lang, parts)
}

function alternativeFor(p: Product): Product {
  const pool = PRODUCTS.filter((x) => x.category === p.category && !x.soldOut && x.id !== p.id)
  return pool.sort((a, b) => b.tags.filter((t) => p.tags.includes(t)).length - a.tags.filter((t) => p.tags.includes(t)).length)[0] ?? PRODUCTS[0]
}

function unitsOf(lines: LineItem[], kind?: Kind) {
  const ok = (l: LineItem) => {
    const p = getProduct(l.productId)
    if (!kind) return true
    if (kind === 'burger') return p.category === 'burgers' || (p.category === 'happy-meal' && /burger/i.test(p.name))
    if (kind === 'meal') return l.mode === 'meal'
    if (kind === 'drink') return DRINK_CATS.includes(p.category) || l.mode === 'meal'
    if (kind === 'chicken') return p.category === 'chicken' || p.tags.includes('chicken')
    return true
  }
  return lines.filter(ok).flatMap((l) => Array.from({ length: l.qty }, () => l))
}

function supports(l: LineItem, patch: LinePatch): boolean {
  const p = getProduct(l.productId)
  if (patch.mode && !(p.meal && !p.meal.only)) return false
  if (patch.size) {
    const sized = !!p.sizes || ((l.mode === 'meal' || patch.mode === 'meal') && !!p.meal?.largeUpcharge)
    if (!sized) return false
  }
  if (patch.drinkId && !p.meal?.drinkChoices.includes(patch.drinkId)) return false
  if (patch.sideId && !p.meal?.sideChoices.includes(patch.sideId)) return false
  if (patch.flavour && !p.flavours?.some((f) => f.id === patch.flavour)) return false
  if (patch.addModifiers?.length && !patch.addModifiers.some((m) => p.modifiers?.includes(m))) return false
  return true
}

export class MockAgent implements OrderingAgent {
  readonly name = 'mock'

  async respond(input: AgentInput, ctx: AgentContext): Promise<AgentReply> {
    // Feels like a model thinking, but snappy.
    await sleep(420 + Math.random() * 520)
    if (failNext) {
      failNext = false
      throw new Error('Simulated connection error')
    }
    const lang = detectLanguage(input.text, ctx.lang).lang
    const p = parse(input.text)
    const r = route(p, ctx, lang)
    // "Hi! What's spicy?" → answer the question, but greet back first.
    const isGreetReply = r.text === say(lang, 'greet')
    if (p.f.greet && r.text && !isGreetReply && !r.toolCalls.some((t) => t.name === 'select_option')) {
      r.text = GREET_PREFIX[lang] + r.text
    }
    return r
  }
}

/**
 * Free, offline check: does the rule-based waiter find anything about food or the order in this message?
 * Used to skip the paid model for a guest who keeps sending off-topic messages.
 */
export function soundsLikeFood(text: string, ctx: AgentContext): boolean {
  return !route(parse(text), ctx, detectLanguage(text, ctx.lang).lang).offTopic
}

// ───────────────────────── routing ─────────────────────────

function route(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  // Yes / no answering the latest question
  if (p.shortAnswer && ctx.pendingChoices?.length) {
    const o = p.shortAnswer === 'yes' ? ctx.pendingChoices.find((c) => !c.decline) : ctx.pendingChoices.find((c) => c.decline)
    if (o) return reply(lang, '', [{ name: 'select_option', args: { optionId: o.id } }])
  }

  const hasItems = p.items.length > 0
  if (p.f.staff && !hasItems) return callStaff(lang)
  if (p.f.status && !hasItems && !p.f.recommend) return status(ctx, lang)
  if ((p.f.cancel || p.f.clear) && !hasItems && !p.drinkSwap && !p.sideSwap && !p.ordinal) return cancelFlow(p, ctx, lang)

  if (hasItems || p.drinkSwap || p.sideSwap) {
    const isQuestion =
      hasItems &&
      (p.items.every((i) => i.question) || (p.f.question && !p.f.add && !p.f.remove && !p.f.modify && !p.f.checkout))
    if (isQuestion) return info(p.items, lang)
    if (p.items.some((i) => i.removal)) return removeItems(p, ctx, lang)
    if (!hasItems) return modify(p, ctx, lang)
    return addItems(p, ctx, lang)
  }

  const wantsEdit =
    p.ordinal != null || p.looseSize || p.looseMeal || p.looseAlacarte || p.looseMods.length > 0 || p.looseFlavour
  if (wantsEdit && (ctx.cart.lines.length || activeOrder(ctx))) return modify(p, ctx, lang)
  if (p.f.remove && p.kind && (ctx.cart.lines.length || activeOrder(ctx))) return removeByKind(p, ctx, lang)
  if (p.f.checkout && !p.f.greet) return checkout(ctx, lang)
  if (p.f.review) return review(ctx, lang)
  if (p.budget) return budget(p.budget, lang)
  if (p.qualifiers.has('kids')) return kids(lang)
  if (p.qualifiers.has('spicy')) return showcase(lang, 'spicy')
  if (p.qualifiers.has('mild')) return showcase(lang, 'mild')
  if (p.qualifiers.has('sharing')) return showcase(lang, 'sharing')
  if (p.qualifiers.has('breakfast') || p.categories.includes('breakfast')) return showcase(lang, 'breakfast')
  if (p.qualifiers.has('light')) return showcase(lang, 'light')
  if (p.qualifiers.has('value')) return showcase(lang, 'value')
  if (p.categories.length) return category(p.categories.includes('promos') ? 'promos' : p.categories[0], lang)
  if (p.f.menu && !p.f.recommend) return reply(lang, say(lang, 'fullMenu'), [{ name: 'show_menu', args: {} }])
  if (p.f.recommend || p.qualifiers.has('popular')) return showcase(lang, 'popular')
  if (p.f.greet) return reply(lang, say(lang, 'greet'), [], chips(lang, ['under20', 'popular', 'kids', 'drinks']))
  if (p.f.thanks) return reply(lang, say(lang, 'thanks'), [], chips(lang, ctx.cart.lines.length ? ['review', 'done'] : ['popular', 'dessert']))
  if (p.f.help) return reply(lang, say(lang, 'help'), [], chips(lang, ['under20', 'popular', 'kids']))
  if (p.shortAnswer === 'no') return reply(lang, say(lang, 'noProblem'))
  if (p.shortAnswer === 'yes') return reply(lang, say(lang, 'noProblem'), [], chips(lang, ['popular', 'review']))
  // Nothing about food understood: point back to the menu.
  return { ...reply(lang, say(lang, 'fallback'), [], menuChips(lang)), offTopic: true }
}

// ───────────────────────── handlers ─────────────────────────

function afterAddChips(lang: Lang, ctx: AgentContext, addedDrink: boolean) {
  const keys: Parameters<typeof chips>[1] = []
  if (!addedDrink) keys.push('drinks')
  keys.push('dessert', 'review', 'done')
  void ctx
  return chips(lang, keys)
}

function addItems(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  const calls: ToolCall[] = []
  const texts: string[] = []
  const active = activeOrder(ctx)
  const orderable = p.items.filter((i) => !getProduct(i.productId).soldOut)
  const soldOut = p.items.filter((i) => getProduct(i.productId).soldOut)

  if (orderable.length && !ctx.cart.lines.length && active) {
    if (active.status === 'new') {
      calls.push({ name: 'edit_submitted_order', args: { orderId: active.id } })
      texts.push(say(lang, 'addedToOrder', active.number))
    } else texts.push(say(lang, 'newOrderBecause', active.number))
  }

  const added: { args: AddItemArgs; item: ItemMention }[] = []
  for (const it of orderable) {
    const prod = getProduct(it.productId)
    let mode = it.mode
    let drinkId = it.drinkId
    let sideId = it.sideId
    if (p.drinkSwap && prod.meal?.drinkChoices.includes(p.drinkSwap) && !DRINK_CATS.includes(prod.category)) {
      drinkId = p.drinkSwap
      mode = mode ?? 'meal'
    }
    if (drinkId && prod.meal) mode = mode ?? 'meal'
    if (p.sideSwap && prod.meal?.sideChoices.includes(p.sideSwap) && !SIDE_IDS.has(prod.id)) {
      sideId = p.sideSwap
      mode = mode ?? 'meal'
    }
    if (!mode && prod.meal?.only) mode = 'meal'
    if (!mode && it.size === 'L' && prod.meal && !prod.sizes) mode = 'meal'
    if (!mode) mode = 'alacarte'
    const base: AddItemArgs = {
      productId: prod.id,
      mode,
      size: it.size,
      drinkId,
      sideId,
      flavour: it.flavour,
    }
    const splitQty = it.splits.reduce((s, x) => s + x.qty, 0)
    for (const sp of it.splits) {
      const a: AddItemArgs = { ...base, quantity: sp.qty, modifiers: [...it.modifiers, ...sp.modifiers], lineId: uid('l_') }
      calls.push({ name: 'add_to_order', args: a })
      added.push({ args: a, item: it })
    }
    const plain = it.qty - splitQty
    if (plain > 0) {
      const a: AddItemArgs = { ...base, quantity: plain, modifiers: it.modifiers, lineId: uid('l_') }
      calls.push({ name: 'add_to_order', args: a })
      added.push({ args: a, item: it })
    }
  }

  if (added.length) texts.push(say(lang, 'added', groupSummary(lang, added.map((a) => a.args))))

  let choices: ChoiceOption[] | undefined
  if (soldOut.length) {
    const sp = getProduct(soldOut[0].productId)
    const alt = alternativeFor(sp)
    texts.push(say(lang, 'soldOut', sp.name, alt.name))
    calls.push({ name: 'show_products', args: { productIds: [alt.id], layout: 'hero' } })
    choices = [
      opt({ label: label(lang, 'addInstead'), tone: 'primary', actions: [{ name: 'add_to_order', args: { productId: alt.id } }], reply: say(lang, 'added', `1× ${alt.name}`) }),
      opt({ label: label(lang, 'noThanks'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
    ]
  } else {
    // Upsell, the way a good waiter would — one question at a time.
    const mediumMeals = added.filter(({ args, item }) => {
      const prod = getProduct(args.productId)
      return args.mode === 'meal' && prod.meal?.largeUpcharge && !item.size
    })
    const alaBurgers = added.filter(({ args, item }) => {
      const prod = getProduct(args.productId)
      return args.mode === 'alacarte' && prod.meal && !prod.meal.only && item.mode !== 'alacarte' && ['burgers', 'chicken'].includes(prod.category)
    })
    if (mediumMeals.length) {
      const units = mediumMeals.reduce((s, m) => s + (m.args.quantity ?? 1), 0)
      texts.push(say(lang, 'mealDefaults', units))
      choices = [
        opt({
          label: `${label(lang, 'upsize')} (+${moneyShort(1.5 * units)})`,
          tone: 'primary',
          actions: mediumMeals.map((m) => ({ name: 'update_order_item', args: { lineId: m.args.lineId!, patch: { size: 'L' } } })),
          reply: say(lang, 'updated', say(lang, 'upsized')),
        }),
        opt({ label: label(lang, 'keepMedium'), tone: 'neutral', decline: true, reply: say(lang, 'keptMedium') }),
      ]
    } else if (alaBurgers.length === 1) {
      const prod = getProduct(alaBurgers[0].args.productId)
      const diff = moneyShort(prod.meal!.price - prod.price)
      const many = (alaBurgers[0].args.quantity ?? 1) > 1
      texts.push(say(lang, 'makeMeal', diff))
      choices = [
        opt({
          label: `${label(lang, 'makeMeal')} (+${diff}${many ? ' ×' + alaBurgers[0].args.quantity : ''})`,
          tone: 'primary',
          actions: [{ name: 'update_order_item', args: { lineId: alaBurgers[0].args.lineId!, patch: { mode: 'meal' } } }],
          reply: say(lang, 'madeMeal'),
        }),
        opt({ label: label(lang, 'noThanks'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
      ]
    }
  }
  if (choices) calls.push({ name: 'show_choices', args: { options: choices } })

  const addedDrink = added.some(({ args }) => args.mode === 'meal' || DRINK_CATS.includes(getProduct(args.productId).category))
  return reply(lang, texts.join(' '), calls, choices ? undefined : afterAddChips(lang, ctx, addedDrink))
}

function info(items: ItemMention[], lang: Lang): AgentReply {
  const ids = [...new Set(items.map((i) => i.productId))].slice(0, 3)
  const first = getProduct(ids[0])
  if (first.soldOut) {
    const alt = alternativeFor(first)
    return reply(lang, say(lang, 'soldOut', first.name, alt.name), [
      { name: 'show_products', args: { productIds: [alt.id], layout: 'hero' } },
      {
        name: 'show_choices',
        args: {
          options: [
            opt({ label: label(lang, 'addInstead'), tone: 'primary', actions: [{ name: 'add_to_order', args: { productId: alt.id } }], reply: say(lang, 'added', `1× ${alt.name}`) }),
            opt({ label: label(lang, 'noThanks'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
          ],
        },
      },
    ])
  }
  const it = items.find((i) => i.productId === first.id)!
  const preset: Partial<AddItemArgs> = { mode: it.mode, size: it.size, flavour: it.flavour }
  return reply(lang, say(lang, 'info', first.name), [
    { name: 'show_products', args: { productIds: ids, layout: ids.length === 1 ? 'hero' : 'carousel', preset } },
    {
      name: 'show_choices',
      args: {
        options: [
          opt({
            label: label(lang, 'addOne'),
            tone: 'primary',
            actions: [{ name: 'add_to_order', args: { productId: first.id, ...preset, mode: preset.mode ?? (first.meal?.only ? 'meal' : 'alacarte') } }],
            reply: say(lang, 'added', `1× ${first.name}`),
          }),
          opt({ label: label(lang, 'noThanks'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
        ],
      },
    },
  ])
}

function removeItems(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  const tgt = editTarget(ctx)
  if (tgt.locked) return tooLate(tgt.locked, lang)
  if (!tgt.lines.length) return reply(lang, say(lang, 'emptyOrder'), [], chips(lang, ['popular', 'under20']))

  const calls: ToolCall[] = [...tgt.load]
  const removedNames: string[] = []
  const missing: string[] = []
  for (const it of p.items.filter((i) => i.removal)) {
    const prod = getProduct(it.productId)
    const matches = tgt.lines.filter((l) => l.productId === it.productId)
    if (matches.length) {
      let remaining = it.qtyExplicit ? it.qty : Infinity
      for (const l of [...matches].reverse()) {
        if (remaining <= 0) break
        const q = Math.min(remaining, l.qty)
        calls.push({ name: 'remove_from_order', args: { lineId: l.id, quantity: q < l.qty ? q : undefined } })
        remaining -= q
      }
      removedNames.push(prod.name)
      continue
    }
    const inMeals = tgt.lines.filter((l) => {
      const lp = getProduct(l.productId)
      return l.mode === 'meal' && lp.meal && (l.sideId === prod.id || l.drinkId === prod.id)
    })
    if (inMeals.length && SIDE_IDS.has(prod.id)) {
      return reply(lang, say(lang, 'friesInMeal'), [
        ...calls,
        {
          name: 'show_choices',
          args: {
            options: [
              opt({
                label: label(lang, 'swapCorn'),
                tone: 'primary',
                actions: inMeals.map((l) => ({ name: 'update_order_item', args: { lineId: l.id, patch: { sideId: 'corn-cup' } } })),
                reply: say(lang, 'updated', say(lang, 'sideChanged', 'Corn Cup')),
              }),
              opt({
                label: label(lang, 'makeAlacarte'),
                tone: 'neutral',
                actions: inMeals.map((l) => ({ name: 'update_order_item', args: { lineId: l.id, patch: { mode: 'alacarte' } } })),
                reply: say(lang, 'updated', say(lang, 'changedGeneric', inMeals.length > 1 ? 'meals' : lineTitle(inMeals[0], lang))),
              }),
              opt({ label: label(lang, 'keepFries'), tone: 'neutral', decline: true, reply: say(lang, 'keptOrder') }),
            ],
          },
        },
      ])
    }
    if (inMeals.length) {
      const alts = ['iced-lemon-tea', 'iced-milo', 'water'].filter((d) => d !== prod.id)
      return reply(lang, say(lang, 'drinkInMeal'), [
        ...calls,
        {
          name: 'show_choices',
          args: {
            options: [
              ...alts.map((d) =>
                opt({
                  label: PRODUCT_MAP[d].name,
                  tone: 'neutral',
                  actions: inMeals.map((l) => ({ name: 'update_order_item' as const, args: { lineId: l.id, patch: { drinkId: d } } })),
                  reply: say(lang, 'updated', say(lang, 'drinkChanged', PRODUCT_MAP[d].name)),
                }),
              ),
              opt({ label: label(lang, 'neverMind'), tone: 'neutral', decline: true, reply: say(lang, 'keptOrder') }),
            ],
          },
        },
      ])
    }
    missing.push(prod.name)
  }

  if (!removedNames.length) {
    return reply(lang, say(lang, 'notInOrder', joinList(lang, missing)), [...tgt.load, { name: 'show_order_review', args: {} }])
  }
  const text = [tgt.amending ? say(lang, 'editIntro', tgt.amending.number) : '', say(lang, 'removed', joinList(lang, removedNames))]
    .filter(Boolean)
    .join(' ')
  return reply(lang, text, calls, chips(lang, ['review', 'done']))
}

function removeByKind(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  const tgt = editTarget(ctx)
  if (tgt.locked) return tooLate(tgt.locked, lang)
  const units = unitsOf(tgt.lines, p.kind)
  const idx = p.ordinal ? (p.ordinal === -1 ? units.length - 1 : p.ordinal - 1) : units.length - 1
  const line = units[idx]
  if (!line) return reply(lang, say(lang, 'cantApply'), [...tgt.load, { name: 'show_order_review', args: {} }])
  return reply(lang, say(lang, 'removed', lineTitle(line, lang)), [
    ...tgt.load,
    { name: 'remove_from_order', args: { lineId: line.id, quantity: line.qty > 1 ? 1 : undefined } },
  ])
}

function modify(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  const tgt = editTarget(ctx)
  if (tgt.locked) return tooLate(tgt.locked, lang)
  if (!tgt.lines.length) return reply(lang, say(lang, 'emptyOrder'), [], chips(lang, ['popular', 'under20']))

  const patch: LinePatch = {}
  if (p.looseMeal) patch.mode = 'meal'
  if (p.looseAlacarte) patch.mode = 'alacarte'
  if (p.looseSize) patch.size = p.looseSize
  if (p.looseFlavour) patch.flavour = p.looseFlavour
  if (p.looseMods.length) patch.addModifiers = p.looseMods
  if (p.drinkSwap) patch.drinkId = p.drinkSwap
  if (p.sideSwap) patch.sideId = p.sideSwap
  if (!Object.keys(patch).length) return reply(lang, say(lang, 'whichItem'), [...tgt.load, { name: 'show_order_review', args: {} }])

  const calls: ToolCall[] = [...tgt.load]
  const parts: string[] = []

  if (p.ordinal != null) {
    const units = unitsOf(tgt.lines, p.kind)
    const n = p.ordinal === -1 ? units.length : p.ordinal
    const line = units[n - 1]
    if (!line || !supports(line, patch)) return reply(lang, say(lang, 'cantApply'), [...calls, { name: 'show_order_review', args: {} }])
    calls.push({ name: 'update_order_item', args: { lineId: line.id, units: line.qty > 1 ? 1 : undefined, patch } })
    const name = getProduct(line.productId).name
    if (patch.size === 'L' && (patch.mode === 'meal' || line.mode === 'meal')) parts.push(say(lang, 'nowLargeMeal', name, ordinalWord(lang, n)))
    else parts.push(say(lang, 'changedGeneric', `${ordinalWord(lang, n)} ${name}`))
  } else {
    const applicable = tgt.lines.filter((l) => supports(l, patch))
    if (!applicable.length) return reply(lang, say(lang, 'cantApply'), [...calls, { name: 'show_order_review', args: {} }])
    // Swaps and "all/both" apply everywhere; otherwise the most recent matching line.
    const everywhere = p.all || !!p.drinkSwap || !!p.sideSwap
    const targets = everywhere ? applicable : [applicable[applicable.length - 1]]
    for (const l of targets) calls.push({ name: 'update_order_item', args: { lineId: l.id, patch } })
    if (patch.size === 'L') parts.push(say(lang, 'upsized'))
    if (patch.drinkId) parts.push(say(lang, 'drinkChanged', PRODUCT_MAP[patch.drinkId].name))
    if (patch.sideId) parts.push(say(lang, 'sideChanged', PRODUCT_MAP[patch.sideId].name))
    if (patch.addModifiers) parts.push(`${lineTitle(targets[targets.length - 1], lang)}: ${patch.addModifiers.map((m) => MODIFIERS[m]?.label[lang]).join(', ')}`)
    if (!parts.length) parts.push(say(lang, 'changedGeneric', targets.length > 1 ? lineTitle(targets[0], lang) + ' ×' + targets.length : lineTitle(targets[0], lang)))
  }

  const text = [tgt.amending ? say(lang, 'editIntro', tgt.amending.number) : '', say(lang, 'updated', parts.join(' · '))]
    .filter(Boolean)
    .join(' ')
  return reply(lang, text, calls, chips(lang, ['review', 'done']))
}

function tooLate(order: Order, lang: Lang): AgentReply {
  return reply(lang, say(lang, 'tooLateToEdit', order.number), [
    {
      name: 'show_choices',
      args: {
        options: [
          opt({ label: label(lang, 'callStaff'), tone: 'primary', actions: [{ name: 'call_staff', args: { reason: 'Change to order ' + order.number } }] }),
          opt({ label: label(lang, 'neverMind'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
        ],
      },
    },
  ])
}

function cancelFlow(p: Parsed, ctx: AgentContext, lang: Lang): AgentReply {
  const active = activeOrder(ctx)
  const draft = ctx.cart.lines.length > 0 && !ctx.cart.editingOrderId
  const clearOpt = opt({ label: label(lang, 'yesClear'), tone: 'danger', actions: [{ name: 'clear_order', args: {} }], reply: say(lang, 'cleared') })
  const keepOpt = opt({ label: label(lang, 'keepOrder'), tone: 'neutral', decline: true, reply: say(lang, 'keptOrder') })

  if (draft && active?.status === 'new' && p.f.cancel) {
    return reply(lang, say(lang, 'whichToCancel', active.number), [
      {
        name: 'show_choices',
        args: {
          options: [
            opt({ label: label(lang, 'clearDraft'), tone: 'neutral', actions: [{ name: 'clear_order', args: {} }], reply: say(lang, 'cleared') }),
            opt({ label: label(lang, 'cancelOrder', { num: active.number }), tone: 'danger', actions: [{ name: 'cancel_submitted_order', args: { orderId: active.id } }] }),
            opt({ label: label(lang, 'neverMind'), tone: 'neutral', decline: true, reply: say(lang, 'keptOrder') }),
          ],
        },
      },
    ])
  }
  if (draft) return reply(lang, say(lang, 'clearConfirm'), [{ name: 'show_choices', args: { options: [clearOpt, keepOpt] } }])

  const order = ctx.cart.editingOrderId ? ctx.orders.find((o) => o.id === ctx.cart.editingOrderId) : active
  if (order) {
    if (order.status === 'new') {
      return reply(lang, say(lang, 'cancelConfirm', order.number), [
        {
          name: 'show_choices',
          args: {
            options: [
              opt({ label: label(lang, 'yesCancel'), tone: 'danger', actions: [{ name: 'cancel_submitted_order', args: { orderId: order.id } }] }),
              opt({ label: label(lang, 'noKeep'), tone: 'neutral', decline: true, reply: say(lang, 'keptOrder') }),
            ],
          },
        },
      ])
    }
    const text = order.status === 'preparing' ? say(lang, 'cannotCancel', order.number) : say(lang, 'cannotCancelReady', order.number)
    return reply(lang, text, [
      { name: 'show_order_status', args: { orderId: order.id } },
      {
        name: 'show_choices',
        args: {
          options: [
            opt({ label: label(lang, 'callStaff'), tone: 'primary', actions: [{ name: 'call_staff', args: { reason: 'Wants to cancel order ' + order.number } }] }),
            opt({ label: label(lang, 'neverMind'), tone: 'neutral', decline: true, reply: say(lang, 'noProblem') }),
          ],
        },
      },
    ])
  }
  return reply(lang, say(lang, 'emptyOrder'), [], chips(lang, ['popular', 'under20']))
}

function checkout(ctx: AgentContext, lang: Lang): AgentReply {
  if (!ctx.cart.lines.length) return activeOrder(ctx) ? status(ctx, lang) : reply(lang, say(lang, 'emptyOrder'), [], chips(lang, ['popular', 'under20']))
  return reply(lang, say(lang, 'checkout', money(linesTotal(ctx.cart.lines))), [{ name: 'show_order_review', args: {} }])
}

function review(ctx: AgentContext, lang: Lang): AgentReply {
  if (!ctx.cart.lines.length) return activeOrder(ctx) ? status(ctx, lang) : reply(lang, say(lang, 'emptyOrder'), [], chips(lang, ['popular', 'under20']))
  return reply(lang, say(lang, 'review', linesCount(ctx.cart.lines), money(linesTotal(ctx.cart.lines))), [{ name: 'show_order_review', args: {} }])
}

function status(ctx: AgentContext, lang: Lang): AgentReply {
  const o = activeOrder(ctx) ?? ctx.orders[0]
  if (!o) return reply(lang, say(lang, 'noOrders'), [], chips(lang, ['popular', 'under20']))
  const text =
    o.status === 'new' ? say(lang, 'statusNew', o.number)
    : o.status === 'preparing' ? say(lang, 'statusPreparing', o.number)
    : o.status === 'ready' ? say(lang, 'statusReady', o.number)
    : o.status === 'completed' ? say(lang, 'statusServed')
    : say(lang, 'statusCancelled', o.number)
  return reply(lang, text, [{ name: 'show_order_status', args: { orderId: o.id } }], chips(lang, ['staff', 'more']))
}

function callStaff(lang: Lang): AgentReply {
  return reply(lang, say(lang, 'staffCalled'), [{ name: 'call_staff', args: {} }])
}

const mealPrice = (p: Product) => (p.meal && !p.meal.only ? p.meal.price : p.price)

function budget(n: number, lang: Lang): AgentReply {
  const mains = PRODUCTS.filter(
    (p) => !p.soldOut && (p.category === 'burgers' || p.category === 'chicken') && p.meal && mealPrice(p) <= n,
  ).sort((a, b) => Number(b.tags.includes('bestseller')) - Number(a.tags.includes('bestseller')) || mealPrice(b) - mealPrice(a))
  const promos = PRODUCTS.filter((p) => p.category === 'promos' && p.price <= n)
  const picks = [...mains.slice(0, 5), ...promos].map((p) => p.id)

  if (!mains.length) {
    const cheap = PRODUCTS.filter((p) => !p.soldOut && p.price <= n && p.category !== 'mccafe').sort((a, b) => b.price - a.price).slice(0, 6)
    return reply(lang, say(lang, 'budgetNone', n), [{ name: 'show_products', args: { productIds: cheap.map((p) => p.id), layout: 'carousel' } }])
  }

  const notes: Record<string, string> = {}
  for (const id of picks) {
    const p = getProduct(id)
    notes[id] = p.tags.includes('bestseller') ? note(lang, 'bestseller') : p.tags.includes('local') ? note(lang, 'local') : p.category === 'promos' ? note(lang, 'value') : note(lang, 'fullMeal')
  }

  const desserts = ['apple-pie', 'chocotop', 'sundae-cone'].map(getProduct)
  const combos: ComboSuggestion[] = []
  for (const m of mains.slice(0, 4)) {
    const room = n - mealPrice(m)
    const d = desserts.filter((x) => x.price <= room).sort((a, b) => b.price - a.price)[0]
    if (!d || combos.some((c) => c.items[1].productId === d.id)) continue
    combos.push({
      id: uid('combo_'),
      title: `${m.name} Meal + ${d.name}`,
      items: [{ productId: m.id, mode: 'meal' }, { productId: d.id }],
      total: Math.round((mealPrice(m) + d.price) * 100) / 100,
      tag: `≤ RM${n}`,
    })
    if (combos.length === 2) break
  }

  const calls: ToolCall[] = [{ name: 'show_products', args: { productIds: picks, layout: 'carousel', preset: { mode: 'meal' }, notes } }]
  if (combos.length) calls.push({ name: 'show_combos', args: { combos, title: say(lang, 'budgetCombos') } })
  return reply(lang, say(lang, 'budget', n), calls, chips(lang, ['spicy', 'kids', 'drinks']))
}

function kids(lang: Lang): AgentReply {
  const hm = productsIn('happy-meal').map((p) => p.id)
  const notes = Object.fromEntries(hm.map((id) => [id, note(lang, 'toy')]))
  return reply(
    lang,
    say(lang, 'kids'),
    [
      { name: 'show_products', args: { productIds: hm, layout: 'carousel', notes } },
      { name: 'show_products', args: { productIds: ['sundae-cone', 'chocotop', 'corn-cup', 'orange-juice'], layout: 'grid', title: say(lang, 'kidsExtra') } },
    ],
    chips(lang, ['drinks', 'review']),
  )
}

type Showcase = 'popular' | 'spicy' | 'mild' | 'light' | 'sharing' | 'value' | 'breakfast'

function showcase(lang: Lang, kind: Showcase): AgentReply {
  const sets: Record<Showcase, { ids: string[]; presets?: Record<string, Partial<AddItemArgs>>; noteKey?: Parameters<typeof note>[1] }> = {
    popular: {
      ids: ['spicy-chicken-mcdeluxe', 'big-mac', 'ayam-goreng', 'mcchicken', 'nuggets-6', 'promo-spicy-duo'],
      presets: { 'spicy-chicken-mcdeluxe': { mode: 'meal' }, 'big-mac': { mode: 'meal' }, 'ayam-goreng': { mode: 'meal' }, mcchicken: { mode: 'meal' }, 'nuggets-6': { mode: 'meal' } },
    },
    spicy: {
      ids: ['spicy-chicken-mcdeluxe', 'ayam-goreng', 'promo-spicy-duo', 'nasi-lemak'],
      presets: { 'spicy-chicken-mcdeluxe': { mode: 'meal' }, 'ayam-goreng': { mode: 'meal', flavour: 'spicy' } },
      noteKey: 'spicy',
    },
    mild: {
      ids: ['mcchicken', 'filet-o-fish', 'gcb', 'nuggets-6', 'ayam-goreng'],
      presets: { mcchicken: { mode: 'meal' }, 'filet-o-fish': { mode: 'meal' }, gcb: { mode: 'meal' }, 'ayam-goreng': { mode: 'meal', flavour: 'regular' } },
      noteKey: 'mild',
    },
    light: { ids: ['gcb', 'filet-o-fish', 'bubur-ayam', 'corn-cup', 'iced-lemon-tea'], noteKey: 'light' },
    sharing: { ids: ['promo-family-box', 'promo-spicy-duo', 'nuggets-9', 'fries'], presets: { fries: { size: 'L' } }, noteKey: 'share' },
    value: { ids: ['promo-rahmah', 'beefburger', 'cheeseburger', 'mcchicken', 'apple-pie', 'sundae-cone'], presets: { beefburger: { mode: 'meal' }, cheeseburger: { mode: 'meal' }, mcchicken: { mode: 'meal' } }, noteKey: 'value' },
    breakfast: { ids: ['nasi-lemak', 'bubur-ayam', 'sausage-mcmuffin-egg', 'big-breakfast', 'hotcakes', 'hash-brown'], presets: { 'nasi-lemak': { mode: 'meal' } } },
  }
  const s = sets[kind]
  const notes: Record<string, string> = {}
  for (const id of s.ids) {
    const p = getProduct(id)
    if (s.noteKey) notes[id] = kind === 'sharing' && id !== 'promo-family-box' ? note(lang, 'value') : note(lang, s.noteKey)
    else if (p.tags.includes('bestseller')) notes[id] = note(lang, 'bestseller')
    else if (p.tags.includes('local')) notes[id] = note(lang, 'local')
  }
  const textKey = kind === 'popular' ? 'popular' : kind
  return reply(
    lang,
    say(lang, textKey),
    [{ name: 'show_products', args: { productIds: s.ids, layout: 'carousel', presets: s.presets, notes } }],
    chips(lang, kind === 'popular' ? ['under20', 'spicy', 'kids'] : ['popular', 'drinks', 'review']),
  )
}

function category(cat: CategoryId, lang: Lang): AgentReply {
  if (cat === 'promos') {
    return reply(lang, say(lang, 'deals'), [{ name: 'show_products', args: { productIds: productsIn('promos').map((p) => p.id), layout: 'carousel' } }], chips(lang, ['popular', 'under20']))
  }
  const ids = productsIn(cat).map((p) => p.id)
  const catLabel = CATEGORIES.find((c) => c.id === cat)!.label[lang]
  if (cat === 'drinks') {
    return reply(lang, `${say(lang, 'category', catLabel).replace(/[:：]$/, lang === 'zh' ? '。' : '.')} ${say(lang, 'drinksNote')}`, [
      { name: 'show_products', args: { productIds: ids, layout: 'grid' } },
    ], chips(lang, ['dessert', 'review']))
  }
  const layout = cat === 'desserts' || cat === 'sides' || cat === 'mccafe' ? 'grid' : 'carousel'
  const presets = Object.fromEntries(ids.filter((id) => getProduct(id).meal && !getProduct(id).meal!.only).map((id) => [id, { mode: 'meal' as const }]))
  return reply(lang, say(lang, 'category', catLabel), [{ name: 'show_products', args: { productIds: ids, layout, presets } }], chips(lang, ['drinks', 'review']))
}
