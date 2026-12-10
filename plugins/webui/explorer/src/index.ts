// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * explorer 插件（服务端）：网页文件管理器的 node 侧实现。
 *
 * 以 DataService 形式向控制台客户端推送根目录的完整文件树（Entry[]），
 * 并注册 explorer/read、write、mkdir、remove、rename、refresh 六个
 * RPC 事件（均要求启用鉴权且 authority >= 4），供浏览器端执行文件操作。
 * 浏览器端对应实现在 ../client/（index.vue 文件树 + CodeMirror 编辑器）。
 */

import {
    lstat,
    mkdir,
    readdir,
    readlink,
    realpath,
    rename,
    rm,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { clientEntry, DataService } from "@koishi-ce/console";
import { type Context, Schema } from "@koishi-ce/koishi";
import { fileTypeFromBuffer } from "file-type";
import picomatch, { type Matcher } from "picomatch";
import deDE from "../locales/de-DE.yml";
import enUS from "../locales/en-US.yml";
import frFR from "../locales/fr-FR.yml";
import jaJP from "../locales/ja-JP.yml";
import ruRU from "../locales/ru-RU.yml";
import zhCN from "../locales/zh-CN.yml";
import zhTW from "../locales/zh-TW.yml";
import { detectEncoding, readHead } from "./encoding.ts";

declare module "@koishi-ce/console" {
    namespace Console {
        interface Services {
            explorer: Explorer;
        }
    }

    interface Events {
        "explorer/read"(filename: string, binary?: boolean): Promise<File>;
        "explorer/write"(
            filename: string,
            content: string,
            binary?: boolean,
        ): Promise<void>;
        "explorer/mkdir"(filename: string): Promise<void>;
        "explorer/remove"(filename: string): Promise<void>;
        "explorer/rename"(oldValue: string, newValue: string): Promise<void>;
        "explorer/refresh"(): void;
    }
}

/** explorer/read 事件返回给客户端的文件内容：base64 编码 + 探测出的元信息。 */
export interface File {
    /** 文件内容的 base64 编码（客户端用 Binary.fromBase64 解码） */
    base64: string;
    /** 由 file-type 从文件头字节探测出的 MIME 类型，识别为文本时不存在 */
    mime?: string;
    /** 探测出的文本编码（如 UTF-8）；file-type 已给出 MIME 时不做探测 */
    encoding?: string;
}

/** 文件树节点：文件 / 目录 / 符号链接三类，由 traverse() 递归生成。 */
export interface Entry {
    type: "file" | "directory" | "symlink";
    /** 显示名（不含路径） */
    name: string;
    /** 打开文件后由客户端补充的 MIME 类型（决定预览方式） */
    mime?: string;
    /** 符号链接指向的目标路径 */
    target?: string;
    /** 客户端补全的完整相对路径（以 / 开头，由各层目录名拼接） */
    filename?: string;
    /** 子节点列表（仅目录节点存在） */
    children?: this[];
    /** 上次保存的内容（客户端记录，用于判断是否有未保存修改） */
    oldValue?: string;
    /** 当前内容（编辑器实时值，保存后与 oldValue 对齐） */
    newValue?: string;
    /** 正在进行的读取请求（客户端用于展示加载动画） */
    loading?: Promise<File>;
}

interface ResolvedPath {
    path: string;
    realPath: string;
    logical: string;
    root: string;
}

/**
 * explorer 数据服务：向客户端广播根目录的文件树。
 *
 * 继承 DataService，get() 的结果经 console 数据通道以 "explorer" 键下发，
 * 客户端通过 store.explorer 读取。配置项见下方 namespace Explorer 的
 * Config（root 相对 ctx.baseDir 解析；ignored 为 picomatch 通配列表）。
 */
class Explorer extends DataService<Entry[]> {
    // 配置 schema 的值侧由类静态承载(erasableSyntaxOnly 不允许 namespace 内运行时值),
    // 类型侧见下方 namespace Explorer 的 Config
    static Config: Schema<Explorer.Config> = Schema.object({
        root: Schema.string().default(""),
        ignored: Schema.array(String)
            .role("table")
            .default(["**/node_modules", "**/.*", "cache"]),
    }).i18n({
        "de-DE": deDE,
        "en-US": enUS,
        "fr-FR": frFR,
        "ja-JP": jaJP,
        "ru-RU": ruRU,
        "zh-CN": zhCN,
        "zh-TW": zhTW,
    });

    task!: Promise<Entry[]>;
    /** 由 ignored 配置编译出的 picomatch 过滤器 */
    globFilter: Matcher;
    /** 文件树的根目录（ctx.baseDir + 配置的 root 解析出的绝对路径） */
    root: string;

    constructor(ctx: Context, config: Explorer.Config) {
        const access = { authority: 4 };
        super(ctx, "explorer", access);

        ctx.console.addEntry(clientEntry(import.meta.url));

        // 传入的路径来自 relative()，win32 下带反斜杠——picomatch 4 只有在
        // 显式传入 options 时才注入平台检测（index.js），不传即按 posix 处理、
        // 反斜杠路径全部匹配失败；故 windows 显式声明，不依赖该注入行为
        this.globFilter = picomatch(config.ignored ?? [], {
            windows: process.platform === "win32",
            nocase: process.platform === "win32",
        });
        this.root = resolve(ctx.baseDir, config.root ?? "");

        // 以下六个监听器是浏览器端发出的文件操作 RPC：
        // 客户端传入的 filename 均为相对 root 的路径，写操作完成后
        // 调用 this.refresh() 让文件树重新下发

        // 读取文件内容（base64）并附带探测出的 MIME 类型与文本编码
        ctx.console.addListener(
            "explorer/read",
            async (filename) => {
                const { realPath } = await this.resolvePath(filename);
                const buffer = Buffer.from(
                    await Bun.file(realPath).arrayBuffer(),
                );
                // 只取头部供嗅探：file-type 仅读魔数（对样本长度不敏感，
                // 实测 4 KB 与 8 MB 均为 10–51 µs），无需扫全量
                const result = await fileTypeFromBuffer(readHead(buffer));
                // exactOptionalPropertyTypes:探测失败时不上键,与原先携带 undefined
                // 值的对象在 JSON 序列化后表现一致
                const file: File = {
                    base64: buffer.toString("base64"),
                };
                if (result) {
                    // 已识别出 MIME（含 text/html 等文本类）：客户端按 mime
                    // 决定预览方式且从不消费 encoding，故跳过编码探测
                    file.mime = result.mime;
                } else {
                    const encoding = detectEncoding(buffer);
                    if (encoding) file.encoding = encoding;
                }
                return file;
            },
            access,
        );

        // 写入文件：binary 为 true 时 content 为 base64（上传场景），
        // 否则视为 utf8 文本（编辑器保存）
        ctx.console.addListener(
            "explorer/write",
            async (filename, content, binary) => {
                const { realPath } = await this.resolvePath(filename, true);
                if (binary) {
                    const buffer = Buffer.from(content, "base64");
                    await Bun.write(realPath, buffer);
                } else {
                    await Bun.write(realPath, content);
                }
                this.refresh();
            },
            access,
        );

        ctx.console.addListener(
            "explorer/mkdir",
            async (filename) => {
                const { path } = await this.resolvePath(filename, true);
                await mkdir(path);
                this.refresh();
            },
            access,
        );

        ctx.console.addListener(
            "explorer/remove",
            async (filename) => {
                const source = await this.resolvePath(filename);
                await this.checkDirectoryContents(source);
                await rm(source.path, { recursive: true });
                this.refresh();
            },
            access,
        );

        ctx.console.addListener(
            "explorer/rename",
            async (oldValue, newValue) => {
                const source = await this.resolvePath(oldValue);
                const destination = await this.resolvePath(newValue, true);
                await this.checkDirectoryContents(source, destination);
                await rename(source.path, destination.path);
                this.refresh();
            },
            access,
        );

        ctx.console.addListener(
            "explorer/refresh",
            () => {
                this.refresh();
            },
            access,
        );
    }

    private checkIgnored(segments: string[]) {
        let path = "";
        for (const segment of segments) {
            path = join(path, segment);
            if (this.globFilter(path)) throw new Error("文件路径受保护。");
        }
    }

    private checkPath(root: string, target: string) {
        const path = relative(root, target);
        if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
            throw new Error("文件路径超出根目录。");
        }
        const segments = path ? path.split(sep) : [];
        this.checkIgnored(segments);
        return segments;
    }

    private async resolvePath(
        filename: string,
        allowMissing = false,
    ): Promise<ResolvedPath> {
        if (
            typeof filename !== "string" ||
            filename.includes("\0") ||
            win32.isAbsolute(filename) ||
            /^[a-z]:/i.test(filename)
        ) {
            throw new Error("需要根目录内的相对文件路径。");
        }
        const logical = resolve(this.root, filename);
        const segments = this.checkPath(this.root, logical);
        if (!segments.length) throw new Error("不能直接操作根目录。");
        if (
            process.platform === "win32" &&
            segments.some(
                (segment) =>
                    /[. ]$|:/.test(segment) ||
                    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(
                        segment,
                    ),
            )
        ) {
            throw new Error("文件路径包含无效的 Windows 路径段。");
        }

        const root = await realpath(this.root);
        let realPath = root;
        let path = root;
        for (const [index, segment] of segments.entries()) {
            path = join(realPath, segment);
            this.checkPath(root, path);
            try {
                await lstat(path);
            } catch (error) {
                if (
                    !allowMissing ||
                    (error as NodeJS.ErrnoException).code !== "ENOENT"
                )
                    throw error;
                path = join(path, ...segments.slice(index + 1));
                this.checkPath(root, path);
                return { path, realPath: path, logical, root };
            }
            // lstat 能区分悬空链接与不存在的目录项。链接即使悬空也必须通过 realpath。
            realPath = await realpath(path);
            this.checkPath(root, realPath);
        }
        // 读写可直接使用真实路径。删除和重命名保留最后一段，以操作链接本身。
        return { path, realPath, logical, root };
    }

    private async checkDirectoryContents(
        source: Pick<ResolvedPath, "path" | "logical" | "root">,
        destination?: Pick<ResolvedPath, "path" | "logical" | "root">,
    ) {
        if (!(await lstat(source.path)).isDirectory()) return;
        // 递归删除和目录移动也会改动子项，逐项检查且不跟随目录链接。
        for (const entry of await readdir(source.path, {
            withFileTypes: true,
        })) {
            const child = {
                ...source,
                path: join(source.path, entry.name),
                logical: join(source.logical, entry.name),
            };
            this.checkPath(source.root, child.path);
            this.checkPath(this.root, child.logical);
            const target = destination && {
                ...destination,
                path: join(destination.path, entry.name),
                logical: join(destination.logical, entry.name),
            };
            if (target) {
                this.checkPath(target.root, target.path);
                this.checkPath(this.root, target.logical);
            }
            if (entry.isDirectory())
                await this.checkDirectoryContents(child, target);
        }
    }

    /**
     * 递归遍历目录，生成排序后的文件树。
     * 排序规则：目录排在最前，其余按名称字母序；被 globFilter
     * 命中的路径（node_modules、隐藏文件等）直接跳过。
     */
    private async traverse(root: string): Promise<Entry[]> {
        const dirents = await readdir(root, {
            withFileTypes: true,
        });
        return Promise.all(
            dirents.map(async (dirent): Promise<Entry | undefined> => {
                const filename = join(root, dirent.name);
                if (this.globFilter(relative(this.root, filename))) return;
                if (dirent.isFile()) {
                    return { type: "file", name: dirent.name };
                } else if (dirent.isDirectory()) {
                    return {
                        type: "directory",
                        name: dirent.name,
                        children: await this.traverse(filename),
                    };
                } else if (dirent.isSymbolicLink()) {
                    return {
                        type: "symlink",
                        name: dirent.name,
                        target: await readlink(filename),
                    };
                }
                // 其余类型(FIFO / socket 等)不展示,显式返回以通过 noImplicitReturns
                return;
            }),
        ).then((entries) =>
            entries
                .filter((entry): entry is Entry => !!entry)
                .sort((a, b) => {
                    // 目录恒在前，其余（file / symlink）按名称的
                    // 字母序。类型比较必须只在「目录 vs 非目录」
                    // 之间产生方向：若写成 a.type !== b.type 即
                    // 返回 ±1，file 与 symlink 会互相判定对方更
                    // 大，与按名的 file/file 比较共同构成
                    // link < a.png < b.txt < link 的环，排序结果
                    // 随 readdir 顺序漂移（CI 上本用例曾因此偶发
                    // 失败）。
                    const aDir = a.type === "directory";
                    const bDir = b.type === "directory";
                    if (aDir !== bDir) return aDir ? -1 : 1;
                    return a.name.localeCompare(b.name);
                }),
        );
    }

    /** 实际执行遍历（供 get() 缓存层调用）。 */
    private async _get() {
        return this.traverse(this.root);
    }

    /**
     * 获取文件树。
     * @param forced 为 true 时强制重新遍历；否则复用进行中的 Promise，
     * 避免并发请求触发重复遍历
     */
    override async get(forced = false) {
        if (!forced && this.task) return this.task;
        return (this.task = this._get());
    }
}

namespace Explorer {
    /** 插件配置（见类静态 Config 的 Schema 定义）。 */
    export interface Config {
        root?: string;
        ignored?: string[];
    }
}

export default Explorer;
