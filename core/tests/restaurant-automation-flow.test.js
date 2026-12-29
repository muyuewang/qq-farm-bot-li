const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { compileFunction } = require('node:vm');
const test = require('node:test');
const context = require('../dist/services/ranch/context');
const model = require('../dist/services/restaurant/model');

// Exercise the compiled orchestration, budget and checkout paths with no network or disk writes.
function load(name, stubs) {
    const filename = require.resolve('../dist/services/' + name);
    const mod = { exports: {} };
    compileFunction(readFileSync(filename, 'utf8'), ['module', 'exports', 'require'], { filename })(
        mod, mod.exports, id => {
            if (id === 'node:crypto') return require(id);
            assert.ok(Object.hasOwn(stubs, id), 'Unexpected dependency: ' + id);
            return stubs[id];
        });
    return mod.exports;
}

function harness(overrides = {}) {
    const auto = { restaurant_auto_enabled: true, restaurant_auto_mall_daily_welfare: false,
        restaurant_auto_mall_opening_share: false, ...overrides };
    const clock = { day: '2026-12-29' };
    const utils = { log() {}, getSystemDateKey: () => clock.day, getSystemClockMinutes: () => 600 };
    const socket = {};
    const network = { getWs: () => socket, getUserState: () => ({ gid: '1' }), networkEvents: new EventEmitter() };
    const snapshot = { exists: true, friends: [{ gid: '42' }], bag: { bagType: 3, allItems: [
        { itemId: 1036, count: 500 }, { itemId: 1004, count: 500 },
    ] } };
    const routes = [], calls = [], views = [];
    const replies = {
        enterFriend: { global_scene_id: 3 }, visitorView: { restaurant: {} }, leaveFriend: {},
        mallProfiles: { mall_profiles: [{ mall_type: 8 }] }, mallList: { goods_list: [] },
        mallBuy: { success: true }, claimTask: { items: [] }, claimDailyReward: { items: [] },
    };
    const transport = {
        inScene: run => run(),
        error: (code, message) => Object.assign(Error(message), { code }),
        async rpc(route, data, writing) {
            const ambient = context.getAmbientSendContext();
            const blocked = ambient?.check('mock', route);
            if (blocked) throw blocked;
            if (writing) ambient?.onSent('mock', route);
            routes.push([route, data]);
            const value = replies[route];
            if (value instanceof Error) throw value;
            return typeof value === 'function' ? value(data) : value;
        },
    };
    const inner = {
        './transport': transport, './model': model, './state': { readSnapshot: async () => snapshot },
        './auto-dishes': require('../dist/services/restaurant/auto-dishes'),
        '../../utils/network': network, '../../utils/utils': utils, '../ranch/context': context,
    };
    const restaurant = {
        getRestaurantState: async view => { views.push(view); return snapshot; },
        operateRestaurant: load('restaurant/actions', inner).operate,
    };
    const files = new Map();
    const budget = load('restaurant/auto-budget', {
        ...inner,
        '../../config/runtime-paths': { getDataFile: (...parts) => parts.join('/') },
        '../json-db': {
            readJsonFileStrict: (file, fallback) => files.has(file) ? structuredClone(files.get(file)) : fallback(),
            writeJsonFileAtomic: (file, data) => files.set(file, structuredClone(data)),
        },
    });
    const step = name => async (...args) => {
        calls.push([name, ...args]);
        return { changed: true, detail: name };
    };
    const social = { runStudy: step('runStudy'), runFriendPatrol: step('runFriendPatrol'), runRecall: step('runRecall') };
    const store = { getAutomation: () => ({ ...auto }) };
    const lock = { runExclusiveAutomationTask: (_, run) => run() };
    const module = load('restaurant-automation', {
        '../models/store': store, '../utils/network': network, '../utils/utils': utils,
        './automation-lock': lock, './ranch/context': context,
        './restaurant': restaurant, './restaurant/auto-budget': budget,
        './restaurant/auto-social': social, './restaurant/auto-dishes': { runKitchen: step('runKitchen') },
        './restaurant/auto-staff': { autoHire: step('autoHire'), autoClaimWage: step('autoClaimWage') },
        './restaurant/model': model, './restaurant/transport': transport,
    });
    return {
        auto, clock, snapshot, views, calls, routes, replies, lock, network, module, restaurant,
        run: module.runRestaurantAutomation,
        useRealVisit() { social.runFriendPatrol = load('restaurant/auto-social', inner).runFriendPatrol; },
        purchases: () => routes.filter(([route]) => route === 'mallBuy').map(([, body]) => body.goods_id),
    };
}

