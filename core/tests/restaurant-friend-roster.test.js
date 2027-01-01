const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');

function stub(relPath, exports) {
    const file = require.resolve(path.join(DIST, relPath));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

stub('config/config.js', { CONFIG: { platform: 'wx' } });
stub('models/store/index.js', {
    getKnownFriendGids: () => [],
    getFriendsListCacheTtlSec: () => 300,
});
const fakeSocket = {};
stub('utils/network.js', {
    getWs: () => fakeSocket,
    getUserState: () => ({ gid: '1', globalSceneId: 3 }),
});
stub('utils/utils.js', {
    randomDelay: async () => {},
    toNum: (value) => Number(value) || 0,
});
stub('services/restaurant/study-targets.js', {
    isBotAvatarUrl: (url) => String(url || '').includes('img_botHead'),
});
stub('services/friend/gid-manager.js', {
    QQ_FRIEND_LIST_BATCH_SIZE: 50,
    extractReplyFriends: (reply) => reply,
    fetchAllFriendsForScene: async () => [
        { gid: 3, name: '场景三好友', avatar_url: 'https://example.com/b.png', level: 8 },
        { gid: 4, name: '小饭', avatar_url: 'gui/texture/common/img_botHead5/spriteFrame', level: 36 },
    ],
    fetchFriendsByGids: async () => [],
});
stub('services/friend/index.js', {
    getFriendsListCacheOnly: () => [
        { gid: 2, name: '农场好友A', avatarUrl: 'https://example.com/a.png', level: 12, closeFriendLevel: 2 },
        { gid: 3, name: '场景三好友', avatarUrl: 'https://example.com/b.png', level: 8 },
    ],
});

test('餐厅好友名册保留农场好友并叠加场景三的机器人条目', async () => {
    const { getRestaurantFriendRoster } = require('../dist/services/restaurant/friend-roster');
    const friends = await getRestaurantFriendRoster({ fresh: true });
    assert.ok(Array.isArray(friends));
    const byGid = new Map(friends.map((item) => [item.gid, item]));
    assert.equal(byGid.get('2')?.name, '农场好友A');
    assert.equal(byGid.get('2')?.level, 12);
    assert.equal(byGid.get('2')?.closeFriendLevel, 2);
    assert.equal(byGid.get('3')?.name, '场景三好友');
    assert.equal(byGid.get('4')?.hostType, 1);
});
