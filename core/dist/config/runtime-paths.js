"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const fs = require('node:fs');
const path = require('node:path');
const { resolveRuntimePaths, resolveWebRootInfo } = require('@qq-farm-bot/session-contract');
const isPackaged = !!process.pkg;
function getResourceRoot() {
    const parent = path.join(__dirname, '..');
    // 编译和打包后默认从 src 读取协议、配置和 WASM 等静态资源；
    // dist 分支的预构建产物会在 core/dist/resources 里带一份同步好的运行时资源，
    // 部署机只更新 dist 产物、源码目录较旧时优先用这份，避免新版本配置/seeds 缺失。
    if (path.basename(parent) === 'dist') {
        const srcRoot = path.join(parent, '..', 'src');
        const bundledRoot = path.join(parent, 'resources');
        const bundledConfig = path.join(bundledRoot, 'gameConfig', 'ItemInfo.json');
        if (fs.existsSync(bundledConfig)) {
            if (process.env.QQ_FARM_PREBUILT === '1')
                return bundledRoot;
            const srcConfig = path.join(srcRoot, 'gameConfig', 'ItemInfo.json');
            if (!fs.existsSync(srcConfig))
                return bundledRoot;
            const markers = [
                'gameConfig/ItemInfo.json',
                'gameConfig/Plant.json',
                'proto/activitypb.proto',
                'proto/ranchlabpb.proto',
                'proto/ranchdecorpb.proto',
                'proto/restaurantpb.proto',
                'proto/sharepb.proto',
                'utils/tsdk.wasm',
                'utils/tsdk-wx.wasm',
            ];
            let bundledUsable = true;
            let sawMarker = false;
            for (const marker of markers) {
                const bundledFile = path.join(bundledRoot, marker);
                const srcFile = path.join(srcRoot, marker);
                if (!fs.existsSync(bundledFile)) {
                    bundledUsable = false;
                    break;
                }
                if (fs.existsSync(srcFile)) {
                    sawMarker = true;
                    const bundledMtime = fs.statSync(bundledFile).mtimeMs;
                    const srcMtime = fs.statSync(srcFile).mtimeMs;
                    if (srcMtime > bundledMtime + 1000) {
                        bundledUsable = false;
                        break;
                    }
                }
            }
            if (bundledUsable && sawMarker)
                return bundledRoot;
        }
        return srcRoot;
    }
    return parent;
}
function getResourcePath(...segments) {
    return path.join(getResourceRoot(), ...segments);
}
function getAppRootForWritable() {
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
function getDataDir() {
    return process.env.FARM_DATA_DIR ? path.resolve(process.env.FARM_DATA_DIR) : path.join(getAppRootForWritable(), 'data');
}
function ensureDataDir() {
    const dir = getDataDir();
    if (!fs.existsSync(dir))
        fs.mkdirSync(dir, { recursive: true });
    return dir;
}
function getDataFile(...segments) {
    return path.join((module.exports.getDataDir || getDataDir)(), ...segments);
}
/**
 * 官方资源热同步的覆盖层目录（data/game-config-sync）。
 * 同步器把 CDN 上新版本的配置表与图标写到这里，读取时优先命中，
 * 这样既不动源码目录（Git 保持干净），又能在不重启的情况下生效。
 */
function getGameConfigOverlayDir() {
    return path.join((module.exports.getDataDir || getDataDir)(), 'game-config-sync');
}
/**
 * 解析某个游戏配置/资源文件的最终路径：覆盖层有就用覆盖层，否则回落内置目录。
 * 注意只做「整份文件」级别的覆盖，不合并行——同步器写盘前会和内置表比对，
 * 内容一致时直接删掉覆盖文件，避免长期留下与内置表同名的冗余副本。
 */
function resolveGameConfigFile(...segments) {
    const overlayPath = path.join(getGameConfigOverlayDir(), ...segments);
    if (fs.existsSync(overlayPath)) {
        return overlayPath;
    }
    return getResourcePath('gameConfig', ...segments);
}
function getShareFilePath() {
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
//# sourceMappingURL=runtime-paths.js.map