test('restaurant orchestration calls all six enabled delegates with one account budget', async () => {
    const h = harness({ restaurant_auto_hire: true, restaurant_auto_claim_reward: true, restaurant_auto_study: true,
        restaurant_auto_recall_study: true, restaurant_auto_patrol: true, restaurant_auto_restock: true });
    const result = await h.run();
    assert.equal(result.ok, true);
    assert.equal(result.completed, 6);
    assert.deepEqual(h.views, ['overview']);
    assert.deepEqual(h.calls.map(row => row[0]), ['runKitchen', 'autoClaimWage', 'autoHire', 'runRecall', 'runFriendPatrol', 'runStudy']);
    const guards = h.calls.filter(([name]) => !['runRecall', 'runFriendPatrol'].includes(name)).map(row => row.at(-1));
    assert.ok(guards.every(g => g === guards[0] && typeof g.perform === 'function'));
    assert.equal(h.calls[0][1], h.snapshot);
    assert.deepEqual(h.calls[2][1], h.auto);
});

test('manual execution cannot bypass the saved master, step flags or a disable while queued', async () => {
    const h = harness({ restaurant_auto_enabled: false });
    const invoke = () => h.run({ restaurant_auto_enabled: true, restaurant_auto_hire: true }, { manual: true });
    assert.equal((await invoke()).skipped, 'disabled');
    assert.equal((await h.module.runRestaurantClaimPass()).skipped, 'disabled');
    assert.equal(h.views.length, 0);
    h.auto.restaurant_auto_enabled = true;
    assert.equal((await invoke()).completed, 0);
    h.lock.runExclusiveAutomationTask = (_, run) => {
        h.auto.restaurant_auto_enabled = false;
        return run();
    };
    assert.equal((await invoke()).skipped, 'disabled');
    assert.equal(h.views.length, 1);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.routes, []);
});

test('claim notifications cannot run under stale permissions while queued', async () => {
    const h = harness({ restaurant_auto_mall_daily_welfare: true });
    h.replies.mallList.goods_list = [{ goods_id: 4001, is_available: true, is_free: true, reward_items: [{ id: 80041, count: 1 }] }];
    h.lock.runExclusiveAutomationTask = (_, run) => {
        h.auto.restaurant_auto_enabled = false;
        return run();
    };
    await h.module.runRestaurantClaimPass();
    assert.deepEqual(h.purchases(), []);
    assert.equal(h.routes.length, 0);
});

test('changing the interval replaces the old timer without duplicating the first run or event listeners', async () => {
    const h = harness();
    const jobs = new Map();
    const add = (key, ms, fn, options) => {
        assert.ok(!jobs.has(key), 'old timer still present: ' + key);
        jobs.set(key, { ms, fn, options });
    };
    const scheduler = {
        has: k => jobs.has(k), clear: k => jobs.delete(k), setTimeoutTask: add, setIntervalTask: add,
    };
    const start = () => h.module.startRestaurantTimer(scheduler, () => true);
    start();
    const initial = jobs.get('restaurant_initial');
    const first = jobs.get('restaurant_interval');
    assert.equal(first.ms, 30 * 60_000);
    start();
    assert.equal(jobs.get('restaurant_interval'), first);
    h.auto.restaurant_interval_minutes = 5;
    start();
    const interval = jobs.get('restaurant_interval');
    assert.notEqual(interval, first);
    assert.equal(interval.ms, 300_000);
    assert.equal(interval.options.preventOverlap, true);
    assert.equal(jobs.get('restaurant_initial'), initial);
    assert.equal(h.network.networkEvents.listenerCount('taskInfoNotify'), 1);
    await interval.fn();
    assert.equal(h.views.length, 1);
    jobs.set('restaurant_after_save', {});
    h.auto.restaurant_auto_enabled = false;
    start();
    assert.equal(jobs.size, 0);
});

test('an unconfirmed exit from a friend restaurant halts the tick before dispatch', async () => {
    const h = harness({ restaurant_auto_patrol: true, restaurant_auto_study: true, restaurant_friend_gids: ['42'] });
    h.useRealVisit();
    h.replies.leaveFriend = Error('timeout');
    const result = await h.run();
    assert.equal(result.ok, false);
    assert.equal(result.failed, 1);
    assert.deepEqual(h.routes.map(row => row[0]), ['enterFriend', 'visitorView', 'leaveFriend']);
    assert.equal(h.calls.some(row => row[0] === 'runStudy'), false);
});

