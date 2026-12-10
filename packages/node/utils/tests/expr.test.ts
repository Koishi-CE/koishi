// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 安全表达式求值器（expr.ts / interpolate）单元测试：
 * 覆盖合法配置插值用法与各类 RCE / 原型链 / 全局对象逃逸拦截用例。
 */
import { describe, expect, it } from "bun:test";
import { interpolate } from "@koishi-ce/koishi";

describe("安全表达式求值器（interpolate）", () => {
    describe("合法配置表达式", () => {
        it("支持嵌套自有属性读取、括号索引与可选链", () => {
            const ctx = {
                env: {
                    HOST: "127.0.0.1",
                    PORT: "5140",
                    "DASH-KEY": "ok",
                },
                items: ["a", "b"],
                nested: { deep: { val: 42 } },
            };
            expect(interpolate("${{ env.HOST }}", ctx, "${{", "}}")).toBe(
                "127.0.0.1",
            );
            expect(
                interpolate('${{ env["DASH-KEY"] }}', ctx, "${{", "}}"),
            ).toBe("ok");
            expect(interpolate("${{ items[1] }}", ctx, "${{", "}}")).toBe("b");
            expect(
                interpolate("${{ nested.deep.val }}", ctx, "${{", "}}"),
            ).toBe(42);
            expect(
                interpolate("${{ missing?.deep?.val }}", ctx, "${{", "}}"),
            ).toBeUndefined();
            expect(
                interpolate('${{ nested?.["deep"]?.val }}', ctx, "${{", "}}"),
            ).toBe(42);
        });

        it("支持字面量（字符串转义、数字、布尔、null、undefined）", () => {
            expect(interpolate("{{ 'hello\\nworld' }}", {})).toBe(
                "hello\nworld",
            );
            expect(interpolate('{{ "a\\"b" }}', {})).toBe('a"b');
            expect(interpolate("{{ 3.14 }}", {})).toBe(3.14);
            expect(interpolate("{{ .5 }}", {})).toBe(0.5);
            expect(interpolate("{{ 1e3 }}", {})).toBe(1000);
            expect(interpolate("{{ true }}", {})).toBe(true);
            expect(interpolate("{{ false }}", {})).toBe(false);
            expect(interpolate("{{ null }}", {})).toBeNull();
            expect(interpolate("{{ undefined }}", {})).toBeUndefined();
        });

        it("支持逻辑、比较、一元、三元运算符与括号分组（含短路求值）", () => {
            const ctx = {
                a: 10,
                b: "20",
                flag: false,
                empty: null,
                env: { NODE_ENV: "production" },
            };
            expect(interpolate("{{ !flag }}", ctx)).toBe(true);
            expect(interpolate("{{ +b }}", ctx)).toBe(20);
            expect(interpolate("{{ -a }}", ctx)).toBe(-10);
            expect(interpolate("{{ a < 20 && !flag }}", ctx)).toBe(true);
            expect(interpolate("{{ flag || a === 10 }}", ctx)).toBe(true);
            expect(interpolate("{{ empty ?? 'fallback' }}", ctx)).toBe(
                "fallback",
            );
            expect(interpolate("{{ flag ?? 'fallback' }}", ctx)).toBe(false);
            expect(
                interpolate(
                    "{{ env.NODE_ENV === 'production' ? 'prod' : 'dev' }}",
                    ctx,
                ),
            ).toBe("prod");
            expect(
                interpolate("{{ (a >= 10 && a !== 11) ? 1 : 2 }}", ctx),
            ).toBe(1);
            expect(interpolate("{{ a == '10' }}", ctx)).toBe(true);
            expect(interpolate("{{ a != '11' }}", ctx)).toBe(true);
            // 短路求值：左侧为假时不访问右侧 null.x
            expect(interpolate("{{ empty && empty.x }}", ctx)).toBeNull();
            expect(interpolate("{{ flag ? empty.x : 'safe' }}", ctx)).toBe(
                "safe",
            );
        });
    });

    describe("安全逃逸与代码执行拦截", () => {
        it("禁止访问全局对象（process / globalThis / Bun / Function / eval）", () => {
            expect(interpolate("{{ process }}", {})).toBeUndefined();
            expect(interpolate("{{ process.env }}", {})).toBeUndefined();
            expect(interpolate("{{ globalThis }}", {})).toBeUndefined();
            expect(interpolate("{{ Bun }}", {})).toBeUndefined();
            expect(interpolate("{{ Function }}", {})).toBeUndefined();
            expect(interpolate("{{ eval }}", {})).toBeUndefined();
        });

        it("禁止访问原型链属性（__proto__ / constructor / prototype）", () => {
            const ctx = { env: { FOO: "bar" } };
            expect(interpolate("{{ __proto__ }}", ctx)).toBeUndefined();
            expect(interpolate("{{ constructor }}", ctx)).toBeUndefined();
            expect(interpolate("{{ prototype }}", ctx)).toBeUndefined();
            expect(interpolate("{{ env.__proto__ }}", ctx)).toBeUndefined();
            expect(interpolate("{{ env.constructor }}", ctx)).toBeUndefined();
            expect(
                interpolate('{{ env["constructor"] }}', ctx),
            ).toBeUndefined();
            expect(interpolate('{{ "".constructor }}', ctx)).toBeUndefined();
            expect(interpolate("{{ env.toString }}", ctx)).toBeUndefined();
        });

        it("禁止函数调用、new、赋值、模板字面量及经典 RCE payload", () => {
            let called = false;
            const ctx = {
                fn: () => {
                    called = true;
                    return "pwned";
                },
                env: { FOO: "1" },
            };
            const payloads = [
                "{{ fn() }}",
                "{{ fn }}",
                '{{ constructor.constructor("return process")() }}',
                '{{ this.constructor.constructor("return 1")() }}',
                '{{ env.constructor.constructor("return process")() }}',
                '{{ eval("1+1") }}',
                "{{ new Date() }}",
                '{{ new Function("return 1")() }}',
                "{{ env.FOO = 'hacked' }}",
                "{{ `template` }}",
                "{{ 1; 2 }}",
                "{{ 1, 2 }}",
                "{{ true ? 1 : fn() }}",
            ];
            for (const payload of payloads) {
                expect(interpolate(payload, ctx)).toBeUndefined();
            }
            expect(called).toBe(false);
            expect(ctx.env.FOO).toBe("1");
        });

        it("禁止对非原始值执行数值/关系强制转换（防 valueOf / toString 侧信道）", () => {
            let invoked = false;
            const trap = {
                valueOf() {
                    invoked = true;
                    return 1;
                },
                toString() {
                    invoked = true;
                    return "1";
                },
            };
            expect(interpolate("{{ +trap }}", { trap })).toBeUndefined();
            expect(interpolate("{{ trap > 0 }}", { trap })).toBeUndefined();
            expect(interpolate("{{ trap == 1 }}", { trap })).toBeUndefined();
            expect(invoked).toBe(false);
        });

        it("超深括号嵌套安全返回 undefined 而不栈溢出", () => {
            const deep = `${"(".repeat(200)}1${")".repeat(200)}`;
            expect(interpolate(`{{ ${deep} }}`, {})).toBeUndefined();
        });
    });
});
