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
const cards = items
    .filter(row => Number(row.type) === 37)
    .map(row => pick(row, ['id', 'name', 'desc', 'effectDesc', 'rarity', 'rarity_color']))
    .sort((a, b) => Number(a.id) - Number(b.id));

const cities = load('TravelCity').map(row => pick(row, [
    'city_id', 'name', 'desc', 'is_lock_hide', 'card_list', 'food_list', 'city_pos', 'city_icon', 'collection_series_id',
]));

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

const data = {
    activity_id: '2026122501',
    group_id: '2026122500',
    generated_at: new Date().toISOString(),
    source: 'tools/json/allconfig/Travel*.json + core/src/gameConfig/ItemInfo.json',
    area: pick(load('TravelArea')[0], ['area_id', 'name', 'opened', 'all_citys', 'size', 'scale_limit']),
    cities,
    cards,
    collection_rewards: collectionRewards,
    foods: load('TravelFood').map(row => pick(row, ['food_id', 'place_max', 'area_id', 'level', 'food_traveltime_min', 'effects', 'food_tag'])),
    toys: load('TravelToy').map(row => pick(row, ['toy_id', 'toy_type', 'event_weights', 'desc'])),
    dogs: load('TravelDog').map(row => pick(row, ['dog_id', 'speed', 'skill_ids'])),
    events: load('TravelEvent').map(row => pick(row, ['event_id', 'event_type', 'name', 'desc'])),
    letters: load('TravelLetter').map(row => pick(row, ['letter_id', 'content', 'rewards'])),
    levels: load('TravelLevel').map(row => pick(row, ['level', 'exp', 'unlock_skill_ids'])),
    skills: load('TravelSkill').map(row => pick(row, ['skill_id', 'name', 'desc'])),
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`wrote ${path.relative(root, outFile)} (${sizeKb} KB) cities=${cities.length} cards=${cards.length} foods=${data.foods.length} toys=${data.toys.length} letters=${data.letters.length}`);
