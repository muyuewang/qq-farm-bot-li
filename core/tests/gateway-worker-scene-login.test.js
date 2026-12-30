const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { loadProto, types } = require('../dist/utils/proto');

async function createWorker(replyData) {
    await loadProto();
    const messages = [];
    let onMessage;
    const port = {
        on(event, handler) {
            if (event === 'message') onMessage = handler;
        },
        postMessage(message) { messages.push(message); },
    };
    const state = { globalSceneId: 1 };
    const network = {
        networkEvents: new EventEmitter(),
        async sendMsgAsync(_service, _method, body, options) {
            const request = types.PlayerSceneLoginRequest.decode(body);
            assert.equal(Number(request.global_scene_id), 3);
            options?.onSent?.();
            return {
                body: types.PlayerSceneLoginReply.encode(replyData).finish(),
                meta: {},
            };
        },
        getSessionTelemetry: () => ({}),
        getUserState: () => state,
        getSessionSnapshot: () => ({}),
    };
    const overrides = {
        'node:worker_threads': { parentPort: port },
        './ipc': { wireError: err => ({ message: err?.message || String(err), code: err?.code }) },
        '../utils/network': network,
        '../utils/proto': { loadProto: async () => {}, types },
        '../config/config': { updateRuntimeConfig() {} },
    };
    const file = path.resolve(__dirname, '../dist/session/gateway-worker.js');
    const sandbox = {
        require: name => overrides[name] || require(name),
        module: { exports: {} },
        exports: {},
        Buffer,
        console,
        process,
        setTimeout,
        clearTimeout,
    };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
    assert.equal(typeof onMessage, 'function');

    onMessage({ op: 'bind', epoch: 1 });
    const body = types.PlayerSceneLoginRequest.encode(types.PlayerSceneLoginRequest.fromObject({ global_scene_id: 3 })).finish();
    onMessage({
        op: 'request',
        id: 1,
        epoch: 1,
        params: {
            service: 'gamepb.globalscenepb.GlobalSceneService',
            method: 'PlayerSceneLogin',
            body: Buffer.from(body).toString('base64'),
            options: {},
        },
    });
    for (let i = 0; i < 50 && !messages.some(message => message.id === 1); i++)
        await new Promise(resolve => setTimeout(resolve, 5));
    return { messages, state };
}

test('gateway worker accepts restaurant scene 3 login snapshot', async () => {
    const { messages, state } = await createWorker({
        global_scene_id: 3,
        restaurant_scene_ext_data: Buffer.from([8, 1]),
    });
    const result = messages.find(message => message.id === 1);
    assert.ok(result, 'worker should reply to scene login request');
    assert.equal(result.ok, true, result.error?.message);
    assert.equal(state.globalSceneId, 3);
});

test('gateway worker accepts restaurant scene 3 login without restaurant snapshot', async () => {
    const { messages, state } = await createWorker({
        global_scene_id: 3,
    });
    const result = messages.find(message => message.id === 1);
    assert.ok(result, 'worker should reply to scene login request');
    assert.equal(result.ok, true, result.error?.message);
    assert.equal(state.globalSceneId, 3);
});

test('gateway worker rejects restaurant scene 3 login when scene id mismatches', async () => {
    const { messages } = await createWorker({
        global_scene_id: 1,
        restaurant_scene_ext_data: Buffer.from([8, 1]),
    });
    const result = messages.find(message => message.id === 1);
    assert.ok(result, 'worker should reply to scene login request');
    assert.equal(result.ok, false);
    assert.match(result.error?.message || '', /游戏场景登录回包不完整/);
});