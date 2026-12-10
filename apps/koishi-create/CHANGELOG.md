# create-koishi-ce

## 1.10.1

### Patch Changes

- Updated dependencies [d66f60f]
- Updated dependencies [d66f60f]
    - @koishi-ce/utils@1.1.2

## 1.10.0

### Minor Changes

- 8359289: ### create-koishi-ce
    - 新增 `--docker`：按需生成 `Dockerfile`、`docker-entrypoint.sh`、`compose.yaml` 与 `.dockerignore`。采用可变工作区模式——容器内可在控制台插件市场安装 / 卸载 / 更新插件，`koishi.yml`、`package.json`、`bun.lock`、`node_modules` 与 `data/` 写回宿主目录，重启或重建容器不丢失。
    - 模板 `koishi.yml` 的 `server.host` 改为 `${{ env.KOISHI_HOST ?? '127.0.0.1' }}`：默认行为不变（仅本机监听），容器内设 `KOISHI_HOST=0.0.0.0` 才能被端口映射访问。
    - 模板 `console.open` 改为环境变量插值，并按字面比较 `'0'` / `'false'`（字符串 `"0"` 在 JS 中为真值），无浏览器环境设 `KOISHI_CONSOLE_OPEN=0` 关闭自动打开。
    - 模板 README 增加容器部署章节：目录级挂载（禁止单文件挂载 `koishi.yml`）、端口与时区、权限、锁文件、缓存卷、命名卷模式与备份。

    ### @koishi-ce/koishi
    - CLI 父进程现在把 `SIGTERM` / `SIGINT` 转发给 worker，并在收到停止信号后无条件跟随退出（不再触发 daemon 的自动重启）。容器内父进程即 PID 1，这是 `docker stop` 能干净退出的前提；本地 Ctrl+C 的重复信号由 worker 侧 daemon 幂等处理。

### Patch Changes

- @koishi-ce/utils@1.1.1

## 1.9.2

### Patch Changes

- 522f1da: fix: overrides 兜底层补收裸名社区包 `koishi-plugin-puppeteer` → `@koishi-ce/plugin-puppeteer`

    CE 以改名包再分发上游裸名社区包时，原包的落盘版本永远满足不了第三方插件的
    `koishi-plugin-<名>` 声明，没有归属的 peer 会被包管理器自动装下——CE 宿主里就此凭空
    多出官方实现。`koishi-plugin-market-tracker` 的 `peerDependencies` 声明了
    `koishi-plugin-puppeteer@^3.9.0`，实测（Bun 1.4.2）该 peer 会被自动装下并连带
    `@koishijs/canvas` / `puppeteer-core` / `puppeteer-finder`；CE 侧的实现是
    `@koishi-ce/plugin-puppeteer`（同名 `puppeteer` 服务），故按需收录进 overrides。
    - `apps/koishi-create`：新增 `RENAMED_COMMUNITY_OVERRIDES` 表（按需收录，收录条件是
      「有第三方插件把该裸名写进 peer / dependencies」），与既有的同名再分发表合并进
      `buildUpstreamOverrides()`，清单 41 → 42 名；
    - `tooling/sandbox`：同款清单同步（对账测试防漂移）；
    - 文档与测试同步（`packages/shim/README.md` 三层防线、`docs/reference/architecture.md`、
      `AGENTS.md` 铁律 9）。

    注意 overrides 会连带静默顶替用户的显式直连声明：实测 Bun 遇到冲突既不报错也不提示
    （npm 会抛 EOVERRIDE），即模板项目里装不上官方同名实现——这是 CE 生态的取舍。

## 1.9.1

### Patch Changes

- Updated dependencies [13b6aff]
    - @koishi-ce/utils@1.1.1

## 1.9.0

### Minor Changes

