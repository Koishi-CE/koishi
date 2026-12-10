# @koishi-ce/plugin-notifier

## 1.0.6

### Patch Changes

- d66f60f: 恢复未启用 `auth` 插件时的控制台传统默认放行语义：移除非 `auth` 管理插件多余的 `requireAuth: true` 约束，并修复 `config`、`sandbox`、`admin` 与 `console`（devMode）在未加载 `auth` 时的硬拦截问题；启用 `auth` 插件后原有权限分级与拦截边界保持不变。
- d66f60f: 加固前端与市场插件安全性：为 `notifier` 节点属性与 `market` 外链/包名/版本 spec/endpoint 增加白名单校验，转义 `analytics` 图表 Tooltip 文本，移除 `<k-markdown unsafe>` 绕过 DOMPurify 的分支，加固 `chat-image` 协议与窗口打开参数，脱敏客户端调试日志并禁用 `logger` 的 OSC-8 超链接。
- Updated dependencies [d66f60f]
    - @koishi-ce/plugin-console@1.4.10
    - @koishi-ce/koishi@1.0.23

## 1.0.5

### Patch Changes

- 10a6699: 加固控制台管理接口与数据推送的权限校验，保护认证数据库和配置，限制沙盒操作，并在管理员密码或用户权限变更后吊销会话。
- Updated dependencies [10a6699]
    - @koishi-ce/console@1.1.4
    - @koishi-ce/plugin-console@1.4.9

## 1.0.4

### Patch Changes

- 2010c39: 实时吊销控制台会话，为登录增加来源和账号限流、密码哈希并发限制及可信代理配置，并校验 WebSocket 来源。通知按钮、指令解析、插件拓扑和运行环境信息要求管理员权限，运行状态要求登录。
- Updated dependencies [2010c39]
    - @koishi-ce/console@1.1.2
    - @koishi-ce/plugin-console@1.4.6

## 1.0.3

### Patch Changes

- e9258a1: 验证 npm OIDC 信任配置：本批 27 个包的 latest 仍是 OIDC 上线前由本机人工发布的，从未经 CI 走过可信发布，它们的信任配置也就从未被验证过。npm 规定新建的信任配置必须在 2 天内完成首次成功发布，否则失效且不可编辑——所以「提前配好」没有意义，只能配一批、马上发一批。

    本补丁的唯一目的，是让这批包各完成一次经 CI 的成功发布以验证配置（验证后长期有效），**无功能变更**。

    不在本批的两个例外（按仓库约束不动，其信任配置留待它们真正发版的批次再验证）：
    - shim 四包：`@koishi-ce/koishi-shim`、`@koishi-ce/console-shim`、`@koishi-ce/client-shim`、`@koishi-ce/components-shim`（changesets ignore，版本冻结跟随上游线）
    - vendored 三包：`@koishi-ce/plugin-http`、`@koishi-ce/plugin-proxy-agent`、`@koishi-ce/plugin-server`（预编译产物包，不走 tsdown）
- Updated dependencies [e9258a1]
    - @koishi-ce/console@1.1.1
    - @koishi-ce/plugin-console@1.4.4
    - @koishi-ce/koishi@1.0.20

## 1.0.2

### Patch Changes

- e537fa2: fallow 审计收敛：断掉 core 最后一处循环依赖并收敛重复代码样板（1024 → 357 行）。
    - core：runtime.ts 的 `Service.setup` 经新增的 context 工厂槽（`context/factory.ts`）创建 root Context，消除 context/index.ts ↔ runtime.ts 模块环，公共 API 不变。
    - console（核心包）：新增 `clientEntry` 导出——插件向控制台注册前端产物的三环境路径样板（KOISHI_BASE 部署 / browser 构建 / 本地 dev-prod），各 webui 插件入口的三分支复制统一改为一行调用。
    - client：新增 `extendLocales`（插件前端入口的七语种词典批量注入，配合 `import.meta.glob` 收敛 import+extend 样板）与 `scrollActiveTree`（keep-alive 页面重激活时把 el-tree 激活节点滚到可视中央）。
    - loader：公共导出 `insertKey` / `rename`（键顺序保持式改名工具），config 插件 writer 复用之。
    - utils：新增 npm-registry 模块（`getLocalRegistry` / `readNpmrcRegistry` / `NPM_OFFICIAL_REGISTRY`），create-koishi-ce 与 market 的本机 registry 探测共享同一实现。
    - config：manager/* 事件签名收敛到 `src/shared/console-events.ts` 唯一定义（node 与浏览器两端声明合并经 extends 引用）；global/group 设置面板的 modelValue 代理改用 `defineModel`。
    - admin/sandbox/sqlite/check-docs-links：对称逻辑（用户组加入与移出、方向键历史回溯、`_all`/`_get` 读取原语、链接检查循环）就近抽取共享实现。
- Updated dependencies [e537fa2]
    - @koishi-ce/console@1.1.0
    - @koishi-ce/plugin-console@1.3.4
    - @koishi-ce/koishi@1.0.16

## 1.0.1

### Patch Changes

- 8b081a7: knip 全仓清理：修真问题、配准误报。
    - 修复前端构建覆盖配置从未接线的问题：`koishi-console build` 现在会显式加载插件自带的 `build/client.ts` 并合并进 vite 配置（vite 不会自动发现该文件名），analytics 的 "fuck-echarts" Symbol 遮蔽修补自此真正生效，其 dist 已重建验证；explorer 的 monaco manualChunks 覆盖已删除（rolldown 自动分包已实现其目标且粒度更优）。
    - 修复 plugin-hmr 在无 `koishi` 裸名残留链接的环境下启动即崩的问题：框架依赖集的解析锚点由 `require.resolve("koishi")` 改为 `require.resolve("@koishi-ce/koishi")`（后者是其 peer 依赖，必然可解析）。
    - 依赖卫生：移除 11 处声明而未用的依赖（含 cli 的 `@satorijs/core`、actions/oobe/theme-vanilla 的 `@koishi-ce/console` 等）；为仅被类型引用或前端源码引用的包补齐 20 余处缺失声明（`vue` / `vue-router` / `@vueuse/core` / `element-plus` / `vite` 及各 `@koishi-ce/*` 类型借用）。
    - 死代码清理：sandbox node 侧无人消费的 `words` 昵称表、若干仅为模块内部使用却导出的符号与接口改为私有。
    - 新增根级 `knip.json`：登记前端构建入口与 cordis 插件双导出惯例等误报豁免，`bunx knip` 输出收敛至零（测试文件的 unlisted 依赖另行处理中）。
- Updated dependencies [8b081a7]
    - @koishi-ce/koishi@1.0.4
    - @koishi-ce/plugin-console@1.0.3
