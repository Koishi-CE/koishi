// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App, Logger } from "@koishi-ce/koishi";
import http from "@koishi-ce/plugin-http";
import server from "@koishi-ce/plugin-server";
import LocalAssets, { createUploadSignature } from "../src/index.ts";

/** 最小合法 1x1 透明 PNG 字节（供魔数探测为 image/png） */
const SAMPLE_PNG = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
    "hex",
);

/** 探测空闲端口 */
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

/** 构造带签名的 POST 上传查询串 */
function buildSignedPostUrl(
    baseEndpoint: string,
    secret: string,
    params: {
        url: string;
        file?: string;
        salt: string;
        ts: string;
        overrideUrl?: string;
        overrideFile?: string;
        overrideSign?: string;
    },
): string {
    const sign =
        params.overrideSign ??
        createUploadSignature(secret, {
            url: params.url,
            file: params.file ?? "",
            salt: params.salt,
            ts: params.ts,
        });
    const query = new URLSearchParams({
        url: params.overrideUrl ?? params.url,
        salt: params.salt,
        ts: params.ts,
        sign,
    });
    if (params.overrideFile !== undefined || params.file !== undefined) {
        query.set("file", params.overrideFile ?? params.file ?? "");
    }
    return `${baseEndpoint}?${query.toString()}`;
}

