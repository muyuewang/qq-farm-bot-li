import type { ScanChannel } from './types';
/**
 * 应用宝2：长连接注册 + 单次 OAuth 回调 + 按需续期的新链路。
 *
 * 旧 `appstore` 渠道仍保留设备 Cookie 流程。本渠道已接入扫码会话与独立刷新，
 * 阶段 5 保活/重连与阶段 6 真实验收完成前在注册表中保持不可用，默认渠道仍是旧应用宝。
 */
export declare const appstore2Channel: ScanChannel;
//# sourceMappingURL=appstore2.d.ts.map