/**
 * 密友（CloseFriendService）只读数据。
 *
 * 现状（2026-12-05 抓包结论）：
 *   - CheckIntimacyWeeklyLimit 回包字段已确认，可完整展示每周额度进度；
 *   - GetCloseFriends / GetCloseFriendApplications / GetCloseFriendInteractions
 *     在抓包账号里返回空列表，条目结构无法反推，这里只做「通用 wire 展开 + 原始报文透出」，
 *     不猜测字段含义，避免把猜的东西当事实显示给用户。
 *
 * 本模块只读，不包含任何投放 / 申请 / 通过等写操作。
 */

export {};

const { sendMsgAsync, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, logWarn } = require('../utils/utils');

/** 游戏内显示的每周亲密值上限；抓包回包 f5 未出现，先用常量。 */
const WEEKLY_INTIMACY_LIMIT = 500;

/** 列表接口在 0 关系账号下没有可用条目，结果缓存 30s，避免面板反复打网关。 */
const OVERVIEW_TTL_MS = 30_000;

let overviewCache: { at: number; value: any } | null = null;
let overviewInFlight: Promise<any> | null = null;

// ============ protobuf wire 通用解析（只用于展示未知结构） ============

function readVarint(buffer: Buffer, start: number): { value: number; next: number } | null {
    let value = 0;
    let shift = 0;
    let cursor = start;
    while (cursor < buffer.length) {
        const byte = buffer[cursor];
        cursor += 1;
        value += (byte & 0x7f) * (2 ** shift);
        if ((byte & 0x80) === 0) return { value, next: cursor };
        shift += 7;
        if (shift > 63) return null;
    }
    return null;
}

function asPrintable(bytes: Buffer): string | null {
    if (bytes.length === 0) return '';
    for (const byte of bytes) {
        if (byte < 0x20 || byte > 0x7e) return null;
    }
    return bytes.toString('latin1');
}

/**
 * 把一段未知 protobuf 报文展开成字段树。
 * 数字可能是 varint / 定长 / 长度前缀，长度前缀里既可能是字符串也可能是嵌套 message，
 * 这里按「全可打印 → 字符串；能继续解析 → 嵌套；否则 → hex」三级判断。
 */
function describeWire(bytes: Buffer, depth: number = 0): any[] {
    if (depth > 6) return [];
    const fields: any[] = [];
    let cursor = 0;
    while (cursor < bytes.length) {
        const tag = readVarint(bytes, cursor);
        if (!tag) break;
        cursor = tag.next;
        const fieldNo = Math.floor(tag.value / 8);
        const wire = tag.value & 7;

        if (wire === 0) {
            const val = readVarint(bytes, cursor);
            if (!val) break;
            cursor = val.next;
            fields.push({ field: fieldNo, type: 'varint', value: val.value });
        } else if (wire === 1) {
            if (cursor + 8 > bytes.length) break;
            fields.push({ field: fieldNo, type: 'fixed64', hex: bytes.subarray(cursor, cursor + 8).toString('hex') });
            cursor += 8;
        } else if (wire === 5) {
            if (cursor + 4 > bytes.length) break;
            fields.push({ field: fieldNo, type: 'fixed32', hex: bytes.subarray(cursor, cursor + 4).toString('hex') });
            cursor += 4;
        } else if (wire === 2) {
            const len = readVarint(bytes, cursor);
            if (!len) break;
            const start = len.next;
            const size = len.value;
            if (size < 0 || start + size > bytes.length) break;
            const chunk = bytes.subarray(start, start + size);
            cursor = start + size;
            const text = asPrintable(chunk);
            if (text !== null && text.length > 0) {
                fields.push({ field: fieldNo, type: 'string', value: text });
                continue;
            }
            const nested = describeWire(chunk, depth + 1);
            if (nested.length > 0) {
                fields.push({ field: fieldNo, type: 'message', fields: nested });
            } else {
                fields.push({ field: fieldNo, type: 'bytes', hex: chunk.toString('hex') });
            }
        } else {
            break; // 未知 wire 类型无法安全跳过
        }
    }
    return fields;
}

function entrySummary(raw: Buffer, index: number): any {
    return {
        index,
        size: raw.length,
        hex: raw.toString('hex'),
        fields: describeWire(raw),
    };
}

// ============ 单接口读取 ============

function requireType(name: string): any {
    const type = types[name];
    if (!type) throw new Error(`密友协议类型未加载：${name}`);
    return type;
}

function encodeEmpty(typeName: string, payload: any = {}): Buffer {
    const type = requireType(typeName);
    return Buffer.from(type.encode(type.create(payload)).finish());
}

