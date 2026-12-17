/**
 * 场景装扮 + 宠物商店 + 道具店装扮（本地补丁，非上游）
 *
 * 数据来源（已通过 /api/debug/proto 实包取证，见 tools/captures/skin-shop-*.txt）：
 *   - gamepb.skinpb.SkinService.SkinsOwned     → 已拥有装扮（skin_id + slot_type）
 *   - gamepb.skinpb.SkinService.SkinsEquipped  → 各槽位当前装备
 *   - gamepb.skinpb.SkinService.Equip          → 装备/切换装扮（写操作）
 *   - gamepb.shoppb.ShopService.ShopInfo(3)    → 宠物商店商品（bought_num>0 表示已购）
 *   - gamepb.shoppb.ShopService.ShopInfo(4)    → 道具店，其中 type=18 为可购买的场景装扮
 *   - gamepb.shoppb.ShopService.BuyGoods       → 购买（写操作）
 *
 * 货币：回包只带 price 金额，币种由 Goods.json 的 price_id 决定：
 *   1001 金币 / 1002 点券 / 1004 钻石 / 1005 金豆豆。
 * 品质：ItemInfo.json 的 rarity(1-5) + rarity_color(十六进制)。
 * 只在 worker 线程调用（那里持有游戏连接）；主线程经 api_call 转发。
 */
export {};
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById, getShopGoodsById, getItemsByType } = require('../config/gameConfig');
const { toLong, toNum } = require('../utils/utils');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const SKIN_SERVICE = 'gamepb.skinpb.SkinService';
const PET_SHOP_ID = 3;   // 宠物店
const PROPS_SHOP_ID = 4; // 道具店（场景装扮在这里售卖，goods 20001~20007）
/** 狗粮物品 ID，与 services/pets.ts 的 DOG_FOOD_DURATIONS 一一对应。 */
const DOG_FOOD_ITEM_IDS = new Set([90004, 90005, 90006]);
/** 狗粮若也在宠物店/道具店动态下发，作为商城清单的回退；只扫这两个已知存在的商店。 */
const DOG_FOOD_SHOP_IDS = [3, 4];

function enc(typeName: string, obj: any): Buffer {
    const T = types[typeName];
    if (!T) throw new Error(`proto type not loaded: ${typeName}`);
    return Buffer.from(T.encode(T.create(obj)).finish());
}
function dec(typeName: string, buf: Buffer): any {
    const T = types[typeName];
    if (!T) throw new Error(`proto type not loaded: ${typeName}`);
    return T.toObject(T.decode(buf), { longs: String, bytes: String, defaults: false, arrays: true, objects: true });
}
// toNum 返回的是十进制字符串（便于 BigInt 场景），这里统一转成真正的 number。
function num(v: any): number { const n = Number(toNum(v)); return Number.isFinite(n) ? n : 0; }

// 货币元数据（id -> 名称/图标资源键）。图标走 getItemById 的 icon_res 映射，
// 本地若缺失则前端用占位图；这里至少把 name 与 currencyId 提供出来。
const CURRENCY_META: Record<number, { name: string }> = {
    1001: { name: '金币' },
    1002: { name: '点券' },
    1004: { name: '钻石' },
    1005: { name: '金豆豆' },
    1007: { name: '牧场币' },
    1008: { name: '活动币' },
};

function currencyDto(priceId: number): any {
    const meta = CURRENCY_META[priceId] || { name: `货币 ${priceId}` };
    return {
        id: priceId,
        name: meta.name,
        image: priceId > 0 ? getItemImageById(priceId) : '',
    };
}

/** 从 Goods.json 取某 goods 的币种 price_id。 */
function priceIdOf(goodsId: number): number {
    const cfg = getShopGoodsById(goodsId);
    return num(cfg?.price_id);
}

/** 品质信息（rarity 1-5 + rarity_color）。 */
function rarityOf(itemId: number): { rarity: number; rarityColor: string } {
    const item = getItemById(itemId);
    const color = String(item?.rarity_color || '').trim();
    return {
        rarity: Math.max(0, num(item?.rarity)),
        rarityColor: /^[0-9a-fA-F]{6}$/.test(color) ? `#${color}` : '',
    };
}

/**
 * 从官方 desc 解析活动来源与获取方式（本地补丁）。
 * 例：「【南瓜乐翻天】活动限定装扮…」→ source=南瓜乐翻天，acquire=活动限定。
 * 用 ItemInfo 的静态描述还原小程序里「活动限时获取」那一类的来源角标。
 */
