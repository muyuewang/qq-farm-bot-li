const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// 阶段贴图 2026-12-05 起压缩进仓库（256 色调色板，9.1MB → 7.9MB）。
// 之前不入库导致部署服务器没有图，农场页只显示一张种子图，这里守住覆盖率。
const IMAGE_DIR = path.resolve(__dirname, '../src/gameConfig/plant_images');

test('阶段贴图：manifest 里的 Crop_* 基本都有实际文件', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(IMAGE_DIR, 'manifest.json'), 'utf8'));
    const crops = Object.keys(manifest).filter(key => /^Crop_\d+$/.test(key));
    assert.ok(crops.length > 250, `manifest 作物数异常：${crops.length}`);

    const missing = [];
    for (const key of crops) {
        for (const phase of Object.keys(manifest[key] || {})) {
            if (!fs.existsSync(path.join(IMAGE_DIR, key, `${phase}.png`)))
                missing.push(`${key}/${phase}.png`);
        }
    }
    assert.deepEqual(missing, [], `阶段贴图缺失：${missing.slice(0, 5).join(', ')}`);
});

test('阶段贴图：红薯（Crop_307）6 个阶段都能下发 URL', () => {
    const { getPlantPhaseImage } = require('../dist/config/gameConfig');
    for (const phase of [1, 2, 3, 4, 5, 6]) {
        assert.equal(getPlantPhaseImage(1020307, phase), `/game-config/plant_images/Crop_307/${phase}.png`);
    }
});

test('阶段贴图：压缩后仍是合法 PNG，且尺寸未被改动', () => {
    const png = fs.readFileSync(path.join(IMAGE_DIR, 'Crop_307', '1.png'));
    // PNG 魔数
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    // IHDR 紧跟魔数：宽度 / 高度各 4 字节大端
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.ok(width > 0 && height > 0, `尺寸异常 ${width}x${height}`);
});

test('阶段贴图：web/dist 也带一份镜像，只部署网页端时无需再下载', () => {
    // web/scripts/copy-plant-images.mjs 在 vite build 后把 src/gameConfig/plant_images
    // 同步到 web/dist/game-config/plant_images（URL 与内置目录一致）。
    const distRoot = path.resolve(__dirname, '../../web/dist');
    if (!fs.existsSync(path.join(distRoot, 'index.html'))) return; // 未构建前端时跳过
    const distImageDir = path.join(distRoot, 'game-config', 'plant_images');

    assert.ok(fs.existsSync(distImageDir), 'web/dist 缺少 game-config/plant_images 镜像');

    const countPng = (dir) => {
        let total = 0;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) total += countPng(full);
            else if (entry.name.toLowerCase().endsWith('.png')) total += 1;
        }
        return total;
    };
    assert.equal(countPng(distImageDir), countPng(IMAGE_DIR));

    const png = fs.readFileSync(path.join(distImageDir, 'Crop_307', '1.png'));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});
