/*
 * 从 tools/json/allconfig 的官方配置表 + core/src/gameConfig/ItemInfo.json
 * 生成活动数据快照 core/src/activity-data/travel-2026122501.json。
 *
 * 卡片口径：ItemInfo 里 type=37 的 40 条就是「四川图鉴」40 张明信片
 * （与界面 0/40 一致），rarity 即卡片星级。
 *
 * Usage: node tools/build-travel-data.js
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const configDir = path.join(root, 'tools/json/allconfig');
const outFile = path.join(root, 'core/src/activity-data/travel-2026122501.json');

const load = (name) => {
    const raw = JSON.parse(fs.readFileSync(path.join(configDir, `${name}.json`), 'utf8'));
    return Array.isArray(raw) ? raw : Object.values(raw);
};

const pick = (row, keys) => keys.reduce((acc, key) => {
    if (row[key] !== undefined) acc[key] = row[key];
    return acc;
}, {});

const itemInfo = JSON.parse(fs.readFileSync(path.join(root, 'core/src/gameConfig/ItemInfo.json'), 'utf8'));
const items = Array.isArray(itemInfo) ? itemInfo : Object.values(itemInfo);
const itemById = new Map(items.map(row => [String(row.id), row]));

/** cocos 资源路径 → 素材文件名（.../img_petTrevelIcon_food6/spriteFrame → img_petTrevelIcon_food6）。 */
const iconName = (value) => {
    const segments = String(value || '').split('/').filter(Boolean);
    const index = segments.lastIndexOf('spriteFrame');
    return index > 0 ? segments[index - 1] : '';
};

// 卡图编号 = ItemInfo 里 type=37 的出现顺序（实测 img_petTravelCard_0 = 茶馆 = 1700001，
// img_petTravelCard_1 = 变脸 = 1700002）。这里不能按 id 重排，否则卡面全错位。
//
// 文案与解锁消耗以 Card.json 为准：它才有游戏内那句 desc（「戏台变脸，我忍不住轻汪一声」）
// 和 unlock_fragment_cost（变脸 10 / 茶馆 20）；ItemInfo 的 desc 只是名字。
const cardCfgById = new Map(load('Card').map(row => [String(row.id), row]));

const cards = items
    .filter(row => Number(row.type) === 37)
    .map((row, index) => {
        const cfg = cardCfgById.get(String(row.id)) || {};
        return {
            ...pick(row, ['id', 'rarity', 'rarity_color']),
            name: String(cfg.name || row.name || ''),
            desc: String(cfg.desc || ''),
            effectDesc: String(row.effectDesc || ''),
            /** 星级：Card.star_level 是界面显示的星数，ItemInfo.rarity 只用于配色 */
            star: Number(cfg.star_level) || Number(row.rarity) || 1,
            /** 解锁一张要多少卡牌碎片（Card.unlock_fragment_cost，10 / 20 不等） */
            cost: Number(cfg.unlock_fragment_cost) || 0,
            bookId: Number(cfg.book_id) || 0,
            canExchange: cfg.can_exchange !== false,
            image: iconName(cfg.icon_res) || `img_petTravelCard_${index}`,
        };
    });

const cities = load('TravelCity').map(row => ({
    ...pick(row, ['city_id', 'name', 'desc', 'is_lock_hide', 'card_list', 'food_list', 'collect_list', 'city_pos', 'city_icon', 'collection_series_id']),
    icon: iconName(row.city_icon),
}));

/** 旅行商店（MCGoods.shop_id=3）：食物与宠物犬都在这里卖，货币 1001=金币 / 1004=钻石。 */
const shopRows = load('MCGoods').filter(row => Number(row.shop_id) === 3);
const shopByItem = new Map(shopRows.map(row => [String(row.item_id), row]));
const currencyName = (id) => itemById.get(String(id))?.name || '';
const shopOf = (itemId) => {
    const row = shopByItem.get(String(itemId));
    if (!row)
        return null;
    return {
        // Goods.id 就是 TravelService.BuyGoods 请求的 goods_id（抓包 30001 → {1:30001,2:1}）
        goods_id: String(row.id || ''),
        price: Number(row.price_count) || 0,
        currency_id: String(row.price_id || ''),
        currency: currencyName(row.price_id),
        cond: String(row.conds || ''),
        item_count: Number(row.item_count) || 1,
        one_buy_count: Number(row.one_buy_count) || 1,
    };
};

// 收集奖励按界面文案落盘（5/10/20/30/40 种），道具名用 ItemInfo 反查。
const collectionRewards = [
    { target: 5, item_id: 1002, count: 200 },
    { target: 10, item_id: 1002, count: 200 },
    { target: 20, item_id: 610312, count: 1 },
    { target: 30, item_id: 1002, count: 300 },
    { target: 40, item_id: 1002, count: 688 },
].map(row => ({
    ...row,
    item_name: itemById.get(String(row.item_id))?.name || '',
    rarity: itemById.get(String(row.item_id))?.rarity ?? null,
    rarity_color: itemById.get(String(row.item_id))?.rarity_color ?? null,
}));

