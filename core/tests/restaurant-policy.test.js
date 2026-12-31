const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { makeGuard } = require('../dist/services/restaurant/auto-budget');
const { getAmbientSendContext } = require('../dist/services/ranch/context');
const { normalizeOption } = require('../dist/config/restaurant-policy');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-budget-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const config = { restaurant_coin_reserve: 5, restaurant_daily_coin_limit: 12 };
    const items = [{ itemId: 1034, count: 20 }, { itemId: 1004, count: 80 }, { itemId: 1036, count: 40 }];
    const init = (day = '2026-12-29') => makeGuard(config, { bag: { bagType: 3, allItems: items } },
        { file: path.join(dir, 'account.json'), day });
    const quote = { key: 'stock:1', label: '补货', amount: 10, currency: 1034 };
    const ok = async () => ({ completed: 1, costs: [{ itemId: 1034, amount: 10 }] });
    return { config, items, init, quote, ok };
}

test('food coin floor, locked stacks and daily cap are enforced across restarts', async t => {
    const { init, quote, ok, items } = fixture(t);
    const guard = init();
    assert.equal(await guard.availableCoins(), 12);
    assert.ok(await guard.perform(quote, ok));
    assert.equal(await init().availableCoins(), 2);
    assert.equal(await init().perform(quote, ok), null);
    items[0].locked = true;
    assert.equal(await init('2026-12-30').availableCoins(), 0);
    items[0].locked = false;
    assert.equal(await init('2026-12-30').availableCoins(), 12);
});

test('an uncertain write holds only its target; acknowledgement does not refund or execute', async t => {
    const { init, quote, ok } = fixture(t);
    const guard = init();
    await assert.rejects(guard.perform(quote, async () => {
        getAmbientSendContext().onSent('restaurant', 'restock');
        throw Error('timeout');
    }), /timeout/);
    const next = init();
    const pending = next.report().pending;
    assert.equal(pending.length, 1);
    assert.equal(await next.perform({ ...quote, amount: 0 }, ok), null);
    assert.throws(() => next.acknowledge(quote.key));
    next.acknowledge(pending[0].id);
    assert.throws(() => next.acknowledge(pending[0].id));
    assert.equal(init().report().spent, 10);
});

test('rejected and unsent requests do not consume the quota; an excessive charge stops further spending', async t => {
    const { init, quote } = fixture(t);
    const g = init();
    await assert.rejects(g.perform(quote, async () => { throw Error('not sent'); }));
    await assert.rejects(g.perform(quote, async () => {
        getAmbientSendContext().onSent('restaurant', 'buy');
        throw Object.assign(Error('refused'), { name: 'GatewayError', serviceName: 'restaurant', methodName: 'buy' });
    }));
    assert.equal(g.report().spent, 0);
    await assert.rejects(g.perform(quote, async () => ({ completed: 1, costs: [{ itemId: 1034, amount: 15 }] })), /费用/);
    assert.equal(g.report().spent, 15);
    assert.equal(g.report().pending.length, 1);
    assert.equal(await g.availableCoins(), 0);
});

test('medium and large takeout share one daily diamond allowance', async t => {
    const { init, config } = fixture(t);
    config.restaurant_auto_buy_takeout_diamond_count = 1;
    const quote = { key: 'takeout:medium', label: '中份', amount: 8, currency: 1004 };
    const buy = async () => ({ completed: 1, costs: [{ itemId: 1004, amount: 8 }] });
    // 钻石每日额度默认 0，表示禁止自动钻石消费。
    assert.equal(await init().perform(quote, buy), null);
    config.restaurant_auto_buy_takeout_diamond = true;
    config.restaurant_diamond_daily = 16;
    assert.ok(await init().perform(quote, buy));
    assert.equal(await init().perform({ ...quote, key: 'takeout:large' }, buy), null);
    assert.equal(init().report().diamonds, 1);
    assert.ok(await init('2026-12-30').perform(quote, buy));
});

