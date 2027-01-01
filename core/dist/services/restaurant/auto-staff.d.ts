export declare const AUTO_STAFF: unique symbol;
export declare function employmentId(value: unknown): string;
export declare function recordManualHire(target: any, reply: any): void;
/**
 * 手动招聘前置校验：实时拉取 employOverview，拦截已达总人数上限、单岗配额上限或已在岗重复招聘。
 */
export declare function verifyManualHire(target: any, rpc: any): Promise<void>;
export declare function verifyOffer(target: any, policy: any, rpc: any): Promise<void>;
export declare function confirmHire(target: any, reply: any, policy: any): void;
export interface HirePlanChoice {
    source: 1 | 2;
    role: number;
    roleCount: number;
    seat: string;
    cfg: number;
    targetId: string;
    name: string;
    optionId: number;
    wage: number;
    durationSec: number;
    hours: number;
    gradeGain: number;
    newTypeCount: number;
    peakGrade: number;
    exactRoleMatch: number;
    roleSpecialistCompetition: number;
    hasMatchingBuff: number;
    backupGrade: number;
    specialty: string;
}
export interface DismissReplacePlan {
    dismissEmploymentId: string;
    dismissName: string;
    dismissRole: number;
    dismissPriority: 1 | 2 | 3;
    dismissIsRobot: 0 | 1;
    dismissReason: string;
    dismissMaxGrade: number;
    dismissExpireAtMs: number;
    preMove?: {
        employmentId: string;
        name: string;
        fromRole: StaffRole;
        toRole: StaffRole;
    };
    hire: HirePlanChoice;
}
export interface StaffCountdownWatch {
    key: string;
    source: 1 | 2;
    cfg: number;
    targetId: string;
    name: string;
    state: 2 | 3;
    availableUntilMs: number;
    role: number;
    peakGrade: number;
    gradeGain: number;
    specialty: string;
}
export interface RoleTargets {
    1: number;
    2: number;
    3: number;
    stoveCount: number;
}
/** 统计餐厅当前布局中已摆放的灶台数量；未读取到布局时返回 null。 */
export declare function countStoves(state: any): number | null;
/**
 * 按餐厅灶台数计算各岗位目标人数：
 * - 厨师（1）= 灶台数量（不超过总容量及服务端单岗上限）
 * - 安保（3）= 1 人（允许雇佣安保且总容量 >= 2 时）
 * - 服务员（2）= 剩余全部名额（同时预留厨师和安保的空位，避免服务员占满或全员厨师）
 */
export declare function computeRoleTargets(state: any, roles: number[]): RoleTargets | null;
declare const ROLE_IDS: readonly [1, 2, 3];
type StaffRole = typeof ROLE_IDS[number];
/**
 * 计算在岗员工切换岗位时应达到的最终人数。
 * 与雇佣目标不同，这里按完整容量计算最终配比；未勾选的岗位保留现有员工，
 * 只在勾选岗位之间重新分配剩余容量。
 */
export declare function computeRebalanceTargets(state: any, roles: number[]): RoleTargets | null;
export interface RoleChangePlan {
    employmentId: string;
    name: string;
    from: StaffRole;
    to: StaffRole;
}
/**
 * 为当前在岗员工生成可执行的换岗计划：
 * 1. 先消除超出灶台配比上限的岗位，把人调到仍有缺口的岗位；
 * 2. 再在不突破目标人数的前提下，把岗位特长更对口的人换到对应岗位；
 * 3. 只调整可换岗（有雇佣编号且 canChangeJob !== false）且属于允许岗位的员工；
 * 4. 按目标岗位配额模拟排序，避免目标岗位满员时先调入后调出。
 */
export declare function planRoleRebalance(state: any, roles: number[]): RoleChangePlan[];
/** 调整前复核官方当前状态，避免对不可换岗、已离岗或目标岗位已满的员工提交请求。 */
export declare function verifyStaffJobChange(staffId: string, job: number, policy: any, rpc: any): Promise<{
    staff: any;
    from: StaffRole;
}>;
/** 校验 ChangeStaffJob 回执中的员工编号和目标岗位，未确认时标记结果未知。 */
export declare function confirmStaffJobChange(staffId: string, job: number, reply: any): any;
/** 按特长净增益最高品阶解析目标招聘时长（小时）；关闭按等级匹配时沿用统一班次。 */
export declare function resolveTargetHireHours(auto: any, effectiveGrade: number): number;
/** 为候选人选择最接近目标时长且符合单次/余额预算的可用档位；开启降级时按 targetHours -> 12 -> 6 向下回落。 */
export declare function selectHireTierForCandidate(options: any[], targetHours: number, budget: {
    cap: number;
    perAction: number;
    availableCoins: number;
}, allowFallback: boolean): {
    optionId: number;
    wage: number;
    durationSec: number;
    hours: number;
} | null;
/** 手动解雇员工后清理对应岗位的本地席位冷却锁，避免后续自动招聘无法补位。 */
export declare function clearSeatLocksOnManualDismiss(role?: number): void;
/** 根据当前在岗空位、灶台配比、已激活特长、候选人特长品阶与岗位对口关系，选出最优的单次雇佣方案。 */
export declare function selectBestHirePlan(state: any, auto: any, ctx: {
    gid: string;
    lockedSeats?: Record<string, number>;
    availableCoins: number;
    nowMs?: number;
}): HirePlanChoice | null;
/**
 * 满员（或无直接可雇空位）时，评估是否存在值得「解雇旧员工 + 雇佣高阶特长候选」的净提升方案。
 * 淘汰优先级：1) 无有效特长员工；2) 全部有效特长已被其他在岗员工覆盖或被新候选人同类型严格升级的员工。
 * 绝不解雇会造成任何特长丢失或降级的核心员工，且必须在解雇前确认新候选人预算充足。
 */
export declare function selectBestDismissReplacePlan(state: any, auto: any, ctx: {
    gid: string;
    availableCoins: number;
}): DismissReplacePlan | null;
/** 获取当前已记录的高阶候选倒计时列表（按最早可雇时间排序）。 */
export declare function getStaffCountdownWatches(gid?: string): StaffCountdownWatch[];
/** 清理已记录的高阶候选倒计时（关闭自动化、切号或停止调度时调用）。 */
export declare function clearStaffCountdownWatches(gid?: string): void;
/**
 * 扫描人才市场中处于倒计时（打工中 state=2 / 休息中 state=3）的高阶特长候选人，
 * 返回值得在倒计时结束后自动唤醒并雇佣/替换的倒计时观察列表（按结束时间升序）。
 */
export declare function collectHighBuffCountdowns(state: any, auto: any, ctx: {
    gid: string;
    availableCoins?: number;
    nowMs?: number;
}): StaffCountdownWatch[];
/** 自动解雇前复核在岗状态与待雇替换候选人报价，避免先裁员却雇不到人。 */
export declare function verifyDismissStaff(staffId: string, policy: any, rpc: any): Promise<{
    staff: any;
}>;
/** 校验 DismissStaff 回执中的员工编号，未确认时标记结果未知。 */
export declare function confirmDismissStaff(staffId: string, reply: any, policy: any): void;
export declare function autoHire(auto: any, guard: any): Promise<{
    changed: boolean;
    detail: string;
}>;
export declare function autoClaimWage(guard: any): Promise<{
    changed: boolean;
    detail: any;
}>;
export {};
//# sourceMappingURL=auto-staff.d.ts.map