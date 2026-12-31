"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseStealerGids = parseStealerGids;
exports.hasStealer = hasStealer;
/**
 * 偷菜人（stealers）解析。
 *
 * 本地 `plantpb.proto` 把 PlantInfo.stealers（field 14）声明成 `bytes`，
 * 上游注释写的是「服务端格式不一致，需手动解析」。这里把实际线格式钉死。
 *
 * ═══ 实机取证结论（2026-12-21，真实服务端 + 真实好友农场回包）═══
 *
 * 1. 服务端发的是 **wire type 2**（length-delimited）—— 已确认。
 * 2. payload 内容是 **packed varint 的 GID 列表**（= evolution 的
 *    `repeated int64` 语义），**不是**拼接的 StealPlayer 子消息。
 *    证据：真实样本（GID 已脱敏为虚构值）`81a8d6b90782a8d6b90783a8d6b90784a8d6b90785a8d6b907`
 *    （25 字节）整段吃干净后解出 5 个 GID：
 *    2000000001 / 2000000002 / 2000000003 / 2000000004 / 2000000005，
 *    全部是游戏 GID。若是 StealPlayer 子消息，首字节应为 0x08/0x10 之类小 tag，
 *    与实际的 0x81（高位为 1 的 varint 续位）不符。
 * 3. 列表语义 = **该季作物上所有不同的偷菜人**，按首次偷取顺序排列。
 *    证据：同一好友同一作物的多块地，短列表恒为长列表的【前缀】
 *    （65 组比对 65 组命中，后缀命中仅 40 组且都是「短列表恰为长列表尾部」
 *    的退化情形）—— 说明是按顺序追加的全集，而不是「最近 N 个」的滚动窗口。
 * 4. `stole_num`（field 9，被偷次数）是**总次数**，与列表长度不是一回事：
 *    实测有地块 stole_num=142 但列表只有 3 个 GID（同一 GID 可以偷多次，
 *    服务端按 GID 去重记名字）。
 * 5. 服务端**只在有内容时才写** field 14：从未被偷过的地块上
 *    field 14 与 field 9 在原始字节里整体缺失（不是长度 0 的空字段）。
 *    所以自家农场读不到 stealers，含义是「还没人偷过我」，
 *    而不是「自家视图不下发这个字段」。
 *
 * 两种候选编码仍然都用**严格**规则试：必须整段字节吃干净、每个值都得是合理 GID，
 * 否则判为「解析不出」返回空数组。上层按「没有证据」处理 ——
 * 这条数据是收获联动的安全闸门，宁可漏判也不能凭空造出 GID，
 * 误判会让小号在大号还没偷到菜的时候提前收菜。
 */
/** 真实游戏 GID 是十几位的大整数；1/8/16 这类小值一定是解码错位。 */
const MIN_PLAUSIBLE_GID = 1000n;
function normalizeGid(value) {
    if (value === null || value === undefined)
        return '';
    if (typeof value === 'bigint')
        return value > 0n ? value.toString() : '';
    if (typeof value === 'number')
        return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
    if (typeof value === 'string') {
        const text = value.trim();
        if (!/^\d+$/.test(text))
            return '';
        const parsed = BigInt(text);
        return parsed > 0n ? parsed.toString() : '';
    }
    // protobufjs 的 Long：有 toString() 但不是原生 bigint。
    if (typeof value === 'object' && typeof value.toString === 'function') {
        const text = String(value.toString()).trim();
        if (/^\d+$/.test(text)) {
            const parsed = BigInt(text);
            return parsed > 0n ? parsed.toString() : '';
        }
    }
    return '';
}
function toBuffer(value) {
    if (Buffer.isBuffer(value))
        return value;
    if (value instanceof Uint8Array)
        return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer)
        return Buffer.from(value);
    return null;
}
/** 读一个 varint；返回 null 表示格式非法或越界。 */
function readVarint(buffer, cursor) {
    let value = 0n;
    let shift = 0n;
    let index = cursor;
    while (index < buffer.length) {
        const byte = buffer[index];
        index += 1;
        value |= BigInt(byte & 0x7F) << shift;
        if ((byte & 0x80) === 0)
            return { value, next: index };
        shift += 7n;
        if (shift > 63n)
            return null;
    }
    return null;
}
function plausible(gids) {
    if (!gids.length)
        return false;
    return gids.every((gid) => {
        try {
            return BigInt(gid) >= MIN_PLAUSIBLE_GID;
        }
        catch {
            return false;
        }
    });
}
/**
 * 编码 A：packed varint 的 GID 列表。
 */
function decodePackedVarints(buffer) {
    const gids = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const item = readVarint(buffer, cursor);
        if (!item)
            return null;
        cursor = item.next;
        const gid = normalizeGid(item.value);
        if (!gid)
            return null;
        gids.push(gid);
    }
    return gids.length ? gids : null;
}
/**
 * 编码 B：拼接的 StealPlayer 子消息（field 1 = gid，field 2 = 已偷次数）。
 */
function decodeStealPlayerMessages(buffer) {
    const gids = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const tag = readVarint(buffer, cursor);
        if (!tag)
            return null;
        const fieldNo = tag.value >> 3n;
        const wire = tag.value & 7n;
        if (wire !== 0n)
            return null;
        if (fieldNo === 1n) {
            const gidVarint = readVarint(buffer, tag.next);
            if (!gidVarint)
                return null;
            const gid = normalizeGid(gidVarint.value);
            if (!gid)
                return null;
            gids.push(gid);
            cursor = gidVarint.next;
        }
        else if (fieldNo === 2n) {
            // 已偷次数：跳过即可，不参与判定。
            const countVarint = readVarint(buffer, tag.next);
            if (!countVarint)
                return null;
            cursor = countVarint.next;
        }
        else {
            return null;
        }
    }
    return gids.length ? gids : null;
}
/**
 * 取出作物上的偷菜人 GID 列表（去重、字符串化）。
 *
 * - 已经是数组（proto 定义成 repeated int64 时）：直接归一化。
 * - 是 Buffer/Uint8Array：按两种候选编码依次尝试，任一严格命中即返回。
 * - 其它/解析失败：返回空数组（上层按「没有证据」处理）。
 */
function parseStealerGids(value) {
    if (value === null || value === undefined)
        return [];
    if (Array.isArray(value)) {
        const gids = value.map(normalizeGid).filter(Boolean);
        return [...new Set(gids)];
    }
    const buffer = toBuffer(value);
    if (!buffer || buffer.length === 0)
        return [];
    // 顺序不能反：packed varint 是更可能的真实格式（evolution 的 repeated int64 语义）。
    const packed = decodePackedVarints(buffer);
    if (packed && plausible(packed))
        return [...new Set(packed)];
    const players = decodeStealPlayerMessages(buffer);
    if (players && plausible(players))
        return [...new Set(players)];
    return [];
}
/** 该作物是否已被指定 GID 偷过。 */
function hasStealer(value, gid) {
    const target = normalizeGid(gid);
    if (!target)
        return false;
    return parseStealerGids(value).includes(target);
}
module.exports = { parseStealerGids, hasStealer };
//# sourceMappingURL=stealers.js.map