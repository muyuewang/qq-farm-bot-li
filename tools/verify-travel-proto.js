/*
 * Regression check: decode TravelService bodies from a HAR capture with the
 * project's travelpb.proto, to make sure the field numbers still match.
 *
 * Usage: pnpm -C core exec tsx ../tools/verify-travel-proto.js <capture.har>
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');

const harPath = path.resolve(process.argv[2] || '');
const protoDir = path.resolve(__dirname, '../core/src/proto');

const REPLY_TYPES = {
    GetTravelInfo: 'gamepb.travelpb.GetTravelInfoReply',
    ClaimInitialItem: 'gamepb.travelpb.ClaimInitialItemReply',
    PlaceItem: 'gamepb.travelpb.PlaceItemReply',
    GetTravelRedDot: 'gamepb.travelpb.GetTravelRedDotReply',
    ListSentInvites: 'gamepb.travelpb.ListSentInvitesReply',
    ListReceivedInvites: 'gamepb.travelpb.ListReceivedInvitesReply',
    GetMap: 'gamepb.travelpb.GetMapReply',
    GetDiaries: 'gamepb.travelpb.GetDiariesReply',
    SendInvite: 'gamepb.travelpb.SendInviteReply',
};
const REQUEST_TYPES = {
    PlaceItem: 'gamepb.travelpb.PlaceItemRequest',
    SendInvite: 'gamepb.travelpb.SendInviteRequest',
    GetDiaries: 'gamepb.travelpb.GetDiariesRequest',
};

async function main() {
    const root = new protobuf.Root();
    await root.load([
        path.join(protoDir, 'game.proto'),
        path.join(protoDir, 'corepb.proto'),
        path.join(protoDir, 'travelpb.proto'),
    ], { keepCase: true });
    const gate = root.lookupType('gatepb.Message');
    const options = { longs: String, defaults: false, arrays: true };

    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    let checked = 0;
    let failed = 0;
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
            const service = String(meta.service_name || '');
            const method = String(meta.method_name || '');
            if (service !== 'gamepb.travelpb.TravelService') continue;
            const send = Number(meta.message_type) === 1;
            let body = Buffer.from(message.body || []);
            if (!body.length) continue;
            if (send) {
                const typeName = REQUEST_TYPES[method];
                if (!typeName) continue;
                try {
                    body = await cryptoWasm.decryptBuffer(body);
                } catch (error) {
                    console.error(`SEND ${method} decrypt failed: ${error && error.message}`);
                    failed += 1;
                    continue;
                }
                const type = root.lookupType(typeName);
                const decoded = type.toObject(type.decode(body), options);
                checked += 1;
                console.log(`ok  SEND ${method} ${body.length}B -> ${JSON.stringify(decoded)}`);
                continue;
            }
            const typeName = REPLY_TYPES[method];
            if (!typeName) continue;
            const type = root.lookupType(typeName);
            try {
                const decoded = type.toObject(type.decode(body), options);
                checked += 1;
                const data = decoded.data || decoded;
                const summary = method === 'GetTravelInfo' || method === 'PlaceItem' || method === 'ClaimInitialItem'
                    ? `status=${data.status} foods=${(data.foods || []).length} remaining=${(data.remaining || []).length} invite=${data.invite_code || ''} tier2=${JSON.stringify((data.foods || []).slice(0, 1))}`
                    : JSON.stringify(decoded).slice(0, 160);
                console.log(`ok  RECV ${method} ${body.length}B -> ${summary}`);
            } catch (error) {
                failed += 1;
                console.error(`bad RECV ${method} ${body.length}B: ${error && error.message}`);
            }
        }
    }
    console.log(`\nchecked=${checked} failed=${failed}`);
    if (failed) process.exitCode = 1;
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
