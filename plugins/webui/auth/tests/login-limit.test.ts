// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, expect, it, spyOn } from "bun:test";
import {
    app,
    base,
    connectCookie,
    cookieFrom,
    postAuth,
    service,
    startApp,
    stopApp,
    TestClient,
} from "./helpers.ts";

beforeAll(() =>
    startApp({
        loginRateLimit: {
            window: 1000,
            maxPerIp: 3,
            maxPerAccount: 2,
        },
        passwordHashConcurrency: 1,
        trustedProxies: ["127.0.0.1", "192.0.2.10"],
    }),
);
afterAll(stopApp);

it("HTTP 密码失败与平台验证码请求共享来源限流", async () => {
    const address = "192.0.2.20";
    for (const name of ["ip-only", "another"]) {
        expect(
            (
                await postAuth(
                    "login",
                    { name, password: "错误密码" },
                    {
                        "x-forwarded-for": address,
                    },
                )
            ).status,
        ).toBe(401);
    }
    const guest = new TestClient(
        service(),
        { "x-forwarded-for": address },
        "127.0.0.1",
    );
    expect(
        (await guest.call("login/platform", ["mock", "missing"])).error,
    ).toBeUndefined();
    expect(
        (
            await postAuth(
                "login",
                { name: "root", password: "admin-pass" },
                {
                    "x-forwarded-for": address,
                },
            )
        ).status,
    ).toBe(429);
    guest.close();
});

it("按目标账号跨来源限流，窗口结束后恢复登录并记录可信代理", async () => {
    const now = Date.now;
    const clock = spyOn(Date, "now");
    try {
        for (const address of ["198.51.100.3", "198.51.100.4"]) {
            expect(
                (
                    await postAuth(
                        "login",
                        { name: "root", password: "错误密码" },
                        {
                            "x-forwarded-for": address,
                        },
                    )
                ).status,
            ).toBe(401);
        }
        const headers = {
            "x-forwarded-for": "203.0.113.8, 198.51.100.5, 192.0.2.10",
            "x-forwarded-proto": "https",
            origin: base.replace("http:", "https:"),
        };
        expect(
            (
                await postAuth(
                    "login",
                    { name: "root", password: "admin-pass" },
                    headers,
                )
            ).status,
        ).toBe(429);
        clock.mockImplementation(() => now() + 1001);
        const response = await postAuth(
            "login",
            { name: "root", password: "admin-pass" },
            headers,
        );
        expect(response.status).toBe(204);
        expect(response.headers.get("set-cookie")).toContain("Secure");
        const client = await connectCookie(cookieFrom(response));
        const [row] = await app.database.get("token", {
            tokenHash: client.client.auth!.tokenHash,
        });
        expect(row?.address).toBe("198.51.100.5");
        client.close();
    } finally {
        clock.mockRestore();
    }
});

it("对同一平台账号限制验证码签发", async () => {
    const clients = [6, 7, 8].map(
        (host) =>
            new TestClient(service(), {
                "x-forwarded-for": `198.51.100.${host}`,
            }),
    );
    for (const client of clients.slice(0, 2)) {
        expect(
            (await client.call("login/platform", ["mock", "222"])).error,
        ).toBeUndefined();
        client.close();
    }
    expect(
        (await clients[2]!.call("login/platform", ["mock", "222"])).error,
    ).toContain("登录尝试过于频繁");
    for (const client of clients) client.close();
});

it("密码哈希达到并发上限时拒绝额外任务，失败后释放额度", async () => {
    const { promise, reject } = Promise.withResolvers<never>();
    const pending = app.auth
        .runPasswordHash(() => promise)
        .catch((error: unknown) => error);
    await expect(app.auth.runPasswordHash(async () => true)).rejects.toThrow(
        "密码处理繁忙",
    );
    reject(new Error("校验失败"));
    expect(await pending).toEqual(new Error("校验失败"));
    await expect(app.auth.runPasswordHash(async () => true)).resolves.toBe(
        true,
    );
});
