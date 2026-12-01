const assert = require('node:assert/strict');
const test = require('node:test');

const { loadProto, types } = require('../dist/utils/proto');
const {
    createGiftCodeService,
    normalizeCode,
    scanUnknownFields,
    GiftCodeError,
} = require('../dist/services/giftcode');

// proto 类型按需加载，测之前必须先装载一次。
test.before(async () => {
    await loadProto();
});

/** 网关错误桩：字段形状与 utils/network.ts 的 GatewayError 一致。 */
function gatewayError(code, errorMessage) {
    const error = new Error(`gamepb.giftcode.GiftCodeService.RedeemGiftCode 错误: code=${code} ${errorMessage}`);
    error.name = 'GatewayError';
    error.code = code;
    error.errorMessage = errorMessage;
    error.serviceName = 'gamepb.giftcode.GiftCodeService';
    error.methodName = 'RedeemGiftCode';
    return error;
}

function makeService(handler) {
    const calls = [];
    const service = createGiftCodeService({
        sendMsgAsync: async (serviceName, method, body) => {
            calls.push({ serviceName, method, body: Buffer.from(body) });
            return handler({ serviceName, method, body: Buffer.from(body) });
        },
        GatewayError: undefined,
    });
    return { service, calls };
}

test('请求体编码与抓包一致：field 1 就是口令字符串本身', async () => {
    // 抓包证据（2026-12-01，无效码 qqqqqqqq）：
    //   0a 08 71 71 71 71 71 71 71 71
    const { service, calls } = makeService(() => ({ body: Buffer.alloc(0) }));
    await service.redeemGiftCode('qqqqqqqq');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].serviceName, 'gamepb.giftcode.GiftCodeService');
    assert.equal(calls[0].method, 'RedeemGiftCode');
    assert.equal(calls[0].body.toString('hex'), '0a08' + '71'.repeat(8));
});

test('口令码去首尾空白与全角空格后再发', async () => {
    const { service, calls } = makeService(() => ({ body: Buffer.alloc(0) }));
    await service.redeemGiftCode('　  农场2026  ');
    assert.equal(calls[0].body.toString('hex'), Buffer.from([0x0a, 0x0a, ...Buffer.from('农场2026', 'utf8')]).toString('hex'));
});

test('空口令码本地就拒绝，不发请求', async () => {
    const { service, calls } = makeService(() => ({ body: Buffer.alloc(0) }));
    await assert.rejects(() => service.redeemGiftCode('   '), (error) => {
        assert.equal(error.code, 'GIFT_CODE_EMPTY');
        return true;
    });
    assert.equal(calls.length, 0);
});

test('超长口令码本地拒绝', () => {
    assert.throws(() => normalizeCode('a'.repeat(65)), (error) => error.code === 'GIFT_CODE_TOO_LONG');
});

test('成功回包为空 body 也算兑换成功（奖励走游戏内邮件）', async () => {
    const { service } = makeService(() => ({ body: Buffer.alloc(0) }));
    const result = await service.redeemGiftCode('FARM2026');
    assert.equal(result.code, 'FARM2026');
    assert.equal(result.bodyBytes, 0);
    assert.deepEqual(result.fields, []);
});

test('成功回包带未知字段时原样保留，不猜语义', async () => {
    // 构造 3 个字段：1 = varint 66、2 = string "化肥"、3 = 固定 32 位
    const payload = Buffer.concat([
        Buffer.from([0x08, 0x42]),
        Buffer.from([0x12, 0x06]), Buffer.from('化肥', 'utf8'),
        Buffer.from([0x1d, 0x01, 0x02, 0x03, 0x04]),
    ]);
    const { service } = makeService(() => ({ body: payload }));
    const result = await service.redeemGiftCode('FARM2026');
    assert.equal(result.bodyBytes, payload.length);
    assert.deepEqual(result.fields.map(field => field.field), [1, 2, 3]);
    assert.equal(result.fields[0].value, '66');
    assert.equal(result.fields[1].value, '化肥');
    assert.equal(result.fields[2].value, '01020304');
});

test('服务端 1048002 映射成 GIFT_CODE_REJECTED 并保留中文文案', async () => {
    const { service } = makeService(() => {
        throw gatewayError(1048002, '礼包码无效或不存在');
    });
    await assert.rejects(() => service.redeemGiftCode('qqqqqqqq'), (error) => {
        assert.ok(error instanceof GiftCodeError);
        assert.equal(error.code, 'GIFT_CODE_REJECTED');
        assert.equal(error.serverCode, 1048002);
        assert.equal(error.message, '礼包码无效或不存在');
        return true;
    });
});

test('无文案的未知业务码回落成通用提示，不自造原因', async () => {
    const { service } = makeService(() => {
        throw gatewayError(1048999, '');
    });
    await assert.rejects(() => service.redeemGiftCode('FARM2026'), (error) => {
        assert.equal(error.code, 'GIFT_CODE_REJECTED');
        assert.equal(error.serverCode, 1048999);
        assert.equal(error.message, '兑换失败');
        return true;
    });
});

test('网络类错误原样上抛，不伪装成业务拒绝', async () => {
    const { service } = makeService(() => {
        throw new Error('请求超时: RedeemGiftCode');
    });
    await assert.rejects(() => service.redeemGiftCode('FARM2026'), (error) => {
        assert.equal(error.code, undefined);
        assert.match(error.message, /请求超时/);
        return true;
    });
});

test('未知字段扫描遇到非法 wire type 立即停手，不死循环', () => {
    // tag = field 1, wire 3（已废弃的 group）→ 直接停
    const fields = scanUnknownFields(Buffer.from([0x0b, 0x08, 0x01]));
    assert.deepEqual(fields, []);
});

test('proto 类型已注册：请求可解码回原文', async () => {
    const body = types.GiftCodeRedeemRequest.encode({ code: 'FARM2026' }).finish();
    const decoded = types.GiftCodeRedeemRequest.decode(body);
    assert.equal(decoded.code, 'FARM2026');
    // 空 Reply 也要能安全解码（成功时 body 可能为空）
    assert.doesNotThrow(() => types.GiftCodeRedeemReply.decode(Buffer.alloc(0)));
});
