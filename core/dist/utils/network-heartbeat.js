"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HeartbeatMonitor = void 0;
class HeartbeatMonitor {
    dependencies;
    lastHeartbeatMono = 0;
    lastInboundMono = 0;
    misses = 0;
    silentMisses = 0;
    constructor(dependencies) {
        this.dependencies = dependencies;
        this.reset();
    }
    reset(now = this.dependencies.now()) {
        this.lastHeartbeatMono = now;
        this.lastInboundMono = now;
        this.misses = 0;
        this.silentMisses = 0;
    }
    noteInbound(now = this.dependencies.now()) {
        this.lastInboundMono = now;
        // 收到服务端任意入站帧说明连接在此时仍活跃，清零“入站静默后连续失拍”计数；
        // 总 misses 保持不变，确保网关健康退避继续压住业务请求直到心跳真正恢复。
        this.silentMisses = 0;
    }
    noteSuccess(now = this.dependencies.now()) {
        this.lastHeartbeatMono = now;
        this.misses = 0;
        this.silentMisses = 0;
    }
    noteFailure(now = this.dependencies.now()) {
        this.misses += 1;
        this.silentMisses += 1;
        const inboundSilenceMs = Math.max(0, now - this.lastInboundMono);
        const heartbeatSilenceMs = Math.max(0, now - this.lastHeartbeatMono);
        return {
            misses: this.misses,
            silentMisses: this.silentMisses,
            inboundSilenceMs,
            heartbeatSilenceMs,
            shouldTerminate: this.dependencies.shouldTerminate(this.silentMisses, inboundSilenceMs),
        };
    }
    getMissCount() {
        return this.misses;
    }
    getSilentMissCount() {
        return this.silentMisses;
    }
    getSilence(now = this.dependencies.now()) {
        return {
            inboundMs: Math.max(0, now - this.lastInboundMono),
            heartbeatMs: Math.max(0, now - this.lastHeartbeatMono),
        };
    }
}
exports.HeartbeatMonitor = HeartbeatMonitor;
//# sourceMappingURL=network-heartbeat.js.map