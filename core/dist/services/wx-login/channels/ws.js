"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseWsUrl = parseWsUrl;
exports.encodeClientFrame = encodeClientFrame;
exports.wsRoundTrip = wsRoundTrip;
exports.wsPing = wsPing;
exports.wsOpenPing = wsOpenPing;
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_net_1 = __importDefault(require("node:net"));
const node_tls_1 = __importDefault(require("node:tls"));
function parseWsUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    }
    catch {
        throw new Error(`invalid WebSocket URL: ${rawUrl}`);
    }
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
        throw new Error(`unsupported WebSocket scheme: ${parsed.protocol}`);
    }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'wss:' ? 443 : 80;
    if (!Number.isSafeInteger(port) || port <= 0)
        throw new Error(`invalid WebSocket port: ${parsed.port}`);
    return {
        host: parsed.hostname,
        port,
        path: `${parsed.pathname}${parsed.search}` || '/',
        tls: parsed.protocol === 'wss:',
    };
}
/** RFC 6455 客户端帧：必须带掩码。这里只需要小负载的控制帧。 */
function encodeClientFrame(opcode, payload) {
    const mask = node_crypto_1.default.randomBytes(4);
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i++)
        masked[i] ^= mask[i & 3];
    const header = [0x80 | opcode];
    if (payload.length < 126) {
        header.push(0x80 | payload.length);
    }
    else if (payload.length <= 0xffff) {
        header.push(0x80 | 126, payload.length >> 8, payload.length & 0xff);
    }
    else {
        header.push(0x80 | 127);
        const big = Buffer.alloc(8);
        big.writeUInt32BE(payload.length >>> 0, 4);
        header.push(...big);
    }
    return Buffer.concat([Buffer.from(header), Buffer.from(mask), masked]);
}
/** 单次握手 + 发一帧 + 等待指定 opcode 的应答帧，读完即断开。 */
function wsRoundTrip(rawUrl, opcode, payload, expectOpcode, timeoutMs) {
    const target = parseWsUrl(rawUrl);
    return new Promise((resolve, reject) => {
        let settled = false;
        let socket;
        const finish = (error, reply) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            socket?.destroy();
            if (error)
                reject(error);
            else
                resolve(reply);
        };
        const timer = setTimeout(() => finish(new Error('WebSocket round trip timed out')), timeoutMs);
        const open = target.tls
            ? node_tls_1.default.connect({ host: target.host, port: target.port, servername: target.host })
            : node_net_1.default.connect({ host: target.host, port: target.port });
        socket = open;
        open.on('error', (error) => finish(error));
        open.on('connect', () => {
            if (!target.tls)
                handshake();
        });
        const tlsSocket = open;
        tlsSocket.on('secureConnect', () => handshake());
        let handshakeDone = false;
        let buffer = Buffer.alloc(0);
        function handshake() {
            const key = node_crypto_1.default.randomBytes(16).toString('base64');
            const request = [
                `GET ${target.path} HTTP/1.1`,
                `Host: ${target.host}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${key}`,
                'Sec-WebSocket-Version: 13',
                '\r\n',
            ].join('\r\n');
            open.write(request);
        }
        open.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!handshakeDone) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0)
                    return;
                const head = buffer.subarray(0, end).toString('utf8');
                if (!/^HTTP\/1\.1 101\b/m.test(head)) {
                    finish(new Error(`WebSocket handshake rejected: ${head.split('\r\n')[0]}`));
                    return;
                }
                handshakeDone = true;
                buffer = buffer.subarray(end + 4);
                open.write(encodeClientFrame(opcode, payload));
            }
            if (buffer.length < 2)
                return;
            const opcode0 = buffer[0] & 0x0f;
            if (opcode0 === 0x8) {
                finish(new Error('WebSocket closed by server before reply'));
                return;
            }
            const len0 = buffer[1] & 0x7f;
            let offset = 2;
            let length = len0;
            if (len0 === 126) {
                if (buffer.length < 4)
                    return;
                length = buffer.readUInt16BE(2);
                offset = 4;
            }
            else if (len0 === 127) {
                if (buffer.length < 10)
                    return;
                const high = buffer.readUInt32BE(2);
                const low = buffer.readUInt32BE(6);
                if (high > 0) {
                    finish(new Error('WebSocket frame too large'));
                    return;
                }
                length = low;
                offset = 10;
            }
            if (buffer.length < offset + length)
                return;
            const replyPayload = buffer.subarray(offset, offset + length);
            finish(null, { opcode: opcode0, payload: Buffer.from(replyPayload) });
            if (opcode0 !== expectOpcode) {
                // 由调用方判断应答是否可用；这里不做额外重试。
            }
        });
    });
}
/** 发 PING（opcode 0x09）并等待 PONG（opcode 0x0a）。 */
function wsPing(url, payload, timeoutMs) {
    return wsRoundTrip(url, 0x9, Buffer.from(payload, 'utf8'), 0xa, timeoutMs).then((reply) => reply.payload);
}
/**
 * 建一条常驻 WebSocket：握手后发首帧 PING，收到 PONG 才 resolve；之后连接保持打开，
 * 供调用方在后续 HTTP 请求期间继续持有。应用宝 subscribe 网关只在连接存活期间把 guid
 * 视为在线——读完 PONG 就断（wsRoundTrip）会让在线态在几百毫秒内被撤销，表现为同一个
 * code 时而 302、时而 403/-107。
 */
