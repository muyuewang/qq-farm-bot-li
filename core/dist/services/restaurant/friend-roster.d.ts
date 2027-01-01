export interface RestaurantFriend {
    gid: string;
    name: string;
    avatarUrl: string;
    level: number;
    closeFriendLevel: number;
    hostType: number;
    restaurantLevel: number;
    cuisineId: number;
    restaurantName: string;
    trashCount: number;
    canStudy: boolean;
    canCleanTrash: boolean;
}
export declare function getCachedRestaurantFriends(): RestaurantFriend[];
export declare function clearRestaurantFriendRosterCache(): void;
/**
 * 独立按餐厅场景（global_scene_id=3）同步好友列表与餐厅系统机器人（如小饭、小汤），
 * 不复用或合并农场（global_scene_id=1）好友缓存。
 * 未处于餐厅场景或网关未就绪时返回 null。
 */
export declare function getRestaurantFriendRoster(options?: {
    fresh?: boolean;
}): Promise<RestaurantFriend[] | null>;
//# sourceMappingURL=friend-roster.d.ts.map