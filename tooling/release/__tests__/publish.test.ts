// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverPackages, orderPending, skipReason } from "../publish.ts";

test.each([
    { workspaces: ["pkgs/*"] },
    { workspaces: { packages: ["pkgs/*"] } },
])("按 workspace 配置发现可发布包并依赖排序", ({ workspaces }) => {
    using root = mkdtempDisposableSync(join(tmpdir(), "koishi-publish-test-"));
    writeFileSync(
        join(root.path, "package.json"),
        JSON.stringify({ workspaces }),
    );
    const manifests = {
        plugin: {
            peerDependencies: { "@t/core": "^1.0.0" },
            optionalDependencies: { "@t/dependency": "workspace:*" },
        },
        core: { dependencies: { "@t/plugin": "workspace:*" } },
        dependency: {},
        private: { private: true },
    };
    for (const [name, fields] of Object.entries(manifests)) {
        const dir = join(root.path, "pkgs", name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(
            join(dir, "package.json"),
            JSON.stringify({
                name: `@t/${name}`,
                version: "1.0.0",
                ...fields,
            }),
        );
    }
    const packages = discoverPackages(root.path);
    expect(orderPending(packages).map(({ name }) => name)).toEqual([
        "@t/dependency",
        "@t/plugin",
        "@t/core",
    ]);
    const core = packages.find(({ name }) => name === "@t/core");
    expect(core).toBeDefined();
    core?.dependencies.push("@t/core");
    expect(() => orderPending(packages)).toThrow("内部依赖存在环");
});

test("跳过已发布版本及低于 registry 的版本", () => {
    const published = ["1.2.3", "1.2.3-beta.11"];
    expect(skipReason("1.2.3", published)).toBe("该版本已发布");
    expect(skipReason("1.2.2", published)).toBe("本地版本低于已发布版本");
    expect(skipReason("1.2.3-beta.2", ["1.2.3-beta.11"])).toBe(
        "本地版本低于已发布版本",
    );
    expect(skipReason("1.2.3-beta.12", ["1.2.3-beta.11"])).toBeUndefined();
    expect(skipReason("1.3.0", published)).toBeUndefined();
    expect(skipReason("1.0.0", [])).toBeUndefined();
    expect(skipReason("not-semver", published)).toBeUndefined();
});
