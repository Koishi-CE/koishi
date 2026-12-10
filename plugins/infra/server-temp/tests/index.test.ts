// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { App, Logger } from "@koishi-ce/koishi";
import http from "@koishi-ce/plugin-http";
import server from "@koishi-ce/plugin-server";
import serverTemp from "../src/index.ts";

/**
 * server-temp 的真实服务与安全加固测试：
 * 覆盖常规落盘读回、安全响应头、file: 目录白名单/符号链接/UNC 拦截、
 * SSRF 防护、单文件体积/条目数上限与流超时清理。
 */

/** 探测一个空闲端口（bind 后立即释放，交给 server 插件复用）。 */
function getFreePort(): Promise<number> {
    return new Promise((resolve) => {
        const probe = Bun.serve({
            port: 0,
            fetch: () => new Response(),
        });
        const { port } = probe;
        probe.stop(true);
        resolve(port ?? 0);
    });
}

const serverPort = await getFreePort();
const baseDir = mkdtempSync(join(tmpdir(), "server-temp-"));
const allowedSubDir = join(baseDir, "allowed-files");
const outsideDir = mkdtempSync(join(tmpdir(), "server-temp-outside-"));
mkdirSync(allowedSubDir, { recursive: true });

const app = new App();
// baseDir 是 cordis Context 的公共字段（非 config），构造后赋值即可
app.baseDir = baseDir;

app.plugin(server, { host: "127.0.0.1", port: serverPort });
app.plugin(http);
app.plugin(serverTemp, {
    path: "/temp",
    selfUrl: `http://127.0.0.1:${serverPort}`,
    maxAge: 60_000,
    allowedDirs: [allowedSubDir],
    maxFileSize: 1024,
    maxEntries: 16,
    streamTimeout: 2_000,
});

const temp = () => app["server.temp"];

let localUpstream: ReturnType<typeof Bun.serve>;
let localUpstreamUrl = "";

beforeAll(() => {
    // server listening/closing 是生命周期 info，收敛为仅错误级
    (Logger.levels as Record<string, number>)["server"] = 1;
    (Logger.levels as Record<string, number>)["temp"] = 1;

    localUpstream = Bun.serve({
        port: 0,
        fetch(req) {
            const { pathname } = new URL(req.url);
            if (pathname === "/ok") {
                return new Response("upstream-ok");
            }
            if (pathname === "/huge") {
                return new Response(Buffer.alloc(2048, 0x58), {
                    headers: { "content-length": "2048" },
                });
            }
            return new Response("not found", { status: 404 });
        },
    });
    localUpstreamUrl = `http://127.0.0.1:${localUpstream.port}`;
    return app.start();
});

