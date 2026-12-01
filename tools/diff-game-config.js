#!/usr/bin/env node
'use strict';

/**
 * 对比「仓库里生效的配置」和「刚从 CDN 拉下来的新配置」，输出新增 / 消失 / 字段变更。
 *
 * 用法：
 *   node tools/diff-game-config.js                       # 默认对比 core/src/gameConfig 与 tools/json
 *   node tools/diff-game-config.js --new /tmp/json89     # 指定新配置目录（会自动找 <dir>/allconfig）
 *   node tools/diff-game-config.js --only ItemInfo,Plant # 只看这几张表
 *   node tools/diff-game-config.js --full                # 字段级变更全量输出（默认每表最多 20 条）
 *   node tools/diff-game-config.js --json report.json    # 额外落一份机器可读报告
 *
 * 判定口径：
 *   - 表按「主键字段」对齐，顺序不影响结果（`id` → `item_id` → `series_id` → `group_id` → `type_id`）；
 *   - 「变更」= 同一主键下任意字段值不同，或字段集合不同（新增字段 / 字段消失）；
 *   - 只读不写，永远退出码 0（有差异不是错误，差异就是结论）。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OLD = path.join(ROOT, 'core', 'src', 'gameConfig');
const DEFAULT_NEW = path.join(ROOT, 'tools', 'json');

// 主键探测顺序，命中第一个非空值就用它
const KEY_FIELDS = ['id', 'item_id', 'series_id', 'group_id', 'type_id', 'level'];
// 会参与对比的表（相对目录 + 文件名），新目录里缺失的会标 [缺]
const TABLES = [
    'ItemInfo.json',
    'Plant.json',
    'EventPlants.json',
    'Illustrated.json',
    'BuffCfg.json',
    'Goods.json',
    'MutantEffect.json',
    'MutantGroupSource.json',
    'Land.json',
    'LandLevel.json',
    'LandLevelNeed.json',
    'RoleLevel.json',
    'collections/CollectionItem.json',
    'collections/CollectionGroup.json',
    'collections/CollectionSeries.json',
    'collections/CollectionScore.json',
    'collections/CollectionScoreReward.json',
    'collections/CollectionCondition.json',
    'collections/CollectionParams.json',
    'collections/CollectionPedestal.json',
    'collections/CollectionStarLevelNeed.json',
    'collections/MutantPublicity.json',
    'ranch/MCItemInfo.json',
    'ranch/MCAnimalConfig.json',
    'ranch/MCAnimalMutation.json',
    'ranch/MCCanConfig.json',
    'ranch/MCFacilityConfig.json',
    'ranch/MCMutantInfo.json',
    'ranch/MCRanchFacilityConfig.json',
    'ranch/MCTask.json',
    'ranch/MCRanchWeightTier.json',
    'ranch/BigFarmLevel.json',
];

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return undefined;
        throw new Error(`${file} 解析失败: ${error.message}`);
    }
}

/** 键排序后的稳定序列化，避免字段顺序差异被误判成「变更」。 */
function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') {
        const keys = Object.keys(value).sort();
        return `{${keys.map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function keyOf(item, index) {
    if (item && typeof item === 'object') {
        for (const field of KEY_FIELDS) {
            const value = item[field];
            if (value !== undefined && value !== null && value !== '') return `${field}=${value}`;
        }
    }
    return `#${index}`;
}

function indexByKey(list) {
    const map = new Map();
    list.forEach((item, index) => map.set(keyOf(item, index), item));
    return map;
}

function shortName(item, key) {
    if (!item || typeof item !== 'object') return '';
    const name = item.name || item.series_name || item.level_name || item.group_name;
    const type = item.type !== undefined && item.type !== null ? `type=${item.type}` : '';
    const parts = [name, type].filter(Boolean);
    return parts.length ? ` ${parts.join(' ')}` : '';
}

/** 字段级差异：返回值形如 ['name: "旧" → "新"', '新增字段 xxx']。 */
function fieldDiff(oldItem, newItem) {
    const changes = [];
    const oldKeys = new Set(Object.keys(oldItem || {}));
    const newKeys = new Set(Object.keys(newItem || {}));
    for (const key of newKeys) {
        if (!oldKeys.has(key)) changes.push(`新增字段 ${key}=${stable(newItem[key])}`);
    }
    for (const key of oldKeys) {
        if (!newKeys.has(key)) changes.push(`移除字段 ${key}（原 ${stable(oldItem[key])}）`);
    }
    for (const key of newKeys) {
        if (!oldKeys.has(key)) continue;
        if (stable(oldItem[key]) !== stable(newItem[key])) {
            changes.push(`${key}: ${stable(oldItem[key])} → ${stable(newItem[key])}`);
        }
    }
    return changes;
}

