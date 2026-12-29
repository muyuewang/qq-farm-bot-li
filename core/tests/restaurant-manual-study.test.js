const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const ACTIONS_PATH = path.join(__dirname, '../dist/services/restaurant/actions.js');

function loadActions(handlers) {
    const calls = [];
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent && path.resolve(parent.filename) === ACTIONS_PATH) {
            if (request === './transport') {
                return {
                    rpc: async (route, body, critical) => {
                        calls.push({ route, body, critical });
                        return handlers.rpc?.(route, body, critical);
                    },
                    inScene: async run => {
                        calls.push({ route: 'inScene' });
                        return run(null);
                    },
                    error: (code, message) => Object.assign(Error(message), { code }),
                };
            }
            if (request === './state') return { readSnapshot: async () => ({}) };
            if (request === '../../utils/utils') return { log: () => {} };
        }
        return originalLoad.apply(this, arguments);
    };
    try {
        delete require.cache[ACTIONS_PATH];
        return { actions: require(ACTIONS_PATH), calls };
    } finally {
        Module._load = originalLoad;
        delete require.cache[ACTIONS_PATH];
    }
}

test('手动派遣偷师先进入好友餐厅，结束后离开', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'dispatchStudy') {
                return { dispatch_id: '9', preview: { max_tuition: { id: 1004, count: 12 }, plan_study_sec: 600 } };
            }
            return {};
        },
    });
    const result = await actions.operate('dispatchStudy', { gid: '123456', recipeId: 1901003 });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.completed, 1);
    assert.match(result.notice, /已开始偷师/);
    assert.deepEqual(calls.filter(c => c.route !== 'inScene').map(c => ({
        route: c.route, body: c.body, critical: c.critical,
    })), [
        { route: 'enterFriend', body: { host_gid: '123456', global_scene_id: 3, reason: 2 }, critical: true },
        { route: 'dispatchStudy', body: { host_gid: '123456', dish_id: 1901003 }, critical: true },
        { route: 'leaveFriend', body: { host_gid: '123456', global_scene_id: 3 }, critical: true },
    ]);
});

test('派遣偷师失败时仍离开好友餐厅，并保留原始错误', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'dispatchStudy') throw Object.assign(Error('不在对方餐厅内'), { code: 1054003 });
            return {};
        },
    });
    await assert.rejects(actions.operate('dispatchStudy', { gid: '123456', recipeId: 1901003 }), /不在对方餐厅内/);
    assert.deepEqual(calls.filter(c => c.route !== 'inScene').map(c => c.route),
        ['enterFriend', 'dispatchStudy', 'leaveFriend']);
});
