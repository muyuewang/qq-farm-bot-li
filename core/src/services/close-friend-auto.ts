/**
 * 好友互动 / 密友奖励自动化：对选定好友放农场级互动道具、领取密友互动 / 等级提升奖励。
 *
 * 设计约束（与项目里其它自动任务一致）：
 *   - 默认关闭；开启后也只对用户显式选定的 GID 放道具，绝不自动遍历全部好友。
 *   - 目标来自好友列表，普通好友即可，不需要先建立密友关系。
 *   - 进好友农场是写操作，整轮挂进 automation-lock 的同一把全局锁。
 *   - 放道具前先查该好友 + 该道具的每周亲密度额度，额度为 0 就不发 Use 请求；
 *     普通好友查不到额度（密友服务限制）时交给服务端 Use 回包裁决。
 *   - 领奖按 (gid, event_type, created_at) 去重；同一条记录在进程内只尝试一次，
 *     服务端已领的由网关拒绝，不在本进程里反复提交。
 *   - 单轮写操作有上限、笔间隔 800ms；失败只记日志，不重试同一笔。
 */

export {};

const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 1440;
const DEFAULT_INTERVAL_MINUTES = 30;
const STEP_SPACER_MS = 800;
const MAX_PLACEMENTS_PER_RUN = 8;
const MAX_CLAIMS_PER_RUN = 12;

const claimedKeys = new Map<string, number>();
let lastSkipLogDay = '';
let lastSkipLogKey = '';

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function intervalMinutes(automation: any): number {
    const raw = Number(automation?.close_friend_auto_interval_minutes);
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_INTERVAL_MINUTES;
    return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.floor(raw)));
}

function isEnabled(automation: any): boolean {
    return automation?.close_friend_auto_enabled === true
        && (automation?.close_friend_auto_place_item === true || automation?.close_friend_auto_claim_reward === true);
}

function selectedGids(automation: any): string[] {
    const list = Array.isArray(automation?.close_friend_auto_gids) ? automation.close_friend_auto_gids : [];
    const seen = new Set<string>();
    for (const entry of list) {
        const gid = String(entry ?? '').trim();
        if (/^[1-9]\d*$/.test(gid)) seen.add(gid);
    }
    return [...seen];
}

