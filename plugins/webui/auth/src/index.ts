// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import type { IncomingMessage } from "node:http";
import { resolve } from "node:path";
import { type Client, DataService } from "@koishi-ce/console";
import { type Context, Schema, Service, Time } from "@koishi-ce/koishi";
import type {} from "@koishi-ce/plugin-server";
import zhCN from "../locales/zh-CN.yml";
import { clientIpResolver, proxyTrust } from "./client-ip.ts";
import { randomId, toHash, verifyPassword } from "./crypto.ts";
import { initLogin } from "./login.ts";
import { loginLimitDefaults } from "./login-limit.ts";
import { hashToken, readCookie, requestProtocol } from "./session-cookie.ts";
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
        token: Omit<LoginToken, "tokenHash"> & {
            tokenHash: string | null;
            token?: string;
        };
    }
}

declare module "@koishi-ce/console" {
    interface Client {
        auth?: Auth | undefined;
    }

    namespace Console {
        export interface Services {
            user: DataService<AuthData | null>;
        }
    }

    interface Events {
        "login/platform"(
            this: Client,
            platform: string,
            pid: string,
        ): Promise<UserLogin>;
        "user/delete-token"(this: Client, inc: number): void;
        "user/unbind"(this: Client, platform: string, pid: string): void;
        "user/update"(this: Client, data: UserUpdate): void;
    }
}

const publicEvents = ["ping", "login/*"];
const publicServices = ["entry"];

type HttpContext = Pick<
    Parameters<Context["server"]["_body"]>[0],
    "req" | "set"
> & {
    throw(status: number, message: string): never;
};

class UserProvider extends DataService<AuthData | null> {
    static override inject = ["console", "database"];
    constructor(ctx: Context) {
        super(ctx, "user", { authority: 1, requireAuth: true });
    }

    override async get(_forced?: boolean, client?: Client) {
        const auth = client?.auth;
        if (!auth || auth.expiredAt <= Date.now()) return null;
        const { tokenHash: _tokenHash, ...session } = auth;
        const [bindings, tokens] = await Promise.all([
            this.ctx.database.get("binding", { aid: auth.id }, [
                "platform",
                "pid",
                "bid",
            ]),
            this.ctx.database.get("token", { id: auth.id }, [
                "inc",
                "type",
                "expiredAt",
                "createdAt",
                "lastUsedAt",
                "userAgent",
                "address",
            ]),
        ]);
        if (client.auth !== auth || auth.expiredAt <= Date.now()) return null;
        return {
            ...session,
            bindings,
            tokens: tokens.reverse(),
        };
    }
}

class AuthService extends Service {
    static inject = ["console", "database", "server"];

    // erasableSyntaxOnly 禁止携带运行时值的 namespace:原 `namespace AuthService`
    // 的导出值迁为静态成员(合并到 class 的 namespace 本就编译为静态属性,运行时等价)
    static filter = false;

    static Admin: Schema<AuthService.Admin> = Schema.intersect([
        Schema.object({
            enabled: Schema.boolean().default(true),
        }),
        Schema.union([
            Schema.object({
                enabled: Schema.const(true),
                username: Schema.string().default("admin"),
                password: Schema.string().role("secret").required(),
            }),
            Schema.object({}),
        ]),
    ]);

    static Config: Schema<AuthService.Config> = Schema.intersect([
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
                    .description("登录失败和验证码签发次数的统计窗口。"),
                maxPerIp: Schema.natural()
                    .min(1)
                    .default(loginLimitDefaults.maxPerIp)
                    .description("每个来源 IP 在窗口内的额度。"),
                maxPerAccount: Schema.natural()
                    .min(1)
                    .default(loginLimitDefaults.maxPerAccount)
                    .description("同一登录方式下每个目标账号的额度。"),
            }).description("登录限流设置"),
            passwordHashConcurrency: Schema.natural()
                .min(1)
                .default(2)
                .description("同时执行的密码哈希操作上限。"),
            defaultAuthority: Schema.natural()
                .min(1)
                .default(1)
                .description("未声明权限的控制台目标所需的最低权限。"),
            publicEvents: Schema.array(Schema.string())
                .default(publicEvents)
                .description("允许匿名调用的事件名，支持以 /* 匹配命名空间。"),
            publicServices: Schema.array(Schema.string())
                .default(publicServices)
                .description("允许匿名访问的数据服务名。"),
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
    readonly protocol: (request: IncomingMessage) => "http" | "https";
    private passwordHashes = 0;
    private readonly sessionOperations = new Map<number, Promise<void>>();
    private usernameUpdate = Promise.resolve();

