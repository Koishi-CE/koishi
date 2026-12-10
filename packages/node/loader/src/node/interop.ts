// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Bun require 的 ESM 入口分歧修复：require.cache 种子预置。
 *
 * 背景：Bun 把 package.json exports 的 "bun" 条件同时应用在 require 与
 * import 上（Node 的 require 条件集不含 "bun"）。声明了该条件的包——
 * 典型如 postgres@3.4.x，exports 依次为 types / bun→src/index.js（ESM）/
 * workerd / import / default→cjs/src/index.js（CJS）——在 Node 下被 CJS
 * 消费方 require 到 CJS 产物，而在 Bun 下 require 到 ESM namespace。上
 * 游经 esbuild 编译的 CJS 产物用 __toESM(mod, 1) 的 node 兼容 interop 包
 * 装依赖：isNodeMode 无条件把整个 required 对象当作 default，无视
 * namespace 自带的 __esModule 与 default——调用点拿到的是 namespace 而
 * 非函数，@minatojs/driver-postgres 的 start() 便抛 "is not a function
 * ... is an instance of Module"（同一链路在 Node 下无此问题）。
 *
 * 修复：加载插件前自插件包遍历依赖树（dependencies / optionalDependencies，
 * 进程内按包目录记忆化），对每个「Bun require 实
 * 际命中入口 ≠ Node require 语义入口」的包，把 Node 语义入口（CJS 产
 * 物）的 require 结果预置进 require.cache[Bun require 入口键]——消费方
 * require 的解析结果与缓存键即 require.resolve(spec, { paths: [消费方
 * 目录] }) 的返回（树内上下文为字面 node_modules 路径，实证与消费方一
 * 致）。ESM import 侧不读 require.cache（实证种子不影响 import），两侧
 * 互不干扰；无分歧的包不做任何动作，行为与未启用本逻辑时完全一致。
 *
 * 已知边界（刻意保守，宁可漏修不可误伤）：
 * - 仅识别 "." 主入口的扁平条件表与一层 "." 嵌套；数组、子路径表、更
 *   深嵌套一律视为未知、不预置；
 * - Node 语义入口必须真实存在且可 require，否则跳过；
 * - require.resolve 返回裸名（内置模块的解析结果）时不预置：与内置
 *   模块同名的 npm polyfill（如 readable-stream 声明的 buffer / events /
 *   process）种进裸名缓存键会全进程劫持内置模块导出；
 * - 解析失败（含 Bun 的进程内负缓存）不重试、不预置；
 * - Node 语义入口以本模块（loader）上下文加载，其依赖沿 node_modules
 *   链解析——提升（hoisted）布局下与 Node 行为一致，嵌套副本布局为
 *   已知近似；
 * - 单进程遍历的包目录数设上限，防御病态巨型依赖树拖慢启动。
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { Logger } from "@koishi-ce/core";

const logger = new Logger("app");

/**
 * 依赖树遍历覆盖的清单字段（devDependencies 不在运行时 require 链上）。
 * 刻意不含 peerDependencies：peer 包的 interop 分歧在其被真正 require
 * 时才需要预置，而 koishi 生态所有插件都 peer 框架本体，沿 peer 遍历必
 * 然爬上 cordis / satori / minato 全家撞 maxVisited 上限；且 monorepo +
 * isolated 布局下逐层爬链定位的 stat 次数随树深爆炸（实测单实例 28 万
 * 次 existsSync、启动冻结两分余钟）。宁可漏修不可误伤，若下游真出现
 * peer 包的分歧个案再定向处理。
 */
const dependencyFields = ["dependencies", "optionalDependencies"] as const;

/**
 * Node require 语义下的 exports 条件集。条件匹配按 exports 对象的键序
 * 取首个命中（与 Node 一致），"types" / "bun" / "workerd" / "import"
 * 等键不在集合内、自然跳过。
 */
const nodeRequireConditions = ["require", "node", "default"];

/** 单进程遍历的包目录上限：超出后停止深入，防御病态依赖树拖慢启动 */
const maxVisited = 500;

const isWindows = process.platform === "win32";

/** 路径归一（win32 大小写不敏感）用于集合与等值比较 */
function normalizePath(path: string): string {
    return isWindows ? path.toLowerCase() : path;
}

/** 参与遍历与判定的包清单字段（形态宽松，读取失败即放弃分析） */
export interface Manifest {
    main?: unknown;
    type?: unknown;
    exports?: unknown;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
}

/** 进程级记忆化：已遍历的包目录（归一化） */
const visited = new Set<string>();
/** 已预置种子的 require.cache 键（归一化） */
const seeded = new Set<string>();

