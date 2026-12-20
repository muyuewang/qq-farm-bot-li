const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 设备身份会落盘；测试用临时文件，不读写真实的 core/data。
process.env.WX_DEVICE_IDENTITY_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'wx-identity-')), 'device-identity.json');

const { getChannel, listChannels, defaultChannel, CHANNELS, isChannelAvailable } = require('../dist/services/wx-login/channels/registry');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { loginBufferHostAppId } = require('../dist/services/wx-login/channels/types');
const { guidActivator, guidRegistrar, newAppStoreGuid, YYB_CLIENT_UA, WEIXIN_REFERER } = require('../dist/services/wx-login/channels/appstore');
const { SYZS_CLIENT_UA } = require('../dist/services/wx-login/channels/gameassist');
const { getDeviceGuid, getDeviceIdentity, getAppstoreDeviceCookies, getGameassistDeviceCookies, resetDeviceIdentityCache } = require('../dist/services/wx-login/channels/device-identity');
const { encodeClientFrame, parseWsUrl } = require('../dist/services/wx-login/channels/ws');
const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');
const { WxLoginService, describeChannelError } = require('../dist/services/wx-login/service');

/** 替换 guid 注册入口为桩，测试不连真实 WebSocket 网关。 */
function stubGuidRegistrar(task) {
    const original = guidRegistrar.current;
    const registered = [];
    guidRegistrar.current = async (guid) => { registered.push(guid); };
    return Promise.resolve(task()).finally(() => { guidRegistrar.current = original; }).then((value) => ({ value, registered }));
}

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

