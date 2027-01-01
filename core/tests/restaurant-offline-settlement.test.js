const assert = require('node:assert/strict');
const test = require('node:test');

const model = require('../dist/services/restaurant/model');
const transport = require('../dist/services/restaurant/transport');

test('餐厅离线结算摘要映射主菜/配餐销量、金币与经验，空数据返回 null', () => {
    assert.equal(model.mapOfflineSettlement(null), null);
    assert.equal(model.mapOfflineSettlement({ offline_seconds: 0, main_sold_count: 0, side_sold_count: 0, coin: 0, exp: 0 }), null);
    assert.deepEqual(model.mapOfflineSettlement({
        offline_seconds: 3600,
        started_at_ms: 1700000000000,
        main_sold_count: 5,
        side_sold_count: 3,
        coin: 1200,
        exp: 80,
    }), {
        offlineSeconds: 3600,
        startedAtMs: 1700000000000,
        mainSoldCount: 5,
        sideSoldCount: 3,
        coin: 1200,
        exp: 80,
    });
});

test('餐厅离线结算按账号缓存最近一次结果，重置后清空', () => {
    transport.resetOfflineSettlementCache();
    const prevAccount = process.env.FARM_ACCOUNT_ID;
    process.env.FARM_ACCOUNT_ID = 'offline-test-account';
    try {
        const recorded = transport.recordOfflineSettlement({
            offline_seconds: 120,
            started_at_ms: 1700000000000,
            main_sold_count: 1,
            side_sold_count: 2,
            coin: 300,
            exp: 20,
        }, 1700000123456);
        assert.equal(recorded.settledAtMs, 1700000123456);
        assert.equal(transport.getLastOfflineSettlement().coin, 300);
        transport.resetOfflineSettlementCache();
        assert.equal(transport.getLastOfflineSettlement(), null);
    } finally {
        if (prevAccount === undefined)
            delete process.env.FARM_ACCOUNT_ID;
        else
            process.env.FARM_ACCOUNT_ID = prevAccount;
        transport.resetOfflineSettlementCache();
    }
});
