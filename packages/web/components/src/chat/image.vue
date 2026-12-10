<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  chat-image：聊天消息中的图片。
  普通点击打开全屏图片查看器（display/image-viewer/overlay.vue，
  经 global 插槽全局挂载）；按住 meta 键（macOS 为 Cmd）点击则
  在新标签页直接打开原图。
-->
<template>
  <img class="chat-image" :src="src" @click="handleClick"/>
</template>

<script lang="ts" setup>
import { shared } from "../display/image-viewer/state";

const props = defineProps<{ src: string }>();

const ALLOWED_IMAGE_PROTOCOLS = new Set(["http:", "https:", "blob:"]);

function handleClick(ev: MouseEvent) {
    ev.preventDefault();
    // 事件处理器的返回值无人消费：打开新窗口后统一补 undefined 返回
    if (ev.metaKey) {
        try {
            const url = new URL(props.src, location.href);
            if (ALLOWED_IMAGE_PROTOCOLS.has(url.protocol)) {
                window.open(url.href, "_blank", "noopener,noreferrer");
            }
        } catch {
            // 非法 URL 忽略
        }
        return undefined;
    }
    shared.overlayImage = ev.target as HTMLImageElement;
}
</script>
