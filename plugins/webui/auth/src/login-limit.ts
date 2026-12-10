// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026-present Koishi-CE contributors.

import { Time } from "@koishi-ce/koishi";

export const loginLimitDefaults = {
    window: Time.minute,
    maxPerIp: 20,
    maxPerAccount: 10,
};

const maxBuckets = 4096;
const maxPending = 128;

interface Bucket {
    failures: number[];
    pending: number;
}

export class LoginFailure extends Error {
    constructor(message: string) {
        super(message);
        // 控制台 RPC 会序列化错误堆栈，凭据错误仅返回统一消息。
        this.stack = message;
    }
}

export class LoginRateLimited extends Error {}

export class LoginLimiter {
    private readonly sources = new Map<string, Bucket>();
    private readonly accounts = new Map<string, Bucket>();
    private readonly config: typeof loginLimitDefaults;
    private pending = 0;

    constructor(config: Partial<typeof loginLimitDefaults> = {}) {
        this.config = { ...loginLimitDefaults, ...config };
    }

    private prune(bucket: Bucket, cutoff: number) {
        while (bucket.failures[0] !== undefined && bucket.failures[0] <= cutoff)
            bucket.failures.shift();
    }

    sweep() {
        const cutoff = Date.now() - this.config.window;
        for (const buckets of [this.sources, this.accounts]) {
            for (const [key, bucket] of buckets) {
                this.prune(bucket, cutoff);
                if (!bucket.failures.length && !bucket.pending)
                    buckets.delete(key);
            }
        }
    }

    async run<T>(
        source: string,
        account: string,
        task: () => Promise<T>,
        countSuccess = false,
    ): Promise<T> {
        const { window, maxPerIp, maxPerAccount } = this.config;
        const cutoff = Date.now() - window;
        const byIp = this.sources.get(source) ?? {
            failures: [],
            pending: 0,
        };
        const byAccount = this.accounts.get(account) ?? {
            failures: [],
            pending: 0,
        };
        this.prune(byIp, cutoff);
        this.prune(byAccount, cutoff);
        if (
            this.pending >= maxPending ||
            byIp.failures.length + byIp.pending >= maxPerIp ||
            byAccount.failures.length + byAccount.pending >= maxPerAccount
        )
            throw new LoginRateLimited("登录尝试过于频繁，请稍后重试。");
        if (
            (!this.sources.has(source) && this.sources.size >= maxBuckets) ||
            (!this.accounts.has(account) && this.accounts.size >= maxBuckets)
        )
            throw new LoginRateLimited("登录尝试过于频繁，请稍后重试。");

        // 在查询数据库前占用两个额度，避免并发请求同时越过限制。
        this.sources.set(source, byIp);
        this.accounts.set(account, byAccount);
        this.pending++;
        byIp.pending++;
        byAccount.pending++;
        let failed = countSuccess;
        try {
            return await task();
        } catch (error) {
            failed = error instanceof LoginFailure;
            throw error;
        } finally {
            this.pending--;
            const now = Date.now();
            for (const [buckets, key, bucket] of [
                [this.sources, source, byIp],
                [this.accounts, account, byAccount],
            ] as const) {
                if (failed) bucket.failures.push(now);
                bucket.pending--;
                if (!bucket.pending && !bucket.failures.length)
                    buckets.delete(key);
            }
        }
    }
}
