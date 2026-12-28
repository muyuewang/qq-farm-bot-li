const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadRestaurant() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/taskpb.proto'),
    ], { keepCase: true });
    return root.lookup('gamepb.restaurantpb');
}

function roundTrip(ns, name, value) {
    const Type = ns.lookupType(name);
    return Type.decode(Type.encode(Type.fromObject(value)).finish());
}

function hex(ns, name, value) {
    const Type = ns.lookupType(name);
    return Buffer.from(Type.encode(Type.fromObject(value)).finish()).toString('hex');
}

test('餐厅协议按本机客户端 schema 编码创建、补货、雇佣和清理请求', async () => {
    const ns = await loadRestaurant();
    const create = roundTrip(ns, 'CreateRestaurantRequest', { name: '泉畔食坊', cuisine_id: 2, character_id: 1 });
    assert.equal(create.name, '泉畔食坊');
    assert.equal(Number(create.cuisine_id), 2);
    assert.equal(Number(create.character_id), 1);

    const restock = roundTrip(ns, 'RestockDishRequest', { slot: { slot_id: 1, dish_id: 1902001, count: 40 } });
    assert.equal(Number(restock.slot.slot_id), 1);
    assert.equal(Number(restock.slot.dish_id), 1902001);
    assert.equal(Number(restock.slot.count), 40);
    assert.equal(hex(ns, 'RestockDishRequest', { all: true }), '1001');

    const replace = roundTrip(ns, 'ReplaceDishRequest', { slot_id: 1, dish_id: 1902002 });
    assert.equal(Number(replace.slot_id), 1);
    assert.equal(Number(replace.dish_id), 1902002);

    assert.equal(hex(ns, 'HireStaffRequest', { targets: [{ source: 1, tier_id: 1, job: 1, cfg_id: 19 }] }), '0a080801180120013013');
    assert.equal(hex(ns, 'CleanTrashRequest', { trash_ids: Buffer.alloc(0) }), '1200');
    assert.equal(hex(ns, 'CleanTrashRequest', { host_gid: '1218027757' }).startsWith('08'), true);
});

test('MarkRecipeViewedRequest 的菜谱 ID 是 packed varint', async () => {
    const ns = await loadRestaurant();
    assert.equal(hex(ns, 'MarkRecipeViewedRequest', { dish_ids: [1902001] }), '0a03b18b74');
});

test('GetRestaurantReply 能解出餐厅资料、菜品槽位、装修布局和社交信息', async () => {
    const ns = await loadRestaurant();
    const decoded = roundTrip(ns, 'GetRestaurantReply', {
        restaurant: {
            profile: { name: '泉畔食坊', level: 2, exp: 1000, avatar_id: 1 },
            status: 1,
            dish_slots: { main_slot: [{ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1902001, remaining: 31, capacity: 60 }] },
            layout: {
                layout_id: 1,
                version: 6,
                furnitures: [{
                    instance_id: 2,
                    item_id: 18110001,
                    level: 1,
                    placement: { zone_id: 106, position_x: 9, position_y: 1, direction: 2 },
                    skin: { skin_id: 0 },
                }],
            },
            score: { total_score: 554, next_decor_level_score: 6200 },
            social: { can_clean_trash: true, trashes: [{ trash_id: 7, item: { id: 6020, count: 1 } }] },
        },
    });
    const r = decoded.restaurant;
    assert.equal(r.profile.name, '泉畔食坊');
    assert.equal(Number(r.profile.level), 2);
    assert.equal(Number(r.dish_slots.main_slot[0].remaining), 31);
    assert.equal(Number(r.layout.furnitures[0].placement.zone_id), 106);
    assert.equal(Number(r.layout.furnitures[0].placement.position_x), 9);
    assert.equal(Number(r.score.total_score), 554);
    assert.equal(Number(r.social.trashes[0].item.id), 6020);
});

