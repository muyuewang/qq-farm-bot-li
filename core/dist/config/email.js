"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * 邮箱推送的发信方默认值。
 * 实际生效的配置以面板「系统设置 → 邮件服务（SMTP）」里保存的为准，
 * 这里的值只作为回退：可用 BOT_SMTP_* 环境变量覆盖，默认不内置任何凭据。
 */
const EMAIL_SMTP = {
    host: process.env.BOT_SMTP_HOST || 'smtp.qq.com',
    port: Number.parseInt(process.env.BOT_SMTP_PORT || '465', 10),
    secure: String(process.env.BOT_SMTP_SECURE || 'true') !== 'false',
    user: process.env.BOT_SMTP_USER || '',
    pass: process.env.BOT_SMTP_PASS || '',
    fromName: process.env.BOT_SMTP_FROM_NAME || 'QQ农场 Bot',
};
module.exports = { EMAIL_SMTP };
//# sourceMappingURL=email.js.map