function activityMetaOf(item: any): { source: string; acquire: string; activityOnly: boolean } {
    const desc = String(item?.desc || '');
    // 【装扮】【商店】【功能】是操作提示而非活动名，跳过，取第一个真正的活动括号。
    const noise = new Set(['装扮', '商店', '功能', '活动', '商城']);
    let source = '';
    for (const match of desc.matchAll(/【([^】]{1,20})】/g)) {
        const word = match[1].trim();
        if (word && !noise.has(word)) { source = word; break; }
    }
    let acquire = '';
    if (/SVIP/.test(desc)) acquire = 'SVIP 特权';
    else if (/联动/.test(desc)) acquire = '联动限定';
    else if (/活动限定/.test(desc)) acquire = '活动限定';
    else if (/活动获得/.test(desc)) acquire = '活动获得';
    else if (/限时/.test(desc)) acquire = '限时获取';
    else if (/商城/.test(desc)) acquire = '商城售卖';
    else if (/活动/.test(desc)) acquire = '活动获取';
    // 活动限定/限时/SVIP/联动 = 只能走活动，不在普通商店直接售卖
    const activityOnly = /SVIP|联动|活动限定|活动获得|限时|萌宠活动/.test(desc);
    return { source, acquire, activityOnly };
}

/**
 * 场景装扮「活动限时获取」清单（本地补丁）：从 ItemInfo 的 type=18 静态配置里，
 * 取出带活动/限定/SVIP/联动描述的全部装扮，按活动来源分组下发。
 * 这些装扮不在 SkinsOwned（未拥有）也不在商店在售列表里，面板原本完全看不到。
 * owned/equipped 与商店在售状态在调用处补齐。
 */
function buildActivityDecor(ownedIds: Set<number>, equippedIds: Set<number>, onSaleIds: Set<number>): any[] {
    const all = getItemsByType(18) || [];
    const list: any[] = [];
    for (const item of all) {
        const itemId = num(item?.id);
        if (!itemId) continue;
        const meta = activityMetaOf(item);
        // 只收活动/限定/SVIP/联动/商城相关的装扮（默认装扮等无描述来源的跳过）
        if (!meta.acquire && !meta.source) continue;
        const owned = ownedIds.has(itemId);
        const onSale = onSaleIds.has(itemId);
        // 已拥有或商店在售的仍展示（带状态），其余为纯「活动获取」
        list.push({
            itemId,
            skinId: itemId,
            name: item?.name || `装扮 ${itemId}`,
            image: getItemImageById(itemId), // 官方 skinIcon 已随资源同步到 seed_images，按 id 取图
            ...rarityOf(itemId),
            source: meta.source,
            acquire: meta.acquire,
            activityOnly: meta.activityOnly,
            owned,
            equipped: equippedIds.has(itemId),
            onSale,
            desc: String(item?.desc || ''),
        });
    }
    // 已拥有/在售优先，再按稀有度和 id 排，稳定展示
    list.sort((a, b) => {
        const av = (a.owned || a.onSale ? 0 : 1) - (b.owned || b.onSale ? 0 : 1);
        return av || b.rarity - a.rarity || a.itemId - b.itemId;
    });
    return list;
}

/**
 * 宠物「活动限时获取」清单（本地补丁）：从 ItemInfo 的 type=30 狗皮肤、type=8 犬只里，
 * 取带活动/联动/SVIP/限时描述、且不在宠物商店在售里的条目。
 */
function buildActivityPets(onSaleItemIds: Set<number>): any[] {
    const skins = getItemsByType(30) || [];
    const dogs = getItemsByType(8) || [];
    const list: any[] = [];
    for (const item of [...skins, ...dogs]) {
        const itemId = num(item?.id);
        if (!itemId || onSaleItemIds.has(itemId)) continue;
        const meta = activityMetaOf(item);
        if (!meta.acquire && !meta.source) continue;
        const kind = num(item?.type) === 8 ? 'dog' : 'skin';
        list.push({
            itemId,
            kind,
            name: item?.name || `宠物 ${itemId}`,
            image: getItemImageById(itemId),
            ...rarityOf(itemId),
            source: meta.source,
            acquire: meta.acquire,
            activityOnly: meta.activityOnly,
            desc: String(item?.desc || ''),
        });
    }
    list.sort((a, b) => b.rarity - a.rarity || a.itemId - b.itemId);
    return list;
}

