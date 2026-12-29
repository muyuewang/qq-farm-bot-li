const assert = require('node:assert/strict');
const test = require('node:test');
const { mapMallProduct } = require('../dist/services/restaurant/model');

test('takeout discount applies only during the promotion and never makes a future deal affordable', t => {
    const now = 1800000000000;
    t.mock.method(Date, 'now', () => now);
    const balances = new Map([[1004, 40]]);
    const product = { goods_id: 42, price: { id: 1004, count: 100 }, discount_price: 30, is_available: true };
    for (const [start, end, active] of [
        [now + 1, now + 2000, false],
        [now, now + 2000, true],
        [now - 2000, now, false],
        [now / 1000 - 1, now / 1000 + 1, true],
        [now + 1, 0, false],
        [now - 1, 0, true],
        [0, now + 1, true],
        [0, 0, false],
    ]) {
        const item = mapMallProduct({ ...product, promotion_start_time: start, promotion_end_time: end }, 8, balances);
        assert.equal(item.hasDiscount, active, String([start, end]));
        assert.equal(item.price.count, active ? 30 : 100);
        assert.equal(item.canBuy, active);
    }
});
