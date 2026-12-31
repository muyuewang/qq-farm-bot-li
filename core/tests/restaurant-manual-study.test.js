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
            if (request === '../../utils/utils') return { log: () => {}, logWarn: () => {} };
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

test('查看好友餐厅遇到 1000020 时按 host_type=1 重试，读取和离场都携带 host_type', async () => {
    let enters = 0;
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'tasks') return {};
            if (route === 'enterFriend') {
                enters++;
                if (enters === 1) throw Object.assign(Error('请求参数错误'), { code: 1000020 });
                return { global_scene_id: 3 };
            }
            if (route === 'visitorView') return { restaurant: {} };
            if (route === 'studyCandidates') return { candidates: [] };
            return {};
        },
    });
    const result = await actions.operate('visitFriend', { gid: '123456' });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.visit.hostType, 1);
    assert.deepEqual(calls.filter(c => c.route === 'enterFriend').map(c => c.body), [
        { host_gid: '123456', global_scene_id: 3, reason: 2 },
        { host_gid: '123456', global_scene_id: 3, host_type: 1, reason: 2 },
    ]);
    assert.deepEqual(calls.find(c => c.route === 'visitorView').body, { host_gid: '123456', host_type: 1 });
    assert.deepEqual(calls.find(c => c.route === 'studyCandidates').body, { host_gid: '123456', host_type: 1 });
    assert.deepEqual(calls.find(c => c.route === 'leaveFriend').body, { host_gid: '123456', global_scene_id: 3, host_type: 1 });
});

test('手动派遣到机器人好友时携带 host_type=1', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'dispatchStudy') return { dispatch_id: '9', preview: { max_tuition: { id: 1034, count: 0 }, plan_study_sec: 600 } };
            return {};
        },
    });
    const result = await actions.operate('dispatchStudy', { gid: '29309', recipeId: 1900001, hostType: 1 });
    assert.equal(result.status, 'confirmed');
    assert.deepEqual(calls.find(c => c.route === 'enterFriend').body, { host_gid: '29309', global_scene_id: 3, host_type: 1, reason: 2 });
    assert.deepEqual(calls.find(c => c.route === 'dispatchStudy').body, { host_gid: '29309', dish_id: 1900001, host_type: 1 });
    assert.deepEqual(calls.find(c => c.route === 'leaveFriend').body, { host_gid: '29309', global_scene_id: 3, host_type: 1 });
});

test('召回遇到待缴学费 1054111 时自动走 PayStudyTuition 并核对结算结果', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'recallStudy') throw Object.assign(Error('有待缴学费'), { code: 1054111 });
            if (route === 'studyDispatches') return { records: [{ dispatch_id: '9', tuition: { id: 1034, count: 5 } }] };
            if (route === 'payStudyTuition') return { cost: { id: 1034, count: 5 }, gain_result: { gained_proficiency: 2, total_proficiency: 5 } };
            return {};
        },
    });
    const result = await actions.operate('recallStudy', { dispatchId: '9' });
    assert.equal(result.status, 'confirmed');
    assert.match(result.notice, /自动结清待缴学费并结算/);
    assert.deepEqual(calls.filter(c => c.route !== 'inScene').map(c => c.route), ['recallStudy', 'studyDispatches', 'payStudyTuition']);
});

test('钻石学费默认被保护，显式确认后才允许结清', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'recallStudy') throw Object.assign(Error('有待缴学费'), { code: 1054111 });
            if (route === 'studyDispatches') return { records: [{ dispatch_id: '9', tuition: { id: 1004, count: 8 } }] };
            if (route === 'payStudyTuition') return { cost: { id: 1004, count: 8 }, gain_result: { gained_proficiency: 2, total_proficiency: 5 } };
            return {};
        },
    });
    await assert.rejects(actions.operate('recallStudy', { dispatchId: '9' }), { code: 'RESTAURANT_DIAMOND_PROTECTED' });
    assert.equal(calls.filter(c => c.route === 'payStudyTuition').length, 0);
    const result = await actions.operate('payStudyTuition', { dispatchId: '9', allowDiamond: true });
    assert.equal(result.status, 'confirmed');
    assert.match(result.notice, /已结清偷师学费/);
    assert.equal(calls.filter(c => c.route === 'payStudyTuition').length, 1);
});
