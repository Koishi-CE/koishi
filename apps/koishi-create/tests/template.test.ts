// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, test } from "bun:test";
import { renderManifest } from "../src/index.ts";
import {
    baseManifest,
    buildUpstreamOverrides,
    templateFiles,
} from "../src/template.ts";

test("内置模板依赖纯度：不含任何 @koishijs / koishi-plugin 官方生态包", () => {
    const { dependencies, devDependencies } = baseManifest();
    // 六个上游名是刻意的 npm alias 占位（koishi 裸名 / @koishijs/plugin-console /
    // @koishijs/core / @koishijs/loader / @koishijs/client / @koishijs/components），
    // 其余必须是 @koishi-ce 作用域
    const guarded = new Set([
        "koishi",
        "@koishijs/plugin-console",
        "@koishijs/core",
        "@koishijs/loader",
        "@koishijs/client",
        "@koishijs/components",
    ]);
    for (const key of Object.keys(dependencies ?? {})) {
        expect(guarded.has(key) || key.startsWith("@koishi-ce/")).toBe(true);
    }
    for (const key of Object.keys(devDependencies ?? {})) {
        expect(key === "@types/bun" || key.startsWith("@koishi-ce/")).toBe(
            true,
        );
    }
});

test("内置模板 packageManager 钉 Bun，脚本用 Bun Shell 环境变量前缀", () => {
    const manifest = baseManifest();
    const { scripts } = manifest as unknown as {
        scripts: Record<string, string>;
    };
    // 本项目只支持 Bun 运行时：packageManager 形如 bun@1.x.y
    expect(manifest["packageManager"] ?? "").toMatch(/^bun@\d+\.\d+\.\d+/);
    // cross-env 已移除：bun run 走 Bun Shell，环境变量前缀天然跨平台
    expect(scripts["dev"]).toBe("NODE_ENV=development koishi start");
    expect(JSON.stringify(manifest)).not.toContain("cross-env");
});

test("内置模板提供插件开发全链脚本入口（koishi-scripts 子命令形态）", () => {
    const { scripts } = baseManifest() as unknown as {
        scripts: Record<string, string>;
    };
    // 插件开发链 = devDep @koishi-ce/scripts 的 koishi-scripts CLI 子命令；
    // new 用主命令名 setup（new/create/init 是 koishi-scripts 的别名）
    expect(scripts["new"]).toBe("koishi-scripts setup");
    expect(scripts["clone"]).toBe("koishi-scripts clone");
    // update 是白名单安全更新（只碰 @koishi-ce/*，替代裸 bun update）
    expect(scripts["update"]).toBe("koishi-scripts update");
    expect(scripts["build"]).toBe("koishi-scripts build");
    expect(scripts["release:version"]).toBe("koishi-scripts version");
    // release 链 = version → build → publish 三环串联（前环自引用脚本）
    expect(scripts["release"]).toBe(
        "bun run release:version && bun run build && koishi-scripts publish",
    );
    expect(scripts["release:dryrun"]).toBe(
        "bun run release:version && bun run build && koishi-scripts publish --dry-run",
    );
});

test("内置模板以 npm alias 钉住 koishi 裸名，版本保持 4.18.x 冻结线", () => {
    const request = baseManifest().dependencies?.["koishi"];
    expect(typeof request).toBe("string");
    // alias 形态 npm:@koishi-ce/koishi-shim@^4.18.x——版本若漂出 ^4 区间，
    // 上游插件的 peer `koishi ^4` 判定为不满足，market UI 会试图改写它
    expect(request ?? "").toMatch(/^npm:@koishi-ce\/koishi-shim@\^4\./);
});

