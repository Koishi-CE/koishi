// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Satori 会话基类（Session）与访问器定义工具（defineAccessor）。
 *
 * 将协议层 `Event` 封装为带快捷访问器、组件渲染（`transform`）与
 * 序列化（`toJSON`）能力的会话对象，供 Koishi 会话层在其上继续扩展。
 */
import h from "@satorijs/element";
import {
    type Channel,
    type Event,
    type GuildMember,
    type Message,
    Resource,
    type User,
} from "@satorijs/protocol";
import { Context, Service } from "cordis";
import { clone, defineProperty, isNullable } from "cosmokit";
import type { Bot } from "./bot.ts";

// @satorijs/protocol 的 Channel.Type 为 ambient const enum，verbatimModuleSyntax 下不能直接值访问
const CHANNEL_TYPE = {
    TEXT: 0 as Channel.Type,
    DIRECT: 1 as Channel.Type,
} as const;

declare module "@satorijs/protocol" {
    interface SendOptions {
        session?: Session;
    }
}

// 访问器字段声明（由文件底部 defineAccessor 挂载到原型）
export interface Session {
    type: string;
    /** @deprecated */
    subtype: string;
    selfId: string;
    platform: string;
    timestamp: number;
    userId?: string;
    channelId?: string;
    guildId?: string;
    messageId?: string;
    operatorId?: string;
    roleId?: string;
    quote?: Message;
    referrer: unknown;
}

/** Satori 协议层会话类。 */
export class Session<C extends Context = Context> {
    public [Service.tracker] = {
        associate: "session",
        property: "ctx",
    };

    /** 兼容历史版本的会话序号别名。 */
    public id: number;
    public sn: number;
    public bot!: Bot<C>;
    public app!: C["root"];
    public event: Event;
    public locales: string[] = [];

    constructor(bot: Bot<C>, event: Partial<Event>) {
        event.selfId ??= bot.selfId;
        if (bot.platform !== undefined) {
            event.platform ??= bot.platform;
        }
        event.timestamp ??= Date.now();
        this.event = event as Event;
        this.sn = this.id = ++bot.ctx.satori._sessionSeq;
        defineProperty(this, "bot", bot);
        defineProperty(this, "app", bot.ctx.root);
        defineProperty(this, Context.current, bot.ctx);
        // biome-ignore lint/correctness/noConstructorReturn: cordis Context.associate 返回绑定会话作用域的代理实例
        return Context.associate(this, "session");
    }

    /** @deprecated */
    get data() {
        return this.event;
    }

    get isDirect() {
        return this.event.channel?.type === CHANNEL_TYPE.DIRECT;
    }

    set isDirect(value) {
        const channel = (this.event.channel ??= {} as Channel);
        channel.type = value ? CHANNEL_TYPE.DIRECT : CHANNEL_TYPE.TEXT;
    }

    get author() {
        return {
            ...this.event.user,
            ...this.event.member,
            userId: this.event.user?.id,
            username: this.event.user?.name,
            nickname: this.event.member?.name,
        } as GuildMember & User;
    }

    get uid() {
        return `${this.platform}:${this.userId}`;
    }

    get gid() {
        return `${this.platform}:${this.guildId}`;
    }

    get cid() {
        return `${this.platform}:${this.channelId}`;
    }

    get fid() {
        return `${this.platform}:${this.channelId}:${this.userId}`;
    }

    get sid() {
        return `${this.platform}:${this.selfId}`;
    }

    get elements() {
        return this.event.message?.elements;
    }

    set elements(value) {
        this.event.message ??= {};
        if (value === undefined) {
            delete this.event.message.elements;
        } else {
            this.event.message.elements = value;
        }
    }

    get content(): string | undefined {
        return this.event.message?.elements?.join("");
    }

