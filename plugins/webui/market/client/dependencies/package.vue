<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <article :class="['dep-card', item.kind]">
    <div class="dep-card-content">
      <div class="dep-card-head">
        <div class="dep-card-title">
          <h3 :title="item.name">{{ item.kind === "alias" ? item.name : shortName }}</h3>
          <span v-if="!readOnly" class="dep-sub" :title="item.name">{{ item.name }}</span>
        </div>
        <div v-if="showCurrent || ignored" class="dep-card-badges">
          <span
            v-if="showCurrent"
            class="dep-version-chip"
            :title="dep?.request || currentLabel"
          >{{ currentLabel }}</span>
          <span v-if="ignored" class="dep-badge">{{ t("dependencies.card.ignoredBadge") }}</span>
        </div>
      </div>

      <div v-if="readOnly" class="dep-readonly-detail">
        <span v-if="item.kind === 'alias'" :title="dep?.request">→ {{ aliasTarget }}</span>
        <template v-else>
          <span :title="item.name">{{ item.name }}</span>
          <span v-if="dep?.request && dep.request !== item.name" :title="dep.request">{{ dep.request }}</span>
        </template>
      </div>

      <div v-if="targetVersion || (removing && dep?.request)" class="dep-card-meta">
        <span v-if="targetVersion" :class="['dep-version-flow', { 'dep-pending-label': change }]">
          <span v-if="dep?.resolved" :title="currentLabel">{{ currentLabel }}</span>
          <span v-if="dep?.resolved" class="dep-version-arrow">→</span>
          <strong :title="targetVersion">{{ targetVersion }}</strong>
        </span>
        <span v-if="dep?.request" class="dep-range" :title="dep.request">{{ dep.request }}</span>
      </div>
      <div v-else-if="item.kind === 'error' || item.kind === 'invalid'" class="dep-card-meta">
        <span class="dep-version-chip" :title="currentLabel">{{ currentLabel }}</span>
        <span v-if="item.kind === 'invalid'" class="dep-range invalid" :title="dep?.request">{{ dep?.request }}</span>
        <span v-else-if="errorText" class="dep-error" :title="errorText">{{ errorText }}</span>
      </div>
      <p v-if="fetching" class="dep-fetching">{{ t("dependencies.card.fetching") }}</p>

      <div v-if="item.kind === 'unconfigured' && !fetching" class="dep-card-actions">
        <div class="dep-card-buttons">
          <el-button size="small" @click="configure">
            {{ t("dependencies.card.configure") }}
          </el-button>
          <button
            v-if="dep && change?.type !== 'remove'"
            type="button"
            class="dep-icon-btn danger"
            :title="t('dependencies.card.uninstall')"
            :aria-label="t('dependencies.card.uninstall')"
            @click="uninstall"
          ><k-icon name="delete" /></button>
        </div>
      </div>

      <div v-if="actionable" class="dep-card-actions">
        <el-select
          v-if="versionControlReady && versionList.length"
          ref="versionSelect"
          v-model="selectedVersion"
          :class="['dep-version-select', { 'dep-version-remove': removing }]"
          :empty-values="[undefined, null]"
          :placeholder="placeholderText"
          :aria-label="t('dependencies.card.chooseVersion')"
          automatic-dropdown
          @visible-change="onSelectVisible"
        >
          <el-option v-if="dep" value="" :label="t('dependencies.card.remove')">
            <strong class="dep-remove-option">{{ t("dependencies.card.remove") }}</strong>
          </el-option>
          <el-option v-for="version in versionList" :key="version" :value="version" :label="version">
            {{ version }}
            <template v-if="version === dep?.resolved">({{ t("dependencies.card.currentMark") }})</template>
          </el-option>
        </el-select>
        <button
          v-else-if="versionList.length"
          type="button"
          :class="['dep-version-placeholder', { 'dep-version-remove': removing }]"
          :title="placeholderText"
          :aria-label="`${t('dependencies.card.chooseVersion')}: ${placeholderText}`"
          aria-haspopup="listbox"
          @click="activateSelect"
        >
          <span>{{ placeholderText }}</span>
          <k-icon name="chevron-down" />
        </button>
        <span
          v-else
          :class="['dep-version-placeholder', 'static', { 'dep-version-remove': removing }]"
          :title="placeholderText"
        >
          <span>{{ placeholderText }}</span>
        </span>

        <div class="dep-card-buttons">
          <el-button v-if="item.kind === 'updatable' && latest" size="small" type="primary" @click="applyUpdate">
            {{ t("dependencies.card.update") }}
          </el-button>
          <el-button v-if="item.kind === 'updatable'" size="small" @click="ignoreUpdate">
            {{ t("dependencies.card.ignore") }}
          </el-button>
          <el-button v-if="change" size="small" @click="cancelChange">
            <k-icon name="undo" />
            {{ t("dependencies.card.cancelChange") }}
          </el-button>
          <el-button v-if="hasConfig" size="small" @click="configure">
            {{ t("dependencies.card.configure") }}
          </el-button>
          <button
            v-if="dep && change?.type !== 'remove'"
            type="button"
            class="dep-icon-btn danger"
            :title="t('dependencies.card.uninstall')"
            :aria-label="t('dependencies.card.uninstall')"
            @click="uninstall"
          ><k-icon name="delete" /></button>
        </div>
      </div>
    </div>
  </article>
</template>

