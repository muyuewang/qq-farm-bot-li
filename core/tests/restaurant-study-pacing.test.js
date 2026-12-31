const assert = require('node:assert/strict');
const test = require('node:test');
const { getAmbientSendContext } = require('../dist/services/ranch/context');

function candidate(id, fee = 15, currency = 1034) {
    return { dish_id: id, total_proficiency: 1, proficiency_cap: 5,
        preview: { expected_proficiency: 2, plan_study_sec: 720, max_tuition: { id: currency, count: fee } } };
}

function fixture(gids = ['12', '13', '14', '15', '16', '17']) {
    const snapshot = {
        info: { level: 10 },
        friends: gids.map(gid => ({ gid, name: 'test' + gid })),
        recipes: [1901001].map(recipeId => ({ recipeId, status: 0, notMastered: true })),
        studyDispatches: [],
    };
    const auto = {
        restaurant_friend_gids: [...gids],
        restaurant_auto_study: true,
        restaurant_auto_recall_study: false,
        // 学费上限 10、候选收费 15：所有好友都在“超预算”分支，模拟实际账号反复扫描全量好友的情况。
        restaurant_study_limit: 10,
        restaurant_coin_limit: 5000,
    };
    const calls = [];
    const enterTimes = [];
    const replies = {
        enterFriend: { global_scene_id: 3 },
        leaveFriend: {},
        studyCandidates: { candidates: [candidate(1901003)] },
    };
    let load = { heartbeatMisses: 0, oldestPendingAgeMs: 0 };
    const hosts = {};
    const guard = {
        availableCoins: async () => 100,
        perform: async (offer, operation) => operation(),
        getStudyHosts: () => hosts,
        saveStudyHost: (gid, mark) => { hosts[gid] = mark; },
    };
    const rpc = async (route, body, writing) => {
        if (writing) {
            const context = getAmbientSendContext();
            const error = context?.check('mock', route);
            if (error) throw error;
            context?.onSent('mock', route);
        }
        if (route === 'enterFriend') enterTimes.push(Date.now());
        calls.push({ route, body });
        const result = replies[route];
        if (result instanceof Error) throw result;
        return typeof result === 'function' ? result(body) : result;
    };
    const stub = (key, exports) => {
        const file = require.resolve('../dist/' + key);
        require.cache[file] = { filename: file, loaded: true, exports };
    };
    stub('services/restaurant/transport', { rpc, inScene: fn => fn() });
    stub('utils/utils', { getSystemClockMinutes: () => 720, getSystemDateKey: () => '2026-12-31' });
    stub('utils/network', {
        getWs: () => 'socket',
        getUserState: () => ({ gid: '1' }),
        getGatewayLoad: () => load,
    });
    const file = require.resolve('../dist/services/restaurant/auto-social');
    delete require.cache[file];
    const { runStudy, resetStudyScanPass } = require(file);
    return {
        calls, enterTimes, replies,
        study: () => runStudy(snapshot, auto, guard),
        setLoad: value => { load = value; },
        resetPass: resetStudyScanPass,
        enters: () => calls.filter(c => c.route === 'enterFriend').map(c => c.body.host_gid),
        by: route => calls.filter(c => c.route === route).map(c => c.body),
    };
}

test('study pacing: one round enters at most 4 hosts and resumes the pass from the next unvisited host', async () => {
    const h = fixture();
    const first = await h.study();
    assert.equal(first.changed, false);
    assert.equal(first.incomplete, true);
    assert.equal(first.retryAfterMs, 30_000);
    assert.match(first.detail, /为避免密集进出场景暂停/);
    assert.deepEqual(h.enters(), ['12', '13', '14', '15']);

    const second = await h.study();
    assert.equal(second.changed, false);
    assert.equal(second.incomplete, undefined);
    assert.equal(second.retryAfterMs, undefined);
    assert.match(second.detail, /超出学费上限.*6 位/);
    assert.deepEqual(h.enters(), ['12', '13', '14', '15', '16', '17']);

    // 一趟扫描结束后重新开始，不再继续跳过已访问好友。
    await h.study();
    assert.equal(h.enters()[6], '12');
});

test('study pacing: successful entries keep a minimum gap instead of bursting scene switches', async () => {
    const h = fixture(['12', '13', '14']);
    const result = await h.study();
    assert.match(result.detail, /超出学费上限.*3 位/);
    assert.equal(h.enterTimes.length, 3);
    assert.ok(h.enterTimes[1] - h.enterTimes[0] >= 1000, 'second entry should wait the study gap');
    assert.ok(h.enterTimes[2] - h.enterTimes[1] >= 1000, 'third entry should wait the study gap');
});

test('study pacing: unhealthy gateway stops remaining study visits without consuming the scan pass', async () => {
    const h = fixture();
    h.setLoad({ heartbeatMisses: 1, oldestPendingAgeMs: 0 });
    const yielded = await h.study();
    assert.equal(yielded.changed, false);
    assert.equal(yielded.incomplete, true);
    assert.equal(yielded.retryAfterMs, 30_000);
    assert.match(yielded.detail, /连接压力偏大/);
    assert.deepEqual(h.enters(), []);

    h.setLoad({ heartbeatMisses: 0, oldestPendingAgeMs: 6000 });
    const stalled = await h.study();
    assert.match(stalled.detail, /连接压力偏大/);
    assert.deepEqual(h.enters(), []);

    h.setLoad({ heartbeatMisses: 0, oldestPendingAgeMs: 0 });
    const resumed = await h.study();
    assert.equal(resumed.incomplete, true);
    assert.deepEqual(h.enters(), ['12', '13', '14', '15']);
});
