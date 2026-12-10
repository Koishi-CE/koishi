// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// publish 环：registry 比对 → 降级过滤 → 拓扑序逐包 bun pm pack + npm publish。
// 由 bun pm pack 原生解析 workspace:* 与 catalog: 写入 tarball，不修改磁盘 manifest。
import { mkdirSync, mkdtempDisposableSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, runNpm } from "../../shared/exec.ts";
import type { Options } from "../core/options.ts";
import { ROOT } from "../core/options.ts";
import {
    fetchAllPublished,
    probeRegistry,
    REGISTRY,
} from "../core/registry.ts";
import type { PkgInfo } from "../core/workspace.ts";
import {
    discoverPackages,
    filterDowngrades,
    planPublish,
    topoSort,
} from "../core/workspace.ts";

function printPublishFailureHints(pkg: PkgInfo): void {
    console.log(`[publish] 💡 E409 staged publish：${pkg.name}@${pkg.version} 已进 npm 暂存区等待批准；在 npmjs.com 批准或丢弃后可用 --only 补发其余包。
[publish] 💡 ENEEDAUTH：若使用 OIDC 发布，请开启 NPM_CONFIG_LOGLEVEL=verbose 检查信任配置（npm trust github ${pkg.name} --file release.yml --repo Koishi-CE/koishi --environment release --allow-publish）。`);
}

/** publish 环：registry 比对 → 拓扑序逐包打包并发布。 */
export async function runPublishSteps(options: Options): Promise<number> {
    const pkgs = discoverPackages(ROOT);
    if (!(await probeRegistry())) {
        process.stderr.write(
            `[publish] ❌ registry 不可达（${REGISTRY}），无法比对版本\n`,
        );
        return 1;
    }
    const published = await fetchAllPublished(pkgs, "[publish]");
    const plan = planPublish(pkgs, published);
    const { toPublish, downgraded } = filterDowngrades(plan, published);
    for (const pkg of downgraded) {
        plan.skipped.push({
            pkg,
            reason: "本地版本低于 registry 已发布版本（源码落后，先同步源码）",
        });
    }
    if (options.only.length > 0) {
        const known = new Set(pkgs.map((pkg) => pkg.name));
        const unknown = options.only.filter((name) => !known.has(name));
        if (unknown.length > 0) {
            process.stderr.write(
                `[publish] ❌ --only 含未知包名：${unknown.join(", ")}\n`,
            );
            return 1;
        }
        const only = new Set(options.only);
        const kept = toPublish.filter((pkg) => only.has(pkg.name));
        for (const pkg of toPublish) {
            if (!only.has(pkg.name)) {
                plan.skipped.push({
                    pkg,
                    reason: "不在 --only 名单内",
                });
            }
        }
        toPublish.length = 0;
        toPublish.push(...kept);
    }
    if (plan.skipped.length > 0) {
        const listed = plan.skipped
            .map(
                ({ pkg, reason }) =>
                    `  ⏭  ${pkg.name}@${pkg.version}（${reason}）`,
            )
            .join("\n");
        console.log(`[publish] 跳过 ${plan.skipped.length} 个：\n${listed}`);
    }
    if (toPublish.length === 0) {
        console.log("[publish] 无需发布");
        return 0;
    }
    const ordered = topoSort(toPublish);
    const order = ordered
        .map((pkg) => `  ${pkg.name}@${pkg.version}`)
        .join("\n");
    console.log(
        `[publish] 发布序（${ordered.length} 个${options.dryRun ? "，dry-run" : ""}）：\n${order}`,
    );
    if (options.dryRun) {
        console.log("[publish] [dry-run] 未执行发布");
        return 0;
    }
    using packRoot = mkdtempDisposableSync(join(tmpdir(), "koishi-pack-"));
    for (const [index, pkg] of ordered.entries()) {
        const pkgOutDir = join(packRoot.path, String(index));
        mkdirSync(pkgOutDir, { recursive: true });
        const packCode = await run(
            process.execPath,
            ["pm", "pack", "--quiet", "--destination", pkgOutDir],
            pkg.dir,
        );
        if (packCode !== 0) {
            console.log(
                `[publish] ❌ 打包失败 ${pkg.name}@${pkg.version}（退出码 ${packCode}），已中断`,
            );
            return packCode;
        }
        const tgz = readdirSync(pkgOutDir).find((name) =>
            name.endsWith(".tgz"),
        );
        if (tgz === undefined) {
            console.log(
                `[publish] ❌ 未找到 ${pkg.name}@${pkg.version} 的打包产物`,
            );
            return 1;
        }
        const code = await runNpm(
            ["publish", join(pkgOutDir, tgz), "--access", "public"],
            pkg.dir,
            "inherit",
        );
        if (code !== 0) {
            console.log(
                `[publish] ❌ 发布失败 ${pkg.name}@${pkg.version}（退出码 ${code}），已中断`,
            );
            printPublishFailureHints(pkg);
            return code;
        }
        console.log(`[publish] ✅ 已发布 ${pkg.name}@${pkg.version}`);
    }
    console.log("[publish] 全部完成");
    return 0;
}
