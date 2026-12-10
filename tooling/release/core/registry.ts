// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// npm registry 查询层（RELEASE_REGISTRY 可切换查询源；15s 超时 + 3 次退避重试）。
import { runPool } from "../../shared/exec.ts";
import type { PkgInfo } from "./workspace.ts";

/** registry 查询源（可用 RELEASE_REGISTRY 环境变量覆盖）。 */
export const REGISTRY =
    process.env["RELEASE_REGISTRY"] ?? "https://registry.npmjs.org";

/** 查询单包全部已发布版本；404 → 空集（首发），其余失败重试 3 次后抛错。 */
async function fetchPublishedVersions(name: string): Promise<Set<string>> {
    const url = `${REGISTRY}/${name.replaceAll("/", "%2F")}`;
    let lastError: unknown = new Error("unreachable");
    for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
            const res = await fetch(url, {
                headers: {
                    accept: "application/vnd.npm.install-v1+json, application/json",
                },
                signal: AbortSignal.timeout(15_000),
            });
            if (res.status === 404) return new Set();
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = (await res.json()) as {
                versions?: Record<string, unknown>;
            };
            return new Set(Object.keys(json["versions"] ?? {}));
        } catch (err) {
            lastError = err;
            if (attempt < 3) {
                await new Promise((resolve) =>
                    setTimeout(resolve, attempt * 2000),
                );
            }
        }
    }
    const message =
        lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`registry 查询失败 ${name}（重试 3 次）: ${message}`);
}

/** 并行（限流 8）查询全部包的 registry 版本集（包名 → 已发布版本集合）。 */
export async function fetchAllPublished(
    pkgs: readonly PkgInfo[],
    prefix: string,
): Promise<Map<string, Set<string>>> {
    console.log(
        `${prefix} 🔍 正在比对 registry 已发布版本（${pkgs.length} 个包）…`,
    );
    const startedAt = Date.now();
    const map = new Map<string, Set<string>>();
    await runPool(pkgs, 8, async (pkg) => {
        map.set(pkg.name, await fetchPublishedVersions(pkg.name));
    });
    console.log(
        `${prefix} ✅ 比对完成（${((Date.now() - startedAt) / 1000).toFixed(1)}s）`,
    );
    return map;
}

/** registry 可达性探测（5s 单次；5xx 也算可达，是源站问题不是网络问题）。 */
export async function probeRegistry(): Promise<boolean> {
    try {
        const res = await fetch(REGISTRY, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(5_000),
        });
        return res.status < 500;
    } catch {
        return false;
    }
}
