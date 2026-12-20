# @koishi-ce/plugin-market

## 1.4.12

### Patch Changes

- Updated dependencies
- Updated dependencies [0563252]
    - @koishi-ce/plugin-console@1.4.11
    - @koishi-ce/registry@1.0.8

## 1.4.11

### Patch Changes

- a8eb3bb: 依赖管理页「未配置」插件卡片的右下角操作区与「已安装」卡片统一，由「添加配置」改为小「配置」按钮与「卸载」图标按钮，并支持直接暂存卸载根依赖。

## 1.4.10

### Patch Changes

- d66f60f: 恢复未启用 `auth` 插件时的控制台传统默认放行语义：移除非 `auth` 管理插件多余的 `requireAuth: true` 约束，并修复 `config`、`sandbox`、`admin` 与 `console`（devMode）在未加载 `auth` 时的硬拦截问题；启用 `auth` 插件后原有权限分级与拦截边界保持不变。
- d66f60f: 加固前端与市场插件安全性：为 `notifier` 节点属性与 `market` 外链/包名/版本 spec/endpoint 增加白名单校验，转义 `analytics` 图表 Tooltip 文本，移除 `<k-markdown unsafe>` 绕过 DOMPurify 的分支，加固 `chat-image` 协议与窗口打开参数，脱敏客户端调试日志并禁用 `logger` 的 OSC-8 超链接。
- Updated dependencies [d66f60f]
- Updated dependencies [d66f60f]
- Updated dependencies [d66f60f]
    - @koishi-ce/registry@1.0.7
    - @koishi-ce/utils@1.1.2
    - @koishi-ce/plugin-console@1.4.10
    - @koishi-ce/koishi@1.0.23

## 1.4.9

### Patch Changes

- 10a6699: 加固控制台管理接口与数据推送的权限校验，保护认证数据库和配置，限制沙盒操作，并在管理员密码或用户权限变更后吊销会话。
- Updated dependencies [10a6699]
    - @koishi-ce/console@1.1.4
    - @koishi-ce/plugin-console@1.4.9

## 1.4.8

### Patch Changes

- 89758c3: 重构插件市场的搜索、筛选、分页与卡片布局。列表按可用空间分页，宽屏每页最多四排；优化插件状态标识、版本、体积和下载量的显示。

## 1.4.7

### Patch Changes

- Updated dependencies [a9d7540]
    - @koishi-ce/console@1.1.3
    - @koishi-ce/plugin-console@1.4.7

## 1.4.6

### Patch Changes

- Updated dependencies [2010c39]
    - @koishi-ce/console@1.1.2
    - @koishi-ce/plugin-console@1.4.6

## 1.4.5

### Patch Changes

- 5b3ba34: 修复依赖元数据刷新对 unpublish 骨架包（registry 返回 200 但无 versions 字段）抛 `TypeError: Object.values requires that input parameter not be null or undefined` 并周期性刷屏的问题：此类包现归一化为空版本表，按 not-found 负缓存（会话内不再重试），依赖页徽标与 404 口径一致；拉取失败日志补包名便于定位。

## 1.4.4

### Patch Changes

- Updated dependencies [e9258a1]
    - @koishi-ce/console@1.1.1
    - @koishi-ce/registry@1.0.6
    - @koishi-ce/plugin-console@1.4.4
    - @koishi-ce/koishi@1.0.20
    - @koishi-ce/utils@1.1.1

## 1.4.3

### Patch Changes

- 86fec5e: 修复来自 `assets/icons` 的图标偏小（侧栏的欢迎、插件市场、依赖管理等）：图标产物不再带 1.2em 固定宽高，尺寸交还 CSS。
    - **根因**：unplugin-icons（@iconify/utils 3.x）先调用 `iconCustomizer`、随后才由 `configureSvgSize` 按 `scale`（默认 1.2）补写 `width`/`height`，因此原先的 `delete props["width"]` 删的是尚未写入的键，属于空操作；产物仍带 `width="1.2em" height="1.2em"`。侧栏 `.activity-button-icon` 只设 `height`（1.5rem），svg 视口被 1.2em 锁死宽度并按宽度贴边，方形与扁形图标撑不满高度——欢迎（1152×1024）、插件市场（512×512）、依赖管理（640×512）因此比同一栏里无 width 属性的图标小一半左右。
    - **修法**：`iconCustomizer` 改为写入 iconify 的取消关键字 `unset`（`isUnsetKeyword` 识别 `unset`/`undefined`/`none`），`configureSvgSize` 据此丢弃这两项；产物只保留 class 与 viewBox，高度由 CSS 决定、宽度按 viewBox 比例展开。
    - **回归测试**：新增构建级用例，真实跑一遍 unplugin-icons 编译链并断言产物不含 `width`/`height`；同时用 `delete` 版本反向锁定「删不掉」的成因，unplugin-icons 若调整调用顺序该用例会失败，提示实现可简化。
    - **注释更正**：9/26 引入的注释剥除所依据的「多根 fragment」机理不成立（@iconify/utils 的 `getCustomIcon` 本就切掉 `<svg` 之前的内容），单根只是 class 透传的前提，相关注释已按实际关系改写。
    - **连带重发**：宿主 console 与 13 个 webui 插件的前端 dist 都编译进了这批图标资产，逐包 patch 重发后新尺寸才会到下游。
