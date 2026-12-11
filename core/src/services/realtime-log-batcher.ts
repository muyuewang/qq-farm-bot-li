export {};

/**
 * 实时日志批量下发器。
 *
 * 以前每条日志都单独 `io.to(room).emit('log:new', entry)`：worker 线程已为每条
 * 日志付过一次 postMessage + structured clone，主线程再付一次 socket 序列化与
 * 广播。逐块务农日志密集时，面板主线程就被这些单条消息占住，HTTP 响应跟着变钝。
 *
 * 现在按账号分桶，在 intervalMs 内合并成一批 `log:batch` 再发：
 * - 消息条数从「每条日志 1 条消息」降到「每个账号每 300ms 最多 1 条」；
 * - 每桶保留最新的 maxPerAccount 条，超限丢最旧，避免离线期间无限堆积；
 * - 没有 accountId 的条目直接丢弃（沿用原来的防泄露规则）。
 */

interface BatcherOptions {
    intervalMs?: number;
    maxPerAccount?: number;
    now?: () => number;
}

type BatchEmitter = (accountId: string, logs: any[]) => void;

interface RealtimeLogBatcher {
    push: (accountId: string, entry: any) => void;
    flush: () => void;
    reset: () => void;
    setEmitter: (fn: BatchEmitter | null) => void;
    pendingAccountCount: () => number;
    pendingCount: () => number;
}

const DEFAULT_INTERVAL_MS = 300;
const DEFAULT_MAX_PER_ACCOUNT = 200;

function toPositiveInt(value: any, fallback: number, min: number): number {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return fallback;
    return Math.max(min, Math.floor(num));
}

function createRealtimeLogBatcher(options: BatcherOptions = {}): RealtimeLogBatcher {
    const intervalMs = toPositiveInt(options.intervalMs, DEFAULT_INTERVAL_MS, 50);
    const maxPerAccount = toPositiveInt(options.maxPerAccount, DEFAULT_MAX_PER_ACCOUNT, 1);

    let buckets: Map<string, any[]> = new Map();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let emitter: BatchEmitter | null = null;

    function clearTimer(): void {
        if (!timer) return;
        clearTimeout(timer);
        timer = null;
    }

    function flush(): void {
        clearTimer();
        const pending = buckets;
        buckets = new Map();
        if (!emitter) return;
        for (const [accountId, logs] of pending) {
            if (!logs || logs.length === 0) continue;
            emitter(accountId, logs);
        }
    }

    function reset(): void {
        clearTimer();
        buckets = new Map();
    }

    function push(accountId: string, entry: any): void {
        const id = String(accountId || '').trim();
        if (!id) return;

        let bucket = buckets.get(id);
        if (!bucket) {
            bucket = [];
            buckets.set(id, bucket);
        }
        bucket.push(entry);
        const overflow = bucket.length - maxPerAccount;
        if (overflow > 0) bucket.splice(0, overflow);

        if (!timer) {
            timer = setTimeout(flush, intervalMs);
            // 不能因为一个待发批次吊住进程退出。
            (timer as any).unref?.();
        }
    }

    function setEmitter(fn: BatchEmitter | null): void {
        emitter = typeof fn === 'function' ? fn : null;
    }

    function pendingAccountCount(): number {
        return buckets.size;
    }

    function pendingCount(): number {
        let total = 0;
        for (const logs of buckets.values()) total += logs.length;
        return total;
    }

    return { push, flush, reset, setEmitter, pendingAccountCount, pendingCount };
}

module.exports = {
    createRealtimeLogBatcher,
    DEFAULT_INTERVAL_MS,
    DEFAULT_MAX_PER_ACCOUNT,
};
