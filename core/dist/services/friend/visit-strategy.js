"use strict";
/**
 * 拜访好友策略 - 访问逻辑、好友分析、错误处理、安静时段
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleFriendAccessError = handleFriendAccessError;
exports.parseTimeToMinutes = parseTimeToMinutes;
exports.inFriendQuietHours = inFriendQuietHours;
exports.inFarmQuietHours = inFarmQuietHours;
exports.analyzeFriendLands = analyzeFriendLands;
exports.buildFriendPetView = buildFriendPetView;
exports.cacheFriendsListFromReply = cacheFriendsListFromReply;
exports.getFriendsList = getFriendsList;
exports.getFriendsListCacheOnly = getFriendsListCacheOnly;
exports.isFriendsListPartial = isFriendsListPartial;
exports.getFreshConfirmedFriends = getFreshConfirmedFriends;
exports.getFriendLandsDetail = getFriendLandsDetail;
exports.runBatchWithFallback = runBatchWithFallback;
exports.doFriendOperation = doFriendOperation;
exports.visitFriend = visitFriend;
exports.clearFriendsListCache = clearFriendsListCache;
exports.removeFriendFromFriendsListCache = removeFriendFromFriendsListCache;
exports.deleteFriend = deleteFriend;
const { PlantPhase } = require('../../config/config');
const { getPlantName, getPlantById } = require('../../config/gameConfig');
const { isAutomationOn, getFriendQuietHours, getFriendBlacklist, getPlantBlacklist, getFriendsListCacheTtlSec, getBagSeedPriority, } = require('../../models/store');
const { getUserState, networkEvents } = require('../../utils/network');
const { isGatewayYieldError } = require('../../utils/low-priority-gate');
const { toNum, getServerTimeSec, getSystemClockMinutes, log, logWarn, sleep, randomDelay } = require('../../utils/utils');
const { getCurrentPhase, buildLandMap, buildLandDetail, getPlantStatusFlags, isOccupiedSlaveLand, } = require('../farm');
const { getCareerInfoOrNull } = require('../career');
const { recordOperation } = require('../stats');
const { sellAllFruits } = require('../warehouse');
const { getAllFriends, delFriend, enterFriendFarm, leaveFriendFarm, helpFarming, stealHarvest, checkCanHelp, helpHarvest, helpPlant, putInsects, putWeeds, putInsectsDetailed, putWeedsDetailed, } = require('./api');
const { extractReplyFriends, parseRpcErrorCode, isInvalidFriendAccessError, getInvalidKnownFriendGidSet, getEffectiveKnownQqFriendGids, hasDueFriendSummary, postToMaster, removeKnownFriendGid, } = require('./gid-manager');
const { PROTECT_DOG_ID, getFriendDogState, getFriendDogId } = require('./pet-cache');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
// 延迟引用 scheduler 模块，避免循环依赖
let _scheduler = null;
function schedulerRef() {
    if (!_scheduler)
        _scheduler = require('./scheduler');
    return _scheduler;
}
// 放虫/放草是逐块发送的写请求，短时间连发几十条会被服务端判定为异常操作并静默断开。
// 每轮每位好友只做少量捣乱，并加长冷却，保持正常玩家节奏。
const MAX_BAD_OPERATIONS_PER_VISIT = 3;
const BAD_OPERATION_FRIEND_COOLDOWN_MS = 10 * 60_000;
const badOperationLastAt = new Map();
networkEvents.on('disconnected', () => badOperationLastAt.clear());
// ============ 内部状态 ============
let friendsListCache = null;
let friendsListCacheTime = 0;
let friendsListPartial = false;
let friendsListGeneration = 0;
const friendLastSeenAt = new Map();
networkEvents.on('disconnected', clearFriendsListCache);
function isProtectDog(dogInfo) {
    return toNum(dogInfo && (dogInfo.dog_id ?? dogInfo.dogId)) === PROTECT_DOG_ID;
}
function canBypassHelpExpLimitForProtectDog(enterReply) {
    return !!isAutomationOn('friend_help_protect_dog_ignore_exp_limit')
        && isProtectDog(enterReply && (enterReply.brief_dog_info ?? enterReply.briefDogInfo));
}
const recentHelp = new Map();
const HELP_IN_FLIGHT_TTL_MS = 15000;
const HELP_RESULT_TTL_MS = 30000;
const HELP_CACHE_MAX = 2048;
function getHelpKey(hostGid, landId) {
    return `${hostGid}:${landId}`;
}
function pruneRecentHelp(now = Date.now()) {
    for (const [key, entry] of recentHelp) {
        if (entry.expiresAt <= now)
            recentHelp.delete(key);
    }
    while (recentHelp.size > HELP_CACHE_MAX) {
        const oldestKey = recentHelp.keys().next().value;
        if (!oldestKey)
            break;
        recentHelp.delete(oldestKey);
    }
}
function getHelpSnapshotKey(lands) {
    return (Array.isArray(lands) ? lands : []).map((land) => {
        const plant = land && land.plant;
        const phase = plant && Array.isArray(plant.phases) ? getCurrentPhase(plant.phases, false, '', toNum(plant && plant.id)) : null;
        const weeds = (plant && Array.isArray(plant.weed_owners) ? plant.weed_owners : []).map(toNum).join(',');
        const insects = (plant && Array.isArray(plant.insect_owners) ? plant.insect_owners : []).map(toNum).join(',');
        return [
            toNum(land && land.id),
            toNum(plant && plant.id),
            toNum(phase && phase.phase),
            toNum(plant && plant.dry_num),
            weeds,
            insects,
        ].join(':');
    }).join('|');
}
function filterRecentHelp(hostGid, landIds, snapshotKey) {
    const now = Date.now();
    pruneRecentHelp(now);
    return [...new Set(landIds.map((id) => toNum(id)).filter((id) => id > 0))].filter((landId) => {
        const key = getHelpKey(hostGid, landId);
        const entry = recentHelp.get(key);
        if (!entry || entry.expiresAt <= now)
            return true;
        if (entry.snapshotKey !== snapshotKey) {
            recentHelp.delete(key);
            return true;
        }
        return false;
    });
}
function markRecentHelp(hostGid, landIds, state, ttlMs, snapshotKey) {
    const expiresAt = Date.now() + ttlMs;
    for (const landId of landIds)
        recentHelp.set(getHelpKey(hostGid, landId), { state, snapshotKey, expiresAt });
    pruneRecentHelp();
}
function releaseRecentHelp(hostGid, landIds) {
    for (const landId of landIds)
        recentHelp.delete(getHelpKey(hostGid, landId));
}
function getFriendsListCacheTtlMs() {
    const sec = Number(getFriendsListCacheTtlSec ? getFriendsListCacheTtlSec() : 0);
    if (!Number.isFinite(sec) || sec <= 0)
        return 60 * 1000;
    return Math.max(10 * 1000, sec * 1000);
}
// ============ 错误处理 ============
function addFriendToBlacklist(friendGid, friendName, reason = '') {
    const gid = toNum(friendGid);
    if (!gid)
        return false;
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const currentList = getFriendBlacklist(accountId);
    const current = Array.isArray(currentList) ? currentList : [];
    if (current.includes(gid))
        return false;
    const sent = postToMaster({
        type: 'friend_blacklist_add',
        gid,
        friendName: friendName || `GID:${gid}`,
        reason: String(reason || ''),
    });
    if (!sent)
        return false;
    logWarn('好友', `检测到封禁好友，已自动加入黑名单: ${friendName || `GID:${gid}`}`, {
        module: 'friend',
        event: '加黑名单',
        result: 'auto_blocked',
        friendName: friendName || `GID:${gid}`,
        friendGid: gid,
        reason: String(reason || ''),
    });
    return true;
}
function handleFriendAccessError(friendGid, friendName, error, entered = false) {
    const gid = toNum(friendGid);
    const displayName = String(friendName || '').trim() || `GID:${gid}`;
    const reason = String((error && error.message) || error || '');
    if (!entered && parseRpcErrorCode(error) === 1002003) {
        addFriendToBlacklist(gid, displayName, reason);
        return { handled: true, kind: 'blacklist' };
    }
    if (isInvalidFriendAccessError(error, entered)) {
        removeKnownFriendGid(gid, displayName, reason);
        removeFriendFromFriendsListCache(gid);
        return { handled: true, kind: 'invalid_removed' };
    }
    return { handled: false, kind: 'error' };
}
// ============ 安静时段 ============
function parseTimeToMinutes(timeStr) {
    const m = String(timeStr || '').match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m)
        return null;
    const h = Number.parseInt(m[1], 10);
    const min = Number.parseInt(m[2], 10);
    if (Number.isNaN(h) || Number.isNaN(min) || h < 0 || h > 23 || min < 0 || min > 59)
        return null;
    return h * 60 + min;
}
function inFriendQuietHours(now) {
    const cfg = getFriendQuietHours();
    if (!cfg || !cfg.enabled)
        return false;
    const start = parseTimeToMinutes(cfg.start);
    const end = parseTimeToMinutes(cfg.end);
    if (start === null || end === null)
        return false;
    const cur = now instanceof Date
        ? getSystemClockMinutes(now.getTime())
        : getSystemClockMinutes();
    if (start === end)
        return true; // 起止相同视为全天静默
    if (start < end)
        return cur >= start && cur < end;
    return cur >= start || cur < end; // 跨天时段
}
function inFarmQuietHours(now) {
    if (!inFriendQuietHours(now))
        return false;
    const cfg = getFriendQuietHours();
    return cfg.continueFarm === false;
}
function analyzeFriendLands(lands, myGid, friendName = '', options = {}) {
    const { plantBlacklist = null } = options;
    const result = {
        stealable: [], // 可偷
        stealableInfo: [], // 可偷植物信息 { landId, plantId, name }
        needWater: [], // 需要浇水
        needWeed: [], // 需要除草
        needBug: [], // 需要除虫
        canPutWeed: [], // 可以放草
        canPutBug: [], // 可以放虫
    };
    const landsMap = buildLandMap(lands);
    for (const land of lands) {
        const id = toNum(land.id);
        if (isOccupiedSlaveLand(land, landsMap)) {
            continue;
        }
        const plant = land.plant;
        if (!plant || !plant.phases || plant.phases.length === 0) {
            continue;
        }
        const currentPhase = getCurrentPhase(plant.phases, false, `[${friendName}]土地#${id}`, toNum(plant.id));
        if (!currentPhase) {
            continue;
        }
        const phaseVal = currentPhase.phase;
        if (phaseVal === PlantPhase.MATURE) {
            if (plant.stealable) {
                const plantId = toNum(plant.id);
                const plantName = getPlantName(plantId) || plant.name || '未知';
                // 获取种子ID用于黑名单检查（前端黑名单使用seedId）
                const plantCfg = getPlantById(plantId);
                const seedId = plantCfg ? toNum(plantCfg.seed_id) : 0;
                // 蔬菜黑名单过滤 - 使用seedId检查
                if (plantBlacklist && seedId > 0 && plantBlacklist.includes(seedId)) {
                    // log('好友', `${friendName} 土地#${id}: ${plantName}(${plantId},种子${seedId}) 被蔬菜黑名单过滤跳过`,
                    //     {
                    //     module: 'friend', event: '蔬菜黑名单跳过', friendName, landId: id, plantId, seedId, plantName
                    // });
                    continue;
                }
                result.stealable.push(id);
                result.stealableInfo.push({ landId: id, plantId, name: plantName });
            }
            continue;
        }
        if (phaseVal === PlantPhase.DEAD)
            continue;
        // 帮助操作
        const statusFlags = getPlantStatusFlags(plant, currentPhase);
        if (statusFlags.needWater)
            result.needWater.push(id);
        if (statusFlags.needWeed)
            result.needWeed.push(id);
        if (statusFlags.needBug)
            result.needBug.push(id);
        // 捣乱操作: 检查是否可以放草/放虫
        // 条件: 植物未成熟 + 没有草/虫且我没放过 + 每块地最多2个草/虫
        if (phaseVal !== PlantPhase.MATURE) {
            const weedOwners = plant.weed_owners || [];
            const insectOwners = plant.insect_owners || [];
            const iAlreadyPutWeed = weedOwners.some((gid) => toNum(gid) === myGid);
            const iAlreadyPutBug = insectOwners.some((gid) => toNum(gid) === myGid);
            // 每块地最多2个草/虫，且我没放过
            if (weedOwners.length < 2 && !iAlreadyPutWeed) {
                result.canPutWeed.push(id);
            }
            if (insectOwners.length < 2 && !iAlreadyPutBug) {
                result.canPutBug.push(id);
            }
        }
    }
    return result;
}
/**
 * 好友上场宠物的展示信息，数据全部来自按天缓存（进好友农场时顺手写入 + 每日同步补齐），
 * 为了展示不会额外发任何 RPC；当天还没确认过的好友是 unknown，交由每日同步补齐。
 */
