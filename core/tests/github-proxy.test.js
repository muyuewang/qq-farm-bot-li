const assert = require('node:assert/strict');
const test = require('node:test');
const {
    DEFAULT_GITHUB_PROXIES,
    configuredGithubProxies,
    normalizeGithubProxyPrefix,
    isGithubHttpsUrl,
    isProxiedGithubUrl,
    splitProxiedGithubUrl,
    proxiedGithubUrl,
    githubFetchAttempts,
} = require('../../tools/github-proxy.cjs');

const GITHUB = 'https://github.com/muyuewang/qq-farm-bot-li.git';

test('GitHub 代理默认列表与自定义配置', () => {
    assert.ok(DEFAULT_GITHUB_PROXIES.length >= 3);
    assert.equal(DEFAULT_GITHUB_PROXIES[0], 'https://gh-proxy.org/');
    for (const prefix of DEFAULT_GITHUB_PROXIES) {
        assert.equal(prefix.startsWith('https://') && prefix.endsWith('/'), true);
    }
    const env = {}; // 不传任何覆盖项时使用默认列表
    assert.deepEqual(configuredGithubProxies(env), DEFAULT_GITHUB_PROXIES);
    assert.deepEqual(configuredGithubProxies({ QQ_FARM_GITHUB_PROXY: 'off' }), []);
    assert.deepEqual(configuredGithubProxies({ QQ_FARM_GITHUB_PROXY: 'direct' }), []);
    assert.deepEqual(
        configuredGithubProxies({ QQ_FARM_GITHUB_PROXY: 'gh-proxy.org, https://ghfast.top' }),
        ['https://gh-proxy.org/', 'https://ghfast.top/'],
    );
    assert.deepEqual(
        configuredGithubProxies({ QQ_FARM_GITHUB_PROXY: 'https://a.example/', QQ_FARM_GITHUB_PROXIES: 'https://b.example,https://c.example/' }),
        ['https://b.example/', 'https://c.example/'],
    );
    assert.equal(normalizeGithubProxyPrefix('gh-proxy.org///'), 'https://gh-proxy.org/');
});

test('GitHub 地址识别与代理 URL 拼接', () => {
    assert.equal(isGithubHttpsUrl(GITHUB), true);
    assert.equal(isGithubHttpsUrl('git@github.com:muyuewang/qq-farm-bot-li.git'), false);
    assert.equal(isGithubHttpsUrl('https://gitee.com/other/repo.git'), false);
    assert.equal(proxiedGithubUrl(GITHUB, 'https://gh-proxy.org/'), 'https://gh-proxy.org/https://github.com/muyuewang/qq-farm-bot-li.git');
    assert.equal(proxiedGithubUrl('https://gitee.com/other/repo.git', 'https://gh-proxy.org/'), 'https://gitee.com/other/repo.git');

    const proxied = 'https://gh-proxy.org/https://github.com/muyuewang/qq-farm-bot-li.git';
    assert.equal(isProxiedGithubUrl(proxied), true);
    assert.deepEqual(splitProxiedGithubUrl(proxied), { prefix: 'https://gh-proxy.org/', directUrl: GITHUB });
    assert.equal(isProxiedGithubUrl(GITHUB), false);
    assert.equal(splitProxiedGithubUrl('https://github.com/muyuewang/qq-farm-bot-li.git'), null);
});

test('githubFetchAttempts：直连 GitHub 时依次尝试国内镜像，最后回退直连', () => {
    const attempts = githubFetchAttempts(GITHUB, {
        QQ_FARM_GITHUB_PROXIES: 'https://mirror1.example/,https://mirror2.example/',
        QQ_FARM_GITHUB_PROXY_TIMEOUT: '9',
    });
    assert.equal(attempts.length, 3);
    assert.deepEqual(attempts.map(a => a.proxy), ['https://mirror1.example/', 'https://mirror2.example/', '']);
    assert.deepEqual(attempts.map(a => a.direct), [false, false, true]);
    for (const attempt of attempts) {
        assert.ok(attempt.args.includes('http.lowSpeedLimit=1000'));
        assert.ok(attempt.args.includes('http.lowSpeedTime=9'));
    }
    assert.ok(attempts[0].args.includes('url.https://mirror1.example/https://github.com/.insteadOf=https://github.com/'));
    assert.ok(attempts[1].args.includes('url.https://mirror2.example/https://github.com/.insteadOf=https://github.com/'));
    assert.equal(attempts[2].args.some(a => a.startsWith('url.')), false);
});

test('githubFetchAttempts：关闭代理时只直连并保留低速超时', () => {
    const attempts = githubFetchAttempts(GITHUB, { QQ_FARM_GITHUB_PROXY: 'off' });
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].proxy, '');
    assert.equal(attempts[0].direct, true);
    assert.ok(attempts[0].args.includes('http.lowSpeedTime=15'));
});

test('githubFetchAttempts：origin 已经配成镜像地址时仍能切换其它镜像并回退直连', () => {
    const proxied = 'https://gh-proxy.org/https://github.com/muyuewang/qq-farm-bot-li.git';
    const attempts = githubFetchAttempts(proxied, { QQ_FARM_GITHUB_PROXIES: 'https://mirror2.example/' });
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0].args.includes(
        'url.https://mirror2.example/https://github.com/.insteadOf=https://gh-proxy.org/https://github.com/',
    ));
    assert.ok(attempts[1].args.includes(
        'url.https://github.com/.insteadOf=https://gh-proxy.org/https://github.com/',
    ));
    assert.equal(attempts[1].direct, true);
});

test('githubFetchAttempts：非 GitHub 远程仓库不套代理', () => {
    const attempts = githubFetchAttempts('https://gitee.com/someone/repo.git', { QQ_FARM_GITHUB_PROXIES: 'https://mirror1.example/' });
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].direct, true);
    assert.equal(attempts[0].proxy, '');
});