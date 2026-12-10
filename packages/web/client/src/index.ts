// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * @koishi-ce/client 包的主入口（Koishi 控制台浏览器运行时）。
 *
 * 职责：
 * - 创建根 Context（`root`），安装共享组件库并启动六个核心服务
 *   （action / i18n / loader / router / setting / theme）；
 * - 本包是无界面的运行时内核（Context 依赖注入、数据同步、路由、
 *   国际化与各服务插件），UI 组件已全量收敛至 `@koishi-ce/components`
 *   （全仓唯一 UI 库）；此处对其公共 API 做全量二次转出，使宿主 app
 *   与各控制台插件统一从 `@koishi-ce/client` 导入的历史消费面保持不变；
 * - 声明可被其它插件以 `declare module` 合并增强的 `ActionContext`、
 *   `Config` 接口。
 */
import install, { provideStore } from "@koishi-ce/components";
import { Context } from "./context";
import { store } from "./data";

// 向组件库注入全局数据仓库：组件库的 schema 控件扩展（dynamic/perms）
// 经 useStore() 读取服务端下发数据，注入须先于任何组件渲染
provideStore(store);

// Satori 协议类型的两个命名空间别名：旧代码多用 Universal，新代码建议用 Satori
export * as Satori from "@satorijs/protocol";
export * as Universal from "@satorijs/protocol";

import type { ScopeStatus as CordisScopeStatus } from "cordis";
// cordis 以 ambient const enum 声明 ScopeStatus,verbatimModuleSyntax 下
// 禁止对其实施运行时访问/再导出(TS2748);这里按等价值展开为 const 对象,
// 与 cordis(@cordisjs/core)运行时导出的枚举数值保持一致
export const ScopeStatus = {
    PENDING: 0,
    LOADING: 1,
    ACTIVE: 2,
    FAILED: 3,
    DISPOSED: 4,
} as const;

export type ScopeStatus = (typeof ScopeStatus)[keyof typeof ScopeStatus];
// 编译期对账守卫：本地数值集与 cordis 的枚举类型双向一致，cordis 升级
// 增删枚举值或改值时此处类型错误强制同步（键名不在 const enum 的类型
// 面内，数值对账已覆盖实际语义风险）
type _ScopeStatusGuard = [CordisScopeStatus] extends [ScopeStatus]
    ? [ScopeStatus] extends [CordisScopeStatus]
        ? true
        : never
    : never;
const _scopeStatusGuard: _ScopeStatusGuard = true;
void _scopeStatusGuard;

// 共享组件库（唯一 UI 库）的公共 API 全量二次转出
export * from "@koishi-ce/components";
// vue-i18n 的导出面（原挂在组件库入口下，随组件收敛挪回运行时入口）
export * from "vue-i18n";
export * from "./context";
export * from "./data";
export * from "./plugins/action";
export * from "./plugins/i18n";
export * from "./plugins/loader";
export * from "./plugins/router";
export * from "./plugins/setting";
export * from "./plugins/theme";
export { Service, scrollActiveTree } from "./utils";

/** 组件库安装函数（在 Vue app 上注册全部内置组件） */
export default install;

// 各插件通过 `declare module "@koishi-ce/client"` 对该接口做合并增强,
// 因此必须是 interface 而非类型别名(同 context.ts 的 Internal)
// biome-ignore lint/suspicious/noEmptyInterface: 需要保持 interface 以支持声明合并
export interface ActionContext {}

/** 客户端本地配置（持久化于 localStorage，读写见 plugins/setting.ts） */
export interface Config {
    /** 界面语言，如 "zh-CN" / "en-US" */
    locale?: string;
}

/** 根 Context：整个控制台前端共享的唯一上下文实例 */
export const root = new Context();

// 在根 Vue 应用上安装共享组件库（组件注册 + schema 扩展注册）
root.app.use(install);

// activity 事件的兜底监听：正常传入的 activity 实例恒为真值，
// 故默认不禁用任何页面；插件可另行监听 "activity" 事件按需隐藏页面
root.on("activity", (data) => !data);

/** @deprecated 已废弃，请改用 `useRouter()` */
export const router = root.$router.router;

/** @deprecated 已废弃，请改用 `useRouter()` */
export const activities = root.$router.pages;
