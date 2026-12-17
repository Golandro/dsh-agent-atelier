# 宿主 API 表面的机械比对手段（跨 tag diff 与镜像探测点对账）

> 日期：2026-12-16。调研对象：研究票 #123（地图 #116「DSH 升版例行化」，支撑 #118 SOP 阶段划分与 #119 守卫边界）。
> 范围：升版时「宿主 API 到底变了哪些」这一步，能否**机械判定**；四个候选通道（宿主 d.ts 的跨 tag diff、generated cordis API catalog、本仓结构镜像的符号反查、已装包的 d.ts diff）各自能回答什么、不能回答什么。
> 性质：**通道实测与可行性判定**，不是裁决。#118 的阶段划分与 #119 的失败形态由那两张票定；本文只给「入口命令 + 实测输出形状 + 覆盖边界 + 误报/召回数字」。
> 方法：只读 git 探针 + 一次性 node 脚本（写在仓库外的临时目录，跑完即弃，未提交）；未改 `src/`；未跑 `pnpm run check` 与 vitest（只跑过 `node scripts/check.mjs` 的静态守卫一次作为基线，见第 8 节）。**LSP 实测不可用于 `scripts/**`**：`lsp_symbols` 对 `scripts/check.mjs` 报 `no LSP server is configured for files with the ".mjs" extension`，工作区 `find_symbol("runAnchors")` 返回 0 条；而同一调用对 `src/dsh/host/core.ts` 返回 57 个符号。故本文的脚本事实全部来自读文件与只读探针，**没有**用 grep 冒充符号查询。环境 `git version 2.47.3`、Node v24.22.3、TypeScript 6.0.3（仓库 devDependency）。

## 0. 一句话结论

**票面提的两条路（`git diff <old> <new> -- '**/*.d.ts'` 与 `git show <tag>:<path>.d.ts`）都不成立——宿主仓库根本不提交 d.ts，`lib/` 在 `.gitignore` 里。** 真正可用的机械表面是宿主自己生成的 **cordis API catalog**（`SERVICE_API` / `EVENT_API` / `TYPE_API`）：它在每个 tag 里都是一等公民、可纯 git 读、可无依赖 import，一次两版本的完整表面 diff 实测 **344ms**，能给出「服务删除 / 方法删除 / 签名变化 / 事件删除」四类清单。**但镜像 ↔ 宿主符号的对账只能覆盖 13 个 `typeof` 探测点里的 4 个**：镜像里的服务名大多不是通过 `ctx.get('literal')` 绑定的，自动归属到 service key 的探测点只占 31%；按「方法名是否出现在 catalog 全局并集」判定的误报率是 13%（含 `TYPE_API` 则 4.3%），可它对真实改名的召回只有 **1/4**——同名不同家会互相掩护。所以 #119 提的那条「紧邻 `throw` 或在允许名单」是**可实现且零误报**的，但它守的是「代码形状」而不是「宿主 API 还在不在」，允许名单不能为空（11 个探测点里 9 个需要进名单）。

## 1. 问题 1：跨 tag 的 API 表面 diff 可行性

### 1.1 票面两条命令的实测结果：都读空

宿主 d.ts **不在版本库里**。`lib/` 是构建产物，被 DSH 自己的 `.gitignore` 忽略（该文件第 8 行是 `lib/`）。因此：

```sh
# 票面写法一：git diff <old> <new> -- '**/*.d.ts'
git -C /home/gg/repo/deepseek-harness diff --name-status dsh-v0.2.2-rc.1 dsh-v0.3.0-rc.2 -- '**/*.d.ts' | wc -l
# → 25
```

25 个文件全部是 **CSS module 桩**，与宿主 API 表面无关：

```
A   packages/account/deepseek-chat-import/src/css-modules.d.ts
R100 packages/client/ui-settings-plugins/src/css-modules.d.ts -> packages/client/remote-connection/src/css-modules.d.ts
R100 packages/client/ui-dockkit/src/css-modules.d.ts -> packages/client/ui-account-notifications/src/css-modules.d.ts
...（共 25 条，全部 css-modules.d.ts / css.d.ts / client-assets/index.d.ts）
```

tag 里提交的 `.d.ts` 总数是 96，**没有一个**是 API 声明：

```sh
git -C /home/gg/repo/deepseek-harness ls-tree -r --name-only dsh-v0.3.0-rc.2 | grep -c '\.d\.ts$'
# → 96
git -C /home/gg/repo/deepseek-harness ls-tree -r --name-only dsh-v0.3.0-rc.2 | grep -c '^packages/.*/lib/'
# → 0
```

那 96 个的构成（按文件名聚类，实测）：

```
81 css-modules.d.ts      （CSS module 桩）
 3 index.d.ts            （claude-code-mods 示例、client-assets、client-build-environment）
 2 css.d.ts / 2 asset-imports.d.ts / 1 vite-env.d.ts / 1 styles.d.ts
 1 each: viewer-privacy-bridge / use-sync-external-store / typert-protocol /
         turndown-plugin-gfm / ripgrep / cordis
```

**逐类看下来，没有一个是宿主 API 声明**：它们是「第三方包没有类型」的环境声明（`@vscode/ripgrep`、`@joplin/turndown-plugin-gfm`、`use-sync-external-store`）、构建期注入的全局（`process.env.DSH_CLIENT_*`、asset URL）、以及测试 fixture 里的假 `cordis` 声明。唯一的 `cordis.d.ts` 在 `packages/typert/generator/tests/fixtures/type-model/`，是**测试替身**，`Context` 与 `Events` 都是空的。

```sh
# 票面写法二：git show <tag>:<path>.d.ts
git -C /home/gg/repo/deepseek-harness show dsh-v0.3.0-rc.2:packages/core/agent/lib/types/index.d.ts
# fatal: path 'packages/core/agent/lib/types/index.d.ts' exists on disk, but not in 'dsh-v0.3.0-rc.2'
# exit 128
```

注意这条失败是**响亮的**（exit 128 + 明确文案），不是 #121 里那种「静默读空」——因为它走的是 `git show <rev>:<path>` 而不是 `git -C <farm>`。但失败本身说明：**这条路在宿主仓库上永远不成立**，不是「换个 tag 就行」。

