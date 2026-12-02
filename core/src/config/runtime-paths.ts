export {};
const fs = require('node:fs');
const path = require('node:path');
const { resolveRuntimePaths, resolveWebRootInfo } = require('@qq-farm-bot/session-contract');
const isPackaged: boolean = !!(process as any).pkg;

function getResourceRoot(): string {
    const parent = path.join(__dirname, '..');
    // 编译和打包后仍从 src 读取协议、配置和 WASM 等静态资源。
    if (path.basename(parent) === 'dist') return path.join(parent, '..', 'src');
    return parent;
}

function getResourcePath(...segments: string[]): string {
    return path.join(getResourceRoot(), ...segments);
}

function getAppRootForWritable(): string {
    return isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '../..');
}

function getRuntimePaths() {
    const appRoot = getAppRootForWritable();
    return resolveRuntimePaths({
        appRoot,
        isPackaged,
        defaultRuntimeDir: isPackaged ? path.join(appRoot, 'runtime') : path.resolve(appRoot, '../runtime'),
        defaultResourceRoot: getResourceRoot(),
        defaultWebRoot: path.resolve(__dirname, '../../../web/dist'),
    });
}

function getWebRootInfo() {
    return resolveWebRootInfo(getRuntimePaths().runtimeDir, path.resolve(__dirname, '../../../web/dist'));
}

function getDataDir(): string {
    return process.env.FARM_DATA_DIR ? path.resolve(process.env.FARM_DATA_DIR) : path.join(getAppRootForWritable(), 'data');
}

function ensureDataDir(): string {
    const dir = getDataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function getDataFile(...segments: string[]): string {
    return path.join((module.exports.getDataDir || getDataDir)(), ...segments);
}

/**
 * 官方资源热同步的覆盖层目录（data/game-config-sync）。
 * 同步器把 CDN 上新版本的配置表与图标写到这里，读取时优先命中，
 * 这样既不动源码目录（Git 保持干净），又能在不重启的情况下生效。
 */
function getGameConfigOverlayDir(): string {
    return path.join((module.exports.getDataDir || getDataDir)(), 'game-config-sync');
}

/**
 * 解析某个游戏配置/资源文件的最终路径：覆盖层有就用覆盖层，否则回落内置目录。
 * 注意只做「整份文件」级别的覆盖，不合并行——同步器写盘前会和内置表比对，
 * 内容一致时直接删掉覆盖文件，避免长期留下与内置表同名的冗余副本。
 */
function resolveGameConfigFile(...segments: string[]): string {
    const overlayPath = path.join(getGameConfigOverlayDir(), ...segments);
    if (fs.existsSync(overlayPath)) {
        return overlayPath;
    }
    return getResourcePath('gameConfig', ...segments);
}

function getShareFilePath(): string {
    return getRuntimePaths().shareFilePath;
}

module.exports = {
    isPackaged,
    getResourcePath,
    getRuntimePaths,
    getWebRootInfo,
    getDataDir,
    getDataFile,
    ensureDataDir,
    getGameConfigOverlayDir,
    resolveGameConfigFile,
    getShareFilePath,
};
