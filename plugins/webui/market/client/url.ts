// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 校验外部链接仅允许 http: 与 https: 协议，阻断来自远端 npm / 市场源的
 * javascript:、data:、vbscript: 等危险协议注入。
 * 不合法或为空时返回 undefined。
 */
export function safeHttpUrl(raw?: string): string | undefined {
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
        const url = new URL(trimmed);
        if (url.protocol === "http:" || url.protocol === "https:") {
            return url.href;
        }
    } catch {
        // 非法 URL 静默降级为无链接
    }
    return undefined;
}
