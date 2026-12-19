/**
 * 场景装扮 + 宠物商店 + 道具店装扮（本地补丁，非上游）
 *
 * 数据来源（已通过 /api/debug/proto 实包取证，见 tools/captures/skin-shop-*.txt）：
 *   - gamepb.skinpb.SkinService.SkinsOwned     → 已拥有装扮（skin_id + slot_type）
 *   - gamepb.skinpb.SkinService.SkinsEquipped  → 各槽位当前装备
 *   - gamepb.skinpb.SkinService.Equip          → 装备/切换装扮（写操作）
 *   - gamepb.shoppb.ShopService.ShopInfo(3)    → 宠物商店商品（bought_num>0 表示已购）
 *   - gamepb.shoppb.ShopService.ShopInfo(4)    → 道具店，其中 type=18 为可购买的场景装扮
 *   - gamepb.shoppb.ShopService.BuyGoods       → 购买（写操作）
 *
 * 货币：回包只带 price 金额，币种由 Goods.json 的 price_id 决定：
 *   1001 金币 / 1002 点券 / 1004 钻石 / 1005 金豆豆。
 * 品质：ItemInfo.json 的 rarity(1-5) + rarity_color(十六进制)。
 * 只在 worker 线程调用（那里持有游戏连接）；主线程经 api_call 转发。
 */
export {};
//# sourceMappingURL=skin-shop.d.ts.map