const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { makeGuard } = require('../dist/services/restaurant/auto-budget');
const { getAmbientSendContext } = require('../dist/services/ranch/context');

const slot = (slotId, dishId, stock = 0, kind = 1) => ({ slotId, dishId, stock, kind, active: true, maxStock: 10 });
const recipe = recipeId => ({ recipeId, mastered: true });

function kitchen() {
    const writes = [];
    const requests = [];
    const snapshot = {
        info: { level: 5 }, slots: [slot(1, 1902001), slot(4, 1900001, 0, 2)],
        recipes: [1902001, 1902002, 1902003, 1900001, 1900402].map(recipe),
    };
    const auto = { restaurant_auto_select_dish: true, restaurant_auto_restock: true };
    const guard = {
        availableCoins: async () => 1000,
        isSlotPending: () => false,
        mustSellOut: () => false,
        async perform(request, run) {
            requests.push(request);
            return run();
        },
    };
    const file = require.resolve('../dist/services/restaurant/auto-dishes');
    const local = createRequire(file);
    const restaurant = {
        async operateRestaurant(action, payload) {
            writes.push({ action, ...payload });
            const cost = requests.at(-1).amount;
            return { status: 'confirmed', completed: payload.count || 1, costs: cost ? [{ itemId: 1034, amount: cost }] : [] };
        },
    };
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
        module: mod, exports: mod.exports,
        require: key => key === './index' ? restaurant : local(key),
    }, { filename: file });
    return { snapshot, auto, guard, requests, writes, restaurant, engine: mod.exports, lowest: mod.exports.lowestPriceSlot,
        run: () => mod.exports.runKitchen(snapshot, auto, guard),
        preview: () => mod.exports.previewKitchen(snapshot, auto, guard) };
}

test('replace only the cheapest active slot per kind, ties by slot ID, empty first', async () => {
    const h = kitchen();
    const slots = [slot(2, 1902001), slot(1, 1901001), slot(3, 1902002)];
    assert.equal(h.lowest(slots, 1).slotId, 1);
    assert.equal(h.lowest([...slots, slot(5, 0)], 1).slotId, 5);
    assert.equal(h.lowest([...slots, slot(6, 999999)], 1), undefined);
    h.snapshot.slots.push(slot(2, 1902002, 8));
    assert.equal((await h.run()).changed, true);
    assert.deepEqual(h.writes.filter(x => x.action === 'replaceDish').map(x => x.dishId), [1902003, 1900402]);
    assert.deepEqual(h.writes.filter(x => x.action === 'restock').map(x => [x.slotId, x.expectedDishId, x.count]), [[2, 1902002, 2]]);
    assert.equal(h.requests.find(r => r.amount > 0).amount, 22);
    assert.ok(h.requests.every(r => r.currency === 1034));
});

test('waiting for sellout skips only that slot; a legacy disabled switch cannot discard or refill old stock', async () => {
    const h = kitchen();
    h.snapshot.slots = [slot(1, 1902001, 3), slot(2, 1902002, 7)];
    const preview = await h.preview();
    assert.equal(preview.items[0].count, 0);
    assert.match(preview.items[0].reason, /售完/);
    assert.equal(preview.estimatedCost, 33);
    assert.equal(h.requests.length, 0);
    assert.equal(h.writes.length, 0);
    await h.run();
    assert.deepEqual(h.writes.map(x => x.slotId), [2]);
    h.writes.length = 0;
    h.auto.restaurant_inventory_first = false;
    await h.run();
    assert.deepEqual(h.writes.map(x => x.slotId), [2]);
});

function installBudget(t, h, coins) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-kitchen-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    h.snapshot.bag = { bagType: 3, allItems: [{ itemId: 1034, count: coins }] };
    const reload = (day = '2026-12-29') => Object.assign(h.guard,
        makeGuard(h.auto, h.snapshot, { file: path.join(dir, 'test.json'), day }));
    reload();
    return reload;
}

test('pending restock does not reserve the slot budget twice or block other dishes', async t => {
    const h = kitchen();
    h.auto.restaurant_auto_select_dish = false;
    h.snapshot.slots = [slot(1, 1902002), slot(4, 1900001, 0, 2)];
    const reload = installBudget(t, h, 110);
    await assert.rejects(h.guard.perform({ key: 'restock:1:1902002', label: 'test', amount: 110, currency: 1034 }, async () => {
        getAmbientSendContext().onSent('restaurant', 'RestockDish');
        throw new Error('timeout');
    }), /timeout/);
    reload();
    const plan = await h.preview();
    assert.match(plan.items[0].reason, /待核对/);
    assert.equal(plan.items[0].count, 0);
    assert.equal(plan.estimatedCost, 50);
    assert.equal(plan.items[1].count, 10);
    h.restaurant.operateRestaurant = async (action, payload) => {
        h.writes.push([action, payload.slotId]);
        return { completed: 10, costs: [{ itemId: 1034, amount: 50 }] };
    };
    await h.run();
    assert.deepEqual(h.writes, [['restock', 4]]);
    assert.equal(h.guard.report().pending.length, 1);
    assert.equal(await h.guard.availableCoins(), 60);
    h.auto.restaurant_auto_select_dish = true;
    assert.match((await h.preview()).items[0].reason, /待核对/);
});

