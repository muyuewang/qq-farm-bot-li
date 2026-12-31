export interface Round {
    auto: Record<string, any>;
    valid: () => boolean;
    deadline: number;
    writes: number;
    snapshot?: any;
    tasks?: any;
    prices: Map<string, number>;
    balances: Map<number, number>;
    reason?: string;
    limitReached?: boolean;
}
export declare const currentRound: () => Round;
export declare const withRound: (context: Round, run: () => Promise<any>) => Promise<any>;
/** 网关明确表示请求尚未发出时，整轮让路，不把连接压力计为业务失败。 */
export declare function stopOnGatewayYield(cause: any): boolean;
export declare function guard(write?: boolean): Error | null;
export declare function checkpoint(write?: boolean): void;
//# sourceMappingURL=round.d.ts.map