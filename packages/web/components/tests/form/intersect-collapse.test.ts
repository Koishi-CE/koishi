// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { afterAll, afterEach, expect, it, mock } from "bun:test";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import type { Schema, SchemaBase } from "schemastery-vue/client";
import { compileScript, compileTemplate, parse } from "vue/compiler-sfc";

const { window } = new JSDOM("", {
    pretendToBeVisual: true,
});
const globals = {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    MouseEvent: window.MouseEvent,
    SVGElement: window.SVGElement,
    getComputedStyle: window.getComputedStyle,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
};
const previousGlobals = new Map(
    Object.keys(globals).map((key) => [
        key,
        Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
);
Object.assign(globalThis, globals);
afterAll(() => {
    window.close();
    for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

// 单独打包 Vue，避免复用其他测试在无 DOM 时加载的运行时。
const { outputs } = await Bun.build({
    entrypoints: [import.meta.path],
    target: "bun",
    plugins: [
        {
            name: "表单组件测试",
            setup(build) {
                build.onLoad(
                    { filter: /[\\/]intersect-collapse\.test\.ts$/ },
                    () => ({
                        contents: `
					export { createApp, h, nextTick, ref } from "vue";
					export { createI18n } from "vue-i18n";
					export { default as ElementPlus } from "element-plus";
					export { default as Markdown } from "../../src/display/markdown.ts";
					export { default as installForm, Schema as S, form } from "../../src/form/index.ts";
				`,
                        loader: "js",
                        resolveDir: import.meta.dir,
                    }),
                );
                build.onResolve(
                    { filter: /^schemastery-vue\/client$/ },
                    () => ({
                        path: join(
                            import.meta.dir,
                            "../../src/form/schemastery-runtime.ts",
                        ),
                    }),
                );
                build.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
                    const { descriptor, errors } = parse(
                        await Bun.file(path).text(),
                        {
                            filename: path,
                        },
                    );
                    if (errors.length) throw new Error(errors.join("\n"));
                    if (!descriptor.script && !descriptor.scriptSetup) {
                        const { code, errors } = compileTemplate({
                            id: path,
                            filename: path,
                            source: descriptor.template?.content ?? "",
                        });
                        if (errors.length) throw new Error(errors.join("\n"));
                        return {
                            contents: `${code}\nexport default { render };`,
                            loader: "js",
                        };
                    }
                    const { content } = compileScript(descriptor, {
                        id: path,
                        inlineTemplate: true,
                    });
                    return { contents: content, loader: "ts" };
                });
                build.onLoad({ filter: /\.scss$/ }, () => ({
                    contents: "",
                    loader: "js",
                }));
            },
        },
    ],
});

const bundle = outputs[0];
if (!bundle) throw new Error("表单测试构建没有输出");
const bundleUrl = URL.createObjectURL(bundle);
const {
    createApp,
    h,
    nextTick,
    ref,
    createI18n,
    ElementPlus,
    Markdown,
    installForm,
    S,
    form,
} = (await import(bundleUrl)) as Pick<
    typeof import("vue"),
    "createApp" | "h" | "nextTick" | "ref"
> &
    Pick<typeof import("vue-i18n"), "createI18n"> & {
        ElementPlus: typeof import("element-plus")["default"];
        Markdown: typeof import("../../src/display/markdown.ts")["default"];
        installForm: typeof import("../../src/form/index.ts")["default"];
        S: typeof import("../../src/form/index.ts")["Schema"];
        form: typeof import("../../src/form/index.ts")["form"];
    };
URL.revokeObjectURL(bundleUrl);

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

function mountForm(
    schema: Schema,
    value: unknown,
    options: {
        initial?: unknown;
        disabled?: boolean;
        prefix?: string;
        extra?: object;
    } = {},
    componentName = "k-schema",
) {
    const host = document.createElement("div");
    const model = ref(value);
    const i18n = createI18n({
        legacy: false,
        locale: "zh-CN",
    });
    const app = createApp({
        render: () =>
            h(app.component(componentName)!, {
                schema,
                modelValue: model.value,
                "onUpdate:modelValue": (next: unknown) => {
                    model.value = next;
                },
                ...options,
            }),
    });
    app.use(i18n);
    app.use(installForm);
    app.use(ElementPlus);
    app.component("k-markdown", Markdown);

    app.mount(host);
    unmount = () => app.unmount();
    return { host, model };
}

it("默认收起普通对象和嵌套交叉分组，解析多语言标题并跳过隐藏分组", () => {
    const object = S.object({ alpha: S.string() })
        .description({
            "zh-CN": "中文分组",
            "en-US": "Localized group",
        })
        .collapse();
    const nested = S.intersect([S.object({ beta: S.string() }).collapse()])
        .description("嵌套分组")
        .collapse();
    const schema = S.intersect([
        object,
        nested,
        S.object({ secret: S.string() })
            .description("隐藏分组")
            .collapse()
            .hidden(),
        S.object({ always: S.string() }).description("普通分组"),
    ]);
    // 模拟配置页接收服务端序列化的 schema，仅安装共享表单组件。
    const { host } = mountForm(
        JSON.parse(JSON.stringify(schema)),
        { alpha: "a", beta: "b", always: "c" },
        {},
        "k-form",
    );

    const groups = [...host.querySelectorAll("details")];
    expect(
        groups.map((group) => group.querySelector("summary")?.textContent),
    ).toEqual(["中文分组", "嵌套分组", "配置分组"]);
    expect(groups.every((group) => !group.open)).toBe(true);
    groups[0]?.querySelector("summary")?.click();
    expect(groups[0]?.open).toBe(true);
    expect(groups[1]?.querySelector("details")).toBe(groups[2]);
    expect(host.textContent).not.toContain("隐藏分组");
    expect(host.textContent).toContain("普通分组");
    expect(object.meta.collapse).toBe(true);
    expect(nested.meta.description).toBe("嵌套分组");
});

it("交叉分支共享扁平配置并向上转发编辑", async () => {
    const schema = S.intersect([
        S.object({ alpha: S.string() }).collapse(),
        S.intersect([S.object({ beta: S.string() })]).collapse(),
    ]);
    const { host, model } = mountForm(
        schema,
        { alpha: "a", beta: "b" },
        {
            initial: { alpha: "a", beta: "b" },
            prefix: "config.",
        },
    );
    const groups = host.querySelectorAll("details");
    expect(groups[1]?.textContent).toContain("config.beta");
    const input = groups[1]?.querySelector<HTMLInputElement>(
        ".k-schema-right input",
    );
    expect(input?.value).toBe("b");
    if (!input) throw new Error("找不到嵌套分组的输入框");
    input.value = "更新";
    input.dispatchEvent(new window.Event("input"));
    await nextTick();
    expect(model.value).toEqual({ alpha: "a", beta: "更新" });

    model.value = { alpha: "a", beta: "外层更新" };
    await nextTick();
    expect(input.value).toBe("外层更新");
});

it("普通交叉表单沿用原生渲染，具名对象保留展开编辑按钮", () => {
    const schema = S.intersect([
        S.object({
            foo: S.object({ alpha: S.string() }).collapse(),
        }).description("普通分组"),
    ]);
    const { host } = mountForm(schema, {
        foo: { alpha: "a" },
    });

    expect(host.querySelector("details")).toBeNull();
    expect(host.querySelector("h2")?.textContent).toBe("普通分组");
    expect(host.textContent).toContain("展开以编辑");
});

it("具名交叉属性沿用展开编辑按钮，展开后仍可独立折叠子分组", async () => {
    const schema = S.object({
        foo: S.intersect([
            S.object({ alpha: S.string() }).collapse(),
        ]).collapse(),
    });
    const { host } = mountForm(schema, {
        foo: { alpha: "a" },
    });
    const expand = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "展开以编辑",
    );
    expect(expand).toBeDefined();
    expand?.click();
    await nextTick();
    expect(host.querySelector("details")?.open).toBe(false);
    expect(
        host.querySelector(".k-schema-group")?.classList.contains("collapsed"),
    ).toBe(false);
});

it("自定义角色收到折叠后的元数据及原样传入的表单参数", () => {
    const role = "参数探针";
    const branch = S.object({ alpha: S.string() })
        .role(role)
        .description("标题")
        .collapse();
    const initial = { alpha: "初始值" };
    const extra = { foldable: false, changed: true };
    const received = mock((_props: Record<string, unknown>) => null);
    const extension: SchemaBase.Extension = {
        type: "object",
        role,
        component: {
            props: ["schema", "initial", "disabled", "prefix", "extra"],
            setup: (props: Record<string, unknown>) => () => received(props),
        },
    };
    form.extensions.add(extension);
    try {
        mountForm(
            S.intersect([branch]),
            {},
            {
                initial,
                disabled: true,
                prefix: "config.",
                extra,
            },
        );
        expect(received.mock.calls[0]?.[0]).toMatchObject({
            schema: {
                meta: { role, description: "", collapse: false },
            },
            initial,
            disabled: true,
            prefix: "config.",
            extra,
        });
        expect(branch.meta).toMatchObject({
            role,
            description: "标题",
            collapse: true,
        });
    } finally {
        form.extensions.delete(extension);
    }
});

it("扩展只匹配含折叠子分支的交叉表单，包括配置缺省时", () => {
    const extension = [...form.extensions].find(
        (item) => item.type === "intersect" && item.important,
    );
    expect(extension?.validate?.(undefined, S.intersect([S.object({})]))).toBe(
        false,
    );
    expect(
        extension?.validate?.(
            undefined,
            S.intersect([S.object({}).collapse()]),
        ),
    ).toBe(true);
});
