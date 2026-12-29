// 静态契约引用（供 core/tests/current-change-coverage.test.js 校验）：
//   core/src/services/restaurant-automation.ts
//   core/src/services/restaurant/model.ts
//   core/src/services/restaurant/auto-budget.ts
//
// 覆盖餐厅商城自动购买的四条规则：
//   1. 目标生成按「商城（礼包商店 / 限时商店）× 货币（厨神券 / 钻石）」四象限展开，限时商店默认关闭；
//   2. 不可购买原因沿用上游判定（已达限购 / 暂不可购买 / 余额不足），不改动上游语义；
//   3. 购买被服务端拒绝时读 error.code 判定预期状态，静默跳过而不是记成错误日志；
//   4. 礼包商店与限时商店的当日额度互不占用。
const assert = require('node:assert/strict');
const test = require('node:test');

function loadModel() {
    return require('../dist/services/restaurant/model');
}

function loadAutomation() {
    return require('../dist/services/restaurant-automation');
}

test('外卖自动购买：默认全部关闭，旧版单一开关向后兼容', () => {
    const { takeoutBuyOptions } = loadAutomation();
    assert.deepEqual(takeoutBuyOptions({}), []);
    assert.deepEqual(takeoutBuyOptions({ restaurant_auto_buy_takeout: false }), []);

    // 旧配置只有 restaurant_auto_buy_takeout 时，四个象限全部沿用旧值。
    const legacy = takeoutBuyOptions({ restaurant_auto_buy_takeout: true });
    assert.equal(legacy.length, 4);
    assert.deepEqual(legacy.map((t) => t.slotType), [8, 8, 9, 9]);
    assert.deepEqual(legacy.map((t) => t.currency), [1036, 1004, 1036, 1004]);
});

test('外卖自动购买：限时商店默认关闭，礼包商店与限时商店互相独立', () => {
    const { takeoutBuyOptions } = loadAutomation();

    const giftOnly = takeoutBuyOptions({ restaurant_auto_buy_takeout_voucher: true });
    assert.equal(giftOnly.length, 1);
    assert.equal(giftOnly[0].slotType, 8);
    assert.equal(giftOnly[0].currency, 1036);

    const limitedOnly = takeoutBuyOptions({ restaurant_auto_buy_takeout_limited_diamond: true });
    assert.equal(limitedOnly.length, 1);
    assert.equal(limitedOnly[0].slotType, 9);
    assert.equal(limitedOnly[0].currency, 1004);

    const both = takeoutBuyOptions({
        restaurant_auto_buy_takeout_diamond: true,
        restaurant_auto_buy_takeout_limited_voucher: true,
    });
    assert.deepEqual(both.map((t) => `${t.slotType}:${t.currency}`), ['8:1004', '9:1036']);
});

test('外卖自动购买：目标道具按商城区分，限时商店厨神券只买大麦', () => {
    const { takeoutBuyOptions } = loadAutomation();

    // 礼包商店：厨神券买小份外卖，钻石买小 / 中 / 大份外卖。
    const gift = takeoutBuyOptions({
        restaurant_auto_buy_takeout_voucher: true,
        restaurant_auto_buy_takeout_diamond: true,
    });
    assert.deepEqual(gift[0].itemIds, [80041]);
    assert.deepEqual(gift[1].itemIds, [80041, 80042, 80043]);

    // 限时商店：厨神券只认大麦（6021），不是外卖；钻石买包装外卖。
    const limited = takeoutBuyOptions({
        restaurant_auto_buy_takeout_limited_voucher: true,
        restaurant_auto_buy_takeout_limited_diamond: true,
    });
    assert.deepEqual(limited[0].itemIds, [6021]);
    assert.equal(limited[0].buyToLimit, true, '大麦按每日限购买满，不受份数设置影响');
    assert.deepEqual(limited[1].itemIds, [80041, 80042, 80043]);
});

