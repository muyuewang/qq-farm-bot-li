'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('stale collection overlay still keeps bundled series and items', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-collection-overlay-'));
    const overlayDir = path.join(dataDir, 'game-config-sync', 'collections');
    fs.mkdirSync(overlayDir, { recursive: true });
    const srcDir = path.resolve(__dirname, '../src/gameConfig/collections');
    const series = JSON.parse(fs.readFileSync(path.join(srcDir, 'CollectionSeries.json'), 'utf8'))
        .filter((row) => Number(row.series_id) !== 3002);
    const items = JSON.parse(fs.readFileSync(path.join(srcDir, 'CollectionItem.json'), 'utf8'))
        .filter((row) => Number(row.series_id) !== 3002);
    fs.writeFileSync(path.join(overlayDir, 'CollectionSeries.json'), JSON.stringify(series));
    fs.writeFileSync(path.join(overlayDir, 'CollectionItem.json'), JSON.stringify(items));

    const previousDataDir = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = dataDir;
    try {
        delete require.cache[require.resolve('../dist/services/collections.js')];
        const collections = require('../dist/services/collections.js');
        const snapshot = collections.normalizeCollections({
            details: [{
                category: 1,
                current_score: 0,
                claimed_reward_score: 0,
                collections: [{ collection_id: '730011', star_level: 1, own_count: '0' }],
            }],
            display_slots: [],
        });
        const pandaSeries = snapshot.series.find((row) => Number(row.id) === 3002);
        assert.ok(pandaSeries, 'series 3002 should be restored from bundled config');
        const panda = pandaSeries.items.find((row) => Number(row.id) === 730011);
        assert.ok(panda, 'item 730011 should exist');
        assert.equal(panda.activated, true);
        assert.equal(panda.ownCount, '0');
    } finally {
        if (previousDataDir === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previousDataDir;
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});