// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { App, Logger, type Plugin, Time } from "@koishi-ce/koishi";
import auth, { randomId } from "@koishi-ce/plugin-auth";
import NodeConsole from "@koishi-ce/plugin-console";
import { SQLiteDriver } from "@koishi-ce/plugin-database-sqlite";
import Server from "@koishi-ce/plugin-server";
import { hashToken } from "../src/session-cookie.ts";

async function cleanDatabase(dir: string) {
    // Windows 可能延迟释放 SQLite 文件句柄。
    for (let attempt = 0; ; attempt++) {
        try {
            await rm(dir, { recursive: true, force: true });
            return;
        } catch (error) {
            if (attempt === 9) throw error;
            await Bun.sleep(100);
        }
    }
}

it("SQLite 升级清除多条明文会话，重启保留新会话并移除旧列", async () => {
    const dir = await mkdtemp(join(tmpdir(), "koishi-token-migration-"));
    const path = join(dir, "migration.db");
    const db = new DatabaseSync(path);
    db.exec(`
		CREATE TABLE token (
			inc INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER, type TEXT,
			token TEXT UNIQUE, expiredAt INTEGER, createdAt INTEGER, lastUsedAt INTEGER,
			userAgent TEXT, address TEXT
		)
	`);
    const expire = Date.now() + 60_000;
    db.prepare(
        "INSERT INTO token (id, type, token, expiredAt) VALUES (0, 'password', ?, ?)",
    ).run(randomId(), expire);
    db.prepare(
        "INSERT INTO token (id, type, token, expiredAt) VALUES (0, 'platform', ?, ?)",
    ).run(randomId(), expire);
    db.close();

    function createApp() {
        const app = new App();
        app.plugin(SQLiteDriver, { path });
        app.plugin(Server, { host: "127.0.0.1", port: 0 });
        app.plugin(NodeConsole as unknown as Plugin.Constructor<typeof app>, {
            devMode: false,
            open: false,
        });
        app.plugin(auth, {
            admin: { enabled: false },
            authTokenExpire: Time.week,
            loginTokenExpire: 10 * Time.minute,
        });
        return app;
    }

    const tokenHash = hashToken(randomId());
    const levels = Logger.levels as Record<string, number>;
    levels["sqlite"] = 1;
    levels["server"] = 1;
    levels["console"] = 1;
    levels["auth"] = 1;
    try {
        const first = createApp();
        try {
            await first.start();
            expect(await first.database.get("token", {})).toEqual([]);
            await first.database.create("token", {
                id: 0,
                tokenHash,
                expiredAt: expire,
            });
        } finally {
            await first.stop();
        }
        const second = createApp();
        try {
            await second.start();
            expect(
                await second.database.get("token", {}, ["tokenHash"]),
            ).toEqual([{ tokenHash }]);
        } finally {
            await second.stop();
        }
        const migrated = new DatabaseSync(path, {
            readOnly: true,
        });
        try {
            const columns = migrated.prepare("PRAGMA table_info(token)").all();
            expect(columns.map(({ name }) => name)).toContain("tokenHash");
            expect(columns.map(({ name }) => name)).not.toContain("token");
        } finally {
            migrated.close();
        }
    } finally {
        delete levels["sqlite"];
        delete levels["server"];
        delete levels["console"];
        delete levels["auth"];
        await cleanDatabase(dir);
    }
});
