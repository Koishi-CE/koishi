// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, test } from "bun:test";
import { parseOptions } from "../options.ts";

test("旗标：默认全关；全部旗标同时给出时互不干扰", () => {
    expect(parseOptions([])).toEqual({
        dryRun: false,
        commit: false,
        only: [],
    });
    expect(
        parseOptions(["--dry-run", "--only", "@koishi-ce/core", "--commit"]),
    ).toEqual({
        dryRun: true,
        commit: true,
        only: ["@koishi-ce/core"],
    });
});

test("旗标：--only 按逗号切分并去空白", () => {
    expect(
        parseOptions(["--only", "@koishi-ce/core, @koishi-ce/utils "])?.only,
    ).toEqual(["@koishi-ce/core", "@koishi-ce/utils"]);
});

test("旗标：未知旗标 / --only 缺参或值以 -- 开头 / 位置参数 → null", () => {
    expect(parseOptions(["--nope"])).toBeNull();
    expect(parseOptions(["--only"])).toBeNull();
    expect(parseOptions(["--only", "--commit"])).toBeNull();
    expect(parseOptions(["stray"])).toBeNull();
});