### 1.2 真正的机械表面：generated cordis API catalog

宿主把「服务 → 公开方法 → 签名 → 文档」的 AST 走查结果生成成一个 TS 数据文件，注释里写明它是 `cordis_inspect` 服务给模型的那份数据，且与 `docs/cordis-catalog` 同源：

- 老位置（≤ `dsh-v0.2.3-alpha.2`）：`packages/extensions/tool-cordis/src/api-catalog.ts`
- 新位置（≥ `dsh-v0.2.3-alpha.3`）：`packages/extensions/cordis-host-runner/src/api-catalog.ts`

**路径会随 tag 变**，所以必须 discover、不能 hardcode：

```sh
for t in dsh-v0.2.2-rc.1 dsh-v0.2.3-alpha.2 dsh-v0.2.3-alpha.3 dsh-v0.3.0-rc.2; do
  printf '%-20s %s\n' "$t" "$(git -C <repo> ls-tree -r --name-only "$t" | grep -E 'src/api-catalog\.ts$' | grep -v client)"
done
# dsh-v0.2.2-rc.1      packages/extensions/tool-cordis/src/api-catalog.ts
# dsh-v0.2.3-alpha.2   packages/extensions/tool-cordis/src/api-catalog.ts
# dsh-v0.2.3-alpha.3   packages/extensions/cordis-host-runner/src/api-catalog.ts
# dsh-v0.3.0-rc.2      packages/extensions/cordis-host-runner/src/api-catalog.ts
```

文件规模 1,079,470 字节（rc.2），导出五个常量：`SERVICE_API`（服务与方法签名）、`EVENT_API`（事件名与监听签名）、`TYPE_API`（类型声明原文）、`INHERITED_CTX_API`（`ctx.get` 等继承 API）、以及两个查询函数。`SERVICE_API` 的条目形状（`packages/extensions/cordis-host-runner/src/api-catalog.ts:83` 起）：

```ts
export const SERVICE_API: readonly ServiceApiEntry[] = [
  { key: 'agentDefaultModel',
    summary: 'Owns the default model selection independently of any Host or transport.',
    methods: [ { signature: 'currentSelection(): ModelSelection', description: '…', parameters: [], returns: '…' }, … ] },
  …
]
```

### 1.3 两侧快照能否只靠 git 拿到：能，三种都实测过

| 通道 | 命令 | 实测 | 是否写盘 |
| --- | --- | --- | --- |
| 读单个 blob | `git -C <repo> show <rev>:<path>` | exit 0，1,079,470 字节 | 否 |
| 存在性前置门 | `git -C <repo> cat-file -e <rev>:<path>` | 存在 exit 0；路径不存在 exit 128 | 否 |
| 整棵子树 | `git -C <repo> archive <tag> <path> \| tar -x -C <tmpdir>` | 45ms | 写到 tmpdir |

三个通道的失败形态都是**响亮的**，可以三态区分：

```sh
git -C <repo> ls-tree -r --name-only deadbeef…          # fatal: not a tree object，exit 128
git -C <repo> show <rev>:<不存在的路径>                  # fatal: path '…' exists on disk, but not in '…'，exit 128
git -C <repo> show <rev>:<存在的路径> | wc -c            # exit 0
```

**不需要检出、不需要装宿主 node_modules、不需要 vendor 树。** 这一点对 #118 很关键：阶段二可以在「依赖还没装好」的时候跑（#118 票面担心的正是这个污染）。

### 1.4 能不能得出改名/删除清单：能，实测输出形状

做法：`git show` 两个 rev 的 catalog → `ts.transpileModule` 去掉类型注解 → 动态 `import` → 按 `key` 分组比对成员名与归一化签名。计时实测：

```
dsh-v0.2.2-rc.1   git-show=9ms   transpile=150ms  import=12ms   services=107
dsh-v0.3.0-rc.2   git-show=13ms  transpile=139ms  import=18ms   services=138
total=344ms
```

真实的一次 pin → pin diff（`4b399c39` = `dsh-v0.2.3-alpha.2` → `3c8592f5` = `dsh-v0.3.0-rc.2`，即 #115 那次升版的实际两端）：

```
host surface 4b399c39a6 -> 3c8592f541  (services 120 -> 138)
  removed services (1): sessionFileReferences
  removed methods  (26): agentLoop.createAgent, agentLoop.resume,
    sessionController.initializeDefaultModel, sessionController.modelCatalog,
    sessionController.canOpenWorkspacePath, sessionController.workspaceDesktop,
    sessionController.openWorkspacePath, sessionController.workspacePathApplications,
    sessionFileReferences.list, sessionProjectionCache.cachedSnapshot, …,
    tools.executable, tools.resolve, tools.definitions, tools.schemas, tools.setExecutor
  changed methods  (11): configEditor.configuration, forge.register, forge.readiness,
    forgePanel.reviewDiff, forgePanel.diffBases, forgePanel.localCommits,
    forgePanel.changeRequestDiff, pluginManager.listBundles, sessions.prepare,
    tools.register, tools.get
  removed events   (2): agent-loop/config-start-failed, feedback/committed
  added: 19 services / 155 methods / 15 events
EXIT=1
```

**这张清单和 #115 实际修的九项对得上**：`tools.schemas` / `tools.resolve` 在 removed methods 里，`tools.register` / `tools.get` 在 changed 里（`register` 的 `options` 参数被删、`get` 的 `toolSet` 参数被删），`sessionProjectionCache` / `sessionProjections` 整批方法消失。也就是说：**「宿主 API 变了哪些」这一步是可以机械列出来的，而且列得比人手读 vendor 全。**

同一次比对的签名级变化（这是「改名之外」最有价值的一类，纯名字 diff 会漏）：

```
tools.register
  rc.1: register(definition: ToolDefinition, options: ToolRegistrationOptions = {}): () => void
  rc.2: register(tool: ToolDefinition): () => void
tools.get
  rc.1: get(name: string, scope?: ScopeKey, toolSet?: ResolvedToolSet): ToolDefinition | undefined
  rc.2: get(name: string, scope?: ScopeKey): ToolDefinition | undefined
```

跨 minor 的整表规模（`dsh-v0.2.2-rc.1` → `dsh-v0.3.0-rc.2`，作为「这张清单会有多长」的量纲）：

