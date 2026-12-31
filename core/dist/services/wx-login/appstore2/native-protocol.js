"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.__test = exports.getNativeWxLoginCode = void 0;
exports.parseLoginCodeResponse = parseLoginCodeResponse;
exports.createNativeWxLoginGetter = createNativeWxLoginGetter;
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_net_1 = __importDefault(require("node:net"));
const { resolveTargets } = require('./httpdns');
const { loginBudget } = require('./login-budget');
const { getCachedSession, invalidateCachedSession, sessionCacheKey, setCachedSession, } = require('./session-cache');
const RECORD_TYPE = 0xF103;
const DEFAULT_HOST_APP = Buffer.from('wxd44977328b36e647');
const SERVER_PUBLIC_KEY = Buffer.from('04ef87876d6478b15f1796eab12068610541173b7176b67f1dcc86683e901acd44d18b4ac36938251d0812dd0cf842aa2d6cbb8115712d1c0087dcefc14a44cd58', 'hex');
const TRANSFER_PATH = Buffer.from('/ilink/ilinkapp/mp/wxaruntime_transfer');
const TRANSFER_HOST = Buffer.from('shortcloud.weixin.com');
const SHORT_HOST = 'shortcloud.weixin.com';
const MMTLS_CLIENT_VERSION = 524545;
function uint32BE(value) {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(value);
    return buffer;
}
function encodeVarint(value) {
    let remaining = BigInt(value);
    if (remaining < 0n)
        throw new RangeError('varint value must be non-negative');
    const bytes = [];
    do {
        let byte = Number(remaining & 0x7fn);
        remaining >>= 7n;
        if (remaining)
            byte |= 0x80;
        bytes.push(byte);
    } while (remaining);
    return Buffer.from(bytes);
}
function decodeVarint(buffer, offset) {
    let value = 0n;
    let shift = 0n;
    for (let index = offset; index < buffer.length; index++) {
        const byte = buffer[index];
        value |= BigInt(byte & 0x7F) << shift;
        if (!(byte & 0x80))
            return [value, index + 1];
        shift += 7n;
        if (shift > 70n)
            throw new Error('varint too long');
    }
    throw new Error('truncated varint');
}
function encodeFieldBytes(field, body) {
    return Buffer.concat([
        encodeVarint(field * 8 + 2),
        encodeVarint(body.length),
        body,
    ]);
}
function encodeFieldVarint(field, value) {
    return Buffer.concat([encodeVarint(field * 8), encodeVarint(value)]);
}
function decodeProtoFields(buffer) {
    const fields = new Map();
    let offset = 0;
    while (offset < buffer.length) {
        const [tag, afterTag] = decodeVarint(buffer, offset);
        offset = afterTag;
        const field = Number(tag >> 3n);
        const wire = Number(tag & 7n);
        if (wire === 0) {
            const [value, next] = decodeVarint(buffer, offset);
            fields.set(field, value);
            offset = next;
        }
        else if (wire === 2) {
            const [length, next] = decodeVarint(buffer, offset);
            offset = next;
            const end = offset + Number(length);
            if (!Number.isSafeInteger(end) || end > buffer.length)
                throw new Error('truncated protobuf');
            fields.set(field, buffer.subarray(offset, end));
            offset = end;
        }
        else
            break;
    }
    return fields;
}
function requiredField(fields, field, name) {
    const value = fields.get(field);
    if (!Buffer.isBuffer(value)) {
        throw new TypeError(`${name} is missing (fields: ${[...fields.keys()].join(',') || 'none'})`);
    }
    return value;
}
function sha256(data) {
    return node_crypto_1.default.createHash('sha256').update(data).digest();
}
function hmacSha256(key, data) {
    return node_crypto_1.default.createHmac('sha256', key).update(data).digest();
}
function hkdfExpand(secret, label, context, size) {
    const blocks = [];
    let previous = Buffer.alloc(0);
    let produced = 0;
    for (let counter = 1; produced < size; counter++) {
        previous = hmacSha256(secret, Buffer.concat([previous, Buffer.from(label), context, Buffer.from([counter])]));
        blocks.push(previous);
        produced += previous.length;
    }
    return Buffer.concat(blocks).subarray(0, size);
}
function gcmNonce(iv, seq) {
    const nonce = Buffer.from(iv);
    const sequence = Buffer.alloc(8);
    sequence.writeBigUInt64BE(BigInt(seq));
    for (let index = 0; index < 8; index++)
        nonce[nonce.length - 8 + index] ^= sequence[index];
    return nonce;
}
function recordGcmAad(seq, type, payloadLength) {
    const aad = Buffer.alloc(13);
    aad.writeBigUInt64BE(BigInt(seq));
    aad[8] = type;
    aad.writeUInt16BE(RECORD_TYPE, 9);
    aad.writeUInt16BE(payloadLength, 11);
    return aad;
}
function sealGcm(key, iv, seq, type, data) {
    const cipher = node_crypto_1.default.createCipheriv(`aes-${key.length * 8}-gcm`, key, gcmNonce(iv, seq));
    cipher.setAAD(recordGcmAad(seq, type, data.length + 16));
    return Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}
