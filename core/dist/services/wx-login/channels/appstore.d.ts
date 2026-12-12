export {};
import type { OAuthSpec, ScanChannel } from './types';
/** 应用宝宿主与小游戏运行时身份。 */
export declare const APPSTORE_APP_ID = "wxd44977328b36e647";
/** 官方客户端身份与回调页来源，OAuth 网关同时校验这两项。 */
export declare const YYB_CLIENT_UA = "YYBAppClient/5.10.8200.6949";
export declare const WEIXIN_REFERER = "https://open.weixin.qq.com/";
/** 32 位小写十六进制 guid，与桌面客户端形态一致。 */
export declare function newAppStoreGuid(): string;
/**
 * 通过 subscribe 网关注册 guid：TLS WebSocket 发 PING 控制帧
 * （负载 {"guid":"<guid>","type":2}），收到 PONG 才算激活。
 * 未注册的 guid 在 OAuth 回调会被网关直接拒绝（403 / -107）。
 */
export declare function registerAppStoreGuid(guid: string, timeoutMs?: number): Promise<void>;
/** 可注入的 guid 注册入口：运行时走真实 WebSocket，测试里替换成桩。 */
export declare const guidRegistrar: {
    current: (guid: string, timeoutMs?: number) => Promise<void>;
};
export declare function buildOAuthUrl(appId: string, redirectUri: string, state: string, extra?: Record<string, string>): OAuthSpec;
export interface LoginBufferIdentity {
    openid: string;
    accessToken: string;
    refreshToken?: string;
}
/**
 * 用 openid + access_token 换 loginBuffer。应用宝与手游助手共用这个接口与签名，
 * 差别只在凭据来源与刷新端点；宿主 AppID 由凭据自身声明的宿主决定。
 */
export declare function requestLoginBuffer(identity: LoginBufferIdentity, timeoutMs: number): Promise<{
    loginBuffer: string;
    hostAppId: string;
}>;
export declare function fetchNickname(openid: string, accessToken: string, guid: string, timeoutMs: number): Promise<string>;
/**
 * 应用宝渠道：先经 subscribe 网关注册 32 位 guid，guid 同时充当 OAuth state
 * 并在回调时作为 Cookie 携带；换 buffer、刷新与手游助手共用同一套接口。
 * OAuth 网关同时校验：guid 已注册、state/Cookie guid 一致、客户端 UA、微信 Referer。
 */
export declare const appstoreChannel: ScanChannel;
//# sourceMappingURL=appstore.d.ts.map