| 维度 | rc.1 | rc.2 | 删除 | 新增 | 签名变化 |
| --- | --- | --- | --- | --- | --- |
| 服务 | 107 | 138 | 2 | 33 | — |
| 方法 | 616 | 845 | 54 | 283 | 25 |
| 事件 | 88 | 113 | 2 | 27 | — |
| 类型 | 1206 | 1711 | — | — | — |

**54 条删除方法 + 25 条签名变化**——这就是「人手对一遍」的真实工作量，也是 20% 时间分账的来源。

### 1.5 副作用与坑

- `ls-tree` **不支持 `:(glob)` magic**：`fatal: :(glob)**/*.d.ts: pathspec magic not supported by this command: 'glob'`。`git diff` 支持，`ls-tree` 不支持——两者 pathspec 能力不对称，写脚本时别复用同一套 pattern。
- `git diff` 的 `packages/*/src` 这种**单星号跨目录**写法返回 0（`* ` 不跨 `/`），要用 `:glob` 或先 `ls-tree` 再过滤。
- 重命名检测会因文件太多被跳过：`warning: exhaustive rename detection was skipped due to too many files`（`renameLimit` 默认 1000，这里需要 3813）。**不要依赖 `R100` 前缀判「包搬家」**，用 `package.json` 的 `name` 字段自己建映射。
- catalog 本身有新鲜度门：DSH 的 `package.json` 里有 `verify-cordis-api: tsx scripts/gen-cordis-api.ts --check`（第 195 行），说明它是**生成物且被 CI 校验**，不会出现「文档和代码各说各话」。这是它比 d.ts 更可信的结构性理由。


## 2. 问题 2：本仓镜像 ↔ 宿主符号对账

### 2.1 镜像里到底声明了哪些宿主符号（可提取，且是 AST 级的）

`src/dsh/host/` 13 个文件 3051 行里，`Host*` 开头的接口共 **31 个**（ADR-0001 的结构镜像全部用这个前缀），其中**方法签名 23 个、属性签名 47 个**。用 TypeScript AST 扫一遍就能拿到完整清单，不需要人读：

```
Host* interfaces: 31   members total: 70   (method signatures 23 / property signatures 47)
```

服务名一侧同样可提取：`ctx.get('…')` 字面量 22 处、`ctx.inject([…])` 2 处、`ctx.provide(…)` 7 处（对应 7 个**本仓自有**服务键：`agentAssembly`、`agentPromptLedger`、`agentProviders`、`agentRegistry`、`aliasRegistry`、`agentControl`、`agentLiveAgents`）。把自有键剔掉，**本仓真正读取的宿主服务键是 12 个**：

```
agentDefaultModel  agentPresets  agents  connection  fs  loader
subagentModelSelection  subagents  systemPrompt  tools  webServer  workingDirectory
```

### 2.2 但「探测点 → 服务」的归属只能自动解析 31%

这是本节最重要的负面结论。11 个 `typeof x.method !== 'function'` 探测点里，只有 4 个能被「同一函数内的 `ctx.get('literal')` / `serviceOf(ctx,'literal')`」自动归属：

| 探测点 | 方法 | 自动归属到的服务键 |
| --- | --- | --- |
| `src/dsh/host/core.ts:163` | `allowedRoutes` | `subagentModelSelection` |
| `src/dsh/host/core.ts:233` | `currentSelection` | `agentDefaultModel` |
| `src/dsh/host/prompt-preview.ts:480` | `composedPreset` | `agentPresets` |
| `src/dsh/host/ui-host.ts:244` | `admit` | `connection` |
| `src/dsh/host/core.ts:215` | `plan` / `registerAssemblySections` | **解析不到**（键是 `AGENT_ASSEMBLY_SERVICE` 常量，且该服务是**本仓自有**） |
| `src/dsh/host/prompt-preview.ts:440` | `entries` | **解析不到**（`ctx.get('loader')` 在上一层函数 `readStaticConfig`，探测在内层） |
| `src/dsh/host/prompt-preview.ts:528` | `plan` | **解析不到**（服务键是常量 `AGENT_ASSEMBLY_SERVICE`） |
| `src/dsh/host/prompt-preview.ts:545` | `get` | **解析不到**（探测的是 context 自身形状） |
| `src/dsh/host/prompt-preview.ts:550` | `current` | **解析不到**（`agent.model.current`，不是服务；探测写作 `typeof current`，取值在 `:549`） |
| `src/dsh/host/providers.ts:64` | `registerAgentProvider` | **解析不到**（结构守卫，不是服务读） |
| `src/dsh/host/summon.ts:528` | `restrict` | **解析不到**（`agent.ctx.tools`，走 Agent 而非 `ctx.get`） |
| `src/dsh/host/summon.ts:577` | `ensure` | **解析不到**（`ctx.get('workingDirectory')` 在同函数，但探测写作 `workingDirectory !== undefined && typeof workingDirectory.ensure === 'function'`，左操作数是标识符不是成员表达式） |

根因有三类，都不是「脚本写糙了」：

1. **服务键是常量不是字面量**（`AGENT_ASSEMBLY_SERVICE` 等），常量在 `src/contract/` 里，跨文件解析可以做但要额外一趟。
2. **服务来自 Agent 的 scoped context**（`agent.ctx.tools`、`scope.get('agentControl')`），不是当前 `ctx`。
3. **探测对象根本不是服务**（`agent.model.current`、context 自身、工具定义的 `isConcurrencySafe`）。

### 2.3 与 vendor 对照：能对，但必须用 catalog 而不是 d.ts

一旦有了 (服务键, 方法名) 对，对照就是一次集合查询。用 rc.2 catalog 实测本仓的 25 个依赖对：

```
checked=25  broken=1  newly-added=2
  KEY-MISSING  loader.entries        （loader 是 cordis-plugin-loader 的服务，不在 harness catalog 里）
  NEWLY-ADDED  tools.getAll
  NEWLY-ADDED  subagentModelSelection.allowedRoutes
```

