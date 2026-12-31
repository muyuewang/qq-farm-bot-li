const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = require('../dist/services/restaurant/model');

test('餐厅食材配置补全 1999xxx 食材名称，菜谱试做不再回退为道具ID', () => {
    assert.equal(model.itemName(1999001), '花椒');
    assert.equal(model.itemName(1999008), '豆瓣酱');
    assert.equal(model.itemName(1999015), '竹荪');
    assert.equal(model.itemName(1999019), '鲜鱼');
    assert.equal(model.itemName(1999020), '河鲜');
    assert.equal(model.itemName(1999021), '海鲜');
    assert.equal(model.itemName(1999031), '醋');
    assert.equal(model.itemName(1999036), '石耳');
    assert.equal(model.itemName(1999037), '桂花');

    const catalog = require('../dist/services/restaurant/catalog');
    const dish = catalog.dishes['1901008'];
    assert.ok(dish && Array.isArray(dish.ingredients) && dish.ingredients.length > 0);
    for (const ing of dish.ingredients) {
        const name = model.itemName(Number(ing));
        assert.ok(name && !name.startsWith('道具 '), `食材 ${ing} 缺少名称`);
    }
    for (const [recipeId, d] of Object.entries(catalog.dishes)) {
        for (const ing of (d.ingredients || [])) {
            const name = model.itemName(Number(ing));
            assert.ok(name && !name.startsWith('道具 '), `菜谱 ${recipeId} 食材 ${ing} 缺少名称`);
        }
    }
});

test('餐厅食材图标已补齐 1999xxx 资源，前端展示名称同步更新', () => {
    const webCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../web/src/data/restaurantCatalog.json'), 'utf8'));
    assert.equal(webCatalog.items['1999020'].name, '河鲜');
    assert.equal(webCatalog.items['1999015'].name, '竹荪');
    const view = fs.readFileSync(path.join(__dirname, '../../web/src/views/Restaurant.vue'), 'utf8');
    assert.match(view, /'1999020': '\/restaurant-assets\/items\/1999020.png'/);
    assert.match(fs.readFileSync(path.join(__dirname, '../src/services/restaurant/model.ts'), 'utf8'), /'1999020': '\/restaurant-assets\/items\/1999020.png'/);
    for (const id of [1999001, 1999020, 1999037])
        assert.ok(fs.existsSync(path.join(__dirname, `../../web/public/restaurant-assets/items/${id}.png`)), `缺少食材图标 ${id}.png`);
});
