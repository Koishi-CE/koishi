<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2019-present Shigma and Koishijs contributors. -->
<!-- Copyright (c) 2026-present Koishi-CE contributors. -->

<!--
  市场插件卡片（本地化 fork 自 @koishijs/market 4.2.10 的
  client/components/package.vue，逻辑层来自本仓 client/vendor）。
  视觉重设计参考 marketn：类目色渐变图标块、胶囊徽章、
  心跳新鲜度指示（替代评分星）、头像首字母占位。
-->

<template>
  <article
    class="market-package"
    :class="'cat-' + resolveCategory(data.category)"
  >
    <a v-if="homepage" class="card-link" target="_blank" :href="homepage" :title="data.shortname"></a>
    <div class="header">
      <div class="left">
        <market-icon :name="'outline:' + resolveCategory(data.category)"></market-icon>
      </div>
      <div class="main">
        <h2 class="top">
          <span class="title" :title="data.shortname">{{ data.shortname }}</span>
          <el-tooltip v-if="badge" placement="top" :content="badge.query">
            <button type="button" :class="['badge-pill', badge.type]" @click.stop.prevent="$emit('query', badge.query)">
              <market-icon :name="badge.type" aria-hidden="true"></market-icon>
              <span>{{ t(`market.badge.${badge.type}`) }}</span>
            </button>
          </el-tooltip>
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
      <div class="metadata">
        <el-tooltip :content="timeAgo(data.updatedAt)" placement="top">
          <a class="truncate" target="_blank" :href="data.package.links?.['npm']">
            <market-icon name="tag"></market-icon>{{ data.package.version }}
          </a>
        </el-tooltip>
        <a v-if="data.installSize" class="truncate" target="_blank" :href="data.package.links?.['size']">
          <market-icon name="file-archive"></market-icon>{{ formatSize(data.installSize) }}
        </a>
        <span v-if="data.downloads" class="truncate">
          <market-icon name="download"></market-icon>{{ formatCount(data.downloads.lastMonth) }}
        </span>
        <span v-if="!data.installSize && !data.downloads" class="truncate">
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
import {
	bytesToHex,
	utf8ToBytes,
} from "@noble/hashes/utils.js";
import { computed, inject, reactive } from "vue";
import { useI18n } from "vue-i18n";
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
	// npmmirror 的搜索结果可能不带 links 字段
	const { homepage, repository } =
		props.data.package.links ?? {};
	if (homepage) return homepage;
	if (repository)
		return repository
			.replace(/^git\+/, "")
			.replace(/\.git$/, "");
	// 既无主页也无存储库时无链接，显式返回 undefined（卡片不再可点击跳转）
	return undefined;
});

const badge = computed(() => {
	for (const type in badges) {
		const item = badges[type];
		if (!item) continue;
		if (item.hidden?.(config, "card")) continue;
		if (validate(props.data, item.query))
			return { type, ...item };
	}
	// 不满足任何徽章条件时无徽章，显式返回 undefined（徽章区块不渲染）
	return undefined;
});

// 心跳新鲜度：更新越近心越红越亮，14 天内附加辉光（75 天指数半衰）
const heartStyle = computed(() => {
	const age =
		Date.now() - new Date(props.data.updatedAt).getTime();
	const freshness = Math.exp(
		-age / (1000 * 3600 * 24 * 75),
	);
	return {
		"--heart-mix": `${Math.round(82 * freshness)}%`,
		"--heart-opacity": (0.44 + 0.46 * freshness).toFixed(2),
		"--heart-glow":
			freshness > Math.exp(-14 / 75) ? "1" : "0",
	} as Record<string, string>;
});

// 头像加载失败后以类目色首字母占位，避免裂图
const failedAvatars = reactive(
	new Set<string | undefined>(),
);

// gravatar 摘要在浏览器里同步计算：crypto.subtle 在局域网 HTTP 下为 undefined，
// 而多数镜像（如 create-koishi 模板默认的 cravatar.cn）只认 MD5 不认 SHA-256
function getAvatar(email: string | undefined) {
	return (
		(props.gravatar || "https://s.gravatar.com") +
		"/avatar/" +
		(email
			? bytesToHex(md5(utf8ToBytes(email.toLowerCase())))
			: "") +
		".png?d=mp"
	);
}

