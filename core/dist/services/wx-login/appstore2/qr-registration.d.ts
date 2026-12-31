import WebSocket from 'ws';
export interface QrRegistration {
    /** 32 位小写十六进制 guid：同时是 OAuth state、回调 Cookie 与 Ual-Access-Guid。 */
    guid: string;
    /** 显式结束会话；重复调用无副作用。 */
    release: () => void;
    /** 注册连接仍处于 OPEN 且尚未释放。 */
    active: () => boolean;
}
export interface RegisterQrSessionOptions {
    connect?: (url: string) => WebSocket;
    timeoutMs?: number;
    createGuid?: () => string;
}
/**
 * 向 subscribe 网关注册 guid 并保持连接。
 *
 * 首帧使用 WebSocket PING 控制帧携带 { guid, type: 2 }，收到 PONG 视为注册成功。
 * 连接未 ready 就关闭、报错或超时会 reject；PONG 后继续存活直到 release()。
 */
export declare function registerQrSession(options?: RegisterQrSessionOptions): Promise<QrRegistration>;
/** 会话已释放或注册连接断开时给出可操作错误，避免回调静默失败成网关 -107。 */
export declare function assertRegistration(session: {
    registration?: QrRegistration;
}): void;
//# sourceMappingURL=qr-registration.d.ts.map