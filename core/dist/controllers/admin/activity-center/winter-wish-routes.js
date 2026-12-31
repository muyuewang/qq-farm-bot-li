"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mountWinterWishActivityRoutes = mountWinterWishActivityRoutes;
function mountWinterWishActivityRoutes({ app, ctx, withAccount, mountGet }) {
    mountGet('/api/activity-center/winter-wish', 'getWinterWishActivity');
    app.post('/api/activity-center/winter-wish/draw', withAccount((accountId, req) => (ctx.provider.drawWinterWish(accountId, req.body?.count ?? 1))));
    app.post('/api/activity-center/winter-wish/exchange', withAccount((accountId, req) => (ctx.provider.exchangeWinterWishGoods(accountId, req.body?.goodsId, req.body?.count ?? 1))));
}
//# sourceMappingURL=winter-wish-routes.js.map