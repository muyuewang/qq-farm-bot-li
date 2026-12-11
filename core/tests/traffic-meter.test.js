const assert = require('node:assert/strict');
const test = require('node:test');

const {
    TRAFFIC_RETENTION_MS,
    TRAFFIC_ALERT_PEAK_RPS,
    createTrafficMeter,
    isTrafficCongested,
    formatCompact,
    mergeWindowStats,
} = require('../dist/utils/traffic-meter');

test('速率按秒分桶：峰值和均值分开，能看出突发', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    // 同一个 1s 桶里发 24 个请求，然后停手
    for (let i = 0; i < 24; i++) m.recordOutbound('farm', 'Enter', t0);
    for (let i = 0; i < 6; i++) m.recordOutbound('friend', 'Leave', t0 + 3000);

    const s = m.snapshot(5000, t0 + 3000);
    assert.equal(s.outbound, 30);
    assert.equal(s.avgRps, 6);
    assert.equal(s.peakRps, 24, '单秒突发必须单独可见，不能被均值抹平');
    assert.equal(s.peakSec, Math.floor(t0 / 1000));
    assert.deepEqual(Object.fromEntries(s.byClass), { farm: 24, friend: 6 });
    assert.equal(s.topMethods[0][0], 'Enter');
});

test('入站区分回包和主动推送：链路是慢还是死要能看出来', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    m.recordOutbound('critical', 'Heartbeat', t0);
    m.recordInbound('response', t0 + 50);
    m.recordInbound('push', t0 + 100);
    m.recordInbound('push', t0 + 200);

    const s = m.snapshot(1000, t0 + 200);
    assert.equal(s.outbound, 1);
    assert.equal(s.responseIn, 1);
    assert.equal(s.pushIn, 2, '只剩推送、回包为 0，就是服务端冻结 session 的形状');
});

test('窗口只统计请求的秒数，不吞掉环形缓冲区之外的历史', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    m.recordOutbound('farm', 'AllLands', t0);
    m.recordOutbound('farm', 'AllLands', t0 + 60_000);

    assert.equal(m.snapshot(10_000, t0 + 60_000).outbound, 1, '60 秒前的请求不该算进 10 秒窗口');
    assert.equal(m.snapshot(120_000, t0 + 60_000).outbound, 2);

    // 超过保留时长后旧桶被覆盖：t0 那一秒的请求已经查不到了，只剩 t0+60s 和新的一条
    m.recordOutbound('farm', 'Bag', t0 + TRAFFIC_RETENTION_MS + 5000);
    assert.equal(m.snapshot(TRAFFIC_RETENTION_MS, t0 + TRAFFIC_RETENTION_MS + 5000).outbound, 2);
});

test('reset 清空记账，新连接不从上一条连接继承速率', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) m.recordOutbound('farm', 'Enter', t0);
    m.reset(t0 + 1000);
    assert.equal(m.snapshot(60_000, t0 + 1000).outbound, 0);
    assert.equal(m.formatWindow(60_000, t0 + 1000).startsWith('rps=0 peak=0/s out=0'), true);
});

test('formatWindow 一行带齐取证字段', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 12; i++) m.recordOutbound('farm', 'SellGoods', t0);
    m.recordInbound('push', t0 + 10);

    const line = m.formatWindow(10_000, t0 + 10);
    assert.match(line, /rps=1\.2 peak=12\/s out=12 in\(回包=0,推送=1\)/);
    assert.match(line, /班次\[farm:12\]/);
    assert.match(line, /方法\[SellGoodsx12\]/);
});

test('formatWindow 带出峰值那一秒距现在几秒：突发和静默是否同秒要能直接读出来', () => {
    const m = createTrafficMeter();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 10; i++) m.recordOutbound('farm', 'Bag', t0);
    m.recordOutbound('critical', 'Heartbeat', t0 + 5000);

    assert.match(m.formatWindow(10_000, t0 + 5000), /峰值在-5s$/);
    assert.equal(createTrafficMeter().formatWindow(10_000, t0).includes('峰值在'), false, '没有出站就不该有峰值时刻');
});

// ============ 常态降噪：只压正常流量，异常仍然即时全额 ============

function fakeStats(over = {}) {
    return {
        windowMs: 60000,
        outbound: 60,
        responseIn: 60,
        pushIn: 5,
        avgRps: 1,
        peakRps: 3,
        peakSec: 100,
        coveredSec: 60,
        byClass: [],
        topMethods: [],
        ...over,
    };
}

test('正常流量不触发即时上报', () => {
    assert.equal(isTrafficCongested(fakeStats()), false);
});

test('峰值达到阈值触发即时上报', () => {
    assert.equal(isTrafficCongested(fakeStats({ peakRps: TRAFFIC_ALERT_PEAK_RPS })), true);
    assert.equal(isTrafficCongested(fakeStats({ peakRps: TRAFFIC_ALERT_PEAK_RPS - 1 })), false);
});

test('在途或排队堆积触发即时上报', () => {
    assert.equal(isTrafficCongested(fakeStats(), { pending: 3 }), true);
    assert.equal(isTrafficCongested(fakeStats(), { pending: 2 }), false);
    assert.equal(isTrafficCongested(fakeStats(), { queued: 1 }), true);
});

test('有出站但零回包触发即时上报', () => {
    assert.equal(isTrafficCongested(fakeStats({ outbound: 5, responseIn: 0 })), true);
    assert.equal(isTrafficCongested(fakeStats({ outbound: 3, responseIn: 0 })), false, '少量出站不足以定性');
});

test('紧凑格式不含班次与方法明细', () => {
    const text = formatCompact(fakeStats({ byClass: [['farm', 40]], topMethods: [['Harvest', 20]] }), '常态');
    assert.match(text, /常态 1min/);
    assert.match(text, /out=60/);
    assert.doesNotMatch(text, /班次/);
    assert.doesNotMatch(text, /方法/);
});

test('mergeWindowStats 累加总量并按总时长算均值', () => {
    const merged = mergeWindowStats([
        fakeStats({ outbound: 60, responseIn: 60, pushIn: 5, peakRps: 4 }),
        fakeStats({ outbound: 120, responseIn: 118, pushIn: 9, peakRps: 6 }),
        fakeStats({ outbound: 0, responseIn: 0, pushIn: 0, peakRps: 1 }),
    ]);
    assert.equal(merged.outbound, 180);
    assert.equal(merged.responseIn, 178);
    assert.equal(merged.pushIn, 14);
    assert.equal(merged.peakRps, 6, '取整段内最大峰值');
    assert.equal(merged.windowMs, 180000);
    assert.equal(merged.avgRps, 1, '180 次 / 180s');
});

test('空窗口合并不除零', () => {
    const merged = mergeWindowStats([]);
    assert.equal(merged.windowMs, 0);
    assert.equal(merged.avgRps, 0);
    assert.equal(merged.peakRps, 0);
});

test('空快照不会被判定为拥塞', () => {
    const snap = createTrafficMeter().snapshot(60000);
    assert.equal(snap.outbound, 0);
    assert.equal(isTrafficCongested(snap), false);
});
