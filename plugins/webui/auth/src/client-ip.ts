// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

function normalizeIp(value: string) {
    const ip = value.trim();
    const family = isIP(ip);
    if (family === 4) return ip;
    if (family !== 6 || ip.includes("%")) return;

    const hostname = new URL(`http://[${ip}]`).hostname.slice(1, -1);
    const [, highHex, lowHex] =
        /^::ffff:([\da-f]+):([\da-f]+)$/.exec(hostname) ?? [];
    if (highHex === undefined || lowHex === undefined) return hostname;
    const high = Number.parseInt(highHex, 16);
    const low = Number.parseInt(lowHex, 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export function proxyTrust(trustedProxies: string[] = []) {
    const trusted = new Set(trustedProxies.map(normalizeIp).filter(Boolean));
    return (address: string) => trusted.has(normalizeIp(address));
}

export function clientIpResolver(trustedProxies?: string[]) {
    const trusted = proxyTrust(trustedProxies);
    return ({ socket, headers }: IncomingMessage) => {
        const remote = normalizeIp(socket.remoteAddress ?? "");
        const forwarded = headers["x-forwarded-for"];
        if (!remote || !trusted(remote) || !forwarded) return remote ?? "";

        // 从直连代理向外回溯，遇到第一个不受信任的来源即停止。
        const hops = forwarded.toString().split(",");
        for (let index = hops.length - 1; index >= 0; index--) {
            const hop = normalizeIp(hops[index] ?? "");
            if (!hop) return remote;
            if (!trusted(hop) || index === 0) return hop;
        }
        return remote;
    };
}
