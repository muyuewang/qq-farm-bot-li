import type { LoginSettings } from '../../types/config';
export {};

const axios = require('axios').default;
const store = require('../../models/store');
const crypto = require('node:crypto');
const fs = require('node:fs');
const QRCode = require('qrcode');

const QQ_MINIAPP_APP_ID = '1112386029';
const REQUEST_TIMEOUT_MS = 120_000;
// 二维码刷新/获取必须快速失败：NapCat 核心卡住时 120s 超时会把扫码任务吊死，
// 同时让扫码锁一直不释放，supervisor 连二维码导出都会被跳过。
const QR_REQUEST_TIMEOUT_MS = 20_000;
// 扫码锁最长存活时间：进程异常退出或请求被取消时兜底释放，避免永久阻断自愈。
const SCAN_LOCK_MAX_AGE_MS = 10 * 60_000;
const TTL_MS = 120000;
const TOKEN_FILE = process.env.NAPCAT_TOKEN_FILE || '/app/napcat-auth/token';
// 独立扫码实例：主 NapCat(6099) 常驻登录两个 QQ 号，扫码取码走专用实例(6098)，
// 两者互不干扰，做到「账号在线」与「随时可出二维码」同时成立。
const QR_TOKEN_FILE = process.env.NAPCAT_QR_TOKEN_FILE || TOKEN_FILE;
// 常驻 QQ 号：由部署侧（supervisor）通过 FARM_QQ_ALWAYS_ONLINE_UIN 注入。
// NapCat 靠 webui.json:autoLoginAccount 在重启/Worker 重启后自动快登这个号，
// 因此扫码流程收尾时绝不能把它清空——清空后 NapCat 就再也回不到常驻在线状态
// （2026-12-26 22:44 的事故：扫码取码后 logout() 清了 autoLoginAccount，
//  随后 Worker 因网络超时重启，停在 waiting_qrcode 空转，常驻自愈也被 supervisor 一并跳过）。
const ALWAYS_ONLINE_UIN = String(process.env.FARM_QQ_ALWAYS_ONLINE_UIN || '').trim();
// 免扫码自动补码白名单：扫到其中任意号都保留 NapCat 会话，
// 并把 autoLoginAccount 指向它，确保下次重启自动快登同一个号。
const AUTO_QUICK_LOGIN_UINS = String(process.env.FARM_QQ_AUTO_QUICK_LOGIN_UINS || '')
    .split(/[,\s]+/).map(u => u.trim()).filter(Boolean);
// 扫码进行中的锁文件：core 在跑 QQ 扫码任务期间创建，supervisor 看到它就跳过
// NapCat 快速登录自愈，避免两边同时操作同一个 QQ 登录态把扫码流程搅黄。
const SCAN_LOCK_FILE = String(process.env.FARM_QQ_SCAN_LOCK_FILE || '').trim();

let webUiCredential = '';

// 全局任务存储
declare global {
    var _qqLoginTask: {
        id: string;
        owner: string;
        status: QqLoginTaskStatus;
        qrImage: string;
        expiresAt: number;
        user?: any;
        result?: { code: string; uin: string; nickname: string };
        cleanupPromise?: Promise<void>;
    } | undefined;
}

export type QqLoginTaskStatus
    = 'waiting_scan'
    | 'scanned'
    | 'confirmed'
    | 'cancelled'
    | 'expired'
    | 'failed'
    | 'cleaning'
    | 'cleanup_failed';

export interface QqLoginTask {
    taskId: string;
    status: QqLoginTaskStatus;
    qrImage: string;
    expiresAt: number;
}

function authToken(): string {
    try {
        return fs.readFileSync(QR_TOKEN_FILE, 'utf8').trim();
    } catch {
        return '';
    }
}

function napCatEndpoint(): string {
    return process.env.NAPCAT_QR_WEBUI_URL || process.env.NAPCAT_WEBUI_URL || 'http://napcat:6099/api';
}

function napCatOpenAuthEndpoint(): string {
    return process.env.NAPCAT_QR_OPENAUTH_URL || process.env.NAPCAT_OPENAUTH_URL || 'http://napcat:6099/plugin/qq-miniapp-openauth/api';
}

function loginSettings(): LoginSettings {
    const settings = store.getLoginSettings();
    if (!settings?.qqQrLogin)
        throw new Error('QQ扫码登录未开启');
    return settings;
}

function apiUrl(endpoint: string, path: string): string {
    return `${endpoint.replace(/\/+$/, '')}${path}`;
}

