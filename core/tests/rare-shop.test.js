const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const protobuf = require('protobufjs');

const network = require('../dist/utils/network');
const captured = [];
let forcedInfoReply = null;
let infoReplyQueue = [];
let adMock = null;
const originalSend = network.sendMsgAsync;
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body: Buffer.from(body) });
    if (method === 'RefreshShopInfo') {
        if (infoReplyQueue.length) return { body: Buffer.from(infoReplyQueue.shift(), 'hex') };
        if (forcedInfoReply) return { body: Buffer.from(forcedInfoReply, 'hex') };
        return { body: Buffer.alloc(0) };
    }
    if (method === 'RequestAd' && adMock?.requestAd) return adMock.requestAd(body);
    if (method === 'ReportAd' && adMock?.reportAd) return adMock.reportAd(body);
    return { body: Buffer.alloc(0) };
};

const { loadProto, types } = require('../dist/utils/proto');
const rareShop = require('../dist/services/rare-shop');
const rareAuto = require('../dist/services/rare-shop-auto');

// 2026-12-04 抓包的 RefreshShopInfoReply 请求体（解密后），用于验证协议字段编号。
const REFRESH_INFO_REPLY_HEX = '08011211080110d09e01180420e90728c0b8023804'
    + '1210080210909d01180a20e90728d461380a'
    + '1213080310b0a001180920e90728904e3809420135'
    + '1214080410cbe201180120ec07280c38014203372e35'
    + '1a04080118011a0b08021801220508ec07101e'
    + '220620808dd6d806280130924e';

// 2026-12-04 22:34 抓包：紫薇 3 颗 40000/颗、勿忘我 7 颗 20000/颗、帝王血 7 颗 20000/颗、蔷薇 7 颗 12500/颗。
const REFRESH_INFO_REPLY_HEX_2234 = '08021211080110e9a601180320e90728c0b8023803'
    + '1211080210a19d01180720e90728a09c013807'
    + '1211080310a89e01180720e90728a09c013807'
    + '1210080410999d01180720e90728d4613807'
    + '1a060801100118011a0b08021801220508ec07101e'
    + '220620808dd6d80630924e';

async function loadProtoRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/iaapb.proto'),
    ], { keepCase: true });
    return root;
}

test('稀有商店协议与抓包字节一致', async () => {
    const root = await loadProtoRoot();
    const infoReq = root.lookupType('gamepb.shoppb.RefreshShopInfoRequest');
    assert.equal(Buffer.from(infoReq.encode(infoReq.create({ shop_id: 8 })).finish()).toString('hex'), '0808');
    const buyReq = root.lookupType('gamepb.shoppb.RefreshShopBuyRequest');
    assert.equal(Buffer.from(buyReq.encode(buyReq.create({ shop_id: 8, source: 1, index: 1, count: 4 })).finish()).toString('hex'), '0808100118012004');

    const infoReply = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    const decoded = infoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX, 'hex'));
    assert.equal(decoded.goods_list.length, 4);
    assert.equal(Number(decoded.goods_list[0].item_id), 20304);
    assert.equal(Number(decoded.goods_list[0].price), 40000);
    assert.equal(Number(decoded.goods_list[3].price_id), 1004);
    assert.equal(decoded.goods_list[3].discount, '7.5');
    assert.equal(Number(decoded.ad_unit_id), 10002);
    assert.equal(Number(decoded.rotation.next_refresh_time), 1796572800);
    // item_count=剩余可买颗数，bought_count=限购总颗数；每次购买固定 1 颗。
    const shop = rareShop.decodeShop(decoded);
    assert.equal(shop.goods[0].remaining, 4);
    assert.equal(shop.goods[0].totalLimit, 4);
    assert.equal(shop.goods[3].remaining, 1);
});

