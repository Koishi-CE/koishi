// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DataService } from "@koishi-ce/console";
import { type Context, h, type Plugin, Time } from "@koishi-ce/koishi";
import { type Auth, randomId } from "@koishi-ce/plugin-auth";
import notifier from "@koishi-ce/plugin-notifier";
import {
    app,
    bobId,
    connectCookie,
    loginAdmin,
    loginPlatform,
    service,
    startApp,
    stopApp,
    type TestApp,
    TestClient,
} from "./helpers.ts";

// 声明测试专用事件（带权限门槛），驱动 console/intercept 鉴权链路
declare module "@koishi-ce/console" {
    interface Events {
        "test/admin-only"(): string;
        "test/undeclared"(): string;
        "login/test"(): string;
    }
    namespace Console {
        interface Services {
            privateData: PrivateData;
        }
    }
}

class PrivateData extends DataService<string> {
    constructor(ctx: Context) {
        super(ctx, "privateData");
    }

    override async get() {
        return "测试数据";
    }
}

beforeAll(startApp);
afterAll(stopApp);

describe("@koishi-ce/plugin-auth", () => {
    it("启动时创建管理员账户；randomId 生成随机令牌", async () => {
        const [admin] = await app.database.get("user", {
            id: 0,
        });
        expect(admin?.name).toBe("root");
        expect(admin?.authority).toBe(5);
        expect(admin?.password?.startsWith("pbkdf2$")).toBe(true);
        expect(randomId(8)).toMatch(/^[0-9a-zA-Z]{8}$/);
        expect(randomId()).toHaveLength(40);
    });

    describe("权限拦截（console/intercept）", () => {
        it("自定义白名单公开指定目标，显式权限优先", async () => {
            const { config } = app.auth;
            const events = config.publicEvents;
            const services = config.publicServices;
            config.publicEvents = ["test/undeclared", "test/admin-only"];
            config.publicServices = ["entry", "privateData"];
            const scope = app.plugin(PrivateData);
            app.console.addListener("test/undeclared", () => "公开");
            app.console.addListener("test/admin-only", () => "管理员", {
                authority: 4,
            });
            const guest = new TestClient(service());
            try {
                await guest.client.ready;
                expect((await guest.call("test/undeclared", [])).value).toBe(
                    "公开",
                );
                expect((await guest.call("test/admin-only", [])).error).toBe(
                    "unauthorized",
                );
                expect((await guest.call("ping", [])).error).toBe(
                    "unauthorized",
                );
                expect(guest.messages()).toContainEqual({
                    type: "data",
                    body: { key: "privateData", value: "测试数据" },
                });
            } finally {
                if (events) config.publicEvents = events;
                else delete config.publicEvents;
                if (services) config.publicServices = services;
                else delete config.publicServices;
                guest.close();
                scope.dispose();
            }
        });

        it("握手之前无首屏、RPC 或广播，默认只公开白名单", async () => {
            const scope = app.plugin(PrivateData);
            const entry = app.console.addEntry("test.js", () => "仅登录后可见");
            app.console.addListener("test/undeclared", () => "受保护");
            app.console.addListener("login/test", () => "公开");
            const barrier = Promise.withResolvers<void>();
            const unhook = app.on("console/handshake", () => barrier.promise);
            const guest = new TestClient(service());
            try {
                const pendingPing = guest.call("ping", []);
                await app.console.broadcast("generic", "广播内容");
                expect(guest.messages()).toHaveLength(0);
                barrier.resolve();
                expect((await pendingPing).value).toBe("pong");
                expect((await guest.call("login/test", [])).value).toBe("公开");
                expect((await guest.call("test/undeclared", [])).error).toBe(
                    "unauthorized",
                );
                await app.console.broadcast("generic", "广播内容");
                const messages = guest.messages();
                expect(
                    messages.some(
                        ({ body }) => body.key === "entry" && body.value,
                    ),
                ).toBe(true);
                expect(
                    messages.some(
                        ({ body }) =>
                            body.key === "privateData" && body.value === null,
                    ),
                ).toBe(true);
                expect(JSON.stringify(messages)).not.toContain("仅登录后可见");
                expect(messages.some(({ type }) => type === "generic")).toBe(
                    false,
                );

                const bob = await loginPlatform("222");
                try {
                    expect((await bob.call("test/undeclared", [])).value).toBe(
                        "受保护",
                    );
                    expect(JSON.stringify(bob.messages())).toContain(
                        "仅登录后可见",
                    );
                    const old = app.auth.config.defaultAuthority;
                    app.auth.config.defaultAuthority = 4;
                    try {
                        expect(
                            (await bob.call("test/undeclared", [])).error,
                        ).toBe("unauthorized");
                        const fresh = await connectCookie(bob.cookie!);
                        expect(fresh.lastUserData()?.id).toBe(bobId);
                        expect(JSON.stringify(fresh.messages())).not.toContain(
                            "测试数据",
                        );
                        fresh.close();
                    } finally {
                        app.auth.config.defaultAuthority = old ?? 1;
                    }
                } finally {
                    bob.close();
                }
            } finally {
                barrier.resolve();
                unhook();
                guest.close();
                entry.dispose();
                scope.dispose();
            }
        });
        it("只有权限足够且会话有效的客户端能执行通知按钮回调", async () => {
            const fork = app.plugin(
                notifier as unknown as Plugin.Constructor<TestApp>,
                {},
            );
            let clicks = 0;
            const item = app.notifier.create(
                h("button", { onClick: () => ++clicks }, "测试按钮"),
            );
            const [action] = Object.keys(app.notifier.actions);
            const anonymous = new TestClient(service());
            const bob = await loginPlatform("222");
            const admin = await loginAdmin();
            try {
                expect(bob.client.auth?.authority).toBe(1);
                for (const client of [anonymous, bob]) {
                    expect(
                        (await client.call("notifier/button", [action])).error,
                    ).toBe("unauthorized");
                }
                expect(clicks).toBe(0);
                expect(
                    (await admin.call("notifier/button", [action])).value,
                ).toBe(1);
                await app.auth.revokeUser(0);
                expect(
                    (await admin.call("notifier/button", [action])).error,
                ).toBe("unauthorized");
                expect(clicks).toBe(1);
            } finally {
                for (const client of [anonymous, bob, admin]) client.close();
                item.dispose();
                fork.dispose();
            }
        });

        it("会话吊销后丢弃正在生成的受限广播数据", async () => {
            const admin = await loginAdmin();
            const started = Promise.withResolvers();
            const content = Promise.withResolvers<string>();
            const delivery = app.console.broadcast(
                "test/private",
                async () => {
                    started.resolve(undefined);
                    return content.promise;
                },
                { authority: 4, requireAuth: true },
            );
            await started.promise;
            await app.auth.revokeUser(0);
            content.resolve("仅管理员可见");
            await delivery;
            expect(
                admin.messages().some(({ type }) => type === "test/private"),
            ).toBe(false);
            admin.close();
        });

        it("按登录态与权限等级拦截事件", async () => {
            app.console.addListener("test/admin-only", () => "secret", {
                authority: 4,
            });

            // 未登录：拦截
            const anonymous = new TestClient(service());
            expect((await anonymous.call("test/admin-only", [])).error).toBe(
                "unauthorized",
            );
            anonymous.close();

            // 权限不足：拦截
            const low = new TestClient(service());
            low.client.auth = {
                id: bobId,
                authority: 1,
                expiredAt: Date.now() + Time.hour,
                tokenHash: "t",
            } as Auth;
            expect((await low.call("test/admin-only", [])).error).toBe(
                "unauthorized",
            );
            low.close();

            // 令牌过期：拦截
            const expired = new TestClient(service());
            expired.client.auth = {
                id: 0,
                authority: 5,
                expiredAt: Date.now() - 1,
                tokenHash: "t",
            } as Auth;
            expect((await expired.call("test/admin-only", [])).error).toBe(
                "unauthorized",
            );
            expired.close();

            // 管理员：放行
            const admin = await loginAdmin();
            expect((await admin.call("test/admin-only", [])).value).toBe(
                "secret",
            );
            admin.close();
        });
    });
});
