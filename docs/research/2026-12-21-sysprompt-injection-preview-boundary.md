# 服务端提示词继承投影与 /prompt-preview 读面边界（#184）

> 日期：2026-12-21。状态：**调研稿（冻结快照）**。本稿是 map [#179](https://github.com/Golandro/dsh-agent-atelier/issues/179) 的 research 决策票（#184）结论，只写事实、语义边界与建议，不代替架构决策；实现落点与 DTO 签名以后续代码为准，文中字段草图只用于锁定语义。
> 事实来源：本仓 `src/`、`test/`、`docs/adr/`（HEAD `381d948`）；宿主源码 `.vendor/deepseek-harness`（pin `22a53e17f6`，DSH `0.3.0-rc.4`，下文 `V/` 代表 `.vendor/deepseek-harness/`）。本仓既有研究只作现状与决策背景。
> 工具与边界：TS 文件先用 `lsp_symbols` 定位符号（`src/control/session.ts`、`src/control/core.ts`、`src/contract/prompt-preview.ts`）；`.vendor/deepseek-harness` 与 Markdown 不在 LSP 覆盖范围，按 AGENTS.md 回退 `read` / `grep` 并直接引用 `path:line`。
> 口径：本稿是服务端读面的研究；客户端 UI 布局、草稿 / 管理内核与客户端迁移另票。`/prompt-preview` 的契约与行为不在本票修改范围。

## 0. 结论速览

1. **两个读面的数据谱系不同，保持分离**：继承投影回答「某个模型条目的 `sysPrompt` 配置在 registry 各层如何声明、谁生效、谁被覆盖、写落到哪」；`/prompt-preview` 回答「某个当前活跃 Agent 的 scope 上，真实宿主 `assemble()` 这一次产出了什么分段」。前者是纯静态配置投影，后者会执行 `system-prompt/assemble` waterfall，有插件副作用（`src/dsh/host/prompt-preview.ts:152-308`；`src/contract/prompt-preview-route.ts:265-278`；ADR-0009）。
2. **`sysPrompt` 注入链只在「别名选中的注册表模型条目」且 `sysPrompt` 非空时成立**：链解析胜出条目的 `sysPrompt` 进入 `planAssembly` 的 `atelier:model-sys` 行（order `-500`、`variesWith: ['model']`、仅替换 `{{provider}}` / `{{model}}`、`interpolate: false`），sink 把它注册到 Agent scope 的 `systemPrompt`（`src/assembly/planner.ts:28-29,54,94-105,139-147`；`src/assembly/sink.ts:80-123`；`src/control/session-agent.ts:90-106`）。原始 `model:` 回退胜出时 `ComposedAgentSession.model` 缺席，**不会注入注册表里同路由条目的 `sysPrompt`**。
3. **继承投影建议只呈现配置原文，不呈现实例化结果**：`{{provider}}` / `{{model}}` 的值来自链解析选定的 route，依赖 Agent 的 `modelOrder`、宿主允许列表、`available` / `modelGroup` 折叠、effort 能力与健康观测（`src/resolve/model-chain.ts:221-240,385-418`）；静态按模型投影无法知道哪个 Agent 最终选它，也没有经过 waterfall。按模型看「配置原文 / 层声明」用继承投影；要问「某个 Agent 当前会注入什么」用 `/prompt-preview`（按 `atelier-section` / `atelier:model-sys` 看，并知道它同样是本刻快照），要问「某 Agent 当前选哪条路由 / 健康情况」用 `/chain`（`src/control/core.ts:390-405`；`src/dsh/host/wire.ts:322-337`）。
4. **继承投影的层序与落点必须复用同代事实**：层序来自 `aliasRegistry.layers()` 的层投影（工作区 → 用户，built-in / 合成条目只存在于合并快照末尾），赢家来自同代合并快照的 `ModelDefinition`，不重新合并（`src/catalog/alias-registry.ts:86-93,122-176,218-237`；`src/contract/types.ts:186-190,239-264`；`src/control/core.ts:194-222`）。可写落点必须是生效 `ModelDefinition.path` 且 `!isReadOnlyModelEntry(effective)`，与 `applyRegistryEdit` 的 `resolveEditFile` 同源（`src/control/model-entry.ts:19-21`；`src/control/registry-edit.ts:112-176`）；内置 / 合成条目没有文件路径，不能伪造落点。
5. **层异常不是 preview 降级档**：registry 层整层解析失败会被整层丢弃、不半合并，诊断留在 `AliasDiagnostic`；关系投影已用 `RegistryAvailability` 的 `layers[source].dropped` / `diagnostics` 呈现（`src/catalog/alias-registry.ts:131-160`；`src/control/registry-view.ts:770-804`）。继承投影应复用这套层可用性 / 诊断事实，而不是复用 `PromptPreviewTier` / `degraded` / `sideEffects`。
6. **健康观测不影响层合并与 `sysPrompt` 配置，但会影响 Agent 的链选择，从而影响实际被注入的条目**：`withAvailability` 只投影 `health`，不改 `available`、不重排条目（`src/resolve/observations.ts:1-17,101-117`）；链引擎把 `degraded` 候选移到 `active` 之后，改变胜者（`src/resolve/model-chain.ts:333-364,385-418`）。继承投影应完全忽略观测、不调用 `resolveObservations`；它回答的是配置事实，不是 Agent 加载时的路由选择。
7. **审计发现一处既有不变量缺口（本票不修）**：`/prompt-preview` 的 `composeSession` 只传 `{ cwd }`，**不传 `observations`**（`src/dsh/host/prompt-preview.ts:156-170`），而真实 `summon_agent` 读取失败台账并传入 `observations` / `now`（`src/dsh/host/summon.ts:379-389`）。因此当健康观测会改变链胜者时，preview 重算的 `plan` 使用的路由 / 计划可能与实际挂载在 Agent scope 上的分段（由 summon 时刻的 session 注册）不一致；这是 preview 既有路径的性质，本票不改 `/prompt-preview` 契约，也不让继承投影承担修正。
8. **Endpoint 接缝适配方式明确**：新增只读操作应作为 `ControlCore` 新读方法 + 纯投影模块，扩 `ControlHandler`（`src/control/endpoint.ts:74-115`）、宿主 strict descriptor / service 方法（`src/dsh/host/endpoint.ts:264-276,332-492`）、REST `ROUTES` / 显式 `READ_ONLY_ROUTES` / GET 条件请求（`src/dsh/host/wire.ts:88-135,122-135,269-303`）、手写 client contribution（`src/dsh/client/endpoint-remote.ts:19-79`）与可选客户端端口；读令牌键为操作名 + 规范化 scope + 规范化查询，跨面同值依赖共享 handler（ADR-0014）。不修改宿主路由准入与身份授权。

## 1. 两个读面与 `sysPrompt` 数据谱系

### 1.1 五段事实分别归谁

| 事实 | 生产位置 | 归属读面 / 字段 | 不是谁 |
| --- | --- | --- | --- |
| 每层原始 `sysPrompt` 声明 | `aliasRegistry.layers()` 的 `AliasRegistryLayerSnapshot.models[].sysPrompt`（`src/contract/types.ts:239-264`；`src/catalog/alias-registry.ts:161-173`） | 新继承投影的层声明列表 | 不是 preview 的 `PromptSegment`（preview 只有宿主装配后的分段）；不是合并快照（合并快照只留赢家） |
| 模型条目的生效 `sysPrompt` 配置 | 同代合并快照 `ModelDefinition.sysPrompt`（`src/catalog/alias-registry.ts:122-176`；`src/contract/types.ts:156-190`） | 继承投影的生效声明 / 生效 `sysPrompt` | 不是最终注入文本（模板未替换、未经过 waterfall） |
| 按注册表规划后的 `atelier:model-sys` 文本 | `planAssembly` 用解析出的 route 替换 `{{provider}}` / `{{model}}`，`interpolate: false`（`src/assembly/planner.ts:94-105,139-147`） | `/prompt-preview` 的 `plan.sections`（仅档位 ①③ / plan-failed 的 ① 残缺形态）；以及 `/state` snapshot 的 `assemblies[agent]`（逐 Agent 静态 plan，`src/control/core.ts:431-454`；`src/control/types.ts:190-219`） | 不是宿主 `assemble()` 产物；不是继承投影（继承投影不调用 `planAssembly` / `agentAssembly.plan`） |
| 宿主 `assemble()` 的产物（post-waterfall、pre-render） | 宿主 `SystemPrompt.assemble()` 合并可见层、解析节文本并执行 `system-prompt/assemble` waterfall；返回的 sections 尚未做渲染期插值与 trim（`V/packages/core/system-prompt/src/index.ts:696-835`） | `/prompt-preview` 的 `assembly` 与已投影的 `segments`（`src/dsh/host/prompt-preview.ts:246-280`；`src/contract/prompt-preview-route.ts:189-238`） | 不是配置继承；其他节的 `{{variable}}` 要到宿主渲染时才插值 / trim（`V/packages/core/system-prompt/src/index.ts:823-834`） |
| 最终发给模型的系统消息 / session log | 宿主回合内渲染并写入 Session | 本次两个读面都不提供；ADR-0009 已否决用 session log 作为预览来源（`docs/adr/0009-prompt-preview-data-source.md:29-33`） | 不能把 `preview.segments` 说成「最终发出的字节」 |

### 1.2 预览读面现状（不可变边界）

- `/prompt-preview` 是 POST 路由，不是 GET 只读集合；它不改文档 / registry / 会话，但**真实执行** waterfall handler，所以每次回答携带 `sideEffects`（`src/dsh/host/wire.ts:27-43,122-135,252-267`；`src/contract/prompt-preview-route.ts:265-278`；`src/dsh/host/prompt-preview.ts:246-250`）。
- 输入只有 `agentName` 与 `cwd`（加 `scanId` / `signal`）：`PromptPreviewRequest`（`src/dsh/host/prompt-preview.ts:64-77`）；线上语义见 `PromptPreviewResponse` 与渲染信封 `PromptPreviewView`（`src/contract/prompt-preview-route.ts:189-238,297-326`）。
- 一次完整预览需要：`composeSession`（`src/dsh/host/prompt-preview.ts:168-179`）→ live agent 与它的 scoped context（`:182-201`）→ 宿主当前模型选择（`:203-211`）→ `tools.getAll(agent)` 快照（`:213-243`）→ 真实 `systemPrompt.assemble(...)`（`:246-250`）→ 读账本并 `buildPromptSegments`（`:260-280`）。
- 降级档 `PromptPreviewTier = 'chain-exhausted' | 'static' | 'empty' | 'plan-failed'`（`src/contract/prompt-preview-route.ts:99-109`），针对的是预览这一面的失败：链耗尽无 session、宿主面不可用走静态、registry 读不到空态、装配成功但本仓 plan 抛错。它们不是 registry 层诊断的容器。
- `segments` 的 `PromptSourceId` 是**注册者角色**（7 类：harness-identity / deployment-persona / preset-persona / atelier-section / tool-guidance / runtime-context / tool-declaration），不是 registry 层；固定顺序由 `PROMPT_SOURCE_ORDER` 钉住（`src/contract/prompt-preview.ts:33-47,148-156`）。`atelier:model-sys` 属于 `atelier-section`（`src/assembly/segments.ts:255-263` 按 `atelier:` 前缀归因；`src/assembly/planner.ts:28-29` 定义节名）。
- `PromptSegmentBase.layer` 是**配置文件路径字符串**（`src/contract/prompt-preview.ts:89-90`，由 sink 写入 `session.agent.path`，`src/assembly/sink.ts:175-180`），与 registry 的 `AliasRegistrySource` 层枚举不是同一概念；命名时不能混用。

## 2. `sysPrompt` 装配注入链（一手证据）

### 2.1 从链解析到 `ComposedAgentSession.model`

1. `composeSession` 经 `composeSessionFor` → `resolveAgentChain` 读同一份文档与 `aliasRegistry.snapshot({ cwd })`，调纯链引擎 `resolveModelChain`（`src/control/core.ts:336-382`）。
2. 别名候选的 route 来自模型条目自身的 `provider` / `model`（`src/resolve/model-chain.ts:218-240`）；原始 `model:` 候选不产生 `modelName`（`:256-264`）。胜者 route 写回解析结果（`:438-447`）。
3. `composeSessionOf` 在 `report.selectedBy === 'alias'` 时，用报告里唯一未 `skipped` 的胜者 `modelName` 从**同一快照**取回 `ModelDefinition`，挂在 `ComposedAgentSession.model`；原始回退胜出则缺席，且明确注释「assembly 不得凭空发明注册表条目」（`src/control/session-agent.ts:90-106`；`src/control/session.ts:38-53`）。
4. route 受多轴门控：别名池内 `available === false` 跳过、宿主 allowlist、effort 能力（`src/resolve/model-chain.ts:231-240`）；失败台账注入时 `degraded` 候选被排在 `active` 之后（`:333-364,385-418`）。

### 2.2 规划器与 sink

- `planAssembly(session, config)` 的推荐行集里，仅当 `session.model?.sysPrompt` 存在且非空时加入 `atelier:model-sys` 行：`channel: 'system'`、`order: -500`、`variesWith: ['model']`、`text: substituteRoute(sysPrompt, session.parameters.route)`、`interpolate: false`、`executable: true`（`src/assembly/planner.ts:28-29,54,86-106`）。空 / 缺席 `sysPrompt` 不产生空节（`:94-95`）。
- `substituteRoute` 只做 **两个** `replaceAll`：`{{provider}}` → `route.provider`、`{{model}}` → `route.model`（`src/assembly/planner.ts:139-147`）。因为 `interpolate: false`，其他 `{{...}}` 保持字面量；路由替换由本仓规划器负责，宿主渲染期不再插值该节（`V/packages/core/system-prompt/src/index.ts:823-824`）。
- sink 把 `executable` 的 system 行通过 `scope.systemPrompt.section(host)` 注册到 Agent scope；`hostSectionOf` 原样传递 name / order / text / interpolate（`src/assembly/sink.ts:80-123,194-200`）。注册侧账本同时记录 `sectionName`、`source: 'atelier-section'`、`layer: session.agent.path` 与 `registeredText: host.text`（`src/assembly/sink.ts:168-183`），使预览能比较产物的 `text` 与注册原文，判断 waterfall 是否改写（`src/assembly/segments.ts:265-296`）。
- 在真实 summon 路径中，sink 挂载使用的 session 是派发时用当时失败台账解析出的 `composed`（`src/dsh/host/summon.ts:379-389,418-419`），并在 `agent/created` 时 `registerAssemblySections({ scope: agent.ctx, session })`（`:487-509`）。
- 宿主 `section()` 的语义是「最近 scope 胜，同 scope 后注册胜」；`assemble()` 合并 global 与 scope 层、按名取生效定义、跑 `system-prompt/assemble` waterfall，返回 `PromptPresentation`（无贡献者字段），并保留 `interpolate: false` 的节文本不插值（`V/packages/core/system-prompt/src/index.ts:543-569,696-835`）。预览没有传 `session`，所以宿主只返回 presentation + tools，不做渲染期插值 / trim（`:820-821`；`src/dsh/host/prompt-preview.ts:250`）。
- 注意：`planAssembly` 还接受全局 `sectionOrder` 覆盖；预览的 `safePlan` 优先调用 `agentAssembly.plan(session)` 以拿到与注册一致的规划，服务缺席时才直算（`src/dsh/host/prompt-preview.ts:511-540`）。继承投影不计算 plan，也就不会把 `sectionOrder` 带进来。

### 2.3 由此得到的产品事实

- **`sysPrompt` 不是「模型条目一存在就注入」**：它要同时满足 (a) Agent 的链经别名选中了该条目；(b) 该条目的 `sysPrompt` 非空；(c) 该 Agent 的装配行成功注册；(d) waterfall 没有把它改写掉（改写会被 preview 标 `rewrittenByWaterfall`，`src/assembly/segments.ts:265-296`）。
- **原始 `model:` 回退不会带注册表 `sysPrompt`**，即便它的 `provider/model` 与某条目相同（`src/control/session-agent.ts:90-106`；`src/assembly/planner.ts:94`）。
- **同一个模型条目可能被多个 Agent 以不同方式触达**；哪个 Agent 最终选中它由链决定。因此「某模型当前会向系统提示词注入什么」在静态层只有一个残缺答案（该模型被别名为目标且某 Agent 选中时，替换值是它自己的 `provider/model`），真正的按 Agent 答案在预览 / 链解析读面。

## 3. 继承投影：层序、赢家、可写落点与层异常

### 3.1 同代事实源与层序

- 层表按优先级：工作区 `project-dsh`（`<project>/.dsh/agents/registry.yaml`）→ 全局 `user-dsh`（`$DSH_HOME/agents/registry.yaml`）；`aliasRegistryLayers` 是唯一层路径表（`src/catalog/alias-registry.ts:86-93`）。
- 一次加载中，合并快照按「第一个声明该名的层获胜」生成；层投影保留每层原始声明（`src/catalog/alias-registry.ts:122-176`）。同一次 memoised load 的 `snapshot()` 与 `layers()` 共享同代数据，并发共享 in-flight load（`:95-100,183-203`）；`readControlInputs` 已经用 `Promise.all` 同时读 agents / snapshot / layers / diagnostics，是 `snapshot` 与 `registryView` 共用的同代入口（`src/control/core.ts:193-222`）。继承投影应消费这一同代输入。
- 层投影的每个模型条目是 `ModelDeclaration`（无逐条 `source` / `path`，只有层整体带 `source` / `path`；缺失 / 被丢弃的层是空层，诊断留在 `AliasDiagnostic`）（`src/contract/types.ts:239-264`）。
- built-in 不是 `layers()` 的一个文件层：`withBuiltInAlias` 只在合并快照里追加内置别名 `dsh-default`；若宿主默认对没有匹配任何声明条目，才合成一个 `source: 'built-in'`、`synthesized: true`、无 `path` 的模型条目；宿主没有默认对时两者都不存在（`src/catalog/alias-registry.ts:218-237`；`src/contract/types.ts:186-190`）。因此「工作区 → 用户 → 内置 / 合成」的第三段对合成条目没有层声明文件；投影应表达为明确的只读来源 / `synthesized` 事实，**不能造一个 `path`**。若内置别名指向的是工作区 / 用户已声明的模型条目，该模型条目本身仍是有文件落点的可写声明（只有 `dsh-default` 别名是 built-in 只读）；不要把「内置别名只读」误推成「它指向的模型只读」。
- `sysPrompt` 在文件读器中只有非空字符串才进入声明：`isFilled(sysPrompt)`，缺省 / 空串都按「未声明」省略（`src/catalog/registry-file.ts:260,286-302`）；`setSysPrompt` 写面也把空串 / `undefined` 当删行处理（`src/control/registry-edit.ts:252-263`；`src/client/chunks/registry/prompt-model.ts:141-152`）。DTO 中应保留「缺席」而非用空串冒充空声明。
- `available` 的组折叠在装载期完成（`foldModelGroups`：组内任一 `available: false` 令全组读 false），合并快照里的 `available` 已折叠，视图不应重新算（`src/catalog/alias-registry.ts:444-475`；`src/control/registry-view.ts:648-654`）。

### 3.2 赢家与可写落点必须同源

- 继承投影的「生效声明」= 同代合并快照中的 `ModelDefinition`（`source` / `path` / `provider` / `model` / `sysPrompt` / `available` / `modelGroup` / `synthesized`）。不要用「层列表里第一条」自行重算赢家；层列表只用于给出声明与被覆盖声明，赢家以快照为准（与 `RegistryView` 的模型行纪律一致：`ModelRow.declaration` 与 `ModelRow.effective` 分离，`src/control/registry-view.ts:108-135,529-586`）。
- 写面解析：`applyRegistryEdit` → `resolveEditFile` 对非新增编辑调用 `aliasRegistry.getModel(modelName, { cwd: projectRoot })`，取生效条目的 `path`；`isReadOnlyModelEntry(lookup) || path === undefined` 时回 `read-only`；通过后编辑该文件（`src/control/registry-edit.ts:43-75,112-176`）。`isReadOnlyModelEntry` 的判据是 `source === 'built-in' || path === undefined`，写面与视图共用它（`src/control/model-entry.ts:1-21`）。
- 因此继承投影可写落点应只由「生效条目 + `isReadOnlyModelEntry` + `effective.path`」派生：可写时给该路径 / 层，只读时明确无落点，绝不从层投影拼一个未生效文件路径。被覆盖的低层声明不是 `setSysPrompt` 的写目标（`resolveEditFile` 只写生效条目所在文件）；继承投影可以展示它们的 `sysPrompt`，但不能暗示可在这个文件改生效值。
- 「工作区覆盖用户」时，两层的声明与各自 `sysPrompt` 都应可读；当前生效 `sysPrompt` 来自工作区。层关系（`shadows` / `covers` / `covered` / `none`）与别名 / reach 事实已有单源实现（`src/control/registry-view.ts:716-768,395-410,688-699`），后续实现应与 #178 的关系核心共享这些纯函数 / 索引，而不是复制一份层关系算法。当前它们未从 `registry-view.ts` 导出，实施时需要提取共享内部模块或导出受控 helper（不是本票改动）。

### 3.3 层异常呈现

- 层文件解析失败（`unparseable-registry` / `invalid-registry`）时，整层丢弃、不半合并；`layers` 中该层是空层，诊断进 `aliasDiagnostics`，后续层仍参与合并（`src/catalog/alias-registry.ts:131-160`；`src/contract/types.ts:277-289`）。
- 关系投影的 `RegistryAvailability` 已把每层表达为 `present` / `models` / `aliases` / `dropped` / `diagnostics`（后者的诊断只带 `code` / 可选 `messageKey` / `params`，`src/control/registry-view.ts:770-804,174-201`）。继承投影应复用 / 共享这套事实，确保工作区层被丢弃时界面能说「工作区层读失败」，而不是「工作区没有声明」。
- 用户全局读（`cwd: null` 或坏 cwd 软回退）没有工作区层：`aliasRegistryLayers(undefined, dshHome)` 只返回 user 层（`src/catalog/alias-registry.ts:86-93`），`scope.projectRoot === null`；视图应区分「无工作区层（用户全局）」与「工作区层存在但 dropped」。
- 继承投影不使用 preview 的四档 `degraded`；层异常只走数据化的 availability / diagnostics，不冒充装配降级（也避免与 `PromptPreviewTier` 的字段名 / 语义冲突）。

### 3.4 观测（健康）是否影响继承投影

- `withAvailability` 是纯投影：给条目附 `health`，**不改 `available`、不删条目、不重排**（`src/resolve/observations.ts:1-17,101-117`）。`foldModelGroups` 的 `available` 也只来自配置（`src/catalog/alias-registry.ts:444-475`）。所以合并快照与层声明的 `sysPrompt` 与健康观测无关。
- 健康观测通过链解析影响「谁被选中」：候选带 `health` 后，`poolOrdered` 把 `degraded` 排到 `active` 之后，链胜者可能改变（`src/resolve/model-chain.ts:333-364,385-418`）；被选中的模型条目改变，实际注入的 `sysPrompt` 也随之改变。`/chain` 的 `chainReportFor` 会解析注入观测并在回答顶层带 `healthObservation`（`src/control/core.ts:390-420`）；`/prompt-preview` 不会（见 §4.3）。
- 继承投影按模型条目回答静态配置继承，不选 Agent 的胜者，因此应完全忽略观测：不调用 `resolveObservations`、不输出 `health` / `healthObservation`、读令牌也不把观测计入读键（令牌只覆盖操作 + scope + 查询，ADR-0014；同时避免把观测变化变成继承读面的失效条件）。文档与 DTO 注释应明确「这是配置继承，不是某 Agent 当前选中的模型」。

## 4. 模板替换与渲染展示建议

### 4.1 结论：继承投影保留配置原文；实例化与 waterfall 结果归预览

- 建议继承投影的 `sysPrompt`（各层与生效）一律以**配置原文**呈现（与 registry 文件 / 快照里的字符串逐字一致），不在继承 DTO 计算替换后的文本，也不引入 `planAssembly` / `substituteRoute` / 宿主 `assemble`。
- 理由：(1) 替换值 `route` 是链解析结果，不是模型条目静态就能断言的「某 Agent 将注入」；`modelOrder`、allowlist、effort、观测都可能让 Agent 选到别的条目，甚至原始回退不选任何注册条目（§2）；(2) 替换逻辑与 `interpolate: false` 是装配规划规则，若在 control 再实现一遍就是第二份执行语义，且 control 依赖矩阵不允许 import `src/assembly`（`scripts/checklist/matrix.mjs:120,127-128`）；(3) 会与 preview 的 `segments` 产生同名混淆，把配置原文冒充注入结果，违反「不撒谎」。
- 如果产品确实想让用户看到模板会怎么变：**只在预览侧给按 Agent 的真实结果**；若未来需要「不依赖活跃 Agent 的按模型替换示意」，应作为显式的新读面 / 参数化预览需求另议（需标明假设：该条目经别名胜出、replace 仅 two tokens、未经 waterfall；且不得命名为注入结果）。当前建议不做。
- 关于共享常量与节名：`MODEL_SYSTEM_SECTION` 目前定义在 `src/assembly/planner.ts:28-29` 并由 `src/assembly/index.ts:11` 导出，不在 contract；`src/control` 不能 import assembly。若继承投影 / 双栏 UI 需要把某个模型与预览的分段名对应起来，可把该节名字面量提升到 `src/contract/assembly.ts`（纯数据常量）由两侧共享，**但不共享 `substituteRoute` / `planAssembly` 执行路径**；若不需要跨读面对应，就保持现状、不要为命名扩大公共面。若需要机器化提示模板变量，原则同上：最多共享纯数据常量（`{{provider}}` / `{{model}}`），替换执行仍只有 planner 一处。`PromptSegmentBase.layer`（路径字符串）与层枚举的命名冲突也应在 DTO 设计时避开（§5）。

### 4.2 用户问题的读面指引（建议文案口径）

- 「这个模型的 `sysPrompt` 在各层是怎么写的、哪层生效、在哪改？」→ 新的 `GET /agent-atelier/prompt-lineage`（模型条目 → 层声明 / 生效声明 / 被覆盖声明 / 各层与生效 `sysPrompt` / 可写落点；右侧别名与触达 Agent 事实）。文案标注「配置原文，模板未替换」。
- 「这个 Agent 当前会向系统提示词注入什么？」→ `POST /agent-atelier/prompt-preview`。选一个能触达该模型的 Agent（继承投影的 `reach` 是候选提示，经 `src/control/registry-view.ts:688-699` 的口径=modelOrder 引用了指向该模型 / 同路由的别名，不等于必然选中），查看 `segments.sources` 的 `atelier-section` 分组中 `name === 'atelier:model-sys'` 的段：
  - 档位 ①：该段是真实 `assemble()` 产物（post-waterfall、pre-render；`rewrittenByWaterfall` 若 `true` 说明被 handler 改写，`src/assembly/segments.ts:265-296`）；同时 `plan` 里同名行是替换 route 后、waterfall 前的规划文本（`src/dsh/host/prompt-preview.ts:181,260-280,526-540`）。
  - 档位 ③（无活跃 Agent / 宿主面不可用）：`plan` 仍可显示规划后的 `atelier:model-sys` 行，但没有真实装配产物；此时不能说「将注入」。
  - 档位 ②（链耗尽）/ ④（registry 读不到）：没有 session / 没有 plan / 空骨架，不能当作「没有 sysPrompt」。
- 「这个 Agent 当前选哪条路由、健康如何？」→ `POST /agent-atelier/chain`：返回链报告、是否耗尽与顶层 `healthObservation`（`src/dsh/host/wire.ts:322-337`；`src/control/core.ts:390-405`）。
- 「某个模型是否被 Agent 通过别名触达、有哪些别名？」→ 继承投影右侧的 `aliases` / `fanIn` / `reach` 事实（复用关系核心，见 `src/control/registry-view.ts:70-74,550-583,688-699`）。不要把 `reach` 写成「将注入此模型」。

### 4.3 预览的局限（研究结论，不在本票修）

- 预览以 live agent 为对象，且内部重算链解析时**不传 observations**（`src/dsh/host/prompt-preview.ts:156-170`；接口切片也只接受 `cwd`）。因此当台账使某候选项降级、真实 summon 选中了别的模型条目时，preview 的 `plan`（健康无关重算）与实际挂载的分段（summon 时由带观测的 session 注册，`src/dsh/host/summon.ts:383-389,501-504`）可能指向不同模型。`segments` 的文本来自真实挂载与本次 `assemble()`，仍是该 Agent scope 的真实产物；但 `plan` 与 `segments` 不一致时不能解释为「本仓规划坏了」，可能是观测输入不同。若未来要修，应在预览侧决定是否读取 / 透传观测（这会改变预览的输入假设与契约，属后续票；本图 Out of scope）。
- 预览没有按模型的入口：只有 `agentName`，没有 `modelName`；没有 active agent 时只能走 ③ 静态档，且不能展示 waterfall 结果。对「无 Agent 触达的模型」，继承投影可以展示配置原文，但预览无法给出该模型的真实装配结果；这是事实边界，不应在继承投影里伪造预览。

## 5. DTO 与契约边界：避免与预览字段 / 语义冲突

### 5.1 必须避开的命名与语义

| 已有预览符号 / 字段 | 预览中的语义 | 继承投影不要怎么做 |
| --- | --- | --- |
| `PromptSourceId` / `source` | 注册者角色 7 类（`src/contract/prompt-preview.ts:33-47`） | 不要把 registry 层 `project-dsh / user-dsh / built-in` 也叫 `source` 而与 `PromptSourceId` 混用；建议叫 `layer` 对象（含 `source` / `path`）或 `registryLayer`，或明确 `layerSource: AliasRegistrySource` |
| `PromptSegmentBase.layer` | 配置文件路径字符串（`src/contract/prompt-preview.ts:89-90`） | 不要把 lineage 的层对象直接命名为 `layer: string`；若同时有层对象和路径，分开为 `layer` + `path`，并避免把 mtime / 装配时刻搬来 |
| `PromptSegment.name` | 宿主装配名（如 `atelier:model-sys`） | 继承投影的模型键用 `modelName`（或明确限定 `name` 是模型条目名），不要与节名混用；若要提供对应节名，只在共享常量后给 `sectionName` |
| `text` / `segments` / `surface` / `shadowedBy` / `rewrittenByWaterfall` / `parts` | 宿主装配分段与归因 | 不要复制到继承 DTO，也不要造空的 segments 骨架或 `shadowedBy` 来伪装 preview 的遮蔽语义；层被覆盖是 registry 层关系，不是 preview 的同名节遮蔽 |
| `plan` / `degraded` / `PromptPreviewTier` / `missing` / `staticConfig` / `sideEffects` / `notes` | 预览的装配规划、降级档与副作用声明 | 继承 DTO 没有这些字段；层异常放 availability / diagnostics。不要给 `sideEffects: []` 冒充同契约，也不要复用 `degraded` 表示 dropped layer |
| `agentName` / `assembledAt` / `scanId` | 预览的 Agent 名、装配时刻、按请求序号 | 继承投影没有 Agent / 装配时刻；scope + cwd + 读令牌是它的请求事实，不要抄 `assembledAt` / `scanId` |
| `PromptPreviewResponse` / `PromptPreviewView` | 线上回答 / 渲染信封 | 新建独立 DTO（如 `PromptLineageView` / `PromptLineageRow` 族），不复用、不嵌入 preview 类型，也不放进 `src/contract/prompt-preview*.ts` |

### 5.2 建议的机器事实形状（语义草图，不是冻结签名）

- 顶层：`cwd`、`scope`（控制域 `ControlScope`）、`availability`（至少覆盖工作区 / 用户层的 `present` / `dropped` / `diagnostics`；与关系核心共享事实，不要另算一套）、`models`（或查询选中的单个 `model`）。页面所需的显示词、中文解释、层顺序标题不进 DTO（DTO 只含机器事实；词表归后续 UI 票）。
- 每个模型条目：
  - `modelName`（条目键；不要叫 `name` 而与 preview 节名混淆）；
  - `effective`：合并快照条目的事实（`provider` / `model` / `source` / 可选 `path` / 可选 `sysPrompt` / `available` / 可选 `modelGroup` / 可选 `synthesized` / `readOnly`）；
  - `declarations`：按展示优先级（工作区 → 用户 → 内置 / 合成）的有序数组；每项带层引用（`source` + 可选 `path`）、该层原始声明（含可选 `sysPrompt` 等配置事实）与 `effective: boolean`。被覆盖声明照常保留自己的 `sysPrompt`；合成条目作为特殊只读来源单列 / 标 `synthesized`，不伪造文件路径；层关系可复用 `LayerRelation` 或由数组 + `effective` 派生，不要另造一套关系词；
  - `writable`（可写落点）：仅当 `!isReadOnlyModelEntry(effective)` 时给生效文件路径（可与 `effective.path` 同源）；只读 / 合成时缺席或明确不可写，不产生假路径；
  - 右侧事实：`aliases`（以该模型名为目标的别名）、`fanIn`（同路由的其它别名）、`reach`（`ReachAgent[]`，modelOrder 引用这些别名的 Agent），直接消费 / 共享关系核心结果（`src/control/registry-view.ts:70-74,550-583,688-699`）；明确注释 `reach` 是候选触达，不是选中保证。
- DTO 的归属：与 `RegistryView` 一样由 control 拥有纯投影模块（`src/control/registry-view.ts` 先例），浏览器侧只做 type-only 消费；不要为同一协议造第二份镜像。若未来 UI 需要运行期常数值（层顺序表等），按 `src/contract/AGENTS.md` 的数据常量规则评估，不复制逻辑。

## 6. 适配已改进的 Endpoint 接缝（#197 之后）

当前事实（#197 / ADR-0013 / ADR-0014）：`ControlHandler` 是唯一业务入口（`src/control/endpoint.ts:74-115`）；宿主把 `ControlHandler` 装成 Typert strict descriptor + `typertRemote` binding（`src/dsh/host/endpoint.ts:264-492`）；REST `dispatchControlRequest` 用显式 `ROUTES` / `READ_ONLY_ROUTES` 与共享 handler（`src/dsh/host/wire.ts:88-242`）；客户端可选能力用交叉类型端口（`src/control/preview.ts:22-32`、`src/control/registry-view-port.ts:11-17`、`src/control/read-token-port.ts:30-53`），不扩冻结的 `ControlClient`（`src/control/client.ts:37-49`）。

### 6.1 服务端新增操作应落到哪些点

1. **control 纯投影**：新增 `src/control/prompt-lineage.ts`（名字示意）承载纯投影与 DTO；输入取与 `registryView` 同形的同代输入（`readControlInputs` 的 `agents` / `aliasSnapshot` / `aliasLayers` / `scope` / `cwd`，以及 diagnostics），不读时钟、不调观测解析、不调 catalog 合并、不缓存（与 `projectRegistryView` 的纯投影纪律一致，`src/control/registry-view.ts:1-7,285-324`）。与 #178 共享层索引 / 别名 / fanIn / reach / 层可用性纯 helper（提取共享核心，不复制规则）。
2. **ControlCore**：新增读方法（如 `promptLineage(options/query)`）直接走 `readControlInputs`，**不要复用 `ControlCore.snapshot()`**：`snapshot()` 会为每个 Agent 调 `projectAssemblies` → `composeSessionFor` + `assembly.plan`（`src/control/core.ts:233-259,431-454`），带进链解析与规划，且和继承投影「只消费合并快照与层投影」冲突；也不要复用 `registryView`，因为它会读注入观测并需要 health 输入（`src/control/core.ts:307-318`）。
3. **ControlHandler**：新增只读成员（返回 `EndpointRead<Value>`，与 `state` / `registryView` 一致，`src/control/endpoint.ts:79-83,158-185`）；`cwd` 走 `endpointCwd` 软边界（`:124-134`）；token 用 `tokenOf('promptLineage', scope, ...规范化查询)`（`:149-155`），不读内容、不做哈希，不把观测 / 内容纳入读键。若不提供按模型选择（返回全量），读键就是操作 + scope；若提供 `modelName` 等查询，读键必须覆盖规范化后的查询。
4. **宿主 RPC 面**：`HostEndpointService` 增加方法（`src/dsh/host/endpoint.ts:264-276`）；`createHostEndpoint` 增加一条 strict descriptor（参数顺序、可选 `acceptsUndefined`、codec、末位 `cancellation`、result codec 校验 `EndpointRead` 的 `token` + `value`；`src/dsh/host/endpoint.ts:332-410`），并加入 `methods`（`:412-477`）；需要 404 时把域错误翻译为 `RemoteError('agent-atelier/not-found', ...)`（`translateError` `:298-308`）。它不需要 prompt-preview 的 `ControlPreviewPort`，因此不引入 `EndpointUnavailableError` 分支。
5. **REST 薄包装**：`CONTROL_ROUTE_PATHS` 加 `/agent-atelier/prompt-lineage`；`RouteName` / `ROUTES` 映射 GET；**显式加入 `READ_ONLY_ROUTES`**（该集合是围栏，不是「非 mutation」粗判，`src/dsh/host/wire.ts:27-33,120-135`）；新增严格查询串解析（未知键 / 重复键 / 枚举 / 长度 / 名称格式，参照 `readRegistryViewQuery` `:422-494`，模型名规则可共享 / 导出 `readRegistryName` 的同一规则，避免两套校验）；`cwd` 软回退；成功返回用 `readResult` 发 `etag` 并支持 `If-None-Match` → 304（`:269-287`）。`ui-host` 从 `CONTROL_ROUTE_PATHS` 自动注册 exact 路由与宿主 `auth`（`src/dsh/host/ui-host.ts:61-94`），**不改路由准入 / 身份授权**（Out of scope）。
6. **客户端可选端口**：遵循现有交叉类型模式，不改 `ControlClient` 成员表。新增 `PromptLineagePort`（如 `promptLineage(query?, options?)`，每调用返回 `PromptLineageView`）与 `PromptLineageCapableControlClient`；与令牌读取配套时，在 `ReadTokenPort` 增加 `readPromptLineage`（并同步 `isReadTokenCapable` 的成员检查）或新增同形的独立 token 读端口——选哪种是接口演化决定，但不要让旧适配器被迫谎称具备能力。HTTP 适配器用 `requestRead('prompt-lineage', parse, call, query)` 走条件请求，RPC 适配器在 `AgentAtelierRpcNamespace` 增加方法并透传 `RpcEndpointRead.token`；内存适配器直接调 core。`http-client.ts` / `rpc-client.ts` 的响应解析保持「缺必填顶层字段即 500 internal」，不要半形状透传（参照 `readRegistryView` `src/control/http-client.ts:229-250`）。`src/dsh/client/endpoint-remote.ts` 的 `ENDPOINT_REMOTE_METHODS` / `DESCRIPTORS` 必须与宿主 descriptor 逐字段对齐（`src/dsh/client/endpoint-remote.ts:19-79`；对齐回归见 `test/control-rpc-surface.test.ts` / `test/endpoint-seam.test.ts`）。
7. **文档 / 测试清单**：新增操作会把「九条」变十条，实施时同步更新 `docs/control/README.md`、`docs/dsh/README.md`、`scripts/checklist/matrix.mjs`（若新增浏览器安全窄入口）、以及枚举路由 / 远程方法的测试（`test/host-wiring.test.ts`、`test/plugin.test.ts`、`test/endpoint-seam.test.ts`、`test/control-rpc-surface.test.ts`、`test/prompt-preview-route/wire.test.ts` 等；本票不改）。

### 6.2 读令牌与跨面同值

- 生成 `tokenOf` 在共享 handler 内；REST 投影为 `ETag` / `If-None-Match` → 304（`src/dsh/host/wire.ts:269-287`），RPC 随 `EndpointRead.value/token` 透传（`src/control/rpc-client.ts:58-62,174-189,238-244`）。`ui-host` 只建一个 handler 同时给两面（`src/dsh/host/ui-host.ts:75-83`），因此跨面同值；直接调 `dispatchControlRequest` 且省略 `handler` 时会按 core 另建 handler（`src/dsh/host/wire.ts:170-181`），测试跨面同值必须传共享 handler。
- `revision` 只由成功写（报告至少一条成功结果）与 `invalidate` 推进（`src/control/endpoint.ts:152-155,208-231`）；失败写与 plan 拒绝不推进。继承投影是只读查询，自身不推进 revision；外部文件变化若没有显式 `invalidate` 不会自动使令牌变化——这是 ADR-0014 / 网络层调研 §6.3 已记录的既有失效覆盖边界（`docs/research/2026-12-21-network-layer-adapters.md:261-262`），本次不应在继承读面偷偷读观测 / 装配状态来补偿。

## 7. 不重跑装配 / 预览 / 健康观测的约束与测试办法

### 7.1 实现约束

- 继承查询路径只允许：`readControlInputs`（registries + layers + diagnostics）→ 纯 `projectPromptLineage` → handler 令牌封装。禁止调用：`systemPrompt.assemble` / `agentAssembly.plan` / `agentAssembly.registerAssemblySections` / `createPromptPreview` / `PromptPreviewPort` / `ControlCore.composeSession` / `ControlCore.chainReport` / `resolveObservations` / `ControlCore.snapshot`。
- 不写文件、不改 registry、不读时钟、不调 `catalog.inspectAliasRegistry`（关系投影已有 findings / diagnostics 数据可复用；不需要为继承重新计算 cross-layer findings，除非 UI 需求另定）。不输出 `assembledAt` / `scanId` / `sideEffects` / `notes` / `degraded`。
- `/prompt-preview` 保持独立：不改 `createPromptPreview`、`wire.ts` 中 `handlePromptPreview`、四档降级与 `PROMPT_PREVIEW_SIDE_EFFECTS`；预览仍不自动重载、POST + marker，且不新增读令牌。继承投影不 import `src/assembly/`（矩阵本身禁止 control import assembly，`scripts/checklist/matrix.mjs:120`）。

### 7.2 可测试的证明办法

1. **纯投影单测**（直接调 `projectPromptLineage` 或经内存 core）：
   - 工作区覆盖用户：层列表顺序为工作区 → 用户；生效声明 = 快照条目；被覆盖的用户声明保留自己的 `sysPrompt`；生效 `sysPrompt` 来自工作区；
   - 仅用户层 / `cwd: null`：无工作区层，`availability` 区分 absent 与 dropped；
   - `dsh-default` 合成条目：无文件落点 / 只读 / 无伪造 `path`；内置别名指向已声明模型时，模型条目仍按声明层可写，别名只读不混淆；
   - `sysPrompt` 缺席 vs 空串：两者都按未声明呈现（不把空串当合法空声明）；
   - 模板原文：含 `{{provider}}` / `{{model}}` 和其他 `{{x}}` 的 `sysPrompt` 在继承 DTO 中逐字保留，无替换字段；
   - 层异常：工作区层坏 YAML 整层 dropped，诊断在顶部 availability，不在预览 `degraded`；
   - 别名 / reach 与 `projectRegistryView` 同输入比对（共享关系核心的回归），reach 仅覆盖 modelOrder 引用别名的 Agent，不把原始 `model:` 回退算进去。
2. **证明不触发装配 / 预览 / 观测**：
   - 用 `createInMemoryControlCore` 注入「访问即炸」的依赖：`resolveAssembly: () => proxyThatThrows`、`resolveObservations: () => { throw new Error('observations touched') }`，handler/core 调用 `promptLineage` 必须成功；若未来 core 内部意外调用 snapshot，会触发 assembly proxy 而失败。
   - 在 `ControlHandlerDependencies` 注入 `preview` 端口，其 `preview()` 抛错 / 计数；`GET /prompt-lineage` 仍 200 且计数为 0；不加 live agents 服务也成功（对照：预览无 live agent 会走 ③ 静态档）。
   - 宿主机 fixture（可复用 `test/host-prompt-preview.test.ts:328-332` 的 `system-prompt/assemble` throwing listener 与真实 `ctx`）：只读路由调用不得触发该 listener；同时可用 spy 断言 `assemble` / `tools.getAll` / `planAssembly` 未调用。`/prompt-preview` 现有拆错 / 副作用测试保持原样，证明未被改动。
   - 结构守卫：control 层 import 矩阵已禁止 import assembly / dsh；可加测试断言继承模块不 import `src/assembly`、`prompt-preview.ts` 或观测模块。
3. **Endpoint 接缝回归**：
   - REST：`CONTROL_ROUTE_PATHS` 含新路径；无 marker / content-type / body 可 GET；严格查询校验（未知 / 重复 / 坏类型 / 超长 → 400）；坏 `cwd` 软回退；响应带 `etag`；`If-None-Match` 弱比较命中 304 且无 body；共享 handler 下 REST 与 RPC 同值 token；成功写 / `invalidate` 推进 revision 后 token 变化，失败写不推进；读本身不写文件（对比内存文件表未变）。
   - RPC：strict descriptor 参数名 / 可选标记 / `cancellation` / result codec 校验；service 方法绑定；手写 client contribution 与 host descriptor 逐字段对齐；无 `typert` 服务时 REST 仍可用。
   - 客户端：内存 / HTTP / RPC 适配器共享契约测试；HTTP `readPromptLineage` 的 `fresh` / `not-modified`；RPC 透传 token；abort 与畸形响应的错误映射；冻结 `ControlClient` 成员表不变（可选端口交叉类型）。
4. **可写落点与写面同源回归**：对同一 scope / 模型，断言继承投影给出的可写路径与 `applyRegistryEdit({ kind: 'setSysPrompt', ... })` 抛出的 / 实际写入的文件一致；只读 / 合成条目继承投影无可写落点，写面回 `read-only`；写成功后同代 / 失效再读继承投影可见新 `sysPrompt`（写面 token / invalidate 行为与既有测试一致）。
5. **两读面隔离回归**：断言继承响应不含 `segments` / `plan` / `degraded` / `sideEffects` / `notes` / `agentName` / `assembledAt` 等预览字段；预览响应仍含 `sideEffects`、四档与 POST 围栏；可加断言继承路由不依赖 `preview` 依赖。

## 8. 与地图既有口径的对照、待裁决问题与未决

### 8.1 与地图口径的关系

- 地图 Decisions so far 与本稿不冲突；实施时有三处**需要落实为明确语义**：
  1. 「继承投影只消费同代合并快照与层投影」中的「合并快照」应指 `aliasRegistry.snapshot()`，**不是**设置页的 `ControlSnapshot`（后者带 `projectAssemblies` 并触发链解析 / 装配规划，`src/control/core.ts:233-259,431-454`）。
  2. 「内置 / 合成条目只读、不伪造落点」应按 `isReadOnlyModelEntry` 理解为「无层文件落点的条目」（`source === 'built-in' || path === undefined`）；`dsh-default` 内置别名指向的已声明模型条目仍然可写，不应因为经过内置别名就误标只读（`src/control/model-entry.ts:19-21`；`src/catalog/alias-registry.ts:218-237`）。
  3. 「触达 Agent」是关系核心的 `reach` 候选事实（modelOrder 引用指向该模型 / 同路由的别名），不是「该 Agent 将选中并注入」的保证（`src/control/registry-view.ts:688-699`）；其文案与消费应避免跨越到预览结论。
- 本票是新发现：`/prompt-preview` 与真实 summon 对健康观测的输入不一致（§4.3），这是既有实现的性质；地图 Out of scope 已排除修改预览契约 / 行为，所以只能记录为已知限制，不能让继承投影去「修正」它。

### 8.2 仍待维护者裁决的问题

1. **查询形状**：`GET /agent-atelier/prompt-lineage` 是单个 `modelName` 必填（未知模型 404 还是空结果？），还是返回全部模型条目 / 可选 `modelName` 过滤？建议先按单选必填（与按 Agent 的预览读面一样只读一个实体，读键最窄）；若左栏模型列表也要由该读面提供，则改为全量 / 可选过滤。两方案都需在实现前定查询键与 token 读键。
2. **是否需要模板元数据或按模型替换示意**：本稿建议只给配置原文，模板替换只归 preview / planner；若产品坚持在继承面显示实例化值，需明确标「仅当该条目经别名胜出时」并接受它仍不是实际注入结果（还要共享替换规则或新增纯 helper，带来第二份执行语义风险）。请维护者确认 v1 范围。
3. **本次服务端先行的切片是否包含客户端适配器 / 端口**：`ControlHandler`、宿主 descriptor 与 REST 路由是服务端必需；手写 `endpoint-remote.ts` contribution 与 `PromptLineagePort` / `ReadTokenPort` 扩展若完全留到客户端迁移票，需确保 RPC descriptor 对齐测试与后续票的接线不漂移；若随本图一起做，则客户端迁移票只做 UI 消费。请定边界。
4. **`MODEL_SYSTEM_SECTION` 等常量是否提升到 contract**：若双栏 UI / 继承 DTO 需要跨读面对应 `atelier:model-sys` 分段，建议把节名字面量提升到 `src/contract/assembly.ts` 共享（纯数据）；否则保持 `src/assembly/planner.ts` 现状。模板变量常量同理，且不共享执行函数。
5. **预览的 health 输入缺口**：是否另开票让 `/prompt-preview` 接受 / 读取观测（或显式说明预览是健康无关的链解析），以及是否在预览文档 / 提示中注明「`plan` 与 `segments` 可能因观测不同而不一致」。本稿不改预览，但建议至少在文档里留事实。
6. **层异常与 availability 的 DTO 归属**：是直接复用关系投影的 `RegistryAvailability`（含 `spaces`）还是继承投影只带层次事实？建议共享同一事实源 / helper，避免两个读面对 dropped layer 的口径分叉；最终字段集合请与 #178 关系核心所有者对齐。

### 8.3 未找到 / 未决

- 没有找到「最终渲染后发给模型的 system message 字节」的独立只读面；`/prompt-preview` 返回的是宿主 `assemble()` 的 presentation（post-waterfall、pre-render），因为预览不传 `session`，宿主不会在预览里做渲染期插值 / trim（`V/packages/core/system-prompt/src/index.ts:820-834`）。若产品要展示「最终渲染文本」，需要另立读面 / 合约决策，不能拿 preview 的 `segments` 冒充。
- 没有找到「按单个模型直接跑装配 / 模板替换」的现有读面入口：preview 只收 `agentName`，`/chain` 只给链报告，`/state` 的 `assemblies` 是逐 Agent 静态 plan 且同样不传观测（`src/control/core.ts:431-454`）。是否需要这个能力属未来产品裁决。
- 本票未运行实现代码；`pnpm run check` 不在研究票范围（只改 docs/research 冻结稿时以提交钩子为准）。