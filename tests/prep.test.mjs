import test from 'node:test'
import assert from 'node:assert/strict'
import { distribute, standard, validPlan, status, capacity } from '../src/lib/prep.ts'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const staff = ['a', 'b'].map((id) => ({ id, start: 900, end: 1020 }))
const t = { id: 'a', qty: 10, minutes: 10, due: '17:00', points: 5, qualified: [], days: Array(7).fill(2) }
const p = { staff, tasks: [t], date: '2027-01-12' }
test('capacity, deadlines and qualifications', () => {
  assert.equal(capacity(staff[0]), 108)
  for (const patch of [{ qty: 11 }, { due: '16:30' }, { qualified: ['other'] }])
    assert.equal(validPlan(distribute({ ...p, tasks: [{ ...t, ...patch }] }, [])), false)
  assert.equal(distribute({ ...p, tasks: [{ ...t, qualified: ['b'] }] }, []).tasks[0].who, 'b')
})
test('item exclusions apply to split, automatic and manual assignments', () => {
  const item = { ...t, unavailable: ['a'], split: true }
  const assign = (task) => distribute({ ...p, tasks: [task] }, [])
  assert.equal(assign(item).tasks[0].who, 'b')
  assert.equal(validPlan({ ...p, tasks: [{ ...item, who: 'a' }] }), false)
  assert.deepEqual(
    assign({ ...item, qty: 15 }).tasks.map((x) => x.who),
    ['b', ''],
  )
  assert.equal(assign({ ...item, unavailable: ['a', 'b'] }).tasks[0].who, '')
  assert.equal(assign({ ...item, qualified: ['a'] }).tasks[0].who, '')
})
test('rotation, locks and optional splitting', () => {
  const prev = [{ date: '2027-01-05', tasks: [{ ...t, who: 'a' }] }]
  assert.equal(distribute(p, prev).tasks[0].who, 'b')
  assert.equal(distribute({ ...p, tasks: [{ ...t, locked: true, who: 'a' }] }, prev).tasks[0].who, 'a')
  const split = distribute({ ...p, tasks: [{ ...t, qty: 19, split: true }] }, [])
  assert.ok(validPlan(split))
  assert.deepEqual(
    split.tasks.map((x) => x.qty),
    [10, 9],
  )
})
test('weekday medians, pending and assumed completion', () => {
  const past = ['01', '08', '15', '22'].map((day, i) => ({
    date: '2026-12-' + day,
    tasks: [{ ...t, qty: [5, 10, 10, 99][i] }],
  }))
  assert.equal(standard(t, p.date, past), 10)
  assert.equal(standard(t, p.date, past.slice(1)), 2)
  assert.equal(status(t, p.date, new Date('2027-01-12T16:00')), 'Pending')
  assert.equal(status(t, p.date, new Date('2027-01-12T17:00')), 'Assumed complete')
})
test('latest revision and conflicting saves', async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'create role anon;create role authenticated;create role service_role;' +
        readFileSync('supabase/migrations/20261228000200_prep_board.sql', 'utf8'),
    )
    await db.exec(readFileSync('supabase/migrations/20261228000300_prep_access.sql', 'utf8'))
    for (let i = 1; i <= 9; i++)
      assert.equal((await db.query("select prep_attempt('account') as ok")).rows[0].ok, i <= 8)
    const sql =
      "insert into prep_revisions values ('cook','catalog',1,'{}','x'),('cook','catalog',2,'{}','x')"
    await db.exec(sql)
    await assert.rejects(db.exec(sql))
    assert.deepEqual((await db.query('select revision from prep_current')).rows, [{ revision: 2 }])
  } finally {
    await db.close()
  }
})
import ts from 'typescript'
import vm from 'node:vm'
import * as prep from '../src/lib/prep.ts'
import * as dateFns from 'date-fns'

