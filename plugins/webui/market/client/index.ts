// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import {
    type Context,
    type Dict,
    extendLocales,
    global,
    receive,
    router,
    Schema,
    send,
    store,
    useConfig,
} from "@koishi-ce/client";
import type { MarketProvider } from "@koishi-ce/plugin-market";
import type { DependencyMetaKey, RemotePackage } from "@koishi-ce/registry";
import { defineComponent, h, watch } from "vue";
import Confirm from "./components/confirm.vue";
import Install from "./components/install.vue";
import Market from "./components/market.vue";
import Progress from "./components/progress.vue";
import { showConfirm, showManual } from "./components/utils";
import Dependencies from "./dependencies/dependencies.vue";
import type { IgnoreRule } from "./dependencies/ignore-policy";
import extensions from "./extensions";
import "./icons.ts";

import "virtual:uno.css";

declare module "@koishi-ce/client" {
    interface Config {
        market: MarketConfig;
    }
}

interface MarketConfig {
    bulkMode?: boolean;
    removeConfig?: boolean;
    override?: Dict<string>;
    /** 依赖页的逐包忽略更新规则(限时 / 限版本 / 永久) */
    ignoreUpdates?: Dict<IgnoreRule>;
    /** 依赖页的可更新判定是否忽略预发布版本 */
    blockPrerelease?: boolean;
    gravatar?: string;
}

// 依赖页 UI 词典(zh-CN / en-US 两份,键空间 dependencies.*)
const locales = import.meta.glob("./locales/*.yml", {
    eager: true,
    import: "default",
});

// 载荷类型与 node 侧 market 服务 throttle 广播的字段保持一致
receive("market/patch", (data: MarketProvider.Payload) => {
    store.market = {
        ...data,
        data: {
            ...store.market?.data,
            ...data.data,
        },
    };
});

receive(
    "market/registry",
    (data: Dict<Dict<Pick<RemotePackage, DependencyMetaKey>>>) => {
        store.registry = {
            ...store.registry,
            ...data,
        };
    },
);

export default (ctx: Context) => {
    ctx.plugin(extensions);

    extendLocales(ctx, locales);

    ctx.slot({
        type: "welcome-choice",
        component: defineComponent(
            () => () =>
                h(
                    "div",
                    {
                        class: "choice",
                        onClick: () => router.push("/market"),
                    },
                    [
                        h("h2", "浏览插件"),
                        h(
                            "p",
                            "浏览插件市场中的插件，并根据自己的需要安装和配置。",
                        ),
                    ],
                ),
        ),
    });

    ctx.slot({
        type: "global",
        component: Install,
    });

    ctx.slot({
        type: "global",
        component: Confirm,
    });

    ctx.page({
        id: "market",
        path: "/market",
        name: "插件市场",
        icon: "activity:market",
        order: 750,
        authority: 4,
        component: Market,
    });

    ctx.settings({
        id: "market",
        title: "插件市场设置",
        schema: Schema.object({
            market: Schema.object({
                bulkMode: Schema.boolean()
                    .default(false)
                    .description("批量操作模式。"),
                removeConfig: Schema.union([
                    Schema.const(undefined).description("每次询问"),
                    Schema.const(true).description("总是"),
                    Schema.const(false).description("从不"),
                ]).description("移除插件时是否移除其已经存在的配置。"),
                override: Schema.dict(String).hidden(),
                ignoreUpdates: Schema.dict(
                    Schema.object({
                        until: Schema.number().role("time"),
                        version: Schema.string(),
                    }),
                ).hidden(),
                blockPrerelease: Schema.boolean()
                    .default(false)
                    .description("依赖页的可更新判定忽略预发布版本。"),
                gravatar: Schema.string().description("Gravatar 镜像地址。"),
            }),
        }),
    });

    const config = useConfig();

    if (!global.static) {
        ctx.slot({
            type: "status-right",
            component: Progress,
            order: 10,
        });

        ctx.page({
            id: "dependencies",
            path: "/dependencies",
            name: "依赖管理",
            icon: "activity:deps",
            order: 700,
            authority: 4,
            fields: ["dependencies", "registry"],
            component: Dependencies,
        });
    }

    ctx.action("market.refresh", {
        shortcut: "ctrl+r",
        disabled: () => {
            const id = router.currentRoute.value?.meta?.activity?.id;
            return id !== "market" && id !== "dependencies";
        },
        action: (_scope) => send("market/refresh"),
    });

    ctx.action("market.install", {
        disabled: () => !Object.keys(config.value.market.override ?? {}).length,
        action() {
            showConfirm.value = true;
        },
    });

    ctx.action("dependencies.manual", {
        action() {
            showManual.value = true;
        },
    });

    ctx.menu("dependencies", [
        {
            id: ".upgrade",
            icon: "rocket",
            label: "全部更新",
        },
        {
            id: "market.install",
            icon: "check",
            label: "应用更改",
        },
        {
            id: ".manual",
            icon: "add",
            label: "手动添加",
        },
        {
            id: "market.refresh",
            icon: "refresh",
            label: "刷新",
            type: () =>
                !store.market || store.market.progress < store.market.total
                    ? "spin disabled"
                    : "",
        },
    ]);

    ctx.effect(() => {
        return watch(
            () => store.dependencies,
            (value) => {
                if (!value || !config.value.market) return;
                for (const key in config.value.market.override) {
                    if (value[key]?.workspace) {
                        delete config.value.market.override[key];
                    } else if (
                        !config.value.market.override[key] &&
                        !value[key]
                    ) {
                        // package to be removed has been removed
                        delete config.value.market.override[key];
                    } else if (
                        value[key]?.request ===
                        config.value.market.override[key]
                    ) {
                        // package has been installed to the right version
                        delete config.value.market.override[key];
                    }
                }
            },
            { immediate: true },
        );
    });
};
