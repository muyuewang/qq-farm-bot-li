"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * 农场模块 - barrel re-export
 */
const api = require('./api');
const landAnalysis = require('./land-analysis');
const planting = require('./planting');
const scheduler = require('./scheduler');
const stealers = require('./stealers');
module.exports = {
    // 从 api.js
    checkFarm: scheduler.checkFarm,
    startFarmCheckLoop: scheduler.startFarmCheckLoop,
    stopFarmCheckLoop: scheduler.stopFarmCheckLoop,
    refreshFarmCheckLoop: scheduler.refreshFarmCheckLoop,
    getCurrentPhase: landAnalysis.getCurrentPhase,
    buildLandDetail: landAnalysis.buildLandDetail,
    getPlantStatusFlags: landAnalysis.getPlantStatusFlags,
    getPlantMutantConfigIds: landAnalysis.getPlantMutantConfigIds,
    getPlantInteractionEffects: landAnalysis.getPlantInteractionEffects,
    setOperationLimitsCallback: api.setOperationLimitsCallback,
    getAllLands: api.getAllLands,
    getLandsDetail: planting.getLandsDetail,
    getAvailableSeeds: planting.getAvailableSeeds,
    purchaseSeed: planting.purchaseSeed,
    runFarmOperation: scheduler.runFarmOperation,
    runFertilizerByConfig: planting.runFertilizerByConfig,
    fertilizeOwnLand: planting.fertilizeOwnLand,
    fertilizeAllOwnLands: require('./fertilize-all').fertilizeAllOwnLands,
    buildLandMap: landAnalysis.buildLandMap,
    buildSlaveToMasterMap: landAnalysis.buildSlaveToMasterMap,
    getDisplayLandContext: landAnalysis.getDisplayLandContext,
    isOccupiedSlaveLand: landAnalysis.isOccupiedSlaveLand,
    // 偷菜人解析（联动收获的安全闸门）
    parseStealerGids: stealers.parseStealerGids,
    hasStealer: stealers.hasStealer,
};
//# sourceMappingURL=index.js.map