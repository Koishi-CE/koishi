# tooling/

本目录是本仓的**工程工具集**：门禁检查、发布链与沙盒生成的 TypeScript 脚本，Bun 直跑。工具不进 npm 发布范围，也不被任何运行时代码消费——改动这里只影响开发 / 门禁 / 发布体验，不影响框架与插件本体。

## 通用约定

- **零第三方依赖**：只用 `node:*` 内置模块与 Bun 全局 API（`Bun.Glob` / `Bun.YAML` / `Bun.JSONC` / `Bun.semver` 等），不占 devDependencies；CLI 旗标统一用 `node:util` 的 `parseArgs`（strict 模式）解析。
- **共享底层在 shared/**：`workspace.ts`（仓库根 / workspaces 包发现 / catalog 解析）与 `exec.ts`（进程执行、win32 npm shim 包装、有界并发池）。三个子目录一律复用，不再各写一套——新脚本先看这里有什么。
- **bun 直跑**：入口均为单文件脚本，优先经根 package.json 的 script 调用（`bun run sandbox` 等），也可直接 `bun tooling/<子目录>/<入口>.ts` 执行。
- **不进门禁 typecheck**：`tooling/` 不在任何 tsconfig include 内，目录下的 [tsconfig.json](./tsconfig.json) 仅供编辑器语言服务命中。
- **带回归测试**：可测逻辑在同级 `*.test.ts`（`shared/`、`sandbox/`、`release/` 均有），随全仓 `bun test` 运行。
- **头部注释即文档**：每个入口脚本用 JSDoc 块写清用途与用法，本 README 只做索引——细节冲突时以脚本注释为准。

## 目录总览

| 子目录                 | 调用方式                                    | 用途                                                      |
| ---------------------- | ------------------------------------------- | --------------------------------------------------------- |
| [checks/](./checks/)   | `bun run check:*`（已并入 `bun run check`） | 门禁检查脚本：词典 / vue 类型基线 / 包纪律 / console 接线 |
| [shared/](./shared/)   | 被其余子目录导入                            | 仓库根与包发现 / catalog 解析 / 进程执行公共底层          |
| [release/](./release/) | `bun run release <命令>`                    | 发布链：status / version / build / test / notes / publish |
| [sandbox/](./sandbox/) | `bun run sandbox`                           | 在工作区之外生成真实可运行的 koishi-ce 沙盒实例           |

## checks/ — 门禁检查脚本

三个零依赖脚本，均已并入 `bun run check`（门禁七段的构成见 [开发手册](../docs/guides/development.md) §4）：

| 脚本              | script 名              | 检查内容                                                                         |
| ----------------- | ---------------------- | -------------------------------------------------------------------------------- |
| locales.ts        | `check:locales`        | 词典键对齐（以 zh-CN 为基准）/ 语种齐全 / 假翻译（非中文语种的叶值仍为中文）     |
| packages.ts       | `check:packages`       | 包名纪律（一律 `@koishi-ce/*`）/ 元数据统一 / ESM-only / 依赖方向 / catalog 纪律 |
| console-wiring.ts | `check:console-wiring` | console 类型源头共享的接线与 paths 层对账                                        |

发现任何问题退出码置 1；具体规则与豁免清单见各脚本头部注释。

另有一份非脚本的 [no-double-cast.grit](./checks/no-double-cast.grit)：双重断言（`as unknown as` / `as any as`）闸门，以 Biome GritQL 插件形态随 `bun run lint`（`biome check .`）执行——全量硬拦、无基线，确属务实妥协的用行内 `// biome-ignore lint/plugin/no-double-cast: <理由>` 豁免；测试文件、vendor 与 vendored 包由根 biome.json 的插件级 `includes` 负向 glob 豁免。

## release/ — 发布工具链

版本由 changesets 管理，本工具编排发布链原子步骤：

```bash
bun run release status             # 概览：pending changeset、本地版本 vs registry、发布序
bun run release version            # 消费 .changeset/ 条目（含控制台联动升版 + 刷新 lockfile）
bun run release build              # 根 tsdown + 宿主控制台总装 + 各 webui 插件前端 dist
bun run release test               # 自有用例子集（bun test --isolate）
bun run release notes              # 生成里程碑 Release 正文骨架（写 stdout，进度走 stderr）
bun run release publish            # registry 比对 → 拓扑序 bun pm pack + npm publish
```

常用旗标：`--dry-run` 只打印计划；`--only <包名>` 补发漏发 / 重发坏版本；`--commit` 提交版本变更。任何一步失败立即中断并保留现场，重跑幂等。

铁律：**一切发布走本发布链，禁止手动 `npm publish`**（发布链在发包前把 `workspace:*` / `catalog:` 改写为真实版本并终局断言无残留，手动发布绕开这道防线会把本地协议带上 npm，下游 install 全炸）。流程与约定详见 [发布流程](../docs/process/release.md)；发布链的版本提交是全仓唯一允许直推 `main` 的路径（其余改动走 PR，见 [开发手册](../docs/guides/development.md) §2）。

## sandbox/ — 外部沙盒实例生成器

在工作区之外生成由本仓 workspace 包组成的可运行实例，用于「先测试再发包」：数据写回、市场装插件等运行时副作用全部落在沙盒目录，工作区零污染。

```bash
bun run sandbox [目录]             # 链接模式（默认）：为 workspace 包建 junction，改 src → build 后实例即刻生效
bun run sandbox [目录] --pack      # 打包模式：逐包 bun pm pack → 真实 bun install（发布物终验，预演发布面）
bun run sandbox -- --force         # 清空重建（仅限本工具生成的目录）
bun run sandbox -- --start         # 生成完成后立即在本进程前台拉起实例
bun run sandbox --help             # 用法说明
```

默认落点为工作区同级 `Debug/koishi-ce-sandbox`（本地调试产物统一收在 `Debug/`）。两种模式的机理、已知坑与启动方式详见 [开发手册 §10](../docs/guides/development.md)。与本仓 `plugins/webui/sandbox` 插件（控制台内嵌调试沙盒）无任何关系。

## 新增工具时

- 放进对应主题子目录（或新建子目录），单文件入口 + 头部 JSDoc 写清用法（现有脚本即模板：SPDX 头 + 用法块）。
- 遵守通用约定：零第三方依赖、bun 直跑、可测逻辑配 `*.test.ts`、共享需求先查 `shared/`。
- 高频入口挂到根 package.json 的 scripts：门禁类命名 `check:*`，流程类用动词（如 `sandbox`、`release`）。
- 相关流程落在 docs/ 时，回本 README 补一条索引。
