const assert = require('node:assert/strict');
const test = require('node:test');

// linked-steal.ts 的 pickTargetLands / pickAlreadyStolenLands 都是纯函数，
// 依赖在调用时才 require（farm/stealers、land-analysis、config），可直接测。
const linkedSteal = require('../dist/services/linked-steal');

const MAIN_GID = 2000000001;
const SMALL_GID = 2000000002;
const STAMP = '1026086/1/1797908941';

function plant(overrides = {}) {
    return {
        id: 1026086,
        season: 1,
        phases: [{ phase: 6, begin_time: 1797908941 }],
        stealable: true,
        ...overrides,
    };
}

// 造一个「服务端 stealers 含大号 gid」的字节串（packed varint GID 列表）。
// 关键：plantpb 的 stealers(field 14) 经 protobufjs 解码后交给业务的**只是 payload**，
// 外层 tag(114) + length 已经被吃掉。parseStealerGids() 严格解析 payload，
// 把 tag 塞进去会解出非法小 GID 而被整段丢弃（曾因此误报 2 个测试失败）。
function encodeStealers(gids) {
    function varint(n) {
        let v = BigInt(n);
        const out = [];
        while (v >= 0x80n) {
            out.push(Number((v & 0x7fn) | 0x80n));
            v >>= 7n;
        }
        out.push(Number(v));
        return out;
    }
    const payload = [];
    for (const gid of gids) payload.push(...varint(gid));
    return Buffer.from(payload);
}

test('解死锁：大号已偷过且季次一致的地块被识别为「待补发回执」', () => {
    const wanted = new Map([[1, STAMP], [2, STAMP], [7, STAMP]]);
    const lands = [
        { id: 1, plant: plant({ stealers: encodeStealers([MAIN_GID]) }) },  // 大号已偷
        { id: 2, plant: plant({ stealers: Buffer.alloc(0) }) },             // 没人偷
        { id: 7, plant: plant({ stealers: encodeStealers([999999999]) }) }, // 别人偷
    ];
    const already = linkedSteal.pickAlreadyStolenLands(lands, wanted, MAIN_GID);
    assert.deepEqual(already, [1], '只认大号自己偷过、且季次一致的地块');
});

test('换季 / 未成熟 / 非通知地块不会被误判为已偷过', () => {
    const wanted = new Map([[1, STAMP], [2, STAMP]]);
    const nextSeasonStamp = '1026086/2/1798000000';
    const lands = [
        // 作物季次变了（新一轮），即使 stealers 有大号也不算「这一季已处理」
        { id: 1, plant: plant({ season: 2, phases: [{ begin_time: 1798000000 }], stealers: encodeStealers([MAIN_GID]) }) },
        // 不在通知里
        { id: 3, plant: plant({ stealers: encodeStealers([MAIN_GID]) }) },
        // 空地
        { id: 2, plant: null },
    ];
    assert.deepEqual(linkedSteal.pickAlreadyStolenLands(lands, wanted, MAIN_GID), []);
    // 自检：nextSeasonStamp 与 STAMP 确实不同，测试前提成立
    assert.notEqual(nextSeasonStamp, STAMP);
});

test('解死锁：已偷过的地不再进入 pickTargetLands（不重复偷）', () => {
    const wanted = new Map([[1, STAMP], [2, STAMP]]);
    const lands = [
        { id: 1, plant: plant({ stealers: encodeStealers([MAIN_GID]) }) }, // 已偷过
        { id: 2, plant: plant({ stealers: Buffer.alloc(0) }) },            // 成熟但没人偷：对照组
    ];
    // 需要 config 里的 PlantPhase.MATURE，加载真实配置
    require('../dist/config/config');
    const targets = linkedSteal.pickTargetLands(lands, wanted, MAIN_GID);
    assert.deepEqual(targets, [2], '已偷过的地不该再偷；对照组证明地块确实处于可偷状态');
    // 但 pickAlreadyStolenLands 能识别它 —— 两者合起来才不会死锁
    assert.deepEqual(linkedSteal.pickAlreadyStolenLands(lands, wanted, MAIN_GID), [1]);
});

// ---- 小号不偷大号：protected gid 集合 ----
const linkedHarvest = require('../dist/services/linked-harvest');

test('protectedGids：master 下发与本地回执兜底都能记住大号 gid', () => {
    linkedHarvest.setProtectedGids([]);
    assert.deepEqual(linkedHarvest.getProtectedGids(), []);

    // master 下发的列表
    linkedHarvest.setProtectedGids([MAIN_GID, '123456', -1, 'abc']);
    assert.deepEqual(linkedHarvest.getProtectedGids(), [MAIN_GID, 123456], '只保留正数 gid');

    // 收到 actor 回执时的本地兜底注入
    linkedHarvest.rememberProtectedGid(888888);
    assert.ok(linkedHarvest.getProtectedGids().includes(888888));

    // 重复注入不产生重复项
    linkedHarvest.rememberProtectedGid(MAIN_GID);
    assert.equal(linkedHarvest.getProtectedGids().filter(g => g === MAIN_GID).length, 1);
});

