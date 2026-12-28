'use client'
import { useSyncExternalStore, useState } from 'react'
import {
  assignTable,
  checkoutIssue,
  clockOut,
  finalize,
  hundredths,
  included,
  points,
  sample,
  statement,
  type Site,
  type Day,
  type Worker,
  type Rule,
  type Register,
} from '@/lib/restaurantEod'
import Library from '@/components/closing/Library'
import './test.css'

const names = { village: 'New Village', mansun: 'Mansun' }
const labels = {
  profile: 'Company Profile',
  rules: 'Tip Management',
  staff: 'Staffing',
  tables: 'Tables',
  close: 'Clock Out',
  eod: 'EOD',
  history: 'History',
  documents: 'Documents',
}
type View = keyof typeof labels
type Snapshot = ReturnType<typeof finalize> & { date: string }
type Book = { day: Day; date: string; history: Snapshot[] }
const money = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n / 100)
const localDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago' }).format(new Date())
const totals = {
  sale: 'Net sales',
  card: 'Card tips',
  cash: 'Cash tips',
  cashSales: 'Cash sales incl. tax',
  tax: 'Sales tax',
}
function Amount({
  label,
  value,
  change,
  placeholder = '0.00',
}: {
  label: string
  value: string
  change: (v: string) => void
  placeholder?: string
}) {
  return (
    <label>
      {label}
      <input
        inputMode="decimal"
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          if (/^\d{0,7}(\.\d{0,2})?$/.test(e.target.value)) change(e.target.value)
        }}
      />
    </label>
  )
}
const storageKey = (site: Site) => 'eod-training-v2-' + site
function read(site: Site): Book {
  try {
    const saved = localStorage.getItem(storageKey(site))
    if (saved) return JSON.parse(saved)
  } catch {}
  return { day: sample(site), date: localDate(), history: [] }
}
const subscribe = () => () => {}
export default function TestPage() {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  if (!mounted) return <p>Loading sample shifts…</p>
  return <ShiftTest />
}
function ShiftTest() {
  const query = new URLSearchParams(location.search)
  const start = query.get('site') === 'village' ? 'village' : 'mansun'
  const tab = query.get('view')
  const [site, setSite] = useState<Site>(start)
  const [book, setBook] = useState<Book>(() => read(start))
  const [view, setView] = useState<View>(tab && Object.hasOwn(labels, tab) ? (tab as View) : 'profile')
  const [person, setPerson] = useState('1')
  const [notice, msg] = useState('')
  const [record, setRecord] = useState(0)
  const current = book
  const { day, history, date } = book
  const { rule, people, register } = day
  const locked = people.some((w) => w.closed)
  const selected = people.find((w) => w.id === person) ?? people[0]
  const personal = rule.close === 'individual'
  const result = statement(day)
  const ready = people.filter((w) => w.closed).length
  const go = (v: View) => {
    setView(v)
    msg('')
    document.querySelector('.shift-body')?.scrollTo(0, 0)
  }
  function save(next: Day, changes: Partial<Book> = {}) {
    const value = { ...current, day: next, ...changes }
    setBook(value)
    try {
      localStorage.setItem(storageKey(site), JSON.stringify(value))
    } catch {
      msg('Browser storage unavailable. Keep this tab open.')
    }
  }
  function worker(id: string, patch: Partial<Worker>) {
    save({ ...day, people: people.map((w) => (w.id === id ? { ...w, ...patch } : w)) })
  }
  function settings(patch: Partial<Rule>) {
    if (!locked) save({ ...day, rule: { ...rule, ...patch } })
  }
  function loadExample() {
    if (!confirm('Replace this open sample day with example values? History will be kept.')) return
    const amounts = [
      ['480', '76', '24'],
      ['320', '44', '16'],
      ['0', '0', '0'],
      ['0', '0', '0'],
    ]
    save({
      ...day,
      people: people.map((w, i) => ({
        ...w,
        closed: false,
        returned: false,
        tables: i < 2 ? [1 + i * 2, 2 + i * 2] : [],
        sale: amounts[i][0],
        card: amounts[i][1],
        cash: amounts[i][2],
      })),
      register: { sale: '800', tax: '80', card: '120', cash: '40', cashSales: '200' },
    })
    setPerson('1')
    go('close')
  }
  function close() {
    try {
      const next = clockOut(day, selected.id)
      save(next)
      const other = next.people.find((w) => !w.closed)
      if (other) {
        setPerson(other.id)
        msg(selected.name + ' clocked out. Next shift selected.')
      } else go('eod')
    } catch (e) {
      msg(String(e))
    }
  }
  function complete() {
    if (history.some((entry) => entry.date === date)) {
      msg('Choose a different date. This day is already closed.')
      return
    }
    const snapshot = { ...finalize(day), date }
    const next = sample(site)
    next.rule = rule
    next.people = next.people.map((w) => {
      const prev = people.find((p) => p.id === w.id)!
      return { ...w, personal: prev.personal, eligible: prev.eligible, cap: prev.cap }
    })
    const tomorrow = new Date(date + 'T12:00:00Z')
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
    save(next, { history: [snapshot, ...history], date: tomorrow.toISOString().slice(0, 10) })
    setRecord(0)
    setPerson('1')
    go('history')
  }
  const roles = Object.keys(rule.rolePoints)
  const issue = checkoutIssue(selected, rule)
  const departments = [...new Set(people.map((w) => w.department))]
  const example = (
    <button className="quiet" onClick={loadExample}>
      Load example day
    </button>
  )
  return (
    <div className="shift-test">
      <header>
        <strong>Shift close</strong>
        <span className="sample">TEST ONLY</span>
        <select
          aria-label="Test restaurant"
          value={site}
          onChange={(e) => {
            const id = e.target.value as Site
            setSite(id)
            setBook(read(id))
            setRecord(0)
            setPerson('1')
            go('profile')
          }}
        >
          {Object.entries(names).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <input
          aria-label="Business date"
          type="date"
          disabled={locked}
          value={date}
          onChange={(e) => {
            if (e.target.value) save(day, { date: e.target.value })
          }}
        />
      </header>
      <nav>
        {(['profile', 'staff', 'tables', 'close', 'eod', 'history'] as View[]).map((v) => (
          <button
            key={v}
            aria-pressed={view === v || (v === 'profile' && ['rules', 'documents'].includes(view))}
            onClick={() => go(v)}
          >
            {labels[v]} {v === 'close' && ready + '/' + people.length}
          </button>
        ))}
      </nav>
      <div className="shift-body">
        <div className="content">
          <div className="context">
            {names[site]} · Sample shifts only · Saved in this browser · No payroll or email sent
          </div>
          {notice && (
            <p role="status" className="note">
              {notice}
            </p>
          )}
          {view === 'profile' && (
            <>
              <h1>Company Profile</h1>
              <div className="cards">
                <button className="tile" onClick={() => go('rules')}>
                  <strong>Tip Management →</strong>
                  <span>
                    {rule.method === 'points' ? 'Hours × points' : 'Hours worked'} · {rule.house}% house
                  </span>
                  <span>{personal ? 'Individual closeout' : 'Register closeout'}</span>
                </button>
                <button className="tile" onClick={() => go('documents')}>
                  <strong>Legal Documents →</strong>
                  <span>Employee Handbook, I-9, W-4</span>
                  <span>Upload and review a new version</span>
                </button>
              </div>
              <article>
                <h2>Test a shift</h2>
                <p>
                  Set role points, check employee overrides in Staffing and assign tables. Close each shift,
                  then compare the recorded tips with the register.
                </p>
                <p>
                  The example includes $800 in net sales, $120 in card tips and $40 in cash tips. No one is
                  clocked out automatically.
                </p>
                <div className="actions">
                  {example}
                  <button className="primary" onClick={() => go('staff')}>
                    Open Staffing →
                  </button>
                </div>
              </article>
            </>
          )}
          {view === 'documents' && (
            <article>
              <Library
                key={site}
                preview
                initial={[
                  {
                    id: 'sample',
                    title: 'Employee Handbook',
                    kind: 'handbook',
                    version: 1,
                    is_current: true,
                    file_name: 'example.docx',
                  },
                ]}
              />
            </article>
          )}
          {view === 'rules' && (
            <>
              <h1>Tip Management</h1>
              {locked && (
                <p className="note">
                  Rules are locked after the first clock-out. Start a new day to change them.
                </p>
              )}
              <fieldset disabled={locked}>
                <article>
                  <div className="fields">
                    <label>
                      Distribution
                      <select
                        value={rule.method}
                        onChange={(e) => settings({ method: e.target.value as Rule['method'] })}
                      >
                        <option value="hours">Hours worked</option>
                        <option value="points">Hours × points</option>
                      </select>
                    </label>
                    <Amount
                      label="House share (%)"
                      value={rule.house}
                      change={(house) => settings({ house })}
                    />
                    <label>
                      Tip pool
                      <select
                        value={rule.pool}
                        onChange={(e) => settings({ pool: e.target.value as Rule['pool'] })}
                      >
                        <option value="all">All departments</option>
                        <option value="server">Tip-eligible servers</option>
                        <option value="departments">Selected departments</option>
                      </select>
                    </label>
                    <label>
                      Before clock-out
                      <select
                        value={rule.close}
                        onChange={(e) => settings({ close: e.target.value as Rule['close'] })}
                      >
                        <option value="register">Enter totals at EOD</option>
                        <option value="individual">Every employee closes sales & tips</option>
                      </select>
                    </label>
                  </div>
                  {rule.pool === 'departments' && (
                    <div className="actions">
                      {departments.map((k) => (
                        <label className="check" key={k}>
                          <input
                            type="checkbox"
                            checked={rule.departments.includes(k)}
                            onChange={(e) =>
                              settings({
                                departments: e.target.checked
                                  ? [...rule.departments, k]
                                  : rule.departments.filter((d) => d !== k),
                              })
                            }
                          />
                          {k}
                        </label>
                      ))}
                    </div>
                  )}
                  <p>Cash tips are returned to the restaurant and included once in the shared pool.</p>
                </article>
                {rule.method === 'points' && (
                  <article>
                    <h2>Role defaults</h2>
                    <div className="fields">
                      {roles.map((role) => (
                        <Amount
                          key={role}
                          label={role}
                          value={rule.rolePoints[role]}
                          change={(v) => settings({ rolePoints: { ...rule.rolePoints, [role]: v } })}
                        />
                      ))}
                    </div>
                    <p>Employee overrides take priority. Blank overrides follow the role.</p>
                  </article>
                )}
              </fieldset>
              <button className="primary" onClick={() => go('staff')}>
                Staffing →
              </button>
            </>
          )}
          {view === 'staff' && (
            <>
              <h1>Staffing</h1>
              <p>
                Blank point overrides follow the role. Set a cap only if the employee has a maximum tip per
                hour.
              </p>
              {locked && <p className="note">Points and caps are locked for this shift.</p>}
              <div className="cards">
                {people.map((w) => (
                  <article key={w.id}>
                    <h2>
                      {w.name} · {w.role}
                    </h2>
                    <p>
                      {w.department} ·{' '}
                      {included(w, rule)
                        ? rule.method === 'points'
                          ? (points(w, rule) / 100 || 'Missing') +
                            ' pts · ' +
                            (w.personal ? 'Employee override' : 'Role default')
                          : 'Hourly share'
                        : 'Outside tip pool'}
                    </p>
                    <fieldset disabled={locked}>
                      <div className="fields">
                        <Amount
                          label={w.name + ' points'}
                          value={w.personal}
                          placeholder={'Role · ' + rule.rolePoints[w.role]}
                          change={(personal) => worker(w.id, { personal })}
                        />
                        <Amount
                          label="Hourly cap ($)"
                          placeholder="No cap"
                          value={w.cap}
                          change={(cap) => worker(w.id, { cap })}
                        />
                      </div>
                      {rule.pool === 'server' && w.department === 'server' && (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={w.eligible}
                            onChange={(e) => worker(w.id, { eligible: e.target.checked })}
                          />
                          Tip eligible
                        </label>
                      )}
                    </fieldset>
                  </article>
                ))}
              </div>
              <div className="actions">
                <button onClick={() => go('rules')}>Role defaults</button>
                <button className="primary" onClick={() => go('tables')}>
                  Table assignments →
                </button>
              </div>
            </>
          )}
          {view === 'tables' && (
            <>
              <h1>Table assignments</h1>
              <p>Select a person, then tap tables to assign or release them. Each table has one owner.</p>
              <div className="actions">
                {people.map((w) => (
                  <button
                    key={w.id}
                    disabled={w.closed}
                    aria-pressed={person === w.id}
                    onClick={() => setPerson(w.id)}
                  >
                    {w.name} · {w.tables.length}
                  </button>
                ))}
              </div>
              <div className="tablemap">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => {
                  const owner = people.find((w) => w.tables.includes(n))
                  return (
                    <button
                      key={n}
                      disabled={owner?.closed || selected.closed}
                      aria-pressed={owner?.id === person}
                      onClick={() => {
                        if (
                          owner &&
                          owner.id !== person &&
                          !confirm('Move table ' + n + ' from ' + owner.name + ' to ' + selected.name + '?')
                        )
                          return
                        save(assignTable(day, n, owner?.id === person ? '' : person))
                      }}
                    >
                      T{n}
                      <small>{owner?.name || 'Open'}</small>
                    </button>
                  )
                })}
              </div>
              <button className="primary" onClick={() => go('close')}>
                Clock Out →
              </button>
            </>
          )}
          {view === 'close' && (
            <>
              <h1>Clock Out</h1>
              <div className="actions">
                {people.map((w) => (
                  <button
                    key={w.id}
                    aria-pressed={person === w.id}
                    onClick={() => {
                      setPerson(w.id)
                      msg('')
                    }}
                  >
                    {w.name}
                    {w.closed ? ' ✓' : ''}
                  </button>
                ))}
              </div>
              <article key={person}>
                <h2>
                  {selected.name} · {selected.role}
                </h2>
                <p>Tables · {selected.tables.join(', ') || 'None'}</p>
                <fieldset disabled={selected.closed}>
                  <div className="fields">
                    <label>
                      Worked minutes (test)
                      <input
                        type="number"
                        value={selected.minutes || ''}
                        min="1"
                        max="1440"
                        onChange={(e) => worker(person, { minutes: Number(e.target.value) })}
                      />
                    </label>
                    {personal &&
                      (['sale', 'card', 'cash'] as const).map((key) => (
                        <Amount
                          key={key}
                          label={totals[key]}
                          value={selected[key]}
                          change={(v) =>
                            worker(person, { [key]: v, ...(key === 'cash' ? { returned: false } : {}) })
                          }
                        />
                      ))}
                  </div>
                  {personal && hundredths(selected.cash) > 0 && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={selected.returned}
                        onChange={(e) => worker(person, { returned: e.target.checked })}
                      />
                      I returned {money(hundredths(selected.cash))} in cash tips to the restaurant.
                    </label>
                  )}
                </fieldset>
                {selected.closed ? (
                  <button onClick={() => worker(person, { closed: false, returned: false })}>
                    Reopen sample shift
                  </button>
                ) : (
                  <>
                    {issue && <p className="note">{issue}</p>}
                    <button className="primary" disabled={!!issue} onClick={close}>
                      Clock out {selected.name}
                    </button>
                  </>
                )}
              </article>
              <div className="actions">
                {example}
                <button onClick={() => go('eod')}>Review EOD →</button>
              </div>
            </>
          )}
          {view === 'eod' && (
            <>
              <h1>End of day</h1>
              {personal && (
                <article>
                  <h2>Employee closeouts</h2>
                  <div className="sheet">
                    <table>
                      <thead>
                        <tr>
                          <th>Staff</th>
                          <th>Tables</th>
                          <th>Net sales</th>
                          <th>Card tips</th>
                          <th>Cash returned</th>
                        </tr>
                      </thead>
                      <tbody>
                        {people.map((w) => (
                          <tr key={w.id}>
                            <td>
                              <button
                                onClick={() => {
                                  setPerson(w.id)
                                  go('close')
                                }}
                              >
                                {w.name}
                              </button>
                            </td>
                            <td>{w.tables.join(', ') || '—'}</td>
                            {(['sale', 'card', 'cash'] as const).map((k) => (
                              <td key={k}>{w.closed ? money(hundredths(w[k])) : 'Open'}</td>
                            ))}
                          </tr>
                        ))}
                        <tr>
                          <th>Total</th>
                          <td />
                          {Object.values(result.reported).map((n, i) => (
                            <th key={i}>{money(n)}</th>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </article>
              )}
              <article>
                <h2>{personal ? 'Compare with register' : 'Register totals'}</h2>
                <p>
                  {personal
                    ? 'Use the POS sales and card tips, then enter the actual cash tips received. These are checks, not additional tips.'
                    : 'Record the cash tips separately from cash sales.'}
                </p>
                <div className="fields">
                  {(Object.keys(totals) as (keyof Register)[]).map((k) => (
                    <Amount
                      key={k}
                      label={personal && k === 'cash' ? 'Cash tips counted' : totals[k]}
                      value={register[k]}
                      change={(v) => save({ ...day, register: { ...register, [k]: v } })}
                    />
                  ))}
                </div>
              </article>
              <Summary day={day} />
              {result.errors.map((error) => (
                <p key={error} className="note">
                  {error}
                </p>
              ))}
              <div className="actions">
                <button onClick={() => go('close')}>Review shifts</button>
                <button className="primary" disabled={!!result.errors.length} onClick={complete}>
                  Close day & save
                </button>
              </div>
            </>
          )}
          {view === 'history' && (
            <>
              <h1>Closed days</h1>
              {!history.length ? (
                <p>No days closed yet for {names[site]}.</p>
              ) : (
                <>
                  <select
                    aria-label="Closed date"
                    value={record}
                    onChange={(e) => setRecord(+e.target.value)}
                  >
                    {history.map((h, i) => (
                      <option key={h.date} value={i}>
                        {h.date} · {money(h.result.gross)}
                      </option>
                    ))}
                  </select>
                  <Summary day={history[record].day} saved={history[record].result} />
                  <button onClick={() => go('profile')}>Start next day →</button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
function Summary({ day, saved }: { day: Day; saved?: ReturnType<typeof statement> }) {
  const r = saved ?? statement(day)
  return (
    <article>
      <h2>{saved ? 'Saved distribution' : 'Distribution preview'}</h2>
      <div className="figures">
        {Object.entries({
          'Card tips': r.card,
          'Cash tips': r.cash,
          'Tip pool': r.gross,
          ['House ' + day.rule.house + '%']: r.house,
          'Employee total': r.paid,
          'Cash deposit': r.deposit,
        }).map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{money(value)}</strong>
          </div>
        ))}
      </div>
      <div className="sheet">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Hours</th>
              <th>Points</th>
              <th>Weight</th>
              <th>Tips</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((w) => (
              <tr key={w.id}>
                <td>
                  {w.name} · {w.role}
                </td>
                <td>{(w.minutes / 60).toFixed(2)}</td>
                <td>{day.rule.method === 'points' ? points(w, day.rule) / 100 || '—' : '—'}</td>
                <td>{(w.weight / 6000).toFixed(2)}</td>
                <td>{money(w.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {day.rule.method === 'points' ? 'Hours × points' : 'Hours worked'} · {money(r.unallocated)}{' '}
        unallocated · {money(r.batch)} card batch
      </p>
    </article>
  )
}
