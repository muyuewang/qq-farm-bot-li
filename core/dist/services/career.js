"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, logWarn } = require('../utils/utils');
async function getCareerInfo(gid, globalSceneId) {
    const numericGid = toNum(gid);
    if (!numericGid)
        throw new Error('缺少有效的角色 GID');
    const request = { gid: toLong(numericGid) };
    if (globalSceneId > 0)
        request.global_scene_id = toNum(globalSceneId);
    const body = types.CareerInfoGetRequest.encode(types.CareerInfoGetRequest.create(request)).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.careerpb.CareerService', 'CareerInfoGet', body);
    const reply = types.CareerInfoGetReply.toObject(types.CareerInfoGetReply.decode(replyBody), { longs: Number, defaults: true });
    const ranch = reply.ranch;
    return {
        gid: toNum(reply.gid) || numericGid,
        harvest: toNum(reply.total_harvested ?? reply.total_harvest_count),
        steal: toNum(reply.total_stolen ?? reply.total_steal_count),
        level: toNum(reply.level),
        name: String(reply.name || ''),
        ranch: ranch ? {
            harvest: toNum(ranch.total_harvested),
            mature: toNum(ranch.total_produced),
            steal: toNum(ranch.total_stolen),
            products: (ranch.harvested_items || []).map((item) => ({ id: toNum(item.id), count: toNum(item.count) })),
        } : null,
    };
}
async function getCareerInfoOrNull(gid, propagateErrors = false, globalSceneId) {
    try {
        return await getCareerInfo(gid, globalSceneId);
    }
    catch (error) {
        if (propagateErrors)
            throw error;
        logWarn('生涯', `查询失败: ${error && error.message ? error.message : error}`);
        return null;
    }
}
/** 餐厅生涯（scene=3），返回官方 RestaurantCareerInfo 原始结构。 */
async function getRestaurantCareerInfo(gid) {
    const numericGid = toNum(gid);
    if (!numericGid)
        throw new Error('缺少有效的角色 GID');
    const body = types.CareerInfoGetRequest.encode(types.CareerInfoGetRequest.create({
        gid: toLong(numericGid),
        global_scene_id: 3,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.careerpb.CareerService', 'CareerInfoGet', body);
    const reply = types.CareerInfoGetReply.toObject(types.CareerInfoGetReply.decode(replyBody), { longs: Number, defaults: true });
    const rst = reply.restaurant || {};
    const dishes = (list) => (Array.isArray(list) ? list : [])
        .map((item) => ({ id: toNum(item.id), count: toNum(item.count) }))
        .filter((item) => item.id > 0 && item.count > 0);
    return {
        name: String(rst.name || reply.name || ''),
        level: toNum(rst.level),
        exp: toNum(rst.exp),
        cuisineId: toNum(rst.cuisine_id),
        decorLevel: toNum(rst.decor_level),
        decorScore: toNum(rst.decor_score),
        nextDecorLevelScore: toNum(rst.next_decor_level_score),
        totalSold: toNum(rst.total_sold),
        totalMainSold: toNum(rst.total_main_sold),
        totalSideSold: toNum(rst.total_side_sold),
        freeloadCount: toNum(rst.freeload_count),
        receivedFlowerCount: toNum(rst.received_flower_count),
        soldDishes: dishes(rst.sold_dishes),
        mainSoldDishes: dishes(rst.main_sold_dishes),
        sideSoldDishes: dishes(rst.side_sold_dishes),
        decorBuffs: (rst.decor_buffs || []).map((b) => ({ type: toNum(b.type), effectValue: toNum(b.effect_value) })),
    };
}
module.exports = { getCareerInfo, getCareerInfoOrNull, getRestaurantCareerInfo };
//# sourceMappingURL=career.js.map