"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WxLoginService = void 0;
exports.describeChannelError = describeChannelError;
exports.resolveProvider = resolveProvider;
const node_crypto_1 = __importDefault(require("node:crypto"));
const http_1 = require("./channels/http");
const registry_1 = require("./channels/registry");
const types_1 = require("./channels/types");
const appstore_1 = require("./channels/appstore");
const credentials_1 = require("./channels/credentials");
const native_protocol_1 = require("./native-protocol");
const device_identity_1 = require("./channels/device-identity");
const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
/** 官方扫码 HAR 使用 lp.open.weixin.qq.com；long.* 的旧轮询域名在部分网络下不可达。 */
const QR_POLL_URL = 'https://lp.open.weixin.qq.com/connect/l/qrconnect';
const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 7200;
const STAGE_LABELS = {
    guid_register: 'guid 激活',
    oauth_callback: '微信授权回调',
    login_buffer: '换取登录票据',
    refresh_token: '刷新登录凭据',
    transport: '渠道通信',
    rpc: '渠道指令',
};
/** 已知的渠道失败形态，转成面板可直接操作的中文提示（不回显服务端原文与凭据）。 */
const KNOWN_ERRORS = [
    [/receive pong/i, 'guid 激活未收到网关应答，请检查网络后重试'],
    [/state is invalid/i, '扫码会话状态校验失败，请重新打开二维码再扫'],
];
function describeChannelError(channel, error) {
    if (error instanceof types_1.ChannelExchangeError) {
        const stage = STAGE_LABELS[error.stage] || error.stage;
        // 把可操作细节带出来：回调 HTTP 状态、缺失字段，避免只看到笼统的「回调失败」。
        const httpStatus = /\bHTTP (\d{3})\b/.exec(error.message)?.[1];
        const missingField = /did not provide (openid|access token)/i.exec(error.message)?.[1];
        const detail = httpStatus ? `HTTP ${httpStatus}` : missingField ? `缺少 ${missingField}` : '';
        const suffix = error.code !== null
            ? `（代码 ${error.code}${detail ? `，${detail}` : ''}）`
            : detail ? `（${detail}）` : '';
        for (const [pattern, text] of KNOWN_ERRORS) {
            if (pattern.test(error.message))
                return `${channel.label}${text}`;
        }
        if (error.stage === 'oauth_callback' && error.code === -107 && channel.id !== 'appstore2') {
            return `${channel.label}微信授权被拒绝（-107）：设备身份未通过校验，请先运行 tools/wx-import-identity.cjs 导入本机抓包设备身份`;
        }
        return `${channel.label}${stage}失败${suffix}`;
    }
    const message = String(error?.message || error || '').trim();
    for (const [pattern, text] of KNOWN_ERRORS) {
        if (pattern.test(message))
            return text;
    }
    return message.slice(0, 200) || '微信扫码登录失败';
}
function tokenExpiry(expiresIn, acquiredAt = Date.now()) {
    const seconds = Number(expiresIn);
    const expires_in = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : DEFAULT_ACCESS_TOKEN_TTL_SECONDS;
    return { expires_in, expires_at: acquiredAt + expires_in * 1000 };
}
function positiveSeconds(value, fallback = DEFAULT_ACCESS_TOKEN_TTL_SECONDS) {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
/**
 * 续期时解析账号所属渠道。
 * 历史账号没有 wxLoginProvider 字段，它们的凭据全部由应用宝签发，必须按 appstore 端点刷新；
 * 这里不能沿用「新建扫码任务」的默认渠道（手游助手），否则老账号会打错刷新端点。
 */
function resolveProvider(input) {
    const explicit = String(input?.provider || input?.wxLoginProvider || '').trim().toLowerCase();
    if (explicit === 'gameassist' || explicit === 'ldplayer' || explicit === 'appstore' || explicit === 'appstore2')
        return explicit;
    return 'appstore';
}
function toOAuthTokenSet(openid, accessToken, refreshToken, expiresIn, refreshedAt) {
    const expiry = tokenExpiry(expiresIn, refreshedAt);
    return {
        openid,
        refreshtoken: refreshToken,
        accesstoken: accessToken,
        ...expiry,
        refreshedAt,
    };
}
class WxLoginService {
    /** 按渠道创建二维码会话；不传渠道时用注册表默认项（腾讯手游助手）。 */
    async createQrSession(channelId) {
        const channel = (0, registry_1.getChannel)(channelId);
        if (!(0, registry_1.isChannelAvailable)(channel.id)) {
            throw new Error(`${channel.label}扫码渠道已停用，请改用腾讯手游助手或雷电模拟器`);
        }
        if (channel.login)
            return channel.login.createQrSession();
        const jar = new http_1.CookieJar();
        // 渠道可能需要先做异步激活（应用宝 guid 注册），再生成 OAuth 地址。
        const spec = await channel.buildOAuth();
        // 官方客户端的 qq.com 设备身份 Cookie：二维码页、轮询与 OAuth 回调全程携带，
        // 缺这套 Cookie 时 pcyyb_oauth / syzs_oauth 会判 -107 RC_NO_AUTH_ERR。
        if (spec.cookies)
            (0, device_identity_1.seedDeviceCookies)(jar, spec.cookies);
        const page = await (0, http_1.httpRequest)(spec.url, jar, { headers: spec.headers });
        if (page.status < 200 || page.status >= 300) {
            throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        }
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid)
            throw new Error('Unable to parse the WeChat QR session');
        const qr = await (0, http_1.httpRequest)(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, jar, { headers: spec.headers });
        if (qr.status < 200 || qr.status >= 300) {
            throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        }
        return {
            session: { channel: channel.id, state: spec.state, jar, uuid, requestHeaders: spec.headers },
            qr: qr.body,
        };
    }
    async poll(session) {
        if (session.oauthCode)
            return 'authorized';
        const sessionChannel = (0, registry_1.getChannel)(session.channel);
        if (sessionChannel.login)
            return sessionChannel.login.poll(session);
        const params = new URLSearchParams({ uuid: session.uuid });
        // 官方在「已扫未确认」(404) 之后才带 last=404 等待授权；408 等待态不能带 last。
        if (session.lastPollCode === '404')
            params.set('last', '404');
        // 二维码页的 Referer 是宿主首页，轮询脚本的 Referer 固定为微信授权页、Accept 为 */*。
        const pollHeaders = session.requestHeaders
            ? { ...session.requestHeaders, Referer: 'https://open.weixin.qq.com/', Accept: '*/*' }
            : undefined;
        const response = await (0, http_1.httpRequest)(`${QR_POLL_URL}?${params}`, session.jar, {
            timeout: 35_000,
            headers: pollHeaders,
        });
        if (response.status < 200 || response.status >= 300)
            throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        const body = response.body.toString('utf8');
        const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
        if (errcode)
            session.lastPollCode = errcode;
        if (errcode === '408')
            return 'waiting';
        if (errcode === '404')
            return 'scanned';
        if (errcode === '403')
            return 'cancelled';
        if (errcode === '402')
            return 'expired';
        if (errcode === '405') {
            const code = /wx_code\s*=\s*'([^']+)'/.exec(body)?.[1];
            if (!code)
                throw new Error('WeChat authorization response did not include a code');
            // 脱敏指纹：验证拿到的是完整微信 code（32 位），排查网关判失效时不泄露明文。
            console.warn('[wx-login-diag] poll authorized', {
                channel: session.channel,
                uuid: session.uuid,
                code: `${code.length}:${code.slice(0, 3)}***${code.slice(-3)}`,
            });
            session.oauthCode = code;
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }
    /** 用渠道把扫码 Code 换成 loginBuffer；成功后才把字段写回 session。 */
    async confirm(session) {
        const channel = (0, registry_1.getChannel)(session.channel);
        let credential;
        try {
            if (channel.login) {
                credential = await channel.login.confirm(session);
            }
            else {
                if (!session.oauthCode)
                    throw new Error('Waiting for scan authorization');
                credential = await channel.exchange(session.oauthCode, { jar: session.jar, state: session.state });
            }
        }
        catch (error) {
            throw new Error(describeChannelError(channel, error));
        }
        const expires_in = positiveSeconds(credential.expiresIn);
        const expires_at = Number(credential.expiresAt) || Date.now() + expires_in * 1000;
        // 授权完成后 cookie 不再需要，避免长期持有。
        session.jar.clear();
        session.cookies?.clear();
        session.openid = credential.openid;
        session.nickname = credential.nickname || '';
        session.loginBuffer = credential.loginBuffer;
        session.refreshtoken = credential.refreshToken;
        session.accesstoken = credential.accessToken;
        session.loginType = credential.loginType || 'WX';
        session.expires_in = expires_in;
        session.expires_at = expires_at;
        session.hostAppId = credential.hostAppId;
        session.providerData = credential.providerData;
        const snapshot = {
            wxid: session.openid,
            refreshtoken: session.refreshtoken,
            accesstoken: session.accesstoken,
            loginBuffer: session.loginBuffer,
            expires_in,
            expires_at,
            wxLoginProvider: channel.id,
            canRefresh: channel.canRefresh,
            hostAppId: credential.hostAppId,
        };
        return {
            openid: session.openid,
            loginBuffer: session.loginBuffer,
            refreshtoken: session.refreshtoken,
            accesstoken: session.accesstoken,
            expires_in,
            expires_at,
            credential: snapshot,
        };
    }
    /**
     * 只滚 OAuth token，不取 loginBuffer。
     *
     * 后台保活走这条：官方续期只需要把 access / refresh token 滚到下一轮，
     * loginBuffer 等真的要换 Code 时再按需取。刷新端点按账号记录的渠道分派：
     * 手游助手走 syzs，应用宝（含历史账号）走 pc_yyb_auth，雷电没有刷新能力。
     */
    async refreshOAuthToken(input) {
        const openid = String(input?.openid || '').trim();
        const refreshtoken = String(input?.refreshtoken || '').trim();
        const accesstoken = String(input?.accesstoken || '').trim();
        if (!openid || !refreshtoken)
            throw new Error('缺少刷新凭证（refreshtoken），请重新扫码登录');
        const provider = resolveProvider(input);
        const channel = (0, registry_1.getChannel)(provider);
        if (!channel.canRefresh) {
            throw new Error(`${channel.label}渠道是一次性票据，不支持自动连回，请重新扫码登录`);
        }
        const refreshedAt = Date.now();
        // 应用宝2：只滚 OAuth token，保留旧 loginBuffer；刷新端点含 -109 回退。
        if (channel.refreshTokensOnly) {
            let refreshed;
            try {
                refreshed = await channel.refreshTokensOnly({
                    provider: channel.id,
                    openid,
                    unionid: '',
                    nickname: '',
                    loginBuffer: '',
                    accessToken: accesstoken,
                    refreshToken: refreshtoken,
                    loginType: 'WX',
                    expiresAt: 0,
                    expiresIn: 0,
                    observedAt: refreshedAt,
                    hostAppId: '',
                });
            }
            catch (error) {
                throw new Error(describeChannelError(channel, error));
            }
            const expires_in = positiveSeconds(refreshed.expiresIn);
            return {
                openid: refreshed.openid || openid,
                accesstoken: refreshed.accessToken || accesstoken,
                refreshtoken: refreshed.refreshToken || refreshtoken,
                expires_in,
                expires_at: Number(refreshed.expiresAt) || refreshedAt + expires_in * 1000,
                refreshedAt,
            };
        }
        if (provider === 'gameassist') {
            let tokens = await (0, credentials_1.requestTokenRefresh)({ openid, accessToken: accesstoken, refreshToken: refreshtoken, loginType: 'WX' }, credentials_1.SYZS_REFRESH_URL, 'syzslogin', '', 35_000);
            if (tokens.code === -109) {
                tokens = await (0, credentials_1.requestTokenRefresh)({ openid, accessToken: accesstoken, refreshToken: refreshtoken, loginType: 'WX' }, credentials_1.SYZS_CHECK_LOGIN_URL, 'syzslogin', '', 35_000);
            }
            if (tokens.code !== 0) {
                throw new Error(`腾讯手游助手授权续期失败：code=${String(tokens.code)} ${tokens.message}`);
            }
            return toOAuthTokenSet(openid, tokens.accessToken || accesstoken, tokens.refreshToken || refreshtoken, tokens.expiresIn, refreshedAt);
        }
        // 应用宝 / 历史账号：沿用原有 pc_yyb_auth 端点与签名。
        const payload = JSON.stringify({
            userInfo: { openId: openid, refreshToken: refreshtoken, accessToken: accesstoken, loginType: 'WX' },
        });
        const timestamp = String(Date.now());
        const nonce = String(node_crypto_1.default.randomInt(1000, 10000));
        const signature = node_crypto_1.default.createHash('md5').update(`${payload}${timestamp}${credentials_1.AUTH_ACCESS_KEY}${nonce}`).digest('hex');
        const response = await (0, http_1.httpRequest)(credentials_1.YYB_REFRESH_TOKEN_URL, null, {
            method: 'POST',
            body: payload,
            headers: {
                'Content-Type': 'application/json',
                'Ual-Access-Businessid': 'pc_yyb_auth',
                'Ual-Access-Timestamp': timestamp,
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Signature': signature,
                'Cookie': `openid=${openid}; accesstoken=${accesstoken}; refreshtoken=${refreshtoken}`,
            },
        });
        if (response.status < 200 || response.status >= 300) {
            throw new Error(`微信授权续期请求失败（HTTP ${response.status}）`);
        }
        const data = (0, http_1.parseJson)(response.body);
        const code = (0, http_1.numericCode)(data?.code);
        if (code !== 0)
            throw new Error(`微信授权续期失败：code=${String(data?.code)} msg=${String(data?.msg || '未知错误')}`);
        const info = data.user_info || data.userInfo || {};
        const nextAccessToken = String(info.access_token || info.accessToken || '');
        const nextRefreshToken = String(info.refresh_token || info.refreshToken || refreshtoken);
        if (!nextAccessToken)
            throw new Error('微信授权续期响应缺少 access_token');
        return toOAuthTokenSet(openid, nextAccessToken, nextRefreshToken, info.expires_in ?? info.expiresIn ?? data.expires_in ?? data.expiresIn, refreshedAt);
    }
    /**
     * 用 refreshtoken 续期微信授权，换回新的 accessToken 与 loginBuffer。
     * refresh token 是滚动凭证：刷新成功后旧 token 立即失效，调用方无论换 Buffer 成败
     * 都必须持久化新 token（失败时挂在 error.rotated 上，由 wx-credential.ts 落盘）。
     */
    async refreshLoginBuffer(input) {
        const provider = resolveProvider(input);
        const channel = (0, registry_1.getChannel)(provider);
        if (!channel.canRefresh) {
            throw new Error(`${channel.label}渠道是一次性票据，不支持自动连回，请重新扫码登录`);
        }
        const oauth = await this.refreshOAuthToken({ ...input, provider });
        const expiry = { expires_in: oauth.expires_in, expires_at: oauth.expires_at };
        let loginBuffer = '';
        try {
            const result = await (0, appstore_1.requestLoginBuffer)({ openid: oauth.openid, accessToken: oauth.accesstoken, refreshToken: oauth.refreshtoken }, 35_000);
            loginBuffer = result.loginBuffer;
            if (!loginBuffer)
                throw new Error('获取微信登录凭证失败：服务端未返回 loginBuffer');
        }
        catch (error) {
            const rolled = new Error(error?.message || '获取微信登录凭证失败');
            rolled.rotated = {
                openid: oauth.openid,
                refreshtoken: oauth.refreshtoken,
                accesstoken: oauth.accesstoken,
                ...expiry,
                refreshedAt: oauth.refreshedAt,
            };
            throw rolled;
        }
        return {
            openid: oauth.openid,
            refreshtoken: oauth.refreshtoken,
            accesstoken: oauth.accesstoken,
            loginBuffer,
            ...expiry,
            refreshedAt: oauth.refreshedAt,
        };
    }
    async issueCode(session, appId, accountId) {
        if (!session.loginBuffer)
            throw new Error('WeChat login session has not been confirmed');
        const provider = String(session.provider || session.channel || '').trim();
        if (provider) {
            const channel = (0, registry_1.getChannel)(provider);
            if (channel.id === provider && channel.login?.issueCode) {
                return channel.login.issueCode(session, appId, accountId ? { accountId: String(accountId) } : {});
            }
        }
        return (0, native_protocol_1.getNativeWxLoginCode)(session.loginBuffer, appId, accountId ? { accountId: String(accountId) } : {});
    }
    destroy(session) {
        session.registration?.release();
        session.registration = undefined;
        session.guid = undefined;
        session.oauthCallbackAttempted = undefined;
        session.oauthCallbackComplete = undefined;
        session.cookies?.clear();
        session.cookies = undefined;
        session.jar?.clear();
        session.oauthCode = undefined;
        session.openid = undefined;
        session.nickname = undefined;
        session.loginBuffer = undefined;
        session.refreshtoken = undefined;
        session.accesstoken = undefined;
        session.loginType = undefined;
        session.expires_in = undefined;
        session.expires_at = undefined;
        session.hostAppId = undefined;
        session.providerData = undefined;
    }
}
exports.WxLoginService = WxLoginService;
//# sourceMappingURL=service.js.map