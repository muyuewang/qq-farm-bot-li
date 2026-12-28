export {};

/**
 * 每日零点错峰。
 *
 * 每天 00:00 所有账号的好友次数、牧场互动次数、每日礼包/任务会在同一时刻重置；
 * 8 个账号同时开跑会让同一条长连接在几十秒内打满请求峰值，心跳回包被网关积压，
 * 连续漏 5 次就会掉线。这里按账号派生一个固定的 0~9.5 分钟偏移（30 秒一档，
 * 同一账号每天偏移一致），让新一天的自动任务依次启动，而不是在零点一起爆发。
 */

const { CONFIG } = require('../config/config');

const DAILY_STAGGER_SLOTS = 20;
const DAILY_STAGGER_SLOT_MS = 30 * 1000;
const DAILY_STAGGER_WINDOW_MS = DAILY_STAGGER_SLOTS * DAILY_STAGGER_SLOT_MS;

const timeFormatters: Map<string, Intl.DateTimeFormat> = new Map();

function hashAccountId(accountId: string): number {
    let hash = 5381;
    for (let i = 0; i < accountId.length; i++) hash = ((hash * 33) ^ accountId.charCodeAt(i)) >>> 0;
    return hash;
}

/** 账号在零点错峰窗口里的固定偏移（毫秒）；无法识别的空账号不延迟。 */
function getDailyStaggerOffsetMs(accountId: unknown): number {
    const raw = String(accountId ?? '').trim();
    if (!raw) return 0;
    if (/^\d+$/.test(raw)) {
        const numeric = Number(raw);
        if (Number.isSafeInteger(numeric)) return (numeric % DAILY_STAGGER_SLOTS) * DAILY_STAGGER_SLOT_MS;
    }
    return (hashAccountId(raw) % DAILY_STAGGER_SLOTS) * DAILY_STAGGER_SLOT_MS;
}

function getTimeFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = timeFormatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        });
        timeFormatters.set(timeZone, formatter);
    }
    return formatter;
}

/** 按配置时区计算「当天已过去多少毫秒」，不依赖机器本地时区。 */
function getLocalMsSinceMidnight(nowMs: number = Date.now(), timeZone: string = CONFIG.timeZone): number {
    const parts: Record<string, string> = {};
    for (const part of getTimeFormatter(timeZone).formatToParts(new Date(nowMs))) {
        if (part.type !== 'literal') parts[part.type] = part.value;
    }
    const hour = Number(parts.hour) || 0;
    const minute = Number(parts.minute) || 0;
    const second = Number(parts.second) || 0;
    const ms = ((nowMs % 1000) + 1000) % 1000;
    return ((hour * 60 + minute) * 60 + second) * 1000 + ms;
}

/** 本账号当天错峰窗口结束的时间戳（零点 + 账号偏移）；不在零点附近时也返回当天的已过期时间。 */
function getDailyStaggerUntilMs(accountId: unknown, nowMs: number = Date.now(), timeZone: string = CONFIG.timeZone): number {
    const offsetMs = getDailyStaggerOffsetMs(accountId);
    if (offsetMs <= 0) return 0;
    const elapsedMs = getLocalMsSinceMidnight(nowMs, timeZone);
    return Math.floor(nowMs - elapsedMs) + offsetMs;
}

/** 当前是否仍在零点错峰窗口内。 */
function isInDailyStaggerWindow(accountId: unknown, nowMs: number = Date.now(), timeZone: string = CONFIG.timeZone): boolean {
    const untilMs = getDailyStaggerUntilMs(accountId, nowMs, timeZone);
    return untilMs > nowMs;
}

function formatStaggerDuration(ms: number): string {
    const totalSeconds = Math.max(0, Math.round(Number(ms) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes <= 0) return `${seconds}秒`;
    if (seconds <= 0) return `${minutes}分钟`;
    return `${minutes}分${seconds}秒`;
}

module.exports = {
    DAILY_STAGGER_SLOTS,
    DAILY_STAGGER_SLOT_MS,
    DAILY_STAGGER_WINDOW_MS,
    getDailyStaggerOffsetMs,
    getLocalMsSinceMidnight,
    getDailyStaggerUntilMs,
    isInDailyStaggerWindow,
    formatStaggerDuration,
};