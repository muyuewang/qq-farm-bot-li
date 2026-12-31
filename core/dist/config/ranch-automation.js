"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RANCH_MARKET_ALL_KEYS = exports.RANCH_MARKET_DISCOUNT_PINECONE_KEY = exports.RANCH_MARKET_SWITCH_KEYS = exports.RANCH_MARKET_SWITCH_BY_CURRENCY = exports.RANCH_ANIMAL_OPTIONS = exports.RANCH_SWITCH_KEYS = exports.RANCH_AUTOMATION_DEFAULTS = exports.RANCH_NEAR_HARVEST_MS = void 0;
exports.normalizeRanchSetting = normalizeRanchSetting;
exports.migrateRanchMarketAutomation = migrateRanchMarketAutomation;
exports.isRanchMarketCurrencyEnabled = isRanchMarketCurrencyEnabled;
exports.isRanchMarketEnabled = isRanchMarketEnabled;
const ranch_animals_1 = require("./ranch-animals");
const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest'];
exports.RANCH_NEAR_HARVEST_MS = 10 * 60_000;
exports.RANCH_AUTOMATION_DEFAULTS = {
    ranch_harvest: true,
    ranch_buy: true,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    // 只买「正在打折」的松果换化肥（折后价低于原价且在有效期内）；默认关闭，
    // 与 ranch_market_organic_pinecone（原价也买）互不替代，想只买折扣就只开这一项。
    ranch_market_discount_pinecone: false,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_feed_normal: true,
    // 默认仅在最长生长阶段使用普通罐头，避免把时长浪费在产出最短的阶段。
    ranch_feed_normal_stage: 'longest',
    ranch_feed_organic: true,
    ranch_feed_organic_stage: 'near_harvest',
    ranch_clean: true,
    ranch_stroke: true,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_lab_auto: true,
    ranch_decor_place: true,
    ranch_decor_gift: true,
    // 每日自动打开背包里的闪耀礼包（300001）：当天开过就不再翻背包，跨日再开。
    ranch_open_shiny_gift: true,
    ranch_check_minutes: 5,
    ranch_strategy: 'level',
    ranch_bag_fallback: 'level',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_cub_priority: [],
    ranch_shed_cub_priority: [],
};
exports.RANCH_SWITCH_KEYS = Object.keys(exports.RANCH_AUTOMATION_DEFAULTS).filter(key => typeof exports.RANCH_AUTOMATION_DEFAULTS[key] === 'boolean');
exports.RANCH_ANIMAL_OPTIONS = [...ranch_animals_1.animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));
function normalizeRanchSetting(key, value) {
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback') {
        const allowed = key === 'ranch_strategy' ? ['level', 'preferred', 'bag_priority'] : ['level', 'preferred'];
        if (!allowed.includes(String(value)))
            throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !exports.RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => ranch_animals_1.cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set(value)];
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean')
        throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}
exports.RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: 'ranch_market_organic_poop',
    1008: 'ranch_market_organic_pinecone',
};
exports.RANCH_MARKET_SWITCH_KEYS = Object.values(exports.RANCH_MARKET_SWITCH_BY_CURRENCY);
/** 折扣松果开关的键名：只兑松果计价、且当前折扣生效（折后价严格低于原价）的有机化肥。 */
exports.RANCH_MARKET_DISCOUNT_PINECONE_KEY = 'ranch_market_discount_pinecone';
/** 全部集市兑换开关：用于「只开集市开关时要排入巡查」排除普通自家动作。 */
exports.RANCH_MARKET_ALL_KEYS = [...exports.RANCH_MARKET_SWITCH_KEYS, exports.RANCH_MARKET_DISCOUNT_PINECONE_KEY];
/** 旧配置的总开关只填充缺失的新字段，已明确设置的独立开关优先。 */
function migrateRanchMarketAutomation(input) {
    const result = { ...input };
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of exports.RANCH_MARKET_SWITCH_KEYS) {
            if (result[key] === undefined)
                result[key] = result.ranch_market_organic;
        }
    }
    return result;
}
/** 该货币的集市兑换是否启用：普通开关（或旧总开关）开了即启用；松果额外认「只买折扣」开关。 */
function isRanchMarketCurrencyEnabled(input, currencyId) {
    const key = exports.RANCH_MARKET_SWITCH_BY_CURRENCY[currencyId];
    if (!key)
        return false;
    if ((input[key] ?? input.ranch_market_organic) === true)
        return true;
    return currencyId === 1008 && input[exports.RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true;
}
function isRanchMarketEnabled(input) {
    if (exports.RANCH_MARKET_SWITCH_KEYS.some(key => (input[key] ?? input.ranch_market_organic) === true))
        return true;
    // 折扣松果开关是新增项，不吃旧总开关回退，没明确打开就是关的。
    return input[exports.RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true;
}
//# sourceMappingURL=ranch-automation.js.map