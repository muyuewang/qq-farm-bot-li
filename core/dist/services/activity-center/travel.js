"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const travel_2026122501_json_1 = __importDefault(require("../../activity-data/travel-2026122501.json"));
/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501 / 组 2026122500，type 23）。
 *
 * 协议来自 2026-12-11 的 WebSocket 抓包，字段号见 docs/travel-protocols.md 与
 * core/src/proto/travelpb.proto。这里只做三件事：读状态、DTO 化、发动作。
 *
 * 已实测的动作：
 *   PlaceItem   出发（28B 请求，回包全量状态）
 *   SendInvite  邀请好友（uid 用 varint 字节塞进 bytes 字段）
 *   ClaimInitialItem 领初始道具（幂等）
 *
 * 同游的「接受 / 拒绝」抓包里没有出现过（当时没人邀请），方法名与参数
 * 未证实，集中放在 INVITE_ACTIONS 里，等一次真机抓包再改这一处即可。
 */
const ACTIVITY_ID = '2026122501';
const ACTIVITY_GROUP_ID = '2026122500';
const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
/** 活动窗口：抓包实测 begin=1796954400 / end=1799510399，与界面文案 2026-12-11 ~ 2027-01-09 一致。 */
const ACTIVITY_BEGIN = 1796954400;
const ACTIVITY_END = 1799510399;
/** 狗与食物的默认选择：配置表里 speed 最高的狗、level 1 的第一种食物。 */
const DEFAULT_DOG_ID = '90031';
const DEFAULT_FOOD_ID = '8010011';
const DEFAULT_TOY_ID = '70110003';
/**
 * 同游的接受 / 拒绝方法名未经抓包证实。服务端若不存在该方法会返回非 0
 * error_code，错误信息里会带上方法名，方便一次定位后回来改这里。
 */
