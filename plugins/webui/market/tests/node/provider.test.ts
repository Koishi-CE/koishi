// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RemotePackage } from "@koishi-ce/registry";
import {
    App,
    app,
    http,
    itQuiet,
    registryData,
    registryServer,
    setSearchResponse,
    startApp,
    stopApp,
    tmp,
} from "./helpers.ts";

const { default: Installer } = await import(
    "../../src/node/installer/index.ts"
);

beforeAll(startApp);
afterAll(stopApp);

describe("market 插件", () => {
    it("注册三个数据服务与浏览器监听器", () => {
        const options = { authority: 4 };
        for (const name of ["market", "dependencies", "registry"] as const) {
            expect(app.console.services[name]?.options).toMatchObject(options);
            expect(
                app.console.services[name]?.options.requireAuth,
            ).toBeUndefined();
        }
        for (const name of [
            "market/install",
            "market/registry",
            "market/refresh",
        ]) {
            expect(app.console.listeners[name]).toMatchObject(options);
            expect(app.console.listeners[name]?.requireAuth).toBeUndefined();
        }
    });

    it("resolveName 解析插件短名的候选全名", () => {
        const installer = app.installer;
        expect(installer.resolveName("@koishijs/plugin-echo")).toEqual([
            "@koishijs/plugin-echo",
        ]);
        expect(installer.resolveName("koishi-plugin-echo")).toEqual([
            "koishi-plugin-echo",
        ]);
        expect(installer.resolveName("@scope/echo")).toEqual([
            "@scope/koishi-plugin-echo",
        ]);
        expect(installer.resolveName("echo")).toEqual([
            "@koishijs/plugin-echo",
            "koishi-plugin-echo",
        ]);
    });

    it("getDeps 汇总本地依赖并带出远端最新版", async () => {
        const deps = await app.installer.getDeps();
        // 语义化区间去除前缀符号
        expect(deps["koishi-plugin-demo"]?.request).toBe("1.0.0");
        // 远端最新版（本地 registry 预置 2.0.0）
        expect(deps["koishi-plugin-demo"]?.latest).toBe("2.0.0");
        // 非法 semver 标记 invalid
        expect(deps["bad-range"]?.invalid).toBe(true);
    });

    itQuiet("findVersion 返回首个存在的候选包版本", async () => {
        const found = await app.installer.findVersion([
            "@koishijs/plugin-none",
            "koishi-plugin-demo",
        ]);
        expect(found).toEqual({
            "koishi-plugin-demo": "2.0.0",
        });
        // 全部不存在时返回 undefined
        expect(
            await app.installer.findVersion(["@koishijs/plugin-none"]),
        ).toBeUndefined();
    });

    itQuiet("getPackage 拉取失败时回退为空表", async () => {
        const versions = await app.installer.getPackage(
            "koishi-plugin-missing",
        );
        expect(versions).toEqual({});
    });

    it("setPackage 写入缓存并触发节流广播", async () => {
        app.installer.setPackage("koishi-plugin-demo", [
            {
                version: "3.0.0",
                peerDependencies: { koishi: "^4.17.0" },
                // RemotePackage 的其余元数据字段与本断言无关，最小载荷经 unknown 二段式断言
            } as unknown as RemotePackage,
        ]);
        expect(
            Object.keys(app.installer.fullCache["koishi-plugin-demo"] ?? {}),
        ).toEqual(["3.0.0"]);
        // 等待节流窗口
        await new Promise((resolve) => setTimeout(resolve, 600));
    });
});

describe("registry 配置探测", () => {
    it("无显式 endpoint 时按 npmrc / 环境变量探测", async () => {
        // 环境变量优先：npm_config_registry 指向本地服务
        process.env["npm_config_registry"] =
            `http://127.0.0.1:${registryServer.port}/`;
        const app2 = new App();
        app2.plugin(http);
        app2.plugin(Installer, {});
        await app2.start();
        expect(app2.installer.endpoint).toBe(
            `http://127.0.0.1:${registryServer.port}/`,
        );
        await app2.stop();

        // 环境变量缺失时回落到项目 .npmrc（含不合法行与合法 registry 行）
        delete process.env["npm_config_registry"];
        writeFileSync(
            join(tmp, ".npmrc"),
            "not-a-registry-line\nregistry=http://registry.example.npm/\n",
        );
        const app3 = new App();
        app3.plugin(http);
        app3.plugin(Installer, {});
        await app3.start();
        expect(app3.installer.endpoint).toBe("http://registry.example.npm/");
        await app3.stop();
        rmSync(join(tmp, ".npmrc"), { force: true });
    });
});

