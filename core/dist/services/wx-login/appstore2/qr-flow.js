"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.APPSTORE2_CLIENT_UA = exports.APPSTORE2_CHECK_LOGIN_URL = exports.APPSTORE2_REFRESH_TOKEN_URL = exports.APPSTORE2_USER_INFO_URL = exports.APPSTORE2_LOGIN_BUFFER_URL = exports.APPSTORE2_CALLBACK_URL = exports.APPSTORE2_QR_POLL_URL = exports.APPSTORE2_QR_IMAGE_BASE = exports.APPSTORE2_QR_CONNECT_URL = exports.APPSTORE2_OAUTH_APP_ID = void 0;
exports.appstore2Request = appstore2Request;
exports.createAppstore2QrSession = createAppstore2QrSession;
exports.pollAppstore2Session = pollAppstore2Session;
exports.exchangeAppstore2LoginBuffer = exchangeAppstore2LoginBuffer;
exports.fetchAppstore2Nickname = fetchAppstore2Nickname;
exports.createAppstore2LoginStrategy = createAppstore2LoginStrategy;
exports.refreshAppstore2OAuthToken = refreshAppstore2OAuthToken;
exports.refreshAppstore2TokensOnly = refreshAppstore2TokensOnly;
exports.refreshAppstore2Credential = refreshAppstore2Credential;
const node_crypto_1 = __importDefault(require("node:crypto"));
const http_1 = require("../channels/http");
const types_1 = require("../channels/types");
const native_protocol_1 = require("./native-protocol");
const qr_registration_1 = require("./qr-registration");
const { credentialResponseError } = require('../credential-errors');
/**
 * 应用宝2扫码授权流程。
 *
 * 每次扫码向 subscribe 注册独立 guid，注册连接保持到 OAuth 回调结束；
 * callback 只消费一次，换 loginBuffer 失败时保留回调 Cookie 以续接票据，
 * 绝不重放已消费的一次性 OAuth code。
 */
exports.APPSTORE2_OAUTH_APP_ID = 'wxd44977328b36e647';
exports.APPSTORE2_QR_CONNECT_URL = 'https://open.weixin.qq.com/connect/qrconnect';
exports.APPSTORE2_QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
exports.APPSTORE2_QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
exports.APPSTORE2_CALLBACK_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth';
exports.APPSTORE2_LOGIN_BUFFER_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth';
exports.APPSTORE2_USER_INFO_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info';
exports.APPSTORE2_REFRESH_TOKEN_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth';
exports.APPSTORE2_CHECK_LOGIN_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_check_login';
exports.APPSTORE2_CLIENT_UA = 'YYBAppClient/5.10.8200.6949';
const YYB_CLIENT_UA = exports.APPSTORE2_CLIENT_UA;
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS = 7200;
const MAX_REDIRECTS = 5;
const DEFAULT_REQUEST_TIMEOUT_MS = 35_000;
function cookieHeader(cookies) {
    return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}
function storeCookies(cookies, headers) {
    const extended = headers;
    const values = typeof extended.getSetCookie === 'function'
        ? extended.getSetCookie()
        : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
    for (const raw of values) {
        const pair = String(raw || '').split(';', 1)[0].trim();
        const separator = pair.indexOf('=');
        if (separator <= 0)
            continue;
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim().replace(/^"([^"]*)"$/, '$1');
        cookies.set(name, value);
    }
}
/**
 * 应用宝2独立请求助手：允许扫码页/轮询共享 Cookie，限制跨站跳转；
 * 回调可以用 manual 模式读取 302 上的 Set-Cookie，而不访问落地页。
 */
