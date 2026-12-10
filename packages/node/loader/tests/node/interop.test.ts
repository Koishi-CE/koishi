// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Bun require 的 ESM 入口分歧种子测试：postgres 形态包的依赖链修复、
 * 无分歧与未知形态包零副作用、peer 声明不进遍历、optionalDependencies
 * 照常覆盖、ESM import 侧不受污染、幂等性、ESM 入口与内置同名
 * polyfill 的排除，以及 nodeRequireEntry 的 exports 形态矩阵。
 */
import { describe, expect, it } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    type Manifest,
    nodeRequireEntry,
    seedCjsInterop,
} from "../../src/node/interop.ts";

/** 写入一个 fixture 包：清单 + 若干文件 */
async function writePkg(
    base: string,
    name: string,
    manifest: Record<string, unknown>,
    files: Record<string, string>,
) {
    const dir = join(base, "node_modules", name);
    await fs.mkdir(dir, { recursive: true });
    await Bun.write(join(dir, "package.json"), JSON.stringify(manifest));
    for (const [filename, content] of Object.entries(files)) {
        await Bun.write(join(dir, filename), content);
    }
}

/**
 * 建立临时 fixture 项目：koishi-plugin-fixture 为被加载的插件（CJS），
 * pg-like 建模 postgres（bun/import→ESM、default→CJS），normal-pkg 无
 * 分歧，broken-pkg 的 exports 为数组（形态未知），chain-pkg 仅经
 * peerDependencies 声明、其独有分歧依赖 chain-dep 用作「peer 不进遍
 * 历」的探针，opt-pg-like 仅经 optionalDependencies 声明（仍在遍历范
 * 围），absent-pkg 声明未装，buffer 建模与内置模块同名的 polyfill
 * （readable-stream 依赖形态）。
 */
