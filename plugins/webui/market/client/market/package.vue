<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  市场插件卡片（本地化 fork 自 @koishijs/market 4.2.10 的
  client/components/package.vue，逻辑层来自本仓 client/vendor）。
  卡片使用单色类目图标、胶囊徽章、
  心跳新鲜度指示（替代评分星）、头像首字母占位。
-->

<template>
  <article
    class="market-package"
    :class="'cat-' + resolveCategory(data.category)"
  >
    <a v-if="homepage" class="card-link" target="_blank" rel="noopener noreferrer" :href="homepage" :title="data.shortname"></a>
    <div class="header">
      <div class="left">
        <market-icon :name="'outline:' + resolveCategory(data.category)"></market-icon>
      </div>
      <div class="main">
        <h2 class="top">
          <span class="title" :title="data.shortname">{{ data.shortname }}</span>
        </h2>
        <div class="bottom">
          <el-tooltip :content="new Date(data.updatedAt).toLocaleString()" placement="right">
            <div class="heartbeat" :style="heartStyle">
              <market-icon name="heart-pulse"></market-icon>
              <span>{{ timeAgo(data.updatedAt) }}</span>
            </div>
          </el-tooltip>
        </div>
      </div>
      <div class="action">
        <slot name="action"></slot>
      </div>
    </div>
    <k-markdown inline class="desc" :source="tt(data.manifest?.description) ?? ''"></k-markdown>
    <div class="footer">
      <el-tooltip v-if="badge" placement="top" :content="badge.query">
        <button type="button" :class="['market-badge-pill', badge.type]" @click.stop.prevent="$emit('query', badge.query)">
          <market-icon :name="badge.type" aria-hidden="true"></market-icon>
          <span>{{ t(`market.badge.${badge.type}`) }}</span>
        </button>
      </el-tooltip>
      <div class="metadata">
        <el-tooltip :content="`${data.package.version} · ${timeAgo(data.updatedAt)}`" placement="top">
          <a v-if="npmLink" target="_blank" rel="noopener noreferrer" :href="npmLink">
            <market-icon name="tag"></market-icon>{{ data.package.version }}
          </a>
          <span v-else>
            <market-icon name="tag"></market-icon>{{ data.package.version }}
          </span>
        </el-tooltip>
        <a v-if="data.installSize && sizeLink" target="_blank" rel="noopener noreferrer" :href="sizeLink" :title="formatSize(data.installSize)">
          <market-icon name="file-archive"></market-icon>{{ formatSize(data.installSize) }}
        </a>
        <span v-else-if="data.installSize" :title="formatSize(data.installSize)">
          <market-icon name="file-archive"></market-icon>{{ formatSize(data.installSize) }}
        </span>
        <span v-if="data.downloads" :title="formatCount(data.downloads.lastMonth)">
          <market-icon name="download"></market-icon>{{ formatCount(data.downloads.lastMonth) }}
        </span>
        <span v-if="!data.installSize && !data.downloads" :title="data.license">
          <market-icon name="balance"></market-icon>{{ data.license }}
        </span>
      </div>
      <div class="avatars">
        <el-tooltip
          v-for="({ email, name }) in getUsers(data)"
          :key="email ?? name ?? ''"
          :content="name ?? email ?? ''"
          placement="top"
        >
          <button
            type="button"
            class="avatar"
            :class="{ fallback: failedAvatars.has(email ?? name) }"
            :data-initial="(name?.[0] ?? email?.[0] ?? '?').toUpperCase()"
            :aria-label="name ?? email"
            :disabled="!email"
            @click.stop.prevent="$emit('query', 'email:' + email)"
          >
            <img
              v-if="!failedAvatars.has(email ?? name)"
              :src="getAvatar(email)"
              alt=""
              @error="failedAvatars.add(email ?? name)"
            >
          </button>
        </el-tooltip>
      </div>
    </div>
  </article>
</template>

<script lang="ts" setup>
import { useI18nText } from "@koishi-ce/components";
import type { SearchObject } from "@koishi-ce/registry";
import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { computed, inject, reactive } from "vue";
import { useI18n } from "vue-i18n";
import { safeHttpUrl } from "../url.ts";
import {
    badges,
    getUsers,
    kConfig,
    MarketIcon,
    resolveCategory,
    validate,
} from "../vendor";

defineEmits(["query"]);

const props = defineProps<{
    data: SearchObject;
    gravatar?: string;
}>();

const config = inject(kConfig, {});

const tt = useI18nText();

