"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * 本地 Worker 的收获关联有效性判断。
 *
 * 每次启动 Worker 都会换一个新的 sessionEpoch，master 侧把它镜像成账号的
 * sessionGeneration。这里只适配本地形状，不改变调用方的安全边界。
 */
function isCurrentWorker(worker, account) {
    if (!worker || worker.stopping || typeof worker.process?.send !== 'function'
        || !account || account.autoLogin === false)
        return false;
    const workerGeneration = String(worker.sessionGeneration || '');
    const accountGeneration = String(account.sessionGeneration || '');
    if (workerGeneration && accountGeneration && workerGeneration !== accountGeneration)
        return false;
    return worker.status?.connection?.connected === true;
}
function getWorker(workers, accountId) {
    return Object.hasOwn(workers, accountId) ? workers[accountId] : null;
}
module.exports = { isCurrentWorker, getWorker };
//# sourceMappingURL=linked-account-worker.js.map