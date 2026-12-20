// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * `@vitejs/plugin-vue` 共享插件工厂与 SFC 模块解析适配。
 *
 * - 显式提供 `script.fs` 并经 `registerTS()` 注入轻量模块路径解析器：
 *   `@vue/compiler-sfc` 在解析 SFC 跨文件导入类型（如 `defineProps<ActiveMenu>()`）时，
 *   会回退读取经典 TypeScript 的 `ts.sys` / `ts.findConfigFile` / `ts.resolveModuleName`；
 *   单轨 TypeScript 7.1+ 默认入口不再暴露这些旧版同步 JS API，在此以 `node:fs` +
 *   工作区别名 + `Bun.resolveSync` 直接提供路径解析，彻底解除对 TS 6 的隐式依赖。
 * - 钉死剥离模板注释（`comments: false`）：避免模板根元素前的注释使 SFC 退化为
 *   多根 fragment 而禁用 attribute 透传（侧栏图标丢尺寸类），同时保持开发态与生产一致。
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import vue from "@vitejs/plugin-vue";
import { registerTS } from "vue/compiler-sfc";
import { collectWorkspaceAliases } from "./alias.ts";

function isFile(file: string): boolean {
    try {
        return statSync(file).isFile();
    } catch {
        return false;
    }
}

function tryResolveTsFile(base: string): string | undefined {
    const stripped = base.replace(/\.[cm]?jsx?$/, "");
    for (const candidate of [
        base,
        `${stripped}.ts`,
        `${stripped}.tsx`,
        `${stripped}.d.ts`,
        `${stripped}.mts`,
        `${stripped}.d.mts`,
        join(base, "index.ts"),
        join(base, "index.tsx"),
        join(base, "index.d.ts"),
    ]) {
        if (isFile(candidate)) return candidate;
    }
    return undefined;
}

const workspaceAliases = await collectWorkspaceAliases();
const sortedAliasKeys = Object.keys(workspaceAliases).sort(
    (a, b) => b.length - a.length,
);

function resolveModuleFile(
    source: string,
    containingFile: string,
): string | undefined {
    for (const key of sortedAliasKeys) {
        const target = workspaceAliases[key];
        if (!target) continue;
        if (source === key) {
            return tryResolveTsFile(target);
        }
        if (source.startsWith(`${key}/`)) {
            return tryResolveTsFile(join(target, source.slice(key.length + 1)));
        }
    }
    try {
        const resolved = Bun.resolveSync(source, dirname(containingFile));
        return tryResolveTsFile(resolved) ?? resolved;
    } catch {
        return undefined;
    }
}

registerTS(() => ({
    version: "7.1.2",
    versionMajorMinor: "7.1",
    findConfigFile: () => undefined,
    resolveModuleName: (source: string, containingFile: string) => {
        const resolvedFileName = resolveModuleFile(source, containingFile);
        return {
            resolvedModule: resolvedFileName ? { resolvedFileName } : undefined,
        };
    },
}));

const sfcFs = {
    fileExists: isFile,
    readFile(file: string) {
        try {
            return readFileSync(file, "utf-8");
        } catch {
            return undefined;
        }
    },
    realpath(file: string) {
        return existsSync(file) ? realpathSync(file) : file;
    },
};

export function vuePlugin() {
    return vue({
        template: {
            compilerOptions: { comments: false },
        },
        script: {
            fs: sfcFs,
        },
    });
}
