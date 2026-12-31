/** 餐厅日常自动化的巡查间隔（分钟）。默认沿用上游的 30 分钟：一轮包含好友巡查、偷师等长动作，太密会长期占住场景锁。 */
export declare const RESTAURANT_CHECK_MINUTES_DEFAULT = 30;
export declare const RESTAURANT_CHECK_MINUTES_LIMITS: {
    readonly min: 1;
    readonly max: 60;
};
/** 与上游餐厅数值项一致：非数字回落默认，其余取整后钳到 1–60，不因越界拒绝整份配置。 */
export declare function normalizeRestaurantCheckMinutes(value: unknown): number;
export declare const RESTAURANT_LIMITS: {
    restaurant_max_actions: number[];
    restaurant_max_seconds: number[];
    restaurant_restock_threshold: number[];
    restaurant_restock_target: number[];
    restaurant_coin_reserve: number[];
    restaurant_coin_limit: number[];
    restaurant_coin_daily: number[];
    restaurant_voucher_daily: number[];
    restaurant_diamond_daily: number[];
    restaurant_voucher_reserve: number[];
    restaurant_diamond_reserve: number[];
};
export declare const RESTAURANT_DEFAULTS: Record<keyof typeof RESTAURANT_LIMITS, number>;
export declare function normalizeRestaurantNumber(key: string, value: unknown): number;
//# sourceMappingURL=restaurant-automation.d.ts.map