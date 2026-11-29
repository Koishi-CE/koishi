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
import { h, type Plugin, Time } from "@koishi-ce/koishi";
import {
	type Auth,
	randomId,
} from "@koishi-ce/plugin-auth";
import notifier from "@koishi-ce/plugin-notifier";
import {
	app,
	bobId,
	loginAdmin,
	service,
	startApp,
	stopApp,
	type TestApp,
	TestClient,
} from "./helpers.ts";

// 声明测试专用事件（带权限门槛），驱动 console/intercept 鉴权链路
declare module "@koishi-ce/console" {
	interface Events {
		"test/admin-only"(): string;
	}
}

beforeAll(startApp);
afterAll(stopApp);

describe("@koishi-ce/plugin-auth", () => {
	it("启动时创建管理员账户；randomId 生成随机令牌", async () => {
		const [admin] = await app.database.get("user", {
			id: 0,
		});
		expect(admin?.name).toBe("root");
		expect(admin?.authority).toBe(5);
		expect(admin?.password?.startsWith("pbkdf2$")).toBe(
			true,
		);
		expect(randomId(8)).toMatch(/^[0-9a-zA-Z]{8}$/);
		expect(randomId()).toHaveLength(40);
	});

	describe("权限拦截（console/intercept）", () => {
		it("只有权限足够且会话有效的客户端能执行通知按钮回调", async () => {
			const fork = app.plugin(
				notifier as unknown as Plugin.Constructor<TestApp>,
				{},
			);
			let clicks = 0;
			const item = app.notifier.create(
				h(
					"button",
					{ onClick: () => ++clicks },
					"测试按钮",
				),
			);
			const [action] = Object.keys(app.notifier.actions);
			const anonymous = new TestClient(service());
			const bob = new TestClient(service());
			const admin = await loginAdmin();
			try {
				const grant = await bob.call("login/platform", [
					"mock",
					"222",
				]);
				await app.mock
					.client("222")
					.receive(
						(grant.value as { token: string }).token,
					);
				expect(bob.client.auth?.authority).toBe(1);
				for (const client of [anonymous, bob]) {
					expect(
						(await client.call("notifier/button", [action]))
							.error,
					).toBe("unauthorized");
				}
				expect(clicks).toBe(0);
				expect(
					(await admin.call("notifier/button", [action]))
						.value,
				).toBe(1);
				await app.auth.revokeUser(0);
				expect(
					(await admin.call("notifier/button", [action]))
						.error,
				).toBe("unauthorized");
				expect(clicks).toBe(1);
			} finally {
				for (const client of [anonymous, bob, admin])
					client.close();
				item.dispose();
				fork.dispose();
			}
		});

		it("会话吊销后丢弃正在生成的受限广播数据", async () => {
			const admin = await loginAdmin();
			const started = Promise.withResolvers();
			const content = Promise.withResolvers<string>();
			const delivery = app.console.broadcast(
				"test/private",
				async () => {
					started.resolve(undefined);
					return content.promise;
				},
				{ authority: 4, requireAuth: true },
			);
			await started.promise;
			await app.auth.revokeUser(0);
			content.resolve("仅管理员可见");
			await delivery;
			expect(
				admin
					.messages()
					.some(({ type }) => type === "test/private"),
			).toBe(false);
			admin.close();
		});

		it("按登录态与权限等级拦截事件", async () => {
			app.console.addListener(
				"test/admin-only",
				() => "secret",
				{
					authority: 4,
				},
			);

			// 未登录：拦截
			const anonymous = new TestClient(service());
			expect(
				(await anonymous.call("test/admin-only", [])).error,
			).toBe("unauthorized");
			anonymous.close();

			// 权限不足：拦截
			const low = new TestClient(service());
			low.client.auth = {
				id: bobId,
				authority: 1,
				expiredAt: Date.now() + Time.hour,
				token: "t",
			} as Auth;
			expect(
				(await low.call("test/admin-only", [])).error,
			).toBe("unauthorized");
			low.close();

			// 令牌过期：拦截
			const expired = new TestClient(service());
			expired.client.auth = {
				id: 0,
				authority: 5,
				expiredAt: Date.now() - 1,
				token: "t",
			} as Auth;
			expect(
				(await expired.call("test/admin-only", [])).error,
			).toBe("unauthorized");
			expired.close();

			// 管理员：放行
			const admin = await loginAdmin();
			expect(
				(await admin.call("test/admin-only", [])).value,
			).toBe("secret");
			admin.close();
		});
	});
});
