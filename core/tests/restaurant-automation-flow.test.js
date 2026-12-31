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
        restaurant_auto_mall_opening_share: false, restaurant_coin_daily: 20000, restaurant_coin_reserve: 0,
        restaurant_voucher_daily: 30, restaurant_diamond_daily: 32, ...overrides };
    const clock = { day: '2026-12-29' };
    const utils = { log() {}, logWarn() {}, getSystemDateKey: () => clock.day, getSystemClockMinutes: () => 600 };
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
    const round = require('../dist/services/restaurant/round');
    const inner = {
        './transport': transport, './model': model, './state': { readSnapshot: async () => snapshot },
        './study-targets': require('../dist/services/restaurant/study-targets'),
        './auto-dishes': require('../dist/services/restaurant/auto-dishes'),
        './catalog': require('../dist/services/restaurant/catalog'),
        './round': round,
        '../restaurant-automation': { notifyStudyDispatched() {}, notifyStudyRecalled() {} },
        '../../utils/network': network, '../../utils/utils': utils, '../ranch/context': context,
    };
    const restaurant = {
        getRestaurantState: async view => { views.push(view); return snapshot; },
        operateRestaurant: load('restaurant/actions', inner).operate,
        inRestaurantScene: run => run(),
    };
    const files = new Map();
    const ledgerWrites = [];
    let lastGuard = null;
    const budget = load('restaurant/auto-budget', {
        ...inner,
        '../../config/runtime-paths': { getDataFile: (...parts) => parts.join('/') },
        '../json-db': {
            readJsonFileStrict: (file, fallback) => files.has(file) ? structuredClone(files.get(file)) : fallback(),
            writeJsonFileAtomic: (file, data) => {
                files.set(file, structuredClone(data));
                ledgerWrites.push(files.get(file));
            },
        },
    });
    const origMakeGuard = budget.makeGuard;
    budget.makeGuard = (...args) => { const g = origMakeGuard(...args); lastGuard = g; return g; };
    const step = name => async (...args) => {
        calls.push([name, ...args]);
        return { changed: true, detail: name };
    };
    const social = { runStudy: step('runStudy'), runFriendPatrol: step('runFriendPatrol'), runRecall: step('runRecall'), extractActiveStudyEndMs: () => 0 };
    const store = { getAutomation: () => ({ ...auto }) };
    const lock = { runExclusiveAutomationTask: (_, run) => run() };
    const module = load('restaurant-automation', {
        '../models/store': store, '../utils/network': network, '../utils/utils': utils,
        '../utils/request-context': { runWithRequestClass: (_, run) => run() },
        '../config/restaurant-automation': require('../dist/config/restaurant-automation'),
        './automation-lock': lock, './ranch/context': context,
        './restaurant': restaurant, './restaurant/auto-budget': budget,
        './restaurant/auto-recipes': require('../dist/services/restaurant/auto-recipes'),
        './restaurant/auto-social': social, './restaurant/auto-dishes': { runKitchen: step('runKitchen') },
        './restaurant/auto-staff': { autoHire: step('autoHire'), autoClaimWage: step('autoClaimWage') },
        './restaurant/model': model, './restaurant/transport': transport, './restaurant/round': round,
    });
    return {
        auto, clock, snapshot, views, calls, routes, replies, lock, network, module, restaurant, ledgerWrites,
        guard: () => lastGuard,
        run: module.runRestaurantAutomation,
        report: () => files.get('restaurant-auto-1.json') || files.get('restaurant-auto/1.json'),
        useRealStudy() { Object.assign(social, load('restaurant/auto-social', inner)); },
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
    assert.deepEqual(h.views, ['overview', 'recipes']);
    assert.deepEqual(h.calls.map(row => row[0]), ['runKitchen', 'autoClaimWage', 'autoHire', 'runRecall', 'runFriendPatrol', 'runStudy']);
    const guards = h.calls.filter(([name]) => !['runRecall', 'runFriendPatrol'].includes(name))
        .map(row => row[0] === 'runStudy' ? row[3] : row.at(-1));
    assert.ok(guards.every(g => g === guards[0] && typeof g.perform === 'function'));
    assert.equal(h.calls[0][1], h.snapshot);
    assert.equal(h.calls[2][1].restaurant_auto_enabled, true);
    assert.equal(h.calls[2][1].restaurant_coin_limit, 5000);
});

