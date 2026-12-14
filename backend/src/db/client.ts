import postgres from 'postgres'

export type Sql = postgres.Sql
export type Tx = postgres.TransactionSql

/**
 * One small connection pool per process. `prepare: false` keeps it compatible
 * with poolers (Neon's -pooler host, Supabase's pgbouncer), which don't keep
 * prepared statements between transactions.
 */
export function createDb(url: string): Sql {
  return postgres(url, {
    max: Number(process.env.DB_POOL_MAX) || 8,
    idle_timeout: 30,
    connect_timeout: 15,
    prepare: false,
    onnotice: () => {},
    // numeric columns arrive as strings; prices are small, so numbers are safe.
    types: { numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) } },
  })
}

/** True for errors that mean the database can't be reached (vs. a bad query). */
export function isDbDown(e: unknown): boolean {
  const code = (e as { code?: string })?.code ?? ''
  const msg = String((e as Error)?.message ?? '')
  return (
    ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', '57P01', '57P03', '53300'].includes(code) ||
    /connect|terminat|timeout/i.test(msg)
  )
}
