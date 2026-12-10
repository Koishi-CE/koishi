// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { Time } from "@koishi-ce/koishi";
import { randomId, toHash } from "../src/crypto.ts";
import { hashToken } from "../src/session-cookie.ts";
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

beforeAll(startApp);
afterAll(stopApp);

it("密码错误与用户不存在返回相同的 HTTP 401", async () => {
    const wrong = await postAuth("login", {
        name: "root",
        password: "wrong-pass",
    });
    const missing = await postAuth("login", {
        name: "nobody",
        password: "x",
    });
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(await wrong.text()).toBe(await missing.text());
    expect(wrong.headers.get("set-cookie")).toBeNull();
});

it("密码登录只通过 HttpOnly Cookie 签发令牌，落库保留 SHA-256", async () => {
    const response = await postAuth(
        "login",
        { name: "root", password: "admin-pass" },
        {
            "user-agent": "test-agent",
            "x-forwarded-for": "192.0.2.5",
            "x-forwarded-proto": "https",
        },
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    const header = response.headers.get("set-cookie");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).toContain("Path=/");
    expect(header).not.toContain("Secure");
    const cookie = cookieFrom(response);
    const raw = cookie.slice(cookie.indexOf("=") + 1);
    const tokenHash = createHash("sha256").update(raw).digest("hex");
    const [row] = await app.database.get("token", {
        tokenHash,
    });
    expect(row).toMatchObject({
        type: "password",
        userAgent: "test-agent",
        address: "127.0.0.1",
    });
    expect(row?.expiredAt).toBeGreaterThan(Date.now());
    expect(row).not.toHaveProperty("token");
    const client = await connectCookie(cookie);
    expect(client.client.auth?.tokenHash).toBe(tokenHash);
    expect(client.lastUserData()?.name).toBe("root");
    expect(JSON.stringify(client.messages())).not.toContain(tokenHash);
    expect(JSON.stringify(client.messages())).not.toContain(raw);
    const [used] = await app.database.get("token", {
        tokenHash,
    });
    expect(used?.lastUsedAt.valueOf()).toBeGreaterThanOrEqual(
        row?.createdAt.valueOf() ?? 0,
    );
    client.close();
});

it("跨源 HTTP 登录或登出被拒绝，跨源连接不恢复 Cookie 会话", async () => {
    expect(
        (
            await postAuth(
                "login",
                { name: "root", password: "admin-pass" },
                {
                    origin: "http://example.test",
                },
            )
        ).status,
    ).toBe(403);
    const response = await postAuth("login", {
        name: "root",
        password: "admin-pass",
    });
    const cookie = cookieFrom(response);
    expect(
        (
            await postAuth(
                "logout",
                {},
                { origin: "http://example.test", cookie },
            )
        ).status,
    ).toBe(403);
    const foreign = await connectCookie(cookie, {
        origin: "http://example.test",
        host: new URL(base).host,
    });
    const same = await connectCookie(cookie, {
        origin: base,
        host: new URL(base).host,
    });
    expect(foreign.client.auth).toBeUndefined();
    expect(same.client.auth?.id).toBe(0);
    foreign.close();
    same.close();
});

it("旧 SHA-256 密码、畸形哈希和空密码均拒绝", async () => {
    const legacy = createHash("sha256").update("legacy-pass").digest("hex");
    try {
        for (const password of [
            legacy,
            "pbkdf2$malformed",
            "not-a-hash-at-all",
            "",
        ]) {
            await app.database.set("user", 0, { password });
            const response = await postAuth("login", {
                name: "root",
                password: "legacy-pass",
            });
            expect(response.status).toBe(401);
            const [row] = await app.database.get("user", 0, ["password"]);
            expect(row?.password).toBe(password);
        }
    } finally {
        await app.database.set("user", 0, {
            password: await toHash("admin-pass"),
        });
    }
});

it("过期、未知、歧义、原样传入哈希及用户不存在的 Cookie 均拒绝", async () => {
    const expired = randomId();
    const ghost = randomId();
    const stored = randomId();
    await app.database.create("token", {
        id: 0,
        tokenHash: hashToken(expired),
        expiredAt: Date.now() - 1,
    });
    await app.database.create("token", {
        id: 999,
        tokenHash: hashToken(ghost),
        expiredAt: Date.now() + Time.hour,
    });
    await app.database.create("token", {
        id: 0,
        tokenHash: hashToken(stored),
        expiredAt: Date.now() + Time.hour,
    });
    for (const cookie of [
        `koishi-session=${expired}`,
        `koishi-session=${ghost}`,
        `koishi-session=${randomId()}`,
        `koishi-session=${hashToken(stored)}`,
        "koishi-session=" + stored + "; koishi-session=" + stored,
    ]) {
        const client = await connectCookie(cookie);
        expect(client.client.auth).toBeUndefined();
        expect(client.lastUserData()).toBeNull();
        client.close();
    }
    const old = new TestClient(service());
    expect((await old.call("login/token", [0, stored])).error).toBe(
        "not implemented",
    );
    expect(
        (await old.call("login/password", ["root", "admin-pass"])).error,
    ).toBe("not implemented");
    old.close();
});
