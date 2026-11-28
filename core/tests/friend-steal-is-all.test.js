const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const protobuf = require('protobufjs');

// 打桩必须在 require api 模块之前：api.ts 用 `const { sendMsgAsync } = require(...)`
// 在加载时解构，晚于加载再替换模块导出不会生效。
const network = require('../dist/utils/network');
const captured = [];
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body });
    return { body: Buffer.alloc(0) };
};
network.getUserState = () => ({ gid: 999 });

// scheduler 模块体量大且带副作用，这里换成只提供被调用方法的桩。
const schedulerPath = require.resolve('../dist/services/friend/scheduler');
require.cache[schedulerPath] = {
    id: schedulerPath,
    filename: schedulerPath,
    loaded: true,
    exports: {
        updateOperationLimits() {},
        autoDisableHelpByExpLimit() {},
    },
};

const friendApi = require('../dist/services/friend/api');
const farmApi = require('../dist/services/farm/api');
const { loadProto } = require('../dist/utils/proto');

async function loadHarvestRequest() {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '../src/proto/plantpb.proto'), { keepCase: true });
    return root.lookupType('gamepb.plantpb.HarvestRequest');
}

test('偷好友只偷列出的地块：好友分支 is_all=false', async () => {
    await loadProto();
    const HarvestRequest = await loadHarvestRequest();
    captured.length = 0;

    await friendApi.stealHarvest(123, [1, 2, 3]);

    assert.equal(captured.length, 1, '应当只发一次 Harvest');
    assert.equal(captured[0].service, 'gamepb.plantpb.PlantService');
    assert.equal(captured[0].method, 'Harvest');
    const req = HarvestRequest.decode(captured[0].body);
    assert.equal(req.is_all, false, '好友分支必须带 is_all=false（只偷列出的地块）');
    assert.deepEqual(req.land_ids.map(Number), [1, 2, 3]);
    assert.equal(Number(req.host_gid), 123);
});

test('回归护栏：自家收获仍是 is_all=true（不要一起改）', async () => {
    await loadProto();
    const HarvestRequest = await loadHarvestRequest();
    captured.length = 0;

    await farmApi.harvest([4, 5]);

    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, 'Harvest');
    const req = HarvestRequest.decode(captured[0].body);
    assert.equal(req.is_all, true, '自家收获必须保持 is_all=true');
    assert.deepEqual(req.land_ids.map(Number), [4, 5]);
    assert.equal(Number(req.host_gid), 999);
});
