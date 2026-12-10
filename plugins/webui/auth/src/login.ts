// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

// upstream: koishijs/webui plugins/auth/src/index.ts initLogin 段（上游为单文件 plugin-auth 4.1.7，本仓拆分时抽离至本文件并参数化 this→auth，同步时以其整体 diff 对照本目录）

import { randomInt } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Client } from "@koishi-ce/console";
import { type Context, h, Time } from "@koishi-ce/koishi";
import { randomId, verifyPassword } from "./crypto.ts";
import type AuthService from "./index.ts";
import { LoginFailure, LoginLimiter, LoginRateLimited } from "./login-limit.ts";
import { readCookie, sessionCookie } from "./session-cookie.ts";
import type { Auth, UserUpdate } from "./types.ts";

interface PlatformChallenge {
    token: string;
    expiredAt: number;
    client: Client;
    binding: Auth | undefined;
    verifiedUser?: number;
    dispose: () => void;
}

function returnPath(value: unknown) {
    // 仅接受控制台本站的绝对路径，供开发模式登录页回跳。
    if (typeof value !== "string" || !/^\/(?!\/)[^\\\s]*$/.test(value))
        return "/";
    return value;
}

function fields(body: unknown): Record<string, unknown> {
    return body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};
}

/** 注册 HTTP 登录接口、平台验证码和用户管理事件。 */
export function initLogin(auth: AuthService) {
    const self = auth;
    // Service 基类的 ctx 为 protected,initLogin 拆出类体外后不可直接
    // 点访问;以交叉类型视图标注解构来源(运行时仍取实例上的同一属性,
    // 无任何行为差异),config 本为公开成员,一并随解构取出
    const { ctx, config } = auth as AuthService & {
        ctx: Context;
    };
    const limiter = new LoginLimiter(config.loginRateLimit);
    ctx.setInterval(() => limiter.sweep(), Time.minute);
    const source = (client: Client) => self.clientIp(client.request);
    const states = new Map<string, PlatformChallenge>();
    const tickets = new Map<string, PlatformChallenge>();
    ctx.on("dispose", () => {
        for (const state of states.values()) state.dispose();
        for (const state of tickets.values()) state.dispose();
    });

    type HttpContext = Pick<
        Parameters<Context["server"]["_body"]>[0],
        "req" | "set" | "append"
    > & {
        throw(status: number, message: string): never;
    };
    const assertOrigin = (koa: HttpContext) => {
        koa.set("Cache-Control", "no-store");
        if (!self.checkOrigin(koa.req)) koa.throw(403, "请求来源不受信任。");
    };
    const writeCookie = (koa: HttpContext, token = "", expiredAt = 0) => {
        koa.append(
            "Set-Cookie",
            sessionCookie(token, expiredAt, self.protocol(koa.req) === "https"),
        );
    };
    const revokeCookie = async (request: IncomingMessage) => {
        const tokenHash = readCookie(request);
        if (tokenHash) await self.revokeTokenHash(tokenHash);
    };

    // 开发模式的 Vite 资源需要先登录，此页面只使用浏览器原生表单。
    ctx.server.get("/api/auth/login", (koa) => {
        koa.set("Cache-Control", "no-store");
        koa.set(
            "Content-Security-Policy",
            "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        );
        const target = h.escape(returnPath(koa.query["returnTo"]), true);
        koa.type = "html";
        koa.body = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>登录 Koishi 控制台</title>
			<main><h1>登录 Koishi 控制台</h1><form action="/api/auth/login" method="post">
			<input type="hidden" name="returnTo" value="${target}">
			<p><label>用户名 <input name="name" autocomplete="username" required></label></p>
			<p><label>密码 <input name="password" type="password" autocomplete="current-password" required></label></p>
			<button>登录</button></form></main></html>`;
    });

    ctx.server.post("/api/auth/login", async (koa) => {
        assertOrigin(koa);
        const form = koa.is("application/x-www-form-urlencoded");
        if (!form && !koa.is("application/json")) koa.throw(415);
        const { name, password, returnTo } = fields(
            "body" in koa.request ? koa.request.body : undefined,
        );
        const validName =
            typeof name === "string" && name.trim() && name.length <= 1024;
        const account = validName ? name.normalize("NFKC").toLowerCase() : null;
        const invalidCredentials = () => new LoginFailure("用户名或密码错误。");
        try {
            const token = await limiter.run(
                self.clientIp(koa.req),
                JSON.stringify(["password", account]),
                async () => {
                    if (
                        !validName ||
                        typeof password !== "string" ||
                        password.length > 4096
                    )
                        throw invalidCredentials();
                    const users = await ctx.database
                        .get("user", { name }, ["id", "password"])
                        .catch(() => {
                            throw invalidCredentials();
                        });
                    const user = users.length === 1 ? users[0] : undefined;
                    const verified = await self.runPasswordHash(() =>
                        verifyPassword(password, user?.password ?? ""),
                    );
                    if (!user || !verified) throw invalidCredentials();
                    await revokeCookie(koa.req);
                    return self.withUserSession(user.id, async () => {
                        // 派生密码期间可能已改密，签发前确认仍是当前密码。
                        const [current] = await ctx.database
                            .get("user", { id: user.id, name }, ["password"])
                            .catch(() => {
                                throw invalidCredentials();
                            });
                        if (!current || current.password !== user.password)
                            throw invalidCredentials();
                        return self.createToken(koa.req, "password", user.id);
                    });
                },
            );
            writeCookie(koa, token.token, token.expiredAt);
            if (form) {
                koa.redirect(returnPath(returnTo));
                koa.status = 303;
            } else koa.status = 204;
        } catch (error) {
            if (error instanceof LoginFailure) koa.throw(401, error.message);
            if (error instanceof LoginRateLimited)
                koa.throw(429, error.message);
            throw error;
        }
    });

    ctx.server.post("/api/auth/logout", async (koa) => {
        assertOrigin(koa);
        await revokeCookie(koa.req);
        writeCookie(koa);
        koa.status = 204;
    });

    ctx.server.post("/api/auth/platform", async (koa) => {
        assertOrigin(koa);
        if (!koa.is("application/json")) koa.throw(415);
        const { ticket } = fields(
            "body" in koa.request ? koa.request.body : undefined,
        );
        const state =
            typeof ticket === "string" ? tickets.get(ticket) : undefined;
        if (!state || state.expiredAt <= Date.now() || !state.client.active)
            return koa.throw(401, "验证码已失效。");
        const id = state.verifiedUser;
        if (id === undefined) {
            koa.status = 202;
            return;
        }
        state.dispose();
        await revokeCookie(koa.req);
        const token = await self.withUserSession(id, async () => {
            const [user] = await ctx.database.get("user", id, ["id"]);
            if (!user) koa.throw(401, "用户不存在。");
            return self.createToken(koa.req, "platform", id);
        });
        writeCookie(koa, token.token, token.expiredAt);
        koa.status = 204;
    });

    // 平台账户登录（第一步）：生成一次性验证码，
    // 用户把验证码发给任意机器人即可完成登录/绑定（见下方中间件）。
    // 状态在验证码过期或客户端断开时清理
    ctx.console.addListener(
        "login/platform",
        async function (platform, userId) {
            const validAccount =
                typeof platform === "string" &&
                typeof userId === "string" &&
                !!platform &&
                !!userId &&
                !platform.startsWith("sandbox:") &&
                platform.length <= 1024 &&
                userId.length <= 1024;
            const account = JSON.stringify([
                "platform",
                ...(validAccount ? [platform, userId] : []),
            ]);
            // 成功签发验证码也占用额度，防止反复替换未消费的验证码。
            return limiter.run(
                source(this),
                account,
                async () => {
                    if (!validAccount) throw new LoginFailure("找不到此账户。");
                    const binding = this.auth;
                    const user =
                        binding &&
                        (await ctx.database.getUser(platform, userId, ["id"]));
                    if (
                        ctx.console.clients[this.id] !== this ||
                        this.auth !== binding ||
                        (binding && binding.expiredAt <= Date.now())
                    )
                        throw new LoginFailure("登录状态已失效。");
                    if (binding && !user)
                        throw new LoginFailure("找不到此账户。");
                    if (user && binding?.id === user.id)
                        throw new LoginFailure("你已经绑定了此账户。");

                    const key = JSON.stringify([platform, userId]);
                    const now = Date.now();
                    const previous = states.get(key);
                    if (
                        !binding &&
                        previous &&
                        previous.expiredAt > now &&
                        previous.client !== this &&
                        previous.client.auth === previous.binding &&
                        (!previous.binding || previous.binding.expiredAt > now)
                    )
                        throw new LoginFailure("此平台账户正在等待验证。");
                    previous?.dispose();

                    // 固定 6 位数字验证码（padStart 补零）；原 Math.random 实现
                    // 在短小数串时不足 6 位，且非 CSPRNG
                    const token = String(randomInt(0, 1_000_000)).padStart(
                        6,
                        "0",
                    );
                    const expiredAt = now + config.loginTokenExpire;
                    const ticket = binding ? undefined : randomId();
                    let cancelTimeout: (() => void) | undefined;
                    // 仅删除本次请求的状态，后续请求即使使用同一账户也相互独立。
                    const listener = () => {
                        if (states.get(key)?.dispose === listener)
                            states.delete(key);
                        if (ticket) tickets.delete(ticket);
                        cancelTimeout?.();
                        this.socket.removeEventListener("close", listener);
                    };
                    const expire = () => {
                        const remaining = expiredAt - Date.now();
                        if (remaining <= 0) listener();
                        // 定时器延时超出 32 位有符号整数时会被缩短，长时效需要分段等待。
                        else
                            cancelTimeout = ctx.setTimeout(
                                expire,
                                Math.min(remaining, 0x7fffffff),
                            );
                    };
                    const challenge: PlatformChallenge = {
                        token,
                        expiredAt,
                        client: this,
                        binding,
                        dispose: listener,
                    };
                    states.set(key, challenge);
                    if (ticket) tickets.set(ticket, challenge);
                    this.socket.addEventListener("close", listener);
                    expire();

                    return {
                        token,
                        expiredAt,
                        ...(ticket ? { ticket } : {}),
                    };
                },
                true,
            );
        },
    );

    // 平台账户登录（第二步）：前置中间件捕获用户发给机器人的验证码——
    // 客户端已登录则把该平台账号绑定到当前用户，否则为平台对应用户签发令牌
    ctx.middleware(async (session, next) => {
        const { platform, userId: pid } = session;
        const key = JSON.stringify([platform, pid]);
        const state = states.get(key);
        if (!state) return next();
        const now = Date.now();
        const { binding, client } = state;
        if (
            state.expiredAt <= now ||
            client.auth !== binding ||
            (binding && binding.expiredAt <= now)
        ) {
            state.dispose();
            return next();
        }

        if (!pid || state.token !== session.stripped.content) return next();
        // 在任何异步操作前消费验证码，避免并发验证或重放。
        states.delete(key);
        if (binding) {
            state.dispose();
            await self.withUserSession(binding.id, async () => {
                if (client.auth !== binding || binding.expiredAt <= Date.now())
                    return;
                await ctx.database.set(
                    "binding",
                    { platform, pid },
                    { aid: binding.id },
                );
                if (client.auth === binding)
                    await self.setAuth(client, binding);
            });
        } else {
            const user = await ctx.database.getUser(platform, pid, ["id"]);
            if (
                user &&
                client.active &&
                !client.auth &&
                state.expiredAt > Date.now()
            )
                state.verifiedUser = user.id;
        }
        return;
    }, true);

    // 删除指定登录会话（登出其它设备）
    ctx.console.addListener(
        "user/delete-token",
        async function (inc) {
            const current = this.auth;
            if (!current || current.expiredAt <= Date.now())
                throw new Error("请先登录。");
            if (!Number.isSafeInteger(inc)) throw new Error("令牌不存在。");
            const [data] = await ctx.database.get(
                "token",
                {
                    id: current.id,
                    inc,
                },
                ["tokenHash"],
            );
            if (!data?.tokenHash) throw new Error("令牌不存在。");
            if (this.auth !== current) throw new Error("登录状态已失效。");
            await self.revokeTokenHash(data.tokenHash);
            if (this.auth === current) await self.setAuth(this);
        },
        { authority: 1, requireAuth: true },
    );

    // 修改用户资料（用户名 / 密码 / 配置），密码先哈希再落库
    ctx.console.addListener(
        "user/update",
        async function (data: unknown) {
            const current = this.auth;
            if (!current || current.expiredAt <= Date.now())
                throw new Error("请先登录。");
            if (!data || typeof data !== "object")
                throw new Error("资料必须是普通对象。");
            const prototype: unknown = Object.getPrototypeOf(data);
            if (prototype !== Object.prototype && prototype !== null)
                throw new Error("资料必须是普通对象。");
            const fields = data as Record<string, unknown>;
            const { name, password, oldPassword, config } = fields;
            const update: UserUpdate = {};
            if (Object.hasOwn(fields, "name") && typeof name === "string")
                update.name = name;
            if (Object.hasOwn(fields, "config") && typeof config === "object")
                update.config = config;
            if (
                Object.hasOwn(fields, "password") &&
                typeof password === "string" &&
                password
            ) {
                if (password.length > 4096) throw new Error("密码过长。");
                update.password = password;
                if (
                    typeof oldPassword === "string" &&
                    oldPassword.length <= 4096
                )
                    update.oldPassword = oldPassword;
            }
            if (!Object.keys(update).length)
                throw new Error("没有可更新的资料字段。");
            await self.updateUser(this, current, update);
        },
        { authority: 1, requireAuth: true },
    );

    // 解绑平台账号：绑到别的用户时改指回其主账号；是自身主账号且
    // 仅剩一个自绑定时拒绝解绑（避免用户失去登录途径），否则删除记录
    ctx.console.addListener(
        "user/unbind",
        async function (platform, pid) {
            const current = this.auth;
            if (!current || current.expiredAt <= Date.now())
                throw new Error("请先登录。");
            await self.withUserSession(current.id, async () => {
                if (this.auth !== current || current.expiredAt <= Date.now())
                    throw new Error("登录状态已失效。");
                const bindings = await ctx.database.get("binding", {
                    aid: current.id,
                });
                // 客户端仅对已列出的绑定发起解绑,查找必命中,未命中视为异常状态
                const binding = bindings.find(
                    (item) => item.platform === platform && item.pid === pid,
                );
                if (!binding) throw new Error("绑定不存在。");
                if (binding.aid !== binding.bid) {
                    await ctx.database.set(
                        "binding",
                        { platform, pid },
                        { aid: binding.bid },
                    );
                } else if (
                    bindings.filter((item) => item.aid === item.bid).length ===
                    1
                ) {
                    throw new Error("无法解除绑定。");
                } else {
                    await ctx.database.remove("binding", {
                        platform,
                        pid,
                    });
                }
                await self.setAuth(this);
            });
        },
        { authority: 1, requireAuth: true },
    );
}