test('外卖自动购买：份数按各象限独立读取并夹在 1~20', () => {
    const { takeoutBuyOptions } = loadAutomation();
    const targets = takeoutBuyOptions({
        restaurant_auto_buy_takeout_voucher: true,
        restaurant_auto_buy_takeout_voucher_count: 3,
        restaurant_auto_buy_takeout_diamond: true,
        restaurant_auto_buy_takeout_diamond_count: 0,
        restaurant_auto_buy_takeout_limited_voucher: true,
        restaurant_auto_buy_takeout_limited_diamond: true,
        restaurant_auto_buy_takeout_limited_diamond_count: 99,
    });
    assert.equal(targets[0].count, 3);
    assert.equal(targets[1].count, 1, '0 份按 1 份处理');
    assert.equal(targets[2].count, 1, '大麦按限购买满，忽略份数设置');
    assert.equal(targets[3].count, 20, '超出上限按 20 份处理');
});

test('商城不可购买原因细分：限购用尽、服务端未开放、余额不足各说各话', () => {
    const { mapMallProduct } = loadModel();
    const base = {
        goods_id: 4003,
        name: '10份小份外卖',
        price: { id: 1036, count: 84 },
        reward_items: [{ id: 80041, count: 10 }],
    };

    // 有限购（服务端会下发限购字段）但服务端标记为不可售 → 沿用上游的「暂不可购买」判定文案。
    const closed = mapMallProduct({
        ...base,
        is_available: false,
        purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 2 },
    }, 8);
    assert.equal(closed.canBuy, false);
    assert.equal(closed.unavailableReason, '暂不可购买');

    // 不限购商品会省略 field 8（is_available_purchase），解码默认 false 不能当成不可购买。
    const noRestriction = mapMallProduct({ ...base, is_available: false }, 8);
    assert.equal(noRestriction.canBuy, true);
    assert.equal(noRestriction.unavailableReason, '');

    // 每日限购 1/1 且已领完 → 已达限购。
    const claimed = mapMallProduct({
        ...base,
        is_free: true,
        price: {},
        is_available: false,
        purchase_limit: { limit_type: 1, bought_count: 1, limit_count: 1 },
    }, 8);
    assert.equal(claimed.unavailableReason, '已达限购');

    // 付费商品每日限购 1/1 已用尽 → 已达限购。
    const limited = mapMallProduct({
        ...base,
        is_available: true,
        purchase_limit: { limit_type: 1, bought_count: 1, limit_count: 1 },
    }, 8);
    assert.equal(limited.unavailableReason, '已达限购');

    // 可售但余额不足 → 余额不足。
    const broke = mapMallProduct({ ...base, is_available: true }, 8, new Map([[1036, 10]]));
    assert.equal(broke.canBuy, false);
    assert.equal(broke.unavailableReason, '余额不足');

    // 余额未收录时按余额 0 处理（面板的货币余额同源于仓库快照），因此判为余额不足。
    const unknown = mapMallProduct({ ...base, is_available: true }, 8, new Map());
    assert.equal(unknown.canBuy, false);
    assert.equal(unknown.balanceKnown, false);
    assert.equal(unknown.unavailableReason, '余额不足');
});

test('商城可售商品：钻石小份 / 中份 / 大份均保持可买', () => {
    const { mapMallProduct } = loadModel();
    const balances = new Map([[1004, 1000]]);
    for (const [item, count] of [[80041, 10], [80042, 38], [80043, 72]]) {
        const product = mapMallProduct({
            goods_id: 4004,
            name: `外卖 ${item}`,
            price: { id: 1004, count },
            reward_items: [{ id: item, count: 1 }],
            is_available: true,
        }, 8, balances);
        assert.equal(product.canBuy, true, String(item));
        assert.equal(product.price.itemId, 1004, String(item));
        assert.equal(product.price.count, count, String(item));
    }
});

function mock(name, exports) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

