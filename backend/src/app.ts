import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { z, ZodError } from 'zod'
import { isLocalTestDatabase, type Config } from './env'
import type { Sql } from './db/client'
import { isDbDown } from './db/client'
import { CatalogStore, readCatalog } from './catalog/store'
import { CatalogAdmin } from './catalog/admin'
import { AmendInput, NewOrderInput, OrderService, SessionId, TableNo } from './orders/service'
import { ApiError, badRequest } from './lib/errors'
import { RateLimiter } from './lib/rateLimit'
import { hashPassword, verifyPassword } from './auth/password'
import { signToken } from './auth/token'
import { clientIp, requireRole, type AppVars } from './auth/access'
import { publish, subscribe, type BusEvent } from './realtime/bus'
import { handleAgent } from './agent/handler'
import { translateText } from './agent/translate'

type Env = { Variables: AppVars }

export interface App {
  app: Hono<Env>
  catalog: CatalogStore
  orders: OrderService
}

const ADMIN_TTL = 12 * 60 * 60
const KITCHEN_TTL = 30 * 24 * 60 * 60

export function createApp(sql: Sql, config: Config): App {
  const app = new Hono<Env>()
  const catalog = new CatalogStore(sql)
  const orders = new OrderService(sql, catalog)
  const admin = new CatalogAdmin(sql, catalog)
  const staff = requireRole(sql, config.authSecret, ['admin', 'kitchen'])
  const adminOnly = requireRole(sql, config.authSecret, ['admin'])

  const loginLimit = new RateLimiter(10, 15 * 60_000)
  // Guests in one restaurant usually share one Wi-Fi address, so the per-address ceiling is high
  // (a whole dining room) and the tight limit is per guest session.
  const orderLimit = new RateLimiter(15, 10 * 60_000)
  const orderIpLimit = new RateLimiter(300, 10 * 60_000)
  const callLimit = new RateLimiter(10, 10 * 60_000)
  const translateLimit = new RateLimiter(60, 60 * 60_000)

  // ───────── Cross-cutting ─────────
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return null
        if (!config.allowedOrigins.length) return config.production ? null : origin
        return config.allowedOrigins.includes(origin) ? origin : null
      },
      allowHeaders: ['Content-Type', 'Authorization', 'X-Guest-Session'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  )
  app.use('*', async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Frame-Options', 'DENY')
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
  })
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/admin/images' && c.req.method === 'POST') return next()
    return bodyLimit({ maxSize: 96 * 1024, onError: (cc) => cc.json({ error: 'too_large', message: 'Request is too large.' }, 413) })(c, next)
  })

  app.onError((err, c) => {
    if (err instanceof ZodError) {
      const first = err.issues[0]
      const field = first?.path.join('.') || undefined
      return c.json({ error: 'invalid', message: first ? `${field ? field + ': ' : ''}${first.message}` : 'Invalid request', field, issues: err.issues.slice(0, 10) }, 400)
    }
    if (err instanceof ApiError) return c.json({ error: err.code, message: err.message, ...err.details }, err.status as 400)
    if (err instanceof SyntaxError) return c.json({ error: 'bad_request', message: 'Body must be valid JSON.' }, 400)
    if (isDbDown(err)) {
      console.error('[db] unavailable:', (err as Error).message)
      return c.json({ error: 'db_unavailable', message: 'The restaurant system is briefly unavailable. Please try again.' }, 503)
    }
    console.error('[api] unexpected error:', err)
    return c.json({ error: 'server_error', message: 'Something went wrong.' }, 500)
  })
  app.notFound((c) => c.json({ error: 'not_found', message: 'No such endpoint.' }, 404))

  const json = async (c: Context) => {
    try {
      return await c.req.json()
    } catch {
      throw badRequest('Body must be valid JSON.')
    }
  }
  const guestSession = (c: Context) => {
    const r = SessionId.safeParse(c.req.header('x-guest-session') ?? '')
    if (!r.success) throw new ApiError(401, 'no_session', 'Missing guest session.')
    return r.data
  }
  const who = (c: Context<Env>) => c.get('user').name

  // ───────── Public ─────────
  app.get('/', (c) => c.text('Food ordering API. See /api/health.'))
  // Light check for the host's health probe and keep-alive pings: it never touches the database,
  // so the free database can still go to sleep when nobody is ordering.
  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      menuVersion: catalog.current()?.version ?? null,
      time: Date.now(),
      // Automated tests refuse to run unless this is true: a local database whose name says test or e2e.
      ...(config.production ? {} : { testDb: isLocalTestDatabase(config.databaseUrl) }),
    }),
  )
  // Full check, database included: for you, not for automatic pingers.
  app.get('/api/health/db', async (c) => {
    let db = 'up'
    try {
      await sql`select 1`
    } catch {
      db = 'down'
    }
    return c.json({ ok: db === 'up', db, menuVersion: catalog.current()?.version ?? null, time: Date.now() }, db === 'up' ? 200 : 503)
  })

  /** The live menu for guest screens, the kitchen and the AI. */
  app.get('/api/menu', async (c) => {
    const data = await catalog.fresh()
    // Removed items stay (old orders reference them) but guests never need their details.
    return c.json({ ...data, products: data.products.map((p) => (p.archived ? { ...p, desc: { en: '', ms: '', zh: '' }, aliases: [] } : p)), modifiers: data.modifiers })
  })

  app.get('/api/images/:id', async (c) => {
    const id = c.req.param('id')
    if (!/^[a-f0-9]{16,64}$/.test(id)) return c.json({ error: 'not_found' }, 404)
    const [row] = await sql`select mime, data from images where id = ${id}`
    if (!row) return c.json({ error: 'not_found' }, 404)
    return c.body(new Uint8Array(row.data), 200, { 'Content-Type': row.mime, 'Cache-Control': 'public, max-age=31536000, immutable' })
  })

  // ───────── Sign-in ─────────
  app.post('/api/auth/login', async (c) => {
    const ip = clientIp(c)
    const body = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }).parse(await json(c))
    // Only failed attempts count, so staff signing in on shared restaurant Wi-Fi are never locked out.
    if (loginLimit.blocked(`ip:${ip}`) || loginLimit.blocked(`email:${body.email}`)) throw new ApiError(429, 'rate_limited', 'Too many attempts. Please wait 15 minutes.')
    const [u] = await sql`select * from admin_users where email = ${body.email}`
    // Same work and same answer whether or not the email exists.
    const ok = u ? await verifyPassword(body.password, u.password_hash) : (await verifyPassword(body.password, DUMMY_HASH), false)
    if (!u || !ok) {
      loginLimit.hit(`ip:${ip}`)
      loginLimit.hit(`email:${body.email}`)
      throw new ApiError(401, 'invalid_login', 'Email or password is incorrect.')
    }
    loginLimit.reset(`email:${body.email}`)
    await sql`update admin_users set last_login_at = now() where id = ${u.id}`
    const token = signToken({ sub: u.id, role: 'admin', name: u.name, v: u.token_version }, config.authSecret, ADMIN_TTL)
    return c.json({ token, user: { id: u.id, email: u.email, name: u.name, role: 'admin' }, expiresIn: ADMIN_TTL })
  })

  // The kitchen screen opens without a PIN: any device that opens it gets a kitchen token.
  // Kitchen tokens can see and move orders, but never reach the admin routes.
  app.post('/api/auth/kitchen', (c) => {
    const token = signToken({ sub: 'kitchen', role: 'kitchen', name: 'Kitchen', v: 1 }, config.authSecret, KITCHEN_TTL)
    return c.json({ token, role: 'kitchen', expiresIn: KITCHEN_TTL })
  })

  app.get('/api/auth/me', staff, (c) => {
    const u = c.get('user')
    return c.json({ id: u.sub, name: u.name, role: u.role, expiresAt: u.exp * 1000 })
  })

  app.post('/api/auth/password', adminOnly, async (c) => {
    const body = z.object({ current: z.string().max(200), next: z.string().min(8, 'Use at least 8 characters').max(200) }).parse(await json(c))
    const u = c.get('user')
    const [row] = await sql`select password_hash from admin_users where id = ${u.sub}`
    if (!row || !(await verifyPassword(body.current, row.password_hash))) throw new ApiError(400, 'invalid_password', 'Your current password is not right.')
    const [updated] = await sql`update admin_users set password_hash = ${await hashPassword(body.next)}, token_version = token_version + 1 where id = ${u.sub} returning token_version, name`
    const token = signToken({ sub: u.sub, role: 'admin', name: updated.name, v: updated.token_version }, config.authSecret, ADMIN_TTL)
    return c.json({ token })
  })

  // ───────── AI waiter ─────────
  app.post('/api/agent', async (c) => {
    await catalog.fresh()
    let body: unknown = null
    try {
      body = await c.req.json()
    } catch {
      /* handled as bad request */
    }
    const result = await handleAgent(body, config.agent, clientIp(c))
    // Token counts, cost and timings are for local testing; the live site doesn't hand them to every guest.
    if (config.production && result.body && typeof result.body === 'object') delete (result.body as { usage?: unknown }).usage
    return c.json(result.body as object, result.status as 200)
  })

  // ───────── Guest orders ─────────
  app.get('/api/orders', async (c) => c.json(await orders.guestOrders(guestSession(c))))

  app.post('/api/orders', async (c) => {
    const input = NewOrderInput.parse(await json(c))
    if (orderIpLimit.hit(`ip:${clientIp(c)}`) || orderLimit.hit(`s:${input.sessionId}`)) throw new ApiError(429, 'rate_limited', 'Too many orders from this device. Please ask the crew.')
    if (guestSession(c) !== input.sessionId) throw new ApiError(403, 'forbidden', 'Session mismatch.')
    return c.json({ order: await orders.create(input) }, 201)
  })

  app.patch('/api/orders/:id', async (c) => {
    const sessionId = guestSession(c)
    return c.json({ order: await orders.amend(c.req.param('id'), { kind: 'guest', sessionId }, AmendInput.parse(await json(c))) })
  })

  app.post('/api/orders/:id/cancel', async (c) => {
    const sessionId = guestSession(c)
    return c.json({ order: await orders.cancel(c.req.param('id'), { kind: 'guest', sessionId }) })
  })

  app.post('/api/staff-calls', async (c) => {
    const sessionId = guestSession(c)
    const body = z.object({ table: TableNo, reason: z.string().max(200).optional() }).parse(await json(c))
    if (callLimit.hit(`s:${sessionId}`)) throw new ApiError(429, 'rate_limited', 'The crew has been called already.')
    return c.json({ call: await orders.callStaff(body.table, sessionId, body.reason) }, 201)
  })

  // ───────── Live updates ─────────
  const stream = (c: Context, staffView: boolean, sessionId?: string) =>
    streamSSE(c, async (s) => {
      const queue: BusEvent[] = []
      let wake: (() => void) | null = null
      const off = subscribe({
        staff: staffView,
        sessionId,
        send: (e) => {
          queue.push(e)
          wake?.()
        },
      })
      let open = true
      s.onAbort(() => {
        open = false
        off()
        wake?.()
      })
      await s.writeSSE({ event: 'hello', data: JSON.stringify({ menuVersion: catalog.current()?.version ?? null }) })
      while (open) {
        while (queue.length) {
          const e = queue.shift()!
          await s.writeSSE({ event: e.type, data: JSON.stringify(e) })
        }
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, 20_000)
        })
        wake = null
        if (open && !queue.length) await s.writeSSE({ event: 'ping', data: String(Date.now()) })
      }
    })

  app.get('/api/events', (c) => stream(c, false, guestSession(c)))
  app.get('/api/staff/events', staff, (c) => stream(c, true))

  // ───────── Kitchen and staff ─────────
  app.get('/api/staff/orders', staff, async (c) => c.json(await orders.staffOrders()))
  app.post('/api/staff/orders/:id/status', staff, async (c) => {
    const { status } = z.object({ status: z.enum(['new', 'preparing', 'ready', 'completed']) }).parse(await json(c))
    return c.json({ order: await orders.setStatus(c.req.param('id'), status) })
  })
  app.post('/api/staff/orders/:id/cancel', staff, async (c) => {
    const { restock } = z.object({ restock: z.boolean().optional() }).parse(await json(c).catch(() => ({})))
    return c.json({ order: await orders.cancel(c.req.param('id'), { kind: 'staff', name: who(c) }, restock) })
  })
  app.post('/api/staff/orders/:id/ack-amendments', staff, async (c) => c.json({ order: await orders.acknowledgeAmendments(c.req.param('id')) }))
  app.post('/api/staff/orders/:id/ack-cancel', staff, async (c) => c.json({ order: await orders.acknowledgeCancel(c.req.param('id')) }))
  app.post('/api/staff/orders/:id/check', staff, async (c) => {
    const { lineId } = z.object({ lineId: z.string().max(40) }).parse(await json(c))
    return c.json({ order: await orders.toggleChecked(c.req.param('id'), lineId) })
  })
  app.post('/api/staff/calls/:id/ack', staff, async (c) => c.json({ call: await orders.acknowledgeStaff(c.req.param('id')) }))

  // ───────── Admin: menu ─────────
  /** Everything, removed items and switched-off add-ons included (old orders still name them). */
  app.get('/api/admin/catalog', adminOnly, async (c) => c.json(await readCatalog(sql)))
  app.post('/api/admin/products', adminOnly, async (c) => c.json({ product: await admin.createProduct(await json(c), who(c)) }, 201))
  app.put('/api/admin/products/:id', adminOnly, async (c) => c.json({ product: await admin.updateProduct(c.req.param('id'), await json(c), who(c)) }))
  app.patch('/api/admin/products/:id/stock', adminOnly, async (c) => c.json({ product: await admin.setStock(c.req.param('id'), await json(c), who(c)) }))
  app.patch('/api/admin/products/:id/status', adminOnly, async (c) => c.json({ product: await admin.setStatus(c.req.param('id'), (await json(c)).status) }))
  app.delete('/api/admin/products/:id', adminOnly, async (c) => {
    await admin.archiveProduct(c.req.param('id'))
    return c.json({ ok: true })
  })
  app.post('/api/admin/products/reorder', adminOnly, async (c) => {
    await admin.reorder('products', (await json(c)).ids)
    return c.json({ ok: true })
  })

  app.post('/api/admin/categories', adminOnly, async (c) => c.json({ id: await admin.saveCategory(null, await json(c)) }, 201))
  app.put('/api/admin/categories/:id', adminOnly, async (c) => c.json({ id: await admin.saveCategory(c.req.param('id'), await json(c)) }))
  app.delete('/api/admin/categories/:id', adminOnly, async (c) => {
    await admin.deleteCategory(c.req.param('id'))
    return c.json({ ok: true })
  })
  app.post('/api/admin/categories/reorder', adminOnly, async (c) => {
    await admin.reorder('categories', (await json(c)).ids)
    return c.json({ ok: true })
  })

  app.post('/api/admin/modifiers', adminOnly, async (c) => c.json({ id: await admin.saveModifier(null, await json(c)) }, 201))
  app.put('/api/admin/modifiers/:id', adminOnly, async (c) => c.json({ id: await admin.saveModifier(c.req.param('id'), await json(c)) }))
  app.delete('/api/admin/modifiers/:id', adminOnly, async (c) => {
    await admin.deleteModifier(c.req.param('id'))
    return c.json({ ok: true })
  })

  app.post('/api/admin/deals', adminOnly, async (c) => c.json({ id: await admin.saveDeal(null, await json(c)) }, 201))
  app.put('/api/admin/deals/:id', adminOnly, async (c) => c.json({ id: await admin.saveDeal(c.req.param('id'), await json(c)) }))
  app.delete('/api/admin/deals/:id', adminOnly, async (c) => {
    await admin.deleteDeal(c.req.param('id'))
    return c.json({ ok: true })
  })

  app.get('/api/admin/stock-movements', adminOnly, async (c) => {
    const productId = c.req.query('productId')
    const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 50))
    const rows = productId
      ? await sql`select * from stock_movements where product_id = ${productId} order by id desc limit ${limit}`
      : await sql`select * from stock_movements order by id desc limit ${limit}`
    return c.json({ movements: rows.map((r) => ({ ...r, id: Number(r.id), createdAt: new Date(r.created_at).getTime() })) })
  })

  app.post('/api/admin/images', adminOnly, bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'too_large', message: 'Photo must be under 2 MB.' }, 413) }), async (c) => {
    const mime = (c.req.header('content-type') ?? '').split(';')[0].trim()
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const sniffed = sniffImage(bytes)
    if (!sniffed || (mime && mime !== sniffed)) throw badRequest('Upload a JPEG, PNG or WebP photo.')
    if (bytes.length < 100) throw badRequest('That file is empty.')
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
    await sql`insert into images (id, mime, data, bytes) values (${id}, ${sniffed}, ${Buffer.from(bytes)}, ${bytes.length}) on conflict (id) do nothing`
    return c.json({ url: `${config.publicUrl}/api/images/${id}` }, 201)
  })

  app.post('/api/admin/translate', adminOnly, async (c) => {
    if (translateLimit.hit(c.get('user').sub)) throw new ApiError(429, 'rate_limited', 'Translation limit reached for this hour.')
    const { text } = z.object({ text: z.string().trim().min(1).max(400) }).parse(await json(c))
    return c.json(await translateText(text, config.agent))
  })

  // ───────── Admin: orders and settings ─────────
  app.get('/api/admin/orders', adminOnly, async (c) => {
    const q = c.req.query()
    const status = ['open', 'new', 'preparing', 'ready', 'completed', 'cancelled'].includes(q.status ?? '') ? q.status : undefined
    return c.json(
      await orders.history({
        status,
        q: q.q?.slice(0, 40),
        from: Number(q.from) || undefined,
        to: Number(q.to) || undefined,
        before: Number(q.before) || undefined,
        limit: Math.min(100, Math.max(1, Number(q.limit) || 30)),
      }),
    )
  })
  app.get('/api/admin/summary', adminOnly, async (c) => c.json(await orders.summary(Number(c.req.query('from')) || Date.now() - 24 * 3600_000)))

  app.get('/api/admin/settings', adminOnly, async (c) => {
    const d = await catalog.fresh()
    return c.json({ restaurant: d.restaurant })
  })
  app.put('/api/admin/settings', adminOnly, async (c) => {
    const { restaurant } = z
      .object({ restaurant: z.object({ name: z.string().trim().min(1).max(60), branch: z.string().trim().max(60), baseEtaMinutes: z.number().int().min(1).max(120) }) })
      .parse(await json(c))
    await sql`insert into settings (key, value) values ('restaurant', ${sql.json(restaurant)}) on conflict (key) do update set value = excluded.value, updated_at = now()`
    const { bumpVersion } = await import('./catalog/store')
    await bumpVersion(sql)
    await catalog.changed()
    return c.json({ restaurant })
  })
  return { app, catalog, orders }
}

// A real scrypt hash of a random string, so unknown emails take as long as wrong passwords.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$c2M8WQq6c3h1vZ7f2YJ9VQ3h8v1x9mQhZt0P5bq4mVg='

function sniffImage(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return null
}

export { publish }
