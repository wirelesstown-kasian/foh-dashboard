import { createHmac, timingSafeEqual } from 'node:crypto'
import { getSessionSecret } from '@/lib/appAuth'
import { getDashboardViewer } from '@/lib/routeAuth'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'

export const prepColumns = 'id,name,role,primary_department,schedule_departments'
export function accessFor(person: {
  id: string
  name: string
  role: string
  primary_department: string | null
  schedule_departments: string[] | null
}) {
  const isManager = person.role === 'manager'
  const allowed = ['kitchen', 'cook'].filter(
    (key) => person.primary_department === key || person.schedule_departments?.includes(key),
  )
  if (!isManager && !allowed.length) return null
  return { employeeId: person.id, name: person.name, isManager, allowed }
}
function sign(body: string) {
  return createHmac('sha256', getSessionSecret())
    .update('prep-only:' + body)
    .digest('base64url')
}
export function issuePrepPass(account: string, id: string, isManager: boolean) {
  const expires = Date.now() + 15 * 60000
  const body = Buffer.from(JSON.stringify({ account, id, isManager, expires })).toString('base64url')
  return { token: body + '.' + sign(body), expires }
}
export async function prepViewer(req: Request) {
  const [body, sig] = (req.headers.get('x-prep-pass') || '').split('.')
  if (!body || !sig) return null
  const expected = Buffer.from(sign(body)),
    received = Buffer.from(sig)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null
  const pass = JSON.parse(Buffer.from(body, 'base64url').toString())
  if (pass.expires <= Date.now() || pass.account !== (await getDashboardViewer())?.employeeId) return null
  const { data, error } = await db
    .from('employees')
    .select(prepColumns)
    .eq('id', pass.id)
    .eq('is_active', true)
    .maybeSingle()
  if (error || !data) return null
  const viewer = accessFor(data)
  return viewer?.isManager === pass.isManager ? viewer : null
}
