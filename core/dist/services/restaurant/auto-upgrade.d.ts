export interface ParsedUpgradeNeed {
    furnitureType: string;
    targetLevel: number;
    count: number;
    requiredRestaurantLevel: number;
    costs: Array<{
        itemId: number;
        amount: number;
    }>;
    coinCost: number;
    coinOnly: boolean;
}
export interface TrackedFacilityInstance {
    instanceId: number;
    itemId: number;
    furnitureType: string;
    typeCode: number;
    level: number;
    placed: boolean;
}
export interface UpgradeCandidate {
    instanceId: number;
    itemId: number;
    furnitureType: string;
    typeCode: number;
    currentLevel: number;
    nextLevel: number;
    countIndex: number;
    requiredRestaurantLevel: number;
    coinCost: number;
}
export interface AutoUpgradeDeps {
    operateRestaurant?: (action: string, payload?: any) => Promise<any>;
    now?: () => number;
    cooldownMs?: number;
    accountKey?: string;
}
//# sourceMappingURL=auto-upgrade.d.ts.map