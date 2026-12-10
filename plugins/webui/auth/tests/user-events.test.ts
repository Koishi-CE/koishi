// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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

beforeAll(startApp);
afterAll(stopApp);

describe("@koishi-ce/plugin-auth", () => {
    describe("用户管理事件", () => {
        it("user/delete-token 删除指定会话", async () => {
            const anonymous = new TestClient(service());
            expect((await anonymous.call("user/delete-token", [1])).error).toBe(
                "unauthorized",
            );
            anonymous.close();

            const admin = await loginAdmin();
            const [row] = await app.database.get("token", {
                tokenHash: admin.client.auth!.tokenHash,
            });
            const bad = await admin.call("user/delete-token", [99999]);
            expect(bad.error).toContain("令牌不存在");

            const ok = await admin.call("user/delete-token", [row?.inc]);
            expect(ok.error).toBeUndefined();
            const [removed] = await app.database.get("token", {
                inc: row!.inc,
            });
            expect(removed).toBeUndefined();
            expect(admin.client.auth).toBeUndefined();
            expect(admin.lastUserData()).toBeNull();
            admin.close();
        });

        it("删除其他设备的令牌时立即注销使用该令牌的连接", async () => {
            const admin = await loginAdmin();
            const other = await loginAdmin();
            const token = other.client.auth!.tokenHash;
            const tab = await connectCookie(other.cookie!);
            const [row] = await app.database.get("token", {
                tokenHash: token,
            });
            expect(
                (await admin.call("user/delete-token", [row?.inc])).error,
            ).toBeUndefined();

            expect(admin.client.auth?.id).toBe(0);
            expect(other.client.auth).toBeUndefined();
            expect(tab.client.auth).toBeUndefined();
            expect(other.lastUserData()).toBeNull();
            expect(tab.lastUserData()).toBeNull();
            const rejected = await connectCookie(other.cookie!);
            expect(rejected.client.auth).toBeUndefined();
            rejected.close();
            for (const client of [admin, other, tab]) client.close();
        });

        it("HTTP 登出删除当前令牌、清除 Cookie 与连接状态", async () => {
            const admin = await loginAdmin();
            const token = admin.client.auth?.tokenHash;
            const response = await postAuth(
                "logout",
                {},
                { cookie: admin.cookie! },
            );
            expect(response.status).toBe(204);
            expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
            // 令牌已被删除，其它设备无法再用它续期（loginAdmin 成功后令牌必存在）
            const [row] = await app.database.get("token", {
                tokenHash: token!,
            });
            expect(row).toBeUndefined();
            expect(admin.client.auth).toBeUndefined();
            expect(admin.lastUserData()).toBeNull();
            admin.close();
        });

        it("setAuth 对匿名客户端下发 null（登出数据通道）", async () => {
            const anonymous = new TestClient(service());
            await app.auth.setAuth(anonymous.client);
            await tick();
            expect(anonymous.lastUserData()).toBeNull();
            anonymous.close();
        });

        it("清除会话后丢弃正在读取的旧登录态", async () => {
            const admin = await loginAdmin();
            const refresh = app.auth.setAuth(admin.client);
            await app.auth.setAuth(admin.client, null);
            await refresh;
            expect(admin.lastUserData()).toBeNull();
            admin.close();
        });

        it("user/update 修改资料（密码加哈希、配置透传）", async () => {
            const anonymous = new TestClient(service());
            expect(
                (await anonymous.call("user/update", [{ name: "x" }])).error,
            ).toBe("unauthorized");
            anonymous.close();

            const admin = await loginAdmin();
            const other = await loginAdmin();
            const kept = admin.client.auth!.tokenHash;
            const response = await admin.call("user/update", [
                {
                    name: "renamed",
                    password: "new-pass",
                    oldPassword: "admin-pass",
                    config: { theme: "dark" },
                },
            ]);
            expect(response.error).toBeUndefined();
            // passive 更新：本地登录态同步但不推送数据
            expect(admin.client.auth?.name).toBe("renamed");
            expect(admin.client.auth?.config).toEqual({
                theme: "dark",
            });
            expect(admin.client.auth).not.toHaveProperty("password");
            const [row] = await app.database.get("user", {
                id: 0,
            });
            expect(row?.name).toBe("renamed");
            expect(row?.password?.startsWith("pbkdf2$")).toBe(true);
            expect(row?.config).toEqual({ theme: "dark" });
            expect(admin.client.auth?.tokenHash).toBe(kept);
            expect(other.client.auth).toBeUndefined();
            expect(other.lastUserData()).toBeNull();
            expect(
                await app.database.get("token", { id: 0 }, ["tokenHash"]),
            ).toEqual([{ tokenHash: kept }]);
            const rejected = await connectCookie(other.cookie!);
            expect(rejected.client.auth).toBeUndefined();
            rejected.close();
            admin.close();
            other.close();
        });

        it("user/update 拒绝畸形资料并过滤受保护字段", async () => {
            const client = await loginPlatform("111");
            expect(client.client.auth).toMatchObject({
                id: aliceId,
                authority: 2,
            });
            const [original] = await app.database.get("user", aliceId);
            if (!original) throw new Error("缺少测试账户。");

            for (const value of [null, [], "资料"]) {
                expect(
                    (await client.call("user/update", [value])).error,
                ).toContain("资料必须是普通对象");
            }
            expect(
                (
                    await client.call("user/update", [
                        {
                            id: bobId,
                            authority: 5,
                            password: "",
                            name: 3,
                            config: false,
                        },
                    ])
                ).error,
            ).toContain("没有可更新的资料字段");
            expect(await app.database.get("user", aliceId)).toEqual([original]);

            expect(
                (
                    await client.call("user/update", [
                        {
                            name: "Alice",
                            config: null,
                            id: bobId,
                            authority: 5,
                        },
                    ])
                ).error,
            ).toBeUndefined();
            expect(await app.database.get("user", aliceId)).toEqual([
                { ...original, name: "Alice", config: null },
            ]);
            expect(client.client.auth).toMatchObject({
                id: aliceId,
                authority: 2,
                name: "Alice",
                config: null,
            });
            client.close();
        });

        it("user/unbind 解绑平台账号的三种分支", async () => {
            const anonymous = new TestClient(service());
            expect(
                (await anonymous.call("user/unbind", ["mock", "111"])).error,
            ).toBe("unauthorized");
            anonymous.close();

            // 以 alice 身份登录
            const alice = await loginPlatform("111");
            expect(alice.client.auth?.id).toBe(aliceId);

            // 绑定不存在
            expect(
                (await alice.call("user/unbind", ["mock", "000"])).error,
            ).toContain("绑定不存在");

            // 仅剩一个自绑定（主账号）：拒绝解绑
            expect(
                (await alice.call("user/unbind", ["mock", "111"])).error,
            ).toContain("无法解除绑定");

            // 追加第二个自绑定后可解绑
            await app.database.create("binding", {
                aid: aliceId,
                bid: aliceId,
                platform: "mock",
                pid: "333",
            });
            expect(
                (await alice.call("user/unbind", ["mock", "333"])).error,
            ).toBeUndefined();
            const [gone] = await app.database.get("binding", {
                platform: "mock",
                pid: "333",
            });
            expect(gone).toBeUndefined();

            // 绑到他人名下（aid !== bid）：解绑时改回其主账号
            await app.database.create("binding", {
                aid: aliceId,
                bid: bobId,
                platform: "mock",
                pid: "444",
            });
            expect(
                (await alice.call("user/unbind", ["mock", "444"])).error,
            ).toBeUndefined();
            const [moved] = await app.database.get("binding", {
                platform: "mock",
                pid: "444",
            });
            expect(moved?.aid).toBe(bobId);
            alice.close();
        });

        it("权限变更可吊销同一用户的在线和离线令牌，其他用户不受影响", async () => {
            const alice = await loginPlatform("111");
            const bob = await loginPlatform("222");
            const tab = await connectCookie(alice.cookie!);
            const raw = alice.cookie!.slice(alice.cookie!.indexOf("=") + 1);
            await app.auth.revokeToken(raw);
            expect(alice.lastUserData()).toBeNull();
            expect(tab.lastUserData()).toBeNull();

            const fresh = await loginPlatform("111");
            const offline = await loginPlatform("111");
            offline.close();
            await app.database.set("user", aliceId, {
                authority: 0,
            });
            await app.auth.revokeUser(aliceId);
            expect(await app.database.get("token", { id: aliceId })).toEqual(
                [],
            );
            expect(fresh.lastUserData()).toBeNull();
            expect(bob.client.auth?.id).toBe(bobId);
            for (const cookie of [fresh.cookie!, offline.cookie!]) {
                const rejected = await connectCookie(cookie);
                expect(rejected.client.auth).toBeUndefined();
                rejected.close();
            }
            for (const client of [alice, bob, tab, fresh]) client.close();
        });
    });
});
