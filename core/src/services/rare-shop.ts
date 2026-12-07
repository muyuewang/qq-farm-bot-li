export {};
/**
 * 稀有商店（游戏内「商店 → 稀有」，shop_id=8）。
 *
 * 协议来自 2026-12-04 抓包：
 * - ShopService.RefreshShopInfo({ shop_id: 8 }) 读当前 4 格货架；
 * - IaaService.RequestAd({ ad_unit_id: 10002, scene: 0 }) 领广告凭据；
 * - IaaService.ReportAd({ token, result: 0 }) 领取奖励；服务端以广告平台回执判定
 *   「已观看」，纯协议客户端没有真实播放，等待多久都不会换架，故不做人为等待；
 * - ShopService.RefreshShopBuy({ shop_id: 8, source: 1, index, count }) 购买。
 *
 * 所有写操作串行，避免并发请求撞上同一份货架状态。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, sleep, log } = require('../utils/utils');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const IAA_SERVICE = 'gamepb.iaapb.IaaService';
const RARE_SHOP_ID = 8;
const AD_UNIT_ID = 10002;
const BUY_SOURCE = 1;

let operationTail: Promise<void> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationTail.then(operation, operation);
    operationTail = result.then(() => undefined, () => undefined);
    return result;
}

function businessError(code: string, message: string): Error {
    return Object.assign(new Error(message), { code });
}

function decodeShop(reply: any): any {
    const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
    return {
        status: toNum(reply?.status),
        goods: goods.map((item: any) => ({
            index: toNum(item?.index),
            itemId: toNum(item?.item_id),
            // 抓包（2026-12-04 22:34）：item_count 是这一格**剩余可买颗数**（买完变 0），
            // bought_count 是该格**限购总颗数**（买前买后都不变），price 是**单颗单价**。
            // 例：紫薇 item_count=3 / bought_count=3 / price=40000，整格买完扣 120000。
            remaining: toNum(item?.item_count),
            totalLimit: toNum(item?.bought_count),
            priceId: toNum(item?.price_id),
            price: toNum(item?.price),
            discount: String(item?.discount || ''),
        })),
        refreshOptions: (Array.isArray(reply?.refresh_options) ? reply.refresh_options : []).map((option: any) => ({
            id: toNum(option?.id),
            count: toNum(option?.count),
            costId: toNum(option?.cost?.id),
            costCount: toNum(option?.cost?.count),
        })),
        nextRefreshTime: toNum(reply?.rotation?.next_refresh_time),
        adRemaining: toNum(reply?.ad_remaining),
        adUnitId: toNum(reply?.ad_unit_id) || AD_UNIT_ID,
    };
}

async function getShopInfo(): Promise<any> {
    const body = types.RefreshShopInfoRequest.encode(types.RefreshShopInfoRequest.create({
        shop_id: toLong(RARE_SHOP_ID),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopInfo', body);
    return decodeShop(types.RefreshShopInfoReply.decode(replyBody));
}

async function requestAd(): Promise<string> {
    const body = types.RequestAdRequest.encode(types.RequestAdRequest.create({
        ad_unit_id: toLong(AD_UNIT_ID),
        scene: 0,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(IAA_SERVICE, 'RequestAd', body);
    const reply = types.RequestAdReply.decode(replyBody);
    const token = String(reply?.token || '');
    if (!token) throw businessError('RARE_SHOP_AD_TOKEN_MISSING', '广告凭据为空，无法刷新稀有商店');
    return token;
}

async function reportAd(token: string, result = 0): Promise<{ success: boolean }> {
    const body = types.ReportAdRequest.encode(types.ReportAdRequest.create({
        token,
        result,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(IAA_SERVICE, 'ReportAd', body);
    const reply = types.ReportAdReply.decode(replyBody);
    return { success: reply?.success === true };
}

function goodsSignature(shop: any): string {
    return (Array.isArray(shop?.goods) ? shop.goods : [])
        .map((item: any) => `${item.index}:${item.itemId}:${item.remaining}:${item.priceId}:${item.price}`)
        .sort()
        .join('|');
}

/**
 * 看广告刷新（诊断版）：RequestAd 领凭据 → ReportAd 以「看完」语义上报 → 轮询等服务端换架。
 *
 * 背景：真实客户端流程是 RequestAd → 真看激励视频 → 广告平台 S2S 回调游戏服 →
 * 服务端推送 RefreshShopRefreshedNotify（2026-12-05 HAR 实证，客户端全程不发 RefreshShopRefresh）。
 * 此处验证纯协议客户端的 ReportAd 是否被认可：result=1（疑似 isEnded=true 语义）优先，
 * 被拒后再试 result=0。全程不碰钻石刷新档位，不会扣钻；未换架时如实抛错。
 */
