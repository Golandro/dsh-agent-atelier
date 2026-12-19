# DSH-free 项目包复用与客户端模块 DSH 依赖审计

> 日期：2026-12-19。调研对象：研究票 #165（父地图 #162「客户端 Vite 构建与源映射修复 + 独立编辑器宿主规格」；直接支撑裁决票 #166「独立编辑器组成、复用边界与命名空间」与 #172「独立宿主桥接器契约、能力矩阵与包边界」）。
> 范围：独立编辑器宿主「完全不依赖 DSH 相关包，但复用一部分本项目包」当前能做到什么程度的事实审计；不实施构建迁移、独立宿主或 RPC，也不替 #166 / #172 做命名、界面布局与接口定稿。
> 方法：逐文件读源码 + 一次性 TypeScript AST 探针（跨文件 import 图 / 运行时与类型闭包 / JSX 计数）+ 在 `/tmp` 用 Node 直接导入本仓源码做一次无 DSH 包的 control 端到端探针 + 在 `/tmp` 复制源码重跑现有客户端构建脚本。未改 `src/`；临时脚本与产物全部在 `/tmp`，未提交。
> 环境：worktree 分支 `research/dsh-free-package-reuse`，基线 commit `e88eb79`；Node v24.22.3。工作树没有 `node_modules`，**未运行** `pnpm run check`、`tsc`、`vitest` 或真实 DSH 宿主；LSP 不适用于本次跨文件 import 图审计，未使用 LSP 符号查询。所有「已验证」均指下文可复核的扫描 / 探针 / 命令输出；**「建议」与「待裁决」单列**。

## 0. 结论速览

1. **【事实】源码运行期零 `@deepseek-ai/*` 依赖。** 全仓 126 个 `src/**/*.ts(x)` 文件中，没有任何运行期 `@deepseek-ai/*` import；唯一的 `@deepseek-ai/cordis` 出现在 `src/dsh/host/` 的 10 个文件里，且全部是 `import type`（例如 `src/dsh/host/core.ts:12`、`src/dsh/host/prompt-preview.ts:45`）。读取主工作区现有构建产物时，服务端运行期 `.js` 只有两处注释命中、零 import/require（`lib/dsh/host/index.js:4`、`lib/dsh/host/prompt-preview.js:274`）。类型面只有 `src/dsh/host/*.d.ts` 引用 `@deepseek-ai/cordis`（11 个文件），以及经 `src/index.ts:18` 被根入口类型闭包带到。
2. **【事实】服务端 / 共享域包本身全是 DSH-free 的包依赖面，真正存在的是 DSH 命名 / 布局假设与包导出边界。** contract、yaml、catalog、resolve、providers/fs、assembly、control 都没有运行期或类型上的 `@deepseek-ai/*`、Cordis、`ctx` 依赖；DSH 语义集中在 `.dsh` 路径、`DSH_HOME` / `DSH_AGENTS_HOME` 环境变量、`dsh-default` 别名、注入式 `readDefaultPair`，以及浏览器子入口里的 `agent-atelier` / `x-dsh-agent-atelier` 常量。`createControlCore` + `createNodeFileSystem` / `createNodeControlFileSystem` + 文件 provider 在 `/tmp` 的一次无 DSH 包探针里跑通了 snapshot / compose / plan / commit / chainReport / addAlias（§2.2）。
3. **【事实】当前 `package.json` 的导出面不能直接给独立宿主使用。** `exports` 只有 `.`、`./core`、`./assembly`、`./summon`、`./providers/fs`、`./client`（`package.json:9-33`）：前四个 host 子路径实际指向 `lib/dsh/host/*`，`./providers/fs` 指向的 `lib/dsh/host/providers.js` 是 Cordis 插件行而不是 Node fs provider（`package.json:26-29`），`./client` 是 `window.__ModuleLoader__` 包壳的 DSH 产物（`package.json:30`）。**没有** `./contract`、`./control`、`./catalog`、`./providers` 等 DSH-free 子路径；根入口运行期还 re-export 了 `dsh/host`（`src/index.ts:17`），类型闭包带 Cordis。包本身 `private`（`package.json:4`），却在 `peerDependencies` 声明 17 个 DSH 包（`package.json:68-86`）；ADR-0008 还写着「`package.json` exports 子路径本票不动；改变导出面要独立 ADR 与人工确认」（`docs/adr/0008-domain-package-layout.md:61`）。
4. **【事实】客户端源码也没有 DSH 包依赖，耦合是结构性的。** client 运行期外部包只有 `react`（主壳 / list / registry）与 `react/jsx-runtime`，editor chunk 只依赖 CodeMirror；全仓无 `cordis` 运行期 import、无 `zustand` 源码 import（尽管它是 `package.json:155` 的 devDependency），也没有 locale / slots 平台包的 import。真正的 DSH 耦合点只有这几处：`src/dsh/client/index.ts` 的 `ctx.slots` / `ctx.locale` / `ctx.effect` / `ctx.get`；`src/dsh/client/agent-control-scope.ts` 的 `ctx.get('workspaces' | 'sessions')`；`src/dsh/client/chunk-loader.ts` 被构建期替换成 `require.async`；主壳里三处 `chunk-loader` import；HTTP client 默认前缀 / marker 常量；以及 `AgentControlPage` / `AgentsWorkspace` 写死的 client、注册表页签与工作空间形状。
5. **【事实】editor + list 两个 chunk 在源码层可直接复用，但产物与契约位置需要一道提取缝。** editor 运行期零 React、零 DSH，只依赖 CodeMirror 与 `DocumentEditorOptions` 回调；list 运行期依赖 React、`@tanstack/react-table` 与纯函数 `evaluateAgentQuery` / `layerRankOf`，只消费 `snapshot` / `selected` / `onSelect` / `t`。两者只从 `src/dsh/client/chunk-contracts.ts` **type-only** 取形状，但该文件位于 DSH 命名路径下，被 25 个源文件 import；`chunk-loader` 被 3 个文件 import。现有 `lib/client.editor.js` / `lib/client.list.js` 是 `window.__ModuleLoader__.load` 包装的 DSH 产物，**不是** Vite dev 可直接吃的原生 ESM；独立宿主应把 `src/client/chunks/*` 当 Vite 输入，并提供自己的 loader（§3.3）。
6. **【建议】独立外壳应新写，复用 chunks + 可复用 UI 原语，而不是照搬 `AgentControlPage` / `AgentsWorkspace`。** `AgentControlPage` 内部 `useState(createHttpControlClient)`（`src/client/features/agent-control-page.tsx:35`）写死了默认 HTTP client；`AgentsWorkspace` 与 `PanelHeader` 写死了四个页签（含模型关联 / 系统提示词）、registry 挂载 / 写通道、`chainReport` / prompt preview 接线与 DSH 工作空间 / 会话形状（`src/client/features/page.tsx:37-62,268-283,438-464,647-687`；`src/client/ui-react/panel-header.tsx:32-37`）。样式还绑定 `dsh-agent-atelier` / `agent-atelier-page` 类名、`--dsw-*` / `--dsh-*` 主题变量、以及 `dsh-agent-atelier/workspace-scope/v1` 存储键（§3.1）。
7. **【事实】去掉注册表页后，Agent 列表本身不依赖模型 / 别名注册表数据；但 `ControlCore.snapshot` 仍要求注入 `aliasRegistry`。** list chunk 只读 `snapshot.agents` 与 `snapshot.findings`（错误 / 提示数从 findings 派生），`models` / `aliases` / `registryLayers` / `assemblies` 不参与列表渲染（`src/client/chunks/list/rows.ts:33-59`；`src/client/chunks/list/index.tsx:101,174,259`）。模型链列只显示文档里的 `modelOrder` / 原始 `model` 字符串，不解析、不读链报告（`src/client/chunks/list/row-view.tsx:30-45`）；`chainReport` 目前只被 registry 的别名详情页调用。本地文件 provider 能读出列表要的 `AgentDefinition` 全部字段（§4），但默认根表在 `src/dsh/host/providers.ts`、`AgentSource` 枚举与层标签固定、且 `dsh-default` 在未注入默认对时会变成 `unknown-alias` 错误（`src/catalog/alias-registry.ts:327-348`）。
8. **【建议】独立桥接器需要新增 / 提取的缝是：可配置的 workspace 根与文件树 / 文本读写接口、无 DSH 类型闭包的 control wire 分发器（或自己实现同形 REST）、最小 locale / scope 宿主面、Vite 原生 chunk loader，以及一套独立守卫。** 现有 `bundle.mjs` 只查 `dependencies` 字段（`scripts/checklist/bundle.mjs:11-13`），`matrix.mjs` 只扫本仓 `src/`（`scripts/checklist/matrix.mjs:169-213`），都不足以证明独立宿主不依赖 DSH 包；具体建议见 §5.3。

## 1. 方法与验证边界

### 1.1 静态扫描（事实来源）

一次性 TypeScript AST 脚本（写在 `/tmp`，未入库）扫描 `src/` 全部 126 个 `.ts` / `.tsx`，按与 `scripts/checklist/matrix.mjs:110-154` 同样的判据区分 runtime / type-only（含 `import type`、`import { type X }`、`export type`、`import('…')` 类型查询、动态 `import()`），然后：

