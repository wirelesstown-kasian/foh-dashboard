import { accessFor, issuePrepPass } from '@/lib/prepAccess'
import { getDashboardViewer } from '@/lib/routeAuth'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { isValidPin } from '@/lib/validation'
import { verifyPin } from '@/lib/pin'
export async function POST(req: Request) {
  const denied = () =>
    Response.json({ error: 'Check your PIN or ask a manager for access.' }, { status: 403 })
  const account = await getDashboardViewer()
  if (!account || !req.headers.get('content-type')?.startsWith('application/json')) return denied()
  const pin = (await req.json().catch(() => null))?.pin
  if (!isValidPin(pin)) return denied()
  const limit = await db.rpc('prep_attempt', { account_key: account.employeeId })
  if (limit.error) return Response.json({ error: 'Prep sign-in unavailable.' }, { status: 503 })
  if (!limit.data)
    return Response.json({ error: 'Too many attempts. Try again in five minutes.' }, { status: 429 })
  const { data, error } = await db
    .from('employees')
    .select('id,name,role,primary_department,schedule_departments,pin_hash,pin_code')
    .eq('is_active', true)
    .or('pin_code.eq.' + pin + ',pin_code.is.null')
  if (error || !data) return denied()
  const matches = []
  for (const employee of data) {
    if (employee.pin_hash ? await verifyPin(pin, employee.pin_hash) : employee.pin_code === pin)
      matches.push(employee)
  }
  if (matches.length !== 1) return denied()
  const person = accessFor(matches[0])
  if (!person) return denied()
  await db.from('prep_attempts').delete().eq('account', account.employeeId)
  return Response.json(
    {
      ...issuePrepPass(account.employeeId, person.employeeId, person.isManager),
      name: person.name,
      isManager: person.isManager,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
