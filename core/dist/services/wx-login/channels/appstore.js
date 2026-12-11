"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.appstoreChannel = exports.APPSTORE_APP_ID = void 0;
exports.buildOAuthUrl = buildOAuthUrl;
exports.requestLoginBuffer = requestLoginBuffer;
exports.fetchNickname = fetchNickname;
const node_crypto_1 = __importDefault(require("node:crypto"));
const http_1 = require("./http");
const credentials_1 = require("./credentials");
const types_1 = require("./types");
/** 应用宝宿主与小游戏运行时身份；手游助手共用同一套 loginBuffer 签发接口。 */
exports.APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
function buildOAuthUrl(appId, redirectUri, state, extra = {}) {
    const params = new URLSearchParams({
        appid: appId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'snsapi_login,snsapi_runtime_pcsdk',
        state,
        ...extra,
    });
    return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
}
function accessSignature(payload, timestamp, nonce) {
    return node_crypto_1.default.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
}
function cookieHeaderValue(value) {
    return String(value || '').replace(/[\r\n;]/g, '');
}
/**
 * 用 openid + access_token 换 loginBuffer。应用宝与手游助手共用这个接口与签名，
 * 差别只在凭据来源与刷新端点；宿主 AppID 由凭据自身声明的宿主决定。
 */