**`loader.entries` 是唯一的「查不到」**，而它是真实存在的（`node_modules/@deepseek-ai/cordis-plugin-loader/lib/types/index.d.ts` 里有 `declare module '@deepseek-ai/cordis'` + `loader`）。原因：cordis 家族是 vendored 独立包，不进 harness 的 `SERVICE_API`。**这就是允许名单必须非空的第一个硬理由。**

### 2.4 反向：镜像接口成员 ↔ catalog 全局并集（这条路误报高、召回低）

如果把判定放宽成「镜像 `Host*` 接口里的方法名，必须出现在 catalog 的**全局方法名并集**里」，实测：

```
catalog 全局方法名并集：623（SERVICE_API）
加上 TYPE_API 的成员名：1685
本仓 Host* 方法签名：23
  只查 SERVICE_API      → flagged 3（13.0%）
  查 SERVICE_API ∪ TYPE_API → flagged 1（4.3%）
```

被 flag 的 3 个里，**2 个是误报**（真实存在但不在 catalog 里）：

- `HostSession.requestContext` —— 真实存在于 `node_modules/@deepseek-ai/dsh-session/lib/types/session.d.ts:161`（`requestContext(): RequestContext | undefined`），只是 `Session` 类的方法不进口 catalog 的 `SERVICE_API`，也不在 `TYPE_API` 的成员并集里。
- `HostToolDefinition.isConcurrencySafe` —— 真实存在于 `node_modules/@deepseek-ai/dsh-tools/lib/types/contracts.d.ts:149`（`isConcurrencySafe?(args: unknown): boolean`）。
- `HostAgentControl.composeSession` —— **这个不是误报**：它是本仓自己的 `ControlCore.composeSession`（`src/control/core.ts:128`），镜像的是自家服务而不是宿主服务，压根不该参与宿主对账。

**关键是召回**。拿 #115 那次升版做回放——把**升级前**的镜像（`21a6fff^`，11 个依赖对）分别对旧 pin 和新 pin 判一遍：

| 判定口径 | 对旧 pin（已陈旧？） | 对新 pin（该修哪些） |
| --- | --- | --- |
| 只查 SERVICE_API | 召回 **2/4**，误报 0 | 召回 **4/4**，误报 0 |
| 查 SERVICE_API ∪ TYPE_API | 召回 **1/4**，误报 0 | 召回 **1/4**，误报 0 |

四个真实改名漂移是 `connection.requestRejection`、`subagentModelSelection.current`、`tools.resolve`、`tools.schemas`。`TYPE_API` 一加入，`current` / `resolve` / `schemas` 这三个方法名在**别处**（别的类型里）都存在，于是全局并集判定全部放过——**同名不同家会互相掩护**。这是「按名字查存在性」这条路的天花板。

**结论**：名字级对账只能当「廉价初筛」，必须配服务键限定（`(key, method)` 对而不是裸方法名），且必须承认它只覆盖 4/11 的探测点。


## 3. 问题 3：已装包侧的 diff

### 3.1 已装包有 d.ts，但只在 `lib/types/` 且只在 node_modules 里

`node_modules/@deepseek-ai` 是 54 个符号链接（指向 `node_modules/.pnpm/…`），`find` 必须带 `-L` 才穿得过去：

```sh
find -L node_modules/@deepseek-ai -name '*.d.ts' | wc -l     # → 590
find   node_modules/@deepseek-ai -name '*.d.ts' | wc -l      # → 0（不 -L 就是 0，这是个静默坑）
```

每包布局：`lib/index.js` + `lib/types/*.d.ts`（含 `.d.ts.map`）+ `src/*.ts`（发布时 `files` 里带了 `src`，见 `node_modules/@deepseek-ai/dsh-agent/package.json`）。**注意 d.ts 里的相对 import 用 `.ts` 后缀**（`from './types.ts'`），这是 `allowImportingTsExtensions` 的产物——想直接喂给 tsc 需要 `moduleResolution: bundler` + `allowImportingTsExtensions`。

### 3.2 升级前后直接 diff d.ts：可行，但只覆盖 590 个文件的一部分

```sh
D=$(mktemp -d); cd "$D"
curl -sSL -o a.tgz https://registry.npmjs.org/@deepseek-ai/dsh-agent/-/dsh-agent-0.2.2-rc.1.tgz
curl -sSL -o b.tgz https://registry.npmjs.org/@deepseek-ai/dsh-agent/-/dsh-agent-0.3.0-rc.2.tgz
mkdir a b && tar -xzf a.tgz -C a && tar -xzf b.tgz -C b
diff -rq a/package/lib/types b/package/lib/types | wc -l     # → 26
```

实测输出形状（单包）：

```
Files a/package/lib/types/index.d.ts and b/package/lib/types/index.d.ts differ
Only in b/package/lib/types: archive-admission.d.ts.map
Only in b/package/lib/types: consumed-work.d.ts.map
```

**但这条路有一个结构性缺陷**：它比的是「两个版本的发布物」，而真正要回答的是「我这份镜像对不对」。两者之间还差一步解释——`diff` 只告诉你「文本变了」，不告诉你「`tools.schemas` 被删了」。

另一个缺陷是**只能比两个已发布版本**。`pnpm-lock.yaml` 实测 0 处 `0.2.2-rc.1`（升级后已清干净），`node_modules/.pnpm` 里也只剩 `0.3.0-rc.2`；想拿旧版 d.ts 只能去 registry 下载 tarball。而 registry 上的包**只有发布过的版本**——追 master 的 pin 就没有对应 tarball。

### 3.3 已装包与发布物是否一致：一致（实测）

```
declared host keys: 54
installed @deepseek-ai dirs: 54
declared-vs-installed mismatches: 0
installed d.ts === tarball d.ts : true
```

即「`package.json` 里 54 个宿主键全部已装、版本全对、已装 d.ts 与 registry tarball 逐字节相同」。所以**已装包可以作为「当前 pin 的 API 快照」的可靠来源**——但只对「当前」有效，回答不了「上一版是什么」。

### 3.4 两侧会不会不一致：#121 的三个 pin 面在这里不构成风险

#121 指出 pin 面有三到四个（`package.json` 54 键、`pnpm-workspace.yaml` 98 条、`pnpm-lock.yaml` 1884 处）。对「已装包 diff」这条路，实测结论是**不会不一致**：

