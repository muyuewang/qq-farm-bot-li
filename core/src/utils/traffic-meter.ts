export {};

/**
 * Gateway 流量计数器（纯数据结构，不带定时器、不改变任何发送行为）。
 *
 * 为什么需要：现有的班次限制管的是「同时在途几个请求」，而服务端如果对我们的行为有意见，
 * 看的是「每秒收到几个请求」。这两件事在快速短请求下完全脱钩——in-flight 一直是 2~3，
 * 瞬时速率照样能到 20+/s。但日志里没有任何 per-request 记录，client_seq 只能从 5 秒节流
 * 的压力日志里采样，所以真实速率曲线一直是测不出来的。
 *
 * 这里按秒维护一个环形桶，记录出站请求（带班次和方法名）与入站帧（回包 / 主动推送），
 * 用来回答两个问题：掉线前那几十秒到底发了多少、服务端是完全不回还是只回推送。
 */

const TRAFFIC_BUCKET_MS = 1000;
const TRAFFIC_RETENTION_MS = 120000;
const TRAFFIC_TOP_METHODS = 6;

/** 定时流量日志的间隔。没有流量的窗口不打日志，避免空连接刷屏。 */
const TRAFFIC_STATS_LOG_INTERVAL_MS = 60000;

interface TrafficBucket {
    sec: number;
    outbound: number;
    responseIn: number;
    pushIn: number;
    byClass: Map<string, number>;
    byMethod: Map<string, number>;
}

interface TrafficWindowStats {
    windowMs: number;
    outbound: number;
    responseIn: number;
    pushIn: number;
    avgRps: number;
    peakRps: number;
    peakSec: number;
    coveredSec: number;
    byClass: Array<[string, number]>;
    topMethods: Array<[string, number]>;
}

function emptyBucket(sec: number): TrafficBucket {
    return { sec, outbound: 0, responseIn: 0, pushIn: 0, byClass: new Map(), byMethod: new Map() };
}

function mergeCount(target: Map<string, number>, key: string, delta: number): void {
    target.set(key, (target.get(key) || 0) + delta);
}

function createTrafficMeter() {
    const bucketCount = Math.max(2, Math.ceil(TRAFFIC_RETENTION_MS / TRAFFIC_BUCKET_MS));
    const buckets: TrafficBucket[] = [];
    for (let i = 0; i < bucketCount; i++) buckets.push(emptyBucket(-1));

    function bucketFor(now: number): TrafficBucket {
        const sec = Math.floor(now / TRAFFIC_BUCKET_MS);
        const slot = buckets[sec % bucketCount];
        if (slot.sec !== sec) {
            slot.sec = sec;
            slot.outbound = 0;
            slot.responseIn = 0;
            slot.pushIn = 0;
            slot.byClass.clear();
            slot.byMethod.clear();
        }
        return slot;
    }

    function bump(map: Map<string, number>, key: string): void {
        map.set(key, (map.get(key) || 0) + 1);
    }

    function recordOutbound(requestClass: string | null | undefined, methodName: string | null | undefined, now: number = Date.now()): void {
        const bucket = bucketFor(now);
        bucket.outbound += 1;
        bump(bucket.byClass, String(requestClass || 'foreground'));
        bump(bucket.byMethod, String(methodName || 'unknown'));
    }

    function recordInbound(kind: 'response' | 'push', now: number = Date.now()): void {
        const bucket = bucketFor(now);
        if (kind === 'push') bucket.pushIn += 1;
        else bucket.responseIn += 1;
    }

    /** 清零。新连接建立时调用，避免把上一条连接的速率算进来。 */
    function reset(now: number = Date.now()): void {
        const sec = Math.floor(now / TRAFFIC_BUCKET_MS);
        for (const bucket of buckets) {
            bucket.sec = sec - bucketCount;
            bucket.outbound = 0;
            bucket.responseIn = 0;
            bucket.pushIn = 0;
            bucket.byClass.clear();
            bucket.byMethod.clear();
        }
    }

    function snapshot(windowMs: number, now: number = Date.now()): TrafficWindowStats {
        const winSec = Math.max(1, Math.min(bucketCount, Math.ceil(Math.max(0, Number(windowMs) || 0) / TRAFFIC_BUCKET_MS)));
        const endSec = Math.floor(now / TRAFFIC_BUCKET_MS);
        const startSec = endSec - winSec + 1;
        const byClass = new Map<string, number>();
        const byMethod = new Map<string, number>();
        let outbound = 0;
        let responseIn = 0;
        let pushIn = 0;
        let peakRps = 0;
        let peakSec = 0;
        let coveredSec = 0;
        for (let sec = startSec; sec <= endSec; sec++) {
            const bucket = buckets[((sec % bucketCount) + bucketCount) % bucketCount];
            if (bucket.sec !== sec) continue;
            coveredSec += 1;
            outbound += bucket.outbound;
            responseIn += bucket.responseIn;
            pushIn += bucket.pushIn;
            if (bucket.outbound > peakRps) {
                peakRps = bucket.outbound;
                peakSec = sec;
            }
            for (const [k, v] of bucket.byClass) mergeCount(byClass, k, v);
            for (const [k, v] of bucket.byMethod) mergeCount(byMethod, k, v);
        }
        const seconds = winSec;
        return {
            windowMs: seconds * TRAFFIC_BUCKET_MS,
            outbound,
            responseIn,
            pushIn,
            avgRps: Math.round((outbound / seconds) * 100) / 100,
            peakRps,
            peakSec,
            coveredSec,
            byClass: [...byClass.entries()].sort((a, b) => b[1] - a[1]),
            topMethods: [...byMethod.entries()].sort((a, b) => b[1] - a[1]).slice(0, TRAFFIC_TOP_METHODS),
        };
    }

    /** 压成一行，塞进已有的告警日志里，让每条掉线日志自带取证数据。 */
    function formatWindow(windowMs: number, now: number = Date.now()): string {
        const s = snapshot(windowMs, now);
        const classes = s.byClass.map(([k, v]) => `${k}:${v}`).join(',');
        const methods = s.topMethods.map(([k, v]) => `${k}x${v}`).join(',');
        // 峰值所在秒距今几秒：用来看出站突发和下行字节冻结是不是发生在同一秒。
        const peakAgeSec = s.peakRps > 0 ? Math.max(0, Math.floor(now / TRAFFIC_BUCKET_MS) - s.peakSec) : -1;
        return `rps=${s.avgRps} peak=${s.peakRps}/s out=${s.outbound} in(回包=${s.responseIn},推送=${s.pushIn})`
            + `${classes ? ` 班次[${classes}]` : ''}`
            + `${methods ? ` 方法[${methods}]` : ''}`
            + `${peakAgeSec >= 0 ? ` 峰值在-${peakAgeSec}s` : ''}`;
    }

    return { recordOutbound, recordInbound, reset, snapshot, formatWindow };
}