test('渠道注册表：应用宝(默认) → 手游助手 → 雷电', () => {
    assert.deepEqual(listChannels().map(item => item.id), ['appstore', 'gameassist', 'ldplayer']);
    assert.equal(defaultChannel(), 'appstore');
    assert.equal(getChannel().id, 'appstore');
    assert.equal(getChannel('ldplayer').canRefresh, false);
    assert.equal(getChannel('gameassist').canRefresh, true);
    assert.equal(getChannel('appstore').canRefresh, true);
    assert.deepEqual(
        Object.fromEntries(listChannels().map(item => [item.id, item.available])),
        { gameassist: true, ldplayer: true, appstore: true },
    );
    assert.equal(isChannelAvailable('gameassist'), true);
    assert.equal(isChannelAvailable('ldplayer'), true);
    assert.equal(isChannelAvailable('appstore'), true);
    assert.equal(isChannelAvailable('unknown'), false);
    // 显式传未知渠道回落默认，避免旧账号/脏参数把扫码打挂。
    assert.equal(getChannel('unknown').id, 'appstore');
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

test('各渠道 OAuth 参数符合渠道要求', () => {
    const gameassist = getChannel('gameassist').buildOAuth();
    const url = new URL(gameassist.url);
    assert.equal(url.searchParams.get('appid'), 'wxef99873dbfab493c');
    assert.match(url.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
    assert.match(gameassist.state, /^\d+\.\d{14}$/, '手游助手 state 必须是官方数字浮点串');
    assert.match(url.searchParams.get('redirect_uri'), /syzslogin\/syzs_oauth/);
    assert.equal(gameassist.headers['User-Agent'], SYZS_CLIENT_UA);
    assert.equal(gameassist.headers['Referer'], 'https://pc.syzs.qq.com/');
    assert.equal(gameassist.cookies.guid, getDeviceGuid(), '二维码/轮询/回调需带设备 guid Cookie');
    assert.equal(gameassist.cookies.appid, 'wxef99873dbfab493c');
    assert.deepEqual(gameassist.cookies, getGameassistDeviceCookies());

    const ldplayer = new URL(getChannel('ldplayer').buildOAuth().url);
    assert.equal(ldplayer.searchParams.get('appid'), 'wx56135c126042c9e7');
    assert.match(ldplayer.searchParams.get('redirect_uri'), /ldmnq\.com/);
    assert.match(ldplayer.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
});

test('应用宝：OAuth state 为设备 guid，并带整套设备 Cookie', async () => {
    const spec = await getChannel('appstore').buildOAuth();
    const url = new URL(spec.url);
    assert.match(url.hostname, /open\.weixin\.qq\.com$/);
    assert.equal(url.searchParams.get('appid'), 'wxd44977328b36e647');
    assert.match(url.searchParams.get('redirect_uri'), /pcyyb_oauth/);
    assert.equal(url.searchParams.get('state'), getDeviceGuid(), '应用宝扫码 state 必须等于设备 guid');
    assert.equal(spec.state, getDeviceGuid());
    assert.equal(url.searchParams.get('fast_login'), '1');
    assert.equal(url.searchParams.get('self_redirect'), 'true');
    assert.match(url.searchParams.get('href'), /^data:text\/css;base64,/, '二维码页需带官方内嵌样式');
    assert.equal(spec.headers['User-Agent'], YYB_CLIENT_UA);
    assert.deepEqual(spec.cookies, getAppstoreDeviceCookies(), '需携带客户端 qq.com 设备身份 Cookie');
    assert.equal(spec.cookies.guid, spec.state, 'Cookie guid 必须与 state 一致');
    assert.match(spec.cookies.qimei36, /^[0-9a-f]{36}$/, 'qimei36 为本机随机生成的指纹字段');
    assert.equal(spec.cookies.appid, 'wxd44977328b36e647');
    assert.equal(spec.headers['Referer'], 'https://pc.yyb.qq.com/');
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
                // 官方回调是 302 + JSON，不能被跟随到落地页。
                return response(JSON.stringify({
                    openId: 'openid-syzs',
                    accessToken: 'access-syzs',
                    refreshToken: 'refresh-syzs',
                    scope: 'snsapi_login,snsapi_runtime_pcsdk',
                    expireTime: Math.floor(Date.now() / 1000) + 3600,
                }), [], 302);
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
            assert.equal(calls.length, 2, '302 回调不能被跟随到落地页');
            assert.match(String(calls[1].url), /pcyyb_get_wx_login_buffer_auth/);
            const callbackHeaders = calls[0].init.headers;
            assert.equal(callbackHeaders.get('User-Agent'), SYZS_CLIENT_UA);
            assert.equal(callbackHeaders.get('Referer'), 'https://open.weixin.qq.com/');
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

test('service：应用宝扫码会话注入设备 Cookie（state=设备 guid），雷电不能走自动连回', async () => {
    const service = new WxLoginService();
    const originalFetch = global.fetch;
    // 二维码页 + 二维码图片。
    const pageCalls = [];
    global.fetch = async (url, init = {}) => {
        if (String(url).includes('open.weixin.qq.com')) {
            pageCalls.push({ url: String(url), init });
            return response('<img src="https://open.weixin.qq.com/connect/qrcode/uuid-value">', [], 200);
        }
        return response(Buffer.from([0x89, 0x50]), [], 200);
    };
    try {
        const value = await service.createQrSession('appstore');
        const session = value.session;
        assert.equal(session.channel, 'appstore');
        assert.equal(session.state, getDeviceGuid(), '应用宝扫码会话 state 必须是设备 guid');
        const qrPage = pageCalls.find(call => call.url.includes('/connect/qrconnect?'));
        const cookieHeader = qrPage.init.headers.get('Cookie') || '';
        assert.match(cookieHeader, new RegExp(`guid=${getDeviceGuid()}`), '二维码页需带设备 guid Cookie');
        assert.match(cookieHeader, /qimei36=/, '二维码页需带 qimei 设备指纹 Cookie');
        assert.match(cookieHeader, /appid=wxd44977328b36e647/);
        assert.equal(qrPage.init.headers.get('User-Agent'), YYB_CLIENT_UA);
        // 会话 CookieJar 里也保留了身份 Cookie，后续回调尝试会带上。
        assert.equal(session.jar.get('yybadaccess.3g.qq.com', 'guid'), getDeviceGuid());
    }
    finally {
        global.fetch = originalFetch;
    }
    await assert.rejects(() => service.refreshOAuthToken({
        openid: 'o', refreshtoken: 'r', accesstoken: 'a', provider: 'ldplayer',
    }), /一次性票据/);
});

test('guid 注册与 state 校验失败转成可操作的中文提示', () => {
    const channel = getChannel('appstore');
    const noPong = new ChannelExchangeError('appstore', 'guid_register', 'WeChat client GUID registration did not receive pong');
    assert.match(describeChannelError(channel, noPong), /guid 激活未收到网关应答/);
    const badState = new ChannelExchangeError('appstore', 'oauth_callback', 'WeChat authorization state is invalid');
    assert.match(describeChannelError(channel, badState), /状态校验失败，请重新打开二维码/);
});

test('应用宝：回调前建立常驻 guid 激活连接，首轮失败后复用连接重试并收尾关闭', async () => {
    const buffer = makeLoginBuffer('wxd44977328b36e647');
    const guid = getDeviceGuid();
    const original = guidActivator.open;
    const opened = [];
    const pings = [];
    let closes = 0;
    // 订阅连接必须一直保持：网关只在连接存活期间把 guid 视为在线，
    // 收到 PONG 就断会让在线态在几百毫秒内被撤销（同一个 code 时而 302、时而 403/-107）。
    guidActivator.open = async (id) => {
        opened.push(id);
        return {
            alive: () => true,
            ping: async () => { pings.push(id); },
            close: () => { closes += 1; },
        };
    };
    let callbackHits = 0;
    try {
        await withFetch(
            async (url) => {
                const target = String(url);
                if (target.includes('pcyyb_oauth')) {
                    callbackHits += 1;
                    // 首轮 5 种形态全 403/-107，第二轮补 PING 后首个形态成功。
                    if (callbackHits <= 5) {
                        return response(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' }), [], 403);
                    }
                    return response(JSON.stringify({ code: 0, msg: 'RC_SUCCESS' }), [
                        'openid=openid-yyb; Path=/; Domain=qq.com',
                        'accesstoken=access-yyb; Path=/; Domain=qq.com',
                        'refreshtoken=refresh-yyb; Path=/; Domain=qq.com',
                        'logintype=WX; Path=/; Domain=qq.com',
                        'expires_in=7200; Path=/; Domain=qq.com',
                    ], 302);
                }
                if (target.includes('pcyyb_get_user_info')) return response(JSON.stringify({ nick_name: '应用宝昵称' }));
                return response(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [buffer] } } } }));
            },
            async () => {
                const credential = await getChannel('appstore').exchange('real-code', { jar: new CookieJar(), state: guid });
                assert.equal(credential.openid, 'openid-yyb');
                assert.equal(credential.accessToken, 'access-yyb');
                assert.equal(credential.nickname, '应用宝昵称');
                assert.equal(credential.hostAppId, 'wxd44977328b36e647');
                assert.deepEqual(opened, [guid], '整轮交换只建一条常驻激活连接，用同一 guid');
                assert.deepEqual(pings, [guid], '第二轮复用同一条连接补 PING，而不是重建');
                assert.equal(closes, 1, '交换结束后必须关闭订阅连接');
                assert.equal(callbackHits, 6, '第一轮 5 种形态全失败，第二轮首个形态成功');
            },
        );
    }
    finally {
        guidActivator.open = original;
    }
});

test('应用宝：常驻激活连接在探测间隙断开时重建，且全部失败也会关闭连接', async () => {
    const guid = getDeviceGuid();
    const original = guidActivator.open;
    const opened = [];
    const closed = [];
    let alive = true;
    guidActivator.open = async (id) => {
        const index = opened.length;
        opened.push(id);
        return {
            alive: () => alive,
            ping: async () => {
                alive = false;
                throw new Error('WebSocket connection closed');
            },
            close: () => { closed.push(index); },
        };
    };
    let callbackHits = 0;
    try {
        await withFetch(
            async (url) => {
                if (String(url).includes('pcyyb_oauth')) {
                    callbackHits += 1;
                    return response(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' }), [], 403);
                }
                return response(JSON.stringify({ code: 0 }));
            },
            async () => {
                await assert.rejects(
                    () => getChannel('appstore').exchange('real-code', { jar: new CookieJar(), state: guid }),
                    (error) => {
                        assert.equal(error.code, -107, '要带上网关业务码，service 层才能给出准确提示');
                        return true;
                    },
                );
                // 第 1 轮：新建连接后 5 种形态全失败；第 2 轮：复用连接补 PING 失败 → 关闭并重建 → 再 5 种形态。
                assert.deepEqual(opened, [guid, guid], '连接断掉后必须重建');
                assert.equal(callbackHits, 10, '两轮各 5 种形态');
                assert.deepEqual(closed, [0, 1], '重建前关闭旧连接，结束时关闭当前连接');
            },
        );
    }
    finally {
        guidActivator.open = original;
    }
});

test('WebSocket 帧编码与 URL 解析', () => {
    // PING 控制帧：FIN|opcode=0x89，掩码位 + 负载长度，负载已按 RFC 6455 掩码。
    const frame = encodeClientFrame(0x9, Buffer.from('{"guid":"ab"}'));
    assert.equal(frame[0], 0x89);
    assert.equal(frame[1] & 0x80, 0x80, '客户端帧必须带掩码');
    assert.equal(frame[1] & 0x7f, 13);
    assert.equal(frame.length, 2 + 4 + 13);
    // 长负载走 16 位长度扩展。
    const long = encodeClientFrame(0x9, Buffer.alloc(300));
    assert.equal(long[1] & 0x7f, 126);
    assert.equal(long.readUInt16BE(2), 300);
    // URL 解析。subscribe 的 wss 主机是 yybadaccessuse（与 HTTP 的 yybadaccess 不同域）。
    const parsed = parseWsUrl('wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe');
    assert.deepEqual(parsed, { host: 'yybadaccessuse.3g.qq.com', port: 443, path: '/pcyyb/subscribe', tls: true });
    assert.throws(() => parseWsUrl('http://example.com'), /unsupported WebSocket scheme/);
});

test('应用宝 guid 与常量形态', () => {
    assert.match(newAppStoreGuid(), /^[0-9a-f]{32}$/);
    assert.notEqual(newAppStoreGuid(), newAppStoreGuid(), '每次扫码用新 guid');
    assert.equal(YYB_CLIENT_UA, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) YYBAppClient/5.10.8100.6910 Safari/537.36');
    assert.equal(WEIXIN_REFERER, 'https://open.weixin.qq.com/');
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

test('设备身份：首次生成并持久化，重启复用，重新安装换新指纹', () => {
    const file = process.env.WX_DEVICE_IDENTITY_FILE;
    resetDeviceIdentityCache();
    fs.rmSync(file, { force: true });
    const first = getDeviceIdentity();
    assert.match(first.guid, /^[0-9a-f]{32}$/);
    assert.match(first.qimei36, /^[0-9a-f]{36}$/);
    assert.match(first.appstoreClientId, /^[0-9a-f-]{36}$/);
    assert.equal(first.guid, getDeviceGuid());
    assert.equal(fs.existsSync(file), true, '设备身份需落盘到本机数据文件');

    // 模拟重启：清空内存缓存后从文件读回同一份身份。
    resetDeviceIdentityCache();
    assert.deepEqual(getDeviceIdentity(), first);

    // 删除文件模拟全新安装：生成不一样的设备指纹，仓库里没有任何固定值。
    fs.rmSync(file, { force: true });
    resetDeviceIdentityCache();
    const second = getDeviceIdentity();
    assert.notEqual(second.guid, first.guid, '不同安装实例应生成不同 guid');
    assert.notEqual(second.qimei36, first.qimei36);

    // 文件损坏时重新生成，不把残缺身份发到网关。
    fs.writeFileSync(file, '{bad json');
    resetDeviceIdentityCache();
    assert.match(getDeviceIdentity().guid, /^[0-9a-f]{32}$/);
});
