import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, FertilizerMode, GlobalConfig, IntervalConfig, LoginSettings, OfflineReminder, PlantingStrategy, QqBotPushConfig, QuietHoursConfig } from '../../types/config';
import { normalizeNotificationTypes } from '../../config/notification-types';
import { PUSHOO_CHANNELS } from '../../config/push-channels';
import { defaultQqBotPushConfig } from '../../config/qq-bot-push';
export {};

const { DEFAULT_TIME_ZONE, normalizeAutoCodeRefresh, normalizeTimeZone, resolveClientVersion } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchMarketAutomation } = require('../../config/ranch-automation');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');
// 以薯换福的「好友铺子分享标识」按 gid 一文件存放：每个账号进程只写自己那一个，
// 别的账号进程只读，避免多进程同时改同一个 JSON 互相覆盖。
const YISHU_SHARE_KEYS_DIR: string = getDataFile('yishu_share_keys');

const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ALLOWED_PLANTING_STRATEGIES.filter((s): s is BagSeedFallbackStrategy => s !== 'bag_priority');
const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);
const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES];
const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    notificationTypes: normalizeNotificationTypes(),
    channels: [],
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
};

const DEFAULT_LOGIN_SETTINGS: LoginSettings = {
    wechatQrLogin: true,
    // 扫码登录是本仓库的主要登录方式：compose 起 napcat profile 后， NapCat 地址由
    // NAPCAT_WEBUI_URL / NAPCAT_OPENAUTH_URL 给出，不需要用户在面板里再填一遍。
    qqQrLogin: true,
    napCatEndpoint: '',
    napCatSignature: '',
};

const DEFAULT_QQ_BOT_PUSH: QqBotPushConfig = defaultQqBotPushConfig();