test("内置模板钉住 console / core / loader 上游 peer 名，防 Bun 自动装官方全家桶", () => {
    const { dependencies } = baseManifest();
    // CE webui 插件 peer ^5.30.11：alias 版本冻结 5.30.x 线
    expect(dependencies?.["@koishijs/plugin-console"]).toBe(
        "npm:@koishi-ce/console-shim@^5.30.11",
    );
    // @koishi-ce/loader 的 peer 精确锁 4.18.11：alias 必须逐字相等（不带 ^）
    expect(dependencies?.["@koishijs/core"]).toBe(
        "npm:@koishi-ce/koishi-shim@4.18.11",
    );
    // config / hmr 插件的 loader peer：koishi-shim 是 core + loader 的合并
    // 再导出（与上游 koishi 主包同构），4.18.11 满足 ^4.6.11
    expect(dependencies?.["@koishijs/loader"]).toBe(
        "npm:@koishi-ce/koishi-shim@^4.18.11",
    );
    // webui 插件把 client 写进 dependencies 的形态（napuketto 实证）：
    // 版本冻结 5.30.x 线满足 ^5.x，官方 client（连带 components）不再落盘
    expect(dependencies?.["@koishijs/client"]).toBe(
        "npm:@koishi-ce/client-shim@^5.30.11",
    );
    // 官方 client 的硬依赖、插件生态常直接依赖；冻结 1.5.x 线满足 ^1.5
    expect(dependencies?.["@koishijs/components"]).toBe(
        "npm:@koishi-ce/components-shim@^1.5.22",
    );
});

test("内置模板静态文件齐备，koishi.yml 预配 market 镜像源", () => {
    for (const file of [
        ".env",
        ".gitignore",
        "koishi.yml",
        "tsconfig.json",
        "README.md",
    ]) {
        expect(templateFiles[file]?.length ?? 0).toBeGreaterThan(0);
    }
    expect(templateFiles["koishi.yml"]).toContain(
        "endpoint: https://registry.koishi.chat/index.json",
    );
});

test("koishi.yml 的监听地址与自动打开均为环境变量插值：默认行为不变，容器可覆盖", () => {
    const yml = templateFiles["koishi.yml"] ?? "";
    // 默认仍是仅本机监听；容器设 KOISHI_HOST=0.0.0.0 才能被端口映射访问
    expect(yml).toContain("host: \"${{ env.KOISHI_HOST ?? '127.0.0.1' }}\"");
    // console.open 必须按字面比较 "0" / "false"：字符串 "0" 在 JS 中为真值
    expect(yml).toContain("env.KOISHI_CONSOLE_OPEN");
    expect(yml).toContain("!== '0'");
    expect(yml).toContain("!== 'false'");
});

test("koishi.yml 预写策略：sqlite 默认启用开箱数据库，非必需件与官方 adapter 保持 ~ 禁用", () => {
    const yml = templateFiles["koishi.yml"] ?? "";
    // 配置页导出形态：插件键带 uid 实例后缀，分组带 $collapsed / $label 元数据
    expect(yml).toMatch(/database-sqlite:[a-z0-9]{6}:/);
    expect(yml).toContain("$collapsed: true");
    expect(yml).toContain("$label: ");
    // 依赖数据库但非必需 / 暂无需启用的 CE 插件：预装但 ~ 禁用
    for (const name of [
        "~admin",
        "~bind",
        "~broadcast",
        "~callme",
        "~auth",
        "~inspect",
        "~server-temp",
        "~mock",
    ]) {
        expect(yml).toContain(name);
    }
    // 随模板默认启用的 CE 插件（含 sqlite 数据库）：条目存在且无 ~ 前缀
    for (const name of [
        "database-sqlite",
        "dataview",
        "analytics",
        "rate-limit",
        "echo",
        "assets-local",
        "status",
        "sandbox",
        "theme-vanilla",
        "welcome",
    ]) {
        expect(yml).toContain(name);
        expect(yml).not.toContain(`~${name}`);
    }
    // database-sqlite 依赖在册（随模板预装，启用即得数据库）
    expect(
        baseManifest().dependencies?.["@koishi-ce/plugin-database-sqlite"],
    ).toBe("^1.0.0");
    // 官方 adapter 只以 ~ 禁用条目预写（未预装，市场装后启用）；
    // 未再分发的 database（mongo / mysql / postgres）不再预写占位条目
    for (const name of [
        "~adapter-discord",
        "~adapter-telegram",
        "~adapter-qq",
    ]) {
        expect(yml).toContain(name);
    }
    expect(yml).not.toContain("database-mongo");
    // 模板依赖里不得出现官方 adapter / database 包名（只预写不预装）。
    // 断言只扫 dependencies——overrides 的键含官方名是重写所需，属预期
    expect(JSON.stringify(baseManifest().dependencies)).not.toContain(
        "adapter-",
    );
    expect(JSON.stringify(baseManifest().dependencies)).not.toContain(
        "@koishijs/plugin-database-",
    );
});

