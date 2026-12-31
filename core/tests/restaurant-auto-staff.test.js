const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

const sources = new Map();
function load(name, modules) {
    if (!sources.has(name)) {
        const filename = path.join(__dirname, '../src/services/restaurant', name + '.ts');
        const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        });
        sources.set(name, compileFunction(outputText, ['module', 'exports', 'require'], { filename }));
    }
    const mod = { exports: {} };
    sources.get(name)(mod, mod.exports, key => {
        assert.ok(key in modules, 'Unexpected module: ' + key);
        return modules[key];
    });
    return mod.exports;
}

function fixture() {
    const now = Date.now();
    const files = new Map();
    const writes = [], checks = [];
    const config = { restaurant_auto_hire: true, restaurant_hire_roles: [1, 2, 3], restaurant_hire_hours: 6, restaurant_hire_limit: 0 };
    const candidate = { cfg_id: 16, target: { name: '厨师', source: 1 }, state: 1, working_job: 1,
        hire_costs: [{ tier_id: 1, hire_sec: 21600, wage: 0 }] };
    const employer = { max_staffs: 2, quotas: [{ job: 1, count: 0, max: 1 }], staffs: [] };
    const record = { employment_id: '9007199254740999', end_at: now - 1000, claimed_at: 0,
        claimable_rewards: [{ id: 1034, count: 15 }] };
    const replies = {
        employOverview: { employer_state: employer },
        candidates: { candidates: [candidate] },
        records: { records: [record] },
        hire: { results: [{ code: 0, source: 1, staff: { staff_id: 7, job: 1, cfg_id: 16, end_at: now + 21600000 } }] },
        claimWage: { employment_ids: [record.employment_id], wage: { id: 1034, count: 15 } },
    };
    const guard = {
        availableCoins: async () => 1000,
        async perform(request, run) {
            checks.push(request);
            const result = await run();
            assert.ok(Array.isArray(result.costs));
            return result;
        },
    };
    const user = { gid: 123 };
    const modules = {
        './catalog': {},
        './transport': {
            error: (code, msg) => Object.assign(new Error(msg), { code }),
            inScene: fn => fn(),
            rpc: async (key, payload, write) => {
                if (write) writes.push([key, payload]);
                return replies[key];
            },
        },
        '../json-db': {
            readJsonFileStrict: (file, fallback) => files.has(file) ? structuredClone(files.get(file)) : fallback(),
            writeJsonFileAtomic: (file, value) => files.set(file, structuredClone(value)),
        },
        '../../config/runtime-paths': { getDataFile: (...parts) => parts.join('/') },
        '../../gameConfig/restaurant/RestaurantFurniture.json': require('../src/gameConfig/restaurant/RestaurantFurniture.json'),
        'node:fs': require('node:fs'),
        'node:path': require('node:path'),
        '../../utils/network': { getUserState: () => user },
        '../../utils/utils': { log() {}, getServerTimeSec: () => Math.floor(now / 1000) },
        './state': { readSnapshot: async () => null },
    };
    const model = modules['./model'] = load('model', modules);
    modules['./study-targets'] = load('study-targets', modules);
    const work = { exists: true, employees: [], employ: { capacity: 2, slots: [{ role: 1, count: 0, max: 1 }] } };
    const restaurant = modules['./index'] = {
        async getRestaurantState(view) {
            assert.equal(view, 'work');
            return {
                ...work, candidates: replies.candidates.candidates.map(model.mapCandidate),
                employ: { ...work.employ, records: model.mapEmploymentRecords(replies.records) },
            };
        },
        operateRestaurant: load('actions', modules).operate,
    };
    const auto = modules['./auto-staff'] = load('auto-staff', modules);
    const manual = () => restaurant.operateRestaurant('hire', { staffCfgId: 16, optionId: 1, role: 1, source: 1 });
    return { writes, checks, config, guard, candidate, employer, replies, work, record, user, manual,
        hire: () => auto.autoHire(config, guard), claim: () => auto.autoClaimWage(guard) };
}

test('only an explicit zero NPC wage on an open selected shift is free; stale snapshot is not replayed', async () => {
    const h = fixture();
    assert.equal((await h.hire()).changed, true);
    await h.hire();
    assert.deepEqual(h.writes, [['hire', { targets: [{ source: 1, cfg_id: 16, tier_id: 1, job: 1 }] }]]);
    assert.equal(h.checks[0].amount, 0);
    assert.equal(h.checks[0].currency, 1034);
});

test('an unquoted tier cannot outrank or block an explicitly free employee', async () => {
    const h = fixture();
    const missing = { tier_id: 1, hire_sec: 21600 };
    // An omitted protobuf field can still inherit a zero from the message prototype.
    h.replies.candidates.candidates.unshift(
        { ...h.candidate, cfg_id: 14, hire_costs: [missing] },
        { ...h.candidate, cfg_id: 15, hire_costs: [Object.assign(Object.create({ wage: 0 }), missing)] },
    );
    assert.equal((await h.hire()).changed, true);
    assert.deepEqual(h.writes, [['hire', { targets: [{ source: 1, cfg_id: 16, tier_id: 1, job: 1 }] }]]);
    assert.equal(h.checks.length, 1);
});

