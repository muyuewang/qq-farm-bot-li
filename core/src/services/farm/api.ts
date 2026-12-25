export {};
/**
 * 低级农场 API - protobuf 请求、商店、铲除
 */

const protobuf = require('protobufjs');
const { sendMsgAsync, getUserState, networkEvents } = require('../../utils/network');
const { types } = require('../../utils/proto');
const { toLong, toNum, sleep, randomDelay, log, logWarn } = require('../../utils/utils');

// 操作限制更新回调 (由 friend.js 设置)
let onOperationLimitsUpdate: ((limits: any) => void) | null = null;
function setOperationLimitsCallback(callback: (limits: any) => void): void {
    onOperationLimitsUpdate = callback;
}

/**
 * 通用植物操作请求
 */
async function sendPlantRequest(
    RequestType: any,
    ReplyType: any,
    method: string,
    landIds: number[],
    hostGid: number | string,
): Promise<any> {
    const body = RequestType.encode(RequestType.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body);
    return ReplyType.decode(replyBody);
}

function decodeChangedLands(replyType: any, body: Uint8Array): any {
    const reply = replyType.decode(body);
    if (reply.land?.length) networkEvents.emit('ownFarmLandsUpdated', reply.land);
    return reply;
}

async function getAllLands(): Promise<any> {
    const forecast = require('../level-forecast');
    const revision = forecast.getLandForecastRevision();
    const body = types.AllLandsRequest.encode(types.AllLandsRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'AllLands', body);
    const reply = types.AllLandsReply.decode(replyBody);
    forecast.rememberLandForecast(reply.lands, getUserState(), revision);
    networkEvents.emit('ownFarmLandsUpdated', reply.lands, true);
    // 更新操作限制
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}

/**
 * 自家收获。
 *
 * 关联了收获联动的小号不能直接收成熟作物：必须先被大号偷过，才能拿到
 * 「被偷补偿」。所以这里先过一道安全过滤：
 *   - 有联动关系 → 只放行「已拿到大号偷取回执、且服务端 stealers 里确实有大号」的地块；
 *   - 关联收获必须用 is_all=false，否则包里有一块没被偷的地就整包失败；
 *   - 收获完再回读一次地块，确认作物确实变了或地空了，才算收成。
 */
async function harvest(landIds: number[], isAll = true): Promise<any> {
    const state = getUserState();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    let selection: any = { ids: landIds, linked: false, crops: {} as Record<number, string> };
    if (accountId) {
        const linkedHarvest = require('../linked-harvest').linkedHarvest;
        const { getCurrentPhase } = require('./land-analysis');
        const { PlantPhase } = require('../../config/config');
        selection = await linkedHarvest.select(
            accountId,
            state.gid,
            landIds,
            getAllLands,
            (plant: any) => getCurrentPhase(plant?.phases, false, '', Number(plant?.id) || 0)?.phase === PlantPhase.MATURE,
            log,
            (reason: string, waitingIds: number[]) => log('收获', `关联收获等待被拦截：${reason}`, {
                module: 'farm', event: '关联收获', result: 'blocked', landIds: waitingIds,
            }),
        );
    }
    const ids = Array.isArray(selection?.ids) ? selection.ids : [];
    if (!ids.length) {
        // 关联小号在拿到大号回执前不能收菜：直接返回空回包，不发请求。
        // 只有确实存在「成熟且待回执」的地块才算等待；没有可收作物时不记假告警，
        // 否则面板里明明 0 块可收，日志却一直刷「等待大号确认」，误导排障。
        if (selection?.linked && Array.isArray(selection.waitingIds) && selection.waitingIds.length) {
            log('收获', `关联收获等待大号偷取确认，本次不收获（${selection.waitingIds.length} 块）`, {
                module: 'farm', event: '关联收获', result: 'waiting', landIds: selection.waitingIds,
            });
        }
        return { land: [], items: [] };
    }
    // 关联收获必须逐块指定，不能用整包 is_all：包里只要有一块没被偷的地，
    // 服务端就会整包判失败（code=1001040 果实被人摘走）。
    const useIsAll = selection?.linked ? false : isAll;
    const body = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: ids,
        host_gid: toLong(state.gid),
        is_all: useIsAll,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Harvest', body);
    const reply = decodeChangedLands(types.HarvestReply, replyBody);
    if (!selection?.linked) return reply;
    const confirmed = await verifyLinkedHarvest(reply, selection);
    reply.linkedHarvestLandIds = confirmed;
    try {
        require('../linked-harvest').linkedHarvest.clearConfirmed(confirmed);
    } catch { /* 清理失败不影响本次收获结果 */ }
    return reply;
}

