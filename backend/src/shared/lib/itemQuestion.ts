import { getProduct } from '../data/menu'
import type { Lang } from '../data/types'
import type { AddItemArgs, ChoiceOption } from '../ai/types'
import { translate } from '../i18n/strings'
import { buildLine } from './lines'
import { lineTotal, sizeWord } from './pricing'
import { uid } from './id'

// Questions about an item the guest didn't fully specify, built from menu data:
// a flavour, ala carte or meal (with the meal's price per size), or a size for fries/drinks.
// The AI decides to ask (ask_item); prices on the buttons always come from here.

export type ItemGap = 'flavour' | 'mode' | 'size'

export function itemGap(a: AddItemArgs): ItemGap | null {
  const p = getProduct(a.productId)
  if (p.flavours?.length && !a.flavour) return 'flavour'
  if (p.meal && !p.meal.only && !a.mode) return 'mode'
  // A meal with no size, side or drink named is a Medium with the default side and drink: nothing to ask.
  if (p.sizes && a.mode !== 'meal' && !a.size) return 'size'
  return null
}

const rm = (n: number) => `RM${n.toFixed(2)}`
const total = (a: AddItemArgs) => lineTotal(buildLine({ ...a, quantity: a.quantity ?? 1 }))
const add = (a: AddItemArgs): ChoiceOption['actions'] => [{ name: 'add_to_order', args: a }]

/** Buttons for the gap, or null when there's nothing to ask. */
export function itemQuestion(a: AddItemArgs, lang: Lang): { title: string; options: ChoiceOption[] } | null {
  const gap = itemGap(a)
  if (!gap) return null
  const p = getProduct(a.productId)
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string>) => translate(lang, k, v)
  const title = `${a.quantity && a.quantity > 1 ? `${a.quantity}× ` : ''}${p.name}`
  const id = uid('q_')
  const options: ChoiceOption[] = []

  if (gap === 'flavour') {
    for (const f of p.flavours!) {
      const flav = { ...a, flavour: f.id }
      const more = itemGap(flav)
      options.push({ id: `${id}:flavour-${f.id}`, label: `${f.label[lang] ?? f.label.en} · ${rm(total(flav))}`, ...(more ? { next: flav } : { actions: add(flav), then: 'finish' as const }) })
    }
    return { title, options }
  }

  if (gap === 'mode') {
    const alc = { ...a, mode: 'alacarte' as const }
    options.push({ id: `${id}:alacarte`, label: `${t('card.alacarte')} · ${rm(total(alc))}`, actions: add(alc), then: 'finish' })
    const sizes = p.meal!.largeUpcharge ? (['M', 'L'] as const) : ([undefined] as const)
    for (const size of sizes) {
      const meal = { ...a, mode: 'meal' as const, size }
      const name = size ? `${t('card.meal')} ${sizeWord(lang, size)}` : t('card.meal')
      const asked = !!(a.drinkId || a.sideId)
      options.push({ id: `${id}:meal-${size ?? 'M'}`, label: `${name} · ${rm(total(meal))}`, ...(asked ? { actions: add(meal), then: 'finish' as const } : { next: meal }) })
    }
    return { title, options }
  }

  if (gap === 'size') {
    for (const size of ['M', 'L'] as const) {
      const sized = { ...a, size }
      options.push({ id: `${id}:size-${size}`, label: `${sizeWord(lang, size)} · ${rm(total(sized))}`, actions: add(sized), then: 'finish' })
    }
    return { title, options }
  }

  return null
}

/** "Is that all?" buttons: That's all opens the summary, Add more opens the message box. No AI call either way. */
export function finishQuestion(lang: Lang): { title: string; options: ChoiceOption[] } {
  const id = uid('f_')
  return {
    title: translate(lang, 'finish.q'),
    options: [
      { id: `${id}:done`, label: translate(lang, 'finish.done'), tone: 'primary', actions: [{ name: 'show_order_review', args: {} }] },
      { id: `${id}:more`, label: translate(lang, 'finish.more'), reply: translate(lang, 'finish.moreReply'), focus: true },
    ],
  }
}
