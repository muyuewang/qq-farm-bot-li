"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CookieJar = void 0;
exports.httpRequest = httpRequest;
exports.parseJson = parseJson;
exports.numericCode = numericCode;
const DEFAULT_UA = 'Mozilla/5.0';
const MAX_REDIRECTS = 5;
/**
 * 按域名分组的 cookie 罐。扫码会话横跨 open.weixin.qq.com 与各渠道自己的
 * 回调域名，简单按名覆盖会把同名 cookie 串在一起，因此这里保留 Domain 属性
 * 并按父域匹配；没有 Domain 的按写入时的 host 精确匹配。
 */
class CookieJar {
    byDomain = new Map();
    domainKey(raw) {
        return String(raw || '').trim().toLowerCase().replace(/^\./, '');
    }
    set(host, name, value, domain) {
        const key = domain ? this.domainKey(domain) : this.domainKey(host);
        if (!key)
            return;
        let bucket = this.byDomain.get(key);
        if (!bucket) {
            bucket = new Map();
            this.byDomain.set(key, bucket);
        }
        bucket.set(name, value);
    }
    get(host, name) {
        const target = this.domainKey(host);
        for (const [domain, bucket] of this.byDomain) {
            if (target === domain || target.endsWith(`.${domain}`)) {
                const value = bucket.get(name);
                if (value !== undefined)
                    return value;
            }
        }
        return undefined;
    }
    /** 读取所有匹配该 host 的 cookie，后写入的覆盖同名项。 */
    entries(host) {
        const target = this.domainKey(host);
        const out = new Map();
        for (const [domain, bucket] of this.byDomain) {
            if (target === domain || target.endsWith(`.${domain}`)) {
                for (const [name, value] of bucket)
                    out.set(name, value);
            }
        }
        return out;
    }
    header(rawUrl) {
        let host = '';
        try {
            host = new URL(rawUrl).hostname;
        }
        catch {
            return '';
        }
        return Array.from(this.entries(host), ([name, value]) => `${name}=${value}`).join('; ');
    }
    absorb(rawUrl, headers) {
        let host = '';
        try {
            host = new URL(rawUrl).hostname;
        }
        catch {
            return;
        }
        const values = typeof headers.getSetCookie === 'function'
            ? headers.getSetCookie()
            : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
        for (const raw of values) {
            const parts = String(raw || '').split(';');
            const pair = parts.shift() || '';
            const separator = pair.indexOf('=');
            if (separator <= 0)
                continue;
            const name = pair.slice(0, separator).trim();
            // 官方回调会下发带双引号的值（如 scope="snsapi_login,…"），先去外层引号再入库。
            const value = pair.slice(separator + 1).trim().replace(/^"([^"]*)"$/, '$1');
            let domain = null;
            for (const attribute of parts) {
                const index = attribute.indexOf('=');
                if (index > 0 && attribute.slice(0, index).trim().toLowerCase() === 'domain') {
                    domain = attribute.slice(index + 1).trim();
                }
            }
            this.set(host, name, value, domain);
        }
    }
    clear() {
        this.byDomain.clear();
    }
    /** 深拷贝：回调多形态探测时每次尝试都从同一份会话身份出发。 */
    clone() {
        const copy = new CookieJar();
        for (const [domain, bucket] of this.byDomain) {
            copy.byDomain.set(domain, new Map(bucket));
        }
        return copy;
    }
}
exports.CookieJar = CookieJar;
/**
 * 发一个请求并按需跟随重定向。返回最终状态码与原始字节，
 * 让调用方自己判断业务码，不要把 4xx 当成网络失败。
 */
async function httpRequest(url, jar, options = {}) {
    const timeout = options.timeout ?? 35_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = options.method || 'GET';
        let body = options.body;
        if (options.followRedirects === false) {
            const headers = new Headers(options.headers);
            if (!headers.has('User-Agent'))
                headers.set('User-Agent', DEFAULT_UA);
            const cookie = jar ? jar.header(currentUrl) : '';
            if (cookie)
                headers.set('Cookie', cookie);
            const response = await fetch(currentUrl, { method, body, headers, redirect: 'manual', signal: controller.signal });
            if (jar)
                jar.absorb(currentUrl, response.headers);
            return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers, url: currentUrl };
        }
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const headers = new Headers(options.headers);
            if (!headers.has('User-Agent'))
                headers.set('User-Agent', DEFAULT_UA);
            const cookie = jar ? jar.header(currentUrl) : '';
            if (cookie)
                headers.set('Cookie', cookie);
            const response = await fetch(currentUrl, { method, body, headers, redirect: 'manual', signal: controller.signal });
            if (jar)
                jar.absorb(currentUrl, response.headers);
            const location = response.headers.get('location');
            if (response.status < 300 || response.status >= 400 || !location) {
                return {
                    status: response.status,
                    body: Buffer.from(await response.arrayBuffer()),
                    headers: response.headers,
                    url: currentUrl,
                };
            }
            const next = new URL(location, currentUrl).toString();
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
            currentUrl = next;
        }
        throw new Error('Too many redirects');
    }
    finally {
        clearTimeout(timer);
    }
}
function parseJson(body) {
    const text = body.toString('utf8').trim();
    if (!text)
        throw new Error('empty response body');
    return JSON.parse(text);
}
/** 只保留数字业务码，避免把服务端回显的凭据写进日志。 */
function numericCode(value) {
    if (typeof value === 'number' && Number.isSafeInteger(value))
        return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());
        return Number.isSafeInteger(parsed) ? parsed : null;
    }
    return null;
}
//# sourceMappingURL=http.js.map