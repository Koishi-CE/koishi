// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, expect, it, spyOn } from "bun:test";
import type { App, Plugin } from "@koishi-ce/koishi";
import admin from "@koishi-ce/plugin-admin";
import * as callme from "@koishi-ce/plugin-callme";
import commands from "@koishi-ce/plugin-commands";
import DatabaseProvider, {
    deserialize,
    serialize,
} from "@koishi-ce/plugin-dataview";
import notifier from "@koishi-ce/plugin-notifier";
import {
    aliceId,
    app,
    bobId,
    connectCookie,
    loginAdmin,
    loginPlatform,
    postAuth,
    service,
    startApp,
    stopApp,
    TestClient,
    tick,
} from "./helpers.ts";

beforeAll(async () => {
    await startApp();
    app.plugin(admin);
    app.plugin(callme);
    app.plugin(commands);
    app.plugin(notifier as unknown as Plugin.Constructor<App>, {});
    app.plugin(DatabaseProvider);
    await tick();
});
afterAll(stopApp);

it("配置管理员密码变化时吊销旧 Cookie 和在线连接，相同密码保留会话", async () => {
    const root = await loginAdmin();
    await app.auth.start();
    expect(root.client.auth?.id).toBe(0);
    try {
        app.auth.config.admin.password = "新的测试密码";
        await app.auth.start();
        expect(root.client.auth).toBeUndefined();
        expect(await app.database.get("token", { id: 0 })).toEqual([]);
        const stale = await connectCookie(root.cookie!);
        expect(stale.client.auth).toBeUndefined();
        stale.close();
    } finally {
        app.auth.config.admin.password = "admin-pass";
        await app.auth.start();
        root.close();
    }
});

it("控制台与聊天昵称共用冲突检查，且现有密码必须验证", async () => {
    const root = await loginAdmin();
    const alice = await loginPlatform("111");
    try {
        for (const name of ["", "  ", "字".repeat(256), "bob"]) {
            expect(
                (await alice.call("user/update", [{ name }])).error,
            ).toBeDefined();
        }
        expect(
            (await alice.call("user/update", [{ name: "alice" }])).error,
        ).toBeUndefined();
        await app.mock
            .client("111")
            .shouldReply("callme bob", "用户名已被其他用户占用。");
        for (const oldPassword of [undefined, "错误密码"]) {
            expect(
                (
                    await root.call("user/update", [
                        { password: "新密码", oldPassword },
                    ])
                ).error,
            ).toContain("原密码");
        }
        expect(
            (await alice.call("user/update", [{ password: "首次设置" }])).error,
        ).toBeUndefined();
        expect(await app.database.get("user", aliceId, ["name"])).toEqual([
            { name: "alice" },
        ]);
    } finally {
        root.close();
        alice.close();
    }
});

it("密码登录统一拒绝同名记录及数据库查询失败", async () => {
    await app.database.set("user", bobId, { name: "root" });
    const login = () =>
        postAuth("login", {
            name: "root",
            password: "admin-pass",
        });
    try {
        const response = await login();
        expect(response.status).toBe(401);
        expect(response.headers.has("set-cookie")).toBe(false);
    } finally {
        await app.database.set("user", bobId, { name: "bob" });
    }
    const [driver] = app.database.drivers;
    if (!driver) throw new Error("缺少测试数据库驱动。");
    const failure = spyOn(driver, "get").mockRejectedValueOnce(
        new Error("查询测试故障"),
    );
    try {
        const response = await login();
        expect(response.status).toBe(401);
        expect(await response.text()).toBe("用户名或密码错误。");
    } finally {
        failure.mockRestore();
    }
});

it("管理权限组成员与聊天授权变更立即吊销目标会话", async () => {
    const group = await app.admin.createGroup("回归测试组");
    const root = await loginAdmin();
    let alice = await loginPlatform("111");
    try {
        expect(
            (await root.call("admin/add-user", [group, "mock", "111"])).error,
        ).toBeUndefined();
        expect(alice.client.auth).toBeUndefined();
        alice.close();
        alice = await loginPlatform("111");
        await app.mock.initUser("900", 4);
        await app.mock
            .client("900")
            .shouldReply("authorize -u @111 3", "用户数据已修改。");
        expect(alice.client.auth).toBeUndefined();
        alice.close();
        alice = await loginPlatform("111");
        expect(
            (await root.call("admin/remove-user", [group, "mock", "111"]))
                .error,
        ).toBeUndefined();
        expect(alice.client.auth).toBeUndefined();
    } finally {
        alice.close();
        root.close();
        await app.database.set("user", aliceId, {
            authority: 2,
        });
    }
});

it("数据管理将认证表保留给超级管理员，修改用户后吊销会话", async () => {
    await app.database.set("user", aliceId, { authority: 4 });
    const manager = await loginPlatform("111");
    const root = await loginAdmin();
    const anonymous = new TestClient(service());
    const call = (client: TestClient, method: string, ...args: unknown[]) =>
        client.call(`database/${method}`, args.map(serialize));
    try {
        expect((await call(anonymous, "stats")).error).toBe("unauthorized");
        expect((await call(manager, "stats")).error).toBeUndefined();
        expect(
            (await call(manager, "get", "channel", {})).error,
        ).toBeUndefined();
        for (const table of ["user", "token", "binding"]) {
            for (const method of [
                "get",
                "eval",
                "set",
                "create",
                "remove",
                "upsert",
            ]) {
                expect(
                    (await call(manager, method, table, {})).error,
                ).toContain("权限不足");
            }
        }
        const account = await call(root, "get", "user", aliceId, ["authority"]);
        expect(deserialize(account.value as string)).toEqual([
            { authority: 4 },
        ]);
        expect(
            (
                await call(root, "set", "user", aliceId, {
                    authority: 2,
                })
            ).error,
        ).toBeUndefined();
        expect(manager.client.auth).toBeUndefined();
        expect(await app.database.get("token", { id: aliceId })).toEqual([]);
    } finally {
        for (const client of [manager, root, anonymous]) client.close();
    }
});

it("管理入口的首屏与增量数据及通知广播只对有效管理员可见", async () => {
    const root = await loginAdmin();
    const user = await loginPlatform("222");
    const guest = new TestClient(service());
    const entries = Object.values(service().entries).filter(
        (entry) => entry.options.authority === 4,
    );
    try {
        await guest.client.ready;
        expect(entries).toHaveLength(3);
        for (const entry of entries) {
            for (const client of [user, guest]) {
                expect(
                    (await service().get(client.client))[entry.id],
                ).not.toHaveProperty("data", expect.anything());
            }
            expect((await service().get(root.client))[entry.id]).toHaveProperty(
                "data",
                expect.anything(),
            );
            entry.refresh();
        }
        app.notifier.message("权限测试通知");
        await tick();
        for (const client of [user, guest]) {
            expect(
                client
                    .messages()
                    .some(
                        ({ type }) =>
                            type === "entry-data" ||
                            type === "notifier/message",
                    ),
            ).toBe(false);
        }
        expect(
            root.messages().filter(({ type }) => type === "entry-data"),
        ).toHaveLength(entries.length);
        expect(
            root.messages().some(({ type }) => type === "notifier/message"),
        ).toBe(true);
    } finally {
        for (const client of [root, user, guest]) client.close();
    }
});
