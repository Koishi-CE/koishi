---
"@koishi-ce/console": patch
"@koishi-ce/plugin-auth": patch
"@koishi-ce/plugin-console": patch
"@koishi-ce/plugin-sandbox": patch
---

控制台在异步握手后发送首屏数据。鉴权插件改用同源 HttpOnly Cookie 及哈希会话，按目标名称和权限默认拒绝访问。升级后需重新登录。沙盒文件和 Vite 开发资源要求管理员会话。
