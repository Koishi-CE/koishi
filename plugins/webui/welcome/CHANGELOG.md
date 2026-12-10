# @koishi-ce/plugin-welcome

## 1.0.6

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

## 1.0.5

### Patch Changes

- 4d48ba9: 开屏动画的 lottie-web 入口由 `lottie_svg.min.js`（SVG 渲染器 + AE 表达式引擎）换为更小的 `lottie_light.min.js`（仅 SVG 渲染器，无表达式引擎）：本插件动画数据零表达式，用不到求值器，前端产物 250.5 KB → 178.4 KB（−29%）；产物同时不再含 `eval`，配套删除仅为静音 `[EVAL]` 构建警告而加的 `build/client.ts` 覆盖。
- Updated dependencies [bcaad36]
    - @koishi-ce/plugin-console@1.3.6

## 1.0.4

### Patch Changes

- c4fb5d1: 开屏描线动画构图微调：slice 居中裁切导致圆心偏低、贴近底部文案区，描线整体上移至 -15%（cc880fb 先抬 5%，01f5251 复核后定稿 -15%）。补录积压两轮发版未带上的 changeset。

## 1.0.3

### Patch Changes

- 5c70912: 前端构建新增 `build/client.ts` 覆盖，静音 rolldown 对 lottie-web AE 表达式求值器的 [EVAL] 构建警告（该 eval 系上游固有能力，本插件只加载内置 splash.json，分支实际不可达）；产物无变化。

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

- f90fa0a: 新插件 @koishi-ce/plugin-welcome：控制台首页欢迎卡（文档 / 论坛入口 + 7 语种词典）由 client 宿主内建卡迁出为独立插件，背景为 Lottie 开屏描线动画（移植自 Il Harper 的 MIT 插件 koishi-plugin-telemetry，数据与加载接线，描线经 CSS 类映射主题变量适配明暗，prefers-reduced-motion 下不挂动画回落紧凑形态）。
- Updated dependencies [08733b3]
- Updated dependencies [f90fa0a]
    - @koishi-ce/plugin-console@1.3.0
