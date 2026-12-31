export {};
import type { ScanChannel } from './types';
/**
 * 雷电模拟器：换票据接口直接把 base64 loginBuffer 放在 data 字段里，
 * 没有中间 openid/token，也没有任何刷新能力（一次性票据）。
 */
export declare const ldplayerChannel: ScanChannel;
//# sourceMappingURL=ldplayer.d.ts.map