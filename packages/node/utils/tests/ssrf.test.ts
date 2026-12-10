// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { describe, expect, it } from "bun:test";
import { assertPublicUrl, isPrivateIp } from "../src/ssrf.ts";

describe("SSRF 公网 IP 与 URL 防护", () => {
    describe("isPrivateIp", () => {
        it("拦截 IPv4 环回、私网、云元数据与保留网段", () => {
            const blocked = [
                "0.0.0.0",
                "0.1.2.3",
                "10.0.0.1",
                "10.255.255.255",
                "100.64.0.1",
                "100.127.255.254",
                "127.0.0.1",
                "127.255.255.254",
                "169.254.169.254",
                "169.254.0.1",
                "172.16.0.1",
                "172.31.255.254",
                "192.168.0.1",
                "192.168.255.254",
                "192.0.2.1",
                "198.18.0.1",
                "198.51.100.1",
                "203.0.113.1",
                "224.0.0.1",
                "240.0.0.1",
                "255.255.255.255",
            ];
            for (const ip of blocked) {
                expect(isPrivateIp(ip)).toBe(true);
            }
        });

        it("拦截 IPv6 环回、ULA、链路本地与 IPv4-mapped 私有地址", () => {
            const blocked = [
                "::",
                "::1",
                "[::1]",
                "fc00::1",
                "fd12:3456::1",
                "fe80::1",
                "fe80::1%eth0",
                "ff02::1",
                "::ffff:127.0.0.1",
                "::ffff:7f00:1",
                "::ffff:10.0.0.1",
                "::ffff:169.254.169.254",
                "::ffff:192.168.1.1",
                "::127.0.0.1",
                "2001:db8::1",
                "2002:7f00:1::1",
                "2002:a9fe:a9fe::1",
                "not-an-ip",
                "",
            ];
            for (const ip of blocked) {
                expect(isPrivateIp(ip)).toBe(true);
            }
        });

        it("放行合法公网 IPv4 / IPv6 与公网 IPv4-mapped 地址", () => {
            const allowed = [
                "1.1.1.1",
                "8.8.8.8",
                "93.184.216.34",
                "172.15.255.255",
                "172.32.0.1",
                "2606:4700:4700::1111",
                "::ffff:8.8.8.8",
                "::ffff:0808:0808",
            ];
            for (const ip of allowed) {
                expect(isPrivateIp(ip)).toBe(false);
            }
        });
    });

    describe("assertPublicUrl", () => {
        it("仅允许 http 与 https 协议", async () => {
            await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow(
                /protocol/i,
            );
            await expect(
                assertPublicUrl("ftp://example.com/a.png"),
            ).rejects.toThrow(/protocol/i);
            await expect(
                assertPublicUrl("gopher://127.0.0.1:6379/_INFO"),
            ).rejects.toThrow(/protocol/i);
            await expect(
                assertPublicUrl("data:text/html,<script>alert(1)</script>"),
            ).rejects.toThrow(/protocol/i);
        });

        it("拦截私网/环回/云元数据/IPv4-mapped IPv6 字面量", async () => {
            const blockedUrls = [
                "http://localhost/test",
                "http://sub.localhost/test",
                "http://127.0.0.1/test",
                "http://10.0.0.1/test",
                "http://172.16.0.1/test",
                "http://192.168.1.1/test",
                "http://169.254.169.254/latest/meta-data/",
                "http://0.0.0.0/test",
                "http://[::1]/test",
                "http://[::ffff:127.0.0.1]/test",
                "http://[::ffff:169.254.169.254]/test",
                "http://[fe80::1]/test",
                "http://[fc00::1]/test",
            ];
            for (const url of blockedUrls) {
                await expect(assertPublicUrl(url)).rejects.toThrow();
            }
        });

        it("DNS 解析返回任意私网 IP 时拒绝，全部公网时放行", async () => {
            await expect(
                assertPublicUrl("https://rebind.example/img.png", {
                    lookup: async () => [
                        { address: "93.184.216.34", family: 4 },
                        { address: "127.0.0.1", family: 4 },
                    ],
                }),
            ).rejects.toThrow(/Blocked private IP/);

            await expect(
                assertPublicUrl("https://meta.example/img.png", {
                    lookup: async () => [
                        {
                            address: "::ffff:169.254.169.254",
                            family: 6,
                        },
                    ],
                }),
            ).rejects.toThrow(/Blocked private IP/);

            const parsed = await assertPublicUrl(
                "https://public.example/img.png",
                {
                    lookup: async () => [
                        { address: "93.184.216.34", family: 4 },
                    ],
                },
            );
            expect(parsed.hostname).toBe("public.example");
        });

        it("allowPrivateNetwork 为 true 时允许私网 http(s) 但仍拒绝非 http 协议", async () => {
            const ok = await assertPublicUrl("http://127.0.0.1:8080/a", {
                allowPrivateNetwork: true,
            });
            expect(ok.hostname).toBe("127.0.0.1");

            await expect(
                assertPublicUrl("file:///etc/passwd", {
                    allowPrivateNetwork: true,
                }),
            ).rejects.toThrow(/protocol/i);
        });
    });
});
