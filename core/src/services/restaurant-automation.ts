/**
 * QQ 餐厅日常自动化（基于官方 restaurantpb / taskpb / itempb 协议）。
 * 默认关闭；开启后默认每 30 分钟一轮（可调 1–60 分钟），走全局 automation-lock。
 * 日志降噪原则：只有「实际发生动作」或「首次出现异常」才写单步日志；
 * 无可领奖励的通知轮次完全静默，避免任务通知把日志刷屏。
 */

export {};

const intervals = new WeakMap<object, number>();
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
    return require('../utils/utils').getSystemDateKey();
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
                if (!product.isFree || product.adOnly || product.price?.count !== 0 || product.price.unitPrice !== 0 ||
                    product.discountPrice !== 0 || (product.share?.shareOnly && !product.share?.canReceive)) continue;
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
            const r = await operateRestaurant('buyMallGoods', { goodsId: product.productId, slotType, freeOnly: true });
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

/** 厨神券（点券）买小份外卖、钻石买中份/大份外卖；拆分独立开关与份数，默认关闭，中大份共用每日额度。 */
function takeoutBuyOptions(auto: any): { voucher: boolean; diamond: boolean; voucherCount: number; diamondCount: number } {
    // 旧总开关不能代替对任一充值货币的明确授权。
    return {
        voucher: auto.restaurant_auto_buy_takeout_voucher === true,
        diamond: auto.restaurant_auto_buy_takeout_diamond === true,
        voucherCount: auto.restaurant_auto_buy_takeout_voucher_count ?? 1,
        diamondCount: auto.restaurant_auto_buy_takeout_diamond_count ?? 1,
    };
}

async function autoBuyTakeout(auto: any, guard: any): Promise<StepOutcome> {
    const opts = takeoutBuyOptions(auto);
    if (!guard.takeoutLeft(1036) && !guard.takeoutLeft(1004)) return quiet('外卖购买未启用或今日额度已用完');
    const { rpc, inScene } = require('./restaurant/transport');
    const { operateRestaurant } = require('./restaurant');
    const { mapMallList } = require('./restaurant/model');
    const reply = await inScene(() => rpc('mallList', { slot_type: 8, is_manual_open: false, global_scene_id: 3 }));
    const products = mapMallList(reply, 8).products;
    const bought: string[] = [];
    // 中、大份共用每日钻石份数。单次只买一份，每笔在商城动作内部复核实时价格。
    for (const [item, currency, enabled] of [[80041, 1036, opts.voucher], [80042, 1004, opts.diamond], [80043, 1004, opts.diamond]] as const) {
        if (!enabled || !guard.takeoutLeft(currency)) continue;
        const product = products.find((p: any) => p.canBuy && !p.isFree && !p.share?.shareOnly && !p.adOnly &&
            p.price.itemId === currency && Number.isSafeInteger(p.price.count) && p.price.count > 0 &&
            p.rewards.length === 1 && p.rewards[0].itemId === item && p.rewards[0].amount === 1);
        if (!product) continue;
        const limit = Math.min(guard.takeoutLeft(currency), product.remaining ?? 20);
        for (let i = 0; i < limit; i++) {
            const result = await guard.perform({
                key: 'takeout:' + currency, label: '购买' + product.name, amount: product.price.count, currency,
            }, () => operateRestaurant('buyMallGoods', {
                goodsId: product.productId, slotType: 8, count: 1,
                expectedPrice: { id: currency, count: product.price.count, item },
            }));
            if (!result) break;
            bought.push(product.name);
        }
    }
    return bought.length ? keep('购买外卖：' + bought.join('、')) : quiet('外卖已达额度或没有符合条件的商品');
}

