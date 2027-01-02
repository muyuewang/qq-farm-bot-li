export declare const AUTO_STAFF: unique symbol;
export interface PlaceholderEntry {
    employmentId?: string;
    staffId?: string;
    cfgId?: number;
    uid?: string;
    name: string;
    role: number;
    source: 1 | 2;
    hiredAtMs: number;
    endAtMs: number;
    reason: 'no_specialty_fallback' | 'robot_no_buff';
}
export type StaffAutoReasonCode = '' | 'no_role_enabled' | 'placeholder_hired_waiting_replacement' | 'replacement_candidate_unavailable' | 'placeholder_replace_disabled' | 'placeholder_replace_budget_insufficient' | 'no_candidates' | 'all_candidates_busy_or_resting' | 'no_qualified_specialty' | 'budget_insufficient' | 'slots_full_dismiss_disabled' | 'all_blacklisted' | 'daily_hire_limit_reached' | 'market_unavailable' | 'candidate_refresh_delayed' | 'replace_hire_failed_after_dismiss' | 'outcome_unknown';
export interface StaffAutoStatus {
    status: 'idle' | 'hired' | 'replaced' | 'placeholder_waiting' | 'watching' | 'blocked' | 'unknown_outcome';
    reasonCode: StaffAutoReasonCode;
    reasonText: string;
    updatedAtMs: number;
    nextWakeAtMs: number;
    placeholderCount: number;
    nextWatchTarget?: {
        kind: 'employee_expire' | 'candidate_ready';
        name: string;
        state: number;
        endAtMs: number;
        peakGrade: number;
    } | null;
    lastAction?: {
        action: 'hire' | 'hire_placeholder' | 'replace' | 'replace_placeholder';
        hiredName: string;
        role: number;
        buffSummary: string;
        wage: number;
        durationHours: number;
        replacedName?: string;
        atMs: number;
    } | null;
}
export declare function employmentId(value: unknown): string;
/** 判断在岗员工是否为占位员工（命中本地占位记录，或为无特长系统机器人）。 */
export declare function isPlaceholderEmployee(emp: any, placeholders?: Record<string, PlaceholderEntry>): boolean;
export declare function getPlaceholderInfo(emp: any, placeholders?: Record<string, PlaceholderEntry>): {
    isPlaceholder: boolean;
    placeholderReason: 'no_specialty_fallback' | 'robot_no_buff' | '';
};
/** 安全读取当前账号的占位员工映射（只读快照用，失败不抛错）。 */
export declare function loadPlaceholdersForGid(gidInput?: string): Record<string, PlaceholderEntry>;
/** 清理已离岗或已过期的占位记录。 */
export declare function prunePlaceholders(employees: any[], nowMsInput?: number): Record<string, PlaceholderEntry>;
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
    tier: 1 | 2 | 3;
    isPlaceholderFallback: boolean;
}
export interface DismissReplacePlan {
    dismissEmploymentId: string;
    dismissName: string;
    dismissRole: number;
    dismissPriority: 0 | 1 | 2 | 3;
    dismissIsRobot: 0 | 1;
    dismissIsPlaceholder: boolean;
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
    kind?: 'employee_expire' | 'candidate_ready';
    employmentId?: string;
    isPlaceholder?: boolean;
    source: 1 | 2;
    cfg: number;
    targetId: string;
    name: string;
    state: 2 | 3;
    availableUntilMs: number;
    endAtMs?: number;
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
/** 手动解雇员工后清理对应岗位的本地席位冷却锁及占位记录，避免后续自动招聘无法补位。 */
export declare function clearSeatLocksOnManualDismiss(role?: number, dismissedEmploymentId?: string): void;
/** 根据当前在岗空位、灶台配比、已激活特长、候选人特长品阶与岗位对口关系，选出最优的单次雇佣方案（3 级分层）。 */
export declare function selectBestHirePlan(state: any, auto: any, ctx: {
    gid: string;
    lockedSeats?: Record<string, number>;
    availableCoins: number;
    nowMs?: number;
    cooldownKeys?: Set<string>;
}): HirePlanChoice | null;
/**
 * 满员（或无直接可雇空位）时，评估是否存在值得「解雇旧员工 + 雇佣高阶特长候选」的净提升方案。
 * 淘汰优先级：
 * 0) 占位员工（本地占位记录或无特长机器人，受 restaurant_auto_replace_placeholder 控制，不受 restaurant_auto_dismiss=false 阻断）；
 * 1) 无有效特长员工；
 * 2) 全部有效特长已被其他在岗员工覆盖或被新候选人同类型严格升级的员工；
 * 3) 低阶特长员工（严格低于门槛品阶及新候选品阶）。
 * 绝不解雇会造成任何特长丢失或降级的核心员工，绝不因无特长候选辞退任何员工，且必须在解雇前确认新候选人预算充足。
 */
export declare function selectBestDismissReplacePlan(state: any, auto: any, ctx: {
    gid: string;
    availableCoins: number;
    placeholders?: Record<string, PlaceholderEntry>;
    cooldownKeys?: Set<string>;
}): DismissReplacePlan | null;
/** 获取当前已记录的高阶候选倒计时列表（按最早可雇时间排序）。 */
export declare function getStaffCountdownWatches(gid?: string): StaffCountdownWatch[];
/** 获取全部倒计时观察项（含在岗员工到期与高阶候选休息/打工结束）。 */
export declare function getAllStaffCountdownWatches(gid?: string): StaffCountdownWatch[];
export declare function getStaffAutoStatus(gid?: string): StaffAutoStatus | null;
export declare function clearStaffAutoStatus(gid?: string): void;
/** 清理已记录的高阶候选倒计时（关闭自动化、切号或停止调度时调用）。 */
export declare function clearStaffCountdownWatches(gid?: string): void;
export declare function markTargetCooldown(gid: string, candKey: string, nowMs?: number, durationMs?: number): void;
export declare function getActiveTargetCooldowns(gid: string, nowMs?: number): Set<string>;
/** 扫描当前在岗员工到期时间（含占位员工），用于在离岗后准点唤醒补位。 */
export declare function collectEmployeeExpireWatches(state: any, auto: any, ctx: {
    gid: string;
    nowMs?: number;
    placeholders?: Record<string, PlaceholderEntry>;
}): StaffCountdownWatch[];
/**
 * 扫描人才市场中处于倒计时（打工中 state=2 / 休息中 state=3）的高阶特长候选人，
 * 返回值得在倒计时结束后自动唤醒并雇佣/替换的倒计时观察列表（按结束时间升序）。
 */
export declare function collectHighBuffCountdowns(state: any, auto: any, ctx: {
    gid: string;
    availableCoins?: number;
    nowMs?: number;
    placeholders?: Record<string, PlaceholderEntry>;
}): StaffCountdownWatch[];
/** 合并追踪「在岗员工到期」与「高阶候选打工/休息结束」两类倒计时，按最早到期时间升序返回。 */
export declare function collectStaffCountdownWatches(state: any, auto: any, ctx: {
    gid: string;
    availableCoins?: number;
    nowMs?: number;
    placeholders?: Record<string, PlaceholderEntry>;
}): StaffCountdownWatch[];
/** 自动解雇前复核在岗状态与待雇替换候选人报价，避免先裁员却雇不到人。 */
export declare function verifyDismissStaff(staffId: string, policy: any, rpc: any): Promise<{
    staff: any;
}>;
/** 校验 DismissStaff 回执中的员工编号，未确认时标记结果未知。 */
export declare function confirmDismissStaff(staffId: string, reply: any, policy: any): void;
export declare function autoHire(auto: any, guard: any): Promise<any>;
export declare function autoClaimWage(guard: any): Promise<{
    changed: boolean;
    detail: any;
}>;
export {};
//# sourceMappingURL=auto-staff.d.ts.map