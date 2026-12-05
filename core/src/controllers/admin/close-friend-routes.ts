import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 密友（CloseFriendService）路由。
 *
 * 读：每周亲密度额度、密友列表、申请列表、互动记录。
 * 写：申请 / 接受 / 拒绝 / 解除 / 改称谓 / 标记申请已读。
 * 写操作的请求体已用 TSDK 还原明文，字段见 proto 注释，均为「目标 gid（+ 关系类型/称谓）」。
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

    // 发送建立关系申请；relationType 默认 3（兄弟，唯一有抓包实证的取值）。
    app.post('/api/close-friend/apply', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.applyCloseFriend(id, req.body?.gid, req.body?.relationType);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/close-friend/accept', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.acceptCloseFriend(id, req.body?.gid);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/close-friend/reject', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.rejectCloseFriend(id, req.body?.gid);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/close-friend/dissolve', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.dissolveCloseFriend(id, req.body?.gid);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/close-friend/remark', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.setCloseFriendRemark(id, req.body?.gid, req.body?.remark);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/close-friend/applications/viewed', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.markCloseFriendApplicationsViewed(id, req.body?.gids);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });
}

module.exports = { mountCloseFriendRoutes };
