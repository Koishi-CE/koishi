// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * server-temp 插件：在 HTTP 服务上暴露临时文件路由（服务名 server.temp）。
 *
 * 移植自 @cordisjs/plugin-server-temp 并强化安全边界：
 * - start() 时在 `<baseDir>/temp/` 下创建一次性随机目录，stop() 时整体删除；
 * - create() 接受字符串（file: URL 需通过目录白名单与 realpath 边界校验，
 *   http(s) URL 需通过 SSRF 公网 IP 校验并经 ctx.http 以 stream 拉取）、
 *   Buffer 或 Web ReadableStream，强制单文件字节上限、条目数上限与流超时，
 *   落盘并登记路由，返回 { path, url, dispose }；
 * - GET <path>/:name 统一附加 nosniff、attachment 与 sandbox CSP 安全头；
 * - 每个条目由 ctx.effect 托管生命周期，maxAge 到期自动清理
 * （主动调用 entry.dispose() 可提前删除）。
 */

import { createReadStream, type Stats } from "node:fs";
import { mkdir, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { ReadableStream } from "node:stream/web";
import {
    assertPublicUrl,
    type Context,
    type Dict,
    Schema,
    Service,
    sanitize,
    Time,
} from "@koishi-ce/koishi";
// 仅为引入 plugin-server / plugin-http 的模块增强，
// 使下方 ctx.server / ctx.http 的类型可用
import type {} from "@koishi-ce/plugin-http";
import type {} from "@koishi-ce/plugin-server";

// 模块增强指向本仓库的 @koishi-ce/koishi（上游目标 'cordis' 自本插件目录
// 无法经 node_modules 链解析，仓库惯例是服务声明统一聚合在 CE 主包名下）。
// 上游另有的 `namespace Context { interface Server { temp } }` 增强挂在
// cordis 的 Context.Server 上（ctx.server.temp），此处无落点，消费方一律
// 以服务名 `ctx["server.temp"]` 访问。
declare module "@koishi-ce/koishi" {
    interface Context {
        "server.temp": TempServer;
    }
}

/** 单文件默认上限：32 MB */
const DEFAULT_MAX_FILE_SIZE = 32 * 1024 * 1024;
/** 同时存在的最大临时文件条目数默认值 */
const DEFAULT_MAX_ENTRIES = 256;
/** 流读取默认超时：30 秒 */
const DEFAULT_STREAM_TIMEOUT_MS = 30_000;
/** 远端拉取最大重定向次数 */
const MAX_REDIRECTS = 5;

/** 判断目标路径是否严格位于基准目录内部 */
function isPathInside(baseDir: string, targetPath: string): boolean {
    const normBase =
        process.platform === "win32" ? baseDir.toLowerCase() : baseDir;
    const normTarget =
        process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
    const rel = relative(normBase, normTarget);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** 判断 HTTP 状态码是否为重定向 */
function isRedirectStatus(status: number): boolean {
    return (
        status === 301 ||
        status === 302 ||
        status === 303 ||
        status === 307 ||
        status === 308
    );
}

/** 流写入限制选项 */
interface WriteStreamOptions {
    maxFileSize: number;
    timeout: number;
}

/**
 * 把 Web ReadableStream 落盘，强制执行字节数上限与读取超时；
 * 任何异常（超限、超时、上游中断）均会中止流并清理残留临时文件。
 *
 * 不经 Bun.write 的流分支：其对 Web ReadableStream 的支持随运行时版本
 * 而异（旧版会退化为 toString，把 "[object ReadableStream]" 写进文件），
 * 显式经 FileSink 逐块写入在版本间行为一致。
 */
async function writeStream(
    path: string,
    stream: ReadableStream<Uint8Array>,
    options: WriteStreamOptions,
): Promise<void> {
    const writer = Bun.file(path).writer();
    const reader = stream.getReader();
    let totalBytes = 0;
    let timedOut = false;
    let timeoutReject: ((reason: Error) => void) | null = null;

    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutReject = reject;
    });
    // 防止未消费的 rejection 泄漏
    timeoutPromise.catch(() => {});

    const timer = setTimeout(() => {
        timedOut = true;
        timeoutReject?.(
            new Error(`Stream write timed out after ${options.timeout}ms`),
        );
        void reader.cancel().catch(() => {});
    }, options.timeout);

    try {
        while (true) {
            const { done, value } = await Promise.race([
                reader.read(),
                timeoutPromise,
            ]);
            if (timedOut) {
                throw new Error(
                    `Stream write timed out after ${options.timeout}ms`,
                );
            }
            if (done) break;
            const chunk =
                value instanceof Uint8Array ? value : new Uint8Array(value);
            totalBytes += chunk.byteLength;
            if (totalBytes > options.maxFileSize) {
                await reader.cancel().catch(() => {});
                throw new Error(
                    `File size exceeds limit of ${options.maxFileSize} bytes`,
                );
            }
            writer.write(chunk);
        }
        await writer.end();
    } catch (error) {
        await reader.cancel().catch(() => {});
        try {
            await writer.end();
        } catch {}
        await rm(path, { force: true }).catch(() => {});
        throw error;
    } finally {
        clearTimeout(timer);
        reader.releaseLock();
    }
}

