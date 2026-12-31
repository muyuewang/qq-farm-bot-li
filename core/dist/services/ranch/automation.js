"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const friend_roster_1 = require("./friend-roster");
const gid_manager_1 = require("../friend/gid-manager");
const { RANCH_SWITCH_KEYS, RANCH_MARKET_SWITCH_KEYS, RANCH_MARKET_SWITCH_BY_CURRENCY, RANCH_MARKET_DISCOUNT_PINECONE_KEY, RANCH_MARKET_ALL_KEYS, RANCH_NEAR_HARVEST_MS, isRanchMarketEnabled } = require('../../config/ranch-automation');
const { getAutomation, getRanchFriendBlacklist } = require('../../models/store');
const { inScene, isUnlocked } = require('./transport');
const { loadRaw, loadBag, isPendingShed, shedAwaitingActivation, snapshot, inventory, catalog, market, readMarketRotation, balance } = require('./state');
const { cubMap, quantity, canMap } = require('./model');
const { prepareAction, operate } = require('./actions');
const { getServerTimeSec, log, randomDelay } = require('../../utils/utils');
const { getShopGoodsById } = require('../../config/gameConfig');
const reservations = require('./operation-state');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const daily = require('./daily');
const interactions = require('./friends');
let nextCheckAt = 0;
let lastCycleEndAt = 0;
let retryAt = 0;
let nextFriendIndex = 0;
let friendVisits = 0;
let pendingFriend = null;
let patrolFriends = null;
let patrolStatusRefresh = { attempted: new Set(), lastAt: 0, rejected: false };
const friendRetryAt = new Map();
let cycleStartedAt = 0;
let cycleChanged = false;
let ownRecheckUsed = false;
const completedPhases = new Set();
const completedSteps = new Set();
const pendingBookKinds = new Set();
/** 罐头桶满记忆：bucketId(7003 普通 / 7004 有机) -> 记满时桶内剩余秒数。
 *  桶被喂养消耗、剩余秒数下降后自动解除；未下降前跳过该桶的所有罐头，避免每轮空打 1003002。 */
const canBucketFullAt = new Map();
function canBucketId(itemId) {
    const config = canMap.get(Number(itemId));
    return config?.feed_type === '有机罐头' ? 7004 : 7003;
}
const BOOK_CHECK_INTERVAL_MS = 5 * 60_000;
let nextBookCheckAt = 0;
let shedCheckPending = true;
let shedNotifyRevision = 0;
const PATROL_SLICE_MS = 5000;
const SCENE_REENTRY_MS = 20_000;
const FRIEND_STATUS_FRESH_MS = 10_000;
/** 闪耀礼包（牧场背包道具，开箱得闪耀幼崽/动物）。 */
const SHINY_GIFT_PACK_ID = 300001;
const FRIEND_ENTRY_RETRY_MS = 30 * 60_000;
const MARKET_EXCHANGES = [
    { currencyId: 7002, rewardPriority: [80012, 80011], minBalance: 3n },
    { currencyId: 1008, rewardPriority: [80013, 80012, 80011], minBalance: 1n },
].map(exchange => ({ ...exchange, key: RANCH_MARKET_SWITCH_BY_CURRENCY[exchange.currencyId], discountedOnly: false }));
/**
 * 松果换化肥里「只买折扣」的有奖目标：农场精选货架的 1 / 4 / 8 小时有机化肥（80011 / 80012 / 80013）。
 * 只兑松果（1008）计价、且后端 market() 判定折扣生效（折后价严格低于原价、在有效期内）的商品。
 * 便便特惠、金券好物不在目标里；没有折扣的商品在这条开关下永远不买。
 */
