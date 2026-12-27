const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadAutomation() {
    const canMap = new Map([
        [80021, { feed_type: '无机罐头', speed_up_secs: 3600 }],
        [80022, { feed_type: '无机罐头', speed_up_secs: 14400 }],
        [80031, { feed_type: '有机罐头', speed_up_secs: 3600 }],
        [80032, { feed_type: '有机罐头', speed_up_secs: 14400 }],
    ]);
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../config/ranch-automation': {
            RANCH_SWITCH_KEYS: [], RANCH_MARKET_SWITCH_KEYS: [], RANCH_MARKET_SWITCH_BY_CURRENCY: {},
            RANCH_NEAR_HARVEST_MS: 0, isRanchMarketEnabled: () => false,
        },
        '../../models/store': { getAutomation: () => ({}), getRanchFriendBlacklist: () => [] },
        './transport': { isUnlocked: () => true, inScene: async () => {} },
        './state': {
            loadRaw: async () => ({}),
            isPendingShed: false, shedAwaitingActivation: null, snapshot: () => ({ facilities: [] }),
            inventory: () => [], catalog: async () => ({ goods: [] }), market: async () => ({}),
            readMarketRotation: async () => null, balance: () => ({ total: '0', locked: '0' }),
        },
        './model': { cubMap: new Map(), quantity: v => String(v), canMap },
        './actions': { prepareAction: async () => ({ skipped: true }), operate: async () => ({ status: 'skipped' }) },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': {
            getTaskRoutineState: () => ({ doneToday: true }), getShareRoutineState: () => ({ doneToday: true }),
            getBenefitRoutineState: () => ({ doneToday: true }), claimTasks: async () => {},
            claimShare: async () => {}, claimBenefit: async () => {}, markTasksChanged: () => {},
        },
        './friends': { getInteractionQuotaResetAt: () => 0, getInteractionTimes: async () => ({}), automateFriend: async () => {} },
        './operation-state': { forCurrentAccount: () => ({ reserved: () => 0 }) },
        './friend-roster': { getRanchFriendList: async () => [], refreshRanchFriendStatus: async () => [] },
        '../friend/gid-manager': { postToMaster: () => false },
        '../../utils/utils': { getServerTimeSec: () => 1_800_000_000, log: () => {}, randomDelay: async () => {} },
        '../../config/gameConfig': { getShopGoodsById: () => null },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return module.exports;
}

test('罐头归类：无机罐头→普通桶 7003，有机罐头→有机桶 7004', () => {
    const mod = loadAutomation();
    assert.equal(mod.canBucketId(80021), 7003, '1 小时无机罐头归普通桶');
    assert.equal(mod.canBucketId(80022), 7003, '4 小时无机罐头归普通桶');
    assert.equal(mod.canBucketId(80031), 7004, '1 小时有机罐头归有机桶');
    assert.equal(mod.canBucketId(80032), 7004, '4 小时有机罐头归有机桶');
});