async function appstore2Request(url, cookies, init = {}, timeoutMs = init.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        let currentUrl = url;
        let method = init.method || 'GET';
        let body = init.body;
        for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
            const headers = new Headers(init.headers);
            if (!headers.has('User-Agent'))
                headers.set('User-Agent', 'Mozilla/5.0');
            if (cookies.size && !headers.has('Cookie'))
                headers.set('Cookie', cookieHeader(cookies));
            const response = await fetch(currentUrl, {
                method,
                body: body,
                headers,
                redirect: 'manual',
                signal: controller.signal,
            });
            storeCookies(cookies, response.headers);
            const location = response.headers.get('location');
            if (init.redirect === 'manual'
                || response.status < 300
                || response.status >= 400
                || !location) {
                return {
                    status: response.status,
                    body: Buffer.from(await response.arrayBuffer()),
                    headers: response.headers,
                    url: currentUrl,
                };
            }
            const next = new URL(location, currentUrl);
            if (next.origin !== new URL(currentUrl).origin) {
                throw new Error('微信登录请求发生跨站跳转，请重新获取二维码');
            }
            currentUrl = next.toString();
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
        }
        throw new Error('Too many redirects while contacting WeChat');
    }
    finally {
        clearTimeout(timer);
    }
}
function positiveSeconds(value, fallback = DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS) {
    const seconds = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : fallback;
}
function pickLoginBuffer(data) {
    const snake = data?.ext_info?.list_s?.login_buffer?.value;
    const camel = data?.extInfo?.listS?.loginBuffer?.value;
    const value = (Array.isArray(snake) ? snake[0] : undefined)
        || (Array.isArray(camel) ? camel[0] : undefined)
        || '';
    return typeof value === 'string' ? value.trim() : '';
}
function ualSignedHeaders(payload, now, business = 'pc_yyb_auth', accessKey = LOGIN_BUFFER_ACCESS_KEY) {
    const timestamp = String(now());
    const nonce = String(node_crypto_1.default.randomInt(1000, 10_000));
    const signature = node_crypto_1.default.createHash('md5')
        .update(`${payload}${timestamp}${accessKey}${nonce}`)
        .digest('hex');
    return {
        'Content-Type': 'application/json',
        'Ual-Access-Businessid': business,
        'Ual-Access-Timestamp': timestamp,
        'Ual-Access-Nonce': nonce,
        'Ual-Access-Signature': signature,
    };
}
async function createAppstore2QrSession(registerQr = () => (0, qr_registration_1.registerQrSession)()) {
    const registration = await registerQr();
    try {
        const guid = registration.guid;
        const cookies = new Map();
        const params = new URLSearchParams({
            appid: exports.APPSTORE2_OAUTH_APP_ID,
            redirect_uri: `${exports.APPSTORE2_CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        const page = await appstore2Request(`${exports.APPSTORE2_QR_CONNECT_URL}?${params}`, cookies);
        if (page.status < 200 || page.status >= 300) {
            throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        }
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid)
            throw new Error('Unable to parse the WeChat QR session');
        const qr = await appstore2Request(`${exports.APPSTORE2_QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies);
        if (qr.status < 200 || qr.status >= 300) {
            throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        }
        const session = {
            channel: 'appstore2',
            state: guid,
            jar: new http_1.CookieJar(),
            cookies,
            uuid,
            guid,
            registration,
        };
        (0, qr_registration_1.assertRegistration)(session);
        return { session, qr: qr.body };
    }
    catch (error) {
        registration.release();
        throw error;
    }
}
async function pollAppstore2Session(session) {
    if (session.oauthCode || session.oauthCallbackComplete)
        return 'authorized';
    (0, qr_registration_1.assertRegistration)(session);
    const params = new URLSearchParams({
        uuid: String(session.uuid || ''),
        _: String(Date.now()),
    });
    const response = await appstore2Request(`${exports.APPSTORE2_QR_POLL_URL}?${params}`, session.cookies || new Map());
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
    }
    const body = response.body.toString('utf8');
    const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
    if (errcode === '408')
        return 'waiting';
    if (errcode === '404')
        return 'scanned';
    if (errcode === '403')
        return 'cancelled';
    if (errcode === '402')
        return 'expired';
    if (errcode === '405') {
        const code = /wx_code\s*=\s*["']([^"']+)["']/.exec(body)?.[1];
        if (!code)
            throw new Error('WeChat authorization response did not include a code');
        session.oauthCode = code;
        return 'authorized';
    }
    throw new Error('Unrecognized WeChat QR polling response');
}
async function exchangeAppstore2LoginBuffer(session, options = {}) {
    const now = options.now || Date.now;
    const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    if (session.loginBuffer && session.openid) {
        return { openid: session.openid, loginBuffer: session.loginBuffer };
    }
    if (!session.oauthCallbackComplete) {
        if (session.oauthCallbackAttempted || !/^[a-f0-9]{32}$/.test(session.guid || '')) {
            throw Object.assign(new Error('扫码授权会话已失效，请重新获取二维码'), {
                wxStage: 'oauth_callback',
            });
        }
        if (!session.oauthCode)
            throw new Error('Waiting for scan authorization');
        (0, qr_registration_1.assertRegistration)(session);
        session.oauthCallbackAttempted = true;
        const guid = session.guid;
        const params = new URLSearchParams({
            login_type: 'WX',
            code: session.oauthCode,
            state: guid,
        });
        // OAuth code 单次有效：请求一旦开始就清掉内存值，失败也只能从回调 Cookie 续接。
        session.oauthCode = undefined;
        const callbackCookies = new Map([['guid', guid]]);
        let callback;
        try {
            callback = await appstore2Request(`${exports.APPSTORE2_CALLBACK_URL}?${params}`, callbackCookies, {
                redirect: 'manual',
                headers: {
                    'User-Agent': YYB_CLIENT_UA,
                    'Referer': `${new URL(exports.APPSTORE2_QR_CONNECT_URL).origin}/`,
                    'Ual-Access-Guid': guid,
                },
            }, timeoutMs);
        }
        catch {
            throw Object.assign(new Error('微信授权兑换网络异常，请重新获取二维码'), {
                wxStage: 'oauth_callback',
            });
        }
        finally {
            session.registration?.release();
        }
        const openid = callbackCookies.get('openid');
        const accessToken = callbackCookies.get('accesstoken');
        if (callback.status < 200 || callback.status >= 400 || !openid || !accessToken) {
            let upstreamCode;
            try {
                const parsed = JSON.parse(callback.body.toString('utf8'));
                const code = parsed?.code;
                if (Number.isInteger(code) && Math.abs(code) <= 999_999)
                    upstreamCode = code;
            }
            catch {
                // 错误对象绝不复述上游响应正文或 Cookie。
            }
            throw Object.assign(new Error(callback.status >= 400
                ? `微信授权兑换失败（HTTP ${callback.status}），请重新获取二维码并在微信内确认`
                : '微信授权兑换未返回凭据，请重新获取二维码并在微信内确认'), {
                wxStage: 'oauth_callback',
                wxCode: callback.status,
                upstreamCode,
            });
        }
        session.cookies = callbackCookies;
        session.openid = openid;
        session.accessToken = accessToken;
        session.refreshToken = callbackCookies.get('refreshtoken') || '';
        session.loginType = callbackCookies.get('logintype') || 'WX';
        session.expiresIn = positiveSeconds(callbackCookies.get('expires_in'));
        session.expiresAt = now() + session.expiresIn * 1000;
        session.observedAt = now();
        session.oauthCallbackComplete = true;
    }
    const openid = String(session.openid || '');
    const accessToken = String(session.accessToken || '');
    if (!openid || !accessToken) {
        throw Object.assign(new Error('微信授权兑换未返回凭据，请重新获取二维码并在微信内确认'), {
            wxStage: 'oauth_callback',
        });
    }
    const refreshToken = session.refreshToken || '';
    const loginType = session.loginType || 'WX';
    const expiresIn = positiveSeconds(session.expiresIn);
    const expiresAt = Number(session.expiresAt) || now() + expiresIn * 1000;
    const payload = JSON.stringify({
        extInfo: {
            listS: {
                unionid: { value: [openid] },
                user_id: { value: [openid] },
                access_token: { value: [accessToken] },
            },
            listI: { user_type: { value: [0] } },
        },
    });
    const response = await appstore2Request(exports.APPSTORE2_LOGIN_BUFFER_URL, session.cookies || new Map(), {
        method: 'POST',
        body: payload,
        headers: ualSignedHeaders(payload, now),
    }, timeoutMs);
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`);
    }
    let data;
    try {
        data = JSON.parse(response.body.toString('utf8'));
    }
    catch {
        throw new Error('Unable to parse WeChat login buffer response');
    }
    const loginBuffer = (0, http_1.numericCode)(data?.code) === 0 ? pickLoginBuffer(data) : '';
    if (!loginBuffer)
        throw credentialResponseError('login_buffer', data);
    session.cookies?.clear();
    session.openid = openid;
    session.accessToken = accessToken;
    session.refreshToken = refreshToken;
    session.loginType = loginType;
    session.expiresIn = expiresIn;
    session.expiresAt = expiresAt;
    session.observedAt = now();
    session.loginBuffer = loginBuffer;
    session.hostAppId = (0, types_1.loginBufferHostAppId)(loginBuffer);
    return { openid, loginBuffer };
}
async function fetchAppstore2Nickname(session, timeoutMs = 4000, now = Date.now) {
    const openid = String(session.openid || '');
    const accessToken = String(session.accessToken || '');
    if (!openid || !accessToken)
        return '';
    const timestamp = String(now());
    const nonce = String(node_crypto_1.default.randomInt(1000, 10_000));
    const requestId = String(node_crypto_1.default.randomInt(1000, 10_000));
    // pcyyb_get_user_info 的签名 key 为空：md5(timestamp + nonce)。
    const signature = node_crypto_1.default.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    try {
        const response = await appstore2Request(exports.APPSTORE2_USER_INFO_URL, new Map(), {
            headers: {
                'Ual-Access-Access-Token': accessToken,
                'Ual-Access-Login-Type': '2',
                'Ual-Access-Openid': openid,
                'Ual-Access-Businessid': 'pc_yyb',
                'Ual-Access-Guid': session.guid || 'web',
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Requestid': requestId,
                'Ual-Access-Signature': signature,
                'Ual-Access-Timestamp': timestamp,
            },
        }, timeoutMs);
        if (response.status < 200 || response.status >= 300)
            return '';
        const data = JSON.parse(response.body.toString('utf8'));
        for (const key of ['nick_name', 'nickname', 'nickName']) {
            const value = data?.[key];
            if (typeof value === 'string' && value.trim())
                return value.trim().slice(0, 64);
        }
    }
    catch {
        // 昵称是展示增强，失败不阻断登录或凭据绑定。
    }
    return '';
}
function createAppstore2LoginStrategy(overrides = {}) {
    const dependencies = {
        registerQr: () => (0, qr_registration_1.registerQrSession)(),
        now: () => Date.now(),
        ...overrides,
    };
    return {
        createQrSession: () => createAppstore2QrSession(dependencies.registerQr),
        poll: session => pollAppstore2Session(session),
        async confirm(session) {
            const exchanged = await exchangeAppstore2LoginBuffer(session, { now: dependencies.now });
            const nickname = await fetchAppstore2Nickname(session, 4000, dependencies.now);
            const expiresIn = positiveSeconds(session.expiresIn);
            const expiresAt = Number(session.expiresAt) || dependencies.now() + expiresIn * 1000;
            return {
                provider: 'appstore2',
                openid: exchanged.openid,
                unionid: session.unionid || '',
                nickname,
                loginBuffer: exchanged.loginBuffer,
                accessToken: session.accessToken || '',
                refreshToken: session.refreshToken || '',
                loginType: session.loginType || 'WX',
                expiresAt,
                expiresIn,
                observedAt: Number(session.observedAt) || dependencies.now(),
                hostAppId: (0, types_1.loginBufferHostAppId)(exchanged.loginBuffer) || session.hostAppId || '',
                providerData: { guid: session.guid || '' },
            };
        },
        async issueCode(sessionOrCredential, appId, options = {}) {
            const loginBuffer = String(sessionOrCredential?.loginBuffer || '');
            if (!loginBuffer)
                throw new Error('WeChat login session has not been confirmed');
            const accountId = String(options.accountId || '');
            return (0, native_protocol_1.getNativeWxLoginCode)(loginBuffer, appId, accountId ? { accountId } : {});
        },
    };
}
const TOKEN_REFRESH_ENDPOINTS = [
    {
        url: exports.APPSTORE2_REFRESH_TOKEN_URL,
        business: 'pc_yyb_auth',
        accessKey: LOGIN_BUFFER_ACCESS_KEY,
    },
    {
        url: exports.APPSTORE2_CHECK_LOGIN_URL,
        business: 'pc_yyb',
        accessKey: '',
    },
];
function asRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {};
}
function parseTokenInfo(data) {
    const nested = asRecord(data?.data);
    return asRecord(data?.user_info || data?.userInfo || nested.user_info || nested.userInfo);
}
async function requestAppstore2TokenRefresh(input, options) {
    const payload = JSON.stringify({
        userInfo: {
            openId: input.openid,
            refreshToken: input.refreshToken,
            accessToken: input.accessToken || '',
            loginType: 'WX',
        },
    });
    let last = { status: 0, data: {} };
    for (const endpoint of TOKEN_REFRESH_ENDPOINTS) {
        const response = await appstore2Request(endpoint.url, new Map(), {
            method: 'POST',
            body: payload,
            headers: {
                ...ualSignedHeaders(payload, options.now, endpoint.business, endpoint.accessKey),
                // 显式带当前凭据，不依赖之前扫码进程内存里的 Cookie。
                'Cookie': `openid=${input.openid}; accesstoken=${input.accessToken || ''}; refreshtoken=${input.refreshToken}`,
            },
        }, options.timeoutMs);
        if (response.status < 200 || response.status >= 300) {
            throw Object.assign(new Error(`Unable to refresh WeChat token (HTTP ${response.status})`), { wxStage: 'refresh_token', wxCode: response.status });
        }
        let data;
        try {
            data = asRecord(JSON.parse(response.body.toString('utf8')));
        }
        catch {
            throw Object.assign(new Error('Unable to parse WeChat token refresh response'), {
                wxStage: 'refresh_token',
            });
        }
        last = { status: response.status, data };
        if ((0, http_1.numericCode)(data.code) !== -109)
            return last;
    }
    return last;
}
/**
 * 只滚动 OAuth token：绝不请求 loginBuffer 或游戏 Code。
 * 返回的 refreshToken / accessToken 一旦成功即代表旧值轮换，调用方必须先落盘。
 */
async function refreshAppstore2OAuthToken(input, options = {}) {
    const now = options.now || Date.now;
    const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const openid = String(input?.openid || '').trim();
    const refreshtoken = String(input?.refreshToken || '').trim();
    const accesstoken = String(input?.accessToken || '').trim();
    if (!openid || !refreshtoken) {
        throw Object.assign(new Error('缺少刷新凭证（refresh token），请重新扫码登录'), {
            wxStage: 'refresh_token',
        });
    }
    const { data } = await requestAppstore2TokenRefresh({ openid, refreshToken: refreshtoken, accessToken: accesstoken }, { now, timeoutMs });
    if ((0, http_1.numericCode)(data.code) !== 0)
        throw credentialResponseError('refresh_token', data);
    const info = parseTokenInfo(data);
    const nextAccessToken = String(info.access_token || info.accessToken || info.accesstoken || '');
    if (!nextAccessToken) {
        throw Object.assign(new Error('微信授权续期响应缺少 access_token'), {
            wxStage: 'refresh_token',
        });
    }
    const nextRefreshToken = String(info.refresh_token || info.refreshToken || info.refreshtoken || refreshtoken);
    const expiresIn = positiveSeconds(info.expires_in ?? info.expiresIn ?? data.expires_in ?? data.expiresIn);
    const refreshedAt = now();
    return {
        openid,
        accessToken: nextAccessToken,
        refreshToken: nextRefreshToken,
        expiresIn,
        expiresAt: refreshedAt + expiresIn * 1000,
        refreshedAt,
        refreshTokenRotated: nextRefreshToken !== refreshtoken,
    };
}
async function requestAppstore2LoginBufferForRefresh(input, options) {
    const payload = JSON.stringify({
        extInfo: {
            listS: {
                unionid: { value: [input.openid] },
                user_id: { value: [input.openid] },
                access_token: { value: [input.accessToken] },
            },
            listI: { user_type: { value: [0] } },
        },
    });
    const response = await appstore2Request(exports.APPSTORE2_LOGIN_BUFFER_URL, new Map(), {
        method: 'POST',
        body: payload,
        headers: {
            ...ualSignedHeaders(payload, options.now),
            'Cookie': `openid=${input.openid}; accesstoken=${input.accessToken}; refreshtoken=${input.refreshToken}`,
        },
    }, options.timeoutMs);
    if (response.status < 200 || response.status >= 300) {
        throw Object.assign(new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`), { wxStage: 'login_buffer', wxCode: response.status });
    }
    let data;
    try {
        data = JSON.parse(response.body.toString('utf8'));
    }
    catch {
        throw Object.assign(new Error('Unable to parse WeChat login buffer response'), {
            wxStage: 'login_buffer',
        });
    }
    const loginBuffer = (0, http_1.numericCode)(data?.code) === 0 ? pickLoginBuffer(data) : '';
    if (!loginBuffer)
        throw credentialResponseError('login_buffer', data);
    return loginBuffer;
}
/**
 * 渠道级只滚 token 能力：返回保留旧 loginBuffer 的新凭据，不取新 buffer / Code。
 */
