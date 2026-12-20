// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Satori 机器人基类（Bot）。
 *
 * 封装平台连接状态机、事件分发、消息发送、内部路由与分页迭代器等通用能力。
 */
import type h from "@satorijs/element";
import {
    type Event,
    type List,
    type Login,
    type Message,
    Methods,
    type Response,
    type SendOptions,
    type Status,
    type Upload,
    type User,
} from "@satorijs/protocol";
import { type Context, type Logger, Service } from "cordis";
import {
    clone,
    type Dict,
    defineProperty,
    isNonNullable,
    pick,
} from "cosmokit";
import type { Adapter } from "./adapter.ts";
import {
    type ExtractParams,
    type InternalRequest,
    InternalRouter,
} from "./internal.ts";
import type { MessageEncoder } from "./message.ts";
import { defineAccessor, Session } from "./session.ts";

// @satorijs/protocol 的 Status 为 ambient const enum，verbatimModuleSyntax 下不能直接值访问
const STATUS = {
    OFFLINE: 0 as Status,
    ONLINE: 1 as Status,
    CONNECT: 2 as Status,
    DISCONNECT: 3 as Status,
} as const;

const eventAliases: readonly (readonly [string, string])[] = [
    ["message-created", "message"],
    ["guild-removed", "guild-deleted"],
    ["guild-member-removed", "guild-member-deleted"],
];

// biome-ignore lint/correctness/noUnusedVariables: 与同名泛型类 Bot<C, T> 声明合并，须保持类型参数列表一致
export interface Bot<C extends Context = Context, T = unknown> extends Methods {
    [Service.tracker]?: {
        associate: string;
        property: string;
    };
    userId: string;
    selfId: string;
    internal: unknown;
}

/** Satori 平台机器人抽象基类。 */
export abstract class Bot<C extends Context = Context, T = unknown> {
    static reusable = true;
    static MessageEncoder?: new (
        bot: Bot,
        channelId: string,
        referrer?: unknown,
        options?: SendOptions,
    ) => MessageEncoder;

    public ctx: C;
    public config: T;
    public adapterName: string;
    public sn: number;
    public user?: User;
    public platform?: string;
    public features: string[];
    public hidden = false;
    public adapter!: Adapter<C, Bot<C>>;
    public error?: Error | undefined;
    public callbacks: Dict<(session: Session) => unknown> = {};
    public logger!: Logger;

    public _internalRouter: InternalRouter<C>;

    // 与 this.ctx 相同，但保持基础 Context 类型便于内部事件分发
    protected context: Context;
    protected _status: Status = STATUS.OFFLINE;

    constructor(ctx: C, config: T, adapterName: string) {
        defineProperty(this, Service.tracker, {
            associate: "bot",
            property: "ctx",
        });
        this.ctx = ctx;
        this.config = config;
        this.adapterName = adapterName;
        this.sn = ++ctx.satori._loginSeq;
        this.internal = null;
        this._internalRouter = new InternalRouter(ctx);
        this.context = ctx;
        ctx.bots.push(this);
        this.context.emit("bot-added", this);
        this.logger = ctx.logger(adapterName);
        this.platform = adapterName;

        this.features = Object.entries(Methods)
            .filter(([, value]) => Boolean(Reflect.get(this, value.name)))
            .map(([key]) => key);

        ctx.on("ready", async () => {
            await Promise.resolve();
            this.dispatchLoginEvent("login-added");
            return this.start();
        });

        ctx.on("dispose", () => this.dispose());

        ctx.on("interaction/button", (session) => {
            const buttonId = session.event.button?.id;
            if (!buttonId) return;
            const cb = this.callbacks[buttonId];
            if (cb) cb(session);
        });
    }

    getInternalUrl(
        path: string,
        init?: ConstructorParameters<typeof URLSearchParams>[0],
        slash?: boolean,
    ) {
        let search = new URLSearchParams(init).toString();
        if (search) search = `?${search}`;
        return `internal${slash ? "/" : ":"}${this.platform}/${this.selfId}${path}${search}`;
    }

