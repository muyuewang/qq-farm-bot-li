"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const APPLICATION_REJECTED = -14;
const TICKET_REJECTED = -10;
const ACCESS_REJECTED_CODES = [-101, 40014, 42001];
const REFRESH_REJECTED_CODES = [-109, 42007, 40030, 42002];
const SCOPE_REJECTED_CODE = 40188;
/** 同一会话刚成功取过 Code 时，短时间内不对 -14 做重新登录修复。 */
const FRESH_SESSION_WINDOW_MS = 2 * 60_000;
/** 同一账号 + AppID 的补码重试最小间隔。 */
const CODE_REPAIR_BACKOFF_MS = 5 * 60_000;
/** 临时错误的最大退避。 */
const REFRESH_BACKOFF_MS = 5 * 60_000;
/** token 已过期或剩余寿命未知时，等待下一个续期窗口。 */
const EXPIRED_RETRY_BACKOFF_MS = 15 * 60_000;
/** 动态退避下限，避免整个续期窗口被错过。 */
const MIN_BACKOFF_MS = 30_000;
function extractCode(message) {
    const matched = /(?:errorcode|retcode|errcode|ret|code)\s*[=:]\s*(-?\d+)/i.exec(message);
    if (matched) {
        const parsed = Number(matched[1]);
        if (Number.isFinite(parsed))
            return parsed;
    }
    const http = /HTTP\s+(\d{3})/i.exec(message);
    if (http) {
        const parsed = Number(http[1]);
        if (Number.isFinite(parsed))
            return parsed;
    }
    return null;
}
function kindOfCode(code) {
    if (code === null)
        return null;
    if (code === APPLICATION_REJECTED)
        return 'application_rejected';
    if (code === TICKET_REJECTED)
        return 'ticket_rejected';
    if (code === SCOPE_REJECTED_CODE)
        return 'scope_rejected';
    if (ACCESS_REJECTED_CODES.includes(code))
        return 'access_rejected';
    if (REFRESH_REJECTED_CODES.includes(code))
        return 'refresh_rejected';
    return null;
}
/**
 * 只认明确表示 refresh token / 授权范围已失效的文本。
 * 普通传输错误里的 “expired” 不能单独作为吊销凭证的证据。
 */
function looksRevoked(message) {
    const text = String(message || '').toLowerCase().replace(/[_-]/g, ' ');
    if (/invalid\s*scope/.test(text) && text.includes('40188'))
        return true;
    if (/relogin|re login|重新登录|重新授权|重新扫码/.test(text))
        return true;
    const invalid = /invalid|expired|revoked|无效|过期|失效/.test(text);
    const refreshToken = /refresh\s*token|刷新令牌/.test(text);
    return invalid && refreshToken;
}
function classifyProtocolError(error) {
    const message = String((error && error.message) || error || '');
    // 中文展示文案里没有可解析的 code；优先沿用渠道错误保留的 wxCode。
    const source = (error && typeof error === 'object') ? error : {};
    const structured = (typeof source.wxCode === 'number' || (typeof source.wxCode === 'string' && /^-?\d+$/.test(source.wxCode)))
        && Number.isSafeInteger(Number(source.wxCode)) ? Number(source.wxCode) : null;
    const code = extractCode(message) ?? structured;
    let kind = kindOfCode(code);
    if (!kind)
        kind = looksRevoked(message) ? 'refresh_rejected' : 'transient';
    const definitive = kind === 'refresh_rejected' || kind === 'scope_rejected';
    const businessRejected = kind === 'application_rejected' || kind === 'ticket_rejected';
    return {
        kind,
        code,
        message,
        definitive,
        needsRescan: definitive,
        retryable: !definitive,
        businessRejected,
    };
}
function isBusinessResponseRejection(error) {
    return classifyProtocolError(error).businessRejected;
}
function isApplicationRequestRejection(error) {
    return classifyProtocolError(error).kind === 'application_rejected';
}
function shouldRepairAfterApplicationRejection(error, lastSuccessAt, now = Date.now(), freshSessionWindow = FRESH_SESSION_WINDOW_MS) {
    if (!isApplicationRequestRejection(error))
        return false;
    if (freshSessionWindow <= 0)
        return true;
    const last = Number(lastSuccessAt) || 0;
    if (!last)
        return true;
    return now - last >= freshSessionWindow;
}
/**
 * 预检失败后的退避：
 * - 已明确吊销：0，调用方应停止自动重试；
 * - token 已过期或剩余寿命不可用：15 分钟；
 * - 其他：min(5 分钟, max(30 秒, 剩余寿命 / 2))。
 */
function computeRefreshBackoff(remainingMs, info) {
    if (info?.definitive)
        return 0;
    const remaining = Number(remainingMs);
    if (!Number.isFinite(remaining) || remaining <= 0)
        return EXPIRED_RETRY_BACKOFF_MS;
    return Math.min(REFRESH_BACKOFF_MS, Math.max(MIN_BACKOFF_MS, Math.floor(remaining / 2)));
}
module.exports = {
    FRESH_SESSION_WINDOW_MS,
    CODE_REPAIR_BACKOFF_MS,
    REFRESH_BACKOFF_MS,
    EXPIRED_RETRY_BACKOFF_MS,
    MIN_BACKOFF_MS,
    classifyProtocolError,
    isBusinessResponseRejection,
    isApplicationRequestRejection,
    looksRevoked,
    shouldRepairAfterApplicationRejection,
    computeRefreshBackoff,
};
//# sourceMappingURL=recovery-policy.js.map