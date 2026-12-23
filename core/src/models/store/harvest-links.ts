export {};

const { randomUUID } = require('node:crypto');
const { readJsonFileStrict, writeJsonFileAtomic, storageError } = require('../../services/json-db');
const { getAccounts } = require('./accounts');

const EMPTY = { links: [] as any[] };

/**
 * 收获关联（大小号联动）的持久化模型。
 *
 * 关联方向固定为「小号 → 大号」：小号作物成熟后通知大号去偷，
 * 大号偷完回执，小号凭回执才放行自己的收获。
 *
 * 关联文件路径。
 *
 * 运行时才解析 runtime-paths：不少测试会把 runtime-paths 打桩成只含
 * ensureDataDir 的空壳，模块加载期就 destructuring `getDataFile` 会直接
 * 抛 "getDataFile is not a function"，把无关的用例一起带崩。
 *
 * 打桩里没有 getDataFile 时退回内存存储：此时读写都只在本次进程内有效，
 * 但不会把调用方整个带崩（关联功能本来就是可选能力）。
 */
let memoryLinks: any[] | null = null;

function linksFile(): string | null {
    const paths = require('../../config/runtime-paths');
    if (typeof paths.getDataFile !== 'function') return null;
    return paths.getDataFile('harvest-links.json');
}

function platform(account: any): string {
    return String(account?.platform || 'qq').trim().toLowerCase();
}

/**
 * 账号的稳定身份标识集合。
 *
 * 两个账号只要有任意一个标识相同，就认为是同一个人（同一 QQ / 同一微信），
 * 不能做大小号关联 —— 否则大号会去偷自己农场的菜。
 *
 * 注意本地字段命名与上游不同：
 *   - 微信 openid 落盘字段是 `wxid`（不是 `openId`）；
 *   - 本地账号对象不持久化游戏 gid（gid 只存在于 worker 会话内），
 *     故这里不取 gid —— 身份判定只依赖平台账号号段。
 */
function stableIds(account: any): string[] {
    return ['wxid', 'qq', 'uin']
        .map(key => String(account?.[key] || '').trim())
        .filter(value => value && value !== '0');
}

function sharesIdentity(alt: any, main: any): boolean {
    const ids = new Set(stableIds(alt));
    return stableIds(main).some((value: string) => ids.has(value));
}

function readLinks(): any[] {
    try {
        const file = linksFile();
        if (!file) return normalizeLinks(memoryLinks || [], getAccounts().accounts);
        require('../../config/runtime-paths').ensureDataDir();
        const raw = readJsonFileStrict(file, () => EMPTY);
        if (!raw || !Array.isArray(raw.links)) throw new Error('Invalid harvest links data');
        return normalizeLinks(raw.links, getAccounts().accounts);
    } catch (error: any) {
        throw storageError('读取', linksFile() || 'harvest-links.json', error);
    }
}

function writeLinks(links: any[]): void {
    try {
        const file = linksFile();
        if (!file) {
            memoryLinks = normalizeLinks(links, getAccounts().accounts);
            return;
        }
        require('../../config/runtime-paths').ensureDataDir();
        writeJsonFileAtomic(file, { links: normalizeLinks(links, getAccounts().accounts) });
    } catch (error: any) {
        throw storageError('保存', linksFile() || 'harvest-links.json', error);
    }
}

/**
 * 归一化并剔除非法关联。
 *
 * 保留的约束（都是安全要求）：
 *   - 关联两端账号必须都还存在；
 *   - 不能自己关联自己；
 *   - 必须同平台（QQ 小号不能关联微信大号）；
 *   - 不能是同一个人；
 *   - 一个账号不能同时是别的小号的大号、又是另一个大号的小号（角色不重叠）。
 */
function normalizeLinks(input: any[], accounts: any[]): any[] {
    const byId = new Map(accounts.map(account => [String(account.id), account]));
    const altIds = new Set<string>();
    const mainIds = new Set<string>();
    const normalized: any[] = [];
    for (const row of input) {
        if (!row || typeof row.linkId !== 'string' || !row.linkId) continue;
        const altAccountId = String(row.altAccountId || '');
        const mainAccountId = String(row.mainAccountId || '');
        const alt: any = byId.get(altAccountId);
        const main: any = byId.get(mainAccountId);
        if (!alt || !main || altAccountId === mainAccountId
            || platform(alt) !== platform(main)
            || sharesIdentity(alt, main)
            || altIds.has(altAccountId) || mainIds.has(altAccountId)
            || altIds.has(mainAccountId)) continue;
        altIds.add(altAccountId);
        mainIds.add(mainAccountId);
        normalized.push({ altAccountId, mainAccountId, linkId: row.linkId });
    }
    return normalized;
}

