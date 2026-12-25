"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.appstoreChannel = exports.guidActivator = exports.WEIXIN_REFERER = exports.YYB_QR_REFERER = exports.YYB_CLIENT_UA = exports.APPSTORE_APP_ID = void 0;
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
const callback_probe_1 = require("./callback-probe");
const device_identity_1 = require("./device-identity");
/** 应用宝宿主与小游戏运行时身份。 */
exports.APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 桌面应用宝客户端的 WebSocket 激活端点：回调前必须让 guid 处于「在线」状态，否则 OAuth 回调 403/-107。
 *  在线态绑定在这条订阅连接的存活之上——客户端是长连接常驻、周期性 PING，所以这里也要保持连接。
 *  注意 wss 域名是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一个主机；
 *  实测连 yybadaccess 会被网关 404。 */
const SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/**
 * 官方应用宝客户端请求头（来自 2026-12-15 应用宝扫码 HAR）。
 * 二维码页、轮询、OAuth 回调都使用同一串完整 CEF UA；只写短 UA 会让网关回调失败。
 */
exports.YYB_CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) YYBAppClient/5.10.8100.6910 Safari/537.36';
/**
 * 应用宝扫码的 OAuth state 用本机设备 guid（32 位小写十六进制），
 * 且必须与 qq.com Cookie 里的 guid 值一致。2026-12-15 实测：同一 code 携带
 * 设备身份 Cookie 集、state=guid 时 pcyyb_oauth 返回 302 + RC_SUCCESS；
 * 缺 Cookie 或 state 对不上都会被判 403 -107 RC_NO_AUTH_ERR。
 */
/** 官方二维码 iframe 从应用宝个人页发起，回调则从微信授权页发起。 */
exports.YYB_QR_REFERER = 'https://pc.yyb.qq.com/';
exports.WEIXIN_REFERER = 'https://open.weixin.qq.com/';
/** 官方二维码页内嵌样式：隐藏标题与状态栏，纯展示用，不参与授权。 */
const QR_EMBED_HREF = 'data:text/css;base64,' + Buffer.from('\n.impowerBox .qrcode {width: 160px;margin-top:25px}\n' +
    '.impowerBox .title {display: none;}\n' +
    '.impowerBox .info {width: 206px;}\n' +
    '.status_icon {display: none}\n' +
    '.impowerBox .status {text-align: center;}\n' +
    '.js_quick_login {margin-top: 20px}\n').toString('base64');
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
const GUID_REGISTER_TIMEOUT_MS = 12_000;
/** 回调前现场激活的超时：只在扫码确认后同步等待，不能把面板卡太久。 */
const GUID_ACTIVATE_TIMEOUT_MS = 5_000;
/** 回调探测轮数：每轮前补一次激活（复用同一条订阅连接），首轮失败再补一轮。 */
const OAUTH_CALLBACK_ROUNDS = 2;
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
/** 可注入的 guid 激活入口：运行时走真实 WebSocket 长连接，测试里替换成桩。 */
exports.guidActivator = {
    open: async (guid, timeoutMs) => {
        const timeout = timeoutMs ?? GUID_ACTIVATE_TIMEOUT_MS;
        const session = await (0, ws_1.wsOpenPing)(SUBSCRIBE_URL, JSON.stringify({ guid, type: 2 }), timeout);
        return {
            alive: () => session.alive(),
            ping: async (ms) => {
                await session.ping(ms ?? timeout);
            },
            close: () => session.close(),
        };
    },
};
/**
 * 回调前现场激活 guid，并把订阅连接保持到整轮交换结束：
 * 已有存活连接就复用（补一帧 PING 刷新在线态），连接断了就重建。
 * 激活是 best-effort：失败只记日志并返回 null，让回调把网关真实状态带回来。
 */
async function ensureGuidActivation(guid, current) {
    const discard = () => {
        try {
            current?.close();
        }
        catch {
            // 连接可能已经断了，忽略关闭错误。
        }
    };
    if (current && current.alive()) {
        try {
            await current.ping(GUID_ACTIVATE_TIMEOUT_MS);
            console.warn('[wx-login-diag] guid_activate ok', { guid: guid.slice(0, 8), reused: true });
            return current;
        }
        catch {
            // 连接在探测间隙被网关断开：丢弃后重建一条。
            discard();
        }
    }
    else {
        discard();
    }
    try {
        const activation = await exports.guidActivator.open(guid, GUID_ACTIVATE_TIMEOUT_MS);
        console.warn('[wx-login-diag] guid_activate ok', { guid: guid.slice(0, 8), reused: false });
        return activation;
    }
    catch (error) {
        console.warn('[wx-login-diag] guid_activate failed', {
            guid: guid.slice(0, 8),
            error: String(error?.message || error).slice(0, 160),
        });
        return null;
    }
}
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
 * 应用宝渠道：二维码页、轮询与 OAuth 回调全程携带官方桌面客户端 qq.com 设备 Cookie，
 * OAuth state 固定为设备 guid（与 Cookie guid 一致）；换 buffer、刷新与手游助手共用同一套接口。
 * OAuth 网关同时校验：设备 Cookie 身份（guid/qimei/appid 等）、客户端 UA、微信 Referer。
 */
