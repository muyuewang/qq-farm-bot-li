export {};
export interface ParsedGameSettings {
    server: string;
    bundleVers: Record<string, string>;
    remoteBundles: Array<{
        name: string;
        version: string;
    }>;
}
export interface PublicDetectedSource {
    id: 'qq' | 'wx';
    platform: 'qq' | 'wx';
    label: string;
    clientVersion: string;
    packageVersion?: string;
    settingsFile: string;
    detectedAtMs: number;
    cdnServer: string;
    bundleVers: Record<string, string>;
}
export interface SyncSummary {
    configsUpdated: number;
    updatedConfigFiles: string[];
    addedItems: number;
    addedPlants: number;
    addedIllustrated: number;
    addedMutants: number;
    addedItemNames: string[];
    imagesChecked: number;
    imagesAdded: number;
    imagesUpdated: number;
    imagesSkipped: number;
    imagesFailed: number;
    mutantImagesAdded: number;
    mutantImagesUpdated: number;
    mutantImagesSkipped: number;
    unmappedCount: number;
    reloadedWorkers: number;
    totalWorkers: number;
}
export interface PersistedSyncState {
    syncedAt: number;
    sourceId: 'qq' | 'wx' | 'settings';
    sourceLabel: string;
    clientVersion: string;
    cdnServer: string;
    bundleVers: Record<string, string>;
    assetUrls?: Record<string, string>;
    summary: SyncSummary;
}
export interface SyncJobSnapshot {
    id: string;
    status: 'running' | 'succeeded' | 'failed';
    phase: string;
    progress: {
        current: number;
        total: number;
    };
    startedAt: number;
    finishedAt: number | null;
    error: string;
    summary: SyncSummary | null;
    recentLogs: string[];
}
export interface SyncHooks {
    reloadAllGameConfigs?: () => Promise<{
        reloadedWorkers: number;
        totalWorkers: number;
    }>;
}
//# sourceMappingURL=game-resource-sync.d.ts.map