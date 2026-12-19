# Vite 统一产出 DSH 客户端构建与源映射的可行路径（研究票 #164）

> 日期：2026-12-19。调研对象：研究票 #164（地图 #162「Map: 客户端 Vite 构建与源映射修复 + 独立编辑器宿主规格」）。
> 范围：用本仓已声明的 devDependency `vite ^8.3.4` 统一产出 DSH 客户端四份产物，并回答宿主契约、Vite/Rolldown 侧可行做法、懒加载保持、守卫迁移与已知风险。
> 性质：**事实调研与路径建议，不是裁决**。凡标「实测」的结论都来自本文在隔离 worktree 里跑的一手命令/脚本；凡标「建议/推断」的结论都不是已验证的实现结果。
> 基线与方法：`main` @ `e88eb79`；隔离 worktree `.agents/worktrees/research/vite-dsh-client-bundle`；只读使用主工作区的 `node_modules`，实验脚本与产物都写在 worktree 的忽略目录 `.tmp-vite/`（未提交、读完即删）。只读参考路径：`.vendor/deepseek-harness`、`/home/gg/.nvm/versions/node/v24.22.3/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/`、`/home/gg/dsh-plugin/agents-manager/node_modules`。
> 环境：Node v24.22.3；`vite 8.3.4`（`node_modules/vite/package.json:3`）；`rolldown 1.2.14`（`node_modules/.pnpm/rolldown@1.2.14/node_modules/rolldown/package.json:3`，Vite 依赖 `~1.2.12`，`node_modules/vite/package.json:62`）；TypeScript 6。
> 宿主源码真值：`.vendor/deepseek-harness`（其根 `package.json` version 为 `0.3.0-rc.3`）。本机全局安装的 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-client-modules` 自报 `0.3.0-rc.4`；本文宿主结论全部按 vendor 0.3.0-rc.3 读源码得出，没有拿 rc.4 的编译产物当契约依据（差异未核，见 §6）。
> 路径简写：宿主的 `index.ts` = `packages/client/modules/src/index.ts`，`system.ts` = `packages/client/modules/src/client/system.ts`，`manifest.ts` = `packages/client/modules/src/client/manifest.ts`，`chunks.ts` = `packages/client/modules/src/chunks.ts`，`client-module.ts` = `packages/util/package-manifest/src/client-module.ts`，`tsdown.client.ts` = `packages/client/tsdown.client.ts`，`platform.ts` = `packages/client/web/src/platform.ts`，`seed.ts` = `packages/client/web/src/seed.ts`，`client/modules/README.md` = `packages/client/modules/README.md`，`node-half.client.spec.ts` = `packages/client/modules/tests/node-half.client.spec.ts`；工具链的 `node.js` = `node_modules/vite/dist/node/chunks/node.js`，`define-config-BLptERXo.d.mts` = `node_modules/.pnpm/rolldown@1.2.14/node_modules/rolldown/dist/shared/define-config-BLptERXo.d.mts`。其余未特别说明的路径均为本仓路径（前文均按 `.vendor/deepseek-harness/` 下的宿主导出定位）。

## 0. 结论速览

**推荐路径**：保留一个共享配置，用 Vite 8 的 lib CJS 模式**分别构建四个单入口**（`lib/client.js` 与 `lib/client.editor.js` / `lib/client.list.js` / `lib/client.registry.js`），不改成一次多入口，也不用动态 import 拆包。每个入口的注册包装直接走 `build.rolldownOptions.output` 的 `banner` / `intro` / `footer`，不后处理；`external` 固定为 `REACT_EXTERNALS`（`react`、`react/jsx-runtime`）；`build.sourcemap: true` + `sourcemapExcludeSources: false` + `sourcemapPathTransform` 产出 flat v3 map，`sources` 统一成根相对虚拟 URL（`/src/...`、`/node_modules/...`）并保留 `sourcesContent`。另用两个 Vite 插件等价迁移现有特殊处理：一个把 `src/dsh/client/chunk-loader.ts` 换成调用 `require.async("./client.<name>.js")` 的 ESM 模块，一个把 `.css` 内联成现有的 `ensure` 注入模块（保留 `dsh-agent-atelier#page` 标记，阻止 Vite 抽 CSS asset）。

**关键依据（全部为本文已验证事实）**：

- 宿主加载器接受 `window.__ModuleLoader__.load({ id, chunk?, deps?, factory, meta?, provides? })`；chunk 文件名唯一规则是 `/^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/`；主包与之互不 require 时无需 `deps`（§1）。
- Vite 8.3.4 一次多入口 lib 构建会因入口共享模块自动拆出 `client.control.js` / `client.diagnostic-text.js` 这类**普通 CJS 共享 chunk**；它们没有 `window.__ModuleLoader__.load` 注册，主包/列表/registry 产物里却直接 `require("./client.control.js")`，按加载器规则同步 require 未注册 chunk 会抛错，因此要额外包装每个共享 chunk 并注入 `deps`（§2.1）。
- 分入口四次构建实测只产出四个入口及其四份 map（共 8 文件），无共享 chunk、无 CSS asset；每个产物只 require 外部 React 运行时或完全不 require（编辑器）；四份注册的 factory 在「只认平台 React 运行时面」的 fake `require` 下可执行、导出键符合预期，registry chunk 还能在 react-dom/server 下渲染（§2.1、§2.6）。
- Vite/Rolldown 会自动把 `output.banner/intro/footer` 的行计入 source map：实测五个锚点的生成行都准确映射回原始 TS/TSX 行，因此包装行不需要手工偏移；只有「map 生成之后再插行」才需要像 DSH 自身预设那样补 `;` 前缀（§2.3、§2.4）。
- 宿主把 authored map 当 section 包进 indexed map：读取时要求 flat v3（`version`/`sources[]`/`names[]`/`mappings`，index.ts:382-405），`comboSectionMap` 以 `/plugins/<id>/client.js.map` 为基准用 `new URL` 重定位 `sources` 并删除 `sourceRoot`（index.ts:414-429）。把 `sources` 写成 `/src/...` 这类根相对路径可避免「无 scope 包被重定位到 `/plugins/src/...`」的碰撞；sourcesContent 保留后不需要任何 HTTP 源码路由（§2.4）。
- 主包/列表/registry 的外部 require 形状是 `react` + `react/jsx-runtime`，编辑器为无外部 require；宿主平台表里**没有 zustand**（§1.4）。
- 现有 `scripts/jsx-runtime.mjs` 的 `REACT_EXTERNALS` 仍被 import 矩阵守卫直接引用；`scripts/chunk-build.mjs`、`scripts/build-jsx-probe.mjs`、探针 fixture 与相关测试块可随切换 Vite 退役；`pnpm check` 里的无浏览器 map 断言可以放进现有 vitest 构建守卫，用 Node 24 内置 `node:module` 的 `SourceMap` 消费 flat/indexed map，不必新增依赖（§4）。

**不推荐的默认路径**：一次多入口构建（产生未注册共享 chunk，除非接受改动产物契约并包装所有 chunk、注入 `deps`）；`codeSplitting: false` / `inlineDynamicImports: true` 在多入口下会被 Vite/Rolldown 拒绝（实测报错，§2.1）；主包动态 `import()` 拆包则需要移植 DSH 的 `asyncChunkRequirePlugin`（把生成的 `Promise.resolve().then(() => require("./client.<name>.js"))` 改成 `require.async` 并加 `{ deps }`），且同样产生共享 chunk，复杂度更高（§2.2）。

## 1. 宿主契约（已验证事实）

以下宿主路径均相对 `.vendor/deepseek-harness/`，版本为 0.3.0-rc.3。

### 1.1 `window.__ModuleLoader__.load` 的注册字段

注册类型是 `DshClientModuleManifest`（`packages/util/package-manifest/src/client-module.ts:49-70`，`packages/client/modules/src/client/manifest.ts:428` 直接别名 `ClientBundleRegistration`）：

| 字段 | 类型/含义（来源） | 宿主行为与约束（来源） |
|---|---|---|
| `id` | string，包 id（`client-module.ts:50`） | 注册以 `ownerId = id` 查 `graphRows` 决定 isolation/rev（`packages/client/modules/src/client/system.ts:252-275`）；chunk 的内部记录 id 是 `${ownerId}/${fileName}`（同文件 `:90-93`）。同 id 的重复注册直接抛 `duplicate factory registration`（`:262-265`）。 |
| `chunk?` | string，包内 chunk 文件名（`client-module.ts:51`） | 若存在必须匹配 `CLIENT_CHUNK_FILE`（`system.ts:254-256`）；此时注册 id 变为 `ownerId/chunk`（`:257`），且 chunk 注册**不能**带 `provides`（`:266`、`:295-299`）。入口注册省略 `chunk`。 |
| `deps?` | `./client.<name>.js` 字符串数组（`client-module.ts:52-57`） | 注册时校验每项均为包内 chunk 说明符，否则抛错（`system.ts:70-76`、`:259`）；入口到达时先到达其注册 `deps` 里的 chunk（`:339-345`）；chunk 到达时递归到达其注册 `deps`（`:590-600`）。宿主类型注释明确：这些是 factory 或 `provides` 函数**同步 require** 的 chunk（`client-module.ts:52-56`）。 |
| `factory` | `(require: ClientBundleRequire) => Record<string, unknown>`（`client-module.ts:46`） | 注册时不执行，首次 import/同步 require 才物化并缓存 exports；循环 require 直接抛错（`system.ts:457-481`；`manifest.ts:9-15`）。 |
| `meta?` | `() => ClientModuleMeta`（`client-module.ts:3-21`、`:58-59`） | 物化时原样存进 module record 的 `meta`，供渲染器按需求值 stylesheet 描述符（`system.ts:457-481`；`packages/client/modules/README.md:85`）。本仓不通过宿主 stylesheet meta 交样式（样式由主包 JS 注入，见 §2.5），可省略。 |
| `provides?` | `Record<string, ClientModuleFactory>`（`client-module.ts:60-69`） | 只有 `immediately: true` 的 boot graph row 的**入口注册**能带，chunk 注册禁止；同一个模块 id 被多个提供者占用会抛错；被提供模块用提供包的 `require` 物化（`system.ts:277-310`）。DSH 里仅 `ui-react` 使用（`packages/client/ui-react/tsdown.config.ts:4-10`；`client/modules/README.md:92`）。本仓与它无关。 |

