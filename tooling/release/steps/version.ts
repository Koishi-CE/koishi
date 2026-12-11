// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { randomUUID } from "node:crypto";
import {
    existsSync,
    mkdtempDisposableSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../shared/exec.ts";
import { ROOT } from "../core/options.ts";
import { countPendingChangesets } from "../core/workspace.ts";

const CONSOLE_HOST = "@koishi-ce/plugin-console";
// 这些包是宿主 dist 的总装输入，发布联动与 npm 运行时依赖无关。
const CONSOLE_INPUTS = new Set([
    "@koishi-ce/components",
    "@koishi-ce/client",
    "@koishi-ce/console-app",
    "@koishi-ce/console-builder",
]);

interface PlannedRelease {
    name: string;
    oldVersion: string;
    newVersion: string;
}

export async function runVersion(
    dryRun: boolean,
    root = ROOT,
): Promise<number> {
    const pending = countPendingChangesets(root);
    if (pending.count === 0) {
        console.log("[version] 无 pending changeset，跳过");
        return 0;
    }
    const bin = join(ROOT, "node_modules", "@changesets", "cli", "bin.js");
    if (!existsSync(bin)) {
        process.stderr.write(
            "[version] ❌ 未找到 @changesets/cli（先 bun install）\n",
        );
        return 1;
    }

    // 读取 Changesets 的完整计划，覆盖由依赖传播而间接升版的总装输入。
    using temp = mkdtempDisposableSync(join(tmpdir(), "koishi-release-"));
    const planFile = join(temp.path, "plan.json");
    let code = await run(
        process.execPath,
        [bin, "status", "--output", planFile],
        root,
    );
    if (code !== 0) {
        console.log(
            `[version] ❌ 读取 changeset 发布计划失败（退出码 ${code}）`,
        );
        return code;
    }
    const { releases } = JSON.parse(readFileSync(planFile, "utf8")) as {
        releases: PlannedRelease[];
    };
    const plannedBumps = releases.filter(
        ({ oldVersion, newVersion }) => oldVersion !== newVersion,
    );
    const consoleInputs = plannedBumps
        .filter(({ name }) => CONSOLE_INPUTS.has(name))
        .map(({ name }) => `\`${name}\``);
    const consoleNote =
        consoleInputs.length > 0 &&
        !plannedBumps.some(({ name }) => name === CONSOLE_HOST)
            ? `重新总装控制台前端，包含 ${consoleInputs.join("、")} 的更新。`
            : undefined;
    const consumptionCount = pending.count + Number(consoleNote !== undefined);
    if (consoleNote !== undefined) {
        console.log(
            `[version] ${dryRun ? "[dry-run] " : ""}${CONSOLE_HOST} 联动升 patch：${consoleNote}`,
        );
    }
    if (dryRun) {
        const listed = plannedBumps.map(
            ({ name, oldVersion, newVersion }) =>
                `  ${name}: ${oldVersion} → ${newVersion}`,
        );
        console.log(
            `[version] [dry-run] 将执行 changeset version 消费 ${consumptionCount} 个条目，随后刷新 bun.lock`,
        );
        for (const line of listed) console.log(line);
        return 0;
    }

    const generated =
        consoleNote === undefined
            ? undefined
            : join(root, ".changeset", `console-rebuild-${randomUUID()}.md`);
    if (generated !== undefined) {
        writeFileSync(
            generated,
            `---\n"${CONSOLE_HOST}": patch\n---\n\n${consoleNote}\n`,
            { flag: "wx" },
        );
    }
    console.log(
        `[version] 📦 消费 ${consumptionCount} 个条目：changeset version`,
    );
    try {
        code = await run(process.execPath, [bin, "version"], root);
    } finally {
        // 常规发版会消费此文件，预发布会移动它。失败时清理尚在原处的条目。
        if (generated !== undefined) rmSync(generated, { force: true });
    }
    if (code !== 0) {
        console.log(`[version] ❌ changeset version 失败（退出码 ${code}）`);
        return code;
    }
    console.log("[version] 🔒 刷新 bun.lock");
    return await run(process.execPath, ["install", "--lockfile-only"], root);
}
