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
process.env.FARM_QQ_AUTO_QUICK_LOGIN_UINS = '1234567890,987654321';
process.env.FARM_QQ_QUICK_LOGIN_COOLDOWN_MS = '0';
process.env.FARM_QQ_QUICK_SWITCH_SETTLE_MS = '0';
process.env.FARM_QQ_QUICK_SWITCH_POLL_MS = '1';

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

test('白名单二号在 NapCat 登录一号时按需切号并签码', async () => {
    const prevName = fakeAccounts[1].name;
    fakeAccounts[1].name = '987654321';
    const before = updates.length;
    const urls = [];
    let switched = false;
    axios.post = async (url, body) => {
        urls.push(String(url));
        if (url.endsWith('/auth/login')) {
            return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        }
        if (url.endsWith('/QQLogin/CheckLoginStatus')) {
            return { status: 200, data: { code: 0, data: { isLogin: true, coreReady: true } } };
        }
        if (url.endsWith('/QQLogin/GetQuickLoginListNew')) {
            return { status: 200, data: { code: 0, data: [
                { uin: '1234567890', isQuickLogin: true },
                { uin: '987654321', isQuickLogin: true },
            ] } };
        }
        if (url.endsWith('/QQLogin/SetQuickLoginQQ')) {
            return { status: 200, data: { code: 0 } };
        }
        if (url.endsWith('/QQLogin/RestartNapCat')) {
            switched = true;
            return { status: 200, data: { code: 0 } };
        }
        if (url.endsWith('/miniapp')) {
            assert.equal(body.uin, '987654321');
            return { status: 200, data: { ok: true, code: 'code-for-2', uin: '987654321' } };
        }
        throw new Error(`unexpected POST ${url}`);
    };
    axios.get = async (url) => {
        urls.push(String(url));
        if (url.endsWith('/current-uin')) {
            return { status: 200, data: { ok: true, uin: switched ? '987654321' : '1234567890', ready: true } };
        }
        throw new Error(`unexpected GET ${url}`);
    };
    try {
        const result = await credential.tryRefreshQqGameCode('9');
        assert.equal(result.ok, true, result.error || JSON.stringify(result));
        assert.equal(result.code, 'code-for-2');
        assert.ok(urls.some(u => u.endsWith('/SetQuickLoginQQ')));
        assert.ok(urls.some(u => u.endsWith('/RestartNapCat')));
        assert.equal(updates.length, before + 1);
        assert.deepEqual(updates[updates.length - 1], { id: '9', code: 'code-for-2' });
    } finally {
        fakeAccounts[1].name = prevName;
    }
});