const homepage = computed(() => {
    // npmmirror 的搜索结果可能不带 links 字段；对远端 URL 严格校验 http/https 协议
    const { homepage, repository } = props.data.package.links ?? {};
    const safeHome = safeHttpUrl(homepage);
    if (safeHome) return safeHome;
    if (repository) {
        return safeHttpUrl(
            repository.replace(/^git\+/, "").replace(/\.git$/, ""),
        );
    }
    // 既无主页也无存储库（或协议非法）时无链接，显式返回 undefined（卡片不再可点击跳转）
    return undefined;
});

const npmLink = computed(() => safeHttpUrl(props.data.package.links?.["npm"]));

const sizeLink = computed(() =>
    safeHttpUrl(props.data.package.links?.["size"]),
);

const badge = computed(() => {
    for (const type in badges) {
        const item = badges[type];
        if (!item) continue;
        if (item.hidden?.(config, "card")) continue;
        if (validate(props.data, item.query)) return { type, ...item };
    }
    // 不满足任何徽章条件时无徽章，显式返回 undefined（徽章区块不渲染）
    return undefined;
});

// 心跳新鲜度：更新越近心越红越亮，14 天内附加辉光（75 天指数半衰）
const heartStyle = computed(() => {
    const age = Date.now() - new Date(props.data.updatedAt).getTime();
    const freshness = Math.exp(-age / (1000 * 3600 * 24 * 75));
    return {
        "--heart-mix": `${Math.round(82 * freshness)}%`,
        "--heart-opacity": (0.7 + 0.25 * freshness).toFixed(2),
        "--heart-glow": freshness > Math.exp(-14 / 75) ? "1" : "0",
    } as Record<string, string>;
});

// 头像加载失败后以类目色首字母占位，避免裂图
const failedAvatars = reactive(new Set<string | undefined>());

// gravatar 摘要在浏览器里同步计算：crypto.subtle 在局域网 HTTP 下为 undefined，
// 而多数镜像（如 create-koishi 模板默认的 cravatar.cn）只认 MD5 不认 SHA-256
function getAvatar(email: string | undefined) {
    return (
        (props.gravatar || "https://s.gravatar.com") +
        "/avatar/" +
        (email ? bytesToHex(md5(utf8ToBytes(email.toLowerCase()))) : "") +
        ".png?d=mp"
    );
}

function formatValue(value: number) {
    return value >= 100 ? +value.toFixed() : +value.toFixed(1);
}

function formatSize(value: number) {
    if (value >= (1 << 20) * 1000) {
        return `${formatValue(value / (1 << 30))} GB`;
    } else if (value >= (1 << 10) * 1000) {
        return `${formatValue(value / (1 << 20))} MB`;
    } else {
        return `${formatValue(value / (1 << 10))} KB`;
    }
}

const { t, locale } = useI18n();
const countFormatter = computed(
    () =>
        new Intl.NumberFormat(locale.value, {
            maximumFractionDigits: 1,
        }),
);
const formatCount = (value: number) => countFormatter.value.format(value);

function timeAgo(time: string) {
    const now = new Date();
    const input = new Date(time);
    const diff = now.getTime() - input.getTime();
    if (diff < 30000) return t("market.time.just-now");
    if (diff < 3600000)
        return t("market.time.minutes-ago", [Math.floor(diff / 60000)]);
    if (diff < 86400000)
        return t("market.time.hours-ago", [Math.floor(diff / 3600000)]);
    if (diff < 604800000)
        return t("market.time.days-ago", [Math.floor(diff / 86400000)]);
    return input.toLocaleDateString();
}
</script>

<style lang="scss" scoped>

