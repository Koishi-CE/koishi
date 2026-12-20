---

"@koishi-ce/console-builder": patch
"@koishi-ce/registry": patch
"@koishi-ce/scripts": patch
---

迁移至单轨 TypeScript 7.1：移除 `@koishi-ce/console-builder` 对旧版 `typescript` 的隐式依赖（注入 SFC `registerTS` 与 `script.fs` 适配）、修正 `@koishi-ce/registry` 中 `mapLimit` 在 TS 7.1 下的 `Promise<Awaited<R>[]>` 返回类型推断、更新 `@koishi-ce/scripts` 脚手架模板为 `typescript@^7.1.2`。
