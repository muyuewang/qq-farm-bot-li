export {};
/**
 * 取出作物上的偷菜人 GID 列表（去重、字符串化）。
 *
 * - 已经是数组（proto 定义成 repeated int64 时）：直接归一化。
 * - 是 Buffer/Uint8Array：按两种候选编码依次尝试，任一严格命中即返回。
 * - 其它/解析失败：返回空数组（上层按「没有证据」处理）。
 */
export declare function parseStealerGids(value: unknown): string[];
/** 该作物是否已被指定 GID 偷过。 */
export declare function hasStealer(value: unknown, gid: unknown): boolean;
//# sourceMappingURL=stealers.d.ts.map