<script lang="ts" setup>
/**
 * 依赖卡片:数百张在卡片墙中全量实例化,任何常驻重控件都会乘以
 * 卡片总数——版本下拉(el-select 含 popper 组件树)默认以纯文本
 * 占位,点击才挂载,收起即回收;「移除依赖」以下拉空值表达,不引入
 * 魔法哨兵字符串(编解码见 dependency-helpers)。卸载/配置等
 * el-button 为轻组件,常驻渲染不违背懒挂载的性能约束。
 */

import { store, useConfig, useContext } from "@koishi-ce/client";
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { DependencyItem } from "./dependency-groups.ts";
import {
    decodeOverrideEntry,
    getAliasTarget,
    getShortName,
} from "./dependency-helpers.ts";
import { isUpdateIgnored, resolveLatest } from "./ignore-policy.ts";

const props = defineProps<{ item: DependencyItem }>();

const emit = defineEmits<{
    /** 请求打开「忽略更新」对话框(页面级单例)。 */
    // biome-ignore lint/style/useShorthandFunctionType: 调用签名风格保证影子 vue-tsc 对事件参数的跨组件推断
    (event: "ignore", name: string): void;
}>();

const { t } = useI18n();
const config = useConfig();
const ctx = useContext();

const dep = computed(() => store.dependencies?.[props.item.name]);
const change = computed(() =>
    decodeOverrideEntry(config.value.market.override?.[props.item.name]),
);

const versionList = computed(() =>
    Object.keys(store.registry?.[props.item.name] ?? {}),
);
const latest = computed(() => {
    const fallback = dep.value?.latest;
    const versions = versionList.value;
    return resolveLatest(
        versions.length || !fallback ? versions : [fallback],
        config.value.market.blockPrerelease ?? false,
    );
});

// v-memo 只跟踪包名与分类，正交状态直接订阅数据源。
const ignored = computed(() =>
    isUpdateIgnored(
        config.value.market.ignoreUpdates?.[props.item.name],
        latest.value,
    ),
);
const fetching = computed(() => !!dep.value?.fetching);
const kindLabel = computed(() => t(`dependencies.filters.${props.item.kind}`));
const shortName = computed(() => getShortName(props.item.name));
const aliasTarget = computed(
    () => getAliasTarget(dep.value?.request ?? "") ?? "—",
);
const removing = computed(() => change.value?.type === "remove");
const targetVersion = computed(() => {
    if (change.value?.type === "set") return change.value.version;
    if (props.item.kind === "updatable") return latest.value;
    return undefined;
});
const errorText = computed(() => {
    if (props.item.kind !== "error") return undefined;
    return dep.value?.error === "not-found"
        ? t("dependencies.card.errorNotFound")
        : t("dependencies.card.errorNetwork");
});

const readOnly = computed(
    () => props.item.kind === "alias" || props.item.kind === "local",
);
const showCurrent = computed(
    () => readOnly.value || props.item.kind === "unconfigured",
);
const actionable = computed(
    () =>
        !readOnly.value &&
        props.item.kind !== "invalid" &&
        props.item.kind !== "unconfigured" &&
        !fetching.value,
);

/** 「当前」展示值:unconfigured 卡无快照条目,退显本地已下载版本。 */
const currentLabel = computed(() => {
    if (dep.value?.resolved) return dep.value.resolved;
    if (props.item.kind === "unconfigured") {
        return store.packages?.[props.item.name]?.package.version ?? "—";
    }
    return "—";
});

const selectedVersion = computed({
    get() {
        if (removing.value) return "";
        if (change.value?.type === "set") return change.value.version;
        return dep.value?.resolved ?? latest.value ?? "";
    },
    set(value: string) {
        const override = (config.value.market.override ??= {});
        if (!value) {
            // 已装包选空值 = 移除依赖;待装包(快照无此条目)清空选择
            if (dep.value) {
                override[props.item.name] = "";
            } else {
                delete override[props.item.name];
            }
        } else if (value === dep.value?.resolved) {
            // 选回当前已装版本 = 撤销暂存变更
            delete override[props.item.name];
        } else {
            override[props.item.name] = value;
        }
    },
});

const versionControlReady = ref(false);
const versionSelect = ref<{ focus?: () => void }>();

const placeholderText = computed(() => {
    if (removing.value) return t("dependencies.card.remove");
    const value = selectedVersion.value;
    return value || kindLabel.value;
});

/** 点击占位:挂载 el-select 并聚焦(automatic-dropdown 下聚焦即展开)。 */
function activateSelect() {
    versionControlReady.value = true;
    void nextTick(() => versionSelect.value?.focus?.());
}

/** 下拉收起即回收组件树,回到轻量占位。 */
function onSelectVisible(visible: boolean) {
    if (!visible) versionControlReady.value = false;
}

function applyUpdate() {
    if (!latest.value) return;
    const override = (config.value.market.override ??= {});
    override[props.item.name] = latest.value;
}

/** 请求打开忽略更新对话框(事件转发经具名函数,规避内联 emit 的类型摩擦)。 */
function ignoreUpdate() {
    emit("ignore", props.item.name);
}

function cancelChange() {
    const override = config.value.market.override;
    if (override) delete override[props.item.name];
}

/** 该插件已有配置节点(config 插件缺席时无从判定,入口不渲染)。 */
const hasConfig = computed(
    () => !!ctx.configWriter?.get(props.item.name)?.length,
);

/** 跳转到配置页(ensure 对已有配置是定位跳转，对未配置插件会创建配置并跳转)。 */
function configure() {
    ctx.configWriter?.ensure(props.item.name);
}

/** 卸载:往 override 暂存移除标记,卡片进待应用态,应用时统一执行。 */
function uninstall() {
    const override = (config.value.market.override ??= {});
    override[props.item.name] = "";
}
</script>
