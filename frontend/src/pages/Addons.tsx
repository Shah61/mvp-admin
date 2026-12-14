import { useState } from 'react'
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { Modifier } from '@/data/types'
import { api, errorText } from '../lib/api'
import { activeModifiers, useStore } from '../lib/store'
import { plural, rm } from '../lib/format'
import { PageHeader } from '../app/Shell'
import { Button, Card, Empty, Field, Input, Modal, Segmented, useFeedback } from '../ui/kit'

const KINDS = [
  { value: 'extra' as const, label: 'Extras', hint: 'Things guests can add, usually for a price (extra cheese, add egg).' },
  { value: 'remove' as const, label: 'Leave out', hint: 'Things guests can ask to leave out (no onion, no ice).' },
  { value: 'drink' as const, label: 'Drink options', hint: 'How a drink is made (less sugar, less ice).' },
]

export function AddonsPage() {
  const { catalog } = useStore()
  const [editing, setEditing] = useState<Modifier | Modifier['kind'] | null>(null)
  if (!catalog) return null
  const mods = activeModifiers(catalog)
  const usage = (id: string) => catalog.products.filter((p) => !p.archived && p.modifiers?.includes(id)).length

  return (
    <div>
      <PageHeader
        title="Add-ons"
        sub="Customisations guests can ask for. Turn them on for each item in its editor."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('extra')}>
            New add-on
          </Button>
        }
      />
      <div className="flex flex-col gap-7">
        {KINDS.map((k) => {
          const list = mods.filter((m) => m.kind === k.value)
          return (
            <section key={k.value}>
              <div className="mb-2.5 flex items-end justify-between gap-3 px-1">
                <div>
                  <h2 className="font-display text-[17px] font-semibold">{k.label}</h2>
                  <p className="text-[13px] text-muted">{k.hint}</p>
                </div>
                <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setEditing(k.value)}>
                  Add
                </Button>
              </div>
              <Card className="overflow-hidden">
                {!list.length ? (
                  <Empty icon={<SlidersHorizontal className="size-5" />} title={`No ${k.label.toLowerCase()} yet`} />
                ) : (
                  <ul className="divide-y divide-line">
                    {list.map((m) => (
                      <li key={m.id}>
                        <button type="button" onClick={() => setEditing(m)} className="flex w-full items-center gap-4 px-5 py-3 text-left transition hover:bg-cream/50">
                          <div className="min-w-0 flex-1">
                            <div className="text-[14.5px] font-semibold">{m.label.en}</div>
                            <div className="truncate text-[12.5px] text-muted">
                              {[m.label.ms !== m.label.en && m.label.ms, m.label.zh !== m.label.en && m.label.zh].filter(Boolean).join(' · ') || 'English only'}
                            </div>
                          </div>
                          <span className="hidden rounded-md bg-cream-2 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-ink-2 sm:inline">{m.kitchen}</span>
                          <span className="w-24 text-right text-[13px] text-muted">{plural(usage(m.id), 'item')}</span>
                          <span className="tnum w-20 text-right text-[14px] font-semibold">{m.price ? `+${rm(m.price)}` : 'Free'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </section>
          )
        })}
      </div>
      {editing && <AddonEditor mod={typeof editing === 'string' ? null : editing} kind={typeof editing === 'string' ? editing : editing.kind} onClose={() => setEditing(null)} />}
    </div>
  )
}

function AddonEditor({ mod, kind: initialKind, onClose }: { mod: Modifier | null; kind: Modifier['kind']; onClose: () => void }) {
  const { toast, confirm } = useFeedback()
  const [kind, setKind] = useState(initialKind)
  const [en, setEn] = useState(mod?.label.en ?? '')
  const [ms, setMs] = useState(mod && mod.label.ms !== mod.label.en ? mod.label.ms : '')
  const [zh, setZh] = useState(mod && mod.label.zh !== mod.label.en ? mod.label.zh : '')
  const [kitchen, setKitchen] = useState(mod?.kitchen ?? '')
  const [price, setPrice] = useState(mod?.price ? String(mod.price) : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const save = async () => {
    if (!en.trim()) return setErr('Give it a name.')
    if (price && !(Number(price) >= 0)) return setErr('Enter a price or leave it empty.')
    setBusy(true)
    setErr(null)
    try {
      const body = { label: { en, ms, zh }, kitchen: (kitchen || en).trim().toUpperCase().slice(0, 40), price: price ? Number(price) : null, kind }
      if (mod) await api(`/api/admin/modifiers/${mod.id}`, { method: 'PUT', body })
      else await api('/api/admin/modifiers', { body })
      toast(mod ? 'Add-on saved' : 'Add-on created — switch it on in the items that offer it')
      onClose()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!mod || !(await confirm({ title: `Delete “${mod.label.en}”?`, text: 'It will be taken off every item that offers it. Past orders are not affected.', confirm: 'Delete', danger: true }))) return
    try {
      await api(`/api/admin/modifiers/${mod.id}`, { method: 'DELETE' })
      toast('Add-on deleted')
      onClose()
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={mod ? 'Edit add-on' : 'New add-on'}
      footer={
        <>
          {mod && (
            <Button variant="quiet-danger" className="mr-auto" icon={<Trash2 className="size-4" />} onClick={remove}>
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented label="Type" value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        <Field label="Name guests see (English)">
          <Input autoFocus value={en} onChange={(e) => setEn(e.target.value)} placeholder={kind === 'remove' ? 'e.g. No onion' : kind === 'drink' ? 'e.g. Less sugar' : 'e.g. Extra cheese'} maxLength={80} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bahasa Melayu" hint="Optional">
            <Input value={ms} onChange={(e) => setMs(e.target.value)} />
          </Field>
          <Field label="中文" hint="Optional">
            <Input value={zh} onChange={(e) => setZh(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kitchen label" hint="Short, shown on the kitchen ticket">
            <Input value={kitchen} onChange={(e) => setKitchen(e.target.value.toUpperCase())} placeholder={en ? en.toUpperCase().slice(0, 40) : 'NO ONION'} maxLength={40} className="font-mono text-[14px]" />
          </Field>
          <Field label="Extra charge" hint="Leave empty if free">
            <Input prefix="RM" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
        </div>
        {err && (
          <p role="alert" className="text-[13px] font-medium text-red-dark">
            {err}
          </p>
        )}
      </div>
    </Modal>
  )
}