function wsOpenPing(rawUrl, payload, timeoutMs) {
    const target = parseWsUrl(rawUrl);
    const pingFrame = encodeClientFrame(0x9, Buffer.from(payload, 'utf8'));
    return new Promise((resolve, reject) => {
        let ready = false;
        let closed = false;
        let handshakeDone = false;
        let buffer = Buffer.alloc(0);
        const waiters = [];
        const open = target.tls
            ? node_tls_1.default.connect({ host: target.host, port: target.port, servername: target.host })
            : node_net_1.default.connect({ host: target.host, port: target.port });
        const socket = open;
        const failWaiters = (error) => {
            for (const waiter of waiters.splice(0)) {
                clearTimeout(waiter.timer);
                waiter.reject(error);
            }
        };
        let openTimer = null;
        const clearOpenTimer = () => {
            if (openTimer) {
                clearTimeout(openTimer);
                openTimer = null;
            }
        };
        const shutdown = (error) => {
            if (closed)
                return;
            closed = true;
            clearOpenTimer();
            const reason = error ?? new Error('WebSocket session closed');
            failWaiters(reason);
            if (!ready)
                reject(reason);
            socket.destroy();
        };
        // 总超时覆盖 TCP 连接、TLS 握手、HTTP Upgrade 和首帧 PONG；建连完成后清除，
        // 之后由常驻会话自身的 ping 超时控制。
        openTimer = setTimeout(() => shutdown(new Error('WebSocket ping session open timed out')), timeoutMs);
        const sendPing = (waitMs) => {
            if (closed)
                return Promise.reject(new Error('WebSocket session closed'));
            return new Promise((res, rej) => {
                const entry = {
                    resolve: res,
                    reject: rej,
                    timer: undefined,
                };
                entry.timer = setTimeout(() => {
                    const index = waiters.indexOf(entry);
                    if (index >= 0)
                        waiters.splice(index, 1);
                    rej(new Error('WebSocket ping timed out'));
                }, waitMs);
                waiters.push(entry);
                try {
                    socket.write(pingFrame);
                }
                catch (error) {
                    const index = waiters.indexOf(entry);
                    if (index >= 0)
                        waiters.splice(index, 1);
                    clearTimeout(entry.timer);
                    rej(error);
                }
            });
        };
        const session = {
            alive: () => !closed,
            ping: (ms) => sendPing(ms),
            close: () => shutdown(),
        };
        open.on('error', (error) => shutdown(error));
        open.on('close', () => shutdown(new Error('WebSocket connection closed')));
        open.on('connect', () => {
            if (!target.tls)
                handshake();
        });
        open.on('secureConnect', () => handshake());
        function handshake() {
            const key = node_crypto_1.default.randomBytes(16).toString('base64');
            const request = [
                `GET ${target.path} HTTP/1.1`,
                `Host: ${target.host}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${key}`,
                'Sec-WebSocket-Version: 13',
                '\r\n',
            ].join('\r\n');
            open.write(request);
        }
        open.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!handshakeDone) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0)
                    return;
                const head = buffer.subarray(0, end).toString('utf8');
                if (!/^HTTP\/1\.1 101\b/m.test(head)) {
                    shutdown(new Error(`WebSocket handshake rejected: ${head.split('\r\n')[0]}`));
                    return;
                }
                handshakeDone = true;
                buffer = buffer.subarray(end + 4);
                // 首帧 PING 也走等待队列：收到 PONG 才把会话交给调用方。
                sendPing(timeoutMs).then(() => {
                    if (closed)
                        return;
                    clearOpenTimer();
                    ready = true;
                    resolve(session);
                }, (error) => shutdown(error));
            }
            // 一帧可能被拆包、多帧也可能黏在一起：能解多少解多少。
            for (;;) {
                if (closed || buffer.length < 2)
                    return;
                const opcode0 = buffer[0] & 0x0f;
                const len0 = buffer[1] & 0x7f;
                let offset = 2;
                let length = len0;
                if (len0 === 126) {
                    if (buffer.length < 4)
                        return;
                    length = buffer.readUInt16BE(2);
                    offset = 4;
                }
                else if (len0 === 127) {
                    if (buffer.length < 10)
                        return;
                    const high = buffer.readUInt32BE(2);
                    const low = buffer.readUInt32BE(6);
                    if (high > 0) {
                        shutdown(new Error('WebSocket frame too large'));
                        return;
                    }
                    length = low;
                    offset = 10;
                }
                if (buffer.length < offset + length)
                    return;
                const body = Buffer.from(buffer.subarray(offset, offset + length));
                buffer = buffer.subarray(offset + length);
                if (opcode0 === 0x8) {
                    shutdown(new Error('WebSocket closed by server'));
                    return;
                }
                if (opcode0 === 0xa) {
                    const waiter = waiters.shift();
                    if (waiter) {
                        clearTimeout(waiter.timer);
                        waiter.resolve(body);
                    }
                }
            }
        });
    });
}
//# sourceMappingURL=ws.js.map