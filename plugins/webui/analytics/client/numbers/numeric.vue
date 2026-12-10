<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!-- 统计数值卡：左侧图标 + 右侧标题与主数值，可选页脚左右两栏（如"昨日增量"）。
     纯展示组件，数据由父级通过插槽注入。 -->
<template>
  <k-card class="k-analytic-number">
    <k-icon :name="icon"/>
    <div class="content">
      <p class="title">{{ title }}</p>
      <p class="value"><slot>-</slot></p>
    </div>
    <template #footer v-if="$slots['footer-left']">
      <span class="left"><slot name="footer-left"></slot></span>
      <span class="right"><slot name="footer-right">-</slot></span>
    </template>
  </k-card>
</template>

<script lang="ts" setup>
defineProps<{
    title: string;
    icon: string;
}>();
</script>

<style lang="scss">

.k-analytic-number .k-card-body {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 1rem 0;

  .k-icon {
    height: 2.5rem;
    width: 3rem;
    color: var(--k-text-normal);
    transition: color 0.3s ease;

    @media screen and (max-width: 768px) {
      height: 2.25rem;
    }
  }

  .content {
    float: right;
    text-align: right;
    height: 3rem;
    display: flex;
    flex-direction: column;
    justify-content: space-around;
  }

  p {
    margin: 0;
    font-size: 0.9375rem;
  }

  .value {
    font-size: 1rem;
  }

  @media (max-width: 768px) {
    margin: 0.5rem 0;
    padding: 0 1rem;
  }
}

.k-analytic-number footer {
  font-size: 0.9em;
  border-top: 1px solid var(--k-card-border);
  padding-top: 0.75rem;
  margin-bottom: 0.75rem;
  display: flex;
  justify-content: space-between;

  @media (max-width: 768px) {
    margin: 0.5rem 0;
    padding: 0.5rem 1rem 0;
  }
}

</style>
