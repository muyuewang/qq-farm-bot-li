const assert = require('node:assert/strict');
const test = require('node:test');

const { createLogThrottle, isVerbose } = require('../dist/utils/log-throttle');

function fakeClock(start = 1000000) {
    let t = start;
    return { now: () => t, advance: (ms) => { t += ms; } };
}

test('窗口内只放行首条，其余累计为折叠数', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    assert.deepEqual(throttle.take({ key: 'a' }), { allowed: true, suppressed: 0 });
    assert.deepEqual(throttle.take({ key: 'a' }), { allowed: false, suppressed: 0 });
    assert.deepEqual(throttle.take({ key: 'a' }), { allowed: false, suppressed: 0 });
});

test('窗口滚动后放行，并带出上一窗口折叠条数', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    throttle.take({ key: 'a', windowMs: 1000 });
    throttle.take({ key: 'a', windowMs: 1000 });
    throttle.take({ key: 'a', windowMs: 1000 });

    clock.advance(1000);
    const second = throttle.take({ key: 'a', windowMs: 1000 });
    assert.equal(second.allowed, true);
    assert.equal(second.suppressed, 2, '上一窗口折叠 2 条');

    // 新窗口的折叠计数从 0 重新累计
    assert.equal(throttle.take({ key: 'a', windowMs: 1000 }).suppressed, 0);
});

test('maxPerWindow 允许窗口内放行多条', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    assert.equal(throttle.take({ key: 'b', maxPerWindow: 3 }).allowed, true);
    assert.equal(throttle.take({ key: 'b', maxPerWindow: 3 }).allowed, true);
    assert.equal(throttle.take({ key: 'b', maxPerWindow: 3 }).allowed, true);
    assert.equal(throttle.take({ key: 'b', maxPerWindow: 3 }).allowed, false);
});

test('不同 key 互不影响', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    assert.equal(throttle.take({ key: 'x' }).allowed, true);
    assert.equal(throttle.take({ key: 'x' }).allowed, false);
    assert.equal(throttle.take({ key: 'y' }).allowed, true);
});

test('把变化量拼进 key 可以当新信息放行', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    assert.equal(throttle.take({ key: 'skip:2' }).allowed, true);
    assert.equal(throttle.take({ key: 'skip:2' }).allowed, false);
    assert.equal(throttle.take({ key: 'skip:5' }).allowed, true, '人数变化应当重新报');
});

test('空 key 不做抑制，直接放行', () => {
    const throttle = createLogThrottle({ now: fakeClock().now });
    assert.equal(throttle.take({ key: '' }).allowed, true);
    assert.equal(throttle.take(null).allowed, true);
    assert.equal(throttle.take(undefined).allowed, true);
});

test('reset 后重新计数', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });

    throttle.take({ key: 'r' });
    assert.equal(throttle.take({ key: 'r' }).allowed, false);
    throttle.reset('r');
    assert.equal(throttle.take({ key: 'r' }).allowed, true);
});

test('verbose 开关放行全部', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });
    const prev = process.env.LOG_PROBE_VERBOSE;
    process.env.LOG_PROBE_VERBOSE = '1';
    try {
        assert.equal(isVerbose(), true);
        assert.equal(throttle.take({ key: 'v' }).allowed, true);
        assert.equal(throttle.take({ key: 'v' }).allowed, true);
        assert.equal(throttle.take({ key: 'v' }).allowed, true);
    } finally {
        if (prev === undefined) delete process.env.LOG_PROBE_VERBOSE;
        else process.env.LOG_PROBE_VERBOSE = prev;
    }
});

test('非法参数回落到默认窗口，不抛错', () => {
    const clock = fakeClock();
    const throttle = createLogThrottle({ now: clock.now });
    assert.equal(throttle.take({ key: 'bad', windowMs: -1, maxPerWindow: 0 }).allowed, true);
    assert.equal(throttle.take({ key: 'bad', windowMs: -1, maxPerWindow: 0 }).allowed, false);
});
