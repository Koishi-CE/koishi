// SPDX-License-Identifier: MIT
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 本地资源服务插件（assets-local）。
 *
 * assets 服务的第一方实现：把消息中的媒体文件持久化到本地目录
 * （默认 data/assets），并经 plugin-server 暴露为静态文件路由：
 * - GET  <path>：获取存量统计；
 * - GET  <path>/:name：按文件头魔数判定 MIME，仅放行安全媒体白名单，
 *   其余一律降级为附件下载并附加 nosniff 与 sandbox CSP；
 * - POST <path>：强制配置 secret，经 HMAC-SHA256 + 时间戳窗口 +
 *   短期 salt 防重放校验后拉取并持久化远端资源，返回可访问 URL。
 *
 * 缺省 selfUrl（插件与全局均未配置）时静默回退为 file: 协议地址
 * （无服务器场景，不打印提示日志）；启动时自动把旧版 public/ 目录
 * 迁移到数据目录。
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";
import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
import Assets from "@koishi-ce/assets";
import { assertPublicUrl, type Context, Schema } from "@koishi-ce/koishi";
// 仅为引入 plugin-server 的模块增强，使下方 ctx.server 的类型可用
import type {} from "@koishi-ce/plugin-server";
import { sanitize, trimSlash } from "cosmokit";
import { fileTypeFromBuffer } from "file-type";

/** 单文件默认上限：32 MB */
const DEFAULT_MAX_FILE_SIZE = 32 * 1024 * 1024;
/** 存储总容量默认上限：1 GB */
const DEFAULT_MAX_TOTAL_SIZE = 1024 * 1024 * 1024;
/** 每分钟默认最大上传次数 */
const DEFAULT_MAX_UPLOADS_PER_MINUTE = 60;
/** 签名时间戳允许偏移窗口：±5 分钟 */
const MAX_TIMESTAMP_DRIFT_MS = 5 * 60 * 1000;
/** 防重放 salt 缓存最大容量 */
const MAX_SALT_CACHE_SIZE = 10_000;
/** salt 清理定时器周期：1 分钟 */
const SALT_CLEANUP_INTERVAL_MS = 60 * 1000;
/** 远端拉取最大重定向次数 */
const MAX_REDIRECTS = 5;
/** 远端拉取默认超时：30 秒 */
const REMOTE_FETCH_TIMEOUT_MS = 30_000;
/** SHA-256 十六进制摘要正则 */
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
/** 十进制整数时间戳正则 */
const TIMESTAMP_RE = /^\d{1,16}$/;

/** 允许按原样内联返回的安全媒体 MIME 精确白名单 */
const SAFE_INLINE_MIMES = new Set([
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
]);

/** 判断探测到的 MIME 是否允许直接内联展示 */
function isSafeInlineMime(mime: string | undefined): mime is string {
    if (!mime) return false;
    const lower = mime.toLowerCase();
    if (SAFE_INLINE_MIMES.has(lower)) return true;
    return lower.startsWith("audio/") || lower.startsWith("video/");
}

/** 资源安全校验错误（携带对应的 HTTP 状态码） */
class AssetSecurityError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = "AssetSecurityError";
        this.status = status;
    }
}

/** 构造带明确长度前缀与分隔符的 HMAC-SHA256 签名载荷，杜绝字段边界碰撞 */
function buildSignaturePayload(
    url: string,
    filename: string,
    salt: string,
    ts: string,
): string {
    return `${url.length}:${url}\0${filename.length}:${filename}\0${salt.length}:${salt}\0${ts}`;
}

/** 上传请求签名参数 */
export interface UploadSignatureParams {
    url: string;
    file?: string;
    salt: string;
    ts: string;
}

/**
 * 计算 `POST <path>` 上传接口的 HMAC-SHA256 签名。
 * 供客户端调用方（如 assets-remote）与测试对齐签名格式。
 */
