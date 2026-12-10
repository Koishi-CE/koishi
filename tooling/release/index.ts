#!/usr/bin/env bun
// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// Koishi-CE monorepo 发布工具链（Bun 运行时）。
import type { Options } from "./core/options.ts";
import { parseOptions } from "./core/options.ts";
import { runBuildSteps, runTestStep } from "./steps/build.ts";
import { cmdNotes } from "./steps/notes.ts";
import { runPublishSteps } from "./steps/publish.ts";
import { cmdStatus } from "./steps/status.ts";
import { cmdVersion } from "./steps/version.ts";

const HELP = `Koishi-CE 发布工具链（tooling/release）

用法：bun run release <命令> [旗标]

命令：
  status    概览：pending changeset、本地版本 vs registry、发布序
  version   消费 .changeset/ 条目（含控制台前端联动升版 + bun install）
  build     根 tsdown + 宿主控制台总装 + 各 webui 插件前端 dist
  test      自有用例子集（bun test --isolate）
  notes     生成里程碑 Release 的正文骨架（写 stdout，进度走 stderr）
  publish   registry 比对 → 拓扑序 bun pm pack + npm publish

旗标：
  --dry-run       只看计划，不做任何变更
  --only <名单>   publish 仅发布名单内的包（逗号分隔包名）
  --commit        version 消费后提交版本变化
  -h, --help      显示本帮助

环境变量：RELEASE_REGISTRY 可切换 registry 查询源（默认 registry.npmjs.org）。`;

async function main(): Promise<number> {
    const [command, ...rest] = process.argv.slice(2);
    if (command === undefined || command === "-h" || command === "--help") {
        console.log(HELP);
        return 0;
    }
    const options = parseOptions(rest);
    if (options === null) {
        process.stderr.write(
            "[release] ❌ 未知旗标（支持 --dry-run / --only <名单> / --commit）\n",
        );
        console.log(HELP);
        return 1;
    }
    const handlers: Record<string, (options: Options) => Promise<number>> = {
        status: () => cmdStatus(),
        version: cmdVersion,
        build: runBuildSteps,
        test: () => runTestStep(),
        notes: () => cmdNotes(),
        publish: runPublishSteps,
    };
    const handler = handlers[command];
    if (handler === undefined) {
        process.stderr.write(
            `[release] ❌ 未知命令 ${JSON.stringify(command)}\n`,
        );
        console.log(HELP);
        return 1;
    }
    return await handler(options);
}

try {
    process.exitCode = await main();
} catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[release] ❌ ${message}\n`);
    process.exitCode = 1;
}
