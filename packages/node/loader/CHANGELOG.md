# @koishi-ce/loader

## 1.1.3

### Patch Changes

- d66f60f: 加固核心包安全性：以安全表达式求值器替代配置插值 `new Function`/`eval`，为本地包解析补充路径穿越校验，收紧无用户会话时的权限 Fail-Closed 策略，限制指令插值嵌套深度与次数，防范命令选项与环境变量字典的原型污染，并收紧社区插件正则与 `createMatch` 字面转义。
- Updated dependencies [d66f60f]
    - @koishi-ce/core@1.1.9

## 1.1.2

### Patch Changes

- e9258a1: 验证 npm OIDC 信任配置：本批 27 个包的 latest 仍是 OIDC 上线前由本机人工发布的，从未经 CI 走过可信发布，它们的信任配置也就从未被验证过。npm 规定新建的信任配置必须在 2 天内完成首次成功发布，否则失效且不可编辑——所以「提前配好」没有意义，只能配一批、马上发一批。

    本补丁的唯一目的，是让这批包各完成一次经 CI 的成功发布以验证配置（验证后长期有效），**无功能变更**。

    不在本批的两个例外（按仓库约束不动，其信任配置留待它们真正发版的批次再验证）：
    - shim 四包：`@koishi-ce/koishi-shim`、`@koishi-ce/console-shim`、`@koishi-ce/client-shim`、`@koishi-ce/components-shim`（changesets ignore，版本冻结跟随上游线）
    - vendored 三包：`@koishi-ce/plugin-http`、`@koishi-ce/plugin-proxy-agent`、`@koishi-ce/plugin-server`（预编译产物包，不走 tsdown）
- @koishi-ce/core@1.1.8

## 1.1.1

### Patch Changes

- a2d7dff: 修复插件启动可能冻结数十秒的种子遍历黑洞：CJS interop 预置的依赖树遍历不再沿 peerDependencies 展开。koishi 生态插件普遍 peer 框架本体，原实现会从每个插件爬上 cordis / satori / minato 全家直至包数上限，叠加 isolated 布局下的逐层定位，实测单实例产生约 28 万次文件系统探测、启动日志在 apply plugin 后停顿 50~136 秒。排除 peer 后实测回秒级，dependencies / optionalDependencies 的分歧修复行为不变。
- @koishi-ce/core@1.1.5

## 1.1.0

### Minor Changes

