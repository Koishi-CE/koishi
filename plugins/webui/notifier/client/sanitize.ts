// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Notifier 通知元素属性白名单过滤：
 * 防止 Satori 元素树中的 attrs 向 Vue h() 透传 innerHTML / outerHTML /
 * textContent / is / v-html / on* 事件处理器或危险协议 URL，阻断 DOM XSS。
 */

const FORBIDDEN_ATTRS = new Set([
    "innerhtml",
    "outerhtml",
    "textcontent",
    "is",
    "v-html",
]);

const BUTTON_TYPES = new Set([
    "primary",
    "success",
    "warning",
    "danger",
    "info",
    "default",
    "",
]);

const PROGRESS_TYPES = new Set(["line", "circle", "dashboard"]);

const PROGRESS_STATUSES = new Set(["success", "exception", "warning"]);

/** 仅放行 http: / https: 协议的 URL，其余（javascript: / data: 等）一律拒绝。 */
export function isSafeHttpUrl(raw: unknown): raw is string {
    if (typeof raw !== "string") return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    try {
        const url = new URL(trimmed);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

function isSafeDimension(value: unknown): value is string | number {
    if (typeof value === "number") {
        return Number.isFinite(value) && value >= 0;
    }
    if (typeof value === "string") {
        return /^\d+(?:\.\d+)?(?:px|%|em|rem)?$/.test(value.trim());
    }
    return false;
}

function parseFiniteNumber(value: unknown): number | undefined {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

function parseBooleanAttr(value: unknown): boolean | undefined {
    if (typeof value === "boolean") return value;
    if (value === "" || value === "true") return true;
    if (value === "false") return false;
    return undefined;
}

function isDangerousKey(key: string): boolean {
    const lower = key.toLowerCase();
    return FORBIDDEN_ATTRS.has(lower) || lower.startsWith("on");
}

/**
 * 按元素标签白名单过滤 Satori 节点 attrs，仅放行安全属性。
 * 任何黑名单属性（innerHTML / outerHTML / textContent / is / v-html / on*）均会被剔除。
 */
export function sanitizeAttrs(
    type: string,
    attrs: Record<string, unknown> | undefined,
): Record<string, unknown> {
    if (!attrs) return {};
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || isDangerousKey(key)) {
            continue;
        }

        if (type === "img") {
            if (key === "src" && isSafeHttpUrl(value)) {
                result["src"] = value.trim();
            } else if (
                (key === "alt" || key === "title" || key === "class") &&
                typeof value === "string"
            ) {
                result[key] = value;
            } else if (
                (key === "width" || key === "height") &&
                isSafeDimension(value)
            ) {
                result[key] = value;
            }
            continue;
        }

        if (type === "audio") {
            if (key === "src" && isSafeHttpUrl(value)) {
                result["src"] = value.trim();
            } else if (key === "controls") {
                const parsed = parseBooleanAttr(value);
                if (parsed !== undefined) {
                    result["controls"] = parsed;
                }
            } else if (
                (key === "title" || key === "class") &&
                typeof value === "string"
            ) {
                result[key] = value;
            }
            continue;
        }

        if (type === "video") {
            if (key === "src" && isSafeHttpUrl(value)) {
                result["src"] = value.trim();
            } else if (key === "controls") {
                const parsed = parseBooleanAttr(value);
                if (parsed !== undefined) {
                    result["controls"] = parsed;
                }
            } else if (
                (key === "width" || key === "height") &&
                isSafeDimension(value)
            ) {
                result[key] = value;
            } else if (
                (key === "title" || key === "class") &&
                typeof value === "string"
            ) {
                result[key] = value;
            }
            continue;
        }

        if (type === "button") {
            if (
                key === "type" &&
                typeof value === "string" &&
                BUTTON_TYPES.has(value)
            ) {
                result["type"] = value;
            } else if (key === "disabled") {
                const parsed = parseBooleanAttr(value);
                if (parsed !== undefined) {
                    result["disabled"] = parsed;
                }
            }
            continue;
        }

        if (type === "progress") {
            if (
                key === "percentage" ||
                key === "stroke-width" ||
                key === "strokeWidth" ||
                key === "width"
            ) {
                const parsed = parseFiniteNumber(value);
                if (parsed !== undefined) {
                    result[key] = parsed;
                }
            } else if (
                key === "type" &&
                typeof value === "string" &&
                PROGRESS_TYPES.has(value)
            ) {
                result["type"] = value;
            } else if (
                key === "status" &&
                typeof value === "string" &&
                PROGRESS_STATUSES.has(value)
            ) {
                result["status"] = value;
            } else if (
                key === "text-inside" ||
                key === "textInside" ||
                key === "show-text" ||
                key === "showText" ||
                key === "indeterminate" ||
                key === "striped" ||
                key === "striped-flow" ||
                key === "stripedFlow"
            ) {
                const parsed = parseBooleanAttr(value);
                if (parsed !== undefined) {
                    result[key] = parsed;
                }
            }
            continue;
        }

        // 通用文本与容器标签（含 spl）：仅放行 class / title
        if ((key === "class" || key === "title") && typeof value === "string") {
            result[key] = value;
        }
    }

    return result;
}
