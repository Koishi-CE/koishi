// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * Satori 内部路由（InternalRouter）与 JSON/FormData 编解码工具（JsonForm）。
 *
 * 用于处理 `internal:` 协议的内部 API 与临时资源访问。
 */
import type { HTTP } from "@cordisjs/plugin-http";
import type { Response } from "@satorijs/protocol";
import { type Context, Service } from "cordis";
import { type Dict, remove, valueMap } from "cosmokit";
import { type Key, pathToRegexp } from "path-to-regexp";
import type { Bot } from "./bot.ts";

/** 内部路由请求对象。 */
export interface InternalRequest<C extends Context, P = Dict<string>> {
    bot: Bot<C>;
    method: HTTP.Method;
    params: P;
    query: URLSearchParams;
    headers: Dict<string>;
    body: ArrayBuffer;
}

/** 内部路由条目（使用双向协变方法签名以支持具体路径参数类型回调）。 */
export interface InternalRoute<C extends Context> {
    regexp: RegExp;
    keys: Key[];
    callback(request: InternalRequest<C, never>): Promise<Response>;
}

type Upper =
    | "A"
    | "B"
    | "C"
    | "D"
    | "E"
    | "F"
    | "G"
    | "H"
    | "I"
    | "J"
    | "K"
    | "L"
    | "M"
    | "N"
    | "O"
    | "P"
    | "Q"
    | "R"
    | "S"
    | "T"
    | "U"
    | "V"
    | "W"
    | "X"
    | "Y"
    | "Z";

type Lower =
    | "a"
    | "b"
    | "c"
    | "d"
    | "e"
    | "f"
    | "g"
    | "h"
    | "i"
    | "j"
    | "k"
    | "l"
    | "m"
    | "n"
    | "o"
    | "p"
    | "q"
    | "r"
    | "s"
    | "t"
    | "u"
    | "v"
    | "w"
    | "x"
    | "y"
    | "z";

type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

type Take<
    S extends string,
    D extends string,
    O extends string = "",
> = S extends `${infer C extends D}${infer S}`
    ? Take<S, D, `${O}${C}`>
    : [O, S];

type TakeIdent<S extends string> = S extends `"${infer P}"${infer S}`
    ? [P, S]
    : Take<S, Upper | Lower | Digit | "_">;

// path-to-regexp v8 路径参数推导
export type ExtractParams<
    S extends string,
    O extends object = object,
    A extends 0[] = [],
> = S extends `${infer C}${infer S}`
    ? C extends "\\"
        ? S extends `${string}${infer S}`
            ? ExtractParams<S, O, A>
            : O
        : C extends ":" | "*"
          ? TakeIdent<S> extends [
                infer P extends string,
                infer S extends string,
            ]
              ? ExtractParams<
                    S,
                    O &
                        (A["length"] extends 0
                            ? { [K in P]: string }
                            : { [K in P]?: string }),
                    A
                >
              : never
          : C extends "{"
            ? ExtractParams<S, O, [0, ...A]>
            : C extends "}"
              ? A extends [0, ...infer A extends 0[]]
                  ? ExtractParams<S, O, A>
                  : ExtractParams<S, O, A>
              : ExtractParams<S, O, A>
    : O;

/** 内部路由分发器，挂载在 Satori 服务及各 Bot 实例上。 */
export class InternalRouter<C extends Context> {
    public [Service.tracker] = {
        property: "ctx",
    };

    public ctx: Context;
    public routes: InternalRoute<C>[] = [];

    constructor(ctx: Context) {
        this.ctx = ctx;
    }

    define<P extends string>(
        path: P,
        callback: (
            request: InternalRequest<C, ExtractParams<P>>,
        ) => Promise<Response>,
    ) {
        return this.ctx.effect(() => {
            const route: InternalRoute<C> = {
                ...pathToRegexp(path),
                callback,
            };
            this.routes.push(route);
            return () => remove(this.routes, route);
        });
    }

    handle(
        bot: Bot<C>,
        method: HTTP.Method,
        path: string,
        query: URLSearchParams,
        headers: Headers,
        body?: ArrayBuffer,
    ): undefined | Promise<Response> {
        for (const route of this.routes) {
            const capture = route.regexp.exec(path);
            if (!capture) continue;
            const params: Dict<string> = {};
            route.keys.forEach(({ name }, index) => {
                const value = capture[index + 1];
                if (value !== undefined) {
                    params[name] = value;
                }
            });
            return route.callback({
                bot,
                method,
                params: params as never,
                query,
                body: body ?? new ArrayBuffer(0),
                headers: Object.fromEntries(headers.entries()),
            });
        }
        return undefined;
    }
}

interface FormDataLike {
    get(name: string): unknown;
}

function loadJsonForm(
    data: unknown,
    path: string,
    form: FormDataLike,
): unknown {
    const value = form.get(path);
    if (value instanceof File) return value;
    if (!data || typeof data !== "object") return data;
    if (Array.isArray(data)) {
        return data.map((item, index) =>
            loadJsonForm(item, `${path}.${index}`, form),
        );
    }
    return valueMap(data as Dict<unknown>, (item, key) =>
        loadJsonForm(item, `${path}.${key}`, form),
    );
}

function dumpJsonForm(data: unknown, path: string, form: FormData): unknown {
    if (!data || typeof data !== "object") return data;
    if (data instanceof Blob) {
        form.append(path, data);
        return null;
    }
    if (Array.isArray(data)) {
        return data.map((item, index) =>
            dumpJsonForm(item, `${path}.${index}`, form),
        );
    }
    return valueMap(data as Dict<unknown>, (item, key) =>
        dumpJsonForm(item, `${path}.${key}`, form),
    );
}

async function decodeJsonForm(body: JsonForm.Body): Promise<unknown> {
    const type = body.headers.get("content-type");
    if (type?.startsWith("multipart/form-data")) {
        const response = new globalThis.Response(body.body, {
            headers: body.headers,
        });
        const form = await response.formData();
        const json = form.get("$");
        if (typeof json !== "string") {
            throw new Error("Missing JSON payload in multipart form data");
        }
        return loadJsonForm(JSON.parse(json), "$", form);
    }
    if (type?.startsWith("application/json")) {
        return JSON.parse(new TextDecoder().decode(body.body));
    }
    throw new Error(`Unsupported content type: ${type}`);
}

async function encodeJsonForm(data: unknown): Promise<JsonForm.Body> {
    const form = new FormData();
    const json = JSON.stringify(dumpJsonForm(data, "$", form));
    if ([...form.entries()].length) {
        form.append("$", json);
        const request = new Request("stub:", {
            method: "POST",
            body: form,
        });
        return {
            body: await request.arrayBuffer(),
            headers: request.headers,
        };
    }
    const body = new TextEncoder().encode(json).buffer as ArrayBuffer;
    const headers = new Headers({
        "content-type": "application/json",
    });
    return { body, headers };
}

/** 支持附带二进制 Blob 的 JSON / multipart 编解码工具。 */
export const JsonForm = {
    load: loadJsonForm,
    dump: dumpJsonForm,
    decode: decodeJsonForm,
    encode: encodeJsonForm,
};

export namespace JsonForm {
    export interface Body {
        body: ArrayBuffer;
        headers: Headers;
    }
}