`window.__ModuleLoader__.load` 是页面 head 安装的注册门面：`ClientModuleSystem` 构造前注册进队列，构造后切成 live 注册（`manifest.ts:450-460`、`system.ts:197-211`）。所以每份产物脚本执行时必须恰好注册一次。DSH 自己的 tsdown 预设输出同样的形状：`banner` 写 `window.__ModuleLoader__.load({ id, chunk?, deps?, factory: (require) => {`，`intro` 写 `var module = { exports: {} }; var exports = module.exports;`，`footer` 写 `return module.exports; ... });`（`packages/client/tsdown.client.ts:1512-1533`）。

### 1.2 chunk 文件名与 URL 规则

- 唯一文件名规则：`export const CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/`（`packages/client/modules/src/chunks.ts:14`）。`client.js` 本身不匹配该规则，因此入口是「无 `chunk` 字段的注册」，三个 chunk 注册必须写精确文件名（`client.editor.js`、`client.list.js`、`client.registry.js`）。
- chunk 请求 URL 由 owner 行的 combo URL 推出：`chunkUrl` 只接受资源段恰为 `<id>/client.js` 的 `/plugins/??...&rev=...` 形式，返回 `/plugins/<id>/<fileName>?rev=<rev>`（`system.ts:95-108`；`index.ts:289-321`）。
- 宿主 chunk 路由按精确当前 revision 匹配 `/plugins/<id>/<fileName>?rev=<rev>`；启动时不扫描兄弟 chunk，只有被请求时才读脚本（`index.ts:1211-1262`；`client/modules/README.md:123`）。`client.node.js` 与 `client.node.*` 被明确排除（`index.ts:1227`）。
- 包入口路径来自 `package.json` 的 `exports["./client"]`（本仓 `package.json:30`）与 `files` 中的 `lib`（`package.json:34-39`）；宿主从 `lib/client.js` 的目录读取同级 chunk 与 `.map`（`index.ts:1239`、`:383-391`）。所以四份脚本与它们的四份 `.map` 都必须落在 `lib/` 同一目录。

### 1.3 `require` / `require.async` / `deps` 的解析规则

factory 收到的 `require` 是函数兼命名空间（`ClientBundleRequire`：`client-module.ts:24-34`；实现：`system.ts:488-531`）：

- **同步 `require(spec)`**
  - `spec` 以 `./` 开头：只解析**本包已注册**的 chunk 说明符（`./client.<name>.js`，经 `chunkFileOf` 校验，`system.ts:57-61`）。已注册则物化并返回 exports（`:623-631`）；否则抛 `required chunk ... before it was registered`；对象不是合法 chunk 名则抛 `invalid relative chunk request`（`:625`）。
  - 非相对：按模块表解析；`<id>/client` 与 `<id>` 归一（`stripClientSuffix`，`manifest.ts:283-285`；`resolveModuleId`，`system.ts:240-246`）；已物化/已注册/provided 则返回 exports，否则抛 `require("...") missed the module table`。同步 require **不会**触发包或 chunk 下载（`system.ts:493-503`）。
- **异步 `require.async(spec, options?)`**（`system.ts:516-530`；类型 `client-module.ts:28-43`）
  - 非相对：`this.import(spec)` 按 boot graph 行到达（`system.ts:633-649`）；`options` 对非相对请求被忽略（`client-module.ts:28-30`）。
  - 相对：必须匹配 `./client.<name>.js`，否则抛 `invalid relative chunk request`；然后 `importChunk(ownerId, fileName, preload)`：并行发起请求的 chunk 到达与 `options.deps` 提示的到达，等待全部结束后物化并返回 exports（`system.ts:522-530`、`:540-560`）。chunk 到达会先下载并检查注册，再递归到达其注册 `deps`（`:569-601`）。
- **`require.asset(reference)`**：委托 `resolveAsset`（`system.ts:515`）；本仓当前产物未使用。

**注册 `deps` 与 `require.async` 的 `{ deps }` 是两件事**：前者是「到达并注册完成」的保证（入口/ chunk 到达时由加载器递归预取并等待，`system.ts:339-345`、`:590-600`；类型文档 `client-module.ts:52-56`），后者只是并行预取提示（`client-module.ts:37-43`；`system.ts:540-559` 注释：「requested chunk's registration deps still decide what must arrive before it runs」）。所以如果产物里出现 `require("./client.<name>.js")` 的同步 chunk 依赖，必须在该注册的 `deps` 里列出，否则 factory 执行时同步 require 会抛错；本仓「四份各自独立、互不 require」的方案生成不出这种依赖，可以省略 `deps`，三个动态 chunk 由主包里的 `require.async("./client.<name>.js")` 按需到达。

### 1.4 宿主供应的平台 external 与本仓四份产物的外部 require

**平台模块清单（0.3.0-rc.3）**：`PLATFORM_MODULES` 的全部 11 项（`packages/client/web/src/platform.ts:13-20`）：

`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`zod`、`@tanstack/react-virtual`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-dockkit`。

`PRELOADED_CLIENT_EXTERNALS` 为空（`platform.ts:30-31`）。这些标识的供应方分为：shell 静态 seed 直接提供 `@deepseek-ai/cordis`、`zod`、`@deepseek-ai/dsh-client-store`（`packages/client/web/src/seed.ts:30-36`）；`@deepseek-ai/dsh-client-ui-react` 的入口注册通过 `provides` 提供 `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@tanstack/react-virtual`（`packages/client/ui-react/tsdown.config.ts:4-10`）；`ui-slots` / `ui-primitives` / `ui-dockkit` 是各自的 `immediately: true` 动态行（`platform.ts:8-11` 的说明）。

**zustand 不在平台清单里**：DSH 自己的客户端预设将「不在本包请求集里的第三方依赖」全部内联，注释直接把 zustand/immer 当作内联依赖例子（`packages/client/tsdown.client.ts:1363-1371`、`:1384-1399`）；vendor 里 zustand 只被 `packages/client/store` 依赖并导入（`packages/client/store/package.json:30`、`packages/client/store/src/client/index.ts:10-11`），而 store 自身是 shell 静态 seed 的一个提供模块（`packages/client/web/src/seed.ts:30-36`），不暴露名为 `zustand` 的模块 id。本仓的 `package.json:153-155` 虽然声明了 `zustand ~4.5.7`，但 `src/client` / `src/dsh/client` 源码没有任何 zustand import（实测 grep），当前构建只应 external `react` 与 `react/jsx-runtime`。若未来想在客户端 `require("zustand")`，宿主模块表不会回答（既非 `PLATFORM_MODULES`，也不是可由 `dsh.client.external` 解析到的动态包行——`parseDshClient` 只认 `platform/inject/external/immediately`，见 `manifest.ts:238-258`；`dsh.client.external` 也只能请求宿主图里的行，见 `tsdown.client.ts:655-673`），必须继续把它打进产物。

本仓 `dsh.client` 只声明 `platform: "web"` 与 `inject: [locale, ui-settings, ui-slots]`（`package.json:55-66`），没有 `external`；`inject` 是包图行到达 / Cordis 组合边（`manifest.ts:116-117`；`system.ts:427-436`），不是模块 external 请求。基线 `PLATFORM_MODULES` 不需要在 `external` 中重复声明（`tsdown.client.ts:667-673`）。

**本仓四份产物的外部 require 形状**（现有守卫由源码 JSX 节点数推出：`test/client-build.test.ts:46-57`、`:203-208`、`:246`、`:270`；JSX 口径见 `tsconfig.json:17`、`docs/client/README.md:11`、`:20-24`）：

| 产物 | 去重后的外部 require | 说明 |
|---|---|---|
| `lib/client.js` | `react`、`react/jsx-runtime` | 主壳含 TSX（`src/client/features/page.tsx` 等），需要 automatic JSX 运行时 |
| `lib/client.editor.js` | （无） | 纯 DOM + CodeMirror，无 React/JSX；规则要求 react-free（`test/client-build.test.ts:223-230`） |
| `lib/client.list.js` | `react`、`react/jsx-runtime` | TanStack Table 列表；TSX 已成一等源码 |
| `lib/client.registry.js` | `react`、`react/jsx-runtime` | registry 两页；TSX |