/**
 * 关联收获的回包校验：读回地块，确认作物确实换了一季 / 换了种 / 枯了 / 地空了。
 * 确认不了就不算收成 —— 小号宁可下一轮再来，也不能把没偷到的菜当收成记上。
 *
 * @param reply     收获回包
 * @param selection 本次收获的过滤结果（ids + crops 作物证据）
 * @param readLands 回读地块的函数（可注入，便于测试）
 */
async function verifyLinkedHarvest(reply: any, selection: any, readLands?: () => Promise<any>): Promise<number[]> {
    const wanted = new Set((selection.ids || []).map(Number));
    const crops: Record<string, string> = selection.crops || {};
    const confirmed = new Set<number>();
    const { cropStamp } = require('../linked-harvest');
    const { getCurrentPhase } = require('./land-analysis');
    const { PlantPhase } = require('../../config/config');

    const check = (lands: any[], full: boolean): void => {
        for (const land of lands || []) {
            const id = Number(land?.id);
            if (!wanted.has(id) || confirmed.has(id)) continue;
            const stamp = String(crops[id] ?? crops[String(id)] ?? '');
            if (!stamp) continue;
            const plant = land?.plant;
            if (!plant) {
                // 增量回包可能不带 plant；全量快照里地块空 = 收成了。
                if (full && land?.unlocked && !Number(land?.master_land_id)) confirmed.add(id);
                continue;
            }
            const phase = getCurrentPhase(plant.phases, false, '', Number(plant.id) || 0)?.phase;
            if (phase === PlantPhase.DEAD) {
                confirmed.add(id);
                continue;
            }
            if (!cropStamp(plant)) continue;
            if (!(phase >= PlantPhase.SEED && phase <= PlantPhase.MATURE)) continue;
            const [previousPlant, previousSeason, previousStart] = stamp.split('/');
            const changedCrop = String(plant.id) !== previousPlant;
            const changedSeason = Number(plant.season) > 0 && Number(previousSeason) > 0
                && String(plant.season) !== previousSeason;
            // 只是时间戳变了、作物和季次都没变 —— 说明还是那一季，不能算收成。
            const startedGrowing = phase < PlantPhase.MATURE
                && String(plant.phases?.[0]?.begin_time) !== previousStart;
            if (changedCrop || changedSeason || startedGrowing) confirmed.add(id);
        }
    };

    check(reply?.land, false);
    if (confirmed.size < wanted.size) {
        try {
            const snapshot = readLands ? await readLands() : await getAllLands();
            check(snapshot?.lands, true);
        } catch { /* 回读失败就按回包证据算 */ }
    }
    return [...confirmed];
}

async function waterLand(landIds: number[]): Promise<any> {
    const state = getUserState();
    return sendPlantRequest(types.WaterLandRequest, types.WaterLandReply, 'WaterLand', landIds, state.gid);
}

async function farming(landIds: number[], socialEventItemIds: Array<number | string> = []): Promise<any> {
    const state = getUserState();
    const body = encodeOwnFarmingRequest(landIds, state.gid, socialEventItemIds);
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Farming', body);
    return decodeChangedLands(types.FarmingReply, replyBody);
}

/**
 * 自家单点/一键务农。官方抓包会显式编码两个值为 0 的场景字段；不能依赖 proto3 默认省略。
 * 青蛙使坏瓶属于农场级社交事件，存在时还会以 packed int64 写入 field 5。
 * 好友帮助务农使用 field_4=2，由 friend/api.ts 单独编码。
 */
function encodeOwnFarmingRequest(
    landIds: number[],
    hostGid: number | string,
    socialEventItemIds: Array<number | string> = [],
): Uint8Array {
    const normalizedSocialEventItemIds = [...new Set(
        (Array.isArray(socialEventItemIds) ? socialEventItemIds : [])
            .map((value: number | string) => toNum(value))
            .filter((value: number) => value > 0),
    )];
    return types.FarmingRequest.encode(types.FarmingRequest.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
        field_3: 0,
        field_4: 0,
        social_event_item_ids: normalizedSocialEventItemIds.map((value: number) => toLong(value)),
    })).finish();
}

// 普通肥料 ID
const NORMAL_FERTILIZER_ID: number = 1011;
// 有机肥料 ID
const ORGANIC_FERTILIZER_ID: number = 1012;
const MAX_ORGANIC_FERTILIZE_OPERATIONS: number = 240;
const MAX_ORGANIC_FERTILIZE_ROUNDS: number = 20;

