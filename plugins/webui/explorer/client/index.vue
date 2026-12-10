<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-layout menu="explorer">
    <template #header>
      {{ t('explorer.title') }}{{ active ? ' - ' + active : '' }}
    </template>

    <!-- 左侧栏：搜索框 + 可搜索/可重命名的文件树 -->
    <template #left>
      <el-scrollbar ref="root" @contextmenu.stop="trigger($event, rootEntry)">
        <div class="search">
          <el-input v-model="keyword">
            <template #suffix>
              <k-icon name="search"></k-icon>
            </template>
          </el-input>
        </div>
        <el-tree
          ref="tree"
          node-key="filename"
          :draggable="true"
          :data="data"
          :props="{ label: 'name', class: getClass }"
          :filter-node-method="filterNode"
          :allow-drag="allowDrag"
          :allow-drop="allowDrop"
          :default-expanded-keys="expandedKeys"
          @node-click="handleClick"
          @node-contextmenu="triggerTreeMenu"
          @node-expand="handleExpand"
          @node-collapse="handleCollapse"
          @node-drop="handleDrop"
          #="{ node }">
          <!-- 树节点内容：处于重命名态时渲染行内输入框，右侧 M 标记未保存的修改 -->
          <div class="item">
            <div class="label" :title="node.data['name']">
              <input
                v-focus
                v-if="node.data['filename'] === renaming"
                v-model="node.data['name']"
                @keypress.enter.prevent="confirmRename(node.data)"
                @keydown.escape.prevent="cancelRename()"
              />
              <template v-else>{{ node.data["name"] }}</template>
            </div>
            <div class="right">
              <template v-if="node.data.oldValue !== node.data.newValue">M</template>
            </div>
          </div>
        </el-tree>
      </el-scrollbar>
    </template>

    <!-- 主区域四态：未选文件 / 加载中 / 媒体预览（图片、音视频）/ CodeMirror 编辑器 -->
    <k-empty v-if="!files[active] || files[active]?.type === 'directory'">{{ t('explorer.view.empty') }}</k-empty>
    <div v-else-if="files[active]?.loading">
      <div class="el-loading-spinner">
        <svg class="circular" viewBox="25 25 50 50">
          <circle class="path" cx="50" cy="50" r="20" fill="none"></circle>
        </svg>
        <p class="el-loading-text">{{ t('explorer.view.loading') }}</p>
      </div>
    </div>
    <template v-else-if="files[active]?.mime">
      <k-image-viewer v-if="files[active]?.mime?.startsWith('image/')" :src="files[active]?.newValue ?? ''" />
      <audio v-else-if="files[active]?.mime?.startsWith('audio/')" :src="files[active]?.newValue ?? ''" controls />
      <video v-else-if="files[active]?.mime?.startsWith('video/')" :src="files[active]?.newValue ?? ''" controls />
      <div v-else>{{ t('explorer.view.unsupported', [files[active]?.mime]) }}</div>
    </template>
    <div ref="editor" v-else class="editor"></div>
  </k-layout>

  <!-- 删除确认对话框：目录名的结尾补 / 以区分文件与文件夹 -->
  <el-dialog v-model="showRemoving" destroy-on-close>
    {{ t(removing?.endsWith('/') ? 'explorer.view.removeDirectory' : 'explorer.view.removeFile', [removing]) }}
    <template #footer>
      <span class="dialog-footer">
        <el-button @click="removing = null">{{ t('explorer.view.cancel') }}</el-button>
        <el-button type="primary" @click="send('explorer/remove', removing?.slice(1) ?? ''), removing = null">
          {{ t('explorer.view.confirm') }}
        </el-button>
      </span>
    </template>
  </el-dialog>
</template>

<script lang="ts" setup>
/**
 * 文件管理器主页面：左侧文件树 + 右侧内容区。
 *
 * 内容区按选中文件分四态展示（空态 / 加载中 / 媒体预览 / CodeMirror 编辑器），
 * 文件的打开内容缓存在 Entry 的 oldValue/newValue 上，"M" 标记来自两者差异。
 * 这里同时注册页面动作（保存、刷新）与文件树右键菜单动作（新建、上传、
 * 下载、重命名、删除），并实现树内就地重命名（新建条目也复用该流程）。
 */
