<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!-- 首页数值卡网格：用户总数 / 群组总数 / 今日 DAU 三张统计卡，
     各自以页脚形式附带昨日增量或近期均值。数值卡本体通过 provide
     暴露为 analytic-number 组件，status 插件的 QPS 卡也挂入同一插槽复用样式。 -->
<template>
  <div class="card-grid numeric-grid" v-if="store.analytics">
    <k-slot name="analytic-number">
      <k-slot-item>
        <numeric icon="analytic:user" :title="t('analytics.numbers.users')">
          <template #default>{{ store.analytics.userCount }}</template>
          <template #footer-left>{{ t('analytics.numbers.newUsers') }}</template>
          <template #footer-right>{{ store.analytics.userIncrement }}</template>
        </numeric>
        <numeric icon="analytic:guild" :title="t('analytics.numbers.guilds')">
          <template #default>{{ store.analytics.guildCount }}</template>
          <template #footer-left>{{ t('analytics.numbers.newGuilds') }}</template>
          <template #footer-right>{{ store.analytics.guildIncrement }}</template>
        </numeric>
        <numeric icon="analytic:heart" :title="t('analytics.numbers.dauToday')">
          <template #default>{{ store.analytics.dauHistory[0] }}</template>
          <template #footer-left>{{ t('analytics.numbers.dauRecent') }}</template>
          <template #footer-right>{{ +recentDau.toFixed(1) }}</template>
        </numeric>
      </k-slot-item>
    </k-slot>
  </div>
</template>

<script setup lang="ts">
import { store } from "@koishi-ce/client";
import type {} from "@koishi-ce/plugin-analytics/src";
import { computed, provide } from "vue";
import { useI18n } from "vue-i18n";
import Numeric from "./numeric.vue";

const { t } = useI18n();

provide("component:analytic-number", Numeric);

// 近期 DAU：剔除今天的占位后取历史天数的平均值（天数不足时按实际天数除）
const recentDau = computed(() => {
    // 模板 v-if 已确保渲染时数据就位；服务未激活时无 DAU 数据，判空返回 0 仅为类型收窄
    if (!store.analytics) return 0;
    const data = store.analytics.dauHistory.slice(1);
    const historyLength = store.analytics.dauHistory.length - 1;
    if (!historyLength) return 0;
    return (
        data.reduce((a, b) => a + b, 0) / Math.min(data.length, historyLength)
    );
});
</script>

<style lang="scss" scoped>

.numeric-grid {
  grid-template-columns: repeat(4, 1fr);

  @media screen and (max-width: 1280px) {
    grid-template-columns: repeat(2, 1fr);
  }
}

</style>
