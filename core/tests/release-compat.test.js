const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { readReleaseIpcVersion } = require('../src/services/release-compat.js');

test('readReleaseIpcVersion：node_modules 不存在时回退读取工作区 packages/session-contract', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-compat-'));
    try {
        const coreDir = path.join(root, 'core');
        const contractDir = path.join(root, 'packages/session-contract/dist');
        fs.mkdirSync(coreDir, { recursive: true });
        fs.mkdirSync(contractDir, { recursive: true });
        fs.writeFileSync(path.join(contractDir, 'constants.js'), 'exports.SESSION_IPC_VERSION = 7;\n');
        assert.equal(readReleaseIpcVersion(coreDir), 7);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('readReleaseIpcVersion：优先读取打包目录内的 node_modules', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-compat-'));
    try {
        const releaseDir = path.join(root, 'backend');
        const contractDir = path.join(releaseDir, 'node_modules/@qq-farm-bot/session-contract/dist');
        fs.mkdirSync(contractDir, { recursive: true });
        fs.writeFileSync(path.join(contractDir, 'constants.js'), 'exports.SESSION_IPC_VERSION = 3;\n');
        assert.equal(readReleaseIpcVersion(releaseDir), 3);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});