exports.appstoreChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    hostAppId: exports.APPSTORE_APP_ID,
    canRefresh: true,
    async buildOAuth() {
        // state 用本机设备 guid：与 qq.com Cookie 里的 guid 同源，必须一致。
        const guid = (0, device_identity_1.getDeviceGuid)();
        const params = new URLSearchParams({
            appid: exports.APPSTORE_APP_ID,
            fast_login: '1',
            href: QR_EMBED_HREF,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            self_redirect: 'true',
            state: guid,
        });
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state: guid,
            headers: {
                'User-Agent': exports.YYB_CLIENT_UA,
                'Referer': exports.YYB_QR_REFERER,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            },
            cookies: (0, device_identity_1.getAppstoreDeviceCookies)(),
        };
    },
    async exchange(code, ctx) {
        const timeout = ctx.timeoutMs ?? 35_000;
        const guid = ctx.state;
        const host = new URL(YYB_HOST).hostname;
        const params = new URLSearchParams({ login_type: 'WX', code, state: guid });
        const callbackUrl = `${CALLBACK_URL}?${params.toString()}`;
        // 与官方 HAR 回调请求逐项一致（无 Ual-Access-* 请求头，身份靠 qq.com Cookie）。
        const officialHeaders = {
            'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'upgrade-insecure-requests': '1',
            'User-Agent': exports.YYB_CLIENT_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            'Referer': exports.WEIXIN_REFERER,
            'Accept-Language': 'en-US,en;q=0.9',
            'Sec-Fetch-Site': 'same-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'iframe',
            'Priority': 'u=0, i',
        };
        const paramsNoState = new URLSearchParams({ login_type: 'WX', code });
        // 默认用官方客户端形态（302 直接读 JSON/Cookie）；失败后依次尝试纯 Web 形态。
        const attempts = [
            { name: 'app-official', headers: officialHeaders, followRedirects: false },
            { name: 'web-minimal', headers: { 'User-Agent': 'Mozilla/5.0' }, followRedirects: true },
            {
                name: 'web-referer',
                headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': exports.WEIXIN_REFERER },
                followRedirects: true,
            },
            { name: 'app-official-follow', headers: officialHeaders, followRedirects: true },
            {
                name: 'web-no-state',
                url: `${CALLBACK_URL}?${paramsNoState.toString()}`,
                headers: { 'User-Agent': 'Mozilla/5.0' },
                followRedirects: true,
            },
        ];
        const readCredential = (_res, jar) => {
            const openid = jar.get(host, 'openid') || '';
            const accessToken = jar.get(host, 'accesstoken') || '';
            if (!openid || !accessToken)
                return null;
            return {
                openid,
                accessToken,
                refreshToken: jar.get(host, 'refreshtoken') || '',
                loginType: jar.get(host, 'logintype') || 'WX',
                expiresIn: positiveSeconds(jar.get(host, 'expires_in')),
            };
        };
        // 回调前现场激活 guid 并一直持有订阅连接：网关只在连接存活期间把 guid 视为在线，
        // 因此激活必须紧贴回调，且整轮探测期间不能让连接断开；结束后再关闭。
        let outcome = null;
        let activation = null;
        try {
            for (let round = 0; round < OAUTH_CALLBACK_ROUNDS; round += 1) {
                activation = await ensureGuidActivation(guid, activation);
                outcome = await (0, callback_probe_1.probeCallback)('appstore', callbackUrl, timeout, attempts, readCredential, ctx.jar);
                if (outcome.ok && outcome.value)
                    break;
                console.warn('[wx-login-diag] oauth_callback round failed', {
                    round,
                    status: outcome.status,
                    activated: Boolean(activation),
                });
            }
        }
        finally {
            activation?.close();
        }
        if (!outcome || !outcome.ok || !outcome.value) {
            // 带上网关业务码：-107 时 service 层会提示导入本机真实设备身份，而不是只报 HTTP 403。
            throw new types_1.ChannelExchangeError('appstore', 'oauth_callback', `HTTP ${outcome ? outcome.status : 0}`, outcome?.bizCode ?? null);
        }
        const { openid, accessToken, refreshToken, loginType, expiresIn } = outcome.value;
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