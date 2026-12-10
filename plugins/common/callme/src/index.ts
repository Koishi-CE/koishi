// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 称呼设置插件（callme）。
 *
 * 提供 `callme [name]` 指令（别名 `nn`，快捷调用“叫我 …”）：
 * 查询或修改当前用户的昵称（写入数据库 user.name）。
 * 其他插件可监听 `common/callme` 事件校验或拒绝昵称修改。
 */
import { type Context, h, RuntimeError, Schema } from "@koishi-ce/koishi";
import zhCN from "../locales/zh-CN.yml";

// 模块增强：新增 common/callme 事件，监听者返回字符串即可拦截昵称修改。
// Session 用内联 import() 类型引用：本文件对 Session 的唯一使用就在此
// 增强块内，顶层 type import 在多包合并检查（大一统 tsconfig）下会被
// noUnusedLocals 误判为未使用。
declare module "@koishi-ce/koishi" {
    interface Events {
        "common/callme"(
            name: string,
            session: import("@koishi-ce/koishi").Session<"id" | "name">,
            wrapUpdate?: (
                wrapper: (update: () => Promise<void>) => Promise<void>,
            ) => void,
        ): string | undefined | Promise<string | undefined>;
    }
}

/** 配置项（当前无可用配置） */
export type Config = Record<never, never>;

export const name = "callme";
export const inject = ["database"];
export const Config: Schema<Config> = Schema.object({});

export function apply(ctx: Context) {
    ctx.i18n.define("zh-CN", zhCN);

    ctx.command("callme [name:text]")
        .userFields(["id", "name"])
        .alias("nn")
        .shortcut("叫我", { prefix: true, fuzzy: true })
        .action(async ({ session }, name) => {
            if (!session) return;
            const { user } = session;
            if (!user) return;
            if (!name) {
                if (user.name) {
                    return session.text(".current", [session.username]);
                } else {
                    return session.text(".unnamed");
                }
            }

            // 剥离消息元素，只保留纯文本内容（其余元素直接丢弃）
            name = h
                .transform(name, {
                    text: true,
                    default: false,
                })
                .trim();

            if (name === user.name) {
                return session.text(".unchanged");
            } else if (!name) {
                return session.text(".empty");
            }

            // 广播 common/callme 事件：任一监听者返回字符串即视为拦截
            // 昵称重名（duplicate-entry）给出专门提示，其余异常记日志并告知失败
            try {
                let update = async () => {
                    user.name = name;
                    await user.$update();
                };
                const result = await ctx.serial(
                    "common/callme",
                    name,
                    session,
                    (wrapper) => {
                        const previous = update;
                        update = () => wrapper(previous);
                    },
                );
                if (result) return result;
                await update();
                return session.text(".updated", [session.username]);
            } catch (error) {
                if (RuntimeError.check(error, "duplicate-entry")) {
                    return session.text(".duplicate");
                } else {
                    ctx.logger("common").warn(error);
                    return session.text(".failed");
                }
            }
        });
}