/** 读取包清单，任何失败均视为不可分析 */
function readManifest(dir: string): Manifest | undefined {
    try {
        return JSON.parse(
            readFileSync(join(dir, "package.json"), "utf8"),
        ) as Manifest;
    } catch {
        return undefined;
    }
}

/**
 * 在 exports 条件表中按 Node require 条件集取首个命中的相对目标。
 * 仅识别字符串目标；命中键的值仍为对象/数组等复杂形态时视为未知。
 */
function resolveExportTarget(exportsField: unknown): string | undefined {
    if (typeof exportsField !== "object" || exportsField === null) {
        return undefined;
    }
    if (Array.isArray(exportsField)) return undefined;
    const record = exportsField as Record<string, unknown>;
    let map: Record<string, unknown>;
    if ("." in record) {
        const dot = record["."];
        if (typeof dot === "string") return dot;
        if (typeof dot !== "object" || dot === null || Array.isArray(dot)) {
            return undefined;
        }
        map = dot as Record<string, unknown>;
    } else {
        // 无 "." 键：存在子路径键则主入口缺失；否则整体视作条件表
        if (Object.keys(record).some((key) => key.startsWith("."))) {
            return undefined;
        }
        map = record;
    }
    for (const key of Object.keys(map)) {
        if (!nodeRequireConditions.includes(key)) continue;
        const value = map[key];
        return typeof value === "string" ? value : undefined;
    }
    return undefined;
}

/**
 * 按 Node require 语义计算包主入口的绝对路径：exports 存在时按
 * require / node / default 条件序解析 "."（无法识别的形态返回
 * undefined）；无 exports 时回落 main。只做路径计算，不校验存在性。
 */
export function nodeRequireEntry(
    manifest: Manifest,
    pkgDir: string,
): string | undefined {
    let target: string | undefined;
    if (manifest.exports === undefined || manifest.exports === null) {
        if (typeof manifest.main !== "string") return undefined;
        target = manifest.main;
    } else {
        target = resolveExportTarget(manifest.exports);
    }
    if (!target) return undefined;
    return join(pkgDir, target);
}

/**
 * Node require 语义下该入口是否确定按 CJS 加载：.cjs 后缀恒为 CJS，
 * .js 后缀仅在包未声明 type:module 时为 CJS；其余（.mjs / .mts / .ts /
 * type:module 的 .js 等）没有 CJS 基准，不但无 interop 种子可预置，
 * 真实 require 还会执行入口的顶层副作用——依赖树里携带原生绑定的包
 * （如 unocss 66.10 链上的 zigpty：入口顶层 dlopen，在 Bun win32 上
 * 直接段错误且 try/catch 不可捕获）会被无差别引爆，必须整体排除。
 */
function isCjsEntry(manifest: Manifest, entry: string): boolean {
    if (entry.endsWith(".cjs")) return true;
    if (!entry.endsWith(".js")) return false;
    return manifest.type !== "module";
}

/**
 * 未命中向上爬链的层数上限：防御「未安装的 spec 一路 existsSync 爬到
 * 文件系统根」的长尾。真实布局下依赖至多数层内命中（嵌套副本 / 提升均
 * 在安装树内），远达不到此值；超限即视为未安装，与解析 API 的语义边界
 * 无关，是刻意的性能护栏。
 */
const maxResolveMisses = 16;

/** 沿 node_modules 链向上探测包目录（纯 fs，不触碰解析 API 及其负缓存） */
function resolvePackageDir(name: string, from: string): string | undefined {
    let dir = from;
    let misses = 0;
    while (misses < maxResolveMisses) {
        const candidate = join(dir, "node_modules", name);
        if (existsSync(join(candidate, "package.json"))) return candidate;
        const parent = dirname(dir);
        if (parent === dir) return undefined;
        dir = parent;
        misses++;
    }
    return undefined;
}

/** 自入口文件向上找最近的 package.json 所在目录（无清单则不处理） */
function findPackageRoot(entryFile: string): string | undefined {
    let dir = dirname(entryFile);
    for (;;) {
        if (existsSync(join(dir, "package.json"))) return dir;
        const parent = dirname(dir);
        if (parent === dir) return undefined;
        dir = parent;
    }
}

/**
 * 对单个依赖判定分歧并预置种子：Bun require 实际命中入口
 * （require.resolve 的 paths 形态即消费方 require 的解析结果与缓存键）
 * 若异于 Node require 语义入口，则把后者的加载结果放到前者的键上。
 */
