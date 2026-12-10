// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2019-present Shigma and Koishijs contributors.
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 表单子模块入口（Vue 插件形态）：在 schemastery-vue 的 k-schema 体系上
 * 注册「计算属性」编辑器（union + computed）、交叉表单的可折叠分组
 * （intersect + collapse 子分支）与全局组件 k-filter（过滤器编辑器）。
 */
/// <reference path="../shims.d.ts" />
// 注意:这里刻意从 "schemastery-vue/client" 导入而非包名本身——该包仅以
// TS 源码发布,直接导入会把不满足严格配置的源码拉进类型程序。虚拟子路径
// 的类型由上方 reference 引入的 ambient 兜底 + 根 tsconfig.client.json
// 的 paths(compiler-sfc 需要)双轨提供,运行时由构建器别名映射到同目录
// schemastery-runtime.ts(见 packages/web/builder/src/index.ts)。
import form from "schemastery-vue/client";
import type { App } from "vue";
import Computed from "./computed.vue";
import Filter from "./filter.vue";
import IntersectCollapse from "./intersect-collapse.vue";

// 注册 schema 扩展:类型为 union、角色为 computed 的节点
// (即控制台配置里的「计算属性」)由 Computed 组件渲染
form.extensions.add({
    type: "union",
    role: "computed",
    component: Computed,
});

form.extensions.add({
    type: "intersect",
    important: true,
    validate: (_value, schema) =>
        Boolean(schema.list?.some((item) => item.meta?.collapse)),
    component: IntersectCollapse,
});

export * from "schemastery-vue/client";
// k-filter 的模型类型：供消费方（如 config 插件的 modifier）对 $filter 字段
// 做 v-model 双向绑定的类型收窄
export type { FilterExpr } from "./filter-types";

/**
 * Vue 插件安装函数：启用 schemastery-vue 表单并注册 k-filter 全局组件。
 * @param app 宿主的 Vue 应用实例
 */
export default function (app: App) {
    app.use(form);
    app.component("k-filter", Filter);
}
