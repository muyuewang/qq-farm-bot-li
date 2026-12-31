"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_crypto_1 = __importDefault(require("node:crypto"));
const service_1 = require("../../services/wx-login/service");
const task_expiry_1 = require("../../services/wx-login/appstore2/task-expiry");
const { createAuthRequired } = require('./middleware');
const store = require('../../models/store');
const { listChannels, getChannel, isChannelAvailable } = require('../../services/wx-login/channels/registry');
const TARGET_APP_ID = 'wx5306c5978fdb76e4';
const TASK_TTL_MS = 110_000;
const tasks = new Map();
const wxLogin = new service_1.WxLoginService();
function destroy(task) {
    if (task.cleanupTimer) {
        clearTimeout(task.cleanupTimer);
        task.cleanupTimer = undefined;
    }
    wxLogin.destroy(task.session);
    task.code = undefined;
    tasks.delete(task.id);
}
function publicTask(task) {
    const channel = getChannel(task.session.channel);
    return {
        task_id: task.id,
        app_id: TARGET_APP_ID,
        status: task.status,
        channel: channel.id,
        channel_label: channel.label,
        can_refresh: channel.canRefresh,
        expires_at: Math.floor((task.createdAt + TASK_TTL_MS) / 1000),
    };
}
function findTask(req, res) {
    const task = tasks.get(String(req.params.taskId || ''));
    if (!task || Date.now() - task.createdAt > TASK_TTL_MS) {
        if (task)
            destroy(task);
        res.status(404).json({ ok: false, error: 'Login task not found or expired' });
        return null;
    }
    return task;
}
async function createTask(channelId) {
    const { session, qr } = await wxLogin.createQrSession(channelId);
    const task = { id: node_crypto_1.default.randomBytes(32).toString('hex'), createdAt: Date.now(), status: 'waiting', session, qr };
    tasks.set(task.id, task);
    if (session.channel === 'appstore2') {
        task.cleanupTimer = (0, task_expiry_1.scheduleUnrefTimer)(TASK_TTL_MS + 1_000, () => {
            if (tasks.get(task.id) === task)
                destroy(task);
        });
    }
    return task;
}
async function poll(task) { if (task.status === 'authorized' || task.status === 'ready_for_code')
    return; task.status = await wxLogin.poll(task.session); }
async function confirm(task) {
    if (task.status !== 'authorized')
        throw new Error('Waiting for scan authorization');
    await wxLogin.confirm(task.session);
    task.status = 'ready_for_code';
}
async function consumeCode(task, accountId) { if (task.status !== 'ready_for_code')
    throw new Error('Login code is not ready'); task.code = await wxLogin.issueCode(task.session, TARGET_APP_ID, accountId); }
