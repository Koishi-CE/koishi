// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Satori 消息编码器基类（MessageEncoder）。
 *
 * 负责将标准化后的元素树（h.Fragment）依次访问、缓冲并刷新发送至目标平台，
 * 同时处理按钮回调注册与 `before-send` 拦截钩子。
 */
import h from "@satorijs/element";
import type { Channel, Message, SendOptions } from "@satorijs/protocol";
import type { Context } from "cordis";
import type { Bot } from "./bot.ts";
import type { Session } from "./session.ts";

class AggregateError extends Error {
    public errors: Error[];

    constructor(errors: Error[], message = "") {
        super(message);
        this.errors = errors;
    }
}

/** 平台消息编码器抽象基类，由各适配器继承实现 `visit` 与 `flush`。 */
export abstract class MessageEncoder<
    C extends Context = Context,
    B extends Bot<C> = Bot<C>,
> {
    public bot: B;
    public channelId: string;
    public referrer?: unknown;
    public options: SendOptions;
    public errors: Error[] = [];
    public results: Message[] = [];
    public session!: C[typeof Context.session];

    constructor(
        bot: B,
        channelId: string,
        referrer?: unknown,
        options: SendOptions = {},
    ) {
        this.bot = bot;
        this.channelId = channelId;
        this.referrer = referrer;
        this.options = options;
    }

    async prepare() {}

    abstract flush(): Promise<void>;
    abstract visit(element: h): Promise<void>;

    async render(elements: h[], flush?: boolean) {
        for (const element of elements) {
            await this.visit(element);
        }
        if (flush) {
            await this.flush();
        }
    }

    async send(content: h.Fragment) {
        const event: Parameters<B["session"]>[0] = {
            type: "send",
            channel: {
                id: this.channelId,
                ...this.options.session?.event.channel,
            } as Channel,
        };
        if (this.options.session?.event.guild !== undefined) {
            event.guild = this.options.session.event.guild;
        }
        this.session = this.bot.session(event);
        const source = this.options.session;
        if (source) {
            for (const key in source) {
                if (key === "id" || key === "event") continue;
                Reflect.set(this.session, key, Reflect.get(source, key));
            }
        }
        await this.prepare();
        const session = this.options.session ?? this.session;
        this.session.elements = await session.transform(h.normalize(content));
        const btns = h
            .select(this.session.elements, "button")
            .filter((v) => v.attrs["type"] !== "link" && !v.attrs["id"]);
        for (const btn of btns) {
            const id = Math.random().toString(36).slice(2);
            btn.attrs["id"] ||= id;
            const resolvedId = String(btn.attrs["id"]);
            const action = btn.attrs["action"];
            if (typeof action === "function") {
                this.bot.callbacks[resolvedId] = action as (
                    session: Session,
                ) => unknown;
            }
        }
        if (
            await this.session.app.serial(
                this.session,
                "before-send",
                this.session,
                this.options,
            )
        ) {
            return [];
        }
        await this.render(this.session.elements);
        await this.flush();
        if (this.errors.length) {
            throw new AggregateError(this.errors);
        }
        return this.results;
    }
}

export { MessageEncoder as Modulator, MessageEncoder as Messenger };