function pageInfoOf(reply: any): any {
    const raw = reply?.page_info;
    if (!raw || typeof raw.length !== 'number' || raw.length === 0) return null;
    return { hex: Buffer.from(raw).toString('hex'), fields: describeWire(Buffer.from(raw)) };
}

/** 每周亲密度额度：回包字段已在抓包中确认。 */
async function fetchWeeklyIntimacy(): Promise<any> {
    const body: Buffer = encodeEmpty('CheckIntimacyWeeklyLimitRequest');
    const { body: replyBody } = await sendMsgAsync('gamepb.closefriendpb.CloseFriendService', 'CheckIntimacyWeeklyLimit', body);
    const reply: any = requireType('CheckIntimacyWeeklyLimitReply').decode(replyBody);

    const remaining = toNum(reply.remaining);
    const limit = toNum(reply.limit) > 0 ? toNum(reply.limit) : WEEKLY_INTIMACY_LIMIT;
    const gained = Math.max(0, limit - remaining);
    return {
        uid: String(toNum(reply.uid) || ''),
        remaining,
        limit,
        gained,
        periodStart: toNum(reply.period_start),
        periodEnd: toNum(reply.period_end),
        flag: toNum(reply.flag),
        raw: {
            hex: Buffer.from(replyBody).toString('hex'),
            fields: describeWire(Buffer.from(replyBody)),
        },
    };
}

async function fetchList(requestType: string, replyType: string, method: string): Promise<any> {
    const body: Buffer = encodeEmpty(requestType);
    const { body: replyBody } = await sendMsgAsync('gamepb.closefriendpb.CloseFriendService', method, body);
    const reply: any = requireType(replyType).decode(replyBody);

    const entries = Array.isArray(reply.entries) ? reply.entries : [];
    return {
        count: entries.length,
        entries: entries.map((raw: any, index: number) => entrySummary(Buffer.from(raw), index)),
        pageInfo: pageInfoOf(reply),
        rawHex: Buffer.from(replyBody).toString('hex'),
        structurePending: entries.length === 0,
    };
}

function listify(): Promise<any> {
    return fetchList('GetCloseFriendsRequest', 'GetCloseFriendsReply', 'GetCloseFriends');
}

function applicationList(): Promise<any> {
    return fetchList('GetCloseFriendApplicationsRequest', 'GetCloseFriendApplicationsReply', 'GetCloseFriendApplications');
}

function interactionList(): Promise<any> {
    return fetchList('GetCloseFriendInteractionsRequest', 'GetCloseFriendInteractionsReply', 'GetCloseFriendInteractions');
}

// ============ 汇总 ============

/**
 * 四个只读接口并行拉取。任一失败不影响其他接口：
 * 失败项返回 { error }，前端单独标红，不整体报错。
 */
async function getCloseFriendOverview(options: { force?: boolean } = {}): Promise<any> {
    const now = Date.now();
    if (!options.force && overviewCache && now - overviewCache.at < OVERVIEW_TTL_MS) {
        return { ...overviewCache.value, cached: true };
    }
    if (overviewInFlight) return overviewInFlight;

    overviewInFlight = (async () => {
        const settle = async (name: string, task: Promise<any>) => {
            try {
                return { name, ok: true, data: await task };
            } catch (error: any) {
                const message = String(error?.errorMessage || error?.message || '请求失败');
                logWarn('密友', `${name} 读取失败：${message}`, { module: 'close-friend', event: name, result: 'error' });
                return { name, ok: false, error: message };
            }
        };

        const [weekly, friends, applications, interactions] = await Promise.all([
            settle('weekly', fetchWeeklyIntimacy()),
            settle('friends', listify()),
            settle('applications', applicationList()),
            settle('interactions', interactionList()),
        ]);

        const value = {
            weeklyLimit: WEEKLY_INTIMACY_LIMIT,
            weekly: weekly.data ?? null,
            weeklyError: weekly.ok ? null : weekly.error,
            friends: friends.data ?? null,
            friendsError: friends.ok ? null : friends.error,
            applications: applications.data ?? null,
            applicationsError: applications.ok ? null : applications.error,
            interactions: interactions.data ?? null,
            interactionsError: interactions.ok ? null : interactions.error,
            fetchedAt: now,
            cached: false,
        };
        overviewCache = { at: now, value };
        return value;
    })();

    try {
        return await overviewInFlight;
    } finally {
        overviewInFlight = null;
    }
}

/** 断开连接后要清缓存，否则重连后仍显示上一局的额度。 */
function resetCloseFriendCache(): void {
    overviewCache = null;
    overviewInFlight = null;
}

networkEvents.on('disconnected', resetCloseFriendCache);

module.exports = {
    WEEKLY_INTIMACY_LIMIT,
    describeWire,
    fetchWeeklyIntimacy,
    getCloseFriendOverview,
    resetCloseFriendCache,
};