function buildFriendPetView(friendGid) {
    if (getFriendDogState(friendGid) === 'unknown')
        return { petState: 'unknown', pet: null };
    const dogId = getFriendDogId(friendGid);
    // 当天确认过但没有上场狗，同样是有效结论
    if (dogId <= 0)
        return { petState: 'none', pet: null };
    const metadata = getItemById(dogId);
    return {
        petState: dogId === PROTECT_DOG_ID ? 'protect' : 'other',
        pet: {
            id: String(dogId),
            name: String(metadata?.name || `宠物 ${dogId}`),
            image: getItemImageById(dogId) || '',
        },
    };
}
// 延迟引用密友服务，避免和好友列表工具循环依赖
let _closeFriendService = null;
function closeFriendRef() {
    if (!_closeFriendService)
        _closeFriendService = require('../close-friend');
    return _closeFriendService;
}
// 宠物结论随时会被 Enter 回包刷新，所以不写进好友列表缓存，只在返回前附加
function withFriendPetView(list) {
    return (Array.isArray(list) ? list : []).map((friend) => ({ ...friend, ...buildFriendPetView(friend.gid) }));
}
/** 好友列表附带密友等级与帮收/帮种权限（来自最近一次 GetCloseFriends，不额外发请求）。 */
function withCloseFriendView(list) {
    const map = closeFriendRef().getCachedCloseFriendMap();
    return (Array.isArray(list) ? list : []).map((friend) => {
        const info = map.get(toNum(friend && friend.gid));
        if (!info) {
            return {
                ...friend,
                closeFriend: null,
                closeFriendLevel: 0,
                closeFriendType: 0,
                closeFriendTypeName: '',
                closeFriendRemark: '',
                closeFriendPrivilegeSetting: null,
                closeFriendCanHelpHarvest: false,
                closeFriendCanHelpPlant: false,
            };
        }
        return {
            ...friend,
            closeFriend: {
                relationType: toNum(info.relationType),
                relationTypeName: String(info.relationTypeName || ''),
                relationLevel: toNum(info.relationLevel),
                remark: String(info.remark || ''),
                privilegeSetting: info.privilegeSetting || null,
            },
            closeFriendLevel: toNum(info.relationLevel),
            closeFriendType: toNum(info.relationType),
            closeFriendTypeName: String(info.relationTypeName || ''),
            closeFriendRemark: String(info.remark || ''),
            closeFriendPrivilegeSetting: info.privilegeSetting || null,
            closeFriendCanHelpHarvest: !!info.canHelpHarvest,
            closeFriendCanHelpPlant: !!info.canHelpPlant,
        };
    });
}
/**
 * 获取好友列表 (供面板)
 */
