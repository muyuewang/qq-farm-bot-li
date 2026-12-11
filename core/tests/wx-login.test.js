const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');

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

test('扫码确认走渠道层：应用宝回调取 cookie → 换 loginBuffer → 取昵称', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const responses = [
        reply('{}', [
            'openid=openid-value; Path=/',
            'accesstoken=access-token-value; Path=/',
            'refreshtoken=refresh-token-value; Path=/',
        ]),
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
        const session = {
            channel: 'appstore',
            state: 'web',
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        const result = await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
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

test('失效渠道授权失败转成可操作的中文提示', async () => {
    const originalFetch = global.fetch;
    global.fetch = async () => reply('', [], 403);
    try {
        const session = {
            channel: 'appstore',
            state: 'web',
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };
        await assert.rejects(
            () => new WxLoginService().confirm(session),
            /应用宝扫码授权入口已被上游关闭/,
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});
