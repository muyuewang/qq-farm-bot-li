
/**
 * 扫码回调对照诊断：
 *   1. 用真实 Chrome（CDP 驱动）按官方 HAR 的参数/UA/Cookie 打开 qrconnect 页并让页面自己轮询；
 *   2. 在 Chrome 即将跳转到 OAuth 回调时拦截该请求，先用 Node fetch 以「同一 URL + 同一请求头/Cookie」
 *      重放一次，记录 Node 的结果；
 *   3. 再放行 Chrome 自己的回调，观察 302/Set-Cookie 与评估结果。
 *
 * 用途：一次扫码即可区分「code 本身无效」/「Node 请求形态被拒」/「浏览器链路正常」。
 * 用法：node tools/wx-scan-diag.js [appstore|gameassist] [timeoutSeconds]
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http2 = require('node:http2');
const { spawn } = require('node:child_process');

const DESKTOP = path.join(os.homedir(), 'Desktop');
const CHANNEL = (process.argv[2] || 'appstore').toLowerCase();
const TIMEOUT_SEC = Number(process.argv[3] || 150);

const CHANNELS = {
    appstore: {
        har: path.join(DESKTOP, '应用宝.har'),
        qrUrl: /open\.weixin\.qq\.com\/connect\/qrconnect\?appid=wxd44977328b36e647/,
        callback: /pc_yyb\/pcyyb_oauth/,
        successStatus: 302,
        referer: 'https://pc.yyb.qq.com/',
    },
    gameassist: {
        har: path.join(DESKTOP, '2026_12_15_16_42_48.har'),
        qrUrl: /open\.weixin\.qq\.com\/connect\/qrconnect\?appid=wxef99873dbfab493c/,
        callback: /syzslogin\/syzs_oauth/,
        successStatus: 302,
        referer: 'https://pc.syzs.qq.com/',
    },
};

function log(...args) {
    console.log(`[diag ${new Date().toISOString().slice(11, 19)}]`, ...args);
}

function fingerprint(code) {
    if (!code) return '';
    return `${code.length}:${code.slice(0, 3)}***${code.slice(-3)}`;
}

function loadOfficialSpec(channel) {
    const cfg = CHANNELS[channel];
    if (!cfg) throw new Error(`unknown channel: ${channel}`);
    const har = JSON.parse(fs.readFileSync(cfg.har, 'utf8'));
    const entries = har.log.entries;
    const qrEntry = entries.find((e) =>
        cfg.qrUrl.test(e.request.url) && /\/connect\/qrcode\//.test(String(e.response?.content?.text || '')));
    if (!qrEntry) throw new Error('qrconnect entry not found in HAR');
    const cbEntry = entries.find((e) => cfg.callback.test(e.request.url) && e.response.status === cfg.successStatus);
    if (!cbEntry) throw new Error('successful callback entry not found in HAR');
    const uaHeader = (entry) => (entry.request.headers.find((h) => h.name.toLowerCase() === 'user-agent') || {}).value || '';
    const cookies = (cbEntry.request.cookies || []).map((c) => ({ name: c.name, value: c.value }));
    return {
        url: qrEntry.request.url,
        ua: uaHeader(qrEntry) || uaHeader(cbEntry),
        cookies,
        callbackUrlSample: cbEntry.request.url,
    };
}

function findBrowser() {
    const candidates = [
        process.env.CHROME_PATH,
        path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    ].filter(Boolean);
    for (const item of candidates) {
        if (fs.existsSync(item)) return item;
    }
    throw new Error('Chrome/Edge not found');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 用 Node fetch（HTTP/1.1）重放一个 GET 请求，返回状态码/Set-Cookie 名/业务体。 */
async function replayWithFetch(url, headers) {
    const started = Date.now();
    const res = await fetch(url, { method: 'GET', headers, redirect: 'manual' });
    const body = await res.text();
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    return {
        status: res.status,
        ms: Date.now() - started,
        body: body.slice(0, 160).replace(/\s+/g, ' '),
        setCookies: setCookies.map((item) => item.split('=')[0]),
        hasOpenid: setCookies.some((item) => /^openid=/.test(item)),
    };
}