/** 复刻 auto-budget 的额度语义：按购买路分列当日份数，cap 覆盖配置份数。 */
function makeFakeGuard(auto) {
    const used = new Map();
    const quotes = [];
    const quotaOf = (currency, quota) => quota || (currency === 1036 ? 'voucher' : 'diamond');
    return {
        quotes,
        takeoutLeft(currency, quota, cap) {
            const key = quotaOf(currency, quota);
            const configured = Number(auto['restaurant_auto_buy_takeout_' + key + '_count']);
            const limit = cap !== undefined && cap !== null
                ? cap
                : (Number.isSafeInteger(configured) ? configured : 20);
            return Math.max(0, limit - (used.get(key) || 0));
        },
        async perform(q, run) {
            quotes.push(q);
            const key = quotaOf(q.currency, q.quota);
            used.set(key, (used.get(key) || 0) + 1);
            return run();
        },
    };
}

/** 用可控的商城回包与购买结果驱动 autoBuyTakeout，返回日志、请求与操作结果。 */
async function runAutoBuyTakeout({ goods, goodsBySlot, buyError, automation, snapshot }) {
    const logs = [];
    const calls = [];
    mock('../dist/utils/utils', {
        log: (tag, message, extra) => logs.push({ tag, message, ...extra }),
        getServerTimeSec: () => 0,
        getSystemDateKey: () => '2026-12-29',
    });
    mock('../dist/services/restaurant/transport', {
        // 真实服务端按 slot_type 返回对应商城的商品，这里保持一致。
        rpc: async (method, payload) => ({
            goods_list: (goodsBySlot && goodsBySlot[Number(payload?.slot_type)]) || goods || [],
        }),
        inScene: async (fn) => fn(),
    });
    mock('../dist/services/restaurant', {
        operateRestaurant: async (action, payload) => {
            calls.push({ action, payload });
            if (buyError) throw buyError;
            return { completed: 1 };
        },
    });
    // 清掉可能已缓存的 automation 模块，保证 mock 生效。
    delete require.cache[require.resolve('../dist/services/restaurant-automation')];
    const { autoBuyTakeout } = require('../dist/services/restaurant-automation');
    const auto = automation || { restaurant_auto_buy_takeout_voucher: true };
    // 仓库快照里没有该货币时上游会判「余额不足」，这里默认给足余额，个别用例可自行覆盖。
    const items = snapshot?.bag?.allItems || [
        { itemId: 1036, count: 100000 },
        { itemId: 1004, count: 100000 },
    ];
    const outcome = await autoBuyTakeout(auto, makeFakeGuard(auto), { bag: { allItems: items } });
    return { logs, calls, outcome };
}

const TAKEOUT_GOODS = {
    goods_id: 4003,
    name: '10份小份外卖',
    price: { id: 1036, count: 84 },
    reward_items: [{ id: 80041, count: 10 }],
};

test('自动购买外卖：多份装商品会显式声明 matchAnyAmount，价格仍实时复核', async () => {
    const { calls } = await runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
    });
    assert.equal(calls.length, 1);
    const expected = calls[0].payload.expectedPrice;
    assert.equal(expected.matchAnyAmount, true);
    assert.equal(expected.item, 80041);
    assert.equal(expected.count, 84);
});

test('上游默认路径不被放宽：不声明 matchAnyAmount 时多份装仍判价格变化', async () => {
    const actionsPath = require.resolve('../dist/services/restaurant/actions');
    mock('../dist/services/restaurant/transport', {
        rpc: async (method) => {
            if (method === 'mallList') return { goods_list: [{ ...TAKEOUT_GOODS, is_available: true }] };
            if (method === 'mallBuy') return { success: true, reward_items: TAKEOUT_GOODS.reward_items };
            throw new Error('unexpected rpc ' + method);
        },
        inScene: async (fn) => fn(),
        error: (code, message) => Object.assign(new Error(message), { code }),
    });
    delete require.cache[actionsPath];
    const { operate } = require('../dist/services/restaurant/actions');
    const base = { goodsId: 4003, slotType: 8, count: 1, expectedPrice: { id: 1036, count: 84, item: 80041 } };

    // 上游严格判定：奖励份数不为 1 时依旧拦下。
    await assert.rejects(() => operate('buyMallGoods', base), (e) => e?.code === 'RESTAURANT_PRICE_CHANGED');
    // 自动购买显式声明后才放宽。
    const ok = await operate('buyMallGoods', { ...base, expectedPrice: { ...base.expectedPrice, matchAnyAmount: true } });
    assert.equal(ok.status, 'confirmed');
    assert.equal(ok.completed, 1);
});

