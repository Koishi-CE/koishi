// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { describe, expect, it } from "bun:test";
import { safeHttpUrl } from "../../client/url.ts";

describe("safeHttpUrl", () => {
    it("放行合法 http 与 https 链接", () => {
        expect(safeHttpUrl("https://koishi.chat/docs")).toBe(
            "https://koishi.chat/docs",
        );
        expect(safeHttpUrl("  http://example.com/a?b=1#c  ")).toBe(
            "http://example.com/a?b=1#c",
        );
    });

    it("拒绝危险协议、相对路径与非法 URL", () => {
        for (const raw of [
            undefined,
            "",
            "   ",
            "javascript:alert(1)",
            "JAVASCRIPT:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "vbscript:msgbox(1)",
            "file:///etc/passwd",
            "/relative/path",
            "//evil.com/path",
            "not a url",
        ]) {
            expect(safeHttpUrl(raw)).toBeUndefined();
        }
    });
});