test('白名单号快登凭据被作废时标记 needsRescan 且不盲重启', async () => {
    const prevName = fakeAccounts[1].name;
    fakeAccounts[1].name = '987654321';
    const urls = [];
    axios.post = async (url) => {
        urls.push(String(url));
        if (url.endsWith('/auth/login')) {
            return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        }
        if (url.endsWith('/QQLogin/CheckLoginStatus')) {
            return { status: 200, data: { code: 0, data: { isLogin: true, coreReady: true } } };
        }
        if (url.endsWith('/QQLogin/GetQuickLoginListNew')) {
            return { status: 200, data: { code: 0, data: [{ uin: '1234567890', isQuickLogin: true }] } };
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
    try {
        const result = await credential.tryRefreshQqGameCode('9');
        assert.equal(result.ok, false);
        assert.equal(result.needsRescan, true);
        assert.ok(!urls.some(u => u.endsWith('/RestartNapCat')));
    } finally {
        fakeAccounts[1].name = prevName;
    }
});

test('两号同时掉线补码时串行切号，不会把一号的 Code 写进二号', async () => {
    const prev = fakeAccounts.map(a => ({ name: a.name, avatar: a.avatar }));
    fakeAccounts[0].avatar = 'https://thirdqq.qlogo.cn/qqapp/1112386029/EC9D96A4836F31F799CD0124366BEE9F/100';
    fakeAccounts[1].name = '987654321';
    fakeAccounts[1].avatar = 'https://thirdqq.qlogo.cn/qqapp/1112386029/5D6F858FDCB21CC6D21E16EB052A04D3/100';
    const before = updates.length;
    let napcatUin = '1234567890';
    let pendingSwitch = '';
    const signed = [];
    const urls = [];
    axios.post = async (url, body) => {
        urls.push(String(url));
        if (url.endsWith('/auth/login')) {
            return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        }
        if (url.endsWith('/QQLogin/CheckLoginStatus')) {
            return { status: 200, data: { code: 0, data: { isLogin: true, coreReady: true } } };
        }
        if (url.endsWith('/QQLogin/GetQuickLoginListNew')) {
            return { status: 200, data: { code: 0, data: [
                { uin: '1234567890', isQuickLogin: true },
                { uin: '987654321', isQuickLogin: true },
            ] } };
        }
        if (url.endsWith('/QQLogin/SetQuickLoginQQ')) {
            pendingSwitch = String(body.uin);
            return { status: 200, data: { code: 0 } };
        }
        if (url.endsWith('/QQLogin/RestartNapCat')) {
            napcatUin = pendingSwitch;
            return { status: 200, data: { code: 0 } };
        }
        if (url.endsWith('/miniapp')) {
            // 签码瞬间 NapCat 实际登录的号必须与请求里的目标号一致
            signed.push({ want: body.uin, actual: napcatUin });
            return { status: 200, data: {
                ok: true,
                code: `code-${napcatUin}`,
                openId: napcatUin === '1234567890' ? 'EC9D96A4836F31F799CD0124366BEE9F' : '5D6F858FDCB21CC6D21E16EB052A04D3',
            } };
        }
        throw new Error(`unexpected POST ${url}`);
    };
    axios.get = async (url) => {
        urls.push(String(url));
        if (url.endsWith('/current-uin')) return { status: 200, data: { ok: true, uin: napcatUin } };
        throw new Error(`unexpected GET ${url}`);
    };
    try {
        const results = await Promise.all([
            credential.tryRefreshQqGameCode('1'),
            credential.tryRefreshQqGameCode('9'),
        ]);
        assert.equal(results[0].ok, true, results[0].error || '');
        assert.equal(results[1].ok, true, results[1].error || '');
        assert.equal(signed.length, 2);
        for (const entry of signed) assert.equal(entry.want, entry.actual);
        assert.deepEqual(updates.slice(before), [
            { id: '1', code: 'code-1234567890' },
            { id: '9', code: 'code-987654321' },
        ]);
        assert.ok(urls.some(u => u.endsWith('/SetQuickLoginQQ')));
    } finally {
        fakeAccounts.forEach((a, i) => Object.assign(a, prev[i]));
    }
});

test('签码回包 openId 与目标账号不一致时拒绝写入', async () => {
    const prevAvatar = fakeAccounts[0].avatar;
    fakeAccounts[0].avatar = 'https://thirdqq.qlogo.cn/qqapp/1112386029/EC9D96A4836F31F799CD0124366BEE9F/100';
    const before = updates.length;
    axios.post = async (url) => {
        if (url.endsWith('/auth/login')) return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { code: 0, data: { isLogin: true } } };
        if (url.endsWith('/miniapp')) {
            return { status: 200, data: { ok: true, code: 'wrong-openid-code', openId: '5D6F858FDCB21CC6D21E16EB052A04D3' } };
        }
        throw new Error(`unexpected POST ${url}`);
    };
    axios.get = async (url) => {
        if (url.endsWith('/current-uin')) return { status: 200, data: { ok: true, uin: '1234567890' } };
        throw new Error(`unexpected GET ${url}`);
    };
    try {
        const result = await credential.tryRefreshQqGameCode('1');
        assert.equal(result.ok, false);
        assert.match(result.error, /openId/);
        assert.equal(updates.length, before);
    } finally {
        fakeAccounts[0].avatar = prevAvatar;
    }
});

test('签码前 /current-uin 与目标号不一致时拒绝签码', async () => {
    const prevName = fakeAccounts[1].name;
    fakeAccounts[1].name = '987654321';
    const before = updates.length;
    let miniappCalls = 0;
    axios.post = async (url) => {
        if (url.endsWith('/auth/login')) return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { code: 0, data: { isLogin: true } } };
        if (url.endsWith('/QQLogin/GetQuickLoginListNew')) {
            return { status: 200, data: { code: 0, data: [
                { uin: '1234567890', isQuickLogin: true },
                { uin: '987654321', isQuickLogin: true },
            ] } };
        }
        if (url.endsWith('/QQLogin/SetQuickLoginQQ') || url.endsWith('/QQLogin/RestartNapCat')) {
            return { status: 200, data: { code: 0 } };
        }
        if (url.endsWith('/miniapp')) { miniappCalls += 1; throw new Error('should not sign code'); }
        throw new Error(`unexpected POST ${url}`);
    };
    // 切号后校验返回目标号，但签码前 /current-uin 模拟滞后仍返回旧号，
    // 验证新增的签码前守卫能拦住这种切号窗口。
    const uinSeq = ['1234567890', '987654321', '1234567890'];
    let uinCalls = 0;
    axios.get = async (url) => {
        if (url.endsWith('/current-uin')) {
            return { status: 200, data: { ok: true, uin: uinSeq[Math.min(uinCalls++, uinSeq.length - 1)] } };
        }
        throw new Error(`unexpected GET ${url}`);
    };
    try {
        const result = await credential.tryRefreshQqGameCode('9');
        assert.equal(result.ok, false);
        assert.match(result.error, /拒绝签码/);
        assert.equal(miniappCalls, 0);
        assert.equal(updates.length, before);
    } finally {
        fakeAccounts[1].name = prevName;
    }
});

