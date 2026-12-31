import type { RecipeTrials } from './auto-recipes';
export interface StudyHostDishMark {
    recipeId: number;
    level: number;
    isMain: boolean;
}
export interface StudyHostMark {
    status: 'learnable' | 'exhausted' | 'locked' | 'busy';
    checkedAt: number;
    myLevel: number;
    cuisineId?: number;
    hostRestaurantLevel?: number;
    hostFarmLevel?: number;
    learnableDishes?: StudyHostDishMark[];
    nextUnlockLevel?: number;
    maxDishLevel?: number;
    hasLearnableSide?: boolean;
    lastCode?: number;
    busyUntil?: number;
}
interface Quote {
    key: string;
    label: string;
    amount: number;
    currency: number;
    swap?: {
        slotId: number;
        currentId: number;
        stock: number;
    };
    /** 外卖购买路的额度键；同一键共享当日额度。缺省按货币维度（voucher / diamond）。 */
    quota?: string;
    /** 覆盖配置份数的当日上限；用于「买满服务端限购」的场景（大麦每日限购 2 个）。 */
    cap?: number;
}
export declare function makeGuard(auto: any, snapshot: any, scope?: {
    file: any;
    legacyAccount: any;
    legacy: any;
    day: any;
}): {
    perform: (q: Quote, run: () => Promise<any>) => Promise<any>;
    availableCoins: () => Promise<number>;
    takeoutLeft: (currency: number, quota?: string, cap?: number) => number;
    report: () => {
        pending: {
            id: string;
            label: string;
            createdAt: number;
            message: string;
            currency: number;
            amount: number;
        }[];
        day: string;
        spent: number;
        vouchers: number;
        diamonds: number;
        voucherSpent?: number;
        diamondSpent?: number;
        /** 各外卖购买路（voucher / diamond / limited_voucher / limited_diamond）的当日已购份数。 */
        takeoutCounts?: Record<string, number>;
        runs: number;
        lastRunAt: number;
        lastMessage: string;
        paused: boolean;
    };
    acknowledge: (id: string) => {
        pending: {
            id: string;
            label: string;
            createdAt: number;
            message: string;
            currency: number;
            amount: number;
        }[];
        day: string;
        spent: number;
        vouchers: number;
        diamonds: number;
        voucherSpent?: number;
        diamondSpent?: number;
        /** 各外卖购买路（voucher / diamond / limited_voucher / limited_diamond）的当日已购份数。 */
        takeoutCounts?: Record<string, number>;
        runs: number;
        lastRunAt: number;
        lastMessage: string;
        paused: boolean;
    };
    finish: (message: string) => void;
    isPending: (key: string) => boolean;
    isSlotPending: (slotId: number) => boolean;
    mustSellOut: (slotId: number, dishId: number) => boolean;
    getTrials: (recipeId: number) => RecipeTrials;
    saveTrials: (recipeId: number, trials: RecipeTrials) => void;
    getStudyHosts: () => Record<string, StudyHostMark>;
    saveStudyHost: (hostGid: string, mark: StudyHostMark) => void;
};
export declare function automationReport(id?: string): any;
export declare function automationPreview(): any;
export {};
//# sourceMappingURL=auto-budget.d.ts.map