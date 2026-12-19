const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const hex = (value) => Buffer.from(String(value || ''), 'hex');

test('GetLabInfo 回包解析 2026-12-18 抓包：剩余次数 3+3，重置时间戳与等级标记', async () => {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '../src/proto/ranchlabpb.proto'), { keepCase: true });
    const replyType = root.lookupType('gamepb.ranchlabpb.GetLabInfoReply');
    const reply = replyType.decode(hex('0a0d100320033080d8b9a1a9344801'));
    assert.equal(reply.info.length, 1);
    const info = reply.info[0];
    assert.equal(Number(info.field_2), 3);
    assert.equal(Number(info.field_4), 3);
    assert.equal(Number(info.reset_time_ms), 1797782400000);
    assert.equal(Number(info.field_9), 1);
    // 界面显示剩余培育次数 6/6：field_2 + field_4 = 6
    assert.equal(Number(info.field_2) + Number(info.field_4), 6);

    // 同步验证资源目录中的 proto 已包含 ranchlabpb
    const fs = require('node:fs');
    const source = fs.readFileSync(path.join(__dirname, '../src/utils/proto.ts'), 'utf8');
    assert.match(source, /ranchlabpb\.proto/);
    assert.match(source, /'ranchlabpb'/);
    assert.equal(root.lookupType('gamepb.ranchlabpb.GetLabInfoRequest').fieldsArray.length, 0);
});

test('培育所动物返回等级限制、闪耀幼崽和免费/付费消耗', () => {
    const lab = require('../dist/services/ranch/lab');
    const animals = lab.labAnimals({ remaining: 5, freeRemaining: 2, paidRemaining: 3, paidPrice: 30 }, 10);
    const duck = animals.find(animal => animal.id === 60002);
    assert.equal(duck.requiredLevel, 3);
    assert.equal(duck.available, true);
    assert.equal(duck.cub.name, '闪耀鸭幼崽');
    assert.deepEqual(duck.costItems.map(item => `${item.id}:${item.count}`), ['1008:1000', '1007:1080']);

    const rabbit = animals.find(animal => animal.id === 60004);
    assert.equal(rabbit.requiredLevel, 11);
    assert.equal(rabbit.available, false);

    // 松果次数用完后切到点券档位
    const paidCosts = lab.researchCostItems({ product_item: { id: 2060002 } }, { remaining: 3, freeRemaining: 0, paidRemaining: 3, paidPrice: 30 });
    assert.deepEqual(paidCosts.map(item => `${item.id}:${item.count}`), ['1002:30', '1007:1080']);
});

test('培育所配额字段：刷新星期、付费档位与下一次点券价格', () => {
    const lab = require('../dist/services/ranch/lab');
    const parsed = lab.parseLabInfo({ field_1: 3, field_2: 3, field_3: 0, field_4: 3, field_5: 30, reset_time_ms: 1797782400000 });
    assert.equal(parsed.freeRemaining, 0);
    assert.equal(parsed.paidRemaining, 3);
    assert.equal(parsed.paidPrice, 30);
    assert.deepEqual(lab.LAB_REFRESH_WEEKDAYS, [1, 5]);
    assert.equal(lab.LAB_REQUIRED_LEVEL, 26);
});