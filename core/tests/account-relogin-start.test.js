const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

/**
 * 「重新登录」提交登录码时，停止中的账号必须被拉起来。
 *
 * 背景（2026-12-01 生产实况）：容器重建后账号 1 处于「已停止」，
 * 面板侧边栏点「重新登录」扫码重登 —— 前端编辑态重扫一定带账号 id
 * （web/src/components/AccountModal.vue 的 submitPendingQrAccount），
 * 后端 `POST /api/accounts` 的分支链是
 *   新增 → startAccount / 备注重登（无 id）→ restartAccount /
 *   之前在运行 → restartAccount / **其它 → 什么都不做**，
 * 于是「带 id + 停止中」这一格掉进空档：只写存档、不启动账号、也不报错，
 * 面板上点完毫无动静，看着就是「一直登录不上」。
 *
 * 判据：
 * 1) 停止中的账号 + 新登录码 ⇒ 调 startAccount（本次修的行为）；
 * 2) 运行中的账号 + 新登录码 ⇒ 仍走 restartAccount（不能被改成 start 而丢掉重连语义）；
 * 3) 只改备注（payload 只有 id + name）⇒ 不启动、不重启；
 * 4) 停止中的账号 + 提交用过的同一个码 ⇒ 不启动，且明确返回 ok:false（微信 Code 一次性）；
 * 5) 编辑态微信扫码后 Code 已由扫码接口写回账号（wxQrCodeSaved）⇒ 同一 Code 也要保存成功并启动；
 * 6) 新增账号 ⇒ 仍走 startAccount。
 */

function harness(options = {}) {
    const calls = [];
    const accounts = (options.accounts || [{ id: '1', name: 'breaker', code: 'old-code', platform: 'wx' }])
        .map((account) => ({ ...account }));
    const running = new Set((options.running || []).map(String));
    const routes = new Map();

    const app = {
        get(pathname, handler) { routes.set(`GET ${pathname}`, handler); },
        post(pathname, handler) { routes.set(`POST ${pathname}`, handler); },
        put(pathname, handler) { routes.set(`PUT ${pathname}`, handler); },
        delete(pathname, handler) { routes.set(`DELETE ${pathname}`, handler); },
    };

    const provider = {
        getAccounts: () => ({ accounts: accounts.map((account) => ({ ...account })) }),
        isAccountRunning: (id) => running.has(String(id)),
        startAccount: async (id) => { calls.push(['start', String(id)]); running.add(String(id)); return true; },
        restartAccount: async (id) => { calls.push(['restart', String(id)]); running.add(String(id)); return true; },
        stopAccount: async (id) => { calls.push(['stop', String(id)]); running.delete(String(id)); return true; },
        addAccountLog: (action, message, accountId) => { calls.push(['log', action, String(accountId || '')]); },
        deleteAccount: () => ({ accounts }),
        setRuntimeAccountName: () => {},
        broadcastGameConfigReload: () => {},
    };

    function load() {
        const filename = require.resolve('../dist/controllers/admin/account-routes');
        const localRequire = createRequire(filename);
        const module = { exports: {} };
        const storeStub = {
            addOrUpdateAccount: (payload) => {
                const index = accounts.findIndex((account) => String(account.id) === String(payload.id));
                if (index >= 0) {
                    accounts[index] = { ...accounts[index], ...payload };
                    return { accounts, nextId: accounts.length + 1 };
                }
                const created = { ...payload, id: String(accounts.length + 1) };
                accounts.push(created);
                return { accounts, nextId: accounts.length + 1 };
            },
            deleteAccount: () => ({ accounts }),
        };
        const overrides = {
            '../../models/store': storeStub,
            '../../services/push': { pushChannelError: () => new Error('push failed'), sendPushChannels: () => {} },
            '../../services/account-resolver': { findAccountByRef: () => null },
            '../../config/config': {
                updateRuntimeConfig: () => {},
                getRuntimeConfig: () => ({}),
                getDefaultSystemConfig: () => ({}),
                getDevicePresets: () => [],
                getTimeZoneOptions: () => [],
            },
            '../../config/push-channels': {
                normalizePushChannel: (value) => value,
                readPushChannels: () => [],
                singlePushChannel: () => null,
            },
            './middleware': {
                getAccId: () => '',
                getAccountIds: () => [],
                handleApiError: (res, err) => res.status(500).json({ ok: false, error: String((err && err.message) || err) }),
                getAccountList: () => accounts.map((account) => ({ ...account })),
                resolveAccId: (ctx, ref) => (accounts.some((account) => String(account.id) === String(ref)) ? String(ref) : ''),
            },
        };
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
            module,
            exports: module.exports,
            process: { env: {} },
            console,
            Buffer,
            setTimeout,
            clearTimeout,
            require: (name) => (Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name)),
        }, { filename });
        return module.exports;
    }

    function mount() {
        const exported = load();
        exported.mountAccountRoutes(app, { provider });
        return routes;
    }

    async function submit(body) {
        const handler = routes.get('POST /api/accounts');
        assert.ok(handler, 'POST /api/accounts 必须已注册');
        const req = { body, params: {}, query: {}, headers: {} };
        const res = {
            statusCode: 200,
            payload: null,
            status(code) { this.statusCode = code; return this; },
            json(value) { this.payload = value; return this; },
            send(value) { this.payload = value; return this; },
        };
        await handler(req, res);
        return res;
    }

    const started = () => calls.filter((call) => call[0] === 'start');
    const restarted = () => calls.filter((call) => call[0] === 'restart');
    return { accounts, calls, mount, submit, started, restarted };
}