function food(id, itemId, currency) {
    return {
        goods_id: id, price: { id: currency, count: 10 }, is_available: true,
        reward_items: [{ id: itemId, count: 1 }],
        purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 1 },
    };
}

test('medium and large takeout share one daily diamond quota; vouchers have their own limit', async () => {
    const h = harness({ restaurant_auto_buy_takeout_diamond: true, restaurant_auto_buy_takeout_diamond_count: 2,
        restaurant_auto_buy_takeout_voucher: true, restaurant_auto_buy_takeout_voucher_count: 1 });
    const large = food(3, 80043, 1004);
    large.purchase_limit.limit_count = 10;
    h.replies.mallList.goods_list.push(food(1, 80041, 1036), food(2, 80042, 1004), large);
    assert.equal((await h.run()).ok, true);
    assert.deepEqual(h.purchases(), [1, 2, 3]);
    await h.run({}, { manual: true });
    assert.deepEqual(h.purchases(), [1, 2, 3]);
    h.clock.day = '2026-12-30';
    h.auto.restaurant_auto_buy_takeout_diamond_count = 1;
    await h.run();
    assert.deepEqual(h.purchases(), [1, 2, 3, 1, 2]);
});

test('free opening-share claims cannot become paid between listing and purchase', async () => {
    const gift = { goods_id: 4002, name: '开业分享', is_available: true, is_free: true,
        share: { share_only: true, share_status: 2 }, reward_items: [{ id: 80041, count: 1 }] };
    for (const change of [
        { is_free: false, price: { id: 1004, count: 20 } },
        { price: { id: 1036, count: 10 } },
        { discount_price: 1 },
        { share: { share_only: true, share_status: 1 } },
        { ad_only: true },
        {},
    ]) {
        const h = harness({ restaurant_auto_mall_opening_share: true });
        let reads = 0;
        h.replies.mallList = () => ({ goods_list: [reads++ === 0 ? gift : { ...gift, ...change }] });
        await h.run();
        assert.deepEqual(h.purchases(), Object.keys(change).length ? [] : [4002], JSON.stringify(change));
    }
});

test('a changed dish, replenished slot or new lowest-price target cannot be overwritten', async () => {
    const h = harness();
    const slot = { slot_id: 4, dish_id: 1900001, unlocked: true, remaining: 2, capacity: 10 };
    const side_slot = [slot];
    h.replies.get = { restaurant: { dish_slots: { side_slot } } };
    const act = h.restaurant.operateRestaurant;
    await assert.rejects(act('restock', { slotId: 4, expectedDishId: 1900402, count: 5 }), /变化/);
    const swap = () => act('replaceDish', { slotId: 4, expectedDishId: 1900001, dishId: 1900402 });
    await assert.rejects(swap, /变化/);
    slot.remaining = 0;
    side_slot.push({ ...slot, slot_id: 5, dish_id: 0 });
    await assert.rejects(swap, /变化/);
    assert.ok(h.routes.every(([name]) => name === 'get'));
    side_slot.pop();
    h.replies.replaceDish = { slot: { slot_id: 4, dish_id: 1900403 } };
    await assert.rejects(swap, { outcomeUnknown: true });
    h.replies.replaceDish.slot.dish_id = 1900402;
    assert.equal((await swap()).completed, 1);
    h.replies.restock = { slots: [] };
    await assert.rejects(act('restock', { slotId: 4, expectedDishId: 1900001, count: 5 }), { outcomeUnknown: true });
});

test('paid goods are rechecked for currency, price and reward before buying', async () => {
    const h = harness({ restaurant_auto_buy_takeout_diamond: true, restaurant_auto_buy_takeout_diamond_count: 1 });
    const good = food(3, 80043, 1004);
    for (const changes of [{ price: { id: 1004, count: 99 } }, { price: { id: 1036, count: 10 } },
        { reward_items: [{ id: 80042, count: 1 }] }]) {
        let reads = 0;
        h.replies.mallList = () => ({ goods_list: [reads++ ? { ...good, ...changes } : good] });
        assert.equal((await h.run()).failed, 1);
    }
    assert.deepEqual(h.purchases(), []);
});
