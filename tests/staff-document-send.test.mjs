import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const nodeRequire = createRequire(import.meta.url)
function setup() {
  const state = {
    manager: true,
    employee: { name: 'Example', email: 'person@example.com', schedule_departments: ['cook'] },
    mail: [],
    failed: false,
  }
  const book = {
    id: 'book',
    kind: 'handbook',
    title: 'Handbook',
    version: 2,
    storage_path: 'materials/handbook/example.pdf',
    file_name: 'example.pdf',
    is_current: true,
    effective_date: '2026-01-01',
  }
  const materials = [
    book,
    { ...book, id: 'old', is_current: false },
    { ...book, id: 'future', effective_date: '2030-01-01' },
    { ...book, id: 'private', storage_path: 'staff-legal/employee/private.pdf' },
    { ...book, id: 'other', departments: ['server'] },
  ]
  const db = {
    from(table) {
      return {
        data: table === 'onboarding_materials' ? materials : [],
        select() {
          return this
        },
        eq(k, v) {
          this.data = this.data.filter((x) => x[k] === v)
          return this
        },
        lte(k, v) {
          this.data = this.data.filter((x) => x[k] <= v)
          return this
        },
        order() {
          return this
        },
        maybeSingle() {
          return { data: state.employee }
        },
      }
    },
    storage: {
      from: () => ({
        download: async (path) => (state.failed ? { error: true } : { data: new Blob([path]) }),
      }),
    },
  }
  const modules = {
    '@/lib/routeAuth': { getDashboardViewer: async () => ({ isManager: state.manager }) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/appSettings': { getAppSettings: async () => ({}) },
    '@/lib/onboarding': {
      ONBOARDING_BUCKET: 'test',
      chicagoDate: () => '2026-12-01',
      materialAssigned: (keys, dept) => !keys || keys.some((k) => dept.includes(k)),
    },
    '@/lib/emailUtils': { escapeHtml: (x) => x, sendEmail: async (message) => state.mail.push(message) },
  }
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(readFileSync('src/app/api/staff/legal-documents/send/route.ts', 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    }).outputText,
    {
      exports,
      require: (k) => modules[k] ?? nodeRequire(k),
      Buffer,
      URL,
      Response,
      process: { cwd: () => process.cwd(), env: { RESEND_API_KEY: 'mock' } },
    },
  )
  state.request = (documents, email = 'person@example.com') =>
    exports[documents ? 'POST' : 'GET'](
      new Request(
        'https://local.test/api/staff/legal-documents/send?employee_id=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        documents
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ documents, email }),
            }
          : {},
      ),
    )
  return state
}
test('only current, eligible materials and blank forms appear', async () => {
  const s = setup()
  const data = await (await s.request()).json()
  assert.deepEqual(
    data.documents.map((d) => d.id),
    ['book', 'i9', 'w4'],
  )
  assert.ok(!JSON.stringify(data).includes('storage'))
  assert.equal(s.mail.length, 0)
})
test('reject unauthorized, stale, empty, private, duplicate and incomplete sends', async () => {
  const s = setup()
  s.manager = false
  assert.equal((await s.request()).status, 403)
  assert.equal((await s.request(['i9'])).status, 403)
  s.manager = true
  for (const ids of [[], ['book', 'book'], ['private'], ['other'], ['future'], ['old']])
    assert.ok(!(await s.request(ids)).ok)
  assert.equal((await s.request(['i9'], 'changed@example.com')).status, 409)
  s.failed = true
  assert.equal((await s.request(['i9', 'book'])).status, 502)
  s.employee = null
  assert.equal((await s.request(['w4'])).status, 404)
  assert.equal(s.mail.length, 0)
})
test('one message to saved email with exactly selected attachments', async () => {
  const s = setup()
  assert.ok((await s.request(['book', 'w4'])).ok)
  assert.equal(s.mail.length, 1)
  const message = s.mail[0]
  assert.equal(message.to, s.employee.email)
  assert.equal(message.attachments.length, 2)
  assert.equal(message.attachments[0].filename, 'example.pdf')
  assert.equal(message.attachments[1].content, readFileSync('public/forms/w4-2026.pdf').toString('base64'))
  assert.ok((await s.request(['i9'])).ok)
  assert.equal(s.mail[1].attachments[0].content, readFileSync('public/forms/i9.pdf').toString('base64'))
})