function openGcm(key, iv, seq, type, data) {
    if (data.length < 16)
        throw new Error('invalid gcm payload');
    const decipher = node_crypto_1.default.createDecipheriv(`aes-${key.length * 8}-gcm`, key, gcmNonce(iv, seq));
    decipher.setAAD(recordGcmAad(seq, type, data.length));
    decipher.setAuthTag(data.subarray(data.length - 16));
    return Buffer.concat([
        decipher.update(data.subarray(0, data.length - 16)),
        decipher.final(),
    ]);
}
function sealBytes(key, plain, aad = Buffer.alloc(0)) {
    const iv = node_crypto_1.default.randomBytes(12);
    const cipher = node_crypto_1.default.createCipheriv(`aes-${key.length * 8}-gcm`, key, iv);
    cipher.setAAD(aad);
    return Buffer.concat([cipher.update(plain), cipher.final(), iv, cipher.getAuthTag()]);
}
function unsealBytes(key, blob, aad = Buffer.alloc(0)) {
    if (blob.length < 28)
        throw new Error('invalid encrypted payload');
    const split = blob.length - 28;
    const decipher = node_crypto_1.default.createDecipheriv(`aes-${key.length * 8}-gcm`, key, blob.subarray(split, split + 12));
    decipher.setAAD(aad);
    decipher.setAuthTag(blob.subarray(split + 12));
    return Buffer.concat([decipher.update(blob.subarray(0, split)), decipher.final()]);
}
function encodeRecord(type, body) {
    const header = Buffer.alloc(5);
    header[0] = type;
    header.writeUInt16BE(RECORD_TYPE, 1);
    header.writeUInt16BE(body.length, 3);
    return Buffer.concat([header, body]);
}
function decodeRecords(data) {
    const records = [];
    for (let offset = 0; offset + 5 <= data.length;) {
        const length = data.readUInt16BE(offset + 3);
        if (data.readUInt16BE(offset + 1) !== RECORD_TYPE || offset + 5 + length > data.length)
            break;
        records.push({
            type: data[offset],
            body: data.subarray(offset + 5, offset + 5 + length),
        });
        offset += 5 + length;
    }
    return records;
}
function encodeHandshake(type, body) {
    const header = Buffer.alloc(5);
    header.writeUInt32BE(body.length + 1);
    header[4] = type;
    return Buffer.concat([header, body]);
}
function decodeHandshake(buffer) {
    if (buffer.length < 5 || buffer.readUInt32BE() + 4 > buffer.length) {
        throw new Error('invalid handshake');
    }
    return { type: buffer[4], body: buffer.subarray(5) };
}
function lz4Literal(data) {
    if (data.length < 15)
        return Buffer.concat([Buffer.from([data.length << 4]), data]);
    const header = [0xF0];
    let remaining = data.length - 15;
    while (remaining >= 255) {
        header.push(255);
        remaining -= 255;
    }
    header.push(remaining);
    return Buffer.concat([Buffer.from(header), data]);
}
function lz4Decompress(data) {
    const output = [];
    for (let index = 0; index < data.length;) {
        const token = data[index++];
        let literalLength = token >> 4;
        if (literalLength === 15) {
            let extra;
            do {
                extra = data[index++];
                literalLength += extra;
            } while (extra === 255);
        }
        for (const end = index + literalLength; index < end; index++)
            output.push(data[index]);
        if (index >= data.length)
            break;
        const offset = data.readUInt16LE(index);
        index += 2;
        let matchLength = (token & 15) + 4;
        if ((token & 15) === 15) {
            let extra;
            do {
                extra = data[index++];
                matchLength += extra;
            } while (extra === 255);
        }
        for (let count = 0; count < matchLength; count++) {
            output.push(output[output.length - offset]);
        }
    }
    return Buffer.from(output);
}
function encodeWpkg(ints, bytes) {
    const parts = [encodeVarint(1)];
    for (const key of Object.keys(ints).map(Number).sort((a, b) => a - b)) {
        parts.push(encodeVarint(key), encodeVarint(ints[key]));
    }
    parts.push(encodeVarint(0));
    for (const key of Object.keys(bytes).map(Number).sort((a, b) => a - b)) {
        parts.push(encodeVarint(key), encodeVarint(bytes[key].length), bytes[key]);
    }
    const packed = Buffer.concat(parts);
    return Buffer.concat([packed, encodeVarint(0), encodeVarint(packed.length + 1)]);
}
function readWpkg(buffer) {
    let offset = 0;
    [, offset] = decodeVarint(buffer, offset);
    for (;;) {
        const [field, next] = decodeVarint(buffer, offset);
        offset = next;
        if (!field)
            break;
        [, offset] = decodeVarint(buffer, offset);
    }
    for (;;) {
        const [field, next] = decodeVarint(buffer, offset);
        offset = next;
        if (!field)
            break;
        const [length, afterLength] = decodeVarint(buffer, offset);
        offset = afterLength + Number(length);
    }
    [, offset] = decodeVarint(buffer, offset);
    return offset;
}
function encodeShort(cmd, seq, body) {
    const header = Buffer.alloc(16);
    header.writeUInt32BE(16 + body.length);
    header.writeUInt16BE(0x1110, 4);
    header.writeUInt16BE(0x076D, 6);
    header.writeUInt32BE(cmd, 8);
    header.writeUInt32BE(seq, 12);
    return Buffer.concat([header, body]);
}
function decodeShort(buffer) {
    if (buffer.length < 16 || buffer.readUInt32BE() > buffer.length) {
        throw new Error('invalid shortlink');
    }
    return {
        cmd: buffer.readUInt32BE(8),
        seq: buffer.readUInt32BE(12),
        body: buffer.subarray(16, buffer.readUInt32BE()),
    };
}
function createEcdh() {
    const e = node_crypto_1.default.createECDH('prime256v1');
    return { e, pub: e.generateKeys() };
}
function deriveKeys(secret, label, hash, size = 56) {
    const derived = hkdfExpand(secret, label, hash, size);
    return {
        ck: derived.subarray(0, 16),
        sk: derived.subarray(16, 32),
        ci: derived.subarray(32, 44),
        si: derived.subarray(44, 56),
    };
}
function deriveOneWayKeys(secret, label, hash) {
    const derived = hkdfExpand(secret, label, hash, 28);
    return { key: derived.subarray(0, 16), iv: derived.subarray(16, 28) };
}
function buildClientHello(pub1, pub2) {
    const random = node_crypto_1.default.randomBytes(32);
    const timestamp = uint32BE(Math.floor(Date.now() / 1000));
    const offers = [pub1, pub2].map((pub, index) => {
        const prefix = Buffer.alloc(6);
        prefix.writeUInt32BE(index ? 2 : 1, 0);
        prefix.writeUInt16BE(65, 4);
        const offer = Buffer.concat([prefix, pub]);
        return Buffer.concat([uint32BE(offer.length), offer]);
    });
    const keyShares = Buffer.concat([
        Buffer.from([0, 16, 2]),
        ...offers,
        Buffer.from([0, 0, 0, 1]),
    ]);
    const extension = Buffer.concat([Buffer.from([1]), uint32BE(keyShares.length), keyShares]);
    return encodeHandshake(1, Buffer.concat([
        Buffer.from([3, 0xF1, 1, 0xC0, 0x2B]),
        random,
        timestamp,
        uint32BE(extension.length),
        extension,
    ]));
}
function buildPskClientHello(ticket, timestamp) {
    const ticketExtension = Buffer.concat([
        Buffer.from([0x00, 0x0F, 0x01]),
        uint32BE(ticket.length),
        ticket,
    ]);
    const extension = Buffer.concat([
        Buffer.from([0x01]),
        uint32BE(ticketExtension.length),
        ticketExtension,
    ]);
    const body = Buffer.concat([
        Buffer.from([0x03, 0xF1, 0x01, 0x00, 0xA8]),
        node_crypto_1.default.randomBytes(32),
        uint32BE(timestamp),
        uint32BE(extension.length),
        extension,
    ]);
    return encodeHandshake(0x01, body);
}
function buildManualRequest(buffer, app) {
    const raw = Buffer.from(String(buffer || ''), 'base64');
    const fields = decodeProtoFields(raw);
    const ticket = fields.get(1);
    const device = fields.get(2);
    const host = fields.get(3);
    if (!Buffer.isBuffer(ticket)
        || !ticket.length
        || !Buffer.isBuffer(device)
        || !device.length) {
        throw new Error('invalid login buffer');
    }
    const base = Buffer.concat([
        encodeFieldBytes(1, app),
        encodeFieldVarint(2, 1901),
    ]);
    const req = Buffer.concat([
        encodeFieldBytes(1, base),
        encodeFieldBytes(3, encodeFieldBytes(1, ticket)),
        encodeFieldVarint(4, 4),
        encodeFieldBytes(6, Buffer.alloc(0)),
        encodeFieldVarint(7, 0),
        encodeFieldVarint(8, 6),
    ]);
    return {
        req,
        device,
        host: Buffer.isBuffer(host) && host.length ? host : DEFAULT_HOST_APP,
    };
}
function buildHybridRequest(plain) {
    const ephemeral = createEcdh();
    const secret = sha256(ephemeral.e.computeSecret(SERVER_PUBLIC_KEY));
    const hash1 = sha256(Buffer.concat([
        Buffer.from('1'),
        Buffer.from('415'),
        ephemeral.pub,
    ]));
    const contentKey = node_crypto_1.default.randomBytes(32);
    const encryptedKey = sealBytes(secret.subarray(0, 24), contentKey, hash1);
    const okm = hkdfExpand(hmacSha256(Buffer.from('security hdkf expand'), contentKey), '', hash1, 56);
    const compressed = lz4Literal(plain);
    const hash2 = sha256(Buffer.concat([
        Buffer.from('1'),
        Buffer.from('415'),
        ephemeral.pub,
        encryptedKey,
    ]));
    const encrypted = sealBytes(okm.subarray(0, 24), compressed, hash2);
    const wire = Buffer.concat([
        encodeFieldVarint(1, 1),
        encodeFieldBytes(2, Buffer.concat([
            encodeFieldVarint(1, 415),
            encodeFieldBytes(2, ephemeral.pub),
        ])),
        encodeFieldBytes(3, encryptedKey),
        encodeFieldBytes(4, Buffer.alloc(0)),
        encodeFieldBytes(5, encrypted),
    ]);
    return { temp: { e: ephemeral.e, okm, comp: compressed }, wire };
}
function parseManualAuthResponse(body, temp) {
    let hybridResponse;
    try {
        const offset = readWpkg(body);
        if (offset < body.length && body[offset] === 0x0A)
            hybridResponse = body.subarray(offset);
    }
    catch { }
    if (!hybridResponse) {
        const marker = Buffer.from([0x08, 0x9F, 0x03, 0x12, 0x41, 0x04]);
        const offset = body.indexOf(marker);
        if (offset < 2)
            throw new Error('HybridEcdhResponse not found');
        hybridResponse = body.subarray(offset - 2);
    }
    const response = decodeProtoFields(hybridResponse);
    const keyFields = decodeProtoFields(requiredField(response, 1, 'HybridEcdhResponse field 1'));
    const peer = requiredField(keyFields, 2, 'HybridEcdhResponse server public key');
    const ciphertext = requiredField(response, 3, 'HybridEcdhResponse ciphertext');
    const credentialVersion = Number(response.get(2) || 1n);
    const secret = sha256(temp.e.computeSecret(peer));
    const aad = sha256(Buffer.concat([
        temp.okm.subarray(24),
        temp.comp,
        Buffer.from('415'),
        peer,
        Buffer.from(String(credentialVersion)),
    ]));
    const plain = lz4Decompress(unsealBytes(secret.subarray(0, 24), ciphertext, aad));
    const manual = decodeProtoFields(plain);
    const resultFields = decodeProtoFields(requiredField(manual, 3, 'ManualAuthResponse field 3'));
    if (!Buffer.isBuffer(resultFields.get(2))) {
        const rawCode = resultFields.get(4);
        const rawMessage = resultFields.get(5);
        const code = typeof rawCode === 'bigint' ? Number(BigInt.asIntN(32, rawCode)) : null;
        const detail = Buffer.isBuffer(rawMessage)
            ? rawMessage.toString('utf8').replace(/\s+/g, ' ').slice(0, 160)
            : 'unknown error';
        throw new Error(`ManualAuth rejected: code=${code ?? 'unknown'} message=${detail || 'unknown error'}`);
    }
    const sessionFields = decodeProtoFields(requiredField(resultFields, 2, 'ManualAuthResponse session block'));
    const identityFields = decodeProtoFields(requiredField(resultFields, 3, 'ManualAuthResponse identity block'));
    return {
        sendKey: requiredField(sessionFields, 1, 'ManualAuthResponse send key'),
        recvKey: requiredField(sessionFields, 2, 'ManualAuthResponse receive key'),
        f9: Buffer.isBuffer(sessionFields.get(9)) ? sessionFields.get(9) : Buffer.alloc(0),
        uin: identityFields.get(1),
    };
}
function loginCodeFromPlain(plain) {
    const outer = decodeProtoFields(plain);
    const inner = decodeProtoFields(requiredField(outer, 2, 'wx.login response field 2'));
    for (const field of [1, 2]) {
        const block = inner.get(field);
        if (!Buffer.isBuffer(block))
            continue;
        const ret = decodeProtoFields(block).get(1);
        if (typeof ret === 'bigint' && ret !== 0n) {
            const stage = field === 1 ? 'jslogin_business' : 'jslogin_result';
            throw new Error(`wx.login ${stage} rejected: code=${Number(BigInt.asIntN(32, ret))}`);
        }
    }
    const code = inner.get(3);
    if (Buffer.isBuffer(code) && code.length)
        return code.toString();
    return null;
}
/** 纯解析：解析 wx.login 的 JSLoginResponse；业务拒绝优先于响应中的 code。 */
function parseLoginCodeResponse(plain) {
    return loginCodeFromPlain(plain);
}
function buildJsPlain(uin, appId, host) {
    const mac = node_crypto_1.default.randomBytes(6);
    mac[0] = (mac[0] | 0x02) & 0xFE;
    const deviceId = Buffer.from((mac.toString('hex').match(/../g) || []).join('-').toUpperCase());
    const uin32 = BigInt.asUintN(32, uin);
    const sessionInfo = (name) => Buffer.concat([
        encodeFieldBytes(1, Buffer.from('sessionkey')),
        encodeFieldVarint(2, uin32),
        encodeFieldBytes(3, deviceId),
        encodeFieldVarint(4, 1661404927),
        encodeFieldBytes(5, Buffer.from(name)),
        encodeFieldVarint(6, 0),
    ]);
    const innerRequest = Buffer.concat([
        encodeFieldBytes(1, sessionInfo('UnifiedPCWindows')),
        encodeFieldBytes(2, Buffer.from(appId)),
        encodeFieldVarint(4, 1),
        encodeFieldBytes(5, Buffer.alloc(0)),
        encodeFieldBytes(6, Buffer.alloc(0)),
        encodeFieldVarint(7, 1),
    ]);
    return Buffer.concat([
        encodeFieldBytes(1, sessionInfo('Windows')),
        encodeFieldBytes(2, Buffer.from('/cgi-bin/mmbiz-bin/js-login')),
        encodeFieldBytes(3, host),
        encodeFieldVarint(4, 5),
        encodeFieldBytes(5, innerRequest),
        encodeFieldBytes(6, Buffer.from(appId)),
        encodeFieldVarint(7, 1029),
        encodeFieldVarint(8, 1610627409),
        encodeFieldBytes(9, Buffer.from('WindowsxWebPlugin')),
        encodeFieldVarint(10, 573651281),
    ]);
}
function buildCodeEnvelope(session, plain) {
    const encrypted = sealBytes(session.sendKey, lz4Literal(plain));
    const head = encodeWpkg({
        1: 1,
        2: session.uin,
        3: 0,
        4: 0,
        5: MMTLS_CLIENT_VERSION,
        6: 11,
        7: 0,
        8: 0,
        9: 0,
        10: 1,
        11: 0,
        12: 0,
        13: 0,
        17: 0,
        18: 1,
        20: 1504,
        21: 0,
        22: session.uin,
        23: 0,
        25: 16,
        26: 4,
        28: 1,
        29: 1,
        30: 0,
    }, {
        14: Buffer.alloc(0),
        24: session.deviceId,
        27: session.f9,
    });
    const inner = encodeShort(0x0B41, 0, Buffer.concat([head, encrypted]));
    const body = Buffer.concat([
        Buffer.alloc(2),
        TRANSFER_PATH,
        Buffer.alloc(2),
        TRANSFER_HOST,
        Buffer.alloc(4),
        inner,
    ]);
    body.writeUInt16BE(TRANSFER_PATH.length, 0);
    body.writeUInt16BE(TRANSFER_HOST.length, 2 + TRANSFER_PATH.length);
    body.writeUInt32BE(inner.length, 4 + TRANSFER_PATH.length + TRANSFER_HOST.length);
    return Buffer.concat([uint32BE(body.length), body]);
}
function isBusinessRejection(error) {
    const message = String((error && error.message) || error || '');
    return /rejected: code=/.test(message);
}
function shortError(error, limit = 120) {
    return String((error && error.message) || error || '').replace(/\s+/g, ' ').slice(0, limit);
}
function openSocket(host, port, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const s = node_net_1.default.createConnection({ host, port });
        const chunks = [];
        let ended = false;
        let lastError = null;
        let settled = false;
        s.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        s.on('end', () => { ended = true; });
        s.on('close', () => { ended = true; });
        s.on('error', (error) => {
            lastError = error;
            ended = true;
        });
        const timer = setTimeout(() => {
            if (settled)
                return;
            settled = true;
            s.destroy();
            reject(new Error('connection timeout'));
        }, timeout);
        s.once('connect', () => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            let offset = 0;
            resolve({
                s,
                async take() {
                    const deadline = Date.now() + timeout;
                    for (;;) {
                        const all = Buffer.concat(chunks);
                        if (all.length - offset >= 5) {
                            const length = all.readUInt16BE(offset + 3);
                            if (all.length - offset >= length + 5) {
                                const record = {
                                    type: all[offset],
                                    body: all.subarray(offset + 5, offset + 5 + length),
                                };
                                offset += 5 + length;
                                return record;
                            }
                        }
                        if (ended || Date.now() > deadline) {
                            throw lastError || new Error('socket read timeout');
                        }
                        await new Promise(done => setTimeout(done, 10));
                    }
                },
                send(buffer) {
                    return new Promise((ok, fail) => {
                        s.write(buffer, error => error ? fail(error) : ok());
                    });
                },
                close: () => s.destroy(),
            });
        });
        s.once('error', (error) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            s.destroy();
            reject(error);
        });
    });
}
async function requestCodeOnSession(session, appId, target) {
    const env = buildCodeEnvelope(session, buildJsPlain(session.uin, appId, session.hostAppId));
    const timestamp = Math.floor(Date.now() / 1000);
    const hello = buildPskClientHello(session.ticket, timestamp);
    const earlyKeys = deriveOneWayKeys(session.psk, 'early data key expansion', sha256(hello));
    const type8 = Buffer.from([
        0, 0, 0, 16, 8, 0, 0, 0, 11, 1, 0, 0, 0, 6, 0, 18, 0, 0, 0, 0,
    ]);
    type8.writeUInt32BE(timestamp, 16);
    const body = Buffer.concat([
        encodeRecord(0x19, hello),
        encodeRecord(0x19, sealGcm(earlyKeys.key, earlyKeys.iv, 1, 0x19, type8)),
        encodeRecord(0x17, sealGcm(earlyKeys.key, earlyKeys.iv, 2, 0x17, env)),
        encodeRecord(0x15, sealGcm(earlyKeys.key, earlyKeys.iv, 3, 0x15, Buffer.from([0, 0, 0, 3, 0, 1, 1]))),
    ]);
    const requestHead = `POST /mmtls/${timestamp.toString(16).padStart(8, '0')} HTTP/1.0\r\nAccept: */*\r\nCache-Control: no-cache\r\nConnection: close\r\nContent-Length: ${body.length}\r\nContent-Type: application/octet-stream\r\nHost: ${SHORT_HOST}\r\nUpgrade: mmtls\r\nUser-Agent: MicroMessenger Client\r\nX-Online-Host: ${SHORT_HOST}\r\n\r\n`;
    const connection = await openSocket(target.host, target.port, 8000);
    const chunks = [];
    connection.s.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    let finishWait;
    const finished = new Promise((done) => {
        finishWait = done;
        connection.s.once('end', done);
        connection.s.once('close', done);
        connection.s.once('error', done);
    });
    let waitTimer;
    try {
        waitTimer = setTimeout(finishWait, 8000);
        await connection.send(Buffer.concat([Buffer.from(requestHead), body]));
        await finished;
    }
    finally {
        if (waitTimer)
            clearTimeout(waitTimer);
        connection.close();
    }
    const raw = Buffer.concat(chunks);
    const headerEnd = raw.indexOf('\r\n\r\n');
    if (headerEnd < 0)
        throw new Error('ShortLink returned an invalid HTTP response');
    const responseRecords = decodeRecords(raw.subarray(headerEnd + 4));
    const serverHello = responseRecords.find(record => record.type === 0x16)?.body;
    const appData = responseRecords.find(record => record.type === 0x17)?.body;
    if (!serverHello || !appData) {
        throw new Error('ShortLink response missing ServerHello/AppData');
    }
    const transcripts = [
        Buffer.concat([hello, serverHello]),
        Buffer.concat([hello, type8, serverHello]),
        Buffer.concat([hello, serverHello, type8]),
    ];
    for (const transcript of transcripts) {
        const handshakeKeys = deriveOneWayKeys(session.psk, 'handshake key expansion', sha256(transcript));
        for (const seq of [2, 1, 3]) {
            let decrypted;
            try {
                decrypted = openGcm(handshakeKeys.key, handshakeKeys.iv, seq, 0x17, appData);
            }
            catch {
                continue;
            }
            const candidates = [decrypted];
            try {
                candidates.unshift(decodeShort(decrypted).body);
            }
            catch { }
            for (const candidate of candidates) {
                for (let offset = 0; offset < Math.min(220, candidate.length); offset++) {
                    try {
                        const plain = lz4Decompress(unsealBytes(session.recvKey, candidate.subarray(offset)));
                        const code = loginCodeFromPlain(plain);
                        if (code)
                            return code;
                    }
                    catch (error) {
                        if (isBusinessRejection(error))
                            throw error;
                    }
                }
            }
        }
    }
    throw new Error('ShortLink AppData decrypt/parse failed');
}
async function tryShortTargets(session, appId, options = {}) {
    const resolve = options.resolveTargets || ((kind) => resolveTargets(kind));
    const requestOnSession = options.requestOnSession || requestCodeOnSession;
    const failures = [];
    for (const target of await resolve('short')) {
        try {
            return await requestOnSession(session, appId, target);
        }
        catch (error) {
            if (isBusinessRejection(error))
                throw error;
            failures.push(`${target.host}:${target.port} ${shortError(error)}`);
        }
    }
    throw new Error(`Unable to request wx.login code: ${failures.join('; ') || 'no HTTPDNS target available'}`);
}
async function establishSession(loginBuffer, resolver = (kind) => resolveTargets(kind)) {
    const { req, device, host } = buildManualRequest(loginBuffer, node_crypto_1.default.randomBytes(32));
    const failures = [];
    for (const target of (await resolver('long')).slice(0, 8)) {
        let connection = null;
        try {
            connection = await openSocket(target.host, target.port);
            const clientA = createEcdh();
            const clientB = createEcdh();
            const hello = buildClientHello(clientA.pub, clientB.pub);
            await connection.send(encodeRecord(0x16, hello));
            const serverRecord = await connection.take();
            const serverHello = decodeHandshake(serverRecord.body).body;
            const extensionLength = serverHello.readUInt32BE(36);
            const extension = serverHello.subarray(40, 40 + extensionLength);
            if (extension.length < 78 || extension[0] !== 0x01) {
                throw new Error('invalid ServerHello key-share extension');
            }
            const secret = sha256(clientA.e.computeSecret(extension.subarray(13, 78)));
            const transcript = [hello, serverRecord.body];
            const handshakeKeys = deriveKeys(secret, 'handshake key expansion', sha256(Buffer.concat(transcript)));
            let certificateHash;
            const ticketEntries = [];
            let rxSeq = 1;
            for (;;) {
                const record = await connection.take();
                const plain = openGcm(handshakeKeys.sk, handshakeKeys.si, rxSeq++, record.type, record.body);
                const handshake = decodeHandshake(plain);
                if (handshake.type !== 0x14)
                    transcript.push(plain);
                if (handshake.type === 0x0F) {
                    certificateHash = sha256(Buffer.concat(transcript));
                }
                if (handshake.type === 0x04) {
                    let offset = 1;
                    const count = handshake.body[0] || 0;
                    for (let index = 0; index < count; index++) {
                        const length = handshake.body.readUInt32BE(offset);
                        const entry = handshake.body.subarray(offset + 4, offset + 4 + length);
                        offset += 4 + length;
                        ticketEntries.push(entry);
                    }
                }
                if (handshake.type === 0x14) {
                    const hash = sha256(Buffer.concat(transcript));
                    const verify = hmacSha256(hkdfExpand(secret, 'server finished', Buffer.alloc(0), 32), hash);
                    if (!handshake.body.subarray(2).equals(verify)) {
                        throw new Error('MMTLS server verification failed');
                    }
                    const appKeys = deriveKeys(hkdfExpand(secret, 'expanded secret', hash, 32), 'application data key expansion', hash);
                    const finish = encodeHandshake(0x14, Buffer.concat([
                        Buffer.from([0, 32]),
                        hmacSha256(hkdfExpand(secret, 'client finished', Buffer.alloc(0), 32), hash),
                    ]));
                    await connection.send(encodeRecord(0x16, sealGcm(handshakeKeys.ck, handshakeKeys.ci, 1, 0x16, finish)));
                    const hybrid = buildHybridRequest(req);
                    const authBody = Buffer.concat([
                        encodeWpkg({
                            1: 1,
                            2: 0,
                            3: 0,
                            4: 0,
                            5: MMTLS_CLIENT_VERSION,
                            6: 11,
                            7: 0,
                            8: 0,
                            9: 0,
                            10: 1,
                            11: 0,
                            12: 0,
                            13: 0,
                            17: 0,
                            18: 1,
                            20: 1504,
                            21: 0,
                            22: 0,
                            23: 0,
                            25: 17,
                            26: 4,
                            28: 1,
                            29: 1,
                            30: 0,
                        }, {
                            14: Buffer.alloc(0),
                            24: device,
                            27: Buffer.alloc(0),
                        }),
                        hybrid.wire,
                    ]);
                    await connection.send(encodeRecord(0x17, sealGcm(appKeys.ck, appKeys.ci, 2, 0x17, encodeShort(0x0D7D, 0, authBody))));
                    const authRecord = await connection.take();
                    const auth = decodeShort(openGcm(appKeys.sk, appKeys.si, rxSeq++, authRecord.type, authRecord.body));
                    const state = parseManualAuthResponse(auth.body, hybrid.temp);
                    const certificate = certificateHash;
                    const tickets = certificate
                        ? ticketEntries
                            .filter(entry => entry[0] === 1)
                            .map(ticket => ({
                            psk: hkdfExpand(secret, 'PSK_ACCESS', certificate, 32),
                            ticket,
                        }))
                        : [];
                    if (!state.sendKey || !state.recvKey || !state.uin || !tickets.length) {
                        throw new Error('ManualAuth did not return a usable session');
                    }
                    return {
                        ...state,
                        deviceId: device,
                        hostAppId: host,
                        ...tickets[0],
                    };
                }
            }
        }
        catch (error) {
            failures.push(`${target.host}:${target.port} ${shortError(error)}`);
        }
        finally {
            if (connection)
                connection.close();
        }
    }
    throw new Error(`Unable to establish WeChat protocol session: ${failures.join('; ') || 'no HTTPDNS target succeeded'}`);
}
const defaultCache = {
    sessionCacheKey,
    getCachedSession,
    setCachedSession,
    invalidateCachedSession,
};
function createNativeWxLoginGetter(overrides = {}) {
    const activeResolve = overrides.resolveTargets
        || ((kind) => resolveTargets(kind));
    const dependencies = {
        resolveTargets: activeResolve,
        establishSession: overrides.establishSession
            || ((loginBuffer) => establishSession(loginBuffer, activeResolve)),
        requestCodeOnSession: overrides.requestCodeOnSession
            || ((session, appId) => tryShortTargets(session, appId, { resolveTargets: activeResolve })),
        budget: overrides.budget || loginBudget,
        cache: overrides.cache || defaultCache,
        now: overrides.now || (() => Date.now()),
    };
    return async function getCode(loginBuffer, appId, options = {}) {
        const cacheKey = dependencies.cache.sessionCacheKey(loginBuffer, appId);
        const cached = dependencies.cache.getCachedSession(cacheKey, dependencies.now());
        if (cached) {
            try {
                return await dependencies.requestCodeOnSession(cached, appId);
            }
            catch (error) {
                if (isBusinessRejection(error))
                    throw error;
                dependencies.cache.invalidateCachedSession(cacheKey);
            }
        }
        const accountId = String(options.accountId || '');
        if (accountId) {
            const budget = dependencies.budget.take(accountId, dependencies.now());
            if (!budget.allowed) {
                const minutes = Math.round(dependencies.budget.windowMs / 60_000);
                const seconds = Math.ceil(budget.retryAfterMs / 1_000);
                throw new Error(`登录预算已用尽（${minutes} 分钟内已登录 ${budget.used} 次）：${seconds} 秒后自动恢复，本次不再打上游`);
            }
        }
        const session = await dependencies.establishSession(loginBuffer);
        dependencies.cache.setCachedSession(cacheKey, session, dependencies.now());
        try {
            return await dependencies.requestCodeOnSession(session, appId);
        }
        catch (error) {
            if (!isBusinessRejection(error))
                dependencies.cache.invalidateCachedSession(cacheKey);
            throw error;
        }
    };
}
/** 应用宝2生产入口。stage 3 的扫码取码与 stage 5 的后台换码都只调用这里。 */
exports.getNativeWxLoginCode = createNativeWxLoginGetter();
/**
 * 仅用于离线单测的协议构件。生产代码不得依赖该对象。
 */
exports.__test = {
    encodeVarint,
    decodeVarint,
    encodeFieldBytes,
    encodeFieldVarint,
    decodeProtoFields,
    hmacSha256,
    hkdfExpand,
    sealGcm,
    openGcm,
    sealBytes,
    unsealBytes,
    encodeRecord,
    decodeRecords,
    encodeHandshake,
    decodeHandshake,
    lz4Literal,
    lz4Decompress,
    encodeWpkg,
    readWpkg,
    encodeShort,
    decodeShort,
    buildManualRequest,
    buildHybridRequest,
    parseManualAuthResponse,
    buildJsPlain,
    buildCodeEnvelope,
    buildPskClientHello,
    tryShortTargets,
    isBusinessRejection,
};
//# sourceMappingURL=native-protocol.js.map