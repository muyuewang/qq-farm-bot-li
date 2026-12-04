const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const protobuf = require('protobufjs');

const network = require('../dist/utils/network');
const captured = [];
let forcedInfoReply = null;
const originalSend = network.sendMsgAsync;
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body: Buffer.from(body) });
    if (method === 'RefreshShopInfo' && forcedInfoReply) return { body: Buffer.from(forcedInfoReply, 'hex') };
    if (method === 'RequestAd') {
        const { types } = require('../dist/utils/proto');
        return {
            body: Buffer.from(types.RequestAdReply.encode(types.RequestAdReply.create({
                token: 'test-ad-token',
                extra: '',
                ad_unit: 'adunit-test',
            })).finish()),
        };
    }
    if (method === 'ReportAd') {
        const { types } = require('../dist/utils/proto');
        return { body: Buffer.from(types.ReportAdReply.encode(types.ReportAdReply.create({ success: true })).finish()) };
    }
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
    // 字段 7 是限购份数：抓包购买请求 count=4、花费 4×单价，该值购买前后恒为 4。
    const shop = rareShop.decodeShop(decoded);
    assert.equal(shop.goods[0].limitCount, 4);
    assert.equal(shop.goods[3].limitCount, 1);
});

test('稀有购买数量不得超过限购份数', async () => {
    await loadProto();
    captured.length = 0;
    forcedInfoReply = REFRESH_INFO_REPLY_HEX;
    try {
        await assert.rejects(() => rareShop.buySlot(1, 5), /限购 4 份/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '限购校验失败时不应下单');
    } finally {
        forcedInfoReply = null;
    }
});

test('看广告刷新：RequestAd 后立即 ReportAd，无人为等待', async () => {
    await loadProto();
    captured.length = 0;
    const startedAt = Date.now();
    await rareShop.refreshWithAd();
    assert.ok(Date.now() - startedAt < 2000, '纯协议无法播放广告，不应再空等 35 秒');
    assert.deepEqual(captured.map(item => item.method), [
        'RefreshShopInfo', 'RequestAd', 'ReportAd', 'RefreshShopInfo', 'RefreshShopInfo',
    ]);
    assert.equal(captured[1].service, 'gamepb.iaapb.IaaService');
    const adReq = types.RequestAdRequest.decode(captured[1].body);
    assert.equal(Number(adReq.ad_unit_id), 10002);
    const reportReq = types.ReportAdRequest.decode(captured[2].body);
    assert.equal(reportReq.token, 'test-ad-token');
    const infoReq = types.RefreshShopInfoRequest.decode(captured[3].body);
    assert.equal(Number(infoReq.shop_id), 8);
    network.sendMsgAsync = originalSend;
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
