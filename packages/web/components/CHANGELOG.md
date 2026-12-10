# @koishi-ce/components

## 1.1.4

### Patch Changes

- d66f60f: 加固前端与市场插件安全性：为 `notifier` 节点属性与 `market` 外链/包名/版本 spec/endpoint 增加白名单校验，转义 `analytics` 图表 Tooltip 文本，移除 `<k-markdown unsafe>` 绕过 DOMPurify 的分支，加固 `chat-image` 协议与窗口打开参数，脱敏客户端调试日志并禁用 `logger` 的 OSC-8 超链接。

## 1.1.3

### Patch Changes

- 89ae73b: 支持在控制台配置页折叠 `Schema.intersect` 下标记为 `.collapse()` 的分组，包括尚未加载前端入口的插件配置。

## 1.1.2

### Patch Changes

- 28e0a85: 补全局组件与指令的类型声明（GlobalComponents / GlobalDirectives）：k-* 组件族、virtual-list 与 v-loading 此前无类型（vue-tsc 宽松放过），现经 vue 模块增强合并获得真实类型；随之修复暴露的模板类型错误（undefined 兜底、slot prop 收窄、k-tab 的 data 契约放宽数组形态），并断开 computed.vue 对 schemastery-vue 裸名的源码导入链（消除类型程序里的第三方源码噪音）。

## 1.1.1

### Patch Changes

- e9258a1: 验证 npm OIDC 信任配置：本批 27 个包的 latest 仍是 OIDC 上线前由本机人工发布的，从未经 CI 走过可信发布，它们的信任配置也就从未被验证过。npm 规定新建的信任配置必须在 2 天内完成首次成功发布，否则失效且不可编辑——所以「提前配好」没有意义，只能配一批、马上发一批。

    本补丁的唯一目的，是让这批包各完成一次经 CI 的成功发布以验证配置（验证后长期有效），**无功能变更**。

    不在本批的两个例外（按仓库约束不动，其信任配置留待它们真正发版的批次再验证）：
    - shim 四包：`@koishi-ce/koishi-shim`、`@koishi-ce/console-shim`、`@koishi-ce/client-shim`、`@koishi-ce/components-shim`（changesets ignore，版本冻结跟随上游线）
    - vendored 三包：`@koishi-ce/plugin-http`、`@koishi-ce/plugin-proxy-agent`、`@koishi-ce/plugin-server`（预编译产物包，不走 tsdown）

## 1.1.0

### Minor Changes

- 9a6ea29: 组件库收敛为全仓唯一 UI 库：自 @koishi-ce/client 迁入全部 UI 组件（common / layout / chat / icons / dynamic / perms / slot / link / markdown），client 收敛为无界面运行时内核并对本包公共 API 全量二次转出（历史导入面不变）。
    - 新增导出：k-button / k-hint / k-tab / k-card 等 layout / k-slot / k-activity-link / k-icon（icons 注册中心）/ k-markdown / ChatImage / Overlay 及 useContext / useStore / provideStore 注入工具；element-plus 装配（app.use(Element) 与全局样式）随组件收敛移入本包 install。
    - 两个依赖宿主数据仓库的 schema 控件扩展（any+dynamic、array+perms）随组件迁入，store 经 provideStore() 由宿主注入，本包对 client 保持零运行时依赖（仅 import type）。
    - 依赖声明整理：peerDependencies 增补 element-plus ^2、vue-i18n ^11、vue-router ^5；dependencies 增补 dompurify、marked（k-markdown 运行时依赖）；devDependencies 增补 jsdom（测试）。
    - 修复 perms 权限选择器遗留的 console.log 调试输出与 chat/overlay 样式对 viewer-toolbar.scss 的跨包相对引用。

## 1.0.4

### Patch Changes

- d71f928: 修复下游 devMode 侧边栏空白：组件库入口的 cosmokit 直连 re-export 与 schemastery-vue 透传在浏览器端形成同名 conflicting star exports，全部 webui 插件前端加载失败。components 入口改为仅经 form 链单源透传 cosmokit（类型面由 "schemastery-vue/client" 的双载体同步补齐 re-export）；client 的 dev server 将 schemastery-vue（裸名与 /client 子路径）加入 optimizeDeps.exclude，消除预打包产出的第二份 cosmokit 实例与缺失产物引用。

## 1.0.3

### Patch Changes

- cab60d9: client/tsconfig.json 就地声明 baseUrl 与 "schemastery-vue/client" 的 paths：compiler-sfc 解析 .vue 外部导入类型时以发起文件为起点向上找 tsconfig.json，下游没有仓库级配置、此前 extends 断链后 paths 丢失，dev 模式下编译 defineProps&lt;ActiveMenu&gt; 等跨包外部类型链时报 Failed to resolve import source。
- 08733b3: 修复虚拟列表首屏渲染区间为空的缺陷：本仓因严格 TS 把 `Virtual.range` 初始零值写死（上游为空对象、`start` 为 `undefined`），使构造函数 `checkRange(0, count)` 的 start 相等守卫（`0 !== 0` 恒假）跳过了首次 `updateRange`，`end` 停留在 0，首屏渲染区间为 `[0, 0)`。表现为日志页冷加载时历史日志全部不显示，直到第一条新日志（patch 使数组长度变化、触发无条件重算）才"唤醒"列表——日志安静的实例因此永久空白。现构造时绕过守卫直接写入初始区间 `[0, min(count, 总数))`，并补初始区间回归测试。

## 1.0.2

### Patch Changes

- 2665a25: 修复计算属性（computed）内层为 union 类型时 role 泄漏导致值控件不渲染、无法选择选项的问题（upstream: koishijs/koishi#1382）

## 1.0.1

### Patch Changes

- 8b081a7: knip 全仓清理：修真问题、配准误报。
    - 修复前端构建覆盖配置从未接线的问题：`koishi-console build` 现在会显式加载插件自带的 `build/client.ts` 并合并进 vite 配置（vite 不会自动发现该文件名），analytics 的 "fuck-echarts" Symbol 遮蔽修补自此真正生效，其 dist 已重建验证；explorer 的 monaco manualChunks 覆盖已删除（rolldown 自动分包已实现其目标且粒度更优）。
    - 修复 plugin-hmr 在无 `koishi` 裸名残留链接的环境下启动即崩的问题：框架依赖集的解析锚点由 `require.resolve("koishi")` 改为 `require.resolve("@koishi-ce/koishi")`（后者是其 peer 依赖，必然可解析）。
    - 依赖卫生：移除 11 处声明而未用的依赖（含 cli 的 `@satorijs/core`、actions/oobe/theme-vanilla 的 `@koishi-ce/console` 等）；为仅被类型引用或前端源码引用的包补齐 20 余处缺失声明（`vue` / `vue-router` / `@vueuse/core` / `element-plus` / `vite` 及各 `@koishi-ce/*` 类型借用）。
    - 死代码清理：sandbox node 侧无人消费的 `words` 昵称表、若干仅为模块内部使用却导出的符号与接口改为私有。
    - 新增根级 `knip.json`：登记前端构建入口与 cordis 插件双导出惯例等误报豁免，`bunx knip` 输出收敛至零（测试文件的 unlisted 依赖另行处理中）。
