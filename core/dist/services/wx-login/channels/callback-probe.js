"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.probeCallback = probeCallback;
const http_1 = require("./http");
/**
 * OAuth 回调探测：先按渠道默认形态请求，若被网关拒绝就按「纯 Web / 浏览器」等形态
 * 用同一个 code 依次重试，每次尝试都打脱敏诊断（形态、状态码、业务码、Cookie 名、片段）。
 * 这样一次扫码就能定位网关拒绝的是请求形态还是 code 本身，而不用反复让用户重扫。
 */
async function probeCallback(channel, url, timeoutMs, attempts, evaluate, baseJar = null) {
    let failureStatus = 0;
    let failureBizCode = null;
    for (const attempt of attempts) {
        // 每次尝试都从会话身份（.qq.com 设备 Cookie）出发；缺这套 Cookie 网关会直接 -107。
        const jar = baseJar ? baseJar.clone() : new http_1.CookieJar();
        let res;
        try {
            res = await (0, http_1.httpRequest)(attempt.url || url, jar, {
                timeout: timeoutMs,
                followRedirects: attempt.followRedirects ?? true,
                headers: attempt.headers,
            });
        }
        catch (error) {
            console.warn('[wx-login-diag] oauth_callback attempt', {
                channel,
                attempt: attempt.name,
                error: String(error?.message || error).slice(0, 160),
            });
            continue;
        }
        const text = res.body.toString('utf8');
        const ok = res.status >= 200 && res.status < 400;
        const value = ok ? evaluate(res, jar) : null;
        let bizCode = null;
        if (text.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.code === 'number' && Number.isFinite(parsed.code))
                    bizCode = parsed.code;
            }
            catch {
                bizCode = null;
            }
        }
        console.warn('[wx-login-diag] oauth_callback attempt', {
            channel,
            attempt: attempt.name,
            status: res.status,
            bizCode,
            cookies: [...jar.entries(new URL(attempt.url || url).hostname).keys()],
            ok: value !== null,
            body: value === null ? text.slice(0, 180).replace(/\s+/g, ' ') : '',
        });
        if (value !== null)
            return { ok: true, status: res.status, value, attempt: attempt.name };
        if (!failureStatus)
            failureStatus = res.status;
        if (bizCode !== null && failureBizCode === null)
            failureBizCode = bizCode;
    }
    return { ok: false, status: failureStatus, bizCode: failureBizCode };
}
//# sourceMappingURL=callback-probe.js.map