const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        farm_illustrated: true,
        land_upgrade: true,
        friend: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        friend_close_help_harvest: true,
        friend_close_help_plant: true,
        task: true,
        fertilizer_gift: false,
        // 每日自动打开同气连枝礼包（101351）：当天开过就不再翻背包，跨日再开。
        open_companion_gift: true,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        // 稀有商店：每天自动看一次广告换架，默认只花金币，钻石位需要单独开启。
        rare_shop_auto_refresh: false,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
        rare_shop_purchase_notify: false,
        rare_shop_execute_time: '',
        rare_shop_stagger_minutes: 0,
        rare_shop_only_missing_illustrated: false,
        sell: true,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,
        // 默认跟随一键务农清理别人放置的道具（点燃烟花还能拿经验）；
        // 想留着自己点掉或录屏时再打开这个跳过开关。
        skip_auto_social_cleanup: false,
        show_manual_fertilizer: true,
        solar_calendar_claim_events: true,
        solar_calendar_claim_seasons: true,
        solar_calendar_answer_quiz: true,
        qingmei_auto_claim_seed: true,
        qingmei_auto_brew_sell: true,
        // 密友自动化默认关闭；开启后也只对用户显式选定的密友放道具。
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_gids: [],
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        // 宠物旅行自动化：常驻玩法，功能开关默认全开；
        // 买食物默认只花金币，点券 / 钻石要用户显式打开（1001/1002/1004）。
        travel_auto_enabled: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        // 出行初始道具（见面礼）：幂等领取，默认开
        travel_auto_claim_initial: true,
        // 旧字段保留给已有配置；自动出游现在只由 travel_auto_enabled 控制
        travel_auto_start_trip: true,
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        /** 高加点狗在看守时先收回，出发后让另一条狗接替看护 */
        travel_auto_guard_swap: true,
        /** 收件箱里的好友赠卡（含重复卡折成的碎片）默认自动收下 */
        travel_auto_claim_card: true,
        /** 图鉴进度达标就自动领取对应档位奖励（幂等，已领的不会重复发） */
        travel_auto_claim_book_progress: true,
        /** 文创藏品收集到后自动激活（0→1 星，只激活不额外升星） */
        travel_auto_activate_collection: true,
        /** 藏品评分达标后自动领取档位奖励（一次打包领所有达标档） */
        travel_auto_claim_collection_score: true,
        /** 看护剩余不足目标天数时自动补狗粮；30 分钟检查一次 */
        pet_auto_feed: true,
        pet_auto_feed_target_days: 3,
        /** 允许用点券买狗粮：默认关，只花金币；钻石永不自动花 */
        pet_auto_feed_use_coupon: false,
        /** 同游邀请 / 接受默认关：必须先勾白名单，否则等于给全部好友发邀请 */
        travel_auto_invite: false,
        travel_auto_accept_invite: false,
        travel_auto_invite_uids: [],
        travel_auto_accept_uids: [],
        // QQ 餐厅日常自动化：默认关闭，由餐厅策略设置单独开启。
        restaurant_auto_enabled: false,
        restaurant_auto_task: false,
        restaurant_auto_activity_claim: false,
        /** 商城「每日福利」等免费限购商品：随餐厅自动化一并自动领取，默认开启 */
        restaurant_auto_mall_free: true,
        restaurant_auto_mall_daily_welfare: true,
        restaurant_auto_mall_opening_share: true,
        restaurant_auto_clean_trash: false,
        restaurant_auto_clean_social_items: false,
        restaurant_auto_use_items: false,
        /** 自动摆放餐厅装饰道具（大麦 / 满堂红 / 彩蝶迎宾），默认关闭，与外卖道具分开 */
        restaurant_auto_use_decor: false,
        /** 自动将餐厅鲜花送给指定好友；默认关闭，目标好友必须显式配置 */
        restaurant_auto_gift_decor: false,
        restaurant_decor_gift_gids: [],
        restaurant_auto_study_fast: false,
        restaurant_max_actions: 10,
        restaurant_max_seconds: 20,
        restaurant_restock_target: 100,
        restaurant_coin_limit: 5000,
        restaurant_coin_daily: 20000,
        restaurant_voucher_daily: 0,
        restaurant_diamond_daily: 0,
        restaurant_voucher_reserve: 0,
        restaurant_diamond_reserve: 0,
        /** 自动购买外卖（厨神券 / 钻石拆分为独立开关与份数，默认关闭、每类 1 份） */
        restaurant_auto_buy_takeout: false,
        restaurant_auto_buy_takeout_count: 1,
        restaurant_auto_buy_takeout_voucher: false,
        restaurant_auto_buy_takeout_voucher_count: 1,
        restaurant_auto_buy_takeout_diamond: false,
        restaurant_auto_buy_takeout_diamond_count: 1,
        /** 自动购买外卖 · 限时商店（默认关闭，与礼包商店分开控制） */
        restaurant_auto_buy_takeout_limited_voucher: false,
        restaurant_auto_buy_takeout_limited_diamond: false,
        restaurant_auto_buy_takeout_limited_diamond_count: 1,
        restaurant_auto_study: false,
        restaurant_auto_recall_study: false,
        restaurant_auto_research_recipe: false,
        restaurant_auto_select_dish: false,
        restaurant_auto_hire: false,
        restaurant_auto_restock: false,
        restaurant_auto_claim_reward: false,
        restaurant_auto_patrol: false,
        restaurant_auto_mooch: false,
        restaurant_auto_place_items: false,
        /** 自动升级餐厅设施（桌椅、灶台、出餐台、学艺台及金币皮肤/装饰）：默认关闭，只花美食金币 */
        restaurant_auto_upgrade_facilities: false,
        restaurant_interval_minutes: 30,
        restaurant_coin_reserve: 0,
        restaurant_daily_coin_limit: 0,
        restaurant_hire_hours: 6,
        restaurant_hire_limit: 0,
        restaurant_hire_roles: [1, 2, 3],
        /** 自动招聘是否允许无特长加成的员工 */
        restaurant_hire_allow_no_buff: true,
        /** 自动招聘是否按员工特长等级匹配雇佣时长 */
        restaurant_hire_duration_by_grade: true,
        restaurant_hire_hours_grade0: 6,
        restaurant_hire_hours_grade1: 6,
        restaurant_hire_hours_grade2: 12,
        restaurant_hire_hours_grade3: 24,
        /** 自动解雇低特长员工并替换高特长候选人 */
        restaurant_auto_dismiss: false,
        restaurant_dismiss_min_grade: 2,
        restaurant_auto_replace_placeholder: true,
        restaurant_auto_hire_require_specialty: false,
        restaurant_staff_wake_enabled: true,
        restaurant_friend_gids: [],
        restaurant_friend_blacklist: [],
        restaurant_quiet_enabled: false,
        restaurant_quiet_start: '23:00',
        restaurant_quiet_end: '07:00',
        restaurant_study_limit: 0,
        restaurant_restock_threshold: 30,
        restaurant_restock_count: 0,
        restaurant_dish_strategy: 'level',
        restaurant_main_dish: 0,
        restaurant_side_dish: 0,
        restaurant_fallback_strategy: 'none',
        restaurant_inventory_first: true,
        restaurant_allow_stock_loss: false,
        restaurant_decor_budget: 0,
        restaurant_auto_reveal_hint: false,
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    intervals: {
        farm: 2,
        farmMin: 20,
        farmMax: 25,
        friendMin: 20,
        friendMax: 25,
        helpMin: 20,
        helpMax: 25,
        stealMin: 20,
        stealMax: 25,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
    },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    ranchFriendBlacklist: [],
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    stealDelaySeconds: 1,
    plantOrderRandom: true,
    plantDelaySeconds: 2,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeAutoAcceptHarvestStealHarvest(input: unknown, fallback: number = 8): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(9999, base));
}