function cacheFriendsListFromReply(reply) {
    const selfGid = getUserState().gid;
    const invalid = getInvalidKnownFriendGidSet();
    const result = extractReplyFriends(reply)
        .filter((f) => {
        const gid = toNum(f.gid);
        return gid > 0 && gid !== selfGid && !invalid.has(gid);
    })
        .map((f) => ({
        gid: toNum(f.gid),
        name: f.remark || f.name || `GID:${toNum(f.gid)}`,
        avatarUrl: String(f.avatar_url || '').trim(),
        level: toNum(f.level),
        gold: toNum(f.gold),
        // GetAll 回包 GameFriend.intimacy.value（field 29 / 内层 field 3），无该字段时为 0。
        intimacy: toNum(f.intimacy?.value),
        plant: f.plant ? {
            stealNum: toNum(f.plant.steal_plant_num),
            dryNum: toNum(f.plant.dry_num),
            weedNum: toNum(f.plant.weed_num),
            insectNum: toNum(f.plant.insect_num),
        } : null,
        weather: f.weather ? {
            type: toNum(f.weather.weather_type),
            status: toNum(f.weather.status),
            beginTime: toNum(f.weather.begin_time),
            endTime: toNum(f.weather.end_time),
            source: toNum(f.weather.source),
            field8: toNum(f.weather.field_8),
            friendMarker: toNum(f.weather.field_9),
        } : null,
    }))
        .sort((a, b) => {
        // 固定顺序：先按名称，再按 GID，避免刷新时顺序抖动
        const an = String(a.name || '');
        const bn = String(b.name || '');
        const byName = an.localeCompare(bn, 'zh-CN');
        if (byName !== 0)
            return byName;
        return Number(a.gid || 0) - Number(b.gid || 0);
    });
    // 部分回包保留已确认的详情；实时巡查仍单独按摘要时效更新状态。
    if (reply?.partial) {
        const known = new Set(getEffectiveKnownQqFriendGids());
        const merged = new Map((friendsListCache || []).filter(friend => known.has(friend.gid)).map(friend => [friend.gid, friend]));
        for (const friend of result)
            merged.set(friend.gid, friend);
        friendsListCache = [...merged.values()];
    }
    else {
        friendsListCache = result;
        friendLastSeenAt.clear();
    }
    friendsListCacheTime = Date.now();
    for (const friend of result)
        friendLastSeenAt.set(friend.gid, friendsListCacheTime);
    friendsListPartial = !!reply?.partial;
    return friendsListCache;
}
async function getFriendsList(forceSync = false, priority = 'normal', propagateErrors = false) {
    const generation = friendsListGeneration;
    try {
        try {
            await closeFriendRef().ensureCloseFriendViewMap(forceSync);
        }
        catch { /* 密友读取失败不影响好友列表 */ }
        // 检查缓存
        const now = Date.now();
        if (!forceSync && friendsListCache && (now - friendsListCacheTime) < getFriendsListCacheTtlMs() && !hasDueFriendSummary()) {
            return withCloseFriendView(withFriendPetView(friendsListCache));
        }
        log('好友', '开始获取好友列表', {
            module: 'friend',
            event: '获取好友列表',
        });
        const reply = await getAllFriends(forceSync, priority);
        if (generation !== friendsListGeneration)
            return getFriendsListCacheOnly();
        const result = cacheFriendsListFromReply(reply);
        log('好友', `获取好友列表成功，共 ${result.length} 位好友`, {
            module: 'friend',
            event: '获取好友列表',
            result: 'ok',
            count: result.length,
        });
        return withCloseFriendView(withFriendPetView(result));
    }
    catch (e) {
        log('好友', `获取好友列表失败: ${e.message}`, {
            module: 'friend',
            event: '获取好友列表',
            result: 'error',
            error: e.message,
        });
        if (propagateErrors)
            throw e;
        return getFriendsListCacheOnly();
    }
}
function getFriendsListCacheOnly() {
    if (!Array.isArray(friendsListCache))
        return [];
    return withCloseFriendView(withFriendPetView(friendsListCache));
}
function isFriendsListPartial() { return friendsListPartial; }
function getFreshConfirmedFriends() {
    const cutoff = Date.now() - getFriendsListCacheTtlMs();
    if (!friendsListCache || friendsListCacheTime <= cutoff || hasDueFriendSummary())
        return null;
    const friends = friendsListPartial
        ? friendsListCache.filter(friend => (friendLastSeenAt.get(friend.gid) ?? 0) > cutoff)
        : friendsListCache;
    return { friends, partial: friendsListPartial };
}
/**
 * 获取指定好友的农田详情 (进入-获取-离开)
 */
