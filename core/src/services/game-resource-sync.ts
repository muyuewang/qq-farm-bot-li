import type { IncomingMessage } from 'node:http';
export {};

/**
 * 官方游戏配置、图标与变异贴图增量/全量同步服务。
 * 将更新内容写入独立的 runtime data 覆盖层（core/data/game-config-sync），
 * 避免污染源码目录导致 Git 出现未提交变更，并通过热重载在主控与 Worker 中即时生效。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const zlib = require('node:zlib');
const { TextDecoder } = require('node:util');

const {
    getResourcePath,
    getGameConfigOverlayDir,
    resolveGameConfigFile,
} = require('../config/runtime-paths');
const { getGameConfigStats, loadConfigs } = require('../config/gameConfig');

const DEFAULT_CDN_SERVER = 'https://cdn-resource.nqf.qq.com/release/';
const ALLOWED_CDN_HOSTS = new Set(['cdn-resource.nqf.qq.com']);
const KNOWN_REMOTE_BUNDLES = [
    'mainscene',
    'extraRes',
    'aiHead',
    'animal',
    'commonRes',
    'delayRes',
    'mcRes',
    'petdog',
    'plant',
    'weather',
];
const NON_RESOURCE_BUNDLES = new Set(['audio', 'internal', 'main', 'mcboot', 'resources']);
const XOR_KEY = Buffer.from('NQF_SHANGXIANDAMAI_#2026_SECURE', 'utf8');
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const WX_APP_ID = 'wx5306c5978fdb76e4';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const MAX_SETTINGS_JSON_BYTES = 128 * 1024;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_CONFIG_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 16;
const DOWNLOAD_CONCURRENCY = 8;
const DOWNLOAD_RETRIES = 2;
const MAX_LOG_LINES = 30;
const BUNDLE_TOKEN_RE = /^[\w-]{1,64}$/;

const MAINSCENE_CONFIG_SPECS = [
    { name: 'ItemInfo', assetPath: 'config/ItemInfo', relOutput: 'ItemInfo.json' },
    { name: 'Plant', assetPath: 'config/Plant', relOutput: 'Plant.json' },
    { name: 'Goods', assetPath: 'config/Goods', relOutput: 'Goods.json' },
    { name: 'RoleLevel', assetPath: 'config/RoleLevel', relOutput: 'RoleLevel.json' },
    { name: 'Land', assetPath: 'config/Land', relOutput: 'Land.json' },
    { name: 'MutantEffect', assetPath: 'config/mutant_effect', relOutput: 'MutantEffect.json' },
    { name: 'BuffCfg', assetPath: 'config/BuffCfg', relOutput: 'BuffCfg.json' },
    { name: 'Illustrated', assetPath: 'config/Illustrated', relOutput: 'Illustrated.json' },
    // 以下四项是本仓库比上游多吃的表：土地等级需求与藏品（图鉴）体系。
    // 都在 mainscene 的 config/ 下，官方每次发版都会跟着变。
    { name: 'LandLevelNeed', assetPath: 'config/LandLevelNeed', relOutput: 'LandLevelNeed.json' },
    { name: 'CollectionSeries', assetPath: 'config/CollectionSeries', relOutput: path.join('collections', 'CollectionSeries.json') },
    { name: 'CollectionGroup', assetPath: 'config/CollectionGroup', relOutput: path.join('collections', 'CollectionGroup.json') },
    { name: 'CollectionStarLevelNeed', assetPath: 'config/CollectionStarLevelNeed', relOutput: path.join('collections', 'CollectionStarLevelNeed.json') },
    { name: 'CollectionCondition', assetPath: 'config/CollectionCondition', relOutput: path.join('collections', 'CollectionCondition.json') },
    { name: 'CollectionScore', assetPath: 'config/CollectionScore', relOutput: path.join('collections', 'CollectionScore.json') },
    { name: 'CollectionScoreReward', assetPath: 'config/CollectionScoreReward', relOutput: path.join('collections', 'CollectionScoreReward.json') },
    { name: 'CollectionPedestal', assetPath: 'config/CollectionPedestal', relOutput: path.join('collections', 'CollectionPedestal.json') },
    { name: 'CollectionItem', assetPath: 'config/CollectionItem', relOutput: path.join('collections', 'CollectionItem.json') },
    { name: 'CollectionParams', assetPath: 'config/CollectionParams', relOutput: path.join('collections', 'CollectionParams.json') },
    { name: 'MutantPublicity', assetPath: 'config/MutantPublicity', relOutput: path.join('collections', 'MutantPublicity.json') },
];

/**
 * 牧场资源包（mcRes）里的配置表。官方只在 mcRes 的 mcconfig/ 下下发，
 * 本地 ranch/ 目录有同名文件的才值得同步：BigFarmLevel 是本仓库自建表，CDN 上没有，故意不列。
 */
const MCRES_CONFIG_SPECS = [
    'MCItemInfo',
    'MCAnimalConfig',
    'MCAnimalMutation',
    'MCCanConfig',
    'MCFacilityConfig',
    'MCMutantInfo',
    'MCRanchFacilityConfig',
    'MCRanchWeightTier',
    'MCTask',
].map((name: string) => ({
    name,
    assetPath: `mcconfig/${name}`,
    relOutput: path.join('ranch', `${name}.json`),
}));

export interface ParsedGameSettings {
    server: string;
    bundleVers: Record<string, string>;
    remoteBundles: Array<{ name: string; version: string }>;
}

export interface PublicDetectedSource {
    id: 'qq' | 'wx';
    platform: 'qq' | 'wx';
    label: string;
    clientVersion: string;
    packageVersion?: string;
    settingsFile: string;
    detectedAtMs: number;
    cdnServer: string;
    bundleVers: Record<string, string>;
}

interface InternalDetectedSource extends PublicDetectedSource {
    parsedSettings: ParsedGameSettings;
}

export interface SyncSummary {
    configsUpdated: number;
    updatedConfigFiles: string[];
    addedItems: number;
    addedPlants: number;
    addedIllustrated: number;
    addedMutants: number;
    addedItemNames: string[];
    imagesChecked: number;
    imagesAdded: number;
    imagesUpdated: number;
    imagesSkipped: number;
    imagesFailed: number;
    mutantImagesAdded: number;
    mutantImagesUpdated: number;
    mutantImagesSkipped: number;
    unmappedCount: number;
    reloadedWorkers: number;
    totalWorkers: number;
}

export interface PersistedSyncState {
    syncedAt: number;
    sourceId: 'qq' | 'wx' | 'settings';
    sourceLabel: string;
    clientVersion: string;
    cdnServer: string;
    bundleVers: Record<string, string>;
    assetUrls?: Record<string, string>;
    summary: SyncSummary;
}

export interface SyncJobSnapshot {
    id: string;
    status: 'running' | 'succeeded' | 'failed';
    phase: string;
    progress: { current: number; total: number };
    startedAt: number;
    finishedAt: number | null;
    error: string;
    summary: SyncSummary | null;
    recentLogs: string[];
}

export interface SyncHooks {
    reloadAllGameConfigs?: () => Promise<{ reloadedWorkers: number; totalWorkers: number }>;
}

let cachedSources: InternalDetectedSource[] | null = null;
let currentJob: SyncJobSnapshot | null = null;

function createSyncError(code: string, message: string, statusCode = 400): Error {
    return Object.assign(new Error(message), { code, statusCode });
}

