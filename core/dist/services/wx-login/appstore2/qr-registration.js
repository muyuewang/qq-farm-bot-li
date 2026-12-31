"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerQrSession = registerQrSession;
exports.assertRegistration = assertRegistration;
const node_crypto_1 = __importDefault(require("node:crypto"));
const ws_1 = __importDefault(require("ws"));
/**
 * 应用宝2扫码会话注册。
 *
 * 注册连接收到 PONG 后必须继续存活到 OAuth 回调结束；回调结束后由会话
 * 显式调用 release()。这里只负责一条注册连接的生命周期与活性检查。
 */
const SESSION_REGISTRY_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
const DEFAULT_TIMEOUT_MS = 12_000;
const defaultConnect = (url) => new ws_1.default(url, {
    perMessageDeflate: false,
    handshakeTimeout: 10_000,
    maxPayload: 8192,
});
function unrefUnderlyingSocket(socket) {
    try {
        if (typeof socket?._socket?.unref === 'function')
            socket._socket.unref();
    }
    catch {
        // 仅用于避免空闲扫码连接独立拖住进程退出，不影响连接本身。
    }
}
/**
 * 向 subscribe 网关注册 guid 并保持连接。
 *
 * 首帧使用 WebSocket PING 控制帧携带 { guid, type: 2 }，收到 PONG 视为注册成功。
 * 连接未 ready 就关闭、报错或超时会 reject；PONG 后继续存活直到 release()。
 */
function registerQrSession(options = {}) {
    const { connect = defaultConnect, timeoutMs = DEFAULT_TIMEOUT_MS, createGuid = () => node_crypto_1.default.randomBytes(16).toString('hex'), } = options;
    const guid = createGuid();
    return new Promise((resolve, reject) => {
        let socket;
        let sent = false;
        let ready = false;
        let released = false;
        let timer;
        const release = () => {
            if (released)
                return;
            released = true;
            if (timer)
                clearTimeout(timer);
            if (!ready) {
                reject(Object.assign(new Error('微信扫码会话注册失败，请检查网络后重新获取二维码'), { wxStage: 'qr_registration' }));
            }
            try {
                if (socket && socket.readyState !== ws_1.default.CLOSED)
                    socket.terminate();
            }
            catch {
                // release 必须幂等，底层关闭异常不覆盖注册失败或正常释放结果。
            }
        };
        timer = setTimeout(release, timeoutMs);
        if (typeof timer.unref === 'function')
            timer.unref();
        try {
            socket = connect(SESSION_REGISTRY_URL);
            socket.on('error', release);
            socket.once('close', release);
            socket.once('open', () => {
                if (released)
                    return;
                try {
                    sent = true;
                    unrefUnderlyingSocket(socket);
                    socket.ping(JSON.stringify({ guid, type: 2 }));
                }
                catch {
                    release();
                }
            });
            socket.once('pong', () => {
                if (released || !sent)
                    return release();
                if (timer)
                    clearTimeout(timer);
                ready = true;
                resolve({
                    guid,
                    release,
                    active: () => !released && socket?.readyState === ws_1.default.OPEN,
                });
            });
        }
        catch {
            release();
        }
    });
}
/** 会话已释放或注册连接断开时给出可操作错误，避免回调静默失败成网关 -107。 */
function assertRegistration(session) {
    if (session.registration && !session.registration.active()) {
        throw Object.assign(new Error('微信扫码连接已断开，请刷新二维码后重新扫码'), {
            wxStage: 'qr_registration',
        });
    }
}
module.exports = {
    SESSION_REGISTRY_URL,
    DEFAULT_TIMEOUT_MS,
    registerQrSession,
    assertRegistration,
};
//# sourceMappingURL=qr-registration.js.map