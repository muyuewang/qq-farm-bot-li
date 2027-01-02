export interface NotificationTypes {
    offline: boolean;
    mysteryArrival: boolean;
    mysteryPurchase: boolean;
    rareShopPurchase: boolean;
    restaurant_staff_hired: boolean;
    restaurant_staff_blocked: boolean;
}

export interface PushNotification {
    type: keyof NotificationTypes;
    title: string;
    content: string;
}

// 旧配置只在账号内选择商人提醒，全局默认放行以保留原有选择。餐厅员工推送默认关闭，按需开启。
export function normalizeNotificationTypes(input?: Partial<NotificationTypes>): NotificationTypes {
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