describe("MarketProvider 市场数据服务", () => {
    it("collect 经搜索接口收集并逐包分析填充缓存", async () => {
        const svc = app.get("console.services.market");
        expect(svc).toBeDefined();
        // 提供搜索结果：一个插件条目 + 一个被忽略条目
        setSearchResponse({
            objects: [
                {
                    package: {
                        name: "koishi-plugin-demo",
                        version: "1.0.0",
                        date: "2024-01-01T00:00:00Z",
                        keywords: ["koishi", "plugin", "Tool"],
                    },
                },
                {
                    package: {
                        name: "not-a-plugin",
                        date: "2024-01-01T00:00:00Z",
                    },
                },
            ],
            total: 1,
        });
        // start(true) 强制刷新市场数据（重新 collect）
        await svc?.start(true);
        // 等待节流窗口与逐包分析完成
        await new Promise((resolve) => setTimeout(resolve, 700));
        const payload = await svc?.get();
        expect(payload).toBeDefined();
        // 非 plugin 条目被剔除，只保留 demo
        expect(Object.keys(payload?.data ?? {})).toEqual([
            "koishi-plugin-demo",
        ]);
        expect(payload?.total).toBe(1);
        expect(payload?.failed).toBe(0);
        expect(payload?.registry).toBe(
            `http://127.0.0.1:${registryServer.port}/`,
        );
    });

    it("依赖服务两拍推送:快照先行、元数据完成后填充", async () => {
        const service = app.get("console.services.dependencies");
        expect(service).toBeDefined();
        const first = await service?.get();
        // 第一拍:本地快照先行,元数据尚在拉取
        expect(first?.["koishi-plugin-demo"]?.request).toBeTruthy();
        // 等元数据拉取完成(本地 registry 桩,秒级内):条目就地填充
        await new Promise((resolve) => setTimeout(resolve, 800));
        expect(first?.["koishi-plugin-demo"]?.latest).toBe("2.0.0");
        expect(first?.["koishi-plugin-demo"]?.fetching).toBeUndefined();
        // 第二拍 get() 复用上一轮结果,不再拉取
        const second = await service?.get();
        expect(second?.["koishi-plugin-demo"]?.latest).toBe("2.0.0");

        const registry = await app.get("console.services.registry")?.get();
        expect(Object.keys(registry?.["koishi-plugin-demo"] ?? {})).toContain(
            "2.0.0",
        );
    });

    itQuiet(
        "registry 无此包的条目两拍后标记 not-found 负缓存",
        async () => {
            // 向宿主清单添加一个 registry 桩里不存在的依赖
            const manifestPath = join(tmp, "package.json");
            const manifest = JSON.parse(
                await Bun.file(manifestPath).text(),
            ) as {
                dependencies: Record<string, string>;
            };
            manifest.dependencies["koishi-plugin-ghost"] = "^1.0.0";
            await Bun.write(manifestPath, JSON.stringify(manifest, null, "\t"));
            try {
                const service = app.get("console.services.dependencies");
                const snapshot = await service?.get();
                expect(snapshot?.["koishi-plugin-ghost"]?.request).toBe(
                    "1.0.0",
                );
                await new Promise((resolve) => setTimeout(resolve, 800));
                expect(snapshot?.["koishi-plugin-ghost"]?.error).toBe(
                    "not-found",
                );
                // 404 负缓存:重建快照仍标记 not-found 且不再拉取
                const again = await service?.get();
                expect(again?.["koishi-plugin-ghost"]?.error).toBe("not-found");
                expect(
                    again?.["koishi-plugin-ghost"]?.fetching,
                ).toBeUndefined();
            } finally {
                delete manifest.dependencies["koishi-plugin-ghost"];
                await Bun.write(
                    manifestPath,
                    JSON.stringify(manifest, null, "\t"),
                );
            }
        },
        15000,
    );

    itQuiet(
        "unpublish 骨架包(200 无 versions)按 not-found 负缓存",
        async () => {
            // npm unpublish 后的 packument 是 200 骨架(仅剩元键,
            // 无 versions 字段),fetchVersions 须归一化为空表而非抛
            // TypeError(实测样本: koishi-plugin-feature-tester)
            registryData["koishi-plugin-unpublished"] = {
                name: "koishi-plugin-unpublished",
                time: {},
            };
            const manifestPath = join(tmp, "package.json");
            const manifest = JSON.parse(
                await Bun.file(manifestPath).text(),
            ) as {
                dependencies: Record<string, string>;
            };
            manifest.dependencies["koishi-plugin-unpublished"] = "^1.0.0";
            await Bun.write(manifestPath, JSON.stringify(manifest, null, "\t"));
            try {
                const service = app.get("console.services.dependencies");
                const snapshot = await service?.get();
                expect(snapshot?.["koishi-plugin-unpublished"]?.request).toBe(
                    "1.0.0",
                );
                await new Promise((resolve) => setTimeout(resolve, 800));
                // 空版本表归类 not-found(与 404 同口径)而非 network
                expect(snapshot?.["koishi-plugin-unpublished"]?.error).toBe(
                    "not-found",
                );
                expect(
                    app.installer.pkgErrors["koishi-plugin-unpublished"]
                        ?.notFound,
                ).toBe(true);
                // 驻留负缓存:重建快照仍标记 not-found 且不再拉取
                const again = await service?.get();
                expect(again?.["koishi-plugin-unpublished"]?.error).toBe(
                    "not-found",
                );
                expect(
                    again?.["koishi-plugin-unpublished"]?.fetching,
                ).toBeUndefined();
            } finally {
                delete manifest.dependencies["koishi-plugin-unpublished"];
                delete registryData["koishi-plugin-unpublished"];
                await Bun.write(
                    manifestPath,
                    JSON.stringify(manifest, null, "\t"),
                );
            }
        },
        15000,
    );

    itQuiet("搜索接口失败时 get 返回空数据与错误标记", async () => {
        const svc = app.get("console.services.market");
        setSearchResponse(null);
        // 强制重扫：collect 失败置 _error，get 返回空 payload
        await svc?.start(true);
        const payload = await svc?.get();
        expect(payload).toEqual({
            data: {},
            failed: 0,
            total: 0,
            progress: 0,
        });
        setSearchResponse({
            objects: [],
            total: 0,
        });
    });

    it("控制台连接事件在数据过期时触发刷新", async () => {
        const svc = app.get("console.services.market");
        expect(svc).toBeDefined();
        // 伪造一个在线客户端，使连接事件通过在线检查（broadcast 需可用的 socket）
        const fakeClient = {
            id: "conn-1",
            socket: { send() {} },
        };
        (app.console.clients as Record<string, unknown>)["conn-1"] = fakeClient;
        // 刚刷新过：12 小时窗口内直接返回，不重新收集
        const timestamp = svc?.["_timestamp" as keyof typeof svc] as number;
        // console/connection 载荷声明为 Client，桩对象仅含在线检查所需的最小面，类型层断言穿透
        app.emit("console/connection", fakeClient as never);
        expect(svc?.["_timestamp" as keyof typeof svc] as number).toBe(
            timestamp,
        );
        // 将时间戳回拨到窗口外，未启用 auth 时连接事件直接触发 start（异步监听，稍等）
        (svc as Record<string, unknown>)["_timestamp"] = 0;
        app.emit("console/connection", fakeClient as never);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(
            (svc as Record<string, unknown>)["_timestamp"] as number,
        ).toBeGreaterThan(0);
        delete app.console.clients["conn-1"];
    });
});
