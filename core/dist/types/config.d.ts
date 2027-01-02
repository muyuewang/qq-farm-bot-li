import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
export {};
export type PlantingStrategy = 'preferred' | 'level' | 'max_exp' | 'max_fert_exp' | 'max_profit' | 'max_fert_profit' | 'bag_priority';
export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority'>;
export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';
export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';
export interface AutomationConfig extends RanchAutomationConfig {
    farm: boolean;
    farm_harvest_tiangong: boolean;
    farm_push: boolean;
    farm_illustrated: boolean;
    land_upgrade: boolean;
    friend: boolean;
    friend_auto_accept: boolean;
    friend_help_exp_limit: boolean;
    friend_steal: boolean;
    friend_help: boolean;
    friend_bad: boolean;
    friend_help_protect_dog_ignore_exp_limit: boolean;
    /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友顺带帮收成熟作物 */
    friend_close_help_harvest: boolean;
    /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友用自己背包种子帮种空地 */
    friend_close_help_plant: boolean;
    task: boolean;
    fertilizer_gift: boolean;
    /** 每日自动打开同气连枝礼包（101351，农场侧）。 */
    open_companion_gift: boolean;
    fertilizer_buy_organic: boolean;
    fertilizer_buy_normal: boolean;
    mystery_shop_auto_buy: boolean;
    mystery_shop_allow_gold: boolean;
    mystery_shop_allow_coupon: boolean;
    mystery_shop_allow_gold_bean: boolean;
    mystery_shop_allow_diamond: boolean;
    mystery_shop_arrival_notify: boolean;
    mystery_shop_purchase_notify: boolean;
    rare_shop_auto_refresh: boolean;
    rare_shop_allow_gold: boolean;
    rare_shop_allow_diamond: boolean;
    rare_shop_purchase_notify: boolean;
    /** 每日执行时刻 "HH:MM"，空串表示随轮询立即执行。 */
    rare_shop_execute_time: string;
    /** 错峰分钟数：实际执行时间 = 时刻 + 按账号派生的 0..N 分钟偏移。 */
    rare_shop_stagger_minutes: number;
    /** 只买图鉴未解锁的种子。 */
    rare_shop_only_missing_illustrated: boolean;
    sell: boolean;
    fertilizer: FertilizerMode;
    fertilizer_multi_season: boolean;
    fertilizer_land_types: FertilizerLandType[];
    fertilizer_smart_seconds: number;
    skip_own_weed_bug: boolean;
    /**
     * 巡田自动务农时跳过清理农场里已放置的互动道具（烟花 / 小兔子 / 大葱 / 青蛙）。
     * 关掉自动清理后，这些道具会留在场上等农场主手动点燃，方便和朋友互动；
     * 但同种道具同时在场上限为 1，不清理就无法继续放置。
     */
    skip_auto_social_cleanup: boolean;
    show_manual_fertilizer: boolean;
    solar_calendar_claim_events: boolean;
    solar_calendar_claim_seasons: boolean;
    solar_calendar_answer_quiz: boolean;
    /** 琼酿换万金：每天自动领取黑布林种子 */
    qingmei_auto_claim_seed: boolean;
    /** 琼酿换万金：有黑布林时自动三轮酿造，分享后按 1.5 倍出售 */
    qingmei_auto_brew_sell: boolean;
    close_friend_auto_enabled: boolean;
    close_friend_auto_interval_minutes: number;
    /** 选定密友 GID；留空表示只领奖、不对任何好友放道具。 */
    close_friend_auto_gids: string[];
    close_friend_auto_place_item: boolean;
    close_friend_auto_claim_reward: boolean;
    /** 宠物旅行自动化：领奖 / 出游 / 买食物 / 看护换岗，默认全开 */
    travel_auto_enabled: boolean;
    travel_auto_claim_letter: boolean;
    travel_auto_claim_settle: boolean;
    travel_auto_claim_pass: boolean;
    /** 出行初始道具（见面礼）：空请求、服务端幂等，重复调用不会重复发奖。 */
    travel_auto_claim_initial: boolean;
    /** @deprecated 旧的自动出游开关，已合并进 travel_auto_enabled；保留字段只为兼容旧配置。 */
    travel_auto_start_trip: boolean;
    travel_auto_buy_food: boolean;
    /** 库存为 0 时允许用来买食物的货币：默认只开金币 */
    travel_auto_buy_allow_gold: boolean;
    travel_auto_buy_allow_coupon: boolean;
    travel_auto_buy_allow_diamond: boolean;
    travel_auto_guard_swap: boolean;
    /** 自动收取好友赠来的明信片（重复卡会由服务端折成碎片，一并收下） */
    travel_auto_claim_card: boolean;
    /** 自动领取四川图鉴（卡册）进度达标但还没领的档位奖励 */
    travel_auto_claim_book_progress: boolean;
    /** 自动激活文创藏品（0→1 星，只激活不升星） */
    travel_auto_activate_collection: boolean;
    /** 藏品总评分达标后自动领取对应档位的评分奖励（一次打包领取所有达标档） */
    travel_auto_claim_collection_score: boolean;
    /** 自动邀请同游：只在出发后 60 分钟窗口内、且只邀请白名单里的好友 */
    travel_auto_invite: boolean;
    /** 自动接受同游邀请：只接受白名单里的好友，自己已在旅行中时不接受 */
    travel_auto_accept_invite: boolean;
    /** 宠物看护自动化：剩余时长低于目标时自动补狗粮（背包优先，不足时按允许的币种买） */
    pet_auto_feed: boolean;
    /** 目标看护时长（天，1~30，默认 3）：低于该值才补，不会一路堆到 30 天上限 */
    pet_auto_feed_target_days: number;
    /** 允许用点券(1002)买狗粮；默认关，关闭时只认金币(1001)，钻石永不自动花 */
    pet_auto_feed_use_coupon: boolean;
    /** 自动邀请白名单（好友 uid；空列表=一个都不邀请，不是「全部」） */
    travel_auto_invite_uids: string[];
    /** 自动接受白名单（好友 uid；空列表=一个都不接受） */
    travel_auto_accept_uids: string[];
    /** QQ 餐厅日常自动化：总开关默认关闭 */
    restaurant_auto_enabled: boolean;
    restaurant_auto_task: boolean;
    restaurant_auto_activity_claim: boolean;
    restaurant_auto_mall_free: boolean;
    restaurant_auto_mall_daily_welfare: boolean;
    restaurant_auto_mall_opening_share: boolean;
    restaurant_auto_clean_trash: boolean;
    restaurant_auto_clean_social_items: boolean;
    restaurant_auto_use_items: boolean;
    restaurant_auto_use_decor: boolean;
    restaurant_auto_gift_decor: boolean;
    restaurant_decor_gift_gids: string[];
    restaurant_auto_study_fast: boolean;
    restaurant_max_actions: number;
    restaurant_max_seconds: number;
    restaurant_restock_target: number;
    restaurant_coin_limit: number;
    restaurant_coin_daily: number;
    restaurant_voucher_daily: number;
    restaurant_diamond_daily: number;
    restaurant_voucher_reserve: number;
    restaurant_diamond_reserve: number;
    restaurant_auto_buy_takeout: boolean;
    restaurant_auto_buy_takeout_count: number;
    restaurant_auto_study: boolean;
    restaurant_auto_recall_study: boolean;
    restaurant_auto_research_recipe: boolean;
    restaurant_auto_select_dish: boolean;
    restaurant_auto_hire: boolean;
    restaurant_auto_restock: boolean;
    restaurant_auto_claim_reward: boolean;
    restaurant_auto_patrol: boolean;
    restaurant_auto_mooch: boolean;
    restaurant_auto_place_items: boolean;
    /** 餐厅设施自动升级：餐厅等级与美食金币足够时，自动调用 UpgradeFurniture 将桌椅与灶台从 1 级升至 5 级（不改动装修布局、不买摆件/地毯/皮肤，仅用美食金币、不花钻石） */
    restaurant_auto_upgrade_facilities: boolean;
    restaurant_auto_buy_takeout_voucher: boolean;
    restaurant_auto_buy_takeout_voucher_count: number;
    restaurant_auto_buy_takeout_diamond: boolean;
    restaurant_auto_buy_takeout_diamond_count: number;
    restaurant_auto_buy_takeout_limited_voucher: boolean;
    restaurant_auto_buy_takeout_limited_diamond: boolean;
    restaurant_auto_buy_takeout_limited_diamond_count: number;
    restaurant_interval_minutes: number;
    restaurant_coin_reserve: number;
    restaurant_daily_coin_limit: number;
    restaurant_hire_hours: number;
    restaurant_hire_limit: number;
    restaurant_hire_roles: number[];
    restaurant_hire_allow_no_buff: boolean;
    restaurant_hire_duration_by_grade: boolean;
    restaurant_hire_hours_grade0: number;
    restaurant_hire_hours_grade1: number;
    restaurant_hire_hours_grade2: number;
    restaurant_hire_hours_grade3: number;
    restaurant_auto_dismiss: boolean;
    restaurant_dismiss_min_grade: number;
    /** 允许自动替换无特长/占位员工（默认开启，不受「高阶特长自动辞退」限制） */
    restaurant_auto_replace_placeholder: boolean;
    /** 仅雇佣有特长员工（默认关闭；开启后不雇佣无特长占位员工，空位将等待高阶候选） */
    restaurant_auto_hire_require_specialty: boolean;
    /** 启用员工/高阶候选到期后准点唤醒（默认开启） */
    restaurant_staff_wake_enabled: boolean;
    restaurant_friend_gids: string[];
    restaurant_friend_blacklist: string[];
    restaurant_quiet_enabled: boolean;
    restaurant_quiet_start: string;
    restaurant_quiet_end: string;
    restaurant_study_limit: number;
    restaurant_restock_threshold: number;
    restaurant_restock_count: number;
    restaurant_dish_strategy: 'level' | 'exp' | 'profit' | 'preferred';
    restaurant_main_dish: number;
    restaurant_side_dish: number;
    restaurant_fallback_strategy: 'none' | 'level' | 'exp' | 'profit';
    restaurant_inventory_first: boolean;
    restaurant_allow_stock_loss: boolean;
    restaurant_decor_budget: number;
    restaurant_auto_reveal_hint: boolean;
}
export interface IntervalConfig {
    farm: number;
    farmMin: number;
    farmMax: number;
    friendMin: number;
    friendMax: number;
    helpMin: number;
    helpMax: number;
    stealMin: number;
    stealMax: number;
    [key: string]: number;
}
export interface QuietHoursConfig {
    enabled: boolean;
    start: string;
    end: string;
    continueFarm: boolean;
}
export interface AccountConfig {
    automation: AutomationConfig;
    plantingStrategy: PlantingStrategy;
    preferredSeedId: number;
    intervals: IntervalConfig;
    friendQuietHours: QuietHoursConfig;
    knownFriendGids: number[];
    knownFriendGidSyncCooldownSec: number;
    friendsListCacheTtlSec: number;
    friendBlacklist: number[];
    ranchFriendBlacklist: number[];
    plantBlacklist: number[];
    stealDelaySeconds: number;
    plantOrderRandom: boolean;
    plantDelaySeconds: number;
    fertilizerBuyOrganicCount: number;
    fertilizerBuyOrganicThresholdHours: number;
    fertilizerBuyNormalCount: number;
    fertilizerBuyNormalThresholdHours: number;
    fertilizerBuyCheckIntervalMinutes: number;
    /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
    emailClaimHour: number;
    bagSeedPriority: number[];
    /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
    bagSeedMultiLandReservationEnabled: boolean;
    /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
    bagSeedLandTypes: Record<string, FertilizerLandType[]>;
    bagSeedFallbackStrategy: BagSeedFallbackStrategy;
    autoAcceptFriendMinLevel: number;
    autoAcceptRequireOwnLevel: boolean;
    autoAcceptHarvestStealEnabled: boolean;
    autoAcceptHarvestStealHarvest: number;
    autoAcceptHarvestStealSteal: number;
}
export interface OfflineReminderChannel {
    channel: string;
    enabled: boolean;
    endpoint: string;
    token: string;
    secret: string;
}
export interface OfflineReminder {
    notificationTypes: NotificationTypes;
    channels: OfflineReminderChannel[];
    channel: string;
    endpoint: string;
    token: string;
    secret: string;
    title: string;
    msg: string;
    offlineDeleteSec: number;
}
/** QQ 机器人单聊推送（重要日志）配置 */
export interface QqBotPushUser {
    openid: string;
    nickname: string;
    avatar: string;
    lastSeenAt: number;
}
export interface QqBotPushConfig {
    /** 推送渠道里的总开关：关闭时卡片隐藏、服务不启动（默认关闭） */
    channelEnabled: boolean;
    enabled: boolean;
    appId: string;
    appSecret: string;
    openid: string;
    eventKeys: string[];
    batchWindowSec: number;
    dailyLimit: number;
    minuteLimit: number;
    includeIcons: boolean;
    includeAvatars: boolean;
    showAccount: boolean;
    offlineNotify: boolean;
    reloginEnabled: boolean;
    /** 账号ID -> 接收用户 openid 列表；未配置的账号用默认 openid */
    accountRoutes?: Record<string, string[]>;
    discoveredUsers?: QqBotPushUser[];
}
export interface UIConfig {
    theme: 'light' | 'dark';
}
export interface LoginSettings {
    wechatQrLogin: boolean;
    qqQrLogin: boolean;
    napCatEndpoint: string;
    napCatSignature: string;
}
export interface DeviceInfo {
    os: string;
    clientVersion: string;
    sysSoftware: string;
    network: string;
    memory: string;
    deviceId: string;
    userAgent: string;
}
export interface AutoCodeRefreshConfig {
    /** 掉线重登：账号掉线后等待一段时间自动续期并重登。 */
    offlineEnabled: boolean;
    offlineDelaySeconds: number;
}
export interface SystemConfig {
    serverUrl: string;
    clientVersion: string;
    clientVersionUpdatedAt?: number;
    wxClientVersion: string;
    wxClientVersionUpdatedAt?: number;
    platform: string;
    os: string;
    timeZone: string;
    deviceInfo: DeviceInfo;
    autoCodeRefresh?: AutoCodeRefreshConfig;
    /** 服务启动后是否自动拉起已保存账号（系统级，默认开启）。 */
    autoStartAccounts?: boolean;
}
/** 全局发件箱配置：所有「邮箱」推送渠道共用这一份。 */
export interface SmtpConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    fromName: string;
}
export interface GlobalConfig {
    accountConfigs: Record<string, AccountConfig>;
    defaultAccountConfig: AccountConfig;
    ui: UIConfig;
    loginSettings: LoginSettings;
    offlineReminder: OfflineReminder;
    qqBotPush: QqBotPushConfig;
    smtp: SmtpConfig;
    systemConfig: SystemConfig | null;
}
//# sourceMappingURL=config.d.ts.map