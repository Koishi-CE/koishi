// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PkgInfo } from "../workspace.ts";
import {
    discoverPackages,
    filterDowngrades,
    isDowngrade,
    topoSort,
} from "../workspace.ts";

/** 造一个最小 PkgInfo（发布序测试只关心依赖字段）。 */
function pkg(
    name: string,
    fields: {
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
    } = {},
): PkgInfo {
    return {
        name,
        version: "1.0.0",
        dir: `/tmp/${name}`,
        manifestPath: `/tmp/${name}/package.json`,
        dependencies: fields.dependencies ?? {},
        peerDependencies: fields.peerDependencies ?? {},
        optionalDependencies: fields.optionalDependencies ?? {},
        files: [],
    };
}

test("发布序：框架依赖插件、插件 peer 框架（互指）不构成环，依赖方在前", () => {
    const ordered = topoSort([
        pkg("@koishi-ce/koishi", {
            dependencies: {
                "@koishi-ce/plugin-server": "workspace:*",
            },
        }),
        pkg("@koishi-ce/plugin-server", {
            peerDependencies: { "@koishi-ce/koishi": "^1.0.0" },
        }),
    ]);
    expect(ordered.map((item) => item.name)).toEqual([
        "@koishi-ce/plugin-server",
        "@koishi-ce/koishi",
    ]);
});

test("发布序：纯 peer 边不产生顺序约束，双方均可立即发布", () => {
    const ordered = topoSort([
        pkg("@koishi-ce/plugin-a", {
            peerDependencies: { "@koishi-ce/plugin-b": "^1.0.0" },
        }),
        pkg("@koishi-ce/plugin-b"),
    ]);
    expect(ordered).toHaveLength(2);
});

test("发布序：真实依赖成环仍抛错", () => {
    expect(() =>
        topoSort([
            pkg("@koishi-ce/plugin-a", {
                dependencies: {
                    "@koishi-ce/plugin-b": "workspace:*",
                },
            }),
            pkg("@koishi-ce/plugin-b", {
                dependencies: {
                    "@koishi-ce/plugin-a": "workspace:*",
                },
            }),
        ]),
    ).toThrow("内部依赖存在环");
});

function writePkg(dir: string, manifest: Record<string, unknown>) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
}

test("包发现：数组形态 workspaces 枚举可发布包并排除 private", () => {
    const root = mkdtempSync(join(tmpdir(), "release-workspace-test-"));
    try {
        writePkg(join(root, "pkgs/one"), {
            name: "@t/one",
            version: "1.0.0",
        });
        writePkg(join(root, "pkgs/hidden"), {
            name: "@t/hidden",
            version: "1.0.0",
            private: true,
        });
        writeFileSync(
            join(root, "package.json"),
            JSON.stringify({ workspaces: ["pkgs/*"] }),
        );
        expect(discoverPackages(root).map((item) => item.name)).toEqual([
            "@t/one",
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("包发现：对象形态 workspaces（Bun catalog 协议形态）同样可枚举", () => {
    const root = mkdtempSync(join(tmpdir(), "release-workspace-test-"));
    try {
        writePkg(join(root, "pkgs/one"), {
            name: "@t/one",
            version: "1.0.0",
        });
        writeFileSync(
            join(root, "package.json"),
            JSON.stringify({
                workspaces: { packages: ["pkgs/*"] },
            }),
        );
        expect(discoverPackages(root).map((item) => item.name)).toEqual([
            "@t/one",
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("降级判定：完整版本序（major/minor/patch 与 prerelease 字典序）", () => {
    const published = new Set(["1.2.3", "1.2.3-beta.11"]);
    expect(isDowngrade("1.2.2", published)).toBe(true);
    expect(isDowngrade("1.2.3-alpha", published)).toBe(true);
    expect(isDowngrade("1.2.3-beta.2", published)).toBe(true);
    expect(isDowngrade("1.2.3-beta.12", new Set(["1.2.3-beta.11"]))).toBe(
        false,
    );
    expect(isDowngrade("1.2.3-beta.12", published)).toBe(true);
    expect(isDowngrade("1.2.3", published)).toBe(false);
    expect(isDowngrade("1.3.0", published)).toBe(false);
    expect(isDowngrade("1.2.3", new Set())).toBe(false);
    expect(isDowngrade("not-semver", published)).toBe(false);
});

test("降级过滤：downgraded 从 toPublish 剔除，其余保持顺序", () => {
    const a = pkg("@t/a");
    const b = pkg("@t/b");
    const c = pkg("@t/c");
    const plan = {
        toPublish: [a, b, c],
        skipped: [],
    };
    const { toPublish, downgraded } = filterDowngrades(
        plan,
        new Map([
            ["@t/b", new Set(["2.0.0"])],
            ["@t/a", new Set()],
        ]),
    );
    expect(downgraded).toEqual([b]);
    expect(toPublish).toEqual([a, c]);
});
