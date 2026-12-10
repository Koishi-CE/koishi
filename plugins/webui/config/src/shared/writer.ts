// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 配置写入器（服务端共享实现）。
 *
 * 本模块是 config 插件的核心：以 `config` 数据服务的形式把 loader 中的
 * 应用配置（koishi.yml / koishi.json）推送到浏览器端控制台，并把前端
 * 发来的 `manager/*` 事件（重载、停用、移除、改名、拖拽移动等）落实为
 * 对内存中配置对象的修改，再由 loader.writeConfig() 持久化回配置文件。
 *
 * 由于 YAML/JSON 对象的键顺序即插件在配置文件中的书写顺序，本模块中的
 * 多个辅助函数（insertKey / rename / dropKey）都围绕"在保持键顺序的
 * 前提下增删改键"这一目标实现。
 */
import { type Client, DataService } from "@koishi-ce/console";
import {
    type Context,
    getServiceContext,
    Logger,
    remove,
} from "@koishi-ce/koishi";
import { insertKey, Loader, type LoaderScope, rename } from "@koishi-ce/loader";

// manager/* 事件的签名合并见同目录 console-events.ts（唯一权威定义）
import type {} from "./console-events.ts";
import { isPackageName, type PackageProvider } from "./packages.ts";

const logger = new Logger("loader");
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);

function record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : undefined;
}

function pluginName(key: string) {
    return (key.split(":", 1)[0] ?? "").replace(/^~/, "");
}

function validateValues(
    value: unknown,
    previous: unknown,
    privileged: boolean,
) {
    if (
        !privileged &&
        value !== previous &&
        typeof value === "string" &&
        value.includes("${{")
    )
        throw new Error("只有超级管理员可以修改配置表达式。");
    for (const [key, item] of Object.entries(record(value) ?? {})) {
        if (unsafeKeys.has(key)) throw new Error("配置包含无效键名。");
        const before = record(previous)?.[key];
        if (
            !privileged &&
            key === "$if" &&
            item !== before &&
            item != null &&
            typeof item !== "boolean"
        )
            throw new Error("只有超级管理员可以修改插件启用条件。");
        validateValues(item, before, privileged);
    }
}

/**
 * 从 plugins 配置中摘除指定的键（兼容 `~` 前缀的停用态键），返回以该键
 * 为唯一成员的对象，便于随后通过 insertKey 插入到别处（teleport 场景）。
 *
 * @param plugins 插件配置对象
 * @param name 插件键名
 */
function dropKey(plugins: Record<string, unknown>, name: string) {
    if (!(name in plugins)) {
        name = `~${name}`;
    }
    const value = plugins[name];
    delete plugins[name];
    return { [name]: value };
}

/**
 * 配置写入器服务。以 `config` 为服务名向控制台暴露当前应用配置，
 * 并接收前端 `manager/*` 事件来修改配置文件。所有事件均要求
 * authority 达到 4（管理员）。
 */
export class ConfigWriter extends DataService<Context.Config> {
    protected loader: Loader;

    constructor(ctx: Context) {
        super(ctx, "config", {
            authority: 4,
        });
        this.loader = ctx.loader;
        const writer = this;

        // 全局配置保存：整份替换 koishi 配置后触发应用全量重载
        ctx.console.addListener(
            "manager/app-reload",
            async function (this: Client, config) {
                validateValues(
                    config,
                    writer.loader.config,
                    writer.isSuperAdmin(this),
                );
                // 前端提交的整份应用配置（全局设置表单的产物），按声明收窄
                return writer.reloadApp(config as Context.Config);
            },
            { authority: 4 },
        );

        // 其余五个事件签名各异，这里统一注册：转发到同名方法并统一错误处理
        for (const key of [
            "teleport",
            "reload",
            "unload",
            "remove",
            "meta",
        ] as const) {
            ctx.console.addListener(
                `manager/${key}`,
                async function (this: Client, ...args: unknown[]) {
                    writer.checkMutation(this, key, args);
                    try {
                        // 五个方法签名各异,统一视为泛化调用目标后 apply
                        const action = writer[key] as (
                            ...args: unknown[]
                        ) => Promise<void>;
                        await action.apply(writer, args);
                    } catch (error) {
                        logger.error(error);
                        throw new Error("failed");
                    }
                },
                { authority: 4 },
            );
        }

        ctx.on("config", () => this.refresh());
    }

    private isSuperAdmin(client: Client) {
        if (!this.ctx.get("auth")) return true;
        const auth = client?.auth;
        return !!auth && auth.authority >= 5 && auth.expiredAt > Date.now();
    }

