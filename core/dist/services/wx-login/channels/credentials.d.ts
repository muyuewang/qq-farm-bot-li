export {};
export declare const YYB_LOGIN_BUFFER_URL = "https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth";
export declare const YYB_REFRESH_URL = "https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_refresh_token";
export declare const YYB_REFRESH_TOKEN_URL = "https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth";
export declare const YYB_CHECK_LOGIN_URL = "https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_check_login";
export declare const SYZS_REFRESH_URL = "https://yybadaccess.3g.qq.com/v3/syzs_refresh_token";
export declare const SYZS_CHECK_LOGIN_URL = "https://yybadaccess.3g.qq.com/v3/syzs_check_login";
/** pc_yyb_auth 业务头使用的签名口令（公开脚本常量，不是用户凭据）。 */
export declare const AUTH_ACCESS_KEY = "wgrdg373hy26ww2";
export interface TokenSet {
    openid: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    expiresIn: number;
    expiresAt: number;
    refreshBusiness: string;
}
export declare function signBody(body: string, nonce: string, timestamp: string, key: string): string;
export interface TokenResponse {
    code: number | null;
    message: string;
    accessToken: string;
    refreshToken: string;
    openid: string;
    loginType: string;
    expiresIn: number;
}
/** 刷新 / check_login 的回包解析：同时兼容 snake_case 与 syzs 的 camelCase。 */
export declare function parseTokenResponse(data: any): TokenResponse;
/** 渠道共用的 token 滚动请求：不同渠道只在端点 / business / 签名口令上有差异。 */
export declare function requestTokenRefresh(tokens: Pick<TokenSet, 'openid' | 'accessToken' | 'refreshToken' | 'loginType'>, endpoint: string, business: string, key: string, timeoutMs: number): Promise<TokenResponse>;
//# sourceMappingURL=credentials.d.ts.map