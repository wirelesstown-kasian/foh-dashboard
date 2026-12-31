export type Item = {
  id: string
  name: string
  unit: string
  minutes: number
  points: number
  due: string
  days: number[]
  split: boolean
  active: boolean
  qualified: string[]
  unavailable?: string[]
}
export type Task = Item & { qty: number; who: string; locked?: boolean; done?: number }
export type Shift = { id: string; name: string; start: number; end: number }
export type Plan = {
  creator?: { id: string; name: string }
  date: string
  source: string
  staff: Shift[]
  tasks: Task[]
}
export type Catalog = { items: Item[]; open: string; auto: boolean }
export type Data = {
  suggestions?: Record<string, number>
  submitted?: boolean
  departments: { key: string; label: string }[]
  department: string
  people: { id: string; name: string }[]
  catalog: Catalog
  plans: Plan[]
  versions: Record<string, number>
  today: Plan
}
export const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
export const duration = (t: Task) => t.minutes * t.qty
export const weekday = (date: string) => (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7
export const capacity = (s: Shift) => Math.floor((s.end - s.start) * 0.9)
export const ordered = (a: Task, b: Task) =>
  a.due.localeCompare(b.due) || b.points - a.points || duration(b) - duration(a)
export function standard(item: Item, date: string, plans: Plan[]) {
  const past = plans
    .filter((p) => p.date < date && weekday(p.date) === weekday(date))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8)
  if (past.length < 4) return item.days[weekday(date)]
  const counts = past
    .map((p) => p.tasks.reduce((n, t) => n + (t.id === item.id ? t.qty : 0), 0))
    .filter(Boolean)
    .sort((a, b) => a - b)
  if (counts.length < past.length * 0.7) return 0
  return Math.round((counts[Math.floor((counts.length - 1) / 2)] + counts[Math.floor(counts.length / 2)]) / 2)
}
export function eligible(item: Item, id: string) {
  return !item.unavailable?.includes(id) && (!item.qualified.length || item.qualified.includes(id))
}
export function fits(s: Shift, tasks: Task[]) {
  let clock = s.start
  return [...tasks].sort(ordered).every((t) => {
    clock += duration(t)
    return eligible(t, s.id) && clock <= minutes(t.due) && clock - s.start <= capacity(s)
  })
}
export function distribute(plan: Plan, history: Plan[]) {
  const recent = history
    .filter((p) => p.date < plan.date && Date.parse(plan.date) - Date.parse(p.date) <= 7 * 86400000)
    .flatMap((p) => p.tasks)
  const keep = (t: Task) => t.locked && eligible(t, t.who)
  const locked = plan.tasks.filter(keep)
  const pending: Task[] = []
  for (const t of plan.tasks.filter((t) => !keep(t))) {
    const existing = pending.find((x) => x.id === t.id)
    if (existing) existing.qty += t.qty
    else pending.push({ ...t, who: '', locked: false })
  }
  const load = (ts: Task[]) => ts.reduce((n, t) => n + duration(t) * [0, 1, 1.1, 1.2, 1.4, 1.6][t.points], 0)
  // Reserve scarce capacity before flexible work. Never change an eligible manual lock.
  const choices = new Map(
    pending.map((t) => [
      t,
      plan.staff.filter((s) =>
        fits(s, [...locked.filter((x) => x.who === s.id), t.split ? { ...t, qty: 1 } : t]),
      ).length,
    ]),
  )
  function allocate(queue: Task[]) {
    const result = [...locked]
    for (const t of queue) {
      let left = t.qty
      while (left) {
        const candidates = plan.staff
          .map((s) => {
            const mine = result.filter((x) => x.who === s.id)
            let qty = left
            if (t.split) {
              let lo = 0,
                hi = left
              while (lo < hi) {
                const mid = Math.ceil((lo + hi) / 2)
                if (fits(s, [...mine, { ...t, qty: mid }])) lo = mid
                else hi = mid - 1
              }
              qty = lo
            }
            if (!qty || !fits(s, [...mine, { ...t, qty }])) return null
            const hard = recent.filter((x) => x.who === s.id && x.points >= 4)
            const rotation =
              t.points >= 4 ? (hard.some((x) => x.id === t.id) ? 2 : 0) + Math.min(0.3, hard.length * 0.1) : 0
            return { who: s.id, qty, score: rotation + load([...mine, { ...t, qty }]) / capacity(s) }
          })
          .filter((x) => x !== null)
          .sort((a, b) => b.qty - a.qty || a.score - b.score)
        const best = candidates[0]
        const qty = best?.qty ?? left
        result.push({ ...t, qty, who: best?.who ?? '' })
        left -= qty
      }
    }
    return result
  }
  const priority = [...pending].sort((a, b) => choices.get(a)! - choices.get(b)! || ordered(a, b))
  let result = allocate(priority)
  // Scarcity can conflict with early deadlines. Retry in deadline order if it helps cover the shift.
  const missing = (tasks: Task[]) => tasks.reduce((sum, t) => sum + (t.who ? 0 : duration(t)), 0)
  if (missing(result)) {
    const alternate = allocate(pending.sort(ordered))
    if (missing(alternate) < missing(result)) result = alternate
  }
  return { ...plan, tasks: result.sort(ordered) }
}
export function validPlan(p: Plan) {
  return (
    p.tasks.length > 0 &&
    p.tasks.every((t) => p.staff.some((s) => s.id === t.who)) &&
    p.staff.every((s) =>
      fits(
        s,
        p.tasks.filter((t) => t.who === s.id),
      ),
    )
  )
}
export function status(t: Task, date: string, now: Date) {
  if (t.done != null) return t.done === t.qty ? 'Verified' : t.done ? 'Partial' : 'Incomplete'
  return new Date(date + 'T' + t.due) > now ? 'Pending' : 'Assumed complete'
}
