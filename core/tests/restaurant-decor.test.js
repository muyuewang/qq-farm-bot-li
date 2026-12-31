const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const ACTIONS_PATH = path.join(__dirname, '../dist/services/restaurant/actions.js');
const MODEL_PATH = path.join(__dirname, '../dist/services/restaurant/model.js');

function loadActions(handlers) {
    const calls = [];
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent && path.resolve(parent.filename) === ACTIONS_PATH) {
            if (request === './transport') {
                return {
                    rpc: async (route, body, critical) => {
                        calls.push({ route, body, critical });
                        return handlers.rpc?.(route, body);
                    },
                    inScene: async run => run(null),
                    error: (code, message) => Object.assign(Error(message), { code }),
                };
            }
            if (request === './state') return { readSnapshot: async () => ({}) };
            if (request === '../../utils/utils') return { log: () => {} };
        }
        return originalLoad.apply(this, arguments);
    };
    try {
        delete require.cache[ACTIONS_PATH];
        return { actions: require(ACTIONS_PATH), calls };
    } finally {
        Module._load = originalLoad;
        delete require.cache[ACTIONS_PATH];
    }
}

function addedPayload(extra = {}) {
    return {
        layoutId: 7,
        added: [{ furnitureCfgId: 18090003, pos: { zoneId: 102, x: 8, y: 8, direction: 1 } }],
        expectedCosts: [{ itemId: 1034, amount: 5 }],
        ...extra,
    };
}

test('装修模型：官方占格/朝向/层级透传，已拥有但未在售的皮肤补入换肤目录', () => {
    const model = require(MODEL_PATH);
    const spec = model.furnitureInfo(18010001);
    assert.equal(spec.gridWidth, 1);
    assert.equal(spec.gridHeight, 2);
    assert.equal(spec.defaultDirection, 2);
    assert.equal(spec.directionMask, 15);
    assert.equal(spec.canDrag, true);
    assert.equal(spec.placeLayer, 1);

    const inventory = model.mapBuildInventory({
        skin_ids: ['180100010001'],
        skin_goods: [],
        furniture_goods: [],
        furnitures: [{
            instance_id: 1, item_id: 18010001, skin: { skin_id: '180100010001' },
            placement: { zone_id: 102, position_x: 8, position_y: 8, direction: 2 },
        }],
    });
    assert.deepEqual(inventory.ownedSkinIds, [180100010001]);
    const ownedSkin = inventory.items.find(item => item.isSkin && item.furnitureCfgId === 180100010001);
    assert.ok(ownedSkin, '已拥有但未在 skin_goods 中的皮肤应出现在目录中');
    assert.equal(ownedSkin.owned, 1);
    assert.equal(ownedSkin.unlocked, true);
    assert.equal(ownedSkin.furnitureTypeCode, 1);

    const layout = model.mapLayout({
        layout_id: 7,
        furnitures: [{
            instance_id: 1, item_id: 18010001, skin: { skin_id: '180100010001' },
            placement: { zone_id: 102, position_x: 8, position_y: 8, direction: 2 },
        }],
        covers: [{ item_id: 18040001, cell_ids: ['11', '12', '0'] }],
    });
    assert.equal(layout.layoutId, 7);
    assert.deepEqual(layout.covers, [{ itemId: 18040001, cellCount: 2, cellIds: [11, 12] }]);
    const placed = layout.placements[0];
    assert.equal(placed.gridWidth, 1);
    assert.equal(placed.gridHeight, 2);
    assert.equal(placed.defaultDirection, 2);
    assert.equal(placed.directionMask, 15);
    assert.equal(placed.placeLayer, 1);
    assert.equal(placed.furnitureTypeCode, 1);
});

test('装修预览与保存携带 layout_id，保存前先预览并校验消耗', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'previewLayout') return { costs: [{ id: 1034, count: 5 }], after_total: 100, before_total: 80 };
            if (route === 'saveLayout') return { costs: [{ id: 1034, count: 5 }] };
            return {};
        },
    });
    const preview = await actions.operate('previewLayout', addedPayload());
    assert.equal(preview.status, 'confirmed');
    assert.equal(preview.layoutPreview.costs[0].amount, 5);
    const previewCall = calls.at(-1);
    assert.equal(previewCall.route, 'previewLayout');
    assert.equal(previewCall.critical, true);
    assert.equal(previewCall.body.layout_id, 7);
    assert.deepEqual(previewCall.body.change.added, [{
        placement: { zone_id: 102, position_x: 8, position_y: 8, direction: 1 },
        item_id: 18090003,
    }]);
    assert.equal(previewCall.body.change.removed_instance_ids.length, 0);

    calls.length = 0;
    const saved = await actions.operate('saveLayout', addedPayload({ name: '大厅方案' }));
    assert.equal(saved.status, 'confirmed');
    assert.deepEqual(calls.map(c => c.route), ['previewLayout', 'saveLayout']);
    assert.equal(calls[0].body.layout_id, 7);
    assert.equal(calls[1].body.layout_id, 7);
    assert.equal(calls[1].body.name, '大厅方案');
});

test('装修保存：钻石消耗默认受保护，显式确认后允许保存', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'previewLayout') return { costs: [{ id: 1004, count: 8 }] };
            if (route === 'saveLayout') return { costs: [{ id: 1004, count: 8 }] };
            return {};
        },
    });
    await assert.rejects(actions.operate('saveLayout', addedPayload({ expectedCosts: [{ itemId: 1004, amount: 8 }] })),
        { code: 'RESTAURANT_DIAMOND_PROTECTED' });
    assert.deepEqual(calls.map(c => c.route), ['previewLayout']);
    calls.length = 0;
    const saved = await actions.operate('saveLayout', addedPayload({
        expectedCosts: [{ itemId: 1004, amount: 8 }], allowDiamond: true,
    }));
    assert.equal(saved.status, 'confirmed');
    assert.deepEqual(calls.map(c => c.route), ['previewLayout', 'saveLayout']);
});

test('装修保存：服务端实际报价高于预期时提示重新预览', async () => {
    const { actions, calls } = loadActions({
        rpc: async route => {
            if (route === 'previewLayout') return { costs: [{ id: 1034, count: 9 }] };
            return {};
        },
    });
    await assert.rejects(actions.operate('saveLayout', addedPayload()), { code: 'RESTAURANT_PRICE_CHANGED' });
    assert.deepEqual(calls.map(c => c.route), ['previewLayout']);
});
