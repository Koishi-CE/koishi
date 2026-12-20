# @koishi-ce/plugin-config

## 1.1.14

### Patch Changes

- Updated dependencies
- Updated dependencies [0563252]
    - @koishi-ce/plugin-console@1.4.11
    - @koishi-ce/registry@1.0.8

## 1.1.13

### Patch Changes

- d66f60f: 恢复未启用 `auth` 插件时的控制台传统默认放行语义：移除非 `auth` 管理插件多余的 `requireAuth: true` 约束，并修复 `config`、`sandbox`、`admin` 与 `console`（devMode）在未加载 `auth` 时的硬拦截问题；启用 `auth` 插件后原有权限分级与拦截边界保持不变。
- d66f60f: 加固前端与市场插件安全性：为 `notifier` 节点属性与 `market` 外链/包名/版本 spec/endpoint 增加白名单校验，转义 `analytics` 图表 Tooltip 文本，移除 `<k-markdown unsafe>` 绕过 DOMPurify 的分支，加固 `chat-image` 协议与窗口打开参数，脱敏客户端调试日志并禁用 `logger` 的 OSC-8 超链接。
- Updated dependencies [d66f60f]
- Updated dependencies [d66f60f]
    - @koishi-ce/loader@1.1.3
    - @koishi-ce/registry@1.0.7
    - @koishi-ce/plugin-console@1.4.10
    - @koishi-ce/koishi@1.0.23

## 1.1.12

### Patch Changes

- 10a6699: 加固控制台管理接口与数据推送的权限校验，保护认证数据库和配置，限制沙盒操作，并在管理员密码或用户权限变更后吊销会话。
- Updated dependencies [10a6699]
    - @koishi-ce/console@1.1.4
    - @koishi-ce/plugin-console@1.4.9

## 1.1.11

### Patch Changes

- Updated dependencies [a9d7540]
    - @koishi-ce/console@1.1.3
    - @koishi-ce/plugin-console@1.4.7

## 1.1.10

### Patch Changes

- Updated dependencies [2010c39]
    - @koishi-ce/console@1.1.2
    - @koishi-ce/plugin-console@1.4.6

## 1.1.9

### Patch Changes

- 28e0a85: 补全局组件与指令的类型声明（GlobalComponents / GlobalDirectives）：k-* 组件族、virtual-list 与 v-loading 此前无类型（vue-tsc 宽松放过），现经 vue 模块增强合并获得真实类型；随之修复暴露的模板类型错误（undefined 兜底、slot prop 收窄、k-tab 的 data 契约放宽数组形态），并断开 computed.vue 对 schemastery-vue 裸名的源码导入链（消除类型程序里的第三方源码噪音）。

## 1.1.8

### Patch Changes

- Updated dependencies [e9258a1]
    - @koishi-ce/console@1.1.1
    - @koishi-ce/loader@1.1.2
    - @koishi-ce/registry@1.0.6
    - @koishi-ce/plugin-console@1.4.4
    - @koishi-ce/koishi@1.0.20

## 1.1.7

### Patch Changes

- 86fec5e: 修复来自 `assets/icons` 的图标偏小（侧栏的欢迎、插件市场、依赖管理等）：图标产物不再带 1.2em 固定宽高，尺寸交还 CSS。
    - **根因**：unplugin-icons（@iconify/utils 3.x）先调用 `iconCustomizer`、随后才由 `configureSvgSize` 按 `scale`（默认 1.2）补写 `width`/`height`，因此原先的 `delete props["width"]` 删的是尚未写入的键，属于空操作；产物仍带 `width="1.2em" height="1.2em"`。侧栏 `.activity-button-icon` 只设 `height`（1.5rem），svg 视口被 1.2em 锁死宽度并按宽度贴边，方形与扁形图标撑不满高度——欢迎（1152×1024）、插件市场（512×512）、依赖管理（640×512）因此比同一栏里无 width 属性的图标小一半左右。
    - **修法**：`iconCustomizer` 改为写入 iconify 的取消关键字 `unset`（`isUnsetKeyword` 识别 `unset`/`undefined`/`none`），`configureSvgSize` 据此丢弃这两项；产物只保留 class 与 viewBox，高度由 CSS 决定、宽度按 viewBox 比例展开。
    - **回归测试**：新增构建级用例，真实跑一遍 unplugin-icons 编译链并断言产物不含 `width`/`height`；同时用 `delete` 版本反向锁定「删不掉」的成因，unplugin-icons 若调整调用顺序该用例会失败，提示实现可简化。
    - **注释更正**：9/26 引入的注释剥除所依据的「多根 fragment」机理不成立（@iconify/utils 的 `getCustomIcon` 本就切掉 `<svg` 之前的内容），单根只是 class 透传的前提，相关注释已按实际关系改写。
    - **连带重发**：宿主 console 与 13 个 webui 插件的前端 dist 都编译进了这批图标资产，逐包 patch 重发后新尺寸才会到下游。
