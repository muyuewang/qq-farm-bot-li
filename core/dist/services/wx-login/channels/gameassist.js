"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.gameassistChannel = exports.SYZS_CLIENT_UA = void 0;
const appstore_1 = require("./appstore");
const credentials_1 = require("./credentials");
const types_1 = require("./types");
const callback_probe_1 = require("./callback-probe");
const device_identity_1 = require("./device-identity");
const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同，登录票据接口也共用。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const DEFAULT_EXPIRES_IN_SECONDS = 30 * 86400;
/**
 * 官方手游助手客户端请求头（来自 2026-12-15 手游助手扫码 HAR）。
 * 二维码页与 syzs_oauth 回调都带这串完整 CEF UA，回调 Referer 为微信授权页。
 */
exports.SYZS_CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) SYZSAppClient/6.10.7110.578 Safari/537.36';
const SYZS_QR_REFERER = 'https://pc.syzs.qq.com/';
const SYZS_AUTH_REFERER = 'https://open.weixin.qq.com/';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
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
        // 网关要求 state 为官方形状的数字浮点串（官方 JS：100 * Math.random()），
        // 非数字 state 回调会被直接判参数错误；整数形态也已不再被接受。
        const state = (Math.random() * 100).toFixed(14);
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
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state,
            headers: {
                'User-Agent': exports.SYZS_CLIENT_UA,
                'Referer': SYZS_QR_REFERER,
                'Accept': BROWSER_ACCEPT,
            },
            cookies: (0, device_identity_1.getGameassistDeviceCookies)(),
        };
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
        const callbackUrl = `${CALLBACK_URL}?${params.toString()}`;
        const officialHeaders = {
            'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'upgrade-insecure-requests': '1',
            'User-Agent': exports.SYZS_CLIENT_UA,
            'Accept': BROWSER_ACCEPT,
            'Referer': SYZS_AUTH_REFERER,
            'Accept-Language': 'en-US,en;q=0.9',
            'Sec-Fetch-Site': 'same-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'iframe',
            'Priority': 'u=0, i',
        };
        const host = new URL(CALLBACK_URL).hostname;
        const outcome = await (0, callback_probe_1.probeCallback)('gameassist', callbackUrl, timeout, [
            { name: 'syzs-official', headers: officialHeaders, followRedirects: false },
            {
                name: 'ref-chrome',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/json',
                    'Referer': SYZS_AUTH_REFERER,
                },
                followRedirects: true,
            },
            { name: 'web-minimal', headers: { 'User-Agent': 'Mozilla/5.0' }, followRedirects: true },
            { name: 'syzs-official-follow', headers: officialHeaders, followRedirects: true },
        ], (res, jar) => {
            const text = res.body.toString('utf8');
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
            const fromJar = jar.entries(host);
            const credential = buildCallbackCredential(new Map([...fromHtml, ...fromJar]), json, Date.now());
            if (!credential.openid || !credential.accessToken)
                return null;
            assertScope(credential.scope);
            return credential;
        }, ctx.jar);
        if (!outcome.ok || !outcome.value) {
            // 带上网关业务码：-107 时 service 层会提示导入本机真实设备身份，而不是只报 HTTP 403。
            throw new types_1.ChannelExchangeError('gameassist', 'oauth_callback', `HTTP ${outcome.status}`, outcome.bizCode ?? null);
        }
        const credential = outcome.value;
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