test('切号冷却期内二号补码会等待冷却结束再切号，而不是直接失败', async () => {
    const credPath = require.resolve('../dist/services/qq-credential');
    const prevCooldown = process.env.FARM_QQ_QUICK_LOGIN_COOLDOWN_MS;
    const prev = fakeAccounts.map(a => ({ name: a.name, avatar: a.avatar }));
    fakeAccounts[0].avatar = 'https://thirdqq.qlogo.cn/qqapp/1112386029/EC9D96A4836F31F799CD0124366BEE9F/100';
    fakeAccounts[1].name = '987654321';
    fakeAccounts[1].avatar = 'https://thirdqq.qlogo.cn/qqapp/1112386029/5D6F858FDCB21CC6D21E16EB052A04D3/100';
    process.env.FARM_QQ_QUICK_LOGIN_COOLDOWN_MS = '300';
    delete require.cache[credPath];
    const fresh = require('../dist/services/qq-credential');
    let napcatUin = '1234567890';
    let pendingSwitch = '';
    const switches = [];
    axios.post = async (url, body) => {
        if (url.endsWith('/auth/login')) return { status: 200, data: { code: 0, data: { Credential: 'cred' } } };
        if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { code: 0, data: { isLogin: true } } };
        if (url.endsWith('/QQLogin/GetQuickLoginListNew')) return { status: 200, data: { code: 0, data: [
            { uin: '1234567890', isQuickLogin: true },
            { uin: '987654321', isQuickLogin: true },
        ] } };
        if (url.endsWith('/QQLogin/SetQuickLoginQQ')) { pendingSwitch = String(body.uin); switches.push(pendingSwitch); return { status: 200, data: { code: 0 } }; }
        if (url.endsWith('/QQLogin/RestartNapCat')) { napcatUin = pendingSwitch; return { status: 200, data: { code: 0 } }; }
        if (url.endsWith('/miniapp')) return { status: 200, data: {
            ok: true,
            code: `code-${napcatUin}`,
            openId: napcatUin === '1234567890' ? 'EC9D96A4836F31F799CD0124366BEE9F' : '5D6F858FDCB21CC6D21E16EB052A04D3',
        } };
        throw new Error(`unexpected POST ${url}`);
    };
    axios.get = async (url) => {
        if (url.endsWith('/current-uin')) return { status: 200, data: { ok: true, uin: napcatUin } };
        throw new Error(`unexpected GET ${url}`);
    };
    try {
        const first = await fresh.tryRefreshQqGameCode('1');
        assert.equal(first.ok, true, first.error || '');
        const second = await fresh.tryRefreshQqGameCode('9');
        assert.equal(second.ok, true, second.error || '');
        assert.equal(second.code, 'code-987654321');
        assert.deepEqual(switches, ['987654321']);
    } finally {
        process.env.FARM_QQ_QUICK_LOGIN_COOLDOWN_MS = prevCooldown;
        delete require.cache[credPath];
        fakeAccounts.forEach((a, i) => Object.assign(a, prev[i]));
    }
});
