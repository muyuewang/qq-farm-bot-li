#!/usr/bin/env node
'use strict';

const { publishDist } = require('./dist-sync.cjs');

function main() {
    const args = process.argv.slice(2);
    const noBuild = args.includes('--no-build');
    const noPush = args.includes('--no-push');
    try {
        const result = publishDist({ noBuild, noPush, log: line => console.log(line) });
        console.log('');
        console.log(`dist 分支已更新：${result.branch} @ ${result.commit.slice(0, 7)}`);
        console.log(`  对应源码提交：${result.source.slice(0, 7)} (${result.source})`);
        console.log(`  产物文件数量：${result.files}`);
        console.log(`  远端推送：${result.pushed ? '已推送到 origin' : '未推送（--no-push）'}`);
        console.log('');
        console.log('部署机/低内存机器同步产物：node tools/pull-dist.cjs');
        console.log('或使用预构建模式启动/更新：bash start.sh --prebuilt / QQ_FARM_PREBUILT=1 bash update.sh');
        return 0;
    } catch (err) {
        console.error(`[publish-dist] ${err.message}`);
        return 1;
    }
}

if (require.main === module) {
    process.exit(main());
}

module.exports = { main };
