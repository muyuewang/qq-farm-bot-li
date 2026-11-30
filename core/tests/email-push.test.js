const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// store 的路径在 require 时按 FARM_DATA_DIR 定型，所以必须在加载前设好，
// 否则测试会写到真实 data/ 里。
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtp-push-'));
process.env.FARM_DATA_DIR = dataDir;

const { normalizeRecipients } = require('../dist/services/email-push');

test('收件人解析支持多种分隔符、去重与非法地址过滤', () => {
    assert.deepEqual(
        normalizeRecipients('a@qq.com，b@x.com; c@y.cn  d@z.org'),
        ['a@qq.com', 'b@x.com', 'c@y.cn', 'd@z.org'],
    );
    // 大小写不同视为同一地址，只留第一个。
    assert.deepEqual(normalizeRecipients('A@QQ.COM,a@qq.com'), ['A@QQ.COM']);
    // 没有 @ 或没有点分域名的一律丢掉，避免把昵称当地址发出去。
    assert.deepEqual(normalizeRecipients('not-an-email @qq.com a@b'), []);
    assert.deepEqual(normalizeRecipients('   '), []);
    assert.deepEqual(normalizeRecipients(undefined), []);
});

test('收件人最多 20 个，超出的截断', () => {
    const list = Array.from({ length: 30 }, (_, i) => `u${i}@qq.com`).join(',');
    const parsed = normalizeRecipients(list);
    assert.equal(parsed.length, 20);
    assert.equal(parsed[0], 'u0@qq.com');
    assert.equal(parsed[19], 'u19@qq.com');
});

test('email 渠道按 endpoint 判定是否已配置', () => {
    const { PUSHOO_CHANNELS, isPushChannelConfigured } = require('../dist/config/push-channels');
    assert.equal(PUSHOO_CHANNELS.has('email'), true);
    assert.equal(isPushChannelConfigured({ channel: 'email', endpoint: 'a@qq.com', token: '', secret: '', enabled: true }), true);
    // 只有 token 不算：邮箱渠道没有 token 这回事。
    assert.equal(isPushChannelConfigured({ channel: 'email', endpoint: '', token: 'abc', secret: '', enabled: true }), false);
    assert.equal(isPushChannelConfigured({ channel: 'webhook', endpoint: 'http://x', token: '', secret: '', enabled: true }), true);
});

test('缺收件邮箱时给的是邮箱口径的提示，不是「需要填写 Token」', () => {
    const { pushChannelError } = require('../dist/services/push');
    const missing = pushChannelError({ channel: 'email', endpoint: '', token: '', secret: '', enabled: true }, true);
    assert.equal(missing, '邮箱渠道需要填写接收邮箱');
    const ready = pushChannelError({ channel: 'email', endpoint: 'a@qq.com', token: '', secret: '', enabled: true }, true);
    assert.equal(ready, '');
});

test('SMTP 配置读写：越界端口回退、留空字段保留、跨次读取一致', () => {
    const store = require('../dist/models/store');
    const initial = store.getSmtp();
    // 默认不内置任何凭据。
    assert.equal(initial.user, '');
    assert.equal(initial.pass, '');
    assert.equal(initial.port, 465);
    assert.equal(initial.fromName, 'QQ农场 Bot');

    const saved = store.setSmtp({
        host: 'smtp.163.com', port: 587, secure: false, user: 'bot@163.com', pass: 'pw-from-authcode', fromName: '农场',
    });
    assert.deepEqual(saved, {
        host: 'smtp.163.com', port: 587, secure: false, user: 'bot@163.com', pass: 'pw-from-authcode', fromName: '农场',
    });

    // 端口越界要回退，不能把 70000 存进去把连接打死。
    assert.equal(store.setSmtp({ port: 70000 }).port, 465);
    // 只改 fromName 时，host/user/pass 必须原样保留。
    const renamed = store.setSmtp({ fromName: '改名后' });
    assert.equal(renamed.host, 'smtp.163.com');
    assert.equal(renamed.user, 'bot@163.com');
    assert.equal(renamed.pass, 'pw-from-authcode');

    // 落盘字段名是 smtp，且真的写进去了。
    const doc = JSON.parse(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'));
    assert.equal(doc.smtp.host, 'smtp.163.com');
    assert.equal(doc.smtp.fromName, '改名后');
});

test('发信前置校验：缺收件人/标题/正文都在建连之前就报错', async () => {
    const { sendEmailMessage } = require('../dist/services/email-push');
    await assert.rejects(() => sendEmailMessage({ to: '', subject: 'a', text: 'b' }), /接收邮箱/);
    await assert.rejects(() => sendEmailMessage({ to: 'a@qq.com', subject: '', text: 'b' }), /标题/);
    await assert.rejects(() => sendEmailMessage({ to: 'a@qq.com', subject: 'a', text: '  ' }), /内容/);
});

test('没配发件邮箱时给出可操作的提示，而不是底层的认证失败', async () => {
    const store = require('../dist/models/store');
    store.setSmtp({ host: 'smtp.qq.com', user: '', pass: '' });
    const { sendEmailMessage } = require('../dist/services/email-push');
    await assert.rejects(
        () => sendEmailMessage({ to: 'a@qq.com', subject: '测试', text: '正文' }),
        /还没有配置发件邮箱.*邮件服务（SMTP）/,
    );
});

test.after(() => {
    try {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
    catch {}
});
