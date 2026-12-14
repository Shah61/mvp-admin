import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Check, ChefHat, Eye, EyeOff, Lock, MessageCircle, MousePointer2, Smartphone } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { ApiError } from '../lib/api'
import { seedProduct } from '../shared/data/seedMenu'
import { Field, Input, Thumb } from '../ui/kit'

type Mood = 'idle' | 'watching' | 'covered' | 'peeking' | 'oops' | 'served'

export function LoginPage() {
  const { signIn, notice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [served, setServed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorKey, setErrorKey] = useState(0)
  const [focus, setFocus] = useState<'email' | 'password' | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !password) {
      setErrorKey((k) => k + 1)
      return setError('Enter your email and password.')
    }
    setBusy(true)
    setError(null)
    try {
      setServed(true)
      await signIn(email.trim(), password)
    } catch (err) {
      setServed(false)
      setErrorKey((k) => k + 1)
      setError(err instanceof ApiError && err.status === 0 ? `${err.message}` : err instanceof Error ? err.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }

  const mood: Mood = served ? 'served' : error ? 'oops' : focus === 'password' ? (show ? 'peeking' : 'covered') : focus === 'email' ? 'watching' : 'idle'
  // The burger's eyes follow the caret along the email field.
  const look = focus === 'email' ? Math.min(1, email.length / 24) * 2 - 1 : 0

  return (
    <div className="login-page grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="relative flex flex-col overflow-hidden px-6 pt-[max(1.75rem,env(safe-area-inset-top))] pb-8 sm:px-12">
        <div aria-hidden className="login-glow pointer-events-none absolute -top-48 -left-48 size-[560px] rounded-full" />

        <div className="relative flex animate-rise items-center gap-2.5">
          <div className="grid size-9 place-items-center rounded-xl bg-ink font-display font-bold text-gold shadow-card">M</div>
          <span className="font-display text-[15px] font-semibold">Restaurant admin</span>
        </div>

        <div className="relative mx-auto flex w-full max-w-[392px] flex-1 flex-col justify-center py-10">
          <Mascot mood={mood} look={look} errorKey={errorKey} />

          <h1 className="mt-3 animate-rise font-display text-[36px] leading-[1.05] font-semibold tracking-tight [animation-delay:60ms]">Welcome back</h1>
          <p className="mt-2.5 animate-rise text-[15px] leading-relaxed text-muted [animation-delay:120ms]">
            Sign in to update your menu, stock and orders. Every change reaches guests, the kitchen and the AI waiter instantly.
          </p>

          {notice && <div className="mt-6 animate-pop rounded-xl bg-amber-soft px-4 py-3 text-[14px] font-medium text-amber">{notice}</div>}

          <form onSubmit={submit} className="mt-8 flex animate-rise flex-col gap-4 [animation-delay:180ms]" noValidate>
            <Field label="Email" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="username"
                autoFocus
                value={email}
                onFocus={() => setFocus('email')}
                onBlur={() => setFocus(null)}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setError(null)
                }}
                placeholder="you@restaurant.com"
                className="h-12 rounded-2xl text-[15px]"
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <div className="relative">
                <Input
                  id="password"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onFocus={() => setFocus('password')}
                  onBlur={() => setFocus(null)}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setError(null)
                  }}
                  className="h-12 rounded-2xl pr-12 text-[15px]"
                />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-1 grid w-11 place-items-center rounded-xl text-muted transition hover:text-ink"
                >
                  {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                </button>
              </div>
            </Field>
            {error && (
              <p key={errorKey} role="alert" className="login-shake rounded-xl bg-red-soft px-4 py-3 text-[14px] font-medium text-red-dark">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="group relative mt-2 inline-flex h-[52px] w-full items-center justify-center gap-2 overflow-hidden rounded-2xl bg-ink text-[15.5px] font-semibold text-paper shadow-float transition active:scale-[0.985] disabled:cursor-wait"
            >
              <span aria-hidden className="login-cta-shine" />
              <span className="relative">{busy ? 'Signing in…' : 'Sign in'}</span>
              {busy ? (
                <span aria-hidden className="relative size-4 animate-spin rounded-full border-2 border-paper/30 border-t-gold" />
              ) : (
                <ArrowRight aria-hidden className="relative size-[18px] text-gold transition-transform duration-300 group-hover:translate-x-1" />
              )}
            </button>
          </form>
          <p className="mt-6 flex animate-rise items-center gap-2 text-[12.5px] text-faint [animation-delay:240ms]">
            <Lock className="size-3.5" /> Only the restaurant owner and managers can sign in here.
          </p>
        </div>
      </div>

      <Showcase />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* A little burger on a plate. It watches you type your email, hides  */
/* under the cloche while you type the password, peeks when you show  */
/* it, rattles on a wrong password and is served once you're in.      */
/* ------------------------------------------------------------------ */

function Mascot({ mood, look, errorKey }: { mood: Mood; look: number; errorKey: number }) {
  const lid = mood === 'covered' ? 'down' : mood === 'peeking' ? 'peek' : mood === 'served' ? 'off' : 'up'
  return (
    <div aria-hidden className="relative -ml-3 h-[136px] w-[168px] animate-rise">
      <svg viewBox="0 -64 200 224" className="size-full overflow-visible">
        <defs>
          <linearGradient id="login-cloche" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#f6f3ee" />
            <stop offset="0.55" stopColor="#dcd6cc" />
            <stop offset="1" stopColor="#aaa294" />
          </linearGradient>
          <linearGradient id="login-bun" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#f6c46f" />
            <stop offset="1" stopColor="#de9842" />
          </linearGradient>
        </defs>

        {/* plate */}
        <ellipse cx="100" cy="153" rx="88" ry="8" fill="rgb(39 37 31 / 0.10)" />
        <ellipse cx="100" cy="146" rx="80" ry="10" fill="#fffdf9" stroke="#ebe2d4" strokeWidth="2" />

        {/* steam, once served */}
        <g className={`login-steam ${mood === 'served' ? 'on' : ''}`} stroke="#d8cab4" strokeWidth="4" strokeLinecap="round" fill="none">
          <path d="M80 58 q-8 -12 0 -24 q8 -12 0 -24" />
          <path d="M100 52 q-8 -12 0 -24 q8 -12 0 -24" />
          <path d="M120 58 q-8 -12 0 -24 q8 -12 0 -24" />
        </g>

        {/* burger */}
        <g className="login-burger" data-mood={mood} key={mood === 'oops' ? `o${errorKey}` : 'b'}>
          <rect x="58" y="128" width="84" height="15" rx="7.5" fill="url(#login-bun)" />
          <rect x="54" y="116" width="92" height="15" rx="7.5" fill="#6b3a1e" />
          <path d="M55 116 h90 l-5 7 l-9 -3 l-8 7 l-8 -5 l-8 4 l-9 -4 l-8 6 l-9 -5 l-9 4 l-8 -4 z" fill="#ffbc0d" />
          <path d="M54 112 q6 -6 12 0 q6 6 12 0 q6 -6 12 0 q6 6 12 0 q6 -6 12 0 q6 6 12 0 q6 -6 12 0 q6 6 12 0 v5 h-96 z" fill="#3aa35b" />
          <path d="M55 110 Q55 66 100 66 Q145 66 145 110 Z" fill="url(#login-bun)" />
          <g fill="#fff6e0">
            <ellipse cx="78" cy="80" rx="2.6" ry="1.5" transform="rotate(-20 78 80)" />
            <ellipse cx="100" cy="74" rx="2.6" ry="1.5" />
            <ellipse cx="124" cy="81" rx="2.6" ry="1.5" transform="rotate(20 124 81)" />
            <ellipse cx="68" cy="96" rx="2.4" ry="1.4" transform="rotate(-30 68 96)" />
            <ellipse cx="134" cy="97" rx="2.4" ry="1.4" transform="rotate(30 134 97)" />
          </g>
          <g className="login-eyes">
            <circle cx="87" cy="91" r="7" fill="#fffdf9" />
            <circle cx="113" cy="91" r="7" fill="#fffdf9" />
            <g style={{ transform: `translate(${look * 2.6}px, ${mood === 'watching' ? 1.6 : 0}px)`, transition: 'transform 180ms ease-out' }}>
              <circle cx="87" cy="91" r="3.6" fill="#27251f" />
              <circle cx="113" cy="91" r="3.6" fill="#27251f" />
              <circle cx="88.3" cy="89.6" r="1.1" fill="#fff" />
              <circle cx="114.3" cy="89.6" r="1.1" fill="#fff" />
            </g>
          </g>
          <ellipse cx="76" cy="101" rx="4.5" ry="2.6" fill="#ef8a6a" opacity="0.55" />
          <ellipse cx="124" cy="101" rx="4.5" ry="2.6" fill="#ef8a6a" opacity="0.55" />
          {mood === 'oops' ? (
            <ellipse cx="100" cy="103" rx="3.2" ry="3.8" fill="#6b3a1e" />
          ) : (
            <path d="M94 101 q6 5 12 0" stroke="#6b3a1e" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          )}
        </g>

        {/* cloche */}
        <g className="login-lid" data-lid={lid}>
          <g className={mood === 'oops' ? 'login-rattle' : ''} key={mood === 'oops' ? `l${errorKey}` : 'l'}>
            <path d="M28 144 Q28 62 100 60 Q172 62 172 144 Z" fill="url(#login-cloche)" />
            <path d="M46 126 Q50 84 88 72" stroke="#fff" strokeOpacity="0.75" strokeWidth="5" strokeLinecap="round" fill="none" />
            <rect x="22" y="139" width="156" height="9" rx="4.5" fill="#bdb5a8" />
            <rect x="95" y="48" width="10" height="12" rx="3" fill="#aaa294" />
            <circle cx="100" cy="46" r="8" fill="#dcd6cc" stroke="#aaa294" strokeWidth="2" />
          </g>
        </g>
      </svg>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* The right-hand side: a short looping story of what the product    */
/* does. A change made in the admin reaches every screen at once.    */
/* ------------------------------------------------------------------ */

const SCENES = [
  { id: 'iced-milo', group: 'Drinks', action: 'Price updated', from: 'RM 4.50', to: 'RM 4.90', tone: 'gold', says: 'Iced Milo is RM 4.90 today. Want one with your meal?' },
  { id: 'apple-pie', group: 'Desserts', action: 'Marked sold out', from: '3 left', to: 'Sold out', tone: 'red', says: 'Sorry, the Apple Pie just sold out. How about a Sundae Cone instead?' },
  { id: 'nasi-lemak', group: 'Rice', action: 'Back on the menu', from: 'Hidden', to: 'Available', tone: 'green', says: 'Good news, Nasi Lemak McD is back today. Shall I add one?' },
] as const

const TARGETS = [
  { label: 'Guest menu', Icon: Smartphone },
  { label: 'Kitchen', Icon: ChefHat },
  { label: 'AI waiter', Icon: MessageCircle },
]

/** 0 row settles · 1 tap · 2 value flips · 3–5 each screen lights up · 6 the AI says it · 7 hold */
const STEP_MS = [900, 650, 700, 380, 380, 380, 2800, 900]

function Showcase() {
  const [scene, setScene] = useState(0)
  const [step, setStep] = useState(0)
  const reduced = usePrefersReducedMotion()

  useEffect(() => {
    if (reduced) {
      if (step !== 6) setStep(6)
      const t = setTimeout(() => setScene((s) => (s + 1) % SCENES.length), 5000)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      if (step < STEP_MS.length - 1) setStep(step + 1)
      else {
        setStep(0)
        setScene((s) => (s + 1) % SCENES.length)
      }
    }, STEP_MS[step])
    return () => clearTimeout(t)
  }, [step, scene, reduced])

  const s = SCENES[scene]
  const p = seedProduct(s.id)
  const changed = step >= 2
  const reached = (i: number) => step >= 3 + i

  return (
    <div aria-hidden className="relative hidden overflow-hidden bg-ink lg:block">
      <div className="login-blob login-blob-a" />
      <div className="login-blob login-blob-b" />
      <div className="login-blob login-blob-c" />
      <div className="login-grain" />

      <div className="relative flex h-full flex-col justify-center px-14 py-16 xl:px-20">
        <p className="max-w-lg font-display text-[44px] leading-[1.04] font-semibold tracking-tight text-paper">
          <span className="login-word [animation-delay:100ms]">One</span> <span className="login-word [animation-delay:180ms]">menu.</span>
          <br />
          <span className="login-word text-gold [animation-delay:300ms]">Everywhere</span> <span className="login-word text-gold [animation-delay:380ms]">at</span>{' '}
          <span className="login-word text-gold [animation-delay:460ms]">once.</span>
        </p>
        <p className="mt-4 max-w-md animate-rise text-[15px] leading-relaxed text-paper/55 [animation-delay:600ms]">
          Change a price, mark something sold out or bring a dish back. Guests, the kitchen and the AI waiter know within a second.
        </p>

        <div className="mt-10 w-full max-w-[460px]">
          {/* the change, made in the admin */}
          <div key={scene} className="relative animate-rise rounded-[22px] bg-paper/[0.07] p-3.5 ring-1 ring-paper/12 backdrop-blur-md">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="font-mono text-[11px] tracking-[0.12em] text-paper/45 uppercase">Admin · Menu</span>
              <span className={`text-[12px] font-semibold text-gold transition-opacity duration-300 ${changed ? 'opacity-100' : 'opacity-0'}`}>{s.action}</span>
            </div>
            <div className="flex items-center gap-3.5 rounded-2xl bg-paper px-3.5 py-3 shadow-float">
              <Thumb src={p.image} alt="" className="size-12 rounded-xl" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold text-ink">{p.name}</div>
                <div className="text-[12.5px] text-muted">{s.group}</div>
              </div>
              <div className="relative">
                <span className={`login-pill ${changed ? `is-${s.tone}` : ''}`}>
                  <span key={changed ? 'to' : 'from'} className="login-pill-text tnum">
                    {changed ? s.to : s.from}
                  </span>
                </span>
                <MousePointer2 className={`login-cursor ${step === 1 ? 'tap' : step >= 2 ? 'gone' : ''}`} fill="#27251f" stroke="#fffdf9" strokeWidth={1.5} />
              </div>
            </div>
          </div>

          {/* the wires */}
          <svg viewBox="0 0 460 64" className="block h-16 w-full" preserveAspectRatio="none">
            {[76, 230, 384].map((x, i) => (
              <g key={x}>
                <path d={`M230 0 C230 32 ${x} 28 ${x} 64`} stroke="rgb(255 253 249 / 0.14)" strokeWidth="1.5" fill="none" vectorEffect="non-scaling-stroke" />
                <path
                  key={`${scene}-${step >= 2}`}
                  d={`M230 0 C230 32 ${x} 28 ${x} 64`}
                  pathLength={1}
                  className={`login-wire ${step >= 2 ? 'run' : ''}`}
                  style={{ animationDelay: `${i * 380}ms` }}
                  stroke="#ffbc0d"
                  strokeWidth="2"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
          </svg>

          {/* where it lands */}
          <div className="grid grid-cols-3 gap-3">
            {TARGETS.map(({ label, Icon }, i) => (
              <div key={label} className={`login-target ${reached(i) ? 'on' : ''}`}>
                <div className="login-target-icon">
                  <Icon className="size-[18px]" />
                </div>
                <div className="text-[13px] font-semibold text-paper">{label}</div>
                <div className="flex h-4 items-center gap-1 text-[11.5px] font-medium">
                  {reached(i) ? (
                    <span key={scene} className="flex animate-pop items-center gap-1 text-gold">
                      <Check className="size-3" strokeWidth={3} /> Updated
                    </span>
                  ) : (
                    <span className="text-paper/40">Live</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* what the AI waiter now tells guests */}
          <div className="mt-5 flex min-h-[64px] items-start gap-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-red font-display text-[14px] font-bold text-gold">M</div>
            <div className={`login-bubble ${step >= 6 ? 'on' : ''}`}>{step >= 6 ? <Typed key={scene} text={s.says} instant={reduced} /> : <TypingDots />}</div>
          </div>

          <div className="mt-7 flex gap-1.5">
            {SCENES.map((x, i) => (
              <span key={x.id} className={`h-1 rounded-full transition-all duration-500 ${i === scene ? 'w-8 bg-gold' : 'w-3 bg-paper/20'}`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Typed({ text, instant }: { text: string; instant: boolean }) {
  const [n, setN] = useState(instant ? text.length : 0)
  useEffect(() => {
    if (instant || n >= text.length) return
    const t = setTimeout(() => setN((x) => Math.min(text.length, x + 2)), 22)
    return () => clearTimeout(t)
  }, [n, text, instant])
  return (
    <span>
      {text.slice(0, n)}
      {n < text.length && <span className="login-caret" />}
    </span>
  )
}

function TypingDots() {
  return (
    <span className="flex h-5 items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span key={i} className="login-dot" style={{ animationDelay: `${i * 140}ms` }} />
      ))}
    </span>
  )
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const m = matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return reduced
}
