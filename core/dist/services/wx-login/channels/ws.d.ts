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
//# sourceMappingURL=ws.d.ts.map