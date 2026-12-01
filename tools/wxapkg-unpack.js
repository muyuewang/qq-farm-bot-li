'use strict';

/**
 * 微信 PC 端（radium，微信 4.x）wxapkg 解密 + 解包。
 *
 * 加密格式（V1MMWX）：
 *   [0,6)      "V1MMWX" 魔数
 *   [6,1030)   1024 字节 AES-256-CBC 密文
 *   [1030,..)  其余全部 XOR 掩码
 *
 * 密钥派生：PBKDF2-HMAC-SHA1(password=appid, salt="saltiest", iter=1000, dklen=32)
 * IV：固定 "the iv: 16 bytes"
 * XOR 掩码：appid 倒数第二个字符的 charCode（appid 短于 2 时回退 0x66）
 *
 * 解密后是标准 wxapkg（0xBE 开头），按官方索引表解包。
 *
 * 用法：
 *   node tools/wxapkg-unpack.js --appid wx5306c5978fdb76e4 --in <包目录或单文件> --out <输出目录>
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAGIC = Buffer.from('V1MMWX', 'utf8');
const IV = Buffer.from('the iv: 16 bytes', 'utf8');
const SALT = Buffer.from('saltiest', 'utf8');
const HEAD_BYTES = 1024;

function deriveKey(appid) {
    return crypto.pbkdf2Sync(appid, SALT, 1000, 32, 'sha1');
}

/** 解密 V1MMWX 包；已经是明文（0xBE 开头）则原样返回。 */
function decryptPackage(buf, appid) {
    if (buf.length < 6 || !buf.subarray(0, 6).equals(MAGIC)) {
        if (buf.length > 0 && buf.readUInt8(0) === 0xbe) return buf;
        throw new Error('不是 V1MMWX 包，也不是明文 wxapkg');
    }
    if (buf.length < 6 + HEAD_BYTES) throw new Error('包体过短，无法解密');

    const key = deriveKey(appid);
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, IV);
    // 1024 是 16 的整数倍，不需要 padding
    decipher.setAutoPadding(false);
    const head = Buffer.concat([
        decipher.update(buf.subarray(6, 6 + HEAD_BYTES)),
        decipher.final(),
    ]);

    const xorByte = appid.length >= 2 ? appid.charCodeAt(appid.length - 2) : 0x66;
    const rest = Buffer.from(buf.subarray(6 + HEAD_BYTES));
    for (let i = 0; i < rest.length; i += 1) rest[i] ^= xorByte;

    return Buffer.concat([head, rest]);
}

/**
 * 读一个文件名。
 *
 * 微信打包器会在部分文件名中间插入 0x01 标记字节（如
 * `418448e6-....a<0x01>2533.json`），而长度字段**不含**这个标记。
 * 照长度硬截会少读 1 字节，导致后面 offset/size 全部错位。
 *
 * 但不是每个包都这样，所以这里给两种模式：
 *   skipMarkers=false  严格按长度读（多数包）
 *   skipMarkers=true   跳过 0x01 并顺延（含标记的包）
 * 由外层按「整包结构是否自洽」决定用哪种，避免误伤正常文件。
 */
function readEntryName(buf, start, nameLength, skipMarkers) {
    const bytes = [];
    let cursor = start;
    let consumed = 0;
    while (consumed < nameLength) {
        if (cursor >= buf.length) throw new Error('文件名越界，索引损坏');
        const byte = buf.readUInt8(cursor);
        cursor += 1;
        if (skipMarkers && byte === 0x01) continue; // 标记字节：吃掉但不计长度
        bytes.push(byte);
        consumed += 1;
    }
    return { name: Buffer.from(bytes).toString('utf8'), span: cursor - start };
}

function parseIndex(buf, skipMarkers) {
    const fileCount = buf.readUInt32BE(14);
    const entries = [];
    let cursor = 18;
    for (let i = 0; i < fileCount; i += 1) {
        if (cursor + 4 > buf.length) throw new Error(`第 ${i} 项索引越界`);
        const nameLength = buf.readUInt32BE(cursor);
        cursor += 4;
        const { name, span } = readEntryName(buf, cursor, nameLength, skipMarkers);
        cursor += span;
        if (cursor + 8 > buf.length) throw new Error(`第 ${i} 项偏移越界`);
        const offset = buf.readUInt32BE(cursor);
        cursor += 4;
        const size = buf.readUInt32BE(cursor);
        cursor += 4;
        entries.push({ name, offset, size });
    }
    return entries;
}

/** 整包自洽性：名字合法、偏移落在包体内。 */
function isSane(entries, totalLength) {
    return entries.every(entry => entry.name.startsWith('/')
        && !/[\u0000-\u001f]/.test(entry.name)
        && Number.isInteger(entry.offset) && Number.isInteger(entry.size)
        && entry.offset >= 0 && entry.size >= 0 && entry.offset + entry.size <= totalLength);
}