宿主提供的 `react` 模块本身是 `ui-react` 的 provide chunk（源码 `src/client/react.ts` 里 `import * as React from 'react'; export default React`）；Vite/Rolldown 的 CJS 输出会用自身的 `__toESM` 互操作帮助函数处理外部 require，本文实测其与「带 default + 具名导出的 React 命名空间」形状兼容（§2.6），DSH 自己的客户端预设同样走 Rolldown CJS（`tsdown.client.ts:1349`、`:1525-1533`），互操作口径一致。

## 2. Vite 侧可行路径与实测

### 2.1 构建形态：单配置多入口 vs 分入口构建

**Vite/Rolldown 事实**：Vite 8.3.4 底层使用 Rolldown 1.2.14（`node_modules/vite/package.json:3,62`；`node_modules/.pnpm/rolldown@1.2.14/node_modules/rolldown/package.json:3`）。`build.rolldownOptions` 是配置底层选项的入口（[Vite 构建文档](https://vite.dev/guide/build)；类型 `node_modules/vite/dist/node/index.d.ts:2912`，`rollupOptions` 是兼容别名）。库模式 `build.lib` 支持对象形式多入口（[Library Mode](https://vite.dev/guide/build#library-mode)）；多入口默认格式是 `es` + `cjs`，单入口默认 `es` + `umd`（Vite 实现 `node_modules/vite/dist/node/chunks/node.js:34776-34784`）；lib 模式固定 `preserveEntrySignatures: "strict"`（`node.js:34591`）、默认 `chunkFileNames: "[name]-[hash].<ext>"`（`node.js:34645`）、`codeSplitting` 默认在非 umd/iife 下开启（`node.js:34647`）。`build.sourcemap` 是 Vite 支持的源映射开关（`node_modules/vite/dist/node/index.d.ts:2882`）；在 output 上写 `sourcemap` 会被忽略并告警（`node.js:34629`）。

**实测 1（一次 `build()` 四入口）**：配置为 `configFile:false; root=worktree; build.lib.entry={client,editor,list,registry}; build.lib.formats:['cjs'];` `rolldownOptions.external:['react','react/jsx-runtime']`；`rolldownOptions.output` 指定 `entryFileNames` 映射四个固定文件名、`chunkFileNames:'client.[name].js'`、`exports:'named'`；`minify:false`、`sourcemap:true`；未加包装/CSS 插件。构建约 0.29s，输出：

| 文件 | isEntry | imports |
|---|---|---|
| `client.js` | 是 | `client.diagnostic-text.js`、`react`、`react/jsx-runtime` |
| `client.editor.js` | 是 | （空） |
| `client.list.js` | 是 | `client.control.js`、`react`、`react/jsx-runtime` |
| `client.registry.js` | 是 | `client.control.js`、`client.diagnostic-text.js`、`react`、`react/jsx-runtime` |
| `client.control.js` | 否（共享模块 chunk，22 modules） | （空） |
| `client.diagnostic-text.js` | 否（共享模块 chunk，2 modules） | （空） |
| `dsh-agent-atelier.css` | asset | 未拦截 CSS 时被抽出 |

结论：两个共享 chunk 只是普通 CJS 模块，**没有** `window.__ModuleLoader__.load` 注册。按 §1.3 的加载规则，主包和 list/registry 产物里生成的 `require("./client.diagnostic-text.js")` / `require("./client.control.js")` 会因同名 chunk 未注册而在 factory 物化时抛错；要让它可加载，必须①给每个共享 chunk 文件包上注册 wrapper（带 `chunk` 字段），②在每个注册里按 `chunk.imports` 注入 `deps`。Vite/Rolldown 的 `output.banner` 回调能拿到 `fileName`、`name`、`imports`、`dynamicImports`、`facadeModuleId`（本文另跑小 fixture 验证），DSH 自己的预设正是靠 `banner` 按 `chunk.imports` 生成 `deps`（`tsdown.client.ts:1512-1527`）。这会改变当前「三个 chunk 各自封口、主壳轻量、不出现额外发布文件」的契约（`docs/client/README.md:20-24`；`test/client-build.test.ts:186-190`、`:250-257`、`:282-285`），且 `evaluateAgentQuery` 等共享代码会被拿出来放进新的发布文件；不是等价迁移。

**实测 2（在多入口下关闭拆分不可行）**：同配置加 `output.codeSplitting: false` 报：

```
[INVALID_OPTION] Invalid value "false" for option "output.codeSplitting" - multiple inputs are not supported when "output.codeSplitting" is false.
```

加 `output.inlineDynamicImports: true` 先输出 `WARN inlineDynamicImports option is deprecated, please use codeSplitting: false instead.`，随后同样报上述错误。Rolldown 1.2.14 类型文档也写明 `inlineDynamicImports` 已废弃、仅单输入可用，且 `codeSplitting:false` 是等价写法（`node_modules/.pnpm/rolldown@1.2.14/node_modules/rolldown/dist/shared/define-config-BLptERXo.d.mts:784-793`、`:849-881`）。单入口下 `codeSplitting:false` 可构建，但会把动态 import 全部内联，失去懒加载。另：多入口若用 umd/iife，Vite 直接报错不支持（`node_modules/vite/dist/node/chunks/node.js:34779`）。

**实测 3（四个单入口分别 `build()`）**：同一个配置函数按四个 entry 依次调用 `build()`（每份 `lib.entry = { [key]: entry }`、`formats:['cjs']`、`external` 同上；`output` 加 `banner/intro/footer`、`sourcemapPathTransform`；`build` 加 `outDir: 'lib'` 等价目录、`emptyOutDir:false`、`target:'es2022'`、`minify:false`、`sourcemap:true`；插件为 chunk-loader 替换与 CSS 内联，见 §2.5；`define` 见下）。构建目录只有 8 个文件：`client.js`、`client.editor.js`、`client.list.js`、`client.registry.js` 及各自 `.map`，没有共享 chunk、没有 CSS asset。四份产物的 `imports`：主/列表/registry 只含 `react`、`react/jsx-runtime`，编辑器为空；四份注册键与 factory 导出经 VM 实测正确（§2.6）；四次构建合计约 0.37–0.73s（多次运行，本机热启动）。→ **推荐此形态**：一次配置、四次单入口调用，保留现有「四份各自独立、chunk 自包含」的产物形状与懒加载。

### 2.2 主包动态 `import()` 拆包（实测，备选路径）

本文另用插件把 `src/dsh/client/chunk-loader.ts` 换成对三个 chunk 入口的绝对路径 `import(...)`，只构建主入口（lib cjs，external 同上）。实测输出同样是主入口 + 动态入口 `client.editor.js` / `client.list.js` / `client.registry.js`，但因入口共享模块又自动拆出共享 chunk `client.control.js` / `client.diagnostic-text.js`（主入口静态 import 了后者）。CJS 输出里动态 import 的表达式是：

```js
return Promise.resolve().then(() => require("./client.editor.js"));
```

DSH 自己的客户端预设由 Rolldown 生成同样的表达式，并用 `asyncChunkRequirePlugin` 的正则 `Promise\.resolve\(\)\.then\(\(\)\s*=>\s*require\((['"])...\1\)\)` 把它改写成 `require.async('./client.<name>.js'[, { deps: ... }])`（`tsdown.client.ts:853-888`，正则 `:871-874`，预取提示 `:879-882`），同时处理入口同步 require 的 chunk 合并（`:889-923`）。因此动态 import 路线必须自己实现/移植这个 `renderChunk` 改写，否则浏览器里执行的是同步 `require`，按 §1.3 会因未注册而抛错；此外仍要给共享 chunk 注册、注入 `deps`、让主入口的静态共享依赖先到达。动态 chunk 的默认命名来自模块/目录名（本文得到 `editor/list/registry/control/diagnostic-text`，不是配置显式指定），未经守卫不能假定稳定。本文**没有**把整条动态改写链在 Vite 原型里端到端跑通；只验证了 Vite 生成表达式与 DSH 正则一致，以及分入口方案不需要它。→ 不建议作为当前默认；若未来改回源码里的动态 import，可按 DSH 插件移植。

### 2.3 CJS factory 注册：banner / intro / footer

Vite 8 lib CJS 产物直接使用顶层 `exports` / `module` 语义，首行形如 `Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });`。注册包装**不需要后处理**，直接放在 `build.rolldownOptions.output`：

- `banner`：开启 `window.__ModuleLoader__.load({ id: "dsh-agent-atelier", [chunk: "client.<name>.js", ] factory: (require) => {`
- `intro`：`var module = { exports: {} }; var exports = module.exports;`
- `footer`：`return module.exports; } });`
- `exports: 'named'`（显式指定；Vite lib 默认 `exports: "auto"`，见 Vite 源码 `node_modules/vite/dist/node/chunks/node.js:34639`）

这与 DSH 自己预设的结构相同（`tsdown.client.ts:1525-1533`）；DSH 的 footer 还带 `styleMarker` 槽位供宿主 meta stylesheet 使用，本仓样式走 JS 注入，不用那个 marker。主入口 `banner` 不带 `chunk`；三个 chunk 的 `banner` 带各自精确的 `chunk` 文件名。实测输出结构（banner 虽以单行字符串传入，Vite/Oxc 代码生成把它重排成了多行缩进）：

```js
window.__ModuleLoader__.load({
	id: "dsh-agent-atelier",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		// ... bundle ...
		return module.exports;
	}
});
//# sourceMappingURL=client.js.map
```

（以上为 `client.js` 头部；chunk 的 banner 多 `chunk: "client.<name>.js",` 一行，最终以实际构建为准。）注意：输出会被格式化成多行/带 tab，现有守卫里 `window.__ModuleLoader__.load({ id: "dsh-agent-atelier"` 与 `factory: (require) => {` 的整段字面量断言会因此失效，应改为 VM 重放注册对象（§4）。Vite 在 `footer` 之后追加 `//# sourceMappingURL=<file>.map`（实测）；宿主 `prepareSource` 会剥掉并追加自己的 trailer（§2.4）。`build.sourcemap: 'hidden'` 也可（不写 trailer，但 map 文件仍在）；不要用 `'inline'`（宿主只读 `<clientPath>.map`，见 §2.4；此点为对宿主代码的推断）。

### 2.4 源映射：flat v3、包装偏移、sources 重定位、chunk 对齐

**产出的 map 形状（实测）**：`build.sourcemap: true` + `rolldownOptions.output.sourcemapExcludeSources: false`（Rolldown 默认 false，但建议显式；类型文档 `define-config-BLptERXo.d.mts:537-546`）时，四份 `lib/*.js.map` 都是 **flat Source Map v3**：顶层字段 `version`、`file`、`names`、`sources`、`sourcesContent`、`mappings`（部分还带 `ignoreList`），**没有 `sections`**，`sourcesContent.length === sources.length`，`file` 等于产物文件名。实测四份 map 的 sources 例子：

| map | sources 数 | 样例 sources（经过本文 transform 后） |
|---|---|---|
| `client.js.map` | 31 | `/src/control/client-errors.ts`、`/src/control/preview.ts` |
| `client.list.js.map` | 60 | `/node_modules/.pnpm/@tanstack+react-table@.../FlexRender.js` 等 |
| `client.registry.js.map` | 26 | `/src/yaml/lines.ts`、`/src/control/client-errors.ts` 等；另有虚拟源 `/__vite-browser-external` |
| `client.editor.js.map` | 27 | `/node_modules/.pnpm/@codemirror+state@.../dist/index.js` 等 |

（`/__vite-browser-external` 来自 Vite 对树摇掉的 Node 内建引用所建的虚拟模块；最终 JS 里没有它的引用，见 §5。所有 sources 均通过 `new URL(s, 'http://dsh.invalid')` 校验。）

**宿主如何读取 authored map**：宿主只在 map GET 时读 `<clientPath>.map`（`index.ts:383-391`），要求它是 regular v3：`version === 3`、`sources` 为字符串数组、`names` 为字符串数组、`mappings` 为字符串（`index.ts:382-405`）。然后 `comboSectionMap` 把这份 map 展开成宿主 indexed map 的一个 section：重定位 sources、删除 `sourceRoot`，保留其他字段（`index.ts:414-429`）。如果 authored map 不可读/不合法，私有包装器 warn 后返回 undefined，宿主退回 identity section（`index.ts:1067-1074`；`client/modules/README.md:123` 也说明每个 combo/chunk map 都是 indexed v3，优先用 authored section，否则 identity）。**结论**：`lib/client.js.map` 与 `lib/client.<name>.js.map` 必须是 flat v3；如果 authored map 误写成只有 `sections` 的 indexed map，`sources` 不是数组，校验不通过，调试会退化为「生成文件内容」的 identity section（由上述代码路径推出，本文未用 indexed map 做失败注入，但代码路径直接）。Vite 产出天然 flat，满足要求。

**sources 取什么值才能经 `comboSectionMap` 重定位后仍可读**：重定位的基准是 `new URL('/plugins/' + resource.id + '/client.js.map', 'http://dsh.invalid')`（`index.ts:415-421`），用 `sourceRoot + separator + source` 解析；同源结果取 pathname/search/hash，跨源保留 href（`:419-425`）。对无 scope 的包 id `dsh-agent-atelier`，base 目录是 `/plugins/dsh-agent-atelier/`：

| authored `sources` 值 | `comboSectionMap` 后 | 评价 |
|---|---|---|
| `/src/control/preview.ts` | `/src/control/preview.ts` | 推荐：与包 id 的路径段数无关，无碰撞 |
| `../src/control/preview.ts`（`lib/` 下 Vite 默认相对路径） | `/plugins/src/control/preview.ts` | 多个无 scope 包会撞到同一虚拟路径 |
| `src/control/preview.ts` | `/plugins/dsh-agent-atelier/src/control/preview.ts` | 指向包内虚拟路径，不统一 |
| `../../../packages/client/x/src/a.ts` | `/packages/client/x/src/a.ts` | DSH 自己的 scoped 包（`/plugins/@deepseek-ai/x/` 深 3 段）的约定，见 `tsdown.client.ts:137-143` |

（表的计算规则来自上述 `new URL` 代码；vendor 测试也断言 `sources:["src/changed.tsx"]` 会重定位成 `/plugins/@fixture/source-map/src/changed.tsx`，见 `packages/client/modules/tests/node-half.client.spec.ts` 的 source map 用例。）

**建议实现**：`sourcemapPathTransform(source, mapPath)`（Rolldown 回调签名 `(source, sourcemapPath) => string`，类型文档 `define-config-BLptERXo.d.mts:520-536`）把相对 `source` 先按 `dirname(mapPath)` 解析成物理路径；位于仓库根内的返回 `'/' + posix(relative(ROOT, physical))`（即 `/src/...`、`/node_modules/...`），位于根外（pnpm store 实路径）按 `/node_modules/<后缀>` 归一，其他非相对/虚拟源原样返回。不要设 `sourceRoot`（宿主会把它合并后删除，`index.ts:426-428`）。保留 `sourcesContent` 很重要：`/src/...` 不是 HTTP 路由，浏览器调试器靠内嵌源码显示内容；DSH 自己的预设注释也说明 `/packages/...` 只镜像目录、靠 `sourcesContent` 保持可用（`tsdown.client.ts:1504-1511`）。本文实测这套变换后四份 map 的 sources 全部是 `/src/...` 或 `/node_modules/...`（另含上述虚拟源），经宿主 `comboSectionMap` 逻辑模拟后全部为合法 pathname、无一抛错，`sourcesContent` 完整保留。

**包装/拼接行如何计入偏移**：

1. **构建期包装（已验证，自动计入）**：Vite/Rolldown 生成 map 时已把 `banner/intro/footer` 的行计入。本文用 Node 24 内置 `node:module` 的 `SourceMap` 对四份最终产物解码，锚点结果如下（生成行/原始行均为 1-based；原始行就是源码里对应 `export function ...` 所在行）：

   | 产物 | 锚点文本 | 生成行 | 原始位置 |
   |---|---|---|---|
   | `client.js` | `function previewViewOf` | 53 | `/src/control/preview.ts:40` |
   | `client.js` | `function apply(` | 4757 | `/src/dsh/client/index.ts:130` |
   | `client.list.js` | `function AgentListView` | 4095 | `/src/client/chunks/list/index.tsx:95` |
   | `client.registry.js` | `function ModelRegistryView` | 3130 | `/src/client/chunks/registry/model-links.tsx:640` |
   | `client.editor.js` | `function createDocumentEditor` | 31406 | `/src/client/chunks/editor/index.ts:250` |

   也就是说，banner 首行、intro/footer 行都在映射里得到了正确偏移，无需手工加 `;`。**不要**在 map 生成后再往前面插行；若必须做这种后置拼接（例如把入口同步 require 的 chunk 合并到 `client.js` 前面，DSH 预设 `generateBundle` 的做法），必须把插入行数对应的 `;` 前缀同时加到 `mappings` 和 map asset 上（`tsdown.client.ts:905-918` 的 `shift = ';'.repeat(prefix.split('\n').length - 1)` 是现成先例）。

2. **宿主期拼接（由宿主计算，不要在 authored map 里预算）**：`prepareSource` 剥掉末尾 `//# sourceMappingURL=...`（regex `SOURCE_MAP_TRAILER`，`index.ts:217`、`:366-374`）并确保末尾有 `\n`（`:370`）；`buildComboScript` 对每份资源追加 `;\n` 再串联（`:468-472`）；`buildComboSourceMap` 用 `newlineCount(prepared.source + ';\n')` 累加每个 section 的 offset（`:475-498`），并对该资源调用 `comboSectionMap`。因此 authored map 只需精确映射自己的 `lib/<artifact>` 字节（含 wrapper、不含 trailer）；组合 offset 由宿主加。本文用合成组合（前置一份无 map 的 2 行 bundle + 本文 `client.js`）模拟：sections offset 为 `[{line:0},{line:3}]`，第二份 section 的 map 在本地行上仍命中 `/src/control/preview.ts:40`；同时用 Node 内置 `SourceMap` 验证了单 section indexed 组合可被消费。

**chunk 文件与 `lib/client.<name>.js.map` 的对齐**：宿主 chunk 路由（`index.ts:1211-1262`）要求 chunk 脚本 URL `/plugins/<id>/<fileName>?rev=<rev>`；脚本响应 = `buildComboScript([resource], chunkMapReference(fileName, rev))`，其中 `chunkMapReference` 是裸文件名 `<fileName>.map?rev=<rev>`（`index.ts:319-321`、`:1256-1259`），解析为相对脚本目录的 map URL；map 响应 = `buildComboSourceMap([resource], readSourceMap, fileName)`（`index.ts:1251-1255`），即把 authored `lib/<fileName>.map` 作为**唯一 section（offset 0）**的 indexed map，`file` 字段为 `<fileName>`。所以 chunk map 必须与最终 `lib/client.<name>.js` 字节行号对齐（含 wrapper、不含 trailer），文件就放在脚本旁边。本文模拟 `buildComboSourceMap([editor])` 得到 `file: client.editor.js`、sources 含 `/src/client/chunks/editor/index.ts`，且 `client.editor.js` 本地 map 把 `createDocumentEditor` 映射到原始第 250 行——对齐成立。

### 2.5 现有脚本特殊处理的等价迁移

| 现有实现（路径:行） | 迁移到 Vite 的做法 | 实测/依据 |
|---|---|---|
| `scripts/build-client.mjs:29-47` 逐文件 `ts.transpileModule` 成 CJS；相对 require 重写 `scripts/build-client.mjs:81-92`；手工本地模块表与 `localRequire` `scripts/build-client.mjs:116-180` | 删除本地注册表与 relative require 重写；由 Vite/Oxc/Rolldown 直接解析 `.ts`/`.tsx` 相对导入并内联模块。源码图只保留实际可达模块（不再手工维护 `control/*` 额外文件列表，`scripts/build-client.mjs:117-124`），减少漂移 | 实测四入口构建成功解析全部 TS/TSX 与相对导入；输出不再有 `localRequire` / `localModules` / `localFactories` 字符串 |
| `scripts/build-client.mjs:53-79` 把 CSS 编成「加载即注入」模块（样式标记 `dsh-agent-atelier#page`，幂等 `ensure()`，导出 `ensure`） | 用 Vite 插件拦截本仓源码的 `.css` 导入：`resolveId` 把源文件映射为**不以 `.css` 结尾**的虚拟 id（例如 `\0atelier-style:<去后缀路径>`），`load` 返回与现有 `cssModule` 等价的 ESM（`cssText`、`styleMarker`、`ensure()` 并立即调用、`export { ensure }`）。不要走 Vite 默认 CSS 处理，否则 lib 模式会抽出 `dsh-agent-atelier.css` 且 `pageStyles.ensure` 变成 `undefined` | 未拦截时实测 Vite 输出 `dsh-agent-atelier.css` asset，并告警 `Import ensure will always be undefined because there is no matching export in .../styles.css`（构建仍成功、样式静默失效）；改成虚拟 id 不以 `.css` 结尾后，干净输出只有 8 个 JS/map 文件，且 `client.js` 含 `dsh-agent-atelier#page` 标记。若虚拟 id 仍以 `.css` 结尾，Vite 内部 `vite:css` 的 filter 仍会介入（实测到同一告警） |
| `scripts/build-client.mjs:137-145` 构建时把 `dsh/chunk-loader.ts` 替换成 `localRequire.async('./client.<name>.js')`，并在 wrapper 里转发 `localRequire.async = require.async`（`:174`） | Vite 插件按模块 id 匹配 `src/dsh/client/chunk-loader.ts`，`load` 返回 ESM 函数：`export function loadEditorChunk() { return require.async("./client.editor.js"); }` 等（同理 list/registry）。宿主 factory 参数 `require` 本身已带 `.async`（§1.3），不需要再转一层 `localRequire` | 实测输出 CJS 里保留 `return require.async("./client.editor.js")`（三处齐全），且它位于 factory 的 `require` 参数作用域内；源码里的未构建 stub 错误文本 `chunk loading is only available inside the built client bundle` 不再出现在产物中 |
| `scripts/build-chunks.mjs:59-72` 编辑器 chunk 走 IIFE + `globalName: 'AgentAtelierEditor'`（react-free）；list/registry 走 CJS + `react` external | 四份统一走 Vite lib `format:'cjs'` + 同一套 banner/intro/footer。编辑器无任何外部 import，输出无 `require`，exports 里有 `createDocumentEditor`；IIFE 全局名与「返回全局变量」wrapper 不再需要 | 实测编辑器产物 `imports: []`、外部 require 集合为空、factory 导出 `createDocumentEditor`；当前测试的 `externalRequires(editor) === []` 与 react-free 断言仍成立 |
| `scripts/chunk-build.mjs:26-50`：`vite build` + `esbuild: esbuildJsx` + `define: {'process.env.NODE_ENV': '"production"', ...}` + `lib` 单格式 + `rollupOptions.output.exports:'named'` | 用 Vite 8 的 `rolldownOptions`（`rollupOptions` 已弃用别名）。JSX 生产构建默认 automatic runtime（Vite/Oxc 默认 `development: !isProduction`，见 Vite `node_modules/vite/dist/node/chunks/node.js:37773-37777` 附近的 `oxc.jsx` 解析；亦实测）：默认与显式 `oxc: { jsx: { runtime: 'automatic', importSource: 'react', development: false } }` 都只生成 `require("react/jsx-runtime")`。保留 `define`（Vite 库模式不会自动替换 `process.env.*`，见 [Vite 文档](https://vite.dev/guide/build#library-mode) 的环境变量说明）；`rolldownOptions.external = REACT_EXTERNALS`；`output.exports:'named'` | 实测显式 Oxc JSX 与默认构建的 TSX 探针输出均只有 `require("react/jsx-runtime")`、无内联 React 元素工厂；主/列表/registry 产物外部 require 集合正确；`process.env.NODE_ENV` 在产物中为零（编辑器里 CodeMirror 的 `typeof process != "undefined" && process.env && /\bparse\b/.test(process.env.LOG)` 是带保护的第三方代码，非 NODE_ENV） |
| `package.json:41`：`tsc -p tsconfig.build.json && node scripts/build-client.mjs && node scripts/build-chunks.mjs` | 保留前面的 host `tsc`；客户端改成新的 Vite 构建脚本（共享一份配置函数，依次构建四个入口）。`outDir:'lib'` 且 `emptyOutDir:false`（`lib/` 里还有 tsc 主机产物，不能清空）；构建前清理已知目标旧文件可选。构建结束后显式 touch `lib/client.js`（建议，见 §5） | `tsconfig.build.json` 与 host 产物位置沿用现状；本文原型用单独临时目录验证了四入口输出形状，未改仓库构建脚本 |

**其他必须保留的既有口径**：`REACT_EXTERNALS = ['react','react/jsx-runtime']` 是矩阵守卫与构建共同的唯一 external 来源（`scripts/jsx-runtime.mjs:29`；`scripts/checklist/matrix.mjs:11`、`:55`、`:87-88`）；矩阵仍然禁止 client 主壳 / dsh-client 层引第三方或宿主包、禁止 chunk 引宿主包、允许 chunk 子层打包第三方（`scripts/checklist/matrix.mjs:84-88`、`:204-212`）。Vite 构建不替代矩阵守卫；产物守卫继续校验外部 require 集合（§4）。

### 2.6 原型结果摘要（实测）

四个单入口构建产物在只放行 `react` + `react/jsx-runtime` 的 fake `require` 下，把注册对象从 `window.__ModuleLoader__.load` 捕获后执行 factory：

| 产物 | 注册键 | factory 导出键 | factory 实际请求的 specifier（去重） |
|---|---|---|---|
| `client.js` | `id`, `factory` | `AgentControlIcon`, `AgentControlPage`, `apply`, `inject` | `react`, `react/jsx-runtime` |
| `client.editor.js` | `id`, `chunk`, `factory` | `createDocumentEditor` | （无） |
| `client.list.js` | `id`, `chunk`, `factory` | `AgentListView` | `react`, `react/jsx-runtime` |
| `client.registry.js` | `id`, `chunk`, `factory` | `ModelRegistryView`, `PromptRegistryView` | `react`, `react/jsx-runtime` |

主产物包含样式标记 `dsh-agent-atelier#page`（CSS 内联插件的 `ensure` 模块）；registry chunk 还用 `react-dom/server` 渲染出了 `<section class="models-page" data-registry-view="models" ...>`，说明生成代码与宿主式 React 互操作在服务端可执行。四个产物均无 `localRequire`、无未构建 chunk-loader stub 错误文本、无 `require("node:...")`、无 `__vite-browser-external` 运行时引用；`client.js` 不含 `@codemirror`/`@tanstack`，`client.list.js` 含 `@tanstack`，`client.editor.js` 含 `@codemirror`，`client.registry.js` 两者都不含。**未做**：真实 DSH Web 启动 / 真实浏览器 DevTools 检查（见 §6）。


## 3. 懒加载与共享边界的保持

- 当前源码里 `src/dsh/client/chunk-loader.ts:1-27` 的三个 `load*Chunk` 是 stub（未构建调用抛 `chunk loading is only available inside the built client bundle`）；主壳通过 `src/client/features/page.tsx:37`、`src/client/ui-react/editor-mount.tsx:17`、`src/client/ui-react/registry-mount.tsx:15` 调用它们。现有构建脚本替换这个模块（`scripts/build-client.mjs:137-145`），三个 chunk 入口是独立构建的 `src/client/chunks/editor/index.ts`、`.../list/index.tsx`、`.../registry/index.tsx`（`scripts/build-chunks.mjs:59-96`；`docs/client/README.md:38`）。
- **Vite 方案不需要动态 import 就能保留按需加载**：主包构建时 chunk-loader 被插件替换成三句 `require.async('./client.<name>.js')`（字符串），Vite 入口图因此**不会**把三个 chunk 源码拉进主包；chunk 各自作为独立单入口构建。运行时用户触发懒加载，宿主 `require.async` 按 §1.3 的 chunk URL 下载并注册对应脚本，再返回其 exports；这不需要 Vite 知道 chunk 间依赖，只要文件名与注册的 `chunk` 字段一致。
- **共享边界**：主包与三个 chunk 的源码只通过 `src/dsh/client/chunk-contracts.ts`（type-only）及 `control` 公共入口共享类型/实现；类型导入在 `verbatimModuleSyntax` 下被擦除，Vite 入口图互不引用。分入口构建下，四份产物彼此没有 runtime import（§2.1 实测：主/列表/registry 只 import 外部 React 运行时，编辑器无 import），因此不存在共享 chunk 或跨 chunk 同步 require；这与现有测试/文档的「chunk 各自封口、互不引用、不能回流主壳」（`test/client-build.test.ts:186-190`、`:250-257`、`:274-285`；`docs/client/README.md:20-24`）一致。代价是共享的 control 纯代码会在多个 chunk/主包各内联一份，和现有逐入口 esbuild 构建的产物口径相同（当前 `lib/` 也是各自独立打包）。
- 如果未来某 chunk 引入另一 chunk 或跨入口共享模块，必须按 §1.3 用注册 `deps` + 同步 require 的规则处理；在分入口方案里，入口图隔离会让这种引用直接消失（每份产物独立打包），不会悄悄生成未注册共享 chunk。

## 4. 守卫迁移与无浏览器断言

### 4.1 现有断言 / 工具的去留

| 现有项 | 迁移结论 | 依据 |
|---|---|---|
| `test/client-build.test.ts:155-167` 的 `beforeAll`（依次执行 `scripts/build-client.mjs`、`scripts/build-chunks.mjs`） | 改为执行新的 Vite 构建脚本（一次构建四份产物）；仍可沿用「构建失败时把 stdout/stderr 附到错误」的 `runBuild` 包装（`:144-153`） | 当前测试是该守卫的唯一构建触发点，`pnpm check` 经 vitest 运行它（`package.json:46`） |
| 文件名断言 `test/client-build.test.ts:169-177` | 保留；并新增「四份入口 + 四份 map、无额外未注册 `client.*.js`、无 CSS asset」的精确集合断言 | 分入口实测只产出 8 个文件；旧测试只断言已发射的 `client.*.js` 名称匹配，不防多余共享 chunk |
| 注册形状字面量 `test/client-build.test.ts:181-184`、`:213-217`、`:238-242`、`:261-265` | **必须改**为 VM 捕获注册对象：断言 `id === 'dsh-agent-atelier'`、主注册无 `chunk`、三个 chunk 注册 `chunk` 精确等于文件名、必要时 `deps` 等于期望；整段字面量会因 Vite/Oxc 把 banner 重排为多行缩进而失效 | §2.3 实测输出格式 |
| 懒加载缝断言 `test/client-build.test.ts:192-197`（`localRequire.async` 字面量） | **必须改**：断言主产物含 `require.async("./client.editor.js")` / `list` / `registry`，不含 `localRequire` 与 stub 错误文本；可在 VM 里给 fake `require` 挂 `.async` 验证 `require.async` 所在 factory 可执行（但三个 loader 未必从入口导出，静态断言最直接） | §2.5 实测；宿主 `require.async` 契约 §1.3 |
| 主包不含 CodeMirror/TanStack `test/client-build.test.ts:186-190` | 保留；实测 Vite 产物通过（注意产物含 Rolldown `//#region` 路径注释，当前这两项在主包里没有命中；若未来注释带出关键字，应改为检查外部 require/模块标记而非裸字符串） | 实测主产物无这两个字符串 |
| JSX external 断言 `test/client-build.test.ts:199-209`、`:244-248`、`:267-271`、`expectedExternals`（`:46-57`）、`inlinesJsxRuntime`（`:74-83`） | 基本保留；`externalRequires` 的正则目前只认双引号 `require("...")`（`:64-72`），建议放宽为双/单/模板引号以抗生成器风格变化。实测 Vite 产物：主/列表/registry = `react` + `react/jsx-runtime`，编辑器 = []，四份都无内联 `Symbol.for("react...element")` | 实测与 §2.6 表 |
| registry 的 fake factory 测试 `test/client-build.test.ts:287-311` | 可保留并复用 VM 捕获；Vite 产物同样只请求平台 React 运行时面、导出两个视图；把注册捕获方式从「假设可内联字符串」改为通用 VM 重放即可 | 实测原型（§2.6） |
| 含 JSX 的探针块 `test/client-build.test.ts:314-349` + `test/fixtures/jsx-probe/entry.tsx` + `scripts/build-jsx-probe.mjs:1-34` | 可退役：探针存在的理由是「当时三个真实 chunk 源码没有 JSX，只能合成验证」（`:85-91`）；现在列表/registry 的真实源码已有 JSX，且 Vite 生产构建的 JSX 外部化由真实产物直接覆盖（实测）。保留测试意图：删掉探针子进程与 fixture，保留真实产物上的 JSX external / 无内联断言 | `docs/client/README.md:22` 已说明 list/registry 真实 TSX；实测外部 require |
| `scripts/chunk-build.mjs:1-51` | 退役/删除或改为共享的 Vite 构建实现；不再有「测试里另抄 Vite 配置」的问题——测试直接构建真实发布入口（或调用唯一 build 脚本） | 它是 `buildChunks` 与 probe 共用实现；probe 退役后只剩 Vite 构建一处实现 |
| `scripts/jsx-runtime.mjs:14-29` 与手写声明 `scripts/jsx-runtime.d.mts:1-9` | **保留 `REACT_EXTERNALS`**（矩阵 `scripts/checklist/matrix.mjs:11,55,87-88` 与 `test/client-build.test.ts:28` 直接 import 它，是「矩阵放行 = 构建 external」的唯一来源）；`esbuild` 专用 `esbuildJsx` 以及只为它存在的 `JSX_RUNTIME` / `JSX_IMPORT_SOURCE` 可删除或改为新 Vite/Oxc 选项（若保留导出同步更新 `.d.mts`，否则 `tsc` 报声明不符）。`test/host-surface-diff.test.ts:10-12` 的注释提及该声明，属注释级更新 | 实测 `rg` 用法：`esbuildJsx` 只被 `chunk-build.mjs:31` 使用；`REACT_EXTERNALS` 被 matrix/test 使用 |
| `scripts/build-client.mjs` / `scripts/build-chunks.mjs` 本身 | 被新的 Vite 构建脚本取代；`package.json:41` 的 build 命令随之更新 | 本票研究对象 |
| 文档/注释中的脚本引用 | 随实现更新：`docs/client/README.md:20,22,38`、`src/client/AGENTS.md:22,77`、`src/dsh/AGENTS.md:40`、`docs/reference/client.md:973`、`src/dsh/client/chunk-loader.ts:4`、`src/dsh/client/chunk-contracts.ts:12`、`src/client/features/styles.css:5`、`src/client/features/styles.d.ts:4`、`docs/adr/0008-domain-package-layout.md:36`、`scripts/checklist/report.mjs:16` | 仓库规则「docs move with code」；本文只调研不改 |

### 4.2 新守卫建议断言（均在无浏览器环境可跑）

在 `test/client-build.test.ts`（或同层新测试）里，构建完成后直接读产物与 map：

1. **产物集合与注册**：恰好四份 `.js` + 四份 `.map`（若保留 tsc 产物与旧文件，至少断言目标四份存在且无额外 `client.*.js` 共享 chunk、无 `*.css` 输出）；VM 重放每个注册，校验 `id`/`chunk`/可选 `deps`、factory 在只放行平台 React 运行时面的 fake `require` 下可执行、导出键分别为 `apply`/`inject`（主）与 `createDocumentEditor`、`AgentListView`、`ModelRegistryView`/`PromptRegistryView`；断言 fake require 实际请求的 specifier ⊆ 平台集合并等于期望集合。
2. **外部 require 与边界**：用字节正则（单/双/模板引号）提取所有非相对 `require(...)`，断言等于 `expectedExternals(...)`；断言无相对 `require`（分入口方案）、无 `localRequire`、无 `node:` 或 `__vite-browser-external` 引用；主产物含三句 `require.async("./client.<name>.js")` 且不含 stub 错误文本；主产物含 `dsh-agent-atelier#page`；主产物不含 `@codemirror`/`@tanstack` 等重依赖标记，chunk 互不引用（现有检查保留）。
3. **map 形状**：每份 `lib/<artifact>.map` 存在；JSON 解析后顶层 `version===3`、`file===<artifact>`、`names` 为字符串数组、`sources` 非空字符串数组、`mappings` 非空字符串、**没有 `sections`**；`sourcesContent` 为长度等于 `sources` 的字符串数组（保证 devtools 无需 HTTP 路由）；所有 `sources` 经 `new URL(source,'http://dsh.invalid')` 合法且符合约定（如 `/src/` 或 `/node_modules/`，无 `\0`、反斜杠、`..` 段）；不得设置 `sourceRoot`（或断言其不存在）。
4. **map 行号对齐（包装/偏移）**：用 Node 24 内置 `node:module` 的 `SourceMap`（无需新增依赖；vendor 测试也直接用 `import { SourceMap } from 'node:module'` 与 `new SourceMap(payload)`/`findEntry`，见 `packages/client/modules/tests/node-half.client.spec.ts:9` 及 source map 用例）解码每份 flat map。对锚点（可动态从源码找 `export function apply` / `createDocumentEditor` / `AgentListView` / `ModelRegistryView` 所在行号）断言：生成文件中包含锚点所在行、`findEntry(generatedLine - 1, column)` 的 `originalSource` 是预期源码路径、`originalLine + 1` 等于源码锚点行号。这直接钉死「banner/intro/footer 偏移计入、行号不漂移」；比只数 mappings 分号数量更有牙。
5. **宿主拼装重放**：把宿主 `prepareSource`、`comboSectionMap`、`buildComboSourceMap` 的纯算法（源自 `packages/client/modules/src/index.ts:359-375,414-429,475-498`）在测试里以最小 JS 实现（或抽成测试 helper，不依赖 `.vendor`）：断言 authored flat map 通过宿主 regular-v3 校验；对单份与「合成前置 bundle + 本文产物」的 indexed map，断言 sections offset = 预期换行数，且用 `new SourceMap(indexedMap)` 在组合行号上能查到正确 `originalSource`/`originalLine`；对每个 chunk `buildComboSourceMap([chunk], ..., fileName)` 断言 `file === fileName` 且 section map 的 sources 重定位后仍包含对应入口源码。这些正是宿主代码实际执行的逻辑，只是不启浏览器。
6. **可选**：对 `lib/client.js` 的 `mtimeMs/ctimeMs/size` 与 chunk-only 重建的 rev 变化做构建脚本级测试（宿主 rev 派生见 `index.ts:246-249`；若新脚本显式 touch `client.js` 可单测 touch 语义，避免依赖文件系统时间粒度）。

### 4.3 `pnpm check` 里不启浏览器能断言什么

- `pnpm check` = `node scripts/check.mjs && pnpm run typecheck && pnpm test`（`package.json:46`）。`scripts/check.mjs` 是只读 `src/` 的静态守卫，明确「不要求 `lib/` 存在，也不触发构建」（`scripts/check.mjs:39-40`）；因此 map 断言应留在 **vitest**（`test/client-build.test.ts` 这类先构建后断言的测试）里，它们会随 `pnpm check` 的 `pnpm test` 自动运行，无需浏览器、无需新依赖（Node 24 `node:module.SourceMap` 已足够；实测可消费 flat 与 indexed map，`findEntry` 返回 0-based `originalLine`/`originalColumn` 与 `originalSource`）。不要把这些断言放进 `scripts/check.mjs` 的静态步骤，除非接受它从此依赖已构建产物（与现有契约冲突）。
- 可以断言的类别：map 文件存在且为 flat v3 / 字段类型与 sourcesContent；sources 重定位后合法、无碰撞形式、无 sourceRoot；包装与拼接行号经 `SourceMap` 命中正确原始行；宿主 indexed map 重放（sections offset、chunk map `file`）；产物外部 require 与注册形状、懒加载缝、样式标记、无未注册共享 chunk/CSS asset；这些都不需要浏览器。不能靠纯 Node 断言的是：真实浏览器 DevTools 呈现 sourcesContent 的 UI、真实宿主 Web boot 与 HMR 生命周期——需要一次人工/浏览器冒烟（见 §6）。

## 5. 风险与已知约束

1. **多入口共享 chunk（结构性风险）**：一次多入口构建自动拆出的共享 chunk 没有 `window.__ModuleLoader__.load` 注册，直接 `require("./client.control.js")` 会按 §1.3 在物化时抛错；要采用必须包所有 chunk 并按 `chunk.imports` 注入 `deps`（DSH 预设的 `banner` 做法，`tsdown.client.ts:1512-1527`）。关闭拆分不可行（多入口 + `codeSplitting:false` 报错，实测 §2.1）。这是推荐「四份单入口」的首要理由。
2. **动态 import 拆包不是开箱即用**：Vite 不会生成 `require.async`；生成的 CJS 动态导入表达式需要 renderChunk 改写，且仍需处理共享 chunk/entry 静态共享依赖（§2.2）。如果未来改用源码动态 import，可以移植 DSH `asyncChunkRequirePlugin`，但那意味着要维护一套 Vite 插件与 deps 计算；本文未端到端验证改写链。
3. **CSS 处理静默失效风险**：Vite lib 模式会把普通 `.css` 导入抽成独立 `dsh-agent-atelier.css` asset（宿主模块路由不会加载它），同时把 `pageStyles.ensure` 变成 `undefined`——构建不报错，只在浏览器里表现为无样式（实测告警）。必须用自定义插件把它变回现有的 `ensure` 模块；虚拟 id 不要以 `.css` 结尾，否则 Vite 内部 `vite:css` 过滤仍会介入（实测）。若未来引入第三方 CSS，需要明确内联还是做成 DSH `meta.stylesheets`（当前仓库无此路径）。
4. **Vite 对 Node 内建模块的静默 browser-external 化**：构建时出现 `Module "node:path" has been externalized for browser compatibility` 告警（来自 barrel 引入但之后被树摇掉的 `src/control/writes.ts`、`src/catalog/roots.ts` 等）；最终 JS 里没有 `node:` 或 `__vite-browser-external` 引用（实测），但若将来这些代码进入真实依赖路径，Vite 会注入浏览器 stub 而不是构建失败。建议新产物守卫断言无 `node:`/`__vite-browser-external` 引用（同时 matrix 仍静态禁止 client 层 node: 导入）。可考虑在 Vite 配置里过滤这类已知告警或对产物断言失败。
5. **`process.env` 与 JSX 口径**：Vite 库模式不自动替换 `process.env.*`，现有 `scripts/chunk-build.mjs:32-35` 的 `define: {'process.env.NODE_ENV': '"production"'}` 必须保留（[Vite 文档](https://vite.dev/guide/build#library-mode)）；实测产物无 `process.env.NODE_ENV`，但编辑器里 CodeMirror 仍保留 `typeof process != "undefined" && process.env && /.../.test(process.env.LOG)` 这种带保护的读法（不报错）。JSX 在 Vite 8 生产构建默认 automatic，若想防开发环境 `jsx-dev-runtime` 分支，可显式设 `oxc.jsx`（实测可用）。
6. **source map 的约束**：必须用 `build.sourcemap`（不是 output.sourcemap，后者告警且被忽略，`node.js:34629`）；authored map 必须是 flat v3 而非 indexed（宿主 regular-v3 校验，失败退化为 identity map）；`sources` 不要用会被 `comboSectionMap` 重定位出碰撞的相对形式；必须保留 `sourcesContent`（`/src/...` 不是 HTTP 路由，DSH 自身预设同样靠 sourcesContent，`tsdown.client.ts:1504-1511`）；map 生成后不要再手工插行，否则需像 `tsdown.client.ts:905-918` 那样补 `;` 前缀。`sourcemap:'inline'` 不适合（宿主只读旁路 `.map` 文件；推断）。`minify` 设为 true 也能生成 map，但本文原型为保持与现有未压缩产物一致的调试体验选了 `minify:false`（建议；非硬约束）。
7. **产物 revision / HMR 元数据**：宿主包的 revision 由入口 `lib/client.js` 的 `mtimeMs`、`ctimeMs`、`size` 派生，不哈希内容（`packages/client/modules/src/index.ts:246-249`；README:123）；chunk-only 重建如果不改写入口文件，浏览器不会刷新 owner revision。DSH 自己的预设因此在 `writeBundle` 结束后显式 `utimes` 触碰 `client.js`（`tsdown.client.ts:925-932`；README:123「The shared preset stamps client.js after every package output is written」）。Vite 四次构建通常每次都会重写 `lib/client.js`（mtime 变化），但建议在新的构建脚本末尾显式 touch `client.js`，不依赖 Vite 的写入/缓存行为（建议）。
8. **输出目录与旧产物**：`lib/` 同时是 `tsc` 主机产物目录，Vite 必须 `emptyOutDir:false` 且 `outDir:'lib'`；不能清空目录。旧构建残留（例如早先实验产生的 CSS asset）不会被清理，守卫应断言精确输出集合/构建脚本清理已知旧目标（建议）。`files` 已包含整个 `lib`（`package.json:34-39`），map 会自动进入发布包，无需改 exports。
9. **CJS 导出与 React 互操作**：Vite/Rolldown 输出用 `Object.defineProperty(exports, Symbol.toStringTag, ...)` 与 `__toESM` 帮助函数，DSH 自己的预设同样走 Rolldown CJS（`tsdown.client.ts:1349`），宿主提供的 React 模块是带 default 与具名导出的对象；本文原型在只放行平台 React 的 fake require 下执行 factory 并渲染 registry 成功（§2.6）。但仍建议守卫用 VM 断言导出键与 `requested`，防止 `exports:'named'`/入口导出形态漂移；CJS 输出中的重复 `require("react")` 调用（同一 factory 内多次）在宿主里由 `require` 的缓存保证幂等，不是问题。
10. **Vite 原生依赖与告警**：Vite 8 依赖 Rolldown/lightningcss 原生二进制（现有 `scripts/chunk-build.mjs:11` 的升级风险提示仍适用：升版时确认目标平台变体在锁文件里）；构建时 TanStack 的 `'use client'` 模块级指令会打 `MODULE_LEVEL_DIRECTIVE` 告警，属于依赖代码语义提示，不是构建失败。
11. **`lib/client.js` 的脚本执行模型**：Vite 把所有模块体放进 factory，factory 首次物化时全部执行；CSS `ensure()` 在模块求值时机（factory 执行）调用，和当前本地模块表在 factory 内 require 时执行 CSS 模块的时机一致（当前 `scripts/build-client.mjs:61-78` 的 `ensure()` 也在模块体）。`window.__ModuleLoader__.load` 注册本身只保存 factory，不执行模块体，符合宿主懒 CJS 模型（`manifest.ts:9-15`）。


## 6. 未验证 / 需要留给人裁决的问题

1. **宿主版本差异**：本仓 `engines.dsh` 与 vendor 都指 `0.3.0-rc.3`（`package.json:51-54`、`.vendor/deepseek-harness/package.json`），但本机全局安装的 `@deepseek-ai/dsh` / `dsh-client-modules` 版本自报 `0.3.0-rc.4`。本文所有宿主契约（尤其 `PLATFORM_MODULES` 不含 zustand、注册字段、map 正则）按 vendor 0.3.0-rc.3 读源码得出，**没有**核对 rc.4 是否改了这些点；若发布目标其实是 rc.4，需要再核对一次已装包源码/产物。请人确认目标版本是否就是仓库 pin 的 rc.3。
2. **真实浏览器 / 真实宿主 Web 启动未验证**：本文只做了 VM 重放注册与 factory、Node 内置 `SourceMap` 解码、宿主 map/拼装纯函数模拟，**没有**启动 DSH Web 在浏览器里加载这四份产物，也没有在真实 DevTools 里检查 `sourcesContent` 展示、chunk 懒加载网络请求与 HMR revision 刷新。建议实现票完成后补一次人工浏览器冒烟（尤其是 `/src/...` 源码显示与 chunk 首次按需加载）。
3. **产物契约取舍（需人裁决）**：是否坚持「三个 chunk 与主包各自封口、不出现共享 chunk、产物只有四份 + 四份 map」的现有契约。本文推荐坚持，从而选四份单入口构建；如果更看重单次 Vite 调用/去重，就需要接受新的共享 chunk 文件、包装所有 chunk 并按 `chunk.imports` 注入 `deps`，同时更新现有测试/文档/可能的外部发布文件清单。推荐：坚持现有契约（分入口）。
4. **源路径约定（设计取舍）**：`sources` 用根相对虚拟路径 `/src/...`、`/node_modules/...`（本文推荐，无碰撞且经 transform 简单），还是模仿 DSH 仓库镜像的 `/packages/...` 风格（需要为本仓设计虚拟前缀）。两者在 Host 重定位后都能读；若要和 DSH 官方插件源码路径在 DevTools 中保持一致的观感，需要人定一个虚拟根规则。推荐 `/src/...`。
5. **构建脚本/守卫落点（需人拍板）**：是否保留 `scripts/build-client.mjs` 文件名改为 Vite 实现，还是拆成 `vite.config.ts` + 构建脚本；是否把 map 断言只放进 `test/client-build.test.ts`（随 `pnpm test`/`pnpm check` 跑，推荐），或另加一个显式 `check:build` 步骤。`scripts/check.mjs` 明确不依赖 `lib/`（`scripts/check.mjs:39-40`），不要为了 map 断言破坏这一点。
6. **`minify` 与产物大小取舍**：本文原型用 `minify:false` 保持与当前未压缩产物/调试一致（编辑器 1.22MB、主包 315KB 含内联 CSS 与 control，体量可接受；map 较大）。如果目标包体积敏感，可开启 Vite 压缩，但需复核 TanStack/CodeMirror 的 source map 与 DSH 的浏览器支持；推荐先 `minify:false`，后续再单独评估。
7. **是否退役 esbuild 专用 JSX 工具与探针**：建议退役 `scripts/chunk-build.mjs`、`scripts/build-jsx-probe.mjs`、`test/fixtures/jsx-probe/` 及探针测试块，`scripts/jsx-runtime.mjs` 收窄为 `REACT_EXTERNALS`（矩阵与测试继续 import），同步更新 `scripts/jsx-runtime.d.mts` 与相关文档/ADR 引用。若希望保留「零 JSX 源码下也验证 jsx-runtime external」的独立探针（当前三个真实入口都已含/将来可能不含 JSX？实测主/列表/registry 已含，编辑器不含），也可以留探针，但需让它走同一 Vite 配置。推荐退役探针。
8. **Vite 对 Node 内建外置的告警处理**：当前构建不报错但会打印若干 `node:path`/`node:os` externalized 告警（来自树摇掉的 barrel 模块）。是否要在 Vite 配置里把这类告警升级为错误、或仅在产物守卫里断言无运行时引用，需要人定策略；推荐守卫断言产物无 `node:`/`__vite-browser-external`，不阻断当前树摇行为（否则现有 control barrel 会让构建报错）。
9. **动态 import 路线未端到端验证**：如果人希望走单主入口 + 动态 `import()` 拆包的路线，本文只验证了 Vite 生成表达式与 DSH 正则匹配、分入口不需改写；完整 `renderChunk` 改写 + 共享 chunk 包装 + deps 预取链尚未在原型里跑通，不能当作已验证可实施。

## 7. 附：原型配置骨架与实测环境

以下为本次在隔离 worktree 的忽略目录里验证四份单入口输出所用的配置骨架（不是最终提交代码；路径/辅助函数按实现需要补齐）：

```js
// 每个 item 调一次 build()；ROOT 为仓库根；PACKAGE_NAME = 'dsh-agent-atelier'
const entries = [
  { key: 'client', entry: 'src/dsh/client/index.ts', fileName: 'client.js' },
  { key: 'editor', entry: 'src/client/chunks/editor/index.ts', fileName: 'client.editor.js' },
  { key: 'list', entry: 'src/client/chunks/list/index.tsx', fileName: 'client.list.js' },
  { key: 'registry', entry: 'src/client/chunks/registry/index.tsx', fileName: 'client.registry.js' },
]
for (const item of entries) {
  await build({
    configFile: false,
    root: ROOT,
    cacheDir: /* 临时目录或项目缓存 */,
    logLevel: 'warn',
    plugins: [atelierChunkLoaderPlugin, atelierCssPlugin],
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    // 可选：oxc: { jsx: { runtime: 'automatic', importSource: 'react', development: false } }
    build: {
      outDir: 'lib',
      emptyOutDir: false,
      target: 'es2022',
      minify: false,
      sourcemap: true,
      lib: { entry: { [item.key]: item.entry }, formats: ['cjs'] },
      rolldownOptions: {
        external: REACT_EXTERNALS,
        output: {
          entryFileNames: item.fileName,
          chunkFileNames: 'client.[name].js', // 分入口构建没有 chunk；留作显式声明
          exports: 'named',
          sourcemapExcludeSources: false,
          sourcemapPathTransform: sourceUrl, // 把 sources 归一并映射为 /src/...、/node_modules/...
          banner: (chunk) => 'window.__ModuleLoader__.load({ id: ' + JSON.stringify(PACKAGE_NAME)
            + (item.key === 'client' ? '' : ', chunk: ' + JSON.stringify(item.fileName))
            + ', factory: (require) => {',
          intro: 'var module = { exports: {} }; var exports = module.exports;',
          footer: 'return module.exports; } });',
        },
      },
    },
  })
}
```

- `atelierChunkLoaderPlugin`：`enforce:'pre'`（或标准钩子顺序）`load(id)` 匹配绝对路径以 `/src/dsh/client/chunk-loader.ts` 结尾的模块，返回三行 ESM：`export function loadEditorChunk() { return require.async("./client.editor.js"); }`（list/registry 同理）。
- `atelierCssPlugin`：`enforce:'pre'` 的 `resolveId` 处理本仓源码的 `.css` 导入，返回**不以 `.css` 结尾**的虚拟 id（例如 `'\0atelier-style:' + abs.replace(/\.css$/, '')`）；`load` 读文件并返回与 `scripts/build-client.mjs:61-78` 等价的 ESM（`cssText`、`styleMarker='dsh-agent-atelier#page'`、`ensure()`、立即 `ensure()`、`export { ensure }`），`moduleType` 由 Vite 按返回内容识别。
- `sourceUrl`：`sourcemapPathTransform(source, mapPath)`；非相对 source 原样返回；相对 source 按 `dirname(mapPath)` 解析物理路径后，根内返回 `'/' + posix(relative(ROOT, physical))`，根外按 `/node_modules/<后缀>` 归一，其他原样。
- 实测环境命令输出摘要：构建结果 8 个文件（4 JS + 4 map）；四个 factory 在 VM + fake require 下导出键与请求集合如 §2.6；`node:module` `SourceMap.findEntry` 在 `client.js` 生成行 53 处返回 `/src/control/preview.ts:40`，`client.js:4757` 返回 `/src/dsh/client/index.ts:130`，`client.list.js:4095` 返回 `/src/client/chunks/list/index.tsx:95`，`client.registry.js:3130` 返回 `/src/client/chunks/registry/model-links.tsx:640`，`client.editor.js:31406` 返回 `/src/client/chunks/editor/index.ts:250`；合成 combo 的前置 2 行 bundle 使 sections offset 为 `[{line:0},{line:3}]`。
- 本文没有修改 `src/`、`scripts/`、`test/`、`package.json`，也没有提交任何实验脚本或临时产物（实验脚本/产物位于忽略目录 `.tmp-vite/`，只用于读出上述数字）。
