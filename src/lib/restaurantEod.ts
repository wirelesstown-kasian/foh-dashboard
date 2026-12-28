// Money is integer cents throughout. Hours are net minutes, points and percentages use hundredths.
export type Rule = {
  method: 'hours' | 'points'
  pool: 'server' | 'all' | 'departments'
  departments: string[]
  house: string
  close: 'register' | 'individual'
  rolePoints: Record<string, string>
}
export type Worker = {
  id: string
  name: string
  role: string
  department: string
  eligible: boolean
  personal: string
  cap: string
  minutes: number
  tables: number[]
  sale: string
  card: string
  cash: string
  returned: boolean
  closed: boolean
}
export type Register = { sale: string; card: string; cash: string; cashSales: string; tax: string }
export type Day = { rule: Rule; people: Worker[]; register: Register }
export type Site = 'village' | 'mansun'
export function hundredths(value: string) {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value)
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : NaN
}
export function points(worker: Worker, rule: Rule) {
  return hundredths(worker.personal.trim() || rule.rolePoints[worker.role] || '')
}
export function included(w: Worker, r: Rule) {
  if (r.pool === 'all') return true
  if (r.pool === 'server') return w.department === 'server' && w.eligible
  return r.departments.includes(w.department)
}
export function checkoutIssue(w: Worker, r: Rule) {
  if (!Number.isInteger(w.minutes) || w.minutes <= 0 || w.minutes > 1440)
    return 'Enter worked minutes between 1 and 1,440.'
  if (r.close === 'individual') {
    if (![w.sale, w.card, w.cash].every((v) => Number.isFinite(hundredths(v))))
      return 'Enter sales, card tips and cash tips. Enter 0 where none were received.'
    if (hundredths(w.cash) > 0 && !w.returned) return 'Confirm the cash was turned in before clocking out.'
  }
  return ''
}
export function clockOut(day: Day, id: string): Day {
  const person = day.people.find((w) => w.id === id)
  if (!person || person.closed) throw Error('Select an open shift.')
  const issue = checkoutIssue(person, day.rule)
  if (issue) throw Error(issue)
  return { ...day, people: day.people.map((w) => (w.id === id ? { ...w, closed: true } : w)) }
}

