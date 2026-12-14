import { apiUrl, authHeader } from './api'

export type LiveStatus = 'connecting' | 'live' | 'offline'

interface StreamOptions {
  path: string
  onEvent: (type: string, data: unknown) => void
  /** Each (re)connection: reload, so nothing missed while offline is lost. */
  onOpen?: () => void
  onStatus?: (s: LiveStatus) => void
  onUnauthorized?: () => void
}

/** Server-sent events over fetch, so the sign-in token stays in a header. Reconnects with backoff. */
export function openLiveStream(o: StreamOptions): () => void {
  let stopped = false
  let ctrl: AbortController | null = null
  let attempt = 0
  let timer: number | undefined

  const run = async () => {
    if (stopped) return
    ctrl = new AbortController()
    o.onStatus?.('connecting')
    try {
      const res = await fetch(apiUrl(o.path), { headers: { ...authHeader(), Accept: 'text/event-stream' }, signal: ctrl.signal, cache: 'no-store' })
      if (res.status === 401) {
        stopped = true
        o.onStatus?.('offline')
        o.onUnauthorized?.()
        return
      }
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
      attempt = 0
      o.onStatus?.('live')
      o.onOpen?.()
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += value
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i)
          buf = buf.slice(i + 2)
          let type = 'message'
          const data: string[] = []
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event:')) type = line.slice(6).trim()
            else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
          }
          if (!data.length || type === 'ping') continue
          try {
            o.onEvent(type, JSON.parse(data.join('\n')))
          } catch {
            /* ignore a malformed event */
          }
        }
      }
    } catch {
      /* dropped: retry below */
    }
    if (stopped) return
    o.onStatus?.('offline')
    attempt++
    timer = window.setTimeout(run, Math.min(15_000, 800 * 2 ** Math.min(attempt, 5)))
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible' && !stopped) {
      ctrl?.abort()
      window.clearTimeout(timer)
      attempt = 0
      void run()
    }
  }
  document.addEventListener('visibilitychange', onVisible)
  void run()
  return () => {
    stopped = true
    ctrl?.abort()
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