async function webUiLogin(): Promise<string> {
    if (webUiCredential) return webUiCredential;
    
    const token = authToken();
    if (!token) throw new Error('NapCat Token 文件不存在或为空');
    
    const hash = crypto.createHash('sha256').update(`${token}.napcat`).digest('hex');
    const endpoint = napCatEndpoint();
    
    console.log('[QQ Login] 尝试登录NapCat WebUI...');
    
    try {
        const response = await axios.post(apiUrl(endpoint, '/auth/login'), { hash }, {
            timeout: REQUEST_TIMEOUT_MS,
            validateStatus: status => status === 200,
            headers: { 'Content-Type': 'application/json' },
        });
        const credential = response?.data?.data?.Credential || '';
        if (!credential) throw new Error('NapCat WebUI 登录失败');
        webUiCredential = credential;
        console.log('[QQ Login] WebUI登录成功');
        return credential;
    } catch (error: any) {
        console.error('[QQ Login] WebUI登录失败:', error.message);
        throw new Error(`NapCat WebUI 登录失败: ${error.message}`);
    }
}

async function requestWebUI(path: string, body: any = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<any> {
    const credential = await webUiLogin();
    const endpoint = napCatEndpoint();
    try {
        const response = await axios.post(apiUrl(endpoint, path), body, {
            timeout: timeoutMs,
            validateStatus: status => status === 200,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${credential}`,
            },
        });
        const data = response?.data;
        if (data?.code !== undefined && Number(data.code) !== 0) {
            throw new Error(data.message || 'NapCat WebUI 请求失败');
        }
        return normalize(data);
    } catch (error: any) {
        if (/unauthorized|credential|凭证|认证/i.test(error.message)) {
            webUiCredential = '';
        }
        throw error;
    }
}

function normalize(value: any): any {
    if (!value || typeof value !== 'object') return value;
    return { ...value, ...(value.data || {}), ...(value.result || {}), ...(value.data?.result || {}) };
}

function hasQqSession(state: any): boolean {
    return state?.isLogin === true || state?.isOffline === true;
}

/** 扫码锁：告诉 supervisor「正在跑 QQ 扫码，别来抢登」。 */
function acquireScanLock(): void {
    if (!SCAN_LOCK_FILE) return;
    try { fs.writeFileSync(SCAN_LOCK_FILE, String(Date.now())); } catch {}
}

function releaseScanLock(): void {
    if (!SCAN_LOCK_FILE) return;
    try { fs.existsSync(SCAN_LOCK_FILE) && fs.unlinkSync(SCAN_LOCK_FILE); } catch {}
}

/** 清理超时残留锁：core 崩溃或请求中断时防止永久阻断 supervisor 自愈。 */
function releaseStaleScanLock(): void {
    if (!SCAN_LOCK_FILE) return;
    try {
        if (!fs.existsSync(SCAN_LOCK_FILE)) return;
        const ts = Number(fs.readFileSync(SCAN_LOCK_FILE, 'utf8').trim());
        if (!Number.isFinite(ts) || Date.now() - ts > SCAN_LOCK_MAX_AGE_MS) releaseScanLock();
    } catch {}
}

async function logout(): Promise<void> {
    const openAuthEndpoint = napCatOpenAuthEndpoint();
    const token = authToken();
    // 清除快速登录：扫码取码流程必须让 NapCat 停在 waiting_qrcode，
    // 若写回常驻号，重启后会自动快登并立刻离线，导致 GetQQLoginQrcode 持续报
    // "QRCode Get Error" 死循环。扫码成功后 adaptAfterQrLogin 会按实际扫码的号
    // 重新写回 autoLoginAccount，补码流程也会自行 SetQuickLoginQQ，不依赖此处保留。
    await requestWebUI('/QQLogin/SetQuickLoginQQ', { uin: '' }).catch(() => {});
    // 调用插件登出
    try {
        await axios.post(apiUrl(openAuthEndpoint, '/logout'), undefined, {
            timeout: 10000,
            headers: { 'Authorization': `Bearer ${token}` },
        });
    } catch {}    // 等待并确认登出
    await new Promise(resolve => setTimeout(resolve, 250));
    try {
        const state = await requestWebUI('/QQLogin/CheckLoginStatus');
        if (!hasQqSession(state)) return;
    } catch {}
    // 仍未登出，重启NapCat
    await resetNapcat();
}

async function resetNapcat(): Promise<void> {
    await requestWebUI('/QQLogin/RestartNapCat').catch(() => {});
    for (let i = 0; i < 24; i++) {
        await new Promise(resolve => setTimeout(resolve, i ? 250 : 1000));
        try {
            const state = await requestWebUI('/QQLogin/CheckLoginStatus');
            if (!hasQqSession(state)) return;
        } catch {}
    }
    console.warn('[QQ Login] NapCat 重启后仍未确认退出登录');
}

async function clearStaleSession(): Promise<void> {
    try {
        const state = await requestWebUI('/QQLogin/CheckLoginStatus');
        if (hasQqSession(state)) await logout();
    } catch (error: any) {
        if (!/QQ Is Logined/i.test(error.message)) return;
        await logout();
    }
}

function taskPublic(task: any) {
    return { taskId: task.id, status: task.status, qrImage: task.qrImage || '', expiresAt: task.expiresAt };
}

async function createLoginTask(): Promise<QqLoginTask> {
    loginSettings();
    releaseStaleScanLock();

    console.log('[QQ Login] 开始创建登录任务...');

    const current = globalThis._qqLoginTask;
    if (current && current.expiresAt > Date.now()) {
        if (current.status === 'cleaning') {
            throw new Error('上一账号正在清理 QQ 会话，请稍候');
        }
        if (current.status === 'cleanup_failed') {
            // 清理失败的任务，重启NapCat后重试
            await resetNapcat();
        } else {
            // 返回现有任务
            return taskPublic(current);
        }
    }
    // 上一个任务已过期：先清掉，避免旧任务残留卡住新扫码
    if (current) delete globalThis._qqLoginTask;

    // 清除旧的credential
    webUiCredential = '';

    // 上锁：扫码期间 supervisor 不要抢登，避免两方同时操作同一登录态
    acquireScanLock();

    try {
        // 清理可能存在的旧会话
        await clearStaleSession();

        // 刷新二维码（快速失败，不吊死任务）
        try {
            console.log('[QQ Login] 刷新二维码...');
            await requestWebUI('/QQLogin/RefreshQRcode', {}, QR_REQUEST_TIMEOUT_MS);
            await new Promise(resolve => setTimeout(resolve, 300));
        } catch (error: any) {
            console.log('[QQ Login] 刷新二维码失败，继续尝试获取:', error.message);
        }

        // 获取二维码
        console.log('[QQ Login] 获取二维码...');
        let result;
        try {
            result = await requestWebUI('/QQLogin/GetQQLoginQrcode', {}, QR_REQUEST_TIMEOUT_MS);
        } catch (error: any) {
            if (/QQ Is Logined/i.test(error.message)) {
                await logout();
            }
            await requestWebUI('/QQLogin/RefreshQRcode', {}, QR_REQUEST_TIMEOUT_MS);
            await new Promise(resolve => setTimeout(resolve, 300));
            result = await requestWebUI('/QQLogin/GetQQLoginQrcode', {}, QR_REQUEST_TIMEOUT_MS);
        }

        const raw = result.qrcode || result.qrCode || result.qrUrl || result.qr_url || result.image || result.base64;
        if (!raw) {
            console.error('[QQ Login] NapCat返回数据:', JSON.stringify(result));
            throw new Error('NapCat 未返回登录二维码（QQ 登录服务未就绪，请重启 NapCat 后重试）');
        }

        console.log('[QQ Login] 二维码获取成功');

        let qrImage: string;
        if (/^data:image\//i.test(raw)) {
            qrImage = raw;
        } else if (/^[a-z0-9+/]+={0,2}$/i.test(raw) && raw.length > 128) {
            qrImage = `data:image/png;base64,${raw}`;
        } else {
            qrImage = await QRCode.toDataURL(raw, { width: 280, margin: 1 });
        }

        const task = {
            id: crypto.randomBytes(18).toString('hex'),
            owner: '',
            status: 'waiting_scan' as QqLoginTaskStatus,
            qrImage,
            expiresAt: Date.now() + TTL_MS,
        };

        // 保存任务到全局变量
        globalThis._qqLoginTask = task;

        console.log('[QQ Login] 登录任务创建成功，ID:', task.id);

        return taskPublic(task);
    } catch (error) {
        // 关键：取码失败时立刻放锁，否则 supervisor 会一直跳过自愈与二维码导出
        releaseScanLock();
        throw error;
    }
}

async function queryLoginStatus(taskId: string): Promise<QqLoginTask> {
    loginSettings();
    const task = globalThis._qqLoginTask;
    
    if (!task || task.id !== taskId) {
        throw new Error('登录任务不存在或已过期');
    }
    
    if (task.result) return taskPublic(task);
    
    if (task.expiresAt <= Date.now()) {
        releaseScanLock();
        throw new Error('登录任务已过期');
    }
    
    const state = await requestWebUI('/QQLogin/CheckLoginStatus');
    const text = `${state.status || ''} ${state.message || ''}`.toLowerCase();
    
    if (state.isLogin === true) {
        task.status = 'confirmed';
        try {
            const user = normalize(await requestWebUI('/QQLogin/GetQQLoginInfo'));
            if (user.uin) {
                task.user = user;
            }
        } catch {}
    } else if (/scanned|待确认|等待确认/.test(text)) {
        task.status = 'scanned';
    } else if (/expired|timeout|过期|失效/.test(text)) {
        task.status = 'expired';
    }
    
    return taskPublic(task);
}

async function getMiniappCode(taskId: string): Promise<{ code: string; nickname: string }> {
    loginSettings();
    const task = globalThis._qqLoginTask;
    
    if (!task || task.id !== taskId) {
        throw new Error('登录任务不存在或已过期');
    }
    
    if (task.result) return { code: task.result.code, nickname: task.result.nickname };
    
    if (task.status !== 'confirmed') {
        throw new Error('请先完成 QQ 扫码确认');
    }
    
    const token = authToken();
    const openAuthEndpoint = napCatOpenAuthEndpoint();
    
    // 检查插件状态
    let ready = false;
    for (let i = 0; i < 40; i++) {
        try {
            const health = await axios.get(apiUrl(openAuthEndpoint, '/status'), {
                timeout: 5000,
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (health.data?.ok === true && health.data?.ready === true) {
                ready = true;
                break;
            }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    if (!ready) {
        throw new Error('QQ 已确认登录，但 NapCat 上下文尚未就绪，请稍后重试');
    }
    
    // 获取小程序授权码
    const result = await axios.post(apiUrl(openAuthEndpoint, '/miniapp'),
        { appId: QQ_MINIAPP_APP_ID, interactive: true },
        {
            timeout: REQUEST_TIMEOUT_MS,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
            },
        }
    );
    
    const authCode = String(result.data?.code || '').trim();
    if (!result.data?.ok || !authCode) {
        throw new Error(result.data?.error || 'NapCat 未返回小程序授权 Code');
    }
    
    // 保存结果
    task.result = {
        code: authCode,
        uin: String(result.data?.uin || task.user?.uin || '').trim(),
        nickname: String(result.data?.nickname || task.user?.nickname || '').trim(),
    };

    // 扫码 = 本地登录凭据已重建，之前因「凭据被服务端作废」而停手的
    // 自动重登需要重新武装，否则扫码成功后账号仍不会自动补 Code。
    const scannedUin = String(task.result?.uin || task.user?.uin || '').trim();
    try {
        const keepAlive = require('../wx-keepalive');
        keepAlive.clearQqRescanFlag(scannedUin);
    } catch {}

    // 登出NapCat临时会话，节省资源并避免QQ异地登录被封
    // 但常驻号不能登出：它必须保持在线，否则掉线时既没有会话签 Code，
    // NapCat 也会因为 autoLoginAccount 被清空而永久停在扫码空闲态。
    if (process.env.NAPCAT_QR_WEBUI_URL) {
        // 独立扫码实例不常驻登录：签完 Code 立刻登出回到 waiting_qrcode，
        // 保证面板随时点开「QQ扫码登录」都能立刻出码，且不影响主实例在线会话。
        console.log('[QQ Login] 独立扫码实例：授权码获取成功，登出回到 waiting_qrcode');
        task.status = 'cleaning';
        task.cleanupPromise = logout()
            .catch((error) => {
                task.status = 'cleanup_failed';
                console.error('[QQ Login] 登出失败:', error.message);
            })
            .finally(() => releaseScanLock());
    } else if (scannedUin && (scannedUin === ALWAYS_ONLINE_UIN || AUTO_QUICK_LOGIN_UINS.includes(scannedUin))) {
        console.log('[QQ Login] 授权码获取成功，保留常驻号会话:', scannedUin);
        // 只确保 autoLoginAccount 指向刚登录的号，绝不登出
        await requestWebUI('/QQLogin/SetQuickLoginQQ', { uin: scannedUin }).catch(() => {});
        task.status = 'cleaning';
        task.cleanupPromise = Promise.resolve();
        releaseScanLock();
    } else {
        console.log('[QQ Login] 获取授权码成功，登出NapCat会话...');
        task.status = 'cleaning';
        task.cleanupPromise = logout()
            .catch((error) => {
                task.status = 'cleanup_failed';
                console.error('[QQ Login] 登出失败:', error.message);
            })
            .finally(() => releaseScanLock());
    }
    
    return { code: authCode, nickname: task.result.nickname };
}

async function cancelLoginTask(taskId: string): Promise<void> {
    const task = globalThis._qqLoginTask;
    if (!task || task.id !== taskId) return;
    
    if (task.status === 'confirmed' || task.status === 'scanned') {
        await logout().catch(() => {});
    }
    releaseScanLock();
    delete globalThis._qqLoginTask;
}

export {
    cancelLoginTask,
    createLoginTask,
    getMiniappCode,
    QQ_MINIAPP_APP_ID,
    queryLoginStatus,
};
