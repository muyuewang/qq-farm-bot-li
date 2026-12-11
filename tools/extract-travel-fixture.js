/*
 * 从抓包 HAR 里抽出 TravelService 的真实报文体，落成测试 fixture。
 * 请求体解密后存 hex，回包本身明文直接存 hex。
 *
 * Usage: pnpm -C core exec tsx ../tools/extract-travel-fixture.js <capture.har>
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');

const harPath = path.resolve(process.argv[2] || '');
const outFile = path.resolve(__dirname, '../core/tests/fixtures/travel-capture.json');
const protoDir = path.resolve(__dirname, '../core/src/proto');

async function main() {
    const root = new protobuf.Root();
    await root.load([path.join(protoDir, 'game.proto')], { keepCase: true });
    const gate = root.lookupType('gatepb.Message');

    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const requests = {};
    const replies = {};
    let firstSeen = 0;

    for (const entry of (har.log && har.log.entries) || []) {
        for (const ws of entry._webSocketMessages || []) {
            const raw = ws.payload && ws.payload.buffer;
            if (!raw) continue;
            let message;
            try {
                message = gate.decode(Buffer.from(raw, 'base64'));
            } catch {
                continue;
            }
            const meta = message.meta || {};
            if (String(meta.service_name || '') !== 'gamepb.travelpb.TravelService') continue;
            const method = String(meta.method_name || '');
            let body = Buffer.from(message.body || []);
            if (!body.length) continue;
            if (Number(meta.message_type) === 1) {
                if (method !== 'PlaceItem' && method !== 'SendInvite' && method !== 'GetDiaries') continue;
                try {
                    body = await cryptoWasm.decryptBuffer(body);
                } catch {
                    continue;
                }
                if (!requests[method]) requests[method] = body.toString('hex');
            } else {
                if (!['GetTravelInfo', 'ListSentInvites', 'SendInvite', 'PlaceItem', 'ClaimInitialItem'].includes(method)) continue;
                const key = replies[method] ? `${method}#2` : method;
                replies[key] = body.toString('hex');
            }
            firstSeen += 1;
        }
    }

    const payload = {
        source: path.basename(harPath),
        captured_at: '2026-12-11T11:24:23+08:00',
        note: 'SEND 体已用 cryptoWasm 解密；字段号见 docs/travel-protocols.md',
        requests,
        replies,
    };
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`wrote ${path.relative(path.resolve(__dirname, '..'), outFile)} requests=${Object.keys(requests).join(',')} replies=${Object.keys(replies).join(',')} frames=${firstSeen}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
