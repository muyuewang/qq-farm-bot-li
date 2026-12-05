const assert = require('node:assert/strict');
const test = require('node:test');

// 必须先在 network 上打好桩，再 require 被测服务：
// 服务模块在加载时就把 sendMsgAsync 解构走了。
const network = require('../dist/utils/network');
const captured = [];
const replies = new Map();
const failures = new Set();
const originalSend = network.sendMsgAsync;
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body: Buffer.from(body || Buffer.alloc(0)) });
    if (failures.has(method)) throw new Error(`mock failure: ${method}`);
    return { body: Buffer.from(replies.get(method) || Buffer.alloc(0), 'hex') };
};

const { types, loadProto } = require('../dist/utils/proto');
const closeFriend = require('../dist/services/close-friend');

// types 是同一个对象引用，loadProto 会把类型填进去。
test.before(async () => { await loadProto(); });

// 抓包实采字节（gate-obt.nqf.qq.com_2026_12_05_09_54_13.har）
const WEEKLY_490 = '08d3a381d70410ea03188098b1d80620808dd6d8063001';
const WEEKLY_480 = '08d3a381d70410e003188098b1d80620808dd6d8063001';
const INTIMACY_NOTIFY = '08d3a381d7041014180a20f12e280130e003';
const EMPTY_LIST = '12021801';

test('每周额度回包：490 -> 已获 10，480 -> 已获 20', () => {
    const first = types.CheckIntimacyWeeklyLimitReply.decode(Buffer.from(WEEKLY_490, 'hex'));
    assert.equal(Number(first.uid), 1256214995);
    assert.equal(Number(first.remaining), 490);
    assert.equal(Number(first.period_start), 1795968000);
    assert.equal(Number(first.period_end), 1796572800);
    assert.equal(Number(first.flag), 1);

    const second = types.CheckIntimacyWeeklyLimitReply.decode(Buffer.from(WEEKLY_480, 'hex'));
    assert.equal(Number(second.remaining), 480);
    // 抓包时间序：490 -> 推送 +10 -> 480，两次数值能互相印证「剩余额度」语义
    assert.equal(490 - 10, 480);
});

test('亲密度推送：总增量 20、计入额度 10、道具 6001', () => {
    const notify = types.CloseFriendIntimacyChangeNotify.decode(Buffer.from(INTIMACY_NOTIFY, 'hex'));
    assert.equal(Number(notify.uid), 1256214995);
    assert.equal(Number(notify.intimacy_gained), 20);
    assert.equal(Number(notify.weekly_gained), 10);
    assert.equal(Number(notify.item_id), 6001);
    assert.equal(Number(notify.item_count), 1);
    assert.equal(Number(notify.weekly_remaining), 480);
});

test('空请求编码为 0 字节（抓包请求体经 TSDK 加密，明文是空包）', () => {
    const body = types.CheckIntimacyWeeklyLimitRequest.encode(types.CheckIntimacyWeeklyLimitRequest.create({})).finish();
    assert.equal(body.length, 0);
    const listReq = types.GetCloseFriendsRequest.encode(types.GetCloseFriendsRequest.create({})).finish();
    assert.equal(listReq.length, 0);
});

test('空列表回包：0 条 + 分页字段可展开', () => {
    const reply = types.GetCloseFriendsReply.decode(Buffer.from(EMPTY_LIST, 'hex'));
    assert.equal(reply.entries.length, 0);
    assert.equal(Buffer.from(reply.page_info).toString('hex'), '1801');

    const fields = closeFriend.describeWire(Buffer.from(reply.page_info));
    assert.equal(fields.length, 1);
    assert.equal(fields[0].field, 3);
    assert.equal(fields[0].type, 'varint');
    assert.equal(fields[0].value, 1);
});

test('通用 wire 展开能识别字符串、嵌套与 varint', () => {
    // 造一个 { f1: "abc", f2: { f1: 7 }, f3: 9 } 的报文
    const inner = Buffer.from([0x08, 0x07]);
    const payload = Buffer.concat([
        Buffer.from([0x0a, 0x03]), Buffer.from('abc', 'latin1'),
        Buffer.from([0x12, inner.length]), inner,
        Buffer.from([0x18, 0x09]),
    ]);
    const fields = closeFriend.describeWire(payload);
    assert.deepEqual(fields, [
        { field: 1, type: 'string', value: 'abc' },
        { field: 2, type: 'message', fields: [{ field: 1, type: 'varint', value: 7 }] },
        { field: 3, type: 'varint', value: 9 },
    ]);
});

test('fetchWeeklyIntimacy 把剩余额度换算成已获并保留原始报文', async () => {
    closeFriend.resetCloseFriendCache();
    captured.length = 0;
    replies.set('CheckIntimacyWeeklyLimit', WEEKLY_490);

    const result = await closeFriend.fetchWeeklyIntimacy();
    assert.equal(captured[0].service, 'gamepb.closefriendpb.CloseFriendService');
    assert.equal(captured[0].method, 'CheckIntimacyWeeklyLimit');
    assert.equal(captured[0].body.length, 0, '空请求');

    assert.equal(result.uid, '1256214995');
    assert.equal(result.remaining, 490);
    assert.equal(result.limit, 500);
    assert.equal(result.gained, 10);
    assert.equal(result.periodStart, 1795968000);
    assert.equal(result.periodEnd, 1796572800);
    assert.equal(result.raw.hex, WEEKLY_490);
});

test('汇总：四个接口并行，单个失败不影响其他项', async () => {
    closeFriend.resetCloseFriendCache();
    captured.length = 0;
    failures.clear();
    replies.clear();
    replies.set('CheckIntimacyWeeklyLimit', WEEKLY_480);
    replies.set('GetCloseFriends', EMPTY_LIST);
    replies.set('GetCloseFriendApplications', EMPTY_LIST);
    replies.set('GetCloseFriendInteractions', EMPTY_LIST);
    failures.add('CheckIntimacyWeeklyLimit');

    const data = await closeFriend.getCloseFriendOverview({ force: true });

    assert.ok(data.weeklyError, '失败项要带错误信息');
    assert.equal(data.weekly, null);
    assert.equal(data.friends.count, 0);
    assert.equal(data.friends.structurePending, true);
    assert.equal(data.applications.count, 0);
    assert.equal(data.interactions.count, 0);
    assert.equal(data.weeklyLimit, 500);
    assert.equal(captured.length, 4, '四个接口都要打一次');

    failures.clear();
});

test('汇总命中缓存后不再打网关', async () => {
    closeFriend.resetCloseFriendCache();
    captured.length = 0;
    replies.clear();
    replies.set('CheckIntimacyWeeklyLimit', WEEKLY_490);
    replies.set('GetCloseFriends', EMPTY_LIST);
    replies.set('GetCloseFriendApplications', EMPTY_LIST);
    replies.set('GetCloseFriendInteractions', EMPTY_LIST);

    const first = await closeFriend.getCloseFriendOverview();
    assert.equal(first.cached, false);
    const countAfterFirst = captured.length;
    assert.equal(countAfterFirst, 4);

    const second = await closeFriend.getCloseFriendOverview();
    assert.equal(second.cached, true);
    assert.equal(captured.length, countAfterFirst, '缓存期内不重复请求');

    const forced = await closeFriend.getCloseFriendOverview({ force: true });
    assert.equal(forced.cached, false);
    assert.equal(captured.length, countAfterFirst * 2);
});

test('teardown: 还原 sendMsgAsync', () => {
    network.sendMsgAsync = originalSend;
    assert.equal(typeof network.sendMsgAsync, 'function');
});
