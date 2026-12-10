// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

import { useStorage } from "@koishi-ce/client";
import { ref } from "vue";

/** 给客户端配置补充 auth 插件的自定义字段（配置同步开关）。 */
declare module "@koishi-ce/client" {
    interface Config {
        sync?: boolean;
    }
}

/** 本地保存的表单与配置同步偏好。 */
interface SharedConfig {
    sync?: boolean;
    name?: string;
    authType: 0 | 1;
    platform?: string;
    userId?: string;
}

/** localStorage("auth") 的响应式包装：跨页面刷新保留的表单偏好。 */
export const shared = useStorage<SharedConfig>("auth", 2, () => ({
    authType: 0,
}));

// 清除旧版本留在浏览器里的会话凭据。
const legacy = shared.value as SharedConfig & {
    id?: unknown;
    token?: unknown;
    expiredAt?: unknown;
    password?: unknown;
};
delete legacy.id;
delete legacy.token;
delete legacy.expiredAt;
delete legacy.password;

export async function postAuth(
    action: "login" | "logout" | "platform",
    body: Record<string, string> = {},
    signal?: AbortSignal,
) {
    const response = await fetch(`/api/auth/${action}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new Error(await response.text());
    return response.status;
}

/** 登录对话框开关（个人资料页"添加绑定"时唤起）。 */
export const showLoginDialog = ref(false);
/** 配置同步冲突对话框开关（本地与云端配置不一致时唤起）。 */
export const showSyncDialog = ref(false);