- f644c05: 拆分 `packages/web/client`：宿主 SPA 独立为 `@koishi-ce/console-app`，浏览器侧源码目录统一为 `src/`

    继 node 侧构建器（`@koishi-ce/console-builder`）之后，本次把 `packages/web/client` 的最后一块异质职责——**宿主 SPA 源码**（原 `app/` 子目录）——拆为独立包 `packages/web/app`（`@koishi-ce/console-app`）。`@koishi-ce/client` 由此收窄为纯粹的浏览器运行时库。同批将三处浏览器侧源码目录统一为 `src/`（全仓约定：包的源码一律 `src/`）。
    - `@koishi-ce/console-app`（新增，AGPL-3.0）：应用源码在 `src/`（`src/index.html` + `src/index.ts`），只发布源码、不走 tsdown。由宿主总装（构建期）与 devMode（运行期）以 `src/` 为 vite root 消费，**故必须可发布**——devMode 是面向下游用户的 console 配置项，运行期要在 npm 安装形态下找到这份源码。
    - `@koishi-ce/client`：`files` 改为 `src` + `global.d.ts`，描述改为「浏览器运行时库」。**包名、导出名与 `global.d.ts` 位置一律不变**，浏览器侧 API 零变更；源码目录 `client/` → `src/`（`main` / `exports` / 内部跳包相对导入同步），宿主 SPA 的发布节奏自此与库解耦（改首页布局不再牵动库版本号）。
    - `@koishi-ce/components`：源码目录 `client/` → `src/`（`main` / `exports` 同步）；顺带清掉 `files` 里从未存在的 `tsconfig.client.json` 死项（审计报告 §4.2 B5 已登记）。
    - `@koishi-ce/console-builder`：`locateApp()` 改为解析 `@koishi-ce/console-app` 的 `src/`（原为 `@koishi-ce/client` 下的 `app/` 子目录），并新增对该包的依赖；`collectWorkspaceAliases()` 对无入口的包跳过裸名映射（原实现会生成指向不存在目录的假路径），裸名对插件包仍优先落到 `client/index.ts`。总装与开发服务器两条链路照旧共用该定位点。
    - `@koishi-ce/plugin-console`：`devMode` 分支改为按包名解析 `@koishi-ce/console-app` 的 `src/`，新增其可选 peer 与 devDep（与既有 `@koishi-ce/client` 可选 peer 同形）；`files` 去掉从不存在的 `app` 死项。未开启 devMode 的部署不受影响。
    - `create-koishi-ce`：内置模板 devDependencies 预置 `@koishi-ce/console-app`，保证新项目开箱即用的 `devMode` 仍可用。
    - 顺带补齐 eslint 对宿主 SPA `.vue` 的覆盖（此前 glob 为 `packages/web/*/client/**`，`app/` 目录从未被 `lint:client` 检查），并修掉由此暴露的 4 处 `v-for` 缺 `key`——其中 `layout.vue` 的 `:key="menu"` 让同一列表的所有项共用同一个 key（非 `v-for` 变量），属真实反模式。

    **唯一不改名的例外**：`plugins/webui/*/client/`。该子路径（`@koishi-ce/plugin-config/client`）是插件生态跳包引用彼此的公开面，上游与 npm 产物均以它为准；`packages/web/{app,client,components}` 改名后与上游的文件名集合不再两两对应，`tooling/upstream-audit` 对这三个目录退化为单边清单（映射注记已同步），port 时按 `src/` → 上游 `client/`（或 `app/`）手工对位。
- 549520e: 拆分 `packages/web/client`：node 侧构建器独立为 `@koishi-ce/console-builder`

    `packages/web/client` 此前同时承载浏览器运行时库、宿主 SPA 源码、node 侧构建器与宿主总装脚本，四种职责共用一个版本号与一次发版。本次把其中 **node 侧**部分拆为独立包 `packages/web/builder`（`@koishi-ce/console-builder`），使浏览器运行时库不再连带拉入 vite / unocss / sass / typescript。
    - `@koishi-ce/console-builder`（新增）：`build(root)` 单插件前端构建、`createServer(baseDir)` 开发服务器、`koishi-console` CLI（`bin` 名不变）。宿主总装脚本迁入 `src/assemble.ts` 并由 CLI 无参分支调用，**顺带修复了 npm 安装形态下总装分支不可用的问题**（原 `scripts/` 不在 `files` 白名单内）；总装现在会在非仓库形态下显式报错，而不是把产物写到无关路径。
    - `@koishi-ce/client`：`exports` 的 `./lib`、`./bin` 与 `bin` 字段移除，`files` 收窄为 `app` / `client` / `global.d.ts`，构建工具依赖全部移出。**浏览器侧 API 与源码路径（`client/`、`app/`、`global.d.ts`）一律不变**，无运行时行为变更。`./lib` 与 `koishi-console` 属构建工具面而非运行时 API，消费者请改用 `@koishi-ce/console-builder`；两者均为 `^1.0.0` 线兼容变更故按 minor 发布。
    - `@koishi-ce/plugin-console`：devMode 的 Vite 开发服务器改从 `@koishi-ce/console-builder` 动态导入，新增可选 peer（与既有 `@koishi-ce/client` 可选 peer 同形），未开启 devMode 的部署不受影响。
    - `create-koishi-ce`：内置模板 devDependencies 预置新增 `@koishi-ce/console-builder`，保证新项目开箱即用的 `devMode` 仍可用。