// 容器为空时服务端对每一块地都回 1000019「容器不足」，而地块侧的数据完全看不出差别：
// 补肥每 30~60 秒就会重新"检测到 N 块地仍可施"，撞一次失败再撞下一次。记住这个结论一段时间，
// 期间不再发这类写请求；施成功任一块地、或到期后重新试探（购肥成功通常在 TTL 之内就会发生）。
const FERTILIZER_EMPTY_CODE: number = 1000019;
const FERTILIZER_EMPTY_TTL_MS: number = 5 * 60 * 1000;
const fertilizerEmptyUntil: Map<number, number> = new Map();

function isFertilizerEmptyError(error: any): boolean {
    return getGatewayErrorCode(error) === FERTILIZER_EMPTY_CODE
        && /容器不足|容器为空/.test(String(error && error.message ? error.message : ''));
}

function markFertilizerContainerEmpty(fertilizerId: number): void {
    fertilizerEmptyUntil.set(toNum(fertilizerId), Date.now() + FERTILIZER_EMPTY_TTL_MS);
}

function clearFertilizerContainerEmpty(fertilizerId: number): void {
    fertilizerEmptyUntil.delete(toNum(fertilizerId));
}

function isFertilizerContainerEmpty(fertilizerId: number): boolean {
    const key: number = toNum(fertilizerId);
    const until: number = fertilizerEmptyUntil.get(key) || 0;
    if (!until) return false;
    if (Date.now() >= until) {
        fertilizerEmptyUntil.delete(key);
        return false;
    }
    return true;
}

async function fertilizeOne(landId: number, fertilizerId: number = NORMAL_FERTILIZER_ID): Promise<any> {
    return fertilizeBatch([landId], fertilizerId);
}

