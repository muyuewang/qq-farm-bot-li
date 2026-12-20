const assert = require('node:assert/strict');
const net = require('node:net');
const test = require('node:test');

const { wsOpenPing } = require('../dist/services/wx-login/channels/ws');

function listen(server) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
}

function serverPongFrame(payload) {
    const body = Buffer.from(payload || 'this is a pong from me');
    assert.ok(body.length < 126);
    return Buffer.concat([Buffer.from([0x8a, body.length]), body]);
}

function createFakeSubscribeServer() {
    const sockets = new Set();
    let pings = 0;
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
        let handshakeDone = false;
        let buffer = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!handshakeDone) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) return;
                handshakeDone = true;
                buffer = buffer.subarray(end + 4);
                socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
            }
            for (;;) {
                if (buffer.length < 2) return;
                const opcode = buffer[0] & 0x0f;
                const masked = Boolean(buffer[1] & 0x80);
                let length = buffer[1] & 0x7f;
                let offset = 2;
                if (length === 126) {
                    if (buffer.length < 4) return;
                    length = buffer.readUInt16BE(2);
                    offset = 4;
                }
                else if (length === 127) {
                    if (buffer.length < 10) return;
                    length = buffer.readUInt32BE(6);
                    offset = 10;
                }
                if (masked) offset += 4;
                if (buffer.length < offset + length) return;
                buffer = buffer.subarray(offset + length);
                if (opcode === 0x9) {
                    pings += 1;
                    socket.write(serverPongFrame());
                }
            }
        });
    });
    return {
        server,
        pings: () => pings,
        close: () => new Promise(resolve => {
            for (const socket of sockets) socket.destroy();
            server.close(() => resolve());
        }),
    };
}

test('wsOpenPing：握手后保持常驻连接并支持复用 PING', async () => {
    const fake = createFakeSubscribeServer();
    const port = await listen(fake.server);
    let session = null;
    try {
        session = await wsOpenPing(
            `ws://127.0.0.1:${port}/pcyyb/subscribe`,
            JSON.stringify({ guid: 'abc', type: 2 }),
            1000,
        );
        assert.equal(session.alive(), true);
        assert.equal(fake.pings(), 1);
        await session.ping(1000);
        assert.equal(fake.pings(), 2);
        assert.equal(session.alive(), true);
        session.close();
        assert.equal(session.alive(), false);
    }
    finally {
        session?.close();
        await fake.close();
    }
});

test('wsOpenPing：建连/握手阶段也受总超时约束', async () => {
    const sockets = new Set();
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
        // 接受 TCP 连接但永不回 101，模拟网关卡住。
    });
    const port = await listen(server);
    const startedAt = Date.now();
    try {
        await assert.rejects(
            () => wsOpenPing(`ws://127.0.0.1:${port}/pcyyb/subscribe`, '{}', 150),
            /open timed out/i,
        );
        const elapsed = Date.now() - startedAt;
        assert.ok(elapsed >= 100, `应等待设定的超时时间，实际 ${elapsed}ms`);
        assert.ok(elapsed < 1500, `不应等到系统连接超时，实际 ${elapsed}ms`);
    }
    finally {
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => server.close(() => resolve()));
    }
});