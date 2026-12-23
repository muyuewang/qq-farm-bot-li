const assert = require('node:assert/strict');
const test = require('node:test');

// harvest-links 模块在加载期就解构 getAccounts / runtime-paths。
// 打桩必须在 require 之前完成，且用内存存储（runtime-paths 不提供 getDataFile）。
const accountsPath = require.resolve('../dist/models/store/accounts');
const runtimePath = require.resolve('../dist/config/runtime-paths');
const storePath = require.resolve('../dist/models/store/harvest-links');

function makeAccounts() {
    return [
        { id: '11', platform: 'qq', qq: '1000000001', uin: '1000000001' },
        { id: '12', platform: 'qq', qq: '1000000002', uin: '1000000002' },
        { id: '13', platform: 'qq', qq: '1000000003', uin: '1000000003' },
        { id: '15', platform: 'qq', qq: '1000000004', uin: '1000000004' },
        { id: '16', platform: 'qq', qq: '1000000005', uin: '1000000005' },
        // 微信账号：验证异平台隔离
        { id: '2', platform: 'wx', wxid: 'wxid_test_account_01' },
    ];
}

// 每个用例重新加载模块，拿到干净的内存 links。
function freshStore(accounts = makeAccounts()) {
    require.cache[accountsPath] = {
        id: accountsPath, filename: accountsPath, loaded: true,
        exports: { getAccounts: () => ({ accounts }) },
    };
    require.cache[runtimePath] = {
        id: runtimePath, filename: runtimePath, loaded: true,
        exports: { ensureDataDir() {} }, // 无 getDataFile → 内存存储
    };
    delete require.cache[storePath];
    return require('../dist/models/store/harvest-links');
}

test('一个大号可关联多个小号：已有小号的大号仍出现在其他小号的候选列表', () => {
    const store = freshStore();
    // 15 已经挂了一个小号 11
    assert.equal(store.setHarvestLink('11', '15').status, undefined);

    // 12 选大号时，15 必须仍然可选（修复前这里会被过滤掉）
    const settings = store.getHarvestLinkSettings('12');
    assert.ok(settings.eligibleMainAccountIds.includes('15'),
        '大号 15 已关联小号 11，仍应作为小号 12 的候选大号');
    assert.ok(!settings.eligibleMainAccountIds.includes('11'),
        '小号 11 已是别人的小号，不能当候选大号');
    assert.ok(!settings.eligibleMainAccountIds.includes('12'),
        '不能选自己');

    // 实际写入第二个小号，验证 normalizeLinks 不剔除
    assert.equal(store.setHarvestLink('12', '15').status, undefined);
    const mainView = store.getHarvestLink('15');
    assert.deepEqual(mainView.altAccountIds.slice().sort(), ['11', '12']);
});

test('第三个小号同样能关联同一个大号', () => {
    const store = freshStore();
    store.setHarvestLink('11', '15');
    store.setHarvestLink('12', '15');
    store.setHarvestLink('13', '15');
    assert.deepEqual(store.getHarvestLink('15').altAccountIds.slice().sort(), ['11', '12', '13']);
});

test('大号不能反串当小号（角色不重叠）', () => {
    const store = freshStore();
    store.setHarvestLink('11', '15'); // 15 是大号
    // 15 作为查询方时，不该有候选大号（因为它自己是大号）
    const settings = store.getHarvestLinkSettings('15');
    assert.ok(!settings.eligibleMainAccountIds.includes('11'), '大号不能选自己的小号当大号');
    assert.ok(!settings.eligibleMainAccountIds.includes('12'));
    // 直接写也拒绝
    const res = store.setHarvestLink('15', '12');
    assert.equal(res.status, 409);
});

test('异平台账号不能作为候选大号', () => {
    const store = freshStore();
    const settings = store.getHarvestLinkSettings('12');
    assert.ok(!settings.eligibleMainAccountIds.includes('2'), 'QQ 小号不能选微信账号当大号');
});

test('同一身份（相同 QQ 号）的账号不能互相关联', () => {
    const accounts = makeAccounts();
    accounts.push({ id: '99', platform: 'qq', qq: '1000000004', uin: '1000000004' }); // 与 15 同号
    const store = freshStore(accounts);
    const settings = store.getHarvestLinkSettings('99');
    assert.ok(!settings.eligibleMainAccountIds.includes('15'), '相同 QQ 号不能当大号');
});
