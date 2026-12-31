"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const MCMutantInfo_json_1 = __importDefault(require("../../gameConfig/ranch/MCMutantInfo.json"));
const MCRanchWeightTier_json_1 = __importDefault(require("../../gameConfig/ranch/MCRanchWeightTier.json"));
const Illustrated_json_1 = __importDefault(require("../../gameConfig/Illustrated.json"));
const { inScene, rpc } = require('./transport');
const { animalMap, mutationMap, itemMap, itemDto, quantity, sumItems, signature, error } = require('./model');
const illustratedSort = new Map(Illustrated_json_1.default.map(row => [row.param, row.sort]));
const giantProducts = new Map();
for (const [animalId, mutation] of mutationMap) {
    giantProducts.set(animalMap.get(animalId).product_item.id, mutation.giant_product_item);
}
// 图鉴条目按产物 ID 排列，这里反查动物配置，给图鉴补成长节奏与巨大体重区间。
const animalByProduct = new Map();
for (const animal of Array.from(animalMap?.values?.() ?? [])) {
    const cfg = animal;
    if (cfg && cfg.product_item)
        animalByProduct.set(Number(cfg.product_item.id), cfg);
}
function growthDto(cfg) {
    if (!cfg)
        return null;
    return {
        infantSec: Number(cfg.infant_sec) || 0,
        growSec: Number(cfg.grow_sec) || 0,
        matureSec: Number(cfg.mature_sec) || 0,
        productRoundSec: Number(cfg.product_round_sec) || 0,
        productDropSec: Number(cfg.product_drop_sec) || 0,
        grassSecPerItem: Number(cfg.grass_sec_per_item) || 0,
        maxProduceCount: Number(cfg.max_produce_count) || 0,
        produceExp: Number(cfg.produce_exp) || 0,
        harvestExp: Number(cfg.harvest_exp) || 0,
    };
}
/** 巨大变异的体重档位（weight 形如 "20000,40000;40000,70000;..."，单位 g）。 */
function giantWeightDto(animalId) {
    const mutation = mutationMap.get(animalId);
    if (!mutation)
        return null;
    const tiersList = String(mutation.weight || '').split(';').filter(Boolean).map((segment) => {
        const [lo, hi] = segment.split(',').map(value => Number(value) || 0);
        return { minG: lo, maxG: hi };
    }).filter((tier) => tier.maxG > 0);
    return {
        baseWeightG: Number(mutation.base_weight) || 0,
        giantScalePermille: Number(mutation.giant_scale) || 0,
        weightTiers: tiersList,
        giantProductId: Number(mutation.giant_product_item) || 0,
        giantCubItemId: Number(mutation.giant_cub_item_id) || 0,
    };
}
async function readNormalBook() {
    const normal = await rpc('book', { type: 101 });
    if (normal.type !== 101)
        throw error('RANCH_RESPONSE_MISMATCH', '牧场图鉴类型不匹配');
    return normal;
}
const SHINE_COLORS = { 1: '黄金', 2: '紫晶', 3: '蓝晶', 4: '白晶', 5: '黑晶' };
const SHINE_TIERS = { 1: '微光', 2: '流光', 3: '耀光', 4: '璀璨', 5: '极曜' };
const BOOK_BUFF_NAMES = {
    2001: '金券加成', 2002: '牧场经验加成', 2003: '生长时间缩减',
    2004: '产物数量', 2005: '变异概率', 2006: '节省10%罐头', 2007: '偷取产物翻倍',
};
function bookBuffDto(raw) {
    const attrId = Number(raw?.attr_id || 0);
    return { attrId, name: BOOK_BUFF_NAMES[attrId] || `属性${attrId}`, percent: Number(raw?.attr_value || 0) / 100 };
}
async function readShinyBook() {
    const shiny = await rpc('book', { type: 102 });
    if (shiny.type !== 102)
        throw error('RANCH_RESPONSE_MISMATCH', '闪耀图鉴类型不匹配');
    return shiny;
}
function shinyAnimalDto(entry) {
    const item = itemDto({ id: entry.fruit_id, count: 1 });
    const animalCfg = animalByProduct.get(Number(entry.fruit_id));
    const shineCubId = Number(animalCfg?.shine_item_id || 0);
    const rawColors = Array.isArray(entry.shine?.colors) ? entry.shine.colors : [];
    const colors = [1, 2, 3, 4, 5].map((colorId) => {
        const found = rawColors.find((row) => Number(row.color) === colorId);
        const count = Number(found?.count || 0);
        const tier = Number(found?.tier || 0);
        return {
            colorId,
            colorName: SHINE_COLORS[colorId],
            collected: count > 0,
            count,
            score: Number(found?.score || 0),
            tier,
            tierName: tier ? (SHINE_TIERS[tier] || '') : '',
        };
    });
    return {
        ...item,
        id: Number(entry.fruit_id),
        rarity: entry.rarity,
        layer: Number(entry.layer || itemMap.get(shineCubId)?.layer || 0),
        unlocked: Boolean(entry.unlocked),
        progress: Number(entry.progress || 0),
        isNew: Boolean(entry.shine?.is_new),
        description: String(itemMap.get(Number(entry.fruit_id))?.desc || ''),
        collectedColors: colors.filter((color) => color.collected).length,
        colors,
        hasShine: Boolean(entry.shine) && colors.some((color) => color.collected),
    };
}
function buildShinyBook(shiny) {
    const list = Array.isArray(shiny.list) ? shiny.list : [];
    return {
        totalProgress: Number(shiny.total_progress || 0),
        nextProgress: Number(shiny.next_level_progress || 0),
        currentLevel: Number(shiny.current_level || 0),
        canClaim: Boolean(shiny.has_claimable_reward),
        hasClaimed: Boolean(shiny.has_claimed_reward),
        rewards: (shiny.total_rewards || []).map(itemDto),
        buffs: (shiny.buff_effects || []).map(bookBuffDto),
        nextBuff: shiny.next_buff_effect ? bookBuffDto(shiny.next_buff_effect) : null,
        animals: list.filter((entry) => entry.shine).map(shinyAnimalDto).sort((a, b) => (illustratedSort.get(a.id) ?? a.id) - (illustratedSort.get(b.id) ?? b.id)),
    };
}
function weightLevelDto(level) {
    return { id: level.id, score: quantity(level.score_condition), claimed: level.claimed,
        canClaim: level.can_claim && !level.claimed, rewards: level.rewards.map(itemDto) };
}
async function getBook() {
    const normal = await readNormalBook();
    const claim = await prepareNormalClaim(normal);
    const weight = await rpc('weightBook');
    return {
        normal: { level: normal.current_level, progress: normal.total_progress, nextProgress: normal.next_level_progress,
            canClaim: claim.count > 0, rewards: claim.count ? claim.rewards : normal.total_rewards.map(itemDto) },
        giant: { score: quantity(weight.total_score), calculationMode: weight.calc_mode,
            levels: weight.levels.map(weightLevelDto) },
        shiny: buildShinyBook(await readShinyBook()),
        animals: [...normal.list].sort((a, b) => (illustratedSort.get(a.fruit_id) ?? a.fruit_id) - (illustratedSort.get(b.fruit_id) ?? b.fruit_id)).map((entry) => {
            const item = itemDto({ id: entry.fruit_id, count: 1 });
            const giantId = giantProducts.get(item.id);
            const giantItem = giantId ? itemDto({ id: giantId, count: 1 }) : null;
            if (giantItem && giantItem.image === item.image)
                giantItem.image = '';
            const cfg = animalByProduct.get(Number(item.id));
            return {
                ...item, rarity: entry.rarity, layer: entry.layer, unlocked: entry.unlocked, progress: entry.progress,
                growth: growthDto(cfg),
                giantWeight: cfg ? giantWeightDto(Number(cfg.id)) : null,
                giantItem,
                giant: entry.giant ? { unlocked: entry.giant.unlocked, tier: entry.giant.tier,
                    tierName: MCRanchWeightTier_json_1.default.find(row => row.tier === entry.giant.tier)?.tier_name || '',
                    // 实机确认：best_weight_x10=1124 在官方界面显示为 11.24 kg。
                    weightKg: entry.giant.best_weight_x10 / 100, minWeightKg: entry.giant.lo_x10 / 100, maxWeightKg: entry.giant.hi_x10 / 100,
                    harvestCount: quantity(entry.giant.harvest_count), isNew: entry.giant.is_new } : null,
            };
        }),
        mutations: MCMutantInfo_json_1.default.map(row => ({ type: row.mutation_type, name: row.name, description: row.tips, baseProbabilityPercent: row.pro })),
    };
}
async function clearGiantBookNew() {
    return inScene(async () => {
        const { list } = await readNormalBook();
        // 官方请求使用普通产物 ID，scope=2 只清巨大标记。
        const unread = new Set(list.filter((entry) => giantProducts.has(entry.fruit_id) && entry.giant?.is_new)
            .map((entry) => entry.fruit_id));
        if (!unread.size)
            return { cleared: [], notice: '没有未读的巨大图鉴' };
        let writeError;
        try {
            for (const id of unread)
                await rpc('clearBookNew', { fruit_ids: [id], scope: 2 }, true);
        }
        catch (cause) {
            // 中断后只回读。先前已生效的条目仍可确认。
            writeError = cause;
        }
        const updated = await readNormalBook().catch((cause) => {
            throw error('RANCH_RESULT_UNKNOWN', `巨大图鉴已读结果未确认，回读失败：${cause.message}，请刷新核对`);
        });
        const cleared = updated.list.filter((entry) => unread.has(entry.fruit_id) && entry.giant?.is_new === false)
            .map((entry) => entry.fruit_id);
        if (!cleared.length)
            throw writeError || error('RANCH_RESULT_UNKNOWN', '未能从服务端确认巨大图鉴已读，请刷新图鉴');
        const notice = `已读 ${cleared.length} 条巨大图鉴`;
        if (cleared.length === unread.size)
            return { cleared, notice };
        return { cleared, notice: `${notice}，其余 ${unread.size - cleared.length} 条未确认${writeError ? `（${writeError.message}）` : ''}，请刷新核对` };
    });
}
// 可领状态以图鉴列表为准。等级列表缺少可领标记时，先显示列表奖励，实际领取以一键回包为准。
async function prepareNormalClaim(book) {
    const normal = book || await readNormalBook();
    if (!normal.has_claimable_reward)
        return { kind: 'normal', ids: [], count: 0, rewards: [] };
    const { level_list } = await rpc('bookLevels', { type: 101 });
    const levels = level_list.filter((level) => level.can_claim && !level.claimed)
        .sort((a, b) => a.level - b.level);
    if (!levels.length)
        return { kind: 'normal', ids: [], count: 1, rewards: normal.total_rewards.map(itemDto) };
    return { kind: 'normal', ids: levels.map((level) => level.level), count: levels.length,
        rewards: sumItems(levels.flatMap((level) => level.rewards)) };
}
async function prepareShinyClaim(book) {
    const shiny = book || await readShinyBook();
    if (!shiny.has_claimable_reward)
        return { kind: 'shiny', ids: [], count: 0, rewards: [] };
    let levels = [];
    try {
        const reply = await rpc('bookLevels', { type: 102 });
        levels = (reply.level_list || []).filter((level) => level.can_claim && !level.claimed)
            .sort((a, b) => a.level - b.level);
    }
    catch { }
    if (!levels.length)
        return { kind: 'shiny', ids: [], count: 1, rewards: (shiny.total_rewards || []).map(itemDto) };
    return { kind: 'shiny', ids: levels.map((level) => level.level), count: levels.length,
        rewards: sumItems(levels.flatMap((level) => level.rewards)) };
}
async function prepareBookClaim(kind) {
    if (kind === 'normal')
        return prepareNormalClaim();
    if (kind === 'shiny')
        return prepareShinyClaim();
    if (kind !== 'giant')
        throw error('INVALID_ARGUMENT', '请选择普通、巨大或闪耀图鉴');
    const weight = await rpc('weightBook');
    const levels = weight.levels.map(weightLevelDto).filter(level => level.canClaim);
    return { kind, ids: levels.map(level => level.id), count: levels.length,
        rewards: sumItems(levels.flatMap(level => level.rewards)), levels };
}
async function claimBook(plan) {
    if (plan.kind === 'normal') {
        const reply = await rpc('claimBook', { type: 101 }, true);
        const ids = reply.claimed_level_ids;
        const completed = ids.length;
        const rewards = reply.total_rewards;
        const knownLevels = plan.ids.length > 0;
        // 未知可领等级时，预览只显示单级奖励，ClaimAllRewardsV2 仍可能一次发放多级。
        if (!completed || new Set(ids).size !== completed || ids.some(id => id <= 0)
            || !rewards.length || rewards.some((item) => BigInt(quantity(item.id)) <= 0n || BigInt(quantity(item.count)) <= 0n)
            || (knownLevels && completed !== plan.count)
            || ((knownLevels || completed === 1) && signature(rewards) !== signature(plan.rewards))) {
            throw error('RANCH_RESULT_UNKNOWN', '图鉴领奖数量或奖励不匹配，请刷新核对');
        }
        // 回包中的奖励 ID 与显示等级不同（1 级实包返回 ID 2）。先按图鉴列表的可领标记确认，仍可领时再按等级核对。
        const unconfirmed = (cause) => {
            throw error('RANCH_RESULT_UNKNOWN', `图鉴奖励已提交，未能读取领取后的状态：${cause.message}`);
        };
        const after = await readNormalBook().catch(unconfirmed);
        if (after.has_claimable_reward) {
            if (!knownLevels)
                throw error('RANCH_RESULT_UNKNOWN', '图鉴仍有可领奖励，请刷新核对');
            const { level_list } = await rpc('bookLevels', { type: 101 }).catch(unconfirmed);
            const claimed = new Set(level_list.filter((level) => level.claimed).map((level) => level.level));
            if (!plan.ids.every((id) => claimed.has(id)))
                throw error('RANCH_RESULT_UNKNOWN', '图鉴等级尚未确认已领取，请刷新核对');
        }
        return { rewards, completed };
    }
    if (plan.kind === 'shiny') {
        const reply = await rpc('claimBook', { type: 102 }, true);
        const ids = reply.claimed_level_ids || [];
        const completed = ids.length;
        const rewards = reply.total_rewards || [];
        const knownLevels = plan.ids.length > 0;
        if (!completed || new Set(ids).size !== completed || ids.some((id) => id <= 0)
            || !rewards.length || rewards.some((item) => BigInt(quantity(item.id)) <= 0n || BigInt(quantity(item.count)) <= 0n)
            || (knownLevels && completed !== plan.count)
            || ((knownLevels || completed === 1) && signature(rewards) !== signature(plan.rewards))) {
            throw error('RANCH_RESULT_UNKNOWN', '闪耀图鉴领奖数量或奖励不匹配，请刷新核对');
        }
        const after = await readShinyBook().catch((cause) => {
            throw error('RANCH_RESULT_UNKNOWN', `闪耀图鉴奖励已提交，未能读取领取后的状态：${cause.message}`);
        });
        if (after.has_claimable_reward) {
            if (!knownLevels)
                throw error('RANCH_RESULT_UNKNOWN', '闪耀图鉴仍有可领奖励，请刷新核对');
            const replyLevels = await rpc('bookLevels', { type: 102 }).catch((cause) => {
                throw error('RANCH_RESULT_UNKNOWN', `闪耀图鉴奖励已提交，未能读取等级状态：${cause.message}`);
            });
            const claimed = new Set((replyLevels.level_list || []).filter((level) => level.claimed).map((level) => level.level));
            if (!plan.ids.every((id) => claimed.has(id)))
                throw error('RANCH_RESULT_UNKNOWN', '闪耀图鉴等级尚未确认已领取，请刷新核对');
        }
        return { rewards, completed };
    }
    const rewards = [];
    for (const level of plan.levels) {
        const reply = await rpc('claimWeight', { id: level.id }, true);
        if (!reply.claimed_ids.includes(level.id) || signature(reply.rewards) !== signature(level.rewards))
            throw error('RANCH_RESULT_UNKNOWN', '巨大图鉴奖励回包未能确认，请刷新核对');
        rewards.push(...reply.rewards);
    }
    const after = await rpc('weightBook').catch((cause) => {
        throw error('RANCH_RESULT_UNKNOWN', `巨大图鉴奖励已提交，未能回读状态：${cause.message}`);
    });
    const claimed = new Set(after.levels.filter((level) => level.claimed).map((level) => level.id));
    if (!plan.ids.every((id) => claimed.has(id))) {
        throw error('RANCH_RESULT_UNKNOWN', '巨大图鉴等级尚未确认已领取，请刷新核对');
    }
    return { rewards, completed: plan.count };
}
module.exports = { getBook, prepareBookClaim, claimBook, clearGiantBookNew };
//# sourceMappingURL=book.js.map