- Updated dependencies [86fec5e]
    - @koishi-ce/plugin-console@1.4.3

## 1.1.6

### Patch Changes

- 1afd822: 依赖管理页三连改:删除卡片冗余分类徽标(保留「已忽略」)、新增显式卸载按钮与配置入口(应用前批量确认是否清理已配置插件,config 插件短名正则纳入 @koishi-ce/ 并支持原名双查)、已下载未配置的插件包入页(新增「未配置」分组,传递依赖可见并支持添加配置)。
- Updated dependencies [bcaad36]
    - @koishi-ce/plugin-console@1.3.6

## 1.1.5

### Patch Changes

- 03da425: client 侧 tsconfig 严格选项对齐 node 侧（补 noPropertyAccessFromIndexSignature / noUnusedLocals / noUnusedParameters / noImplicitReturns / noFallthroughCasesInSwitch / noImplicitOverride / allowUnreachableCode / allowUnusedLabels 八项），并修复由此暴露的存量类型错误（未用导入、缺失返回路径、switch 贯穿与索引签名属性访问）；另新增 check:vue-types 影子基线闸门（vue-tsc 全量快照只拦新增）。

## 1.1.4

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
    - @koishi-ce/loader@1.1.0
    - @koishi-ce/plugin-console@1.3.4
    - @koishi-ce/koishi@1.0.16

## 1.1.3

### Patch Changes

- Updated dependencies [412c225]
    - @koishi-ce/console@1.0.1
    - @koishi-ce/loader@1.0.9
    - @koishi-ce/plugin-console@1.3.3
    - @koishi-ce/koishi@1.0.15

## 1.1.2

### Patch Changes

- 978411f: 添加插件列表兼容嵌套 monorepo 工作区，扫描改为 workspaces 声明驱动：
    - 未启用插件的收录不再硬编码「external/ 一级」，以宿主 package.json 的 workspaces 通配为唯一真相源展开（正/负模式、清单文件锚点、win32 路径归一）——声明写多深，列表就能看多深，克隆到 external/ 的 monorepo 形态插件（packages/ 子包在二级及更深）无需平铺即可见可启用；声明缺失 / 非法时回退约定目录。
    - 顺带修复 plugins/ 一级目录下未启用自建包的可见性盲区（同受声明覆盖）。
    - 内置模板 workspaces 升级为 globstar + 负向排除写法：`["plugins/*", "external/**", "!external/**/node_modules/**"]`——Bun 原生支持完整 glob 语法，三行替代上游生态的多层枚举，node_modules 残留（跨包管理器搬迁）被排除在 workspace 成员之外。

## 1.1.1

### Patch Changes

- eb7ad86: 修复两个 dev 模式问题：
    - 配置页对 `ctx.provide()` 注册的服务（loader、hmr 的 watcher）恒显示「必需服务未加载」——cordis 3.18 起此类服务没有自有 `ctx` 属性（只有 tracker 符号，经 traceable 代理的属性访问可达），descriptor 查询落空（上游 plugin-config 同款缺陷）。core 新增 `getServiceContext()` 统一归属反查（descriptor 优先、属性访问兜底），config 的服务状态上报与 insight 的依赖图（原两处同款漏报）全部改用。
    - `external/` 约定目录下未启用的 workspace 插件不再缺席「添加插件」列表——Bun 只按需链接被依赖的 workspace 包（yarn 全量链接生态下的自动发现语义失效），collect 时显式扫描目录收录，前端启用时以 `./external/<name>` 相对路径键写入配置（短名不经 node_modules 会解析失败）。
- Updated dependencies [eb7ad86]
    - @koishi-ce/koishi@1.0.12
    - @koishi-ce/loader@1.0.7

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
    - @koishi-ce/loader@1.0.6

## 1.0.9

### Patch Changes