/** 用 Node http2（HTTP/2，与浏览器/官方客户端同协议）重放同一 GET 请求。 */
function replayWithHttp2(url, headers) {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        const target = new URL(url);
        const client = http2.connect(`${target.protocol}//${target.host}`);
        client.on('error', reject);
        const h2headers = {
            ':method': 'GET',
            ':path': `${target.pathname}${target.search}`,
            ':authority': target.host,
            ':scheme': 'https',
        };
        for (const [key, value] of Object.entries(headers)) {
            const lower = key.toLowerCase();
            if (lower.startsWith(':') || lower === 'connection' || lower === 'host' || lower === 'content-length' || lower === 'accept-encoding') continue;
            h2headers[lower] = value;
        }
        const req = client.request(h2headers);
        let status = 0;
        const setCookies = [];
        const chunks = [];
        req.on('response', (responseHeaders) => {
            status = Number(responseHeaders[':status'] || 0);
            const raw = responseHeaders['set-cookie'];
            if (Array.isArray(raw)) setCookies.push(...raw);
            else if (raw) setCookies.push(String(raw));
        });
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            client.close();
            resolve({
                status,
                ms: Date.now() - started,
                body: body.slice(0, 160).replace(/\s+/g, ' '),
                setCookies: setCookies.map((item) => item.split('=')[0]),
                hasOpenid: setCookies.some((item) => /^openid=/.test(item)),
            });
        });
        req.on('error', (error) => {
            try { client.close(); } catch { /* ignore */ }
            reject(error);
        });
        req.end();
    });
}

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res.json();
}

class Cdp {
    constructor(wsUrl) {
        this.ws = new WebSocket(wsUrl);
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Map();
        this.ready = new Promise((resolve, reject) => {
            this.ws.addEventListener('open', () => resolve());
            this.ws.addEventListener('error', (e) => reject(new Error(`CDP socket error: ${e?.message || 'unknown'}`)));
        });
        this.ws.addEventListener('message', (event) => {
            let msg;
            try {
                msg = JSON.parse(String(event.data));
            } catch {
                return;
            }
            if (msg.id) {
                const entry = this.pending.get(msg.id);
                if (!entry) return;
                this.pending.delete(msg.id);
                if (msg.error) entry.reject(new Error(`${entry.method} failed: ${msg.error.message}`));
                else entry.resolve(msg.result);
                return;
            }
            if (msg.method) {
                const handlers = this.listeners.get(msg.method) || [];
                for (const handler of handlers) {
                    try {
                        handler(msg.params || {});
                    } catch (error) {
                        log('event handler error', msg.method, String(error?.message || error));
                    }
                }
            }
        });
    }

    on(method, handler) {
        if (!this.listeners.has(method)) this.listeners.set(method, []);
        this.listeners.get(method).push(handler);
    }

    send(method, params = {}) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject, method });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
}

