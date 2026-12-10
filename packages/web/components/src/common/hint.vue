<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  k-hint：带悬浮提示（tooltip）的问号图标。
  默认是纯展示的提示图标；当传入 v-model（modelValue 有值）时变为
  可点击的开关图标（常用于控制帮助文案或更多信息的显隐）。
-->
<template>
  <el-tooltip :placement="placement">
    <template #content>
      <div class="k-hint-content">
        <slot></slot>
      </div>
    </template>
    <span class="k-hint" :class="{ active: modelValue, pointer }" @click="onClick">
      <k-icon :name="name"/>
    </span>
  </el-tooltip>
</template>

<script lang="ts" setup>
import type { Placement } from "element-plus";
import { computed, type PropType } from "vue";

const props = defineProps({
    // 默认值与 el-tooltip 自身的 placement 默认（bottom）保持一致；
    // type 断言为 Placement 是 Vue 官方的字面量联合 prop 惯用写法，
    // 运行时校验仍走 String 构造器
    placement: {
        type: String as PropType<Placement>,
        default: "bottom",
    },
    modelValue: {},
    name: { type: String, default: "question-empty" },
});

const emit = defineEmits(["update:modelValue"]);

// modelValue 被显式传入时才呈现手型光标并响应点击（开关语义）
const pointer = computed(() => props.modelValue !== undefined);

function onClick() {
    if (!pointer.value) return;
    emit("update:modelValue", !props.modelValue);
}
</script>

<style lang="scss">

.k-hint {
  opacity: 0.5;
  color: var(--k-text-normal);
  margin-left: 0.25rem;
  transition: 0.3s ease;
  vertical-align: -2px;

  &:hover, &.active {
    opacity: 1;
  }
}

.k-hint.pointer {
  cursor: pointer;
}

.k-hint-content {
  line-height: 1.5;
  max-width: 20rem;
}

</style>