async function refreshAppstore2TokensOnly(credential, options = {}) {
    const tokens = await refreshAppstore2OAuthToken({
        openid: credential.openid,
        refreshToken: credential.refreshToken,
        accessToken: credential.accessToken,
    }, options);
    return {
        ...credential,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        expiresAt: tokens.expiresAt,
        observedAt: tokens.refreshedAt,
    };
}
/**
 * 应用宝2完整刷新：先滚 token 并等待 onRotated 落盘，再换新 loginBuffer。
 * 换 buffer 失败不会丢掉已轮换的 token：错误对象附 `rotated` 供直接调用方恢复。
 */
async function refreshAppstore2Credential(credential, ctx) {
    const now = ctx.now || Date.now;
    const timeoutMs = ctx.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const rotated = await refreshAppstore2TokensOnly(credential, { now, timeoutMs });
    if (typeof ctx.onRotated === 'function')
        await ctx.onRotated(rotated);
    if (typeof ctx.shouldContinue === 'function' && !ctx.shouldContinue()) {
        throw Object.assign(new Error('微信凭证刷新已取消'), { wxStage: 'refresh_token' });
    }
    let loginBuffer;
    try {
        loginBuffer = await requestAppstore2LoginBufferForRefresh({
            openid: rotated.openid,
            accessToken: rotated.accessToken,
            refreshToken: rotated.refreshToken,
        }, { now, timeoutMs });
    }
    catch (error) {
        const wrapped = error instanceof Error ? error : new Error(String(error));
        if (wrapped.wxStage === undefined)
            wrapped.wxStage = 'login_buffer';
        wrapped.rotated = {
            openid: rotated.openid,
            accessToken: rotated.accessToken,
            refreshToken: rotated.refreshToken,
            expiresIn: rotated.expiresIn,
            expiresAt: rotated.expiresAt,
            refreshedAt: rotated.observedAt,
        };
        throw wrapped;
    }
    return {
        ...rotated,
        loginBuffer,
        hostAppId: (0, types_1.loginBufferHostAppId)(loginBuffer) || credential.hostAppId || '',
    };
}
//# sourceMappingURL=qr-flow.js.map