test('a better recipe stops restocking at the 80% threshold, even if funds are temporarily short', async () => {
    const h = kitchen();
    h.snapshot.slots = [{ ...slot(1, 1902002, 640), maxStock: 800 }];
    Object.assign(h.auto, { restaurant_inventory_first: false, restaurant_dish_strategy: 'exp', restaurant_restock_threshold: 80 });
    for (const permission of [undefined, false, 'true']) {
        h.auto.restaurant_allow_stock_loss = permission;
        assert.equal((await h.run()).changed, false);
        assert.match((await h.preview()).items[0].reason, /暂停补货/);
    }
    h.auto.restaurant_inventory_first = true;
    h.auto.restaurant_allow_stock_loss = true;
    assert.equal((await h.run()).changed, false);
    h.guard.availableCoins = async () => 11;
    assert.equal((await h.run()).changed, false);
    assert.match((await h.preview()).items[0].reason, /预算不足/);
    assert.deepEqual(h.writes, []);
});

function installActions(h, slot, replace) {
    const file = require.resolve('../dist/services/restaurant/actions');
    const local = createRequire(file);
    const transport = {
        inScene: run => run(),
        error: (code, message) => Object.assign(new Error(message), { code }),
        rpc: async (name, payload) => {
            if (name === 'get') return { restaurant: { dish_slots: { main_slot: [slot] } } };
            assert.equal(name, 'replaceDish');
            h.writes.push(payload.dish_id);
            getAmbientSendContext().onSent('restaurant', 'ReplaceDish');
            return replace(payload);
        },
    };
    const stubs = { './transport': transport, './auto-dishes': h.engine, './state': { readSnapshot: async () => h.snapshot },
        '../../utils/utils': { log() {} } };
    const mod = { exports: {} };
    vm.compileFunction(fs.readFileSync(file, 'utf8'), ['module', 'exports', 'require'], { filename: file })(
        mod, mod.exports, key => stubs[key] || local(key));
    h.restaurant.operateRestaurant = mod.exports.operate;
}

test('explicit stock disposal validates fresh inventory, defers a refused swap across days and resumes when sold out', async t => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_inventory_first: false, restaurant_allow_stock_loss: true,
        restaurant_dish_strategy: 'preferred', restaurant_main_dish: 1902003 });
    h.snapshot.slots = [slot(1, 1902002, 8)];
    const reload = installBudget(t, h, 110);
    const live = { slot_id: 1, unlocked: true, remaining: 9, capacity: 10, dish_id: 1902002 };
    installActions(h, live, payload => {
        if (live.remaining) throw Object.assign(new Error('refused'), { name: 'GatewayError', serviceName: 'restaurant', methodName: 'ReplaceDish' });
        return { slot: payload };
    });
    assert.match((await h.preview()).items[0].reason, /返还旧菜 8 份金币/);
    await assert.rejects(h.run(), /变化/);
    live.remaining = 8;
    await assert.rejects(h.restaurant.operateRestaurant('replaceDish', {
        slotId: 1, dishId: 1902003, expectedDishId: live.dish_id, expectedStock: 8, allowStockLoss: true,
    }), /变化/);
    assert.equal(h.writes.length, 0);
    await assert.rejects(h.run(), /refused/);
    assert.equal(h.guard.report().pending.length, 0);
    reload('2026-12-30');
    live.remaining = h.snapshot.slots[0].stock = 5;
    assert.match((await h.preview()).items[0].reason, /拒绝.*售完/);
    assert.equal((await h.run()).changed, false);
    assert.deepEqual(h.writes, [1902003]);
    live.remaining = h.snapshot.slots[0].stock = 0;
    assert.equal((await h.run()).changed, true);
    assert.equal(h.guard.mustSellOut(1, 1902002), false);
    assert.deepEqual(h.writes, [1902003, 1902003]);
});

test('explicit stock loss permits a verified higher-exp swap, never replenishing old stock in the same run', async t => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_inventory_first: false, restaurant_allow_stock_loss: true,
        restaurant_dish_strategy: 'exp', restaurant_restock_threshold: 80 });
    h.snapshot.info.level = 7;
    h.snapshot.recipes.push(recipe(1902004));
    h.snapshot.slots = [{ ...slot(1, 1902002, 640), maxStock: 800 }];
    installBudget(t, h, 10000);
    installActions(h, { slot_id: 1, unlocked: true, remaining: 640, capacity: 800, dish_id: 1902002 },
        payload => ({ slot: payload }));
    assert.equal((await h.run()).changed, true);
    assert.deepEqual(h.writes, [1902004]);
    assert.equal(h.guard.report().spent, 0);
    assert.equal(h.guard.report().pending.length, 0);
});

