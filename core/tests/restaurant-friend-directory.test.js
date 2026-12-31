const test = require('node:test');
const assert = require('node:assert/strict');
const { sortFriendsByRestaurant } = require('../dist/services/restaurant/state');

test('好友按餐厅等级降序排列，未开启餐厅的置底', () => {
    const friends = [
        { gid: '1', name: '未开启A', level: 180, restaurantOpened: false, restaurantLevel: 0 },
        { gid: '2', name: '低等级', level: 30, restaurantOpened: true, restaurantLevel: 2 },
        { gid: '3', name: '高等级', level: 90, restaurantOpened: true, restaurantLevel: 43 },
        { gid: '4', name: '同级A', level: 100, restaurantOpened: true, restaurantLevel: 36 },
        { gid: '5', name: '同级B', level: 120, restaurantOpened: true, restaurantLevel: 36 },
        { gid: '6', name: '未开启B', level: 60, restaurantOpened: false, restaurantLevel: 0 },
    ];
    sortFriendsByRestaurant(friends);
    assert.deepEqual(friends.map(f => f.gid), ['3', '5', '4', '2', '1', '6']);
    assert.equal(friends[0].restaurantLevel, 43);
    assert.equal(friends.slice(4).every(f => !f.restaurantOpened), true);
});

test('好友主菜系字段在排序后保留，未开启餐厅无菜系', () => {
    const friends = [
        { gid: '1', name: '未开启', level: 120, restaurantOpened: false, restaurantLevel: 0, restaurantCuisineId: 0, restaurantCuisineName: '' },
        { gid: '2', name: '湘菜馆', level: 40, restaurantOpened: true, restaurantLevel: 20, restaurantCuisineId: 4, restaurantCuisineName: '湘菜' },
        { gid: '3', name: '川菜馆', level: 60, restaurantOpened: true, restaurantLevel: 20, restaurantCuisineId: 1, restaurantCuisineName: '川菜' },
    ];
    sortFriendsByRestaurant(friends);
    assert.deepEqual(friends.map(f => f.gid), ['3', '2', '1']);
    assert.equal(friends[0].restaurantCuisineName, '川菜');
    assert.equal(friends[1].restaurantCuisineId, 4);
    assert.equal(friends[2].restaurantCuisineId, 0);
});
