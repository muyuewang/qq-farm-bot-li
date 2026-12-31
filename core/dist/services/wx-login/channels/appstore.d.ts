export {};
import type { OAuthSpec, ScanChannel } from './types';
/** 应用宝宿主与小游戏运行时身份。 */
export declare const APPSTORE_APP_ID = "wxd44977328b36e647";
/**
 * 官方应用宝客户端请求头（来自 2026-12-15 应用宝扫码 HAR）。
 * 二维码页、轮询、OAuth 回调都使用同一串完整 CEF UA；只写短 UA 会让网关回调失败。
 */
export declare const YYB_CLIENT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) YYBAppClient/5.10.8100.6910 Safari/537.36";
/**
 * 应用宝扫码的 OAuth state 用本机设备 guid（32 位小写十六进制），
 * 且必须与 qq.com Cookie 里的 guid 值一致。2026-12-15 实测：同一 code 携带
 * 设备身份 Cookie 集、state=guid 时 pcyyb_oauth 返回 302 + RC_SUCCESS；
 * 缺 Cookie 或 state 对不上都会被判 403 -107 RC_NO_AUTH_ERR。
 */
/** 官方二维码 iframe 从应用宝个人页发起，回调则从微信授权页发起。 */
export declare const YYB_QR_REFERER = "https://pc.yyb.qq.com/";
export declare const WEIXIN_REFERER = "https://open.weixin.qq.com/";
/** 32 位小写十六进制 guid，与桌面客户端形态一致。 */
export declare function newAppStoreGuid(): string;
/**
 * 通过 subscribe 网关注册 guid：TLS WebSocket 发 PING 控制帧
 * （负载 {"guid":"<guid>","type":2}），收到 PONG 才算激活。
 * 未注册的 guid 在 OAuth 回调会被网关直接拒绝（403 / -107）。
 */
export declare function registerAppStoreGuid(guid: string, timeoutMs?: number): Promise<void>;
/**
 * subscribe 网关的常驻激活会话。客户端是长连接常驻 + 周期性 PING，
 * 网关只在连接存活期间把 guid 视为在线；收到 PONG 就断（wsPing）会让在线态
 * 在几百毫秒内被撤销——这是同一个 code 时而 302、时而 403/-107 的抖动来源。
 */
export interface GuidActivation {
    alive(): boolean;
    ping(timeoutMs?: number): Promise<void>;
    close(): void;
}
/** 可注入的 guid 激活入口：运行时走真实 WebSocket 长连接，测试里替换成桩。 */
export declare const guidActivator: {
    open: (guid: string, timeoutMs?: number) => Promise<GuidActivation>;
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
 * 应用宝渠道：二维码页、轮询与 OAuth 回调全程携带官方桌面客户端 qq.com 设备 Cookie，
 * OAuth state 固定为设备 guid（与 Cookie guid 一致）；换 buffer、刷新与手游助手共用同一套接口。
 * OAuth 网关同时校验：设备 Cookie 身份（guid/qimei/appid 等）、客户端 UA、微信 Referer。
 */
export declare const appstoreChannel: ScanChannel;
//# sourceMappingURL=appstore.d.ts.map