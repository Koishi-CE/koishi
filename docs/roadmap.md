# 规划路线（roadmap）

> **状态：讨论稿（草案，2026-09-02 起草；2026-09-20 重构梳理）**——条目尚未经维护者逐条确认，不构成对外承诺；确认后逐项转入执行并滚动更新状态。
> 素材全部来自仓库实证（决策档案、git 历史、代码标记与目录实况），每条标注**目标 / 状态 / 依据**，可溯源。
> **本文结构**：1 阻塞项 · 2 进行中 · 3 计划与候选 · 4 已落地归档 · 5 近期收尾池。

## 1. 阻塞项（等待外部条件）

### 1.1 cordis 生态 4.x 跳代（Phase 5 重启）

- **目标**：cordis / minato / @cordisjs/* 整体升入 4.x / 1.x 内洽线，并以 tsdown 从 `@cordisjs/plugin-server` 1.x 重建 vendored `plugins/infra/server`。
- **状态**：阻塞。2026-08-27 实证：`@satorijs/core@4.6.0` 内部携带 cordis ^3（无 cordis 4 线），同进程双 DI 容器并存、服务注入互相不可见，14/20 测试文件失败，已整体回退至 3.x 内洽线。
- **补记（2026-09-10 首次上游巡检复核）**：重启条件仍未满足——`@satorijs/core@4.6.0`（npm latest）依赖 cordis ^3.18.1；cordis npm latest 为 `4.0.0-rc.10`（RC 未 stable）；上游 koishi master 无 cordis 4 迁移迹象（基线 4.18.11 后仅 1 个测试提交）。minato 线（仓库已改名 cordiverse/database）3 线止步于 driver-memory 3.7.0 / driver-sqlite 4.7.0，master 全量 4 线。详见 [process/upstream.md](process/upstream.md) 巡检日志。
- **补记（2026-10-30 复核）**：重启条件仍未满足——cordis npm latest 已至 `4.0.0-rc.12`（仍 RC 未 stable，较上轮 +2 个 rc）；`@satorijs/core` npm latest 仍依赖 `cordis ^3.18.1`；本轮仅核对 npm dist-tags 与依赖声明，未做全量巡检。
- **补记（2026-12-20，Stage 1 落地与 4.x 复核）**：`@satorijs/core` 已按方案 A 在 cordis 3.18.1 内洽线上完整内化至 `packages/node/core/src/satori/`（同步移除 `@satorijs/core` 外部依赖与 `patches/@satorijs%2Fcore@4.6.0.patch`，并内收 `#1525` 的 `Bot.dispose` 防护），原 `@satorijs/core` 导致的双 DI 容器技术阻塞已消除。同期对 `cordis@4.0.0-rc.15` / `minato@4.0.1` / `@cordisjs/plugin-http@1.5.2` / `@cordisjs/plugin-server@1.7.0` 的复核表明：`cordis` 4 仍为 RC 未 stable，且对现有 Koishi 4.18 插件市场兼容性冲击过大，故 Phase 5 升 4.x 暂缓，待时机成熟再作为 2.0 线推进。
- **重启条件（满足其一）**：cordis 4 发布 stable 且 2.0 线兼容性方案确定；或上游 koishi 官方启动 cordis 4 迁移（本仓已完成 `@satorijs/core` 内化，届时可直接基于内化层推进）。
- **依据**：[decisions/upgrade-plan.md](decisions/upgrade-plan.md) Phase 5 节；AGENTS.md 硬性约束 3。

### 1.2 `@koishijs/*` 上游冻结包跟随

- **目标**：~~宿主 console 插件的类型引用 `@koishijs/plugin-server-proxy` 随上游发布节奏跟进——这是全仓仅剩的一处上游名外部依赖。~~
- **状态**：**已达成并关闭（2026-09-30）**。该类型引用改用上游薄壳的转发源 `@cordisjs/plugin-server-proxy`（零依赖零 peer，MIT）；薄壳 `@koishijs/plugin-server-proxy` 及其 `peerDependencies: koishi ^4.17.6` 诱发的官方 koishi 全家桶（`koishi` + 7 个 `@koishijs/*`，共 9 个包）随之退出依赖树，`check:packages` 的上游名豁免同步退休——全仓上游名外部依赖自此清零。原「跟随上游」路径不再需要：上游包只是 `export * from '@cordisjs/plugin-server-proxy'` 的薄壳。历史依赖已全部解决：测试 memory 驱动已 CE 化（`@koishi-ce/plugin-database-memory`，`plugins/infra/memory`）、market client 对 npm 包 `@koishijs/market` 的依赖已随 vendor 化解除（d8ce130）、analytics 曾用的 `@koishijs/assets` 已随依赖清理消失。
- **依据**：[decisions/dependency-audit.md](decisions/dependency-audit.md) §2A；AGENTS.md 硬性约束 2（导入纪律）。

### 1.3 服务归属反查的上游根治（待 cordis 4 stable）

- **目标**：`ctx.provide()` 注册的服务（loader、hmr 的 watcher 等）在 cordis 中不记录提供者（store 侧 `source: null`），从服务实例 descriptor 反查归属从来读不到（已对照 cordis 3.13 / 3.18 实证，非 3.18 regression）；上游 webui 的 `services.ts` 同款缺陷，官方用户同样看到「必需服务未加载」。待 cordis 4 stable 后：复核其归属标记形态（tracker / origin 可能再变），必要时适配本仓 `getServiceContext()`；若上游仍未修，向 koishijs/webui 提行级修复 PR（descriptor 查询补属性访问）。
- **状态**：阻塞，等 cordis 4 stable（或 1.1 的重启条件任一满足）。CE 侧已由 `getServiceContext()` 统一根治（5f4dcd2，config 服务上报与 insight 依赖图三处消费），本条目只余 4.x 复核与上游回馈。
- **依据**：`packages/node/core/src/context/index.ts` 的 `getServiceContext()`（JSDoc 记有语义边界与实证）；提交 5f4dcd2。

## 2. 进行中

### 2.1 依赖面原生化精简

- **目标**：能用 Bun / node 原生能力替代的外部依赖持续删除，压缩依赖面与安全审计面。
- **状态**：进行中。近期已移除：execa / p-map（d236e27）、envinfo / which-pm-runs（4b07454）、create-koishi-ce 的 yargs-parser / tar / prompts / kleur / giget（5b65d63 等，改 Bun 内置 + @clack/prompts + Bun.Archive + picocolors）。原「后续候选」`fs-extra`（koishi-scripts）与 `dotenv`（loader）已于 2026-08-29 随 048e3ba、d6b4093 删除。2026-09 后续：workspace 包直接依赖的 chokidar 已清零（hmr 换 @parcel/watcher 原生绑定、explorer 上游逐字继承的死依赖整体移除），js-yaml 链已删依赖清零；registry 的版本排序已局部改用 `Bun.semver.order`；当前无排队候选。
- **依据**：git 历史代表提交如上；[decisions/upgrade-plan.md](decisions/upgrade-plan.md) Phase 1；[decisions/dependency-audit.md](decisions/dependency-audit.md) 后续变化补记。

## 3. 计划与候选

（当前无待评估候选，原 3.1 已于 2026-12-20 落地归档。）

## 4. 已落地归档

原「计划与候选」中已完成的条目移此存档，细节以对应文档为准：

- **单轨 TypeScript 7.1 迁移与 tsc6 退役**（2026-12-20 落地）：根 `devDependencies` 收口为单一 `typescript@^7.1.2`，移除 `@typescript/native` alias、`@typescript/typescript6`、`typecheck:legacy` 与 `ts7` 脚本，并清理 `.fallowrc.jsonc` / `.github/dependabot.yml` 特判及 `koishi-scripts` 模板。上游 3.x 冻结包 `minato@3.7.0` 与 `@satorijs/core@4.6.0` 的两处逆变 `.d.ts` 签名以 `patchedDependencies` 修补，保住 `strictFunctionTypes: true` 全套严格门禁。

- **CI 门禁流水线**（2026-09-10 落地）：`.github/workflows/ci.yml` 三并行 job——`gate`（build → 宿主前端 → check → test + Codecov 覆盖率）、`client`（宿主 + 全部 webui 插件前端构建）、`fallow`（死代码与依赖审计，2026-09-11 由 knip 迁移至 fallow）；词典与文档链接检查同批并入 `bun run check`。详见 [guides/development.md](guides/development.md) §4。另有 triage.yml 自动分诊（issue 指派 / PR 路径打标）已另批落地。
- **CI 门禁 turbo 化与 merge queue**（2026-09-28 ruleset 起用 merge queue；2026-10 门禁整体迁入 turbo 任务图）：三个必需状态检查 job 全部改为经 turbo 调度（构建 / check 四组 / test 的依赖与并行关系集中在根 `turbo.jsonc`），远程缓存凭据走 OIDC、跨 run 复用，覆盖率经 Codecov 上报。任务图、缓存口径与 merge queue 语义见 [guides/development.md](guides/development.md) §4。
- **上游同步常态化**（2026-09-10 落地）：巡检流程（triage 分级 + port 规则）与首轮全量结论见 [process/upstream.md](process/upstream.md)；配套巡检脚本 `bun run upstream:audit` 已于 2026-11-14 移除。

## 5. 近期收尾池（backlog）

体量小、暂不成线的待办，随手机会清掉：

- `plugins/webui/market/src/node/installer/index.ts`：TODO——`Installer.Config` 的 `.hidden()`。（原在同池的 core command.ts 空 action FIXME 已随 801cff7 转正删除）
