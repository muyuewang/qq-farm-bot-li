"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const feed_receipt_1 = require("./feed-receipt");
const ranch_automation_1 = require("../../config/ranch-automation");
const { rpc, inScene } = require('./transport');
const { loadBag, loadRaw, snapshot, balance, taskList, catalog, market, canCatalog, ranchMallCatalog, canLockRanchItem, resourceBalance, salePrices, shedAwaitingActivation, facilityAwaitingActivation } = require('./state');
const { animalMap, cubMap, canMap, facilityMap, itemMap, taskMap, error, positiveId, positiveCount, quantity, itemDto, sumItems, signature } = require('./model');
const reservations = require('./operation-state');
const { recordOperation } = require('../stats');
const { getServerTimeSec } = require('../../utils/utils');
const { setTimeout: wait } = require('node:timers/promises');
const { ACTIONS } = require('./contract');
const DIRECT_ACTIONS = new Set(['feed', 'produce', 'harvest', 'clean']);
const FRIEND_INTERACTIONS = new Set(['stroke', 'putMosquito', 'cleanFriend', 'produceFriend']);
const LABELS = {
    buy: '购买牧场商品', place: '放养幼崽', addGrass: '补充牧草', useCan: '添加罐头', useItem: '使用道具', feed: '喂养动物',
    produce: '牧场生产', harvest: '牧场收获', sell: '出售牧场产物', clean: '清理牧场', upgrade: '升级牧场设施',
    speedUpUpgrade: '沙漏加速升级', completeUpgrade: '完成牧场升级', claimTasks: '领取牧场任务', reportEntry: '完成牧场引导', exchange: '集市兑换',
    activateShed: '解锁牧场棚',
    activateFacility: '解锁动物培育所',
    claimIllustrated: '领取牧场图鉴奖励',
    research: '培育闪耀幼崽',
    placeDecor: '放置闪耀动物装扮',
    recallDecor: '收回闪耀动物装扮',
    claimDecorReward: '领取闪耀礼包',
    claimDailyShare: '领取每日首次分享礼包',
    buyCan: '购买牧场罐头', buyMall: '购买牧场商城商品', setItemLock: '设置物品锁定',
    release: '放生动物',
};
function selectedAnimals(raw, input, eligible) {
    const all = raw.cells.facilities.flatMap((facility) => facility.ranch?.animals || []);
    if (input.all === true)
        return all.filter(eligible);
    const ranchId = positiveId(input.ranchId, '牧场设施');
    const animalId = positiveCount(input.animalId);
    const animal = all.find((entry) => quantity(entry.ranch_inst_id) === ranchId && entry.animal_inst_id === animalId);
    if (!animal || !eligible(animal))
        throw error('RANCH_STATE_CHANGED', '动物状态已变化，请刷新后重新操作');
    return [animal];
}
function animalRefs(animals) {
    return animals.map(animal => ({ ranch_inst_id: quantity(animal.ranch_inst_id), animal_inst_id: animal.animal_inst_id }));
}
function feedDurations(config) {
    return [0, config.infant_sec, config.grow_sec, config.product_round_sec, config.mature_sec];
}
function matchesFeedStage(animal, stage, nowMs) {
    if (stage === 'to_production')
        return animal.stage === 2;
    if (stage === 'near_harvest') {
        const remaining = Number(animal.mature_ready_at_ms) - nowMs;
        return animal.stage === 4 && remaining > 0 && remaining <= ranch_automation_1.RANCH_NEAR_HARVEST_MS;
    }
    if (stage === 'longest') {
        const config = animalMap.get(Number(animal.animal_id));
        if (!config)
            return false;
        const durations = feedDurations(config);
        const current = durations[animal.stage];
        return current > 0 && current === Math.max(...durations);
    }
    return true;
}
function isClientReportedTask(task) {
    if (!task?.unlocked || task.claimed)
        return false;
    if (BigInt(task.total) <= 0n || BigInt(task.progress) >= BigInt(task.total))
        return false;
    return taskMap.get(Number(task.id))?.condition === '客户端上报进度';
}
function upgradeEndMs(value) {
    const end = Number(value);
    return end < 100_000_000_000 ? end * 1000 : end;
}
function remainingUpgradeSeconds(endMs) {
    return Math.max(0, Math.ceil(endMs / 1000) - getServerTimeSec());
}
async function planAction(action, input, raw, produceTargets, feedStage) {
    if (!ACTIONS.includes(action))
        throw error('INVALID_ARGUMENT', '不支持的牧场操作');
    const plan = { action, label: LABELS[action], route: action, payload: {}, costItems: [], marker: null, expectedRewards: [], count: 1 };
    if (action === 'buy') {
        const goodsId = positiveId(input.goodsId, '商品');
        const count = positiveCount(input.count);
        const shop = await catalog(raw, Number(input.shopId));
        const good = shop.goods.find((entry) => entry.id === goodsId);
        if (!good?.available)
            throw error('GOODS_UNAVAILABLE', '商品尚未解锁、已售罄或配置未确认');
        if (count > good.maxCount || (good.remaining !== null && count > good.remaining))
            throw error('PURCHASE_LIMIT_EXCEEDED', '数量超过本次购买或限购上限');
        if (input.autoPlace === true && !good.animal)
            throw error('INVALID_ARGUMENT', '只有幼崽可以自动放养');
        if (input.autoPlace === true) {
            const kind = good.animal.husbandry_type === '窝' ? 1 : 2;
            const room = raw.cells.facilities.filter((f) => f.ranch?.husbandry_type === kind).reduce((sum, f) => sum + f.ranch.capacity - f.ranch.animal_count, 0);
            if (room < count)
                throw error('RANCH_FULL', '窝或棚的空位不足，请减少数量或先放入背包');
            plan.autoPlaceAnimalId = good.animal.id;
        }
        plan.payload = { goods_id: goodsId, num: count, price: good.price.count, auto_add: input.autoPlace === true };
        plan.costItems = [itemDto({ id: good.price.id, count: BigInt(good.price.count) * BigInt(count) })];
        plan.expectedRewards = [itemDto({ id: good.reward.id, count: BigInt(good.reward.count) * BigInt(count) })];
        plan.label = `购买${plan.expectedRewards[0].name} ×${plan.expectedRewards[0].count}`;
        plan.marker = shop.shopId;
    }
    else if (action === 'buyCan' || action === 'buyMall') {
        const catalog = action === 'buyCan' ? canCatalog : ranchMallCatalog;
        const current = await catalog(raw, Number(input.slotType ?? 6));
        const id = positiveId(input.goodsId, '商城商品');
        plan.route = 'buyCan';
        const count = positiveCount(input.count);
        const good = current.goods.find((row) => row.id === id);
        if (!good?.available || count > good.maxCount || good.remaining !== null && count > good.remaining)
            throw error('GOODS_UNAVAILABLE', '商城商品不可购买或超过限购数量');
        plan.payload = { goods_id: id, count };
        plan.costItems = good.free ? [] : [itemDto({ id: good.price.id, count: BigInt(good.price.count) * BigInt(count) })];
        plan.expectedRewards = good.rewards.map((item) => itemDto({ id: item.id, count: BigInt(item.count) * BigInt(count) }));
        plan.marker = { slotType: current.slotType, free: good.free };
        plan.label = `${good.free ? '领取' : '购买'}${good.name} ×${count}`;
    }
    else if (action === 'setItemLock') {
        const locked = input.locked;
        if (typeof locked !== 'boolean')
            throw error('INVALID_ARGUMENT', '请选择上锁或解锁');
        const requested = Array.isArray(input.itemUids) ? input.itemUids : [input.uid];
        if (!requested.length)
            throw error('INVALID_ARGUMENT', '请选择物品');
        const uids = [...new Set(requested.map((uid) => positiveId(uid, '物品批次')))].sort();
        const byUid = new Map(raw.bag.physical_items.map((item) => [quantity(item.uid), item]));
        const items = uids.map(uid => {
            const item = byUid.get(uid);
            if (!item || !canLockRanchItem(item))
                throw error('RANCH_ITEM_NOT_LOCKABLE', '所选物品不支持锁定或已变化');
            return item;
        });
        const changed = items.filter(item => item.is_locked !== locked);
        plan.route = locked ? 'lockItems' : 'unlockItems';
        plan.payload = { item_uids: changed.map(item => quantity(item.uid)) };
        plan.marker = { items: changed.map(item => ({ uid: quantity(item.uid), id: quantity(item.id) })), locked };
        plan.count = changed.length;
        const target = changed.length === 1 ? itemDto(changed[0]).name : `${changed.length} 格物品`;
        plan.label = `${locked ? '锁定' : '解锁'}${target}`;
    }
    else if (action === 'place') {
        const ranchId = positiveId(input.ranchId, '牧场设施');
        const itemId = Number(positiveId(input.itemId, '幼崽'));
        const count = positiveCount(input.count);
        const animal = cubMap.get(itemId);
        const ranch = raw.cells.facilities.find((facility) => quantity(facility.instance_id) === ranchId)?.ranch;
        if (!animal || !ranch || ranch.husbandry_type !== (animal.husbandry_type === '窝' ? 1 : 2))
            throw error('RANCH_ANIMAL_MISMATCH', '幼崽与窝或棚不匹配');
        if (count > ranch.capacity - ranch.animal_count)
            throw error('RANCH_FULL', '窝或棚的空位不足');
        plan.payload = { items: Array.from({ length: count }, () => ({ ranch_inst_id: ranchId, animal_id: animal.id, giant_cub_item_id: animal.giantCubItemId || 0, shine_cub_item_id: animal.shineCubItemId || 0 })) };
        plan.costItems = [itemDto({ id: itemId, count })];
        plan.label = `放养${plan.costItems[0].name} ×${count}`;
        if (animal.shineCubItemId)
            plan.message = '闪耀幼崽成熟收获时触发闪耀变异，可在牧场「装扮」中放置获得光环加成';
        plan.marker = { ranchId, animalId: animal.id, capacity: ranch.capacity, occupied: ranch.animal_count };
        plan.count = count;
    }
    else if (action === 'addGrass') {
        const facilityId = positiveId(input.facilityId, '牧草机');
        const count = positiveCount(input.count);
        const facility = raw.cells.facilities.find((entry) => quantity(entry.instance_id) === facilityId && entry.module_type === 8);
        if (raw.recipient && (!facility?.feed_machine || facility.state !== 1))
            throw error('RANCH_STATE_CHANGED', '好友牧草机已变化，请刷新');
        if (!facility?.feed_machine || count > facility.capacity - facility.feed_machine.feed_count)
            throw error('RANCH_GRASS_CAPACITY', '牧草机剩余容量不足');
        plan.payload = { instance_id: facilityId, add_count: count, use_gold: false };
        if (raw.recipient) {
            plan.payload.host_gid = raw.recipient.gid;
            plan.label = `向${raw.recipient.name}赠送牧草`;
            plan.count = count;
        }
        plan.costItems = [itemDto({ id: 7001, count })];
        plan.marker = { capacity: facility.capacity, level: facility.level };
    }
    else if (action === 'useCan') {
        const uid = positiveId(input.uid, '罐头批次');
        const count = positiveCount(input.count);
        const item = raw.bag.physical_items.find((entry) => quantity(entry.uid) === uid);
        const config = item && canMap.get(Number(item.id));
        if (!config || item.is_locked || BigInt(quantity(item.count)) < BigInt(count))
            throw error('RANCH_CAN_UNAVAILABLE', '罐头库存不足或已锁定');
        plan.payload = { item: { id: quantity(item.id), uid, count } };
        plan.costItems = [itemDto({ id: item.id, count })];
        plan.bucketId = config.feed_type === '有机罐头' ? 7004 : 7003;
        plan.marker = { uid, bucketId: plan.bucketId, seconds: config.speed_up_secs };
        plan.expectedSeconds = BigInt(config.speed_up_secs) * BigInt(count);
    }
    else if (action === 'useItem') {
        const uid = positiveId(input.uid, '道具批次');
        const count = positiveCount(input.count);
        const item = raw.bag.physical_items.find((entry) => quantity(entry.uid) === uid);
        const metadata = item && itemMap.get(Number(item.id));
        if (!item || item.is_locked || metadata?.can_use !== 1 || Number(metadata?.type) !== 11 || BigInt(quantity(item.count)) < BigInt(count)) {
            throw error('RANCH_ITEM_UNAVAILABLE', '道具库存、锁定状态或使用条件已变化');
        }
        plan.route = 'useItem';
        plan.payload = { item: { id: quantity(item.id), uid, count } };
        plan.costItems = [itemDto({ id: item.id, count })];
        plan.label = `使用${itemDto(item).name} ×${count}`;
        plan.marker = { uid, itemId: Number(item.id), count };
    }
    else if (action === 'feed') {
        const bucketType = Number(input.bucketType);
        if (![1, 2].includes(bucketType))
            throw error('INVALID_ARGUMENT', '请选择有机或普通罐头');
        const feedable = selectedAnimals(raw, input, () => true).filter(animal => animal.can_feed);
        const unused = feedable.filter(animal => bucketType === 1 || !animal.limited_can_used);
        const strategy = feedStage ?? (bucketType === 2 && input.normalStage === 'longest' ? 'longest' : 'any');
        const nowSeconds = getServerTimeSec();
        const animals = unused.filter(animal => matchesFeedStage(animal, strategy, nowSeconds * 1000));
        if (!animals.length) {
            // 空目标要分清是「没动物可喂」「本轮罐头已用完」还是「被使用时机策略挡下」，提示才有指导性。
            if (!feedable.length)
                plan.message = '当前没有可喂养的动物';
            else if (!unused.length)
                plan.message = '罐头本轮已使用';
            else
                plan.message = strategy === 'longest' ? '当前没有处于最长生长阶段的可喂养动物' : '当前没有符合罐头使用时机的动物';
        }
        plan.payload = { targets: animalRefs(animals), bucket_type: bucketType };
        const maxSeconds = animals.reduce((sum, animal) => {
            const config = animalMap.get(Number(animal.animal_id));
            if (!config)
                throw error('RANCH_CONFIG_UNKNOWN', '动物阶段配置尚未同步');
            const durations = feedDurations(config);
            const deadlines = [0, animal.infant_ready_at_ms, animal.grow_ready_at_ms, animal.produce_ready_at_ms, animal.mature_ready_at_ms];
            const remaining = Math.max(0, Math.ceil(Number(deadlines[animal.stage]) / 1000) - nowSeconds);
            const upperBound = Math.max(durations[animal.stage] || 0, Math.ceil(remaining / 3600) * 3600);
            if (!upperBound)
                throw error('RANCH_PRICE_UNKNOWN', '当前阶段的罐头消耗无法确认');
            return sum + BigInt(upperBound);
        }, 0n);
        const bucketId = bucketType === 1 ? 7004 : 7003;
        const available = BigInt(balance(raw.bag, bucketId).total);
        if (animals.length && available <= 0n)
            throw error('RANCH_BUCKET_EMPTY', `${bucketType === 1 ? '有机罐头' : '普通罐头'}不足，请先添加罐头`);
        if (animals.length)
            plan.costItems = [itemDto({ id: bucketId, count: available < maxSeconds ? available : maxSeconds })];
        plan.bucketId = bucketId;
        plan.marker = animals.map(animal => [quantity(animal.ranch_inst_id), animal.animal_inst_id, animal.stage, animal.limited_can_used, quantity(animal.grow_ready_at_ms), quantity(animal.mature_ready_at_ms)]);
        plan.count = animals.length;
    }
    else if (action === 'release') {
        if (input.all === true)
            throw error('INVALID_ARGUMENT', '请逐只确认需要放生的动物');
        const animals = selectedAnimals(raw, input, animal => animal.can_donate);
        if ((await require('./friends').getInteractionTimes()).release <= 0)
            throw error('RANCH_INTERACTION_LIMIT', '今日放生次数已用完');
        const animal = animals[0];
        const name = `${animal.mutation?.mutation_type ? '巨大' : ''}${animalMap.get(Number(animal.animal_id))?.name || '动物'}`;
        plan.payload = { targets: animalRefs(animals) };
        plan.marker = { animalId: quantity(animal.animal_id), stage: animal.stage, mutation: animal.mutation?.mutation_type || 0 };
        plan.label = `放生${name}`;
        plan.message = `确定放生「${name}」吗？放生后动物将离开栏舍，已产出的产物会保留。`;
        plan.resultKeys = [`${quantity(animal.ranch_inst_id)}:1:${animal.animal_inst_id}`];
    }
    else if (action === 'produce' || action === 'harvest') {
        const animals = produceTargets ?? selectedAnimals(raw, input, animal => action === 'produce' ? animal.can_deliver : animal.can_harvest);
        const shelves = action === 'harvest' && input.all === true ? raw.cells.facilities.flatMap((f) => (f.ranch?.shelves || []).filter((s) => s.can_collect).map((s) => ({ ranch_inst_id: quantity(f.instance_id), slot_index: s.slot_index }))) : [];
        plan.payload = action === 'produce' ? { targets: input.all === true ? [] : animalRefs(animals) }
            : input.all === true ? { op: 1 } : { op: 4, animals: animalRefs(animals) };
        plan.marker = { animals: animalRefs(animals), shelves };
        plan.resultKeys = [...animals.map(animal => `${quantity(animal.ranch_inst_id)}:1:${animal.animal_inst_id}`), ...shelves.map(shelf => `${shelf.ranch_inst_id}:2:${shelf.slot_index}`)];
        plan.count = animals.length + shelves.length;
    }
    else if (action === 'clean') {
        const ids = raw.cells.facilities.filter((facility) => facility.ranch?.hazards.length).map((facility) => quantity(facility.instance_id));
        plan.payload = { ranch_inst_ids: ids };
        plan.marker = raw.cells.facilities.flatMap((f) => f.ranch?.hazards.map((hazard) => `${quantity(f.instance_id)}:3:${quantity(hazard.hazard_id)}`) || []);
        plan.resultKeys = plan.marker;
        plan.count = plan.marker.length;
    }
    else if (action === 'sell') {
        let requested;
        if (input.all === true) {
            requested = raw.bag.physical_items.filter((item) => [106, 107].includes(itemMap.get(Number(item.id))?.type))
                .map((item) => ({ item, count: quantity(item.count), prices: salePrices(item) }))
                .filter((entry) => entry.prices.length);
        }
        else {
            const uid = positiveId(input.uid, '物品批次');
            const count = positiveCount(input.count);
            const item = raw.bag.physical_items.find((row) => quantity(row.uid) === uid);
            const prices = item && salePrices(item);
            if (!prices?.length || BigInt(quantity(item.count)) < BigInt(count))
                throw error('RANCH_ITEM_UNAVAILABLE', '物品库存、锁定或出售条件已变化');
            requested = [{ item, count, prices }];
        }
        plan.payload.items = requested.map(({ item, count, prices }) => {
            plan.expectedRewards.push(...prices.map((price) => itemDto({ id: price.id, count: BigInt(quantity(price.count)) * BigInt(count) })));
            return { id: quantity(item.id), uid: quantity(item.uid), count };
        });
        plan.costItems = plan.payload.items.map(itemDto);
        plan.count = requested.length;
        if (input.all !== true)
            plan.label = `出售${plan.costItems[0].name} ×${plan.costItems[0].count}`;
    }
    else if (action === 'activateShed' || action === 'activateFacility') {
        const id = positiveId(input.facilityId, action === 'activateFacility' ? '动物培育所' : '牧场棚');
        const facility = action === 'activateFacility'
            ? facilityAwaitingActivation(raw, id)
            : shedAwaitingActivation(raw);
        const matched = facility && quantity(facility.instance_id) === id ? facility : null;
        plan.count = matched ? 1 : 0;
        plan.route = 'activateShed';
        plan.payload = { instance_id: id };
        plan.marker = matched ? { facilityId: matched.facility_id, moduleType: matched.module_type } : null;
        if (matched?.module_type === 10)
            plan.label = `解锁${facilityMap.get(Number(matched.facility_id))?.name || '动物培育所'}`;
    }
    else if (action === 'upgrade' || action === 'speedUpUpgrade' || action === 'completeUpgrade') {
        const id = positiveId(input.facilityId, '牧场设施');
        const facility = raw.cells.facilities.find((row) => quantity(row.instance_id) === id && [6, 7, 8].includes(row.module_type));
        if (!facility || facility.state !== 1)
            throw error('RANCH_FACILITY_NOT_FOUND', '牧场设施尚未建造或未就绪');
        plan.payload = { inst_id: id };
        plan.marker = { facilityId: facility.facility_id, level: facility.level };
        if (action === 'upgrade') {
            const current = facilityMap.get(facility.facility_id);
            const next = facilityMap.get(current?.next_facility_id);
            const requirement = next?.upgrade_conditions?.match(/^RANCH_LEVEL:(\d+)$/);
            if (!next || !requirement || snapshot(raw).level < Number(requirement[1]) || facility.upgrade_state !== 0)
                throw error('RANCH_UPGRADE_UNAVAILABLE', '尚未满足等级要求、已满级或正在升级');
            const details = (await rpc('facility', { instance_id: id })).info;
            if (details.facility_id !== facility.facility_id || details.level !== facility.level)
                throw error('RANCH_STATE_CHANGED', '建筑等级已变化');
            plan.costItems = details.upgrade_cost.map(itemDto);
            if (!plan.costItems.length)
                throw error('RANCH_PRICE_UNKNOWN', '升级费用尚未确认');
            plan.next = next;
            plan.label = `升级${current.name}至${next.level}级（${next.upgrade_secs}秒）`;
        }
        else if (action === 'speedUpUpgrade') {
            const endMs = upgradeEndMs(facility.upgrade_end_time);
            if (facility.upgrade_state !== 1 || remainingUpgradeSeconds(endMs) <= 0) {
                plan.count = 0;
                plan.message = '当前没有进行中的升级';
            }
            else {
                const current = facilityMap.get(facility.facility_id);
                const next = facilityMap.get(current?.next_facility_id);
                if (!next)
                    throw error('RANCH_CONFIG_UNKNOWN', '建筑目标等级配置尚未同步');
                const seconds = Math.min(positiveCount(input.seconds), next.upgrade_secs);
                plan.payload = { inst_id: id, count: seconds, item_id: 1006 };
                plan.marker.endMs = endMs;
                plan.next = next;
                plan.costItems = [itemDto({ id: 1006, count: seconds })];
                plan.label = `加速${current.name}升至${next.level}级`;
            }
        }
        else if (!facility.upgrade_state) {
            plan.count = 0;
        }
        else {
            const endMs = upgradeEndMs(facility.upgrade_end_time);
            if (facility.upgrade_state !== 2 && endMs > getServerTimeSec() * 1000)
                throw error('RANCH_UPGRADE_PENDING', '设施仍在升级中');
            plan.next = facilityMap.get(facilityMap.get(facility.facility_id)?.next_facility_id);
            if (!plan.next)
                throw error('RANCH_CONFIG_UNKNOWN', '建筑目标等级配置尚未同步');
        }
    }
    else if (action === 'claimTasks') {
        const tasks = taskList(await rpc('tasks', { global_scene_id: 2 }));
        const wanted = input.all === true ? tasks.filter((task) => task.canClaim) : [tasks.find((task) => task.id === positiveId(input.taskId, '任务'))];
        if (wanted.some((task) => !task?.canClaim))
            throw error('RANCH_TASK_UNAVAILABLE', '任务尚未完成或已领取');
        plan.tasks = wanted;
        plan.marker = wanted.map((task) => ({ id: task.id, multiple: input.double === false ? 1 : Math.max(1, task.shareMultiple), rewards: task.rewards }));
        plan.count = wanted.length;
        for (const task of plan.marker)
            plan.expectedRewards.push(...task.rewards.map((item) => itemDto({ id: item.id, count: BigInt(item.count) * BigInt(task.multiple) })));
    }
    else if (action === 'reportEntry') {
        if (input.entry !== 'friends')
            throw error('INVALID_ARGUMENT', '该任务入口尚未验证');
        const tasks = taskList(await rpc('tasks', { global_scene_id: 2 }));
        plan.reportTasks = tasks.filter((task) => isClientReportedTask(task))
            .map((task) => ({ id: task.id, progress: task.total }));
        plan.payload = plan.reportTasks.map((task) => ({ task_id: task.id, progress: task.progress }));
        plan.route = 'reportTask';
        plan.marker = plan.reportTasks.map((task) => task.id);
        plan.count = plan.reportTasks.length;
    }
    else if (action === 'research') {
        const prepared = await require('./lab').prepareResearch(raw, input.animalId);
        plan.route = 'research';
        plan.payload = prepared.payload;
        plan.label = prepared.label;
        plan.costItems = prepared.costItems;
        plan.expectedRewards = prepared.expectedRewards;
        plan.marker = prepared.marker;
    }
    else if (action === 'placeDecor') {
        const prepared = await require('./decor').preparePlaceDecor(raw, input.uid);
        plan.route = 'placeDecor';
        plan.payload = prepared.payload;
        plan.label = prepared.label;
        plan.marker = prepared.marker;
    }
    else if (action === 'recallDecor') {
        const prepared = await require('./decor').prepareRecallDecor(raw, input.slot);
        plan.route = 'recallDecor';
        plan.payload = prepared.payload;
        plan.label = prepared.label;
        plan.message = prepared.message;
        plan.costItems = prepared.costItems;
        plan.expectedRewards = prepared.expectedRewards;
        plan.marker = prepared.marker;
    }
    else if (action === 'claimDecorReward') {
        const prepared = await require('./decor').prepareClaimDecorReward(raw, input.slot);
        plan.route = 'claimDecorReward';
        plan.payload = prepared.payload;
        plan.label = prepared.label;
        plan.costItems = prepared.costItems;
        plan.expectedRewards = prepared.expectedRewards;
        plan.marker = prepared.marker;
    }
    else if (action === 'claimIllustrated') {
        plan.bookClaim = await require('./book').prepareBookClaim(input.kind);
        plan.label = plan.bookClaim.kind === 'normal' ? '领取牧场普通图鉴奖励' : plan.bookClaim.kind === 'giant' ? '领取牧场巨大图鉴奖励' : '领取牧场闪耀图鉴奖励';
        plan.marker = { kind: plan.bookClaim.kind, ids: plan.bookClaim.ids, rewards: plan.bookClaim.rewards };
        plan.expectedRewards = plan.bookClaim.rewards;
        plan.count = plan.bookClaim.count;
    }
    else if (action === 'claimDailyShare') {
        const state = await require('./daily-share').prepare();
        plan.count = state.claimed ? 0 : 1;
        plan.marker = { dateKey: state.dateKey };
        plan.expectedRewards = state.claimed ? [] : state.rewards;
    }
    else if (action === 'exchange') {
        const current = await market(raw);
        if (input.marketRotation && (current.periodDay !== input.marketRotation.periodDay
            || current.roundIndex !== input.marketRotation.roundIndex || getServerTimeSec() >= input.marketRotation.endsAt)) {
            throw error('RANCH_OFFER_CHANGED', '集市场次已变化或已结束');
        }
        const id = positiveId(input.goodsId, '兑换商品');
        const count = positiveCount(input.count);
        const good = current.goods.find((entry) => entry.id === id);
        if (!good?.available || (good.remaining !== null && count > good.remaining))
            throw error('RANCH_EXCHANGE_UNAVAILABLE', '集市已离场、商品受限或限购已用完');
        plan.payload = { goods_id: id, count, period_day: current.periodDay, round_index: current.roundIndex };
        plan.costItems = [itemDto({ id: good.price.id, count: BigInt(good.price.count) * BigInt(count) })];
        plan.expectedRewards = [itemDto({ id: good.reward.id, count: BigInt(good.reward.count) * BigInt(count) })];
    }
    plan.costItems = sumItems(plan.costItems).filter((item) => BigInt(item.count) > 0n);
    plan.expectedRewards = sumItems(plan.expectedRewards);
    plan.costs = plan.costItems.map((item) => ({ resourceKey: `item:${item.id}`, amount: item.count }));
    plan.balances = [];
    for (const item of plan.costItems)
        plan.balances.push(await resourceBalance(raw, item.id));
    for (let index = 0; index < plan.costs.length; index++) {
        const available = BigInt(plan.balances[index].total) - BigInt(plan.balances[index].locked);
        if (available < BigInt(plan.costs[index].amount))
            throw error('INSUFFICIENT_BALANCE', `${plan.costItems[index].name}不足`);
    }
    plan.signature = JSON.stringify({ action, payload: plan.payload, costs: plan.costs, rewards: plan.expectedRewards, marker: plan.marker });
    return plan;
}
function inActionScene(action, input, run) {
    if (action === 'addGrass' && input.hostGid !== undefined) {
        return require('./friends').withFriendVisit(input.hostGid, (entry, host) => run(entry.homestead_cells, { gid: host, name: entry.basic.name }));
    }
    return inScene(run);
}
async function prepareAction(action, input = {}, feedStage) {
    if (action === 'steal')
        return require('./friends').prepareSteal(input);
    if (FRIEND_INTERACTIONS.has(action))
        return require('./friends').prepareInteraction(action, input);
    return inActionScene(action, input, async (cells, recipient) => {
        const raw = action === 'claimIllustrated' ? null : { ...await loadRaw(cells), recipient };
        const plan = await planAction(action, input, raw, undefined, feedStage);
        return { action, label: plan.label, costs: plan.costs, costItems: plan.costItems, rewards: plan.expectedRewards, count: plan.count,
            expected: { signature: plan.signature }, skipped: plan.count === 0, message: plan.message };
    });
}
function unknown(action, reason) {
    throw error('RANCH_RESULT_UNKNOWN', `${LABELS[action]}结果未能确认：${reason}，请刷新核对，勿重复提交`);
}
function cellsFromReceipt(cells, reply) {
    const ranches = new Map(reply.ranches.map((ranch) => [quantity(ranch.ranch_inst_id), ranch]));
    if (!ranches.size || reply.op_results.some((row) => !ranches.has(quantity(row.facility_inst_id))))
        return undefined;
    let matched = 0;
    const facilities = cells.facilities.map((facility) => {
        const ranch = ranches.get(quantity(facility.instance_id));
        if (!ranch)
            return facility;
        matched++;
        return { ...facility, ranch };
    });
    return matched === ranches.size ? { ...cells, facilities } : undefined;
}
function animalsInResults(ranches, rows) {
    const ids = new Set(rows.filter(row => row.kind === 1).map(row => `${quantity(row.facility_inst_id)}:${quantity(row.target_id)}`));
    return ranches.flatMap(ranch => ranch.animals.filter((animal) => ids.has(`${quantity(ranch.ranch_inst_id)}:${animal.animal_inst_id}`)));
}
async function operate(action, input = {}, feedStage) {
    if (FRIEND_INTERACTIONS.has(action))
        return require('./friends').interact(action, input);
    if (action === 'acknowledge')
        return inScene(async () => {
            reservations.forCurrentAccount().acknowledge(String(input.id));
            require('./automation').resetSchedule();
            return { status: 'confirmed', refreshRequired: true, costs: [], rewards: [] };
        });
    if (action === 'steal')
        return require('./friends').steal(input);
    async function run(action, input, before, produceTargets) {
        const direct = input.direct === true && input.expected === undefined && DIRECT_ACTIONS.has(action);
        const plan = await planAction(action, input, before, produceTargets, feedStage);
        if (plan.count === 0)
            return { status: 'skipped', snapshot: snapshot(before), costs: [], rewards: [], notice: plan.message };
        if (!direct && input.expected?.signature !== plan.signature)
            throw error('RANCH_OFFER_CHANGED', '牧场状态、商品或费用已变化，请重新确认');
        let after = null;
        let fedResults = [];
        const target = before.recipient ? `ranch:addGrass:${before.recipient.gid}:${plan.payload.instance_id}`
            : `ranch:${action}:${input.goodsId || input.facilityId || input.uid || input.taskId || input.ranchId || 'all'}`;
        const result = await reservations.forCurrentAccount().spend({ target, label: plan.label, costs: plan.costs, balances: plan.balances }, async () => {
            let reply;
            let rewards = [];
            let actualCosts = plan.costItems;
            let completed = plan.count;
            if (action === 'claimDailyShare') {
                const claimed = await require('./daily-share').claim();
                rewards = claimed.rewards;
                reply = { alreadyClaimed: claimed.skipped };
            }
            else if (action === 'claimIllustrated') {
                const claimed = await require('./book').claimBook(plan.bookClaim);
                rewards = claimed.rewards;
                completed = claimed.completed;
                reply = {};
            }
            else if (action === 'research') {
                reply = await rpc(plan.route, plan.payload, true);
                rewards = Array.isArray(reply.items) ? reply.items : [];
                const afterInfo = require('./lab').parseLabInfo(reply.info);
                if (!rewards.length || rewards.some((item) => BigInt(quantity(item.id)) <= 0n || BigInt(quantity(item.count)) <= 0n)
                    || signature(rewards) !== signature(plan.expectedRewards)
                    || afterInfo.remaining !== Number(plan.marker.remaining) - 1) {
                    unknown(action, '培育奖励或剩余次数不匹配');
                }
                completed = 1;
            }
            else if (action === 'placeDecor') {
                reply = await rpc(plan.route, plan.payload, true);
                require('./decor').verifyPlaceDecorReply(reply, plan.marker);
                completed = 1;
            }
            else if (action === 'recallDecor') {
                reply = await rpc(plan.route, plan.payload, true);
                require('./decor').verifyRecallDecorReply(reply, plan.marker);
                completed = 1;
            }
            else if (action === 'claimDecorReward') {
                reply = await rpc(plan.route, plan.payload, true);
                const claimed = require('./decor').verifyClaimDecorRewardReply(reply, plan.marker);
                rewards = claimed.rewards;
                completed = 1;
            }
            else if (action === 'reportEntry') {
                for (const entry of plan.reportTasks) {
                    reply = await rpc('reportTask', { task_id: entry.id, progress: entry.progress }, true);
                    if (!taskList(reply).find((task) => task.id === entry.id)?.canClaim)
                        unknown(action, '引导任务未完成');
                }
            }
            else if (action === 'claimTasks') {
                const allOrdinary = plan.marker.every((task) => task.multiple === 1);
                if (plan.tasks.length > 1 && allOrdinary) {
                    reply = await rpc('claimTasks', { ids: plan.tasks.map((task) => task.id) }, true);
                    if (taskList(reply).some((task) => plan.tasks.some((chosen) => chosen.id === task.id) && !task.claimed))
                        unknown(action, '任务仍显示未领取');
                    rewards.push(...reply.items);
                }
                else {
                    for (const task of plan.marker) {
                        if (task.multiple > 1) {
                            const shared = await rpc('reportShare', { share_id: 103, params: [task.id], doc_id: 2104 }, true);
                            require('../../utils/network').applyShareInfos(shared.share_infos);
                        }
                        reply = await rpc('claimTask', { id: task.id, do_shared: task.multiple > 1 }, true);
                        const remaining = taskList(reply).find((row) => row.id === task.id);
                        if (remaining && !remaining.claimed)
                            unknown(action, '任务仍显示未领取');
                        rewards.push(...reply.items);
                    }
                }
                if (signature(rewards) !== signature(plan.expectedRewards))
                    unknown(action, '任务奖励不匹配');
            }
            else {
                let payload = plan.payload;
                if (action === 'speedUpUpgrade') {
                    const count = Math.min(payload.count, remainingUpgradeSeconds(plan.marker.endMs));
                    if (count <= 0)
                        return { status: 'skipped', snapshot: null, refreshRequired: true, costs: [], rewards: [], notice: '已到升级时间，请刷新完成升级' };
                    payload = { ...payload, count };
                }
                reply = await rpc(plan.route, payload, true);
                if (before.recipient) {
                    const filled = reply.detail?.feed_count;
                    if (filled === undefined || filled < plan.count || filled > plan.marker.capacity)
                        unknown(action, '好友牧草机回包不匹配');
                }
                else if (action === 'setItemLock') {
                    const confirmed = reply.item_uids.map(quantity).sort();
                    if (JSON.stringify(confirmed) !== JSON.stringify(plan.payload.item_uids))
                        unknown(action, '锁定回包与物品不符');
                }
                else if (action === 'buyCan' || action === 'buyMall') {
                    if (!reply.success || quantity(reply.goods_id) !== plan.payload.goods_id || signature(reply.reward_items) !== signature(plan.expectedRewards))
                        unknown(action, '商品或奖励不匹配');
                    rewards = reply.reward_items;
                }
                else if (action === 'buy') {
                    if (quantity(reply.goods?.id) !== plan.payload.goods_id || signature(reply.cost_items) !== signature(plan.costItems))
                        unknown(action, '商品或扣费不匹配');
                    // 自动放养返回放养经验，幼崽是否到账通过后续栏位状态确认。
                    if (!plan.autoPlaceAnimalId && signature(reply.get_items) !== signature(plan.expectedRewards))
                        unknown(action, '入包物品不匹配');
                    rewards = reply.get_items;
                }
                else if (action === 'sell') {
                    const sold = (items) => items.map(item => `${quantity(item.id)}:${quantity(item.uid)}:${quantity(item.count)}`).sort().join('|');
                    if (sold(reply.sell_items) !== sold(plan.payload.items) || signature(reply.get_items) !== signature(plan.expectedRewards))
                        unknown(action, '出售物品或收益不匹配');
                    rewards = reply.get_items;
                }
                else if (action === 'exchange') {
                    if (quantity(reply.card?.goods_id) !== plan.payload.goods_id || signature(reply.awards) !== signature(plan.expectedRewards))
                        unknown(action, '兑换商品或奖励不匹配');
                    rewards = reply.awards;
                }
                else if (action === 'useItem') {
                    const usedItems = Array.isArray(reply.used_items) ? reply.used_items : [];
                    if (usedItems.length && !usedItems.some((row) => quantity(row.id) === String(plan.marker.itemId) && BigInt(quantity(row.count)) === BigInt(plan.marker.count))) {
                        unknown(action, '道具消耗与本次使用不匹配');
                    }
                    rewards = Array.isArray(reply.items) ? reply.items : [];
                    if (!rewards.length || rewards.some((row) => BigInt(quantity(row.id)) <= 0n || BigInt(quantity(row.count)) <= 0n)) {
                        unknown(action, '道具使用奖励未能确认');
                    }
                    completed = 1;
                }
                else if (action === 'feed') {
                    // 先复用下方的背包回读，再核对罐头回执，避免因回包余量缺失而误锁。
                    fedResults = reply.op_results;
                }
                else if (action === 'activateShed' || action === 'activateFacility') {
                    const facility = reply.facility;
                    if (quantity(facility?.instance_id) !== plan.payload.instance_id
                        || facility.facility_id !== plan.marker?.facilityId
                        || facility.module_type !== plan.marker?.moduleType
                        || facility.state !== 1
                        || (plan.marker?.moduleType === 7 && !facility.ranch))
                        unknown(action, '设施的激活状态不匹配');
                }
                else if (action === 'upgrade') {
                    if (quantity(reply.upgrade?.inst_id) !== plan.payload.inst_id || reply.upgrade.target_level !== plan.next.level || reply.upgrade.target_facility_id !== plan.next.facility_id)
                        unknown(action, '建筑升级目标不匹配');
                }
                else if (action === 'speedUpUpgrade') {
                    const upgrade = reply.upgrade;
                    const consumed = sumItems(reply.consumed);
                    const seconds = BigInt(quantity(consumed[0]?.count));
                    if (quantity(upgrade?.inst_id) !== payload.inst_id || upgrade.target_facility_id !== plan.next.facility_id
                        || upgrade.target_level !== plan.next.level || consumed.length !== 1 || consumed[0].id !== 1006
                        || seconds <= 0n || seconds > BigInt(payload.count)
                        || plan.marker.endMs - upgradeEndMs(upgrade.end_time) !== Number(seconds) * 1000) {
                        unknown(action, '设施计时或沙漏消耗不匹配');
                    }
                    actualCosts = consumed;
                }
                else if (action === 'completeUpgrade') {
                    if (quantity(reply.facility?.instance_id) !== plan.payload.inst_id || reply.facility.level !== plan.next.level || reply.facility.facility_id !== plan.next.facility_id)
                        unknown(action, '建筑等级不匹配');
                }
                else if (action === 'release') {
                    const target = plan.payload.targets[0];
                    const result = reply.op_results[0];
                    const ranch = reply.ranches.find((row) => quantity(row.ranch_inst_id) === target.ranch_inst_id);
                    if (reply.op_results.length !== 1 || !result || result.kind !== 1 || quantity(result.facility_inst_id) !== target.ranch_inst_id
                        || quantity(result.target_id) !== String(target.animal_inst_id) || result.costs.length
                        || !ranch || ranch.animals.some((animal) => animal.animal_inst_id === target.animal_inst_id)
                        || result.rewards.some((item) => BigInt(quantity(item.count)) <= 0n))
                        unknown(action, '放生目标或栏位变化不匹配');
                    rewards = result.rewards;
                }
                else if (reply.op_results) {
                    rewards = reply.op_results.flatMap((result) => result.rewards);
                    if (action === 'place' && reply.op_results.length !== plan.count)
                        unknown(action, '放养数量不匹配');
                    if (plan.resultKeys) {
                        const keys = reply.op_results.map((row) => `${quantity(row.facility_inst_id)}:${row.kind}:${quantity(row.target_id)}`);
                        if (new Set(keys).size !== keys.length)
                            unknown(action, '回包包含重复目标');
                        for (const [index, key] of keys.entries()) {
                            if (plan.resultKeys.includes(key))
                                continue;
                            const row = reply.op_results[index];
                            const facilityId = quantity(row.facility_inst_id);
                            const targetId = quantity(row.target_id);
                            // 一键操作以服务端执行时的状态为准，可能包含读取后刚成熟的动物、产物或新污物。
                            if (action === 'clean' && row.kind === 3 && BigInt(targetId) > 0n && plan.payload.ranch_inst_ids.includes(facilityId))
                                continue;
                            if (input.all === true && (action === 'harvest' || action === 'produce')) {
                                const ranch = before.cells.facilities.find((f) => quantity(f.instance_id) === facilityId)?.ranch;
                                if (row.kind === 1 && ranch?.animals.some((animal) => quantity(animal.animal_inst_id) === targetId))
                                    continue;
                                if (action === 'harvest' && row.kind === 2 && ranch && BigInt(targetId) > 0n && BigInt(targetId) <= BigInt(ranch.capacity))
                                    continue;
                            }
                            unknown(action, '回包目标超出本次操作范围');
                        }
                    }
                }
            }
            let receiptCells = direct ? cellsFromReceipt(before.cells, reply) : undefined;
            if (direct && action === 'produce') {
                const produced = animalsInResults(reply.ranches, reply.op_results);
                const deadline = Math.max(0, ...produced.map(animal => Number(animal.delivering_until_ms)));
                if (deadline > 0) {
                    // 货架上架晚于生产回包，在原场景等待交付后读一次格子。
                    await wait(Math.min(2500, Math.max(0, deadline - getServerTimeSec() * 1000)));
                    receiptCells = undefined;
                }
            }
            try {
                // 好友赠送回包只含牧草机状态，读取当前账号背包确认实际扣量。
                after = before.recipient ? { ...before, bag: await loadBag() } : await loadRaw(receiptCells);
            }
            catch { /* Confirmed receipts remain useful if the view refresh fails. */ }
            if (plan.autoPlaceAnimalId) {
                if (!after)
                    unknown(action, '自动放养后的栏位状态未能读取');
                const previous = new Set(before.cells.facilities.flatMap((f) => (f.ranch?.animals || []).map((animal) => `${quantity(f.instance_id)}:${animal.animal_inst_id}`)));
                const placed = after.cells.facilities.flatMap((f) => (f.ranch?.animals || []).filter((animal) => !previous.has(`${quantity(f.instance_id)}:${animal.animal_inst_id}`)));
                if (placed.length !== plan.payload.num || placed.some((animal) => Number(animal.animal_id) !== plan.autoPlaceAnimalId))
                    unknown(action, '自动放养的动物或数量不匹配');
            }
            if (action === 'speedUpUpgrade' && (!after || BigInt(balance(before.bag, 1006).total) - BigInt(balance(after.bag, 1006).total) !== BigInt(actualCosts[0].count))) {
                unknown(action, '沙漏库存扣减未能确认');
            }
            if (action === 'setItemLock') {
                if (!after)
                    unknown(action, '未能读取背包的锁定状态');
                const byUid = new Map(after.bag.physical_items.map((item) => [quantity(item.uid), item]));
                for (const target of plan.marker.items) {
                    const item = byUid.get(target.uid);
                    if (!item || quantity(item.id) !== target.id || item.is_locked !== plan.marker.locked) {
                        unknown(action, '未能确认所选物品的锁定状态');
                    }
                }
            }
            if (['place', 'addGrass', 'useCan', 'useItem', 'exchange', 'buyCan', 'buyMall', 'research'].includes(action)) {
                if (!after)
                    unknown(action, '操作后的库存未能读取');
                for (const cost of plan.costItems) {
                    const actual = BigInt((await resourceBalance(before, cost.id)).total) - BigInt((await resourceBalance(after, cost.id)).total);
                    if (actual !== BigInt(cost.count))
                        unknown(action, '库存扣减与费用不匹配');
                }
                if (action === 'useCan' && BigInt(balance(after.bag, plan.bucketId).total) - BigInt(balance(before.bag, plan.bucketId).total) !== plan.expectedSeconds)
                    unknown(action, '罐头桶增加时长不匹配');
                if (action === 'buyMall') {
                    const hourglass = plan.expectedRewards.find((item) => item.id === 1006);
                    if (hourglass && BigInt(balance(after.bag, 1006).total) - BigInt(balance(before.bag, 1006).total) !== BigInt(hourglass.count)) {
                        unknown(action, '沙漏增加时长不匹配');
                    }
                }
            }
            let bucketRemainingSeconds;
            if (action === 'feed') {
                const receipt = (0, feed_receipt_1.verifyFeedReceipt)(plan, reply, before.bag, after?.bag, balance);
                if (receipt.ok === false)
                    unknown(action, receipt.reason);
                bucketRemainingSeconds = receipt.remaining;
                actualCosts = receipt.used ? [itemDto({ id: plan.bucketId, count: receipt.used })] : [];
                if (!receipt.used)
                    return { status: 'skipped', completed: 0, costs: [], rewards: [],
                        snapshot: snapshot(after), bucketRemainingSeconds, notice: '没有喂养目标生效，罐头桶余量未变' };
            }
            completed = reply.op_results?.length ?? completed;
            const skipped = reply.alreadyClaimed || direct && plan.resultKeys && !completed;
            if (!skipped && completed > 0 && (action === 'harvest' || action === 'produce')) {
                recordOperation(action, completed, 'ranch');
            }
            const notice = before.recipient ? `已向${before.recipient.name}赠送 ${completed} 份牧草`
                : action === 'placeDecor' || action === 'recallDecor' || action === 'research' ? `${plan.label}完成`
                    : action === 'useItem' || action === 'release' || action === 'claimDecorReward' || action === 'sell' && input.all !== true ? `${plan.label}完成${rewards.length ? `，获得 ${sumItems(rewards).map((item) => `${item.name} ×${item.count}`).join('、')}` : ''}`
                        : plan.resultKeys && completed < plan.count ? `已完成 ${completed} / ${plan.count} 项，其余状态已变化，请刷新核对` : undefined;
            return { status: skipped ? 'skipped' : 'confirmed', snapshot: after && !before.recipient ? snapshot(after) : null,
                refreshRequired: !after || !!before.recipient, costs: actualCosts, notice,
                rewards: sumItems(rewards), completed,
                bucketRemainingSeconds,
                harvestedAnimals: action === 'harvest' ? reply.op_results.filter((entry) => entry.kind === 1).length : 0,
                harvestedGiant: action === 'harvest' && animalsInResults(before.cells.facilities.flatMap((f) => f.ranch ? [f.ranch] : []), reply.op_results)
                    .some(animal => animal.mutation?.mutation_type > 0) };
        });
        if (result.harvestedGiant)
            require('../../utils/network').networkEvents.emit('ranchBookReward', 'giant', true);
        if (!direct || action !== 'feed' || input.produceAfterFeed !== true || result.status !== 'confirmed')
            return result;
        if (!after)
            throw error('RANCH_STATE_CHANGED', '喂养已完成，未能读取栏舍状态，未发起生产');
        const fedTargets = new Set(plan.payload.targets.map((target) => `${target.ranch_inst_id}:${target.animal_inst_id}`));
        const ready = animalsInResults(after.cells.facilities.flatMap((facility) => facility.ranch ? [facility.ranch] : []), fedResults)
            .filter((animal) => animal.can_deliver && fedTargets.has(`${quantity(animal.ranch_inst_id)}:${animal.animal_inst_id}`));
        if (!ready.length)
            return result;
        // 喂养已独立确认。沿用当前场景，只为本次喂养后进入可生产状态的动物发起生产。
        try {
            const production = await run('produce', { direct: true }, after, ready);
            return { ...result, snapshot: production.snapshot || result.snapshot, refreshRequired: production.refreshRequired,
                autoProduced: production.completed, autoProductionNotice: production.notice };
        }
        catch (cause) {
            const status = cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN' ? '生产结果未知' : '生产未完成';
            const reason = cause.name === 'GatewayError' ? cause.errorMessage || '游戏服务拒绝生产' : cause.message;
            const message = `喂养已完成，${status}：${reason}。请刷新核对，勿重复喂养`;
            throw Object.assign(error(cause.code || 'RANCH_PRODUCTION_FAILED', message), { errorMessage: message, cause });
        }
    }
    return inActionScene(action, input, (cells, recipient) => reservations.forCurrentAccount().withLock(async () => run(action, input, { ...await loadRaw(cells), recipient })));
}
module.exports = { prepareAction, operate, ACTIONS, planAction };
//# sourceMappingURL=actions.js.map