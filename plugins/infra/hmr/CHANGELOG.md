# @koishi-ce/plugin-hmr

## 1.1.3

### Patch Changes

- e9258a1: 验证 npm OIDC 信任配置：本批 27 个包的 latest 仍是 OIDC 上线前由本机人工发布的，从未经 CI 走过可信发布，它们的信任配置也就从未被验证过。npm 规定新建的信任配置必须在 2 天内完成首次成功发布，否则失效且不可编辑——所以「提前配好」没有意义，只能配一批、马上发一批。

    本补丁的唯一目的，是让这批包各完成一次经 CI 的成功发布以验证配置（验证后长期有效），**无功能变更**。

    不在本批的两个例外（按仓库约束不动，其信任配置留待它们真正发版的批次再验证）：
    - shim 四包：`@koishi-ce/koishi-shim`、`@koishi-ce/console-shim`、`@koishi-ce/client-shim`、`@koishi-ce/components-shim`（changesets ignore，版本冻结跟随上游线）
    - vendored 三包：`@koishi-ce/plugin-http`、`@koishi-ce/plugin-proxy-agent`、`@koishi-ce/plugin-server`（预编译产物包，不走 tsdown）
- Updated dependencies [e9258a1]
    - @koishi-ce/loader@1.1.2
    - @koishi-ce/koishi@1.0.20

## 1.1.2

### Patch Changes

- 412c225: Bun 原生化收尾清扫：console 入口/实例随机标识、core shortcut 随机 i18n 键改 crypto.randomUUID（仅唯一性用途，无格式契约）；loader 迁移缺省标识从 6 字符 base36 改 UUID（消灭截断碰撞面，写入用户配置的 `group/<前缀>:<标识>` 键变长，唯一性彻底）；hmr 两处 require.resolve 解析锚点换 Bun.resolveSync（createRequire 本体因需 require 文件保留）。
- Updated dependencies [412c225]
    - @koishi-ce/loader@1.0.9
    - @koishi-ce/koishi@1.0.15

## 1.1.1

### Patch Changes

- 4c38b94: 修复 win32 下 Bun 的 require.cache 键为反斜杠路径导致 node_modules 过滤从不命中、外部依赖全量混入热重载依赖图引发误重载的问题（upstream: koishijs/koishi#1232）
- Updated dependencies [f429185]
- Updated dependencies [361be0b]
- Updated dependencies [7eb0706]
    - @koishi-ce/loader@1.0.7
    - @koishi-ce/koishi@1.0.11

## 1.1.0

### Minor Changes

- dc83249: 文件监听从 chokidar 换为 @parcel/watcher 原生绑定：ignored 规则（`**/node_modules/**` 等 glob）在原生层剪枝生效，被忽略目录内的写入不再产生任何事件，同时删除了为 chokidar 5 win32 glob 失效而设的段剪枝补丁（compileGlobToPrune）。监听行为保持对齐：仅文件内容变更（update 事件）触发重载流程，事件路径为绝对路径；root 支持目录与文件条目（文件经「订阅所在目录 + 路径过滤」实现）。配置透传面由 chokidar 选项变为 @parcel/watcher 选项（如 `backend`）。原生绑定经 Bun 运行时 win32 实证可用，并新增冒烟测试钉死该前提；explorer 插件不受影响（仍用 chokidar）。
- f66c005: i18n: 清剿存量假翻译并新增词典检查工具
    - broadcast / callme / echo / help / hmr / admin / logger / status 及 core 的 prompt-argument、commands.$ 等非中文语种中的上游中文占位全部替换为真翻译（含 ja-JP 残留）
    - 新增 `bun tooling/check-locales.ts`：以 zh-CN 为基准检查全仓词典的键对齐、语种齐全与假翻译（market 等上游再分发目录按约定跳过/豁免），当前零报警

### Patch Changes