- `package.json` 54 键 ↔ `node_modules/@deepseek-ai` 54 个目录：一一对应，0 mismatch。
- `pnpm-lock.yaml` 与 `node_modules`：`0.3.0-rc.2` 在 `.pnpm` 里 98 个目录，与 `pnpm-workspace.yaml` 的 98 条 `minimumReleaseAgeExclude` 数量吻合（但这是两个不同语义的面，数量吻合不代表互为校验）。
- `pnpm-workspace.yaml:13` 的 98 条里有 48 个包**未在 `package.json` 声明**——这 48 个在 `node_modules` 里也没有顶层目录（它们是被依赖的传递包）。所以「已装包 diff」天然只看 54 个直接依赖，不会因为那 48 个产生噪声。

**但反过来也有一个盲区**：54 个里 4 个是独立版本的 cordis 家族（`cordis` / `schemastery` / `cordis-plugin-include` / `cordis-plugin-loader`），它们的 API 表面**不在 harness catalog 里**，只能靠已装包 d.ts 或读 vendor `vendor/*`。

### 3.5 三条通道的定位（不是互斥，是分工）

| 通道 | 能回答 | 不能回答 | 成本 |
| --- | --- | --- | --- |
| git 读 catalog | 宿主 API 变了哪些（服务/方法/签名/事件），任意两个 rev | cordis 家族；类的成员；非导出类型 | 344ms / 两版本 |
| 已装包 d.ts | 当前版本的确切类型形状，含 cordis 家族 | 上一版是什么（要下 tarball）；master 上的形状 | 需 `-L` 的 find，590 文件 |
| vendor 树源码 | 实现细节、JSDoc 原文、为什么改 | 无机械摘要，只能人读 | 443 个 `packages/*/*` |

**所以 #118 的阶段二入口应当用 catalog，而不是票面写的 d.ts diff。**


## 4. 给 #118：阶段二的可执行入口

### 4.1 一条命令（已实测，可直接抄进 SOP）

脚本形状（约 100 行，零运行时依赖——只用 Node 内置 + 仓库已有的 `typescript` devDependency）。**本文只给形状与实测输出，脚本本身未提交**（本研究不动 `scripts/`；落地是 #119 实施票的事）：

```sh
node scripts/host-surface-diff.mjs \
  --repo ~/repo/deepseek-harness \
  --old <升级前 pin> --new <升级后 pin>
```

三个参数各自怎么来：

- `--repo`：拥有 DSH 对象库的 checkout。#121 §2.3 已给出按优先级的三档（主工作区 vendor 共享克隆 → `$DSH_SOURCE` → `~/repo/deepseek-harness`），`scripts/checklist/paths.mjs:12` 的 `DSH_SOURCE` 就是后者的默认值。
- `--old`：升级前的 gitlink。可用 `git -C <本仓> show <升级 commit>^:.vendor/deepseek-harness` 或 `git ls-tree <rev> -- .vendor/deepseek-harness` 读（实测 `160000 4b399c39…`）。
- `--new`：升级后的 gitlink 或目标 tag 名。两者都可，脚本不要求 rev 是 tag。

实测（真 pin 对真 pin）：

```sh
node scripts/host-surface-diff.mjs --repo /home/gg/repo/deepseek-harness \
  --old 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 \
  --new 3c8592f5417a5cb74e52832ac656260f3a3b58ee
```

输出（`--json` 给机器读，默认给人读，退出码 = 「有删除/签名变化则 1」）：

```
host surface 4b399c39a6 -> 3c8592f541  (services 120 -> 138)
  removed services (1): sessionFileReferences
  removed methods  (26): agentLoop.createAgent, …, tools.resolve, tools.schemas, …
  changed methods  (11): tools.register, tools.get, …
  removed events   (2): agent-loop/config-start-failed, feedback/committed
  added: 19 services / 155 methods / 15 events
EXIT=1
```

关键设计点（每一条都有实测支撑）：

1. **rev 用 pin 而不是 tag**。pin 不一定落在 tag 上（#121 §7.2 裁决点 2），但 `git show <pin>:<path>` 不需要 tag 存在。本次实测的旧 pin `4b399c39` 恰好落在 `dsh-v0.2.3-alpha.2`，但这只是巧合，不能依赖。
2. **catalog 路径要 discover**。用 `ls-tree -r --name-only <rev>` 过滤 `src/api-catalog\.ts$` 且排除 `client`，要求**恰好一条**，否则报错（这是防止「将来出现第二份 catalog 而脚本静默挑错」的牙）。
3. **归一化签名**要剥 `@Remote(…)` 装饰器与 `async/readonly/abstract/static/override/get/set/public/private/protected/declare` 修饰符，否则 `readonly defaultDirectory: string` 这类会被读成无成员。实测这套归一化在 rc.2 上 138 个服务**零遗漏**，rc.1 上 107 个服务里只有 1 个（`subagentModelSelection`，条目存在但 `methods` 为空数组）产不出名字。
4. **失败要响**：`ls-tree` 不存在的 rev → exit 128 + `fatal: not a tree object`；`git show` 错路径 → exit 128 + 明确文案。两者都可在脚本里 `catch` 后报「对象库不可得」而不是当成「没有变化」。

### 4.2 覆盖不到的部分（只能靠人看）

这是本节的重点。机械清单能列出**变了什么**，但下面五类**必须人看**：

**(a) 行为变化但签名不变。** catalog 的 `signature` 是「去函数体的声明」。`tools.get` 的签名从 3 参降到 2 参是可见的，但「`getAll` 现在读 scope 的 selected root 而不是全局表」这种语义变化，catalog 只给出 JSDoc 描述，得人读。本次实测 `changed methods` 有 11 条，其中 `forgePanel.*` 那批的语义变化 catalog 无法表达。

**(b) 注入链变化。** #115 的教训 §2 记的就是这一类：`SystemPrompt` 新增 `inject: ['sessionProjections']`，表现为「服务是 undefined」而不是「API 不存在」。catalog 不记录 `static inject` 数组。**实测证据**：`subagentModelSelection` 在 rc.1 的 catalog 条目里 `methods: []`（空数组），到 old pin 才出现 `allowedRoutes`——如果只看「服务在不在」，rc.1 和 old pin 都算「在」，但实际能力完全不同。