function diffTable(oldData, newData) {
    const oldList = Array.isArray(oldData) ? oldData : [];
    const newList = Array.isArray(newData) ? newData : [];
    const oldMap = indexByKey(oldList);
    const newMap = indexByKey(newList);

    const added = [...newMap.keys()].filter(key => !oldMap.has(key));
    const removed = [...oldMap.keys()].filter(key => !newMap.has(key));
    const changed = [];
    for (const key of newMap.keys()) {
        if (!oldMap.has(key)) continue;
        const changes = fieldDiff(oldMap.get(key), newMap.get(key));
        if (changes.length) changed.push({ key, item: newMap.get(key), changes });
    }
    return {
        oldCount: oldList.length,
        newCount: newList.length,
        added: added.map(key => ({ key, item: newMap.get(key) })),
        removed: removed.map(key => ({ key, item: oldMap.get(key) })),
        changed,
    };
}

function printTable(name, result, options) {
    const delta = result.newCount - result.oldCount;
    const sign = delta >= 0 ? `+${delta}` : String(delta);
    const head = `[${name}] ${result.oldCount} → ${result.newCount} (${sign})  `
        + `新增 ${result.added.length} / 消失 ${result.removed.length} / 变更 ${result.changed.length}`;
    if (!result.added.length && !result.removed.length && !result.changed.length) {
        console.log(`  ${head}  无差异`);
        return;
    }
    console.log(`  ${head}`);

    const limit = options.full ? Infinity : 20;
    const dump = (list, mark) => {
        for (const entry of list.slice(0, limit)) {
            console.log(`    ${mark} ${entry.key}${shortName(entry.item, entry.key)}`);
        }
        if (list.length > limit) console.log(`    … 还有 ${list.length - limit} 条（--full 展开）`);
    };
    dump(result.added, '+');
    dump(result.removed, '-');
    for (const entry of result.changed.slice(0, limit)) {
        console.log(`    ~ ${entry.key}${shortName(entry.item, entry.key)}`);
        for (const change of entry.changes.slice(0, options.full ? Infinity : 6)) {
            console.log(`        ${change}`);
        }
        if (!options.full && entry.changes.length > 6) {
            console.log(`        … 还有 ${entry.changes.length - 6} 处字段变化（--full 展开）`);
        }
    }
    if (result.changed.length > limit) {
        console.log(`    … 还有 ${result.changed.length - limit} 条变更（--full 展开）`);
    }
}

/** 对象型配置（InvalidPlants 这种 { plant_ids: [], seed_ids: [] }）按集合成员比对。 */
function diffMembership(name, oldData, newData) {
    if (!oldData || !newData || typeof oldData !== 'object') return null;
    const lines = [];
    for (const field of Object.keys(newData)) {
        const oldSet = new Set(Array.isArray(oldData[field]) ? oldData[field].map(String) : []);
        const newSet = new Set(Array.isArray(newData[field]) ? newData[field].map(String) : []);
        const added = [...newSet].filter(value => !oldSet.has(value));
        const removed = [...oldSet].filter(value => !newSet.has(value));
        if (added.length) lines.push(`+ ${field}: ${added.join(', ')}`);
        if (removed.length) lines.push(`- ${field}: ${removed.join(', ')}`);
    }
    if (!lines.length) return null;
    return { name, lines };
}

function parseArgs(argv) {
    const options = { old: DEFAULT_OLD, new: DEFAULT_NEW, only: null, full: false, json: null };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            console.log(`用法: node tools/diff-game-config.js [选项]

  --old <dir>    旧配置目录（默认 core/src/gameConfig）
  --new <dir>    新配置目录（默认 tools/json，会自动找 <dir>/allconfig）
  --only <list>  只对比指定表，逗号分隔，可写 ItemInfo 或 collections/CollectionItem
  --full         字段变更全量输出
  --json <file>  额外输出机器可读报告

退出码恒为 0：有差异是结论，不是错误。`);
            process.exit(0);
        }
        const key = arg.replace(/^--/, '');
        if (key === 'full') { options.full = true; continue; }
        if (!['old', 'new', 'only', 'json'].includes(key)) throw new Error(`未知参数: ${arg}`);
        const value = argv[++i];
        if (!value) throw new Error(`${arg} 缺少值`);
        options[key] = value;
    }
    if (options.only) {
        options.only = options.only.split(',').map(item => item.trim()).filter(Boolean)
            .map(item => (item.endsWith('.json') ? item : `${item}.json`));
    }
    return options;
}

