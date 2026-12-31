"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_crypto_1 = require("node:crypto");
/**
 * 应用宝2原生协议会话缓存。
 *
 * 缓存握手结果，让短时间内的后续取码可以复用 PSK / ticket / 会话密钥，
 * 跳过完整 ManualAuth。缓存仅存在内存，不写入用户数据或账号文件。
 */
const DEFAULT_SESSION_TTL_MS = 20 * 60_000;
const MAX_ENTRIES = 64;
const entries = new Map();
function digest(loginBuffer) {
    return (0, node_crypto_1.createHash)('sha256').update(String(loginBuffer || '')).digest('hex');
}
/** 键中只保留 loginBuffer 摘要，不把凭据明文放进 Map 键。 */
function sessionCacheKey(loginBuffer, appId) {
    return `${digest(loginBuffer)}|${String(appId || '')}`;
}
function getCachedSession(key, now = Date.now(), ttlMs = DEFAULT_SESSION_TTL_MS) {
    const entry = entries.get(key);
    if (!entry)
        return null;
    if (now - entry.storedAt >= ttlMs) {
        entries.delete(key);
        return null;
    }
    entry.hits += 1;
    return entry.session;
}
function hasBytes(value) {
    return Buffer.isBuffer(value) && value.length > 0;
}
function setCachedSession(key, session, now = Date.now()) {
    if (typeof key !== 'string' || !key)
        return;
    if (!session
        || !hasBytes(session.sendKey)
        || !hasBytes(session.recvKey)
        || !hasBytes(session.ticket)
        || !hasBytes(session.psk))
        return;
    if (entries.has(key)) {
        entries.delete(key);
    }
    else if (entries.size >= MAX_ENTRIES) {
        const oldest = entries.keys().next();
        if (!oldest.done)
            entries.delete(oldest.value);
    }
    entries.set(key, { session, storedAt: now, hits: 0 });
}
function invalidateCachedSession(key) {
    entries.delete(key);
}
function clearSessionCache() {
    entries.clear();
}
function sessionCacheStats() {
    return { size: entries.size, keys: [...entries.keys()] };
}
module.exports = {
    DEFAULT_SESSION_TTL_MS,
    MAX_ENTRIES,
    sessionCacheKey,
    getCachedSession,
    setCachedSession,
    invalidateCachedSession,
    clearSessionCache,
    sessionCacheStats,
};
//# sourceMappingURL=session-cache.js.map