- Updated dependencies [86fec5e]
    - @koishi-ce/plugin-console@1.4.3

## 1.4.2

### Patch Changes

- 98f1872: 重新构建并发布控制台与插件市场前端，让已修复的 SVG 转换结果进入下游包内的 `dist`。此前单独发布构建器不会更新已发布插件包中的预构建前端，因此欢迎、插件市场和依赖管理入口仍可能加载旧图标产物。
- Updated dependencies [98f1872]
    - @koishi-ce/plugin-console@1.4.2

## 1.4.1

### Patch Changes

- Updated dependencies [13b6aff]
    - @koishi-ce/utils@1.1.1
    - @koishi-ce/koishi@1.0.19

## 1.4.0

### Minor Changes

- 1afd822: 依赖管理页三连改:删除卡片冗余分类徽标(保留「已忽略」)、新增显式卸载按钮与配置入口(应用前批量确认是否清理已配置插件,config 插件短名正则纳入 @koishi-ce/ 并支持原名双查)、已下载未配置的插件包入页(新增「未配置」分组,传递依赖可见并支持添加配置)。

### Patch Changes

- 57718ed: 依赖页暗色观感修复:依赖卡边框引用了不存在的 `--k-border-color` 变量,整条 border 声明失效(卡片描边、版本占位虚线框、悬停高亮全部丢失),改回主题正名 `--k-color-border`;宿主为状态色 plain 按钮的浅底/描边系列补暗色映射(此前用 EP 默认亮色值,暗色界面里「卸载」按钮呈刺眼浅粉色块)。
- f6f2961: 依赖收敛：gravatar 头像摘要由 `spark-md5` 换成 `@noble/hashes` 的同步 MD5
  （`@noble/hashes/legacy.js`），手写的 `spark-md5.d.ts` 环境声明随之出仓，market
  前端产物 172,662 → 168,650 B（-4,012 B）。

    `spark-md5` 是 2018 年后不再发布的 UMD 包且不带类型，而 `@noble/hashes` 零依赖、
    原生 TS + ESM，本仓早已因 `@paralleldrive/cuid2` 把它带在依赖树里；名数 1 换 1
    不变，声明位置仍是本插件的 devDependencies（产物由宿主构建期打包）。

    **刻意保留 MD5、不换 SHA-256**：gravatar 官方对 md5 / sha256 双支持（`s.gravatar.com`
    两者均返回同一张头像），但镜像不保证——`cravatar.cn`（create-koishi 模板里
    `GRAVATAR_MIRROR` 的默认值）对同一邮箱 `md5 → 200` / `sha256 → 404`，换算法会让默认
    镜像下的头像全部静默回落默认图。另：客户端必须同步计算，`crypto.subtle` 只在安全
    上下文存在，局域网 HTTP 下为 `undefined`。

    等价性以 10 组输入（空串 / ASCII / 大小写 / 非 ASCII / 代理对 emoji / 长串 / 首尾
    空格）逐条比对，源码级与 `bun build --target=browser` 交付形态双重复核一致。
