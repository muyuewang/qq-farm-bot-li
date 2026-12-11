const test = require('node:test');
const assert = require('node:assert/strict');

const { getChannel, listChannels, defaultChannel, CHANNELS, isChannelAvailable } = require('../dist/services/wx-login/channels/registry');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { loginBufferHostAppId } = require('../dist/services/wx-login/channels/types');
const { WxLoginService } = require('../dist/services/wx-login/service');

/** 构造 loginBuffer：base64(protobuf)，field 3 是宿主 AppID。 */
function pbBytes(field, value) {
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
    return Buffer.concat([Buffer.from([(field << 3) | 2, buf.length]), buf]);
}

function makeLoginBuffer(hostAppId, ticket = 'ticket') {
    return Buffer.concat([
        pbBytes(1, Buffer.from(ticket)),
        pbBytes(2, Buffer.alloc(6, 0x22)),
        pbBytes(3, hostAppId),
    ]).toString('base64');
}

function response(body, setCookies = [], status = 200) {
    return {
        status,
        headers: {
            get: (name) => (String(name).toLowerCase() === 'set-cookie' ? (setCookies[0] || null) : null),
            getSetCookie: () => setCookies,
        },
        arrayBuffer: async () => Buffer.from(body),
    };
}

function withFetch(impl, task) {
    const original = globalThis.fetch;
    globalThis.fetch = impl;
    return Promise.resolve(task()).finally(() => { globalThis.fetch = original; });
}

test('渠道注册表：手游助手 → 雷电 → 应用宝(已失效)，默认手游助手', () => {
    assert.deepEqual(listChannels().map(item => item.id), ['gameassist', 'ldplayer', 'appstore']);
    assert.equal(defaultChannel(), 'gameassist');
    assert.equal(getChannel().id, 'gameassist');
    assert.equal(getChannel('ldplayer').canRefresh, false);
    assert.equal(getChannel('gameassist').canRefresh, true);
    assert.deepEqual(
        Object.fromEntries(listChannels().map(item => [item.id, item.available])),
        { gameassist: true, ldplayer: true, appstore: false },
    );
    assert.equal(isChannelAvailable('gameassist'), true);
    assert.equal(isChannelAvailable('ldplayer'), true);
    assert.equal(isChannelAvailable('appstore'), false);
    assert.equal(isChannelAvailable('unknown'), false);
    // 显式传未知渠道回落默认，避免旧账号/脏参数把扫码打挂。
    assert.equal(getChannel('unknown').id, 'gameassist');
    assert.equal(CHANNELS.gameassist.label, '腾讯手游助手');
    assert.equal(CHANNELS.ldplayer.label, '雷电模拟器');
    assert.equal(CHANNELS.appstore.label, '应用宝');
});

test('渠道列表带齐前端下拉所需的展示字段', () => {
    for (const item of listChannels()) {
        assert.equal(typeof item.label, 'string');
        assert.equal(typeof item.description, 'string');
        assert.equal(typeof item.can_refresh, 'boolean');
        assert.equal(typeof item.host_app_id, 'string');
        assert.equal(typeof item.available, 'boolean');
    }
});

test('各渠道 OAuth 参数符合上游要求', () => {
    const gameassist = getChannel('gameassist').buildOAuth();
    const url = new URL(gameassist.url);
    assert.equal(url.searchParams.get('appid'), 'wxef99873dbfab493c');
    assert.match(url.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
    assert.match(gameassist.state, /^\d+$/, '手游助手 state 必须是数字');
    assert.match(url.searchParams.get('redirect_uri'), /syzslogin\/syzs_oauth/);

    const ldplayer = new URL(getChannel('ldplayer').buildOAuth().url);
    assert.equal(ldplayer.searchParams.get('appid'), 'wx56135c126042c9e7');
    assert.match(ldplayer.searchParams.get('redirect_uri'), /ldmnq\.com/);
    assert.match(ldplayer.searchParams.get('scope'), /snsapi_runtime_pcsdk/);

    const appstore = new URL(getChannel('appstore').buildOAuth().url);
    assert.equal(appstore.searchParams.get('appid'), 'wxd44977328b36e647');
    assert.match(appstore.searchParams.get('redirect_uri'), /pcyyb_oauth/);
});

test('Cookie 罐按域隔离，父域 cookie 可被子域读取', () => {
    const jar = new CookieJar();
    const headers = {
        get: () => 'openid=oid; Path=/; Domain=.qq.com',
        getSetCookie: () => ['openid=oid; Path=/; Domain=.qq.com', 'scoped=value; Path=/'],
    };
    jar.absorb('https://yybadaccess.3g.qq.com/any', headers);
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'openid'), 'oid');
    assert.equal(jar.get('other.qq.com', 'openid'), 'oid');
    assert.equal(jar.get('example.com', 'openid'), undefined);
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'scoped'), 'value');
    assert.equal(jar.get('other.qq.com', 'scoped'), undefined);
});

