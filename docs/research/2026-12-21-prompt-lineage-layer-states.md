# 提示词继承投影：层缺失、整层弃用与无项目层时的继承呈现与诊断（#185）

日期：2026-12-21。状态：**调研稿（冻结快照，只读研究）**；未改动 `src/` / `test/`。所属地图：[Map #179「Map: 服务端提示词继承投影与装配预览分面」](https://github.com/Golandro/dsh-agent-atelier/issues/179)；票 [#185](https://github.com/Golandro/dsh-agent-atelier/issues/185)。

本稿只回答 #185 的问题：层状态如何从同代事实推导、缺失 / 弃用 / 未扫描如何区分、诊断随回答走还是引用既有诊断、空态事实清单、坏层与写面 / `/prompt-preview` 的边界；并按本轮维护者 PS 把「新增 `prompt-lineage` 只读读面如何适配 #197 已落地的 Endpoint 接缝」一并核对。层序 / 赢家 / 右栏关系的完整 DTO 形状另见同图 #183 / #186 研究，本稿只固定它必须消费的层事实与诊断事实。

事实来源：
- 本仓源码与测试：`src/`、`test/`（当前 worktree HEAD `381d948`，分支 `research/prompt-lineage-layer-states`）。
- 宿主源码：`.vendor/deepseek-harness`（仅用于核对 `systemPrompt.section()` / `assemble()` 的节遮蔽与装配产物；层与诊断事实全部来自本仓）。
- ADR：ADR-0005 / 0006 / 0007 / 0009 / 0010 / 0013 / 0014，以及 `docs/research/2026-12-21-network-layer-adapters.md` 的接缝核对。
- 口径：**可推导**＝只用同代 `snapshot` / `registryLayers` / `scope` / `aliasDiagnostics` 即可判定；**需新增事实**＝现有契约缺字段；**未找到**＝本轮源码检索无对应机制。

## 0. 结论速览

1. **层状态六态中，现有事实能可靠区分五类（其中 `root-unresolvable` 受 §1.3 分叉影响）**：未扫描（用户全局 / 无项目层）、项目根不可解析、整层弃用（有 `AliasDiagnostic`）、扫描到但无声明（`registryLayers` 里为空层）、扫描到且有声明。**「文件缺失」与「文件存在但无声明」在同代事实里不可区分**：`load()` 在 `text === undefined`（缺失）和解析成功但空（空文件 / 只含注释 / 空 `models:`）两处都压入同一个空层且都不产诊断（`src/catalog/alias-registry.ts:131-160`）。要区分必须让 catalog 在同一次 memoised `load` 里多记一个文件存在事实，不能靠重新读文件或客户端猜。
2. **`RegistryLayerAvailability.present` 不是「文件存在」**：它是「`registryLayers` 里有这个层对象」（`src/control/registry-view.ts:784-796`），所以项目根存在但 `registry.yaml` 缺失时它仍为 `true`，`dropped: false`、计数为 0。新投影若沿用 `present` 来回答「层缺失」会复现误判；同时客户端现有 `emptyReasonOf` 没看 `dropped`，把整层弃用落到 `layer-empty`（合并计数也为 0 时落到 `registry-empty`），而不是不可用（`src/client/chunks/registry/model-links.ts:184-200`）。应在新 DTO 用明确的层状态，而不是复用 `present`。
3. **整层弃用的诊断必须在继承投影回答里自洽可得**：建议沿用 `RegistryView` 的「随回答内嵌」先例，但把层诊断作为与 catalog 同源的既有 `AliasDiagnostic`（或保留 `code` / `messageKey?` / `params?` **并保留 `message` 兜底**）。现有 `RegistryLayerDiagnostic` 剥掉了 `message`（`src/control/registry-view.ts:174-179,798-804`），而 `unparseable-registry` 在键闭集里是 `never`（`src/contract/diagnostics.ts:68-99`；`src/catalog/registry-file.ts:192`），剥掉 `message` 后该分支在界面上没有可读文本，违反 ADR-0010 第 2 条。不要新建第二套诊断码或文案键；UI 仍用 `diagnosticText` 在渲染点翻译（`src/control/diagnostic-text.ts:72-82`）。
4. **被弃用层的声明不得出现在继承列表，但「为什么没有声明」必须由响应级层事实回答**：`load()` 整层拒绝时压入空层，所以 `registryLayers` 里天然没有该层声明，继承声明行不会出现它；必须另外给出响应级（不是每个模型重复一份）的两层状态 + 弃用诊断，客户端才能显示「该层不可用及原因」而不是「该层没有声明」（`src/catalog/alias-registry.ts:140-159`；`src/contract/types.ts:214-233` 也写明空层的诊断只在 `diagnostics`）。
5. **空态由服务端事实驱动、文案由客户端渲染**：服务端返回 `scope`（`cwd` / `projectRoot`）、按层序排列的两层状态与计数、弃用诊断、模型条目列表（含内置 / 合成 / 只读 / 落点事实）与弃用声明后的剩余总量；客户端不需要从「数组为空」反推缺失 / 弃用 / 未扫描。建议服务端不返回 `emptyReason` 译文或卡片模型；若需要统一枚举，只作为机器码由同一套事实派生。
6. **坏层不导致「全库不可写」**：`applyRegistryEdit` 只读取并校验目标文件（`src/control/registry-edit.ts:49-71`），所以工作区层弃用不影响用户层条目的写入；内置 / 合成条目按 `isReadOnlyModelEntry` 只读（`src/control/model-entry.ts:19-21`）。坏层自身不能通过 `applyRegistryEdit` 写入（目标文件解析失败 → `invalid-content` 整层拒绝，`src/control/registry-edit.ts:55-60`），`addModel` / `addAlias` 指定坏层也会被拒。投影只需把层状态与可写目标作为事实给出，不要在投影里另加一套写拒绝规则。
7. **`/prompt-preview` 与继承投影必须保持隔离，且确实不可互相替代**：预览按 agent 运行真实 `control.composeSession`（`src/dsh/host/prompt-preview.ts:170`）→ 宿主 `systemPrompt.assemble()`（`:250`），有 waterfall 副作用（`src/contract/prompt-preview-route.ts:1-15`；`src/dsh/host/wire.ts:35-43`），其降级档是会话 / 宿主能力事实（`:300-417`）。层文件被整层弃用时 `composeSession` 不会抛错，所以预览的档位 ④「registry 读不到」根本不表达层弃用；预览也不接受模型名。继承投影应走 `readControlInputs`（不投影 assemblies，`src/control/core.ts:208-222`）而不是 `snapshot()` 的 assemblies 分支，更不得调用装配或预览。
8. **发现一个与 ADR-0007 口径不一致的现存缺口（不在本票修复）**：`resolveScope` 在目录已不存在时把 `scope.projectRoot` 置 `null`，但仍把原始 `requested` 作为 `scanCwd` 交给两个 registry（`src/control/core.ts:179-191,208-221`）；registry 的 `findProjectRoot` 不检查 cwd 是否存在，会继续向上找 `.git` 或回退 cwd（`src/catalog/roots.ts:25-33`；`src/catalog/alias-registry.ts:183-186`）。于是一个「已删除、但祖先目录是 git 仓库」的工作区会同时出现 `scope.projectRoot === null` 与来自祖先项目层的声明 / 可写落点，甚至 `addModel` 会在不存在的路径下建目录写文件（`src/control/core.ts:279-291`；`src/control/registry-edit.ts:145-154`；`src/control/writes.ts:182-188`）。继承投影若只按 `scope.projectRoot` 判层状态就会与同代 `snapshot` / `registryLayers` 自相矛盾；需要维护者裁决修复位置（见 §8）。
9. **Endpoint 适配是加法**：新增 `prompt-lineage` 需要扩 `ControlCore`（新读方法）、`ControlHandler`（新 `EndpointRead<PromptLineage>` 方法）、宿主 `HostEndpointService` / strict descriptor / 手写 client contribution、REST `ROUTES` / `CONTROL_ROUTE_PATHS` / `READ_ONLY_ROUTES` 与查询串校验、客户端可选能力端口；不扩冻结的 `ControlClient` 成员表（`src/control/client.ts:38-49`；`docs/research/2026-12-21-network-layer-adapters.md:147-155`）。读令牌读键建议 `tokenOf('promptLineage', scope)`，与 `registryView` 同法（`src/control/endpoint.ts:168-185`）。

## 1. 已核对的一手事实

### 1.1 同一代输入从哪来

- `ControlCore.snapshot` 与 `ControlCore.registryView` 共用 `readControlInputs`（`src/control/core.ts:208-222,233-260,307-318`）：它先 `resolveScope`，再并行读 `agentRegistry.list`、`aliasRegistry.snapshot`、`aliasRegistry.layers`、`agentRegistry.diagnostics`、`aliasRegistry.diagnostics`；**不读 assemblies、不调观测**。新增继承投影应复用这个 helper，才能保证模型赢家（`snapshot`）、层声明（`layers`）、诊断（`diagnostics`）与 `scope` 描述同一代加载。
- `aliasRegistry.snapshot` / `layers` / `diagnostics` 都走同一个 `lazy.forQuery`（`src/catalog/alias-registry.ts:183-207`），`load()` 在同一次循环里产出三者（`:123-176`）；`invalidate()` 是唯一刷新入口（`:204-206`）。
- `ControlSnapshot` 已带 `scope`、`registryLayers`、`aliasDiagnostics`、`findings`（`src/control/types.ts:190-219`）；但 `registryLayers` 的元素是 `AliasRegistryLayerSnapshot`，缺失与弃用都表现为空层（`src/contract/types.ts:214-233`）。

### 1.2 层加载器的六个分支（决定可观测事实）

`createAliasRegistryService.load`（`src/catalog/alias-registry.ts:123-176`）对 `buildLayers(projectRoot)`（`:86-120`，工作区在前、用户层在后）逐层：

| 分支 | 代码事实 | `registryLayers` 中的结果 | `aliasDiagnostics` | 合并快照影响 |
| --- | --- | --- | --- | --- |
| 层未被请求（`cwd === undefined`，即用户全局） | `buildLayers(undefined)` 只推 `user-dsh`（`:86-93`） | 无 `project-dsh` 对象 | 无 | 只有用户层 + 内置 |
| 文件缺失（`readTextFile` 返回 `undefined`） | 压入 `emptyLayer` 后 `continue`（`:133-139`） | 有层对象，`models: []`、`aliases: []` | 无 | 无该层声明 |
| 整层解析 / 校验失败 | `readRegistryLayer` 非 ok：压入 `emptyLayer`，把失败逐条转成 `AliasDiagnostic`（`:140-159`） | 有层对象，空声明 | 有，`path` 为该层绝对路径 | 整层不合并 |
| 解析成功 | 压入原始声明（`:161-163`） | 有层对象，声明为文件原文集合 | 无 | 按先到先得合并（`:164-173`） |
| 解析成功但无声明（空文件 / 仅注释 / 空 `models:`、`aliases:`） | `readRegistryLayer` 返回 `{ok:true, data:{models:[],aliases:[]}}`（`src/catalog/registry-file.ts:146-205`） | 与文件缺失**完全相同** | 无 | 无 |
| 默认对（内置） | `withBuiltInAlias` 在两层合并后追加（`src/catalog/alias-registry.ts:218-237`） | 不进入任何文件层 | 无 | 见 §2.6 |

`readRegistryLayer` 的两种失败码与键事实（`src/contract/types.ts:252-265`；`src/contract/diagnostics.ts:68-99`）：
- `unparseable-registry`：语法层，`failures` 只有一条，`message` 是语法问题 `join('; ')`，**没有 `messageKey`**（闭集里是 `never`，`src/contract/diagnostics.ts:81`；`src/catalog/registry-file.ts:192`）。
- `invalid-registry`：模式层，逐条发射，每条带 `messageKey`（15 个 slot 之一）与 `params`（`src/catalog/registry-file.ts:193-202`；`src/contract/diagnostics.ts:83-99`）。

### 1.3 作用域解析与软边界

- `resolveScope`（`src/control/core.ts:179-191`）：`options.cwd === null` → `{scanCwd: undefined, requestedCwd: null, projectRoot: null}`；未传 `cwd` → 宿主默认（`resolveProjectRoot`，host 注入 `process.cwd()`，`src/dsh/host/core.ts:78`）；显式字符串 → `scanCwd = requested`，`projectRoot` 由注入的 `resolveProjectRootFor` 解析，**解析不到即 `null`**。
- 宿主的 `resolveProjectRootFor` 先 `pathExists(cwd)`，不存在返回 `undefined`，否则 `findProjectRoot`（`src/dsh/host/core.ts:83-87`）。注释明确「目录不在了报告无项目根，供面板区分『已回退用户全局』与『该工作区没有项目层』」。
- Registry 侧的项目根解析不检查目录是否存在：`findProjectRoot` 从 `cwd` 向上找 `.git`，找不到回退 `cwd`（`src/catalog/roots.ts:25-33`）；`lazy-load` 对每个带 `cwd` 的查询都调用它（`src/catalog/lazy-load.ts:41-56`）。**因此 `scope.projectRoot` 与 registry 实际扫描的项目根可能分叉**（见 §0.8）。
- 旧读取面的 `scope` 定义文档承认 `projectRoot: null` 表示「没有扫描项目层（用户全局，或请求目录不存在）」（`src/control/types.ts:173-188`）；但对「请求目录不存在」这一支，实际 `layers` 可能仍有 `project-dsh` 空层或祖先层声明，不能只凭 `projectRoot` 断言无项目层。
- 传输层归一化（`src/control/endpoint.ts:124-134`；`src/dsh/host/wire.ts:525-533`）：缺失 / 空串 / 非绝对 / 过长 / 含 NUL 的 cwd 归为 `null`（用户全局），只有非字符串才 400。**坏 cwd 被归一后，响应里与用户主动选择的全局不可区分**；面板靠自身选择状态 + `scope.projectRoot === null` 区分（`src/client/ui-core/workspace-scope.ts:288-301`）。

### 1.4 写面落点解析的真实规则

`applyRegistryEdit`（`src/control/registry-edit.ts:43-75`）与 `resolveEditFile`（`:112-176`）：
- 修改 / 删除既有条目（`setAvailable` / `setSysPrompt` / `deleteModel` / `remapAlias` / `deleteAlias`）：经 `aliasRegistry.getModel` / `getAlias` 取**合并快照里的生效条目**（`:156-163`），取 `lookup.path`（`:166`）；`isReadOnlyModelEntry(lookup)` 或 `path === undefined` → `read-only` 拒绝（`:167-174`）；否则写到该生效声明的层文件。
- `addModel` / `addAlias`：编辑自带 `source`，用 `aliasRegistryLayers(projectRoot, dshHome).find(...)` 选层（`:145-154`）；没有该层 → `invalid-edit`（`layerUnavailable`）；有层则写该层路径。
- 写前读取目标文件并 `readRegistryLayer(current)`；解析失败 → `invalid-content` 整层拒绝（`:49-60`）；拼后再次校验（`:68-71`）；成功后才 `invalidate()`（`:72-74`）。注意**只校验目标文件**，别的层坏着不拦这次写入。
- 落盘 `atomicWriteFile` 会 `ensureDirectory(dirname(file))` 再临时文件 rename（`src/control/writes.ts:182-203`）。
- 只读谓词 `isReadOnlyModelEntry`（`src/control/model-entry.ts:19-21`）：`source === 'built-in' || path === undefined`。内置 / 合成条目没有可写文件；默认对匹配到的**已声明模型**不是只读条目（它的 `source` 是 `project-dsh` / `user-dsh`，`path` 存在，只是指向它的 `dsh-default` **别名**是内置只读）。

### 1.5 `sysPrompt` 注入链（与层状态相关的部分）

1. 层文件中的 `sysPrompt` 由 `registry-file.ts` 读入 `ModelDeclaration.sysPrompt`；空串视为缺席（`isFilled` 才保留，`src/catalog/registry-file.ts:260,288-296`；契约字段见 `src/contract/types.ts:156-162`）。
2. 合并时整条条目按层序先到先得，**不逐字段合并**（`src/catalog/alias-registry.ts:164-173`）。因此工作区赢家若未写 `sysPrompt`，不会回填用户层的 `sysPrompt`；生效 `sysPrompt` 为 `undefined`（不注入）。这是继承投影必须原样呈现的事实，不能从被覆盖层补值。
3. `composeSession` 的链解析只从合并快照取生效模型条目：`winningModelOf` 仅当 `selectedBy === 'alias'` 时按候选 `modelName` 在 `snapshot.models` 里找条目（`src/control/session-agent.ts:65-106`）；原始 `model:` 胜出时无条目、不注入。`ComposedAgentSession.model` 的注释明确「absent when a raw `model:` pair won, so assembly never invents a registry entry」（`src/control/session.ts:38-52`）。
4. `planAssembly` 只在 `session.model?.sysPrompt` 非空时加 `atelier:model-sys` 行（order `-500`、`variesWith: ['model']`），文本经 `substituteRoute` 替换 `{{provider}}` / `{{model}}`（`src/assembly/planner.ts:28-54,86-106,139-147`）；sink 把可执行行注册进 agent scope 的 `systemPrompt.section()`（`src/assembly/sink.ts:80-123`）。宿主 `section()` 是最近 scope 胜出、同 scope 内最新注册胜出（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:550-568`），`assemble()` 汇总可见层并产出 `PromptPresentation`（同文件 `:696-810`）。
5. 继承投影只应报告**声明原文 / 生效原文**（含 `{{...}}` 占位符）及是否声明，不调用 `planAssembly`、不执行 `substituteRoute`、不跑 `assemble()`；渲染后的文本属于 `/prompt-preview` / 装配侧（另见 #184）。

### 1.6 `/prompt-preview` 与继承投影的边界（为什么不能复用 / 影响）

- 预览入口按 `agentName`：`POST /agent-atelier/prompt-preview`（`src/dsh/host/wire.ts:252-267`；`src/contract/prompt-preview-route.ts:189-195`），先 `control.composeSession(agentName, {cwd})`（`src/dsh/host/prompt-preview.ts:168-178`），再要求活 Agent、工具服务与 `systemPrompt` 服务才真正 `assemble()`（`:182-255`）。
- 降级档是会话 / 宿主能力事实：`chain-exhausted`（`:310-337`）、`static`（`:372-417`）、`empty`（`:339-363`）、`plan-failed`（`:299-307`）；契约冻结四档且每次带 `sideEffects`（`src/contract/prompt-preview-route.ts:91-152,170-195`）。
- **丢弃一个 registry 层不会让 `composeSession` 抛错**（`load` 只是少合并一层），所以预览的档位 ④ 不表达层弃用；预览也没有逐模型入口。反过来，继承投影必须在无活 Agent、无宿主 `systemPrompt` 服务时仍能回答，且不能执行 waterfall。两者唯一共享的只有“生效模型条目”这一输入口径（`snapshot` vs `composeSession` 的同代读取），不能共享调用路径。

### 1.7 客户端现状（决定空态事实要补什么）

- 模型关联页：`emptyReasonOf` 只从 `RegistryView` 的 `counts` / `availability` 推导，但漏了 `dropped`，且 `present` 不是文件存在（`src/client/chunks/registry/model-links.ts:172-200`；对应文案 `model-links.tsx:443-460`）；`layerCountsOf` 只读计数与 `projectAvailable`（`:203-223`）。
- 系统提示词页：卡片只由 `snapshot.models` 构造（`src/client/chunks/registry/prompt-model.ts:73-110`），空态只判 `snapshot.models.length === 0`（`:112-115`），没有继承层列表或层缺失解释（`src/client/chunks/registry/prompts.tsx:98-175`）；草稿按 `projectRoot` 分桶（`prompt-model.ts:58-70`）。
- 作用域提示由客户端从 `snapshot.scope` + 自身选择推导（`src/client/ui-core/workspace-scope.ts:288-301`）：工作区选择 + `projectRoot === null` → 「已回退用户全局」；`projectRoot` 与所选目录不同 → 显示项目根。继承投影回显同样的 `scope` 后，客户端可沿用这条提示，不需要另造回退逻辑。


## 2. 层状态模型

### 2.1 现有同代事实的能力边界

可用输入只有：`scope`（`cwd` / `projectRoot`）、`registryLayers`（仅被扫描的层，含原始声明）、`aliasDiagnostics`（按 `path` 归属）、`snapshot`（合并赢家与内置条目）、`cwd`（归一后的请求）。不重新读文件、不 `pathExists`、不重新合并。

| 要区分的状态 | 现有事实是否足够 | 判定依据 | 备注 |
| --- | --- | --- | --- |
| 本次未扫描（用户全局，无项目层） | 够 | `scope.cwd === null` 且 `registryLayers` 无 `project-dsh`（`src/catalog/alias-registry.ts:86-93`） | 用户层总会扫描，不存在未扫描态 |
| 项目根不可解析（目录不存在回退） | 够（但见 §1.3 分叉） | `scope.cwd !== null && scope.projectRoot === null`（`src/control/core.ts:179-191`；`src/dsh/host/core.ts:83-87`） | 现有 `registryLayers` 可能仍带 `project-dsh`，必须与真实层对象核对 |
| 整层弃用（解析 / 校验失败） | 够 | `aliasDiagnostics.some(d => d.path === layer.path)`；层对象存在且声明为空 | 诊断自带 `code` / `messageKey?` / `params?` / `message` |
| 存在且已解析（有声明） | 够 | 层对象存在、无诊断、`models.length + aliases.length > 0` | 声明可为只有别名无模型 |
| 存在但无声明 | 部分够（与缺失混淆） | 层对象存在、无诊断、两层声明都空 | 与文件缺失产出完全相同的同代事实 |
| 文件缺失 | **不够** | 无任何现有字段区分；`load()` 在 `text === undefined` 处直接压空层（`src/catalog/alias-registry.ts:133-139`） | 需新增事实（§2.4） |

### 2.2 推荐的状态集（机器事实，非文案）

建议给两层（`project-dsh`、`user-dsh`）各一个可判别状态。目标模型（新增文件存在事实后）：

| 状态 | 含义 | 可推导条件 | 声明在继承列表中吗 |
| --- | --- | --- | --- |
| `not-scanned` | 本次读设置为用户全局，未请求项目层 | 仅项目层：`scope.cwd === null`（或按实际 `registryLayers` 缺 `project-dsh`） | 否（层计数 0） |
| `root-unresolvable` | 请求了 cwd，但没有可用的项目根（目录不存在 / 解析不到） | 仅项目层：`scope.cwd !== null && scope.projectRoot === null`，且修掉 §1.3 的扫描分叉后不再有 `project-dsh` 对象 | 否 |
| `missing` | 扫描了该层，文件不存在 | 层对象存在 + 文件存在事实为缺失 | 否 |
| `empty` | 文件存在并解析成功，但没声明任何模型或别名 | 层对象存在 + 文件存在 + 无诊断 + 两计数为 0 | 否 |
| `declared` | 文件存在并解析成功，有至少一条声明 | 层对象存在 + 文件存在 + 无诊断 + 计数 > 0 | 是（按该层原始声明） |
| `dropped` | 文件存在但整层解析 / 校验失败，整层被丢弃 | 层对象存在 + 有匹配该层 `path` 的 `AliasDiagnostic` | 否（原声明不进 `registryLayers`） |

若这一轮不改 catalog（不接受新增文件存在事实），则把 `missing` 与 `empty` 合并为一个 `no-declarations`（可显示为「该层不存在或没有声明」），不要在同一份 DTO 里把空层写成 `empty` 而让缺失继续隐身。**不要复用 `RegistryLayerAvailability.present` 来区分**：它实际是「层对象存在」（`src/control/registry-view.ts:784-796`）。

每个层事实至少需要（按层序排列的数组，避免客户端重排）：
- `source: 'project-dsh' | 'user-dsh'`（层身份，不加 `built-in`；内置 / 合成见 §2.6）；
- `path`：仅当该层实际被扫描且有可信路径时给出；`not-scanned` / `root-unresolvable` 不要伪造路径；
- `state`：上表枚举；
- `counts: { models, aliases }`（声明数量；弃用 / 缺失 / 空为 0）；
- `diagnostics`：仅 `dropped` 非空；键事实与 catalog 同源（§3）；
- 可选 `writable`（新增层目标是否可写）或由 §5.1 的共享规则派生；若给，必须与写面同源，不能只看 `state !== 'dropped'` 就断言所有情况。

判定顺序建议：`not-scanned` / `root-unresolvable`（仅项目层，先于层对象）→ 按 `layer.source` 找层对象（找不到按未扫描处理，但理论上用户层必在）→ 诊断匹配 → 文件存在事实 → 计数 → 声明。

### 2.3 必须避免的两种推断

1. **不要把 `registryLayers` 里的空层直接叫「该层没有声明」**：它是「缺失」「空文件」「整层弃用」三种事的共同投影。缺了层状态，用户会把坏文件当成没写。
2. **不要用 `scope.projectRoot` 代替 `registryLayers` 成员判定**：当前实现对目录不存在的 cwd 仍会扫描（§1.3），`scope.projectRoot === null` 与层被加载可能同时成立；反过来，`scope.projectRoot !== null` 时层也一定被加载（因为 `findProjectRoot` 至少回退 cwd）。实现票应先决定是否修分叉；在修好前，层状态以**实际加载的层**为源，`scope` 分叉单独如实回显，不要为了自洽而隐藏已合并进快照的祖先层声明。

### 2.4 区分「文件缺失」与「存在但无声明」的最小改法（建议，待裁决）

在 `createAliasRegistryService.load` 现有两个分支处顺手记录，不新增 I/O、不新增读取调用：
- `text === undefined` 分支（`src/catalog/alias-registry.ts:135-139`）→ 文件缺失；
- `readRegistryLayer` 非 ok（`:140-159`）→ 整层弃用（已有诊断可判，但也可直接记状态）；
- ok 分支（`:161-163`）→ 文件存在且解析成功。

把这个事实加到 `AliasRegistryLayerSnapshot`（`src/contract/types.ts:225-233`）的**可选新增字段**（例如 `fileExists?: boolean` 或 `state?: 'missing' | 'parsed' | 'dropped'`）是最小面：它是 additive field，不改变层顺序、合并、只读、折叠规则，也不新增 `AliasRegistry` 方法；`layers()` / `diagnostics()` / `snapshot()` 继续同一次 memoised `load`。若维护者不愿动 `contract`（冻结面），则只能接受 `missing` 与 `empty` 合并，并在 DTO 注释里写清该限制；不建议在 control 里用 `pathExists` / `readTextFile` 补读，因为那会破坏同代保证并多一次 I/O。

注意「存在但无声明」包含空文件、仅注释、只有空 `models:` / `aliases:` 段等所有 `readRegistryLayer` 成功且两表皆空的情形（`src/catalog/registry-file.ts:146-205`）；「文件缺失」之外，若读取本身抛 I/O 错误会 reject 而不是产生层状态（`load` 没有 catch `readTextFile` 的异常，`:135`），本轮不把它算作层状态。

### 2.5 与 `RegistryView.availability` 及共享关系核心的关系

- `RegistryView.availability.layers[*]` 现有字段是 `present` / `models` / `aliases` / `dropped` / `diagnostics`（`src/control/registry-view.ts:174-201,770-804`）。其中 `spaces.project = scope.projectRoot !== null`（`:772-776`）与 `present = layer !== undefined`（`:785-790`）。
- 地图已定「与模型关系投影（#178）共享同一关系核心」。建议把「从同代输入推导层状态 / 层诊断 / 可写目标」抽成 control 域内的单一纯 helper，由 `projectRegistryView` 与新 `projectPromptLineage` 共用；但**不要把新 `state` 硬塞回 `RegistryLayerAvailability.present` 的旧语义里**。若让 `RegistryView` 也新增 `state` / `fileExists` 字段，应走 additive 扩展（ADR-0006 只增不改，`docs/adr/0006-compat-base-replacement-wide-subtype.md:10-14`），保留 `present` 字段以兼容既有消费者和测试（`test/control-registry-view.test.ts:488-501`），另加新字段。
- 诊断事实的映射也应共享同一函数（`diagnosticFact` 目前剥掉 `message`，`:798-804`）；否则两个投影会对同一 `AliasDiagnostic` 给出不同字段集。
- `groups` / 别名 / fan-in / 触达 Agent 复用的是关系核心的纯推导（`context.aliasesByModelName`、`routeAliases`、`agentsByAlias`，`src/control/registry-view.ts:339-375`）；继承投影不应重新读文件或重算合并。若这些关系事实需要健康观测，那属于 #178 的 health 装饰；本票地图未要求继承投影带 `healthObservation`，建议不调用 `resolveObservations`，保持纯读。

### 2.6 内置 / 合成不是文件层

`withBuiltInAlias`（`src/catalog/alias-registry.ts:218-237`）只有三种情况：
- 宿主读不到默认对（`pair === undefined`）：不追加内置别名，也不合成模型（`readDefaultPair` 来自宿主 `agentDefaultModel.currentSelection()`，不在场返回 `undefined`，`src/dsh/host/core.ts:233-241`）。
- 默认对匹配已声明模型（按合并后 `models` 顺序找第一条 `provider` / `model` 相同者）：追加 `dsh-default` 别名指向该已声明模型；模型本身仍是层条目（`source` 为层、`path` 存在、可写）。**「内置」的是别名，不是模型条目**；不要把它当只读模型。
- 默认对匹配不到：追加 `dsh-default` 别名，并追加合成模型 `{modelName:'dsh-default', provider, model, available:true, source:'built-in', synthesized:true}`，无 `path`、无 `sysPrompt`，按 `isReadOnlyModelEntry` 只读（`src/control/model-entry.ts:19-21`）。

因此「层序 工作区 → 用户 → 内置 / 合成」中的「内置 / 合成」只出现在：模型条目本身是合成条目（`source === 'built-in'`）时，该条目没有文件层声明，只有一个内置 / 合成声明行；或默认对匹配已声明模型时，右栏的 `dsh-default` 别名（不是模型声明行）。义务是「不伪造落点」：合成行没有 `path` / 写目标。脚本内置别名 `dsh-default` 在层文件里被声明为模型名或别名名是校验错误，会导致整层弃用（`src/catalog/registry-file.ts:220-227,327-334`）。

## 3. 诊断承载方式

### 3.1 选项对比

| 方案 | 做法 | 优点 | 问题 |
| --- | --- | --- | --- |
| A. 随继承投影内嵌（推荐） | 在响应级 `layers[*].diagnostics` 放层弃用诊断，字段来自同代 `aliasDiagnostics` | 自洽；与读请求同一代；不需要客户端再对齐 `/state` 的代次；有 `RegistryView.availability` 先例 | 必须在 DTO 里重复字段形状；要决定是否带 `message` |
| B. 只放层状态，引用 `/state` 的 `aliasDiagnostics` / `findings` | 继承投影只回 `state: 'dropped'`，诊断让 UI 从快照取 | 不重复传输 | 两个读面可能不同代（一次写后再只刷其中一个）；`prompt-lineage` 的独立调用方（测试 / 非 UI）拿不到原因；客户端要按 `path` 自己对齐 |
| C. 混合：只内嵌机器键，`unparseable` 靠客户端拼接 | DTO 保持紧凑 | 小 | `unparseable-registry` 无 `messageKey`，客户端无原文可显；给 code 新造文案键会开第二诊断源（违反 ADR-0010） |

### 3.2 推荐：随回答内嵌，保持与 catalog 同源

- 响应级（不是每模型重复）给两层状态与诊断；每个模型的继承声明只列 `registryLayers` 里该层的原始声明，整层弃用的层天然没有声明行。
- 诊断直接取同代 `aliasDiagnostics` 中 `path` 等于该层 `path` 的条目，**不重新生成 message / messageKey / params**。`messageKey` 与 `params` 由 `registry-file.ts` 在产生失败的同一点成对给出（`src/catalog/registry-file.ts:101-103,159-203`），control 只做搬运。
- 必须保留 `message` 兜底：`invalid-registry` 的 15 条都有 `messageKey`；`unparseable-registry` 的 `messageKey` 在闭集里是 `never`（`src/contract/diagnostics.ts:68-99`），其 `message` 是语法问题拼接（`src/catalog/registry-file.ts:192`）。ADR-0010 明确 `message` 永久保留且是键缺失时的兜底、永不把键名上屏（`docs/adr/0010-diagnostic-wire-keys.md:14-17`；`src/contract/diagnostics.ts:315-323`）。`RegistryLayerDiagnostic` 现行形状剥掉 `message`（`src/control/registry-view.ts:174-179,798-804`，测试还断言了 `'message' in ... === false`，`test/control-registry-view.test.ts:518`），这正是新读面**不应照抄**的一处；建议新 DTO 用既有 `AliasDiagnostic`（或等价且带 `message` 的事实）作为层诊断载体。若坚持 DTO「只含机器事实」而不带 `message`，就必须为 `unparseable-registry` 补 `messageKey`（改闭集与字典），那会扩大改动面，交维护者裁决（§8）。
- **不要新建诊断码 / 文案键**：层状态枚举是机器事实（客户端用新的界面文案键翻，如现有 `registry.layer.*` / `registry.empty.*` 的兄弟键），不是 `DiagnosticWire`；诊断仍复用 `diagnostic.alias.*` / `diagnostic.finding.*` 等既有闭集。翻译继续在渲染点经 `diagnosticText` 完成（`src/control/diagnostic-text.ts:72-82`；ADR-0010 第 3 条），`prompt-lineage` DTO 不带译文。

### 3.3 哪些诊断不放进继承投影

- 只带「层文件被整层弃用」这一类（`origin === 'registry-layer'` 的 `AliasDiagnostic`，即 `aliasDiagnostics`）。**不要把 `ControlSnapshot.findings` 整份搬进继承投影**：`findings` 还把 `agent-scan`、`cross-layer`（`unknown-alias` / `unknown-model-target` / fan-in / pool 混组等）归一在一起（`src/control/core.ts:237-241`；`src/control/types.ts:164-171`），它们不是「层不可用及原因」，且顾问页已把 `findings` 当作单份规范化表（`src/client/features/advisor.tsx:134-137`）。
- 跨层问题（如某模型被别名指向、别名池悬空）属于右栏关系事实或 `/state` 的 findings；继承投影只负责共享关系核心产出的别名 / 触达 Agent 事实，不再复制一份 findings。
- 不要用 `/prompt-preview` 的 `degraded.missing` / `notes` 代替层诊断：它们是 agent 级 / 宿主能力级的，且 `preview.missing.registryUnreadable` 说的是 `composeSession` 抛错（`src/dsh/host/prompt-preview.ts:176-178,339-363`），不是层被丢弃。

### 3.4 层的「未扫描 / 根不可解析」不是诊断

`not-scanned`（用户全局）是正常的作用域事实，不是错误；`root-unresolvable` 也由 `scope` 表达，客户端已有 `scopeNotice.fellBackToUser`（`src/client/ui-core/workspace-scope.ts:291-293`）。不要把这两态塞进 `AliasDiagnostic`，否则会污染「层文件被丢弃」的语义与诊断键集。


## 4. 空态事实清单与客户端边界

### 4.1 服务端应返回的事实（最低集合）

| 事实 | 为什么必须由服务端给 | 形状建议（机器事实） |
| --- | --- | --- |
| 请求范围 | 区分用户全局 / 项目根回退 / 项目根等于或不同于 cwd | 与 `RegistryView` 同形：`cwd`（字符串或 `null`）+ `scope`（`cwd` / `projectRoot` 各为字符串或 `null`）（`src/control/registry-view.ts:237-246`） |
| 两层状态 | 区分未扫描、根不可解析、缺失、空、有声明、整层弃用 | 按层序排列的 `layers: [{ source, path?, state, counts: { models, aliases }, diagnostics }]` |
| 模型条目列表（含合成） | 空列表 vs 有内置合成模型；每个模型的 `source` / `path?` / `readOnly` / `synthesized` / 生效 `sysPrompt` 与逐层声明 | 每个模型一行；内置 / 合成标记必须显式，不能靠空 `path` 猜 |
| 合并计数 | 区分「没有任何声明」与「只有别名没有模型」「只有内置指针」 | 至少合计数（models / aliases）或各层 `counts` 之和（全量，不随消费者过滤变化） |
| 右侧关系事实 | 别名 / 触达 Agent 只在右侧展示，模型为空时仍可能需要显示只有别名 | 复用 #178 关系核心的 alias / agent 事实；不要混进层序声明 |

模型行本身应包含（供空态与后续 UI 判断）：`modelName`、`provider` / `model`、`effective.source`、`effective.path?`、`synthesized`、`readOnly`、`available`、`sysPrompt?`（生效原文，缺省不注入）、每层声明（`source`、`path`、`role: 'effective' | 'covered'`、`sysPrompt?`、以及必要的可用性 / 组 / effort 原值）。可写落点建议直接给「有效声明的目标文件路径（有则给）或只读 / 无落点标志」，规则见 §5.1。

### 4.2 空态场景与期望回答

| 场景 | 同代事实（输入） | 回答应有的机器事实 | 说明 / 客户端可读出的语义 |
| --- | --- | --- | --- |
| 主动 / 传输层归一的用户全局 | `cwd: null`，`scope: {cwd:null, projectRoot:null}`，layers 只有 `user-dsh` | 项目层 `not-scanned`；用户层按实际给 `missing` / `empty` / `declared` / `dropped`；模型按用户层 + 内置 | 与「工作区已回退」区分靠 `scope.cwd` + 客户端自己的选择（`workspace-scope.ts:291-293`） |
| 工作区已消失（目录不存在） | `scope.cwd = 请求路径`，`scope.projectRoot = null` | 回显 `scope`；层状态按实际加载核对（修分叉后项目层为 `root-unresolvable` 且无项目层对象） | 见 §1.3 / §8 的现存分叉；不要把 `registryLayers` 里的祖先声明藏掉 |
| 项目根存在，工作区层文件缺失 | `scope.projectRoot !== null`，layers 含 `project-dsh`（需新增文件存在事实才知缺失） | 项目层 `missing`（新事实）或 `no-declarations`（旧事实）；用户层按实际；若已修 loader 可区分 | 与「无项目层」不同：`scope.cwd !== null` 且项目层对象存在；与「有文件但空」由新增事实区分 |
| 项目根存在，工作区层文件为空 / 只有注释 | 同上、文件存在、无声明 | 项目层 `empty`；用户层按实际 | 不应显示为「缺失」；客户端文案应是「该层还没有声明」 |
| 工作区层整层弃用 | 层对象存在、`aliasDiagnostics` 有该 `path` 条目 | 项目层 `dropped` + 既有诊断键（含 `message` 兜底）；其声明不出现在任何模型继承列表 | 客户端显示「该层不可用及原因」，不要显示「该层没有声明」 |
| 用户层整层弃用、项目层正常 | 用户层诊断 | 用户层 `dropped` + 诊断；工作区条目仍生效、可写 | 坏用户层不阻塞工作区写入；工作区未覆盖的模型可能消失（只剩内置 / 无模型） |
| 两层都弃用 | 两层均有诊断 | 两层 `dropped`；模型只剩合成 `dsh-default`（若宿主有默认对）否则为空 | 若默认对存在：不是「无模型」，而是一个只读合成模型；若无默认对：模型为空 |
| 无默认对且没有任何已解析模型 | layers 无声明（可能 missing / empty / dropped），无 built-in pair | 两层状态如实；`models: []`；计数 0；alias 事实为空（或只有已声明别名） | 页面空态标题「还没有任何模型条目」；无需猜为什么层空（层状态另给） |
| 仅有内置别名（默认对匹配已声明模型） | 合并且 `aliases` 只有 `dsh-default`（指向该声明模型） | 模型行来自声明层（`source` 为 `project-dsh` / `user-dsh`、`path` 存在、`readOnly: false`）；右栏别名含 `dsh-default` | **不要**把该模型显示成内置 / 只读；只有别名是内置 |
| 仅有合成模型 | 默认对存在但无声明匹配 | 模型 `dsh-default`：`source: 'built-in'`、`synthesized: true`、无 `path`、`readOnly: true`、无 `sysPrompt`、无写目标；右栏别名 `dsh-default` | 继承列表只有内置 / 合成声明行（或按 DTO 约定的等价表示）；层状态仍如实 |
| 只有别名、没有模型（无默认对） | 层 `declared` 但 `counts.models === 0`、`counts.aliases > 0`；`models: []` | 层为 `declared`（不是 `empty`）；`models: []`；合计数 aliases > 0；右栏可显示别名 / 跨层 finding 留 `/state` | 层状态不能只按 models 计数判空：只有别名的层不是空层 |
| 有模型但全部没有 `sysPrompt` | 模型行 `sysPrompt` 缺省；各层声明也缺省 | 模型列表非空；`sysPrompt` 缺席 / 空 | 不是空态；卡片显示「无 sysPrompt」即可（现有 `registry.model.promptEmpty` / `registry.prompts.card.placeholder` 语义） |
| 生效赢家未写 `sysPrompt`，被覆盖层写了 | 合并快照赢家无 `sysPrompt`；用户层声明有 `sysPrompt` | 生效 `sysPrompt` 缺席 / 空；被覆盖声明行保留其 `sysPrompt` | 不得从被覆盖层回填；`planAssembly` 只看赢家（`src/assembly/planner.ts:94-106`） |
| 入参 cwd 非法（空 / 非绝对 / 超长 / 含 NUL） | 传输层已归一为 `null` | 与用户全局同形；`scope.cwd: null` | 只有非字符串 cwd 是 400（`src/control/endpoint.ts:124-134`；`src/dsh/host/wire.ts:525-533`） |
| cwd 为子目录且祖先有 `.git` | `scope.projectRoot` 为祖先根 | 项目层路径是祖先根下的 `.dsh/agents/registry.yaml`（`layers[].path` 如实）；客户端已会用 `scopeNotice.projectRoot` 显示实际根（`workspace-scope.ts:294-301`） | 不要假设层文件在 `cwd/.dsh` |
| 默认对存在，模型被工作区覆盖 | 两层都声明同名模型，工作区赢 | 声明行两条：工作区 `effective`、用户 `covered`；生效字段取合并快照；合法地出现同层 / 跨层不同 route / `sysPrompt` | 赢家以 `snapshot` 为准，不重新合并（地图决策） |
| `available: false` 组折叠 | 生效模型 `available` 可能由组内任一成员触发折叠（`foldModelGroups`，`src/catalog/alias-registry.ts:459-475`） | 行事实分离声明原值 `declaredAvailable` 与生效 `available`（可沿用 `RegistryView` 的 `effectiveDisabledBy` / `folded` 思路，`src/control/registry-view.ts:541-585`） | 组折叠不删除条目、不改 `sysPrompt`；继承列表不丢行 |

### 4.3 服务端事实 vs 客户端判断

- **服务端只回事实**：`scope`、层状态、层计数、弃用诊断、模型行及每个模型的声明 / 生效 / 只读 / 落点、关系事实。不要把「空态原因文案」或 UI 卡片模型放进 DTO（地图决策：DTO 只含机器事实）。
- **客户端负责**：把 `state` / `scope` / 计数映射成空态标题与说明（沿用现有 `registry.empty.*`、`registry.prompts.empty.*`、`scopeNotice.*` 的 i18n 模式）；空态推导只读上述明确事实，不靠「`models` 为空所以…」去猜层为什么空。若团队希望空态原因也由服务端枚举（例如 `emptyReason: 'no-models' | 'project-not-scanned' | ...`），它可以作为纯机器码由服务端从同一事实派生，但仍**不得**携带译文/标题键到 wire；是否值得多做这一层，见 §8。
- **不要复用 `emptyReasonOf` 的现有推导**：它看 `availability.layers[*].present` 而忽略 `dropped`（`src/client/chunks/registry/model-links.ts:184-200`）。新投影要么给出明确 `state`，要么同时把 `dropped` 纳入判断；在 UI 迁移前，模型关联页的旧空态存在已知误判，那属于 #178 已交付面，本票不改，但 #186 的客户端契约应避免复用。

## 5. 与写面、预览、作用域回退的交互

### 5.1 可写落点与坏层

**事实来源（同源要求）**：
- 对既有模型的单条编辑，写面在 `resolveEditFile` 里取合并快照生效条目的 `path`（`src/control/registry-edit.ts:156-175`）；因此继承投影的「生效 / 可写落点」也应从 `snapshot.models` 的生效条目派生：`readOnly = isReadOnlyModelEntry(entry)`（`source === 'built-in' || path === undefined`，`src/control/model-entry.ts:19-21`），可写目标 = `readOnly ? undefined : entry.path`。**不要**在投影里自己按 `registryLayers` 选赢家或猜路径。
- 对 `addModel` / `addAlias` 这类新增：目标是层，不是某个模型；若投影要提供层写面事实，落点由 `aliasRegistryLayers(projectRoot, dshHome)` 选中 `edit.source`（`src/control/registry-edit.ts:145-154`）决定。建议把这部分规则抽成 control 域内的共享纯 helper（例如由 `resolveEditFile` 与投影共同消费「生效条目 → 目标文件 / 只读」以及「层 source → 可写层」），避免两处规则漂移；这是「与现有写面解析同源」的可执行落地方式。
- 只读 / 合成条目：`source: 'built-in'` 的合成模型没有 `path`，只读；默认对匹配到的已声明模型不是只读（§2.6）。写面 `setSysPrompt` 拒绝只读 / 无落点会返回 `read-only`（`src/control/registry-edit.ts:167-174`）。

**坏层（`dropped`）与可写性**：
- 坏层自己的声明从未进入合并快照，因此没有生效模型会以它为写目标；坏层不能通过 `applyRegistryEdit` 写入，因为写前会 `readRegistryLayer` 并整层拒绝（`invalid-content`，`src/control/registry-edit.ts:55-60`）。
- 但**别的正常层不受影响**：写面只校验目标文件（`:49-71`）。所以不要因为工作区层弃用就把用户层模型标成不可写，也不要让投影新造「整库只读」规则。
- 投影可以考虑给出层级的 `writable` / 可写标志（例如：已扫描、未弃用、不是 `not-scanned` / `root-unresolvable` 的层可用于新增），但最终拒绝仍由写面负责；若给出，应与写面共用判定函数，并在注释中确认与 `resolveEditFile` 的 `layerUnavailable` / `invalid-content` 对齐。对目录不存在的项目层是否可写，见 §1.3 的现存分叉，必须先裁决。
- 客户端标注建议（供 #186）：`dropped` 层在继承层列表中显式显示不可用 + 诊断原因（不是空声明）；对 `dropped` 层不提供新增目标；对已有生效模型，只在 `readOnly` 为真或状态不可写时禁用编辑。是否在 UI 上「阻止」编辑：**不要**在客户端复制一套拒绝逻辑；用投影 / 写面事实做禁用提示，真实拒绝仍以 `applyRegistryEdit` 报告为准（同一写通道返回 `report`）。
- 竞态：投影读与写之间文件可能坏掉或变化。投影回答只描述读取时那一代事实；写入失败按写报告映射（`invalid-content` / `conflict` 等，`src/control/types.ts:118-136`），不要让投影缓存跨代结果。

### 5.2 `/prompt-preview` 的降级档为何不应被继承投影复用或影响

1. **维度不同**：预览按 agent 组装，依赖 `composeSession`（链解析）、活 Agent（`AGENT_LIVE_AGENTS_SERVICE`）、`tools`、`systemPrompt` 服务（`src/dsh/host/prompt-preview.ts:168-255`）；继承投影按模型条目，只读层快照。
2. **失败语义不同**：预览的降级档是「会话 / 宿主能力」事实（`chain-exhausted` / `static` / `empty` / `plan-failed`），不是层文件状态；registry 层被弃用不会让 `composeSession` 抛错，因此不会触发 `empty` 档（`src/dsh/host/prompt-preview.ts:170-178,339-363`）。
3. **副作用不同**：预览会真实执行 `system-prompt/assemble` waterfall（`src/dsh/host/prompt-preview.ts:246-255`；`src/contract/prompt-preview-route.ts:1-15`），继承投影被地图明确要求不得调用装配 / 预读面；也不能把预览结果当作层声明的来源（预览产物没有贡献者 / 层声明字段，ADR-0009）。
4. **契约不变**：`/prompt-preview` 仍是 POST、请求带 `agentName`、响应带 `sideEffects`、不自动重载、降级档与契约不变（`src/dsh/host/wire.ts:35-43,252-267`；`src/contract/prompt-preview-route.ts:170-195`）。新增继承投影不得修改它，也不得因继承投影失败而改变它的状态。

### 5.3 作用域回退与 `/state` 的软边界一致性

- 继承投影应复用 `endpointCwd` / `readCwdValue` 的软归一化（坏 cwd → `null`）与 `resolveScope`，并在 DTO 回显 `cwd` / `scope`，与 `/state` / `/registry-view` 保持同一口径（`src/control/endpoint.ts:124-134`；`src/control/core.ts:179-191`；`src/control/registry-view.ts:237-246`）。
- 区分三种「用户全局」意义（ADR-0007，「Consequences」第 2 条，`docs/adr/0007-workspace-scope-soft-fallback.md:17-18`）：主动选择 / 所选工作空间失效回退 / 列表不可用。前两者在服务端回答里分别是 `cwd: null, projectRoot: null` 与 `cwd: <path>, projectRoot: null`（若传输层已把坏 cwd 归一，则为前者）；第三者是客户端列表状态，不进入服务端 DTO。客户端用 `scopeNoticeOf` 处理（`src/client/ui-core/workspace-scope.ts:288-301`）。
- 建议响应级 `cwd` / `scope` 与 `registry-view` 同形（`cwd` + `scope`），不新增服务端「是否回退」布尔；是否回退依赖调用方选择，服务端只看得到请求 cwd。

## 6. 新增 `GET /agent-atelier/prompt-lineage` 如何适配 Endpoint 接缝

> 接缝前提（已落地，见 ADR-0013 / 0014 与 `docs/research/2026-12-21-network-layer-adapters.md:147-155,188-214`）：共享宿主无关 `ControlHandler`；RPC 主面 = strict descriptor + Typert service + 手写 client contribution；REST = 同一 handler 的薄包装；读面令牌跨面同值（REST `ETag` / `If-None-Match` / 304，RPC 随结果透传）；写面不设缓存。以下全部走加法，不改宿主路由准入与身份授权（`src/dsh/host/ui-host.ts:69,84-93` 的 `auth` 声明不动）。

### 6.1 control 域：投影 + core + handler

1. **纯投影模块**（建议 `src/control/prompt-lineage.ts`，控制域内、不依赖 host / node 文件 I/O）：输入复用 `ControlReadInputs` 同代字段（`scope`、`agents`、`aliasSnapshot`、`aliasLayers`、`aliasDiagnostics`、`cwd`）加必要的关系事实；输出 `PromptLineage` DTO。不重合并、不读文件、不调用 assemblies / 预览、不读时钟、无缓存。层状态 / 诊断映射 / 关系事实从共享纯 helper 取（§2.5）。
2. **`ControlCore`**（`src/control/core.ts:104-160`）：新增 `promptLineage(options?: { readonly cwd?: string | null | undefined }): Promise<PromptLineage>`。实现用 `readControlInputs`（跳过 assemblies，`src/control/core.ts:208-222`）→ 纯投影；不要调用 `snapshot()` 的 `projectAssemblies`，也不要调 `composeSession` / `assemble`。
3. **`ControlHandler`**（`src/control/endpoint.ts:73-115`）：新增 `promptLineage(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<EndpointRead<PromptLineage>>`。实现照 `registryView`：`guard(call)` → `const scope = endpointCwd(cwd)` → `const value = await deps.core.promptLineage({ cwd: scope })` → 返回 `{ value, token: tokenOf('promptLineage', scope) }`（`src/control/endpoint.ts:137-185`）。无 `prompt-preview` 的 `EndpointUnavailableError` 语义（本读面不需要额外注入端口）。
4. **IDL / 导出**：`src/control/index.ts` 增补导出新 DTO 与纯投影（如需测试直接 import，可只导出类型到公共入口）。不新增 contract 类型（除非实现层状态字段落在 `AliasRegistryLayerSnapshot`，那属 catalog / contract）。

### 6.2 宿主 RPC 面

- `src/dsh/host/endpoint.ts`：
  - `HostEndpointService`（`:264-276`）新增 `promptLineage(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptLineage']>`（与 `registryView` 类似，仅 `cwd` + 末位 `signal`）。
  - 结果 strict codec：`strictCodec('dsh-agent-atelier#prompt-lineage-read', ...)`，用 `expectReadResult`（`:169-173`）确认 `{value, token}` 并检查 `value` 是对象 / 关键数组字段，照 `registryViewResultCodec`（`:185-190`）保持最小结构校验；别漏 `token`。
  - `invocations`（`:338-410`）追加一条：`method: 'promptLineage'`，`parameters: [cwdParameter]`，`cancellation: true`，`result` 用上面的 codec；顺序与客户端贡献一致。
  - `methods`（`:412-477`）追加 `async promptLineage(cwd?, signal?)` → `capture(cwd ?? null, () => handler.promptLineage(cwd, { signal }))`；读面无域错误翻译（除非未来新增强跳错）。
- `src/dsh/client/endpoint-remote.ts`：
  - `ENDPOINT_REMOTE_METHODS`（`:20`）追加 `'promptLineage'`；`DESCRIPTORS`（`:55-73`）追加 `descriptor('promptLineage', [cwd])`。手写 contribution 的字段（`id` / `service` / `namespace` / `parameters` / `cancellation`）必须与宿主严格对齐，测试逐字段比对（`test/control-rpc-surface.test.ts:215-232`）。
  - `hasEndpointRemoteNamespace`（`:98-103`）按方法清单检查，自动包含新方法；`$mount` 失败仍 fail-closed（`:116-128`）。
- 不要在 host 侧新增 `RemoteError` 码；层异常是 200 回答里的机器事实（像 `registry-view` 的 availability），不是失败。

### 6.3 REST 薄包装

按 `docs/research/2026-12-21-network-layer-adapters.md:150-155` 的附加条件：
1. `src/dsh/host/wire.ts`：
   - 文件头路由说明、`CONTROL_ROUTE_PATHS`（`:87-98`）追加 `${CONTROL_BASE_PATH}/prompt-lineage`（清单数量 9 → 10）；
   - `RouteName`（`:120`）加 `'prompt-lineage'`；`ROUTES`（`:122-132`）加 `[.../prompt-lineage]: { name: 'prompt-lineage', methods: ['GET'] }`；
   - `READ_ONLY_ROUTES`（`:135`）加 `'prompt-lineage'`（GET，不要求 mutation marker / JSON content-type / body）；
   - `dispatchControlRequest`（`:192-242`）加分支 `handlePromptLineage(input)`；
   - 新增 `handlePromptLineage`：只接受 `cwd` 查询参数。建议按 `#191` 的严格查询串先例（`readRegistryViewQuery`，`:428-494`）实现 `readCwdFromSearch` 的严格版：未知参数 400、`cwd` 重复 400、坏值按 `readCwdValue` 软回退为 `null`（`:525-533`）。注意现有 `/state` 的 `readCwdFromSearch` 只拒绝重复、**不拒绝未知参数**（`:422-426`）；若维护者希望新路由与 `/state` 完全同宽松，则沿用旧读者，但建议新面从严并在文档写明（§8）。
   - 结果用 `readResult(result, input.headers)`（`:269-287`）返回 200 `value` + `etag`，或 `If-None-Match` 弱匹配命中时 304 无 body；与 `state` / `registry-view` 同法，不返回 `scanId`（`registry-view` 也没有）。
   - `ui-host` 遍历 `CONTROL_ROUTE_PATHS` 注册 exact 路由（`src/dsh/host/ui-host.ts:84-93`），无需改注册循环；`auth` 策略（有 `connection` 时 `required`，否则 `anonymous`）保持不变（地图 Out of scope：不改宿主路由准入与身份授权）。
2. **查询参数集只有 `cwd`**：不需要 `space` / `kind` 等参数（继承投影返回全部模型条目，按层序）；不要顺手加 query 轴（地图只要求 `GET` + 软 `cwd`）。

### 6.4 读令牌与读键

- 读面回答带 `EndpointRead<PromptLineage>`：`token = tokenOf('promptLineage', scope)`（`tokenOf` 定义见 `src/control/endpoint.ts:149-151`）。读键 = 操作名 + 归一化 `scope`（`endpointCwd` 之后的值），没有查询形状参数；这样 REST 与 RPC 在同一 handler 实例下天然同值（ADR-0014 第 3 条；`src/dsh/host/ui-host.ts:76-83` 把同一 `handler` 交给两侧）。
- 失效语义沿用现有：只有成功写（`commit` / `registry` 报告至少一条成功）推进 `revision`，`invalidate` 也推进；`plan` 拒绝、失败写不推进（`src/control/endpoint.ts:152-155,208-231`）。外部文件改动不会自动推进（除非调用者发 `/invalidate`），ADR-0014 与 `2026-12-21-network-layer-adapters.md:261-263` 已记该覆盖范围缺口；新读面不应借机引入外部 watcher 或缓存。
- 读面不设内容缓存；响应沿用现有 `cache-control: no-store` 与 ETag 语义（`src/dsh/host/ui-host.ts:177-205`）。不要给写面加令牌或条件请求。
- 跨面同值的前提是两面共用同一 handler；`wire.ts` 在直接调用且未传 `handler` 时会按 core 缓存一个 handler（`:170-181`），与 `ui-host` 另建的 handler 不是同一 `revision`。这是现有前提，新路由同样遵守，不需要新机制（若未来做机械保证，见 §8）。

### 6.5 客户端可选能力端口与适配器

- 冻结的 `ControlClient` 成员表不改（`src/control/client.ts:38-49`）；按 `RegistryViewPort` / `ReadTokenPort` 的交叉类型/可选能力模式加端口（`src/control/registry-view-port.ts:11-17`；`src/control/read-token-port.ts:11-54`）。
- 建议两种落法（待裁决，§8）：
  - **推荐**：新增独立 `PromptLineagePort`（`promptLineage(options?: ControlClientOptions): Promise<PromptLineage>`）与 `PromptLineageCapableControlClient = ControlClient & PromptLineagePort`；若需要条件请求 / 令牌，另加独立读令牌端口（如 `readPromptLineage(options?: ReadTokenOptions): Promise<ReadTokenResult<PromptLineage>>`），或明确决定把它加进 `ReadTokenPort`。**不要**往 `ControlClient` 加成员。
  - 若选择扩展 `ReadTokenPort` 本身：必须同时更新 `isReadTokenCapable`（目前只检查 `readSnapshot` / `readRegistryView`，`:51-53`）、三个适配器的返回类型与契约测试；内存适配器按既有语义仍不实现令牌读（`test/control-rpc-surface.test.ts:184-193` 断言 memory 返回 false）。
- 适配器实现（与现有 `registryView` 对称）：
  - 内存（`src/control/client.ts:68-141`）：实现 `promptLineage`，`throwIfAborted` 后调 `core.promptLineage(scopeOf(options))`；不实现令牌能力（与现状一致）。
  - HTTP（`src/control/http-client.ts:49-50`）：`promptLineage` 用 `request('prompt-lineage', 'GET', undefined, call)` 读顶层 DTO；令牌读用 `requestRead('prompt-lineage', parsePromptLineage, call)`（`requestRead` 在 `:121-142`，按 `etag` / 304 折 `not-modified`）；`parsePromptLineage` 像 `readRegistryView`（`:233-250`）一样校验 `cwd` / `scope` / `layers` / `models` 等必需字段，坏形状抛 `ControlClientError(500, 'internal', ...)`。
  - RPC（`src/control/rpc-client.ts:138-245`）：`AgentAtelierRpcNamespace` 加 `promptLineage(cwd?, signal?): Promise<RpcControlResult<RpcEndpointRead<PromptLineage>>>`；实现 `freshPromptLineage(call)` 调 `namespace.promptLineage(cwd, signal)` 返回 `{kind:'fresh', value: read.value, token: read.token}`；`promptLineage` 取 `.value`。RPC 面不做条件请求，令牌随结果透传（`:169-189` 同法）。
  - 连接器 `resolveClientControl`（`src/dsh/client/control-client.ts:31-38,45-83`）：若新增端口不在 `ReadTokenCapableControlClient` 组合里，需更新其返回类型（或定义包含新端口的组合类型）；选面逻辑本身不变（按 `ctx.get('remote')` / 调试口 / 成本权重，`src/control/surface.ts:84-90`）。
- chunk / UI 接线留给 #186：模式同 `RegistryViewHandler` / `registryViewHandlerOf`（`src/dsh/client/chunk-contracts.ts:224-227`；`src/client/ui-core/registry-view-request.ts:13-26`）——主壳结构判定可选端口，绑定当前 `cwd` + `signal` 生成 handler prop；DTO 仅在 `src/control/index.ts` 定义并由 chunk type-only 引用（不重导出、不造镜像）。

### 6.6 测试与文档影响清单（供实现票）

- **投影测试**（control）：层状态六态 / 若不新增文件存在事实时的合并态、文件缺失 vs 无声明（若新增事实）、整层弃用不出现在声明行、诊断字段与 catalog 同源（尤其 `unparseable` 的 `message`）、用户全局 vs 空项目层、赢家不重合并 / 赢家无 `sysPrompt` 不从下层回填、内置匹配 / 合成 / 只读、只有别名无模型、无默认对、组折叠不删行。还应断言未调用 assemblies / 未执行装配（可在 core 依赖里放观察闭包或检查 `readControlInputs` 路径）。
- **路由测试**（参考 `test/registry-view-route.test.ts`）：`CONTROL_ROUTE_PATHS` 含新路径、`ROUTES` GET、`READ_ONLY_ROUTES` 免 marker/body、严格查询串（未知 / 重复 `cwd` 400、坏 cwd 软回退 200）、`ETag` / `If-None-Match` 304 无 body、`scope` / `layers` / 诊断 / 空态响应形状、未改变 `/state` / `/registry-view` / `/prompt-preview`。
- **接缝测试**（`test/endpoint-seam.test.ts`、`test/control-rpc-surface.test.ts`）：handler 令牌与修订语义（成功写 / invalidate 推进，拒绝写 / plan 不推进）、REST 与 RPC 同 token、RPC client fresh 读透传 token、宿主 descriptor 与 `ENDPOINT_REMOTE_METHODS` 对齐（方法数组、参数名 / 可选 / cancellation / result strict）、无 `typert` 服务时 REST 仍可用。
- **适配器契约测试**（参考 `test/registry-view-port.test.ts` / `test/control-client.test.ts`）：内存 / HTTP / RPC 返回同一 DTO、错误映射、中止、304 折 `not-modified`。
- **计数与文档**：`wire.ts` 头注释、`control/endpoint.ts` / `http-client.ts` / `rpc-client.ts` / `endpoint-remote.ts` 里「九条 / nine」字样、`docs/` 的 README / reference（`docs/reference/dsh.md`、`docs/reference/control.md`）、`docs/README.md` 变更记录、GLOSSARY（若新增术语）、ADR-0013 §2「九条 exact 路由」与 ADR-0014 读面清单（建议加一条下限/修订说明或新 ADR 附录，不要静默改决策）。`test/host-wiring.test.ts` 等有路由集合 / 数量断言的地方同步更新。


## 7. 边界案例补充清单

| 案例 | 同代事实 | 继承投影 / 空态的正确呈现（机器事实） |
| --- | --- | --- |
| 同层重复声明同名模型 / 别名 | `readModels` / `readAliases` 见重复名即收集 `modelDeclaredTwice` / `aliasDeclaredTwice`，整层校验失败（`src/catalog/registry-file.ts:210-243,315-371`） | 该层 `dropped`，`models` / `aliases` 计数 0；诊断一条 `invalid-registry` 带对应 `messageKey` / `params`；原声明不出现 |
| 语法错误与模式错误并存 | `readRegistryLayer` 只要有语法错就以 `unparseable-registry` 单条失败返回，模式错误不再单独发射（`:190-203`） | `dropped`；诊断只有一条语法拼接 `message`（无 `messageKey`） |
| 模式错误多条 | `schema` 数组逐条返回（`invalid-registry`，每项独立 `messageKey` / `params`） | `dropped`；诊断数组保留全部条目，顺序与文件一致；全部按键 + 原文显示 |
| 层文件里有保留名 `dsh-default` | 模型的保留名检查（`:220-227`）或别名保留名检查（`:327-334`）→ 整层 `invalid-registry` | 整层 `dropped`，内置指针不会被用户层顶替 |
| 模型仅在用户层、工作区层只有别名 | 工作区层 `declared`（`aliases > 0, models = 0`）；用户层 `declared`（`models > 0`） | 模型行来自用户层（`effective`）；层状态不因「该层没有这个模型」而变化；只有别名无模型只在合并模型集合为空且无默认对时表现为空列表 |
| 同名模型两层声明不同路线 / 不同 `sysPrompt` | 合并赢家取工作区整条；`registryLayers` 两层分别持有原始声明 | 两条声明行各自带自己的 `provider` / `model` / `sysPrompt`；角色一 `effective` 一 `covered`；生效 `sysPrompt` 取赢家原文；被覆盖行不能被用生效值覆盖 |
| 赢家 `available: false`、被覆盖层 `true` | 合并取赢家 `available: false`；组折叠可能再把同组其他条目置 false（`foldModelGroups`，`:459-475`） | 模型仍出现在继承列表（不丢行）；生效 `available: false`、`declaredAvailable: false`；`sysPrompt` 不变；不要因停用而隐藏或编造提示词 |
| 赢家有 `{{provider}}` / `{{model}}` 占位符的 `sysPrompt` | 生成为声明原文；替换只在 `planAssembly` / `substituteRoute`（`src/assembly/planner.ts:94-105,139-147`） | 继承投影原样返回原文；不显示替换后的装配文本，也不调用 `substituteRoute` |
| `sysPrompt` 为空串或仅空白 | `readText` 得到空串，`isFilled` false → 声明字段缺席（`src/catalog/registry-file.ts:292,300-302`） | 该层声明行 `sysPrompt` 缺席；生效同样缺席；不是「空字符串提示词」 |
| 写面移除字段后再读 | `setSysPrompt` 空值走删行（`src/control/registry-edit.ts:252-264`） | 下一份快照 / 层投影里该字段缺席；写成功后 `invalidate` 使下一代读取更新 |
| 模型只在合成 `dsh-default` 出现 | 默认对不可匹配；合并末尾合成 `source:'built-in'`、`synthesized:true`、无 `path`、无 `sysPrompt`（`src/catalog/alias-registry.ts:228-236`） | 继承列表只有内置 / 合成行（有效）；`readOnly: true`、无写目标；两层状态如实（可能都空 / 缺失 / 弃用）；右栏别名 `dsh-default` |
| 默认对服务在两次读取之间变化 | `readDefaultPair` 在 `load()` 内读取一次，`invalidate()` 才重读（`src/catalog/alias-registry.ts:175,201-206`） | 同一代内 `snapshot` 与内置指针一致；读令牌只覆盖本面写 revision / invalidate（§6.4），不承诺覆盖默认对变化 |
| 工作区层弃用且用户在空项目层上 `addModel` | 写面选目标文件后读取当前文本并 `readRegistryLayer`，失败返回 `invalid-content`（`src/control/registry-edit.ts:49-60`） | 投影应显示 `dropped` + 诊断；若给层可写事实，应标不可写 / 或让 UI 不提供该层作为新增目标；最终失败由写报告给出 |
| 用户层弃用、工作区层正常且条目在工作区 | 写面只读目标（工作区）文件 | 工作区模型正常 `effective` 且可写；用户层 `dropped` 显示原因，不影响本次写 |
| 存在但无声明 vs 文件缺失（若不新增事实） | 两者产出完全相同的层对象（空声明、无诊断） | 只能共享一个 `no-declarations` 态；不能把无声明写成确定事实，也不能靠读文件补齐 |
| 读取文件抛 I/O 异常 | `load()` 未捕获 `readTextFile` 的 reject（`:135`） | 该次 `prompt-lineage` 读取 reject → 传输层 500 `internal`（`src/dsh/host/wire.ts:238-241`），不是层状态；不要把它折成 `dropped` |
| `scope.projectRoot === null` 但 `registryLayers` 里仍有项目层（目录消失、祖先有 `.git` 或回退 cwd） | 见 §1.3；层对象可能为空层或带祖先声明 | 投影必须如实回显 `scope` 与真实层状态；不要在 DTO 内制造「无项目层」与「有项目层声明」的矛盾——先裁决修复 §1.3，或由构造函数显式定义取信哪一侧 |
| `available` 组折叠只作用于 `available` | `foldModelGroups` 不删条目、内容不变（`:459-475`） | 继承列表的行数 / 声明 / `sysPrompt` 不因组折叠变化 |

## 8. 待维护者裁决的问题

1. **是否给 catalog 增补「文件存在」同代事实**：在 `AliasRegistryLayerSnapshot` 加 additive 可选字段（`fileExists` 或层 `state: 'missing' | 'parsed' | 'dropped'`），让「文件缺失」与「存在但无声明」可区分；还是接受两者合并为 `no-declarations`？若加字段，命名用 `fileExists` 还是 `state`，是否同时暴露给 `/state` 快照（会成为 `ControlSnapshot.registryLayers` 的新字段）？
2. **层状态枚举的准确集合与命名**：`not-scanned` / `root-unresolvable` / `missing` / `empty` / `declared` / `dropped` 是否合适？`empty` 是否指「两表皆空」；`declared` 是否按合计 >0；是否要把 `root-unresolvable` 做成层状态还是只保留 `scope` 事实；层列表返回按层序数组还是 `Record`？
3. **层诊断的承载**：随继承投影响应内嵌（推荐）还是引用 `/state` 的 `aliasDiagnostics` / `findings`？内嵌时用既有 `AliasDiagnostic`（带 `message` 兜底）还是带 `messageKey` / `params` 但无 `message` 的紧凑形状？`unparseable-registry`（无 `messageKey`）如何保证可读而不新开诊断源——保留 `message` 兜底，还是破例为它补键？是否同时修 `RegistryLayerDiagnostic` 的同一缺口（那会改 #178 已交付 DTO 与测试）？
4. **与 `RegistryView.availability` 的共享粒度**：抽出的共享 helper 是否同时给 `RegistryView` 增补 `state` / `fileExists` / `message` 等 additive 字段，还是只在继承投影使用新层事实、`RegistryView` 保持现状？`present` 的旧语义保留并在文档纠正，还是改名/弃用（会破坏既有 DTO / 测试）？
5. **层 / 模型的可写事实边界**：投影是否要给层级 `writable` 与模型级 `writeTarget`？`dropped` 层标不可写、`missing` / `empty` 层允许新增、`not-scanned` / `root-unresolvable` 无目标——这是否就是写面同源规则？是否要抽共享 helper 与 `resolveEditFile` 共用（并是否在客户端禁止向 `dropped` 层新增，而不仅是显示错误）？
6. **目录不存在（坏 / 缺失 cwd）的现存分叉**：是否在本图（或独立票）修复 `resolveScope` 让失效目录的 `scanCwd` 归为 `undefined`，使 registry 真正按用户全局扫描，并且 `addModel` / `addAlias` 不会写到不存在路径 / 祖先项目根？这是 ADR-0007 的口径，但会改变现有 `core` / 写面行为（及其测试）；若不在本图修，继承投影只能如实暴露矛盾并需在 DTO 注释里说明，不能被当作干净事实源。
7. **响应形状与 `scanId`**：`prompt-lineage` 是像 `registry-view` 那样返回裸 DTO（含 `cwd` / `scope`，无 `scanId`，ETag 承担失效）还是像 `/state` 包一层 `{cwd, scanId, ...}`？继承投影是 GET 只读，倾向 `registry-view` 形状；客户端用 `signal` / 请求序号丢弃迟到响应即可。
8. **读令牌与客户端端口的落法**：把 `readPromptLineage` 加进 `ReadTokenPort`（并更新 `isReadTokenCapable`、三适配器与组合类型），还是新开 `PromptLineagePort`（可再带独立令牌读方法）？`resolveClientControl` 的返回类型 `ReadTokenCapableControlClient` 是否扩展为新组合类型？
9. **查询串严格度**：新 `GET /prompt-lineage` 是否按 `#191` 严格拒绝未知 / 重复参数（只认 `cwd` 一次），还是沿用 `/state` 当前只查 `cwd` 重复、忽略未知键的实现？建议前者，但 `/state` 与 reference 文档「只认 cwd」的措辞存在现实差异，需确认是否顺带统一。
10. **空态是否额外要服务端 `emptyReason` 机器码**：当前建议只回事实、由客户端从 `scope` / 层状态 / 计数 / 模型列表推导；若 UI 希望服务端给一个闭集原因（不复用 `emptyReasonOf`），要定义它是否进 DTO 以及客户端不可用 `present` 的约束。
11. **`prompt-lineage` 是否携带健康观测 / 观测注入**：地图只列别名 / 触达 Agent 关系事实，未要求 health；若复用关系核心时需要把 `resolveObservations` 走一遍，是否接受多一次读时注入？建议不带 health，保持纯读层事实 + 关系事实。
12. **ADR 与路由计数的更新方式**：ADR-0013 §2 写死「九条 exact 路由」、ADR-0014 写读面令牌；新增第 10 条读路由后，是修订 ADR 文本、加附注，还是只更新 docs/reference 与 `wire.ts` 常量？按 ADR-0011 的文档约定需要明确。

## 9. 与地图既有口径的关系 / 需要地图注意的点

- **不冲突，且被源码确认**：层序为 `project-dsh` → `user-dsh`（`aliasRegistryLayers`，`src/catalog/alias-registry.ts:86-93`；契约文档 `docs/reference/contract.md:114`），内置指针追加末尾；赢家以合并快照为准（`load` 先到先得，`:164-173`）；继承投影不得重跑合并；内置 / 合成无落点；`/prompt-preview` 独立且保持不变；DTO 只含机器事实。
- **需要地图明确的语义细化**：
  1. 地图说「内置 / 合成条目只读、不伪造落点」——对**默认对匹配已声明模型**的情形，模型条目本身不是内置也不是只读，只有 `dsh-default` 别名是内置；继承层序上的「内置 / 合成」行只应在模型实际 `source === 'built-in'`（合成，无 `path`）时出现，或在右栏作为内置别名事实。请在地图 Decisions 或下游实现票写清，避免 UI 把匹配默认对的声明模型标成只读。
  2. 地图要求层缺失 / 整层弃用 / 无项目层都要有呈现——**现有同代事实区分不了「文件缺失」与「存在但无声明」**；需要地图接受一个 additive loader fact（§2.4），否则地图的「层缺失」只能被降级为「无声明或缺失」的合并态。
  3. 地图要求与作用域回退保持一致——**当前 core 在目录不存在时仍把请求路径交给 registry 扫描**（§1.3），可能出现 `scope.projectRoot === null` 但快照含项目层声明的自相矛盾；需要地图裁决是修 scope / 写面还是明确投影如何取信。这也可视为对现有 ADR-0007 实现的一个缺口修正，不改变层优先级 / 合并规则。
  4. **`RegistryLayerAvailability.present` 的旧语义不可当作文件存在**；若在共享关系核心中直接复用它作为「层存在」判断，会把空项目层误报为存在、把缺失 / 弃用混在一起（§0.2、§4.3）。地图的「与模型关系投影共享同一关系核心」应约定：共享的是**推导 helper 与事实口径**，不是把旧的命名不精确字段原样搬进新 DTO。
- **未改变地图其他决策**：本票未发现需要推翻层优先级、合并、只读、折叠或预览隔离口径的证据；§5.1 的可写标注与 §2 / §4 的层事实补充只是实现映射，不是新的层策略。

## 10. 方法与证据口径

- **LSP 使用**：按 `AGENTS.md` 先用 `lsp_symbols` 定位，再 `read` / `grep` 核对正文。本次对 `src/control/registry-view.ts`、`src/control/endpoint.ts`、`src/control/registry-edit.ts`、`src/catalog/alias-registry.ts`、`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/prompt-model.ts` 用 `lsp_symbols(file_path=...)` 取文件大纲（`RegistryLayerAvailability` / `ControlHandler` / `createControlHandler` / `applyRegistryEdit` / `createAliasRegistryService` / `emptyReasonOf` / `buildPromptCards` 等符号位置与 `read` 行号一致）。**限制**：`lsp_symbols(query)` 的索引跨 linked worktree，按符号名曾先命中同仓另一个研究 worktree 的路径；本稿位置全部用 `file_path` 指向本 worktree 并回原文核对。Markdown、`.vendor/deepseek-harness` 宿主源码不在 LSP 覆盖内，用 `read` / `grep`（宿主 `systemPrompt` 只读了与本票相关的 `section()` / `assemble()` 片段）。未修改 TS / TSX，故未跑 `lsp_diagnostics` / `pnpm run check`。
- **证据分级**：本稿所有「强制 / 已实现」结论均给出本仓 `src/...:行` 或测试 `test/...:行`；宿主语义给出 `.vendor/deepseek-harness/...:行`；决策依据给出 ADR 行号。未启动真实 Host / 未跑集成测试复现目录消失分叉；该结论来自 `resolveScope`、`findProjectRoot`、`load`、`applyRegistryEdit`、`atomicWriteFile` 的静态路径核对（并用现有 test 的 GONE 语义说明现有覆盖范围，`test/control-scope.test.ts:19,94-98`）。
- **测试与基线观察**：`test/control-scope.test.ts` 只断言 GONE 时 `scope.projectRoot === null` 与数据退化，未断言 `registryLayers` / 写目标；GONE 测试使用根目录外的 `/scope-gone`（无祖先 `.git`），因此未覆盖「祖先有 git 仓库」的分叉。`test/control-registry-view.test.ts:470-521` 锁住了 `present` / `dropped` 的旧语义；`test/control-rpc-surface.test.ts:215-232` 锁住宿主 / 客户端 descriptor 对齐——实现票新增方法时这些测试会给出精确约束。