/**
 * 场景装扮：已拥有 + 各槽位已装备 + 道具店里可购买的装扮商品。
 * 每件带 rarity / rarityColor 品质；可购买装扮带 currency/price/owned。
 */
async function getDecorState(): Promise<any> {
    const ownedReply = dec('SkinsOwnedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsOwned', enc('SkinsOwnedRequest', {}))).body);
    let equippedReply: any = null;
    try {
        equippedReply = dec('SkinsEquippedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsEquipped', enc('SkinsEquippedRequest', {}))).body);
    } catch { /* 装备回包失败不影响已拥有列表 */ }

    const owned = (ownedReply.skins || []).map((s: any) => {
        const id = num(s.skin_id);
        const item = getItemById(id);
        // 官方图标虽在 skinIcon 目录，但热同步已按物品 id 落到 seed_images（如 206012.png），
        // 直接走 getItemImageById 取图；缺图时返回空串，前端回退占位图。
        return {
            skinId: id,
            slotType: num(s.slot_type),
            name: item?.name || `装扮 ${id}`,
            image: getItemImageById(id),
            ...rarityOf(id),
            isNew: !!s.is_new,
        };
    });
    const equipped = new Map<number, number>();
    for (const s of (equippedReply?.skins || [])) equipped.set(num(s.slot_type), num(s.skin_id));

    // 按槽位分组，方便前端按「小屋/木牌/仓库/街道…」展示
    const slots: Record<string, any[]> = {};
    for (const d of owned) {
        const key = String(d.slotType);
        (slots[key] ||= []).push({ ...d, equipped: equipped.get(d.slotType) === d.skinId });
    }

    // 道具店(shop 4)里 type=18 的装扮 = 可购买清单
    let shopDecor: any[] = [];
    const onSaleDecorIds = new Set<number>();
    try {
        const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PROPS_SHOP_ID) }))).body);
        const ownedIds = new Set(owned.map((o: any) => o.skinId));
        shopDecor = (reply.goods_list || []).map((g: any) => {
            const itemId = num(g.item_id);
            const item = getItemById(itemId);
            if (!item || num(item.type) !== 18) return null; // 只留场景装扮
            onSaleDecorIds.add(itemId);
            const priceId = priceIdOf(num(g.id));
            const effectivePrice = (num(g.discount_price) > 0 && num(g.discount_start_time) > 0 && num(g.discount_end_time) > 0)
                ? num(g.discount_price) : num(g.price);
            return {
                goodsId: num(g.id),
                itemId,
                skinId: itemId,
                slotType: num(item.level) > 0 ? 0 : 0, // 装扮槽位以 SkinsOwned 为准；购买清单仅展示
                name: item.name,
                image: getItemImageById(itemId), // 官方 skinIcon 已随资源同步，按物品 id 取图
                ...rarityOf(itemId),
                priceId,
                currency: priceId ? currencyDto(priceId) : null,
                price: effectivePrice,
                originalPrice: effectivePrice < num(g.price) ? num(g.price) : 0,
                bought: num(g.bought_num),
                owned: ownedIds.has(itemId) || num(g.bought_num) > 0 || !!g.owned,
                unlocked: !!g.unlocked,
                limitCount: num(g.limit_count),
                conds: (g.show_conds || []).map((c: any) => ({ type: String(c.type || ''), params: String(c.params || '') })),
            };
        }).filter(Boolean);
    } catch { /* 道具店读取失败不影响已拥有装扮 */ }

    const ownedIds: Set<number> = new Set<number>(owned.map((o: any) => o.skinId));
    const equippedIds: Set<number> = new Set<number>(Array.from(equipped.values()).map((v: any) => num(v)));
    const activityDecor = buildActivityDecor(ownedIds, equippedIds, onSaleDecorIds);
    // 按活动来源分组（小程序里「活动限时获取」按活动归类）。
    const activityGroups: Record<string, any[]> = {};
    for (const d of activityDecor) {
        const key = d.source || d.acquire || '其他';
        (activityGroups[key] ||= []).push(d);
    }
    return {
        owned,
        equipped: Array.from(equipped.entries()).map(([slotType, skinId]) => ({ slotType, skinId })),
        slots,
        shopDecor,
        activityDecor,
        activityGroups,
    };
}

