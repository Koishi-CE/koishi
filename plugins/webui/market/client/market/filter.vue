<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  市场筛选侧栏（本地化 fork 自 @koishijs/market 4.2.10 的
  client/components/filter.vue）。
-->

<template>
  <div v-if="words.some((word) => word.trim())" class="market-filter-actions">
    <button type="button" class="market-filter-item market-filter-reset" @click="emit('update:modelValue', [''])">
      <span class="icon"><k-icon name="undo" aria-hidden="true" /></span>
      <span class="text">{{ t("market.filter.reset") }}</span>
    </button>
  </div>
  <div class="market-filter-group">
    <div class="market-filter-title">
      <h2 class="text">{{ t("market.type.sort") }}</h2>
    </div>
    <template v-for="(item, key) in comparators" :key="key">
      <div
        v-if="!item.hidden"
        class="market-filter-item"
        :class="{ active: activeSort[0] === key }"
        @click="toggleSort('sort:' + key, $event)">
        <span class="icon"><market-icon :name="item.icon"></market-icon></span>
        <span class="text">{{ t(`market.sort.${key}`) }}</span>
        <span class="spacer"></span>
        <span class="order"><market-icon :name="activeSort[1]"></market-icon></span>
      </div>
    </template>
  </div>
  <div class="market-filter-group">
    <div class="market-filter-title">
      <h2 class="text">{{ t("market.type.filter") }}</h2>
    </div>
    <template v-for="(item, key) in badges" :key="key">
      <div
        v-if="!item.hidden?.(config ?? {}, 'filter')"
        class="market-filter-item"
        :class="{ [key]: true, active: words.includes(item.query), disabled: words.includes(item.negate) }"
        @click="toggleQuery(item, $event)">
        <span class="icon"><market-icon :name="key" aria-hidden="true"></market-icon></span>
        <span class="text">{{ t(`market.badge.${key}`) }}</span>
        <span class="spacer"></span>
        <span class="count" v-if="data">
          {{ data.filter((x) => validate(x, item.query, config)).length }}
        </span>
      </div>
    </template>
  </div>
  <div class="market-filter-group">
    <div class="market-filter-title">
      <h2 class="text">{{ t("market.type.category") }}</h2>
    </div>
    <div
      v-for="key in categories" :key="key" class="market-filter-item"
      :class="{ active: words.includes('category:' + key) }"
      @click="toggleCategory('category:' + key, $event)">
      <span class="icon"><market-icon :name="'solid:' + key"></market-icon></span>
      <span class="text">{{ t(`market.category.${key}`) }}</span>
      <span class="spacer"></span>
      <span class="count" v-if="data">
        {{ data.filter((item) => resolveCategory(item.category) === key).length }}
      </span>
    </div>
  </div>
</template>

<script lang="ts" setup>
import type { SearchObject } from "@koishi-ce/registry";
import { computed, inject, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
    type Badge,
    badges,
    categories,
    comparators,
    kConfig,
    MarketIcon,
    resolveCategory,
    validate,
} from "../vendor";

const props = defineProps<{
    modelValue: string[];
    data?: SearchObject[];
}>();

const emit = defineEmits(["update:modelValue"]);

const { t } = useI18n();

const config = inject(kConfig, {});

// watch immediate 会在 setup 阶段立即以 props.modelValue 覆盖初值
const words = ref<string[]>([]);

watch(
    () => props.modelValue,
    (value) => {
        words.value = value.slice();
    },
    { immediate: true, deep: true },
);

// [排序键, 方向] 二元组（方向图标按位取值，索引访问不再是 undefined）
const activeSort = computed<[string, string]>(() => {
    let word = words.value.find((w) => w.startsWith("sort:"));
    if (!word) return ["default", "desc"];
    word = word.slice(5);
    if (word.endsWith("-desc")) {
        return [word.slice(0, -5), "desc"];
    } else if (word.endsWith("-asc")) {
        return [word.slice(0, -4), "asc"];
    } else {
        return [word, "desc"];
    }
});

