// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * auth 插件（服务端）：控制台登录鉴权。
 *
 * 向应用注入 ctx.auth 服务（AuthService）：扩展 user 表的 password 字段
 * 并建立 token 会话表，支持用户密码 / 平台验证码 / 已存令牌三种登录方式，
 * 维护每个 WebSocket 客户端的登录态（client.auth），并按登录用户的权限
 * 拦截 console 事件。浏览器端对应实现在 ../client/（登录页、个人资料页、
 * 配置同步对话框）。
 */

import { resolve } from "node:path";
import type {
	Client,
	DataService,
} from "@koishi-ce/console";
import {
	type Binding,
	type Context,
	Schema,
	Service,
	Time,
	type User,
} from "@koishi-ce/koishi";
import zhCN from "../locales/zh-CN.yml";
import { clientIpResolver } from "./client-ip.ts";
import { randomId, toHash } from "./crypto.ts";
import { initLogin } from "./login.ts";
import { loginLimitDefaults } from "./login-limit.ts";
import type {
	Auth,
	AuthData,
	LoginToken,
	LoginType,
	UserLogin,
	UserUpdate,
} from "./types.ts";

declare module "@koishi-ce/koishi" {
	interface Context {
		auth: AuthService;
	}

	interface User {
		password: string;
		/** 客户端控制台配置的 JSON 快照（内容仅由浏览器端解释，服务端透传；建表初始为 null） */
		config: object | null;
	}

	interface Tables {
		token: LoginToken;
	}
}

declare module "@koishi-ce/console" {
	interface Client {
		// setAuth 会以 undefined 清除登录态,exactOptionalPropertyTypes 下
		// 需显式允许 undefined
		auth?: Auth | undefined;
	}

	namespace Console {
		export interface Services {
			user: DataService<AuthData>;
		}
	}

	interface Events {
		"login/platform"(
			this: Client,
			platform: string,
			pid: string,
		): Promise<UserLogin>;
		"login/password"(
			this: Client,
			name: string,
			password: string,
		): void;
		"login/token"(
			this: Client,
			id: number,
			token: string,
		): void;
		"user/delete-token"(this: Client, inc: number): void;
		"user/unbind"(
			this: Client,
			platform: string,
			pid: string,
		): void;
		"user/update"(this: Client, data: UserUpdate): void;
		"user/logout"(this: Client): void;
	}
}

/**
 * 鉴权服务：维护控制台客户端的登录态。
 *
 * 构造时扩展 user 表（password / config 字段）与 token 表，注册浏览器端
 * 的登录与用户管理事件；登录成功后把 Auth 写入 client.auth 并以 user
 * 数据服务全量下发。依赖 console 与 database 服务。
 */
class AuthService extends Service {
	static inject = ["console", "database"];

	// erasableSyntaxOnly 禁止携带运行时值的 namespace:原 `namespace AuthService`
	// 的导出值迁为静态成员(合并到 class 的 namespace 本就编译为静态属性,运行时等价)
	static filter = false;

	static Admin: Schema<AuthService.Admin> =
		Schema.intersect([
			Schema.object({
				enabled: Schema.boolean().default(true),
			}),
			Schema.union([
				Schema.object({
					enabled: Schema.const(true),
					username: Schema.string().default("admin"),
					password: Schema.string()
						.role("secret")
						.required(),
				}),
				Schema.object({}),
			]),
		]);

	static Config: Schema<AuthService.Config> =
		Schema.intersect([
			Schema.object({
				admin: AuthService.Admin,
			}),
			Schema.object({
				authTokenExpire: Schema.natural()
					.role("ms")
					.default(Time.week)
					.min(Time.hour),
				loginTokenExpire: Schema.natural()
					.role("ms")
					.default(Time.minute * 10)
					.min(Time.minute),
				loginRateLimit: Schema.object({
					window: Schema.natural()
						.role("ms")
						.min(1000)
						.default(loginLimitDefaults.window)
						.description(
							"登录失败和验证码签发次数的统计窗口。",
						),
					maxPerIp: Schema.natural()
						.min(1)
						.default(loginLimitDefaults.maxPerIp)
						.description("每个来源 IP 在窗口内的额度。"),
					maxPerAccount: Schema.natural()
						.min(1)
						.default(loginLimitDefaults.maxPerAccount)
						.description(
							"同一登录方式下每个目标账号的额度。",
						),
				}).description("登录限流设置"),
				passwordHashConcurrency: Schema.natural()
					.min(1)
					.default(2)
					.description("同时执行的密码哈希操作上限。"),
				trustedProxies: Schema.array(Schema.string())
					.default([])
					.description(
						"可信代理的 IPv4 或 IPv6 地址。留空时忽略转发头。代理须追加直连来源地址。",
					),
			}),
		]).i18n({
			"zh-CN": zhCN,
		});