test('自动购买外卖：服务端标记不可售的商品不会发起购买请求', async () => {
    const { logs, calls, outcome } = await runAutoBuyTakeout({
        // 有限购信息时服务端才会下发可售标记，缺省的不可售标记需要配合限购字段才可信。
        goods: [{
            ...TAKEOUT_GOODS,
            is_available: false,
            purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 2 },
        }],
    });
    assert.equal(calls.length, 0, '不可购买的商品不应再请求服务端');
    assert.equal(logs.filter((l) => l.result === 'error').length, 0);
    assert.equal(outcome.changed, false);
    assert.match(outcome.detail, /暂不可购买/);
});

test('自动购买外卖：余额不足的商品直接跳过，不发起购买请求', async () => {
    const { logs, calls, outcome } = await runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
        snapshot: { bag: { allItems: [{ itemId: 1036, count: 10 }] } },
    });
    assert.equal(calls.length, 0);
    assert.equal(logs.filter((l) => l.result === 'error').length, 0);
    assert.match(outcome.detail, /余额不足/);
});

test('自动购买外卖：购买时被服务端判定不可购买时静默跳过，不记错误日志', async () => {
    const { logs, calls, outcome } = await runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
        buyError: Object.assign(new Error('服务端暂不可购买'), { code: 'RESTAURANT_MALL_UNAVAILABLE' }),
    });
    assert.equal(calls.length, 1);
    assert.equal(logs.filter((l) => l.result === 'error').length, 0, '不可购买属于预期状态，不应记 error');
    assert.equal(outcome.changed, false);
    assert.match(outcome.detail, /服务端暂不可购买/);
});

test('自动购买外卖：已达限购同样静默跳过', async () => {
    const { logs, outcome } = await runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
        buyError: Object.assign(new Error('该商品剩余可购 0 份'), { code: 'RESTAURANT_MALL_LIMIT' }),
    });
    assert.equal(logs.filter((l) => l.result === 'error').length, 0);
    assert.equal(outcome.changed, false);
});

test('自动购买外卖：真正的异常继续上抛，由巡查流程记为失败', async () => {
    await assert.rejects(runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
        buyError: Object.assign(new Error('网关超时'), { code: 'GATEWAY_TIMEOUT' }),
    }), /网关超时/);
});

test('自动购买外卖：钻石路会同时覆盖小份 / 中份 / 大份', async () => {
    const goods = [
        { goods_id: 4004, name: '小份外卖', price: { id: 1004, count: 10 }, reward_items: [{ id: 80041, count: 1 }], is_available: true },
        { goods_id: 4005, name: '中份外卖', price: { id: 1004, count: 38 }, reward_items: [{ id: 80042, count: 1 }], is_available: true },
        { goods_id: 4006, name: '大份外卖', price: { id: 1004, count: 72 }, reward_items: [{ id: 80043, count: 1 }], is_available: true },
        { goods_id: 4007, name: '时钟(1小时)', price: { id: 1004, count: 12 }, reward_items: [{ id: 1035, count: 3600 }], is_available: true },
    ];
    const { calls, outcome } = await runAutoBuyTakeout({
        goods,
        automation: { restaurant_auto_buy_takeout_diamond: true },
    });
    const ids = calls.map((c) => c.payload.goodsId);
    assert.deepEqual(ids, [4004, 4005, 4006], '时钟不是外卖，不应被购买');
    assert.equal(outcome.changed, true);
});