function formatValue(value: number) {
	return value >= 100
		? +value.toFixed()
		: +value.toFixed(1);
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
const formatCount = (value: number) =>
	countFormatter.value.format(value);

function timeAgo(time: string) {
	const now = new Date();
	const input = new Date(time);
	const diff = now.getTime() - input.getTime();
	if (diff < 30000) return t("market.time.just-now");
	if (diff < 3600000)
		return t("market.time.minutes-ago", [
			Math.floor(diff / 60000),
		]);
	if (diff < 86400000)
		return t("market.time.hours-ago", [
			Math.floor(diff / 3600000),
		]);
	if (diff < 604800000)
		return t("market.time.days-ago", [
			Math.floor(diff / 86400000),
		]);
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
  gap: 0.625rem;
  min-width: 0;
  min-height: 9.75rem;
  margin: 0;
  padding: 0.875rem 1rem;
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

  .badge-pill, .action, .heartbeat, .metadata a[href], .avatar, .desc :deep(a[href]) {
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
    gap: 0.625rem;

    .main {
      flex: 1 1 auto;
      min-width: 0;
    }

    .action {
      flex: 0 0 auto;
    }

    // 类目色渐变图标块
    .left {
      display: grid;
      place-items: center;
      flex: 0 0 auto;
      width: 2.75rem;
      height: 2.75rem;
      border-radius: 9px;
      box-sizing: border-box;
      border: 1px solid color-mix(in srgb, var(--c) 35%, var(--k-color-border));
      background: linear-gradient(
        135deg,
        color-mix(in srgb, var(--c) 18%, var(--k-card-bg)),
        color-mix(in srgb, var(--c) 10%, var(--k-card-bg))
      );
      transition: var(--color-transition);

      svg {
        height: 1.375rem;
        color: color-mix(in srgb, var(--c) 65%, var(--fg0));
      }
    }

    .top {
      font-size: 1rem;
      font-weight: 600;
      margin: 0;
      line-height: 1.2;
      display: flex;
      align-items: center;
      gap: 0.375rem;

      .title {
        min-width: 0;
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
      height: 1.25rem;
      font-size: 12px;
      color: var(--k-text-light);

      .market-icon {
        height: 12px;
        width: 12px;
        flex: 0 0 auto;
        color: color-mix(in srgb, var(--k-color-danger) var(--heart-mix, 0%), var(--k-text-light));
        opacity: var(--heart-opacity, 0.5);
        filter: drop-shadow(0 0 calc(var(--heart-glow, 0) * 4px) var(--k-color-danger-fade));
        transition: color 0.3s ease, opacity 0.3s ease;
      }
    }
  }

  .badge-pill {
    --badge-color: var(--k-color-success);
    --badge-bg: var(--k-color-success-fade);
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 3px;
    height: 18px;
    padding: 0 6px;
    border-radius: 10px;
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--badge-color) 20%, transparent);
    background-color: var(--badge-bg);
    color: color-mix(in srgb, var(--badge-color) 53%, var(--fg0));
    font-family: inherit;
    font-size: 11px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    user-select: none;

    .market-icon {
      height: 12px;
      width: 12px;
    }

    &.preview {
      --badge-color: var(--k-color-warning);
      --badge-bg: var(--k-color-warning-fade);
    }

    &.insecure {
      --badge-color: var(--k-color-danger);
      --badge-bg: var(--k-color-danger-fade);
    }
  }

  .desc {
    margin: 0;
    font-size: 0.8125rem;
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
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
    align-items: center;
    margin-top: auto;
    padding-top: 0.5rem;
    border-top: 1px solid var(--k-color-divider);
    font-family: var(--font-family-code);
    font-variant-numeric: tabular-nums;
    font-size: 0.75rem;
    color: var(--fg3);

    .metadata {
      display: flex;
      flex-wrap: wrap;
      flex: 1 1 auto;
      min-width: 0;
      gap: 0.25rem 0.625rem;

      > * {
        max-width: 100%;
      }

      a[href]:hover, a[href]:focus-visible {
        color: var(--fg1);
      }
    }

    .market-icon {
      height: 12px;
      width: 12px;
      margin-right: 4px;
      vertical-align: -1px;
    }

    .avatars {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      margin-left: auto;
      max-width: 100%;

      .avatar {
        cursor: pointer;
        box-sizing: border-box;
        display: grid;
        place-items: center;
        flex: 0 0 auto;
        height: 1.375rem;
        width: 1.375rem;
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

