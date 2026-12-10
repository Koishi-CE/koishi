<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <g class="link">
    <line
      :x1="link.source.x"
      :y1="link.source.y"
      :x2="link.target.x"
      :y2="link.target.y"
      class="shadow"
      @mouseenter.stop.prevent="$emit('mouseenter', link, $event)"
      @mouseleave.stop.prevent="$emit('mouseleave', link, $event)"
    />
    <line
      :x1="link.source.x"
      :y1="link.source.y"
      :x2="arrow.x0"
      :y2="arrow.y0"
      :class="link.type"
    />
    <line
      :x1="arrow.x0"
      :y1="arrow.y0"
      :x2="arrow.x1"
      :y2="arrow.y1"
    />
    <line
      :x1="arrow.x0"
      :y1="arrow.y0"
      :x2="arrow.x2"
      :y2="arrow.y2"
    />
  </g>
</template>

<script lang="ts" setup>
// 依赖图的单条连线：由四段 line 组成——一段透明的粗 hitbox（承接鼠标事件）、
// 一段按类型着色的主线（solid 实线 / dashed 虚线）、两段箭头翼线。
// 箭头几何由 arrow 计算属性按两端坐标与常量实时求出。
import { computed } from "vue";
import { constants, type Link } from "./utils";

const props = defineProps<{
    link: Link;
}>();

defineEmits(["mouseenter", "mouseleave"]);

/**
 * 计算箭头的三个关键点：x0/y0 为箭头根部（沿连线方向从目标节点
 * 缩进 arrowOffset），x1/y1 与 x2/y2 为向两侧张开 arrowAngle 的两翼端点。
 */
const arrow = computed(() => {
    const { source, target } = props.link;
    // 模拟首次 tick 前坐标尚未写入(undefined),按 0 兜底避免算出 NaN
    const sourceX = source.x ?? 0;
    const sourceY = source.y ?? 0;
    const targetX = target.x ?? 0;
    const targetY = target.y ?? 0;
    const dx = targetX - sourceX;
    const dy = targetY - sourceY;
    const theta = Math.atan2(dy, dx);
    const x0 = targetX - constants.arrowOffset * Math.cos(theta);
    const y0 = targetY - constants.arrowOffset * Math.sin(theta);
    const x1 =
        x0 - constants.arrowLength * Math.cos(theta - constants.arrowAngle);
    const y1 =
        y0 - constants.arrowLength * Math.sin(theta - constants.arrowAngle);
    const x2 =
        x0 - constants.arrowLength * Math.cos(theta + constants.arrowAngle);
    const y2 =
        y0 - constants.arrowLength * Math.sin(theta + constants.arrowAngle);
    return { x0, y0, x1, y1, x2, y2 };
});
</script>

<style lang="scss" scoped>

g.link {
  line {
    transition: 0.3s ease;
    &:hover {
      stroke-width: 5;
    }
    &.dashed {
      stroke-dasharray: 6 6;
    }
    &.shadow {
      stroke: transparent !important;
      stroke-width: 6;
      cursor: pointer;
    }
    &:not(.shadow) {
      stroke: var(--k-text-light);
      stroke-opacity: 0.3;
      stroke-width: 3;
      pointer-events: none;
    }
  }

  .has-highlight &:not(.highlight) line {
    stroke-opacity: 0.1;
  }
  &.highlight line {
    stroke: var(--k-text-dark);
  }
}

</style>
