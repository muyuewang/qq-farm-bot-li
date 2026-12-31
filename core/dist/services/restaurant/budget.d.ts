export declare function summary(): {
    day: string;
    spent: Record<number, number>;
    pending: string;
};
export declare function observe(slot: any, count: number, costs: any[], confirmed: boolean): void;
export declare function unitPrice(dishId: number): number | null;
export declare function restockCount(slot: any, requested: number): Promise<{
    count: number;
    total: number;
}>;
export declare function spend(action: string, id: number, amount: number, send: () => Promise<any>, confirmed: (reply: any) => boolean): Promise<any>;
//# sourceMappingURL=budget.d.ts.map