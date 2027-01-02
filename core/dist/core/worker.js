"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * 子进程 Worker - 负责运行单个账号的挂机逻辑
 */
const { parentPort, workerData } = require('node:worker_threads');
const { CONFIG, updateRuntimeConfig } = require('../config/config');
const { getLevelExpProgress, loadConfigs, getItemImageById, getAllPlants, getAllItems, getSeedImageBySeedId } = require('../config/gameConfig');
const { getAutomation, getPreferredSeed, getConfigSnapshot, applyConfigSnapshot } = require('../models/store');
const { checkAndClaimEmails, configureEmailClaim, getEmailDailyState } = require('../services/email');
const { checkFarm, startFarmCheckLoop, stopFarmCheckLoop, refreshFarmCheckLoop, getLandsDetail, getAvailableSeeds, purchaseSeed, runFarmOperation, runFertilizerByConfig, fertilizeOwnLand } = require('../services/farm');
const { checkFriends, startFriendCheckLoop, stopFriendCheckLoop, refreshFriendCheckLoop, getFriendsList, getFriendsListCacheOnly, isFriendsListPartial, getFriendLandsDetail, doFriendOperation, deleteFriend } = require('../services/friend');
const { getInteractRecords } = require('../services/interact');
const { processInviteCodes } = require('../services/invite');
const { autoBuyFertilizer, checkAndBuyFertilizerBoth, buyFreeGifts, getFreeGiftDailyState } = require('../services/mall');
const { performDailyMonthCardGift, getMonthCardDailyState } = require('../services/monthcard');
const { performDailyVipGift, getVipDailyState } = require('../services/qqvip');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranchAutomation = require('../services/ranch/automation');
const illustratedAutomation = require('../services/illustrated-automation');
const { isRanchMarketEnabled, isRanchMarketCurrencyEnabled } = require('../config/ranch-automation');
const { createScheduler, getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { getDailyStaggerUntilMs, getDailyStaggerOffsetMs, formatStaggerDuration } = require('../services/daily-stagger');
const { checkDailyShareStatus, getShareDailyState } = require('../services/share');
const { refreshActivityWindows } = require('../services/activity-windows');
const { createSolarCalendarAutomation, isSolarCalendarAutomationEnabled, SOLAR_CALENDAR_CHECK_INTERVAL_MS } = require('../services/solar-calendar-auto');
const { createQingMeiAutomation, isQingMeiAutomationEnabled, QINGMEI_CHECK_INTERVAL_MS } = require('../services/qingmei-auto');
const { isRareShopAutomationEnabled } = require('../services/rare-shop-auto');
const { startCloseFriendTimer } = require('../services/close-friend-auto');
const { startTravelTimer } = require('../services/travel-auto');
const { startPetCareTimer } = require('../services/pet-care-auto');
const { resetSessionGains, recordOperation, initStatsWithPersistence, saveStats } = require('../services/stats');
const { initStatusBar, setStatusPlatform, statusData } = require('../services/status');
const { setRecordGoldExpHook } = require('../services/status');
const { cleanupTaskSystem, checkAndClaimTasks, getTaskClaimDailyState, getTaskDailyStateLikeApp, getGrowthTaskStateLikeApp } = require('../services/task');
const { sellAllFruits, getBag, getBagItems, openFertilizerGiftPacksSilently, openCharitySettlementGiftPacksSilently, openCompanionGiftPacksSilently, } = require('../services/warehouse');
const { checkAndClaimDogSkillGifts } = require('../services/dog-skill-gifts');
const { isGatewayHealthyForBusiness, isGatewayIdleForLowPriority, nextBusinessBackoffMs } = require('../utils/low-priority-gate');
const { connect, cleanup, configureHostedSession, activateHostedSession, detachHostedSession, getWs, getUserState, networkEvents, getGatewayLoad } = require('../utils/network');
const { loadProto } = require('../utils/proto');
const { runWithRequestClass } = require('../utils/request-context');
const { setLogHook, log, logWarn, toNum, getSystemDateKey, formatSystemDateTime24 } = require('../utils/utils');
const workerConfig = CONFIG;
// 节令(30min)、神秘商人(2h) 都在登录就绪那一刻注册，周期互为整数倍，
// 所以每隔 2 小时必然在同一秒一起到期 —— 2026-10-22 那次掉线前的 peak=10/s 正好落在 T0+4h 整。
// 偏移取对 30min 互不重合的分钟数（19 / 37 ≡ 19 / 7），之后任何一秒都只有一个任务到期。
const SOLAR_CALENDAR_CHECK_PHASE_MS = 19 * 60 * 1000;
const MYSTERY_SHOP_CHECK_PHASE_MS = 37 * 60 * 1000;
// 稀有商店 30 分钟一轮，相位取 7 分钟，避开节令(19)/神秘商人(37)。
const RARE_SHOP_CHECK_PHASE_MS = 7 * 60 * 1000;
// 琼酿换万金 10 分钟一轮，相位取 46 分钟，避开节令(19)/神秘商人(37)/稀有商店(7)/旅行(3) 的到期时刻。
const QINGMEI_CHECK_PHASE_MS = 46 * 60 * 1000;
if (parentPort && workerData && workerData.accountId && !process.env.FARM_ACCOUNT_ID) {
    process.env.FARM_ACCOUNT_ID = String(workerData.accountId);
}
function sendToMaster(payload) {
    if (process.send) {
        if (process.connected)
            process.send(payload);
        return;
    }
    if (parentPort) {
        parentPort.postMessage(payload);
    }
}
function onMasterMessage(handler) {
    if (process.send) {
        process.on('message', handler);
    }
    if (parentPort) {
        parentPort.on('message', handler);
    }
}
function exitWorker(code = 0) {
    if (parentPort) {
        try {
            parentPort.close();
        }
        catch { }
        return;
    }
    process.exit(code);
}
// 名字 -> 游戏物品图路径 的查表（懒加载，只在首次用到时构建）
let nameIconMap = null;
function buildNameIconMap() {
    if (nameIconMap)
        return nameIconMap;
    const map = new Map();
    try {
        for (const p of getAllPlants()) {
            const seedId = toNum(p?.seed_id || 0);
            const image = seedId > 0 ? getSeedImageBySeedId(seedId) : '';
            const name = String(p?.name || '').trim();
            if (name && image && !map.has(name))
                map.set(name, image);
        }
    }
    catch { }
    try {
        for (const item of getAllItems()) {
            const image = getItemImageById(toNum(item?.id || 0));
            const name = String(item?.name || '').trim();
            if (name && image && !map.has(name))
                map.set(name, image);
        }
    }
    catch { }
    nameIconMap = map;
    return map;
}
// 根据名字/物品ID解析事件图标路径
function resolveEventIconPath(meta) {
    // 1) 有 itemId 直接查
    const itemId = toNum(meta.itemId || 0);
    if (itemId) {
        try {
            const p = getItemImageById(itemId);
            if (p)
                return p;
        }
        catch { }
    }
    // 2) 按名字查表（收获作物/出售等只有名字的事件）
    const name = String(meta.itemName || meta.plantName || meta.name || '').trim();
    if (name) {
        const p = buildNameIconMap().get(name);
        if (p)
            return p;
    }
    return '';
}
// 为 QQ 机器人推送补充真实资源：好友头像 + 事件图标（游戏物品图）
function enrichPushMeta(meta) {
    if (!meta || typeof meta !== 'object')
        return meta;
    const event = String(meta.event || '');
    // 只对推送关注的事件做额外查表，避免给所有日志增加开销
    const pushEvents = ['sell_success', 'sell_done', '照顾好友', '领取任务', 'ranch_task_claim',
        'ranch_steal', 'ranch_cleanFriend', '收获作物', '施肥后收获作物', '神秘商人自动购买'];
    if (!pushEvents.includes(event))
        return meta;
    const enriched = { ...meta };
    // 好友头像：优先按 friendGid，其次按 friendName 从缓存匹配
    const gid = toNum(meta.friendGid || 0);
    const friendName = String(meta.friendName || meta.nickname || '').trim();
    if (gid || friendName) {
        try {
            const cached = getFriendsListCacheOnly();
            const match = (gid && cached.find((f) => toNum(f.gid) === gid))
                || (friendName && cached.find((f) => String(f.name || '') === friendName));
            if (match && match.avatarUrl) {
                enriched.avatarUrl = String(match.avatarUrl).trim();
            }
        }
        catch { }
    }
    // 事件图标：优先 itemId，其次按名字查表（收获作物/出售等）
    const iconPath = resolveEventIconPath(enriched);
    if (iconPath)
        enriched.iconPath = iconPath;
    return enriched;
}
// 捕获日志发送给主进程
setLogHook((tag, msg, isWarn, meta) => {
    sendToMaster({
        type: 'log',
        data: {
            time: formatSystemDateTime24(),
            tag,
            msg,
            isWarn,
            meta: enrichPushMeta(meta || {}),
        }
    });
});
// 捕获金币经验变化
setRecordGoldExpHook((gold, exp) => {
    // 更新内部统计
    const { recordGoldExp } = require('../services/stats');
    recordGoldExp(gold, exp);
    // 发送给主进程
    sendToMaster({ type: 'stat_update', data: { gold, exp } });
});
let isRunning = false;
let loginReady = false;
let appliedConfigRevision = 0;
let unifiedSchedulerRunning = false;
let unifiedTickGeneration = null;
let farmTaskRunning = false;
let nextFarmRunAt = 0;
let friendTaskRunning = false;
let nextFriendRunAt = 0;
// 网关卡住时各定时任务的退避时长（毫秒），0 表示按正常间隔跑
const businessBackoffMs = { farm: 0, friend: 0, ranch: 0 };
let lastStatusHash = '';
let lastStatusSentAt = 0;
let onSellGain = null;
let onFarmHarvested = null;
let onDogSkillGiftPending = null;
let harvestSellRunning = false;
let onWsError = null;
let onDisconnected = null;
let wsErrorHandledAt = 0;
let shutdownStarted = false;
let runtimeGeneration = 0;
let lastDailyRunDate = '';
let ranchRoutineQueued = false;
let initialFarmCheckDone = false;
let initialFriendCheckDone = false;
let ranchDeferredUntil = 0;
let lastDailyStaggerNoticeDate = '';
/**
 * 每日零点错峰：按账号固定延迟当天自动任务，避免全部账号在 00:00 同时恢复
 * 好友/牧场互动和每日礼包领取，把单条长连接打出几分钟的请求峰值。
 */
function dailyStaggerUntilMs(nowMs = Date.now()) {
    return getDailyStaggerUntilMs(process.env.FARM_ACCOUNT_ID || '', nowMs);
}
function isDailyStaggerActive(nowMs = Date.now()) {
    return dailyStaggerUntilMs(nowMs) > nowMs;
}
function logDailyStaggerOnce(reason, nowMs = Date.now()) {
    const today = getSystemDateKey(nowMs);
    if (lastDailyStaggerNoticeDate === today)
        return;
    lastDailyStaggerNoticeDate = today;
    const offsetMs = getDailyStaggerOffsetMs(process.env.FARM_ACCOUNT_ID || '');
    if (offsetMs <= 0)
        return;
    log('系统', `每日错峰：本账号新一天任务延后 ${formatStaggerDuration(offsetMs)} 执行，当前先跳过${reason}`, {
        module: 'system',
        event: '每日任务错峰',
        result: 'defer',
        delayMs: offsetMs,
    });
}
let restaurantDeferredUntil = 0;
function restaurantNextRunAt() {
    // 只需等首轮自家农场巡查结束即可运行；不死等 5–10 分钟的首轮好友巡查，
    // restaurantHasTime 已保证不会打断正在进行或即将到期的好友任务。
    if (!unifiedSchedulerRunning || !initialFarmCheckDone || farmTaskRunning || friendTaskRunning
        || !getAutomation().restaurant_auto_enabled)
        return Infinity;
    const nextAt = Math.max(restaurantDeferredUntil, require('../services/restaurant-automation').nextRunAt());
    if (!Number.isFinite(nextAt))
        return nextAt;
    const now = Date.now();
    const staggerUntil = dailyStaggerUntilMs(now);
    if (staggerUntil > now && nextAt <= now)
        logDailyStaggerOnce('餐厅巡查', now);
    return Math.max(nextAt, staggerUntil);
}
function restaurantHasTime() {
    return unifiedSchedulerRunning && loginReady && !farmTaskRunning && !friendTaskRunning
        && Date.now() < Math.min(nextFarmRunAt, nextFriendRunAt) && isGatewayHealthyForBusiness(getGatewayLoad());
}
function requestRestaurantTick() {
    if (!loginReady || Date.now() < restaurantNextRunAt())
        return;
    if (!restaurantHasTime() || !isGatewayIdleForLowPriority(getGatewayLoad())) {
        restaurantDeferredUntil = Date.now() + 3000;
        return;
    }
    // 自动餐厅巡查是低优先级长轮次，只在网关空闲时发送；手动餐厅操作不经过这里。
    void runWithRequestClass('background', () => require('../services/restaurant-automation').runRestaurantTick())
        .catch((err) => logWarn('餐厅', err.message));
}
function ranchNextRunAt() {
    // 首轮农场和好友巡查先完成；长好友轮次的访问间隔也不插入场景切换。
    if (!unifiedSchedulerRunning || ranchRoutineQueued || farmTaskRunning || friendTaskRunning
        || !initialFarmCheckDone || !initialFriendCheckDone)
        return Infinity;
    const state = ranchAutomation.getRoutineState();
    const now = Date.now();
    const staggerUntil = dailyStaggerUntilMs(now);
    if (staggerUntil > now && state.nextCheckAt <= now)
        logDailyStaggerOnce('牧场巡查', now);
    return Math.max(state.nextCheckAt, ranchDeferredUntil, staggerUntil);
}
function wakeRanchMarketExchange({ id }) {
    if (!loginReady)
        return;
    const auto = getAutomation();
    // 松果到账还要认「只买折扣」开关：否则只开它时到账不会唤醒。
    if (!isRanchMarketEnabled(auto) || !isRanchMarketCurrencyEnabled(auto, id))
        return;
    ranchAutomation.requestMarketCheck();
    scheduleUnifiedNextTick();
}
function onRanchMarketVisitChanged(rotation) {
    if (!loginReady || !isRanchMarketEnabled(getAutomation()))
        return;
    if (ranchAutomation.noteMarketVisit(rotation))
        scheduleUnifiedNextTick();
}
function onRanchBookReward(kind, available) {
    if (ranchAutomation.noteBookReward(kind, available) && loginReady && getAutomation().ranch_illustrated)
        scheduleUnifiedNextTick();
}
function onRanchFacilitiesChanged(facilities) {
    if (!loginReady || !getAutomation().ranch_activate_shed)
        return;
    if (ranchAutomation.noteRanchFacilities(facilities))
        scheduleUnifiedNextTick();
}
function runRanchRoutine(detached = false) {
    if (!loginReady || Date.now() < ranchNextRunAt())
        return Promise.resolve();
    const generation = runtimeGeneration;
    ranchRoutineQueued = true;
    return runExclusiveAutomationTask('ranch_routine', async () => {
        if (!loginReady || generation !== runtimeGeneration)
            return;
        // 排队期间农场可能已到期，拿到锁后重新判断，避免空切一次牧场。
        if (farmTaskRunning || friendTaskRunning || Date.now() >= Math.min(nextFarmRunAt, nextFriendRunAt))
            return;
        const deferMs = nextBusinessTickDeferMs('ranch');
        if (deferMs > 0) {
            ranchDeferredUntil = Date.now() + deferMs;
            return;
        }
        if (!isGatewayIdleForLowPriority(getGatewayLoad())) {
            ranchDeferredUntil = Date.now() + 1000;
            return;
        }
        const state = ranchAutomation.getRoutineState();
        if (state.doneToday || Date.now() < state.nextCheckAt)
            return;
        await runWithRequestClass('farm', () => ranchAutomation.run({
            farmDeadline: () => Math.min(nextFarmRunAt, friendTaskRunning ? Date.now() : nextFriendRunAt),
            canContinue: () => loginReady && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad()),
        }));
    }, { detached }).finally(() => {
        ranchRoutineQueued = false;
        scheduleUnifiedNextTick();
    });
}
const workerScheduler = createScheduler('worker');
let illustratedRoutineQueued = false;
function queueIllustratedRoutine() {
    if (illustratedRoutineQueued || !illustratedAutomation.isDue())
        return;
    const generation = runtimeGeneration;
    const canContinue = () => loginReady && generation === runtimeGeneration;
    illustratedRoutineQueued = true;
    runExclusiveAutomationTask('illustrated_rewards', async () => {
        if (!canContinue() || !isGatewayIdleForLowPriority(getGatewayLoad()))
            return;
        await runWithRequestClass('farm', () => illustratedAutomation.run({ canContinue }));
    }).catch((cause) => logWarn('图鉴', `自动领奖检查失败：${cause.message}`))
        .finally(() => { illustratedRoutineQueued = false; });
}
async function runDailyRoutines(force = false) {
    if (!loginReady)
        return;
    try {
        await checkAndClaimEmails();
        await openCharitySettlementGiftPacksSilently();
        await checkDailyShareStatus(force);
        await performDailyMonthCardGift(force);
        await buyFreeGifts(force);
        await performDailyVipGift(force);
    }
    catch (e) {
        log('系统', `每日任务调度失败: ${e.message}`, { module: 'system', event: '每日任务', result: 'error' });
    }
}
function stopDailyRoutineTimer() {
    workerScheduler.clear('daily_routine_interval');
}
function startDailyRoutineTimer(runImmediately = true) {
    stopDailyRoutineTimer();
    lastDailyRunDate = getSystemDateKey();
    // 登录时检查日常任务，邮箱仍遵守配置的领取时间。
    if (runImmediately)
        runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true)).catch(() => null);
    workerScheduler.setIntervalTask('daily_routine_interval', 30 * 1000, () => {
        if (!loginReady)
            return;
        queueIllustratedRoutine();
        const today = getSystemDateKey();
        if (today === lastDailyRunDate) {
            const email = getEmailDailyState();
            if (!email.doneToday && email.result !== 'running' && Date.now() >= email.nextCheckAt) {
                runExclusiveAutomationTask('email_claim', async () => {
                    if (loginReady)
                        await checkAndClaimEmails();
                }).catch(() => null);
            }
            return;
        }
        const now = Date.now();
        if (isDailyStaggerActive(now)) {
            logDailyStaggerOnce('每日礼包与日常任务', now);
            return;
        }
        lastDailyRunDate = today;
        runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true)).catch(() => null);
    });
}
function normalizeIntervalRangeSec(minSec, maxSec, fallbackSec) {
    const fallback = Math.max(1, Number.parseInt(fallbackSec, 10) || 1);
    let min = Math.max(1, Number.parseInt(minSec, 10) || fallback);
    let max = Math.max(1, Number.parseInt(maxSec, 10) || fallback);
    if (min > max)
        [min, max] = [max, min];
    return { min, max };
}
function applyIntervalsToRuntime(intervals) {
    const data = (intervals && typeof intervals === 'object') ? intervals : {};
    const farmLegacy = Math.max(1, Number.parseInt(data.farm, 10) || 2);
    const farmRange = normalizeIntervalRangeSec(data.farmMin, data.farmMax, farmLegacy);
    CONFIG.farmCheckIntervalMin = farmRange.min * 1000;
    CONFIG.farmCheckIntervalMax = farmRange.max * 1000;
    CONFIG.farmCheckInterval = CONFIG.farmCheckIntervalMin;
    // 好友帮助、偷菜、放虫放草共用一个好友任务间隔。
    const helpMin = Number.parseInt(data.helpMin, 10) || 12;
    const helpMax = Number.parseInt(data.helpMax, 10) || 15;
    const stealMin = Number.parseInt(data.stealMin, 10) || 12;
    const stealMax = Number.parseInt(data.stealMax, 10) || 15;
    const friendMin = data.friendMin ?? Math.min(helpMin, stealMin);
    const friendMax = data.friendMax ?? Math.min(helpMax, stealMax);
    const friendRange = normalizeIntervalRangeSec(friendMin, friendMax, 12);
    workerConfig.friendCheckIntervalMin = friendRange.min * 1000;
    workerConfig.friendCheckIntervalMax = friendRange.max * 1000;
}
function randomIntervalMs(minMs, maxMs) {
    const minSec = Math.max(1, Math.floor(Math.max(1000, Number(minMs) || 1000) / 1000));
    const maxSec = Math.max(minSec, Math.floor(Math.max(1000, Number(maxMs) || minSec * 1000) / 1000));
    if (maxSec === minSec)
        return minSec * 1000;
    const sec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
    return sec * 1000;
}
function resetUnifiedSchedule() {
    const farmMs = randomIntervalMs(CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000, CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000);
    const friendMs = randomIntervalMs(workerConfig.friendCheckIntervalMin || 12000, workerConfig.friendCheckIntervalMax || 15000);
    const now = Date.now();
    nextFarmRunAt = now + farmMs;
    nextFriendRunAt = now + friendMs;
    businessBackoffMs.farm = 0;
    businessBackoffMs.friend = 0;
}
const BUSINESS_TICK_LABEL = { farm: '农场定时任务', friend: '好友定时任务', ranch: '牧场定时任务' };
function describeGatewayStall(load) {
    const parts = [];
    const misses = Number(load && load.heartbeatMisses) || 0;
    const oldest = Number(load && load.oldestPendingAgeMs) || 0;
    if (misses > 0)
        parts.push(`心跳漏 ${misses} 次`);
    if (oldest > 0)
        parts.push(`最老在途 ${(oldest / 1000).toFixed(1)}s`);
    parts.push(`pending=${Number(load && load.pending) || 0}`);
    parts.push(`queued=${Number(load && load.queued) || 0}`);
    return parts.join(', ');
}
/**
 * 网关卡住（心跳漏拍或有在途请求超过 5 秒没回包）时定时任务整轮让路，把连接留给心跳和 ACE 上报。
 * 返回本轮需要推迟的毫秒数，0 表示可以正常跑。日志只在进入/退出退避时各打一次，避免刷屏。
 */
