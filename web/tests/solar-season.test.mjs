import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('../src/utils/solar-season.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const exports = {}
// eslint-disable-next-line no-new-func
new Function('exports', outputText)(exports)
const { visibleEvents } = exports

const seasons = [
  { id: 3, name: '第三季度', eventIds: [303, 304, 305] },
  { id: 4, name: '第四季度', eventIds: [401, 404, 405] },
]

test('未归属任何季度的节令不会被季度筛选隐藏', () => {
  // 406-409 已由服务端下发的回包带出，但季度列表还停在 2026 第四季度：
  // 这些节令不属于任何季度，必须继续显示，否则日历会停在大雪。
  const events = [
    { id: 404 }, { id: 405 }, { id: 406 }, { id: 407 }, { id: 408 }, { id: 409 },
  ]
  assert.deepEqual(visibleEvents(events, seasons[1], seasons).map(v => v.id), [404, 405, 406, 407, 408, 409])
})

test('已归属其它季度的节令仍按当前季度过滤', () => {
  const events = [{ id: 303 }, { id: 305 }, { id: 404 }, { id: 405 }]
  assert.deepEqual(visibleEvents(events, seasons[1], seasons).map(v => v.id), [404, 405])
  assert.deepEqual(visibleEvents(events, seasons[0], seasons).map(v => v.id), [303, 305])
})

test('未选季度或季度没有节令时展示全部', () => {
  const events = [{ id: 303 }, { id: 404 }, { id: 406 }]
  assert.deepEqual(visibleEvents(events, null, seasons).map(v => v.id), [303, 404, 406])
  assert.deepEqual(visibleEvents(events, { id: 9, eventIds: [] }, seasons).map(v => v.id), [303, 404, 406])
  assert.deepEqual(visibleEvents(undefined, seasons[1], seasons), [])
})

test('季度列表自身缺少 eventIds 时不误过滤', () => {
  const events = [{ id: 404 }, { id: 406 }]
  assert.deepEqual(visibleEvents(events, { id: 5 }, seasons).map(v => v.id), [404, 406])
})