    defineInternalRoute<P extends string>(
        path: P,
        callback: (
            request: InternalRequest<C, ExtractParams<P>>,
        ) => Promise<Response>,
    ) {
        return this._internalRouter.define(path, callback);
    }

    update(login: Login) {
        // 确保 status 最后赋值，使 login-updated 事件在其他属性全部更新后派发
        const { sn: _sn, status, ...rest } = login;
        Object.assign(this, rest);
        this.status = status;
    }

    dispose() {
        // cordis 卸载 fiber 按注册顺序进行，satori 服务最早注册也最先卸载；
        // 后续业务插件（如 adapter / mock）的 bot dispose 回调再读 this.ctx.bots
        // 可能已是 undefined，须先判空再摘除（upstream: koishijs/koishi#1525）。
        if (this.ctx.bots) {
            const index = this.ctx.bots.findIndex(
                (bot) => bot.sid === this.sid,
            );
            if (index >= 0) {
                this.ctx.bots.splice(index, 1);
                this.context.emit("bot-removed", this);
                this.dispatchLoginEvent("login-removed");
            }
        }
        return this.stop();
    }

    private dispatchLoginEvent(type: string) {
        const session = this.session();
        session.type = type;
        session.event.login = this.toJSON();
        this.dispatch(session);
    }

    get status() {
        return this._status;
    }

    set status(value) {
        if (value === this._status) return;
        this._status = value;
        if (this.ctx.bots?.some((bot) => bot.sid === this.sid)) {
            this.context.emit("bot-status-updated", this);
            this.dispatchLoginEvent("login-updated");
        }
    }

    get isActive() {
        return (
            this._status !== STATUS.OFFLINE &&
            this._status !== STATUS.DISCONNECT
        );
    }

    online() {
        this.status = STATUS.ONLINE;
        this.error = undefined;
    }

    offline(error?: Error) {
        this.status = STATUS.OFFLINE;
        this.error = error;
    }

    async start() {
        if (this.isActive) return;
        this.status = STATUS.CONNECT;
        try {
            await this.context.parallel("bot-connect", this);
            await this.adapter?.connect(this);
        } catch (error: unknown) {
            this.offline(
                error instanceof Error ? error : new Error(String(error)),
            );
        }
    }

    async stop() {
        if (!this.isActive) return;
        this.status = STATUS.DISCONNECT;
        try {
            await this.context.parallel("bot-disconnect", this);
            await this.adapter?.disconnect(this);
        } catch (error) {
            this.context.emit(this.ctx, "internal/error", error);
        } finally {
            this.offline();
        }
    }

    get sid() {
        return `${this.platform}:${this.selfId}`;
    }

    session(event: Partial<Event> = {}): C[typeof Context.session] {
        return new Session(this, event);
    }

    dispatch(session: C[typeof Context.session]) {
        if (!this.ctx.lifecycle.isActive) return;
        let events: readonly string[] = [session.type];
        for (const aliases of eventAliases) {
            if (aliases.includes(session.type)) {
                events = aliases;
                session.type = aliases[0];
                break;
            }
        }
        this.context.emit("internal/session", session);
        const emitDynamic = this.context.emit as (
            ...args: unknown[]
        ) => unknown;
        if (session.type === "internal") {
            emitDynamic.call(
                this.context,
                session.event._type,
                session.event._data,
                session.bot,
            );
            return;
        }
        for (const event of events) {
            emitDynamic.call(this.context, session, event, session);
        }
    }

    async createMessage(
        channelId: string,
        content: h.Fragment,
        referrer?: unknown,
        options?: SendOptions,
    ): Promise<Message[]> {
        const { MessageEncoder } = this.constructor as typeof Bot;
        if (!MessageEncoder) {
            throw new Error("MessageEncoder is not defined");
        }
        return new MessageEncoder(this, channelId, referrer, options).send(
            content,
        );
    }

