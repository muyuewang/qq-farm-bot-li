"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const crypto = require('node:crypto');
const store = require('../../models/store');
const { normalizeAccountRef, resolveAccountId } = require('../../services/account-resolver');
function getClientIp(req) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp)
        return String(cfIp).trim();
    const realIp = req.headers['x-real-ip'];
    if (realIp)
        return String(realIp).trim();
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = String(forwarded).split(',').map(item => item.trim()).find(Boolean);
        if (first)
            return first;
    }
    const address = req.ip || req.connection?.remoteAddress || req.socket?.remoteAddress;
    return String(address || 'unknown').replace(/^::ffff:/, '');
}
const issueToken = () => crypto.randomBytes(24).toString('hex');
function createAuthRequired(ctx) {
    return (req, res, next) => {
        const token = String(req.headers['x-admin-token'] || '');
        if (!token || !ctx.tokens.has(token)) {
            res.status(401).json({ ok: false, error: 'Unauthorized' });
            return;
        }
        req.adminToken = token;
        next();
    };
}
function getAccountList(ctx) {
    try {
        if (ctx.provider && typeof ctx.provider.getAccounts === 'function') {
            const data = ctx.provider.getAccounts();
            if (Array.isArray(data?.accounts))
                return data.accounts;
        }
    }
    catch {
        // Fall back to persistent storage.
    }
    const data = store.getAccounts ? store.getAccounts() : { accounts: [] };
    return Array.isArray(data.accounts) ? data.accounts : [];
}
function getAccountIds(ctx) {
    return getAccountList(ctx).map((account) => String(account.id || '')).filter(Boolean);
}
// 启动/停号过程中 Worker 尚未就绪、连接正在切换都属于预期状态，不能按内部错误返回 500；
// 否则前端会在扫码登录后的启动窗口里误报“服务器错误 500”，并把正常启动显示成失败。
const SOFT_RUNTIME_ERRORS = [
    '账号未运行',
    '账号未连接',
    '账号已离线',
    '账号连接已断开',
    '连接未打开',
    '账号尚未登录',
];
const isSoftRuntimeError = (err) => {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    if (message === 'API Timeout' || message === 'Request Timeout')
        return true;
    return SOFT_RUNTIME_ERRORS.some(prefix => message === prefix
        || message.startsWith(`${prefix}:`)
        || message.startsWith(`${prefix} `));
};
function isGatewayProtocolError(err) {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    return String(err?.name || '') === 'GatewayError'
        || typeof err?.errorMessage === 'string'
        || typeof err?.error_message === 'string'
        || /^(?:[\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+(?:\s|$)/.test(message);
}
function getProtocolErrorMessage(err) {
    const direct = String(err?.errorMessage || err?.error_message || '').trim();
    if (direct)
        return direct;
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    if (!isGatewayProtocolError(err))
        return '';
    return message.match(/\bcode=\d+\b\s*(.*)$/)?.[1]?.trim() || '';
}
function handleApiError(res, err) {
    const protocolMessage = getProtocolErrorMessage(err);
    const payload = {
        ok: false,
        error: protocolMessage || (typeof err === 'string' ? err : err?.message) || 'Unknown error',
    };
    if (protocolMessage)
        payload.errorMessage = protocolMessage;
    const errorCode = Number(err?.code);
    if (Number.isFinite(errorCode) && errorCode !== 0)
        payload.errorCode = errorCode;
    if (isSoftRuntimeError(err) || isGatewayProtocolError(err)) {
        res.json(payload);
        return;
    }
    res.status(500).json(payload);
}
function resolveAccId(ctx, rawRef) {
    const input = normalizeAccountRef(rawRef);
    if (!input)
        return '';
    if (ctx.provider && typeof ctx.provider.resolveAccountId === 'function') {
        const resolvedByProvider = normalizeAccountRef(ctx.provider.resolveAccountId(input));
        if (resolvedByProvider)
            return resolvedByProvider;
    }
    return resolveAccountId(getAccountList(ctx), input) || input;
}
function getAccId(ctx, req) {
    return resolveAccId(ctx, req.headers['x-account-id']);
}
function buildKnownFriendGidSettings(accountId) {
    return {
        knownFriendGids: store.getKnownFriendGids(accountId),
        knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec(accountId),
        friendsListCacheTtlSec: store.getFriendsListCacheTtlSec(accountId),
    };
}
module.exports = {
    getClientIp,
    issueToken,
    createAuthRequired,
    getAccountList,
    getAccountIds,
    isSoftRuntimeError,
    isGatewayProtocolError,
    getProtocolErrorMessage,
    handleApiError,
    resolveAccId,
    getAccId,
    buildKnownFriendGidSettings,
};
//# sourceMappingURL=middleware.js.map