test('22:34 抓包：剩余颗数、单价与整格总价对齐游戏内显示', async () => {
    const root = await loadProtoRoot();
    const infoReply = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    const shop = rareShop.decodeShop(infoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX_2234, 'hex')));
    assert.deepEqual(shop.goods.map((item) => [item.index, item.itemId, item.remaining, item.totalLimit, item.price]), [
        [1, 21353, 3, 3, 40000],
        [2, 20129, 7, 7, 20000],
        [3, 20264, 7, 7, 20000],
        [4, 20121, 7, 7, 12500],
    ]);
    // 游戏卡面：紫薇 12万 = 40000×3，勿忘我 14万 = 20000×7，蔷薇 8.7万 = 12500×7。
    assert.deepEqual(shop.goods.map((item) => item.price * item.remaining), [120000, 140000, 140000, 87500]);
    // 购买请求 count 就是颗数：3 颗 → 3×40000=120000（与抓包 cost_item 一致）。
    assert.equal(shop.goods[0].price * 3, 120000);
});

test('12-18 抓包：广告刷新后的货架 status=2，购买请求 source 必须跟随货架状态', async () => {
    const root = await loadProtoRoot();
    const infoReply = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    // 2026-12-18 微信抓包：看广告推送 RefreshShopRefreshedNotify(source=2) 后
    // RefreshShopInfoReply.status=2，官方购买请求 RefreshShopBuy(source=2)。
    const adRefreshedHex = '0802' + REFRESH_INFO_REPLY_HEX.slice(4);
    const shop = rareShop.decodeShop(infoReply.decode(Buffer.from(adRefreshedHex, 'hex')));
    assert.equal(shop.status, 2);
    assert.equal(rareShop.resolveBuySource(shop), 2);
    assert.equal(rareShop.resolveBuySource(rareShop.decodeShop(infoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX, 'hex')))), 1);

    await loadProto();
    captured.length = 0;
    forcedInfoReply = adRefreshedHex;
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1), /购买结果与货架不符|已售罄/);
        const buy = captured.find(item => item.method === 'RefreshShopBuy');
        assert.ok(buy, '应发出购买请求');
        const request = root.lookupType('gamepb.shoppb.RefreshShopBuyRequest').decode(buy.body);
        assert.equal(Number(request.source), 2, '广告刷新货架必须带 source=2');
        assert.equal(Number(request.index), 1);
        assert.equal(Number(request.count), 1);
    } finally {
        forcedInfoReply = null;
    }
});

test('稀有购买数量不得超过剩余颗数', async () => {
    await loadProto();
    captured.length = 0;
    forcedInfoReply = REFRESH_INFO_REPLY_HEX;
    try {
        await assert.rejects(() => rareShop.buySlot(1, 5), /仅剩 4 颗/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '数量校验失败时不应下单');
    } finally {
        forcedInfoReply = null;
    }
});

test('已售罄的货架不再下单', async () => {
    await loadProto();
    captured.length = 0;
    forcedInfoReply = REFRESH_INFO_REPLY_HEX_2234.replace('10e9a601180320e90728c0b8023803', '10e9a601180020e90728c0b8023803');
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1), /已售罄/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '售罄时不应下单');
    } finally {
        forcedInfoReply = null;
    }
});

