// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 内化的 Satori 协议核心模块入口（原 `@satorijs/core`）。
 *
 * 在 cordis 3.x 内洽线上提供 `Satori` 服务、`SatoriContext`、`Bot`、
 * `Adapter`、`Session`、`MessageEncoder`、`InternalRouter`、`JsonForm`
 * 等协议层抽象，并完成对 `cordis` 与 `@cordisjs/plugin-http` 的模块增强。
 */
import { type FileResponse, HTTP } from "@cordisjs/plugin-http";
import h from "@satorijs/element";
import type { Meta, Response, SendOptions } from "@satorijs/protocol";
import { Context, Logger, Service, z } from "cordis";
import { type Awaitable, type Dict, defineProperty } from "cosmokit";
import type { Bot } from "./bot.ts";
import {
    type ExtractParams,
    type InternalRequest,
    InternalRouter,
    JsonForm,
} from "./internal.ts";
import type { Session } from "./session.ts";

h.warn = new Logger("element").warn;

export type { Fragment, Render } from "@satorijs/element";
export * as Universal from "@satorijs/protocol";

export * from "cordis";
export * from "cosmokit";
export * from "./adapter.ts";
export * from "./bot.ts";
export * from "./internal.ts";
export * from "./message.ts";
export * from "./session.ts";
export { HTTP, HTTP as Quester, h, h as Element, h as segment };

declare module "cordis" {
    export interface Context {
        [Context.session]: Session<this>;
        satori: Satori<this>;
        bots: Bot<this>[] & Dict<Bot<this>>;
        component(
            name: string,
            component: Component<GetSession<this>>,
            options?: Component.Options,
        ): () => void;
    }

    export namespace Context {
        const session: unique symbol;
    }

    interface Events<C> {
        "satori/meta"(): void;
        "internal/session"(session: GetSession<C>): void;
        "interaction/command"(session: GetSession<C>): void;
        "interaction/button"(session: GetSession<C>): void;
        message(session: GetSession<C>): void;
        "message-created"(session: GetSession<C>): void;
        "message-deleted"(session: GetSession<C>): void;
        "message-updated"(session: GetSession<C>): void;
        "message-pinned"(session: GetSession<C>): void;
        "message-unpinned"(session: GetSession<C>): void;
        "guild-added"(session: GetSession<C>): void;
        "guild-removed"(session: GetSession<C>): void;
        "guild-updated"(session: GetSession<C>): void;
        "guild-member-added"(session: GetSession<C>): void;
        "guild-member-removed"(session: GetSession<C>): void;
        "guild-member-updated"(session: GetSession<C>): void;
        "guild-role-created"(session: GetSession<C>): void;
        "guild-role-deleted"(session: GetSession<C>): void;
        "guild-role-updated"(session: GetSession<C>): void;
        "reaction-added"(session: GetSession<C>): void;
        "reaction-removed"(session: GetSession<C>): void;
        "login-added"(session: GetSession<C>): void;
        "login-removed"(session: GetSession<C>): void;
        "login-updated"(session: GetSession<C>): void;
        "friend-request"(session: GetSession<C>): void;
        "guild-request"(session: GetSession<C>): void;
        "guild-member-request"(session: GetSession<C>): void;
        "before-send"(
            session: GetSession<C>,
            options: SendOptions,
            // biome-ignore lint/suspicious/noConfusingVoidType: 事件监听器允许无返回值（void）或返回 boolean 拦截发送
        ): Awaitable<void | boolean>;
        send(session: GetSession<C>): void;
        /** @deprecated 请改用 `login-added`。 */
        "bot-added"(client: Bot<C>): void;
        /** @deprecated 请改用 `login-removed`。 */
        "bot-removed"(client: Bot<C>): void;
        /** @deprecated 请改用 `login-updated`。 */
        "bot-status-updated"(client: Bot<C>): void;
        "bot-connect"(client: Bot<C>): Awaitable<void>;
        "bot-disconnect"(client: Bot<C>): Awaitable<void>;
    }
}

