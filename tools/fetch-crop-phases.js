'use strict';

/**
 * 按 plant bundle manifest，把某个 Crop 的 6 个生长阶段贴图下到
 * core/src/gameConfig/plant_images/<asset>/<phase>.png。
 *
 * 阶段对应关系（与 plant_images 现有约定一致）：
 *   1 = Crop_N_Seed，2..6 = Crop_N_2 .. Crop_N_6
 *
 * 贴图是 Cocos native 资源：UUID 形如 `<压缩uuid>@6c48a`，
 * 实际图片在 native/<标准uuid前2位>/<标准uuid>.<nativeHash>.png。
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const SERVER = 'https://cdn-resource.nqf.qq.com/release/';
const BUNDLE = 'plant';
// 版本号取自客户端 src/settings.*.json 的 assets.bundleVers.plant。
// 换版本时改这里，或者用 --manifest 指定本地已下载的 config.<version>.json。
const BUNDLE_VERSION = process.env.PLANT_BUNDLE_VERSION || 'd60b9';

/** Cocos 压缩 UUID → 标准 8-4-4-4-12 UUID。 */
function decodeCocosUuid(value) {
    const uuid = String(value || '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return uuid.toLowerCase();
    if (!/^[A-Za-z0-9+/]{22}$/.test(uuid)) throw new Error(`不支持的 Cocos UUID: ${uuid}`);
    let hex = uuid.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const left = BASE64_ALPHABET.indexOf(uuid[i]);
        const right = BASE64_ALPHABET.indexOf(uuid[i + 1]);
        hex += (left >> 2).toString(16);
        hex += (((left & 3) << 2) | (right >> 4)).toString(16);
        hex += (right & 15).toString(16);
    }
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function download(url, redirects = 0) {
    return new Promise((resolve, reject) => {
        if (redirects > 4) return reject(new Error('重定向过多'));
        https.get(url, { headers: { 'user-agent': 'qq-farm-bot/plant-images' } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(download(new URL(res.headers.location, url).href, redirects + 1));
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}: ${url}`)); }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        }).on('error', reject);
    });
}

async function main() {
    const asset = process.argv[2];
    const outDir = process.argv[3];
    if (!asset || !outDir) throw new Error('用法: node fetch-crop-phases.js <Crop_533> <输出目录>');

    const manifestUrl = `${SERVER}remote/${BUNDLE}/config.${BUNDLE_VERSION}.json`;
    console.log(`[清单] ${BUNDLE}@${BUNDLE_VERSION}`);
    const manifest = JSON.parse((await download(manifestUrl)).toString('utf8'));
    const importVers = new Map();
    for (let i = 0; i < manifest.versions.import.length; i += 2) {
        importVers.set(Number(manifest.versions.import[i]), String(manifest.versions.import[i + 1]));
    }
    const nativeVers = new Map();
    for (let i = 0; i < manifest.versions.native.length; i += 2) {
        nativeVers.set(Number(manifest.versions.native[i]), String(manifest.versions.native[i + 1]));
    }

    const pathIndex = new Map();
    for (const [rawIndex, entry] of Object.entries(manifest.paths)) pathIndex.set(entry[0], Number(rawIndex));

    const phases = [
        { phase: 1, suffix: '_Seed' },
        { phase: 2, suffix: '_2' },
        { phase: 3, suffix: '_3' },
        { phase: 4, suffix: '_4' },
        { phase: 5, suffix: '_5' },
        { phase: 6, suffix: '_6' },
    ];

    fs.mkdirSync(outDir, { recursive: true });
    for (const { phase, suffix } of phases) {
        // 注意用 `model/v4/<asset>_<阶段>` 这个 ImageAsset 自己的索引去查 native hash，
        // 而不是 `.../texture` 子资源的索引 —— 后者在 versions.native 里没有条目。
        const assetPath = `model/v4/${asset}${suffix}`;
        const assetIndex = pathIndex.get(assetPath);
        if (assetIndex === undefined) { console.warn(`跳过 ${assetPath}：manifest 里没有`); continue; }
        const rawUuid = String(manifest.uuids[assetIndex]).split('@')[0];
        const uuid = decodeCocosUuid(rawUuid);
        const hash = nativeVers.get(assetIndex);
        if (!hash) { console.warn(`跳过 ${assetPath}：缺少 native hash`); continue; }

        const url = `${SERVER}remote/${BUNDLE}/native/${uuid.slice(0, 2)}/${uuid}.${hash}.png`;
        const buffer = await download(url);
        if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`不是 PNG: ${url}`);
        const target = path.join(outDir, `${phase}.png`);
        fs.writeFileSync(target, buffer);
        console.log(`${phase}.png  ${buffer.length} 字节  sha256=${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16)}  <- ${assetPath}`);
    }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
