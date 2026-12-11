#!/usr/bin/env bun
// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { parseArgs } from "node:util";
import { run } from "../shared/exec.ts";
import { ROOT } from "../shared/workspace.ts";
import { publish } from "./publish.ts";
import { version } from "./version.ts";

const [command, ...args] = process.argv.slice(2);
const { values } = parseArgs({
    args,
    options: { "dry-run": { type: "boolean" }, only: { type: "string" } },
});
const { "dry-run": dryRun = false, only } = values;
if (only !== undefined && command !== "publish")
    throw new Error("--only 仅用于 publish");

if (command === "publish") process.exitCode = await publish(dryRun, only);
else if (command === "version") process.exitCode = await version(dryRun);
else if (command === "build" || command === "test") {
    if (command === "test" && dryRun) throw new Error("test 不支持 --dry-run");
    const task = ["run", `release:${command}`];
    if (dryRun) task.push("--dry");
    process.exitCode = await run(process.execPath, task, ROOT);
} else if (!command || command === "--help" || command === "-h") {
    console.log(
        "用法：bun run release <version|build|test|publish> [--dry-run] [--only <包名,...>]",
    );
} else throw new Error(`未知发布命令：${command}`);