    private isAuthNode(key: string, value: unknown, ctx?: Context): boolean {
        const name = pluginName(key);
        const authName = /(?:^|[\\/])(?:koishi-plugin-|plugin-)?auth$/;
        if (authName.test(name)) return true;
        const packages = this.ctx.console.services.packages as
            | PackageProvider
            | undefined;
        if (
            packages &&
            Object.entries(packages.pathKeys).some(
                ([pkg, path]) => path === name && authName.test(pkg),
            )
        )
            return true;
        if (Object.hasOwn(record(record(value)?.["admin"]) ?? {}, "password"))
            return true;
        const auth = this.ctx.get("auth");
        if (!auth || !ctx) return false;
        const authScope = getServiceContext(auth)?.scope;
        const fork = (ctx.scope as LoaderScope)[Loader.kRecord]?.[key];
        return !!fork && fork.runtime === authScope?.runtime;
    }

    private containsAuth(key: string, value: unknown, ctx?: Context): boolean {
        if (this.isAuthNode(key, value, ctx)) return true;
        if (pluginName(key) !== "group") return false;
        const child =
            ctx && (ctx.scope as LoaderScope)[Loader.kRecord]?.[key]?.ctx;
        return Object.entries(record(value) ?? {}).some(
            ([key, item]) =>
                !key.startsWith("$") && this.containsAuth(key, item, child),
        );
    }

    private checkPluginKey(
        key: string,
        parent: Record<string, unknown>,
        privileged: boolean,
    ) {
        const name = pluginName(key);
        if (!name || key.startsWith("$") || unsafeKeys.has(name))
            throw new Error("插件配置键无效。");
        if (
            privileged ||
            isPackageName(name) ||
            Object.hasOwn(parent, key) ||
            Object.hasOwn(parent, `~${key}`)
        )
            return;
        const packages = this.ctx.console.services.packages as
            | PackageProvider
            | undefined;
        if (!packages?.knownPaths.has(name))
            throw new Error("插件路径未收录。");
    }

    private checkMutation(client: Client, action: string, args: unknown[]) {
        const [parent, key, value] = args;
        if (typeof parent !== "string") throw new Error("插件路径无效。");
        const privileged = this.isSuperAdmin(client);
        if (action === "meta") {
            const [config, target, ctx] = this.resolveConfig(parent);
            validateValues(key, config[target], privileged);
            if (!privileged && this.containsAuth(target, config[target], ctx))
                throw new Error("只有超级管理员可以修改认证配置。");
            return;
        }
        if (typeof key !== "string") throw new Error("插件配置键无效。");
        const scope = this.resolveFork(parent);
        if (!scope) throw new Error("plugin not found");
        this.checkPluginKey(key, scope.config, privileged);
        const currentKey = Object.hasOwn(scope.config, key) ? key : `~${key}`;
        const current = scope.config[currentKey];
        const changesConfig = action === "reload" || action === "unload";
        if (
            !privileged &&
            (this.containsAuth(currentKey, current, scope.ctx) ||
                (changesConfig && this.containsAuth(key, value)))
        )
            throw new Error("只有超级管理员可以修改认证配置。");
        if (!changesConfig) return;
        validateValues(value, current, privileged);
        if (pluginName(key) === "group") {
            this.checkGroupKeys(record(value), record(current), privileged);
        }
    }

    private checkGroupKeys(
        next: Record<string, unknown> | undefined,
        previous: Record<string, unknown> | undefined,
        privileged: boolean,
    ) {
        for (const [key, value] of Object.entries(next ?? {})) {
            if (key.startsWith("$")) continue;
            this.checkPluginKey(key, previous ?? {}, privileged);
            if (pluginName(key) === "group")
                this.checkGroupKeys(
                    record(value),
                    record(previous?.[key]),
                    privileged,
                );
        }
    }

    /**
     * 递归过滤并整理某层上下文的插件配置，得到可安全下发给前端的副本。
     *
     * - 过滤掉内部保留键（`$` 开头，如 `$folded`）；
     * - 剔除 `$if` 条件不成立的插件项（停用插件以 `~` 前缀 + `$if-disabled`
     *   表示，`isTruthyLike` 为假说明该项已不被加载）；
     * - 对 `group:xxx` 分组键递归处理其子插件。
     *
     * @param plugins 某层上下文的 plugins 配置对象
     * @param ctx 该层对应的运行时上下文（用于查找 fork 记录）
     */
    getGroup(
        plugins: Record<string, unknown> | undefined,
        ctx: Context | undefined,
        hideAuth = false,
    ) {
        const result = { ...plugins };
        for (const key in plugins ?? {}) {
            if (key.startsWith("$")) continue;
            // 配置值本质是任意 JSON 对象（插件配置或嵌套分组），此处按字典收窄使用
            const value = plugins?.[key] as Record<string, unknown> | undefined;
            const name = pluginName(key);
            if (hideAuth && this.isAuthNode(key, value, ctx)) {
                delete result[key];
                continue;
            }

            if (!this.loader.isTruthyLike(value?.["$if"])) {
                // $if-disabled 的插件不应显示在配置树中
                // https://github.com/koishijs/webui/issues/249
                delete result[key];
                continue;
            }

            // 处理插件分组：分组本身是个子上下文，需要递归
            const fork = (ctx?.scope as LoaderScope | undefined)?.[
                Loader.kRecord
            ]?.[key];
            if (name === "group") {
                result[key] = this.getGroup(value, fork?.ctx, hideAuth);
            }
        }
        return result;
    }

