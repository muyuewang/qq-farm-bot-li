export {};
/**
 * QQ 账号启动前的 Code 重签（尽力而为）。
 *
 * 游戏登录 Code 是一次性的：worker 用它建立 WS 连接后即被服务端消费，
 * accounts.json 里保存的永远是「上一次用过的旧值」，因此服务重启后
 * 直接拿旧 Code 连接会被网关以 400 拒绝，表现就是「必须重新扫码/填 Code」。
 *
 * 标准 qq-miniapp-auth 服务的 /api/qq/miniapp/code 必须携带扫码产生的
 * taskId（任务 2 分钟过期、取码后会注销 QQ 会话），无法免扫码续期；
 * 但仓库内置 NapCat 插件的 /miniapp 端点可以凭当前已登录会话直接签发 Code。
 *
 * 因此这里做一次轻量探测：带空 taskId 请求，标准服务会立即返回
 * TASK_EXPIRED（参数校验阶段即返回，不会进入等待授权流程），此时标记
 * 「该服务不支持免扫码重签」并静默回退；支持的服务则返回新 Code 并写回账号。
 * 整个过程失败不影响原有启动流程，也不会占用扫码工作流。
 */

const axios = require('axios').default;
const store = require('../models/store');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const QQ_MINIAPP_APP_ID = '1112386029';
const REQUEST_TIMEOUT_MS = 2500;
const WEBUI_TIMEOUT_MS = 6000;
/**
 * 允许自动快速登录并免扫码签 Code 的 QQ 号白名单。
 * 白名单由部署侧通过 FARM_QQ_AUTO_QUICK_LOGIN_UINS 注入（逗号或空格分隔）；
 * 未注入时保持为空，不做任何自动快速登录，避免误切号。
 *
 * NapCat 单实例只登录一个号：白名单内多个号都允许按需切号补 Code，但每次切号
 * 前必须预检 GetQuickLoginListNew.isQuickLogin，凭据已被服务端作废的号直接报需扫码，
 * 绝不盲目重启消耗剩余的快速登录态。
 */
const DEFAULT_QUICK_LOGIN_UINS: string[] = [];
function envMs(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}
const QUICK_LOGIN_COOLDOWN_MS = envMs('FARM_QQ_QUICK_LOGIN_COOLDOWN_MS', 30_000);
const QUICK_SWITCH_SETTLE_MS = envMs('FARM_QQ_QUICK_SWITCH_SETTLE_MS', 25_000);
const QUICK_SWITCH_POLL_MS = envMs('FARM_QQ_QUICK_SWITCH_POLL_MS', 6_000);
const QUICK_SWITCH_MAX_POLLS = 10;
const QUICK_SWITCH_LOCK_FILE = String(process.env.FARM_QQ_QUICK_SWITCH_LOCK_FILE || '').trim();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 与 supervisor 共享的切号锁：切号期间暂停它的快登自愈，避免两边抢登录态。 */
function acquireQuickSwitchLock(): void {
    if (!QUICK_SWITCH_LOCK_FILE) return;
    try { fs.writeFileSync(QUICK_SWITCH_LOCK_FILE, String(Date.now())); } catch {}
}
function releaseQuickSwitchLock(): void {
    if (!QUICK_SWITCH_LOCK_FILE) return;
    try { fs.unlinkSync(QUICK_SWITCH_LOCK_FILE); } catch {}
}
/**
 * 这些错误代表「这个授权服务根本不支持免扫码重签」（参数/鉴权/任务模型层面），
 * 重试多少次都是同一个结果，探到一次就停止探测。
 *
 * LOGIN_REQUIRED 不在此列：它表示 NapCat 里的 QQ 当前没有登录，属于可恢复状态
 * （重新登录 NapCat 后就能继续重签），所以每次掉线仍应尝试，并由掉线重登的
 * 次数闸门负责限流。
 */
const UNSUPPORTED_CODES = /^(?:TASK_EXPIRED|LOGOUT_REQUIRED|WORKFLOW_BUSY|INVALID_SIGNATURE|SIGNATURE_REQUIRED)$/i;