    set content(value: string | undefined) {
        this.event.message ??= {};
        delete this.event.message.quote;
        if (isNullable(value)) {
            delete this.event.message.elements;
        } else {
            this.event.message.elements = h.parse(value);
        }
        if (this.event.message.elements?.[0]?.type === "quote") {
            const el = this.event.message.elements.shift();
            if (el) {
                this.event.message.quote = Resource.decode(el);
            }
        }
    }

    setInternal(type: string, data: unknown) {
        this.event._type = type;
        this.event._data = data;
        const internal = Object.create(
            typeof this.bot.internal === "object" && this.bot.internal !== null
                ? this.bot.internal
                : null,
        ) as Record<string, unknown>;
        defineProperty(this, type, Object.assign(internal, data));
    }

    async transform(elements: h[]): Promise<h[]> {
        return await h.transformAsync(
            elements,
            async ({ type, attrs, children }, session) => {
                const render =
                    type === "component"
                        ? attrs["is"]
                        : this.app.get(`component:${type}`);
                if (typeof render !== "function") return true;
                const rendered = await (
                    render as (
                        attrs: Record<string, unknown>,
                        children: h[],
                        session: Session<C>,
                    ) => unknown
                )(attrs, children, session);
                return this.transform(h.toElementArray(rendered as h.Fragment));
            },
            this,
        );
    }

    toJSON() {
        const event: Event = {
            ...clone(this.event),
            sn: this.sn,
            login: this.bot.toJSON(),
        };
        // 兼容历史版本的 id 字段
        Reflect.set(event, "id", this.sn);
        if (event.message?.elements) {
            const content = this.content;
            if (content !== undefined) {
                event.message.content = content;
            } else {
                delete event.message.content;
            }
            delete event.message.elements;
            if (event.message.quote) {
                event.message.content =
                    Resource.encode("quote", event.message.quote) +
                    (event.message.content ?? "");
            }
        }
        return event;
    }
}

/** 在原型上按路径数组定义读写访问器（忽略 undefined 赋值以符合 satori#166 语义）。 */
export function defineAccessor(
    prototype: object,
    name: string,
    keys: string[],
) {
    Object.defineProperty(prototype, name, {
        get(this: object) {
            return keys.reduce<unknown>((data, key) => {
                if (data !== null && typeof data === "object") {
                    return Reflect.get(data, key);
                }
                return undefined;
            }, this);
        },
        set(this: object, value: unknown) {
            // 不写入 undefined 值（参见 satorijs/satori#166）
            if (value === undefined) return;
            const _keys = keys.slice();
            const last = _keys.pop();
            if (last === undefined) return;
            const data = _keys.reduce<object>((current, key) => {
                const existing = Reflect.get(current, key);
                if (existing !== null && typeof existing === "object") {
                    return existing;
                }
                const next: Record<string, unknown> = {};
                Reflect.set(current, key, next);
                return next;
            }, this);
            Reflect.set(data, last, value);
        },
    });
}

defineAccessor(Session.prototype, "type", ["event", "type"]);
defineAccessor(Session.prototype, "subtype", ["event", "subtype"]);
defineAccessor(Session.prototype, "selfId", ["event", "selfId"]);
defineAccessor(Session.prototype, "platform", ["event", "platform"]);
defineAccessor(Session.prototype, "timestamp", ["event", "timestamp"]);
defineAccessor(Session.prototype, "userId", ["event", "user", "id"]);
defineAccessor(Session.prototype, "channelId", ["event", "channel", "id"]);
defineAccessor(Session.prototype, "channelName", ["event", "channel", "name"]);
defineAccessor(Session.prototype, "guildId", ["event", "guild", "id"]);
defineAccessor(Session.prototype, "guildName", ["event", "guild", "name"]);
defineAccessor(Session.prototype, "messageId", ["event", "message", "id"]);
defineAccessor(Session.prototype, "operatorId", ["event", "operator", "id"]);
defineAccessor(Session.prototype, "roleId", ["event", "role", "id"]);
defineAccessor(Session.prototype, "quote", ["event", "message", "quote"]);
defineAccessor(Session.prototype, "referrer", ["event", "referrer"]);
