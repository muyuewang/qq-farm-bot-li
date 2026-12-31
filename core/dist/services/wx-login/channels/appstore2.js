"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.appstore2Channel = void 0;
const qr_flow_1 = require("../appstore2/qr-flow");
/**
 * 应用宝2：长连接注册 + 单次 OAuth 回调 + 按需续期的新链路。
 *
 * 旧 `appstore` 渠道仍保留设备 Cookie 流程。本渠道已接入扫码会话与独立刷新，
 * 阶段 5 保活/重连与阶段 6 真实验收完成前在注册表中保持不可用，默认渠道仍是旧应用宝。
 */
exports.appstore2Channel = {
    id: 'appstore2',
    label: '应用宝2',
    description: '微信扫码 · 新链路（独立续期）',
    hostAppId: qr_flow_1.APPSTORE2_OAUTH_APP_ID,
    canRefresh: true,
    buildOAuth() {
        throw new Error('应用宝2使用独立扫码会话，不能走旧 buildOAuth 流程');
    },
    exchange(_code, _ctx) {
        throw new Error('应用宝2使用独立授权兑换流程，不能走旧 exchange 流程');
    },
    refresh(credential, ctx) {
        return (0, qr_flow_1.refreshAppstore2Credential)(credential, ctx);
    },
    refreshTokensOnly(credential, ctx) {
        return (0, qr_flow_1.refreshAppstore2TokensOnly)(credential, ctx);
    },
    login: (0, qr_flow_1.createAppstore2LoginStrategy)(),
};
//# sourceMappingURL=appstore2.js.map