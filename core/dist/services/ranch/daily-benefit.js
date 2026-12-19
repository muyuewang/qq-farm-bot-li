"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
// 2026-12-07 现网变更：牧场 slot6「每日福利」goods_id 从 2001 换成 2013
// （奖励 80021 罐头(1小时) ×5）。2001 已不存在，只认 2013，绝不向旧 ID 发购买请求，避免风控。
const GOODS_ID = '2013';
let cached = null;
const dateKey = () => require('./daily-share').getState().dateKey;
function findGift(list) {
    return (list || []).find((entry) => quantity(entry.goods_id) === GOODS_ID) || null;
}
/** 逐项判断每日福利为什么不可领，供日志与面板展示；全部通过时返回空串。 */
function describeUnavailable(good, list) {
    if (!good) {
        const ids = (list || []).slice(0, 8).map((entry) => quantity(entry.goods_id)).filter(Boolean).join(',');
        return `牧场商城(slot6)未找到每日福利商品（goods_id=${GOODS_ID}），现有 ${list?.length ?? 0} 个商品${ids ? `：${ids}` : ''}`;
    }
    if (!good.is_free)
        return `商品「${good.name || quantity(good.goods_id)}」非免费(is_free=false)`;
    if (!good.price || BigInt(quantity(good.price.count)) !== 0n)
        return `商品「${good.name || quantity(good.goods_id)}」价格非0`;
    const limit = good.purchase_limit;
    if (!limit || limit.limit_type !== 1 || quantity(limit.limit_count) !== '1') {
        return `商品「${good.name || quantity(good.goods_id)}」限购类型异常(limit_type=${limit?.limit_type}, limit_count=${quantity(limit?.limit_count)})`;
    }
    if (!good.is_available)
        return `商品「${good.name || quantity(good.goods_id)}」当前不可购(is_available=false)`;
    if (good.is_owned)
        return `商品「${good.name || quantity(good.goods_id)}」已拥有(is_owned=true)`;
    if (good.ad_only)
        return `商品「${good.name || quantity(good.goods_id)}」仅看广告领取(ad_only=true)`;
    if (good.share?.share_only)
        return `商品「${good.name || quantity(good.goods_id)}」仅分享领取(share_only=true)`;
    if (!(good.reward_items || []).length)
        return `商品「${good.name || quantity(good.goods_id)}」奖励列表为空`;
    return '福利不可领（原因未归类，建议刷新核对）';
}
async function read() {
    const reply = await rpc('canShop', { slot_type: 6, is_manual_open: true, global_scene_id: 2 });
    const list = Array.isArray(reply.goods_list) ? reply.goods_list : [];
    const good = findGift(list);
    const goodsId = GOODS_ID;
    const limit = good?.purchase_limit;
    const claimed = !!limit && limit.limit_type === 1 && quantity(limit.limit_count) === '1' && BigInt(quantity(limit.bought_count)) >= 1n;
    const available = !!good && good.is_free && !!good.price && BigInt(quantity(good.price.count)) === 0n
        && limit?.limit_type === 1 && quantity(limit.limit_count) === '1'
        && good.is_available && !good.is_owned && !good.ad_only && !good.share?.share_only && good.reward_items.length > 0;
    cached = {
        dateKey: dateKey(),
        goodsId,
        claimed,
        available: available && !claimed,
        hasGift: !!good,
        reason: available && !claimed ? '' : (claimed ? '今日已领取' : describeUnavailable(good, list)),
        rewards: (good?.reward_items || []).map(itemDto),
    };
    return cached;
}
async function claim() {
    return inScene(() => reservations.forCurrentAccount().withLock(async () => {
        const state = await read();
        if (state.claimed || !state.available) {
            return { skipped: true, claimed: state.claimed, rewards: [], reason: state.reason || '', hasGift: state.hasGift };
        }
        return reservations.forCurrentAccount().spend({ target: `ranch:dailyBenefit:${state.dateKey}`, label: '领取牧场每日福利', costs: [], balances: [] }, async () => {
            const reply = await rpc('buyCan', { goods_id: state.goodsId, count: 1 }, true);
            if (!reply.success || quantity(reply.goods_id) !== state.goodsId || signature(reply.reward_items) !== signature(state.rewards)
                || reply.purchase_limit?.limit_type !== 1 || quantity(reply.purchase_limit.bought_count) !== '1') {
                throw error('RANCH_RESULT_UNKNOWN', '每日福利领取回包未能确认，请刷新核对，勿重复提交');
            }
            cached = { ...state, claimed: true, available: false, reason: '' };
            return { skipped: false, claimed: true, rewards: reply.reward_items.map(itemDto) };
        });
    }));
}
function getCachedState() {
    return cached?.dateKey === dateKey() ? cached : null;
}
module.exports = { read, claim, getCachedState };
//# sourceMappingURL=daily-benefit.js.map