- 统计各层直接外部依赖；对每个公共入口 / chunk 入口计算运行期与「全量（含 type）」传递闭包；
- 实测层外部依赖：`contract`、`yaml`、`resolve`、`assembly` 均为零 external / 零 node / 零 `@deepseek-ai`；`catalog` 只有 `node:path`、`node:os`；`providers/fs` 只有 `node:path`、`node:fs/promises`、`node:crypto`；`control` 只有 `node:path`；`dsh/host` 只有 node 内置模块与 10 处 type-only `@deepseek-ai/cordis`；`client` 运行期 external 只有 `react`；`client/chunks/editor` 是 CodeMirror 系列；`client/chunks/list` 是 `react` + `@tanstack/react-table`；`client/chunks/registry` 是 `react`。`dsh/client` 自身直接 external 为空，经 `src/client/index.ts` 类型闭包只到 React。
- 实测 JSX 节点数：`src/client` 728、`chunks/list` 44、`chunks/registry` 409、`chunks/editor` 0。（`test/client-build.test.ts` 文件头注释仍写「三个 chunk 都是 0 个 JSX 节点」，但同一测试的 `expectedExternals` 在 `:55-57` 按源码实际节点数动态计算；以源码与产物为准，`docs/client/README.md` 的 TSX 口径也是当前口径。）
- 类型闭包实测：`src/dsh/host/wire.ts`、`ui-host.ts`、`prompt-preview.ts` 的 type 闭包都包含 `@deepseek-ai/cordis (type)`（源头是 `prompt-preview.ts:45` 的 `import type { Context }`）；`src/control/http-client.ts`、`src/client/index.ts`、`src/dsh/client/index.ts`、`src/dsh/client/chunk-contracts.ts`、`chunk-loader.ts`、三个 chunk 入口的类型闭包**没有** `@deepseek-ai/*`（client 侧只到 React / TanStack / CodeMirror）。

### 1.2 运行期探针：无 DSH 包的 control 端到端（已验证）

在 `/tmp` 写一次性 `.mjs`，用 Node v24.22.3 的类型剥离直接 `import` 本仓 `.ts` 源码（源码 URL 为绝对 `file://`，`/tmp` 下没有任何 `node_modules`，因此任何裸 `@deepseek-ai/*` import 都会解析失败）。临时工作区写入：

- `<workspace>/.dsh/agents/alpha/alpha.agent.md`（`name` / `description` / `modelOrder: [fast]` / `requiredTools: [read]` + 正文）；
- `<workspace>/.dsh/agents/registry.yaml`（一个 model 与一个 alias）。

用 `createAgentProviders` + `createFileSystemAgentProvider`（`resolveRoot` 指向 `<workspace>/.dsh/agents`）+ `createAgentRegistryService` + `createAliasRegistryService({ nodeFileSystem }, { dshHome })` + `createControlCore({ agentRegistry, aliasRegistry, fileSystem: createNodeControlFileSystem(), resolveProjectRoot: () => workspace, resolveProjectRootFor: async (cwd) => cwd, resolveDshHome: () => dshHome })` 组装。输出（原样摘要）：

```text
snapshot.agents  → alpha, source project-dsh, modelOrder [fast]
snapshot.models  → ds-chat (deepseek/deepseek-chat), source project-dsh
snapshot.aliases → fast → [ds-chat]
composed         → framing fenced, blocks [frontmatter 78, prose 11]
plan / commit    → 1 entry, 0 rejections; commit ok:true; 磁盘内容已改
chainReport      → exhausted:false, selectedBy:'alias'
applyRegistryEdit(addAlias smart) → ok:true; registry.yaml 追加 smart: [ds-chat]
```

这证明「control core + 文件 provider + 文件写端口 + registry 写入 + 链解析」在只有 Node 内置模块与源码相对模块的条件下可工作；**但**不代表包导出面、构建产物或类型布置已经就绪。

### 1.3 构建探针：用当前源码重跑现有客户端构建（已验证）

把 worktree 的 `package.json` / `tsconfig*` / `src` / `scripts` 复制到 `/tmp/dsh-free-src`，把主工作区 `node_modules` 以只读 symlink 挂上，执行 `node scripts/build-client.mjs && node scripts/build-chunks.mjs`。得到四个产物，实测：

- `lib/client.js`、`client.list.js`、`client.registry.js` 的非相对 `require` 只有 `react` 与 `react/jsx-runtime`；
- `lib/client.editor.js` 没有任何非相对 `require`（CodeMirror 全部内联）；
- 四个产物都没有 `@deepseek-ai` 字符串；都只包含一次 `window.__ModuleLoader__.load` 包装；主包中 `chunk-loader` 被替换为 `localRequire.async('./client.editor.js')` 等三行。
- Vite/rolldown 在构建 list / registry chunk 时对 `src/control/writes.ts` 的 `node:path`、`src/catalog/roots.ts` 与 `alias-registry.ts` 的 `node:os` / `node:path` 打了「externalized for browser compatibility」警告——原因是 chunk 从 `control/index.ts` 桶入口引用了只用到纯函数的模块；产物里这些 node 依赖被 tree-shake 掉，没有运行期 require（源码 import 图包含这些边，见 §3.2）。

### 1.4 未验证 / 限制

- 未在 worktree 跑 `pnpm run check` / `tsc --noEmit` / `vitest`（缺 `node_modules`）；因此「无 DSH 包也能类型检查」只由 import 闭包推断，**没有**在隔离 tsconfig 下实际编译验证。
- 未运行真实 DSH 宿主、独立 Vite dev / build、source map 或浏览器 e2e；地图 #162 的构建迁移与源映射实现属于其他票。
- 未验证真实浏览器中的渲染、主题变量缺失后的视觉退化；CSS 结论来自源码阅读与静态类名/变量引用。
- 未调用真实 prompt preview / assembly 路径；相关结论来自源码与类型闭包。
- 未对 `/home/gg/dsh-plugin/agents-manager` 做任何写操作；主工作区原有的 `.vscode/launch.json`、`tsconfig.json` staged 改动未触碰。

## 2. 服务端 / 共享域包审计

### 2.1 逐域依赖矩阵（已验证）

| 域 | 公共入口 / 导出面 | 运行时外部依赖 | `@deepseek-ai/*` 运行 / 类型 | DSH host API 与 DSH 命名耦合 | 非 DSH 宿主可调用性 |
| --- | --- | --- | --- | --- | --- |
| **contract** | `src/contract/index.ts:7-15`（types / layers / service-keys / providers / assembly / prompt-preview / prompt-preview-route / locale / diagnostics）；`src/index.ts:8,19-50` 部分再导出 | 无（纯类型 + 字面量常量） | 无 / 无 | 无 `ctx` / host API；`AGENT_REGISTRY_SERVICE` 等只是字面量 key（`src/contract/service-keys.ts:12-38`） | 可直接引用全部类型与常量；无 `node:*`、无 external |
| **yaml** | `src/yaml/index.ts:6-8`（行工具、scalar 规则、frontmatter 字段表） | 无 | 无 / 无 | 无 | 纯函数，可直接复用 |
| **catalog** | `src/catalog/index.ts:9-17`；窄入口 `src/catalog/ports.ts`（`AgentFileSystem`、`ControlFileSystem`、`FileSystemDependencies`，`:32-39,49-59,70-85`） | `node:path`、`node:os`（`roots.ts:10-11`、`discovery.ts:16`、`alias-registry.ts:21`） | 无 / 无 | 文件 I/O 是注入端口（`ports.ts:49-59`、`discovery.ts:54-60`），无 `ctx`；有 DSH 命名/布局：`DSH_HOME` / `DSH_AGENTS_HOME` 与 `~/.dsh` / `~/.agents`（`roots.ts:16-18,35-59`）、项目层 `<root>/.dsh/agents/registry.yaml` 与用户层 `$DSH_HOME/agents/registry.yaml`（`alias-registry.ts:86-93`）、built-in `dsh-default` 与注入式 `readDefaultPair`（`alias-registry.ts:46-54,218-236`） | 用 Node fs + 自己注册 provider 即可实例化；探针已验证 |
| **resolve** | `src/resolve/index.ts:6-9` | 无 | 无 / 无 | 无 | 纯算法，直接可用 |
| **providers** | `src/providers/index.ts:6`（`createAgentProviders`）；`src/providers/fs/index.ts:7-10`（Node/host fs、文件 provider、Node 写端口） | providers 无；providers/fs 为 `node:path`、`node:fs/promises`、`node:crypto`（`node.ts:2`、`write.ts:13-14`） | 无 / 无 | `createFileSystemAgentProvider` 是纯适配器，根由调用方注入（`source.ts:25-40`）；`createHostFileSystem` 只认结构化 `HostFileSystem`（`host.ts:7-12,47-54`），不依赖 DSH 包 | 直接用 `createNodeFileSystem` / `createNodeControlFileSystem` / `createFileSystemAgentProvider`；**默认四根 + bundled 根表不在本域**，在 `src/dsh/host/providers.ts:92-149` |
| **assembly** | `src/assembly/index.ts:8-30`（planner、sink、ledger、segments 投影、catalog 渲染） | 无 | 无 / 无 | 纯函数（`planAssembly`、`buildPromptSegments`、`emptyPromptSegments`、`projectCatalog` 等）不碰 host；`createAssemblyService` 的 `registerAssemblySections` 要求 `scope.systemPrompt.section(host)` 这一结构化宿主面（`sink.ts:88-92`），但没有 import 宿主包 | 纯规划 / 投影可直接调用；sink 需要一个提供 `scope.systemPrompt` 形状的宿主 |
| **control** | `src/control/index.ts:8-79`；浏览器子入口 `client-errors.ts`、`http-client.ts`、`diagnostic-text.ts` 由矩阵白名单约束，不包导出 | `node:path`（`writes.ts:13`）；无第三方包、无 fetch 库 | 无 / 无 | 全部由注入依赖构成：`ControlDependencies` 九个字段，含可选的 `resolveProjectRoot`、`resolveProjectRootFor`、`resolveDshHome`、`resolveSelectionPolicy`、`resolveAssembly`（`core.ts:53-86`）；I/O 经 `ControlFileSystem`（`writes.ts:134-202`）；浏览器侧默认路由名与 marker 常量是 DSH 命名（`http-client.ts:29`、`client-errors.ts:11-14`） | 核心可被非 DSH 宿主直接调用（探针）；HTTP 适配器只依赖全局 `fetch`，但默认前缀 / marker 需改或配置 |
| **dsh/host** | `src/dsh/host/index.ts:10-37` | node 内置模块（`node:buffer`、`node:crypto`、`node:fs/promises`、`node:os`、`node:path`、`node:url`） | 运行期无 / 10 个文件 type-only `@deepseek-ai/cordis` | 结构读取 `ctx` 服务（`webServer`、`fs`、`systemPrompt`、`loader`、`connection` 等）；是唯一 DSH 接触层（`src/dsh/AGENTS.md:53`） | 不是 DSH-free 入口；其中 `dispatchControlRequest`（`wire.ts:135`）与 `handleControlRequest`（`ui-host.ts:89`）运行期无 DSH 包，但类型闭包带 Cordis，且命名空间写死（见 §5.1） |
| **dsh/client** | `src/dsh/client/index.ts`（slots 注册面）；`chunk-contracts.ts` / `chunk-loader.ts` / `observable.ts` / `agent-control-scope.ts` | 经 client 入口的 React（运行期 external）；自身无 node | 无 / 无（`@deepseek-ai/*` 零命中） | 语义上全是 DSH 适配：`ctx.slots` / `ctx.locale` / `ctx.effect` / `ctx.get`（`index.ts:116-161`）、`ctx.get('workspaces' | 'sessions')`（`agent-control-scope.ts:11-17`）、构建期 `require.async` 缝（`chunk-loader.ts:14-27`） | 文件本身可 import，但除 `chunk-contracts`（纯类型）与 `observable`（结构形状）外，不适合独立宿主当通用接口复用 |