/** 临时文件条目：磁盘路径、公网 URL 与清理回调。 */
export interface Entry {
    path: string;
    url: string;
    dispose?: () => void;
}

/**
 * 临时文件服务：向 server 注册 `<path>/:name` 路由，按随机文件名
 * 查表返回文件流；条目到期或上下文销毁时自动清理。
 */
class TempServer extends Service {
    static inject = ["server", "http"];

    // 配置 schema 的值侧由类静态承载（erasableSyntaxOnly 不允许 namespace 内运行时值），
    // 类型侧见下方 namespace TempServer 的 Config
    static Config: Schema<TempServer.Config> = Schema.object({
        path: Schema.string().default("/temp"),
        selfUrl: Schema.string()
            .role("link")
            .description("此服务暴露在公网的地址。缺省时将使用全局配置。"),
        maxAge: Schema.number()
            .default(Time.minute * 5)
            .description("临时文件的默认最大存活时间。"),
        allowedDirs: Schema.array(Schema.string().required())
            .default([])
            .description(
                "允许经 file: URL 暴露的本地目录白名单。留空时仅允许本服务临时目录。",
            ),
        allowPrivateNetwork: Schema.boolean()
            .default(false)
            .description(
                "是否允许拉取内网/本地网络 URL（默认关闭以防止 SSRF）。",
            ),
        maxFileSize: Schema.natural()
            .default(DEFAULT_MAX_FILE_SIZE)
            .description("单个临时文件的最大字节数上限（默认 32 MB）。"),
        maxEntries: Schema.natural()
            .default(DEFAULT_MAX_ENTRIES)
            .description("允许同时存在的最大临时文件条目数（默认 256）。"),
        streamTimeout: Schema.natural()
            .default(DEFAULT_STREAM_TIMEOUT_MS)
            .description(
                "拉取远端流或写入流的最大超时时间（毫秒，默认 30 秒）。",
            ),
    });

    /** 路由前缀（经 sanitize 规整，如 "/temp"） */
    public path: string;

    /** 公网基地址：插件配置缺省时取 server 全局配置的 selfUrl */
    public selfUrl = "";

    /** 一次性工作目录（start 时创建，stop 时删除） */
    public baseDir = "";

    /** 已登记的临时文件条目（键为随机文件名） */
    public entries: Dict<Entry> = Object.create(null);

    public override config: TempServer.Config;

    /** 正在创建中的条目数（与 entries 合计用于防并发绕过条目上限） */
    private pendingCount = 0;

    // constructor 参数属性被 erasableSyntaxOnly 禁止，拆为显式字段赋值
    constructor(ctx: Context, config: TempServer.Config) {
        super(ctx, "server.temp");
        this.config = config;

        const logger = ctx.logger("temp");

        this.path = sanitize(config.path);
        // selfUrl 双重缺省：插件配置 → server 全局配置 → 空串（仅告警）
        this.selfUrl = config.selfUrl || ctx.server.config.selfUrl || "";
        if (!this.selfUrl) {
            logger.warn("missing selfUrl configuration");
        }

        ctx.server.get(`${this.path}/:name`, async (koa) => {
            // noUncheckedIndexedAccess：先取出路由参数判空再查表
            const name = koa.params["name"];
            if (!name) {
                koa.status = 404;
                return;
            }
            logger.debug(name);
            const entry = this.entries[name];
            if (!entry) {
                koa.status = 404;
                return;
            }
            // 校验文件仍然存在且为普通文件，避免异常泄漏或 500
            let fileStats: Stats;
            try {
                fileStats = await stat(entry.path);
            } catch {
                koa.status = 404;
                return;
            }
            if (!fileStats.isFile()) {
                koa.status = 404;
                return;
            }
            // 强制附加安全响应头，防止嗅探与同源脚本执行
            koa.set("X-Content-Type-Options", "nosniff");
            koa.set("Content-Disposition", "attachment");
            koa.set("Content-Security-Policy", "sandbox; default-src 'none'");
            koa.body = createReadStream(entry.path);
        });
    }

