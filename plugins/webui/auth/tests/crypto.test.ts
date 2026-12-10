// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { describe, expect, it } from "bun:test";
import { pbkdf2Sync } from "node:crypto";
import { toHash, verifyPassword } from "../src/crypto.ts";

describe("密码哈希", () => {
    it("异步生成带随机盐的哈希，并可校验正确和错误的密码", async () => {
        const password = "测试密码";
        const pending = toHash(password);
        expect(pending).toBeInstanceOf(Promise);
        const stored = await pending;
        expect(stored).toMatch(/^pbkdf2\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
        expect(await toHash(password)).not.toBe(stored);
        const verified = verifyPassword(password, stored);
        expect(verified).toBeInstanceOf(Promise);
        expect(await verified).toBe(true);
        expect(await verifyPassword("密码错误", stored)).toBe(false);
    });

    it("兼容此前同步实现写入的 PBKDF2 记录", async () => {
        const salt = Buffer.alloc(16, 0x42);
        const dk = pbkdf2Sync("原有密码", salt, 600_000, 32, "sha256");
        const stored = `pbkdf2$600000$${salt.toString("hex")}$${dk.toString("hex")}`;
        expect(await verifyPassword("原有密码", stored)).toBe(true);
    });

    it("拒绝超出范围的迭代次数和畸形哈希", async () => {
        const salt = "42".repeat(16);
        const dk = "00".repeat(32);
        for (const rounds of ["0", "-1", "1.5", "1e3", "NaN", "2147483648"]) {
            expect(
                await verifyPassword("密码", `pbkdf2$${rounds}$${salt}$${dk}`),
            ).toBe(false);
        }
        expect(await verifyPassword("密码", `pbkdf2$600000$${salt}$zz`)).toBe(
            false,
        );
    });
});
