'use client'
import { useState } from 'react'

export type Material = {
  id: string
  title: string
  version: number
  kind: string
  is_current: boolean
  file_name: string
  href?: string
}
export default function Library({ initial, preview = false }: { initial: Material[]; preview?: boolean }) {
  const [rows, setRows] = useState(initial)
  const [kind, setKind] = useState('handbook')
  const [busy, setBusy] = useState(false)
  const [notice, msg] = useState('')
  const [title, setTitle] = useState('')
  async function upload(form: HTMLFormElement) {
    const data = new FormData(form)
    const file = data.get('file')
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 10 * 1024 * 1024 ||
      !/[.](pdf|docx|txt)$/i.test(file.name)
    ) {
      msg('Choose a PDF, Word or text document up to 10 MB.')
      return
    }
    const label = kind === 'handbook' ? 'Employee Handbook' : title.trim()
    if (!label) {
      msg('Enter a document title.')
      return
    }
    setBusy(true)
    msg('')
    try {
      let item: Material
      if (preview) {
        const version = 1 + Math.max(0, ...rows.filter((x) => x.title === label).map((x) => x.version))
        item = {
          id: crypto.randomUUID(),
          kind,
          title: label,
          version,
          is_current: false,
          file_name: file.name,
          href: URL.createObjectURL(file),
        }
      } else {
        data.set('title', label)
        data.set('kind', kind)
        data.set('acknowledgment_type', 'signature')
        data.set('required', String(kind === 'handbook'))
        data.set(
          'effective_date',
          new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago' }).format(new Date()),
        )
        const res = await fetch('/api/onboarding/file', { method: 'POST', body: data })
        const result = await res.json()
        if (!res.ok) throw Error(result.error)
        const refreshed = await fetch('/api/staff/materials', { cache: 'no-store' })
        if (!refreshed.ok) throw Error('Draft uploaded. Refresh to see the library.')
        const fresh: Material[] = await refreshed.json()
        setRows(fresh)
        form.reset()
        setTitle('')
        msg('Draft uploaded. Review the file before publishing.')
        return
      }
      setRows([item, ...rows])
      form.reset()
      setTitle('')
      msg('Sample draft added for this session only.')
    } catch (e) {
      msg(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setBusy(false)
    }
  }
  async function publish(row: Material) {
    if (!confirm('Publish ' + row.title + ' v' + row.version + ' as the current version?')) return
    setBusy(true)
    try {
      if (!preview) {
        const res = await fetch('/api/onboarding', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'publish_material', id: row.id }),
        })
        if (!res.ok) throw Error('Publish failed. Check manager access and review the draft.')
      }
      setRows(
        rows.map((r) =>
          r.title === row.title && r.kind === row.kind ? { ...r, is_current: r.id === row.id } : r,
        ),
      )
      msg(
        preview
          ? 'Published in this sample session only.'
          : 'Published. Available in Staffing for eligible recipients.',
      )
    } catch (e) {
      msg(e instanceof Error ? e.message : 'Publish failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="library">
      <h2 className="text-lg font-semibold">Legal documents & employee handbook</h2>
      <p className="mb-4 text-sm">
        {preview
          ? 'Sample files only. Uploads stay in this tab until you leave.'
          : 'Use blank templates only. Signed employee records stay in Staffing. Published materials are shared with Onboarding.'}
      </p>
      <form
        className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
        onSubmit={(e) => {
          e.preventDefault()
          void upload(e.currentTarget)
        }}
      >
        <select
          className="rounded border p-2"
          aria-label="Document type"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="handbook">Employee Handbook</option>
          <option value="training">Legal document / training</option>
        </select>
        {kind !== 'handbook' && (
          <input
            required
            maxLength={120}
            placeholder="Document title"
            aria-label="Document title"
            className="border p-2"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
        <input
          required
          aria-label="Choose document"
          name="file"
          type="file"
          className="max-w-full text-sm file:rounded file:border file:p-2"
          accept=".pdf,.docx,.txt"
        />
        <button disabled={busy} className="rounded-md bg-violet-700 px-4 py-2 text-white">
          Upload draft
        </button>
      </form>
      <p role="status" className="my-3">
        {notice}
      </p>
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-3 border-b py-3">
          <strong>
            {row.title} · v{row.version}
          </strong>{' '}
          {row.is_current ? 'Current' : 'Not published'}
          {(!preview || row.href) && (
            <a
              download={row.file_name}
              className="text-blue-700 underline"
              href={row.href || '/api/onboarding/file?material_id=' + encodeURIComponent(row.id)}
            >
              Review file
            </a>
          )}
          {!row.is_current && (
            <button disabled={busy} className="rounded border px-3 py-2" onClick={() => publish(row)}>
              Publish
            </button>
          )}
        </div>
      ))}
      <p className="mt-4">
        Blank forms ·{' '}
        <a className="underline" href="/forms/i9.pdf" download>
          I-9
        </a>{' '}
        ·{' '}
        <a className="underline" href="/forms/w4-2026.pdf" download>
          W-4 (2026)
        </a>
      </p>
    </section>
  )
}