function nextBusinessTickDeferMs(kind) {
    const load = getGatewayLoad();
    if (isGatewayHealthyForBusiness(load)) {
        if (businessBackoffMs[kind] > 0) {
            businessBackoffMs[kind] = 0;
            log('系统', `网关已恢复，${BUSINESS_TICK_LABEL[kind]}回到正常间隔`, {
                module: 'system',
                event: '网关退避',
                result: 'resume',
                requestClass: kind,
            });
        }
        return 0;
    }
    const firstDefer = businessBackoffMs[kind] === 0;
    const backoffMs = nextBusinessBackoffMs(businessBackoffMs[kind]);
    businessBackoffMs[kind] = backoffMs;
    if (firstDefer) {
        logWarn('系统', `网关无回包，${BUSINESS_TICK_LABEL[kind]}退避 ${Math.round(backoffMs / 1000)}s (${describeGatewayStall(load)})`, {
            module: 'system',
            event: '网关退避',
            result: 'defer',
            requestClass: kind,
            backoffMs,
        });
    }
    return backoffMs;
}
async function runFarmTick(auto) {
    if (farmTaskRunning)
        return;
    const farmDeferMs = nextBusinessTickDeferMs('farm');
    if (farmDeferMs > 0) {
        nextFarmRunAt = Date.now() + farmDeferMs;
        return;
    }
    farmTaskRunning = true;
    const farmMs = randomIntervalMs(CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000, CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000);
    const now = Date.now();
    const deferredDaily = isDailyStaggerActive(now);
    if (deferredDaily)
        logDailyStaggerOnce('每日任务领取', now);
    try {
        // 自己农场的定时任务统一挂在 farm 班次：优先级高于好友任务，低于用户前台操作。
        await runWithRequestClass('farm', async () => {
            if (auto.farm)
                await checkFarm();
            // 零点错峰期间只保留正常的农场巡查，把新一天的领奖/任务请求让给错峰时段。
            if (!deferredDaily) {
                if (auto.task)
                    await checkAndClaimTasks();
                if (auto.email !== false)
                    await openCharitySettlementGiftPacksSilently();
                if (auto.fertilizer_gift)
                    await openFertilizerGiftPacksSilently();
                if (auto.open_companion_gift)
                    await openCompanionGiftPacksSilently();
            }
        });
    }
    catch {
        // ignore
    }
    finally {
        nextFarmRunAt = Date.now() + farmMs;
        farmTaskRunning = false;
        initialFarmCheckDone = true;
    }
}
// ============ 好友统一任务：偷菜、帮助、放虫放草 ============
async function runFriendTick(auto) {
    if (friendTaskRunning)
        return;
    const generation = runtimeGeneration;
    const friendMs = randomIntervalMs(workerConfig.friendCheckIntervalMin || 12000, workerConfig.friendCheckIntervalMax || 15000);
    // friend 总开关仍控制好友任务总入口；关闭时也要推进到期时间，避免调度器每秒空转。
    if (!auto.friend) {
        nextFriendRunAt = Date.now() + friendMs;
        initialFriendCheckDone = true;
        return;
    }
    // 零点后按账号错峰启动好友巡查，避免所有账号同时恢复满额帮助/捣乱把网关打满。
    const now = Date.now();
    const staggerUntil = dailyStaggerUntilMs(now);
    if (staggerUntil > now) {
        nextFriendRunAt = Math.max(nextFriendRunAt, staggerUntil);
        initialFriendCheckDone = true;
        logDailyStaggerOnce('好友巡查', now);
        return;
    }
    const friendDeferMs = nextBusinessTickDeferMs('friend');
    if (friendDeferMs > 0) {
        nextFriendRunAt = Date.now() + friendDeferMs;
        return;
    }
    friendTaskRunning = true;
    try {
        // checkFriends 内部保留各自开关、经验上限、黑名单和每日捣乱次数判断。
        // 好友农场任务排在自己农场之后，前台操作永远优先于它。
        await runWithRequestClass('friend', () => checkFriends());
    }
    catch (e) {
        log('系统', `好友统一任务执行失败: ${e.message}`, { module: 'system', event: '好友统一任务', result: 'error' });
    }
    finally {
        if (generation === runtimeGeneration) {
            nextFriendRunAt = Date.now() + friendMs;
            friendTaskRunning = false;
            initialFriendCheckDone = true;
            scheduleUnifiedNextTick();
        }
    }
}
async function runUnifiedTick() {
    if (!unifiedSchedulerRunning || !loginReady)
        return;
    const generation = runtimeGeneration;
    const now = Date.now();
    const dueFarm = now >= nextFarmRunAt;
    const dueFriend = now >= nextFriendRunAt;
    if (!dueFarm && !dueFriend && now < Math.min(ranchNextRunAt(), restaurantNextRunAt()))
        return;
    const auto = getAutomation();
    // 好友按单次访问持锁，等待间隔不阻塞后续农场巡查。
    if (dueFarm)
        await runExclusiveAutomationTask('farm_tick', () => runFarmTick(auto));
    if (!unifiedSchedulerRunning || !loginReady || generation !== runtimeGeneration)
        return;
    if (dueFriend && !friendTaskRunning)
        void runFriendTick(auto);
    requestRestaurantTick();
    void runRanchRoutine(true).catch((error) => logWarn('牧场', `牧场例程失败：${error.message}`));
}
function scheduleUnifiedNextTick() {
    if (!unifiedSchedulerRunning)
        return;
    // 牧场离场可提前唤醒，但正在等待连接的农场巡查不能再排一轮。
    if (unifiedTickGeneration === runtimeGeneration)
        return;
    workerScheduler.clear('unified_next_tick');
    if (!loginReady)
        return;
    const now = Date.now();
    const nextAt = Math.min(farmTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFarmRunAt) || (now + 1000)), friendTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFriendRunAt) || (now + 1000)), ranchNextRunAt(), restaurantNextRunAt());
    if (!Number.isFinite(nextAt))
        return;
    const delayMs = Math.max(1000, nextAt - now); // 最低 1 秒
    const generation = runtimeGeneration;
    workerScheduler.setTimeoutTask('unified_next_tick', delayMs, async () => {
        if (generation !== runtimeGeneration || !unifiedSchedulerRunning || unifiedTickGeneration === generation)
            return;
        unifiedTickGeneration = generation;
        try {
            await runUnifiedTick();
        }
        finally {
            if (unifiedTickGeneration === generation)
                unifiedTickGeneration = null;
            if (generation === runtimeGeneration)
                scheduleUnifiedNextTick();
        }
    });
}
function startUnifiedScheduler() {
    if (unifiedSchedulerRunning)
        return;
    initialFarmCheckDone = false;
    initialFriendCheckDone = false;
    ranchDeferredUntil = 0;
    restaurantDeferredUntil = 0;
    businessBackoffMs.ranch = 0;
    unifiedSchedulerRunning = true;
    resetUnifiedSchedule();
    scheduleUnifiedNextTick();
}
function stopUnifiedScheduler() {
    unifiedSchedulerRunning = false;
    restaurantDeferredUntil = 0;
    require('../services/restaurant-automation').resetSchedule?.();
    farmTaskRunning = false;
    friendTaskRunning = false;
    workerScheduler.clear('unified_next_tick');
}
function stopMysteryShopTimer() {
    workerScheduler.clear('mystery_shop_initial');
    workerScheduler.clear('mystery_shop_interval');
    workerScheduler.clear('mystery_shop_after_save');
}
/**
 * 登录完成后的启动序列。
 *
 * 以前这里是四个错峰定时器（2s / 8s / 45s / 60s），结果每日礼包和任务要等到登录一分钟后
 * 才领，而且那时农场和好友循环已经在跑，几件事叠在一起反而把连接打满。
 * 现在改成登录动作一结束就**串行**跑完：串行意味着同一时刻只有一个业务请求在飞，
 * 既领得及时，也不会和心跳抢连接。
 */
