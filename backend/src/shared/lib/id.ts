export const uid = (prefix = '') =>
  prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Haptic tick — only after the user has interacted (browsers block it otherwise). */
export function buzz(pattern: number | number[]) {
  const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }
  if (nav.userActivation && !nav.userActivation.hasBeenActive) return
  nav.vibrate?.(pattern)
}
