"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.withRound = exports.currentRound = void 0;
exports.stopOnGatewayYield = stopOnGatewayYield;
exports.guard = guard;
exports.checkpoint = checkpoint;
const node_async_hooks_1 = require("node:async_hooks");
const storage = new node_async_hooks_1.AsyncLocalStorage();
const currentRound = () => storage.getStore();
exports.currentRound = currentRound;
const withRound = (context, run) => storage.run(context, run);
exports.withRound = withRound;
/** 网关明确表示请求尚未发出时，整轮让路，不把连接压力计为业务失败。 */
function stopOnGatewayYield(cause) {
    if (cause?.code === 'RESTAURANT_STOP' && (0, exports.currentRound)()?.reason)
        return true;
    const { isGatewayYieldError } = require('../../utils/low-priority-gate');
    if (cause?.outcomeUnknown || String(cause?.message).includes('stage=pending') || !isGatewayYieldError(cause))
        return false;
    const round = (0, exports.currentRound)();
    if (round && !round.reason)
        round.reason = '网关繁忙，餐厅自动化已让路';
    return true;
}
function guard(write = false) {
    const r = (0, exports.currentRound)();
    if (!r)
        return null;
    if (!r.reason) {
        if (!r.valid())
            r.reason = '配置、连接或任务优先级已变化';
        else if (Date.now() >= r.deadline || (write && r.writes >= r.auto.restaurant_max_actions)) {
            r.limitReached = true;
            r.reason = Date.now() >= r.deadline ? '已达到单轮时长上限' : '已达到单轮动作上限';
        }
    }
    return r.reason ? Object.assign(new Error(r.reason), { code: 'RESTAURANT_STOP' }) : null;
}
function checkpoint(write = false) {
    const blocked = guard(write);
    if (blocked)
        throw blocked;
}
//# sourceMappingURL=round.js.map