export function assignTable(day: Day, number: number, id: string) {
  if (!Number.isInteger(number) || number <= 0) throw Error('Invalid table.')
  if (id && !day.people.some((w) => w.id === id && !w.closed)) throw Error('Select an open shift.')
  if (day.people.some((w) => w.closed && w.tables.includes(number))) throw Error('Table already closed.')
  return {
    ...day,
    people: day.people.map((w) => ({
      ...w,
      tables:
        w.id === id
          ? [...new Set([...w.tables, number])].sort((a, b) => a - b)
          : w.tables.filter((n) => n !== number),
    })),
  }
}
// Reallocate excess above caps, then use largest remainders for the last cents.
export function allocate(pool: number, entries: { id: string; weight: number; limit: number }[]) {
  const amounts = new Map(entries.map((e) => [e.id, 0]))
  let remaining = pool
  let active = entries.filter((e) => e.weight > 0)
  while (remaining > 0 && active.length) {
    const total = active.reduce((sum, e) => sum + e.weight, 0)
    const shares = active.map((e) => ({ ...e, exact: (remaining * e.weight) / total }))
    const capped = shares.filter((e) => e.exact >= e.limit)
    if (capped.length) {
      for (const e of capped) {
        amounts.set(e.id, e.limit)
        remaining -= e.limit
      }
      active = shares.filter((e) => e.exact < e.limit)
      continue
    }
    for (const e of shares) {
      const cents = Math.floor(e.exact)
      amounts.set(e.id, cents)
      remaining -= cents
    }
    shares.sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.id.localeCompare(b.id))
    for (const e of shares) {
      if (remaining <= 0) break
      amounts.set(e.id, amounts.get(e.id)! + 1)
      remaining--
    }
    break
  }
  return { amounts, remaining }
}
export function statement(day: Day) {
  const { people, rule, register } = day
  const errors: string[] = []
  const individual = rule.close === 'individual'
  const cut = hundredths(rule.house)
  if (!Number.isFinite(cut) || cut > 10000) errors.push('House share must be between 0% and 100%.')
  const open = people.filter((w) => !w.closed || checkoutIssue(w, rule))
  if (open.length) errors.push('Close shifts for ' + open.map((w) => w.name).join(', ') + '.')
  if (new Set(people.map((w) => w.id)).size !== people.length) errors.push('Duplicate shift.')
  const tables = people.flatMap((w) => w.tables)
  if (tables.length !== new Set(tables).size) errors.push('Review duplicate table assignments.')
  const recorded = (key: 'sale' | 'card' | 'cash') =>
    people.reduce((sum, w) => sum + (w.closed ? hundredths(w[key]) || 0 : 0), 0)
  const reported = { sale: recorded('sale'), card: recorded('card'), cash: recorded('cash') }
  const value = (key: keyof Register) => hundredths(register[key])
  if (Object.values(register).some((v) => !Number.isFinite(hundredths(v))))
    errors.push('Complete all register amounts, including zero amounts.')
  if (individual) {
    for (const [key, label] of [
      ['sale', 'Net sales'],
      ['card', 'Card tips'],
      ['cash', 'Cash returned'],
    ] as const)
      if (Number.isFinite(value(key)) && value(key) !== reported[key])
        errors.push(label + ' does not match employee closeouts.')
  }
  const cash = individual ? reported.cash : value('cash') || 0
  const card = individual ? reported.card : value('card') || 0
  const gross = cash + card
  const deposit = (value('cashSales') || 0) + cash
  const batch = (value('sale') || 0) + (value('tax') || 0) + card - (value('cashSales') || 0)
  if (batch < 0) errors.push('Cash sales exceed recorded sales and tax plus card tips.')
  const house = Math.round((gross * (Number.isFinite(cut) && cut <= 10000 ? cut : 0)) / 10000)
  const entries = people
    .filter((w) => included(w, rule))
    .map((w) => {
      const rate = rule.method === 'hours' ? 100 : points(w, rule)
      if (!Number.isFinite(rate) || rate <= 0 || rate > 10000)
        errors.push('Set points above 0 and up to 100 for ' + w.name + '.')
      const cap = w.cap === '' ? Infinity : hundredths(w.cap)
      if (Number.isNaN(cap) || cap <= 0) errors.push('Check the hourly cap for ' + w.name + '.')
      return {
        id: w.id,
        weight: w.minutes * (rate > 0 && rate <= 10000 ? rate : 0),
        limit: Math.round((w.minutes * cap) / 60),
      }
    })
  const allocation = allocate(gross - house, entries)
  const deduction = allocate(
    house,
    entries.map((e) => ({ ...e, limit: Infinity })),
  )
  if (allocation.remaining || deduction.remaining)
    errors.push('The pool cannot be fully distributed. Review eligibility, points and hourly caps.')
  const rows = people.map((w) => ({
    ...w,
    weight: entries.find((e) => e.id === w.id)?.weight ?? 0,
    net: allocation.amounts.get(w.id) ?? 0,
    house: deduction.amounts.get(w.id) ?? 0,
  }))
  return {
    reported,
    card,
    cash,
    gross,
    deposit,
    batch,
    house,
    rows,
    errors,
    unallocated: allocation.remaining,
    paid: rows.reduce((sum, w) => sum + w.net, 0),
  }
}
export function finalize(day: Day) {
  const result = statement(day)
  if (result.errors.length) throw Error(result.errors.join(' '))
  return structuredClone({ day, result })
}
export function sample(site: Site): Day {
  const personal = site === 'mansun'
  const data = [
    ['Mia', 'Server', 'server', 360],
    ['Alex', 'Server', 'server', 300],
    ['Jin', 'Cook', 'cook', 420],
    ['Sam', 'Kitchen staff', 'kitchen', 240],
  ] as const
  return {
    rule: {
      method: personal ? 'points' : 'hours',
      pool: personal ? 'all' : 'server',
      departments: ['server'],
      close: personal ? 'individual' : 'register',
      house: personal ? '0' : '15',
      rolePoints: { Server: '1', Cook: '0.8', 'Kitchen staff': '0.6' },
    },
    people: data.map(([name, role, department, minutes], i) => ({
      id: String(i + 1),
      name,
      role,
      department,
      eligible: department === 'server',
      minutes,
      personal: '',
      cap: '',
      tables: [],
      sale: '',
      card: '',
      cash: '',
      returned: false,
      closed: false,
    })),
    register: { sale: '', card: '', cash: '', cashSales: '', tax: '' },
  }
}
