// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, test } from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execCapture, run } from "../../../shared/exec.ts";
import { ROOT } from "../../core/options.ts";
import {
    countPendingChangesets,
    discoverPackages,
} from "../../core/workspace.ts";
import { runVersion } from "../version.ts";

const HOST = "@koishi-ce/plugin-console";
const INPUTS = [
    "@koishi-ce/components",
    "@koishi-ce/client",
    "@koishi-ce/console-app",
    "@koishi-ce/console-builder",
];
const BACKEND = "@koishi-ce/core";

async function prepareWorkspace(
    root: string,
    builderUsesBackend = false,
): Promise<void> {
    const writeJson = (path: string, value: unknown) => {
        writeFileSync(join(root, path), JSON.stringify(value, null, 2));
    };
    const git = (...args: string[]) => {
        const result = execCapture("git", args, root);
        if (!result.ok) throw new Error(result.stderr);
    };
    git("init", "-b", "main");
    git(
        "-c",
        "user.name=发布测试",
        "-c",
        "user.email=release-test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-m",
        "测试基线",
    );
    writeJson("package.json", {
        name: "release-test",
        private: true,
        workspaces: { packages: ["packages/*"] },
    });
    mkdirSync(join(root, ".changeset"));
    const config = JSON.parse(
        readFileSync(join(ROOT, ".changeset/config.json"), "utf8"),
    ) as Record<string, unknown>;
    writeJson(".changeset/config.json", {
        ...config,
        ignore: [],
    });
    for (const name of [...INPUTS, HOST, BACKEND]) {
        const dir = `packages/${name.slice("@koishi-ce/".length)}`;
        mkdirSync(join(root, dir), { recursive: true });
        const manifest: Record<string, unknown> = {
            name,
            version: "1.0.0",
        };
        if (name === HOST) {
            const peers = INPUTS.filter(
                (input) => input !== "@koishi-ce/components",
            );
            manifest["peerDependencies"] = Object.fromEntries(
                peers.map((peer) => [peer, "^1.0.0"]),
            );
            manifest["devDependencies"] = Object.fromEntries(
                peers.map((peer) => [peer, "workspace:*"]),
            );
        }
        if (builderUsesBackend && name === "@koishi-ce/console-builder") {
            manifest["dependencies"] = {
                [BACKEND]: "workspace:*",
            };
        }
        writeJson(`${dir}/package.json`, manifest);
    }
    // Changesets 通过 bun.lock 识别 Bun 工作区。临时夹具用 hoisted，避开
    // Bun 在 Windows 临时目录对 isolated 工作区链接的路径解析问题。
    writeFileSync(join(root, "bunfig.toml"), '[install]\nlinker = "hoisted"\n');
    expect(await run(process.execPath, ["install"], root)).toBe(0);
}

function writeChangeset(root: string, ...packages: string[]): void {
    const releases = packages.map((name) => `"${name}": patch`).join("\n");
    writeFileSync(
        join(root, ".changeset/update.md"),
        `---\n${releases}\n---\n\n本次显式发布条目。\n`,
    );
}

const options = {
    commit: false,
    push: false,
    dryRun: false,
    allowDirty: false,
    skipBuild: false,
    skipTest: false,
    only: [],
};

const hostDir = join("packages", "plugin-console");
const hostChangelog = join(hostDir, "CHANGELOG.md");
const fixturePrefix = join(tmpdir(), "koishi-version-test-");

test.each(INPUTS)("仅 %s 升版时宿主联动升 patch", async (input) => {
    using fixture = mkdtempDisposableSync(fixturePrefix);
    const root = fixture.path;
    await prepareWorkspace(root);
    writeChangeset(root, input);
    const result = await runVersion(options, root);
    expect(result).toMatchObject({
        code: 0,
        consumed: true,
    });
    expect(result.bumpedDirs).toContain(hostDir);
    expect(
        discoverPackages(root).find(({ name }) => name === HOST)?.version,
    ).toBe("1.0.1");
    expect(readFileSync(join(root, hostChangelog), "utf8")).toContain(
        `重新总装控制台前端，包含 \`${input}\` 的更新。`,
    );
    const lock = Bun.JSONC.parse(
        readFileSync(join(root, "bun.lock"), "utf8"),
    ) as {
        workspaces: Record<string, { name: string; version?: string }>;
    };
    expect(Object.values(lock.workspaces)).toContainEqual(
        expect.objectContaining({
            name: HOST,
            version: "1.0.1",
        }),
    );
    expect(countPendingChangesets(root).files).toEqual([]);
});

test("总装输入包因内部依赖间接升版时宿主也联动", async () => {
    using fixture = mkdtempDisposableSync(fixturePrefix);
    const root = fixture.path;
    await prepareWorkspace(root, true);
    writeChangeset(root, BACKEND);
    const result = await runVersion(options, root);
    expect(result.code).toBe(0);
    expect(result.bumpedDirs).toContain(hostDir);
    expect(result.bumpedDirs).toContain(join("packages", "console-builder"));
    expect(readFileSync(join(root, hostChangelog), "utf8")).toContain(
        "`@koishi-ce/console-builder` 的更新",
    );
});

test("宿主已有 changeset 时只消费原有条目", async () => {
    using fixture = mkdtempDisposableSync(fixturePrefix);
    const root = fixture.path;
    await prepareWorkspace(root);
    writeChangeset(root, HOST, "@koishi-ce/components");
    const result = await runVersion(options, root);
    expect(result.code).toBe(0);
    expect(
        discoverPackages(root).find(({ name }) => name === HOST)?.version,
    ).toBe("1.0.1");
    const changelog = readFileSync(join(root, hostChangelog), "utf8");
    expect(changelog).toContain("本次显式发布条目");
    expect(changelog).not.toContain("重新总装控制台前端");
});

test("仅无关后端包升版时宿主不升版", async () => {
    using fixture = mkdtempDisposableSync(fixturePrefix);
    const root = fixture.path;
    await prepareWorkspace(root);
    writeChangeset(root, BACKEND);
    const result = await runVersion(options, root);
    expect(result).toEqual({
        code: 0,
        consumed: true,
        bumpedDirs: [join("packages", "core")],
    });
    expect(existsSync(join(root, hostChangelog))).toBe(false);
});

test("dry-run 保留 changeset、版本与 lockfile 状态", async () => {
    using fixture = mkdtempDisposableSync(fixturePrefix);
    const root = fixture.path;
    await prepareWorkspace(root);
    writeChangeset(root, "@koishi-ce/components");
    const before = discoverPackages(root);
    const lock = readFileSync(join(root, "bun.lock"), "utf8");
    const result = await runVersion({ ...options, dryRun: true }, root);
    expect(result).toEqual({
        code: 0,
        consumed: false,
        bumpedDirs: [],
    });
    expect(discoverPackages(root)).toEqual(before);
    expect(countPendingChangesets(root).files).toEqual(["update.md"]);
    expect(existsSync(join(root, hostChangelog))).toBe(false);
    expect(readFileSync(join(root, "bun.lock"), "utf8")).toBe(lock);
});
