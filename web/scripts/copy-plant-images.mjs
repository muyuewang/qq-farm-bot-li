#!/usr/bin/env node
/**
 * 把作物阶段贴图同步到网页端构建产物。
 *
 * 部署侧有两种取图方式：
 *  1. 服务端跑起来：/game-config 静态目录优先命中 core/src/gameConfig（发布包里已带图）
 *  2. 只部署网页产物（web/dist 静态托管/整目录拷贝）：走 web/dist/game-config
 * 两条路径的 URL 完全相同（/game-config/plant_images/Crop_<编号>/<阶段>.png），
 * 所以这里只需要把源目录原样镜像到 dist 下，前端不用改任何引用。
 *
 * 源目录不存在时（例如 Docker 的 web 构建阶段只 COPY 了 web/）直接跳过，
 * 服务端发布包仍自带图片，不影响出图。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(webRoot, '..');
const source = path.join(repoRoot, 'core', 'src', 'gameConfig', 'plant_images');
const distRoot = path.join(webRoot, 'dist');
const target = path.join(distRoot, 'game-config', 'plant_images');

function countPng(dir) {
    let total = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) total += countPng(full);
        else if (entry.name.toLowerCase().endsWith('.png')) total += 1;
    }
    return total;
}

if (!fs.existsSync(source)) {
    console.log('[plant-images] 跳过：未找到源目录（本次构建不含 core 源码）');
    process.exit(0);
}
if (!fs.existsSync(path.join(distRoot, 'index.html'))) {
    console.log('[plant-images] 跳过：web/dist 还未生成');
    process.exit(0);
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.cpSync(source, target, { recursive: true, dereference: true });

const total = countPng(target);
console.log(`[plant-images] 已同步 ${total} 张阶段贴图 → ${path.relative(repoRoot, target)}`);
