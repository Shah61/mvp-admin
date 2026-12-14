import type { AgentEnv } from '../env'
import { ApiError } from '../lib/errors'
import { fetchModel } from './handler'

/** Admin helper: English menu text → Bahasa Melayu and Simplified Chinese, for the owner to check. */
export async function translateText(text: string, env: AgentEnv): Promise<{ ms: string; zh: string }> {
  if (!env.OPENROUTER_API_KEY) throw new ApiError(503, 'not_configured', 'Translation needs OPENROUTER_API_KEY on the server.')
  const res = await fetchModel('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash',
      temperature: 0.2,
      max_tokens: 400,
      reasoning: { effort: 'none' },
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You translate short restaurant menu text for a Malaysian restaurant. Reply with JSON only: {"ms": "<Bahasa Melayu>", "zh": "<Simplified Chinese>"}. Keep brand and dish names (Big Mac, Nasi Lemak, McFlurry) unchanged, keep prices and numbers, use natural everyday wording.',
        },
        { role: 'user', content: text },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  }).catch(() => null)
  if (!res?.ok) throw new ApiError(502, 'upstream_error', 'Translation service did not respond. Try again.')
  const data = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[] }
  const raw = data.choices?.[0]?.message?.content ?? ''
  try {
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { ms?: unknown; zh?: unknown }
    if (typeof parsed.ms === 'string' && typeof parsed.zh === 'string') return { ms: parsed.ms.slice(0, 400), zh: parsed.zh.slice(0, 400) }
  } catch {
    /* fall through */
  }
  throw new ApiError(502, 'upstream_error', 'Could not read the translation. Try again.')
}
