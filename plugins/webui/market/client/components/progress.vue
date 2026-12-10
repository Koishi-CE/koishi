<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-status v-if="isLoading">
    <el-progress :indeterminate="!store.market" :percentage="percentage">
      正在加载插件市场
    </el-progress>
  </k-status>
</template>

<script lang="ts" setup>
import { store, useContext } from "@koishi-ce/client";
import { computed } from "vue";

const ctx = useContext();

const isLoading = computed(() => {
    // market 页尚未注册时无从询问 activity 拦截意见，按未拦截处理
    const market = ctx.$router.pages["market"];
    if (market && ctx.bail("activity", market)) return false;
    return !store.market || store.market.total > store.market.progress;
});

const percentage = computed(() => {
    if (!store.market) return 50;
    return (100 * store.market.progress) / store.market.total;
});
</script>

<style lang="scss">

.k-status .el-progress-bar {
  width: 120px;
  margin-right: 2px;
}

</style>
