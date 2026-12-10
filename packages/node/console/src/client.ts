// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 控制台客户端：服务端对一个浏览器 WebSocket 连接的封装。
 *
 * 职责：接收并分发前端 RPC 请求（请求-响应模式，带 id 关联），
 * 以及在连接建立时拉取全部数据服务的当前值推送给前端（完成首屏数据同步）。
 */

import type { IncomingMessage } from "node:http";
import {
    Context,
    coerce,
    Logger,
    Random,
    type Universal,
} from "@koishi-ce/koishi";
import type { DataService } from "./service.ts";

const logger = new Logger("console");

export class Client {
    /** 客户端随机标识 */
    readonly id: string = Random.id();

    readonly ctx: Context;
    /** 底层 WebSocket 连接 */
    public socket: Universal.WebSocket;
    /** WebSocket 升级请求（握手期的 HTTP 请求对象，可取头信息与来源地址） */
    public request: IncomingMessage;
    readonly ready: Promise<void>;
    private initialized = false;
    private closed = false;

    get active() {
        return this.initialized && !this.closed;
    }

    constructor(
        ctx: Context,
        socket: Universal.WebSocket,
        request: IncomingMessage,
    ) {
        this.ctx = ctx;
        this.socket = socket;
        this.request = request;
        socket.addEventListener("message", this.receive);
        const detach = () => {
            this.closed = true;
            socket.removeEventListener("message", this.receive);
        };
        const dispose = ctx.on("dispose", detach);
        socket.addEventListener("close", () => {
            detach();
            dispose();
        });
        this.ready = Promise.resolve()
            .then(async () => {
                if (this.closed) return;
                await ctx.parallel("console/handshake", this);
                if (this.closed) return;
                this.initialized = true;
                ctx.emit("console/connection", this);
                await this.refresh();
            })
            .catch((error: unknown) => {
                logger.warn(error);
                this.closed = true;
                socket.close(1011, "Console initialization failed");
            });
    }

    /**
     * 向客户端发送一条 JSON 消息。
     *
     * @param payload 任意可序列化对象
     */
    send(payload: unknown) {
        if (this.active) this.socket.send(JSON.stringify(payload));
    }

    /**
     * WebSocket 消息处理器：解析前端 RPC 请求并分发到对应监听器。
     *
     * 处理流程：查找监听器 → 拦截器事件鉴权（被拦截则回 unauthorized）→
     * 执行回调并按请求 id 回传结果或错误文本（coerce 格式化的堆栈）。
     */
    receive = async (data: Universal.WebSocket.MessageEvent) => {
        if (!this.initialized) await this.ready;
        if (!this.active) return;
        let request: unknown;
        try {
            request = JSON.parse(data.data.toString());
        } catch {
            return;
        }
        if (!request || typeof request !== "object") return;
        const { type, args, id } = request as Record<string, unknown>;
        if (typeof type !== "string" || !Array.isArray(args)) return;
        const service = this.ctx.console;
        const listener = service.listeners[type];
        if (!listener) {
            logger.info("unknown message:", type);
            return this.send({
                type: "response",
                body: { id, error: "not implemented" },
            });
        }

        const target = {
            kind: "listener",
            name: type,
        } as const;
        if (
            (await service.isUnauthorized(this, listener, target)) ||
            !this.active
        ) {
            return this.send({
                type: "response",
                body: { id, error: "unauthorized" },
            });
        }

        try {
            const value = await listener.callback.call(this, ...args);
            return this.send({
                type: "response",
                body: { id, value },
            });
        } catch (e) {
            logger.debug(e);
            const error = coerce(e);
            return this.send({
                type: "response",
                body: { id, error },
            });
        }
    };

    /**
     * 遍历所有已注册的数据服务（console.services.*），
     * 将各自当前数据全量推送给本客户端。用于连接建立后的首屏同步；
     * 被拦截器拦下的服务会下发 null（前端据此清空对应数据）。
     */
    async refresh() {
        if (!this.active) return;
        const console = this.ctx.console;
        await Promise.all(
            Object.keys(this.ctx.root[Context.internal]).map(async (name) => {
                if (!name.startsWith("console.services.")) return;
                // "console.services.".length === 17
                const key = name.slice(17);
                const service = this.ctx.get(name) as DataService;
                if (!service) return;
                const target = {
                    kind: "service",
                    name: key,
                } as const;
                if (
                    await console.isUnauthorized(this, service.options, target)
                ) {
                    return this.send({
                        type: "data",
                        body: { key, value: null },
                    });
                }

                try {
                    const value = await service.get(false, this);
                    if (!value) return;
                    // 生成数据期间会话可能已被吊销。
                    if (
                        await console.isUnauthorized(
                            this,
                            service.options,
                            target,
                        )
                    )
                        return;
                    this.send({
                        type: "data",
                        body: { key, value },
                    });
                } catch (error) {
                    logger.warn(error);
                }
            }),
        );
    }
}
