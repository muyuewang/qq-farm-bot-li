const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createRealtimeLogBatcher,
} = require('../dist/services/realtime-log-batcher');

test('batcher 把同一账号的日志合并成一批', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('acc-1', { msg: 'a' });
    batcher.push('acc-1', { msg: 'b' });
    batcher.push('acc-1', { msg: 'c' });
    assert.equal(batches.length, 0, 'flush 之前不应发出');

    batcher.flush();
    assert.equal(batches.length, 1);
    assert.equal(batches[0].accountId, 'acc-1');
    assert.deepEqual(batches[0].logs.map(item => item.msg), ['a', 'b', 'c']);
});

test('batcher 按账号分桶，互不混批', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('acc-1', { msg: 'one' });
    batcher.push('acc-2', { msg: 'two' });
    batcher.push('acc-1', { msg: 'three' });
    batcher.flush();

    assert.equal(batches.length, 2);
    const byId = new Map(batches.map(item => [item.accountId, item.logs.map(log => log.msg)]));
    assert.deepEqual(byId.get('acc-1'), ['one', 'three']);
    assert.deepEqual(byId.get('acc-2'), ['two']);
});

test('batcher 丢弃没有 accountId 的条目', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('', { msg: 'no-id' });
    batcher.push('   ', { msg: 'blank' });
    batcher.push(undefined, { msg: 'undefined' });
    assert.equal(batcher.pendingCount(), 0);

    batcher.flush();
    assert.equal(batches.length, 0);
});

test('batcher 每桶只保留最新的 maxPerAccount 条', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000, maxPerAccount: 3 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    for (let i = 0; i < 10; i++) batcher.push('acc-1', { msg: `m${i}` });
    batcher.flush();

    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0].logs.map(item => item.msg), ['m7', 'm8', 'm9']);
});

test('batcher flush 后清空缓冲，不会重复发', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('acc-1', { msg: 'a' });
    batcher.flush();
    batcher.flush();

    assert.equal(batches.length, 1);
    assert.equal(batcher.pendingCount(), 0);
    assert.equal(batcher.pendingAccountCount(), 0);
});

test('batcher reset 丢弃未发出的条目', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('acc-1', { msg: 'a' });
    batcher.reset();
    batcher.flush();

    assert.equal(batches.length, 0);
    assert.equal(batcher.pendingCount(), 0);
});

test('batcher 到达间隔后自动 flush', async () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 50 });
    const batches = [];
    batcher.setEmitter((accountId, logs) => batches.push({ accountId, logs }));

    batcher.push('acc-1', { msg: 'auto' });
    await new Promise(resolve => setTimeout(resolve, 120));

    assert.equal(batches.length, 1);
    assert.equal(batches[0].logs.length, 1);
});

test('batcher 没有 emitter 时 flush 只是清空，不抛错', () => {
    const batcher = createRealtimeLogBatcher({ intervalMs: 5000 });
    batcher.push('acc-1', { msg: 'a' });
    assert.doesNotThrow(() => batcher.flush());
    assert.equal(batcher.pendingCount(), 0);
});
