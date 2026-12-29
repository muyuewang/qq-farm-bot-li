/**
 * QQ 餐厅日常自动化（基于官方 restaurantpb / taskpb / itempb 协议）。
 * 默认关闭；开启后每 30 分钟一轮，走全局 automation-lock。
 * 日志降噪原则：只有「实际发生动作」或「首次出现异常」才写单步日志；
 * 无可领奖励的通知轮次完全静默，避免任务通知把日志刷屏。
 */

export {};

const DEFAULT_INTERVAL_MS = 30 * 60_000;
const INITIAL_DELAY_MS = 30_000;
const CLAIM_PASS_MIN_INTERVAL_MS = 60_000;
const RESEARCH_PER_ROUND = 2;
const STUDY_ATTEMPT_COOLDOWN_MS = 30 * 60_000;
let lastStudyAttemptAt = 0;
let lastSkipDay = '';
let lastSkipReason = '';
let claimDebounceTimer: any = null;
let notifyHooksInstalled = false;
let lastClaimPassAt = 0;
const errorLogDays = new Map<string, string>();

interface StepOutcome { detail: string, changed: boolean }
const keep = (detail: string): StepOutcome => ({ detail, changed: true });
const quiet = (detail: string): StepOutcome => ({ detail, changed: false });

function isEnabled(automation: any): boolean {
    return automation?.restaurant_auto_enabled === true;
}

