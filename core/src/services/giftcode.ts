export {};

/**
 * 口令 / 礼包码兑换（游戏内：设置 → 口令码兑换）。
 *
 * 协议证据见 core/src/proto/giftcode.proto：
 *   请求 RedeemGiftCode { code = 1 }
 *   失败回包 body 为空，错误码在网关 meta（1048002 礼包码无效或不存在）
 *   成功回包结构未抓到，这里用未知字段扫描原样保留，交给面板展示与后续补协议。
 *
 * 设计取舍：
 *   - 兑换是写操作，且服务端对「同一码重复兑换」有自己的判定，所以本层不做重试，
 *     失败就把服务端的中文文案原样抛给上层——比自造文案准确。
 *   - 不同账号的兑换由路由层串行调度（见 controllers/admin/giftcode-routes.ts），
 *     这里只负责「一个账号、一次兑换」，保持无状态，方便单测桩掉 sendMsgAsync。
 */

const { sendMsgAsync, GatewayError } = require('../utils/network');
const { types } = require('../utils/proto');

// 服务端错误码 → 面板提示。只覆盖已经实测到的码，其它一律回服务端原文案。
const ERROR_HINTS: Record<number, string> = {
    1048002: '礼包码无效或不存在',
};

const MAX_CODE_LENGTH = 64;

class GiftCodeError extends Error {
    code: string;
    serverCode: number;

    constructor(code: string, message: string, serverCode = 0) {
        super(message);
        this.name = 'GiftCodeError';
        this.code = code;
        this.serverCode = serverCode;
    }
}

function giftCodeError(code: string, message: string, serverCode = 0): GiftCodeError {
    return new GiftCodeError(code, message, serverCode);
}

/** 去掉首尾空白（含全角空格与零宽字符），服务端按原文匹配，不做大小写折叠。 */
function normalizeCode(raw: unknown): string {
    const text = String(raw ?? '')
        .replace(/[\u3000\u00a0\u200b-\u200d\ufeff]/g, ' ')
        .trim();
    if (!text) throw giftCodeError('GIFT_CODE_EMPTY', '请输入口令码');
    if (text.length > MAX_CODE_LENGTH) throw giftCodeError('GIFT_CODE_TOO_LONG', `口令码超过 ${MAX_CODE_LENGTH} 位`);
    return text;
}

function readVarint(buffer: Buffer, start: number): { value: number; next: number } | null {
    let value = 0;
    let shift = 0;
    let cursor = start;
    while (cursor < buffer.length) {
        const byte = buffer[cursor];
        cursor += 1;
        value += (byte & 0x7f) * (2 ** shift);
        if ((byte & 0x80) === 0) return { value, next: cursor };
        shift += 7;
        if (shift > 63) return null;
    }
    return null;
}

/**
 * 未知字段扫描：成功回包结构还没确认，先把 field 号与内容原样留给面板。
 * 只处理 wire 0/1/2/5（可安全跳过），遇到不认识的 wire 立即停手，不猜长度。
 */
function scanUnknownFields(buffer: Buffer): Array<{ field: number; wire: number; value: string }> {
    const fields: Array<{ field: number; wire: number; value: string }> = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const tag = readVarint(buffer, cursor);
        if (!tag) break;
        cursor = tag.next;
        const field = Math.floor(tag.value / 8);
        const wire = tag.value & 7;
        if (wire === 0) {
            const item = readVarint(buffer, cursor);
            if (!item) break;
            fields.push({ field, wire, value: String(item.value) });
            cursor = item.next;
        } else if (wire === 1) {
            if (cursor + 8 > buffer.length) break;
            fields.push({ field, wire, value: buffer.subarray(cursor, cursor + 8).toString('hex') });
            cursor += 8;
        } else if (wire === 2) {
            const item = readVarint(buffer, cursor);
            if (!item) break;
            const size = item.value;
            if (size < 0 || cursor + size > buffer.length) break;
            const chunk = buffer.subarray(item.next, item.next + size);
            const printable = /^[\x20-\x7e\u4e00-\u9fa5]*$/.test(chunk.toString('utf8'));
            fields.push({ field, wire, value: printable ? chunk.toString('utf8') : chunk.toString('hex') });
            cursor = item.next + size;
        } else if (wire === 5) {
            if (cursor + 4 > buffer.length) break;
            fields.push({ field, wire, value: buffer.subarray(cursor, cursor + 4).toString('hex') });
            cursor += 4;
        } else {
            break;
        }
    }
    return fields;
}

/**
 * 兑换一个口令码。成功返回服务端回包的原始字段（结构未定），失败抛 GiftCodeError。
 */
function createGiftCodeService(deps: {
    sendMsgAsync: (service: string, method: string, body: Uint8Array, options?: any) => Promise<{ body: Buffer }>;
    GatewayError?: any;
}) {
    const { sendMsgAsync, GatewayError } = deps;

    async function redeemGiftCode(rawCode: unknown): Promise<any> {
        const code = normalizeCode(rawCode);
        const body: Uint8Array = types.GiftCodeRedeemRequest.encode(
            types.GiftCodeRedeemRequest.create({ code }),
        ).finish();

        let replyBody: Buffer;
        try {
            const reply = await sendMsgAsync('gamepb.giftcode.GiftCodeService', 'RedeemGiftCode', body);
            replyBody = Buffer.from(reply.body || []);
        } catch (error: any) {
            const isGatewayError = (GatewayError && error instanceof GatewayError)
                || error?.name === 'GatewayError'
                || typeof error?.code === 'number';
            if (isGatewayError) {
                const serverCode = Number(error.code) || 0;
                const hint = ERROR_HINTS[serverCode];
                const message = String(error.errorMessage || '').trim() || hint || '兑换失败';
                // 业务拒绝（非法码/已兑换/过期）单独给一个码，面板可以据此不重试；
                // 网络类错误继续往上抛，让上层按「请求失败」处理。
                if (serverCode > 0) throw giftCodeError('GIFT_CODE_REJECTED', message, serverCode);
            }
            throw error;
        }

        const fields = scanUnknownFields(replyBody);
        return {
            code,
            bodyBytes: replyBody.length,
            // 成功时 body 可能为空（服务端用邮件发奖），两种情况都算成功：
            // 网关没报错就是成功，奖励走游戏内邮件。
            fields,
        };
    }

    return { redeemGiftCode };
}

const defaultService = createGiftCodeService({ sendMsgAsync, GatewayError });

module.exports = {
    ...defaultService,
    createGiftCodeService,
    normalizeCode,
    scanUnknownFields,
    GiftCodeError,
};
