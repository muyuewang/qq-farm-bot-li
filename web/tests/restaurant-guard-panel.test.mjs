import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { effectScope, nextTick, reactive } from 'vue'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript } = require('vue/compiler-sfc')

const file = new URL('../src/components/restaurant/RestaurantGuardPanel.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file.pathname })
const { content } = compileScript(descriptor, { id: 'restaurant-guard' })
const { outputText } = ts.transpileModule(content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})
const pending = { id: 'item-a', label: '补货', message: '结果不明', createdAt: 1700000000000 }
const report = { day: '2026-12-29', runs: 2, spent: 10, vouchers: 2, diamonds: 1, pending: [pending] }

function mount(t, connected = true) {
  const calls = []
  const defer = (url, options, body) => new Promise((resolve, reject) => {
    calls.push({ url, options, body, reject, finish: data => resolve({ data: { ok: true, data } }) })
  })
  const imports = {
    'vue': { ...require('vue'), onBeforeUnmount: fn => t.after(fn) },
    '@/api': {
      __esModule: true,
      default: { get: defer, post: (url, body, options) => defer(url, options, body) },
      getApiErrorMessage: error => error.message,
    },
  }
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(key => imports[key] || {}, mod, mod.exports)
  const props = reactive({ accountId: '1', connected, dirty: false, revision: 0 })
  const scope = effectScope()
  t.after(() => scope.stop())
  const state = scope.run(() => mod.exports.default.setup(props, { expose() {} }))
  return { props, calls, state }
}

test('offline makes no requests, preview requires an explicit click and is read-only', async (t) => {
  const { props, calls, state } = mount(t, false)
  await state.request('preview')
  assert.deepEqual(calls, [])
  props.connected = true
  await nextTick()
  assert.deepEqual(calls.map(x => x.url), ['/api/restaurant/automation-report'])
  calls[0].finish(report)
  await nextTick()
  props.dirty = true
  const read = state.request('preview')
  assert.equal(calls[1].url, '/api/restaurant/automation-preview')
  assert.equal(calls[1].body, undefined)
  assert.equal(calls[1].options.headers['x-account-id'], '1')
  calls[1].finish({ items: [], estimatedCost: 45, notes: [] })
  await read
  assert.equal(state.preview.value.estimatedCost, 45)
  props.revision++
  await nextTick()
  assert.equal(state.preview.value, undefined)
  assert.equal(calls[2].url, '/api/restaurant/automation-report')
})

test('switching accounts aborts the old request and discards late responses and selections', async (t) => {
  const { props, calls, state } = mount(t)
  state.pending.value = pending
  props.accountId = '2'
  await nextTick()
  assert.ok(calls[0].options.signal.aborted)
  assert.equal(state.pending.value, undefined)
  calls[1].finish({ ...report, runs: 4, pending: [] })
  calls[0].finish(report)
  await nextTick()
  assert.equal(state.report.value.runs, 4)
  props.connected = false
  await nextTick()
  assert.equal(state.report.value, undefined)
})

test('review sends one selected id, rejects double clicks and applies the new report', async (t) => {
  const { calls, state } = mount(t)
  calls[0].finish(report)
  await nextTick()
  await state.request('review')
  assert.equal(calls.length, 1)
  state.pending.value = pending
  const write = state.request('review')
  await state.request('review')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, '/api/restaurant/automation-review')
  assert.equal(calls[1].options.headers['x-account-id'], '1')
  assert.deepEqual(calls[1].body, { id: pending.id })
  calls[1].finish({ ...report, pending: [] })
  await write
  assert.equal(state.pending.value, undefined)
  assert.deepEqual(state.report.value.pending, [])
  assert.equal(state.report.value.spent, 10)
})

test('an ambiguous review result requires a fresh read and is not retried', async (t) => {
  const { calls, state } = mount(t)
  calls[0].finish(report)
  await nextTick()
  state.pending.value = pending
  const write = state.request('review')
  calls[1].reject(new Error('timeout'))
  await write
  assert.equal(state.pending.value, undefined)
  assert.equal(state.report.value, undefined)
  assert.match(state.error.value, /timeout/)
  assert.equal(calls.length, 2)
})
