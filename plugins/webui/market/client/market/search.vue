<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  市场搜索框（本地化 fork 自 @koishijs/market 4.2.10 的
  client/components/search.vue）。
-->

<template>
  <div class="search-box">
    <market-icon class="search-icon" name="search" aria-hidden="true"></market-icon>
    <div class="search-container">
      <button
        v-for="(word, index) in modelValue.slice(0, -1)"
        type="button"
        :key="index" class="search-word"
        :class="{ invalid: !validateWord(word) }"
        :title="t('market.search.removeWord', { word })"
        @mousedown.prevent
        @click="onClickWord(index)"
      >{{ word }}</button>
      <input
        :placeholder="t('market.search.placeholder')"
        :aria-label="t('market.search.placeholder')"
        v-model="lastWord"
        ref="input"
        @blur="onEnter"
        @keydown.escape="onEscape"
        @keydown.backspace="onBackspace"
        @keypress.enter.prevent="onEnter"
        @keypress.space.prevent="onEnter" />
    </div>
    <button
      v-if="hasWords"
      type="button"
      class="search-action"
      :title="t('market.search.clear')"
      @mousedown.prevent
      @click="onClear">
      <market-icon name="close" aria-hidden="true"></market-icon>
    </button>
    <kbd v-else class="search-shortcut">{{ shortcut }}</kbd>
  </div>
</template>

<script lang="ts" setup>
import { useDebounceFn } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { MarketIcon, validateWord } from "../vendor";

const props = defineProps<{
    modelValue: string[];
    placeholder?: string;
}>();

const emit = defineEmits(["update:modelValue"]);

const input = ref<HTMLInputElement>();
const shortcut =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform)
        ? "⌘ K"
        : "Ctrl K";
// watch immediate 会在 setup 阶段立即以 props.modelValue 覆盖初值
const words = ref<string[]>([]);
const hasWords = computed(() => words.value.some((word) => word.trim()));

watch(
    () => props.modelValue,
    (value) => {
        words.value = value.slice();
    },
    { immediate: true, deep: true },
);

const update = useDebounceFn(() => {
    emit("update:modelValue", words.value);
}, 100);

const lastWord = computed({
    // 末位词缺省时以空串呈现（输入框语义等同）
    get: () => words.value[words.value.length - 1] ?? "",
    set: (value) => {
        words.value[words.value.length - 1] = value.toLowerCase();
        update();
    },
});

function onClickWord(index: number) {
    words.value.splice(index, 1);
    emit("update:modelValue", words.value);
    focus();
}

function onEnter() {
    const last = words.value[words.value.length - 1];
    if (!last) return;
    if (words.value.slice(0, -1).includes(last)) {
        words.value.pop();
    }
    words.value.push("");
    emit("update:modelValue", words.value);
}

// _event 未在函数体内使用，保留参数以维持模板 $event 的传参位置
function onEscape(_event: KeyboardEvent) {
    words.value[words.value.length - 1] = "";
    emit("update:modelValue", words.value);
}

function onBackspace(event: KeyboardEvent) {
    if (words.value[words.value.length - 1] === "" && words.value.length > 1) {
        event.preventDefault();
        words.value.splice(words.value.length - 2, 1);
        emit("update:modelValue", words.value);
    }
}

function onClear() {
    words.value = [""];
    emit("update:modelValue", words.value);
    focus();
}

function focus() {
    input.value?.focus();
}

defineExpose({ focus });

const { t } = useI18n();
</script>

<style lang="scss" scoped>

.search-box {
  display: flex;
  flex: 1 1 auto;
  width: 16rem;
  min-width: min(100%, 14rem);
  max-width: 33rem;
  min-height: 2.875rem;
  padding: 0.25rem 0.5rem 0.25rem 0.75rem;
  gap: 0.5rem;
  border-radius: 8px;
  border: 1px solid var(--k-color-divider);
  box-sizing: border-box;
  align-items: center;
  background-color: var(--bg1);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;

  &:focus-within {
    border-color: var(--k-color-primary);
    box-shadow: 0 0 0 2px var(--k-color-primary-fade);
  }

  &:focus-within .search-shortcut {
    visibility: hidden;
  }
}

.search-icon {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  color: var(--fg3);
}

.search-container {
  flex: 1 1 auto;
  min-width: 0;
  max-height: 4.25rem;
  overflow: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;

  input {
    flex: 1 1 8rem;
    height: 1.375rem;
    min-width: 0;
    width: 0;
    font: inherit;
    font-size: 0.875rem;
    padding: 0;
    box-sizing: border-box;
    color: inherit;
    background-color: transparent;
    border: none;
    outline: none;
  }
}

.search-action {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border: 0;
  border-radius: 4px;
  padding: 0;
  color: var(--fg2);
  background-color: transparent;
  cursor: pointer;

  .market-icon {
    height: 0.75rem;
    width: 0.75rem;
  }

  &:hover {
    color: var(--fg1);
    background-color: var(--k-hover-bg);
  }
}

.search-shortcut {
  padding: 0.125rem 0.25rem;
  border: 1px solid var(--k-color-divider);
  border-radius: 4px;
  background-color: var(--bg1);
  color: var(--fg2);
  font-family: var(--font-family-code);
  font-size: 12px;
  white-space: nowrap;
}

// 查询词 chip：主色调胶囊
.search-word {
  flex: 0 0 auto;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  height: 1.375rem;
  line-height: calc(1.375rem - 2px);
  border-radius: 6px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--k-color-primary) 25%, transparent);
  background-color: color-mix(in srgb, var(--k-color-primary) 12%, transparent);
  color: color-mix(in srgb, var(--k-color-primary) 53%, var(--fg0));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  vertical-align: baseline;
  cursor: pointer;
  user-select: none;
  transition: opacity 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;

  &.invalid {
    opacity: 0.5;
    text-decoration: line-through;
  }

  &.invalid:hover {
    opacity: 1;
  }
}

</style>
