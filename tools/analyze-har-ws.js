/*
 * Parse a WebSocket HAR capture of gate-obt.nqf.qq.com, decrypt SEND bodies with
 * the project's own cryptoWasm, and dump raw protobuf wire structure.
 *
 * Usage:
 *   pnpm -C core exec tsx ../tools/analyze-har-ws.js <capture.har> [--filter Travel] [--dump]
 *
 * Modes:
 *   (default)  print service.method statistics (count, send/recv, error codes)
 *   --dump     dump every matching message as a wire-format field tree
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');

const args = process.argv.slice(2);
const harPath = path.resolve(args[0] || '');
const filterIdx = args.indexOf('--filter');
const filter = filterIdx >= 0 ? String(args[filterIdx + 1] || '') : '';
const dump = args.includes('--dump');
const directionIdx = args.indexOf('--direction');
const onlyDirection = directionIdx >= 0 ? String(args[directionIdx + 1] || '').toUpperCase() : '';

const protoDir = path.resolve(__dirname, '../core/src/proto');
const protoFiles = fs.readdirSync(protoDir)
    .filter(name => name.endsWith('.proto'))
    .map(name => path.join(protoDir, name));

function b64(value) {
    if (!value) return Buffer.alloc(0);
    return Buffer.from(String(value), 'base64');
}

function readVarint(buf, start) {
    let result = 0n;
    let shift = 0n;
    let pos = start;
    while (pos < buf.length) {
        const byte = buf[pos];
        result |= BigInt(byte & 0x7f) << shift;
        pos += 1;
        if ((byte & 0x80) === 0) return { value: result, pos };
        shift += 7n;
        if (shift > 70n) break;
    }
    return null;
}

function tryParse(buf) {
    const fields = [];
    let pos = 0;
    while (pos < buf.length) {
        const key = readVarint(buf, pos);
        if (!key) return null;
        const fieldNo = Number(key.value >> 3n);
        const wireType = Number(key.value & 7n);
        if (fieldNo <= 0) return null;
        pos = key.pos;
        if (wireType === 0) {
            const v = readVarint(buf, pos);
            if (!v) return null;
            fields.push({ fieldNo, wireType, value: v.value });
            pos = v.pos;
        } else if (wireType === 1) {
            if (pos + 8 > buf.length) return null;
            fields.push({ fieldNo, wireType, value: buf.subarray(pos, pos + 8).toString('hex') });
            pos += 8;
        } else if (wireType === 2) {
            const len = readVarint(buf, pos);
            if (!len) return null;
            const end = len.pos + Number(len.value);
            if (Number(len.value) < 0 || end > buf.length) return null;
            fields.push({ fieldNo, wireType, value: buf.subarray(len.pos, end) });
            pos = end;
        } else if (wireType === 5) {
            if (pos + 4 > buf.length) return null;
            fields.push({ fieldNo, wireType, value: buf.readUInt32LE(pos) });
            pos += 4;
        } else {
            return null;
        }
    }
    return fields;
}

function printable(buf) {
    const text = buf.toString('utf8');
    if (text.length === 0) return null;
    if (!/^[\x20-\x7e\u4e00-\u9fa5\r\n\t]*$/.test(text)) return null;
    if (!/[A-Za-z\u4e00-\u9fa5]{2}/.test(text)) return null;
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

function wireTree(buf, depth = 0, maxDepth = 6) {
    if (depth > maxDepth) return '<max-depth>';
    const fields = tryParse(buf);
    if (!fields || fields.length === 0) return null;
    // Reject obviously-binary parses: a real message should consume the whole buffer
    // and have a plausible field count.
    const out = {};
    for (const field of fields) {
        const key = String(field.fieldNo);
        if (field.wireType === 0) {
            (out[key] = out[key] || []).push(field.value.toString());
            continue;
        }
        if (field.wireType === 5) {
            (out[key] = out[key] || []).push(field.value);
            continue;
        }
        if (field.wireType === 1) {
            (out[key] = out[key] || []).push(`fixed64:${field.value}`);
            continue;
        }
        const bytes = field.value;
        const text = printable(bytes);
        const nested = depth < maxDepth ? wireTree(bytes, depth + 1, maxDepth) : null;
        const entry = nested ? nested : (text != null ? text : `bytes(${bytes.length}):${bytes.toString('hex').slice(0, 48)}`);
        (out[key] = out[key] || []).push(entry);
    }
    return out;
}

async function main() {
    if (!harPath || !fs.existsSync(harPath)) {
        console.error('har file not found:', harPath);
        process.exitCode = 1;
        return;
    }
    const root = new protobuf.Root();
    await root.load(protoFiles, { keepCase: true });
    const gate = root.lookupType('gatepb.Message');

    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entries = (har.log && har.log.entries) || [];
    const messages = [];
    for (const entry of entries) {
        for (const ws of entry._webSocketMessages || []) {
            const buf = b64(ws.payload && ws.payload.buffer);
            if (!buf.length) continue;
            let message;
            try {
                message = gate.decode(buf);
            } catch {
                continue;
            }
            messages.push({ flow: ws.flow, timestamp: ws.timestamp, message });
        }
    }

    const stats = new Map();
    for (const item of messages) {
        const meta = item.message.meta || {};
        const service = String(meta.service_name || '');
        const method = String(meta.method_name || '');
        const direction = Number(meta.message_type) === 1 ? 'SEND' : 'RECV';
        const key = `${service}.${method}`;
        const record = stats.get(key) || { service, method, send: 0, recv: 0, errors: new Map(), samples: [] };
        if (direction === 'SEND') record.send += 1; else record.recv += 1;
        const code = String(meta.error_code ?? '0');
        if (code !== '0') record.errors.set(code, (record.errors.get(code) || 0) + 1);
        record.samples.push(item);
        stats.set(key, record);
    }

    if (!dump) {
        const rows = [...stats.values()]
            .filter(r => !filter || r.service.includes(filter) || r.method.includes(filter))
            .sort((a, b) => (b.send + b.recv) - (a.send + a.recv));
        for (const r of rows) {
            const errors = r.errors.size ? ` errors=${JSON.stringify([...r.errors])}` : '';
            console.log(`${r.service}.${r.method}\tsend=${r.send}\trecv=${r.recv}${errors}`);
        }
        return;
    }

    for (const r of stats.values()) {
        if (filter && !r.service.includes(filter) && !r.method.includes(filter)) continue;
        for (const item of r.samples) {
            const meta = item.message.meta || {};
            const direction = Number(meta.message_type) === 1 ? 'SEND' : 'RECV';
            if (onlyDirection && direction !== onlyDirection) continue;
            let body = Buffer.from(item.message.body || []);
            if (direction === 'SEND' && body.length) {
                try {
                    body = await cryptoWasm.decryptBuffer(body);
                } catch (error) {
                    console.log(`# ${r.service}.${r.method} ${direction} decrypt-failed ${error && error.message}`);
                    continue;
                }
            }
            const header = {
                ts: item.timestamp,
                flow: item.flow,
                direction,
                service: String(meta.service_name || ''),
                method: String(meta.method_name || ''),
                errorCode: String(meta.error_code ?? '0'),
                errorMessage: String(meta.error_message || ''),
                clientSeq: String(meta.client_seq ?? ''),
                serverSeq: String(meta.server_seq ?? ''),
                bodyLen: body.length,
            };
            console.log(`# ${JSON.stringify(header)}`);
            if (!body.length) continue;
            const tree = wireTree(body);
            console.log(JSON.stringify(tree, null, 1));
        }
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
