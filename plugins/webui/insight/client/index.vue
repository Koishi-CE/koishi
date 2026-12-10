<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-layout main="darker">
    <div ref="root" :class="{ insight: true, 'has-highlight': tooltip.active }">
      <svg
        ref="svg"
        id="couple"
        v-bind="svgAttrs"
      >
        <g class="links">
          <link-view
            v-for="(link, index) in links" :key="index"
            :link="link"
            :class="{ highlight: subgraph.links.has(link) }"
            @mouseenter="onMouseEnterLink"
            @mouseleave="onMouseLeaveLink"
          ></link-view>
        </g>
        <g class="nodes">
          <node-view
            v-for="(node, index) in nodes" :key="index"
            :class="{ highlight: subgraph.nodes.has(node) }"
            :node="node" :is-active="node === fNode"
            @mouseenter.stop.prevent="onMouseEnterNode(node, $event)"
            @mouseleave.stop.prevent="onMouseLeaveNode(node, $event)"
            @mousedown.stop.prevent="onDragStart(node, $event)"
            @touchstart.stop.prevent="onDragStart(node, $event)"
          ></node-view>
        </g>
      </svg>
      <transition name="fade">
        <div class="tooltip" v-show="tooltip.active" :style="tooltip.style">
          <div v-for="(line, index) of tooltip.content.split('\n')" :key="index">{{ line }}</div>
        </div>
      </transition>
    </div>
  </k-layout>
</template>

<script lang="ts" setup>
/**
 * 依赖图页面主组件：以 d3-force 力导向图渲染 insight 服务推送的插件拓扑。
 *
 * - 布局：link / charge / x / y 四种力叠加，容器尺寸变化时节流重置并重启模拟；
 * - 交互：节点可拖拽（固定坐标 fx/fy），悬停节点 / 连线显示 tooltip，
 *   并高亮节点的全部祖先子图（向上追溯的所有依赖链）。
 */
import { store } from "@koishi-ce/client";
import { useElementSize, useEventListener, watchThrottled } from "@vueuse/core";
import * as d3 from "d3-force";
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import LinkView from "./link.vue";
import NodeView from "./node.vue";
import { getEventPoint, useTooltip } from "./tooltip";
import type { Link, Node } from "./utils";

const { t } = useI18n();

const root = ref<HTMLElement>();
const { width, height } = useElementSize(root);

const tooltip = useTooltip();
// null 表示当前无拖拽/焦点对象
const dragged = ref<Node | null>(null);
const fNode = ref<Node | null>(null);
const fLink = ref<Link | null>(null);

// 服务端数据为 Insight.Node/Insight.Link 形态;d3 初始化会把节点/连线的
// 模拟字段与对象引用就地写入同一批对象,故按客户端形态断言使用;
// store.insight 在服务端推送到达前未初始化,先以空数组兜底,数据到达后由下方 watch 合并
const nodes = reactive<Node[]>((store.insight?.nodes ?? []) as Node[]);
// d3-force 的 forceLink 初始化会把边源的 number 就地变异为节点引用，
// 同一对象跨生命周期两种形状（推送态 Insight.Link vs 渲染态 Link），
// 互不可赋值只能双重断言；.vue 不进 tsc，此处仅作文档性精确化
const links = computed<Link[]>(
    // biome-ignore lint/plugin/no-double-cast: R3 d3-force 就地变异：forceLink 初始化把边源 number 变异为节点引用，同一对象跨生命周期两种形状互不可赋值；.vue 不进 tsc，断言仅文档性
    () => (store.insight?.edges ?? []) as unknown as Link[],
);

/**
 * 计算外层 svg 的尺寸与 transform：先求出全部节点的包围盒，
 * 再按容器宽高比取较小的缩放比并居中，使整幅图恰好铺满可视区域。
 */
const svgAttrs = computed(() => {
    // 求所有节点的包围盒（最小/最大坐标）
    let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
    for (const node of nodes) {
        // 模拟首次 tick 前坐标尚未初始化(undefined),按 0 参与包围盒,模拟启动后自然恢复
        minX = Math.min(minX, node.x ?? 0);
        minY = Math.min(minY, node.y ?? 0);
        maxX = Math.max(maxX, node.x ?? 0);
        maxY = Math.max(maxY, node.y ?? 0);
    }
    const vpWidth = maxX - minX + 200;
    const vpHeight = maxY - minY + 200;
    let transform: string;
    if (width.value / vpWidth > height.value / vpHeight) {
        const scale = height.value / vpHeight;
        const realWidth = vpWidth * scale;
        transform = `scale(${scale}) translateX(${(width.value - realWidth) / 2 / scale}px)`;
    } else {
        const scale = width.value / vpWidth;
        const realHeight = vpHeight * scale;
        transform = `scale(${scale}) translateY(${(height.value - realHeight) / 2 / scale}px)`;
    }
    return {
        width: `${vpWidth}px`,
        height: `${vpHeight}px`,
        viewBox: `${minX - 100} ${minY - 100} ${vpWidth} ${vpHeight}`,
        style: {
            transform,
            transformOrigin: "top left",
        },
    };
});

