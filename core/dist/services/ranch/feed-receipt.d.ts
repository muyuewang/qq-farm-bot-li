type FeedReceipt = {
    ok: true;
    used: bigint;
    remaining: string;
} | {
    ok: false;
    reason: string;
};
export declare function verifyFeedReceipt(plan: any, reply: any, before: any, after: any, balance: (bag: any, id: number) => {
    total: string;
}): FeedReceipt;
export {};
//# sourceMappingURL=feed-receipt.d.ts.map