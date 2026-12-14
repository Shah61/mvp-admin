import { serve } from '@hono/node-server'
import { readConfig } from './env'
import { createDb } from './db/client'
import { migrate } from './db/migrate'
import { seedAccess, seedMenu } from './db/seed'
import { createApp } from './app'

async function main() {
  const config = readConfig()
  const sql = createDb(config.databaseUrl)
  const applied = await migrate(sql)
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`)
  if (config.seedMenu && (await seedMenu(sql))) console.log('[db] sample menu loaded')
  for (const note of await seedAccess(sql, config)) console.log(`[auth] ${note}`)
  const { app, catalog } = createApp(sql, config)
  await catalog.reload()
  const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
    console.log(`[api] listening on http://localhost:${info.port} (${config.production ? 'production' : 'development'})`)
    if (!config.agent.OPENROUTER_API_KEY) console.warn('[ai] OPENROUTER_API_KEY is not set: the AI waiter will answer 503.')
  })
  const stop = () => {
    server.close()
    void sql.end({ timeout: 5 }).finally(() => process.exit(0))
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

main().catch((e) => {
  console.error('[startup] failed:', e instanceof Error ? e.message : e)
  process.exit(1)
})
