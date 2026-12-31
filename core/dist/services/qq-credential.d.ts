export {};
export interface QqCodeRefreshResult {
    ok: boolean;
    code?: string;
    error?: string;
    /** 未启用 QQ 扫码服务或该服务不支持免扫码重签。 */
    skipped?: boolean;
    /**
     * 本地登录凭据已被 QQ 服务端作废（快登列表里已无此号），
     * 自动补码不可能恢复，必须手机扫码重新建立登录态。
     */
    needsRescan?: boolean;
}
//# sourceMappingURL=qq-credential.d.ts.map