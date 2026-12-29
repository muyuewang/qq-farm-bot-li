export {};
const { findAccountByRef, normalizeAccountRef, resolveAccountId: resolveAccountIdByList } = require('../services/account-resolver');
const { getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { getAccountRuntimeState, setAccountRuntimeState } = require('../services/account-runtime-state');

interface DataProviderOptions {
    workers: Record<string, any>;
    globalLogs: any[];
    accountLogs: any[];
    store: any;
    getAccounts: () => any;
    callWorkerApi: (accountId: string, method: string, ...args: any[]) => Promise<any>;
    buildDefaultStatus: (accountId: string) => any;
    normalizeStatusForPanel: (data: any, accountId: string, accountName: string) => any;
    filterLogs: (list: any[], filters?: any) => any[];
    addAccountLog: (action: string, msg: string, accountId?: string, accountName?: string, extra?: any) => void;
    nextConfigRevision: () => number;
    broadcastConfigToWorkers: (accountId?: string) => void;
    buildConfigSnapshotForAccount: (accountId: string) => any;
    broadcastGameConfigReload?: () => void;
    reloadAllGameConfigs?: () => Promise<{ reloadedWorkers: number; totalWorkers: number }>;
    startWorker: (account: any) => boolean | Promise<boolean>;
    stopWorker: (account: any) => void | Promise<void>;
    restartWorker: (account: any) => void | Promise<void>;
    /**
     * 撤销账号「掉线后等待重登」的定时器，由 runtime-engine 注入
     * （`wx-keepalive.cancelPendingRelogin`）。用注入而不是在这里 require，
     * 是为了让 data-provider 不反向依赖保活模块——保活模块顶层会加载凭证服务，
     * 测试里靠 Module._load 注入假实现，多一条静态依赖就会提前把真模块钉进缓存。
     */
    cancelPendingRelogin?: (accountId: string) => void;
}

function createDataProvider(options: DataProviderOptions) {
    const {
        workers,
        globalLogs,
        accountLogs,
        store,
        getAccounts,
        callWorkerApi,
        buildDefaultStatus,
        normalizeStatusForPanel,
        filterLogs,
        addAccountLog,
        nextConfigRevision,
        broadcastConfigToWorkers,
        buildConfigSnapshotForAccount,
        broadcastGameConfigReload: broadcastGameConfigReloadOpt,
        startWorker,
        stopWorker,
        restartWorker,
        cancelPendingRelogin,
    } = options;

    /**
     * 用户手动「停止」/「启动」/「重启」都是明确的人工意图，必须让自动重登让位：
     * 等待期内账号没有子进程，`stopWorker` 停不掉这条定时器，到点会把它重新拉起，
     * 用户看到的就是「点了停止却自己启动了」。
     */
    function cancelPendingReloginSafe(accountId: string): void {
        if (!accountId || typeof cancelPendingRelogin !== 'function') return;
        try {
            cancelPendingRelogin(accountId);
        }
        catch {
            // 撤销失败不能影响停止 / 启动流程本身
        }
    }

    function getStoredAccountsList(): any[] {
        const data = getAccounts();
        return Array.isArray(data.accounts) ? data.accounts : [];
    }

    function resolveAccountRefId(accountRef: string): string {
        const raw = normalizeAccountRef(accountRef);
        if (!raw) return '';
        const resolved = resolveAccountIdByList(getStoredAccountsList(), raw);
        return resolved || raw;
    }

    function findAccountByAnyRef(accountRef: string): any {
        return findAccountByRef(getStoredAccountsList(), accountRef);
    }

    return {
        resolveAccountId: (accountRef: string) => resolveAccountRefId(accountRef),
        // 调试抓包：把裸发协议请求转发到指定账号的 worker（那里持有游戏连接）。
        rawProto: (accountRef: string, service: string, method: string, payloadHex: string, timeoutMs: number) =>
            callWorkerApi(resolveAccountRefId(accountRef), 'rawProto', service, method, payloadHex, timeoutMs),

        getStatus: (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) return buildDefaultStatus('');
            const w = workers[accountId];
            if (!w || !w.status) return buildDefaultStatus(accountId);
            return {
                ...buildDefaultStatus(accountId),
                ...normalizeStatusForPanel(w.status, accountId, w.name),
                wsError: w.wsError || null,
            };
        },

        getLogs: (accountRef: string, optionsOrLimit?: any) => {
            const opts = (typeof optionsOrLimit === 'object' && optionsOrLimit) ? optionsOrLimit : { limit: optionsOrLimit };
            const max = Math.max(1, Number(opts.limit) || 100);
            const rawRef = normalizeAccountRef(accountRef);
            const accountId = resolveAccountRefId(accountRef);
            if (!rawRef || rawRef === 'all') {
                return filterLogs(globalLogs, opts).slice(-max);
            }
            if (!accountId) return [];
            const accId = String(accountId || '');
            return filterLogs(globalLogs.filter(l => String(l.accountId || '') === accId), opts).slice(-max);
        },

        getAccountLogs: (limit: number) => accountLogs.slice(-limit).reverse(),
        addAccountLog: (action: string, msg: string, accountId?: string, accountName?: string, extra?: any) => addAccountLog(action, msg, accountId, accountName, extra),

        clearLogs: (accountRef: string) => {
            const rawRef = normalizeAccountRef(accountRef);
            const accountId = resolveAccountRefId(accountRef);

            if (!rawRef || rawRef === 'all') {
                globalLogs.length = 0;
                return { cleared: 'all' };
            }

            if (!accountId) return { cleared: 0 };

            const accId = String(accountId || '');
            const before = globalLogs.length;
            for (let i = globalLogs.length - 1; i >= 0; i--) {
                if (String(globalLogs[i].accountId || '') === accId) {
                    globalLogs.splice(i, 1);
                }
            }
            const after = globalLogs.length;
            return { cleared: before - after, accountId };
        },

        getLands: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getLands', true),
        getIllustratedSnapshot: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getIllustratedSnapshot'),
        getCollectionsSnapshot: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCollectionsSnapshot'),
        operateCollections: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateCollections', action, input),
        getRanchState: (accountRef: string, view: string, shopId?: number, hostGid?: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRanchState', view, shopId, hostGid),
        clearRanchIllustratedNew: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'clearRanchIllustratedNew'),
        prepareRanchAction: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'prepareRanchAction', action, input),
        operateRanch: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateRanch', action, input),
        getRestaurantState: (accountRef: string, view = 'overview') => callWorkerApi(resolveAccountRefId(accountRef), 'getRestaurantState', view),
        operateRestaurant: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateRestaurant', action, input),
        getRestaurantCareer: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRestaurantCareer'),
        getRestaurantBag: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRestaurantBag'),
        getRestaurantTasks: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRestaurantTasks'),
        getRestaurantAutomationReport: (ref: string) => callWorkerApi(resolveAccountRefId(ref), 'getRestaurantAutomationReport'),
        previewRestaurantAutomation: (ref: string) => callWorkerApi(resolveAccountRefId(ref), 'previewRestaurantAutomation'),
        reviewRestaurantAutomation: (ref: string, id: string) => callWorkerApi(resolveAccountRefId(ref), 'reviewRestaurantAutomation', id),
        runRestaurantAutomation: (accountRef: string, automation?: any, options?: any) => callWorkerApi(resolveAccountRefId(accountRef), 'runRestaurantAutomation', automation, options),
        claimIllustratedRewards: (accountRef: string, type: number) => callWorkerApi(resolveAccountRefId(accountRef), 'claimIllustratedRewards', type),
        clearIllustratedNew: (accountRef: string, fruitIds: number[]) => callWorkerApi(resolveAccountRefId(accountRef), 'clearIllustratedNew', fruitIds),
        getSolarCalendar: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getSolarCalendar'),
        operateSolarCalendar: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateSolarCalendar', action, input),
        getFriends: (accountRef: string, forceSync = false, withStatus = false) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriends', forceSync, true, withStatus),
        getFriendsCache: (accountRef: string, withStatus = false) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendsCache', withStatus),
        clearFriendsCache: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'clearFriendsCache'),
        getInteractRecords: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getInteractRecords'),
        getFriendLands: (accountRef: string, gid: number) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendLands', gid, true),
        getFriendInteractionItems: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getFriendInteractionItems', true)
        ),
        useFriendInteractionItemBatch: (accountRef: string, gid: unknown, itemId: unknown, landIds: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useFriendInteractionItemBatch', gid, itemId, landIds, true)
        ),
        // 好友农场放置失败（例如同类道具已达同时在场上限）要作为结构化结果回前端，
        // 由前端说明「只有农场主本人能点燃/清理」，因此不向上抛原始错误。
        useFriendFarmInteractionItem: (accountRef: string, gid: unknown, itemId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useFriendFarmInteractionItem', gid, itemId, false)
        ),
        getSelfInteractionItems: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getSelfInteractionItems', true)
        ),
        useSelfInteractionItemBatch: (accountRef: string, itemId: unknown, landIds: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useSelfInteractionItemBatch', itemId, landIds, true)
        ),
        useSelfFarmPlacementItem: (accountRef: string, itemId: unknown, options: unknown = {}) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useSelfFarmPlacementItem', itemId, true, options)
        ),
        cleanOwnFarmPlacementItems: (accountRef: string, itemId: unknown = 0) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'cleanOwnFarmPlacementItems', itemId)
        ),
        doFriendOp: (accountRef: string, gid: number, opType: string) => callWorkerApi(resolveAccountRefId(accountRef), 'doFriendOp', gid, opType, true),
        delFriend: (accountRef: string, gid: number) => callWorkerApi(resolveAccountRefId(accountRef), 'delFriend', gid),
        getBag: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getBag'),
        getBagSeeds: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getBagSeeds'),
        getDiamondBalance: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getDiamondBalance'),
        useItem: (accountRef: string, itemId: number, count: number, uid = 0) => callWorkerApi(resolveAccountRefId(accountRef), 'useItem', itemId, count, uid),
        sellItems: (accountRef: string, items: any[]) => callWorkerApi(resolveAccountRefId(accountRef), 'sellItems', items),
        setItemsLocked: (accountRef: string, itemUids: unknown, locked: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'setItemsLocked', itemUids, locked)
        ),
        getDogSkillGiftStatus: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getDogSkillGiftStatus')
        ),
        claimDogSkillGifts: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'claimDogSkillGifts')
        ),
        getPetInfo: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getPetInfo')
        ),
        activateDog: (accountRef: string, dogId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'activateDog', dogId)
        ),
        deployDog: (accountRef: string, dogId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'deployDog', dogId)
        ),
        withdrawDog: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'withdrawDog')
        ),
        useDogFood: (accountRef: string, itemId: unknown, count: unknown = 1, uid: unknown = 0) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useDogFood', itemId, count, uid)
        ),
        getPetProtectLogs: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getPetProtectLogs')
        ),
        getDailyGifts: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getDailyGiftOverview', true),
        getActivityDirectorySnapshot: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getActivityDirectorySnapshot'),
        getRanchActivityDirectorySnapshot: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRanchActivityDirectorySnapshot'),
        getActivityCenterSnapshot: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getActivityCenterSnapshot'),
        getCurrentSeasonEvent: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentSeasonEvent'),
        getCurrentStellarActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentStellarActivity'),
        getCurrentStarSandShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentStarSandShop'),
        getCurrentSolarTerms: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentSolarTerms'),
        getCurrentQixiActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentQixiActivity'),
        getCurrentCharityRedFlowerActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentCharityRedFlowerActivity'),
        getPetDiary: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiary'),
        operatePetDiary: (accountRef: string, action: unknown, params: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'operatePetDiary', action, params),
        getPetDiaryRecords: (accountRef: string, kind: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiaryRecords', kind),
        getPetDiaryFriend: (accountRef: string, gid: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiaryFriend', gid),
        claimCharityRedFlowerSeeds: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimCharityRedFlowerSeeds'),
        donateCharityRedFlowerLove: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'donateCharityRedFlowerLove'),
        claimCharityRedFlowerDailyGift: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimCharityRedFlowerDailyGift'),
        claimCharityRedFlowerProgressReward: (accountRef: string, target: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'claimCharityRedFlowerProgressReward', target),
        getCurrentWeatherActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentWeatherActivity'),
        buyWeatherBottle: (accountRef: string, count: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'buyWeatherBottle', count),
        collectWeatherBottle: (accountRef: string, targetGid: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'collectWeatherBottle', targetGid),
        lightWeatherResearch: (accountRef: string, nodeId: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'lightWeatherResearch', nodeId),
        summonWeatherRain: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'summonWeatherRain'),
        claimBattlePassRewards: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimBattlePassRewards'),
        exchangeStarSandGoods: (accountRef: string, goodsId: unknown, count: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'exchangeStarSandGoods', goodsId, count)
        ),
        lightConstellation: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'lightConstellation'),
        claimSolarTerm: (accountRef: string, termId: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimSolarTerm', termId),
        getCurrentQingMeiActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentQingMeiActivity'),
        getWinterWishActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getWinterWishActivity'),
        drawWinterWish: (accountRef: string, count: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'drawWinterWish', count),
        exchangeWinterWishGoods: (accountRef: string, goodsId: unknown, count: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'exchangeWinterWishGoods', goodsId, count),
        claimQingMeiDailySeed: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimQingMeiDailySeed'),
        startQingMeiBrew: (accountRef: string, ingredients: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'startQingMeiBrew', ingredients),
        continueQingMeiBrew: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'continueQingMeiBrew'),
        settleQingMeiBrew: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'settleQingMeiBrew'),
        claimQixiBridgeRewards: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimQixiBridgeRewards'),
        getCurrentYishuHuanfuActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getCurrentYishuHuanfuActivity'),
        queryYishuHuanfuCatalog: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuCatalog'),
        queryYishuHuanfuRecords: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuRecords'),
        claimYishuHuanfuCommission: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimYishuHuanfuCommission'),
        claimYishuHuanfuSeeds: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimYishuHuanfuSeeds'),
        queryYishuHuanfuShop: (accountRef: string, friendGid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuShop', friendGid)
        ),
        scanYishuHuanfuFriendShops: (accountRef: string, options: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'scanYishuHuanfuFriendShops', options)
        ),
        exchangeYishuHuanfuGoods: (accountRef: string, index: unknown, count: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'exchangeYishuHuanfuGoods', index, count)
        ),
        // 口令 / 礼包码兑换（单账号）。多账号批量在 admin 路由层串行调度。
        redeemGiftCode: (accountRef: string, code: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'redeemGiftCode', code)
        ),
        sellYishuHuanfuSweetPotato: (accountRef: string, friendGid: unknown, count: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'sellYishuHuanfuSweetPotato', friendGid, count)
        ),
        refreshYishuHuanfuQuote: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'refreshYishuHuanfuQuote'),
        shareYishuHuanfuShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'shareYishuHuanfuShop'),
        forgetYishuHuanfuShareKey: (accountRef: string, gid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'forgetYishuHuanfuShareKey', gid)
        ),
        importYishuHuanfuShareKey: (accountRef: string, gid: unknown, text: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'importYishuHuanfuShareKey', gid, text)
        ),
        // 川蜀纪行 · 宠物旅行（活动 2026122501）。路由方法名与 activity-center 导出一一对应。
        getTravelActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelActivity'),
        getTravelTrip: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelTrip'),
        getTravelMemory: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelMemory'),
        getTravelInvites: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelInvites'),
        getTravelMap: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelMap'),
        getTravelDiaries: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelDiaries'),
        getTravelPass: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelPass'),
        claimTravelPass: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimTravelPass'),
        placeTravelItem: (accountRef: string, input: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'placeTravelItem', input)
        ),
        sendTravelInvite: (accountRef: string, uid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'sendTravelInvite', uid)
        ),
        acceptTravelInvite: (accountRef: string, uid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'acceptTravelInvite', uid)
        ),
        claimTravelInitialItem: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimTravelInitialItem'),
        claimTravelLetter: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimTravelLetter'),
        /** 领取游历结算 / 游历日记奖励（TravelService.ClaimSettle，空请求） */
        claimTravelSettle: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'claimTravelSettle'),
        /** 行囊食物购买：goods_id 来自 Goods.json，num 是购买份数 */
        buyTravelFood: (accountRef: string, goodsId: unknown, count: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'buyTravelFood', goodsId, count)
        ),
        withdrawTravelDog: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'withdrawTravelDog'),
        deployTravelDog: (accountRef: string, dogId: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'deployTravelDog', dogId),
        /** 明信片碎片解锁 / 好友持卡查询（CardBookService） */
        unlockTravelCard: (accountRef: string, cardId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'unlockTravelCard', cardId)
        ),
        getTravelCardHolders: (accountRef: string, cardId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getTravelCardHolders', cardId)
        ),
        /** 明信片社交（CardBookService）：收件箱与赠卡/求卡/收赠卡/同意/谢绝/标已读 */
        getTravelCardInbox: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getTravelCardInbox'),
        giftTravelCard: (accountRef: string, uid: unknown, cardId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'giftTravelCard', uid, cardId)
        ),
        requestTravelCard: (accountRef: string, uid: unknown, cardId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'requestTravelCard', uid, cardId)
        ),
        claimTravelCardGift: (accountRef: string, message: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'claimTravelCardGift', message)
        ),
        agreeTravelCardRequest: (accountRef: string, message: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'agreeTravelCardRequest', message)
        ),
        declineTravelCardRequest: (accountRef: string, message: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'declineTravelCardRequest', message)
        ),
        markTravelCardsRead: (accountRef: string, ids: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'markTravelCardsRead', ids)
        ),
        /** 四川图鉴进度奖励：target 是档位门槛（5/10/20/30/40） */
        claimBookProgressReward: (accountRef: string, target: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'claimBookProgressReward', target)
        ),
        giftQixiSachet: (accountRef: string, friendGid: unknown, messageTextId: unknown = 15) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'giftQixiSachet', friendGid, messageTextId)
        ),
        exchangeWeatherCollectorBottle: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'exchangeWeatherCollectorBottle')
        ),
        getWeatherFriends: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getWeatherFriends')
        ),
        scanWeatherFriends: (accountRef: string, friendGids: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'scanWeatherFriends', friendGids)
        ),
        useWeatherCollectorBottle: (accountRef: string, friendGid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useWeatherCollectorBottle', friendGid)
        ),
        useWeatherSummonBottle: (accountRef: string) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useWeatherSummonBottle')
        ),
        useWeatherFrogBottle: (accountRef: string, friendGid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useWeatherFrogBottle', friendGid)
        ),
        useWeatherCloudBottle: (accountRef: string, friendGid: unknown, landId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'useWeatherCloudBottle', friendGid, landId)
        ),
        advanceWeatherResearch: (accountRef: string, nodeId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'advanceWeatherResearch', nodeId)
        ),
        getMugeActivity: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getMugeActivity'),
        operateMugeActivity: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateMugeActivity', action, input),
        getMilkTeaActivity: (accountRef: string, page: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'getMilkTeaActivity', page, input),
        operateMilkTeaActivity: (accountRef: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateMilkTeaActivity', action, input),
        getShareRewardActivity: (accountRef: string, activityId: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getShareRewardActivity', activityId),
        operateShareRewardActivity: (accountRef: string, activityId: string, action: string, input: any) => callWorkerApi(resolveAccountRefId(accountRef), 'operateShareRewardActivity', activityId, action, input),
        getAutumnActivity: (accountRef: string, key: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getAutumnActivity', key),
        operateAutumnActivity: (accountRef: string, key: string, action: string, input: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'operateAutumnActivity', key, action, input),
        getPropsShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getPropsShop'),
        getDecorState: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getDecorState'),
        getPetShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetShop'),
        getPetDecor: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDecor'),
        equipSkin: (accountRef: string, skinId: number, slotType: number) => callWorkerApi(resolveAccountRefId(accountRef), 'equipSkin', skinId, slotType),
        buyShopGoods: (accountRef: string, shopId: number, goodsId: number, price: number, buyNum: number) => callWorkerApi(resolveAccountRefId(accountRef), 'buyShopGoods', shopId, goodsId, price, buyNum),
        purchaseProps: (accountRef: string, goodsId: unknown, count: unknown, expectedOffer: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'purchaseProps', goodsId, count, expectedOffer)
        ),
        getMallCatalog: (accountRef: string, slotType: unknown, subSlotType: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getMallCatalog', slotType, subSlotType)
        ),
        purchaseMallProduct: (accountRef: string, goodsId: unknown, count: unknown, slotType: unknown, expectedPrice?: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'purchaseMallProduct', goodsId, count, slotType, expectedPrice)
        ),
        getRareShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getRareShop'),
        refreshRareShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'refreshRareShop'),
        purchaseRareShop: (accountRef: string, index: unknown, count: unknown, expected?: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'purchaseRareShop', index, count, expected)
        ),
        getCloseFriendOverview: (accountRef: string, force?: boolean) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'getCloseFriendOverview', force === true)
        ),
        applyCloseFriend: (accountRef: string, gid: unknown, relationType?: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'applyCloseFriend', gid, relationType)
        ),
        acceptCloseFriend: (accountRef: string, gid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'acceptCloseFriend', gid)
        ),
        rejectCloseFriend: (accountRef: string, gid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'rejectCloseFriend', gid)
        ),
        dissolveCloseFriend: (accountRef: string, gid: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'dissolveCloseFriend', gid)
        ),
        setCloseFriendRemark: (accountRef: string, gid: unknown, remark: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'setCloseFriendRemark', gid, remark)
        ),
        claimCloseFriendReward: (accountRef: string, gid: unknown, eventType: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'claimCloseFriendReward', gid, eventType)
        ),
        markCloseFriendInteractionsViewed: (accountRef: string, page: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'markCloseFriendInteractionsViewed', page)
        ),
        markCloseFriendApplicationsViewed: (accountRef: string, gids: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'markCloseFriendApplicationsViewed', gids)
        ),
        getMysteryShop: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getMysteryShop'),
        purchaseMysteryOffer: (accountRef: string, npcId: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'purchaseMysteryOffer', npcId)
        ),
        getSeeds: (accountRef: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getSeeds', true),
        purchaseSeed: (accountRef: string, goodsId: unknown, count: unknown) => callWorkerApi(resolveAccountRefId(accountRef), 'purchaseSeed', goodsId, count),

        setAutomation: async (accountRef: string, key: string, value: any) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) {
                throw new Error('Missing x-account-id');
            }
            store.setAutomation(key, value, accountId);
            const rev = nextConfigRevision();
            broadcastConfigToWorkers(accountId);
            return { automation: store.getAutomation(accountId), configRevision: rev };
        },

        doFarmOp: (accountRef: string, opType: string, targetLandId: unknown = null) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'doFarmOp', opType, targetLandId, true)
        ),
        fertilizeOwnLand: (accountRef: string, landId: unknown, fertilizerType: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'fertilizeOwnLand', landId, fertilizerType)
        ),
        fertilizeAllOwnLands: (accountRef: string, fertilizerType: unknown, landIds?: unknown) => (
            callWorkerApi(resolveAccountRefId(accountRef), 'fertilizeAllOwnLands', fertilizerType, landIds)
        ),

        doAnalytics: (accountRef: string, sortBy: string) => callWorkerApi(resolveAccountRefId(accountRef), 'getAnalytics', sortBy),
        buyFertilizer: (accountRef: string, type: string, count: number) => callWorkerApi(resolveAccountRefId(accountRef), 'buyFertilizer', type, count, true),
        checkAndBuyFertilizer: (accountRef: string, options: any) => callWorkerApi(resolveAccountRefId(accountRef), 'checkAndBuyFertilizer', options, true),
        saveSettings: async (accountRef: string, payload: any) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) {
                throw new Error('Missing x-account-id');
            }
            const body = (payload && typeof payload === 'object') ? payload : {};
            const snapshot: Record<string, any> = {};
            const copyIfPresent = (sourceKey: string, targetKey: string = sourceKey): void => {
                if (Object.hasOwn(body, sourceKey)) {
                    snapshot[targetKey] = body[sourceKey];
                }
            };

            copyIfPresent('plantingStrategy');
            if (!Object.hasOwn(snapshot, 'plantingStrategy')) copyIfPresent('strategy', 'plantingStrategy');
            copyIfPresent('preferredSeedId');
            if (!Object.hasOwn(snapshot, 'preferredSeedId')) copyIfPresent('seedId', 'preferredSeedId');
            for (const key of [
                'automation',
                'intervals',
                'friendQuietHours',
                'stealDelaySeconds',
                'plantOrderRandom',
                'plantDelaySeconds',
                'fertilizerBuyOrganicCount',
                'fertilizerBuyOrganicThresholdHours',
                'fertilizerBuyNormalCount',
                'fertilizerBuyNormalThresholdHours',
                'fertilizerBuyCheckIntervalMinutes',
                'emailClaimHour',
                'bagSeedPriority',
                'bagSeedMultiLandReservationEnabled',
                'bagSeedLandTypes',
                'bagSeedFallbackStrategy',
                'autoAcceptFriendMinLevel',
                'autoAcceptRequireOwnLevel',
                'autoAcceptHarvestStealEnabled',
                'autoAcceptHarvestStealHarvest',
                'autoAcceptHarvestStealSteal',
            ]) {
                copyIfPresent(key);
            }

            // One apply performs the only persistence for this save request.
            store.applyConfigSnapshot(snapshot, { accountId });
            const rev = nextConfigRevision();
            const config = buildConfigSnapshotForAccount(accountId);
            const { ui: _ui, ...savedConfig } = store.getConfigSnapshot(accountId);
            const result: Record<string, any> = {
                ...savedConfig,
                strategy: savedConfig.plantingStrategy,
                preferredSeed: savedConfig.preferredSeedId,
                saved: true,
                configRevision: rev,
            };

            const targetWorker = workers[accountId];
            if (!targetWorker || targetWorker.stopping || targetWorker.terminalHandled) {
                return {
                    ...result,
                    status: 'stopped',
                    stopped: true,
                    confirmed: false,
                    appliedRevision: null,
                };
            }

            try {
                const ack = await callWorkerApi(accountId, 'applyRuntimeConfigSnapshot', config);
                const appliedRevision = Number(ack && ack.appliedRevision);
                if (!Number.isFinite(appliedRevision) || appliedRevision < rev) {
                    const error: any = new Error(`Worker applied revision ${appliedRevision || 0}, expected at least ${rev}`);
                    error.code = 'CONFIG_ACK_REVISION_MISMATCH';
                    throw error;
                }
                return {
                    ...result,
                    status: 'confirmed',
                    stopped: false,
                    confirmed: true,
                    appliedRevision,
                };
            } catch (e: any) {
                const message = String(e?.message || e || 'Worker configuration ACK failed');
                const code = e?.code || (message === 'API Timeout' ? 'CONFIG_ACK_TIMEOUT' : 'CONFIG_ACK_FAILED');
                return {
                    ...result,
                    status: 'unconfirmed',
                    stopped: false,
                    confirmed: false,
                    unconfirmed: true,
                    appliedRevision: null,
                    confirmationError: {
                        code: String(code),
                        message,
                    },
                };
            }
        },

        setUITheme: async (theme: string) => {
            const snapshot = store.setUITheme(theme);
            return { ui: snapshot.ui || store.getUI() };
        },

        broadcastConfig: (accountId: string) => {
            broadcastConfigToWorkers(accountId);
        },

        broadcastGameConfigReload: () => {
            if (typeof broadcastGameConfigReloadOpt === 'function') broadcastGameConfigReloadOpt();
        },

        /**
         * 官方资源热同步写完覆盖层后调用：主进程先重载自己的配置，
         * 再把 reload_config 广播给所有 Worker，返回重载到的 Worker 数。
         */
        reloadAllGameConfigs: async () => {
            const { loadConfigs } = require('../config/gameConfig');
            loadConfigs();
            // 藏品相关的表由 collections 模块单独缓存，不跟着 loadConfigs 走，得单独刷一次。
            try {
                const { reloadCollectionsConfigs } = require('../services/collections');
                reloadCollectionsConfigs();
            } catch {
                // 藏品模块不可用（例如裁剪部署）时不影响主配置重载
            }
            const totalWorkers = Object.keys(workers).length;
            if (typeof broadcastGameConfigReloadOpt === 'function') broadcastGameConfigReloadOpt();
            return { reloadedWorkers: totalWorkers, totalWorkers };
        },

        setRuntimeAccountName: (accountRef: string, accountName: string) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) return;
            const worker = workers[accountId];
            if (worker) {
                worker.name = String(accountName || worker.name || accountId);
            }
        },

        getAccounts: () => {
            const data = getAccounts();
            data.accounts.forEach((a: any) => {
                const worker = workers[a.id];
                a.running = !!worker;
                // 账号维度的真实状态：登录中 / 等待重登（带倒计时）/ 运行中 / 已掉线 /
                // 停止中 / 已停止。账本里没有记录时（本次进程还没碰过这个账号）按
                // 有无子进程回落到「运行中 / 已停止」，与旧版字段语义保持一致。
                const runtime = getAccountRuntimeState(a.id);
                if (runtime) {
                    a.runtimeState = runtime.state;
                    a.reloginAt = runtime.state === 'relogin_waiting' ? runtime.reloginAt : 0;
                }
                else {
                    a.runtimeState = a.running ? 'running' : 'stopped';
                    a.reloginAt = 0;
                }
                if (worker && worker.status && worker.status.status && worker.status.status.name) {
                    a.nick = worker.status.status.name;
                }
                if (worker && worker.status && worker.status.status && worker.status.status.avatarUrl) {
                    a.avatar = worker.status.status.avatarUrl;
                }
            });
            return data;
        },

        startAccount: async (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            // 用户点了「启动」：自动重登的等待应当立即作废，改走这次人工启动。
            cancelPendingReloginSafe(String(acc.id || accountId || ''));
            await startWorker(acc);
            return true;
        },

        stopAccount: async (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            if (accountId) {
                // 用户主动停止 = 明确不想再自动拉起。等待重登阶段账号本身没有子进程，
                // 只靠 stopWorker 停不掉那条定时器，到点会把它重新启动。
                cancelPendingReloginSafe(accountId);
                const hadWorker = !!workers[accountId];
                await stopWorker(acc);
                if (!hadWorker) {
                    // 本来就没在跑：不会有进程退出事件来收尾，直接把状态落成「已停止」。
                    setAccountRuntimeState(accountId, 'stopped');
                }
            }
            return true;
        },

        restartAccount: async (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            // 手动重启要走确定的路径，别让一条还没到点的自动重登定时器在背后
            // 再来一次「换码 + 重启」，把刚起来的连接又打断。
            cancelPendingReloginSafe(accountId);
            await restartWorker(acc);
            return true;
        },

        isAccountRunning: (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            return !!(accountId && workers[accountId]);
        },

        getSchedulerStatus: async (accountRef: string) => {
            const accountId = resolveAccountRefId(accountRef);
            const runtime = getSchedulerRegistrySnapshot();
            let worker = null;
            let workerError = '';

            if (!accountId) {
                return { accountId: '', runtime, worker, workerError };
            }

            if (!workers[accountId]) {
                return { accountId, runtime, worker, workerError: '账号未运行' };
            }

            try {
                worker = await callWorkerApi(accountId, 'getSchedulers');
            } catch (e: any) {
                workerError = (e && e.message) ? e.message : String(e || 'unknown');
            }
            return { accountId, runtime, worker, workerError };
        },
    };
}

module.exports = {
    createDataProvider,
};
