const assert = require('node:assert/strict');
const test = require('node:test');

// 2026-12-05 抓包 gate-obt.nqf.qq.com_2026_12_05_10_49_03.har（小号 非仙视角）
// AllLands 回包里带着大号放的小兔子：
//   social_event = {1: 6011, 2: 1220537209, 3: 1796393230, 4: 1796652430}
// 随后小号点一下，客户端发：
//   PlantService/Farming {2: 1224669173, 3: 0, 4: 0, 5: [6011], 9: 14769}
// 证明「烟花桶 / 小兔子 / 发疯大葱」走的是 social_events + FarmingRequest.field 5，
// 与本项目原先只处理 5005（青蛙）的通道完全一致。

const { getItemById } = require('../dist/config/gameConfig');

test('农场级放置道具判定：烟花/兔子/大葱/青蛙可清理，地块级道具不受影响', () => {
    const landAnalysis = require('../dist/services/farm/land-analysis');
    // 可清理：type=23、可使用、interaction_type 为空、描述含放置/放出
    for (const id of [5005, 6001, 6002, 6011, 6012]) {
        assert.equal(landAnalysis.isOwnerCleanableFarmSocialItem(String(id)), true, `${id} 应可清理`);
    }
    // 地块级（interaction_type=additemuseitem）必须继续走 interaction_uses，不在这里清理
    for (const id of [5006, 301101, 301102]) {
        assert.equal(landAnalysis.isOwnerCleanableFarmSocialItem(String(id)), false, `${id} 是地块级道具`);
    }
    // 自用 / 非放置类
    for (const id of [5003, 301103, 4002]) {
        assert.equal(landAnalysis.isOwnerCleanableFarmSocialItem(String(id)), false, `${id} 不是放置类道具`);
    }
});

test('社交事件清理列表：抓包里的 6011 能被识别', () => {
    const landAnalysis = require('../dist/services/farm/land-analysis');
    const reply = {
        social_events: [
            { item_id: 6011, visitor_gid: 1220537209, timestamp: 1796393230, expire_time: 1796652430 },
            { item_id: 5005, visitor_gid: 1220537209, timestamp: 1796393230, expire_time: 1796652430 },
            { item_id: 301101, visitor_gid: 1220537209, timestamp: 1796393230, expire_time: 1796652430 },
        ],
    };
    assert.deepEqual(landAnalysis.getCleanableFarmSocialEventItemIds(reply), [6011, 5005]);
});

test('社交事件详情：带出放置者、放置时间与过期时间', () => {
    const landAnalysis = require('../dist/services/farm/land-analysis');
    const details = landAnalysis.buildFarmSocialEventDetails({
        social_events: [{ item_id: 6011, visitor_gid: 1220537209, timestamp: 1796393230, expire_time: 1796652430 }],
    });
    assert.equal(details.length, 1);
    assert.equal(details[0].itemId, '6011');
    assert.equal(details[0].itemName, getItemById(6011).name);
    assert.equal(details[0].visitorGid, '1220537209');
    assert.equal(details[0].occurredAt, '1796393230');
    assert.equal(details[0].expiresAt, '1796652430');
    assert.equal(details[0].cleanable, true);
});

test('FarmSocialEvent proto：f4 解成 expire_time，f3 仍是放置时间', () => {
    // 直接从 AllLands 回包里截出来的那条 social_event 字节
    const raw = Buffer.from('08fb2e10f9d6ffc504188e92cbd806208efbdad806', 'hex');
    const { loadProto, types } = require('../dist/utils/proto');
    return loadProto().then(() => {
        const decoded = types.FarmSocialEvent.decode(raw);
        assert.equal(Number(decoded.item_id), 6011);
        assert.equal(String(decoded.visitor_gid), '1220537209');
        assert.equal(Number(decoded.timestamp), 1796393230);
        assert.equal(Number(decoded.expire_time), 1796652430);
    });
});

test('互动道具分类：农场级不要求选地块，地块级保持原样', () => {
    const items = require('../dist/services/friend-interaction-items');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(6011)), true, '小兔子是农场级');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(6001)), true, '烟花·玉兔望月是农场级');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(6012)), true, '发疯大葱是农场级');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(5005)), true, '青蛙是农场级');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(5006)), false, '乌云是地块级');
    assert.equal(items.isFarmPlacementItemMetadata(getItemById(301101)), false, '黄金虫是地块级');

    // 「自己农场也能放」只认描述里写明自己农场的：烟花桶、发疯大葱
    assert.equal(items.isSelfFarmPlacementItemMetadata(getItemById(6001)), true);
    assert.equal(items.isSelfFarmPlacementItemMetadata(getItemById(6012)), true);
    assert.equal(items.isSelfFarmPlacementItemMetadata(getItemById(6011)), false, '小兔子只能放好友农场');
    assert.equal(items.isSelfFarmPlacementItemMetadata(getItemById(5005)), false, '青蛙只能放好友农场');
});

test('互动道具：小兔子 / 烟花 会出现在「可对好友农场使用」列表', async () => {
    const items = require('../dist/services/friend-interaction-items');
    // 直接跑判定链路，不依赖真实背包：模拟 items 的过滤语义
    const candidates = [6001, 6002, 6011, 6012, 5005, 5006, 301101];
    const farmLevel = candidates.filter(id => items.isFarmPlacementItemMetadata(getItemById(id)));
    assert.deepEqual(farmLevel, [6001, 6002, 6011, 6012, 5005]);
});