	// Service 基类已声明 config(T = any),此处覆盖为插件配置类型
	override config: AuthService.Config;
	readonly clientIp: ReturnType<typeof clientIpResolver>;
	private passwordHashes = 0;
	private readonly sessionOperations = new Map<
		number,
		Promise<void>
	>();

	constructor(ctx: Context, config: AuthService.Config) {
		super(ctx, "auth");
		this.config = config;
		this.clientIp = clientIpResolver(config.trustedProxies);

		ctx.model.extend("user", {
			password: "string(255)",
			config: {
				type: "json",
				length: 65535,
				initial: null,
			},
		});

		ctx.model.extend(
			"token",
			{
				inc: "unsigned",
				id: "unsigned",
				type: "string(255)",
				token: "string(255)",
				expiredAt: "unsigned(8)",
				createdAt: "timestamp",
				lastUsedAt: "timestamp",
				userAgent: "string(255)",
				address: "string(255)",
			},
			{
				primary: "inc",
				autoInc: true,
				unique: ["token"],
			},
		);

		ctx.console.addEntry({
			dev: resolve(import.meta.dir, "../client/index.ts"),
			prod: resolve(import.meta.dir, "../dist"),
		});

		initLogin(this);
	}

	/** 启动时按配置确保管理员账户（id = 0）存在。 */
	override async start() {
		const { enabled, username, password } =
			this.config.admin;
		if (!enabled) return;
		this.ctx.logger.info("creating admin account");
		// enabled 分支的 Schema 已保证 username/password 存在(默认 admin / required),
		// 此处守卫仅用于类型收窄
		if (!username || !password) return;
		await this.ctx.database.upsert("user", [
			{
				id: 0,
				name: username,
				authority: 5,
				password: await this.runPasswordHash(() =>
					toHash(password),
				),
				createdAt: new Date(),
			},
		]);
	}

	async runPasswordHash<T>(
		task: () => Promise<T>,
	): Promise<T> {
		if (
			this.passwordHashes >=
			(this.config.passwordHashConcurrency ?? 2)
		)
			throw new Error("密码处理繁忙，请稍后重试。");
		this.passwordHashes++;
		try {
			return await task();
		} finally {
			this.passwordHashes--;
		}
	}

	/** 同一用户的令牌读写串行执行，避免续期与吊销交错。 */
	async withUserSession<T>(
		id: number,
		task: () => Promise<T>,
	): Promise<T> {
		const previous = this.sessionOperations.get(id);
		const result = previous ? previous.then(task) : task();
		const settled = result.then(
			() => {},
			() => {},
		);
		this.sessionOperations.set(id, settled);
		try {
			return await result;
		} finally {
			if (this.sessionOperations.get(id) === settled)
				this.sessionOperations.delete(id);
		}
	}

	/** 删除指定令牌并注销所有使用该令牌的连接。 */
	async revokeToken(token: string) {
		const [row] = await this.ctx.database.get(
			"token",
			{ token },
			["id"],
		);
		const revoke = async () => {
			await this.ctx.database.remove("token", { token });
			await this.clearSessions(
				(auth) => auth.token === token,
			);
		};
		if (row) await this.withUserSession(row.id, revoke);
		else await revoke();
	}

	/** 删除用户的令牌并注销在线会话，用于权限变更等场景。 */
	async revokeUser(userId: number) {
		await this.withUserSession(userId, () =>
			this.removeUserTokens(userId),
		);
	}

	/** 资料更新持有用户会话锁，改密时保留当前令牌。 */
	async updateUser(
		client: Client,
		current: Auth,
		update: UserUpdate,
	) {
		const { password, ...profile } = update;
		await this.withUserSession(current.id, async () => {
			if (
				client.auth !== current ||
				current.expiredAt <= Date.now()
			)
				throw new Error("登录状态已失效。");
			if (password)
				await this.removeUserTokens(
					current.id,
					current.token,
				);
			await this.ctx.database.set(
				"user",
				{ id: current.id },
				update,
			);
			Object.assign(current, profile);
			if (password && client.auth === current)
				await this.setAuth(client);
		});
	}

