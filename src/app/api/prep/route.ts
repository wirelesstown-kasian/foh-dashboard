import { prepViewer } from '@/lib/prepAccess'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { getAppSettings } from '@/lib/appSettings'
import {
  minutes,
  distribute,
  standard,
  validPlan,
  ordered,
  type Data,
  type Plan,
  type Catalog,
  type Task,
  type Item,
} from '@/lib/prep'
import { format, parseISO, startOfWeek, subDays, endOfMonth } from 'date-fns'

const error = (message: string, status = 400) => Response.json({ error: message }, { status })
const time = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const count = (v: number, min = 1, max = 9999) => Number.isInteger(v) && v >= min && v <= max
const iso = (d: Date) => format(d, 'yyyy-MM-dd')
async function handle(req: Request) {
  try {
    const viewer = await prepViewer(req)
    if (!viewer) return error('Enter your Prep Board PIN again.', 403)
    const q = new URL(req.url).searchParams,
      date = q.get('date') || ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(+parseISO(date))) return error('Invalid date')
    const departments = (await getAppSettings()).primary_department_definitions
      .filter((d) => d.is_active && (viewer.isManager || viewer.allowed.includes(d.key)))
      .map(({ key, label }) => ({ key, label }))
    const department = q.get('dept') || departments[0]?.key
    if (!department || !departments.some((d) => d.key === department))
      return error('Select an active department')
    const day = parseISO(date),
      week = iso(startOfWeek(day, { weekStartsOn: 1 }))
    const [people, live, draft, records] = await Promise.all([
      db
        .from('employees')
        .select('id,name,role,primary_department,schedule_departments')
        .eq('is_active', true)
        .order('name'),
      db
        .from('schedules')
        .select('employee_id,start_time,end_time,date')
        .eq('department', department)
        .eq('date', date),
      db
        .from('schedule_drafts')
        .select('employee_id,start_time,end_time,date,is_off')
        .eq('department', department)
        .eq('week_start', week),
      db
        .from('prep_current')
        .select('*')
        .eq('department', department)
        .or(
          'board_key.eq.catalog,and(board_key.gte.' +
            iso(subDays(day, 180)) +
            ',board_key.lte.' +
            iso(endOfMonth(new Date(+day + 7 * 86400000))) +
            ')',
        ),
    ])
    if (people.error || live.error || draft.error || records.error)
      return error('Unable to load Prep Board. Check the migration and scheduling connection.', 500)
    const versions = Object.fromEntries(records.data.map((r) => [r.board_key, r.revision]))
    const catalog: Catalog = records.data.find((r) => r.board_key === 'catalog')?.payload ?? {
      items: [],
      open: '17:00',
      auto: false,
    }
    const plans: Plan[] = records.data.filter((r) => r.board_key !== 'catalog').map((r) => r.payload)
    const source = draft.data.length ? 'Draft' : 'Published'
    const shifts = draft.data.length ? draft.data.filter((s) => s.date === date && !s.is_off) : live.data
    const open = minutes(catalog.open)
    const members = people.data
      .filter((p) =>
        Array.isArray(p.schedule_departments) && p.schedule_departments.length
          ? p.schedule_departments.includes(department)
          : (p.primary_department || p.role) === department,
      )
      .map(({ id, name }) => ({ id, name }))
    const staff = people.data.flatMap(({ id, name }) => {
      const windows = shifts
        .filter((s) => s.employee_id === id && s.start_time && s.end_time)
        .map((s) => {
          const start = minutes(s.start_time),
            end = minutes(s.end_time)
          return { id, name, start, end: Math.min(open, end <= start ? end + 1440 : end) }
        })
        .filter((s) => s.start <= open - 30 && s.end > s.start)
      return windows.sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 1)
    })
    const today: Plan = { date, source, staff, tasks: [] }
    const data: Data = { department, departments, people: members, catalog, plans, versions, today }
    if (req.method === 'GET') {
      if (viewer.isManager) return Response.json(data)
      const items = catalog.items
        .filter((i) => i.active)
        .map((i) => ({ ...i, qualified: [], unavailable: [] }))
      return Response.json({
        ...data,
        people: [],
        plans: [],
        today: { ...today, staff: [] },
        catalog: { ...catalog, items },
        versions: { catalog: versions.catalog || 0 },
        submitted: !!versions[date],
        suggestions: Object.fromEntries(items.map((i) => [i.id, standard(i, date, plans)])),
      })
    }
    if (!req.headers.get('content-type')?.startsWith('application/json')) return error('Expected JSON')
    const body = await req.json()
    if (!viewer.isManager) {
      const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago' }).format(new Date())
      if (body.action !== 'create' || date < local || versions[date])
        return error('Only managers can change existing lists or review previous dates.', 403)
    }
    const key = body.action === 'catalog' ? 'catalog' : date
    if (body.version !== (versions[key] ?? 0) || body.catalogVersion !== (versions.catalog ?? 0))
      return error('Another manager saved changes. Reload before editing.', 409)
    const old = plans.find((p) => p.date === date)
    let payload: Plan | Catalog
    const creator = { id: viewer.employeeId, name: viewer.name }
    if (!viewer.isManager) {
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > catalog.items.length)
        return error('Select items.')
      const tasks: Task[] = []
      for (const row of body.items) {
        const item = catalog.items.find((i) => i.active && i.id === row.id)
        if (!item || !count(row.qty) || tasks.some((t) => t.id === item.id))
          return error('Invalid selection.')
        tasks.push({ ...item, qty: row.qty, who: '', locked: false, done: undefined })
      }
      payload = distribute({ ...today, creator, tasks }, plans)
      if (!validPlan(payload))
        return error('Not all tasks fit the schedule. Ask a manager to review. Nothing was saved.')
    } else if (key === 'catalog') {
      const c: Catalog = body.catalog
      if (Array.isArray(c.items)) {
        const ids = new Set(members.map((p) => p.id))
        for (const item of c.items) {
          const prior = catalog.items.find((i) => i.id === item.id)?.unavailable ?? []
          if (item.unavailable === undefined) item.unavailable = prior
          if (
            !Array.isArray(item.unavailable) ||
            new Set(item.unavailable).size !== item.unavailable.length ||
            item.unavailable.some((id) => !ids.has(id) && !prior.includes(id))
          )
            return error('Choose employees from this department. Refresh if staffing changed.')
        }
      }
      if (
        !time(c.open) ||
        typeof c.auto !== 'boolean' ||
        !Array.isArray(c.items) ||
        new Set(c.items.map((i) => i.id)).size !== c.items.length ||
        !c.items.every(
          (i: Item) =>
            /^[a-z0-9-]{1,64}$/i.test(i.id) &&
            i.name.trim() &&
            i.name.length <= 64 &&
            i.unit.trim() &&
            i.unit.length <= 24 &&
            time(i.due) &&
            count(i.minutes, 1, 1440) &&
            count(i.points, 1, 5) &&
            Array.isArray(i.days) &&
            i.days.length === 7 &&
            i.days.every((n) => count(n, 0)) &&
            typeof i.split === 'boolean' &&
            typeof i.active === 'boolean' &&
            Array.isArray(i.qualified),
        )
      )
        return error('Check item names, units, times, points and whole quantities.')
      payload = c
    } else if (body.action === 'correct' && old) {
      const done = body.done
      if (
        !Array.isArray(done) ||
        done.length !== old.tasks.length ||
        done.some((n, i) => n !== null && !count(n, 0, old.tasks[i].qty))
      )
        return error('Invalid completion quantity')
      payload = { ...old, tasks: old.tasks.map((t, i) => ({ ...t, done: done[i] ?? undefined })) }
    } else if (body.action === 'submit') {
      if (old?.tasks.some((t) => t.done !== undefined)) return error('A reviewed list cannot be replaced.')
      if (JSON.stringify(body.staff) !== JSON.stringify(staff) || body.source !== source)
        return error('Schedule changed. Refresh the board and review again.', 409)
      const tasks: Task[] = []
      for (const row of body.tasks) {
        const item = catalog.items.find((i) => i.id === row.id && i.active)
        if (!item || !count(row.qty) || (!item.split && tasks.some((t) => t.id === item.id)))
          return error('Invalid item or split.')
        tasks.push({ ...item, qty: row.qty, who: row.who })
      }
      payload = { ...today, creator: old?.creator ?? creator, tasks: tasks.sort(ordered) }
      if (!validPlan(payload))
        return error('Resolve unassigned items, qualifications and time conflicts first.')
    } else return error('Invalid action')
    const saved = await db
      .from('prep_revisions')
      .insert({ department, board_key: key, revision: body.version + 1, payload, actor: viewer.employeeId })
    if (saved.error) return error('Save failed. Reload to check for changes.', 409)
    if (!viewer.isManager && 'tasks' in payload)
      return Response.json({
        payload: {
          ...payload,
          staff: payload.staff.filter((s) => payload.tasks.some((t) => t.who === s.id)),
          tasks: payload.tasks.map((t) => ({ ...t, qualified: [], unavailable: [] })),
        },
      })
    return Response.json({ payload })
  } catch {
    return error('Could not process Prep Board request.', 500)
  }
}
export const GET = handle
export const POST = handle