test('manual execution cannot bypass the saved master or a disable while queued', async () => {
    const h = harness({ restaurant_auto_enabled: false });
    const invoke = () => h.run({ restaurant_auto_enabled: true, restaurant_auto_hire: true }, { manual: true });
    assert.equal((await invoke()).skipped, 'disabled');
    assert.equal((await h.module.runRestaurantClaimPass()).skipped, 'disabled');
    assert.equal(h.views.length, 0);
    h.auto.restaurant_auto_enabled = true;
    assert.equal((await invoke()).completed, 1);
    const viewsBefore = h.views.length;
    const callsBefore = h.calls.length;
    h.lock.runExclusiveAutomationTask = (_, run) => {
        h.auto.restaurant_auto_enabled = false;
        return run();
    };
    assert.equal((await invoke()).skipped, 'disabled');
    assert.equal(h.views.length, viewsBefore);
    assert.equal(h.calls.length, callsBefore);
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

test('startRestaurantTimer plugs into the unified scheduler, replaces the interval and disables cleanly', async () => {
    const h = harness();
    const scheduler = { has: () => false, clear() {}, setTimeoutTask() {}, setIntervalTask() {} };
    let wakes = 0;
    const start = (changed = false) => h.module.startRestaurantTimer(scheduler, () => true, () => { wakes++; }, () => true, changed);
    start();
    const firstRun = h.module.nextRunAt();
    assert.ok(firstRun > Date.now() && firstRun <= Date.now() + 31_000);
    start();
    assert.equal(h.module.nextRunAt(), firstRun);
    h.auto.restaurant_interval_minutes = 5;
    start(true);
    const intervalAt = h.module.nextRunAt();
    assert.ok(intervalAt > Date.now() + 250_000 && intervalAt <= Date.now() + 301_000);
    start(true);
    const changedAt = h.module.nextRunAt();
    assert.ok(changedAt > Date.now() && changedAt <= Date.now() + 3_000);
    assert.ok(wakes > 0);
    h.auto.restaurant_auto_enabled = false;
    start(true);
    assert.equal(h.module.nextRunAt(), Infinity);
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

test('a burst during the notification cooldown schedules one trailing check with current permissions', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
    const h = harness({ restaurant_auto_activity_claim: true, restaurant_interval_minutes: 30 });
    const scheduler = { clear() {}, has: () => false, setTimeoutTask() {}, setIntervalTask() {} };
    h.module.startRestaurantTimer(scheduler, () => true, () => {}, () => true, false);
    assert.equal(h.network.networkEvents.listenerCount('taskInfoNotify'), 1);
    h.auto.restaurant_interval_minutes = 60;
    h.module.startRestaurantTimer(scheduler, () => true, () => {}, () => true, true);
    h.network.networkEvents.emit('activitiesChanged');
    const firstAt = h.module.nextRunAt();
    assert.ok(firstAt >= 1001500 && firstAt <= 1002000);
    h.network.networkEvents.emit('activitiesChanged');
    assert.equal(h.module.nextRunAt(), firstAt);
    t.mock.timers.tick(1500);
    await h.module.runRestaurantTick(scheduler, () => true);
    assert.deepEqual(h.views, ['opening']);
    h.network.networkEvents.emit('activitiesChanged');
    const trailingAt = h.module.nextRunAt();
    assert.ok(Number.isFinite(trailingAt) && trailingAt > 1001500);
    h.network.networkEvents.emit('activitiesChanged');
    assert.equal(h.module.nextRunAt(), trailingAt);
    h.auto.restaurant_auto_activity_claim = false;
    t.mock.timers.tick(60000);
    await h.module.runRestaurantTick(scheduler, () => true);
    assert.equal(h.views.length, 1);
});

test('recall refreshes study seats; a local skip does not start the host visit cooldown', async () => {
    for (const recall of [true, false]) {
        const h = harness({ restaurant_auto_recall_study: recall, restaurant_auto_study: true, restaurant_friend_gids: ['42'] });
        h.useRealStudy();
        const preview = { expected_proficiency: 2, plan_study_sec: 720, max_tuition: { id: 1034, count: 0 } };
        Object.assign(h.snapshot, {
            info: { level: 10 }, recipes: [{ recipeId: 1901003, notMastered: true }],
            studyDispatches: [{ dispatchId: '11', status: 2 }, { status: 1 }, { status: 1 }],
        });
        h.replies.recallStudy = { gain_result: { gained_proficiency: 2 } };
        h.replies.studyCandidates = { candidates: [{ dish_id: 1901003, total_proficiency: 1, proficiency_cap: 5, preview }] };
        h.replies.dispatchStudy = { dispatch_id: 8, preview };
        const fresh = { ...h.snapshot, studyDispatches: [] };
        h.restaurant.getRestaurantState = async view => view === 'recipes' ? fresh : h.snapshot;
        await h.run();
        if (!recall) {
            assert.equal(h.routes.length, 0);
            h.snapshot.studyDispatches = fresh.studyDispatches;
            await h.run();
        }
        assert.deepEqual(h.routes.map(([route]) => route), [
            ...(recall ? ['recallStudy'] : []), 'enterFriend', 'studyCandidates', 'dispatchStudy', 'leaveFriend',
        ]);
        h.snapshot.studyDispatches = fresh.studyDispatches;
        await h.run();
        assert.equal(h.routes.filter(([route]) => route === 'enterFriend').length, 1);
    }
});

function recipeHarness(options = {}) {
    const h = harness({ restaurant_auto_research_recipe: true, ...options });
    const recipeId = 1902004;
    h.snapshot.bag.allItems.push({ itemId: 1034, count: 1500 });
    h.snapshot.recipes = [{
        recipeId, name: '麻酱素什锦', level: 7, status: 1, canResearch: true, isSide: false,
        ingredients: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], trialProgress: { failCount: 0, canReveal: false, ingredientIds: [] },
    }];
    const coins = { id: 1034, count: 120 };
    h.replies.trial = { matched: true, research_cost: coins };
    h.replies.research = { recipe: { dish_id: recipeId, recipe_state: 4 }, costs: [coins] };
    h.replies.revealRecipe = { ingredient_ids: [2, 6, 8, 9], costs: [{ id: 1034, count: 10 }] };
    h.recipe = h.snapshot.recipes[0];
    h.actions = () => h.routes.map(([route]) => route);
    return h;
}

test('a fresh eligible recipe can start without hints; only one research starts per round', async () => {
    const h = recipeHarness();
    h.snapshot.recipes.push({ ...h.recipe, recipeId: 1902003, level: 5 });
    assert.equal((await h.run()).completed, 1);
    const g = h.calls.flat().find((x, i) => i > 0 && x && typeof x.perform === 'function');
    if (g) {
        console.log('GUARD', await g.availableCoins(), JSON.stringify(g.report()));
        console.log('PERFORM', JSON.stringify(await g.perform({ key: 'probe', label: 'probe', amount: 120, currency: 1034 }, async () => ({ completed: 1, costs: [{ itemId: 1034, amount: 120 }] }))));
    }
    assert.deepEqual(h.actions(), ['trial', 'research']);
    assert.deepEqual(h.routes[0][1], { dish_id: 1902004, ingredient_ids: [1, 2, 3, 4] });
    assert.equal(h.report().spent, 120);
    assert.deepEqual(h.report().pending, []);
});

test('failed combinations are not replayed; keep confirmed matches and bound retries even with stale snapshots', async () => {
    const h = recipeHarness();
    h.replies.trial = ({ ingredient_ids }) => ({
        matched: false,
        slots: ingredient_ids.map(id => ({ ingredient_id: id, match: id === 2 })),
    });
    for (let i = 0; i < 5; i++) {
        await h.run();
        h.recipe.trialProgress.ingredientIds = h.routes.at(-1)[1].ingredient_ids;
    }
    assert.deepEqual(h.actions(), ['trial', 'trial', 'trial']);
    assert.deepEqual(h.routes.map(([, request]) => request.ingredient_ids), [[1, 2, 3, 4], [2, 5, 6, 7], [2, 8, 9, 10]]);
    assert.match(h.report().lastMessage, /没有新的试配组合/);
});

test('a rejected previous recipe can use one authorized hint and then recheck the quote without paying twice', async () => {
    const h = recipeHarness({ restaurant_auto_reveal_hint: true });
    const good = h.replies.trial;
    h.replies.trial = { matched: false };
    await h.run();
    h.recipe.trialProgress = { ingredientIds: [4, 3, 2, 1], canReveal: true, failCount: 1 };
    h.replies.trial = good;
    h.snapshot.bag.allItems.at(-1).count = 100;
    await h.run();
    assert.deepEqual(h.actions(), ['trial', 'trial', 'revealRecipe', 'trial']);
    assert.equal(h.report().spent, 10);
    const firstDebit = h.ledgerWrites.find(w => w.spent === 10 && !w.pending.length);
    assert.deepEqual(firstDebit.trials[1902004].known, [2, 6, 8, 9]);
    h.snapshot.bag.allItems.at(-1).count = 1000;
    await h.run();
    assert.deepEqual(h.actions(), ['trial', 'trial', 'revealRecipe', 'trial', 'trial', 'research']);
    assert.deepEqual(h.routes[3][1].ingredient_ids, [2, 6, 8, 9]);
    assert.equal(h.report().spent, 130);
});

test('no paid hints with a reserve, daily limit or disabled permission; no work while research is busy', async () => {
    for (const options of [{ restaurant_coin_reserve: 1 }, { restaurant_daily_coin_limit: 1000 },
        { restaurant_auto_reveal_hint: false }]) {
        const h = recipeHarness({ restaurant_auto_reveal_hint: true, ...options });
        h.recipe.trialProgress.canReveal = true;
        await h.run();
        assert.deepEqual(h.actions(), ['trial', 'research']);
    }
    const h = recipeHarness({ restaurant_auto_reveal_hint: true });
    h.recipe.trialProgress.canReveal = true;
    h.snapshot.recipes.push({ status: 4 });
    await h.run();
    assert.deepEqual(h.actions(), []);
    assert.match(h.report().lastMessage, /研发中/);
});

test('unaffordable recipes cannot monopolize the two trial slots', async () => {
    const h = recipeHarness();
    h.snapshot.recipes.push({ ...h.recipe, recipeId: 1902003, level: 5 }, { ...h.recipe, recipeId: 1902002, level: 3 });
    h.replies.trial = ({ dish_id }) => ({ matched: true, research_cost: { id: 1034, count: dish_id === 1902002 ? 120 : 5000 } });
    h.replies.research.recipe.dish_id = 1902002;
    await h.run();
    assert.deepEqual(h.actions(), ['trial', 'trial']);
    await h.run();
    assert.deepEqual(h.actions(), ['trial', 'trial', 'trial', 'research']);
    assert.equal(h.routes.at(-1)[1].dish_id, 1902002);
});

test('absent, invalid or unaffordable quotes never authorize research', async () => {
    for (const quote of [undefined, { id: 1034 }, { id: 1004, count: 1 }, { id: 1034, count: -5 },
        { id: 1034, count: 1510 }]) {
        const h = recipeHarness();
        h.replies.trial.research_cost = quote;
        await h.run();
        assert.deepEqual(h.actions(), ['trial']);
        assert.equal(h.report().spent, 0);
    }
});

test('ambiguous hint and research receipts are held, not announced as a success or repeated', async () => {
    for (const hint of [true, false]) {
        const h = recipeHarness({ restaurant_auto_reveal_hint: true });
        h.recipe.trialProgress.canReveal = hint;
        h.replies.revealRecipe.ingredient_ids = [];
        h.replies.research.recipe.recipe_state = 1;
        const result = await h.run();
        assert.equal(result.failed, 1);
        assert.equal(result.completed, 0);
        assert.equal(h.report().pending.length, 1);
        await h.run();
        assert.deepEqual(h.actions(), hint ? ['revealRecipe'] : ['trial', 'research']);
    }
});
