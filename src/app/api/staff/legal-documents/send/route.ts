import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getDashboardViewer } from '@/lib/routeAuth'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { getAppSettings } from '@/lib/appSettings'
import { chicagoDate, materialAssigned, ONBOARDING_BUCKET } from '@/lib/onboarding'
import { escapeHtml, sendEmail } from '@/lib/emailUtils'

type DocumentChoice = { id: string; label: string; file: string; storage?: string }
const forms: DocumentChoice[] = [
  { id: 'i9', label: 'Form I-9', file: 'i9.pdf' },
  { id: 'w4', label: 'Form W-4 (2026)', file: 'w4-2026.pdf' },
]
const failure = (error: string, status: number) => Response.json({ error }, { status })
const validEmail = (email: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)

async function handle(req: Request) {
  if (!(await getDashboardViewer())?.isManager) return failure('Manager access required.', 403)
  const id = new URL(req.url).searchParams.get('employee_id') ?? ''
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return failure('Invalid employee.', 400)
  const { data: employee, error } = await db
    .from('employees')
    .select('name,email,primary_department,schedule_departments')
    .eq('id', id)
    .eq('is_active', true)
    .maybeSingle()
  if (error) return failure('Could not load this employee.', 500)
  if (!employee) return failure('Active employee not found.', 404)
  const email = employee.email?.trim() ?? ''
  if (!validEmail(email)) return failure('Save a valid email address for this employee first.', 400)
  const materials = await db
    .from('onboarding_materials')
    .select('id,title,version,kind,departments,storage_path,file_name')
    .eq('is_current', true)
    .lte('effective_date', chicagoDate())
    .order('kind')
    .order('title')
  if (materials.error) return failure('Could not load the current onboarding materials.', 500)
  const choices: DocumentChoice[] = []
  for (const m of materials.data ?? []) {
    if (!materialAssigned(m.departments, employee.schedule_departments, employee.primary_department)) continue
    if (
      !['handbook', 'training'].includes(m.kind) ||
      !m.storage_path?.startsWith('materials/' + m.kind + '/')
    )
      continue
    choices.push({
      id: m.id,
      label: m.title + ' · v' + m.version,
      file: m.file_name,
      storage: m.storage_path,
    })
  }
  choices.push(...forms)
  if (req.method === 'GET')
    return Response.json(
      { email, documents: choices.map(({ id, label }) => ({ id, label })) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  if (!req.headers.get('content-type')?.startsWith('application/json')) return failure('Expected JSON.', 400)
  const body = await req.json().catch(() => null)
  if (!body || body.email !== email)
    return failure('Employee email changed. Reopen Staffing and confirm the address.', 409)
  const ids = body.documents
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    return failure('Select at least one document.', 400)
  const chosen = choices.filter((c) => ids.includes(c.id))
  if (chosen.length !== ids.length)
    return failure('The available documents have changed. Reopen the list.', 409)
  const resendKey = process.env.RESEND_API_KEY
  if (!resendKey) return failure('Email service is not configured.', 503)
  const attachments: { filename: string; content: string }[] = []
  let total = 0
  try {
    for (const item of chosen) {
      let bytes: Buffer
      if (item.storage) {
        const download = await db.storage.from(ONBOARDING_BUCKET).download(item.storage)
        if (download.error || !download.data) throw new Error()
        bytes = Buffer.from(await download.data.arrayBuffer())
      } else {
        bytes = await readFile(path.join(process.cwd(), 'public', 'forms', item.file))
      }
      if (!bytes.length) throw new Error()
      total += bytes.length
      if (total > 25 * 1024 * 1024)
        return failure('Select fewer documents to reduce the attachment size.', 413)
      attachments.push({
        filename: item.file.replace(/[^a-zA-Z0-9._-]/g, '_'),
        content: bytes.toString('base64'),
      })
    }
  } catch {
    return failure('Could not prepare all attachments. No email was sent.', 502)
  }
  try {
    const settings = await getAppSettings()
    await sendEmail({
      resendKey,
      to: email,
      subject: 'Your employee documents',
      fromName: settings.from_name,
      fromEmail: settings.from_email,
      replyTo: settings.reply_to,
      attachments,
      html:
        '<p>Hi ' +
        escapeHtml(employee.name) +
        ',</p><p>Your manager sent the following documents for your review.</p><ul>' +
        chosen.map((c) => '<li>' + escapeHtml(c.label) + '</li>').join('') +
        '</ul><p>Please contact your manager if you have questions. Do not return completed forms or identity documents by email.</p>',
    })
  } catch {
    return failure('Email delivery could not be confirmed. Check before retrying.', 502)
  }
  return Response.json({ sent: chosen.length })
}
export const GET = handle
export const POST = handle
