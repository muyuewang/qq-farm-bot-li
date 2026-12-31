"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const network = require('../../utils/network');
const { types } = require('../../utils/proto');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const { logWarn } = require('../../utils/utils');
const { error } = require('./model');
const ROUTES = {
    cells: ['homesteadpb.HomesteadService', 'AllCells', 'RanchAllCells'],
    buildings: ['homesteadpb.HomesteadService', 'GetBuildingList', 'RanchGetBuildingList'],
    facility: ['homesteadpb.HomesteadService', 'GetFacilityDetail', 'RanchGetFacilityDetail'],
    activateShed: ['homesteadpb.HomesteadService', 'ActivateFacility', 'RanchActivateFacility'],
    activateFacility: ['homesteadpb.HomesteadService', 'ActivateFacility', 'RanchActivateFacility'],
    lab: ['ranchlabpb.RanchLabService', 'GetLabInfo', 'RanchGetLabInfo'],
    research: ['ranchlabpb.RanchLabService', 'ResearchAnimal', 'RanchResearchAnimal'],
    decor: ['ranchdecorpb.RanchDecorService', 'GetRanchDecorPanel', 'RanchGetRanchDecorPanel'],
    placeDecor: ['ranchdecorpb.RanchDecorService', 'PlaceDecor', 'RanchPlaceDecor'],
    recallDecor: ['ranchdecorpb.RanchDecorService', 'RecallDecor', 'RanchRecallDecor'],
    claimDecorReward: ['ranchdecorpb.RanchDecorService', 'ClaimDecorRewards', 'RanchClaimDecorRewards'],
    upgrade: ['homesteadpb.HomesteadService', 'UpgradeBuilding', 'RanchUpgradeBuilding'],
    speedUpUpgrade: ['homesteadpb.HomesteadService', 'SpeedUpBuildingUpgrade', 'RanchSpeedUpBuildingUpgrade'],
    completeUpgrade: ['homesteadpb.HomesteadService', 'CompleteBuildingUpgrade', 'RanchCompleteBuildingUpgrade'],
    addGrass: ['homesteadpb.FeedMachineService', 'AddFeed', 'RanchAddFeed'],
    animals: ['animalpb.AnimalService', 'GetRanchDetail', 'RanchGetRanchDetail'],
    enterFriend: ['visitpb.VisitService', 'EnterHomestead', 'RanchEnterHomestead'],
    leaveFriend: ['visitpb.VisitService', 'LeaveHomestead', 'RanchLeaveHomestead'],
    steal: ['animalpb.AnimalService', 'StealProduce', 'RanchStealProduce'],
    place: ['animalpb.AnimalService', 'PlaceAnimal', 'RanchPlaceAnimal'],
    produce: ['animalpb.AnimalService', 'TriggerProduce', 'RanchTriggerProduce'],
    harvest: ['animalpb.AnimalService', 'HarvestRanch', 'RanchHarvestRanch'],
    feed: ['animalpb.AnimalService', 'FeedAnimal', 'RanchFeedAnimal'],
    clean: ['animalpb.RanchService', 'CleanAllRanch', 'RanchCleanAllRanch'],
    stroke: ['animalpb.RanchService', 'StrokeAnimal', 'RanchStrokeAnimal'],
    opTimes: ['animalpb.RanchService', 'GetRanchOpTimes', 'RanchGetRanchOpTimes'],
    release: ['animalpb.AnimalService', 'DonateAnimal', 'RanchDonateAnimal'],
    putMosquito: ['animalpb.RanchService', 'PutHazard', 'RanchPutHazard'],
    bag: ['itempb.ItemService', 'GetBag', 'RanchGetBag'],
    bagTabs: ['itempb.ItemService', 'GetBagTab', 'RanchGetBagTab'],
    lockItems: ['itempb.ItemService', 'LockItems', 'LockItems'],
    unlockItems: ['itempb.ItemService', 'UnlockItems', 'UnlockItems'],
    sell: ['itempb.ItemService', 'Sell', 'RanchSell'],
    useCan: ['itempb.ItemService', 'Use', 'RanchUse'],
    useItem: ['itempb.ItemService', 'Use', 'Use', 'UseReply'],
    shopProfiles: ['shoppb.ShopService', 'ShopProfiles', 'ShopProfiles'],
    shop: ['shoppb.ShopService', 'ShopInfo', 'ShopInfo'],
    buy: ['shoppb.ShopService', 'BuyGoods', 'BuyGoods'],
    market: ['shoppb.ShopService', 'RotationShopInfo', 'RanchRotationShopInfo'],
    exchange: ['shoppb.ShopService', 'RotationBuyGoods', 'RanchRotationBuyGoods'],
    tasks: ['taskpb.TaskService', 'TaskInfo', 'TaskInfo'],
    claimTask: ['taskpb.TaskService', 'ClaimTaskReward', 'ClaimTaskReward'],
    claimTasks: ['taskpb.TaskService', 'BatchClaimTaskReward', 'BatchClaimTaskReward'],
    reportTask: ['taskpb.TaskService', 'ClientReportProgress', 'ClientReportProgress'],
    book: ['illustratedpb.IllustratedService', 'GetIllustratedListV2', 'RanchGetIllustratedListV2'],
    bookLevels: ['illustratedpb.IllustratedService', 'GetIllustratedLevelListV2', 'GetIllustratedLevelListV2'],
    clearBookNew: ['illustratedpb.IllustratedService', 'ClearNewUnlockedFruitsV2', 'ClearNewUnlockedFruitsV2'],
    weightBook: ['illustratedpb.IllustratedService', 'GetRanchWeightScoreV2', 'RanchGetRanchWeightScoreV2'],
    claimBook: ['illustratedpb.IllustratedService', 'ClaimAllRewardsV2', 'RanchClaimAllRewardsV2'],
    claimWeight: ['illustratedpb.IllustratedService', 'ClaimRanchWeightScoreRewardV2', 'RanchClaimRanchWeightScoreRewardV2'],
    checkShare: ['sharepb.ShareService', 'CheckCanShare', 'CheckCanShare'],
    reportShare: ['sharepb.ShareService', 'ReportShare', 'RanchReportShare'],
    claimShare: ['sharepb.ShareService', 'ClaimShareReward', 'RanchClaimShareReward'],
    activities: ['activitypb.ActivityService', 'List', 'ActivityList'],
    canShop: ['mallpb.MallService', 'GetMallListBySlotType', 'GetMallListBySlotType', 'GetMallListBySlotTypeResponse'],
    buyCan: ['mallpb.MallService', 'Purchase', 'Purchase', 'PurchaseResponse'],
};
async function rpc(route, input = {}, writing = false) {
    const [service, method, type, replyType] = ROUTES[route];
    const request = types[`${type}Request`];
    const body = request.encode(request.fromObject(input)).finish();
    const context = getAmbientSendContext();
    const reply = await network.sendMsgAsync(`gamepb.${service}`, method, body, {
        beforeSend: () => context?.check(`gamepb.${service}`, method) || null,
        onSent: () => { if (writing)
            context?.onSent(`gamepb.${service}`, method); },
    });
    return types[replyType || `${type}Reply`].decode(reply.body);
}
function isUnlocked() {
    return network.getUserState().unlockedSceneIds.includes(2);
}
function inScene(run) {
    return runExclusiveAutomationTask('ranch.scene', async () => {
        if (!isUnlocked())
            throw error('RANCH_LOCKED', '牧场尚未解锁，请先在游戏中完成开启条件');
        const previous = network.getUserState().globalSceneId;
        const socket = network.getWs();
        let result;
        try {
            const scene = previous === 2 ? null : await network.loginGameScene(2);
            const cells = scene ? types.RanchSceneData.decode(scene.big_farm_scene_ext_data).homestead_cells : null;
            result = await run(cells);
            return result;
        }
        finally {
            if (previous !== 2 && network.getWs() === socket) {
                try {
                    // 调用方取消后仍在原队列任务中恢复场景。
                    await runWithSendContext({ check: () => null, onSent: () => { } }, () => network.loginGameScene(previous));
                }
                catch (error) {
                    /**
                     * 恢复场景失败不要直接杀掉整条连接。
                     *
                     * 旧实现一失败就调 invalidateGameScene() 强制断线重登，而恢复场景用的是
                     * PlayerSceneLogin —— 恰恰是网关最容易被挤掉、也最容易超时的一个请求。
                     * 于是形成死循环：网关一拥挤 → PlayerSceneLogin 超时 → 强制断线 → 重连后
                     * 又立刻堆上一批后台请求 → 再次拥挤 → 再次超时掉线。
                     * 实测这条链把账号掐掉 30 次（source=game_scene_unknown），
                     * 且期间整条连接只收推送不回包（in(回包=0,推送=2)），
                     * 表现就是「别的模块偶发超时、宠物旅行一直进不去」——
                     * 因为 GetTravelInfo 排在被挤爆的队列里，永远等不到回包。
                     *
                     * 现在改成：先重试一次（给拥塞的网关一次机会），
                     * 仍失败只标记「需要刷新核对」，把连接留着给其它模块继续用。
                     */
                    let restored = false;
                    let lastError = error;
                    for (let attempt = 0; attempt < 2 && !restored; attempt++) {
                        try {
                            await runWithSendContext({ check: () => null, onSent: () => { } }, () => network.loginGameScene(previous));
                            restored = true;
                        }
                        catch (retryError) {
                            lastError = retryError;
                            logWarn('牧场', `恢复场景 ${previous} 重试仍失败：${retryError.message}`, { module: 'ranch', event: 'ranch_scene_restore_retry' });
                        }
                    }
                    if (!restored) {
                        logWarn('牧场', `恢复场景 ${previous} 失败：${lastError?.message || lastError}`, { module: 'ranch', event: 'ranch_scene_restore' });
                        if (result)
                            Object.assign(result, { sceneRestored: false, refreshRequired: true, notice: '场景恢复未确认，请刷新页面核对操作结果' });
                    }
                }
            }
        }
    });
}
module.exports = { rpc, inScene, isUnlocked };
//# sourceMappingURL=transport.js.map