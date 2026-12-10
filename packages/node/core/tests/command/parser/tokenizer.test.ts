// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * tokenizer 补充测试：插值还原与插值语法注册。
 *
 * parser.test.ts 覆盖常规词法行为，这里补：
 * - Argv.revert：单引号 token 内的插值不求值，靠 revert 恢复原文；
 * - 全局 interpolate / 实例级 interpolate 两种插值语法注册方式
 *   （实例注册仅对本实例可见，不影响全局默认 tokenizer）。
 */
import { describe, expect, it } from "bun:test";
import { App } from "@koishi-ce/koishi";
import mock from "@koishi-ce/plugin-mock";
import "../../shape.ts";
import { Argv } from "../../../src/command/parser/argv.ts";
import { bracs, Tokenizer } from "../../../src/command/parser/tokenizer.ts";

describe("Tokenizer Interpolation", () => {
    it("单引号内的插值不求值，revert 恢复原文", () => {
        const argv = Argv.parse("'foo $(bar) baz'");
        // parse 后 tokens 恒存在，收窄为局部变量供逐项断言
        const tokens = argv.tokens!;
        expect(tokens).toHaveLength(1);
        // 单引号 token 内容保持原文（含插值语法的字面形式），且已闭合
        expect(tokens[0]).toHaveShape({
            content: "foo $(bar) baz",
            quoted: true,
        });
        // inters 已被 revert 清空（避免后续解析阶段二次求值）
        expect(tokens[0]?.inters).toEqual([]);
    });

    it("双引号内的插值正常记录", () => {
        const argv = Argv.parse('"foo $(bar) baz"');
        const tokens = argv.tokens!;
        // 双引号 token 的插值段被记录到 inters，等待执行阶段求值
        expect(tokens[0]?.inters).toHaveShape([
            { source: "bar", initiator: "$(" },
        ]);
        expect(tokens[0]).toHaveShape({ content: "foo  baz" });
    });

    it("未闭合的单引号按普通字符计回 content", () => {
        // 左引号未闭合时作为普通字符保留，插值偏移随之修正
        const argv = Argv.parse("'foo$(bar)");
        expect(argv.tokens![0]).toHaveShape({
            content: "'foo$(bar)",
            quoted: false,
        });
    });

    it("全局 interpolate 注册新的插值语法", () => {
        Argv.interpolate("%", ")");
        try {
            const argv = Argv.parse("a%(echo b)c");
            const tokens = argv.tokens!;
            // "%" 起始、")" 终止的插值段被切出，剩余内容拼回 token
            expect(tokens[0]).toHaveShape({ content: "ac" });
            expect(tokens[0]?.inters).toHaveLength(1);
            expect(tokens[0]?.inters[0]).toHaveShape({
                initiator: "%",
                pos: 1,
            });
        } finally {
            // 清理全局注册，避免污染其它用例
            delete bracs["%"];
        }
    });

    it("实例级 interpolate 仅本实例可见", () => {
        const tokenizer = new Tokenizer();
        tokenizer.interpolate("%", ")");
        // 实例上注册的语法可解析
        const local = tokenizer.parse("x%(y)z");
        expect(local.tokens![0]?.inters).toHaveShape([{ initiator: "%" }]);
        // 全局默认 tokenizer 不受实例注册影响："%" 不被当作插值
        const global = Argv.parse("x%(y)z");
        expect(global.tokens).toHaveShape([{ content: "x%(y)z" }]);
        expect(global.tokens![0]?.inters).toEqual([]);
    });

    it("自定义解析器的插值段", () => {
        const tokenizer = new Tokenizer();
        tokenizer.interpolate("%", "", (source) => ({
            source,
            tokens: [
                {
                    content: source,
                    quoted: true,
                    terminator: "",
                    inters: [],
                },
            ],
        }));
        const argv = tokenizer.parse("a%hello b");
        // 自定义 parse 接管子段解析，子 argv 原样记录进 inters
        expect(argv.tokens![0]?.inters).toHaveShape([
            { source: "hello b", initiator: "%" },
        ]);
    });

    // upstream: koishijs/koishi#1541——插值递归会对已预处理的文本再次
    // h.parse/escape/unescape，元素在插值内部或之后均被破坏
    describe("插值与消息元素", () => {
        const IMG = '<img src="https://koishi.js.org/x.gif"/>';

        it("插值内部的元素内容不失真", () => {
            const argv = Argv.parse(`echo $(echo ${IMG})`);
            const inter = argv.tokens![1]?.inters[0];
            expect(inter?.tokens).toHaveShape([
                { content: "echo" },
                { content: IMG },
            ]);
        });

        it("插值之后的元素保持单一 token", () => {
            const argv = Argv.parse(`echo foo $(bar) ${IMG}`);
            const tokens = argv.tokens!;
            // 第三个 token 是插值段：content 为空，子 argv 在 inters
            expect(tokens[2]).toHaveShape({ content: "" });
            expect(tokens[2]?.inters[0]).toHaveShape({
                source: "bar",
                initiator: "$(",
            });
            // 插值之后紧跟的元素不被插值子层的解析拆碎
            expect(tokens[3]).toHaveShape({ content: IMG });
        });
    });

    describe("插值深度与执行次数上限（防解析与执行 DoS）", () => {
        it("超过最大嵌套深度（5 层）的 $(...) 停止递归且不栈溢出", () => {
            // 构造 20 层嵌套：$(echo $(echo ... ok ...))
            const depth = 20;
            const input = `${"$(echo ".repeat(depth)}ok${")".repeat(depth)}`;
            const argv = Argv.parse(input);
            let level = 0;
            let cur: Argv | undefined = argv;
            while (cur?.tokens) {
                const next: Argv | undefined = cur.tokens.find(
                    (t) => t.inters.length > 0,
                )?.inters[0];
                if (!next) break;
                level++;
                cur = next;
            }
            expect(level).toBe(Tokenizer.MAX_INTERPOLATION_DEPTH);
        });

        it("单条消息超过最大插值数量（16 个）时截断后续插值解析", () => {
            const input = Array.from(
                { length: 30 },
                (_, i) => `$(echo ${i})`,
            ).join(" ");
            const argv = Argv.parse(input);
            const totalInters = (argv.tokens ?? []).reduce(
                (sum, token) => sum + token.inters.length,
                0,
            );
            expect(totalInters).toBe(Tokenizer.MAX_INTERPOLATION_COUNT);
        });

        it("session.execute 对手工构造的超深与超量插值树施加深度和预算上限", async () => {
            const app = new App();
            app.plugin(mock);
            let execCount = 0;
            app.command("ping [msg]").action((_argv, msg) => {
                execCount++;
                return msg ?? "pong";
            });
            await app.start();
            try {
                const bot = app.bots[0];
                if (!bot) throw new Error("mock bot missing");
                const session = bot.session({
                    type: "message",
                    user: { id: "100" },
                    channel: { id: "c1", type: 0 },
                });
                // 构造 25 个并列插值节点，绕过 Tokenizer 直接传入 execute
                const manyArgv: Argv = {
                    tokens: [
                        {
                            content: "ping",
                            quoted: false,
                            terminator: " ",
                            inters: [],
                        },
                        {
                            content: "",
                            quoted: false,
                            terminator: "",
                            inters: Array.from({ length: 25 }, () => ({
                                tokens: [
                                    {
                                        content: "ping",
                                        quoted: false,
                                        terminator: "",
                                        inters: [],
                                    },
                                ],
                                pos: 0,
                                initiator: "$(",
                            })),
                        },
                    ],
                };
                await session.execute(manyArgv);
                // 外层 1 次 + 最多 16 次插值执行
                expect(execCount).toBe(17);

                // 构造 10 层深手工嵌套插值树
                execCount = 0;
                let nested: Argv = {
                    tokens: [
                        {
                            content: "ping",
                            quoted: false,
                            terminator: "",
                            inters: [],
                        },
                    ],
                };
                for (let i = 0; i < 10; i++) {
                    nested = {
                        tokens: [
                            {
                                content: "ping",
                                quoted: false,
                                terminator: " ",
                                inters: [],
                            },
                            {
                                content: "",
                                quoted: false,
                                terminator: "",
                                inters: [
                                    { ...nested, pos: 0, initiator: "$(" },
                                ],
                            },
                        ],
                    };
                }
                await session.execute(nested);
                // 顶层 1 次 + 最多 5 层嵌套
                expect(execCount).toBe(6);
            } finally {
                await app.stop();
            }
        });
    });
});
