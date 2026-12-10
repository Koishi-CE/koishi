// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * market 服务端输入校验：
 * - npm 包名严格白名单（防路径穿越、SSRF 路径注入与原型污染）；
 * - 依赖版本 spec 白名单（仅放行合法 semver 范围/版本号/dist-tag，拒绝 file:/git+/http: 等外部协议）；
 * - 远端 registry / search endpoint 仅放行 http: 与 https: 协议。
 */
import { validRange } from "semver";

/** 严格 npm 包名正则（小写字母、数字与合法符号，支持单层 @scope/name）。 */
const NPM_PACKAGE_NAME_RE =
    /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** 原型污染危险键名黑名单。 */
const FORBIDDEN_PACKAGE_NAMES = new Set([
    "__proto__",
    "constructor",
    "prototype",
]);

/** 合法 npm dist-tag 形态（如 latest、next、beta、rc-1 等，不含协议冒号与路径符）。 */
const DIST_TAG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

/** 校验是否为合法 npm 包名（拒绝前导 `/`、`..`、空白、原型污染键名等）。 */
export function isValidPackageName(name: string): boolean {
    if (typeof name !== "string" || name.length === 0 || name.length > 214) {
        return false;
    }
    if (
        name.startsWith("/") ||
        name.includes("..") ||
        /\s/.test(name) ||
        FORBIDDEN_PACKAGE_NAMES.has(name)
    ) {
        return false;
    }
    return NPM_PACKAGE_NAME_RE.test(name);
}

/** 断言包名合法，否则抛出异常。 */
export function assertValidPackageName(name: string): void {
    if (!isValidPackageName(name)) {
        throw new Error(`Invalid package name: ${name}`);
    }
}

/**
 * 校验依赖版本 spec 仅允许合法 semver 范围/版本号或 dist-tag，
 * 拒绝 `file:`、`git+`、`http:`/`https:`、`npm:` 等协议型 spec。
 */
export function isValidDependencySpec(spec: string): boolean {
    if (typeof spec !== "string") return false;
    const trimmed = spec.trim();
    if (!trimmed || trimmed.length > 256) return false;
    // 任何携带协议冒号或路径穿越片段的 spec 一律拒绝
    if (
        trimmed.includes(":") ||
        trimmed.includes("..") ||
        trimmed.includes("/") ||
        trimmed.includes("\\")
    ) {
        return false;
    }
    if (validRange(trimmed) !== null) return true;
    return DIST_TAG_RE.test(trimmed);
}

/** 断言依赖版本 spec 合法，否则抛出异常。 */
export function assertValidDependencySpec(name: string, spec: string): void {
    if (!isValidDependencySpec(spec)) {
        throw new Error(`Invalid version spec for ${name}: ${spec}`);
    }
}

/**
 * 校验配置中的 HTTP endpoint 仅允许 http: / https: 协议。
 * 未配置或空串返回 undefined；非法 URL 或非 http/https 协议抛出异常。
 */
export function assertHttpEndpoint(
    raw: string | undefined,
    label: string,
): string | undefined {
    if (!raw) return undefined;
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new Error(`Invalid ${label}: ${raw}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(
            `Invalid ${label} protocol "${url.protocol}": only http: and https: are allowed`,
        );
    }
    return url.href;
}