const DISCOUNT_PINECONE_EXCHANGE = { key: RANCH_MARKET_DISCOUNT_PINECONE_KEY, currencyId: 1008, rewardPriority: [80013, 80012, 80011], minBalance: 1n, discountedOnly: true };
let marketCheckPending = true;
let marketRunId = 0;
let lastMarketRotation = null;
/** 最近一次确认过集市（含折扣）状态的时间戳（毫秒）。仅折扣松果开关开启时用于安排下一次重查。 */
let marketDiscountCheckedAt = 0;
const lastMarketBalances = new Map();
function resetCycle(keepFriendProgress = false) {
    completedPhases.clear();
    completedSteps.clear();
    if (!keepFriendProgress) {
        friendVisits = 0;
        pendingFriend = null;
        patrolFriends = null;
        patrolStatusRefresh = { attempted: new Set(), lastAt: 0, rejected: false };
    }
    cycleStartedAt = 0;
    cycleChanged = false;
    ownRecheckUsed = false;
}
const FRIEND_CONTROLS = {
    steal: 'ranch_friend_steal', produceFriend: 'ranch_friend_produce', cleanFriend: 'ranch_friend_clean',
    stroke: 'ranch_stroke', putMosquito: 'ranch_friend_mosquito',
};
const enabled = (key) => getAutomation()[key] === true;
function logCanFeed(canLabel, message, result) {
    log('牧场', `${canLabel}：${message}`, {
        module: 'ranch', event: 'ranch_feed', result, accountId: process.env.FARM_ACCOUNT_ID,
    });
}
const canInteract = (action) => enabled(FRIEND_CONTROLS[action]) && !interactions.getInteractionQuotaResetAt(action);
function wakeRanchCheck(key) {
    if (enabled(key) && !cycleStartedAt && Date.now() >= retryAt) {
        nextCheckAt = Math.min(nextCheckAt, lastCycleEndAt + SCENE_REENTRY_MS);
    }
}
function noteRanchFacilities(facilities) {
    if (!facilities.some(isPendingShed))
        return false;
    shedNotifyRevision++;
    if (shedCheckPending)
        return false;
    shedCheckPending = true;
    wakeRanchCheck('ranch_activate_shed');
    return true;
}
function noteBookReward(kind, available) {
    if (pendingBookKinds.has(kind) === available)
        return false;
    if (available) {
        pendingBookKinds.add(kind);
        wakeRanchCheck('ranch_illustrated');
    }
    else
        pendingBookKinds.delete(kind);
    return true;
}
function marketRotation(raw) {
    return { periodDay: quantity(raw.period_day), roundIndex: raw.round_index, startsAt: Number(raw.shop_start_time),
        endsAt: Number(raw.shop_end_time), present: raw.present };
}
function sameMarketRound(a, b) {
    return a.periodDay === b.periodDay && a.roundIndex === b.roundIndex;
}
function marketIsOpen(rotation) {
    const now = getServerTimeSec();
    return !!rotation?.present && rotation.startsAt <= now && now < rotation.endsAt;
}
function requestMarketCheck() {
    marketCheckPending = true;
    marketRunId++;
    completedPhases.delete('market-organic');
}
function noteMarketVisit(raw) {
    const rotation = marketRotation(raw);
    const previous = lastMarketRotation;
    if (previous && sameMarketRound(previous, rotation) && previous.present === rotation.present
        && previous.startsAt === rotation.startsAt && previous.endsAt === rotation.endsAt)
        return false;
    lastMarketRotation = rotation;
    if (!marketIsOpen(rotation)) {
        marketRunId++;
        return false;
    }
    requestMarketCheck();
    return true;
}
const due = (state) => !state.doneToday && Date.now() >= (state.nextCheckAt || 0);
function getRoutineState() {
    if (!isUnlocked())
        return { doneToday: true, nextCheckAt: Infinity };
    const auto = getAutomation();
    const strokeReset = auto.ranch_stroke ? interactions.getInteractionQuotaResetAt('stroke') : 0;
    const mosquitoReset = auto.ranch_friend_mosquito ? interactions.getInteractionQuotaResetAt('putMosquito') : 0;
    const work = auto.ranch_stroke && !strokeReset || auto.ranch_friend_mosquito && !mosquitoReset
        || RANCH_SWITCH_KEYS.some((key) => ![
            'ranch_task', 'ranch_illustrated', 'ranch_share', 'ranch_daily_benefit', 'ranch_activate_shed', 'ranch_grass_buy',
            'ranch_market_organic', ...RANCH_MARKET_ALL_KEYS, 'ranch_stroke', 'ranch_friend_mosquito',
        ].includes(key) && auto[key]);
    const routineDue = work || auto.ranch_activate_shed && shedCheckPending || auto.ranch_illustrated && (pendingBookKinds.size > 0 || Date.now() >= nextBookCheckAt)
        || auto.ranch_task && due(daily.getTaskRoutineState()) || auto.ranch_share && due(daily.getShareRoutineState())
        || auto.ranch_daily_benefit && due(daily.getBenefitRoutineState());
    // 折扣松果开关：普通 ownWork 不含它，所以单独给出「到期重查」的排期。
    const discountMarketDue = isRanchMarketEnabled(auto) && auto[RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true
        && Date.now() - marketDiscountCheckedAt >= Math.max(1, Number(auto.ranch_check_minutes) || 5) * 60_000;
    const pending = routineDue || isRanchMarketEnabled(auto) && (marketCheckPending || discountMarketDue);
    return {
        doneToday: !pending,
        nextCheckAt: pending ? nextCheckAt : Math.min(strokeReset || Infinity, mosquitoReset || Infinity, auto.ranch_illustrated ? nextBookCheckAt : Infinity, isRanchMarketEnabled(auto) && auto[RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true
            ? marketDiscountCheckedAt + Math.max(1, Number(auto.ranch_check_minutes) || 5) * 60_000 : Infinity),
    };
}
function selectAnimal(goods, settings, kind) {
    const strategy = settings.ranch_strategy === 'bag_priority' ? settings.ranch_bag_fallback : settings.ranch_strategy;
    const preferred = kind === 1 ? settings.ranch_coop_animal : settings.ranch_shed_animal;
    const candidates = goods.filter(good => good.available && good.animal?.enable_flag
        && good.animal.husbandry_type === (kind === 1 ? '窝' : '棚') && good.price.id === 1007 && BigInt(good.price.count) > 0n);
    if (strategy === 'preferred')
        return candidates.find(good => good.animal.id === preferred);
    const level = (good) => Number(getShopGoodsById(Number(good.id))?.conds?.match(/:(\d+)$/)?.[1] || good.requiredLevel || 0);
    return candidates.sort((a, b) => level(b) - level(a) || b.animal.id - a.animal.id)[0];
}
async function run(options = {}) {
    if (getRoutineState().doneToday)
        return;
    const auto = getAutomation();
    if (!cycleStartedAt)
        cycleStartedAt = Date.now();
    nextCheckAt = cycleStartedAt + auto.ranch_check_minutes * 60_000;
    const shedNotifyAtStart = shedNotifyRevision;
    try {
        if (options.canContinue?.() === false || Date.now() >= (options.farmDeadline?.() ?? Infinity)) {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        await inScene(async (cells) => {
            const startedAt = Date.now();
            let steps = 0;
            const markStep = (action) => {
                steps++;
                if (action !== 'harvest')
                    ownRecheckUsed = false;
            };
            const shouldYield = (friendActed = false) => options.canContinue?.() === false
                || Date.now() >= (options.farmDeadline?.() ?? Infinity)
                || (steps > 0 || friendActed) && Date.now() >= startedAt + PATROL_SLICE_MS;
            const checkpoint = (checkDeadline = false) => {
                if (shouldYield(checkDeadline)) {
                    throw Object.assign(new Error('牧场巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                }
            };
            async function phase(name, work) {
                if (completedPhases.has(name))
                    return;
                await work();
                completedPhases.add(name);
            }
            checkpoint();
            let raw = await loadRaw(cells);
            const available = (id) => {
                const funds = balance(raw.bag, id);
                return BigInt(funds.total) - BigInt(funds.locked) - BigInt(reservations.forCurrentAccount().reserved(`item:${id}`));
            };
            let nextActionAt = Infinity;
            const updateDeadline = (reopenOwn = false) => {
                const state = snapshot(raw);
                const normalStage = auto.ranch_feed_normal && available(7003) > 0n && auto.ranch_feed_normal_stage;
                const organicStage = auto.ranch_feed_organic && available(7004) > 0n && auto.ranch_feed_organic_stage;
                const timedFeed = normalStage && normalStage !== 'any' || organicStage && organicStage !== 'any';
                const upcoming = state.facilities.flatMap((f) => [
                    ...(auto.ranch_harvest || timedFeed ? (f.ranch?.animals || []).flatMap((a) => [a.nextAtMs, auto.ranch_harvest ? a.deliveringUntilMs : 0]) : []),
                    auto.ranch_upgrade && f.upgradeState ? (f.upgradeEndTime < 100_000_000_000 ? f.upgradeEndTime * 1000 : f.upgradeEndTime) : 0,
                ]);
                if (normalStage === 'near_harvest' || organicStage === 'near_harvest') {
                    for (const facility of raw.cells.facilities) {
                        for (const animal of facility.ranch?.animals || []) {
                            if (animal.stage !== 4 || !animal.can_feed || (organicStage !== 'near_harvest' && animal.limited_can_used))
                                continue;
                            const harvestAt = Number(animal.mature_ready_at_ms);
                            if (harvestAt > state.serverTime)
                                upcoming.push(Math.max(state.serverTime + 1000, harvestAt - RANCH_NEAR_HARVEST_MS));
                        }
                    }
                }
                const future = upcoming.filter((at) => at > state.serverTime);
                nextActionAt = future.length ? Date.now() + Math.min(...future) - state.serverTime : Infinity;
                const harvestReady = raw.cells.facilities.some((f) => f.ranch?.animals.some((a) => a.can_harvest)
                    || f.ranch?.shelves.some((s) => s.can_collect));
                if (harvestReady && enabled('ranch_harvest')) {
                    if (reopenOwn && completedPhases.delete('harvest')) {
                        completedSteps.delete('harvest:{"all":true}');
                        ownRecheckUsed = true;
                    }
                    nextActionAt = Math.min(nextActionAt, Date.now());
                }
            };
            // 已完成的产出可以提前复查，随后先给本轮的其他待办一次执行机会。
            updateDeadline(!ownRecheckUsed);
            const affordable = (good, wanted) => {
                const money = available(good.price.id);
                const count = money > 0n ? money / BigInt(good.price.count) : 0n;
                return Number(count < BigInt(wanted) ? count : BigInt(wanted));
            };
            async function act(key, action, input = {}, currency, progress, expectedRewardId) {
                const feedStageKey = action === 'feed'
                    ? input.bucketType === 2 ? 'ranch_feed_normal_stage' : 'ranch_feed_organic_stage'
                    : undefined;
                const feedStage = feedStageKey ? getAutomation()[feedStageKey] : undefined;
                const canLabel = key === 'ranch_feed_organic' ? '有机罐头'
                    : key === 'ranch_feed_normal' ? (feedStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头') : '';
                const isEnabled = () => enabled(key) && (key !== 'ranch_grass_buy' || enabled('ranch_grass'))
                    && (!feedStageKey || getAutomation()[feedStageKey] === feedStage);
                if (!isEnabled())
                    return false;
                const step = `${action}:${JSON.stringify(input)}${progress === undefined ? '' : `:${progress}`}`;
                if (completedSteps.has(step))
                    return false;
                checkpoint(action === 'exchange');
                let label = action;
                try {
                    const quote = await prepareAction(action, input, feedStage);
                    label = quote.label;
                    if (quote.skipped || currency && quote.costItems.some((cost) => cost.id !== currency)
                        || expectedRewardId !== undefined && (quote.rewards.length !== 1 || Number(quote.rewards[0].id) !== expectedRewardId)) {
                        if (canLabel)
                            logCanFeed(canLabel, quote.message || '本轮未找到喂养目标', 'skipped');
                        completedSteps.add(step);
                        markStep(action);
                        return false;
                    }
                    if (!isEnabled())
                        return false;
                    checkpoint(action === 'exchange');
                    const parent = getAmbientSendContext();
                    const result = await runWithSendContext({
                        check: (service, method) => parent?.check(service, method) || (isEnabled() ? null
                            : Object.assign(new Error('牧场操作设置已变化'), { code: 'RANCH_AUTOMATION_DISABLED' })),
                        onSent: (service, method) => parent?.onSent(service, method),
                    }, () => operate(action, { ...input, expected: quote.expected }, feedStage));
                    completedSteps.add(step);
                    markStep(action);
                    if (result.status === 'skipped') {
                        if (canLabel)
                            logCanFeed(canLabel, result.notice || '动物状态已变化，本轮未喂养', 'skipped');
                        return false;
                    }
                    cycleChanged = true;
                    if (canLabel) {
                        logCanFeed(canLabel, `喂养完成，目标 ${quote.count} 只，消耗 ${result.costs[0].count} 秒，桶内剩余 ${result.bucketRemainingSeconds} 秒`, 'ok');
                    }
                    else {
                        log('牧场', `${quote.label}${result.notice ? `：${result.notice}` : '完成'}`, { module: 'ranch', event: `ranch_${action}`, result: 'ok' });
                    }
                    raw = await loadRaw();
                    updateDeadline();
                    return true;
                }
                catch (error) {
                    // 状态或余额变化交给下一次巡查重新报价；已发出但结果未知的写入由持久账本保护。
                    const canBucketFull = action === 'useCan' && error.code === 1003002
                        && /罐头容器已(?:达到上限|满)/.test(error.errorMessage ?? error.message);
                    if (canBucketFull || ['INSUFFICIENT_BALANCE', 'RESERVE_PROTECTED', 'PENDING_CONFIRMATION', 'RANCH_OFFER_CHANGED', 'RANCH_EXCHANGE_UNAVAILABLE', 'GOODS_UNAVAILABLE', 'RANCH_STATE_CHANGED', 'RANCH_DECOR_FULL', 'RANCH_DECOR_NOT_FOUND', 'RANCH_DECOR_NO_GIFT', 'RANCH_LAB_LOCKED', 'RANCH_LAB_EXHAUSTED'].includes(error.code)) {
                        if (canBucketFull) {
                            const itemId = Number(input.itemId);
                            if (canMap.has(itemId)) {
                                const bucketId = canBucketId(itemId);
                                canBucketFullAt.set(bucketId, available(bucketId));
                            }
                        }
                        if (action === 'claimIllustrated' && error.code === 'RANCH_OFFER_CHANGED')
                            pendingBookKinds.add(input.kind);
                        completedSteps.add(step);
                        markStep(action);
                        if (canLabel)
                            logCanFeed(canLabel, `暂未执行：${error.message}`, 'skipped');
                        else
                            log('牧场', `${label} 暂未执行：${error.message}`, { module: 'ranch', event: `ranch_${action}`, result: 'skipped' });
                        return false;
                    }
                    throw error;
                }
            }
            await phase('harvest', async () => {
                if (await act('ranch_harvest', 'harvest', { all: true }))
                    completedPhases.delete('buy');
            });
            await phase('clean', () => act('ranch_clean', 'clean'));
            await phase('sell', () => act('ranch_sell', 'sell', { all: true }));
            if (isRanchMarketEnabled(auto) && marketCheckPending)
                completedPhases.delete('market-organic');
            await phase('market-organic', async () => {
                if (!isRanchMarketEnabled(getAutomation()))
                    return;
                const stockReady = MARKET_EXCHANGES.some(({ key, currencyId, minBalance }) => {
                    const stock = available(currencyId);
                    return enabled(key) && stock >= minBalance && stock > (lastMarketBalances.get(currencyId) ?? 0n);
                });
                // 折扣松果开关：到访通知会置 marketCheckPending；平常也按巡查间隔重看一次，
                // 这样折扣开始/到期都能在下一轮被感知（到期后 discounted 变 false 自动停手）。
                const discountMarketOn = enabled(RANCH_MARKET_DISCOUNT_PINECONE_KEY);
                if (!marketCheckPending && !stockReady && !discountMarketOn && marketIsOpen(lastMarketRotation))
                    return;
                checkpoint(true);
                const runId = marketRunId;
                const rawRotation = await readMarketRotation();
                let rotation = rawRotation ? marketRotation(rawRotation) : null;
                let current = null;
                if (marketIsOpen(rotation)) {
                    checkpoint(true);
                    current = await market(raw);
                }
                if (current && marketIsOpen(rotation) && current.opened && current.present && sameMarketRound(current, rotation)) {
                    // 普通两档（便便 / 松果原价也买）与「只买折扣松果」各走一遍；
                    // 同一件商品若被两个开关同时选中，靠 act 的 completedSteps 去重，不会重复兑换。
                    for (const { key, currencyId, rewardPriority, discountedOnly } of [...MARKET_EXCHANGES, DISCOUNT_PINECONE_EXCHANGE]) {
                        if (!enabled(key))
                            continue;
                        const goods = current.goods.filter((entry) => entry.available && Number(entry.price.id) === currencyId
                            && BigInt(entry.price.count) > 0n && rewardPriority.includes(Number(entry.reward.id))
                            && (!discountedOnly || entry.discounted === true));
                        goods.sort((a, b) => rewardPriority.indexOf(Number(a.reward.id)) - rewardPriority.indexOf(Number(b.reward.id)));
                        for (const good of goods) {
                            while (enabled(key) && good.remaining !== 0 && marketIsOpen(rotation)) {
                                // 折扣可能在兑换过程中失效（到期）：每买一次都重新确认折扣仍生效。
                                if (discountedOnly && good.discounted !== true)
                                    break;
                                const stock = available(currencyId);
                                const count = affordable(good, Math.min(good.remaining ?? 2147483647, 2147483647));
                                if (count < 1)
                                    break;
                                const exchanged = await act(key, 'exchange', { goodsId: good.id, count, marketRotation: rotation }, currencyId, `${runId}:${good.id}:${stock}`, Number(good.reward.id));
                                if (!exchanged)
                                    break;
                                if (good.remaining !== null)
                                    good.remaining = Math.max(0, good.remaining - count);
                            }
                        }
                    }
                }
                else if (current)
                    rotation = null;
                for (const { currencyId } of MARKET_EXCHANGES)
                    lastMarketBalances.set(currencyId, available(currencyId));
                // 旧一轮结束时保留执行期间收到的到访或到账待办。
                if (runId === marketRunId) {
                    lastMarketRotation = rotation;
                    marketCheckPending = false;
                    marketDiscountCheckedAt = Date.now();
                }
            });
            if (enabled('ranch_activate_shed')) {
                const shed = shedAwaitingActivation(raw);
                if (shed) {
                    shedCheckPending = true;
                    if (await act('ranch_activate_shed', 'activateShed', { facilityId: quantity(shed.instance_id) }))
                        shedCheckPending = false;
                }
                else if (shedNotifyAtStart === shedNotifyRevision)
                    shedCheckPending = false;
            }
            await phase('upgrade', async () => {
                if (enabled('ranch_upgrade')) {
                    for (const facility of snapshot(raw).facilities) {
                        const end = facility.upgradeEndTime < 100_000_000_000 ? facility.upgradeEndTime * 1000 : facility.upgradeEndTime;
                        if (facility.active && facility.upgradeState && (facility.upgradeState === 2 || end <= getServerTimeSec() * 1000)) {
                            await act('ranch_upgrade', 'completeUpgrade', { facilityId: facility.id });
                        }
                        else if (facility.next?.available) {
                            await act('ranch_upgrade', 'upgrade', { facilityId: facility.id }, 1007);
                        }
                    }
                }
            });
            await phase('lab', async () => {
                if (!enabled('ranch_lab_auto'))
                    return;
                const lab = require('./lab');
                const info = await lab.getLabInfo(raw);
                if (!info.active || info.remaining <= 0)
                    return;
                const plan = lab.buildLabAutoPlan(info.animals);
                const used = Number(info.freeUsed || 0) + Number(info.paidUsed || 0);
                const total = Number(info.freeTotal || 0) + Number(info.paidTotal || 0);
                for (let index = used; index < plan.length && index < total; index++) {
                    const target = plan[index];
                    if (!target)
                        break;
                    checkpoint();
                    const progressed = await act('ranch_lab_auto', 'research', { animalId: target.id }, undefined, `lab:${info.resetTimeMs}:${index}`, Number(target.shineItemId));
                    if (!progressed)
                        break;
                }
            });
            await phase('decor-place', async () => {
                if (!enabled('ranch_decor_place'))
                    return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                let remaining = panel.limit - panel.placedCount;
                if (remaining <= 0 || !panel.available.length)
                    return;
                for (const candidate of decor.sortPlaceCandidates(panel.available)) {
                    if (remaining <= 0)
                        break;
                    if (await act('ranch_decor_place', 'placeDecor', { uid: candidate.uid }))
                        remaining--;
                }
            });
            await phase('decor-gift', async () => {
                if (!enabled('ranch_decor_gift'))
                    return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                for (const entry of panel.placed.filter((row) => row.pendingGifts > 0)) {
                    await act('ranch_decor_gift', 'claimDecorReward', { slot: entry.slot });
                }
            });
            await phase('open-shiny-gift', async () => {
                if (!enabled('ranch_open_shiny_gift'))
                    return;
                // 闪耀礼包在牧场背包（scene 2），不能读农场背包；逐堆走既有 useItem 链路开箱。
                const bag = await loadBag();
                const gifts = (bag.physical_items || []).filter((row) => Number(quantity(row.id)) === SHINY_GIFT_PACK_ID && !row.is_locked && Number(quantity(row.count)) > 0);
                for (const gift of gifts) {
                    await act('ranch_open_shiny_gift', 'useItem', {
                        uid: quantity(gift.uid),
                        count: Number(quantity(gift.count)),
                    });
                }
            });
            // 成熟动物腾栏后，在补栏前核对一次。让路时保留尚未核对的图鉴。
            // 巨大图鉴没有可靠的奖励通知；定期重新报价，兼顾登录前已可领的档位。
            if (enabled('ranch_illustrated') && Date.now() >= nextBookCheckAt) {
                nextBookCheckAt = Date.now() + BOOK_CHECK_INTERVAL_MS;
                pendingBookKinds.add('normal');
                pendingBookKinds.add('giant');
            }
            for (const kind of ['normal', 'giant']) {
                if (!enabled('ranch_illustrated') || !pendingBookKinds.delete(kind))
                    continue;
                completedSteps.delete(`claimIllustrated:${JSON.stringify({ kind })}`);
                try {
                    await act('ranch_illustrated', 'claimIllustrated', { kind });
                }
                catch (cause) {
                    if (cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN')
                        pendingBookKinds.delete(kind);
                    else
                        pendingBookKinds.add(kind);
                    throw cause;
                }
            }
            if (enabled('ranch_buy')) {
                const bagFirst = auto.ranch_strategy === 'bag_priority';
                const pens = raw.cells.facilities.filter((f) => f.state === 1 && f.ranch?.animal_count < f.ranch?.capacity);
                const vacancies = (id) => {
                    const ranch = raw.cells.facilities.find((f) => quantity(f.instance_id) === id)?.ranch;
                    return ranch ? Math.max(0, ranch.capacity - ranch.animal_count) : 0;
                };
                async function placeCubs(pen, animalId) {
                    const ranchId = quantity(pen.instance_id);
                    const isCoop = pen.ranch.husbandry_type === 1;
                    const ordered = isCoop ? auto.ranch_coop_cub_priority : auto.ranch_shed_cub_priority;
                    const ranks = new Map(ordered.map((id, index) => [id, index]));
                    const stock = inventory(raw).filter((item) => !item.locked && item.animalId && BigInt(item.count) > 0n
                        && cubMap.get(item.id).husbandry_type === (isCoop ? '窝' : '棚') && (bagFirst || item.animalId === animalId));
                    stock.sort((a, b) => (bagFirst ? (ranks.get(a.id) ?? ordered.length) - (ranks.get(b.id) ?? ordered.length) : 0)
                        || b.animalId - a.animalId || a.id - b.id);
                    for (const item of stock) {
                        const room = BigInt(vacancies(ranchId));
                        if (room === 0n)
                            break;
                        const usable = available(item.id);
                        const count = Number(room < usable ? room : usable);
                        // 库存和空位重新确认后才能续放；已有未决操作时不转去购买同一栏位。
                        if (count > 0 && !await act('ranch_buy', 'place', { ranchId, itemId: item.id, count }, undefined, `${usable}:${room}`))
                            return false;
                    }
                    return true;
                }
                // 续跑也按最新空位放养。先处理两种设施的背包库存，之后才读取购买备选。
                const purchasePens = [];
                for (const pen of pens) {
                    if ((!bagFirst || await placeCubs(pen)) && vacancies(quantity(pen.instance_id)) > 0)
                        purchasePens.push(pen);
                }
                if (purchasePens.length)
                    await phase('buy', async () => {
                        checkpoint();
                        const shop = await catalog(raw, 5);
                        for (const pen of purchasePens) {
                            const selected = selectAnimal(shop.goods, auto, pen.ranch.husbandry_type);
                            if (!selected || !bagFirst && !await placeCubs(pen, selected.animal.id))
                                continue;
                            const id = quantity(pen.instance_id);
                            const count = affordable(selected, Math.min(vacancies(id), selected.maxCount, selected.remaining ?? Infinity));
                            if (count > 0)
                                await act('ranch_buy', 'buy', { shopId: 5, goodsId: selected.id, count, autoPlace: true }, 1007, `${id}:${available(1007)}`);
                        }
                    });
            }
            await phase('grass', async () => {
                if (enabled('ranch_grass')) {
                    for (const original of raw.cells.facilities.filter((f) => f.state === 1 && f.feed_machine)) {
                        const id = quantity(original.instance_id);
                        let room = original.capacity - original.feed_machine.feed_count;
                        if (room <= 0 || original.feed_machine.feed_count * 100 > original.capacity * auto.ranch_grass_threshold_percent)
                            continue;
                        let stock = Math.max(0, Number(available(7001)));
                        if (stock < room && enabled('ranch_grass_buy')) {
                            const shop = await catalog(raw, 6);
                            const good = shop.goods.find((g) => g.available && g.reward.id === 7001 && g.reward.count === '1' && g.price.id === 1007 && BigInt(g.price.count) > 0n);
                            if (good) {
                                while (stock < room) {
                                    const count = affordable(good, Math.min(room - stock, good.maxCount, good.remaining ?? Infinity));
                                    // 按已到账库存区分限购批次，续跑时重新读取缺额，沿用农场到期让路。
                                    if (count <= 0 || !await act('ranch_grass_buy', 'buy', { shopId: 6, goodsId: good.id, count }, 1007, `${id}:${stock}`))
                                        break;
                                    if (good.remaining !== null)
                                        good.remaining -= count;
                                    const current = raw.cells.facilities.find((f) => quantity(f.instance_id) === id);
                                    room = current.capacity - current.feed_machine.feed_count;
                                    stock = Math.max(0, Number(available(7001)));
                                }
                            }
                        }
                        const count = Math.min(room, Number(available(7001)));
                        if (count > 0)
                            await act('ranch_grass', 'addGrass', { facilityId: id, count });
                    }
                }
            });
            await phase('cans', async () => {
                if (enabled('ranch_fill_cans')) {
                    for (const item of inventory(raw).filter((item) => item.can && !item.locked)) {
                        const bucketId = canBucketId(Number(item.id));
                        const bucketRemaining = available(bucketId);
                        const fullAt = canBucketFullAt.get(bucketId);
                        // 桶满记忆：记满后若剩余秒数还没被喂养消耗下来，跳过该桶；已下降则解除记忆允许重试。
                        if (fullAt !== undefined) {
                            if (bucketRemaining >= fullAt)
                                continue;
                            canBucketFullAt.delete(bucketId);
                        }
                        const count = Number(BigInt(item.count) < available(item.id) ? BigInt(item.count) : available(item.id));
                        if (count > 0)
                            await act('ranch_fill_cans', 'useCan', { uid: item.uid, count, itemId: item.id });
                    }
                }
            });
            await phase('feed-normal', async () => {
                if (!enabled('ranch_feed_normal'))
                    return;
                const normalStage = getAutomation().ranch_feed_normal_stage;
                if (available(7003) <= 0n) {
                    logCanFeed(normalStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_normal', 'feed', { all: true, bucketType: 2 });
            });
            await phase('feed-organic', async () => {
                if (!enabled('ranch_feed_organic'))
                    return;
                if (available(7004) <= 0n) {
                    logCanFeed('有机罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_organic', 'feed', { all: true, bucketType: 1 });
            });
            async function claimDailyRewards() {
                if (cycleChanged && !completedPhases.has('tasks'))
                    daily.markTasksChanged();
                await phase('tasks', async () => { if (enabled('ranch_task') && due(daily.getTaskRoutineState())) {
                    checkpoint();
                    await daily.claimTasks();
                    markStep();
                } });
                await phase('share', async () => { if (enabled('ranch_share') && due(daily.getShareRoutineState())) {
                    checkpoint();
                    await daily.claimShare();
                    markStep();
                } });
                await phase('benefit', async () => { if (enabled('ranch_daily_benefit') && due(daily.getBenefitRoutineState())) {
                    checkpoint();
                    await daily.claimBenefit();
                    markStep();
                } });
            }
            // 大名单会跨多个切片，到期的每日奖励在继续巡查前先执行。
            if (pendingFriend || friendVisits > 0)
                await claimDailyRewards();
            await phase('friends', async () => {
                if (Object.keys(FRIEND_CONTROLS).some(canInteract)) {
                    checkpoint();
                    patrolFriends ??= await (0, friend_roster_1.getRanchFriendList)(completedBatch => {
                        if (completedBatch)
                            markStep();
                        checkpoint();
                    });
                    const blacklist = new Set(getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID));
                    const friends = patrolFriends.filter(friend => !blacklist.has(friend.gid));
                    if (!friends.length)
                        return;
                    const hasBulkWork = canInteract('steal') || canInteract('produceFriend') || canInteract('cleanFriend');
                    const times = hasBulkWork ? {} : await interactions.getInteractionTimes();
                    const wanted = (action) => canInteract(action) && times[action] !== 0;
                    const statusDecides = () => !wanted('stroke') && !wanted('putMosquito');
                    if (Object.keys(FRIEND_CONTROLS).some(wanted)) {
                        // 沿用本轮巡查，每轮最多拜访三位，避免长期占用农牧场共用连接。
                        for (let scanned = 0; scanned < friends.length && friendVisits < Math.min(3, friends.length)
                            && Object.keys(FRIEND_CONTROLS).some(wanted); scanned++, nextFriendIndex++) {
                            checkpoint();
                            const friend = (pendingFriend && friends.find(row => String(row.gid) === pendingFriend?.gid)) || friends[nextFriendIndex % friends.length];
                            const gid = String(friend.gid);
                            const canVisit = () => !getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID).includes(friend.gid);
                            if (!canVisit() || (friendRetryAt.get(friend.gid) ?? 0) > Date.now()) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid && statusDecides() && !patrolStatusRefresh.rejected
                                && !patrolStatusRefresh.attempted.has(friend.gid) && Date.now() - friend.statusAtMs > FRIEND_STATUS_FRESH_MS) {
                                if (Date.now() - patrolStatusRefresh.lastAt < 1000)
                                    await randomDelay(500, 1000);
                                checkpoint(true);
                                try {
                                    const queried = await (0, friend_roster_1.refreshRanchFriendStatus)(friends, nextFriendIndex % friends.length);
                                    for (const id of queried)
                                        patrolStatusRefresh.attempted.add(id);
                                }
                                catch (error) {
                                    if (error.name !== 'GatewayError')
                                        throw error;
                                    patrolStatusRefresh.rejected = true;
                                    log('牧场', `好友状态刷新失败，本轮进门核对：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                                patrolStatusRefresh.lastAt = Date.now();
                                markStep();
                                checkpoint();
                            }
                            if (!canVisit() || (pendingFriend?.gid !== gid && statusDecides() && Date.now() - friend.statusAtMs <= FRIEND_STATUS_FRESH_MS
                                && !(wanted('steal') && friend.canSteal) && !(wanted('produceFriend') && friend.canMidwife)
                                && !(wanted('cleanFriend') && friend.canHelp))) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid)
                                pendingFriend = { gid, progress: {} };
                            try {
                                const result = await interactions.automateFriend(friend.gid, action => wanted(action) && canVisit(), shouldYield, (outcome, nickname) => {
                                    const confirmed = outcome.status === 'confirmed';
                                    if (confirmed)
                                        daily.markTasksChanged();
                                    ownRecheckUsed = false;
                                    log('牧场', `${nickname || friend.name}：${outcome.notice}`, {
                                        module: 'ranch', event: `ranch_${outcome.action}`, result: confirmed ? 'ok' : 'skipped',
                                        // 供 QQ 机器人推送补好友头像/名字（偷取、清理、助产、抚摸、放蚊子共用）
                                        friendGid: friend.gid, friendName: nickname || friend.name,
                                        // 清理好友牧场：蚊子/污物拆分，推送里显示成 🦟×n 💩×n
                                        hazardMosquito: outcome.hazardCounts ? outcome.hazardCounts.mosquito : undefined,
                                        hazardDirt: outcome.hazardCounts ? outcome.hazardCounts.dirt : undefined,
                                    });
                                }, pendingFriend.progress);
                                Object.assign(times, result.times);
                                if (result.yielded) {
                                    throw Object.assign(new Error('牧场好友巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                                }
                                friendRetryAt.delete(friend.gid);
                                markStep();
                            }
                            catch (error) {
                                if (error.name !== 'GatewayError' || error.serviceName !== 'gamepb.visitpb.VisitService'
                                    || error.methodName !== 'EnterHomestead')
                                    throw error;
                                markStep();
                                friendRetryAt.set(friend.gid, Date.now() + FRIEND_ENTRY_RETRY_MS);
                                // 仅在服务端明确给出非好友原因时请求主进程持久化。
                                const nonFriend = error.code === 1002002 && /不是(?:你的)?好友|非好友|(?:没有|不存在)好友关系|\bnot (?:a |your )?friend\b/i.test(error.errorMessage);
                                if (!nonFriend || !(0, gid_manager_1.postToMaster)({ type: 'ranch_friend_blacklist_add', gid: friend.gid, friendName: friend.name })) {
                                    log('牧场', `暂不能拜访 ${friend.name}：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                            }
                            pendingFriend = null;
                            friendVisits++;
                        }
                    }
                }
            });
            await claimDailyRewards();
            lastCycleEndAt = Date.now();
            const bookDue = enabled('ranch_illustrated') && pendingBookKinds.size > 0;
            const shedDue = enabled('ranch_activate_shed') && shedCheckPending && shedNotifyAtStart !== shedNotifyRevision;
            const nextRoutine = Math.min(nextCheckAt, nextActionAt, enabled('ranch_illustrated') ? nextBookCheckAt : Infinity, cycleChanged ? lastCycleEndAt + 30_000 : Infinity);
            nextCheckAt = Math.max(lastCycleEndAt + SCENE_REENTRY_MS, bookDue || shedDue ? lastCycleEndAt : nextRoutine);
            retryAt = 0;
            resetCycle();
        });
    }
    catch (error) {
        if (error.code === 'RANCH_PATROL_YIELD') {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        resetCycle(pendingFriend !== null);
        if (error.code === 'RANCH_AUTOMATION_DISABLED')
            return;
        nextCheckAt = Date.now() + Math.max(auto.ranch_check_minutes, 10) * 60_000;
        retryAt = nextCheckAt;
        log('牧场', `日常牧场巡查失败：${error.message}`, { module: 'ranch', event: 'ranch_automation', result: 'error' });
    }
}
module.exports = {
    run, getRoutineState, selectAnimal, requestMarketCheck, noteMarketVisit, noteBookReward, noteRanchFacilities, canBucketId,
    resetSchedule: () => {
        requestMarketCheck();
        nextCheckAt = 0;
        lastMarketRotation = null;
        lastMarketBalances.clear();
        marketDiscountCheckedAt = 0;
        friendRetryAt.clear();
        canBucketFullAt.clear();
        shedCheckPending = true;
        nextBookCheckAt = 0;
        shedNotifyRevision++;
        retryAt = 0;
        resetCycle();
    },
};
//# sourceMappingURL=automation.js.map