function assertAllowedCdnUrl(rawUrl: string): URL {
    let url: URL;
    try {
        url = new URL(String(rawUrl || '').trim());
    } catch {
        throw createSyncError('INVALID_CDN_URL', `无效的 CDN 地址: ${rawUrl}`);
    }
    if (url.protocol !== 'https:') {
        throw createSyncError('INVALID_CDN_PROTOCOL', `CDN 地址必须使用 HTTPS: ${url.href}`);
    }
    if (!ALLOWED_CDN_HOSTS.has(url.hostname.toLowerCase())) {
        throw createSyncError('DISALLOWED_CDN_HOST', `不允许的 CDN 域名: ${url.hostname}`);
    }
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url;
}

function parseSettingsPayload(input: unknown): ParsedGameSettings {
    let obj: any;
    if (typeof input === 'string') {
        const trimmed = input.trim();
        if (!trimmed) {
            throw createSyncError('EMPTY_SETTINGS', '请提供官方 settings.json 内容');
        }
        if (Buffer.byteLength(trimmed, 'utf8') > MAX_SETTINGS_JSON_BYTES) {
            throw createSyncError('SETTINGS_TOO_LARGE', `settings.json 大小超过 ${MAX_SETTINGS_JSON_BYTES / 1024}KB 限制`);
        }
        try {
            obj = JSON.parse(trimmed);
        } catch (err: any) {
            throw createSyncError('INVALID_SETTINGS_JSON', `settings.json 格式无效: ${err?.message || err}`);
        }
    } else if (input && typeof input === 'object' && !Array.isArray(input)) {
        const serialized = JSON.stringify(input);
        if (Buffer.byteLength(serialized, 'utf8') > MAX_SETTINGS_JSON_BYTES) {
            throw createSyncError('SETTINGS_TOO_LARGE', `settings.json 大小超过 ${MAX_SETTINGS_JSON_BYTES / 1024}KB 限制`);
        }
        obj = input;
    } else {
        throw createSyncError('INVALID_SETTINGS_JSON', 'settings.json 必须是 JSON 对象');
    }

    const assets = (obj.assets && typeof obj.assets === 'object' && !Array.isArray(obj.assets))
        ? obj.assets
        : obj;
    const rawVers = assets.bundleVers;
    if (!rawVers || typeof rawVers !== 'object' || Array.isArray(rawVers)) {
        throw createSyncError('MISSING_BUNDLE_VERS', 'settings.json 缺少有效的 bundleVers 字段');
    }

    const bundleVers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawVers)) {
        if (!BUNDLE_TOKEN_RE.test(k) || typeof v !== 'string' || !BUNDLE_TOKEN_RE.test(v)) {
            throw createSyncError('INVALID_BUNDLE_VERSION', `无效的 bundle 版本项: ${k}`);
        }
        bundleVers[k] = v;
    }

    if (!bundleVers.mainscene) {
        throw createSyncError('MISSING_MAINSCENE_BUNDLE', 'bundleVers 中缺少 mainscene 版本');
    }

    const serverUrl = assertAllowedCdnUrl(
        typeof assets.server === 'string' && assets.server.trim()
            ? assets.server.trim()
            : DEFAULT_CDN_SERVER,
    );

    const requestedRemote = Array.isArray(assets.remoteBundles)
        ? assets.remoteBundles.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : Object.keys(bundleVers).filter(name => !NON_RESOURCE_BUNDLES.has(name));

    const remoteBundleSet = new Set<string>(['mainscene']);
    for (const name of requestedRemote) {
        if (!BUNDLE_TOKEN_RE.test(name)) {
            throw createSyncError('INVALID_REMOTE_BUNDLE', `无效的 remoteBundle 名称: ${name}`);
        }
        if (NON_RESOURCE_BUNDLES.has(name)) continue;
        if (bundleVers[name]) remoteBundleSet.add(name);
    }
    for (const known of KNOWN_REMOTE_BUNDLES) {
        if (bundleVers[known]) remoteBundleSet.add(known);
    }

    const remoteBundles = [...remoteBundleSet]
        .filter(name => Boolean(bundleVers[name]))
        .map(name => ({ name, version: bundleVers[name] }));

    return {
        server: serverUrl.href,
        bundleVers,
        remoteBundles,
    };
}

let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
    if (crcTable) return crcTable;
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
    }
    return crcTable;
}