补充：全量 AST 扫描未发现 `src/` 中任何运行期 `@deepseek-ai/*`；`dsh/host` 之外没有任何 `@deepseek-ai/*` 的 type import 或类型查询。`scripts/checklist/matrix.mjs:72-91` 的矩阵规则与现状一致：client / dsh/client 禁止第三方案外宿主包，`dsh/host` 只准 type-only Cordis（`:198-208`）；`src/dsh/AGENTS.md:53` 也声明宿主包不运行期 import。

### 2.2 已经可被非 DSH 宿主调用的接口（已验证 / 事实）

- **control core（已实测）**：`createControlCore`（`src/control/core.ts:172-256`）提供 `snapshot`（`:176-210`）、`compose`（`:212-218`）、`plan`、`commit`、`applyRegistryEdit`（`:229-242`）、`invalidate`、`composeSession`、`chainReport`（`:253-255`）；另有 `createAgentDocPort` 绑定文档读写（`:437-444`）、`planDirtyEdits`（`:385-422`）。依赖全是接口：`agentRegistry` / `aliasRegistry`（`AgentRegistry` / `AliasRegistry` 契约，见 `src/contract/types.ts:124-133,285-303`）、`fileSystem: ControlFileSystem`、根与 home 解析回调。**注意**：`resolveDshHome` 是必需字段（`core.ts:68`），`resolveScope` 在未显式传 `cwd` 时调用 `resolveProjectRoot?.()`（`:157-169`）；独立宿主需自己给出 workspace / home 语义。探针用 `createNodeControlFileSystem()` 与 `resolveProjectRoot: () => workspace` 即可工作。
- **文件 provider（已实测）**：`createAgentProviders`（`src/providers/registry.ts:19-65`）+ `createFileSystemAgentProvider`（`src/providers/fs/source.ts:42-75`）+ `createAgentRegistryService`（`src/catalog/discovery.ts:93-290`）+ `createAliasRegistryService`（`src/catalog/alias-registry.ts:102-208`）。文件 provider 只列出根的直接子项并读取 `<name>/<name>.agent.md`（`source.ts:51-74`），根由 `resolveRoot` 按每次查询注入，fs 端口按 `selectFileSystem` 选用（`:37-39`）；同一套算法可换内存端口。探针用 `createNodeFileSystem()` + project provider 成功发现、编辑、提交。
- **registry 写入（已实测）**：`control.applyRegistryEdit` 支持七种 `RegistryEdit`（`setAvailable` / `setSysPrompt` / `remapAlias` / `deleteAlias` / `deleteModel` / `addAlias` / `addModel`，`src/control/types.ts:139-161`）；写前按 `aliasRegistryLayers(projectRoot, dshHome)` 找目标层文件（`src/control/registry-edit.ts:145-155`），built-in / synthesized 条目只读（`registry-edit.ts:160-175`；`model-entry.ts`）。探针的 `addAlias` 成功改写了 `.dsh/agents/registry.yaml`。**限制**：层路径写死 `.dsh/agents/registry.yaml` 与 `$DSH_HOME/agents/registry.yaml`；若独立宿主不复用这套目录 / home，需扩展或替换 `aliasRegistryLayers` / `resolveDshHome` 语义。
- **prompt preview 的可复用部分与不可复用部分**：纯函数 `planAssembly`、`buildPromptSegments`、`emptyPromptSegments`、`promptSegmentParts` 与 `PromptSegmentsView` / `PromptPreviewView` 等 DTO 都是 DSH-free 的（`src/assembly/index.ts:8-30`；`src/contract/prompt-preview.ts`；`src/contract/prompt-preview-route.ts:297-326`）；`previewViewOf` 只是搬字段（`src/control/preview.ts:40-53`）。但真正的预览读面 `createPromptPreview` 在 `src/dsh/host/prompt-preview.ts:144-150` 起，实际执行要读 `ctx.get(AGENT_CONTROL_SERVICE)`、`ctx.get(AGENT_LIVE_AGENTS_SERVICE)`、`systemPrompt.assemble()`、`ctx.get('loader')` / `agentPresets` / `PROMPT_LEDGER_SERVICE` 等（`:156-250,439-520`），并引入 Cordis 类型；**非 DSH 宿主不能直接调用 `createPromptPreview`**，只能自己产出 assembly 输入后复用投影函数，或标为不可用。独立编辑器去掉 registry 页后，列表 / 编辑器路径本身不需要 prompt preview。
- **内存与 HTTP 客户端**：`createMemoryControlClient`（`src/control/client.ts:67-147`）与 `createHttpControlClient`（`src/control/http-client.ts:46-145`）都实现 `ControlClient`（`client.ts:37-48`），可用于无 DSH 宿主的进程内 / REST 适配；前者 `promptPreview` 在未注入 preview 时如实 503（`client.ts:137-147`），后者默认路由前缀 `agent-atelier`、自动带 marker header（`http-client.ts:29,62-69`）。

### 2.3 包导出面、根入口与类型面（已验证）

- `package.json:9-33` 的 `exports` 没有 DSH-free 域子路径。`./providers/fs`（`:26-29`）指向 `lib/dsh/host/providers.js`，这是 `applyProviders`（Cordis 插件行，见 `src/dsh/host/providers.ts:68-162`），**不是** `src/providers/fs/index.ts` 的 Node fs / provider 适配器；名字非常容易误用。
- 根入口 `src/index.ts` 运行期从 `./dsh/host/index.ts` re-export `apply`、`applySummon`、`optionalFileSystem`、`BUNDLED_AGENTS_DIR`、`SUMMON_TOOL_NAME`（`:17`），类型从 `dsh/host` 导出 `SummonPluginConfig`（`:18`），因此根入口的类型闭包包含 `@deepseek-ai/cordis`。根入口也只导出少数域函数（`createControlCore`、`createAgentRegistryService` 等，`:8-18`），没有 `createHttpControlClient` / `createNodeFileSystem` / `createNodeControlFileSystem` / `createFileSystemAgentProvider` / `resolveModelChain` 等桥接所需导出。
- `package.json:55-66` 还有 DSH 元数据 `dsh.bundle.patch`、`dsh.client.inject`；`peerDependencies`（`:68-86`）与 `devDependencies`（`:87-156`）列出大量 `@deepseek-ai/*`。即使运行期不 require 它们，独立宿主若直接依赖这个包，安装 / 类型层面仍会被 DSH 包清单绑定。
- `tsconfig.build.json:8-9` 的 `tsc` 只构建 `src` 并排除 `src/client`、`src/dsh/client`；服务端 `lib/{contract,yaml,catalog,resolve,providers,assembly,control,dsh}` 是实际存在的构建输出（本仓 `lib/` 未入库），所以「加 DSH-free 子路径」在产物层面并非无文件，但改变 `exports` 按 ADR-0008 需独立 ADR 与人工确认（`docs/adr/0008-domain-package-layout.md:61`）。
- 构建后的运行期 JS 没有 `@deepseek-ai` import；11 个 `lib/dsh/host/*.d.ts` 有 `@deepseek-ai/cordis` type import。换句话说：**「运行时无 DSH 包」成立；「类型面 / 包清单无 DSH」目前不成立，且没有公开的 DSH-free 子路径。**