- 7613c69: config 与 market 插件把 `ctx.loader` 声明为非必需注入（生产环境 loader 由宿主以 builtin 服务提供、恒存在）：此前未声明 inject，裸 App 环境（如测试）装配时会刷 cordis 的 `property loader is not registered` 警告。
- 32d5593: 修复安装含内置模块同名 polyfill 依赖的插件（如 adapter-napuketto 经 readable-stream 引入 buffer/events/process）后插件加载即崩、控制台日志刷屏的问题：
    - loader：seedCjsInterop 对 `require.resolve` 返回裸名（内置模块解析结果）的依赖不再预置种子——此前 feross/buffer polyfill 被种进 `require.cache["buffer"]` 裸名键，全进程劫持内置 buffer 导出，pino → thread-stream 顶层取 `buffer.constants.MAX_STRING_LENGTH` 即抛 TypeError；
    - config：`config/request-runtime` 解析失败同样写入缓存（failed 标记随数据下发，前端据此展示失败提示并停止重发），同键并发解析合并为一次模块加载——此前「前端请求 → 解析失败不缓存 → 广播 → 前端再请求」互相喂养成活锁，加载即崩的插件会瞬间打爆日志。
- Updated dependencies [32d5593]
    - @koishi-ce/loader@1.0.5
    - @koishi-ce/koishi@1.0.5
    - @koishi-ce/plugin-console@1.0.3

## 1.0.8

### Patch Changes

- 8b081a7: knip 全仓清理：修真问题、配准误报。
    - 修复前端构建覆盖配置从未接线的问题：`koishi-console build` 现在会显式加载插件自带的 `build/client.ts` 并合并进 vite 配置（vite 不会自动发现该文件名），analytics 的 "fuck-echarts" Symbol 遮蔽修补自此真正生效，其 dist 已重建验证；explorer 的 monaco manualChunks 覆盖已删除（rolldown 自动分包已实现其目标且粒度更优）。
    - 修复 plugin-hmr 在无 `koishi` 裸名残留链接的环境下启动即崩的问题：框架依赖集的解析锚点由 `require.resolve("koishi")` 改为 `require.resolve("@koishi-ce/koishi")`（后者是其 peer 依赖，必然可解析）。
    - 依赖卫生：移除 11 处声明而未用的依赖（含 cli 的 `@satorijs/core`、actions/oobe/theme-vanilla 的 `@koishi-ce/console` 等）；为仅被类型引用或前端源码引用的包补齐 20 余处缺失声明（`vue` / `vue-router` / `@vueuse/core` / `element-plus` / `vite` 及各 `@koishi-ce/*` 类型借用）。
    - 死代码清理：sandbox node 侧无人消费的 `words` 昵称表、若干仅为模块内部使用却导出的符号与接口改为私有。
    - 新增根级 `knip.json`：登记前端构建入口与 cordis 插件双导出惯例等误报豁免，`bunx knip` 输出收敛至零（测试文件的 unlisted 依赖另行处理中）。
- Updated dependencies [8b081a7]
- Updated dependencies [f63650b]
- Updated dependencies [f63650b]
    - @koishi-ce/koishi@1.0.4
    - @koishi-ce/plugin-console@1.0.3
    - @koishi-ce/loader@1.0.4
    - @koishi-ce/registry@1.0.5

## 1.0.7

### Patch Changes

- d1329eb: fix(market,config): 修复安装弹窗版本键越界解构报错与上游名 peer「依赖未满足」误报
    - market 安装弹窗的 result computed 在版本号来自 override 暂存或依赖 range（非精确版本号）时对 `data.value[version.value]` 直接解构，控制台抛 `Cannot destructure property 'result'`——改为可选链兜底，查不到按未定级处理；showRemoveButton 同步补 `store.dependencies?.` 可选链
    - config 的 getEnvInfo 对 peer 上游名（如社区插件声明的 `@koishijs/plugin-console`）按字面名直查 store.packages，被 shim / npm alias 占名时必然查不到而误报「必需依赖 (点击添加)」——新增 resolveProvider 归一：字面名查不到时回退 `@koishi-ce/plugin-*` 再分发名，coreDeps 判定与已加载态均按归一结果；market 的 dep-link 同规则内联（避免跨插件值引入整份 config 前端），点击目标跟随归一名

## 1.0.6

### Patch Changes

- 4298163: 修复 1.0.5 / 1.0.6 / 1.0.3 发布产物的 dependencies 残留 `workspace:*` 协议问题（2026-08-31 事故：该波发布绕过了发布链的 workspace 协议改写环，三个版本原样带上 npm，下游 `bun install` 直接报 "Workspace dependency not found"）。本版本经发布链正确改写后重新发布以覆盖 latest；发布链已加终局断言（改写后依赖字段不得残留 workspace:/file:/link:）与 `--only` 精确重发能力，杜绝再犯。