test('no writes on incomplete, full, incompatible or changed offers and quotas', async () => {
    for (const change of [
        h => { h.config.restaurant_auto_hire = false; },
        h => { h.config.restaurant_hire_roles = [2]; },
        h => { h.config.restaurant_hire_hours = 12; },
        h => { h.work.employ.slots[0].count = 1; },
        h => { h.employer.quotas[0].count = 1; },
        h => { h.work.candidateError = 'offline'; },
        h => { h.candidate.target.source = 2; },
        h => { h.candidate.target.gid = 71; },
        h => { delete h.candidate.target.source; },
        h => { delete h.candidate.hire_costs[0].wage; },
        h => { h.candidate.hire_costs[0] = Object.create({ wage: 0 }, Object.getOwnPropertyDescriptors({ tier_id: 1, hire_sec: 21600 })); },
        h => { h.guard.perform = async (_, run) => { h.candidate.hire_costs[0].wage = 60; return run(); }; },
    ]) {
        const h = fixture();
        change(h);
        try { await h.hire(); } catch (e) { assert.match(e.message, /报价|名额|候选/); }
        assert.deepEqual(h.writes, [], String(change));
    }
});

test('paid hiring requires an exact manual food-coin receipt, the same account and both limits', async () => {
    const h = fixture();
    h.candidate.hire_costs[0].wage = 336;
    h.config.restaurant_hire_limit = 336;
    h.replies.hire.total_cost = { id: 1034, count: 336 };
    await h.hire();
    assert.equal(h.writes.length, 0);
    await h.manual();
    h.user.gid++;
    await h.hire();
    h.user.gid--;
    h.config.restaurant_hire_limit = 335;
    await h.hire();
    h.config.restaurant_hire_limit = 336;
    h.guard.availableCoins = async () => 300;
    await h.hire();
    assert.equal(h.writes.length, 1);
    h.guard.availableCoins = async () => 500;
    assert.equal((await h.hire()).changed, true);
    assert.equal(h.checks.at(-1).amount, 336);
    assert.equal(h.checks.at(-1).currency, 1034);
});

test('a later manual non-coin receipt invalidates the old price; automatic results never authorize spending', async () => {
    const h = fixture();
    h.candidate.hire_costs[0].wage = 50;
    h.config.restaurant_hire_limit = 50;
    h.replies.hire.total_cost = { id: 1034, count: 50 };
    await h.manual();
    h.candidate.hire_costs[0].wage = 49;
    await h.hire();
    assert.equal(h.writes.length, 1);
    h.candidate.hire_costs[0].wage = 50;
    h.replies.hire.total_cost = { id: 1036, count: 50 };
    await h.manual();
    await h.hire();
    assert.equal(h.writes.length, 2);
});

test('empty or conflicting hiring responses require manual review', async () => {
    for (const reply of [{}, { results: [{ code: 0 }] }, { results: [{ code: 0, source: 2, staff: { job: 1, cfg_id: 16 } }] }]) {
        const h = fixture();
        h.replies.hire = reply;
        await assert.rejects(h.hire, { outcomeUnknown: true });
    }
});

test('claim each ended unpaid record once and keep 64-bit employment IDs intact', async () => {
    const h = fixture();
    h.replies.records.records.push(h.record, { ...h.record, employment_id: '2', claimed_at: 12 },
        { ...h.record, employment_id: '3', end_at: Date.now() + 60000 },
        { ...h.record, employment_id: '4', claimable_rewards: [] });
    assert.equal((await h.claim()).changed, true);
    await h.claim();
    assert.deepEqual(h.writes, [['claimWage', { employment_ids: [h.record.employment_id] }]]);
    assert.equal(h.checks[0].key, 'wage:' + h.record.employment_id);
    assert.equal(h.checks[0].amount, 0);
});

test('do not infer wages from aggregate totals; reject mismatched receipts', async () => {
    const h = fixture();
    h.record.claimable_rewards = [];
    h.replies.records.pending_rewards = [{ id: 1034, count: 15 }];
    assert.equal((await h.claim()).changed, false);
    assert.equal(h.writes.length, 0);
    for (const fields of [{ employment_ids: ['42'] }, { wage: null }, { wage: { id: 1034, count: 1 } }]) {
        const x = fixture();
        Object.assign(x.replies.claimWage, fields);
        await assert.rejects(x.claim, { outcomeUnknown: true });
    }
});

test('a protected wage does not starve later payable records and a batch never submits twice', async () => {
    const h = fixture();
    h.replies.records.records.unshift({ ...h.record, employment_id: '123' });
    h.replies.records.records.push({ ...h.record, employment_id: '567' });
    const perform = h.guard.perform;
    h.guard.perform = (req, run) => req.key === 'wage:123' ? null : perform(req, run);
    assert.equal((await h.claim()).changed, true);
    assert.deepEqual(h.writes, [['claimWage', { employment_ids: ['9007199254740999'] }]]);
});