## 1.8.0

### Minor Changes

- ddc4cfe: 模板预置 `overrides` 兜底层：41 个上游名强制重定向到 CE 对应包。

    六行钉名依赖「落盘版本满足声明范围」，第三方插件声明钉名清单外的上游名（如 dependencies 直接依赖 `@koishijs/plugin-admin` / `@koishijs/utils`）或超出冻结线的范围（如未来上游升线后的 `^6`）时官方包仍会落盘。overrides 是包管理器级的强制重写，不看版本满足性，与钉名构成双层防线（napuketto 事件 2026-09-19 后的收口）。清单 = CE 已再分发且官方同名的包，逐一 npm view 核实；`plugin-cron`（上游是裸名社区包）与 CE 原创包不在列，不拦官方生态的真实依赖。sandbox 生成器（tooling/sandbox）同步同款清单，对账测试防漂移。

## 1.7.0

### Minor Changes

- 9ab750c: 模板新增 `@koishijs/client` / `@koishijs/components` 两行上游名钉名（指向新 shim 包 `@koishi-ce/client-shim` / `@koishi-ce/components-shim`）。

    第三方 webui 插件常把这两个名字写进 **dependencies**（非 peer）——2026-09-19 经 koishi-plugin-adapter-napuketto 实证：市场安装后 npm 官方 client 5.30.11 与 components 1.5.22 落盘根 node_modules，与 CE 前端库形成双实例。钉名后 Bun 的满足性判定（看落盘版本）将其解析到 CE 对应包，官方全家桶不再落盘。

    新 shim 包首版须随本次发布一起上 npm（发布顺序：shim 先于 create-koishi-ce）。

## 1.6.4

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
    - @koishi-ce/utils@1.1.0

## 1.6.3

### Patch Changes

- 978411f: 添加插件列表兼容嵌套 monorepo 工作区，扫描改为 workspaces 声明驱动：
    - 未启用插件的收录不再硬编码「external/ 一级」，以宿主 package.json 的 workspaces 通配为唯一真相源展开（正/负模式、清单文件锚点、win32 路径归一）——声明写多深，列表就能看多深，克隆到 external/ 的 monorepo 形态插件（packages/ 子包在二级及更深）无需平铺即可见可启用；声明缺失 / 非法时回退约定目录。
    - 顺带修复 plugins/ 一级目录下未启用自建包的可见性盲区（同受声明覆盖）。
    - 内置模板 workspaces 升级为 globstar + 负向排除写法：`["plugins/*", "external/**", "!external/**/node_modules/**"]`——Bun 原生支持完整 glob 语法，三行替代上游生态的多层枚举，node_modules 残留（跨包管理器搬迁）被排除在 workspace 成员之外。

## 1.6.2

### Patch Changes

