export {};
/**
 * 极简 WebSocket 客户端：只为「发起一帧并等到应答」服务（应用宝 guid 注册）。
 * 不做多帧分片、关闭握手与消息队列，读完目标帧或超时立即断开。
 */
export interface WsUrl {
    host: string;
    port: number;
    path: string;
    tls: boolean;
}
export declare function parseWsUrl(rawUrl: string): WsUrl;
/** RFC 6455 客户端帧：必须带掩码。这里只需要小负载的控制帧。 */
export declare function encodeClientFrame(opcode: number, payload: Buffer): Buffer;
/** 单次握手 + 发一帧 + 等待指定 opcode 的应答帧，读完即断开。 */
export declare function wsRoundTrip(rawUrl: string, opcode: number, payload: Buffer, expectOpcode: number, timeoutMs: number): Promise<{
    opcode: number;
    payload: Buffer;
}>;
/** 发 PING（opcode 0x09）并等待 PONG（opcode 0x0a）。 */
export declare function wsPing(url: string, payload: string, timeoutMs: number): Promise<Buffer>;
/** subscribe 网关的常驻 PING 会话：收到首个 PONG 后连接保持打开，直到 close() 或服务端断开。 */
export interface WsPingSession {
    /** 连接是否仍然存活：未被 close()，也未被服务端断开。 */
    alive(): boolean;
    /** 在同一条连接上补发一帧 PING 并等待 PONG。 */
    ping(timeoutMs: number): Promise<Buffer>;
    /** 主动关闭连接。 */
    close(): void;
}
/**
 * 建一条常驻 WebSocket：握手后发首帧 PING，收到 PONG 才 resolve；之后连接保持打开，
 * 供调用方在后续 HTTP 请求期间继续持有。应用宝 subscribe 网关只在连接存活期间把 guid
 * 视为在线——读完 PONG 就断（wsRoundTrip）会让在线态在几百毫秒内被撤销，表现为同一个
 * code 时而 302、时而 403/-107。
 */
export declare function wsOpenPing(rawUrl: string, payload: string, timeoutMs: number): Promise<WsPingSession>;
//# sourceMappingURL=ws.d.ts.map