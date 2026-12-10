<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <el-dialog
    v-if="store.packages"
    :modelValue="!!dialogSelect"
    @update:modelValue="dialogSelect = undefined"
    class="plugin-select"
  >
    <template #header>
      <slot name="title" :packages="packages">
        <span class="title">{{ t('config.select.title') }}</span>
      </slot>
      <el-input ref="input" v-model="keyword">
        <template #suffix>
          <k-icon name="search"></k-icon>
        </template>
      </el-input>
    </template>
    <slot name="tabs" :packages="packages"></slot>
    <div class="content">
      <el-scrollbar>
        <div class="package" v-for="({ name, shortname, manifest }) in packages" :key="name" @click.stop="configure(shortname)">
          <h3>{{ shortname }}</h3>
          <k-markdown inline class="desc" :source="tt(manifest.description) ?? ''"></k-markdown>
        </div>
      </el-scrollbar>
    </div>
  </el-dialog>
</template>

<script lang="ts" setup>
/**
 * 插件选择弹窗：从已安装的插件列表中挑选一个添加配置。
 *
 * 挂载在 plugin-select / plugin-select-base 两个插槽上，由全局插槽
 * 统一渲染；标题与页签位置留有具名插槽（title / tabs）供其它插件
 * 定制（如市场页签）。支持关键词过滤与外部 filter 注入。
 */
import { router, send, store, useI18nText } from "@koishi-ce/client";
import type { PackageProvider } from "@koishi-ce/plugin-config";
import { computed, inject, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { dialogSelect } from "./utils";

const { t } = useI18n();
const tt = useI18nText();

const keyword = ref("");
const input = ref();

// 外部可通过 provide("plugin-select-filter") 注入自定义过滤逻辑,
// 默认不做额外过滤
const filter = inject(
    "plugin-select-filter",
    // 参数为保持过滤器签名位置而下划线化（下方 filter(data) 按单参调用）
    (_data: PackageProvider.Data) => true,
);

/** 可选插件列表：排除全局设置条目，并应用关键词与注入的过滤器。 */
const packages = computed(() =>
    Object.values(store.packages ?? {}).filter(({ name, shortname }) => {
        const data = name ? store.packages?.[name] : undefined;
        return (
            !!name &&
            shortname.includes(keyword.value.toLowerCase()) &&
            !!data &&
            filter(data)
        );
    }),
);

/**
 * 选中某个插件：以随机 ident 新建一份停用配置并跳转到其配置页。
 *
 * @param shortname 插件短名
 */
function configure(shortname: string) {
    // 列表项只在弹窗打开时可点,target 恒非空;防御空值直接跳过
    const target = dialogSelect.value;
    if (!target) return;
    const path = target.path;
    const ident = Math.random().toString(36).slice(2, 8);
    dialogSelect.value = undefined;
    keyword.value = "";
    // workspace 源码包可能未被 Bun 链入 node_modules（只按需链接被依赖
    // 的包），短名解析会失败——带 paths 标注的包以相对路径键启用，
    // 与 loader 的相对路径解析对齐
    const data = Object.values(store.packages ?? {}).find(
        (data) => data.shortname === shortname,
    );
    const prefix = data?.paths?.[0] ?? shortname;
    void send("manager/unload", path, `${prefix}:${ident}`, {});
    router.push(`/plugins/${ident}`);
}

// 弹窗打开后自动聚焦搜索框
watch(
    dialogSelect,
    async (value) => {
        if (!value) return;
        await nextTick();
        await input.value?.focus();
    },
    { flush: "post" },
);
</script>

<style lang="scss">

.plugin-select {
  .el-dialog__header {
    margin-right: 0;
    padding: 12px 20px;
    border-bottom: 1px solid var(--k-color-divider);
    display: flex;
    align-items: center;
    justify-content: space-between;

    button {
      top: 2px;
    }

    .title {
      flex: 0 0 auto;
    }

    .el-input {
      display: inline-block;
      width: 220px;
      height: 2rem;
    }
  }

  .el-dialog__body {
    display: flex;
    padding: 0;
    height: 50vh;

    .tabs {
      width: 7.5rem;
      border-right: 1px solid var(--k-color-divider);
      font-size: 15px;
      flex: 0 0 auto;

      @media screen and (max-width: 768px) {
        width: 3rem;
      }

      .el-scrollbar__view {
        padding: 0.5rem 0;
      }

      .tab-item {
        display: flex;
        align-items: center;
        height: 2rem;
        padding: 0 1rem;
        cursor: pointer;
        font-size: 0.875rem;
        justify-content: center;
        transition: var(--color-transition);

        &:hover {
          background-color: var(--k-hover-bg);
        }

        @media screen and (max-width: 768px) {
          padding: 0 0;
        }

        .market-icon {
          width: 1.25rem;
          height: 1rem;
        }

        &.active {
          color: var(--primary);
        }

        .title {
          width: 3.5rem;
          margin-left: 0.5rem;
          @media screen and (max-width: 768px) {
            display: none;
          }
        }
      }
    }

    .content {
      flex: 1 1 auto;

      .package {
        padding: 0.5rem 1rem;
        cursor: pointer;
        transition: var(--color-transition);

        h3 {
          font-size: 16px;
          margin: 0;
          margin-bottom: 0.25rem;
        }

        p {
          margin: 0;
          font-size: 14px;
        }

        &:hover {
          background-color: var(--k-hover-bg);
        }
      }
    }
  }
}

</style>
