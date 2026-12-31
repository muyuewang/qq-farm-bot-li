import type { ChannelCredential, ChannelLoginStrategy, RefreshContext } from '../channels/types';
import type { ScanStatus, WxLoginSession } from '../service';
import type { QrRegistration } from './qr-registration';
/**
 * 应用宝2扫码授权流程。
 *
 * 每次扫码向 subscribe 注册独立 guid，注册连接保持到 OAuth 回调结束；
 * callback 只消费一次，换 loginBuffer 失败时保留回调 Cookie 以续接票据，
 * 绝不重放已消费的一次性 OAuth code。
 */
export declare const APPSTORE2_OAUTH_APP_ID = "wxd44977328b36e647";
export declare const APPSTORE2_QR_CONNECT_URL = "https://open.weixin.qq.com/connect/qrconnect";
export declare const APPSTORE2_QR_IMAGE_BASE = "https://open.weixin.qq.com/connect/qrcode/";
export declare const APPSTORE2_QR_POLL_URL = "https://long.open.weixin.qq.com/connect/l/qrconnect";
export declare const APPSTORE2_CALLBACK_URL = "https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth";
export declare const APPSTORE2_LOGIN_BUFFER_URL = "https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth";
export declare const APPSTORE2_USER_INFO_URL = "https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info";
export declare const APPSTORE2_REFRESH_TOKEN_URL = "https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth";
export declare const APPSTORE2_CHECK_LOGIN_URL = "https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_check_login";
export declare const APPSTORE2_CLIENT_UA = "YYBAppClient/5.10.8200.6949";
export interface Appstore2HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
    url: string;
}
export interface Appstore2RequestInit {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | Uint8Array;
    redirect?: 'manual' | 'follow';
    timeoutMs?: number;
}
/**
 * 应用宝2独立请求助手：允许扫码页/轮询共享 Cookie，限制跨站跳转；
 * 回调可以用 manual 模式读取 302 上的 Set-Cookie，而不访问落地页。
 */
export declare function appstore2Request(url: string, cookies: Map<string, string>, init?: Appstore2RequestInit, timeoutMs?: number): Promise<Appstore2HttpResult>;
export interface Appstore2LoginDependencies {
    registerQr: () => Promise<QrRegistration>;
    now: () => number;
}
export declare function createAppstore2QrSession(registerQr?: () => Promise<QrRegistration>): Promise<{
    session: WxLoginSession;
    qr: Buffer;
}>;
export declare function pollAppstore2Session(session: WxLoginSession): Promise<ScanStatus>;
export interface ExchangeLoginBufferOptions {
    now?: () => number;
    timeoutMs?: number;
}
export declare function exchangeAppstore2LoginBuffer(session: WxLoginSession, options?: ExchangeLoginBufferOptions): Promise<{
    openid: string;
    loginBuffer: string;
}>;
export declare function fetchAppstore2Nickname(session: WxLoginSession, timeoutMs?: number, now?: () => number): Promise<string>;
export declare function createAppstore2LoginStrategy(overrides?: Partial<Appstore2LoginDependencies>): ChannelLoginStrategy;
export interface Appstore2TokenRefreshInput {
    openid?: string;
    refreshToken?: string;
    accessToken?: string;
}
export interface Appstore2OAuthToken {
    openid: string;
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    expiresAt: number;
    refreshedAt: number;
    refreshTokenRotated: boolean;
}
export interface Appstore2RefreshOptions {
    now?: () => number;
    timeoutMs?: number;
}
/**
 * 只滚动 OAuth token：绝不请求 loginBuffer 或游戏 Code。
 * 返回的 refreshToken / accessToken 一旦成功即代表旧值轮换，调用方必须先落盘。
 */
export declare function refreshAppstore2OAuthToken(input: Appstore2TokenRefreshInput, options?: Appstore2RefreshOptions): Promise<Appstore2OAuthToken>;
/**
 * 渠道级只滚 token 能力：返回保留旧 loginBuffer 的新凭据，不取新 buffer / Code。
 */
export declare function refreshAppstore2TokensOnly(credential: ChannelCredential, options?: Appstore2RefreshOptions): Promise<ChannelCredential>;
/**
 * 应用宝2完整刷新：先滚 token 并等待 onRotated 落盘，再换新 loginBuffer。
 * 换 buffer 失败不会丢掉已轮换的 token：错误对象附 `rotated` 供直接调用方恢复。
 */
export declare function refreshAppstore2Credential(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential>;
//# sourceMappingURL=qr-flow.d.ts.map