/** 连线的权重：实线（调用关系）权重 1，虚线（服务注入）权重 0.2。 */
function weight(link: Link) {
    return link.type === "solid" ? 1 : 0.2;
}

/** 节点的（加权）度数：与其相连的所有连线权重之和。 */
function degree(node: Node) {
    let count = 0;
    for (const link of links.value) {
        if (link.source !== node && link.target !== node) continue;
        count += weight(link);
    }
    return count;
}

// 引力模型：连线强度按权重归一，并除以两端节点度数的较小值，
// 度数高的节点之间引力更弱，避免中心过度聚拢
const forceLink = d3
    .forceLink<Node, Link>(links.value)
    .id((node) => node.uid)
    .strength((link) => {
        return (
            weight(link) / Math.min(degree(link.source), degree(link.target))
        );
    });

const forceManyBody = d3.forceManyBody<Node>();
const forceX = d3.forceX<Node>();
const forceY = d3.forceY<Node>();

const simulation = d3
    .forceSimulation(nodes)
    .force("link", forceLink)
    .force("charge", forceManyBody)
    .force("x", forceX)
    .force("y", forceY)
    .stop();

/**
 * 重置各力的参数并配置模拟退火节奏。
 *
 * x/y 两个定位力的强度按容器宽高比分配（窄的一轴更强的向心力），
 * alpha 衰减率由目标 alphaMin 与期望步数（logTicks）反推。
 */
function resetForce() {
    forceLink.distance(100); // (config.value.link.distance)
    forceManyBody.strength(-200); // (-config.value.strengh.repulsion)
    forceX.strength(0.1 * (height.value / (width.value + height.value) || 1)); // (config.value.strengh.centering)
    forceY.strength(0.1 * (width.value / (width.value + height.value) || 1)); // (config.value.strengh.centering)

    // alphaMin / alphaTicks 取指数刻度：6~7 个数量级,兼顾收敛速度与稳定性
    const alphaMin = Math.exp(-6); // (-config.value.simulation.logMin)
    const alphaTicks = Math.exp(7); // (config.value.simulation.logTicks)
    simulation
        .alpha(1) // config.value.simulation.initial)
        .alphaMin(alphaMin)
        .alphaDecay(1 - alphaMin ** (1 / alphaTicks));
}

onMounted(() => {
    resetForce();
    simulation.restart();

    watchThrottled(
        () => [
            // config.value.link.distance,
            // config.value.cluster,
            // config.value.strengh,
            // config.value.simulation,
            width.value,
            height.value,
        ],
        () => {
            resetForce();
            simulation.restart();
        },
        { deep: true, throttle: 100, trailing: true },
    );
});

// 服务端数据到达时做增量合并：保留仍存在节点的模拟坐标（避免整图重排），
// 移除消失的节点、更新字段，最后以较低初始能量（alpha 0.3）重启模拟
watch(
    () => store.insight,
    (value) => {
        if (!value) return;
        nodes.slice().forEach((source, index) => {
            const target = value.nodes.find((n) => n.uid === source.uid);
            if (!target) nodes.splice(index, 1);
        });
        for (const node of value.nodes) {
            const source = nodes.find((n) => n.uid === node.uid);
            if (source) {
                Object.assign(source, node);
            } else {
                nodes.push(node);
            }
        }
        simulation.nodes(nodes);
        // 同上：推送态 edges 到渲染态 Link 的就地变异边界（见 links 声明处注释）
        // biome-ignore lint/plugin/no-double-cast: R3 d3-force 就地变异：forceLink 初始化把边源 number 变异为节点引用，同一对象跨生命周期两种形状互不可赋值；.vue 不进 tsc，断言仅文档性
        forceLink.links(value.edges as unknown as Link[]);
        simulation.alpha(0.3).restart();
    },
);

useEventListener("mousemove", onDragMove);
useEventListener("touchmove", onDragMove);
useEventListener("mouseup", onDragEnd);
useEventListener("touchend", onDragEnd);

