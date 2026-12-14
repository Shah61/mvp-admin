import { readConfig } from '../env'
import { createDb } from './client'
import { migrate } from './migrate'
import { seedAccess, seedMenu } from './seed'

// npm run db:migrate | npm run db:seed
const config = readConfig()
const sql = createDb(config.databaseUrl)
const cmd = process.argv[2]
try {
  const applied = await migrate(sql)
  console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Database schema is up to date.')
  if (cmd === 'seed') {
    console.log((await seedMenu(sql)) ? 'Sample menu loaded.' : 'Menu already has data; left unchanged.')
    for (const n of await seedAccess(sql, config)) console.log(n)
  }
} finally {
  await sql.end({ timeout: 5 })
}
