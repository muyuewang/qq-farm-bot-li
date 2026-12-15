#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pullDist } = require('./dist-sync.cjs');

function gitHead(root) {
    const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
    return res.status === 0 ? (res.stdout || '').trim() : '';
}

function main() {
    const root = path.resolve(__dirname, '..');
    try {
        const result = pullDist({ root, log: line => console.log(line) });
        const head = gitHead(root);
        if (result.source && head && result.source !== head) {
            console.log(`提示：当前产物对应源码 ${result.source.slice(0, 7)}，本机 HEAD 为 ${head.slice(0, 7)}（源码可能更新，请确认已拉取最新 dist 分支）。`);
        }
        console.log('产物已就绪：web/dist、core/dist、core/client.js、packages/session-contract/dist');
        return 0;
    } catch (err) {
        console.error(`[pull-dist] ${err.message}`);
        console.error('请确认远端存在 dist 分支（由能构建的机器执行 node tools/publish-dist.cjs 发布），且本机可访问 origin。');
        return 1;
    }
}

if (require.main === module) {
    process.exit(main());
}

module.exports = { main };
