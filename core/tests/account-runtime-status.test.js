const assert = require('node:assert/strict');
const test = require('node:test');
const EventEmitter = require('node:events');

const { createWorkerManager } = require('../dist/runtime/worker-manager');
const runtimeState = require('../dist/services/account-runtime-state');

function setup() {
    const workers = {};
    const children = [];
    const manager = createWorkerManager({
        fork: () => {
            const child = new EventEmitter();
            child.sent = [];
            child.exitCode = null;
            child.signalCode = null;
            child.send = (msg) => child.sent.push(msg);
            child.kill = () => { child.exitCode = 0; child.emit('exit', 0, null); return true; };
            children.push(child);
            return child;
        },
        WorkerThread: function FakeThread() {},
        runtimeMode: 'fork',
        processRef: { env: {}, execPath: process.execPath },
        mainEntryPath: 'main.js',
        workerScriptPath: 'dist/core/worker.js',
        workers,
        globalLogs: [],
        log: () => {},
        addAccountLog: () => {},
        normalizeStatusForPanel: (data) => data || {},
        buildConfigSnapshotForAccount: () => ({}),
        getOfflineAutoDeleteMs: () => 3600000,
        triggerOfflineReminder: () => {},
        addOrUpdateAccount: () => ({}),
        deleteAccount: () => {},
        codeRetryDelayMs: 20,
        codeRetryMinIntervalMs: 600000,
    });
    return { manager, workers, children };
}

function emitOnline(child) {
    child.emit('message', { type: 'status_sync', data: { connection: { connected: true } } });
}

test('启动 → 登录中；连上 → 运行中', () => {
    runtimeState.resetAccountRuntimeStates();
    const ctx = setup();
    ctx.manager.startWorker({ id: 'A', name: '沐月', code: 'C', platform: 'qq' });
    assert.equal(runtimeState.getAccountRuntimeState('A').state, 'logging_in');

    emitOnline(ctx.children[0]);
    assert.equal(runtimeState.getAccountRuntimeState('A').state, 'running');
});

test('重登成功：残留 offline 被连上事件冲回 running，不再「运行中显示已掉线」', () => {
    runtimeState.resetAccountRuntimeStates();
    const ctx = setup();
    ctx.manager.startWorker({ id: 'B', name: '沐月-QQ', code: 'C', platform: 'qq' });
    // 模拟上一轮掉线留下的账本状态。
    runtimeState.setAccountRuntimeState('B', 'offline');
    assert.equal(runtimeState.getAccountRuntimeState('B').state, 'offline');

    // worker 真正连上（重登成功路径）。
    emitOnline(ctx.children[0]);
    const state = runtimeState.getAccountRuntimeState('B');
    assert.equal(state.state, 'running');
});

test('子进程退出收尾为已停止，但不覆盖等待重登', () => {
    runtimeState.resetAccountRuntimeStates();
    const ctx = setup();
    ctx.manager.startWorker({ id: 'C', name: '非仙', code: 'C', platform: 'qq' });
    emitOnline(ctx.children[0]);
    assert.equal(runtimeState.getAccountRuntimeState('C').state, 'running');

    ctx.children[0].emit('exit', 0, null);
    assert.equal(runtimeState.getAccountRuntimeState('C').state, 'stopped');
});

test('掉线排了重登后，晚到的进程退出不把状态改回已停止', () => {
    runtimeState.resetAccountRuntimeStates();
    const ctx = setup();
    ctx.manager.startWorker({ id: 'D', name: '风有声有风', code: 'C', platform: 'qq' });
    emitOnline(ctx.children[0]);
    runtimeState.setAccountRuntimeState('D', 'relogin_waiting', { reloginAt: Date.now() + 60000 });

    ctx.children[0].emit('exit', 0, null);
    assert.equal(runtimeState.getAccountRuntimeState('D').state, 'relogin_waiting');
});

test('手动停止先进停止中，进程退出后收尾为已停止', () => {
    runtimeState.resetAccountRuntimeStates();
    const ctx = setup();
    ctx.manager.startWorker({ id: 'E', name: '沐月-微信', code: 'C', platform: 'wx' });
    emitOnline(ctx.children[0]);

    ctx.manager.stopWorker('E');
    assert.equal(runtimeState.getAccountRuntimeState('E').state, 'stopping');

    ctx.children[0].kill();
    assert.equal(runtimeState.getAccountRuntimeState('E').state, 'stopped');
});