/** 仓库有外卖道具时自动使用（默认关闭，按大份→中份→小份）。 */
async function autoUseTakeoutItems(snapshot: any): Promise<StepOutcome> {
    const { operateRestaurant } = require('./restaurant');
    const items = (snapshot.bag?.allItems || [])
        .filter((it: any) => [80043, 80042, 80041].includes(it.itemId) && it.canUse && !it.locked && Number(it.realCount ?? it.count) > 0);
    if (!items.length) return quiet('仓库没有可使用外卖道具');
    const used: string[] = [];
    for (const item of items.sort((a: any, b: any) => b.itemId - a.itemId).slice(0, 3)) {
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
        const auto = getAutomation() || {};
        if (!isEnabled(auto)) return { skipped: 'disabled' };
        const unchanged = () => {
            const current = getAutomation();
            return isEnabled(current) && Object.keys(auto).filter(k => k.startsWith('restaurant_auto_'))
                .every(k => current[k] === auto[k]);
        };
        const details: string[] = [];
        let claimed = 0;
        const execute = async (label: string, event: string, enabled: boolean, fn: () => Promise<{ detail: string, count: number }>) => {
            if (!enabled || !unchanged()) return;
            try {
                const result = await require('./ranch/context').runWithSendContext({
                    check: () => unchanged() ? null : Error('餐厅领取设置已变更'),
                    onSent: () => {},
                }, fn);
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
async function autoResearchRecipes(snapshot: any, auto: any, guard: any): Promise<StepOutcome> {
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
    const candidates = sorted.filter((r: any) => r.canResearch && (r.trialProgress?.ingredientIds?.length ||
        (auto.restaurant_auto_reveal_hint && r.trialProgress?.canReveal))).slice(0, RESEARCH_PER_ROUND);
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
                // 提示没有事前报价，启用最低余额、日预算时禁止自动查看。
                if (auto.restaurant_auto_reveal_hint !== true || !recipe.trialProgress?.canReveal) continue;
                const revealed = await guard.perform({
                    key: 'hint:' + recipe.recipeId, label: '查看配方：' + recipe.name, amount: 0, currency: 1034,
                }, () => operateRestaurant('revealRecipe', { recipeId: recipe.recipeId }));
                if (!revealed) continue;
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
            const cost = trial.trialResult.researchCost;
            if (Number(cost?.id) !== 1034 || !Object.hasOwn(cost, 'count') || !/^\d+$/.test(String(cost.count))) continue;
            const done = await guard.perform({
                key: 'research:' + recipe.recipeId, label: '研发' + recipe.name, currency: 1034, amount: Number(cost.count),
            }, () => operateRestaurant('research', { recipeId: recipe.recipeId }));
            if (!done) continue;
            doneNames.push(`${recipe.name}(Lv.${recipe.level})`);
            break;
        } catch (cause: any) {
            logErrorOnce(`research:${recipe.recipeId}:${errorSignature(cause)}`, 'restaurant_auto_research',
                `菜谱「${recipe.name}」自动研发失败：${cause?.message || cause}`);
            throw cause;
        }
    }
    if (doneNames.length) {
        return keep(`研发 ${doneNames.length} 道菜谱：${doneNames.join('、')}${hintsUsed ? `（金币提示 ${hintsUsed} 次）` : ''}`);
    }
    if (trialReady.length) return quiet(`已有菜品研发中，已完成试配准备：${trialReady.join('、')}`);
    return quiet('可研发菜谱暂未试配成功');
}

async function runRestaurantAutomation(_automation?: any, _options: { manual?: boolean } = {}): Promise<any> {
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    if (!isEnabled(getAutomation())) {
        skipOnce('disabled', '餐厅自动化开关未开启，跳过本轮');
        return { skipped: 'disabled' };
    }

    return runExclusiveAutomationTask('restaurant_automation', async () => {
        const { getRestaurantState: getState, operateRestaurant } = require('./restaurant');
        const auto = getAutomation();
        if (!isEnabled(auto)) return { skipped: 'disabled' };
        const { runStudy, runRecall, runFriendPatrol } = require('./restaurant/auto-social');
        const { autoClaimWage, autoHire } = require('./restaurant/auto-staff');
        const { runKitchen } = require('./restaurant/auto-dishes');
        const { makeGuard } = require('./restaurant/auto-budget');
        const { getWs, getUserState } = require('../utils/network');
        const socket = getWs(), gid = String(getUserState().gid), day = todayKey();
        const configKeys = Object.keys(auto).filter(key => key.startsWith('restaurant_'));
        const current = () => {
            if (halted || day !== todayKey() || socket !== getWs() || String(getUserState().gid) !== gid) return false;
            const actual = getAutomation();
            return configKeys.every(key => JSON.stringify(auto[key]) === JSON.stringify(actual[key]));
        };
        let halted = false;
        const problems: string[] = [];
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
            if (!enabled || !current()) {
                skippedSteps += 1;
                return;
            }
            try {
                const { runWithSendContext } = require('./ranch/context');
                const raw = await runWithSendContext({
                    check: () => current() ? null : Error('餐厅配置或连接已变化，请重新巡查'),
                    onSent: () => {},
                }, fn);
                const outcome: StepOutcome = typeof raw === 'string' ? keep(raw) : raw;
                if (!outcome || !outcome.detail) return;
                if (outcome.changed) {
                    changedSteps += 1;
                    logEvent(event, `餐厅自动化「${label}」完成：${outcome.detail}`, 'ok');
                } else {
                    quietSteps += 1;
                }
            } catch (cause: any) {
                if (cause?.code === 'RESTAURANT_FRIEND_LEAVE_UNCONFIRMED') halted = true;
                failedSteps += 1;
                const detail = String(cause?.message || cause || '执行失败');
                problems.push(label + '：' + detail);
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

        const guard = makeGuard(auto, snapshot);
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
        await runStep('自动购买厨神券 / 钻石外卖', 'restaurant_auto_buy_takeout', buyOpts.voucher || buyOpts.diamond,
            () => autoBuyTakeout(auto, guard));

        await runStep('选菜与补货', 'restaurant_auto_restock', auto.restaurant_auto_select_dish === true || auto.restaurant_auto_restock === true,
            () => runKitchen(snapshot, auto, guard));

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

        await runStep('菜谱试配和研发', 'restaurant_auto_research', auto.restaurant_auto_research_recipe === true,
            () => autoResearchRecipes(snapshot, auto, guard));
        await runStep('领取兼职工资', 'restaurant_auto_claim_reward', auto.restaurant_auto_claim_reward === true,
            () => autoClaimWage(guard));
        await runStep('按空岗雇佣员工', 'restaurant_auto_hire', auto.restaurant_auto_hire === true,
            () => autoHire(auto, guard));
        await runStep('召回已完成偷师', 'restaurant_auto_recall_study', auto.restaurant_auto_recall_study === true,
            () => runRecall(snapshot, auto));
        await runStep('好友餐厅巡查', 'restaurant_auto_patrol',
            auto.restaurant_auto_patrol === true || auto.restaurant_auto_mooch === true || auto.restaurant_auto_place_items === true,
            () => runFriendPatrol(snapshot, auto));
        await runStep('派遣偷师', 'restaurant_auto_study',
            auto.restaurant_auto_study === true && Date.now() - lastStudyAttemptAt >= STUDY_ATTEMPT_COOLDOWN_MS,
            async () => {
                lastStudyAttemptAt = Date.now();
                return runStudy(snapshot, auto, guard);
            });

        const summary = `餐厅自动化本轮结束：执行 ${changedSteps} 项，无变化 ${quietSteps} 项，失败 ${failedSteps} 项，跳过 ${skippedSteps} 项`;
        guard.finish([summary, ...problems].join('；'));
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
    const auto = require('../models/store').getAutomation() || {};
    const minutes = Number(auto.restaurant_interval_minutes);
    const delay = (Number.isInteger(minutes) && minutes >= 1 && minutes <= 60 ? minutes : 30) * 60_000;
    if (!isReady() || !isEnabled(auto)) {
        for (const name of ['restaurant_initial', 'restaurant_interval', 'restaurant_after_save']) scheduler.clear(name);
        intervals.delete(scheduler);
        if (claimDebounceTimer) clearTimeout(claimDebounceTimer);
        claimDebounceTimer = null;
        return;
    }
    const running = scheduler.has('restaurant_interval');
    if (running && intervals.get(scheduler) === delay) return;
    intervals.set(scheduler, delay);
    scheduler.clear('restaurant_interval');
    if (!running) {
        scheduler.clear('restaurant_initial');
        scheduler.setTimeoutTask('restaurant_initial', INITIAL_DELAY_MS, () => {
            runRestaurantTick(scheduler, isReady).catch(() => null);
        });
    }
    scheduler.setIntervalTask('restaurant_interval', delay, () =>
        runRestaurantTick(scheduler, isReady).catch(() => undefined), { preventOverlap: true });
    logEvent('restaurant_auto', `餐厅自动化已挂载（间隔 ${delay / 60_000} 分钟，首跑 ${INITIAL_DELAY_MS / 1000} 秒）`);
}

module.exports = {
    isEnabled,
    runRestaurantAutomation,
    runRestaurantClaimPass,
    scheduleRestaurantClaimPass,
    runRestaurantTick,
    startRestaurantTimer,
};
