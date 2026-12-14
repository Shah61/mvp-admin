import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, ImageOff, Loader2, Minus, Plus, X } from 'lucide-react'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

// ───────── Buttons ─────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet-danger'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-ink text-paper hover:bg-ink-2 shadow-[0_1px_0_rgb(0_0_0/0.1)]',
  secondary: 'bg-paper text-ink border border-line-2/80 hover:border-ink/30 hover:bg-white',
  ghost: 'text-ink-2 hover:bg-cream-2/70',
  danger: 'bg-red text-white hover:bg-red-dark',
  'quiet-danger': 'text-red-dark hover:bg-red-soft',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  icon?: ReactNode
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap transition-[background,border,color,transform] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-5 text-[15px]',
        VARIANT[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx('inline-grid size-9 shrink-0 place-items-center rounded-xl text-ink-2 transition hover:bg-cream-2/80 hover:text-ink disabled:opacity-40', className)}
    >
      {children}
    </button>
  )
}

// ───────── Form fields ─────────

/** Gives the field's input its label (and hint/error) without passing ids around by hand. */
const FieldCtx = createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null)

export function Field({ label, hint, error, children, className, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string; htmlFor?: string }) {
  const auto = useId()
  const id = htmlFor ?? auto
  const noteId = `${id}-note`
  const note = error || hint
  return (
    <FieldCtx.Provider value={{ id, describedBy: note ? noteId : undefined, invalid: !!error }}>
      <div className={cx('flex flex-col gap-1.5', className)}>
        {label && (
          <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
            {label}
          </label>
        )}
        {children}
        {error ? (
          <p id={noteId} className="text-[12.5px] font-medium text-red-dark">
            {error}
          </p>
        ) : hint ? (
          <p id={noteId} className="text-[12.5px] text-muted">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldCtx.Provider>
  )
}

/** id / aria props for the first control inside a Field. */
function useFieldProps(own?: string) {
  const f = useContext(FieldCtx)
  if (!f) return {}
  return { id: own ?? f.id, 'aria-describedby': f.describedBy, 'aria-invalid': f.invalid || undefined }
}

const inputBase =
  'w-full rounded-xl border border-line-2/80 bg-white px-3.5 text-[15px] text-ink placeholder:text-faint transition focus:border-ink focus:outline-none focus:ring-4 focus:ring-ink/5 disabled:bg-cream/50 disabled:text-muted'

export function Input({ className, prefix, ...rest }: InputHTMLAttributes<HTMLInputElement> & { prefix?: string }) {
  const f = useFieldProps(rest.id)
  if (prefix)
    return (
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-[14px] font-semibold text-muted">{prefix}</span>
        <input {...f} {...rest} id={f.id ?? rest.id} className={cx(inputBase, 'h-11 pl-11 tnum', className)} />
      </div>
    )
  return <input {...f} {...rest} id={f.id ?? rest.id} className={cx(inputBase, 'h-11', className)} />
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const f = useFieldProps(rest.id)
  return <textarea {...f} {...rest} id={f.id ?? rest.id} className={cx(inputBase, 'min-h-[84px] resize-y py-2.5 leading-relaxed', className)} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const f = useFieldProps(rest.id)
  return (
    <select
      {...f}
      {...rest}
      id={f.id ?? rest.id}
      className={cx(
        inputBase,
        "h-11 appearance-none bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%236f675b' stroke-width='2' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")] bg-[length:12px] bg-[right_14px_center] bg-no-repeat pr-9",
        className,
      )}
    >
      {children}
    </select>
  )
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean }) {
  const id = useId()
  const knob = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50', checked ? 'bg-green' : 'bg-line-2')}
    >
      <span className={cx('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200', checked && 'translate-x-4')} />
    </button>
  )
  if (!label) return knob
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0">
        <span className="block text-[14px] font-semibold text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-[13px] text-muted">{description}</span>}
      </label>
      {knob}
    </div>
  )
}

export interface SegOption<T extends string> {
  value: T
  label: ReactNode
  tone?: 'green' | 'red' | 'gray' | 'ink'
}

const SEG_TONE = {
  green: 'bg-green text-white',
  red: 'bg-red text-white',
  gray: 'bg-ink-2 text-white',
  ink: 'bg-ink text-white',
}