test('自动购买外卖：多份装商品按奖励道具命中，不再要求份数为 1', async () => {
    // 真实回包：礼包商店的厨神券商品是「10 份小份外卖」，reward count = 10。
    const { calls, outcome } = await runAutoBuyTakeout({
        goods: [{ ...TAKEOUT_GOODS, is_available: true }],
        automation: { restaurant_auto_buy_takeout_voucher: true },
    });
    assert.deepEqual(calls.map((c) => c.payload.goodsId), [4003]);
    assert.equal(calls[0].payload.expectedPrice.item, 80041);
    assert.equal(outcome.changed, true);
});

test('自动购买外卖：限时商店默认不参与，开启后才购买包装商品', async () => {
    const limitedGoods = [
        { goods_id: 30001, name: '20份小份外卖', price: { id: 1004, count: 160 }, reward_items: [{ id: 80041, count: 20 }], is_available: true },
    ];
    const off = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: { restaurant_auto_buy_takeout_diamond: true },
    });
    assert.equal(off.calls.length, 0, '只开礼包商店时不应购买限时商店商品');

    const on = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: { restaurant_auto_buy_takeout_limited_diamond: true },
    });
    assert.deepEqual(on.calls.map((c) => c.payload.goodsId), [30001]);
    assert.equal(on.calls[0].payload.slotType, 9);
});

test('自动购买外卖：限时商店的厨神券只买大麦，不会买厨神券外卖', async () => {
    const limitedGoods = [
        { goods_id: 30004, name: '大麦', price: { id: 1036, count: 10 }, reward_items: [{ id: 6021, count: 1 }], is_available: true },
        { goods_id: 30001, name: '20份小份外卖', price: { id: 1004, count: 160 }, reward_items: [{ id: 80041, count: 20 }], is_available: true },
        { goods_id: 30005, name: '满堂红', price: { id: 1004, count: 7 }, reward_items: [{ id: 6022, count: 1 }], is_available: true },
    ];
    const { calls } = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: { restaurant_auto_buy_takeout_limited_voucher: true },
    });
    assert.deepEqual(calls.map((c) => c.payload.goodsId), [30004], '厨神券路只应买大麦');
});

test('自动购买外卖：限时商店的钻石路只买外卖包装商品，不买大麦与装扮', async () => {
    const limitedGoods = [
        { goods_id: 30004, name: '大麦', price: { id: 1036, count: 10 }, reward_items: [{ id: 6021, count: 1 }], is_available: true },
        { goods_id: 30001, name: '20份小份外卖', price: { id: 1004, count: 160 }, reward_items: [{ id: 80041, count: 20 }], is_available: true },
        { goods_id: 30002, name: '40份小份外卖', price: { id: 1004, count: 304 }, reward_items: [{ id: 80041, count: 40 }], is_available: true },
        { goods_id: 30003, name: '吐司小馆礼包', price: { id: 1004, count: 480 }, reward_items: [{ id: 101672, count: 1 }], is_available: true },
        { goods_id: 30005, name: '满堂红', price: { id: 1004, count: 7 }, reward_items: [{ id: 6022, count: 1 }], is_available: true },
    ];
    const { calls } = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: { restaurant_auto_buy_takeout_limited_diamond: true },
    });
    assert.deepEqual(calls.map((c) => c.payload.goodsId), [30001, 30002]);
});

test('自动购买外卖：大麦按每日限购买满 2 个，不受份数设置影响', async () => {
    // 真实回包：大麦每日限购 2 个，已买 0 个，售价 10 厨神券。
    const limitedGoods = [{
        goods_id: 30004,
        name: '大麦',
        price: { id: 1036, count: 10 },
        reward_items: [{ id: 6021, count: 1 }],
        is_available: true,
        purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 2 },
    }];
    const { calls } = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: {
            restaurant_auto_buy_takeout_limited_voucher: true,
            // 份数设置即使存在也必须被忽略（买满限购）。
            restaurant_auto_buy_takeout_limited_voucher_count: 1,
        },
    });
    assert.equal(calls.length, 2, '大麦每日限购 2 个，应买满 2 个');
    assert.deepEqual(calls.map((c) => c.payload.goodsId), [30004, 30004]);
});

