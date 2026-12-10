<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-layout main="darker" class="page-market" :class="{ 'has-market-toolbar': store.market?.total }">
    <template #left>
      <el-scrollbar>
        <market-filter v-model="words" :data="getSorted(data, words)"></market-filter>
      </el-scrollbar>
    </template>

    <template #menu>
      <el-button v-if="hasPendingChanges && !store.market?.total" type="primary" size="small" plain @click="showConfirm = true">
        应用更改
      </el-button>
    </template>

    <div v-if="!store.market" class="market-loading">
      <div class="el-loading-spinner">
        <svg class="circular" viewBox="25 25 50 50">
          <circle class="path" cx="50" cy="50" r="20" fill="none"></circle>
        </svg>
        <p class="el-loading-text">正在加载插件市场……</p>
      </div>
      <k-comment v-if="slow" type="warning" class="market-slow">
        <p>市场加载时间过长，这可能是网络波动或 registry 端点响应缓慢导致的。</p>
        <p>你可以稍等片刻，或检查插件市场设置中的 registry 配置后重试。</p>
      </k-comment>
    </div>

    <el-scrollbar ref="root" v-else-if="store.market.total" class="market-scroll">
      <market-list
        v-model="words"
        :data="data"
        :gravatar="config.market.gravatar || store.market.gravatar || ''"
        @update:page="scrollToTop">
        <template #search>
          <market-search ref="search" v-model="words"></market-search>
        </template>
        <template #toolbar-actions>
          <el-button v-if="hasPendingChanges" type="primary" size="small" plain @click="showConfirm = true">
            应用更改
          </el-button>
        </template>
        <template #action="data">
          <button
            type="button"
            class="market-action-btn"
            :class="getType(data)"
            @click.stop.prevent="active = data.package.name">
            {{ getText(data) }}
          </button>
        </template>
      </market-list>
    </el-scrollbar>

    <k-comment v-else type="danger" class="market-error">
      <p>无法连接到插件市场。这可能是以下原因导致的：</p>
      <ul>
        <li>无法连接到网络，请检查你的网络连接和代理设置</li>
        <li>您所用的 registry 不支持搜索功能，请考虑进行更换</li>
      </ul>
      <el-button @click="send('market/refresh')">重新加载</el-button>
    </k-comment>
  </k-layout>
</template>

<script setup lang="ts">
import { global, router, send, store, useConfig } from "@koishi-ce/client";
import type { SearchObject } from "@koishi-ce/registry";
import { onKeyStroke, useTimeoutFn } from "@vueuse/core";
import { computed, provide, ref, useTemplateRef, watch } from "vue";
import MarketFilter from "../market/filter.vue";
import MarketList from "../market/list.vue";
import MarketSearch from "../market/search.vue";
import { active } from "../utils";
import { getSorted, kConfig } from "../vendor";
import { showConfirm } from "./utils";

function installed(data: SearchObject) {
    if (store.packages) {
        return !!store.packages[data.package.name];
    } else {
        return !!store.dependencies?.[data.package.name];
    }
}

// exactOptionalPropertyTypes：installed 为 undefined 时直接省略该键
provide(kConfig, global.static ? {} : { installed });

const root = ref();
const search = useTemplateRef<InstanceType<typeof MarketSearch>>("search");
const config = useConfig();
const hasPendingChanges = computed(
    () =>
        !global.static &&
        Object.keys(config.value.market.override ?? {}).length > 0,
);

const words = ref<string[]>([""]);

const prompt = computed(() => words.value.filter((w) => w).join(" "));

const data = computed(() => Object.values(store.market?.data || {}));

onKeyStroke("k", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    if (router.currentRoute.value.path !== "/market" || !search.value) return;
    event.preventDefault();
    search.value.focus();
});

// 加载超 8 秒仍未就绪时给出慢加载提示，避免无限转圈无反馈
const slow = ref(false);
const { start: startSlowTimer, stop: stopSlowTimer } = useTimeoutFn(
    () => (slow.value = true),
    8000,
    {
        immediate: false,
    },
);
watch(
    () => store.market,
    (value) => {
        stopSlowTimer();
        slow.value = false;
        if (!value) startSlowTimer();
    },
    { immediate: true },
);

watch(
    router.currentRoute,
    (value) => {
        if (value.path !== "/market") return;
        const { keyword } = value.query;
        if (keyword === prompt.value) return;
        // query 中重复的 keyword 参数会是 (string | null)[]，滤掉 null 保留空串
        words.value = Array.isArray(keyword)
            ? keyword.filter((w): w is string => w !== null)
            : (keyword || "").split(" ");
        words.value = words.value.map((w) => w.toLowerCase());
        if (words.value[words.value.length - 1]) words.value.push("");
    },
    { immediate: true, deep: true },
);