**(c) cordis 家族。** `cordis` / `schemastery` / `cordis-plugin-include` / `cordis-plugin-loader` 四个包独立版本，不进 harness catalog。`loader.entries` 就是这一类，本次实测**唯一的 KEY-MISSING**。它们的表面只能靠已装包 d.ts 或 vendor `vendor/*` 人读。

**(d) 非导出/非服务 API。** 类的成员（`Session.requestContext`、`ToolDefinition.isConcurrencySafe`、`Agent.model`）不在 `SERVICE_API` 里；`TYPE_API` 只收「类型声明原文」且实测 `Agent` 的声明只有 `readonly id: SessionId` 一行（完整 `Agent` 接口在别处），覆盖不全。

**(e) 事件负载的形状。** `EVENT_API` 给监听签名，但负载字段的增删（比如 `agent/request-error` 的 `failure` 里多了/少了字段）要看 `TYPE_API` 或源码。清单第 15 项（finish chunk 形状漂移）正是这一类。

**一句话**：机械通道把「20% 的摸清 API」压成「344ms 出一张必读清单」，但它产出的是一张**索引**而不是答案——索引指向的每一行仍然要人判断「这对我有没有影响」。

### 4.3 与 #118 阶段划分的接口

- **阶段二入口不需要依赖已装**：catalog 走 git 对象，`pnpm install` 之前就能跑。这直接解掉 #118 票面担心的「依赖装不上就没法跑测试 → 不知道漂移修没修对」的循环依赖——**先出清单，再装依赖**。
- **退出条件可以量化**：清单里 `removed methods` ∩ 本仓依赖对 = 空集，且 `changed methods` ∩ 本仓依赖对 已逐条判定。前者可机械判（见第 5 节），后者必须人判。
- **回退点**：清单为空 → 无需修连接器；清单非空但依赖对不受影响 → 只走文档更新。


## 5. 给 #119：机械扫描候选的判定

票面待答的是 #117 提的那条候选：

> `scripts/check.mjs` 加一项，扫 `src/dsh/host/` 下的方法名探测，要求每个探测点要么有紧邻的 `throw`，要么在允许名单里（**现在这个名单应该是空的**）。

### 5.1 可实现性：可实现，而且很便宜

AST 扫一遍 `src/dsh/host/` 13 个文件：**14 处 `typeof X === 'function'` 比较，落在 13 个不同源码行上**（`src/dsh/host/core.ts:215` 一行两个）。按语法形状分三类：

| 形状 | 数量 | 说明 |
| --- | --- | --- |
| 成员表达式 `typeof obj.prop` | 11 | 与 #117 文档的「11 个探测点」吻合 |
| 下标表达式 `typeof obj[method]` | 1 | `src/dsh/host/catalog.ts:394` 的 `callableService`（动态方法名） |
| 裸标识符 `typeof name` | 2 | `src/dsh/host/prompt-preview.ts:480`（`composedPreset`）、`src/dsh/host/prompt-preview.ts:550`（`current`） |

用 `if` 分支是否含 `throw` 判定（同一分支内 = 严格口径；同一函数内 = 宽松口径）：

| 判定口径 | 通过（#134 落地时实测） | 需进允许名单 |
| --- | --- | --- |
| 严格（探测所在的 `if` 分支本身抛错） | **1 / 11** | 10 |
| 宽松（同一函数内任一处 `throw`） | **2 / 11** | 9 |

落地时的实测：只有 `src/dsh/host/summon.ts:577`（`workingDirectory.ensure` 探测，分支内 `throw`）在严格口径下过关；`src/dsh/host/summon.ts:528`（`restrict`）只在宽松口径下过关（它的 `throw` 在同一个函数的 assembly 分支里，与掩码分支无关——宽松口径在这里其实是**误判为合规**）。

**批一（M4 / #136）之后的复测**：`13 行 / 14 处探测 · 严格合规 3 · 名单 10 条（覆盖 11 处）`。第 1 项（`src/dsh/host/core.ts:163` 的 `allowedRoutes`）与第 4 项（`src/dsh/host/summon.ts:528` 的 `restrict`）改成抛错后进入严格口径，`SHAPE_ALLOWLIST` 同步删掉这两条、`ALLOWLIST_CEILING` 从 12 收紧到 10。剩下 10 条名单里最值得下一轮盯的是第 3 项（`src/dsh/host/ui-host.ts:244` 的 `admit`）：它的正解是「返回恒拒围栏」而不是抛错，所以**永远不会**变成严格合规——那是裁决，不是漏报。

**批二 2b（M5 / #137）之后的复测**：数字**一个字没变**——`13 行 / 14 处探测 · 严格合规 3 · 名单 10 条（覆盖 11 处）`。这是本轮唯一一条「什么都没动」的守卫：第 10–13 项都不新增 throw，第 12 项动的 `src/dsh/host/prompt-preview.ts:480` 探测点本来就在名单里（改的是它**返回什么**，不是它在不在名单）。棘轮只许降，不因为「这批没动」而放宽。

### 5.2 误报率估计

**这条规则本身误报率 = 0**，因为它是纯语法形状判定，不碰宿主 API。它只会「该报的没报」（漏报），不会「不该报的报了」。

但它的**漏报是结构性的**：一个探测点只要在分支里加一句 `throw` 就永久合规，哪怕宿主明天把整个服务删掉。它守的是「代码有没有承认自己在降级」，不是「宿主 API 还在不在」。这两件事在 #117 的判据里是分开的（「拿不到能力时是失去保证还是功能不可用」），而规则只覆盖了前者的**书写形状**。

如果改成「(服务键, 方法名) 必须存在于宿主 catalog」（第 2 节那条路），数字反过来：

| 口径 | 覆盖探测点 | 误报率（当前镜像） | 对真实改名的召回 |
| --- | --- | --- | --- |
| `(key, method)` 查 SERVICE_API | 4 / 11 | 0（25 个依赖对里只有 `loader.entries` 查不到，属已知盲区） | 4 / 4（对旧 pin 判） |
| 裸方法名查 SERVICE_API ∪ TYPE_API | 23 / 23 | 13.0%（3 个 flag 里 2 个是真实 API） | **1 / 4** |