## 3. 客户端侧 DSH 耦合审计

### 3.1 耦合点清单（逐项、含落点）

| 耦合点 | 事实 | 独立宿主的影响 / 需要的缝 |
| --- | --- | --- |
| `window.__ModuleLoader__.load` | 源码运行期不出现；只在构建脚本生成的包装里（`scripts/build-client.mjs:157-180`、`scripts/build-chunks.mjs:38-46`），说明在 `src/dsh/client/chunk-contracts.ts:6-9`；现有产物都以此开场（`test/client-build.test.ts:181-196,213-217`）。 | 独立宿主用 Vite 原生加载时不应产生 / 不依赖这个全局；产物级耦合目前只影响「直接拿 `lib/*.js` 当 ESM 用」的路线——该路线不可行。 |
| `require.async('./client.<name>.js')` | 源码 `chunk-loader.ts:14-27` 三个 loader 全部直接 throw；构建脚本把该模块替换为 `localRequire.async` 转发（`scripts/build-client.mjs:137-145`），并把 `localRequire.async = require.async` 接上模块加载器（`:174`）。现有主包产物含三行替换（实测）。 | 独立 Vite dev / build 若原样加载源码，会命中 throw。需要新的 DSH-free loader 实现（原生动态 `import()`）；或改调用方注入 loader。当前 import `chunk-loader` 的是 `page.tsx:37`、`editor-mount.tsx:17`、`registry-mount.tsx:15`（3 个文件）。 |
| 平台模块（react / cordis / zustand / slots / locale） | 运行期 external 只有 React 运行时面：主壳与 list / registry 产物 require `react` 与 `react/jsx-runtime`（`scripts/jsx-runtime.mjs:28-29`；本次 temp 重建实测）；editor chunk 零 external require。源码没有 `cordis` 运行期 import（Cordis 仅在 `src/dsh/host` type-only）；`zustand` 在 `src/` 的 import 数为 0（只在 `package.json:155` 声明）；没有 `@deepseek-ai/dsh-client-locale` / slots 包 import。 | 独立浏览器宿主只需提供 React（与 JSX runtime）、CodeMirror / TanStack 随 chunk 打包；不需要 Cordis / zustand / DSH locale / slots 包。 |
| `ctx` 服务（slots / locale / effect / get / workspaces / sessions） | 只在 `src/dsh/client/`：`index.ts` 的 `ctx.slots.inject/register`、`ctx.locale`、`ctx.effect`、`ctx.get`（`:91-161`；`ClientSlots` `:91-113`；`ClientContext` `:116-124`）；`agent-control-scope.ts:11-17` 的 `ctx.get('workspaces')` / `ctx.get('sessions')`。泛 client 层只收 props：`AgentControlPageProps`（`agent-control-page.tsx:26-31`）、`ScopeSource`（`workspace-scope.ts:52-56`）、`t` 座位（`chunk-contracts.ts:53-88`；`locales/index.ts:34-39`）。 | 独立宿主可直接渲染 `AgentControlPage` / 自建壳并传 `scope` + `t`，无需 slots / ctx；若复用 `dsh/client/index.ts` 才需要 slots / locale / effect / get 的最小宿主。当前没有任何通用 slot 抽象可供独立复用。 |
| control HTTP 客户端 | `AgentControlPage` 在 `useState(createHttpControlClient)` 中创建默认客户端（`agent-control-page.tsx:33-35`）；默认相对 base URL 是 `agent-atelier`（`http-client.ts:29,46-48`），mutation 发 `x-dsh-agent-atelier: 1`（`client-errors.ts:11-14`；`http-client.ts:62-69`）。服务端 wire 的路由根也是 `/agent-atelier`（`wire.ts:60-72,98-107`），并强制 JSON + marker（`:142-155`）；`cwd` 通过 query / body 透传（`http-client.ts:58-68`）。 | HTTP client 实现本身 DSH-free（只用 `fetch`），但默认命名空间写死且页面无法注入自定义选项；独立命名空间需要可配置 base URL / marker / 路由前缀（或新写独立 client）。初版沿用 control 线协议时，服务端应实现同形 REST（§5.1）。 |
| chunk contracts | `chunk-contracts.ts` 只 import type（`src/dsh/client/chunk-contracts.ts:24-26`：contract / control / client）；无运行期依赖。它定义 `EditorBlock` / `DocumentEditorOptions` / `EditorChunk` / `AgentListViewProps` / `ListChunk` 等（`:28-137`）。25 个 `src` 文件 import 该路径。 | 形状本身 DSH-free，但路径在 `src/dsh/client/` 下且依赖 `src/client/index.ts` 的翻译类型；独立包应把它移到中性位置 / 新共享包，或至少在独立构建里做明确路径映射。 |
| 样式、主题变量与命名空间 | 样式全部以 `.agent-atelier-page` 作用域锚定（`src/client/features/styles.css:3,8,23`），使用 `--dsw-*` / `--dsh-*` 主题变量（如 `:47,72,195`）；类名前缀 `dsh-agent-atelier`（`src/client/ui-core/class-names.ts:16`），页面根类 `agent-atelier-page`（`:19`）；工作空间记忆键 `dsh-agent-atelier/workspace-scope/v1`（`workspace-scope.ts:92`）；翻译命名空间 `agentAtelier`（`locales/index.ts:24`）；部分文案含 DSH / `.dsh` / `/agent-atelier/chain` / 「Agent Atelier」（`locales/zh.ts:11-16,88-90,556-563`；`locales/en.ts:13-14,537-544`）。 | 独立命名空间必须处理这些字面量；复用现有样式需要提供 DSH 主题变量或重写颜色 / 圆角 token；复用字典需要改标题 / 层标签 / 路由说明，或新建字典并接受 `AtelierKey` 类型联动。 |
| CSS 注入方式 | 主壳 `import * as pageStyles from './styles.css'` 后调用 `pageStyles.ensure?.()`（`agent-control-page.tsx:11,40`）；`ensure` 是 `scripts/build-client.mjs:53-79` 在内联 CSS 模块里生成的导出，不是标准 CSS 模块能力；样式带 `data-plugin="dsh-agent-atelier#page"` 标记（`:53`）。chunk 只挂类名，不注入样式（源码无 CSS import）。 | 独立 Vite 宿主应直接 import `styles.css`（或复制一份重命名作用域）；不要依赖 `ensure`；chunk 的样式依赖主宿主全局提供。 |
| UI slots | 仅 `src/dsh/client/index.ts` 两个注册：`sidebar.panellist` 行与 `main` 面板（`:130-161`）；`SlotOwnerProps` 镜像两个 slot 的 owner props（`:56-61`）；`inject = ['slots','locale']`（`:127`）。 | 独立实例不需要 slots；直接挂载 `AgentControlPage` 或只用 editor/list chunk 自建壳。若未来需要可插拔布局，这是全新的 DSH-free 接口。 |

### 3.2 三个 chunk 与主壳：运行期依赖 / 产物形状（已验证）

| 入口 | 源码运行期外部依赖（AST） | 源码 JSX 节点 | 产物非相对 `require`（temp 重建） | 独立复用判断 |
| --- | --- | --- | --- | --- |
| `src/client/chunks/editor/index.ts` → `lib/client.editor.js` | `codemirror`、`@codemirror/lang-markdown`、`@codemirror/state`、`@codemirror/theme-one-dark`、`@codemirror/view`（`index.ts:10-16`） | 0 | 无（CodeMirror 全内联；`test/client-build.test.ts:223-235` 断言 react-free） | 直接可用：纯 DOM + CodeMirror，无 React、无 DSH；导出 `createDocumentEditor(container, options)`（`index.ts:250`），options 只含纯数据与回调。需宿主提供样式类与 `t` 座位。 |
| `src/client/chunks/list/index.tsx` → `lib/client.list.js` | `react`、`@tanstack/react-table`、`src/control/index.ts` 的纯函数 `evaluateAgentQuery` / `layerRankOf`（`index.tsx:12-27`；`rows.ts:11-13`） | 44 | `react`、`react/jsx-runtime`（TanStack 与 control 纯函数内联；无 node require） | 直接可用：导出 `AgentListView`（`index.tsx:95`）；props 为 `t` / `snapshot` / `selected` / `onSelect`（`chunk-contracts.ts:125-137`）；不需要 client / service 对象。需要 React 宿主与主 CSS。 |
| `src/client/chunks/registry/index.tsx` → `lib/client.registry.js` | `react` | 409 | `react`、`react/jsx-runtime` | 独立实例按裁决**省掉**；与独立范围无关。 |
| `src/client/index.ts` → `lib/client.js` 主壳 | `react`（类型闭包仅 React） | 728 | `react`、`react/jsx-runtime`；壳内 `chunk-loader` 被替换为 `require.async`（实测） | 泛 UI 源模块多为 DSH-free，但入口页面写死 HTTP / 注册表 / slot 适配；需要新壳或适配层（§3.3）。 |

补充事实：

