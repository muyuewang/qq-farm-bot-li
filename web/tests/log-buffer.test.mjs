import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('../src/utils/log-buffer.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const exports = {}
// eslint-disable-next-line no-new-func
new Function('exports', 'module', outputText)(exports, { exports })
const { appendLogs, replaceLogs, trimLogs, LOG_BUFFER_LIMIT } = exports

test('appendLogs 保持数组引用不变', () => {
  const target = [{ msg: 'a' }]
  const ref = target
  appendLogs(target, [{ msg: 'b' }], 10)
  assert.equal(target, ref, '引用必须保持不变')
  assert.deepEqual(target.map(item => item.msg), ['a', 'b'])
})

test('appendLogs 超出上限时丢最旧，保留最新', () => {
  const target = [{ msg: 'm1' }, { msg: 'm2' }]
  appendLogs(target, [{ msg: 'm3' }, { msg: 'm4' }], 3)
  assert.deepEqual(target.map(item => item.msg), ['m2', 'm3', 'm4'])
})

test('appendLogs 一次追加超过上限也能正确裁剪', () => {
  const target = []
  const batch = Array.from({ length: 10 }, (_, index) => ({ msg: `m${index}` }))
  appendLogs(target, batch, 4)
  assert.deepEqual(target.map(item => item.msg), ['m6', 'm7', 'm8', 'm9'])
})

test('appendLogs 空入参不改变内容也不换引用', () => {
  const target = [{ msg: 'a' }]
  const ref = target
  appendLogs(target, [], 10)
  appendLogs(target, null, 10)
  appendLogs(target, undefined, 10)
  assert.equal(target, ref)
  assert.equal(target.length, 1)
})

test('appendLogs 非法上限回落到默认值', () => {
  const target = []
  const batch = Array.from({ length: LOG_BUFFER_LIMIT + 5 }, (_, index) => ({ msg: `m${index}` }))
  appendLogs(target, batch, 0)
  assert.equal(target.length, LOG_BUFFER_LIMIT)
  assert.equal(target[target.length - 1].msg, `m${LOG_BUFFER_LIMIT + 4}`)
})

test('replaceLogs 就地替换内容且保持引用', () => {
  const target = [{ msg: 'old-1' }, { msg: 'old-2' }]
  const ref = target
  replaceLogs(target, [{ msg: 'new-1' }, { msg: 'new-2' }, { msg: 'new-3' }], 10)
  assert.equal(target, ref, '引用必须保持不变')
  assert.deepEqual(target.map(item => item.msg), ['new-1', 'new-2', 'new-3'])
})

test('replaceLogs 同样按上限裁剪', () => {
  const target = [{ msg: 'old' }]
  const batch = Array.from({ length: 6 }, (_, index) => ({ msg: `n${index}` }))
  replaceLogs(target, batch, 3)
  assert.deepEqual(target.map(item => item.msg), ['n3', 'n4', 'n5'])
})

test('trimLogs 未超限时保持原样', () => {
  const target = [{ msg: 'a' }, { msg: 'b' }]
  assert.equal(trimLogs(target, 5), 2)
  assert.deepEqual(target.map(item => item.msg), ['a', 'b'])
})

test('非数组入参不抛错', () => {
  assert.equal(appendLogs(null, [{ msg: 'a' }], 5), 0)
  assert.equal(replaceLogs(undefined, [{ msg: 'a' }], 5), 0)
  assert.equal(trimLogs({}, 5), 0)
})
