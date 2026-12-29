const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const vm = require('node:vm');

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
    return { snapshot, auto, guard, requests, writes, lowest: mod.exports.lowestPriceSlot,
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

test('waiting for sellout skips only that slot; disabling the wait never discards inventory', async () => {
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
    assert.deepEqual(h.writes.map(x => x.action), ['restock', 'restock']);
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
