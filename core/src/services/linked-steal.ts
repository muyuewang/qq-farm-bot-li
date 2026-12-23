export {};
/**
 * 联动偷取：大号按小号的成熟通知，**只偷指定的成熟地块**。
 *
 * 与普通好友巡查的区别（这几点是安全要求，不是优化）：
 *   - 只偷小号通知里点名的地块，一块都不多偷；
 *   - 只偷「作物季次与小号看到的那一季完全一致」的地块；
 *   - 已经偷过的地块不再偷（服务端会记次数）；
 *   - 偷完把「哪几块偷到了、对应哪一季作物」回执给小号。
 *
 * 回执里的作物证据（crop stamp）是小号放行自己收获的唯一凭据：
 * 作物 id + 季次 + 首阶段开始时间，三者同时相同才算同一季。
 */

/** 作物证据：id / 季次 / 首阶段开始时间。同一块地重新种同一种作物，start 会变，证据即失效。 */
function cropStamp(plant: any): string {
    const started = plant?.phases?.[0]?.begin_time;
    if (![plant?.id, started].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0)) return '';
    return [String(plant.id), String(plant.season || 0), String(started)].join('/');
}

function positiveId(value: unknown): boolean {
    return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

/**
 * 从通知里解出「地块 → 作物证据」表。
 *
 * 通知格式：`landIds: number[]` + `crops: { [landId]: stamp }`。
 * 两个字段必须同时给足：只有 landIds 没有 crops 时无法确认是哪一季，
 * 一律按无效处理（宁可不去偷，也不能偷错季次的菜）。
 */
function parseReadyCrops(message: any): Map<number, string> {
    const map = new Map<number, string>();
    const landIds = Array.isArray(message?.landIds) ? message.landIds : [];
    const crops = (message?.crops && typeof message.crops === 'object') ? message.crops : {};
    for (const raw of landIds) {
        const id = Number(raw);
        if (!positiveId(id)) continue;
        const stamp = String(crops[id] ?? crops[String(id)] ?? '').trim();
        if (!stamp) continue;
        map.set(id, stamp);
    }
    return map;
}

/**
 * 从好友农场的地块快照里，挑出「符合通知要求、还没被偷过」的地块。
 *
 * @param lands       Enter 回包里的地块
 * @param wanted      地块 → 作物证据
 * @param myGid       大号自己的 GID（用来排除「我自己已经偷过」的）
 */
function pickTargetLands(lands: any[], wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const { getCurrentPhase } = require('./farm/land-analysis');
    const { PlantPhase } = require('../config/config');
    const targets: number[] = [];
    for (const land of lands || []) {
        const id = Number(land?.id);
        if (!positiveId(id)) continue;
        const stamp = wanted.get(id);
        if (!stamp) continue;
        const plant = land?.plant;
        if (!plant) continue;
        // 作物必须仍是通知里那一季，否则是新一轮种植，偷了也换不来补偿。
        if (cropStamp(plant) !== stamp) continue;
        // 服务端记录里已经有我 ⇒ 这块已经被我偷过，换不来第二次补偿。
        if (parseStealerGids(plant.stealers).includes(String(myGid))) continue;
        // 必须处于成熟期。
        //
        // 实机取证（2026-12-21，真实服务端 + 真实好友农场回包）：
        // `plant.stealable` 字段**不代表**作物已成熟 —— 实测 124 块地里有 84 块
        // stealable=true，其中 48 块处于 phase=2（发芽）、1 块 phase=7（枯死），
        // 只有 35 块真的在 phase=6（成熟）。对这些未成熟的地发起 Harvest，
        // 服务端一律返回 1001021「作物未成熟」，整批失败。
        // 所以成熟度必须是硬前置条件，stealable 只是次要条件 ——
        // 与上游 friend-land-analyzer.js 的 `phase === MATURE` + `plant.stealable` 一致。
        const phase = getCurrentPhase(plant.phases, false, '', Number(plant.id) || 0)?.phase;
        if (phase !== PlantPhase.MATURE) continue;
        // 小号说成熟了，但服务端此刻说还不能偷：以服务端为准。
        if (plant.stealable === false) continue;
        targets.push(id);
    }
    return targets;
}

/**
 * 从好友农场快照里挑出「大号已经偷过、但小号还没拿到回执」的地块。
 *
 * 这是解「大号收过了、小号还一直等」死锁的关键：
 * 大号通过普通好友巡查 / 上一轮联动已经偷过这些地，服务端 stealers 里
 * 已经记着大号 gid。于是 pickTargetLands 会把它们全部跳过（不再重复偷），
 * targets 为空 —— 若此时直接 return 不发回执，小号就永远拿不到放行证据，
 * 每轮巡田都重发 ready、面板一直显示「待收」，形成死循环。
 *
 * 这些地块的服务端证据（stealers 含大号 gid）已经满足小号放行的第二道闸门，
 * 只差一份带作物季次的回执。识别出来后交给 runner 补发 actor 回执即可解套。
 *
 * 判据与 pickTargetLands 的「已偷过」分支严格对齐：季次必须仍是通知里那一季，
 * 且 stealers 里确实是大号，避免把换季 / 别人偷的地误判成「我已处理」。
 */
function pickAlreadyStolenLands(lands: any[], wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const ids: number[] = [];
    const myGidText = String(myGid);
    for (const land of lands || []) {
        const id = Number(land?.id);
        if (!positiveId(id)) continue;
        const stamp = wanted.get(id);
        if (!stamp) continue;
        const plant = land?.plant;
        if (!plant) continue;
        // 季次必须仍是通知里那一季，否则是新一轮种植，不能当「已处理」。
        if (cropStamp(plant) !== stamp) continue;
        // 服务端必须确实记录大号偷过这块地。
        if (!parseStealerGids(plant.stealers).includes(myGidText)) continue;
        ids.push(id);
    }
    return ids;
}

/**
 * 偷完之后回给大号自己的「实际偷到哪几块 + 对应证据」。
 *
 * 回包里每块地的作物可能被服务端更新过（偷完就变），所以证据取**偷之前**
 * 记录的 stamp；只有回包确认这块地确实产出了作物，才把它算作偷到。
 */
function collectHarvested(requested: number[], reply: any, wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const returned = new Map<number, any>();
    for (const land of (reply?.land || [])) {
        const id = Number(land?.id);
        if (positiveId(id)) returned.set(id, land);
    }
    const harvested: number[] = [];
    for (const id of requested) {
        const after = returned.get(id);
        if (!after) continue;
        const plant = after?.plant;
        // 偷完之后这块地要么空了，要么作物被换掉：都算偷到了。
        // 若服务端回包里还带着「我已被记录在 stealers 里」，同样算偷到。
        const emptied = !plant || plant.id === undefined || Number(plant.id) <= 0;
        const recorded = plant ? parseStealerGids(plant.stealers).includes(String(myGid)) : false;
        if (emptied || recorded) harvested.push(id);
    }
    return harvested;
}

/**
 * 组装 Actor 回执：告诉小号「哪几块已经被大号偷过、对应哪一季作物」。
 */
function buildActorMessage(params: {
    smallId: string;
    smallGid: number;
    mainGid: number;
    linkId: string;
    landIds: number[];
    crops: Map<number, string>;
    at: number;
    sourceEpoch: string;
}): any {
    const crops: Record<string, string> = {};
    for (const id of params.landIds) {
        const stamp = params.crops.get(id);
        if (stamp) crops[String(id)] = stamp;
    }
    return {
        type: 'linked_harvest_actor',
        smallId: String(params.smallId),
        smallGid: Number(params.smallGid),
        mainGid: Number(params.mainGid),
        linkId: String(params.linkId),
        landIds: [...params.landIds],
        crops,
        at: params.at,
        sourceEpoch: String(params.sourceEpoch || ''),
    };
}

module.exports = {
    cropStamp,
    parseReadyCrops,
    pickTargetLands,
    pickAlreadyStolenLands,
    collectHarvested,
    buildActorMessage,
};
