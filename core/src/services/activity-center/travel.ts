import catalog from '../../activity-data/travel-2026122501.json';
const { logWarn } = require('../../utils/utils');
const { randomUUID } = require('node:crypto');

export {};

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501 / 组 2026122500，type 23）。
 *
 * 协议来自 2026-12-11 的 WebSocket 抓包，字段号见 docs/travel-protocols.md 与
 * core/src/proto/travelpb.proto。这里只做三件事：读状态、DTO 化、发动作。
 *
 * 已实测的动作：
 *   PlaceItem   出发（单人 28B 请求；结伴接受同游也走这一帧，回包全量状态）
 *   SendInvite  邀请好友（uid 用 varint 字节塞进 bytes 字段）
 *   ClaimInitialItem 领初始道具（幂等）
 *
 * 同游接受：实网与参考实现均证实没有独立 AcceptInvite 帧。受邀方接受同游
 * 就是发 PlaceItem，只带狗 + 邀请人 uid + 对方行程号 + 邀请码，不带 food/toy。
 * 游戏收到邀请只有「不点」或「接受」，没有拒绝动作。
 */



const ACTIVITY_ID = '2026122501';
/** 卡牌碎片·川蜀（ItemInfo 1010）：解锁明信片、收取重复卡时都会用到这个道具 id。 */
const FRAGMENT_ITEM_ID = '1010';
const ACTIVITY_GROUP_ID = '2026122500';
const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
const DOG_SERVICE = 'gamepb.dogpb.DogService';
/** 明信片卡册（赠送/索要额度、好友持卡、碎片解锁），见 cardbookpb.proto */
const CARD_BOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';
/**
 * 旅行面板一轮读请求的最大并发数。
 *
 * 网关给业务流量总共只留 MAX_BUSINESS_IN_FLIGHT = 3 个在途槽位（utils/request-priority.ts），
 * 这里保持同样上限，让旅行面板的读请求不会被挤到队列里排到超时。
 */
const TRAVEL_READ_BATCH_SIZE = 1;

/** 活动窗口：抓包实测 begin=1796954400 / end=1799510399，与界面文案 2026-12-11 ~ 2027-01-09 一致。 */
const ACTIVITY_BEGIN = 1796954400;
const ACTIVITY_END = 1799510399;

/** 狗与食物的默认选择：配置表里 speed 最高的狗、level 1 的第一种食物。 */
const DEFAULT_DOG_ID = '90031';
const DEFAULT_FOOD_ID = '8010011';
const DEFAULT_TOY_ID = '70110003';

/**
 * 好友状态位（ListSentInvites 的 entry.field 5）。
 *
 * 2026-12-11 实测：1=可邀请 / 3=好友旅行中 / 4=疲劳中 / 6=已同行。
 * 其中 4 是 16:10 那份「疲劳中.har」里抓到的：同一个好友（风筝有风 1006806548）
 * 在前一次调用里还是 1，收回宠物后变成 4，界面按钮同步变成灰色「疲劳中」，
 * 其余字段（f14/f19/f25/f26）完全没变，所以 4 就是疲劳状态而不是别的语义。
 *
 * 客户端没有「状态码 → 文案」的静态配置表（TravelBase 只有 invite_minutes=60 与
 * explore_reduce_cap=2000，TravelCity/TravelDog 等表里也没有 friend state 枚举），
 * 文案是客户端硬编码的，这里按实测值同样硬编码。
 */
const FRIEND_STATE = {
    INVITABLE: 1,   // 可邀请
    TRAVELING: 3,   // 好友自己在旅行中，按钮置灰并显示已旅行时长
    FATIGUED: 4,    // 好友的宠物疲劳中，暂不可邀请
    COMPANION: 6,   // 已经结伴同行，不能重复邀请
};

/** 出发后 60 分钟内可邀请同游：配置 TravelBase.invite_minutes=60，界面从 59:48 开始倒数。 */
const INVITE_WINDOW_SEC = 3600;

/**
 * 邀请列表读失败后的重试节奏。
 * 本地补丁：网关 1000032 的繁忙窗口实测会持续数秒，原 400/800ms 两档不够，
 * 拉长到 4 次尝试（含 3200ms 末档），避开自动化一轮里连续 RPC 后的限流峰值。
 */
const INVITES_RETRY_DELAYS = [0, 800, 1600, 3200];

/**
 * 邀请列表的服务端冷却窗口与本地缓存 TTL。
 *
 * 2026-12-19 实测（同一账号，间隔固定连打，测 GET /api/activity-center/travel/invites）：
 *   间隔 10s → 每次 110~180ms；间隔 7s → 110~270ms；间隔 5s → 104~178ms；
 *   间隔 4s → 963ms~2.7s；间隔 3s → 2.6s；间隔 2s → 2.6s / 5.9s 交替。
 * 结论：ListSentInvites 对**同账号**有约 5 秒的冷却窗口，窗口内发请求必回
 * `code=1000032 网络繁忙`，当前退避阶梯会把总耗时拉到 2.6s 甚至 5.9s。
 *
 * 把冷却窗口当成「两次读之间至少要隔 5 秒」来用：
 *   - 缓存 TTL 取 6 秒（> 冷却窗口），于是**每一次真正发出去的 RPC 都必然落在冷却窗口之外**，
 *     读到的永远是 120ms 级别的秒回；
 *   - 窗口内的重复读（面板反复切分区、自动化与面板抢同一次读）直接命中缓存，不再发 RPC，
 *     也就不会把服务端推进惩罚状态。
 *
 * TTL 取 6s 而非更长：同游邀请是分钟级时效的业务（INVITE_WINDOW_SEC = 3600），
 * 6 秒内的陈旧不影响「谁能被邀请」判断；发/接受邀请后立刻作废缓存。
 */
const INVITES_CACHE_TTL_MS = 6000;

/** 邀请列表降级告警节流：网关限流会连续多轮触发，5 分钟内只记一条。 */
const INVITES_DEGRADED_LOG_GAP_MS = 5 * 60 * 1000;
let lastInvitesDegradedLogAt = 0;

const cardById: Map<string, any> = new Map((catalog.cards || []).map((card: any) => [String(card.id), card]));
const cityById: Map<string, any> = new Map((catalog.cities || []).map((city: any) => [String(city.city_id), city]));
const foodById: Map<string, any> = new Map((catalog.foods || []).map((food: any) => [String(food.food_id), food]));
const toyById: Map<string, any> = new Map((catalog.toys || []).map((toy: any) => [String(toy.toy_id), toy]));
const dogById: Map<string, any> = new Map((catalog.dogs || []).map((dog: any) => [String(dog.dog_id), dog]));
const skillById: Map<string, any> = new Map((catalog.skills || []).map((skill: any) => [String(skill.skill_id), skill]));
const levelRows: any[] = (catalog.levels || []).slice().sort((a: any, b: any) => Number(a.level) - Number(b.level));
/** 解锁一张明信片要的碎片数集合：界面上显示「每张 10~60 个」用 */
const fragmentCosts: number[] = (catalog.cards || [])
    .map((card: any) => Number(card.cost) || 0)
    .filter((cost: number) => cost > 0);

