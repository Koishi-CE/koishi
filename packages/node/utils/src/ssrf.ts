// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * SSRF 防护工具模块：校验远端 URL 协议与解析后的目标 IP，
 * 拦截环回、私网、链路本地/云元数据、未指定及 IPv4 映射 IPv6 等非公网地址。
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/** DNS 查询单条记录 */
export interface DnsLookupRecord {
    address: string;
    family: number;
}

/** 公网 URL 校验选项 */
export interface AssertPublicUrlOptions {
    /** 是否允许访问私网/本地地址（默认 false） */
    allowPrivateNetwork?: boolean | undefined;
    /** 可选的自定义 DNS 解析器（主要用于单元测试注入） */
    lookup?:
        | ((hostname: string) => Promise<readonly DnsLookupRecord[]>)
        | undefined;
}

/** 校验 IPv4 四个八位组是否属于非公网（私有/环回/链路本地/保留）地址 */
function isPrivateIpv4Octets(
    a: number,
    b: number,
    c: number,
    _d: number,
): boolean {
    // 0.0.0.0/8（本网络 / 未指定）
    if (a === 0) return true;
    // 10.0.0.0/8（RFC 1918 私网）
    if (a === 10) return true;
    // 100.64.0.0/10（RFC 6598 CGNAT 共享地址）
    if (a === 100 && b >= 64 && b <= 127) return true;
    // 127.0.0.0/8（环回）
    if (a === 127) return true;
    // 169.254.0.0/16（链路本地与云元数据 169.254.169.254）
    if (a === 169 && b === 254) return true;
    // 172.16.0.0/12（RFC 1918 私网）
    if (a === 172 && b >= 16 && b <= 31) return true;
    // 192.0.0.0/24（IETF 协议保留）
    if (a === 192 && b === 0 && c === 0) return true;
    // 192.0.2.0/24（TEST-NET-1）
    if (a === 192 && b === 0 && c === 2) return true;
    // 192.168.0.0/16（RFC 1918 私网）
    if (a === 192 && b === 168) return true;
    // 198.18.0.0/15（网络基准测试）
    if (a === 198 && (b === 18 || b === 19)) return true;
    // 198.51.100.0/24（TEST-NET-2）
    if (a === 198 && b === 51 && c === 100) return true;
    // 203.0.113.0/24（TEST-NET-3）
    if (a === 203 && b === 0 && c === 113) return true;
    // 224.0.0.0/4（组播）及 240.0.0.0/4（保留 / 广播）
    if (a >= 224) return true;
    return false;
}

/** 解析点分十进制 IPv4 为四个八位组，格式非法返回 null */
function parseIpv4(addr: string): [number, number, number, number] | null {
    const parts = addr.split(".");
    if (parts.length !== 4) return null;
    const octets: number[] = [];
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null;
        const num = Number(part);
        if (num < 0 || num > 255) return null;
        octets.push(num);
    }
    return [octets[0] ?? 0, octets[1] ?? 0, octets[2] ?? 0, octets[3] ?? 0];
}

/**
 * 将 IPv6 地址（含 `::` 压缩与末尾嵌入式 IPv4）展开为 8 个 16-bit 整数。
 * 解析失败时返回 null。
 */
