/**
 * 为应用宝2扫码任务安排不阻塞进程退出的到期清理定时器。
 * 任务完成、取消或被淘汰时必须由持有者 clearTimeout。
 */
export declare function scheduleUnrefTimer(delayMs: number, callback: () => void): ReturnType<typeof setTimeout>;
//# sourceMappingURL=task-expiry.d.ts.map