- c489bc4: 依赖跟进：`@vueuse/core` 由 ^14.4.0 升到 ^15.0.0（全仓 5 处声明：`client` 为 dependencies，admin / explorer / insight / market 四插件为 devDependencies），非冻结线 major 清零。

    破例点与本仓无实质交集：用到的 13 个符号（`useWindowSize` / `useEventListener` / `usePreferredDark` / `useResizeObserver` / `useLocalStorage` / `RemovableRef` / `useDebounceFn` / `watchDebounced` / `watchThrottled` / `useTimeoutFn` / `onKeyStroke` / `useElementSize` / `useThrottleFn`）在 15 全部保留；唯一有交集的是 `useThrottleFn` 的 `trailing` 默认值由 false 翻转为 true，而 `insight` 的 `watchThrottled` 已显式传 `trailing: true`，行为等价；被移除的 deprecated timer options（`interval` / `immediate` / `updateInterval` / `immediateCallback`）只落在本仓未使用的 composable 上。入口仍是 `dist/index.js`，宿主共享块 `vueuse.js` 的打包路径与 peer（`vue ^3.5.0`）均不变。
- Updated dependencies [bcaad36]
    - @koishi-ce/plugin-console@1.3.6

## 1.3.0

### Minor Changes

- aca8857: 配置页插件详情头部新增「卸载插件」按钮:红色危险样式发起,确认对话框三选(取消 / 仅卸载 / 卸载并移除配置,第三项仅在探到配置节点时提供)。卸载走既有 override 应用链(备份 manifest → 移除依赖声明 → bun install → 失败回滚),零新增 RPC;暂存期间依赖页同步可见 pending 态,安装失败残留暂存时按钮转「取消卸载」可撤销

### Patch Changes

- 7d6a6d9: 依赖管理页:shim 钉名别名(npm: 协议)不再误判为「非法声明」,归入新的「钉名别名」状态——固定展示、不参与更新检查,且不进 registry 元数据拉取;顺带修复「移除依赖」下拉选项的词典键引号错位
- 9925a74: 清理依赖管理重构遗留的两个无消费者导出：`dependencies/service` 的 default 导出与 `installer` 入口的 `Dependency` 类型 re-export（权威定义在 `dependencies/types`，公开面经 `node/index` 转发不受影响）。

## 1.2.0

### Minor Changes

- 3a22c30: 自研依赖管理页(/dependencies):分组卡片墙按待应用/工作区/非法声明/拉取失败/可更新/已安装六态分类展示,选版本与移除依赖经前端暂存后批量应用(失败自动还原 package.json),支持忽略更新(限时/限版本/永久)与预发布屏蔽;registry 元数据并发拉取上限 4,404 会话内负缓存,网络错误自动重试。

### Patch Changes

- 69233d4: 市场卡片认证徽章改为右对齐独占一行、参与文档流占位：描述过长的插件不再出现第三行文字与右下角徽章重叠，徽章卡片描述自动少渲染一行，无徽章卡片外观与页脚位置不变。
- @koishi-ce/koishi@1.0.18
    - @koishi-ce/utils@1.1.0

## 1.1.4

### Patch Changes

- 03da425: client 侧 tsconfig 严格选项对齐 node 侧（补 noPropertyAccessFromIndexSignature / noUnusedLocals / noUnusedParameters / noImplicitReturns / noFallthroughCasesInSwitch / noImplicitOverride / allowUnreachableCode / allowUnusedLabels 八项），并修复由此暴露的存量类型错误（未用导入、缺失返回路径、switch 贯穿与索引签名属性访问）；另新增 check:vue-types 影子基线闸门（vue-tsc 全量快照只拦新增）。
- 51e871b: 类型债清偿中判空守卫显形的三处运行时缺陷修复：market 配置缺省 override 字段时批量安装模式暂存崩溃（缺省初始化为空对象）、market 手动安装响应缺 dist-tags 时空引用（判空保持对话框开启）、status 分析页首渲染无守卫解引用 store.status（缺失时按 0 降级，对齐同插件其他页面）。

## 1.1.3

### Patch Changes

- 6a69e74: 补全插件词典六语言真翻译：de-DE / fr-FR / ja-JP / ru-RU 此前为上游 Crowdin 未翻的中文占位物，现补为真翻译；en-US 清除七处残留中文；zh-TW 修正简体残留并将转换器直转词改为台湾惯用词（预设 / 專案 / 資料等）。

## 1.1.2

### Patch Changes

