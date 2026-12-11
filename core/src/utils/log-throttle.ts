export {};

/**
 * 日志重复抑制（只影响写盘与实时推送，不改变任何业务行为）。
 *
 * 为什么需要：日志里有大量「同一结论、同一参数、每轮重打」的条目，例如好友巡查每轮都报一次
 * 「经验已达上限，本轮跳过 N 位」、每次握手都报一遍 TSDK 宿主能力缺失。这些条目在排查时
 * 并不提供新信息，却把真正变化的那几条（掉线、超时、状态翻转）埋掉了。
 *
 * 这里按调用方显式声明的 key 做「时间窗 + 次数」抑制：
 *   - 窗口内前 maxPerWindow 条放行，其余丢弃并累计；
 *   - 窗口滚动到下一次放行时，把上一个窗口折叠的条数带出来，拼成「同类另有 N 条已折叠」，
 *     这样信息不丢，只是压缩成一条摘要；
 *   - key 由调用方决定粒度。想把「人数变化」当成新信息，就把人数拼进 key。
 *
 * 设计约束：
 *   - 绝不全局默认生效。只有显式传了 `meta.throttle` 的调用点才会被折叠，
 *     错误、掉线、超时这类必须逐条留痕的日志不受影响；
 *   - `LOG_PROBE_VERBOSE=1` 时整体放行，排查期间可以临时恢复全量；
 *   - 纯内存、无定时器，不给事件循环添负担。
 */

const DEFAULT_WINDOW_MS = 60000;
const DEFAULT_MAX_PER_WINDOW = 1;
/** key 数量上限，防止异常调用把 Map 撑爆。超限时整体清空重来，代价可忽略。 */
const MAX_TRACKED_KEYS = 512;

interface ThrottleSpec {
    key: string;
    windowMs?: number;
    maxPerWindow?: number;
}

interface ThrottleResult {
    allowed: boolean;
    /** 上一个窗口里被折叠掉的条数，放行时拼进消息。 */
    suppressed: number;
}

interface ThrottleEntry {
    windowStart: number;
    emitted: number;
    suppressed: number;
}

function isVerbose(): boolean {
    const flag = String(process.env.LOG_PROBE_VERBOSE || '').trim().toLowerCase();
    return flag === '1' || flag === 'true' || flag === 'yes' || flag === 'on';
}

function createLogThrottle(options: { now?: () => number } = {}) {
    const now = options.now || (() => Date.now());
    const entries = new Map<string, ThrottleEntry>();

    function take(spec: ThrottleSpec | null | undefined): ThrottleResult {
        const key = String(spec?.key || '').trim();
        if (!key || isVerbose()) return { allowed: true, suppressed: 0 };

        const windowMs = Math.max(1000, Number(spec?.windowMs) || DEFAULT_WINDOW_MS);
        const maxPerWindow = Math.max(1, Number(spec?.maxPerWindow) || DEFAULT_MAX_PER_WINDOW);
        const t = now();

        if (entries.size > MAX_TRACKED_KEYS) entries.clear();

        const entry = entries.get(key);
        if (!entry) {
            entries.set(key, { windowStart: t, emitted: 1, suppressed: 0 });
            return { allowed: true, suppressed: 0 };
        }

        if (t - entry.windowStart >= windowMs) {
            const suppressed = entry.suppressed;
            entries.set(key, { windowStart: t, emitted: 1, suppressed: 0 });
            return { allowed: true, suppressed };
        }

        if (entry.emitted < maxPerWindow) {
            entry.emitted += 1;
            return { allowed: true, suppressed: 0 };
        }

        entry.suppressed += 1;
        return { allowed: false, suppressed: 0 };
    }

    /** 清空某个 key 的状态，下一次调用重新计数。状态翻转时由调用方主动调用。 */
    function reset(key?: string): void {
        if (key === undefined) entries.clear();
        else entries.delete(String(key));
    }

    function stats(): Array<{ key: string; emitted: number; suppressed: number }> {
        return [...entries.entries()].map(([key, v]) => ({
            key,
            emitted: v.emitted,
            suppressed: v.suppressed,
        }));
    }

    return { take, reset, stats };
}

const sharedThrottle = createLogThrottle();

module.exports = {
    DEFAULT_WINDOW_MS,
    DEFAULT_MAX_PER_WINDOW,
    createLogThrottle,
    takeThrottle: (spec: ThrottleSpec | null | undefined) => sharedThrottle.take(spec),
    resetThrottle: (key?: string) => sharedThrottle.reset(key),
    throttleStats: () => sharedThrottle.stats(),
    isVerbose,
};
