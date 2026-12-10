// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";

const cookieName = "koishi-session";

export function hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
}

export function readCookie(request: IncomingMessage): string | undefined {
    const values = request.headers.cookie
        ?.split(";")
        .map((part) => part.trim())
        .filter((part) => part.startsWith(`${cookieName}=`));
    if (values?.length !== 1) return;
    const token = values[0]?.slice(cookieName.length + 1);
    return token && /^[a-zA-Z0-9]{40}$/.test(token)
        ? hashToken(token)
        : undefined;
}

export function requestProtocol(
    { socket, headers }: IncomingMessage,
    trusted: (address: string) => boolean,
) {
    if ("encrypted" in socket && socket.encrypted) return "https";
    if (
        trusted(socket.remoteAddress ?? "") &&
        headers["x-forwarded-proto"] === "https"
    )
        return "https";
    return "http";
}

export function sessionCookie(token: string, expires: number, secure: boolean) {
    const maxAge = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
    return `${cookieName}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}
