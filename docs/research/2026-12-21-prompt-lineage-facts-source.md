# 服务端提示词继承投影：层序、赢家与可写落点的单一事实源

日期：2026-12-21。状态：**调研稿（冻结快照）**，供 map [#179](https://github.com/Golandro/dsh-agent-atelier/issues/179) 下的 `wayfinder:research` 决策票与后续实施票使用；本稿只陈述源码事实、推导规则与待裁决问题，不实现功能。

事实来源：
- 本仓工作树分支 `research/prompt-lineage-facts-source`（基线 `381d948`，已含 `2d8c569` / `a644000` / `bd4030f` / `6c49d8c` 的 Endpoint 接缝落地）。
- 宿主源码 `.vendor/deepseek-harness`（pin 依 `docs/research/2026-12-21-network-layer-adapters.md` 记录为 `22a53e17f6` / DSH `0.3.0-rc.4`；当前工作树 `.vendor` 内没有独立 git 元数据，pin 未独立复核，宿主事实只取实际读到的源码行）。
- 本仓 ADR-0004 / 0005 / 0007 / 0008 / 0009 / 0010 / 0012 / 0013 / 0014，以及研究稿 `docs/research/2026-12-21-network-layer-adapters.md`、`docs/research/2026-12-21-endpoint-seam-typert-rpc.md`。
- 符号定位用 LSP（`lsp_symbols` 查 `projectRegistryView`、`resolveEditFile`、`applyRegistryEdit`、`isReadOnlyModelEntry`、`buildPromptCards`、`modelGroupOf`、`composeSessionOf`、`createControlHandler`）；`lsp_diagnostics` 对 `registry-edit.ts` / `registry-view.ts` 返回 `total: 0`、`source: cache`/`push`，仅作现状基线，不当作「无错误证明」。宿主源码与 Markdown 在 LSP 覆盖之外，回退 `read`/`grep`。

## 0. 结论速览

1. **层序事实源是「同代合并快照 + 层投影」两样数据的并集，赢家只能取合并快照。** 层的物理顺序由 `aliasRegistryLayers` 固定为 `project-dsh` → `user-dsh`（`src/catalog/alias-registry.ts:86-93`）；`registryLayers` 保留每层原始声明但不含合并赢家与折叠结果（`src/catalog/alias-registry.ts:134-175`、`src/contract/types.ts:225-250`）；`snapshot.models` 是条目级先声明者胜出的合并结果，并在最后追加内置别名/合成条目、折叠模型组（`src/catalog/alias-registry.ts:164-175,218-237,459-475`）。投影不得重做 merge，也不得从 `registryLayers` 推断生效值。
2. **同名跨层声明是「整条覆盖」不是「字段继承」。** 赢家层的一条 `ModelDeclaration` 原样成为 `ModelDefinition`（`{...entry, source, path}`，`src/catalog/alias-registry.ts:163-173`）；低层同名条目的 `provider` / `model` / `sysPrompt` / `available` / `modelGroup` / `effort` 全部被丢弃。赢家未声明 `sysPrompt` 时，生效值就是「无」，不会由低层补位。
3. **`sysPrompt` 装配注入链只认生效赢家：** `ModelDefinition.sysPrompt`（`src/contract/types.ts:161-162`）→ `composeSessionOf` / `winningModelOf` 仅在 `selectedBy === 'alias'` 时回查快照赢家（`src/control/session-agent.ts:65-106`）→ `planAssembly` 在 `sysPrompt` 非空时产生 `atelier:model-sys` system 行（order `-500`、`variesWith: ['model']`、`executable: true`、`interpolate: false`），并用赢家路线替换 `{{provider}}` / `{{model}}`（`src/assembly/planner.ts:29,54,92-106,145-147`）。原生 `model:` 胜出的链（`selectedBy === 'raw'`）没有模型条目，不产生该行。
4. **`/prompt-preview` 维持独立宿主装配读面，继承投影不得触碰它。** 预览通过 `composeSession` + 真实 `systemPrompt.assemble()`（含 waterfall 副作用）+ `planAssembly` + `buildPromptSegments` 产出视图（`src/dsh/host/prompt-preview.ts:5,33,170,223-250,276,282`；`src/contract/prompt-preview-route.ts:9-15,189-238,265-278`；ADR-0009）；继承投影只读配置事实，不跑装配、不读预览、不调用 `resolveObservations`。
5. **可写落点已有唯一规则：** 对已有条目的 `setSysPrompt` / `setAvailable` / `deleteModel`，写面按 `modelName` 取合并快照的生效条目，只读判定 `isReadOnlyModelEntry(entry)` 为 `source === 'built-in' || path === undefined`（`src/control/model-entry.ts:19-21`），可写则落该生效条目的 `path`（`src/control/registry-edit.ts:112-176`）。被覆盖的低层声明没有按层编辑入口；在现有 `RegistryEdit` 联合下它只能是只读展示。
6. **内置 / 合成有两个不同形态，不能混写：** 默认对匹配到已声明模型（`provider`+`model` 精确相等）时，只追加内置别名 `dsh-default` 指向该已声明条目，该模型条目仍是用户/项目层声明、仍可写（`src/catalog/alias-registry.ts:222-227`）；仅当默认对匹配不到任何已声明条目时，才合成 `dsh-default` 模型条目（`source: 'built-in'`、`synthesized: true`、无 `path`、无 `sysPrompt`、`available: true`）并追加内置别名（`src/catalog/alias-registry.ts:228-236`）。因此「内置 / 合成」作为模型层声明只出现在合成条目上；内置别名指向已声明模型是右侧关系事实，不是模型层。
7. **层缺失与层异常必须分开表达：** 层文件缺失与层文件为空在读面都表现为 `registryLayers` 中该层存在且 `models/aliases` 为空，当前数据结构无法区分二者；被弃用层有 `aliasDiagnostics`（`path` 匹配）可辨（`src/catalog/alias-registry.ts:134-159`；`src/control/registry-view.ts:784-796`）。`project-dsh` 在显式用户全局（`cwd: null`）时根本不在 `registryLayers` 中（`src/catalog/alias-registry.ts:86-93`、`src/control/core.ts:183-190`）。层序不要伪造「无声明槽位」；用顶层层事实 + 每模型稀疏声明列表表达。
8. **与 #178 关系投影共享纯关系核心，但共享的是上下文与判定函数，不是整份 `RegistryView`。** 可复用 `modelsByName` / `layerBySource` / `modelRefsByName` / `aliasesByModelName` / `routeAliases` / `agentsByAlias` 索引、`effectiveDisabledByOf`、`group` 构建、`reachFor`、层可用性与诊断事实、`rowKey` 命名习惯（`src/control/registry-view.ts:326-393,529-654,688-795`）。提示词投影独有的是：每模型全部层声明、生效声明标记、原始与生效 `sysPrompt`、可写落点与按声明的只读原因。注意 #178 合并行里的 `declaration` 是快照赢家（其 `available` 已折叠），逐层原始声明必须取 `registryLayers` 或 `refs[*].declaration`（`src/control/registry-view.ts:534-575`），不能拿合并行的 `declaration` 冒充原始声明。
9. **Endpoint 适配是「新增一个读面操作」，不是改 `/prompt-preview` 或扩冻结 `ControlClient`：** `ControlCore.promptLineage` + `ControlHandler.promptLineage(cwd, call?) : Promise<EndpointRead<PromptLineageView>>`；令牌键 `tokenOf('promptLineage', scope)`；REST 新增 `GET /agent-atelier/prompt-lineage` 进显式只读集合，沿用 `etag` / `If-None-Match` 弱比较 / 304；RPC 增加 strict descriptor、service 方法、手写客户端 contribution 条目；客户端加可选 `PromptLineagePort`，令牌读能力并入现有 `ReadTokenPort` 交叉类型模式（`src/control/endpoint.ts:33-36,74-115,137-246`、`src/dsh/host/wire.ts:88-135,269-303`、`src/dsh/host/endpoint.ts:332-492`、`src/control/read-token-port.ts:30-54`）。

## 1. 事实基线

### 1.1 层、合并与组折叠

- 层表唯一来源 `aliasRegistryLayers(projectRoot, dshHome)`：有项目根则 `[project-dsh, user-dsh]`，无项目根只有 `[user-dsh]`（`src/catalog/alias-registry.ts:86-93`）。`resolveScope` 显式 `cwd: null` → `scanCwd: undefined`、`projectRoot: null`；目录不可解析时 `projectRoot: null`（`src/control/core.ts:179-191`）。
- `load(projectRoot)` 逐层读文件：缺文件或整层被弃用都压入一个空层快照（保留 `source`/`path`）；有效层压入原始 `models`/`aliases` 并参与合并（`src/catalog/alias-registry.ts:123-175`）。同代 `snapshot` 与 `layers` 共享同一 `AliasLoad`（`src/catalog/alias-registry.ts:64-69,189-194`）；`ControlCore` 的 `readControlInputs` 并行读同一代输入，`snapshot` 与 `registryView` 共用它（`src/control/core.ts:193-222,233-260,307-318`）。
- 合并规则是**名字级先声明者胜出**：`claimedModels` / `claimedAliases` 按层顺序（工作区先于用户）占位，后层同名条目被跳过；条目原样带上 `source` 与 `path`（`src/catalog/alias-registry.ts:164-173`）。层内重复模型名、保留名 `dsh-default`、未知字段、缺 `provider`/`model`、非布尔 `available` 都会使整层被 `readRegistryLayer` 丢弃，不会半合并（`src/catalog/registry-file.ts:142-143,152-205,208-227,247-297`）。
- 读器对 `sysPrompt` 只在非空时保留字段（`isFilled` 语义，`src/catalog/registry-file.ts:288-296`）；即 `sysPrompt: ""` 读起来等于未声明。`available` 缺省为 `true`，读器归一（`src/catalog/registry-file.ts:279`）。
- 内置部分在合并之后追加：`withBuiltInAlias` 仅当宿主默认对可读时执行；匹配用合并后列表按 `provider` + `model` 精确找第一条，找到则仅追加内置别名；否则合成隐式模型条目并追加内置别名（`src/catalog/alias-registry.ts:175,218-237`）。内置别名与合成条目的 `source` 为 `'built-in'`，无 `path`（`src/contract/types.ts:187-193,208-212`）。
- 组折叠在 `withBuiltInAlias` 之后：只遍历 `snapshot.models` 中的**生效条目**，收集 `available === false` 的 `modelGroupOf(entry)`（`modelGroup ?? modelName`），再把同组仍为 `true` 的生效条目翻成 `false`（`src/catalog/alias-registry.ts:245-247,459-475`）。被同名覆盖的低层声明不在快照里，它的 `available: false` 或 `modelGroup` 不参与折叠；`registryLayers` 上的原始 `available` 仍是声明值，不含折叠结果（`src/contract/types.ts:213-233`）。

### 1.2 `sysPrompt` 装配注入链

- 契约字段：`ModelDeclaration.sysPrompt?: string`（`src/contract/types.ts:156-162`）；`ModelDefinition` 继承它（`:187-193`）。
- 会话胜家：`composeSessionOf` 只在 `resolution.report.selectedBy === 'alias'` 时，用报告里无 `skipped` 的候选 `modelName` 回查 `snapshot.models`（`src/control/session-agent.ts:65-106`）。原生 `model:` 胜出（`selectedBy === 'raw'`）不贡献模型条目。
- 装配规划：`planAssembly` 检查 `session.model?.sysPrompt` 非 `undefined` 且非 `''` 才插入 `atelier:model-sys`（`src/assembly/planner.ts:90-106`）；`substituteRoute` 只替换 `{{provider}}` / `{{model}}`，其余模板因 `interpolate: false` 原样保留（`:145-147`）。
- 预览读面：宿主 `createPromptPreview` 确实调 `control.composeSession`，再取 `systemPrompt.assemble()` 并投影分段；它声明并返回副作用，不缓存、不自动重载（`src/dsh/host/prompt-preview.ts:157-170,223-282,663`；`src/contract/prompt-preview-route.ts:9-15,265-278`；ADR-0009；宿主 `assemble()` 定义在 `.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:696`）。

### 1.3 写面与落点解析

- `applyRegistryEdit` 先把编辑交给 `resolveEditFile`，再读目标文件、用 `readRegistryLayer` 校验前后文本，最后原子写入并 `aliasRegistry.invalidate()`（`src/control/registry-edit.ts:43-75`）。坏层不拼接（`:55-60`）。
- `resolveEditFile`：`addAlias` / `addModel` 用显式 `edit.source` 在 `aliasRegistryLayers(projectRoot, dshHome)` 找目标层，找不到（如用户全局下写项目层）返回 `invalid-edit` / `layerUnavailable`（`:117-155`）；其余编辑按 `modelName`（或 `alias`）查 `getModel` / `getAlias`，`undefined` 返回 `not-found`（`:156-163`）；`isReadOnlyModelEntry(lookup) || lookup.path === undefined` 返回 `read-only`，否则落 `lookup.path`（`:164-175`）。
- 只读写回状态：`statusForWriteReport` 把 `read-only` / `conflict` 映射为 409，`not-found` 为 404，其余为 500；`codeForReport` 区分 `conflict` 与 `read-only`（`src/control/client-errors.ts:69-96`）。
- `setSysPrompt` 拼接：空串或 `undefined` 删除该字段行，非空则按标量写入（`src/control/registry-edit.ts:252-264`）；`addModel` 只在 `sysPrompt` 非 `undefined` 且非空时写该行（`:318-336`）。`deleteModel` 删除同名块（`:297-308`）。
- 注意：`addAlias`/`addModel` 的 `resolveEditFile` 用 `context.resolveProjectRoot()`，而 core 传入的是 `scope.scanCwd`（请求的 cwd，不一定是走查后的 `scope.projectRoot`）（`src/control/core.ts:283-290` 对比 `:179-191`）。详见 §3.4。

### 1.4 现有视图与消费侧

- `RegistryView` 单次只读一个空间/一个类别：`ModelRow` 同时带声明面与生效面、`declaredAvailable?`、`declaredGroup?`、`editable`、`folded`、`effectiveDisabledBy`、`aliases`、`fanIn`、`reach` 等（`src/control/registry-view.ts:109-135,529-586`）；它不携带顶层 `sysPrompt`，且合并空间只给赢家声明面（`src/control/registry-view.ts:529-575`）。
- 系统提示词页 `buildPromptCards` 只从 `snapshot.models` 生成每模型一张生效卡片，不展示被覆盖层（`src/client/chunks/registry/prompt-model.ts:1-8,21-41,73-110`）；卡片 `prompt: entry.sysPrompt ?? ''`（`:96`），可写性 `canEditPrompt = !card.readOnly`（`:137-139`），保存编成 `{ kind: 'setSysPrompt', modelName, sysPrompt }`（`:148-152`）。模型详情里的 `modelPromptOf` 注释明写「详情暂读旧快照的合并模型（等 #179 继承投影迁移）」（`src/client/chunks/registry/model-detail.ts:21-24`）。
- #178 的模型关联页行与组事实全部来自服务端 `RegistryView`，客户端不做层合并、池、fan-in/reach、组折叠或健康判定（`src/client/chunks/registry/registry-view-read.ts:1-21`；`src/control/AGENTS.md` registry 小节）。

### 1.5 Endpoint 接缝现状（#197–#200 落地后）

- 共享 handler：`createControlHandler` 持有单调 `revision`，`tokenOf(parts)` 生成 `W/"revision:..."` 弱令牌，不做内容哈希；成功写（`reportChanged`）与 `invalidate` 推进 revision，plan 拒绝与失败写不推进（`src/control/endpoint.ts:137-155,208-231`）。读面操作返回 `EndpointRead<Value>`（`:33-36`）；`state` 令牌键 `('state', scope)`，`registryView` 令牌键 `('registryView', scope, query.*)`（`:158-185`）。
- 宿主绑定：`createHostEndpoint` 把 handler 装成 nine 条 strict descriptor + 同 service 方法，并给 service 装 `typertRemote` binding；`installHostEndpoint` 总是 provide service，`ctx.get('typert')` 在场才注册 contribution（`src/dsh/host/endpoint.ts:265-276,332-492,504-519`）。`RemoteError` 翻译覆盖 `EndpointUnavailableError` / `UnknownAgentError` / 写报告状态（`:298-329`）。
- REST：`CONTROL_ROUTE_PATHS` / `ROUTES` 固定九条 exact 路由；显式只读集合只有 `state` 与 `registry-view`（`src/dsh/host/wire.ts:88-135`）。GET 只读路由免 marker / content-type / body；`readResult` 把令牌放 `etag` 头并处理 `If-None-Match`（弱比较）→ 无 body 304（`:199-212,269-287`）。`ui-host` 用同一 handler 挂 `installHostEndpoint` 与全部 `CONTROL_ROUTE_PATHS`，`auth` 仍由宿主 WebServer 决定（`src/dsh/host/ui-host.ts:61-94`）。
- 客户端：冻结 `ControlClient` 只有七个成员（`src/control/client.ts:38-49`）；可选能力用交叉类型补：`PreviewCapableControlClient`、`RegistryViewPort`、`ReadTokenPort`（`src/control/client.ts:68-154`、`src/control/preview.ts:27-32`、`src/control/registry-view-port.ts:12-17`、`src/control/read-token-port.ts:30-54`）。HTTP 适配器用 `requestRead` 发 `If-None-Match` 并解析 `etag`/304；RPC 适配器直接透传 `EndpointRead.token`（`src/control/http-client.ts:121-142,202-209`；`src/control/rpc-client.ts:58-120,169-189,238-244`）。浏览器手写 strict contribution 的 `ENDPOINT_REMOTE_METHODS` 与宿主 descriptor 必须逐项对齐（`src/dsh/client/endpoint-remote.ts:19-79`）。

## 2. 继承投影派生规则

### 2.1 输入与同代边界

纯函数入参建议直接复用 #178 的输入形状：`agents`、`aliasSnapshot`、`registryLayers`、`aliasDiagnostics`、`scope`、`cwd`（`src/control/registry-view.ts:248-256`），由 `ControlCore.promptLineage` 经 `readControlInputs` 一次性读取，保证快照、层投影、诊断同代（`src/control/core.ts:193-222`）。投影**不**调用 `composeSession`、`registryView`、`resolveObservations`、`planAssembly`、`assemble()` 或任何写路径；不重跑合并、不重跑组折叠。

### 2.2 层序与声明集合

1. 层的展示先后固定为 `project-dsh` → `user-dsh` → `built-in`，从显式层秩表读取，不依赖 `registryLayers` 的数组下标（现有 `SOURCE_RANK` 已是同序：`src/control/registry-view.ts:874-878`）。
2. 对每个生效模型名（`snapshot.models` 中的 `modelName`，唯一），把 `registryLayers` 中声明了该名字的条目按层次序取出，得到该模型的声明列表。层内不可能有重名声明（`src/catalog/registry-file.ts:208-219`），所以每个层最多一条。
3. 赢家由 `snapshot.models` 的对应条目决定，而不是由声明列表 `[0]` 重新推断；生效条目的 `source` / `path` 即赢家来源与落点（`src/catalog/alias-registry.ts:163-173`）。声明列表中与 `effective.source` 相同的那条标 `effective: true`，其余声明标 `shadowed: true`。
4. 仅当生效条目的 `source === 'built-in'`（即合成条目）时，在声明列表末尾补一条 `built-in` 声明事实（`synthesized: true`、`path` 缺席、`available: true`、无 `sysPrompt`）；不要为项目层或用户层补「空声明」槽位。若内置别名匹配到已声明模型，该模型没有 `built-in` 模型声明，内置别名只出现在右侧关系事实中。
5. 缺失层的表达放在视图顶层：`project-dsh` 在显式用户全局时未被扫描（`registryLayers` 无该层）；层被弃用时该层仍是空层且 `aliasDiagnostics` 中有对应 `path` 的诊断（`src/catalog/alias-registry.ts:134-159`）；层在但无声明时只是该模型没有该层声明。UI 若要显示「该层没有声明 / 层被弃用 / 层未扫描」，从顶层层事实 + 声明列表组合判断；DTO 不伪造 `declared: false` 的占位声明。
6. 已知数据缺口：层文件缺失与层文件为空都落为「空层」，`AliasRegistryLayerSnapshot` 没有存在性字段（`src/contract/types.ts:225-233`；`src/catalog/alias-registry.ts:134-139`），所以投影只能如实说「该层已扫描、0 条声明」，不能断言文件存在与否。若要区分需改 catalog/contract，超出本图范围，留待裁决。

### 2.3 赢家与生效值

- 每个声明条目原样携带该层的原始字段：`provider`、`model`、`sysPrompt?`、`available`、`modelGroup?`、`effort?`（`ModelDeclaration`，`src/contract/types.ts:156-184`），并带上层来源、路径、是否生效、是否被覆盖、是否可编辑与只读原因。
- 生效面由快照赢家直接投影：`provider` / `model` / 结构化 `route` / `sysPrompt?`（保持缺席，不补空串）/ `available`（已折叠）/ `source` / `path?` / `synthesized` / `group`（`modelGroup ?? modelName`）。折叠归因复用 `effectiveDisabledByOf(available, winnerDeclaredAvailable)` 的语义（`src/control/registry-view.ts:539-548,648-654`）：赢家原始声明 `available: false` → `declaration`；否则 `available: false` → `group`；可用 → `null`。
- 不要把折叠后的 `available` 写回声明面：低层原始声明按文件原值显示；赢家原始 `available` 取自 `refs` 中赢家声明（`registryLayers` 或 `modelRefsByName` 的 `declaration`），不取合并快照的 `available`（`src/control/registry-view.ts:539-544` 已有先例）。
- 不生成任何拼装后的 `*_prompt` 文本、不替换 `{{provider}}` / `{{model}}`；替换属于装配规划，不属于继承事实（`src/assembly/planner.ts:145-147`）。

### 2.4 稳定排序与稳定键

- 左栏模型顺序：按模型名排序，使用与现有视图一致的 `localeCompare(..., 'zh-CN')`（`src/control/registry-view.ts:880-885`；`src/client/chunks/registry/prompt-model.ts:104-109` 的卡片排序同向）；模型名在合并快照中唯一，因此没有并列键。不要用数组下标做身份或排序兜底。
- 稳定键：模型 `model:${modelName}`；层声明 `${layerSource}:${modelName}`（`project-dsh:gpt5`、`user-dsh:gpt5`、`built-in:dsh-default`）；别名引用直接用别名名（合并快照中唯一）；`reach` 用稳定顺序（agent 名 + 排序后的 `via`）。这与 `rowKey(kind, space, name)`（`src/control/registry-view.ts:712-714`）的「不用下标」纪律一致。
- 声明列表顺序固定为层秩（工作区 → 用户 → 内置/合成），同一模型多条声明的展示顺序不随输入对象键序变化。右侧 `aliases` / `fanIn` / `reach` 建议沿用 #178 的既有顺序（快照别名顺序 / agent 快照顺序，`via` 按 `compareCodepoint` 排序，`src/control/registry-view.ts:688-699`），避免两份投影在同一 scope 下给出不同顺序；若未来需要按名称排序，应同时调整 #178 与共享核心，而不是只在提示词投影里排一次。

### 2.5 与 #178 共享关系核心的边界

建议把 `src/control/registry-view.ts` 里目前私有的纯逻辑提成 control 内部共享模块（例如 `registry-relation.ts`），由 `registry-view.ts` 与 `prompt-lineage.ts` 共同 import；公共导出面不变，不新增跨域依赖。共享内容与归属：

| 能力 | 归属 | 依据 |
| --- | --- | --- |
| 输入索引（`modelsByName`、`aliasesByName`、`layerBySource`、`modelRefsByName`、`aliasRefsByName`、`aliasesByModelName`、`routeAliases`、`agentsByAlias`） | 共享核心 | `src/control/registry-view.ts:326-410` |
| 层关系（`mergedRelation` / `layerRelation`）与层可用性/诊断事实 | 共享核心 | `src/control/registry-view.ts:742-795` |
| 生效折叠归因 `effectiveDisabledByOf`、组事实 `buildGroups` / `groupMemberOf` | 共享核心 | `src/control/registry-view.ts:588-654` |
| `reachFor`（`aliases ∪ fanIn` → agent `modelOrder` 触达） | 共享核心 | `src/control/registry-view.ts:583-584,688-699` |
| 条目只读/可写判定与落点解析 | 写面与投影共用，放 `src/control/model-entry.ts` | `src/control/model-entry.ts:19-21`；§3 |
| 每模型全部层声明 + 原始/生效 `sysPrompt` + 生效声明标记 + 按声明只读/可写原因 | 提示词投影独有 | 现有 `RegistryView` 合并行只有赢家声明面，`ModelRow` 无顶层 `sysPrompt`（`docs/reference/control.md:811,1684`；`src/control/registry-view.ts:529-575`） |
| 不进入本投影：运行时 `health` / `healthObservation`、查询过滤/排序、池选择/状态、`RegistryView` 的 `groups` 完整字典、装配/预览文本 | — | 配置事实与运行时观测分轴（`src/resolve/observations.ts:1-17`）；`prompt-preview` 独立（ADR-0009） |

注意：不要为了「复用」而在 `promptLineage` 里调用 `projectRegistryView` 再二次拆解——那会强制计算组事实、健康投影与查询求值，还会丢掉逐层声明（`src/control/registry-view.ts:286-324`）。应共享内部纯函数/上下文构建，而不是共享整份视图对象。

## 3. 可写落点同源方案

### 3.1 现有写面事实摘要

- 对已有模型条目的编辑（`setAvailable` / `setSysPrompt` / `deleteModel`）永远指向合并快照的**生效**条目所在文件；写面没有 `layer` / `source` 参数（`src/control/types.ts:138-161`）。
- `isReadOnlyModelEntry(entry)` 是唯一只读谓词，`source === 'built-in' || path === undefined`（`src/control/model-entry.ts:19-21`）；视图与写面都已调用它（`src/control/registry-edit.ts:164-174`、`src/control/registry-view.ts:545,630`）。
- 因此被更高层覆盖的同名低层声明在现有写面下**没有任何落点**：按名解析只能命中更高层文件。只有显式指定层的 `addAlias` / `addModel` 能落到指定层（并拒绝该层已有同名条目），但那是新增而非修改既有低层声明（`src/control/registry-edit.ts:117-155,309-336`）。
- 当前 `RegistryView` 已表达同样的语义：层空间的 `editable = !readOnly && source === effective.source`（`src/control/registry-view.ts:546,577,641`）。提示词投影的按声明 `editable` 应保持一致：只有生效声明且 `!readOnly` 才可编辑。

### 3.2 抽出的共享纯函数（建议）

把落点规则收敛为无 I/O、无 catalog 依赖的纯函数，放在已经浏览器安全且被矩阵放行的 `src/control/model-entry.ts`（或同域新模块，但不增跨域入口）：

```ts
// src/control/model-entry.ts
export type ModelLanding =
  | { readonly kind: 'writable'; readonly layer: 'project-dsh' | 'user-dsh'; readonly path: string }
  | { readonly kind: 'read-only'; readonly reason: 'built-in' | 'missing-path' }

export function modelLandingOf(entry: Pick<ModelDefinition, 'source' | 'path'>): ModelLanding

export function effectiveDeclarationOf<T extends { readonly source: AliasRegistrySource }>(
  declarations: readonly T[],
  effectiveSource: AliasRegistrySource,
): T | undefined
```

- `modelLandingOf` 与 `isReadOnlyModelEntry` 共用同一判断：`source === 'built-in' || path === undefined` → 只读并给出机器原因；否则用条目自身 `source`（必为 `project-dsh` / `user-dsh`）与 `path` 返回可写落点。**不再从 `scope` 或层表重新推导路径**——已有条目的写面落点就是快照条目的 `path`（`src/control/registry-edit.ts:166-175`）。
- `registry-edit.ts` 的 `resolveEditFile` 改用 `modelLandingOf(lookup)`：不可写时按 reason 返回既有 `read-only` 诊断（`notUserEditable`）；可写时直接用 `landing.path`。行为与现状逐字等价，测试应锁定「内置 / 合成 / 无 path / 普通层条目」四类结果。
- `addAlias` / `addModel` 的显式层目标解析不在 `modelLandingOf` 内：它需要 `aliasRegistryLayers(projectRoot, dshHome)`（catalog 侧，`src/catalog/alias-registry.ts:86-93`），属于写面的层表查找；可另抽 `layerTargetOf(source, layers)` 纯函数供写面与投影的「层可用性」事实共用，参数传入层表，避免 `model-entry.ts` import catalog（否则浏览器安全子入口会拉起服务端模块，违反 ADR-0008 的窄子入口约束）。
- 投影侧对每条声明计算可写性：`effective && !isReadOnlyModelEntry(effective)` 才可写；被覆盖声明给 `editable: false` 与机器原因（如 `'shadowed'` / `'built-in'` / `'synthesized'` / `'no-path'`）。模型级 `landing` 直接调用 `modelLandingOf(effective)`。

### 3.3 依赖方向核对（ADR-0005 / ADR-0008）

- 放 `src/control/model-entry.ts` 不新增跨包 import：它已只依赖 `contract` 类型，并被矩阵列入 client 运行期白名单（`docs/adr/0008-domain-package-layout.md:21`；`src/control/AGENTS.md`）。纯函数只接收 contract 形状（`ModelDefinition` 子集、层快照数组），不 import `node:*`、不 import catalog/yaml，ADR-0005 的「写面与读者配对、control 不演化第二份解析语义」不受影响（`src/control/registry-edit.ts` 仍用 `readRegistryLayer` 校验写前写后文本）。
- 不改变 `ControlClient` 冻结接口；若未来客户端要在运行期调用该落点函数，只需从现有窄子入口 `model-entry.ts` 取，矩阵无须新增入口。若坚持新建模块，则必须先改矩阵与 self-test（ADR-0008 后果），成本更高，不推荐。

### 3.4 已发现的范围不一致（需维护者裁决，不在本票修）

1. **子目录 cwd 的 `addModel` / `addAlias` 落点：** `applyRegistryEdit` 把 `resolveProjectRoot: () => scope.scanCwd` 交给 `RegistryEditContext`（`src/control/core.ts:283-290`），而 `scope.scanCwd` 是请求的 cwd（`src/control/core.ts:183-190`），不是走查后的 `projectRoot`。写面已有条目的 `setSysPrompt` 走快照 `path`（正确指向走查后的项目层），但 `addModel` / `addAlias` 用 `aliasRegistryLayers(projectRoot, dshHome)` 直接把请求 cwd 当项目根（`src/control/registry-edit.ts:145-154`）。现有 `control-scope` 测试只覆盖「显式工作空间根」与「用户全局」，未覆盖子目录 cwd（`test/control-scope.test.ts:108-140`）。对提示词投影的影响：若未来 UI 用 `promptLineage.landing.path` 展示落点，它必须取生效条目的 `path`（正确），而「新增到项目层」的落点提示仍会受此不一致影响。建议另票明确改为 `scope.projectRoot`（并补子目录测试）；本票投影不自行修正或复刻这个漂移。
2. **目录已不存在时 `scope.projectRoot` 与 `registryLayers` 可能不一致：** host 的 `resolveProjectRootFor` 在目录不存在时返回 `undefined`（`src/dsh/host/core.ts:83-87`），所以 `scope.projectRoot` 为 `null`；但 `readControlInputs` 仍用请求 cwd 调 `aliasRegistry.layers({ cwd })`（`src/control/core.ts:212-220`），`findProjectRoot` 会从该 cwd 向上找 `.git`，找不到则把 cwd 自己当根（`src/catalog/roots.ts:25-33`），于是 `registryLayers` 仍可能带一个空的 `project-dsh` 层。现有 `registry-view` 的 `availability.spaces.project` 读 `scope.projectRoot !== null`，而 `availability.layers['project-dsh'].present` 读 `registryLayers`（`src/control/registry-view.ts:770-796`），两者在该边界可能矛盾。提示词投影应以 `registryLayers` 的层事实为准报告「该层是否被扫描/被弃用」，并把 `scope` 作为独立事实回显；是否统一由另一张票裁决。

## 4. 边界案例推演

| 场景 | 合并 / 注入事实 | 投影应呈现 | 写面结果 |
| --- | --- | --- | --- |
| **同名跨层，路线与 sysPrompt 不同**：project 声明 `gpt5: {provider: acme, model: chat, sysPrompt: "ws"}`，user 声明 `gpt5: {provider: other, model: x, sysPrompt: "user"}` | `snapshot.models` 只有一条 `gpt5`（source `project-dsh`，route `acme/chat`，`sysPrompt: "ws"`）；user 条目被 `claimedModels` 跳过（`src/catalog/alias-registry.ts:164-168`） | 声明列表 `[project-dsh:gpt5 (effective), user-dsh:gpt5 (shadowed, editable:false)]`；各自带原始 provider/model/sysPrompt；生效面取快照 `acme/chat` + `"ws"`；不把 user 的 `"user"` 当候选，也不因 project 漏写 `sysPrompt` 而继承 user 的 | 只读/写都指向 `project-dsh` 文件的生效条目；修改 user 声明没有落点 |
| **赢家未声明 sysPrompt**：project 声明 `gpt5` 无 `sysPrompt`，user 声明 `gpt5` 有 `sysPrompt: "user"` | 生效条目的 `sysPrompt` 为 `undefined`；`planAssembly` 不产生 `atelier:model-sys`（`src/assembly/planner.ts:94-95`） | 生效面 `sysPrompt` 缺席；user 声明仍显示其原始 `sysPrompt` 但标 shadowed；不得把「生效无提示词」误标为「继承 user」 | 同左，只读展示 |
| **只有内置 / 合成** | 默认对匹配不到声明 → 合成 `dsh-default`（built-in，无 path，无 sysPrompt，available true），并追加内置别名（`src/catalog/alias-registry.ts:228-236`）；默认对匹配到声明 M → 只有内置别名指向 M，M 仍是声明条目（`:222-227`）；无默认对 → 无内置别名/合成 | 合成情形：声明列表只有一条 `built-in:dsh-default`（effective、synthesized、无 path、editable:false）；`landing` 为 `read-only`（reason `built-in` / `synthesized`）；右侧 `aliases` 可含内置别名。匹配声明 M 的情形：M 的声明全部来自层，`landing` 按其 `path` 正常给出可写（若来自层）；内置别名只进 `relation.aliases`，**不**生成 `built-in` 模型声明 | 对 `dsh-default` 调 `setSysPrompt` → `getModel` 命中合成条目 → `resolveEditFile` 返回 `read-only` 409（`src/control/registry-edit.ts:166-174`、`src/control/client-errors.ts:69-96`）；对 M 可写 |
| **只有 user 层 / 项目层缺席** | 显式 `cwd:null` 时 `registryLayers` 只有 `user-dsh`；项目层存在但无该模型声明时两层都在、modelRefs 只有 user；项目层被弃用时层在但 `models: []` 且有诊断 | 用户全局：顶层层事实显示 `project-dsh` 未扫描；模型声明只有 `user-dsh`，标 effective；`landing` 指向 user 层。项目层在但未声明：两层都列出，模型声明只有 user；不得凭空生成 project 槽位。项目层被弃用：层事实 `dropped: true` + 诊断，模型声明只有 user 或退回内置 | 用户全局下 `addModel` 选项目层被拒 `layerUnavailable`；对 user 生效条目 `setSysPrompt` 正常写 user 文件；项目层被弃用时写生效 user 条目可成功（写面只校验目标层可解析），写项目层被 `invalid-content` 拒绝（`src/control/registry-edit.ts:55-60,145-154`） |
| **组折叠后赢家可用性变化**：project 声明 `fast` 与 `slow`（同 `modelGroup: gpu`，`available: true`），user 声明 `alt`（`modelGroup: gpu`，`available: false`） | 折叠只看生效条目：`alt` 触发 `gpu`，`fast` / `slow` 快照 `available` 都变 `false`（`src/catalog/alias-registry.ts:459-475`）；若 user 的低层 `fast` 声明 `available: false` 但被 project 同名 `fast` 覆盖，它不在快照里，不触发折叠 | `fast` 声明原始 `available: true`，生效 `available: false`，`effectiveDisabledBy: 'group'`；`alt` 声明与生效均 `false`、`effectiveDisabledBy: 'declaration'`；不得把被覆盖声明的 `available: false` 当作组触发者 | `setAvailable` 按生效条目所在文件改写；写 `fast` 的 available 会改 project 文件；低层被覆盖声明无入口 |
| **多级别名指向同一模型 / 同路线** | 别名目标只能是模型条目名，不能嵌套别名（`src/contract/types.ts:196-205`）；`aliasesByModelName` 按模型名汇总所有生效别名（含内置别名）；`routeAliases` 按结构化 `routeKey(provider/model)` 汇总非内置别名（`src/control/registry-view.ts:339-364`）；`reach` 取 `aliases ∪ fanIn` 中任一别名出现在 agent `modelOrder` 的 agent（`:365-375,583-584,688-699`） | 右侧 `aliases`：指向本模型的别名列表（含内置别名，若指向它）；`fanIn`：同路线其他别名的既有语义（排除内置）；`reach`：按 agent 列出 `via` 别名名。多级别名本身不改变模型层序或生效 sysPrompt | 不改写面；重映射别名走 `aliasRegistry` 生效别名路径（`src/control/registry-edit.ts:156-175`） |
| **层异常：整层被弃用 / 文件缺失** | 语法/模式错误整层丢弃并产生 `AliasDiagnostic`（`code` + `path` + 可选键化字段，`src/catalog/registry-file.ts:152-205`）；`registryLayers` 仍保留该层空快照；缺失文件也是空层（`:134-139`） | 顶层层事实 `dropped: true` + 诊断（机器键，不含 `message` 文本，沿用 `RegistryLayerDiagnostic`，`src/control/registry-view.ts:175-179,784-796`；测试断言无 `message`：`test/control-registry-view.test.ts:503-520`）；模型声明列表不出现被弃用层的条目；若该模型只剩内置合成条目，则显示 built-in 只读；不要显示成「用户删除了模型」 | 写坏层被拒 `invalid-content`（`src/control/registry-edit.ts:55-60`）；写入用户层其他有效模型仍可落盘 |
| **层内同层重复 / 保留名** | `readRegistryLayer` 整层拒绝，不产生半层声明（`src/catalog/registry-file.ts:208-227`） | 同上，按层异常表达；不存在「同层多条取第一条」 | 写面读前校验同样整层拒绝（`src/control/registry-edit.ts:55-60`） |

## 5. 建议 DTO 事实（仅机器事实）

命名与形状待实施票按 `control` 域惯例定稿，下面只固定**事实集合**与不可省略的语义；DTO 放 `src/control/` 并由 `src/control/index.ts` 导出（与 `RegistryView` 同模式；UI 另票需要 handler prop 时再在 `chunk-contracts.ts` 做 type-only/处理器声明，不复制 DTO）。

```ts
export interface PromptLineageView {
  readonly cwd: string | null
  readonly scope: ControlScope
  /** 层事实：project-dsh、user-dsh 固定序；复用/共享 RegistryLayerAvailability 的字段（scanned/present、dropped、diagnostics、models 数、aliases 数）与路径（若层存在）。 */
  readonly layers: readonly PromptLineageLayer[]
  /** 每模型一条，按模型名稳定排序；身份键 `model:${name}`，不用数组下标。 */
  readonly models: readonly PromptLineageModel[]
}

export interface PromptLineageModel {
  readonly key: string                 // `model:${modelName}`
  readonly name: string
  /** 仅列出实际存在的声明：project-dsh → user-dsh → built-in（合成条目）。 */
  readonly declarations: readonly PromptDeclaration[]
  /** 生效面：直接来自同代 `snapshot.models` 赢家；不重算合并/折叠。 */
  readonly effective: PromptEffective
  /** 该模型唯一写入落点（`setSysPrompt` / `setAvailable` / `deleteModel` 解析结果）。 */
  readonly landing: ModelLanding
  /** 右侧关联事实：与 #178 关系核心同语义。 */
  readonly relation: PromptRelationFacts
}

export interface PromptDeclaration {
  readonly key: string                 // `${source}:${modelName}`
  readonly layer: AliasRegistrySource   // project-dsh | user-dsh | built-in
  readonly path?: string | undefined   // built-in/synthesized 缺席
  readonly declaration: ModelDeclaration // 该层原始声明字段（sysPrompt 缺席=未声明）
  readonly effective: boolean           // 是否快照赢家所在声明
  readonly shadowed: boolean
  readonly editable: boolean            // effective && !readOnly，沿用写面
  readonly synthesized: boolean         // 仅 built-in 合成条目为 true
  readonly readOnlyReason?: 'shadowed' | 'built-in' | 'synthesized' | 'no-path' | undefined
}

export interface PromptEffective {
  readonly provider: string
  readonly model: string
  readonly route: ModelRoute             // 结构化 provider/model，不用拼接串做身份
  readonly sysPrompt?: string | undefined // 缺席=不注入；保持缺席，不补 ''
  readonly available: boolean            // 折叠后生效值
  readonly declaredAvailable?: boolean   // 赢家原始声明值；合成条目缺席
  readonly effectiveDisabledBy: 'declaration' | 'group' | null
  readonly source: AliasRegistrySource
  readonly path?: string | undefined
  readonly synthesized: boolean
  readonly group: string                 // modelGroup ?? modelName
  readonly modelGroup?: string | undefined
  readonly effort?: string | undefined
  readonly readOnly: boolean              // isReadOnlyModelEntry(effective)
}

export interface PromptRelationFacts {
  readonly aliases: readonly AliasDefinition[] // 指向本模型名的生效别名（含内置别名，若指向它）
  readonly fanIn: readonly AliasDefinition[]   // 同路线其他生效别名（#178 语义，排除内置）
  readonly reach: readonly ReachAgent[]        // 触达 agent 与 via 别名，稳定排序
}
```

说明与刻意排除：
- 只给机器事实：层标签、只读说明、空态文案、路由展示串都在客户端词表；诊断只给 `code` + 可选词化键/参数（沿用 `RegistryLayerDiagnostic`，不把自由文本 `message` 塞进 DTO）。
- `PromptLineageLayer` 可由共享核心复用 #178 的 `RegistryLayerAvailability`（`src/control/registry-view.ts:174-188`）并补 `path`；如果需要保持两投影字段逐项一致，应抽同一个生成函数，避免两处各算 `present/dropped`。
- 关系事实只带右侧展示所需的别名/触达，不把整份 `RegistryView` 行塞进来；也不含运行时 `health` 与 `healthObservation`（见 §6 令牌输入域）。若未来 UI 需要组触发者明细，复用共享核心的 `GroupFacts` 生成函数，不在提示词 DTO 里再造一份折叠逻辑。
- 生效 `route` 与声明面 `provider/model` 同时给出，不加 `route: string`；客户端需要展示串时由 `formatRoute` 一类视图 helper 生成（现有 `src/client/chunks/registry/prompt-model.ts:93` 由展示层格式化）。
- 若维护者要求左栏保留快照顺序而不是名字排序，则 `models` 的排序规则必须在实施前定死并写进 DTO 注释与测试；当前建议按名字稳定排序，与现有系统提示词卡片一致。

## 6. Endpoint 接缝适配清单（#179 服务端先行）

| 层 / 文件 | 需要做的事 | 依据 / 注意 |
| --- | --- | --- |
| `src/control/prompt-lineage.ts`（新） | 纯投影 `projectPromptLineage(input)`；只消费同代输入；不调装配/预览/观测/写面；与 `registry-view.ts` 共享内部关系核心 | §2；`src/control/registry-view.ts:248-324` 的输入形状与纯函数纪律 |
| `src/control/registry-view.ts`（或新内部共享模块） | 抽出可复用的上下文索引、`effectiveDisabledByOf`、`reachFor`、层可用性/诊断、组事实等纯函数；`projectRegistryView` 外部行为不变 | §2.5；改动需保持 `test/control-registry-view.test.ts` 现状 |
| `src/control/model-entry.ts` | 增加 `modelLandingOf`（与 `isReadOnlyModelEntry` 同源）；按需加 `effectiveDeclarationOf`；仍保持浏览器安全、零 catalog/node import | §3.2；矩阵窄入口 |
| `src/control/registry-edit.ts` | `resolveEditFile` 改用共享 `modelLandingOf(lookup)`，保持四类错误码现状不变 | §3.2；`src/control/registry-edit.ts:164-175` |
| `src/control/core.ts` | `ControlCore` 新增 `promptLineage(options?: { cwd?: string | null })`；像 `registryView` 一样经 `readControlInputs` 读取同代输入后调用纯投影 | `src/control/core.ts:152-160,307-318`；不改既有成员 |
| `src/control/endpoint.ts` | `ControlHandler` 新增 `promptLineage(cwd, call?) : Promise<EndpointRead<PromptLineageView>>`；`createControlHandler` 实现：`guard(call)`、`scope = endpointCwd(cwd)`、`core.promptLineage({ cwd: scope })`、`token: tokenOf('promptLineage', scope)` | `src/control/endpoint.ts:33-36,74-115,128-134,137-246`；`EndpointRead` 自动成为读面令牌载体；无新硬失败类 |
| `src/dsh/host/endpoint.ts` | 新增 strict descriptor `promptLineage`（参数 `[cwdParameter]`，`cancellation: true`，结果 codec 校验 `{ value, token }` 及基本 `cwd`/`models` 形状）；`HostEndpointService` 新增 `promptLineage(cwd?, signal?)` 转发到 `handler.promptLineage(cwd, { signal })` | `src/dsh/host/endpoint.ts:152-153,175-246,265-276,338-410,412-477`；`RemoteError` 映射不需要新增（读面不抛未知 agent/不可用）；服务仍按 `ctx.get('typert')` 可选 |
| `src/dsh/host/wire.ts` | `CONTROL_ROUTE_PATHS` 与 `ROUTES` 新增 `${CONTROL_BASE_PATH}/prompt-lineage`（methods `['GET']`）；把 `'prompt-lineage'` 加入显式 `READ_ONLY_ROUTES`；新增严格 query 读取（只允许 `cwd` 且至多一次，沿用 `readCwdFromSearch` / `readCwdValue` 软边界；未知/重复键 400）；处理函数走 `handlerOf(input).promptLineage(cwd, callOf(input))` 再 `readResult(result, input.headers)` | `src/dsh/host/wire.ts:88-135,192-242,269-303,422-494`；读路由因此获得 `etag`/`If-None-Match`/304；不要求 marker/content-type/body；保持 POST 写面与 `/prompt-preview` POST 行为不变 |
| `src/dsh/host/ui-host.ts` | 无需另写路由注册：`CONTROL_ROUTE_PATHS` 循环会自动用同一共享 handler 注册新 exact 路由；`auth` 策略不变 | `src/dsh/host/ui-host.ts:61-94`；不改宿主路由准入与身份授权（out of scope） |
| `src/control/prompt-lineage-port.ts`（新）+ `src/control/index.ts` | 可选能力端口 `PromptLineagePort { promptLineage(options?: ControlClientOptions): Promise<PromptLineageView> }` 与 `PromptLineageCapableControlClient`；从 control 入口导出类型与非 token 方法 | 遵循 `src/control/registry-view-port.ts:1-17`；**不**扩冻结 `ControlClient` 成员表（`src/control/client.ts:38-49`） |
| `src/control/read-token-port.ts` | 在现有 `ReadTokenPort` 增加 `readPromptLineage(options?: ReadTokenOptions): Promise<ReadTokenResult<PromptLineageView>>`，并更新 `isReadTokenCapable` 的结构检查（若作为必需成员）与 `ReadTokenCapableControlClient` 组合类型 | `src/control/read-token-port.ts:30-54`；REST 发条件请求，RPC 透传 token；既有 `readSnapshot`/`readRegistryView` 不动 |
| `src/control/http-client.ts` / `rpc-client.ts` / `client.ts` | HTTP 适配器实现 `promptLineage`（GET `prompt-lineage`，可复用 `request`/`requestRead`）与 `readPromptLineage`；RPC 适配器实现 `promptLineage`（调 `namespace.promptLineage(cwd, signal)` 取 `.value`）与 `readPromptLineage`（fresh + token）；内存适配器实现 `promptLineage`（委托 `core.promptLineage`，与 `registryView` 同法；内存适配器当前未实现 `ReadTokenPort`，是否补齐留给实施裁决） | `src/control/http-client.ts:121-142,202-209`；`src/control/rpc-client.ts:58-120,169-189,234-244`；`src/control/client.ts:68-154` |
| `src/dsh/client/endpoint-remote.ts` / `control-client.ts` | 手写 strict contribution 增加 `'promptLineage'` 方法名与 descriptor（参数 `[cwd]` 可选，与宿主 descriptor 逐项对齐）；`AgentAtelierRpcNamespace` 增加对应返回类型 `Promise<RpcControlResult<RpcEndpointRead<PromptLineageView>>>` | `src/dsh/client/endpoint-remote.ts:19-79`；`src/control/rpc-client.ts:65-120`；现有 `test/control-rpc-surface.test.ts` 的宿主/客户端 descriptor 对齐断言需随实施更新 |
| 文档与测试（实施票） | `docs/control/README.md` / `docs/dsh/README.md` / `docs/contract/README.md`（若涉及窄入口或公共符号）、`src/control/AGENTS.md` / `src/dsh/AGENTS.md` / `src/client/AGENTS.md` 同步新操作与窄入口；新增纯投影测试、endpoint 令牌/304/跨面同值测试、写面同源测试、client 适配器契约测试 | 仓库纪律；本稿不修改这些文件 |

令牌输入域必须覆盖操作与作用域：`tokenOf('promptLineage', scope)`，其中 `scope = endpointCwd(cwd)` 是软边界归一后的结果（`string | null`）。提示词继承视图若不含运行时观测/装配状态，则其逻辑输入与 `state` 同域（同代快照/层投影），接受与 `state`/`registry-view` 相同的失效限制：revision 只由共享 handler 的成功写与 `invalidate` 推进，外部文件改动需经失效后才反映（ADR-0014；`docs/research/2026-12-21-network-layer-adapters.md` §6.3）。**不要把 `resolveObservations` 的结果混入本 DTO，否则令牌输入空间缺观测代际，会产生错误 304；**若将来确需健康装饰，应先扩令牌输入或另立读面，而不是悄悄加入。

## 7. 与地图既有口径的对照与修正

- **已采纳口径「层序按模型条目的层声明（工作区 → 用户 → 内置 / 合成）」**：成立，但需补充两点。其一，`built-in` 只在合成模型条目出现时成为模型声明项；默认对匹配到已声明模型时只产生内置别名，不是 `built-in` 模型层。其二，`project-dsh` 在显式用户全局下根本未扫描，层序应显示「项目层未扫描」而非「项目层无声明」。
- **已采纳口径「赢家以合并快照为准，不重新合并」**：与源码一致；投影直接读取 `snapshot.models` 的生效条目，并保留 `registryLayers` 原始声明。注意合并行的 `declaration` 在合并空间已是赢家快照（`available` 已折叠），逐层原始声明必须从 `registryLayers` 取（`src/control/registry-view.ts:534-575`）。
- **已采纳口径「可写落点与现有写面解析必须同源」**：现有写面规则可抽为 `src/control/model-entry.ts` 纯函数，依赖方向不变；被覆盖低层声明在现有 `RegistryEdit` 下不可写，只能只读展示。另发现 `addModel`/`addAlias` 的子目录 cwd 层表与走查后项目根不一致（§3.4），建议独立裁决/修复，不让新投影复制该漂移。
- **已采纳口径「内置 / 合成只读、不伪造落点」**：成立；仅合成模型条目与内置别名自身只读，被默认对匹配到的已声明模型仍由原层路径可写。
- **已采纳口径「继承投影只消费同代合并快照与层投影」**：成立；DTO 不带运行时健康/装配/预览数据，令牌只需 `('promptLineage', scope)`。
- **已采纳口径「保持 `/prompt-preview` 独立宿主装配读面」**：成立；`prompt-lineage` 只是 GET 配置事实读面，不改变 `/prompt-preview` 的 POST、副作用声明、降级档或不自动重载行为。

## 8. 待维护者裁决的问题

1. **被覆盖的低层声明是否永远只读展示？** 在现有 `RegistryEdit` 联合中没有任何按层编辑既有声明的操作；建议明确为只读展示（`editable: false`，给机器原因），把「按层编辑」留作未来独立 API/票，避免 UI 产生可编辑承诺。
2. **`prompt-lineage` DTO 是否一次返回全部模型？** 建议是（模型数量级与 `state`/`registry-view` 相当，一次同代读避免逐模型请求与跨代拼接）；若维护者偏好按模型查询，需要重新定义查询形状与令牌键，但 DTO 事实集合不变。
3. **层缺失 vs 层为空是否要在 #179 区分？** 当前 `AliasRegistryLayerSnapshot` 无文件存在性字段；区分需改 catalog/contract 或新增读端口，超出本图「不改 `sysPrompt` 语义/不新增读面种类」的谨慎边界。建议本票接受「已扫描空层」口径并如实写文档；若要区分，另开票。
4. **`addModel` / `addAlias` 的子目录 cwd 落点是否修复？** 见 §3.4；与现有「写面与读面同源」目标相关，但改动 `applyRegistryEdit` 的 `resolveProjectRoot` 会改变既有写行为，建议独立票带测试修复；本票投影只依赖生效条目 `path`。
5. **目录不存在时 `scope.projectRoot: null` 与 `registryLayers` 含 `project-dsh` 的矛盾如何统一？** 建议明确层事实以 `registryLayers` 为准还是以 `scope` 为准，另票处理；本票按 `registryLayers` 输出并独立回显 `scope`。
6. **左栏模型顺序取名字排序还是快照顺序？** 建议名字升序（与现有卡片排序一致，确定性好）；若采用快照顺序需写死规则（快照本身按层优先 + 文件序 + 内置最后，不是名称序）。
7. **右侧关系事实范围：** 是否包含 `fanIn`（同路线别名），还是仅 `aliases` + `reach`？建议包含三者并复用 #178 语义；组触发者/组成员明细若 UI 需要由共享核心补字段，不在本票复制折叠逻辑。
8. **客户端可选端口是否在 #179 同票落地？** 服务端先行票至少落 core/handler/RPC descriptor/REST 路由/令牌；客户端 `PromptLineagePort` + `ReadTokenPort.readPromptLineage` + 两适配器可在同票落地以保持 `test/control-client` 契约完整，也可留给 UI 票。无论哪种，都不要把方法加进冻结 `ControlClient` 成员表（遵循 #196/#200 模式）。
9. **`dsh-default` 合成模型是否进入模型列表？** 它是 `snapshot.models` 的真实条目（只读、无 sysPrompt）；建议进入列表并如实标记 synthesized/readOnly，UI 若要隐藏由展示层决定，而不是服务端伪造其不存在。

## 9. 证据索引（关键符号与行号）

- 契约：`src/contract/types.ts:143-233`（层/声明/层快照/合并快照）、`:187-212`（`ModelDefinition`/`AliasDefinition`）、`:247-250`（`AliasRegistrySnapshot`）。
- catalog：`src/catalog/alias-registry.ts:86-93`（层表）、`:123-176`（加载与合并）、`:189-194`（同代 `snapshot`/`layers`）、`:218-237`（内置别名/合成）、`:245-247`（组键）、`:459-475`（组折叠）；`src/catalog/registry-file.ts:143,152-205,208-227,247-297`；`src/catalog/roots.ts:25-33`；`src/catalog/lazy-load.ts:37-61`。
- 写面：`src/control/registry-edit.ts:43-75,112-176,252-264,297-336`；`src/control/model-entry.ts:19-21`；`src/control/client-errors.ts:68-96`；`src/control/core.ts:179-191,193-222,233-260,279-292,307-318`。
- 装配链：`src/control/session-agent.ts:65-106`；`src/assembly/planner.ts:29,54,90-106,145-147`；`src/dsh/host/prompt-preview.ts:5,33,157-170,223-282,663`；`src/contract/prompt-preview-route.ts:9-15,189-238,265-278`；`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:696`。
- #178 关系核心：`src/control/registry-view.ts:30-256,286-324,326-410,529-654,688-795,816-828,874-886`；`src/resolve/observations.ts:1-17,41-43,89-117`。
- 端点接缝：`src/control/endpoint.ts:33-36,74-115,128-155,158-246`；`src/dsh/host/endpoint.ts:152-153,175-246,265-276,332-492,504-519`；`src/dsh/host/wire.ts:88-135,192-242,269-303,422-494`；`src/dsh/host/ui-host.ts:61-94`；`src/control/client.ts:38-49,68-154`；`src/control/preview.ts:27-32`；`src/control/registry-view-port.ts:12-17`；`src/control/read-token-port.ts:30-54`；`src/control/http-client.ts:121-142,202-209`；`src/control/rpc-client.ts:58-120,169-189,238-244`；`src/dsh/client/endpoint-remote.ts:19-79`；`src/dsh/client/control-client.ts:45-83`。
- 客户端现有提示词/模型视图：`src/client/chunks/registry/prompt-model.ts:21-41,63-110,136-152,188-190`；`src/client/chunks/registry/prompts.tsx:98-175,191-257`；`src/client/chunks/registry/model-detail.ts:21-24`；`src/client/chunks/registry/registry-view-read.ts:1-21`。