- chunk 源码的运行期闭包严格说会经由 `control/index.ts` 桶入口碰到 `node:path` / `node:os`（`control/writes.ts:13`、`catalog/roots.ts:10-11` 等），本次 Vite 重建时出现 externalized 警告；但产物里没有 `node:` 运行期 require，三份 CJS 产物都只 require React 运行时面。独立 Vite 构建也会遇到同类警告；这不是 block，但说明 chunk 通过桶入口拉入了不必要的模块边界，若做独立子包可顺手收紧（不建议为此外改矩阵）。
- `test/client-build.test.ts` 的产物守卫检查的是 DSH 构建路线（`window.__ModuleLoader__` 形状、chunk 名规则、React external 与 react-free editor、互不依赖，`:169-312`）；它**不**检查独立宿主构建路线或「不依赖 DSH 包」。但其 `:287-311` 的 fake `require` 回放方式（只认平台 React 运行时面，其他 specifier 直接抛错）可复用到独立产物测试。

### 3.3 独立实例保留 editor + list、外围 Agent 资源管理器、省掉注册表时的复用边界

**可以直接原样复用的（事实）**

- `src/client/chunks/editor/**`（3 个文件）、`src/client/chunks/list/**`（4 个文件）的源码；对应的入口导出与 props 契约见 `chunk-contracts.ts:69-137`。
- 纯领域函数：`evaluateAgentQuery` / `layerRankOf`（`src/control/query.ts:18-72`，list chunk 已在用）、`diagnosticText`（`src/control/diagnostic-text.ts:42`，主壳/标题用）等；`contract` 的全部类型；字典 `zh` / `en`（若接受品牌文字待改）与 `trans-text` / `abortable-load` / `pane` 等泛 UI 原语（源码无 DSH 包依赖）。
- `src/client/ui-core/workspace-scope.ts` 的纯推导函数与类型（`WorkspaceRow` / `WorkspaceListLike` / `SessionListLike` / `ScopeSource`，`:20-56`；推导 `:198-231`）可作为可选的范围接口复用，但要看独立宿主是否愿意接受 DSH 的工作区 / 会话行形状。

**需要新 DSH-free 接口或薄适配的（事实 + 建议）**

- **chunk 契约的位置**：`chunk-contracts.ts` 已 DSH-free 于代码，但路径在 `src/dsh/client`、且 `ChunkTranslator` 绑着 `AtelierKey` / `AtelierDict` 联合类型（`:53-66`）。建议把它提取到中性共享包 / 新目录，并让 editor/list chunk 的 import 改指新位置；本次实测有 25 个源文件引用该路径。若由独立宿主直接以源码路径别名复用，也必须显式记录这条「独立包 → 本仓 dsh 路径」的例外，别让它进入 DSH-free 守卫盲区。
- **chunk loader**：独立宿主必须提供自己的 loader（Vite 动态 import 源入口，或用 `alias` 把 `src/dsh/client/chunk-loader.ts` 导到独立实现）。当前 `loadEditorChunk` / `loadListChunk` / `loadRegistryChunk` 的返回类型是 `Promise<EditorChunk>` 等（`chunk-contracts.ts:100-103,134-137,270-273`），新实现照此返回模块命名空间即可；`loadRegistryChunk` 在独立实例无人调用（注册表省掉），可不提供。
- **外壳**：`AgentControlPage` 写死默认 HTTP client 与 baseUrl（`agent-control-page.tsx:33-46`），且其内部 `AgentsWorkspace` 以四个页签、registry 挂载、registry 写通道、chain 诊断、preview 接线为骨架（`page.tsx:647-687`；`panel-header.tsx:32-37`）。两个可行路线：(a) 独立宿主新写壳，只复用 chunks + `ui-react` 原语 + 字典 / `t`；(b) 给 `AgentsWorkspace` / `PanelHeader` 参数化（注入 client / 页签集合 / 注册表插槽），但会把独立关注点引入 DSH 包，建议避免或另立 ADR。**本报告不替 #166 选定布局。**
- **workspace / scope**：`createAgentControlScope` 读 `ctx.get('workspaces')` / `ctx.get('sessions')`（`agent-control-scope.ts:11-17`），不可直接用于独立宿主。独立宿主可提供一个满足 `ScopeSource` 的对象：`readWorkspaces()` 返回单个合成 `WorkspaceRow`（`workspaceId` / `path` / `title` / `sessionIds: []` / `createdAt` / `updatedAt`），`readSessions()` 返回 `undefined`，`storage` 可省。按 `deriveChoice`（`workspace-scope.ts:198-231`）此时会走 `recentWorkspaceId`（无会话时用 `createdAt`）选中该工作区；`listStatusOf` 对缺失 `phase` 视为 `ready`（`:255-258`）。更简单的独立壳可以直接不引入工作区选择器。
- **locale 最小宿主面**：如果复用 `registerAtelierLocales` / `atelierTranslator`，只需一个满足 `AtelierLocaleFace` 的对象（`locales/index.ts:34-39`）：`register(namespace, locale, dict)` 与 `bind(namespace)`。函数 `registerAtelierLocales` 会注册 zh/en 两份字典（`:46-51`），`atelierTranslator` 返回 `AtelierT`（`:60-62`）；不需要 `ctx.slots` / Cordis。若新写独立壳，也可以自己实现一个函数型 `t` 并继续传 `ChunkTranslator` 兼容的座位（运行期只是按键查表；类型闭包要求 `AtelierKey` 兼容，除非同步放宽 chunk contract）。
- **样式与命名空间**：复用 `styles.css` 需要提供 `--dsw-*` / `--dsh-*` 变量或改写；独立命名空间要改 `class-names.ts`、CSS 锚点、存储键、locale namespace、页面标题与含 `/agent-atelier` 的文案（§3.1）。


## 4. Agent 资源管理器去掉注册表后的数据来源、字段与本地 provider 能力

### 4.1 list chunk 实际读取的数据与渲染字段（已验证）

- `AgentListView` 的契约只有 `t` / `snapshot: ControlSnapshot` / `selected` / `onSelect` 四项加回调（`src/dsh/client/chunk-contracts.ts:125-137`）。组件内部只用 `snapshot.agents` 与 `snapshot.findings`：`deriveRows(snapshot)`（`src/client/chunks/list/index.tsx:101`；`rows.ts:33-59`）、计数 `snapshot.agents.length`（`index.tsx:174,259`）。**没有**读取 `snapshot.models` / `aliases` / `registryLayers` / `assemblies` / `scope`，也没有调用 `chainReport` / `promptPreview`。
- 诊断计数来自 `snapshot.findings`（`rows.ts:33-59`）：`origin === 'cross-layer'` 的 `AliasFinding` 按 `severity` + `agentName` 计入（`:40-45`）；`origin === 'agent-scan'` 的 `AgentDiagnostic` 仅在 `diagnostic.agentName` 存在时计入，且 `unexpected-id` / `no-model-order` 按 hint、其余按 error（`:21-31,45-50`）；`origin === 'registry-layer'` 因没有 `agentName` 被跳过（`:51-53`）。**因此 `snapshot.findings` 必须包含 agent-scan 条目**；只把 `agentDiagnostics` 填上而 `findings` 为空，列表不会显示徽标（list 不读 `agentDiagnostics`）。
- 行内展示的字段全部来自 `AgentDefinition`（`src/contract/types.ts:63-98`）与计数：来源标签 `source`（`row-view.tsx:73`）、显示名 `name` 与 `agentName`（`:74`，`rows.ts:117-119`）、路径 `path`（`:76`）、错误 / 提示徽标（`:77-85`）、摘要 `description`（`:48,91-95`）、模型链（`modelOrder` 用 `→` 连接；否则显示 raw `provider/model` 列表；都没有时显示「未声明模型」文案，`:30-35`）、工具 `requiredTools`、技能 `skills`、`spawn`、`reasoningEffort`（`:38-46`）。排序轴 `name` / `layer` / `issues` / `models` 对应 `displayName`、`layerRank(row.agent.source)`、`errors * 10 + hints`、`modelCount(agent)`（`index.tsx:88-93`；`rows.ts:111-124`）。
- `modelCount` 只做 `modelOrder.length + model.length`（`rows.ts:121-124`）；模型链**不解析、不判健康、不读链报告**。链解析与健康 / 候选展示目前只在 registry chunk 的别名详情里通过 `onChainReport`（`chunk-contracts.ts:189-199,251-256`）出现，独立实例省掉 registry 后没有这条调用。
- 来源层的展示标签来自 `rows.ts:63-109`：`project-*` 归 workspace、`user-*` 归 user、`bundled` 归 bundled；具体翻译键按五种 `AgentSource` 写死（`list.layer.projectDsh` 等）。`zh` / `en` 文案直接写 `.dsh` / `~/.dsh`（`src/client/locales/zh.ts:88-90`；`en.ts:83-85`）。

### 4.2 去掉注册表后的 `ControlCore` 与诊断（事实 + 注意点）