test('自动购买外卖：大麦已买满时不再重复购买', async () => {
    const limitedGoods = [{
        goods_id: 30004,
        name: '大麦',
        price: { id: 1036, count: 10 },
        reward_items: [{ id: 6021, count: 1 }],
        is_available: true,
        purchase_limit: { limit_type: 1, bought_count: 2, limit_count: 2 },
    }];
    const { calls, outcome } = await runAutoBuyTakeout({
        goodsBySlot: { 8: [], 9: limitedGoods },
        automation: { restaurant_auto_buy_takeout_limited_voucher: true },
    });
    assert.equal(calls.length, 0, '已达限购时不应再买');
    assert.equal(outcome.changed, false);
});

test('自动购买外卖：礼包商店与限时商店的当日额度互不占用', async () => {
    const goods = [
        { goods_id: 4004, name: '小份外卖', price: { id: 1004, count: 10 }, reward_items: [{ id: 80041, count: 1 }], is_available: true },
    ];
    const limitedGoods = [
        { goods_id: 30001, name: '20份小份外卖', price: { id: 1004, count: 160 }, reward_items: [{ id: 80041, count: 20 }], is_available: true },
    ];
    const { calls } = await runAutoBuyTakeout({
        goodsBySlot: { 8: goods, 9: limitedGoods },
        automation: {
            restaurant_auto_buy_takeout_diamond: true,
            restaurant_auto_buy_takeout_diamond_count: 1,
            restaurant_auto_buy_takeout_limited_diamond: true,
            restaurant_auto_buy_takeout_limited_diamond_count: 1,
        },
    });
    assert.deepEqual(calls.map((c) => c.payload.goodsId), [4004, 30001],
        '两条路各买 1 份，互不占用额度');
});

test('自动摆放餐厅装饰：只摆大麦 / 满堂红 / 彩蝶迎宾，不碰外卖道具', async () => {
    const logs = [];
    const calls = [];
    mock('../dist/utils/utils', {
        log: (tag, message, extra) => logs.push({ tag, message, ...extra }),
        getServerTimeSec: () => 0,
    });
    mock('../dist/services/restaurant', {
        operateRestaurant: async (action, payload) => {
            calls.push({ action, payload });
            return { completed: 1, notice: '已在餐厅摆放大麦 ×1' };
        },
    });
    delete require.cache[require.resolve('../dist/services/restaurant-automation')];
    const { autoUseDecorItems } = require('../dist/services/restaurant-automation');
    const outcome = await autoUseDecorItems({
        bag: {
            allItems: [
                { itemId: 6021, name: '大麦', count: 1, realCount: 1, canUse: true },
                { itemId: 6022, name: '满堂红', count: 1, realCount: 1, canUse: true },
                { itemId: 6023, name: '彩蝶迎宾', count: 1, realCount: 1, canUse: true },
                { itemId: 80041, name: '小份外卖', count: 1, realCount: 1, canUse: true },
                { itemId: 1011, name: '普通化肥容器', count: 10, realCount: 10, canUse: true },
            ],
        },
    });
    const ids = calls.map((c) => c.payload.itemId);
    assert.deepEqual(ids, [6021, 6022, 6023], '只应摆放餐厅装饰道具');
    assert.equal(outcome.changed, true);
});

test('自动摆放餐厅装饰：仓库没有装饰道具时静默跳过', async () => {
    delete require.cache[require.resolve('../dist/services/restaurant-automation')];
    const { autoUseDecorItems } = require('../dist/services/restaurant-automation');
    const outcome = await autoUseDecorItems({
        bag: { allItems: [{ itemId: 80041, name: '小份外卖', count: 1, realCount: 1, canUse: true }] },
    });
    assert.equal(outcome.changed, false);
    assert.match(outcome.detail, /没有可使用/);
});
