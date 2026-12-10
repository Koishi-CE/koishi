<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <template v-if="logs?.length">
    <h2 class="k-schema-header">
      运行日志
    </h2>
    <logs class="settings-logger" :logs="logs" max-height="216px"/>
  </template>
</template>

<script setup lang="ts">
/*
 * 插件详情页的「运行日志」插槽：
 * 从全量日志里截取本次启动后、与当前插件相关的记录（按来源 paths 过滤）。
 */
import { store } from "@koishi-ce/client";
import { computed, inject, type Ref } from "vue";
import Logs from "./logs.vue";
import type { LogRecord } from "./record.ts";

// 由配置管理面板注入的「当前插件」信息（此处仅需 path 字段）
const current = inject<Ref<{ path: string }>>("manager.settings.current");

// 倒序扫描日志：遇到 id 回绕（重启边界）即停，
// 其间只保留 meta.paths 包含当前插件路径的记录，最后恢复正序
const logs = computed(() => {
    // TODO: 插件路径未注入（非插件详情上下文）或服务数据未就绪时保守返回空
    const path = current?.value.path;
    if (!store.logs || !path) return [];
    // store.logs 的静态类型是 reggol 的 Logger.Record[]，其 Meta 未声明
    // paths 字段；收窄为本插件扩展后的 LogRecord 形态（子类型方向，
    // 单重断言合法，不进 assertions 闸门）
    const records = store.logs as LogRecord[];
    const results: LogRecord[] = [];
    let last = Infinity;
    for (let index = records.length - 1; index > 0; --index) {
        const record = records[index];
        if (!record) continue;
        if (record.id >= last) break;
        last = record.id;
        if (!record.meta?.paths?.includes(path)) continue;
        results.unshift(record);
    }
    return results;
});
</script>

<style scoped lang="scss">

.settings-logger {
  border-radius: 8px;
  :deep(.logs) {
    padding: 0.5rem 0.5rem;
  }

  @media screen and (max-width: 768px) {
    border-radius: 0;
    margin: 0 calc(0px - var(--content-padding));
  }
}

</style>
