# Changesets

本仓库用 [Changesets](https://github.com/changesets/changesets) 管理全部 workspace 包的版本号与 CHANGELOG。发布链编排见 `tooling/release/`（`bun run release --help`）。

## 日常流程

1. **改动代码后**：跑 `bun run changeset`，按提示选择受影响的包与 bump 类型（patch / minor / major），写一段变更说明——会在本目录生成一个 md 条目，随代码一起提交。
2. **发布**：代码合入 `main` 后，Release workflow 创建或更新 **Version Packages** PR。版本 PR 合入后，工作流构建、测试，并在环境审批通过后发布。详见 [发布流程](../docs/process/release.md)。

## 版本号约定

- 各包版本**镜像上游**（[koishijs/koishi](https://github.com/koishijs/koishi) 与 [koishijs/webui](https://github.com/koishijs/webui)）：移植上游发版时 bump 到与上游一致的版本号；叠加社区补丁时在其上 patch 递增。
- **连带规则**：Changesets 按内部依赖关系计算联动升版，并写入 "Updated dependencies" 条目。控制台构建输入升版时，宿主也会纳入版本计划。
- 内部依赖使用 `workspace:*`，发布时由 `bun pm pack` 在 tarball 中写入对应的实际版本。
- `peerDependencies` 一律指向 CE 包名（`@koishi-ce/koishi`、`@koishi-ce/plugin-console` 等，勿写回上游名，见 AGENTS.md 硬性约束）。根包名 `koishi` 与上游包名撞名，故 `bumpVersionsWithWorkspaceProtocolOnly: true`（内部关联只认 workspace: 协议）且 `ignore` 掉根包，防止误连带与误报警告。
