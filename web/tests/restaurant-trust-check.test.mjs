import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { effectScope, h, nextTick, proxyRefs, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc')

const file = new URL('../src/views/Restaurant.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file.pathname })
const options = { id: 'restaurant-work', filename: file.pathname }
const script = compileScript(descriptor, options)
const template = compileTemplate({
  ...options,
  source: descriptor.template.content,
  compilerOptions: { bindingMetadata: script.bindings, isTS: true },
})
assert.deepEqual(template.errors, [])
const { outputText } = ts.transpileModule(script.content + template.code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})

function mount(t, check = {}) {
  const calls = []
  const currentAccountId = ref('1')
  const job = { employmentId: '123', shopName: '测试餐厅' }
  const state = ref({ exists: true, employ: { selfJob: job }, employees: [], candidates: [] })
  const store = {
    state,
    busy: ref(false),
    loading: ref(false),
    error: ref(''),
    notice: ref(''),
    load() {},
    clearLayoutPreview() {},
    async operate(id, action, body) {
      calls.push({ id, action, body })
      return { trustCheck: { checkId: '1', senderOption: 1, receiverOption: 0, nextAction: 3, deadlineMs: Date.now() + 3600000, ...check } }
    },
  }
  const imports = {
    'vue': { ...require('vue'), onMounted() {}, onBeforeUnmount() {} },
    'pinia': { storeToRefs: s => s },
    'vue-router': { useRoute: () => ({ meta: { restaurantSection: 'work' } }) },
    'naive-ui/es/button': { NButton: 'button' },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId, currentAccount: ref({}) }) },
    '@/stores/status': { useStatusStore: () => ({ status: ref({}), currentAccountConnected: ref(true) }) },
    '@/stores/toast': { useToastStore: () => ({}) },
    '@/stores/restaurant': { useRestaurantStore: () => store },
    '@/composables/useDiamondBalance': { useDiamondBalance: () => ({ diamond: ref(0), refresh() {} }) },
  }
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(key => imports[key] || {}, mod, mod.exports)
  const scope = effectScope()
  t.after(() => scope.stop())
  const page = proxyRefs(scope.run(() => mod.exports.default.setup({}, { expose() {} })))
  const html = () => renderToString(h({ render: () => mod.exports.render({}, [], {}, page) }))
  return { calls, currentAccountId, store, job, page, html }
}

test('self-job initiator waits for the other player, reopening does not send another start or decision', async (t) => {
  const { calls, job, page, html } = mount(t)
  await page.startTrustCheck(job)
  const sent = await html()
  assert.match(sent, /等待对方回应/)
  assert.doesNotMatch(sent, /选择 [123]|下一步|标记结果已读/)
  await page.markTrustCheckViewed()
  page.showTrustCheck = false
  await page.startTrustCheck(job)
  assert.match(await html(), /查看互动/)
  assert.deepEqual(calls, [{ id: '1', action: 'trustCheckStart', body: { employmentId: '123', option: 1 } }])
  page.nowMs = page.trustCheck.deadlineMs
  const expired = await html()
  assert.match(expired, /已到截止时间/)
  assert.doesNotMatch(expired, /等待对方回应|选择 [123]/)
})

test('a completed interaction with no unread result has no response or mark-viewed actions', async (t) => {
  const { job, page, html } = mount(t, { nextAction: 0 })
  await page.startTrustCheck(job)
  const result = await html()
  assert.match(result, /无待处理操作/)
  assert.doesNotMatch(result, /等待对方回应|选择 [123]|标记结果已读/)
})

test('only an unread result offers mark-viewed, preserving the original IDs', async (t) => {
  const { calls, job, page, html } = mount(t, { hasUnreadResult: true, receiverOption: 2 })
  await page.startTrustCheck(job)
  const result = await html()
  assert.match(result, /对方已回应/)
  assert.match(result, /标记结果已读/)
  assert.doesNotMatch(result, /选择 [123]/)
  await page.markTrustCheckViewed()
  assert.equal(page.trustCheck, null)
  assert.deepEqual(calls[1], { id: '1', action: 'trustCheckMarkViewed', body: { employmentId: '123', checkId: '1' } })
})

test('timeouts, job changes and late starts after an account switch cannot expose stale interactions', async (t) => {
  const { job, page, html, store, currentAccountId } = mount(t, { byTimeout: true })
  await page.startTrustCheck(job)
  assert.match(await html(), /已超时/)
  store.state.value.employ.selfJob = { ...job, employmentId: '456' }
  await nextTick()
  assert.equal(page.trustCheck, null)
  const start = page.startTrustCheck(store.state.value.employ.selfJob)
  currentAccountId.value = '2'
  await start
  assert.equal(page.trustCheck, null)
})