async function withFixtures(fn: (dir: string) => Promise<void> | void) {
    const dir = await fs.mkdtemp(join(tmpdir(), "koishi-loader-interop-"));
    try {
        await writePkg(
            dir,
            "koishi-plugin-fixture",
            {
                name: "koishi-plugin-fixture",
                main: "index.js",
                dependencies: {
                    "pg-like": "*",
                    "normal-pkg": "*",
                    "broken-pkg": "*",
                    "absent-pkg": "*",
                    buffer: "*",
                    "esm-native-like": "*",
                    "type-module-pkg": "*",
                },
                optionalDependencies: { "opt-pg-like": "*" },
                peerDependencies: { "chain-pkg": "*" },
            },
            {
                "index.js":
                    "module.exports = { pg: require('pg-like'), normal: require('normal-pkg'), broken: require('broken-pkg') }",
            },
        );
        await writePkg(
            dir,
            "pg-like",
            {
                name: "pg-like",
                main: "cjs/index.js",
                exports: {
                    types: "./types/index.d.ts",
                    bun: "./esm/index.mjs",
                    workerd: "./cf/index.js",
                    import: "./esm/index.mjs",
                    default: "./cjs/index.js",
                },
            },
            {
                "esm/index.mjs":
                    "export default function pgEsm() { return 'esm' }",
                "cjs/index.js":
                    "module.exports = function pgCjs() { return 'cjs' }",
            },
        );
        await writePkg(
            dir,
            "normal-pkg",
            { name: "normal-pkg", main: "index.js" },
            { "index.js": "module.exports = { tag: 'normal' }" },
        );
        await writePkg(
            dir,
            "chain-pkg",
            {
                name: "chain-pkg",
                main: "index.js",
                dependencies: { "chain-dep": "*" },
            },
            {
                "index.js": "module.exports = { dep: require('chain-dep') }",
            },
        );
        await writePkg(
            dir,
            "chain-dep",
            {
                name: "chain-dep",
                main: "cjs/index.js",
                exports: {
                    types: "./types/index.d.ts",
                    bun: "./esm/index.mjs",
                    workerd: "./cf/index.js",
                    import: "./esm/index.mjs",
                    default: "./cjs/index.js",
                },
            },
            {
                "esm/index.mjs":
                    "export default function chainEsm() { return 'esm' }",
                "cjs/index.js":
                    "module.exports = function chainCjs() { return 'cjs' }",
            },
        );
        await writePkg(
            dir,
            "opt-pg-like",
            {
                name: "opt-pg-like",
                main: "cjs/index.js",
                exports: {
                    types: "./types/index.d.ts",
                    bun: "./esm/index.mjs",
                    workerd: "./cf/index.js",
                    import: "./esm/index.mjs",
                    default: "./cjs/index.js",
                },
            },
            {
                "esm/index.mjs":
                    "export default function optEsm() { return 'esm' }",
                "cjs/index.js":
                    "module.exports = function optCjs() { return 'cjs' }",
            },
        );
        await writePkg(
            dir,
            "broken-pkg",
            {
                name: "broken-pkg",
                main: "cjs/index.js",
                exports: ["./cjs/index.js"],
            },
            {
                "cjs/index.js": "module.exports = { tag: 'broken' }",
            },
        );
        // feross/buffer 形态的 polyfill：导出刻意不含 constants
        await writePkg(
            dir,
            "buffer",
            {
                name: "buffer",
                version: "6.0.3",
                main: "index.js",
            },
            {
                "index.js":
                    "module.exports = { Buffer: { isBuffer: () => false } }",
            },
        );
        // zigpty 形态：无 type 声明、exports "." 为字符串 .mjs 目标，
        // 入口顶层带副作用（原生加载在真包里于此 dlopen）
        await writePkg(
            dir,
            "esm-native-like",
            {
                name: "esm-native-like",
                exports: { ".": "./dist/index.mjs" },
            },
            {
                "dist/index.mjs":
                    "globalThis.__esmNativeLoaded = (globalThis.__esmNativeLoaded ?? 0) + 1",
            },
        );
        // type:module 的 .js 主入口：按扩展名与 type 双重语义均为 ESM
        await writePkg(
            dir,
            "type-module-pkg",
            {
                name: "type-module-pkg",
                type: "module",
                main: "index.js",
            },
            {
                "index.js":
                    "globalThis.__typeModuleLoaded = (globalThis.__typeModuleLoaded ?? 0) + 1",
            },
        );
        await fn(dir);
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}

describe("seedCjsInterop", () => {
    it("postgres 形态包：CJS 消费方拿到 Node 语义入口的导出", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            const plugin = require(entry) as {
                pg: () => string;
                normal: unknown;
                broken: unknown;
            };
            // require 命中种子：拿到 CJS 产物（函数）而非 ESM namespace
            expect(typeof plugin.pg).toBe("function");
            expect(plugin.pg()).toBe("cjs");
            // 无分歧包与未知形态包维持 Bun 原生行为
            expect(plugin.normal).toEqual({ tag: "normal" });
            expect(plugin.broken).toEqual({ tag: "broken" });
        });
    });

    it("peerDependencies 声明的包不进入遍历：其依赖树的分歧包不预置", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            // chain-pkg 仅经 peer 声明，未被遍历，其独有分歧依赖
            // chain-dep 的 require.cache 未被预置（保持 Bun 原生行为）
            const chainDepKey = require.resolve("chain-dep", {
                paths: [join(dir, "node_modules", "chain-pkg")],
            });
            expect(require.cache[chainDepKey]).toBeUndefined();
            // 对照：同树直接依赖的分歧修复不受 peer 排除误伤
            const pgKey = require.resolve("pg-like", {
                paths: [join(dir, "node_modules", "koishi-plugin-fixture")],
            });
            expect(typeof require.cache[pgKey]?.exports).toBe("function");
        });
    });

    it("optionalDependencies 仍在遍历范围：分歧包照常预置", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            const optKey = require.resolve("opt-pg-like", {
                paths: [join(dir, "node_modules", "koishi-plugin-fixture")],
            });
            expect(typeof require.cache[optKey]?.exports).toBe("function");
        });
    });

    it("ESM import 侧不受种子影响", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            // 以 ESM import 加载被 seed 的入口文件：仍按 ESM 求值
            const esm = (await import(
                Bun.pathToFileURL(
                    join(dir, "node_modules", "pg-like", "esm", "index.mjs"),
                ).href
            )) as { default: () => string };
            expect(esm.default()).toBe("esm");
        });
    });

    it("幂等：重复预置不重复加载、导出保持同一引用", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            const consumerDir = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
            );
            const key = require.resolve("pg-like", {
                paths: [consumerDir],
            });
            seedCjsInterop(entry);
            const first = require.cache[key]?.exports;
            expect(typeof first).toBe("function");
            seedCjsInterop(entry);
            expect(require.cache[key]?.exports).toBe(first);
        });
    });

    it("入口无 package.json（脚本插件）时安全跳过", () => {
        expect(() =>
            seedCjsInterop(join(tmpdir(), "definitely-lonely-xyz.js")),
        ).not.toThrow();
    });

    it("ESM 入口不预置不加载：依赖树里的原生顶层副作用不被引爆", async () => {
        await withFixtures(async (dir) => {
            // fixture 入口的顶层副作用经全局标记计数（被 require 即累加）
            const flags = globalThis as typeof globalThis & {
                __esmNativeLoaded?: number;
                __typeModuleLoaded?: number;
            };
            flags.__esmNativeLoaded = 0;
            flags.__typeModuleLoaded = 0;
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            // 两种 ESM 形态的入口均零执行（被 require 即视为引爆）
            expect(flags.__esmNativeLoaded).toBe(0);
            expect(flags.__typeModuleLoaded).toBe(0);
            // 同树的 CJS 分歧修复不受排除逻辑误伤
            const consumerDir = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
            );
            const pgKey = require.resolve("pg-like", {
                paths: [consumerDir],
            });
            expect(typeof require.cache[pgKey]?.exports).toBe("function");
        });
    });

    it("内置模块同名的 polyfill 依赖不预置（防劫持 require('buffer') 等）", async () => {
        await withFixtures(async (dir) => {
            const entry = join(
                dir,
                "node_modules",
                "koishi-plugin-fixture",
                "index.js",
            );
            seedCjsInterop(entry);
            try {
                // 裸名缓存键未被种入，内置 buffer 导出完好
                expect("buffer" in require.cache).toBe(false);
                // 裸名 require 正是被测对象（防 polyfill 劫持），不可改为 node: 前缀
                // biome-ignore lint/style/useNodejsImportProtocol: 测试裸名解析行为
                expect(typeof require("buffer").constants).toBe("object");
                // 同树的正常分歧修复（pg-like）不受守卫误伤
                const pgKey = require.resolve("pg-like", {
                    paths: [join(dir, "node_modules", "koishi-plugin-fixture")],
                });
                expect(typeof require.cache[pgKey]?.exports).toBe("function");
            } finally {
                // 守卫失效导致污染时清场，避免拖垮同进程的后续测试
                delete require.cache["buffer"];
            }
        });
    });
});

