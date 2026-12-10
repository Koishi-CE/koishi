<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<template>
  <k-layout main="page-profile" :menu="menu">
    <k-content>
      <k-form :schema="schema" v-model="diff"></k-form>

      <h2 class="k-schema-header">
        平台绑定
        <el-button solid class="right" @click="showLoginDialog = true">添加</el-button>
      </h2>
      <div class="k-schema-item" v-for="({ platform, pid, bid }) in store.user?.bindings ?? []" :key="`${platform}:${pid}`">
        <div class="header">
          <div class="left">{{ platform }} ({{ pid }})</div>
          <div class="right">
            <el-button
              v-if="original.length > 1 || bid !== store.user?.id"
              @click.stop.prevent="send('user/unbind', platform, pid)"
            >解绑</el-button>
          </div>
        </div>
      </div>

      <h2 class="k-schema-header">登录历史</h2>
      <ul>
        <li v-for="({ inc, type, createdAt, lastUsedAt, address, userAgent }) in store.user?.tokens ?? []" :key="inc">
          <div>登录类型：{{ types[type] }}</div>
          <div>登录时间：{{ createdAt }}</div>
          <div>最后访问：{{ lastUsedAt }}</div>
          <div>IP 地址：{{ address }}</div>
          <div>客户端：{{ userAgent }}</div>
          <div><el-button @click="send('user/delete-token', inc)">移除会话</el-button></div>
        </li>
      </ul>
    </k-content>
  </k-layout>
</template>

<script lang="ts" setup>
/**
 * 个人资料页：基本资料表单（用户名 / 密码）+ 平台绑定列表 + 登录历史。
 * 修改先写入 diff，经右上角"应用更改"统一提交；绑定列表可解绑，
 * 登录历史即 token 会话列表，可逐条移除（登出其它设备）。
 */
import { message, Schema, send, store } from "@koishi-ce/client";
import type { UserUpdate } from "@koishi-ce/plugin-auth";
import { computed, ref } from "vue";
import { postAuth, shared, showLoginDialog } from "./utils";

const types = {
    platform: "平台账户",
    password: "用户密码",
};

// 待提交的资料改动（k-form 按 schema 写入，空对象表示无改动）
const diff = ref<UserUpdate>({});

// 基本资料表单只预填用户名。
const schema = computed(() => {
    const result: Schema<UserUpdate> = Schema.object({
        name: Schema.string()
            .description("用户名")
            .default(shared.value.name ?? ""),
        oldPassword: Schema.string()
            .role("secret")
            .description("原密码（已设置密码时修改必填）")
            .default(""),
        password: Schema.string()
            .role("secret")
            .description("新密码")
            .default(""),
    }).description("基本资料");
    return result;
});

/** 删除服务端会话和 Cookie 后重新加载控制台。 */
async function logout() {
    try {
        await postAuth("logout");
        location.reload();
    } catch (cause) {
        message.error(cause instanceof Error ? cause.message : String(cause));
    }
}

/** 提交资料修改：成功后同步本地 shared 与 store 中的用户信息。 */
async function update() {
    const user = store.user;
    const { name, password, oldPassword } = diff.value;
    try {
        await send("user/update", {
            ...(name === undefined ? {} : { name }),
            ...(password
                ? {
                      password,
                      ...(oldPassword ? { oldPassword } : {}),
                  }
                : {}),
        });
        if (store.user !== user) return;
        message.success("修改成功！");
        if (name !== undefined) {
            shared.value.name = name;
            if (user) user.name = name;
        }
        diff.value = {};
    } catch (e) {
        // catch 变量为 unknown,按 Error 收窄取 message,其余形态转字符串
        message.error(e instanceof Error ? e.message : String(e));
    }
}

// 本账号"自身"的绑定（bid === 自身 id）：仅剩一个自身绑定时禁止解绑
const original = computed(() => {
    // 局部变量收窄 store.user;未登录时按无绑定处理
    const user = store.user;
    return user?.bindings.filter((item) => user.id === item.bid) ?? [];
});

// 右上角操作菜单：应用资料修改 / 退出登录
const menu = computed(() => [
    {
        icon: "check",
        label: "应用更改",
        disabled:
            !diff.value ||
            (diff.value.name === undefined && !diff.value.password),
        action: update,
    },
    {
        type: "danger",
        icon: "sign-out",
        label: "退出登录",
        action: logout,
    },
]);
</script>

<style lang="scss">

.page-profile {
  h1 {
    font-size: 1.375rem;
    margin: 1.5rem 0;
    line-height: 2rem;
  }

  .el-button.right {
    float: right;
  }
}

</style>
