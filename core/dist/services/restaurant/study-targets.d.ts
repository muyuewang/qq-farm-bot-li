export {};
export interface StudyTaskTarget {
    gid: string;
    recipeId: number;
}
/** 识别好友列表中头像为系统机器人（img_botHead*）的机器人账号。 */
export declare function isBotAvatarUrl(url: unknown): boolean;
/**
 * 餐厅任务会下发类似「在好友 29309 的餐厅偷师『糖醋里脊』」的定向目标。
 * 优先读取 Task.params 中的菜谱 ID，旧回包缺少结构化参数时再从描述识别。
 */
export declare function activeStudyTaskTargets(tasks: any[]): StudyTaskTarget[];
//# sourceMappingURL=study-targets.d.ts.map