function normalizeAutoAcceptHarvestStealSteal(input: unknown, fallback: number = 1): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(9999, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level'): BagSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy as BagSeedFallbackStrategy)) return strategy as BagSeedFallbackStrategy;
    return fallback;
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals : {} as Partial<IntervalConfig>;
    const toSec = (v: unknown, d: number): number => Math.max(1, Number.parseInt(v as string, 10) || d);
    const farm = toSec(src.farm, 2);

    let farmMin = toSec(src.farmMin, farm);
    let farmMax = toSec(src.farmMax, farm);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    let helpMin = toSec(src.helpMin, 10);
    let helpMax = toSec(src.helpMax, 10);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 10);
    let stealMax = toSec(src.stealMax, 10);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpMin, stealMin));
    let friendMax = toSec(src.friendMax, Math.min(helpMax, stealMax));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        friendMin,
        friendMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    } as IntervalConfig;
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRanchMarketAutomation(base.automation)
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'restaurant_friend_gids' || key === 'restaurant_friend_blacklist' || key === 'restaurant_hire_roles'
            || key === 'restaurant_decor_gift_gids') {
            (automation as any)[key] = [...(srcAutomation[key] ?? automation[key])];
            continue;
        }
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
            automation[key] = [...(srcAutomation[key] ?? automation[key])];
            continue;
        }
        if (srcAutomation[key] !== undefined) (automation as any)[key] = (srcAutomation as any)[key];
    }

    const rawBlacklist: number[] = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];
    const rawRanchFriendBlacklist: number[] = Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        ranchFriendBlacklist: rawRanchFriendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy),
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: base.autoAcceptHarvestStealEnabled !== undefined
            ? !!base.autoAcceptHarvestStealEnabled
            : DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: normalizeAutoAcceptHarvestStealHarvest(base.autoAcceptHarvestStealHarvest, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealHarvest),
        autoAcceptHarvestStealSteal: normalizeAutoAcceptHarvestStealSteal(base.autoAcceptHarvestStealSteal, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealSteal),
    };
}

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