test('manager access, draft precedence, cutoffs, save and correction through API', async () => {
  const date = '2099-01-12'
  const shift = (id, start_time) => ({ date, start_time, end_time: '22:00', employee_id: id })
  const data = {
    employees: ['a', 'b', 'c'].map((id) => ({
      id,
      name: id,
      primary_department: 'cook',
      schedule_departments: id === 'a' ? ['server', 'cook'] : id === 'b' ? ['server'] : [],
    })),
    schedules: [shift('b', '13:00')],
    schedule_drafts: [shift('a', '16:30'), { ...shift('b', '13:00'), is_off: true }, shift('c', '16:31')],
    prep_current: [
      {
        board_key: 'catalog',
        revision: 1,
        payload: {
          items: [
            { ...t, minutes: 1, active: true, unavailable: ['c'], name: 'Soup', unit: 'batch', split: false },
          ],
          open: '17:00',
        },
      },
    ],
  }
  const db = {
    from(table) {
      return {
        data: data[table],
        eq() {
          return this
        },
        select() {
          return this
        },
        order() {
          return this
        },
        or() {
          return this
        },
        insert(row) {
          data.prep_current.unshift(row)
          return { error: null }
        },
      }
    },
  }
  let manager = false,
    employee = false
  const imports = {
    '@/lib/prepAccess': {
      prepViewer: () =>
        manager
          ? { isManager: true, employeeId: 'mgr', name: 'M' }
          : employee
            ? { isManager: false, employeeId: 'a', name: 'Ana', allowed: ['cook'] }
            : null,
    },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/appSettings': {
      getAppSettings: () => ({ primary_department_definitions: [{ is_active: true, key: 'cook' }] }),
    },
    '@/lib/prep': prep,
    'date-fns': dateFns,
  }
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(readFileSync('src/app/api/prep/route.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (key) => imports[key], URL, Response },
  )
  const request = (body) =>
    exports.GET(
      new Request(
        'https://local/api/prep?date=' + date,
        body
          ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {},
      ),
    )
  assert.equal((await request()).status, 403)
  employee = true
  const limited = await (await request()).json()
  assert.equal(limited.today.staff.length, 0)
  assert.equal(limited.people.length, 0)
  for (const action of ['correct', 'submit', 'catalog']) assert.equal((await request({ action })).status, 403)
  const create = { action: 'create', items: [{ id: 'a', qty: 4, who: 'b' }], version: 0, catalogVersion: 1 }
  const result = await (await request(create)).json()
  assert.equal(result.payload.creator.name, 'Ana')
  assert.equal(result.payload.tasks[0].who, 'a')
  assert.equal(data.prep_current[0].actor, 'a')
  assert.equal((await request(create)).status, 403)
  assert.equal((await (await request()).json()).plans.length, 0)
  manager = true
  const adjusted = await request({ action: 'correct', done: [0], version: 1, catalogVersion: 1 })
  assert.equal((await adjusted.json()).payload.creator.name, 'Ana')
  data.prep_current.splice(0, 2)
  manager = true
  const { today, people, catalog } = await (await request()).json()
  assert.deepEqual(
    people.map((p) => p.id),
    ['a', 'c'],
  )
  assert.deepEqual(limited.catalog.items[0].unavailable, [])
  const update = { action: 'catalog', version: 1, catalogVersion: 1, catalog: { ...catalog, auto: false } }
  catalog.items[0].unavailable = ['b']
  assert.equal((await request(update)).status, 400)
  catalog.items[0].unavailable = ['a', 'c']
  assert.equal((await request(update)).status, 200)
  data.prep_current.shift()
  data.prep_current[0].payload.items[0].unavailable = ['a']
  assert.deepEqual(
    today.staff.map((s) => s.id),
    ['a'],
  )
  const submit = {
    ...today,
    action: 'submit',
    version: 0,
    catalogVersion: 1,
    tasks: [{ id: 'a', qty: 5, who: 'a' }],
  }
  assert.equal((await request(submit)).status, 400)
  data.prep_current[0].payload.items[0].unavailable = []
  assert.equal((await request(submit)).status, 200)
  assert.equal((await request(submit)).status, 409)
  const correction = await request({ action: 'correct', version: 1, catalogVersion: 1, done: [2] })
  assert.equal((await correction.json()).payload.tasks[0].done, 2)
  data.schedule_drafts = []
  assert.equal((await (await request()).json()).today.staff[0].id, 'b')
})

