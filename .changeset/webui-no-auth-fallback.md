---
"@koishi-ce/plugin-admin": patch
"@koishi-ce/plugin-analytics": patch
"@koishi-ce/plugin-commands": patch
"@koishi-ce/plugin-config": patch
"@koishi-ce/plugin-console": patch
"@koishi-ce/plugin-dataview": patch
"@koishi-ce/plugin-explorer": patch
"@koishi-ce/plugin-insight": patch
"@koishi-ce/plugin-locales": patch
"@koishi-ce/plugin-logger": patch
"@koishi-ce/plugin-market": patch
"@koishi-ce/plugin-notifier": patch
"@koishi-ce/plugin-sandbox": patch
"@koishi-ce/plugin-status": patch
---

恢复未启用 `auth` 插件时的控制台传统默认放行语义：移除非 `auth` 管理插件多余的 `requireAuth: true` 约束，并修复 `config`、`sandbox`、`admin` 与 `console`（devMode）在未加载 `auth` 时的硬拦截问题；启用 `auth` 插件后原有权限分级与拦截边界保持不变。
