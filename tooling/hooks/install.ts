// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 安装仓库本地 Git 钩子：将 `core.hooksPath` 指向 `tooling/hooks`。
 * 非 Git 工作区（如无 `.git` 目录的打包环境）静默跳过。
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
if (existsSync(resolve(root, ".git"))) {
    const proc = Bun.spawnSync(
        ["git", "config", "core.hooksPath", "tooling/hooks"],
        {
            cwd: root,
            stdout: "inherit",
            stderr: "inherit",
        },
    );
    if (proc.exitCode !== 0) {
        process.exit(proc.exitCode);
    }
}
