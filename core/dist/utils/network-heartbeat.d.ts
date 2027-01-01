export {};
/**
 * 心跳健康度监控。
 *
 * 原来 lastHeartbeatMono / lastInboundMono / heartbeatMissCount 三个变量散落在
 * network.ts 模块作用域，连接建立、入站消息、心跳成功/失败四处分别修改，
 * 「何时判定连接死亡」的规则又藏在 keepalive-policy。这里把状态与判定收拢为对象，
 * 并允许注入时钟与终止策略，便于验证连续失败与静默时长边界。
 */
export interface HeartbeatMonitorDependencies {
    now: () => number;
    shouldTerminate: (misses: number, inboundSilenceMs: number) => boolean;
}
export interface HeartbeatFailure {
    misses: number;
    silentMisses: number;
    inboundSilenceMs: number;
    heartbeatSilenceMs: number;
    shouldTerminate: boolean;
}
export declare class HeartbeatMonitor {
    private readonly dependencies;
    private lastHeartbeatMono;
    private lastInboundMono;
    private misses;
    private silentMisses;
    constructor(dependencies: HeartbeatMonitorDependencies);
    reset(now?: number): void;
    noteInbound(now?: number): void;
    noteSuccess(now?: number): void;
    noteFailure(now?: number): HeartbeatFailure;
    getMissCount(): number;
    getSilentMissCount(): number;
    getSilence(now?: number): {
        inboundMs: number;
        heartbeatMs: number;
    };
}
//# sourceMappingURL=network-heartbeat.d.ts.map