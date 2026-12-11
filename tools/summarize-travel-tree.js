/*
 * Summarize the wire tree captured in tools/travel-recv.txt for GetTravelInfo.
 * Usage: node tools/summarize-travel-tree.js [file] [method]
 */
const fs = require('node:fs');
const path = require('node:path');

const file = path.resolve(process.argv[2] || path.join(__dirname, 'travel-recv.txt'));
const method = process.argv[3] || 'GetTravelInfo';
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

const sections = [];
let current = null;
for (const line of lines) {
    if (line.startsWith('# ')) {
        if (current) sections.push(current);
        current = { header: JSON.parse(line.slice(2)), body: [] };
        continue;
    }
    if (current) current.body.push(line);
}
if (current) sections.push(current);

function first(value) {
    if (Array.isArray(value)) return value[0];
    return value;
}

function summarize(root) {
    const out = {};
    for (const [k, v] of Object.entries(root)) {
        const list = Array.isArray(v) ? v : [v];
        if (list.length === 1) {
            const only = list[0];
            if (only && typeof only === 'object' && !Array.isArray(only)) {
                const keys = Object.keys(only).join(',');
                out[k] = `{${keys}}`;
            } else {
                out[k] = only;
            }
        } else {
            out[k] = `list(${list.length})`;
        }
    }
    return out;
}

const picked = sections.filter(s => s.header.method === method);
for (const section of picked) {
    const text = section.body.join('\n').trim();
    if (!text) {
        console.log(`# ${section.header.method} seq=${section.header.clientSeq} EMPTY`);
        continue;
    }
    const root = JSON.parse(text);
    console.log(`# ${section.header.method} seq=${section.header.clientSeq} len=${section.header.bodyLen}`);
    console.log('top:', JSON.stringify(summarize(root)));
    // drill down through single-key wrappers
    let level = root;
    let prefix = '';
    for (let depth = 0; depth < 4; depth += 1) {
        let repeatedKey = null;
        let repeatedLen = 0;
        for (const [k, v] of Object.entries(level)) {
            if (Array.isArray(v) && v.length > repeatedLen) {
                repeatedKey = k;
                repeatedLen = v.length;
            }
        }
        if (repeatedKey && repeatedLen >= 2) {
            console.log(`-- ${prefix}${repeatedKey} (${repeatedLen} entries)`);
            for (const entry of level[repeatedKey]) {
                if (!entry || typeof entry !== 'object') {
                    console.log('  ', JSON.stringify(entry));
                    continue;
                }
                const row = {};
                for (const [k, v] of Object.entries(entry)) {
                    const list = Array.isArray(v) ? v : [v];
                    row[k] = list.length === 1 ? list[0] : list;
                }
                console.log('  ', JSON.stringify(row));
            }
            break;
        }
        // descend into first object value
        const keys = Object.keys(level);
        if (keys.length !== 1) break;
        const only = Array.isArray(level[keys[0]]) ? level[keys[0]][0] : level[keys[0]];
        if (!only || typeof only !== 'object') break;
        prefix += `${keys[0]}.`;
        level = only;
        console.log(`  ${prefix.slice(0, -1)}:`, JSON.stringify(summarize(level)));
    }
    break;
}