test('GetStaffCandidatesResponse 保留系统员工与好友候选的餐厅归属', async () => {
    const decoded = roundTrip(await loadRestaurant(), 'GetStaffCandidatesResponse', {
        candidates: [
            { target: { name: '乐呵呵', avatar_id: 113, source: 1 }, state: 1, working_job: 1, cfg_id: 16, hire_costs: [{ tier_id: 1, wage: 336, hire_sec: 21600 }] },
            { target: { gid: '1014343107', name: '山有木兮木有枝', source: 2 }, shop: { name: '川味食堂', level: 8 }, employer_shop: { name: '云菜小馆', level: 3 }, state: 2, working_job: 2 },
        ],
    });
    assert.equal(decoded.candidates[0].target.name, '乐呵呵');
    assert.equal(Number(decoded.candidates[0].cfg_id), 16);
    assert.equal(Number(decoded.candidates[0].hire_costs[0].wage), 336);
    assert.equal(Number(decoded.candidates[1].target.source), 2);
    assert.equal(decoded.candidates[1].shop.name, '川味食堂');
    assert.equal(decoded.candidates[1].employer_shop.name, '云菜小馆');
});

test('偷师、访客餐厅、装修与任务协议字段可编码/解码', async () => {
    const ns = await loadRestaurant();
    const candidates = roundTrip(ns, 'GetStudyCandidatesReply', {
        candidates: [{ dish_id: 1901003, total_proficiency: 1, proficiency_cap: 5, preview: { plan_study_sec: 720, expected_proficiency: 2, max_tuition: { id: 1034, count: 600 } } }],
    });
    assert.equal(Number(candidates.candidates[0].dish_id), 1901003);
    assert.equal(Number(candidates.candidates[0].preview.plan_study_sec), 720);
    assert.equal(Number(candidates.candidates[0].preview.max_tuition.count), 600);

    const dispatches = roundTrip(ns, 'GetStudyDispatchesReply', {
        records: [{ dispatch_id: 1, state: 1, host_gid: '1218027757', dish_id: 1901003, learned_sec: 15, plan_study_sec: 720, expected_proficiency: 2 }],
    });
    assert.equal(Number(dispatches.records[0].dispatch_id), 1);
    assert.equal(String(dispatches.records[0].host_gid), '1218027757');
    assert.equal(Number(dispatches.records[0].plan_study_sec), 720);

    const visitor = roundTrip(ns, 'GetRestaurantVisitorViewReply', {
        restaurant: {
            brief: { name: '巴蜀饭铺', level: 8 },
            layout: { furnitures: [{ instance_id: 1, item_id: 18050001, placement: { zone_id: 106, position_x: 3, position_y: 2, direction: 1 } }] },
            score: { total_score: 723, decor_level: 2 },
        },
    });
    assert.equal(visitor.restaurant.brief.name, '巴蜀饭铺');
    assert.equal(Number(visitor.restaurant.layout.furnitures[0].placement.position_x), 3);
    assert.equal(Number(visitor.restaurant.score.total_score), 723);

    const preview = roundTrip(ns, 'PreviewSaveLayoutRequest', {
        change: { added: [{ item_id: 18090003, placement: { zone_id: 102, position_x: 9, position_y: 7, direction: 1 } }] },
    });
    assert.equal(Number(preview.change.added[0].item_id), 18090003);
    assert.equal(Number(preview.change.added[0].placement.position_y), 7);

    const task = roundTrip(ns, 'TaskInfoReply', {
        task_info: { tasks: [{ id: 600002, progress: 5, is_claimed: true, is_unlocked: true, total_progress: 5, desc: '接待5名顾客', task_type: 8, rewards: [{ id: 1036, count: 20 }] }] },
    });
    assert.equal(Number(task.task_info.tasks[0].id), 600002);
    assert.equal(task.task_info.tasks[0].is_claimed, true);
    assert.equal(Number(task.task_info.tasks[0].rewards[0].id), 1036);
});
