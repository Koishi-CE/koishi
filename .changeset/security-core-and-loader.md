---
"@koishi-ce/core": patch
"@koishi-ce/loader": patch
"@koishi-ce/registry": patch
"@koishi-ce/utils": patch
---

加固核心包安全性：以安全表达式求值器替代配置插值 `new Function`/`eval`，为本地包解析补充路径穿越校验，收紧无用户会话时的权限 Fail-Closed 策略，限制指令插值嵌套深度与次数，防范命令选项与环境变量字典的原型污染，并收紧社区插件正则与 `createMatch` 字面转义。
