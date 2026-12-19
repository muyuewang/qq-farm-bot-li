export {};
import type { ScanChannel } from './types';
/**
 * 官方手游助手客户端请求头（来自 2026-12-15 手游助手扫码 HAR）。
 * 二维码页与 syzs_oauth 回调都带这串完整 CEF UA，回调 Referer 为微信授权页。
 */
export declare const SYZS_CLIENT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) SYZSAppClient/6.10.7110.578 Safari/537.36";
/** 腾讯手游助手：当前默认且可用的扫码渠道，支持自动连回。 */
export declare const gameassistChannel: ScanChannel;
//# sourceMappingURL=gameassist.d.ts.map