function mountWxLoginRoutes(app, ctx) {
    app.use('/api/wx-login', createAuthRequired(ctx));
    // 渠道列表由注册表下发：顺序、展示名、失效标记都在后端一处维护。
    app.get('/api/wx-login/channels', (_req, res) => {
        res.json({ ok: true, data: { channels: listChannels(), default_channel: getChannel().id } });
    });
    app.post('/api/wx-login/tasks', async (req, res) => {
        if (req.body?.app_id && req.body.app_id !== TARGET_APP_ID)
            return res.status(400).json({ ok: false, error: 'Unsupported app_id' });
        const requested = req.body?.channel;
        if (requested !== undefined && typeof requested !== 'string')
            return res.status(400).json({ ok: false, error: 'Unsupported channel' });
        if (typeof requested === 'string' && requested && !listChannels().some((item) => item.id === requested)) {
            return res.status(400).json({ ok: false, error: 'Unsupported channel' });
        }
        // 失效渠道在界面上已置灰，这里再挡一次，避免绕过前端拿到必然失败的二维码。
        if (typeof requested === 'string' && requested && !isChannelAvailable(requested)) {
            return res.status(400).json({ ok: false, error: '该扫码渠道已停用，请改用腾讯手游助手或雷电模拟器' });
        }
        try {
            const task = await createTask(typeof requested === 'string' ? requested : undefined);
            res.json({ ok: true, data: { ...publicTask(task), qr_url: `/api/wx-login/tasks/${task.id}/qr` } });
        }
        catch (error) {
            res.status(502).json({ ok: false, error: error.message });
        }
    });
    app.get('/api/wx-login/tasks/:taskId/qr', (req, res) => { const task = findTask(req, res); if (task)
        res.type('jpeg').send(task.qr); });
    app.delete('/api/wx-login/tasks/:taskId', (req, res) => {
        const task = tasks.get(String(req.params.taskId || ''));
        if (!task)
            return res.status(404).json({ ok: false, error: 'Login task not found or expired' });
        destroy(task);
        return res.json({ ok: true });
    });
    app.get('/api/wx-login/tasks/:taskId/status', async (req, res) => { const task = findTask(req, res); if (!task)
        return; try {
        if (!task.pending)
            task.pending = poll(task).finally(() => { task.pending = undefined; });
        await task.pending;
        const data = publicTask(task);
        if (task.status === 'cancelled' || task.status === 'expired')
            destroy(task);
        res.json({ ok: true, data });
    }
    catch (error) {
        task.status = 'failed';
        destroy(task);
        res.status(502).json({ ok: false, error: error.message });
    } });
    app.post('/api/wx-login/tasks/:taskId/confirm', async (req, res) => { const task = findTask(req, res); if (!task)
        return; try {
        if (!task.pending)
            task.pending = confirm(task).finally(() => { task.pending = undefined; });
        await task.pending;
        res.json({ ok: true, data: publicTask(task) });
    }
    catch (error) {
        task.status = 'failed';
        destroy(task);
        res.status(502).json({ ok: false, error: error.message });
    } });
    app.post('/api/wx-login/tasks/:taskId/code', async (req, res) => {
        const task = findTask(req, res);
        if (!task)
            return;
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const accountId = String(body.account_id || body.accountId || '').trim();
            if (!task.pending)
                task.pending = consumeCode(task, accountId).finally(() => { task.pending = undefined; });
            await task.pending;
            // 续期凭据随 Code 一起下发：前端在新增/重新登录账号时一并提交，之后就能免扫码续期。
            const channel = getChannel(task.session.channel);
            const credential = {
                wxid: task.session.openid || '',
                refreshtoken: task.session.refreshtoken || '',
                accesstoken: task.session.accesstoken || '',
                loginBuffer: task.session.loginBuffer || '',
                expires_in: Number(task.session.expires_in) || 0,
                expires_at: Number(task.session.expires_at) || 0,
                wxCredentialRefreshedAt: Number(task.session.expires_at) ? Date.now() : 0,
                // 渠道随凭据一起落库：续期端点按渠道分派，一次性票据渠道跳过自动连回。
                wxLoginProvider: channel.id,
                canRefresh: channel.canRefresh,
                hostAppId: task.session.hostAppId || '',
                // 应用宝渠道的注册 guid 随凭据落库（审计与风控留痕），旧渠道为空串。
                wxLoginGuid: String(task.session.providerData?.guid || ''),
            };
            // 只要拿到长效凭证就写回：部分环境不回传 refreshtoken，
            // 但 loginBuffer 仍可直接换 Code，不能因为缺 refreshtoken 就丢掉整套凭据。
            let credentialSaveError = '';
            let codeSavedToAccount = false;
            if (accountId && (credential.refreshtoken || credential.loginBuffer)) {
                // 编辑重扫场景：直接把新凭据写回账号，避免只更新 Code 导致下次续期用旧 token。
                try {
                    store.addOrUpdateAccount({
                        id: accountId,
                        code: task.code,
                        wxid: credential.wxid,
                        refreshtoken: credential.refreshtoken,
                        accesstoken: credential.accesstoken,
                        loginBuffer: credential.loginBuffer,
                        wxLoginProvider: credential.wxLoginProvider,
                        wxLoginGuid: credential.wxLoginGuid,
                        expires_in: credential.expires_in,
                        expires_at: credential.expires_at,
                        wxCredentialRefreshedAt: credential.wxCredentialRefreshedAt,
                        wxCredentialLastAttemptAt: Date.now(),
                        wxCredentialRefreshError: '',
                    });
                    codeSavedToAccount = true;
                }
                catch (error) {
                    // 账号不存在时 addOrUpdateAccount 是静默跳过（不抛错），能走到这里
                    // 说明是写盘失败：长效凭据没落盘，重启后必然丢，不能回报成功让前端
                    // 以为免扫码续期已经生效。同时把原因落日志，别只靠前端 toast。
                    credentialSaveError = String((error && error.message) || error);
                    console.error(`[微信登录] 账号 ${accountId} 长效凭据保存失败：${credentialSaveError}`);
                }
            }
            // 告诉前端这次 Code 是否已经随长效凭据写回账号：编辑态重扫时
            // POST /api/accounts 会收到同一个 Code，不能因此被当成「用过旧码」拒绝。
            const data = { openid: task.session.openid, app_id: TARGET_APP_ID, code: task.code, nickname: task.session.nickname || '', credential, code_saved: codeSavedToAccount, err_msg: 'login:ok' };
            destroy(task);
            if (credentialSaveError) {
                return res.status(500).json({ ok: false, error: `凭据保存失败，请重试：${credentialSaveError}` });
            }
            res.json({ ok: true, data });
        }
        catch (error) {
            task.status = 'failed';
            destroy(task);
            res.status(502).json({ ok: false, error: error.message });
        }
    });
}
module.exports = { mountWxLoginRoutes };
//# sourceMappingURL=wx-login-routes.js.map