async function runStartupSequence(canContinue = () => loginReady) {
    if (!loginReady || !canContinue())
        return;
    // 这个序列跑在登录初始化的 await 链上（心跳和 ACE 此时已经启动），
    // 抛出去会被 network.ts 当成「登录初始化失败」直接掐掉连接，所以整段自己兜住异常。
    try {
        // 登录期要领的东西按 farm 班次串行跑完：邮件 / 每日分享 / 月卡 / 免费礼包 / VIP → 任务。
        await runWithRequestClass('farm', async () => {
            if (!loginReady || !canContinue())
                return;
            await runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true));
            if (!loginReady || !canContinue())
                return;
            try {
                await checkAndClaimTasks();
            }
            catch (e) {
                log('系统', `登录后领取任务失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
            }
        });
        if (!loginReady || !canContinue())
            return;
        // 登录串行部分跑完，才挂上主循环和后续周期性定时器，避免启动期任务叠跑。
        startBusinessLoops();
    }
    catch (e) {
        log('系统', `登录启动序列执行失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
    }
}
function stopRareShopTimer() {
    workerScheduler.clear('rare_shop_interval');
    workerScheduler.clear('rare_shop_after_save');
}
function runRareShopTick() {
    if (!loginReady)
        return Promise.resolve();
    const { isRareShopAutomationEnabled, checkRareShopTick, } = require('../services/rare-shop-auto');
    if (!isRareShopAutomationEnabled(getAutomation()))
        return Promise.resolve();
    return checkRareShopTick().then((result) => {
        if (result.notifications?.length) {
            sendToMaster({ type: 'push_notify', candidates: result.notifications });
        }
    });
}
function startRareShopTimer() {
    const { isRareShopAutomationEnabled, RARE_SHOP_CHECK_INTERVAL_MS, } = require('../services/rare-shop-auto');
    stopRareShopTimer();
    if (!loginReady || !isRareShopAutomationEnabled(getAutomation()))
        return;
    workerScheduler.setIntervalTask('rare_shop_interval', RARE_SHOP_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('rare_shop', runRareShopTick).catch(() => null);
    }, { phaseMs: RARE_SHOP_CHECK_PHASE_MS });
}
function startBusinessLoops() {
    startFarmCheckLoop({ externalScheduler: true });
    startFriendCheckLoop({ externalScheduler: true });
    startUnifiedScheduler();
    startDailyRoutineTimer(false);
    startMysteryShopTimer();
    startRareShopTimer();
    startSolarCalendarTimer();
    startQingMeiTimer();
    startRestaurantAutomationTimer();
    startCloseFriendTimer(workerScheduler, () => loginReady);
    startTravelTimer(workerScheduler, () => loginReady);
    startPetCareTimer(workerScheduler, () => loginReady);
}
function runMysteryShopTick() {
    if (!loginReady)
        return Promise.resolve();
    const { isMysteryShopWatchEnabled, checkMysteryShopTick, } = require('../services/mystery-shop-auto');
    if (!isMysteryShopWatchEnabled(getAutomation()))
        return Promise.resolve();
    return checkMysteryShopTick().then((result) => {
        if (result.notifications?.length) {
            sendToMaster({ type: 'push_notify', candidates: result.notifications });
        }
    });
}
function startMysteryShopTimer() {
    const { isMysteryShopWatchEnabled, AUTO_BUY_CHECK_INTERVAL_MS, } = require('../services/mystery-shop-auto');
    stopMysteryShopTimer();
    if (!loginReady || !isMysteryShopWatchEnabled(getAutomation()))
        return;
    workerScheduler.setIntervalTask('mystery_shop_interval', AUTO_BUY_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('mystery_shop', runMysteryShopTick).catch(() => null);
    }, { phaseMs: MYSTERY_SHOP_CHECK_PHASE_MS });
}
let solarCalendarAutomation = null;
async function runSolarCalendarTick() {
    if (!loginReady)
        return;
    const automation = getAutomation() || {};
    if (!isSolarCalendarAutomationEnabled(automation))
        return;
    if (!solarCalendarAutomation) {
        const { getSolarCalendar, operateSolarCalendar } = require('../services/solar-calendar');
        const { getServerTimeSec } = require('../utils/utils');
        solarCalendarAutomation = createSolarCalendarAutomation({
            getSolarCalendar,
            operateSolarCalendar,
            getServerTimeSec,
            log,
        });
    }
    try {
        await solarCalendarAutomation.runSolarCalendarAutomation({
            claimEvents: automation.solar_calendar_claim_events === true,
            claimSeasons: automation.solar_calendar_claim_seasons === true,
            answerQuiz: automation.solar_calendar_answer_quiz === true,
        });
    }
    catch (e) {
        log('活动', `节令日历自动任务失败: ${e.message}`, { module: 'activity', event: '节令日历自动', result: 'error' });
    }
}
function stopSolarCalendarTimer() {
    workerScheduler.clear('solar_calendar_initial');
    workerScheduler.clear('solar_calendar_interval');
}
function startSolarCalendarTimer() {
    stopSolarCalendarTimer();
    if (!loginReady || !isSolarCalendarAutomationEnabled(getAutomation()))
        return;
    // 150s 而不是和奶茶一样的 90s：两个首跑同秒会一起抢锁，把登录后第一次读取挤成一波突发。
    workerScheduler.setTimeoutTask('solar_calendar_initial', 150000, () => {
        runExclusiveAutomationTask('solar_calendar', runSolarCalendarTick).catch(() => null);
    });
    workerScheduler.setIntervalTask('solar_calendar_interval', SOLAR_CALENDAR_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('solar_calendar', runSolarCalendarTick).catch(() => null);
    }, { phaseMs: SOLAR_CALENDAR_CHECK_PHASE_MS });
}
let qingMeiAutomation = null;
async function runQingMeiTick() {
    if (!loginReady)
        return;
    const automation = getAutomation() || {};
    if (!isQingMeiAutomationEnabled(automation))
        return;
    if (!qingMeiAutomation) {
        const { getCurrentQingMeiActivity, claimQingMeiDailySeed, startQingMeiBrew, continueQingMeiBrew, settleQingMeiBrew, } = require('../services/activity-center');
        const { getServerTimeSec } = require('../utils/utils');
        qingMeiAutomation = createQingMeiAutomation({
            getActivity: getCurrentQingMeiActivity,
            claimSeed: claimQingMeiDailySeed,
            startBrew: (ingredients) => startQingMeiBrew(ingredients),
            continueBrew: continueQingMeiBrew,
            settleBrew: settleQingMeiBrew,
            getServerTimeSec,
            log,
        });
    }
    try {
        await qingMeiAutomation.runQingMeiAutomation({
            claimSeed: automation.qingmei_auto_claim_seed === true,
            brewSell: automation.qingmei_auto_brew_sell === true,
        });
    }
    catch (e) {
        log('活动', `琼酿换万金自动任务失败: ${e.message}`, {
            module: 'activity',
            event: '琼酿换万金自动',
            result: 'error',
        });
    }
}
function stopQingMeiTimer() {
    workerScheduler.clear('qingmei_initial');
    workerScheduler.clear('qingmei_interval');
}
function startQingMeiTimer() {
    stopQingMeiTimer();
    if (!loginReady || !isQingMeiAutomationEnabled(getAutomation()))
        return;
    // 首跑 260s，避开登录后节令/旅行/宠物等首轮同步。
    workerScheduler.setTimeoutTask('qingmei_initial', 260000, () => {
        runExclusiveAutomationTask('qingmei', runQingMeiTick).catch(() => null);
    });
    workerScheduler.setIntervalTask('qingmei_interval', QINGMEI_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('qingmei', runQingMeiTick).catch(() => null);
    }, { phaseMs: QINGMEI_CHECK_PHASE_MS });
}
function startRestaurantTimer(changed = false) {
    const generation = runtimeGeneration;
    const ra = require('../services/restaurant-automation');
    ra.setRestaurantPushNotifier?.((candidates) => {
        if (Array.isArray(candidates) && candidates.length) {
            sendToMaster({ type: 'push_notify', candidates });
        }
    });
    ra.startRestaurantTimer(workerScheduler, () => loginReady && generation === runtimeGeneration, scheduleUnifiedNextTick, restaurantHasTime, changed);
}
function startRestaurantAutomationTimer() {
    startRestaurantTimer(false);
}
function applyRuntimeConfig(snapshot, syncNow = false) {
    const rev = Number((snapshot || {}).__revision || 0);
    if (rev > 0 && rev < appliedConfigRevision) {
        if (syncNow)
            syncStatus();
        return appliedConfigRevision;
    }
    const prevAuto = getAutomation();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    if (snapshot && snapshot.systemTimeZone !== undefined) {
        updateRuntimeConfig({ timeZone: snapshot.systemTimeZone });
    }
    if (!loginReady && snapshot && snapshot.systemServerUrl !== undefined) {
        updateRuntimeConfig({ serverUrl: String(snapshot.systemServerUrl || '') });
    }
    if (!loginReady && snapshot?.systemDeviceInfo) {
        updateRuntimeConfig({ deviceInfo: snapshot.systemDeviceInfo });
    }
    if (!loginReady && snapshot?.systemWxClientVersion !== undefined) {
        updateRuntimeConfig({ wxClientVersion: String(snapshot.systemWxClientVersion || '') });
    }
    if (!loginReady && snapshot && snapshot.systemClientVersion !== undefined) {
        updateRuntimeConfig({ clientVersion: String(snapshot.systemClientVersion || '') });
    }
    const appliedSnapshot = applyConfigSnapshot(snapshot || {}, { persist: false, accountId });
    // 大小号联动：master 下发的「禁止偷取的大号 GID」同步到本 worker 的联动守卫。
    if (snapshot && snapshot.protectedFriendGids !== undefined) {
        try {
            require('../services/linked-harvest').setProtectedGids(snapshot.protectedFriendGids);
        }
        catch { /* noop */ }
    }
    configureEmailClaim({ hour: appliedSnapshot.emailClaimHour, accountId });
    const nextRanchAuto = getAutomation();
    const ranchChanged = Object.keys(nextRanchAuto).some(key => key.startsWith('ranch_')
        && JSON.stringify(nextRanchAuto[key]) !== JSON.stringify(prevAuto[key]));
    if (ranchChanged)
        ranchAutomation.resetSchedule();
    if (rev > appliedConfigRevision)
        appliedConfigRevision = rev;
    // 优先使用本次下发的间隔，避免 worker 内部 store 漂移导致回退默认值
    const incomingIntervals = (snapshot && snapshot.intervals && typeof snapshot.intervals === 'object')
        ? snapshot.intervals
        : null;
    if (incomingIntervals) {
        applyIntervalsToRuntime(incomingIntervals);
    }
    if (loginReady) {
        refreshFarmCheckLoop(200);
        refreshFriendCheckLoop(200);
        resetUnifiedSchedule();
        scheduleUnifiedNextTick();
        const hasAutomationPayload = !!(snapshot && snapshot.automation && typeof snapshot.automation === 'object');
        if (hasAutomationPayload) {
            const nextAuto = getAutomation();
            const prevFertilizerMode = String(prevAuto && prevAuto.fertilizer ? prevAuto.fertilizer : '').toLowerCase();
            const nextFertilizerMode = String(nextAuto && nextAuto.fertilizer ? nextAuto.fertilizer : '').toLowerCase();
            const fertilizerChanged = prevFertilizerMode !== nextFertilizerMode;
            if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic' || nextFertilizerMode === 'smart')) {
                workerScheduler.setTimeoutTask('fertilizer_immediate_after_save', 600, async () => {
                    if (!loginReady)
                        return;
                    try {
                        await runExclusiveAutomationTask('fertilizer_immediate', () => runFertilizerByConfig([], { skipNormal: true }));
                    }
                    catch (e) {
                        log('施肥', `保存配置后立即施肥失败: ${e.message}`, {
                            module: 'farm',
                            event: '施肥',
                            result: 'error',
                        });
                    }
                });
            }
            startMysteryShopTimer();
            startRareShopTimer();
            if (require('../services/rare-shop-auto').rareShopConfigChanged(prevAuto, nextAuto)) {
                workerScheduler.setTimeoutTask('rare_shop_after_save', 800, () => {
                    if (!loginReady || !isRareShopAutomationEnabled(getAutomation()))
                        return;
                    runExclusiveAutomationTask('rare_shop', runRareShopTick).catch(() => null);
                });
            }
            startSolarCalendarTimer();
            startQingMeiTimer();
            const restaurantChanged = Object.keys(nextAuto).some(key => key.startsWith('restaurant_')
                && JSON.stringify(nextAuto[key]) !== JSON.stringify(prevAuto?.[key]));
            startRestaurantTimer(restaurantChanged);
            startCloseFriendTimer(workerScheduler, () => loginReady);
            startTravelTimer(workerScheduler, () => loginReady);
            startPetCareTimer(workerScheduler, () => loginReady);
        }
    }
    if (syncNow)
        syncStatus();
    return appliedConfigRevision;
}
// 接收主进程指令
onMasterMessage(async (msg) => {
    try {
        if (msg.type === 'start') {
            // 会话代号：主进程每次启动 Worker 都会换一个新值。
            // 收获关联靠它把「这一代会话」和「上一代会话」分开——
            // 收到与自己 epoch 不符的联动消息一律丢弃。
            process.env.FARM_SESSION_EPOCH = String(msg.sessionEpoch || '');
            await startBot(msg.config);
        }
        else if (msg.type === 'stop' || msg.type === 'detach') {
            await stopBot(msg.type === 'detach');
        }
        else if (msg.type === 'api_call') {
            handleApiCall(msg);
        }
        else if (msg.type === 'linked_harvest_ready') {
            // 大号侧：按小号的成熟通知定向偷菜。
            const { onLinkedHarvestReady } = require('../services/linked-steal-runner');
            const friendApi = require('../services/friend/api');
            await onLinkedHarvestReady(msg, {
                accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                getGid: () => Number(getUserState()?.gid) || 0,
                isAlive: () => Boolean(loginReady && isRunning),
                getAutomation,
                enterFriendFarm: (gid) => friendApi.enterFriendFarm(gid),
                leaveFriendFarm: (gid) => friendApi.leaveFriendFarm(gid),
                stealHarvest: (gid, landIds) => friendApi.stealHarvest(gid, landIds),
                log,
                logWarn,
                sendToMaster,
            });
        }
        else if (msg.type === 'linked_harvest_actor') {
            // 小号侧：收到大号的偷取回执，绑定证据后才放行自己的收获。
            const linked = require('../services/linked-harvest');
            // 兜底：回执里带 mainGid，本地即记住「这个大号不能当好友偷」，
            // 不依赖 master 下发 config 的时序（config 可能早于大号登录、取不到 gid）。
            linked.rememberProtectedGid(msg?.mainGid);
            const accepted = linked.linkedHarvest.acceptActor(String(process.env.FARM_ACCOUNT_ID || ''), Number(getUserState()?.gid) || 0, msg, (reason) => log('账号联动', `大号偷取回执未采纳：${reason}`, {
                module: 'friend', event: '联动回执', result: 'rejected',
                accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                linkId: String(msg?.linkId || ''),
                landIds: Array.isArray(msg?.landIds) ? msg.landIds : [],
            }));
            if (accepted) {
                log('账号联动', `已采纳大号偷取回执（${Array.isArray(msg?.landIds) ? msg.landIds.length : 0} 块）`, {
                    module: 'friend', event: '联动回执', result: 'ok',
                    accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                    landIds: Array.isArray(msg?.landIds) ? msg.landIds : [],
                });
            }
        }
        else if (msg.type === 'config_sync') {
            applyRuntimeConfig(msg.config || {}, true);
        }
        else if (msg.type === 'reload_config') {
            if (typeof loadConfigs === 'function')
                loadConfigs();
            // 藏品表由 collections 模块单独缓存，不跟着 loadConfigs 走（热同步会更新它们）。
            try {
                require('../services/collections').reloadCollectionsConfigs();
            }
            catch {
                // 藏品模块不可用时只重载主配置
            }
        }
    }
    catch (e) {
        sendToMaster({
            type: 'error',
            error: {
                message: String(e?.message || e || 'Worker error'),
                code: e?.code,
                errorMessage: e?.errorMessage ?? e?.error_message,
                name: String(e?.name || 'Error'),
            },
        });
    }
});
async function startBot(config) {
    if (isRunning)
        return;
    isRunning = true;
    shutdownStarted = false;
    runtimeGeneration += 1;
    const { code, platform, systemTimeZone, systemServerUrl, systemClientVersion, systemWxClientVersion, systemDeviceInfo } = config;
    if (systemTimeZone !== undefined)
        updateRuntimeConfig({ timeZone: systemTimeZone });
    if (systemServerUrl !== undefined)
        updateRuntimeConfig({ serverUrl: String(systemServerUrl || '') });
    if (systemDeviceInfo)
        updateRuntimeConfig({ deviceInfo: systemDeviceInfo });
    if (systemWxClientVersion !== undefined)
        updateRuntimeConfig({ wxClientVersion: String(systemWxClientVersion || '') });
    if (systemClientVersion !== undefined)
        updateRuntimeConfig({ clientVersion: String(systemClientVersion || '') });
    CONFIG.platform = platform || 'qq';
    // 注意：间隔配置由 applyIntervalsToRuntime 统一处理，不要在这里覆盖
    await loadProto();
    log('系统', '正在连接服务器...');
    // 加载保存的配置
    applyRuntimeConfig(getConfigSnapshot(), false);
    initStatusBar();
    setStatusPlatform(CONFIG.platform);
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    onWsError = (payload) => {
        if ((Number(payload?.code) || 0) !== 400)
            return;
        const now = Date.now();
        if (now - wsErrorHandledAt < 4000)
            return;
        wsErrorHandledAt = now;
        log('系统', '连接被拒绝，可能需要更新 Code');
        sendToMaster({
            type: 'ws_error',
            code: 400,
            message: payload?.message || '',
        });
        if (isRunning) {
            handleTerminalDisconnect({
                source: 'ws_error',
                code: 400,
                reason: payload?.message || '连接被拒绝',
                phase: 'connecting',
            });
        }
    };
    networkEvents.on('ws_error', onWsError);
    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
    }
    onDisconnected = (payload) => {
        handleTerminalDisconnect(payload);
    };
    networkEvents.on('disconnected', onDisconnected);
    networkEvents.on('kickout', onKickout);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.on('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    networkEvents.on('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    const generation = runtimeGeneration;
    const canContinueLogin = () => isRunning && !shutdownStarted && generation === runtimeGeneration;
    const onLoginSuccess = async () => {
        if (!canContinueLogin() || loginReady)
            return;
        loginReady = true;
        ranchAutomation.resetSchedule();
        if (onSellGain) {
            networkEvents.off('sell', onSellGain);
        }
        onSellGain = (deltaGold) => {
            const delta = Number(deltaGold || 0);
            if (!Number.isFinite(delta) || delta <= 0)
                return;
            recordOperation('sell', 1);
        };
        networkEvents.on('sell', onSellGain);
        if (onFarmHarvested) {
            networkEvents.off('farmHarvested', onFarmHarvested);
        }
        onFarmHarvested = async () => {
            if (harvestSellRunning)
                return;
            if (!getAutomation().sell)
                return;
            harvestSellRunning = true;
            try {
                await runExclusiveAutomationTask('harvest_sell', sellAllFruits);
            }
            catch (e) {
                log('仓库', `收获后自动出售失败: ${e.message}`, { module: 'warehouse', event: '收获后出售', result: 'error' });
            }
            finally {
                harvestSellRunning = false;
            }
        };
        networkEvents.on('farmHarvested', onFarmHarvested);
        networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.on('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
        networkEvents.on('ranchMarketVisitChanged', onRanchMarketVisitChanged);
        if (onDogSkillGiftPending) {
            networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        }
        onDogSkillGiftPending = (count) => {
            const pendingCount = Math.max(0, toNum(count));
            if (pendingCount <= 0 || !loginReady)
                return;
            runExclusiveAutomationTask('dog_skill_gifts', () => checkAndClaimDogSkillGifts(pendingCount)).catch(() => null);
        };
        networkEvents.on('dogSkillGiftPending', onDogSkillGiftPending);
        try {
            await runExclusiveAutomationTask('activity_windows_refresh', refreshActivityWindows);
        }
        catch (e) {
            logWarn('仓库', `活动时间初始化失败: ${e?.message || e}`);
        }
        if (!canContinueLogin())
            return;
        // 登录后只拉一次背包，同时初始化点券（1002）和金豆豆（1005）
        try {
            const bagReply = await runExclusiveAutomationTask('login_bag_init', getBag);
            const items = getBagItems(bagReply);
            let coupon = 0;
            let goldBean = 0;
            for (const it of (items || [])) {
                const id = toNum(it && it.id);
                if (id === 1002) {
                    coupon = toNum(it.count);
                }
                else if (id === 1005) {
                    goldBean = toNum(it.count);
                }
            }
            const state = getUserState();
            state.coupon = Math.max(0, coupon);
            state.goldBean = Math.max(0, goldBean);
        }
        catch {
            // ignore
        }
        // 登录成功后，以当前金币/经验/点券作为统计基线，并清空会话增量
        const latest = getUserState();
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        initStatsWithPersistence(accountId, Number(latest.gold || 0), Number(latest.exp || 0), Number(latest.coupon || 0));
        if (!canContinueLogin())
            return;
        if (config.sessionId) {
            startBusinessLoops();
            syncStatus();
            await activateHostedSession();
            return;
        }
        resetSessionGains();
        await activateHostedSession();
        // 登录成功后启动各模块
        await runExclusiveAutomationTask('invite_codes', processInviteCodes);
        if (!canContinueLogin())
            return;
        if (getAutomation().fertilizer_gift) {
            await runExclusiveAutomationTask('fertilizer_gifts_login', openFertilizerGiftPacksSilently).catch(() => 0);
            if (!canContinueLogin())
                return;
        }
        if (!canContinueLogin())
            return;
        // 立即发送一次状态，再串行跑启动序列（不阻塞状态上报）
        syncStatus();
        await runExclusiveAutomationTask('startup_sequence', () => runStartupSequence(canContinueLogin));
    };
    configureHostedSession(config);
    connect(code, onLoginSuccess);
    // 启动定时状态同步
    workerScheduler.setIntervalTask('status_sync', 3000, syncStatus, { preventOverlap: true });
}
function detachRuntimeListeners() {
    networkEvents.off('kickout', onKickout);
    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
        onDisconnected = null;
    }
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    if (onSellGain) {
        networkEvents.off('sell', onSellGain);
        onSellGain = null;
    }
    if (onFarmHarvested) {
        networkEvents.off('farmHarvested', onFarmHarvested);
        onFarmHarvested = null;
    }
    networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
    networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    if (onDogSkillGiftPending) {
        networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        onDogSkillGiftPending = null;
    }
}
function quiesceBot(reason, detach = false) {
    shutdownStarted = true;
    runtimeGeneration += 1;
    isRunning = false;
    loginReady = false;
    stopUnifiedScheduler();
    stopFarmCheckLoop();
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    cleanupTaskSystem();
    workerScheduler.clearAll();
    detachRuntimeListeners();
    const done = detach ? detachHostedSession() : cleanup(reason);
    syncStatus(true);
    return done;
}
if (process.send)
    process.once('disconnect', () => { void stopBot(true); });
