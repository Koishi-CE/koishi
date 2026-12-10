// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * @koishi-ce/console-builder 构建入口（node 侧）。
 *
 * 提供两个编程式 API（本仓库的前端构建没有 vite 配置文件，全部在此完成）：
 * - `build(root)`：构建单个 webui 插件的前端（`<插件目录>/client/` → `dist/`），
 *   由 `koishi-console` CLI（src/bin.ts）暴露给各插件使用；
 * - `createServer(baseDir)`：创建开发模式的 vite 中间件服务器。
 *
 * 宿主总装在 assemble.ts（同包 `koishi-console build` 的无参分支）。
 */

import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import * as vite from "vite";
import { collectWorkspaceAliases } from "./alias.ts";
import { locateApp } from "./app.ts";
import { iconsPlugin } from "./icons.ts";
import { yaml } from "./yaml.ts";

// 宿主 SPA（app 目录）定位的唯一入口，转出给宿主侧的 devMode 等调用方；
// 工作区别名计算（独立模块，供单测与外部复用），转出
export { collectWorkspaceAliases, locateApp };

// vite 8 基于 rolldown,rollup 已不在依赖树中;这里按实际消费的字段
// 局部声明构建产物类型(替代原先的 `import type { RollupOutput }`)
interface BuildResult {
    output: Array<{
        fileName: string;
        type: string;
        source?: string | Uint8Array;
        code?: string;
    }>;
}

const workspaceAliases = await collectWorkspaceAliases();

// 虚拟子路径 "schemastery-vue/client" 的运行时载体（补齐真实包缺失的
// SchemaBase 具名导出）绝对路径；类型面由根 tsconfig.client.json 的
// paths 解析到 schemastery-client.ts。
// 优先从 components 包的工作区别名推导；下游（npm 安装）形态下工作区
// 别名表为空，从本包根向父级逐级 node_modules 纯 fs 探测 components 包
// （不走解析 API：Bun 会把失败的解析按父目录快照缓存，刚装好的包可能
// 探不到）。两者都失败时返回空串，别名表须省略该键——空串值的 alias
// 会让 vite/rolldown 以空 specifier 解析直接报错。
function locateRuntimeShim(): string {
    const fromAlias = (workspaceAliases["@koishi-ce/components"] ?? "").replace(
        /src\/index\.ts$/,
        "src/form/schemastery-runtime.ts",
    );
    if (fromAlias) return fromAlias;
    // 源码形态（src/）与产物形态（lib/）都在包根下一级，先回到包根
    let dir = resolve(import.meta.dir, "..");
    while (true) {
        const candidate = `${dir}/node_modules/@koishi-ce/components/src/form/schemastery-runtime.ts`;
        if (existsSync(candidate)) return candidate.replace(/\\/g, "/");
        const parent = resolve(dir, "..");
        if (parent === dir) return "";
        dir = parent;
    }
}

const runtimeShimPath = locateRuntimeShim();

/**
 * 构建单个 webui 插件的前端产物。
 *
 * @param root 插件目录（无 `client/` 子目录时视为该插件没有前端，跳过）
 * @param config 额外的 vite 配置，逐层合并覆盖下方默认值
 * @returns 是否执行了构建：目录无 `client/` 时为 false（CLI 据此把
 *   「传错目录静默假成」改为显式报错；程序化调用方可按需忽略）
 */
