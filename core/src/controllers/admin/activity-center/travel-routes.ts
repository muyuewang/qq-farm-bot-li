import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501）。
 * 字段与动作来源见 docs/travel-protocols.md。
 */
export function mountTravelActivityRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/travel', 'getTravelActivity');
    mountGet('/api/activity-center/travel/map', 'getTravelMap');
    mountGet('/api/activity-center/travel/diaries', 'getTravelDiaries');
    mountGet('/api/activity-center/travel/pass', 'getTravelPass');
    // 领取成长基金档位（operate_type 76，一次领掉全部可领档）。
    app.post('/api/activity-center/travel/pass/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelPass(accountId)
    )));
    // 出发：foodId / toyId / dogId 缺省用配置默认值，foodCount 可多份（每份叠加时长）。
    // 同游出发时再带 companionUid + inviteCode（抓包 field 4/5/6）。
    app.post('/api/activity-center/travel/place', withAccount((accountId: string, req: Request) => (
        ctx.provider.placeTravelItem(accountId, {
            foodId: req.body?.foodId,
            foodCount: req.body?.foodCount,
            toyId: req.body?.toyId,
            toyCount: req.body?.toyCount,
            dogId: req.body?.dogId,
            companionUid: req.body?.companionUid,
            inviteCode: req.body?.inviteCode,
        })
    )));
    // 邀请好友同游：uid 必填（好友 uid 数字串）。
    app.post('/api/activity-center/travel/invite/send', withAccount((accountId: string, req: Request) => (
        ctx.provider.sendTravelInvite(accountId, req.body?.uid)
    )));
    // 接受 / 拒绝同游邀请：方法名尚未经抓包证实，失败时错误信息会带服务端原文。
    app.post('/api/activity-center/travel/invite/accept', withAccount((accountId: string, req: Request) => (
        ctx.provider.acceptTravelInvite(accountId, req.body?.uid)
    )));
    app.post('/api/activity-center/travel/invite/refuse', withAccount((accountId: string, req: Request) => (
        ctx.provider.refuseTravelInvite(accountId, req.body?.uid)
    )));
    app.post('/api/activity-center/travel/initial/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelInitialItem(accountId)
    )));
    // 领取宠物寄回的信（TravelService.ClaimLetter，请求 {letter_state:1}），回包是奖励道具。
    app.post('/api/activity-center/travel/letter/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelLetter(accountId)
    )));
    // 收回守护中的宠物犬（DogService.WithdrawDog，请求体为空），收回后才能出游。
    app.post('/api/activity-center/travel/dog/withdraw', withAccount((accountId: string) => (
        ctx.provider.withdrawTravelDog(accountId)
    )));
    // 启用看护（DogService.DeployDog，请求 {dog_id}）。守护与旅行只对同一只狗互斥：
    // 另一只狗在旅途中也能启用看护，所以这里不做旅行状态前置判断。
    app.post('/api/activity-center/travel/dog/deploy', withAccount((accountId: string, req: Request) => (
        ctx.provider.deployTravelDog(accountId, req.body?.dogId)
    )));
}