export function Segmented<T extends string>({ options, value, onChange, size = 'md', label, disabled }: { options: SegOption<T>[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md'; label: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex rounded-xl bg-cream-2/70 p-0.5', disabled && 'opacity-50')}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => !on && onChange(o.value)}
            className={cx(
              'rounded-[10px] font-semibold whitespace-nowrap transition-all duration-150',
              size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13.5px]',
              on ? cx(SEG_TONE[o.tone ?? 'ink'], 'shadow-sm') : 'text-ink-2 hover:text-ink',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** Whole-number stepper (stock counts). */
export function Stepper({ value, onChange, min = 0, max = 100_000, label, size = 'md' }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string; size?: 'sm' | 'md' }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (raw: string) => {
    const n = Math.round(Number(raw))
    if (!Number.isFinite(n) || raw.trim() === '') return setDraft(String(value))
    const v = Math.min(max, Math.max(min, n))
    setDraft(String(v))
    if (v !== value) onChange(v)
  }
  const h = size === 'sm' ? 'h-8' : 'h-10'
  return (
    <div className={cx('inline-flex items-center rounded-xl border border-line-2/80 bg-white', h)}>
      <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} className={cx('grid w-8 place-items-center text-ink-2 hover:text-ink disabled:opacity-30', h)}>
        <Minus className="size-3.5" />
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="tnum w-11 bg-transparent text-center text-[14px] font-bold text-ink focus:outline-none"
      />
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={cx('grid w-8 place-items-center text-ink-2 hover:text-ink disabled:opacity-30', h)}>
        <Plus className="size-3.5" />
      </button>
    </div>
  )
}

/** Free-text tags (e.g. words customers use for an item). */
export function ChipsInput({ values, onChange, placeholder, max = 40 }: { values: string[]; onChange: (v: string[]) => void; placeholder?: string; max?: number }) {
  const [draft, setDraft] = useState('')
  const field = useFieldProps()
  const add = (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean)
    if (!parts.length) return
    const next = [...values]
    for (const p of parts) if (!next.some((v) => v.toLowerCase() === p.toLowerCase()) && next.length < max) next.push(p.slice(0, 60))
    onChange(next)
    setDraft('')
  }
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border border-line-2/80 bg-white px-2 py-1.5 focus-within:border-ink focus-within:ring-4 focus-within:ring-ink/5">
      {values.map((v) => (
        <span key={v} className="inline-flex items-center gap-1 rounded-lg bg-cream-2/80 py-1 pr-1 pl-2.5 text-[13px] font-medium text-ink">
          {v}
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="grid size-5 place-items-center rounded-md text-muted hover:bg-white hover:text-ink">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        {...field}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add(draft)
          } else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1))
        }}
        onBlur={() => add(draft)}
        placeholder={values.length ? '' : placeholder}
        className="h-8 min-w-[120px] flex-1 bg-transparent px-1.5 text-[14px] placeholder:text-faint focus:outline-none"
      />
    </div>
  )
}

// ───────── Display ─────────

type Tone = 'green' | 'red' | 'amber' | 'blue' | 'gray' | 'gold' | 'ink'
const BADGE: Record<Tone, string> = {
  green: 'bg-green-soft text-green',
  red: 'bg-red-soft text-red-dark',
  amber: 'bg-amber-soft text-amber',
  blue: 'bg-blue-soft text-blue',
  gray: 'bg-cream-2 text-ink-2',
  gold: 'bg-gold-soft text-[#7a5600]',
  ink: 'bg-ink text-paper',
}

