// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import {
	afterAll,
	beforeAll,
	expect,
	it,
	spyOn,
} from "bun:test";
import {
	app,
	bobId,
	service,
	startApp,
	stopApp,
	TestClient,
} from "./helpers.ts";

beforeAll(() =>
	startApp({
		loginRateLimit: {
			window: 1000,
			maxPerIp: 3,
			maxPerAccount: 2,
		},
		passwordHashConcurrency: 1,
		trustedProxies: ["127.0.0.1", "192.0.2.10"],
	}),
);
afterAll(stopApp);

it("按实际来源 IP 合计三种登录失败，并忽略不可信来源提供的转发头", async () => {
	const connection = (claimed: string) =>
		new TestClient(
			service(),
			{ "x-forwarded-for": claimed },
			"192.0.2.20",
		);
	const client = connection("198.51.100.1");
	const other = connection("198.51.100.2");
	expect(
		(
			await client.call("login/password", [
				"ip-only",
				"错误密码",
			])
		).error,
	).toContain("用户名或密码错误");
	expect(
		(await client.call("login/token", [0, "bad-token"]))
			.error,
	).toContain("令牌已失效");
	expect(
		(
			await other.call("login/platform", [
				"mock",
				"missing",
			])
		).error,
	).toContain("找不到此账户");
	expect(
		(
			await other.call("login/password", [
				"root",
				"admin-pass",
			])
		).error,
	).toContain("登录尝试过于频繁");
	client.close();
	other.close();
});

it("按目标账号跨来源限流，窗口结束后恢复登录并记录可信代理后的地址", async () => {
	const first = new TestClient(service(), {
		"x-forwarded-for": "198.51.100.3, 192.0.2.10",
	});
	const second = new TestClient(service(), {
		"x-forwarded-for": "198.51.100.4",
	});
	const third = new TestClient(service(), {
		"x-forwarded-for":
			"203.0.113.8, 198.51.100.5, 192.0.2.10",
	});
	const now = Date.now;
	const clock = spyOn(Date, "now");
	try {
		for (const client of [first, second]) {
			expect(
				(
					await client.call("login/password", [
						"root",
						"错误密码",
					])
				).error,
			).toContain("用户名或密码错误");
		}
		expect(
			(
				await third.call("login/password", [
					"root",
					"admin-pass",
				])
			).error,
		).toContain("登录尝试过于频繁");
		clock.mockImplementation(() => now() + 1001);
		expect(
			(
				await third.call("login/password", [
					"root",
					"admin-pass",
				])
			).error,
		).toBeUndefined();
		const [row] = await app.database.get("token", {
			token: third.client.auth!.token,
		});
		expect(row?.address).toBe("198.51.100.5");
	} finally {
		clock.mockRestore();
		for (const client of [first, second, third])
			client.close();
	}
});

it("对令牌账号限制并发失败，对平台账号限制验证码签发", async () => {
	const clients = [6, 7, 8].map(
		(host) =>
			new TestClient(service(), {
				"x-forwarded-for": `198.51.100.${host}`,
			}),
	);
	const replies = await Promise.all(
		clients.map((client) =>
			client.call("login/token", [bobId, "bad-token"]),
		),
	);
	expect(
		replies.filter(({ error }) =>
			error?.includes("令牌已失效"),
		),
	).toHaveLength(2);
	expect(
		replies.filter(({ error }) =>
			error?.includes("登录尝试过于频繁"),
		),
	).toHaveLength(1);

	for (const client of clients.slice(0, 2)) {
		expect(
			(await client.call("login/platform", ["mock", "222"]))
				.error,
		).toBeUndefined();
	}
	expect(
		(
			await clients[2]!.call("login/platform", [
				"mock",
				"222",
			])
		).error,
	).toContain("登录尝试过于频繁");
	for (const client of clients) client.close();
});

it("密码哈希达到并发上限时拒绝额外任务，失败后释放额度", async () => {
	const { promise, reject } =
		Promise.withResolvers<never>();
	const pending = app.auth
		.runPasswordHash(() => promise)
		.catch((error: unknown) => error);
	await expect(
		app.auth.runPasswordHash(async () => true),
	).rejects.toThrow("密码处理繁忙");
	reject(new Error("校验失败"));
	expect(await pending).toEqual(new Error("校验失败"));
	await expect(
		app.auth.runPasswordHash(async () => true),
	).resolves.toBe(true);
});
