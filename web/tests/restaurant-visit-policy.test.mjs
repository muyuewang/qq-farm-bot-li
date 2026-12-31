import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { nextTick, reactive, toRef } from 'vue'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { compileScript, parse } = require('vue/compiler-sfc')

const file = new URL('../src/components/restaurant/RestaurantVisitPolicy.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file.pathname })
const { content } = compileScript(descriptor, { id: 'visit-policy' })
const { outputText } = ts.transpileModule(content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})

function mount() {
  const calls = []
  const imports = {
    'vue': { ...require('vue'), useModel: toRef, onBeforeUnmount() {} },
    '@/components/ui/BaseButton.vue': { default: {} },
    '@/components/ui/BaseInput.vue': { default: {} },
    '@/components/ui/BaseSwitch.vue': { default: {} },
    '@/stores/friend': { useFriendStore: () => ({ friendsAccountId: '', friends: [] }) },
    '@/api': { __esModule: true, default: { get(url, options) {
      return new Promise((resolve) => {
        calls.push({ url, options, respond: (data, partial = false) => resolve({ data: { ok: true, data, partial } }) })
      })
    } } },
  }
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(id => imports[id] || {}, mod, mod.exports)
  const props = reactive({
    accountId: '1',
    modelValue: { restaurant_friend_gids: ['12', '13'], restaurant_friend_blacklist: ['13'], restaurant_auto_study: false },
    disabled: false,
  })
  const state = mod.exports.default.setup(props, { expose() {} })
  return { props, state, calls }
}

test('clearing exclusions never restores an old conflicting approval; empty lists are savable', () => {
  const { props, state } = mount()
  assert.deepEqual(state.allowed.value, ['12'])
  state.update(true, [])
  assert.deepEqual(props.modelValue.restaurant_friend_gids, ['12'])
  assert.deepEqual(props.modelValue.restaurant_friend_blacklist, [])
  state.update(true, ['12'])
  state.update(true, [])
  assert.deepEqual(props.modelValue.restaurant_friend_gids, [])
  state.update(false, ['12', '14'])
  state.move(1, -1)
  assert.deepEqual(props.modelValue.restaurant_friend_gids, ['14', '12'])
  state.update(false, [])
  assert.deepEqual(props.modelValue.restaurant_friend_gids, [])
  assert.equal(props.modelValue.restaurant_auto_study, false)
})

test('partial cache retains selected IDs and previously received labels without rounding GIDs', async () => {
  const { state, calls, props } = mount()
  const opened = { currentTarget: { open: true } }
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/friends/cache')
  assert.equal(calls[0].options.headers['x-account-id'], '1')
  const max = '9223372036854775807'
  calls[0].respond([{ gid: max, name: 'Large' }, { gid: Number(max), name: 'Rounded' }, { gid: 12, name: 'Twelve' }])
  await nextTick()
  state.onToggle(opened)
  assert.equal(calls.length, 1)
  state.update(false, ['12', max, max, '9223372036854775808', '13'])
  assert.deepEqual(props.modelValue.restaurant_friend_gids, ['12', max])
  const pending = state.loadCache()
  assert.equal(calls.length, 2)
  calls[1].respond([{ gid: '45', name: 'Other' }], true)
  await pending
  assert.equal(state.labels.value.has(String(Number(max))), false)
  assert.ok(state.labels.value.get(max).includes('Large'))
  assert.equal(state.labels.value.has('45'), true)
  assert.deepEqual(props.modelValue.restaurant_friend_gids, ['12', max])
  assert.match(state.hint.value, /部分/)
})

test('disabled controls and late responses cannot overwrite a different account', async () => {
  const { state, props, calls } = mount()
  const pending = state.loadCache()
  props.accountId = '2'
  props.modelValue = { restaurant_friend_gids: ['19', '20'], restaurant_friend_blacklist: [] }
  await nextTick()
  assert.equal(calls[0].options.signal.aborted, true)
  calls[0].respond([{ gid: '12', name: 'Old account' }])
  await pending
  assert.equal(state.labels.value.size, 0)
  props.disabled = true
  state.update(true, ['19'])
  state.move(1, -1)
  assert.deepEqual(props.modelValue.restaurant_friend_gids, ['19', '20'])
  assert.deepEqual(props.modelValue.restaurant_friend_blacklist, [])
})
