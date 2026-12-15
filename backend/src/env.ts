// Reads configuration from environment variables. Secrets live only here, on the server.
export interface AgentEnv {
  OPENROUTER_API_KEY?: string
  OPENROUTER_MODEL?: string
  OPENROUTER_MAX_PRICE_PROMPT?: string
  OPENROUTER_MAX_PRICE_COMPLETION?: string
  AGENT_MAX_MESSAGES_PER_SESSION?: string
  OPENROUTER_QUANTIZATIONS?: string
  OPENROUTER_REASONING?: string
  AGENT_MAX_STEPS?: string
}

export interface Config {
  port: number
  production: boolean
  databaseUrl: string
  /** Signs admin and kitchen sign-in tokens. */
  authSecret: string
  /** Browser origins allowed to call the API (guest app, admin). Empty in development = any. */
  allowedOrigins: string[]
  /** Public address of this API, used in uploaded image links. */
  publicUrl: string
  /** First admin account, created on first start only. */
  seedAdmin: { email?: string; password?: string; name: string }
  /** Load the sample menu into an empty database. */
  seedMenu: boolean
  agent: AgentEnv
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production'
  const port = Number(env.PORT) || 8787
  const databaseUrl = env.DATABASE_URL ?? ''
  if (!databaseUrl) throw new Error('DATABASE_URL is not set. See backend/.env.example.')
  const authSecret = env.AUTH_SECRET ?? ''
  if (authSecret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters (generate one with: openssl rand -hex 32).')
  return {
    port,
    production,
    databaseUrl,
    authSecret,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
    publicUrl: (env.PUBLIC_API_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    seedAdmin: { email: env.ADMIN_EMAIL?.trim().toLowerCase(), password: env.ADMIN_PASSWORD, name: env.ADMIN_NAME?.trim() || 'Owner' },
    seedMenu: env.SEED_SAMPLE_MENU !== 'false',
    agent: {
      OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
      OPENROUTER_MODEL: env.OPENROUTER_MODEL,
      OPENROUTER_MAX_PRICE_PROMPT: env.OPENROUTER_MAX_PRICE_PROMPT,
      OPENROUTER_MAX_PRICE_COMPLETION: env.OPENROUTER_MAX_PRICE_COMPLETION,
      AGENT_MAX_MESSAGES_PER_SESSION: env.AGENT_MAX_MESSAGES_PER_SESSION,
      OPENROUTER_QUANTIZATIONS: env.OPENROUTER_QUANTIZATIONS,
      OPENROUTER_REASONING: env.OPENROUTER_REASONING,
      AGENT_MAX_STEPS: env.AGENT_MAX_STEPS,
    },
  }
}

/**
 * True only for a database on this computer whose name says it is for testing ("food_test", "food_e2e").
 * Automated tests check this and refuse to run otherwise, so they can never write to the live database,
 * even if DATABASE_URL is set wrong.
 */
export function isLocalTestDatabase(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^\[|\]$/g, '')
    const name = decodeURIComponent(u.pathname.replace(/^\//, ''))
    return ['localhost', '127.0.0.1', '::1'].includes(host) && /(?:^|[_-])(?:test|e2e)(?:$|[_-])/i.test(name)
  } catch {
    return false
  }
}