    async sendMessage(
        channelId: string,
        content: h.Fragment,
        referrer?: unknown,
        options?: SendOptions,
    ) {
        const messages = await this.createMessage(
            channelId,
            content,
            referrer,
            options,
        );
        return messages.map((message) => message.id).filter(isNonNullable);
    }

    async sendPrivateMessage(
        userId: string,
        content: h.Fragment,
        guildId?: string,
        options?: SendOptions,
    ) {
        const { id } = await this.createDirectChannel(
            userId,
            guildId ?? options?.session?.guildId,
        );
        return this.sendMessage(id, content, null, options);
    }

    async createUpload(...uploads: Upload[]): Promise<string[]> {
        const ids: string[] = [];
        for (const upload of uploads) {
            const id = Math.random().toString(36).slice(2);
            const headers = new Headers();
            headers.set("content-type", upload.type);
            if (upload.filename) {
                headers.set(
                    "content-disposition",
                    `attachment; filename*=UTF-8''${encodeURIComponent(upload.filename)}`,
                );
            }
            this.ctx.satori._tempStore[id] = {
                status: 200,
                body: upload.data,
                headers,
            };
            ids.push(id);
        }
        const timer = setTimeout(() => dispose(), 600000);
        const dispose = () => {
            _dispose();
            clearTimeout(timer);
            for (const id of ids) {
                delete this.ctx.satori._tempStore[id];
            }
        };
        const _dispose = this.ctx.on("dispose", dispose);
        return ids.map((id) => this.getInternalUrl(`/_tmp/${id}`));
    }

    async supports(
        name: string,
        _session: Partial<C[typeof Context.session]> = {},
    ) {
        const method = Methods[name];
        return Boolean(method && Reflect.get(this, method.name));
    }

    async checkPermission(
        name: string,
        session: Partial<C[typeof Context.session]>,
    ) {
        if (name.startsWith("bot.")) {
            return this.supports(name.slice(4), session);
        }
        return undefined;
    }

    toJSON(): Login {
        return clone({
            ...pick(this, [
                "sn",
                "user",
                "platform",
                "selfId",
                "status",
                "hidden",
                "features",
            ]),
            adapter: this.adapterName,
        }) as Login;
    }

    async getLogin() {
        return this.toJSON();
    }

    /** @deprecated 请改用 `bot.getLogin()`。 */
    async getSelf() {
        const { user } = await this.getLogin();
        return user;
    }
}

const iterableMethods = [
    "getMessage",
    "getReaction",
    "getFriend",
    "getGuild",
    "getGuildMember",
    "getGuildRole",
    "getChannel",
] as const;

for (const name of iterableMethods) {
    Reflect.set(
        Bot.prototype,
        `${name}Iter`,
        function (this: Bot, ...args: unknown[]) {
            let list: List<unknown> | undefined;
            const listMethod = Reflect.get(this, `${name}List`);
            if (typeof listMethod !== "function") {
                throw new Error(`not implemented: ${name}List`);
            }
            const getList = async () => {
                list = (await (
                    listMethod as (
                        ...params: unknown[]
                    ) => Promise<List<unknown>>
                ).call(this, ...args, list?.next)) as List<unknown>;
                // `bot.getMessageList()` 返回的消息按时间升序排列，迭代时翻转为倒序
                if (name === "getMessage") list.data.reverse();
            };
            return {
                async next(): Promise<IteratorResult<unknown, undefined>> {
                    if (list?.data.length) {
                        return { done: false, value: list.data.shift() };
                    }
                    if (list && !list.next) {
                        return { done: true, value: undefined };
                    }
                    await getList();
                    return this.next();
                },
                [Symbol.asyncIterator]() {
                    return this;
                },
            };
        },
    );
}

defineAccessor(Bot.prototype, "selfId", ["user", "id"]);
defineAccessor(Bot.prototype, "userId", ["user", "id"]);
