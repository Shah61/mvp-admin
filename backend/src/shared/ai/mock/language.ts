import type { Lang } from '@/data/types'
import { PRODUCTS } from '../../data/menu'
import { ENGLISH_MARKERS, MALAY_MARKERS } from './lexicon'
import { blank, findAll, normalise } from './text'

// Product names are shared across languages ("Ayam Goreng", "Nasi Lemak"), so we
// blank them out before scoring Malay vs English.
const productWords = () => PRODUCTS.flatMap((p) => [p.name, ...p.aliases])

export interface LanguageGuess {
  lang: Lang
  /** Customer mixed English and Malay (Manglish). */
  mixed: boolean
  confident: boolean
}

/**
 * Detects the customer's language. Mostly-Chinese messages are Chinese;
 * Malay vs English is scored on function words so Manglish ("tambah satu lagi
 * Coke", "make it besar") resolves to the dominant language.
 */
export function detectLanguage(text: string, fallback: Lang): LanguageGuess {
  const s = normalise(text)
  const stripped = blank(s, findAll(s, productWords()))
  const cjk = (stripped.match(/[㐀-鿿]/g) ?? []).length
  if (cjk) {
    // Mixed messages follow the dominant language: about two Chinese characters per word.
    const latinWords = (stripped.match(/[a-z]{2,}/g) ?? []).length
    if (cjk / 2 >= latinWords) return { lang: 'zh', mixed: latinWords > 0 || /[a-z]{3,}/i.test(text), confident: true }
  }
  const ms = findAll(stripped, MALAY_MARKERS).length
  const en = findAll(stripped, ENGLISH_MARKERS).length

  // Only product names: Chinese script still means Chinese; otherwise keep the conversation's language.
  if (ms === 0 && en === 0) return { lang: cjk || /[㐀-鿿]/.test(text) ? 'zh' : fallback, mixed: cjk > 0, confident: false }
  if (ms > 0 && ms >= en * 0.6) return { lang: 'ms', mixed: en > 0 || cjk > 0, confident: ms >= 2 }
  return { lang: 'en', mixed: ms > 0 || cjk > 0, confident: en >= 2 }
}
