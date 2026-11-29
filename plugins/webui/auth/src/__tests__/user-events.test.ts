// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import {
	afterAll,
	beforeAll,
	describe,
	expect,
	it,
} from "bun:test";
import {
	aliceId,
	app,
	bobId,
	loginAdmin,
	service,
	startApp,
	stopApp,
	TestClient,
	tick,
} from "./helpers.ts";

beforeAll(startApp);
afterAll(stopApp);

describe("@koishi-ce/plugin-auth", () => {
	describe("用户管理事件", () => {
		it("user/delete-token 删除指定会话", async () => {
			const anonymous = new TestClient(service());
			expect(
				(await anonymous.call("user/delete-token", [1]))
					.error,
			).toContain("请先登录");
			anonymous.close();

			const admin = await loginAdmin();
			const [row] = await app.database.get("token", {
				token: admin.client.auth!.token,
			});
			const bad = await admin.call(
				"user/delete-token",
				[99999],
			);
			expect(bad.error).toContain("令牌不存在");

			const ok = await admin.call("user/delete-token", [
				row?.inc,
			]);
			expect(ok.error).toBeUndefined();
			const [removed] = await app.database.get("token", {
				inc: row!.inc,
			});
			expect(removed).toBeUndefined();
			expect(admin.client.auth).toBeUndefined();
			expect(admin.lastUserData()).toBeNull();
			admin.close();
		});

		it("删除其他设备的令牌时立即注销使用该令牌的连接", async () => {
			const admin = await loginAdmin();
			const other = await loginAdmin();
			const token = other.client.auth!.token;
			const tab = new TestClient(service());
			expect(
				(await tab.call("login/token", [0, token])).error,
			).toBeUndefined();
			const [row] = await app.database.get("token", {
				token,
			});
			expect(
				(await admin.call("user/delete-token", [row?.inc]))
					.error,
			).toBeUndefined();

			expect(admin.client.auth?.id).toBe(0);
			expect(other.client.auth).toBeUndefined();
			expect(tab.client.auth).toBeUndefined();
			expect(other.lastUserData()).toBeNull();
			expect(tab.lastUserData()).toBeNull();
			expect(
				(await tab.call("login/token", [0, token])).error,
			).toContain("令牌已失效");
			for (const client of [admin, other, tab])
				client.close();
		});

		it("user/logout 删除当前令牌并清除登录态", async () => {
			const admin = await loginAdmin();
			const token = admin.client.auth?.token;
			const response = await admin.call("user/logout", []);
			expect(response.error).toBeUndefined();
			// 令牌已被删除，其它设备无法再用它续期（loginAdmin 成功后令牌必存在）
			const [row] = await app.database.get("token", {
				token: token!,
			});
			expect(row).toBeUndefined();
			expect(admin.client.auth).toBeUndefined();
			expect(admin.lastUserData()).toBeNull();
			admin.close();
		});

		it("setAuth 对匿名客户端下发 null（登出数据通道）", async () => {
			const anonymous = new TestClient(service());
			await app.auth.setAuth(anonymous.client);
			await tick();
			expect(anonymous.lastUserData()).toBeNull();
			anonymous.close();
		});

		it("清除会话后丢弃正在读取的旧登录态", async () => {
			const admin = await loginAdmin();
			const refresh = app.auth.setAuth(admin.client);
			await app.auth.setAuth(admin.client, null);
			await refresh;
			expect(admin.lastUserData()).toBeNull();
			admin.close();
		});

		it("user/update 修改资料（密码加哈希、配置透传）", async () => {
			const anonymous = new TestClient(service());
			expect(
				(
					await anonymous.call("user/update", [
						{ name: "x" },
					])
				).error,
			).toContain("请先登录");
			anonymous.close();

			const admin = await loginAdmin();
			const other = await loginAdmin();
			const oldToken = other.client.auth!.token;
			const kept = admin.client.auth!.token;
			const response = await admin.call("user/update", [
				{
					name: "renamed",
					password: "new-pass",
					config: { theme: "dark" },
				},
			]);
			expect(response.error).toBeUndefined();
			// passive 更新：本地登录态同步但不推送数据
			expect(admin.client.auth?.name).toBe("renamed");
			expect(admin.client.auth?.config).toEqual({
				theme: "dark",
			});
			expect(admin.client.auth).not.toHaveProperty(
				"password",
			);
			const [row] = await app.database.get("user", {
				id: 0,
			});
			expect(row?.name).toBe("renamed");
			expect(row?.password?.startsWith("pbkdf2$")).toBe(
				true,
			);
			expect(row?.config).toEqual({ theme: "dark" });
			expect(admin.client.auth?.token).toBe(kept);
			expect(other.client.auth).toBeUndefined();
			expect(other.lastUserData()).toBeNull();
			expect(
				await app.database.get("token", { id: 0 }, [
					"token",
				]),
			).toEqual([{ token: kept }]);
			expect(
				(await other.call("login/token", [0, oldToken]))
					.error,
			).toContain("令牌已失效");
			admin.close();
			other.close();
		});

		it("user/update 拒绝畸形资料并过滤受保护字段", async () => {
			const client = new TestClient(service());
			const grant = await client.call("login/platform", [
				"mock",
				"111",
			]);
			const { token } = grant.value as { token: string };
			await app.mock.client("111").receive(token);
			expect(client.client.auth).toMatchObject({
				id: aliceId,
				authority: 2,
			});
			const [original] = await app.database.get(
				"user",
				aliceId,
			);
			if (!original) throw new Error("缺少测试账户。");

			for (const value of [null, [], "资料"]) {
				expect(
					(await client.call("user/update", [value])).error,
				).toContain("资料必须是普通对象");
			}
			expect(
				(
					await client.call("user/update", [
						{
							id: bobId,
							authority: 5,
							password: "",
							name: 3,
							config: false,
						},
					])
				).error,
			).toContain("没有可更新的资料字段");
			expect(
				await app.database.get("user", aliceId),
			).toEqual([original]);

			expect(
				(
					await client.call("user/update", [
						{
							name: "Alice",
							config: null,
							id: bobId,
							authority: 5,
						},
					])
				).error,
			).toBeUndefined();
			expect(
				await app.database.get("user", aliceId),
			).toEqual([
				{ ...original, name: "Alice", config: null },
			]);
			expect(client.client.auth).toMatchObject({
				id: aliceId,
				authority: 2,
				name: "Alice",
				config: null,
			});
			client.close();
		});

		it("user/unbind 解绑平台账号的三种分支", async () => {
			const anonymous = new TestClient(service());
			expect(
				(
					await anonymous.call("user/unbind", [
						"mock",
						"111",
					])
				).error,
			).toContain("请先登录");
			anonymous.close();

			// 以 alice 身份登录
			const alice = new TestClient(service());
			const grant = await alice.call("login/platform", [
				"mock",
				"111",
			]);
			const code = (grant.value as { token: string }).token;
			await app.mock.client("111").receive(code);
			await tick();
			expect(alice.client.auth?.id).toBe(aliceId);

			// 绑定不存在
			expect(
				(await alice.call("user/unbind", ["mock", "000"]))
					.error,
			).toContain("绑定不存在");

			// 仅剩一个自绑定（主账号）：拒绝解绑
			expect(
				(await alice.call("user/unbind", ["mock", "111"]))
					.error,
			).toContain("无法解除绑定");

			// 追加第二个自绑定后可解绑
			await app.database.create("binding", {
				aid: aliceId,
				bid: aliceId,
				platform: "mock",
				pid: "333",
			});
			expect(
				(await alice.call("user/unbind", ["mock", "333"]))
					.error,
			).toBeUndefined();
			const [gone] = await app.database.get("binding", {
				platform: "mock",
				pid: "333",
			});
			expect(gone).toBeUndefined();

			// 绑到他人名下（aid !== bid）：解绑时改回其主账号
			await app.database.create("binding", {
				aid: aliceId,
				bid: bobId,
				platform: "mock",
				pid: "444",
			});
			expect(
				(await alice.call("user/unbind", ["mock", "444"]))
					.error,
			).toBeUndefined();
			const [moved] = await app.database.get("binding", {
				platform: "mock",
				pid: "444",
			});
			expect(moved?.aid).toBe(bobId);
			alice.close();
		});

		it("权限变更可吊销同一用户的在线和离线令牌，其他用户不受影响", async () => {
			const alice = new TestClient(service());
			const grant = await alice.call("login/platform", [
				"mock",
				"111",
			]);
			await app.mock
				.client("111")
				.receive((grant.value as { token: string }).token);
			const bob = new TestClient(service());
			const otherGrant = await bob.call("login/platform", [
				"mock",
				"222",
			]);
			await app.mock
				.client("222")
				.receive(
					(otherGrant.value as { token: string }).token,
				);

			const token = alice.client.auth!.token;
			const tab = new TestClient(service());
			expect(
				(await tab.call("login/token", [aliceId, token]))
					.error,
			).toBeUndefined();
			await app.auth.revokeToken(token);
			expect(alice.lastUserData()).toBeNull();
			expect(tab.lastUserData()).toBeNull();
			expect(
				await app.database.get("token", { token }),
			).toEqual([]);

			const nextGrant = await alice.call("login/platform", [
				"mock",
				"111",
			]);
			await app.mock
				.client("111")
				.receive(
					(nextGrant.value as { token: string }).token,
				);
			const fresh = alice.client.auth!.token;
			await app.database.create("token", {
				id: aliceId,
				token: "offline-token",
				expiredAt: Date.now() + 30_000,
			});
			await app.database.set("user", aliceId, {
				authority: 0,
			});
			await app.auth.revokeUser(aliceId);
			expect(
				await app.database.get("token", { id: aliceId }),
			).toEqual([]);
			expect(alice.lastUserData()).toBeNull();
			expect(bob.client.auth?.id).toBe(bobId);
			for (const revoked of [fresh, "offline-token"]) {
				expect(
					(
						await tab.call("login/token", [
							aliceId,
							revoked,
						])
					).error,
				).toContain("令牌已失效");
			}
			for (const client of [alice, bob, tab])
				client.close();
		});
	});
});