function isYamlMapping(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

test("koishi.yml 预写条目与模板依赖对账：CE 插件必须在册，官方 adapter 只预写不预装", () => {
    const config: unknown = Bun.YAML.parse(templateFiles["koishi.yml"] ?? "");
    if (!isYamlMapping(config) || !isYamlMapping(config["plugins"])) {
        throw new Error("koishi.yml 缺少 plugins 映射");
    }
    const pluginKeys = Object.entries(config["plugins"]).flatMap(
        ([key, value]) => {
            if (!key.startsWith("group:")) return [key];
            if (!isYamlMapping(value)) {
                throw new Error(`koishi.yml 插件分组 ${key} 必须是映射`);
            }
            return Object.keys(value);
        },
    );
    const names = pluginKeys.flatMap((key) => {
        const name = /^~?([a-z][a-z0-9-]*):[a-z0-9]{6}$/.exec(key)?.[1];
        return name ? [name] : [];
    });
    expect(names.length).toBeGreaterThan(40);
    const manifest = baseManifest();
    const installed = {
        ...manifest.dependencies,
        ...manifest.devDependencies,
    };
    for (const name of names) {
        const pkg = `@koishi-ce/plugin-${name}`;
        if (name.startsWith("adapter-")) {
            // 未再分发的官方 adapter：占位条目而已，预装反成死依赖
            expect(installed[pkg]).toBeUndefined();
            continue;
        }
        // 启用与否都随模板预装——缺依赖则新项目开箱 failed to resolve
        //（welcome 独立插件化时曾漏装依赖，此对账即为防再犯）
        expect(installed[pkg]).toBe("^1.0.0");
    }
    // 反向对账：生产依赖里的 CE 插件都必须有 yml 条目，不许装而未预写
    for (const key of Object.keys(manifest.dependencies ?? {})) {
        if (!key.startsWith("@koishi-ce/plugin-")) continue;
        const name = key.slice("@koishi-ce/plugin-".length);
        expect(names).toContain(name);
    }
});

test("renderManifest 渲染内置模板：常规改写生效，prod 模式保留 koishi alias", () => {
    const output = JSON.parse(renderManifest(baseManifest(), "my-app", false));
    expect(output.name).toBe("my-app");
    expect(output.private).toBe(true);
    expect(output.version).toBe("0.0.0");
    expect(output.scripts.start).toBe("koishi start");
    expect(output.packageManager).toMatch(/^bun@/);
    expect(output.dependencies.koishi).toBe(
        "npm:@koishi-ce/koishi-shim@^4.18.11",
    );
    // workspaces 是 globstar + 负向排除形态：external 任意深度（含克隆的
    // monorepo 子包）都是成员，node_modules 排除搬迁残留——配置页的
    // 「添加插件」列表按同一份声明展开收录，写法回退即嵌套不可见
    expect(output.workspaces).toEqual([
        "plugins/*",
        "external/**",
        "!external/**/node_modules/**",
    ]);

    const prod = JSON.parse(renderManifest(baseManifest(), "my-app", true));
    expect("workspaces" in prod).toBe(false);
    expect("devDependencies" in prod).toBe(false);
    // 四个上游名 alias 是运行时依赖，prod 模式下必须原样保留
    expect(prod.dependencies.koishi).toBe(
        "npm:@koishi-ce/koishi-shim@^4.18.11",
    );
    expect(prod.dependencies["@koishijs/plugin-console"]).toBe(
        "npm:@koishi-ce/console-shim@^5.30.11",
    );
    expect(prod.dependencies["@koishijs/core"]).toBe(
        "npm:@koishi-ce/koishi-shim@4.18.11",
    );
    expect(prod.dependencies["@koishijs/loader"]).toBe(
        "npm:@koishi-ce/koishi-shim@^4.18.11",
    );
});

test("内置模板 overrides 兜底层：42 个上游名/裸名强制重定向 CE 包", () => {
    const table = baseManifest().overrides ?? {};
    expect(Object.keys(table)).toHaveLength(42);
    const keys = Object.keys(table);
    // 核心九名（钉名六行之外由 overrides 补齐覆盖面）
    expect(table["koishi"]).toBe("npm:@koishi-ce/koishi@^1.0.0");
    expect(table["@koishijs/core"]).toBe("npm:@koishi-ce/koishi@^1.0.0");
    expect(table["@koishijs/loader"]).toBe("npm:@koishi-ce/koishi@^1.0.0");
    expect(table["@koishijs/utils"]).toBe("npm:@koishi-ce/utils@^1.0.0");
    expect(table["@koishijs/i18n-utils"]).toBe(
        "npm:@koishi-ce/i18n-utils@^1.0.0",
    );
    expect(table["@koishijs/client"]).toBe("npm:@koishi-ce/client@^1.0.0");
    expect(table["@koishijs/components"]).toBe(
        "npm:@koishi-ce/components@^1.0.0",
    );
    expect(table["@koishijs/console"]).toBe("npm:@koishi-ce/console@^1.0.0");
    expect(table["@koishijs/registry"]).toBe("npm:@koishi-ce/registry@^1.0.0");
    // CE 原创与无第三方声明证据的裸名社区对应物不进清单（不拦官方生态的
    // 真实依赖）：welcome / theme-vanilla 是 CE 原创；cron 上游虽是裸名社区
    // 包 koishi-plugin-cron，但未收进按需增补的裸名社区表
    expect(keys.includes("@koishijs/plugin-welcome")).toBe(false);
    expect(keys.includes("@koishijs/plugin-theme-vanilla")).toBe(false);
    expect(keys.includes("@koishijs/plugin-cron")).toBe(false);
    expect(keys.includes("koishi-plugin-cron")).toBe(false);
    // 裸名社区包按需收录：CE 以 @koishi-ce/plugin-<名> 改名再分发，第三方插件
    // 的 peer 声明（market-tracker 声明了 koishi-plugin-puppeteer）无归属时
    // 包管理器会自动装下官方实现，故须顶替
    expect(table["koishi-plugin-puppeteer"]).toBe(
        "npm:@koishi-ce/plugin-puppeteer@^1.0.0",
    );
    // plugin-assets 的 CE 对应物无 plugin 前缀
    expect(table["@koishijs/plugin-assets"]).toBe(
        "npm:@koishi-ce/assets@^1.0.0",
    );
    // 全部值为 npm:@koishi-ce/ 前缀，键为 koishi 裸名、@koishijs/ 上游名，
    // 或按需收录的裸名社区包（当前仅 koishi-plugin-puppeteer）
    const renamedCommunityKeys = ["koishi-plugin-puppeteer"];
    for (const key of keys) {
        expect(
            key === "koishi" ||
                key.startsWith("@koishijs/") ||
                renamedCommunityKeys.includes(key),
        ).toBe(true);
        expect(table[key]).toMatch(/^npm:@koishi-ce\//);
    }
    // buildUpstreamOverrides 与 baseManifest().overrides 同源
    expect(buildUpstreamOverrides()).toEqual(table);
    // renderManifest 全程透传 overrides（prod 模式也不删）
    const prod = JSON.parse(renderManifest(baseManifest(), "my-app", true));
    expect(prod.overrides).toEqual(table);
});
