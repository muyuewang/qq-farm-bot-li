const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const hex = (value) => Buffer.from(String(value || ''), 'hex');

/**
 * 明信片卡册（CardBookService）协议回归。
 *
 * 字节全部来自 2026-12-11 的抓包「明信片索要和解锁2.har」：
 *   GetDailyQuota        空 -> 08031001（{1:3, 2:1}）
 *   GetFriendCardCounts  回包 40B，4 个好友各 1 张
 *   UnlockCardByFragment 请求解密后 4B = {1:card_id}，回包 err=1000019
 * 注意 SEND body 在抓包里是密文（e9d25b81），所以请求侧只能断言长度与 round-trip，
 * 不能用抓包 hex 直接比对。
 */
async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([path.join(__dirname, '../src/proto/cardbookpb.proto')], { keepCase: true });
    return {
        quotaReply: root.lookupType('gamepb.cardbookpb.GetDailyQuotaReply'),
        holdersRequest: root.lookupType('gamepb.cardbookpb.GetFriendCardCountsRequest'),
        holdersReply: root.lookupType('gamepb.cardbookpb.GetFriendCardCountsReply'),
        unlockRequest: root.lookupType('gamepb.cardbookpb.UnlockCardByFragmentRequest'),
    };
}

test('GetDailyQuota 回包 08031001 = {giveLeft:3, askLeft:1}', async () => {
    const types = await loadTypes();
    const reply = types.quotaReply.decode(hex('08031001'));
    assert.equal(Number(reply.give_left), 3);
    assert.equal(Number(reply.ask_left), 1);
    // 与界面「今日还可赠送 3 · 索要 1」一致
    assert.equal(
        types.quotaReply.encode(types.quotaReply.fromObject({ give_left: 3, ask_left: 1 })).finish().toString('hex'),
        '08031001',
    );
});

test('UnlockCardByFragment / GetFriendCardCounts 请求都是 {1:card_id}，4 字节', async () => {
    const types = await loadTypes();
    // 1700002 = 变脸、1700006 = 面摊：抓包里三次请求的 bodyLen 都是 4
    for (const cardId of [1700002, 1700006]) {
        const unlock = types.unlockRequest.encode(types.unlockRequest.fromObject({ card_id: cardId })).finish();
        assert.equal(unlock.length, 4);
        assert.equal(Number(types.unlockRequest.decode(unlock).card_id), cardId);

        const holders = types.holdersRequest.encode(types.holdersRequest.fromObject({ card_id: cardId })).finish();
        assert.equal(holders.length, 4);
        assert.equal(Number(types.holdersRequest.decode(holders).card_id), cardId);
    }
});

test('GetFriendCardCounts 回包（抓包原始 40B）解析为 4 个好友各 1 张', async () => {
    const types = await loadTypes();
    const reply = types.holdersReply.decode(hex(
        '120808c3cbd6e3031801'
        + '12080891edc39a041801'
        + '120808f9d6ffc5041801'
        + '120808f0e5b8ce041801',
    ));
    assert.equal(reply.counts.length, 4);
    assert.deepEqual(
        reply.counts.map((row) => [String(row.uid), Number(row.count)]),
        [
            ['1014343107', 1],
            ['1129379473', 1],
            ['1220537209', 1],
            ['1238250224', 1],
        ],
    );
});
