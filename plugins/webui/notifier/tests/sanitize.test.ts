// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { describe, expect, it } from "bun:test";
import { sanitizeAttrs } from "../client/sanitize.ts";

describe("notifier sanitizeAttrs", () => {
    it("严格剔除 innerHTML / outerHTML / textContent / is / v-html 与各类 on* 事件属性", () => {
        const safe = sanitizeAttrs("div", {
            class: "notice",
            title: "提示",
            innerHTML: "<img src=x onerror=alert(1)>",
            outerHTML: "<script>alert(1)</script>",
            textContent: "hack",
            is: "script",
            "v-html": "<b>x</b>",
            onclick: "alert(1)",
            onClick: () => {},
            onMouseover: "alert(1)",
            style: "color:red",
        });
        expect(safe).toEqual({
            class: "notice",
            title: "提示",
        });
    });

    it("img / audio / video 仅放行 http/https src 与安全展示属性", () => {
        expect(
            sanitizeAttrs("img", {
                src: "https://example.com/a.png",
                alt: "图",
                width: "120px",
                height: 80,
                onerror: "alert(1)",
                innerHTML: "x",
            }),
        ).toEqual({
            src: "https://example.com/a.png",
            alt: "图",
            width: "120px",
            height: 80,
        });

        expect(
            sanitizeAttrs("img", {
                src: "javascript:alert(1)",
                alt: "bad",
            }),
        ).toEqual({
            alt: "bad",
        });

        expect(
            sanitizeAttrs("video", {
                src: "data:text/html,<script>",
                controls: "true",
                width: 320,
            }),
        ).toEqual({
            controls: true,
            width: 320,
        });
    });

    it("button 仅放行白名单 type 与 disabled", () => {
        expect(
            sanitizeAttrs("button", {
                type: "primary",
                disabled: "true",
                onClick: "id-1",
                innerHTML: "<svg onload=alert(1)>",
            }),
        ).toEqual({
            type: "primary",
            disabled: true,
        });

        expect(
            sanitizeAttrs("button", {
                type: "evil-type",
            }),
        ).toEqual({});
    });

    it("progress 仅放行数值、枚举与布尔属性", () => {
        expect(
            sanitizeAttrs("progress", {
                percentage: "50",
                status: "success",
                "stroke-width": 8,
                indeterminate: "true",
                innerHTML: "x",
                onclick: "alert(1)",
            }),
        ).toEqual({
            percentage: 50,
            status: "success",
            "stroke-width": 8,
            indeterminate: true,
        });

        expect(
            sanitizeAttrs("progress", {
                percentage: "NaN",
                status: "invalid",
            }),
        ).toEqual({});
    });
});