- `ControlCore.snapshot` 会同时读 `agentRegistry.list`、`aliasRegistry.snapshot`、`aliasRegistry.layers`、`agentRegistry.diagnostics`、`aliasRegistry.diagnostics`，再拼出 `findings = agent-scan ∪ registry-layer ∪ inspectAliasRegistry`（`src/control/core.ts:176-210`）；`ControlDependencies` 把 `agentRegistry` 与 `aliasRegistry` 都定义为必填（`core.ts:53-58`）。**即使独立实例不要注册表页、列表也不看 models/aliases，`createControlCore` 仍需要一个满足 `AliasRegistry` 的依赖对象。**
- 两种落地方式都可行：(a) 继续用 `createAliasRegistryService`（`src/catalog/alias-registry.ts:102-208`）读本地 `.dsh/agents/registry.yaml`，但 UI 不展示模型 / 别名页；(b) 传一个空实现（`snapshot` 返回空 models/aliases，`layers` 返回空数组或按需，`getAlias` / `getModel` 返回 `undefined`，`diagnostics` 返回 `[]`，`invalidate` 空操作；形状见 `src/contract/types.ts:285-303`）。此时 `inspectAliasRegistry`（`core.ts:190`）只会因 agent 引用不存在的别名或 raw `model` 产生 finding（`alias-registry.ts:327-358`）。
- 若注册表整体省掉且**不**接 `readDefaultPair`：内置别名 `dsh-default` 不存在（`alias-registry.ts:218-236` 仅在 `readDefaultPair?.()` 有值时加入），而 `inspectAliasRegistry` 对引用它的 agent 报 `unknown-alias` error，提示文案明确说它只在宿主暴露可读 `agentDefaultModel` 默认对时存在（`alias-registry.ts:327-348`）。内置 agent `bundled/default/default.agent.md:4` 的 `modelOrder` 含 `dsh-default`，若独立宿主也注册 bundled 根，就会看到这条 error；要么给独立桥接器注入一个默认对，要么不注册 bundled 根 / 改文档。**这是数据语义耦合，不是包依赖。**
- raw `model:` 链会在接上 alias registry 时产生 `raw-model-escape` hint（`alias-registry.ts:349-358`），从而在 list 行计入 hints；不接 alias registry 则没有这条。若独立实例想保留诊断展示，建议保留 `createAliasRegistryService` 或由独立桥接器按同一 `inspectAliasRegistry` 产出 findings，而不是自己另写诊断规则。
- `snapshot.assemblies` 只在 `resolveAssembly` 提供时计算（`core.ts:346-369`），缺省为空对象；list 不读它，advisor 才会读（`src/client/features/advisor.tsx:129-134` 读 `snapshot.assemblies` / `findings` / `aliases` / `models` 等）。独立实例省掉 advisor / 注册表页时，不需要 assembly 服务。

### 4.3 本地文件 provider 能提供到什么程度（已验证）

- **能提供列表要的全部 `AgentDefinition` 字段**：`createFileSystemAgentProvider` 是通用适配器（`src/providers/fs/source.ts:42-75`），只需注入 `id` / `source` / `rank` / `trust` / `origin` / `resolveRoot(projectRoot)` / `selectFileSystem()`（`source.ts:25-40`）。它按 `<root>/<name>/<name>.agent.md` 读取（`:66`），目录条目直接列（`:51-61`）；发现层再解析 frontmatter 并投影为 `AgentDefinition`（`src/catalog/discovery.ts:196-246`），未知键保留进 `extra`（`:242`），`name` / `description` 有默认值（`:234-235`）。已知字段表是 `FRONTMATTER_FIELDS`（`src/yaml/frontmatter-fields.ts:33-44`：name / description / color / emoji / spawn / reasoningEffort / modelOrder / requiredTools / skills）加 legacy `model`（`src/catalog/frontmatter.ts:64-67,381-441`）；列表另外显示 `agentName`（目录名）、`source` / `origin` / `providerId`（provider 声明）、`path`（文档路径）、`extra`（`src/contract/types.ts:63-98`）。**模型链展示所需 `modelOrder` / `model` 由同一本地文件解析提供**（`discovery.ts:237-238`），不依赖 DSH 服务。
- **诊断也能由本地 provider 提供**：发现层对无效目录名、保留名 `default`、缺失 `<name>.agent.md`、扁平误放文档、不可解析 frontmatter 产生 `AgentDiagnostic`（`discovery.ts:128-192,199-231`；ADVISORY_CODES `:44-45`），并保留 `providerId`（`:136-144` 等）；这些由 `createAgentRegistryService` 的 `diagnostics` 返回、经 `ControlCore.snapshot` 进 `findings`（`core.ts:187-191`）。`AgentDocumentError` 只对 `trust === 'trusted'` 根的非 advisory 诊断抛出（`discovery.ts:115-119`）。本地文件和 Node fs 足以产生这些诊断。
- **根与层的限制**：默认「四根 + bundled」表在 `src/dsh/host/providers.ts:92-149`（project `.dsh/agents` / `.agents/agents`、user `$DSH_HOME/agents` / `$DSH_AGENTS_HOME/agents`、bundled 目录由 `BUNDLED_AGENTS_DIR` 定位，`:44-49`），不在 `src/providers/fs` 域，独立桥接器要自己决定注册哪些根。`AgentSource` 只有五种固定字面量（`src/contract/types.ts:24`），`AGENT_SOURCE_RANK` 固定 100/200/400/500/600（`src/contract/layers.ts:16-22`）；列表的层标签 / 筛选 / 排序也按这五种写死（`rows.ts:63-109`；`index.tsx:217-221`）。若独立实例想用自定义根名或层语义，需要改 `AgentDefinition.source` 的契约或复用现有五种名字（建议 #166 明确）。**本地文件 provider 只读目录、读文件、存在性检查，不递归、不支持其他格式、不做文件监听**（`source.ts:51-74`；端口 `src/catalog/ports.ts:32-39`）。
- **文件变更感知**：没有 watcher；发现层按项目根懒加载并缓存，`invalidate()` 是唯一主动失效入口（`src/catalog/discovery.ts:267-289`；`src/catalog/AGENTS.md:68`）；`AgentProviders.onChange` 只在注册 / 注销 / provider 调 `control.invalidate` 时触发（`src/providers/registry.ts:58-63`）。独立宿主在外部改文件后需要显式 `invalidate` 或由桥接器触发重新读（本地文件 provider 本身不通知）。
- **探针已验证**：只用 `createAgentProviders` + 一个 project-dsh 文件 provider（无 DSH 包、无 Cordis）即可得到 `snapshot.agents` 含 `alpha`（source `project-dsh`、`modelOrder [fast]`、路径为临时工作区文件）、`snapshot.models` / `aliases`、`compose` 的两个块、`commit` 与 `applyRegistryEdit` 成功落盘（§1.2）。


## 5. 独立桥接器与文件资源管理器需要的 DSH-free 接口

### 5.1 服务端桥接器（事实 + 建议）

**可直接复用的核心（事实）**

- `createControlCore` 的核心组合就是 `createAgentProviders` + `createFileSystemAgentProvider` + `createAgentRegistryService` + `createAliasRegistryService` + `createControlCore`；全部可在无 DSH 包的 Node 进程里直接调用（§1.2 已验证）。文件读写用 `createNodeFileSystem` / `createNodeControlFileSystem`（`src/providers/fs/node.ts:8-28`；`write.ts:21-39`）；写端口有原子替换 — 临时文件、rename、写后重读（`src/control/writes.ts:182-202`），冲突由 `baseText` 比对拦截（`:143-174`）。
- **HTTP wire 的可复用边界**：`dispatchControlRequest` 是「验证信封 → 调 `ControlCore` → 序列化」的分发器（`src/dsh/host/wire.ts:135-182`），入参 `ControlDispatchInput` 见 `:110-126`，支持 state / compose / chain / plan / commit / registry / invalidate / prompt-preview 八个路由（`:96-107,159-177`）；`handleControlRequest` 是 Node `IncomingMessage`/`ServerResponse` 的传输适配（`src/dsh/host/ui-host.ts:89-133`），`RouteDependencies` 见 `:46-51`。两者运行期都没有 DSH 包 import。
- **但有三处 DSH 绑定**：(1) 路由根 `CONTROL_BASE_PATH = '/agent-atelier'` 与固定路径表（`wire.ts:60-72,98-107`）；(2) mutation marker 固定 `x-dsh-agent-atelier: 1`（`src/control/client-errors.ts:11-14`，`wire.ts:142-146` 强制）；(3) `wire.ts` / `ui-host.ts` 的类型闭包经 `prompt-preview.ts:45` 引入 `@deepseek-ai/cordis`（§1.1 实测），且 `applyUiHost` 依赖 `ctx.get('webServer')` / `ctx.get('connection')` / `ctx.effect`（`ui-host.ts:58-85`）。`handleControlRequest` 的 `RouteDependencies.preview` 还是必填（`:46-51`），独立宿主若不做 prompt preview 需要一个返回「不可用」的 preview 实现（或把预览分支拆出）。

**建议（待 #172 裁决，不代其定稿）**

- 把 `dispatchControlRequest` 及其校验 / 状态映射抽到 DSH-free 的桥接层（或在独立宿主侧按同一线协议实现，但会产生第二份规则）；路由前缀、marker header 做成可配置参数，独立命名空间不能照抄 `/agent-atelier` / `x-dsh-agent-atelier`。初版沿用现有 REST 保存路径时，`createHttpControlClient({ baseUrl })` 已支持改 `baseUrl`（`src/control/http-client.ts:32-41`），但 `AgentControlPage` 不暴露配置（`agent-control-page.tsx:35`），需要新壳或页面参数化；marker header 只能改代码 / 配置（目前是导出的常量，客户端与服务端各引用一份）。
- prompt preview 在独立桥接器初版可以按「不可用 / 503」处理（`wire.ts:199-202` 已定义 preview 未挂时 `503 unavailable`），因为列表 / 编辑器不需要它；这与 #166 / #172 的「哪些能力不可用」矩阵一致。若以后要支持，需在独立宿主实现自己的 assembly 输入并复用 `buildPromptSegments` / `emptyPromptSegments`（§2.2）。
- **安全与 workspace 约束**（事实）：`readCwdValue` 只校验类型 / NUL / 长度 / 是否绝对路径，任何绝对路径都接受（`wire.ts:377-385`），非字符串才是 400；`resolveScope` 直接把该 `cwd` 交给 registry / write（`core.ts:157-169`）。独立宿主要「仅本机、无鉴权」时，若原样复用这套接口，一个本地客户端可以指定任意绝对路径来扫描 / 对 agent 文档做 compose / plan / commit，或通过 registry 编辑写到项目层（`registry-edit.ts:145-155`；`writes.ts:143-174` 写入 `entry.file`）。**需要新的 workspace 根 / 路径归属校验，把可访问路径限制在启动时传入的工作区（并处理符号链接 / 路径规范化）**；marker header 是 CSRF 防线，虽名字要改，语义建议保留；无鉴权、仅绑定 `127.0.0.1` 是部署约束，不是协议内校验。独立宿主具体的安全边界是否要求只允许启动工作区、是否允许用户全局 home，应由 #172 裁决。

