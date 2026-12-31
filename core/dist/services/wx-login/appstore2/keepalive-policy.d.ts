export {};
export interface PreflightState {
    date: string;
    failuresToday: number;
    failures: number;
    lastAttemptAt: number;
    retryAt: number;
}
export interface PreflightGovernor {
    canAttempt: (accountId: string, now?: number) => boolean;
    recordAttempt: (accountId: string, now?: number) => void;
    recordSuccess: (accountId: string, now?: number) => void;
    recordFailure: (accountId: string, error: unknown, now?: number, remainingMs?: number) => PreflightState;
    snapshot: (accountId: string, now?: number) => PreflightState;
    resetAccount: (accountId: string) => void;
    reset: () => void;
}
//# sourceMappingURL=keepalive-policy.d.ts.map