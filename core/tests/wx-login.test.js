const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 设备身份会落盘；测试用临时文件，不读写真实的 core/data。
process.env.WX_DEVICE_IDENTITY_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'wx-identity-')), 'device-identity.json');

const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { YYB_CLIENT_UA } = require('../dist/services/wx-login/channels/appstore');
const { getAppstoreDeviceCookies, getDeviceGuid, seedDeviceCookies } = require('../dist/services/wx-login/channels/device-identity');

/** loginBuffer 是 base64 protobuf，field 3 声明宿主 AppID。 */
function makeLoginBuffer(hostAppId = 'wxd44977328b36e647') {
    const id = Buffer.from(hostAppId, 'utf8');
    return Buffer.concat([Buffer.from([0x1a, id.length]), id]).toString('base64');
}

function reply(body, setCookies = [], status = 200) {
    return {
        status,
        headers: {
            get: (name) => (String(name).toLowerCase() === 'set-cookie' ? (setCookies[0] || null) : null),
            getSetCookie: () => setCookies,
        },
        arrayBuffer: async () => Buffer.from(body),
    };
}

test('扫码确认走渠道层：应用宝会话回调取 cookie → 换 loginBuffer → 取昵称', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const guid = getDeviceGuid();
    const responses = [
        reply('{"code":0,"msg":"RC_SUCCESS"}', [
            'openid=openid-value; Path=/; Domain=.qq.com',
            'accesstoken=access-token-value; Path=/; Domain=.qq.com',
            'refreshtoken=refresh-token-value; Path=/; Domain=.qq.com',
        ], 302),
        reply(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [makeLoginBuffer()] } } } })),
        reply(JSON.stringify({ code: 0, nick_name: 'wechat-nickname', head_img_url: 'https://example.test/avatar.jpg' })),
    ];

    global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        const next = responses.shift();
        assert.notEqual(next, undefined);
        return next;
    };

    try {
        const jar = new CookieJar();
        seedDeviceCookies(jar, getAppstoreDeviceCookies());
        const session = {
            channel: 'appstore',
            state: guid,
            jar,
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        const result = await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
        // OAuth 网关校验：桌面客户端 UA、微信 Referer、state=设备 guid、qq.com 设备 Cookie 全套；
        // 不额外发 Ual-Access-* 请求头（官方 HAR 回调请求里也没有）。
        const callbackHeaders = calls[0].init.headers;
        const callbackCookie = callbackHeaders.get('Cookie') || '';
        assert.equal(callbackHeaders.get('User-Agent'), YYB_CLIENT_UA);
        assert.equal(callbackHeaders.get('Referer'), 'https://open.weixin.qq.com/');
        assert.equal(callbackHeaders.get('Sec-Fetch-Dest'), 'iframe');
        assert.equal(callbackHeaders.get('Ual-Access-Guid'), null);
        assert.match(callbackCookie, new RegExp(`guid=${getDeviceGuid()}`));
        assert.match(callbackCookie, /qimei36=/);
        assert.match(callbackCookie, /_qimei_fingerprint=/);
        assert.match(callbackCookie, /appid=wxd44977328b36e647/);
        assert.match(callbackCookie, /androws_version=5\.10\.8100\.6910/);
        assert.match(String(calls[0].url), new RegExp(`[?&]state=${guid}$`));
        // guid 随凭据留痕，供账号审计与风控。
        assert.equal(session.providerData?.guid, guid);
        assert.equal(session.nickname, 'wechat-nickname');
        assert.equal(session.refreshtoken, 'refresh-token-value');
        assert.equal(result.credential.wxLoginProvider, 'appstore');
        assert.equal(result.credential.loginBuffer, session.loginBuffer);
        const infoHeaders = calls[2].init.headers;
        const timestamp = infoHeaders.get('Ual-Access-Timestamp');
        const nonce = infoHeaders.get('Ual-Access-Nonce');
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
        assert.equal(infoHeaders.get('Ual-Access-Openid'), 'openid-value');
        assert.equal(
            infoHeaders.get('Ual-Access-Signature'),
            crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'),
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('轮询走 lp 域名，带官方 last 参数与渠道请求头', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const bodies = [
        "window.wx_errcode=408;window.wx_code='';",
        "window.wx_errcode=404;window.wx_code='';",
        "window.wx_errcode=405;window.wx_code='wx-code';",
    ];
    global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        return reply(bodies.shift());
    };
    try {
        const session = {
            channel: 'appstore',
            state: 'c'.repeat(32),
            jar: new CookieJar(),
            uuid: 'uuid-value',
            requestHeaders: { 'User-Agent': YYB_CLIENT_UA, 'Referer': 'https://pc.syzs.qq.com/' },
        };
        const service = new WxLoginService();
        assert.equal(await service.poll(session), 'waiting');
        assert.equal(await service.poll(session), 'scanned');
        assert.equal(await service.poll(session), 'authorized');
        assert.equal(session.oauthCode, 'wx-code');
        assert.equal(new URL(calls[0].url).host, 'lp.open.weixin.qq.com');
        assert.equal(new URL(calls[0].url).searchParams.has('last'), false);
        assert.equal(new URL(calls[1].url).searchParams.has('last'), false, '408 等待态不能带 last');
        assert.equal(new URL(calls[2].url).searchParams.get('last'), '404');
        assert.equal(calls[2].init.headers.get('User-Agent'), YYB_CLIENT_UA);
        assert.equal(calls[2].init.headers.get('Referer'), 'https://open.weixin.qq.com/');
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('授权回调 403 转成可操作的中文提示', async () => {
    const originalFetch = global.fetch;
    global.fetch = async () => reply('', [], 403);
    try {
        const session = {
            channel: 'appstore',
            state: 'b'.repeat(32),
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };
        await assert.rejects(
            () => new WxLoginService().confirm(session),
            /应用宝微信授权回调失败（HTTP 403）/,
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('授权回调 403 / -107 转成「导入本机设备身份」的可操作提示', async () => {
    const originalFetch = global.fetch;
    // 网关真实回包：403 + RC_NO_AUTH_ERR（随机/未导入的设备身份会被这样拒绝）。
    global.fetch = async () => reply('{"code":-107,"msg":"RC_NO_AUTH_ERR","user_info":null,"ext_info":null}', [], 403);
    try {
        for (const channel of ['appstore', 'gameassist']) {
            const session = {
                channel,
                state: 'b'.repeat(32),
                jar: new CookieJar(),
                uuid: 'uuid',
                oauthCode: 'oauth-code',
            };
            await assert.rejects(
                () => new WxLoginService().confirm(session),
                (error) => {
                    assert.match(error.message, /-107/);
                    assert.match(error.message, /wx-import-identity\.cjs/);
                    assert.doesNotMatch(error.message, /HTTP 403/, '不应再只报笼统的 HTTP 403');
                    return true;
                },
            );
        }
    }
    finally {
        global.fetch = originalFetch;
    }
});
