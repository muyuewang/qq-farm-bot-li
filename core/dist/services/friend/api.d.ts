/**
 * 好友 API 底层操作 (protobuf 发送/接收)
 */
export declare function getAllFriends(forceSync?: boolean, priority?: 'low' | 'normal'): Promise<any>;
export declare function acceptFriends(gids: number[]): Promise<any>;
export declare function rejectFriends(gids: number[]): Promise<any>;
export declare function getApplications(): Promise<any>;
export declare function delFriend(gid: number): Promise<any>;
export declare function enterFriendFarm(friendGid: number, priority?: 'low' | 'normal'): Promise<any>;
export declare function leaveFriendFarm(friendGid: number, priority?: 'low' | 'normal'): Promise<void>;
export declare function helpWater(friendGid: number, landIds: number[], stopWhenExpLimit?: boolean): Promise<any>;
export interface HelpFarmingOutcome {
    effect: 'confirmed' | 'noop' | 'uncertain';
    operationCount: number;
    landCount: number;
    landIds: number[];
    operationLimits: any[];
    dogSkillGiftCount: number;
    code?: number;
    raw?: any;
}
export declare function helpFarming(friendGid: number, landIds: number[], stopWhenExpLimit?: boolean): Promise<HelpFarmingOutcome>;
export declare function stealHarvest(friendGid: number, landIds: number[]): Promise<any>;
/**
 * 密友帮收 / 帮种资格确认（进入好友农场后调用）。
 * 服务端按密友关系等级与对方隐私设置决定 can_help_harvest / can_help_plant。
 */
export declare function checkCanHelp(friendGid: number): Promise<{
    canHelpPlant: boolean;
    canHelpHarvest: boolean;
}>;
/** 密友帮收：与偷取共用 Harvest，仅 mode = HARVEST_MODE_HELP(3)、host_type = REAL(0)、reason = FRIEND(2)。 */
export declare function helpHarvest(friendGid: number, landIds: number[]): Promise<any>;
/** 密友帮种：消耗自己背包种子，mode = PLANT_MODE_HELP(2)、host_gid = 好友、reason = FRIEND(2)。 */
export declare function helpPlant(friendGid: number, seedId: number, landIds: number[]): Promise<any>;
export declare function putPlantItems(friendGid: number, landIds: number[], RequestType: any, ReplyType: any, method: string, propagateErrors?: boolean): Promise<number>;
export declare function putPlantItemsDetailed(friendGid: number, landIds: number[], RequestType: any, ReplyType: any, method: string, propagateErrors?: boolean): Promise<{
    ok: number;
    failed: any[];
    limitReached?: boolean;
}>;
export declare function putInsects(friendGid: number, landIds: number[], propagateErrors?: boolean): Promise<number>;
export declare function putWeeds(friendGid: number, landIds: number[], propagateErrors?: boolean): Promise<number>;
export declare function putInsectsDetailed(friendGid: number, landIds: number[], propagateErrors?: boolean): Promise<{
    ok: number;
    failed: any[];
    limitReached?: boolean;
}>;
export declare function putWeedsDetailed(friendGid: number, landIds: number[], propagateErrors?: boolean): Promise<{
    ok: number;
    failed: any[];
    limitReached?: boolean;
}>;
export declare function putSocialItem(friendGid: number, landId: number, itemId: number): Promise<any>;
//# sourceMappingURL=api.d.ts.map