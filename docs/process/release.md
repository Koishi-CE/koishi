# 发布流程

## 1. 日常发布

1. 包的可见改动随代码 PR 提交 [changeset](../../.changeset/README.md)。
2. 代码合入 `main` 后，[Release workflow](../../.github/workflows/release.yml) 通过 Changesets 创建或更新 **Version Packages** PR。版本步骤更新 package.json、CHANGELOG 和 bun.lock。控制台的构建输入如有升版，宿主 `@koishi-ce/plugin-console` 也会联动升 patch，已有升版计划时沿用原计划。
3. 维护者合入版本 PR 后，`prepare` 构建服务端、控制台宿主和各插件前端，运行发布测试并上传工作区产物。
4. 维护者批准 `release` 环境后，`publish` 使用 npm OIDC 依依赖顺序发布待发包。每个包由 `bun pm pack` 打包，再由 npm CLI 发布 tarball。Bun 在打包时将 `workspace:` 和 `catalog:` 解析为实际依赖版本。发布成功后，`tag` 为本批发布记录 Git 标签。

## 2. 本地命令与补发

| 命令                                | 用途                                              |
| ----------------------------------- | ------------------------------------------------- |
| `bun run release status`            | 查看待消费 changeset、已同步版本和待发顺序        |
| `bun run release version --dry-run` | 预览 Changesets 版本计划和控制台联动              |
| `bun run release build`             | 构建发布产物，使用 `--dry-run` 可预览前端构建目标 |
| `bun run release test`              | 运行发布前的自有测试子集                          |
| `bun run release publish --dry-run` | 预览发包名单和跳过原因                            |
| `bun run release notes`             | 输出里程碑 Release 正文草稿                       |

- CI 补发时，在 `main` 上手动运行 **Release**，勾选 `skip-version`。工作流会重新构建当前 `main`，发布审批照常进行。脚本会跳过 registry 已存在的版本和低于已发布版本的本地版本。
- 本地定向补发用 `bun run release publish --only <包名>`，多包以逗号分隔。先确保 `bun run release build` 已生成所需产物。遇到已发出的坏包，走 changeset 升新版本修复。
- 直接在 workspace 目录运行 `npm publish` 会绕过 Bun 打包时的协议转换。本仓统一使用发布链。

## 3. Changesets 约定

- 每个可发布包独立版本，直接或经 workspace 依赖传播产生的升版由 Changesets 计算。
- 四个 shim 跟随上游版本，经 `.changeset/config.json` 排除。不要为 shim 写 changeset 或调整到 CE 版本线。

## 4. 批次与里程碑标签

- 每次发布成功后，`release/<YYYY.MM.DD>-<序号>` 记录构建所用的提交。日期按该提交的 committer 时间折算为上海时区。同一提交已有批次 tag 时会跳过。
- core 的 major.minor 兼容线首次发布时，创建 `milestone/<major>.<minor>` 和 draft Release。如果已有同一兼容线的历史 `v<major>.<minor>.*` 标签，则沿用该记录。正文由 `release notes` 生成，维护者编辑后发布。

## 5. OIDC 配置和排查

- GitHub Actions 需要获准创建版本 PR。`release` 环境需要配置审批人，Deployment branches 限制为 `main`，发布代码和工作流由 CODEOWNERS 复核。
- npm 的 Trusted Publisher 按包配置，使用仓库 `Koishi-CE/koishi`、工作流 `release.yml`、环境 `release` 与直接发布权限。新配置需在两天内完成首次成功发布，过期后删除旧连接并重新配置。公开仓库的公开包通过 OIDC 发布时由 npm 生成 provenance。 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
- 构建测试在 `prepare`，只有审批后的 `publish` 持有 npm OIDC 所需的 `id-token: write`。标签由持有仓库写权限的 `tag` 创建。发布与写仓库权限分属独立 job。
- **ENEEDAUTH** · 查看 npm verbose 日志中的 OIDC 换 token 错误，按包核对 Trusted Publisher 配置及有效期。
- **E409** · 先确认该版本是否在 npm 暂存区，按需批准或丢弃后再补发。registry 的公开版本列表无法看到暂存版本。
- **找不到 artifact** · 核对审批等待时间和产物有效期。发布产物保留 30 天，过期后通过 `skip-version` 重新构建和发布。