- fe5f425: 热重载编译失败的错误帧适配 Bun 真实错误形态：上游遗留的 esbuild `BuildFailure` 识别（按 `.text` 字段判定）在 Bun 运行时下永不命中，坏 TS 源码的编译错误此前只输出无位置的聚合消息；现按 Bun 抛出的 `AggregateError`（errors 为 BuildMessage，位置在 `position.{file,line,column}`）识别并渲染 `@babel/code-frame` 代码帧，日志直接定位出错行列。同时移除死依赖：esbuild（仅剩的 `import type { BuildFailure }` 引用一并清除）与 `@types/babel__code-frame`（v7 线存根，`@babel/code-frame@8` 自带类型从未生效）。
- @koishi-ce/koishi@1.0.8
    - @koishi-ce/loader@1.0.6

## 1.0.5

### Patch Changes

- 8b081a7: knip 全仓清理：修真问题、配准误报。
    - 修复前端构建覆盖配置从未接线的问题：`koishi-console build` 现在会显式加载插件自带的 `build/client.ts` 并合并进 vite 配置（vite 不会自动发现该文件名），analytics 的 "fuck-echarts" Symbol 遮蔽修补自此真正生效，其 dist 已重建验证；explorer 的 monaco manualChunks 覆盖已删除（rolldown 自动分包已实现其目标且粒度更优）。
    - 修复 plugin-hmr 在无 `koishi` 裸名残留链接的环境下启动即崩的问题：框架依赖集的解析锚点由 `require.resolve("koishi")` 改为 `require.resolve("@koishi-ce/koishi")`（后者是其 peer 依赖，必然可解析）。
    - 依赖卫生：移除 11 处声明而未用的依赖（含 cli 的 `@satorijs/core`、actions/oobe/theme-vanilla 的 `@koishi-ce/console` 等）；为仅被类型引用或前端源码引用的包补齐 20 余处缺失声明（`vue` / `vue-router` / `@vueuse/core` / `element-plus` / `vite` 及各 `@koishi-ce/*` 类型借用）。
    - 死代码清理：sandbox node 侧无人消费的 `words` 昵称表、若干仅为模块内部使用却导出的符号与接口改为私有。
    - 新增根级 `knip.json`：登记前端构建入口与 cordis 插件双导出惯例等误报豁免，`bunx knip` 输出收敛至零（测试文件的 unlisted 依赖另行处理中）。
- Updated dependencies [8b081a7]
- Updated dependencies [f63650b]
    - @koishi-ce/koishi@1.0.4
    - @koishi-ce/loader@1.0.4

## 1.0.4

### Patch Changes

- 4298163: 修复 1.0.5 / 1.0.6 / 1.0.3 发布产物的 dependencies 残留 `workspace:*` 协议问题（2026-08-31 事故：该波发布绕过了发布链的 workspace 协议改写环，三个版本原样带上 npm，下游 `bun install` 直接报 "Workspace dependency not found"）。本版本经发布链正确改写后重新发布以覆盖 latest；发布链已加终局断言（改写后依赖字段不得残留 workspace:/file:/link:）与 `--only` 精确重发能力，杜绝再犯。

## 1.0.3

### Patch Changes

- Updated dependencies [6f77b35]
    - @koishi-ce/loader@1.0.3
    - @koishijs/loader@4.6.11
    - koishi@4.18.11

## 1.0.2

### Patch Changes

- Updated dependencies [bcfbe4e]
    - @koishi-ce/loader@1.0.2
    - koishi@4.18.11

## 1.0.1

### Patch Changes

- a772c44: 修复 Bun 运行时下 webui 长时间转圈无法加载的问题：hmr 的 chokidar 在 win32 上以反斜杠原生路径调用匹配器，glob 形式的 ignored 完全失效，导致巨型 node_modules 被完整遍历（每秒数万条目、持续数分钟），事件循环被 IO 回调风暴挤压，server 的 HTTP 请求 72 秒以上无响应——现将「双星通配包裹目录名」的忽略规则编译为目录段剪枝函数，目录命中即整树剪枝（实测初始扫描从 99 秒未就绪降到 267ms）。另修复 market 两处启动报错：Scanner 构造裸取 registry.get 丢失 this 抛 TypeError（包一层箭头函数保持绑定）；本机 npmrc 无 registry 配置时 endpoint 无默认回落，相对 URL 在 resolveURL 抛 Invalid URL（回落 npm 官方源，对齐被移除的 get-registry 默认值）。
- Updated dependencies [c9f7ef5]
    - @koishi-ce/loader@1.0.1
