import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const gameResourceSync = require('../../services/game-resource-sync');
const plantImages = require('../../services/plant-images-bootstrap');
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

    // ---- 作物阶段贴图（plant_images） ----
    // 贴图不入 Git（约 34MB），部署服务器默认没有；启动时按来源清单后台补齐到覆盖层，
    // 否则作物在农场页只剩一张种子图，看不到生长阶段。
    app.get('/api/system/plant-images/status', authRequired, (_req: Request, res: Response) => {
        res.json({ ok: true, data: plantImages.getPlantPhaseImageStatus() });
    });

    app.post('/api/system/plant-images/ensure', authRequired, async (_req: Request, res: Response) => {
        try {
            const done = plantImages.ensurePlantPhaseImages({ onCompleted: () => reloadAll(ctx) });
            done?.catch?.(() => {});
            res.json({ ok: true, data: plantImages.getPlantPhaseImageStatus() });
        } catch (err: any) {
            sendSyncError(res, err);
        }
    });

    // 启动即检查一次：本地已有图时只有一次 existsSync 扫描，不会发网络请求。
    void plantImages.ensurePlantPhaseImages({ onCompleted: () => reloadAll(ctx) })?.catch?.(() => {});
}

module.exports = { mountGameResourceSyncRoutes };