function trySeed(spec: string, consumerDir: string, depDir: string): void {
    const manifest = readManifest(depDir);
    if (!manifest) return;
    const nodeEntry = nodeRequireEntry(manifest, depDir);
    // Node 语义入口未知（形态无法识别）或不存在：没有可信基准，不预置
    if (!nodeEntry || !existsSync(nodeEntry)) return;
    // 非 CJS 入口不预置（理由见 isCjsEntry：无基准，且 require 会引爆
    // 依赖树里带原生顶层副作用的包）
    if (!isCjsEntry(manifest, nodeEntry)) return;
    let bunEntry: string;
    try {
        bunEntry = require.resolve(spec, {
            paths: [consumerDir],
        });
    } catch {
        return;
    }
    // 裸名是内置模块的解析结果（依赖树里存在同名 npm polyfill 时出现，
    // 如 readable-stream 声明的 buffer / events / process）：其缓存键与
    // 内置模块的 require 相撞，把 polyfill 种进去等于全进程劫持内置模块
    // 导出（feross/buffer 无 constants，pino→thread-stream 顶层取
    // buffer.constants.MAX_STRING_LENGTH 即崩），必须跳过
    if (!isAbsolute(bunEntry)) return;
    const key = normalizePath(bunEntry);
    if (seeded.has(key)) return;
    if (key === normalizePath(nodeEntry)) return;
    // 两路径指向同一实体文件（symlink 布局形态差异：Bun 的 resolve 输出
    // realpath，纯 fs 爬链拿到的是链接路径）时并非真分歧——Bun 运行时
    // require 会自行加载并缓存，预置只是多余地执行一遍入口副作用
    try {
        if (realpathSync(nodeEntry) === realpathSync(bunEntry)) return;
    } catch {}
    let exports: unknown;
    try {
        exports = require(nodeEntry);
    } catch {
        // Node 语义入口自身加载失败：宁可不修，不能把失败扩散到消费方
        return;
    }
    // 鸭子模块种子：只造消费方实际读取的 5 个字段。@types/node 的 Module
    // 声明了 10 个必填成员，补齐其余（parent/paths/require 等）stub 才能
    // 合法赋值——那是比双重断言更差的撒谎；双重断言在此精确表达
    // 「明知不完整而注入」（下方两处 cache 写入同源同型）
    const entry = {
        exports,
        filename: bunEntry,
        id: bunEntry,
        loaded: true,
        children: [],
    };
    require.cache[bunEntry] =
        // biome-ignore lint/plugin/no-double-cast: R4 鸭子模块注入 require.cache：刻意只造消费方读取的 5 字段，补齐 @types/node 全量 10 必填成员是更差的撒谎（CE 原创 interop，非上游）
        entry as unknown as (typeof require.cache)[string];
    seeded.add(key);
    logger.debug(
        "seeded cjs interop for %c (%s -> %s)",
        spec,
        bunEntry,
        nodeEntry,
    );
    // 符号链接布局下部分上下文可能以 realpath 为缓存键，补一份等价种子
    try {
        const real = realpathSync(bunEntry);
        if (real !== bunEntry && !(real in require.cache)) {
            require.cache[real] =
                // biome-ignore lint/plugin/no-double-cast: R4 鸭子模块注入 require.cache：刻意只造消费方读取的 5 字段，补齐 @types/node 全量 10 必填成员是更差的撒谎（CE 原创 interop，非上游）
                entry as unknown as (typeof require.cache)[string];
        }
    } catch {}
}

/** 自包目录遍历依赖树（进程内按包目录记忆化），逐依赖尝试种子预置 */
function walkTree(pkgDir: string): void {
    if (visited.size >= maxVisited) return;
    const memo = normalizePath(pkgDir);
    if (visited.has(memo)) return;
    visited.add(memo);
    const manifest = readManifest(pkgDir);
    if (!manifest) return;
    for (const field of dependencyFields) {
        const deps = manifest[field];
        if (!deps) continue;
        for (const spec of Object.keys(deps)) {
            // 类型包不在运行时 require 链上
            if (spec.startsWith("@types/")) continue;
            const depDir = resolvePackageDir(spec, pkgDir);
            // 未安装（含缺失的可选依赖）：跳过，绝不触发解析 API
            if (!depDir) continue;
            trySeed(spec, pkgDir, depDir);
            walkTree(depDir);
        }
    }
}

/**
 * 加载插件入口前预置 CJS interop 种子：自插件包起遍历依赖树，修正
 * Bun require 因 "bun" 导出条件命中 ESM 入口造成的 interop 分歧。
 * 幂等（进程内记忆化）；无分歧时零副作用。
 */
export function seedCjsInterop(entryFile: string): void {
    const root = findPackageRoot(entryFile);
    if (root) walkTree(root);
}