test('ambiguous stock replacement stays pending even when a different dish becomes preferable', async t => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_inventory_first: false, restaurant_allow_stock_loss: true });
    h.snapshot.slots = [slot(1, 1902001, 7)];
    const reload = installBudget(t, h, 110);
    installActions(h, { slot_id: 1, unlocked: true, remaining: 7, capacity: 10, dish_id: 1902001 },
        () => ({ slot: { slot_id: 1, dish_id: 1902002 } }));
    await assert.rejects(h.run(), { outcomeUnknown: true });
    reload('2026-12-30');
    h.snapshot.recipes[2].mastered = false;
    assert.match((await h.preview()).items[0].reason, /待核对/);
    assert.equal((await h.run()).changed, false);
    assert.deepEqual(h.writes, [1902003]);
});

test('restock uses only known catalog costs; quantity limit, shared budget and threshold are inclusive', async () => {
    const h = kitchen();
    h.snapshot.slots = [slot(1, 1902002, 5), slot(2, 1902003, 5), slot(4, 1900001, 6, 2), slot(5, 999999)];
    Object.assign(h.auto, { restaurant_auto_select_dish: false, restaurant_restock_threshold: 50, restaurant_restock_count: 3 });
    h.guard.availableCoins = async () => 54;
    const preview = await h.preview();
    assert.equal(preview.estimatedCost, 51);
    assert.deepEqual(Array.from(preview.items, item => item.count), [3, 1, 0, 0]);
    await h.run();
    assert.deepEqual(h.writes.map(x => [x.slotId, x.count]), [[1, 3], [2, 1]]);
    assert.deepEqual(h.requests.map(x => x.amount), [33, 18]);
    h.auto.restaurant_restock_threshold = 0;
    assert.equal((await h.preview()).estimatedCost, 0);
});

test('preferred strategy honours mastery, kind, level, disabled slots and explicit fallback only', async () => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_dish_strategy: 'preferred', restaurant_main_dish: 1902003,
        restaurant_side_dish: 0, restaurant_auto_restock: false });
    h.snapshot.recipes[2].mastered = false;
    h.snapshot.recipes.push(recipe(1902004));
    assert.equal((await h.run()).changed, false);
    h.auto.restaurant_fallback_strategy = 'profit';
    await h.run();
    assert.deepEqual(h.writes.map(x => x.dishId), [1902002]);
    h.snapshot.recipes[2].mastered = true;
    h.snapshot.slots[0].active = false;
    assert.equal((await h.run()).changed, false);
    h.snapshot.slots[0].active = true;
    await h.run();
    assert.equal(h.writes.at(-1).dishId, 1902003);
});

test('empty slot can be filled; an absent budget or malformed stock never authorizes a paid action', async () => {
    const h = kitchen();
    h.snapshot.slots = [slot(1, 0), slot(4, 1900001, 2, 2)];
    h.guard.availableCoins = async () => NaN;
    await h.run();
    assert.deepEqual(h.writes.map(x => [x.action, x.expectedDishId, x.dishId]), [['replaceDish', 0, 1902001]]);
    h.snapshot.slots = [slot(1, 1902001, -2), slot(4, 1900001, 20, 2)];
    assert.equal((await h.run()).changed, false);
});

test('disabled actions and denied guards perform no operations', async () => {
    const h = kitchen();
    h.guard.perform = async () => null;
    assert.equal((await h.run()).changed, false);
    h.guard.availableCoins = assert.fail;
    h.auto.restaurant_auto_select_dish = h.auto.restaurant_auto_restock = false;
    assert.equal((await h.run()).changed, false);
    assert.deepEqual(h.writes, []);
});

test('preferred dish already sold elsewhere and unknown prices never trigger an alternative swap', async () => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_dish_strategy: 'preferred', restaurant_fallback_strategy: 'exp',
        restaurant_main_dish: 1902002, restaurant_side_dish: 0, restaurant_auto_restock: false });
    h.snapshot.slots.push(slot(2, 1902002));
    assert.equal((await h.run()).changed, false);
    h.snapshot.slots[2].dishId = 999999;
    assert.equal((await h.run()).changed, false);
    assert.equal(h.requests.length, 0);
});

test('guard denial skips only that slot, never restocks the old dish after a denied swap', async () => {
    const h = kitchen();
    h.auto.restaurant_dish_strategy = 'exp';
    h.snapshot.recipes.pop();
    const perform = h.guard.perform;
    h.guard.perform = (request, run) => request.key.startsWith('replaceDish:') ? null : perform(request, run);
    assert.equal((await h.run()).changed, true);
    assert.deepEqual(h.writes.map(x => [x.action, x.expectedDishId]), [['restock', 1900001]]);
    assert.equal(h.requests[0].amount, 50);
});

test('threshold zero accepts only sold-out dishes, malformed limits cannot enable spending', async () => {
    const h = kitchen();
    Object.assign(h.auto, { restaurant_auto_select_dish: false, restaurant_restock_threshold: 0 });
    h.snapshot.slots = [slot(1, 1902002, 0), slot(2, 1902003, 1)];
    assert.equal((await h.preview()).estimatedCost, 110);
    h.auto.restaurant_restock_count = -1;
    assert.equal((await h.run()).changed, false);
    h.auto.restaurant_restock_count = 0;
    h.auto.restaurant_restock_threshold = 101;
    assert.equal((await h.run()).changed, false);
    assert.equal(h.requests.length, 0);
});
