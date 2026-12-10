// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { resolve } from "node:path";
import { type Context, type Dict, pick, Schema } from "@koishi-ce/koishi";
import type { DependencyMetaKey, RemotePackage } from "@koishi-ce/registry";
import { gt } from "semver";
import messageZhCN from "../../locales/message.zh-CN.yml";
import schemaZhCN from "../../locales/schema.zh-CN.yml";
import { DependencyService } from "./dependencies/service.ts";
import type { Dependency } from "./dependencies/types.ts";
import { RegistryProvider } from "./deps.ts";
import Installer from "./installer/index.ts";
import MarketProvider from "./market.ts";
import { assertHttpEndpoint, assertValidPackageName } from "./validation.ts";

export * from "../shared/index.ts";
export type { Dependency };
export { DependencyService, Installer, RegistryProvider };

declare module "@koishi-ce/koishi" {
    interface Context {
        installer: Installer;
    }
}

declare module "@koishi-ce/console" {
    namespace Console {
        interface Services {
            dependencies: DependencyService;
            registry: RegistryProvider;
        }
    }

    interface Events {
        "market/install"(deps: Dict<string>, forced?: boolean): Promise<number>;
        "market/registry"(
            names: string[],
        ): Promise<Dict<Dict<Pick<RemotePackage, DependencyMetaKey>>>>;
    }
}

export const name = "market";
// loader 由宿主以 builtin 服务提供，生产恒存在；测试等裸 App 环境可缺席，
// 声明为非必需注入以免 cordis 报「property loader is not registered」
export const inject = {
    http: { required: true },
    loader: { required: false },
};

export const usage = `
如果插件市场页面提示「无法连接到插件市场」，则可以选择一个 Koishi 社区提供的镜像地址，填入下方对应的配置项中。

## 插件市场（填入 search.endpoint）

- Koishi（全球）：https://registry.koishi.chat/index.json
- [t4wefan](https://k.ilharp.cc/2611)（大陆）：https://registry.koishi.t4wefan.pub/index.json
- [Lipraty](https://k.ilharp.cc/3530)（大陆）：https://koi.nyan.zone/registry/index.json
- [itzdrli](https://k.ilharp.cc/9975)（全球）：https://kp.itzdrli.cc
- [Q78KG](https://k.ilharp.cc/10042)（全球）：https://koishi-registry.yumetsuki.moe/index.json

要浏览更多社区镜像，请访问 [Koishi 论坛上的镜像一览](https://k.ilharp.cc/4000)。`;

// ## 软件源（填入 npmRegistryServer）

// - 淘宝（大陆）：https://registry.npmmirror.com
// - 腾讯（大陆）：https://mirrors.cloud.tencent.com/npm
// - npm（全球）：https://registry.npmjs.org
// - yarn（全球）：https://registry.yarnpkg.com

export interface Config {
    registry?: Installer.Config;
    search?: MarketProvider.Config;
}

export const Config: Schema<Config> = Schema.object({
    registry: Installer.Config,
    search: MarketProvider.Config,
}).i18n({
    "zh-CN": schemaZhCN,
});

