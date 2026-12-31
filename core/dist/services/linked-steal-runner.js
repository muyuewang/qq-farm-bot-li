"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
async function onLinkedHarvestReady(msg, deps) {
    const linkedSteal = require('./linked-steal');
    const linked = require('./linked-harvest');
    const accountId = deps.accountId;
    const gid = Number(deps.getGid()) || 0;
    if (!deps.isAlive() || !gid)
        return;
    if (String(accountId) !== String(msg?.mainId || ''))
        return;
    if (gid === Number(msg?.smallGid))
        return;
    const wanted = linkedSteal.parseReadyCrops(msg);
    if (!wanted.size)
        return;
    // 关系必须还是当前关系，否则这是一条过期通知。
    if (!linked.isCurrentLink(String(msg.smallId || ''), accountId, String(msg.linkId || '')))
        return;
    // 消息必须确实是发给「当前这一代的我」的。
    // 用 currentReadyDelivery（核对 mainId === accountId），
    // 而不是 currentDelivery（那是小号收回执的方向，核对 smallId === accountId）。
    if (!linked.currentReadyDelivery(msg, accountId))
        return;
    const automation = deps.getAutomation() || {};
    const friendStealEnabled = automation.friend !== false && automation.friend_steal !== false;
    deps.log('账号联动', `小号 #${msg.smallId} 有 ${wanted.size} 块成熟土地待偷取${friendStealEnabled ? '' : '（未开启自动偷菜，请手动前往）'}`, {
        module: 'friend', event: '小号成熟提醒', landIds: [...wanted.keys()],
    });
    // 未开启自动偷菜时不主动偷；大号确实没偷就不能伪造回执让小号白收。
    if (!friendStealEnabled)
        return;
    let lands = [];
    try {
        const enterReply = await deps.enterFriendFarm(Number(msg.smallGid));
        lands = Array.isArray(enterReply?.lands) ? enterReply.lands : [];
    }
    catch (error) {
        deps.logWarn('账号联动', `进入小号 #${msg.smallId} 农场失败：${String(error?.message || error)}`, {
            module: 'friend', event: '联动巡查', result: 'error',
        });
        return;
    }
    try {
        const targets = linkedSteal.pickTargetLands(lands, wanted, gid);
        // 解死锁：targets 为空不代表小号该继续等。若这些地已被大号偷过
        // （服务端 stealers 含大号 gid，且作物季次仍是通知那一季），说明大号
        // 已经处理完了，只是回执在路上丢了/上一代会话没落盘。补发回执让小号放行。
        const alreadyStolen = linkedSteal.pickAlreadyStolenLands(lands, wanted, gid);
        if (!targets.length) {
            if (alreadyStolen.length) {
                deps.sendToMaster(linkedSteal.buildActorMessage({
                    smallId: String(msg.smallId),
                    smallGid: Number(msg.smallGid),
                    mainGid: gid,
                    linkId: String(msg.linkId),
                    landIds: alreadyStolen,
                    crops: wanted,
                    at: Date.now(),
                    sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''),
                }));
                deps.log('账号联动', `小号 #${msg.smallId} 的 ${alreadyStolen.length} 块地大号已偷过，补发回执放行小号收获`, {
                    module: 'friend', event: '联动巡查', result: 'restored', landIds: alreadyStolen,
                });
            }
            else {
                deps.log('账号联动', `小号 #${msg.smallId} 的成熟地块已无可偷内容`, {
                    module: 'friend', event: '联动巡查', result: 'skipped',
                });
            }
            return;
        }
        let reply = null;
        try {
            reply = await deps.stealHarvest(Number(msg.smallGid), targets);
        }
        catch (error) {
            deps.logWarn('账号联动', `偷取小号 #${msg.smallId} 的土地失败：${String(error?.message || error)}`, {
                module: 'friend', event: '联动巡查', result: 'error',
            });
        }
        const harvested = reply ? linkedSteal.collectHarvested(targets, reply, wanted, gid) : [];
        if (!harvested.length) {
            deps.log('账号联动', `小号 #${msg.smallId} 的 ${targets.length} 块地未确认偷到`, {
                module: 'friend', event: '联动巡查', result: 'empty',
            });
            return;
        }
        deps.sendToMaster(linkedSteal.buildActorMessage({
            smallId: String(msg.smallId),
            smallGid: Number(msg.smallGid),
            mainGid: gid,
            linkId: String(msg.linkId),
            landIds: harvested,
            crops: wanted,
            at: Date.now(),
            sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''),
        }));
        deps.log('账号联动', `已偷取小号 #${msg.smallId} 的 ${harvested.length} 块成熟土地`, {
            module: 'friend', event: '联动巡查', result: 'ok', landIds: harvested,
        });
    }
    finally {
        try {
            await deps.leaveFriendFarm(Number(msg.smallGid));
        }
        catch { /* ignore */ }
    }
}
module.exports = { onLinkedHarvestReady };
//# sourceMappingURL=linked-steal-runner.js.map