watch(
    prompt,
    (value) => {
        if (router.currentRoute.value.path !== "/market") return;
        const { keyword: _, ...rest } = router.currentRoute.value.query;
        if (value) {
            router.replace({
                query: { keyword: value, ...rest },
            });
        } else {
            router.replace({ query: rest });
        }
    },
    { deep: true },
);

function getType(data: SearchObject) {
    if (global.static) return "primary";
    const version = config.value.market.override?.[data.package.name];
    if (installed(data)) {
        if (version === "") return "danger";
        if (version) return "warning";
        return "success";
    }
    if (version) return "warning";
    return "primary";
}

function getText(data: SearchObject) {
    if (global.static) return "配置";
    const version = config.value.market.override?.[data.package.name];
    if (installed(data)) {
        if (version === "") return "等待移除";
        if (version) return "等待更新";
        return "修改";
    }
    if (version) return "等待安装";
    return "添加";
}

function scrollToTop() {
    root.value?.scrollTo(0, 0);
}
</script>

<style lang="scss">

.page-market {
  --header-height: 3.25rem;

  .layout-header {
    > .left {
      display: none;
    }

    > .right {
      margin-left: auto;
    }
  }

  @media (width > 768px) {
    --aside-width: 19.25rem;

    &.has-market-toolbar .layout-header {
      display: none;
    }
  }

  @media (width <= 768px) {
    &.has-market-toolbar {
      --header-height: 2.5rem;
    }
  }

  @media (width > 1100px) {
    --card-margin: 2.25rem;
  }
}

.page-market .layout-main {
  background-color: var(--bg1);
}

.page-market .market-badge-pill {
  --badge-color: var(--k-color-primary);
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 3px;
  height: 20px;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--badge-color) 28%, transparent);
  border-radius: 9999px;
  box-sizing: border-box;
  background-color: color-mix(in srgb, var(--badge-fill, var(--badge-color)) 12%, transparent);
  color: color-mix(in srgb, var(--badge-color) 53%, var(--fg0));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 14px;
  white-space: nowrap;

  &.verified, &.newborn {
    --badge-color: var(--k-color-success);
  }

  &.insecure {
    --badge-color: var(--k-color-danger);
  }

  &.preview {
    --badge-color: var(--k-color-warning);
  }

  :is(html.dark, .theme-root.dark) & {
    color: var(--badge-color);

    &.verified {
      --badge-color: #34d399;
      --badge-fill: #10b981;
    }
    &.insecure { --badge-color: #fb7185; }
    &.preview { --badge-color: #fbbf24; }
    &.newborn { --badge-color: #a3e635; }
  }
}

.page-market .market-scroll > .el-scrollbar__wrap > .el-scrollbar__view {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.page-market .layout-left {
  .market-filter-group, .market-filter-actions {
    padding: 0 1.125rem;
    margin: 1.125rem 0;
  }

  h2 {
    margin: 0;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--k-text-light);
    opacity: 0.7;
    padding: 6px 0.5rem;
  }
}

.market-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1 0 auto;
  min-height: 50vh;
  gap: 2rem;

  .el-loading-spinner {
    margin-top: 0;
  }
}

.market-slow.k-comment {
  max-width: 640px;
}

.page-market .market-action-btn {
  --action-color: var(--k-color-primary);
  --action-bg: var(--k-color-primary-fade);
  height: 2rem;
  padding: 0 0.8125rem;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--action-color) 28%, transparent);
  background-color: var(--action-bg);
  color: color-mix(in srgb, var(--action-color) 53%, var(--fg0));
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: var(--color-transition);

  &.success {
    --action-color: var(--k-color-success);
    --action-bg: var(--k-color-success-fade);
  }

  &.warning {
    --action-color: var(--k-color-warning);
    --action-bg: var(--k-color-warning-fade);
  }

  &.danger {
    --action-color: var(--k-color-danger);
    --action-bg: var(--k-color-danger-fade);
  }

  &:hover, &:focus-visible {
    border-color: var(--action-color);
    background-color: color-mix(in srgb, var(--action-color) 18%, var(--k-card-bg));
  }

  &.primary:hover, &.primary:focus-visible {
    background-color: color-mix(in srgb, var(--k-color-primary) 72%, var(--fg0));
    color: var(--el-color-white);
  }
}

@media (769px <= width <= 1100px) {
  .page-market {
    --card-margin: 1.25rem;
  }
}

.market-error.k-comment {
  margin-left: 2rem;
  margin-right: 2rem;
}

// 品牌化滚动条：主色调胶囊 thumb（市场页作用域）
.page-market {
  .el-scrollbar__thumb {
    border-radius: 999px;
    border: 2px solid transparent;
    background-clip: content-box;
    background-color: color-mix(in srgb, var(--k-color-primary) 26%, var(--fg3));
    min-height: 32px;

    &:hover {
      background-color: color-mix(in srgb, var(--k-color-primary) 44%, var(--fg3));
    }
  }
}

</style>