**结论：两种扫描不能互相替代。**形状规则覆盖 11/11 但守不住 API；存在性检查守得住 API 但只覆盖 4/11。要两个都上，且形状规则必须先上（它不依赖任何外部输入，新克隆无 vendor 也能跑）。

### 5.3 允许名单该不该为空

**不该，而且「应该是空的」这条判断是错的。** 实测至少 9 个（严格口径 10 个）探测点必须进名单。允许名单还至少要容纳三类**永远查不到**的条目：

1. **cordis 家族服务**：`loader.entries`（`cordis-plugin-loader`）。实测这是本仓 25 个依赖对里唯一的 KEY-MISSING。
2. **本仓自有服务的镜像**：`HostAgentControl.composeSession` 镜像的是 `src/control/core.ts:128` 的自家 `ControlCore`，不是宿主 API；`agentAssembly` / `agentControl` / `agentLiveAgents` / `agentPromptLedger` 同理（本仓 `ctx.provide` 了这 7 个键）。这类条目进允许名单不是「豁免」，是**声明它不是宿主依赖**。
3. **非服务的对象形状**：`agent.model.current`、`context.get`、`ToolDefinition.isConcurrencySafe`——它们镜像类成员，而 `SERVICE_API` 只收服务。

允许名单的形状建议是 `{ 位置: 'file:line 或 file#symbol', 服务键: string|null, 理由: string }`，理由字段强制非空——因为允许名单一旦可以「什么都不写就加一行」，它就从守卫退化成了注释。

### 5.4 一条可执行的判据（给 #119 裁决用）

把两件事分开，各自有明确的通过条件：

- **形状规则（可立即实现，零依赖）**：`src/dsh/host/` 下每一处 `typeof X === 'function'` 比较，所在 `if` 分支必须含 `throw`，或在允许名单里。当前基线：1 通过 / 10 待入名单。**建议把「名单当前有 10 条」作为棘轮基线**（只许减不许增），与 `ui-copy` 的基线做法一致（`scripts/checklist/ui-copy.mjs` 的 `BASELINE_PATH`）。
- **存在性规则（需要宿主对象库，可选）**：允许名单里`服务键非 null`的条目，其 `(key, method)` 必须存在于当前 pin 的 catalog。这把允许名单从「豁免」变成「带到期日的豁免」——宿主哪天删了这个方法，守卫会响。


## 6. 覆盖不到的部分（只能靠人看的漂移）

按「机械通道能不能判」分类，列出全部已知盲区，每条附本仓的具体位置。

### 6.1 catalog 结构上不表达的东西

| 漂移类型 | 为什么 catalog 看不到 | 本仓的具体位置 |
| --- | --- | --- |
| 注入链变化 | catalog 不记 `static inject`；表现是「服务 undefined」而非「API 不在」 | `SystemPrompt` 新增 `inject: ['sessionProjections']`（#115 教训 §2） |
| 服务条目的 `methods` 为空 | 服务存在但 catalog 没登记方法（实测 `subagentModelSelection` 在 rc.1 就是这样） | `src/dsh/host/core.ts:163` |
| 事件负载字段增删 | `EVENT_API` 只有监听签名，负载类型要跳 `TYPE_API` | 清单第 15 项（finish chunk 形状） |
| 类的成员方法 | `SERVICE_API` 只收服务；`TYPE_API` 收类型声明且不全（`Agent` 只有 `readonly id`） | `src/dsh/host/failures.ts:55` 的 `HostSession.requestContext`、`src/dsh/host/prompt-preview.ts:549` 的 `agent.model.current` |
| 枚举/常量值变化 | 签名不变，值变了 | 未实测，但 `SERVICE_API_VERSION` 这类常量（`src/dsh/host/providers.ts:64` 附近）属于此类 |

### 6.2 需要「跑起来」才知道的

- **注入未满足导致 cordis 静默挂起**：`ctx.get('x')` 返回 `undefined`、`fiber.state === 0`、`await` 不报错。这类失败**任何静态扫描都抓不到**，只能靠 `testkit` 的 `mountAgentLoopTestDependencies` 挂全链后跑起来看。这是 #118 必须保留「真机走查/单测」阶段的结构性理由。
- **运行时形状 vs 类型形状**：d.ts 说 `admit()` 返回 `PeerAdmission`，运行时返回一个畸形对象——类型对、行为错。清单第 3 项（`src/dsh/host/ui-host.ts:244`）的 fail-closed 语义只能靠负面断言钉。
- **两条腿的失败账本**（`src/dsh/host/failures.ts:164` 与 `src/dsh/host/failures.ts:276`）：单条不可归因是设计，整条通路失明不是。区分这两者需要「warn 一次」的行为，静态扫描只能看到「这里有可选调用」。

### 6.3 需要人判断语义的

- **签名没变但语义变了**：本次实测 11 条 `changed methods` 里，`forgePanel.*` 那批的语义变化 catalog 只给 JSDoc 描述。`tools.getAll` 从「全局表」变成「scope 的 selected root」也是这一类——名字和参数都没变，含义变了。
- **新增 API 要不要用**：清单能列出 `added: 19 services / 155 methods`，但「要不要改用新 API」是产品判断。
- **cordis 家族的 4 个包**：`cordis` / `schemastery` / `cordis-plugin-include` / `cordis-plugin-loader` 只能读已装包 d.ts 或 vendor `vendor/*`。
- **文档锚点漂移**：本仓 `docs/` 里有 547 处 `path:line` 断言，其中指向 DSH 源码的会在升版后越界/错位。这一类已被 `scripts/checklist/anchors.mjs` 覆盖（机械），但**指向 `.vendor/` 的锚点不在回退路径里**（#121 §3 已记）。

### 6.4 一个反直觉的实测发现

**「镜像比宿主新」也会发生。** 本次实测：当前工作树的 `src/dsh/host/core.ts:163` 读 `subagentModelSelection.allowedRoutes`，而该方法的目录条目在 `dsh-v0.2.2-rc.1` 里是**空方法表**、到 `dsh-v0.2.3-alpha.2`（即 #115 升级前的实际 pin）才出现。也就是说：**「本仓声明的版本」(`0.2.2-rc.1`) 与「vendor 实际 pin 的版本」(`0.2.3-alpha.2`) 在 #115 之前就已经不一致**，而 `package.json` 的 pin 面看不出这件事。

