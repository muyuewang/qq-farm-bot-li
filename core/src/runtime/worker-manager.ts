export {};
const { createScheduler } = require('../services/scheduler');
const { setAccountRuntimeState } = require('../services/account-runtime-state');

const { BackendChildTracker } = require('@qq-farm-bot/session-contract');
const { accountSessionKey, findAccountSession, listHostedSessions, stopHostedAccount } = require('../session/ipc');
const { getRuntimePaths } = require('../config/runtime-paths');
const path = require('node:path');

const DEFAULT_API_CALL_TIMEOUT_MS = 10000;
// 掉线后先用原 Code 把账号进程重启一次，试不动才发下线提醒交人工。
const DEFAULT_CODE_RETRY_DELAY_MS = 3000;
// 同一个 Code 在这个窗口内只试一次，避免网络抖动变成反复登录风暴。
const DEFAULT_CODE_RETRY_MIN_INTERVAL_MS = 600000;
// 好友现场天气需要逐个 Enter/Leave，单批最多 5 位好友；
// 好友列表只读缓存或拉一次名单，给的余量少一些。
const API_CALL_TIMEOUTS_MS: Record<string, number> = {
    rawProto: 70000,
    getDecorState: 40000,
    getPetShop: 40000,
    getPetDecor: 40000,
    equipSkin: 40000,
    buyShopGoods: 40000,
    getPetDiary: 90000,
    operatePetDiary: 180000,
    getPetDiaryRecords: 30000,
    getPetDiaryFriend: 30000,
    scanWeatherFriends: 60000,
    getWeatherFriends: 30000,
    clearRanchIllustratedNew: 40000,
    // 餐厅需要切换到 scene 3 并串行读取/恢复多个快照，默认 10 秒会在进入页面时直接超时。
    // 数值低于前端对应请求的超时时间，确保超时能以业务错误返回而不是让页面请求先被中断。
    getRestaurantState: 40000,
    operateRestaurant: 40000,
    getRestaurantCareer: 25000,
    getRestaurantBag: 25000,
    runRestaurantAutomation: 110000,
    // 锁定/解锁是面板写操作，需要排在自动化任务之后执行（内部还会先拉一次背包再发 LockItems/UnlockItems），
    // 与 useItem 同类：后台巡查占用互斥队列时默认超时会直接以 API Timeout 失败，前端只看到「锁定失败」。
    setItemsLocked: 40000,
};

interface WorkerManagerOptions {
    fork: any;
    WorkerThread: any;
    runtimeMode?: string;
    processRef: any;
    mainEntryPath: string;
    workerScriptPath: string;
    workers: Record<string, any>;
    globalLogs: any[];
    log: (tag: string, msg: string, extra?: any) => void;
    addAccountLog: (action: string, msg: string, accountId?: string, accountName?: string, extra?: any) => void;
    normalizeStatusForPanel: (data: any, accountId: string, accountName: string) => any;
    buildConfigSnapshotForAccount: (accountId: string) => any;
    getOfflineAutoDeleteMs: () => number;
    triggerOfflineReminder: (payload: any) => void;
    sendConfiguredPush?: (payload: any) => Promise<void> | void;
    addOrUpdateAccount: (acc: any) => any;
    deleteAccount: (id: string) => void;
    onStatusSync?: (accountId: string, status: any, accountName?: string) => void;
    onWorkerLog?: (entry: any, accountId: string, accountName?: string) => void;
    // 掉线自动重试的节拍，默认取上面的常量（单测里会压到毫秒级）。
    codeRetryDelayMs?: number;
    codeRetryMinIntervalMs?: number;
    /** 账号掉线（断开 / 被踢下线）时回调，供账号保活安排自动重登。 */
    onAccountOffline?: (accountId: string, accountName: string, reason: string) => void;
}