/**
 * uin 归一化：只保留数字并去掉前导 0。
 * 插件的 selfProfile 走的是 `String(info.uin || info.user_id || info.qq)`，
 * 不同 NapCat 版本可能给数字或字符串；非数字内容（拿不到资料时的空串）原样返回。
 */
function normalizeUin(raw: any): string {
    const text = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!text) return '';
    const digits = text.replace(/\D/g, '');
    if (!digits) return text;
    return digits.replace(/^0+/, '') || '0';
}

/** 日志里只露末四位，避免把完整 QQ 号写进错误信息。 */
function maskUin(value: string): string {
    const text = String(value || '');
    return text.length <= 4 ? text : `***${text.slice(-4)}`;
}

export interface QqCodeRefreshResult {
    ok: boolean;
    code?: string;
    error?: string;
    /** 未启用 QQ 扫码服务或该服务不支持免扫码重签。 */
    skipped?: boolean;
    /**
     * 本地登录凭据已被 QQ 服务端作废（快登列表里已无此号），
     * 自动补码不可能恢复，必须手机扫码重新建立登录态。
     */
    needsRescan?: boolean;
}

let unsupported = false;

function extractCode(data: any): string {
    if (!data || typeof data !== 'object' || data.ok === false) return '';
    return String(data.code || (data.data && data.data.code) || '').trim();
}

function loginSettings(): any {
    const settings = typeof store.getLoginSettings === 'function' ? store.getLoginSettings() : null;
    if (!settings || settings.qqQrLogin !== true) return null;
    // 部署侧由 supervisor 注入 NAPCAT_OPENAUTH_URL / FARM_NAPCAT_PLUGIN_TOKEN，
    // 面板里不必重复填 NapCat 地址与签名（见 global-config.ts 的 napCatProvidedByHost）。
    const endpoint = String(settings.napCatEndpoint || '').trim().replace(/\/+$/, '')
        || String(process.env.NAPCAT_OPENAUTH_URL || '').trim().replace(/\/+$/, '');
    const signature = String(settings.napCatSignature || '').trim()
        || String(process.env.FARM_NAPCAT_PLUGIN_TOKEN || '').trim();
    if (!endpoint || !signature) return null;
    return { endpoint, signature, fromEnv: !String(settings.napCatEndpoint || '').trim() };
}

function quickLoginWhitelist(): string[] {
    const raw = String(process.env.FARM_QQ_AUTO_QUICK_LOGIN_UINS || '').trim();
    const items = raw ? raw.split(/[,\s]+/).filter(Boolean) : DEFAULT_QUICK_LOGIN_UINS;
    return items.map(normalizeUin).filter(Boolean);
}

function accountUin(account: any): string {
    const raw = account?.uin || account?.qq || '';
    const direct = normalizeUin(raw);
    if (direct) return direct;
    // 部分 QQ 账号在 accounts.json 里只把 QQ 号存在 name 字段。
    const name = String(account?.name || '').trim();
    return /^\d{5,20}$/.test(name) ? name.replace(/^0+/, '') || '0' : '';
}

function isWhitelistedUin(uin: string): boolean {
    return !!uin && quickLoginWhitelist().includes(normalizeUin(uin));
}

/** 仅供测试重置进程内的「服务不支持」标记。 */
function resetQqCodeRefreshState(): void {
    unsupported = false;
}

/**
 * 当前进程能否对 QQ 账号做免扫码重签（掉线重登的准入条件）。
 *
 * 需要启用 QQ 扫码服务并填好 NapCat 地址与签名；一旦探测到该服务不支持
 * 免扫码重签（标准 qq-miniapp-auth 就是这种），这里直接返回 false，
 * 避免掉线后反复重登必然失败、把账号日志刷满。
 * 传入 accountId 时额外要求该账号在快速登录白名单内。
 */
function isQqCodeRefreshConfigured(accountId?: unknown): boolean {
    if (unsupported) return false;
    if (!loginSettings()) return false;
    if (accountId === undefined) return true;
    const accounts = (store.getAccounts().accounts || []);
    const account = accounts.find((item: any) => String(item.id) === String(accountId));
    return !!(account && isWhitelistedUin(accountUin(account)));
}

