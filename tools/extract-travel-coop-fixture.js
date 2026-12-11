/*
 * 从 2026-12-11 15:04 的大小号同游抓包里，抽出同游相关报文补进测试 fixture。
 *
 * Usage: pnpm -C core exec tsx ../tools/extract-travel-coop-fixture.js <capture.har> <tag>
 *   tag 决定写进 fixture 的键名，例如 coop / coop2
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');

const harPath = path.resolve(process.argv[2] || '');
const tag = process.argv[3] || 'coop';
const fixturePath = path.resolve(__dirname, '../core/tests/fixtures/travel-capture.json');
const protoDir = path.resolve(__dirname, '../core/src/proto');

/** 想抓的方法，SEND 与 RECV 各取最后一条（同一次操作会重放多次）。 */
const WANTED = {
    'ListSentInvites': 'ListSentInvitesReply',
    'ListReceivedInvites': 'ListReceivedInvitesReply',
    'PlaceItem': 'PlaceItemReply',
    'GetTravelInfo': 'GetTravelInfoReply',
};

async function main() {
    const root = new protobuf.Root();
    await root.load([path.join(protoDir, 'game.proto'), path.join(protoDir, 'corepb.proto'), path.join(protoDir, 'travelpb.proto')], { keepCase: true });
    const gate = root.lookupType('gatepb.Message');

    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const send = {};
    const recv = {};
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
            if (!WANTED[method]) continue;
            let body = Buffer.from(message.body || []);
            if (!body.length) continue;
            const isSend = Number(meta.message_type) === 1;
            if (isSend) {
                body = await cryptoWasm.decryptBuffer(body);
                send[method] = body.toString('hex');
            }
            else {
                recv[method] = body.toString('hex');
            }
        }
    }

    if (!Object.keys(recv).length) {
        console.error('没有抓到 TravelService 回包');
        process.exitCode = 1;
        return;
    }

    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
    fixture[tag] = {
        captured_at: String(process.argv[4] || '2026-12-11T15:04+08:00'),
        note: '同游：大小号互相邀请并结伴出发',
        requests: send,
        replies: recv,
    };
    fs.writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
    for (const [name, hex] of Object.entries(send)) console.log(`SEND ${name} ${hex.length / 2}B`);
    for (const [name, hex] of Object.entries(recv)) console.log(`RECV ${name} ${hex.length / 2}B`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
