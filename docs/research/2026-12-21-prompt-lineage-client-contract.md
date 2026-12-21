# 提示词继承投影的客户端消费契约与后续双栏迁移边界

日期：2026-12-21。状态：**调研稿（冻结快照）**。本稿是 map [#179](https://github.com/Golandro/dsh-agent-atelier/issues/179) / 票 [#186](https://github.com/Golandro/dsh-agent-atelier/issues/186) 的研究记录；它不是接口冻结稿，接口签名与字段最终落在 `src/control/` 的源文件。本稿只记录事实、消费契约建议、约束与待裁决项。

事实来源：
- 本仓 `src/`、`test/`、`docs/`（ADR-0004 / 0005 / 0007 / 0008 / 0009 / 0010 / 0012 / 0013 / 0014 与 `docs/research/2026-12-21-endpoint-seam-typert-rpc.md`、`docs/research/2026-12-21-network-layer-adapters.md`）。
- 宿主源码：`.vendor/deepseek-harness`（pin `22a53e17f6`，DSH `0.3.0-rc.4`）；引用宿主源码时保留 `.vendor/deepseek-harness/...` 路径。
- 工具记录：`lsp_symbols` 定位 `src/client/chunks/registry/prompt-model.ts` 的符号（70 项）；`lsp_diagnostics` 对 `src/client/chunks/registry/prompts.tsx` 返回空（`source=cache`，按仓库规则只作参考，不当作干净结论）。`.vendor/`、Markdown、`.mjs` 不在 LSP 覆盖内，回退 `read` / `grep`；每条结论给 `path:line`。

## 0. 结论速览

1. **左栏的形状不是卡片列表，是「模型条目 + 层继承栈」**。每个生效模型条目（合并快照 `models` 里的名字，含内置合成条目）给一条稳定排序的条目；条目的层栈按工作区 → 用户 → 内置 / 合成排列，**赢家以合并快照的 `effective.source` 标定**，不按数组位置重排、不重新合并；内置 / 合成不是层文件声明，只在生效条目本身来自内置时补一条内置行。
2. **DTO 必须在一次读取里给齐左栏、右栏与写能力所需机器事实**：生效路线（结构化 `provider/model`）、生效与各层原始 `sysPrompt`、各层原始声明、生效 / 被覆盖标记、`available`、`readOnly` / `synthesized` / 可写落点、响应级 `scope` 与层可用性 / 诊断、关联别名 / fan-in / 触达 Agent。客户端不得再遍历 `snapshot.aliases` 聚合别名、不得再调用 `isReadOnlyModelEntry` 推导只读、不得再自己排序模型或猜层栈。
3. **键**：模型名就是模型条目的稳定身份，也是跨页 focus 目标 `{kind:'model', name}` 与草稿桶的模型段；草稿桶维持现有 `scopeKey + NUL + 模型名`，其中 `scopeKey = scope.projectRoot ?? ''`。继承行内层声明的身份是 `source + 名称`（推荐线格式 `${source}:${modelName}`），不是数组下标，也不是 `path`。DTO 给 `scope`（`ControlScope`），**不发草稿键**。
4. **写能力**：`readOnly` 与写面共用 `isReadOnlyModelEntry(effective)`；可写落点只在可写时给 `{ source, path }`。内置 / 合成 / 无 `path` 条目：`readOnly + synthesized`、**没有 writeTarget**；无项目层、坏层、无声明是响应级 `scope` / `availability` / 诊断事实，不伪装成每个模型的落点。写面解析与投影必须同源（建议把 `resolveEditFile` 的「可写目标」抽成同一 helper 供两者调用）。
5. **预览彻底分离**：`/prompt-preview` 保持独立的宿主装配读面（真实 `assemble()`、有副作用、POST + marker + body、四档降级、不自动重载、无读令牌）；继承投影在 control 内、依赖矩阵禁止 control import assembly，编译期就调用不到装配。两者 DTO 无交集，客户端保留独立的 handler 与状态；预览是 per-agent，继承是 per-model。
6. **适配 #197 后的 Endpoint 接缝**：新增 `promptLineage` 必须是共享 `ControlHandler` 的第 10 个方法，同时进宿主 strict descriptor / service、手写 Client Remote contribution、REST `ROUTES` + 显式只读集合、`CONTROL_ROUTE_PATHS`；读令牌读键为操作名 + 规范化 `cwd`（`tokenOf('promptLineage', scope)`），REST 发 `etag` / 条件请求 304，RPC 随 `EndpointRead` 透传。客户端用**新的可选能力端口**（`PromptLineagePort`，并按需扩 `ReadTokenPort`）的交叉类型，**不扩冻结 `ControlClient` 成员表**。
7. **迁移边界**：本图服务端先行；后续客户端迁移票一次切到继承数据源并删掉 `buildPromptCards` 的模型遍历 / 别名聚合 / 只读推导 / 排序，但保留草稿 / 脏 / 回读成功才清草稿 / 写反馈页面级一次 / 高亮 / 预览状态与纯展示辅助（i18n、布局、样式、按钮标签）。不做生产双读，不在客户端从 `snapshot.registryLayers` 再造一份继承推导。

## 1. 现状与事实源

### 1.1 客户端现状（即将被替换的消费形状）

- **页面结构**：`PromptsPageView` 是单一 `ListPane`；`prompts-body` 里是页面级 `PromptPreviewPanel` 与 `.prompts-grid` 的模型卡片（`src/client/chunks/registry/prompts.tsx:98-176`）；卡片展示生效模型名、来源层标签、可用 / 只读标签、`route`、可编辑 textarea、路径、别名数量与保存 / 回退（`:191-257`）。
- **状态所有权**：`PromptRegistryView`（`:267-389`）持有 `PromptsPageState`（草稿 + 高亮，`:64-73`）、写完状态、预览状态与 `AbortController`、高亮定时器；预览默认只选第一个 agent、**不自动请求**（`:278-285`），保存走唯一写通道并在成功后 `draftsAfterWrite`（`:344-352`）。
- **客户端推导**：`buildPromptCards` 只遍历合并后的 `snapshot.models`，自己从 `snapshot.aliases` 聚合别名、取 `sysPrompt`、调 `isReadOnlyModelEntry` 判只读、按名称（zh-CN）再 provider / model 稳定排序（`src/client/chunks/registry/prompt-model.ts:73-110`）。被覆盖的低层声明不出现在这里（文件头 `:1-14`）。
- **键与草稿**：`promptScopeKeyOf` 取 `scope.projectRoot ?? ''`（`:63-65`）；`promptDraftKey` 用 `scopeKey + '\u0000' + name`（`:68-70`）；`promptTextOf` / `isPromptDirty` / `draftsAfterEdit` / `draftsAfterRevert` 只认这个键（`:118-172`）；`draftsAfterWrite` 只在 `changedCount > 0 && reloadError === undefined` 时删键（`:178-185`）。
- **跨页聚焦**：`promptFocusTarget` 只接受 `focus.kind === 'model'` 且 `snapshot.models` 里有同名条目，否则返回 null 等下一份快照（`:196-202`）；消费后滚动高亮并 `onFocusConsumed`（`prompts.tsx:354-365`）。
- **chunk 契约**：`RegistryViewProps` 只收 `snapshot`、`focus`、写 / 链 / 关系 / 预览回调（`src/dsh/client/chunk-contracts.ts:246-298`）；`PanelFocus` 是 `{kind:'model'|'alias'|'agent', name, source?}`（`:122-136`）；预览类型只做 type-only 重导出（`:327-344`）。`views.tsx` 的 `PromptsViewProps` 只传 `onPreviewRequest`（`src/client/features/views.tsx:94-98,269-292`），`RegistryMount` 原样转发（`src/client/ui-react/registry-mount.tsx:73-88`）。
- **页面接线**：主壳持有 `ControlClient`，用 `previewHandlerOf` / `registryViewHandlerOf` 生成 cwd 绑定的 handler（`src/client/features/page.tsx:286-295`；`src/client/ui-core/preview-request.ts:41-47`、`registry-view-request.ts:19-26`），并把 `pendingFocus` 按目的地只传给对应页（`page.tsx:543-562`）。

### 1.2 层与合并事实源（唯一）

- `ControlSnapshot.models` 是合并后的生效条目（每个名字只有赢家），`registryLayers` 是各注册表层自己的原始声明投影，`source` / `path` 在层上而不在声明里（`src/control/types.ts:190-203`；`src/contract/types.ts:214-233`）。`AliasRegistrySource` 只有 `project-dsh | user-dsh | built-in`（`:143-147`）；`ModelDeclaration` 带可选 `sysPrompt`、`modelGroup`、`effort`（`:156-184`）；`ModelDefinition` 再加 `source`、`synthesized?`、`path?`（`:186-193`）。
- 层表顺序固定为工作区 `project-dsh` 在前、用户 `user-dsh` 在后；无项目根时不生成工作区层（`src/catalog/alias-registry.ts:86-93,118-120`）。`load` 按这个顺序读层：**第一个声明同名条目的层赢**；缺层文件与整层弃用都不能进入合并，弃用原因只进诊断（`:123-176`）；内置指针与「默认对没有匹配声明时」合成的隐式模型条目在合并后追加（`:218-237`）；模型组可用性在合并后折叠（`:459-475`）。
- 每层内部的重复模型名会被读器判为 schema 失败，整层被拒绝（`src/catalog/registry-file.ts:207-243`）；层文件名合法字符集为 `[A-Za-z0-9_.-]+`（`src/yaml/lines.ts:14-18`）。因此 `source + modelName` 在一份层投影里唯一，可作继承行的稳定身份。
- 层可用性与诊断：`RegistryAvailability` 给三空间 / 每层 `present`、模型与别名数量、`dropped`、已键化诊断（`src/control/registry-view.ts:174-201,770-796`）。注意 `AliasRegistryLayerSnapshot.path` 是「无论文件是否存在」的层路径（`src/contract/types.ts:225-233`），`present` 表示该层在投影里、不等于文件存在；缺文件与弃用层都投影成空层，任一层解析失败才让 `dropped=true`（`src/catalog/alias-registry.ts:131-160`）。
- 关系事实由 `registry-view.ts` 一次派生：`aliasesByModelName`、`routeAliases`、`agentsByAlias`（`:326-375`），模型行的 `aliases` / `fanIn` / `reach`（`:109-135,549-583`），`reachFor` 只取 `agent.modelOrder` 中指向该模型别名的 Agent（`:688-699`），层关系 `mergedRelation` / `layerRelation`（`:742-768`）。这是 #178 的共享关系核心，继承投影必须复用它，不得另写一份别名回指 / fan-in / 触达算法。

### 1.3 写面落点事实源

- `setSysPrompt` 的落点解析：`resolveEditFile` 通过 `aliasRegistry.getModel` 拿**生效定义**，`isReadOnlyModelEntry` 命中或 `path === undefined` 时拒绝 `read-only`，否则写 `lookup.path`（`src/control/registry-edit.ts:156-175`）；`addAlias` / `addModel` 则显式从 `aliasRegistryLayers(projectRoot, dshHome)` 找层，无项目层拒绝 `layer-unavailable`（`:117-155`）。
- `isReadOnlyModelEntry` 的判定是「`source === 'built-in' || path === undefined`」，写面与视图共用这一个谓词（`src/control/model-entry.ts:19-21`）。
- 编辑整层校验：目标层当前解析不了时整个拒绝为 `invalid-content`，不拼接（`src/control/registry-edit.ts:49-71`）；空 `sysPrompt` 走删行（`:252-264`）；`addModel` 的空 `sysPrompt` 不写字段（`:318-336`）。成功写会让 alias registry 失效（`:73`）。
- 写面作用域：`applyRegistryEdit` 用调用的 scope 解析项目根与 `dshHome`（`src/control/core.ts:279-292`），读快照与写落点共享同一 cwd 软边界（`:179-226`）。

### 1.4 `sysPrompt` 装配注入链与预览边界

- 链解析胜出的模型条目由 `winningModelOf` 从合并快照按报告里的 `modelName` 取回（`src/control/session-agent.ts:90-106`），挂到 `ComposedAgentSession.model`（`src/control/session.ts:38-53`）。
- `planAssembly` 只在 `session.model.sysPrompt` 非空时加入 `atelier:model-sys` system 行：order `-500`、`variesWith: ['model']`、`interpolate: false`，并只替换 `{{provider}}` / `{{model}}`（`src/assembly/planner.ts:28-29,54,86-106,139-147`）。sink 把可执行 system 行注册进 agent scope 的 `systemPrompt`，账本只记录真正注册的行（`src/assembly/sink.ts:80-123,168-183,194-200`）。
- `/prompt-preview` 是独立的宿主读面：真实运行 `composeSession` → 宿主 `systemPrompt.assemble()` → `buildPromptSegments`，返回 `PromptPreviewView`（`src/contract/prompt-preview-route.ts:1-24,99-109,189-238,265-278,297-335`；ADR-0009）。宿主 `assemble()` 会执行 `system-prompt/assemble` waterfall 与 tool providers（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:686-805`），所以预览是只读但**非无副作用**。
- 预览路由是 POST、要 `x-dsh-agent-atelier: 1` 与 JSON body、**不在显式只读集合**、不进读令牌（`src/dsh/host/wire.ts:130,135,199-212,252-267`）；预览端口由 handler 依赖注入，继承投影不依赖它（`src/control/endpoint.ts:233-244`）。客户端经 `onPreviewRequest` 按需调用（`src/client/features/page.tsx:286-289`）。
- 依赖矩阵：`control` 的跨层 entries 不含 `src/assembly/index.ts`（`scripts/checklist/matrix.mjs:120`），而 `planAssembly` / `buildPromptSegments` 归 assembly（`src/assembly/index.ts:8-22`）。投影放在 control 里就在编译期调不到装配；**不要把渲染后的 `sysPrompt`（替换后的文本）塞进继承投影**——那要求 control 复制 `substituteRoute` 或新增跨域入口。预览的 `PromptPreviewView` 已经给出装配后的分段视图，客户端也不应自己替换 `{{provider}}` / `{{model}}`。

### 1.5 Endpoint 接缝现状（#197 之后）

- **共享 handler**：`ControlHandler` 九个方法（`src/control/endpoint.ts:73-115`），`createControlHandler` 内维护局部 `revision` 与 `tokenOf(...)`（`:137-155`）；`state` / `registryView` 返回 `EndpointRead<Value>`（`:32-36,158-185`）；只有成功写（`reportChanged`）与 `invalidate` 推进 revision（`:208-231`）。
- **宿主 RPC**：`createHostEndpoint` 为九个方法建 strict descriptor 与 service 方法（`src/dsh/host/endpoint.ts:332-477`），`HostEndpointService` 是手写 service 形状（`:264-276`），`installHostEndpoint` 在 `ctx.get('typert')` 存在时注册、缺席时 REST 照常（`:504-519`）。
- **REST**：`ROUTES` / `CONTROL_ROUTE_PATHS` / `READ_ONLY_ROUTES` 三处是路由清单，显式只读集合只有 `state` 与 `registry-view`（`src/dsh/host/wire.ts:84-135`）；`dispatchControlRequest` 先做方法 / marker / content-type / body 校验（`:192-212`）；`readResult` 把 `EndpointRead.token` 写成 `etag` 并处理 `if-none-match` / 304（`:269-287`）；`ui-host` 循环 `CONTROL_ROUTE_PATHS` 注册同一个请求处理器，宿主 `auth` 策略不变（`src/dsh/host/ui-host.ts:69-93`）。
- **客户端**：`ControlClient` 是冻结端口（`src/control/client.ts:38-49`）；可选能力经交叉类型：`RegistryViewPort`（`src/control/registry-view-port.ts:12-17`）、`ReadTokenPort`（`src/control/read-token-port.ts:16-54`）、`PreviewCapableControlClient`（`src/control/preview.ts:27-32`）。HTTP 适配器实现 `requestRead` 的条件请求（`src/control/http-client.ts:121-142,152-214`）；RPC 适配器实现 `fresh*` 并把 token 透传（`src/control/rpc-client.ts:169-189,238-244`）；手写 strict Client contribution 必须与宿主 descriptor 对齐（`src/dsh/client/endpoint-remote.ts:20-103`；测试 `test/control-rpc-surface.test.ts:215-232`）。
- **选面**：`resolveClientControl` 探测 `remote`、挂载 contribution、按调试口 / 权重选 RPC 或 REST（`src/dsh/client/control-client.ts:45-84`；`src/control/surface.ts:84-90`）。

## 2. 继承投影的消费契约建议（事实清单）

以下按「左栏 / 右栏 / 写能力 / 关联事实」列出**一次读取要给的机器事实**。字段名留实现冻结；事实集合与约束应一次定全，避免前后端各推一份。

### 2.1 响应级事实

| 事实 | 用途 | 约束与证据 |
| --- | --- | --- |
| `cwd`（软归一化后的请求位置，可 null） | 回显实际请求位置 | 与 `registry-view` / `state` 同一 cwd 软边界（`src/control/endpoint.ts:124-134`；`src/dsh/host/wire.ts:520-533`）；坏 / 缺 / 非绝对 cwd 降为用户全局 |
| `scope`（`ControlScope`：`cwd` + `projectRoot`） | 草稿桶键、作用域切换判断、空态 | 必须与投影同一代解析（`src/control/core.ts:179-226,224-226`）；客户端现有 `promptScopeKeyOf` 正是取 `scope.projectRoot ?? ''`（`prompt-model.ts:63-65`） |
| `models`（条目数组，稳定顺序） | 左栏列表 | 服务端按现有卡片顺序稳定排序：名称 zh-CN 升序，并列按 provider / model（`prompt-model.ts:103-109`）；不要照搬 `snapshot.models` 的合并顺序；不提供空间 / 类别 / 筛选查询（本页没有） |
| `availability`（复用 `RegistryAvailability`） | 空态、无项目层、坏层 / 诊断 | 复用关系核心形状：`spaces`（含 project 是否可用）与 `layers`（`present` / `models` / `aliases` / `dropped` / `diagnostics`）（`src/control/registry-view.ts:174-201,770-796`）；不造第二套层可用性形状 |

**不放**：`healthObservation` 与逐项 `health`（提示词继承不要求健康，复用会把观测闭包 / `observedAt` 耦合进来）；`scanId`（那是预览 / state 的扫描计数器，继承读面用读令牌）；`token`（`EndpointRead` 外层携带，不进 `value`）；`emptyReason` 或任何译文 / 文案（#191 已定关系投影只返回机器事实）；`draft` / `dirty` / `highlight` / 折叠等 UI 状态；预览的 `segments` / `plan` / `staticConfig` / `sideEffects` / `notes`。

### 2.2 每个模型条目的事实

| 事实 | 左 / 右 / 写 | 规则与证据 |
| --- | --- | --- |
| `name`（模型条目名） | 左、右 | 合并后唯一；也是跨页 focus 目标与草稿桶的模型段（`prompt-model.ts:86-88,196-202`） |
| `route`（结构化 `ModelRoute`：provider + model） | 左、右 | 取合并生效条目的 provider / model（`registry-view.ts:548-549`）；**不以拼接字符串作身份键**（#191 已定）；显示字符串由客户端拼 |
| `available`（生效可用性，已折叠组开关） | 左 | 合并快照的 `available`（`alias-registry.ts:459-475`）；用于「停用」类标记。若左栏还要解释组折叠，可复用关系核心的 `folded` / `effectiveDisabledBy`（`registry-view.ts:578-579,648-654`），但不要另算折叠 |
| `source` / `path?`（生效声明来源与落点） | 左、右 | 合并生效条目的 `source` / `path`（`src/contract/types.ts:186-193`）；内置 / 合成没有 `path` |
| `sysPrompt?`（生效原始提示词；缺席 = 不注入额外提示词） | 右 | 取合并生效条目的 `sysPrompt`；不要默认空串再让客户端猜「没有」与「空字段」的区别（读器对空值按缺席处理，`registry-file.ts:286-296`） |
| `readOnly`（布尔） | 写、左 | 必须由服务端按 `isReadOnlyModelEntry(effective)` 给出（`src/control/model-entry.ts:19-21`）；客户端不得再自行判断 |
| `synthesized`（布尔） | 写、左 | 只对内置默认对合成的隐式条目为 true（`alias-registry.ts:228-236`）；与 `readOnly` 分开表达「为什么不可写」 |
| `writeTarget?`（`{ source, path }`，仅可写时出现） | 写、右 | 现有 `setSysPrompt` 写的就是生效定义的 `path`（`registry-edit.ts:156-175`）；写目标与只读谓词同源；内置 / 合成 / 无 `path` 时不出现，不伪造落点 |
| `layers`（层继承栈，最高优先在前） | 左 | 按 `registryLayers` 层序过滤出声明该名字的行（workspace → user），再加内置 / 合成行（仅当生效条目来自 built-in）；每行见 2.3；不编造不存在的层 |
| `aliases` / `fanIn` / `reach` | 右 | 复用共享关系核心的模型行事实（`registry-view.ts:109-135,550-551,583,688-699`）：指向该模型的生效别名、其生效路线的 fan-in 别名、经别名触达的 Agent。建议直接复用 `AliasDefinition[]` / `ReachAgent[]` 类型，避免第二套字段；若只给名称，排序与去重规则仍须服务端唯一给出 |

若左栏列表要显示「是否有问题」或组事实，可复用关系核心已经导出的模型行事实（`hasIssues`、`folded`、`effectiveDisabledBy`、`group` 等，`registry-view.ts:109-135,565-580`）；它们必须从同一关系投影来，不能在继承投影里重算。建议最小必需集是 `available` + `layers` + 写能力 + 关联事实；其余作为共享关系事实的可选复用项由实现与 UI 票一起冻结（见 §8）。

### 2.3 层继承行（左栏栈）

每行至少给：

| 字段 | 说明 | 证据 / 约束 |
| --- | --- | --- |
| `key` | 稳定身份，**含来源与名称**，推荐 `source + ':' + modelName`（来源枚举无冒号，模型名合法字符集 `[A-Za-z0-9_.-]+`） | 每层内同名模型重复会整层失败（`registry-file.ts:207-243`；`yaml/lines.ts:14-18`）；不得用数组下标；不得用 `path`（随作用域变） |
| `source` | `project-dsh` / `user-dsh` / `built-in` | 与合并快照的生效 `source` 同值来源；内置行只对隐式条目出现 |
| `path?` | 该层文件路径；内置行缺席 | 路径是事实，不是身份 |
| `declaration` | 该层原始声明（`ModelDeclaration`：provider / model / `sysPrompt?` / available / `modelGroup?` / `effort?`；内置行取生效条目的对应字段） | 来自层投影，原样给出；不要只给 `sysPrompt` 而让客户端回查层 |
| `effective`（布尔） | 该行是否合并生效声明（赢家） | **用合并快照条目的 `source` 标定**，不是「栈数组第一条」；内置行在生效条目来自 built-in 时为 true；非生效行即为被覆盖声明 |

说明：内置指针（`dsh-default` 别名）在默认对匹配到某个已声明模型时只是别名，不产生内置模型行；默认对匹配不到任何声明时才合成名为 `dsh-default` 的模型条目（`alias-registry.ts:218-237`）。因此「内置 / 合成」层只在那种情况下出现在某个条目的栈尾。层文件缺失 / 整层弃用不在某个模型的栈里造行，它们由响应级 `availability` / 诊断表达（§2.4）。

### 2.4 空态、可用性与诊断

- **空态**：没有模型条目时 `models: []`，不编造任何层行；原因由机器事实表达——`availability.spaces.project` 与 `availability.layers['project-dsh'].present` 说明是否扫描了项目层；`availability.layers[source].dropped` + `diagnostics` 说明某层被弃用；层内 `models` 数量说明空层；`models.length` 说明整体为空（`registry-view.ts:770-796`；`alias-registry.ts:131-160`）。按 #191 的口径，**不返回 `emptyReason` 或译文**，客户端按自己的语言把事实映射成提示；如需区分「无项目层」「层文件缺失 / 空层」，#185 负责的层异常呈现研究补足判定口径。
- **诊断**：沿用 `RegistryLayerDiagnostic`（`code` / `messageKey` / `params`）而不是把人类 `message` 新造一套（`registry-view.ts:174-179,798-804`；ADR-0010 键化）。整层弃用诊断按层归属放在 `availability.layers[source].diagnostics`。
- **坏层 / 无项目层与写**：`setSysPrompt` 只写生效模型的 `path`，项目层缺席不使已有用户层条目只读；`addModel` 写项目层才需要项目根（`registry-edit.ts:117-155,156-175`）。目标层读时若仍坏，写面会以 `invalid-content` 拒绝（`:55-60`），这是写报告的结果，不在继承 DTO 里给每模型「坏层」布尔。建议 DTO 只给响应级层诊断 + 可写目标，让 UI 在保存前能显示层异常、保存后按写报告显示拒绝；不新增每模型预演写冲突的字段。

## 3. 稳定键、草稿桶与跨页 focus

| 对象 | 稳定键 | 现有语义与建议 |
| --- | --- | --- |
| 模型条目 | `name`（模型条目名） | `promptFocusTarget` 与卡片 `data-prompt-card` 都按名字匹配（`prompt-model.ts:196-202`；`prompts.tsx:197-200`）；继承 DTO 条目仍以名字为身份，含内置合成条目 |
| 层声明行 | `source + ':' + name`（或结构 `{source, name}`） | 不用下标、不用 `path`；见 §2.3 |
| 草稿桶 | `scope.projectRoot ?? ''` + NUL + `name` | 沿用 `promptScopeKeyOf` / `promptDraftKey`（`prompt-model.ts:63-70`）；继承 DTO 只给 `scope`，不发草稿键；`scope` 变了旧草稿自然不命中，切回原空间仍能取回（已有测试口径 `test/registry-prompts-page.test.ts:262-293`） |
| 跨页 focus | `PanelFocus { kind: 'model', name }` | `PanelFocus` 不变（`chunk-contracts.ts:122-136`）；后续提示词页改为在继承投影条目里确认目标存在后再消费；目标未到时等下一份投影，不丢弃、不提前 `onFocusConsumed`（现有口径 `prompt-model.ts:192-202`；`prompts.tsx:354-365`）。别名 / Agent 跳转继续用名称：`{kind:'alias', name}` 落模型页，`{kind:'agent', name}` 落智能体页（`src/client/ui-core/panel-focus.ts:22-26,58-70`） |
| 读令牌 | 不透明字符串，不是业务身份 | 只用于条件请求与缓存失效；不能当 focus 或草稿键 |

**作用域一致性**：`/state` 与继承读面都绑定页面的当前 cwd（`page.tsx:286-295` 的 handler 绑法），并且 `scope` 来自同一 cwd 解析（`core.ts:179-226`）。迁移后的管理内核应把继承响应的 `scope.projectRoot ?? ''` 作为草稿桶前缀（或至少校验与 `snapshot.scope` 相同才应用写状态）；对过期响应按 `AbortSignal` 丢弃（先例：`src/client/chunks/registry/registry-view-read.ts` 的旧响应丢弃、`model-links.tsx:841-869` 的聚焦读取与 `page.tsx:415-447` 的 reload 取消）。现页草稿键取自 `snapshot.scope`；在合并内核前不要出现「草稿键用 snapshot scope、编辑目标用 lineage scope」的两套来源。

## 4. 写能力与写反馈契约

### 4.1 服务端怎么给

- **可写性只有一份判定**：`readOnly` 由 `isReadOnlyModelEntry(effective)` 得（`src/control/model-entry.ts:19-21`）；写面与投影必须同源。可写时给 `writeTarget: { source, path }`（该 `path` 就是 `setSysPrompt` 的落点，`registry-edit.ts:156-175`）；不可写时省略。`synthesized` 单独给（只有内置隐式条目为 true）。
- **不要让客户端从 `source === 'built-in'`、`path === undefined` 或层栈位置推**。UI 只消费 `readOnly` / `synthesized` / `writeTarget` 与 `onRegistryWrite` 是否接线（后者是纯客户端能力信号：「没有写通道时全部只读」，`chunk-contracts.ts:272-276`；`prompts.tsx:195-196`）。
- **同源实现建议**：在 control 内把「可写目标」做成一个共享 helper（返回可写 `{source, path}` 或 `null`，内部仍是 `isReadOnlyModelEntry` + 生效 `path`），让 `resolveEditFile` 的 `setSysPrompt` 分支与继承投影都调用它；否则将来只读规则改动时两处会漂移。该 helper 属于 control 内部 seam，不必扩公共导出。
- **不要给不可写条目伪造落点**：内置 / 合成行 `path` 缺席，`writeTarget` 缺席；项目层缺席 / 坏层只进响应级 `availability` 与诊断，不生成不存在的项目层目标。`addModel` 的层不可用拒绝留给写面（`registry-edit.ts:145-154`）。

### 4.2 写后草稿清理留在客户端管理内核

服务端 DTO **不含**草稿、脏标记或「保存成功」信号。现有语义必须保留：`draftsAfterWrite` 只在 `changedCount > 0 && reloadError === undefined` 时清键（`prompt-model.ts:178-185`）；写通道一批成功后只做一次快照回读（`src/client/ui-core/registry-writes.ts:63-92,114-133`；`page.tsx:415-461`）。继承读面是另一个只读面，写后若需刷新它，应在快照回读成功后重读继承投影（或用令牌）；不能用「写请求返回 200」直接清草稿。纯函数 `draftClearedBy` / `draftsAfterWrite` 与 `RegistryWriteOutcome` 形状建议原样保留到共享管理内核（`chunk-contracts.ts:188-197`）。

## 5. 预览与编辑的分面

- **读面分离**：`/prompt-preview` 保持 POST、marker + JSON body、真实 `assemble()`、四档降级、副作用声明、不自动重载（`src/dsh/host/wire.ts:130,199-212,252-267`；`src/contract/prompt-preview-route.ts:99-109,265-278,297-335`；ADR-0009）。新增继承读面是 GET 只读、无副作用、无装配；不要给继承投影加 `sideEffects`（它没有副作用，抄预览的声明反而是假事实），也不要把预览 `segments` 合进继承 DTO。
- **状态分离**：客户端保留 `onPreviewRequest`（`chunk-contracts.ts:291-297`）与预览状态机（`PromptPreviewPanelState`、`AbortController`、默认选 agent 不自动请求：`prompts.tsx:270-312`）；后续右栏外侧工具栏继续经它调 `/prompt-preview`。继承投影只需给选中 / 关联事实，不参与预览的分段模型，也不依赖预览是否接线。
- **粒度不同**：预览按 agent（`onPreviewRequest(agentName, signal?)`，`src/contract/prompt-preview-route.ts:332-335`），继承按模型条目；右栏做模型提示词编辑时，预览面板仍选 agent，两个读面不互相派生。现有 `previewAgentNames(props.snapshot.agents)` 继续读 snapshot（`prompts.tsx:275`）。
- **测试围栏**：继承路由进入显式只读集合时，必须证明 `/prompt-preview` 的 marker / content-type / body 围栏没有被放宽（既有回归见 `test/registry-view-route.test.ts:186-237`）。

## 6. 适配 #197 Endpoint 接缝的落点清单

下面把「新增只读读面」放回 #197 定稿后的双面结构里。主面是 RPC，REST 是同一 handler 的薄包装；两面入口形状不同、共享 handler（ADR-0013；`src/control/endpoint.ts:73-115`）。

| 位置 | 需要做什么 | 证据 / 约束 |
| --- | --- | --- |
| control 核心 | 新纯投影 module（消费 `readControlInputs` 的同代快照 / 层 / Agent / 诊断）+ `ControlCore.promptLineage(options)`；**不走 `snapshot()`**（它会 `projectAssemblies`，可能调 assembly，`core.ts:233-260,431-454`），也不读观测 | 同代读取 `readControlInputs`（`core.ts:193-226`）；纯、无 I/O、无时钟、无缓存（先例 `registry-view.ts:1-6`） |
| 宿主无关 handler | `ControlHandler.promptLineage(cwd, call?)`；`endpointCwd` 软归一化；读键 `tokenOf('promptLineage', scope)`；返回 `EndpointRead<PromptLineageView>`；仅 `guard(call)`，不使用 `scanId` / preview | `endpoint.ts:32-36,128-134,137-155,158-185`；`tokenOf` 是弱验证器、不做内容哈希（ADR-0014） |
| 宿主 RPC 连接器 | 新 strict descriptor（参数 `[cwd]`、`cwd` `acceptsUndefined`、`cancellation`、strict result codec）、service 方法、`HostEndpointService` 成员；无新 RemoteError 码（无 agent 查找 / 无 preview 端口） | 描述符 / service / codec 模式：`src/dsh/host/endpoint.ts:264-276,338-477`；现有错误翻译 `:298-329`；测试硬编码九方法列表需更新（`test/endpoint-seam.test.ts:291-342`） |
| REST 薄包装 | `CONTROL_ROUTE_PATHS`、`ROUTES`（GET）、`READ_ONLY_ROUTES`、`RouteName`、dispatch 分支、`handlePromptLineage`；只许 `cwd` 查询（建议与 `registry-view` 一样严格：未知 / 重复参数 400；坏 cwd 软 null）；走 `readResult` 得 `etag` / `If-None-Match` / 304 | `wire.ts:84-135,192-242,269-287`；严格查询先例 `:428-494`；`ui-host` 自动按常量注册，宿主 auth 不改（`ui-host.ts:69-93`） |
| 宿主路由准入 | 不改 | 继承读面只加一条 `/agent-atelier/*` exact 路由；auth 仍按 `connection` 是否存在决策 |
| Client RPC contribution | `ENDPOINT_REMOTE_METHODS` 加 `promptLineage`；descriptor 与宿主逐字段对齐（方法顺序、参数 wire 名、`cwd` 可省略、cancellation、namespace/service/package）；`AgentAtelierRpcNamespace` 加 `promptLineage(cwd?, signal?)` | `src/dsh/client/endpoint-remote.ts:20-103`；对齐测试 `test/control-rpc-surface.test.ts:215-232`；结构检查要求全部方法存在（`:98-103`） |
| Client REST / RPC 适配器 | 两适配器加普通读方法 `promptLineage`；如需条件请求，加 token 读（HTTP `ifNoneMatch` + etag / 304；RPC 不条件请求、返回 fresh + token） | 普通能力模式 `http-client.ts:202-209`，token 模式 `:121-142,207-209`；RPC `:169-189,238-244`；返回 token 类型 `src/control/read-token-port.ts:16-54` |
| Client 可选能力端口 | 新 `PromptLineagePort { promptLineage(options?: ControlClientOptions): Promise<PromptLineageView> }`（或把 token 读扩进 `ReadTokenPort`，见 §8）；不扩冻结 `ControlClient`；适配器返回交叉类型；内存 / HTTP / RPC 实现同一契约；`is*` 结构判定 | 先例 `RegistryViewPort`（`src/control/registry-view-port.ts:12-17`）、`ReadTokenPort`（`src/control/read-token-port.ts:31-54`）、`preview.ts:27-32`；冻结面 `src/control/client.ts:38-49`；内存适配器 `:68-141` |
| chunk / 页面接线 | **不在本图**；后续 UI 票再加 `RegistryViewProps` 可选 `onPromptLineage`、`views.tsx` / `registry-mount.tsx` 透传、`page.tsx` 的 cwd 绑定 handler（照 `registry-view-request.ts`） | 本图 out of scope 客户端 UI；`chunk-contracts` 只加类型与可选 prop 是迁移票的改动（`chunk-contracts.ts:246-298`） |
| DTO 类型归属 | DTO 唯一形状放 control 公共面（`src/control/` 新 module，经 `src/control/index.ts` type-only 导出）；浏览器 chunk 直接 type-only 引用；`chunk-contracts` 不重导出 / 不造镜像 | #191 决定；矩阵 `CHUNK_ENTRIES` 已放行 `src/control/index.ts`（`matrix.mjs:88-95`）；`control` 不可 import assembly（`:120`） |

实现票还要按仓库纪律同步文档：`docs/control/README.md`、`src/control/AGENTS.md`、`docs/dsh/README.md`、`src/dsh/AGENTS.md`、`docs/reference/control.md`、`docs/reference/contract.md`、`docs/reference/dsh.md` 与 `GLOSSARY.md`（新增操作 / 端口 / 路由与词条）。

**读令牌**：读键只含操作名 + `endpointCwd` 归一化后的 `scope`（本面没有额外查询参数），即 `tokenOf('promptLineage', scope)`；跨面同值的前提是 `ui-host` 用同一个 handler 实例给 RPC 与 REST（`ui-host.ts:75-83`；研究稿 `2026-12-21-network-layer-adapters.md` §2.3）。revision 只在成功写（`reportChanged`）与 `invalidate` 推进（`endpoint.ts:155,208-231`），因此成功 `setSysPrompt` 后继承读面令牌变化、失败 / 拒绝写不变；写面本身仍不发令牌。外部文件改动不经 handler 写时 revision 不变，这是现有读面的已知缺口（ADR-0014 / 网络层研究 §6.3），继承读面继承同一限制，不在本票扩大。

**为什么不做客户端推导兜底**：如果宿主没有这个能力（旧部署 / 未挂宿主行），客户端不应从 `snapshot.registryLayers` 自己拼继承栈；那会把层序、赢家、只读与别名回指规则复制回浏览器。参照 `registry.view.unwired` 的做法，缺能力时显示「没接继承读面」或暂留旧页（`src/client/locales/zh.ts:114`；`model-links.tsx:871-873`），而不是造第二事实源。

## 7. 迁移边界与测试分工

### 7.1 服务端先行、后续客户端一次切换

- 本阶段落地：control 投影 + 读面 + 双面接线 + DTO 类型 + 客户端可选端口 / 适配器 / RPC contribution（非 UI）+ 测试。旧 `prompts.tsx` / `prompt-model.ts` 不改；旧页面仍按 `snapshot` 渲染，作为过渡形态（#191 已定「旧 chunk 过渡期暂留本地推导，不得新增规则副本」）。
- 后续 UI 迁移票一次切到继承数据源并改双栏：`PromptsView` / `PromptRegistryView` 经新的 `onPromptLineage` 读取；右栏编辑 + 外侧预览工具栏；草稿 / 写状态收进共享管理内核（04）。不要做「生产双读」（同时用 lineage 与 snapshot 各渲染一遍）；也不要先只换数据源却保留 `buildPromptCards` 的聚合 / 排序 / 只读推理作为「临时兜底」。
- `RegistryViewProps` 的 `snapshot` 暂不删除：提示词页仍用 `snapshot.agents` 生成预览可选 agent（`prompts.tsx:275`），模型关联页与详情 / 表单也仍读 snapshot。等 #179 / #186 / #177 全部完成再评估移除。
- `chunk-contracts` 在服务端阶段可保持不改；迁移票再加 `PromptLineageHandler` 与 `RegistryViewProps.onPromptLineage?`（加性、可选），handler 形状建议 `(signal?: AbortSignal) => Promise<PromptLineageView>`，cwd 由主壳按当前工作空间绑定（与 `registryViewHandlerOf` 同模式）。DTO 只 type-only 引用，不重导出。

### 7.2 客户端保留什么、删什么

**保留（纯展示 / 客户端状态）**：
- i18n 展示词与按钮读屏名（`registryLayerLabel`、`promptActionLabel`，`prompts.tsx:204,234-249`；`prompt-model.ts:210-218`）；
- 布局、样式、`ListPane`、标签 tone、路径组件、卡片 / 双栏样式；空态文案；预览面板与预览状态机；
- 草稿桶 `promptDraftKey`、`promptScopeKeyOf`、`promptTextOf`、`isPromptDirty`、`draftsAfterEdit` / `draftsAfterRevert` / `draftsAfterWrite`（连同 `draftClearedBy` 的回读规则，`prompt-model.ts:63-70,118-185`）；
- 页面写反馈一次（`WriteFeedback` 页面级一处，`prompts.tsx:148-149,344-352`）；高亮滚动与退场定时器（`:306-312,354-365`）；
- 视图接线与 `onRegistryWrite` 缺失即只读的客户端能力信号。

**删除 / 替换（域规则搬服务端）**：
- `buildPromptCards` 的模型遍历 / 名称去重 / 别名聚合 / `isReadOnlyModelEntry` 推导 / 来源与路径取数 / 排序（`prompt-model.ts:73-110`）；`PromptCard` 作为 DTO 镜像的字段集应缩成纯展示模型或直接渲染 DTO；
- `promptsEmptyOf` 从 `snapshot.models` 判空（`:113-115`）改为继承投影条目 / 可用性事实；
- `promptFocusTarget` 从 `snapshot.models` 查目标（`:196-202`）改为继承投影条目（仍需等读面到达再消费）；
- chunk 对 `isReadOnlyModelEntry` 的直接调用与 `formatRoute` 用于身份 / 排序的用法；路线展示格式化可保留为纯显示 helper，但身份与比较用结构化 `route`（#191 禁拼接键）；
- `canEditPrompt` / `setSysPromptEditOf` 在迁移票中先保留到统一变更集接缝可用（它们属于写编辑构造；#177 之后计划 / 拒绝规则归服务端，客户端不再拼 `setSysPrompt`）。在迁移完成前后，**可写性判定以 DTO 的 `readOnly` / `writeTarget` 为准**，不要另写规则。

### 7.3 测试分工

**服务端（本图实现票）锁住**：
1. 继承投影纯测试：工作区 → 用户 → 内置 / 合成的层序、赢家（按生效 `source`）与被覆盖声明、各层原始 `sysPrompt` 与生效值、同名不同路线、内置 / 合成 / 无 `path` 条目只读且无 `writeTarget`、可写条目的 `writeTarget` 与现有 `setSysPrompt` 写面落点一致、关联别名 / fan-in / 触达与 `RegistryView` 模型行同值同序。
2. 空态 / 作用域 / 诊断：无项目根（project 空间 / 层不可用）、缺层文件 / 空层、整层弃用（`dropped` + 诊断键）、`cwd` 软边界与 `scope` 回显、稳定排序与键（层行键含 source + name，不含下标）。
3. 读面与接缝：REST GET 免 marker / body、只读不写盘、非 GET 405、严格查询校验；`EndpointRead` 跨 REST / RPC 同值 token、`If-None-Match` 304、成功写后令牌变化、失败 / 拒绝写不变；Endpoint 双面 method / descriptor / contribution 对齐（方法从 9 变 10 的清单更新）；不调用 preview / assembly（注入 preview 端口 spy 或使用无 assembly 的 core，断言未触达）。
4. 回归：`/prompt-preview` 既有契约与围栏不变（仍 POST、marker / content-type / body 校验、降级档、sideEffects）；`/state`、`/chain`、旧写路由行为不变；适配器契约套件覆盖 memory / HTTP / RPC 的 `promptLineage`（含 abort）以及 token 读。

**客户端迁移票验收**：
1. 双栏只消费继承 DTO（无 `buildPromptCards` 的模型 / 别名 / 只读推导；可加静态 / 源码断言防止规则回流）；左栏稳定排序、层栈、赢家 / 被覆盖标记、可用 / 只读标签；右栏生效 `sysPrompt`、各层原文、路线、别名 / 触达跳转、可写 / 不可写状态。
2. focus / 高亮：仅当继承投影已有模型目标时消费并调用 `onFocusConsumed`，未到时等待；滚动 / 高亮定时器仍只在卸载清理、不随焦点清空退场（现有 AST 断言 `test/registry-prompts-page.test.ts:393-412` 的口径保留）。
3. 草稿 / 脏 / 写反馈：范围（projectRoot）+ 模型名分桶；切范围不误命中原草稿、切回可取回；写后仅在回读成功且 `changedCount > 0` 清草稿；页面级反馈只出现一次；只读 / 无写通道时保存禁用并说明。
4. 未接线 / 空态 / 错误态：无 `onPromptLineage` 的「未接线」状态、空模型 / 无项目层 / 坏层诊断的展示；预览仍按需触发、不自动加载；`/prompt-preview` 面板不受继承读面错误影响。
5. 展示辅助（i18n、标签、CSS、布局）留在客户端；旧快照卡片测试按迁移后的 UI 重写，不把服务端规则断言留在客户端测试里。

## 8. 与地图既有口径的衔接与待裁决项

1. **地图「新增 GET /agent-atelier/prompt-lineage」与 ADR-0013「RPC 主面」的措辞张力**：地图 #179 与规格 #176 写的是新增 GET 读路由；#197 收口后的已定接缝要求同一 handler 双面（RPC 主面 + REST 薄包装；ADR-0013）。本稿建议实现时把它落成第 10 个 `ControlHandler` 方法 `promptLineage`：RPC strict descriptor / service / 手写 Client contribution + REST GET `/agent-atelier/prompt-lineage`（同一 handler、同一 token）。这不是改变产品口径，但地图的验收项与「路由清单九个」的既有文字需要补记为双面（测试里的九方法 / 九路由硬编码要随之更新）。请维护者确认按此补记地图 Decisions / 验收，而不是只做 REST。
2. **客户端端口 / 适配器是否算本图交付**：本稿建议服务端先行票包含 DTO + 读面 + 双面接线 + 可选能力端口 / 适配器 / RPC contribution（不含 chunk UI），因为 RPC contribution 与宿主 descriptor 的对齐本来就要一起改，否则 RPC 面不可用且对齐测试挂；`RegistryViewProps` / 页面 / chunk 接线留给 UI 迁移票。若维护者认为 `src/control/*-client.ts` 的改也属于客户端迁移票，则至少在本图冻结端口与 DTO 类型，并给后续票明确接口。
3. **DTO 粗细**：建议一次给到目标双栏消费形状（§2 全部机器事实），避免 UI 落地前再改契约；`folded` / `effectiveDisabledBy` / `hasIssues` / `group` 等来自共享关系核心的附加事实是否本期就带，交维护者定（最少必需集是 §2.2 表格；附加事实只能复用关系核心，不得另算）。不建议带 `healthObservation` / 逐项健康；若右栏以后要显示健康，作为加性字段另票。
4. **关联事实的字段形状与排序**：复用 `AliasDefinition[]` / `ReachAgent[]`（与 `ModelRow` 同形状，最省映射）还是只给名称数组？若只给名称，别名 / fan-in 的排序与去重必须服务端唯一给出；现有提示词卡片按 zh-CN 排别名、关系投影按合并别名顺序，迁移时要选一处权威，不要让服务端与客户端各排一次。
5. **查询串严格度**：`prompt-lineage` 只接受 `cwd`；建议照 `registry-view` 的严格读者（未知 / 重复参数 400、非字符串 cwd 400、坏路径软 null），而不是照 `/state` 忽略多余参数。若维护者要 `/state` 同宽，需明示。
6. **`ReadTokenPort` 的扩法**：把 `readPromptLineage` 加进现有 `ReadTokenPort`（并改 `isReadTokenCapable`）还是新增独立读令牌端口？前者与既有「读面都带 token」一致但会改变 `isReadTokenCapable` 的判定范围；后者不改旧判定但要新增类型。普通读能力端口 `PromptLineagePort` 无论如何都按 `RegistryViewPort` 的交叉类型模式加，不扩冻结 `ControlClient`。
7. **替换后的 `sysPrompt` 是否展示**：继承投影给原始 `sysPrompt`，不展示 `{{provider}}` / `{{model}}` 替换后的文本；若产品需要在右栏看到装配后的渲染，归 `/prompt-preview`（或后续一个由 assembly 拥有的纯投影），不要在 control 里复制替换规则。
8. **客户端过渡策略**：服务端上线后旧页面继续按 snapshot 渲染属过渡；迁移票是否保留旧页面作为无继承读面时的回退，还是直接显示「未接线」/ 只读态，需 UI 票与维护者确认。本稿建议不要造客户端继承回退。

## 9. 核验说明

- 使用 `lsp_symbols` 查看 `src/client/chunks/registry/prompt-model.ts` 的符号与位置（`buildPromptCards` / `draftsAfterWrite` / `promptFocusTarget` 等），并用 `lsp_diagnostics` 检查 `src/client/chunks/registry/prompts.tsx`（空，`source=cache`，按仓库规则不当作已干净）；随后用 `read` / `grep` 核对全部引用行与范围。
- `.vendor/deepseek-harness` 宿主源码、Markdown 文档与 `scripts/checklist/matrix.mjs` 不在 LSP 索引覆盖内，使用 `read` / `grep` 回退；宿主装配瀑布的行为核对自 `.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:686-818`。
- 本稿只做研究，未修改 `src/` / `test/`，也未运行 `pnpm run check`（没有代码改动）；`docs/research/` 为冻结快照，按 `docs/README.md:168-170` 不逐篇登记、不参与链接 / 锚点扫描。