function webUiBase(): string {
    return String(process.env.NAPCAT_WEBUI_URL || 'http://127.0.0.1:6099/api').trim().replace(/\/+$/, '');
}

/** 每次重新登录 WebUI：NapCat 外部重启后签名密钥会变，缓存 credential 会整段 401。 */
async function napCatWebUiCredential(): Promise<string> {
    const tokenFile = String(process.env.NAPCAT_TOKEN_FILE || '').trim();
    let token = '';
    try { if (tokenFile) token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch {}
    if (!token) token = String(process.env.NAPCAT_WEBUI_TOKEN || '').trim();
    if (!token) throw new Error('NapCat WebUI token 不可用');
    const hash = crypto.createHash('sha256').update(`${token}.napcat`).digest('hex');
    const res = await axios.post(`${webUiBase()}/auth/login`, { hash }, {
        timeout: WEBUI_TIMEOUT_MS, validateStatus: () => true,
    });
    const cred = String(res?.data?.data?.Credential || res?.data?.Credential || '').trim();
    if (!cred) throw new Error(`NapCat WebUI 登录失败: ${res?.data?.message || res?.status || 'unknown'}`);
    return cred;
}

async function webUiPost(cred: string, apiPath: string, body: any = {}): Promise<any> {
    const res = await axios.post(`${webUiBase()}${apiPath}`, body, {
        timeout: WEBUI_TIMEOUT_MS, validateStatus: () => true,
        headers: { Authorization: `Bearer ${cred}`, 'Content-Type': 'application/json' },
    });
    return res?.data || {};
}

/** 插件 /current-uin 才是 /miniapp 签码时真正使用的会话（WebUI GetQQLoginInfo 可能滞后）。 */
async function pluginCurrentUin(endpoint: string, pluginToken: string): Promise<string> {
    try {
        const res = await axios.get(`${endpoint.replace(/\/+$/, '')}/current-uin`, {
            timeout: WEBUI_TIMEOUT_MS, validateStatus: () => true,
            headers: pluginToken ? { Authorization: `Bearer ${pluginToken}` } : {},
        });
        return normalizeUin(res?.data?.uin);
    } catch {
        return '';
    }
}

let quickLoginInFlight: Promise<{ ok: boolean; error?: string; needsRescan?: boolean }> | null = null;
let quickLoginInTargetUin = '';
let lastQuickLoginAt = 0;
/**
 * 跨号补码串行链。NapCat 单实例只能登录一个 QQ，两个号同时掉线并发补 Code
 * 会在切号窗口里互相签到对方的会话，导致两进程以同一身份登录并触发 KickoutNotify。
 * 这里把「确保 NapCat 登录目标号 + 签 Code + 写回账号」整段串行，第二个号等
 * 第一个号完整写完再开始切号，绝不并发。
 */
let codeRefreshChain: Promise<unknown> = Promise.resolve();
function runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const result = codeRefreshChain.then(task, task);
    codeRefreshChain = result.then(() => {}, () => {});
    return result;
}