    constructor(ctx: Context, config: AuthService.Config) {
        super(ctx, "auth");
        this.config = config;
        this.clientIp = clientIpResolver(config.trustedProxies);
        const trusted = proxyTrust(config.trustedProxies);
        this.protocol = (request) => requestProtocol(request, trusted);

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
                tokenHash: {
                    type: "string",
                    length: 64,
                    initial: null,
                },
                expiredAt: "unsigned(8)",
                createdAt: "timestamp",
                lastUsedAt: "timestamp",
                userAgent: "string(255)",
                address: "string(255)",
            },
            {
                primary: "inc",
                autoInc: true,
                unique: ["tokenHash"],
            },
        );

        // 浏览器须重新登录。迁移只清理旧会话，数据库驱动随后移除废弃列。
        ctx.model.migrate(
            "token",
            { token: "string(255)" },
            async (database) => {
                await database.remove("token", {
                    tokenHash: { $exists: false },
                });
            },
        );

        ctx.plugin(UserProvider);
        ctx.on("common/callme", async (name, session, wrapUpdate) => {
            const id = session.user?.id;
            const validate = () => this.checkUsername(name, id);
            try {
                await validate();
            } catch (error) {
                return error instanceof Error
                    ? error.message
                    : "无法校验用户名。";
            }
            wrapUpdate?.((update) =>
                this.withUsername(async () => {
                    await validate();
                    await update();
                }),
            );
            return undefined;
        });
        ctx.on("console/handshake", async (client) => {
            if (
                client.request.headers.origin !== undefined &&
                !this.checkOrigin(client.request)
            )
                return;
            await this.readSession(client.request, client);
        });
        ctx.on("console/intercept", (client, options, target) => {
            let authority = options.authority;
            if (authority === undefined) {
                const allowed =
                    target?.kind === "listener"
                        ? (config.publicEvents ?? publicEvents)
                        : target?.kind === "service"
                          ? (config.publicServices ?? publicServices)
                          : [];
                if (
                    !options.requireAuth &&
                    target &&
                    allowed.some(
                        (name) =>
                            name === target.name ||
                            (name.endsWith("/*") &&
                                target.name.startsWith(name.slice(0, -1))),
                    )
                )
                    return false;
                authority = config.defaultAuthority ?? 1;
            }
            if (authority === 0 && !options.requireAuth) return false;
            return !this.hasAuthority(client.auth, authority);
        });

        ctx.console.addEntry({
            dev: resolve(import.meta.dir, "../client/index.ts"),
            prod: resolve(import.meta.dir, "../dist"),
        });

        initLogin(this);
    }

    private hasAuthority(
        auth: Auth | undefined,
        authority: number,
    ): auth is Auth {
        return (
            !!auth && auth.expiredAt > Date.now() && auth.authority >= authority
        );
    }

    checkOrigin(request: IncomingMessage) {
        const { host, origin } = request.headers;
        if (!host || !origin) return false;
        const target = URL.parse(`${this.protocol(request)}://${host}`);
        return target?.origin === origin;
    }

    /** 保护 HTTP 路由，权限来源与控制台握手一致。 */
    guard(authority = 4) {
        return async (koa: HttpContext, next: () => Promise<unknown>) => {
            koa.set("Cache-Control", "private, no-store");
            const session = await this.readSession(koa.req);
            if (!session) return koa.throw(401, "请先登录。");
            if (!this.hasAuthority(session, authority))
                return koa.throw(403, "权限不足。");
            await next();
        };
    }

    private async readSession(request: IncomingMessage, client?: Client) {
        const tokenHash = readCookie(request);
        if (!tokenHash) return;
        const [owner] = await this.ctx.database.get("token", { tokenHash }, [
            "id",
        ]);
        if (!owner) return;
        return this.withUserSession(owner.id, async () => {
            const [row] = await this.ctx.database.get(
                "token",
                { id: owner.id, tokenHash },
                ["expiredAt"],
            );
            if (!row || row.expiredAt <= Date.now()) return;
            const [user] = await this.ctx.database.get("user", owner.id, [
                "id",
                "name",
                "authority",
                "config",
            ]);
            if (!user || row.expiredAt <= Date.now()) return;
            const session = { ...user, ...row, tokenHash };
            if (client) {
                await this.ctx.database.set(
                    "token",
                    { tokenHash },
                    { lastUsedAt: new Date() },
                );
                if (this.ctx.console.clients[client.id] === client)
                    client.auth = session;
            }
            return session;
        });
    }

    /** 启动时按配置确保管理员账户（id = 0）存在。 */
    override async start() {
        const { enabled, username, password } = this.config.admin;
        if (!enabled) return;
        // enabled 分支的 Schema 已保证 username/password 存在(默认 admin / required),
        // 此处守卫仅用于类型收窄
        if (!username || !password) return;
        const [existing] = await this.ctx.database.get("user", 0, [
            "name",
            "authority",
            "password",
        ]);
        const samePassword =
            existing &&
            (await this.runPasswordHash(() =>
                verifyPassword(password, existing.password),
            ));
        if (
            existing &&
            samePassword &&
            existing.name === username &&
            existing.authority === 5
        )
            return;
        this.ctx.logger.info(
            existing ? "更新控制台管理员账户" : "创建控制台管理员账户",
        );
        await this.ctx.database.upsert("user", [
            {
                id: 0,
                name: username,
                authority: 5,
                ...(!samePassword && {
                    password: await this.runPasswordHash(() =>
                        toHash(password),
                    ),
                }),
                ...(!existing && { createdAt: new Date() }),
            },
        ]);
        if (existing) await this.revokeUser(0);
    }

    async checkUsername(name: string, id?: number) {
        if (!name.trim() || name.length > 255)
            throw new Error("用户名不能为空或超过 255 个字符。");
        const users = await this.ctx.database.get("user", { name }, ["id"]);
        if (users.some((user) => user.id !== id))
            throw new Error("用户名已被其他用户占用。");
    }

    private withUsername(task: () => Promise<void>) {
        const result = this.usernameUpdate.then(task);
        this.usernameUpdate = result.catch(() => {});
        return result;
    }

    async runPasswordHash<T>(task: () => Promise<T>): Promise<T> {
        if (this.passwordHashes >= (this.config.passwordHashConcurrency ?? 2))
            throw new Error("密码处理繁忙，请稍后重试。");
        this.passwordHashes++;
        try {
            return await task();
        } finally {
            this.passwordHashes--;
        }
    }

    /** 同一用户的令牌读写串行执行，避免续期与吊销交错。 */
    async withUserSession<T>(id: number, task: () => Promise<T>): Promise<T> {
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

    /** 按 Cookie 原始令牌注销会话。 */
    revokeToken(token: string) {
        return this.revokeTokenHash(hashToken(token));
    }

    async revokeTokenHash(tokenHash: string) {
        const [row] = await this.ctx.database.get("token", { tokenHash }, [
            "id",
        ]);
        const revoke = async () => {
            await this.ctx.database.remove("token", {
                tokenHash,
            });
            await this.clearSessions((auth) => auth.tokenHash === tokenHash);
        };
        if (row) await this.withUserSession(row.id, revoke);
        else await revoke();
    }

    /** 删除用户的令牌并注销在线会话，用于权限变更等场景。 */
    async revokeUser(userId: number) {
        await this.withUserSession(userId, () => this.removeUserTokens(userId));
    }

    /** 权限继承规则变化时，现有会话须按新规则重新建立。 */
    async revokeAllUsers() {
        const tokens = await this.ctx.database.get("token", {}, ["id"]);
        const ids = new Set(tokens.map(({ id }) => id));
        for (const client of Object.values(this.ctx.console.clients)) {
            if (client.auth) ids.add(client.auth.id);
        }
        await Promise.all([...ids].map((id) => this.revokeUser(id)));
    }

    /** 资料更新持有用户会话锁，改密时保留当前令牌。 */
    async updateUser(client: Client, current: Auth, update: UserUpdate) {
        const { password, oldPassword, ...profile } = update;
        const applyUpdate = () =>
            this.withUserSession(current.id, async () => {
                if (client.auth !== current || current.expiredAt <= Date.now())
                    throw new Error("登录状态已失效。");
                if (profile.name !== undefined)
                    await this.checkUsername(profile.name, current.id);
                const changes: Omit<UserUpdate, "oldPassword"> = {
                    ...profile,
                };
                if (password) {
                    const [user] = await this.ctx.database.get(
                        "user",
                        current.id,
                        ["password"],
                    );
                    if (!user) throw new Error("用户不存在。");
                    if (
                        user.password &&
                        (!oldPassword ||
                            !(await this.runPasswordHash(() =>
                                verifyPassword(oldPassword, user.password),
                            )))
                    )
                        throw new Error("原密码错误或未提供。");
                    changes.password = await this.runPasswordHash(() =>
                        toHash(password),
                    );
                    await this.removeUserTokens(current.id, current.tokenHash);
                }
                await this.ctx.database.set(
                    "user",
                    { id: current.id },
                    changes,
                );
                Object.assign(current, profile);
                if (password && client.auth === current)
                    await this.setAuth(client);
            });
        await (profile.name === undefined
            ? applyUpdate()
            : this.withUsername(applyUpdate));
    }

    private async removeUserTokens(userId: number, keep?: string) {
        await this.ctx.database.remove("token", {
            id: userId,
            ...(keep === undefined ? {} : { tokenHash: { $ne: keep } }),
        });
        await this.clearSessions(
            (auth) => auth.id === userId && auth.tokenHash !== keep,
        );
    }

    private async clearSessions(matches: (auth: Auth) => boolean) {
        await Promise.all(
            Object.values(this.ctx.console.clients).map(async (client) => {
                if (client.auth && matches(client.auth))
                    await this.setAuth(client, undefined);
            }),
        );
    }

    /** 更新连接状态并重新同步当前有权访问的数据。 */
    async setAuth(client: Client, ...args: [auth?: Auth | null | undefined]) {
        if (args.length) client.auth = args[0] ?? undefined;
        client.ctx.emit("console/connection", client);
        await client.refresh();
    }

    /** 签发会话并返回供 HTTP 层写入 Cookie 的原始令牌。 */
    async createToken(
        request: IncomingMessage,
        type: LoginType,
        userId: number,
    ) {
        const createdAt = new Date();
        const expiredAt = createdAt.valueOf() + this.config.authTokenExpire;
        const token = randomId();
        await this.ctx.database.create("token", {
            id: userId,
            type,
            expiredAt,
            tokenHash: hashToken(token),
            createdAt,
            lastUsedAt: createdAt,
            userAgent: request.headers["user-agent"] ?? "",
            address: this.clientIp(request),
        });
        return { token, expiredAt };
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
        defaultAuthority?: number;
        publicEvents?: string[];
        publicServices?: string[];
        /** 可信直连代理的 IP，支持 IPv4 与 IPv6。 */
        trustedProxies?: string[];
    }
}

export { randomId } from "./crypto.ts";
export type {
    Auth,
    AuthData,
    LoginToken,
    UserLogin,
    UserUpdate,
} from "./types.ts";

export default AuthService;