test('停止中的账号提交新登录码 ⇒ 账号被拉起来', async () => {
    const h = harness({ running: [] });
    h.mount();
    const res = await h.submit({ id: '1', name: 'breaker', code: 'fresh-code', platform: 'wx', loginType: 'manual' });
    assert.equal(res.payload.ok, true);
    assert.deepEqual(h.started(), [['start', '1']], '停止中的账号拿到新登录码后必须被启动');
    assert.deepEqual(h.restarted(), [], '停止中的账号走 start 而不是 restart');
});

test('运行中的账号提交新登录码 ⇒ 仍然重启（不改成 start）', async () => {
    const h = harness({ running: ['1'] });
    h.mount();
    await h.submit({ id: '1', name: 'breaker', code: 'fresh-code', platform: 'wx', loginType: 'manual' });
    assert.deepEqual(h.restarted(), [['restart', '1']]);
    assert.deepEqual(h.started(), [], '运行中的账号必须保持 restart 语义');
});

test('只改备注 ⇒ 不启动也不重启', async () => {
    const h = harness({ running: [] });
    h.mount();
    const res = await h.submit({ id: '1', name: 'breaker2' });
    assert.equal(res.payload.ok, true);
    assert.deepEqual(h.started(), []);
    assert.deepEqual(h.restarted(), []);
});

test('停止中的账号提交用过的同一个码 ⇒ 不启动，且明确报错', async () => {
    const h = harness({ running: [] });
    h.mount();
    const res = await h.submit({ id: '1', name: 'breaker', code: 'old-code', platform: 'wx', loginType: 'manual' });
    assert.equal(res.payload.ok, false, '同一个码必须明确告诉用户「码被用过」，不能沉默');
    assert.match(String(res.payload.error || ''), /Code|登录码/);
    assert.deepEqual(h.started(), []);
    assert.deepEqual(h.restarted(), []);
});

test('编辑态微信扫码：同一 Code 已由扫码接口写回 ⇒ 保存成功并启动账号', async () => {
    const h = harness({ running: [] });
    h.mount();
    const res = await h.submit({
        id: '1',
        name: 'breaker',
        code: 'old-code',
        platform: 'wx',
        loginType: 'manual',
        wxQrCodeSaved: true,
        wxCredentialRefreshedAt: Date.now(),
    });
    assert.equal(res.payload.ok, true, '扫码接口已写回的新 Code 不能被当成旧码拒绝');
    assert.deepEqual(h.started(), [['start', '1']], '扫码重登后停止中的账号必须被拉起来');
    assert.deepEqual(h.restarted(), []);
});

test('新增账号 ⇒ 仍然自动启动', async () => {
    const h = harness({ running: [] });
    h.mount();
    await h.submit({ name: 'newbie', code: 'fresh-code', platform: 'wx', loginType: 'manual' });
    assert.deepEqual(h.started(), [['start', '2']]);
});