**文件资源管理器需要的新接口（事实 + 建议）**

- 现有的两个端口不足以覆盖文件资源管理器：`AgentFileSystem` 只有 `listDirectory`（直接子项 + kind）/ `readTextFile` / `pathExists`（`src/catalog/ports.ts:32-39`）；`ControlFileSystem` 只有 `readTextFile` / `ensureDirectory` / `writeNewFile` / `renameFile` / `removeFile`（`:70-85`）。它们没有递归目录树、文件元数据（size / mtime / 类型）、二进制 / 编码处理、任意文件删除 / 重命名、创建目录、外部变更订阅；而且写端的 `writeNewFile` 是「排他新建临时文件」原语，由 control 的 `atomicWriteFile` 使用（`writes.ts:182-202`），不适合直接暴露成通用文本保存。
- **建议**为新文件资源管理器定义独立于 `AgentFileSystem` 的桥接接口（名字与形状留给 #172）：目录树（按需展开 / 隐藏项策略 / 符号链接策略）、文件元数据、文本读取（大小 / 编码 / 二进制拒绝）、保存（原子写、`expected` 基线 / mtime 或哈希的冲突拒绝）、创建 / 重命名 / 删除（文件与目录）、路径 containment（相对 workspace 根）。不要把 `AgentFileSystem` 扩成通用文件管理器——它同时服务发现与 provider，保持三个读原语能让内存端口与 DSH host fs 适配保持简单；也不建议把 read / write 混进 `AgentFileSystem`。
- **两类保存语义要分开**：agent 文档应继续走 `compose → plan → commit`（块级结构、frontmatter 校验、`baseText` 冲突检测、原子写，`control/writes.ts:42-202`；`control/core.ts:212-227`）；文件资源管理器里的任意文本文件目前没有对应接口，需要自己的读取 / 保存 / 冲突 / 编码语义。**editor chunk 只认识 agent 文档的两块 `frontmatter` / `prose` 与 fence framing（`chunk-contracts.ts:28-88`；`src/client/chunks/editor/index.ts:250-395`），不是通用纯文本编辑器**；若要打开并编辑任意文件，需要新的编辑组件或在 chunk 上扩 mode（后者会动 `chunk-contracts` 与 editor 的边界）。地图 #162 的 Not yet specified 已列「文件资源管理器的细节：外部改动/冲突、编码与二进制文件、未保存草稿、创建/重命名/删除的边界」，本报告不替它决定。
- **没有 watcher / 外部变更通知**：控制层只有显式 `invalidate()`（`src/catalog/discovery.ts:286-289`；`src/control/core.ts:244-247`），`AgentProviders.onChange` 不监听文件系统（`src/providers/registry.ts:58-63`）。独立宿主若依赖外部改文件的实时刷新，需要自己加文件监听 + 失效通知 / 重读机制，或在初版明确「刷新按钮 / 显式 reload」契约。

### 5.2 客户端最小宿主面（事实 + 建议）

- **直接挂载的最小面**：`AgentControlPage` 的 props 只有 `scope: ScopeSource` 与 `t: AtelierT<AtelierKey, AtelierDict>`（`src/client/features/agent-control-page.tsx:26-31`）。它不需要 `ctx` / Cordis / slots；`AgentsWorkspace` 也不需要（它只是收 `client` / `scope` / `t` 等 props，`page.tsx:69-87`）。真正的断点是它内部创建 HTTP client（`:35`）与注册表页签 / 写通道 / preview 接线（`page.tsx:647-687`）：独立宿主不能直接拿 `AgentControlPage` 改配置，因为它没有 client / baseUrl 注入；可以直接复用 chunks + `ui-react` 原语，或先参数化这个页面（建议新壳，原因见 §3.3）。
- **最小 locale 宿主面**：`AtelierLocaleFace` 只有 `register` 与 `bind` 两个方法（`locales/index.ts:34-39`）；`registerAtelierLocales` 注册 zh / en（`:46-51`），`atelierTranslator` 返回座位（`:60-62`）。不需要 DSH 的 locale 包或 `ctx.locale`；若独立壳自造 `t`，只要运行期满足 `ChunkTranslator` 的按键查表行为即可（类型层面见 §3.3 对 `AtelierKey` 的说明）。`trans-text` 的未注册键报告逻辑依赖宿主 `t` 「查不到键返回键名（不抛）」这一契约（`src/client/ui-react/trans-text.tsx:118-134`）；独立宿主自造 `t` 需保持同样行为，否则不会触发它的告警 / 可能显示异常。
- **最小 workspace / scope 面**：如 §3.3 所述，可用 `ScopeSource` 的结构实现（单工作区 + 无 sessions + 可省 storage）或独立壳不用工作区选择器。若要沿用 DSH 的 `deriveChoice` 规则，需要一个 `WorkspaceRow`（`workspace-scope.ts:20-27`）和 `ObservableSnapshot` 形状（`src/dsh/client/observable.ts:10-22`）；不需要 `ctx.get`。注意存储键目前带 `dsh-agent-atelier`（`workspace-scope.ts:92`），独立命名空间应换键或不用 storage。
- **不需要 slots**：`ClientContext` / `ClientSlots` 只属于 `src/dsh/client/index.ts`（`:91-124`）；独立宿主不实例化它，就不需要实现 `ctx.slots` / `ctx.effect` / `ctx.get`。如果独立壳想要插件化扩展，需要全新设计，当前没有 DSH-free 的 slot 契约（§3.1）。
- **chunk 加载**：独立宿主实现自己的 `loadEditorChunk` / `loadListChunk`（返回 `EditorChunk` / `ListChunk`，`chunk-contracts.ts:100-103,134-137`），用 Vite 动态 import 指向 `src/client/chunks/editor/index.ts` 与 `src/client/chunks/list/index.tsx`；或在 Vite 配置里把源码的 `chunk-loader` 路径 alias 到独立实现。不要加载 DSH 的 `lib/client.*.js`（它们是 `window.__ModuleLoader__.load` 包装的 CJS/IIFE，`scripts/build-chunks.mjs:38-47,59-101`；DSH 主包的 `require.async` 替换也只在 DSH 模块加载器里成立，`scripts/build-client.mjs:137-145`）。独立 Vite dev 可直接吃 TS 源码；生产构建应由独立宿主自己的 Vite 配置产生产物（构建迁移 / source map 属地图 #162 其他票）。
- **命名空间清单（独立实例必须改的字面量 / 行为）**：包名 `dsh-agent-atelier`（`package.json:2`；`scripts/build-client.mjs:23`）；类名前缀 `dsh-agent-atelier` 与页面根类 `agent-atelier-page`（`class-names.ts:16-19`；`styles.css:23` 等选择器）；工作区存储键 `dsh-agent-atelier/workspace-scope/v1`（`workspace-scope.ts:92`）；locale namespace `agentAtelier`（`locales/index.ts:24`）；HTTP 默认路由 `agent-atelier`（`http-client.ts:29`）与服务器 `/agent-atelier`（`wire.ts:60`）；mutation marker 头 `x-dsh-agent-atelier`（`client-errors.ts:11`）；slot 面板 id `agent-atelier`（`dsh/client/index.ts:34`，独立实例不用 slots 则无关）；页面标题 / 含 `/agent-atelier/chain` 与 DSH 说明的文案（`locales/zh.ts:11-16,556-563`；`en.ts:13-14,537-544`）；CSS 主题变量 `--dsw-*` / `--dsh-*`（`styles.css:47,72,195`）。**独立命名空间若要求不复用 `dsh-agent-atelier` / `agent-atelier`，这些都不是「配置一下」就完事，需要新壳或可配置常量 / 新字典 / 新样式作用域。**


### 5.3 如何自动验证「独立宿主不依赖 DSH 包」（建议，基于现状）

**现状守卫及其覆盖边界（事实）**

