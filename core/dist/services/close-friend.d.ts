/**
 * 密友（CloseFriendService）数据与写操作。
 *
 * 字段语义来自 2026-12-05 三份抓包（大号 沐月 1220537209 / 小号 非仙 1224669173
 * 实测建立「兄弟」关系、发申请、接受申请、拒绝、解除、领奖、改称谓），并与游戏内截图逐项对拍：
 *   CloseFriend.stats 四个字段 == 亲密详情页的「密友天数 / 摘取作物 / 打理农场 / 道具互动」。
 *
 * 写操作请求体在抓包里是 TSDK 密文，但已用内置 TSDK 还原（f2 头 + f3 密文拼接后解密），
 * 明文结构确认如下，均为「目标 gid（+ 关系类型 / 称谓）」：
 *   ApplyCloseFriend    {1: gid, 2: relation_type}
 *   AcceptCloseFriend   {1: gid}
 *   RejectCloseFriend   {1: gid}
 *   DissolveCloseFriend {1: gid}
 *   SetCloseFriendRemark{1: gid, 2: remark}
 */
export {};
//# sourceMappingURL=close-friend.d.ts.map