// 15 类分类色板（Tailwind-400 系，明暗模式通用）
.cat-adapter { --c: #38bdf8; }
.cat-general { --c: #4ade80; }
.cat-extension { --c: #a78bfa; }
.cat-webui { --c: #fb923c; }
.cat-manage { --c: #facc15; }
.cat-preset { --c: #60a5fa; }
.cat-image { --c: #f472b6; }
.cat-media { --c: #e879f9; }
.cat-tool { --c: #94a3b8; }
.cat-life { --c: #34d399; }
.cat-ai { --c: #818cf8; }
.cat-meme { --c: #fbbf24; }
.cat-game { --c: #f87171; }
.cat-gametool { --c: #c084fc; }
.cat-other { --c: #64748b; }

.market-package {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.6875rem;
  min-width: 0;
  min-height: 10.75rem;
  margin: 0;
  padding: 1rem 1.125rem;
  box-sizing: border-box;
  border-radius: 10px;
  background-color: var(--k-card-bg);
  border: 1px solid var(--k-color-divider);
  box-shadow: var(--k-card-shadow);
  transition: var(--color-transition), transform 0.18s ease;
  contain: layout paint style;

  &:hover {
    border-color: color-mix(in srgb, var(--c) 45%, var(--k-color-border));
    box-shadow: var(--k-card-shadow), var(--k-card-shadow);
    transform: translateY(-1px);
  }

  .card-link {
    position: absolute;
    inset: 0;
    border-radius: inherit;

    &:focus-visible {
      outline: 2px solid var(--k-color-primary);
      outline-offset: -2px;
    }
  }

  .market-badge-pill, .action, .heartbeat, .metadata a[href], .avatar, .desc :deep(a[href]) {
    position: relative;
  }

  .market-icon {
    height: 1em;
    display: inline;
  }

  .header, .footer {
    flex: 0 0 auto;
  }

  .header {
    display: flex;
    align-items: center;
    gap: 0.6875rem;

    .main {
      flex: 1 1 auto;
      min-width: 0;
    }

    .action {
      flex: 0 0 auto;
    }

    .left {
      display: grid;
      place-items: center;
      flex: 0 0 auto;
      width: 36px;
      height: 36px;
      border-radius: 8px;
      box-sizing: border-box;
      border: 1px solid var(--k-color-divider);
      background-color: var(--bg1);
      color: var(--fg1);
      transition: var(--color-transition);

      .market-icon {
        height: 18px;
        width: 18px;
      }
    }

    .top {
      font-size: 1.125rem;
      font-weight: 600;
      margin: 0;
      line-height: 1.2;

      .title {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }

    .bottom {
      display: flex;
    }

    // 心跳新鲜度：颜色与不透明度由 --heart-* 变量驱动
    .heartbeat {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 1.375rem;
      font-size: 0.875rem;
      font-variant-numeric: tabular-nums;
      color: var(--fg2);

      .market-icon {
        height: 16px;
        width: 16px;
        flex: 0 0 auto;
        color: color-mix(in srgb, var(--k-color-danger) var(--heart-mix, 0%), var(--fg2));
        opacity: var(--heart-opacity, 0.7);
        filter: drop-shadow(0 0 calc(var(--heart-glow, 0) * 4px) var(--k-color-danger-fade));
        transition: color 0.3s ease, opacity 0.3s ease;
      }
    }
  }

  .market-badge-pill {
    cursor: pointer;
    user-select: none;

    .market-icon {
      height: 14px;
      width: 14px;
    }
  }

  .desc {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.55;
    color: var(--fg2);
    overflow: hidden;
    word-break: break-word;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) fit-content(35%);
    grid-template-rows: 20px minmax(1.5rem, auto);
    gap: 0.25rem;
    align-items: center;
    margin-top: auto;
    padding-top: 0.375rem;
    border-top: 1px solid var(--k-color-divider);
    color: var(--fg2);

    .market-badge-pill {
      grid-area: 1 / 2;
      justify-self: end;
    }

    .metadata {
      grid-area: 1 / 1 / -1 / 2;
      display: flex;
      min-width: 0;
      margin-block-start: 0.5rem;
      gap: 0.25rem;
      font-family: var(--font-family-code);
      font-size: 0.9375rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;

      > * {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      a[href]:hover, a[href]:focus-visible {
        color: var(--fg1);
      }

      .market-icon {
        height: 16px;
        width: 16px;
        margin-right: 3px;
        vertical-align: -1px;
      }
    }

    .avatars {
      grid-area: 2 / 2;
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;

      .avatar {
        cursor: pointer;
        box-sizing: border-box;
        display: grid;
        place-items: center;
        flex: 0 0 auto;
        height: 1.5rem;
        width: 1.5rem;
        border-radius: 100%;
        border: 2px solid var(--k-card-bg);
        background-color: var(--k-card-bg);
        padding: 0;

        img {
          display: block;
          height: 100%;
          width: 100%;
          border-radius: 100%;
          object-fit: cover;
          outline: 1px solid color-mix(in srgb, var(--k-card-bg) 62%, transparent);
          outline-offset: -1px;
        }

        &:disabled {
          cursor: default;
        }

        &:hover, &:focus-visible {
          z-index: 2;
          transform: translateY(-1px);
        }

        // 加载失败：类目色渐变底 + 首字母占位
        &.fallback {
          background: linear-gradient(
            135deg,
            color-mix(in srgb, var(--c) 30%, var(--k-card-bg)),
            color-mix(in srgb, var(--c) 12%, var(--k-card-bg))
          );
          color: color-mix(in srgb, var(--c) 45%, var(--fg0));
          font-size: 0.68rem;
          font-weight: 700;

          &::before {
            content: attr(data-initial);
          }
        }
      }

      .avatar + .avatar {
        margin-left: -6px;
      }
    }
  }
}

</style>