/** 卡片归属城市：同一张卡可能被多个城市共用，这里只取第一个，用于展示。 */
const cardCityName: Map<string, string> = new Map();
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) {
        const key = String(cardId);
        if (!cardCityName.has(key)) cardCityName.set(key, String(city.name || ''));
    }
}
const allCardIds: string[] = [];
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) allCardIds.push(String(cardId));
}
const uniqueCardIds: string[] = [...new Set(allCardIds)];

function createTravelService(deps: any) {
    const {
        types, sendMsgAsync, getBag, getBagItems, getServerTimeSec,
        int64String: str, int64Number: num, itemDto, businessError,
        serializeMutation,
    } = deps;

    const fail = (message: string, code = 'TRAVEL_UNAVAILABLE') => {
        throw businessError(code, message);
    };

    /**
     * 好友昵称缓存：uid → 昵称。
     *
     * CardBookService.GetFriendCardCounts 只回 uid，没有昵称，而「转赠 / 索要」的选人面板
     * 要显示「谁持有这张卡」。昵称按看到的先后攒起来：
     *   1. 同游邀请列表（ListSentInvites / ListReceivedInvites，打开旅行面板必读）
     *   2. TravelData.companions（本次同行好友）
     *   3. 明信片收件箱（赠卡 / 求卡带的 nickname）
     *   4. 兜底：低频拉一次好友列表（FriendService），10 分钟内只拉一次
     * 都取不到就回空串，前端退化成「好友 xxxx」（uid 后四位），不影响赠送/索要本身。
     */
    const friendNames = new Map<string, string>();
    let friendNamesFetchedAt = 0;
    const FRIEND_NAMES_TTL_MS = 10 * 60 * 1000;

    function rememberFriendName(uid: unknown, nickname: unknown) {
        const key = str(uid);
        const name = String(nickname || '').trim();
        if (key && key !== '0' && name) friendNames.set(key, name);
    }

    /** 持卡回包只有 uid：缺名字时补一次好友列表（低优先级、带 TTL，失败不影响主流程）。 */
    async function ensureFriendNames(uids: string[]): Promise<void> {
        const getFriendList = deps.getFriendList;
        // 没注入好友列表读取（单测、或纯只读环境）就只用已攒到的昵称，发不出额外 RPC。
        if (typeof getFriendList !== 'function') return;
        if (!uids.some(uid => uid && !friendNames.has(uid))) return;
        if (Date.now() - friendNamesFetchedAt < FRIEND_NAMES_TTL_MS) return;
        friendNamesFetchedAt = Date.now();
        try {
            const reply = await getFriendList(false, 'low');
            const list = Array.isArray(reply?.game_friends)
                ? reply.game_friends
                : (Array.isArray(reply?.gameFriends) ? reply.gameFriends : []);
            for (const row of list) rememberFriendName(row?.gid, row?.name || row?.remark);
        } catch {
            // 昵称只影响展示：取不到就让前端显示 uid 尾号
        }
    }

    /**
     * 已领过的结算单标识（进程内缓存）。
     * 逐帧对照 5 份抓包：领完 ClaimSettle 的回包带 field_1=0x65、status 1→0；
     * 但运行日志（2026-12-11 17:54~18:50）显示服务端过一段时间仍会下发同一份结算单、
     * 却不带 0x65，此时再发 ClaimSettle 回 code=1049013「没有可领取的结算」。
     * 只靠回包标记判定会一直误判成「待领」，自动出游被「先结算再出发」永久卡住，
     * 所以额外记下结算单的稳定标识（城市 + 归家时刻），标记丢失也不再重复领。
     */
    /**
     * 解 packed uint32（field 5 的 events / cities / hidden 都是这种「一串 varint」编码）。
     * 2026-12-11 抓包实测：cities 字段 4 字节 `f5 e0 f4 01` 解出 4010101（成都）。
     */
    function unpackVarints(bytes: any): number[] {
        const raw = bytes == null ? Buffer.alloc(0) : Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
        const out: number[] = [];
        let value = 0;
        let shift = 0;
        for (const byte of raw) {
            value += (byte & 0x7f) * 2 ** shift;
            if (byte & 0x80) {
                shift += 7;
                if (shift > 35) break;
                continue;
            }
            out.push(value);
            value = 0;
            shift = 0;
        }
        return out;
    }

    /**
     * TravelData.field 5 = 归家「待结算」的明细（见 travelpb.proto 的 TravelPending）。
     * 实测结构：{3: events, 4: [{kind, parts:[{item}]}], 6: cities, 7: hidden}。
     * 2026-12-12 那次「settle.cities 整段缺失」的待领结算就落在这一层，
     * 只看 field 6 会漏判、PlaceItem 被 1049003 拒绝。
     */
    function pendingRaw(data: any) {
        const pending = data?.pending || {};
        const rewards = Array.isArray(pending.rewards) ? pending.rewards : [];
        const items = rewards.flatMap((group: any) => (group?.parts || []).map((part: any) => part?.item).filter(Boolean));
        return {
            cities: unpackVarints(pending.cities),
            hidden: unpackVarints(pending.hidden),
            events: unpackVarints(pending.events),
            rewards: items.length,
            items,
        };
    }

    function hasPendingContent(data: any): boolean {
        const pending = pendingRaw(data);
        return pending.rewards > 0 || pending.cities.length > 0 || pending.events.length > 0 || pending.hidden.length > 0;
    }

    const claimedSettleKeys = new Set<string>();
    /**
     * 已领图鉴档位的进程内兜底（门槛口径）。
     *
     * GetCardBook 的回包只下发已拥有的卡（抓包两次都没有 albums 字段），拿不到「已领」状态，
     * 而 ClaimBookProgressReward 的回包只在领奖那一下返回 album.claimed。
     * 所以领成功就把档位记下来，本次运行内面板/自动化都不会再把已领档位当成可领。
     * 进程重启后这条缓存会丢，届时点一下会得到「这一档此前已经领取过了」，仍是幂等终态。
     */
    const claimedLocal = new Set<number>();
    function settleKey(data: any): string {
        const cities = Array.isArray(data?.settle?.cities) ? data.settle.cities : [];
        if (cities.length)
            return cities.map((row: any) => `${str(row?.city_id)}:${str(row?.end_time)}:${num(row?.field_3)}`).join('|');
        // 结算单只在 field 5（pending）里下发时，settle.cities 是空的：
        // 用 pending 的城市位 + 本程出发时刻凑一个稳定标识，否则这份结算领过一次还会再判待领。
        const pending = pendingRaw(data);
        if (!pending.cities.length && !pending.events.length && !pending.rewards)
            return '';
        const begin = Number(str(data?.trip?.begin_time) || 0) || Number(str(data?.trip?.field_3) || 0);
        return `pending:${pending.cities.join(',')}:${begin}`;
    }
    function markSettleClaimed(data: any) {
        const key = settleKey(data);
        if (key) claimedSettleKeys.add(key);
    }
    /** 读到「已领」特征（0x65 标记或 status=0）就记住这份结算单。 */
    function noteSettleState(data: any) {
        const settle = data?.settle;
        const flag = settle?.field_1;
        const claimedFlag = flag != null && Number(flag.length || 0) > 0;
        if (claimedFlag || num(data?.status) <= 0) markSettleClaimed(data);
    }

    /** uid 在协议里是「bytes 里塞 varint」，不是 int64 字段，见 SendInviteRequest 注释。 */
    function encodeUidVarint(value: any): Buffer {
        let rest = BigInt(String(value));
        if (rest <= 0n) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const bytes: number[] = [];
        while (rest >= 128n) {
            bytes.push(Number(rest & 0x7fn) | 0x80);
            rest >>= 7n;
        }
        bytes.push(Number(rest));
        return Buffer.from(bytes);
    }

    /**
     * tolerantDecode：网关 error_code=0 就说明服务端已受理并落账；此时回包解不开
     * 只是本地 schema 与服务端实际回包不一致，不能再抛错当成「购买失败」。
     * 解法是返回一个哨兵，由调用方决定怎么展示；解码细节只留一条告警便于后续对协议。
     */
    /**
     * 老版 protobufjs（游戏客户端内置）遇到未知字段长度越界时直接跳过，
     * 本项目用的 protobufjs 8 的 Reader.skip 会抛 index out of range。
     * BuyGoods 线上回包实测固定 2 字节 `42 0a`：field 8/wire 2 声明 10 字节却没有
     * payload，游戏端按空回包处理。这里手工按 proto 字段表解析，取到越界前的
     * 全部合法字段，行为与游戏客户端一致。
     */
    function tolerantDecodeReply(type: any, raw: Buffer): any {
        const fields: Record<string, any> = type?.fields || {};
        const byId: Record<string, any> = type?.fieldsById || {};
        const out: Record<string, any> = {};
        for (const def of Object.values(fields)) if (def.repeated) out[def.name] = [];
        function varint(pos: number): { value: bigint; next: number } {
            let value = 0n, shift = 0n, p = pos;
            while (p < raw.length && shift < 70n) {
                const byte = raw[p++];
                value |= BigInt(byte & 0x7f) << shift;
                if ((byte & 0x80) === 0) return { value, next: p };
                shift += 7n;
            }
            throw new Error('malformed varint');
        }
        let pos = 0;
        while (pos < raw.length) {
            const tag = varint(pos);
            pos = tag.next;
            const field = Number(tag.value >> 3n);
            const wire = Number(tag.value & 7n);
            const def = byId[String(field)];
            if (wire === 0) {
                const value = varint(pos);
                pos = value.next;
                if (def && !def.resolvedType && def.type !== 'string' && def.type !== 'bytes')
                    out[def.name] = Number(value.value);
                continue;
            }
            if (wire === 5) { pos += 4; if (pos > raw.length) break; continue; }
            if (wire === 1) { pos += 8; if (pos > raw.length) break; continue; }
            if (wire !== 2) break;
            const size = varint(pos);
            pos = size.next;
            const end = pos + Number(size.value);
            if (end > raw.length) break; // 老版 protobufjs 行为：越界即终止，已读字段保留
            const payload = raw.subarray(pos, end);
            pos = end;
            if (!def) continue;
            if (def.resolvedType) {
                const nested = def.resolvedType.decode(payload);
                if (def.repeated) out[def.name].push(nested);
                else out[def.name] = nested;
            } else if (def.type === 'string') {
                out[def.name] = payload.toString('utf8');
            } else if (def.type === 'bytes') {
                out[def.name] = payload;
            }
        }
        return out;
    }

    async function rpc(method: string, typeName: string, replyName: string, input: any = {}, tolerantDecode = false, suppressBusyWarn = false): Promise<any> {
        const type = types[typeName];
        if (!type) fail(`协议类型缺失: ${typeName}`, 'TRAVEL_PROTO_MISSING');
        const request = type.encode(type.fromObject(input)).finish();
        // 1000032 是网关限流，readInvites 会自己退避重试；让网关别把每次尝试都打成 warn，
        // 否则界面明明正常，日志却满屏「网络繁忙」。最终仍失败时由 readInvites 汇总一条。
        const options = suppressBusyWarn ? { expectedErrorCodes: [1000032] } : undefined;
        const { body, meta } = await sendMsgAsync(TRAVEL_SERVICE, method, Buffer.from(request), options);
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`${method} 被服务端拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const replyType = types[replyName];
        if (!replyType) fail(`协议类型缺失: ${replyName}`, 'TRAVEL_PROTO_MISSING');
        try {
            return replyType.decode(body);
        } catch (error: any) {
            if (!tolerantDecode) throw error;
            const raw = Buffer.isBuffer(body) ? body : Buffer.from(body || []);
            let decoded: any;
            try {
                decoded = tolerantDecodeReply(replyType, raw);
            } catch {
                decoded = { __decodeFailed: true };
            }
            logWarn('活动', `${method} 回包含未知字段/越界，按宽松解析返回：len=${raw.length} head=${raw.subarray(0, 32).toString('hex')} fields=${Object.keys(decoded).length} ${error?.message || error}`, {
                module: 'activity', event: '宠物旅行回包解码', result: 'tolerated', method,
            });
            return decoded;
        }
    }

    function plainReply(reply: any): any {
        return reply && reply.data ? reply.data : reply;
    }

    /** 读一次背包：明信片、文创藏品、卡牌碎片都要用，避免同一个接口打三次。 */
    async function readBagItems(): Promise<any[]> {
        try {
            const bag = await getBag();
            return getBagItems(bag) || [];
        } catch {
            return [];
        }
    }

    /** 背包里的卡片集合：明信片没有单独的已收录接口，用背包数量判定。 */
    function ownedCardIds(items: any[]): Set<string> {
        return new Set(items
            .filter((item: any) => cardById.has(str(item?.id)))
            .map((item: any) => str(item.id)));
    }

    /** 背包里每个道具的持有数量（id → count）。 */
    function countById(items: any[]): Map<string, number> {
        const map = new Map<string, number>();
        for (const item of items) {
            const id = str(item?.id);
            if (!id || id === '0') continue;
            map.set(id, (map.get(id) || 0) + (num(item?.count) || 0));
        }
        return map;
    }

    /**
     * 当前在农场守护的宠物犬 id。
     *
     * 旅行协议本身不带守护位，只有 DogService.GetDogInfo 的 current_dog_id 有。
     * 守护中的狗不能出游（游戏里点它会弹「守护中」），所以额外读一次 DogInfo；
     * 读失败就当作「没有守护宠物」，不阻塞旅行主流程。
     */
    async function readGuardDogId(): Promise<string> {
        try {
            const type = types.GetDogInfoRequest;
            if (!type) return '';
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'GetDogInfo', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return '';
            const reply = types.GetDogInfoReply.decode(body);
            const raw = reply?.current_dog_id;
            const id = raw == null ? '' : String(str(raw));
            return id === '0' ? '' : id;
        } catch {
            return '';
        }
    }

    /**
     * 玩家卡册里已收录的明信片（CardBookService.GetCardBook）。
     *
     * 明信片是独立卡册系统，不一定出现在 ItemService.Bag 里；只读背包会把已拥有的
     * 卡全判成未收录、界面一片灰。
     *
     * 2026-12-11「图标解锁.har」实测（卡册已有 1 张「茶馆」）：
     * 请求 4B = 08011000 = {1:book_id=1, 2:0}；
     * 回包 24B = {1:[{1:1700001, 2:1, 4:1796984502, 5:1, 6:90003, 8:90031}]}。
     * 卡册 0 张时回包是 0 字节，说明只下发已拥有的卡。
     */
    async function readCardBookOwned(): Promise<{ owned: Set<string>; counts: Map<string, number>; fresh: Set<string>; claimed: Set<number> }> {
        // 失败分支也要带上 claimedLocal，否则刚领完的档位会因为一次取卡失败又变回可领
        const empty = { owned: new Set<string>(), counts: new Map<string, number>(), fresh: new Set<string>(), claimed: new Set<number>(claimedLocal) };
        try {
            const type = types.CardBookGetCardBookReply;
            if (!type) return empty;
            // proto3 会省略默认值 0，这里按抓包原样发送 4B 请求
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardBook', Buffer.from('08011000', 'hex'));
            if (Number(meta?.error_code ?? 0) !== 0)
                return empty;
            const reply = type.decode(body || new Uint8Array());
            const owned = new Set<string>();
            const counts = new Map<string, number>();
            const fresh = new Set<string>();
            // claimedLocal 是本次运行内领过的档位（GetCardBook 不下发 albums 时唯一的来源）
            const claimed = new Set<number>(claimedLocal);
            for (const album of reply?.albums || []) {
                if (num(album?.book) !== 1) continue;
                // album.claimed 是档位序号（抓包实测领掉第一种档后下发 [1]），不是门槛
                for (const target of claimedTargets(album?.claimed)) claimed.add(target);
            }
            for (const row of reply?.cards || []) {
                const id = str(row?.card_id);
                const count = num(row?.count);
                if (!id || id === '0') continue;
                if (count > 0) owned.add(id);
                counts.set(id, count);
                // field 3 = 新收录未查看（界面的 NEW 角标），标为已读后服务端不再下发
                if (num(row?.field_3) === 1) fresh.add(id);
            }
            return { owned, counts, fresh, claimed };
        } catch {
            return empty;
        }
    }

    /**
     * 明信片每日赠送 / 索要次数（CardBookService.GetDailyQuota，空请求）。
     *
     * 2026-12-11「明信片索要和解锁2.har」实测回包 `{1:3, 2:1}`，与卡册界面
     * 「今日还可赠送 3 · 索要 1」完全一致 → 1=赠送剩余、2=索要剩余。
     * 卡册服务不可用时返回 null，不阻塞旅行主流程。
     */
    async function readCardQuota() {
        try {
            const type = types.CardBookGetDailyQuotaRequest;
            if (!type) return null;
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetDailyQuota', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return null;
            const reply = types.CardBookGetDailyQuotaReply.decode(body);
            return {
                giveLeft: num(reply?.give_left) || 0,
                askLeft: num(reply?.ask_left) || 0,
            };
        } catch {
            return null;
        }
    }

    /**
     * 游历日记（TravelService.GetDiaries）。
     *
     * 回包 field 1 是 repeated TravelDiary，2026-12-11「xin1.har」317B 实测一条：
     *   state=1（已查看）、created_at、content 富文本、city/dog_name、
     *   rewards 是本次全部奖励、date_text/weather、companion_name。
     * 没日记时服务端回 0 字节，这里按空列表处理。
     *
     * content 里只有 <b> 和 <color=#rrggbb> 两种标签，服务端拆成段落给前端，
     * 避免把服务端字符串直接当 HTML 塞进 v-html。
     */
    function parseDiaryRichText(raw: string) {
        const segments: Array<{ text: string, color: string, bold: boolean }> = [];
        let bold = false;
        let color = '';
        const re = /<(\/?)(b|color)(?:=#([0-9a-fA-F]{6}))?>/g;
        let last = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(raw))) {
            const text = raw.slice(last, match.index);
            if (text) segments.push({ text, color, bold });
            last = re.lastIndex;
            const closing = match[1] === '/';
            if (match[2] === 'b') bold = !closing;
            else color = closing ? '' : `#${match[3] || ''}`;
        }
        const tail = raw.slice(last);
        if (tail) segments.push({ text: tail, color, bold });
        return segments;
    }

    async function readDiaries() {
        try {
            const reply = await rpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', { field_1: 0 });
            const rows: any[] = Array.isArray(reply?.diaries) ? reply.diaries : [];
            return rows
                .map((row: any) => {
                    const raw = String(row.content || '');
                    const segments = parseDiaryRichText(raw);
                    const rewards = (row.rewards || [])
                        .map((item: any) => itemDto(item))
                        .filter((item: any) => item.id && item.id !== '0');
                    return {
                        state: num(row.state) || 0,
                        createdAt: Number(str(row.created_at) || 0),
                        segments,
                        /** 去掉标签的纯文本：列表标题用（界面显示「我和【非仙】的比熊犬…」） */
                        text: segments.map(segment => segment.text).join('').trim(),
                        city: String(row.city_name || row.city || ''),
                        cityId: str(row.field_16 || row.field_8),
                        dogName: String(row.dog_name || ''),
                        dogId: str(row.dog_id),
                        rewards,
                        dateText: String(row.date_text || ''),
                        weather: String(row.weather || ''),
                        companionName: String(row.companion_name || ''),
                        /** 有同游好友时界面打「同游」标签 */
                        together: !!String(row.companion_name || '').trim(),
                    };
                })
                .filter((row: any) => row.createdAt > 0)
                .sort((a: any, b: any) => b.createdAt - a.createdAt);
        } catch {
            return [];
        }
    }

    function cardDto(cardId: string, owned: Set<string>, count = 0, fresh = false) {
        const id = String(cardId);
        const card = cardById.get(id);
        return {
            id,
            name: String(card?.name || id),
            /** 游戏内那句文案（Card.desc，如「戏台变脸，我忍不住轻汪一声」） */
            desc: String(card?.desc || ''),
            rarity: Number(card?.rarity) || 0,
            rarityColor: String(card?.rarity_color || ''),
            /** 界面显示的星数（Card.star_level），与 ItemInfo.rarity 不是一回事 */
            star: Number(card?.star) || Number(card?.rarity) || 1,
            /** 解锁消耗的卡牌碎片数（Card.unlock_fragment_cost：10 / 20 / 60） */
            cost: Number(card?.cost) || 0,
            canExchange: card?.canExchange !== false,
            city: cardCityName.get(id) || '',
            owned: owned.has(id),
            /** 持有张数（卡册 count）：>1 才有多余的可以赠送 */
            count,
            /** 新收录未查看（NEW 角标） */
            fresh,
            // 卡图来自 extraRes 的 petTravelCards/img_petTravelCard_<n>（n = ItemInfo type37 下标），
            // 前端按 /activity-assets/chuanshu/petTravelCards/<image>.png 取图。
            image: String(card?.image || ''),
        };
    }

    /**
     * 游历结算是否待领（截图的「游历结算 → 领取」弹窗）。
     *
     * 逐帧对照 6 份抓包：TravelData.field 6 的结算单里 cities(field 2) 非空、
     * 且 field_1 没有 0x65 已领标记 = 待领；领完 ClaimSettle 回包带 field_1=0x65、
     * status 1→0，旅行途中该字段是空 message。
     *
     * 两道兜底（缺一会把已领结算反复判成待领，见运行日志 1049013）：
     *   - status=0 表示这一程已结算完，不能再领；
     *   - 已领过的结算单标识（claimedSettleKeys）不再判待领，服务端丢标记也稳。
     */
    /**
     * 是否还有行程在路上。
     * TravelData 没有单独的「旅行中」布尔：狗状态 state=2 是权威判据，
     * trip 的出发/结束时刻做兜底（回包里时间缺失时只看狗状态）。
     */
    function journeyInProgress(data: any): boolean {
        const trip = data?.trip || {};
        const states = Array.isArray(trip.dog_states) ? trip.dog_states : [];
        if (states.some((slot: any) => num(slot.state) === 2)) return true;
        const begin = Number(str(trip.begin_time) || 0) || Number(str(trip.field_3) || 0);
        const end = Number(str(trip.end_time) || 0) || Number(str(trip.field_4) || 0);
        if (begin <= 0 || end <= 0) return false;
        // 刚出发的几秒内 end_time 可能还没填，回包里 begin==end（实网 PlaceItem 回包就是这样），
        // 这种情况必须算「在路上」，否则会被判成待结算、页面反而挡住下一次出发。
        if (end <= begin) return true;
        return end > getServerTimeSec();
    }

    function settleIsPending(data: any): boolean {
        const settle = data?.settle;
        const cities = Array.isArray(settle?.cities) ? settle.cities : [];
        const flag = settle?.field_1;
        const flagLen = flag == null ? 0 : Number(flag.length || 0);
        // 0x65 = 服务端下发的「已领」硬标记
        if (flagLen > 0) return false;
        // 行程序号 <= 0 = 这一程已结算完（领取成功后服务端把 status 归 0）
        if (num(data?.status) <= 0) return false;
        // 还在路上时 status 同样 >0，这时不能领结算
        if (journeyInProgress(data)) return false;
        if (cities.length) return !claimedSettleKeys.has(settleKey(data));
        // 2026-12-12 实测：归家待结算时 settle.cities 可能整段不下发（status=4、没有狗在路上），
        // 这时内容落在 TravelData.field 5（pending）：cities / events / rewards 至少有一段非空。
        // 只按 field 6 判断会漏判 → 页面不显示「领取」、PlaceItem 被 1049003「当前不能调整行囊」拒绝。
        if (hasPendingContent(data)) return !claimedSettleKeys.has(settleKey(data));
        // 两个字段都空：行程序号 >0 且没有狗在路上，按待领处理（保底，实际很少走到）。
        return true;
    }

    function tripDto(data: any) {
        const trip = data?.trip || {};
        const placement = data?.placement || {};
        // field 2 = 每只狗的状态（0 空闲 / 2 旅行中），field 1 = 已解锁的狗
        const states = trip.dog_states || [];
        const traveling = states.find((slot: any) => num(slot.state) === 2);
        const owned = (trip.owned_dogs || []).map((slot: any) => str(slot.dog_id)).filter(Boolean);
        // str(undefined) 是 '0'（真值），不能直接 ||，这里统一过滤掉占位 0
        const pickDog = (value: any) => {
            const text = str(value);
            return text === '0' ? '' : text;
        };
        const dogId = pickDog(traveling?.dog_id) || pickDog(owned[owned.length - 1]) || DEFAULT_DOG_ID;
        const status = num(data?.status) || 0;
        // PlaceItem 回包只给 field 3/4（出发时刻），权威的 5/6（begin/end）要等下一条 GetTravelInfo。
        // 注意 int64String(缺失) 是字符串 '0'，不能用 || 做回退。
        const timeOf = (primary: any, fallback: any): number => {
            const main = Number(str(primary) || 0);
            return main > 0 ? main : Number(str(fallback) || 0);
        };
        const beginTime = timeOf(trip.begin_time, trip.field_3);
        const endTime = timeOf(trip.end_time, trip.field_4);
        const now = getServerTimeSec();
        const remainingSec = endTime > 0 ? Math.max(0, endTime - now) : 0;
        return {
            status,
            /** 归家后「游历结算」待领（ClaimSettle），前端与自动化都用这个判据 */
            settlePending: settleIsPending(data),
            /**
             * 初始行囊（见面礼）是否待领：TravelData.field 10 = {pending=1, items}。
             * 抓包里还没见过这一层（领过之后整段不下发），读到 pending=1 才算待领；
             * 读不到时为 false，前端仍按原按钮 + 自动化进程内标记处理。
             */
            starterPending: num(data?.field_10?.pending) === 1,
            /** 服务端是否真的下发了 field 10：false 表示无法判断，只能走进程内标记兜底 */
            starterKnown: data?.field_10 != null,
            /** 待结算奖励条目数（field 5 的 rewards 展开后计数），用于界面提示「本次有 N 份奖励」 */
            pendingRewards: pendingRaw(data).rewards,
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

    /**
     * 宠物犬显示名。
     *
     * 以前给的是「宠物犬 90002（速度 100）」，界面上一眼看不出是哪只狗在旅行；
     * 配置表 TravelPetDog 里有 name（田园犬/牧羊犬/斑点狗/柯基/护主犬/比熊犬），
     * 直接用真实名字，速度换算成百分比后由前端在卡片上显示「旅行加快 +X%」。
     */
    function dogName(dogId: string) {
        const dog = dogById.get(String(dogId));
        const name = String(dog?.name || '').trim();
        if (name)
            return name;
        return dog ? `宠物犬 ${dogId}` : `宠物犬 ${dogId}`;
    }

    function foodDto(food: any, data: any) {
        const id = str(food.food_id);
        const entry = (data?.foods || []).find((row: any) => str(row.food_id) === id);
        const remaining = (data?.remaining || []).find((row: any) => str(row.id) === id);
        const owned = remaining ? num(remaining.count) : 0;
        const rawShop = food.shop || null;
        // TravelFoodEntry.field 8 = {field_1:4, field_2:旅行等级档位}，实测 1/6/11/16/21；
        // field 14 = {title:"最低等级", value:"30"}（value 是字符串），field 3 = 10000/20 交替，即标价。
        const tier = entry?.tier || {};
        const condition = entry?.condition || {};
        // 标价 / 货币 / goods_id 以 Goods.json（MCGoods.shop_id=3）为准；
        // 协议里的 entry_id 恰好等于 Goods.id，抓包买 30001 用的就是它。
        const shop = rawShop ? {
            goodsId: str(rawShop.goods_id || entry?.entry_id || ''),
            price: Number(rawShop.price) || 0,
            currencyId: String(rawShop.currency_id || ''),
            currency: String(rawShop.currency || ''),
            cond: String(rawShop.cond || ''),
            itemCount: Number(rawShop.item_count) || 1,
            oneBuyCount: Number(rawShop.one_buy_count) || 99,
        } : null;
        const price = Number(shop?.price) || Number(str(entry?.field_3) || 0);
        return {
            ...itemDto({ id: food.food_id, count: owned }),
            name: String(food.name || ''),
            image: String(food.icon || ''),
            rarity: Number(food.rarity) || 0,
            rarityColor: String(food.rarity_color || ''),
            desc: String(food.desc || ''),
            level: Number(food.level) || 1,
            placeMax: Number(food.place_max) || 1,
            // 单份基础时长；出发时按份数线性叠加（实测 2 份宠物香肠 = 8 小时）
            travelMinutes: Number(food.food_traveltime_min) || 0,
            tag: String(food.food_tag || ''),
            effects: String(food.effects || ''),
            unlocked: entry ? num(entry.unlocked) === 1 : false,
            owned,
            /** 解锁所需旅行等级（服务端档位字段，取不到时用配置里的段位值） */
            unlockLevel: Number(str(tier.field_2) || 0) || Number(food.level) || 1,
            unlockTitle: String(condition.title || ''),
            unlockValue: String(condition.value || ''),
            /** 单份售价：0 表示不需购买（服务端标价 10000 金币 / 20 钻石） */
            price,
            currency: String(shop?.currency || ''),
            shop,
        };
    }

    /** 图鉴：把城市顺带当成「已发现」标记的来源，协议里没有显式的城市发现位。 */
    function collectionDto(data: any, owned: Set<string>, cardCount: (id: string) => number, fresh: Set<string>, claimed: Set<number> = new Set()) {
        const cards = uniqueCardIds.map(id => cardDto(id, owned, cardCount(id), fresh.has(id)));
        const ownedCount = cards.filter(card => card.owned).length;
        const rewards = (catalog.collection_rewards || []).map((row: any) => {
            const target = Number(row.target);
            const isClaimed = claimed.has(target);
            return {
                target,
                item: itemDto({ id: row.item_id, count: row.count }),
                // 三态：claimed（已领）> claimable（达标可领）> locked（未达标）。
                // claimed 来自 GetCardBook 回包的 album.claimed，是服务端权威状态。
                state: isClaimed ? 'claimed' : ownedCount >= target ? 'claimable' : 'locked',
            };
        });
        return { total: cards.length, owned: ownedCount, cards, rewards };
    }

    function cityDto(city: any, owned: Set<string>, visited: Set<string>, visitCount = 0) {
        const cards = (city.card_list || []).map((id: any) => cardDto(String(id), owned));
        const name = String(city.name || '');
        return {
            id: str(city.city_id),
            name,
            desc: String(city.desc || ''),
            hidden: !!city.is_lock_hide,
            /**
             * 地图点亮 = 去过这座城，或已经拿到该城的明信片。
             * 「去过」以服务端 GetMap 的到访记录为准（本地日记只读第一页，老城市会漏），
             * 再看明信片，避免只出游没集卡的城一直显示成锁。
             */
            discovered: visited.has(name) || cards.some(card => card.owned),
            /** 到访次数（GetMap 的 visits）；0 = 还没去过 */
            visits: visitCount,
            cards,
            image: String(city.icon || ''),
            position: city.city_pos || { x: 0, y: 0 },
        };
    }

    function inviteDto(row: any) {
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
            /**
             * 已向该好友发出邀请、对方还没处理（TravelInvite.field 2 = 1）。
             * 抓包实测：SendInvite 成功后该行新增 field 2=1 而 state 仍是 1，所以「待响应」只能看这个字段。
             */
            pending: num(row?.pending) === 1,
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
    function receivedDto(row: any): any {
        const now = getServerTimeSec();
        // field 1 是对方行程号 trip（结伴 PlaceItem.field 5 回填）；field 8 才是状态位 state。
        const trip = num(row?.state) || 0;
        const state = num(row?.field_8) || 0;
        return {
            uid: str(row?.uid),
            nickname: String(row?.nickname || ''),
            avatar: String(row?.avatar || ''),
            level: 0,
            trip,
            state,
            durationSec: num(row?.duration_sec) || 0,
            durationMin: num(row?.duration_min) || 0,
            inviteCode: String(row?.invite_code || ''),
            beginTime: 0,
            endTime: 0,
            elapsedSec: num(row?.field_6) || 0,
            remainingSec: 0,
            invitedAt: now,
            gifts: [],
        };
    }

    async function readInfo() {
        /**
         * 请求必须是空消息（0 字节）。
         *
         * 协议表（travelpb.proto 顶部抓包记录）写明 GetTravelInfo 的签名是「空 -> {1: TravelData}」，
         * 抓包里请求体就是 0 字节。旧实现没有 GetTravelInfoRequest 类型，
         * 直接拿回包类型 GetTravelInfoReply 来编码请求，于是发出去的是
         * field 1 = TravelData{}（空嵌套 message，编码后 0x0A 0x00 两字节）。
         * 服务端解析这个非法请求后不返回错误码、也不回包，表现为请求一直挂着直到超时：
         * 日志里 GetTravelInfo 累计 67 次「发出后无回包」，且从没有过一次成功记录，
         * 旅行面板因此卡在「活动服务响应超时」进不去。
         * 同一批接口里 GetMap 用的是正确的空请求类型 GetMapRequest，所以它能秒回。
         */
        const reply = await rpc('GetTravelInfo', 'TravelGetTravelInfoRequest', 'TravelGetTravelInfoReply');
        const data = plainReply(reply);
        if (!data) fail('服务端未返回旅行状态');
        // 服务端给出「已领」特征时记下结算单，后续回包丢标记也不会再判待领。
        noteSettleState(data);
        return data;
    }

    /**
     * 邀请列表缓存。
     *
     * travelService 是模块级单例，但每个账号跑在独立的 worker 线程里（各自一份模块实例），
     * 所以这份缓存天然是**按账号隔离**的，不需要再拼账号键。
     */
    let invitesCache: { at: number; value: { sent: any[]; received: any[]; degraded: boolean } } | null = null;
    /** 同一时刻只允许一个邀请列表请求在途：并发读会把服务端推进惩罚状态。 */
    let invitesInFlight: Promise<{ sent: any[]; received: any[]; degraded: boolean }> | null = null;

    /** 发/接受邀请后名单变了，立刻作废缓存，让下一次读拿到权威结果。 */
    function invalidateInvitesCache(): void {
        invitesCache = null;
    }

    async function readInvites() {
    /**
     * 读邀请列表要串行，失败后按 800 / 1600 / 3200ms 退避重试（本地补丁）。
     *
     * 实测（2026-12-12 本地日志）：刚发完邀请紧接着刷新面板，服务端整段回
     * `code=1000032 网络繁忙，请稍候再试。`，面板就显示「好友 0」，
     * 隔两秒手工刷新又全回来 —— 网关对同一账号紧邻请求限流。
     * 更糟的是旧实现用 Promise.allSettled 把失败静默当成空数组，界面就成了「好友消失」。
     *
     * 2026-12-19 复测：ListSentInvites 对同账号有约 5 秒冷却窗口，
     * 窗口内发请求必回 1000032，退避阶梯会把总耗时拉到 2.6s 甚至 5.9s。
     * 所以这里先走缓存（TTL 见 INVITES_CACHE_TTL_MS）：只有缓存不在时才真正发 RPC，
     * 而 TTL(6s) > 冷却窗口(5s) ⇒ 发出去的 RPC 必然落在窗口之外，读到的都是秒回。
     */
        const ttl = Number.isFinite(deps?.invitesCacheTtlMs) ? Number(deps.invitesCacheTtlMs) : INVITES_CACHE_TTL_MS;
        if (ttl > 0 && invitesCache && Date.now() - invitesCache.at < ttl) {
            // 命中缓存：仍在服务端冷却窗口内，别再发 RPC。
            for (const row of invitesCache.value.sent) rememberFriendName(row.uid, row.nickname);
            for (const row of invitesCache.value.received) rememberFriendName(row.uid, row.nickname);
            return {
                sent: invitesCache.value.sent.slice(),
                received: invitesCache.value.received.slice(),
                degraded: invitesCache.value.degraded,
            };
        }
        // 已有请求在途就复用它，不要并排再发一次。
        if (invitesInFlight) return invitesInFlight;
        const task = fetchInvites();
        invitesInFlight = task;
        try {
            const value = await task;
            // 降级结果（名单没读到）不进缓存：它本身就是空名单，
            // 缓存下来会把「好友消失」扩散到 TTL 内的后续读取。原语义是
            // 「前端保留上一次名单」，所以宁可下次重试也不要缓存空名单。
            if (!value.degraded) invitesCache = { at: Date.now(), value };
            return value;
        } finally {
            invitesInFlight = null;
        }
    }

    async function fetchInvites() {
        const request = async (method: string, type: string) => {
            let lastError: any = null;
            // 测试可注入 delays=[0,0,0,0] 免等待；生产走 800 / 1600 / 3200ms 退避。
            const delays = Array.isArray(deps?.invitesRetryDelays) ? deps.invitesRetryDelays : INVITES_RETRY_DELAYS;
            for (let attempt = 0; attempt < delays.length; attempt++) {
                const delay = delays[attempt];
                if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
                try {
                    return await rpc(method, type, type, {}, false, true);
                } catch (error: any) {
                    lastError = error;
                    // 503 / 网络繁忙这类限流才值得重试，参数类错误重试也不会变。
                    if (!/1000032|网络繁忙|busy|timeout|超时/i.test(String(error?.message || '')))
                        throw error;
                }
            }
            throw lastError;
        };
        let degraded = false;
        let sentReply: any = null;
        let receivedReply: any = null;
        // 串行发：网关对同一账号的并发读取很敏感，两个列表一起发会互相挤掉。
        try { sentReply = await request('ListSentInvites', 'TravelListSentInvitesReply'); }
        catch { degraded = true; }
        try { receivedReply = await request('ListReceivedInvites', 'TravelListReceivedInvitesReply'); }
        catch { degraded = true; }
        // 注意两份回包结构不同：sent 是 {friend, state, begin, end}，received 是扁平字段。
        const sentList = (sentReply?.invites || []).map(inviteDto);
        const receivedList = (receivedReply?.invites || []).map(receivedDto);
        // 顺手把昵称记进缓存：明信片选人面板只有 uid，全靠这里补名字。
        for (const row of sentList) rememberFriendName(row.uid, row.nickname);
        for (const row of receivedList) rememberFriendName(row.uid, row.nickname);
        // 可邀请的排前面，已同行次之，好友旅行中的垫底（与客户端列表顺序一致）
        const rank: Record<number, number> = {
            [FRIEND_STATE.INVITABLE]: 0,
            [FRIEND_STATE.COMPANION]: 1,
            [FRIEND_STATE.TRAVELING]: 2,
            [FRIEND_STATE.FATIGUED]: 3,
        };
        sentList.sort((a: any, b: any) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
        // degraded=true 表示这次有列表没读到：前端据此保留上一次的名单，不把空当权威。
        // 网关限流会连续多轮触发，同一进程内 5 分钟只记一条，避免真实问题被刷屏的 warn 淹没。
        if (degraded) {
            const nowMs = Date.now();
            if (nowMs - lastInvitesDegradedLogAt >= INVITES_DEGRADED_LOG_GAP_MS) {
                lastInvitesDegradedLogAt = nowMs;
                logWarn('活动', '同游邀请列表读取降级：网关限流，已保留上次名单', {
                    module: 'activity', event: '宠物旅行邀请列表', result: 'degraded',
                });
            }
        }
        return { sent: sentList, received: receivedList, degraded };
    }

    /** 面板分区刷新：trip 只读行程相关数据，memory 只读明信片/日记相关数据。 */
    async function buildTravelActivity(section: 'all' | 'trip' | 'memory') {
        const needTrip = section !== 'memory';
        const needMemory = section !== 'trip';
        /**
         * 文创藏品实时状态（CollectionService.GetCollections）。
         *
         * 2026-12-19 排障定位：这段原本是在 Promise.all 之前就把请求发出去的
         * （096a7261「完善牧场培育、装扮与闪耀图鉴」引入，2026-12-18 22:16）。
         * 后果是 memory / full 分区必然有**两个读请求同时在途**：
         * 先发的 GetCollections，和 batch 里第一个 travel 请求（GetTravelInfo）。
         * 实测同一时刻两条都挂了 18 秒、互相都收不到回包，而同窗口连接回包 14 个
         * （连接本身是活的）；trip 分区因为 needMemory=false 不发这个请求，所以能秒回。
         * 官方小程序没问题，是因为它按页面需要逐个发，不会同时挤两个。
         *
         * 现在改成放进下面的 batch 里串行执行，读请求严格一条一条来。
         */
        const readCollectionsLive = async () => {
            if (!needMemory) return null;
            let lastError: any = null;
            // 藏品激活后会从背包消耗，读不到实时状态就会把已点亮的文创藏品误判成未收集；
            // 这里串行放在主 batch 之后并重试一次，避免与 GetTravelInfo/GetTravelMap 挤在一起超时。
            for (let attempt = 0; attempt < 2; attempt += 1) {
                try {
                    const snapshot = await require('../collections').getCollectionsSnapshot();
                    if (snapshot) return snapshot;
                } catch (cause: any) {
                    lastError = cause;
                }
            }
            logWarn('活动', `文创藏品实时状态读取失败，回退背包计数：${lastError?.message || lastError}`, { module: 'activity-center' });
            return null;
        };
        /**
         * 分批并发，而不是 Promise.all 一次全发。
         *
         * 网关（utils/request-priority.ts）给业务流量总共只留 MAX_BUSINESS_IN_FLIGHT = 3 个在途槽位，
         * 且请求超时是「从入队那一刻」开始计的。旧实现一次 Promise.all 发 8 个读请求，
         * 后 5 个只能排队，而每批前面的好友/农场后台任务也在抢这 3 个槽位，
         * 于是旅行面板的请求在队列里排到 10 秒超时才轮到 —— 表现为「活动服务响应超时，进不去」。
         * 实测对照（同一账号、间隔 5 秒）：
         *   1 个并发（map）→ 0.08 秒成功
         *   3 个并发（trip）→ 成功
         *   7 个并发（memory）→ 10 秒超时
         * 官方小程序正常，是因为它按页面需要逐个发，不会一次挤 7 个请求。
         *
         * 这里改成每批最多 3 个（卡在网关在途上限内），批次之间串行。
         * 主状态（readInfo）失败仍然抛错，跟旧行为一致；
         * 其余次要读项失败只降级成空值，不再让整个面板打不开。
         */
        type TravelReadTask<T> = { run: () => Promise<T>; fallback: T; required?: boolean };
        const batch = async <T>(tasks: TravelReadTask<T>[]): Promise<T[]> => {
            const results: T[] = [];
            for (let i = 0; i < tasks.length; i += TRAVEL_READ_BATCH_SIZE) {
                const slice = tasks.slice(i, i + TRAVEL_READ_BATCH_SIZE);
                const settled = await Promise.all(slice.map(async (task) => {
                    try {
                        return { ok: true as const, value: await task.run() };
                    } catch (cause: any) {
                        return { ok: false as const, cause, task };
                    }
                }));
                for (const item of settled) {
                    if (item.ok) {
                        results.push(item.value);
                        continue;
                    }
                    if (item.task.required) throw item.cause;
                    logWarn('活动', `旅行面板读取项失败，已降级：${item.cause?.message || item.cause}`, {
                        module: 'activity-center', event: '宠物旅行面板', result: 'degraded',
                    });
                    results.push(item.task.fallback);
                }
            }
            return results;
        };
        const EMPTY_BOOK: { owned: Set<string>; counts: Map<string, number>; fresh: Set<string>; claimed: Set<number> } =
            { owned: new Set<string>(), counts: new Map<string, number>(), fresh: new Set<string>(), claimed: new Set<number>() };
        const [data, bagItems, guardDogId, cardQuota, diaries, bookOwned, travelMap] = await batch([
            { run: () => readInfo(), fallback: null as any, required: true },
            { run: () => readBagItems(), fallback: [] as any[] },
            { run: needTrip ? () => readGuardDogId() : async () => '', fallback: '' },
            { run: needMemory ? () => readCardQuota() : async () => null, fallback: null },
            { run: needMemory ? () => readDiaries() : async () => [], fallback: [] as any[] },
            { run: needMemory ? () => readCardBookOwned() : async () => EMPTY_BOOK, fallback: EMPTY_BOOK },
            { run: needMemory ? () => getTravelMap() : async () => ({ ok: true, cities: [] as any[] }), fallback: { ok: true, cities: [] as any[] } },
        ]);
        const collectionSnapshot = await readCollectionsLive();
        const liveCollections = new Map<string, any>();
        for (const series of collectionSnapshot?.series || []) {
            for (const item of series.items || []) {
                const starLevel = Number(item.starLevel || 0);
                liveCollections.set(String(item.id), { ...item, count: Number(item.ownCount || 0), owned: Boolean(item.activated) || starLevel > 0 || Number(item.ownCount || 0) > 0 });
            }
        }
        // 背包与卡册取并集：卡册是权威来源，背包对已落袋的道具再做一层兜底。
        const owned: Set<string> = ownedCardIds(bagItems as any[]);
        for (const id of bookOwned.owned)
            owned.add(id);
        const counts = countById(bagItems);
        // 卡册的持有张数优先（赠卡/求卡要判「我有没有重复卡」），背包数量兜底。
        const cardCount = (id: string) => {
            const fromBook = bookOwned.counts.get(id);
            return fromBook != null ? fromBook : (counts.get(id) || 0);
        };
        // 明信片分区不读邀请列表：邀请查询要串行发两个 RPC，紧跟其它请求实测会撞 1000032。
        const invites = needTrip
            ? await readInvites()
            : { sent: [], received: [], degraded: false };
        const now = getServerTimeSec();
        const trip = tripDto(data);
        /** 日记里出现过的城市 + 服务端地图里到访过的城市 = 地图上要点亮的城 */
        const visitedCities = new Set<string>((diaries as any[]).map((row: any) => row.city).filter(Boolean));
        const visitCountById = new Map<string, number>();
        for (const row of travelMap.cities || []) {
            const name = String(cityById.get(str(row.id))?.name || '');
            if (name) visitedCities.add(name);
            visitCountById.set(str(row.id), num(row.visits));
        }
        // 已解锁的宠物犬与各自状态：协议只在 trip 里下发这两份列表
        const ownedDogIds = new Set((data?.trip?.owned_dogs || []).map((slot: any) => str(slot.dog_id)));
        const dogStateMap = new Map((data?.trip?.dog_states || []).map((slot: any) => [str(slot.dog_id), num(slot.state)]));
        /**
         * trip.owned_dogs 的 field 2 是**休息结束时间戳**（不是 state）。
         * 2026-12-11 xin2.har：{90031, 1796998839} 配 state=3，正好对应界面「剩余 3时55分29秒」。
         */
        const restEndMap = new Map<string, number>(
            (data?.trip?.owned_dogs || []).map((slot: any) => [str(slot.dog_id), Number(str(slot.state) || 0)] as [string, number]),
        );
        /**
         * 同行好友：只认 GetTravelInfo 实时下发的 TravelData.field 11
         * （repeated {uid,nickname,avatar,flag}，2026-12-11「信.har」实测 {1:1224669173, 2:"非仙", 3:头像, 4:1}）。
         * 它是**当前行程**的同行名单且双向生效（你邀请被接受 / 别人邀请你被接受都会进这里）：
         * 同一次行程中途从空 {4:1} 变成 {非仙,…}（h1 ts 1796972388 → xin1 ts 1796983110）。
         * 不能拿 ListSentInvites 的 state=6 行兜底——那是好友列表里的持久结伴标记，
         * 单人出行时会把历史结伴好友误展示成本次同行者（2026-12-12 用户实测踩坑）。
         */
        const companions = (data?.companions || [])
            .map((row: any) => ({
                uid: str(row.uid),
                nickname: String(row.nickname || ''),
                avatar: String(row.avatar || ''),
            }))
            .filter((row: any) => row.uid && row.uid !== '0');
        for (const row of companions) rememberFriendName(row.uid, row.nickname);
        const companionCount = companions.length;
        // 宠物游历等级：basic.field 1 = 等级、field 2 = 当前等级内的经验（结算 259 经验后 1→2、余 59）。
        const level = Math.max(1, num(data?.basic?.level) || 1);
        const exp = Math.max(0, num(data?.basic?.exp) || 0);
        const nextLevel = levelRows.find((row: any) => Number(row.level) === level);
        const nextLevelExp = nextLevel ? Number(nextLevel.exp) || 0 : 0;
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
            /** 游历结算待领（TravelData.field 6 结算单，页面「领取」按钮与自动化共用） */
            settlePending: settleIsPending(data),