test('看广告刷新：RequestAd(scene=1) → ReportAd(token, 0) → 轮询到 status 变化并补满', async () => {
    const root = await loadProtoRoot();
    const requestAdReply = root.lookupType('gamepb.iaapb.RequestAdReply');
    const reportAdReply = root.lookupType('gamepb.iaapb.ReportAdReply');
    const adRefreshedHex = '0802' + REFRESH_INFO_REPLY_HEX.slice(4);
    await loadProto();
    captured.length = 0;
    infoReplyQueue = [REFRESH_INFO_REPLY_HEX, REFRESH_INFO_REPLY_HEX, adRefreshedHex];
    adMock = {
        requestAd: async () => ({ body: Buffer.from(requestAdReply.encode(requestAdReply.create({
            token: 'ad-token-1',
            extra: 'tk-ticket',
            ad_unit: 'ad-unit-json',
        })).finish()) }),
        reportAd: async () => ({ body: Buffer.from(reportAdReply.encode(reportAdReply.create({ success: true })).finish()) }),
    };
    try {
        const after = await rareShop.refreshWithAd({ timeoutMs: 500, pollIntervalMs: 10 });
        assert.equal(after.status, 2, '应轮询到刷新后的 status=2');
        const requestAdCall = captured.find(item => item.method === 'RequestAd');
        const reportAdCall = captured.find(item => item.method === 'ReportAd');
        assert.ok(requestAdCall && reportAdCall, '应依次发送 RequestAd 与 ReportAd');
        const req = root.lookupType('gamepb.iaapb.RequestAdRequest').decode(requestAdCall.body);
        const rep = root.lookupType('gamepb.iaapb.ReportAdRequest').decode(reportAdCall.body);
        assert.equal(Number(req.ad_unit_id), 10002);
        assert.equal(Number(req.scene), 1, '刷新场景必须为 scene=1');
        assert.equal(rep.token, 'ad-token-1');
        assert.equal(Number(rep.result || 0), 0);
        const sequence = captured.map(item => item.method).filter(m => ['RefreshShopInfo', 'RequestAd', 'ReportAd'].includes(m));
        assert.deepEqual(sequence.slice(0, 4), ['RefreshShopInfo', 'RequestAd', 'ReportAd', 'RefreshShopInfo']);
    } finally {
        adMock = null;
        infoReplyQueue = [];
    }
});

test('看广告刷新：1004019 映射为本周期次数已用完', async () => {
    await loadProto();
    captured.length = 0;
    infoReplyQueue = [REFRESH_INFO_REPLY_HEX];
    adMock = {
        requestAd: async () => { throw Object.assign(new Error('period used'), { code: 1004019 }); },
        reportAd: async () => assert.fail('次数已用完不应继续 ReportAd'),
    };
    try {
        await assert.rejects(() => rareShop.refreshWithAd({ timeoutMs: 50, pollIntervalMs: 10 }), (error) => {
            assert.equal(error.code, 'RARE_SHOP_AD_PERIOD_USED');
            assert.match(error.message, /本周期看广告刷新次数已用完/);
            return true;
        });
        assert.ok(captured.some(item => item.method === 'RequestAd'));
        assert.ok(!captured.some(item => item.method === 'ReportAd'));
    } finally {
        adMock = null;
        infoReplyQueue = [];
    }
});

