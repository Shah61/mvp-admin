// Copies the ordering rules shared with the guest app (menu types, pricing,
// deals, stock, AI prompt and tools) from the customer repository into
// src/shared, so the backend and the guest's phone price things identically.
//
//   npm run sync-shared                 # copy from ../../Food-MVP or ../../MVP
//   npm run sync-shared -- <path>       # copy from a customer checkout elsewhere
//   npm run sync-shared -- --check      # only report differences (used by tests)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SHARED_FILES = [
  'data/types.ts',
  'data/menu.ts',
  'data/seedMenu.ts',
  'lib/pricing.ts',
  'lib/lines.ts',
  'lib/deals.ts',
  'lib/itemQuestion.ts',
  'lib/id.ts',
  'lib/stock.ts',
  'lib/orderDiff.ts',
  'lib/plan.ts',
  'ai/systemPrompt.ts',
  'ai/tools.ts',
  'ai/types.ts',
  'ai/copy.ts',
  'ai/mock/mockAgent.ts',
  'ai/mock/parser.ts',
  'ai/mock/language.ts',
  'ai/mock/lexicon.ts',
  'ai/mock/text.ts',
  'i18n/strings.ts',
  'services/orderTypes.ts',
]

/** The admin website only needs the menu types and the pricing/description helpers. */
export const FRONTEND_FILES = ['data/types.ts', 'data/menu.ts', 'data/seedMenu.ts', 'lib/pricing.ts', 'services/orderTypes.ts']

const here = dirname(fileURLToPath(import.meta.url))
const target = resolve(here, '../src/shared')
const frontendTarget = resolve(here, '../../frontend/src/shared')
const TARGETS = [
  [target, SHARED_FILES],
  [frontendTarget, FRONTEND_FILES],
]

export function findCustomerApp(arg) {
  const candidates = [arg, process.env.CUSTOMER_APP_DIR, '../../../Food-MVP', '../../../MVP'].filter(Boolean)
  for (const c of candidates) {
    const dir = resolve(here, c)
    if (existsSync(join(dir, 'src/data/menu.ts'))) return dir
  }
  return null
}

export function drift(app) {
  return TARGETS.flatMap(([dir, files]) =>
    files
      .filter((f) => {
        const a = join(app, 'src', f)
        const b = join(dir, f)
        return !existsSync(b) || !existsSync(a) || readFileSync(a, 'utf8') !== readFileSync(b, 'utf8')
      })
      .map((f) => (dir === target ? `backend/src/shared/${f}` : `frontend/src/shared/${f}`)),
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const app = findCustomerApp(args.find((a) => !a.startsWith('--')))
  if (!app) {
    console.error('Customer app not found. Pass its folder: npm run sync-shared -- ../path/to/Food-MVP')
    process.exit(1)
  }
  if (check) {
    const d = drift(app)
    console.log(d.length ? `Out of sync with ${app}:\n  ${d.join('\n  ')}` : `In sync with ${app}`)
    process.exit(d.length ? 1 : 0)
  }
  let n = 0
  for (const [dir, files] of TARGETS) {
    for (const f of files) {
      const to = join(dir, f)
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, readFileSync(join(app, 'src', f), 'utf8'))
      n++
    }
  }
  console.log(`Copied ${n} shared files from ${app}`)
}