function todayKey(): string {
    const { getServerTimeSec } = require('../utils/utils');
    return new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

function cfLog(log: any, message: string, result: string, meta: any = {}): void {
    log('密友', message, { module: 'close-friend', event: 'close_friend_auto', result, ...meta });
}

function skipOnce(log: any, key: string, message: string): void {
    const day = todayKey();
    if (day === lastSkipLogDay && key === lastSkipLogKey) return;
    lastSkipLogDay = day;
    lastSkipLogKey = key;
    cfLog(log, message, 'skip', { action: key });
}

function claimKeyOf(interaction: any): string {
    return [String(interaction?.gid ?? ''), String(interaction?.eventType ?? ''), String(interaction?.createdAt ?? '')].join(':');
}

function pruneClaimedKeys(): void {
    const day = todayKey();
    if (claimedKeys.size <= 200) return;
    for (const [key, at] of claimedKeys) {
        if (at < Date.now() - 7 * 24 * 3600_000 || !key.startsWith(`${day}:`)) claimedKeys.delete(key);
    }
}

/** 单轮自动化；依赖全部注入，便于单测且不直接绑定 worker。 */
async function runCloseFriendAutomation(automation: any, deps: any): Promise<any> {
    const {
        fetchInteractions,
        fetchWeeklyIntimacy,
        getFriendInteractionItems,
        claimReward,
        placeItem,
        isInteractionLimitError,
        log,
        sleep: pause = sleep,
    } = deps;

    if (!isEnabled(automation)) {
        skipOnce(log, 'disabled', '密友自动化开关未开启，跳过本轮');
        return { skipped: true, reason: 'disabled' };
    }

    const summary = { claimed: 0, placed: 0, skippedClaims: 0, skippedPlacements: 0, errors: 0 };

    // 1) 领互动 / 等级提升奖励：只认互动记录里实际出现的条目。
    if (automation.close_friend_auto_claim_reward === true) {
        let interactions: any[] = [];
        try {
            const result = await fetchInteractions();
            interactions = Array.isArray(result?.interactions) ? result.interactions : [];
        } catch (error: any) {
            summary.errors++;
            cfLog(log, `密友互动记录读取失败：${error?.message || error}`, 'error', { action: 'read-interactions' });
        }

        for (const interaction of interactions.slice(0, MAX_CLAIMS_PER_RUN * 2)) {
            if (summary.claimed >= MAX_CLAIMS_PER_RUN) break;
            const gid = String(interaction?.gid ?? '');
            if (!/^[1-9]\d*$/.test(gid)) continue;
            const eventType = Number(interaction?.eventType) || 1;
            // 领奖请求必须带「本次要领取的关系等级」：服务端按 (已领等级, 目标等级) 校验，
            // 固定发 1 级在 2 级以后一定会被拒（2026-12-11 抓包确认）。
            const level = Number(interaction?.relationLevel) || 1;
            const key = claimKeyOf(interaction);
            if (claimedKeys.has(key)) {
                summary.skippedClaims++;
                continue;
            }
            try {
                await claimReward(gid, Math.max(1, level));
                claimedKeys.set(key, Date.now());
                summary.claimed++;
                cfLog(log, `已领取密友「${interaction?.name || `GID:${gid}`}」的 ${level} 级奖励`, 'success', { gid, action: 'claim-reward' });
                await pause(STEP_SPACER_MS);
            } catch (error: any) {
                summary.errors++;
                cfLog(log, `密友 ${level} 级奖励领取失败（GID ${gid}，事件 ${eventType}）：${error?.message || error}`, 'error', { gid, action: 'claim-reward' });
                break; // 回包不确认就停，不用旧快照继续猜。
            }
        }
        pruneClaimedKeys();
    }

    // 2) 放道具：只对选定好友、只放背包里可放置到好友农场的农场级道具。
    if (automation.close_friend_auto_place_item === true) {
        const gids = selectedGids(automation);
        if (gids.length === 0) {
            skipOnce(log, 'no-targets', '密友自动化未选定好友，跳过放道具');
        } else {
            let items: any[] = [];
            try {
                const inventory = await getFriendInteractionItems();
                items = (Array.isArray(inventory?.items) ? inventory.items : [])
                    .filter((item: any) => String(item?.targetKind || '') === 'farm' && /^[1-9]\d*$/.test(String(item?.itemId ?? '')));
            } catch (error: any) {
                summary.errors++;
                cfLog(log, `互动道具库存读取失败：${error?.message || error}`, 'error', { action: 'read-items' });
            }

            for (const gid of gids) {
                if (summary.placed >= MAX_PLACEMENTS_PER_RUN) break;
                for (const item of items) {
                    if (summary.placed >= MAX_PLACEMENTS_PER_RUN) break;
                    const itemId = String(item.itemId);
                    try {
                        const weekly = await fetchWeeklyIntimacy(gid, itemId);
                        if (Number(weekly?.remaining) <= 0) {
                            summary.skippedPlacements++;
                            skipOnce(log, `weekly-${gid}-${itemId}`, `GID ${gid} 的「${item.name || itemId}」本周亲密度额度已用完，跳过`);
                            continue;
                        }
                    } catch (error: any) {
                        // CheckIntimacyWeeklyLimit 属于密友服务，普通好友可能查不到额度。
                        // 查不到不等于不能放：本轮仍发 Use，由服务端回包裁决，避免本地误跳过。
                        skipOnce(log, `weekly-check-${gid}-${itemId}`, `GID ${gid} 的亲密度额度查询失败（${error?.message || error}），本轮仍尝试放置，由服务端判定`);
                    }
                    try {
                        const result = await placeItem(gid, itemId, true);
                        if (result?.successCount > 0 || result?.ok === true) {
                            summary.placed++;
                            cfLog(log, `已在 GID ${gid} 的农场放置「${item.name || itemId}」`, 'success', { gid, itemId, action: 'place-item' });
                        } else if (isInteractionLimitError?.(result)) {
                            summary.skippedPlacements++;
                            skipOnce(log, `limit-${gid}-${itemId}`, `GID ${gid} 的农场该类道具已达同时在场上限，跳过`);
                        } else {
                            summary.errors++;
                            cfLog(log, `GID ${gid} 放置「${item.name || itemId}」未确认：${result?.message || '未知结果'}`, 'error', { gid, itemId, action: 'place-item' });
                        }
                        await pause(STEP_SPACER_MS);
                    } catch (error: any) {
                        if (isInteractionLimitError?.(error)) {
                            summary.skippedPlacements++;
                            skipOnce(log, `limit-${gid}-${itemId}`, `GID ${gid} 的农场该类道具已达同时在场上限，跳过`);
                        } else {
                            summary.errors++;
                            cfLog(log, `GID ${gid} 放置「${item.name || itemId}」失败：${error?.message || error}`, 'error', { gid, itemId, action: 'place-item' });
                        }
                    }
                }
            }
        }
    }

    cfLog(log, `密友自动化本轮结束：领奖 ${summary.claimed}、放道具 ${summary.placed}、跳过 ${summary.skippedClaims + summary.skippedPlacements}、异常 ${summary.errors}`, summary.errors ? 'error' : 'ok', summary);
    return { skipped: false, ...summary };
}

let closeFriendAutomation: any = null;
let lastIntervalMs = 0;

async function runCloseFriendTick(scheduler: any, isReady: () => boolean): Promise<void> {
    if (!isReady()) {
        skipOnce(require('../utils/utils').log, 'not-ready', '账号未登录或连接未就绪，密友自动化跳过本轮');
        return;
    }
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const { log } = require('../utils/utils');
    const automation = getAutomation() || {};
    if (!isEnabled(automation)) {
        if (scheduler) {
            scheduler.clear('close_friend_initial');
            scheduler.clear('close_friend_interval');
            lastIntervalMs = 0;
        }
        skipOnce(log, 'disabled', '密友自动化开关未开启，跳过本轮');
        return;
    }

    if (!closeFriendAutomation) {
        const closeFriend = require('./close-friend');
        const items = require('./friend-interaction-items');
        closeFriendAutomation = (config: any) => runCloseFriendAutomation(config, {
            fetchInteractions: closeFriend.fetchInteractions,
            fetchWeeklyIntimacy: closeFriend.fetchWeeklyIntimacy,
            claimReward: closeFriend.claimCloseFriendReward,
            getFriendInteractionItems: items.getFriendInteractionItems,
            placeItem: items.useFriendFarmInteractionItem,
            isInteractionLimitError: items.isInteractionLimitError,
            log,
        });
    }
    await runExclusiveAutomationTask('close_friend', async () => {
        if (!isReady()) {
            skipOnce(log, 'not-ready-locked', '排队期间连接断开，密友自动化跳过本轮');
            return;
        }
        try {
            await closeFriendAutomation(getAutomation() || {});
        } catch (error: any) {
            cfLog(log, `密友自动化本轮异常：${error?.message || error}`, 'error');
        }
    });
}

/** 首跑 150s：与以薯换福 260s、节令 150s 错开写入高峰。 */
const INITIAL_DELAY_MS = 150_000;

function startCloseFriendTimer(scheduler: any, isReady: () => boolean): void {
    if (!isReady()) {
        skipOnce(require('../utils/utils').log, 'not-ready-start', '账号未登录，保留已有密友自动化定时器');
        return;
    }
    const { getAutomation } = require('../models/store');
    const { log } = require('../utils/utils');
    const automation = getAutomation() || {};
    if (!isEnabled(automation)) {
        scheduler.clear('close_friend_initial');
        scheduler.clear('close_friend_interval');
        lastIntervalMs = 0;
        return;
    }

    const nextIntervalMs = intervalMinutes(automation) * 60_000;
    if (typeof scheduler.has === 'function' && scheduler.has('close_friend_interval') && nextIntervalMs === lastIntervalMs) return;

    scheduler.clear('close_friend_initial');
    scheduler.clear('close_friend_interval');
    lastIntervalMs = nextIntervalMs;
    scheduler.setTimeoutTask('close_friend_initial', INITIAL_DELAY_MS, () => {
        runCloseFriendTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('close_friend_interval', nextIntervalMs, () => {
        runCloseFriendTick(scheduler, isReady).catch(() => null);
    });
    cfLog(log, '密友自动化已挂载', 'ok', { intervalMinutes: nextIntervalMs / 60_000, initialDelaySec: INITIAL_DELAY_MS / 1000 });
}

module.exports = {
    runCloseFriendAutomation,
    startCloseFriendTimer,
    isEnabled,
    intervalMinutes,
    selectedGids,
    MIN_INTERVAL_MINUTES,
    MAX_INTERVAL_MINUTES,
    DEFAULT_INTERVAL_MINUTES,
};
