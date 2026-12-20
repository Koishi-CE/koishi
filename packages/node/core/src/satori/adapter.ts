// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Satori 适配器基类（Adapter）与 WebSocket 客户端适配器抽象。
 *
 * 负责维护适配器下的 Bot 实例集合、连接生命周期以及带退避重连的
 * WebSocket 客户端基类。
 */
import type { Status, WebSocket } from "@satorijs/protocol";
import { type Context, z } from "cordis";
import { type Awaitable, remove, Time } from "cosmokit";
import type { Bot } from "./bot.ts";

// @satorijs/protocol 的 Status 为 ambient const enum，verbatimModuleSyntax 下不能直接值访问
const STATUS = {
    OFFLINE: 0 as Status,
    RECONNECT: 4 as Status,
} as const;

/** 平台适配器抽象基类，管理一组 Bot 实例的注册与连接生命周期。 */
export abstract class Adapter<
    C extends Context = Context,
    B extends Bot<C> = Bot<C>,
> {
    static schema = false as const;

    /** WebSocket 客户端连接重试配置的默认 Schema。 */
    static WsClientConfig: z<Adapter.WsClientConfig> = z
        .object({
            retryTimes: z
                .natural()
                .description("初次连接时的最大重试次数。")
                .default(6),
            retryInterval: z
                .natural()
                .role("ms")
                .description("初次连接时的重试时间间隔。")
                .default(5 * Time.second),
            retryLazy: z
                .natural()
                .role("ms")
                .description("连接关闭后的重试时间间隔。")
                .default(Time.minute),
        })
        .description("连接设置");

    static WsClientBase: typeof WsClientBaseImpl;
    static WsClient: typeof WsClientImpl;

    public bots: B[] = [];
    protected ctx: C;

    constructor(ctx: C) {
        this.ctx = ctx;
    }

    async connect(_bot: B) {}
    async disconnect(_bot: B) {}

    /** 将 Bot 挂载到当前适配器，并在上下文销毁时自动移除。 */
    fork(ctx: Context, bot: B) {
        bot.adapter = this as Adapter<C, Bot<C>>;
        this.bots.push(bot);
        ctx.on("dispose", () => {
            remove(this.bots, bot);
        });
    }
}

/** WebSocket 客户端适配器通用基类，封装建连、心跳外层重连与退避逻辑。 */
abstract class WsClientBaseImpl<
    C extends Context,
    B extends Bot<C>,
> extends Adapter<C, B> {
    public config: Adapter.WsClientConfig;
    protected socket?: WebSocket | undefined;
    protected connectionId = 0;

    protected abstract prepare(): Awaitable<WebSocket>;
    protected abstract accept(socket: WebSocket): void;
    protected abstract getActive(): boolean;
    protected abstract setStatus(status: Status, error?: Error): void;

    constructor(ctx: C, config: Adapter.WsClientConfig) {
        super(ctx);
        this.config = config;
    }

    async start() {
        let retryCount = 0;
        const connectionId = ++this.connectionId;
        const logger = this.ctx.logger("adapter");
        const { retryTimes, retryInterval, retryLazy } = this.config;

        const reconnect = (initial: boolean, message: string) => {
            if (!this.getActive() || connectionId !== this.connectionId) return;

            let timeout = retryInterval;
            if (retryCount >= retryTimes) {
                if (initial) {
                    return this.setStatus(STATUS.OFFLINE, new Error(message));
                }
                timeout = retryLazy;
            }

            retryCount++;
            this.setStatus(STATUS.RECONNECT);
            logger.warn(`${message}, will retry in ${Time.format(timeout)}...`);
            setTimeout(() => {
                if (!this.getActive() || connectionId !== this.connectionId)
                    return;
                connect();
            }, timeout);
        };

        const connect = async (initial = false) => {
            logger.debug("websocket client opening");
            let socket: WebSocket;
            try {
                socket = await this.prepare();
            } catch (error: unknown) {
                const reason =
                    error instanceof Error ? error.toString() : String(error);
                reconnect(initial, reason || "failed to prepare websocket");
                return;
            }

            // 去除查询参数以保护鉴权信息等隐私
            const url = socket.url.replace(/\?.+/, "");

            socket.addEventListener("error", (event) => {
                if (event.message) logger.warn(event.message);
            });

            socket.addEventListener("close", ({ code, reason }) => {
                if (this.socket === socket) this.socket = undefined;
                logger.debug(`websocket closed with ${code}`);
                reconnect(
                    initial,
                    reason.toString() ||
                        `failed to connect to ${url}, code: ${code}`,
                );
            });

            socket.addEventListener("open", () => {
                retryCount = 0;
                this.socket = socket;
                logger.info("connect to server: %c", url);
                this.accept(socket);
            });
        };

        connect(true);
    }

    async stop() {
        this.socket?.close();
    }
}

/** 绑定单个 Bot 实例的 WebSocket 客户端适配器基类。 */
abstract class WsClientImpl<
    C extends Context,
    B extends Bot<C, Adapter.WsClientConfig>,
> extends WsClientBaseImpl<C, B> {
    static reusable = true;

    public bot: B;

    constructor(ctx: C, bot: B) {
        super(ctx, bot.config);
        this.bot = bot;
        bot.adapter = this as Adapter<C, Bot<C>>;
    }

    getActive() {
        return this.bot.isActive;
    }

    setStatus(status: Status, error?: Error) {
        this.bot.status = status;
        this.bot.error = error;
    }

    override async connect(_bot: B) {
        this.start();
    }

    override async disconnect(_bot: B) {
        this.stop();
    }
}

Adapter.WsClientBase = WsClientBaseImpl;
Adapter.WsClient = WsClientImpl;

export namespace Adapter {
    export interface WsClientConfig {
        retryLazy: number;
        retryTimes: number;
        retryInterval: number;
    }

    export type WsClientBase<
        C extends Context,
        B extends Bot<C>,
    > = WsClientBaseImpl<C, B>;

    export type WsClient<
        C extends Context,
        B extends Bot<C, WsClientConfig>,
    > = WsClientImpl<C, B>;
}
