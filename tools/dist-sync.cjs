'use strict';

/**
 * 构建产物（core/dist、web/dist、core/client.js、packages/session-contract/dist）
 * 不再提交到源码分支 main，而是每次全量构建后发布到独立的 dist 分支（只保留一个 commit）。
 * 低内存/部署机通过 pullDist() 从 dist 分支恢复产物，不需要本机编译。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { githubFetchAttempts } = require('./github-proxy.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_BRANCH = process.env.QQ_FARM_DIST_BRANCH || 'dist';
const ARTIFACT_PATHS = ['core/dist', 'web/dist', 'core/client.js', 'packages/session-contract/dist'];
// 从 core/src 复制到 core/dist/resources 的运行时静态资源：预构建部署只拉 dist 产物时，
// 配置表 / 协议 / WASM 也会跟着更新，不再依赖部署机源码分支是否最新。
const RUNTIME_RESOURCE_DIRS = [
    { from: 'core/src/gameConfig', to: 'core/dist/resources/gameConfig' },
    { from: 'core/src/proto', to: 'core/dist/resources/proto' },
];
const RUNTIME_RESOURCE_FILES = [
    { from: 'core/src/utils/tsdk.wasm', to: 'core/dist/resources/utils/tsdk.wasm' },
    { from: 'core/src/utils/tsdk-wx.wasm', to: 'core/dist/resources/utils/tsdk-wx.wasm' },
];
// 发布后必须存在的最小产物集合（与 start --prebuilt 的校验口径保持一致）。
const REQUIRED_PREBUILT = [
    'web/dist/index.html',
    'web/dist/version.json',
    'core/client.js',
    'core/dist/runtime/runtime-engine.js',
    'core/dist/resources/gameConfig/ItemInfo.json',
    'core/dist/resources/gameConfig/Plant.json',
    'core/dist/resources/proto/activitypb.proto',
    'core/dist/resources/utils/tsdk.wasm',
    'core/dist/resources/utils/tsdk-wx.wasm',
    'packages/session-contract/dist/index.js',
];

function toGitPath(filePath) {
    return filePath.replace(/\\/g, '/');
}

function stageRuntimeResources(root = REPO_ROOT) {
    for (const entry of RUNTIME_RESOURCE_DIRS) {
        const source = path.join(root, entry.from);
        const target = path.join(root, entry.to);
        if (!fs.existsSync(source)) throw new Error(`缺少运行时静态资源目录：${entry.from}`);
        fs.rmSync(target, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.cpSync(source, target, { recursive: true });
    }
    for (const entry of RUNTIME_RESOURCE_FILES) {
        const source = path.join(root, entry.from);
        const target = path.join(root, entry.to);
        if (!fs.existsSync(source)) throw new Error(`缺少运行时静态资源文件：${entry.from}`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
    }
}

function git(args, options = {}) {
    const result = spawnSync('git', args, {
        cwd: options.cwd || REPO_ROOT,
        env: { ...process.env, ...(options.env || {}) },
        encoding: 'utf8',
        stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
        timeout: options.timeoutMs,
        killSignal: 'SIGKILL',
        windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/).slice(-8).join('\n')
            || (result.signal ? `被信号 ${result.signal} 终止${options.timeoutMs ? `（超时 ${options.timeoutMs}ms）` : ''}` : '');
        throw new Error(`git ${args.join(' ')} 失败${detail ? `：\n${detail}` : ''}`);
    }
    return options.inherit ? '' : (result.stdout || '').trim();
}

function parseDistMeta(message) {
    const raw = message || '';
    const source = /^source:\s*([0-9a-f]{40})$/m.exec(raw)?.[1] || '';
    const builtAt = /^builtAt:\s*(.+)$/m.exec(raw)?.[1]?.trim() || '';
    return { source, builtAt };
}

function missingPrebuilt(root = REPO_ROOT) {
    return REQUIRED_PREBUILT.filter(rel => !fs.existsSync(path.join(root, rel)));
}

function hasRequiredPrebuilt(root = REPO_ROOT) {
    return missingPrebuilt(root).length === 0;
}

function walk(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

function cleanArtifacts(root) {
    // core/dist/bin 是独立二进制打包产物，不随 dist 分支分发也不应该被清掉。
    const coreDist = path.join(root, 'core', 'dist');
    if (fs.existsSync(coreDist)) {
        for (const name of fs.readdirSync(coreDist)) {
            if (name === 'bin') continue;
            fs.rmSync(path.join(coreDist, name), { recursive: true, force: true });
        }
    }
    for (const rel of ['web/dist', 'packages/session-contract/dist']) {
        fs.rmSync(path.join(root, rel), { recursive: true, force: true });
    }
    fs.rmSync(path.join(root, 'core', 'client.js'), { force: true });
}

function validateArtifacts(root = REPO_ROOT) {
    const missing = missingPrebuilt(root);
    if (missing.length) throw new Error(`缺少必需的构建产物：${missing.join('、')}`);

    // 1) core/dist 不允许存在源码已删除的残留编译文件（例如手工 tsc 增量留下的旧模块）。
    const srcRoot = path.join(root, 'core', 'src');
    const sources = new Set(walk(srcRoot).map(file =>
        path.relative(srcRoot, file).replace(/\\/g, '/').replace(/\.(ts|js)$/, '')));
    const distRoot = path.join(root, 'core', 'dist');
    const orphans = walk(distRoot)
        .filter(file => /\.(js|d\.ts)$/.test(file))
        .map(file => path.relative(distRoot, file).replace(/\\/g, '/'))
        .filter(rel => {
            const base = rel.replace(/\.d\.ts$/, '').replace(/\.js$/, '');
            return !sources.has(base);
        });
    if (orphans.length > 0) {
        throw new Error(`core/dist 存在源码已删除的残留文件（${orphans.length} 个）：${orphans.slice(0, 8).join('、')}${orphans.length > 8 ? ' …' : ''}`);
    }

    // 2) web/dist/index.html 引用的入口/懒加载资源必须全部存在，避免首页空白或点页面 404。
    const indexHtml = fs.readFileSync(path.join(root, 'web/dist/index.html'), 'utf8');
    const refs = [...new Set([...indexHtml.matchAll(/(?:src|href)="(?:\.?\/)?(assets\/[^"]+)"/g)].map(match => match[1]))];
    if (refs.length === 0) throw new Error('web/dist/index.html 未引用任何 assets 产物');
    const missingRefs = refs.filter(rel => !fs.existsSync(path.join(root, 'web/dist', rel)));
    if (missingRefs.length > 0) throw new Error(`web/dist/index.html 引用的资源不存在：${missingRefs.join('、')}`);

    let version;
    try {
        version = JSON.parse(fs.readFileSync(path.join(root, 'web/dist/version.json'), 'utf8'));
    } catch (err) {
        throw new Error(`web/dist/version.json 无法解析：${err.message}`);
    }
    if (!version || !version.buildId) throw new Error('web/dist/version.json 缺少 buildId');
}

function fetchRemoteWithGithubProxy(root, remote, refspec, log = () => {}) {
    let remoteUrl = '';
    try {
        remoteUrl = git(['remote', 'get-url', remote], { cwd: root });
    } catch {
        remoteUrl = '';
    }
    const attempts = githubFetchAttempts(remoteUrl);
    const parsedTimeout = Number(process.env.QQ_FARM_GITHUB_ATTEMPT_TIMEOUT_MS);
    const attemptTimeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? Math.round(parsedTimeout) : 120000;
    let lastError = null;
    for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i];
        try {
            git([...attempt.args, 'fetch', '--force', remote, refspec], { cwd: root, timeoutMs: attemptTimeoutMs });
            if (attempt.proxy) log(`GitHub 拉取使用国内代理：${attempt.proxy}`);
            return;
        } catch (err) {
            lastError = err;
            if (i < attempts.length - 1) {
                const label = attempt.proxy || '直连 GitHub';
                log(`${label} 拉取失败，尝试下一个地址…`);
            }
        }
    }
    throw lastError || new Error('git fetch 失败');
}

/**
 * 把远端 dist 分支的单个 commit 解包到工作区产物目录（不修改源码分支的 index/工作树跟踪状态）。
 */