/**
 * 自动化里的时间项 "HH:MM"（卖薯开始时间、稀有商店执行时段）。
 * 空串 / 非法值一律当「不限时段」，避免把界面输错的东西变成「永远不做」；
 * 历史存档中被 `!!value` 折成 false 的值也必须还原成空串，否则下拉框会显示 "false"。
 */
function normalizeAutomationTime(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const match = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(raw);
    if (!match) return '';
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return '';
    const clampedHour = Math.max(0, Math.min(23, hour));
    const clampedMinute = Math.max(0, Math.min(59, minute));
    return `${String(clampedHour).padStart(2, '0')}:${String(clampedMinute).padStart(2, '0')}`;
}

/**
 * 单个 automation 键的归一。两处写入路径（`normalizeAccountConfig` 读账号存档、
 * `applyConfigSnapshot` 保存设置页）必须共用这一份，否则选法配置会被另一处 `!!v` 布尔化：
 * 2026-10-19 的 bug 就是雇佣班次/特长在保存时被折成 true，再读回来落回默认档。
 * `current` 是该键归一前的现值，非法值一律回到它而不是硬编码默认。
 */
function normalizeAutomationValue(key: string, value: unknown, current: any): any {
    if (key === 'fertilizer') {
        return normalizeFertilizerMode(value, current);
    }
    if (key === 'fertilizer_land_types') {
        return normalizeFertilizerLandTypes(value, current);
    }
    if (key.startsWith('ranch_')) {
        return normalizeRanchSetting(key, value);
    }
    if (key === 'fertilizer_smart_seconds') {
        return Math.max(30, Math.min(3600, Number(value) || 300));
    }
    // "HH:MM" 是字符串项，不夹取就会被折成 true，闸门直接失效。
    if (key === 'rare_shop_execute_time') {
        return normalizeAutomationTime(value);
    }
    // 稀有商店错峰是数字项，0 不能折成 false；false 读回来会在输入框里显示异常。
    if (key === 'rare_shop_stagger_minutes') {
        return Math.max(0, Math.min(59, Math.floor(Number(value) || 0)));
    }
    // 密友自动化的间隔与多选 GID 同理：不显式归一会被下面的 `!!value` 折成 true。
    if (key === 'close_friend_auto_interval_minutes') {
        return Math.max(5, Math.min(1440, Number.parseInt(String(value), 10) || 30));
    }
    // 看护目标天数是数字项：不归一就会被 `!!value` 折成 true（等于 1 天）。
    if (key === 'pet_auto_feed_target_days') {
        return Math.max(1, Math.min(30, Math.floor(Number(value)) || 3));
    }
    if (key.startsWith('restaurant_')) return require('../../config/restaurant-policy').normalizeOption(key, value, current);
    if (key === 'close_friend_auto_gids') {
        return Array.isArray(value)
            ? [...new Set(value.map(gid => String(gid).trim()).filter(gid => /^[1-9]\d*$/.test(gid)))]
            : [];
    }
    // 同游邀请 / 接受白名单同理：数组项显式归一，别被末尾的 `!!value` 折成 true。
    if (key === 'travel_auto_invite_uids' || key === 'travel_auto_accept_uids') {
        return Array.isArray(value)
            ? [...new Set(value.map(uid => String(uid).trim()).filter(uid => /^[1-9]\d{4,19}$/.test(uid)))]
            : [];
    }
    return !!value;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        // 旧账号同时关闭补栏与金券升级时保留手动解锁。
        if (src.automation.ranch_activate_shed === undefined && src.automation.ranch_upgrade === false && src.automation.ranch_buy === false) {
            cfg.automation.ranch_activate_shed = false;
        }
        for (const [k, v] of Object.entries(migrateRanchMarketAutomation(src.automation))) {
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            (cfg.automation as any)[k] = normalizeAutomationValue(k, v, (cfg.automation as any)[k]);
        }
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy);
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    if (src.autoAcceptHarvestStealEnabled !== undefined && src.autoAcceptHarvestStealEnabled !== null) {
        cfg.autoAcceptHarvestStealEnabled = !!src.autoAcceptHarvestStealEnabled;
    }

    if (src.autoAcceptHarvestStealHarvest !== undefined && src.autoAcceptHarvestStealHarvest !== null) {
        cfg.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(src.autoAcceptHarvestStealHarvest, cfg.autoAcceptHarvestStealHarvest);
    }

    if (src.autoAcceptHarvestStealSteal !== undefined && src.autoAcceptHarvestStealSteal !== null) {
        cfg.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(src.autoAcceptHarvestStealSteal, cfg.autoAcceptHarvestStealSteal);
    }

    return cfg;
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    ui: {
        theme: 'light',
    },
    loginSettings: { ...DEFAULT_LOGIN_SETTINGS },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    qqBotPush: { ...DEFAULT_QQ_BOT_PUSH, eventKeys: [...DEFAULT_QQ_BOT_PUSH.eventKeys] },
    // 全局发件箱：默认空凭据，等管理员在面板里配；也可用 BOT_SMTP_* 环境变量预置。
    smtp: {
        host: process.env.BOT_SMTP_HOST || '',
        port: Number.parseInt(process.env.BOT_SMTP_PORT || '465', 10),
        secure: String(process.env.BOT_SMTP_SECURE || 'true') !== 'false',
        user: process.env.BOT_SMTP_USER || '',
        pass: process.env.BOT_SMTP_PASS || '',
        fromName: process.env.BOT_SMTP_FROM_NAME || 'QQ农场 Bot',
    },
    systemConfig: null,
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // offlineReminder / qqBotPush normalization done in global-config
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                globalConfig.offlineReminder = data.offlineReminder;
            }
            if (data.qqBotPush && typeof data.qqBotPush === 'object') {
                globalConfig.qqBotPush = data.qqBotPush;
            }
            if (data.smtp && typeof data.smtp === 'object') {
                globalConfig.smtp = {
                    ...globalConfig.smtp,
                    ...data.smtp,
                    port: Number.parseInt(data.smtp.port, 10) || globalConfig.smtp.port,
                    secure: data.smtp.secure !== false,
                };
            }

            if (data.loginSettings && typeof data.loginSettings === 'object') {
                globalConfig.loginSettings = {
                    wechatQrLogin: typeof data.loginSettings.wechatQrLogin === 'boolean'
                        ? data.loginSettings.wechatQrLogin
                        : DEFAULT_LOGIN_SETTINGS.wechatQrLogin,
                    qqQrLogin: typeof data.loginSettings.qqQrLogin === 'boolean'
                        ? data.loginSettings.qqQrLogin
                        : DEFAULT_LOGIN_SETTINGS.qqQrLogin,
                    napCatEndpoint: typeof data.loginSettings.napCatEndpoint === 'string'
                        ? data.loginSettings.napCatEndpoint.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatEndpoint,
                    napCatSignature: typeof data.loginSettings.napCatSignature === 'string'
                        ? data.loginSettings.napCatSignature.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatSignature,
                };
            }

            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                const savedVersion = savedDeviceVersion || savedTopVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: deviceOs,
                    timeZone: normalizeTimeZone(data.systemConfig.timeZone || DEFAULT_TIME_ZONE),
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                    // setSystemConfig 会把这两个字段写进 store.json，但这里的白名单没把它们
                    // 带回来，于是每次重启都被静默重置成默认值：用户关掉「掉线自动重登」
                    // （或「重启自动登录账号」）后，过一次启动就又变成开启。
                    autoCodeRefresh: normalizeAutoCodeRefresh(data.systemConfig.autoCodeRefresh),
                    autoStartAccounts: data.systemConfig.autoStartAccounts !== false,
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    YISHU_SHARE_KEYS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    DEFAULT_QQ_BOT_PUSH,
    DEFAULT_LOGIN_SETTINGS,
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeTimeString,
    normalizeIntervals,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    normalizeAccountConfig,
    normalizeAutomationValue,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
};
