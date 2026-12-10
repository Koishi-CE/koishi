<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!-- 状态栏左侧的版本号徽标：显示 Koishi 核心版本，
     悬停展开 envinfo 服务采集的分组明细（系统 / 运行时 / Koishi 生态），
     点击将全部环境信息格式化为多行文本并复制到剪贴板。 -->
<template>
  <k-status v-if="store.envinfo" class="version" @click="copyInfo">
    Koishi v{{ store.envinfo?.["koishi"]?.["Core"] }}
    <template #tooltip>
      <div class="section" v-for="(data, key) in store.envinfo" :key="key">
        <p class="title">{{ capitalize(key) }}:</p>
        <p class="info" v-for="(value, key) in data" :key="key">
          {{ key }}: {{ value }}
        </p>
      </div>
    </template>
  </k-status>
</template>

<script lang="ts" setup>
import { capitalize, message, store } from "@koishi-ce/client";
import { copyToClipboard } from "./utils";

// 将 envinfo 的 { 分组: { 条目: 值 } } 结构展开为缩进的多行文本后复制
async function copyInfo() {
    // 触发按钮本身带 v-if="store.envinfo" 守卫，?? {} 仅作类型层兜底
    const text = Object.entries(store.envinfo ?? {})
        .map(([key, data]) => {
            return (
                `${capitalize(key)}:\n` +
                Object.entries(data)
                    .map(([key, value]) => `    ${key}: ${value}`)
                    .join("\n")
            );
        })
        .join("\n\n");
    await copyToClipboard(text);
    message.success("已复制环境信息！");
}
</script>

<style lang="scss" scoped>

p {
  margin: 8px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 1;
}

.info {
  padding-left: 20px;
}

</style>