async function getFriendLandsDetail(friendGid, propagateErrors = false) {
    let entered = false;
    try {
        const enterReply = await enterFriendFarm(friendGid);
        entered = true;
        const lands = enterReply.lands || [];
        const state = getUserState();
        const plantBlacklist = getPlantBlacklist(state.accountId);
        const analyzed = analyzeFriendLands(lands, state.gid, '', { plantBlacklist });
        const nowSec = getServerTimeSec();
        const landsMap = buildLandMap(lands);
        const landsList = lands.map((land) => buildLandDetail(land, {
            friendMode: true,
            landsMap,
            nowSec,
        }));
        return {
            lands: landsList,
            summary: analyzed,
            career: await getCareerInfoOrNull(friendGid, propagateErrors),
        };
    }
    catch (error) {
        if (!entered)
            handleFriendAccessError(friendGid, `GID:${friendGid}`, error);
        throw error;
    }
    finally {
        if (entered)
            await leaveFriendFarm(friendGid);
    }
}
// ============ 批量操作与面板操作 ============
async function runBatchWithFallback(ids, batchFn, singleFn, propagateErrors = false) {
    const target = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (target.length === 0)
        return 0;
    try {
        await batchFn(target);
        return target.length;
    }
    catch (error) {
        if (propagateErrors || isInvalidFriendAccessError(error, true))
            throw error;
        let ok = 0;
        for (const landId of target) {
            try {
                await singleFn([landId]);
                ok++;
            }
            catch (error) {
                if (propagateErrors || isInvalidFriendAccessError(error, true))
                    throw error;
                /* ignore */
            }
            await sleep(100);
        }
        return ok;
    }
}
function emptyFarmingOutcome(effect = 'noop') {
    return { effect, operationCount: 0, landCount: 0, landIds: [], operationLimits: [], dogSkillGiftCount: 0 };
}
function mergeFarmingOutcomes(outcomes) {
    const confirmed = outcomes.filter((outcome) => outcome.effect === 'confirmed');
    const landIds = [...new Set(confirmed.flatMap((outcome) => outcome.landIds || []))];
    const operationLimits = confirmed.flatMap((outcome) => outcome.operationLimits || []);
    return {
        effect: confirmed.length > 0 ? 'confirmed' : (outcomes.some((outcome) => outcome.effect === 'uncertain') ? 'uncertain' : 'noop'),
        operationCount: confirmed.reduce((sum, outcome) => sum + (Number(outcome.operationCount) || 0), 0),
        landCount: landIds.length,
        landIds,
        operationLimits,
        dogSkillGiftCount: outcomes.reduce((sum, outcome) => sum + (Number(outcome.dogSkillGiftCount) || 0), 0),
    };
}
async function runFarmingWithFallback(hostGid, ids, stopWhenExpLimit = false, snapshotKey = '', propagateErrors = false) {
    const target = filterRecentHelp(hostGid, Array.isArray(ids) ? ids : [], snapshotKey);
    if (target.length === 0)
        return emptyFarmingOutcome();
    markRecentHelp(hostGid, target, 'in_flight', HELP_IN_FLIGHT_TTL_MS, snapshotKey);
    try {
        const batch = await helpFarming(hostGid, target, stopWhenExpLimit);
        if (batch.effect === 'noop') {
            markRecentHelp(hostGid, target, 'noop', HELP_RESULT_TTL_MS, snapshotKey);
            return batch;
        }
        if (batch.effect === 'confirmed') {
            markRecentHelp(hostGid, batch.landIds, 'confirmed', HELP_RESULT_TTL_MS, snapshotKey);
        }
        const unconfirmed = target.filter((landId) => !batch.landIds.includes(landId));
        releaseRecentHelp(hostGid, unconfirmed);
        return batch;
    }
    catch (error) {
        releaseRecentHelp(hostGid, target);
        if (propagateErrors || isInvalidFriendAccessError(error, true))
            throw error;
        const outcomes = [];
        for (const landId of target) {
            markRecentHelp(hostGid, [landId], 'in_flight', HELP_IN_FLIGHT_TTL_MS, snapshotKey);
            try {
                const outcome = await helpFarming(hostGid, [landId], stopWhenExpLimit);
                outcomes.push(outcome);
                if (outcome.effect === 'noop')
                    markRecentHelp(hostGid, [landId], 'noop', HELP_RESULT_TTL_MS, snapshotKey);
                else if (outcome.effect === 'confirmed')
                    markRecentHelp(hostGid, outcome.landIds, 'confirmed', HELP_RESULT_TTL_MS, snapshotKey);
                else
                    releaseRecentHelp(hostGid, [landId]);
            }
            catch (error) {
                releaseRecentHelp(hostGid, [landId]);
                if (propagateErrors || isInvalidFriendAccessError(error, true))
                    throw error;
            }
            await sleep(100);
        }
        return mergeFarmingOutcomes(outcomes);
    }
}
/**
 * 面板手动好友操作（单个好友）
 * opType: 'steal' | 'water' | 'weed' | 'bug' | 'bad'
 */
