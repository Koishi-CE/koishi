<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  k-card：通用卡片容器。
  可选 header（标题文字或 header 插槽）与 footer 插槽；
  scrollbar 开启时正文区使用 el-scrollbar 滚动。
-->
<template>
  <section class="k-card">
    <header v-if="title || $slots['header']">
      <slot name="header">{{ title }}</slot>
    </header>
    <el-scrollbar v-if="scrollbar">
      <div class="k-card-body"><slot/></div>
    </el-scrollbar>
    <div v-else class="k-card-body"><slot/></div>
    <footer v-if="$slots['footer']">
      <slot name="footer"></slot>
    </footer>
  </section>
</template>

<script lang="ts" setup>
defineProps<{
    title?: string;
    scrollbar?: boolean;
}>();
</script>

<style lang="scss">

$paddingX: 1.25rem;
$paddingY: 1.5rem;

.k-card {
  border-radius: 8px;
  overflow: hidden;
  position: relative;
  background-color: var(--k-card-bg);
  border: 1px solid var(--k-card-border);
  box-shadow: var(--k-card-shadow);
  transition: var(--color-transition);

  header {
    position: relative;
    font-size: 1.25rem;
    font-weight: bolder;
    margin: $paddingX 0;
    padding: 0 $paddingY;
    transition: color 0.3s ease;
  }

  footer {
    position: relative;
    margin: $paddingX 0;
    padding: 0 $paddingY;
  }

  .k-card-body {
    position: relative;
    margin: $paddingX 0;
    padding: 0 $paddingY;
  }

  &.frameless .k-card-body {
    margin: 0;
    padding: 0;
  }
}

</style>
