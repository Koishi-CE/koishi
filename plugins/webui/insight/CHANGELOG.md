# @koishi-ce/plugin-insight

## 1.1.10

### Patch Changes

- d66f60f: 恢复未启用 `auth` 插件时的控制台传统默认放行语义：移除非 `auth` 管理插件多余的 `requireAuth: true` 约束，并修复 `config`、`sandbox`、`admin` 与 `console`（devMode）在未加载 `auth` 时的硬拦截问题；启用 `auth` 插件后原有权限分级与拦截边界保持不变。
- Updated dependencies [d66f60f]
    - @koishi-ce/plugin-console@1.4.10
    - @koishi-ce/koishi@1.0.23

## 1.1.9

### Patch Changes

- Updated dependencies [10a6699]
    - @koishi-ce/console@1.1.4
    - @koishi-ce/plugin-console@1.4.9

## 1.1.8

### Patch Changes

- Updated dependencies [a9d7540]
    - @koishi-ce/console@1.1.3
    - @koishi-ce/plugin-console@1.4.7

## 1.1.7

### Patch Changes

- 2010c39: 实时吊销控制台会话，为登录增加来源和账号限流、密码哈希并发限制及可信代理配置，并校验 WebSocket 来源。通知按钮、指令解析、插件拓扑和运行环境信息要求管理员权限，运行状态要求登录。
- Updated dependencies [2010c39]
    - @koishi-ce/console@1.1.2
    - @koishi-ce/plugin-console@1.4.6

## 1.1.6

### Patch Changes

- Updated dependencies [e9258a1]
    - @koishi-ce/console@1.1.1
    - @koishi-ce/plugin-console@1.4.4
    - @koishi-ce/koishi@1.0.20

## 1.1.5

### Patch Changes

- 86fec5e: 修复来自 `assets/icons` 的图标偏小（侧栏的欢迎、插件市场、依赖管理等）：图标产物不再带 1.2em 固定宽高，尺寸交还 CSS。
    - **根因**：unplugin-icons（@iconify/utils 3.x）先调用 `iconCustomizer`、随后才由 `configureSvgSize` 按 `scale`（默认 1.2）补写 `width`/`height`，因此原先的 `delete props["width"]` 删的是尚未写入的键，属于空操作；产物仍带 `width="1.2em" height="1.2em"`。侧栏 `.activity-button-icon` 只设 `height`（1.5rem），svg 视口被 1.2em 锁死宽度并按宽度贴边，方形与扁形图标撑不满高度——欢迎（1152×1024）、插件市场（512×512）、依赖管理（640×512）因此比同一栏里无 width 属性的图标小一半左右。
    - **修法**：`iconCustomizer` 改为写入 iconify 的取消关键字 `unset`（`isUnsetKeyword` 识别 `unset`/`undefined`/`none`），`configureSvgSize` 据此丢弃这两项；产物只保留 class 与 viewBox，高度由 CSS 决定、宽度按 viewBox 比例展开。
    - **回归测试**：新增构建级用例，真实跑一遍 unplugin-icons 编译链并断言产物不含 `width`/`height`；同时用 `delete` 版本反向锁定「删不掉」的成因，unplugin-icons 若调整调用顺序该用例会失败，提示实现可简化。
    - **注释更正**：9/26 引入的注释剥除所依据的「多根 fragment」机理不成立（@iconify/utils 的 `getCustomIcon` 本就切掉 `<svg` 之前的内容），单根只是 class 透传的前提，相关注释已按实际关系改写。
    - **连带重发**：宿主 console 与 13 个 webui 插件的前端 dist 都编译进了这批图标资产，逐包 patch 重发后新尺寸才会到下游。
- Updated dependencies [86fec5e]
    - @koishi-ce/plugin-console@1.4.3

## 1.1.4

### Patch Changes

- c489bc4: 依赖跟进：`@vueuse/core` 由 ^14.4.0 升到 ^15.0.0（全仓 5 处声明：`client` 为 dependencies，admin / explorer / insight / market 四插件为 devDependencies），非冻结线 major 清零。

    破例点与本仓无实质交集：用到的 13 个符号（`useWindowSize` / `useEventListener` / `usePreferredDark` / `useResizeObserver` / `useLocalStorage` / `RemovableRef` / `useDebounceFn` / `watchDebounced` / `watchThrottled` / `useTimeoutFn` / `onKeyStroke` / `useElementSize` / `useThrottleFn`）在 15 全部保留；唯一有交集的是 `useThrottleFn` 的 `trailing` 默认值由 false 翻转为 true，而 `insight` 的 `watchThrottled` 已显式传 `trailing: true`，行为等价；被移除的 deprecated timer options（`interval` / `immediate` / `updateInterval` / `immediateCallback`）只落在本仓未使用的 composable 上。入口仍是 `dist/index.js`，宿主共享块 `vueuse.js` 的打包路径与 peer（`vue ^3.5.0`）均不变。
- Updated dependencies [bcaad36]
    - @koishi-ce/plugin-console@1.3.6

## 1.1.3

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

## 1.1.2

### Patch Changes

- Updated dependencies [412c225]
    - @koishi-ce/console@1.0.1
    - @koishi-ce/plugin-console@1.3.3
    - @koishi-ce/koishi@1.0.15

## 1.1.1

### Patch Changes

- eb7ad86: 修复两个 dev 模式问题：
    - 配置页对 `ctx.provide()` 注册的服务（loader、hmr 的 watcher）恒显示「必需服务未加载」——cordis 3.18 起此类服务没有自有 `ctx` 属性（只有 tracker 符号，经 traceable 代理的属性访问可达），descriptor 查询落空（上游 plugin-config 同款缺陷）。core 新增 `getServiceContext()` 统一归属反查（descriptor 优先、属性访问兜底），config 的服务状态上报与 insight 的依赖图（原两处同款漏报）全部改用。
    - `external/` 约定目录下未启用的 workspace 插件不再缺席「添加插件」列表——Bun 只按需链接被依赖的 workspace 包（yarn 全量链接生态下的自动发现语义失效），collect 时显式扫描目录收录，前端启用时以 `./external/<name>` 相对路径键写入配置（短名不经 node_modules 会解析失败）。
- Updated dependencies [eb7ad86]
    - @koishi-ce/koishi@1.0.12

## 1.1.0

### Minor Changes

- 98c86df: i18n: 五个 webui 插件前端文案接入全局词典
    - explorer / config / dataview / insight / analytics 的 client 侧新增 7 语种词典，经 `ctx.$i18n.extend()` 注入宿主全局实例，页名、菜单、按钮、确认框、toast 等文案随设置页语言切换实时生效
    - explorer 的 node 侧 schema 词典补齐 7 语种；analytics 的两处 schema 描述由中文直写改为 `.i18n()`
    - 宿主侧配套：`$i18n.t` 支持插值参数、`createChart` 的标题支持 getter（详见 @koishi-ce/client 的 changeset）

### Patch Changes

- Updated dependencies [bac9f1d]
    - @koishi-ce/plugin-console@1.1.0
    - @koishi-ce/koishi@1.0.8

## 1.0.2

### Patch Changes

- 随前端构建钉死剥离 Vue 模板注释（@koishi-ce/client 1.0.4）重建前端产物：上述插件的存量 npm 产物里，模板根元素前带注释的组件（侧栏 activity 图标、文件树 / 登录表单图标等）被烘焙成多根 fragment，宿主传入的 class 透传不进去——侧栏图标缩水（24px 落回 16px）即此因。重构建后产物恢复单根语义，下游更新即修复。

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