describe("nodeRequireEntry", () => {
    const base = "P:\\pkg";

    it("扁平条件表按键序取 Node require 首个命中（postgres 形态取 default）", () => {
        const manifest: Manifest = {
            exports: {
                types: "./types/index.d.ts",
                bun: "./esm/index.js",
                workerd: "./cf/index.js",
                import: "./esm/index.js",
                default: "./cjs/index.js",
            },
        };
        expect(nodeRequireEntry(manifest, base)).toBe(
            join(base, "cjs/index.js"),
        );
    });

    it("键序优先：default 在前则 default 生效（与 Node 一致）", () => {
        const manifest: Manifest = {
            exports: { default: "./d.js", require: "./c.cjs" },
        };
        expect(nodeRequireEntry(manifest, base)).toBe(join(base, "d.js"));
    });

    it('嵌套 "." 形态命中 require 条件', () => {
        const manifest: Manifest = {
            exports: {
                ".": {
                    import: "./m.mjs",
                    require: "./c.cjs",
                    default: "./d.js",
                },
            },
        };
        expect(nodeRequireEntry(manifest, base)).toBe(join(base, "c.cjs"));
    });

    it("无 exports 时回落 main", () => {
        expect(nodeRequireEntry({ main: "./lib.js" }, base)).toBe(
            join(base, "lib.js"),
        );
    });

    it("子路径表 / 数组 / 深层嵌套 / 非 main 字符串均为未知", () => {
        expect(
            nodeRequireEntry({ exports: { "./sub": "./s.js" } }, base),
        ).toBeUndefined();
        expect(nodeRequireEntry({ exports: ["./a.js"] }, base)).toBeUndefined();
        expect(
            nodeRequireEntry(
                {
                    exports: { ".": { require: { node: "./n.js" } } },
                },
                base,
            ),
        ).toBeUndefined();
        expect(nodeRequireEntry({ main: 42 }, base)).toBeUndefined();
        expect(nodeRequireEntry({}, base)).toBeUndefined();
    });
});