- e537fa2: fallow 审计收敛：断掉 core 最后一处循环依赖并收敛重复代码样板（1024 → 357 行）。
    - core：runtime.ts 的 `Service.setup` 经新增的 context 工厂槽（`context/factory.ts`）创建 root Context，消除 context/index.ts ↔ runtime.ts 模块环，公共 API 不变。
    - console（核心包）：新增 `clientEntry` 导出——插件向控制台注册前端产物的三环境路径样板（KOISHI_BASE 部署 / browser 构建 / 本地 dev-prod），各 webui 插件入口的三分支复制统一改为一行调用。
    - client：新增 `extendLocales`（插件前端入口的七语种词典批量注入，配合 `import.meta.glob` 收敛 import+extend 样板）与 `scrollActiveTree`（keep-alive 页面重激活时把 el-tree 激活节点滚到可视中央）。
    - loader：公共导出 `insertKey` / `rename`（键顺序保持式改名工具），config 插件 writer 复用之。
    - utils：新增 npm-registry 模块（`getLocalRegistry` / `readNpmrcRegistry` / `NPM_OFFICIAL_REGISTRY`），create-koishi-ce 与 market 的本机 registry 探测共享同一实现。
    - config：manager/* 事件签名收敛到 `src/shared/console-events.ts` 唯一定义（node 与浏览器两端声明合并经 extends 引用）；global/group 设置面板的 modelValue 代理改用 `defineModel`。
    - admin/sandbox/sqlite/check-docs-links：对称逻辑（用户组加入与移出、方向键历史回溯、`_all`/`_get` 读取原语、链接检查循环）就近抽取共享实现。

### Patch Changes

- Updated dependencies [e537fa2]
    - @koishi-ce/core@1.1.5

## 1.0.9

### Patch Changes

- 412c225: Bun 原生化收尾清扫：console 入口/实例随机标识、core shortcut 随机 i18n 键改 crypto.randomUUID（仅唯一性用途，无格式契约）；loader 迁移缺省标识从 6 字符 base36 改 UUID（消灭截断碰撞面，写入用户配置的 `group/<前缀>:<标识>` 键变长，唯一性彻底）；hmr 两处 require.resolve 解析锚点换 Bun.resolveSync（createRequire 本体因需 require 文件保留）。
- Updated dependencies [412c225]
    - @koishi-ce/core@1.1.4

## 1.0.8

### Patch Changes

- 6cb2db5: 修复下游 Bun 环境启动段错误与 devMode vite 无法启动
    - loader：CJS interop 种子预置不再 require 非 CJS 入口（.mjs / type:module 的 .js 等），并跳过 realpath 同一实体文件的伪分歧路径——此前会对依赖树里的包无差别执行入口顶层副作用，unocss 66.10 拖入的 zigpty（入口顶层 dlopen，Bun win32 直接段错误且不可捕获）即被引爆，下游 `bun dev` 在 console 插件后必崩
    - client：collectWorkspaceAliases 在下游 npm 安装布局（.bun 嵌套 / 根提升）下上跳四级读不到仓库根清单时返回空表而非抛 ENOENT——该函数在模块顶层 await 执行，抛出会拖垮整个 client 加载，devMode 的 vite dev server 随之无法启动
- @koishi-ce/core@1.1.3

## 1.0.7

### Patch Changes

- f429185: 修复启动消息被消费后未同步回父进程，进程崩溃自动重启时重复播报「机器人已重新启动」的问题（upstream: koishijs/koishi#1465）
- 361be0b: 修复拖拽移动插件（teleport）后再重载该插件时会话过滤器闭包自递归、首个会话触发即爆栈的问题（upstream: koishijs/koishi#1286）
- 7eb0706: reload 的更新路径与创建路径对称地做配置插值，修复控制台重载配置后 ${{ env.* }} 失效（upstream: koishijs/koishi#1328、koishijs/koishi#1519）；根组重载始终取原始配置树，修复入口文件热更新后运行期配置回写不再落盘（upstream: koishijs/koishi#998）
- Updated dependencies [0a72b50]
- Updated dependencies [c822bfe]
- Updated dependencies [cabaa4d]
- Updated dependencies [3df874b]
    - @koishi-ce/core@1.1.2

## 1.0.6

### Patch Changes

- f6c5088: 启动横幅标识由 `Koishi/版本` 改为 `Koishi-CE/版本`，并在交互终端下于启动时输出 KOISHI CE 字符画（非 TTY 环境自动跳过）。
- @koishi-ce/core@1.0.1

## 1.0.5

### Patch Changes

- 32d5593: 修复安装含内置模块同名 polyfill 依赖的插件（如 adapter-napuketto 经 readable-stream 引入 buffer/events/process）后插件加载即崩、控制台日志刷屏的问题：
    - loader：seedCjsInterop 对 `require.resolve` 返回裸名（内置模块解析结果）的依赖不再预置种子——此前 feross/buffer polyfill 被种进 `require.cache["buffer"]` 裸名键，全进程劫持内置 buffer 导出，pino → thread-stream 顶层取 `buffer.constants.MAX_STRING_LENGTH` 即抛 TypeError；
    - config：`config/request-runtime` 解析失败同样写入缓存（failed 标记随数据下发，前端据此展示失败提示并停止重发），同键并发解析合并为一次模块加载——此前「前端请求 → 解析失败不缓存 → 广播 → 前端再请求」互相喂养成活锁，加载即崩的插件会瞬间打爆日志。
- @koishi-ce/core@1.0.0

## 1.0.4

### Patch Changes

- f63650b: 修复三处被测试噪声掩盖的产品缺陷：
    - `createApp` 中 `provide("baseDir")` 被 cordis 3.18 构造器自带的 `baseDir = cwd()` 自有属性遮蔽，插件读到的 `ctx.baseDir` 恒为进程 cwd 而非配置文件目录；现改为在 provide 之前直接赋值（provide 之后该属性会被访问子接管、裸赋值失效）。
    - 根作用域停机/销毁期间，插件的批量卸载不再回写为 `~` 前缀键并触发写盘——此前该路径仅靠 logger 崩溃与 `process.exit` 抢在防抖落盘之前才未造成「整份配置被停用」的事故。
    - 插件生命周期日志（apply/unload/reload）在停机销毁期 logger 服务已释放时不再抛 TypeError。
- @koishi-ce/core@1.0.0

## 1.0.3

### Patch Changes

- 6f77b35: 修复市场装完插件同进程解析失败（Bun 父目录快照缓存），并为 console / core / loader 三个上游 peer 名新增占位 shim

    根因实证：Bun 对失败的解析按「父目录快照」做进程内缓存——解析失败时只要包的直接父目录（node_modules 或 node_modules/@scope）已存在，该目录内容列表即被缓存，包落盘后同进程内该包任何形态、任何解析 API（createRequire.resolve / Bun.resolveSync）都永久失败（生产装完插件报 failed to resolve / cannot resolve plugin、重启即消的原因；开发环境因依赖已在 node_modules 而无法复现）。
    - registry：resolvePackageJson 改为全程纯 fs 探测（装前探测零解析 API 调用，消除污染源），isResidentInCache 下沉至本包供 config / market 共用；LocalScanner 跳过带 upstreamShim 标记的占位包
    - loader：resolvePlugin 对裸名候选在 Bun.resolveSync 失败后纯 fs 沿 node_modules 链定位包目录、按 manifest（bun→require→node→default 条件序）计算入口绝对路径——require 绝对路径不受快照影响，装完插件无需重启即可加载
    - config：parsePackage 驻留判断弃用裸名 require.resolve（负缓存假警源），改用 isResidentInCache
    - market：installer 改用下沉后的 isResidentInCache
    - create-koishi-ce 模板：新增三行 npm alias——@koishijs/plugin-console → @koishi-ce/console-shim@^5.30.11、@koishijs/core → @koishi-ce/core-shim@4.18.11（loader peer 精确锁，不带 ^）、@koishijs/loader → @koishi-ce/loader-shim@^4.6.11；无占位时 Bun 的 peer 自动安装会把 npm 官方 console / core / loader 全家桶拉进下游实例形成双实例

    注意：@koishi-ce/console-shim、@koishi-ce/core-shim、@koishi-ce/loader-shim 为新包（在 changesets ignore 中，版本冻结），发布须先于本版 create-koishi-ce，否则下游安装 alias 解析不到。
- @koishijs/core@4.18.11

## 1.0.2

### Patch Changes

- bcfbe4e: 修复 Bun 运行时下市场安装上游插件的两大报错：postgres 等「exports 带 `bun` 条件指向 ESM」的包被上游 CJS 驱动链 require 到 ESM namespace，esbuild 的 `__toESM(mod, 1)` interop 无条件把整个 namespace 当 default，`@minatojs/driver-postgres` 据此抛 "is not a function ... is an instance of Module"——loader 现于加载插件前遍历其依赖树，对「Bun require 实际命中入口 ≠ Node require 语义入口」的包把后者预置进 `require.cache`（无分歧零副作用，ESM import 侧不受影响）；market 安装器装完插件报 `ResolveMessage: Cannot find module`（Bun 负缓存污染裸名）的旧版本驻留判定改走 resolvePackageJson + require.cache 目录前缀扫描。

## 1.0.1

### Patch Changes

- c9f7ef5: worker 启动流程新增端口预检：应用创建前探测 server 插件声明的端口区间（按包名识别，覆盖 vendored 包与上下游命名），全部被占时只输出一行提示并以退出码 1 干净退出——此前绑定失败会以 cordis 错误事件触发依赖 server 服务的全部插件连锁 dispose，刷出大片堆栈噪音。loader 顺势导出 `resolvePlugin` / `pluginCandidates` 供 worker 复用插件解析。
