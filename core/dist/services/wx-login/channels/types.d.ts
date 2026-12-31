export {};
import type { CookieJar } from './http';
import type { ScanStatus, WxLoginSession } from '../service';
/**
 * 扫码渠道标识，与账号持久化的 wxLoginProvider 字段一一对应。
 *
 * 扩展新渠道：在 channels/ 下新增一个实现 ScanChannel 的文件，
 * 然后在 registry.ts 的 CHANNELS / CHANNEL_ORDER 各加一行即可，
 * service / 路由 / 前端都不需要改动。
 */
export type ChannelId = 'gameassist' | 'ldplayer' | 'appstore' | 'appstore2';
export declare const CHANNEL_IDS: ChannelId[];
/** 渠道兑换出的可持久化凭据。loginBuffer 之后统一交给原生协议层换游戏 Code。 */
export interface ChannelCredential {
    provider: ChannelId;
    openid: string;
    unionid: string;
    nickname: string;
    loginBuffer: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    expiresAt: number;
    expiresIn: number;
    observedAt: number;
    /** loginBuffer 字段 3 声明的宿主 AppID，用于防止渠道之间串用。 */
    hostAppId: string;
    /** 渠道专属凭据（scope、业务标识等）。 */
    providerData?: Record<string, any>;
}
export interface ExchangeContext {
    jar: CookieJar;
    /** OAuth state，手游助手强制要求数字形态。 */
    state: string;
    timeoutMs?: number;
}
export interface RefreshContext extends ExchangeContext {
    /** 凭据轮换后、换 buffer 前必须先落库，避免并发覆盖新 token。 */
    onRotated?: (credential: ChannelCredential) => Promise<void> | void;
    shouldContinue?: () => boolean;
    now?: () => number;
    timeoutMs?: number;
}
export interface TokenRefreshContext {
    now?: () => number;
    timeoutMs?: number;
}
/** 独立扫码会话生命周期（应用宝2）：注册长连接贯穿授权，OAuth code 只消费一次。 */
export interface ChannelLoginStrategy {
    createQrSession: () => Promise<{
        session: WxLoginSession;
        qr: Buffer;
    }>;
    poll: (session: WxLoginSession) => Promise<ScanStatus>;
    confirm: (session: WxLoginSession) => Promise<ChannelCredential>;
    issueCode?: (session: WxLoginSession | Pick<WxLoginSession, 'loginBuffer'>, appId: string, options?: {
        accountId?: string;
    }) => Promise<string>;
}
export interface OAuthSpec {
    url: string;
    state: string;
    /** 渠道专属请求头：官方客户端的二维码页与轮询会带自身 UA / Referer。 */
    headers?: Record<string, string>;
    /** 官方客户端 qq.com 设备身份 Cookie：qrconnect、轮询与 OAuth 回调都必须携带。 */
    cookies?: Record<string, string>;
}
/** 渠道兑换失败：stage 用于分层诊断，code 只保留数字业务码。 */
export declare class ChannelExchangeError extends Error {
    readonly stage: string;
    readonly provider: ChannelId;
    readonly code: number | null;
    constructor(provider: ChannelId, stage: string, message: string, code?: number | null);
}
/**
 * 渠道实现契约。
 * - buildOAuth：给出二维码页地址与 state。
 * - exchange：把扫码回调拿到的 code 换成 loginBuffer 与长效凭据。
 * - refresh（可选）：滚动长效凭据并重新签发 loginBuffer；一次性票据渠道不实现。
 */
export interface ScanChannel {
    id: ChannelId;
    /** 界面展示名。 */
    label: string;
    /** 扫码页上的简短说明。 */
    description: string;
    /** loginBuffer 的宿主 AppID，用于解析后校验。 */
    hostAppId: string;
    /** 没有刷新能力时，掉线只能重扫；自动连回排程必须跳过。 */
    canRefresh: boolean;
    /** 可能需要先做渠道激活（如应用宝的 guid 注册），允许异步。 */
    buildOAuth(): OAuthSpec | Promise<OAuthSpec>;
    exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential>;
    refresh?(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential>;
    /** 只滚动 OAuth token，不换 loginBuffer / 不申请游戏 Code（应用宝2）。 */
    refreshTokensOnly?(credential: ChannelCredential, ctx?: TokenRefreshContext): Promise<ChannelCredential>;
    /** 可选：覆盖 createQrSession / poll / confirm / issueCode 的独立会话策略。 */
    login?: ChannelLoginStrategy;
}
/** 从 loginBuffer（base64 protobuf：1=ticket 2=device 3=hostAppId）里读宿主 AppID。 */
export declare function loginBufferHostAppId(loginBuffer: string): string;
//# sourceMappingURL=types.d.ts.map