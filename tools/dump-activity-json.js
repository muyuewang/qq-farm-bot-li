/*
 * Decode ActivityService.Operate reply / ActivityList for a given activity id
 * from a WebSocket HAR capture, using the project's proto definitions.
 *
 * Usage:
 *   pnpm -C core exec tsx ../tools/dump-activity-json.js <capture.har> <activityId> [methodFilter]
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');

const harPath = path.resolve(process.argv[2] || '');
const targetId = String(process.argv[3] || '');
const methodFilter = process.argv[4] ? String(process.argv[4]) : '';

const protoDir = path.resolve(__dirname, '../core/src/proto');
const protoFiles = fs.readdirSync(protoDir).filter(n => n.endsWith('.proto')).map(n => path.join(protoDir, n));

function normalize(value) {
    if (value == null) return value;
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        const text = Buffer.from(value).toString('utf8');
        if (/^[\x20-\x7e\u4e00-\u9fa5\r\n\t]*$/.test(text) && /[A-Za-z\u4e00-\u9fa5]{2}/.test(text)) {
            return { utf8: text };
        }
        return { hex: Buffer.from(value).toString('hex') };
    }
    if (Array.isArray(value)) return value.map(normalize);
    if (typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = normalize(v);
        return out;
    }
    return value;
}

function findEntries(list, wanted) {
    const hits = [];
    const queue = [...(list || [])];
    while (queue.length) {
        const entry = queue.shift();
        if (!entry) continue;
        queue.push(...(entry.children || []));
        const id = String(entry.activity && entry.activity.activity_id || '');
        if (id === wanted) hits.push(entry);
    }
    return hits;
}

async function main() {
    const root = new protobuf.Root();
    await root.load(protoFiles, { keepCase: true });
    const gate = root.lookupType('gatepb.Message');
    const listType = root.lookupType('gamepb.activitypb.ActivityListReply');
    const operateReply = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    const options = { longs: String, enums: String, defaults: false, arrays: false, objects: true };

    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entries = (har.log && har.log.entries) || [];
    let index = 0;
    for (const entry of entries) {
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
            const method = String(meta.method_name || '');
            if (Number(meta.message_type) === 1) continue;
            if (methodFilter && method !== methodFilter) continue;
            if (method !== 'Operate' && method !== 'List') continue;
            let body = Buffer.from(message.body || []);
            if (!body.length) continue;
            let decoded;
            try {
                decoded = method === 'Operate'
                    ? operateReply.toObject(operateReply.decode(body), options)
                    : listType.toObject(listType.decode(body), options);
            } catch (error) {
                continue;
            }
            const list = (decoded && decoded.data ? decoded.data.activities : decoded.activities) || [];
            if (method === 'Operate') {
                const id = String((decoded && decoded.activity_id) || '');
                if (targetId && id !== targetId) continue;
                index += 1;
                const data = decoded.data || {};
                console.log(`# [${index}] Operate seq=${meta.client_seq} activity=${id} operate_type=${decoded.operate_type} growthFund=${data.growth_fund ? 'yes' : 'no'}`);
                if (data.growth_fund) console.log(JSON.stringify(normalize(data.growth_fund), null, 1));
                continue;
            }
            const hits = findEntries(list, targetId);
            if (!hits.length) continue;
            index += 1;
            console.log(`# [${index}] ${method} seq=${meta.client_seq} state=${decoded.state} error=${meta.error_code}`);
            for (const hit of hits) {
                console.log(JSON.stringify(normalize(hit), null, 1));
            }
        }
    }
    if (!index) console.error('no matching activity entries');
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
