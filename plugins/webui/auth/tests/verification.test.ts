// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { UserLogin } from "@koishi-ce/plugin-auth";
import {
    aliceId,
    app,
    connectCookie,
    cookieFrom,
    loginAdmin,
    postAuth,
    service,
    startApp,
    stopApp,
    TestClient,
    tick,
} from "./helpers.ts";

beforeAll(startApp);
afterAll(stopApp);

async function requestChallenge(client: TestClient, pid = "111") {
    const response = await client.call("login/platform", ["mock", pid]);
    expect(response.error).toBeUndefined();
    return response.value as UserLogin;
}

describe("@koishi-ce/plugin-auth", () => {
    describe("平台验证码登录", () => {
        it("匿名请求不区分账户是否存在，已登录客户端拒绝重复绑定", async () => {
            const client = new TestClient(service());
            const unknown = await requestChallenge(client, "404");
            expect(Object.keys(unknown).sort()).toEqual([
                "expiredAt",
                "ticket",
                "token",
            ]);
            expect(
                (
                    await postAuth("platform", {
                        ticket: unknown.ticket,
                    })
                ).status,
            ).toBe(202);

            const { token, ticket } = await requestChallenge(client);
            await app.mock.client("111").receive(token);
            const session = await connectCookie(
                cookieFrom(await postAuth("platform", { ticket })),
            );
            expect(session.client.auth?.id).toBe(aliceId);
            expect(
                (await session.call("login/platform", ["mock", "111"])).error,
            ).toContain("你已经绑定了此账户");
            session.close();
            client.close();
        });

        it("仅消费一次验证码，登录后移除关闭监听器", async () => {
            const client = new TestClient(service());
            const initialListeners = client.socket.closeListenerCount;
            const challenge = await requestChallenge(client);
            expect(Object.keys(challenge).sort()).toEqual([
                "expiredAt",
                "ticket",
                "token",
            ]);
            const { token: code, ticket } = challenge;
            expect(ticket).toBeTruthy();
            expect((await postAuth("platform", { ticket })).status).toBe(202);
            expect(code).toMatch(/^\d{6}$/);
            expect(client.socket.closeListenerCount).toBe(initialListeners + 1);

            // 无关消息不消费验证码状态
            const bot = app.mock.client("999", "888");
            await bot.receive("hello-world");

            const previous = await app.database.get("token", {
                id: aliceId,
            });
            const user = app.mock.client("111");
            await Promise.all([user.receive(code), user.receive(code)]);
            expect(client.client.auth).toBeUndefined();
            const signed = await postAuth("platform", { ticket });
            expect(signed.status).toBe(204);
            const cookie = cookieFrom(signed);
            const session = await connectCookie(cookie);
            expect(session.client.auth?.id).toBe(aliceId);
            expect(session.lastUserData()?.name).toBe("alice");
            expect((await postAuth("platform", { ticket })).status).toBe(401);
            expect(client.socket.closeListenerCount).toBe(initialListeners);

            await postAuth("logout", {}, { cookie });
            expect(session.client.auth).toBeUndefined();
            session.close();
            await user.receive(code);
            expect(client.client.auth).toBeUndefined();
            expect(await app.database.get("token", { id: aliceId })).toEqual(
                previous,
            );
            client.close();
        });

        it("匿名客户端无法覆盖进行中的账号绑定", async () => {
            const client = await loginAdmin();
            const guest = new TestClient(service());
            const initialListeners = client.socket.closeListenerCount;
            const { token } = await requestChallenge(client, "222");
            expect(
                (await guest.call("login/platform", ["mock", "222"])).error,
            ).toContain("正在等待验证");

            const user = app.mock.client("222");
            await user.receive(token);
            const [binding] = await app.database.get("binding", {
                platform: "mock",
                pid: "222",
            });
            expect(binding?.aid).toBe(client.client.auth?.id);
            expect(client.socket.closeListenerCount).toBe(initialListeners);
            expect(guest.client.auth).toBeUndefined();
            await app.database.set(
                "binding",
                { platform: "mock", pid: "222" },
                { aid: binding!.bid },
            );
            guest.close();
            client.close();
        });

        it("定时器尚未执行时也会拒绝并清理已过期验证码", async () => {
            const client = new TestClient(service());
            const initialListeners = client.socket.closeListenerCount;
            const { token, expiredAt } = await requestChallenge(client);
            const now = spyOn(Date, "now").mockReturnValue(expiredAt);
            try {
                await app.mock.client("111").receive(token);
                expect(client.client.auth).toBeUndefined();
                expect(client.socket.closeListenerCount).toBe(initialListeners);
            } finally {
                now.mockRestore();
                client.close();
            }
        });

        it("超时后主动移除状态与关闭监听器", async () => {
            const keep = app.auth.config.loginTokenExpire;
            const client = new TestClient(service());
            const initialListeners = client.socket.closeListenerCount;
            app.auth.config.loginTokenExpire = 100;
            try {
                const { token } = await requestChallenge(client);
                await tick(150);
                expect(client.socket.closeListenerCount).toBe(initialListeners);
                await app.mock.client("111").receive(token);
                expect(client.client.auth).toBeUndefined();
            } finally {
                app.auth.config.loginTokenExpire = keep;
                client.close();
            }
        });

        it("替换验证码后，旧连接关闭和旧的到期时间均不影响新状态", async () => {
            const previous = new TestClient(service());
            const current = new TestClient(service());
            const previousListeners = previous.socket.closeListenerCount;
            const currentListeners = current.socket.closeListenerCount;
            const keep = app.auth.config.loginTokenExpire;
            app.auth.config.loginTokenExpire = 150;
            try {
                await requestChallenge(previous);
            } finally {
                app.auth.config.loginTokenExpire = keep;
            }
            expect(previous.socket.closeListenerCount).toBe(
                previousListeners + 1,
            );
            expect(
                (await current.call("login/platform", ["mock", "111"])).error,
            ).toContain("正在等待验证");
            await tick(170);
            const { token, ticket } = await requestChallenge(current);
            expect(previous.socket.closeListenerCount).toBe(previousListeners);
            previous.close();
            await tick(200);
            await app.mock.client("111").receive(token);
            const session = await connectCookie(
                cookieFrom(await postAuth("platform", { ticket })),
            );
            expect(session.client.auth?.id).toBe(aliceId);
            session.close();
            expect(current.socket.closeListenerCount).toBe(currentListeners);
            current.close();
        });

        it("连接关闭时清理未经验证的验证码", async () => {
            const client = new TestClient(service());
            const initialListeners = client.socket.closeListenerCount;
            const { token } = await requestChallenge(client);
            client.close();
            expect(client.socket.closeListenerCount).toBe(initialListeners);
            await app.mock.client("111").receive(token);
            expect(client.client.auth).toBeUndefined();
        });
    });
});
