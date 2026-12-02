import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const gameResourceSync = require('../../services/game-resource-sync');
const { loadConfigs } = require('../../config/gameConfig');
const { createAuthRequired, handleApiError } = require('./middleware');

function sendSyncError(res: Response, err: any): void {
    if (Number.isInteger(err?.statusCode)) {
        res.status(err.statusCode).json({
            ok: false,
            error: err?.message || '操作失败',
            code: err?.code,
        });
        return;
    }
    handleApiError(res, err);
}

async function reloadAll(ctx: AdminContext): Promise<{ reloadedWorkers: number; totalWorkers: number }> {
    if (typeof ctx.provider?.reloadAllGameConfigs === 'function') {
        return await ctx.provider.reloadAllGameConfigs();
    }
    loadConfigs();
    return { reloadedWorkers: 0, totalWorkers: 0 };
}

function mountGameResourceSyncRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    app.get('/api/system/game-resources/status', authRequired, async (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: gameResourceSync.getGameResourceSyncStatus() });
        } catch (err: any) {
            sendSyncError(res, err);
        }
    });

    app.post('/api/system/game-resources/scan', authRequired, async (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: gameResourceSync.scanLocalGameResourceSources() });
        } catch (err: any) {
            sendSyncError(res, err);
        }
    });

    app.post('/api/system/game-resources/sync', authRequired, async (req: Request, res: Response) => {
        try {
            const { status, done } = gameResourceSync.startGameResourceSync({
                sourceMode: req.body?.sourceMode,
                settingsJson: req.body?.settingsJson,
                forceAllImages: req.body?.forceAllImages === true,
            }, {
                reloadAllGameConfigs: () => reloadAll(ctx),
            });
            done?.catch?.(() => {});
            res.json({ ok: true, data: status });
        } catch (err: any) {
            sendSyncError(res, err);
        }
    });

    app.post('/api/system/game-resources/reset', authRequired, async (_req: Request, res: Response) => {
        try {
            const data = await gameResourceSync.resetGameResourceOverlay({
                reloadAllGameConfigs: () => reloadAll(ctx),
            });
            res.json({ ok: true, data });
        } catch (err: any) {
            sendSyncError(res, err);
        }
    });
}

module.exports = { mountGameResourceSyncRoutes };
