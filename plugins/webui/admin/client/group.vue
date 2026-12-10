<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-layout>
    <template #header>
      <template v-if="activeGroup">用户组</template>
      <template v-else-if="activeTrack">用户组路线</template>
      <template v-else>权限管理</template>
      <template v-if="active.type">
        -
        <input
          class="rename-input"
          v-model="renameInput"
          placeholder="未命名"
        />
      </template>
    </template>

    <template #menu>
      <span class="menu-item" :class="{ disabled: !active.type }" @click.stop.prevent="deleteItem">
        <k-icon class="menu-icon" name="trash-can"></k-icon>
      </span>
      <span class="menu-item" @click.stop.prevent="showCreateDialog = true">
        <k-icon class="menu-icon" name="add"></k-icon>
      </span>
    </template>

    <template #left>
      <el-scrollbar class="user-groups">
        <div class="search">
          <el-input v-model="keyword">
            <template #suffix>
              <k-icon name="search"></k-icon>
            </template>
          </el-input>
        </div>
        <div class="k-tab-group-title">用户组</div>
        <k-tab-group :data="data.group" v-model="activeGroup" #="{ id }">
          {{ store.locales?.[`permission.${id as string}`] || data.group[id as string]?.name || '未命名' }}
        </k-tab-group>
        <div class="k-tab-group-title">用户组路线</div>
        <k-tab-group :data="data.track" v-model="activeTrack" #="{ id }">
          {{ store.locales?.[`permission-track.${id as string}`] || data.track[id as string]?.name || '未命名' }}
        </k-tab-group>
      </el-scrollbar>
    </template>

    <k-content v-if="activeGroup || activeTrack">
      <template v-if="activeGroup">
        <!-- nav: 前往本地化翻译 -->
        <h2 class="k-schema-header">用户管理</h2>
        <p>此用户组内当前共有 {{ data.group[activeGroup]?.count }} 个用户。</p>
        <el-button @click="showUserDialog = true">添加用户</el-button>
      </template>

      <h2 class="k-schema-header">权限列表</h2>
      <template v-if="permissions.length">
        <table class="perm-table">
          <tr v-for="(permission, index) in permissions" :key="index">
            <td class="text-left"><permission-name :id="permission" /></td>
            <td class="text-right">
              <!-- v-if 已保证链接非空，?? '' 分支仅为满足 router.push 的参数类型 -->
              <el-button v-if="getLink(permission)" @click="router.push(getLink(permission) ?? '')">前往</el-button>
              <el-button @click="removePermission(index)">删除</el-button>
            </td>
          </tr>
        </table>
      </template>
      <p v-else>该用户组没有权限。</p>

      <!-- permission 初始为 undefined（未选择），exactOptionalPropertyTypes 下
           需条件展开传参，未选择时不传 modelValue（el-select 走缺省占位态） -->
      <el-select
        v-bind="permission !== undefined ? { modelValue: permission } : {}"
        @update:model-value="permission = $event"
      >
        <el-option
          v-for="id in [...Object.keys(data.group).map(id => `group:${id}`), ...(active.type === 'track' ? [] : store.permissions ?? [])]"
          :key="id"
          :value="id">
          <permission-name :id="id" />
        </el-option>
      </el-select>
      <el-button :disabled="!permission" @click="addPermission">添加权限</el-button>
    </k-content>

    <k-empty v-else>
      <div>在左侧选择或创建用户组</div>
    </k-empty>
  </k-layout>

  <el-dialog class="create-dialog" v-model="showCreateDialog" destroy-on-close>
    <template #header>
      <span class="k-horizontal-tab-item" :class="{ active: createType === 'group' }" @click="createType = 'group'">创建用户组</span>
      <span class="k-horizontal-tab-item" :class="{ active: createType === 'track' }" @click="createType = 'track'">创建用户组路线</span>
    </template>
    <el-input :class="{ invalid }" v-model="createInput" @keydown.enter.stop.prevent="createItem" placeholder="请输入名称"></el-input>
    <template #footer>
      <el-button @click="showCreateDialog = false">取消</el-button>
      <el-button type="primary" :disabled="invalid" @click="createItem">确定</el-button>
    </template>
  </el-dialog>

  <el-dialog class="user-dialog" v-model="showUserDialog" destroy-on-close title="用户管理">
    <div class="my-4"><el-input v-model="platform" placeholder="平台名"/></div>
    <div class="my-4"><el-input v-model="account" placeholder="账号"/></div>
    <template #footer>
      <el-button type="primary" @click="removeUser">从用户组移除</el-button>
      <el-button type="primary" @click="addUser">添加到用户组</el-button>
    </template>
  </el-dialog>