async function doFriendOperation(friendGid, opType, propagateErrors = false) {
    const gid = toNum(friendGid);
    if (!gid)
        return { ok: false, message: '无效好友ID', opType };
    if (opType === 'bad' && schedulerRef().isBadOperationLimitReached()) {
        return {
            ok: true,
            opType,
            count: 0,
            bugCount: 0,
            weedCount: 0,
            message: '今日放虫/放草次数已达上限',
        };
    }
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid);
    }
    catch (e) {
        const handled = handleFriendAccessError(gid, `GID:${gid}`, e);
        if (handled.handled && handled.kind === 'blacklist') {
            return { ok: true, opType, count: 0, message: '好友已自动加入黑名单' };
        }
        if (handled.handled && handled.kind === 'invalid_removed') {
            return { ok: false, opType, count: 0, reason: handled.kind, message: '好友关系已失效，已从扫描名单移除' };
        }
        if (propagateErrors)
            throw e;
        return { ok: false, message: `进入好友农场失败: ${e.message}`, opType };
    }
    try {
        const lands = enterReply.lands || [];
        const state = getUserState();
        const plantBlacklist = getPlantBlacklist(state.accountId);
        const status = analyzeFriendLands(lands, state.gid, '', { plantBlacklist });
        let count = 0;
        if (opType === 'steal') {
            if (!status.stealable.length)
                return { ok: true, opType, count: 0, message: '没有可偷取土地' };
            const target = status.stealable;
            count = await runBatchWithFallback(target, (ids) => stealHarvest(gid, ids), (ids) => stealHarvest(gid, ids), propagateErrors);
            if (count > 0) {
                recordOperation('steal', count);
                // 手动偷取成功后立即尝试出售一次果实
                try {
                    await sellAllFruits();
                }
                catch (e) {
                    logWarn('仓库', `手动偷取后自动出售失败: ${e.message}`, {
                        module: 'warehouse',
                        event: '偷菜后出售',
                        result: 'error',
                        mode: 'manual',
                    });
                }
            }
            return { ok: true, opType, count, message: `偷取完成 ${count} 块` };
        }
        if (opType === 'farming' || opType === 'water' || opType === 'weed' || opType === 'bug') {
            const landIds = opType === 'farming'
                ? [...new Set([...status.needWeed, ...status.needBug, ...status.needWater])]
                : opType === 'water' ? status.needWater
                    : opType === 'weed' ? status.needWeed
                        : status.needBug;
            if (!landIds.length)
                return { ok: true, opType, count: 0, message: '没有需要照顾的土地' };
            const outcome = await runFarmingWithFallback(gid, landIds, false, getHelpSnapshotKey(lands), propagateErrors);
            count = outcome.landCount;
            if (outcome.operationCount > 0)
                recordOperation('helpFarming', outcome.operationCount);
            return {
                ok: true,
                opType,
                count,
                landCount: outcome.landCount,
                operationCount: outcome.operationCount,
                dogSkillGiftCount: outcome.dogSkillGiftCount,
                message: `一键务农完成 ${outcome.landCount} 块 / ${outcome.operationCount} 项操作${outcome.dogSkillGiftCount > 0 ? `，自动获得同气连枝礼包 x${outcome.dogSkillGiftCount}` : ''}`,
            };
        }
        if (opType === 'helpHarvest' || opType === 'helpPlant') {
            let canHelp;
            try {
                canHelp = await checkCanHelp(gid);
            }
            catch (e) {
                if (propagateErrors || isInvalidFriendAccessError(e, true))
                    throw e;
                return { ok: false, opType, count: 0, message: `查询帮收/帮种资格失败: ${e.message}` };
            }
            if (opType === 'helpHarvest') {
                if (!canHelp.canHelpHarvest) {
                    return { ok: true, opType, count: 0, message: '密友等级未达到4级，或对方已关闭帮收权限' };
                }
                const target = collectHelpHarvestLandIds(lands);
                if (target.length === 0)
                    return { ok: true, opType, count: 0, message: '没有可帮收的成熟作物' };
                count = await runBatchWithFallback(target, (ids) => helpHarvest(gid, ids), (ids) => helpHarvest(gid, ids), propagateErrors);
                return { ok: true, opType, count, message: `帮收完成 ${count} 块` };
            }
            if (!canHelp.canHelpPlant) {
                return { ok: true, opType, count: 0, message: '密友等级未达到4级，或对方已关闭帮种权限' };
            }
            const emptyIds = collectHelpPlantLandIds(lands);
            if (emptyIds.length === 0)
                return { ok: true, opType, count: 0, message: '没有可帮种空地' };
            const plantPlans = await buildHelpPlantLayouts(emptyIds);
            if (plantPlans.length === 0)
                return { ok: true, opType, count: 0, message: '背包没有可用种子' };
            for (const plan of plantPlans) {
                await helpPlant(gid, plan.seedId, plan.landIds);
                count += plan.landIds.length;
                if (count < MAX_CLOSE_HELP_PLANT_LAYOUTS)
                    await randomDelay(220, 380);
            }
            return { ok: true, opType, count, message: `帮种完成 ${count} 块` };
        }
        if (opType === 'bad') {
            let bugCount = 0;
            let weedCount = 0;
            if (!status.canPutBug.length && !status.canPutWeed.length) {
                return { ok: true, opType, count: 0, bugCount: 0, weedCount: 0, message: '没有可捣乱土地' };
            }
            // 手动捣乱不依赖预检查，逐块执行（与 terminal-farm-main 保持一致）
            let failDetails = [];
            if (status.canPutWeed.length) {
                const weedRet = await putWeedsDetailed(gid, status.canPutWeed, propagateErrors);
                weedCount = weedRet.ok;
                failDetails = failDetails.concat((weedRet.failed || []).map((f) => `放草#${f.landId}:${f.reason}`));
                if (weedCount > 0)
                    recordOperation('weed', weedCount);
            }
            if (!schedulerRef().isBadOperationLimitReached() && status.canPutBug.length) {
                const bugRet = await putInsectsDetailed(gid, status.canPutBug, propagateErrors);
                bugCount = bugRet.ok;
                failDetails = failDetails.concat((bugRet.failed || []).map((f) => `放虫#${f.landId}:${f.reason}`));
                if (bugCount > 0)
                    recordOperation('bug', bugCount);
            }
            count = bugCount + weedCount;
            if (schedulerRef().isBadOperationLimitReached()) {
                return {
                    ok: true,
                    opType,
                    count,
                    bugCount,
                    weedCount,
                    message: '今日放虫/放草次数已达上限',
                };
            }
            if (count <= 0) {
                const reasonPreview = failDetails.slice(0, 2).join(' | ');
                return {
                    ok: true,
                    opType,
                    count: 0,
                    bugCount,
                    weedCount,
                    message: reasonPreview ? `捣乱失败: ${reasonPreview}` : '捣乱失败或今日次数已用完'
                };
            }
            return { ok: true, opType, count, bugCount, weedCount, message: `捣乱完成 虫${bugCount}/草${weedCount}` };
        }
        return { ok: false, opType, count: 0, message: '未知操作类型' };
    }
    catch (e) {
        const handled = handleFriendAccessError(gid, `GID:${gid}`, e, true);
        if (handled.handled)
            return { ok: false, opType, count: 0, reason: handled.kind, message: '好友关系已失效，已从扫描名单移除' };
        if (propagateErrors)
            throw e;
        return { ok: false, opType, count: 0, message: e.message || '操作失败' };
    }
    finally {
        try {
            await leaveFriendFarm(gid);
        }
        catch { /* ignore */ }
    }
}
// ============ 密友 4 级帮收 / 帮种 ============
const MAX_CLOSE_HELP_PLANT_LAYOUTS = 12;
/** 密友帮收：好友农场里所有已成熟、非副产占地的作物都可帮收（不只限可偷的）。 */
function collectHelpHarvestLandIds(lands) {
    const landMap = buildLandMap(lands);
    const ids = [];
    for (const land of Array.isArray(lands) ? lands : []) {
        const id = toNum(land && land.id);
        if (id <= 0 || !land.unlocked || isOccupiedSlaveLand(land, landMap))
            continue;
        const plant = land.plant;
        if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0)
            continue;
        const phase = getCurrentPhase(plant.phases, false, '', toNum(plant.id));
        if (!phase || toNum(phase.phase) !== toNum(PlantPhase.MATURE))
            continue;
        ids.push(id);
    }
    return [...new Set(ids)];
}
/** 密友帮种：只挑已解锁、没有作物、也不是多格作物副产占地的空地。 */
function collectHelpPlantLandIds(lands) {
    const landMap = buildLandMap(lands);
    const ids = [];
    for (const land of Array.isArray(lands) ? lands : []) {
        const id = toNum(land && land.id);
        if (id <= 0 || !land.unlocked || land.is_shared || isOccupiedSlaveLand(land, landMap))
            continue;
        if (land.plant && toNum(land.plant.id) > 0)
            continue;
        ids.push(id);
    }
    return [...new Set(ids)].sort((a, b) => a - b);
}
/**
 * 帮种使用自己背包里的种子：优先按「背包种子优先顺序」选，其次等级降序。
 * 多格作物复用自有农田的落位算法，尽量把空地排满。
 */
