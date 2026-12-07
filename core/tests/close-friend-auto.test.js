const test = require('node:test');
const assert = require('node:assert/strict');

const auto = require('../dist/services/close-friend-auto');

function deps(overrides = {}) {
    return {
        fetchInteractions: async () => ({ interactions: [] }),
        fetchWeeklyIntimacy: async () => ({ remaining: 500 }),
        getFriendInteractionItems: async () => ({ items: [] }),
        claimReward: async () => ({ ok: true }),
        placeItem: async () => ({ successCount: 1 }),
        isInteractionLimitError: () => false,
        log: () => {},
        sleep: async () => {},
        ...overrides,
    };
}

function enabled(extra = {}) {
    return {
        close_friend_auto_enabled: true,
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_gids: [],
        ...extra,
    };
}

test('配置归一：间隔保持数字、多选 GID 保持字符串数组', () => {
    const { normalizeAutomationValue } = require('../dist/models/store/shared-state');
    assert.equal(normalizeAutomationValue('close_friend_auto_interval_minutes', 45, 30), 45);
    assert.equal(normalizeAutomationValue('close_friend_auto_interval_minutes', 9999, 30), 1440);
    assert.deepEqual(
        normalizeAutomationValue('close_friend_auto_gids', ['123', '456', '123', 'bad', ''], []),
        ['123', '456'],
    );
});

test('总开关关闭或两个子任务都关 ⇒ 不启用', () => {
    assert.equal(auto.isEnabled({ close_friend_auto_enabled: false }), false);
    assert.equal(auto.isEnabled(enabled({ close_friend_auto_place_item: false, close_friend_auto_claim_reward: false })), false);
    assert.equal(auto.isEnabled(enabled()), true);
});

test('执行间隔被限制在 5~1440 分钟，默认 30 分钟', () => {
    assert.equal(auto.intervalMinutes({}), 30);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 1 }), 5);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 9999 }), 1440);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 45 }), 45);
});

test('选定好友 GID 去重、过滤非法值，可多选', () => {
    assert.deepEqual(
        auto.selectedGids({ close_friend_auto_gids: ['123', '456', '123', '', 'abc', 789] }),
        ['123', '456', '789'],
    );
    assert.deepEqual(auto.selectedGids({}), []);
});

test('开关关闭时不发任何写请求', async () => {
    let wrote = 0;
    const result = await auto.runCloseFriendAutomation(
        { close_friend_auto_enabled: false },
        deps({ claimReward: async () => { wrote++; }, placeItem: async () => { wrote++; } }),
    );
    assert.equal(result.skipped, true);
    assert.equal(wrote, 0);
});

test('领奖：按互动记录逐条领取，同一条不重复提交', async () => {
    const claimed = [];
    const interactions = [
        { gid: '111', eventType: 1, createdAt: 100, name: '甲' },
        { gid: '222', eventType: 1, createdAt: 200, name: '乙' },
    ];
    const options = deps({
        fetchInteractions: async () => ({ interactions }),
        claimReward: async (gid, eventType) => { claimed.push([gid, eventType]); },
    });
    const config = enabled({ close_friend_auto_place_item: false });
    const first = await auto.runCloseFriendAutomation(config, options);
    assert.equal(first.claimed, 2);
    assert.deepEqual(claimed, [['111', 1], ['222', 1]]);

    const second = await auto.runCloseFriendAutomation(config, options);
    assert.equal(second.claimed, 0);
    assert.equal(second.skippedClaims, 2);
    assert.equal(claimed.length, 2);
});

test('放道具：未选好友时只领奖，不发放置请求', async () => {
    let placements = 0;
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: [] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            placeItem: async () => { placements++; return { successCount: 1 }; },
        }),
    );
    assert.equal(result.placed, 0);
    assert.equal(placements, 0);
});

test('放道具：多个好友 × 自己有的道具，只放农场级道具且额度为 0 时跳过', async () => {
    const placed = [];
    const weeklyChecks = [];
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111', '222'] }),
        deps({
            getFriendInteractionItems: async () => ({
                items: [
                    { itemId: '6011', name: '小兔子', targetKind: 'farm' },
                    { itemId: '301101', name: '黄金虫', targetKind: 'land' },
                    { itemId: '6001', name: '烟花', targetKind: 'farm' },
                ],
            }),
            fetchWeeklyIntimacy: async (gid, itemId) => {
                weeklyChecks.push([gid, itemId]);
                return { remaining: itemId === '6001' ? 0 : 120 };
            },
            placeItem: async (gid, itemId) => { placed.push([gid, itemId]); return { successCount: 1 }; },
        }),
    );
    assert.equal(result.placed, 2);
    assert.deepEqual(placed, [['111', '6011'], ['222', '6011']]);
    assert.deepEqual(weeklyChecks, [['111', '6011'], ['111', '6001'], ['222', '6011'], ['222', '6001']]);
});

test('放道具：普通好友查不到亲密度额度时仍交由服务端判定', async () => {
    const placed = [];
    const messages = [];
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['333'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            fetchWeeklyIntimacy: async () => { throw new Error('非密友不支持查询'); },
            placeItem: async (gid, itemId) => { placed.push([gid, itemId]); return { successCount: 1 }; },
            log: (_tag, message) => { messages.push(String(message)); },
        }),
    );
    assert.equal(result.placed, 1);
    assert.deepEqual(placed, [['333', '6011']]);
    assert.equal(result.errors, 0);
    assert.ok(messages.some(message => /额度查询失败/.test(message)));
});

test('放道具：额度已用完 / 同时在场上限只跳过，不算异常', async () => {
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            fetchWeeklyIntimacy: async () => ({ remaining: 120 }),
            placeItem: async () => { throw Object.assign(new Error('互动道具同时存在数量已达上限'), { code: 1033011 }); },
            isInteractionLimitError: error => String(error?.code) === '1033011',
        }),
    );
    assert.equal(result.placed, 0);
    assert.equal(result.skippedPlacements, 1);
    assert.equal(result.errors, 0);
});

test('放道具：非限制类失败只记异常，不重试同一笔', async () => {
    let attempts = 0;
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            placeItem: async () => { attempts++; throw new Error('网关超时'); },
        }),
    );
    assert.equal(result.errors, 1);
    assert.equal(attempts, 1);
});