</template>

<script lang="ts" setup>
/*
 * 权限管理主页面：左侧是用户组与用户组路线两组可搜索列表（可新建 / 删除 / 行内重命名），
 * 右侧为选中条目的权限列表（增删后整表回写）；
 * 选中用户组时还提供组成员管理（按平台 + 账号添加 / 移除用户）。
 * 所有变更通过 admin/* RPC 事件发送到服务端。
 */
import { message, send, store, useRpc } from "@koishi-ce/client";
import type Admin from "@koishi-ce/plugin-admin/src";
import {} from "@koishi-ce/plugin-locales";
import { useDebounceFn } from "@vueuse/core";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import PermissionName from "./name.vue";

const data = useRpc<Admin.Data>();

const route = useRoute();
const router = useRouter();

const showCreateDialog = ref(false);
const showUserDialog = ref(false);
const platform = ref("");
const account = ref("");
const keyword = ref("");
const createType = ref<"group" | "track">("group");
const createInput = ref("");
const invalid = computed(() => !createInput.value);
const permission = ref<string>();

interface Active {
    type?: "group" | "track";
    id?: string;
}

// 从路由解析当前选中条目（/admin/group/:id 或 /admin/track/:id），无效时为空对象
const active = computed<Active>(() => {
    if (route.path.startsWith("/admin/group/")) {
        const id = route.path.slice(13);
        if (id in data.value.group) {
            return { type: "group", id };
        }
    } else if (route.path.startsWith("/admin/track/")) {
        const id = route.path.slice(13);
        if (id in data.value.track) {
            return { type: "track", id };
        }
    }
    return {};
});

const activeGroup = computed<string>({
    get() {
        if (active.value.type !== "group") return "";
        // active.type === "group" 时 id 必有值，空串兜底仅满足 computed<string> 的返回类型
        return active.value.id ?? "";
    },
    set(id) {
        if (!(id in data.value.group)) id = "";
        router.replace(`/admin/group/${id}`);
    },
});

const activeTrack = computed<string>({
    get() {
        if (active.value.type !== "track") return "";
        // active.type === "track" 时 id 必有值，空串兜底仅满足 computed<string> 的返回类型
        return active.value.id ?? "";
    },
    set(id) {
        if (!(id in data.value.track)) id = "";
        router.replace(`/admin/track/${id}`);
    },
});

// 选中条目的权限列表：右侧权限区仅在选中条目时渲染（v-if），
// type / id 为空的分支不可达，判空仅满足类型收窄
const permissions = computed(() => {
    const { type, id } = active.value;
    if (!type || !id) return [];
    return data.value[type][id]?.permissions ?? [];
});

// 行内重命名：输入停顿 1s 后才发送，避免每个按键都打一次 RPC。
// 防抖用 @vueuse/core（与 locales / market 等前端插件同源），
// 不再为此单点引入 throttle-debounce。
const renameItem = useDebounceFn(
    (type: "group" | "track", id: number, name: string) => {
        void send(`admin/rename-${type}`, id, name);
    },
    1000,
);