function crc32(buffers: Buffer[]): number {
    const table = getCrcTable();
    let crc = 0xFFFFFFFF;
    for (const buffer of buffers) {
        for (const byte of buffer) crc = table[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function sha256Hex(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function validatePng(buffer: Buffer): { width: number; height: number } {
    if (!Buffer.isBuffer(buffer) || buffer.length < 45 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('PNG 签名无效');
    }
    let offset = 8;
    let ihdr: { width: number; height: number } | null = null;
    let idatCount = 0;
    let iendCount = 0;
    const idat: Buffer[] = [];
    while (offset < buffer.length) {
        if (offset + 12 > buffer.length) throw new Error('PNG chunk 头被截断');
        const length = buffer.readUInt32BE(offset);
        const typeBuffer = buffer.subarray(offset + 4, offset + 8);
        const type = typeBuffer.toString('ascii');
        const dataStart = offset + 8;
        const dataEnd = dataStart + length;
        if (dataEnd + 4 > buffer.length) throw new Error(`PNG ${type} chunk 越界`);
        const data = buffer.subarray(dataStart, dataEnd);
        const expectedCrc = buffer.readUInt32BE(dataEnd);
        if (crc32([typeBuffer, data]) !== expectedCrc) throw new Error(`PNG ${type} CRC 错误`);
        if (!ihdr && type !== 'IHDR') throw new Error('PNG 首块不是 IHDR');
        if (type === 'IHDR') {
            if (ihdr || length !== 13) throw new Error('PNG IHDR 重复或长度无效');
            const width = data.readUInt32BE(0);
            const height = data.readUInt32BE(4);
            if (width === 0 || height === 0 || width > 16384 || height > 16384 || width * height > 64_000_000) {
                throw new Error(`PNG 尺寸无效: ${width}x${height}`);
            }
            const bitDepth = data[8];
            const colorType = data[9];
            const validDepths: Record<number, number[]> = {
                0: [1, 2, 4, 8, 16],
                2: [8, 16],
                3: [1, 2, 4, 8],
                4: [8, 16],
                6: [8, 16],
            };
            if (!validDepths[colorType]?.includes(bitDepth) || data[10] !== 0 || data[11] !== 0 || ![0, 1].includes(data[12])) {
                throw new Error('PNG IHDR 参数无效');
            }
            ihdr = { width, height };
        } else if (type === 'IDAT') {
            idatCount += 1;
            idat.push(data);
        } else if (type === 'IEND') {
            if (length !== 0) throw new Error('PNG IEND 长度无效');
            iendCount += 1;
            break;
        }
        offset = dataEnd + 4;
    }
    if (!ihdr || idatCount === 0 || iendCount !== 1) throw new Error('PNG 缺少 IHDR/IDAT/IEND');
    try {
        zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: 128 * 1024 * 1024 });
    } catch (err: any) {
        throw new Error(`PNG IDAT 解压失败: ${err?.message || err}`);
    }
    return ihdr;
}

function writeFileAtomic(targetPath: string, data: Buffer | string): void {
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}-${Date.now()}.tmp`);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    try {
        fs.writeFileSync(tempPath, buf, { flag: 'wx' });
        fs.renameSync(tempPath, targetPath);
    } catch (err) {
        try {
            if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        } catch {}
        throw err;
    }
}

function decryptWxapkgSettings(pkgPath: string): { settingsRaw: string; settingsFile: string; projectName: string } | null {
    const buf: Buffer = fs.readFileSync(pkgPath);
    let raw = buf;
    if (buf.subarray(0, 6).toString('latin1') === 'V1MMWX') {
        const key = crypto.pbkdf2Sync(WX_APP_ID, 'saltiest', 1000, 32, 'sha1');
        const iv = Buffer.from('the iv: 16 bytes', 'utf8');
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        decipher.setAutoPadding(false);
        const headDec = Buffer.concat([decipher.update(buf.subarray(6, 6 + 1024)), decipher.final()]);
        const tail = buf.subarray(6 + 1024);
        const xorByte = WX_APP_ID.charCodeAt(WX_APP_ID.length - 2);
        const tailDec = Buffer.allocUnsafe(tail.length);
        for (let i = 0; i < tail.length; i += 1) tailDec[i] = tail[i] ^ xorByte;
        raw = Buffer.concat([headDec.subarray(0, 1023), tailDec]);
    }
    if (raw.length < 18 || raw[0] !== 0xBE || raw[13] !== 0xED) return null;
    const fileCount = raw.readUInt32BE(14);
    let pos = 18;
    let settingsRaw = '';
    let settingsFile = '';
    let projectName = '';
    for (let i = 0; i < fileCount; i += 1) {
        if (pos + 4 > raw.length) break;
        const nameLen = raw.readUInt32BE(pos);
        pos += 4;
        if (pos + nameLen + 8 > raw.length) break;
        const name = raw.subarray(pos, pos + nameLen).toString('utf8');
        pos += nameLen;
        const offset = raw.readUInt32BE(pos);
        pos += 4;
        const size = raw.readUInt32BE(pos);
        pos += 4;
        if (offset + size > raw.length) continue;
        if (/\/src\/settings(?:\.[^./]+)?\.json$/i.test(name)) {
            settingsRaw = raw.subarray(offset, offset + size).toString('utf8');
            settingsFile = path.basename(name);
        } else if (/\/project\.config\.json$/i.test(name)) {
            try {
                const cfg = JSON.parse(raw.subarray(offset, offset + size).toString('utf8'));
                if (typeof cfg?.projectname === 'string') projectName = cfg.projectname.trim();
            } catch {}
        }
    }
    return settingsRaw ? { settingsRaw, settingsFile, projectName } : null;
}

function normalizeClientVersionLabel(rawName: unknown): string {
    const s = String(rawName || '').trim();
    if (!s) return '';
    return s.replace(/^client_/i, '').trim();
}

function detectQqLocalSource(appDataDir: string): InternalDetectedSource | null {
    const miniSrcRoot = path.join(appDataDir, 'QQEX', 'miniapp', 'temps', 'miniapp_src');
    if (!fs.existsSync(miniSrcRoot)) return null;
    let best: { source: InternalDetectedSource; mtimeMs: number } | null = null;
    try {
        for (const entry of fs.readdirSync(miniSrcRoot, { withFileTypes: true })) {
            if (!entry.isDirectory() || !entry.name.startsWith('1112386029_')) continue;
            const pkgDir = path.join(miniSrcRoot, entry.name);
            const srcDir = path.join(pkgDir, 'src');
            if (!fs.existsSync(srcDir)) continue;
            const settingsName = fs.readdirSync(srcDir)
                .filter((n: string) => /^settings(?:\.[^.]+)?\.json$/i.test(n))
                .sort()[0];
            if (!settingsName) continue;
            try {
                const settingsPath = path.join(srcDir, settingsName);
                const settingsRaw = fs.readFileSync(settingsPath, 'utf8');
                const parsedSettings = parseSettingsPayload(settingsRaw);
                const mtimeMs = Math.round(fs.statSync(settingsPath).mtimeMs);
                let clientVersion = '';
                const projPath = path.join(pkgDir, 'project.config.json');
                if (fs.existsSync(projPath)) {
                    try {
                        const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
                        clientVersion = normalizeClientVersionLabel(proj?.projectname);
                    } catch {}
                }
                const label = clientVersion
                    ? `QQ 官方缓存 (${clientVersion})`
                    : `QQ 官方缓存 (${parsedSettings.bundleVers.mainscene})`;
                const candidate: InternalDetectedSource = {
                    id: 'qq',
                    platform: 'qq',
                    label,
                    clientVersion,
                    settingsFile: settingsName,
                    detectedAtMs: mtimeMs,
                    cdnServer: parsedSettings.server,
                    bundleVers: parsedSettings.bundleVers,
                    parsedSettings,
                };
                if (!best || mtimeMs > best.mtimeMs) {
                    best = { source: candidate, mtimeMs };
                }
            } catch {}
        }
    } catch {}
    return best ? best.source : null;
}

function detectWxLocalSource(appDataDir: string): InternalDetectedSource | null {
    const usersRoot = path.join(appDataDir, 'Tencent', 'xwechat', 'radium', 'users');
    if (!fs.existsSync(usersRoot)) return null;
    let best: { source: InternalDetectedSource; verNum: number; mtimeMs: number } | null = null;
    try {
        for (const userEntry of fs.readdirSync(usersRoot, { withFileTypes: true })) {
            if (!userEntry.isDirectory()) continue;
            const pkgRoot = path.join(usersRoot, userEntry.name, 'applet', 'packages', WX_APP_ID);
            if (!fs.existsSync(pkgRoot)) continue;
            for (const verEntry of fs.readdirSync(pkgRoot, { withFileTypes: true })) {
                if (!verEntry.isDirectory()) continue;
                const pkgPath = path.join(pkgRoot, verEntry.name, '__APP__.wxapkg');
                if (!fs.existsSync(pkgPath)) continue;
                try {
                    const mtimeMs = Math.round(fs.statSync(pkgPath).mtimeMs);
                    const verNum = /^\d+$/.test(verEntry.name) ? Number(verEntry.name) : 0;
                    const extracted = decryptWxapkgSettings(pkgPath);
                    if (!extracted) continue;
                    const parsedSettings = parseSettingsPayload(extracted.settingsRaw);
                    const clientVersion = normalizeClientVersionLabel(extracted.projectName);
                    const verTag = verNum > 0 ? `v${verNum}` : extracted.settingsFile;
                    const candidate: InternalDetectedSource = {
                        id: 'wx',
                        platform: 'wx',
                        label: clientVersion ? `微信官方缓存 (${clientVersion} · ${verTag})` : `微信官方缓存 (${verTag})`,
                        clientVersion: clientVersion || verTag,
                        packageVersion: verNum > 0 ? String(verNum) : undefined,
                        settingsFile: extracted.settingsFile,
                        detectedAtMs: mtimeMs,
                        cdnServer: parsedSettings.server,
                        bundleVers: parsedSettings.bundleVers,
                        parsedSettings,
                    };
                    if (!best || verNum > best.verNum || (verNum === best.verNum && mtimeMs > best.mtimeMs)) {
                        best = { source: candidate, verNum, mtimeMs };
                    }
                } catch {}
            }
        }
    } catch {}
    return best ? best.source : null;
}

function toPublicSource(source: InternalDetectedSource): PublicDetectedSource {
    const { parsedSettings: _ignored, ...rest } = source;
    return rest;
}

function detectLocalOfficialSources(forceRefresh = false): {
    localScanSupported: boolean;
    sources: InternalDetectedSource[];
} {
    const localScanSupported = process.platform === 'win32';
    if (!localScanSupported) {
        cachedSources = [];
        return { localScanSupported: false, sources: [] };
    }
    if (cachedSources && !forceRefresh) {
        return { localScanSupported: true, sources: cachedSources };
    }
    const appDataDir = String(process.env.APPDATA || '').trim();
    const found: InternalDetectedSource[] = [];
    if (appDataDir) {
        const qq = detectQqLocalSource(appDataDir);
        if (qq) found.push(qq);
        const wx = detectWxLocalSource(appDataDir);
        if (wx) found.push(wx);
    }
    found.sort((a, b) => b.detectedAtMs - a.detectedAtMs);
    cachedSources = found;
    return { localScanSupported: true, sources: found };
}

function requestBuffer(
    url: string,
    maxBytes: number,
    redirectCount = 0,
    expectedOrigin: string | null = null,
): Promise<{ buffer: Buffer; contentType: string; url: string }> {
    assertAllowedCdnUrl(url);
    // assertAllowedCdnUrl appends '/' for bare root; keep exact path for asset requests
    const reqUrl = new URL(url);
    const origin = expectedOrigin || reqUrl.origin;
    const client = reqUrl.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
        const request = client.get(reqUrl, {
            headers: {
                Accept: '*/*',
                'User-Agent': 'qq-farm-bot-resource-sync/1.0',
            },
        }, (response: IncomingMessage) => {
            const status = response.statusCode || 0;
            if ([301, 302, 303, 307, 308].includes(status)) {
                response.resume();
                if (redirectCount >= MAX_REDIRECTS) {
                    reject(Object.assign(new Error(`重定向次数过多: ${reqUrl.href}`), { retryable: false }));
                    return;
                }
                const loc = response.headers.location;
                if (!loc) {
                    reject(Object.assign(new Error(`重定向缺少 Location: ${reqUrl.href}`), { retryable: false }));
                    return;
                }
                const next = new URL(loc, reqUrl);
                if (next.protocol !== 'https:' || next.origin !== origin) {
                    reject(Object.assign(new Error(`拒绝跨源或非 HTTPS 重定向: ${next.href}`), { retryable: false }));
                    return;
                }
                requestBuffer(next.href, maxBytes, redirectCount + 1, origin).then(resolve, reject);
                return;
            }
            if (status !== 200) {
                response.resume();
                const retryable = [408, 429, 500, 502, 503, 504].includes(status);
                reject(Object.assign(new Error(`HTTP ${status}: ${reqUrl.href}`), {
                    retryable,
                    status,
                    retryAfter: response.headers['retry-after'],
                }));
                return;
            }
            const chunks: Buffer[] = [];
            let total = 0;
            response.on('data', (chunk: Buffer) => {
                total += chunk.length;
                if (total > maxBytes) {
                    response.destroy(Object.assign(new Error(`响应大小超出 ${maxBytes} 字节限制: ${reqUrl.href}`), { retryable: false }));
                    return;
                }
                chunks.push(chunk);
            });
            response.on('end', () => resolve({
                buffer: Buffer.concat(chunks),
                contentType: String(response.headers['content-type'] || ''),
                url: reqUrl.href,
            }));
            response.on('error', (err: any) => reject(Object.assign(err, { retryable: true })));
        });
        request.setTimeout(REQUEST_TIMEOUT_MS, () => {
            request.destroy(Object.assign(new Error(`请求超时 (${REQUEST_TIMEOUT_MS}ms): ${reqUrl.href}`), { retryable: true }));
        });
        request.on('error', (err: any) => {
            if (typeof err.retryable !== 'boolean') err.retryable = true;
            reject(err);
        });
    });
}

async function downloadWithRetry(url: string, maxBytes: number, retries = DOWNLOAD_RETRIES) {
    let lastError: any;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
            return await requestBuffer(url, maxBytes);
        } catch (err: any) {
            lastError = err;
            if (!err?.retryable || attempt >= retries) throw err;
            const retrySec = Number(err.retryAfter);
            const delay = Number.isFinite(retrySec)
                ? Math.min(8000, Math.max(0, retrySec * 1000))
                : Math.min(4000, 400 * (2 ** attempt));
            await new Promise(r => setTimeout(r, delay));
        }
    }
    throw lastError;
}

async function downloadJson(url: string, maxBytes = MAX_MANIFEST_BYTES): Promise<any> {
    const res = await downloadWithRetry(url, maxBytes);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(res.buffer);
    return JSON.parse(text);
}

function decodeCocosUuid(value: unknown): string {
    const input = String(value || '');
    const at = input.indexOf('@');
    const base = at >= 0 ? input.slice(0, at) : input;
    const suffix = at >= 0 ? input.slice(at) : '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(base)) {
        return base.toLowerCase() + suffix;
    }
    if (!/^[a-z0-9+/]{22}$/i.test(base)) throw new Error(`不支持的 Cocos UUID: ${input}`);
    let hex = base.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const left = BASE64_ALPHABET.indexOf(base[i]);
        const right = BASE64_ALPHABET.indexOf(base[i + 1]);
        if (left < 0 || right < 0) throw new Error(`Cocos UUID 含无效字符: ${input}`);
        hex += (left >> 2).toString(16);
        hex += (((left & 3) << 2) | (right >> 4)).toString(16);
        hex += (right & 15).toString(16);
    }
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') + suffix;
}

function normalizeCocosUuid(value: unknown): string {
    const input = String(value || '');
    const at = input.indexOf('@');
    const base = at >= 0 ? input.slice(0, at) : input;
    const suffix = at >= 0 ? input.slice(at) : '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(base)
        || /^[a-z0-9+/]{22}$/i.test(base)) {
        return decodeCocosUuid(base).split('@')[0] + suffix;
    }
    return input;
}

function normalizeBaseUuid(value: unknown): string {
    return normalizeCocosUuid(value).split('@')[0];
}

function pairsToMap(values: unknown, label: string, maxIndex: number): Map<number, any> {
    if (!Array.isArray(values) || values.length % 2 !== 0) throw new Error(`${label} 结构无效`);
    const out = new Map<number, any>();
    for (let i = 0; i < values.length; i += 2) {
        const idx = Number(values[i]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= maxIndex) throw new Error(`${label} 索引越界: ${values[i]}`);
        out.set(idx, values[i + 1]);
    }
    return out;
}

interface PreparedManifest {
    name: string;
    version: string;
    raw: any;
    uuidLookup: Map<string, number[]>;
    redirects: Map<number, number>;
    importVersions: Map<number, string>;
    nativeVersions: Map<number, string>;
    extensionByIndex: Map<number, string>;
}

function prepareManifest(name: string, version: string, raw: any): PreparedManifest {
    if (!raw || typeof raw !== 'object' || raw.name !== name || !Array.isArray(raw.uuids)
        || !raw.paths || typeof raw.paths !== 'object' || !Array.isArray(raw.types)
        || !Array.isArray(raw.deps) || typeof raw.nativeBase !== 'string') {
        throw new Error(`bundle ${name} manifest 结构无效`);
    }
    const uuidLookup = new Map<string, number[]>();
    raw.uuids.forEach((uuid: unknown, index: number) => {
        const normalized = normalizeCocosUuid(uuid);
        const list = uuidLookup.get(normalized) || [];
        list.push(index);
        uuidLookup.set(normalized, list);
    });
    const redirects = pairsToMap(raw.redirect || [], `${name}.redirect`, raw.uuids.length);
    const importVersions = pairsToMap(raw.versions?.import || [], `${name}.versions.import`, raw.uuids.length);
    const nativeVersions = pairsToMap(raw.versions?.native || [], `${name}.versions.native`, raw.uuids.length);
    const extensionByIndex = new Map<number, string>();
    for (const [ext, indices] of Object.entries(raw.extensionMap || {})) {
        if (!Array.isArray(indices)) continue;
        for (const v of indices) {
            const idx = Number(v);
            if (Number.isInteger(idx) && idx >= 0 && idx < raw.uuids.length) {
                extensionByIndex.set(idx, ext.toLowerCase());
            }
        }
    }
    return {
        name,
        version,
        raw,
        uuidLookup,
        redirects,
        importVersions,
        nativeVersions,
        extensionByIndex,
    };
}

interface PathCandidate {
    bundle: string;
    bundleVersion: string;
    index: number;
    path: string;
    type: string;
}

function buildPathIndex(manifests: Map<string, PreparedManifest>) {
    const global = new Map<string, PathCandidate[]>();
    const byBundle = new Map<string, Map<string, PathCandidate[]>>();
    for (const manifest of manifests.values()) {
        const one = new Map<string, PathCandidate[]>();
        for (const [idxText, entry] of Object.entries(manifest.raw.paths)) {
            const index = Number(idxText);
            if (!Number.isInteger(index) || index < 0 || index >= manifest.raw.uuids.length
                || !Array.isArray(entry) || typeof entry[0] !== 'string') continue;
            const type = manifest.raw.types[Number(entry[1])];
            if (typeof type !== 'string') continue;
            const candidate: PathCandidate = {
                bundle: manifest.name,
                bundleVersion: manifest.version,
                index,
                path: entry[0],
                type,
            };
            const local = one.get(entry[0]) || [];
            local.push(candidate);
            one.set(entry[0], local);
            const all = global.get(entry[0]) || [];
            all.push(candidate);
            global.set(entry[0], all);
        }
        byBundle.set(manifest.name, one);
    }
    return { global, byBundle };
}

function decryptConfigAssetPayload(raw: any): any[] {
    if (Array.isArray(raw?.[5]?.[0]?.[2])) {
        return raw[5][0][2];
    }
    let encryptedText = '';
    const walk = (v: unknown) => {
        if (typeof v === 'string' && v.length > encryptedText.length && /^[a-z0-9+/=\s]+$/i.test(v.trim())) {
            encryptedText = v.trim();
        } else if (Array.isArray(v)) {
            for (const item of v) walk(item);
        } else if (v && typeof v === 'object') {
            for (const item of Object.values(v)) walk(item);
        }
    };
    walk(raw);
    if (!encryptedText) throw new Error('配置资产缺少可解密载荷');
    const bytes = Buffer.from(encryptedText, 'base64');
    const decoded = Buffer.allocUnsafe(bytes.length);
    for (let i = 0; i < bytes.length; i += 1) {
        decoded[i] = bytes[i] ^ XOR_KEY[i % XOR_KEY.length];
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(decoded);
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error('解密后的配置顶层不是数组');
    return parsed;
}

function resolveImportConfigUrl(
    manifest: PreparedManifest,
    assetPath: string,
    server: string,
): string | null {
    for (const [idxStr, entry] of Object.entries(manifest.raw.paths)) {
        if (!Array.isArray(entry) || entry[0] !== assetPath) continue;
        const idx = Number(idxStr);
        const compressedUuid = manifest.raw.uuids[idx];
        const hash = manifest.importVersions.get(idx);
        if (typeof compressedUuid !== 'string' || !hash) continue;
        const uuid = normalizeBaseUuid(compressedUuid);
        const relative = `remote/${manifest.name}/import/${uuid.slice(0, 2)}/${uuid}.${hash}.json`;
        return new URL(relative, server).href;
    }
    return null;
}

function resolveNativePngUrl(
    manifestPath: string,
    mode: 'icon' | 'asset',
    bundleName: string,
    pathIndex: ReturnType<typeof buildPathIndex>,
    manifests: Map<string, PreparedManifest>,
    server: string,
): { url: string; ownerBundle: string; ownerBundleVersion: string } | null {
    const scopeMap = bundleName ? pathIndex.byBundle.get(bundleName) : pathIndex.global;
    if (!scopeMap) return null;

    let targetCandidate: PathCandidate | undefined;
    if (mode === 'icon') {
        const spriteCandidates = scopeMap.get(manifestPath);
        if (!spriteCandidates || spriteCandidates.length !== 1 || spriteCandidates[0].type !== 'cc.SpriteFrame') return null;
        const sprite = spriteCandidates[0];
        const rootPath = manifestPath.slice(0, -'/spriteFrame'.length);
        const rootCandidates = pathIndex.byBundle.get(sprite.bundle)?.get(rootPath);
        if (!rootCandidates || rootCandidates.length !== 1 || rootCandidates[0].type !== 'cc.ImageAsset') return null;
        const m = manifests.get(sprite.bundle);
        if (!m || normalizeBaseUuid(m.raw.uuids[sprite.index]) !== normalizeBaseUuid(m.raw.uuids[rootCandidates[0].index])) {
            return null;
        }
        targetCandidate = rootCandidates[0];
    } else {
        const candidates = scopeMap.get(manifestPath);
        if (!candidates || candidates.length !== 1 || candidates[0].type !== 'cc.ImageAsset') return null;
        targetCandidate = candidates[0];
    }

    let manifest = manifests.get(targetCandidate.bundle);
    let index = targetCandidate.index;
    const visited = new Set<string>();
    for (let depth = 0; depth <= MAX_REDIRECT_HOPS; depth += 1) {
        if (!manifest) return null;
        const key = `${manifest.name}:${index}`;
        if (visited.has(key)) return null;
        visited.add(key);
        const depOrdinal = manifest.redirects.get(index);
        if (depOrdinal === undefined) break;
        const targetBundle = manifest.raw.deps[depOrdinal];
        const nextManifest = manifests.get(targetBundle);
        if (!nextManifest) return null;
        const srcUuid = normalizeCocosUuid(manifest.raw.uuids[index]);
        const matches = nextManifest.uuidLookup.get(srcUuid) || [];
        if (matches.length !== 1) return null;
        manifest = nextManifest;
        index = matches[0];
    }
    if (!manifest) return null;
    const uuid = normalizeBaseUuid(manifest.raw.uuids[index]);
    const hash = manifest.nativeVersions.get(index);
    if (!hash || !BUNDLE_TOKEN_RE.test(hash)) return null;
    const ext = manifest.extensionByIndex.get(index) || '.png';
    if (ext !== '.png') return null;
    const nativeBase = manifest.raw.nativeBase.replace(/^\/+|\/+$/g, '');
    if (!BUNDLE_TOKEN_RE.test(nativeBase)) return null;
    const relative = `remote/${manifest.name}/${nativeBase}/${uuid.slice(0, 2)}/${uuid}.${hash}${ext}`;
    return {
        url: new URL(relative, server).href,
        ownerBundle: manifest.name,
        ownerBundleVersion: manifest.version,
    };
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
    if (items.length === 0) return;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (true) {
            const idx = cursor++;
            if (idx >= items.length) return;
            await worker(items[idx], idx);
        }
    });
    await Promise.all(workers);
}

function getSyncStatePath(): string {
    return path.join(getGameConfigOverlayDir(), '.sync-state.json');
}

function readPersistedSyncState(): PersistedSyncState | null {
    try {
        const filePath = getSyncStatePath();
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function countFilesByPattern(dir: string, pattern: RegExp): number {
    if (!fs.existsSync(dir)) return 0;
    let count = 0;
    for (const name of fs.readdirSync(dir)) {
        // 点开头的内部文件（.sync-state.json）不算配置，否则面板上的份数会多 1。
        if (name.startsWith('.')) continue;
        if (pattern.test(name)) count += 1;
    }
    return count;
}

function getOverlayStats() {
    const overlayDir = getGameConfigOverlayDir();
    if (!fs.existsSync(overlayDir)) {
        return { hasOverlay: false, overlayFiles: { configs: 0, images: 0, mutantImages: 0 } };
    }
    const rootConfigs = countFilesByPattern(overlayDir, /\.json$/i);
    const ranchConfigs = countFilesByPattern(path.join(overlayDir, 'ranch'), /\.json$/i);
    const collectionConfigs = countFilesByPattern(path.join(overlayDir, 'collections'), /\.json$/i);
    const images = countFilesByPattern(path.join(overlayDir, 'seed_images_named', 'seed_images'), /^[1-9]\d*\.png$/i);
    const mutantImages = countFilesByPattern(path.join(overlayDir, 'seed_images_named', 'mutant'), /^[1-9]\d*\.png$/i);
    const configs = rootConfigs + ranchConfigs + collectionConfigs;
    return {
        hasOverlay: configs > 0 || images > 0 || mutantImages > 0,
        overlayFiles: { configs, images, mutantImages },
    };
}

function pushJobLog(job: SyncJobSnapshot, message: string): void {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    job.recentLogs = [...job.recentLogs, `[${stamp}] ${message}`].slice(-MAX_LOG_LINES);
}

function recordRowKey(row: any): string {
    if (row && typeof row === 'object') {
        const id = row.id ?? row.level ?? row.goods_id;
        if (id !== undefined && id !== null) return String(id);
    }
    return JSON.stringify(row);
}

function diffAddedRows(existingRows: any[] | null, nextRows: any[]): any[] {
    if (!Array.isArray(existingRows)) return nextRows;
    const seen = new Set(existingRows.map(recordRowKey));
    return nextRows.filter(row => !seen.has(recordRowKey(row)));
}

function diffChangedIds(existingRows: any[] | null, nextRows: any[]): Set<number> {
    const changed = new Set<number>();
    const prevById = new Map<number, string>();
    if (Array.isArray(existingRows)) {
        for (const r of existingRows) {
            const id = Number(r?.id);
            if (Number.isSafeInteger(id) && id > 0) prevById.set(id, JSON.stringify(r));
        }
    }
    for (const r of nextRows) {
        const id = Number(r?.id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        if (prevById.get(id) !== JSON.stringify(r)) {
            changed.add(id);
        }
    }
    return changed;
}

function readJsonIfExists(filePath: string): any[] | null {
    try {
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

interface ImageTask {
    bucket: 'seed_images' | 'mutant';
    id: number;
    manifestPath: string;
    mode: 'icon' | 'asset';
    bundleName: string;
}

async function executeSyncJob(
    job: SyncJobSnapshot,
    sourceMeta: {
        sourceId: 'qq' | 'wx' | 'settings';
        sourceLabel: string;
        clientVersion: string;
        settings: ParsedGameSettings;
        forceAllImages: boolean;
    },
    hooks: SyncHooks,
): Promise<void> {
    const overlayDir = getGameConfigOverlayDir();
    const prevSync = readPersistedSyncState();
    const prevBundleVers = prevSync?.bundleVers || {};
    const prevAssetUrls = prevSync?.assetUrls || {};
    const nextAssetUrls: Record<string, string> = { ...prevAssetUrls };

    const summary: SyncSummary = {
        configsUpdated: 0,
        updatedConfigFiles: [],
        addedItems: 0,
        addedPlants: 0,
        addedIllustrated: 0,
        addedMutants: 0,
        addedItemNames: [],
        imagesChecked: 0,
        imagesAdded: 0,
        imagesUpdated: 0,
        imagesSkipped: 0,
        imagesFailed: 0,
        mutantImagesAdded: 0,
        mutantImagesUpdated: 0,
        mutantImagesSkipped: 0,
        unmappedCount: 0,
        reloadedWorkers: 0,
        totalWorkers: 0,
    };

    try {
        // 1. 拉取远程资源清单
        job.phase = '拉取远程资源清单';
        const bundles = sourceMeta.settings.remoteBundles;
        job.progress = { current: 0, total: bundles.length };
        pushJobLog(job, `开始同步 · 来源: ${sourceMeta.sourceLabel} · 共 ${bundles.length} 个资源清单`);

        const manifests = new Map<string, PreparedManifest>();
        await runPool(bundles, 4, async (bundle) => {
            const url = new URL(`remote/${bundle.name}/config.${bundle.version}.json`, sourceMeta.settings.server).href;
            const raw = await downloadJson(url, MAX_MANIFEST_BYTES);
            manifests.set(bundle.name, prepareManifest(bundle.name, bundle.version, raw));
            job.progress.current += 1;
        });
        const pathIndex = buildPathIndex(manifests);

        // 2. 同步官方配置表
        job.phase = '同步官方配置表';
        const configTargets: Array<{ bundle: string; assetPath: string; relOutput: string; name: string }> = [
            ...MAINSCENE_CONFIG_SPECS.map(s => ({ bundle: 'mainscene', ...s })),
        ];
        if (manifests.has('mcRes')) {
            configTargets.push(...MCRES_CONFIG_SPECS.map(s => ({ bundle: 'mcRes', ...s })));
        }

        job.progress = { current: 0, total: configTargets.length };
        const changedItemIds = new Set<number>();
        const changedPlantIds = new Set<number>();
        const changedMutantIds = new Set<number>();
        let syncedItems: any[] | null = null;
        let syncedPlants: any[] | null = null;
        let syncedMutants: any[] | null = null;

        for (const target of configTargets) {
            const manifest = manifests.get(target.bundle);
            if (!manifest) {
                job.progress.current += 1;
                continue;
            }
            const url = resolveImportConfigUrl(manifest, target.assetPath, sourceMeta.settings.server);
            if (!url) {
                job.progress.current += 1;
                continue;
            }
            const raw = await downloadJson(url, MAX_CONFIG_BYTES);
            const nextRows = decryptConfigAssetPayload(raw);

            if (target.name === 'ItemInfo') syncedItems = nextRows;
            else if (target.name === 'Plant') syncedPlants = nextRows;
            else if (target.name === 'MutantEffect') syncedMutants = nextRows;

            const activeRows = readJsonIfExists(resolveGameConfigFile(target.relOutput));
            const builtinRows = readJsonIfExists(getResourcePath('gameConfig', target.relOutput));
            const overlayFile = path.join(overlayDir, target.relOutput);

            if (target.name === 'ItemInfo') {
                const added = diffAddedRows(activeRows, nextRows);
                summary.addedItems = added.length;
                for (const row of added) {
                    const name = String(row?.name || '').trim();
                    if (name && summary.addedItemNames.length < 8) summary.addedItemNames.push(name);
                }
                for (const id of diffChangedIds(activeRows, nextRows)) changedItemIds.add(id);
            } else if (target.name === 'Plant') {
                summary.addedPlants = diffAddedRows(activeRows, nextRows).length;
                for (const id of diffChangedIds(activeRows, nextRows)) changedPlantIds.add(id);
            } else if (target.name === 'Illustrated') {
                summary.addedIllustrated = diffAddedRows(activeRows, nextRows).length;
            } else if (target.name === 'MutantEffect') {
                summary.addedMutants = diffAddedRows(activeRows, nextRows).length;
                for (const id of diffChangedIds(activeRows, nextRows)) changedMutantIds.add(id);
            }

            const sameAsBuiltin = builtinRows !== null && JSON.stringify(builtinRows) === JSON.stringify(nextRows);
            const sameAsActive = activeRows !== null && JSON.stringify(activeRows) === JSON.stringify(nextRows);
            if (sameAsBuiltin) {
                if (fs.existsSync(overlayFile)) {
                    try { fs.unlinkSync(overlayFile); } catch {}
                }
            } else if (!sameAsActive) {
                writeFileAtomic(overlayFile, `${JSON.stringify(nextRows, null, 2)}\n`);
                summary.configsUpdated += 1;
                summary.updatedConfigFiles.push(target.relOutput.replace(/\\/g, '/'));
            }
            job.progress.current += 1;
        }
        pushJobLog(job, `配置校验完成：更新 ${summary.configsUpdated} 份，新增物品 ${summary.addedItems} / 作物 ${summary.addedPlants} / 图鉴 ${summary.addedIllustrated}`);

        // 3. 同步图标与变异贴图
        job.phase = '同步图标与变异贴图';
        const itemsList = syncedItems || readJsonIfExists(resolveGameConfigFile('ItemInfo.json')) || [];
        const plantsList = syncedPlants || readJsonIfExists(resolveGameConfigFile('Plant.json')) || [];
        const mutantsList = syncedMutants || readJsonIfExists(resolveGameConfigFile('MutantEffect.json')) || [];

        const itemById = new Map<number, any>();
        const tasks: ImageTask[] = [];

        for (const item of itemsList) {
            const id = Number(item?.id);
            if (!Number.isSafeInteger(id) || id <= 0) continue;
            itemById.set(id, item);
            const iconRes = typeof item.icon_res === 'string' ? item.icon_res.trim() : '';
            const assetName = typeof item.asset_name === 'string' ? item.asset_name.trim() : '';
            const bundleName = typeof item.bundle_name === 'string' ? item.bundle_name.trim() : '';
            if (iconRes) {
                tasks.push({
                    bucket: 'seed_images',
                    id,
                    manifestPath: iconRes.endsWith('/spriteFrame') ? iconRes : `${iconRes}/spriteFrame`,
                    mode: 'icon',
                    bundleName,
                });
            } else if (assetName) {
                tasks.push({
                    bucket: 'seed_images',
                    id,
                    manifestPath: bundleName ? `texture/${assetName}` : `model/v4/${assetName}_Seed`,
                    mode: 'asset',
                    bundleName,
                });
            } else {
                summary.unmappedCount += 1;
            }
        }

        for (const plant of plantsList) {
            const id = Number(plant?.id);
            if (!Number.isSafeInteger(id) || id <= 0) continue;
            const refId = plant.seed_id !== null && plant.seed_id !== undefined
                ? Number(plant.seed_id)
                : Number(plant?.fruit?.id);
            const refItem = Number.isSafeInteger(refId) ? itemById.get(refId) : null;
            const assetName = typeof refItem?.asset_name === 'string' ? refItem.asset_name.trim() : '';
            if (!assetName) {
                summary.unmappedCount += 1;
                continue;
            }
            tasks.push({
                bucket: 'seed_images',
                id,
                manifestPath: `model/v4/${assetName}_Seed`,
                mode: 'asset',
                bundleName: '',
            });
        }

        for (const effect of mutantsList) {
            const id = Number(effect?.id);
            if (!Number.isSafeInteger(id) || id <= 0) continue;
            const icon = typeof effect.icon === 'string' ? effect.icon.trim() : '';
            if (!icon) continue;
            tasks.push({
                bucket: 'mutant',
                id,
                manifestPath: icon.endsWith('/spriteFrame') ? icon : `${icon}/spriteFrame`,
                mode: 'icon',
                bundleName: '',
            });
        }

        const resolvedDownloads: Array<{
            task: ImageTask;
            url: string;
            ownerBundle: string;
            hasExisting: boolean;
            builtinPath: string;
            overlayPath: string;
            assetKey: string;
        }> = [];

        for (const task of tasks) {
            const resolved = resolveNativePngUrl(
                task.manifestPath,
                task.mode,
                task.bundleName,
                pathIndex,
                manifests,
                sourceMeta.settings.server,
            );
            if (!resolved) {
                summary.unmappedCount += 1;
                continue;
            }
            const builtinPath = getResourcePath('gameConfig', 'seed_images_named', task.bucket, `${task.id}.png`);
            const overlayPath = path.join(overlayDir, 'seed_images_named', task.bucket, `${task.id}.png`);
            const hasExisting = fs.existsSync(overlayPath) || fs.existsSync(builtinPath);
            const assetKey = `${task.bucket}:${task.id}`;
            const isConfigChanged = task.bucket === 'mutant'
                ? changedMutantIds.has(task.id)
                : (changedItemIds.has(task.id) || changedPlantIds.has(task.id));
            const bundleChanged = Boolean(
                prevBundleVers[resolved.ownerBundle]
                && prevBundleVers[resolved.ownerBundle] !== resolved.ownerBundleVersion,
            );
            const urlChanged = Boolean(prevAssetUrls[assetKey] && prevAssetUrls[assetKey] !== resolved.url);
            const needSync = sourceMeta.forceAllImages || !hasExisting || isConfigChanged || bundleChanged || urlChanged;
            if (!needSync) {
                nextAssetUrls[assetKey] = resolved.url;
                if (task.bucket === 'mutant') summary.mutantImagesSkipped += 1;
                else summary.imagesSkipped += 1;
                continue;
            }
            resolvedDownloads.push({
                task,
                url: resolved.url,
                ownerBundle: resolved.ownerBundle,
                hasExisting,
                builtinPath,
                overlayPath,
                assetKey,
            });
        }

        const byUrl = new Map<string, typeof resolvedDownloads>();
        for (const item of resolvedDownloads) {
            const list = byUrl.get(item.url) || [];
            list.push(item);
            byUrl.set(item.url, list);
        }
        const groups = [...byUrl.entries()].map(([url, items]) => ({ url, items }));
        summary.imagesChecked = resolvedDownloads.length;
        job.progress = { current: 0, total: groups.length };
        pushJobLog(job, `待拉取或校验图片 URL 共 ${groups.length} 个（覆盖 ${resolvedDownloads.length} 个条目）`);

        await runPool(groups, DOWNLOAD_CONCURRENCY, async (group) => {
            try {
                const res = await downloadWithRetry(group.url, MAX_IMAGE_BYTES);
                validatePng(res.buffer);
                const newHash = sha256Hex(res.buffer);

                for (const entry of group.items) {
                    nextAssetUrls[entry.assetKey] = group.url;
                    const builtinSame = fs.existsSync(entry.builtinPath)
                        && sha256Hex(fs.readFileSync(entry.builtinPath)) === newHash;
                    if (builtinSame) {
                        if (fs.existsSync(entry.overlayPath)) {
                            try { fs.unlinkSync(entry.overlayPath); } catch {}
                        }
                        if (entry.task.bucket === 'mutant') summary.mutantImagesSkipped += 1;
                        else summary.imagesSkipped += 1;
                        continue;
                    }
                    const overlaySame = fs.existsSync(entry.overlayPath)
                        && sha256Hex(fs.readFileSync(entry.overlayPath)) === newHash;
                    if (overlaySame) {
                        if (entry.task.bucket === 'mutant') summary.mutantImagesSkipped += 1;
                        else summary.imagesSkipped += 1;
                        continue;
                    }
                    writeFileAtomic(entry.overlayPath, res.buffer);
                    if (entry.task.bucket === 'mutant') {
                        if (entry.hasExisting) summary.mutantImagesUpdated += 1;
                        else summary.mutantImagesAdded += 1;
                    } else {
                        if (entry.hasExisting) summary.imagesUpdated += 1;
                        else summary.imagesAdded += 1;
                    }
                }
            } catch (err: any) {
                summary.imagesFailed += group.items.length;
                pushJobLog(job, `图片拉取失败 (${group.items.map(i => i.task.id).slice(0, 3).join(',')}): ${err?.message || err}`);
            } finally {
                job.progress.current += 1;
            }
        });

        // 4. 持久化状态并热重载
        job.phase = '热重载运行配置';
        const state: PersistedSyncState = {
            syncedAt: Date.now(),
            sourceId: sourceMeta.sourceId,
            sourceLabel: sourceMeta.sourceLabel,
            clientVersion: sourceMeta.clientVersion,
            cdnServer: sourceMeta.settings.server,
            bundleVers: sourceMeta.settings.bundleVers,
            assetUrls: nextAssetUrls,
            summary,
        };
        writeFileAtomic(getSyncStatePath(), `${JSON.stringify(state, null, 2)}\n`);

        if (typeof hooks.reloadAllGameConfigs === 'function') {
            const reloadRes = await hooks.reloadAllGameConfigs();
            summary.reloadedWorkers = Number(reloadRes?.reloadedWorkers) || 0;
            summary.totalWorkers = Number(reloadRes?.totalWorkers) || 0;
        } else {
            loadConfigs();
        }

        job.status = 'succeeded';
        job.phase = '同步完成';
        job.finishedAt = Date.now();
        job.summary = summary;
        pushJobLog(
            job,
            `同步完成：图标 +${summary.imagesAdded}/~${summary.imagesUpdated}，变异贴图 +${summary.mutantImagesAdded}/~${summary.mutantImagesUpdated}，失败 ${summary.imagesFailed}，热重载 ${summary.reloadedWorkers} 个账号`,
        );
    } catch (err: any) {
        job.status = 'failed';
        job.phase = '同步失败';
        job.finishedAt = Date.now();
        job.error = String(err?.message || err || '未知同步错误');
        job.summary = summary;
        pushJobLog(job, `同步中止: ${job.error}`);
    }
}

function getGameResourceSyncStatus() {
    const { localScanSupported, sources } = detectLocalOfficialSources(false);
    const { hasOverlay, overlayFiles } = getOverlayStats();
    const persisted = readPersistedSyncState();
    const lastSync = persisted
        ? {
            syncedAt: persisted.syncedAt,
            sourceId: persisted.sourceId,
            sourceLabel: persisted.sourceLabel,
            clientVersion: persisted.clientVersion,
            cdnServer: persisted.cdnServer,
            bundleVers: persisted.bundleVers,
            summary: persisted.summary,
        }
        : null;

    return {
        activeCounts: getGameConfigStats(),
        hasOverlay,
        overlayFiles,
        lastSync,
        localScanSupported,
        detectedSources: sources.map(toPublicSource),
        job: currentJob ? {
            ...currentJob,
            progress: { ...currentJob.progress },
            recentLogs: [...currentJob.recentLogs],
        } : null,
    };
}

function scanLocalGameResourceSources() {
    detectLocalOfficialSources(true);
    return getGameResourceSyncStatus();
}

function startGameResourceSync(
    options: {
        sourceMode?: unknown;
        settingsJson?: unknown;
        forceAllImages?: unknown;
    } = {},
    hooks: SyncHooks = {},
) {
    if (currentJob && currentJob.status === 'running') {
        throw createSyncError('SYNC_BUSY', '已有资源同步任务正在进行中，请稍候', 409);
    }

    const mode = String(options.sourceMode || 'auto').trim().toLowerCase();
    if (!['auto', 'qq', 'wx', 'settings'].includes(mode)) {
        throw createSyncError('INVALID_SOURCE_MODE', `不支持的同步来源模式: ${mode}`);
    }

    const { sources } = detectLocalOfficialSources(mode === 'qq' || mode === 'wx' || mode === 'auto');
    let sourceId: 'qq' | 'wx' | 'settings';
    let sourceLabel = '';
    let clientVersion = '';
    let settings: ParsedGameSettings;

    if (mode === 'settings') {
        settings = parseSettingsPayload(options.settingsJson);
        sourceId = 'settings';
        sourceLabel = `手动导入清单 (mainscene@${settings.bundleVers.mainscene})`;
        clientVersion = settings.bundleVers.mainscene;
    } else if (mode === 'qq' || mode === 'wx') {
        const matched = sources.find(s => s.id === mode);
        if (!matched) {
            throw createSyncError(
                'LOCAL_SOURCE_NOT_FOUND',
                `未检测到本机${mode === 'qq' ? ' QQ ' : '微信'}官方小游戏缓存，请先在客户端登录游戏或改用导入 settings.json`,
            );
        }
        sourceId = matched.id;
        sourceLabel = matched.label;
        clientVersion = matched.clientVersion || matched.bundleVers.mainscene;
        settings = matched.parsedSettings;
    } else {
        const best = sources[0];
        if (best) {
            sourceId = best.id;
            sourceLabel = best.label;
            clientVersion = best.clientVersion || best.bundleVers.mainscene;
            settings = best.parsedSettings;
        } else if (options.settingsJson && String(options.settingsJson).trim()) {
            settings = parseSettingsPayload(options.settingsJson);
            sourceId = 'settings';
            sourceLabel = `手动导入清单 (mainscene@${settings.bundleVers.mainscene})`;
            clientVersion = settings.bundleVers.mainscene;
        } else {
            throw createSyncError(
                'NO_SYNC_SOURCE',
                '未检测到本机 QQ/微信小游戏缓存，请先登录官方客户端或在下方导入 settings.json',
            );
        }
    }

    const job: SyncJobSnapshot = {
        id: `sync-${Date.now()}`,
        status: 'running',
        phase: '准备同步',
        progress: { current: 0, total: 0 },
        startedAt: Date.now(),
        finishedAt: null,
        error: '',
        summary: null,
        recentLogs: [],
    };
    currentJob = job;

    const donePromise = executeSyncJob(job, {
        sourceId,
        sourceLabel,
        clientVersion,
        settings,
        forceAllImages: options.forceAllImages === true,
    }, hooks);

    return {
        status: getGameResourceSyncStatus(),
        done: donePromise,
    };
}

async function resetGameResourceOverlay(hooks: SyncHooks = {}) {
    if (currentJob && currentJob.status === 'running') {
        throw createSyncError('SYNC_BUSY', '资源同步正在进行中，无法此时恢复内置配置', 409);
    }
    const overlayDir = getGameConfigOverlayDir();
    if (fs.existsSync(overlayDir)) {
        fs.rmSync(overlayDir, { recursive: true, force: true });
    }
    let reload = { reloadedWorkers: 0, totalWorkers: 0 };
    if (typeof hooks.reloadAllGameConfigs === 'function') {
        reload = await hooks.reloadAllGameConfigs();
    } else {
        loadConfigs();
    }
    currentJob = null;
    return {
        status: getGameResourceSyncStatus(),
        reload,
    };
}

module.exports = {
    ALLOWED_CDN_HOSTS,
    DEFAULT_CDN_SERVER,
    assertAllowedCdnUrl,
    parseSettingsPayload,
    validatePng,
    detectLocalOfficialSources,
    getGameResourceSyncStatus,
    scanLocalGameResourceSources,
    startGameResourceSync,
    resetGameResourceOverlay,
};