async function buildHelpPlantLayouts(emptyLandIds) {
    if (!Array.isArray(emptyLandIds) || emptyLandIds.length === 0)
        return [];
    try {
        const { getBagSeeds } = require('../warehouse');
        const { sortBagSeedsForPlanting } = require('../farm/planting');
        const { buildPlantingLayouts, selectNonOverlappingLayouts } = require('../farm/land-analysis');
        const bagSeeds = await getBagSeeds();
        const sortedSeeds = sortBagSeedsForPlanting((Array.isArray(bagSeeds) ? bagSeeds : []).filter((seed) => toNum(seed && seed.count) > 0), getBagSeedPriority ? getBagSeedPriority() : []);
        const remaining = [...new Set(emptyLandIds)];
        const plans = [];
        for (const seed of sortedSeeds) {
            if (remaining.length === 0 || plans.length >= MAX_CLOSE_HELP_PLANT_LAYOUTS)
                break;
            const seedId = toNum(seed && seed.seedId);
            const count = toNum(seed && seed.count);
            if (seedId <= 0 || count <= 0)
                continue;
            const plantSize = Math.max(1, toNum(seed && seed.plantSize) || 1);
            const layouts = selectNonOverlappingLayouts(buildPlantingLayouts(remaining, plantSize), Math.min(count, MAX_CLOSE_HELP_PLANT_LAYOUTS - plans.length));
            for (const layout of layouts) {
                const landIds = (layout.landIds || []).map((id) => toNum(id)).filter((id) => id > 0);
                if (landIds.length === 0)
                    continue;
                plans.push({ seedId, landIds });
                const used = new Set(landIds);
                for (let index = remaining.length - 1; index >= 0; index--) {
                    if (used.has(remaining[index]))
                        remaining.splice(index, 1);
                }
            }
        }
        return plans;
    }
    catch (e) {
        logWarn('密友', `读取背包种子准备帮种失败: ${e && e.message ? e.message : e}`, {
            module: 'close-friend', event: '帮种读取种子', result: 'error',
        });
        return [];
    }
}
/**
 * 进一次好友农场，把 帮助（除草/除虫/浇水）+ 偷菜 + 捣乱（放草/放虫）一次做完。
 * 三件事都不需要做时连 Enter 都不发——省下的就是以前那一屏 Enter/Leave 超时日志。
 */
