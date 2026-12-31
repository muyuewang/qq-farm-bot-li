export {};
import type { ChannelId, ScanChannel } from './types';
/**
 * 渠道注册表 —— 接入新渠道的唯一改动点。
 *
 * 步骤：
 *   1. 在 channels/ 下新增实现 ScanChannel 的文件（见 types.ts 的契约）；
 *   2. 在 CHANNELS 里注册，并按想展示的顺序加进 CHANNEL_ORDER；
 *   3. 若渠道尚未开放或已失效，加进 UNAVAILABLE（下拉置灰 + 接口拒绝创建任务）。
 * service / 路由 / 前端列表都从这里读，不需要改动。
 */
declare const CHANNELS: Record<ChannelId, ScanChannel>;
export interface ChannelSummary {
    id: ChannelId;
    label: string;
    description: string;
    can_refresh: boolean;
    host_app_id: string;
    available: boolean;
}
/** 取渠道实现。显式传入优先，其次环境变量覆盖，最后回落默认渠道。 */
export declare function getChannel(channelId?: unknown): ScanChannel;
/** 按展示顺序列出渠道，失效渠道标注 available=false 供前端置灰。 */
export declare function listChannels(): ChannelSummary[];
/** 渠道是否仍可用于真实取码。路由与任务创建都以此为准，避免绕过前端直接调用失效渠道。 */
export declare function isChannelAvailable(channelId: unknown): boolean;
export declare function defaultChannel(): ChannelId;
export { CHANNELS };
//# sourceMappingURL=registry.d.ts.map