export async function build(
    root: string,
    config: vite.UserConfig = {},
): Promise<boolean> {
    if (!existsSync(`${root}/client`)) return false;

    // 插件可自带 `build/client.ts` 导出额外的 vite 配置覆盖下方默认值
    // （vite 只自动发现 vite.config.*，不会加载该路径，须在此显式接线），
    // 如 analytics 的 fuck-echarts 符号遮蔽修补
    const overridePath = `${root}/build/client.ts`;
    if (existsSync(overridePath)) {
        const mod = await import(Bun.pathToFileURL(overridePath).href);
        config = vite.mergeConfig(config, mod.default ?? mod);
    }

    // 产物约定：固定写入插件目录下的 dist/，清空后重建
    const outDir = `${root}/dist`;
    if (existsSync(outDir)) {
        await rm(outDir, { recursive: true });
    }
    await mkdir(outDir, { recursive: true });

    const results = (await vite.build(
        vite.mergeConfig(
            {
                root,
                build: {
                    write: false,
                    outDir: "dist",
                    assetsDir: "",
                    minify: true,
                    emptyOutDir: true,
                    commonjsOptions: {
                        strictRequires: true,
                    },
                    lib: {
                        entry: `${root}/client/index.ts`,
                        fileName: "index",
                        formats: ["es"],
                    },
                    rollupOptions: {
                        makeAbsoluteExternalsRelative: true,
                        // unocss 全局模式插件在扫描阶段会对 "virtual:uno.css" 二次
                        // resolve 并误报为多文件导入（单构建内即触发，与并发无关），
                        // 仓库侧无法根治，直接静默
                        onwarn(warning, warn) {
                            if (
                                warning.message.includes(
                                    "is being imported multiple times",
                                )
                            ) {
                                return;
                            }
                            warn(warning);
                        },
                        // 运行时由宿主控制台提供的共享依赖（vue.js / client.js 等），
                        // 不打入插件产物，插件在浏览器中向宿主索取
                        external: [
                            "vue",
                            "vue-router",
                            "@vueuse/core",
                            "@koishi-ce/client",
                        ],
                        output: {
                            format: "iife",
                        },
                    },
                },
                plugins: [
                    // 图标虚拟模块（~icons/k/*）的编译期转换，见 icons.ts
                    await iconsPlugin(),
                    // 钉死剥离模板注释：注释写在 template 根元素之前时，SFC 会被
                    // 编译成多根 fragment，Vue 随之禁用 attribute 透传（外部传入的
                    // class 落不到 svg 上，侧栏图标因此丢掉尺寸类）；生产语义本就
                    // 应剥注释，这里显式钉死，避免随 NODE_ENV 漂移。dev server
                    // 同步钉死，保证开发态与产物行为一致
                    vue({
                        template: {
                            compilerOptions: { comments: false },
                        },
                    }),
                    yaml(),
                    (
                        await import("unocss/vite")
                    ).default({
                        presets: [
                            (
                                await import("unocss/preset-mini")
                            ).default({
                                preflight: false,
                            }),
                        ],
                    }),
                ],
                resolve: {
                    alias: {
                        ...workspaceAliases,
                        // 插件侧不打包 vue-i18n 本体，运行时复用宿主 client 包
                        // 再导出的实例（配合上面的 external 生效）
                        "vue-i18n": "@koishi-ce/client",
                        // 组件库同样经由宿主 client 包提供，避免每个插件
                        // 都把整套组件库重复打进产物
                        "@koishi-ce/components": "@koishi-ce/client",
                        // 下游防御：第三方插件若以 npm 名 @koishijs/components
                        // 引用组件库，重定向到本仓 workspace 版 components 源码，
                        // 避免 npm 版整套组件库再打一份造成双实例
                        // （本仓源码已不再引用该 npm 名，market 已 vendor 化）
                        "@koishijs/components":
                            workspaceAliases["@koishi-ce/components"],
                        // 虚拟子路径的运行时载体（补齐真实包缺失的 SchemaBase
                        // 具名导出）；类型面由 tsconfig.client.json 的 paths
                        // 解析到 schemastery-client.ts。下游探测失败时
                        // 省略该键（空串值会炸 resolve）
                        ...(runtimeShimPath
                            ? {
                                  "schemastery-vue/client": runtimeShimPath,
                              }
                            : {}),
                    },
                },
                define: {
                    "process.env.NODE_ENV": '"production"',
                },
            } as vite.InlineConfig,
            config,
        ),
    )) as BuildResult[];

    // build.write: false 让构建结果留在内存里，由这里手动落盘，
    // 以便对文件名和 JS 产物做后处理
    for (const item of results[0]?.output ?? []) {
        // lib es 格式的产物名是 index.mjs，统一改名为 index.js；css 产物
        // 默认名是 index.css，统一改名为 style.css（console 服务端的
        // resolveEntry 按该约定探测并下发）。rolldown 的 output 条目是
        // 冻结对象，不能原地改写
        let fileName = item.fileName;
        if (fileName === "index.mjs") fileName = "index.js";
        if (fileName === "index.css") fileName = "style.css";
        const dest = `${root}/dist/${fileName}`;
        if (item.type === "asset") {
            if (item.source === undefined) {
                console.warn(
                    `[console-builder] 产物 ${fileName} 为 asset 但缺少 source，已跳过写入`,
                );
                continue;
            }
            await Bun.write(dest, item.source);
        } else if (item.code !== undefined) {
            // JS 产物再过一次 rolldown 的 minify：仅压缩空白、不动标识符
            // （compress/mangle 均由上面的 minify: true 完成），oxc 原生按
            // UTF-8 输出，中文等非 ASCII 字符不会被转义成 \u 序列。
            // 替代已废弃的 transformWithEsbuild（其 minifyWhitespace+charset
            // 组合在此等价于 compress:false + mangle:false 的默认 codegen）
            const { code } = await vite.minify(dest, item.code, {
                compress: false,
                mangle: false,
            });
            await Bun.write(dest, code);
        } else {
            // chunk 产物缺 code 时静默丢弃会让浏览器端以 404 的形式
            // 暴露（产物引用了不存在的分包），留痕指向真实原因
            console.warn(
                `[console-builder] 产物 ${fileName} 为 chunk 但缺少 code，已跳过写入`,
            );
        }
    }
    return true;
}