test('option normalization preserves typed values and never turns a false string into permission', () => {
    assert.equal(normalizeOption('restaurant_interval_minutes', 7, 30), 7);
    assert.equal(normalizeOption('restaurant_interval_minutes', 0, 30), 30);
    assert.equal(normalizeOption('restaurant_auto_buy_takeout_diamond', 'false', false), false);
    assert.equal(normalizeOption('restaurant_quiet_start', '72:12', '23:00'), '23:00');
    assert.deepEqual(normalizeOption('restaurant_friend_gids', ['44', '44', '21'], []), ['44', '21']);
    assert.deepEqual(normalizeOption('restaurant_hire_roles', [3, 0, 2, 2], []), [3, 2]);
});

test('real protobuf dish keys, absent states and large dispatch IDs remain unambiguous', () => {
    const root = new (require('protobufjs').Root)().loadSync(path.join(__dirname, '../src/proto/restaurantpb.proto'), { keepCase: true });
    const model = require('../dist/services/restaurant/model');
    const roundTrip = (name, data) => {
        const T = root.lookupType('gamepb.restaurantpb.' + name);
        return T.decode(T.encode(T.fromObject(data)).finish());
    };
    const data = roundTrip('RecipeProgressOverview', { recipes: {
        1901003: { recipe_state: 0 }, 1901004: { dish_id: 1901004 }, 1901005: { dish_id: 1901006, recipe_state: 0 },
    } });
    assert.deepEqual(model.mapRecipeOverview(data).recipes.filter(x => x.notMastered).map(x => x.recipeId), [1901003]);
    const id = '9007199254740999';
    const record = roundTrip('StudyDispatchView', { dispatch_id: id, state: 2, host_gid: 88 });
    assert.equal(model.mapStudyDispatch(record).dispatchId, id);
});

test('restaurant settings save typed partial fields per account without touching farm options', () => {
    const { applyConfigSnapshot, getAutomation } = require('../dist/models/store/account-config');
    const id = 'mock-restaurant-policy';
    const defaultConfig = getAutomation(id);
    assert.equal(defaultConfig.restaurant_interval_minutes, 30);
    assert.equal(defaultConfig.restaurant_auto_enabled, false);
    assert.equal(defaultConfig.restaurant_allow_stock_loss, false);
    assert.equal(defaultConfig.restaurant_auto_buy_takeout_diamond, false);
    const update = automation => applyConfigSnapshot({ automation }, { accountId: id, persist: false });
    update({ restaurant_interval_minutes: 5, restaurant_restock_threshold: 0, restaurant_quiet_start: '23:05',
        restaurant_friend_gids: ['12', '38'], restaurant_hire_roles: [2], restaurant_dish_strategy: 'profit' });
    update({ restaurant_auto_restock: true, restaurant_inventory_first: false });
    assert.equal(getAutomation(id).restaurant_allow_stock_loss, false);
    update({ restaurant_allow_stock_loss: 'true' });
    assert.equal(getAutomation(id).restaurant_allow_stock_loss, false);
    update({ restaurant_allow_stock_loss: true });
    const stored = getAutomation(id);
    assert.equal(stored.restaurant_allow_stock_loss, true);
    assert.equal(getAutomation('other-restaurant').restaurant_allow_stock_loss, false);
    assert.equal(stored.restaurant_auto_restock, true);
    assert.equal(stored.restaurant_interval_minutes, 5);
    assert.equal(stored.restaurant_restock_threshold, 0);
    assert.equal(stored.restaurant_dish_strategy, 'profit');
    assert.equal(stored.restaurant_quiet_start, '23:05');
    assert.equal(stored.farm, defaultConfig.farm);
    assert.deepEqual(stored.restaurant_hire_roles, [2]);
    assert.deepEqual(stored.restaurant_friend_gids, ['12', '38']);
    assert.deepEqual(getAutomation('other-restaurant').restaurant_friend_gids, []);
});
