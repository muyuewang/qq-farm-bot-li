export {};
/** 回包里的一个奖励条目。name / image 由本地配置表补齐，查不到时退回「物品#id」。 */
export interface GiftCodeRewardItem {
    id: number;
    count: number;
    name: string;
    image: string;
}
export interface DecodedRedeemReply {
    items: GiftCodeRewardItem[];
    message: string;
    bodyBytes: number;
}
export interface GiftCodeRedeemResult {
    code: string;
    items: GiftCodeRewardItem[];
    message: string;
    bodyBytes: number;
}
//# sourceMappingURL=giftcode.d.ts.map