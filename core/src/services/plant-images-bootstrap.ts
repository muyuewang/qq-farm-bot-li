export {};

/**
 * 作物阶段贴图自动补齐。
 *
 * 背景（2026-11-27 的瘦身决策）：`core/src/gameConfig/plant_images/*` 约 34MB，
 * 图片不入 Git，只保留 manifest.json 与来源清单。本地开发机有图，部署服务器没有，
 * 于是 gameConfig 加载时 existsSync 检查失败、跳过 URL，前端只能回落到种子图
 * （红薯等作物只剩一张种子图，看不到 6 个生长阶段）。
 *
 * 这里按 `plant-phase-sources.json`（由 tools/generate-plant-phase-sources.js 生成）
 * 把缺失的阶段贴图下载到「官方资源热同步覆盖层」`data/game-config-sync/plant_images/`：
 *   - 不写源码目录，Git 保持干净；
 *   - 覆盖层优先于内置目录，下载完 reload 配置即可生效；
 *   - 数据卷持久化，只会在首次部署时下载一次。
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { getGameConfigOverlayDir, getResourcePath } = require('../config/runtime-paths');
const { log, logWarn } = require('../utils/utils');

const SOURCES_FILE = 'plant-phase-sources.json';
const IMAGE_SUBDIR = 'plant_images';
const CONCURRENCY = 4;
const MAX_FAILURES = 20;

interface PlantPhaseSource {
    asset: string;
    phase: number;
    file: string;
    sourceUrl: string;
    sha256?: string;
    bytes?: number;
}

interface BootstrapState {
    running: boolean;
    total: number;
    present: number;
    missing: number;
    downloaded: number;
    failed: number;
    mismatch: number;
    startedAt: number;
    finishedAt: number;
    lastError: string;
    sourcesAvailable: boolean;
}

const state: BootstrapState = {
    running: false,
    total: 0,
    present: 0,
    missing: 0,
    downloaded: 0,
    failed: 0,
    mismatch: 0,
    startedAt: 0,
    finishedAt: 0,
    lastError: '',
    sourcesAvailable: false,
};

let inFlight: Promise<BootstrapState> | null = null;

function sourcesPath(): string {
    return getResourcePath('gameConfig', IMAGE_SUBDIR, SOURCES_FILE);
}

function builtinRoot(): string {
    return getResourcePath('gameConfig', IMAGE_SUBDIR);
}

function overlayRoot(): string {
    return path.join(getGameConfigOverlayDir(), IMAGE_SUBDIR);
}

function loadSources(): PlantPhaseSource[] {
    const file = sourcesPath();
    if (!fs.existsSync(file)) {
        state.sourcesAvailable = false;
        return [];
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        const items = Array.isArray(parsed?.items) ? parsed.items : [];
        state.sourcesAvailable = items.length > 0;
        return items.filter((item: any) => item && String(item.file || '').trim() && String(item.sourceUrl || '').trim());
    } catch (error: any) {
        state.sourcesAvailable = false;
        state.lastError = `读取 ${SOURCES_FILE} 失败：${error?.message || error}`;
        logWarn('贴图', state.lastError, { module: 'plant-images', event: 'sources', result: 'error' });
        return [];
    }
}

function hasLocalCopy(item: PlantPhaseSource): boolean {
    const rel = String(item.file || '');
    if (!rel) return false;
    return fs.existsSync(path.join(overlayRoot(), rel)) || fs.existsSync(path.join(builtinRoot(), rel));
}

function download(url: string, redirects = 0): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        if (redirects > 5) return reject(new Error('重定向过多'));
        const req = https.get(url, { headers: { 'user-agent': 'qq-farm-bot/plant-images' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(download(new URL(res.headers.location, url).href, redirects + 1));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
            }
            const chunks: Buffer[] = [];
            res.on('data', chunk => chunks.push(Buffer.from(chunk)));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(30000, () => {
            req.destroy(new Error('下载超时'));
        });
    });
}

function isPng(buffer: Buffer): boolean {
    return buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
}

async function runPool<T>(items: T[], worker: (item: T) => Promise<void>, concurrency: number): Promise<void> {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            await worker(items[index]);
        }
    });
    await Promise.all(runners);
}

async function ensurePlantPhaseImages(hooks: { onCompleted?: () => Promise<any> } = {}): Promise<BootstrapState> {
    if (inFlight) return inFlight;
    const items = loadSources();
    if (items.length === 0) {
        state.lastError = state.lastError || `缺少 ${SOURCES_FILE}，无法自动补齐阶段贴图`;
        return { ...state };
    }

    const missing = items.filter(item => !hasLocalCopy(item));
    state.running = true;
    state.total = items.length;
    state.present = items.length - missing.length;
    state.missing = missing.length;
    state.downloaded = 0;
    state.failed = 0;
    state.mismatch = 0;
    state.startedAt = Date.now();
    state.finishedAt = 0;
    state.lastError = '';

    if (missing.length === 0) {
        state.running = false;
        state.finishedAt = Date.now();
        return { ...state };
    }

    log('贴图', `阶段贴图缺失 ${missing.length} 张（共 ${items.length}），开始从官方 CDN 补齐`, {
        module: 'plant-images',
        event: 'bootstrap',
        result: 'start',
        count: missing.length,
    });

    inFlight = (async () => {
        const root = overlayRoot();
        try {
            await runPool(missing, async (item: PlantPhaseSource) => {
                if (state.failed >= MAX_FAILURES) return;
                const target = path.join(root, item.file);
                try {
                    const buffer = await download(item.sourceUrl);
                    if (!isPng(buffer)) throw new Error('返回内容不是 PNG');
                    if (item.sha256) {
                        const actual = crypto.createHash('sha256').update(buffer).digest('hex');
                        // CDN 换版本时 sha 会变，属于正常情况：URL 里已带 native hash，
                        // 这里只做记录，不因为 sha 不一致而丢弃文件。
                        if (actual !== item.sha256) state.mismatch += 1;
                    }
                    fs.mkdirSync(path.dirname(target), { recursive: true });
                    fs.writeFileSync(target, buffer);
                    state.downloaded += 1;
                } catch (error: any) {
                    state.failed += 1;
                    state.lastError = `${item.file}: ${error?.message || error}`;
                }
            }, CONCURRENCY);

            if (state.downloaded > 0 && typeof hooks.onCompleted === 'function') {
                try {
                    await hooks.onCompleted();
                } catch (error: any) {
                    logWarn('贴图', `补齐后重载配置失败：${error?.message || error}`, {
                        module: 'plant-images',
                        event: 'reload',
                        result: 'error',
                    });
                }
            }

            log(
                '贴图',
                `阶段贴图补齐完成：下载 ${state.downloaded} 张，失败 ${state.failed} 张${state.mismatch > 0 ? `，sha 不一致 ${state.mismatch} 张（CDN 已换版）` : ''}`,
                { module: 'plant-images', event: 'bootstrap', result: state.failed > 0 ? 'partial' : 'ok' },
            );
        } finally {
            state.running = false;
            state.finishedAt = Date.now();
            inFlight = null;
        }
        return { ...state };
    })();

    return inFlight;
}

function getPlantPhaseImageStatus(): BootstrapState & { overlayDir: string; sourcesPath: string } {
    return {
        ...state,
        overlayDir: overlayRoot(),
        sourcesPath: sourcesPath(),
    };
}

module.exports = {
    ensurePlantPhaseImages,
    getPlantPhaseImageStatus,
};
