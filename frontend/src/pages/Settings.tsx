import { useState, type ReactNode } from 'react'
import { ChefHat, ExternalLink, KeyRound, QrCode, Store } from 'lucide-react'
import { api, CUSTOMER_APP_URL, errorText } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useStore } from '../lib/store'
import { PageHeader } from '../app/Shell'
import { Button, Card, Field, Input, useFeedback } from '../ui/kit'

function Panel({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <Card className="grid gap-5 p-5 sm:p-6 md:grid-cols-[260px_1fr] md:gap-8">
      <div>
        <div className="mb-3 grid size-10 place-items-center rounded-xl bg-cream-2/80 text-ink-2">{icon}</div>
        <h2 className="font-display text-[17px] font-semibold">{title}</h2>
        <p className="mt-1 text-[13.5px] text-muted">{text}</p>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </Card>
  )
}

export function SettingsPage() {
  const { catalog } = useStore()
  const { toast } = useFeedback()
  const { replaceToken } = useAuth()
  const r = catalog?.restaurant
  const [name, setName] = useState(r?.name ?? '')
  const [branch, setBranch] = useState(r?.branch ?? '')
  const [eta, setEta] = useState(String(r?.baseEtaMinutes ?? 10))
  const [savingR, setSavingR] = useState(false)
  const [pw, setPw] = useState({ current: '', next: '', again: '' })
  const [pwErr, setPwErr] = useState<string | null>(null)
  const [savingPw, setSavingPw] = useState(false)

  const saveRestaurant = async () => {
    const minutes = Math.round(Number(eta))
    if (!name.trim()) return toast('Enter the restaurant name.', 'error')
    if (!(minutes >= 1 && minutes <= 120)) return toast('Prep time should be between 1 and 120 minutes.', 'error')
    setSavingR(true)
    try {
      await api('/api/admin/settings', { method: 'PUT', body: { restaurant: { name: name.trim(), branch: branch.trim(), baseEtaMinutes: minutes } } })
      toast('Restaurant details saved')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setSavingR(false)
    }
  }
  const savePassword = async () => {
    setPwErr(null)
    if (pw.next.length < 8) return setPwErr('Use at least 8 characters.')
    if (pw.next !== pw.again) return setPwErr('The new passwords do not match.')
    setSavingPw(true)
    try {
      const res = await api<{ token: string }>('/api/auth/password', { body: { current: pw.current, next: pw.next } })
      replaceToken(res.token)
      setPw({ current: '', next: '', again: '' })
      toast('Password changed. Other signed-in devices were signed out.')
    } catch (e) {
      setPwErr(errorText(e))
    } finally {
      setSavingPw(false)
    }
  }

  return (
    <div>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-5">
        <Panel icon={<Store className="size-5" />} title="Restaurant" text="Shown to guests at the top of their screen and used by the AI waiter.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Restaurant name">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </Field>
            <Field label="Branch">
              <Input value={branch} onChange={(e) => setBranch(e.target.value)} maxLength={60} placeholder="e.g. Bangsar" />
            </Field>
          </div>
          <Field label="Usual preparation time" hint="Guests see this as the estimated wait.">
            <div className="flex items-center gap-2">
              <Input inputMode="numeric" value={eta} onChange={(e) => setEta(e.target.value.replace(/[^\d]/g, ''))} className="w-24 text-center" />
              <span className="text-[14px] text-muted">minutes</span>
            </div>
          </Field>
          <Button variant="primary" className="self-start" loading={savingR} onClick={saveRestaurant}>
            Save details
          </Button>
        </Panel>

        {CUSTOMER_APP_URL && (
          <Panel icon={<ChefHat className="size-5" />} title="Kitchen screen" text="Open this on the kitchen tablet or a second screen. It needs no PIN or password.">
            <a href={`${CUSTOMER_APP_URL}/kitchen`} target="_blank" rel="noreferrer" className="self-start">
              <Button variant="ghost" icon={<ExternalLink className="size-4" />}>
                Open kitchen screen
              </Button>
            </a>
          </Panel>
        )}

        {CUSTOMER_APP_URL && (
          <Panel icon={<QrCode className="size-5" />} title="Table QR codes" text="Print one code per table. Guests scan it to order from their phone.">
            <p className="text-[14px] text-ink-2">The guest app has a printable sheet with a QR code for every table.</p>
            <a href={`${CUSTOMER_APP_URL}/tables`} target="_blank" rel="noreferrer" className="self-start">
              <Button icon={<ExternalLink className="size-4" />}>Open table QR codes</Button>
            </a>
          </Panel>
        )}

        <Panel icon={<KeyRound className="size-5" />} title="Your password" text="Changing it signs you out on every other device.">
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New password" hint="At least 8 characters">
              <Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            </Field>
            <Field label="New password again">
              <Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />
            </Field>
          </div>
          {pwErr && (
            <p role="alert" className="text-[13px] font-medium text-red-dark">
              {pwErr}
            </p>
          )}
          <Button variant="primary" className="self-start" loading={savingPw} onClick={savePassword} disabled={!pw.current || !pw.next}>
            Change password
          </Button>
        </Panel>
      </div>
    </div>
  )
}
