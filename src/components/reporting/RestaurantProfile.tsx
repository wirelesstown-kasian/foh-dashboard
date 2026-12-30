'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { PinModal } from '@/components/layout/PinModal'

const fields = {
  legal_name: 'Legal business name',
  dba: 'Restaurant name (DBA)',
  street: 'Street address',
  city: 'City',
  state: 'State',
  postal_code: 'ZIP code',
  ein: 'Employer identification number (EIN)',
  records_email: 'Records email',
}
export type Company = Record<keyof typeof fields, string>

export function RestaurantProfile({ initial }: { initial: Company }) {
  const router = useRouter()
  const [editing, edit] = useState(false)
  const [confirming, confirm] = useState(false)
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [notice, notify] = useState('')

  async function save(pin: string) {
    const values = Object.fromEntries(
      (Object.keys(fields) as (keyof Company)[]).map((key) => [key, draft[key].trim()]),
    ) as Company
    const response = await fetch('/api/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...values, action: 'company', manager_pin: pin }),
    })
    if (!response.ok) {
      const result = await response.json().catch(() => null)
      throw new Error(result?.error || 'Could not save the profile. Try again.')
    }
    confirm(false)
    setDraft(values)
    setSaved(values)
    edit(false)
    notify('Restaurant profile saved.')
    router.refresh()
  }

  return (
    <section className="space-y-4 rounded-xl border bg-white p-5">
      <div>
        <h3 className="text-lg font-semibold">Company information</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Changes are recorded and apply to future onboarding paperwork. Signed records keep their original
          details.
        </p>
      </div>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (editing) confirm(true)
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {(Object.keys(fields) as (keyof Company)[]).map((key) => (
            <label key={key} className="text-sm font-medium">
              {fields[key]}
              <input
                className="mt-1 block w-full rounded-md border px-3 py-2.5 font-normal disabled:bg-slate-50 disabled:text-slate-700"
                disabled={!editing}
                autoComplete="off"
                type={key === 'ein' ? 'password' : key === 'records_email' ? 'email' : 'text'}
                required={['legal_name', 'dba', 'street', 'city', 'state'].includes(key)}
                value={draft[key]}
                onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
        {editing && (
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-md bg-violet-700 px-4 py-2.5 text-sm font-medium text-white"
            >
              Save profile
            </button>
            <button
              type="button"
              className="rounded-md border px-4 py-2.5 text-sm"
              onClick={() => {
                setDraft(saved)
                edit(false)
              }}
            >
              Cancel
            </button>
          </div>
        )}
      </form>
      {!editing && (
        <button
          type="button"
          className="rounded-md border px-4 py-2.5 text-sm font-medium hover:bg-slate-50"
          onClick={() => {
            edit(true)
            notify('')
          }}
        >
          Edit company details
        </button>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-700">
          {notice}
        </p>
      )}
      {confirming && (
        <PinModal
          open
          title="Save restaurant profile"
          description="Confirm your manager PIN to save changes."
          onConfirm={save}
          onClose={() => confirm(false)}
        />
      )}
    </section>
  )
}