function todayKey(): string {
    const { getServerTimeSec } = require('../utils/utils');
    return new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

function logEvent(event: string, message: string, result: 'ok' | 'skip' | 'error' = 'ok', extra: Record<string, any> = {}): void {
    try {
        const { log } = require('../utils/utils');
        log('餐厅', message, { module: 'restaurant', event, result, ...extra });
    } catch { /* 日志失败不影响自动化 */ }
}

function skipOnce(reason: string, message: string): void {
    const day = todayKey();
    if (day === lastSkipDay && reason === lastSkipReason) return;
    lastSkipDay = day;
    lastSkipReason = reason;
    logEvent('restaurant_auto', message, 'skip', { reason });
}

/** 同一异常签名当天只记录一次，避免已知协议限制每 30 分钟重复报错。 */
function logErrorOnce(signature: string, event: string, message: string): void {
    const day = todayKey();
    if (errorLogDays.get(signature) === day) return;
    errorLogDays.set(signature, day);
    logEvent(event, message, 'error', { signature });
}

function errorSignature(cause: any): string {
    const text = String(cause?.message || cause || '执行失败');
    const code = text.match(/code=(\d+)/);
    return code ? `code=${code[1]}` : text.slice(0, 80);
}

/** 领取每日任务 / 成长任务 / 活跃度每日礼包（官方 TaskService.TaskInfo 的 actives 也在此列）。 */
async function claimTasksAndActives(): Promise<{ detail: string, count: number }> {
    const { operateRestaurant } = require('./restaurant');
    const { getRestaurantTasksLive } = require('./restaurant/state');
    const live = await getRestaurantTasksLive();
    const claimable = [
        ...(live.dailyTasks || []),
        ...(live.growthTasks || []),
        ...(live.otherTasks || []),
    ].filter((t: any) => t.canClaim).slice(0, 30);
    let done = 0;
    for (const task of claimable) {
        const result = await operateRestaurant('claimTask', { taskId: task.id });
        if (result?.completed > 0) done += 1;
    }
    let activeDone = 0;
    for (const active of live.actives || []) {
        const pointIds = (active.rewards || [])
            .filter((r: any) => Number(r.status) === 2)
            .map((r: any) => Number(r.pointId))
            .filter((id: number) => Number.isSafeInteger(id) && id > 0);
        if (!pointIds.length) continue;
        const result = await operateRestaurant('claimDailyReward', { type: Number(active.type), pointIds });
        if (result?.completed > 0) activeDone += pointIds.length;
    }
    const count = done + activeDone;
    return {
        count,
        detail: count ? `领取 ${done} 项任务奖励、${activeDone} 档每日礼包` : '暂无可领取的任务与每日礼包',
    };
}

/** 领取开业大吉 / 爆单计划当前可领的活动奖励。 */
async function claimActivityRewards(): Promise<{ detail: string, count: number }> {
    const { getRestaurantState: getState, operateRestaurant } = require('./restaurant');
    const activityState = await getState('opening');
    let done = 0;
    if (activityState.opening?.claimableTaskCount || activityState.opening?.claimableTierCount) {
        const r = await operateRestaurant('claimOpeningAll', {});
        done += Number(r?.completed || 0);
    }
    if (activityState.battlePass?.claimableCount) {
        const r = await operateRestaurant('claimBattlePassAll', {});
        done += Number(r?.completed || 0);
    }
    return {
        count: done,
        detail: done ? `领取 ${done} 项活动奖励` : '暂无可领取的活动奖励',
    };
}

function mallFreeSwitch(auto: any, key: 'restaurant_auto_mall_daily_welfare' | 'restaurant_auto_mall_opening_share'): boolean {
    return auto[key] !== undefined ? auto[key] === true : auto.restaurant_auto_mall_free !== false;
}

/** 自动领取商城「每日福利」「开业分享」：开业分享在服务端置为可领取（share_status=2）后立即 Purchase。 */
async function claimMallFreeBenefits(auto: any): Promise<{ detail: string, count: number }> {
    const { rpc, inScene } = require('./restaurant/transport');
    const model = require('./restaurant/model');
    const { operateRestaurant } = require('./restaurant');
    const dailyEnabled = mallFreeSwitch(auto, 'restaurant_auto_mall_daily_welfare');
    const shareEnabled = mallFreeSwitch(auto, 'restaurant_auto_mall_opening_share');
    if (!dailyEnabled && !shareEnabled) return { count: 0, detail: '商城每日福利与开业分享自动领取均已关闭' };
    const targets = await inScene(async () => {
        let profilesReply: any = null;
        try {
            profilesReply = await rpc('mallProfiles', { global_scene_id: 3 });
        } catch { /* 旧版可只尝试餐厅固定商城页签 */ }
        const profiles = model.mapMallProfiles(profilesReply);
        const seen = new Set<number>();
        const list: Array<{ product: any, slotType: number }> = [];
        for (const profile of profiles) {
            const slotType = Number(profile.slotType || 0);
            if (!slotType || seen.has(slotType)) continue;
            seen.add(slotType);
            let reply: any;
            try {
                reply = await rpc('mallList', {
                    slot_type: slotType, is_manual_open: true, global_scene_id: 3,
                });
            } catch (cause: any) {
                logErrorOnce(`mall-list:${slotType}:${errorSignature(cause)}`, 'restaurant_auto_mall_free',
                    `餐厅商城「${profile.name || slotType}」读取失败：${cause?.message || cause}`);
                continue;
            }
            const products = model.mapMallList(reply, slotType).products || [];
            for (const product of products) {
                if (!product.isFree) continue;
                const isDaily = product.productId === 4001 || /每日福利/.test(product.name || '');
                const isShare = product.productId === 4002 || /开业分享/.test(product.name || '');
                if (!isDaily && !isShare) continue;
                if (product.canBuy && ((isDaily && dailyEnabled) || (isShare && shareEnabled))) {
                    list.push({ product, slotType });
                    continue;
                }
                // 官方 ShareFreeCountNotify 带 invitee_gid：开业分享须真实分享并被好友打开后，
                // 服务端才会把 share_status 从 1(待分享) 置为 2(可领取)。不伪造上报，进入待领取状态即可。
                if (isShare && shareEnabled && product.share?.shareOnly && Number(product.share.status) === 1) {
                    skipOnce('mall-share-wait-real', '开业分享需真实分享并被好友打开后才会变为可领取，自动化将在可领取时立即领取');
                }
            }
        }
        return list;
    });
    let done = 0;
    const names: string[] = [];
    for (const { product, slotType } of targets) {
        try {
            const r = await operateRestaurant('buyMallGoods', { goodsId: product.productId, slotType });
            if (Number(r?.completed || 0) > 0) {
                done += 1;
                names.push(product.name);
            }
        } catch (cause: any) {
            logErrorOnce(`mall-buy:${product.productId}:${errorSignature(cause)}`, 'restaurant_auto_mall_free',
                `领取商城免费福利「${product.name}」失败：${cause?.message || cause}`);
        }
    }
    if (done) logEvent('restaurant_auto_mall_free', `自动领取商城免费福利 ${done} 项：${names.join('、')}`, 'ok');
    return {
        count: done,
        detail: done ? `领取商城免费福利 ${done} 项：${names.join('、')}` : '商城暂无可领取的免费福利',
    };
}

/** 餐厅商城分类：8=礼包商店、9=限时商店。服务端会轮换同一 slot 的上架内容，因此按 slot 分别配置。 */
const TAKEOUT_MALL_SLOTS = { gift: 8, limited: 9 } as const;
/** 外购买单所用货币：厨神券（点券）与钻石。 */
const TAKEOUT_CURRENCY_VOUCHER = 1036;
const TAKEOUT_CURRENCY_DIAMOND = 1004;
/** 外卖道具：80041 小份 / 80042 中份 / 80043 大份。 */
const TAKEOUT_ITEM_IDS = [80041, 80042, 80043];
/** 限时商店里厨神券能买到的商品是大麦（6021），并不是外卖。 */
const BARLEY_ITEM_ID = 6021;
/** 餐厅摆花类装饰道具：大麦 / 满堂红 / 彩蝶迎宾。 */
const RESTAURANT_DECOR_ITEM_IDS = [6021, 6022, 6023];

interface TakeoutBuyTarget {
    slotType: number;
    currency: number;
    count: number;
    /** 目标奖励道具 ID；商品奖励里命中其一才算这一路要买的商品。 */
    itemIds: number[];
    /** 日志里这一路的名称。 */
    label: string;
    /** true 时忽略份数设置，按商品限购上限买满（如大麦每日限购 2 个）。 */
    buyToLimit?: boolean;
}

function clampTakeoutCount(value: unknown): number {
    return Math.max(1, Math.min(20, Math.floor(Number(value)) || 1));
}

/**
 * 生成外卖自动购买目标：礼包商店 / 限时商店各自区分厨神券与钻石。
 * 兼容旧版单一开关：未显式设置新开关时沿用 restaurant_auto_buy_takeout。
 *
 * 按「价格货币 + 奖励道具」判定目标商品，不依赖商品名：
 *   礼包商店 · 厨神券 → 10份小份外卖（80041×10）
 *   礼包商店 · 钻石   → 小 / 中 / 大份外卖（各 ×1）
 *   限时商店 · 厨神券 → 大麦（6021），限时商店没有厨神券外卖
 *   限时商店 · 钻石   → 20份 / 40份小份外卖
 */
function takeoutBuyOptions(auto: any): TakeoutBuyTarget[] {
    const legacy = auto.restaurant_auto_buy_takeout === true;
    const fallbackCount = clampTakeoutCount(auto.restaurant_auto_buy_takeout_count);
    const targets: TakeoutBuyTarget[] = [];
    const push = (
        slotType: number,
        currency: number,
        enabledKey: string,
        countKey: string,
        itemIds: number[],
        label: string,
        buyToLimit = false,
    ) => {
        const enabled = auto[enabledKey] !== undefined ? auto[enabledKey] === true : legacy;
        if (!enabled) return;
        targets.push({
            slotType,
            currency,
            // buyToLimit 的目标按限购上限买满，份数设置不生效。
            count: buyToLimit ? 1 : clampTakeoutCount(auto[countKey] ?? fallbackCount),
            itemIds,
            label,
            buyToLimit,
        });
    };
    // 礼包商店：厨神券买「10份小份外卖」，钻石买小 / 中 / 大份外卖。
    push(TAKEOUT_MALL_SLOTS.gift, TAKEOUT_CURRENCY_VOUCHER, 'restaurant_auto_buy_takeout_voucher', 'restaurant_auto_buy_takeout_voucher_count', TAKEOUT_ITEM_IDS, '礼包商店厨神券外卖');
    push(TAKEOUT_MALL_SLOTS.gift, TAKEOUT_CURRENCY_DIAMOND, 'restaurant_auto_buy_takeout_diamond', 'restaurant_auto_buy_takeout_diamond_count', TAKEOUT_ITEM_IDS, '礼包商店钻石外卖');
    // 限时商店：厨神券只能买大麦（每日限购 2 个），按限购上限买满，不需要份数设置。
    push(TAKEOUT_MALL_SLOTS.limited, TAKEOUT_CURRENCY_VOUCHER, 'restaurant_auto_buy_takeout_limited_voucher', '', [BARLEY_ITEM_ID], '限时商店厨神券大麦', true);
    // 限时商店钻石路买「20份 / 40份小份外卖」等包装商品。
    push(TAKEOUT_MALL_SLOTS.limited, TAKEOUT_CURRENCY_DIAMOND, 'restaurant_auto_buy_takeout_limited_diamond', 'restaurant_auto_buy_takeout_limited_diamond_count', TAKEOUT_ITEM_IDS, '限时商店钻石外卖');
    return targets;
}

function takeoutSlotName(slotType: number): string {
    return slotType === TAKEOUT_MALL_SLOTS.limited ? '限时商店' : '礼包商店';
}

function takeoutCurrencyName(currency: number): string {
    return currency === TAKEOUT_CURRENCY_VOUCHER ? '厨神券' : '钻石';
}

async function autoBuyTakeout(auto: any, snapshot?: any): Promise<StepOutcome> {
    const targets = takeoutBuyOptions(auto);
    if (!targets.length) return quiet('自动购买外卖未开启');
    const { rpc, inScene } = require('./restaurant/transport');
    const model = require('./restaurant/model');
    const { operateRestaurant } = require('./restaurant');

    // 货币余额快照：余额不足的商品直接跳过，不再发起注定失败的请求。
    const balances = new Map<number, number>();
    for (const item of snapshot?.bag?.allItems || []) {
        const id = Number(item?.itemId || 0);
        if (id > 0) balances.set(id, Number(item?.count || 0));
    }

    const bySlot = new Map<number, TakeoutBuyTarget[]>();
    for (const target of targets) {
        const group = bySlot.get(target.slotType) || [];
        group.push(target);
        bySlot.set(target.slotType, group);
    }

    const bought: string[] = [];
    const skipped: string[] = [];
    for (const [slotType, group] of bySlot) {
        let products: any[] = [];
        try {
            products = await inScene(async () => {
                const reply = await rpc('mallList', { slot_type: slotType, is_manual_open: true, global_scene_id: 3 });
                return model.mapMallList(reply, slotType, balances).products || [];
            });
        } catch (cause: any) {
            skipped.push(`${takeoutSlotName(slotType)}读取失败：${cause?.message || cause}`);
            continue;
        }
        for (const { currency, count, itemIds, label, buyToLimit } of group) {
            // 按「价格货币 + 奖励道具」筛目标商品：限时商店的厨神券只买大麦，钻石才买外卖。
            const candidates = products.filter((p: any) => Number(p.price?.itemId) === currency
                && (p.rewards || []).some((r: any) => itemIds.includes(Number(r.itemId))));
            if (!candidates.length) {
                skipped.push(`${label}：${takeoutSlotName(slotType)}暂无${takeoutCurrencyName(currency)}可买商品`);
                continue;
            }
            const sellable = candidates.filter((p: any) => p.canBuy);
            for (const product of candidates) {
                if (!product.canBuy) {
                    skipped.push(`${product.name}：${product.unavailableReason || '不可购买'}`);
                }
            }
            for (const product of sellable) {
                // 买满限购（如大麦每日限购 2 个）时忽略份数设置，按剩余可购数量来。
                const limit = Number(product.remaining);
                const times = buyToLimit && Number.isSafeInteger(limit) && limit > 0 ? limit : count;
                for (let i = 0; i < times; i++) {
                    try {
                        const r = await operateRestaurant('buyMallGoods', { goodsId: product.productId, slotType, count: 1 });
                        if (Number(r?.completed || 0) <= 0) break;
                        bought.push(`${product.name}×1`);
                        logEvent('restaurant_auto_buy_takeout', `${label}：已购买 ${product.name} ×1（消耗 ${product.price?.name || '货币'} ${product.price?.count || 0}）`, 'ok');
                    } catch (cause: any) {
                        const code = String(cause?.code || '');
                        const msg = String(cause?.message || cause || '');
                        // 「暂不可购买 / 已达限购 / 已下架」是服务端给出的预期状态，静默跳过，不记错误日志。
                        if (code.includes('RESTAURANT_MALL_UNAVAILABLE')
                            || code.includes('RESTAURANT_MALL_LIMIT')
                            || code.includes('RESTAURANT_MALL_PRODUCT_NOT_FOUND')) {
                            skipped.push(`${product.name}：${msg}`);
                            break;
                        }
                        logErrorOnce(`buy-takeout:${product.productId}:${errorSignature(cause)}`, 'restaurant_auto_buy_takeout',
                            `${label}购买「${product.name}」失败：${msg}`);
                        break;
                    }
                }
            }
        }
    }
    if (bought.length) {
        const extra = skipped.length ? `（跳过 ${skipped.length} 项：${skipped.join('；')}）` : '';
        return keep(`自动购买外卖 ${bought.length} 笔：${bought.join('、')}${extra}`);
    }
    return quiet(skipped.length ? `外卖未购买：${skipped.join('；')}` : '外卖当前均不可购买或余额不足');
}

/** 仓库有外卖道具时自动使用（默认关闭，按大份→中份→小份）。 */
async function autoUseTakeoutItems(snapshot: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    const items = (snapshot.bag?.allItems || [])
        .filter((it: any) => [80043, 80042, 80041].includes(it.itemId) && it.canUse && Number(it.realCount ?? it.count) > 0);
    if (!items.length) return quiet('仓库没有可使用外卖道具');
    const used: string[] = [];
    for (const item of items.slice(0, 3)) {
        try {
            const r = await operateRestaurant('useItem', { itemId: item.itemId, count: 1 });
            if (Number(r?.completed || 0) > 0) used.push(item.name);
        } catch (cause: any) {
            logErrorOnce(`use-takeout:${item.itemId}:${errorSignature(cause)}`, 'restaurant_auto_use_items',
                `自动使用外卖道具「${item.name}」失败：${cause?.message || cause}`);
            break;
        }
    }
    return used.length ? keep(`自动使用外卖道具：${used.join('、')}`) : quiet('外卖道具暂未使用成功');
}

/**
 * 仓库有餐厅摆花类装饰道具时自动使用（默认关闭）。
 * 大麦 6021 / 满堂红 6022 / 彩蝶迎宾 6023：摆在自己或好友餐厅可提升亲密度。
 * 与外卖道具分开控制，避免误用充值类道具。
 */
async function autoUseDecorItems(snapshot: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    const items = (snapshot.bag?.allItems || [])
        .filter((it: any) => RESTAURANT_DECOR_ITEM_IDS.includes(it.itemId) && it.canUse && Number(it.realCount ?? it.count) > 0);
    if (!items.length) return quiet('仓库没有可使用的餐厅装饰道具');
    const used: string[] = [];
    for (const item of items.slice(0, 3)) {
        try {
            const r = await operateRestaurant('useItem', { itemId: item.itemId, count: 1 });
            if (Number(r?.completed || 0) > 0) used.push(item.name);
        } catch (cause: any) {
            const code = String(cause?.code || '');
            const msg = String(cause?.message || cause || '');
            // 「摆放次数用尽 / 位置已满」是预期状态，静默跳过，不记错误日志。
            if (code.includes('RESTAURANT_ITEM_USE_UNCONFIRMED')
                || /次数|容量|已满|不足|不够/.test(msg)) {
                break;
            }
            logErrorOnce(`use-decor:${item.itemId}:${errorSignature(cause)}`, 'restaurant_auto_use_decor',
                `自动使用餐厅装饰道具「${item.name}」失败：${msg}`);
            break;
        }
    }
    return used.length ? keep(`自动摆放餐厅装饰：${used.join('、')}`) : quiet('餐厅装饰道具暂未摆放成功');
}

/** 仅领取当下可领奖励的轻量轮次：由餐厅场景任务/活动变更通知与策略保存触发，不必等 30 分钟定时。 */
async function runRestaurantClaimPass(): Promise<any> {
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const auto = getAutomation() || {};
    if (!isEnabled(auto)) return { skipped: 'disabled' };
    if (auto.restaurant_auto_task !== true
        && auto.restaurant_auto_activity_claim !== true
        && !mallFreeSwitch(auto, 'restaurant_auto_mall_daily_welfare')
        && !mallFreeSwitch(auto, 'restaurant_auto_mall_opening_share')) {
        return { skipped: 'claim_disabled' };
    }
    lastClaimPassAt = Date.now();
    return runExclusiveAutomationTask('restaurant_automation', async () => {
        const details: string[] = [];
        let claimed = 0;
        const execute = async (label: string, event: string, enabled: boolean, fn: () => Promise<{ detail: string, count: number }>) => {
            if (!enabled) return;
            try {
                const result = await fn();
                if (result.count > 0) {
                    claimed += result.count;
                    details.push(result.detail);
                }
            } catch (cause: any) {
                logErrorOnce(`claim:${errorSignature(cause)}`, event, `餐厅自动领取「${label}」失败：${cause?.message || cause}`);
            }
        };
        await execute('每日礼包与任务 / 成长任务', 'restaurant_auto_task', auto.restaurant_auto_task === true, claimTasksAndActives);
        await execute('餐厅活动已完成内容', 'restaurant_auto_activity', auto.restaurant_auto_activity_claim === true, claimActivityRewards);
        await execute('商城每日福利 / 开业分享', 'restaurant_auto_mall_free',
            mallFreeSwitch(auto, 'restaurant_auto_mall_daily_welfare') || mallFreeSwitch(auto, 'restaurant_auto_mall_opening_share'),
            () => claimMallFreeBenefits(auto));
        // 无可领奖励时完全不写日志，避免任务通知每几十秒刷屏。
        if (claimed > 0) {
            logEvent('restaurant_auto_task', `餐厅自动领取完成：${details.join('；')}`, 'ok', { claimed });
        }
        return { ok: true, claimed, fetchedAt: Date.now() };
    });
}

function scheduleRestaurantClaimPass(delayMs = 1200): void {
    if (claimDebounceTimer) clearTimeout(claimDebounceTimer);
    claimDebounceTimer = setTimeout(() => {
        claimDebounceTimer = null;
        if (Date.now() - lastClaimPassAt < CLAIM_PASS_MIN_INTERVAL_MS) return;
        runRestaurantClaimPass().catch((cause: any) => {
            logErrorOnce(`pass:${errorSignature(cause)}`, 'restaurant_auto', `餐厅自动领取异常：${cause?.message || cause}`);
        });
    }, delayMs);
}

function hasClaimableTaskNotify(taskInfo: any): boolean {
    const info = taskInfo?.task_info || taskInfo;
    if (!info) return false;
    const entries = [
        ...(info.growth_tasks || []),
        ...(info.daily_tasks || []),
        ...(info.tasks || []),
    ];
    if (entries.some((e: any) => {
        const target = Number(e.total_progress ?? e.target);
        return !!e.is_unlocked && !e.is_claimed && target > 0 && Number(e.progress) >= target;
    })) return true;
    return (info.actives || []).some((a: any) => (a.rewards || []).some((r: any) => Number(r.status) === 2));
}

/** 监听餐厅场景的任务/活动变更通知，出现可领取奖励时立即触发自动领取（有最小间隔保护）。 */
function installRestaurantClaimNotifier(): void {
    if (notifyHooksInstalled) return;
    notifyHooksInstalled = true;
    const { networkEvents } = require('../utils/network');
    const { getAutomation } = require('../models/store');
    networkEvents.on('taskInfoNotify', (taskInfo: any, context?: { globalSceneId?: number }) => {
        if (context?.globalSceneId !== 3) return;
        if (!isEnabled(getAutomation() || {})) return;
        if (!hasClaimableTaskNotify(taskInfo)) return;
        scheduleRestaurantClaimPass(1000);
    });
    networkEvents.on('activitiesChanged', () => {
        if (!isEnabled(getAutomation() || {})) return;
        scheduleRestaurantClaimPass(1500);
    });
}

/** 自动试配 + 金币提示 + 研发：新菜优先、等级高优先、熟练度进度高优先。 */
async function autoResearchRecipes(snapshot: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    // 优先级：① 能直接研发的新菜（status=1）② 等级高的新菜 ③ 熟练度进度高→低（unmastered 的 0~3/4）。
    const sorted = (snapshot.recipes || [])
        .filter((r: any) => !r.isSide && Number(r.status) !== 2 && Number(r.status) !== 4)
        .sort((a: any, b: any) => {
            const ra = a.canResearch ? 0 : 1;
            const rb = b.canResearch ? 0 : 1;
            if (ra !== rb) return ra - rb;
            const levelDiff = Number(b.level || 0) - Number(a.level || 0);
            if (levelDiff) return levelDiff;
            const profDiff = Number(b.proficiency || 0) - Number(a.proficiency || 0);
            if (profDiff) return profDiff;
            return Number(a.recipeId || 0) - Number(b.recipeId || 0);
        });
    const candidates = sorted.filter((r: any) => r.canResearch).slice(0, RESEARCH_PER_ROUND);
    if (!candidates.length) {
        const pending = sorted.filter((r: any) => Number(r.proficiency || 0) > 0).slice(0, 3);
        return quiet(pending.length
            ? `新菜待积累熟练度（按进度高→低）：${pending.map((r: any) => `${r.name}(Lv.${r.level} ${r.proficiency}/${r.proficiencyMax || 4})`).join('、')}`
            : '暂无可研发菜谱');
    }
    const researchBusy = (snapshot.recipes || []).some((r: any) =>
        Number(r.status) === 4 || Number(r.researchRemainingSec || 0) > 0);
    const doneNames: string[] = [];
    const trialReady: string[] = [];
    let hintsUsed = 0;
    for (const recipe of candidates) {
        try {
            let ingredientIds = (recipe.trialProgress?.ingredientIds || []).map(Number).filter((id: number) => id > 0);
            if (!ingredientIds.length) {
                // 允许花金币查看提示：官方 RevealRecipe 直接返回正确食材并写入试配进度。
                const revealed = await operateRestaurant('revealRecipe', { recipeId: recipe.recipeId });
                ingredientIds = (revealed?.recipeHint?.ingredientIds || []).map(Number).filter((id: number) => id > 0);
                if (!ingredientIds.length) {
                    ingredientIds = ((revealed?.snapshot?.recipes || [])
                        .find((r: any) => r.recipeId === recipe.recipeId)?.trialProgress?.ingredientIds || []).map(Number);
                }
                if (ingredientIds.length) hintsUsed += 1;
            }
            if (!ingredientIds.length) continue;
            const trial = await operateRestaurant('trial', { recipeId: recipe.recipeId, ingredientIds });
            if (!trial?.trialResult?.matched) continue;
            if (researchBusy) {
                trialReady.push(recipe.name);
                continue;
            }
            await operateRestaurant('research', { recipeId: recipe.recipeId });
            doneNames.push(`${recipe.name}(Lv.${recipe.level})`);
        } catch (cause: any) {
            logErrorOnce(`research:${recipe.recipeId}:${errorSignature(cause)}`, 'restaurant_auto_research',
                `菜谱「${recipe.name}」自动研发失败：${cause?.message || cause}`);
        }
    }
    if (doneNames.length) {
        return keep(`研发 ${doneNames.length} 道菜谱：${doneNames.join('、')}${hintsUsed ? `（金币提示 ${hintsUsed} 次）` : ''}`);
    }
    if (trialReady.length) return quiet(`已有菜品研发中，已完成试配准备：${trialReady.join('、')}`);
    return quiet('可研发菜谱暂未试配成功');
}

/** 自动更换主菜/配餐槽位为当前等级最高的已掌握菜品（幂等，同一菜品不重复上架）。 */
async function autoSelectBestDishes(snapshot: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    const model = require('./restaurant/model');
    const restaurantLevel = Number(snapshot.info?.level || 0);
    const recipes = snapshot.recipes || [];
    const recipeById = new Map<number, any>(recipes.map((r: any) => [r.recipeId, r]));
    const mastered = recipes
        .filter((r: any) => r.mastered && Number(r.level || 0) > 0 && Number(r.level || 0) <= restaurantLevel)
        .sort((a: any, b: any) => Number(b.level || 0) - Number(a.level || 0));
    const activeSlots = (snapshot.slots || []).filter((s: any) => s.active);
    const changes: string[] = [];
    for (const kind of [1, 2]) {
        const slotsOfKind = activeSlots.filter((s: any) => s.kind === kind);
        const pool = mastered.filter((r: any) => (kind === 1 ? !r.isSide : !!r.isSide));
        // 官方 ReplaceDish 只允许替换同槽类型中售价最低（同价取经验最低）的菜，每类每轮最多换一处。
        const target = slotsOfKind.slice().sort((a: any, b: any) => {
            const da = model.dishInfo(a.dishId);
            const db = model.dishInfo(b.dishId);
            return (Number(da.price || 0) - Number(db.price || 0))
                || (Number(da.exp || 0) - Number(db.exp || 0))
                || (Number(a.slotId || 0) - Number(b.slotId || 0));
        })[0];
        if (!target || !pool.length) continue;
        const current = recipeById.get(target.dishId);
        const currentLevel = current ? Number(current.level || 0) : -1;
        const assigned = new Set<number>(slotsOfKind.map((s: any) => s.dishId).filter((id: number) => id > 0));
        const best = pool.find((r: any) => !assigned.has(r.recipeId));
        if (!best || (target.dishId > 0 && currentLevel >= Number(best.level || 0))) continue;
        await operateRestaurant('replaceDish', { slotId: target.slotId, dishId: best.recipeId });
        changes.push(`槽位${target.slotId}:${target.dishName || '空'}→${best.name}(Lv.${best.level})`);
    }
    return changes.length ? keep(`换上最高等级菜品 ${changes.length} 处：${changes.join('、')}`) : quiet('各槽位已是当前最高等级菜品');
}

/** 好友餐厅巡查与互动：清理垃圾、放置互动道具，均基于官方 EnterScene / CleanTrash / UseItem。 */
async function autoPatrolFriends(snapshot: any, auto: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    const friends = (snapshot.friends || []).slice(0, 3);
    if (!friends.length) return quiet('暂无可巡查好友');
    const bagItems = snapshot.bag?.allItems || [];
    const canPlaceTrash = auto.restaurant_auto_place_items === true
        && bagItems.some((it: any) => it.itemId === 390001 && Number(it.realCount ?? it.count) > 0);
    let visited = 0;
    let interactions = 0;
    let unreachable = 0;
    for (const friend of friends) {
        const gid = String(friend.gid || '');
        if (!/^\d{1,20}$/.test(gid)) continue;
        try {
            await operateRestaurant('visitFriend', { gid });
        } catch (cause: any) {
            const msg = String(cause?.message || cause || '');
            if (msg.includes('1054003') || msg.includes('1005030') || msg.includes('餐厅未创建') || msg.includes('非双方同玩好友')) {
                unreachable += 1;
                continue;
            }
            logErrorOnce(`visit:${errorSignature(cause)}`, 'restaurant_auto_patrol',
                `巡查好友 ${friend.name || gid} 失败：${msg}`);
            continue;
        }
        visited += 1;
        if (auto.restaurant_auto_mooch === true) {
            try {
                const r = await operateRestaurant('cleanTrash', { gid });
                if (r?.completed > 0) interactions += 1;
            } catch (cause: any) {
                logErrorOnce(`visit-clean:${errorSignature(cause)}`, 'restaurant_auto_patrol',
                    `好友 ${friend.name || gid} 餐厅清理失败：${cause?.message || cause}`);
            }
        }
        if (canPlaceTrash) {
            try {
                await operateRestaurant('useItem', { itemId: 390001, hostGid: gid, count: 1 });
                interactions += 1;
            } catch (cause: any) {
                logErrorOnce(`visit-place:${errorSignature(cause)}`, 'restaurant_auto_patrol',
                    `好友 ${friend.name || gid} 餐厅放置互动道具失败：${cause?.message || cause}`);
            }
        }
    }
    if (visited > 0) return keep(`巡查 ${visited} 位好友餐厅，完成 ${interactions} 次互动`);
    if (unreachable > 0) return quiet(`好友餐厅暂不可进入（${unreachable} 位）`);
    return quiet('巡查未成功访问任何好友');
}

async function runRestaurantAutomation(automation?: any, options: { manual?: boolean } = {}): Promise<any> {
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const auto = automation && typeof automation === 'object' ? automation : (getAutomation() || {});
    if (!isEnabled(auto) && !options.manual) {
        skipOnce('disabled', '餐厅自动化开关未开启，跳过本轮');
        return { skipped: 'disabled' };
    }

    return runExclusiveAutomationTask('restaurant_automation', async () => {
        const { getRestaurantState: getState, operateRestaurant } = require('./restaurant');
        const { rpc, inScene } = require('./restaurant/transport');
        const model = require('./restaurant/model');
        let changedSteps = 0;
        let quietSteps = 0;
        let failedSteps = 0;
        let skippedSteps = 0;
        const runStep = async (
            label: string,
            event: string,
            enabled: boolean,
            fn: () => Promise<StepOutcome | string>,
        ) => {
            if (!enabled) {
                skippedSteps += 1;
                return;
            }
            try {
                const raw = await fn();
                const outcome: StepOutcome = typeof raw === 'string' ? keep(raw) : raw;
                if (!outcome || !outcome.detail) return;
                if (outcome.changed) {
                    changedSteps += 1;
                    logEvent(event, `餐厅自动化「${label}」完成：${outcome.detail}`, 'ok');
                } else {
                    quietSteps += 1;
                }
            } catch (cause: any) {
                failedSteps += 1;
                const detail = String(cause?.message || cause || '执行失败');
                logErrorOnce(`step:${event}:${errorSignature(cause)}`, event, `餐厅自动化「${label}」失败：${detail}`);
            }
        };

        let snapshot: any;
        try {
            snapshot = await getState('overview');
        } catch (cause: any) {
            const detail = String(cause?.message || cause || '读取失败');
            logErrorOnce(`snapshot:${errorSignature(cause)}`, 'restaurant_auto', `餐厅自动化读取快照失败：${detail}`);
            return { ok: false, error: detail, changedSteps, quietSteps, failedSteps: failedSteps + 1 };
        }
        if (!snapshot?.exists) {
            skipOnce('not_created', '餐厅尚未创建，餐厅自动化跳过本轮');
            return { skipped: 'not_created', changedSteps, quietSteps, failedSteps, skippedSteps };
        }

        await runStep('自动领取每日礼包与任务 / 成长任务', 'restaurant_auto_task', auto.restaurant_auto_task === true, async () => {
            const r = await claimTasksAndActives();
            return r.count > 0 ? keep(r.detail) : quiet(r.detail);
        });

        await runStep('自动领取餐厅活动已完成内容', 'restaurant_auto_activity', auto.restaurant_auto_activity_claim === true, async () => {
            const r = await claimActivityRewards();
            return r.count > 0 ? keep(r.detail) : quiet(r.detail);
        });

        await runStep('自动领取商城每日福利 / 开业分享', 'restaurant_auto_mall_free',
            mallFreeSwitch(auto, 'restaurant_auto_mall_daily_welfare') || mallFreeSwitch(auto, 'restaurant_auto_mall_opening_share'),
            async () => {
                const r = await claimMallFreeBenefits(auto);
                return r.count > 0 ? keep(r.detail) : quiet(r.detail);
            });

        const buyOpts = takeoutBuyOptions(auto);
        await runStep('自动购买厨神券 / 钻石外卖', 'restaurant_auto_buy_takeout', buyOpts.length > 0,
            () => autoBuyTakeout(auto, snapshot));

        await runStep('低库存自动补货', 'restaurant_auto_restock', auto.restaurant_auto_restock === true, async () => {
            const low = (snapshot.slots || []).filter((s: any) => s.active && s.dishId > 0 && s.maxStock > 0 && s.stock < s.maxStock);
            if (!low.length) return quiet('所有菜品库存充足');
            // 服务端 RestockDish(all=true) 会返回 1000020，直接逐槽位调用官方 RestockDish。
            let done = 0;
            for (const slot of low) {
                const count = Math.max(1, Number(slot.maxStock) - Number(slot.stock));
                await operateRestaurant('restock', { slotId: slot.slotId, count });
                done += 1;
            }
            return keep(`逐槽位补货 ${done} 个槽位`);
        });

        await runStep('自动打扫餐厅垃圾', 'restaurant_auto_clean_trash', auto.restaurant_auto_clean_trash === true, async () => {
            const trashes = snapshot.social?.trashes || [];
            if (!trashes.length) return quiet('自家没有待清理垃圾');
            const r = await operateRestaurant('cleanTrash', { gid: '' });
            return keep(`清理 ${r?.completed || trashes.length} 处垃圾`);
        });

        await runStep('自动清理好友社交物品', 'restaurant_auto_clean_social', auto.restaurant_auto_clean_social_items === true, async () => {
            const items = snapshot.social?.socialItems || [];
            if (!items.length) return quiet('没有待清理的社交物品');
            const r = await operateRestaurant('cleanSocialItems', {});
            return keep(`清理 ${r?.completed || items.length} 件社交物品`);
        });

        await runStep('仓库有外卖道具时自动使用', 'restaurant_auto_use_items', auto.restaurant_auto_use_items === true,
            () => autoUseTakeoutItems(snapshot));

        await runStep('仓库有餐厅装饰道具时自动摆放', 'restaurant_auto_use_decor', auto.restaurant_auto_use_decor === true,
            () => autoUseDecorItems(snapshot));

        await runStep('菜谱自动试配与研发（金币提示）', 'restaurant_auto_research', auto.restaurant_auto_research_recipe === true,
            () => autoResearchRecipes(snapshot));

        await runStep('自动更换最高等级可上菜菜品', 'restaurant_auto_select_dish', auto.restaurant_auto_select_dish === true,
            () => autoSelectBestDishes(snapshot));

        await runStep('偷师学完自动召回', 'restaurant_auto_recall_study', auto.restaurant_auto_recall_study === true, async () => {
            // 只召回「已完成(2)」且尚未结算的派驻；status=3 已结算不能再召回，避免每轮重复空转。
            const finished = (snapshot.studyDispatches || []).filter((d: any) => Number(d.status) === 2);
            if (!finished.length) return quiet('暂无已完成待召回偷师');
            let done = 0;
            for (const d of finished.slice(0, 3)) {
                await operateRestaurant('recallStudy', { dispatchId: d.dispatchId });
                done += 1;
            }
            return keep(`召回 ${done} 个偷师任务`);
        });

        // 只按进行中/已完成的派驻数判断是否还有偷师空位，历史已结算记录不占位。
        const activeStudy = (snapshot.studyDispatches || []).filter((d: any) => [1, 2].includes(Number(d.status)));
        await runStep('偷师等级最高的菜品', 'restaurant_auto_study',
            auto.restaurant_auto_study === true && activeStudy.length < 3 && Date.now() - lastStudyAttemptAt >= STUDY_ATTEMPT_COOLDOWN_MS,
            async () => {
                lastStudyAttemptAt = Date.now();
                const friends = (snapshot.friends || []).slice(0, 4);
                let unreachable = 0;
                for (const friend of friends) {
                    const gid = String(friend.gid || '');
                    if (!/^\d{1,20}$/.test(gid)) continue;
                    try {
                        const best = await inScene(async () => {
                            await rpc('enterFriend', { host_gid: gid, global_scene_id: 3, reason: 2 }, true);
                            try {
                                const candidates = model.mapStudyCandidates(await rpc('studyCandidates', { host_gid: gid }));
                                const sorted = (candidates || []).slice().sort((a: any, b: any) =>
                                    Number(b.level || 0) - Number(a.level || 0) || Number(b.totalProficiency || 0) - Number(a.totalProficiency || 0));
                                const chosen = sorted[0];
                                if (!chosen) return null;
                                // 派驻偷师需在对方餐厅场景内完成。
                                await operateRestaurant('dispatchStudy', { gid, recipeId: chosen.recipeId });
                                return chosen;
                            } finally {
                                try { await rpc('leaveFriend', { host_gid: gid, global_scene_id: 3 }, true); } catch { /* 忽略离开失败 */ }
                            }
                        });
                        if (best) return keep(`已在 ${friend.name || gid} 餐厅偷师「${best.dish?.name || model.dishName(best.recipeId)}」(Lv.${best.level || 0})`);
                    } catch (cause: any) {
                        const msg = String(cause?.message || cause || '');
                        if (msg.includes('1054003') || msg.includes('1005030') || msg.includes('餐厅未创建') || msg.includes('非双方同玩好友')) {
                            unreachable += 1;
                            continue;
                        }
                        logErrorOnce(`study:${errorSignature(cause)}`, 'restaurant_auto_study',
                            `在 ${friend.name || gid} 餐厅偷师失败：${msg}`);
                    }
                }
                return quiet(unreachable ? `好友餐厅暂不可进入（${unreachable} 位）` : '没有可偷师的候选菜品');
            });

        await runStep('自动雇佣最优档位员工', 'restaurant_auto_hire', auto.restaurant_auto_hire === true, async () => {
            const candidates = (snapshot.candidates || []).filter((c: any) => c.hireable);
            if (!candidates.length) return quiet('人才市场暂无可雇佣员工');
            const best = candidates.slice().sort((a: any, b: any) => Number(b.level || 0) - Number(a.level || 0))[0];
            const r = await operateRestaurant('hire', { staffCfgId: best.staffCfgId, job: best.workingJob || 2 });
            return keep(r?.notice || `已雇佣 ${best.name || best.staffCfgId}`);
        });

        await runStep('好友餐厅巡查 / 互动 / 放置互动道具', 'restaurant_auto_patrol',
            auto.restaurant_auto_patrol === true || auto.restaurant_auto_mooch === true || auto.restaurant_auto_place_items === true,
            () => autoPatrolFriends(snapshot, auto));

        const summary = `餐厅自动化本轮结束：执行 ${changedSteps} 项，无变化 ${quietSteps} 项，失败 ${failedSteps} 项，跳过 ${skippedSteps} 项`;
        logEvent('restaurant_auto', summary, failedSteps ? 'error' : 'ok',
            { completed: changedSteps, quiet: quietSteps, failed: failedSteps, skipped: skippedSteps });
        return { ok: failedSteps === 0, completed: changedSteps, quiet: quietSteps, failed: failedSteps, skipped: skippedSteps, fetchedAt: Date.now() };
    });
}

function runRestaurantTick(scheduler: any, isReady: () => boolean): Promise<void> {
    const { runExclusiveAutomationTask } = require('./automation-lock');
    if (!isReady()) {
        skipOnce('not-ready', '账号未登录或连接未就绪，餐厅自动化跳过本轮');
        return Promise.resolve();
    }
    return runExclusiveAutomationTask('restaurant_automation_tick', async () => {
        try {
            await runRestaurantAutomation();
        } catch (cause: any) {
            logErrorOnce(`tick:${errorSignature(cause)}`, 'restaurant_auto', `餐厅自动化本轮异常：${cause?.message || cause}`);
        }
    });
}

function startRestaurantTimer(scheduler: any, isReady: () => boolean): void {
    installRestaurantClaimNotifier();
    if (!scheduler) return;
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    if (!isEnabled(getAutomation() || {})) {
        scheduler.clear('restaurant_initial');
        scheduler.clear('restaurant_interval');
        return;
    }
    if (typeof scheduler.has === 'function' && scheduler.has('restaurant_interval')) return;
    scheduler.clear('restaurant_initial');
    scheduler.clear('restaurant_interval');
    scheduler.setTimeoutTask('restaurant_initial', INITIAL_DELAY_MS, () => {
        runRestaurantTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('restaurant_interval', DEFAULT_INTERVAL_MS, () => {
        runRestaurantTick(scheduler, isReady).catch(() => null);
    });
    logEvent('restaurant_auto', `餐厅自动化已挂载（间隔 ${DEFAULT_INTERVAL_MS / 60_000} 分钟，首跑 ${INITIAL_DELAY_MS / 1000} 秒）`);
}

module.exports = {
    isEnabled,
    runRestaurantAutomation,
    runRestaurantClaimPass,
    scheduleRestaurantClaimPass,
    runRestaurantTick,
    startRestaurantTimer,
    // 导出供单测覆盖：外卖自动购买的目标生成规则。
    takeoutBuyOptions,
    autoBuyTakeout,
    autoUseDecorItems,
};
