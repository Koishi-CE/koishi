---
"@koishi-ce/utils": patch
"@koishi-ce/plugin-assets-local": patch
"@koishi-ce/plugin-server-temp": patch
---

加固 `assets-local` 与 `server-temp` 安全性：新增共享 SSRF 防护与重定向校验，升级上传签名为 HMAC-SHA256 防重放并要求配置 `secret`，限制 `file:` 本地路径白名单与符号链接边界，对非白名单静态资源降级为附件下载并附加安全响应头，同时增加体积、条目数与速率上限。