    /** 数据服务读取入口：返回去除敏感内部键后的整份应用配置。 */
    override async get(_forced?: boolean, client?: Client) {
        const result: Context.Config = {
            ...this.loader.config,
        };
        result.plugins = this.getGroup(
            result.plugins,
            this.loader.entry,
            !!client && !this.isSuperAdmin(client),
        );
        return result;
    }

    /**
     * 保存全局设置：用前端提交的整份配置替换当前配置（保留原有的 plugins
     * 部分），写回配置文件后执行全量重载（进程内重启全部插件）。
     *
     * @param config 前端提交的应用级配置（不含 plugins）
     */
    async reloadApp(config: Context.Config) {
        delete (config as Record<string, unknown>)["$paths"];
        const plugins = this.loader.config.plugins;
        this.loader.config = config;
        // exactOptionalPropertyTypes 禁止向可选属性显式赋 undefined,
        // 用 Object.assign 保持"以旧 plugins(含 undefined)整体覆盖"的原语义
        Object.assign(this.loader.config, { plugins });
        await this.loader.writeConfig();
        this.loader.fullReload();
    }

    /**
     * 根据路径标识查找对应的 fork 作用域。
     *
     * 前端用"分组路径"（如 `group:abc` 的 `abc`）标识每个上下文：空串代表
     * 根作用域，否则在所有已注册插件的子作用域中按 fork.key 匹配。
     *
     * @param ident 分组路径（空串表示根）
     * @returns 对应的 ForkScope，找不到时返回 undefined
     */
    private resolveFork(ident: string) {
        if (!ident) return this.loader.entry.scope;
        for (const main of this.ctx.registry.values()) {
            for (const fork of main.children) {
                // fork 的 key 由 loader 写入(ForkScope 类型上没有该属性)
                const ref = this.loader.getRefName(fork);
                if (
                    (fork as LoaderScope).key === ident &&
                    ref &&
                    pluginName(ref) === "group"
                )
                    return fork;
            }
        }
        return;
    }

    /**
     * 在配置文件中按路径标识递归定位插件条目。
     *
     * @param ident 插件的路径标识（键去掉 `name:` 前缀后的部分）
     * @param config 当前层级的 plugins 配置（递归时传入分组内部）
     * @returns [所在配置对象, 完整键名] 二元组
     * @throws 找不到时抛出 "plugin not found"
     */
    private resolveConfig(
        ident: string,
        config: Record<string, unknown> | undefined = this.loader.config
            .plugins,
        ctx: Context | undefined = this.loader.entry,
    ): [Record<string, unknown>, string, Context | undefined] {
        if (config) {
            for (const key in config) {
                if (key.startsWith("$")) continue;
                const name = key.split(":", 1)[0] ?? "";
                if (key.slice(name.length + 1) === ident)
                    return [config, key, ctx];
                if (name === "group" || name === "~group") {
                    try {
                        return this.resolveConfig(
                            ident,
                            config[key] as Record<string, unknown> | undefined,
                            (ctx?.scope as LoaderScope | undefined)?.[
                                Loader.kRecord
                            ]?.[key]?.ctx,
                        );
                    } catch {}
                }
            }
        }
        throw new Error("plugin not found");
    }

    /**
     * 更新插件的元数据键（`$` 开头的内部控制字段，如 `$label`、`$collapsed`）。
     *
     * config 中值为 null 的键表示删除；其余键覆盖写入并置于该插件配置的
     * 开头位置。仅写盘（writeConfig(true) 触发静默刷新），不重载插件。
     *
     * @param ident 插件路径标识
     * @param config 待合并的元数据键值对
     */
    async meta(ident: string, config: Record<string, unknown>) {
        if (
            !record(config) ||
            Array.isArray(config) ||
            Object.keys(config).some(
                (key) => !key.startsWith("$") || unsafeKeys.has(key),
            )
        )
            throw new Error("只允许修改以 $ 开头的元数据键。");
        const [parent, key] = this.resolveConfig(ident);
        const target = parent[key] as Record<string, unknown>;
        for (const key of Object.keys(config)) {
            delete target[key];
            if (config[key] === null) {
                delete config[key];
            }
        }
        insertKey(target, config, Object.keys(target));
        await this.loader.writeConfig(true);
    }