async function main() {
    const spec = loadOfficialSpec(CHANNEL);
    log('channel', CHANNEL, '| official UA:', spec.ua.slice(0, 90));
    log('official qrconnect URL:', spec.url.replace(/href=[^&]+/, 'href=<css>'));
    log('official cookie names:', spec.cookies.map((c) => c.name).join(','));

    const browserPath = findBrowser();
    const port = 9300 + Math.floor(Math.random() * 300);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wx-diag-profile-'));
    log('launching browser:', browserPath, '| debug port', port);
    const child = spawn(browserPath, [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=Translate,AutomationControlled',
        '--lang=en-US',
        '--window-size=1000,860',
        'about:blank',
    ], { stdio: 'ignore', windowsHide: false });

    let cdp = null;
    const cleanup = () => {
        try {
            if (cdp && cdp.ws && cdp.ws.readyState === 1) cdp.ws.close();
        } catch { /* ignore */ }
        try {
            child.kill();
        } catch { /* ignore */ }
    };

    try {
        let pageTarget = null;
        for (let i = 0; i < 60; i += 1) {
            await sleep(500);
            try {
                const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
                pageTarget = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
                if (pageTarget) break;
            } catch { /* browser still starting */ }
        }
        if (!pageTarget) throw new Error('browser did not expose a page target');

        cdp = new Cdp(pageTarget.webSocketDebuggerUrl);
        await cdp.ready;
        await cdp.send('Page.enable');
        await cdp.send('Network.enable');
        await cdp.send('Runtime.enable');

        // 写入官方 HAR 的 .qq.com 设备/应用 Cookie，使浏览器与官方客户端身份一致。
        let setCount = 0;
        for (const cookie of spec.cookies) {
            try {
                const result = await cdp.send('Network.setCookie', {
                    name: cookie.name,
                    value: cookie.value,
                    domain: '.qq.com',
                    path: '/',
                    secure: true,
                });
                if (result && result.success !== false) setCount += 1;
            } catch (error) {
                log('setCookie failed', cookie.name, String(error?.message || error).slice(0, 80));
            }
        }
        log('cookies applied to browser:', setCount, '/', spec.cookies.length);
        await cdp.send('Network.setUserAgentOverride', { userAgent: spec.ua, acceptLanguage: 'en-US,en;q=0.9' });
        await cdp.send('Fetch.enable', {
            patterns: [
                { urlPattern: '*yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth*', requestStage: 'Request' },
                { urlPattern: '*yybadaccess.3g.qq.com/syzslogin/syzs_oauth*', requestStage: 'Request' },
            ],
        });

        let callbackSeen = false;
        let nodeReplay = null;
        let chromeResult = null;
        let finish = null;
        const finished = new Promise((resolve) => { finish = resolve; });

        cdp.on('Network.responseReceived', (params) => {
            const url = params?.response?.url || '';
            if (/^https:\/\/yybadaccess\.3g\.qq\.com\/(pc_yyb\/pcyyb_oauth|syzslogin\/syzs_oauth)/.test(url)) {
                chromeResult = { status: params.response.status, url };
                const rawHeaders = params.response.headers || {};
                const hasOpenid = Object.keys(rawHeaders).some((key) => key.toLowerCase() === 'set-cookie' && /openid=/.test(String(rawHeaders[key])));
                log('chrome callback response:', params.response.status, url.replace(/\?.*$/, '?…'), '| set-cookie openid:', hasOpenid);
            }
        });

        cdp.on('Fetch.requestPaused', async (params) => {
            const requestId = params.requestId;
            const url = params.request.url;
            if (!/^https:\/\/yybadaccess\.3g\.qq\.com\/(pc_yyb\/pcyyb_oauth|syzslogin\/syzs_oauth)/.test(url) || !/[?&]code=/.test(url)) {
                await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
                return;
            }
            callbackSeen = true;
            const codeMatch = /[?&]code=([^&]+)/.exec(url);
            const stateMatch = /[?&]state=([^&]+)/.exec(url);
            log('callback intercepted | code', fingerprint(codeMatch ? decodeURIComponent(codeMatch[1]) : ''), '| state', stateMatch ? decodeURIComponent(stateMatch[1]) : '(none)');
            const reqHeaders = { ...(params.request.headers || {}) };
            log('intercepted header names:', Object.keys(reqHeaders).join(','));
            log('intercepted headers:', JSON.stringify(reqHeaders).slice(0, 900));

            // 组装与 Chrome 完全一致的请求头（含完整 .qq.com Cookie）。
            const replayHeaders = {};
            let cookieHeader = Object.entries(reqHeaders).find(([key]) => key.toLowerCase() === 'cookie')?.[1];
            if (!cookieHeader) {
                try {
                    const all = await cdp.send('Network.getAllCookies');
                    const cookies = (all.cookies || []).filter((c) => /(^|\.)qq\.com$/.test(c.domain));
                    cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
                } catch { /* ignore */ }
            }
            for (const [key, value] of Object.entries(reqHeaders)) {
                const lower = key.toLowerCase();
                if (key.startsWith(':') || lower === 'accept-encoding' || lower === 'host' || lower === 'content-length' || lower === 'connection') continue;
                replayHeaders[key] = value;
            }
            if (cookieHeader) replayHeaders.Cookie = cookieHeader;
            log('replay cookie header length:', cookieHeader ? cookieHeader.length : 0);

            // 变体 1：Node fetch（HTTP/1.1）。
            try {
                nodeReplay = { variant: 'node-fetch', ...(await replayWithFetch(url, replayHeaders)) };
                log('Node fetch replay:', nodeReplay.status, `(${nodeReplay.ms}ms)`, 'openid:', nodeReplay.hasOpenid, 'set-cookie:', nodeReplay.setCookies.join(','), 'body:', nodeReplay.body);
            } catch (error) {
                nodeReplay = { variant: 'node-fetch', error: String(error?.message || error).slice(0, 200) };
                log('Node fetch replay error:', nodeReplay.error);
            }

            // 变体 2：Node http2（仅当 fetch 没成功时再试；成功会消费 code，所以必须放在 fetch 之后）。
            if (!nodeReplay || !nodeReplay.hasOpenid) {
                try {
                    const h2 = await replayWithHttp2(url, replayHeaders);
                    log('Node http2 replay:', h2.status, `(${h2.ms}ms)`, 'openid:', h2.hasOpenid, 'set-cookie:', h2.setCookies.join(','), 'body:', h2.body);
                    if (!nodeReplay || !nodeReplay.hasOpenid) nodeReplay = { variant: 'node-http2', ...h2 };
                } catch (error) {
                    log('Node http2 replay error:', String(error?.message || error).slice(0, 200));
                }
            }

            // 放行 Chrome 自己的回调请求。
            try {
                await cdp.send('Fetch.continueRequest', { requestId });
            } catch (error) {
                log('continueRequest failed', String(error?.message || error).slice(0, 120));
            }
        });

        // 在页面上放大二维码，便于扫码。
        cdp.on('Page.loadEventFired', async () => {
            try {
                const result = await cdp.send('Runtime.evaluate', {
                    expression: `(() => {
                        const imgs = [...document.querySelectorAll('img.js_qrcode_img, img.js_qr_img')];
                        const visible = imgs.find((img) => img.offsetWidth > 0) || imgs[0];
                        const src = visible ? visible.src : '';
                        try { document.body.style.zoom = '1.7'; } catch (e) {}
                        return JSON.stringify({ src, title: document.title });
                    })()`,
                    returnByValue: true,
                });
                const info = JSON.parse(result?.result?.value || '{}');
                const uuidMatch = /\/connect\/qrcode\/([^/.]+)/.exec(info.src || '');
                if (uuidMatch && !callbackSeen) {
                    log('QR READY, please scan | uuid:', uuidMatch[1]);
                } else {
                    log('page loaded | qr src:', String(info.src || '').slice(0, 120), '| title:', info.title);
                }
            } catch (error) {
                log('page zoom/parse skipped:', String(error?.message || error).slice(0, 100));
            }
        });

        try {
            const win = await cdp.send('Browser.getWindowForTarget', { targetId: pageTarget.id });
            if (win && win.windowId) {
                await cdp.send('Browser.setWindowBounds', { windowId: win.windowId, bounds: { windowState: 'normal', width: 1000, height: 860, left: 60, top: 40 } });
            }
        } catch { /* ignore */ }
        await cdp.send('Page.bringToFront').catch(() => {});
        log('navigating to official qrconnect page (Chrome window opened)…');
        await cdp.send('Page.navigate', { url: spec.url });

        // 等待结束：拿到回调结果并等 2 秒后检查 Cookie。
        const deadline = Date.now() + TIMEOUT_SEC * 1000;
        while (Date.now() < deadline) {
            await sleep(500);
            if (callbackSeen && chromeResult) {
                await sleep(2500);
                break;
            }
        }

        let cookiesAfter = [];
        try {
            const all = await cdp.send('Network.getAllCookies');
            cookiesAfter = (all.cookies || []).filter((c) => /(^|\.)qq\.com$/.test(c.domain));
        } catch { /* ignore */ }
        const names = cookiesAfter.map((c) => c.name);
        const hasOpenid = cookiesAfter.some((c) => c.name === 'openid' && c.value);
        const hasToken = cookiesAfter.some((c) => c.name === 'accesstoken' && c.value);
        log('==== SUMMARY ====');
        log('callbackSeen:', callbackSeen, '| nodeReplay:', JSON.stringify(nodeReplay));
        log('chromeResult:', JSON.stringify(chromeResult));
        log('openid cookie present:', hasOpenid, '| accesstoken present:', hasToken);
        log('cookie names after:', names.join(','));
        finish(hasOpenid || (nodeReplay && nodeReplay.hasOpenid) ? 'SUCCESS' : 'FAILED');

        // 清理：关闭浏览器
        try {
            await cdp.send('Browser.close');
        } catch { /* ignore */ }
        cleanup();
        try {
            fs.rmSync(profile, { recursive: true, force: true });
        } catch { /* ignore */ }
        const verdict = await finished;
        log('FINAL:', verdict);
        process.exitCode = 0;
    } catch (error) {
        log('FATAL:', String(error?.stack || error).slice(0, 600));
        cleanup();
        process.exitCode = 1;
    }
}

main();
