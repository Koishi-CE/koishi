// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { expect, it } from "bun:test";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { clientIpResolver } from "../src/client-ip.ts";

function request(
    remoteAddress: string | undefined,
    forwarded: string | string[],
) {
    const socket = new Socket();
    Object.defineProperty(socket, "remoteAddress", {
        value: remoteAddress,
    });
    const message = new IncomingMessage(socket);
    message.headers["x-forwarded-for"] = forwarded;
    return message;
}

it("默认忽略转发头并归一化等价 IP", () => {
    const resolve = clientIpResolver();
    expect(resolve(request("::ffff:192.0.2.1", "198.51.100.1"))).toBe(
        "192.0.2.1",
    );
    expect(resolve(request("2001:0db8:0:0:0:0:0:1", "198.51.100.1"))).toBe(
        "2001:db8::1",
    );
    expect(resolve(request(undefined, "198.51.100.1"))).toBe("");
});

it("只越过显式信任的代理，忽略未知节点追加的地址", () => {
    const resolve = clientIpResolver(["::ffff:c000:201", "2001:db8::1"]);
    expect(
        resolve(
            request("192.0.2.1", [
                "203.0.113.1",
                "198.51.100.1, 2001:db8:0::1",
            ]),
        ),
    ).toBe("198.51.100.1");
    expect(resolve(request("192.0.2.1", "203.0.113.1, invalid"))).toBe(
        "192.0.2.1",
    );
    expect(resolve(request("192.0.2.2", "203.0.113.1, 2001:db8::1"))).toBe(
        "192.0.2.2",
    );
});
