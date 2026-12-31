'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { ChevronDown, Delete, UserRoundMinus } from 'lucide-react'
import { format, addDays, startOfWeek, endOfWeek, startOfMonth, endOfMonth, parseISO } from 'date-fns'
import {
  capacity,
  distribute,
  duration,
  fits,
  eligible,
  standard,
  status,
  validPlan,
  weekday,
  type Data,
  type Item,
  type Plan,
  type Task,
  type Catalog,
} from '@/lib/prep'
import { getBusinessDate, formatTime } from '@/lib/dateUtils'
import './prep.css'

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
const departmentOrder = ['cook', 'kitchen', 'server', 'manager']
const departmentRank = (key: string) =>
  departmentOrder.includes(key) ? departmentOrder.indexOf(key) : departmentOrder.length
const tabs = ['Daily', 'Items', 'Audit', 'Reports', 'Settings']
type Picks = Record<string, number>
type Draft = { catalogVersion?: number; qty: Picks; scroll: number; plan?: Plan }
type Pass = { token: string; name: string; isManager: boolean; expires: number }
const unitGroups = {
  'Count & packaging': {
    container: 'Container',
    batch: 'Batch',
    piece: 'Piece',
    portion: 'Portion',
    bag: 'Bag',
    box: 'Box',
    tray: 'Tray',
    pan: 'Pan',
    bottle: 'Bottle',
    jar: 'Jar',
    case: 'Case',
    dozen: 'Dozen',
  },
  Weight: { g: 'Gram (g)', kg: 'Kilogram (kg)', oz: 'Ounce (oz)', lb: 'Pound (lb)' },
  Volume: {
    mL: 'Milliliter (mL)',
    L: 'Liter (L)',
    'fl oz': 'Fluid ounce (fl oz)',
    tsp: 'Teaspoon (tsp)',
    tbsp: 'Tablespoon (tbsp)',
    cup: 'Cup',
    pt: 'Pint (pt)',
    qt: 'Quart (qt)',
    gal: 'Gallon (gal)',
  },
}
function UnitPicker({ unit, onChange }: { unit: string; onChange: (value: string) => void }) {
  const [custom, setCustom] = useState(
    () => !Object.values(unitGroups).some((group) => Object.hasOwn(group, unit)),
  )
  const previous = useRef(custom ? unit : '')
  return (
    <>
      <label>
        Unit
        <select
          aria-label="Unit"
          value={custom ? '' : unit}
          onChange={(e) => {
            const value = e.target.value
            if (custom) previous.current = unit
            setCustom(!value)
            onChange(value || previous.current)
          }}
        >
          {Object.entries(unitGroups).map(([group, options]) => (
            <optgroup label={group} key={group}>
              {Object.entries(options).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
          <option value="">Custom…</option>
        </select>
      </label>
      {custom && (
        <label>
          Custom unit
          <input
            required
            maxLength={24}
            placeholder="e.g. scoop"
            value={unit}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      )}
    </>
  )
}

export default function Prep() {
  const [pass, unlock] = useState<Pass>()
  const [entry, reset] = useState(0)
  useEffect(() => {
    const lock = () => {
      unlock(undefined)
      reset((n) => n + 1)
    }
    const timer = pass ? setTimeout(lock, Math.max(0, pass.expires - Date.now())) : undefined
    window.addEventListener('prep-lock', lock)
    window.addEventListener('pagehide', lock)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('prep-lock', lock)
      window.removeEventListener('pagehide', lock)
    }
  }, [pass])
  if (pass) return <Board pass={pass} lock={() => unlock(undefined)} />
  return <PrepKeypad key={entry} unlock={unlock} />
}

function PrepKeypad({ unlock }: { unlock: (pass: Pass) => void }) {
  const [length, setLength] = useState(0)
  const [error, fail] = useState('')
  const [waiting, wait] = useState(false)
  const digits = useRef('')
  const request = useRef<AbortController | null>(null)
  const press = useCallback(
    async (key: string) => {
      if (request.current) return
      fail('')
      digits.current =
        key === 'Escape' ? '' : key === 'Backspace' ? digits.current.slice(0, -1) : digits.current + key
      setLength(digits.current.length)
      if (digits.current.length !== 4) return
      const pin = digits.current
      digits.current = ''
      const controller = new AbortController()
      request.current = controller
      wait(true)
      try {
        const res = await fetch('/api/prep/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pin }),
          signal: controller.signal,
        })
        const result = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok) fail(result.error || 'Check your PIN and try again.')
        else unlock(result)
      } catch {
        if (!controller.signal.aborted) fail('Unable to verify your PIN. Try again.')
      } finally {
        request.current = null
        if (!controller.signal.aborted) {
          wait(false)
          setLength(0)
        }
      }
    },
    [unlock],
  )
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing)
        return
      if (document.querySelector('[role="dialog"],dialog[open]')) return
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,select,[contenteditable=true]')
      )
        return
      const key = /^Numpad[0-9]$/.test(event.code) ? event.code.slice(-1) : event.key
      if (!/^[0-9]$/.test(key) && !['Backspace', 'Escape', 'Delete'].includes(key)) return
      event.preventDefault()
      if (!event.repeat) void press(key === 'Delete' ? 'Backspace' : key)
    }
    window.addEventListener('keydown', handle)
    return () => {
      window.removeEventListener('keydown', handle)
      request.current?.abort()
    }
  }, [press])
  return (
    <section className="prep prep-entry">
      <div className="prep-pad" aria-busy={waiting}>
        <h1>Prep Board</h1>
        <p>Enter your employee PIN</p>
        <div
          className="pin-dots"
          role="status"
          aria-label={waiting ? 'Checking PIN' : length + ' of 4 digits entered'}
        >
          {[0, 1, 2, 3].map((i) => (
            <span key={i} data-filled={i < length} />
          ))}
        </div>
        <div className="pad-keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Escape', '0', 'Backspace'].map((key) => (
            <button
              type="button"
              key={key}
              disabled={waiting}
              aria-label={key === 'Backspace' ? 'Delete last digit' : key === 'Escape' ? 'Clear PIN' : key}
              onClick={() => press(key)}
            >
              {key === 'Backspace' ? <Delete size={26} /> : key === 'Escape' ? 'Clear' : key}
            </button>
          ))}
        </div>
        {waiting && <p role="status">Checking…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  )
}
function Board({ pass, lock }: { pass: Pass; lock: () => void }) {
  const manager = pass.isManager
  const token = pass.token
  const [date, setDate] = useState(''),
    [dept, setDept] = useState(''),
    [tab, setTab] = useState('Daily')
  const [data, setData] = useState<Data>(),
    [message, msg] = useState(''),
    [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<Draft>({ qty: {}, scroll: 0 })
  const cache = useRef(new Map<string, Draft>()),
    grid = useRef<HTMLDivElement>(null)
  const [edit, setEdit] = useState<Item>(),
    [move, setMove] = useState<number>(),
    [monthly, month] = useState(false)
  const [print, setPrint] = useState<Plan>()
  const auditSave = useRef<Promise<boolean> | null>(null)
  const [leaving, setLeaving] = useState(false)
  const dailyDate = useRef('')
  const [now, tick] = useState(() => new Date())
  useEffect(() => {
    const requested = manager ? new URLSearchParams(location.search).get('tab') : null
    const initial = requested === 'History' ? 'Audit' : requested
    if (initial && tabs.includes(initial)) setTab(initial)
    setDate(iso(addDays(getBusinessDate(), initial === 'Audit' || initial === 'Reports' ? 0 : 1)))
    const timer = setInterval(() => tick(new Date()), 30000)
    return () => clearInterval(timer)
  }, [manager])
  const url = '/api/prep?date=' + date + '&dept=' + encodeURIComponent(dept)
  useEffect(() => {
    if (!date) return
    const abort = new AbortController()
    fetch(url, { headers: { 'x-prep-pass': token }, signal: abort.signal, cache: 'no-store' })
      .then(async (res) => {
        const d: Data = await res.json()
        if (!res.ok) throw Error((d as unknown as { error: string }).error)
        const saved = d.plans.find((p) => p.date === date)
        const qty: Picks = {}
        if (saved) for (const t of saved.tasks) qty[t.id] = (qty[t.id] || 0) + t.qty
        else if (d.catalog.auto)
          for (const i of d.catalog.items)
            if (i.active) qty[i.id] = d.suggestions?.[i.id] ?? standard(i, date, d.plans)
        if (!abort.signal.aborted) {
          const cached = cache.current.get(date + d.department)
          const current = cached?.plan
          const unchanged =
            current &&
            cached.catalogVersion === (d.versions.catalog || 0) &&
            current.source === d.today.source &&
            JSON.stringify(current.staff) === JSON.stringify(d.today.staff)
          setDraft(cached ? { ...cached, plan: unchanged ? current : undefined } : { qty, scroll: 0 })
          setData(d)
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) msg(e.message)
      })
    return () => abort.abort()
  }, [url, date, token])
  const { qty, plan } = draft
  useEffect(() => {
    if (grid.current) grid.current.scrollTop = draft.scroll
  }, [draft.scroll, tab, plan, data])
  if (!data)
    return (
      <div className="p-8">
        {message || 'Loading prep…'} {message && <button onClick={() => location.reload()}>Reload</button>}
      </div>
    )
  const d = data,
    { department, catalog, plans, today } = d
  const label = d.departments.find((x) => x.key === department)?.label
  const saved = plans.find((p) => p.date === date)
  const businessDay = iso(getBusinessDate(now))
  const recent = plans
    .filter((p) => p.date <= businessDay || p.date === date)
    .sort((a, b) => b.date.localeCompare(a.date))
  const items = catalog.items.filter((i) => i.active)
  const excluded = d.people.filter((person) => edit?.unavailable?.includes(person.id))
  const selected = items.filter((i) => qty[i.id] > 0)
  const minutes = selected.reduce((n, i) => n + qty[i.id] * i.minutes, 0)
  function navigate(next: string, key: string) {
    if (busy) return
    if (next === date && key === department) return
    auditSave.current = null
    cache.current.set(date + department, {
      ...draft,
      catalogVersion: d.versions.catalog || 0,
      scroll: grid.current?.scrollTop ?? draft.scroll,
    })
    setPrint(undefined)
    setData(undefined)
    setEdit(undefined)
    setMove(undefined)
    msg('')
    setDate(next)
    setDept(key)
  }
  function change(id: string, n: number) {
    setDraft({ ...draft, qty: { ...qty, [id]: Math.max(0, Math.min(9999, Math.round(n))) } })
  }
  function preview() {
    const tasks = selected.map((i) => ({ ...i, qty: qty[i.id], who: '' }))
    setDraft({ ...draft, scroll: grid.current?.scrollTop ?? 0, plan: distribute({ ...today, tasks }, plans) })
  }
  function paper(p: Plan) {
    setPrint(p)
    setTimeout(() => window.print(), 120)
  }
  async function exitAudit() {
    // A quantity field can start its autosave on the same tap as Save & Exit.
    const invalid = document.querySelector<HTMLInputElement>('.audit input:invalid')
    if (invalid) {
      invalid.reportValidity()
      return
    }
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    setLeaving(true)
    if (auditSave.current && !(await auditSave.current)) {
      setLeaving(false)
      msg('Correction not saved. Check the change and try again before exiting.')
      return
    }
    lock()
    if (window.location.protocol !== 'file:') window.location.replace('/')
  }
  function save(action: string, fields: object) {
    if (busy || leaving) return
    const request = persist(action, fields)
    if (action === 'correct') auditSave.current = request
    return request
  }
  async function persist(action: string, fields: object): Promise<boolean> {
    const key = action === 'catalog' ? 'catalog' : date
    setBusy(true)
    msg('')
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-prep-pass': token },
        body: JSON.stringify({
          action,
          version: d.versions[key] || 0,
          catalogVersion: d.versions.catalog || 0,
          ...fields,
        }),
      })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      if (action === 'create') {
        setData({ ...d, submitted: true })
        paper(result.payload)
        msg('List created by ' + pass.name)
        return true
      }
      const versions = { ...d.versions, [key]: (d.versions[key] || 0) + 1 }
      setData(
        key === 'catalog'
          ? { ...d, versions, catalog: result.payload }
          : { ...d, versions, plans: [...plans.filter((p) => p.date !== date), result.payload] },
      )
      if (key === 'catalog') {
        setEdit(undefined)
        setDraft({ ...draft, plan: undefined })
        if (result.payload.open !== catalog.open) {
          const fresh = await fetch(url, { headers: { 'x-prep-pass': token }, cache: 'no-store' })
          if (!fresh.ok) throw Error('Settings saved. Reload to refresh shifts.')
          setData(await fresh.json())
        }
      } else if (action === 'submit') {
        paper(result.payload)
        setTab('Audit')
        setDraft({ ...draft, plan: undefined })
      }
      msg('Saved')
      return true
    } catch (e) {
      msg(e instanceof Error ? e.message : 'Save failed')
      return false
    } finally {
      setBusy(false)
    }
  }
  function update(c: Catalog) {
    return save('catalog', { catalog: c })
  }
  function revise(tasks: Task[]) {
    if (!plan) return
    const totals: Picks = {}
    for (const t of tasks) totals[t.id] = (totals[t.id] || 0) + t.qty
    setDraft({ ...draft, qty: totals, plan: { ...plan, tasks } })
  }
  function assign(index: number, id: string) {
    if (!plan) return
    const tasks = plan.tasks.map((t, i) => (i === index ? { ...t, who: id, locked: !!id } : t))
    const person = plan.staff.find((s) => s.id === id)
    if (
      person &&
      !fits(
        person,
        tasks.filter((t) => t.who === id),
      )
    ) {
      msg('Check employee availability, qualifications, time and deadline.')
      return
    }
    revise(tasks)
    setMove(undefined)
    msg('')
  }
  return (
    <section className="prep" aria-busy={busy}>
      <header>
        <strong>Prep Board</strong>
        {(manager ? tabs : []).map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              if (busy) return
              if (tab === 'Daily') dailyDate.current = date
              if (t === 'Daily' && (tab === 'Audit' || tab === 'Reports'))
                navigate(dailyDate.current || iso(addDays(getBusinessDate(), 1)), department)
              setTab(t)
              if ((t === 'Audit' || t === 'Reports') && tab === 'Daily' && (!saved || date > businessDay)) {
                const last = recent.find((p) => p.date <= businessDay)
                if (last) navigate(last.date, department)
              }
              setEdit(undefined)
              setMove(undefined)
              msg('')
            }}
          >
            {t}
          </button>
        ))}
        <button onClick={lock} disabled={busy} title="Lock Prep Board">
          {pass.name} · Lock
        </button>
        <div className="dates">
          <button
            disabled={!manager && date <= iso(now)}
            aria-label="Previous day"
            onClick={() => navigate(iso(addDays(parseISO(date), -1)), department)}
          >
            ‹
          </button>
          <input
            min={manager ? undefined : iso(now)}
            aria-label="Prep date"
            type="date"
            value={date}
            onChange={(e) => e.target.value && navigate(e.target.value, department)}
          />
          <button aria-label="Next day" onClick={() => navigate(iso(addDays(parseISO(date), 1)), department)}>
            ›
          </button>
        </div>
      </header>
      <nav>
        {[...d.departments]
          .sort((a, b) => departmentRank(a.key) - departmentRank(b.key))
          .map((a) => (
            <button aria-pressed={a.key === department} key={a.key} onClick={() => navigate(date, a.key)}>
              {a.label}
            </button>
          ))}
        {tab === 'Daily' && !plan && !d.submitted && (
          <>
            <button
              className="push"
              onClick={() =>
                setDraft({
                  ...draft,
                  qty: Object.fromEntries(
                    items.map((i) => [i.id, d.suggestions?.[i.id] ?? standard(i, date, plans)]),
                  ),
                })
              }
            >
              Load Standard Prep
            </button>
            <button onClick={() => setDraft({ ...draft, qty: {} })}>Clear</button>
          </>
        )}
      </nav>
      {message && (
        <button role="status" onClick={() => msg('')}>
          {message} ×
        </button>
      )}
      {!manager && d.submitted && (
        <article>
          <h2>
            {label} · {date}
          </h2>
          <p>This list has already been submitted. Only a manager can change it.</p>
          {print?.date === date && <button onClick={() => paper(print)}>Reprint</button>}{' '}
          <button onClick={lock}>Done & lock</button>
        </article>
      )}
      {tab === 'Daily' &&
        !d.submitted &&
        (!plan ? (
          <>
            <div className="tiles" ref={grid}>
              {items.map((i) => {
                const n = qty[i.id] ?? 0,
                  base = i.days[weekday(date)]
                return (
                  <article key={i.id} className={n ? 'chosen' : ''}>
                    <button
                      className="pick"
                      aria-pressed={!!n}
                      onClick={() => change(i.id, n ? 0 : base || 1)}
                    >
                      {n ? '✓ ' : ''}
                      {i.name}
                      <small>{i.unit}</small>
                    </button>
                    <div className="counter">
                      <button aria-label={'Decrease ' + i.name} onClick={() => change(i.id, (n || base) - 1)}>
                        −
                      </button>
                      <input
                        aria-label={i.name + ' quantity'}
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={n || base || ''}
                        placeholder="0"
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => change(i.id, +e.target.value)}
                      />
                      <button aria-label={'Increase ' + i.name} onClick={() => change(i.id, (n || base) + 1)}>
                        +
                      </button>
                    </div>
                  </article>
                )
              })}
              {!items.length && !manager && <p>No active items. Ask a manager to add items.</p>}
              {!items.length && manager && (
                <button style={{ gridColumn: '1/-1' }} onClick={() => setTab('Items')}>
                  + Add your first {label} prep item
                </button>
              )}
            </div>
            <footer>
              <b>{format(parseISO(date), 'EEE, MMM d')}</b> {selected.length} selected · {minutes} min{' '}
              {saved && <button onClick={() => setTab('Audit')}>View submitted list</button>}
              <button
                className="primary push"
                disabled={busy || !selected.length}
                onClick={
                  manager
                    ? preview
                    : () => save('create', { items: selected.map((i) => ({ id: i.id, qty: qty[i.id] })) })
                }
              >
                {manager ? 'View assignments →' : 'Auto-assign & print'}
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="scroll">
              <h2>
                {plan.source} schedule · {formatTime(catalog.open)} opening · 90% capacity
              </h2>
              {!validPlan(plan) && (
                <p className="warn">
                  Resolve unassigned tasks or time conflicts before submitting. Check shift times, deadlines
                  and qualifications.
                </p>
              )}
              <div className="staff">
                {[...plan.staff, { id: '', name: 'Unassigned', start: 0, end: 0 }].map((s) => {
                  const mine = plan.tasks.filter((t) => t.who === s.id)
                  if (!s.id && !mine.length) return null
                  const used = mine.reduce((n, t) => n + duration(t), 0)
                  return (
                    <article
                      key={s.id}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => assign(Number(e.dataTransfer.getData('text/plain')), s.id)}
                    >
                      <h2>
                        {s.name}{' '}
                        {s.id && (
                          <small>
                            {used} / {capacity(s)} min
                          </small>
                        )}
                      </h2>
                      {s.id && <progress max={capacity(s)} value={used} />}
                      {s.id && !fits(s, mine) && <p className="warn">Time conflict</p>}
                      {mine.map((t, j) => {
                        const k = plan.tasks.indexOf(t)
                        return (
                          <div
                            className="task"
                            key={k}
                            draggable
                            onDragStart={(e) => e.dataTransfer.setData('text/plain', String(k))}
                          >
                            <b>
                              {j + 1}. {t.name}
                            </b>{' '}
                            <small>
                              {formatTime(t.due)} · {duration(t)} min
                            </small>
                            {!s.id && !plan.staff.some((person) => eligible(t, person.id)) && (
                              <p className="warn">
                                No eligible employee on this shift. Check Unavailable and Qualified employees.
                              </p>
                            )}
                            <div>
                              <input
                                aria-label={t.name + ' quantity'}
                                type="number"
                                value={t.qty}
                                min="1"
                                max="9999"
                                onFocus={(e) => e.target.select()}
                                onChange={(e) =>
                                  revise(
                                    plan.tasks.map((x) =>
                                      x === t
                                        ? {
                                            ...t,
                                            qty: Math.min(9999, Math.max(1, Math.round(+e.target.value))),
                                          }
                                        : x,
                                    ),
                                  )
                                }
                              />{' '}
                              {t.unit}
                              {t.locked && (
                                <button
                                  onClick={() =>
                                    revise(plan.tasks.map((x) => (x === t ? { ...t, locked: false } : x)))
                                  }
                                >
                                  Unlock
                                </button>
                              )}
                              <button onClick={() => setMove(move === k ? undefined : k)}>Move</button>
                            </div>
                            {move === k && (
                              <div>
                                {plan.staff
                                  .filter((person) => eligible(t, person.id))
                                  .map((person) => (
                                    <button key={person.id} onClick={() => assign(k, person.id)}>
                                      {person.name} ·{' '}
                                      {capacity(person) -
                                        plan.tasks
                                          .filter((x) => x.who === person.id)
                                          .reduce((n, x) => n + duration(x), 0)}{' '}
                                      min free
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </article>
                  )
                })}
              </div>
            </div>
            <footer>
              <button
                onClick={() => {
                  setDraft({ ...draft, plan: undefined })
                  setMove(undefined)
                }}
              >
                Back
              </button>
              <button
                onClick={() => {
                  setMove(undefined)
                  setDraft({ ...draft, plan: distribute(plan, plans) })
                }}
              >
                Rebalance
              </button>
              <button
                className="primary push"
                disabled={busy || !validPlan(plan)}
                onClick={() => {
                  if (!saved || confirm('Replace the submitted list with this revision?'))
                    void save('submit', plan)
                }}
              >
                Submit & Print
              </button>
            </footer>
          </>
        ))}
      {tab === 'Items' && (
        <div className="scroll">
          {!edit ? (
            <>
              <button
                className="primary"
                onClick={() =>
                  setEdit({
                    id: crypto.randomUUID(),
                    name: '',
                    unit: 'batch',
                    days: Array(7).fill(1),
                    due: catalog.open,
                    points: 1,
                    minutes: 5,
                    active: true,
                    split: false,
                    qualified: [],
                  })
                }
              >
                + Add {label} item
              </button>
              {catalog.items.map((i) => (
                <div className="row" key={i.id}>
                  <b>{i.name}</b>
                  {!i.active && 'Inactive'} · {i.minutes} min / {i.unit} · {i.points} pts · Due{' '}
                  {formatTime(i.due)}
                  <button className="push" onClick={() => setEdit(i)}>
                    Edit
                  </button>
                </div>
              ))}
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void update({
                  ...catalog,
                  items: catalog.items.some((i) => i.id === edit.id)
                    ? catalog.items.map((i) => (i.id === edit.id ? edit : i))
                    : [...catalog.items, edit],
                })
              }}
            >
              <h2>{label} prep item</h2>
              <div className="fields">
                {(['name', 'unit', 'minutes', 'points', 'due'] as const).map((key, index) =>
                  key === 'unit' ? (
                    <UnitPicker
                      key={edit.id}
                      unit={edit.unit}
                      onChange={(unit) => setEdit({ ...edit, unit })}
                    />
                  ) : (
                    <label key={key}>
                      {['Item name', 'Unit', 'Minutes per unit', 'Difficulty (1–5)', 'Due time'][index]}
                      <input
                        required
                        type={index < 2 ? 'text' : index === 4 ? 'time' : 'number'}
                        min={index === 2 || index === 3 ? 1 : undefined}
                        max={index === 3 ? 5 : undefined}
                        value={edit[key]}
                        onChange={(e) =>
                          setEdit({
                            ...edit,
                            [key]: index === 2 || index === 3 ? +e.target.value : e.target.value,
                          })
                        }
                      />
                    </label>
                  ),
                )}
              </div>
              <h2>Quantity by weekday</h2>
              <Weekdays days={edit.days} change={(days) => setEdit({ ...edit, days })} />
              <details className="exclusions">
                <summary aria-describedby="unavailable-help">
                  <UserRoundMinus size={21} aria-hidden /> Unavailable
                  <span className="push">
                    {excluded.length ? excluded.length + ' selected' : 'Select employees'}
                  </span>
                  <ChevronDown size={22} aria-hidden />
                </summary>
                <div className="employee-options">
                  {!d.people.length && <p>No active employees in {label}.</p>}
                  {d.people.map((p) => (
                    <label key={p.id}>
                      <input
                        type="checkbox"
                        checked={edit.unavailable?.includes(p.id) ?? false}
                        onChange={(e) => {
                          const ids = edit.unavailable ?? []
                          setEdit({
                            ...edit,
                            unavailable: e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id),
                          })
                        }}
                      />{' '}
                      {p.name}
                    </label>
                  ))}
                </div>
              </details>
              <div className="exclusion-help" id="unavailable-help">
                Employees checked here will never be assigned this prep item, even when you move tasks
                manually.
                {excluded.length > 0 && <b>Excluded: {excluded.map((p) => p.name).join(', ')}</b>}
                {d.people.length > 0 && !d.people.some((p) => eligible(edit, p.id)) && (
                  <strong role="alert">
                    No one can take this item. Check availability and qualifications.
                  </strong>
                )}
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={edit.split}
                  onChange={() => setEdit({ ...edit, split: !edit.split })}
                />{' '}
                Allow splitting when needed
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={edit.active}
                  onChange={() => setEdit({ ...edit, active: !edit.active })}
                />{' '}
                Active
              </label>
              <details>
                <summary>
                  Qualified employees · {edit.qualified.length || 'Everyone scheduled in this department'}
                </summary>
                {d.people.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={edit.qualified.includes(p.id)}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          qualified: e.target.checked
                            ? [...edit.qualified, p.id]
                            : edit.qualified.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </details>
              <button type="button" onClick={() => setEdit(undefined)}>
                Cancel
              </button>{' '}
              <button disabled={busy} className="primary">
                Save item
              </button>
            </form>
          )}
        </div>
      )}
      {tab === 'Settings' && (
        <div className="scroll">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              void update({ ...catalog, auto: f.has('auto'), open: String(f.get('open')) })
            }}
          >
            <h2>{label} settings</h2>
            <label>
              Opening time <input name="open" type="time" defaultValue={catalog.open} required />
            </label>
            <label>
              <input type="checkbox" name="auto" defaultChecked={catalog.auto} /> Automatically select
              standard prep on new lists
            </label>
            <p>
              After four submitted lists for the same weekday, standard prep selects items used at least 70%
              of the time and suggests their median quantity. Only the last eight matching lists within 180
              days count.
            </p>
            <p>
              Employees must start at least 30 minutes before opening. Prep uses up to 90% of the available
              shift before opening. Difficulty 4–5 rotates over seven days.
            </p>
            <button className="primary" disabled={busy}>
              Save settings
            </button>
          </form>
        </div>
      )}
      {tab === 'Audit' && (
        <div className="audit">
          <aside>
            <h2>Submitted days</h2>
            {recent.map((p) => {
              const missed = p.tasks.filter((t) => t.done != null && t.done < t.qty).length
              return (
                <button
                  key={p.date}
                  aria-pressed={date === p.date}
                  onClick={() => navigate(p.date, department)}
                >
                  {format(parseISO(p.date), 'EEE, MMM d')}
                  <small>
                    {p.tasks.length} tasks{missed ? ' · ' + missed + ' unfinished' : ''}
                  </small>
                </button>
              )
            })}
            {!recent.length && <p>No recent submissions</p>}
          </aside>
          <div className="scroll" key={date}>
            <h2>{format(parseISO(date), 'EEEE, MMMM d, yyyy')}</h2>
            {!saved ? (
              'Choose a submitted day or use the date picker to find an older list.'
            ) : (
              <>
                <p>Uncheck unfinished items. Changes save automatically under the original assignee.</p>
                <b>Created by {saved.creator?.name ?? 'Unrecorded'} · </b>
                <button onClick={() => paper(saved)}>Reprint</button> {saved.source} schedule
                {JSON.stringify(today.staff) !== JSON.stringify(saved.staff) && (
                  <p className="warn">The schedule has changed since submission.</p>
                )}
                {saved.staff
                  .filter((person) => saved.tasks.some((t) => t.who === person.id))
                  .map((person) => (
                    <section key={person.id}>
                      <h2>{person.name}</h2>
                      {saved.tasks.map((t, k) =>
                        t.who !== person.id ? null : (
                          <div
                            key={k}
                            className={'row ' + (t.done != null && t.done < t.qty ? 'unfinished' : '')}
                          >
                            <label className="checktask">
                              <input
                                aria-label={'Completed ' + t.name + ' by ' + person.name}
                                type="checkbox"
                                checked={(t.done ?? t.qty) === t.qty}
                                disabled={busy}
                                onChange={(e) =>
                                  save('correct', {
                                    done: saved.tasks.map((x) =>
                                      x === t ? (e.target.checked ? t.qty : 0) : x.done,
                                    ),
                                  })
                                }
                              />
                              <b>{t.name}</b>
                            </label>
                            <span>{status(t, date, now)}</span>
                            <span className="push">
                              Completed{' '}
                              <input
                                required
                                key={String(t.done)}
                                aria-label={'Completed quantity ' + t.name}
                                type="number"
                                min="0"
                                max={t.qty}
                                defaultValue={t.done ?? t.qty}
                                disabled={busy}
                                onBlur={(e) => {
                                  const n = Number(e.target.value)
                                  if (n !== (t.done ?? t.qty) && e.target.checkValidity())
                                    void save('correct', {
                                      done: saved.tasks.map((x) => (x === t ? n : x.done)),
                                    })
                                }}
                              />{' '}
                              / {t.qty} {t.unit}
                            </span>
                            <button
                              disabled={busy}
                              onClick={() =>
                                save('correct', {
                                  done: saved.tasks.map((x) =>
                                    x === t ? (t.done === undefined ? t.qty : null) : x.done,
                                  ),
                                })
                              }
                            >
                              {t.done === undefined ? 'Verify' : 'Reset'}
                            </button>
                          </div>
                        ),
                      )}
                    </section>
                  ))}
              </>
            )}
          </div>
        </div>
      )}
      {tab === 'Audit' && (
        <footer>
          <span aria-live="polite">{busy ? 'Saving…' : 'Changes save automatically'}</span>
          <button className="primary push" disabled={leaving} onClick={exitAudit}>
            Save &amp; Exit
          </button>
        </footer>
      )}
      {tab === 'Reports' && (
        <div className="scroll">
          <button aria-pressed={!monthly} onClick={() => month(false)}>
            Weekly
          </button>{' '}
          <button aria-pressed={monthly} onClick={() => month(true)}>
            Monthly
          </button>
          <Report
            key={department + date + monthly}
            {...{ plans, monthly, date, now }}
            audit={(day) => {
              setTab('Audit')
              navigate(day, department)
            }}
          />
        </div>
      )}
      {print && (
        <div className="paper">
          <style>{'@page { size: letter landscape; margin: 12mm }'}</style>
          <h1>
            {label} prep · {format(parseISO(print.date), 'EEEE, MMMM d, yyyy')}
          </h1>
          {print.creator && <p>Created by {print.creator.name}</p>}
          {print.staff.map((s) => {
            const tasks = print.tasks.filter((t) => t.who === s.id)
            return tasks.length ? (
              <section key={s.id}>
                <h2>{s.name}</h2>
                {tasks.map((t, i) => (
                  <div key={i}>
                    □ {i + 1}. {t.name}
                    <span>
                      {t.qty} {t.unit}
                    </span>
                    <span>{formatTime(t.due)}</span>
                  </div>
                ))}
              </section>
            ) : null
          })}
        </div>
      )}
    </section>
  )
}

function Report({
  plans,
  monthly,
  date,
  now,
  audit,
}: {
  plans: Plan[]
  monthly: boolean
  date: string
  now: Date
  audit: (date: string) => void
}) {
  const [person, select] = useState('')
  const ref = parseISO(date)
  const start = iso(monthly ? startOfMonth(ref) : startOfWeek(ref, { weekStartsOn: 1 })),
    end = iso(monthly ? endOfMonth(ref) : endOfWeek(ref, { weekStartsOn: 1 }))
  const rows = plans
    .filter((p) => p.date >= start && p.date <= end)
    .flatMap((p) =>
      p.tasks.map((t) => ({
        ...t,
        day: p.date,
        state: status(t, p.date, now),
        employee: p.staff.find((s) => s.id === t.who)?.name,
      })),
    )
  const individual = rows.filter((t) => t.who === person).sort((a, b) => b.day.localeCompare(a.day))
  if (person && individual.length)
    return (
      <>
        <button onClick={() => select('')}>← All employees</button>
        <h2>
          {individual[0].employee} · {start} – {end}
        </h2>
        <table>
          <thead>
            <tr>
              {['Audit date', 'Task', 'Due', 'Assigned', 'Completed', 'Status'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {individual.map((t, index) => (
              <tr key={index} className={t.done != null && t.done < t.qty ? 'unfinished' : ''}>
                <td>
                  <button onClick={() => audit(t.day)}>{format(parseISO(t.day), 'EEE, MMM d')}</button>
                </td>
                <td>{t.name}</td>
                <td>{formatTime(t.due)}</td>
                <td>
                  {t.qty} {t.unit}
                </td>
                <td>{t.state === 'Pending' ? '—' : (t.done ?? t.qty)}</td>
                <td>{t.state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    )
  return (
    <>
      <h2>
        {start} – {end}
      </h2>
      <table>
        <thead>
          <tr>
            {[
              'Employee',
              'Tasks',
              'Minutes',
              'Hard',
              'Verified',
              'Assumed',
              'Partial',
              'Missed',
              'Pending',
              'Complete',
            ].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {['', ...new Set(rows.map((t) => t.who))].map((id) => {
            const a = rows.filter((t) => !id || t.who === id)
            const n = (state: string) => a.filter((t) => t.state === state).length
            const due = a.length - n('Pending')
            return (
              <tr key={id}>
                <td>
                  {id ? (
                    <button className="person" onClick={() => select(id)}>
                      {a[0].employee} ›
                    </button>
                  ) : (
                    'Total'
                  )}
                </td>
                <td>{a.length}</td>
                <td>{a.reduce((v, t) => v + duration(t), 0)}</td>
                <td>{a.filter((t) => t.points >= 4).length}</td>
                {['Verified', 'Assumed complete', 'Partial', 'Incomplete', 'Pending'].map((k) => (
                  <td key={k}>{n(k)}</td>
                ))}
                <td>{due ? Math.round((100 * (n('Verified') + n('Assumed complete'))) / due) + '%' : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </>
  )
}

function Weekdays({ days, change }: { days: number[]; change: (days: number[]) => void }) {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, select] = useState(0)
  const [digits, setDigits] = useState<string | null>(null)
  function press(key: string) {
    if (key === 'Done') {
      if (digits === '') return
      if (digits !== null) change(days.map((n, i) => (i === index ? Number(digits) : n)))
      dialog.current?.close()
    } else if (key === 'Clear') setDigits('')
    else if (key === 'Backspace') setDigits((old) => (old ?? String(days[index])).slice(0, -1))
    else setDigits((old) => ((old || '') + key).replace(/^0+(?=.)/, '').slice(0, 4))
  }
  return (
    <>
      <div className="weekdays">
        {names.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              select(i)
              setDigits(null)
              dialog.current?.showModal()
            }}
          >
            {name}
            <b>{days[i]}</b>
          </button>
        ))}
      </div>
      <dialog
        ref={dialog}
        className="qty-modal"
        aria-label={names[index] + ' quantity'}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          const key = e.key === 'Enter' ? 'Done' : e.key === 'Delete' ? 'Clear' : e.key
          if (/^[0-9]$/.test(key) || ['Clear', 'Backspace', 'Done'].includes(key)) {
            e.preventDefault()
            press(key)
          }
        }}
      >
        <div className="row">
          <b>{names[index]} quantity</b>
          <output className="push">{digits ?? days[index]}</output>
        </div>
        <div className="pad-keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Backspace'].map((key) => (
            <button type="button" key={key} aria-label={key} onClick={() => press(key)}>
              {key === 'Backspace' ? <Delete /> : key}
            </button>
          ))}
        </div>
        <div className="row">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={digits === ''} onClick={() => press('Done')}>
            Done
          </button>
        </div>
      </dialog>
    </>
  )
}