/** 宠物商店：商品列表 + 品质 + 币种图标 + 「买了没有」。 */
async function getPetShop(): Promise<any> {
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PET_SHOP_ID) }))).body);
    const goods = (reply.goods_list || []).map((g: any) => {
        const itemId = num(g.item_id);
        const item = getItemById(itemId);
        const bought = num(g.bought_num);
        const ownedFlag = !!g.owned || bought > 0;
        const priceId = priceIdOf(num(g.id));
        const effectivePrice = (num(g.discount_price) > 0 && num(g.discount_start_time) > 0 && num(g.discount_end_time) > 0)
            ? num(g.discount_price) : num(g.price);
        return {
            id: num(g.id),
            itemId,
            name: item?.name || `商品 ${itemId}`,
            image: getItemImageById(itemId),
            type: item?.type || 0,
            ...rarityOf(itemId),
            priceId,
            currency: priceId ? currencyDto(priceId) : null,
            price: effectivePrice,
            originalPrice: effectivePrice < num(g.price) ? num(g.price) : 0,
            bought,
            owned: ownedFlag,
            unlocked: !!g.unlocked,
            limitCount: num(g.limit_count),
            itemCount: num(g.item_count),
            conds: (g.conds || []).map((c: any) => ({ type: num(c.type), param: num(c.param) })),
            showConds: (g.show_conds || []).map((c: any) => ({ type: String(c.type || ''), params: String(c.params || '') })),
        };
    });
    const dogs = goods.filter((g: any) => g.type === 8);      // 犬只
    const skins = goods.filter((g: any) => g.type === 30);    // 狗皮肤
    const foods = goods.filter((g: any) => g.type === 9 || g.type === 38); // 狗粮/香肠
    // 活动限时获取：ItemInfo 里的联动/活动犬只与比熊时装，不在普通宠物店在售。
    const onSaleItemIds: Set<number> = new Set<number>(goods.map((g: any) => num(g.itemId)));
    const activityPets = buildActivityPets(onSaleItemIds);
    return { shopId: PET_SHOP_ID, goods, dogs, skins, foods, activityPets };
}

/**
 * 宠物装扮（本地补丁）：只返回装扮/时装，不含犬只与食物。
 * 看护页的犬只购买、旅行页的食物各走 /api/pet-shop，装扮页只用本接口，避免数据重复。
 * 数据源：宠物店(shop 3) type=30 在售皮肤 + ItemInfo 活动里的时装(kind=skin)。
 */
async function getPetDecor(): Promise<any> {
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PET_SHOP_ID) }))).body);
    const goods = (reply.goods_list || []).map((g: any) => {
        const itemId = num(g.item_id);
        const item = getItemById(itemId);
        const bought = num(g.bought_num);
        const priceId = priceIdOf(num(g.id));
        const effectivePrice = (num(g.discount_price) > 0 && num(g.discount_start_time) > 0 && num(g.discount_end_time) > 0)
            ? num(g.discount_price) : num(g.price);
        return {
            id: num(g.id),
            itemId,
            name: item?.name || `商品 ${itemId}`,
            image: getItemImageById(itemId),
            type: item?.type || 0,
            ...rarityOf(itemId),
            priceId,
            currency: priceId ? currencyDto(priceId) : null,
            price: effectivePrice,
            originalPrice: effectivePrice < num(g.price) ? num(g.price) : 0,
            bought,
            owned: !!g.owned || bought > 0,
            unlocked: !!g.unlocked,
            limitCount: num(g.limit_count),
        };
    });
    // 只保留在售装扮皮肤（type=30）；犬只(8)/食物(9,38) 一律不进本接口。
    const skins = goods.filter((g: any) => g.type === 30);
    // 活动限时时装：只留 kind=skin，联动犬/活动犬归看护页。
    const onSaleItemIds: Set<number> = new Set<number>(goods.map((g: any) => num(g.itemId)));
    const fashion = buildActivityPets(onSaleItemIds).filter((p: any) => p.kind === 'skin');
    return { skins, fashion };
}

