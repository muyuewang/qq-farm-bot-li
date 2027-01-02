"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeNotificationTypes = normalizeNotificationTypes;
// 旧配置只在账号内选择商人提醒，全局默认放行以保留原有选择。餐厅员工推送默认关闭，按需开启。
function normalizeNotificationTypes(input) {
    const src = input || {};
    return {
        offline: src.offline !== false,
        mysteryArrival: src.mysteryArrival !== false,
        mysteryPurchase: src.mysteryPurchase !== false,
        rareShopPurchase: src.rareShopPurchase !== false,
        restaurant_staff_hired: src.restaurant_staff_hired === true,
        restaurant_staff_blocked: src.restaurant_staff_blocked === true,
    };
}
//# sourceMappingURL=notification-types.js.map