	private async removeUserTokens(
		userId: number,
		keep?: string,
	) {
		await this.ctx.database.remove("token", {
			id: userId,
			...(keep === undefined
				? {}
				: { token: { $ne: keep } }),
		});
		await this.clearSessions(
			(auth) => auth.id === userId && auth.token !== keep,
		);
	}

	private async clearSessions(
		matches: (auth: Auth) => boolean,
	) {
		await Promise.all(
			Object.values(this.ctx.console.clients).map(
				async (client) => {
					if (client.auth && matches(client.auth))
						await this.setAuth(client, undefined);
				},
			),
		);
	}

	/**
	 * 设置客户端登录态并全量下发 user 数据。
	 * @param client 目标 WebSocket 客户端
	 * 省略登录态参数时刷新当前会话，显式传 undefined 或 null 时清除会话。
	 */
	async setAuth(
		client: Client,
		...args: [
			auth?: Auth | null | undefined,
			passive?: boolean,
		]
	) {
		const auth = args.length ? args[0] : client.auth;
		client.auth = auth ?? undefined;
		if (args[1]) return;
		if (auth) {
			const bindings = await this.ctx.database.get(
				"binding",
				{ aid: auth.id },
			);
			// 下发前剥离服务端字段;minato 模型字段必填,需按可删除的形状断言
			bindings.forEach(
				(binding) =>
					delete (binding as Partial<Binding>).aid,
			);
			const tokens = await this.ctx.database.get("token", {
				id: auth.id,
			});
			tokens.reverse().forEach((login) => {
				delete (login as Partial<LoginToken>).id;
				delete (login as Partial<LoginToken>).token;
			});
			// 查询期间若已登出或切换会话，旧的登录态不可再下发。
			if (client.auth !== auth) return;
			client.send({
				type: "data",
				body: {
					key: "user",
					value: { ...auth, bindings, tokens },
				},
			});
		} else {
			client.send({
				type: "data",
				body: { key: "user", value: null },
			});
		}
		client.ctx.emit("console/connection", client);
		client.refresh();
	}

	/**
	 * 为用户签发新令牌并立即让客户端登录。
	 * 从 WebSocket 升级请求中提取 User-Agent 与来源 IP 一并落库，
	 * 过期时长由 authTokenExpire 配置决定。
	 */
	async createToken(
		client: Client,
		type: LoginType,
		user: Pick<
			User,
			"id" | "name" | "authority" | "config"
		>,
	) {
		if (this.ctx.console.clients[client.id] !== client)
			return;
		// WebSocket 升级连接必带 HTTP 请求对象(见 console 服务端构造 Client 处)
		const { headers } = client.request;
		const createdAt = new Date();
		const lastUsedAt = new Date();
		const userAgent = headers["user-agent"]?.toString();
		const address = this.clientIp(client.request);
		const expiredAt =
			Date.now() + this.config.authTokenExpire;
		const token = randomId();
		// 请求头字段可能缺失,undefined 由 minato 归一化为 NULL 落库,不做默认值替换
		await this.ctx.database.create("token", {
			id: user.id,
			type,
			expiredAt,
			token,
			createdAt,
			lastUsedAt,
			userAgent: userAgent as string,
			address,
		});
		if (this.ctx.console.clients[client.id] !== client) {
			await this.ctx.database.remove("token", { token });
			return;
		}
		await this.setAuth(client, {
			...user,
			expiredAt,
			token,
		});
	}
}

// 纯类型 namespace(仅含接口,erasableSyntaxOnly 允许),与上面的 class 合并声明
namespace AuthService {
	export interface Admin {
		enabled?: boolean;
		username?: string;
		password?: string;
	}

	// Schema 默认值保证三个字段在运行时始终存在,故声明为必填
	export interface Config {
		admin: Admin;
		authTokenExpire: number;
		loginTokenExpire: number;
		loginRateLimit?: Partial<typeof loginLimitDefaults>;
		passwordHashConcurrency?: number;
		/** 可信直连代理的 IP，支持 IPv4 与 IPv6。 */
		trustedProxies?: string[];
	}
}

export { randomId } from "./crypto.ts";
export type {
	Auth,
	LoginToken,
	UserLogin,
	UserUpdate,
} from "./types.ts";

export default AuthService;