    override async start() {
        this.baseDir = `${this.ctx.baseDir}/temp/${crypto.randomUUID()}/`;
        await mkdir(this.baseDir, { recursive: true });
    }

    override async stop() {
        await rm(this.baseDir, {
            recursive: true,
            force: true,
        });
    }

    /**
     * 校验 file: URL 对应的真实本地路径：
     * - 阻断 Windows UNC 路径（非空且非 localhost 的 hostname）；
     * - 经 fs.realpath 解析符号链接，确保目标落在白名单目录（或本服务临时目录）内；
     * - 校验目标为普通文件且不超过 maxFileSize。
     */
    private async resolveAllowedFileUrl(
        parsed: URL,
        maxFileSize: number,
    ): Promise<string> {
        const host = parsed.hostname.toLowerCase();
        if (host !== "" && host !== "localhost") {
            throw new Error(
                `Blocked UNC or remote file URL host: ${parsed.hostname}`,
            );
        }
        const rawPath = Bun.fileURLToPath(parsed);
        if (rawPath.startsWith("\\\\") || rawPath.startsWith("//")) {
            throw new Error(`Blocked UNC file path: ${rawPath}`);
        }

        const realTarget = await realpath(rawPath);

        // 收集允许的基准目录真实路径：始终允许本服务自身的 baseDir，外加显式 allowedDirs
        const allowedRealDirs: string[] = [];
        if (this.baseDir) {
            const realBase = await realpath(this.baseDir).catch(() => null);
            if (realBase) allowedRealDirs.push(realBase);
        }
        for (const dir of this.config.allowedDirs ?? []) {
            if (!dir) continue;
            const resolvedDir = resolve(this.ctx.baseDir, dir);
            const realDir = await realpath(resolvedDir).catch(() => null);
            if (realDir) allowedRealDirs.push(realDir);
        }

        const inAllowedDir = allowedRealDirs.some((dir) =>
            isPathInside(dir, realTarget),
        );
        if (!inAllowedDir) {
            throw new Error(
                `File path is outside allowed directories: ${rawPath}`,
            );
        }

        const fileStats = await stat(realTarget);
        if (!fileStats.isFile()) {
            throw new Error(
                `File URL target is not a regular file: ${rawPath}`,
            );
        }
        if (fileStats.size > maxFileSize) {
            throw new Error(`File size exceeds limit of ${maxFileSize} bytes`);
        }
        return realTarget;
    }

    /**
     * 带 SSRF 防护、重定向复检、超时与 Content-Length 校验的远端流拉取。
     */
    private async fetchRemoteStream(
        rawUrl: string,
        maxFileSize: number,
        timeout: number,
    ): Promise<ReadableStream<Uint8Array>> {
        let currentUrl = rawUrl;
        for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
            const parsed = await assertPublicUrl(currentUrl, {
                allowPrivateNetwork: this.config.allowPrivateNetwork,
            });

            const response = await this.ctx.http(parsed.href, {
                method: "GET",
                responseType: "stream",
                redirect: "manual",
                timeout,
                validateStatus: () => true,
            });

            if (isRedirectStatus(response.status)) {
                await response.data.cancel().catch(() => {});
                const location = response.headers.get("location");
                if (!location) {
                    throw new Error(
                        "Redirect response missing Location header",
                    );
                }
                if (hops === MAX_REDIRECTS) {
                    throw new Error("Too many redirects");
                }
                currentUrl = new URL(location, parsed).href;
                continue;
            }

            if (response.status < 200 || response.status >= 300) {
                await response.data.cancel().catch(() => {});
                throw new Error(
                    `Remote server responded with status ${response.status}`,
                );
            }

            const contentLengthHeader = response.headers.get("content-length");
            if (contentLengthHeader) {
                const declaredLength = Number(contentLengthHeader);
                if (
                    Number.isFinite(declaredLength) &&
                    declaredLength > maxFileSize
                ) {
                    await response.data.cancel().catch(() => {});
                    throw new Error(
                        `File size exceeds limit of ${maxFileSize} bytes`,
                    );
                }
            }

            return response.data;
        }