/** 账号在小程序 1112386029 下的 openId：优先显式字段，其次从头像 URL 提取。 */
function expectedOpenIdOf(account: any): string {
    const direct = String(account?.openId || '').trim().toUpperCase();
    if (direct) return direct;
    const m = String(account?.avatar || '').match(/\/qqapp\/\d+\/([0-9A-Fa-f]{16,64})\//);
    return m ? m[1].toUpperCase() : '';
}

/**
 * 仅对白名单 QQ 号：需要补 Code 时让 NapCat 快速登录到该号并常驻。
 *
 * 关键约束：
 *  - 先预检 GetQuickLoginListNew.isQuickLogin，列表里没有就报需扫码，绝不盲重启；
 *  - NapCat 已登录其它号且目标号在白名单内时，预检通过后按需切号（重启一次 Worker）；
 *  - QQ 核心未就绪时最多重启 NapCat 一次，不做循环重试；
 *  - 切号期间持锁，避免 supervisor 的快登自愈同时抢登录态；
 *  - 成功后保持常驻，后续同一号补 Code 零切号。
 */
async function ensureQuickLoginForUin(uin: string, settings: any): Promise<{ ok: boolean; error?: string; needsRescan?: boolean }> {
    if (!isWhitelistedUin(uin)) return { ok: false, error: '目标 QQ 号不在自动快速登录白名单内' };
    // 扫码暂停期禁止自动切号/写回 autoLoginAccount，否则会把 NapCat 从 waiting_qrcode
    // 顶掉，造成 GetQQLoginQrcode 反复报 QRCode Get Error。
    try {
        const pausedFlag = require('path').resolve(__dirname, '../../../../autostart/napcat-paused.flag');
        if (require('fs').existsSync(pausedFlag)) {
            return { ok: false, needsRescan: true, error: 'NapCat 扫码暂停中，禁止自动切号' };
        }
    } catch {}
    if (Date.now() - lastQuickLoginAt < QUICK_LOGIN_COOLDOWN_MS) {
        try {
            const c = await napCatWebUiCredential();
            const st = (await webUiPost(c, '/QQLogin/CheckLoginStatus')).data || {};
            if (st.isLogin === true) {
                const cur = await pluginCurrentUin(settings.endpoint, settings.signature);
                if (cur && cur === uin) return { ok: true };
            }
        } catch {}
        // 目标号不是当前 NapCat 登录号：等上一个号的切号冷却结束再切，
        // 而不是直接报错——同批掉线的第二个号也需要切过去签自己的 Code。
        const remain = QUICK_LOGIN_COOLDOWN_MS - (Date.now() - lastQuickLoginAt);
        if (remain > 0) await sleep(remain);
    }
    if (quickLoginInFlight) {
        if (quickLoginInTargetUin === uin) return quickLoginInFlight;
        await quickLoginInFlight.catch(() => {});
    }
    quickLoginInTargetUin = uin;
    quickLoginInFlight = (async (): Promise<{ ok: boolean; error?: string; needsRescan?: boolean }> => {
        acquireQuickSwitchLock();
        let cred = await napCatWebUiCredential();
        let st = (await webUiPost(cred, '/QQLogin/CheckLoginStatus')).data || {};
        if (st.isLogin === true) {
            const cur = await pluginCurrentUin(settings.endpoint, settings.signature);
            if (cur && cur !== uin) {
                // 按需切号：只有快登列表里仍有目标号的有效凭据才切，避免耗尽剩余登录态。
                const list = (await webUiPost(cred, '/QQLogin/GetQuickLoginListNew')).data || [];
                const entry = (Array.isArray(list) ? list : []).find(
                    (item: any) => normalizeUin(item?.uin) === uin && item?.isQuickLogin === true,
                );
                if (!entry) {
                    return {
                        ok: false,
                        needsRescan: true,
                        error: `快速登录列表中没有 ${maskUin(uin)} 的有效登录态（本地凭据已被 QQ 服务端作废），需手机扫码重新建立`,
                    };
                }
                await webUiPost(cred, '/QQLogin/SetQuickLoginQQ', { uin });
                await webUiPost(cred, '/QQLogin/RestartNapCat');
                await sleep(QUICK_SWITCH_SETTLE_MS);
                cred = await napCatWebUiCredential();
                for (let i = 0; i < QUICK_SWITCH_MAX_POLLS; i++) {
                    st = (await webUiPost(cred, '/QQLogin/CheckLoginStatus')).data || {};
                    if (st.isLogin === true) break;
                    await sleep(QUICK_SWITCH_POLL_MS);
                }
                if (st.isLogin !== true) {
                    return { ok: false, error: `NapCat 切号到 ${maskUin(uin)} 未成功（phase=${st.loginPhase || 'unknown'}）` };
                }
                const switched = await pluginCurrentUin(settings.endpoint, settings.signature);
                if (switched && switched !== uin) {
                    return { ok: false, error: `NapCat 切号后实际登录号(${maskUin(switched)})与目标号不一致` };
                }
                lastQuickLoginAt = Date.now();
                return { ok: true };
            }
            lastQuickLoginAt = Date.now();
            return { ok: true };
        }
        const list = (await webUiPost(cred, '/QQLogin/GetQuickLoginListNew')).data || [];
        const entry = (Array.isArray(list) ? list : []).find(
            (item: any) => normalizeUin(item?.uin) === uin && item?.isQuickLogin === true,
        );
        if (!entry) {
            // 服务端已作废本地凭据：QQ 把这个号从快登列表移除了。
            // 这时任何重试都无法恢复，必须手机扫码重建——标记出来，
            // 让面板/日志明确显示「需重新扫码」，而不是反复空转刷屏。
            return {
                ok: false,
                needsRescan: true,
                error: `快速登录列表中没有 ${maskUin(uin)} 的有效登录态（本地凭据已被 QQ 服务端作废），需手机扫码重新建立`,
            };
        }
        await webUiPost(cred, '/QQLogin/SetQuickLoginQQ', { uin });
        for (let i = 0; i < 8; i++) {
            await sleep(5000);
            st = (await webUiPost(cred, '/QQLogin/CheckLoginStatus')).data || {};
            if (st.isLogin === true) break;
        }
        if (st.isLogin !== true && st.coreReady !== true) {
            await webUiPost(cred, '/QQLogin/RestartNapCat');
            await sleep(QUICK_SWITCH_SETTLE_MS);
            cred = await napCatWebUiCredential();
            await webUiPost(cred, '/QQLogin/SetQuickLoginQQ', { uin });
            for (let i = 0; i < QUICK_SWITCH_MAX_POLLS; i++) {
                await sleep(QUICK_SWITCH_POLL_MS);
                st = (await webUiPost(cred, '/QQLogin/CheckLoginStatus')).data || {};
                if (st.isLogin === true) break;
            }
        }
        if (st.isLogin !== true) {
            return { ok: false, error: `NapCat 快速登录未成功（phase=${st.loginPhase || 'unknown'}）` };
        }
        const cur = await pluginCurrentUin(settings.endpoint, settings.signature);
        if (cur && cur !== uin) {
            return { ok: false, error: `NapCat 实际登录号(${maskUin(cur)})与目标号不一致` };
        }
        lastQuickLoginAt = Date.now();
        return { ok: true };
    })().finally(() => {
        quickLoginInFlight = null;
        quickLoginInTargetUin = '';
        releaseQuickSwitchLock();
    });
    return quickLoginInFlight;
}

async function tryRefreshQqGameCode(accountId: unknown): Promise<QqCodeRefreshResult> {
    return runSerialized(() => refreshQqGameCode(accountId));
}

async function refreshQqGameCode(accountId: unknown): Promise<QqCodeRefreshResult> {
    if (unsupported) return { ok: false, skipped: true, error: '当前 QQ 授权服务不支持免扫码重签' };
    const settings = loginSettings();
    if (!settings) return { ok: false, skipped: true, error: '未启用 QQ 扫码服务' };

    const accounts = (store.getAccounts().accounts || []);
    const account = accounts.find((item: any) => String(item.id) === String(accountId));
    if (!account) return { ok: false, error: '账号不存在' };

    // 只允许白名单内的 QQ 号触发自动快速登录与免扫码签 Code。
    const expectedUin = accountUin(account);
    if (!isWhitelistedUin(expectedUin)) {
        return { ok: false, skipped: true, error: `QQ ${maskUin(expectedUin)} 未启用快速登录自动补码` };
    }

    // 白名单账号：补码前确保 NapCat 已快速登录到目标号并常驻（已登录则零切号）。
    try {
        const quick = await ensureQuickLoginForUin(expectedUin, settings);
        if (!quick.ok) {
            return { ok: false, needsRescan: quick.needsRescan, error: quick.error || 'NapCat 快速登录未就绪' };
        }
    } catch (error: any) {
        return { ok: false, error: `NapCat 快速登录异常: ${String((error && error.message) || error)}` };
    }

    // 仓库内置 NapCat 插件走 /miniapp（endpoint 已含插件前缀）；
    // 外部服务默认走 /api/qq/miniapp/code，可用 FARM_QQ_CODE_REFRESH_PATH 指定。
    const envPath = String(process.env.FARM_QQ_CODE_REFRESH_PATH || '').trim();
    const path = settings.fromEnv
        ? '/miniapp'
        : (envPath.startsWith('/plugin/qq-miniapp-openauth/api')
            ? (envPath.slice('/plugin/qq-miniapp-openauth/api'.length) || '/miniapp')
            : (envPath || '/api/qq/miniapp/code'));
    // 内置插件 /miniapp 忽略请求里的 uin，签发的永远是「当前 NapCat 登录那个 QQ」，
    // 回包也没有顶层 uin（只有 code / openId）。签码前再用 /current-uin 强校验一次
    // 实际会话，避免切号窗口里把 A 的 Code 写进 B，进而两号互踢。
    const isBuiltinPlugin = settings.fromEnv || path === '/miniapp' || /qq-miniapp-openauth/i.test(settings.endpoint);
    if (isBuiltinPlugin) {
        const currentUin = await pluginCurrentUin(settings.endpoint, settings.signature);
        if (!currentUin || currentUin !== expectedUin) {
            return {
                ok: false,
                error: `NapCat 当前登录号(${maskUin(currentUin) || '未知'})与目标号(${maskUin(expectedUin)})不一致，已拒绝签码，避免串号`,
            };
        }
    }
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-API-Signature': settings.signature,
    };
    // 内置插件使用 Bearer token 鉴权；未额外配置时省略，由插件自行放行。
    const pluginToken = String(process.env.FARM_NAPCAT_PLUGIN_TOKEN || '').trim();
    if (pluginToken) headers.Authorization = `Bearer ${pluginToken}`;

    try {
        const response = await axios.post(`${settings.endpoint}${path}`, {
            appId: QQ_MINIAPP_APP_ID,
            taskId: '',
            uin: expectedUin,
        }, {
            timeout: REQUEST_TIMEOUT_MS,
            validateStatus: () => true,
            headers,
        });
        const data = response?.data;
        const code = extractCode(data);
        if (code) {
            // 内置 NapCat 插件的 /miniapp 忽略请求里的 uin，签发的永远是
            // 「当前 NapCat 里登录那个 QQ」的 Code，并把真实 uin 一并回传。
            // 我们之前拿到 Code 就直接写盘，两个 QQ 账号（或在 NapCat 里换过号）时
            // 会把 A 的 Code 写进 B 的账号，然后以 B 的名义跑 A 的农场，面板完全不报错。
            // 这里做一次守卫：两边都能解析出 uin 且不一致时拒绝写入。
            const issuedUin: string = normalizeUin(data?.uin || data?.selfUin);
            if (issuedUin && expectedUin && issuedUin !== expectedUin) {
                return {
                    ok: false,
                    error: `QQ 授权服务返回的账号(${maskUin(issuedUin)})与当前账号(${maskUin(expectedUin)})不一致，已拒绝写入。`
                        + '请确认 NapCat 里登录的是同一个 QQ。',
                };
            }
            // 内置插件回包不含 uin，但带 openId；跟账号头像里的 qqapp/<appId>/<openId> 比对，
            // 即使 /current-uin 在切号瞬间滞后，也不会把别的号的 Code 写进本账号。
            const issuedOpenId = String(data?.openId || data?.openID || data?.openid || '').trim().toUpperCase();
            const expectedOpenId = expectedOpenIdOf(account);
            if (issuedOpenId && expectedOpenId && issuedOpenId !== expectedOpenId) {
                return {
                    ok: false,
                    error: `QQ 授权服务返回的 openId 与当前账号(${maskUin(expectedUin)})不一致，已拒绝写入，避免串号`,
                };
            }
            store.addOrUpdateAccount({ id: String(account.id), code });
            return { ok: true, code };
        }
        const reason = String(data?.code || data?.error || '').trim();
        // 只有明确的「服务不支持免扫码重签」才永久停止探测；其余失败（含 NapCat
        // 掉线、临时 5xx）保留重试机会，由掉线重登的次数闸门限流。
        if (UNSUPPORTED_CODES.test(reason)) unsupported = true;
        return { ok: false, skipped: unsupported, error: reason || 'QQ 授权服务未返回新 Code' };
    }
    catch (error: any) {
        return { ok: false, error: String((error && error.message) || 'QQ Code 重签请求失败') };
    }
}

module.exports = {
    QQ_MINIAPP_APP_ID,
    tryRefreshQqGameCode,
    isQqCodeRefreshConfigured,
    resetQqCodeRefreshState,
};
