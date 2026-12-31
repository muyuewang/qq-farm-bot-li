const { getSystemClockMinutes } = require('../../utils/utils');
const { getUserState, getWs } = require('../../utils/network');
const { getAmbientSendContext, runWithSendContext } = require('../ranch/context');
const { inScene, rpc } = require('./transport');
const model = require('./model');
const { activeStudyTaskTargets, isBotAvatarUrl } = require('./study-targets');

const FOOD_COIN = 1034;
const DIAMOND = 1004;
const RESTAURANT_TRASH = 390001;
const HOST_TYPE_BOT = 1;
const STUDY_NOT_OPEN_CODE = 1054101;
const STUDY_ALREADY_DISPATCHED_CODE = 1054105;
const STUDY_HOST_UNAVAILABLE_CODES = new Set([1054106, 1054108]);
const STUDY_TUITION_DUE_CODE = 1054111;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const skipped = (detail: string) => ({ changed: false, detail });

function errorCode(cause: any): number {
    return Number(cause?.code) || Number(String(cause?.message || cause || '').match(/(?:code=)?(1\d{6})/)?.[1] || 0);
}

function errorText(cause: any): string {
    return `${cause?.code ?? ''} ${cause?.message || cause || ''}`;
}

function validId(value: unknown): string {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
    const text = String(value ?? '');
    return /^[1-9]\d{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : '';
}

function quiet(auto: any): boolean {
    if (auto.restaurant_quiet_enabled !== true) return false;
    const minutes = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
        ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : NaN;
    const start = minutes(auto.restaurant_quiet_start), end = minutes(auto.restaurant_quiet_end);
    const now = getSystemClockMinutes();
    if (![start, end, now].every(Number.isInteger) || start === end) return true;
    return start < end ? now >= start && now < end : now >= start || now < end;
}

function isBotFriend(friend: any): boolean {
    return Number(friend?.hostType || 0) > 0 || isBotAvatarUrl(friend?.avatarUrl);
}

function activeTaskRobotGids(snapshot: any): Set<string> {
    const ids = new Set<string>();
    for (const target of activeStudyTaskTargets(snapshot?.tasks || [])) {
        if (target.gid) ids.add(target.gid);
    }
    return ids;
}

function allRobotGids(snapshot: any): Set<string> {
    const ids = activeTaskRobotGids(snapshot);
    for (const f of snapshot?.friends || []) {
        if (isBotFriend(f)) {
            const id = validId(f.gid);
            if (id) ids.add(id);
        }
    }
    return ids;
}

function hostTypeFor(snapshot: any, gid: string): number {
    if (activeTaskRobotGids(snapshot).has(gid)) return HOST_TYPE_BOT;
    const friend = (snapshot?.friends || []).find((f: any) => validId(f?.gid) === gid);
    return friend && isBotFriend(friend) ? HOST_TYPE_BOT : 0;
}

function taskRecipeFor(snapshot: any, gid: string): number {
    const target = activeStudyTaskTargets(snapshot?.tasks || []).find((item: any) => item.gid === gid);
    return positive(Number(target?.recipeId)) ? Number(target.recipeId) : 0;
}

// Each account worker rotates visiting and studying independently, including failed visits.
const cursor = { patrol: '', study: '' };
function rotate(list: string[], kind: keyof typeof cursor): string[] {
    const offset = list.indexOf(cursor[kind]) + 1;
    return [...list.slice(offset), ...list.slice(0, offset)];
}

function hosts(snapshot: any, auto: any, kind: keyof typeof cursor): string[] {
    if (!Array.isArray(snapshot.friends)) return [];
    if (kind === 'patrol' && !Array.isArray(auto.restaurant_friend_gids)) return [];
    const blocked = new Set((auto.restaurant_friend_blacklist || []).map(validId));
    blocked.add(validId(getUserState()?.gid));
    const known = new Set(snapshot.friends.map((f: any) => validId(f.gid)));
    const configured = Array.isArray(auto.restaurant_friend_gids) ? auto.restaurant_friend_gids : [];
    let taskTargets: string[] = [];
    if (kind === 'patrol') {
        // 巡查必须跳过所有机器人，避免以 host_type=0 进入触发 1000020。
        for (const robotGid of allRobotGids(snapshot)) blocked.add(robotGid);
    } else {
        // 定向任务的机器人单独前置排列并携带 host_type=1，避免普通白名单轮转把它漏掉。
        const taskGids: string[] = activeStudyTaskTargets(snapshot.tasks || []).map((target: any) => validId(target.gid));
        taskTargets = Array.from(new Set<string>(taskGids)).filter((id: string) => Boolean(id) && !blocked.has(id));
        for (const gid of taskTargets) blocked.add(gid);
    }
    const list = [...new Set<string>(configured.map(validId))]
        .filter(id => id && known.has(id) && !blocked.has(id));
    if (kind === 'study') {
        // 机器人好友默认纳入偷师列表（受黑名单约束），访问时自动携带 host_type=1。
        const inList = new Set(list);
        for (const f of snapshot.friends) {
            if (!isBotFriend(f)) continue;
            const id = validId(f.gid);
            if (id && !blocked.has(id) && !inList.has(id)) {
                inList.add(id);
                list.push(id);
            }
        }
    }
    const limit = kind === 'study' ? 4 : 3;
    const rotated = rotate(list, kind);
    if (kind === 'study' && taskTargets.length) {
        const rotatedTasks = rotate(taskTargets, kind);
        return [...new Set([...rotatedTasks, ...rotated])].slice(0, Math.max(limit, rotatedTasks.length));
    }
    return rotated.slice(0, limit);
}

function exitFailed() {
    return Object.assign(Error('好友餐厅离场未确认，停止本轮巡查'), { code: 'RESTAURANT_FRIEND_LEAVE_UNCONFIRMED' });
}

async function visit<T>(gid: string, hostType: number, run: () => Promise<T>, onEnterSent?: () => void): Promise<T | undefined> {
    const host = { host_gid: gid, global_scene_id: 3, ...(hostType > 0 ? { host_type: hostType } : {}) };
    const parent = getAmbientSendContext();
    const socket = getWs();
    let leave = false;
    try {
        let entered: any;
        try {
            entered = await runWithSendContext({
                check: (service: string, method: string) => parent?.check(service, method) || null,
                onSent(service: string, method: string) {
                    leave = true;
                    onEnterSent?.();
                    parent?.onSent(service, method);
                },
            }, () => rpc('enterFriend', { ...host, reason: 2 }, true));
        } catch (error: any) {
            // These explicit refusals do not enter the scene. A timeout after sending is ambiguous.
            if (/1054003|1005030|1000020|餐厅未创建|非双方同玩好友/.test(errorText(error))) {
                leave = false;
                return;
            }
            throw error;
        }
        leave = true;
        if (Number(entered?.global_scene_id) !== 3 || getWs() !== socket) return;
        return await run();
    } finally {
        if (leave) {
            if (getWs() !== socket) throw exitFailed();
            // Exiting must still run after the usual operation budget or deadline expires.
            try {
                const reply = await runWithSendContext({ check: () => null, onSent: () => {} },
                    () => rpc('leaveFriend', host, true));
                if (!reply) throw exitFailed();
            } catch { throw exitFailed(); }
        }
    }
}

async function inRestaurant(run: () => Promise<{ changed: boolean; detail: string }>) {
    const result = await inScene(run);
    if (result?.sceneRestored === false) throw exitFailed();
    return result;
}

export async function runFriendPatrol(snapshot: any, auto: any) {
    const clean = auto.restaurant_auto_mooch === true;
    const place = auto.restaurant_auto_place_items === true;
    if (!clean && !place && auto.restaurant_auto_patrol !== true) return skipped('未开启好友巡查');
    if (quiet(auto)) return skipped('好友静默时段');
    const stack = snapshot.bag?.allItems?.find((item: any) => item.itemId === RESTAURANT_TRASH);
    const trashUid = stack?.uid ? String(stack.uid).trim() : '';
    let stock = place && !snapshot.bagError && snapshot.bag?.bagType === 3 && stack?.canUse === true &&
        !stack.locked && !stack.is_locked ? Number(stack.realCount ?? stack.count) : 0;
    if (!positive(stock)) stock = 0;
    if (!clean && !stock && auto.restaurant_auto_patrol !== true) return skipped('暂无餐厅垃圾道具');
    const ids = hosts(snapshot, auto, 'patrol');
    if (!ids.length) return skipped('暂无白名单内可访问的好友');
    return inRestaurant(async () => {
        let visited = 0, cleaned = 0, placed = 0;
        for (const gid of ids) {
            if (quiet(auto)) break;
            cursor.patrol = gid;
            await visit(gid, hostTypeFor(snapshot, gid), async () => {
                const restaurant = (await rpc('visitorView', { host_gid: gid }))?.restaurant;
                if (!restaurant) return;
                visited++;
                const social = restaurant.social;
                if (clean && social?.can_clean_trash === true && social.trashes?.length && !quiet(auto)) {
                    const reply = await rpc('cleanTrash', { host_gid: gid, trash_ids: Buffer.alloc(0) }, true);
                    if (positive(Number(reply?.cleaned_count))) cleaned += Number(reply.cleaned_count);
                }
                if (stock > 0 && !quiet(auto)) {
                    // 官方 ItemService.Use 要求携带背包条目 uid（否则 1000020 请求参数错误）；
                    // use_config_id 在不同服务端校验组合下可能为 0 或省略，按参数错误降级重试。
                    const candidates = [
                        trashUid ? { item: { id: RESTAURANT_TRASH, count: 1, uid: trashUid }, target: { host_gid: gid, use_config_id: 0 } } : null,
                        trashUid ? { item: { id: RESTAURANT_TRASH, count: 1, uid: trashUid }, target: { host_gid: gid } } : null,
                        { item: { id: RESTAURANT_TRASH, count: 1 }, target: { host_gid: gid, use_config_id: 0 } },
                        { item: { id: RESTAURANT_TRASH, count: 1 }, target: { host_gid: gid } },
                    ].filter(Boolean) as any[];
                    let reply: any = null, lastError: any = null;
                    for (const candidate of candidates) {
                        try {
                            reply = await rpc('useItem', candidate, true);
                            break;
                        } catch (cause: any) {
                            lastError = cause;
                            const msg = `${cause?.message || cause || ''} ${cause?.code ?? ''}`;
                            if (!msg.includes('1000020') && !msg.includes('1000019')) throw cause;
                        }
                    }
                    if (!reply) throw lastError;
                    if (reply?.used_items?.length !== 1 || Number(reply.used_items[0].id) !== RESTAURANT_TRASH ||
                        Number(reply.used_items[0].count) !== 1) throw Error('放置餐厅垃圾未确认，请核对库存');
                    stock--;
                    placed++;
                }
            });
            if (!clean && !stock && auto.restaurant_auto_patrol !== true) break;
        }
        return { changed: visited > 0, detail: `巡查 ${visited} 位好友，清理 ${cleaned} 处，放置餐厅垃圾 ${placed} 份` };
    });
}

function tuition(item: any): number | undefined {
    if (Number(item?.id) !== FOOD_COIN || !Object.hasOwn(item, 'count') || !/^\d+$/.test(String(item.count))) return;
    const fee = Number(item.count);
    return Number.isSafeInteger(fee) ? fee : undefined;
}

export async function runStudy(snapshot: any, auto: any, guard: any, onAttempt?: () => void) {
    if (auto.restaurant_auto_study !== true || quiet(auto)) return skipped('偷师未开启或处于好友静默时段');
    if (snapshot.studyError || snapshot.recipeError || !Array.isArray(snapshot.studyDispatches) ||
        !Array.isArray(snapshot.recipes)) return skipped('偷师或菜谱进度未确认');
    const active = snapshot.studyDispatches.filter((d: any) => [1, 2].includes(Number(d.status)));
    if (active.length >= 3) return skipped('暂无空闲偷师位');
    const ownRecipes = new Map<number, any>();
    for (const r of snapshot.recipes) {
        const id = Number(r?.recipeId);
        if (positive(id)) ownRecipes.set(id, r);
    }
    const activeRecipeIds = new Set(active.map((d: any) => Number(d.recipeId)));
    // 自身未收录的菜谱也允许在好友候选里按等级/熟练度/学费判断，避免只能偷已收录菜系。
    const isStudyable = (recipeId: number): boolean => {
        if (!positive(recipeId) || activeRecipeIds.has(recipeId)) return false;
        const own = ownRecipes.get(recipeId);
        if (!own) return true;
        return Boolean(own.notMastered) && !own.mastered && !own.levelLocked;
    };
    const limit = positive(auto.restaurant_study_limit) ? auto.restaurant_study_limit : 0;
    const ids = hosts(snapshot, auto, 'study');
    if (!ids.length) return skipped('暂无可访问的好友或任务机器人餐厅');
    const coins = limit ? await guard.availableCoins() : 0;
    return inRestaurant(async () => {
        for (const gid of ids) {
            if (quiet(auto)) break;
            cursor.study = gid;
            const hostType = hostTypeFor(snapshot, gid);
            const taskRecipeId = taskRecipeFor(snapshot, gid);
            const outcome = await visit(gid, hostType, async () => {
                let reply: any;
                try {
                    reply = await rpc('studyCandidates', {
                        host_gid: gid,
                        ...(hostType > 0 ? { host_type: hostType } : {}),
                    });
                } catch (cause: any) {
                    if (isRecoverableStudyHostError(cause)) return;
                    throw cause;
                }
                const choices = (reply?.candidates || []).map((c: any) => ({
                    ...model.mapStudyCandidate(c), fee: tuition(c.preview?.max_tuition),
                })).filter((c: any) => isStudyable(c.recipeId) && positive(c.level) && c.level <= Number(snapshot.info?.level) &&
                    positive(c.proficiencyCap) && c.totalProficiency >= 0 && c.totalProficiency < c.proficiencyCap &&
                    positive(c.expectedProficiency) && positive(c.durationSec) && c.fee !== undefined &&
                    (c.fee === 0 || (c.fee <= limit && c.fee <= coins)));
                const chosen = choices.sort((a: any, b: any) =>
                    Number(taskRecipeId > 0 && b.recipeId === taskRecipeId) - Number(taskRecipeId > 0 && a.recipeId === taskRecipeId)
                    || b.level - a.level || b.totalProficiency - a.totalProficiency)[0];
                if (!chosen || quiet(auto)) return;
                const label = `偷师「${chosen.dish.name}」（好友 ${gid}）`;
                try {
                    const result = await guard.perform({
                        key: `study:${gid}:${chosen.recipeId}`, label, amount: chosen.fee, currency: FOOD_COIN,
                    }, async () => {
                        const receipt = await rpc('dispatchStudy', {
                            host_gid: gid,
                            dish_id: chosen.recipeId,
                            ...(hostType > 0 ? { host_type: hostType } : {}),
                        }, true);
                        const item = receipt?.preview?.max_tuition;
                        if (!validId(receipt?.dispatch_id) || !positive(Number(item?.id)) || !Object.hasOwn(item, 'count') ||
                            !/^\d+$/.test(String(item.count)) || !Number.isSafeInteger(Number(item.count))) {
                            throw Object.assign(Error('派遣编号或学费未确认，请核对'), { outcomeUnknown: true });
                        }
                        // Preserve the actual currency and amount: the shared budget guard handles mismatches.
                        const costs = tuition(item) === 0 ? [] : [{ itemId: Number(item.id), amount: Number(item.count) }];
                        return { completed: 1, costs };
                    });
                    return result ? { changed: true, detail: `已派遣${label}，预计最多 ${chosen.fee} 美食金币` }
                        : skipped('偷师被预算或重复提交保护拦截');
                } catch (cause: any) {
                    const code = errorCode(cause);
                    const text = errorText(cause);
                    if (code === STUDY_ALREADY_DISPATCHED_CODE || text.includes('正在其他好友家偷师')) {
                        return skipped('已有进行中的偷师，等待召回后再派遣');
                    }
                    if (isRecoverableStudyHostError(cause)) return;
                    throw cause;
                }
            }, onAttempt);
            onAttempt = undefined;
            if (outcome) return outcome;
        }
        return skipped('没有符合条件和学费限制的偷师菜品');
    });
}

function isRecoverableStudyHostError(cause: any): boolean {
    const code = errorCode(cause);
    const text = errorText(cause);
    return code === STUDY_NOT_OPEN_CODE || STUDY_HOST_UNAVAILABLE_CODES.has(code) ||
        code === 1054003 || code === 1005030 || code === 1000020 ||
        /偷师未开放|餐厅未创建|非双方同玩好友|暂不支持进入餐厅/.test(text);
}

export async function runRecall(snapshot: any, auto: any, guard?: any) {
    if (auto.restaurant_auto_recall_study !== true || snapshot.studyError) return skipped('未开启召回或进度未知');
    const ids = new Set<string>();
    for (const d of snapshot.studyDispatches || []) {
        const id = validId(d.dispatchId);
        if (id && Number(d.status) === 2) ids.add(id);
    }
    if (!ids.size) return skipped('暂无已完成待结算的偷师');
    return inRestaurant(async () => {
        let done = 0;
        for (const id of [...ids].slice(0, 3)) {
            try {
                const reply = await rpc('recallStudy', { dispatch_id: id }, true);
                if (!reply?.gain_result) throw Error('偷师召回结果未确认，请核对');
                done++;
            } catch (cause: any) {
                const code = errorCode(cause);
                if (code !== STUDY_TUITION_DUE_CODE && !errorText(cause).includes('有待缴学费')) throw cause;
                const dispatch = (snapshot.studyDispatches || []).find((d: any) => validId(d.dispatchId) === id);
                const itemId = Number(dispatch?.tuition?.itemId || 0);
                const amount = Math.abs(Number(dispatch?.tuition?.amount || 0));
                // 钻石/厨神券学费必须由用户手动确认；自动流程只结清可预算控制的美食金币学费。
                if (itemId !== FOOD_COIN || !positive(amount) || !guard || typeof guard.perform !== 'function') {
                    return skipped(`偷师 #${id} 有待缴学费，需手动结清后再召回`);
                }
                let paid = false;
                const result = await guard.perform({
                    key: `study-tuition:${id}`, label: `结清偷师学费 #${id}`, amount, currency: FOOD_COIN,
                }, async () => {
                    const payReply = await rpc('payStudyTuition', { dispatch_id: id }, true);
                    const cost = payReply?.cost;
                    const costId = Number(cost?.id || 0);
                    const costCount = Number(cost?.count || 0);
                    if (!positive(costId) || !Object.hasOwn(cost || {}, 'count') || !/^\d+$/.test(String(cost?.count)) ||
                        !Number.isSafeInteger(costCount)) {
                        throw Object.assign(Error('偷师学费结算结果未确认，请核对'), { outcomeUnknown: true });
                    }
                    if (costId !== FOOD_COIN || costCount !== amount) throw Error('偷师学费与报价不一致');
                    if (!payReply?.gain_result) throw Object.assign(Error('偷师学费结算奖励未确认，请核对'), { outcomeUnknown: true });
                    paid = true;
                    return { completed: 1, costs: [{ itemId: FOOD_COIN, amount }] };
                });
                if (!result) return skipped('结清偷师学费被预算或重复提交保护拦截');
                if (paid) done++;
            }
        }
        return { changed: true, detail: `已召回 ${done} 个偷师任务` };
    });
}