async function visitFriend(friend, totalActions, myGid, accountId, options = {}) {
    const { gid, name } = friend;
    const allowSteal = options.allowSteal !== false;
    const allowBad = options.allowBad !== false;
    const ignoreExpLimit = !!options.ignoreExpLimit;
    const stealEnabled = allowSteal && !!isAutomationOn('friend_steal');
    const badEnabled = allowBad && !!isAutomationOn('friend_bad');
    const stopWhenExpLimit = !!isAutomationOn('friend_help_exp_limit') && !ignoreExpLimit;
    if (!stopWhenExpLimit)
        schedulerRef().setCanGetHelpExp(true);
    const protectDogBypassEnabled = !!isAutomationOn('friend_help_protect_dog_ignore_exp_limit');
    const expLimitReachedBeforeVisit = stopWhenExpLimit && !schedulerRef().getCanGetHelpExp();
    // 经验满之后唯一还值得帮忙的对象是挂着护主犬的好友（同气连枝礼包）。
    // 护主犬只能从 Enter 回包读到，所以这里只查当天缓存，不再逐个进农场试探；
    // 缓存还没结论的好友交给 pet-sync 的每日同步补齐。
    const helpBlockedByExpLimit = expLimitReachedBeforeVisit
        && (!protectDogBypassEnabled || getFriendDogState(gid) !== 'protect');
    const helpEnabled = options.allowHelp !== false
        && !!isAutomationOn('friend_help')
        && !helpBlockedByExpLimit;
    const closeHelpHarvestEnabled = !!options.allowCloseHelpHarvest
        && !!isAutomationOn('friend_close_help_harvest');
    const closeHelpPlantEnabled = !!options.allowCloseHelpPlant
        && !!isAutomationOn('friend_close_help_plant');
    const badOnCooldown = badEnabled
        && Date.now() - (badOperationLastAt.get(String(gid)) || 0) < BAD_OPERATION_FRIEND_COOLDOWN_MS;
    if (!stealEnabled && !helpEnabled && !closeHelpHarvestEnabled && !closeHelpPlantEnabled && (!badEnabled || badOnCooldown)) {
        // 这一轮对这位好友无事可做：一个请求都不发
        return {
            acted: false,
            entered: false,
            status: helpBlockedByExpLimit ? 'skipped_exp_limit' : 'no_action',
        };
    }
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid);
    }
    catch (e) {
        // 连接异常交给整轮巡查处理，不能当作单个好友失败后继续扫名单。
        if (isGatewayYieldError(e) || String(e.message).includes('stage=pending'))
            throw e;
        const handled = handleFriendAccessError(gid, name, e);
        if (handled.handled) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `进入 ${name} 农场失败: ${e.message}`, {
            module: 'friend', event: '进入农场', result: 'error', friendName: name, friendGid: gid
        });
        return { acted: false, entered: false };
    }
    try {
        const lands = enterReply.lands || [];
        if (lands.length === 0) {
            return { acted: false, entered: true };
        }
        const plantBlacklist = getPlantBlacklist(accountId);
        const status = analyzeFriendLands(lands, myGid, name, { plantBlacklist });
        // 执行操作
        const actions = [];
        // 1. 帮助操作 (除草/除虫/浇水)
        const protectDogBypass = protectDogBypassEnabled && canBypassHelpExpLimitForProtectDog(enterReply);
        const effectiveStopWhenExpLimit = stopWhenExpLimit && !protectDogBypass;
        if (!helpEnabled) {
            // 自动帮忙关闭，直接跳过帮助操作
        }
        else if (effectiveStopWhenExpLimit && !schedulerRef().getCanGetHelpExp()) {
            // 今日已达到经验上限后停止帮忙
        }
        else {
            const allHelpLandIds = [...new Set([...status.needWeed, ...status.needBug, ...status.needWater])];
            const allExpIds = [10005, 10006, 10007];
            const allowByExp = (!effectiveStopWhenExpLimit) || (schedulerRef().canGetExpByCandidates(allExpIds) && schedulerRef().getCanGetHelpExp());
            if (allHelpLandIds.length > 0 && allowByExp) {
                const outcome = await runFarmingWithFallback(gid, allHelpLandIds, stopWhenExpLimit, getHelpSnapshotKey(lands));
                if (outcome.landCount > 0) {
                    const parts = [];
                    if (status.needWeed.length)
                        parts.push(`草${status.needWeed.length}`);
                    if (status.needBug.length)
                        parts.push(`虫${status.needBug.length}`);
                    if (status.needWater.length)
                        parts.push(`水${status.needWater.length}`);
                    actions.push(`一键务农${outcome.landCount}块/${outcome.operationCount}项(${parts.join('/')})`);
                    if (outcome.dogSkillGiftCount > 0)
                        actions.push(`同气连枝礼包x${outcome.dogSkillGiftCount}(自动获得)`);
                    totalActions.farming += outcome.landCount;
                    recordOperation('helpFarming', outcome.operationCount);
                }
            }
        }
        // 1.5 密友 4 级特权：进入好友农场后先确认服务端资格，再帮收 / 帮种。
        let closeHelpPermission = null;
        if (closeHelpHarvestEnabled || closeHelpPlantEnabled) {
            try {
                closeHelpPermission = await checkCanHelp(gid);
            }
            catch (error) {
                if (isGatewayYieldError(error) || String(error.message).includes('stage=pending'))
                    throw error;
                if (isInvalidFriendAccessError(error, true))
                    throw error;
                logWarn('密友', `查询帮收/帮种资格失败: ${name}: ${error && error.message ? error.message : error}`, {
                    module: 'close-friend', event: '查询帮收帮种资格', result: 'error', friendName: name, friendGid: gid,
                });
            }
        }
        if (closeHelpHarvestEnabled && closeHelpPermission?.canHelpHarvest) {
            const harvestLandIds = collectHelpHarvestLandIds(lands);
            if (harvestLandIds.length > 0) {
                const harvestedIds = [];
                try {
                    await helpHarvest(gid, harvestLandIds);
                    harvestedIds.push(...harvestLandIds);
                }
                catch (error) {
                    if (isGatewayYieldError(error) || String(error.message).includes('stage=pending'))
                        throw error;
                    if (isInvalidFriendAccessError(error, true))
                        throw error;
                    // 批量失败时逐块降级，避免某一块状态变化导致整批都收不到
                    for (const landId of harvestLandIds) {
                        try {
                            await helpHarvest(gid, [landId]);
                            harvestedIds.push(landId);
                        }
                        catch (singleError) {
                            if (isGatewayYieldError(singleError) || String(singleError.message).includes('stage=pending'))
                                throw singleError;
                            if (isInvalidFriendAccessError(singleError, true))
                                throw singleError;
                        }
                        await randomDelay(150, 260);
                    }
                }
                if (harvestedIds.length > 0) {
                    const done = new Set(harvestedIds);
                    status.stealable = status.stealable.filter((id) => !done.has(id));
                    status.stealableInfo = status.stealableInfo.filter((item) => !done.has(toNum(item && item.landId)));
                    actions.push(`帮收${harvestedIds.length}块`);
                    totalActions.closeHarvest += harvestedIds.length;
                    await randomDelay(200, 350);
                }
            }
        }
        // 2. 偷菜操作
        if (stealEnabled && status.stealable.length > 0) {
            const targetLands = status.stealable;
            let ok = 0;
            const stolenPlants = [];
            // 尝试批量偷取
            try {
                await stealHarvest(gid, targetLands);
                ok = targetLands.length;
                targetLands.forEach((id) => {
                    const info = status.stealableInfo.find((x) => x.landId === id);
                    if (info)
                        stolenPlants.push(info.name);
                });
            }
            catch (error) {
                if (isInvalidFriendAccessError(error, true))
                    throw error;
                // 批量失败，降级为单个
                for (const landId of targetLands) {
                    try {
                        await stealHarvest(gid, [landId]);
                        ok++;
                        const info = status.stealableInfo.find((x) => x.landId === landId);
                        if (info)
                            stolenPlants.push(info.name);
                    }
                    catch (error) {
                        if (isInvalidFriendAccessError(error, true))
                            throw error;
                    }
                    await randomDelay(500, 800);
                }
            }
            if (ok > 0) {
                const plantNames = [...new Set(stolenPlants)].join('/');
                actions.push(`偷${ok}${plantNames ? `(${plantNames})` : ''}`);
                totalActions.steal += ok;
                recordOperation('steal', ok);
                await randomDelay(200, 350);
            }
        }
        // 2.5 密友帮种：用自己背包里的种子给密友的空地播种
        if (closeHelpPlantEnabled && closeHelpPermission?.canHelpPlant) {
            const emptyLandIds = collectHelpPlantLandIds(lands);
            const plantPlans = await buildHelpPlantLayouts(emptyLandIds);
            let plantedLandCount = 0;
            for (const plan of plantPlans) {
                if (plantedLandCount >= MAX_CLOSE_HELP_PLANT_LAYOUTS)
                    break;
                try {
                    await helpPlant(gid, plan.seedId, plan.landIds);
                    plantedLandCount += plan.landIds.length;
                }
                catch (error) {
                    if (isGatewayYieldError(error) || String(error.message).includes('stage=pending'))
                        throw error;
                    if (isInvalidFriendAccessError(error, true))
                        throw error;
                    logWarn('密友', `帮种失败: ${name}: ${error && error.message ? error.message : error}`, {
                        module: 'close-friend', event: '帮种', result: 'error', friendName: name, friendGid: gid,
                    });
                    break;
                }
                await randomDelay(220, 380);
            }
            if (plantedLandCount > 0) {
                actions.push(`帮种${plantedLandCount}块`);
                totalActions.closePlant += plantedLandCount;
            }
        }
        // 3. 捣乱操作 (放虫/放草)：限制单轮数量与好友冷却，避免逐块写请求刷屏触发风控。
        const badKey = String(gid);
        const badReady = Date.now() - (badOperationLastAt.get(badKey) || 0) >= BAD_OPERATION_FRIEND_COOLDOWN_MS;
        if (badEnabled && badReady && !schedulerRef().isBadOperationLimitReached()) {
            let badBudget = MAX_BAD_OPERATIONS_PER_VISIT;
            let badDone = 0;
            if (status.canPutWeed.length > 0) {
                const remaining = schedulerRef().getRemainingBadOperationTimes();
                const toProcess = status.canPutWeed.slice(0, Math.min(1, remaining, badBudget));
                const ok = await putWeeds(gid, toProcess);
                if (ok > 0) {
                    actions.push(`放草${ok}`);
                    totalActions.putWeed += ok;
                    badDone += ok;
                    badBudget -= ok;
                }
                if (!schedulerRef().isBadOperationLimitReached() && badBudget > 0)
                    await randomDelay(900, 1400);
            }
            if (badBudget > 0 && !schedulerRef().isBadOperationLimitReached() && status.canPutBug.length > 0) {
                const remaining = schedulerRef().getRemainingBadOperationTimes();
                const toProcess = status.canPutBug.slice(0, Math.min(1, remaining, badBudget));
                const ok = await putInsects(gid, toProcess);
                if (ok > 0) {
                    actions.push(`放虫${ok}`);
                    totalActions.putBug += ok;
                    badDone += ok;
                    badBudget -= ok;
                }
            }
            if (badDone > 0)
                badOperationLastAt.set(badKey, Date.now());
        }
        if (actions.length > 0) {
            log('好友', `${name}: ${actions.join('/')}`, {
                module: 'friend', event: '照顾好友', result: 'ok', friendName: name, friendGid: gid, actions
            });
        }
        return { acted: actions.length > 0, entered: true };
    }
    catch (error) {
        if (handleFriendAccessError(gid, name, error, true).handled)
            return { acted: false, entered: true };
        throw error;
    }
    finally {
        await leaveFriendFarm(gid);
    }
}
// ============ 缓存管理 ============
function clearFriendsListCache() {
    friendsListGeneration++;
    friendsListCache = null;
    friendsListCacheTime = 0;
    friendsListPartial = false;
    friendLastSeenAt.clear();
    recentHelp.clear();
}
function removeFriendFromFriendsListCache(friendGid) {
    const gid = toNum(friendGid);
    if (!gid)
        return;
    friendLastSeenAt.delete(gid);
    if (!Array.isArray(friendsListCache))
        return;
    const next = friendsListCache.filter((friend) => toNum(friend.gid) !== gid);
    if (next.length !== friendsListCache.length) {
        friendsListCache = next;
    }
}
async function deleteFriend(friendGid) {
    const gid = toNum(friendGid);
    if (!gid)
        throw new Error('无效的好友 GID');
    const cached = Array.isArray(friendsListCache)
        ? friendsListCache.find((friend) => toNum(friend.gid) === gid)
        : null;
    const name = String((cached && cached.name) || '').trim() || `GID:${gid}`;
    await delFriend(gid);
    removeFriendFromFriendsListCache(gid);
    removeKnownFriendGid(gid, name, '手动删除好友');
    addFriendToBlacklist(gid, name, '手动删除好友');
    log('好友', `已删除好友: ${name}`, {
        module: 'friend',
        event: '删除好友',
        result: 'ok',
        friendName: name,
        friendGid: gid,
    });
    return { ok: true, gid };
}
//# sourceMappingURL=visit-strategy.js.map