function addWord(word: string) {
    if (!words.value[words.value.length - 1]) {
        words.value.pop();
    }
    words.value.push(word, "");
}

// _event 未在函数体内使用，保留参数以维持模板 $event 的传参位置
function toggleSort(word: string, _event: MouseEvent) {
    const index = words.value.findIndex((x) => x.startsWith("sort:"));
    if (index === -1) {
        if (word === "sort:default") {
            addWord("sort:default-asc");
        } else {
            addWord(word);
        }
    } else if (
        words.value[index] === word ||
        words.value[index] === `${word}-desc`
    ) {
        words.value[index] = `${word}-asc`;
    } else if (words.value[index] === `${word}-asc`) {
        words.value[index] = word;
    } else {
        words.value[index] = word;
    }
    emit("update:modelValue", words.value);
}

// _event 未在函数体内使用，保留参数以维持模板 $event 的传参位置
function toggleCategory(word: string, _event: MouseEvent) {
    const index = words.value.findIndex((x) => x.startsWith("category:"));
    if (index === -1) {
        addWord(word);
    } else if (words.value[index] === word) {
        words.value.splice(index, 1);
    } else {
        words.value[index] = word;
    }
    emit("update:modelValue", words.value);
}

// _event 未在函数体内使用，保留参数以维持模板 $event 的传参位置
function toggleQuery(item: Badge, _event: MouseEvent) {
    const { query, negate } = item;
    const index = words.value.findIndex((x) => x === query || x === negate);
    if (index === -1) {
        addWord(query);
    } else if (words.value[index] === query) {
        words.value[index] = negate;
    } else {
        words.value.splice(index, 1);
    }
    emit("update:modelValue", words.value);
}
</script>

<style lang="scss" scoped>

.market-filter-item {
  display: flex;
  margin: 2px 0;
  padding: 0 0.5rem;
  border-radius: 8px;
  box-sizing: border-box;
  color: var(--k-text-normal);
  transition: color 0.2s ease, background-color 0.2s ease;
  align-items: center;
  z-index: 2;
  height: 31px;
  cursor: pointer;

  &:hover {
    color: var(--k-text-dark);
    background-color: var(--k-hover-bg);
  }

  &.active {
    box-shadow: inset 3px 0 0 currentColor;
    color: var(--k-color-primary);
    background-color: color-mix(in srgb, var(--k-color-primary) 10%, transparent);

    .text {
      font-weight: 600;
    }

    &.verified, &.newborn {
      color: var(--k-color-success);
      background-color: color-mix(in srgb, var(--k-color-success) 10%, transparent);
    }
    &.preview, &.portable {
      color: var(--k-color-warning);
      background-color: color-mix(in srgb, var(--k-color-warning) 10%, transparent);
    }
    &.insecure {
      color: var(--k-color-danger);
      background-color: color-mix(in srgb, var(--k-color-danger) 10%, transparent);
    }
  }

  &.disabled {
    opacity: 0.5;
    text-decoration: line-through 2px;
  }

  .icon {
    display: inline-flex;
    width: 1.75rem;
    margin-right: 4px;
    align-items: center;
    justify-content: center;
  }

  &:not(.active) .order {
    display: none;
  }

  .order {
    display: inline-flex;
    width: 1.75rem;
    align-items: center;
    justify-content: center;
  }

  svg {
    height: 18px;
    width: 18px;
  }

  .text, .count {
    line-height: 22px;
    font-size: 15px;
    font-weight: 500;
  }

  .count {
    margin-right: 4px;
    font-family: var(--font-family-code);
    font-variant-numeric: tabular-nums;
    font-size: 13px;
  }

  .spacer {
    flex: 1;
  }
}

.market-filter-reset {
  width: 100%;
  border: 0;
  background: transparent;
  font: inherit;
}

</style>