function expandIpv6(addr: string): number[] | null {
    let normalized = addr.toLowerCase();
    // 处理末尾嵌入式 IPv4（如 ::ffff:127.0.0.1 或 ::127.0.0.1）
    const lastColon = normalized.lastIndexOf(":");
    if (lastColon !== -1 && normalized.includes(".")) {
        const ipv4Part = normalized.slice(lastColon + 1);
        const octets = parseIpv4(ipv4Part);
        if (!octets) return null;
        const hi = ((octets[0] << 8) | octets[1]).toString(16);
        const lo = ((octets[2] << 8) | octets[3]).toString(16);
        normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
    }

    const halves = normalized.split("::");
    if (halves.length > 2) return null;

    const parseSide = (side: string): number[] | null => {
        if (!side) return [];
        const parts = side.split(":");
        const nums: number[] = [];
        for (const part of parts) {
            if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
            nums.push(Number.parseInt(part, 16));
        }
        return nums;
    };

    if (halves.length === 1) {
        const groups = parseSide(halves[0] ?? "");
        if (groups?.length !== 8) return null;
        return groups;
    }

    const left = parseSide(halves[0] ?? "");
    const right = parseSide(halves[1] ?? "");
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

/** 从两个 16-bit IPv6 分组中提取内嵌 IPv4 并判断是否非公网 */
function isPrivateEmbeddedIpv4(hi: number, lo: number): boolean {
    return isPrivateIpv4Octets(
        (hi >> 8) & 0xff,
        hi & 0xff,
        (lo >> 8) & 0xff,
        lo & 0xff,
    );
}

/**
 * 判断给定 IP（IPv4 或 IPv6，含方括号/Zone ID/IPv4-mapped IPv6）是否属于非公网地址。
 * 格式非法的输入按不安全处理（fail-closed，返回 true）。
 */
export function isPrivateIp(rawIp: string): boolean {
    let ip = rawIp.trim().toLowerCase();
    if (ip.startsWith("[") && ip.endsWith("]")) {
        ip = ip.slice(1, -1);
    }
    const zoneIndex = ip.indexOf("%");
    if (zoneIndex !== -1) {
        ip = ip.slice(0, zoneIndex);
    }

    const family = isIP(ip);
    if (family === 4) {
        const octets = parseIpv4(ip);
        if (!octets) return true;
        return isPrivateIpv4Octets(octets[0], octets[1], octets[2], octets[3]);
    }

    if (family === 6) {
        const g = expandIpv6(ip);
        if (!g) return true;
        const g0 = g[0] ?? 0;
        const g1 = g[1] ?? 0;
        const g2 = g[2] ?? 0;
        const g3 = g[3] ?? 0;
        const g4 = g[4] ?? 0;
        const g5 = g[5] ?? 0;
        const g6 = g[6] ?? 0;
        const g7 = g[7] ?? 0;

        // ::/128（未指定）与 ::1/128（环回）
        if (
            g0 === 0 &&
            g1 === 0 &&
            g2 === 0 &&
            g3 === 0 &&
            g4 === 0 &&
            g5 === 0 &&
            g6 === 0 &&
            (g7 === 0 || g7 === 1)
        ) {
            return true;
        }
        // ::ffff:0:0/96（IPv4-mapped IPv6，如 ::ffff:127.0.0.1 / ::ffff:7f00:1）
        if (
            g0 === 0 &&
            g1 === 0 &&
            g2 === 0 &&
            g3 === 0 &&
            g4 === 0 &&
            g5 === 0xffff
        ) {
            return isPrivateEmbeddedIpv4(g6, g7);
        }
        // ::ffff:0:0:0/96（IPv4-translated）
        if (
            g0 === 0 &&
            g1 === 0 &&
            g2 === 0 &&
            g3 === 0 &&
            g4 === 0xffff &&
            g5 === 0
        ) {
            return isPrivateEmbeddedIpv4(g6, g7);
        }
        // ::/96（已废弃 IPv4-compatible，如 ::127.0.0.1）
        if (
            g0 === 0 &&
            g1 === 0 &&
            g2 === 0 &&
            g3 === 0 &&
            g4 === 0 &&
            g5 === 0
        ) {
            return true;
        }
        // 64:ff9b::/96 与 64:ff9b:1::/48（NAT64）
        if (g0 === 0x0064 && g1 === 0xff9b) {
            if (g2 === 1) return true;
            if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
                return isPrivateEmbeddedIpv4(g6, g7);
            }
        }
        // 100::/64（Discard-Only）
        if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
            return true;
        }
        // 2001:db8::/32（文档保留）
        if (g0 === 0x2001 && g1 === 0x0db8) {
            return true;
        }
        // 2002::/16（6to4，校验内嵌 IPv4）
        if (g0 === 0x2002) {
            return isPrivateEmbeddedIpv4(g1, g2);
        }
        // fc00::/7（ULA 唯一本地地址）
        if ((g0 & 0xfe00) === 0xfc00) {
            return true;
        }
        // fe80::/10（链路本地地址）与 fec0::/10（已废弃站点本地地址）
        if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
            return true;
        }
        // ff00::/8（组播地址）
        if ((g0 & 0xff00) === 0xff00) {
            return true;
        }
        return false;
    }

    // 非法 IP 一律按非公网拦截
    return true;
}

/**
 * 校验远端 URL 协议（仅允许 http/https）并解析 DNS 拦截全部非公网 IP。
 *
 * @throws 当 URL 非法、协议不受支持、DNS 解析失败或命中私网/保留 IP 时抛错
 */
export async function assertPublicUrl(
    rawUrl: string,
    options?: AssertPublicUrlOptions,
): Promise<URL> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error(`Invalid URL: ${rawUrl}`);
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
    }

    if (options?.allowPrivateNetwork) {
        return parsed;
    }

    let host = parsed.hostname.toLowerCase();
    if (host.startsWith("[") && host.endsWith("]")) {
        host = host.slice(1, -1);
    }
    if (!host) {
        throw new Error("URL hostname is empty");
    }
    if (host === "localhost" || host.endsWith(".localhost")) {
        throw new Error(`Blocked private host: ${host}`);
    }

    // 主机名本身是 IP 字面量时直接校验
    if (isIP(host) !== 0) {
        if (isPrivateIp(host)) {
            throw new Error(`Blocked private IP: ${host}`);
        }
        return parsed;
    }

    const resolver =
        options?.lookup ??
        ((hostname: string) =>
            dnsLookup(hostname, { all: true, verbatim: true }));

    const records = await resolver(host);
    if (records.length === 0) {
        throw new Error(`Failed to resolve host: ${host}`);
    }
    for (const record of records) {
        if (isPrivateIp(record.address)) {
            throw new Error(
                `Blocked private IP ${record.address} for host ${host}`,
            );
        }
    }

    return parsed;
}
