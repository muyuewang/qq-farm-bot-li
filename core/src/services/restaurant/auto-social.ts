const { getSystemClockMinutes } = require('../../utils/utils');
const { getUserState, getWs } = require('../../utils/network');
const { getAmbientSendContext, runWithSendContext } = require('../ranch/context');
const { inScene, rpc } = require('./transport');
const model = require('./model');

const FOOD_COIN = 1034;
const RESTAURANT_TRASH = 390001;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const skipped = (detail: string) => ({ changed: false, detail });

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

// Each account worker rotates visiting and studying independently, including failed visits.
const cursor = { patrol: '', study: '' };
function hosts(snapshot: any, auto: any, kind: keyof typeof cursor): string[] {
    if (!Array.isArray(auto.restaurant_friend_gids) || !Array.isArray(snapshot.friends)) return [];
    const blocked = new Set((auto.restaurant_friend_blacklist || []).map(validId));
    blocked.add(validId(getUserState()?.gid));
    const known = new Set(snapshot.friends.map((f: any) => validId(f.gid)));
    const list = [...new Set<string>(auto.restaurant_friend_gids.map(validId))]
        .filter(id => id && known.has(id) && !blocked.has(id));
    const offset = list.indexOf(cursor[kind]) + 1;
    const limit = kind === 'study' ? 4 : 3;
    return [...list.slice(offset), ...list.slice(0, offset)].slice(0, limit);
}

function exitFailed() {
    return Object.assign(Error('好友餐厅离场未确认，停止本轮巡查'), { code: 'RESTAURANT_FRIEND_LEAVE_UNCONFIRMED' });
}

async function visit<T>(gid: string, run: () => Promise<T>, onEnterSent?: () => void): Promise<T | undefined> {
    const host = { host_gid: gid, global_scene_id: 3 };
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
            if (/1054003|1005030|餐厅未创建|非双方同玩好友/.test(String(error?.code) + ' ' + error?.message)) {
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
            await visit(gid, async () => {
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
    const eligible = new Set(snapshot.recipes.filter((r: any) => r.notMastered && !r.mastered && !r.levelLocked &&
        !active.some((d: any) => d.recipeId === r.recipeId)).map((r: any) => Number(r.recipeId)));
    if (!eligible.size) return skipped('暂无未掌握且可学习的菜品');
    const limit = positive(auto.restaurant_study_limit) ? auto.restaurant_study_limit : 0;
    const ids = hosts(snapshot, auto, 'study');
    if (!ids.length) return skipped('暂无白名单内可访问的好友');
    const coins = limit ? await guard.availableCoins() : 0;
    return inRestaurant(async () => {
        for (const gid of ids) {
            if (quiet(auto)) break;
            cursor.study = gid;
            const outcome = await visit(gid, async () => {
                const reply = await rpc('studyCandidates', { host_gid: gid });
                const choices = (reply?.candidates || []).map((c: any) => ({
                    ...model.mapStudyCandidate(c), fee: tuition(c.preview?.max_tuition),
                })).filter((c: any) => eligible.has(c.recipeId) && positive(c.level) && c.level <= Number(snapshot.info?.level) &&
                    positive(c.proficiencyCap) && c.totalProficiency >= 0 && c.totalProficiency < c.proficiencyCap &&
                    positive(c.expectedProficiency) && positive(c.durationSec) && c.fee !== undefined &&
                    (c.fee === 0 || (c.fee <= limit && c.fee <= coins)));
                const chosen = choices.sort((a: any, b: any) => b.level - a.level || b.totalProficiency - a.totalProficiency)[0];
                if (!chosen || quiet(auto)) return;
                const label = `偷师「${chosen.dish.name}」（好友 ${gid}）`;
                const result = await guard.perform({
                    key: `study:${gid}:${chosen.recipeId}`, label, amount: chosen.fee, currency: FOOD_COIN,
                }, async () => {
                    const receipt = await rpc('dispatchStudy', { host_gid: gid, dish_id: chosen.recipeId }, true);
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
            }, onAttempt);
            onAttempt = undefined;
            if (outcome) return outcome;
        }
        return skipped('没有符合条件和学费限制的偷师菜品');
    });
}

export async function runRecall(snapshot: any, auto: any) {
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
            const reply = await rpc('recallStudy', { dispatch_id: id }, true);
            if (!reply?.gain_result) throw Error('偷师召回结果未确认，请核对');
            done++;
        }
        return { changed: true, detail: `已召回 ${done} 个偷师任务` };
    });
}
