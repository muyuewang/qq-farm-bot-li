const assert = require('node:assert/strict');
const test = require('node:test');
const { getAmbientSendContext, runWithSendContext } = require('../dist/services/ranch/context');

function candidate(id, fee = 15, currency = 1034) {
    return { dish_id: id, total_proficiency: 1, proficiency_cap: 5,
        preview: { expected_proficiency: 2, plan_study_sec: 720, max_tuition: { id: currency, count: fee } } };
}

function fixture() {
    const gids = ['12', '13', '14', '15', '16'];
    const snapshot = {
        info: { level: 10 }, friends: gids.map(gid => ({ gid, name: 'test' + gid })),
        recipes: [1901001, 1901003].map(recipeId => ({ recipeId, status: 0, notMastered: true })),
        studyDispatches: [], bag: { bagType: 3, allItems: [{ itemId: 390001, uid: '77', count: 1, canUse: true }] },
    };
    const auto = { restaurant_friend_gids: [...gids], restaurant_auto_patrol: true,
        restaurant_auto_study: true, restaurant_auto_recall_study: true, restaurant_study_limit: 20 };
    let minute = 720;
    const calls = [], quotes = [];
    const replies = {
        enterFriend: { global_scene_id: 3 }, leaveFriend: {},
        visitorView: { restaurant: { social: { can_clean_trash: true, trashes: [{ trash_id: 1 }] } } },
        cleanTrash: { cleaned_count: 1 }, useItem: { used_items: [{ id: 390001, count: 1 }] },
        studyCandidates: { candidates: [candidate(1901001), candidate(1901003)] },
        dispatchStudy: { dispatch_id: 8, preview: candidate(1901003).preview },
        recallStudy: { gain_result: { gained_proficiency: 2 } },
    };
    const guard = {
        availableCoins: async () => 100,
        perform: async (offer, operation) => {
            quotes.push(offer);
            const result = await operation();
            assert.equal(result.completed, 1);
            if (result.costs.some(row => row.itemId !== offer.currency) ||
                result.costs.reduce((sum, row) => sum + row.amount, 0) !== offer.amount) {
                throw Error('费用与报价不一致');
            }
            assert.deepEqual(result.costs, offer.amount ? [{ itemId: 1034, amount: offer.amount }] : []);
            return result;
        },
    };
    const rpc = async (route, body, writing) => {
        if (writing) {
            const context = getAmbientSendContext();
            const error = context?.check('mock', route);
            if (error) throw error;
            context?.onSent('mock', route);
        }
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
    stub('utils/utils', { getSystemClockMinutes: () => minute });
    stub('utils/network', { getWs: () => 'socket', getUserState: () => ({ gid: '1' }) });
    const file = require.resolve('../dist/services/restaurant/auto-social');
    delete require.cache[file];
    const { runFriendPatrol, runStudy, runRecall } = require(file);
    return {
        snapshot, auto, calls, quotes, replies, guard, setTime: m => { minute = m; },
        by: action => calls.filter(c => c.route === action).map(c => c.body),
        visit: () => runFriendPatrol(snapshot, auto), study: onAttempt => runStudy(snapshot, auto, guard, onAttempt),
        recall: () => runRecall(snapshot, auto, guard),
    };
}

test('social: empty allowlist, missing cache, blacklist, self and malformed GIDs never cause visits', async () => {
    const h = fixture();
    h.auto.restaurant_friend_gids = [];
    await h.visit();
    await h.study();
    h.snapshot.friends.push({ gid: '1' });
    h.auto.restaurant_friend_gids = ['1', '22', '12', '-3', '0'];
    h.auto.restaurant_friend_blacklist = ['12'];
    await h.visit();
    await h.study();
    assert.deepEqual(h.calls, []);
});

test('social: rotate by allowlist order; ordinary visits never clean or consume items', async () => {
    const h = fixture();
    h.auto.restaurant_friend_gids = ['16', '15', '13', '16', '14', '12'];
    await h.visit();
    await h.visit();
    assert.deepEqual(h.by('enterFriend').map(v => v.host_gid), ['16', '15', '13', '14', '12', '16']);
    assert.equal(h.by('leaveFriend').length, 6);
    assert.equal(h.by('useItem').length, 0);
    assert.equal(h.by('cleanTrash').length, 0);
});

test('social: clean only eligible targets and never place more restaurant trash than available', async () => {
    const h = fixture();
    Object.assign(h.auto, { restaurant_auto_patrol: false, restaurant_auto_mooch: true, restaurant_auto_place_items: true });
    h.replies.visitorView = ({ host_gid }) => ({
        restaurant: { social: { can_clean_trash: host_gid === '13', trashes: [{ trash_id: 4 }] } },
    });
    await h.visit();
    assert.deepEqual(h.by('cleanTrash').map(x => x.host_gid), ['13']);
    assert.equal(h.by('useItem').length, 1);
    assert.deepEqual(h.by('useItem')[0], {
        item: { id: 390001, count: 1, uid: '77' }, target: { host_gid: '12', use_config_id: 0 },
    });
    h.snapshot.bag.allItems[0].realCount = 0;
    await h.visit();
    assert.equal(h.by('useItem').length, 1);
});

test('social: retry restaurant trash use with parameter fallbacks on 1000020', async () => {
    const h = fixture();
    Object.assign(h.auto, { restaurant_auto_patrol: false, restaurant_auto_mooch: true, restaurant_auto_place_items: true });
    let attempts = 0;
    h.replies.useItem = () => {
        attempts++;
        if (attempts === 1) throw Object.assign(Error('请求参数错误'), { code: 1000020 });
        return { used_items: [{ id: 390001, count: 1 }] };
    };
    const result = await h.visit();
    assert.equal(result.changed, true);
    assert.match(result.detail, /放置餐厅垃圾 1 份/);
    assert.equal(attempts, 2);
    assert.deepEqual(h.by('useItem')[1], {
        item: { id: 390001, count: 1, uid: '77' }, target: { host_gid: '12' },
    });
});

test('social: only use unlocked trash from an available restaurant bag', async () => {
    const h = fixture();
    const { mapBag } = require('../dist/services/restaurant/model');
    Object.assign(h.auto, { restaurant_auto_patrol: false, restaurant_auto_place_items: true });
    const bag = (scene, locked) => mapBag({ global_scene_id: scene,
        physical_items: [{ id: 390001, count: 2, is_locked: locked }] });
    const locked = bag(3, true);
    assert.equal(locked.allItems[0].canUse, true);
    assert.equal(locked.allItems[0].locked, true);
    const rawLock = bag(3, false);
    rawLock.allItems[0].is_locked = true;
    const disabled = bag(3, false);
    disabled.allItems[0].canUse = false;
    for (const blocked of [locked, rawLock, disabled, bag(1, false)]) {
        h.snapshot.bag = blocked;
        await h.visit();
    }
    h.snapshot.bag = bag(3, false);
    h.snapshot.bagError = 'offline';
    await h.visit();
    assert.deepEqual(h.calls, []);
    h.snapshot.bagError = '';
    await h.visit();
    assert.equal(h.by('useItem').length, 2);
});

test('social: respect overnight and daytime quiet windows; only recall completed dispatches', async () => {
    const h = fixture();
    Object.assign(h.auto, { restaurant_quiet_enabled: true, restaurant_quiet_start: '23:00', restaurant_quiet_end: '07:00' });
    h.snapshot.studyDispatches = [1, 2, 3, 2].map((status, i) => ({ status, dispatchId: i + 1 }));
    for (const m of [1380, 1439, 0, 419]) {
        h.setTime(m);
        await h.visit();
        await h.study();
    }
    assert.equal(h.calls.length, 0);
    await h.recall();
    assert.deepEqual(h.by('recallStudy').map(x => Number(x.dispatch_id)), [2, 4]);
    h.setTime(420);
    await h.visit();
    h.auto.restaurant_quiet_start = '06:00';
    h.setTime(375);
    await h.visit();
    h.auto.restaurant_quiet_start = '07:00';
    await h.visit();
    assert.equal(h.by('enterFriend').length, 3);
});

test('social: rotate past unreachable restaurants; verify dispatch under guard before leaving, without host_type', async () => {
    const h = fixture();
    h.replies.enterFriend = ({ host_gid }) => {
        if (host_gid !== '16') throw Object.assign(Error('code=1054003'), { name: 'GatewayError' });
        return { global_scene_id: 3 };
    };
    assert.equal((await h.study()).changed, false);
    assert.equal((await h.study()).changed, true);
    assert.equal(h.quotes[0].amount, 15);
    assert.equal(h.quotes[0].currency, 1034);
    assert.match(h.quotes[0].label, /偷师.*麻辣萝卜干.*16/);
    assert.deepEqual(h.by('dispatchStudy'), [{ host_gid: '16', dish_id: 1901003 }]);
    assert.deepEqual(h.calls.slice(-4).map(c => c.route), ['enterFriend', 'studyCandidates', 'dispatchStudy', 'leaveFriend']);
    assert.ok(h.calls.every(c => !Object.hasOwn(c.body, 'host_type')));
});

test('social: three occupied slots, study read failure and mastered recipes prevent dispatch', async () => {
    const h = fixture();
    h.snapshot.studyDispatches = [1, 1, 2, 3].map(status => ({ status }));
    await h.study();
    h.snapshot.studyDispatches = [];
    h.snapshot.studyError = 'offline';
    await h.study();
    h.snapshot.studyError = '';
    h.snapshot.recipes = h.snapshot.recipes.map(r => ({ ...r, status: 2, mastered: true, notMastered: false }));
    await h.study();
    assert.equal(h.by('dispatchStudy').length, 0);
});

test('social: start the study cooldown only on the first sent visit, never on local skips', async () => {
    const h = fixture();
    let attempts = 0;
    const run = () => h.study(() => { attempts++; });
    Object.assign(h.auto, { restaurant_quiet_enabled: true, restaurant_quiet_start: '10:00', restaurant_quiet_end: '16:00' });
    await run();
    h.auto.restaurant_quiet_enabled = false;
    h.snapshot.studyDispatches = [1, 1, 2].map(status => ({ status }));
    await run();
    h.snapshot.studyDispatches = [];
    h.auto.restaurant_friend_gids = [];
    await run();
    h.auto.restaurant_friend_gids = ['12', '13'];
    await assert.rejects(runWithSendContext({ check: () => new Error('cancelled'), onSent() {} }, run), /cancelled/);
    assert.equal(attempts, 0);
    assert.deepEqual(h.calls, []);
    h.replies.enterFriend = new Error('code=1054003');
    await run();
    assert.equal(h.by('enterFriend').length, 2);
    assert.equal(attempts, 1);
});

test('social: require explicit permitted tuition, small enough for limit and balance; a blocked guard stops writes', async () => {
    const h = fixture();
    const missing = candidate(1901003);
    delete missing.preview.max_tuition;
    h.replies.studyCandidates.candidates = [missing, candidate(1901003, 2, 1002), candidate(1901003, 21)];
    await h.study();
    h.replies.studyCandidates.candidates = [candidate(1901003)];
    h.guard.availableCoins = async () => 14;
    await h.study();
    h.auto.restaurant_study_limit = 0;
    h.guard.availableCoins = async () => 600;
    await h.study();
    assert.equal(h.quotes.length, 0);
    h.guard.perform = async () => null;
    h.replies.studyCandidates.candidates = [candidate(1901003, 0)];
    await h.study();
    assert.equal(h.by('dispatchStudy').length, 0);
});

test('social: no dispatch on missing quote, allow a confirmed free lesson and reject a changed receipt', async () => {
    const h = fixture();
    h.auto.restaurant_study_limit = 0;
    h.replies.studyCandidates.candidates = [candidate(1901003, 0)];
    h.replies.dispatchStudy.preview = candidate(1901003, 0).preview;
    assert.equal((await h.study()).changed, true);
    assert.equal(h.quotes[0].amount, 0);
    assert.equal(h.quotes[0].currency, 1034);
    h.replies.dispatchStudy.preview = candidate(1901003, 1).preview;
    await assert.rejects(h.study, /费用与报价/);
    h.replies.dispatchStudy.preview = candidate(1901003, 0, 1002).preview;
    await assert.rejects(h.study, /费用与报价/);
    delete h.replies.dispatchStudy.preview.max_tuition;
    await assert.rejects(h.study, { outcomeUnknown: true });
    assert.equal(h.by('leaveFriend').length, 4);
});

test('social: uncertain entry and cancelled reads still leave; a failed exit prevents another visit', async () => {
    const h = fixture();
    h.replies.enterFriend = Error('timeout');
    await assert.rejects(runWithSendContext({
        check: (_, name) => name === 'leaveFriend' ? Error('cancelled') : null, onSent() {},
    }, h.visit), /timeout/);
    assert.equal(h.by('leaveFriend').length, 1);
    h.replies.enterFriend = { global_scene_id: 3 };
    h.replies.visitorView = Error('read failed');
    await assert.rejects(h.visit, /read failed/);
    assert.equal(h.by('leaveFriend').length, 2);
    h.replies.leaveFriend = Error('exit failure');
    await assert.rejects(h.study, { code: 'RESTAURANT_FRIEND_LEAVE_UNCONFIRMED' });
    assert.equal(h.by('enterFriend').length, 3);
});

test('social: keep int64 GIDs exact and never broaden permissions when the cache is partial or lists are cleared', async () => {
    const h = fixture();
    const max = '9223372036854775807';
    h.snapshot.friends = [{ gid: Number(max) }, { gid: max }, { gid: '9223372036854775808' }, { gid: '16' }];
    h.auto.restaurant_friend_gids = [max, '9223372036854775808', '14', '16'];
    h.auto.restaurant_friend_blacklist = ['16'];
    await h.visit();
    assert.deepEqual(h.by('enterFriend').map(x => x.host_gid), [max]);
    h.auto.restaurant_friend_gids = [];
    h.auto.restaurant_friend_blacklist = [];
    await h.visit();
    await h.study();
    assert.equal(h.by('enterFriend').length, 1);
});

test('social: task robot restaurant is prioritized with host_type=1 and only its requested dish is chosen', async () => {
    const h = fixture();
    h.auto.restaurant_friend_gids = [];
    h.snapshot.friends.push({ gid: '29309', name: '任务机器人' });
    h.snapshot.tasks = [{
        taskId: 500001, desc: '在好友 29309 的餐厅偷师『白开水』',
        progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: true,
    }];
    h.replies.studyCandidates = { candidates: [candidate(1901003, 15), candidate(1900001, 10)] };
    h.replies.dispatchStudy = { dispatch_id: 8, preview: candidate(1900001, 10).preview };
    const result = await h.study();
    assert.equal(result.changed, true);
    assert.deepEqual(h.by('enterFriend'), [{ host_gid: '29309', global_scene_id: 3, host_type: 1, reason: 2 }]);
    assert.deepEqual(h.by('studyCandidates'), [{ host_gid: '29309', host_type: 1 }]);
    assert.deepEqual(h.by('dispatchStudy'), [{ host_gid: '29309', dish_id: 1900001, host_type: 1 }]);
    assert.deepEqual(h.by('leaveFriend'), [{ host_gid: '29309', global_scene_id: 3, host_type: 1 }]);
});

test('social: bot friend is auto-included in study with host_type=1 but patrol never enters robot restaurants', async () => {
    const h = fixture();
    const bot = { gid: '88', name: '机器人好友', avatarUrl: 'https://example.com/img_botHead1.png' };
    h.snapshot.friends.push(bot);
    h.auto.restaurant_friend_gids = ['88'];
    await h.visit();
    assert.equal(h.calls.length, 0, '巡查应跳过机器人餐厅');
    h.auto.restaurant_friend_gids = [];
    await h.study();
    assert.deepEqual(h.by('enterFriend'), [{ host_gid: '88', global_scene_id: 3, host_type: 1, reason: 2 }]);
    assert.ok(h.by('studyCandidates').every(body => body.host_type === 1));
    assert.ok(h.by('dispatchStudy').every(body => body.host_type === 1));
    assert.ok(h.by('leaveFriend').every(body => body.host_type === 1));
});

test('social: pending coin tuition is settled under budget guard on recall; diamond tuition waits for manual confirmation', async () => {
    const h = fixture();
    h.snapshot.studyDispatches = [{ dispatchId: '9', status: 2, tuition: { itemId: 1034, amount: 5, name: '美食金币' } }];
    h.replies.recallStudy = Object.assign(Error('有待缴学费'), { code: 1054111 });
    h.replies.payStudyTuition = { cost: { id: 1034, count: 5 }, gain_result: { gained_proficiency: 2, total_proficiency: 5 } };
    const result = await h.recall();
    assert.equal(result.changed, true);
    assert.deepEqual(h.by('payStudyTuition'), [{ dispatch_id: '9' }]);
    assert.deepEqual(h.quotes[0], { key: 'study-tuition:9', label: '结清偷师学费 #9', amount: 5, currency: 1034 });

    const d = fixture();
    d.snapshot.studyDispatches = [{ dispatchId: '10', status: 2, tuition: { itemId: 1004, amount: 8, name: '钻石' } }];
    d.replies.recallStudy = Object.assign(Error('有待缴学费'), { code: 1054111 });
    const skippedResult = await d.recall();
    assert.equal(skippedResult.changed, false);
    assert.match(skippedResult.detail, /需手动结清/);
    assert.equal(d.by('payStudyTuition').length, 0);
    assert.equal(d.quotes.length, 0);
});