/** 装备/切换场景装扮（写操作）。返回最新装备列表。 */
async function equipSkin(skinId: number, slotType: number): Promise<any> {
    const sid = num(skinId), st = num(slotType);
    if (!sid || !st) throw new Error('缺少 skin_id 或 slot_type');
    // 写前校验：确认该装扮确实已拥有
    const ownedReply = dec('SkinsOwnedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsOwned', enc('SkinsOwnedRequest', {}))).body);
    const match = (ownedReply.skins || []).find((s: any) => num(s.skin_id) === sid);
    if (!match) throw new Error('该装扮尚未拥有，无法装备');
    const actualSlot = num(match.slot_type) || st;
    await sendMsgAsync(SKIN_SERVICE, 'Equip', enc('EquipSkinRequest', { skin_id: toLong(sid), slot_type: toLong(actualSlot) }));
    // EquipReply 的 skins 字段回包不稳定，写后主动读回 SkinsEquipped 保证状态准确。
    const fresh = dec('SkinsEquippedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsEquipped', enc('SkinsEquippedRequest', {}))).body);
    return {
        equipped: (fresh.skins || []).map((s: any) => ({ skinId: num(s.skin_id), slotType: num(s.slot_type) })),
    };
}

/**
 * 狗粮在售商品（自动化用，只读）。
 *
 * ShopInfo 回包只给金额，币种由官方 Goods 配置的 price_id 决定，所以这里把
 * currencyId 一并带出：调用方必须确认是 1001 金币才允许自动购买，
 * 静态表里查不到商品时 currencyId=0，一律不猜币种、不发写请求。
 */
async function getDogFoodShop(): Promise<any[]> {
    for (const shopId of DOG_FOOD_SHOP_IDS) {
        let reply: any;
        try {
            reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(shopId) }))).body);
        } catch { continue; }
        const offers: any[] = [];
        for (const g of (reply.goods_list || [])) {
            const itemId = num(g.item_id);
            if (!DOG_FOOD_ITEM_IDS.has(itemId)) continue;
            const discountActive = num(g.discount_price) > 0 && num(g.discount_start_time) > 0 && num(g.discount_end_time) > 0;
            offers.push({
                shopId,
                goodsId: num(g.id),
                itemId,
                itemCount: Math.max(1, num(g.item_count)),
                currencyId: priceIdOf(num(g.id)),
                price: discountActive ? num(g.discount_price) : num(g.price),
                unlocked: !!g.unlocked,
                limitCount: num(g.limit_count),
                bought: num(g.bought_num),
            });
        }
        if (offers.length) return offers;
    }
    return [];
}

/** 购买商品（写操作）。goodsId/price 来自刚读取的商品，写前用 ShopInfo 复核价格防篡改。 */
async function buyShopGoods(shopId: number, goodsId: number, price: number, num_: number): Promise<any> {
    const sid = num(shopId), gid = num(goodsId), expectedPrice = num(price), count = Math.max(1, num(num_) || 1);
    if (!sid || !gid) throw new Error('缺少 shop_id 或 goods_id');
    // 写前复核：重新拉商店，确认商品存在且价格未变
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(sid) }))).body);
    const goods = (reply.goods_list || []).find((g: any) => num(g.id) === gid);
    if (!goods) throw new Error('商品已不在商店中，请刷新');
    if (!goods.unlocked) throw new Error('商品尚未解锁');
    const cfgPrice = num(goods.price);
    const discountActive = num(goods.discount_price) > 0 && num(goods.discount_start_time) > 0 && num(goods.discount_end_time) > 0;
    const currentPrice = discountActive ? num(goods.discount_price) : cfgPrice;
    if (expectedPrice !== currentPrice) throw new Error('商品价格已变化，请刷新后重试');
    const limit = num(goods.limit_count);
    const bought = num(goods.bought_num);
    if (limit > 0 && bought + count > limit) throw new Error('超过限购数量');
    const buyReply = dec('BuyGoodsReply', (await sendMsgAsync(SHOP_SERVICE, 'BuyGoods', enc('BuyGoodsRequest', {
        goods_id: toLong(gid), num: toLong(count), price: toLong(currentPrice), auto_add: true,
    }))).body);
    const getItems = (buyReply.get_items || []).map((it: any) => {
        const id = num(it.id);
        return { id, count: num(it.count), name: getItemById(id)?.name || `物品 ${id}`, image: getItemImageById(id) };
    });
    const costItems = (buyReply.cost_items || []).map((it: any) => {
        const id = num(it.id);
        return { id, count: num(it.count), name: id ? currencyDto(id).name : `物品 ${id}` };
    });
    return { goodsId: gid, count, getItems, costItems };
}

module.exports = { getDecorState, getPetShop, getPetDecor, getDogFoodShop, equipSkin, buyShopGoods };