declare module "@cordisjs/plugin-http" {
    namespace HTTP {
        export function createConfig(
            this: typeof HTTP,
            endpoint?: string | boolean,
        ): z<Config>;
    }
}

HTTP.createConfig = function createConfig(this, endpoint) {
    let endpointSchema = z
        .string()
        .role("link")
        .description("要连接的服务器地址。");
    if (typeof endpoint === "string") {
        endpointSchema = endpointSchema.default(endpoint);
    }
    return z
        .object({
            endpoint: endpointSchema.required(
                typeof endpoint === "boolean" ? endpoint : false,
            ),
            headers: z
                .dict(String)
                .role("table")
                .description("要附加的额外请求头。"),
            ...this.Config.dict,
        })
        .description("请求设置");
};

type Component<S extends Session = Session> = h.Render<
    Awaitable<h.Fragment>,
    S
>;

namespace Component {
    export interface Options {
        session?: boolean;
    }
}

export type { Component };

export type GetSession<C extends Context> = C[typeof Context.session];

class SatoriContext extends Context {
    constructor(config?: unknown) {
        super(config as Record<string, unknown> | undefined);
        this.provide("satori", undefined, true);
        this.plugin(Satori);
    }
}

export { SatoriContext as Context };

class DisposableSet<T> {
    private ctx: Context;
    private sn = 0;
    private map1 = new Map<number, T[]>();
    private map2 = new Map<T, Set<number>>();

    constructor(ctx: Context) {
        this.ctx = ctx;
        defineProperty(this, Service.tracker, {
            property: "ctx",
        });
    }

    add(...values: T[]) {
        const sn = ++this.sn;
        return this.ctx.effect(() => {
            let hasUpdate = false;
            for (const value of values) {
                let set = this.map2.get(value);
                if (!set) {
                    set = new Set();
                    this.map2.set(value, set);
                    hasUpdate = true;
                }
                set.add(sn);
            }
            this.map1.set(sn, values);
            if (hasUpdate) this.ctx.emit("satori/meta");
            return () => {
                let hasUpdate = false;
                this.map1.delete(sn);
                for (const value of values) {
                    const set = this.map2.get(value);
                    if (!set) continue;
                    set.delete(sn);
                    if (set.size === 0) {
                        this.map2.delete(value);
                        hasUpdate = true;
                    }
                }
                if (hasUpdate) this.ctx.emit("satori/meta");
            };
        });
    }

    [Symbol.iterator]() {
        return new Set(([] as T[]).concat(...this.map1.values()))[
            Symbol.iterator
        ]();
    }
}

/** Satori 核心服务：管理机器人列表、组件注册表与内部路由。 */
export class Satori<C extends Context = Context> extends Service<unknown, C> {
    static [Service.provide] = "satori";
    static [Service.immediate] = true;

    public uid = Math.random().toString(36).slice(2);
    public proxyUrls: DisposableSet<string> = new DisposableSet(this.ctx);

    public _internalRouter: InternalRouter<C>;
    public _tempStore: Dict<Response> = Object.create(null);

    public _loginSeq = 0;
    public _sessionSeq = 0;

    public bots = new Proxy([] as Bot<C>[], {
        get(target, prop) {
            if (prop in target || typeof prop === "symbol") {
                return Reflect.get(target, prop);
            }
            return target.find((bot) => bot.sid === prop);
        },
        deleteProperty(target, prop) {
            if (prop in target || typeof prop === "symbol") {
                return Reflect.deleteProperty(target, prop);
            }
            const bot = target.findIndex((bot) => bot.sid === prop);
            if (bot < 0) return true;
            target.splice(bot, 1);
            return true;
        },
    }) as Bot<C>[] & Dict<Bot<C>>;