async function stopBot(detach = false) {
    if (!shutdownStarted) {
        saveStats();
        try {
            await quiesceBot(detach ? '后端更新' : '主动停止', detach);
        }
        finally {
            exitWorker(0);
        }
        return;
    }
    exitWorker(0);
}
function handleTerminalDisconnect(payload) {
    if (shutdownStarted)
        return;
    const source = String(payload?.source || 'ws_close');
    const code = Number(payload?.code) || 0;
    const reason = String(payload?.reason || '连接已断开');
    const phase = String(payload?.phase || 'unknown');
    log('系统', `连接已断开，本进程不再复用旧 Code 重连（是否用原 Code 重启由主进程决定）(source=${source}, code=${code}, phase=${phase})`, {
        source, disconnectCode: code, reason, phase, diagnostics: payload?.diagnostics || null,
    });
    saveStats();
    void Promise.resolve(quiesceBot(`连接断开: ${source}`, true)).catch((err) => logWarn('连接', err.message));
    sendToMaster({
        type: 'account_disconnected',
        source,
        code,
        reason,
        phase,
        connectionId: Number(payload?.connectionId) || 0,
        diagnostics: payload?.diagnostics || null,
        at: Number(payload?.at) || Date.now(),
    });
    setTimeout(exitWorker, 300, 0);
}
function onKickout(payload) {
    if (shutdownStarted)
        return;
    const reason = payload && payload.reason ? payload.reason : '未知';
    const reasonCode = Number(payload?.reasonCode) || 0;
    const diagnostics = payload?.diagnostics || null;
    log('系统', `检测到踢下线，准备自动停止账号。原因: ${reason} (${reasonCode})`, { reasonCode, diagnostics });
    saveStats();
    void Promise.resolve(quiesceBot(`踢下线: ${reason}`)).catch((err) => logWarn('连接', err.message));
    sendToMaster({ type: 'account_kicked', reason, reasonCode, diagnostics });
    setTimeout(exitWorker, 300, 0);
}
/**
 * 面板只读接口：只拉取游戏状态、不写任何服务端数据，可以与后台自动化任务并发执行。
 * 它们不能排进 runExclusiveAutomationTask 的全局互斥队列——好友巡查 / 旅行自动化等
 * 长任务会把队列占满，面板每个只读请求都要等「在途任务 + 排队任务 + 任务间 1.5s 强制间隔」，
 * 个人页、宠物页打开就要等几十秒。真正需要互斥的操作（牧场场景切换等）在各自服务内部
 * 已经自己拿了 runExclusiveAutomationTask，外层这层锁只对写操作有意义。
 */