这直接支撑 #119 的一个裁决点：pin 一致性守卫不能只比「`package.json` 版本 == vendor tag 版本」，还得比「本仓镜像读的符号 ⊆ 该 pin 的 catalog」——后者才能发现「代码已经用上了 pin 里没有的 API」。

## 7. 复现清单（全部只读）

```sh
REPO=/home/gg/repo/deepseek-harness

# 1. d.ts 不在库里（票面两条路都不成立）
git -C "$REPO" ls-tree -r --name-only dsh-v0.3.0-rc.2 | grep -c '\.d\.ts$'        # 96（全是 css 桩）
git -C "$REPO" ls-tree -r --name-only dsh-v0.3.0-rc.2 | grep -c '^packages/.*/lib/'  # 0
git -C "$REPO" show dsh-v0.3.0-rc.2:packages/core/agent/lib/types/index.d.ts         # exit 128
git -C "$REPO" show dsh-v0.3.0-rc.2:.gitignore | sed -n '8p'                        # lib/

# 2. catalog 的路径随 tag 变，必须 discover
for t in dsh-v0.2.2-rc.1 dsh-v0.2.3-alpha.2 dsh-v0.2.3-alpha.3 dsh-v0.3.0-rc.2; do
  printf '%-20s %s\n' "$t" "$(git -C "$REPO" ls-tree -r --name-only "$t" | grep -E 'src/api-catalog\.ts$' | grep -v client)"
done

# 3. 纯 git 拿两侧快照（不检出）
git -C "$REPO" cat-file -e 3c8592f5417a5cb74e52832ac656260f3a3b58ee:packages/extensions/cordis-host-runner/src/api-catalog.ts
echo "gate=$?"                                                                       # 0
git -C "$REPO" archive dsh-v0.3.0-rc.2 packages/core/agent | tar -x -C "$(mktemp -d)"  # 45ms

# 4. 失败形态都是响亮的
git -C "$REPO" ls-tree -r --name-only deadbeefdeadbeefdeadbeefdeadbeefdeadbeef        # exit 128, not a tree object
git -C "$REPO" show dsh-v0.2.2-rc.1:packages/extensions/cordis-host-runner/src/api-catalog.ts  # exit 128

# 5. 已装包 d.ts（必须 -L）
find -L node_modules/@deepseek-ai -name '*.d.ts' | wc -l    # 590
find    node_modules/@deepseek-ai -name '*.d.ts' | wc -l    # 0

# 6. 探测点计数（AST）
#    14 处 typeof==='function' 比较 / 13 行 / 11 个成员表达式
```

## 8. 统计

- 宿主 API 表面通道实测 **3 条**（git catalog / 已装包 d.ts / vendor 源码），票面提的 d.ts diff 通道 **2 种写法全部不成立**。
- catalog 规模：rc.2 **138 服务 / 113 事件 / 1711 类型**，1,079,470 字节；rc.1 **107 / 88 / 1206**。
- pin → pin（`4b399c39` → `3c8592f5`）实测：删 **1 服务 / 26 方法 / 2 事件**，签名变 **11**，增 **19 / 155 / 15**。
- 两版本完整表面 diff 耗时 **344ms**（git show 22ms + transpile 289ms + import 30ms）。
- 本仓镜像：**31 个 Host* 接口 / 23 方法签名 / 47 属性签名**；读 **12 个宿主服务键**；自有服务键 **7 个**。
- `typeof === 'function'` 探测：**14 处 / 13 行 / 11 个成员表达式**。
- 形状规则覆盖率：严格 **1/11**、宽松 **2/11** 通过，**9–10 个需进允许名单**（票面「名单应为空」不成立）。
- 名字级存在性检查误报率：只查 SERVICE_API **13.0%**（23 个里 3 个）、含 TYPE_API **4.3%**（1 个）；对真实改名召回 **1/4**。
- 已装包一致性：54 声明 ↔ 54 已装，**0 mismatch**，d.ts 与 tarball **逐字节相同**。
- 文档漂移：**0 条**（本文所有 `path:line` 锚点已用 `scripts/checklist/anchors.mjs` 的 `resolveAnchor` 逐条预检，见第 9 节）。


## 9. 锚点自查口径

本文所有 `path:line` 断言在写盘前用 `scripts/checklist/anchors.mjs` 的 `resolveAnchor` 逐条预检（不跑 `pnpm run check`，只 import 该模块的纯函数）。解析口径（#121 §6）：

- `ANCHOR_RE` @`scripts/checklist/anchors.mjs:12` 只认反引号包裹的 `path:line`，扩展名白名单含 `ts/tsx/js/mjs/json/yml/yaml/md/html`。
- `resolveAnchor` @`scripts/checklist/anchors.mjs:35` 的顺序：① `join(root, path)` 直接存在；② 否则在 `<DSH_SOURCE>/packages` 下后缀唯一匹配；③ 否则 `$DSH_HOME/<path>`；④ missing。
- 因此指向宿主源码的锚点写成 `packages/...` 相对路径（走 ②），**不写 `.vendor/...`**——`docs/adr/0009-prompt-preview-data-source.md:7` 仍是全仓唯一一处 `.vendor` 锚点。
- `ANCHOR_RE` **不剥围栏**（只有裸路径的 `BARE_PATH_RE` 走 `stripFencedBlocks` @`scripts/checklist/anchors.mjs:59`），所以本文代码块里**没有**出现任何反引号包裹的 `path:line`。

一条已知的不稳定项：`resolveAnchor` 的 ② 走 `DSH_SOURCE`（默认 `~/repo/deepseek-harness`）**当前 HEAD 的工作树文件**，不是 pin 处的内容。实测 `packages/extensions/cordis-host-runner/src/api-catalog.ts` 在 master 与 pin 处**内容不同**（blob `6f6c12c2` vs `2228e981`），只是第 83 行恰好都是 `export const SERVICE_API: readonly ServiceApiEntry[] = [`。所以指向宿主源码的行号锚点在 master 前进后会漂——**这是 anchors 检查本身的已知弱点，不是本文的**，记在此处供 #119 参考。

