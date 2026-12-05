'use strict';

/**
 * 生成 plant_images 阶段贴图的完整来源清单：core/src/gameConfig/plant_images/plant-phase-sources.json
 *
 * 背景：贴图（约 34MB）按设计不入 Git 仓库，只保留 manifest.json。
 * 本地开发机有图、部署服务器没有，导致服务端 existsSync 检查失败、前端只能回落到种子图。
 * milk-tea-phase-sources.json 只覆盖 45 个活动作物，普通作物（如红薯 Crop_307）补不到。
 *
 * 本脚本遍历 manifest 里的每个 Crop_* 条目，从官方 plant bundle manifest 反查
 * 6 个生长阶段的 native PNG 地址，并用本地已有文件的 sha256 作为校验值，
 * 供服务端启动时按清单自动下载缺失贴图。
 *
 *   node tools/generate-plant-phase-sources.js [--bundle-version d60b9] [--check]
 *
 * --check 会**下载**清单里前 N 条做 sha 对比，用于确认 CDN 版本与本地一致。
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const SERVER = 'https://cdn-resource.nqf.qq.com/release/';
const BUNDLE = 'plant';

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'core', 'src', 'gameConfig', 'plant_images');
const OUT = path.join(DIR, 'plant-phase-sources.json');

const args = process.argv.slice(2);
const bundleVersionArg = args.indexOf('--bundle-version');
// 默认取 fetch-crop-phases.js 里记录过的版本；CDN 换版时用 --bundle-version 指定。
const BUNDLE_VERSION = bundleVersionArg >= 0
    ? String(args[bundleVersionArg + 1] || '')
    : (process.env.PLANT_BUNDLE_VERSION || 'd60b9');
const doCheck = args.includes('--check');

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
        if (redirects > 5) return reject(new Error('重定向过多'));
        https.get(url, { headers: { 'user-agent': 'qq-farm-bot/plant-images' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(download(new URL(res.headers.location, url).href, redirects + 1));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}: ${url}`));
            }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        }).on('error', reject);
    });
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

const PHASES = [
    { phase: 1, suffix: '_Seed' },
    { phase: 2, suffix: '_2' },
    { phase: 3, suffix: '_3' },
    { phase: 4, suffix: '_4' },
    { phase: 5, suffix: '_5' },
    { phase: 6, suffix: '_6' },
];

async function main() {
    const manifestPath = path.join(DIR, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    console.log(`[清单] ${BUNDLE}@${BUNDLE_VERSION}`);
    const bundleManifest = JSON.parse((await download(`${SERVER}remote/${BUNDLE}/config.${BUNDLE_VERSION}.json`)).toString('utf8'));
    const importVers = new Map();
    for (let i = 0; i < bundleManifest.versions.import.length; i += 2) {
        importVers.set(Number(bundleManifest.versions.import[i]), String(bundleManifest.versions.import[i + 1]));
    }
    const nativeVers = new Map();
    for (let i = 0; i < bundleManifest.versions.native.length; i += 2) {
        nativeVers.set(Number(bundleManifest.versions.native[i]), String(bundleManifest.versions.native[i + 1]));
    }
    const pathIndex = new Map();
    for (const [rawIndex, entry] of Object.entries(bundleManifest.paths)) {
        pathIndex.set(entry[0], Number(rawIndex));
    }

    const items = [];
    const stats = { keys: 0, crops: 0, resolved: 0, missingLocal: 0, unresolved: 0, unresolvedKeys: [] };

    for (const key of Object.keys(manifest)) {
        stats.keys += 1;
        const match = /^Crop_(\d+)$/.exec(key);
        if (!match) continue;
        stats.crops += 1;

        for (const { phase, suffix } of PHASES) {
            const localFile = path.join(DIR, key, `${phase}.png`);
            if (!fs.existsSync(localFile)) {
                stats.missingLocal += 1;
                continue;
            }
            const assetPath = `model/v4/${key}${suffix}`;
            const assetIndex = pathIndex.get(assetPath);
            if (assetIndex === undefined) {
                stats.unresolved += 1;
                if (!stats.unresolvedKeys.includes(key)) stats.unresolvedKeys.push(key);
                continue;
            }
            const rawUuid = String(bundleManifest.uuids[assetIndex]).split('@')[0];
            const uuid = decodeCocosUuid(rawUuid);
            const hash = nativeVers.get(assetIndex);
            if (!hash) {
                stats.unresolved += 1;
                if (!stats.unresolvedKeys.includes(key)) stats.unresolvedKeys.push(key);
                continue;
            }
            const sourceUrl = `${SERVER}remote/${BUNDLE}/native/${uuid.slice(0, 2)}/${uuid}.${hash}.png`;
            const localBuffer = fs.readFileSync(localFile);
            items.push({
                asset: key,
                phase,
                file: `${key}/${phase}.png`,
                sourceUrl,
                sha256: sha256(localBuffer),
                bytes: localBuffer.length,
            });
            stats.resolved += 1;
        }
    }

    // 活动作物（Plant_xxx）暂不纳入：其资源名与 Crop_* 规则不同，单独处理成本高。
    const payload = {
        generatedAt: new Date().toISOString(),
        bundle: BUNDLE,
        bundleVersion: BUNDLE_VERSION,
        notes: '作物 6 阶段官方贴图来源清单；由 tools/generate-plant-phase-sources.js 生成，sha256 取自本地已校验文件。',
        stats: {
            crops: stats.crops,
            resolved: stats.resolved,
            unresolved: stats.unresolved,
            missingLocal: stats.missingLocal,
        },
        items,
    };
    fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 1)}\n`);
    console.log(`写出 ${path.relative(ROOT, OUT)}：${items.length} 条，覆盖 ${new Set(items.map(i => i.asset)).size} 个作物`);
    if (stats.unresolved > 0) {
        console.log(`未解析 ${stats.unresolved} 条（涉及 ${stats.unresolvedKeys.length} 个作物，通常是新作物未进本版本 bundle）：${stats.unresolvedKeys.slice(0, 8).join(', ')}`);
    }

    if (doCheck) {
        const sample = items.filter(item => item.asset === 'Crop_307' || item.asset === 'Crop_1').slice(0, 4);
        for (const item of sample) {
            const buf = await download(item.sourceUrl);
            const same = sha256(buf) === item.sha256;
            console.log(`  校验 ${item.file}: CDN ${buf.length}B sha=${sha256(buf).slice(0, 12)} 本地=${item.sha256.slice(0, 12)} ${same ? 'OK' : '不一致'}`);
        }
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
