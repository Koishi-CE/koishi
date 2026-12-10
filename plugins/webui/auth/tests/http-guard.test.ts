// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as sandbox from "@koishi-ce/plugin-sandbox";
import { hashToken } from "../src/session-cookie.ts";
import {
    app,
    base,
    loginAdmin,
    loginPlatform,
    postAuth,
    startApp,
    stopApp,
} from "./helpers.ts";

const dir = await mkdtemp(join(tmpdir(), "koishi-auth-guard-"));

beforeAll(async () => {
    await startApp();
    app.baseDir = dir;
    app.plugin(sandbox, { fileServer: { enabled: true } });
    app.server.get("/auth-test", app.auth.guard(1), (koa) => {
        koa.body = "已鉴权";
    });
});
afterAll(async () => {
    await stopApp();
    await rm(dir, { recursive: true, force: true });
});

it("HTTP guard 为沙盒文件校验 Cookie、过期时间、权限和吊销状态", async () => {
    const file = join(dir, "test.txt");
    await writeFile(file, "受保护的测试文件");
    const read = (path: string, cookie = "") =>
        fetch(`${base}${path}`, { headers: { cookie } });
    const protectedFile = `/sandbox/${pathToFileURL(file).href}`;
    const bob = await loginPlatform("222");
    const admin = await loginAdmin();
    try {
        expect((await read(protectedFile)).status).toBe(401);
        expect((await read(protectedFile, bob.cookie)).status).toBe(403);
        expect(await (await read("/auth-test", bob.cookie)).text()).toBe(
            "已鉴权",
        );
        const response = await read(protectedFile, admin.cookie);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(await response.text()).toBe("受保护的测试文件");
        const raw = admin.cookie!.slice(admin.cookie!.indexOf("=") + 1);
        await app.database.set(
            "token",
            { tokenHash: hashToken(raw) },
            { expiredAt: Date.now() - 1 },
        );
        expect((await read(protectedFile, admin.cookie)).status).toBe(401);
        await postAuth("logout", {}, { cookie: admin.cookie! });
        expect((await read(protectedFile, admin.cookie)).status).toBe(401);
    } finally {
        bob.close();
        admin.close();
    }
});
