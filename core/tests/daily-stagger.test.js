const assert = require('node:assert/strict');
const test = require('node:test');

const {
    DAILY_STAGGER_SLOTS,
    DAILY_STAGGER_SLOT_MS,
    DAILY_STAGGER_WINDOW_MS,
    formatStaggerDuration,
    getDailyStaggerOffsetMs,
    getDailyStaggerUntilMs,
    getLocalMsSinceMidnight,
    isInDailyStaggerWindow,
} = require('../dist/services/daily-stagger');

test('账号零点错峰偏移稳定且落在窗口内', () => {
    assert.equal(getDailyStaggerOffsetMs(''), 0);
    assert.equal(getDailyStaggerOffsetMs('9'), 9 * DAILY_STAGGER_SLOT_MS);
    assert.equal(getDailyStaggerOffsetMs('9'), getDailyStaggerOffsetMs('9'));
    assert.equal(getDailyStaggerOffsetMs('21'), getDailyStaggerOffsetMs('1'));

    const ids = ['3', '4', '5', '7', '8', '9', '10', '11'];
    const offsets = ids.map(id => getDailyStaggerOffsetMs(id));
    assert.equal(new Set(offsets).size, ids.length, '当前多账号的错峰档位不应撞在一起');
    for (const offset of offsets) {
        assert.ok(offset >= 0 && offset < DAILY_STAGGER_WINDOW_MS);
    }
});

test('非数字账号也得到确定的错峰偏移', () => {
    const first = getDailyStaggerOffsetMs('account-abc');
    assert.equal(first, getDailyStaggerOffsetMs('account-abc'));
    assert.ok(first >= 0 && first < DAILY_STAGGER_WINDOW_MS);
    assert.equal(first % DAILY_STAGGER_SLOT_MS, 0);
    assert.ok(DAILY_STAGGER_SLOTS > 0);
});

test('按配置时区计算当天已过毫秒数', () => {
    // 2026-12-27T16:02:03Z = Asia/Shanghai 2026-12-28 00:02:03
    const now = Date.UTC(2026, 11, 27, 16, 2, 3, 250);
    assert.equal(getLocalMsSinceMidnight(now, 'Asia/Shanghai'), ((0 * 60 + 2) * 60 + 3) * 1000 + 250);
    assert.equal(getLocalMsSinceMidnight(Date.UTC(2026, 11, 27, 0, 0, 0, 0), 'UTC'), 0);
});

test('零点后账号错峰窗口内推迟任务，到点后放行', () => {
    const account = '9'; // 270s => 00:04:30
    const atMidnightPlus2m = Date.UTC(2026, 11, 27, 16, 2, 0);
    const until = getDailyStaggerUntilMs(account, atMidnightPlus2m, 'Asia/Shanghai');
    assert.equal(until, Date.UTC(2026, 11, 27, 16, 4, 30));
    assert.equal(isInDailyStaggerWindow(account, atMidnightPlus2m, 'Asia/Shanghai'), true);
    assert.equal(isInDailyStaggerWindow(account, Date.UTC(2026, 11, 27, 16, 4, 29), 'Asia/Shanghai'), true);
    assert.equal(isInDailyStaggerWindow(account, Date.UTC(2026, 11, 27, 16, 4, 30), 'Asia/Shanghai'), false);
    assert.equal(isInDailyStaggerWindow(account, Date.UTC(2026, 11, 27, 16, 5, 0), 'Asia/Shanghai'), false);
    // 空账号不延迟
    assert.equal(getDailyStaggerUntilMs('', atMidnightPlus2m, 'Asia/Shanghai'), 0);
    assert.equal(isInDailyStaggerWindow('', atMidnightPlus2m, 'Asia/Shanghai'), false);
});

test('错峰时长展示', () => {
    assert.equal(formatStaggerDuration(0), '0秒');
    assert.equal(formatStaggerDuration(30_000), '30秒');
    assert.equal(formatStaggerDuration(180_000), '3分钟');
    assert.equal(formatStaggerDuration(270_000), '4分30秒');
});