test('本周期次数已用完不再重试，自动购买照常执行', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-ad-period-used-${process.pid}-${Date.now()}.json`);
    const dateKey = getSystemDateKey();
    fs.rmSync(filePath, { force: true });
    const nextRefreshTime = 1797604800;
    const shop = {
        nextRefreshTime,
        goods: [
            { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true },
        ],
    };
    const refreshError = Object.assign(new Error('period used'), { code: 'RARE_SHOP_AD_PERIOD_USED' });
    let refreshCalls = 0;
    const buyCalls = [];
    const common = {
        automation: { rare_shop_auto_refresh: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: false },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        refresh: async () => {
            refreshCalls++;
            throw refreshError;
        },
        buy: async (index, count) => {
            buyCalls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    };

    const first = await rareAuto.checkRareShopTick(common);
    assert.equal(first.refreshed, false);
    assert.deepEqual(buyCalls, [[1, 2]], '刷新次数用完不影响自动购买');

    const second = await rareAuto.checkRareShopTick(common);
    assert.equal(second.refreshed, false);
    assert.equal(refreshCalls, 1, '本周期只尝试一次');
    assert.deepEqual(buyCalls, [[1, 2]], '已购买的货架不重复买');

    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(saved.test.refreshed, true, '已用完状态应落盘，防止 30 分钟轮询反复重试');
    assert.equal(saved.test.cycleKey, `next:${nextRefreshTime}`);

    // 同一自然日但服务端轮次 nextRefreshTime 变化后，应允许新一期再刷新。
    const nextCycleShop = { ...shop, nextRefreshTime: nextRefreshTime + 3 * 24 * 3600 };
    const third = await rareAuto.checkRareShopTick({
        ...common,
        getShop: async () => nextCycleShop,
        refresh: async () => ({ ...nextCycleShop, status: 2 }),
    });
    assert.equal(third.refreshed, true, '新轮次应重新允许刷新');
    fs.rmSync(filePath, { force: true });
});

test('每日一次：同日已刷新不再刷新，买过的货架不重复买', () => {
    const auto = {
        rare_shop_auto_refresh: true,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
    };
    const shop = {
        goods: [
            { index: 1, reward: { id: 20304, count: 4 }, price: { id: 1001, count: 40000 }, available: true, affordable: true },
            { index: 2, reward: { id: 29003, count: 1 }, price: { id: 1004, count: 12 }, available: true, affordable: true },
        ],
    };
    const dateKey = '2026-12-04';
    const first = rareAuto.decideRareShopTick(shop, auto, rareAuto.emptyState(), dateKey);
    assert.equal(first.shouldRefresh, true);
    assert.deepEqual(first.buyCandidates.map(item => item.index), [1], '默认不花钻石');

    const state = rareAuto.normalizeState({
        date: dateKey,
        refreshed: true,
        bought: [rareAuto.slotKey(shop.goods[0])],
    }, dateKey);
    const second = rareAuto.decideRareShopTick(shop, auto, state, dateKey);
    assert.equal(second.shouldRefresh, false, '同日只允许刷新一次');
    assert.equal(second.buyCandidates.length, 0, '已购买的货架不再重复买');

    const disabled = rareAuto.decideRareShopTick(shop, { ...auto, rare_shop_auto_refresh: false }, rareAuto.emptyState(), dateKey);
    assert.equal(disabled.skipped, 'disabled');
    assert.equal(disabled.shouldRefresh, false);
});

test('每日自动化：按剩余颗数买整格，余额不足时按余额压数量', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-auto-${process.pid}-${Date.now()}.json`);
    const dateKey = getSystemDateKey();
    fs.writeFileSync(filePath, JSON.stringify({
        test: { date: dateKey, refreshed: true, refreshedAt: Date.now(), bought: [] },
    }));

    const shop = {
        goods: [
            { index: 1, remaining: 3, totalLimit: 3, reward: { id: 21353, name: '紫薇种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 1000000 }, available: true, affordable: true },
            { index: 2, remaining: 7, totalLimit: 7, reward: { id: 20129, name: '勿忘我种子', count: 1 }, price: { id: 1001, name: '金币', count: 20000, balance: 60000 }, available: true, affordable: true },
        ],
    };
    const calls = [];
    const result = await rareAuto.checkRareShopTick({
        automation: { rare_shop_auto_refresh: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: false },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        buy: async (index, count) => {
            calls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    });
    fs.rmSync(filePath, { force: true });

    assert.deepEqual(calls, [[1, 3], [2, 3]], '每格买剩余颗数，余额只够 3 颗时买 3 颗');
    assert.equal(result.bought.length, 2);
});

test('执行时段历史 false 归一为不限时段，错峰 0 不被折成 false', () => {
    const { normalizeAccountConfig } = require('../dist/models/store/shared-state');

    const legacy = normalizeAccountConfig({
        automation: {
            rare_shop_execute_time: false,
            rare_shop_stagger_minutes: 0,
        },
    }).automation;
    assert.equal(legacy.rare_shop_execute_time, '', '历史 false 必须还原成不限时段，否则界面显示 false');
    assert.equal(legacy.rare_shop_stagger_minutes, 0);

    const valid = normalizeAccountConfig({
        automation: {
            rare_shop_execute_time: '08:30',
            rare_shop_stagger_minutes: 12,
        },
    }).automation;
    assert.equal(valid.rare_shop_execute_time, '08:30');
    assert.equal(valid.rare_shop_stagger_minutes, 12);
});

test('执行时段：到点前 waiting，到点后才允许刷新与购买', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-time-${process.pid}-${Date.now()}.json`);
    const dateKey = getSystemDateKey();
    fs.writeFileSync(filePath, JSON.stringify({ test: { date: '', refreshed: false, refreshedAt: 0, bought: [] } }));

    const shop = {
        goods: [
            { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true },
        ],
    };
    const automation = {
        rare_shop_auto_refresh: true,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
        rare_shop_execute_time: '08:00',
        rare_shop_stagger_minutes: 0,
    };
    const calls = [];
    const runAt = async (nowMinutes) => {
        const options = {
            automation,
            accountId: 'test',
            filePath,
            getShop: async () => shop,
            refresh: async () => shop,
            buy: async (index, count) => {
                calls.push([nowMinutes, index, count]);
                return { purchase: { reward: { name: '种子', count } } };
            },
        };
        // checkRareShopTick 内部用系统时钟判断，这里直接测决策函数的分支，再单独验证 resolve。
        return rareAuto.decideRareShopTick(shop, automation, rareAuto.emptyState(), dateKey, { accountId: 'test', nowMinutes });
    };

    assert.equal(rareAuto.resolveExecuteMinutes(automation, 'test'), 480, '08:00 无错峰 = 480');
    const before = await runAt(479);
    assert.equal(before.skipped, 'waiting');
    assert.equal(before.buyCandidates.length, 0, '到点前不产生购买候选');
    const at = await runAt(480);
    assert.equal(at.skipped, undefined);
    assert.equal(at.buyCandidates.length, 1, '到点后恢复购买候选');
    assert.equal(at.shouldRefresh, true);

    const staggered = rareAuto.resolveExecuteMinutes({ ...automation, rare_shop_stagger_minutes: 10 }, 'test');
    assert.ok(staggered >= 480 && staggered <= 490, '错峰落在 0~10 分钟内');

    fs.rmSync(filePath, { force: true });
});

test('仅购买未解锁图鉴：已解锁种子跳过，图鉴未知时不过滤', async () => {
    const shop = {
        goods: [
            { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '已解锁种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true },
            { index: 2, remaining: 2, totalLimit: 2, reward: { id: 20129, name: '未解锁种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true },
        ],
    };
    const automation = {
        rare_shop_auto_refresh: true,
        rare_shop_allow_gold: true,
        rare_shop_only_missing_illustrated: true,
    };
    const { getSystemDateKey } = require('../dist/utils/utils');
    const dateKey = getSystemDateKey();

    const filtered = rareAuto.decideRareShopTick(shop, automation, rareAuto.emptyState(), dateKey, {
        accountId: 'test',
        nowMinutes: 1439,
        unlockedIllustratedSeedIds: new Set([21353]),
    });
    assert.deepEqual(filtered.buyCandidates.map((slot) => slot.index), [2], '只买图鉴未解锁的那一格');

    const unknown = rareAuto.decideRareShopTick(shop, automation, rareAuto.emptyState(), dateKey, {
        accountId: 'test',
        nowMinutes: 1439,
        unlockedIllustratedSeedIds: null,
    });
    assert.deepEqual(unknown.buyCandidates.map((slot) => slot.index), [1, 2], '图鉴读取失败时不做过滤');

    const off = rareAuto.decideRareShopTick(shop, { ...automation, rare_shop_only_missing_illustrated: false }, rareAuto.emptyState(), dateKey, {
        accountId: 'test',
        nowMinutes: 1439,
        unlockedIllustratedSeedIds: new Set([21353]),
    });
    assert.deepEqual(off.buyCandidates.map((slot) => slot.index), [1, 2], '开关关闭时全部候选');
});

test('稀有商店返回 1004015 刷新商店未开放时按 not_open 静默跳过', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-not-open-${Date.now()}.json`);
    const err = Object.assign(new Error('gamepb.shoppb.ShopService.RefreshShopInfo 错误: code=1004015 刷新商店未开放'), { code: 1004015 });
    const result = await rareAuto.checkRareShopTick({
        filePath,
        accountId: 'acc-not-open',
        automation: { rare_shop_auto_refresh: true },
        getShop: async () => { throw err; },
    });
    assert.equal(result.skipped, 'not_open');
    assert.deepEqual(result.bought, []);
    fs.rmSync(filePath, { force: true });
});
