export {};
/**
 * 应用宝2独立错误分类与退避策略。
 *
 * 这里只处理“错误属于哪一类、下一次至少要等多久”，不访问网络和存储。
 * 旧渠道继续使用 `wx-login/credential-errors.ts`，两套判定互不替代。
 */
export type ProtocolErrorKind = 
/** wx.login 业务层拒绝：应用侧拒绝，不代表当前会话已经不可用。 */
'application_rejected'
/** ManualAuth 的 ticket 被拒：允许换一张 ticket 再试。 */
 | 'ticket_rejected'
/** access token 失效：仍可能通过 refresh token 恢复。 */
 | 'access_rejected'
/** refresh token 已被服务端拒绝或吊销：自动重试不会恢复。 */
 | 'refresh_rejected'
/** 授权 scope 失效：只能重新扫码授权。 */
 | 'scope_rejected'
/** 网络、超时、5xx 或无法判断的响应。 */
 | 'transient';
export interface ProtocolErrorInfo {
    kind: ProtocolErrorKind;
    /** 从错误文本提取的数字业务码；提取不到为 null。 */
    code: number | null;
    message: string;
    /** 凭证已明确不可恢复，调用方必须停止自动续期并等待重新扫码。 */
    definitive: boolean;
    needsRescan: boolean;
    retryable: boolean;
    /** wx.login / ManualAuth 的业务拒绝，不应直接触发滚动 token。 */
    businessRejected: boolean;
}
//# sourceMappingURL=recovery-policy.d.ts.map