/**
 * 藏品出自哪个城市：TravelCity.collect_list 里列出该城的藏品 id。
 * 目前只有熊猫基地（4010601 / series 3002）挂着这 6 件，所以「获取途径」就写这个城市。
 */
const collectCity = new Map();
for (const city of cities) {
    for (const itemId of city.collect_list || []) {
        const key = String(itemId);
        if (!collectCity.has(key)) collectCity.set(key, String(city.name || ''));
    }
}
const collectCityOf = (itemId) => collectCity.get(String(itemId)) || '';

/**
 * 旅行纪念 · 文创藏品（界面「蜀不胜数」）。
 *
 * ItemInfo type=35 是珍藏室藏品，colletIcon 组 6（icon_collect_6_*）正好 6 个：
 * 730011 麻到成功 / 730012 京彩亮相 / 730013 笋野悠然 / 730014 茶颜观色 /
 * 730015 辣么滚烫 / 730016 耳听八方。素材已随 extraRes 下载到 collectIcon/。
 */
const collections = items
    .filter((row) => {
        if (Number(row.type) !== 35) return false;
        return /^icon_collect_6_[1-6]$/.test(iconName(row.icon_res));
    })
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map(row => ({
        ...pick(row, ['id', 'name', 'desc', 'effectDesc', 'rarity', 'rarity_color']),
        icon: iconName(row.icon_res),
        series: '蜀不胜数',
        // 获取途径：TravelCity.collect_list 指名这些藏品出自哪个城市（实测只有熊猫基地 4010601）
        city: collectCityOf(row.id),
    }));

/** 卡牌碎片·川蜀：ItemInfo 1010，用于兑换川蜀明信片卡牌。 */
const cardChip = (() => {
    const item = itemById.get('1010') || {};
    return {
        id: '1010',
        name: item.name || '卡牌碎片',
        desc: item.desc || '',
        effect_desc: item.effectDesc || '',
        rarity: item.rarity ?? null,
        icon: iconName(item.icon_res),
    };
})();

const data = {
    activity_id: '2026122501',
    group_id: '2026122500',
    generated_at: new Date().toISOString(),
    source: 'tools/json/allconfig/Travel*.json + core/src/gameConfig/ItemInfo.json',
    area: pick(load('TravelArea')[0], ['area_id', 'name', 'opened', 'all_citys', 'size', 'scale_limit']),
    cities,
    cards,
    collection_rewards: collectionRewards,
    foods: load('TravelFood').map((row) => {
        const item = itemById.get(String(row.food_id));
        return {
            ...pick(row, ['food_id', 'place_max', 'area_id', 'level', 'food_traveltime_min', 'effects', 'food_tag']),
            name: item?.name || '',
            icon: iconName(item?.icon_res),
            rarity: item?.rarity ?? null,
            rarity_color: item?.rarity_color ?? null,
            desc: item?.desc || '',
            shop: shopOf(row.food_id),
        };
    }),
    toys: load('TravelToy').map((row) => {
        const item = itemById.get(String(row.toy_id));
        return {
            ...pick(row, ['toy_id', 'toy_type', 'event_weights', 'desc']),
            name: item?.name || '',
            icon: iconName(item?.icon_res),
            rarity: item?.rarity ?? null,
        };
    }),
    dogs: load('TravelDog').map((row, index) => {
        const cfg = load('DogCfg').find(dog => Number(dog.id) === Number(row.dog_id)) || {};
        return {
            ...pick(row, ['dog_id', 'speed', 'skill_ids']),
            name: cfg.name || '',
            skill_desc: cfg.dog_skill_desc || '',
            icon: `icon_petTravel_dog_${index}`,
            shop: shopOf(row.dog_id),
        };
    }),
    events: load('TravelEvent').map(row => pick(row, ['event_id', 'event_type', 'name', 'desc'])),
    letters: load('TravelLetter').map(row => pick(row, ['letter_id', 'content', 'rewards'])),
    collections,
    card_chip: cardChip,
    /** 奖励道具 id → 名称（信件/结算里只有 id+count，界面要显示「20 金豆豆」） */
    item_names: Object.fromEntries(items.map(row => [String(row.id), String(row.name || '')])),
    levels: load('TravelLevel').map(row => pick(row, ['level', 'exp', 'unlock_skill_ids'])),
    skills: load('TravelSkill').map(row => pick(row, ['skill_id', 'name', 'desc'])),
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`wrote ${path.relative(root, outFile)} (${sizeKb} KB) cities=${cities.length} cards=${cards.length} foods=${data.foods.length} toys=${data.toys.length} letters=${data.letters.length}`);
