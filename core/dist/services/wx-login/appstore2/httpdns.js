"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const DNS_ENDPOINT = 'http://aedns.weixin.qq.com/cgi-bin/default/getdns';
const DNS_CLIENT_VERSION = 524545;
const DNS_TIMEOUT_MS = 3000;
const DNS_CACHE_TTL_MS = 10 * 60_000;
const LONG_PORTS = [443, 8080, 80, 5000];
const SHORT_PORTS = [80, 8080];
const LONG_PROTOCOLS = ['mmtlsovertcp', 'mmtls'];
const SHORT_PROTOCOLS = ['mmtlsoverhttp', 'http'];
const LONG_DOMAIN = 'longcloud.weixin.com';
const SHORT_DOMAIN = 'shortcloud.weixin.com';
const LONG_DIRECT = { host: LONG_DOMAIN, port: 443, source: 'direct' };
const SHORT_DIRECT = { host: SHORT_DOMAIN, port: 80, source: 'direct' };
const LONG_FALLBACK_IPS = ['180.153.202.85'];
const SHORT_FALLBACK_IPS = ['116.128.171.253', '140.207.120.146', '182.50.15.223', '182.50.15.171'];
const cache = new Map();
function buildQuery() {
    const params = new URLSearchParams({
        clientversion: String(DNS_CLIENT_VERSION),
        devicetype: 'Windows',
        uin: '0',
        format: 'json',
    });
    return `${DNS_ENDPOINT}?${params.toString()}`;
}
function portListOf(protocol) {
    const raw = Array.isArray(protocol?.portlist) ? protocol.portlist : [];
    return raw
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value > 0);
}
function pickPorts(declared, preferred) {
    const available = new Set(declared);
    const ordered = preferred.filter(port => available.has(port));
    return ordered.length ? ordered : preferred.slice(0, 1);
}
function dedupe(targets) {
    const seen = new Set();
    const result = [];
    for (const target of targets) {
        const key = `${target.host}:${target.port}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        result.push(target);
    }
    return result;
}
function parseDnsTargets(payload, kind) {
    if (kind !== 'long' && kind !== 'short')
        return [];
    const domain = kind === 'long' ? LONG_DOMAIN : SHORT_DOMAIN;
    const protocols = kind === 'long' ? LONG_PROTOCOLS : SHORT_PROTOCOLS;
    const portOrder = kind === 'long' ? LONG_PORTS : SHORT_PORTS;
    const list = Array.isArray(payload?.dns?.domainlist) ? payload.dns.domainlist : [];
    const item = list.find((entry) => String(entry?.name || '') === domain);
    if (!item)
        return [];
    const ips = (Array.isArray(item.iplist) ? item.iplist : [])
        .map((entry) => String(entry?.ip || '').trim())
        .filter(Boolean);
    if (!ips.length)
        return [];
    const declared = Array.isArray(item.protocollist) ? item.protocollist : [];
    const ordered = protocols
        .map(name => declared.find((entry) => String(entry?.name || '') === name))
        .filter(Boolean);
    // 没有任何偏好协议时，退到任意声明了端口的协议。
    const usable = ordered.length ? ordered : declared.filter((entry) => portListOf(entry).length);
    const result = [];
    for (const protocol of usable) {
        for (const port of pickPorts(portListOf(protocol), portOrder)) {
            for (const host of ips)
                result.push({ host, port, source: 'dns' });
        }
    }
    return dedupe(result);
}
function fallbackTargets(kind) {
    const ips = kind === 'long' ? LONG_FALLBACK_IPS : SHORT_FALLBACK_IPS;
    const port = kind === 'long' ? 8080 : 80;
    return ips.map(host => ({ host, port, source: 'fallback' }));
}
async function fetchDns(kind, options) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== 'function')
        return [];
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DNS_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const response = await fetchImpl(buildQuery(), {
            headers: { 'User-Agent': 'MicroMessenger Client' },
            signal: controller ? controller.signal : undefined,
        });
        if (!response || !response.ok)
            return [];
        const payload = await response.json();
        return parseDnsTargets(payload, kind);
    }
    catch {
        // DNS 仅用于提高候选质量，失败由直连和固定地址兜底。
        return [];
    }
    finally {
        if (timer !== null)
            clearTimeout(timer);
    }
}
async function resolveTargets(kind, options = {}) {
    const now = Number.isFinite(options.now) ? Number(options.now) : Date.now();
    const cached = cache.get(kind);
    if (!options.bypassCache && cached && now - cached.at < DNS_CACHE_TTL_MS) {
        return cached.targets.slice();
    }
    const direct = kind === 'long' ? LONG_DIRECT : SHORT_DIRECT;
    const fetched = await fetchDns(kind, options);
    const merged = dedupe([...fetched, direct, ...fallbackTargets(kind)]);
    cache.set(kind, { at: now, targets: merged });
    return merged.slice();
}
function clearDnsCache() {
    cache.clear();
}
module.exports = {
    DNS_ENDPOINT,
    DNS_CLIENT_VERSION,
    DNS_TIMEOUT_MS,
    DNS_CACHE_TTL_MS,
    LONG_PORTS,
    SHORT_PORTS,
    LONG_PROTOCOLS,
    SHORT_PROTOCOLS,
    LONG_DOMAIN,
    SHORT_DOMAIN,
    LONG_DIRECT,
    SHORT_DIRECT,
    LONG_FALLBACK_IPS,
    SHORT_FALLBACK_IPS,
    parseDnsTargets,
    resolveTargets,
    clearDnsCache,
};
//# sourceMappingURL=httpdns.js.map