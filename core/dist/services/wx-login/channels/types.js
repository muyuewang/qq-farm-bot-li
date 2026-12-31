"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChannelExchangeError = exports.CHANNEL_IDS = void 0;
exports.loginBufferHostAppId = loginBufferHostAppId;
exports.CHANNEL_IDS = ['gameassist', 'ldplayer', 'appstore', 'appstore2'];
/** 渠道兑换失败：stage 用于分层诊断，code 只保留数字业务码。 */
class ChannelExchangeError extends Error {
    stage;
    provider;
    code;
    constructor(provider, stage, message, code = null) {
        super(`[${provider}] ${stage}: ${message}`);
        this.name = 'ChannelExchangeError';
        this.provider = provider;
        this.stage = stage;
        this.code = code;
    }
}
exports.ChannelExchangeError = ChannelExchangeError;
/** 从 loginBuffer（base64 protobuf：1=ticket 2=device 3=hostAppId）里读宿主 AppID。 */
function loginBufferHostAppId(loginBuffer) {
    if (!loginBuffer)
        return '';
    let raw;
    try {
        raw = Buffer.from(loginBuffer, 'base64');
    }
    catch {
        return '';
    }
    // 只解析顶层的 1/2/3 字段：格式固定，手写解析避免依赖字段顺序。
    let offset = 0;
    while (offset < raw.length) {
        const tagByte = raw[offset++];
        const field = tagByte >> 3;
        const wire = tagByte & 7;
        if (wire === 0) {
            while (offset < raw.length && raw[offset] & 0x80)
                offset++;
            offset++;
            continue;
        }
        if (wire !== 2 || offset >= raw.length)
            return '';
        let length = 0n;
        let shift = 0n;
        while (offset < raw.length) {
            const byte = raw[offset++];
            length |= BigInt(byte & 0x7f) << shift;
            if (!(byte & 0x80))
                break;
            shift += 7n;
        }
        const size = Number(length);
        if (!Number.isSafeInteger(size) || size < 0 || offset + size > raw.length)
            return '';
        if (field === 3)
            return raw.subarray(offset, offset + size).toString('utf8');
        offset += size;
    }
    return '';
}
//# sourceMappingURL=types.js.map