import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const file = new URL('../src/components/restaurant/decor-suggestions.ts', import.meta.url)
const require = createRequire(file)
const ts = require('typescript')

const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})
const mod = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('require', 'module', 'exports', outputText)(require, mod, mod.exports)
const { suggestDecor } = mod.exports

const table = { instanceId: 8, itemId: 18010001, skinId: 0 }
const carpet = { furnitureCfgId: 18080009, furnitureTypeCode: 8, owned: 1, limit: 2, price: 100, unlocked: true, isSkin: false, itemCount: 1 }

function snapshot() {
  return {
    info: { level: 3 },
    decor: { level: 1, score: 400, nextLevelScore: 600 },
    layout: { placements: [{ instanceId: 7 }] },
    build: { owned: [{ ...table, instanceId: 7 }, table], items: [carpet] },
    bag: { allItems: [{ itemId: 1034, count: 180 }] },
  }
}

test('zero budget only uses distinct unplaced instances, including skin score once', () => {
  const data = snapshot()
  data.build.owned.push(table, { ...table, instanceId: 9, skinId: 180100010009 })
  const plan = suggestDecor(data, 0)
  assert.equal(plan.cost, 0)
  assert.equal(plan.gap, 200)
  assert.equal(plan.gain, 406)
  assert.equal(plan.rows.length, 1)
  assert.equal(plan.rows[0].owned, true)
})

test('prefer owned before extra items, respect budget and shared category cap', () => {
  const data = snapshot()
  data.build.items.push({ ...carpet, furnitureCfgId: 18080002, price: 20 })
  const plan = suggestDecor(data, 180)
  assert.deepEqual(plan.rows.map(row => row.owned), [true, false])
  assert.equal(plan.cost, 100)
  assert.equal(plan.gain, 119)
  assert.equal(suggestDecor(data, 19).cost, 0)
  data.bag.allItems[0].count = 25
  assert.equal(suggestDecor(data, 180).cost, 20)
})

test('unknown inventory or balance is not treated as free furniture', () => {
  const data = snapshot()
  delete data.build
  assert.deepEqual(suggestDecor(data, 100).rows, [])
  const noBag = snapshot()
  delete noBag.bag
  assert.equal(suggestDecor(noBag, 100).cost, 0)
  const noLayout = snapshot()
  delete noLayout.layout
  assert.deepEqual(suggestDecor(noLayout, 100).rows, [])
})

test('exclude unknown prices, locked goods, skins, unknown identifiers and sold-out types', () => {
  for (const update of [
    { unlocked: false },
    { price: null },
    { price: 0 },
    { price: -1 },
    { limit: 0 },
    { owned: 2 },
    { isSkin: true },
    { unlockDecorLevel: 2 },
    { unlockRestaurantLevel: 4 },
    { furnitureCfgId: 777 },
  ]) {
    const data = snapshot()
    data.build.items = [{ ...carpet, ...update }]
    assert.equal(suggestDecor(data, 100).cost, 0)
  }
})

test('unavailable inventory, empty fallback layouts and non-restaurant balances do not fund suggestions', () => {
  const data = snapshot()
  data.buildError = 'unavailable'
  assert.deepEqual(suggestDecor(data, 300).rows, [])
  delete data.buildError
  data.layout = { layoutId: 0, placements: [] }
  assert.deepEqual(suggestDecor(data, 300).rows, [])
  data.layout = { layoutId: 1, placements: [] }
  data.bag.bagType = 1
  assert.equal(suggestDecor(data, 300).cost, 0)
  data.bag.bagType = 3
  data.bag.allItems[0].realCount = 0
  assert.equal(suggestDecor(data, 300).cost, 0)
  data.bag.allItems[0].realCount = 150
  assert.equal(suggestDecor(data, 300).cost, 100)
})

test('do not promise unverified promotional pricing', () => {
  const data = snapshot()
  data.build.items = [{ ...carpet, price: 80, originalPrice: 120, discountPrice: 80 }]
  assert.equal(suggestDecor(data, 100).cost, 0)
  assert.equal(suggestDecor(data, 150).cost, 120)
})
