<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  k-tab-group：侧栏式选项卡分组。
  遍历 data（键 → 条目对象），filter 可按条目过滤显示；
  每个条目渲染为一个 k-tab-item，选中键经 v-model 双向绑定，
  条目数据通过作用域插槽传给内容。
-->
<template>
  <template v-for="(item, key) in data" :key="key ?? ''">
    <k-tab-item v-model="model" :label="key ?? ''"
      v-if="filter ? filter(item) : true">
      <!-- item 经 v-for 自对象取出，此处断言为对象以通过 v-bind 展开检查（data prop 仅声明为 object，值类型无从静态得知） -->
      <slot v-bind="(item as Record<string, unknown>)"></slot>
    </k-tab-item>
  </template>
</template>

<script lang="ts" setup>
import { computed } from "vue";

const props = defineProps<{
    data: object;
    modelValue?: string;
    filter?: (item: unknown) => boolean;
}>();

const emits = defineEmits(["update:modelValue"]);

// modelValue 可选（未选中态为 undefined），k-tab-item 的模型为必填 string：
// 空串不等于任何 label，选中判定与 undefined 等价
const model = computed({
    get: () => props.modelValue ?? "",
    set: (val) => emits("update:modelValue", val),
});
</script>

<style lang="scss">

.k-tab-group-title {
  line-height: 2.25rem;
  padding: 0 2rem !important;
  font-weight: bold;
}

.k-tab-group-title:not(.k-select-item) {
  margin-top: 0.5rem;
}

</style>
