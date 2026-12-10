<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <h2 v-if="!foldable && description" class="k-schema-header">{{ description }}</h2>
  <!-- 具名交叉属性仍由原生外层提供「展开以编辑」按钮。 -->
  <component
    :is="foldable ? SchemaBase : 'div'"
    v-bind="foldable ? { ...$attrs, collapsible: { initial: schema.meta.collapse } } : {}"
  >
    <template #title><slot name="title"></slot></template>
    <template #desc><slot name="desc"></slot></template>
    <template #menu><slot name="menu"></slot></template>
    <template #prefix><slot name="prefix"></slot></template>
    <template #suffix><slot name="suffix"></slot></template>
    <template #[contentSlot]>
      <template v-for="(item, index) in schema.list" :key="index">
        <template v-if="!item.meta?.hidden">
          <details v-if="item.meta?.collapse === true" class="k-intersect-collapse">
            <summary>{{ tt(item.meta.description) || tt(fallbackTitle) }}</summary>
            <k-schema
              v-bind="childProps"
              :schema="{ ...item, meta: { ...item.meta, collapse: false, description: '' } }"
              @update:modelValue="emit('update:modelValue', $event)"
            ></k-schema>
          </details>
          <k-schema
            v-else
            v-bind="childProps"
            :schema="item"
            @update:modelValue="emit('update:modelValue', $event)"
          >
            <template #title><slot name="title"></slot></template>
            <template #prefix><slot name="prefix"></slot></template>
            <template #suffix><slot name="suffix"></slot></template>
          </k-schema>
        </template>
      </template>
    </template>
  </component>
</template>

<script lang="ts" setup>
import { type Schema, SchemaBase, useI18nText } from "schemastery-vue/client";
import { computed } from "vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
    schema: Schema;
    modelValue?: unknown;
    initial?: unknown;
    disabled?: boolean;
    prefix?: string;
    extra?: { foldable?: boolean };
}>();
const emit = defineEmits<{
    "update:modelValue": [value: unknown];
}>();

const tt = useI18nText();
const description = computed(() => tt(props.schema.meta.description));
const foldable = computed(
    () => props.extra?.foldable ?? props.schema.meta.collapse,
);
const contentSlot = computed(() => (foldable.value ? "collapse" : "default"));
const fallbackTitle = {
    "zh-CN": "配置分组",
    "": "Configuration group",
};

const childProps = computed(() => ({
    modelValue: props.modelValue,
    initial: props.initial,
    disabled: props.disabled,
    prefix: props.prefix,
    extra: props.extra,
}));
</script>

<style scoped>
.k-intersect-collapse {
  margin-block: 0.75rem;
}

.k-intersect-collapse > summary {
  padding: 0.65rem 1rem;
  border: 1px solid var(--k-color-divider);
  border-radius: 4px;
  color: var(--k-text-dark);
  font-weight: 600;
  cursor: pointer;
}

.k-intersect-collapse > summary:hover {
  background: var(--k-hover-bg);
}

.k-intersect-collapse > summary:focus-visible {
  outline: 2px solid var(--k-color-primary, currentColor);
  outline-offset: 2px;
}
</style>