const renameInput = computed<string>({
    get() {
        const { type, id } = active.value;
        // 表头重命名输入框仅在 active.type 存在时渲染（v-if），空分支不可达；
        // 保守判空避免以 undefined 索引数据字典
        if (!type || !id) return "";
        return data.value[type][id]?.name ?? "";
    },
    set(value) {
        const { type, id } = active.value;
        // 表头重命名输入框仅在 active.type 存在时渲染（v-if），空分支不可达；
        // 保守判空避免向服务端发出 admin/rename-undefined
        if (!type || !id) return;
        const item = data.value[type][id];
        // 字典条目理应存在（active 已校验 id 在字典内），保守判空防御
        if (!item) return;
        item.name = value;
        renameItem(type, +id, value);
    },
});

// 新建用户组 / 路线后跳转到新条目
async function createItem() {
    showCreateDialog.value = false;
    const id = await send(
        `admin/create-${createType.value}`,
        createInput.value,
    );
    router.replace(`/admin/${createType.value}/${id}`);
    createInput.value = "";
}

// 删除当前选中的用户组 / 路线并回到列表首页
async function deleteItem() {
    const { type, id } = active.value;
    // 未选中条目时菜单项仅有置灰样式（disabled class 不拦截点击），
    // 保守判空避免向服务端发出 admin/delete-undefined
    if (!type || !id) return;
    await send(`admin/delete-${type}`, +id);
    router.replace("/admin/");
}

// 追加一个权限并把整份权限列表回写
async function addPermission() {
    // 添加按钮在 permission 为空时已禁用，此处兜层判空防御
    if (!permission.value) return;
    const { type, id } = active.value;
    // 右侧权限区仅在选中条目时渲染，空分支不可达，保守判空防御
    if (!type || !id) return;
    const item = data.value[type][id];
    // 字典条目理应存在（active 已校验 id 在字典内），判空防御避免对 undefined 解构
    if (!item) return;
    const { permissions } = item;
    permissions.push(permission.value);
    permission.value = undefined;
    await send(`admin/update-${type}`, +id, permissions);
}

// 移除一个权限并把整份权限列表回写
async function removePermission(index: number) {
    const { type, id } = active.value;
    // 同 addPermission：右侧权限区仅在选中条目时渲染，保守判空防御
    if (!type || !id) return;
    const item = data.value[type][id];
    // 字典条目理应存在（active 已校验 id 在字典内），判空防御避免对 undefined 解构
    if (!item) return;
    const { permissions } = item;
    permissions.splice(index, 1);
    await send(`admin/update-${type}`, +id, permissions);
}

// 加入 / 移出用户组的公共实现：调用对应 RPC 并统一成功 / 失败提示，
// 结束后关闭用户对话框
async function toggleUser(event: "admin/add-user" | "admin/remove-user") {
    try {
        await send(event, +activeGroup.value, platform.value, account.value);
        message.success("操作成功");
    } catch (err) {
        console.error(err);
        message.error("操作失败");
    }
    showUserDialog.value = false;
}

// 按平台 + 账号把用户加入当前用户组（服务端报错时弹失败提示）
const addUser = () => toggleUser("admin/add-user");

// 按平台 + 账号把用户移出当前用户组
const removeUser = () => toggleUser("admin/remove-user");

// 权限条目的跳转链接：group/track 指回本页面，command 跳到指令管理页；
// 其余权限没有对应页面，显式返回 undefined（模板以 v-if 过滤掉该分支）
function getLink(name: string) {
    if (name.startsWith("group:")) {
        return `/admin/group/${name.slice(6)}`;
    } else if (name.startsWith("track:")) {
        return `/admin/track/${name.slice(6)}`;
    } else if (name.startsWith("command:")) {
        return `/commands/${name.slice(8).replace(/\./g, "/")}`;
    }
    return undefined;
}
</script>

<style lang="scss">

.user-groups {
  width: 100%;
  height: 100%;
  overflow: auto;

  .el-scrollbar__view {
    padding: 1rem 0;
  }

  .search {
    padding: 0 1.5rem;
  }
}

.perm-table {
  margin: 1rem 0;

  tr:hover {
    transition: var(--color-transition);
    background-color: var(--k-side-bg);
  }
}

.rename-input {
  border: none;
  outline: none;
  color: inherit;
  font-size: inherit;
  font-weight: inherit;
  background: transparent;
}

</style>
