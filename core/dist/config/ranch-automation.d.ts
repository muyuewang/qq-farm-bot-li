declare const RANCH_FEED_STAGES: readonly ["any", "longest", "to_production", "near_harvest"];
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export declare const RANCH_NEAR_HARVEST_MS: number;
export declare const RANCH_AUTOMATION_DEFAULTS: {
    ranch_harvest: boolean;
    ranch_buy: boolean;
    ranch_activate_shed: boolean;
    ranch_upgrade: boolean;
    ranch_sell: boolean;
    ranch_market_organic: boolean;
    ranch_market_organic_poop: boolean;
    ranch_market_organic_pinecone: boolean;
    ranch_market_discount_pinecone: boolean;
    ranch_grass: boolean;
    ranch_grass_buy: boolean;
    ranch_grass_threshold_percent: number;
    ranch_fill_cans: boolean;
    ranch_feed_normal: boolean;
    ranch_feed_normal_stage: RanchFeedStage;
    ranch_feed_organic: boolean;
    ranch_feed_organic_stage: RanchFeedStage;
    ranch_clean: boolean;
    ranch_stroke: boolean;
    ranch_friend_steal: boolean;
    ranch_friend_produce: boolean;
    ranch_friend_clean: boolean;
    ranch_friend_mosquito: boolean;
    ranch_task: boolean;
    ranch_illustrated: boolean;
    ranch_share: boolean;
    ranch_daily_benefit: boolean;
    ranch_lab_auto: boolean;
    ranch_decor_place: boolean;
    ranch_decor_gift: boolean;
    ranch_open_shiny_gift: boolean;
    ranch_check_minutes: number;
    ranch_strategy: "level" | "preferred" | "bag_priority";
    ranch_bag_fallback: "level" | "preferred";
    ranch_coop_animal: number;
    ranch_shed_animal: number;
    ranch_coop_cub_priority: number[];
    ranch_shed_cub_priority: number[];
};
export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export declare const RANCH_SWITCH_KEYS: string[];
export declare const RANCH_ANIMAL_OPTIONS: {
    value: number;
    label: string;
    kind: string;
}[];
export declare function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[];
export declare const RANCH_MARKET_SWITCH_BY_CURRENCY: {
    readonly 7002: "ranch_market_organic_poop";
    readonly 1008: "ranch_market_organic_pinecone";
};
export declare const RANCH_MARKET_SWITCH_KEYS: ("ranch_market_organic_poop" | "ranch_market_organic_pinecone")[];
/** 折扣松果开关的键名：只兑松果计价、且当前折扣生效（折后价严格低于原价）的有机化肥。 */
export declare const RANCH_MARKET_DISCOUNT_PINECONE_KEY = "ranch_market_discount_pinecone";
/** 全部集市兑换开关：用于「只开集市开关时要排入巡查」排除普通自家动作。 */
export declare const RANCH_MARKET_ALL_KEYS: readonly [...("ranch_market_organic_poop" | "ranch_market_organic_pinecone")[], "ranch_market_discount_pinecone"];
/** 旧配置的总开关只填充缺失的新字段，已明确设置的独立开关优先。 */
export declare function migrateRanchMarketAutomation(input: Record<string, any>): Record<string, any>;
/** 该货币的集市兑换是否启用：普通开关（或旧总开关）开了即启用；松果额外认「只买折扣」开关。 */
export declare function isRanchMarketCurrencyEnabled(input: Record<string, any>, currencyId: number): boolean;
export declare function isRanchMarketEnabled(input: Partial<RanchAutomationConfig> & Record<string, any>): boolean;
export {};
//# sourceMappingURL=ranch-automation.d.ts.map