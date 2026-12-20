<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  市场列表（本地化 fork 自 @koishijs/market 4.2.10 的
  client/components/list.vue，卡片组件指向同目录 package.vue）。
-->

<template>
  <div class="market-topbar">
    <slot name="search"></slot>
    <div class="market-topbar-meta">
      <Translation :keypath="filtered ? 'market.results.filtered' : 'market.results.total'" tag="span" scope="global">
        <template #count><span class="market-number">{{ formatCount(packages.length) }}</span></template>
        <template #total><span class="market-number">{{ formatCount(all.length) }}</span></template>
      </Translation>
      <el-pagination
        v-if="pageCount > 1"
        class="market-pagination"
        :aria-label="t('market.pagination.label')"
        v-model:current-page="page"
        :page-count="pageCount"
        :pager-count="5"
        background
        layout="prev, pager, next"
      />
      <slot name="toolbar-actions"></slot>
    </div>
  </div>
  <div
    v-if="packages.length"
    ref="grid"
    class="package-list"
    :class="{ 'fit-page': !queryLimit }"
    :style="{ '--market-rows': rows }">
    <market-package
      v-for="data in pageItems"
      :key="data.package.name"
      :data="data"
      :gravatar="gravatar ?? ''"
      @query="onQuery"
    >
      <template #action>
        <slot name="action" v-bind="data"></slot>
      </template>
    </market-package>
  </div>
  <k-empty v-else>
    没有搜索到相关插件。
  </k-empty>
</template>

<script lang="ts" setup>
import type { SearchObject } from "@koishi-ce/registry";
import { useResizeObserver } from "@vueuse/core";
import { computed, inject, ref, useTemplateRef, watch } from "vue";
import { Translation, useI18n } from "vue-i18n";
import { getFiltered, getSorted, hasFilter, kConfig } from "../vendor";
import MarketPackage from "./package.vue";

const props = defineProps<{
    modelValue: string[];
    data: SearchObject[];
    installed?: (data: SearchObject) => boolean;
    gravatar?: string;
}>();

const emit = defineEmits(["update:modelValue", "update:page"]);

const config = inject(kConfig, {});
const { t, locale } = useI18n();
const countFormatter = computed(() => new Intl.NumberFormat(locale.value));
const formatCount = (value: number) => countFormatter.value.format(value);
const filtered = computed(() => hasFilter(props.modelValue));

const all = computed(() => getSorted(props.data, props.modelValue));

const packages = computed(() =>
    getFiltered(all.value, props.modelValue, config),
);

const queryLimit = computed(() => {
    for (const word of props.modelValue) {
        if (word.startsWith("limit:")) {
            const size = parseInt(word.slice(6), 10);
            if (Number.isFinite(size) && size > 0) return size;
        }
    }
    return undefined;
});

const grid = useTemplateRef<HTMLDivElement>("grid");
const fittedGrid = computed(() => (queryLimit.value ? null : grid.value));
const columns = ref(1);
const rows = ref(1);

useResizeObserver(fittedGrid, ([entry]) => {
    if (!entry?.contentRect.width) return;
    const style = getComputedStyle(entry.target);
    const gap = Number.parseFloat(style.rowGap);
    const minHeight = Number.parseFloat(style.minHeight);
    columns.value = style.gridTemplateColumns.split(" ").length;
    rows.value = Math.min(
        4,
        Math.max(
            1,
            Math.floor((entry.contentRect.height + gap) / (minHeight + gap)),
        ),
    );
});

// 多列时给右下角留一个空位，单列时把每一行都留给卡片。
const limit = computed(
    () =>
        queryLimit.value ??
        columns.value * rows.value - Number(columns.value > 1),
);
const page = ref(1);
const pageCount = computed(() =>
    Math.ceil(packages.value.length / limit.value),
);
const pageItems = computed(() => {
    const start = (page.value - 1) * limit.value;
    return packages.value.slice(start, start + limit.value);
});

watch(page, (page) => emit("update:page", page));

watch([limit, pageCount], ([size, count], [previousSize]) => {
    // 窗口改变每页容量时，尽量保留当前页第一张卡片。
    const next = Math.floor(((page.value - 1) * previousSize) / size) + 1;
    page.value = next <= count ? next : 1;
});

function onQuery(word: string) {
    const words = props.modelValue.slice();
    if (!words[words.length - 1]) words.pop();
    if (!words.includes(word)) words.push(word);
    words.push("");
    emit("update:modelValue", words);
}
</script>

<style lang="scss" scoped>

.market-topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem;
  padding: 1rem var(--card-margin);
  background-color: var(--k-card-bg);
  border-bottom: 1px solid var(--k-color-divider);
}

.market-topbar-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem 1rem;
  margin-left: auto;
  max-width: 100%;
  font-size: 0.9375rem;
  color: var(--fg2);
}

.market-number {
  color: var(--fg1);
  font-family: var(--font-family-code);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.market-pagination {
  --el-pagination-button-height: 2.625rem;
  --el-pagination-button-width: 2.625rem;
  --el-pagination-font-size: 0.9375rem;
  font-family: var(--font-family-code);
  font-variant-numeric: tabular-nums;
}

.package-list {
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 21.25rem), 1fr));
  gap: 0.8125rem;
  padding: 1.125rem var(--card-margin);

  &.fit-page {
    flex: 1 1 auto;
    box-sizing: content-box;
    min-height: 11.375rem;
    grid-template-rows: repeat(var(--market-rows), minmax(0, 1fr));
  }
}

.k-empty {
  flex: 1 0 auto;
}

@media (max-width: 480px) {
  .market-topbar {
    gap: 0.5rem 0.75rem;
    padding-block: 0.625rem;
  }

  .market-pagination {
    --el-pagination-button-height: 2rem;
    --el-pagination-button-width: 2rem;
  }
}

</style>
