import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 密友（CloseFriendService）只读路由。
 *
 * 只暴露读取能力：每周亲密度额度、密友列表、申请列表、互动记录。
 * 投放互动道具 / 申请 / 通过等写操作没有抓包样本，这里不提供入口。
 */

const { getAccId, handleApiError } = require('./middleware');

function mountCloseFriendRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/close-friend', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        const force = req.query.refresh === 'true' || req.query.refresh === '1';
        try {
            const data = await ctx.provider.getCloseFriendOverview(id, force);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });
}

module.exports = { mountCloseFriendRoutes };