/** 解析明文 wxapkg，返回 [{ name, offset, size }]。 */
function readIndex(buf) {
    if (buf.readUInt8(0) !== 0xbe) throw new Error('明文包魔数不是 0xBE，解密失败');
    const info1 = buf.readUInt32BE(1);
    const indexLength = buf.readUInt32BE(5);
    const bodyLength = buf.readUInt32BE(9);
    const lastMark = buf.readUInt8(13);
    if (lastMark !== 0xed) throw new Error(`包尾部标记异常: 0x${lastMark.toString(16)}`);

    let entries;
    try {
        entries = parseIndex(buf, false);
        if (!isSane(entries, buf.length)) entries = parseIndex(buf, true);
    } catch {
        entries = parseIndex(buf, true);
    }
    if (!isSane(entries, buf.length)) throw new Error('索引解析后结构不自洽，包可能损坏');
    return { entries, info1, indexLength, bodyLength };
}

function safeJoin(root, relative) {
    const target = path.resolve(root, relative);
    if (target !== root && !target.startsWith(root + path.sep)) {
        throw new Error(`路径越界: ${relative}`);
    }
    return target;
}

/**
 * 部分条目在包体里前置 1 个标记字节（实测：settings.*.json 是 0xBC、
 * resources config.*.json 是 0x4A、tsdk.wasm 是 0x0E），而长度字段**不含**它。
 * 直接按 offset/size 截取会「头多 1 字节、尾少 1 字节」——JSON 尾部缺 `}`，
 * wasm 尾部缺 1 字节。这里按扩展名的魔数判断是否需要右移 1 字节。
 */
const CONTENT_MAGIC = {
    '.json': [[0x7b], [0x5b], [0xef, 0xbb, 0xbf]],
    '.wasm': [[0x00, 0x61, 0x73, 0x6d]],
    '.png': [[0x89, 0x50, 0x4e, 0x47]],
    '.jpg': [[0xff, 0xd8]],
    '.jpeg': [[0xff, 0xd8]],
    '.gif': [[0x47, 0x49, 0x46]],
    '.zip': [[0x50, 0x4b]],
};

function looksLikeContent(slice, ext) {
    const magics = CONTENT_MAGIC[ext];
    if (!magics) return true; // 未知类型不做判断，按原样输出
    return magics.some(magic => magic.every((byte, index) => slice[index] === byte));
}

function readEntryData(buf, entry, relative) {
    const ext = path.extname(relative).toLowerCase();
    const direct = buf.subarray(entry.offset, entry.offset + entry.size);
    if (looksLikeContent(direct, ext)) return direct;
    const shifted = buf.subarray(entry.offset + 1, entry.offset + 1 + entry.size);
    if (entry.offset + 1 + entry.size <= buf.length && looksLikeContent(shifted, ext)) return shifted;
    return direct; // 都不匹配时保持原样，交给人眼判断
}

/** 解包明文 wxapkg 到目录，返回写出的文件列表。 */
function unpackTo(buf, outDir) {
    const { entries } = readIndex(buf);
    const written = [];
    for (const entry of entries) {
        // wxapkg 里的名字以 / 开头，直接 join 会跳出目录
        const relative = entry.name.replace(/^\/+/, '');
        if (!relative) continue;
        const target = safeJoin(outDir, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, readEntryData(buf, entry, relative));
        written.push(relative);
    }
    return written;
}

function parseArgs(argv) {
    const options = { appid: 'wx5306c5978fdb76e4' };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            console.log('用法: node tools/wxapkg-unpack.js --appid <appid> --in <包目录|单文件> --out <输出目录>');
            process.exit(0);
        }
        const key = arg.replace(/^--/, '');
        if (!['appid', 'in', 'out'].includes(key)) throw new Error(`未知参数: ${arg}`);
        const value = argv[++i];
        if (!value) throw new Error(`${arg} 缺少值`);
        options[key] = value;
    }
    if (!options.in || !options.out) throw new Error('必须同时给 --in 与 --out');
    return options;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const inputPath = path.resolve(options.in);
    const outRoot = path.resolve(options.out);

    const targets = [];
    if (fs.statSync(inputPath).isDirectory()) {
        for (const name of fs.readdirSync(inputPath)) {
            if (name.toLowerCase().endsWith('.wxapkg')) targets.push(path.join(inputPath, name));
        }
        targets.sort();
    } else {
        targets.push(inputPath);
    }
    if (targets.length === 0) throw new Error('没找到 .wxapkg 文件');

    const failed = [];
    for (const file of targets) {
        const raw = fs.readFileSync(file);
        // 每个包单独一个目录，避免不同分包同名文件互相覆盖
        const base = path.basename(file, '.wxapkg').replace(/^_+|_+$/g, '') || 'app';
        const outDir = path.join(outRoot, base);
        try {
            const plain = decryptPackage(raw, options.appid);
            fs.mkdirSync(outDir, { recursive: true });
            const written = unpackTo(plain, outDir);
            console.log(`${path.basename(file)}  ${(raw.length / 1048576).toFixed(2)}MB -> ${written.length} 个文件  => ${path.relative(process.cwd(), outDir)}`);
        } catch (error) {
            // 单个分包解析失败不该拖垮其它包
            failed.push({ file: path.basename(file), error: error.message });
            console.error(`${path.basename(file)}  解析失败: ${error.message}`);
        }
    }
    if (failed.length > 0) {
        console.error(`\n${failed.length} 个分包未解开：${failed.map(item => item.file).join(', ')}`);
        process.exitCode = 1;
    }
}

if (require.main === module) main();

module.exports = { decryptPackage, readIndex, unpackTo };