test('loginBuffer 宿主 AppID 解析可用于渠道间防串用', () => {
    assert.equal(loginBufferHostAppId(makeLoginBuffer('wx56135c126042c9e7')), 'wx56135c126042c9e7');
    assert.equal(loginBufferHostAppId(makeLoginBuffer('wxd44977328b36e647')), 'wxd44977328b36e647');
    assert.equal(loginBufferHostAppId(''), '');
    assert.equal(loginBufferHostAppId('not-base64-protobuf'), '');
});

test('雷电模拟器：换票据直接产出 loginBuffer，无刷新能力', async () => {
    const buffer = makeLoginBuffer('wx56135c126042c9e7');
    await withFetch(
        async () => response(JSON.stringify({ code: 200, data: buffer })),
        async () => {
            const credential = await getChannel('ldplayer').exchange('code-value', { jar: new CookieJar(), state: 's' });
            assert.equal(credential.loginBuffer, buffer);
            assert.equal(credential.provider, 'ldplayer');
            assert.equal(credential.hostAppId, 'wx56135c126042c9e7');
            assert.equal(credential.refreshToken, '');
            assert.match(credential.openid, /^ld:[0-9a-f]{16}$/);
            assert.equal(getChannel('ldplayer').refresh, undefined);
        },
    );
});

test('雷电模拟器：票据宿主不一致时拒绝，业务码非 200 时拒绝', async () => {
    await withFetch(
        async () => response(JSON.stringify({ code: 200, data: makeLoginBuffer('wxd44977328b36e647') })),
        async () => assert.rejects(
            () => getChannel('ldplayer').exchange('c', { jar: new CookieJar(), state: 's' }),
            /unexpected host app id/,
        ),
    );
    await withFetch(
        async () => response(JSON.stringify({ code: 403, data: '' })),
        async () => assert.rejects(
            () => getChannel('ldplayer').exchange('c', { jar: new CookieJar(), state: 's' }),
            /credential response rejected/,
        ),
    );
});

test('腾讯手游助手：回调 JSON 解析并复用同宿主取票据接口', async () => {
    const buffer = makeLoginBuffer('wxd44977328b36e647');
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push({ url: String(url), init });
            if (String(url).includes('syzs_oauth')) {
                return response(JSON.stringify({
                    openId: 'openid-syzs',
                    accessToken: 'access-syzs',
                    refreshToken: 'refresh-syzs',
                    scope: 'snsapi_login,snsapi_runtime_pcsdk',
                    expireTime: Math.floor(Date.now() / 1000) + 3600,
                }));
            }
            return response(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [buffer] } } } }));
        },
        async () => {
            const credential = await getChannel('gameassist').exchange('wx-code', { jar: new CookieJar(), state: '123' });
            assert.equal(credential.openid, 'openid-syzs');
            assert.equal(credential.refreshToken, 'refresh-syzs');
            assert.equal(credential.hostAppId, 'wxd44977328b36e647');
            assert.equal(credential.provider, 'gameassist');
            assert.ok(credential.expiresIn > 3000 && credential.expiresIn <= 3600);
            assert.match(String(calls[1].url), /pcyyb_get_wx_login_buffer_auth/);
        },
    );
});

test('腾讯手游助手：回调缺少运行时授权时拒绝', async () => {
    await withFetch(
        async () => response(JSON.stringify({ openId: 'o', accessToken: 'a', scope: 'snsapi_login' })),
        async () => assert.rejects(
            () => getChannel('gameassist').exchange('c', { jar: new CookieJar(), state: '1' }),
            /missing snsapi_runtime_pcsdk scope/,
        ),
    );
});

test('service：失效渠道不能创建扫码会话，雷电不能走自动连回', async () => {
    const service = new WxLoginService();
    await assert.rejects(() => service.createQrSession('appstore'), /已被上游关闭/);
    await assert.rejects(() => service.refreshOAuthToken({
        openid: 'o', refreshtoken: 'r', accesstoken: 'a', provider: 'ldplayer',
    }), /一次性票据/);
});

test('service：历史账号（无 provider）按应用宝端点续期，手游助手走 syzs', async () => {
    const service = new WxLoginService();
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push(String(url));
            return response(JSON.stringify({
                code: 0,
                user_info: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 7200 },
            }));
        },
        async () => {
            const legacy = await service.refreshOAuthToken({ openid: 'o', refreshtoken: 'r', accesstoken: 'a' });
            assert.equal(legacy.accesstoken, 'new-access');
            assert.equal(legacy.refreshtoken, 'new-refresh');
            assert.match(calls[0], /pcyyb_refresh_token_auth/);

            calls.length = 0;
            const current = await service.refreshOAuthToken({ openid: 'o', refreshtoken: 'r', accesstoken: 'a', provider: 'gameassist' });
            assert.equal(current.accesstoken, 'new-access');
            assert.match(calls[0], /syzs_refresh_token/);
        },
    );
});