test('protectedGids：setProtectedGids 会清空旧的（config 刷新时避免残留）', () => {
    linkedHarvest.setProtectedGids([111, 222]);
    linkedHarvest.setProtectedGids([333]);
    assert.deepEqual(linkedHarvest.getProtectedGids(), [333]);
});

// ---- 面板 0 块可收时不应再记「等待大号确认」假告警 ----
test('waitingIds：没有成熟作物时为空，不产生等待通知', async () => {
    const sent = [];
    const h = linkedHarvest.createLinkedHarvest({
        getLink: () => ({ mainAccountId: '15', linkId: 'L1' }),
        now: () => 1797925000000,
        send: message => sent.push(message),
    });
    const growing = plant({ phases: [{ phase: 2, begin_time: 1797908941 }] });
    const result = await h.select('14', SMALL_GID, [1], async () => ({ lands: [{ id: 1, plant: growing }] }), () => false, () => {});
    assert.deepEqual(result.ids, []);
    assert.deepEqual(result.waitingIds, [], '未成熟地块不算「等待大号回执」');
    assert.equal(sent.length, 0);
});

test('waitingIds：成熟但无回执时列出地块，供日志区分真等待', async () => {
    const sent = [];
    const h = linkedHarvest.createLinkedHarvest({
        getLink: () => ({ mainAccountId: '15', linkId: 'L2' }),
        now: () => 1797925000000,
        send: message => sent.push(message),
    });
    const result = await h.select('14', SMALL_GID, [1], async () => ({ lands: [{ id: 1, plant: plant() }] }), () => true, () => {});
    assert.deepEqual(result.ids, []);
    assert.deepEqual(result.waitingIds, [1]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'linked_harvest_ready');
    assert.deepEqual(sent[0].landIds, [1]);
});

test('ready 通知被去重 2 分钟后重发，避免大号重启期间丢消息造成永久等待', async () => {
    const sent = [];
    let clock = 1797925000000;
    const h = linkedHarvest.createLinkedHarvest({
        getLink: () => ({ mainAccountId: '15', linkId: 'L3' }),
        now: () => clock,
        send: message => sent.push(message),
    });
    const lands = async () => ({ lands: [{ id: 1, plant: plant() }] });
    await h.select('14', SMALL_GID, [1], lands, () => true, () => {});
    assert.equal(sent.length, 1);
    clock += 30_000;
    await h.select('14', SMALL_GID, [1], lands, () => true, () => {});
    assert.equal(sent.length, 1, '同一批 30 秒内不重复打扰大号');
    clock += 120_000;
    await h.select('14', SMALL_GID, [1], lands, () => true, () => {});
    assert.equal(sent.length, 2, '大号若刚才不在线，2 分钟后必须重发一次');
});

test('服务端证据兜底：无 actor 回执但 stealers 含关联大号时直接放行收获', async () => {
    linkedHarvest.setProtectedGids([MAIN_GID]);
    const h = linkedHarvest.createLinkedHarvest({
        getLink: () => ({ mainAccountId: '15', linkId: 'SERVER-EVIDENCE-L1' }),
        now: () => 1797925000000,
        send: () => {},
    });
    const lands = async () => ({ lands: [{ id: 1, plant: plant({ stealers: encodeStealers([MAIN_GID]) }) }] });
    const result = await h.select('14', SMALL_GID, [1], lands, () => true, () => {});
    assert.deepEqual(result.ids, [1], '服务端已记录大号偷过这一季，不依赖跨进程回执');
    assert.deepEqual(result.waitingIds, []);
});

test('服务端证据兜底：别人偷过或尚未被偷时不放行，且不认识大号 GID 时也不误放行', async () => {
    linkedHarvest.setProtectedGids([MAIN_GID]);
    let clock = 1797925000000;
    const h = linkedHarvest.createLinkedHarvest({
        getLink: () => ({ mainAccountId: '15', linkId: 'SERVER-EVIDENCE-L2' }),
        now: () => clock,
        send: () => {},
    });
    const someoneElse = async () => ({ lands: [{ id: 1, plant: plant({ stealers: encodeStealers([999999999]) }) }] });
    assert.deepEqual((await h.select('14', SMALL_GID, [1], someoneElse, () => true, () => {})).waitingIds, [1]);

    linkedHarvest.setProtectedGids([]);
    clock += 31_000;
    const byMain = async () => ({ lands: [{ id: 1, plant: plant({ stealers: encodeStealers([MAIN_GID]) }) }] });
    const unknown = await h.select('14', SMALL_GID, [1], byMain, () => true, () => {});
    assert.deepEqual(unknown.ids, [], '未确认关联大号 GID 时不能凭 stealers 放行');
    assert.deepEqual(unknown.waitingIds, [1]);
});
