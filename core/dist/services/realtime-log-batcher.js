"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const DEFAULT_INTERVAL_MS = 300;
const DEFAULT_MAX_PER_ACCOUNT = 200;
function toPositiveInt(value, fallback, min) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0)
        return fallback;
    return Math.max(min, Math.floor(num));
}
function createRealtimeLogBatcher(options = {}) {
    const intervalMs = toPositiveInt(options.intervalMs, DEFAULT_INTERVAL_MS, 50);
    const maxPerAccount = toPositiveInt(options.maxPerAccount, DEFAULT_MAX_PER_ACCOUNT, 1);
    let buckets = new Map();
    let timer = null;
    let emitter = null;
    function clearTimer() {
        if (!timer)
            return;
        clearTimeout(timer);
        timer = null;
    }
    function flush() {
        clearTimer();
        const pending = buckets;
        buckets = new Map();
        if (!emitter)
            return;
        for (const [accountId, logs] of pending) {
            if (!logs || logs.length === 0)
                continue;
            emitter(accountId, logs);
        }
    }
    function reset() {
        clearTimer();
        buckets = new Map();
    }
    function push(accountId, entry) {
        const id = String(accountId || '').trim();
        if (!id)
            return;
        let bucket = buckets.get(id);
        if (!bucket) {
            bucket = [];
            buckets.set(id, bucket);
        }
        bucket.push(entry);
        const overflow = bucket.length - maxPerAccount;
        if (overflow > 0)
            bucket.splice(0, overflow);
        if (!timer) {
            timer = setTimeout(flush, intervalMs);
            // 不能因为一个待发批次吊住进程退出。
            timer.unref?.();
        }
    }
    function setEmitter(fn) {
        emitter = typeof fn === 'function' ? fn : null;
    }
    function pendingAccountCount() {
        return buckets.size;
    }
    function pendingCount() {
        let total = 0;
        for (const logs of buckets.values())
            total += logs.length;
        return total;
    }
    return { push, flush, reset, setEmitter, pendingAccountCount, pendingCount };
}
module.exports = {
    createRealtimeLogBatcher,
    DEFAULT_INTERVAL_MS,
    DEFAULT_MAX_PER_ACCOUNT,
};
//# sourceMappingURL=realtime-log-batcher.js.map