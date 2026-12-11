"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHANNELS = void 0;
exports.getChannel = getChannel;
exports.listChannels = listChannels;
exports.isChannelAvailable = isChannelAvailable;
exports.defaultChannel = defaultChannel;
const appstore_1 = require("./appstore");
const gameassist_1 = require("./gameassist");
const ldplayer_1 = require("./ldplayer");
/**
 * 渠道注册表 —— 接入新渠道的唯一改动点。
 *
 * 步骤：
 *   1. 在 channels/ 下新增实现 ScanChannel 的文件（见 types.ts 的契约）；
 *   2. 在 CHANNELS 里注册，并按想展示的顺序加进 CHANNEL_ORDER；
 *   3. 若上游尚未开放或已失效，加进 UNAVAILABLE（下拉置灰 + 接口拒绝创建任务）。
 * service / 路由 / 前端列表都从这里读，不需要改动。
 */
const CHANNELS = {
    gameassist: gameassist_1.gameassistChannel,
    ldplayer: ldplayer_1.ldplayerChannel,
    appstore: appstore_1.appstoreChannel,
};
exports.CHANNELS = CHANNELS;
/** 默认渠道：应用宝授权入口已被上游关闭，改用同宿主的手游助手。 */
const DEFAULT_CHANNEL = 'gameassist';
/** 下拉顺序：可用渠道在前，失效渠道保留展示便于解释历史问题。 */
const CHANNEL_ORDER = ['gameassist', 'ldplayer', 'appstore'];
/**
 * 上游已关闭、实测取不到凭据的渠道。
 * - appstore：`pcyyb_oauth` 对任何 code 都返回 403 / -107。
 * 保留实现与展示，等上游恢复后只需从这里移除。
 */
const UNAVAILABLE = ['appstore'];
function isChannelId(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CHANNELS, value);
}
/** 取渠道实现。显式传入优先，其次环境变量覆盖，最后回落默认渠道。 */
function getChannel(channelId) {
    const configured = String(process.env.WX_SCAN_CHANNEL || '').trim().toLowerCase();
    if (isChannelId(channelId))
        return CHANNELS[channelId];
    if (isChannelId(configured))
        return CHANNELS[configured];
    return CHANNELS[DEFAULT_CHANNEL];
}
/** 按展示顺序列出渠道，失效渠道标注 available=false 供前端置灰。 */
function listChannels() {
    return CHANNEL_ORDER.map((id) => {
        const channel = CHANNELS[id];
        return {
            id,
            label: channel.label,
            description: channel.description,
            can_refresh: channel.canRefresh,
            host_app_id: channel.hostAppId,
            available: !UNAVAILABLE.includes(id),
        };
    });
}
/** 渠道是否仍可用于真实取码。路由与任务创建都以此为准，避免绕过前端直接调用失效渠道。 */
function isChannelAvailable(channelId) {
    return isChannelId(channelId) && !UNAVAILABLE.includes(channelId);
}
function defaultChannel() {
    return getChannel().id;
}
//# sourceMappingURL=registry.js.map