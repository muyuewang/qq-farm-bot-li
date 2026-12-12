"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.appstoreChannel = exports.guidRegistrar = exports.WEIXIN_REFERER = exports.YYB_CLIENT_UA = exports.APPSTORE_APP_ID = void 0;
exports.newAppStoreGuid = newAppStoreGuid;
exports.registerAppStoreGuid = registerAppStoreGuid;
exports.buildOAuthUrl = buildOAuthUrl;
exports.requestLoginBuffer = requestLoginBuffer;
exports.fetchNickname = fetchNickname;
const node_crypto_1 = __importDefault(require("node:crypto"));
const http_1 = require("./http");
const credentials_1 = require("./credentials");
const types_1 = require("./types");
const ws_1 = require("./ws");
/** 应用宝宿主与小游戏运行时身份。 */
exports.APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 桌面应用宝客户端的 WebSocket 激活端点：扫码前必须先注册 guid，否则 OAuth 回调 403。
 *  注意 wss 域名是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一个主机；
 *  实测连 yybadaccess 会被网关 404。 */
const SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/** 官方客户端身份与回调页来源，OAuth 网关同时校验这两项。 */
exports.YYB_CLIENT_UA = 'YYBAppClient/5.10.8200.6949';
exports.WEIXIN_REFERER = 'https://open.weixin.qq.com/';
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
const GUID_REGISTER_TIMEOUT_MS = 12_000;
/** 32 位小写十六进制 guid，与桌面客户端形态一致。 */
function newAppStoreGuid() {
    return node_crypto_1.default.randomBytes(16).toString('hex');
}
/**
 * 通过 subscribe 网关注册 guid：TLS WebSocket 发 PING 控制帧
 * （负载 {"guid":"<guid>","type":2}），收到 PONG 才算激活。
 * 未注册的 guid 在 OAuth 回调会被网关直接拒绝（403 / -107）。
 */
async function registerAppStoreGuid(guid, timeoutMs = GUID_REGISTER_TIMEOUT_MS) {
    const payload = JSON.stringify({ guid, type: 2 });
    try {
        await (0, ws_1.wsPing)(SUBSCRIBE_URL, payload, timeoutMs);
    }
    catch (error) {
        // 归一成可归类文案；service 层会把「未收到 PONG」转成可操作的中文提示。
        const reason = /timed out|timeout/i.test(String(error?.message || error))
            ? 'WeChat client GUID registration did not receive pong'
            : `WeChat client GUID registration failed: ${String(error?.message || error).slice(0, 120)}`;
        throw new types_1.ChannelExchangeError('appstore', 'guid_register', reason);
    }
}
/** 可注入的 guid 注册入口：运行时走真实 WebSocket，测试里替换成桩。 */
exports.guidRegistrar = {
    current: (guid, timeoutMs) => registerAppStoreGuid(guid, timeoutMs),
};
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
async function fetchNickname(openid, accessToken, guid, timeoutMs) {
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
                'Ual-Access-Guid': guid || 'web',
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
 * 应用宝渠道：先经 subscribe 网关注册 32 位 guid，guid 同时充当 OAuth state
 * 并在回调时作为 Cookie 携带；换 buffer、刷新与手游助手共用同一套接口。
 * OAuth 网关同时校验：guid 已注册、state/Cookie guid 一致、客户端 UA、微信 Referer。
 */
exports.appstoreChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    hostAppId: exports.APPSTORE_APP_ID,
    canRefresh: true,
    async buildOAuth() {
        const guid = newAppStoreGuid();
        await exports.guidRegistrar.current(guid);
        const params = new URLSearchParams({
            appid: exports.APPSTORE_APP_ID,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state: guid };
    },
    async exchange(code, ctx) {
        const timeout = ctx.timeoutMs ?? 35_000;
        const guid = ctx.state;
        const host = new URL(YYB_HOST).hostname;
        // state 与 Cookie: guid 必须一致，回调前把 guid 写进会话 cookie。
        ctx.jar.set(host, 'guid', guid);
        const params = new URLSearchParams({ login_type: 'WX', code, state: guid });
        const callback = await (0, http_1.httpRequest)(`${CALLBACK_URL}?${params.toString()}`, ctx.jar, {
            timeout,
            headers: {
                'User-Agent': exports.YYB_CLIENT_UA,
                'Referer': exports.WEIXIN_REFERER,
                'Ual-Access-Guid': guid,
            },
        });
        if (callback.status < 200 || callback.status >= 400) {
            throw new types_1.ChannelExchangeError('appstore', 'oauth_callback', `HTTP ${callback.status}`);
        }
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
        const nickname = await fetchNickname(openid, accessToken, guid, timeout);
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
            providerData: { guid },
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