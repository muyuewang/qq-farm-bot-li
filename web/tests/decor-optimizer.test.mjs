/**
 * 装扮光环搭配估算纯函数测试：五色系数映射、数值/只数双模式、
 * 组合枚举排序、当前方案名次、标签格式化与替换差异计划。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('../src/utils/decor-optimizer.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const module = { exports: {} }
new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
const opt = module.exports

const sample = [
  { uid: 1, name: '巨大火鸡', colorId: 1, tierName: '流光', score: 4105, placed: true },
  { uid: 2, name: '鸭', colorId: 1, tierName: '微光', score: 1974, placed: true },
  { uid: 3, name: '兔', colorId: 2, tierName: '流光', score: 2653, placed: true },
  { uid: 4, name: '兔', colorId: 4, tierName: '流光', score: 2852, placed: false },
  { uid: 5, name: '兔', colorId: 4, tierName: '璀璨', score: 8399, placed: false },
  { uid: 6, name: '火鸡', colorId: 3, tierName: '流光', score: 3911, placed: false },
]

test('五色光环映射齐全且 colorId 为 1..5', () => {
  assert.equal(opt.DECOR_AURA_COLORS.length, 5)
  assert.deepEqual(opt.DECOR_AURA_COLORS.map(c => c.colorId), [1, 2, 3, 4, 5])
  assert.equal(opt.decorAuraColor(1).key, 'gold')
  assert.equal(opt.decorAuraColor(99), undefined)
})

test('数值模式：按成色值累加乘系数，黄金两只≈3.50%、紫晶一只≈2.00%', () => {
  const weights = { gold: 1, purple: 1, blue: 1, white: 1, black: 0 }
  const ev = opt.evaluateDecorCombo(sample.slice(0, 3), weights, false)
  assert.ok(Math.abs(ev.pct.gold - 3.50) < 0.02, `gold=${ev.pct.gold}`)
  assert.ok(Math.abs(ev.pct.purple - 2.00) < 0.02, `purple=${ev.pct.purple}`)
})

test('只数模式：每只固定贡献系数，与成色值无关', () => {
  const weights = { gold: 1, purple: 1, blue: 1, white: 1, black: 0 }
  const ev = opt.evaluateDecorCombo(sample.slice(0, 3), weights, true)
  assert.equal(ev.pct.gold, 2 * 0.576)
  assert.equal(ev.pct.purple, 1 * 0.754)
  // 高成色的白晶在只数模式下不额外加分
  const flat = opt.evaluateDecorCombo([sample[4]], weights, true)
  assert.equal(flat.pct.white, 0.754)
})

test('枚举组合数为 C(n,3)，并按综合分降序、topN 截断', () => {
  const weights = { gold: 1, purple: 1, blue: 1, white: 3, black: 0 }
  const ranked = opt.rankDecorCombos(sample, weights, { topN: 3 })
  assert.equal(ranked.length, 3)
  // 白晶权重最高，8399 璀璨兔应进入榜首组合
  const topNames = ranked[0].combo.map(a => a.name).join('+')
  assert.ok(topNames.includes('兔'))
  for (let i = 1; i < ranked.length; i += 1)
    assert.ok(ranked[i - 1].score >= ranked[i].score)
})

test('权重为 0 的属性不进入综合分', () => {
  const weights = { gold: 3, purple: 0, blue: 0, white: 0, black: 0 }
  const ev = opt.evaluateDecorCombo(sample, weights, false)
  assert.ok(ev.score > 0)
  assert.ok(Math.abs(ev.score - ev.pct.gold * 3) < 1e-9)
})

test('currentDecorRank 返回当前组合名次与总数', () => {
  const weights = { gold: 1, purple: 1, blue: 1, white: 1, black: 0 }
  const rank = opt.currentDecorRank(sample.slice(0, 3), sample, weights, {})
  assert.ok(rank !== null)
  assert.equal(rank.total, 20) // C(6,3)
  assert.ok(rank.rank >= 1 && rank.rank <= rank.total)
})

test('标签与百分比分格化', () => {
  assert.equal(opt.decorEntryLabel(sample[0]), '巨大火鸡·黄金·流光(4105)')
  assert.equal(opt.formatDecorPct(3.5015), '+3.50%')
  assert.equal(opt.formatDecorPct(0), '0%')
  assert.equal(opt.formatDecorScore(12.345), '12.35')
})

test('持有的动物不足装扮位时按现有数量组合，不报错', () => {
  const weights = { gold: 1, purple: 1, blue: 1, white: 1, black: 0 }
  const ranked = opt.rankDecorCombos(sample.slice(0, 2), weights, {})
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].combo.length, 2)
})

test('替换差异：保留交集，收回多余、放置缺额', () => {
  const placed = sample.slice(0, 3)
  const target = [sample[0], sample[4], sample[5]]
  const plan = opt.planDecorSwap(placed, target)
  assert.equal(plan.unchanged, false)
  assert.deepEqual(plan.recalls.map(e => e.uid), [2, 3])
  assert.deepEqual(plan.places.map(e => e.uid), [5, 6])
  const same = opt.planDecorSwap(placed, placed)
  assert.equal(same.unchanged, true)
  assert.equal(same.recalls.length, 0)
  assert.equal(same.places.length, 0)
})
