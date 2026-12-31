import type { DnsTarget } from './httpdns';
import type { CachedSession } from './session-cache';
/**
 * 应用宝2专用原生取码协议。
 *
 * 与旧 `wx-login/native-protocol.ts` 隔离：缓存命中的会话直接尝试短链取码，
 * 不触发 ManualAuth、不占登录预算；未命中时才按账号扣预算并建立新会话。
 * 业务层拒绝是确定结论，不得当作普通连接失败去重建会话。
 */
type ResolveTargetsFn = (kind: 'long' | 'short') => Promise<DnsTarget[]>;
type SocketTarget = {
    host: string;
    port: number;
};
type HybridTemp = {
    e: any;
    okm: Buffer;
    comp: Buffer;
};
type HybridRequest = {
    temp: HybridTemp;
    wire: Buffer;
};
type WpkgInt = number | bigint;
declare function encodeVarint(value: number | bigint): Buffer;
declare function decodeVarint(buffer: Buffer, offset: number): readonly [bigint, number];
declare function encodeFieldBytes(field: number, body: Buffer): Buffer;
declare function encodeFieldVarint(field: number, value: number | bigint): Buffer;
declare function decodeProtoFields(buffer: Buffer): Map<number, Buffer | bigint>;
declare function hmacSha256(key: Buffer, data: Buffer): Buffer;
declare function hkdfExpand(secret: Buffer, label: string, context: Buffer, size: number): Buffer;
declare function sealGcm(key: Buffer, iv: Buffer, seq: number, type: number, data: Buffer): Buffer;
declare function openGcm(key: Buffer, iv: Buffer, seq: number, type: number, data: Buffer): Buffer;
declare function sealBytes(key: Buffer, plain: Buffer, aad?: Buffer): Buffer;
declare function unsealBytes(key: Buffer, blob: Buffer, aad?: Buffer): Buffer;
declare function encodeRecord(type: number, body: Buffer): Buffer;
declare function decodeRecords(data: Buffer): Array<{
    type: number;
    body: Buffer;
}>;
declare function encodeHandshake(type: number, body: Buffer): Buffer;
declare function decodeHandshake(buffer: Buffer): {
    type: number;
    body: Buffer;
};
declare function lz4Literal(data: Buffer): Buffer;
declare function lz4Decompress(data: Buffer): Buffer;
declare function encodeWpkg(ints: Record<number, WpkgInt>, bytes: Record<number, Buffer>): Buffer;
declare function readWpkg(buffer: Buffer): number;
declare function encodeShort(cmd: number, seq: number, body: Buffer): Buffer;
declare function decodeShort(buffer: Buffer): {
    cmd: number;
    seq: number;
    body: Buffer;
};
declare function buildPskClientHello(ticket: Buffer, timestamp: number): Buffer;
declare function buildManualRequest(buffer: string, app: Buffer): {
    req: Buffer;
    device: Buffer;
    host: Buffer;
};
declare function buildHybridRequest(plain: Buffer): HybridRequest;
declare function parseManualAuthResponse(body: Buffer, temp: HybridTemp): {
    sendKey: Buffer;
    recvKey: Buffer;
    f9: Buffer;
    uin: bigint;
};
/** 纯解析：解析 wx.login 的 JSLoginResponse；业务拒绝优先于响应中的 code。 */
export declare function parseLoginCodeResponse(plain: Buffer): string | null;
declare function buildJsPlain(uin: bigint, appId: string, host: Buffer): Buffer;
declare function buildCodeEnvelope(session: CachedSession, plain: Buffer): Buffer;
declare function isBusinessRejection(error: unknown): boolean;
declare function tryShortTargets(session: CachedSession, appId: string, options?: {
    resolveTargets?: ResolveTargetsFn;
    requestOnSession?: (session: CachedSession, appId: string, target: SocketTarget) => Promise<string>;
}): Promise<string>;
export interface NativeWxLoginOptions {
    accountId?: string;
}
export interface NativeProtocolCache {
    sessionCacheKey: (loginBuffer: string, appId: string) => string;
    getCachedSession: (key: string, now?: number, ttlMs?: number) => CachedSession | null;
    setCachedSession: (key: string, session: CachedSession, now?: number) => void;
    invalidateCachedSession: (key: string) => void;
}
export interface NativeProtocolBudget {
    readonly windowMs: number;
    take: (accountId: string, now?: number) => {
        allowed: boolean;
        used: number;
        retryAfterMs: number;
    };
}
export interface NativeProtocolDependencies {
    resolveTargets: ResolveTargetsFn;
    establishSession: (loginBuffer: string) => Promise<CachedSession>;
    requestCodeOnSession: (session: CachedSession, appId: string) => Promise<string>;
    budget: NativeProtocolBudget;
    cache: NativeProtocolCache;
    now: () => number;
}
export type GetNativeWxLoginCode = (loginBuffer: string, appId: string, options?: NativeWxLoginOptions) => Promise<string>;
export declare function createNativeWxLoginGetter(overrides?: Partial<NativeProtocolDependencies>): GetNativeWxLoginCode;
/** 应用宝2生产入口。stage 3 的扫码取码与 stage 5 的后台换码都只调用这里。 */
export declare const getNativeWxLoginCode: GetNativeWxLoginCode;
/**
 * 仅用于离线单测的协议构件。生产代码不得依赖该对象。
 */
export declare const __test: {
    encodeVarint: typeof encodeVarint;
    decodeVarint: typeof decodeVarint;
    encodeFieldBytes: typeof encodeFieldBytes;
    encodeFieldVarint: typeof encodeFieldVarint;
    decodeProtoFields: typeof decodeProtoFields;
    hmacSha256: typeof hmacSha256;
    hkdfExpand: typeof hkdfExpand;
    sealGcm: typeof sealGcm;
    openGcm: typeof openGcm;
    sealBytes: typeof sealBytes;
    unsealBytes: typeof unsealBytes;
    encodeRecord: typeof encodeRecord;
    decodeRecords: typeof decodeRecords;
    encodeHandshake: typeof encodeHandshake;
    decodeHandshake: typeof decodeHandshake;
    lz4Literal: typeof lz4Literal;
    lz4Decompress: typeof lz4Decompress;
    encodeWpkg: typeof encodeWpkg;
    readWpkg: typeof readWpkg;
    encodeShort: typeof encodeShort;
    decodeShort: typeof decodeShort;
    buildManualRequest: typeof buildManualRequest;
    buildHybridRequest: typeof buildHybridRequest;
    parseManualAuthResponse: typeof parseManualAuthResponse;
    buildJsPlain: typeof buildJsPlain;
    buildCodeEnvelope: typeof buildCodeEnvelope;
    buildPskClientHello: typeof buildPskClientHello;
    tryShortTargets: typeof tryShortTargets;
    isBusinessRejection: typeof isBusinessRejection;
};
export {};
//# sourceMappingURL=native-protocol.d.ts.map