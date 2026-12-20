<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <el-dialog :model-value="!!active" @update:model-value="active = ''" class="install-panel" destroy-on-close>
    <template v-if="active" #header="{ titleId, titleClass }">
      <span :id="titleId" :class="titleClass">
        {{ active + (workspace ? ' (工作区)' : '') }}
      </span>
      <el-select v-if="data" :disabled="!!workspace" v-model="selectVersion">
        <el-option v-for="({ result }, version) in data" :key="version" :value="version">
          {{ version }}
          <template v-if="version === current">(当前)</template>
          <span :class="[result, 'theme-color', 'dot-hint']"></span>
        </el-option>
      </el-select>
    </template>

    <p class="danger" v-if="danger">{{ danger }}</p>
    <p class="warning" v-if="warning">{{ warning }}</p>

    <div v-if="!data && active && !workspace">
      <p>正在加载版本数据……</p>
    </div>

    <p v-if="store.dependencies?.[active] && !current" class="danger">
      该依赖的安装发生了错误，你可以尝试修复或移除它。
    </p>

    <el-scrollbar v-if="version && data?.[version] && Object.keys(data[version]?.peers ?? {}).length">
      <table>
        <thead>
          <tr>
            <th>依赖名称</th>
            <th>版本区间</th>
            <th>当前版本</th>
            <th>可用性</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(peer, name) in data[version]?.peers" :key="name">
            <td class="text-left">{{ name }}</td>
            <td>{{ peer.request }}</td>
            <td>
              <span class="wrapper" v-if="store.registry?.[name] && !getWorkspaceVersion(name)">
                <span class="shadow">{{ getVersion(name) || 'Select' }}</span>
                <el-select
                  class="frameless"
                  :model-value="getVersion(name) ?? ''"
                  @update:model-value="setVersion(name, $event)"
                >
                  <el-option value="">移除依赖</el-option>
                  <el-option v-for="(_, version) in store.registry[name]" :key="version" :value="version">
                    {{ version }}
                    <template v-if="version === current">(当前)</template>
                    <!-- <span :class="[result, 'theme-color', 'dot-hint']"></span> -->
                  </el-option>
                </el-select>
              </span>
              <template v-else>{{ peer.resolved }}{{ getWorkspaceVersion(name) ? ' (工作区)' : '' }}</template>
            </td>
            <td :class="['theme-color', peer.result]">
              <span class="inline-flex items-center gap-1">
                <k-icon :name="getResultIcon(peer.result)"></k-icon>
                {{ getResultText(peer, name) }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </el-scrollbar>

    <template v-if="active && !global.static" #footer>
      <div class="left">
        <el-checkbox :model-value="bulkMode" @update:model-value="bulkMode = Boolean($event)">
          批量操作模式
          <k-hint>
            批量操作模式下，你可以同时安装、更新或移除多个插件。勾选此选项后，你的所有操作会被暂存，直到你点击右上角的“应用更改”按钮。
          </k-hint>
        </el-checkbox>
      </div>
      <div class="right">
        <el-button v-if="local" type="primary" @click="configure()">配置</el-button>
        <template v-if="workspace">
          <el-button v-if="showRemoveButton" @click="installDep('', true)" type="danger">移除</el-button>
          <el-button v-else @click="installDep(workspace)" type="success">添加</el-button>
        </template>
        <template v-else-if="data">
          <el-button v-if="showRemoveButton" @click="installDep('', true)" type="danger">卸载</el-button>
          <el-button :type="result ?? ''" @click="installDep(version ?? '')" :disabled="unchanged">
            {{ current ? '更新' : store.dependencies?.[active] ? '修复' : '安装' }}
          </el-button>
        </template>
      </div>
    </template>
  </el-dialog>

  <remove-config-dialog
    v-if="removeDialogShown"
    :names="removeDialogNames"
    @confirm="onRemoveConfirm"
    @close="removeDialogShown = false"
  ></remove-config-dialog>
</template>

<script lang="ts" setup>
import {
    type Dict,
    global,
    send,
    store,
    useConfig,
    useContext,
} from "@koishi-ce/client";
import { parse } from "semver";
import { computed, reactive, ref, watch } from "vue";
import { active } from "../utils";
import RemoveConfigDialog from "./remove-config-dialog.vue";
import {
    analyzeVersions,
    install,
    type PeerInfo,
    type ResultType,
} from "./utils";

const ctx = useContext();
const config = useConfig();

const removeDialogShown = ref(false);
const removeDialogNames = ref<string[]>([]);

/** 共享确认对话框回调:按用户选择继续单包卸载链。 */
function onRemoveConfirm(removeConfig: boolean) {
    installDep("", false, removeConfig);
}

// el-checkbox 的 v-model 目标：收敛为必然的 boolean（配置缺省时视为关闭）
const bulkMode = computed({
    get: () => config.value.market.bulkMode ?? false,
    set: (value: boolean) => (config.value.market.bulkMode = value),
});

function installDep(
    version: string,
    checkConfig = false,
    removeConfig = false,
) {
    const target = active.value;
    if (!target) return;

    // workspace packages don't need to be installed
    if (config.value.market.bulkMode && !workspace.value) {
        // override 暂存区可能尚未初始化，写入前确保存在
        config.value.market.override ??= {};
        if (dep.value?.resolved === version || (!version && !dep.value)) {
            delete config.value.market.override[target];
        } else {
            config.value.market.override[target] = version;
        }
        active.value = "";
        return;
    }

    // 1. The plugin is to be removed.
    // 2. The plugin has config entries.
    // 3. `removeConfig` is not set.
    if (checkConfig && ctx.configWriter?.get(target)?.length) {
        if (typeof config.value.market?.removeConfig !== "boolean") {
            removeDialogNames.value = [target];
            removeDialogShown.value = true;
            return;
        } else {
            removeConfig = config.value.market.removeConfig;
        }
    }

    versions[target] = version;
    return install(versions, async () => {
        if (workspace.value) return;
        if (version) {
            for (const key in versions) {
                ctx.configWriter?.ensure(key, key !== target);
            }
        } else if (removeConfig) {
            ctx.configWriter?.remove(target);
        }
    });
}

const version = computed({
    get: () => versions[active.value],
    set: (value) => {
        // 设为 undefined 视为清除该包的暂存版本（不留值为 undefined 的脏键）
        if (value === undefined) {
            delete versions[active.value];
        } else {
            versions[active.value] = value;
        }
    },
});

const selectVersion = computed({
    get() {
        if (store.dependencies?.[active.value]?.request === version.value) {
            return `${version.value} (当前)`;
        } else {
            return version.value ?? "";
        }
    },
    set(value) {
        version.value = value;
    },
});

const versions = reactive<Dict<string>>({});

function getOverride() {
    if (!config.value.market.bulkMode) return versions;
    // bulkMode 下写入 override 暂存区，未初始化时先建空对象
    config.value.market.override ??= {};
    return config.value.market.override;
}

function getVersion(name: string) {
    const override = getOverride();
    return override[name];
}

function setVersion(name: string, version: string) {
    const override = getOverride();
    if (version) {
        override[name] = version;
    } else {
        delete override[name];
    }
}

const unchanged = computed(() => {
    // 无选中版本时 data 里查不到对应条目，视为无变化（禁用按钮）
    if (!version.value) return true;
    return (
        !data.value?.[version.value] ||
        (version.value === store.dependencies?.[active.value]?.request &&
            !!store.dependencies?.[active.value]?.resolved)
    );
});

const dep = computed(() => store.dependencies?.[active.value]);
const current = computed(() => store.dependencies?.[active.value]?.resolved);
const local = computed(() => store.packages?.[active.value]);

const showRemoveButton = computed(() => {
    return (
        current.value ||
        store.dependencies?.[active.value] ||
        (config.value.market.bulkMode &&
            config.value.market.override?.[active.value])
    );
});

const workspace = computed(() => getWorkspaceVersion(active.value));

function getWorkspaceVersion(name: string) {
    // workspace plugins:     dependencies ? packages √
    // workspace non-plugins: dependencies √ packages ×
    if (store.dependencies?.[name]?.workspace) {
        return store.dependencies?.[name]?.resolved;
    }
    if (store.packages?.[name]?.workspace) {
        return store.packages?.[name]?.package.version;
    }
    // 非 workspace 包没有工作区版本，显式返回 undefined
    return undefined;
}

const data = computed(() => {
    if (!active.value || workspace.value) return;
    return analyzeVersions(active.value, getVersion);
});

const danger = computed(() => {
    if (workspace.value) return;
    // 无选中版本时无从查询特定版本的废弃标记
    const deprecated = version.value
        ? store.registry?.[active.value]?.[version.value]?.deprecated
        : undefined;
    if (deprecated) return `此版本已废弃：${deprecated}`;
    if (store.market?.data[active.value]?.insecure) {
        return "警告：从此插件的最新版本中检测出安全性问题。安装或升级此插件可能导致严重问题。";
    }
    // 无危险信息时显式返回 undefined（区块不渲染）
    return;
});

const warning = computed(() => {
    if (!version.value || !current.value || workspace.value) return;
    try {
        const source = parse(current.value);
        const target = parse(version.value);
        // 非语义化版本（如 file: 依赖）解析为 null，无从比较主次版本号
        if (!source || !target) return;
        if (
            source.major !== target.major ||
            (!source.major && source.minor !== target.minor)
        ) {
            return "提示：你正在更改依赖的主版本号。这可能导致不兼容的行为。";
        }
    } catch {}
    // 主次版本未变或版本不可解析时无提示，显式返回 undefined（区块不渲染）
    return;
});

const result = computed(() => {
    if (!version.value) return;
    // version 可能来自 override 暂存或只剥了 ^/~ 的依赖 range，未必是
    // analyzeVersions 以精确版本号为键的合法键，查不到时按未定级处理；
    // file: 本地依赖的 request（如 file:./xxx）也走此兜底，
    // 上游缺陷追踪：https://github.com/koishijs/koishi/issues/1550
    const entry = data.value?.[version.value];
    if (!entry) return;
    if (entry.result === "danger" || danger.value) return "danger";
    if (entry.result === "warning" || warning.value) return "warning";
    return entry.result;
});

function shouldFetchRegistry(name: string) {
    return !store.registry?.[name] && !getWorkspaceVersion(name);
}

watch(
    () => (version.value ? data.value?.[version.value]?.peers : undefined),
    async (peers) => {
        if (!peers) return;
        const names = Object.keys(peers).filter(shouldFetchRegistry);
        let registry: typeof store.registry = {};
        if (names.length) {
            registry = await send("market/registry", names);
        }
        Object.assign(registry, store.registry);
        if (config.value.market.bulkMode) return;

        // rebuild versions
        for (const name of Object.keys(versions)) {
            if (name === active.value) continue;
            if (name in peers) continue;
            delete versions[name];
        }
        for (const name in peers) {
            if (!registry[name]) continue;
            // noUncheckedIndexedAccess：逐项判空后取判级结果
            const peer = peers[name];
            if (!peer) continue;
            if (peer.result !== "warning" && peer.result !== "danger") continue;
            // 取该依赖最新版本号作为待装版本；取不到则跳过
            const latest = Object.keys(registry[name])[0];
            if (!latest) continue;
            versions[name] = latest;
        }
    },
);

watch(
    active,
    async (name) => {
        if (!name) return;

        version.value =
            config.value.market.override?.[active.value] ||
            store.dependencies?.[active.value]?.request ||
            Object.keys(store.registry?.[name] || {})[0];

        if (shouldFetchRegistry(name)) {
            const registry = await send("market/registry", [name]);
            version.value = Object.keys(registry[active.value] ?? {})[0];
        }
    },
    { immediate: true },
);

function configure() {
    ctx.configWriter?.ensure(active.value);
    active.value = "";
}

function getResultIcon(type: ResultType) {
    switch (type) {
        case "primary":
            return "info-full";
        case "warning":
            return "exclamation-full";
        case "danger":
            return "times-full";
        case "success":
            return "check-full";
    }
}

function getResultText(peer: PeerInfo, name: string) {
    const isOverriden = name in getOverride();
    const isInstalled = store.packages
        ? !!store.packages[name]
        : !!store.dependencies?.[name];
    switch (peer.result) {
        case "primary":
            return isOverriden ? "等待移除" : "可选";
        case "danger":
            return peer.resolved
                ? "不兼容"
                : isOverriden
                  ? "等待移除"
                  : "未下载";
        case "success":
            return isOverriden
                ? isInstalled
                    ? "等待更新"
                    : "等待安装"
                : "已下载";
    }
    // warning 未定级没有对应文案，显式返回 undefined（单元格仅显示图标）
    return undefined;
}
</script>

<style lang="scss">

.theme-color {
  @mixin apply-color($name) {
    &.#{$name} {
      color: var(--#{$name});
    }
  }

  @include apply-color(primary);
  @include apply-color(success);
  @include apply-color(warning);
  @include apply-color(danger);
}

.install-panel {
  .el-dialog__header {
    display: flex;
    gap: 0 0.5em;
    align-items: center;
    padding-right: 36px;
    padding-bottom: 4px;

    .el-dialog__title {
      font-weight: 500;
      color: var(--fg1);
      margin-right: 0.5rem;
      flex: 0 0 auto;
    }

    .el-select {
      flex: 1 1 auto;
      max-width: 12.5rem;
      margin: -2px 0 -4px;
    }
  }

  .warning {
    color: var(--k-color-warning);
  }

  .danger {
    color: var(--k-color-danger);
  }

  .version-badges {
    float: right;
    margin-right: -12px;
  }

  .el-dialog__body {
    padding: 0 20px;
    min-height: 40px;

    > div {
      margin: 1rem 0;
    }

    &:last-child {
      padding-bottom: 1rem;
    }
  }

  table {
    thead, tbody {
      td, th {
        padding: 0.5em 0.875em;
        white-space: nowrap;
      }
    }
  }

  span.link {
    &:hover {
      cursor: pointer;
      text-decoration: underline;
    }
  }

  .el-button + .el-button {
    margin-left: 1rem;
  }

  .el-dialog__footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .wrapper {
    position: relative;
    display: inline-flex;

    .shadow {
      letter-spacing: 1px;
      visibility: hidden;
      padding-right: 22px; // .el-input__suffix
    }

    .el-select {
      position: absolute;
      left: 0;
      top: 50%;
      right: 0;
      transform: translateY(-50%);
    }
  }
}

.dot-hint::before {
  content: '';
  position: absolute;
  border-radius: 100%;
  width: 0.5rem;
  height: 0.5rem;
  top: 50%;
  right: 20px;
  transform: translate(0, -50%);
  background-color: currentColor;
  transition: background-color 0.3s ease;
  box-shadow: 1px 1px 2px #3333;
}

</style>
