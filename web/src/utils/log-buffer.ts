/**
 * 实时日志缓冲区。
 *
 * 面板原来的写法是 `logs.value.push(next)` 后紧跟
 * `logs.value = logs.value.slice(-500)`：数组一旦填满，每来一条日志就整体换一次
 * 引用，触发 RunLogPanel 里 allLogs / logGroups 两个 computed 全量重算（500 项
 * 拷贝 + 两遍 filter + sort + 每条一次正则），再叠一次全列表 vnode diff。日志一密
 * 主线程就被这些重算打满，表现为「页面发涩」。
 *
 * 这里改成就地追加、就地裁剪：数组引用保持不变，依赖数组内容的 computed 在一次
 * 渲染周期内只会重算一次。
 */

export const LOG_BUFFER_LIMIT = 500;

function resolveLimit(limit: number): number {
    const num = Math.floor(Number(limit));
    if (!Number.isFinite(num) || num <= 0) return LOG_BUFFER_LIMIT;
    return num;
}

/** 裁剪到上限，保留最新的 limit 条；就地修改。 */
export function trimLogs(target: any[], limit: number = LOG_BUFFER_LIMIT): number {
    if (!Array.isArray(target)) return 0;
    const overflow = target.length - resolveLimit(limit);
    if (overflow > 0) target.splice(0, overflow);
    return target.length;
}

/** 就地追加并裁剪，保持 target 引用不变。 */
export function appendLogs(
    target: any[],
    incoming: readonly any[] | null | undefined,
    limit: number = LOG_BUFFER_LIMIT,
): number {
    if (!Array.isArray(target)) return 0;
    if (incoming && incoming.length > 0) {
        for (let i = 0; i < incoming.length; i++) target.push(incoming[i]);
    }
    return trimLogs(target, limit);
}

/** 就地替换全部内容，保持 target 引用不变（用于订阅快照）。 */
export function replaceLogs(
    target: any[],
    incoming: readonly any[] | null | undefined,
    limit: number = LOG_BUFFER_LIMIT,
): number {
    if (!Array.isArray(target)) return 0;
    const keep = resolveLimit(limit);
    const next = Array.isArray(incoming) ? incoming : [];
    const sliced = next.length > keep ? next.slice(next.length - keep) : next;
    target.splice(0, target.length, ...sliced);
    return target.length;
}
