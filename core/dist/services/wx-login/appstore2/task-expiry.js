"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scheduleUnrefTimer = scheduleUnrefTimer;
/**
 * 为应用宝2扫码任务安排不阻塞进程退出的到期清理定时器。
 * 任务完成、取消或被淘汰时必须由持有者 clearTimeout。
 */
function scheduleUnrefTimer(delayMs, callback) {
    const timer = setTimeout(callback, delayMs);
    if (typeof timer.unref === 'function')
        timer.unref();
    return timer;
}
module.exports = { scheduleUnrefTimer };
//# sourceMappingURL=task-expiry.js.map