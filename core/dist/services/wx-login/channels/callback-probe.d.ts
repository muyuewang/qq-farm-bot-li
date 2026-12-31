export {};
import { CookieJar } from './http';
import type { HttpResult } from './http';
export interface CallbackAttempt {
    /** 诊断用的形态名：app-official / web-minimal / ref-chrome ... */
    name: string;
    headers?: Record<string, string>;
    followRedirects?: boolean;
    /** 需要改查询参数（如去掉 state）时可单独指定 URL。 */
    url?: string;
}
export interface ProbeOutcome<T> {
    ok: boolean;
    status: number;
    /** 网关回包里的数字业务码（如 -107 RC_NO_AUTH_ERR）；调用方据此给出可操作提示。 */
    bizCode?: number | null;
    value?: T;
    attempt?: string;
}
/**
 * OAuth 回调探测：先按渠道默认形态请求，若被网关拒绝就按「纯 Web / 浏览器」等形态
 * 用同一个 code 依次重试，每次尝试都打脱敏诊断（形态、状态码、业务码、Cookie 名、片段）。
 * 这样一次扫码就能定位网关拒绝的是请求形态还是 code 本身，而不用反复让用户重扫。
 */
export declare function probeCallback<T>(channel: string, url: string, timeoutMs: number, attempts: CallbackAttempt[], evaluate: (res: HttpResult, jar: CookieJar) => T | null, baseJar?: CookieJar | null): Promise<ProbeOutcome<T>>;
//# sourceMappingURL=callback-probe.d.ts.map