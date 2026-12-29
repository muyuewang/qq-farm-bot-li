'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const distStorePath = require.resolve('../dist/models/store');
const axios = require('axios').default;

const fakeAccounts = [
    { id: '1', name: '1234567890', platform: 'qq', code: 'old-code' },
    { id: '9', name: '888888888', platform: 'qq', code: 'other-code' },
];
const fakeSettings = {
    qqQrLogin: true,
    wechatQrLogin: true,
    napCatEndpoint: '',
    napCatSignature: '',
};
const updates = [];

require.cache[distStorePath] = {
    id: distStorePath,
    filename: distStorePath,
    loaded: true,
    exports: {
        getAccounts: () => ({ accounts: fakeAccounts }),
        getLoginSettings: () => fakeSettings,
        addOrUpdateAccount: (entry) => updates.push(entry),
    },
};

process.env.NAPCAT_OPENAUTH_URL = 'http://127.0.0.1:6099/plugin/qq-miniapp-openauth/api';
process.env.NAPCAT_WEBUI_URL = 'http://127.0.0.1:6099/api';
process.env.NAPCAT_WEBUI_TOKEN = 'test-webui-token';
process.env.FARM_NAPCAT_PLUGIN_TOKEN = 'test-plugin-token';
process.env.FARM_QQ_CODE_REFRESH_PATH = '/plugin/qq-miniapp-openauth/api/miniapp';
// 白名单完全由部署侧注入：未注入时不启用任何账号的自动快速登录。
process.env.FARM_QQ_AUTO_QUICK_LOGIN_UINS = '1234567890';

const credential = require('../dist/services/qq-credential');

const originalPost = axios.post;
const originalGet = axios.get;
test.after(() => {
    axios.post = originalPost;
    axios.get = originalGet;
    delete require.cache[distStorePath];
});

test('仅白名单 QQ 号启用自动快速登录补码', () => {
    assert.equal(credential.isQqCodeRefreshConfigured('1'), true);
    assert.equal(credential.isQqCodeRefreshConfigured('9'), false);
});

test('非白名单账号不触发快速登录或签码', async () => {
    let calls = 0;
    axios.post = async () => { calls += 1; throw new Error('should not call'); };
    axios.get = async () => { calls += 1; throw new Error('should not call'); };
    const result = await credential.tryRefreshQqGameCode('9');
    assert.equal(result.ok, false);
    assert.equal(result.skipped, true);
    assert.equal(calls, 0);
    assert.equal(updates.length, 0);
});

test('白名单账号已登录目标号时直接签码并写回', async () => {
    const urls = [];
    axios.post = async (url, body) => {
        urls.push(String(url));
        if (url.endsWith('/auth/login')) {
            return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        }
        if (url.endsWith('/QQLogin/CheckLoginStatus')) {
            return { status: 200, data: { code: 0, data: { isLogin: true, coreReady: true } } };
        }
        if (url.endsWith('/miniapp')) {
            assert.equal(body.appId, credential.QQ_MINIAPP_APP_ID);
            return { status: 200, data: { ok: true, code: 'fresh-code' } };
        }
        throw new Error(`unexpected POST ${url}`);
    };
    axios.get = async (url) => {
        urls.push(String(url));
        if (url.endsWith('/current-uin')) {
            return { status: 200, data: { ok: true, uin: '1234567890', ready: true } };
        }
        throw new Error(`unexpected GET ${url}`);
    };
    const result = await credential.tryRefreshQqGameCode('1');
    assert.equal(result.ok, true);
    assert.equal(result.code, 'fresh-code');
    assert.ok(urls.some(u => u.endsWith('/current-uin')));
    assert.ok(urls.some(u => u.endsWith('/miniapp')));
    assert.ok(!urls.some(u => u.endsWith('/SetQuickLoginQQ')));
    assert.deepEqual(updates, [{ id: '1', code: 'fresh-code' }]);
});
