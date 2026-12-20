# @koishi-ce/scripts

## 1.2.4

### Patch Changes

- 0563252: 迁移至单轨 TypeScript 7.1：移除 `@koishi-ce/console-builder` 对旧版 `typescript` 的隐式依赖（注入 SFC `registerTS` 与 `script.fs` 适配）、修正 `@koishi-ce/registry` 中 `mapLimit` 在 TS 7.1 下的 `Promise<Awaited<R>[]>` 返回类型推断、更新 `@koishi-ce/scripts` 脚手架模板为 `typescript@^7.1.2`。

## 1.2.3

### Patch Changes

- e9258a1: 验证 npm OIDC 信任配置：本批 27 个包的 latest 仍是 OIDC 上线前由本机人工发布的，从未经 CI 走过可信发布，它们的信任配置也就从未被验证过。npm 规定新建的信任配置必须在 2 天内完成首次成功发布，否则失效且不可编辑——所以「提前配好」没有意义，只能配一批、马上发一批。

    本补丁的唯一目的，是让这批包各完成一次经 CI 的成功发布以验证配置（验证后长期有效），**无功能变更**。

    不在本批的两个例外（按仓库约束不动，其信任配置留待它们真正发版的批次再验证）：
    - shim 四包：`@koishi-ce/koishi-shim`、`@koishi-ce/console-shim`、`@koishi-ce/client-shim`、`@koishi-ce/components-shim`（changesets ignore，版本冻结跟随上游线）
    - vendored 三包：`@koishi-ce/plugin-http`、`@koishi-ce/plugin-proxy-agent`、`@koishi-ce/plugin-server`（预编译产物包，不走 tsdown）

## 1.2.2

### Patch Changes

- 434fea3: fix: 修复 `koishi-scripts version` 在 Bun 工作区（Windows）下找不到 changeset 命令、发布链第一环即中断的问题：changeset 二进制解析只探测 npm / pnpm / yarn 生成的 `.cmd` 批处理 shim，而 Bun 安装生成的 shim 为 `.exe`（bunx 垫片）——两级候选（项目本地 / 工作区根）全部落空后回退 PATH 裸名同样不可达，报「'changeset' is not recognized as an internal or external command」。现按「项目本地 → 工作区根」外层、「.cmd → .exe」内层两级遍历探测，npm 系与 Bun 两种安装形态均可命中，项目本地整体优先的语义不变。

## 1.2.1

### Patch Changes

- da5e8c0: 修复 `koishi-scripts build` 在宿主根 `packageManager` 钉 `bun@x` 时被 corepack 的 yarn/pnpm shim 拒绝执行（Unsupported package manager specification）的问题：external/ 子项目构建统一改用 `bun run build`（各项目自带 node_modules、build 脚本为纯净执行器，无需包管理器安装能力）。

## 1.2.0

### Minor Changes

- f35562c: 新增 `koishi-scripts update` 安全更新命令，模板接线为 `bun run update`：
    - 裸 `bun update` 是全树更新语义，会连带给市场安装的第三方插件与全部传递依赖重新求解，任一上游漂移都可能破坏运行时；下游项目实际需要跟随的只有 @koishi-ce/* 生态位。
    - update 命令以 @koishi-ce/* 为白名单显式执行 `bun update <pkg...>`，四行 npm alias 冻结线、市场安装的 koishi-plugin-* 与 bun-types 一律不碰。
    - 内置模板 scripts 挂载 `"update": "koishi-scripts update"`，模板 README 新增「更新依赖」小节并警示勿用裸 `bun update`。

## 1.1.0

### Minor Changes

- d1329eb: feat(create,scripts): 模板文本外置为真实文件，默认模板对齐官方实例预写策略，全面 Bun 化
    - **create-koishi-ce**：内嵌字符串模板全部迁移到 `src/template/` 真实文件（点文件存无点名、写入时映射），lib 产物与 src 直跑两种形态按相对路径定位；生成项目 package.json 新增 `packageManager: bun@<创建时版本>`；dev 脚本改 `NODE_ENV=development koishi start` 前缀写法（bun run 走 Bun Shell 跨平台，**移除 cross-env 依赖**）；koishi.yml 对齐官方实例——CE 控制台 / 基础插件全量预装（依赖数据库的 `~` 禁用），adapter / database 官方插件以 `~` 禁用条目**只预写不预装**（loader 跳过禁用条目，市场装后启用）；依赖表补入本次新增的五个再分发插件
    - **@koishi-ce/scripts**：setup 脚手架模板同样外置到 `src/template/`（shared / single / monorepo 三层 + `@@TOKEN@@` 占位渲染；biome 载荷以 `.tpl` 后缀存名防被识别为嵌套根配置）；脚手架全部 yarn 命令迁到 bun（根级批量构建走 `bun run --filter`），打印的后续步骤同步
