// Text utilities for the rule-based mock agent. Handles Latin and CJK scripts.

export interface Span {
  start: number
  end: number
  word: string
}

const CJK = /[㐀-鿿]/
const LATIN_WORD = /[a-z0-9]/

export function normalise(text: string): string {
  return (
    ' ' +
    text
      .toLowerCase()
      .normalize('NFC')
      .replace(/[’‘`]/g, "'")
      .replace(/[“”"]/g, ' ')
      .replace(/(\d)\s*(pcs|pc|piece|pieces|keping|ketul)\b/g, '$1pc')
      .replace(/[-_/]/g, ' ')
      .replace(/([,，、.。!?！？;；:：])/g, ' $1 ')
      .replace(/\s+/g, ' ')
      .trim() +
    ' '
  )
}

function boundaryOk(s: string, start: number, end: number, word: string) {
  const first = word[0]
  const last = word[word.length - 1]
  const before = s[start - 1] ?? ' '
  const after = s[end] ?? ' '
  if (CJK.test(first)) return true
  if (LATIN_WORD.test(first) && LATIN_WORD.test(before)) return false
  if (LATIN_WORD.test(last) && LATIN_WORD.test(after)) return false
  return true
}

/** Find every occurrence of any of `words`, longest first, without overlaps. */
export function findAll(s: string, words: string[], taken: Span[] = []): Span[] {
  const sorted = [...new Set(words.map((w) => normalise(w).trim()))].filter(Boolean).sort((a, b) => b.length - a.length)
  const out: Span[] = []
  const overlaps = (a: number, b: number) => [...taken, ...out].some((t) => a < t.end && b > t.start)
  for (const w of sorted) {
    let from = 0
    for (;;) {
      const i = s.indexOf(w, from)
      if (i < 0) break
      const end = i + w.length
      if (boundaryOk(s, i, end, w) && !overlaps(i, end)) out.push({ start: i, end, word: w })
      from = i + 1
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

export const has = (s: string, words: string[]) => findAll(s, words).length > 0

/** Replace spans with spaces so later scans ignore them but positions stay stable. */
export function blank(s: string, spans: Span[]) {
  let out = s
  for (const sp of spans) out = out.slice(0, sp.start) + ' '.repeat(sp.end - sp.start) + out.slice(sp.end)
  return out
}

export const isCjk = (s: string) => CJK.test(s)