function resolveNewDir(newRoot, relative) {
    const direct = path.join(newRoot, relative);
    if (fs.existsSync(direct)) return direct;
    // 下载脚本只把 8 张常用表放根目录，其余都在 allconfig/<资源名>.json
    const base = path.basename(relative, '.json');
    const inAll = path.join(newRoot, 'allconfig', `${base}.json`);
    if (fs.existsSync(inAll)) return inAll;
    return direct;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const oldRoot = path.resolve(options.old);
    const newRoot = path.resolve(options.new);
    if (!fs.existsSync(oldRoot)) throw new Error(`旧配置目录不存在: ${oldRoot}`);
    if (!fs.existsSync(newRoot)) throw new Error(`新配置目录不存在: ${newRoot}`);

    console.log(`旧: ${oldRoot}`);
    console.log(`新: ${newRoot}`);

    const tables = options.only
        ? TABLES.filter(table => options.only.some(only => table === only || table.endsWith(`/${only}`)))
        : TABLES;
    if (options.only && tables.length === 0) throw new Error(`--only 没匹配到任何表: ${options.only.join(',')}`);

    const report = { old: oldRoot, new: newRoot, generatedAt: new Date().toISOString(), tables: {}, extra: [] };
    let dirtyTables = 0;

    console.log('\n== 表对比 ==');
    for (const relative of tables) {
        const oldData = readJson(path.join(oldRoot, relative));
        const newFile = resolveNewDir(newRoot, relative);
        const newData = readJson(newFile);

        if (oldData === undefined && newData === undefined) continue;
        if (newData === undefined) {
            console.log(`  [${relative}] 新目录缺失（旧 ${Array.isArray(oldData) ? oldData.length : Object.keys(oldData || {}).length} 条），跳过`);
            report.tables[relative] = { status: 'missing-in-new' };
            continue;
        }
        if (oldData === undefined) {
            console.log(`  [${relative}] 仓库里没有，新配置有 ${Array.isArray(newData) ? newData.length : Object.keys(newData).length} 条 → 新增表`);
            report.tables[relative] = { status: 'new-table', newCount: newData.length };
            dirtyTables += 1;
            continue;
        }
        if (!Array.isArray(newData)) {
            const membership = diffMembership(relative, oldData, newData);
            if (membership) {
                console.log(`  [${relative}] 成员变化`);
                membership.lines.forEach(line => console.log(`    ${line}`));
                report.tables[relative] = { status: 'membership', lines: membership.lines };
                dirtyTables += 1;
            } else {
                console.log(`  [${relative}] 无差异`);
                report.tables[relative] = { status: 'same' };
            }
            continue;
        }

        const result = diffTable(oldData, newData);
        printTable(relative, result, options);
        report.tables[relative] = {
            status: 'compared',
            oldCount: result.oldCount,
            newCount: result.newCount,
            added: result.added.map(entry => entry.key),
            removed: result.removed.map(entry => entry.key),
            changed: result.changed.map(entry => ({ key: entry.key, changes: entry.changes })),
        };
        if (result.added.length || result.removed.length || result.changed.length) dirtyTables += 1;
    }

    // 新目录里出现、但仓库从未收过的表（含 allconfig 里的可选表）
    const known = new Set(TABLES.map(relative => path.basename(relative, '.json')));
    const allConfigDir = path.join(newRoot, 'allconfig');
    if (fs.existsSync(allConfigDir)) {
        for (const file of fs.readdirSync(allConfigDir)) {
            if (!file.endsWith('.json')) continue;
            const base = path.basename(file, '.json');
            if (known.has(base)) continue;
            if (fs.existsSync(path.join(oldRoot, file))) continue;
            report.extra.push(base);
        }
    }
    if (report.extra.length) {
        console.log(`\n== 新配置里另有 ${report.extra.length} 张仓库未收录的表（可选，需要时再拷） ==`);
        console.log(`  ${report.extra.join(', ')}`);
    }

    console.log(`\n[结论] ${dirtyTables} 张表有差异。`);
    if (options.json) {
        const target = path.resolve(options.json);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`);
        console.log(`[报告] ${target}`);
    }
}

try {
    main();
} catch (error) {
    console.error(`[错误] ${error.message}`);
    process.exitCode = 1;
}
