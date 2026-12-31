export {};
export interface LoginBudgetResult {
    /** 本次是否允许发起完整握手。 */
    allowed: boolean;
    /** 当前窗口内已用次数；不允许时为已用满的次数。 */
    used: number;
    /** 额度用尽时距离最早一次记录滑出窗口的毫秒数；有余量时为 0。 */
    retryAfterMs: number;
}
//# sourceMappingURL=login-budget.d.ts.map