// 官方一键施肥：一条请求提交多个地块，每个地块只施一次。
async function fertilizeBatch(landIds: number[], fertilizerId: number): Promise<any> {
    const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
        land_ids: landIds.map((landId: number) => toLong(landId)),
        fertilizer_id: toLong(fertilizerId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
    const reply = decodeChangedLands(types.FertilizeReply, replyBody);
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}

function getGatewayErrorCode(error: any): number {
    const fromField = toNum(error?.code ?? error?.errorCode ?? error?.error_code);
    if (fromField > 0) return fromField;
    const match = String(error?.message || '').match(/\bcode=(\d+)\b/i);
    return match ? toNum(match[1]) : 0;
}

function isSkippableFertilizeLandError(error: any): boolean {
    const code = getGatewayErrorCode(error);
    return code === 1001024 || code === 1001025;
}

/**
 * 自动施肥保留逐块执行方式；手动一键施肥使用 fertilizeBatch。
 * 游戏中拖动施肥间隔很短，这里用 50ms
 */
async function fertilize(landIds: number[], fertilizerId: number = NORMAL_FERTILIZER_ID, propagateErrors: boolean = false): Promise<number> {
    let successCount: number = 0;
    for (const landId of landIds) {
        try {
            const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
                land_ids: [toLong(landId)],
                fertilizer_id: toLong(fertilizerId),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
            decodeChangedLands(types.FertilizeReply, replyBody);
            successCount++;
            clearFertilizerContainerEmpty(fertilizerId);
        } catch (error) {
            if (isSkippableFertilizeLandError(error)) {
                log('施肥', `第 ${landId} 块地当前不能施肥，已跳过`, {
                    module: 'farm',
                    event: '施肥',
                    result: 'skip',
                    landId,
                    code: getGatewayErrorCode(error),
                });
            } else if (isFertilizerEmptyError(error)) {
                markFertilizerContainerEmpty(fertilizerId);
                if (propagateErrors) throw error;
                break;
            } else if (propagateErrors) {
                throw error;
            } else {
                break;
            }
        }
        if (landIds.length > 1) await sleep(50);  // 50ms 间隔
    }
    return successCount;
}

/**
 * 自动施肥批量模式：一次请求提交全部地块，返回实际生效地块数。
 * 保留容器为空的 latch 与错误传播语义，与逐块 fertilize() 对齐。
 */
async function fertilizeBatchAuto(
    landIds: number[],
    fertilizerId: number = NORMAL_FERTILIZER_ID,
    propagateErrors: boolean = false,
): Promise<number> {
    if (!Array.isArray(landIds) || landIds.length === 0) return 0;
    try {
        const reply = await fertilizeBatch(landIds, fertilizerId);
        const updated = new Set<number>((Array.isArray(reply?.land) ? reply.land : []).map(land => toNum(land?.id)));
        const count = landIds.filter(landId => updated.has(landId)).length;
        if (count > 0) clearFertilizerContainerEmpty(fertilizerId);
        return count;
    } catch (error) {
        if (isFertilizerEmptyError(error)) {
            markFertilizerContainerEmpty(fertilizerId);
            if (propagateErrors) throw error;
        } else if (isSkippableFertilizeLandError(error)) {
            log('施肥', `批量施肥：地块当前不能施肥，已跳过`, {
                module: 'farm', event: '施肥', result: 'skip', code: getGatewayErrorCode(error),
            });
        } else if (propagateErrors) {
            throw error;
        }
        return 0;
    }
}

/**
 * 有机肥循环施肥:
 * 按地块顺序循环施肥，失败或达到单次操作上限时停止。
 */
async function fertilizeOrganicLoop(landIds: number[] | any[], propagateErrors: boolean = false): Promise<number> {
    const ids: number[] = (Array.isArray(landIds) ? landIds : []).filter(Boolean);
    if (ids.length === 0) return 0;

    let successCount: number = 0;
    let idx: number = 0;
    const operationLimit = Math.min(
        MAX_ORGANIC_FERTILIZE_OPERATIONS,
        ids.length * MAX_ORGANIC_FERTILIZE_ROUNDS,
    );

    while (successCount < operationLimit) {
        const landId = ids[idx];
        try {
            const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
                land_ids: [toLong(landId)],
                fertilizer_id: toLong(ORGANIC_FERTILIZER_ID),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
            decodeChangedLands(types.FertilizeReply, replyBody);
            successCount++;
        } catch (error) {
            // 常见是有机肥耗尽，按需求直接停止
            if (propagateErrors) throw error;
            break;
        }

        idx = (idx + 1) % ids.length;
        await randomDelay(1000, 1500);
    }

    if (successCount >= operationLimit) {
        logWarn('施肥', `有机肥循环达到单次上限 ${operationLimit}，已停止继续请求`);
    }

    return successCount;
}

async function removePlant(landIds: number[]): Promise<any> {
    const body = types.RemovePlantRequest.encode(types.RemovePlantRequest.create({
        land_ids: landIds.map(id => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'RemovePlant', body);
    return decodeChangedLands(types.RemovePlantReply, replyBody);
}

async function upgradeLand(landId: number): Promise<any> {
    const body = types.UpgradeLandRequest.encode(types.UpgradeLandRequest.create({
        land_id: toLong(landId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UpgradeLand', body);
    return types.UpgradeLandReply.decode(replyBody);
}

async function unlockLand(landId: number, doShared: boolean = false): Promise<any> {
    const body = types.UnlockLandRequest.encode(types.UnlockLandRequest.create({
        land_id: toLong(landId),
        do_shared: !!doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UnlockLand', body);
    return types.UnlockLandReply.decode(replyBody);
}

// ============ 商店 API ============

async function getShopInfo(shopId: number): Promise<any> {
    const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(shopId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body);
    return types.ShopInfoReply.decode(replyBody);
}

async function buyGoods(goodsId: number, num: number, price: number): Promise<any> {
    const body = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
        goods_id: toLong(goodsId),
        num: toLong(num),
        price: toLong(price),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'BuyGoods', body);
    return types.BuyGoodsReply.decode(replyBody);
}

// ============ 变异图鉴 ============

async function readMutantBook(): Promise<void> {
    const body: Uint8Array = types.ReadMutantBookRequest.encode(types.ReadMutantBookRequest.create({})).finish();
    await sendMsgAsync('gamepb.mutantpb.MutantService', 'ReadMutantBook', body);
}

// ============ 种植编码 ============

function encodePlantRequest(seedId: number | string, landIds: number[]): Uint8Array {
    const writer = protobuf.Writer.create();
    const itemWriter = writer.uint32(18).fork();
    itemWriter.uint32(8).int64(seedId);
    const idsWriter = itemWriter.uint32(18).fork();
    for (const id of landIds) {
        idsWriter.int64(id);
    }
    idsWriter.ldelim();
    itemWriter.ldelim();
    return writer.finish();
}

module.exports = {
    decodeChangedLands,
    setOperationLimitsCallback,
    sendPlantRequest,
    getAllLands,
    harvest,
    waterLand,
    farming,
    encodeOwnFarmingRequest,
    fertilizeOne,
    fertilizeBatch,
    fertilize,
    fertilizeBatchAuto,
    isSkippableFertilizeLandError,
    fertilizeOrganicLoop,
    isFertilizerContainerEmpty,
    NORMAL_FERTILIZER_ID,
    ORGANIC_FERTILIZER_ID,
    removePlant,
    upgradeLand,
    unlockLand,
    getShopInfo,
    buyGoods,
    encodePlantRequest,
    readMutantBook,
};
