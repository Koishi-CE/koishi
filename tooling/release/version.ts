// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../shared/exec.ts";
import { ROOT } from "../shared/workspace.ts";

const HOST = "@koishi-ce/plugin-console";
const INPUTS = new Set([
    "@koishi-ce/components",
    "@koishi-ce/client",
    "@koishi-ce/console-app",
    "@koishi-ce/console-builder",
]);

type Release = { name: string; oldVersion: string; newVersion: string };

export async function version(dryRun: boolean, root = ROOT): Promise<number> {
    const changesets = join(root, ".changeset");
    const entries = fs.readdirSync(changesets);
    if (!entries.some((name) => /^(?!readme\.md$).+\.md$/i.test(name)))
        return 0;

    const bin = join(ROOT, "node_modules", "@changesets", "cli", "bin.js");
    using temp = fs.mkdtempDisposableSync(join(tmpdir(), "koishi-version-"));
    const bun = process.execPath;
    const plan = join(temp.path, "plan.json");
    const status = await run(bun, [bin, "status", "--output", plan], root);
    if (status) return status;

    const { releases }: { releases: Release[] } = await Bun.file(plan).json();
    const bumps = releases.filter(
        ({ oldVersion, newVersion }) => oldVersion !== newVersion,
    );
    const inputs = bumps
        .filter(({ name }) => INPUTS.has(name))
        .map(({ name }) => `\`${name}\``);
    const rebuild =
        inputs.length > 0 && !bumps.some(({ name }) => name === HOST);
    if (rebuild) console.log(`[version] ${HOST} 联动升 patch`);
    if (dryRun) {
        for (const { name, oldVersion, newVersion } of bumps)
            console.log(`${name}: ${oldVersion} → ${newVersion}`);
        return 0;
    }

    const generated = rebuild
        ? join(changesets, `console-${crypto.randomUUID()}.md`)
        : undefined;
    if (generated) {
        fs.writeFileSync(
            generated,
            `---\n"${HOST}": patch\n---\n\n重新总装控制台前端，包含 ${inputs.join("、")} 的更新。\n`,
            { flag: "wx" },
        );
    }
    try {
        const code = await run(bun, [bin, "version"], root);
        if (code) return code;
    } finally {
        if (generated) fs.rmSync(generated, { force: true });
    }
    return await run(bun, ["install", "--lockfile-only"], root);
}
