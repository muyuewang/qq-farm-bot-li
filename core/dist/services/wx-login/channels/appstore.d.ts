export {};
import type { OAuthSpec, ScanChannel } from './types';
/** 应用宝宿主与小游戏运行时身份；手游助手共用同一套 loginBuffer 签发接口。 */
export declare const APPSTORE_APP_ID = "wxd44977328b36e647";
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
export declare function fetchNickname(openid: string, accessToken: string, timeoutMs: number): Promise<string>;
/**
 * 应用宝渠道：微信 OAuth 回调下发 cookie，再用 openid/access_token 换 loginBuffer。
 * 2026-12-11 实测授权入口 `pcyyb_oauth` 对任何 code 统一返回 403 / -107，
 * 已在 registry 标为失效（下拉置灰、接口拒绝创建任务）。实现保留，便于上游恢复后
 * 只需从 UNAVAILABLE 移除即可重新启用，也作为同宿主渠道的凭据工具被手游助手复用。
 */
export declare const appstoreChannel: ScanChannel;
//# sourceMappingURL=appstore.d.ts.map