function getHarvestLink(accountId: unknown): any {
    const id = String(accountId || '');
    const links = readLinks();
    const outgoing = links.find(link => link.altAccountId === id);
    return {
        mainAccountId: outgoing?.mainAccountId || null,
        altAccountIds: links.filter(link => link.mainAccountId === id).map(link => link.altAccountId),
        linkId: outgoing?.linkId || null,
    };
}

/**
 * 返回某账号当前的关联快照，外加「可以选作大号」的候选账号 id。
 *
 * 候选排除：自己、异平台、同一个人、角色已占用的账号。
 */
function getHarvestLinkSettings(accountId: unknown): any {
    const id = String(accountId || '');
    const accounts = getAccounts().accounts;
    const account = accounts.find((row: any) => String(row.id) === id);
    if (!account) return null;
    const links = readLinks();
    const snapshot = getHarvestLink(id);
    // 一个大号可以挂多个小号：候选账号已经是别人的大号（mainAccountId === candidate.id）
    // 是合法的，不能排除 —— 否则大号关联了第一个小号后，就从其余小号的候选列表里消失，
    // 表现为「只能关联一个小号」。
    // 仍需排除的角色冲突：
    //   - 当前账号自己已是某个大号（link.mainAccountId === id）→ 大号不能再反过来当小号；
    //   - 候选账号已是别人的小号（link.altAccountId === candidate.id）→ 小号不能当大号。
    const candidates = accounts.filter((candidate: any) => String(candidate.id) !== id
        && platform(candidate) === platform(account)
        && !sharesIdentity(account, candidate)
        && !links.some(link => link.mainAccountId === id || link.altAccountId === String(candidate.id)));
    return { ...snapshot, eligibleMainAccountIds: candidates.map((candidate: any) => String(candidate.id)) };
}

/**
 * 设置关联。mainRef 传空/null 表示解除关联。
 */
function setHarvestLink(altRef: unknown, mainRef: unknown): any {
    const altAccountId = String(altRef || '').trim();
    const mainAccountId = mainRef === null || mainRef === undefined || String(mainRef).trim() === ''
        ? null
        : String(mainRef).trim();
    const accounts = getAccounts().accounts;
    const alt: any = accounts.find((row: any) => String(row.id) === altAccountId);
    const main: any = mainAccountId ? accounts.find((row: any) => String(row.id) === mainAccountId) : null;
    if (!alt || (mainAccountId && !main)) return { status: 404, error: '账号不存在' };
    if (mainAccountId === altAccountId) return { status: 400, error: '账号不能关联自己' };
    const links = readLinks();
    if (main && (platform(alt) !== platform(main) || sharesIdentity(alt, main)
        || links.some(link => link.mainAccountId === altAccountId || link.altAccountId === mainAccountId))) {
        return { status: 409, error: '请选择同平台、身份不同且小号/大号角色不重叠的账号' };
    }
    const current = links.find(link => link.altAccountId === altAccountId);
    // 已经是这个大号：幂等返回，保留原 linkId。
    // 上游这里是「过滤掉旧关联 + 条件不成立就不 push」，结果 writeLinks 把关联删了 ——
    // 前端重复点一次「保存」就会静默解绑。关联 id 变了还要让两端 epoch 全部失效，
    // 所以这种重复设置必须保持原样。
    if (main && current && current.mainAccountId === mainAccountId) {
        return { data: getHarvestLinkSettings(altAccountId) };
    }
    const updated = links.filter(link => link.altAccountId !== altAccountId);
    if (main) {
        updated.push({ altAccountId, mainAccountId, linkId: randomUUID() });
    }
    if (!main && !current) return { data: getHarvestLinkSettings(altAccountId) };
    writeLinks(updated);
    return { data: getHarvestLinkSettings(altAccountId) };
}

function removeHarvestLinksForAccount(accountId: unknown): void {
    const id = String(accountId || '');
    const links = readLinks();
    const next = links.filter(link => link.altAccountId !== id && link.mainAccountId !== id);
    if (next.length !== links.length) writeLinks(next);
}

/**
 * 账号身份发生变化时清掉它的关联。
 *
 * 换绑 QQ / 微信后原先的关联指向的是另一个人，留着会让联动偷取打到错误的农场。
 */
function clearHarvestLinkIfIdentityChanged(previous: any, next: any): void {
    const id = String(previous?.id || next?.id || '');
    if (!id) return;
    const fields = platform(previous) === 'qq' ? ['qq', 'uin'] : ['wxid'];
    const stable = (account: any) => fields.map(key => String(account?.[key] || '').trim()).find((value: string) => value && value !== '0') || '';
    const before = stable(previous);
    const after = stable(next);
    if (before && after && before !== after) {
        removeHarvestLinksForAccount(id);
    }
}

module.exports = {
    getHarvestLink,
    getHarvestLinkSettings,
    setHarvestLink,
    removeHarvestLinksForAccount,
    clearHarvestLinkIfIdentityChanged,
    normalizeHarvestLinks: normalizeLinks,
};
