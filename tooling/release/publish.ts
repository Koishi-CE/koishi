// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, runNpm, runPool } from "../shared/exec.ts";
import {
    discoverWorkspaceDirs,
    ROOT,
    readJsonFile,
} from "../shared/workspace.ts";

interface Package {
    dir: string;
    name: string;
    version: string;
    dependencies: string[];
}

export function discoverPackages(root: string): Package[] {
    const packages: Package[] = [];
    for (const dir of discoverWorkspaceDirs(root)) {
        const manifest = readJsonFile(join(dir, "package.json"));
        if (!manifest || manifest["private"] === true) continue;
        const { name, version, dependencies, optionalDependencies } = manifest;
        if (typeof name !== "string" || typeof version !== "string") continue;
        const required = Object.keys((dependencies ?? {}) as object);
        const optional = Object.keys((optionalDependencies ?? {}) as object);
        packages.push({
            dir,
            name,
            version,
            dependencies: required.concat(optional),
        });
    }
    return packages;
}

const REGISTRY =
    process.env["RELEASE_REGISTRY"] ?? "https://registry.npmjs.org";

async function versions(name: string): Promise<string[]> {
    const url = `${REGISTRY}/${name.replaceAll("/", "%2F")}`;
    for (let attempt = 1; ; attempt += 1) {
        try {
            const response = await fetch(url, {
                headers: { accept: "application/vnd.npm.install-v1+json" },
                signal: AbortSignal.timeout(15_000),
            });
            if (response.status === 404) return [];
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = (await response.json()) as { versions: object };
            return Object.keys(result.versions);
        } catch (error) {
            if (attempt === 3)
                throw new Error(`${name} 的 registry 查询失败：${error}`);
            await Bun.sleep(attempt * 2000);
        }
    }
}

export function orderPending(items: readonly Package[]): Package[] {
    const pending = new Set(items.map(({ name }) => name));
    const ordered: Package[] = [];
    while (pending.size) {
        const ready = items.filter(
            ({ name, dependencies }) =>
                pending.has(name) &&
                !dependencies.some((dep) => pending.has(dep)),
        );
        if (!ready.length)
            throw new Error(`内部依赖存在环：${[...pending].join(", ")}`);
        for (const item of ready) pending.delete(item.name);
        ordered.push(...ready);
    }
    return ordered;
}

export function skipReason(
    local: string,
    published: readonly string[],
): string | undefined {
    if (published.includes(local)) return "该版本已发布";
    const newer = published.some((version) => {
        try {
            return Bun.semver.order(version, local) > 0;
        } catch {
            return false;
        }
    });
    return newer ? "本地版本低于已发布版本" : undefined;
}

export async function publish(dryRun: boolean, only?: string): Promise<number> {
    const names = only
        ?.trim()
        .split(/\s*,\s*/)
        .filter(Boolean);
    if (names?.length === 0) throw new Error("--only 需要至少一个包名");
    const candidates = discoverPackages(ROOT).filter(
        ({ name }) => !names || names.includes(name),
    );
    for (const name of names ?? []) {
        if (!candidates.some((pkg) => pkg.name === name))
            throw new Error(`未知包名：${name}`);
    }
    const skipped = new Set<string>();
    await runPool(candidates, 8, async ({ name, version }) => {
        const reason = skipReason(version, await versions(name));
        if (!reason) return;
        skipped.add(name);
        console.log(`跳过 ${name}@${version}（${reason}）`);
    });
    const pending = candidates.filter(({ name }) => !skipped.has(name));
    for (const { dir, name, version } of orderPending(pending)) {
        console.log(`待发 ${name}@${version}`);
        if (dryRun) continue;
        using stage = mkdtempDisposableSync(join(tmpdir(), "koishi-pack-"));
        const tarball = join(stage.path, "package.tgz");
        const args = ["pm", "pack", "--quiet", "--filename", tarball];
        const packed = await run(process.execPath, args, dir);
        if (packed) return packed;
        const code = await runNpm(
            ["publish", tarball, "--access", "public"],
            dir,
            "inherit",
        );
        if (code) {
            console.error(
                `发包中断：${name}@${version}，排查见 docs/process/release.md`,
            );
            return code;
        }
    }
    return 0;
}
