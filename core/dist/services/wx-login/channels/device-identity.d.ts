export {};
export declare const QQ_COOKIE_DOMAIN = "qq.com";
export interface DeviceIdentity {
    /** 设备 guid（32 位小写十六进制）：同时是应用宝 OAuth 的 state 与 Cookie 里的 guid。 */
    guid: string;
    qimei36: string;
    qimeiUuid42: string;
    qimeiFingerprint: string;
    qimeiH38: string;
    /** 应用宝客户端实例 ID（UUID）。 */
    appstoreClientId: string;
    /** 手游助手客户端实例 ID（UUID）。 */
    gameassistClientId: string;
    /** 手游助手附带的设备实例标识。 */
    nuttyUuid: string;
    pgvPvid: string;
}
/**
 * 读取（或首次生成并落盘）本安装的设备身份。
 * 文件损坏 / 字段缺失时重新生成，避免把不完整身份发到网关。
 */
export declare function getDeviceIdentity(): DeviceIdentity;
/** 清空进程内缓存：测试或替换身份文件后重新加载。 */
export declare function resetDeviceIdentityCache(): void;
export declare function getDeviceGuid(): string;
/** 应用宝桌面客户端 Cookie（值来自本机随机身份，不随仓库分发）。 */
export declare function getAppstoreDeviceCookies(): Record<string, string>;
/** 腾讯手游助手客户端 Cookie（值来自本机随机身份，不随仓库分发）。 */
export declare function getGameassistDeviceCookies(): Record<string, string>;
/**
 * 把设备身份 Cookie 写进扫码会话的 CookieJar（.qq.com 作用域）。
 * open.weixin.qq.com 与 yybadaccess.3g.qq.com 都会自动带上，和官方客户端一致。
 */
export declare function seedDeviceCookies(jar: {
    set(host: string, name: string, value: string, domain?: string | null): void;
}, cookies: Record<string, string>): void;
//# sourceMappingURL=device-identity.d.ts.map