/** 悬停节点：记录焦点节点并弹出 tooltip（插件名 + 提供的服务列表）。 */
function onMouseEnterNode(node: Node, event: MouseEvent) {
    fNode.value = node;
    const result = [t("insight.plugin", [node.name])];
    if (node.services) {
        result.push(t("insight.services", [node.services.join("，")]));
    }
    tooltip.activate(result.join("\n"), event);
}

// 离开节点仅清焦点；事件对象未用，为保持模板事件签名位置而下划线化
function onMouseLeaveNode(node: Node, _event: MouseEvent) {
    if (dragged.value === node) return;
    fNode.value = null;
    tooltip.deactivate(300);
}

/** 悬停连线：tooltip 显示边的类型（服务/调用）与两端插件名。 */
function onMouseEnterLink(link: Link, event: MouseEvent) {
    fLink.value = link;
    const type =
        link.type === "dashed"
            ? t("insight.linkService")
            : t("insight.linkInvoke");
    tooltip.activate(
        t("insight.linkText", [type, link.source.name, link.target.name]),
        event,
    );
}

// 离开连线仅清焦点；参数均未用，为保持模板事件签名位置而下划线化
function onMouseLeaveLink(_link: Link, _event: MouseEvent) {
    fLink.value = null;
    tooltip.deactivate(300);
}

/** 拖拽开始：固定节点坐标（fx/fy 设为当前值）并加热模拟，使拖拽带动画反馈。 */
function onDragStart(node: Node, event: MouseEvent | TouchEvent) {
    dragged.value = node;
    simulation.alphaTarget(0.3).restart();
    const point = getEventPoint(event);
    node.lastX = point.clientX;
    node.lastY = point.clientY;
    node.fx = node.x;
    node.fy = node.y;
}

/** 拖拽中：按指针位移增量更新固定坐标。 */
function onDragMove(event: MouseEvent | TouchEvent) {
    const node = dragged.value;
    if (!node) return;
    const point = getEventPoint(event);
    // fx/fy 与 lastX/lastY 在 onDragStart 中必已就位,?? 0 仅作类型层兜底
    node.fx = (node.fx ?? 0) + point.clientX - (node.lastX ?? 0);
    node.fy = (node.fy ?? 0) + point.clientY - (node.lastY ?? 0);
    node.lastX = point.clientX;
    node.lastY = point.clientY;
}

/** 拖拽结束：解除坐标固定（节点回归力学模拟）并冷却模拟。 */
// 结束源（鼠标/触摸）不影响收尾逻辑；事件对象为保持
// useEventListener 回调签名位置而下划线化
function onDragEnd(_event: MouseEvent | TouchEvent) {
    simulation.alphaTarget(0);
    const node = dragged.value;
    if (!node) return;
    node.fx = null;
    node.fy = null;
    fNode.value = null;
    dragged.value = null;
}

/** 高亮子图：节点集合 + 边集合。 */
interface Graph {
    nodes: Set<Node>;
    links: Set<Link>;
}

const getEmptyGraph = (): Graph => ({
    nodes: new Set(),
    links: new Set(),
});

/** 仅含一条边及其两端节点的子图。 */
const getLinkGraph = (link: Link): Graph => ({
    nodes: new Set([link.source, link.target]),
    links: new Set([link]),
});

/**
 * 求节点的祖先子图：从该节点出发，沿边反向（target -> source）不断
 * 收集指向已选节点的边与它的 source 端，迭代到不动点，即该节点
 * 全部上游依赖链（含直接与间接依赖）。
 */
const getAncestorGraph = (node: Node): Graph => {
    const graph: Graph = {
        nodes: new Set([node]),
        links: new Set(),
    };
    let flag = true;
    while (flag) {
        flag = false;
        for (const link of links.value) {
            if (graph.links.has(link)) continue;
            if (graph.nodes.has(link.target)) {
                graph.nodes.add(link.source);
                graph.links.add(link);
                flag = true;
            }
        }
    }
    return graph;
};

// 当前应高亮的子图：悬停边时只取该边，悬停节点时取其祖先子图，无焦点为空
const subgraph = computed<Graph>(() => {
    if (fLink.value) return getLinkGraph(fLink.value);
    if (!fNode.value) return getEmptyGraph();
    return getAncestorGraph(fNode.value);
});
</script>

<style lang="scss" scoped>

.insight {
  width: 100%;
  height: 100%;
}

.tooltip {
  position: fixed;
  pointer-events: none;
  user-select: none;
  padding: 4px 8px;
  transition: 0.3s ease;

  &::after {
    z-index: -1;
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
    border-radius: 6px;
    background-color: var(--card-bg);
    opacity: 0.6;
    transition: 0.3s ease;
  }

  &.fade-enter-from, &.fade-leave-to {
    opacity: 0;
  }
}

</style>
