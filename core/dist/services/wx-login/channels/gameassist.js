"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.gameassistChannel = void 0;
const http_1 = require("./http");
const appstore_1 = require("./appstore");
const credentials_1 = require("./credentials");
const types_1 = require("./types");
const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同，登录票据接口也共用。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const DEFAULT_EXPIRES_IN_SECONDS = 30 * 86400;
function pick(source, ...keys) {
    if (!source || typeof source !== 'object')
        return '';
    for (const key of keys) {
        const value = source[key];
        if (typeof value === 'string' && value.trim())
            return value.trim();
    }
    return '';
}
function pickNumber(source, ...keys) {
    if (!source || typeof source !== 'object')
        return 0;
    for (const key of keys) {
        const parsed = Number(source[key]);
        if (Number.isFinite(parsed) && parsed > 0)
            return parsed;
    }
    return 0;
}
/** expireTime 可能是绝对时间（秒/毫秒）或相对秒数，统一折算成相对秒。 */
function toRelativeSeconds(value, now) {
    if (!value)
        return 0;
    if (value > 1e12)
        return Math.max(1, Math.round((value - now) / 1000));
    if (value > 1e9)
        return Math.max(1, Math.round(value - now / 1000));
    return Math.round(value);
}
function parseCookieText(raw) {
    const out = new Map();
    for (const piece of String(raw || '').split(';')) {
        const index = piece.indexOf('=');
        if (index <= 0)
            continue;
        out.set(piece.slice(0, index).trim().toLowerCase(), piece.slice(index + 1).trim());
    }
    return out;
}
/** 从页面内联脚本里抠出 document.cookie = "..." 的赋值，兼容单双引号。 */
function cookiesFromHtml(html) {
    const out = new Map();
    const pattern = /document\.cookie\s*=\s*["']([^"']+)["']/g;
    let match;
    while ((match = pattern.exec(html)) !== null) {
        for (const [name, value] of parseCookieText(match[1]))
            out.set(name, value);
    }
    return out;
}
function buildCallbackCredential(source, json, now) {
    const merged = {};
    for (const [key, value] of source)
        merged[key] = value;
    const read = (...keys) => pick(json, ...keys) || pick(merged, ...keys) || '';
    const expiresRaw = pickNumber(json, 'expireTime', 'expires_in', 'expiresIn')
        || Number(pick(merged, 'expiretime', 'expires_in') || 0);
    const expiresIn = toRelativeSeconds(expiresRaw, now) || DEFAULT_EXPIRES_IN_SECONDS;
    return {
        openid: read('openId', 'openid'),
        accessToken: read('accessToken', 'access_token', 'accesstoken'),
        refreshToken: read('refreshToken', 'refresh_token', 'refreshtoken'),
        loginType: read('loginType', 'login_type', 'logintype') || 'WX',
        scope: read('scope'),
        expiresIn,
        expiresAt: now + expiresIn * 1000,
        nickname: read('nickName', 'nickname', 'nick_name'),
    };
}
function assertScope(scope) {
    if (scope && !scope.includes('snsapi_runtime_pcsdk')) {
        // 少了运行时授权只能拿到普通登录态，换 loginBuffer 会被服务端以 10002 拒绝。
        throw new types_1.ChannelExchangeError('gameassist', 'oauth_callback', 'missing snsapi_runtime_pcsdk scope');
    }
}
/** 腾讯手游助手：当前默认且可用的扫码渠道，支持自动连回。 */
exports.gameassistChannel = {
    id: 'gameassist',
    label: '腾讯手游助手',
    description: '微信扫码 · 支持自动连回',
    hostAppId: HOST_APP_ID,
    canRefresh: true,
    buildOAuth() {
        // 该渠道的 state 只接受数字，否则回调页直接报参数错误。
        const state = String(Math.floor(Math.random() * 9e15) + 1e15);
        const redirect = `${CALLBACK_URL}?login_type=wx&domain=1&syzs_prefix=`;
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: redirect,
            response_type: 'code',
            scope: SCOPE,
            state,
            fast_login: '1',
            self_redirect: 'true',
            style: 'black',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
    },
    async exchange(code, ctx) {
        const timeout = ctx.timeoutMs ?? 35_000;
        const params = new URLSearchParams({
            login_type: 'wx',
            domain: '1',
            syzs_prefix: '',
            code,
            state: ctx.state,
        });
        const response = await (0, http_1.httpRequest)(`${CALLBACK_URL}?${params.toString()}`, ctx.jar, { timeout });
        if (response.status < 200 || response.status >= 400) {
            throw new types_1.ChannelExchangeError('gameassist', 'oauth_callback', `HTTP ${response.status}`);
        }
        const text = response.body.toString('utf8');
        let json = null;
        if (text.trim().startsWith('{')) {
            try {
                json = JSON.parse(text);
            }
            catch {
                json = null;
            }
        }
        const fromHtml = json ? new Map() : cookiesFromHtml(text);
        const host = new URL(CALLBACK_URL).hostname;
        const fromJar = ctx.jar.entries(host);
        const credential = buildCallbackCredential(new Map([...fromHtml, ...fromJar]), json, Date.now());
        if (!credential.openid)
            throw new types_1.ChannelExchangeError('gameassist', 'oauth_callback', 'callback did not provide openid');
        if (!credential.accessToken)
            throw new types_1.ChannelExchangeError('gameassist', 'oauth_callback', 'callback did not provide access token');
        assertScope(credential.scope);
        const { loginBuffer, hostAppId } = await (0, appstore_1.requestLoginBuffer)({ openid: credential.openid, accessToken: credential.accessToken, refreshToken: credential.refreshToken }, timeout);
        return {
            provider: 'gameassist',
            openid: credential.openid,
            unionid: '',
            nickname: credential.nickname,
            loginBuffer,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType,
            expiresAt: credential.expiresAt,
            expiresIn: credential.expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { scope: credential.scope },
        };
    },
    async refresh(credential, ctx) {
        if (!credential.refreshToken) {
            throw new types_1.ChannelExchangeError('gameassist', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        let tokens = await (0, credentials_1.requestTokenRefresh)(credential, credentials_1.SYZS_REFRESH_URL, 'syzslogin', '', timeout);
        if (tokens.code === -109) {
            // -109 只是外层包装，check_login 可能拿到真实结论或直接轮换成功。
            tokens = await (0, credentials_1.requestTokenRefresh)(credential, credentials_1.SYZS_CHECK_LOGIN_URL, 'syzslogin', '', timeout);
        }
        if (tokens.code !== 0) {
            throw new types_1.ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', tokens.code);
        }
        // 官方客户端在 syzs 刷新时只推进过期时间并保留原 token。
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        const rotated = {
            ...credential,
            accessToken,
            refreshToken,
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
            providerData: { ...(credential.providerData || {}), refreshBusiness: 'syzslogin' },
        };
        if (ctx.onRotated)
            await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await (0, appstore_1.requestLoginBuffer)({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
//# sourceMappingURL=gameassist.js.map