        throw new Error("Too many redirects");
    }

    /**
     * 创建一个临时文件条目。
     *
     * @param data 文本（file: URL 经白名单与 realpath 校验后复用本地路径，
     *   http(s) URL 经 SSRF 校验与 ctx.http 拉流）、
     *   Buffer 或 Web ReadableStream（Node 侧为 node:stream/web 的流）
     */
    async create(
        data: string | Buffer | ReadableStream<Uint8Array>,
    ): Promise<Entry> {
        const maxEntries = this.config.maxEntries ?? DEFAULT_MAX_ENTRIES;
        const maxFileSize = this.config.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
        const streamTimeout =
            this.config.streamTimeout ?? DEFAULT_STREAM_TIMEOUT_MS;

        const currentCount =
            Object.keys(this.entries).length + this.pendingCount;
        if (currentCount >= maxEntries) {
            throw new Error(
                `Maximum temp entries limit (${maxEntries}) exceeded`,
            );
        }

        this.pendingCount++;
        const name = crypto.randomUUID();
        const url = `${this.selfUrl}${this.path}/${name}`;
        let path: string;
        let ownedByTempDir = false;

        try {
            if (typeof data === "string") {
                let parsed: URL;
                try {
                    parsed = new URL(data);
                } catch {
                    throw new Error(`Invalid URL: ${data}`);
                }
                if (parsed.protocol === "file:") {
                    path = await this.resolveAllowedFileUrl(
                        parsed,
                        maxFileSize,
                    );
                } else {
                    const stream = await this.fetchRemoteStream(
                        data,
                        maxFileSize,
                        streamTimeout,
                    );
                    path = this.baseDir + name;
                    ownedByTempDir = true;
                    await writeStream(path, stream, {
                        maxFileSize,
                        timeout: streamTimeout,
                    });
                }
            } else if (data instanceof Uint8Array) {
                if (data.byteLength > maxFileSize) {
                    throw new Error(
                        `File size exceeds limit of ${maxFileSize} bytes`,
                    );
                }
                path = this.baseDir + name;
                ownedByTempDir = true;
                await Bun.write(path, data);
            } else {
                path = this.baseDir + name;
                ownedByTempDir = true;
                await writeStream(path, data, {
                    maxFileSize,
                    timeout: streamTimeout,
                });
            }
        } finally {
            this.pendingCount--;
        }

        // 条目由 ctx.effect 托管：上下文销毁时随 dispose 清理；
        // dispose 先于 timer 声明，setTimeout 回调异步触发，无 TDZ 风险
        return this.ctx.effect((): Required<Entry> => {
            let disposed = false;
            const dispose = async () => {
                if (disposed) return;
                disposed = true;
                clearTimeout(timer);
                delete this.entries[name];
                if (ownedByTempDir) {
                    await rm(path, { force: true }).catch(() => {});
                }
            };
            const timer = setTimeout(() => void dispose(), this.config.maxAge);
            const entry: Required<Entry> = { path, url, dispose };
            this.entries[name] = entry;
            return entry;
        });
    }
}

namespace TempServer {
    /** 插件配置：路由前缀、公网基地址、存活时间及安全边界限制。 */
    export interface Config {
        path: string;
        selfUrl?: string;
        maxAge?: number;
        /** 允许经 file: URL 暴露的本地目录白名单（默认仅本服务临时目录） */
        allowedDirs?: string[];
        /** 是否允许拉取私网/本地 URL（默认 false） */
        allowPrivateNetwork?: boolean;
        /** 单个临时文件最大字节数（默认 32 MB） */
        maxFileSize?: number;
        /** 同时存在的最大条目数（默认 256） */
        maxEntries?: number;
        /** 流读取/写入最大超时时间（毫秒，默认 30 秒） */
        streamTimeout?: number;
    }
}

export default TempServer;