function pullDist(options = {}) {
    const root = options.root || REPO_ROOT;
    const branch = options.branch || DIST_BRANCH;
    const log = options.log || (() => {});
    log(`拉取 ${branch} 分支产物…`);
    fetchRemoteWithGithubProxy(root, 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`, log);
    const commit = git(['rev-parse', `refs/remotes/origin/${branch}`], { cwd: root });
    const message = git(['log', '-1', '--format=%B', commit], { cwd: root });
    const meta = parseDistMeta(message);
    const gitDir = git(['rev-parse', '--absolute-git-dir'], { cwd: root });
    cleanArtifacts(root);
    const indexFile = toGitPath(path.join(gitDir, `dist-pull-index-${process.pid}-${Date.now()}`));
    const env = { GIT_INDEX_FILE: indexFile };
    try {
        // 用临时 index 读取 dist 分支树再 checkout-index 到工作区，不污染当前分支的暂存区。
        git(['read-tree', commit], { cwd: root, env });
        git(['checkout-index', '-a', '-f', `--prefix=${toGitPath(root)}/`], { cwd: root, env });
    } finally {
        fs.rmSync(indexFile, { force: true });
    }
    const missing = missingPrebuilt(root);
    if (missing.length > 0) {
        throw new Error(`dist 分支缺少必需的产物：${missing.join('、')}`);
    }
    const subject = message.split(/\r?\n/)[0] || '';
    log(`已同步预构建产物：${commit.slice(0, 7)}（${subject}）`);
    return { commit, subject, ...meta };
}

/**
 * 全量构建（先清空旧产物）并把产物写入独立的 dist 分支（单 commit，强推覆盖）。
 * 运行前要求源码分支工作区干净，这样产物与某个源码 commit 一一对应。
 */
function publishDist(options = {}) {
    const root = options.root || REPO_ROOT;
    const branch = options.branch || DIST_BRANCH;
    const log = options.log || console.log;
    const noBuild = Boolean(options.noBuild);
    const noPush = Boolean(options.noPush);

    const currentBranch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: root });
    if (currentBranch === branch) {
        throw new Error(`当前位于 ${branch} 分支，请先切回源码分支再发布。`);
    }
    const dirty = git(['status', '--porcelain', '--untracked-files=normal'], { cwd: root });
    if (dirty) {
        throw new Error('工作区还有未提交的改动，请先提交源码，再发布 dist（保证产物对应一个明确的源码提交）。');
    }
    const sourceFull = git(['rev-parse', 'HEAD'], { cwd: root });
    const sourceShort = sourceFull.slice(0, 7);

    if (!noBuild) {
        log(`全量构建 core + web（清理旧产物）… 源码 ${sourceShort}`);
        const turboBin = path.join(root, 'node_modules', 'turbo', 'bin', 'turbo');
        const res = spawnSync(process.execPath, [turboBin, 'run', 'build', '--force'], {
            cwd: root,
            stdio: 'inherit',
            env: { ...process.env, NODE_ENV: 'production', TURBO_TELEMETRY_DISABLED: '1' },
            windowsHide: true,
        });
        if (res.error) throw res.error;
        if (res.status !== 0) throw new Error(`构建失败（退出码 ${res.status}）`);
    }
    stageRuntimeResources(root);
    log('已打包运行时静态资源（gameConfig / proto / tsdk.wasm）。');
    validateArtifacts(root);
    log('产物校验通过（无残留文件、入口资源完整）。');

    const gitDir = git(['rev-parse', '--absolute-git-dir'], { cwd: root });
    const indexFile = toGitPath(path.join(gitDir, `dist-publish-index-${process.pid}-${Date.now()}`));
    const env = { GIT_INDEX_FILE: indexFile };
    let commit;
    try {
        git(['read-tree', '--empty'], { cwd: root, env });
        git(['add', '-f', '--', ...ARTIFACT_PATHS, ':(exclude)core/dist/bin'], { cwd: root, env });
        const tree = git(['write-tree'], { cwd: root, env });
        const message = `dist: build for ${sourceShort}\n\nsource: ${sourceFull}\nbuiltAt: ${new Date().toISOString()}\n`;
        commit = git(['commit-tree', tree, '-m', message], { cwd: root });
    } finally {
        fs.rmSync(indexFile, { force: true });
    }
    git(['update-ref', `refs/heads/${branch}`, commit], { cwd: root });
    const files = git(['ls-tree', '-r', '--name-only', commit], { cwd: root }).split('\n').filter(Boolean);
    if (!noPush) {
        log(`推送 ${branch} 分支到 origin（单 commit 强推）…`);
        git(['push', '--force', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { cwd: root, inherit: true });
    }
    return { commit, source: sourceFull, files: files.length, branch, pushed: !noPush };
}

module.exports = {
    REPO_ROOT,
    DIST_BRANCH,
    ARTIFACT_PATHS,
    REQUIRED_PREBUILT,
    stageRuntimeResources,
    hasRequiredPrebuilt,
    missingPrebuilt,
    parseDistMeta,
    fetchRemoteWithGithubProxy,
    pullDist,
    publishDist,
    validateArtifacts,
};