function createWorkerManager(options: WorkerManagerOptions) {
    const {
        fork,
        WorkerThread,
        runtimeMode = 'thread',
        processRef,
        mainEntryPath,
        workerScriptPath,
        workers,
        globalLogs,
        log,
        addAccountLog,
        normalizeStatusForPanel,
        buildConfigSnapshotForAccount,
        getOfflineAutoDeleteMs,
        triggerOfflineReminder,
        sendConfiguredPush,
        addOrUpdateAccount,
        deleteAccount,
        onStatusSync,
        onWorkerLog,
        codeRetryDelayMs = DEFAULT_CODE_RETRY_DELAY_MS,
        codeRetryMinIntervalMs = DEFAULT_CODE_RETRY_MIN_INTERVAL_MS,
        onAccountOffline,
    } = options;

    function notifyOffline(accountId: string, accountName: string, reason: string): void {
        if (typeof onAccountOffline !== 'function') return;
        try {
            onAccountOffline(accountId, accountName, reason);
        } catch {
            // 保活回调失败不能影响账号停止流程
        }
    }
    const managerScheduler = createScheduler('worker_manager');
    const useThreadRuntime = runtimeMode === 'thread' && !(processRef as any).pkg && typeof WorkerThread === 'function';
    // 每个账号记一次「用哪个 Code 试过重启、什么时候试的」。这里必须放在 manager 而不是 worker 上：
    // 重启会把 workers[accountId] 整个换成新对象，挂在 worker 上的标记跟着就没了。
    const codeRetryStates = new Map<string, { code: string; at: number }>();

    /**
     * 能不能拿原 Code 再试一次。只认「会话已经建立起来、之后被外侧拆掉」这一类掉线：
     * 握手阶段就被拒（400 / phase=connecting）说明 Code 本身无效，重发只会再吃一个 400；
     * 被别的终端踢掉走的是 account_kicked，重试等于和真人抢登录；
     * 心跳判死（heartbeat_timeout）也不试——这种掉线服务端已经把会话作废了，
     * 2026-10-22 三次实测全是拿原 Code 撞一个 400，等于白跑一轮还多占一次登录名额。
     */
    function shouldRetryWithStoredCode(accountId: string, account: any, phase: string, handshakeCode: number, source: string): boolean {
        if (phase !== 'online') return false;
        if (handshakeCode === 400) return false;
        if (source === 'heartbeat_timeout') return false;
        const code = String(account && account.code ? account.code : '');
        if (!code) return false;
        const rec = codeRetryStates.get(accountId);
        if (rec && rec.code === code && Date.now() - rec.at < codeRetryMinIntervalMs) return false;
        return true;
    }

    const managed = Boolean(processRef.env.FARM_SESSION_SOCKET);
    const tracker = managed && !useThreadRuntime ? new BackendChildTracker(path.join(getRuntimePaths().runtimeDir, 'backend-children.json')) : null;
    let shuttingDown = false;

    function createThreadWorker(account: any): any {
        const workerOptions: any = {
            workerData: {
                accountId: String(account.id || ''),
                channel: 'thread',
            },
        };
        // When running from source with tsx, configure worker to use tsx
        if (workerScriptPath.endsWith('.ts')) {
            workerOptions.execArgv = ['--require', 'tsx/cjs'];
        }
        const worker = new WorkerThread(workerScriptPath, workerOptions);
        worker.send = (payload: any) => worker.postMessage(payload);
        worker.kill = () => worker.terminate();
        return worker;
    }

    function createForkWorker(account: any): any {
        if ((processRef as any).pkg) {
            return fork(mainEntryPath, [], {
                execPath: processRef.execPath,
                stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
                env: { ...processRef.env, FARM_WORKER: '1', FARM_ACCOUNT_ID: String(account.id || '') },
            });
        }
        const forkOptions: any = {
            stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
            env: { ...processRef.env, FARM_ACCOUNT_ID: String(account.id || '') },
        };
        if (workerScriptPath.endsWith('.ts')) {
            forkOptions.execArgv = ['--require', 'tsx/cjs'];
        }
        return fork(workerScriptPath, [], forkOptions);
    }

    function createWorkerProcess(account: any): any {
        if (useThreadRuntime) return createThreadWorker(account);
        return createForkWorker(account);
    }

    function startWorker(account: any, sessionId?: string): boolean {
        if (shuttingDown) return false;
        if (!account || !account.id) return false;
        if (workers[account.id]) return false;

        log('系统', `正在启动账号: ${account.name}`, { accountId: String(account.id), accountName: account.name });

        let child: any = null;
        try {
            child = createWorkerProcess(account);
            tracker?.register(child.pid, 'account', String(account.id));
        } catch (err: any) {
            const reason = err && err.message ? err.message : String(err || 'unknown error');
            log('错误', `账号 ${account.name} 启动失败: ${reason}`, { accountId: String(account.id), accountName: account.name });
            addAccountLog('start_failed', `账号 ${account.name} 启动失败`, account.id, account.name, { reason });
            return false;
        }

        workers[account.id] = {
            process: child,
            accountKey: accountSessionKey(account),
            status: null,
            logs: [],
            requests: new Map(),
            reqId: 1,
            name: account.name,
            nick: account.nick || '',
            avatar: account.avatar || '',
            // 掉线自动重试用的是这份快照（原 Code），不是账本里可能已被改过的最新对象；
            // 真换了新 Code 会走 restartWorker→startWorker，引用自然跟着换新。
            accountRef: account,
            stopping: false,
            disconnectedSince: 0,
            autoDeleteTriggered: false,
            terminalHandled: false,
            wsError: null,
            startedAt: Date.now(),
            // 会话代号：每次启动 Worker 换一个新值，随 start 消息下发给 Worker。
            // 收获关联用它区分「这一代会话」和「上一代会话」——
            // 账号重启后，上一代排队的联动消息必须立刻作废。
            sessionEpoch: require('node:crypto').randomUUID(),
        };
        // 进程已拉起、还没连上游戏：面板显示「登录中」。这一步同时把上一轮残留的
        // offline / stopped 冲掉——掉线重登成功后必须靠确凿的启动事件回写，
        // 否则账本停在 offline，按钮却因 worker 存在显示「停止」，自相矛盾。
        setAccountRuntimeState(account.id, 'logging_in');

        const initialConfigSnapshot = buildConfigSnapshotForAccount(account.id);
        child.send({
            type: 'start',
            sessionEpoch: workers[account.id].sessionEpoch,
            config: {
                code: sessionId ? undefined : account.code,
                accountId: String(account.id), accountKey: accountSessionKey(account), sessionId,
                platform: account.platform,
                systemTimeZone: initialConfigSnapshot.systemTimeZone,
                systemServerUrl: initialConfigSnapshot.systemServerUrl,
                systemClientVersion: initialConfigSnapshot.systemClientVersion,
                systemWxClientVersion: initialConfigSnapshot.systemWxClientVersion,
                systemDeviceInfo: initialConfigSnapshot.systemDeviceInfo,
            },
        });
        child.send({ type: 'config_sync', config: initialConfigSnapshot });

        child.on('message', (msg: any) => {
            handleWorkerMessage(account.id, child, msg);
        });

        child.on('error', (err: any) => {
            log('系统', `账号 ${account.name} 子进程启动失败: ${err && err.message ? err.message : err}`, { accountId: String(account.id), accountName: account.name });
        });

        child.on('exit', (code: number, signal: string) => {
            tracker?.unregister(child.pid);
            const current = workers[account.id];
            if (!current || current.process !== child) return;
            const displayName = current.name || account.name;
            log('系统', `账号 ${displayName} 进程退出 (code=${code}, signal=${signal || 'none'})`, {
                accountId: String(account.id),
                accountName: displayName,
                runtimeMode: useThreadRuntime ? 'thread' : 'fork',
            });

            managerScheduler.clear(`force_kill_${account.id}`);
            managerScheduler.clear(`restart_fallback_${account.id}`);

            if (current && current.requests && current.requests.size > 0) {
                for (const [reqId, req] of current.requests.entries()) {
                    managerScheduler.clear(`api_timeout_${account.id}_${reqId}`);
                    try {
                        req.reject(new Error('Worker exited'));
                    } catch {}
                }
                current.requests.clear();
            }

            // 进程真的没了才落「已停止」。带 onlyFrom：掉线流程是先停进程再排重登，
            // 若这里无条件写 stopped，会把晚到的 relogin_waiting / offline 覆盖掉。
            // logging_in / running / stopping 之外的状态（等待重登、已掉线）保持原样。
            setAccountRuntimeState(account.id, 'stopped', { onlyFrom: ['logging_in', 'running', 'stopping'] });
            if (current && current.process === child) {
                delete workers[account.id];
            }
        });
        return true;
    }

    function stopWorker(accountId: string): void {
        const worker = workers[accountId];
        // 面板上的手动停止 / 删除账号都要作废待执行的原 Code 重试，
        // 否则 3 秒后会把用户刚停掉（甚至删掉）的账号又拉起来。
        managerScheduler.clear(`code_retry_${accountId}`);
        if (!worker) return;

        const proc = worker.process;
        worker.stopping = true;
        // 手动 / 自动停止都先进「停止中」；进程 exit 时再收尾成 stopped。
        // onlyFrom 保护：掉线重登流程也会 stopWorker，但那之后要写 relogin_waiting，
        // 这里只从运行态转 stopping，不能覆盖已经排好的重登等待。
        setAccountRuntimeState(accountId, 'stopping', { onlyFrom: ['logging_in', 'running'] });
        worker.process.send({ type: 'stop' });
        managerScheduler.setTimeoutTask(`force_kill_${accountId}`, 1000, () => {
            const current = workers[accountId];
            if (current && current.process === proc) {
                current.process.kill();
                delete workers[accountId];
            }
        });
    }

    // 先停止本实例的业务工作进程。只有面板显式停止账号才关闭游戏连接。
    function endWorker(worker: any, type: 'stop' | 'detach'): Promise<void> {
        worker.stopping = true;
        const child = worker.process;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { child.kill(); }, 2500);
            const onExit = () => { clearTimeout(timer); resolve(); };
            child.once('exit', onExit);
            if (child.exitCode != null || child.signalCode) { onExit(); return; }
            try { child.send({ type }); }
            catch (err) { if (child.connected !== false) { clearTimeout(timer); child.off('exit', onExit); reject(err); } }
        });
    }

    async function startAccountWorker(account: any) {
        if (!managed || workers[account.id]) return startWorker(account);
        const session = findAccountSession(await listHostedSessions(), account);
        return startWorker(account, session?.sessionId);
    }

    async function stopAccountWorker(account: any) {
        if (!managed) { stopWorker(account.id); return; }
        const worker = workers[account.id];
        const key = worker?.accountKey || accountSessionKey(account);
        if (worker) await endWorker(worker, 'stop');
        await stopHostedAccount(String(account.id), key);
    }

    async function detachAllWorkers() {
        shuttingDown = true;
        await Promise.all(Object.values(workers).map(worker => endWorker(worker, 'detach')));
    }

    function restartWorker(account: any): void | Promise<void> {
        if (managed && account) return stopAccountWorker(account).then(() => { startWorker(account); });
        if (!account) return;
        const accountId = account.id;
        const worker = workers[accountId];
        if (!worker) { startWorker(account); return; }
        const proc = worker.process;
        let started = false;
        const startOnce = () => {
            if (started) return;
            started = true;
            managerScheduler.clear(`restart_fallback_${accountId}`);
            const current = workers[accountId];
            if (!current) { startWorker(account); return; }
            if (current.process !== proc) return;
            delete workers[accountId];
            startWorker(account);
        };
        const killIfStale = () => {
            const current = workers[accountId];
            if (!current || current.process !== proc) return false;
            try {
                current.process.kill();
            } catch {}
            delete workers[accountId];
            return true;
        };
        if (typeof proc.exitCode === 'number' || proc.signalCode) {
            startOnce();
            return;
        }
        proc.once('exit', startOnce);
        stopWorker(accountId);
        managerScheduler.setTimeoutTask(`restart_fallback_${accountId}`, 1500, () => {
            if (started) return;
            killIfStale();
            startOnce();
        });
    }

    function errorFromWorkerPayload(payload: any): Error & { code?: string | number; errorMessage?: string } {
        if (!payload || typeof payload !== 'object') return new Error(String(payload || 'Worker API error'));
        const error: Error & { code?: string | number; errorMessage?: string } = new Error(String(payload.message || 'Worker API error'));
        if (payload.name) error.name = String(payload.name);
        if (payload.code !== undefined && payload.code !== null && payload.code !== '') error.code = payload.code;
        const protocolMessage = payload.errorMessage ?? payload.error_message;
        if (protocolMessage !== undefined && protocolMessage !== null) error.errorMessage = String(protocolMessage);
        return error;
    }

    function handleWorkerMessage(accountId: string, sourceProcess: any, msg: any): void {
        const worker = workers[accountId];
        if (!worker || worker.process !== sourceProcess) return;

        if (msg.type === 'status_sync') {
            worker.status = normalizeStatusForPanel(msg.data, accountId, worker.name);
            if (typeof onStatusSync === 'function') {
                onStatusSync(accountId, worker.status, worker.name);
            }

            const profile = msg.data && msg.data.status && typeof msg.data.status === 'object'
                ? msg.data.status
                : {};
            const accountUpdate: any = { id: accountId };
            let profileChanged = false;

            // 游戏 GID 与会话代号：收获关联（账号联动）要靠它们确认
            // 「这条联动消息确实来自当前这一代会话的本人」。
            // 两者都只在 Worker 真正连上游戏服后才拿到 liveGid，此时才写盘。
            const liveGid = String((profile && profile.gid) || '').trim();
            if (liveGid) {
                const knownGid = String(worker.gameGid || '').trim();
                if (knownGid !== liveGid) {
                    worker.gameGid = liveGid;
                    accountUpdate.gid = liveGid;
                    profileChanged = true;
                }
                const sessionEpoch = String(worker.sessionEpoch || '');
                const knownGeneration = String(worker.sessionGeneration || '');
                if (sessionEpoch && knownGeneration !== sessionEpoch) {
                    worker.sessionGeneration = sessionEpoch;
                    accountUpdate.sessionGeneration = sessionEpoch;
                    profileChanged = true;
                }
            }

            if (profile.name) {
                const newNick = String(profile.name).trim();
                if (newNick && newNick !== '未知' && newNick !== '未登录') {
                    if (worker.nick !== newNick) {
                        const oldNick = worker.nick;
                        worker.nick = newNick;
                        accountUpdate.nick = newNick;
                        profileChanged = true;
                        if (oldNick !== newNick) {
                            log('系统', `已同步账号昵称: ${oldNick || 'None'} -> ${newNick}`, { accountId, accountName: worker.name });
                        }
                    }
                }
            }

            const newAvatar = String(profile.avatarUrl || profile.avatar_url || '').trim();
            if (newAvatar && worker.avatar !== newAvatar) {
                worker.avatar = newAvatar;
                accountUpdate.avatar = newAvatar;
                profileChanged = true;
            }

            if (profileChanged) {
                addOrUpdateAccount(accountUpdate);
            }

            const connected = !!(msg.data && msg.data.connection && msg.data.connection.connected);
            if (connected) {
                // 游戏连接真正建立：账本写回「运行中」。这是唯一确凿的「已连上」事实，
                // 用它把启动时的 logging_in 和掉线后重登成功残留的 offline 冲掉。
                setAccountRuntimeState(accountId, 'running');
                worker.disconnectedSince = 0;
                worker.autoDeleteTriggered = false;
                worker.wsError = null;
            } else if (!worker.stopping) {
                const now = Date.now();
                if (!worker.disconnectedSince) worker.disconnectedSince = now;
                const offlineMs = now - worker.disconnectedSince;
                const autoDeleteMs = getOfflineAutoDeleteMs();
                if (!worker.autoDeleteTriggered && offlineMs >= autoDeleteMs) {
                    worker.autoDeleteTriggered = true;
                    const offlineMin = Math.floor(offlineMs / 60000);
                    log('系统', `账号 ${worker.name} 持续离线 ${offlineMin} 分钟，自动删除账号信息`);
                    triggerOfflineReminder({
                        accountId,
                        accountName: worker.name,
                        reason: 'offline_timeout',
                        offlineMs,
                    });
                    addAccountLog(
                        'offline_delete',
                        `账号 ${worker.name} 持续离线 ${offlineMin} 分钟，已自动删除`,
                        accountId,
                        worker.name,
                        { reason: 'offline_timeout', offlineMs },
                    );
                    stopWorker(accountId);
                    try {
                        deleteAccount(accountId);
                    } catch (e: any) {
                        log('错误', `删除离线账号失败: ${e.message}`);
                    }
                }
            }
        } else if (msg.type === 'log') {
            const logEntry = {
                ...msg.data,
                accountId,
                accountName: worker.name,
                ts: Date.now(),
                meta: msg.data && msg.data.meta ? msg.data.meta : {},
            };
            logEntry._searchText = `${logEntry.msg || ''} ${logEntry.tag || ''} ${JSON.stringify(logEntry.meta || {})}`.toLowerCase();
            worker.logs.push(logEntry);
            if (worker.logs.length > 1000) worker.logs.shift();
            globalLogs.push(logEntry);
            if (globalLogs.length > 1000) globalLogs.shift();
            if (typeof onWorkerLog === 'function') {
                onWorkerLog(logEntry, accountId, worker.name);
            }
        } else if (msg.type === 'error') {
            const workerError = errorFromWorkerPayload(msg.error);
            log('错误', `账号[${accountId}]进程报错: ${workerError.message}`, {
                accountId: String(accountId),
                accountName: worker.name,
                errorCode: workerError.code,
                errorName: workerError.name,
            });
        } else if (msg.type === 'ws_error') {
            const code = Number(msg.code) || 0;
            const message = msg.message || '';
            worker.wsError = { code, message, at: Date.now() };
            if (code === 400) {
                addAccountLog(
                    'ws_400',
                    `账号 ${worker.name} 登录失效，请更新 Code`,
                    accountId,
                    worker.name,
                );
            }
        } else if (msg.type === 'account_kicked') {
            if (worker.terminalHandled) return;
            worker.terminalHandled = true;
            const reason = msg.reason || '未知';
            const reasonCode = Number(msg.reasonCode) || 0;
            const diagnostics = msg.diagnostics || null;
            log('系统', `账号 ${worker.name} 被踢下线，已自动停止账号`, { accountId: String(accountId), accountName: worker.name, reasonCode, diagnostics });
            triggerOfflineReminder({
                accountId,
                accountName: worker.name,
                reason: `kickout:${reason}`,
                offlineMs: 0,
            });
            addAccountLog('kickout_stop', `账号 ${worker.name} 被踢下线，已自动停止`, accountId, worker.name, { reason, reasonCode, diagnostics });
            stopWorker(accountId);
            notifyOffline(accountId, worker.name, `kickout:${reason}`);
        } else if (msg.type === 'account_disconnected') {
            if (worker.terminalHandled) return;
            worker.terminalHandled = true;
            const source = String(msg.source || 'ws_close');
            const code = Number(msg.code) || 0;
            const reason = String(msg.reason || '连接已断开');
            const phase = String(msg.phase || 'unknown');
            if (worker.status?.connection) worker.status.connection.connected = false;
            if (worker.requests.size > 0) {
                for (const [reqId, req] of worker.requests.entries()) {
                    managerScheduler.clear(`api_timeout_${accountId}_${reqId}`);
                    try { req.reject(new Error('账号连接已断开')); } catch {}
                }
                worker.requests.clear();
            }
            // 先用原 Code 重启试一次，这一次不发下线提醒——提醒的语义是「需要人工」，
            // 真试不动了再走下面的老路径发。
            if (!worker.stopping && shouldRetryWithStoredCode(accountId, worker.accountRef, phase, code, source)) {
                const retryAccount = worker.accountRef;
                const retryCode = String(retryAccount.code || '');
                codeRetryStates.set(accountId, { code: retryCode, at: Date.now() });
                log('系统', `账号 ${worker.name} 连接已断开，先用原 Code 重启试一次 (source=${source}, code=${code}, phase=${phase})`, {
                    accountId: String(accountId),
                    accountName: worker.name,
                    source,
                    code,
                    phase,
                });
                addAccountLog(
                    'disconnect_retry',
                    `账号 ${worker.name} 连接已断开，先用原 Code 重启试一次`,
                    accountId,
                    worker.name,
                    { source, code, reason, phase },
                );
                stopWorker(accountId);
                managerScheduler.setTimeoutTask(`code_retry_${accountId}`, codeRetryDelayMs, () => {
                    if (workers[accountId]) return;
                    log('系统', `账号 ${worker.name} 用原 Code 重启`, { accountId: String(accountId), accountName: worker.name });
                    restartWorker(retryAccount);
                });
                return;
            }
            log('系统', `账号 ${worker.name} 连接已断开，已停止运行并等待 Helper 刷新 Code 或重新扫码`, {
                accountId: String(accountId),
                accountName: worker.name,
                source,
                disconnectCode: code,
                phase,
                reason,
                diagnostics: msg.diagnostics || null,
            });
            triggerOfflineReminder({
                accountId,
                accountName: worker.name,
                reason: `disconnect:${source}:${phase}:${code}`,
                offlineMs: 0,
            });
            addAccountLog(
                'disconnect_stop',
                `账号 ${worker.name} 连接已断开，已停止运行并等待 Helper 刷新 Code 或重新扫码`,
                accountId,
                worker.name,
                { source, disconnectCode: code, reason, phase, connectionId: Number(msg.connectionId) || 0, diagnostics: msg.diagnostics || null },
            );
            stopWorker(accountId);
            notifyOffline(accountId, worker.name, `disconnect:${source}:${phase}:${code}`);
        } else if (msg.type === 'api_response') {
            const { id, result, error } = msg;
            managerScheduler.clear(`api_timeout_${accountId}_${id}`);
            const req = worker.requests.get(id);
            if (req) {
                if (error) req.reject(errorFromWorkerPayload(error));
                else req.resolve(result);
                worker.requests.delete(id);
            }
        } else if (msg.type === 'ranch_friend_blacklist_add') {
            const gid = Number(msg.gid);
            if (!Number.isSafeInteger(gid) || gid <= 0) return;
            try {
                const { addRanchFriendToBlacklist } = require('../models/store');
                if (!addRanchFriendToBlacklist(accountId, gid)) return;
                worker.process.send({ type: 'config_sync', config: buildConfigSnapshotForAccount(accountId) });
                log('牧场', `${msg.friendName || `GID:${gid}`} 不是好友，已加入牧场黑名单`, {
                    accountId: String(accountId), accountName: worker.name, module: 'ranch', event: 'ranch_friend_blacklist', result: 'ok',
                });
            } catch (error: any) {
                log('牧场', `同步牧场黑名单失败：${error.message}`, {
                    accountId: String(accountId), accountName: worker.name, module: 'ranch', event: 'ranch_friend_blacklist', result: 'error',
                });
            }
        } else if (msg.type === 'friend_blacklist_add') {
            const gid = Number(msg.gid) || 0;
            if (gid > 0) {
                const { addFriendToBlacklist: addToBlacklist } = require('../models/store');
                addToBlacklist(accountId, gid);
                log('好友', `已将好友 ${msg.friendName || `GID:${gid}`} 加入黑名单`, {
                    accountId: String(accountId),
                    accountName: worker.name,
                    friendGid: gid,
                    friendName: msg.friendName,
                    reason: msg.reason,
                });
                const worker_process = workers[accountId];
                if (worker_process && worker_process.process) {
                    worker_process.process.send({ type: 'config_sync', config: buildConfigSnapshotForAccount(accountId) });
                }
            }
        } else if (msg.type === 'linked_harvest_ready' || msg.type === 'linked_harvest_actor') {
            try {
                require('../services/linked-harvest').relayLinkedHarvest(String(accountId), msg, workers,
                    (reason: string) => log('错误', `收获关联消息未转发（${msg?.type}）：${reason}`, {
                        accountId: String(accountId), accountName: worker.name,
                    }));
            } catch (error: any) {
                log('错误', `收获关联消息转发失败：${error?.message || error}`, { accountId: String(accountId), accountName: worker.name });
            }
        } else if (msg.type === 'known_friend_gids_sync') {
            const { setKnownFriendGids } = require('../models/store');
            const gids: number[] = Array.isArray(msg.gids)
                ? msg.gids.map(Number).filter((gid: number) => Number.isFinite(gid) && gid > 0)
                : [];
            const saved: number[] = setKnownFriendGids(accountId, gids);
            worker.process.send({
                type: 'config_sync',
                config: buildConfigSnapshotForAccount(accountId),
            });
            log('好友', `已同步并持久化 ${saved.length} 个好友 GID`, {
                accountId: String(accountId),
                accountName: worker.name,
                friendCount: saved.length,
            });
        } else if (msg.type === 'push_notify') {
            if (!Array.isArray(msg.candidates) || typeof sendConfiguredPush !== 'function') return;
            Promise.resolve(sendConfiguredPush({
                candidates: msg.candidates,
                accountId,
                accountName: worker.name,
            })).catch((e: any) => {
                log('错误', `事件提醒发送异常: ${e && e.message ? e.message : e}`);
            });
        } else if (msg.type === 'known_friend_gid_remove') {
            const { getKnownFriendGids, setKnownFriendGids } = require('../models/store');
            const gid: number = Number(msg.gid) || 0;
            if (gid > 0) {
                const current: number[] = getKnownFriendGids(accountId);
                setKnownFriendGids(accountId, current.filter((item: number) => Number(item) !== gid));
                worker.process.send({
                    type: 'config_sync',
                    config: buildConfigSnapshotForAccount(accountId),
                });
            }
        }
    }

    function callWorkerApi(accountId: string, method: string, ...args: any[]): Promise<any> {
        const worker = workers[accountId];
        if (!worker) return Promise.reject(new Error('账号未运行'));
        if (worker.stopping || worker.terminalHandled) return Promise.reject(new Error('账号已离线'));

        return new Promise((resolve, reject) => {
            const id = worker.reqId++;
            worker.requests.set(id, { resolve, reject });

            const timeoutMs = API_CALL_TIMEOUTS_MS[method] || DEFAULT_API_CALL_TIMEOUT_MS;
            managerScheduler.setTimeoutTask(`api_timeout_${accountId}_${id}`, timeoutMs, () => {
                if (worker.requests.has(id)) {
                    worker.requests.delete(id);
                    reject(new Error('API Timeout'));
                }
            });

            worker.process.send({ type: 'api_call', id, method, args });
        });
    }

    return {
        startWorker,
        stopWorker,
        restartWorker,
        callWorkerApi, startAccountWorker, stopAccountWorker, detachAllWorkers,
    };
}

module.exports = {
    createWorkerManager,
};