import {
    Binary,
    scrollActiveTree,
    send,
    store,
    useColorMode,
    useContext,
    useMenu,
} from "@koishi-ce/client";
import type { Entry } from "@koishi-ce/plugin-explorer";
import type { TreeInstance, TreeNodeData } from "element-plus";
import { computed, onActivated, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { createEditor, type EditorHandle } from "./editor";
import { useRename } from "./rename";
import { files, type TreeEntry, uploading, vFocus } from "./store";

const { t } = useI18n();
const ctx = useContext();
const route = useRoute();
const router = useRouter();
const keyword = ref(""); // 文件树过滤关键字
const tree = ref<TreeInstance | null>(null); // el-tree 实例（调用 filter() 做关键字过滤）
const root = ref<{ $el: HTMLElement } | null>(null); // 左侧滚动容器（滚动定位用）
const editor = ref<HTMLElement | null>(null); // 编辑器的挂载容器
const data = ref<TreeEntry[]>([]); // 本地文件树（含展开态，由服务端数据合并而来）
const removing = ref<string | null>(null); // 待删除条目的路径（结尾 / 表示目录），非空弹出确认框

const trigger = useMenu("explorer.tree");

/** el-tree 右键事件转发：el-tree 把事件对象声明为 Event，实际由 DOM 的
 * contextmenu 鼠标事件下发（必为 MouseEvent），故收窄后转发给 trigger */
function triggerTreeMenu(event: Event, data: TreeEntry) {
    // 安全断言：contextmenu 事件在浏览器中恒为 MouseEvent
    trigger(event as MouseEvent, data);
}

// 当前激活文件：取路由 /files/ 之后的路径段；不在 files 索引中则回退空串
const active = computed<string>({
    get() {
        const name = route.path.slice(6);
        return name in files ? name : "";
    },
    set(name) {
        if (!(name in files)) name = "";
        router.replace(`/files${name}`);
    },
});

// 就地重命名 / 新建流程（renaming 状态与 confirmRename 等实现见 rename.ts）
const { renaming, createEntry, confirmRename, cancelRename } = useRename({
    data,
    active,
});

// 保存(ctrl+s)：写回当前文件并消除 M 标记；
// disabled 保证无未保存修改或不在 files 页时不可触发
ctx.action("explorer.save", {
    shortcut: "ctrl+s",
    disabled: () =>
        files[active.value]?.newValue === files[active.value]?.oldValue ||
        !["files"].includes(
            router.currentRoute.value?.meta?.activity?.id ?? "",
        ),
    action: async () => {
        const entry = files[active.value];
        // 条目不存在或内容未就绪时无从保存，直接跳过
        if (!entry || typeof entry.newValue !== "string") return;
        const content = entry.newValue;
        await send("explorer/write", active.value.slice(1), content);
        entry.oldValue = content;
    },
});

// 刷新(ctrl+r)：让服务端重新遍历目录并下发文件树
ctx.action("explorer.refresh", {
    shortcut: "ctrl+r",
    disabled: () =>
        !["files"].includes(
            router.currentRoute.value?.meta?.activity?.id ?? "",
        ),
    action: () => send("explorer/refresh"),
});

// 以下为文件树右键菜单动作，explorer 上下文携带被操作的 TreeEntry

// 新建文件 / 新建文件夹：在目标目录下插入待命名条目（两者仅 type 不同）
ctx.action("explorer.tree.create-file", {
    disabled: ({ explorer }) => explorer.tree.type !== "directory",
    action: ({ explorer }) => createEntry(explorer.tree, "file"),
});

ctx.action("explorer.tree.create-directory", {
    disabled: ({ explorer }) => explorer.tree.type !== "directory",
    action: ({ explorer }) => createEntry(explorer.tree, "directory"),
});

// 上传：记录目标目录并弹出全局上传对话框（upload.vue 接管拖拽/粘贴）
ctx.action("explorer.tree.upload", {
    disabled: ({ explorer }) => explorer.tree.type !== "directory",
    action: ({ explorer }) => (uploading.value = `${explorer.tree.filename}/`),
});

// 下载：仅文件可下载
ctx.action("explorer.tree.download", {
    disabled: ({ explorer }) => explorer.tree.type === "directory",
    action: ({ explorer }) => {
        // filename 由文件树遍历补全，异常缺失时无从下载，直接跳过
        if (!explorer.tree.filename) return;
        downloadFile(explorer.tree.filename);
    },
});

// 删除：先取消可能的重命名态，再弹确认框
ctx.action("explorer.tree.remove", {
    disabled: ({ explorer }) => !explorer.tree.filename,
    action: ({ explorer }) => initRemove(explorer.tree),
});

// 重命名：进入就地编辑态（树节点渲染输入框）
ctx.action("explorer.tree.rename", {
    disabled: ({ explorer }) => !explorer.tree.filename,
    action: ({ explorer }) => {
        cancelRename();
        renaming.value = explorer.tree.filename ?? null;
    },
});

const showRemoving = computed({
    get: () => !!removing.value,
    // 关闭弹窗一律视为取消删除，setter 入参无用；为保持签名位置而下划线化
    set: (_v) => (removing.value = null),
});

/** 深度优先收集所有已展开节点的 filename。 */
function* getExpanded(tree: TreeEntry[]): Generator<string, void, undefined> {
    for (const item of tree) {
        // filename 由 store.ts 的 traverse 补全；缺失的病态节点不产出 key
        if (item.expanded && item.filename !== undefined) yield item.filename;
        if (item.children) yield* getExpanded(item.children);
    }
}

// 由本地展开状态推导 default-expanded-keys，文件树数据刷新后不丢展开态
const expandedKeys = computed(() => [...getExpanded(data.value)]);

/**
 * 用服务端新树 head 合并本地树 base：
 * 按 type + name 匹配旧节点并保留 expanded 等本地状态（子树递归合并），
 * 服务端新增的节点原样进入，返回合并后的新数组。
 * head 为 undefined（服务端尚未下发 / 断线清空）时返回 undefined，调用方回退空树。
 */
function merge(
    base: TreeEntry[] | undefined,
    head: Entry[] | undefined,
): TreeEntry[] | undefined {
    return head?.map((entry) => {
        const old = base?.find(
            (old) => old.type === entry.type && old.name === entry.name,
        );
        if (old) {
            const children = merge(old.children, entry.children);
            // children 为空时不写该键，保持 children 的可选声明
            // （exactOptionalPropertyTypes 下不可显式写入 undefined）
            return children
                ? { ...old, ...entry, children }
                : { ...old, ...entry };
        } else {
            return entry;
        }
    });
}

// 服务端文件树更新时合并进本地树（展开态等 UI 状态得以保留）
watch(
    () => store.explorer,
    (value) => {
        data.value = merge(data.value, value) || [];
    },
    { immediate: true },
);

/** 编辑器实例（容器出现时创建、消失时销毁；CM6 下实例自身即文档载体）。 */
let instance: EditorHandle | null = null;

/**
 * 把当前激活文件的内容与语言灌进编辑器。
 * 切文件与新建实例两处都要调用：前者对应 monaco 时代的 setValue +
 * setModelLanguage，后者用于容器出现得比内容加载完的情形。
 * 内部一律以 active 为准而非调用处捕获的条目——切文件时上一个文件的
 * 异步读取可能尚未返回，按 active 取可避免把旧内容写进新文件。
 */
function applyDocument() {
    const entry = files[active.value];
    if (
        !instance ||
        !entry ||
        entry.type === "directory" ||
        entry.filename === undefined
    )
        return;
    instance.setContent(entry.newValue ?? "");
    void instance.setLanguage(entry.filename);
}

// 关键字变化即时过滤树节点
watch(keyword, (val) => {
    tree.value?.filter(val);
});

const mode = useColorMode();

// 编辑器容器出现/消失时创建/销毁实例（CM6 自适应容器尺寸，无需手动 layout）
watch(editor, () => {
    const container = editor.value;
    if (!container) {
        instance?.destroy();
        instance = null;
        return;
    }
    instance = createEditor({
        parent: container,
        dark: mode.value === "dark",
        onChange: (value) => {
            const entry = files[active.value];
            if (entry) entry.newValue = value;
        },
    });
    // 实例初始为空文档：容器出现前已加载好的内容在这里补上
    applyDocument();
});

// 明暗主题切换
watch(mode, () => {
    instance?.setTheme(mode.value === "dark");
});

/** 节点样式回调：给当前激活文件对应的树节点加 is-active 类。 */
function getClass(data: TreeNodeData) {
    const words: string[] = [];
    if (data["name"] === active.value) words.push("is-active");
    return words.join(" ");
}

/** el-tree 过滤回调：节点名包含关键字即保留（大小写不敏感）。 */
// 过滤词经 keyword 闭包读取（watch 触发 filter()）；
// 回调首参为保持 el-tree 签名位置而下划线化
function filterNode(_value: string, data: TreeNodeData) {
    return String(data["name"] ?? "")
        .toLowerCase()
        .includes(keyword.value.toLowerCase());
}

/** el-tree 内部节点结构（仅声明用到的字段，与 element-plus 的 Node 声明
 * 保持兼容：parent 可为 null（根节点），isLeaf 惰性求值时为 undefined）。 */
interface Node {
    label: string;
    data: TreeNodeData;
    parent: Node | null;
    expanded: boolean;
    isLeaf: boolean | undefined;
    childNodes: Node[];
}

// 拖拽排序对应"移动文件"语义，暂未实现，故全量禁用（以下两函数恒返 false）；
// 参数为保持 el-tree 回调签名位置而全部下划线化
function allowDrag(_node: Node) {
    return false;
}

function allowDrop(
    _source: Node,
    _target: Node,
    _type: "inner" | "prev" | "next",
) {
    return false;
}

// 选中文件变化时按需加载内容：只有首次打开（oldValue 非字符串）才发
// read 请求；带 mime 的组装 data URL 走媒体预览，否则解码为文本进编辑器
watch(
    () => files[active.value],
    async (entry) => {
        // filename 由 store.ts 的 traverse 补全，缺失的病态条目无从读取
        if (
            !entry ||
            entry.type === "directory" ||
            entry.filename === undefined
        )
            return;
        if (typeof entry.oldValue !== "string") {
            entry.loading = send("explorer/read", entry.filename.slice(1));
            const { base64, mime } = await entry.loading;
            // 读取完成，移除加载标记（loading 声明为可选属性，
            // exactOptionalPropertyTypes 下只能 delete 而非赋 undefined）
            delete entry.loading;
            if (mime) {
                entry.mime = mime;
                entry.oldValue =
                    entry.newValue = `data:${mime};base64,${base64}`;
            } else {
                entry.oldValue = entry.newValue = new TextDecoder().decode(
                    Binary.fromBase64(base64),
                );
            }
        }
        applyDocument();
    },
    { immediate: true },
);

/** 点击文件节点：设为当前激活文件（目录节点忽略）。 */
async function handleClick(data: TreeEntry) {
    if (data.type === "directory") return;
    active.value = data.filename ?? "";
}

// 虚拟根节点：包一层空名目录，让左侧空白区域右键也能触发新建/上传菜单
const rootEntry = computed<TreeEntry>(() => ({
    name: "",
    filename: "",
    type: "directory",
    children: data.value,
}));

/** 展开/折叠回调：把展开态记到节点上（供 expandedKeys 推导）。 */
function handleExpand(entry: TreeEntry) {
    entry.expanded = true;
}

function handleCollapse(entry: TreeEntry) {
    entry.expanded = false;
}

// 拖拽已被 allowDrag/allowDrop 全量禁用，留空实现仅为满足 el-tree 事件签名；
// 参数因此全部下划线化
function handleDrop(
    _source: Node,
    _target: Node,
    _position: "before" | "after" | "inner",
    _event: DragEvent,
) {}

/** 发起删除：先退出重命名态，目录路径补结尾 / 以示区分。 */
function initRemove(entry: TreeEntry) {
    cancelRename();
    removing.value = entry.filename + (entry.type === "directory" ? "/" : "");
}

// 页面重新激活时把当前选中的树节点滚动到可视区域中央
onActivated(() => scrollActiveTree(root));

/** 读取文件内容并触发浏览器下载（Blob + 临时 a 标签）。 */
async function downloadFile(filename: string) {
    const { base64 } = await send("explorer/read", filename.slice(1));
    const blob = new Blob([Binary.fromBase64(base64)]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}
</script>

<style lang="scss" scoped>

.editor {
  height: 100%;
  width: 100%;
  position: absolute;
}

.search {
  margin-top: 1rem;
  padding: 0 1.5rem;
}

.el-tree {
  margin-bottom: 1rem;
}

.item {
  flex: 1;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  overflow: hidden;
}

.label {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: var(--color-transition);
}

.right {
  height: 100%;
  margin: 0 0.75rem;
}

</style>