const INVITE_ACTIONS = {
    accept: 'AcceptInvite',
    refuse: 'RefuseInvite',
};
/** 好友状态位（ListSentInvites 的 entry.field 5），2026-12-11 15:04 大小号对战实测。 */
const FRIEND_STATE = {
    INVITABLE: 1, // 可邀请
    TRAVELING: 3, // 好友自己在旅行中，按钮置灰并显示已旅行时长
    COMPANION: 6, // 已经结伴同行，不能重复邀请
};
/** 出发后 60 分钟内可邀请同游：配置 TravelBase.invite_minutes=60，界面从 59:48 开始倒数。 */
const INVITE_WINDOW_SEC = 3600;
const cardById = new Map((travel_2026122501_json_1.default.cards || []).map((card) => [String(card.id), card]));
const cityById = new Map((travel_2026122501_json_1.default.cities || []).map((city) => [String(city.city_id), city]));
const foodById = new Map((travel_2026122501_json_1.default.foods || []).map((food) => [String(food.food_id), food]));
const toyById = new Map((travel_2026122501_json_1.default.toys || []).map((toy) => [String(toy.toy_id), toy]));
const dogById = new Map((travel_2026122501_json_1.default.dogs || []).map((dog) => [String(dog.dog_id), dog]));
/** 卡片归属城市：同一张卡可能被多个城市共用，这里只取第一个，用于展示。 */
const cardCityName = new Map();
for (const city of travel_2026122501_json_1.default.cities || []) {
    for (const cardId of city.card_list || []) {
        const key = String(cardId);
        if (!cardCityName.has(key))
            cardCityName.set(key, String(city.name || ''));
    }
}
const allCardIds = [];
for (const city of travel_2026122501_json_1.default.cities || []) {
    for (const cardId of city.card_list || [])
        allCardIds.push(String(cardId));
}
const uniqueCardIds = [...new Set(allCardIds)];
function createTravelService(deps) {
    const { types, sendMsgAsync, getBag, getBagItems, getServerTimeSec, int64String: str, int64Number: num, itemDto, businessError, serializeMutation, } = deps;
    const fail = (message, code = 'TRAVEL_UNAVAILABLE') => {
        throw businessError(code, message);
    };
    /** uid 在协议里是「bytes 里塞 varint」，不是 int64 字段，见 SendInviteRequest 注释。 */
    function encodeUidVarint(value) {
        let rest = BigInt(String(value));
        if (rest <= 0n)
            fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const bytes = [];
        while (rest >= 128n) {
            bytes.push(Number(rest & 0x7fn) | 0x80);
            rest >>= 7n;
        }
        bytes.push(Number(rest));
        return Buffer.from(bytes);
    }
    async function rpc(method, typeName, replyName, input = {}) {
        const type = types[typeName];
        if (!type)
            fail(`协议类型缺失: ${typeName}`, 'TRAVEL_PROTO_MISSING');
        const request = type.encode(type.fromObject(input)).finish();
        const { body, meta } = await sendMsgAsync(TRAVEL_SERVICE, method, Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`${method} 被服务端拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const replyType = types[replyName];
        if (!replyType)
            fail(`协议类型缺失: ${replyName}`, 'TRAVEL_PROTO_MISSING');
        return replyType.decode(body);
    }
    function plainReply(reply) {
        return reply && reply.data ? reply.data : reply;
    }
    /** 背包里的卡片集合：明信片没有单独的已收录接口，用背包数量判定。 */
    async function ownedCardIds() {
        try {
            const bag = await getBag();
            const items = getBagItems(bag) || [];
            return new Set(items
                .filter((item) => cardById.has(str(item?.id)))
                .map((item) => str(item.id)));
        }
        catch {
            return new Set();
        }
    }
    function cardDto(cardId, owned) {
        const id = String(cardId);
        const card = cardById.get(id);
        return {
            id,
            name: String(card?.name || id),
            rarity: Number(card?.rarity) || 0,
            rarityColor: String(card?.rarity_color || ''),
            city: cardCityName.get(id) || '',
            owned: owned.has(id),
            image: '',
        };
    }
    function tripDto(data) {
        const trip = data?.trip || {};
        const current = trip.current || {};
        const placement = data?.placement || {};
        const dogId = str(current.dog_id) || str(trip.previous?.dog_id) || DEFAULT_DOG_ID;
        const status = num(data?.status) || 0;
        // PlaceItem 回包只给 field 3/4（出发时刻），权威的 5/6（begin/end）要等下一条 GetTravelInfo。
        // 注意 int64String(缺失) 是字符串 '0'，不能用 || 做回退。
        const timeOf = (primary, fallback) => {
            const main = Number(str(primary) || 0);
            return main > 0 ? main : Number(str(fallback) || 0);
        };
        const beginTime = timeOf(trip.begin_time, trip.field_3);
        const endTime = timeOf(trip.end_time, trip.field_4);
        const now = getServerTimeSec();
        const remainingSec = endTime > 0 ? Math.max(0, endTime - now) : 0;
        return {
            status,
            dogId,
            dogName: dogName(dogId),
            beginTime,
            endTime,
            remainingSec,
            travelMinutes: beginTime > 0 && endTime > beginTime ? Math.round((endTime - beginTime) / 60) : 0,
            inviteCode: String(data?.invite_code || ''),
            food: placement.food ? itemDto(placement.food) : null,
            toy: placement.toy ? itemDto(placement.toy) : null,
            remaining: (data?.remaining || []).map(itemDto),
        };
    }
    function dogName(dogId) {
        const dog = dogById.get(String(dogId));
        return dog ? `宠物犬 ${dogId}（速度 ${dog.speed}）` : `宠物犬 ${dogId}`;
    }
    function foodDto(food, data) {
        const id = str(food.food_id);
        const entry = (data?.foods || []).find((row) => str(row.food_id) === id);
        const remaining = (data?.remaining || []).find((row) => str(row.id) === id);
        return {
            ...itemDto({ id: food.food_id, count: remaining ? remaining.count : 0 }),
            level: Number(food.level) || 1,
            placeMax: Number(food.place_max) || 1,
            travelMinutes: Number(food.food_traveltime_min) || 0,
            tag: String(food.food_tag || ''),
            effects: String(food.effects || ''),
            unlocked: entry ? num(entry.unlocked) === 1 : false,
            owned: remaining ? num(remaining.count) : 0,
        };
    }
    /** 图鉴：把城市顺带当成「已发现」标记的来源，协议里没有显式的城市发现位。 */
    function collectionDto(data, owned) {
        const cards = uniqueCardIds.map(id => cardDto(id, owned));
        const ownedCount = cards.filter(card => card.owned).length;
        const rewards = (travel_2026122501_json_1.default.collection_rewards || []).map((row) => ({
            target: Number(row.target),
            item: itemDto({ id: row.item_id, count: row.count }),
            state: ownedCount >= Number(row.target) ? 'claimable' : 'locked',
        }));
        return { total: cards.length, owned: ownedCount, cards, rewards };
    }
    function cityDto(city, owned) {
        const cards = (city.card_list || []).map((id) => cardDto(String(id), owned));
        return {
            id: str(city.city_id),
            name: String(city.name || ''),
            desc: String(city.desc || ''),
            hidden: !!city.is_lock_hide,
            discovered: cards.some(card => card.owned),
            cards,
            position: city.city_pos || { x: 0, y: 0 },
        };
    }
    function inviteDto(row) {
        const friend = row?.friend || {};
        const uid = str(friend.uid);
        const state = num(row?.state) || 0;
        const beginTime = Number(str(row?.begin_time) || 0);
        const endTime = Number(str(row?.end_time) || 0);
        const now = getServerTimeSec();
        return {
            uid,
            nickname: String(friend.nickname || ''),
            avatar: String(friend.avatar || ''),
            level: num(friend.level) || 0,
            state,
            beginTime,
            endTime,
            // 界面「旅行中 2时44分」显示的是已经过去的时长，不是剩余时间：
            // 实测两条好友分别为 now-begin 的 164/155 分钟，与截图 2时44分 / 2时35分完全一致。
            elapsedSec: state === FRIEND_STATE.TRAVELING && beginTime > 0 ? Math.max(0, now - beginTime) : 0,
            remainingSec: state === FRIEND_STATE.TRAVELING && endTime > 0 ? Math.max(0, endTime - now) : 0,
            invitedAt: Number(str(friend.invited_at) || 0),
            gifts: (friend.gifts || []).map(itemDto),
        };
    }
    /** 收到的邀请是扁平结构：没有 friend 子消息，也没有等级字段。 */
    function receivedDto(row) {
        const now = getServerTimeSec();
        return {
            uid: str(row?.uid),
            nickname: String(row?.nickname || ''),
            avatar: String(row?.avatar || ''),
            level: 0,
            state: num(row?.state) || 0,
            durationSec: num(row?.duration_sec) || 0,
            durationMin: num(row?.duration_min) || 0,
            inviteCode: String(row?.invite_code || ''),
            beginTime: 0,
            endTime: 0,
            elapsedSec: 0,
            remainingSec: 0,
            invitedAt: now,
            gifts: [],
        };
    }
    async function readInfo() {
        const reply = await rpc('GetTravelInfo', 'TravelGetTravelInfoReply', 'TravelGetTravelInfoReply');
        const data = plainReply(reply);
        if (!data)
            fail('服务端未返回旅行状态');
        return data;
    }
    async function readInvites() {
        const [sent, received] = await Promise.allSettled([
            rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply'),
            rpc('ListReceivedInvites', 'TravelListReceivedInvitesReply', 'TravelListReceivedInvitesReply'),
        ]);
        // 注意两份回包结构不同：sent 是 {friend, state, begin, end}，received 是扁平字段。
        const sentList = sent.status === 'fulfilled' ? (sent.value?.invites || []).map(inviteDto) : [];
        const receivedList = received.status === 'fulfilled' ? (received.value?.invites || []).map(receivedDto) : [];
        // 可邀请的排前面，已同行次之，好友旅行中的垫底（与客户端列表顺序一致）
        const rank = { [FRIEND_STATE.INVITABLE]: 0, [FRIEND_STATE.COMPANION]: 1, [FRIEND_STATE.TRAVELING]: 2 };
        sentList.sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
        return { sent: sentList, received: receivedList };
    }
    async function getTravelActivity() {
        const [data, owned] = await Promise.all([readInfo(), ownedCardIds()]);
        const invites = await readInvites();
        const now = getServerTimeSec();
        const trip = tripDto(data);
        // TravelData.field 11 = { field_4 }：只在旅行中下发，实测 1 = 本次已结伴的同游人数。
        const companionCount = num(data?.invite_stat?.field_4) || 0;
        const inviteDeadline = trip.beginTime > 0 ? trip.beginTime + INVITE_WINDOW_SEC : 0;
        return {
            activityId: ACTIVITY_ID,
            groupId: ACTIVITY_GROUP_ID,
            title: '川蜀纪行',
            serverTime: now,
            beginTime: ACTIVITY_BEGIN,
            endTime: ACTIVITY_END,
            active: now >= ACTIVITY_BEGIN && now <= ACTIVITY_END,
            trip,
            dogs: (travel_2026122501_json_1.default.dogs || []).map((dog) => ({
                id: str(dog.dog_id),
                speed: Number(dog.speed) || 0,
                skills: String(dog.skill_ids || '').split(';').filter(Boolean),
            })),
            foods: (travel_2026122501_json_1.default.foods || []).map((food) => foodDto(food, data)),
            toys: (travel_2026122501_json_1.default.toys || []).map((toy) => ({
                ...itemDto({ id: toy.toy_id, count: 1 }),
                type: String(toy.toy_type || ''),
                desc: String(toy.desc || ''),
            })),
            cities: (travel_2026122501_json_1.default.cities || []).map((city) => cityDto(city, owned)),
            collection: collectionDto(data, owned),
            diaries: (travel_2026122501_json_1.default.letters || []).map((letter) => ({
                id: str(letter.letter_id),
                content: String(letter.content || ''),
                rewards: String(letter.rewards || ''),
            })),
            invites: {
                ...invites,
                inviteCode: String(data?.invite_code || ''),
                companionCount,
                alreadyCompanion: companionCount > 0,
                inviteWindowSec: INVITE_WINDOW_SEC,
                inviteDeadline,
                inviteOpen: trip.status === 1 && inviteDeadline > now,
            },
            capabilities: {
                place: true,
                claimInitial: true,
                invite: true,
                acceptInvite: true,
            },
        };
    }
    /** 出发：食物 + 玩具 + 狗。数量固定按 1 投入，服务端回包给出实际剩余。 */
    function normalizePlaceInput(input) {
        const foodId = str(input?.foodId) || DEFAULT_FOOD_ID;
        const toyId = str(input?.toyId) || DEFAULT_TOY_ID;
        const dogId = str(input?.dogId) || DEFAULT_DOG_ID;
        if (!foodById.has(foodId))
            fail('食物不存在', 'TRAVEL_INPUT_INVALID');
        if (!toyById.has(toyId))
            fail('玩具不存在', 'TRAVEL_INPUT_INVALID');
        if (!dogById.has(dogId))
            fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return {
            foodId,
            toyId,
            dogId,
            foodCount: Math.max(1, num(input?.foodCount) || 1),
            toyCount: Math.max(1, num(input?.toyCount) || 1),
        };
    }
    async function placeItem(input) {
        const picking = normalizePlaceInput(input);
        // 同游出发：field 4/5/6 分别是邀请人 uid、标志位 1、邀请码（2026-12-11 实测 68B 报文）。
        // 注意 str(undefined) 会给出 '0'，这里必须显式判空，否则单人出发会被当成 uid 非法。
        const rawCompanion = input?.companionUid == null ? '' : String(input.companionUid).trim();
        const companionUid = rawCompanion === '0' ? '' : rawCompanion;
        const inviteCode = companionUid ? String(input?.inviteCode || '') : '';
        if (companionUid && !/^[1-9]\d{4,19}$/.test(companionUid))
            fail('同游好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        if (companionUid && !inviteCode)
            fail('同游出发缺少邀请码', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await rpc('PlaceItem', 'TravelPlaceItemRequest', 'TravelPlaceItemReply', {
                food: { id: picking.foodId, count: picking.foodCount },
                toy: { id: picking.toyId, count: picking.toyCount },
                dog_id: picking.dogId,
                companion_uid: companionUid || 0,
                companion_flag: companionUid ? 1 : 0,
                invite_code: companionUid ? inviteCode : '',
            });
            const data = plainReply(reply);
            if (num(data?.status) !== 1)
                fail('出发未被服务端接受，请刷新后重试', 'TRAVEL_REJECTED');
            return tripDto(data);
        });
    }
    async function sendInvite(uid) {
        const target = str(uid);
        if (!/^[1-9]\d{4,19}$/.test(target))
            fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await rpc('SendInvite', 'TravelSendInviteRequest', 'TravelSendInviteReply', {
                uid: encodeUidVarint(target),
            });
            const status = num(reply?.status);
            if (status !== 1)
                fail(`邀请失败（status=${status}）`, 'TRAVEL_REJECTED');
            return {
                status,
                expireMinutes: num(reply?.expire_minutes) || 0,
                inviteCode: String(reply?.invite_code || ''),
            };
        });
    }
    /**
     * 接受 / 拒绝同游邀请。方法名与参数未经抓包证实（见 INVITE_ACTIONS 注释），
     * 这里按 SendInvite 的同构假设发送 {uid: varint}，失败时把服务端错误原样抛出。
     */
    async function replyInvite(uid, accept) {
        const target = str(uid);
        if (!/^[1-9]\d{4,19}$/.test(target))
            fail('邀请 uid 无效', 'TRAVEL_INPUT_INVALID');
        const method = accept ? INVITE_ACTIONS.accept : INVITE_ACTIONS.refuse;
        return serializeMutation(async () => {
            const typeName = 'TravelSendInviteRequest';
            const replyName = 'TravelSendInviteReply';
            const reply = await rpc(method, typeName, replyName, { uid: encodeUidVarint(target) });
            return { method, status: num(reply?.status) || 0, inviteCode: String(reply?.invite_code || '') };
        });
    }
    async function claimInitialItem() {
        return serializeMutation(async () => {
            const reply = await rpc('ClaimInitialItem', 'TravelClaimInitialItemReply', 'TravelClaimInitialItemReply');
            return tripDto(plainReply(reply));
        });
    }
    async function getTravelMap() {
        try {
            const reply = await rpc('GetMap', 'TravelGetMapRequest', 'TravelGetMapReply');
            return { raw: Object.keys(reply || {}).length, cities: [] };
        }
        catch {
            return { raw: 0, cities: [] };
        }
    }
    async function getTravelDiaries() {
        try {
            const reply = await rpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', { field_1: 0 });
            return { raw: Object.keys(reply || {}).length };
        }
        catch {
            return { raw: 0 };
        }
    }
    /** 活动列表里递归找川蜀纪行的节点（活动组下一层才是主活动）。 */
    function findEntry(activities, activityId) {
        const queue = [...(activities || [])];
        while (queue.length) {
            const entry = queue.shift();
            if (!entry)
                continue;
            if (str(entry.activity?.activity_id) === activityId)
                return entry;
            queue.push(...(entry.children || []));
        }
        return null;
    }
    async function readActivityEntry() {
        const request = types.ActivityListRequest.encode(types.ActivityListRequest.fromObject({ game_scene_id: 1 })).finish();
        const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0)
            fail(`活动列表读取失败（code=${errorCode}）`, 'TRAVEL_REJECTED');
        const reply = types.ActivityListReply.decode(body);
        const entry = findEntry(reply.activities || [], ACTIVITY_ID);
        if (!entry)
            fail('服务端未返回川蜀纪行活动');
        return entry;
    }
    /** 战令：40 档「免费 / 进阶」奖励，state 1=未达成 2=可领 3=已领。 */
    async function getTravelPass() {
        const entry = await readActivityEntry();
        const fund = entry?.growth_fund || {};
        const tiers = (fund.tiers || []).map((tier) => {
            const conditions = (tier.conditions || []).map((condition) => ({
                type: String(condition.type || ''),
                current: num(condition.current_value) || 0,
                target: num(condition.target_value) || 0,
                reached: !!condition.reached,
            }));
            return {
                id: num(tier.tier_id) || 0,
                state: num(tier.state) || 0,
                rewards: (tier.reward || []).map(itemDto),
                conditions,
            };
        });
        const progress = tiers
            .flatMap((tier) => tier.conditions)
            .reduce((best, condition) => Math.max(best, condition.current), 0);
        return {
            activityId: ACTIVITY_ID,
            title: String(entry?.activity?.name || '川蜀纪行'),
            endTime: Number(str(entry?.activity?.end_time) || ACTIVITY_END),
            unlocked: !!fund.unlocked,
            costs: (fund.unlock_cost || []).map(itemDto),
            progress,
            tiers,
            claimable: tiers.filter((tier) => tier.state === 2).map((tier) => tier.id),
        };
    }
    /** 领取成长基金档位（operate_type 76，实测一次领掉所有可领档）。 */
    async function claimTravelPass() {
        return serializeMutation(async () => {
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({
                activity_id: ACTIVITY_ID,
                operate_type: 76,
            })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`领取被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.ActivityOperateReply.decode(body);
            const data = reply.data || {};
            return {
                claimed: (data.growth_fund?.tiers || [])
                    .filter((tier) => num(tier.state) === 3)
                    .map((tier) => num(tier.tier_id)),
                rewards: (reply.rewards || []).map(itemDto),
            };
        });
    }
    // 对外签名统一成 (accountId, input)：accountId 由路由层带进来，连接上下文
    // 已经在 sendMsgAsync 内部持有，这里只做参数摆位。
    return {
        getTravelActivity: () => getTravelActivity(),
        placeTravelItem: (_accountId, input) => placeItem(input),
        sendTravelInvite: (_accountId, uid) => sendInvite(uid),
        acceptTravelInvite: (_accountId, uid) => replyInvite(uid, true),
        refuseTravelInvite: (_accountId, uid) => replyInvite(uid, false),
        claimTravelInitialItem: () => claimInitialItem(),
        getTravelMap: () => getTravelMap(),
        getTravelDiaries: () => getTravelDiaries(),
        getTravelPass: () => getTravelPass(),
        claimTravelPass: (_accountId) => claimTravelPass(),
    };
}
module.exports = { createTravelService, ACTIVITY_ID, ACTIVITY_GROUP_ID };
//# sourceMappingURL=travel.js.map