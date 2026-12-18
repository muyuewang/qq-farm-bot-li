const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 官方资源热同步的覆盖层语义：
 *   data/game-config-sync/<表名>.json 存在时优先命中，不存在时回落内置 gameConfig。
 *
 * 这里必须用临时数据目录：默认的 core/data 是线上目录，
 * 一旦里面真有覆盖层，这个测试会读到真实同步结果而变得不稳定。
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-overlay-'));
process.env.FARM_DATA_DIR = dataDir;

const runtimePaths = require('../dist/config/runtime-paths');
const gameConfig = require('../dist/config/gameConfig');

const overlayDir = path.join(dataDir, 'game-config-sync');
const buffFile = path.join(overlayDir, 'BuffCfg.json');
const bundledBuffFile = runtimePaths.getResourcePath('gameConfig', 'BuffCfg.json');
const bundledBuffCount = JSON.parse(fs.readFileSync(bundledBuffFile, 'utf8')).length;

function writeOverlay(relPath, content) {
    const target = path.join(overlayDir, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
}

test('没有覆盖层时 resolveGameConfigFile 回落到内置目录', () => {
    assert.equal(runtimePaths.resolveGameConfigFile('BuffCfg.json'), bundledBuffFile);
    assert.equal(
        runtimePaths.resolveGameConfigFile('collections', 'CollectionSeries.json'),
        runtimePaths.getResourcePath('gameConfig', 'collections', 'CollectionSeries.json'),
    );
});

test('覆盖层存在即命中，loadConfigs 立刻读新表', () => {
    const before = gameConfig.getGameConfigStats();
    assert.equal(before.buffs, bundledBuffCount);

    writeOverlay('BuffCfg.json', JSON.stringify([
        { id: 9001, source_type: '超变升级', attr_id: '测试属性甲', attr_value: 100 },
        { id: 9002, source_type: '超变升级', attr_id: '测试属性乙', attr_value: 200 },
    ]));

    assert.equal(runtimePaths.resolveGameConfigFile('BuffCfg.json'), buffFile);

    gameConfig.loadConfigs();
    assert.equal(gameConfig.getGameConfigStats().buffs, 2, '重载后应只认覆盖层那份');
});

test('嵌套目录的表同样走覆盖层（牧场 / 藏品）', () => {
    const overlayRanch = writeOverlay(path.join('ranch', 'MCItemInfo.json'), JSON.stringify([{ id: 1 }]));
    const overlayCollection = writeOverlay(path.join('collections', 'CollectionSeries.json'), JSON.stringify([{ series_id: 1 }]));

    assert.equal(runtimePaths.resolveGameConfigFile('ranch', 'MCItemInfo.json'), overlayRanch);
    assert.equal(runtimePaths.resolveGameConfigFile('collections', 'CollectionSeries.json'), overlayCollection);
});

test('覆盖层里的新图标会被计入，删掉后统计回落', () => {
    const baseImages = gameConfig.getGameConfigStats().images;
    const baseMutants = gameConfig.getGameConfigStats().mutantImages;

    writeOverlay(path.join('seed_images_named', 'seed_images', '999999.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeOverlay(path.join('seed_images_named', 'mutant', '888888.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    gameConfig.loadConfigs();
    const mid = gameConfig.getGameConfigStats();
    assert.equal(mid.images, baseImages + 1, '覆盖层的种子图要算进图标总数');
    assert.equal(mid.mutantImages, baseMutants + 1, '覆盖层的变异贴图要算进变异图总数');

    fs.rmSync(path.join(overlayDir, 'seed_images_named'), { recursive: true, force: true });
    gameConfig.loadConfigs();
    const after = gameConfig.getGameConfigStats();
    assert.equal(after.images, baseImages);
    assert.equal(after.mutantImages, baseMutants);
});

test('删掉覆盖层后回落内置表', () => {
    fs.rmSync(buffFile, { force: true });
    assert.equal(runtimePaths.resolveGameConfigFile('BuffCfg.json'), bundledBuffFile);

    gameConfig.loadConfigs();
    assert.equal(gameConfig.getGameConfigStats().buffs, bundledBuffCount);
});

test('旧 ItemInfo / Plant 覆盖层不会遮蔽内置表新增的黑布林种子', () => {
    const bundledItems = JSON.parse(fs.readFileSync(runtimePaths.getResourcePath('gameConfig', 'ItemInfo.json'), 'utf8'));
    const bundledPlants = JSON.parse(fs.readFileSync(runtimePaths.getResourcePath('gameConfig', 'Plant.json'), 'utf8'));
    const oldItems = bundledItems.filter(item => item.id !== 20017 && item.id !== 40017).slice(0, 5);
    oldItems[0] = { ...oldItems[0], name: '覆盖层名称测试' };
    const overrideId = oldItems[0].id;
    const oldPlants = bundledPlants.filter(plant => plant.id !== 1020017 && plant.seed_id !== 20017).slice(0, 5);
    const itemOverlay = writeOverlay('ItemInfo.json', JSON.stringify(oldItems));
    const plantOverlay = writeOverlay('Plant.json', JSON.stringify(oldPlants));

    gameConfig.loadConfigs();
    const seed = gameConfig.getItemById(20017);
    assert.equal(seed && seed.name, '黑布林种子', '覆盖层缺少的新种子应从内置表补回');
    assert.ok(gameConfig.getPlantBySeedId(20017), '覆盖层缺少的新作物应从内置表补回');
    assert.equal(gameConfig.getItemById(overrideId).name, '覆盖层名称测试', '覆盖层已有条目仍可按 id 更新');

    fs.rmSync(itemOverlay, { force: true });
    fs.rmSync(plantOverlay, { force: true });
    gameConfig.loadConfigs();
    assert.notEqual(gameConfig.getItemById(overrideId).name, '覆盖层名称测试');
});

test('清理临时数据目录', () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dataDir), false);
});
