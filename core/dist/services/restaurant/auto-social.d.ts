export declare function resetVisitPacer(): void;
export declare function clearStudyTuitionBlock(dispatchId?: string): void;
/** 清空偷师扫描进度（供测试与账号重置使用，不影响生产自动化流程）。 */
export declare function resetStudyScanPass(): void;
/** 从偷师派驻列表中计算最早需要唤醒结算的时间戳（毫秒）；无进行中/待结算任务返回 0。 */
export declare function extractActiveStudyEndMs(dispatches: any[], now?: number): number;
export declare function runFriendPatrol(snapshot: any, auto: any, guard?: any): Promise<any>;
export declare function runStudy(snapshot: any, auto: any, guard: any, onAttempt?: () => void): Promise<any>;
export declare function runRecall(snapshot: any, auto: any, guard?: any): Promise<any>;
//# sourceMappingURL=auto-social.d.ts.map