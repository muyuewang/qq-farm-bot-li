export {};
/**
 * 应用宝2原生协议使用的 HTTPDNS 接入点发现。
 *
 * 只产出候选列表，不建立连接。结果优先使用 DNS 返回的可用协议和端口，
 * 再追加域名直连与固定接入点，保证 DNS 异常时调用方仍有候选。
 */
export interface DnsTarget {
    host: string;
    port: number;
    source: 'dns' | 'direct' | 'fallback';
}
export interface ResolveOptions {
    now?: number;
    fetchImpl?: any;
    bypassCache?: boolean;
    timeoutMs?: number;
}
//# sourceMappingURL=httpdns.d.ts.map