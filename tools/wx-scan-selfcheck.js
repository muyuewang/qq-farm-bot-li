#!/usr/bin/env node
'use strict';

/**
 * 微信扫码链路自检：只跑「不需要手机扫码」的环节，用于快速区分
 *   - 网络/DNS/证书问题
 *   - 服务端端点或校验规则变化
 * 不做 OAuth 回调、不换 loginBuffer，不涉及任何真实登录凭据。
 *
 * 用法：node tools/wx-scan-selfcheck.js
 * 依赖：core/dist 已构建（本项目已随版本库提交）。
 */

const path = require('node:path');
const net = require('node:net');

const CORE = path.resolve(__dirname, '..', 'core', 'dist', 'services', 'wx-login', 'channels');
const { wsPing } = require(path.join(CORE, 'ws.js'));
const { httpRequest } = require(path.join(CORE, 'http.js'));
const { appstoreChannel } = require(path.join(CORE, 'appstore.js'));
const { gameassistChannel } = require(path.join(CORE, 'gameassist.js'));

const SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
const HOSTS = ['yybadaccess.3g.qq.com', 'yybadaccessuse.3g.qq.com', 'open.weixin.qq.com'];
const ENDPOINTS = [
    // 换登录票据（两渠道共用，最可疑）
    ['loginBuffer', 'POST', 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth'],
    // 应用宝刷新链
    ['appstore.refresh', 'POST', 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth'],
    ['appstore.check', 'POST', 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_check_login'],
    // 手游助手刷新链
    ['gameassist.refresh', 'POST', 'https://yybadaccess.3g.qq.com/v3/syzs_refresh_token'],
    ['gameassist.check', 'POST', 'https://yybadaccess.3g.qq.com/v3/syzs_check_login'],
    // 二维码页
    ['qrconnect', 'GET', 'https://open.weixin.qq.com/connect/qrconnect'],
];

const C = {
    ok: (s) => `\x1b[32m${s}\x1b[0m`,
    bad: (s) => `\x1b[31m${s}\x1b[0m`,
    warn: (s) => `\x1b[33m${s}\x1b[0m`,
    dim: (s) => `\x1b[90m${s}\x1b[0m`,
};

function tcpCheck(host, port = 443, timeout = 8000) {
    return new Promise((resolve) => {
        const socket = net.connect({ host, port });
        let done = false;
        const finish = (ok, detail) => {
            if (done) return;
            done = true;
            socket.destroy();
            resolve({ ok, detail });
        };
        socket.setTimeout(timeout);
        socket.on('connect', () => finish(true, `TCP ${host}:${port} 可连`));
        socket.on('timeout', () => finish(false, `TCP ${host}:${port} 超时`));
        socket.on('error', (e) => finish(false, `TCP ${host}:${port} 失败：${e.code || e.message}`));
    });
}

async function probeEndpoint(label, method, url) {
    // 空凭据探针：不看业务成功，只看 HTTP 层是否通、是否仍是预期网关。
    const body = method === 'POST'
        ? JSON.stringify({ userInfo: { openId: '', refreshToken: '', accessToken: '', loginType: 'WX' } })
        : undefined;
    const headers = { 'Content-Type': 'application/json' };
    try {
        const res = await httpRequest(url, null, {
            method,
            headers,
            body,
            timeout: 12000,
            followRedirects: false,
        });
        const snippet = res.body.toString('utf8').replace(/\s+/g, ' ').slice(0, 160);
        return { ok: true, text: `${String(res.status).padEnd(3)} ${C.dim(snippet)}` };
    } catch (e) {
        return { ok: false, text: `${e.name}: ${e.message}` };
    }
}

async function main() {
    console.log(C.ok('=== 微信扫码链路自检（无需手机扫码）==='));
    console.log(C.dim('时间：' + new Date().toLocaleString()));
    console.log('');

    console.log(C.ok('[1/3] 域名 TCP 443 连通性'));
    for (const host of HOSTS) {
        const r = await tcpCheck(host);
        console.log(`  ${r.ok ? C.ok('✓') : C.bad('✗')} ${r.detail}`);
    }
    console.log('');

    console.log(C.ok('[2/3] 应用宝 guid 注册（wss PING/PONG）'));
    try {
        const guid = require('node:crypto').randomBytes(16).toString('hex');
        const payload = JSON.stringify({ guid, type: 2 });
        const reply = await wsPing(SUBSCRIBE_URL, payload, 12000);
        console.log(`  ${C.ok('✓')} 收到 PONG，负载：${C.dim(reply.toString('utf8').slice(0, 120))}`);
        console.log(`  ${C.dim('guid=' + guid)}`);
    } catch (e) {
        console.log(`  ${C.bad('✗')} ${e.message}`);
        console.log(`  ${C.warn('  → 若这里失败，应用宝扫码必挂；手游助手不走这一步，不受影响。')}`);
    }
    console.log('');

    console.log(C.ok('[3/3] 端点可达性（空凭据探针，只看 HTTP 层）'));
    for (const [label, method, url] of ENDPOINTS) {
        const r = await probeEndpoint(label, method, url);
        console.log(`  ${r.ok ? C.ok('✓') : C.bad('✗')} ${label.padEnd(20)} ${r.text}`);
    }
    console.log('');

    console.log(C.ok('[4/4] OAuth 二维码页探测（用咱们真实生成的 URL，不扫码）'));
    for (const [name, channel] of [['应用宝', appstoreChannel], ['手游助手', gameassistChannel]]) {
        try {
            const spec = await channel.buildOAuth();
            const res = await httpRequest(spec.url, null, {
                timeout: 12000,
                followRedirects: false,
                headers: { 'User-Agent': 'Mozilla/5.0' },
            });
            const html = res.body.toString('utf8');
            // 微信正常二维码页含 qrcode / 登录字样；appid 无效时是「参数错误」等提示页。
            const bad = /参数错误|appid.*(无效|不存在|错误)|invalid.*appid|10003|40029/i.test(html);
            const hasQr = /qrcode|qr_code|二维码|wx_qrcode|login/i.test(html);
            const verdict = bad || !hasQr ? C.bad('⚠ 疑似被拒/非二维码页') : C.ok('✓ 正常二维码页');
            console.log(`  ${verdict} ${name} HTTP ${res.status} ${C.dim('appid=' + (spec.url.match(/appid=([^&]+)/) || [])[1])}`);
        } catch (e) {
            console.log(`  ${C.bad('✗')} ${name} ${e.message}`);
        }
    }
    console.log('');

    console.log(C.warn('说明：'));
    console.log(C.dim('  - 端点返回业务错误码（如 -107 / 10002 / invalid token）属正常，说明服务在。'));
    console.log(C.dim('  - 只有 DNS/TCP 失败、TLS 失败、404/502 网关错误才说明地址或网关变了。'));
    console.log(C.dim('  - 本脚本不判断 UA/Referer/签名等校验条件，那部分仍需真实抓包比对。'));
    console.log(C.dim('  - 完整诊断请把以上输出原样贴回，不要贴任何真实 token/code。'));
}

main().catch((e) => {
    console.error(C.bad('自检异常：' + (e.stack || e.message)));
    process.exitCode = 1;
});
