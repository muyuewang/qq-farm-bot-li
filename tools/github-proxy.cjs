'use strict';

/**
 * GitHub 国内代理配置。
 * 服务器直连 github.com 经常超时或速度过低时，拉取（fetch/pull/ls-remote）会自动按顺序尝试下面的镜像前缀，
 * 全部失败后再回退直连。只用于读操作，不改变 origin 配置，也不影响本地向 GitHub 推送代码。
 *
 * 可通过环境变量覆盖：
 * - QQ_FARM_GITHUB_PROXY=https://gh-proxy.org/   指定单个前缀（或逗号分隔多个）
 * - QQ_FARM_GITHUB_PROXIES=...                   同上，优先级更高
 * - QQ_FARM_GITHUB_PROXY=off                     关闭代理，只直连
 * - QQ_FARM_GITHUB_PROXY_TIMEOUT=15              单个地址低速超时秒数（默认 15）
 */
const DEFAULT_GITHUB_PROXIES = [
    'https://gh-proxy.org/',
    'https://ghfast.top/',
    'https://gh-proxy.com/',
    'https://ghproxy.net/',
];

const DEFAULT_LOW_SPEED_TIME = 15;

function normalizeGithubProxyPrefix(prefix) {
    let value = String(prefix || '').trim();
    if (!value) return '';
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    return `${value.replace(/\/+$/, '')}/`;
}

function configuredGithubProxies(env = process.env) {
    const raw = env.QQ_FARM_GITHUB_PROXIES !== undefined && env.QQ_FARM_GITHUB_PROXIES !== ''
        ? env.QQ_FARM_GITHUB_PROXIES
        : env.QQ_FARM_GITHUB_PROXY;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
        const text = String(raw).trim();
        if (/^(off|0|false|no|none|direct)$/i.test(text)) return [];
        return [...new Set(text.split(/[,\s]+/).map(normalizeGithubProxyPrefix).filter(Boolean))];
    }
    return DEFAULT_GITHUB_PROXIES.slice();
}

function isGithubHttpsUrl(url) {
    return /^https:\/\/github\.com\//i.test(String(url || '').trim());
}

function isProxiedGithubUrl(url) {
    return splitProxiedGithubUrl(url) !== null;
}

/**
 * 把 `https://某个镜像/https://github.com/owner/repo.git` 拆成当前镜像前缀与原始 GitHub 地址。
 * 用于服务器已经按文档把 origin 配成镜像地址时，仍可切换到其它可用的镜像或直连。
 */
function splitProxiedGithubUrl(url) {
    const match = /^(https?:\/\/[^/]+\/)(https:\/\/github\.com\/.+)$/i.exec(String(url || '').trim());
    return match ? { prefix: match[1], directUrl: match[2] } : null;
}

function proxiedGithubUrl(url, prefix) {
    if (!isGithubHttpsUrl(url)) return url;
    return `${normalizeGithubProxyPrefix(prefix)}${url}`;
}

function gitGithubProxyConfigArgs(prefix) {
    return ['-c', `url.${normalizeGithubProxyPrefix(prefix)}https://github.com/.insteadOf=https://github.com/`];
}

function gitTimeoutConfigArgs(env = process.env) {
    const parsed = Number(env.QQ_FARM_GITHUB_PROXY_TIMEOUT);
    const seconds = Number.isFinite(parsed) && parsed > 0 ? Math.max(1, Math.round(parsed)) : DEFAULT_LOW_SPEED_TIME;
    return ['-c', 'http.lowSpeedLimit=1000', '-c', `http.lowSpeedTime=${seconds}`];
}

/**
 * 返回一次 GitHub 拉取要按顺序尝试的 Git 参数前缀。
 * 每个 attempt 的 args 要放在 git 子命令之前（git -c ... fetch origin main）。
 * 非 GitHub 地址或已配置为代理域名时只返回一次带低速超时的直连尝试，避免重复套代理。
 */
function githubFetchAttempts(remoteUrl, env = process.env) {
    const url = String(remoteUrl || '').trim();
    const timeoutArgs = gitTimeoutConfigArgs(env);
    const proxies = configuredGithubProxies(env);
    if (isGithubHttpsUrl(url)) {
        if (proxies.length === 0) {
            return [{ proxy: '', args: timeoutArgs, direct: true }];
        }
        return [
            ...proxies.map(prefix => ({
                proxy: prefix,
                args: [...timeoutArgs, ...gitGithubProxyConfigArgs(prefix)],
                direct: false,
            })),
            { proxy: '', args: timeoutArgs, direct: true },
        ];
    }
    const proxied = splitProxiedGithubUrl(url);
    if (proxied) {
        const oldBase = `${proxied.prefix}https://github.com/`;
        const attempts = proxies.map(prefix => ({
            proxy: prefix,
            args: [...timeoutArgs, '-c', `url.${normalizeGithubProxyPrefix(prefix)}https://github.com/.insteadOf=${oldBase}`],
            direct: false,
        }));
        attempts.push({
            proxy: '',
            args: [...timeoutArgs, '-c', `url.https://github.com/.insteadOf=${oldBase}`],
            direct: true,
        });
        return attempts;
    }
    return [{ proxy: '', args: timeoutArgs, direct: true }];
}

module.exports = {
    DEFAULT_GITHUB_PROXIES,
    DEFAULT_LOW_SPEED_TIME,
    normalizeGithubProxyPrefix,
    configuredGithubProxies,
    isGithubHttpsUrl,
    isProxiedGithubUrl,
    splitProxiedGithubUrl,
    proxiedGithubUrl,
    gitGithubProxyConfigArgs,
    gitTimeoutConfigArgs,
    githubFetchAttempts,
};