- `scripts/checklist/bundle.mjs:11-13,16-27` 只检查 `package.json` 的 `dependencies` 键中是否含 `@deepseek-ai/`；`peerDependencies`、`devDependencies`、`optionalDependencies` 不在检查内，也不检查运行期解析结果。
- `scripts/checklist/matrix.mjs:169-213` 是 AST import 矩阵，扫描 `src/` 各层的运行时与 type-only import（含类型查询、动态 import），禁止 `@deepseek-ai/*` 出现在非 `dsh/host` 层、禁止 `dsh/host` 运行期 Cordis、禁止 client / chunk 的 `node:*`；它是 DSH 包内部守卫，不检查独立包或独立入口的闭包，也不阻止从 `src/index.ts` / `src/dsh/host` 正常 import（矩阵允许合法路径）。
- `test/client-build.test.ts:169-312` 是 DSH 客户端构建产物守卫（`__ModuleLoader__` 注册形状、chunk 名、externals、fake `require` 回放），不覆盖独立 Vite 构建或独立宿主产物。
- `scripts/checklist/deps.mjs` 只检查已声明的 devDependency 是否安装。`vitest.config.ts` 还有把 `@deepseek-ai/dsh-client-*` 指到源码平面的解析插件与 jsdom 测试配置；这些是开发 / 测试基础设施，不是独立宿主运行时依赖。**没有任何现有守卫能证明独立宿主不依赖 DSH 包。**

**建议的独立守卫（可叠成独立包的 check，不必进本仓 `pnpm check`）**

1. **清单守卫（全字段 + 元数据）**：独立宿主 / 独立包的 `package.json` 在 `dependencies`、`devDependencies`、`peerDependencies`、`optionalDependencies`、`bundledDependencies` 均拒绝 `@deepseek-ai/*`；若与主仓共享 workspace / 锁文件，再扫 `pnpm-lock.yaml` 或生产依赖闭包确保没有 DSH 包被解析进来。不要复用现有 `bundle.mjs` 的单字段检查作为唯一依据。
2. **源码 AST 闭包守卫（runtime + type）**：从独立宿主的服务端入口、浏览器入口和复用入口出发，递归解析所有相对 import，覆盖 `import type`、`export type`、`import('…')` 类型查询、`typeof import('…')`、动态 `import()` 与副作用 import；对闭包内任何 `@deepseek-ai/*` 报错，并显式禁止独立入口落到 `src/dsh/host/*`、`src/index.ts`、`src/dsh/client/index.ts`、`chunk-loader.ts`（或至少把这些作为白名单例外逐条登记）。浏览器闭包另禁 `node:*`（可沿用 `matrix.mjs:194-197` 的规则）。本报告的 AST 脚本与 `matrix.mjs` 的 `scanImports`（`:110-154`）是现成起点，但矩阵根写死 `src`，独立入口需要新脚本或把扫描根参数化。
3. **类型层守卫**：独立 tsconfig 不安装 / 不解析 `@deepseek-ai/*`，运行 `tsc --noEmit`；这是必需的，因为 `wire.ts` / `ui-host.ts` / `prompt-preview.ts` 的类型闭包会经 `prompt-preview.ts:45` 碰到 Cordis type，即使运行期不 import。也可在独立 tsconfig 的 `paths` 把 `@deepseek-ai/*` 指向一个会抛错的类型桩来加速失败。（现状只靠 import 图推断，尚未实测。）
4. **构建产物守卫**：
   - 扫独立构建产出的全部 `.js` / `.css` / `.html`，拒绝 `@deepseek-ai/` 出现于 import / require / dynamic import（不要只查 `package.json`）；
   - 浏览器产物不应出现 `window.__ModuleLoader__.load`、`require.async`（独立加载通道是 Vite），不应要求未声明 external；若沿用 DSH 的 fake `require` 思路（`test/client-build.test.ts:287-311`），用只认宿主提供的 React 运行时面的 `require` 回放产物，其他 specifier 直接抛错，能抓住「多要一个平台外模块」；
   - 服务端产物扫 `import` / `require` / `import()` 中的 `@deepseek-ai/` 与 `src/dsh` 相关模块路径，确认没有残留；用独立构建产物跑一次启动冒烟。
5. **运行期空环境守卫**：在临时目录（无 `node_modules`）直接启动独立桥接器 / 导入源码或构建产物，跑 `snapshot → compose → plan → commit → chainReport`（本报告 §1.2 的探针即为原型）；或用 Node 的 loader hook 拒绝解析 `@deepseek-ai/*`，再跑同样的冒烟。它验证的是「交付时实际可加载」而不只是静态文件文本。浏览器端可在 e2e 或 JSDOM 加模块解析守卫，但按地图 #162，浏览器 e2e 用独立命令、不进 `pnpm check`。
6. **反向对照测试（防守卫空转）**：像本仓 `scripts/checklist/self-test.mjs` 那样，给守卫喂一个故意 `import '@deepseek-ai/dsh-tools'` 的 fixture，断言守卫会失败；再对一份合法独立源码断言通过。仅扫描文件存在 / 空结果不算证明。

## 6. 待裁决与未验证事项

**必须由 #166 / #172（或维护者）裁决的**

1. **包边界与导出面**：是新建独立包 / workspace 成员（本仓当前 `pnpm-workspace.yaml` 没有 `packages` 列表，属于单包仓），还是给现有包加 DSH-free `exports` 子路径？后者按 ADR-0008 需独立 ADR 与人工确认（`docs/adr/0008-domain-package-layout.md:61`），且要处理 `private` 与 DSH `peerDependencies`。若独立包直接 import 本仓源码，还需决定包间引用路径与类型解析方式。
2. **数据目录与语义**：独立宿主是否沿用 `.dsh/agents/registry.yaml`、`$DSH_HOME` 与 `dsh-default` / `AgentSource` 五值 / 层标签？还是引入中性目录 / 根名 / 无注册表模式？若去掉 alias registry，是提供空 `AliasRegistry` 还是继续用本地 `createAliasRegistryService`；是否注册 bundled 根（会带 `dsh-default` 文案）由 #166 定。
3. **独立命名空间清单**：§5.2 列出的包名、类名前缀 / 页面根类、存储键、locale namespace、HTTP 路由 / marker、slot 面板 id、标题与层标签文案、主题变量（§3.1、§5.2）。特别要确认复用的 `zh` / `en` 字典是改原文还是新建字典（后者会动 `AtelierKey` / `ChunkTranslator` 类型边界）。
4. **壳的复用方式**：新写独立壳（只复用 editor/list chunks + UI 原语）还是参数化 `AgentControlPage` / `AgentsWorkspace` / `PanelHeader`？地图 #162 已列「界面的视觉与交互形态、文件树 / Agent 列表 / 编辑器布局、快捷键、主题、打开文件夹与多工作区」为 Not yet specified；#166 要确认 registry 页、sections、advisor、prompt preview 不进独立实例（本报告确认 registry / sections / advisor 与 `AgentControlPage` / `AgentsWorkspace` 强绑定，prompt preview 只在 registry 页与 `dsh/host` 出现；`OperationHistory` 只依赖写报告 / plan，是否保留由 #166 定）。
5. **文件资源管理器的接口与交互**：新增目录树 / 文本读写 / 冲突 / 二进制 / 编码 / 监听 / 删除重命名边界；是否默认只允许启动工作区（安全与 `cwd` 校验）。editor chunk 不能直接做通用文件编辑器，需要新组件或在 chunk 上扩 mode，这一项最好在 #166 明确范围。
6. **桥接器协议与安全**：是否把 `dispatchControlRequest` 抽到 DSH-free 模块并参数化 route / marker，还是独立实现同形 REST；REST 资源形状与未来 RPC 边界（地图 #162 已说 RPC out of scope）；`createHttpControlClient` 是否作为独立客户端的实现基础（需可配置 baseUrl / marker，页面注入 client）；仅本机无鉴权时是否强制工作区归属校验。
7. **最小客户端宿主面**：独立实例不需要 slots 即可直接渲染 `AgentControlPage`，但若未来要插件化扩展，需另设 DSH-free 的 slot / extension 接口；locale 是复用 `AtelierLocaleFace` 还是更简的 `t` 提供函数；`ScopeSource` 是要单工作区还是多工作区 / 最近打开列表（当前 DSH 的 `SessionListLike` / `retainedBy.mainView` 形状是否保留）。
8. **prompt preview / assembly 能力**：纯投影函数与 DTO 可用，但真正的 DSH 预览读面不能复用（§2.2）；#172 的能力矩阵应明确标为不可用，或另立任务让独立桥接器产出 assembly 输入。列表 / 编辑器路径不需要它。
9. **验证落地**：选择哪些守卫进独立包 / 仓库的哪个位置（#166 / #172）；是否需要为 `src/dsh/host/wire.ts` 的「类型带 Cordis」做一次实际 `tsc` 隔离验证（本报告未跑）。地图 #162 已定浏览器 e2e 不进 `pnpm check`，构建 / source map 相关断言属其他票。

**本次研究未验证 / 留给人确认的**

- 未运行 `pnpm run check`、`tsc --noEmit`、`vitest` 或任何真实 DSH 宿主 / 独立 Vite dev / 浏览器 e2e；「独立宿主可跑」由 `/tmp` 源码探针与静态闭包支持，未经过完整包构建与类型检查的端到端验证。
- 未验证 `AgentControlPage` 去掉注册表页签后在新壳中的实际渲染；本报告的复用结论是源码接口层面的事实，不是已实现的原型。
- 未检查浏览器实际视觉 / 可访问性变化（主题变量缺失、命名空间改名的 CSS 回归），未检查 source map / HMR 行为（属地图 #162 其他票）。
- 未在真实 DSH host 中调用 prompt preview，也未验证 `applyCore` 等 host 行；`dsh/host` 结论仅来自源码与类型闭包。
- 未读取或修改主工作区未提交的 `.vscode/launch.json`、`tsconfig.json` 改动；研究 worktree 基线是 `e88eb79`。

