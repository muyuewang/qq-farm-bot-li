"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTH_ACCESS_KEY = exports.SYZS_CHECK_LOGIN_URL = exports.SYZS_REFRESH_URL = exports.YYB_CHECK_LOGIN_URL = exports.YYB_REFRESH_TOKEN_URL = exports.YYB_REFRESH_URL = exports.YYB_LOGIN_BUFFER_URL = void 0;
exports.signBody = signBody;
exports.parseTokenResponse = parseTokenResponse;
exports.requestTokenRefresh = requestTokenRefresh;
const node_crypto_1 = __importDefault(require("node:crypto"));
const http_1 = require("./http");
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
exports.YYB_LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
exports.YYB_REFRESH_URL = `${YYB_HOST}/pc_yyb/pcyyb_refresh_token`;
exports.YYB_REFRESH_TOKEN_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_refresh_token_auth`;
exports.YYB_CHECK_LOGIN_URL = `${YYB_HOST}/pc_yyb/pcyyb_check_login`;
exports.SYZS_REFRESH_URL = `${YYB_HOST}/v3/syzs_refresh_token`;
exports.SYZS_CHECK_LOGIN_URL = `${YYB_HOST}/v3/syzs_check_login`;
/** pc_yyb_auth 业务头使用的签名口令（公开脚本常量，不是用户凭据）。 */
exports.AUTH_ACCESS_KEY = 'wgrdg373hy26ww2';
function signBody(body, nonce, timestamp, key) {
    return node_crypto_1.default.createHash('md5').update(`${body}${timestamp}${key}${nonce}`).digest('hex');
}
function firstString(source, ...keys) {
    for (const key of keys) {
        const value = source?.[key];
        if (typeof value === 'string' && value.trim())
            return value.trim();
    }
    return '';
}
function firstInt(source, ...keys) {
    for (const key of keys) {
        const parsed = Number.parseInt(String(source?.[key] ?? ''), 10);
        if (Number.isFinite(parsed) && parsed > 0)
            return parsed;
    }
    return 0;
}
/** 刷新 / check_login 的回包解析：同时兼容 snake_case 与 syzs 的 camelCase。 */
function parseTokenResponse(data) {
    const info = data?.user_info || data?.userInfo || {};
    const expiresIn = firstInt(info, 'expires_in', 'expiresIn');
    return {
        code: (0, http_1.numericCode)(data?.code),
        message: String(data?.msg || data?.message || '').slice(0, 200),
        accessToken: firstString(info, 'access_token', 'accessToken'),
        refreshToken: firstString(info, 'refresh_token', 'refreshToken'),
        openid: firstString(info, 'open_id', 'openId'),
        loginType: firstString(info, 'login_type', 'loginType'),
        expiresIn: expiresIn > 0 ? expiresIn : 7200,
    };
}
function cleanCookieValue(value) {
    return String(value || '').replace(/[\r\n;]/g, '');
}
/** 渠道共用的 token 滚动请求：不同渠道只在端点 / business / 签名口令上有差异。 */
async function requestTokenRefresh(tokens, endpoint, business, key, timeoutMs) {
    const body = JSON.stringify({
        userInfo: {
            openId: tokens.openid,
            refreshToken: tokens.refreshToken,
            accessToken: tokens.accessToken,
            loginType: tokens.loginType || 'WX',
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(node_crypto_1.default.randomInt(0, 10000));
    const response = await (0, http_1.httpRequest)(endpoint, null, {
        method: 'POST',
        body,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': business,
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': signBody(body, nonce, timestamp, key),
            'Cookie': `openid=${cleanCookieValue(tokens.openid)}; accesstoken=${cleanCookieValue(tokens.accessToken)}; refreshtoken=${cleanCookieValue(tokens.refreshToken)}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`credential endpoint HTTP ${response.status}`);
    }
    return parseTokenResponse((0, http_1.parseJson)(response.body));
}
//# sourceMappingURL=credentials.js.map