- f35562c: 新增 `koishi-scripts update` 安全更新命令，模板接线为 `bun run update`：
    - 裸 `bun update` 是全树更新语义，会连带给市场安装的第三方插件与全部传递依赖重新求解，任一上游漂移都可能破坏运行时；下游项目实际需要跟随的只有 @koishi-ce/* 生态位。
    - update 命令以 @koishi-ce/* 为白名单显式执行 `bun update <pkg...>`，四行 npm alias 冻结线、市场安装的 koishi-plugin-* 与 bun-types 一律不碰。
    - 内置模板 scripts 挂载 `"update": "koishi-scripts update"`，模板 README 新增「更新依赖」小节并警示勿用裸 `bun update`。

## 1.6.1

### Patch Changes

- 33efc85: 内置模板依赖清单补上 @koishi-ce/plugin-welcome：欢迎页独立插件化时只在模板 koishi.yml 预写了条目，package.json 依赖漏装，新生成的项目开箱即报插件解析失败。另新增模板 koishi.yml 预写条目与依赖清单的对账测试，防止同类漏装再犯。

## 1.6.0

### Minor Changes

- d5f806f: 内置模板的 scripts 补齐插件开发全链入口：新增 `clone`（克隆插件仓库到 `external/`）、`build`（串行构建 `external/`）、`release:version` / `release:dryrun` / `release`（changeset 消费 → 构建 → npm 发布三环，均为 `koishi-scripts` 子命令）；模板 README 同步修正 `new` 的实际落点（`external/` 而非 `plugins/`）并补构建发布说明。
- f90fa0a: 默认模板预写启用新插件 @koishi-ce/plugin-welcome（控制台组），生成的项目开箱即有欢迎页开屏动画。

## 1.5.0

### Minor Changes

- 8101067: 内置模板补齐本仓工作区全部插件，并重排为配置页导出形态：插件键带 uid 实例后缀，分组带中文 `$label` / `$collapsed` 元数据。dependencies 新增 @koishi-ce/plugin-broadcast、@koishi-ce/plugin-callme、@koishi-ce/plugin-echo 与 @koishi-ce/plugin-database-sqlite，devDependencies 新增 @koishi-ce/plugin-mock；其中 sqlite 默认启用（数据落 data/koishi.db），开箱即得数据库；broadcast / callme 依赖数据库、mock 属开发用，均以 ~ 禁用预写。

## 1.4.0

### Minor Changes

- c2b990e: 内置模板补齐本仓工作区全部插件：dependencies 新增 @koishi-ce/plugin-broadcast、@koishi-ce/plugin-callme、@koishi-ce/plugin-echo（koishi.yml 预写进 group:basic，依赖数据库的前两者默认禁用）与 @koishi-ce/plugin-database-sqlite（预装，koishi.yml 保持 ~ 禁用，配置页启用即可当数据库用，无需市场安装）；devDependencies 新增 @koishi-ce/plugin-mock（group:develop 禁用预写）。

## 1.3.1

### Patch Changes

- 11aabfe: refactor(create): 交互层从 prompts 迁移到 @clack/prompts
    - 移除 `prompts` 与 `@types/prompts`（clack 自带 TS 类型，无需 `@types/*` 包）
    - 项目名输入与各类确认改用 `@clack/prompts` 的 `text` / `confirm`：Ctrl+C 优雅返回取消符号（不再抛 SIGINT 堆栈），项目名校验内联进 `validate`
    - 测试 mock 同步切换至 `@clack/prompts`（按 prompt 类型分发的可编程答案队列不变）
- 5b65d63: refactor(create): 移除 yargs-parser 与自研 tar 解析，命令行与模板解包改用社区包 / 标准工具
    - 命令行解析换用 `node:util` 的 `parseArgs`（Bun 内置同一 API），移除 `yargs-parser` 与 `@types/yargs-parser`；未知选项由静默忽略改为明确报错
    - 远程模板解包改用 `giget`（其解压实现内联打包 `tar`，零传递依赖）：tarball 先落本地缓存再解压到目标目录，按 npm tarball 惯例剥离顶层 `package/` 目录，自带路径穿越防护；不再维护自研 ustar / pax 解析
    - 原自研 tar 的打包侧（`tarPack`）保留为测试专用 fixture 构造器（`src/__tests__/tar-pack.ts`），随附数字字段与 pax 头兼容修复（对齐 node-tar 解析约定）；相应单测收敛到 run-remote 端到端用例

## 1.3.0

### Minor Changes

- d1329eb: feat(create,scripts): 模板文本外置为真实文件，默认模板对齐官方实例预写策略，全面 Bun 化
    - **create-koishi-ce**：内嵌字符串模板全部迁移到 `src/template/` 真实文件（点文件存无点名、写入时映射），lib 产物与 src 直跑两种形态按相对路径定位；生成项目 package.json 新增 `packageManager: bun@<创建时版本>`；dev 脚本改 `NODE_ENV=development koishi start` 前缀写法（bun run 走 Bun Shell 跨平台，**移除 cross-env 依赖**）；koishi.yml 对齐官方实例——CE 控制台 / 基础插件全量预装（依赖数据库的 `~` 禁用），adapter / database 官方插件以 `~` 禁用条目**只预写不预装**（loader 跳过禁用条目，市场装后启用）；依赖表补入本次新增的五个再分发插件
    - **@koishi-ce/scripts**：setup 脚手架模板同样外置到 `src/template/`（shared / single / monorepo 三层 + `@@TOKEN@@` 占位渲染；biome 载荷以 `.tpl` 后缀存名防被识别为嵌套根配置）；脚手架全部 yarn 命令迁到 bun（根级批量构建走 `bun run --filter`），打印的后续步骤同步

## 1.2.1

### Patch Changes

- 4298163: 模板的上游名 npm alias 收敛为两包四名：`@koishijs/core` 与 `@koishijs/loader` 两行 alias 改指 `@koishi-ce/koishi-shim`（`@koishi-ce/koishi` 是 core + loader 的合并再导出、与上游 koishi 主包同构，named 导出全覆盖），不再引用已废弃的 `@koishi-ce/core-shim` / `@koishi-ce/loader-shim`；模板 README 同步更新。shim 体系同步重组：workspace 占位与发布 shim 统一迁入 `packages/shim/`，`packages/node/` 恢复纯功能包职责。

## 1.2.0

### Minor Changes

- 6f77b35: 修复市场装完插件同进程解析失败（Bun 父目录快照缓存），并为 console / core / loader 三个上游 peer 名新增占位 shim

    根因实证：Bun 对失败的解析按「父目录快照」做进程内缓存——解析失败时只要包的直接父目录（node_modules 或 node_modules/@scope）已存在，该目录内容列表即被缓存，包落盘后同进程内该包任何形态、任何解析 API（createRequire.resolve / Bun.resolveSync）都永久失败（生产装完插件报 failed to resolve / cannot resolve plugin、重启即消的原因；开发环境因依赖已在 node_modules 而无法复现）。
    - registry：resolvePackageJson 改为全程纯 fs 探测（装前探测零解析 API 调用，消除污染源），isResidentInCache 下沉至本包供 config / market 共用；LocalScanner 跳过带 upstreamShim 标记的占位包
    - loader：resolvePlugin 对裸名候选在 Bun.resolveSync 失败后纯 fs 沿 node_modules 链定位包目录、按 manifest（bun→require→node→default 条件序）计算入口绝对路径——require 绝对路径不受快照影响，装完插件无需重启即可加载
    - config：parsePackage 驻留判断弃用裸名 require.resolve（负缓存假警源），改用 isResidentInCache
    - market：installer 改用下沉后的 isResidentInCache
    - create-koishi-ce 模板：新增三行 npm alias——@koishijs/plugin-console → @koishi-ce/console-shim@^5.30.11、@koishijs/core → @koishi-ce/core-shim@4.18.11（loader peer 精确锁，不带 ^）、@koishijs/loader → @koishi-ce/loader-shim@^4.6.11；无占位时 Bun 的 peer 自动安装会把 npm 官方 console / core / loader 全家桶拉进下游实例形成双实例

    注意：@koishi-ce/console-shim、@koishi-ce/core-shim、@koishi-ce/loader-shim 为新包（在 changesets ignore 中，版本冻结），发布须先于本版 create-koishi-ce，否则下游安装 alias 解析不到。

## 1.1.0

### Minor Changes

- 770d611: 修复 create-koishi-ce 生成全官方生态项目的根本缺陷：默认模板此前直接下载上游官方 @koishijs/boilerplate 解包，产物依赖全是 npm 官方包（koishi / @koishijs/_，559 包），完全绕开 @koishi-ce 再分发生态，且官方 market 在 Bun 下因 get-registry 依赖直接崩溃。默认模板改为内置的纯 @koishi-ce 依赖集（Bun 运行时、预配 registry.koishi.chat 市场镜像源、不预装本仓无再分发的 adapter / database，官方版可后续从市场安装）；--template 保留为远程模板逃生舱。配套新增 @koishi-ce/koishi-shim（版本冻结 4.18.x 线，不随 changesets 演进），模板以 npm alias "koishi": "npm:@koishi-ce/koishi-shim@^4.18.11" 钉住上游裸名——上游官方插件与社区 koishi-plugin-_ 的 peer `koishi ^4.x` 由此满足，市场安装不再拉入 npm 官方 koishi 形成第二份框架副本。plugin-market：安装清单护栏扩展，npm:@koishi-ce alias 声明与 workspace: 声明同等不可覆盖/删除。

## 1.0.1

### Patch Changes

- cab5689: 修复 `bunx create-koishi-ce` 在 Bun 运行时下 registry 探测崩溃（子进程退出码 1 导致脚手架中断）：既有实现按 user-agent 派生探测命令，bun 场景下执行不存在的 `bun config get registry` 后非 npm 分支直接 reject。现移除 `get-registry` 依赖，改为零子进程的原生探测——依次读环境变量 `npm_config_registry` → 项目 `.npmrc` → 用户 `~/.npmrc`，取首个合法 http(s) 地址，任何一步拿不到都静默回落官方源，探测路径不再可能打断主流程。