/** 常规流量日志的间隔。每分钟仍会采样（停顿探针依赖这个节拍），但只在异常或满窗口时输出一行。 */
const TRAFFIC_QUIET_REPORT_INTERVAL_MS = 5 * 60 * 1000;
/** 单秒出站超过这个量按异常处理，立即输出完整明细。掉线前实测峰值是 10/s。 */
const TRAFFIC_ALERT_PEAK_RPS = 8;

/**
 * 是否值得立刻打一条完整流量日志。
 * 只看「已经出现异常迹象」的三件事，正常巡检一律走静默累积。
 */
function isTrafficCongested(
    stats: TrafficWindowStats,
    extras: { pending?: number; queued?: number } = {},
): boolean {
    if (stats.peakRps >= TRAFFIC_ALERT_PEAK_RPS) return true;
    if ((extras.pending || 0) >= 3) return true;
    if ((extras.queued || 0) > 0) return true;
    // 有出站、却一个回包都没有：服务端已经不回了，比速率更值得看。
    if (stats.outbound >= 5 && stats.responseIn === 0) return true;
    return false;
}

/** 静默期的紧凑格式：保留速率、总量、峰值，去掉班次与方法明细。 */
function formatCompact(stats: TrafficWindowStats, windowLabel: string): string {
    return `${windowLabel} ${stats.windowMs / 60000}min: rps=${stats.avgRps} peak=${stats.peakRps}/s`
        + ` out=${stats.outbound} 回包=${stats.responseIn} 推送=${stats.pushIn}`;
}

function emptyWindowStats(windowMs: number): TrafficWindowStats {
    return {
        windowMs,
        outbound: 0,
        responseIn: 0,
        pushIn: 0,
        avgRps: 0,
        peakRps: 0,
        peakSec: 0,
        coveredSec: 0,
        byClass: [],
        topMethods: [],
    };
}

/** 把多个窗口累加成一段，用于静默期攒够 5 分钟再输出。 */
function mergeWindowStats(list: TrafficWindowStats[]): TrafficWindowStats {
    const merged = emptyWindowStats(0);
    for (const s of list) {
        merged.windowMs += s.windowMs;
        merged.outbound += s.outbound;
        merged.responseIn += s.responseIn;
        merged.pushIn += s.pushIn;
        merged.peakRps = Math.max(merged.peakRps, s.peakRps);
        if (s.peakRps > 0 && s.peakSec) merged.peakSec = s.peakSec;
    }
    const minutes = Math.max(1, merged.windowMs / 60000);
    merged.avgRps = Math.round((merged.outbound / (minutes * 60)) * 100) / 100;
    return merged;
}

module.exports = {
    TRAFFIC_BUCKET_MS,
    TRAFFIC_RETENTION_MS,
    TRAFFIC_STATS_LOG_INTERVAL_MS,
    TRAFFIC_QUIET_REPORT_INTERVAL_MS,
    TRAFFIC_ALERT_PEAK_RPS,
    createTrafficMeter,
    isTrafficCongested,
    formatCompact,
    mergeWindowStats,
};
