import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import * as pinia from 'pinia'
import { effectScope, nextTick, reactive } from 'vue'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript } = require('vue/compiler-sfc')

function compile(path) {
  const file = new URL(`../src/${path}`, import.meta.url)
  const source = readFileSync(file, 'utf8')
  const script = path.endsWith('.vue')
    ? compileScript(parse(source, { filename: path }).descriptor, { id: path }).content
    : source
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  // eslint-disable-next-line no-new-func
  const run = new Function('require', 'module', 'exports', outputText)
  return (imports) => {
    const mod = { exports: {} }
    run(key => imports[key] || {}, mod, mod.exports)
    return mod.exports
  }
}

const settings = compile('stores/setting.ts')
const panel = compile('components/settings/RestaurantStrategyPanel.vue')
const dishes = compile('components/restaurant/RestaurantDishPolicy.vue')

async function mount(t) {
  const { createPinia, defineStore, setActivePinia } = pinia
  setActivePinia(createPinia())
  const calls = []
  const notices = []
  const stored = {
    restaurant_auto_enabled: true,
    restaurant_auto_select_dish: true,
    restaurant_inventory_first: false,
    restaurant_auto_buy_takeout_diamond: false,
  }
  const response = { ok: true }
  const api = {
    get: async () => ({ data: { ok: true, data: { automation: stored } } }),
    async post(url, body) {
      calls.push({ url, body })
      if (response.ok || response.saved)
        Object.assign(stored, body.automation, response.data?.automation)
      return { data: response }
    },
  }
  const imports = {
    'vue': require('vue'),
    pinia,
    '@/api': { __esModule: true, default: api, getApiErrorMessage: e => e.message || e.error },
    '@/composables/useUnsavedEditGuard': { useUnsavedEditGuard() {} },
    '@/stores/account': { useAccountStore: defineStore('account', { state: () => ({ currentAccountId: '1' }) }) },
    '@/stores/status': { useStatusStore: defineStore('status', { state: () => ({ currentAccountConnected: true }) }) },
    '@/stores/toast': { useToastStore: () => ({ success: () => notices.push('success'), warning: () => notices.push('warning') }) },
  }
  imports['@/stores/setting'] = settings(imports)
  const scope = effectScope()
  t.after(() => scope.stop())
  const ctx = { expose() {} }
  const state = scope.run(() => panel(imports).default.setup({}, ctx))
  for (const [key, [, min]] of Object.entries(state.numeric))
    stored[key] = min
  await setImmediate()
  assert.equal(state.ready.value, true)
  const props = reactive({ disabled: false })
  const dish = scope.run(() => dishes({
    'vue': { ...imports.vue, useModel: () => state.automation },
    '@/data/restaurantCatalog.json': { dishes: {} },
  }).default.setup(props, ctx))
  return { calls, notices, response, state, stored, dish, props }
}

test('saved but unconfirmed settings become the reset baseline, without claiming success', async (t) => {
  const { calls, notices, response, state, stored } = await mount(t)
  const key = 'restaurant_auto_buy_takeout_diamond'
  state.automation.value[key] = true
  Object.assign(response, { ok: false, saved: true, unconfirmed: true, data: { automation: { restaurant_interval_minutes: 5 } } })
  await state.save()
  assert.deepEqual(notices, ['warning'])
  assert.equal(state.pendingSave.value, true)
  assert.equal(state.dirty.value, false)
  assert.equal(stored[key], true)
  state.automation.value[key] = false
  state.reset()
  assert.equal(state.automation.value[key], true)
  assert.equal(state.automation.value.restaurant_interval_minutes, 5)
  assert.equal(state.pendingSave.value, true)
  await state.runAutomation()
  assert.equal(calls.length, 1)
  response.ok = true
  state.automation.value[key] = false
  await state.save()
  assert.equal(stored[key], false)
  assert.equal(state.pendingSave.value, false)
  assert.deepEqual(notices, ['warning', 'success'])
})

test('unsaved errors keep the draft and preserve the previous reset baseline', async (t) => {
  const { response, state } = await mount(t)
  response.ok = false
  response.error = 'save failed'
  state.automation.value.restaurant_auto_buy_takeout_diamond = true
  await state.save()
  assert.equal(state.pendingSave.value, false)
  assert.equal(state.dirty.value, true)
  assert.match(state.error.value, /save failed/)
  state.reset()
  assert.equal(state.automation.value.restaurant_auto_buy_takeout_diamond, false)
})

test('legacy false is not consent: require confirmation and save both flags together', async (t) => {
  const { calls, state, dish, props } = await mount(t)
  assert.equal(dish.immediate.value, false)
  dish.confirmReplacement()
  dish.chooseMode('immediate')
  assert.equal(dish.confirming.value, true)
  assert.equal(state.dirty.value, false)
  dish.confirming.value = false
  dish.confirmReplacement()
  assert.equal(dish.immediate.value, false)
  dish.chooseMode('immediate')
  props.disabled = true
  await nextTick()
  props.disabled = false
  await nextTick()
  dish.confirmReplacement()
  assert.equal(state.dirty.value, false)
  dish.chooseMode('immediate')
  dish.confirmReplacement()
  assert.equal(dish.immediate.value, true)
  await state.save()
  assert.deepEqual(calls[0].body.automation, { restaurant_inventory_first: false, restaurant_allow_stock_loss: true })
  assert.equal(dish.immediate.value, true)
  dish.chooseMode('wait')
  await state.save()
  assert.deepEqual(calls[1].body.automation, { restaurant_inventory_first: true, restaurant_allow_stock_loss: false })
  assert.equal(dish.immediate.value, false)
})
