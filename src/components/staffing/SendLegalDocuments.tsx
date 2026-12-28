'use client'

import { useState } from 'react'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from '@/components/ui/dialog'

type Choice = { id: string; label: string }
type Props = { employeeId: string; email: string; name: string; unsaved: boolean }
export function SendLegalDocuments({ employeeId, email, name, unsaved }: Props) {
  const [open, setOpen] = useState(false)
  const [choices, setChoices] = useState<Choice[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const endpoint = '/api/staff/legal-documents/send?employee_id=' + encodeURIComponent(employeeId)
  async function show() {
    setOpen(true)
    setError('')
    setNotice('')
    setSelected([])
    setChoices([])
    if (unsaved || !email) {
      setError('Save the employee email and department changes before sending documents.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch(endpoint, { cache: 'no-store' })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      if (result.email !== email) throw Error('Employee email changed. Reload Staffing to confirm it.')
      setChoices(result.documents)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load documents.')
    } finally {
      setBusy(false)
    }
  }
  async function send() {
    if (!selected.length || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, documents: selected }),
      })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      setNotice(
        'Sent to ' +
          email +
          ' · ' +
          choices
            .filter((c) => selected.includes(c.id))
            .map((c) => c.label)
            .join(', '),
      )
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm delivery.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <Button type="button" variant="outline" onClick={show}>
        <Mail /> Send Legal Document
      </Button>
      {notice && (
        <p role="status" className="mt-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Send Legal Document</DialogTitle>
            <DialogDescription>
              {name} · {email || 'No saved email'}
            </DialogDescription>
          </DialogHeader>
          {busy && !choices.length && <p role="status">Loading documents…</p>}
          {choices.length > 0 && (
            <>
              <p className="text-sm text-slate-600">
                Select attachments. Forms are blank. This email does not request a signature or send personal
                files.
              </p>
              <div className="space-y-2">
                {choices.map((c) => (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-medium has-checked:border-violet-500 has-checked:bg-violet-50"
                  >
                    <input
                      type="checkbox"
                      className="size-5 accent-violet-700"
                      disabled={busy}
                      checked={selected.includes(c.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked ? [...selected, c.id] : selected.filter((id) => id !== c.id),
                        )
                      }
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || !selected.length} onClick={send}>
              {busy && selected.length ? 'Sending…' : 'Send Email (' + selected.length + ')'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