export function createUploadSignature(
    secret: string,
    params: UploadSignatureParams,
): string {
    const filename = params.file ?? "";
    const payload = buildSignaturePayload(
        params.url,
        filename,
        params.salt,
        params.ts,
    );
    return createHmac("sha256", secret).update(payload).digest("hex");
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

class LocalAssets extends Assets<LocalAssets.Config> {
    static override inject = ["server", "http"];

    /** 插件配置的 Schema（静态挂载与 koishi 插件约定同构） */
    static override Config: Schema<LocalAssets.Config> = Schema.intersect([
        Schema.object({
            root: Schema.path({
                filters: ["directory"],
                allowCreate: true,
            })
                .default("data/assets")
                .description("本地存储资源文件的相对路径。"),
            path: Schema.string()
                .default("/files")
                .description("静态图片暴露在服务器的路径。"),
            selfUrl: Schema.string()
                .role("link")
                .description(
                    "Koishi 服务暴露在公网的地址。缺省时将使用全局配置。",
                ),
            secret: Schema.string()
                .role("secret")
                .description(
                    "用于验证上传者的密钥，配合 assets-remote 使用。未配置时将拒绝所有上传请求。",
                ),
            maxFileSize: Schema.natural()
                .default(DEFAULT_MAX_FILE_SIZE)
                .description("单个上传文件的最大字节数上限（默认 32 MB）。"),
            maxTotalSize: Schema.natural()
                .default(DEFAULT_MAX_TOTAL_SIZE)
                .description("本地资源存储总容量上限（字节，默认 1 GB）。"),
            maxUploadsPerMinute: Schema.natural()
                .default(DEFAULT_MAX_UPLOADS_PER_MINUTE)
                .description("每分钟允许的最大上传次数（默认 60 次）。"),
            allowPrivateNetwork: Schema.boolean()
                .default(false)
                .description(
                    "是否允许拉取内网/本地地址（默认关闭以防止 SSRF）。",
                ),
        }),
        Assets.Config,
    ]);

    /** 启动任务（存量统计），upload / stats 在其完成后才可用 */
    private _task: Promise<void> = Promise.resolve();
    private _stats: Assets.Stats = {
        assetCount: 0,
        assetSize: 0,
    };

    private path = "";
    private root: string;
    private baseUrl: string;
    private noServer = false;

    /** 短期已使用 salt 集合（salt -> 过期时间戳 ms），用于防重放 */
    private usedSalts = new Map<string, number>();
    /** salt 定期清理定时器 */
    private saltCleanupTimer: ReturnType<typeof setInterval> | null = null;
    /** 滑动 1 分钟窗口的上传时间戳队列，用于速率防护 */
    private uploadTimestamps: number[] = [];

    constructor(ctx: Context, config: LocalAssets.Config) {
        super(ctx, config);

        this.root = resolve(ctx.baseDir, config.root || "data/assets");

        const selfUrl = config.selfUrl || ctx.server.config.selfUrl;
        if (selfUrl) {
            this.path = sanitize(config.path || "/files");
            this.baseUrl = trimSlash(selfUrl) + this.path;
            this.initServer();
        } else {
            // 社区版差异：默认静默回退 file:（本地单机场景不打扰日志），
            // 需经网络访问资源的用户自行配置 selfUrl
            this.baseUrl = "file:";
            this.noServer = true;
        }
    }

    /** 清理已过期的防重放 salt 记录 */
    private pruneExpiredSalts(now: number) {
        for (const [salt, expiresAt] of this.usedSalts) {
            if (expiresAt <= now) {
                this.usedSalts.delete(salt);
            }
        }
    }

    /** 实际的启动逻辑：迁移旧目录并统计存量文件 */
    private async _start() {
        const legacy = resolve(this.ctx.baseDir, "public");
        await mkdir(this.root, { recursive: true });
        const stats: Stats | null = await stat(legacy).catch(() => null);
        if (stats?.isDirectory()) {
            this.ctx.logger.info("migrating to data directory");
            await cp(legacy, this.root);
            await rm(legacy, { recursive: true, force: true });
        }
        const filenames = await readdir(this.root);
        this._stats.assetCount = filenames.length;
        await Promise.all(
            filenames.map(async (file) => {
                const { size } = await stat(resolve(this.root, file));
                this._stats.assetSize = (this._stats.assetSize ?? 0) + size;
            }),
        );
    }

    override start() {
        this._task = this._start();
        if (!this.saltCleanupTimer) {
            this.saltCleanupTimer = setInterval(
                () => this.pruneExpiredSalts(Date.now()),
                SALT_CLEANUP_INTERVAL_MS,
            );
            // 不阻止进程正常退出
            this.saltCleanupTimer.unref?.();
        }
    }

    override stop() {
        if (this.saltCleanupTimer) {
            clearInterval(this.saltCleanupTimer);
            this.saltCleanupTimer = null;
        }
        this.usedSalts.clear();
        this.uploadTimestamps = [];
    }

    /** 注册静态文件路由（构造时 selfUrl 可用的分支才调用） */
    async initServer() {
        this.ctx.server.get(this.path, async (koa) => {
            koa.body = await this.stats();
        });

        this.ctx.server.get(`${this.path}/:name`, async (koa) => {
            // 路由参数 :name 必然存在，此守卫仅为收窄类型
            const name = koa.params["name"];
            if (!name) {
                koa.status = 404;
                return;
            }
            const safeName = basename(name);
            if (!safeName || safeName === "." || safeName === "..") {
                koa.status = 404;
                return;
            }
            const filename = resolve(this.root, safeName);
            const rel = relative(this.root, filename);
            if (rel.startsWith("..") || rel.includes("..")) {
                koa.status = 404;
                return;
            }

            // 校验目标存在且为普通文件，捕获 ENOENT 等错误规范返回 404
            let fileStats: Stats;
            try {
                fileStats = await stat(filename);
            } catch {
                koa.status = 404;
                return;
            }
            if (!fileStats.isFile()) {
                koa.status = 404;
                return;
            }

            // file-type v22 移除了流式探测导出：改为读取文件头部字节按魔数判定
            // MIME 后再以流式响应返回文件本体。Bun.file().slice() 为惰性范围
            // 引用，arrayBuffer() 只读前 4100 字节（file-type 探测所需的最小
            // 样本数），判型语义与上游一致（不信任扩展名）。
            let head: Buffer;
            try {
                head = Buffer.from(
                    await Bun.file(filename).slice(0, 4100).arrayBuffer(),
                );
            } catch {
                koa.status = 404;
                return;
            }

            const fileType = await fileTypeFromBuffer(head);
            // 所有静态资源响应均附加 nosniff 与 sandbox CSP，防同源 XSS
            koa.set("X-Content-Type-Options", "nosniff");
            koa.set("Content-Security-Policy", "sandbox; default-src 'none'");
            if (isSafeInlineMime(fileType?.mime)) {
                koa.type = fileType.mime;
            } else {
                // 非白名单类型（含 image/svg+xml、text/html 与未识别类型）强制降级下载
                koa.type = "application/octet-stream";
                koa.set("Content-Disposition", "attachment");
            }
            koa.body = createReadStream(filename);
        });

        this.ctx.server.post(this.path, async (koa) => {
            // 未配置 secret 时一律拒绝上传请求，防止公网无鉴权 SSRF 与灌盘
            const secret = this.config.secret;
            if (!secret) {
                koa.status = 403;
                return;
            }

            const { salt, sign, ts, url, file } = koa.query;
            if (
                Array.isArray(file) ||
                Array.isArray(url) ||
                Array.isArray(salt) ||
                Array.isArray(sign) ||
                Array.isArray(ts)
            ) {
                koa.status = 400;
                return;
            }
            // url、salt、ts、sign 均为必填；file 缺省按空文件名处理
            if (
                typeof url !== "string" ||
                !url ||
                typeof salt !== "string" ||
                !salt ||
                salt.length > 128 ||
                typeof ts !== "string" ||
                !TIMESTAMP_RE.test(ts) ||
                typeof sign !== "string" ||
                !SHA256_HEX_RE.test(sign)
            ) {
                koa.status = 400;
                return;
            }
            const filename = typeof file === "string" ? file : "";

            // 校验时间戳在允许窗口内（±5 分钟）
            const now = Date.now();
            const tsNum = Number(ts);
            if (
                !Number.isSafeInteger(tsNum) ||
                Math.abs(now - tsNum) > MAX_TIMESTAMP_DRIFT_MS
            ) {
                koa.status = 403;
                return;
            }

            // 计算 HMAC-SHA256 摘要并使用 timingSafeEqual 恒定时间比对
            const expectedHex = createUploadSignature(secret, {
                url,
                file: filename,
                salt,
                ts,
            });
            const expectedBuf = Buffer.from(expectedHex, "hex");
            const actualBuf = Buffer.from(sign, "hex");
            if (
                expectedBuf.byteLength !== actualBuf.byteLength ||
                !timingSafeEqual(expectedBuf, actualBuf)
            ) {
                koa.status = 403;
                return;
            }

            // 仅在签名验证通过后检查并登记 salt，防止未授权请求污染重放表
            this.pruneExpiredSalts(now);
            if (this.usedSalts.has(salt)) {
                koa.status = 403;
                return;
            }
            if (this.usedSalts.size >= MAX_SALT_CACHE_SIZE) {
                koa.status = 429;
                return;
            }
            this.usedSalts.set(salt, now + MAX_TIMESTAMP_DRIFT_MS);

            try {
                koa.body = await this.upload(url, filename);
            } catch (error) {
                if (error instanceof AssetSecurityError) {
                    koa.status = error.status;
                    return;
                }
                throw error;
            }
        });
    }

    /** 校验每分钟上传速率并清理过期计数 */
    private checkUploadRate(now: number) {
        const maxPerMinute =
            this.config.maxUploadsPerMinute ?? DEFAULT_MAX_UPLOADS_PER_MINUTE;
        const cutoff = now - 60_000;
        while (
            this.uploadTimestamps.length > 0 &&
            (this.uploadTimestamps[0] ?? 0) <= cutoff
        ) {
            this.uploadTimestamps.shift();
        }
        if (this.uploadTimestamps.length >= maxPerMinute) {
            throw new AssetSecurityError(
                429,
                `Upload rate limit exceeded (max ${maxPerMinute} per minute)`,
            );
        }
    }

    /**
     * 带 SSRF 防护、重定向复检与单文件字节数上限的远端拉取。
     */
    private async fetchRemoteBuffer(
        rawUrl: string,
        maxFileSize: number,
    ): Promise<Buffer> {
        let currentUrl = rawUrl;
        for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
            let parsed: URL;
            try {
                parsed = await assertPublicUrl(currentUrl, {
                    allowPrivateNetwork: this.config.allowPrivateNetwork,
                });
            } catch (error) {
                throw new AssetSecurityError(
                    403,
                    error instanceof Error
                        ? error.message
                        : "Blocked remote URL",
                );
            }

            const response = await this.ctx.http(parsed.href, {
                method: "GET",
                responseType: "stream",
                redirect: "manual",
                timeout: REMOTE_FETCH_TIMEOUT_MS,
                validateStatus: () => true,
            });

            if (isRedirectStatus(response.status)) {
                // 丢弃重定向响应体，避免连接泄漏
                await response.data.cancel().catch(() => {});
                const location = response.headers.get("location");
                if (!location) {
                    throw new AssetSecurityError(
                        400,
                        "Redirect response missing Location header",
                    );
                }
                if (hops === MAX_REDIRECTS) {
                    throw new AssetSecurityError(400, "Too many redirects");
                }
                currentUrl = new URL(location, parsed).href;
                continue;
            }

            if (response.status < 200 || response.status >= 300) {
                await response.data.cancel().catch(() => {});
                throw new AssetSecurityError(
                    502,
                    `Remote server responded with status ${response.status}`,
                );
            }

            // 提前校验 Content-Length 头，超限时立即取消流
            const contentLengthHeader = response.headers.get("content-length");
            if (contentLengthHeader) {
                const declaredLength = Number(contentLengthHeader);
                if (
                    Number.isFinite(declaredLength) &&
                    declaredLength > maxFileSize
                ) {
                    await response.data.cancel().catch(() => {});
                    throw new AssetSecurityError(
                        413,
                        `File size exceeds limit of ${maxFileSize} bytes`,
                    );
                }
            }

            // 逐块读取并实时强制执行字节数上限
            const reader = response.data.getReader();
            const chunks: Uint8Array[] = [];
            let totalBytes = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    totalBytes += value.byteLength;
                    if (totalBytes > maxFileSize) {
                        await reader.cancel().catch(() => {});
                        throw new AssetSecurityError(
                            413,
                            `File size exceeds limit of ${maxFileSize} bytes`,
                        );
                    }
                    chunks.push(value);
                }
            } finally {
                reader.releaseLock();
            }
            return Buffer.concat(chunks, totalBytes);
        }

        throw new AssetSecurityError(400, "Too many redirects");
    }

    /** 落盘并累计存量统计 */
    private async write(buffer: Buffer, filename: string) {
        await Bun.write(filename, buffer);
        this._stats.assetCount = (this._stats.assetCount ?? 0) + 1;
        this._stats.assetSize =
            (this._stats.assetSize ?? 0) + buffer.byteLength;
    }

    override async upload(url: string, file: string) {
        if (!this.noServer && url.startsWith(this.baseUrl)) {
            return url;
        }
        await this._task;

        const now = Date.now();
        this.checkUploadRate(now);

        const maxFileSize = this.config.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
        const maxTotalSize = this.config.maxTotalSize ?? DEFAULT_MAX_TOTAL_SIZE;

        const buffer = await this.fetchRemoteBuffer(url, maxFileSize);

        const currentTotal = this._stats.assetSize ?? 0;
        if (currentTotal + buffer.byteLength > maxTotalSize) {
            throw new AssetSecurityError(
                413,
                `Total assets storage exceeds limit of ${maxTotalSize} bytes`,
            );
        }

        const hash = new Bun.CryptoHasher("sha1").update(buffer).digest("hex");
        let suffix = "";
        if (file) {
            const clean = basename(file);
            if (clean && clean !== "." && clean !== "..") {
                suffix = clean.startsWith(".") ? clean : `-${clean}`;
            }
        }
        if (!suffix) {
            const fileType = await fileTypeFromBuffer(buffer);
            suffix = fileType ? `.${fileType.ext}` : "";
        }
        const filename = `${hash}${suffix}`;
        const savePath = resolve(this.root, filename);
        await this.write(buffer, savePath);
        this.uploadTimestamps.push(now);

        if (this.noServer) {
            return Bun.pathToFileURL(savePath).href;
        }
        return `${this.baseUrl}/${filename}`;
    }

    override async stats(): Promise<Assets.Stats> {
        await this._task;
        return this._stats;
    }
}

export namespace LocalAssets {
    /** 插件配置 */
    export interface Config extends Assets.Config {
        path?: string;
        root?: string;
        secret?: string;
        selfUrl?: string;
        /** 单文件最大字节数上限（默认 32 MB） */
        maxFileSize?: number;
        /** 存储总容量上限（字节，默认 1 GB） */
        maxTotalSize?: number;
        /** 每分钟最大上传次数（默认 60） */
        maxUploadsPerMinute?: number;
        /** 是否允许拉取私网/本地地址（默认 false） */
        allowPrivateNetwork?: boolean;
    }
}

export default LocalAssets;
