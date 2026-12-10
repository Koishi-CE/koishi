# @koishi-ce/plugin-auth

**简体中文** | [English](#english)

控制台的用户登录鉴权插件，移植自上游 [koishijs/webui](https://github.com/koishijs/webui) 的 `plugins/auth`，提供 `ctx.auth` 服务。控制台要部署到公网时建议安装本插件，否则任何能访问端口的人都能操作你的机器人。需要先启用 [`@koishi-ce/plugin-console`](https://github.com/Koishi-CE/koishi/tree/main/plugins/webui/console)，并依赖数据库。

## 登录方式

- **用户名密码**通过同源 `POST /api/auth/login` 登录。
- **平台验证码**通过 `login/platform` 获取 6 位验证码。把验证码发给机器人后，浏览器通过 `POST /api/auth/platform` 换取登录 Cookie。已登录用户可用同一方式绑定平台账号。
- WebSocket 握手使用浏览器自动携带的 Cookie 恢复会话。`POST /api/auth/logout` 清除 Cookie、删除会话并注销使用该会话的连接。

密码哈希采用 PBKDF2-HMAC-SHA256（600k 轮，OWASP 2023 建议）；仅接受该格式，历史无盐 SHA-256 哈希不再兼容（存量旧哈希账户须重置密码）。

## 配置项

| 字段                           | 类型     | 默认值                | 说明                                                     |
| ------------------------------ | -------- | --------------------- | -------------------------------------------------------- |
| `admin.enabled`                | boolean  | true                  | 启动时确保内置管理员账户存在（id 0，权限 5）             |
| `admin.username`               | string   | admin                 | 内置管理员用户名                                         |
| `admin.password`               | string   | （必填）              | 内置管理员密码                                           |
| `authTokenExpire`              | number   | 1 周                  | 登录令牌有效期（最小 1 小时）                            |
| `loginTokenExpire`             | number   | 10 分钟               | 平台验证码有效期（最小 1 分钟）                          |
| `loginRateLimit.window`        | number   | 60,000                | 登录限流窗口（毫秒）                                     |
| `loginRateLimit.maxPerIp`      | number   | 20                    | 每个来源 IP 的额度，密码登录与平台验证码共用             |
| `loginRateLimit.maxPerAccount` | number   | 10                    | 同一登录方式下每个目标账号的额度                         |
| `passwordHashConcurrency`      | number   | 2                     | 同时执行的密码哈希上限                                   |
| `trustedProxies`               | string[] | `[]`                  | 可信直连代理的 IPv4 或 IPv6 地址                         |
| `defaultAuthority`             | number   | 1                     | 未显式声明权限的控制台目标所需权限，公网严格模式可设为 4 |
| `publicEvents`                 | string[] | `["ping", "login/*"]` | 可匿名调用的事件名                                       |
| `publicServices`               | string[] | `["entry"]`           | 可匿名读取的数据服务名                                   |

登录失败和平台验证码签发会占用限流额度。启用可信代理后，代理须向 `X-Forwarded-For` 追加直连来源地址。auth 从右向左跳过可信地址，使用首个非可信地址记录会话来源和统计限流。

## 数据表

- 扩展内置 `user` 表：`password`（哈希）、`config`（客户端控制台配置快照，支持多客户端同步）；
- `token` 表存放 `tokenHash`（原始令牌的 SHA-256 摘要）、过期时间、会话类型与来源记录。

## 页面与行为

- `/login`「登录」页与 `/profile`「用户资料」页；未登录访问自动跳转，权限不足的页面与活动自动隐藏；
- 绑定平台账户、多客户端配置同步冲突两个全局对话框；
- `console/intercept` 对 RPC、首屏数据、服务补丁和广播应用同一权限策略。`entry` 对匿名用户仅下发加载前端所需的入口清单。
- 删除令牌会立即注销使用该令牌的连接。修改密码保留当前令牌并吊销其余令牌。插件修改用户权限后可调用 `await ctx.auth.revokeUser(userId)`，也可用 `await ctx.auth.revokeToken(token)` 吊销单个令牌。

## 升级与反代配置

1. 升级前备份数据库，并同时升级控制台基座、宿主、Auth 和沙盒插件。升级时数据库驱动删除旧的明文会话，移除 `token` 表的旧 `token` 列。SQLite 的自动迁移已验证。其他驱动需支持 Minato 的字段迁移。账号、密码哈希和平台绑定继续使用，浏览器需要重新登录。
2. HTTP 登录响应通过 `Set-Cookie` 下发会话，属性为 `HttpOnly`、`SameSite=Strict`、`Path=/`，HTTPS 时加 `Secure`。TLS 在反代终止时，把直连代理 IP 加入 `auth.trustedProxies`，代理需保留公网 `Host`、覆盖 `X-Forwarded-Proto: https` 并转发 WebSocket 升级。页面、认证接口和 WebSocket 应使用同一个公网来源。
3. 启用沙盒 `fileServer` 或控制台 `devMode` 时，需要权限至少为 4 的 Cookie 会话。开发模式的页面会引导未登录用户使用独立密码登录表单。Vite 的 HMR 端口仅监听环回地址。
4. 第三方控制台插件可显式声明 `authority`，或由部署者配置匿名白名单。已有拦截器可以继续读取第二个参数，第三个参数提供目标的 `kind`、`name` 和 `options`。HTTP 插件可将 `ctx.auth.guard(最低权限)` 放在路由处理器之前，默认要求权限 4。

## 用法

```bash
bun add @koishi-ce/plugin-auth
```

```yaml
plugins:
    console: {}
    auth:
        admin:
            username: admin
            password: "你的密码"
```

## 许可证

[AGPL-3.0](https://github.com/Koishi-CE/koishi/blob/main/LICENSES/AGPL-3.0.txt)。本包是上游 koishijs/webui 的社区再分发，版权归 Shigma 及 Koishijs 贡献者（上游）与 Koishi-CE 贡献者，见 [NOTICE](https://github.com/Koishi-CE/koishi/blob/main/NOTICE)。

---

## English

Console user authentication for Koishi, ported from `plugins/auth` of the upstream [koishijs/webui](https://github.com/koishijs/webui), providing the `ctx.auth` service. Recommended whenever the console is exposed to a public network — without it, anyone who can reach the port can operate your bot. Requires [`@koishi-ce/plugin-console`](https://github.com/Koishi-CE/koishi/tree/main/plugins/webui/console) and a database.

## Login methods

- **Username + password** — sign in with same-origin `POST /api/auth/login`.
- **Platform verification code** — request a code with `login/platform`, send it to the bot, then claim the session via `POST /api/auth/platform`. Signed-in users can bind platform accounts.
- The WebSocket handshake reads the session Cookie. `POST /api/auth/logout` clears the Cookie and revokes the server-side session.

Password hashing uses PBKDF2-HMAC-SHA256 (600k iterations, OWASP 2023); only that format is accepted — legacy unsalted SHA-256 hashes are no longer compatible (affected accounts must reset their password).

## Configuration

| Field                          | Type     | Default               | Description                                                                         |
| ------------------------------ | -------- | --------------------- | ----------------------------------------------------------------------------------- |
| `admin.enabled`                | boolean  | true                  | Ensure the built-in admin account exists on startup (id 0, authority 5)             |
| `admin.username`               | string   | admin                 | Built-in admin username                                                             |
| `admin.password`               | string   | (required)            | Built-in admin password                                                             |
| `authTokenExpire`              | number   | 1 week                | Login token lifetime (min 1 hour)                                                   |
| `loginTokenExpire`             | number   | 10 min                | Platform code lifetime (min 1 minute)                                               |
| `loginRateLimit.window`        | number   | 60,000                | Login rate limit window in milliseconds                                             |
| `loginRateLimit.maxPerIp`      | number   | 20                    | Budget per source IP, shared by password login and platform-code requests           |
| `loginRateLimit.maxPerAccount` | number   | 10                    | Budget per target account within a login method                                     |
| `passwordHashConcurrency`      | number   | 2                     | Maximum concurrent password hashes                                                  |
| `trustedProxies`               | string[] | `[]`                  | Trusted direct proxy IPv4 or IPv6 addresses                                         |
| `defaultAuthority`             | number   | 1                     | Minimum authority for an unannotated console target. Use 4 for stricter deployments |
| `publicEvents`                 | string[] | `["ping", "login/*"]` | RPCs available without a session                                                    |
| `publicServices`               | string[] | `["entry"]`           | Data services available without a session                                           |

Failed logins and platform code requests count toward the budget. Trusted proxies must append their immediate peer to `X-Forwarded-For`. The first untrusted address from the right is used for session records and rate limiting.

## Tables

Extends the built-in `user` table (`password` hash, `config` snapshot for cross-client settings sync) and creates a `token` table with the SHA-256 digest (`tokenHash`), expiry, and session metadata.

## Pages and behavior

- `/login` and `/profile` pages; unauthenticated visits redirect to login; pages and activities beyond the user's authority are hidden.
- Global dialogs for platform-account binding and settings-sync conflicts.
- The `console/intercept` hook applies access rules to RPCs, initial data, patches, and broadcasts. Its optional third argument identifies the target.
- Deleting a token signs out every connection using it. Changing the password keeps the current token and revokes the others. Plugins can call `await ctx.auth.revokeUser(userId)` after changing a user's permissions or use `await ctx.auth.revokeToken(token)` to revoke one token.

## Upgrade and reverse proxies

Upgrade the console core, host, auth, and sandbox together. Back up the database before upgrading. Legacy sessions are invalidated and the migration removes the plaintext `token` column. SQLite migration is tested. Other drivers need Minato field migration support. Users keep their accounts and bindings and sign in again.

Sessions use `HttpOnly`, `SameSite=Strict`, and `Path=/`. HTTPS also sets `Secure`. For TLS termination, list the immediate proxy IP in `trustedProxies`, preserve the public `Host`, overwrite `X-Forwarded-Proto` with `https`, and forward WebSocket upgrades. Serve the page and authentication endpoints on the same origin. Sandbox file serving and Vite development resources require authority 4. The HMR listener binds to loopback.

## Usage

```bash
bun add @koishi-ce/plugin-auth
```

```yaml
plugins:
    console: {}
    auth:
        admin:
            username: admin
            password: "your-password"
```

## License

[AGPL-3.0](https://github.com/Koishi-CE/koishi/blob/main/LICENSES/AGPL-3.0.txt). Community redistribution of upstream koishijs/webui; copyright Shigma and Koishijs contributors (upstream) and Koishi-CE contributors — see [NOTICE](https://github.com/Koishi-CE/koishi/blob/main/NOTICE).