test('prep pass requires active eligible PIN owner and matching dashboard session', async () => {
  let account = 'kiosk'
  const user = {
    id: 'employee',
    role: 'server',
    name: 'Sam',
    primary_department: 'server',
    schedule_departments: ['server'],
  }
  const db = {
    from: () => ({
      select() {
        return this
      },
      eq() {
        return this
      },
      maybeSingle() {
        return { data: user }
      },
    }),
  }
  const modules = {
    'node:crypto': await import('node:crypto'),
    '@/lib/appAuth': { getSessionSecret: () => 'test-only' },
    '@/lib/routeAuth': { getDashboardViewer: () => ({ employeeId: account }) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
  }
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(readFileSync('src/lib/prepAccess.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (key) => modules[key], Buffer },
  )
  const pass = exports.issuePrepPass(account, user.id, false)
  const read = () =>
    exports.prepViewer(new Request('https://local', { headers: { 'x-prep-pass': pass.token } }))
  assert.equal(await read(), null)
  user.schedule_departments.push('cook')
  assert.equal((await read()).employeeId, user.id)
  account = 'other'
  assert.equal(await read(), null)
  account = 'kiosk'
  user.role = 'manager'
  assert.equal(await read(), null)
})
test('unlock uses a unique employee PIN even on a manager dashboard', async () => {
  const kitchen = { id: 'employee', name: 'Taylor', pin_hash: 'test-hash' }
  const matches = [kitchen]
  const db = {
    rpc: async () => ({ data: true }),
    from: () => ({
      select() {
        return this
      },
      eq() {
        return this
      },
      or() {
        return { data: matches }
      },
      delete() {
        return this
      },
    }),
  }
  const imports = {
    '@/lib/prepAccess': {
      accessFor: (p) => ({ employeeId: p.id, name: p.name, isManager: false }),
      issuePrepPass: (_account, id) => ({ token: id }),
    },
    '@/lib/routeAuth': { getDashboardViewer: () => ({ employeeId: 'shared', isManager: true }) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/validation': { isValidPin: (v) => /^\d{4}$/.test(v) },
    '@/lib/pin': { verifyPin: (pin) => pin === '2222' },
  }
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(readFileSync('src/app/api/prep/unlock/route.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (key) => imports[key], Response },
  )
  const unlock = (pin) =>
    exports.POST(
      new Request('https://local/api/prep/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin }),
      }),
    )
  assert.equal((await unlock('0000')).status, 403)
  assert.deepEqual(await (await unlock('2222')).json(), {
    token: 'employee',
    name: 'Taylor',
    isManager: false,
  })
  matches.push({ ...kitchen, id: 'duplicate' })
  assert.equal((await unlock('2222')).status, 403)
  db.rpc = async () => ({ data: false })
  assert.equal((await unlock('2222')).status, 429)
})

test('scarce assignments reserve time, with the remaining workload balanced across eligible staff', () => {
  const onlyA = { ...t, id: 'restricted', unavailable: ['b'], qty: 6, points: 1 }
  const flexible = { ...t, id: 'flexible', qty: 6, points: 2 }
  const plan = distribute({ ...p, tasks: [flexible, onlyA] }, [])
  assert.ok(validPlan(plan))
  assert.equal(plan.tasks.find((x) => x.id === 'restricted').who, 'a')
  assert.equal(plan.tasks.find((x) => x.id === 'flexible').who, 'b')
  const equal = distribute(
    {
      ...p,
      tasks: [onlyA, ...Array.from({ length: 6 }, (_, i) => ({ ...t, id: String(i), qty: 1, points: 1 }))],
    },
    [],
  )
  assert.deepEqual(
    staff.map((s) => equal.tasks.filter((x) => x.who === s.id).reduce((n, x) => n + x.qty, 0)),
    [6, 6],
  )
})
test('exclusion overrides an obsolete lock and hard-task rotation, including when nobody qualifies', () => {
  const item = { ...t, locked: true, who: 'a', unavailable: ['a'] }
  const history = [{ date: '2027-01-11', tasks: [{ ...t, who: 'b' }] }]
  assert.equal(distribute({ ...p, tasks: [item] }, history).tasks[0].who, 'b')
  const blocked = distribute({ ...p, tasks: [{ ...item, unavailable: ['a', 'b'] }] }, history)
  assert.equal(blocked.tasks[0].who, '')
  assert.equal(validPlan(blocked), false)
})
