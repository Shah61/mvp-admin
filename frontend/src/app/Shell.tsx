import { NavLink, Outlet } from 'react-router'
import { useEffect, useState } from 'react'
import { ChefHat, ExternalLink, LogOut, Percent, ReceiptText, Settings, SlidersHorizontal, UtensilsCrossed } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { useStore } from '../lib/store'
import { CUSTOMER_APP_URL } from '../lib/api'
import { Button, Spinner, cx } from '../ui/kit'

const NAV = [
  { to: '/orders', label: 'Orders', icon: ReceiptText },
  { to: '/menu', label: 'Menu & stock', short: 'Menu', icon: UtensilsCrossed },
  { to: '/deals', label: 'Deals & combos', short: 'Deals', icon: Percent },
  { to: '/add-ons', label: 'Add-ons', icon: SlidersHorizontal },
  { to: '/settings', label: 'Settings', icon: Settings },
]

function LiveDot() {
  const { live } = useStore()
  const label = live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting…' : 'Reconnecting…'
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted" title="Changes from guests, the kitchen and other admins appear here instantly">
      <span className={cx('size-2 rounded-full', live === 'live' ? 'animate-pulse-dot bg-green' : 'bg-amber')} />
      {label}
    </span>
  )
}

export function Shell() {
  const { session, signOut } = useAuth()
  const { catalog, loadError, reload, newOrders } = useStore()
  const name = catalog?.restaurant.name ?? 'Your restaurant'

  return (
    <div className="min-h-dvh lg:pl-[248px]">
      {/* Sidebar (desktop) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-line bg-cream/60 px-4 py-5 lg:flex">
        <div className="flex items-center gap-3 px-2">
          <div className="grid size-10 place-items-center rounded-xl bg-ink font-display text-lg font-bold text-gold">{name.slice(0, 1)}</div>
          <div className="min-w-0">
            <div className="truncate font-display text-[15px] leading-tight font-semibold">{name}</div>
            <div className="truncate text-[12.5px] text-muted">{catalog?.restaurant.branch || 'Admin'}</div>
          </div>
        </div>
        <div className="mt-3 px-2">
          <LiveDot />
        </div>
        <nav className="mt-6 flex flex-col gap-0.5" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cx(
                  'group flex h-10 items-center gap-3 rounded-xl px-3 text-[14.5px] font-semibold transition',
                  isActive ? 'bg-paper text-ink shadow-card' : 'text-ink-2 hover:bg-paper/60 hover:text-ink',
                )
              }
            >
              <Icon className="size-[18px] opacity-80" />
              <span className="flex-1">{label}</span>
              {to === '/orders' && newOrders > 0 && <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-red px-1.5 text-[11px] font-bold text-white">{newOrders}</span>}
            </NavLink>
          ))}
        </nav>
        {CUSTOMER_APP_URL && (
          <div className="mt-6 flex flex-col gap-0.5 border-t border-line pt-4">
            <a href={`${CUSTOMER_APP_URL}/kitchen`} target="_blank" rel="noreferrer" className="flex h-9 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-muted hover:bg-paper/60 hover:text-ink">
              <ChefHat className="size-4" /> Kitchen screen <ExternalLink className="ml-auto size-3.5 opacity-50" />
            </a>
            <a href={`${CUSTOMER_APP_URL}/table/1`} target="_blank" rel="noreferrer" className="flex h-9 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-muted hover:bg-paper/60 hover:text-ink">
              <UtensilsCrossed className="size-4" /> Guest menu <ExternalLink className="ml-auto size-3.5 opacity-50" />
            </a>
          </div>
        )}
        <div className="mt-auto flex items-center gap-2 rounded-2xl px-2 pt-4">
          <div className="grid size-8 place-items-center rounded-full bg-cream-2 text-[13px] font-bold text-ink-2">{session?.user.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold">{session?.user.name}</div>
            <div className="truncate text-[12px] text-muted">{session?.user.email}</div>
          </div>
          <button type="button" onClick={() => signOut()} aria-label="Sign out" title="Sign out" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-paper hover:text-ink">
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>

      {/* Top bar (phones and tablets) */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-canvas/90 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur lg:hidden">
        <div className="grid size-8 place-items-center rounded-lg bg-ink font-display text-[15px] font-bold text-gold">{name.slice(0, 1)}</div>
        <div className="min-w-0 flex-1 truncate font-display text-[15px] font-semibold">{name}</div>
        <LiveDot />
      </header>

      <main className="mx-auto w-full max-w-[1180px] px-4 pt-5 pb-28 sm:px-6 lg:px-10 lg:pt-9 lg:pb-12">
        {catalog ? (
          <Outlet />
        ) : loadError ? (
          <div className="mx-auto mt-24 max-w-sm text-center">
            <h1 className="font-display text-xl font-semibold">Can't reach the restaurant system</h1>
            <p className="mt-2 text-[14px] text-muted">{loadError}</p>
            <Button variant="primary" className="mt-5" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="mt-32 flex flex-col items-center gap-3 text-[14px] text-muted">
            <Spinner />
            Loading your menu…
            <SlowHint />
          </div>
        )}
      </main>

      {/* Bottom tabs (phones and tablets) */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {NAV.map(({ to, label, short, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => cx('relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold', isActive ? 'text-ink' : 'text-faint')}>
            <Icon className="size-5" />
            {short ?? label}
            {to === '/orders' && newOrders > 0 && <span className="tnum absolute top-2 left-[calc(50%+6px)] grid h-4 min-w-4 place-items-center rounded-full bg-red px-1 text-[10px] font-bold text-white">{newOrders}</span>}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

/** Page title row used by every screen. */
export function PageHeader({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-4 gap-y-4">
      <div className="min-w-[min(100%,340px)] flex-1">
        <h1 className="font-display text-[28px] leading-tight font-semibold tracking-tight sm:text-[32px]">{title}</h1>
        {sub && <p className="mt-1 text-[14.5px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Only after a few seconds: most loads finish first, and then there is nothing to explain. */
function SlowHint() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 4000)
    return () => clearTimeout(t)
  }, [])
  return show ? <span className="text-[12.5px] text-faint">Waking the server up, this can take a few seconds…</span> : null
}
