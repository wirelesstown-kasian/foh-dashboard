import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clockOut,
  assignTable,
  statement,
  finalize,
  sample,
  points,
  allocate,
} from '../src/lib/restaurantEod.ts'
function shift(site = 'mansun') {
  let d = sample(site)
  d.register = { sale: '800', tax: '80', card: '120', cash: '40', cashSales: '200' }
  for (const [i, w] of d.people.entries()) {
    Object.assign(w, {
      sale: i === 0 ? '800' : '0',
      cash: i === 0 ? '40' : '0',
      card: i === 0 ? '120' : '0',
      returned: i === 0,
    })
  }
  for (const w of d.people) d = clockOut(d, w.id)
  return d
}
test('closeout requires explicit sales, credit and turned-in cash for everyone', () => {
  const d = sample('mansun')
  for (const w of d.people) {
    assert.throws(() => clockOut(d, w.id))
    w.sale = w.card = '0'
    assert.throws(() => clockOut(d, w.id))
    w.cash = '10'
    assert.throws(() => clockOut(d, w.id))
    w.cash = '0'
    assert.ok(clockOut(d, w.id).people.find((x) => x.id === w.id).closed)
  }
})
test('individual closeouts reconcile exactly once and snapshot the effective rule', () => {
  const d = shift()
  const { result: r } = finalize(d)
  assert.equal(r.deposit, 24000)
  assert.equal(r.batch, 80000)
  assert.equal(r.paid, 16000)
  assert.deepEqual(
    r.rows.map((w) => w.weight),
    [36000, 30000, 33600, 14400],
  )
  assert.ok(r.rows.every((w) => w.net > 0))
  d.rule.rolePoints.Cook = '2'
  assert.equal(r.rows[2].weight, 33600)
  assert.equal(statement(d).rows[2].weight, 84000)
  for (const key of ['sale', 'cash', 'card']) {
    const other = structuredClone(d)
    other.register[key] = '0'
    assert.throws(() => finalize(other), /does not match/)
  }
})
test('employee override wins until cleared and hours mode ignores point changes', () => {
  const d = shift()
  d.people[2].personal = '1.25'
  assert.equal(points(d.people[2], d.rule), 125)
  d.people[2].personal = ''
  assert.equal(points(d.people[2], d.rule), 80)
  d.rule.method = 'hours'
  assert.equal(finalize(d).result.rows[2].weight, 42000)
  d.rule.pool = 'departments'
  d.rule.departments = ['cook']
  assert.equal(finalize(d).result.rows[2].net, 16000)
})
test('village register defaults use 15 percent and server hours including caps', () => {
  const d = shift('village')
  assert.equal(finalize(d).result.house, 2400)
  assert.deepEqual(
    statement(d).rows.map((w) => w.net),
    [7418, 6182, 0, 0],
  )
  d.people[0].cap = '5'
  assert.deepEqual(
    statement(d).rows.map((w) => w.net),
    [3000, 10600, 0, 0],
  )
  d.people[1].cap = '1'
  assert.throws(() => finalize(d), /cannot be fully/)
})
test('one table one owner and closed shift cannot be overwritten', () => {
  let d = assignTable(sample('village'), 1, '1')
  d = assignTable(d, 1, '2')
  assert.deepEqual(d.people[0].tables, [])
  d = clockOut(d, '2')
  assert.throws(() => assignTable(d, 1, '1'))
  assert.throws(() => clockOut(d, '2'))
  assert.throws(() => finalize(d))
})
test('cent conservation with multiple simultaneous caps and tie breaks', () => {
  for (let i = 0; i < 500; i++) {
    const result = allocate(i, [
      { id: 'a', weight: 1, limit: 30 },
      { id: 'b', weight: 3, limit: 49 },
      { id: 'c', weight: 2, limit: Infinity },
    ])
    assert.equal(
      [...result.amounts.values()].reduce((a, b) => a + b, 0),
      i,
    )
    assert.ok(result.amounts.get('a') <= 30 && result.amounts.get('b') <= 49)
  }
})