const READ_ONLY_PANEL_METHODS = new Set([
    'rawProto',
    'getDecorState',
    'getPetShop',
    'getPetDecor',
    'getSchedulers',
    'getAnalytics',
    'getLands',
    'getIllustratedSnapshot',
    'getCollectionsSnapshot',
    'getSolarCalendar',
    'getFriends',
    'getFriendsCache',
    'getInteractRecords',
    'getFriendLands',
    'getFriendInteractionItems',
    'getSelfInteractionItems',
    'getSeeds',
    'getBag',
    'getBagSeeds',
    'getDiamondBalance',
    'getDogSkillGiftStatus',
    'getPetInfo',
    'getPetProtectLogs',
    'getDailyGiftOverview',
    'getRanchState',
    'getRestaurantState',
    'getRestaurantCareer',
    'getRestaurantBag',
    'getRestaurantTasks',
    'getRestaurantAutomationReport',
    'previewRestaurantAutomation',
    'getRanchActivityDirectorySnapshot',
    'getActivityDirectorySnapshot',
    'getActivityCenterSnapshot',
    'getCurrentSeasonEvent',
    'getCurrentStellarActivity',
    'getCurrentStarSandShop',
    'getCurrentSolarTerms',
    'getCurrentQixiActivity',
    'getCurrentCharityRedFlowerActivity',
    'getCurrentWeatherActivity',
    'getCurrentQingMeiActivity',
    'getCurrentYishuHuanfuActivity',
    'getWinterWishActivity',
    'getPetDiary',
    'getPetDiaryRecords',
    'getPetDiaryFriend',
    'getTravelActivity',
    'getTravelTrip',
    'getTravelMemory',
    'getTravelInvites',
    'getTravelMap',
    'getTravelDiaries',
    'getTravelPass',
    'getTravelCardHolders',
    'getTravelCardInbox',
    'getWeatherFriends',
    'getAutumnActivity',
    'getMugeActivity',
    'getMilkTeaActivity',
    'getShareRewardActivity',
    'getPropsShop',
    'getMallCatalog',
    'getRareShop',
    'getMysteryShop',
    'getCloseFriendOverview',
    'queryYishuHuanfuCatalog',
    'queryYishuHuanfuRecords',
    'queryYishuHuanfuShop',
]);
// 处理来自 Admin 面板的直接调用请求 (如: 购买种子、开关设置等)
async function handleApiCall(msg) {
    const { id, method, args } = msg;
    let result = null;
    let error = null;
    try {
        if (method === 'applyRuntimeConfigSnapshot') {
            const appliedRevision = applyRuntimeConfig((args && args[0]) || {}, true);
            result = { appliedRevision };
        }
        else {
            if (!isRunning || shutdownStarted || !loginReady) {
                throw new Error('账号未连接');
            }
            const dispatchPanelMethod = async () => {
                if (!loginReady || shutdownStarted)
                    throw new Error('账号未连接');
                switch (method) {
                    case 'getRanchState':
                        // 打包版的 fork 使用 JSON IPC，会把缺省的好友 GID 编码成 null。
                        result = await require('../services/ranch').getRanchState(args[0], args[1], args[2] ?? undefined);
                        break;
                    case 'getRestaurantState':
                        result = await require('../services/restaurant').getRestaurantState(args[0] || 'overview');
                        break;
                    case 'operateRestaurant':
                        result = await require('../services/restaurant').operateRestaurant(args[0], args[1] || {});
                        break;
                    case 'getRestaurantCareer':
                        result = await require('../services/restaurant/state').getRestaurantCareerLive();
                        break;
                    case 'getRestaurantBag':
                        result = await require('../services/restaurant/state').getRestaurantBagLive();
                        break;
                    case 'getRestaurantTasks':
                        result = await require('../services/restaurant/state').getRestaurantTasksLive();
                        break;
                    case 'getRestaurantAutomationReport':
                        result = await require('../services/restaurant/auto-budget').automationReport();
                        break;
                    case 'previewRestaurantAutomation':
                        result = await require('../services/restaurant/auto-budget').automationPreview();
                        break;
                    case 'reviewRestaurantAutomation':
                        result = await require('../services/restaurant/auto-budget').automationReport(args[0]);
                        break;
                    case 'runRestaurantAutomation':
                        result = await require('../services/restaurant-automation').runRestaurantAutomation(args[0], args[1] || {});
                        break;
                    case 'clearRanchIllustratedNew':
                        result = await require('../services/ranch/book').clearGiantBookNew();
                        break;
                    case 'clearRanchIllustratedNew':
                        result = await require('../services/ranch/book').clearGiantBookNew();
                        break;
                    case 'prepareRanchAction':
                        result = await require('../services/ranch').prepareRanchAction(args[0], args[1]);
                        break;
                    case 'operateRanch':
                        result = await require('../services/ranch').operateRanch(args[0], args[1]);
                        break;
                    case 'getLands':
                        result = await getLandsDetail(args[0] === true);
                        break;
                    case 'getIllustratedSnapshot':
                        result = await require('../services/illustrated').getIllustratedSnapshot();
                        break;
                    case 'getCollectionsSnapshot':
                        result = await require('../services/collections').getCollectionsSnapshot();
                        break;
                    case 'operateCollections':
                        result = await require('../services/collections').operateCollections(args[0], args[1]);
                        break;
                    case 'claimIllustratedRewards':
                        result = await require('../services/illustrated').claimIllustratedRewards(args[0]);
                        break;
                    case 'clearIllustratedNew':
                        result = await require('../services/illustrated').clearIllustratedNew(args[0]);
                        break;
                    case 'getSolarCalendar':
                        result = await require('../services/solar-calendar').getSolarCalendar();
                        break;
                    case 'operateSolarCalendar':
                        result = await require('../services/solar-calendar').operateSolarCalendar(args[0], args[1]);
                        break;
                    case 'getFriends':
                        result = await getFriendsList(args[0] === true, 'normal', args[1] === true);
                        if (args[2])
                            result = { data: result, partial: isFriendsListPartial() };
                        break;
                    case 'getFriendsCache':
                        result = getFriendsListCacheOnly();
                        if (args[0])
                            result = { data: result, partial: isFriendsListPartial() };
                        break;
                    case 'clearFriendsCache':
                        require('../services/friend').clearFriendsListCache();
                        result = { ok: true };
                        break;
                    case 'getInteractRecords':
                        result = await getInteractRecords();
                        break;
                    case 'getFriendLands':
                        result = await getFriendLandsDetail(args[0], args[1] === true);
                        break;
                    case 'getFriendInteractionItems':
                        result = await require('../services/friend-interaction-items').getFriendInteractionItems(args[0] === true);
                        break;
                    case 'useFriendInteractionItemBatch':
                        result = await require('../services/friend-interaction-items').useFriendInteractionItemBatch(args[0], args[1], args[2], args[3] === true);
                        break;
                    case 'useFriendFarmInteractionItem':
                        result = await require('../services/friend-interaction-items').useFriendFarmInteractionItem(args[0], args[1], args[2] === true);
                        break;
                    case 'getSelfInteractionItems':
                        result = await require('../services/friend-interaction-items').getSelfInteractionItems(args[0] === true);
                        break;
                    case 'useSelfInteractionItemBatch':
                        result = await require('../services/friend-interaction-items').useSelfInteractionItemBatch(args[0], args[1], args[2] === true);
                        break;
                    case 'useSelfFarmPlacementItem':
                        result = await require('../services/friend-interaction-items').useSelfFarmPlacementItem(args[0], args[1] === true, args[2] || {});
                        break;
                    case 'cleanOwnFarmPlacementItems':
                        result = await require('../services/friend-interaction-items').cleanOwnFarmPlacementItems(args[0]);
                        break;
                    case 'doFriendOp':
                        result = await doFriendOperation(args[0], args[1], args[2] === true);
                        break;
                    case 'delFriend':
                        result = await deleteFriend(args[0]);
                        break;
                    case 'getSeeds':
                        result = await getAvailableSeeds(args[0] === true);
                        break;
                    case 'purchaseSeed':
                        result = await purchaseSeed(args[0], args[1]);
                        break;
                    case 'getBag':
                        result = await require('../services/warehouse').getBagDetail();
                        break;
                    case 'getBagSeeds':
                        result = await require('../services/warehouse').getBagSeeds();
                        break;
                    case 'getDiamondBalance':
                        result = await require('../services/pay').getDiamondBalance();
                        break;
                    case 'useItem': {
                        const { useItem: _useItem } = require('../services/warehouse');
                        const itemId = Number(args[0]) || 0;
                        const count = Math.max(1, Number(args[1]) || 1);
                        const uid = Number(args[2]) || 0;
                        result = await _useItem(itemId, count, [], uid);
                        break;
                    }
                    case 'sellItems': {
                        const { sellItems: _sell } = require('../services/warehouse');
                        const sellList = Array.isArray(args[0]) ? args[0] : [];
                        result = await _sell(sellList.map((it) => ({
                            id: it.id,
                            count: it.count,
                            uid: it.uid || 0,
                            expire_time: it.expireTime ?? it.expire_time,
                        })));
                        break;
                    }
                    case 'setItemsLocked':
                        result = await require('../services/warehouse').setItemsLocked(args[0], args[1] === true);
                        break;
                    case 'getDogSkillGiftStatus': {
                        const dogGifts = require('../services/dog-skill-gifts');
                        const info = await dogGifts.getDogInfo();
                        result = { pendingCount: dogGifts.getPendingGiftCount(info) };
                        break;
                    }
                    case 'claimDogSkillGifts':
                        result = await require('../services/dog-skill-gifts').checkAndClaimDogSkillGifts(undefined, true);
                        break;
                    case 'getPetInfo':
                        result = await require('../services/pets').getPetInfo();
                        break;
                    case 'activateDog':
                        result = await require('../services/pets').activateDog(args[0]);
                        break;
                    case 'deployDog':
                        result = await require('../services/pets').deployDog(args[0]);
                        break;
                    case 'withdrawDog':
                        result = await require('../services/pets').withdrawDog();
                        break;
                    case 'useDogFood':
                        result = await require('../services/pets').useDogFood(args[0], args[1], args[2]);
                        break;
                    case 'getPetProtectLogs':
                        result = await require('../services/pets').getProtectLogs();
                        break;
                    case 'setAutomation': {
                        const payload = args && args[0] ? args[0] : {};
                        applyRuntimeConfig({ automation: { [payload.key]: payload.value } }, true);
                        result = getAutomation();
                        break;
                    }
                    case 'doFarmOp':
                        result = await runFarmOperation(args[0], args[1], args[2] === true); // opType, optional targetLandId
                        break;
                    case 'fertilizeOwnLand':
                        result = await fertilizeOwnLand(args[0], args[1]);
                        break;
                    case 'fertilizeAllOwnLands':
                        result = await require('../services/farm').fertilizeAllOwnLands(args[0], args[1]);
                        break;
                    case 'buyFertilizer': {
                        const fertilizerType = args[0] || 'organic';
                        const fertilizerCount = Number(args[1]) || 0;
                        result = await autoBuyFertilizer(true, fertilizerType, fertilizerCount, args[2] === true);
                        break;
                    }
                    case 'checkAndBuyFertilizer': {
                        const options = args[0] || {};
                        result = await checkAndBuyFertilizerBoth(options, args[1] === true);
                        break;
                    }
                    case 'getAnalytics': {
                        const { getPlantRankings } = require('../services/analytics');
                        result = getPlantRankings(args[0]); // sortBy
                        break;
                    }
                    case 'getDailyGiftOverview':
                        result = await getDailyGiftOverview(args[0] === true);
                        break;
                    case 'getRanchActivityDirectorySnapshot':
                        result = await require('../services/activity-center').getRanchActivityDirectorySnapshot();
                        break;
                    case 'getActivityDirectorySnapshot':
                        result = await require('../services/activity-center').getActivityDirectorySnapshot();
                        break;
                    case 'getActivityCenterSnapshot':
                        result = await require('../services/activity-center').getActivityCenterSnapshot();
                        break;
                    case 'getCurrentSeasonEvent':
                        result = await require('../services/activity-center').getCurrentSeasonEvent();
                        break;
                    case 'getCurrentStellarActivity':
                        result = await require('../services/activity-center').getCurrentStellarActivity();
                        break;
                    case 'getCurrentStarSandShop':
                        result = await require('../services/activity-center').getCurrentStarSandShop();
                        break;
                    case 'getCurrentSolarTerms':
                        result = await require('../services/activity-center').getCurrentSolarTerms();
                        break;
                    case 'getCurrentQixiActivity':
                        result = await require('../services/activity-center').getCurrentQixiActivity();
                        break;
                    case 'getCurrentCharityRedFlowerActivity':
                        result = await require('../services/activity-center').getCurrentCharityRedFlowerActivity();
                        break;
                    case 'getPetDiary':
                        result = await require('../services/activity-center').getPetDiary();
                        break;
                    case 'operatePetDiary':
                        result = await require('../services/activity-center').operatePetDiary(args[0], args[1]);
                        break;
                    case 'getPetDiaryRecords':
                        result = await require('../services/activity-center').getPetDiaryRecords(args[0]);
                        break;
                    case 'getPetDiaryFriend':
                        result = await require('../services/activity-center').getPetDiaryFriend(args[0]);
                        break;
                    case 'claimCharityRedFlowerSeeds':
                        result = await require('../services/activity-center').claimCharityRedFlowerSeeds();
                        break;
                    case 'donateCharityRedFlowerLove':
                        result = await require('../services/activity-center').donateCharityRedFlowerLove();
                        break;
                    case 'claimCharityRedFlowerDailyGift':
                        result = await require('../services/activity-center').claimCharityRedFlowerDailyGift();
                        break;
                    case 'claimCharityRedFlowerProgressReward':
                        result = await require('../services/activity-center').claimCharityRedFlowerProgressReward(args[0]);
                        break;
                    case 'getCurrentWeatherActivity':
                        result = await require('../services/activity-center').getCurrentWeatherActivity();
                        break;
                    case 'buyWeatherBottle':
                        result = await require('../services/activity-center').buyWeatherBottle(args[0]);
                        break;
                    case 'collectWeatherBottle':
                        result = await require('../services/activity-center').collectWeatherBottle(args[0]);
                        break;
                    case 'lightWeatherResearch':
                        result = await require('../services/activity-center').lightWeatherResearch(args[0]);
                        break;
                    case 'summonWeatherRain':
                        result = await require('../services/activity-center').summonWeatherRain();
                        break;
                    case 'claimBattlePassRewards':
                        result = await require('../services/activity-center').claimBattlePassRewards();
                        break;
                    case 'exchangeStarSandGoods':
                        result = await require('../services/activity-center').exchangeStarSandGoods(args[0], args[1]);
                        break;
                    case 'lightConstellation':
                        result = await require('../services/activity-center').lightConstellation();
                        break;
                    case 'claimSolarTerm':
                        result = await require('../services/activity-center').claimSolarTerm(String(args[0] || ''));
                        break;
                    case 'getCurrentQingMeiActivity':
                        result = await require('../services/activity-center').getCurrentQingMeiActivity();
                        break;
                    case 'claimQingMeiDailySeed':
                        result = await require('../services/activity-center').claimQingMeiDailySeed();
                        break;
                    case 'startQingMeiBrew':
                        result = await require('../services/activity-center').startQingMeiBrew(args[0]);
                        break;
                    case 'continueQingMeiBrew':
                        result = await require('../services/activity-center').continueQingMeiBrew();
                        break;
                    case 'settleQingMeiBrew':
                        result = await require('../services/activity-center').settleQingMeiBrew();
                        break;
                    case 'claimQixiBridgeRewards':
                        result = await require('../services/activity-center').claimQixiBridgeRewards();
                        break;
                    case 'getCurrentYishuHuanfuActivity':
                        result = await require('../services/activity-center').getCurrentYishuHuanfuActivity();
                        break;
                    case 'getWinterWishActivity':
                        result = await require('../services/activity-center').getWinterWishActivity();
                        break;
                    case 'drawWinterWish':
                        result = await require('../services/activity-center').drawWinterWish(args[0]);
                        break;
                    case 'exchangeWinterWishGoods':
                        result = await require('../services/activity-center').exchangeWinterWishGoods(args[0], args[1]);
                        break;
                    case 'queryYishuHuanfuCatalog':
                        result = await require('../services/activity-center').queryYishuHuanfuCatalog();
                        break;
                    case 'queryYishuHuanfuRecords':
                        result = await require('../services/activity-center').queryYishuHuanfuRecords();
                        break;
                    case 'claimYishuHuanfuCommission':
                        result = await require('../services/activity-center').claimYishuHuanfuCommission();
                        break;
                    case 'claimYishuHuanfuSeeds':
                        result = await require('../services/activity-center').claimYishuHuanfuSeeds();
                        break;
                    case 'sellYishuHuanfuSweetPotato':
                        result = await require('../services/activity-center').sellYishuHuanfuSweetPotato(args[0], args[1]);
                        break;
                    case 'queryYishuHuanfuShop':
                        result = await require('../services/activity-center').queryYishuHuanfuShop(args[0]);
                        break;
                    case 'scanYishuHuanfuFriendShops':
                        result = await require('../services/activity-center').scanYishuHuanfuFriendShops(args[0]);
                        break;
                    case 'exchangeYishuHuanfuGoods':
                        result = await require('../services/activity-center').exchangeYishuHuanfuGoods(args[0], args[1]);
                        break;
                    case 'refreshYishuHuanfuQuote':
                        result = await require('../services/activity-center').refreshYishuHuanfuQuote();
                        break;
                    case 'shareYishuHuanfuShop':
                        result = await require('../services/activity-center').shareYishuHuanfuShop();
                        break;
                    case 'importYishuHuanfuShareKey':
                        result = await require('../services/activity-center').importYishuHuanfuShareKey(args[0], args[1]);
                        break;
                    case 'forgetYishuHuanfuShareKey':
                        result = await require('../services/activity-center').forgetYishuHuanfuShareKey(args[0]);
                        break;
                    // 川蜀纪行 · 宠物旅行（活动 2026122501）。服务端签名首参为 accountId 占位，worker 侧传 undefined。
                    case 'getTravelActivity':
                        result = await require('../services/activity-center').getTravelActivity();
                        break;
                    case 'getTravelTrip':
                        result = await require('../services/activity-center').getTravelTrip();
                        break;
                    case 'getTravelMemory':
                        result = await require('../services/activity-center').getTravelMemory();
                        break;
                    case 'getTravelInvites':
                        result = await require('../services/activity-center').getTravelInvites();
                        break;
                    case 'getTravelMap':
                        result = await require('../services/activity-center').getTravelMap();
                        break;
                    case 'getTravelDiaries':
                        result = await require('../services/activity-center').getTravelDiaries();
                        break;
                    case 'getTravelPass':
                        result = await require('../services/activity-center').getTravelPass();
                        break;
                    case 'claimTravelPass':
                        result = await require('../services/activity-center').claimTravelPass();
                        break;
                    case 'placeTravelItem':
                        result = await require('../services/activity-center').placeTravelItem(undefined, args[0]);
                        break;
                    case 'sendTravelInvite':
                        result = await require('../services/activity-center').sendTravelInvite(undefined, args[0]);
                        break;
                    case 'acceptTravelInvite':
                        result = await require('../services/activity-center').acceptTravelInvite(undefined, args[0]);
                        break;
                    case 'claimTravelInitialItem':
                        result = await require('../services/activity-center').claimTravelInitialItem();
                        break;
                    case 'claimTravelLetter':
                        result = await require('../services/activity-center').claimTravelLetter();
                        break;
                    case 'claimTravelSettle':
                        result = await require('../services/activity-center').claimTravelSettle();
                        break;
                    case 'buyTravelFood':
                        result = await require('../services/activity-center').buyTravelFood(undefined, args[0], args[1]);
                        break;
                    case 'withdrawTravelDog':
                        result = await require('../services/activity-center').withdrawTravelDog();
                        break;
                    case 'deployTravelDog':
                        // 服务层签名是 (accountId, dogId)，accountId 由 worker 持有，
                        // 这里必须显式占位，否则 dogId 会被塞进 accountId 槽变成 undefined。
                        result = await require('../services/activity-center').deployTravelDog(undefined, args[0]);
                        break;
                    case 'unlockTravelCard':
                        result = await require('../services/activity-center').unlockTravelCard(undefined, args[0]);
                        break;
                    case 'getTravelCardHolders':
                        result = await require('../services/activity-center').getTravelCardHolders(args[0]);
                        break;
                    case 'getTravelCardInbox':
                        result = await require('../services/activity-center').getTravelCardInbox();
                        break;
                    // 明信片社交：赠卡 / 求卡 / 收取赠卡 / 同意 / 谢绝 / 标已读（CardBookService）
                    case 'giftTravelCard':
                        result = await require('../services/activity-center').giftTravelCard(undefined, args[0], args[1]);
                        break;
                    case 'requestTravelCard':
                        result = await require('../services/activity-center').requestTravelCard(undefined, args[0], args[1]);
                        break;
                    case 'claimTravelCardGift':
                        result = await require('../services/activity-center').claimTravelCardGift(undefined, args[0]);
                        break;
                    case 'agreeTravelCardRequest':
                        result = await require('../services/activity-center').agreeTravelCardRequest(undefined, args[0]);
                        break;
                    case 'declineTravelCardRequest':
                        result = await require('../services/activity-center').declineTravelCardRequest(undefined, args[0]);
                        break;
                    case 'markTravelCardsRead':
                        result = await require('../services/activity-center').markTravelCardsRead(undefined, args[0]);
                        break;
                    case 'claimBookProgressReward':
                        result = await require('../services/activity-center').claimBookProgressReward(undefined, args[0]);
                        break;
                    case 'redeemGiftCode':
                        result = await require('../services/giftcode').redeemGiftCode(args[0]);
                        break;
                    case 'giftQixiSachet':
                        result = await require('../services/activity-center').giftQixiSachet(args[0], args[1]);
                        break;
                    case 'exchangeWeatherCollectorBottle':
                        result = await require('../services/activity-center').exchangeWeatherCollectorBottle();
                        break;
                    case 'getWeatherFriends':
                        result = await require('../services/activity-center').getWeatherFriends();
                        break;
                    case 'scanWeatherFriends':
                        result = await require('../services/activity-center').scanWeatherFriends(args[0]);
                        break;
                    case 'useWeatherCollectorBottle':
                        result = await require('../services/activity-center').useWeatherCollectorBottle(args[0]);
                        break;
                    case 'useWeatherSummonBottle':
                        result = await require('../services/activity-center').useWeatherSummonBottle();
                        break;
                    case 'useWeatherFrogBottle':
                        result = await require('../services/activity-center').useWeatherFrogBottle(args[0]);
                        break;
                    case 'useWeatherCloudBottle':
                        result = await require('../services/activity-center').useWeatherCloudBottle(args[0], args[1]);
                        break;
                    case 'advanceWeatherResearch':
                        result = await require('../services/activity-center').advanceWeatherResearch(args[0]);
                        break;
                    case 'getAutumnActivity':
                        result = await require('../services/autumn-activities').getAutumnActivity(args[0]);
                        break;
                    case 'getMugeActivity':
                        result = await require('../services/muge-activity').getMugeActivity();
                        break;
                    case 'operateMugeActivity':
                        result = await require('../services/muge-activity').operateMugeActivity(args[0], args[1]);
                        break;
                    case 'getMilkTeaActivity':
                        result = await require('../services/milk-tea').getMilkTeaActivity(args[0], args[1]);
                        break;
                    case 'operateMilkTeaActivity':
                        result = await require('../services/milk-tea').operateMilkTeaActivity(args[0], args[1]);
                        break;
                    case 'getShareRewardActivity':
                        result = await require('../services/share-reward-activity').getShareRewardActivity(args[0]);
                        break;
                    case 'operateShareRewardActivity':
                        result = await require('../services/share-reward-activity').operateShareRewardActivity(args[0], args[1], args[2]);
                        break;
                    case 'operateAutumnActivity':
                        result = await require('../services/autumn-activities').operateAutumnActivity(args[0], args[1], args[2]);
                        break;
                    case 'getPropsShop':
                        result = await require('../services/commerce').getPropsShop();
                        break;
                    case 'purchaseProps':
                        result = await require('../services/commerce').purchaseProps(args[0], args[1], args[2]);
                        break;
                    case 'getMallCatalog':
                        result = await require('../services/commerce').getMallCatalog(args[0], args[1]);
                        break;
                    case 'purchaseMallProduct':
                        result = await require('../services/commerce').purchaseMallProduct(args[0], args[1], args[2], args[3]);
                        break;
                    case 'getRareShop':
                        result = await require('../services/commerce').getRareShop();
                        break;
                    case 'refreshRareShop':
                        await require('../services/commerce').refreshRareShop();
                        result = { ok: true };
                        break;
                    case 'purchaseRareShop':
                        result = await require('../services/commerce').purchaseRareShop(args[0], args[1], args[2]);
                        break;
                    case 'getCloseFriendOverview':
                        result = await require('../services/close-friend').getCloseFriendOverview({ force: args[0] === true });
                        break;
                    case 'applyCloseFriend':
                        result = await require('../services/close-friend').applyCloseFriend(args[0], args[1]);
                        break;
                    case 'acceptCloseFriend':
                        result = await require('../services/close-friend').acceptCloseFriend(args[0]);
                        break;
                    case 'rejectCloseFriend':
                        result = await require('../services/close-friend').rejectCloseFriend(args[0]);
                        break;
                    case 'dissolveCloseFriend':
                        result = await require('../services/close-friend').dissolveCloseFriend(args[0]);
                        break;
                    case 'setCloseFriendRemark':
                        result = await require('../services/close-friend').setCloseFriendRemark(args[0], args[1]);
                        break;
                    case 'claimCloseFriendReward':
                        result = await require('../services/close-friend').claimCloseFriendReward(args[0], args[1]);
                        break;
                    case 'markCloseFriendInteractionsViewed':
                        result = await require('../services/close-friend').markInteractionsViewed(args[0]);
                        break;
                    case 'markCloseFriendApplicationsViewed':
                        result = await require('../services/close-friend').markApplicationsViewed(args[0]);
                        break;
                    case 'getMysteryShop':
                        result = await require('../services/commerce').getMysteryShop();
                        break;
                    case 'purchaseMysteryOffer':
                        result = await require('../services/commerce').purchaseMysteryOffer(args[0]);
                        break;
                    case 'getSchedulers':
                        result = getSchedulerRegistrySnapshot();
                        break;
                    case 'getDecorState':
                        result = await require('../services/skin-shop').getDecorState();
                        break;
                    case 'getPetShop':
                        result = await require('../services/skin-shop').getPetShop();
                        break;
                    case 'getPetDecor':
                        result = await require('../services/skin-shop').getPetDecor();
                        break;
                    case 'equipSkin': {
                        const skinId = Number(args && args[0]) || 0;
                        const slotType = Number(args && args[1]) || 0;
                        result = await require('../services/skin-shop').equipSkin(skinId, slotType);
                        break;
                    }
                    case 'buyShopGoods': {
                        const shopId = Number(args && args[0]) || 0;
                        const goodsId = Number(args && args[1]) || 0;
                        const price = Number(args && args[2]) || 0;
                        const buyNum = Number(args && args[3]) || 0;
                        result = await require('../services/skin-shop').buyShopGoods(shopId, goodsId, price, buyNum);
                        break;
                    }
                    case 'rawProto': {
                        // 调试抓包：在持有连接的 worker 线程裸发任意协议，返回原始回包 hex。
                        // 仅用于本地验证字段语义，用完即从面板调用侧撤掉。
                        const { sendMsgAsync } = require('../utils/network');
                        const service = String((args && args[0]) || '');
                        const methodName = String((args && args[1]) || '');
                        const hex = String((args && args[2]) || '').replace(/[^0-9a-fA-F]/g, '');
                        const timeoutMs = Math.min(Math.max(Number(args && args[3]) || 20000, 1000), 60000);
                        if (!service || !methodName)
                            throw new Error('rawProto: 缺少 service/method');
                        const body = Buffer.from(hex, 'hex');
                        let reply = Buffer.alloc(0);
                        let serverErrorCode = 0;
                        let serverErrorMessage = '';
                        try {
                            const sent = await sendMsgAsync(service, methodName, body, timeoutMs);
                            reply = Buffer.from((sent && sent.body) || []);
                            serverErrorCode = Number((sent && sent.meta && sent.meta.error_code) || 0);
                        }
                        catch (e) {
                            if (e && e.name === 'GatewayError') {
                                serverErrorCode = Number(e.code) || 0;
                                serverErrorMessage = String(e.errorMessage || '');
                            }
                            else {
                                throw e;
                            }
                        }
                        result = {
                            service, method: methodName, sentLen: body.length, sentHex: body.toString('hex'),
                            replyLen: reply.length, replyHex: reply.toString('hex'), replyB64: reply.toString('base64'),
                            serverErrorCode, serverErrorMessage,
                        };
                        break;
                    }
                    default:
                        error = 'Unknown method';
                }
            };
            if (READ_ONLY_PANEL_METHODS.has(method)) {
                // 只读接口不进自动化互斥队列，立即执行；网络层前台班次自带保留槽位，
                // 与后台自动化并发是安全的（详见 READ_ONLY_PANEL_METHODS 注释）。
                await dispatchPanelMethod();
            }
            else {
                await runExclusiveAutomationTask(`api:${method}`, dispatchPanelMethod);
            }
        }
    }
    catch (e) {
        error = {
            message: String(e?.message || e || 'Worker API error'),
            code: e?.code,
            errorMessage: e?.errorMessage ?? e?.error_message,
            name: String(e?.name || 'Error'),
        };
    }
    sendToMaster({ type: 'api_response', id, result, error });
}
async function getDailyGiftOverview(propagateErrors = false) {
    const auto = getAutomation() || {};
    const task = getTaskDailyStateLikeApp
        ? await getTaskDailyStateLikeApp(propagateErrors)
        : (getTaskClaimDailyState ? getTaskClaimDailyState() : { doneToday: false, lastClaimAt: 0 });
    const growthTask = getGrowthTaskStateLikeApp
        ? await getGrowthTaskStateLikeApp(propagateErrors)
        : { doneToday: false, completedCount: 0, totalCount: 0, tasks: [] };
    const email = getEmailDailyState ? getEmailDailyState() : { doneToday: false, lastCheckAt: 0 };
    const free = getFreeGiftDailyState ? getFreeGiftDailyState() : { doneToday: false, lastClaimAt: 0 };
    const share = getShareDailyState ? getShareDailyState() : { doneToday: false, lastClaimAt: 0 };
    const vip = getVipDailyState ? getVipDailyState() : { doneToday: false, lastClaimAt: 0 };
    const month = getMonthCardDailyState ? getMonthCardDailyState() : { doneToday: false, lastClaimAt: 0 };
    return {
        date: getSystemDateKey(),
        timeZone: CONFIG.timeZone,
        growth: {
            key: 'growth_task',
            label: '成长任务',
            doneToday: !!growthTask.doneToday,
            completedCount: Number(growthTask.completedCount || 0),
            totalCount: Number(growthTask.totalCount || 0),
            currentTask: growthTask.currentTask || null,
            tasks: Array.isArray(growthTask.tasks) ? growthTask.tasks : [],
        },
        ranch: require('../services/ranch/daily').getOverview(!!auto.ranch_task, !!auto.ranch_share, !!auto.ranch_daily_benefit),
        gifts: [
            {
                key: 'task_claim',
                label: '每日任务',
                enabled: !!auto.task,
                doneToday: !!task.doneToday,
                lastAt: Number(task.lastClaimAt || 0),
                completedCount: Number(task.completedCount || 0),
                totalCount: Number(task.totalCount || 3),
            },
            // 以下功能默认启用，enabled 固定为 true
            {
                key: 'email_rewards',
                label: '邮箱奖励',
                enabled: true,
                doneToday: email.doneToday,
                lastAt: email.lastCheckAt,
                nextAt: email.nextCheckAt,
                scheduledHour: email.scheduledHour,
                result: email.result,
                lastError: email.lastError,
            },
            { key: 'mall_free_gifts', label: '商城免费礼包', enabled: true, doneToday: !!free.doneToday, lastAt: Number(free.lastClaimAt || 0) },
            {
                key: 'daily_share',
                label: '分享礼包',
                enabled: true,
                mode: 'auto_claim',
                doneToday: !!share.doneToday,
                checkedToday: !!share.checkedToday,
                checkStatus: String(share.checkStatus || 'unchecked'),
                canShare: typeof share.canShare === 'boolean' ? share.canShare : null,
                lastAt: Number(share.lastClaimAt || share.lastCheckAt || 0),
            },
            {
                key: 'vip_daily_gift',
                label: '会员礼包',
                enabled: true,
                doneToday: !!vip.doneToday,
                lastAt: Math.max(Number(vip.lastClaimAt || 0), Number(vip.lastCheckAt || 0)),
                isVip: typeof vip.isVip === 'boolean' ? vip.isVip : null,
                hasGift: typeof vip.hasGift === 'boolean' ? vip.hasGift : null,
                canClaim: typeof vip.canClaim === 'boolean' ? vip.canClaim : null,
                result: vip.result || '',
                lastError: vip.lastError || '',
            },
            {
                key: 'month_card_gift',
                label: '月卡礼包',
                enabled: true,
                doneToday: !!month.doneToday,
                lastAt: Number(month.lastClaimAt || month.lastCheckAt || 0),
                hasCard: Object.hasOwn(month, 'hasCard') ? !!month.hasCard : undefined,
                hasClaimable: Object.hasOwn(month, 'hasClaimable') ? !!month.hasClaimable : undefined,
                result: month.result || '',
            },
        ],
    };
}
function syncStatus(force = false) {
    if (!process.send && !parentPort)
        return;
    const userState = getUserState();
    const ws = getWs();
    const connected = !!(loginReady && ws && ws.readyState === 1);
    let expProgress = null;
    const level = (userState.level ?? statusData.level ?? 0);
    const exp = (userState.exp ?? statusData.exp ?? 0);
    if (level > 0 && exp >= 0) {
        expProgress = getLevelExpProgress(level, exp);
    }
    const limits = require('../services/friend').getOperationLimits();
    const fullStats = require('../services/stats').getStats(statusData, userState, connected, limits);
    const nowMs = Date.now();
    const farmRemainSec = Math.max(0, Math.ceil((Number(nextFarmRunAt || 0) - nowMs) / 1000));
    const friendRemainSec = Math.max(0, Math.ceil((Number(nextFriendRunAt || 0) - nowMs) / 1000));
    const visitStrategy = require('../services/friend/visit-strategy');
    const friendQuiet = !!visitStrategy.inFriendQuietHours();
    const farmQuiet = !!visitStrategy.inFarmQuietHours();
    fullStats.nextChecks = {
        farmRemainSec,
        helpRemainSec: friendRemainSec,
        stealRemainSec: friendRemainSec,
        friendRemainSec,
        farmQuiet,
        friendQuiet,
        helpQuiet: friendQuiet,
        stealQuiet: friendQuiet,
    };
    fullStats.automation = getAutomation();
    fullStats.preferredSeed = getPreferredSeed();
    fullStats.levelProgress = expProgress;
    fullStats.levelForecast = require('../services/level-forecast').getLevelForecast(userState, expProgress, fullStats, fullStats.automation, farmQuiet);
    fullStats.configRevision = appliedConfigRevision;
    const hash = JSON.stringify(fullStats);
    const now = Date.now();
    if (force || hash !== lastStatusHash || now - lastStatusSentAt > 8000) {
        lastStatusHash = hash;
        lastStatusSentAt = now;
        sendToMaster({ type: 'status_sync', data: fullStats });
    }
}
//# sourceMappingURL=worker.js.map