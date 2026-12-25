export {};
export interface Account {
    id: string;
    name: string;
    code: string;
    platform: string;
    uin: string;
    qq: string;
    avatar: string;
    nick?: string;
    createdAt: number;
    updatedAt: number;
    /** 微信 openid，续期微信授权时必填。 */
    wxid?: string;
    /** 微信滚动凭证，用于免扫码续期。 */
    refreshtoken?: string;
    accesstoken?: string;
    /** 换取游戏登录 Code 的原始凭证。 */
    loginBuffer?: string;
    /**
     * 扫码登录渠道 id（gameassist / ldplayer / appstore）。
     * 决定续期时走哪个刷新端点；历史账号字段缺省，按应用宝凭据兼容处理。
     */
    wxLoginProvider?: string;
    /** 扫码会话注册的 32 位 guid（应用宝渠道随凭据留痕；旧账号无此字段）。 */
    wxLoginGuid?: string;
    expires_in?: number;
    expires_at?: number;
    wxCredentialRefreshedAt?: number;
    wxCredentialLastAttemptAt?: number;
    wxCredentialRefreshError?: string;
    /**
     * 服务端已明确吊销授权（-109 / 40188 invalid scope），自动续期必须停手。
     *
     * 只在为 `true` 时有意义：换到新凭据（重新扫码 / 手动填 Code / 续期成功）
     * 时由 `addOrUpdateAccount` 清掉。缺失等价于 `false`。
     */
    wxCredentialNeedsRescan?: boolean;
    /** 账号运行时状态（由 data-provider 投影，不落盘）。 */
    runtimeState?: string;
    /** 等待掉线重登的时间戳（仅 relogin_waiting 时有效）。 */
    reloginAt?: number;
    /**
     * 会话代号：账号每次真正连上游戏服并拿到游戏 GID 时刷新。
     *
     * 收获关联（账号联动）用它做跨重启隔离：主进程转发联动消息时带上两端账号
     * 当时的 generation，接收方比对本地最新的 generation —— 账号重启或换号之后，
     * 上一代会话里排队的迟到消息立刻作废，不会继续驱动偷菜。
     */
    sessionGeneration?: string;
    /**
     * 游戏 GID（服务端分配的身份）。
     *
     * 只在登录成功后从实时会话读取并落盘，用于：
     *   - 收获关联里判定「这条联动消息确实来自当前本人」；
     *   - 账号身份变化时解除收获关联（换了账号 = 换了人）。
     */
    gid?: string;
}
export interface AccountsData {
    accounts: Account[];
    nextId: number;
}
//# sourceMappingURL=account.d.ts.map