async function refreshWithAd(): Promise<any> {
    return serialize(async () => {
        const before = await getShopInfo();
        log('稀有商店', `刷新前: adRemaining=${before.adRemaining} 付费档位=${JSON.stringify(before.refreshOptions)}`);
        const token = await requestAd();
        log('稀有商店', `已领广告凭据 token=${token}`);

        const reports: Array<{ result: number; success: boolean }> = [];
        for (const result of [1, 0]) {
            const reply = await reportAd(token, result);
            reports.push({ result, success: reply.success });
            log('稀有商店', `ReportAd(result=${result}) 回复: success=${reply.success}`);
            if (reply.success) break;
        }

        // 轮询 10 秒观察换架；服务端若推送 RefreshShopRefreshedNotify，network.ts 会同步打日志。
        const beforeSig = goodsSignature(before);
        let after = await getShopInfo();
        const deadline = Date.now() + 10_000;
        while (goodsSignature(after) === beforeSig && Date.now() < deadline) {
            await sleep(1000);
            after = await getShopInfo();
        }
        if (goodsSignature(after) === beforeSig) {
            const summary = reports.map(r => `result=${r.result} success=${r.success}`).join(', ');
            const accepted = reports.some(r => r.success);
            // 2026-12-07 本机实测：ReportAd(result=1) 返回 success=true，
            // 但 10 秒内没有换架也没有 RefreshShopRefreshedNotify 推送。
            // 这时说「上报被拒」是错的：广告服务收下了请求，游戏服没换架，
            // 可能是广告平台 S2S 回调缺失，也可能是免费刷新次数已经为 0。
            const detail = accepted
                ? `广告奖励请求已返回成功（${summary}），但 10 秒未换架（剩余广告刷新次数=${Number(before.adRemaining ?? 0)}）；需在手机端真实看完广告触发广告平台回调`
                : `广告上报被拒（${summary}），未换架；服务端仅认广告平台回调`;
            log('稀有商店', `等待 10 秒未换架：${detail}`);
            throw businessError('RARE_SHOP_AD_NOT_CONFIRMED', detail);
        }
        log('稀有商店', '货架已变化，广告刷新成功');
        return after;
    });
}

/**
 * 购买指定货架位。expected 用于购买前复核，抓包中的货架很便宜，
 * 一旦价格/物品/数量与页面展示不一致就拒绝下单。
 */
async function buySlot(indexInput: unknown, countInput: unknown, expected?: any): Promise<any> {
    const index = Number(indexInput);
    const count = Number(countInput);
    if (!Number.isSafeInteger(index) || index <= 0) throw businessError('INVALID_RARE_SHOP_SLOT', '货架位无效');
    if (!Number.isSafeInteger(count) || count <= 0 || count > 999) throw businessError('INVALID_RARE_SHOP_COUNT', '购买数量无效');

    return serialize(async () => {
        const before = await getShopInfo();
        const slot = before.goods.find((item: any) => item.index === index);
        if (!slot) throw businessError('RARE_SHOP_SLOT_STALE', '稀有种子已下架，请刷新后重试');
        if (expected) {
            const wantedItemId = Number(expected.itemId ?? expected.item_id);
            const wantedPriceId = Number(expected.priceId ?? expected.price_id);
            const wantedPrice = Number(expected.price);
            if (wantedItemId > 0 && wantedItemId !== slot.itemId) throw businessError('RARE_SHOP_SLOT_STALE', '稀有种子已变化，请刷新后重试');
            if (wantedPriceId > 0 && wantedPriceId !== slot.priceId) throw businessError('RARE_SHOP_PRICE_CHANGED', '币种已变化，请刷新后重试');
            if (Number.isFinite(wantedPrice) && wantedPrice >= 0 && wantedPrice !== slot.price) throw businessError('RARE_SHOP_PRICE_CHANGED', '价格已变化，请刷新后重试');
        }
        if (slot.remaining <= 0 || slot.priceId <= 0 || slot.price < 0 || slot.itemId <= 0) {
            throw businessError(slot.remaining <= 0 && slot.itemId > 0 ? 'RARE_SHOP_SOLD_OUT' : 'RARE_SHOP_SLOT_INVALID',
                slot.remaining <= 0 && slot.itemId > 0 ? '该稀有种子已售罄' : '货架数据不完整，请刷新后重试');
        }
        // 每次购买 1 颗种子，可买数量以「剩余库存」为准；限购总数只作上限兜底。
        if (count > slot.remaining) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子仅剩 ${slot.remaining} 颗`);
        }
        if (slot.totalLimit > 0 && count > slot.totalLimit) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子限购 ${slot.totalLimit} 颗`);
        }

        const body = types.RefreshShopBuyRequest.encode(types.RefreshShopBuyRequest.create({
            shop_id: toLong(RARE_SHOP_ID),
            source: toLong(BUY_SOURCE),
            index: toLong(index),
            count: toLong(count),
        })).finish();
        const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopBuy', body);
        const reply = types.RefreshShopBuyReply.decode(replyBody);
        const got = reply?.get_item || {};
        if (Number(got.id) !== slot.itemId) {
            throw businessError('RARE_SHOP_BUY_MISMATCH', '购买结果与货架不符，请打开背包确认');
        }
        return {
            goods: {
                index: toNum(reply?.goods?.index),
                itemId: toNum(reply?.goods?.item_id),
                remaining: toNum(reply?.goods?.item_count),
                totalLimit: toNum(reply?.goods?.bought_count),
                priceId: toNum(reply?.goods?.price_id),
                price: toNum(reply?.goods?.price),
            },
            itemId: toNum(got.id),
            itemCount: toNum(got.count),
            costId: toNum(reply?.cost_item?.id),
            costCount: toNum(reply?.cost_item?.count),
            nextRefreshTime: toNum(reply?.rotation?.next_refresh_time),
        };
    });
}

module.exports = {
    RARE_SHOP_ID,
    AD_UNIT_ID,
    GOLD_ITEM_ID: 1001,
    DIAMOND_ITEM_ID: 1004,
    BUY_SOURCE,
    decodeShop,
    getShopInfo,
    requestAd,
    reportAd,
    refreshWithAd,
    buySlot,
};
