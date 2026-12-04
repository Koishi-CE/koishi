---
"@koishi-ce/client": patch
"@koishi-ce/components": patch
"@koishi-ce/plugin-analytics": patch
"@koishi-ce/plugin-config": patch
"@koishi-ce/plugin-logger": patch
"@koishi-ce/plugin-market": patch
"@koishi-ce/plugin-notifier": patch
---

加固前端与市场插件安全性：为 `notifier` 节点属性与 `market` 外链/包名/版本 spec/endpoint 增加白名单校验，转义 `analytics` 图表 Tooltip 文本，移除 `<k-markdown unsafe>` 绕过 DOMPurify 的分支，加固 `chat-image` 协议与窗口打开参数，脱敏客户端调试日志并禁用 `logger` 的 OSC-8 超链接。
