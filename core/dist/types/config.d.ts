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
    task: boolean;
    fertilizer_gift: boolean;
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
    yishu_claim_seed: boolean;
    yishu_share: boolean;
    yishu_auto_sell: boolean;
    /** 小铺收购提成（好友把蜜薯卖进你的铺子产生）到账后自动领。 */
    yishu_claim_commission: boolean;
    /** 好友铺子当天都收满时，把剩下的卖给自己铺子（不浪费已收获的蜜薯）。 */
    yishu_sell_fallback_own: boolean;
    /** 每次比价扫描的好友数量上限，好友越多单轮读请求越多。 */
    yishu_scan_friend_limit: number;
    /** 两次比价之间的最小间隔（分钟），间隔内复用上一轮结果。 */
    yishu_scan_interval_minutes: number;
    /** 背包蜜薯达到这个数量才自动卖出。 */
    yishu_sell_min_count: number;
    /**
     * 到点之后才开始卖薯（"HH:MM"，空串 = 不限）。
     * 不做精准卡点：过了这个时刻，之后每一轮自动任务（10 分钟）都会按原逻辑卖。
     * 卖太早好友还没暴击、价格排后面；卖太晚高价铺子的额度又可能被别人吃满。
     */
    yishu_sell_after_time: string;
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
    /** @deprecated 旧的自动出游开关，已合并进 travel_auto_enabled；保留字段只为兼容旧配置。 */
    travel_auto_start_trip: boolean;
    travel_auto_buy_food: boolean;
    /** 库存为 0 时允许用来买食物的货币：默认只开金币 */
    travel_auto_buy_allow_gold: boolean;
    travel_auto_buy_allow_coupon: boolean;
    travel_auto_buy_allow_diamond: boolean;
    travel_auto_guard_swap: boolean;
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