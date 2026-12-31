export {};
export interface HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
    url: string;
}
/**
 * 按域名分组的 cookie 罐。扫码会话横跨 open.weixin.qq.com 与各渠道自己的
 * 回调域名，简单按名覆盖会把同名 cookie 串在一起，因此这里保留 Domain 属性
 * 并按父域匹配；没有 Domain 的按写入时的 host 精确匹配。
 */
export declare class CookieJar {
    private byDomain;
    private domainKey;
    set(host: string, name: string, value: string, domain?: string | null): void;
    get(host: string, name: string): string | undefined;
    /** 读取所有匹配该 host 的 cookie，后写入的覆盖同名项。 */
    entries(host: string): Map<string, string>;
    header(rawUrl: string): string;
    absorb(rawUrl: string, headers: Headers): void;
    clear(): void;
    /** 深拷贝：回调多形态探测时每次尝试都从同一份会话身份出发。 */
    clone(): CookieJar;
}
export interface RequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | Uint8Array;
    timeout?: number;
    /** 传给 fetch 的 redirect 策略，默认手动跟随并记录 cookie。 */
    followRedirects?: boolean;
}
/**
 * 发一个请求并按需跟随重定向。返回最终状态码与原始字节，
 * 让调用方自己判断业务码，不要把 4xx 当成网络失败。
 */
export declare function httpRequest(url: string, jar: CookieJar | null, options?: RequestOptions): Promise<HttpResult>;
export declare function parseJson(body: Buffer): any;
/** 只保留数字业务码，避免把服务端回显的凭据写进日志。 */
export declare function numericCode(value: unknown): number | null;
//# sourceMappingURL=http.d.ts.map