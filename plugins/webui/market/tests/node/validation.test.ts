// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HTTP } from "@koishi-ce/koishi";
import { writeManifest } from "../../src/node/installer/manifest.ts";
import { fetchVersions } from "../../src/node/installer/versions.ts";
import {
    assertHttpEndpoint,
    assertValidDependencySpec,
    assertValidPackageName,
    isValidDependencySpec,
    isValidPackageName,
} from "../../src/node/validation.ts";

describe("market 服务端包名校验", () => {
    it("放行合法 unscoped 与 scoped npm 包名", () => {
        for (const name of [
            "koishi",
            "koishi-plugin-demo",
            "@koishi-ce/plugin-market",
            "@scope/pkg.name_1-2~3",
        ]) {
            expect(isValidPackageName(name)).toBe(true);
            expect(() => assertValidPackageName(name)).not.toThrow();
        }
    });

    it("拒绝路径穿越、前导斜杠、空白与原型污染键名", () => {
        for (const name of [
            "",
            "/etc/passwd",
            "../secret",
            "foo/../bar",
            "@scope/../bar",
            "foo bar",
            "foo\tbar",
            "__proto__",
            "constructor",
            "prototype",
            "http://evil.com/pkg",
            "UpperCasePkg",
        ]) {
            expect(isValidPackageName(name)).toBe(false);
            expect(() => assertValidPackageName(name)).toThrow();
        }
    });
});

describe("market 服务端依赖 spec 校验", () => {
    it("放行合法 semver 版本、范围与 dist-tag", () => {
        for (const spec of [
            "1.2.3",
            "^1.0.0",
            "~2.3.4",
            ">=1.0.0 <2.0.0",
            "1.0.0-alpha.1",
            "*",
            "latest",
            "next",
            "beta-1",
        ]) {
            expect(isValidDependencySpec(spec)).toBe(true);
            expect(() =>
                assertValidDependencySpec("koishi-plugin-demo", spec),
            ).not.toThrow();
        }
    });

    it("拒绝外部协议与路径型 spec", () => {
        for (const spec of [
            "",
            "file:../evil",
            "file:///etc/passwd",
            "git+https://github.com/evil/repo.git",
            "https://evil.com/pkg.tgz",
            "http://evil.com/pkg.tgz",
            "npm:evil@1.0.0",
            "workspace:*",
            "../local-pkg",
        ]) {
            expect(isValidDependencySpec(spec)).toBe(false);
            expect(() =>
                assertValidDependencySpec("koishi-plugin-demo", spec),
            ).toThrow();
        }
    });
});

describe("market 服务端 endpoint 协议校验", () => {
    it("放行 http: / https: 及空值", () => {
        expect(
            assertHttpEndpoint(undefined, "registry.endpoint"),
        ).toBeUndefined();
        expect(
            assertHttpEndpoint(
                "https://registry.npmjs.org",
                "registry.endpoint",
            ),
        ).toBe("https://registry.npmjs.org/");
        expect(
            assertHttpEndpoint("http://127.0.0.1:4873", "registry.endpoint"),
        ).toBe("http://127.0.0.1:4873/");
    });

    it("拒绝 file: / ftp: / javascript: 等非 http(s) 协议", () => {
        for (const endpoint of [
            "file:///etc/passwd",
            "ftp://example.com/index.json",
            "javascript:alert(1)",
            "not-a-url",
        ]) {
            expect(() =>
                assertHttpEndpoint(endpoint, "search.endpoint"),
            ).toThrow();
        }
    });
});

describe("fetchVersions 与 writeManifest 集成校验", () => {
    let tempDir: string;

    beforeAll(() => {
        tempDir = mkdtempSync(join(tmpdir(), "market-sec-"));
        writeFileSync(
            join(tempDir, "package.json"),
            JSON.stringify(
                {
                    name: "test-app",
                    dependencies: {
                        koishi: "workspace:*",
                        "koishi-shim-alias":
                            "npm:@koishi-ce/koishi-shim@^4.18.11",
                    },
                },
                null,
                "\t",
            ),
        );
    });

    afterAll(() => {
        rmSync(tempDir, { recursive: true, force: true });
    });

    it("fetchVersions 在发起 HTTP 请求前拒绝非法包名", async () => {
        let called = false;
        const fakeHttp = {
            get: async () => {
                called = true;
                return {};
            },
        } as unknown as HTTP;

        await expect(fetchVersions(fakeHttp, "../internal")).rejects.toThrow(
            "Invalid package name",
        );
        expect(called).toBe(false);
    });

    it("writeManifest 拒绝原型污染键与危险协议 spec，且保留既有护栏项", async () => {
        const protoPayload = JSON.parse('{"__proto__":"1.0.0"}') as Record<
            string,
            string
        >;
        await expect(writeManifest(tempDir, protoPayload)).rejects.toThrow(
            "Invalid package name",
        );

        await expect(
            writeManifest(tempDir, { constructor: "1.0.0" }),
        ).rejects.toThrow("Invalid package name");

        await expect(
            writeManifest(tempDir, {
                "koishi-plugin-evil": "file:../evil",
            }),
        ).rejects.toThrow("Invalid version spec");

        await expect(
            writeManifest(tempDir, {
                "koishi-plugin-evil": "git+https://evil.com/a.git",
            }),
        ).rejects.toThrow("Invalid version spec");

        const manifest = await writeManifest(tempDir, {
            koishi: "4.18.0",
            "koishi-shim-alias": null,
            "koishi-plugin-ok": "^1.2.3",
        });
        expect(manifest.dependencies["koishi"]).toBe("workspace:*");
        expect(manifest.dependencies["koishi-shim-alias"]).toBe(
            "npm:@koishi-ce/koishi-shim@^4.18.11",
        );
        expect(manifest.dependencies["koishi-plugin-ok"]).toBe("^1.2.3");
    });
});
