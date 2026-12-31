"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHANNELS = void 0;
exports.getChannel = getChannel;
exports.listChannels = listChannels;
exports.isChannelAvailable = isChannelAvailable;
exports.defaultChannel = defaultChannel;
const appstore_1 = require("./appstore");
const appstore2_1 = require("./appstore2");
const gameassist_1 = require("./gameassist");
const ldplayer_1 = require("./ldplayer");
/**
 * 渠道注册表 —— 接入新渠道的唯一改动点。
 *
 * 步骤：
 *   1. 在 channels/ 下新增实现 ScanChannel 的文件（见 types.ts 的契约）；
 *   2. 在 CHANNELS 里注册，并按想展示的顺序加进 CHANNEL_ORDER；
 *   3. 若渠道尚未开放或已失效，加进 UNAVAILABLE（下拉置灰 + 接口拒绝创建任务）。
 * service / 路由 / 前端列表都从这里读，不需要改动。
 */
const CHANNELS = {
    gameassist: gameassist_1.gameassistChannel,
    ldplayer: ldplayer_1.ldplayerChannel,
    appstore: appstore_1.appstoreChannel,
    appstore2: appstore2_1.appstore2Channel,
};
exports.CHANNELS = CHANNELS;
/** 默认渠道：PC 应用宝（guid 注册修复后恢复），支持自动连回。 */
const DEFAULT_CHANNEL = 'appstore';
/** 下拉顺序：默认渠道在前。 */
const CHANNEL_ORDER = ['appstore', 'appstore2', 'gameassist', 'ldplayer'];
/**
 * 临时停用的渠道。应用宝扫码链路（guid 注册 + UA/Referer/state 校验）已修复，
 * 实测通过后保持此列表为空；后续若某渠道再次失效，把 id 加回即可置灰。
 */
const UNAVAILABLE = [];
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