async function requestLoginBuffer(identity, timeoutMs) {
    const payload = JSON.stringify({
        extInfo: {
            listS: {
                unionid: { value: [identity.openid] },
                user_id: { value: [identity.openid] },
                access_token: { value: [identity.accessToken] },
            },
            listI: { user_type: { value: [0] } },
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(node_crypto_1.default.randomInt(1000, 10000));
    const response = await (0, http_1.httpRequest)(LOGIN_BUFFER_URL, null, {
        method: 'POST',
        body: payload,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': 'pc_yyb_auth',
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': accessSignature(payload, timestamp, nonce),
            'Cookie': `openid=${cookieHeaderValue(identity.openid)}; accesstoken=${cookieHeaderValue(identity.accessToken)}; refreshtoken=${cookieHeaderValue(identity.refreshToken || '')}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new types_1.ChannelExchangeError('appstore', 'login_buffer', `HTTP ${response.status}`);
    }
    let data;
    try {
        data = (0, http_1.parseJson)(response.body);
    }
    catch {
        throw new types_1.ChannelExchangeError('appstore', 'login_buffer', 'invalid JSON response');
    }
    const code = (0, http_1.numericCode)(data?.code);
    if (code !== 0) {
        throw new types_1.ChannelExchangeError('appstore', 'login_buffer', 'credential response rejected', code);
    }
    const source = data || {};
    const snake = source?.ext_info?.list_s?.login_buffer?.value;
    const camel = source?.extInfo?.listS?.loginBuffer?.value;
    const value = (Array.isArray(snake) ? snake[0] : undefined) || (Array.isArray(camel) ? camel[0] : undefined) || '';
    const loginBuffer = typeof value === 'string' ? value.trim() : '';
    if (!loginBuffer)
        throw new types_1.ChannelExchangeError('appstore', 'login_buffer', 'missing login buffer');
    const hostAppId = (0, types_1.loginBufferHostAppId)(loginBuffer);
    if (!hostAppId)
        throw new types_1.ChannelExchangeError('appstore', 'login_buffer', 'unreadable login buffer');
    return { loginBuffer, hostAppId };
}
async function fetchNickname(openid, accessToken, timeoutMs) {
    const timestamp = String(Date.now());
    const nonce = String(node_crypto_1.default.randomInt(0, 10000));
    const requestId = String(node_crypto_1.default.randomInt(1000, 10000));
    const signature = node_crypto_1.default.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    try {
        const response = await (0, http_1.httpRequest)(USER_INFO_URL, null, {
            timeout: timeoutMs,
            headers: {
                'Ual-Access-Access-Token': accessToken,
                'Ual-Access-Login-Type': '2',
                'Ual-Access-Openid': openid,
                'Ual-Access-Businessid': 'pc_yyb',
                'Ual-Access-Guid': 'web',
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Requestid': requestId,
                'Ual-Access-Signature': signature,
                'Ual-Access-Timestamp': timestamp,
            },
        });
        if (response.status < 200 || response.status >= 300)
            return '';
        const data = (0, http_1.parseJson)(response.body);
        for (const key of ['nick_name', 'nickname', 'nickName']) {
            const value = data?.[key];
            if (typeof value === 'string' && value.trim())
                return value.trim();
        }
    }
    catch {
        // 资料查询是 best effort，失败不影响取码。
    }
    return '';
}
function positiveSeconds(value, fallback = DEFAULT_EXPIRES_IN_SECONDS) {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
/**
 * 应用宝渠道：微信 OAuth 回调下发 cookie，再用 openid/access_token 换 loginBuffer。
 * 2026-12-11 实测授权入口 `pcyyb_oauth` 对任何 code 统一返回 403 / -107，
 * 已在 registry 标为失效（下拉置灰、接口拒绝创建任务）。实现保留，便于上游恢复后
 * 只需从 UNAVAILABLE 移除即可重新启用，也作为同宿主渠道的凭据工具被手游助手复用。
 */
exports.appstoreChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '授权入口已被上游关闭',
    hostAppId: exports.APPSTORE_APP_ID,
    canRefresh: true,
    buildOAuth() {
        return buildOAuthUrl(exports.APPSTORE_APP_ID, `${CALLBACK_URL}?login_type=WX`, 'web', {
            fast_login: '1',
            self_redirect: 'true',
        });
    },
    async exchange(code, ctx) {
        const timeout = ctx.timeoutMs ?? 35_000;
        const params = new URLSearchParams({ login_type: 'WX', code, state: 'web' });
        const callback = await (0, http_1.httpRequest)(`${CALLBACK_URL}?${params.toString()}`, ctx.jar, { timeout });
        if (callback.status < 200 || callback.status >= 400) {
            throw new types_1.ChannelExchangeError('appstore', 'oauth_callback', `HTTP ${callback.status}`);
        }
        const host = new URL(YYB_HOST).hostname;
        const openid = ctx.jar.get(host, 'openid') || '';
        const accessToken = ctx.jar.get(host, 'accesstoken') || '';
        if (!openid)
            throw new types_1.ChannelExchangeError('appstore', 'oauth_callback', 'callback did not provide openid');
        if (!accessToken)
            throw new types_1.ChannelExchangeError('appstore', 'oauth_callback', 'callback did not provide access token');
        const refreshToken = ctx.jar.get(host, 'refreshtoken') || '';
        const loginType = ctx.jar.get(host, 'logintype') || 'WX';
        const expiresIn = positiveSeconds(ctx.jar.get(host, 'expires_in'));
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid, accessToken, refreshToken }, timeout);
        const nickname = await fetchNickname(openid, accessToken, timeout);
        return {
            provider: 'appstore',
            openid,
            unionid: '',
            nickname,
            loginBuffer,
            accessToken,
            refreshToken,
            loginType,
            expiresAt: Date.now() + expiresIn * 1000,
            expiresIn,
            observedAt: Date.now(),
            hostAppId,
        };
    },
    async refresh(credential, ctx) {
        if (!credential.refreshToken) {
            throw new types_1.ChannelExchangeError('appstore', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        const previous = {
            openid: credential.openid,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType,
        };
        let tokens = await (0, credentials_1.requestTokenRefresh)(previous, credentials_1.YYB_REFRESH_TOKEN_URL, 'pc_yyb_auth', credentials_1.AUTH_ACCESS_KEY, timeout);
        if (tokens.code === -109) {
            tokens = await (0, credentials_1.requestTokenRefresh)(previous, credentials_1.YYB_CHECK_LOGIN_URL, 'pc_yyb', '', timeout);
        }
        if (tokens.code === -109) {
            tokens = await (0, credentials_1.requestTokenRefresh)(previous, credentials_1.SYZS_CHECK_LOGIN_URL, 'syzslogin', '', timeout);
        }
        if (tokens.code !== 0) {
            throw new types_1.ChannelExchangeError('appstore', 'refresh_token', 'credential response rejected', tokens.code);
        }
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        if (!accessToken)
            throw new types_1.ChannelExchangeError('appstore', 'refresh_token', 'response missing access_token');
        const rotated = {
            ...credential,
            accessToken,
            refreshToken,
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
        };
        if (ctx.onRotated)
            await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
//# sourceMappingURL=appstore.js.map