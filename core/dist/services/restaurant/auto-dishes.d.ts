interface PlanItem {
    slotId: number;
    name: string;
    reason: string;
    count: number;
    cost: number;
}
export declare const AUTO_STOCK_SWAP: unique symbol;
export declare function lowestPriceSlot(slots: any[], kind: number): any | undefined;
export declare function previewKitchen(snapshot: any, auto: any, guard: any): Promise<{
    items: PlanItem[];
    estimatedCost: number;
    notes: string[];
}>;
export declare function runKitchen(snapshot: any, auto: any, guard: any): Promise<{
    changed: boolean;
    detail: string;
}>;
export {};
//# sourceMappingURL=auto-dishes.d.ts.map