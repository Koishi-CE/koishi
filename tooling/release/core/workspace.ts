// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// workspace 包发现与发布计划纯逻辑。发布序按 dependencies / optionalDependencies
// 拓扑排序（peerDependencies 不入边，避免框架⇄插件互 peer 成环）。
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { discoverWorkspaceDirs, readJsonFile } from "../../shared/workspace.ts";

/** 工作区内一个可发布包（非 private、含 name 与 version）。 */
export interface PkgInfo {
    name: string;
    version: string;
    dir: string;
    manifestPath: string;
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
    optionalDependencies: Record<string, string>;
    files: readonly string[];
}

/** 发布计划。 */
export interface PublishPlan {
    toPublish: PkgInfo[];
    skipped: { pkg: PkgInfo; reason: string }[];
}

/** 读取单个目录的 package.json；不可发布（无名/无版本/private）→ null。 */
function loadPkg(dir: string): PkgInfo | null {
    const manifest = readJsonFile(join(dir, "package.json"));
    const name = manifest?.["name"];
    const version = manifest?.["version"];
    if (
        typeof name !== "string" ||
        name === "" ||
        typeof version !== "string" ||
        version === "" ||
        manifest?.["private"] === true
    ) {
        return null;
    }
    const record = (key: string): Record<string, string> => {
        const value = manifest?.[key];
        return typeof value === "object" && value !== null
            ? (value as Record<string, string>)
            : {};
    };
    const files = manifest?.["files"];
    return {
        name,
        version,
        dir,
        manifestPath: join(dir, "package.json"),
        dependencies: record("dependencies"),
        peerDependencies: record("peerDependencies"),
        optionalDependencies: record("optionalDependencies"),
        files: Array.isArray(files)
            ? files.filter((item): item is string => typeof item === "string")
            : [],
    };
}

/** 发现工作区全部可发布包（按目录路径排序）。 */
export function discoverPackages(root: string): PkgInfo[] {
    return discoverWorkspaceDirs(root)
        .map(loadPkg)
        .filter((pkg): pkg is PkgInfo => pkg !== null);
}

/** 按内部依赖拓扑排序（Kahn）：被依赖者在前；存在环 → 抛错。 */
export function topoSort(pkgs: readonly PkgInfo[]): PkgInfo[] {
    const names = new Set(pkgs.map((pkg) => pkg.name));
    const byName = new Map(pkgs.map((pkg) => [pkg.name, pkg]));
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    for (const pkg of pkgs) {
        const deps = [
            ...new Set(
                [
                    ...Object.keys(pkg.dependencies),
                    ...Object.keys(pkg.optionalDependencies),
                ].filter((name) => names.has(name)),
            ),
        ];
        inDegree.set(pkg.name, deps.length);
        for (const dep of deps) {
            dependents.set(dep, [...(dependents.get(dep) ?? []), pkg.name]);
        }
    }
    const queue = pkgs
        .filter((pkg) => inDegree.get(pkg.name) === 0)
        .map((pkg) => pkg.name);
    const ordered: string[] = [];
    for (let head = 0; head < queue.length; head += 1) {
        const name = queue[head] as string;
        ordered.push(name);
        for (const dependent of dependents.get(name) ?? []) {
            const next = (inDegree.get(dependent) ?? 0) - 1;
            inDegree.set(dependent, next);
            if (next === 0) {
                queue.push(dependent);
            }
        }
    }
    if (ordered.length !== pkgs.length) {
        const cyclic = pkgs
            .map((pkg) => pkg.name)
            .filter((name) => !ordered.includes(name));
        throw new Error(
            `内部依赖存在环，无法确定发布顺序: ${cyclic.join(", ")}`,
        );
    }
    return ordered.map((name) => byName.get(name) as PkgInfo);
}

/** 计算发布计划：本地版本已在 registry → 跳过，否则待发布。 */
export function planPublish(
    pkgs: readonly PkgInfo[],
    published: ReadonlyMap<string, ReadonlySet<string>>,
): PublishPlan {
    const toPublish: PkgInfo[] = [];
    const skipped: PublishPlan["skipped"] = [];
    for (const pkg of pkgs) {
        if (published.get(pkg.name)?.has(pkg.version)) {
            skipped.push({
                pkg,
                reason: `版本 ${pkg.version} 已在 registry`,
            });
        } else {
            toPublish.push(pkg);
        }
    }
    return { toPublish, skipped };
}

/** 本地版本是否低于 registry 已发布版本。 */
export function isDowngrade(
    local: string,
    published: ReadonlySet<string>,
): boolean {
    return [...published].some((version) => {
        try {
            return Bun.semver.order(version, local) > 0;
        } catch {
            return false;
        }
    });
}

/** 把降级包从发布计划剔除（由调用方记入 skipped）。 */
export function filterDowngrades(
    plan: PublishPlan,
    published: ReadonlyMap<string, ReadonlySet<string>>,
): { toPublish: PkgInfo[]; downgraded: PkgInfo[] } {
    const downgraded = plan.toPublish.filter((pkg) =>
        isDowngrade(pkg.version, published.get(pkg.name) ?? new Set<string>()),
    );
    const downgradedSet = new Set(downgraded);
    return {
        toPublish: plan.toPublish.filter((pkg) => !downgradedSet.has(pkg)),
        downgraded,
    };
}

/** .changeset/ 下待消费条目（*.md，README.md 除外）。 */
export function countPendingChangesets(root: string): {
    count: number;
    files: string[];
} {
    let names: string[] = [];
    try {
        names = readdirSync(join(root, ".changeset"));
    } catch {
        names = [];
    }
    const files = names
        .filter(
            (name) =>
                name.toLowerCase() !== "readme.md" &&
                name.toLowerCase().endsWith(".md"),
        )
        .sort();
    return { count: files.length, files };
}