/**
 * 创建开发模式下的 vite dev server（middlewareMode，不监听独立端口，
 * 由宿主 HTTP 服务挂载到 `/vite/` 前缀下）。
 *
 * @param baseDir 用于圈定文件访问范围的工作区根目录
 * @param config 额外的 vite 配置
 * @returns vite 的 ViteDevServer 实例
 */
export async function createServer(
    baseDir: string,
    config: vite.InlineConfig = {},
) {
    // 开发模式下以宿主控制台 SPA 为入口（定位集中在 app.ts）
    const root = locateApp();
    return vite.createServer(
        vite.mergeConfig(
            {
                root,
                base: "/vite/",
                // 与总装构建一致：静态资产在包根 assets/（root 外）
                publicDir: "../assets",
                server: {
                    middlewareMode: true,
                    fs: {
                        allow: [vite.searchForWorkspaceRoot(baseDir)],
                    },
                },
                plugins: [
                    // 图标虚拟模块（~icons/k/*）的编译期转换，见 icons.ts
                    await iconsPlugin(),
                    // 钉死剥离模板注释：注释写在 template 根元素之前时，SFC 会被
                    // 编译成多根 fragment，Vue 随之禁用 attribute 透传（外部传入的
                    // class 落不到 svg 上，侧栏图标因此丢掉尺寸类）；生产语义本就
                    // 应剥注释，这里显式钉死，避免随 NODE_ENV 漂移。dev server
                    // 同步钉死，保证开发态与产物行为一致
                    vue({
                        template: {
                            compilerOptions: { comments: false },
                        },
                    }),
                    yaml(),
                    (await import("unocss/vite")).default({
                        presets: [
                            (await import("unocss/preset-mini")).default({
                                preflight: false,
                            }),
                        ],
                    }),
                ],
                resolve: {
                    // 强制这些依赖全局单实例，避免不同副本并存导致
                    // （例如多个 vue 实例）运行异常
                    dedupe: [
                        "vue",
                        "vue-demi",
                        "vue-router",
                        "element-plus",
                        "@vueuse/core",
                        "@popperjs/core",
                        "marked",
                        "dompurify",
                    ],
                    alias: {
                        // 向后兼容：旧式插件以相对路径引用宿主共享包
                        "../client.js": "@koishi-ce/client",
                        "../vue.js": "vue",
                        "../vue-router.js": "vue-router",
                        "../vueuse.js": "@vueuse/core",
                        // 虚拟子路径的运行时载体（同 build 的别名说明）；
                        // 下游探测失败时省略该键（空串值会炸 resolve）
                        ...(runtimeShimPath
                            ? {
                                  "schemastery-vue/client": runtimeShimPath,
                              }
                            : {}),
                    },
                },
                optimizeDeps: {
                    include: [
                        "vue",
                        "vue-router",
                        "element-plus",
                        "@vueuse/core",
                        "@popperjs/core",
                        "marked",
                        "dompurify",
                        // logger 的前端值导入 reggol，其 browser 入口 external 了
                        // CJS 依赖 object-inspect；不经预打包裸 ESM 导入 CJS 会
                        // 报「does not provide an export named 'default'」
                        "reggol",
                    ],
                    // 宿主与组件库以 TS 源码 + .yml 词典的形态发布，必须走
                    // dev transform 管线逐文件服务（yaml 插件在此生效）；
                    // 一旦落入依赖预打包，rolldown 会把 .yml 当 JS 解析，
                    // 直接报 PARSE_ERROR。工作区内两者经工作区别名映射为
                    // 绝对路径、天然不进 optimizer；下游 npm 安装形态下别名
                    // 表为空、以裸包名参与解析，须在此显式排除。
                    // schemastery-vue 同理（裸名与 form 所用的 /client 子路径
                    // 都要排除）：它以 TS 源码 + .vue 发布，optimizer 对其
                    // 预打包会产出指向不存在产物的引用（server 控制台报
                    // does not exist ... deps/schemastery-vue.js），而 /client
                    // 子路径经 alias 预打包成功时又会把整套 cosmokit 以另一
                    // 份实例内联进 deps 产物——组件库入口的 star 导出因此在
                    // 浏览器端被判 conflicting star exports，全部 webui 插件
                    // 前端加载失败（侧栏空白）。排除后统一走源码 transform，
                    // cosmokit 全链单实例单 URL。
                    exclude: [
                        "@koishi-ce/client",
                        "@koishi-ce/components",
                        "schemastery-vue",
                        "schemastery-vue/client",
                    ],
                },
                build: {
                    rollupOptions: {
                        input: `${root}/index.html`,
                    },
                },
            } as vite.InlineConfig,
            config,
        ),
    );
}