- e537fa2: fallow 审计收敛：断掉 core 最后一处循环依赖并收敛重复代码样板（1024 → 357 行）。
    - core：runtime.ts 的 `Service.setup` 经新增的 context 工厂槽（`context/factory.ts`）创建 root Context，消除 context/index.ts ↔ runtime.ts 模块环，公共 API 不变。
    - console（核心包）：新增 `clientEntry` 导出——插件向控制台注册前端产物的三环境路径样板（KOISHI_BASE 部署 / browser 构建 / 本地 dev-prod），各 webui 插件入口的三分支复制统一改为一行调用。
    - client：新增 `extendLocales`（插件前端入口的七语种词典批量注入，配合 `import.meta.glob` 收敛 import+extend 样板）与 `scrollActiveTree`（keep-alive 页面重激活时把 el-tree 激活节点滚到可视中央）。
    - loader：公共导出 `insertKey` / `rename`（键顺序保持式改名工具），config 插件 writer 复用之。
    - utils：新增 npm-registry 模块（`getLocalRegistry` / `readNpmrcRegistry` / `NPM_OFFICIAL_REGISTRY`），create-koishi-ce 与 market 的本机 registry 探测共享同一实现。
    - config：manager/* 事件签名收敛到 `src/shared/console-events.ts` 唯一定义（node 与浏览器两端声明合并经 extends 引用）；global/group 设置面板的 modelValue 代理改用 `defineModel`。
    - admin/sandbox/sqlite/check-docs-links：对称逻辑（用户组加入与移出、方向键历史回溯、`_all`/`_get` 读取原语、链接检查循环）就近抽取共享实现。
- Updated dependencies [e537fa2]
    - @koishi-ce/console@1.1.0
    - @koishi-ce/utils@1.1.0
    - @koishi-ce/plugin-console@1.3.4
    - @koishi-ce/koishi@1.0.16

## 1.1.1

### Patch Changes

- cbd375a: 节点侧 installer 服务按职责拆分为 `src/node/installer/` 子目录，入口只保留服务本体（缓存、依赖汇总、安装编排与重载判定）：`manifest.ts`（项目根 package.json 读写与护栏判定）、`versions.ts`（远端版本探测与兼容性过滤）、`exec.ts`（bun 安装子进程驱动与输出转发）、`integrity.ts`（安装完整性校验）、`registry-config.ts`（本机 npm registry 配置探测）、`proc.ts`（子进程创建封装）。原 `src/node/installer.ts` 迁移为 `src/node/installer/index.ts`。纯内部结构调整：installer 服务的对外方法与缓存字段（`install` / `override` / `exec` / `getDeps` / `resolveName` / `findVersion` / `fullCache` 等）形状不变，运行时产物行为零变化。
- 5415555: market 节点侧词典目录自 `src/node/locales` 移至包根 `locales`，对齐全仓其余 28 个词典目录的惯例；运行时产物零变化（lib/assets 哈希文件名与内容均不变），npm 包内不再随 src 重复携带词典。顺带修复 check-locales 对 d8ce130 引入的 client/vendor/market/locales（上游 vendor、仅 zh-CN）的存量误报。
- d8ce130: market 前端解除对 npm 包 @koishijs/market 的依赖：逻辑层（过滤/排序/搜索语法校验）与图标自上游 4.2.10 vendor 进 client/vendor/market/，行为零变化；package 卡片的 useI18nText 改从 @koishi-ce/components 导入（构建期仍经宿主 client 包单实例提供）。插件卡片视图的视觉与交互无任何变化。
- Updated dependencies [412c225]
    - @koishi-ce/console@1.0.1
    - @koishi-ce/plugin-console@1.3.3
    - @koishi-ce/koishi@1.0.15

## 1.1.0

### Minor Changes

- c9f2307: 市场页面前端视觉重设计（借鉴 marketn 设计语言）：类目色渐变图标块、胶囊徽章（悬浮于卡片右下头像列上方，避免与长插件名挤压折行）、心跳新鲜度指示、搜索框聚焦光环与主色调查询词、筛选栏 active 胶囊态、慢加载提示与错误态重试按钮、品牌化滚动条。核心视图组件已本地化 fork（逻辑层仍复用 @koishijs/market 包），并顺修上游筛选栏「重复点击已选分类无法取消」的问题。

## 1.0.14

### Patch Changes

- a5c0691: 安装完成后校验新装包的依赖链接完整性,缺失时自动补装一次。Bun isolated 布局下增量安装存在缺陷:升级插件时包目录 hash 变化而其依赖解析结果不变,bun 会跳过新包目录内的依赖链接建立,表现为插件入口可加载、内部依赖 require 报 MODULE_NOT_FOUND 且普通 bun install 报 no changes 不修复。校验全程纯 fs(existsSync / readFileSync / realpathSync),不触碰解析 API;补装利用 bun 按磁盘实际状态重建链接的行为,秒级自愈。

## 1.0.13

### Patch Changes

- 16a65a6: 修复市场索引抓取遇网络层瞬态错误（证书验证失败、连接重置等，常见于代理节点切换抖动）时中断采集并清空市场页的问题：此类错误现与超时一样按指数退避重试。

## 1.0.12

### Patch Changes

- 92418f5: market 索引请求的退避重试覆盖超时与镜像瞬态 404

    registry.koishi.chat 等镜像索引以「302 指向版本化文件」方式发布，部署切换窗口内请求会得到瞬态 404 或超时，此前两者均不在重试范围（仅 429 / 408 / 5xx），导致市场页直接报「无法连接」并刷 [W] 告警。现在：
    - 请求超时（ETIMEDOUT，abort 后无 response）纳入可重试错误；
    - 配置了 search.endpoint 的首页索引请求允许对 404 退避重试（逐包 manifest 请求的 404 语义不变，仍计入 failed）。
- Updated dependencies [bac9f1d]
    - @koishi-ce/plugin-console@1.1.0
    - @koishi-ce/koishi@1.0.8

## 1.0.11

### Patch Changes

- 随前端构建钉死剥离 Vue 模板注释（@koishi-ce/client 1.0.4）重建前端产物：上述插件的存量 npm 产物里，模板根元素前带注释的组件（侧栏 activity 图标、文件树 / 登录表单图标等）被烘焙成多根 fragment，宿主传入的 class 透传不进去——侧栏图标缩水（24px 落回 16px）即此因。重构建后产物恢复单根语义，下游更新即修复。

## 1.0.10

### Patch Changes

- 7613c69: config 与 market 插件把 `ctx.loader` 声明为非必需注入（生产环境 loader 由宿主以 builtin 服务提供、恒存在）：此前未声明 inject，裸 App 环境（如测试）装配时会刷 cordis 的 `property loader is not registered` 警告。
- @koishi-ce/koishi@1.0.5
    - @koishi-ce/plugin-console@1.0.3

## 1.0.9

### Patch Changes

- 8b081a7: knip 全仓清理：修真问题、配准误报。
    - 修复前端构建覆盖配置从未接线的问题：`koishi-console build` 现在会显式加载插件自带的 `build/client.ts` 并合并进 vite 配置（vite 不会自动发现该文件名），analytics 的 "fuck-echarts" Symbol 遮蔽修补自此真正生效，其 dist 已重建验证；explorer 的 monaco manualChunks 覆盖已删除（rolldown 自动分包已实现其目标且粒度更优）。
    - 修复 plugin-hmr 在无 `koishi` 裸名残留链接的环境下启动即崩的问题：框架依赖集的解析锚点由 `require.resolve("koishi")` 改为 `require.resolve("@koishi-ce/koishi")`（后者是其 peer 依赖，必然可解析）。
    - 依赖卫生：移除 11 处声明而未用的依赖（含 cli 的 `@satorijs/core`、actions/oobe/theme-vanilla 的 `@koishi-ce/console` 等）；为仅被类型引用或前端源码引用的包补齐 20 余处缺失声明（`vue` / `vue-router` / `@vueuse/core` / `element-plus` / `vite` 及各 `@koishi-ce/*` 类型借用）。
    - 死代码清理：sandbox node 侧无人消费的 `words` 昵称表、若干仅为模块内部使用却导出的符号与接口改为私有。
    - 新增根级 `knip.json`：登记前端构建入口与 cordis 插件双导出惯例等误报豁免，`bunx knip` 输出收敛至零（测试文件的 unlisted 依赖另行处理中）。
- Updated dependencies [8b081a7]
- Updated dependencies [f63650b]
    - @koishi-ce/koishi@1.0.4
    - @koishi-ce/plugin-console@1.0.3
    - @koishi-ce/registry@1.0.5

## 1.0.8

### Patch Changes

- d1329eb: fix(market,config): 修复安装弹窗版本键越界解构报错与上游名 peer「依赖未满足」误报
    - market 安装弹窗的 result computed 在版本号来自 override 暂存或依赖 range（非精确版本号）时对 `data.value[version.value]` 直接解构，控制台抛 `Cannot destructure property 'result'`——改为可选链兜底，查不到按未定级处理；showRemoveButton 同步补 `store.dependencies?.` 可选链
    - config 的 getEnvInfo 对 peer 上游名（如社区插件声明的 `@koishijs/plugin-console`）按字面名直查 store.packages，被 shim / npm alias 占名时必然查不到而误报「必需依赖 (点击添加)」——新增 resolveProvider 归一：字面名查不到时回退 `@koishi-ce/plugin-*` 再分发名，coreDeps 判定与已加载态均按归一结果；market 的 dep-link 同规则内联（避免跨插件值引入整份 config 前端），点击目标跟随归一名

## 1.0.7

### Patch Changes

- 4298163: 修复 1.0.5 / 1.0.6 / 1.0.3 发布产物的 dependencies 残留 `workspace:*` 协议问题（2026-08-31 事故：该波发布绕过了发布链的 workspace 协议改写环，三个版本原样带上 npm，下游 `bun install` 直接报 "Workspace dependency not found"）。本版本经发布链正确改写后重新发布以覆盖 latest；发布链已加终局断言（改写后依赖字段不得残留 workspace:/file:/link:）与 `--only` 精确重发能力，杜绝再犯。

## 1.0.6

### Patch Changes

- 6f77b35: 修复市场装完插件同进程解析失败（Bun 父目录快照缓存），并为 console / core / loader 三个上游 peer 名新增占位 shim

    根因实证：Bun 对失败的解析按「父目录快照」做进程内缓存——解析失败时只要包的直接父目录（node_modules 或 node_modules/@scope）已存在，该目录内容列表即被缓存，包落盘后同进程内该包任何形态、任何解析 API（createRequire.resolve / Bun.resolveSync）都永久失败（生产装完插件报 failed to resolve / cannot resolve plugin、重启即消的原因；开发环境因依赖已在 node_modules 而无法复现）。
    - registry：resolvePackageJson 改为全程纯 fs 探测（装前探测零解析 API 调用，消除污染源），isResidentInCache 下沉至本包供 config / market 共用；LocalScanner 跳过带 upstreamShim 标记的占位包
    - loader：resolvePlugin 对裸名候选在 Bun.resolveSync 失败后纯 fs 沿 node_modules 链定位包目录、按 manifest（bun→require→node→default 条件序）计算入口绝对路径——require 绝对路径不受快照影响，装完插件无需重启即可加载
    - config：parsePackage 驻留判断弃用裸名 require.resolve（负缓存假警源），改用 isResidentInCache
    - market：installer 改用下沉后的 isResidentInCache
    - create-koishi-ce 模板：新增三行 npm alias——@koishijs/plugin-console → @koishi-ce/console-shim@^5.30.11、@koishijs/core → @koishi-ce/core-shim@4.18.11（loader peer 精确锁，不带 ^）、@koishijs/loader → @koishi-ce/loader-shim@^4.6.11；无占位时 Bun 的 peer 自动安装会把 npm 官方 console / core / loader 全家桶拉进下游实例形成双实例

    注意：@koishi-ce/console-shim、@koishi-ce/core-shim、@koishi-ce/loader-shim 为新包（在 changesets ignore 中，版本冻结），发布须先于本版 create-koishi-ce，否则下游安装 alias 解析不到。
- Updated dependencies [6f77b35]
    - @koishi-ce/registry@1.0.4
    - koishi@4.18.11
    - @koishijs/plugin-console@5.30.11

## 1.0.5

### Patch Changes

- bcfbe4e: 修复 Bun 运行时下市场安装上游插件的两大报错：postgres 等「exports 带 `bun` 条件指向 ESM」的包被上游 CJS 驱动链 require 到 ESM namespace，esbuild 的 `__toESM(mod, 1)` interop 无条件把整个 namespace 当 default，`@minatojs/driver-postgres` 据此抛 "is not a function ... is an instance of Module"——loader 现于加载插件前遍历其依赖树，对「Bun require 实际命中入口 ≠ Node require 语义入口」的包把后者预置进 `require.cache`（无分歧零副作用，ESM import 侧不受影响）；market 安装器装完插件报 `ResolveMessage: Cannot find module`（Bun 负缓存污染裸名）的旧版本驻留判定改走 resolvePackageJson + require.cache 目录前缀扫描。
- koishi@4.18.11

## 1.0.4

### Patch Changes

- 770d611: 修复 create-koishi-ce 生成全官方生态项目的根本缺陷：默认模板此前直接下载上游官方 @koishijs/boilerplate 解包，产物依赖全是 npm 官方包（koishi / @koishijs/_，559 包），完全绕开 @koishi-ce 再分发生态，且官方 market 在 Bun 下因 get-registry 依赖直接崩溃。默认模板改为内置的纯 @koishi-ce 依赖集（Bun 运行时、预配 registry.koishi.chat 市场镜像源、不预装本仓无再分发的 adapter / database，官方版可后续从市场安装）；--template 保留为远程模板逃生舱。配套新增 @koishi-ce/koishi-shim（版本冻结 4.18.x 线，不随 changesets 演进），模板以 npm alias "koishi": "npm:@koishi-ce/koishi-shim@^4.18.11" 钉住上游裸名——上游官方插件与社区 koishi-plugin-_ 的 peer `koishi ^4.x` 由此满足，市场安装不再拉入 npm 官方 koishi 形成第二份框架副本。plugin-market：安装清单护栏扩展，npm:@koishi-ce alias 声明与 workspace: 声明同等不可覆盖/删除。
- Updated dependencies [f16283b]
    - @koishi-ce/registry@1.0.3

## 1.0.3

### Patch Changes

- 0623265: 修复 Bun 运行时下市场装完插件无法加载的问题：Bun 对失败解析按 specifier 做进程内负缓存，安装流程在包落盘前的 `pkg/package.json` 形态探测（必然失败）会让此后同进程内的清单读取永久失败，表现为插件装完仍显示「尚未安装」并报 failed to resolve。registry 新增 `resolvePackageJson()` 以裸名解析兜底绕开负缓存，market 与 registry 的清单读取统一接入；market 安装器的 `override()` 改为现读现写根 package.json（不再基于启动快照整体重写抹掉外部变更），并对 `workspace:` 依赖声明加不可覆盖/删除护栏（保护 `koishi` 裸名 shim 的归属，防止 npm 官方 koishi 被写回根依赖），写出格式对齐 biome（tab 缩进）。
- Updated dependencies [0623265]
    - @koishi-ce/registry@1.0.2

## 1.0.2

### Patch Changes

- a772c44: 修复 Bun 运行时下 webui 长时间转圈无法加载的问题：hmr 的 chokidar 在 win32 上以反斜杠原生路径调用匹配器，glob 形式的 ignored 完全失效，导致巨型 node_modules 被完整遍历（每秒数万条目、持续数分钟），事件循环被 IO 回调风暴挤压，server 的 HTTP 请求 72 秒以上无响应——现将「双星通配包裹目录名」的忽略规则编译为目录段剪枝函数，目录命中即整树剪枝（实测初始扫描从 99 秒未就绪降到 267ms）。另修复 market 两处启动报错：Scanner 构造裸取 registry.get 丢失 this 抛 TypeError（包一层箭头函数保持绑定）；本机 npmrc 无 registry 配置时 endpoint 无默认回落，相对 URL 在 resolveURL 抛 Invalid URL（回落 npm 官方源，对齐被移除的 get-registry 默认值）。
- c581b88: 修复 npm 源限流导致市场数据刷新整体失败：registry 搜索接口（/-/v1/search）对无认证请求有速率限制，超频返回 429 时 collect 首页搜索直接抛错，被 prepare 捕获置 _error，市场页面整体清空。现对 429 / 408 / 5xx 这类可重试错误做退避重试（优先遵循 Retry-After 响应头，缺省按 1s 起指数退避，最多重试 2 次），市场与安装器共用的请求包装一并生效。
- 6e6be22: 修正前端入口注册的 `__dirname` 相对路径：本文件位于 `src/node`（两层），打包后位于 `lib`（一层），按源码深度写的 `../../dist` / `../../client` 在产物中解析到错误目录，导致生产模式下插件前端资源 404。
- Updated dependencies [36c316b]
    - @koishi-ce/registry@1.0.1

## 1.0.1

### Patch Changes

- 44da00e: 修复 Bun 运行时下 market 服务启动崩溃：移除 get-registry 依赖，registry 探测改原生 npmrc 读取。get-registry 按 user-agent 选 `bun config get registry`，而 Bun 没有 config 子命令，子进程退出码 1 直接抛错打断 webui 加载；新实现按 环境变量 > 项目 .npmrc > 用户 ~/.npmrc 的优先级零子进程读取，与 cab5689 对 create-koishi-ce 的修复同源。