export function Badge({ tone = 'gray', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap', BADGE[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-5 animate-spin text-muted', className)} />
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      {icon && <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-cream-2/80 text-muted">{icon}</div>}
      <h3 className="font-display text-lg font-semibold text-ink">{title}</h3>
      {text && <p className="mt-1.5 max-w-sm text-[14px] text-muted">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Thumb({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return (
    <div className={cx('grid shrink-0 place-items-center overflow-hidden rounded-xl bg-cream', className)}>
      {src && !broken ? (
        <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-contain p-1" />
      ) : alt ? (
        <ImageOff className="size-5 text-faint" role="img" aria-label="No photo" />
      ) : (
        <ImageOff className="size-5 text-faint" aria-hidden />
      )}
    </div>
  )
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-line bg-paper shadow-card', className)}>{children}</div>
}

// ───────── Overlays ─────────

function useEscape(open: boolean, onClose: () => void) {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && ref.current()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open])
}

/** Side panel on desktop, full-height sheet on phones. */
export function Drawer({ open, onClose, title, subtitle, footer, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; footer?: ReactNode; children: ReactNode; wide?: boolean }) {
  useEscape(open, onClose)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 animate-fade bg-ink/25 backdrop-blur-[2px]" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cx(
          'relative flex h-full w-full animate-slide-in flex-col bg-canvas shadow-float sm:m-2 sm:h-[calc(100%-1rem)] sm:rounded-3xl',
          wide ? 'sm:max-w-[680px]' : 'sm:max-w-[520px]',
        )}
      >
        <header className="flex items-start gap-3 border-b border-line px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:px-6 sm:pt-5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-display text-xl font-semibold tracking-tight text-ink">{title}</h2>
            {subtitle && <div className="mt-0.5 text-[13px] text-muted">{subtitle}</div>}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-2">
            <X className="size-5" />
          </IconButton>
        </header>
        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <footer className="flex items-center gap-2 border-t border-line bg-paper/80 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-b-3xl sm:px-6">{footer}</footer>}
      </section>
    </div>,
    document.body,
  )
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  useEscape(open, onClose)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 animate-fade bg-ink/30 backdrop-blur-[2px]" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cx(
          'relative flex max-h-[92dvh] w-full animate-sheet-up flex-col rounded-t-3xl bg-paper shadow-float sm:animate-pop sm:rounded-3xl',
          size === 'sm' && 'sm:max-w-sm',
          size === 'md' && 'sm:max-w-lg',
          size === 'lg' && 'sm:max-w-2xl',
        )}
      >
        <header className="flex items-center gap-3 px-6 pt-5 pb-2">
          <h2 className="flex-1 font-display text-lg font-semibold tracking-tight">{title}</h2>
          <IconButton label="Close" onClick={onClose} className="-mr-2">
            <X className="size-5" />
          </IconButton>
        </header>
        <div className="scroll-thin overflow-y-auto px-6 pt-2 pb-5">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </section>
    </div>,
    document.body,
  )
}

// ───────── Toasts and confirmations ─────────

interface ToastItem {
  id: number
  text: string
  tone: 'ok' | 'error'
}
interface ConfirmReq {
  title: string
  text?: ReactNode
  confirm: string
  danger?: boolean
  resolve: (ok: boolean) => void
}
interface FeedbackValue {
  toast: (text: string, tone?: 'ok' | 'error') => void
  confirm: (o: Omit<ConfirmReq, 'resolve'>) => Promise<boolean>
}

const FeedbackCtx = createContext<FeedbackValue | null>(null)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [req, setReq] = useState<ConfirmReq | null>(null)
  const seq = useRef(0)

  const toast = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = ++seq.current
    setToasts((t) => [...t.slice(-2), { id, text, tone }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3200)
  }, [])
  const confirm = useCallback((o: Omit<ConfirmReq, 'resolve'>) => new Promise<boolean>((resolve) => setReq({ ...o, resolve })), [])
  const close = (ok: boolean) => {
    req?.resolve(ok)
    setReq(null)
  }

  return (
    <FeedbackCtx.Provider value={{ toast, confirm }}>
      {children}
      {createPortal(
        <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[max(5.5rem,calc(env(safe-area-inset-bottom)+5rem))] z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-6">
          {toasts.map((t) => (
            <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className={cx('pointer-events-auto flex max-w-md animate-sheet-up items-center gap-2.5 rounded-2xl px-4 py-3 text-[14px] font-medium shadow-float', t.tone === 'error' ? 'bg-red-dark text-white' : 'bg-ink text-paper')}>
              {t.tone === 'error' ? <AlertTriangle className="size-4 shrink-0" /> : <Check className="size-4 shrink-0 text-gold" />}
              {t.text}
            </div>
          ))}
        </div>,
        document.body,
      )}
      <Modal
        open={!!req}
        onClose={() => close(false)}
        title={req?.title ?? ''}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              Keep it
            </Button>
            <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
              {req?.confirm}
            </Button>
          </>
        }
      >
        {req?.text && <div className="text-[14.5px] leading-relaxed text-ink-2">{req.text}</div>}
      </Modal>
    </FeedbackCtx.Provider>
  )
}

export function useFeedback(): FeedbackValue {
  const v = useContext(FeedbackCtx)
  if (!v) throw new Error('useFeedback outside FeedbackProvider')
  return v
}
