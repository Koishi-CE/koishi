// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// CLI 旗标解析层。
import { parseArgs } from "node:util";

export { ROOT } from "../../shared/workspace.ts";

/** CLI 旗标集。 */
export interface Options {
    dryRun: boolean;
    /** --commit：version 环消费 changeset 后提交版本变化。 */
    commit: boolean;
    /** --only：仅发布名单内的包（逗号分隔包名；补发 / 重发场景）。 */
    only: string[];
}

/** 解析旗标（strict 模式）；未知旗标 / --only 缺参或值以 -- 开头 → null。 */
export function parseOptions(args: readonly string[]): Options | null {
    try {
        const { values } = parseArgs({
            args: [...args],
            options: {
                "dry-run": { type: "boolean" },
                commit: { type: "boolean" },
                only: { type: "string" },
            },
            strict: true,
        });
        return {
            dryRun: values["dry-run"] === true,
            commit: values.commit === true,
            only: (values.only ?? "")
                .split(",")
                .map((name) => name.trim())
                .filter((name) => name !== ""),
        };
    } catch {
        return null;
    }
}