export function apply(ctx: Context, config: Config) {
    if (!ctx.loader?.writable) {
        return ctx
            .logger("app")
            .warn(
                "@koishijs/plugin-market is only available for json/yaml config file",
            );
    }

    assertHttpEndpoint(config.registry?.endpoint, "registry.endpoint");
    assertHttpEndpoint(config.search?.endpoint, "search.endpoint");

    ctx.plugin(Installer, config.registry);

    ctx.inject(["installer"], (ctx) => {
        ctx.i18n.define("zh-CN", messageZhCN);

        ctx.command("plugin.install <name>", { authority: 4 })
            .alias(".i")
            .action(async ({ session }, name) => {
                if (!session) return;
                if (!name) return session.text(".expect-name");

                // check local dependencies
                const names = ctx.installer.resolveName(name);
                const deps = await ctx.installer.getDeps();
                if (names.find((name) => deps[name]))
                    return session.text(".already-installed");

                // find proper version
                const result = await ctx.installer.findVersion(names);
                if (!result) return session.text(".not-found");

                // set restart message
                ctx.loader.envData.message = {
                    ...pick(session, [
                        "sid",
                        "channelId",
                        "guildId",
                        "isDirect",
                    ]),
                    content: session.text(".success"),
                };
                await ctx.installer.install(result);
                ctx.loader.envData.message = null;
                return session.text(".success");
            });

        ctx.command("plugin.uninstall <name>", { authority: 4 })
            .alias(".r")
            .action(async ({ session }, name) => {
                if (!session) return;
                if (!name) return session.text(".expect-name");

                // check local dependencies
                const names = ctx.installer.resolveName(name);
                const deps = await ctx.installer.getDeps();
                const installed = names.find((name) => deps[name]);
                if (!installed) return session.text(".not-installed");

                await ctx.installer.install({ [installed]: null });
                return session.text(".success");
            });

        ctx.command("plugin.upgrade [name...]", { authority: 4 })
            .alias(".update", ".up")
            .option("self", "-s, --koishi")
            .action(async ({ session, options }, ...names) => {
                if (!session) return;

                async function getPackages(names: string[]) {
                    if (!names.length) return Object.keys(deps);
                    const resolved = names
                        .map((name) => {
                            const names = ctx.installer.resolveName(name);
                            return names.find((name) => deps[name]);
                        })
                        .filter((name): name is string => name !== undefined);
                    if (options?.self) resolved.push("koishi");
                    return resolved;
                }

                // refresh dependencies
                ctx.installer.refresh(true);
                const deps = await ctx.installer.getDeps();
                names = (
                    await getPackages(
                        names.filter((name): name is string => !!name),
                    )
                ).filter((name) => {
                    const { latest, resolved, invalid } = deps[name] ?? {};
                    if (latest === undefined || resolved === undefined)
                        return false;
                    try {
                        return !invalid && gt(latest, resolved);
                    } catch {
                        return false;
                    }
                });
                if (!names.length) return session.text(".all-updated");

                const output = names.map((name) => {
                    const { latest, resolved } = deps[name] ?? {};
                    return `${name}: ${resolved} -> ${latest}`;
                });
                output.unshift(session.text(".available"));
                output.push(session.text(".prompt"));
                await session.send(output.join("\n"));
                const result = await session.prompt();
                const answer = result?.trim();
                if (answer !== "Y" && answer !== "y") {
                    return session.text(".cancelled");
                }

                ctx.loader.envData.message = {
                    ...pick(session, [
                        "sid",
                        "channelId",
                        "guildId",
                        "isDirect",
                    ]),
                    content: session.text(".success"),
                };
                await ctx.installer.install(
                    names.reduce<Dict<string | null>>((result, name) => {
                        const latest = deps[name]?.latest;
                        if (latest !== undefined) result[name] = latest;
                        return result;
                    }, {}),
                );
                ctx.loader.envData.message = null;
                return session.text(".success");
            });
    });

    ctx.inject(["console", "installer"], (ctx) => {
        ctx.plugin(DependencyService);
        ctx.plugin(RegistryProvider);
        ctx.plugin(MarketProvider, config.search);

        ctx.console.addEntry({
            // 路径相对 lib 产物（运行时执行形态）而非 src 源码：本文件在源码里位于
            // src/node（两层），打包后位于 lib（一层），深度不一致，按 lib 计
            dev: resolve(__dirname, "../client/index.ts"),
            prod: resolve(__dirname, "../dist"),
        });

        ctx.console.addListener(
            "market/install",
            async (deps, forced) => {
                const code = await ctx.installer.install(deps, forced);
                ctx.get("console")?.refresh("dependencies");
                ctx.get("console")?.refresh("registry");
                ctx.get("console")?.refresh("packages");
                return code;
            },
            { authority: 4 },
        );

        ctx.console.addListener(
            "market/registry",
            async (names) => {
                if (!Array.isArray(names)) {
                    throw new Error("Invalid package name list");
                }
                for (const pkgName of names) {
                    assertValidPackageName(pkgName);
                }
                const meta = await Promise.all(
                    names.map((name) => ctx.installer.getPackage(name)),
                );
                return Object.fromEntries(
                    meta.map((meta, index) => [names[index], meta]),
                );
            },
            { authority: 4 },
        );
    });
}