    constructor(ctx: C) {
        super(ctx);
        ctx.mixin("satori", ["bots", "component"]);

        defineProperty(this.bots, Service.tracker, {});

        const self = this;
        (ctx as Context).on("http/file", async function (_url, options) {
            const url = new URL(_url);
            if (url.protocol !== "internal:") return;
            const { status, body, headers } = await self.handleInternalRoute(
                "GET",
                url,
            );
            if (status >= 400) {
                throw new Error(
                    `Failed to fetch ${_url}, status code: ${status}`,
                );
            }
            if (status >= 300) {
                const location = headers?.get("location");
                if (!location) {
                    throw new Error(
                        `Missing redirect location for ${_url}, status code: ${status}`,
                    );
                }
                return this.file(location, options);
            }
            const type = headers?.get("content-type");
            const filename = headers
                ?.get("content-disposition")
                ?.split("filename=")[1];
            return {
                data: body,
                filename,
                type,
                mime: type,
            } as FileResponse;
        });

        this._internalRouter = new InternalRouter(ctx);

        this.defineInternalRoute("/_tmp/:id", async ({ params, method }) => {
            if (method !== "GET") return { status: 405 };
            return this._tempStore[params.id] ?? { status: 404 };
        });

        this.defineInternalRoute(
            "/_api/:name",
            async ({ bot, headers, params, method, body }) => {
                if (method !== "POST") return { status: 405 };
                const args = await JsonForm.decode({
                    body,
                    headers: new Headers(headers),
                });
                if (!Array.isArray(args)) return { status: 400 };
                try {
                    let root: unknown = bot.internal;
                    for (const part of params.name.split(".")) {
                        if (root === null || typeof root !== "object") {
                            root = undefined;
                            break;
                        }
                        root = Reflect.get(root, part);
                    }
                    if (typeof root !== "function") {
                        return { status: 404 };
                    }
                    let result: unknown = (
                        root as (...callArgs: unknown[]) => unknown
                    )(...args);
                    if (headers["satori-pagination"]) {
                        const pagination =
                            result !== null && typeof result === "object"
                                ? Reflect.get(
                                      result,
                                      Symbol.for("satori.pagination"),
                                  )
                                : undefined;
                        if (typeof pagination !== "function") {
                            return {
                                status: 400,
                                statusText:
                                    "This API does not support pagination",
                            };
                        }
                        result = await (
                            pagination as () => Promise<unknown>
                        ).call(result);
                    } else {
                        result = await result;
                    }
                    return { ...(await JsonForm.encode(result)), status: 200 };
                } catch (error) {
                    if (!ctx.http.isError(error) || !error.response) {
                        throw error;
                    }
                    // 响应体缺省时透传 HTTP 错误响应对象
                    return error.response as Response;
                }
            },
        );
    }

    component(
        name: string,
        component: Component<C[typeof Context.session]>,
        options: Component.Options = {},
    ) {
        const render: Component = async (attrs, children, session) => {
            if (options.session && session.type === "send") {
                throw new Error(
                    "interactive components is not available outside sessions",
                );
            }
            const result = await component(
                attrs,
                children,
                session as C[typeof Context.session],
            );
            return session.transform(h.normalize(result));
        };
        return this.ctx.set(`component:${name}`, render);
    }

    defineInternalRoute<P extends string>(
        path: P,
        callback: (
            request: InternalRequest<C, ExtractParams<P>>,
        ) => Promise<Response>,
    ) {
        return this._internalRouter.define(path, callback);
    }

    async handleInternalRoute(
        method: HTTP.Method,
        url: URL,
        headers = new Headers(),
        body?: ArrayBuffer,
    ): Promise<Response> {
        const capture = /^([^/]+)\/([^/]+)(\/.+)$/.exec(url.pathname);
        if (!capture) return { status: 400 };
        const [, platform, selfId, path] = capture;
        if (!platform || !selfId || !path) return { status: 400 };
        const bot = this.bots[`${platform}:${selfId}`];
        if (!bot) return { status: 404 };
        let response = await this._internalRouter.handle(
            bot,
            method,
            path,
            url.searchParams,
            headers,
            body,
        );
        response ??= await bot._internalRouter.handle(
            bot,
            method,
            path,
            url.searchParams,
            headers,
            body,
        );
        if (!response) return { status: 404 };
        return response;
    }

    toJSON(meta = false): Meta {
        return {
            ...(meta ? {} : { logins: this.bots.map((bot) => bot.toJSON()) }),
            proxyUrls: [...this.proxyUrls],
        } as Meta;
    }
}
