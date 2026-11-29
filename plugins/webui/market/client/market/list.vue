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
      <nav v-if="pages.length > 1" class="market-mini-pagination" :aria-label="t('market.pagination.label')">
        <button type="button" :disabled="page <= 1" :title="t('market.pagination.prev')" @click="page--">
          <k-icon name="chevron-left" aria-hidden="true" />
        </button>
        <span class="market-number">{{ formatCount(page) }} / {{ formatCount(pages.length) }}</span>
        <button type="button" :disabled="page >= pages.length" :title="t('market.pagination.next')" @click="page++">
          <k-icon name="chevron-right" aria-hidden="true" />
        </button>
      </nav>
    </div>
  </div>
  <template v-if="packages.length">
    <div class="package-list">
      <market-package
        v-for="data in pages[page - 1]"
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
    <el-pagination
      class="pagination"
      background
      v-model:current-page="page"
      :pager-count="5"
      :page-size="limit"
      :total="packages.length"
      layout="prev, pager, next"
    />
  </template>
  <k-empty v-else>
    没有搜索到相关插件。
  </k-empty>
</template>

<script lang="ts" setup>
import type { SearchObject } from "@koishi-ce/registry";
import { computed, inject, ref, watch } from "vue";
import { Translation, useI18n } from "vue-i18n";
import {
	getFiltered,
	getSorted,
	hasFilter,
	kConfig,
} from "../vendor";
import MarketPackage from "./package.vue";

const props = defineProps<{
	modelValue: string[];
	data: SearchObject[];
	installed?: (data: SearchObject) => boolean;
	gravatar?: string;
}>();

const emit = defineEmits([
	"update:modelValue",
	"update:page",
]);

const config = inject(kConfig, {});
const { t, locale } = useI18n();
const countFormatter = computed(
	() => new Intl.NumberFormat(locale.value),
);
const formatCount = (value: number) =>
	countFormatter.value.format(value);
const filtered = computed(() =>
	hasFilter(props.modelValue),
);

const all = computed(() =>
	getSorted(props.data, props.modelValue),
);

const packages = computed(() =>
	getFiltered(all.value, props.modelValue, config),
);

const limit = computed(() => {
	for (const word of props.modelValue) {
		if (word.startsWith("limit:")) {
			const size = parseInt(word.slice(6), 10);
			if (Number.isFinite(size) && size > 0) return size;
		}
	}
	return 24;
});

const page = ref(1);

watch(page, (page) => emit("update:page", page));

const pages = computed(() => {
	const result: SearchObject[][] = [];
	for (
		let i = 0;
		i < packages.value.length;
		i += limit.value
	) {
		result.push(packages.value.slice(i, i + limit.value));
	}
	return result;
});

watch(
	() => pages.value.length,
	(length) => {
		if (page.value > length) page.value = 1;
	},
	{ flush: "sync" },
);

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
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  padding: 0.625rem var(--card-margin);
  background-color: var(--k-card-bg);
  border-bottom: 1px solid var(--k-color-divider);
}

.market-topbar-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem 0.75rem;
  margin-left: auto;
  max-width: 100%;
  font-size: 0.8125rem;
  color: var(--fg3);
}

.market-number {
  color: var(--fg1);
  font-family: var(--font-family-code);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.market-mini-pagination {
  display: flex;
  align-items: center;
  gap: 0.375rem;

  button {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border-radius: 6px;
    border: 1px solid var(--k-color-divider);
    background-color: var(--bg1);
    color: var(--fg2);
    cursor: pointer;

    &:hover:not(:disabled) {
      color: var(--fg1);
      border-color: var(--k-color-border);
    }

    &:disabled {
      color: var(--fg3);
      cursor: default;
    }

    svg {
      width: 0.75rem;
      height: 0.75rem;
    }
  }
}

.package-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 310px), 1fr));
  gap: 0.75rem;
  padding: 1rem var(--card-margin) 0;
}

.pagination {
  margin: var(--card-margin) 0;
  justify-content: center;
}

.k-empty {
  flex: 1 0 auto;
}

@media (max-width: 480px) {
  .market-topbar {
    gap: 0.375rem 0.75rem;
  }
}

</style>
