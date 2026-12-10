// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * console 宿主插件（浏览器环境变体，BrowserConsole）。
 *
 * 供控制台前端自身在浏览器里运行时使用（区别于 node 侧的 NodeConsole）：
 * 复用同一套基类，但通信 socket 来自 loader 挂载的
 * `Symbol.for("koishi.socket")` 全局约定，entry 也只取生产产物。
 */

import type { IncomingMessage } from "node:http";
import { Console, type Entry } from "@koishi-ce/console";
import { makeArray, Schema, type Universal } from "@koishi-ce/koishi";
import type {} from "@koishi-ce/loader";

export * from "@koishi-ce/console";

class BrowserConsole extends Console {
    static Config: Schema<BrowserConsole.Config> = Schema.object({});

    /**
     * 接入 loader 提供的 WebSocket（浏览器宿主的通信通道，
     * 与 NodeConsole 自行建立 server 层的方式不同）。
     */
    override start() {
        // 浏览器宿主在 loader 上挂载的 socket 是运行时约定，仅以全局 symbol 注册表键存在，
        // 无法在 Loader 类型上声明（Symbol.for 的返回值不是 unique symbol，不能用作接口键）
        // biome-ignore lint/plugin/no-double-cast: R4×2：symbol 注册表键（Symbol.for 返回值非 unique symbol 不能作接口键，无本仓挂载方可声明）+ 浏览器宿主无 HTTP 升级请求的壳对象（根除须放宽 console 公开类型并连锁改 auth 行为，超出类型收敛边界）
        const registry = this.ctx.loader as unknown as Record<symbol, unknown>;
        const socket = registry[Symbol.for("koishi.socket")];
        // 浏览器宿主没有 HTTP 升级请求，构造仅含空 headers 的壳对象以满足 Client.request 形状
        this.accept(
            socket as Universal.WebSocket,
            // biome-ignore lint/plugin/no-double-cast: R4×2：symbol 注册表键（Symbol.for 返回值非 unique symbol 不能作接口键，无本仓挂载方可声明）+ 浏览器宿主无 HTTP 升级请求的壳对象（根除须放宽 console 公开类型并连锁改 auth 行为，超出类型收敛边界）
            {
                headers: {},
            } as unknown as IncomingMessage,
        );
    }

    /** 解析 entry 产物：浏览器宿主无开发模式，统一取生产文件列表。 */
    override resolveEntry(files: Entry.Files) {
        if (typeof files === "string" || Array.isArray(files))
            return makeArray(files);
        return makeArray(files.prod);
    }
}

// erasableSyntaxOnly 禁止含运行时值的 namespace：Config 常量改挂为类的静态属性
// （BrowserConsole.Config 的取值不变），namespace 仅保留类型声明以维持类型访问
namespace BrowserConsole {
    /** 插件配置类型（当前无可用配置项）。 */
    export type Config = Record<never, never>;
}

export default BrowserConsole;