afterAll(async () => {
    localUpstream.stop(true);
    await app.stop();
    rmSync(baseDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
});

describe("server-temp 插件", () => {
    it("start 时在 baseDir/temp 下创建一次性随机目录", () => {
        expect(temp().baseDir).toMatch(/[\\/]temp[\\/][0-9a-f-]{36}[\\/]$/);
        expect(existsSync(temp().baseDir)).toBe(true);
    });

    it("create(Buffer) 落盘并经路由可读回且携带强制安全响应头", async () => {
        const entry = await temp().create(
            Buffer.from("<script>alert(1)</script>"),
        );
        expect(existsSync(entry.path)).toBe(true);
        const response = await fetch(entry.url);
        expect(response.status).toBe(200);
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("content-disposition")).toBe("attachment");
        expect(response.headers.get("content-security-policy")).toBe(
            "sandbox; default-src 'none'",
        );
        expect(await response.text()).toBe("<script>alert(1)</script>");
        await entry.dispose!();
    });

    it("create(ReadableStream) 流式落盘并经路由读回", async () => {
        const chunks = ["stream-", "part-a", "-part-b"];
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                for (const chunk of chunks) {
                    controller.enqueue(new TextEncoder().encode(chunk));
                }
                controller.close();
            },
        });
        const entry = await temp().create(stream);
        const response = await fetch(entry.url);
        expect(await response.text()).toBe(chunks.join(""));
        await entry.dispose!();
    });

    it("create(file: URL) 放行白名单目录内文件，拒绝越界、符号链接逃逸与 UNC 路径", async () => {
        // 白名单目录内的合法文件放行，且 dispose 不会删除源文件
        const allowedFile = join(allowedSubDir, "safe.txt");
        writeFileSync(allowedFile, "allowed-content");
        const entry = await temp().create(pathToFileURL(allowedFile).href);
        expect(entry.path).toBe(realpathSync.native(allowedFile));
        const res = await fetch(entry.url);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("allowed-content");
        await entry.dispose!();
        expect(existsSync(allowedFile)).toBe(true);

        // 目录外的真实文件必须拦截
        const secretFile = join(outsideDir, "secret.txt");
        writeFileSync(secretFile, "top-secret");
        await expect(
            temp().create(pathToFileURL(secretFile).href),
        ).rejects.toThrow(/outside allowed directories/i);

        // 阻断 Windows UNC 路径（非空且非 localhost 的 hostname）
        await expect(
            temp().create("file://evil-host/share/secret.txt"),
        ).rejects.toThrow(/UNC|remote file URL/i);

        // 符号链接逃逸拦截（在允许目录内创建指向外部文件的 symlink）
        const escapeLink = join(allowedSubDir, "escape-link.txt");
        let symlinkCreated = false;
        try {
            symlinkSync(secretFile, escapeLink);
            symlinkCreated = true;
        } catch {
            // Windows 无管理员/开发者模式权限时可能无法建文件 symlink，跳过该子断言
        }
        if (symlinkCreated) {
            await expect(
                temp().create(pathToFileURL(escapeLink).href),
            ).rejects.toThrow(/outside allowed directories/i);
        }
    });

    it("网络拉流默认拦截私网/环回/云元数据/IPv4-mapped IPv6 与非 HTTP 协议，allowPrivateNetwork 开启时可放行", async () => {
        // 默认 allowPrivateNetwork = false：全部拦截
        await expect(temp().create(`${localUpstreamUrl}/ok`)).rejects.toThrow(
            /Blocked private IP/,
        );
        await expect(
            temp().create("http://169.254.169.254/latest/meta-data/"),
        ).rejects.toThrow(/Blocked private IP/);
        await expect(
            temp().create("http://[::ffff:127.0.0.1]/secret"),
        ).rejects.toThrow(/Blocked private IP/);
        await expect(
            temp().create("ftp://example.com/file.bin"),
        ).rejects.toThrow(/protocol/i);

        // 显式 allowPrivateNetwork = true：允许拉取本地上游，但仍受 maxFileSize 约束
        const privPort = await getFreePort();
        const privApp = new App();
        privApp.baseDir = baseDir;
        privApp.plugin(server, {
            host: "127.0.0.1",
            port: privPort,
        });
        privApp.plugin(http);
        privApp.plugin(serverTemp, {
            path: "/temp",
            selfUrl: `http://127.0.0.1:${privPort}`,
            allowPrivateNetwork: true,
            maxFileSize: 1024,
        });
        await privApp.start();
        try {
            const entry = await privApp["server.temp"].create(
                `${localUpstreamUrl}/ok`,
            );
            const res = await fetch(entry.url);
            expect(res.status).toBe(200);
            expect(await res.text()).toBe("upstream-ok");
            await entry.dispose!();

            await expect(
                privApp["server.temp"].create(`${localUpstreamUrl}/huge`),
            ).rejects.toThrow(/exceeds limit/i);
        } finally {
            await privApp.stop();
        }
    });

    it("体积上限、流超时与最大条目数上限防护，超限时清理残留临时文件", async () => {
        // Buffer 超过 maxFileSize
        await expect(temp().create(Buffer.alloc(2048, 0x41))).rejects.toThrow(
            /exceeds limit/i,
        );

        // ReadableStream 超过 maxFileSize：中止并清理残留文件
        const beforeFiles = new Set(readdirSync(temp().baseDir));
        const oversizedStream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new Uint8Array(600).fill(1));
                controller.enqueue(new Uint8Array(600).fill(2));
                controller.close();
            },
        });
        await expect(temp().create(oversizedStream)).rejects.toThrow(
            /exceeds limit/i,
        );
        expect(readdirSync(temp().baseDir)).toEqual([...beforeFiles]);

        // 流超时与最大条目数限制（独立短配置实例）
        const strictApp = new App();
        strictApp.baseDir = baseDir;
        strictApp.plugin(server, {
            host: "127.0.0.1",
            port: 0,
        });
        strictApp.plugin(http);
        strictApp.plugin(serverTemp, {
            path: "/temp",
            selfUrl: "http://127.0.0.1",
            maxEntries: 2,
            streamTimeout: 80,
        });
        await strictApp.start();
        const svc = strictApp["server.temp"];
        try {
            // 永不结束的挂起流 -> 触发 streamTimeout 并清理残留文件
            const hangingStream = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new Uint8Array(10));
                },
            });
            await expect(svc.create(hangingStream)).rejects.toThrow(
                /timed out/i,
            );
            expect(readdirSync(svc.baseDir)).toEqual([]);

            // 最大条目数上限
            const e1 = await svc.create(Buffer.from("1"));
            const e2 = await svc.create(Buffer.from("2"));
            await expect(svc.create(Buffer.from("3"))).rejects.toThrow(
                /Maximum temp entries limit/i,
            );

            // 释放一条后可继续创建
            await e1.dispose!();
            const e3 = await svc.create(Buffer.from("3"));
            await e2.dispose!();
            await e3.dispose!();
        } finally {
            await strictApp.stop();
        }
    });

    it("未知文件名与未知路由均 404", async () => {
        const response = await fetch(
            `http://127.0.0.1:${serverPort}/temp/no-such-entry`,
        );
        expect(response.status).toBe(404);
    });

    it("dispose 删除文件并使路由失效", async () => {
        const entry = await temp().create(Buffer.from("dispose-me"));
        expect(existsSync(entry.path)).toBe(true);
        await entry.dispose!();
        expect(existsSync(entry.path)).toBe(false);
        const response = await fetch(entry.url);
        expect(response.status).toBe(404);
    });

    it("maxAge 到期自动清理（真实短定时器）", async () => {
        const shortLived = new App();
        shortLived.baseDir = baseDir;
        shortLived.plugin(server, {
            host: "127.0.0.1",
            port: 0,
        });
        shortLived.plugin(http);
        shortLived.plugin(serverTemp, {
            path: "/temp",
            selfUrl: "http://127.0.0.1",
            maxAge: 30,
        });
        await shortLived.start();
        const service = shortLived["server.temp"];
        const entry = await service.create(Buffer.from("short-lived"));
        expect(existsSync(entry.path)).toBe(true);
        // maxAge 30ms + 定时器触发后的异步 rm，让渡足够时间
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(existsSync(entry.path)).toBe(false);
        expect(service.entries[entry.url.split("/").pop()!]).toBeUndefined();
        await shortLived.stop();
    });
});