describe("assets-local 安全加固测试", () => {
    const baseDir = mkdtempSync(join(tmpdir(), "assets-local-"));
    let upstreamServer: ReturnType<typeof Bun.serve>;
    let upstreamBaseUrl = "";

    beforeAll(() => {
        (Logger.levels as Record<string, number>)["server"] = 1;
        (Logger.levels as Record<string, number>)["assets"] = 1;

        // 本地模拟上游源站：提供 PNG、SVG、HTML、纯文本、超限体与 SSRF 重定向
        upstreamServer = Bun.serve({
            port: 0,
            fetch(req) {
                const { pathname } = new URL(req.url);
                if (pathname === "/sample.png") {
                    return new Response(SAMPLE_PNG, {
                        headers: { "content-type": "image/png" },
                    });
                }
                if (pathname === "/xss.svg") {
                    return new Response(
                        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
                        {
                            headers: { "content-type": "image/svg+xml" },
                        },
                    );
                }
                if (pathname === "/xss.html") {
                    return new Response(
                        "<!doctype html><html><body><script>alert(1)</script></body></html>",
                        { headers: { "content-type": "text/html" } },
                    );
                }
                if (pathname === "/plain.txt") {
                    return new Response("hello plain text", {
                        headers: { "content-type": "text/plain" },
                    });
                }
                if (pathname === "/large-cl") {
                    return new Response(Buffer.alloc(4096, 0x41), {
                        headers: { "content-length": "4096" },
                    });
                }
                if (pathname === "/large-chunked") {
                    const stream = new ReadableStream({
                        start(controller) {
                            controller.enqueue(new Uint8Array(1024).fill(0x42));
                            controller.enqueue(new Uint8Array(1024).fill(0x43));
                            controller.close();
                        },
                    });
                    return new Response(stream);
                }
                if (pathname === "/redirect-metadata") {
                    return Response.redirect(
                        "http://169.254.169.254/latest/meta-data/",
                        302,
                    );
                }
                return new Response("not found", { status: 404 });
            },
        });
        upstreamBaseUrl = `http://127.0.0.1:${upstreamServer.port}`;
    });

    afterAll(() => {
        upstreamServer.stop(true);
        rmSync(baseDir, { recursive: true, force: true });
    });

    it("未配置 secret 时拒绝所有 POST 上传请求（返回 403）", async () => {
        const port = await getFreePort();
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "no-secret-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
        });
        await app.start();
        try {
            const res = await fetch(
                `http://127.0.0.1:${port}/files?url=${encodeURIComponent(`${upstreamBaseUrl}/sample.png`)}`,
                { method: "POST" },
            );
            expect(res.status).toBe(403);
        } finally {
            await app.stop();
        }
    });

    it("HMAC-SHA256 验签：正常上传成功、篡改 url/file 失败、过期 ts 失败、重放 salt 拒绝", async () => {
        const port = await getFreePort();
        const secret = "super-secret-test-key";
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "hmac-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
            secret,
            allowPrivateNetwork: true,
        });
        await app.start();
        const endpoint = `http://127.0.0.1:${port}/files`;
        try {
            // 1. 缺少必要参数 -> 400
            const missingParams = await fetch(
                `${endpoint}?url=${encodeURIComponent(`${upstreamBaseUrl}/sample.png`)}`,
                { method: "POST" },
            );
            expect(missingParams.status).toBe(400);

            // 2. 正常签名上传 -> 200 并返回可访问 URL
            const nowTs = String(Date.now());
            const validReqUrl = buildSignedPostUrl(endpoint, secret, {
                url: `${upstreamBaseUrl}/sample.png`,
                file: "avatar.png",
                salt: "nonce-unique-1",
                ts: nowTs,
            });
            const okRes = await fetch(validReqUrl, {
                method: "POST",
            });
            expect(okRes.status).toBe(200);
            const uploadedUrl = await okRes.text();
            expect(uploadedUrl).toStartWith(`${endpoint}/`);

            // 3. 相同 salt 重放 -> 403
            const replayRes = await fetch(validReqUrl, {
                method: "POST",
            });
            expect(replayRes.status).toBe(403);

            // 4. 篡改 url -> 403
            const tamperedUrlReq = buildSignedPostUrl(endpoint, secret, {
                url: `${upstreamBaseUrl}/sample.png`,
                file: "avatar.png",
                salt: "nonce-unique-2",
                ts: String(Date.now()),
                overrideUrl: `${upstreamBaseUrl}/plain.txt`,
            });
            const tamperedUrlRes = await fetch(tamperedUrlReq, {
                method: "POST",
            });
            expect(tamperedUrlRes.status).toBe(403);

            // 5. 篡改 file -> 403
            const tamperedFileReq = buildSignedPostUrl(endpoint, secret, {
                url: `${upstreamBaseUrl}/sample.png`,
                file: "avatar.png",
                salt: "nonce-unique-3",
                ts: String(Date.now()),
                overrideFile: "evil.html",
            });
            const tamperedFileRes = await fetch(tamperedFileReq, {
                method: "POST",
            });
            expect(tamperedFileRes.status).toBe(403);

            // 6. 过期时间戳（超过 5 分钟）-> 403
            const expiredReq = buildSignedPostUrl(endpoint, secret, {
                url: `${upstreamBaseUrl}/sample.png`,
                file: "avatar.png",
                salt: "nonce-unique-4",
                ts: String(Date.now() - 6 * 60 * 1000),
            });
            const expiredRes = await fetch(expiredReq, {
                method: "POST",
            });
            expect(expiredRes.status).toBe(403);

            // 7. 未来时间戳（超前超过 5 分钟）-> 403
            const futureReq = buildSignedPostUrl(endpoint, secret, {
                url: `${upstreamBaseUrl}/sample.png`,
                file: "avatar.png",
                salt: "nonce-unique-5",
                ts: String(Date.now() + 6 * 60 * 1000),
            });
            const futureRes = await fetch(futureReq, {
                method: "POST",
            });
            expect(futureRes.status).toBe(403);
        } finally {
            await app.stop();
        }
    });

    it("默认开启 SSRF 防护：拦截环回、私网、云元数据、IPv4-mapped IPv6 与非 HTTP 协议", async () => {
        const port = await getFreePort();
        const secret = "ssrf-test-secret";
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "ssrf-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
            secret,
        });
        await app.start();
        const endpoint = `http://127.0.0.1:${port}/files`;
        try {
            const blockedTargets = [
                `${upstreamBaseUrl}/sample.png`,
                "http://10.0.0.1/secret",
                "http://169.254.169.254/latest/meta-data/",
                "http://[::1]/secret",
                "http://[::ffff:127.0.0.1]/secret",
                "http://[::ffff:169.254.169.254]/latest/meta-data/",
                "file:///etc/passwd",
            ];
            for (let i = 0; i < blockedTargets.length; i++) {
                const target = blockedTargets[i]!;
                const reqUrl = buildSignedPostUrl(endpoint, secret, {
                    url: target,
                    salt: `ssrf-nonce-${i}`,
                    ts: String(Date.now()),
                });
                const res = await fetch(reqUrl, { method: "POST" });
                expect(res.status).toBe(403);
            }
        } finally {
            await app.stop();
        }
    });

    it("静态资源 GET 路由：安全媒体白名单放行，SVG/HTML/未知类型降级为附件下载并附加 nosniff 与 CSP，不存在返回 404", async () => {
        const port = await getFreePort();
        const secret = "xss-test-secret";
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "xss-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
            secret,
            allowPrivateNetwork: true,
        });
        await app.start();
        try {
            // PNG：命中白名单，返回 image/png + 安全头，无 attachment
            const pngUrl = await app.assets.upload(
                `${upstreamBaseUrl}/sample.png`,
                "ok.png",
            );
            const pngRes = await fetch(pngUrl);
            expect(pngRes.status).toBe(200);
            expect(pngRes.headers.get("content-type")).toContain("image/png");
            expect(pngRes.headers.get("x-content-type-options")).toBe(
                "nosniff",
            );
            expect(pngRes.headers.get("content-security-policy")).toBe(
                "sandbox; default-src 'none'",
            );
            expect(pngRes.headers.get("content-disposition")).toBeNull();

            // SVG / HTML / 纯文本：全部强制降级为 application/octet-stream + attachment + nosniff + CSP
            for (const [remotePath, name] of [
                ["/xss.svg", "evil.svg"],
                ["/xss.html", "evil.html"],
                ["/plain.txt", "note.txt"],
            ] as const) {
                const assetUrl = await app.assets.upload(
                    `${upstreamBaseUrl}${remotePath}`,
                    name,
                );
                const res = await fetch(assetUrl);
                expect(res.status).toBe(200);
                expect(res.headers.get("content-type")).toContain(
                    "application/octet-stream",
                );
                expect(res.headers.get("content-disposition")).toBe(
                    "attachment",
                );
                expect(res.headers.get("x-content-type-options")).toBe(
                    "nosniff",
                );
                expect(res.headers.get("content-security-policy")).toBe(
                    "sandbox; default-src 'none'",
                );
            }

            // 不存在的文件返回 404
            const missing = await fetch(
                `http://127.0.0.1:${port}/files/does-not-exist.png`,
            );
            expect(missing.status).toBe(404);
        } finally {
            await app.stop();
        }
    });

    it("单文件体积上限、总容量上限与每分钟速率限制", async () => {
        const port = await getFreePort();
        const secret = "limit-test-secret";
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "limits-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
            secret,
            allowPrivateNetwork: true,
            maxFileSize: 1024,
            maxTotalSize: 200,
            maxUploadsPerMinute: 2,
        });
        await app.start();
        const endpoint = `http://127.0.0.1:${port}/files`;
        try {
            // Content-Length 超出 maxFileSize -> 413
            const clRes = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/large-cl`,
                    salt: "limit-1",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(clRes.status).toBe(413);

            // Chunked 无 Content-Length 超出 maxFileSize -> 413
            const chunkedRes = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/large-chunked`,
                    salt: "limit-2",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(chunkedRes.status).toBe(413);

            // 连续上传 2 次小文件成功（SAMPLE_PNG 为 67 字节，2 次共 134 <= 200）
            const ok1 = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/sample.png`,
                    file: "a.png",
                    salt: "limit-3",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(ok1.status).toBe(200);

            const ok2 = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/sample.png`,
                    file: "b.png",
                    salt: "limit-4",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(ok2.status).toBe(200);

            // 第 3 次命中每分钟速率限制 -> 429
            const rateLimited = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/sample.png`,
                    file: "c.png",
                    salt: "limit-5",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(rateLimited.status).toBe(429);
        } finally {
            await app.stop();
        }
    });

    it("总容量超过 maxTotalSize 时拒绝写入（返回 413）", async () => {
        const port = await getFreePort();
        const secret = "quota-test-secret";
        const app = new App();
        app.baseDir = mkdtempSync(join(baseDir, "quota-"));
        app.plugin(server, { host: "127.0.0.1", port });
        app.plugin(http);
        app.plugin(LocalAssets, {
            path: "/files",
            selfUrl: `http://127.0.0.1:${port}`,
            secret,
            allowPrivateNetwork: true,
            maxFileSize: 1024,
            maxTotalSize: 100,
            maxUploadsPerMinute: 10,
        });
        await app.start();
        const endpoint = `http://127.0.0.1:${port}/files`;
        try {
            const first = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/sample.png`,
                    file: "a.png",
                    salt: "quota-1",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(first.status).toBe(200);

            // 第 2 次 67 + 67 = 134 > 100 -> 413
            const second = await fetch(
                buildSignedPostUrl(endpoint, secret, {
                    url: `${upstreamBaseUrl}/sample.png`,
                    file: "b.png",
                    salt: "quota-2",
                    ts: String(Date.now()),
                }),
                { method: "POST" },
            );
            expect(second.status).toBe(413);
        } finally {
            await app.stop();
        }
    });
});