    /**
     * （重新）加载插件：用提交的配置替换内存中的插件配置，先热重载再写盘。
     *
     * @param parent 所属分组的路径标识（空串为根）
     * @param key 插件键名（形如 `name:ident`）
     * @param config 新的插件配置
     */
    async reload(parent: string, key: string, config: unknown) {
        const scope = this.resolveFork(parent);
        if (!scope) throw new Error("plugin not found");
        await this.loader.reload(scope.ctx, key, config);
        rename(scope.config, key, key, config);
        await this.loader.writeConfig();
    }

    /**
     * 停用插件：卸载运行时并把配置键改写为 `~` 前缀（保留配置以便再启用）。
     *
     * 传入 index 时（克隆配置场景）把停用键插入到指定位置而非原位重命名。
     *
     * @param parent 所属分组的路径标识
     * @param key 插件键名
     * @param config 停用时保留的插件配置
     * @param index 可选的目标插入位置（在父配置的键序列中的序号）
     */
    async unload(
        parent: string,
        key: string,
        config: Record<string, unknown> = {},
        index?: number,
    ) {
        const scope = this.resolveFork(parent);
        if (!scope) throw new Error("plugin not found");
        this.loader.unload(scope.ctx, key);
        if (index) {
            const rest = Object.keys(scope.config).slice(index);
            insertKey(scope.config, { [`~${key}`]: config }, rest);
        } else {
            rename(scope.config, key, `~${key}`, config);
        }
        await this.loader.writeConfig();
    }

    /**
     * 移除插件：卸载运行时并从配置文件中彻底删除对应键（含 `~` 停用态）。
     *
     * @param parent 所属分组的路径标识
     * @param key 插件键名
     */
    async remove(parent: string, key: string) {
        const scope = this.resolveFork(parent);
        if (!scope) throw new Error("plugin not found");
        this.loader.unload(scope.ctx, key);
        const config = scope.config as Record<string, unknown>;
        delete config[key];
        delete config[`~${key}`];
        await this.loader.writeConfig();
    }

    /**
     * 拖拽移动插件：把插件从 source 分组搬到 target 分组的 index 位置。
     *
     * 分两步：
     * 1. 迁移运行时 fork（改挂父作用域、迁移 disposables、修正原型链，
     *    若注入的服务在两个分组中取值不同则重启该 fork）；
     * 2. 迁移配置键（dropKey 摘出后 insertKey 插入目标位置）。
     *
     * @param source 源分组的路径标识（空串为根）
     * @param key 被移动的插件键名
     * @param target 目标分组的路径标识
     * @param index 目标插入位置（目标分组键序列中的序号）
     */
    async teleport(source: string, key: string, target: string, index: number) {
        const parentS = this.resolveFork(source);
        const parentT = this.resolveFork(target);
        if (!parentS || !parentT) throw new Error("plugin not found");

        // 第一步：迁移运行时 fork（仅在跨分组时需要）
        const fork = (parentS as LoaderScope)[Loader.kRecord]?.[key];
        if (fork && parentS !== parentT) {
            const sourceRecord = ((parentS as LoaderScope)[Loader.kRecord] ??=
                Object.create(null));
            delete sourceRecord[key];
            const targetRecord = ((parentT as LoaderScope)[Loader.kRecord] ??=
                Object.create(null));
            targetRecord[key] = fork;
            remove(parentS.disposables, fork.dispose);
            parentT.disposables.push(fork.dispose);
            fork.parent = parentT.ctx;
            Object.setPrototypeOf(fork.ctx, parentT.ctx);
            fork.ctx.emit("internal/fork", fork);
            // scope 实例是转发到 config 的 Proxy,用 Reflect.get 保持原读取语义
            if (
                Object.keys(fork.runtime.inject).some(
                    (name) =>
                        Reflect.get(parentS, name) !==
                        Reflect.get(parentT, name),
                )
            ) {
                fork.restart();
            }
        }

        // 第二步：迁移配置键，把摘出的键插入目标分组对应位置后写盘
        const temp = dropKey(parentS.config, key);
        const rest = Object.keys(parentT.config).slice(index);
        insertKey(parentT.config, temp, rest);
        await this.loader.writeConfig();
    }
}