## 1.0.5

### Patch Changes

- 6f77b35: 修复市场装完插件同进程解析失败（Bun 父目录快照缓存），并为 console / core / loader 三个上游 peer 名新增占位 shim

    根因实证：Bun 对失败的解析按「父目录快照」做进程内缓存——解析失败时只要包的直接父目录（node_modules 或 node_modules/@scope）已存在，该目录内容列表即被缓存，包落盘后同进程内该包任何形态、任何解析 API（createRequire.resolve / Bun.resolveSync）都永久失败（生产装完插件报 failed to resolve / cannot resolve plugin、重启即消的原因；开发环境因依赖已在 node_modules 而无法复现）。
    - registry：resolvePackageJson 改为全程纯 fs 探测（装前探测零解析 API 调用，消除污染源），isResidentInCache 下沉至本包供 config / market 共用；LocalScanner 跳过带 upstreamShim 标记的占位包
    - loader：resolvePlugin 对裸名候选在 Bun.resolveSync 失败后纯 fs 沿 node_modules 链定位包目录、按 manifest（bun→require→node→default 条件序）计算入口绝对路径——require 绝对路径不受快照影响，装完插件无需重启即可加载
    - config：parsePackage 驻留判断弃用裸名 require.resolve（负缓存假警源），改用 isResidentInCache
    - market：installer 改用下沉后的 isResidentInCache
    - create-koishi-ce 模板：新增三行 npm alias——@koishijs/plugin-console → @koishi-ce/console-shim@^5.30.11、@koishijs/core → @koishi-ce/core-shim@4.18.11（loader peer 精确锁，不带 ^）、@koishijs/loader → @koishi-ce/loader-shim@^4.6.11；无占位时 Bun 的 peer 自动安装会把 npm 官方 console / core / loader 全家桶拉进下游实例形成双实例

    注意：@koishi-ce/console-shim、@koishi-ce/core-shim、@koishi-ce/loader-shim 为新包（在 changesets ignore 中，版本冻结），发布须先于本版 create-koishi-ce，否则下游安装 alias 解析不到。
- Updated dependencies [6f77b35]
    - @koishi-ce/registry@1.0.4
    - @koishi-ce/loader@1.0.3
    - @koishijs/loader@4.6.11
    - koishi@4.18.11
    - @koishijs/plugin-console@5.30.11

## 1.0.4

### Patch Changes

- Updated dependencies [bcfbe4e]
    - @koishi-ce/loader@1.0.2
    - koishi@4.18.11

## 1.0.3

### Patch Changes

- Updated dependencies [f16283b]
    - @koishi-ce/registry@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [0623265]
    - @koishi-ce/registry@1.0.2

## 1.0.1

### Patch Changes

- 6e6be22: 修正前端入口注册的 `__dirname` 相对路径：本文件位于 `src/node`（两层），打包后位于 `lib`（一层），按源码深度写的 `../../dist` / `../../client` 在产物中解析到错误目录，导致生产模式下插件前端资源 404。
- 36c316b: 修复配置页全部插件显示「此插件尚未安装」：webui 插件名解析适配相对路径键与 workspace 包

    本仓库 koishi.yml 的插件键统一为相对路径（`./plugins/...`），而 Bun 不会把未被依赖的 workspace 包链入 node_modules，导致配置页的插件名反查（短名 → 完整包名）对全部插件失效，右侧面板一律显示「此插件尚未安装」。
    - `@koishi-ce/registry`：`LocalScanner` 短名剥离兼容 `@koishi-ce` 作用域（导出 `getPluginShortname`），新增 `loadPath(dir)` 按目录加载未链入 node_modules 的源码包
    - `@koishi-ce/plugin-config`：服务端收集时按 loader 配置键补齐 workspace 源码包，并在 `packages` 数据中携带 `paths`（配置键 → 包名映射）；运行时缓存查找与 `config/request-runtime` 解析均兼容路径键
    - 客户端 `getFullName` 支持 `./` 路径键按 `paths` 精确匹配，裸短名候选补入 `@koishi-ce/plugin-*`；核心插件保护（`hasCoreDeps`）同步适配路径键
- Updated dependencies [c9f7ef5]
- Updated dependencies [36c316b]
    - @koishi-ce/loader@1.0.1
    - @koishi-ce/registry@1.0.1
