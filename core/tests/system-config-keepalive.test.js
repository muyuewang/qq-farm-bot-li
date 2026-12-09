const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const test = require('node:test');

// 复用 platform-version-config.test.js 的既有写法：把 configStorage 换成内存实现，
// 这样 setSystemConfig → loadGlobalConfig → getSystemConfig 的往返可以离线跑。
function load(file, overrides = {}) {
    const filename = path.resolve(__dirname, '../dist', file);
    const realRequire = createRequire(filename);
    const sandbox = {
        require: name => overrides[name] || realRequire(name), module: { exports: {} }, exports: {},
        Buffer, process, console: { warn() {}, error: (...args) => { throw new Error(args.join(' ')); } },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
    return sandbox.module.exports;
}

function memoryStore(initialSystemConfig) {
    let saved = { systemConfig: initialSystemConfig };
    const overrides = {
        '../../config/runtime-paths': { getDataFile: name => name, ensureDataDir() {} },
        './config-storage': {
            createConfigStorage: () => ({
                load: () => saved,
                saveGlobal: value => { saved = JSON.parse(JSON.stringify(value)); },
            }),
        },
    };
    const shared = load('models/store/shared-state.js', overrides);
    const store = load('models/store/global-config.js', { ...overrides, './shared-state': shared });
    return { store, reload: () => shared.loadGlobalConfig(), saved: () => saved };
}

// setSystemConfig 会写 autoCodeRefresh / autoStartAccounts，但 loadGlobalConfig 重建
// systemConfig 的字段白名单漏了这两个，于是重启后被静默重置回默认值：面板上关掉
// 「掉线自动重登」，过一次启动就又变成开启，机器人会在手机登录 60 秒后把手机顶掉。
test('autoCodeRefresh and autoStartAccounts survive a restart', () => {
    const h = memoryStore(null);
    h.store.setSystemConfig({
        autoCodeRefresh: { offlineEnabled: false, offlineDelaySeconds: 90 },
        autoStartAccounts: false,
    });

    // 写入侧本来就是对的：磁盘上确实存了关闭状态。
    const onDisk = h.saved().systemConfig;
    assert.equal(onDisk.autoCodeRefresh.offlineEnabled, false);
    assert.equal(onDisk.autoStartAccounts, false);

    // 重启：读回来必须还是关闭，而不是回落到默认值。
    h.reload();
    const after = h.store.getSystemConfig();
    assert.equal(after.autoCodeRefresh.offlineEnabled, false);
    assert.equal(after.autoCodeRefresh.offlineDelaySeconds, 90);
    assert.equal(after.autoStartAccounts, false);
});

// 老配置里没有这两个字段，缺省仍必须是开启，保证升级后行为不变。
test('configs written before these options existed keep both switches enabled', () => {
    const h = memoryStore({ clientVersion: '1.18.0.6_20261201', platform: 'qq' });
    h.reload();
    const after = h.store.getSystemConfig();
    assert.equal(after.autoCodeRefresh.offlineEnabled, true);
    assert.equal(after.autoCodeRefresh.offlineDelaySeconds,
        config_DEFAULT().autoCodeRefresh.offlineDelaySeconds);
    assert.equal(after.autoStartAccounts, true);
});

function config_DEFAULT() {
    return require('../dist/config/config').getDefaultSystemConfig();
}
