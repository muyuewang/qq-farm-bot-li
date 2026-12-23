export {};
/**
 * 联动偷取的 Worker 侧执行器。
 *
 * 大号收到小号的成熟通知后在这里执行定向偷菜：
 *   进入小号农场 → 按通知挑出「该偷的地块」→ 偷 → 把偷到哪几块回执给小号。
 *
 * 安全边界（任何一条不满足就不动手）：
 *   - 本账号确实是通知里的大号，且游戏 GID 与通知一致；
 *   - 关系仍是当前关系（linkId 未变）；
 *   - 消息是给**当前这一代** Worker 的（targetEpoch 对得上）；
 *   - 偷取过程中关系没被改掉。
 *
 * 只偷通知点名的、作物季次一致、且服务端还没记我偷过的地块。
 */

interface LinkedStealDeps {
    /** 本 Worker 的账号 id。 */
    accountId: string;
    /** 本 Worker 当前的游戏 GID（0 表示尚未登录）。 */
    getGid: () => number;
    /** 是否已登录并在运行。 */
    isAlive: () => boolean;
    /** 自动偷菜总开关与好友偷菜开关。 */
    getAutomation: () => any;
    /** 取好友农场地块快照。 */
    enterFriendFarm: (gid: number) => Promise<any>;
    /** 离开好友农场。 */
    leaveFriendFarm: (gid: number) => Promise<void>;
    /** 偷取指定地块。 */
    stealHarvest: (gid: number, landIds: number[]) => Promise<any>;
    /** 日志。 */
    log: (...args: any[]) => void;
    logWarn: (...args: any[]) => void;
    /** 回执发送器（通常是 sendToMaster）。 */
    sendToMaster: (message: any) => void;
}

async function onLinkedHarvestReady(msg: any, deps: LinkedStealDeps): Promise<void> {
    const linkedSteal = require('./linked-steal');
    const linked = require('./linked-harvest');

    const accountId = deps.accountId;
    const gid = Number(deps.getGid()) || 0;
    if (!deps.isAlive() || !gid) return;
    if (String(accountId) !== String(msg?.mainId || '')) return;
    if (gid === Number(msg?.smallGid)) return;

    const wanted = linkedSteal.parseReadyCrops(msg);
    if (!wanted.size) return;
    // 关系必须还是当前关系，否则这是一条过期通知。
    if (!linked.isCurrentLink(String(msg.smallId || ''), accountId, String(msg.linkId || ''))) return;
    // 消息必须确实是发给「当前这一代的我」的。
    // 用 currentReadyDelivery（核对 mainId === accountId），
    // 而不是 currentDelivery（那是小号收回执的方向，核对 smallId === accountId）。
    if (!linked.currentReadyDelivery(msg, accountId)) return;

    const automation = deps.getAutomation() || {};
    const friendStealEnabled = automation.friend !== false && automation.friend_steal !== false;
    deps.log('账号联动', `小号 #${msg.smallId} 有 ${wanted.size} 块成熟土地待偷取${friendStealEnabled ? '' : '（未开启自动偷菜，请手动前往）'}`, {
        module: 'friend', event: '小号成熟提醒', landIds: [...wanted.keys()],
    });

    // 未开启自动偷菜时不主动偷；大号确实没偷就不能伪造回执让小号白收。
    if (!friendStealEnabled) return;

    let lands: any[] = [];
    try {
        const enterReply = await deps.enterFriendFarm(Number(msg.smallGid));
        lands = Array.isArray(enterReply?.lands) ? enterReply.lands : [];
    } catch (error: any) {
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
            } else {
                deps.log('账号联动', `小号 #${msg.smallId} 的成熟地块已无可偷内容`, {
                    module: 'friend', event: '联动巡查', result: 'skipped',
                });
            }
            return;
        }
        let reply: any = null;
        try {
            reply = await deps.stealHarvest(Number(msg.smallGid), targets);
        } catch (error: any) {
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
    } finally {
        try { await deps.leaveFriendFarm(Number(msg.smallGid)); } catch { /* ignore */ }
    }
}

module.exports = { onLinkedHarvestReady };
