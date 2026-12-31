import { CookieJar } from './channels/http';
import type { ChannelId, ScanChannel } from './channels/types';
export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';
/** 微信授权凭据：续期只需要 refreshtoken + openid，loginBuffer 用于换游戏登录 Code。 */
export interface WxCredential {
    openid: string;
    refreshtoken: string;
    accesstoken: string;
    loginBuffer: string;
    expires_in: number;
    expires_at: number;
    refreshedAt: number;
}
/**
 * 一次扫码会话。
 * channel/state/jar 由渠道层使用；后面一组字段沿用项目原有的命名，
 * 供 wx-login-routes.ts 的 /code 接口直接写回账号。
 */
export interface WxSessionRegistration {
    guid: string;
    release: () => void;
    active: () => boolean;
}
export interface WxLoginSession {
    channel: ChannelId;
    /** OAuth state，各渠道要求不同（手游助手必须是数字）。 */
    state: string;
    jar: CookieJar;
    uuid: string;
    /** 渠道专属二维码页 / 轮询请求头（UA、Referer）。 */
    requestHeaders?: Record<string, string>;
    /** 上次轮询的 errcode，用于官方的 last= 参数。 */
    lastPollCode?: string;
    oauthCode?: string;
    openid?: string;
    unionid?: string;
    nickname?: string;
    loginBuffer?: string;
    refreshtoken?: string;
    accesstoken?: string;
    expires_in?: number;
    expires_at?: number;
    loginType?: string;
    hostAppId?: string;
    providerData?: Record<string, any>;
    /** 应用宝2扫码会话共享 Cookie（仅扫码页/轮询期间持有）。 */
    cookies?: Map<string, string>;
    /** 应用宝2注册会话的 guid（与 OAuth state 一致）。 */
    guid?: string;
    /** 应用宝2 subscribe 注册连接；仅内存持有，结束即释放。 */
    registration?: WxSessionRegistration;
    /** 应用宝2 OAuth 回调已尝试过：不允许重放一次性 code。 */
    oauthCallbackAttempted?: boolean;
    oauthCallbackComplete?: boolean;
    /** 应用宝2独立会话策略写入的 camelCase 凭据字段。 */
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    expiresAt?: number;
    observedAt?: number;
}
declare function describeChannelError(channel: ScanChannel, error: unknown): string;
/**
 * 续期时解析账号所属渠道。
 * 历史账号没有 wxLoginProvider 字段，它们的凭据全部由应用宝签发，必须按 appstore 端点刷新；
 * 这里不能沿用「新建扫码任务」的默认渠道（手游助手），否则老账号会打错刷新端点。
 */
declare function resolveProvider(input: any): ChannelId;
interface OAuthTokenSet {
    openid: string;
    refreshtoken: string;
    accesstoken: string;
    expires_in: number;
    expires_at: number;
    refreshedAt: number;
}
export declare class WxLoginService {
    /** 按渠道创建二维码会话；不传渠道时用注册表默认项（腾讯手游助手）。 */
    createQrSession(channelId?: ChannelId | string): Promise<{
        session: WxLoginSession;
        qr: Buffer;
    }>;
    poll(session: WxLoginSession): Promise<ScanStatus>;
    /** 用渠道把扫码 Code 换成 loginBuffer；成功后才把字段写回 session。 */
    confirm(session: WxLoginSession): Promise<{
        openid: string;
        loginBuffer: string;
        refreshtoken: string;
        accesstoken: string;
        expires_in: number;
        expires_at: number;
        credential: Record<string, any>;
    }>;
    /**
     * 只滚 OAuth token，不取 loginBuffer。
     *
     * 后台保活走这条：官方续期只需要把 access / refresh token 滚到下一轮，
     * loginBuffer 等真的要换 Code 时再按需取。刷新端点按账号记录的渠道分派：
     * 手游助手走 syzs，应用宝（含历史账号）走 pc_yyb_auth，雷电没有刷新能力。
     */
    refreshOAuthToken(input: {
        openid?: string;
        refreshtoken?: string;
        accesstoken?: string;
        provider?: string;
        wxLoginProvider?: string;
    }): Promise<OAuthTokenSet>;
    /**
     * 用 refreshtoken 续期微信授权，换回新的 accessToken 与 loginBuffer。
     * refresh token 是滚动凭证：刷新成功后旧 token 立即失效，调用方无论换 Buffer 成败
     * 都必须持久化新 token（失败时挂在 error.rotated 上，由 wx-credential.ts 落盘）。
     */
    refreshLoginBuffer(input: {
        openid?: string;
        refreshtoken?: string;
        accesstoken?: string;
        provider?: string;
        wxLoginProvider?: string;
    }): Promise<WxCredential>;
    issueCode(session: WxLoginSession | Pick<WxLoginSession, 'loginBuffer'>, appId: string, accountId?: string): Promise<string>;
    destroy(session: WxLoginSession): void;
}
export { describeChannelError, resolveProvider };
//# sourceMappingURL=service.d.ts.map