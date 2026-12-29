# Control 核心接口参考

状态：**现行专题（2026-12-17）**。本页是「核心 API reference」的首篇样板：以 `ControlSnapshot` 为第一条例题示范写法，条目模板见 [docs/README.md](../README.md) 的「reference 条目模板」。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。

> 权威顺序：类型与字段形状以 control 各领域类型模块（`src/control/document/types.ts`、`src/control/client-contract/read-contract.ts`、`src/control/client-contract/call-contract.ts`、`src/control/client-contract/query.ts`、`src/control/write-kernel/write-contract.ts`、`src/control/write-kernel/registry-edit-contract.ts`、`src/control/model-group/group-operation.ts`、`src/control/model-group/group-write-contract.ts`、`src/control/client-contract/group-selection-frames.ts`）与 [src/contract/types.ts](../../src/contract/types.ts) 为准；模型落点 / 只读谓词与组键校验纯叶子以 `src/catalog/model-entry.ts` / `src/catalog/group-key.ts` 为准；范围语义以 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 为准；诊断跨 wire 约定以 [ADR-0010](../adr/0010-diagnostic-wire-keys.md) 为准；文档组织约定见 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)。
>
> W4 终态（#308 / #309 / #310）：control 根目录只保留 18 个白名单责任文件，组态 / 组读取 / 组写 / 策略管理、文档内容、统一写内核与浏览器安全客户端模块分别收进 `src/control/model-group/`、`src/control/policy-management/`、`src/control/document/`、`src/control/write-kernel/`、`src/control/client-contract/` 五个二级子包；旧平铺组 / 策略文件与转发壳全部删除，模型组另设纯读窄入口 `src/control/model-group/read.ts`，传输流帧与定序常量在 `src/control/client-contract/group-selection-frames.ts`。

## ControlSnapshot

### 1. 一句话职责

`ControlSnapshot` 是设置面板首屏的只读聚合投影：同一扫描范围下的 agents、合并后的 models / aliases 与其原始层投影、归一化 findings、逐 agent 的 assembly 计划，以及这次读取实际生效的 `scope`。它只描述读面，不携带编辑、写回或 UI 状态；`/state` 已缩为 `{cwd, scope}`，HTTP/RPC 的 `snapshot()` 从新读资源与投影端点组合出该形状（不再经 `/state` 传输完整快照，也不把 agent 正文放进聚合）。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-contract.ts`（`ControlSnapshot`、`SnapshotAgent`、`ControlScope`、`ControlFinding`、`ControlFindingBase`、`AgentScanFinding`、`RegistryLayerFinding`、`CrossLayerFinding`）；经 `src/control/index.ts`（域公共入口）导出，`ControlSnapshot` 也经 `src/index.ts`（bundle 兼容入口）导出。`SnapshotAgent` 是不带必需 `body` 的 agent 元数据（memory 快照仍可携带 `body`；HTTP/RPC 组合不携带）。
- **宿主生产**：`ControlCore.snapshot()`（接口定义在 `src/control/core.ts`，实现由 `createControlCore` 返回）；`ControlDependencies` 在同一文件。
- **客户端消费**：`ControlClient.snapshot()`（`src/control/client-contract/call-contract.ts`），三个适配器：内存版 `createMemoryControlClient`（`src/control/client.ts`）、HTTP 版 `createHttpControlClient`（`src/control/client-contract/http-client.ts`）与 RPC 版 `createRpcControlClient`（`src/control/client-contract/rpc-client.ts`）。调用选项是 `ControlClientOptions`（`cwd?`、`signal?`）。
- **wire 入口**：`GET /agent-atelier/state?cwd=…` 只返回 `{cwd, scope}` 与内容清单 `ETag`（不再返回 snapshot）；HTTP/RPC 的 legacy `snapshot()` 组合 `GET /state`、`/agents`、`/models`、`/aliases`、`/findings`、`/assemblies`、`/registry-layers`、`/prompt-lineage`（RPC 对应方法；`src/control/client-contract/legacy-snapshot.ts` 的 `composeControlSnapshot`，仅 legacy `snapshot()` 与兼容测试导入）。路由由 `dispatchControlRequest`（`src/dsh/host/wire.ts`）处理并经 `src/dsh/host/ui-host.ts` 注册；路径清单常量 `CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` 在同文件。
- **数据来源**：agent 列表与诊断来自 `AgentRegistry`，模型/别名合并、层投影与诊断来自 `AliasRegistry`（catalog 域，入口 `src/catalog/index.ts`）；跨层 findings 由 `inspectAliasRegistry`（`src/catalog/alias-registry.ts`）计算。

### 3. 行为契约

生产入口 `ControlCore.snapshot()` 的输入只有可选的 `cwd`，输出总是带值的 `ControlSnapshot`：

| 字段 | 有值 / 缺省语义 |
| --- | --- |
| `agents` | 当前范围下 agent registry 列出的元数据列表（含用户层与随包层，项目层按 `scope` 决定是否参与）；类型为 `SnapshotAgent`，HTTP/RPC 组合不含 `body`，内存 core 快照仍带正文。 |
| `models` | 合并后的生效模型：**每个名字一条**，按层优先级从高到低，第一个声明该名字的层胜出。 |
| `aliases` | 合并后的生效别名：与 `models` 同一合并顺序；内置指针始终排最后。 |
| `registryLayers` | 合并背后的原始层投影：每个 `registry.yaml` 层自己的声明，高优先级层在前；**不重新合并**。 |
| `agentDiagnostics` / `aliasDiagnostics` | 两类扫描的原始诊断列表，保留给按类别消费的调用方；它们也是 `findings` 前两段的来源。 |
| `findings` | 归一化后的单一列表，按顺序拼接三段：`agentDiagnostics` → `origin: 'agent-scan'`（携带 `diagnostic`）；`aliasDiagnostics` → `origin: 'registry-layer'`（携带 `diagnostic`）；`inspectAliasRegistry(aliasSnapshot, agents)` → `origin: 'cross-layer'`（携带 `finding`）。消费方只渲染这一份，不自行重合并三个族。 |
| `assemblies` | 按 `agentName` 键的 `AssemblyPlan` 投影。**缺 key = 该 agent 不可组装**（链不可解析，含宿主 allowlist 拒绝导致链耗尽），或整个 assembly 服务未挂载（此时为空映射 `{}`）；绝不编造计划。每个计划走与 `composeSession` 相同的链解析路径再调 `assembly.plan(session)`，所以面板计划与 summon 计划不会分叉。 |
| `scope` | `ControlScope`，**始终有值**：`cwd` 是请求并生效的扫描起点（经宿主默认后），`null` 表示 user-global；`projectRoot` 是 registry 实际解析到的项目根（`findProjectRoot` 向上找 `.git` 标记并核对请求目录存在），`null` 表示本次未扫描项目层（user-global，或请求目录已消失）。 |

`cwd` 与 `scope` 的解析规则：

- `options.cwd === null`：显式要求 user-global，不扫描项目层；`scope = { cwd: null, projectRoot: null }`。
- `options.cwd === undefined`：回退宿主默认 `resolveProjectRoot?.()`；宿主默认也缺失时等同 user-global（`cwd: null`）。
- `options.cwd` 为字符串（或宿主默认给出目录）：先由注入的 `resolveProjectRootFor` 对请求目录向上解析并核对目录存在（与 registry 共用 `findProjectRoot`），解析结果同时驱动 registry 读面与写面；返回 `undefined` 时 `projectRoot` 报 `null`，同代读面与写面都只走用户层（`scope.cwd` 仍如实回显请求目录）；未注入 `resolveProjectRootFor` 时把请求目录本身报为 `projectRoot`。

客户端与 wire 的行为：

- **内存适配器**：`cwd` 取「调用参数 → 构造选项 → `null`（user-global）」的第一个已定义值；调用前检查 `signal`，已取消则抛 `AbortError`；`snapshot()` 直接返回 core 快照（含正文）。
- **HTTP / RPC 适配器**：冻结的七个 `ControlClient` 成员位于各自显式隔离的外层兼容模块（`src/control/client-contract/http-legacy.ts` / `rpc-legacy.ts`），legacy 路由、响应与错误映射不变，新能力路径不调用这些成员；legacy `snapshot()` 先用 `GET state`（RPC `snapshot`）取 `{cwd, scope}`，再并读 `/agents`、`/models`、`/aliases`、`/findings`、`/assemblies`、`/registry-layers`、`/prompt-lineage`（对应 RPC 方法），经 `legacy-snapshot.ts` 的 `composeControlSnapshot` 组合；不计算摘要、不组装 entry。仅当调用参数或构造选项给出了 `cwd` 才附加 `?cwd=` 查询参数。
- **wire 路由**：`GET /agent-atelier/state` 是只读路由，**不要求** mutation marker 头与 `content-type`；成功返回 `{ cwd, scope }` 与带引号的内容清单 `ETag`，响应不含 `scanId` / `snapshot`；`scanId` 只保留在旧 `/invalidate`、旧 `/prompt-preview` 与规范 `.../prompt-previews` 的预览响应。查询参数 `cwd` 重复出现为协议错误（400）；空串、超过上限长度、含 NUL、非绝对路径按 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 降级为 `null`（user-global），不让请求失败（`POST` 路由里非字符串 `cwd` 才按协议错误 400 处理）。
- **宿主挂载**：`src/dsh/host/ui-host.ts` 注册精确路由并声明宿主 WebServer `auth` 准入（有 `connection` 服务时 `required`、完全缺席时 `anonymous`；handler 接收宿主传入的 Peer）；`webServer` 或 `agentControl` 服务缺席时只记一条 warn，不挂路由、不使插件激活失败。

### 4. 不变量与状态 / 生命周期

- **同一范围、同一代读取**：一次 `snapshot()` 在解析出的同一项目根（无项目根即 user-global）下并行读取 agent 列表、别名合并快照、层投影与两类诊断；合并列表与 `registryLayers` 来自同一份 memoised 加载，不能对「某层声明了什么」互相矛盾。
- **不重合并**：消费方不得从 `registryLayers` 自行推导合并结果或遮蔽关系之外的模型/别名列表；合并顺序的唯一实现归 catalog。
- **缺 key 不是错误**：`assemblies` 缺 key 是「不可用」的数据化答案；消费方不得用默认计划或回退链补齐。
- **`scope` 不缺席、不说谎**：`scope` 永远存在，消费方无需发明回退；`cwd`（要求的东西）与 `projectRoot`（实际扫到的东西）必须分开报告，目录消失时不得编造项目根，读面层事实也不得出现未扫描的项目层。
- **快照是某一刻的冻结读**：没有文件 watcher；`createControlCore` 的快照读依赖 registry 按作用域 key（解析后的 projectRoot 或用户全局 `''`）的 memoise。`ControlCore.invalidate()` 无参全清两个 registry 的 lazy memo 与 digestStates（provider 变更 / HMR / 旧 `/invalidate` / 测试夹具）；`invalidate({ cwd })` 与客户端 `invalidate(options?)` 按软边界只清解析后的作用域 key（HTTP 发 `DELETE /cache?cwd=…`，用户全局不带 cwd；RPC 传 `invalidate(cwd?, signal?)`；内存委托 core），下一次读取重新扫描；UI 手动刷新路径是「作用域 invalidate → 重读 `/state` → 当前页签清单」（UI 不再调用 `snapshot()`），切换工作空间只校验新 cwd 的 `/state` 后读当前页签清单、不发 `DELETE /cache`，写后依赖服务端按实际受影响作用域级联失效。作用域失效与全清入口只清缓存，不推进任何令牌。
- **只读视图**：`ControlSnapshot` 不携带字符偏移、编辑器范围或写回意图；编辑走 `DocumentEdit` / `WritePlan` / `WriteReport` 一路。

### 5. 错误与失败语义

- **core 不返回错误 Union**：`ControlCore.snapshot()` 的返回类型就是 `ControlSnapshot`。依赖的 registry 读取失败时 Promise reject；宿主 wire 把未分类异常映射为 `500 internal`，abort 映射为 `499 aborted`。
- **assembly 服务缺席不是失败**：`ControlDependencies.resolveAssembly` 缺席或返回 `undefined` 时，`assemblies` 为 `{}`，本次快照仍成功。
- **只吞链耗尽**：投影 assembly 时只有 `ChainExhaustedError` 被转成「省略该 key」；其它错误原样重新抛出，使整次快照 reject，不把缺陷伪装为不可用。
- **客户端错误**：
  - 内存适配器在调用前 `throwIfAborted`；HTTP 适配器在请求前、`fetch` 结束后、读取响应体后都检查 `signal`，已取消统一抛 `name === 'AbortError'` 的错误（`abortError()`）。
  - HTTP 非 2xx：抛 `ControlClientError`，带 `status`、`code`、`message`，可选 `rejections` / `report`；`code` 优先取响应体 `error.code`，缺失时按状态码默认（400 `invalid-request`、401 `unauthorized`、403 `forbidden`、404 `not-found`、409 `conflict`、413 `payload-too-large`、415 `unsupported-media-type`、499 `aborted`，其余 `internal`）。
  - HTTP 2xx 但响应体不是合法 JSON 或不是对象：抛 `ControlClientError`（`code: 'internal'`，状态取响应状态）；组合快照所需响应缺少 `cwd` / `scope` / 集合字段：抛 `ControlClientError`（`500`，`code: 'internal'`）。
- **wire 失败**：未知路径 404 `not-found`、方法不符 405 `method-not-allowed`（带 `Allow` 头）、`cwd` 参数重复 400 `invalid-request`；abort 为 499 `aborted`；其它抛出为 500 `internal`。请求被宿主 WebServer 路由准入拒绝时由宿主层在进 dispatcher 之前返回对应 401/403/503，不进入本快照语义。

### 6. 扩展点

- `ControlDependencies.resolveProjectRootFor`：宿主注入的「请求目录 → 项目根」向上查找并核对目录存在，必须与 registry 实际扫描使用同一规则（宿主直接委托 `findProjectRoot`）；缺席时退回「请求目录即项目根」。
- `ControlDependencies.resolveProjectRoot`：宿主默认工作空间，按调用时读取；返回 `undefined` 表示只有用户层。
- `ControlDependencies.resolveAssembly`：按**读时**解析 assembly 服务（服务可能晚于本行挂载）；只提供 `plan(session)` 投影，不允许另起第二条规划路径。
- `AgentRegistry` / `AliasRegistry`：数据与合并规则的上游来源；新增快照字段须先在 `src/control/client-contract/read-contract.ts` / contract 落类型，再同步 wire 与两个客户端适配器，wire 只做信封校验与序列化、不重写领域规则。

### 7. 示例或测试指针

- 消费示例：`src/client/features/use-advisor-data.ts` / `advisor.tsx`（展开时并行读四项诊断，按 `findings.origin` 分组；`assemblies[selectedAgent]` 缺 key 渲染为不可用）；`src/client/chunks/list/rows.ts` 的 `deriveRows`（消费 `/agents` 集合的 `AgentResource[]` 与 `diagnostics`）；`src/client/features/use-workspace-reload.ts` / `use-agents-workspace.ts`（手动刷新按当前 cwd 作用域 invalidate → `/state` → 当前页签清单，切换空间先校验新 cwd 的 `/state` 再读新作用域、不删缓存，失败回退选择器）。
- 测试：`test/control-core.test.ts`（合并顺序、`findings` 归一化、`cwd: null` 省略 workspace 层、invalidate 后重扫）；`test/control-scope.test.ts`（宿主默认、显式 cwd、子目录向上找根、`cwd: null`、目录消失与祖先 `.git` 无项目层、子目录写层 / 落盘、三读面 scope 与层事实一致）；`test/control-assemblies.test.ts`（可解析 agent 有 key、无服务为 `{}`、策略拒绝省略 key、计划与 `composeSession` / `assembly.plan` 一致）；`test/control-client.test.ts` 与 `test/host-wiring.test.ts`（适配器契约、wire 与挂载行为）。

### 8. 相关链接

- 概念：[组装与提示词 · 组合会话](../learn/composition.md#组合会话)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [assembly README](../assembly/README.md)、[client README](../client/README.md)、[dsh README](../dsh/README.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## errorMessage

### 1. 一句话职责

把一个任意 thrown value 折成单行可读 message，供结果行、拒绝行与 wire 错误映射复用；它不负责错误分类、堆栈收集或文案本地化。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`，经窄子入口 `src/control/client-contract/client-errors.ts` 与域公共入口 `src/control/index.ts` 导出；不进入 `src/index.ts` bundle 兼容入口。
 - **调用方**：`src/control/write-kernel/writes.ts`（commit / 写结果行）、`src/control/write-kernel/resource-writes.ts`（读集错误）、`src/control/legacy-writes.ts`（`planDirtyEdits` 的拒绝行）、`src/dsh/host/wire.ts`（500 错误体）。
- **同类错误工具**：`composeError`、`reportOrThrow` 同文件；模块整体 browser-safe，不 import `node:*`。

### 3. 行为契约

- 输入是 `unknown`：`Error` 实例取 `.message`；其它值走 `String(value)`（字符串原样、数字/布尔转字符串、`undefined` 得 `"undefined"`）。
- 返回值不裁剪换行、不加前缀、不做转义——调用方负责把它当作一行展示。
- 典型落点：`WriteResult` / `WriteRejection` 的 `message`、`ControlClientError` 构造时传入的 message、wire 500 错误体的 `error.message`。

### 4. 不变量与状态 / 生命周期

- 纯函数：无状态、无 I/O、不读 locale 或调用选项；相同输入恒相同输出。
- 不做分类：同一种 message 不会因为来自 abort、领域错误还是 `throwIfAborted` 而改变形态；判类由 `isAbortError`、`instanceof` / `composeError` 负责。

### 5. 错误与失败语义

- 自身没有失败分支，也不会把 abort 吞成数据；`Error` 的子类与跨适配器错误都只读取 `message`。
- 不捕获 / 不包装异常；需要 wire 形状错误时由调用方选择 `composeError` 或 `ControlClientError`。

### 6. 扩展点

- 无注入点。新增错误类型继承 `Error` 即自动适用；不要在这里做键化翻译或截断（翻译在渲染点 `diagnosticText`，键化载荷走 `DiagnosticWire`）。
- 若将来需要多行 / 结构化错误，应新增独立格式化函数，而不是改变本函数的单行契约。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（abort message 断言）、`test/control-core.test.ts`（写拒绝 / 失败行 message）、`test/registry-writes.test.ts`、`test/host-wiring.test.ts`（wire 错误体）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## RegistryEdit

### 1. 一句话职责

`registry.yaml` 调优操作的领域数据 Union：描述「改哪个条目、改成什么」，并规定这次编辑应落在哪一层文件；它不是 registry 文件文本，也不是写回结果。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/registry-edit-contract.ts`（`RegistryEdit`、`RegistryEditBase`、`ModelRegistryEditBase`、`AliasRegistryEditBase`、`RegistryAddEditBase` 与八个具名变体接口）；经 `src/control/index.ts` 导出，`RegistryEdit` 也经 `src/index.ts`（bundle 兼容入口）导出。
 - **执行入口**：统一写内核（`src/control/write-kernel/resource-writes.ts` 与 `src/control/write-kernel/registry-edit.ts` 的纯虚拟状态规划）按单实体资源 adapter 组织；旧兼容 `ControlCore.applyRegistryEdit()`（`src/control/core.ts`）+ `ControlClient.applyRegistryEdit()` + wire `POST /agent-atelier/registry` 委托同一内核并投影回单行 `WriteReport`（旧响应形状与状态语义不回退）；模型 / 别名资源分别只收 `setSysPrompt` / `setModelGroup` / `setAvailable` / `addModel` / `deleteModel` 与 `remapAlias` / `addAlias` / `deleteAlias`。
 - **关联形状**：结果为单行 `WriteReport`（旧）或资源写报告；层解析依赖 `AliasRegistry` 与 `aliasRegistryLayers`（catalog 域）。

### 3. 行为契约

八个 `kind`，每种子段都是只读数据：

| kind | 字段 | 落点与语义 |
| --- | --- | --- |
| `setAvailable` | `modelName`、`available` | 解析生效 model 定义，写它声明所在的层文件；`available` 写成布尔字面量。 |
| `setSysPrompt` | `modelName`、`sysPrompt` | 同上；`sysPrompt` 为 `''` 或 `undefined` 时删除该行，非空时按标量序列化写入。 |
| `setModelGroup` | `modelName`、`modelGroup` | 同上；`modelGroup` 为 `''` 或 `undefined` 时删除该行（字段不存在时零写 `unchanged`），非空时按标量序列化照字面写入（含等于条目自身 `modelName`）；非清空值复用 `groupKeyProblem`（≤4096 且无 NUL），无效拒绝 `invalid-group-key` + `diagnostic.write.invalidGroupKey`（params `group` / `reason`）；只写生效声明层，不碰组态 / `available` / 管理归属。 |
 | `remapAlias` | `alias`、`target` | 在生效 alias 所在文件把该条目整块替换为单元素列表 `[target]`（含块序列旧值一并替换）；`target` 非空且必须是 registry 已知 model（未知目标拒绝 `invalid-edit` / `aliasTargetUnknown`，同 `addAlias`）。 |
| `deleteAlias` | `alias` | 在生效 alias 所在文件删除整个条目块。 |
| `deleteModel` | `modelName` | 在生效 model 所在文件删除整个条目块。 |
| `addAlias` | `alias`、`target`、`source: AliasRegistryLayerSource` | 按 `source` 从 `aliasRegistryLayers(projectRoot, dshHome)` 取层文件；要求 `target` 非空且是 registry 已知 model，别名不重名。 |
| `addModel` | `modelName`、`provider`、`model`、`sysPrompt?`、`modelGroup?`、`available?`、`source: AliasRegistryLayerSource` | 同上取显式层；`provider` / `model` 非空；`sysPrompt` 非空才写行；`modelGroup` 非空才写行（空串不写，非空值走同一组键校验）；`available` 缺省表示可用，只有显式 `false` 才写 `available: false` 行。 |

- `RegistryEdit` 是命名判别联合：共享基面 `RegistryEditBase`（`kind`）加字面量判别字段；`ModelRegistryEditBase` / `AliasRegistryEditBase` / `RegistryAddEditBase` 分别收拢公共字段，八个变体接口（`SetAvailableRegistryEdit`、`SetSysPromptRegistryEdit`、`SetModelGroupRegistryEdit`、`RemapAliasRegistryEdit`、`DeleteAliasRegistryEdit`、`DeleteModelRegistryEdit`、`AddAliasRegistryEdit`、`AddModelRegistryEdit`）不重复形状；`add*` 的 `source` 是 contract 派生的 `AliasRegistryLayerSource`（唯一权威 `ALIAS_REGISTRY_LAYER_SOURCES`）。
 - 资源内多笔编辑按输入顺序在虚拟层状态逐笔求值（复用 `readRegistryLayer` 行级手术与整层校验）：先查虚拟层声明、首层胜出，内置 / 未改层的快照回退只在未编辑层生效；被拒编辑只回滚自己、后续编辑继续求值；同一资源落在同一文件的已接受编辑合并为唯一 `WritePlanEntry` 一次原子写。
 - `add*` 条目名受保留名（`dsh-default`）与 `KEY_NAME_RE` 约束；`remapAlias` / `addAlias` 的目标校验同源；`add*` 目标层缺失（例如 `cwd: null` 或目录不存在没有项目根却选 `project-dsh`）被拒为 `invalid-edit`（`layerUnavailable`）；落点使用与读面相同的走查后项目根（子目录 cwd 落到项目根层，不在不存在路径建目录 / 写文件）。
 - 资源内核计划产出 `base`；`applyResourcePlan` 在单写临界区重读重计划，带 `base` 不符时先回 `stale-plan`（零写无 report），任一计划拒绝零写。终态与 base 字节相同的文件不重写，只报 `unchanged: true`。旧 `/registry` 不带 base 按当前盘面重新计划并投影回 legacy 单行报告（无 `unchanged` / `editIndices`）。

### 4. 不变量与状态 / 生命周期

 - 资源内多笔编辑最终合并落在声明所在层（典型单文件）；不跨文件事务、不回滚已写文件。
 - 层文件「整层编辑或整层拒绝」：splice 前用 `readRegistryLayer` 校验当前层（坏层直接拒绝），splice 后再校验一次，最后经共享原子写 `atomicWriteFile` 写回；目标层文件不存在时 `add*` 可按 baseText `''` 创建。
- 只改目标行 / 条目块；注释、未知键与兄弟条目原样保留；`add*` 自动补齐缺失 section 并把内联空 `aliases: {}` / `models: {}` 规范化为 `aliases:` / `models:`。
- 任一成功写后由 core 按实际受影响作用域级联失效（项目层写只清该 projectRoot；用户层 / 跨层 / 无法判定清用户全局 `''` + 全部 projectRoot key）进入新代，并按 #256 规则做一次权威写后摘要读取/重算（仍用写请求作用域）；被拒绝的编辑不改动文件。

### 5. 错误与失败语义

 - 计划拒绝数据化：`not-found`（`entryMissing`）、`read-only`（`notUserEditable`，与 `isReadOnlyModelEntry` 同源）、`invalid-group-key`（`diagnostic.write.invalidGroupKey`，params `group` / `reason`；`setModelGroup` 非清空值与 `addModel.modelGroup` 复用的组键校验）、`invalid-edit`（保留名 / 非法名、空或未知 target、缺 provider/model、层不可用、section / 条目缺失、重名、splice 失败）、`invalid-content`（当前层解析失败或 splice 结果非法）、`io-error`（读 / 写失败）；在不允许的编辑 kind / 身份失配 / 未知资源（无 add 创建）/ 超 `MAX_EDITS` 时由资源 reader 抛 `InvalidWriteRequestError`（400 `invalid-request`），不产生拒绝。
 - 在确定文件前被拒时拒绝 / 失败行 `file` 为 `undefined`；已解析目标文件时拒绝带 `file`，旧 `/plan` legacy 投影不输出该字段；旧 `/registry` 报告行保留既有 `file` 语义并只映射 404 / 409 / 500，绝不暴露 400 `edit-rejected`。
 - 结构化拒绝附 `messageKey` / `params`（`invalid-content` 的解析拼接文案不键化）。
 - 客户端经 `reportOrThrow` 按唯一 `foldWriteReport` 把失败行转为 `ControlClientError`（409 conflict / read-only、404 not-found，其余 500）；wire 与 RPC 边界使用同一折叠并保留 `report`。

### 6. 扩展点

- 新增 `kind` 需同步四处：`src/control/write-kernel/registry-edit-contract.ts` 的联合、`src/control/write-kernel/registry-edit.ts` 的 splice 分支、`src/dsh/host/wire.ts` 按 `kind` 键控的 reader 表（缺 reader 会编译失败），以及模型资源允许表 `src/control/write-kernel/resource-writes.ts` 的 `RESOURCE_EDIT_KINDS` 与提示词摘要枚举 `src/control/write-kernel/write-digests.ts` 的 `PROMPT_AFFECTING_EDIT_KINDS`（`resourceDigestTargets` 复用 `registryEditDigestTargets` 单一来源）。
- 新诊断文案需加 `DiagnosticKey` 闭集与 i18n 字典条目。
- 不要绕过 `aliasRegistryLayers` 直接拼层文件路径；层优先级只由 catalog 决定。

### 7. 示例或测试指针

 - 调用方：`src/client/ui-core/registry-writes.ts`（经 HTTP client 发编辑）、`src/dsh/host/wire.ts`、资源写内核（`#261` 的对外写面接线）。
 - 测试：`test/control-core.test.ts`（各 kind、只读、坏层、not-found、层选择）、`test/control-resource-writes.test.ts`（虚拟状态多笔合并、`remapAlias` 未知目标、资源计划码与 base / unchanged）、`test/registry-writes.test.ts`（八种编辑经 registry route、abort 与 reload）、`test/control-model-group-edit.test.ts`（`setModelGroup` / `addModel.modelGroup` 纯规划、组键校验、落点拒绝、REST / RPC / legacy `/registry` 与摘要无条目）、`test/control-node-write.test.ts`、`test/control-scope.test.ts`、`test/host-wiring.test.ts`（legacy 单行投影不暴露 400）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [catalog README](../catalog/README.md)、[yaml README](../yaml/README.md)、[dsh README](../dsh/README.md)
- [ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)
- [GLOSSARY](../../GLOSSARY.md)

## WriteReport

### 1. 一句话职责

一次写回（文档 commit 或 registry 编辑）的汇总结果：每个被写的文件一行 `WriteResult`，外加成功写目标的必填摘要元数据 `digests`；写失败行数据化返回，只有写后摘要读取/重算失败显式抛内部错误。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/write-contract.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
 - **生产者**：`ControlCore.commit()` 与 `applyRegistryEdit()`（旧兼容 adapter；实际规划与落盘经 `src/control/write-kernel/resource-writes.ts` 的统一写内核 / `src/control/write-kernel/writes.ts` 的条目提交）、`ControlCore.applyResourcePlan()`（单实体资源写内核，成功后返回含归属下标的报告）、`src/control/write-kernel/write-digests.ts`（成功目标到摘要条目的权威投影与排序）、客户端适配器（`src/control/client.ts`、`src/control/client-contract/http-client.ts`、`src/control/client-contract/rpc-client.ts`）、wire `POST /agent-atelier/commit` 与 `/registry`。
- **消费方**：客户端写路径、`src/client` 设置页与测试。

### 3. 行为契约

- 形状为 `results` + 必填 `digests`：commit 时每个 entry 恰好一行、顺序与 entries 一致；registry 编辑一行；空计划得到 `{ results: [], digests: [] }`。`digests` 条目为 `{ resourceId, entryETag, chunks }`，`resourceId` 为 `agent:<name>` 或 `model:<name>`；`entryETag` 为 `b3s:…` 或 `null`；`chunks` 为 `[{ slot, etag }]`，按 slot 升序，`entryETag` 为 `null` 时必须是 `[]`（Agent 空正文仍是 0 字节单 chunk 的 entry，模型缺 `sysPrompt` 或空串得到 `entryETag: null, chunks: []`）；条目按 `resourceId` 升序。
 - **资源写内核报告**：`ControlCore.applyResourcePlan()` 的 `report.results` 行带 `editIndices`（归属的原始输入下标）与净零行的 `unchanged: true`；旧兼容 `commit` / `applyRegistryEdit` / wire `/plan` `/commit` `/registry` 经 legacy 投影只保留旧字段，不新增可见 `editIndices` / `unchanged` / `file` 拒绝字段 / `base`。
- **摘要领域规则**：只列成功写目标。`/commit` 计划条目携带 `agentName` 身份映射，报告按成功结果行映射到对应 agent；`/registry` 仅 `setSysPrompt` / `addModel` 等影响提示词的编辑产生 model 条目，`deleteModel` 无墓碑、`setAvailable` / `setModelGroup` 与别名编辑无条目；部分失败只列成功者，全失败或拒绝写得到 `digests: []`。
- **写后重算**：任一成功写后核心按实际受影响作用域级联失效（项目层写只清该 projectRoot；用户层 / 跨层 / 无法判定清用户全局 `''` + 全部 projectRoot key）进入新加载代际，再由一次权威写后 registry 读取/重算投影成功目标的摘要（同一合并/生效赢家 `sysPrompt` 语义，读取仍用写请求作用域）；写路径不自行散列落盘字节、不新增客户端自算摘要、`/plan` 不带摘要元数据。REST 资源写按 #228 返回更新后的资源表示/状态，不套用 `WriteReport`（新 REST 资源写路由/表示接线归 #261）；旧兼容 REST 写响应只保留既有 `{ cwd, report }` / `{ cwd, error, report }` 信封，不附带读面令牌或读面体。
 - 全成功 → 200；失败行由唯一 `foldWriteReport` 折叠：任一 `conflict` / `read-only` → 409（有 `conflict` 取 `conflict`，否则 `read-only`），否则任一 `not-found` → 404，否则任一 `invalid-content` / `invalid-edit` / `io-error` → 500 `internal`；错误 `message` 取决定状态的严重度层中报告顺序第一条失败行（旧 `/commit` 多文件混合失败按此有意变更）。
 - wire 响应：200 为 `{ cwd, report }`；非 200 为 `{ cwd, error: { code, message }, report }`。客户端 `reportOrThrow` 用同一折叠结果抛 `ControlClientError(status, code, message, { report })`。

### 4. 不变量与状态 / 生命周期

- 行数固定对应被规划的文件 / 单次 registry 编辑；不合并、不重排。
- 报告是写完那一刻的冻结数据：`WriteReport` 本身无缓存、无失效逻辑；`digests` 来自写后权威代际，不跨失效代际复用旧摘要。
 - 状态码、错误码与决定消息只由 `foldWriteReport` 派生，wire、RPC 边界与客户端共用这一份映射，不各自计算。

### 5. 错误与失败语义

- `ControlCore.commit()` 与 `applyRegistryEdit()` 对预期写失败不抛错，全部落为失败行；写后摘要读取/重算失败（读取异常、目标缺失、摘要形状残缺）显式抛内部错误，绝不返回带残缺摘要的报告；`commitPlan` 保证每 entry 都有结果行。
- 规划阶段被拒的编辑不进入 commit（走 `WritePlan.rejections`）；若直接拿带拒绝的编辑调用客户端 `commit`，会先以 400 `edit-rejected` 拒绝且不写入。
- HTTP 客户端收到非 2xx 时把 `report` 透传进 `ControlClientError.report`，调用方可按行读取或按整体状态分支。

### 6. 扩展点

 - 新增 `WriteFailureCode` 需同步 `src/control/write-kernel/write-contract.ts`、`foldWriteReport`（`src/control/client-contract/client-errors.ts`）、wire `reportResult`、RPC `assertWriteReport` 与 HTTP 客户端的默认码映射；摘要条目形状在 `src/contract/digests.ts` 的 `WriteReportDigest`，目标映射与权威读取在 `src/control/write-kernel/write-digests.ts`，RPC strict result codec（宿主 `encode` 路径实际执行）的 `expectReportDigests` 与 HTTP 客户端的 `readWriteReport` 同票更新。
- 新失败行应携带 `messageKey` / `params`（ADR-0010）而不是只给自由文本；不可键化的拼接文案保留显式 `message`。
- 不要在 `commit` / registry 写路径上改为抛异常。

### 7. 示例或测试指针

 - 测试：`test/control-core.test.ts`（原子写、冲突、no-op、失败行）、`test/control-resource-writes.test.ts`（资源内核报告、fold 优先级与 message 选取、净零 `unchanged`、旧 legacy 投影）、`test/control-write-digests.test.ts`（多 agent 映射、空/缺席/重复、各 RegistryEdit 类别、`/plan` 无摘要、旧 REST 信封、RPC result codec `encode`、HTTP 适配器）、`test/control-write-digest-failures.test.ts`（摘要失败显式内部错误、写后只读成功目标、代际隔离）、`test/control-write-digest-hash.test.ts`（不重复哈希/同代复用、只刷新受影响 registry）、`test/control-client.test.ts`（报告→客户端错误、409 / 404）、`test/control-node-write.test.ts`、`test/registry-writes.test.ts`、`test/host-wiring.test.ts`（混合失败折叠与 legacy 投影）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## isAbortError

### 1. 一句话职责

判定一个 `unknown` 抛出值是否属于客户端适配器约定的 abort 错误（`instanceof Error` 且 `name === 'AbortError'`）；它不检查 `AbortSignal` 本身是否已中止。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出。
- **使用方**：`src/control/client-contract/http-client.ts`、`src/dsh/host/wire.ts`（捕获后映射 499 `aborted`）、`src/client` 写路径与测试；与 `abortError` / `throwIfAborted` 成对使用。

### 3. 行为契约

- 返回布尔：`error instanceof Error && error.name === 'AbortError'`。
- `Error` 子类且 `name` 被设为 `'AbortError'` 为真；普通对象 `{ name: 'AbortError' }` 或无 `Error` 原型的值不满足判定。
- 适配器统一用 `abortError()` 生成的 `Error`，所以浏览器 `fetch` 的取消路径与内存适配器可共享同一判据；判定只认 `Error` 实例与 `name`，不要求是 DOMException。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态、无 I/O、不读取 / 修改 signal。
- 判定与 `abortError()` 的构造契约互为镜像：`isAbortError(abortError()) === true`。

### 5. 错误与失败语义

- 永不抛错；非 `Error` 值一律返回 `false`。
- 不负责把 abort 转为 `ControlClientError`，也不吞错；wire 捕获它后映射为 499 `aborted`，其它错误映射 500 或继续冒泡。

### 6. 扩展点

- 无注入点。新增取消源必须经 `abortError()` / `throwIfAborted()` 产出同名错误，否则会被判为普通错误。
- 不要把任意带 `name` 字段的非 `Error` 对象当作 abort 传播。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（预取消调用在两适配器下 `isAbortError` 为真、message 为 `The operation was aborted`）、`test/registry-writes.test.ts`（abort 重抛）、`test/host-wiring.test.ts`（wire 499）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)

## DocumentEdit

### 1. 一句话职责

编辑器交给控制层的一条文档编辑：只表达「改哪个块 / 哪个 frontmatter 字段、改成什么」，不携带字符偏移、编辑器范围或界面状态。

### 2. 定义 / 入口

- **类型定义**：`src/control/document/types.ts`（`DocumentEdit`、`DocumentEditBase`、`SetBlockTextEdit`、`SetFrontmatterFieldEdit`）；经 `src/control/index.ts` 导出，`DocumentEdit` 也经 `src/index.ts`（bundle 兼容入口）导出。
- **消费路径**：`ControlCore.plan()` / `planDocumentEdits()`（`src/control/write-kernel/writes.ts`）、`planDirtyEdits()`（`src/control/legacy-writes.ts`）、`ControlClient.plan()` / `commit()`、wire `POST /agent-atelier/plan` 与 `/commit`（`src/dsh/host/wire.ts` 的 `readEdit` 校验）。
- **配套类型**：`BlockId`（`src/control/document/types.ts`，`frontmatter` / `prose`）、`FrontmatterFieldValue`（字符串、字符串数组或 `undefined`）、`FrontmatterField` 来自 contract。

### 3. 行为契约

两种 `kind`（共享 `DocumentEditBase` 的 `kind` + `agentName`，各自带字面量判别字段）：

| kind | 字段 | 语义 |
| --- | --- | --- |
| `setBlockText` | `agentName`、`blockId`、`text` | 替换指定块原始文本。对 `plain` 文档设 `frontmatter` 被拒为 `unknown-block`；对 fenced 文档的非空 frontmatter 文本自动补尾换行，保持围栏不变量；`prose` 直接替换正文。 |
| `setFrontmatterField` | `agentName`、`field`、`value` | 经 `applyFrontmatterField` 编译 frontmatter：`undefined` 或空数组表示删除该字段行；标量字符串 / 字符串数组按序列化规则写入；保留注释、未知键与既有顺序。非法字段或值类型返回拒绝。 |

- 每条编辑都携带 `agentName`，必须等于当前 `ComposedAgentDocument.agentName`，否则该编辑被拒为 `unknown-agent`。
- wire 校验：`MAX_EDITS` 上限、`kind` 二选一、`blockId` 二选一、`field` 必须在 `FRONTMATTER_FIELD_KEYS` 内、文本 / 字段值长度与数组项上限、`null` 值归一为 `undefined`。

### 4. 不变量与状态 / 生命周期

- 编辑本身是只读数据，不修改文档对象；规划按列表顺序把编辑应用到内存状态，`editIndex` 始终指向原始编辑列表下标。
- 净零编辑（值与当前相同）既不产生 entry 也不产生 rejection。
- 规划纯函数：同一文档与同一编辑列表得到同一计划，无 I/O；每条编辑被独立校验，失败不影响其它编辑。

### 5. 错误与失败语义

- 形态错误（非对象、未知 kind / blockId / field、超长）在 wire 层为 400 `invalid-request`。
- 领域拒绝是数据化的 `WriteRejection`：`unknown-agent`、`unknown-block`、`invalid-field`、`unparseable-frontmatter`（编辑后拼装出的文档解析失败会回滚该条编辑）；规划本身不抛。
- `commit` / 客户端 `commit` 若计划含任何 rejection，整体以 400 `edit-rejected` 拒绝（wire 返回 `rejections`，客户端抛 `ControlClientError`），不写入任何文件。

### 6. 扩展点

- 新增编辑种类需同步：`DocumentEdit` 联合、`planDocumentEdits` 分支、wire `readEdit`、客户端 / 测试契约；`BlockId` 扩展预留给更宽块类型（clips 票），当前只允许两种。
- 新 frontmatter 字段在 contract 的字段闭集与 `applyFrontmatterField` 中落地，不在编辑层另写规则。

### 7. 示例或测试指针

- 调用方：`src/client` 编辑器脏编辑收集与 `src/client/ui-core/registry-writes.ts` 之外的控制写路径。
- 测试：`test/control-core.test.ts`（unknown-block、invalid-field、逐编辑拒绝）、`test/control-frontmatter-edit.test.ts`（字段编译与保留语义）、`test/control-client.test.ts`、`test/host-wiring.test.ts`。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [contract README](../contract/README.md)、[ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)

## WritePlanEntry

### 1. 一句话职责

一个待写文件条目的计划形状：目标文件、拼装后的完整文本、变化的块标识与 compose 时的基线文本；资源内核条目另带归属下标与资源身份。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/write-contract.ts`；经 `src/control/write-kernel/index.ts`、`src/control/index.ts` 与 `src/index.ts` 导出。

### 3. 行为契约

- `file` / `content` / `blockIds` / `baseText` 为共用字段：`content` 是拼装后的完整文件文本；`blockIds` 只列实际变化的块；`baseText` 是计划所见原文，commit 以它做 conflict 检测（`createFile` 的缺文件条目以空串为 base）。
- 文档条目带 `agentName` 供 `/commit` 成功行映射写后摘要读取；资源条目带 `resourceKind` / `resourceName` 与合并后的 `editIndices`（调用方原始输入下标）；`editIndices` 不属于 legacy `/plan` 投影。

### 4. 不变量与状态 / 生命周期

- 计划纯函数产出；同一文件的多笔已接受编辑合并为唯一 `WritePlanEntry` 一次原子写，净零编辑不产生条目。
- 父层 `legacy-writes.ts` 的 `projectLegacyPlan` 剥离资源核字段，不改变既有 `/plan` 形状；`baseText` 恒为 compose 原始值而非中间值。

### 5. 错误与失败语义

- 计划阶段不抛错；编辑级问题进 `WriteRejection`；commit 发现磁盘文本既不等于 `baseText` 也不等于待写 `content` 时返回 `conflict` 失败行，不半写。

### 6. 扩展点

- 新增计划字段必须先改 `src/control/write-kernel/write-contract.ts` 并同步 legacy 投影与 wire / RPC codec；不得把摘要元数据塞进计划条目（`/plan` 无 `digests`）。

### 7. 示例或测试指针

- 测试：`test/control-write-kernel.test.ts`（多笔合并单文件、净零 `unchanged`、`editIndices` / 拒绝下标）、`test/control-write-kernel-internal.test.ts`（纯计划条目与 `baseText` / 内容）、`test/control-core.test.ts`（legacy `/plan` 形状）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)
## WritePlan

### 1. 一句话职责

纯规划的结果：把一组编辑变成「要写的文件条目 + 被拒绝的编辑 +（资源内核）读集 base」；没有写 I/O，也不写盘。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/write-contract.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
 - **生产者**：`ControlCore.plan()`（旧兼容：同步纯函数 `planDocumentEdits`，`src/control/write-kernel/writes.ts`，经 legacy 投影）、`planDirtyEdits()`（`src/control/legacy-writes.ts`，按 agent 分组先 compose 再 plan）、`ControlCore.planResource()`（单实体资源内核，读集捕获后调用 `src/control/write-kernel/resource-writes.ts` 的纯 `planResourceEdits`）、客户端 `ControlClient.plan()`、wire `POST /agent-atelier/plan`（`handlePlan` 调 `planDirtyEdits`）。
 - **条目形状**：`WritePlanEntry`（`file`、`content`、`blockIds`、`baseText`，文档条目带 `agentName`，资源条目带 `resourceKind` / `resourceName` 与 `editIndices` / 可选 `createFile`）在同一文件；`agentName` 是计划文件的 agent 身份映射，供 commit 在成功写后回读该 agent 的摘要；计划不携带摘要元数据（`/plan` 无 `digests`）。资源内核计划另带 `base`（不透明读集 base，`wbase:v1:` 前缀），旧 `/plan` 经 legacy 投影不带 `base` / `editIndices` / `file`。

### 3. 行为契约

- `entries`：每个实际变化的文档一条；`agentName` 保留文档的 agent 身份（`/commit` 成功结果行按索引映射回它做写后摘要读取）；`content` 是拼装后的完整文件文本；`blockIds` 只列真正变化的块（`frontmatter` / `prose`）；`baseText` 保留 compose 时的原始文件文本，供 commit 检测冲突。
- `rejections`：每条被拒编辑一行 `WriteRejection`，`editIndex` 指向调用方原始列表下标。
 - `planDirtyEdits` 按 `agentName` 分组：compose 失败（未知 agent 或文档不可读）对**该组每一笔**编辑各生成一条 `unknown-agent` 拒绝（携带该笔原始下标与 `errorMessage(error)`）；成功则调用 `core.plan(doc, group.edits)` 并把组内拒绝下标映射回原输入下标，拒绝按原下标保序。
 - 无净变化的计划为 `{ entries: [], rejections: [] }`（资源内核的 apply 对净零目标报 `unchanged: true`，不重写磁盘）；相同文档 / 读集与编辑恒得到相同计划；资源内核计划每次得到相同 `base`。
 - 资源内核的 `base` 由读集规范 JSON 摘要构成（默认 `contentTokenOf` → `wbase:v1:b3s:…`，摘要函数可经 `ControlDependencies.writeBaseDigest` 注入），覆盖读到的文档 / 全部 registry 层原文与存在性 / 作用域 / 影响解析的快照输入；不复用读面清单令牌、entry ETag、chunk ETag、revision 或 scanId。`planResource` / `applyResourcePlan` 在读取前校验信封：非法 kind、身份失配、超 `MAX_EDITS` 与未知资源抛 `InvalidWriteRequestError`（400 `invalid-request`），不产生 `WriteRejection`。

### 4. 不变量与状态 / 生命周期

- 规划不访问文件系统、不调用 registry 写路径；edit 顺序即应用顺序，单条编辑产生的未解析文档会回滚到该条之前的前值与正文。
- 多编辑在同一文档上累积生效；`baseText` 始终是 compose 原始值而非中间值。
- 拒绝与其他编辑互不影响；entry 的 `content` 必须仍能通过 agent 文档解析（规划时已校验，commit 再防御性复验）。

### 5. 错误与失败语义

- `core.plan` 对编辑级问题只产出 rejection，不抛错。
- wire `/plan` 通过 `planDirtyEdits` 把 compose 失败也收进 `rejections`，状态码 200，`plan` 作为数据返回。
- 三个适配器的 `ControlClient.plan()` 都共享 `planDirtyEdits` 语义：目标文档集合只由 `edits[].agentName` 决定，未知 agent 的 compose 失败作为 `WritePlan.rejections` 数据返回（200 计划），不抛 404；首参 `agentName` 是冻结签名的兼容位（被忽略、待退役）。
- `commit` 遇到任何 rejection 不写入并返回 400 `edit-rejected` / 客户端 `ControlClientError`。

### 6. 扩展点

- 新拒绝码需同步 `WriteRejectionCode`、发射站点与 wire / 客户端行为；plan 的条目 / 拒绝结构由 `src/control/write-kernel/write-contract.ts` 唯一管辖；新增字段不得把摘要元数据塞进计划（`/plan` 保持无摘要）。
- 不得由调用方绕过计划直接把 edits 交给文件系统；`commit` 必须消费 `WritePlan` 并保留 `baseText` 冲突语义。
- 新编辑种类与分组策略落在 `planDocumentEdits` / `planDirtyEdits`，不在 wire 或 UI 重写。

### 7. 示例或测试指针

 - 测试：`test/control-core.test.ts`（纯规划、拒绝与 index、no-op、CRLF）、`test/control-resource-writes.test.ts`（纯 `planResourceEdits` 确定性、`editIndices`、base 注入与格式、信封拒绝、`planDirtyEdits` 组内下标与未知 agent 逐笔拒绝）、`test/control-write-digests.test.ts`（计划携带 `agentName`、`/plan` 无摘要元数据）、`test/control-client.test.ts`（三适配器 plan 一致：未知 agent、首参与编辑失配、跨 agent 混合编辑，拒绝作为数据）、`test/host-wiring.test.ts`（`/plan` legacy 响应）、`test/control-compose.test.ts`（字节往返）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## diagnosticText

### 1. 一句话职责

渲染点把 wire 诊断的 `messageKey` + `params` 翻译为当前语言文案；键缺席或不在 `DiagnosticKey` 闭集里时退回调用方给的原文 `message` / `reason`，键名永不上屏。主壳与 registry chunk 两翼共用这一份翻译。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/diagnostic-text.ts`（窄子入口）；经 `src/control/index.ts` 导出。同一文件另有独立的 `scopeNoticeText()`，但域公共入口目前只导出 `diagnosticText`。
- **调用方**：`src/client/features/` 主壳与 `src/client/chunks/registry/` 发布 chunk；预览 notes / sideEffects 渲染与诊断渲染点。
- **为什么住在 control**：两翼没有别的共同运行期入口——registry chunk 的运行期值只走 `scripts/checklist/matrix.mjs` 入口授权表为浏览器安全层授权的窄子入口（`src/control/index.ts` 对浏览器层仅 type-only），主壳又引不到 chunk；该函数零 I/O、只依赖 contract 形状，故落在控制层作为窄公共子入口。

### 3. 行为契约

- 参数为译者座位 `t`、带可选 `messageKey` / `params` 的 `DiagnosticWire`、以及 `fallback` 原文。
- `messageKey === undefined` → 返回 `fallback`。
- 键命中 `DiagnosticKey` 闭集 → 以键变量与 `wire.params` 调 `t(key, params)`。
- 未知键（例如宿主比本包新）由译者原样返回键名 → 返回 `fallback`，绝不返回键名。
- `scopeNoticeText` 处理界面状态提示 `{ text, textKey?, params? }`（`ScopeNoticeKey` 闭集），规则相同；**两个闭集键类型不得合并**：合并会把入参放宽成并集，破坏「`diagnosticText` 只回答 wire 可能出现的键」这一闭集不变式。

### 4. 不变量与状态 / 生命周期

- 翻译只发生在渲染点：数据层与 store 只带键与参数，切语言不重取快照；ADR-0010 的 wire `message` 原文永久保留。
- 渲染器不写翻译键字面量：键变量经参数转发助手调 `t(key, params)`，键域由 `DiagnosticWire.messageKey` / `ScopeNotice.textKey` 与 `KeySeat<K>` 在编译期保证；i18n 守卫把这条 `t(key)` 记为参数转发，并从 contract 的 `DiagnosticKey` / `ScopeNoticeKey` 类型解析闭集键用于字典交叉核对。
- 纯函数：无状态、无 I/O、不读全局 locale；相同座位与载荷得到相同文案。

### 5. 错误与失败语义

- 自身不抛（除座位 `t` 自身抛出）；键缺失、键不认识或参数缺席都退化为 `fallback`。
- 不解释或改写 `message`，不伪造缺键提示，也不把键名当兜底文案。

### 6. 扩展点

- 新增 wire 诊断键需同步：contract 的 `DiagnosticKey` / 键表与 i18n 字典；缺闭集或字典键会在测试 / 类型层失败。
- 新增界面自有闭集（如 `ScopeNoticeKey`）应新增独立函数与独立键类型，不要并入 `diagnosticText`。
- 不要在 store 或数据层提前翻译；不要在错误通道另造第二份翻译。

### 7. 示例或测试指针

- 测试：`test/i18n-diagnostic-render.test.ts`（翻译、未知键 / 缺键 fallback、params 代入、绝不露键名）、`test/i18n-preview-notes.test.ts`（notes / sideEffects 经 `diagnosticText` 翻译与 fallback）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [i18n reference](i18n.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)

## ControlCore

### 1. 一句话职责

宿主侧控制域的深模块接口：设置面板所需的一次性快照、三读面内容清单令牌、读资源与投影、文档读写、纯规划、原子提交、registry 编辑、缓存失效，以及会话启动的链解析与数据化链报告。所有领域规则藏在实现内部，不提供第二条解析或合并路径。

### 2. 定义 / 入口

- **接口与依赖**：`src/control/core.ts`（`ControlCore`、`ControlDependencies`）；实现由同文件 `createControlCore()` 返回。
- **出口**：`src/control/index.ts` 与 `src/index.ts`（`ControlCore`、`createControlCore`、`ControlDependencies` 等）。
- **消费者**：`createMemoryControlClient`（`src/control/client.ts`）、`src/dsh/host/wire.ts` 的 dispatcher、`src/dsh/host/ui-host.ts` 的宿主装配、`createAgentDocPort`（`src/control/legacy-writes.ts`）。
 - **子实现**：五个二级子包公共入口 `src/control/client-contract/index.ts`、`src/control/document/index.ts`、`src/control/write-kernel/index.ts`、`src/control/policy-management/index.ts`、`src/control/model-group/index.ts`（模型组另有纯读窄入口 `src/control/model-group/read.ts`）；`legacy-writes.ts`、`resource-projection.ts`、`limits.ts`、`read-manifest.ts`、`agent-diagnostics.ts`、`health-observation.ts`、`registry-relation.ts`、`resolve.ts`、`session.ts` / `session-agent.ts`、`summon.ts`、`failures.ts` 为父层内部实现（不在公共入口导出；`MAX_EDITS` 经公共入口 re-export）。

### 3. 行为契约

接口方法（原子快照与读写面 + 三读面 token 读 + 新读资源与投影 + 统一资源写内核入口）：

| 方法 | 输入 / 输出与语义 |
| --- | --- |
| `snapshot` | 可选 `cwd`（`null` 显式 user-global；`undefined` 回退宿主默认；字符串向上找项目根，目录不存在则无项目根）；返回完整 `ControlSnapshot`，并行读取 agents / alias snapshot / layers / 两类诊断并归一化 findings；`assemblies` 经与会话相同的链解析投影。内存适配器直接用此值；HTTP/RPC 适配器改由读资源 / 投影端点组合。 |
| `compose` | 读一个 agent 文档为 `ComposedAgentDocument`；传可选 `identity: { providerId, origin }`（严格身份调用用）时按严格三元身份解析，未知身份抛 `ResourceNotFoundError`；旧路径按 `agentName` 查无此 agent 抛 `UnknownAgentError`，文档文件读不到抛 `agent document is unreadable: <path>`。 |
| `plan` | 旧兼容同步纯函数，转调 `planDocumentEdits(doc, edits)` 并做 legacy 投影（无 `base`、`editIndices`、拒绝 `file`）；无 I/O。 |
| `commit` | 旧兼容入口：在单一写临界区内转调 `commitPlan(plan, fileSystem)` 得到逐文件结果行，任一成功行按实际受影响作用域级联失效后再经一次权威写后 registry 读取/重算为成功 agent 附加 `WriteReport.digests`（按 `plan.entries[].agentName` 与成功行索引映射，读取仍用写请求作用域），返回 legacy 投影报告（不新增 `editIndices` / `unchanged`）；写失败行仍数据化，摘要读取/重算失败抛显式内部错误。 |
| `applyRegistryEdit` | 旧兼容单笔 adapter：在单一写临界区内按 `(target.kind, target.name)` 读取 registry 写读集，调用统一内核 `planResourceEditsInternal(..., { allowUnknownResource: true, includeBase: false })` 规划，拒绝/成功都投影回既有单行 `WriteReport`（不新增可见字段、不暴露 400 `edit-rejected`）；成功后按实际受影响作用域级联失效，再按 `setSysPrompt` / `addModel` 等提示词目标读回摘要（读取仍用写请求作用域）；未知目标保持 `not-found` 拒绝行。 |
| `planResource` | 单实体资源纯计划入口（agent / model / alias）：先经资源 reader 校验信封（非法 kind / 身份失配 / 超 `MAX_EDITS` / 未知资源抛 `InvalidWriteRequestError`），再读取读集并调用纯 `planResourceEdits`；请求可带 agent 严格 `identity: { providerId, origin }`（#261，按三元身份解析而非仅按名）；返回带 `base` 的 `WritePlan`，可注入 `ControlDependencies.writeBaseDigest`；不写盘、不入写锁。 |
| `applyResourcePlan` | 单实体资源写入口：在进程内单一写临界区内重读读集并重新计划；带 `base` 不符时在计划拒绝判定前返回 `{ kind: 'stale-plan' }`（零写、无 report）；否则计划有拒绝返回 `{ kind: 'plan-rejected', rejections }`（零写），否则逐文件原子提交（净零目标报 `unchanged: true`）并在任一成功后按实际受影响作用域级联失效 + 一次权威摘要读取/重算（读取仍用写请求作用域），返回 `{ kind: 'report', report }`；写后摘要失败显式抛错。请求可带 agent 严格 `identity`（#261），在写临界区内按三元身份重读目标。 |
| `planGroupSelection` | 组选择纯计划（#265）：core 解析 scope / 同代快照求 E / 适配策略管理器依赖后，把领域计划委托模型组公共入口 `buildGroupSelectionWriteContext`（组键 / 归属 / 层 / 能力校验、按 `modelGroupOf` 求 E、策略管理器当前组态读、规范 `selection?`、`effectiveMembers`、`rejections`、独立 `wbase:v1:` 读集 `base` 与 `unchanged`）；不写盘、不入写锁、不存 plan token。 |
| `applyGroupSelection` | 组选择 apply（#265）：共享单一写锁内入口先保守失效请求作用域、重读重计划（模型组公共入口负责领域校验 / 计划 / base）；`invert` 强制 base，缺失 / 不符先于计划拒绝返回 `{ kind: 'stale-plan' }`（零写无 report）；计划拒绝返回 `{ kind: 'plan-rejected', rejections }`；幂等目标返回模型组 `groupSelectionPlanUnchangedReportOf` 报告不写盘；否则经模型组管理路由调用策略管理器，调用后按目标层路径级联失效受影响作用域；管理器结果由 `interpretGroupSelectionManagerResult` 解释（失败 / 未知 / 未变数据化报告），仅真实成功变更后做一次权威读取并校验（`requireAuthoritativeGroupSelectionResolution`，读取仍用请求作用域），报告由 `groupSelectionWrittenReportOf` 组装；读取 / 校验失败显式内部错误，无 report。 |
| `applyGroupAvailability` | 组可用性开关 apply（#240/#266）：共享单一写锁内入口先保守失效请求作用域，从当前磁盘 / 合并生效快照经模型组 `groupAvailabilityMembersOf` 按 `modelGroupOf` 求 E 并展开既有 `setAvailable` 编辑；`planGroupAvailability` 决定 `open` 只写声明 false 的触发者（任一触发者只读 → 整单 `plan-rejected` `read-only`）、`close` 写全部可写且声明 true 的成员并把只读成员放入报告顶层 `skipped`；无目标幂等 → `groupAvailabilityUnchangedReportOf` 的 `unchanged: true` 零写；E 空 → `not-found`、无效组键 → `invalid-group-key`；无 plan / base / stream，`digests: []`；逐文件原子写（多文件失败继续不回滚），commit 后按实际落盘文件级联失效，最终报告由 `groupAvailabilityReportOf` 组装。 |
| `invalidate` | 无参：全清 `agentRegistry` 与 `aliasRegistry` 的 lazy memo 与 digestStates（provider 变更 / HMR / 旧 `/invalidate` / 测试夹具）；`invalidate({ cwd })`：用与读面同一 `resolveScope` / `findProjectRoot` 解析作用域，按解析后的 projectRoot 或用户全局 `''` 只清该 key（缺失 / 坏 / 不存在 cwd → 用户全局），下一次读重扫；不推进任何令牌。 |
| `composeSession` | 按 `ComposeSessionOptions` 解析链；成功返回 `ComposedAgentSession`，链耗尽抛 `ChainExhaustedError`，未知 agent 抛 `UnknownAgentError`；可带 `identity`（严格 `providerId` + `origin` + name 三元身份，供资源路由 / 预览使用，未知身份抛 `ResourceNotFoundError`）。 |
| `chainReport` | 与 `composeSession` 相同的读取与引擎调用，但链耗尽作为 `exhausted: true` 数据返回；未知 agent 仍抛；可带 `identity` 走严格三元身份解析（未知身份抛 `ResourceNotFoundError`）。 |
| `registryView` | 接收 `RegistryViewQuery` 与可选 `cwd`，经与 `snapshot` 共用的同代输入 helper 读取 agents / 合并快照 / 层投影 / 层诊断；模型类别再在同代读取中经 `src/control/model-group/group-read.ts` 消费策略管理器解析与存储列举，把组选择 / 管理归属 / 来源指针 / 诊断与顶层孤儿诊断传入纯投影，委托 `projectRegistryView` 计算三空间 × 两类别行、层关系、池、fan-in / reach、组折叠与组选择事实、计数、可用性与查询结果，并读取一次注入观测得到顶层 `healthObservation`；不调用 assemblies、不缓存、不写回 `available`。 |
| `promptLineage` | 可选 `cwd`，经同一 `readControlInputs` 读取同代 agents / 合并快照 / 层投影 / 层诊断后委托 `projectPromptLineage`，返回全部生效模型条目、层继承栈、写落点、层状态 / 诊断与关联事实；不读取注入观测、不调用 assemblies / 预览、不缓存、不写盘。 |
| `readState` / `readRegistryView` / `readPromptLineage` | 返回 `{ value, token }`：分别投影 `{cwd, scope}`、关系投影、提示词继承投影，并由同一响应内容构造 `b3s:` 内容清单令牌（清单分类和守恒守卫在 `src/control/read-manifest.ts`；提示词继承的 entry ETag 取同代模型 digest，不重新散列）。模型详情令牌由 endpoint 读资源方法经 `manifestTokenOfModelDetail` 现算（显式字段分类含 `entryETag` / `chunks`），不改三读面令牌。 |
| `listAgents` / `listModels` / `listAliases` | 返回 `{ cwd, scope, agents / models / aliases }` 集合；确定性顺序，agent / model 项用 `agentResourceOf` / `modelResourceOf` 剔除正文并带 `entryETag` + `chunks`，agent 项另带轻量 `diagnostics: { errors, hints }` 计数（同代 `agents` + `aliasSnapshot` + `agentDiagnostics`，与 `/findings` 共用规则）；别名集合保持合并顺序。 |
| `agentDetail` / `modelDetail` | 分别按 `providerId + origin + agentName` 与 `modelName` 解析当前范围资源，返回元数据 + `entryETag` + 有序 `chunks`（不含正文）；`agentDetail` 另带与集合同值的 `diagnostics` 计数与字节精确的 `framing` / `blocks` 供编辑器组合文档（不重复携带槽位正文，无 HTTP ETag/304）；`modelDetail` 投影由 `ControlHandler.modelDetail` 现算 `read-manifest` 显式字段分类的 `b3s:` 内容清单令牌并以 `EndpointRead<ModelDetailPayload>`（`{ value, etag }`）返回：REST 以带引号强 `ETag` + 精确 `If-None-Match` 304 承载（304 仍重算清单、仅省 body），RPC 以 `{ value, etag }` 数据承载、条件由调用方自行实现；`agentDetail` 单次读盘后以 `parseAgentDocument(raw).body`（trim 口径）与同代 `AgentDefinition.body` 逐字节核对摘要原像，失配（payload 不等 / 解析 problems / 未闭合 fence）按作用域失效一次（`projectRoot` null → 用户全局 `''`）重跑整组同代 `readAgentResourceInputs` 并重读文件一次、同身份重定位，仍失配抛 `DocumentContractError`（500 `internal`），不混发无第二次重试；未知身份抛 `ResourceNotFoundError`。 |
| `assertAgentIdentity` | 最小严格身份断言入口（#304）：解析 scope 后只读取同代 `agents` 列表并用 `document` 单一 helper 精确匹配 `providerId` / `origin` / `agentName`；不读文档正文、不 compose blocks、不跑链解析；未知身份抛 `ResourceNotFoundError`；供内存预览校验身份。 |
| `agentChunks` / `modelChunks` | RPC 保留按同一身份返回全部提示词载荷分块裸数组 `[{ slot, text, etag }]`（33 个 RPC 方法，无内置 HTTP 条件语义）；REST 集合式数组路由已移除，只保留单槽 `.../chunks/<slot>`。共用 `src/control/document` 单槽校验 / 映射 helper（v1 恰好 slot 0，非单槽 / 非 0 槽摘要形状抛 `DocumentContractError` 500 `internal`）；agent 空正文 = 单槽 0 字节块，model 缺 / 空 `sysPrompt` = `[]`；未知身份抛 `ResourceNotFoundError`。 |
| `agentChunk` / `modelChunk` | 按同一身份与槽位从当前内容派生 `{ slot, etag, text }`，共用 `src/control/document` 同一单槽 helper（摘要形状违例 500 `internal`；合法单槽的未知槽位、模型无 `sysPrompt` 抛 `ResourceNotFoundError` 404）；不依赖先读详情或物化缓存。 |
| `findings` / `assemblies` / `registryLayers` | 只读投影端点：复用 `readControlInputs` 返回 `{ cwd, scope, ... }` 的归一化 findings + 两类诊断、逐 agent 装配计划、原始层投影；承接原 `/state` 聚合字段且不恢复进 `/state`。 |

范围解析（`resolveScope`）：`options.cwd === null` → `{ requestedCwd: null, projectRoot: null }`；`undefined` → 读 `resolveProjectRoot?.()`，仍无则 user-global；显式字符串 → `requestedCwd` 回显请求目录，`projectRoot` 由注入的 `resolveProjectRootFor` 向上走查并核对存在，缺席则把请求目录本身报告为项目根，返回 `undefined` 时报告 `null`。registry 读面（`snapshot` / `compose` / `chainReport` / `registryView` / `promptLineage`）与 `applyRegistryEdit` 一律以 `projectRoot` 作为 registry `cwd`（`null` 即不传、只走用户层），不再把原始请求 cwd 交给 registry。

### 4. 不变量与状态 / 生命周期

- **同一代读取**：`composeSession` 与 `chainReport` 共用 `resolveAgentChain`，并行读取文档定义（旧路径 `agentRegistry.get`，严格 `identity` 路径经同代扫描的 `findAgentDefinition`（委托 `document` 单一严格身份 helper，统一 `ResourceNotFoundError` 文案））与 `aliasRegistry.snapshot`；同一范围下文档与快照来自同一代 memoised 读取，不会拼出半刷新结果。
- **唯一解析路径**：会话解析、链报告、`snapshot().assemblies` 都走同一个 `resolveModelChain` 调用；`planDirtyEdits` 是「edits → plan」的唯一分组实现（组内拒绝与未知 agent 都映射回原输入下标、逐笔保序），wire 不得另写分组。
- **单一写临界区**：`commit` / `applyRegistryEdit` / `applyResourcePlan` / `applyGroupSelection` / `applyGroupAvailability` 共用同一个进程内 Promise 链互斥锁，串行化读 → 计划 → base 校验 → 逐文件 / 管理器写 → 失效 / 摘要 / 权威重算；跨进程 last-writer-wins、无 lockfile；纯 `planResource` / `planGroupSelection` 不入锁。
- **缓存失效**：没有文件 watcher；读取靠两个 registry 按作用域 key（解析后的 projectRoot 或用户全局 `''`）的 lazy memo 与 digestStates；无参 `invalidate()` 全清（provider 变更 / HMR / 旧 `/invalidate` / 测试夹具），`invalidate({ cwd })` / `DELETE /cache?cwd=…` / RPC `invalidate(cwd?)` 只清该 key。成功写后由核心按实际受影响作用域级联失效（项目层写只清该 projectRoot；用户层 / 跨层 / 无法判定清用户全局 `''` + 全部 projectRoot key）进入新代并做一次权威重读/重算（读取仍用写请求作用域），不为摘要另起散列或跨代复用旧摘要。
- **按需读依赖**：`resolveProjectRoot`、`resolveSelectionPolicy`、`resolveAssembly`、`resolveObservations` 与 `resolvePolicyManagers` 都在调用时读取，不在 `createControlCore` 时捕获；观测闭包每次 projection / chainReport 调用最多求值一次；`resolveGroupSelectionOwner` 为模型提示词组选择资源提供可选 owner 声明（缺省无 owner 归内置通用管理器）。
- **同代读面**：`snapshot`、`registryView`、`promptLineage`、`readState` / `readRegistryView` / `readPromptLineage` 与投影端点共用 scope / `readControlInputs` 路径，一次并行读取同一 scope 的 agents / alias snapshot / layers / 两类诊断；`registryView` 跳过 findings 与 assemblies 投影，并在模型类别上以同一组键 / 有效成员集合完成一次组选择与管理归属读取后才进入纯投影，`promptLineage` 还跳过观测读取；读资源直接消费同一扫描 / 合并结果，不重算摘要。
- **内容清单令牌与缓存失效**：三读面 token 只由当前投影内容决定，成功写只有改变该读面内容时才换 token；作用域失效与全清 `invalidate()` 清缓存而不推进令牌，下一次读取同内容得到同 token；清单出现未分类字段即抛 `ManifestFieldClassificationError`（宿主映射 500），不静默漏令牌。
- **健康观测三态**：`healthObservation` 取 `ready` / `unavailable` / `error`；只有 `ready`（含空台账）才把逐条目最终 `health` 装饰到行与池条目上，先按 `available:false` 判 `disabled` 再复用 resolve 阈值；`error` 带 `observation-read-failed` / `observation-invalid-shape`，不泄露原始异常、不使读面失败。`/chain` 与关系投影共用同一状态结构；显式传入 `observations` / `now` 时以显式值为准且不调用注入闭包，`composeSession` 不自动读观测。
- `snapshot().assemblies` 只吞 `ChainExhaustedError`（转成省略该 key）；其它异常原样重抛。assembly 服务缺席返回 `{}`。

### 5. 错误与失败语义

- `snapshot`：registry 读取失败 Promise reject；missing assembly 不是失败；只吞链耗尽。
- `compose`：旧路径 `UnknownAgentError`、严格 `identity` 路径 `ResourceNotFoundError`，或文档不可读的普通 `Error`；其它读异常冒泡。
- `plan` / `commit` / `applyRegistryEdit`：领域拒绝走 `WriteRejection` / 失败行，不抛（`planDirtyEdits` 把 compose 失败也收成拒绝）；写后摘要读取/重算失败（读取异常、目标缺失、摘要残缺）显式抛内部错误，经 wire 映射为 500 `internal`、经 RPC 边界映射为 `agent-atelier/internal`、经客户端适配器映射为 `ControlClientError(500, 'internal')`，绝不返回 200 + 残缺摘要。
- `composeSession`：`UnknownAgentError`、`ChainExhaustedError`（带 `notAllowed`）或依赖异常；`chainReport` 除未知 agent / 依赖异常外不因链耗尽抛错。
- 客户端适配器用 `composeError` 把 `UnknownAgentError` 映射为 404，其余映射 500；wire 同样对 compose / chain 的未知 agent 返回 404。
- 读资源查找失败抛 `ResourceNotFoundError`（wire 与 RPC 映射 404 `not-found`）；chunk 槽位不存在同样以该错误返回 404；清单守恒失败是内部错误（500 / `agent-atelier/internal`）。

### 6. 扩展点

- `ControlDependencies` 可注入：两个 registry、`fileSystem`、`resolveProjectRoot` / `resolveProjectRootFor`、`resolveDshHome`、`warn`、`resolveSelectionPolicy`、`resolveAssembly`、`resolveObservations`、`policyManagers` / `resolvePolicyManagers`（组选择读/写面；读面缺席按注册表不可用派生 `unlinked`，写面缺席为数据化拒绝，不回落本地副本或内部通用管理器）、`resolveGroupSelectionOwner`（可选 provider / host owner 声明钩子）与资源 / 组选择计划 base 的 `writeBaseDigest`（默认 catalog 规范 JSON BLAKE3 token；`wbase:v1:` 前缀不随注入变化）；宿主装配入口是 `src/dsh/host/core.ts` 与 `src/dsh/host/ui-host.ts`（`policyManagers` 由 core 行经 policy-management / model-group 公共入口构造并读时注入），观测闭包由 `src/dsh/host/observation-reader.ts` 构造并读时解析 summon 行的内部只读服务。组写领域校验 / 拒绝 / 计划 / 报告只经 `src/control/model-group/index.ts` 公共入口提供，core 不做第二份领域实现；新增能力进二级子包目录，根层只保留 18 个白名单责任文件。
- 新控制能力应加在 `ControlCore` 接口并由实现内部完成，再同步两个客户端适配器与 wire 路由 / 校验；不要把领域规则上移到 wire 或 UI。写后摘要元数据形状在 `src/contract/digests.ts`，目标映射/排序/失败在 `src/control/write-kernel/write-digests.ts`（内部 seam，不进公共入口）；新增影响提示词的 `RegistryEdit` kind 时同步 `PROMPT_AFFECTING_EDIT_KINDS`。
- 会话选项由 `ComposeSessionOptions` 传入（`flavor`、`policy`、`itemEffort`、`observations`、`now`，以及资源路由用的严格 `identity`）；新增字段应来自引擎 / 解析层合同，不在 core 重新推导。

### 7. 示例或测试指针

- 调用方：`src/control/client.ts`（内存适配器）、`src/dsh/host/wire.ts`、`src/dsh/host/ui-host.ts`。
 - 测试：`test/control-core.test.ts`、`test/control-resource-writes.test.ts`（资源计划 / 应用、base 与 stale-plan、单写锁、未知资源 / 上限 envelope 错误）、`test/control-scope.test.ts`、`test/control-write-digests.test.ts`、`test/control-write-digest-failures.test.ts`、`test/control-write-digest-hash.test.ts`、`test/control-session.test.ts`、`test/control-assemblies.test.ts`、`test/control-node-write.test.ts`、`test/control-registry-view.test.ts`、`test/control-registry-group-read.test.ts`、`test/control-prompt-lineage.test.ts`、`test/read-manifest.test.ts`、`test/read-resources.test.ts`、`test/health-observation.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组合会话](../learn/composition.md#组合会话)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)、[assembly README](../assembly/README.md)、[dsh README](../dsh/README.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)

## ComposedAgentDocument

### 1. 一句话职责

编辑器读到的一个 agent 文档原始视图：按字节精确拆出的可编辑块、围栏 framing、compose 时的原文 `baseText` 与身份字段。它描述编辑读面，不是 `AgentDefinition` 的替代，也不携带字符偏移或视图状态。

### 2. 定义 / 入口

- **类型定义**：`src/control/document/types.ts`（含 `ComposedBlock`、`DocumentFraming`、`PlainDocumentFraming`、`FencedDocumentFraming`、`BlockId` 与编辑族 `DocumentEdit` / `DocumentEditBase` / `SetBlockTextEdit` / `SetFrontmatterFieldEdit`；子层入口 `src/control/document/index.ts` 聚合）；经 `src/control/index.ts` 保持原导出名，`ComposedAgentDocument` 也经 `src/index.ts`（bundle 兼容入口）导出；父层旧聚合 `types.ts` 已删除，不留重复定义或转发壳。
- **生产者**：`composeAgentDocument()`（`src/control/document/compose.ts`，内部实现；经 `src/control/document/index.ts` 出口）是唯一块切分实现，由 `ControlCore.compose()`、`composeStoredAgentDocument()` 与 `ControlCore.agentDetail()` 共用；对应出口 `ControlClient.compose()` 与旧兼容 `POST /agent-atelier/compose`（`.../document` 资源已删除；编辑器改读父详情 `GET /agent-atelier/agents/<provider>/<origin>/<name>` 的 `framing` / `blocks`）。
- **消费方**：`planDocumentEdits()` 与 `assembleAgentDocument()`（`src/control/write-kernel/writes.ts`、`src/control/document/compose.ts`）、`src/client` 编辑器。

### 3. 行为契约

| 字段 | 有值 / 缺省语义 |
| --- | --- |
| `agentName` / `path` / `source` / `origin` / `providerId` | 取自 `AgentDefinition` 的身份字段；`path` 是该文档文件的绝对路径。 |
| `frontmatterText` | 两道围栏之间的原始文本；`plain` 文档或空块为 `''`。 |
| `bodyText` | 闭合围栏后的原始正文；`plain` 文档即整份文本。 |
| `baseText` | compose 当时读到的文件原文；commit 用它拒绝覆盖磁盘上已变化的文件。 |
| `framing` | 判别联合 `PlainDocumentFraming`（`kind: 'plain'`）或 `FencedDocumentFraming`（`kind: 'fenced'`、`opening`、`closing`）；围栏原字节保留（含 CRLF），保证重新拼装字节精确。 |
| `blocks` | `plain` 只有 `prose`；`fenced` 依次为 `frontmatter`、`prose`。每块 `id` / `kind`、`file`（v1 单文件，即文档 `path`）、`text`（原始块文本，frontmatter 保留闭合围栏前的换行）。 |

- 无围栏文档没有 `frontmatter` 块；之后若字段编辑需要 frontmatter，`assembleAgentDocument` 会合成标准 `---\n…---\n` 围栏。
- 块文本是写路径的 source of truth（D14）：不用 `AgentDefinition` 里被 trim 的 `body` 代替。

### 4. 不变量与状态 / 生命周期

- 对未修改文档，`compose` → `assemble` 必须字节精确往返，CRLF 与围栏原字节不变；`blocks` 重组装等于原文件字节，按 catalog 的 `parseAgentDocument(raw).body` trim 口径等于同代 `AgentDefinition.body`（父详情同一响应里的 `blocks` 与 `entryETag` / `chunks` 索引必须同源，见 ADR-0015 `修订（#283 / W1-3）`）。
- 文档是 compose 时刻的冻结读：没有 watcher；外部变化由 `baseText` 冲突检测发现，或经 `invalidate` 后重新 compose 获取新代。
- `blocks` 是派生投影，规划和拼装使用 `frontmatterText` / `bodyText` / `framing` / `baseText`；不要修改其中任何字段。
- 不携带 character offsets、editor ranges、fold state。

### 5. 错误与失败语义

- `ControlCore.compose()`：旧路径 agent 不存在抛 `UnknownAgentError`，严格 `identity` 路径未知三元身份抛 `ResourceNotFoundError`；文件读取返回 `undefined` 抛 `Error`（message 为 `agent document is unreadable: <path>`）；其它读取异常冒泡。
- 内存客户端经 `composeError` 映射为 `ControlClientError`（未知 agent 404 `not-found`，其余 500 `internal`）；wire 对旧 `/compose` 的未知 agent 返回 404，其它经统一 500 或冒泡到连接层。
- 文档对象本身没有错误 Union；编辑失败在 `plan` 阶段转成 `WriteRejection`。

### 6. 扩展点

- 更宽的块种类预留给后续 clips：`BlockId` / `ComposedBlock.kind` 与 `composeAgentDocument` / `assembleAgentDocument` 是落点，当前 v1 只支持 `frontmatter` 与 `prose`。
- 新增字段先在 `src/control/document/types.ts` 落类型，再同步 wire 序列化与两个客户端适配器；wire 只验信封，不重算块；文档子层运行期只依赖 `catalog/index.ts` 与 `contract/index.ts` 的槽位常量，不运行期引父 `control`。
- 不要在 UI 侧重新 trim / 拼装文档字节。

### 7. 示例或测试指针

- 测试：`test/control-compose.test.ts`（围栏拆分、plain / fenced、CRLF、字节往返、plain 合成围栏）、`test/control-core.test.ts`、`test/control-client.test.ts`、`test/host-wiring.test.ts`。

### 8. 相关链接

- 概念：[编辑与写回 · 组合文档](../learn/writing.md#组合文档)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [catalog README](../catalog/README.md)、[ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentChainReport

### 1. 一句话职责

把一条模型链的解析结果作为数据返回：引擎原始 `report`、`exhausted` 标志与顶层 `healthObservation`，让设置面板在不运行引擎、不抛异常的前提下展示未到达 / 跳过 / 健康状况；未知 agent 仍是错误。

### 2. 定义 / 入口

- **类型定义**：`src/control/session.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **生产者**：`ControlCore.chainReport()`（`src/control/core.ts` 的 `chainReportFor`，复用 `resolveAgentChain`）；`ControlClient.chainReport()`（`src/control/client.ts` 内存适配器与 `src/control/client-contract/http-client.ts` HTTP 适配器）；规范资源 `GET /agent-atelier/agents/<provider>/<origin>/<name>/chain-report`、RPC 严格身份方法 `agentChainReport`（`AgentResourceReadPort.readAgentChainReport` 透传三元身份）与兼容 alias `POST /agent-atelier/chain` / RPC `chain`（`handleChain`）。
- **配套类型**：`ChainReportOptions`（同文件）与 `ChainResolutionReport`（contract）。

### 3. 行为契约

- 形状：`report` 为引擎原始 `ChainResolutionReport`（两段链结果、全部 skip 原因、winner 溯源信息原样保留），`exhausted` 为布尔；`exhausted === true` 当且仅当解析失败（链耗尽）；`healthObservation` 与关系投影共用三态 `ready` / `unavailable` / `error`（`ready` 带 `observedAt`，`error` 带 `observation-read-failed` / `observation-invalid-shape`）。
- 读取与 `composeSession` 共用同一 `resolveAgentChain`（同一文档、快照、policy 与引擎调用），因此两者报告永不矛盾；耗尽在会话路径抛 `ChainExhaustedError`，此处作为数据返回。
- scope 规则与 `snapshot` 相同：`cwd: null` 表示 user-global；`undefined` 回退宿主默认；字符串向上解析项目根，目录不存在则无项目根、只走用户层。
- 观测输入优先级：调用方显式给出 `observations` 或 `now` 时使用显式值且不调用注入闭包；否则经注入闭包读取一次。`ready` 时把观测与同一 `observedAt` 传给引擎，空台账也传 `{ routes: [] }`；`unavailable` / `error` 时不传观测、候选不带 `health`。summon 内部 `composeSession` 路径保持显式传参，不自动读观测。
- wire 返回 `{ cwd, report, exhausted, healthObservation }`，状态 200；HTTP 客户端要求 `report`、布尔 `exhausted` 与合法 `healthObservation`（缺字段或形状不符抛 `ControlClientError(500, 'internal')`，不做默认化，避免 schema 漂移被读成「链已解析」）。

### 4. 不变量与状态 / 生命周期

- `report` 原样透传，不裁剪 skip 列表、不重新解释 winner。
- 同一 agent / 范围 / 选项下，`chainReport` 的 `report` 与 `composeSession` 报告一致（同一代读取，无缓存第二份）。
- 链耗尽不是 404，也不是异常：只有未知 agent 走错误路径；无 watcher，刷新靠重新调用或 `invalidate` 后重读。

### 5. 错误与失败语义

- core：`UnknownAgentError` 是唯一以抛错承载的失败；其它依赖异常照常冒泡；链耗尽为 `{ exhausted: true, report }`。
- 客户端：内存适配器用 `composeError` 映射错误（未知 agent → 404 `not-found`，其余 500）；HTTP 非 2xx → `ControlClientError`；2xx 但缺字段 / 类型不符 → `ControlClientError(500, 'internal')`。
- wire：未知 agent / 严格三元身份 → 404 `not-found`；abort 由 dispatcher 统一映射 499。

### 6. 扩展点

- 选项经 `ChainReportOptions` 传入（`ComposeSessionOptions` 去 `cwd` 后再允许 `cwd: null`）：`flavor`、`policy`、`itemEffort`、`observations`、`now` 与资源路由用的严格 `identity`；policy 缺省读宿主 `resolveSelectionPolicy()`。
- 报告内字段属于 resolve / contract 层，不在该 DTO 扩报告字段；顶层 `healthObservation` 是与关系投影共享的观测状态；不要在 `chainReport` 里把耗尽改为抛错或添加第二条解析。

### 7. 示例或测试指针

- 测试：`test/control-session.test.ts`（与 `composeSession` 同 report、exhausted、未知 agent reject、`cwd: null`）、`test/health-observation.test.ts`（注入观测、显式优先、三态、`/chain` wire 与 summon 路径隔离）、`test/control-client.test.ts`（两适配器 `chainReport` 一致、404）、`test/host-wiring.test.ts`（`/chain` 200 / 404）、`test/control-failures.test.ts`（observations 注入）。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [resolve README](../resolve/README.md)、[contract README](../contract/README.md)、[ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)
- [GLOSSARY](../../GLOSSARY.md)

## ComposedAgentSession

### 1. 一句话职责

一次成功会话启动解析的完整产物：agent 定义、启动参数、引擎完整报告、可选的获胜 registry model 与 workspace `cwd`。失败链不落在这个形状里，而是抛 `ChainExhaustedError`。

### 2. 定义 / 入口

- **类型定义**：`src/control/session.ts`（含 `SessionStartParameters`）；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
- **生产者**：`ControlCore.composeSession()`（`src/control/core.ts` 的 `composeSessionFor`），组装由 `composeSessionOf()`（`src/control/session-agent.ts`）完成。
- **消费方**：summon / 子 agent 启动路径与 assembly plan（`assembly.plan(session)`）；`test/control-session.test.ts` 与 `test/control-assemblies.test.ts` 覆盖。

### 3. 行为契约

- 固定 `ok: true` 作为成功判别；失败不是 `{ ok: false }`，而是抛出错误。
- `agent` 为解析所用 `AgentDefinition`；`cwd` 仅在存在 workspace 根时出现（无项目范围时该属性缺席）。
- `parameters: SessionStartParameters`：`route` 为获胜 `{ provider, model }`；`reasoningEffort` 仅在定义时出现；`persona` 来自文档正文；`toolFilter` 是 agent 期望的工具名过滤请求（本层不强制）；`flavor` 为生效值（调用点 → 文档 → 默认 `spawn`）；`effortSource` 标明生效 effort 的来源（链项或 agent 默认），不编造 effort。
- `report` 为引擎完整报告；`model` 仅在选中者是 alias 目标时出现（`report.selectedBy === 'alias'` 且存在无 `skipped` 的 winner），从同一快照按 `modelName` 查到 winning `ModelDefinition`；raw `model:` 胜出时该属性缺席，assembly 不得虚构注册表条目。
- 所有字段都是引擎答案，不在组装时重新推导或回退。

### 4. 不变量与状态 / 生命周期

- 每调用一次性组装，不缓存；同一次调用内定义、快照与报告来自同一代读取（`resolveAgentChain` 并行读取）。
- 可选属性（`cwd`、`reasoningEffort`、`model`）用缺席表达「无」，不使用 `undefined` 占位语义。
- 与 `AgentChainReport` 同一解析路径，保证成功会话与链报告一致。

### 5. 错误与失败语义

- 链耗尽 → `ChainExhaustedError`（原样携带引擎 message / report 与 `notAllowed` 标志）；未知 agent → `UnknownAgentError`；其它依赖异常冒泡。
- 成功形状不携带错误字段；调用方按 `instanceof` / 类型区分失败，不解析 message。
- 通过 wire 的会话启动没有独立 route；设置页只读 `chainReport`，启动路径直接消费 core 结果。

### 6. 扩展点

- 选项 `ComposeSessionOptions`：`cwd`、`flavor`、`policy`、`itemEffort`、`observations`、`now`（per call，不缓存）；policy 缺省读宿主的 `resolveSelectionPolicy()`。
- 新增启动参数必须来自引擎 `ChainResolution`，在 `SessionStartParameters` 与 `composeSessionOf` 同步，不在控制层重算；assembly 只消费本形状，不得另起候选链。
- 不要把会话启动方法塞进冻结的 `ControlClient` 接口。

### 7. 示例或测试指针

- 测试：`test/control-session.test.ts`（effort 投影与覆写、flavor、raw model 不带 `model`、链耗尽 `notAllowed` 真 / 假、report 一致）、`test/control-failures.test.ts`（observations 传入解析）、`test/control-assemblies.test.ts`（assembly plan 消费会话）。

### 8. 相关链接

- 概念：[组装与提示词 · 组合会话](../learn/composition.md#组合会话)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [resolve README](../resolve/README.md)、[assembly README](../assembly/README.md)、[ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)
- [GLOSSARY](../../GLOSSARY.md)

## WriteResult

### 1. 一句话职责

单个文件 commit 或单次 registry 编辑的结果行：成功带 `file`，失败带 `code` / `message` / 可选 `file` 与诊断键。它是数据 Union，不是异常。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/write-contract.ts`（含 `WriteFailureCode`、`WriteResultBase`、`WriteSuccess`、`WriteFailure`）；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
 - **生产者**：`commitEntry` / `atomicWriteFile`（`src/control/write-kernel/writes.ts`）、`planResourceEditsInternal` + `commitResourceRows`（`src/control/write-kernel/resource-writes.ts` 与 `src/control/write-kernel/kernel.ts`）；汇总进 `WriteReport`。
 - **消费方**：`foldWriteReport`（`src/control/client-contract/client-errors.ts`）、wire `reportResult`、RPC `assertWriteReport`、客户端 `reportOrThrow`。

### 3. 行为契约

 - 成功行 `WriteSuccess`：`ok: true`，带 `file`；资源内核净零行带 `unchanged: true`，资源内核行可带 `editIndices`（旧兼容投影不含这两个字段）。
 - 失败行 `WriteFailure`（继承 `DiagnosticWire<WriteDiagnosticKey>`）：`ok: false`，`file: string | undefined`（在确定目标文件前被拒的 registry 编辑为 `undefined`），`code` 为 `WriteFailureCode` 六选一：`conflict`、`invalid-content`、`invalid-edit`、`io-error`、`not-found`、`read-only`；`message` 为一行可读文案；可选 `messageKey` / `params`（`DiagnosticWire<WriteDiagnosticKey>`）；资源内核行可带 `editIndices`（旧兼容投影剥离）。
- 各失败码的触发：`conflict` 磁盘文本既不等于 `baseText` 也不等于待写内容；`invalid-content` 计划内容解析失败、registry 现有层损坏或 splice 后层非法；`invalid-edit` registry 编辑落在层上时的名称 / 目标 / section / 重名 / 层不可用问题；`io-error` 读写异常或写后校验 `post-write verification failed: <file>`；`not-found` 文件消失（`file disappeared since it was composed: <file>`）或 registry 条目缺失；`read-only` 条目无用户可写文件（与 `isReadOnlyModelEntry` 同源）。
 - 失败行按 `foldWriteReport` 的全局严重度映射 404 / 409 / 500（见 `WriteReport`）：409 conflict/read-only 优先于 404 not-found，404 优先于 500；决定层的报告顺序第一条失败行同时决定错误 `message`。

### 4. 不变量与状态 / 生命周期

- 每个计划 entry / 每次 registry 编辑恰好一行；顺序稳定。
- 原子写成功必须经 re-read 确认内容相等才返回 `{ ok: true, file }`；失败半途清理临时文件。
- 失败行是冻结数据；`messageKey` / `params` 与 `message` 同源（ADR-0010），不可键化的解析拼接不附键。

### 5. 错误与失败语义

- 写路径对预期失败不抛错，全部返回失败行；`commitPlan` 永不抛。
- 取消（abort）不体现为 `WriteResult`：由客户端 / wire 在调用边界抛 `AbortError` 或映射 499。
- 客户端与 wire 把失败报告转为 `ControlClientError` / 非 200 响应时，保留 `report` 以便逐行读取。

### 6. 扩展点

 - 新增失败码需同步 `WriteFailureCode`、发射站点、`foldWriteReport`、HTTP 默认码与相关测试。
- 新诊断文案应带 `messageKey` / `params` 并在 `DiagnosticKey` 闭集与字典中登记。
- 不要在写路径把单文件失败改为抛出。

### 7. 示例或测试指针

 - 测试：`test/control-core.test.ts`（冲突、not-found、invalid-content、原子写）、`test/control-resource-writes.test.ts`（`unchanged` / `editIndices`、折叠优先级与消息选择）、`test/control-node-write.test.ts`（写后校验与清理）、`test/registry-writes.test.ts`（各失败码）、`test/control-client.test.ts`。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## isReadOnlyModelEntry

### 1. 一句话职责

判断一个 model 条目是否没有可写的 registry 层文件（用户不可编辑）：`source === 'built-in'` 或 `path === undefined`。它是 `modelLandingOf` 的只读投影；UI 的只读徽标、写路径的 `read-only` 拒绝与提示词继承投影的 `readOnly` 共用同一判定。

### 2. 定义 / 入口

- **定义**：`src/catalog/model-entry.ts`；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
- **调用方**：`src/control/write-kernel/registry-edit.ts` 经 `modelLandingOf` 决定拒绝为 `read-only` 与落点、`src/control/registry-view.ts`、`src/control/prompt-lineage.ts`、`src/client/chunks/registry/registry-model.ts`、`model-detail.ts`、`prompt-model.ts` 等注册表视图（判定只读徽标）。
- **输入**：只需 `ModelDefinition` 的 `source` 与 `path`（结构上 `Pick`）。

### 3. 行为契约

- 返回 `true`：`source === 'built-in'`，或 `path === undefined`（包括内建条目与默认对匹配不到声明时合成的 `dsh-default` 条目）。
- 返回 `false`：`project-dsh` / `user-dsh` 等层条目且 `path` 存在（有层文件可 splice）。
- 判定以 `path === undefined` 为主条件，`source === 'built-in'` 是其子集；不只看 `source`，以免第二种无文件来源出现时漂移；内部直接由 `modelLandingOf(entry).kind === 'read-only'` 得出，不再复制条件。

### 4. 不变量与状态 / 生命周期

- 纯函数，无 I/O、无 registry 查询、不解析层优先级。
- 与 `modelLandingOf`、`registry-edit.ts` 的 `read-only` / `notUserEditable` 拒绝同源，UI 徽标、继承投影与宿主拒绝不可能互相矛盾。
- 结果只取决于传入条目的 `source` 与 `path` 快照；条目刷新后按新条目重新判定。

### 5. 错误与失败语义

- 永不抛错；不负责解释为何只读，也不返回错误码；写路径负责生成 `read-only` 失败行与文案。

### 6. 扩展点

- 若未来出现新的「无层文件」来源，只要 `path` 仍为 `undefined` 会自动为只读；若语义变化，先改 `ModelDefinition` 与这一谓词，再让视图和写路径继续共用。
- 视图不要自行重写只读规则或复制条件。

### 7. 示例或测试指针

- 测试：`test/model-entry.test.ts`（`isReadOnlyModelEntry` 与 `modelLandingOf` 的 built-in、project / user 有 path、path 缺省均覆盖且一致）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [catalog README](../catalog/README.md)、[contract README](../contract/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## modelLandingOf

### 1. 一句话职责

解析既有模型 / 别名条目的唯一写入落点：返回可写层文件 `{ source, path }` 或机器只读原因（`built-in` / `missing-path`）。写面 registry 资源规划器与提示词继承投影共用它，避免「可编辑徽标 / 写目标 / 宿主拒绝」三处各判一次。

### 2. 定义 / 入口

- **定义**：`src/catalog/model-entry.ts`（#308 起经 `src/catalog/index.ts` 公共入口导出，与 `modelGroupOf` 同域；与 `isReadOnlyModelEntry` 同模块；类型为 `ModelLanding`、`ModelLandingBase`、`WritableModelLanding`、`ReadOnlyModelLanding`、`ModelLandingReadOnlyReason`。
- **调用方**：`src/control/write-kernel/registry-edit.ts` 的既有条目落点解析（只读 → 既有 `read-only` 拒绝；可写 → `landing.path`）、`src/control/prompt-lineage.ts`（模型的 `readOnly` / `writeTarget` 与声明的 `editable` / `readOnlyReason`）、`src/catalog/model-entry.ts` 自身的 `isReadOnlyModelEntry`。
- **输入**：只需 `ModelDefinition` 的 `source` 与 `path`（结构上 `Pick`）。

### 3. 行为契约

- `source === 'built-in'` → `{ kind: 'read-only', reason: 'built-in' }`，即使条目意外带 `path` 也不伪造落点。
- `source` 为 `project-dsh` / `user-dsh` 且 `path === undefined` → `{ kind: 'read-only', reason: 'missing-path' }`。
- 文件层条目带 `path` → `{ kind: 'writable', source, path }`；落点直接取生效条目自身的 `source` / `path`，不从 `scope` 或层表重新推导路径。
- `isReadOnlyModelEntry(entry)` 返回 `modelLandingOf(entry).kind === 'read-only'`；registry 资源规划器的拒绝码与文案不变，仍为 `read-only` / `notUserEditable`。

### 4. 不变量与状态 / 生命周期

- 纯函数，无 I/O、无 registry 查询、无时钟、不缓存、不解析层优先级；只依赖 contract 类型，保持浏览器安全（不 import catalog / `node:*`）。
- 生效条目刷新后按新条目的 `source` / `path` 重新判定；被覆盖的低层声明没有按层编辑入口，不能经它得到落点。
- 内置 / 合成 / 无 `path` 条目永不出现 `writeTarget`；坏层不改变此函数对其他有效条目的可写判定。

### 5. 错误与失败语义

- 永不抛错；只读原因是数据（`built-in` / `missing-path`），不携带文案或错误码；写面负责把它们映射成 `WriteReport` 的 `read-only` 行。

### 6. 扩展点

- 未来若出现新的无文件来源，在 `ModelLandingReadOnlyReason` 与分支中显式增加原因，并让 `isReadOnlyModelEntry` 自动沿用；不要在调用方另写条件。
- 新增按层编辑入口属于新的写面 API，不在本函数里扩展；它需要新的编辑联合与拒绝规则。

### 7. 示例或测试指针

- 测试：`test/model-entry.test.ts`（四类输入与谓词一致性）、`test/control-core.test.ts`（项目 / 用户层可写、内置 / 合成只读）、`test/control-prompt-lineage.test.ts`（`writeTarget` 与实际 `setSysPrompt` 落点一致）。

### 8. 相关链接

- 概念：[模型与别名 · 生效声明](../learn/models.md#生效声明)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [contract README](../contract/README.md)、[catalog README](../catalog/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## CLIENT_MARKER_HEADER

### 1. 一句话职责

mutation 请求的标记头名（`x-dsh-agent-atelier`），用于 CSRF 纵深防御；它只定义头名，唯一可接受值由 `CLIENT_MARKER_VALUE` 提供。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 与 `src/dsh/host/index.ts` 导出；wire 文件也再导出同一常量。
- **使用方**：`src/control/client-contract/http-client.ts`（全部非 GET 请求——POST / PATCH / DELETE——设置该头）、`src/dsh/host/wire.ts`（非只读路由检查该头）；宿主 WebServer 路由准入在其之前生效（路由由 `src/dsh/host/ui-host.ts` 注册时声明 `auth`）。

### 3. 行为契约

- 常量值为 `x-dsh-agent-atelier`；HTTP 适配器在每个非 GET 请求（POST / PATCH / DELETE）设置 `[CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE`，GET 不携带该头。
- wire 对所有 mutation / 资源写方法（旧七条 POST 含 `prompt-preview`、规范 `POST .../prompt-previews`、`POST .../write-plans`、资源写 PATCH / POST / DELETE 与 `DELETE /cache`）要求该头存在且值严格等于 `CLIENT_MARKER_VALUE`；缺失或不符返回 403 `forbidden`，message 为 `mutation requests must carry x-dsh-agent-atelier: 1`；`DELETE /cache` 只要求该头，不要求 JSON content-type 或 body；资源写与 write-plans 还要求 JSON content-type 与请求体。
- wire 的 header 读取大小写不敏感（比较小写键名），数组取第一个值。
- 该头不是身份鉴权，只是与宿主 WebServer 路由准入（`connection` 的来源与凭据校验）叠加的 CSRF 防线。

### 4. 不变量与状态 / 生命周期

- 常量只有一份定义（`src/control/client-contract/client-errors.ts`），HTTP 客户端、wire 与测试引用同一符号，不能各自写字符串。
- 只读的 `GET /state` 永不要求该头；`post` 路由永不豁免。
- 浏览器安全：所在模块不 import `node:*`，浏览器 bundle 与宿主 wire 可共享。

### 5. 错误与失败语义

- 头缺失 / 值不匹配 → wire 403 `forbidden`；HTTP 客户端将非 2xx 映射为 `ControlClientError`（`code` 优先取响应体 `error.code`，否则状态码默认 `forbidden`）。
- 该检查在 body / content-type 检查之前：mutation 先过 marker，再检查 `content-type` 与 body。

### 6. 扩展点

- 新增 mutation 路由必须复用同一检查与同一常量；不要在 dispatcher 或客户端复制字面量。
- 额外请求头经 `HttpControlClientOptions.headers` 注入（测试用），非 GET 请求时适配器仍强制写入 marker 与 content-type。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（mutation 携带 marker、GET 不带）、`test/host-wiring.test.ts`（缺 marker 403、content-type 415）、`test/registry-writes.test.ts`。

### 8. 相关链接

- 概念：[编辑与写回 · 块](../learn/writing.md#块)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)
- [ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)、[GLOSSARY](../../GLOSSARY.md)

## RegistryView

### 1. 一句话职责

`RegistryView` 是服务端关系投影的只读 DTO：回答某个空间与类别的模型 / 别名关系、层与组折叠事实、模型组的组选择 / 管理归属 / 来源指针 / 机器诊断、查询结果、计数、可用性与健康观测状态；它不是旧 `ControlSnapshot` 的别名，客户端只消费 DTO 行与事实，不再遍历快照重算关系。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`（`RegistryView`、`RegistryViewQuery`、`RegistryViewQueryEcho`、`RegistryRow`、`AliasRow`、`ModelRow`、`RegistryViewCounts`、`RegistryAvailability` 及关联行类型）；`GroupFacts` / `GroupMemberFacts` / `GroupTriggerFacts` / `GroupSelectionFacts` / `GroupManagementFacts` / `GroupManagementKind` / `GroupManagementStatus` 由模型组纯核心 `src/control/model-group/group-facts.ts` 定义、经纯读窄入口 `src/control/model-group/read.ts` 导出，`ReachAgent` 由父层 `src/control/registry-relation.ts` 定义，均经本模块与 `src/control/index.ts` re-export；`GroupReadFacts` / `RegistryGroupReads` 由同一模型组纯核心定义并仅经本模块模块内引用，不进 `src/control/index.ts`；全部 DTO 经 `src/control/index.ts` type-only 导出，不进 contract、不在 `chunk-contracts` 重导出或镜像。
- **计算入口**：`src/control/registry-view.ts` 的纯投影 `projectRegistryView`，消费同一代 `RegistryViewInput`（含可选 `groupReads`）、规范查询与解析后的观测；`ControlCore.registryView()` 返回 `RegistryView`，`ControlCore.readRegistryView()`（`src/control/core.ts`）返回同一投影值与其内容清单令牌；模型类别的组选择 / 管理归属由 core 在同代读取内经 `src/control/model-group/group-read.ts` 解析后传入（经 `policy-management` 公共入口调用路由，组键 / E 由模型组纯核心给出），纯投影不读 I/O、不调用策略管理器。
- **wire 入口**：`GET /agent-atelier/registry-view`（`src/dsh/host/wire.ts` 的 `handleRegistryView`）是显式只读路由：不要求 mutation marker、`content-type` 或 body；严格校验查询参数后调用 `ControlHandler.registryView` 返回 `RegistryView` 与带引号强 `ETag`（清单令牌由 `src/control/read-manifest.ts` 从响应投影派生，精确 `If-None-Match` 命中回 304）。
- **数据来源**：`AgentRegistry` 的 agents、`AliasRegistry` 的合并快照 / 层投影 / 层诊断；索引、层可用性与诊断、`aliases` / `fanIn` / `reach` 由 `src/control/registry-relation.ts` 提供并与提示词继承投影共用，且单向消费 `src/control/model-group/read.ts` 的纯组核心；模型组 / 停用事实（`modelGroupStateOf` 入参收窄为模型条目 + 声明赢家 / 本行声明，单一构建供模型行、组事实成员与提示词继承投影共用；声明字段在 `merged` / 组事实取生效赢家声明、`project` / `user` 行取本行声明，停用来源对照生效赢家声明与生效可用性）与组事实 `buildGroups` 归模型组纯核心，组键由 catalog 公共 helper `modelGroupOf` 求值，健康用 resolve 公共 `withAvailability` 与 `routeKey`，只读谓词用 catalog 公共 `isReadOnlyModelEntry`；组选择 / 管理归属读自同代 `PolicyManagers` 路由与 `listGroupSelections`（`src/control/model-group/group-read.ts` 经 `policy-management` 公共入口调用，经 `ControlDependencies.resolvePolicyManagers` 读时解析、`resolveGroupSelectionOwner` 注入可选 owner；缺 managers 按注册表不可用派生 `unlinked`）。

### 3. 行为契约

- **查询**：输入 `RegistryViewQuery` 必填 `space`（`merged` / `project` / `user`）与 `kind`（`alias` / `model`）；`text` trim 后用 haystack 子串匹配（大小写不敏感，空串不过滤），`onlyIssues` 缺省 `false`，`sort` 缺省 `name`（`name` / `refs` / `layer`），`direction` 缺省 `asc`；先过滤后排序，方向只作用于主轴，并列固定按 `name` 再 `key` 升序；响应 `query` 回显含默认值与 trim 后 `text` 的规范查询。
- **scope 内 agent 身份**：响应附带 `agentIdentities: AgentResourceIdentity[]`（按 `agentName` / `providerId` / `origin` 排序，只含三元身份不含正文/元数据），供模型关联页在「不读 `/agents`」的前提下按需解析 `/chain-report` 身份；清单令牌包含该字段，写面不返回此投影字段。
- **类型边界**：`RegistryViewQuery` 是投影读面输入（必填 `space` / `kind`），`RegistryViewQueryEcho` 是响应回显的规范化查询；行类型 `RegistrySpace` / `RegistryRow` / `AliasRow` / `ModelRow` 由本 module 唯一定义，健康值直接用 contract `RouteHealth`，不再保留客户端 `RegistryHealth` 镜像。客户端 chunk 仅 type-only 引用 `src/control/index.ts`，不重导出、不造第二份形状；#196 已删除旧客户端本地推导，不存在生产双读。
- **模型行**：`ModelRow` 同时给声明面（`declaration`、`provider` / `model` / `route`、`declaredAvailable?`、`declaredGroup?`）与生效面（`effective`、`effectiveRoute`、`available`、`group`、`effectiveDeclaration`、`editable`、`folded`、`effectiveDisabledBy`）；`group` 是生效组键 `modelGroup ?? modelName`，`declaredGroup?` 是原始声明 `modelGroup`（未声明时缺席，与 `declaredAvailable?` 同口径，不回落 `modelName`）；声明 / 停用字段由共享关系核心的同一模型组 / 停用事实构建派生（`merged` 取生效赢家声明、`project` / `user` 行取本行声明，停用来源对照生效赢家声明），行构造不内联重算；`readOnly` 由生效条目判定；`undefined` 声明值只用于未声明或内置 / 合成条目，绝不用生效值顶替；模型行不携带顶层 `sysPrompt`。
- **别名行与池**：`AliasRow` 的 `declaration` 是本行声明面，`effective` 是合并赢家；`targets`、`pool`、`selectedTarget`、`target`、`available`、`health`、`fanIn` 均按生效面求值（层行 raw 池保留在 `declaration.targets`）。池状态按声明顺序为 `unknown-model` / `disabled` / `selected` / `not-reached`，`selected` 只按配置选择，不因健康重排；别名行 `health` 取生效选中目标，无选中目标时缺席，池条目的 `health` 取目标模型最终值。
- **层关系与组事实**：每行 `layer` 给出 `none` / `shadows` / `covers` / `covered`、计数及 `coveredBy` / `covered` / `takeover`；模型类别响应级 `groups` 只含有效成员 E≥1 的组，给完整 `members`（不因查询过滤截断、不按 `available` / 健康 / 只读过滤，含内置 / 合成 / 只读成员）、`activeMembers`（A，与 `members` 同序、不含失效 / 孤儿名）、`selection`（`{mode?, active?, configured}`）、`management`（`{kind, status, reference?, unlinkedCause?}`）、`selectionSource?`、`diagnostics`（组级机器诊断）、`available`、`triggers`（仅生效赢家声明 `false` 的成员，带声明层 `source` / `path?` / `route`）、`opaque` 与按请求空间计算的成员 `editable`，顺序不依赖语言环境；成员的 `declaredAvailable?` / `folded` / `effectiveDisabledBy` 与模型行、提示词继承投影来自同一构建，成员 `active` 标记是否在 A 中；`space=project|user` 只收窄成员 `editable`，不改变 E / A / 选择 / 管理归属 / 来源 / 诊断；别名类别省略 `groups` 与 `diagnostics`。
- **组选择读面**：`selection.mode` 是缺失记录按当前策略管理器默认解析后的有效 mode，`configured` 区分缺失按默认（`false`）与显式记录（`true`），`active` 仅在 `custom` 出现并原样保留持久名单（含失效项）；损坏 / 读取失败 / 无旧记录的 `unlinked` / 宿主无有效 mode，`corrupt-group-state`、`manager-failure` 等读取失败码与 `unlinked-owner` 区分；`unlinked` 旧 `selection` 可作历史展示但 A 为空、不参与激活 / 计数、不回落默认或内置通用管理器（ALL IN 开启时非宿主可被强制 A=E 并保留历史 mode / configured）；`selectionSource` 给显式记录的层 / 管理器指针（缺失按默认时给管理器指针，损坏 / 失败无源时缺席）。
- **管理归属读面**：`management.kind` 区分 `generic` / `provider` / `host`；`status` 取 `linked` / `unlinked` 或宿主状态 `host-owned` / `host-readonly` / `host-limited-write`；provider 归属以不透明引用对象 `reference: {id, apiVersion}` 暴露（不是裸 ID 字符串），`unlinkedCause` 给读时派生原因；宿主资源不派生 `unlinked`、不回落默认选择。
- **孤儿记录与顶层诊断**：无有效成员 E=0 的存储组态记录不会生成 `members: []` 伪组；顶层 `diagnostics` 含 `orphan-group-record` / `empty-group` / 失效名单项诊断及管理器列举失败；模型类别恒有 `diagnostics`（可为空数组），别名类别省略。
- **计数与可用性**：`counts` 含过滤前请求空间 / 类别 `total`、`visible` 以及三空间 × 两类别计数；`availability.spaces.project` 由解析后的项目根是否为 `null` 决定，`merged` / `user` 恒真；`availability.layers` 给每层 `present` / `models` / `aliases` / `dropped` 与已弃用层的机器诊断键（`code` / `messageKey?` / `params?`，不含文案）；`project` 无项目根时返回空行与零计数，不回退 `merged`；回显 `cwd` 与 `scope`。
- **健康装饰**：顶层 `healthObservation` 三态共享 `/chain`；只有 `ready` 才在模型行与池条目出现最终 `health`（`active` / `degraded` / `disabled`），空台账同样判 `active` / `disabled`；`unavailable` / `error` 时全部行（含 `available:false`）省略 `health`，配置轴仍完整；错误码为 `observation-read-failed` / `observation-invalid-shape`，不含异常文本或栈。
- **内容清单令牌**：清单覆盖 `cwd`、`scope`、完整规范查询回显、全部行（含声明 / 生效 / 池 / 指针 / 层关系 / 组事实）、计数、可用性、`groups`（含 `activeMembers` / `selection` / `management` / `selectionSource` / 组级 `diagnostics`）、顶层 `diagnostics` 与 `healthObservation.state` / `code`；`healthObservation.observedAt` 作为采集字段剔除，`sysPrompt` 在 entry ETag 精确覆盖时由该 ETag 代位、未被覆盖的层声明原文仍入清单。组选择 / 管理归属 / 诊断字段变化会改变 `/registry-view` 令牌；追加未分类字段（含组选择 / 诊断嵌套字段）会被守恒守卫拒绝（`ManifestFieldClassificationError`，宿主 500）。

### 4. 不变量与状态 / 生命周期

- **每请求现算、无缓存**：投影从同一代读取输入一次建请求内索引；不调用 catalog 合并、不读文件、不调用 assemblies、不缓存健康或投影结果；`invalidate()` 后下一次调用看到新一代。
- **令牌只随内容变**：成功写只在投影内容变化时改变清单令牌；`invalidate()` 清缓存但不推进令牌；304 仍重算投影与清单，只省 body；组选择 / 管理归属字段属于业务 / 展示字段，不做传输字段剔除。
- **查询与空间不截断组事实**：查询过滤 / 排序只作用于 `rows` 与 `counts.visible`，不改变 `groups`、组内 E / A / selection / management / 来源 / 诊断，也不改变 `counts.total` / `counts.spaces`；组选择读取与请求 space 无关（`space` 只影响成员 `editable`），`groups` 不随空间返回不同选择事实。
- **两轴分离**：`available` 是持久配置（含 catalog 装载期组折叠），`health` 是观测面就绪时的临时装饰；投影不写回 `available`、不丢行、不重排，也不参与写拒绝。
- **路线身份结构化**：行内 `route` / `effectiveRoute` / 池 `route` 都是 `{ provider, model }` 对象，内部以 resolve 的 `routeKey` 作无歧义键，禁止用拼接字符串当身份；`health` / fan-in / 组事实均按结构化路线求值。
- **类型单一来源**：DTO 只在 control 定义一次并由 `src/control/index.ts` type-only 导出；客户端旧推导与类型镜像已随 #196 删除，不新增生产双读或第二份行/查询规则。

### 5. 错误与失败语义

- **观测失败数据化**：注入闭包缺席为 `unavailable`，闭包抛错为 `observation-read-failed`，返回值或观测形状不符为 `observation-invalid-shape`；读取失败不使 `registryView` 或 `/chain` 失败（不转 503），行与 `healthObservation` 正常返回。
- **组选择 / 管理读取失败数据化**：策略管理器抛错 / 非法结果 / 损坏组态 / `unlinked` 归属 / 宿主所有都留在组级或顶层机器诊断与 `selection` / `management` 事实中，不使 `registryView` 失败；损坏与读取失败不静默按默认回退，`unlinked` 不回落内置通用管理器。
- **读面依赖失败冒泡**：agents / registry / 层读取本身失败时 Promise reject（由上层按统一错误映射处理）；投影自身不抛业务拒绝。
- **无隐藏合并**：`project` 空间无项目根不是错误也不是回退，`availability.spaces.project=false` 与空行/零计数是数据化答案。

### 6. 扩展点

- 新增行事实只在 `src/control/registry-relation.ts` / `registry-view.ts`、新增组事实只在 `src/control/model-group/group-facts.ts` / `src/control/model-group/read.ts` 的 DTO 与纯投影中落地，复用 contract 既有类型（`ModelDefinition` / `AliasDefinition` / `ModelDeclaration` / `AliasDeclaration` / `RouteHealth` / `ModelRoute` / `GroupSelectionSource` / `ManagementDiagnostic` / `PolicyManagerRef` / `HostResourceState`），不另造镜像；需要共享静态关系（索引、组事实、层事实、`aliases` / `fanIn` / `reach`）时由 control 层内复用 `src/control/registry-relation.ts`；组选择 / 管理归属的 I/O 只在 `src/control/model-group/group-read.ts`，由 core 同代读取传入，纯投影不读管理器。
- 新增查询轴、空间或可写性规则时同步 `RegistryViewQuery`、wire 校验票、纯求值器与 Reference / Learn；不要在客户端复制求值或组折叠规则。
- 观测来源只通过 `ControlDependencies.resolveObservations` 注入；策略管理器服务经 `ControlDependencies.resolvePolicyManagers` 读时解析（宿主 core 行提供 `policyManagers`），可选 owner 声明经 `resolveGroupSelectionOwner` 注入；宿主内部只读服务键在 `src/dsh/host/observation-reader.ts`，不进 `src/contract/service-keys.ts`。新增组选择 / 管理字段时同步 `src/control/read-manifest.ts` 分类与守卫测试、`docs/reference/control.md` 与 `docs/reference/client.md` 的边界说明，不在 `chunk-contracts` 重导出或镜像 DTO。

### 7. 示例或测试指针

- 调用方：`ControlCore.registryView` / `readRegistryView`（`src/control/core.ts`）与 wire `GET /agent-atelier/registry-view`（`src/dsh/host/wire.ts` 的 `handleRegistryView`）。
- 测试：`test/control-registry-view.test.ts`（三空间两类别行 / 关系 / 组事实 / 查询 / 可用性 / 健康装饰 / 只读与同代）、`test/control-registry-group-read.test.ts`（组选择 / 管理归属 / 来源指针 / 组与顶层诊断 / 损坏与失败 / unlinked 历史 / host / ALL IN / space 与查询不截断）、`test/registry-group-selection-state.test.ts`（客户端三态 E/A 边界与 DTO 边界守卫）、`test/registry-view-route.test.ts`（GET 无 marker/body、查询校验、坏 cwd、内容清单 ETag 随组选择字段变化 / `observedAt` 剔除与 `/state` / `/chain` 回归）、`test/read-manifest.test.ts`（清单分类 / 守恒 / 提示词代位 / 组选择与诊断字段）、`test/health-observation.test.ts`（观测接缝、`/chain` 与宿主读面）、`test/failures.test.ts` 与 `test/observations.test.ts`（阈值与台账纯规则）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[模型与别名 · 健康度](../learn/models.md#健康度)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)、[catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)
- [Control 核心接口参考 · ControlCore](./control.md#controlcore)、[Control 核心接口参考 · AgentChainReport](./control.md#agentchainreport)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## resolveGroupSelection

### 1. 一句话职责

`resolveGroupSelection` 是模型组组态的唯一纯解析核心：按有效成员 E、组态状态、管理器默认模式与 registry 级 ALL IN 开关求值有效 mode、`configured`、激活成员 A、失效名单项、孤儿标记、来源指针与机器诊断。

### 2. 定义 / 入口

- **定义**：`src/control/model-group/group-selection.ts`（`resolveGroupSelection`、`GroupSelectionResolutionInput`）；经模型组纯读窄入口 `src/control/model-group/read.ts` 与公共入口导出，`src/control/index.ts` 保持既有导出名。
- **消费**：模型组 `createPolicyManagement.readGroupSelection`、内置通用管理器 unlink 解析与 `src/control/model-group/group-read.ts` 的 `RegistryView` 组选择读面；写面（#265）复用同一函数，不在别处重写。

### 3. 行为契约

- 输入 `{ groupKey, effectiveMembers, state, defaultMode, managerId?, allIn? }`，输出 `GroupSelectionResolution`：`status`（`resolved` / `unlinked` / `corrupt` / `host` / `failed`）、`configured`、可选 `mode`、`active`（仅 `custom` 的持久显式名单）、`effectiveMembers`（E）、`activeMembers`（A，始终按 E 顺序）、`staleActive`、`orphan`、`source?`、`managerId?`、`allIn`、`unlinkedCause?` 与 `diagnostics`。
- 缺失按管理器默认（`configured: false`、`mode` 为默认）；显式记录规范化后标 `configured: true`；`custom` 只激活 `active ∩ E`。
- E 为空且有显式记录时标 `orphan: true` 与诊断 `orphan-group-record` / `empty-group`；失效名单项逐个产生 `stale-active-entry` 并保留在 `staleActive`。
- `corrupt` 无 `mode`、A=[]（`allIn` 时 A=E），不静默回退默认；`unlinked` 可保留旧 `mode` / `active` 作历史展示但 A=[]（`allIn` 时 A=E），不回落默认或内置通用管理器；`host` A=[] 且不受 ALL IN 强制；`failed` 无 `mode`、A=[]（`allIn` 时 A=E）。

### 4. 不变量与状态 / 生命周期

- 纯函数、确定性、无 I/O / 时钟 / 缓存；同一输入同结果，E 的顺序决定 A 与 `activeMembers` 顺序。
- ALL IN 只影响 A，不改变持久 `mode` / `configured` / `active`，也不是一种 `mode`。
- 不读管理器、不合并层；层与默认模式由调用方 / 策略管理器声明。

### 5. 错误与失败语义

- 不抛错；损坏 / `unlinked` / `host` / 读取失败都是数据状态与机器诊断；`allIn` 是显式逃生口，不代表损坏被当作缺失。

### 6. 扩展点

- 改变选择语义时只改这里及其调用方与测试；读面 `GroupSelectionFacts` 仅投影 `mode?` / `configured` / `active?` 与经 E 顺序交集后的 A，不在客户端反推 mode。
- 组键由 catalog `modelGroupOf` 给出，核心不限制物理形状；失效项 / 孤儿记录的清理归写面显式操作。

### 7. 示例或测试指针

- 测试：`test/group-selection.test.ts`（all/none/custom、失效项、孤儿、E===0、损坏、unlinked、ALL IN）、`test/control-registry-group-read.test.ts`（读面投影）、`test/policy-managers.test.ts`（路由读结果）、`test/control-group-selection-write.test.ts`（写面计划 / 报告）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[contract README](../contract/README.md)、[GLOSSARY](../../GLOSSARY.md)


## PromptLineageView

### 1. 一句话职责

`PromptLineageView` 是服务端提示词继承投影的只读 DTO：一次给出全部生效模型条目（含合成 `dsh-default`）、每个模型的层继承栈与原始 `sysPrompt`、写落点 / 只读原因、响应级 `scope` 与两层状态 / 计数 / 诊断，以及关联别名 / fan-in / 触达与可用性 / 组事实；它不跑装配、不读观测、不返回空态原因或译文。

### 2. 定义 / 入口

- **类型定义**：`src/control/prompt-lineage.ts`（`PromptLineageView`、`PromptLineageModel`、`PromptLineageLayer`、`PromptLineageLayerState`、`PromptLineageLayerCounts`、`PromptLineageDeclaration`、`PromptLineageDeclarationKey`、`PromptLineageDeclarationReadOnlyReason`、`PromptLineageWriteTarget`）；经 `src/control/index.ts` type-only 导出，不进 contract、不在 `chunk-contracts` 重导出或造镜像。
- **计算入口**：同文件纯投影 `projectPromptLineage(input)`；`ControlCore.promptLineage(options?)` 返回视图，`ControlCore.readPromptLineage(options?)` 返回视图与其内容清单令牌（同代输入模型的 `digests.entryETag` 构成精确代位表）。
- **共享核心**：同代索引、层可用性与原始诊断、`aliases` / `fanIn` / `reach` 来自 `src/control/registry-relation.ts`（与 `RegistryView` 共用），模型组 / 停用事实来自模型组纯读窄入口 `src/control/model-group/read.ts`；写能力来自 catalog 公共入口的 `src/catalog/model-entry.ts` 的 `modelLandingOf`。
- **接缝**：`ControlHandler.promptLineage(cwd, call?)` 返回 `EndpointRead<PromptLineageView>`（`{value, etag}`）；`src/dsh/host/endpoint.ts` 把它投影为 RPC strict descriptor / service，`src/dsh/host/wire.ts` 提供 GET `/agent-atelier/prompt-lineage`（只接受 `cwd`、带引号强 ETag / 精确 304）；客户端经 `PromptLineagePort` 与 `ReadTokenPort.readPromptLineage` 消费。DTO 仍只在 control 定义一次。

### 3. 行为契约

- **模型列表与顺序**：`models` 一次返回全部生效条目（`snapshot.models`，含合成 `dsh-default`），按名称 `zh-CN` 升序，并列按 `provider` 再 `model`；不带按模型查询、筛选或空间切换。
- **模型事实**：每条给 `name`、结构化 `route`、`available`、生效 `source` / `path?` / `sysPrompt?`，`readOnly` / `synthesized` 显式给出，`writeTarget` 仅可写时出现（`{ source, path }`，由 `modelLandingOf` 解析，不伪造内置 / 合成 / 无 path 条目落点）。`sysPrompt` 只给配置原文（保留 `{{provider}}` / `{{model}}`），缺席即不注入、不补空串、不替换或实例化。
- **层继承栈**：`declarations` 按固定层序 `project-dsh` → `user-dsh` → `built-in` 列出实际存在的声明，行键 `source:modelName`（不用下标或 `path`）；每条含原始 `declaration`、`source`、`path?`、`effective`（赢家以合并快照条目的 `source` 标定，不重新合并）、`editable`、`readOnlyReason?`（`shadowed` / `built-in` / `missing-path`）与 `synthesized`。被覆盖的更低层声明永久只读展示，不参与生效 `sysPrompt` 或可用性。仅当生效条目来自内置合成时补一条 `built-in` 声明；默认对匹配到已声明模型时只产生内置别名，不产生内置模型声明。
- **层状态与诊断**：`layers` 固定序数组 `project-dsh` → `user-dsh`，每条给 `source`、扫描时的 `path?`（`not-scanned` 缺席）、`state`（`not-scanned` / `missing` / `empty` / `declared` / `dropped`）、`counts { models, aliases }` 与 `diagnostics`。`missing` / `empty` / `declared` / `dropped` 由同代层快照的 `fileExists`、声明计数与按 `path` 归属的诊断派生；`root-unresolvable` 不作层状态，由响应级 `scope`（`cwd` 非空且 `projectRoot: null`）表达；层事实与 `scope` 同源：项目根为 `null` 时 `project-dsh` 为 `not-scanned`（无 `path`）且来自该层的声明不出现，不再输出与 `scope` 矛盾的项目层。层诊断直接复用 catalog `AliasDiagnostic`（保留 `message` 兜底），不重造键或文案。
- **关联与组事实**：每模型带 `aliases` / `fanIn`（`AliasDefinition[]`）与 `reach`（`ReachAgent[]`），与 `RegistryView` 模型行同值同序；同时带 `declaredAvailable?`、`declaredGroup?`（赢家原始声明 `modelGroup`，未声明时缺席，不回落模型名）、`modelGroup?`、`group`、`folded`、`effectiveDisabledBy`、`effort?`，与 `RegistryView` 模型行、组事实成员来自共享关系核心的同一模型组 / 停用事实构建。
- **响应级与排除项**：响应只带 `cwd`、`scope`、`layers`、`models`；不带响应级合并计数、`emptyReason`、译文、卡片模型、`health` / `healthObservation` / `hasIssues`、`scanId`、`assemblies` 或 `findings`。空态（无模型 / 仅合成模型 / 仅内置别名 / 只有别名无模型）由上述事实自然表达。
- **内容清单令牌**：清单含上述全部业务 / 展示字段；提示词载荷 `sysPrompt` 在同代有效入口 ETag 精确覆盖原文时由 entry ETag 代位（含模型与生效声明），被覆盖的低层声明若原文不同则保留原文；未分类字段触发 `ManifestFieldClassificationError`。

### 4. 不变量与状态 / 生命周期

- **纯读、同代**：经 `readControlInputs` 与 `snapshot` / `registryView` 读同一代输入（agents / alias snapshot / layers / diagnostics）；不重跑合并或组折叠，不读文件、不读时钟、不缓存、不写盘、不调用装配 / 预览 / 观测。与快照同生共灭：`invalidate()` 后下一次读取才换代。
- **令牌同代复用**：清单使用同代模型已算出的 `digests.entryETag`，不重新哈希提示词；`invalidate()` 清缓存但不推进令牌，写后仅当内容投影变化才改变令牌；304 仍重算清单只省 body。
- **坏层局部化**：`dropped` 层的声明不出现在继承栈，但其他正常层条目照常可写；DTO 不新增每模型坏层布尔或层 `writable`，写拒绝仍以写报告为准。
- **写面同源**：`readOnly` / `writeTarget` 与 `setSysPrompt` 等既有条目的写面解析共用 `modelLandingOf`；被覆盖低层声明没有按层编辑入口，`editable: false` 与机器原因就是唯一呈现。
- **类型归属**：DTO 仅在 control 定义一次并由 `src/control/index.ts` type-only 导出；客户端后续迁移只消费该 DTO，不再从 `snapshot.registryLayers` 推导层序、赢家、只读或排序。

### 5. 错误与失败语义

- **不制造领域拒绝**：投影本身不抛业务错误；层缺失 / 空 / 弃用都是数据（`state` 与 `diagnostics`），默认对缺席或仅合成模型也是正常数据。
- **依赖失败冒泡**：registry / agents 读取 Promise reject 由调用方按统一错误映射处理；不做隐藏合并或回退。
- **诊断不重写**：层诊断原样来自 catalog；`unparseable-registry` 没有 `messageKey` 时由保留的 `message` 兜底，不新开诊断码或文案键。

### 6. 扩展点

- 新增模型 / 层事实只在 `src/control/prompt-lineage.ts` 的 DTO 与纯投影落地，复用 contract 既有类型（`ModelDeclaration` / `AliasDefinition` / `AliasDiagnostic` / `ModelRoute` / `ReachAgent`）与 `src/control/registry-relation.ts` 及模型组纯读窄入口 `src/control/model-group/read.ts`；不要另起别名回指、fan-in、触达或组折叠算法。
- 写落点或只读语义变化先改 `modelLandingOf`，再由写面、`RegistryView` 与继承投影共用；不要在此 module 重写条件。
- 若未来需要逐模型健康或渲染后的提示词，必须先处理读令牌输入域与读面归属（健康归 `/chain` / 关系投影，替换后的系统提示词归 `/prompt-preview` 或新增装配投影），不要悄悄塞进本 DTO。

### 7. 示例或测试指针

- 调用方：`ControlCore.promptLineage`（`src/control/core.ts`）。
- 测试：`test/control-prompt-lineage.test.ts`（层状态与诊断 `message` 兜底、`fileExists` 驱动的 missing / empty、赢家 / 覆盖声明、原始与生效 `sysPrompt`、内置匹配与合成只读、写落点与实际 `setSysPrompt` 一致、坏层局部化、与 `RegistryView` 同值同序、不调用装配 / 观测且不写盘、同代与 `invalidate`）、`test/alias-registry.test.ts`（`fileExists`）、`test/model-entry.test.ts`（`modelLandingOf`）、`test/control-registry-view.test.ts`（共享核心回归）、`test/prompt-lineage-route.test.ts`（REST 接线 / 查询 / 强 ETag 304 / 写后变化 / 隔离）、`test/read-manifest.test.ts`（清单分类 / 守恒 / 提示词代位）、`test/endpoint-seam.test.ts`（双面 token / descriptor）、`test/control-rpc-surface.test.ts` 与 `test/control-client.test.ts`（客户端端口 / 三适配器契约）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[模型与别名 · 层](../learn/models.md#层)、[模型与别名 · 生效声明](../learn/models.md#生效声明)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [contract README](../contract/README.md)、[catalog README](../catalog/README.md)
- [Control 核心接口参考 · ControlCore](./control.md#controlcore)、[Control 核心接口参考 · RegistryView](./control.md#registryview)、[Control 核心接口参考 · modelLandingOf](./control.md#modellandingof)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## PromptLineagePort

### 1. 一句话职责

`PromptLineagePort` 是控制客户端上的可选提示词继承读取能力：一次调用传入通用调用选项，返回服务端 `PromptLineageView`；它不扩冻结的 `ControlClient`。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/prompt-lineage-port.ts`（`PromptLineagePort`）；经 `src/control/index.ts` type-only 导出；规范结构守卫 `isPromptLineageCapable` 为值导出。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回带此能力的结果；`ControlClientWithCapabilities` 也包含它。
- **对端**：`ControlHandler.promptLineage`；REST `GET /agent-atelier/prompt-lineage`（只接受 `cwd`）与 RPC `agent-atelier/promptLineage(cwd?, signal?)`。
- **UI 消费**：主壳经 `src/client/ui-core/prompt-lineage-request.ts` 的 `promptLineageHandlerOf` 把该能力绑定 `cwd` / `signal` 成 `RegistryViewProps.onPromptLineage`；系统提示词页卡片与模型详情提示词 / 新增校验 / 重映射候选消费 `PromptLineageView`，不复从 `ControlSnapshot` 推导。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；调用语义与 `ControlClientOptions` 一致（预取消检查、`cwd` 覆盖、错误映射）。
- HTTP 走 `GET /agent-atelier/prompt-lineage`（只发送 `cwd`，不带 mutation 头）；RPC 调命名空间 `promptLineage(cwd, signal)`；内存适配器直接委托 core 的 `readPromptLineage`；三者共享同一 DTO 与契约测试。
- 令牌读走 `ReadTokenPort.readPromptLineage(options?)`：HTTP 用 `ifNoneMatch` 发带引号条件请求，RPC 透传 `etag` 数据字段，内存返回 core 的内容清单令牌。

### 4. 不变量与状态 / 生命周期

- 可选能力、无内部缓存；每次调用独立请求，读面不写盘、不触发装配 / 预览 / 观测；DTO 只在 `src/control/prompt-lineage.ts` 定义。

### 5. 错误与失败语义

- 传输 / 协议失败（含 2xx 缺必填字段或形状不符）映射 `ControlClientError`；取消为 `AbortError`；查询参数非法由宿主 400 `invalid-request`。

### 6. 扩展点

- 新增继承读取能力先扩端口方法、各适配器与端口契约测试，再更新 `chunk-contracts` handler 与页面接线（已落 `PromptLineageHandler` 与 `promptLineageHandlerOf`）；不要在客户端从 `snapshot.registryLayers` 重算继承规则。

### 7. 示例或测试指针

- 测试：`test/prompt-lineage-route.test.ts`（REST 查询 / 只读 / 强 ETag 304 / 写后变化 / 隔离）、`test/endpoint-seam.test.ts`（双面同值令牌与 descriptor）、`test/control-rpc-surface.test.ts`（跨面令牌与条件请求）、`test/control-client.test.ts`（三适配器同一契约与 abort）、`test/prompt-lineage-request.test.ts` 与 `test/registry-prompts-view.test.tsx`（客户端页面接线与异步投影读取）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[PromptLineageView 参考](./control.md#promptlineageview)、[ReadTokenPort 参考](./control.md#readtokenport)、[client README](../client/README.md)

## AgentCollectionPayload

### 1. 一句话职责

`AgentCollectionPayload` 是 `GET /agent-atelier/agents` 的读资源集合响应：`cwd`、`scope` 与 `AgentResource[]`（仅元数据、服务端 `entryETag` 与 `chunks`、轻量 `diagnostics` 计数，不含正文）；它不计算摘要、不组装 entry，也不参与写面。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`（`AgentCollectionPayload` / `AgentResource`）；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.listAgents`、`ControlHandler.listAgents`；REST `GET /agent-atelier/agents` 与 RPC `agent-atelier/listAgents(cwd?, signal?)`；三适配器经可选 `AgentReadPort.listAgents` 消费。
- **客户端消费**：主壳 `src/client/ui-core/agent-list-request.ts` 的 `agentListHandlerOf` 把当前 `cwd` / `signal` 绑定为 `RegistryViewProps.onAgentList`；系统提示词页只用 `agents[].agentName` 生成预览名单，不读正文。

### 3. 行为契约

- `cwd` 是归一化后的软边界回显（缺失 / 坏值退用户全局），`scope` 与同代 `state` / 投影读面同源；`agents` 按服务端读取顺序给出，客户端不重排、不重算。
- 每个 `AgentResource` 是 `AgentDefinition` 去掉正文与 `digests` 后加服务端 `entryETag`、有序 `chunks` 与 `diagnostics: { errors, hints }`；`diagnostics` 两项始终存在（含 0）、为非负整数、不携带逐条明细，由同代 `agents` + `aliasSnapshot` + `agentDiagnostics` 经与 `/findings` 共用的纯计数 helper 得出（只计带 `agentName` 的 `agent-scan` 与 `cross-layer`；`unexpected-id` / `no-model-order` 归 hint、其余 agent-scan 归 error，cross-layer 按 `severity`；`registry-layer` 与无 `agentName` 的 finding 不计）；客户端不散列、不组装 entry、不把摘要当作规则。
- 集合行与详情（`AgentDetailPayload`）的 `diagnostics` 同值；完整 `/findings` 端点不变，`/agents` 查询仍只收 `cwd`（筛选 / 排序由客户端 `evaluateAgentQuery` 按计数求值，不下推服务端）；`/models`、`/aliases` 不加 `diagnostics`。宿主 strict result codec 校验集合每行与详情的 `diagnostics.errors` / `diagnostics.hints` 为非负整数，畸形结果被拒。
- 集合读是只读 GET：不要求 mutation marker / JSON content-type，不触发 `/invalidate`，无 HTTP ETag/304（缓存失效走消费方自己的读取状态机）。

### 4. 不变量与状态 / 生命周期

- DTO 无缓存、无内部状态；值由一次请求产生，不跨代复用；正文只在 chunk 子资源出现，不进入集合载荷。
- 可选能力边界：`AgentCollectionPayload` 只描述已成立形状，不做运行时校验；wire / 适配器的形状校验留在各自读器。

### 5. 错误与失败语义

- 传输 / 协议失败（含 2xx 缺必填字段或形状不符）由适配器映射为 `ControlClientError`；预取消 / 进行中取消为 `AbortError`；未知查询参数由宿主 400 `invalid-request`。
- 客户端读不到集合时如实呈现 loading / error（可重试）/ 未接线，不伪装成空列表，也不回落到 `ControlSnapshot`。

### 6. 扩展点

- 新增集合读资源先扩 DTO 与 `ControlCore` / handler / 三适配器，并同步 `AgentReadPort`、`AgentListHandler` 与 `agentListHandlerOf`；不要在 chunk 内直接构造 HTTP 请求或从快照推导名单。

### 7. 示例或测试指针

- 测试：`test/agent-read-port.test.ts`（内存 / HTTP / RPC 同值与 `diagnostics`、GET 查询与 abort）、`test/read-resources.test.ts`（REST/RPC 读资源镜像与计数口径、304 共存）、`test/host-result-codec-runtime.test.ts`（畸形 `diagnostics` 被宿主 strict codec 拒绝）、`test/agent-list-request.test.ts`（页面接线与缺省能力）、`test/registry-prompts-view.test.tsx`（预览名单四态、可中止、失败重试与选择校正）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AgentReadPort 参考](./control.md#agentreadport)、[ControlClient 参考](./control.md#controlclient)、[ReadTokenPort 参考](./control.md#readtokenport)、[control README](../control/README.md)、[client README](../client/README.md)

## AgentDetailPayload

### 1. 一句话职责

`AgentDetailPayload` 是 `GET /agent-atelier/agents/<provider>/<origin>/<name>` 与 RPC `agentDetail` 的父资源详情响应：`AgentResource` 元数据 + 服务端 `entryETag` / 有序 `chunks` + 轻量 `diagnostics` 计数 + 编辑器所需字节精确 `framing` 与 `blocks`（frontmatter / 原始 prose 块，包含文档正文），另带 `cwd` / `scope`；集合仍不含正文/块，`.../document` 资源已删除。

### 2. 定义 / 入口

- **类型定义**：`src/control/document/types.ts`（`AgentDetailPayload`；共享 `AgentResource` / `AgentDiagnosticsCounts` 等 DTO 仍在 `src/control/client-contract/read-resources.ts`，两模块直接 type-only 引用且单向：共享 DTO 不直接引 `document`；control 的运行期 + 纯类型导入图零强连通分量由矩阵守卫保证）；经 `src/control/index.ts` 以原导出名 type-only 导出；子层入口 `src/control/document/index.ts` 聚合。
- **服务端入口**：`ControlCore.agentDetail`、`ControlHandler.agentDetail`；REST `GET /agent-atelier/agents/<provider>/<origin>/<name>` 与 RPC `agent-atelier/agentDetail(providerId, origin, agentName, cwd?, signal?)`。
- **客户端消费**：三适配器经可选 `AgentResourceReadPort.readAgentDetail` 读取（#286 收窄后端口只保留 `readAgentDetail` / `readAgentChainReport` / `readAgentPromptPreview`；RPC 严格方法为 `agentDetail` / `agentChainReport` / `agentPromptPreview`）；编辑器 `use-agent-editor` 激活后只发一次 `readAgentDetail`，用 `framing` / `blocks` 组合文档、不再读 chunks、保存只消费 `doc.blocks`；chunk 端点失败不影响文档 ready 与编辑；资源写响应仍只返回不含 `framing` / `blocks` 的 `AgentResource` 表示。

### 3. 行为契约

- `cwd` / `scope` 与其它读面同代；`entryETag` 与 `chunks` 来自 catalog 读模型，`chunks` 按 slot 升序，agent 空正文仍为单槽 0 字节块；客户端不计算摘要、不组装 entry。
- `diagnostics` 继承 `AgentResource` 的同形状 `{ errors, hints }`（两项始终存在、非负整数、无逐条明细），与同范围集合行同值；宿主 strict result codec 同样校验详情字段。
- `framing` 为 `{ kind: 'plain' }` 或 `{ kind: 'fenced', opening, closing }`，`blocks` 为 frontmatter / 原始 prose 块（每块 `id` / `kind` / `file` / `text`）；两者按原始文件字节成块，未编辑的文档可逐字节往返，CRLF 保留。
- 集合 `GET /agent-atelier/agents` 仍不含 `framing` / `blocks` 与正文；REST 集合 chunks 数组路由已移除，单槽 `.../chunks/<slot>` 由 `ChunkPayload` 描述（RPC 保留 `agentChunks` / `modelChunks`）。Agent 父详情读是只读 GET，无 HTTP `ETag` / 304；未知三元身份 404 `not-found`，非法路径段 400，查询只收 `cwd`（重复 / 未知 400）。

### 4. 不变量与状态 / 生命周期

- DTO 无缓存、无内部状态；值由一次读取产生并和同代 `entryETag` / `chunks` 一致；控制器读父详情后以 `blocks` 作为编辑器唯一原始真相源，不另建 frontmatter 数据模型。
- **摘要原像同源**：同一响应里的 `blocks`、`entryETag` / `chunks` 索引与 chunk 读取面的 `text` / `etag` 必须来自同一注册表加载代际的同一文档快照；父详情单次读原文后以 `parseAgentDocument(raw).body`（trim 口径）与同代 `AgentDefinition.body` 逐字节比较（control 不重算 BLAKE3）。失配（payload 不等 / 解析 problems / 未闭合 fence）按 core 既有作用域失效语义失效一次（`projectRoot` null → 用户全局 `''`），重跑整组同代 `readAgentResourceInputs`（agents + alias snapshot + diagnostics counts）并重读文件一次、按同一身份重定位；仍失配抛 `DocumentContractError`（500 `internal`），不混发、无第二次重试。边界：仅外部改 frontmatter（payload 不变）且未失效时，元数据可落后于现读块；不引入 watcher / mtime / 逐请求 contentToken，刷新靠显式 invalidate / `DELETE /cache`、写成功、provider 变更、详情核验触发或重启。

### 5. 错误与失败语义

- 未知身份经 `ResourceNotFoundError` 映射 404；文件读不到时 `agentDetail` 与 `compose` 一样显式失败；同源核对仍失配或摘要形状违例（非单槽 / 非 0 槽）抛 `DocumentContractError`，经 wire / RPC / 内存适配器映射 500 `internal` / `agent-atelier/internal`；传输 / 协议失败由适配器映射 `ControlClientError`，取消为 `AbortError`。

### 6. 扩展点

- 新增编辑器原始文档信息须先扩展本 DTO 与 `composeAgentDocument` 的字节成块规则，并同步 host strict result codec（`framing` / `blocks` 校验）与三适配器；不要把正文塞回集合或写面孔径。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（父详情 `framing` / `blocks` 字节精确、计数与集合同值、集合不含块、删除 `/document` 404）、`test/control-document.test.ts`（#283 同源核对失败重试成功 / 仍失配 500 `internal` / 用户全局 `''` / 并发、单槽负例与空正文 / 模型缺 `sysPrompt`、chunk text-etag 关系）、`test/agent-resource-read-port.test.ts`（三适配器同值、跨来源同名夹具的 404 / abort / 503、畸形 2xx 详情响应字段校验 500 `internal`）、`test/result-validation.test.ts`（共享校验器字段路径负例、同一畸形 200 响应与宿主 codec 同错误）、`test/host-result-codec-runtime.test.ts`（畸形详情 `diagnostics` 被拒）、`test/agent-control-page.test.tsx`（编辑器单次 `readAgentDetail`、不请求 chunks、不请求 `/document`）、`test/rest-action-resources.test.ts`（REST 路由与严格身份）、`test/resource-write-face.test.ts`（写响应仍为旧资源表示）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [AgentResourceReadPort 参考](./control.md#agentresourcereadport)、[AgentResourceIdentity 参考](./control.md#agentresourceidentity)、[ChunkPayload 参考](./control.md#chunkpayload)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)

## ChunkPayload

### 1. 一句话职责

`ChunkPayload` 是一个提示词载荷分块：`{ slot, etag, text }`；RPC `agentChunks` / `modelChunks` 保留 `ChunkPayload[]` 裸数组（33 个 RPC 方法，无内置 HTTP 条件语义），单项 `agentChunk` / `modelChunk` 与 REST `.../chunks/<slot>` 返回同一形状的单个块；REST 集合式 `GET .../chunks` 裸数组路由已移除。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`（`ChunkPayload`）；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.agentChunks` / `modelChunks` / `agentChunk` / `modelChunk`、`ControlHandler` 对应方法与宿主 strict result codec；REST 仅保留单槽 `GET /agent-atelier/agents/<provider>/<origin>/<name>/chunks/<slot>` 与 `GET /agent-atelier/models/<modelName>/chunks/<slot>`（集合数组路由与 handler 已移除）；RPC 保留 `agentChunks` / `modelChunks` / `agentChunk` / `modelChunk`。
- **客户端消费**：`AgentResourceReadPort` 已删除 `readAgentChunks` 与 HTTP `readChunkPayloads`（不新增单槽客户端端口方法）；编辑器只读父详情 `blocks`，客户端 model 侧暂不提供内容读端口；RPC namespace 的 chunk 方法保留。

### 3. 行为契约

- `slot` 为非负整数且数组按 slot 升序；v1 单槽 `0`；`etag` 为不带引号的 `b3s:` 逻辑令牌，与服务端 `chunks[].etag` / chunk 槽位 ETag 同源；`text` 为槽位精确 UTF-8 文本（agent = 去 frontmatter 且 `trim()` 后的正文，model = 生效 `sysPrompt`）。
- 边界：agent 空正文为 `[{ slot: 0, text: '', etag: 'b3s:…' }]`；model 缺 `sysPrompt` 或空串为 `[]`。
- REST 集合数组端点已移除（GET 回 404）；`.../chunks/<slot>` 保持 `text/plain; charset=utf-8`、带引号强 `b3s:` ETag、精确 304 / 404 / 未知令牌 200、`Cache-Control: no-store`，非法槽位 / 身份 400/404，查询只收 `cwd`（重复 / 未知 400，软边界）。RPC `agentChunks` / `modelChunks` 仍为纯 JSON 数组（无 `{ cwd, scope }` 信封、无 HTTP `ETag` / 304 / 条件语义）。
- RPC 结果直接为裸 `ChunkPayload[]`；宿主 strict result codec 逐项校验数组（`slot` 非负整数、`etag` 非空 string、`text` string）；客户端 HTTP 读器同样逐项校验。两个面共享同一派生实现，不按 REST 路径派生 RPC 方法名。

### 4. 不变量与状态 / 生命周期

- 纯派生、无物化缓存、无副作用；每次读取从当前内容计算，不依赖先读详情；集合 / 详情只带 chunk 索引（`slot` / `etag`），完整 `text` 只在 chunk 资源出现。

### 5. 错误与失败语义

- 未知三元身份 / 模型名或槽位抛 `ResourceNotFoundError` → REST 404 / RPC `agent-atelier/not-found`；非法路径 / 查询 400 `invalid-request`；非数组或畸形数组在宿主编码路径以 `gateway/internal` 拒绝、HTTP 适配器映射 500 `internal`；取消为 `AbortError`。

### 6. 扩展点

- v1 只读、嵌套 chunk 与只读 chunk 标记不支持；新增槽位 / 数组契约须同步 `chunksPayloadOf`、REST 与 RPC 路由、宿主结果 codec、`ENDPOINT_OPERATIONS` 与三适配器；不要改变既有 `.../chunks/<slot>` 的 ETag / 304 语义。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（集合数组 404 / 单槽 ETag 304 / 404 / 405 / 400 / 软 cwd / RPC 保留数组与模型详情 ETag、`{value, etag}`）、`test/rest-action-resources.test.ts`（路由矩阵与 RPC 33 方法）、`test/endpoint-seam.test.ts`（严格 descriptor、模型详情 `{value, etag}` codec 与跨面同值 token）、`test/host-result-codec-runtime.test.ts`（畸形数组项与模型详情包装拒绝）、`test/agent-resource-read-port.test.ts`（三适配器文档读 / 其他读）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[编辑与写回 · 原文往返](../learn/writing.md#原文往返)
- [AgentDetailPayload 参考](./control.md#agentdetailpayload)、[AgentResourceReadPort 参考](./control.md#agentresourcereadport)、[AgentResourceIdentity 参考](./control.md#agentresourceidentity)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)

## AgentReadPort

### 1. 一句话职责

`AgentReadPort` 是控制客户端上的可选 agent 集合读取能力：`listAgents(options?)` 返回 `AgentCollectionPayload`；它不扩冻结的 `ControlClient`，也不把列表状态塞进客户端。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/agent-read-port.ts`（`AgentReadPort`）；经 `src/control/index.ts` type-only 导出；规范结构守卫 `isAgentReadCapable` 为值导出。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回带此能力的结果；`ControlClientWithCapabilities` 也包含它。
- **对端**：`ControlHandler.listAgents`；REST `GET /agent-atelier/agents` 与 RPC `agent-atelier/listAgents(cwd?, signal?)`。
- **UI 消费**：主壳 `src/client/ui-core/agent-list-request.ts` 的 `agentListHandlerOf` 把当前 `cwd` 与调用 `signal` 绑定到 `ControlClient` 的可选端口，生成 `RegistryViewProps.onAgentList`。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；调用语义与 `ControlClientOptions` 一致（预取消检查、`cwd` 覆盖、错误映射）。
- HTTP 走 `GET /agent-atelier/agents`（只发送软 `cwd` 查询，不带 mutation 头）；RPC 调命名空间 `listAgents(cwd, signal)`；内存适配器直接委托 core 的 `listAgents`；三者共享同一 DTO 与契约测试。
- 不写盘、不触发摘要重算、不读 `ControlSnapshot`；消费方在 chunk 私有读状态机里处理 loading / ready / error / 未接线与迟到丢弃。

### 4. 不变量与状态 / 生命周期

- 可选能力、无内部缓存；每次调用独立请求，可中止；`cwd` 缺失沿用客户端构造默认值，不编造路径。

### 5. 错误与失败语义

- 传输 / 协议失败映射 `ControlClientError`；取消为 `AbortError`；未知查询参数由宿主 400 `invalid-request`。

### 6. 扩展点

- 新增 agent 读能力先扩端口方法、各适配器与端口契约测试，再更新 `chunk-contracts` handler 与页面接线（已落 `AgentListHandler` 与 `agentListHandlerOf`）；不要在客户端从 `snapshot.agents` 推导名单。

### 7. 示例或测试指针

- 测试：`test/agent-read-port.test.ts`（三适配器同值 / GET 查询 / abort）、`test/control-client.test.ts`（适配器共享契约）、`test/agent-list-request.test.ts`（页面 handler 注入与透传）、`test/registry-prompts-view.test.tsx`（提示词页预览名单消费）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [AgentCollectionPayload 参考](./control.md#agentcollectionpayload)、[PromptLineagePort 参考](./control.md#promptlineageport)、[RegistryViewPort 参考](./control.md#registryviewport)、[control README](../control/README.md)、[client README](../client/README.md)

## GroupAvailabilityPort

### 1. 一句话职责

`GroupAvailabilityPort` 是控制客户端上的可选组可用性写能力（#269）：`applyGroupAvailability(request, options?)` 只提交 `group + action`（`open` / `close`），成功 / 幂等未变解析为 `GroupAvailabilityWriteReport`；它不扩冻结的 `ControlClient`，也不在客户端展开成员或拼 `edits[]`。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/group-availability-port.ts`（`GroupAvailabilityPort`）；经 `src/control/index.ts` type-only 导出；规范结构守卫 `isGroupAvailabilityCapable`（入参 `unknown`，谓词 `GroupAvailabilityPort`）与结果折叠 helper `groupAvailabilityResultOrThrow` 为值导出。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回带此能力的结果，`ControlClientWithCapabilities` 也包含它；三适配器跑同一契约测试。
- **对端**：`ControlHandler.applyGroupAvailability`；REST `PATCH /agent-atelier/model-groups/availability`（body `{ group, action }`、软 `cwd` 入 body，响应 `{ cwd, report }`）与 RPC 一元 `agent-atelier/applyGroupAvailability(request, cwd?, signal?)`。
- **UI 消费**：主壳 `src/client/ui-core/group-availability-request.ts` 的 `groupAvailabilityHandlerOf` 把当前 `cwd` 与调用 `signal` 绑定到可选端口，生成 `RegistryViewProps.onGroupAvailability`（只注入 models slice）。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；请求只含 `group` + `action`（不枚举成员、不拼 `edits[]`、无 `plan` / `stream` / `base`）；调用语义与 `ControlClientOptions` 一致（预取消检查、`cwd` 覆盖、错误映射）。
- 成功 / 幂等未变 resolve `GroupAvailabilityWriteReport`：顶层 `skipped`（只读成员 + `built-in` / `missing-path`）与可选 `unchanged`，`digests` 恒为 `[]`。
- 计划拒绝 400 `edit-rejected`（带 `rejections`），写阶段失败经 `foldWriteReport` 折叠为带完整 `report` 的 404 / 409 / 500 `ControlClientError`；信封非法 400 `invalid-request`；取消为 `AbortError`。
- 内存适配器委托 `ControlCore.applyGroupAvailability`；HTTP 走 `PATCH model-groups/availability`（marker + JSON content-type、响应校验 `group` / `action` / `results` / `digests` / `skipped` / `unchanged` 形状）；RPC 调一元命名空间方法并校验报告。

### 4. 不变量与状态 / 生命周期

- 可选能力、无内部缓存；每次调用独立请求，可中止；`cwd` 缺失沿用客户端构造默认值，不编造路径；不改 `available` 写入语义与组态。

### 5. 错误与失败语义

- 计划拒绝与写阶段失败都 reject `ControlClientError`（携带 `rejections` 或 `report`）；chunk 渲染在现有错误样式并列出逐条诊断；拒绝 / 失败不触发写后回读。

### 6. 扩展点

- 新的整组写能力先扩本端口、三适配器与端口契约测试，再同步 `GroupAvailabilityHandler` / 页面 binder 与 chunk 消费；不要在客户端枚举成员或按空间过滤。

### 7. 示例或测试指针

- 测试：`test/group-availability-port.test.ts`（三适配器同值、只发 `{ cwd, group, action }`、HTTP PATCH 与 mutation 头、计划拒绝 / 写失败 / abort / 非法信封）、`test/group-availability-request.test.ts`（页面 handler 注入与透传）、`test/registry-group-availability.test.tsx`（整组开关、写反馈与条件回读）、`test/control-group-availability.test.ts`（服务端写面）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [GroupAvailabilityWriteReport 参考](./control.md#groupavailabilitywritereport)、[ControlClient 参考](./control.md#controlclient)、[ControlClientWithCapabilities 参考](./control.md#controlclientwithcapabilities)、[control README](../control/README.md)、[client README](../client/README.md)、[dsh README](../dsh/README.md)

## ObservationResolver

### 1. 一句话职责

`ObservationResolver` 是注入 control core 的读时只读闭包类型：一次调用返回失败台账观测与注入时刻，或受控错误状态，或 `undefined` 表示观测面未挂载；它不拥有台账、不读时钟、不持久化，也不暴露写方法。

### 2. 定义 / 入口

- **类型定义**：`src/control/health-observation.ts`（`ObservationResolver`、`ObservationRead`、`ObservationResolution`、`HealthObservation`、`HealthObservationCode` 及解析函数）；类型经 `src/control/index.ts` type-only 导出，形状解析器 `parseObservationRead` 经同一入口值导出。
- **控制注入**：`ControlDependencies.resolveObservations`（`src/control/core.ts`）按读时解析；`resolveInjectedObservation` / `resolveExplicitObservation` 把结果规范为 `ResolvedObservation`，供 `ControlCore.registryView` 与 `chainReportFor` 共用。
- **宿主生产**：`src/dsh/host/observation-reader.ts` 的 `createObservationReader` 由 summon 行用同一 recorder 与 clock 建只读 `read()`；`createObservationResolver` 在宿主侧读时取内部服务键，经 control 公共入口的 `parseObservationRead` 做形状校验（不保留本地解析副本）并一次性 warn。

### 3. 行为契约

- 返回 `undefined` = `unavailable`（服务未挂载）；返回 `{ observations, observedAt }` 或 `{ state: 'ready', observations, observedAt }` = `ready`；返回 `{ state: 'error', code }` = `error`。
- `observations` 必须含 `routes` 数组，条目带 `route.provider` / `route.model` 字符串与合法可选数值字段；`observedAt` 必须是有限数字（epoch ms）。
- 闭包抛错映射为 `observation-read-failed`；闭包返回畸形值或观测形状漂移映射为 `observation-invalid-shape`；两种错误都只带机器码，不带异常文本 / 栈，不使读面请求失败。
- 每次 projection / chainReport 调用最多求值一次；显式 `ChainReportOptions.observations` / `now` 优先且不调用注入闭包；`composeSession` 不自动读闭包。

### 4. 不变量与状态 / 生命周期

- 闭包按读时解析：宿主行晚挂载、卸载或 HMR 时，下一次调用自然从 `unavailable` 进入 `ready` 或回到 `unavailable`；旧台账不缓存、不跨行合并。
- `ready`（含空台账）才带逐行 / 池 `health`；`unavailable` / `error` 下所有 `health` 缺席（含配置停用条目），配置轴照常。
- 观测只投影到读面，不写回 `available`、不参与写拒绝、不进入 `ControlSnapshot` / `/state`。

### 5. 错误与失败语义

- 解析层不把“未挂载”和“读取失败”混同：缺席闭包是 `unavailable`，抛错与坏形状是带 code 的 `error`；`error` 的 code 只允许 `observation-read-failed` / `observation-invalid-shape`。
- 宿主 `createObservationResolver` 对形状漂移或读取异常只 warn 一次（按闭包生命周期），后续调用仍返回对应 `error`；不改变路由状态码。

### 6. 扩展点

- 新观测状态或错误码：先改 `HealthObservationCode` / `ObservationResolution` 与校验，再同步 `HealthObservation`、宿主闭包、`/chain` / 投影消费与 Reference；不要让客户端从配置轴推导健康。
- 新宿主台账来源必须保持只读 `read()` 形状与单所有者语义，内部键留在宿主 bundle，不进入 `src/contract/service-keys.ts`。

### 7. 示例或测试指针

- 生产接线：`src/dsh/host/core.ts` 注入 `createObservationResolver(ctx, warn)`；`src/dsh/host/summon.ts` 用 `createObservationReader(failures, clock)` 提供内部服务键。
- 测试：`test/control-registry-view.test.ts`（注入三态与逐行 health）、`test/health-observation.test.ts`（共享形状 fixture 覆盖正常形状、缺失字段、坏 `observedAt` 与非法 route 并同时驱动 control 解析器与宿主 resolver、解析错误、warn 一次、summon 挂载 / 卸载 / HMR、`/chain` 与 `/state`）。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)、[模型与别名 · 健康度](../learn/models.md#健康度)
- [control README](../control/README.md)、[dsh README](../dsh/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)
- [Control 核心接口参考 · RegistryView](./control.md#registryview)、[Control 核心接口参考 · ControlCore](./control.md#controlcore)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## parseObservationRead

### 1. 一句话职责

`parseObservationRead` 解析一次健康观测读取的 `{ observations, observedAt }` 形状，是 control 观测接缝与宿主 `observation-reader` 共用的唯一形状解析器；它只判形状与有限时间，不读时钟、不映射错误状态。

### 2. 定义 / 入口

- **定义**：`src/control/health-observation.ts`；经 `src/control/index.ts` 值导出（不进入 `src/index.ts`）。
- **调用方**：`src/control/health-observation.ts` 的 `resolveInjectedObservation`，以及 `src/dsh/host/observation-reader.ts` 的 `createObservationResolver`（不再保留本地副本）。

### 3. 行为契约

- 输入须为对象：`observedAt` 是有限数字（epoch ms），`observations` 满足 `ChainObservations`（`{ routes: RouteObservation[] }`）；每条 route 的 `route.provider` / `route.model` 必须是字符串，可选 `lastFailureCode` 为字符串，可选 `lastFailureAt` / `failures` / `rateLimitStreak` / `rateLimitSince` 为有限数字。
- 合法形状返回携带同一 `observations` 引用与 `observedAt` 的 `ObservationRead`；缺失字段、坏 `observedAt`、非法 route 或非对象输入返回 `undefined`。
- 不改变、不补全输入字段；不读时钟、不访问服务、不抛错。

### 4. 不变量与状态 / 生命周期

- 纯函数、无状态、无 I/O；同一输入总是得到同一结果。
- 形状规则只此一份；control 观测接缝与宿主读取面复用本函数，不得另写本地解析副本。

### 5. 错误与失败语义

- 形状不符以 `undefined` 表达，不抛错；调用方负责映射受控错误态：control `resolveInjectedObservation` 与宿主 `createObservationResolver` 把 `undefined` 映射为 `observation-invalid-shape`，宿主读取抛错仍为 `observation-read-failed`。

### 6. 扩展点

- 新观测字段先在 `RouteObservation` / `ChainObservations` 与校验条件落地，再同步本解析器与共享 fixture 测试；不要在宿主或调用方另写字段校验。
- 新增观测来源保持 `{ observations, observedAt }` 读面；错误码映射留在调用方，不塞进本函数返回值。

### 7. 示例或测试指针

- 测试：`test/health-observation.test.ts`（共享形状 fixture 覆盖正常形状、缺失字段、坏 `observedAt` 与非法 route，同时驱动 control 解析器与宿主 resolver）、`test/control-registry-view.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)、[模型与别名 · 健康度](../learn/models.md#健康度)
- [control README](../control/README.md)、[dsh README](../dsh/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)
- [Control 核心接口参考 · ObservationResolver](./control.md#observationresolver)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## FailureRecorder

### 1. 一句话职责

`FailureRecorder` 是运行时失败台账的读写接口：按路线折叠失败信号与限流窗口，向链解析 / 健康投影提供 `ChainObservations`；它不持久化、不读时钟，写入与重置归 summon 行所有。

### 2. 定义 / 入口

- **类型定义**：`src/control/failures.ts`（`FailureRecorder`、`FailureSignal`、`FailureRequest`、`FailureSource`、`FailureClass`、`classify` 与 `createFailureRecorder`）；经 `src/control/index.ts` 导出。
- **写侧与读侧**：`src/dsh/host/failures.ts` 的两条事件腿写入 recorder；`src/dsh/host/observation-reader.ts` 的 `createObservationReader` 只暴露 `read()` 返回当前 `observations(observedAt)` 与同一时刻；`src/dsh/host/summon.ts` 的工具路径直接调用 `observations(now)` 并保持空台账 pre-R2 形状。

### 3. 行为契约

- `record(signal)` 总函数、不抛：不可归因的类丢弃；attempt 级只更新展示字段；terminal 请求按 `(sessionId, turn, step)` 去重；限流连续计数在窗口内累加，其他 terminal 请求打断 streak；计入类按类保留最大计数。
- `observations(now)` 按 routeKey 稳定排序，输出非零 failures、窗口内 rateLimitStreak / rateLimitSince 与展示字段；`reset(route?)` 删除单路线或清空全部台账与去重键。
- 路线键由 `routeKey({ provider, model })` 定义，不依赖拼接字符串；同路线多条目共享运行时条件，最终 `health` 仍逐条目按 `available` 门控由投影决定。

### 4. 不变量与状态 / 生命周期

- 每个 `createFailureRecorder()` 拥有独立内存台账；summon 行每次挂载新建一份，卸载 / HMR 后旧记录消失。
- recorder 不读时钟；信号 `at` 与判断窗口的 `now` 由接线 / 调用方注入，同一输入产生同一答案。
- `FailureRecorder` 是 control 公共面类型；宿主只读面只暴露 `read()`，不暴露 `record` / `reset`，也不持久化台账。

### 5. 错误与失败语义

- 记录器自身永不抛；接线可在事件边界防御性包裹，缺陷不会打断被观察请求。
- 无法分类或不属于路线证据的失败被丢弃而不是猜测降级；读取 / 投影异常由 `ObservationResolver` 映射为受控错误态。

### 6. 扩展点

- 新失败类或码：改 `classify` 与 `ACCOUNTED_CLASSES`，同步 `FailureClass`、contract 观测字段与测试；阈值规则留在 resolve，不在 control 复制。
- 新观测输出字段：在 `observations(now)` 投影并在 `ObservationResolver` 校验中同步，保持读面 DTO 只含纯数据。

### 7. 示例或测试指针

- 测试：`test/failures.test.ts`（分类、attempt / terminal、去重、限流窗口、reset）、`test/failures-wiring.test.ts`（宿主写侧接线）、`test/health-observation.test.ts`（只读 handoff 与时钟）、`test/control-failures.test.ts`（进入链解析）。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)、[模型与别名 · 健康度](../learn/models.md#健康度)
- [control README](../control/README.md)、[resolve README](../resolve/README.md)、[dsh README](../dsh/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [Control 核心接口参考 · createFailureRecorder](./control.md#createfailurerecorder)、[Control 核心接口参考 · ObservationResolver](./control.md#observationresolver)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## ControlClient

### 1. 一句话职责

设置页消费的客户端控制端口：七个 edits-in / reports-out 的操作，由内存、HTTP 与 RPC 三个适配器共同实现；它不暴露宿主侧的 `plan(doc, edits)` / `commit(plan)` 配对形态，也不要求任何宿主导入。

### 2. 定义 / 入口

- **接口定义**：`src/control/client-contract/call-contract.ts`（含 `ControlClientOptions`；`MemoryControlClientOptions` 仍在 `src/control/client.ts`）；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **实现**：内存适配器 `createMemoryControlClient()`（`src/control/client.ts`）；HTTP 适配器 `createHttpControlClient()`（`src/control/client-contract/http-client.ts`）；RPC 适配器 `createRpcControlClient()`（`src/control/client-contract/rpc-client.ts`，浏览器安全、运行期零宿主包，消费连接器传入的 Remote 实例）。冻结的七个 legacy 成员在 HTTP / RPC 上由显式兼容外层 `http-legacy.ts` / `rpc-legacy.ts` 承载，legacy 路由与响应不变，新能力路径不调用 legacy 成员，不建跨传输 legacy 抽象；内存适配器留在父层 `src/control/client.ts`。
- **可选预览能力**：`PromptPreviewPort`（`src/control/client-contract/preview.ts`，规范守卫 `isPromptPreviewCapable`），不改冻结的 `ControlClient` 成员表。
- **可选关系投影能力**：`RegistryViewPort`（`registryView(query, options?)`）与规范守卫 `isRegistryViewCapable`（`src/control/client-contract/registry-view-port.ts`）；三个适配器都实现它，仍不改 `ControlClient` 成员表。
- **可选提示词继承能力**：`PromptLineagePort`（`promptLineage(options?)`，`src/control/client-contract/prompt-lineage-port.ts`，规范守卫 `isPromptLineageCapable`）；三个适配器都实现它，仍不改 `ControlClient` 成员表。
- **可选读面令牌能力**：`ReadTokenPort`（`src/control/client-contract/read-token-port.ts`，规范守卫 `isReadTokenCapable`）提供 `readSnapshot` / `readRegistryView` / `readPromptLineage`；值为不透明内容清单令牌，HTTP 按 `ifNoneMatch` 发带引号条件请求，RPC 透传服务端 `etag` 数据字段，内存直接委托 core 返回 fresh + token，跨面同内容同值。
- **可选组选择写能力**：`GroupSelectionPort`（`src/control/client-contract/group-selection-port.ts`）提供 `planGroupSelection(request, options?)` 与 `applyGroupSelection(request, options?)`（成功返回 `GroupSelectionWriteReport`、非成功按共享映射抛 `ControlClientError`）；三个适配器都实现，`isGroupSelectionCapable` 结构判定；不扩冻结 `ControlClient` 成员表。HTTP 走 `PATCH model-groups/selection` 与 `POST model-groups/selection/plan`，`mode: 'stream'` 一元降级；内存 / RPC 支持 `onFrame` 帧回调，RPC 走 strict stream descriptor（`accepted → committed → state`）。
- **可选组可用性写能力（#269）**：`GroupAvailabilityPort`（`src/control/client-contract/group-availability-port.ts`）提供 `applyGroupAvailability(request, options?)`（成功 / 未变返回 `GroupAvailabilityWriteReport`；计划拒绝 400 `edit-rejected` + `rejections`、写阶段失败带 `report` 的 `ControlClientError`）；三个适配器都实现，`isGroupAvailabilityCapable` 结构判定；不扩冻结 `ControlClient` 成员表。HTTP 走 `PATCH model-groups/availability`，RPC 调一元 `applyGroupAvailability`，内存委托 core。
- **可选资源写能力（#261）**：`ResourceWritePort`（`src/control/client-contract/resource-write-port.ts`，规范守卫 `isResourceWriteCapable`）提供 `planAgentWrite` / `applyAgentWrite`、`planModelWrite` / `applyModelWrite`、`planAliasWrite` / `applyAliasWrite` 六个显式方法；`ResourceWriteOutcome<Resource>` 为判别联合：200/201 必带 `resource`（可带 `unchanged: true`），204 无 `resource` 且 `unchanged: false`；三适配器不再补读 detail / list，不扩冻结的 `ControlClient` 成员表。
- **全能力聚合**：`ControlClientWithCapabilities`（`src/control/client-contract/capabilities.ts`）是唯一全能力聚合（冻结 `ControlClient` + 全部 10 个可选端口，含 `GroupSelectionPort`），三适配器、连接器与契约夹具返回此类型；它不是结构守卫，运行期仍用各端口规范守卫。
- **wire 对端**：`src/dsh/host/wire.ts` 的精确路由；路径清单以 `CONTROL_ROUTE_PATHS` 为准。

### 3. 行为契约

| 方法 | 语义 |
| --- | --- |
| `snapshot(options?)` | 返回 `ControlSnapshot`；内存直接取 core 快照，HTTP/RPC 组合 `state`、`agents`、`models`、`aliases`、`findings`、`assemblies`、`registry-layers`、`prompt-lineage` 八个读面（不取 agent 正文，不算摘要、不组装 entry）。 |
| `compose(agentName, options?)` | 返回 `ComposedAgentDocument`；HTTP 走 `POST compose`。 |
| `chainReport(agentName, options?)` | 返回 `AgentChainReport`；链耗尽是数据，永不 404；HTTP 走 `POST chain`。 |
| `plan(agentName, edits, options?)` | 返回 legacy `WritePlan`（无 `base` / `editIndices` / 拒绝 `file`），目标文档只由 `edits[].agentName` 决定，未知 agent 等拒绝是数据（组内原下标、未知 agent 逐笔），不写盘；`agentName` 是冻结签名的兼容位（忽略、待退役）；HTTP 走 `POST plan`。 |
| `commit(edits, options?)` | 返回 legacy 投影的带必填 `WriteReport.digests` 报告（不新增 `editIndices` / `unchanged`）；计划含任何 rejection 时以 `edit-rejected` 拒绝；HTTP 走 `POST commit`；状态折叠与 `reportOrThrow` 使用 `foldWriteReport`。 |
| `applyRegistryEdit(edit, options?)` | 返回 legacy 单行带必填 `WriteReport.digests` 的报告；委托统一内核但保留旧投影（`remapAlias` 未知目标为 `invalid-edit` 拒绝行，绝不暴露 400 `edit-rejected`）；HTTP 走 `POST registry`。 |
| `invalidate(options?)` | 按 `options.cwd` 软边界作用域清缓存（缺失 / 坏 / 不存在 cwd 走用户全局 `''`），使该作用域下一次读取重扫；内存委托 core 作用域失效，HTTP 发 `DELETE /cache?cwd=…`（用户全局不带 cwd），RPC 传 `invalidate(cwd?, signal?)`；不推进任何内容清单令牌。 |
| `planGroupSelection(request, options?)` | 组选择计划（可选能力，见 `GroupSelectionPort`）：返回 `GroupSelectionPlan`（`selection?` / `effectiveMembers` / `rejections` / `base` / `unchanged`）；HTTP 走 `POST model-groups/selection/plan`，RPC 调 `planGroupSelection`，内存委托 core。 |
| `applyGroupSelection(request, options?)` | 组选择 apply（可选能力）：成功 / 未变返回 `GroupSelectionWriteReport`；`stale-plan` 409、计划拒绝 400 `edit-rejected`（带 `rejections`）、管理器失败经共享折叠映射；RPC / 内存 `mode: 'stream'` 逐帧回调 `accepted → committed → state`（仅原子写成功 + 写后回读成功才发 `committed`），REST 只回终态结果。 |
| `applyGroupAvailability(request, options?)` | 组可用性 apply（可选能力，见 `GroupAvailabilityPort`）：只提交 `{ group, action }`（`open` / `close`，不枚举成员、不拼 `edits[]`）；成功 / 幂等未变返回 `GroupAvailabilityWriteReport`（顶层 `skipped` / `unchanged`、`digests: []`）；计划拒绝 400 `edit-rejected` + `rejections`、写阶段失败带完整 `report` 的折叠错误；RPC 调一元 `applyGroupAvailability`，HTTP 走 `PATCH model-groups/availability`，内存委托 core。 |

可选 `ResourceWritePort`（三适配器共同实现）：`planAgentWrite(target, edits, options?)` / `applyAgentWrite(target, edits, options?)`、`planModelWrite(modelName, edits, options?)` / `applyModelWrite(...)`、`planAliasWrite(alias, edits, options?)` / `applyAliasWrite(...)`；`target` 为 `{ providerId, origin, agentName }`。`plan*` 调只读写计划资源（HTTP `POST .../write-plans`）或 RPC plan 方法，返回带 `base` 的 `WritePlan`，不接收 / 不校验 `base`（options 的 base 被忽略）；`apply*` 校验 `options.base`（由 `ResourceWriteOptions` 携带），成功返回 `ResourceWriteOutcome`。HTTP 适配器按资源与编辑种类派生方法：agent 恒 PATCH；model / alias 含删除编辑走 DELETE、含新增编辑走 POST、否则 PATCH，响应状态与结果一致。#293 / #307 起 apply 成功必须携带服务端薄资源表示（agent 恒有；model / alias 非 DELETE 必有、DELETE 缺席），三适配器按方法检查存在 / 禁止与 `result-validation` 形状，缺 / 畸形 / DELETE 带表示按 500 `internal`，且不再调用 `agentDetail` / `modelDetail` / `listAliases` 补读。

- `ControlClientOptions`：`cwd?`、`signal?`；`ResourceWriteOptions` 追加可选 `base?`。调用级 cwd 优先级由共享纯模块 `src/control/client-contract/call-scope.ts` 的 `resolveCallCwd` 统一为「调用 `cwd` → 构造选项 `cwd` → 组请求 `cwd`」（内存最后按软边界归一为 `null` 即 user-global）；`GET state` 仅在 `cwd !== undefined` 时带查询参数，POST 在 `cwd` 已定义时把 `cwd` 合并进 body（未定义则省略，由宿主默认处理）；新的资源写 PATCH / POST / DELETE 与 `.../write-plans` 把 `cwd` 放严格查询、body 只带 `edits[]`（apply 另带可选 `base`）。
- 取消：每个方法调用前检查 signal，已取消抛 `abortError()`（`name === 'AbortError'`）；内存适配器在 await 前后重复检查，HTTP 适配器在请求前、fetch 后、读 body 后检查并透传 signal。
- 内存适配器：`compose` / `chainReport` 捕获 core 错误经 `composeError` 转为 `ControlClientError`（未知 agent 404 `not-found`，其余 500 `internal`）；`plan` 复用 `planDirtyEdits` 按编辑的 `agentName` 分组规划（与 `commit` 同源，忽略首参兼容位）；`commit` 先 `planDirtyEdits`，有拒绝抛 `ControlClientError(400, 'edit-rejected', first.message, { rejections })`，否则以同一 scope 调 `core.commit(plan, scope)` 后 `reportOrThrow`；`applyRegistryEdit` 走 `reportOrThrow`；core 的写后摘要失败经 `client-errors.ts` 的共享 `writeInternalError` 显式转为 `ControlClientError(500, 'internal')`（无残缺 report）；资源写失败经共享 `resourceWriteError` 归一，结果经 `resourceWriteOutcomeOf` 拼装。
- HTTP 适配器：方法联合为 `GET` / `POST` / `PATCH` / `DELETE`，全部非 GET 请求带 `content-type: application/json` 与 marker 头；响应体空串按 `{}`；非法 JSON / 非对象 / 缺必需字段都抛 `ControlClientError`；legacy `commit` / `applyRegistryEdit` 的成功响应在 `http-legacy.ts` 经 `readWriteReport` 校验 `report.results` 与必填 `report.digests` 形状（缺失/乱序/非法条目为 500 `internal` 协议错误），摘要只作不透明数据透传、不重新计算或重排；资源写路径段用 `encodeURIComponent` 编码，`.../write-plans` 响应返回 `WritePlan` 本体并校验必填 `base` 与 `entries` / `rejections` 数组；非 2xx 由 `errorFromBody` 还原 `status` / `code` / `message` / `rejections` / `report`。组选择 / 组可用性共享纯转换（元数据提取、错误→终态结果、帧拼装、报告形状判定）来自 `group-selection-client.ts`。
- 资源写：三个适配器共享同一契约（`test/resource-write-port-contract.test.ts`）；内存适配器把 `InvalidWriteRequestError` 映射为 400 `invalid-request`、把 `stale-plan` 映射为 409 `stale-plan`、把 `plan-rejected` 映射为 400 `edit-rejected` + `rejections`、写阶段失败经 `foldWriteReport` / `reportOrThrow` 映射为带 `report` 的 `ControlClientError`；HTTP 适配器在 204 返回无 resource 的结果，在 200 / 201 解析表示并剥离顶层 `unchanged`，通过 marker / content-type 围栏覆盖 PATCH/DELETE；RPC 适配器调 `plan*/apply*Write`，成功后经 `agentDetail` / `modelDetail` / `listAliases` 读取服务端表示（不计算摘要），`reportOrThrow` 校验成功报告，并映射 `agent-atelier/stale-plan` / `invalid-request` 错误码。
- 预览：内存适配器仅当注入 `preview` 回调时提供 `promptPreview()`，否则抛 503 `unavailable`；HTTP 适配器走 `POST prompt-preview` 并用 `previewViewOf` 搬入渲染信封。
- 关系投影：内存适配器调用 `ControlCore.registryView(query, scopeOf(options))`（已预取消检查）；HTTP 适配器走 `GET registry-view`，严格序列化 `cwd` / `space` / `kind` / 可选 `text` / `onlyIssues` / `sort` / `direction` 查询串，不带 mutation marker / content-type / body，回答直接作为 `RegistryView` 返回。
- 组可用性写：三适配器只提交 `{ group, action }`（不枚举成员、不拼 `edits[]`）；内存把 `InvalidWriteRequestError` 映射为 400 `invalid-request`、`plan-rejected` 映射为 400 `edit-rejected` + `rejections`、写阶段失败经 `foldWriteReport` 映射为带 `report` 的 `ControlClientError`；HTTP 走 `PATCH /agent-atelier/model-groups/availability`（marker + JSON content-type、`cwd` 入 body，响应 `{ cwd, report }` 并校验报告形状）；RPC 调 `applyGroupAvailability(request, cwd, signal)`，服务端把计划拒绝 / 写阶段失败翻成 `RemoteError`。
- 提示词继承投影：三个适配器都实现 `promptLineage(options?)`；内存适配器直接委托 core，HTTP 适配器走 `GET prompt-lineage`（只附 `cwd`，不带 mutation marker / content-type / body），RPC 适配器调命名空间 `promptLineage(cwd, signal)`；令牌读统一走 `readPromptLineage`。
- 读资源组合：HTTP 走 `GET /agents`、`/models`、`/aliases`、`/findings`、`/assemblies`、`/registry-layers`；RPC 调同名命名空间方法；legacy `snapshot()` 经 `legacy-snapshot.ts` 的 `composeControlSnapshot` 用服务端 `entryETag` / `chunks` 与 `prompt-lineage` 的 `sysPrompt` 组合 `ControlSnapshot`。`read-resources.ts` 只保留读资源 DTO 与 `agentResourceOf` / `modelResourceOf`，不再导出 / 导入快照组合。

### 4. 不变量与状态 / 生命周期

- 三个适配器是同一个契约的三实现：同一输入应在状态码、错误码、报告与拒绝列表上给出相同结果（新能力契约套件 `test/control-client.test.ts` 同时跑内存 / HTTP / RPC；legacy `ControlClient` 七成员兼容组在 `test/control-client-legacy.test.ts`）。
- 客户端不计算 BLAKE3、不组装 entry ETag、不补造摘要；`WriteReport.digests` 只原样透传服务端值。
- `ControlClient` 成员表冻结为七个；新增能力通过独立可选能力端口扩展，不往接口里加成员；每个端口导出规范 `is<Capability>Capable` 结构守卫，浏览器 binder 经精确窄入口消费守卫与 `Pick` 切片（共享 `methodSliceOf`），不复制本地接口或守卫；唯一全能力聚合 `ControlClientWithCapabilities` 仅用于三适配器 / 连接器 / 契约夹具类型汇合，不是结构守卫。客户端不计算摘要、不组装 entry，也不使用 `If-Match` 或条件写。共享纯逻辑集中在 browser-safe `client-contract`（`call-scope` / `group-selection-client` / `resource-write-port` / `client-errors` / `result-validation`），传输细节留在 HTTP / RPC 适配器；`legacy-snapshot.ts` 只准 legacy `snapshot()` 路径与兼容测试导入（矩阵守卫强制）。
- 读操作不写盘；`plan` 不写盘；`commit` 遇拒绝整体不写。
- 适配器均 Node-free（`src/control/client-contract/client-errors.ts`、`http-client.ts`、`http-legacy.ts`、`rpc-client.ts`、`rpc-legacy.ts`、`legacy-snapshot.ts`、`call-scope.ts`、`group-selection-client.ts` 与 `read-resources.ts` 不 import `node:*`），浏览器 bundle 与 `test/` 可共用；作用域 `invalidate` 只清对应 key，下一次读才重扫，其他作用域缓存保持。

### 5. 错误与失败语义

- 失败提交、失败 registry 编辑、组选择失败、组可用性失败、失败资源写与协议错误 reject 为 `ControlClientError`：带 `status`、`code`、`message`（由 `foldWriteReport` / `foldGroupSelectionReport` 的全局严重度与决定层首条失败行给出），可选 `rejections`（commit / 组选择 / 组可用性 / 资源计划拒绝）与 `report`（写回报告）；组选择 `stale-plan` 为 409 `stale-plan`（无 report）；组可用性计划拒绝为 400 `edit-rejected` + `rejections`，写阶段失败为带完整 `report` 的 404 / 409 / 500；资源写额外有 400 `invalid-request`、409 `stale-plan`（零写无 report）与 400 `edit-rejected`。
- 写后摘要读取/重算失败是显式内部错误：直接调用 core 时 reject 原始内部错误；经 wire 为 500 `internal`（无 report）；经 RPC 为 `agent-atelier/internal`（details 无 report）；经内存 / HTTP / RPC 客户端折为 `ControlClientError(500, 'internal')` 且 `report` 缺席，绝不返回带残缺摘要的 200 报告。
- `compose` / `chainReport` 的未知 agent 经三适配器统一为 404 `not-found`（客户端仍走旧兼容路由；服务端规范资源的严格三元身份未知同样 404）；`plan` 的未知 agent 是 `WritePlan.rejections` 数据；链耗尽在 `chainReport` 是 200 数据；abort 是独立 `AbortError`，不属于 `ControlClientError`。
- HTTP 2xx 但响应体缺 `snapshot` / `document` / `report` / `plan` / `exhausted` 字段或类型不符 → `ControlClientError(500, 'internal')`；非 2xx 的 `code` 默认表：400 `invalid-request`、401 `unauthorized`、403 `forbidden`、404 `not-found`、409 `conflict`、413 `payload-too-large`、415 `unsupported-media-type`、499 `aborted`、其余 `internal`。
- 三个适配器的 `plan` 统一走 `planDirtyEdits` 语义：未知 agent、首参与编辑失配、跨 agent 混合编辑都以同一 `entries` / `rejections` 返回，不再有 404 分支。

### 6. 扩展点

- 新增操作是对冻结接口的破坏性变更：优先作为独立可选能力端口扩展（模式同 `PromptPreviewPort` / `RegistryViewPort` / `PromptLineagePort` / `ReadTokenPort` 等，配规范结构守卫与三适配器），再更新全能力聚合 `ControlClientWithCapabilities`；同时需新增 wire 路由（`CONTROL_ROUTE_PATHS` + dispatcher + 信封校验）与适配器实现（HTTP 与 RPC 两个面共享同一 handler）。
- 构造注入：内存适配器注入 `ControlCore` 与可选 `preview` 回调；HTTP 适配器 `HttpControlClientOptions` 支持 `baseUrl`、`cwd`、`fetchImpl`、`headers`。
- 不要在浏览器适配器引入宿主服务或 `node:*` 模块；不要在适配器里重写领域规则。

### 7. 示例或测试指针

- 调用方：`src/client` 设置页数据层、`src/client/ui-core/registry-writes.ts`、`test/` 三适配器契约套件。
- 测试：`test/control-client.test.ts`（三适配器新能力契约：promptLineage / readPromptLineage / readSnapshot / 诊断读面 / 预览与 abort）、`test/control-client-legacy.test.ts`（冻结 `ControlClient` 七成员兼容组：snapshot / compose / chainReport / plan / commit / applyRegistryEdit / invalidate 与旧路由语义）、`test/legacy-snapshot.test.ts`（legacy 快照组合与导入隔离）、`test/call-scope.test.ts`、`test/group-selection-client.test.ts`、`test/client-contract-helpers.test.ts`（共享纯模块单测）、`test/resource-write-port-contract.test.ts`（三适配器资源写 plan / apply / unchanged / stale-plan / 冲突 / 部分失败 / abort / 非 GET 围栏）、`test/control-write-digests.test.ts`（HTTP 缺 digests 拒绝与不透明透传）、`test/control-write-digest-failures.test.ts`（内存客户端失败折回）、`test/control-rpc-surface.test.ts`（令牌透传与失败映射）、`test/prompt-lineage-route.test.ts`（继承读面 REST 接线）、`test/prompt-preview-port.test.ts`（预览能力切片）、`test/registry-view-port.test.ts`（关系投影能力与 GET 查询串）、`test/host-wiring.test.ts`、`test/registry-writes.test.ts`、`test/resource-write-face.test.ts`（REST 写路由 / 写计划资源 / 错误与围栏）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [client README](../client/README.md)、[dsh README](../dsh/README.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)

## WriteRejectionCode

规划拒绝码联合：`unknown-agent`、`unknown-block`、`invalid-field`、`unparseable-frontmatter`、`invalid-edit`、`not-found`、`read-only`、`invalid-content`、`io-error`，以及组选择 / 组可用性扩展码 `invalid-group-key`、`invalid-group-entry`、`unknown-group`、`orphan-group-record`、`unknown-layer`、`unlinked`、`host-owned`、`capability-missing`、`manager-failure`、`manager-unknown`、`corrupt-group-state`、`unavailable-layer`、`invalid-selection`；定义在 `src/control/write-kernel/write-contract.ts`，经 `src/control/index.ts` 导出。

- #266 组可用性写面复用既有 `invalid-group-key` / `not-found` / `read-only`，不新增拒绝码；`conflict` 只属于提交失败（`WriteFailureCode`）。

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[WriteRejection 参考](./control.md#writerejection)、[control README](../control/README.md)

## WriteRejection

### 1. 一句话职责

规划阶段拒绝某一条编辑的数据行：拒绝码、可读文案、原始编辑下标与可选的诊断键 / 参数；是数据，不是异常。

### 2. 定义 / 入口

- **类型定义**：`src/control/write-kernel/write-contract.ts`（含 `WriteRejectionCode`）；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
 - **生产者**：`planDocumentEdits()`（`src/control/write-kernel/writes.ts`）、`planRegistryResource()`（`src/control/write-kernel/registry-edit.ts`，经 `planResourceEdits` 暴露）、`planDirtyEdits()`（`src/control/legacy-writes.ts`）、`ControlCore.planResource` / `applyResourcePlan`。
 - **承载与消费**：`WritePlan.rejections`；资源 `applyResourcePlan` 的 `plan-rejected` 结果；wire `POST /commit` 的 400 `rejections` 字段与旧 `/registry` 的单行报告投影；客户端 `commit` 的 `ControlClientError.rejections`；UI 按 `editIndex` 对应回编辑。

### 3. 行为契约

 - 继承 `DiagnosticWire<WriteDiagnosticKey>`：除 `code` / `message` / `editIndex` 外，带可选 `messageKey`、`params` 与可选 `file`（仅计划阶段已解析目标文件时出现；旧 `/plan` 的 legacy 投影不带 `file`）。
 - `WriteRejectionCode` 组选择扩展：除文档规划码 `unknown-agent`、`unknown-block`、`invalid-field`、`unparseable-frontmatter` 与 registry 计划码 `invalid-edit`、`not-found`、`read-only`、`invalid-content`、`io-error` 外，新增 `invalid-group-key`、`invalid-group-entry`、`unknown-group`、`orphan-group-record`、`unknown-layer`、`unlinked`、`host-owned`、`capability-missing`、`manager-failure`、`manager-unknown`、`corrupt-group-state`、`unavailable-layer`、`invalid-selection`（对应 `diagnostic.write.*` 闭集槽位；组选择拒绝 `editIndex` 为 0，并可带 `groupKey` / `layer` / `operation` / `outcome` / `diagnostics`）；`conflict` 仅属提交失败（`WriteFailureCode`），不进入本 Union。
 - 组可用性写面（#266）复用既有码与诊断键：`invalid-group-key`（`diagnostic.write.invalidGroupKey`）、`not-found`（`diagnostic.write.notFound.entryMissing`）与 `read-only`（`diagnostic.write.readOnly.notUserEditable`）；拒绝行可带可选机器字段 `member` / `action` / `reason`（成员名、`open`/`close`、只读原因 `built-in`/`missing-path`）与 `file` / `groupKey`，`params` 同源携带 `group` / `action` / `member` / `source` / `reason`。
   - `unknown-agent`：编辑 `agentName` 与文档不一致；`planDirtyEdits` 中整个 agent 组 compose 失败时对该组**每一笔**编辑各发一条（`editIndex` 为该笔原输入下标，`message` 取 `errorMessage`，不键化）。
  - `unknown-block`：对 `plain` 文档的 frontmatter 做 `setBlockText`，带 `diagnostic.write.unknownBlock.noFrontmatterBlock`。
  - `invalid-field`：字段编译器（`applyFrontmatterField`）拒绝，原样携带其 `reason` 与可选 `messageKey` / `params`。
  - `unparseable-frontmatter`：该编辑拼装后的文档解析失败，回滚编辑并把解析问题以 `; ` 拼接为 `message`（不键化）。
   - registry 计划码：在资源内虚拟状态逐笔求值，`not-found`（条目缺失）、`read-only`（`notUserEditable`）、`invalid-edit`（名称 / 目标 / 层不可用 / section / 重名 / splice 失败）、`invalid-content`（目标层损坏或 splice 后非法）与 `io-error`（层读取失败）；目标文件已解析时拒绝可带 `file`。
 - `editIndex` 始终是调用方原始编辑数组下标，不受按 agent 分组或组内下标影响。
 - 信封层错误（不允许的 edit kind、资源身份失配、未知资源、超过 `MAX_EDITS`）由资源 reader 抛 `InvalidWriteRequestError`（400 `invalid-request`），不是 `WriteRejection`；旧 `/registry` adapter 的未知条目仍是 `not-found` 拒绝并投影为报告行（旧路由不暴露 400 `edit-rejected`）。

### 4. 不变量与状态 / 生命周期

- 每条被拒编辑恰好一行；一条编辑被拒不中止其它编辑的规划。
- 拒绝行是不可变数据；`messageKey` / `params` 与 `message` 同源成形，不存在二次判断骨架。
- 净零编辑不产生拒绝；一条被拒编辑对文档状态无影响。

### 5. 错误与失败语义

- 规划不抛错；拒绝全部数据化。
- wire `/plan` 200 返回含拒绝的计划；wire `/commit` 与客户端 `commit` 遇任何拒绝整体返回 400 `edit-rejected`（`ControlClientError`），不写入文件。
- 不承载 abort 或 I/O 失败（那些分别走 `AbortError` 与 `WriteResult`）。

### 6. 扩展点

- 新增拒绝码需同步 `WriteRejectionCode`、发射站点、wire / 客户端测试；新文案需有对应 `WriteDiagnosticKey` 并在字典中登记。
- 不可键化文案（如文档解析拼接）保持显式 `message`，不伪造键。
- 不要在 planner 中改为抛错误。

### 7. 示例或测试指针

 - 测试：`test/control-core.test.ts`（`unknown-block`、`invalid-field`、index）、`test/control-resource-writes.test.ts`（registry 计划码、`file`、`remapAlias` 未知目标、`planDirtyEdits` 逐笔未知 agent 与原下标）、`test/control-frontmatter-edit.test.ts`、`test/control-client.test.ts`（`edit-rejected` 与 `rejections`）、`test/host-wiring.test.ts`（commit 400 与 rejections、legacy 投影）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0005 文本手术式序列化](../adr/0005-text-surgery-serialization.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentRow

### 1. 一句话职责

agent 列表的一行数据：`/agents` 集合的 `AgentResource` 与它携带的服务端轻量诊断计数（错误权重高于提示），是列表 query evaluator 的输入 / 输出单位。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/query.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **生产 / 消费**：列表 UI 由 `/agents` 集合行直接投影（`src/client/chunks/list/rows.ts` 的 `deriveRows` 取每行 `diagnostics`，客户端不再扫描 findings）；`evaluateAgentQuery()`（`src/control/client-contract/query.ts`）过滤与排序；设置面板列表渲染。

### 3. 行为契约

- 字段：`agent`（`AgentResource` 原样，含 `diagnostics`）、`diagnostics`（服务端轻量计数 `{ errors, hints }`，与集合行 / 详情同值）。
- 计数用于：`onlyIssues: true` 仅保留 `diagnostics.errors + diagnostics.hints > 0` 的行；`sort: 'issues'` 的权重为 `diagnostics.errors * 10 + diagnostics.hints`（与原型列表一致）。
- 行由 UI 从 `/agents` 集合行投影得到，不是持久化域数据；`agent` 身份即 `agentName`，query 的 tie-breaker 按 `agent.agentName` 升序。

### 4. 不变量与状态 / 生命周期

- `evaluateAgentQuery` 不修改输入数组与行对象，返回新数组；过滤先于排序，排序稳定，tie 永远按 name 升序。
- 计数随 `/agents` 集合刷新重建，不在行内缓存跨代状态；行内不携带编辑器或 UI 展开状态。

### 5. 错误与失败语义

- 纯数据形状，无失败分支；计数缺失按 0 处理即可参与查询（`errors * 10 + hints`）。
- 查询求值不会因可选链字段（`modelOrder` / `model`）缺席抛错，链长度按缺省 0 计。

### 6. 扩展点

- 新排序轴在 `AgentListQuery` 与 `evaluateAgentQuery` 扩展，不在行上加排序字段。
- 新增计数维度需同步 `AgentRow`、`deriveRows`、`evaluateAgentQuery` 的 issues 公式与列表显示；不要让视图复制筛选逻辑。

### 7. 示例或测试指针

- 调用方：`src/client/chunks/list/rows.ts`（`deriveRows`）。
- 测试：`test/control-core.test.ts` 的 query 用例（issues 权重、onlyIssues、方向与 tie）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-注册表](../learn/README.md#agent-注册表)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [client README](../client/README.md)、[contract README](../contract/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## ControlClientError

### 1. 一句话职责

两个客户端适配器共享的 wire 形状错误类：非 2xx、失败写报告、未知 agent、协议异常与缺能力统一带 `status`、`code`、`message` 与可选 `rejections` / `report`；浏览器 bundle、内存适配器、HTTP 适配器与测试共用同一类。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出。
- **抛出方**：`reportOrThrow` / `composeError`（同文件）、`createMemoryControlClient`（`src/control/client.ts`）、`createHttpControlClient`（`src/control/client-contract/http-client.ts`）。
 - **host wire 对应物**：`src/dsh/host/wire.ts` 与 `src/dsh/host/endpoint.ts` 用同一份 `foldWriteReport` 生成非 2xx 响应体 / RPC `RemoteError`，客户端再由 body 还原为同类实例。

### 3. 行为契约

- 继承 `Error`，`name` 固定 `'ControlClientError'`；只读字段 `status: number`、`code: string`、`message`、`rejections?: readonly WriteRejection[]`、`report?: WriteReport`；构造时可传可选 `extra`（缺省 `{}`）。
- 主要来源：
   - `reportOrThrow`：全成功返回原报告；否则按 `foldWriteReport` 的 `status` / `code` / 决定层首条失败行 `message` 抛 `ControlClientError(..., { report })`。
  - 内存 `commit`：计划含拒绝时 `ControlClientError(400, 'edit-rejected', first.message, { rejections })`。
  - `composeError`：`UnknownAgentError` → 404 `not-found`，其余 → 500 `internal`，`message` 取 `errorMessage(error)`。
  - 内存 `promptPreview` 未注入读面：503 `unavailable`。
  - HTTP 非 2xx：`status` 为响应状态，`code` 优先取 body `error.code`，缺失按默认表（400 `invalid-request` / 401 `unauthorized` / 403 `forbidden` / 404 `not-found` / 409 `conflict` / 413 `payload-too-large` / 415 `unsupported-media-type` / 499 `aborted` / 其余 `internal`）；`message` 取 body `error.message`，缺失为 `control route failed with HTTP <status>`；`rejections` / `report` 若 body 携带则透传。
  - HTTP 2xx 响应异常：非法 JSON、非对象体、缺必需字段、`chainReport` 缺布尔 `exhausted`，均 `code: 'internal'`（前两者状态取响应状态，缺字段固定 500）。

### 4. 不变量与状态 / 生命周期

- 同一类跨浏览器 / 内存 / HTTP / 测试共享；`browser-safe`：不 import `node:*`，无包外运行期依赖。
- 失败写报告的错误同时保留 `report`，调用方可整体按 `status` / `code` 分支，也可逐行读取失败原因。
- abort 不走该类：适配器抛 `abortError()`，调用方用 `isAbortError` 判定；未知 agent 在 core 是 `UnknownAgentError`，进客户端前统一映射为 404 `ControlClientError`。

### 5. 错误与失败语义

- 构造不校验参数，仅保存；`status` / `code` 是主要判别字段，`rejections` / `report` 按场景可选。
 - 非 2xx 的 `code` 与 wire 的 `foldWriteReport` 对齐（409 优先 `conflict` / `read-only`，其次 404 `not-found`，其余 500 `internal`）；不把业务失败伪装成通用 500。
- 协议漂移（2xx 但结构不符）不猜测默认值，明确抛 500 `internal`。

### 6. 扩展点

- 新状态默认码需同步 `src/control/client-contract/http-client.ts` 的 `defaultCode` 与 wire 的 `fail` 映射；新可选载荷加到构造 `extra`、客户端还原 `errorFromBody` 与字段声明，保持只读。
- 保持浏览器安全边界；不要在适配器里抛带 `status` 的普通 `Error` 冒充该类。
- 需要新增 wire 错误码时同时检查 `ControlClientError.code` 的消费方（UI 列表 / 写路径）。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（`instanceof`、404 / 409 状态与 code、报告与拒绝列表）、`test/control-core.test.ts`（写失败、只读）、`test/registry-writes.test.ts`、`test/host-wiring.test.ts`（wire 状态与 body）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)

## CLIENT_MARKER_VALUE

### 1. 一句话职责

mutation 标记头的唯一可接受值（`1`），与 `CLIENT_MARKER_HEADER` 成对；共享常量保证浏览器客户端与宿主 wire 使用同一个值。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（窄子入口）；经 `src/control/index.ts` 与 `src/dsh/host/index.ts` 导出；`src/dsh/host/wire.ts` 再导出。
- **使用方**：`src/control/client-contract/http-client.ts`（POST 写入该值）、`src/dsh/host/wire.ts`（严格等值检查）、测试。

### 3. 行为契约

- 字面量 `1`（字符串）；HTTP 适配器在每个 POST 设置 marker 头为该值；wire 仅接受精确相等的值，缺失、空串或不匹配返回 403 `forbidden`。
- 旧七条 POST 兼容路由（`compose`、`chain`、`plan`、`commit`、`registry`、`invalidate`、`prompt-preview`）以及规范 `POST .../prompt-previews`、`DELETE /cache` 都必须携带；只读 GET 路由与 `DELETE /cache` 的 content-type / body 豁免规则见 wire。
- 不是认证凭据，只作 CSRF 纵深防御；宿主 WebServer 的路由准入仍先按 `ui-host` 注册的 `auth` 策略生效。

### 4. 不变量与状态 / 生命周期

- 与 `CLIENT_MARKER_HEADER` 同源定义，不能在客户端或 wire 各写一份。
- 值不随调用 / 环境变化；适配器在 POST 时强制写入该值与 `content-type`（即便注入了额外 headers）。

### 5. 错误与失败语义

- 缺失 / 错误值 → wire 403 `forbidden`；客户端将其还原为 `ControlClientError`（`code` 为 `forbidden`）。
- 该值与 `content-type` 检查先于 body 解析 / 业务处理，拒绝的请求不会进入控制核心。

### 6. 扩展点

- 不改值；新增 mutation 路由复用同一常量与检查。
- 测试需要额外请求头时用 `HttpControlClientOptions.headers`，不要覆盖 marker 值。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`、`test/host-wiring.test.ts`（缺 marker 403）、`test/registry-writes.test.ts`（写路由使用 marker）。

### 8. 相关链接

- 概念：[编辑与写回 · 块](../learn/writing.md#块)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)
- [GLOSSARY](../../GLOSSARY.md)

## UnknownAgentError

### 1. 一句话职责

控制域的领域错误：compose / 链解析请求的 `agentName` 不被任何 discovery root 认识；两个客户端适配器与 wire 把它映射为 404 `not-found`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出。
- **抛出方**：`src/control/core.ts` 的 `compose`、`composeSession`、`chainReport`（经 `resolveAgentChain` / `agentRegistry.get` 返回 `undefined`）。
- **处理方**：`composeError`（`src/control/client-contract/client-errors.ts`）→ 404；`src/dsh/host/wire.ts` 的 `isUnknownAgent` → 404 `not-found`；`planDirtyEdits` 把 compose 失败（含本错误）折叠为 `unknown-agent` 拒绝行。

### 3. 行为契约

- 继承 `Error`，`name` 为 `'UnknownAgentError'`，message 固定 `unknown agent: "<agentName>"`；无额外字段。
- 触发条件仅是 `agentRegistry.get(agentName, …)` 返回 `undefined`；agent 存在但文档文件读不到是另一个普通 `Error`（`agent document is unreadable: <path>`）。
- wire 响应 404，`error.code` 为 `not-found`，`message` 沿用本错误 message；内存客户端经 `composeError` 得 404 `not-found` 的 `ControlClientError`；HTTP 客户端将 404 body 还原同类错误。

### 4. 不变量与状态 / 生命周期

- 以 `instanceof` / 类身份判别，不解析 message；message 格式稳定（测试与 UI 依赖）。
- 不携带路径、文档内容或候选信息；每次请求重新由 registry 决定，无缓存状态。
- 与 `ChainExhaustedError` 互斥：agent 不存在走本错误，存在但链跑完走链错误 / 数据。

### 5. 错误与失败语义

- 在 core 路径抛出，不是数据 `Union`；`chainReport` 的链耗尽数据化不改变未知 agent 的抛错语义。
- 客户端适配器统一转为 404 `ControlClientError`（保留 message）；wire 统一返回 404；HTTP 客户端对 404 的默认码同为 `not-found`。
- 取消信号优先于解析：预取消调用抛 `AbortError`，不会尝试 compose。

### 6. 扩展点

- 无注入点；新增 agent 解析入口应抛出同一类，并复用 `composeError` / `isUnknownAgent` 映射，不在调用点复制 404 逻辑。
- 不要用本错误表达「文档不可读」或「链耗尽」。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（两适配器 404 `not-found`）、`test/control-session.test.ts`（未知 agent reject）、`test/host-wiring.test.ts`（compose / chain 的 404）、`test/control-core.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-注册表](../learn/README.md#agent-注册表)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)
- [GLOSSARY](../../GLOSSARY.md)

## abortError

### 1. 一句话职责

构造两个适配器约定的 `AbortError`：`Error` 实例，`name === 'AbortError'`，message 为 `The operation was aborted`。浏览器 `fetch` 与内存适配器的取消都用这一形状。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（窄子入口）；经 `src/control/index.ts` 导出。
- **使用方**：`throwIfAborted()`（同文件）、`src/control/client-contract/http-client.ts`（预检查与 fetch / 读 body 后的取消判断）、测试；wire 的 `isAbortError` 捕获它并映射 499 `aborted`。

### 3. 行为契约

- 每次调用返回新的 `Error` 实例（非单例）；`name` 设为 `'AbortError'`，message 精确为 `The operation was aborted`。
- 是普通 `Error` 而非 DOMException；`isAbortError()` 只检查 `instanceof Error` 与 `name`，因此内存适配器能模拟浏览器 `fetch` 的取消。
- 在适配器中的抛出点：调用前 `signal.aborted === true`、`fetch` 抛错且 signal 已中止、读完响应体后 signal 已中止。

### 4. 不变量与状态 / 生命周期

- 新实例、无共享可变状态；shape 稳定，`isAbortError(abortError())` 恒为真。
- 与 `ControlClientError` 明确分离：取消不映射成 HTTP 状态错误（除 wire 显式 499 响应），也不携带 `report` / `rejections`。

### 5. 错误与失败语义

- 工厂自身不抛；调用方负责 `throw`。不负责监听 signal，也不取消底层操作——只表示调用边界已观察到的取消。
- 不要包装为 `ControlClientError` 或 500；wire 捕获后转 499 `aborted` / `request cancelled`。

### 6. 扩展点

- 无。新的异步路径用 `throwIfAborted()` 或在取消分支抛 `abortError()`；不要新建自定义名称的错误，否则 `isAbortError` 与 wire 499 映射会失效。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（预取消 name / message）、`test/registry-writes.test.ts`（abort 传输前与 reload 后重抛）、`test/host-wiring.test.ts`（wire 499）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 草稿写管线](../learn/host-and-panel.md#草稿写管线)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## throwIfAborted

### 1. 一句话职责

在调用边界做同步取消检查：若传入 `AbortSignal` 已中止则抛出共享 `AbortError`，否则立即返回；不监听事件、不主动取消任何工作。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（窄子入口）；经 `src/control/index.ts` 导出。
- **使用方**：`src/control/client.ts`（内存适配器每个方法入口，以及 plan / commit 的 await 之后）、`src/dsh/host/wire.ts`（进入路由 switch 前）。

### 3. 行为契约

- `signal === undefined` 或 `signal.aborted === false` → 无操作返回。
- `signal.aborted === true` → 同步抛 `abortError()`（message `The operation was aborted`）。
- 不接收回调、不添加 listener、不清除 signal；调用方需在异步边界前后自行调用。HTTP 适配器用等价的 `isAborted(signal)` 检查并抛同一 `abortError()`，并把 signal 传给 `fetch`。

### 4. 不变量与状态 / 生命周期

- 同步、无状态、无泄漏（不注册监听器）。
- 只读检查 signal，绝不改变其状态；抛出的错误与 `abortError` 同形。

### 5. 错误与失败语义

- 仅在中止时抛共享 `AbortError`；其它情况不抛。
- 不吞异常也不把 abort 转为 `ControlClientError`；wire 在 try 中调用并把捕获的 abort 映射为 499。

### 6. 扩展点

- 无。新适配器方法应在入口与每个 await 之后调用，避免取消后仍写入或继续等待；不要让取消结果被业务 catch 成数据化失败。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（两适配器预取消）、`test/host-wiring.test.ts`（499）、`test/registry-writes.test.ts`（取消不发送 / 不 reload）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 草稿写管线](../learn/host-and-panel.md#草稿写管线)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentListQuery

### 1. 一句话职责

agent 列表的过滤 / 排序配置编译成的纯数据查询；由 `evaluateAgentQuery()` 唯一解释，保证测试断言的行的顺序就是表格渲染的顺序。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/query.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **解释器**：`evaluateAgentQuery()`（`src/control/client-contract/query.ts`）；`layerRankOf()` 暴露 contract 的 `AGENT_SOURCE_RANK`；列表 UI 编译查询并消费结果。

### 3. 行为契约

| 字段 | 缺省与语义 |
| --- | --- |
| `layer` | `'project' \| 'user' \| 'bundled'`；`undefined` 显示全部。`source` 以 `project` / `user` 开头分别归层，其余归 `bundled`。 |
| `text` | 大小写不敏感 haystack，匹配 `agentName`、`name`、`description`（以换行拼接并转小写）；`trim` 后为空则不启用过滤。 |
| `onlyIssues` | 仅严格 `true` 时保留 `errors + hints > 0` 的行。 |
| `sort` | `'name'`（默认）按 `agentName` localeCompare；`'layer'` 按 `AGENT_SOURCE_RANK` 差；`'issues'` 按 `errors * 10 + hints`；`'models'` 按 `modelOrder.length + model.length`。 |
| `direction` | `'desc'` 反转所选轴，缺省升序；tie-breaker 始终按 `agentName` 升序（不反转）。 |

- 先过滤（layer → text → onlyIssues）再排序；排序产生新数组，稳定，tie 由 `agentName` 决定。

### 4. 不变量与状态 / 生命周期

- 查询对象只读、无状态；求值不修改输入行；同一行集与查询恒返回同一顺序。
- 层序唯一来自 contract 的 `AGENT_SOURCE_RANK`（经 `layerRankOf`），列表不持有第二份拷贝。
- 视图状态（展开、焦点等）不进查询对象；每次渲染按当前配置求值。

### 5. 错误与失败语义

- 不抛错；缺省字段按上述默认处理，空 / 空白文本不启用文本过滤，`onlyIssues` 非 `true` 不过滤。
- 未知 `sort` 不在类型内；视图负责只产出联合内值。

### 6. 扩展点

- 新增排序轴：扩展 `AgentListQuery['sort']`、`compareBySort()`、必要时新增权重辅助函数并更新 `AgentRow` 计数或 `chainSize`。
- 新增来源层：先改 contract 的 `AGENT_SOURCE_RANK` 与 `layerOf` 的前缀归类规则；UI 不要自行过滤或排序。

### 7. 示例或测试指针

- 测试：`test/control-core.test.ts` 的 query 用例（各过滤轴、排序轴、方向、tie、空文本）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-注册表](../learn/README.md#agent-注册表)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [contract README](../contract/README.md)、[client README](../client/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## ChainExhaustedError

### 1. 一句话职责

`ControlCore.composeSession()` 在模型链耗尽时的硬错误：原样承载引擎失败的 `message` 与 `report`，并用 `notAllowed` 标明是否有候选被宿主 allowlist 拒绝。它是错误而非数据化报告。

### 2. 定义 / 入口

- **定义**：`src/control/session-agent.ts`；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
- **抛出方**：`ControlCore.composeSession()`（`src/control/core.ts` 的 `composeSessionFor`，当解析 `!ok`）。
- **消费方**：`src/control/core.ts` 的 `projectAssemblies` 只吞它来省略 `assemblies` key；`test/control-session.test.ts` 与调用会话启动的路径按 `instanceof` 区分。

### 3. 行为契约

- 继承 `Error`：`name` 为 `'ChainExhaustedError'`，`code` 固定 `'chain-exhausted'`，`report` 为引擎失败报告原样回显，`notAllowed` 为布尔。
- message 直接采用引擎失败的 `failure.message`，不改写、不加前缀（D8）。
- `notAllowed === true` 当且仅当 `report.candidates` 中至少一个候选 `skipped === 'not-allowed'`（宿主 allowlist 拒绝），与 registry 的 `available: false` 区分开，调用方无需解析 message。
- 相同解析下 `AgentChainReport` 返回同一 `report` 与 `exhausted: true`，不抛本错误。

### 4. 不变量与状态 / 生命周期

- 报告与 message 原样透传，错误不增加解析逻辑；`notAllowed` 是纯诊断标志。
- 每次 `composeSession` 调用独立判断，无缓存；scope 与文档 / 快照读取由 `resolveAgentChain` 决定（同代读取）。

### 5. 错误与失败语义

- 仅在解析失败时抛出；`UnknownAgentError` 单独处理（agent 不存在先抛它）。
- wire 的 `POST /chain` 与规范 `GET .../chain-report` 不抛此错误（链耗尽为 200 `exhausted: true`）；`snapshot().assemblies` 捕获它并省略该 agent 的 key，其它异常重抛，不伪装为不可用。
- abort 与 I/O 异常不属于本错误。

### 6. 扩展点

- 报告字段归 resolve / contract 的 `ChainResolutionReport`，不在此类扩字段；`notAllowed` 的判定在 `core.ts` 的 `refusalByPolicy`。
- 新增失败呈现方式应新增消费方，不要把本错误在 core 层转成 `ControlClientError`（会话启动不经 `ControlClient`）。

### 7. 示例或测试指针

- 测试：`test/control-session.test.ts`（`name` / `code`、message 与 report 原样回显、`notAllowed` 真与假、与 `chainReport` 报告一致）、`test/control-assemblies.test.ts`（耗尽省略 key、其它错误重抛）。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [resolve README](../resolve/README.md)、[contract README](../contract/README.md)、[assembly README](../assembly/README.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[GLOSSARY](../../GLOSSARY.md)

## createFailureRecorder

### 1. 一句话职责

创建一个独立的运行期失败台账记录器（内存、随会话存续、无持久化）：把 DSH 的 failure signal 折叠成 `ChainObservations` 供链解析读取；每个 recorder 拥有自己的 ledger，从不共享。

### 2. 定义 / 入口

- **定义与接口**：`src/control/failures.ts`（`createFailureRecorder`、`FailureRecorder`、`FailureSignal`、`FailureRequest`、`FailureSource`、`FailureClass`、`classify`）；经 `src/control/index.ts` 导出（不进入 `src/index.ts`）。
- **接线 / 消费**：宿主失败台账接线（`src/dsh/host`）调用 `record`；`observations(now)` 的结果作为 `ComposeSessionOptions.observations` 传给 `ControlCore.composeSession` / `chainReport`，`now` 由调用方传入。

### 3. 行为契约

- 三个方法：
  - `record(signal)`：总函数、不抛。先 `classify`：`invalid-request` / `context-overflow` / `transient-unknown` 直接丢弃（不是对路由的证据）；其余更新展示字段 `lastFailureCode` / `lastFailureAt`（attempt 级信号也更新）；非 `terminal` 到此为止，不计数。
  - terminal 且带 `request` 时按 `(sessionId, turn, step)` 去重（FIFO 记住最多 1024 个请求键，重复即忽略）。`rate-limit` 类：从首次命中起 `RATE_LIMIT_WINDOW_MS` 窗口内累加 `rateLimitStreak`，超出窗口重新从 1 计数；其它 terminal 请求会清空 streak / since。`transient-server` / `transient-timeout` / `transient-transport` / `empty-response` 四类按类分别累加；`auth` / `quota` 仅展示字段、无健康计数。
  - `observations(now)`：路由按 `routeKey` localeCompare 排序；`failures` 取各计入类计数的**最大值**（不求和）；0 时省略该字段；`rateLimitStreak` 仅当 > 0 且 `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS` 时输出（同时给 `rateLimitSince`）；`lastFailureCode` / `lastFailureAt` 有值才输出；没有任何可呈现字段的路由不输出。
  - `reset(route?)`：给路由则只删该路由记录；不给则清空全部记录与 terminal 去重键。
- `classify` 映射：已知 code 优先（`SERVER`、`TIMEOUT`、`TRANSPORT`、`EMPTY_RESPONSE`、`RATE_LIMIT`、`AUTH`、`QUOTA`、`ACCOUNT_QUOTA`、`ACCOUNT_TOKEN_INVALID`、`INVALID_REQUEST`、`CONTEXT_WINDOW_EXCEEDED`、`PI_AI_ERROR`、`UNKNOWN` 等），其次解析 `HTTP_<status>` 或 `signal.status`：>=500 `transient-server`、429 `rate-limit`、401/403 `auth`、402 `quota`、400/413 `invalid-request`、其余 `transient-unknown`。

### 4. 不变量与状态 / 生命周期

- recorder 不读时钟：`signal.at` 由接线注入，窗口判断用调用方传入的 `now`，因此折叠是确定性、可测试的。
- 同一 terminal 请求无论 `llm-retry` 多少次只计一次；`RATE_LIMIT` 永不进入 `failures`；不同失败类不合并计数（按类存、输出最大值）。
- terminal 去重表容量有界（1024，FIFO）；每个 recorder 的 ledger 相互独立；reset 后重新开始。

### 5. 错误与失败语义

- `record` 是总函数、永不抛（接线仍可防御性包裹）；`classify` 不抛、不猜测降级（无法判定的归 `transient-unknown` 并丢弃）。
- 不因台账缺陷阻塞或改写原事件；丢失信号只会让观测更少，不会制造计数。

### 6. 扩展点

- 新失败码：在 `classify` 的 `CODE_CLASSES` 或 status 回退补映射，保持「不归因请求方 / 未知类」的丢弃原则。
- 新计入类：更新 `FailureClass` 与 `ACCOUNTED_CLASSES`；新观测字段须落在 contract 的 `ChainObservations` / `RouteObservation` 并在 `observations` 投影、读取端同步。
- 当前 v1 不持久化；`reset` 是 UI 唯一重置入口，时钟与 `now` 始终由调用方注入。

### 7. 示例或测试指针

- 测试：`test/failures.test.ts`（`classify`、attempt 仅展示、terminal 去重、窗口 streak、最大计数、reset、排序与省略规则）、`test/failures-wiring.test.ts`（接线注入 `at` / terminal / request）、`test/control-failures.test.ts`（观测进入链解析）、`test/host-failures.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [resolve README](../resolve/README.md)、[contract README](../contract/README.md)、[dsh README](../dsh/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## createHttpControlClient

### 1. 一句话职责

构造 `ControlClient` 的 HTTP 适配器：Node-free，浏览器 bundle 与测试共用；按冻结 wire 契约调用精确路由，把非 2xx 与协议异常映射为同一个 `ControlClientError`，支持 `AbortSignal` 与可注入 `fetch`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/http-client.ts`（窄子入口，含 `HttpControlClientOptions`）；经 `src/control/index.ts` 导出。
- **返回类型**：`ControlClientWithCapabilities`（冻结 `ControlClient` 加全部十个可选能力端口，含 `GroupSelectionPort`）；默认 `baseUrl` 为文档相对的 `agent-atelier`（去尾斜杠）。
- **wire 对端**：`src/dsh/host/wire.ts` 的 exact + prefix 路由，路径清单以 `CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` 为准（`state`、`registry-view`、`prompt-lineage`、`compose`、`chain`、`plan`、`commit`、`registry`、`invalidate`、`cache`、`prompt-preview`、`findings`、`assemblies`、`registry-layers` 与前缀资源 `agents` / `models` / `aliases`）；冻结成员继续调用旧 `compose` / `chain` / `prompt-preview` 兼容路由，`invalidate` 走规范作用域 `DELETE /cache?cwd=…`；读资源端口调用规范父详情 `GET .../agents/<p>/<o>/<n>`、`.../chain-report`、`.../prompt-previews`，并按 #261 新增调用 REST 资源写 PATCH / POST / DELETE 与 `POST .../write-plans`；REST 集合式 `GET .../chunks` 数组不再调用。
- **构造选项**：`baseUrl?`、`cwd?`、`fetchImpl?`、`headers?`。

### 3. 行为契约

- 每次 `request()`：若调用 signal 已中止立即抛 `abortError()`；`cwd` 取「调用 `cwd` → 构造选项 `cwd`」。
- URL 与方法：`GET state` 仅在 `cwd !== undefined` 时附 `?cwd=`；`GET registry-view` 附 `cwd`（若已定义）及严格查询串 `space` / `kind` 与可选 `text` / `onlyIssues` / `sort` / `direction`（缺省字段不发送）；`GET prompt-lineage` 与全部读资源只附 `cwd`（若已定义）；其余 POST 路径不带查询参数。
- 非 GET 请求：`accept: application/json`，强制 `content-type: application/json` 与 marker 头（方法联合含 `POST` / `PATCH` / `DELETE`）；旧 POST 写路由的 body 在 `cwd` 已定义时为 `{ ...payload, cwd }`，否则为 `payload ?? {}`；`invalidate` 发 `DELETE /cache`，把有效 `cwd` 放严格查询（用户全局不带 cwd），body 为 `{}`。新的资源写 PATCH / POST / DELETE 与 `POST .../write-plans` 把 `cwd` 放严格查询、body 只带 `edits[]`（apply 另带 `base?`），并以 `encodeURIComponent` 编码路径段。
- `fetch` 抛错：signal 已中止则抛 `abortError()`，否则原样重抛；读完 body text 后再检查一次 signal 取消。
- 资源写：`plan*` 走 `POST .../write-plans` 并把响应体校验为带非空 `base` 与 `entries` / `rejections` 数组的 `WritePlan` 本体；`apply*` 按资源与编辑种类派生 PATCH / POST / DELETE（agent 恒 PATCH；model/alias 含删除编辑 → DELETE、含新增编辑 → POST、否则 PATCH），成功 204 返回无 resource 结果，200 / 201 剥离顶层 `unchanged` 后得到资源表示；非 2xx 继续经 `errorFromBody` 还原 `rejections` / `report`。
- 响应解析：空 body 视为 `{}`；非法 JSON → `ControlClientError(response.status, 'internal', 'control route returned invalid JSON')`；既非对象也非数组 → `control route returned a non-object body`；非 2xx → `errorFromBody`（`code` 取 body `error.code`，否则按状态默认表；`message` 取 body `error.message`，否则 `control route failed with HTTP <status>`；透传 `rejections` / `report`）；HTTP 适配器不再调用 REST chunks 集合数组，故不再做数组项 `slot` / `etag` / `text` 校验。
- 2xx 必需字段：`state` 校验 `cwd` / `scope` 作为 `/state` 值并读取 `etag` 头；`compose` → `document`；`plan` → `plan`；`commit` / `registry` → `report`；`chain` → `report` 且 `exhausted` 必须是布尔（否则 500 `control route response is missing "exhausted"`）；`registryView` 直接返回响应体作为 `RegistryView`；`promptLineage` 校验 `cwd` / `scope` / `layers` / `models` 后作为 `PromptLineageView` 返回；读资源集合 / 投影校验顶层 `cwd` / `scope` 与字段数组 / 对象；`agentDetail` 另校验 `AgentResource` 元数据（`agentName` / `name` / `description` / `providerId` / `path` / `origin` / `source` / `extra` 及可选声明字段）、`entryETag`（非空字符串）、`chunks` 逐项 `slot` / `etag`、`diagnostics { errors, hints }` 非负整数、`framing` 判别联合（`plain` / `fenced` 及 fenced 的 `opening` / `closing` 字符串）与 `blocks` 逐项 `id` / `kind` / `file` / `text`（`id` / `kind` 为合法 `BlockId`）；缺失或畸形字段抛 `500 internal`；RPC `agentChunks` / `modelChunks` 返回 `ChunkPayload[]`；REST 集合式 chunks 数组路由与对应解析已移除。`promptPreview` 走 `POST prompt-preview`，结果经 `previewViewOf` 转渲染信封；`modelDetail` 的 REST 表示按更新后的资源读响应返回（带 ETag）；`invalidate` 发 `DELETE /cache` 并忽略响应体。
- 模块不 import `node:*`，可在浏览器与 `test/` 同时运行。

### 4. 不变量与状态 / 生命周期

- 文档相对 base URL，使 Desktop 与子路径宿主一致；适配器自身无缓存，legacy `invalidate` 只是把作用域 cwd 转发给宿主 `DELETE /cache`。`readSnapshot` / `readRegistryView` / `readPromptLineage` 把响应头带引号的 `etag` 解为逻辑内容清单令牌返回；传 `ifNoneMatch` 时以 `"<token>"` 发送 `If-None-Match`，304 折成 `{ kind: 'not-modified', token }` 且不要求 body；legacy `snapshot()` 并读八个端点并交给 `legacy-snapshot.ts` 的 `composeControlSnapshot`。冻结七成员位于 `http-legacy.ts` 外层兼容模块，新能力路径不调用 legacy 成员。
- 每个 mutation 都带 marker 与 content-type；只读的 `GET state` / `GET registry-view` / `GET prompt-lineage`、模型详情、读资源集合 / 详情 / chunk 槽位与三个投影端点永不携带 marker、content-type（chunk 槽位只发接受文本）或 body；signal 原样传入 `fetch`。
- 2xx 协议漂移不默认化（尤其 `exhausted` 必须显式布尔），错误统一为 `ControlClientError`；abort 与业务错误分离。
- 与内存适配器共享同一 `ControlClientError` 类与 marker 常量，契约测试对两者同跑。

### 5. 错误与失败语义

- 取消：请求前、fetch 抛错且已中止、读完 body 后 signal 已中止 → `abortError()`（`name === 'AbortError'`）；未中止的网络错误原样重抛。
- 非 2xx → `ControlClientError`：`status` 为 HTTP 状态，`code` 优先 body `error.code`，缺省默认表（400 `invalid-request` / 401 `unauthorized` / 403 `forbidden` / 404 `not-found` / 409 `conflict` / 413 `payload-too-large` / 415 `unsupported-media-type` / 499 `aborted` / 其余 `internal`），并带可选 `rejections` / `report`。
- 2xx 但非 JSON / 非对象 / 缺字段 / `exhausted` 类型不符 / `healthObservation` 形状不符 / 资源顶层形状不符 → `ControlClientError`，`code: 'internal'`（缺字段固定 500）；不把协议错误读成成功结果。`header etag` 缺失或非 `"…"` 形式时条件读按缺失处理（不伪装成令牌）。

### 6. 扩展点

- 新增 wire 路由需同步：`src/dsh/host/wire.ts` 的 `CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` / `ROUTES` / dispatcher、本适配器的方法分支、HTTP 默认码表与契约测试；字段信封校验同步更新。
- 测试注入 `fetchImpl` / `headers` / `baseUrl`；`cwd` 默认值可经构造选项统一配置；保持 Node-free 边界，不引入 `node:*` 或宿主服务。
- 预览、关系投影、提示词继承投影、读面令牌与资源写等可选能力通过独立端口扩展（`PromptPreviewPort` / `RegistryViewPort` / `PromptLineagePort` / `ReadTokenPort` / `ResourceWritePort` 等），不修改冻结的 `ControlClient`；适配器返回唯一全能力聚合 `ControlClientWithCapabilities`。

### 7. 示例或测试指针

- 调用方：浏览器设置页数据层、`src/client/ui-core/registry-writes.ts`、`test/control-client.test.ts` 的 HTTP 半边。
- 测试：`test/control-client.test.ts`（适配器一致契约、promptLineage / readPromptLineage、404 / 409、abort、marker 只随 HTTP mutation）、`test/resource-write-port-contract.test.ts`（三适配器资源写与 PATCH/POST/DELETE 围栏）、`test/resource-write-face.test.ts`（REST 写面）、`test/control-rpc-surface.test.ts`（条件读与跨面令牌）、`test/prompt-lineage-route.test.ts`（继承读面）、`test/host-wiring.test.ts`（wire 响应与错误体）、`test/registry-writes.test.ts`、`test/prompt-preview-port.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [client README](../client/README.md)、[dsh README](../dsh/README.md)、[ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)
- [ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)、[GLOSSARY](../../GLOSSARY.md)
## RegistrySpace

### 1. 一句话职责

`RegistrySpace` 是关系投影查询的展示空间闭集：`merged`（合并生效面）、`project`（工作区层）与 `user`（用户层）；它不是数据来源枚举 `AliasRegistrySource`。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`；随 `RegistryView` 经 `src/control/index.ts` type-only 导出。
- **消费方**：`RegistryViewQuery.space` / `RegistryViewQueryEcho.space`、`RegistrySpaceAvailability` / `RegistrySpaceCount` 的键；客户端 UI 空间标签助手按它 switch。

### 3. 行为契约

- 三值闭集；`project` 对应 `project-dsh` 层、`user` 对应 `user-dsh` 层，`merged` 没有自己的层。
- 无项目根时服务端仍可回答 `space=project`，用 `availability.spaces.project=false` 与零计数表达不可用；是否回退 `merged` 由客户端页面决定。

### 4. 不变量与状态 / 生命周期

- 纯类型常量，无状态；空间只表达展示面，不重定义层合并顺序。

### 5. 错误与失败语义

- 非三值的查询输入由 wire / adapter 校验拒绝（400 `invalid-request`）；本类型无运行时抛错。

### 6. 扩展点

- 新空间须同步 `projectRegistryView`、wire 查询校验、客户端空间选项/标签与测试。

### 7. 示例或测试指针

- 测试：`test/control-registry-view.test.ts`、`test/registry-view-route.test.ts`、`test/registry-model-page.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[client README](../client/README.md)、[GLOSSARY](../../GLOSSARY.md)

## RegistryViewQuery

### 1. 一句话职责

`RegistryViewQuery` 是一次关系投影读取的输入查询：空间、类别与可选文本 / 仅异常 / 排序 / 方向；它不携带选中、分页或 UI 状态。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`；经 `src/control/index.ts` type-only 导出，不进 contract。
- **消费方**：`ControlCore.registryView`、`GET /agent-atelier/registry-view` 的严格查询校验、`RegistryViewPort.registryView` 与客户端 `registryQueryOf`。

### 3. 行为契约

- 必填 `space`（`RegistrySpace`）与 `kind`（`RegistryKind`）；可选 `text`、`onlyIssues`、`sort`（`RegistryViewSort`：`name` / `refs` / `layer`）、`direction`（`RegistryViewDirection`：`asc` / `desc`）；`layer` 排序按 contract 的 `ALIAS_REGISTRY_SOURCE_ORDER` 索引比较，不维护本地 rank 表。
- 服务端把输入规范化为 `RegistryViewQueryEcho`（缺省 `sort=name` / `direction=asc` / `onlyIssues=false`、`text` trim）并执行过滤后排序；客户端只序列化请求并消费回显查询结果。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法；同一输入与同一代输入得到同一投影。

### 5. 错误与失败语义

- wire 对缺失必填、非法枚举、重复 / 未知参数、`text` 超长返回 400 `invalid-request`；cwd 坏值按软边界退化而非 400。

### 6. 扩展点

- 新查询轴同步类型、wire 校验、`projectRegistryView` 求值、服务端测试与客户端 `registryQueryOf`；不要在客户端新增第二套过滤/排序。

### 7. 示例或测试指针

- 测试：`test/control-registry-view.test.ts`、`test/registry-view-route.test.ts`、`test/registry-model-view.test.tsx`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[RegistryView 参考](./control.md#registryview)、[GLOSSARY](../../GLOSSARY.md)

## RegistryRow

### 1. 一句话职责

`RegistryRow` 是关系投影列表行的联合：`AliasRow` 或 `ModelRow`，共享稳定 key、空间、来源、路径、层关系、只读与异常谓词。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`（共享基座 `RegistryRowBase`）；经 `src/control/index.ts` type-only 导出。
- **消费方**：`RegistryView.rows`、客户端列表行组件/展示助手；客户端不保留第二份行形状。

### 3. 行为契约

- 基座字段包含 `key`、`kind`、`space`、`name`、`source`、可选 `path`、`layer`、`readOnly` 与 `hasIssues`。
- 行只由服务端 `projectRegistryView` 产出，已按服务端查询结果过滤与排序；客户端不重新推导行。

### 4. 不变量与状态 / 生命周期

- 纯数据；`key` 为 `kind:space:name`，跨空间不串号；行数组不可变。

### 5. 错误与失败语义

- 无错误 Union、无运行时方法；缺层由服务端返回空行集合而非抛错。

### 6. 扩展点

- 新行事实只在 control 的 DTO 与投影中添加，客户端 type-only 引用并更新展示助手；不要复制行类型或本地构造行。

### 7. 示例或测试指针

- 测试：`test/control-registry-view.test.ts`、`test/registry-model-page.test.ts`、`test/registry-model.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[RegistryView 参考](./control.md#registryview)、[GLOSSARY](../../GLOSSARY.md)

## AliasRow

### 1. 一句话职责

`AliasRow` 是别名类别的投影行：区分本行声明面与合并生效面，并携带池、选中目标、使用者、fan-in 与问题谓词。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`；经 `src/control/index.ts` type-only 导出。
- **消费方**：别名列表与详情（池、目标、使用者、fan-in、重映射入口）。

### 3. 行为契约

- `declaration` 是本行空间声明，`effective` 是合并赢家；`targets`、`pool`、`selectedTarget`、`target`、`available`、`health`、`fanIn` 按生效面求值。
- `users` 来自 `agent.modelOrder` 命中；池状态顺序为 `unknown-model` / `disabled` / `selected` / `not-reached`，选中仅按配置。

### 4. 不变量与状态 / 生命周期

- 纯数据；健康只在观测 ready 时出现；客户端展示词按译者座位翻译，不写回行。

### 5. 错误与失败语义

- 悬空 / 停用是数据谓词（`dangling` / `disabled` / `hasIssues`），不是异常。

### 6. 扩展点

- 池或关联规则变更只改服务端投影；客户端新增展示字段需先在 DTO 与参考页登记。

### 7. 示例或测试指针

- 测试：`test/control-registry-view.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch4.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[RegistryView 参考](./control.md#registryview)、[GLOSSARY](../../GLOSSARY.md)

## ModelRow

### 1. 一句话职责

`ModelRow` 是模型条目的投影行：同时给出声明面与生效面、层关系、组折叠、可写性、别名 / fan-in / reach 与健康装饰。

### 2. 定义 / 入口

- **类型定义**：`src/control/registry-view.ts`；经 `src/control/index.ts` type-only 导出。
- **消费方**：模型列表、模型详情（可用性、组事实、引用 / 触达、删除门禁）；#268 后提示词页不再消费旧快照路径（改用 `/agents` 集合与 `PromptLineageView`）。

### 3. 行为契约

- 声明面：`declaration`、`provider` / `model` / `route`、`declaredAvailable?`、`declaredGroup?`（原始声明 `modelGroup`，未声明时缺席，不回落 `modelName`）；生效面：`effective`、`effectiveRoute`、`available`、`group`、`effectiveDeclaration`、`editable`、`folded`、`effectiveDisabledBy`。声明与生效字段由 `src/control/registry-relation.ts` 的同一模型组 / 停用事实构建派生：`merged` 取生效赢家声明，空间层行取本行声明，`group` / `folded` / `effectiveDisabledBy` 恒按生效条目与生效赢家声明求值，`ModelRow` 不内联重算。
- `readOnly` 由生效条目判定；`hasIssues` 为声明停用或生效停用；不携带顶层 `sysPrompt`。
- `groups` 响应级事实提供完整成员、触发者、opaque 与按请求空间的 `editable`；成员不随列表过滤截断。

### 4. 不变量与状态 / 生命周期

- 纯数据；路线以 `{ provider, model }` 结构表示；健康只在观测 ready 时出现且不写回 `available`。

### 5. 错误与失败语义

- 无错误 Union、无方法；缺少声明层或未声明 `available` / `modelGroup` 时 `declaredAvailable?` / `declaredGroup?` 缺席，不用生效值或模型名顶替。

### 6. 扩展点

- 新展示事实先扩服务端 DTO / 投影，再改客户端 type-only 消费与展示助手；不在客户端重算组折叠或可写性。

### 7. 示例或测试指针

- 测试：`test/control-registry-view.test.ts`、`test/registry-model-detail.test.ts`、`test/registry-model.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[RegistryView 参考](./control.md#registryview)、[GLOSSARY](../../GLOSSARY.md)

## ControlClientOptions

### 1. 一句话职责

`ControlClientOptions` 是控制客户端所有调用共享的选项形状：工作区 `cwd` 与取消 `signal`；它不承载查询参数或写载荷。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/call-contract.ts`（`MemoryControlClientOptions` 仍在 `src/control/client.ts`）；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **消费方**：`ControlClient`、`ControlClientWithCapabilities`、各可选能力端口与各适配器的每次调用。

### 3. 行为契约

- `cwd?`：省略时用适配器构造选项的 `cwd`，仍无则用户全局；显式传入会覆盖构造默认。
- `signal?`：已中止在请求前抛 `abortError()`；HTTP 适配器把 signal 透传 `fetch`，内存适配器在 await 前后检查。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法；每次调用独立，不跨调用持久化取消状态。

### 5. 错误与失败语义

- 取消使用独立 `AbortError`（不是 `ControlClientError`）；cwd 坏值由宿主按软边界回退。

### 6. 扩展点

- 新增选项须同步各适配器、`scopeOf` 语义、HTTP 查询/body 编码与契约测试；不要把领域查询轴塞进通用选项。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`、`test/registry-view-port.test.ts`、`test/prompt-preview-port.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ControlClient 参考](./control.md#controlclient)、[GLOSSARY](../../GLOSSARY.md)

## RegistryViewPort

### 1. 一句话职责

`RegistryViewPort` 是控制客户端上的可选关系投影读取能力：一次调用传入 `RegistryViewQuery` 与通用调用选项，返回服务端 `RegistryView`。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/registry-view-port.ts`（`RegistryViewPort`）；经 `src/control/index.ts` type-only 导出；规范守卫 `isRegistryViewCapable` 为值导出。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回带此能力的结果；规范守卫 `isRegistryViewCapable` 只判定 `registryView` 为函数，聚合类型见 `ControlClientWithCapabilities`。
- **页面接线**：`src/client/ui-core/registry-view-request.ts` 经规范守卫 `isRegistryViewCapable` 判定本端口，并用 `Pick<ReadTokenPort, 'readRegistryView'>` + 共享 `methodSliceOf` 优先绑定令牌读，再绑定当前 `cwd` 与 `signal` 后作为 `RegistryViewHandler` 传给 registry chunk。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；调用语义与 `ControlClientOptions` 一致（abort 预检查、`cwd` 覆盖、错误映射）。
- HTTP 走 `GET /agent-atelier/registry-view` 严格查询串；内存走 `ControlCore.registryView`，两者共享同一 DTO 与契约测试。

### 4. 不变量与状态 / 生命周期

- 可选能力、无内部缓存；每次调用独立请求，读面不写盘。

### 5. 错误与失败语义

- 传输/协议失败（含 2xx 缺必填字段 / 形状不符）映射 `ControlClientError`；取消为 `AbortError`；查询参数非法由宿主 400 `invalid-request`。

### 6. 扩展点

- 新增投影能力先扩端口方法、各适配器与端口契约测试，再更新 `chunk-contracts` handler 与页面接线。

### 7. 示例或测试指针

- 测试：`test/registry-view-port.test.ts`（内存 / HTTP 适配器等价、GET 查询串、无 mutation 头、非 2xx / 传输错误 / 畸形 2xx 映射与进行中 abort）、`test/control-rpc-surface.test.ts`（RPC 投影与跨面令牌）、`test/registry-view-request.test.ts`（handler 接线）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [control README](../control/README.md)、[RegistryView 参考](./control.md#registryview)、[client README](../client/README.md)

## createControlHandler

### 1. 一句话职责

`createControlHandler` 构造宿主无关的双兼容控制 handler：REST wrapper 与 Typert RPC 两个面调用同一实例，共享同一份域处理和读面内容清单令牌。

### 2. 定义 / 入口

- **定义**：`src/control/endpoint.ts`；经 `src/control/index.ts` 导出。
- **参数**：`ControlHandlerDependencies`（`core`、可选 `preview` 预览端口、可选 `nextScanId`）。
- **返回**：`ControlHandler`，三十三个 RPC 操作成员（`state` / `registryView` / `compose` / `chain` / `plan` / `commit` / `registry` / `invalidate` / `promptPreview` / `promptLineage` / `listAgents` / `listModels` / `listAliases` / `agentDetail` / `modelDetail`（返回 `EndpointRead<ModelDetailPayload>` `{ value, etag }`）/ `agentChunk` / `modelChunk` / `agentChunks` / `modelChunks` / `findings` / `assemblies` / `registryLayers` / `planGroupSelection` / `applyGroupSelection` / `applyGroupAvailability` 与 #261 的 `planAgentWrite` / `applyAgentWrite` / `planModelWrite` / `applyModelWrite` / `planAliasWrite` / `applyAliasWrite`，以及 #304 的严格身份具名方法 `agentChainReport` / `agentPromptPreview`（按 `providerId, origin, agentName` 解析，同时供 REST 与 RPC 调用，`agentDocument` 已删除））、仅旧 `/invalidate` 使用的全清方法 `invalidateAll`；组选择另有流式 `streamGroupSelection`（`accepted → committed → state` 帧，仅 RPC stream descriptor 消费，REST 取一元终态）。

### 3. 行为契约

- `cwd` 是软边界：缺失、非绝对、空、含 NUL 或超长都归一化为 `null`（用户全局）；`invalidate(cwd?, call?)` 只按归一化 cwd 的作用域清 core 缓存（RPC `invalidate(cwd?, signal?)` 同语义，结果仍 `{ ok: true, scanId }`），`invalidateAll(call?)` 保留全清给旧 `/invalidate`；均不推进任何令牌；成功写只有改变对应读面内容时才改变其内容清单令牌，失败写与 plan 拒绝不改变。
- `cwd` 归一化复用导出的 `normalizeEndpointCwd`；REST 与宿主 strict codec 经 `readCwdValue` 薄包装共享同一字符串规则，非字符串只在信封 / codec 层报错。
- 旧动作方法 `compose` / `chain` / `promptPreview` 仍按 `agentName` 兼容解析并服务旧 alias 与冻结 `ControlClient` 兼容成员；规范资源路由与 RPC 严格方法 `agentChainReport` / `agentPromptPreview` 共用严格身份读法，并与读资源 `agentDetail` / `modelDetail` / `modelChunk`（REST 单槽）一起按三元身份解析；集合式 chunks 数组路由与 handler 已移除，RPC 仍保留 `agentChunk` / `agentChunks` / `modelChunk` / `modelChunks`，把 `(providerId, origin)` 严格身份传给 core / preview（未知三元身份抛 `ResourceNotFoundError`，预览字节保留 `identity` 透传与 404/503 映射），同一领域实现驱动规范资源与旧 alias；`.../document` 路由与 handler 已删除。`DELETE /cache?cwd=…` 经 `invalidate` handler 按作用域清缓存、不返回 scanId；`invalidate` 只清 core 缓存，不推进任何令牌。
- `state` / `registryView` / `promptLineage` 返回 `EndpointRead`（`{ value, etag }`），`etag` 是由 core 同代投影派生的 `b3s:` 内容清单令牌（不含修订、不做弱比较）；`state.value` 是 `{ cwd, scope }`；读资源返回资源 payload（无 `etag` 包装）；plan 拒绝、写报告、未知 agent 与未知资源分别保持 control 域形状 / `UnknownAgentError` / `ResourceNotFoundError`；缺 preview 端口抛 `EndpointUnavailableError`。
- `commit` / `registry` 把同一 scope 传给 core，写报告原样携带必填 `WriteReport.digests`（不新增读面令牌或读面体）；任一成功写后 core 已按受影响作用域级联失效 + 权威重读/重算，handler 不二次重算摘要；写后摘要失败由 core 显式抛错，handler 不吞成 200 报告。
- 资源写 `plan*/apply*Write` 把资源请求（agent 带严格 `identity`、apply 带可选 `base`）与归一化 scope 传给 core 的 `planResource` / `applyResourcePlan`，返回 `{ cwd, plan }` 或 `ResourceWriteEndpointResult`（stale-plan / plan-rejected / report；#307 report 分支带同源 `resource?`）；REST 写路由复用同一 handler 方法，REST 写计划资源复用其 plan 逻辑。
- `applyGroupAvailability` 把组可用性请求与归一化 scope 传给 core，返回 `{ cwd, result }`（`plan-rejected` 数据拒绝或 `report`）；REST `PATCH /model-groups/availability` 与 RPC `applyGroupAvailability` 复用同一实现，无 plan / base / stream。

### 4. 不变量与状态 / 生命周期

- handler 只依赖 core 公共面、contract 类型与 `node:path`，不 import 宿主包；无 handler 内部 revision 状态，两个面共享同一实例即可共享同值读面与令牌；chunk 每次现算、无物化缓存。

### 5. 错误与失败语义

- 域硬失败保持 `UnknownAgentError` / `ResourceNotFoundError` / `EndpointUnavailableError` / core 错误，由 RPC factory 翻译为 `RemoteError`、由 REST wire 映射状态（写后摘要失败是显式内部错误，不落成报告行）；plan 拒绝与失败写报告是数据而不是异常。

### 6. 扩展点

- 新增操作先扩展 `ControlHandler` 与 core，再让两个面的投影按各自通道调用；不要把 HTTP 状态码或 RemoteError 塞进 handler。

### 7. 示例或测试指针

- 测试：`test/endpoint-seam.test.ts`、`test/control-write-digests.test.ts`、`test/control-write-digest-failures.test.ts`、`test/prompt-lineage-route.test.ts`、`test/read-resources.test.ts`、`test/read-manifest.test.ts`、`test/control-rpc-surface.test.ts`、`test/control-client.test.ts`、`test/rest-action-resources.test.ts`（#258 资源路由 / #276 / #285 单槽 chunk、集合数组与 document 删除、模型详情 ETag / 兼容 alias / 缓存删除 / RPC 33 方法）、`test/resource-write-face.test.ts`。

### 8. 相关链接

- [control README](../control/README.md)、[Endpoint 接缝](../learn/host-and-panel.md#控制路由)

## createMemoryControlClient

### 1. 一句话职责

`createMemoryControlClient` 构造内存版控制客户端：直接包住 `ControlCore` 与可选预览端口，供测试、嵌入与适配器契约对照使用。

### 2. 定义 / 入口

- **定义**：`src/control/client.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **参数**：`ControlCore` 与 `MemoryControlClientOptions`（`cwd?`、`preview?`）；`preview` 是 `MemoryPreviewHandler`，第三参数可选接收严格身份 `{ providerId, origin }`（既有两参桩仍可赋值，#304）。
- **返回**：`ControlClientWithCapabilities`（冻结 `ControlClient` 加全部十个可选能力端口，含 `GroupSelectionPort`）。

### 3. 行为契约

- 实现冻结的 `ControlClient` 七个成员与 `registryView` / `promptPreview` / `promptLineage` / 三读面令牌可选能力；每个方法按调用 `cwd` 覆盖构造默认并遵守 `signal`（预中止与 await 后检查）。
- `commit` / `applyRegistryEdit` 把同一 scope 传给 core 并返回带必填 `digests` 的报告；core 的写后摘要失败折成 `ControlClientError(500, 'internal')`（无残缺 report），摘要值只透传不计算。
- 注入的 `preview` 收到归一化后的 `cwd`（相对 / 空串等软非法值归一为 `undefined`），与 handler 的 `promptPreview` 口径一致；`readAgentPromptPreview` 先预取消，再在预览面缺席时返回 503 `unavailable`，否则经 `ControlCore.assertAgentIdentity` 做最小严格身份断言（未知身份 404 `not-found`，不调用 `core.agentDetail`），最后调用注入桩并原样传递 `{ providerId, origin }`。
- `plan` 复用共享 `planDirtyEdits`，目标只由 `edits[].agentName` 决定，未知 agent 等拒绝作为数据返回；`commit` 任一编辑被拒抛 `ControlClientError(400, 'edit-rejected', …, { rejections })`，写报告失败经 `reportOrThrow` 映射 404 / 409 / 500；缺 preview 端口时 `promptPreview` 抛 `503 unavailable`。
- 内存适配器直接委托 core 的 `readState` / `readRegistryView` / `readPromptLineage`：返回 `{ kind: 'fresh', value, token }`，token 是与 HTTP/RPC 同算法、同内容的内容清单令牌；`invalidate(options?)` 按软边界 `cwd` 委托 core 作用域失效（缺省用户全局），不推进令牌；既有写方法的 await 后取消检查保持原样。
- 资源写直接调 core：`plan*` 返回带 base 的 `WritePlan`；`apply*` 调 `applyResourcePlan`（无 identity 的 agent 兼容按名，Agent 写带 `identity`），stale-plan / 计划拒绝 / 报告失败分别映射 409 / 400 / `reportOrThrow`；#307 起成功直接取 core 结果携带的同源薄资源表示（不再读回 detail / list；DELETE 204 不读且无 resource）并返回判别联合 `ResourceWriteOutcome`，缺 / 畸形 / 越权表示按 500 `internal`；`InvalidWriteRequestError` 映射 400 `invalid-request`。

### 4. 不变量与状态 / 生命周期

- 适配器无自身缓存；写操作委托 core，`invalidate` 只委托 core 按作用域失效（不传 cwd 即用户全局）；读面共享时与 HTTP / RPC 适配器同一端口语义。

### 5. 错误与失败语义

- 错误沿用 `ControlClientError` 与 `AbortError`；compose / chain 的 `UnknownAgentError` 经 `composeError` 折成 `404 not-found`。

### 6. 扩展点

- 新可选能力先作为交叉类型端口加入（如 `ReadTokenPort`），再在适配器实现并纳入同一契约套件。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（与 HTTP / RPC 重复对照，含 `readSnapshot` 状态形状 / promptLineage / readPromptLineage、失败与 abort）、`test/resource-write-port-contract.test.ts`（资源写三适配器契约）、`test/control-rpc-surface.test.ts`（令牌能力判定）、`test/registry-view-port.test.ts`、`test/prompt-preview-port.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ControlClient 参考](./control.md#controlclient)

## PromptPreviewPort

### 1. 一句话职责

`PromptPreviewPort` 是控制客户端上的可选提示词预览能力：一次按需请求经 `promptPreview(agentName, options?)` 返回已投影的 `PromptPreviewView`，不扩冻结的 `ControlClient`，也不重造宿主装配。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/preview.ts`；经 `src/control/index.ts` type-only 导出；规范结构守卫 `isPromptPreviewCapable` 为值导出（只判定 `promptPreview` 为函数，不验证冻结 `ControlClient` 或其他能力）。
- **实现**：内存、HTTP 与 RPC 适配器都实现 `promptPreview`；结果经 `previewViewOf` 从 `PromptPreviewResponse` 转渲染信封。
- **UI 消费**：`src/client/ui-core/preview-request.ts` 的 `previewHandlerOf` 经 `agent-identity.ts` 的严格身份解析与 `AgentResourceReadPort` 切片绑定规范资源路由；不再调用旧动作路由。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；调用语义与 `ControlClientOptions` 一致；缺读面时调用以 `ControlClientError(503, 'unavailable', …)` 拒绝；`signal` 预中止抛 `AbortError`。
- 已知 agent 的渲染错误由宿主读面以 `degraded` 数据返回；未知 agent 映射 404 `not-found`。
- 严格身份预览由 `AgentResourceReadPort.readAgentPromptPreview` 提供：REST `POST .../prompt-previews`、RPC 严格方法 `agentPromptPreview`、内存适配器先经 `ControlCore.assertAgentIdentity` 最小身份断言再调注入 preview 桩；检查顺序为预取消 → 503 → 404 → 注入桩，桩可选接收第三参数严格身份 `{ providerId, origin }`，既有两参桩仍可赋值（#304）。

### 4. 不变量与状态 / 生命周期

- 预览是一次按需请求，不缓存、不改变文档与 registry；可选能力缺席时调用方按规范结构守卫判定并禁用入口。

### 5. 错误与失败语义

- 错误沿用共享 `ControlClientError` / `AbortError` 词汇；已知 agent 的降级由宿主读面以 `degraded` 数据返回。

### 6. 扩展点

- 新预览字段须同时改 contract 的 `PromptPreviewResponse` / `PromptPreviewView`、`previewViewOf` 与调用方。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-port.test.ts`、`test/prompt-preview-route/wire.test.ts`、`test/control-rpc-surface.test.ts`、`test/control-port-guards.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[PromptPreviewResponse 参考](./contract.md#promptpreviewresponse)

## RpcControlResult

RPC 客户端调用结果的联合形状：成功为 `{ ok: true, value }`，失败为 `{ ok: false, error: { code, message, details? } }`；定义在 `src/control/client-contract/rpc-client.ts`，由连接器注入的 Remote 返回，再由客户端折回 `ControlClientError` / `AbortError`。

- 仅描述 RPC 传输层结果，不替代 control 的 `WriteReport` 或资源表示；`error.code` 按 `gateway/*` / `agent-atelier/*` 词汇映射，`details` 可携带 `cwd` / `report` / `rejections`；`agent-atelier/stale-plan` 映射为 409 `stale-plan`。

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)；[AgentAtelierRpcNamespace 参考](#agentatelierrpcnamespace)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## createRpcControlClient

### 1. 一句话职责

`createRpcControlClient` 构造浏览器安全的控制客户端 RPC 适配器：消费连接器传入的 Remote 服务实例，把 `agent-atelier` 命名空间的结果折回同一 `ControlClientError` / `AbortError` 语义。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/rpc-client.ts`（窄子入口）；经 `src/control/index.ts` 导出；运行期零宿主包。
- **参数**：`RpcControlClientOptions`（`remote`、`cwd?`）；`remote` 的结构切片是 `AgentAtelierRpcRemote` / `AgentAtelierRpcNamespace`。
- **返回**：`ControlClientWithCapabilities`。

### 3. 行为契约

- 三十三个方法按连接器挂载的命名空间调用（含 #266 的 `applyGroupAvailability`，其客户端消费端口归 #269；#276 的 `agentChunks` / `modelChunks` 返回裸 `ChunkPayload[]`；#304 的 `agentChainReport` / `agentPromptPreview` 透传三元身份；`modelDetail` 返回 `{ value, etag }` 数据、由调用方自行实现条件判断）；结果失败分支映射控制错误：`gateway/input-invalid` / `gateway/arguments-invalid` / `gateway/bad-request` / `agent-atelier/invalid-request` → 400 `invalid-request`，`agent-atelier/not-found` → 404，`edit-rejected` → 400（保留 rejections），`agent-atelier/stale-plan` → 409 `stale-plan`，`conflict` / `read-only` → 409（保留 report），`unavailable` → 503，`gateway/cancelled` → `AbortError`；写报告失败仍走 `reportOrThrow`。组选择 apply 在 RPC 支持可选 `mode: 'stream'`（客户端消费 `accepted → committed → state` 帧并回调 `onFrame`；`state` 为唯一终态，断线按结果未知报错并提示回读）；HTTP 适配器对该模式走一元降级。资源写：`plan*` 调 `plan*Write` 返回 `plan`；`apply*` 调 `apply*Write` 并以 `reportOrThrow` 校验成功报告，结果平铺的 `resource` 与 report 一起校验（agent 恒有；model / alias 非 DELETE 必有、DELETE 缺席且不得带 resource；缺 / 畸形按 500 `internal`），不再补读 `agentDetail` / `modelDetail` / `listAliases`，结果归一为判别联合 `ResourceWriteOutcome`（200/201 带 resource，204 无 resource 且 `unchanged: false`），不计算摘要。
- legacy `snapshot()` 并调 `snapshot`、`listAgents`、`listModels`、`listAliases`、`findings`、`assemblies`、`registryLayers`、`promptLineage` 后经 `legacy-snapshot.ts` 的 `composeControlSnapshot` 组合（不取 agent 正文；sysPrompt 取自 `promptLineage`，digest 元数据用服务端 `entryETag` / `chunks`）；冻结七成员位于 `rpc-legacy.ts` 外层兼容模块，新能力路径不调用 legacy 成员。
- `readSnapshot` / `readRegistryView` / `readPromptLineage` 返回 `{ kind: 'fresh', value, token }`，token 是服务端 `etag` 数据字段映射的内容清单令牌；`readSnapshot.value` 为 `{ cwd, scope }`；RPC 面不发送条件请求。

### 4. 不变量与状态 / 生命周期

- 无内部缓存，无运行期宿主 import；连接器传入的 Remote 实例和命名空间是唯一传输入口。

### 5. 错误与失败语义

- 预中止、调用后中止、`AbortError`、`gateway/cancelled` 都折成同一 `AbortError`；`!ok` 的 Remote failure 与抛出的结构化 Remote failure 折成对应 `ControlClientError`，非法结果对象折成 500 `internal`。

### 6. 扩展点

- 新增 RPC 方法须同步共享元数据表 `ENDPOINT_OPERATIONS`、`AgentAtelierRpcNamespace` 与两端显式方法体；宿主 descriptor 与手写 Client contribution 由同一张表派生，不要改变 `ControlClient` 冻结成员表。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（与内存 / HTTP 三适配器新能力契约）、`test/control-client-legacy.test.ts`（冻结七成员 RPC 兼容路由）、`test/legacy-snapshot.test.ts`（RPC legacy 快照组合与隔离）、`test/resource-write-port-contract.test.ts`（资源写 RPC 契约与错误映射）、`test/control-rpc-surface.test.ts`（令牌透传与失败映射）、`test/endpoint-seam.test.ts`（两面同值令牌与读资源 / 资源写 descriptor）、`test/read-resources.test.ts`（RPC 读资源镜像）、`test/prompt-lineage-route.test.ts`（继承读面）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ADR-0013 RPC 主面](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0015 提示词摘要与读面内容令牌](../adr/0015-blake3-prompt-digest.md)

## ReadTokenPort

### 1. 一句话职责

`ReadTokenPort` 是 `ControlClient` 的可选读面令牌能力：调用方取得读值与该读面的服务端内容清单令牌，或用上一令牌发起 REST 条件请求。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/read-token-port.ts`；`ReadTokenPort` / `ReadTokenOptions` / `ReadTokenResult` 经 `src/control/index.ts` type-only 导出，规范结构守卫 `isReadTokenCapable` 为值导出；全能力聚合见 `ControlClientWithCapabilities`。
- **实现**：HTTP、RPC 与内存适配器；结构守卫 `isReadTokenCapable` 只判定 `ReadTokenPort` 能力：入参放宽为 `unknown`、谓词收窄为 `ReadTokenPort`，仅在 `readSnapshot` / `readRegistryView` / `readPromptLineage` 三个方法均为函数时返回真（非对象 / `null` / `undefined` 为假）；它不表示全能力聚合，浏览器 binder 对只需要的读方法经 `Pick<ReadTokenPort, ...>` + 共享 `methodSliceOf` 消费。

### 3. 行为契约

- `readSnapshot(options?)`、`readRegistryView(query, options?)` 与 `readPromptLineage(options?)` 返回 `{ kind: 'fresh', value, token }` 或 `{ kind: 'not-modified', token }`；`readSnapshot.value` 是 `/state` 的 `{ cwd, scope }`；`options.ifNoneMatch` 交给 REST 发带引号的 `If-None-Match`，RPC 不用条件请求只返回 fresh + token，内存直接返回 core 的内容令牌。
- 同一内容投影在 REST / RPC / 内存三面返回同一 token；成功写只有改变该读面内容时才换 token；`invalidate` 不改变 token；不修改 `ControlClient` 成员表。

### 4. 不变量与状态 / 生命周期

- 令牌由服务端 core 按内容清单计算（`b3s:` + base64url(BLAKE3(规范 JSON 清单))），与响应同投影派生；不是弱/强验证器，不做 revision；客户端只按带引号线格式传输 / 解包，不自行生成或重算令牌。

### 5. 错误与失败语义

- 条件读的 304 必须带 `etag`，否则 500 `internal`；未变化返回 `not-modified` 而不是错误；旧 / 未知令牌按普通 200 fresh 读取；预中止抛 `AbortError`，与普通调用一致。

### 6. 扩展点

- 未来缓存层使用 fresh token 对比本地缓存；新增带令牌的读面须定义清单字段分类并把传输 / 采集字段剔除，复用服务端同值令牌；不要恢复 revision 或弱比较。

### 7. 示例或测试指针

- 测试：`test/control-rpc-surface.test.ts`、`test/endpoint-seam.test.ts`、`test/registry-view-route.test.ts`、`test/prompt-lineage-route.test.ts`、`test/read-manifest.test.ts`、`test/control-client.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ADR-0015 提示词摘要与读面内容令牌](../adr/0015-blake3-prompt-digest.md)

## ControlClientWithCapabilities

### 1. 一句话职责

`ControlClientWithCapabilities` 是控制客户端唯一全能力聚合（#303 / #289）：冻结的 `ControlClient` 加上全部十个可选能力端口（预览、关系投影、提示词继承投影、agent 集合读、agent 资源读、诊断读、读面令牌、组选择写、组可用性写与单实体资源写，含 `GroupSelectionPort`）；它不新增运行时行为，也不是结构守卫。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/capabilities.ts`（纯类型模块，零运行期导出 / 导入）；经 `src/control/index.ts` type-only 导出。
- **组成**：`ControlClient & PromptPreviewPort & RegistryViewPort & PromptLineagePort & AgentReadPort & AgentResourceReadPort & DiagnosticReadPort & ReadTokenPort & GroupSelectionPort & GroupAvailabilityPort & ResourceWritePort`。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回该类型；连接器解析结果 `client` 与三适配器契约夹具也使用它，`AtelierMainInjected.controlClient` 仍保持冻结 `ControlClient`。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；组合成员各自保持对应端口的调用语义、错误映射与取消语义。
- 各端口各有唯一规范 `is<Capability>Capable` 结构守卫检查本端口全部方法；聚合类型不是结构守卫，调用方只消费需要的端口或 `Pick<Port, ...>` 切片（共享 `methodSliceOf`），不复制接口与守卫。

### 4. 不变量与状态 / 生命周期

- 纯类型组合，无运行时状态；三个适配器共享同一组 DTO、错误类与内容清单令牌规则（由服务端 core 产生，客户端不重算）。

### 5. 错误与失败语义

- 沿用各成员端口的 `ControlClientError` / `AbortError` 语义；本类型不引入新的错误码。

### 6. 扩展点

- 新增可选能力时先扩展对应端口、规范守卫、三适配器与全能力聚合；不要直接扩冻结的 `ControlClient`，也不要恢复旧的能力转发别名或兼容壳。

### 7. 示例或测试指针

- 测试：`test/control-port-guards.test.ts`（十端口守卫与聚合类型覆盖）、`test/control-client.test.ts`（三适配器契约与 abort）、`test/control-rpc-surface.test.ts`（令牌能力判定与跨面令牌）、`test/registry-view-port.test.ts`、`test/prompt-lineage-route.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ControlClient 参考](./control.md#controlclient)、[ReadTokenPort 参考](./control.md#readtokenport)

## selectControlSurface

### 1. 一句话职责

`selectControlSurface` 是纯客户端选面函数：按能力探测、调试口与成本权重在 RPC 主面与 REST 回退面之间选择；不读取浏览器网络 API。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/surface.ts`（窄子入口）；经 `src/control/index.ts` 导出；辅助 `parseControlSurfaceDebug` / `readControlSurfaceDebug` / `resolveControlSurfaceDebug` 与常量 `CONTROL_SURFACE_QUERY_PARAM = 'agentAtelierSurface'`。
- **输入**：`ControlSurfaceInput`（`rpcAvailable`、`debug?`、`weights?`）。

### 3. 行为契约

- RPC 不可用恒为 `rest`；否则调试口 `rest` / `rpc` 优先；否则比较可选成本权重（缺省 `rpc:0`、`rest:1`，低者胜、平局取 RPC）。
- 调试值来自 URL 查询参数或连接器 config，URL 优先；无效值回落自动；没有用户可见切换设置。

### 4. 不变量与状态 / 生命周期

- 纯函数、每次求值独立；权重入参是未来网络信号接缝，当前只有调试口驱动覆盖，不读 `navigator.connection`。

### 5. 错误与失败语义

- 非法调试值 / 非有限权重按缺省处理，不抛错；不可用的强制面不会越过能力探测。

### 6. 扩展点

- 新增成本信号源时只填 `weights` 入参，不改 `ControlClient` 或各适配器。

### 7. 示例或测试指针

- 测试：`test/control-rpc-surface.test.ts`、`test/dsh-client-apply.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[dsh README](../dsh/README.md)、[ADR-0015 提示词摘要与读面内容令牌](../adr/0015-blake3-prompt-digest.md)

## normalizeEndpointCwd

### 1. 一句话职责

`normalizeEndpointCwd` 把任意 `cwd` 输入按软工作空间边界归一化成合法绝对路径或 `null`（用户全局）；它不决定信封层是否把非字符串当协议错误。

### 2. 定义 / 入口

- **定义**：`src/control/endpoint.ts`；经 `src/control/index.ts` 导出。依赖 `node:path`，只在宿主侧共享，不进浏览器包。
- **调用方**：`createControlHandler` 的每个操作、`src/dsh/host/wire.ts` 的 `readCwdValue` 薄包装，以及宿主 strict `cwdCodec`（经 `readCwdValue`）。

### 3. 行为契约

- 非字符串、空串、超过 `MAX_CWD_LENGTH`（4096）、含 NUL 或非绝对路径一律返回 `null`（用户全局）；合法绝对路径原样返回。
- 非字符串的策略由信封层显式决定：REST POST JSON body 非字符串返回 400 `invalid-request`；RPC strict codec 对非字符串抛 `TypeError`（网关转为 `gateway/input-invalid`，客户端映射 400 `invalid-request`）；直接 handler 与内存适配器按软边界归一为 `null`。

### 4. 不变量与状态 / 生命周期

- 纯函数、无状态、无 I/O、不读取 `process.cwd()`；同一输入总是得到同一结果。

### 5. 错误与失败语义

- 本函数不抛错；空值、非字符串与软非法字符串都作为 `null` 数据返回。

### 6. 扩展点

- 字符串 cwd 软规则只保留这一份实现；新增调用方复用本函数，不复制长度 / NUL / 绝对路径判断。

### 7. 示例或测试指针

- 测试：`test/endpoint-cwd-contract.test.ts`（直接 handler / 内存、REST、宿主 codec、RPC 客户端四层表驱动）、`test/endpoint-seam.test.ts`、`test/host-wiring.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [control README](../control/README.md)、[ADR-0007 工作空间范围软边界](../adr/0007-workspace-scope-soft-fallback.md)、[createControlHandler](./control.md#createcontrolhandler)

## RegistryKind

### 1. 一句话职责

`RegistryKind` 是 registry 条目的类别闭集（别名 `alias` 与模型条目 `model`）：它回答“这一行 / 这一查询在讨论哪一类 registry 条目”，不携带条目名、层或可用性事实，也不决定展示词或写出策略。

### 2. 定义 / 入口

- **定义**：`src/control/registry-view.ts`，由共享枚举表 `REGISTRY_KINDS`（`src/contract/registry-query.ts`）派生；经 `src/control/index.ts` 公共入口导出。
- **消费面**：`RegistryViewQuery.kind`、`RegistryRow.kind`、`RegistryView.counts`、`RegistrySelection.kind` 与控制路由的 `/registry-view` 查询校验都使用同一闭集；闭集值也进入 `src/contract` 的查询枚举表，服务端 DTO 与客户端查询共享。

### 3. 行为契约

- 只有两个取值：`alias`（别名声明）与 `model`（模型条目）；新增类别必须同时扩展 `REGISTRY_KINDS` 表、投影核心、查询校验与客户端展示词，不允许在某一侧单独写字符串。
- 它是类型级闭集，不是运行期工厂；查询与行只带该字段值，行内容、计数与层事实仍由服务端 `RegistryView` 投影给出。
- 与 `RegistrySpace`（`merged` / `project` / `user`）正交：类别决定列哪一类条目，空间决定看哪一层 / 合并面。

### 4. 不变量与状态 / 生命周期

- 纯类型值，无内部状态、无缓存；同一取值在所有 DTO、查询与客户端 UI 状态中含义一致。
- 不随快照刷新或写入改变；写入结果的解释由 `RegistryEdit` 的判别字段与投影重取承担。

### 5. 错误与失败语义

- 类型层面拒绝表外字符串；运行期查询参数校验由控制路由完成，非法值返回请求错误而不是静默落到某个类别。
- 该类型不定义错误对象，也不以异常表达“类别不存在”。

### 6. 扩展点

- 新增条目类别时按 `REGISTRY_KINDS` 单一来源扩展，并同步 `src/contract` 枚举表、`src/control/registry-view.ts`、客户端展示词助手与测试夹具；不要在视图内自建类别联合。
- 类别相关展示词归客户端 `registry-model.ts` / `model-links.ts` 的纯助手并按译者座位返回译文；控制域只提供闭集值。

### 7. 示例或测试指针

- 定义与投影：`src/control/registry-view.ts`、`src/control/registry-relation.ts`；查询与枚举表：`src/contract/registry-query.ts`、`src/contract/diagnostics.ts`。
- 测试：`test/control-registry-view.test.ts`、`test/registry-view-route.test.ts`、`test/registry-model-page.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[模型与别名 · 别名](../learn/models.md#别名)
- [Control 核心接口参考](./control.md)、[control README](../control/README.md)、[contract README](../contract/README.md)、[GLOSSARY](../../GLOSSARY.md)
+
## ControlStatePayload

### 1. 一句话职责

`ControlStatePayload` 是瘦身后 `/state` 读面的值形状：请求生效的 `cwd` 与解析出的 `ControlScope`；它不携带 agents / models / findings / assemblies / layers 或 `scanId`，也不再是完整 `ControlSnapshot`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/read-contract.ts`；经 `src/control/index.ts` type-only 导出，`EndpointStatePayload`（`src/control/endpoint.ts`）是同一形状的端点别名。
- **生产者**：`ControlCore.readState()`（`src/control/core.ts`）与 `ControlHandler.state()`（`src/control/endpoint.ts`）；REST `GET /agent-atelier/state`、RPC `snapshot` 结果值、`ReadTokenPort.readSnapshot` 的 fresh 值。
- **消费者**：HTTP / RPC 适配器用 `{cwd, scope}` 作为组合 `ControlSnapshot` 的范围来源；`ReadTokenPort` 调用方取得该值及其内容清单令牌。

### 3. 行为契约

- `cwd` 为归一化后的请求目录（`string | null`）；`scope` 为同代解析结果 `{ cwd, projectRoot }`；两者都来自同一次 `resolveScope`，不混用上一代或其它投影。
- 除这两个字段外没有其它业务 / 采集字段；新增字段必须同时补 `read-manifest.ts` 的 `stateSchema` 分类，否则守恒守卫以 `ManifestFieldClassificationError` 拒绝（宿主 500）。
- 读取遵循软 cwd 边界：裸字符串在信封层归一，重复 `cwd` 查询为 400；`/state` 不再消费或回显 `scanId`，也不承载原聚合字段（改由 `/findings`、`/assemblies`、`/registry-layers` 与读资源端点承接）。

### 4. 不变量与状态 / 生命周期

- 纯数据值，无方法、无缓存；内容清单令牌由 `manifestTokenOfState` 派生，`invalidate()` 不改变它，scope / cwd 变化才改变令牌；同内容在 REST / RPC / 内存三适配器得同一令牌。
- 与完整 `ControlSnapshot` 的关系是「范围输入」而非替代：HTTP/RPC 的 `snapshot()` 由该值加读资源 / 投影组合，内存适配器的 `snapshot()` 仍直接取 core 完整投影。

### 5. 错误与失败语义

- 本身不抛错；非法 cwd 由信封 / `normalizeEndpointCwd` 归一为 `null`。内容清单字段缺失或新增未分类字段时由清单 / handler 层抛错或 500，不静默降级为 `{cwd, scope}` 的子集。

### 6. 扩展点

- 若 `/state` 需要新增基本配置字段，同时修改 `types.ts`、`read-manifest.ts` 的 `stateSchema`、REST / RPC 测试与客户端组合；不要恢复旧聚合字段或 `scanId`。

### 7. 示例或测试指针

- 测试：`test/endpoint-seam.test.ts`（`{cwd, scope}` 与内容令牌 / 304）、`test/control-client.test.ts`（三适配器 `readSnapshot`）、`test/read-manifest.test.ts`（状态清单守恒）、`test/registry-view-route.test.ts` / `test/health-observation.test.ts`（`/state` 形状回归）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [ControlSnapshot 参考](./control.md#controlsnapshot)、[ControlCore 参考](./control.md#controlcore)、[ReadTokenPort 参考](./control.md#readtokenport)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## MAX_EDITS

### 1. 一句话职责

单次计划 / 提交 / 资源写请求允许的最大编辑条数：control 层的单一来源常量（当前 200），同时约束 REST / RPC 信封 reader 与资源写内核入口。

### 2. 定义 / 入口

- **定义**：`src/control/limits.ts`；经 `src/control/index.ts` 导出，并由 `src/dsh/host/limits.ts` / `src/dsh/host/wire.ts` / `src/dsh/host/index.ts` 重导出给宿主层。
- **消费者**：`src/dsh/host/wire.ts` 的 `readEdits`、`src/control/write-kernel/resource-writes.ts` 的 `validateResourceWriteRequest`（及 `planResourceEdits` / `ControlCore.planResource` / `applyResourcePlan` 入口）。

### 3. 行为契约

- 值是正整数 200；所有 document edits 与资源补丁数组超过该上限时走信封错误（REST/RPC 400 `invalid-request` 或 control `InvalidWriteRequestError`），不进入规划、不产生 `WriteRejection`。
- 上限只有这一处常量，`src/dsh/host/limits.ts` 只做 re-export，不保留本地副本。

### 4. 不变量与状态 / 生命周期

- 编译期常量、无状态；修改值只改 `src/control/limits.ts` 并同步测试。

### 5. 错误与失败语义

- 超限是请求信封错误而非写报告失败；不会触发部分写入或报告。

### 6. 扩展点

- 新的编辑批量入口必须复用该常量与 `validateResourceWriteRequest` 的上限判定，不自行复制数字。

### 7. 示例或测试指针

- 测试：`test/control-resource-writes.test.ts`（超限抛 envelope 错误）、`test/host-wiring.test.ts`（wire 超限 400）、`test/plugin.test.ts`（导出面）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [WritePlan 参考](./control.md#writeplan)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## foldWriteReport

### 1. 一句话职责

把一份 `WriteReport` 折叠为统一的 HTTP 状态、错误码与决定消息：REST wire、RPC 边界与客户端 `reportOrThrow` 的唯一状态折叠实现。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出，返回形状 `WriteReportFold` 同文件定义并 type-only 导出。
- **消费者**：`src/dsh/host/wire.ts` 的 `reportResult`、`src/dsh/host/endpoint.ts` 的 `assertWriteReport`、`src/control/client-contract/client-errors.ts` 的 `reportOrThrow`。

### 3. 行为契约

- 全局严重度：任一 `conflict` / `read-only` 行 → 409（存在 `conflict` 行取 `conflict`，否则 `read-only`）；否则任一 `not-found` → 404；否则任一 `invalid-content` / `invalid-edit` / `io-error` → 500 `internal`；全部成功 → 200。
- `code` 仅在非 200 时有值（`conflict` / `read-only` / `not-found` / `internal`）；`message` 与 `failure` 取决定状态的严重度层中报告顺序第一条失败行（不是所有失败行的第一条）；全成功时两者为 `undefined`。
- 旧 `/commit` 多文件混合失败按此全局优先级有意变更；旧 `/registry` 单行投影仍只出现 404 / 409 / 500，不会变成 400。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态、无 I/O、不读 locale；相同报告恒得到相同折叠结果。
- 不再保留 `statusForWriteReport` / `codeForReport` 两套独立判定；wire、RPC、客户端消费同一 helper。

### 5. 错误与失败语义

- 自身不抛错；调用方按 `status` / `code` / `message` 生成响应或 `ControlClientError` / `RemoteError` 并保留原报告。
- 没有失败行时固定 200，不把成功报告误折为错误。

### 6. 扩展点

- 新增 `WriteFailureCode` 时更新本函数严重度层与测试；不要在其他层新增第二套状态映射。

### 7. 示例或测试指针

- 测试：`test/control-resource-writes.test.ts`（混合严重度、决定层消息、`reportOrThrow`）、`test/host-wiring.test.ts`（`/commit` 混合失败折叠）、`test/control-client.test.ts`（三适配器错误一致）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [WriteReport 参考](./control.md#writereport)、[WriteResult 参考](./control.md#writeresult)、[ControlClientError 参考](./control.md#controlclienterror)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## InvalidWriteRequestError

### 1. 一句话职责

资源写请求的信封层拒绝错误：非法资源 / 编辑 kind、身份失配、未知资源（无 add 创建）与超过 `MAX_EDITS` 时抛出，对应 400 `invalid-request`，不是 `WriteRejection`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出。
- **抛出方**：`src/control/write-kernel/resource-writes.ts` 的 `validateResourceWriteRequest` / `readAgentResourceWriteReadSet`、`src/control/write-kernel/registry-edit.ts` 的 `planRegistryResource`（未知且无 add 创建）、`ControlCore.planResource` / `applyResourcePlan`。

### 3. 行为契约

- `name` 固定 `'InvalidWriteRequestError'`，只读 `code` 固定 `'invalid-request'`；`message` 为一行说明。
- 非法 kind / 身份失配 / 超上限在读取前抛出；未知资源在读集解析 / 计划入口抛出（模型 / 别名在编辑含 `addModel` / `addAlias` 创建时允许未知）。
- 旧兼容 `/plan` `/commit` `/registry` 的窄 reader 与 legacy adapter 不改变旧语义：文档编辑未知 agent 仍是拒绝数据，旧 `/registry` 未知条目仍投影为单行 `not-found` 报告（404），不暴露 400 `edit-rejected`。

### 4. 不变量与状态 / 生命周期

- 纯错误类型，无状态；不携带 partial report，不触发写入。

### 5. 错误与失败语义

- 由宿主新资源写面（#261）映射为 400 `invalid-request`；旧 legacy 路由不直接出现该 400。

### 6. 扩展点

- 新资源写 entry 必须复用 `validateResourceWriteRequest` 与同一错误类型，不新增平行信封错误类。

### 7. 示例或测试指针

- 测试：`test/control-resource-writes.test.ts`（非法 kind / 身份失配 / 未知资源 / 超限）、`test/host-wiring.test.ts`（旧路由不暴露 400）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [WriteRejection 参考](./control.md#writerejection)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## ResourceWriteRequest

### 1. 一句话职责

单实体资源写请求的域输入：目标资源 `{ kind, name }`、资源补丁数组与可选计划 `base`；配套类型 `WriteResourceTarget` / `WriteResourceKind` / `ResourceWriteEdit` 描述三类资源（agent / model / alias）与既有 `DocumentEdit` / `RegistryEdit` 词汇。

### 2. 定义 / 入口

- **定义**：`src/control/write-kernel/write-contract.ts`；经 `src/control/index.ts` type-only 导出；配套 `ControlCore.planResource` / `applyResourcePlan`。
- **消费者**：`src/control/write-kernel/resource-writes.ts` 的 reader / 纯计划器、`src/control/core.ts`、`src/control/endpoint.ts` 的写 handler、`src/control/client.ts` / `src/control/client-contract/http-client.ts` / `src/control/client-contract/rpc-client.ts` 与 `src/dsh/host/wire.ts` / `endpoint.ts` 的新 REST/RPC 资源写面（#261）。

### 3. 行为契约

- `resource.kind` 只接受 `agent` / `model` / `alias`；每笔编辑必须是该资源允许的 kind，且 `agentName` / `modelName` / `alias` 等于 `resource.name`；否则信封 `InvalidWriteRequestError`。
- agent 资源只收 `setBlockText` / `setFrontmatterField`；model 资源只收 `setSysPrompt` / `setModelGroup` / `setAvailable` / `addModel`（可带 `modelGroup?`）/ `deleteModel`（#267 增 `setModelGroup` 与 `addModel.modelGroup`）；alias 资源只收 `remapAlias` / `addAlias` / `deleteAlias`。`edits` 上限为 `MAX_EDITS`。
- agent 请求可带可选 `identity: { providerId, origin }`（#261）：存在时资源 reader 按三元身份 `(providerId, origin, name)` 查找 agent，而非仅按 `name`；未知三元身份是信封 `invalid-request`；非 agent 资源带 identity 也被信封拒绝；base 的读集清单包含命中的文档身份。
- `base` 来自 `planResource` 返回的读集 base（`wbase:v1:` 前缀）；`applyResourcePlan` 带 `base` 不符时先返回 `stale-plan`（409 语义、零写无 report），不带 `base` 按当前盘面重新计划。
- 纯计划函数 `planResourceEdits` 在 `src/control/write-kernel/resource-writes.ts` 内导出供测试 / 内核使用，不扩大公共入口；它同输入同输出、无写 I/O。

### 4. 不变量与状态 / 生命周期

- 请求是纯数据；计划与 base 为临时值，不落盘、不缓存、不复用读面令牌 / entry ETag / chunk ETag / revision / scanId。
- 同一资源内多笔编辑按输入顺序在虚拟状态求值，`editIndex` 恒为输入下标；任一拒绝整集零写。

### 5. 错误与失败语义

- 信封错误抛 `InvalidWriteRequestError`；计划拒绝作为 `WriteRejection` 数据（`plan-rejected` / `WritePlan.rejections`）；`stale-plan` 仅 `applyResourcePlan` 返回。

### 6. 扩展点

- 现有编辑种类受各资源 adapter 白名单限制；不新增字段补丁包装层、`source` 字段、通用幂等键或跨文件事务。

### 7. 示例或测试指针

- 测试：`test/control-resource-writes.test.ts`（三类资源计划 / 应用 / 信封拒绝 / base）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [WritePlan 参考](./control.md#writeplan)、[ResourceApplyResult 参考](./control.md#resourceapplyresult)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## ResourceApplyResult

### 1. 一句话职责

资源写入口 `ControlCore.applyResourcePlan` 的领域回答判别联合：`stale-plan`、`plan-rejected`（带拒绝）或 `report`（已执行的分文件报告 + 可选同源 `resource`）。

### 2. 定义 / 入口

- **定义**：`src/control/write-kernel/write-contract.ts`；经 `src/control/index.ts` type-only 导出。
- **生产者**：`ControlCore.applyResourcePlan`（`src/control/core.ts`）；`src/control/endpoint.ts` 的 `ResourceWriteEndpointResult` 与 `src/dsh/host/wire.ts`（REST 同源资源表示 / 写阶段 report / stale-plan）及 `src/dsh/host/endpoint.ts`（RPC `{cwd, report, resource?}` / RemoteError）消费并映射（#261 / #293 / #307）。

### 3. 行为契约

- `{ kind: 'stale-plan' }`：带 base 与当前读集 base 不符，先于计划拒绝判定，零写、无 report。
- `{ kind: 'plan-rejected', rejections }`：当前计划存在任一拒绝，零写、无 report；旧路由不把这个形状暴露为 400（旧 `/commit` 走自身 plan-rejected 路径，旧 `/registry` 投影为单行报告）。
- `{ kind: 'report', report, resource? }`：计划无拒绝并进入写阶段；`report` 是逐文件结果（含 `editIndices` / 净零 `unchanged` / 必填 `digests`），非 2xx 状态由 `foldWriteReport` 折叠；全成功且非 DELETE 时 `resource` 为与 `digests` 同一次权威读取产出的薄表示（`unchanged` 也可带），DELETE 不读表示、无 `resource`，写阶段失败无 `resource`。

### 4. 不变量与状态 / 生命周期

- 三种结果互斥；`stale-plan` / `plan-rejected` 不返回 report，符合「非 2xx 带 report ⇒ 已执行」不变量。
- 写阶段后的报告是冻结数据；写后失效、权威读取、摘要重算与表示投影任一失败显式抛 `WriteDigestError` 而不是返回残缺 report / resource。

### 5. 错误与失败语义

- 信封错误（`InvalidWriteRequestError`）与写后读取 / 摘要 / 投影失败（`WriteDigestError`）作为异常抛出；计划拒绝与写失败行保持数据。

### 6. 扩展点

- 不新增 `kind`；状态码与错误码折叠统一走 `foldWriteReport`；资源表示响应转换由 #261 的 `ResourceWriteEndpointResult` / `ResourceWritePort` 承接。

### 7. 示例或测试指针

- 测试：`test/control-resource-writes.test.ts`（stale-plan 优先、plan-rejected 零写、report 带归属下标 / unchanged / digests / resource）、`test/control-write-kernel.test.ts`、`test/control-write-digests.test.ts`、`test/control-write-digest-failures.test.ts`。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [ResourceWriteRequest 参考](./control.md#resourcewriterequest)、[WriteReport 参考](./control.md#writereport)、[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)
## GroupSelectionOperationKind

组选择写面五值操作联合：`selectAll` / `clear` / `invert` / `unlink` / `deleteGroupState`；定义在 `src/control/model-group/group-operation.ts`，经模型组公共入口与 `src/control/index.ts` type-only 导出；`client-contract` 仅经矩阵 `typeEntries` 纯类型引用。

- 单组作用域只收 `group`（任意字符串放 body、不进路径段）与 `layer`；跨组 / 全局 / 当前配置 ALL 形状为信封错误 400 `invalid-request`。
- `invert` 要求匹配的独立 `base`（缺失或不符 409 `stale-plan`，优先于计划拒绝且零写）；`unlink` 只摘除一条显式选择，`deleteGroupState` 显式删除记录（含孤儿），不自动清理。
- 幂等操作与重复 `unlink` 收敛 `unchanged`（不写盘、不改 mtime）；所有 apply 在共享单一写临界区内，零写拒绝 / `stale-plan` 仍保守失效，成功写做一次权威写后读取 / 重算。
- 写面复用策略管理器协议与统一写内核；不新增编辑种类、不改读面字段。测试：`test/control-group-selection-write.test.ts`。

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)；[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## GroupSelectionRequest

组选择写面的单组请求形状：`{ cwd?, group, layer, operation, entry?, base?, mode? }`；定义在 `src/control/model-group/group-write-contract.ts`，经模型组公共入口与 `src/control/index.ts` type-only 导出。

- 入口：REST `PATCH /agent-atelier/model-groups/selection`（一元终态结果）与 `POST /agent-atelier/model-groups/selection/plan`（预览）；RPC `planGroupSelection` / `applyGroupSelection`（可选 `mode: 'stream'`）。
- `cwd` 软边界非法归一为用户全局；`group` 为任意非空字符串（长度上限 4096，NUL 非法）；未知字段与跨组字段 400 `invalid-request`；不存 plan token、不用 `If-Match` 或通用幂等键。
- 取消只在文件边界生效；跨进程按 LWW；REST 不建 SSE/NDJSON，接受一元降级。测试：`test/control-group-selection-write.test.ts`。

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## GroupSelectionPlan

组选择 plan / preview 的纯数据回答：规范选择、E、数据化拒绝与独立不透明 base；定义在 `src/control/model-group/group-write-contract.ts`。

- 字段：`group`、`layer`、规范 `operation`、`entry?`、`effectiveMembers`（E 按 codepoint 排序）、`selection?`（`deleteGroupState` 时缺省）、`rejections`、`base`、`unchanged`、`managerId?`。
- `base` 为 `wbase:v1:…`，只覆盖读集（作用域、层声明、E、解析后组态与所有权 / 诊断），不复用读面令牌 / entry / chunk ETag / scanId；同读集同结果；有拒绝仍返回预览数据。

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[control README](../control/README.md)

## GroupSelectionWriteReport

组选择 apply 报告：继承 `WriteReport` 外壳，区分本地逐文件行与策略管理器结果词汇；定义在 `src/control/model-group/group-write-contract.ts`。

- `results` 只含真实本地逐文件行（不伪造本地 `file` 行）；`digests` 恒为 `[]`；管理器词汇为 `outcome` / `managerId?` / `diagnostics` / `changed` / `writeState`（`written` / `unchanged` / `not-written` / `unknown`）/ `selection?` / `resolution?` / `effectiveMembers?`。
- `foldGroupSelectionReport` 与 `foldWriteReport` 共用优先级（409 conflict / read-only > 404 not-found > 500 internal）；非 2xx 带 report 仅限已进入管理器写调用；写后读取失败显式内部错误。测试：`test/control-group-selection-write.test.ts`。

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[WriteReport 参考](./control.md#writereport)、[control README](../control/README.md)

## GroupSelectionStreamFrame

RPC 可选 `mode: 'stream'` 的组选择 apply 帧联合：`accepted → committed → state`；传输协议 DTO 定义为 `GroupSelectionAcceptedFrame` / `GroupSelectionCommittedFrame` / `GroupSelectionStateFrame` / `GroupSelectionStreamFrame` / `GroupSelectionTerminalResult`，与共享定序常量 `GROUP_SELECTION_STREAM_FRAME_ORDER`、`GroupSelectionStreamFrameKind` 同住 `src/control/client-contract/group-selection-frames.ts`（browser-safe，不进模型组领域入口）。导出面：五个帧 / 终态类型经 `src/control/index.ts` type-only 导出；`GROUP_SELECTION_STREAM_FRAME_ORDER` 与 `GroupSelectionStreamFrameKind` 由 `src/control/client-contract/index.ts` 的 `export *` 运行期 / 类型导出（`src/control/index.ts` 不导出该常量）；帧组装 helper（`groupSelectionAcceptedFrameOf` / `groupSelectionCommittedFrameOf` / `groupSelectionStateFrameOf`）定义在 `src/control/client-contract/group-selection-client.ts` 并由内存 / HTTP / RPC 三个适配器（`src/control/client.ts`、`client-contract/http-client.ts`、`client-contract/rpc-client.ts`）消费，常量 `GROUP_SELECTION_STREAM_FRAME_ORDER` 目前由 `test/group-selection-client.test.ts` 直接导入断言；领域请求 / 计划 / 报告 / apply 结果来自模型组纯类型模块。

- `accepted` 在归一化后写前发送；`committed` 仅在原子写成功且写后权威读取成功后才发送；`state` 是唯一终态帧（含拒绝 / 失败 / 内部错误）。
- 一元 RPC 与 REST 接受一元终态降级；单代流不续接；断线按结果未知处理并提示回读；客户端经可选 `GroupSelectionPort`（不扩冻结 `ControlClient`）消费。

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)；[control README](../control/README.md)

## GroupAvailabilityAction

组可用性开关动作（#266）：`'open' | 'close'`；定义在 `src/control/model-group/group-operation.ts`，经模型组公共入口与 `src/control/index.ts` 导出。

- `open` 只消除声明 `available: false` 的触发者；`close` 给全部可写且声明 true 的成员写 `available: false`。
- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[control README](../control/README.md)

## GroupAvailabilityRequest

独立组可用性写面的请求（#266）：`{ cwd?: string | null; group: string; action: GroupAvailabilityAction }`；定义在 `src/control/model-group/group-write-contract.ts`，经模型组公共入口与 `src/control/index.ts` 导出。

- 组键是任意字符串，只放 body、不进路径段；信封只接受 `cwd` / `group` / `action` 三键，未知字段、非字符串 `group` 或非法 `action` 归 400 `invalid-request`；`cwd` 为软边界，无 `base` / `mode` / `members` / `edits`。
- 入口：REST `PATCH /agent-atelier/model-groups/availability`（一元）与 RPC `applyGroupAvailability(request, cwd?, signal?)`（unary）；无计划读面、无 stream。
- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[GroupAvailabilityWriteReport 参考](./control.md#groupavailabilitywritereport)、[control README](../control/README.md)

## GroupAvailabilitySkipped

组可用性 `close` 被跳过的只读成员（#266）：`{ name: string; reason: 'built-in' | 'missing-path' }`，`reason` 复用模型条目只读原因；定义在 `src/control/model-group/group-write-contract.ts`。

- 出现在成功报告顶层 `skipped`（空时为 `[]`），不生成被拒编辑；内置 / 合成无层声明条目不生成编辑也不计 `skipped`。
- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[GroupAvailabilityWriteReport 参考](./control.md#groupavailabilitywritereport)、[control README](../control/README.md)

## GroupAvailabilityApplyResult

`ControlCore.applyGroupAvailability` 的领域答案（#266）：`{ kind: 'plan-rejected'; rejections }` 或 `{ kind: 'report'; report: GroupAvailabilityWriteReport }`；无 `stale-plan`。定义在 `src/control/model-group/group-write-contract.ts`。

- 计划拒绝是数据（`not-found` / `read-only` / `invalid-group-key`）；写阶段失败仍返回 report 逐文件结果，由 `foldWriteReport` 决定状态码。
- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)

## GroupAvailabilityWriteReport

组可用性写面的成功报告（#266）：继承 `WriteReport`，增加 `group` / `action`、恒空 `digests`、顶层 `skipped: GroupAvailabilitySkipped[]` 与可选 `unchanged: true`（仅零写幂等成功）；`results` 为真实逐文件写入结果（零写时为 `[]`）。定义在 `src/control/model-group/group-write-contract.ts`，经模型组公共入口与 `src/control/index.ts` 导出。

- 成功响应 `{ cwd, report }`；写阶段失败非 2xx 仍带完整 report（经 `foldWriteReport` 折叠），计划拒绝 400 `edit-rejected` + `rejections` 且零写无 report；`skipped` / `unchanged` 必须在报告顶层，不藏在 `results` 行或译文 note。
- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)；[WriteReport 参考](./control.md#writereport)、[GroupAvailabilityRequest 参考](./control.md#groupavailabilityrequest)、[control README](../control/README.md)

## createPolicyManagers

策略管理器注册与归属公共入口（#308，`src/control/policy-management/index.ts`，矩阵层 `control/policy-management`）：`createPolicyManagers(genericManager, { allIn })` 返回 plain-object `PolicyManagers`（`apiVersion`、`genericManager`、`allIn`、`registerPolicyManager` 的 effect disposer / 唯一 id / 保留 `generic`、`listPolicyManagers`、`onChange`），并导出 `resolveResourceOwnership` / `resolveResourceOwnerships`、`CreatePolicyManagersOptions`、`missingPolicyCapabilities` / `isPolicyManagerOutcome` / `callPolicyManager`。子包只依赖 contract，不 import 模型组、无存储 I/O；组选择路由与持久化管理器在 `src/control/model-group/`。

- 测试：`test/policy-management.test.ts`、`test/policy-managers.test.ts`。
- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)

## createGenericPolicyManager

内置通用策略管理器（#308，`src/control/model-group/generic-policy-manager.ts`，经 `src/control/model-group/index.ts` 与 `src/control/index.ts` 导出）：隐式默认模式 `all`，能力位 `manageConfig` / `atomicApply` / `unlink` 为真而 `revision` / `stream` 为假；动态层 v1 经 catalog `aliasRegistryLayers` 映射 `project-dsh` / `user-dsh`，每层组态存同目录 `model-groups.yaml`（严格解析与单行 upsert / delete 私有在 `group-state-file.ts`），写经内核公共入口 `writePreparedFile`、不触碰 `registry.yaml`；同步导出 `MODEL_GROUP_STATE_FILE_NAME` 与 `GenericPolicyManagerDependencies`。

- 测试：`test/generic-policy-manager.test.ts`、`test/model-group-read.test.ts`。
- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)、[模型与别名 · 模型条目](../learn/models.md#模型条目)

## normalizeSelectionRecord

组态逻辑记录规范化纯函数：非 `custom` 清空 `active`、重复名单去重保序、空 `custom` 归一 `none`、覆盖全部有效成员的 `custom` 仍保留 `custom`；定义在 `src/control/model-group/group-selection.ts`。

- 纯函数、无 I/O、不校验组键或层；管理器与 `resolveGroupSelection` 共用唯一实现。测试：`test/group-selection.test.ts`。

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)；[GroupSelectionResolution 参考](./contract.md#groupselectionresolution)

## ResourceWritePort

### 1. 一句话职责

`ResourceWritePort` 是控制客户端上的可选单实体资源写能力（#261）：显式 plan / apply agent 文档、模型条目与别名三类资源，内存、HTTP、RPC 三适配器实现同一语义，不扩冻结的 `ControlClient` 成员表。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/resource-write-port.ts`（`ResourceWritePort`、`ResourceWriteOptions`、`ResourceWriteOutcome`，规范守卫 `isResourceWriteCapable`）；经 `src/control/index.ts` type-only / 值导出。
- **实现**：`createMemoryControlClient`（直接委托 `ControlCore.planResource` / `applyResourcePlan` 并透传同源 `resource`）、`createHttpControlClient`（走新 REST 写路由与 `POST .../write-plans`，按方法校验 200/201 带表示与 204 无表示）、`createRpcControlClient`（调 RPC `plan*/apply*Write` 并直接消费结果平铺的 `resource`，不补读）。
- **方法**：`planAgentWrite(target, edits, options?)` / `applyAgentWrite(...)`、`planModelWrite(modelName, edits, options?)` / `applyModelWrite(...)`、`planAliasWrite(alias, edits, options?)` / `applyAliasWrite(...)`；`target` 为 `AgentResourceIdentity`（`providerId` / `origin` / `agentName`）。

### 3. 行为契约

- `plan*` 预览写入：不写盘、不接收或不校验 `base`（`ResourceWriteOptions.base` 被忽略），返回带本次读集不透明 `base` 的 `WritePlan`；计划拒绝作为 `WritePlan.rejections` 数据返回。HTTP 调 `POST .../write-plans`（响应即 `WritePlan` 本体），RPC 调 `plan*Write`（`{ cwd, plan }`）。
- `apply*` 写入：`options.base` 存在时服务端先校验 base（不符 409 `stale-plan`、零写、无 report），否则按计划拒绝 / 原子提交；成功返回 `ResourceWriteOutcome<Resource>`。HTTP 由资源与编辑种类派生方法（agent 恒 PATCH；model / alias 含删除编辑 → DELETE 204、含新增编辑 → POST 201、否则 PATCH 200），body 只带 `edits[]` 与可选 `base`、`cwd` 走严格查询；RPC 调 `apply*Write`（`{ cwd, report, resource? }`，report 必填 `digests`；agent 恒有 resource，model / alias 非 DELETE 必有、DELETE 缺席），成功直接消费同源平铺 `resource` 并按方法校验存在 / 禁止与形状，不补读。
- REST 成功体只返回更新后的资源表示（PATCH 200 / POST 201）或删除无 body（DELETE 204），顶层可带 `unchanged: true`；不套 `WriteReport`、不附读面令牌或读面体。资源表示与 RPC `WriteReport.digests` 来自写后同一次权威读取（`src/control/resource-projection.ts` 薄投影），非提示词 model / alias 编辑与净零 `unchanged` 返回当前权威表示，DELETE 不读表示；客户端不计算摘要、不组装 entry，`entryETag` / `chunks` / report digests 只透传服务端数据。
- 三适配器对成功（含 unchanged 与 DELETE 无表示）、缺 / 畸形 / 越权表示（500 `internal`）、计划拒绝、stale-plan、写前冲突、部分失败、写后读取 / 摘要 / 投影失败与 abort 给出一致状态 / 错误码 / 拒绝或报告形状；不补读 detail / list；路径段在 HTTP 适配器用 `encodeURIComponent` 编码，不使用 `If-Match` 或条件写。

### 4. 不变量与状态 / 生命周期

- 独立可选能力端口，不改 `ControlClient` 冻结成员表；三适配器都返回实现该能力的结果，并纳入 `ControlClientWithCapabilities` 聚合；`isResourceWriteCapable` 检查全部六个方法，浏览器 binder 用 `Pick<ResourceWritePort, ...>` + `methodSliceOf` 消费所需子集。
- 无客户端缓存或本地摘要状态；每次 plan / apply 独立请求。写后表示与摘要来自服务端同一次权威读取（同代）；客户端不补读 detail / list。
- 计划基线是不透明字符串，不解释、不复用读面令牌或 ETag；客户端不把 base 当作条件写头。

### 5. 错误与失败语义

- 失败 reject 为 `ControlClientError`：400 `invalid-request`（资源 reader 信封 / 非法身份 / 未知资源 / `MAX_EDITS`）、400 `edit-rejected`（带 `rejections`，无 report）、409 `stale-plan`（零写无 report）、写阶段 404 `not-found` / 409 `conflict` / `read-only` / 500 `internal`（带完整 `report` 或缺 report 的显式内部错误）、写后读取 / 摘要 / 投影失败 500 `internal` 无 report / resource；abort 是独立 `AbortError`。
- 客户端不把失败报告改写成成功，也不补造摘要或 entry；未知资源在资源写面是 400 `invalid-request`，不是旧读面 404。

### 6. 扩展点

- 新资源种类或编辑种类需同步 `src/control/write-kernel/resource-writes.ts` reader、`ResourceWritePort` 方法、三适配器、`ENDPOINT_OPERATIONS` / descriptor / remote、REST 路由与契约套件；不要往冻结 `ControlClient` 加成员。
- 不新增条件写 / `If-Match`、跨文件事务或客户端摘要计算；新编辑由独立裁决加。

### 7. 示例或测试指针

- 测试：`test/resource-write-port-contract.test.ts`（三适配器同一契约：plan / apply / 200-201 必带表示 / unchanged 有表示 / DELETE 无表示 / 缺或畸形或越权表示 500 / 无 detail 或 list 补读 / stale-plan / 冲突 / 部分失败 / 摘要失败 / abort / 非 GET 围栏 / 摘要透传）、`test/control-port-guards.test.ts`（六方法守卫完整 / 缺失 / 非函数 / 部分对象负例）、`test/resource-write-face.test.ts`（REST 写路由、写计划资源、RPC 方法、同源 resource 与错误 / 围栏）、`test/control-resource-writes.test.ts`（内核）、`test/control-write-digests.test.ts` / `test/control-write-digest-failures.test.ts`（同源与失败无残缺）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [ControlClient 参考](./control.md#controlclient)、[WritePlan 参考](./control.md#writeplan)、[WriteReport 参考](./control.md#writereport)、[ResourceWriteRequest 参考](./control.md#resourcewriterequest)、[ResourceWriteOutcome 参考](./control.md#resourcewriteoutcome)、[ResourceWriteEndpointResult 参考](./control.md#resourcewriteendpointresult)
- [control README](../control/README.md)、[dsh README](../dsh/README.md)、[ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0015](../adr/0015-blake3-prompt-digest.md)、[GLOSSARY](../../GLOSSARY.md)

## ResourceWriteOptions

### 1. 一句话职责

`ResourceWriteOptions` 是资源写 plan / apply 单次调用的选项：继承 `ControlClientOptions`（`cwd?`、`signal?`）并追加可选 `base?`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/resource-write-port.ts`；经 `src/control/index.ts` type-only 导出；被 `ResourceWritePort` 六个方法使用。

### 3. 行为契约

- `cwd` / `signal` 与其它客户端方法同义：作用域走相同软边界，取消在调用前与 await 后检查，取消为 `AbortError`。
- `base` 只对 `apply*` 生效（由服务端在计划拒绝前校验，404 / 409 / 400 语义见 `ResourceWritePort`）；`plan*` 忽略它，不发送给只读写计划资源。

### 4. 不变量与状态 / 生命周期

- 纯数据选项，不修改构造选项；每次调用独立传入，不缓存。

### 5. 错误与失败语义

- 非法 `cwd` 是软边界归一（非字符串 / 坏值退用户全局），不产生额外错误；`base` 不匹配时 apply 得到 409 `stale-plan` 且零写无 report。

### 6. 扩展点

- 通用选项扩展同步三适配器与 `scopeOf` / HTTP 查询编码；不要把领域写轴塞进本通用选项，也不要加入条件写头。

### 7. 示例或测试指针

- 测试：`test/resource-write-port-contract.test.ts`（stale-plan base、abort 与 cwd 软边界）、`test/resource-write-face.test.ts`（HTTP 查询 cwd / body 回退）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [ControlClientOptions 参考](./control.md#controlclientoptions)、[ResourceWritePort 参考](./control.md#resourcewriteport)、[control README](../control/README.md)

## ResourceWriteOutcome

### 1. 一句话职责

`ResourceWriteOutcome<Resource>` 是单实体资源 apply 的面中立成功结果判别联合：`{ status: 200 | 201, resource, unchanged }` 或 `{ status: 204, unchanged: false }`，由内存 / HTTP / RPC 适配器共同返回。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/resource-write-port.ts`；经 `src/control/index.ts` type-only 导出；`ResourceWritePort.apply*` 的返回类型。

### 3. 行为契约

- `status` 与 REST 写方法对应：PATCH 200（修改）、POST 201（创建）、DELETE 204（删除）；200/201 分支必带 `resource`，204 分支无 `resource` 且 `unchanged: false`。
- `resource` 复用读资源表示形状：agent / model 为剔除正文后的元数据 + `entryETag` + 有序 `chunks`，alias 为声明（`alias` / `targets` 等）；与 RPC `WriteReport.digests` 来自写后同一权威读取（同代）。`unchanged` 为 true 表示净零 / 零写成功（对应 REST 顶层 `unchanged: true` 与计划结果行的 `unchanged`），此时仍返回当前权威 `resource`（200/201）；DELETE 不读表示且无 `resource`。
- HTTP 适配器从 200/201 响应体剥离顶层 `unchanged` 后得到 `resource`，并拒绝 DELETE 带表示或非 DELETE 204；RPC 适配器直接取结果平铺的 `resource` 与 report（不再经读方法取表示），按方法检查存在 / 禁止与形状（缺 / 畸形 / DELETE 带表示按 500 `internal`）；客户端不计算摘要、不组装 entry。

### 4. 不变量与状态 / 生命周期

- 成功结果只表示服务端已接受的写后状态；失败不返回本形状而抛 `ControlClientError`。不含宿主 `cwd` / `scope` 包装或读面令牌。

### 5. 错误与失败语义

- 无错误分支；计划拒绝、stale-plan、写阶段失败、写后读取 / 摘要 / 投影失败以及缺 / 畸形 / 越权表示以异常表达（见 `ResourceWritePort`）。

### 6. 扩展点

- 增加字段须三适配器归一同步并保持旧字段稳定；不把 `WriteReport` 或读面令牌塞进本结果。

### 7. 示例或测试指针

- 测试：`test/resource-write-port-contract.test.ts`（成功 200 / 201 / 204、资源表示、unchanged 有表示、DELETE 无表示、缺 / 畸形 / 越权表示 500、摘要透传）、`test/resource-write-face.test.ts`（REST 顶层 unchanged 与无包装响应、RPC 平铺 resource）、`test/host-result-codec-runtime.test.ts`（宿主 strict codec 拒绝畸形 resource）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [ResourceWritePort 参考](./control.md#resourcewriteport)、[ResourceWriteRequest 参考](./control.md#resourcewriterequest)、[WriteReport 参考](./control.md#writereport)、[GLOSSARY](../../GLOSSARY.md)

## ResourceWriteEndpointResult

### 1. 一句话职责

`ResourceWriteEndpointResult` 是 control handler 对单实体资源 apply 的领域回答判别联合：`stale-plan`、`plan-rejected`（带 `rejections`）或 `report`（已执行的 `WriteReport` + 可选同源 `resource`），由 REST 与 RPC 边界各自映射。

### 2. 定义 / 入口

- **定义**：`src/control/endpoint.ts`；经 `src/control/index.ts` type-only 导出；产出者 `ControlHandler.applyAgentWrite` / `applyModelWrite` / `applyAliasWrite`。
- **消费方**：`src/dsh/host/wire.ts` 直接序列化 handler 结果同源 `resource` 映射 REST 状态 / 表示 / report（不再二次补读），`src/dsh/host/endpoint.ts` 映射 RPC `{ cwd, report, resource? }` 与 `RemoteError` 并校验 resource 形状与存在规则。
- **接线（#307）**：core（`src/control/core.ts`）把父层 `src/control/resource-projection.ts` 的 `readResourceWriteAuthority` / `projectResourceWriteRepresentation` 作为依赖注入内核（内核不 import 该模块）；投影复用 `agentResourceOf` / `modelResourceOf` 与 `agentDiagnosticCountsOf`（与 `/agents` 同源），不读正文、不 compose blocks、不借道 `agentDetail` / `modelDetail` / `listAliases`，并与 `WriteReport.digests` 来自同一次权威写后读取。

### 3. 行为契约

- `{ kind: 'stale-plan', cwd }`：base 不符，REST 409 `stale-plan`、RPC `agent-atelier/stale-plan`，零写无 report。
- `{ kind: 'plan-rejected', cwd, rejections }`：计划拒绝，REST 400 `edit-rejected` + `rejections`、RPC `agent-atelier/edit-rejected` details 带 rejections，零写无 report。
- `{ kind: 'report', cwd, report, resource? }`：已进入写阶段；成功且非 DELETE 时有同源 `resource`（含 `unchanged` 与写后权威表示，与 report.digests 同一次读取），DELETE 无 `resource` 且不读表示，写阶段失败无 `resource`。REST 成功按方法返回薄资源表示（PATCH 200 / POST 201）或 204 无 body（DELETE），失败按 `foldWriteReport` 状态返回 `{ cwd, error, report }`；RPC 成功返回 `{ cwd, report, resource? }`，失败抛对应 `agent-atelier/*` RemoteError 且 details 带完整 report（写后读取 / 摘要 / 投影失败 `agent-atelier/internal` 仅 `cwd` details，无 report / resource）。

### 4. 不变量与状态 / 生命周期

- 三形状互斥；`stale-plan` / `plan-rejected` 不带 report，遵守「非 2xx 带 report ⇒ 已执行」；三种形状的 `cwd` 为归一后的作用域回显。

### 5. 错误与失败语义

- 信封错误 `InvalidWriteRequestError` 与写后读取 / 摘要 / 投影失败由 handler / core 抛出，不进入本联合；前者 REST 400 `invalid-request` / RPC `agent-atelier/invalid-request`，后者 500 `internal` / `agent-atelier/internal` 且无 report / resource。

### 6. 扩展点

- 不新增判别分支；新资源种类复用同一联合与状态折叠，不各自造第二套结果码。

### 7. 示例或测试指针

- 测试：`test/resource-write-face.test.ts`（REST / RPC / handler 同一语义与错误映射、同源 resource 与 DELETE 无 resource）、`test/control-resource-writes.test.ts`（`ResourceApplyResult` 内核）、`test/control-write-digest-failures.test.ts`（写后读取 / 摘要 / 投影失败 500 `internal` 无 report / resource）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [ResourceApplyResult 参考](./control.md#resourceapplyresult)、[ResourceWritePort 参考](./control.md#resourcewriteport)、[ControlCore 参考](./control.md#controlcore)、[dsh README](../dsh/README.md)

## ResourceNotFoundError

### 1. 一句话职责

`ResourceNotFoundError` 是严格资源身份 / 未知条目读面的控制域错误：按 `providerId` / `origin` / `name` 找不到目标资源时抛出，由资源路由映射为 404。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/client-errors.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` 导出；由 `ControlCore.compose` / `agentDetail` / `modelDetail` 等严格身份读取与 `src/dsh/host/wire.ts` 资源路由使用。
- **关联**：旧按名路径继续抛 `UnknownAgentError`；资源写面未知资源抛 `InvalidWriteRequestError`（400 `invalid-request`）。

### 3. 行为契约

- 携带被请求的资源标识作为 message；不吞掉其它异常；严格三元身份不匹配即抛出，不回落到按名查找。
- 在 REST 资源读路由映射 404 `not-found`，在 RPC 映射 `agent-atelier/not-found`；旧 `/compose` / `/chain` 的未知 agent 仍走 `UnknownAgentError` 404。

### 4. 不变量与状态 / 生命周期

- 无状态错误类；`instanceof` 仅用于控制层内部分支，跨面 wire 失败以错误码字符串传播。

### 5. 错误与失败语义

- 读取不存在资源是错误（不是空数据），与计划拒绝 / 写报告的数据通道区分；资源写面与严格写计划不抛它而用 `InvalidWriteRequestError` 信封 400。

### 6. 扩展点

- 新严格身份读取复用本错误并同步 wire / RPC 映射；不要在调用方复制错误码字符串。

### 7. 示例或测试指针

- 测试：`test/rest-action-resources.test.ts`、`test/read-resources.test.ts`、`test/resource-write-face.test.ts`（错误映射与未知资源）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AgentResource 读面相关条目](./control.md#controlcore)、[ControlClientError 参考](./control.md#controlclienterror)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentAtelierRpcNamespace

### 1. 一句话职责

`AgentAtelierRpcNamespace` 是 RPC 客户端对 `agent-atelier` 命名空间的结构切片：列出 33 个方法（20 个既有 + #261 的 6 个资源写方法 + #265 的 2 个组选择方法 + #266 的 1 个组可用性方法 + #276 的 2 个 chunks 数组读方法 + #304 的 2 个严格身份方法）的位置参数、结果类型与 cancel signal，供 `createRpcControlClient` 与测试 Remote 双件使用；`modelDetail` 结果为 `{ value, etag }` 数据。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/rpc-client.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` type-only 导出；`AgentAtelierRpcRemote` 包装命名空间键；宿主 `HostEndpointService` 参数元组复用其 `Parameters`。
- **共享来源**：方法与参数元数据来自 `src/control/client-contract/endpoint-operations.ts` 的 `ENDPOINT_OPERATIONS`；宿主 strict descriptor 与客户端 `ENDPOINT_REMOTE_METHODS` 由同一表派生。

### 3. 行为契约

- 方法集合：`snapshot`、`registryView`、`compose`、`chain`、`plan`、`commit`、`applyRegistryEdit`、`invalidate`、`promptPreview`、`promptLineage`、`listAgents`、`listModels`、`listAliases`、`agentDetail`、`modelDetail`（结果 `{ value, etag }`）、`agentChunk`、`agentChunks`、`modelChunk`、`modelChunks`、`findings`、`assemblies`、`registryLayers`、`planAgentWrite`、`applyAgentWrite`、`planModelWrite`、`applyModelWrite`、`planAliasWrite`、`applyAliasWrite`、`planGroupSelection`、`applyGroupSelection`、`applyGroupAvailability`、`agentChainReport`、`agentPromptPreview`。`invalidate(cwd?, signal?)` 的参数表含可选软边界 `cwd`，作用域语义与 `DELETE /cache` 相同，结果仍为 `{ ok: true, scanId }`（`scanId` 只是请求级回显）。
- 每个方法返回 `Promise<RpcControlResult<Value>>`，失败分支带结构化 `{ code, message, details? }`；source 末位 `signal?: AbortSignal` 对应 cancellation；可选参数以 `undefined` 占位，`cwd` 支持 null / undefined。
- 结果形状由各方法的结果 codec 在宿主 Gateway 编码路径（`encode`）实际校验（#213）：每次一元结果经宿主 `encodeRpcResult` 调用结果 codec 的 `encode`，执行同一 strict `parse`，畸形结果为 `gateway/internal`；写计划 `{ cwd, plan }`（plan 必带 base），写报告 `{ cwd, report, resource? }`（report 必填 `digests`；agent 恒有 `resource`，model / alias 非 DELETE 必有、DELETE 缺席且禁止携带；`resource` 形状由 result-validation 的 `validate*Resource` 校验，缺 / 畸形 / 禁止为 `gateway/internal`），读面令牌为 `{ value, etag }` 数据字段，`applyGroupSelection` 流帧由宿主 `groupSelectionStream` 以同一解析器逐帧校验（畸形帧为 `agent-atelier/internal`，Gateway 流下行不调用结果 codec）。客户端结果 codec 不设 `decode`，不在浏览器重复解析。

### 4. 不变量与状态 / 生命周期

- 纯类型切片，运行期零宿主包；命名空间与宿主 `ENDPOINT_NAMESPACE` 一致；方法顺序与 `ENDPOINT_OPERATION_METHODS` 保持一致（旧 20 个前缀不变，后续新增方法追加于后，现共 33 个）。

### 5. 错误与失败语义

- 仅描述结构；`createRpcControlClient` 把 RpcControlFailure 按 `controlErrorOf` 折回 `ControlClientError` / `AbortError`，包含 `gateway/input-invalid` / `gateway/arguments-invalid` / `gateway/internal`（宿主结果形状漂移）/ `agent-atelier/stale-plan` / `agent-atelier/invalid-request` / `agent-atelier/edit-rejected` 等映射。

### 6. 扩展点

- 新增 RPC 方法须同步 `ENDPOINT_OPERATIONS`、本切片、宿主 strict descriptor / service、客户端 remote contribution 与契约测试；不重命名或删除旧 20 个方法。

### 7. 示例或测试指针

- 测试：`test/control-rpc-surface.test.ts`（贡献与 descriptor 对齐）、`test/resource-write-face.test.ts`（新方法参数与错误）、`test/resource-write-port-contract.test.ts`（RPC 适配器契约）、`test/host-result-codec-runtime.test.ts`（真实 Gateway 宿主编码与流路径的结果 codec 运行期正负例）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [ControlClient 参考](./control.md#controlclient)、[ResourceWritePort 参考](./control.md#resourcewriteport)、[dsh README](../dsh/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)

## AgentResourceReadPort

### 1. 一句话职责

`AgentResourceReadPort` 是控制客户端上的可选严格身份读能力（#286 收窄为单一三方法）：按 `providerId` / `origin` / `agentName` 三元身份读取 agent 父资源详情（含 `framing` / `blocks`）、该 agent 的链报告与系统提示词预览；已删除 `readAgentChunks` 与 `agentChunksReaderOf`，不新增单槽客户端端口方法，`ChunkPayload` 继续作为共享 DTO；它不扩冻结的 `ControlClient`，也不按名字回落到旧动作路由。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/agent-resource-read-port.ts`（`AgentResourceReadPort`）；经 `src/control/index.ts` type-only 导出；规范守卫 `isAgentResourceReadCapable` 为值导出（检查全部三个方法）。
- **实现**：`createMemoryControlClient`、`createHttpControlClient` 与 `createRpcControlClient` 都返回带此能力的结果；`ControlClientWithCapabilities` 包含它。
- **对端**：REST 走规范资源路由 `GET /agent-atelier/agents/<provider>/<origin>/<name>`、`GET .../chain-report` 与 `POST .../prompt-previews`（`cwd` 走严格查询）；RPC 走 `agentDetail`、`agentChainReport`、`agentPromptPreview`（旧 `chain` / `promptPreview` 仅留给冻结 `ControlClient` 兼容；不请求任何 chunks）。
- **UI 消费**：`src/client/ui-core/agent-identity.ts` 从当前 agent 行解析严格身份，并用 `Pick<AgentResourceReadPort, ...>` + 共享 `methodSliceOf` 提供 `agentDetailReaderOf` / `agentChainReaderOf` / `agentPromptPreviewReaderOf` 能力切片；编辑器激活后只发一次 `readAgentDetail`（`framing` / `blocks`），提示词预览与链报告经该文件切片绑定到 `AgentResourceReadPort`，不再经已删除的 `.../document`，规范路由也不再由旧 `/compose` / `/chain` / `/prompt-preview` 承载。

### 3. 行为契约

- 不修改冻结的 `ControlClient` 成员表；调用语义与 `ControlClientOptions` 一致（预取消检查、`cwd` 覆盖、`AbortSignal` 透传、错误映射）。
- REST 适配器按路径段百分号编码三元身份，查询只带 `cwd`；父详情与链报告是只读 GET 且不带 mutation 头；预览是 `POST .../prompt-previews`，只带 marker + JSON content-type 且无业务请求体，`cwd` 走查询串；不请求任何 chunks 数组。
- 内存适配器委托 core 的严格身份读取并把 `ResourceNotFoundError` / `UnknownAgentError` 折为 404 `not-found`；`readAgentPromptPreview` 按预取消 → 预览面未挂载 503 → 最小身份断言（`ControlCore.assertAgentIdentity`）404 → 注入 preview 桩顺序执行，桩可选接收第三参数严格身份 `{ providerId, origin }`，不再用 `core.agentDetail` 做存在性检查；RPC 适配器调用 `agentDetail` / `agentChainReport` / `agentPromptPreview` 并保持其返回形状；三适配器共享同一组 DTO 与契约测试。
- 返回的父详情、链报告与预览视图分别是 `AgentDetailPayload`（含 `framing` / `blocks`）、`AgentChainReport` 与预览 DTO；`ChunkPayload` 仍作为共享 DTO 供 REST 单槽与 RPC chunk 方法使用；客户端不重跑解析 / 装配，也不在本地重建身份。成功响应形状由 browser-safe `result-validation` 校验：HTTP 折 `ControlClientError(500, 'internal')`，宿主 strict result codec 折 `TypeError` 走 `gateway/internal`；校验失败带字段路径。

### 4. 不变量与状态 / 生命周期

- 可选能力、无内部缓存；每次调用独立请求，可中止；`cwd` 缺失沿用客户端构造默认值，不编造路径。
- 身份解析只来自调用方显式传入的三元身份；不读取或修补快照；未知身份不会回落到按名查找（REST、内存与 RPC 的 `agentDetail` / `agentChainReport` / `agentPromptPreview` 均严格校验；旧 `chain` / `promptPreview` RPC 方法仅供兼容按名调用）。

### 5. 错误与失败语义

- 未知身份在 REST / 内存 / RPC 的三个严格身份方法上统一映射 404 `not-found`（同一错误码）；预览读面未挂载或宿主装配面不可用映射 503 `unavailable`；预取消先于 503 / 404 并抛 `AbortError`，预览桩不被调用；传输 / 协议失败映射 `ControlClientError`，中途取消为 `AbortError`。
- 父详情读取失败、链报告不可计算等错误原样冒泡到调用方，不在端口内吞成空数据。

### 6. 扩展点

- 新增严格身份读能力先扩本端口与各适配器、共享契约测试与 `docs/reference/control.md`，再经 `src/client/ui-core/agent-identity.ts` 的切片接入页面；不要在页面或 chunk 内直接拼 REST 路径。
- RPC 新读方法已登记 `ENDPOINT_OPERATIONS` 与宿主 strict descriptor；如未来新增 RPC 方法，须继续走同一登记。

### 7. 示例或测试指针

- 测试：`test/agent-resource-read-port.test.ts`（内存 / HTTP / RPC 同值、规范路由与严格 RPC 方法调用、跨来源同名夹具的 404 / abort / 503 / 链耗尽、内存预览最小身份与桩透传）、`test/result-validation.test.ts`（共享校验器正负例与 HTTP / 宿主 codec 同路径错误）、`test/agent-control-page.test.tsx`（页面只调新能力、旧方法零调用）、`test/prompt-preview-ui/preview-seam.test.ts`（预览 binder 的身份与 `cwd` / `signal` 透传）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AgentReadPort 参考](./control.md#agentreadport)、[ResourceWritePort 参考](./control.md#resourcewriteport)、[AgentAtelierRpcNamespace 参考](./control.md#agentatelierrpcnamespace)、[control README](../control/README.md)、[client README](../client/README.md)

## AgentResourceIdentity

### 1. 一句话职责

`AgentResourceIdentity` 是 agent 资源的严格三元身份：一个 provider、一个来源层与一个 agent 名的组合；它解决同名 agent 跨来源时“读到 / 写到哪一个资源”的问题，不表达展示字段或权限。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/read-resources.ts`（browser-safe 纯类型，不依赖 Node）；经 `src/control/index.ts` type-only 导出。
- **使用方**：REST 资源路由 `/agent-atelier/agents/<provider>/<origin>/<name>` 及其 `chain-report` / `prompt-previews` / 单槽 `chunks/<slot>` / `write-plans` 子资源（集合 `chunks` 数组与 `document` 均移除）；RPC 的 `planAgentWrite` / `applyAgentWrite` 与客户端 `AgentResourceReadPort`、`ResourceWritePort`；`src/client/ui-core/agent-identity.ts` 从 agent 行解析该三元组。

### 3. 行为契约

- 三个分量共同定位同一资源；`providerId` 与 `origin` 缺一不可，都不接受空值占位。REST 路径段由客户端逐段百分号编码、服务端严格解码并校验控制字符与编码错误。
- 与服务端 `AgentResource` / `AgentDetailPayload` / 写报告摘要目标 `agent:` 指向同一资源；同名但不同 `providerId` 或 `origin` 视为不同资源。
- `origin` 取值域与 contract 的 `AgentOrigin` 一致；展示名、来源层展示词与文件路径不属于身份。

### 4. 不变量与状态 / 生命周期

- 纯数据标识，无状态、无生命周期；一次读取或写入内保持不变；不跨调用缓存。
- 来源层变化或 provider 重注册不会静默改写已解析身份；调用方必须从当前读取的真实 agent 行重新解析。

### 5. 错误与失败语义

- 非法身份分量在 REST 路径校验处返回 400 `invalid-request`；合法但不存在的三元组返回 404 `not-found`（严格身份读）或由资源写信封映射为相应错误。
- 不做按名回落：名字唯一不能代替身份，旧按名路由是独立兼容面。

### 6. 扩展点

- 新资源或新子资源复用同一身份三元组与路径编码助手；不要另造第二套身份字段名或客户端路径拼接。
- 若未来出现第四维身份，须同时修改 contract、wire 路由、RPC 参数与端口类型并更新本条目。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（严格身份读与 404）、`test/resource-write-face.test.ts`（身份失配 400 / 未知资源）、`test/agent-resource-read-port.test.ts`（身份读与 404）、`test/agent-control-page.test.tsx`（页面传入三元身份）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [AgentResourceReadPort 参考](./control.md#agentresourcereadport)、[ResourceWriteRequest 参考](./control.md#resourcewriterequest)、[AgentAtelierRpcNamespace 参考](./control.md#agentatelierrpcnamespace)、[control README](../control/README.md)

## AgentAtelierRpcRemote

### 1. 一句话职责

`AgentAtelierRpcRemote` 是浏览器侧看到的 Remote 服务结构：它只声明可选的 `agent-atelier` 命名字段，承载 RPC 控制客户端的命名空间切片；它不封装服务发现、连接或结果校验，也不属于冻结的 `ControlClient`。

### 2. 定义 / 入口

- **定义**：`src/control/client-contract/rpc-client.ts`（browser-safe 窄子入口）；经 `src/control/index.ts` type-only 导出。
- **构成**：唯一属性是 `agent-atelier?`，值为 `AgentAtelierRpcNamespace`（三十三个方法的位置参数、结果与取消信号）。
- **使用方**：`createRpcControlClient` 的构造选项 `remote`；连接器从宿主 `ctx.get('remote')` 取出的 Remote 对象；测试伪造 Remote 时也按此结构提供命名空间。

### 3. 行为契约

- 命名空间缺席时 RPC 适配器的调用以 503 `unavailable` 拒绝（`the agent-atelier RPC namespace is not mounted`）；属性存在但方法缺失时同样在调用边界失败。
- 只描述结构，不保证宿主是否安装了 Typert 或 RPC contribution；是否可用由连接器选面与宿主 `installHostEndpoint` 决定。
- 值类型与 `AgentAtelierRpcNamespace` 保持单一来源；结构不携带运行时方法与额外宿主字段。

### 4. 不变量与状态 / 生命周期

- 纯类型切片，无状态；Remote 实例生命周期归宿主连接器管理，本类型不缓存也不订阅。
- 客户端选面（REST / RPC）不因本类型存在自动发生；由 `selectControlSurface` 与连接器探测决定。

### 5. 错误与失败语义

- 本类型本身不抛错；`createRpcControlClient` 把缺失命名空间 / 方法折为 `ControlClientError`（503 / 400 等），把 RPC 失败按 `controlErrorOf` 折回 `AbortError` 或带状态与详情（`rejections` / `report`）的 `ControlClientError`。
- 连接器本地 `$mount` 失败时回落到 REST 适配器，不把结构不完整的 Remote 交给调用方硬用。

### 6. 扩展点

- 新增 RPC 契约先扩 `ENDPOINT_OPERATIONS`、宿主 strict descriptor / service 与 `AgentAtelierRpcNamespace`，本类型随之只暴露同一命名空间键；不要在 Remote 结构上另造方法路径或 REST 镜像字段。
- 保持 `agent-atelier` 为唯一命名空间键；不新增第二个 RPC 命名空间别名。

### 7. 示例或测试指针

- 测试：`test/control-rpc-surface.test.ts`（贡献与命名空间方法对齐）、`test/resource-write-port-contract.test.ts`（RPC 适配器契约）、`test/agent-resource-read-port.test.ts`（Remote 命名空间调用 `compose` / `chain` / `promptPreview`）、`test/dsh-client-apply.test.ts`（连接器选面与 Remote 挂载）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [AgentAtelierRpcNamespace 参考](./control.md#agentatelierrpcnamespace)、[createRpcControlClient 参考](./control.md#createrpccontrolclient)、[ControlClientWithCapabilities 参考](./control.md#controlclientwithcapabilities)、[control README](../control/README.md)

## createControlCore

### 1. 一句话职责

`createControlCore` 组装并返回 `ControlCore` 服务实例：把注入的两个 registry、文件系统端口、作用域解析与可选观测 / 策略管理器接缝绑到同一份进程内写锁与读面上。它不做宿主接线、不注册 Cordis 服务，也不重新实现 catalog 合并或文件 I/O。

### 2. 定义 / 入口

- **实现**：`src/control/core.ts`；经 `src/control/index.ts` 与 `src/index.ts` 导出。
- **参数**：`ControlDependencies`（registry、`fileSystem`、`resolveProjectRoot` / `resolveProjectRootFor` / `resolveDshHome`、可选写基线摘要、观测解析、策略管理器与组选择归属钩子）。
- **返回**：`ControlCore` 公共接口；写方法共享单一 Promise 链写锁，读面同代读取。

### 3. 行为契约

- `resolveProjectRootFor` 若注入，用 catalog `findProjectRoot` 核对目录存在后决定写面与读面唯一项目根；目录不存在时 scope 的 `projectRoot` 为 `null`，走用户全局；未注入时把请求目录本身作为项目根（测试内存装配兼容）。
- `invalidate()` 无参全清两个 registry 的 lazy memo 与 digestStates；`invalidate({ cwd })` 走与读面相同的 `resolveScope` 只为解析后的作用域 key 清缓存（用户全局 key 为 `''`），不推进任何读面令牌。
- 成功写后的失效按实际受影响作用域级联：落盘路径全部位于请求项目根的已知项目层根（`.dsh/agents` / `.agents/agents`）且不在用户层时只清该 projectRoot；用户层 / 跨层 / 无法判定清用户全局与全部 projectRoot key。写后摘要的权威读取仍使用写请求作用域。
- 组写领域委托：`planGroupSelection` / `applyGroupSelection` / `applyGroupAvailability` 的领域校验、拒绝、计划、独立读集 base、管理器结果解释与报告由 `src/control/model-group/index.ts` 公共入口提供（如 `buildGroupSelectionWriteContext`、`interpretGroupSelectionManagerResult`、`groupSelectionWrittenReportOf`、`groupAvailabilityReportOf`）；core 只保留 scope 解析、唯一写锁、入口保守失效 / 级联失效与权威写后读取的调用顺序编排，不内联领域算法。

### 4. 不变量与状态 / 生命周期

- 一次构造即固定依赖与写锁；同一实例的并发写串行，读面从 registry 同代结果派生，不另建第二份缓存。
- 无文件 watcher；缓存换代只由作用域 / 全清失效、provider 变更或加载失败触发；摘要状态随注册表代际存在，不落盘。

### 5. 错误与失败语义

- 写计划拒绝与写失败行是数据；写后摘要读取 / 重算失败显式抛 `WriteDigestError` 类内部错误，不返回残缺摘要；非法资源写信封抛 `InvalidWriteRequestError`。
- 读面投影从注入依赖读取异常时原样 reject；abort 检查保留调用方取消语义；策略管理器能力缺失 / 失败按数据化原因返回，不回落本地副本。

### 6. 扩展点

- 新增核心能力先扩展 `ControlCore` 与 `ControlDependencies`，再把方法补进 handler / 端点操作表与客户端适配器；写面共用同一写锁与 `invalidateWriteScope` 级联，不在调用方自行清缓存。
- 测试装配可注入真实 registry 包装或自定义 `resolveProjectRootFor`；生产接线只在宿主 `src/dsh/host/core.ts`。

### 7. 示例或测试指针

- 生产接线：`src/dsh/host/core.ts`；测试装配：`test/support/memory.ts`。
- 测试：`test/control-core.test.ts`、`test/control-scope.test.ts`、`test/control-cache-scope.test.ts`（作用域失效与写后级联）、`test/control-write-digest-failures.test.ts`（写后摘要失败与拒绝语义）、`test/control-client.test.ts`（三适配器共用 core 行为）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [ControlCore 参考](./control.md#controlcore)、[control README](../control/README.md)、[control 模块说明](../../src/control/AGENTS.md)
+
## AgentResource

### 1. 一句话职责

`AgentResource` 是 `/agents` 集合每行与 agent 资源写响应里的 agent 元数据投影：`AgentDefinition` 去掉正文与 `digests` 后加服务端 `entryETag`、有序 `chunks` 与轻量 `diagnostics` 计数；它不携带编辑器原始字节。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`（`AgentResource` / `AgentDiagnosticsCounts`）；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.listAgents` / `agentDetail` 与资源写成功响应；REST `GET /agent-atelier/agents` 与 `/agents/<provider>/<origin>/<name>`；RPC `listAgents` / `agentDetail`。
- **客户端消费**：`AgentReadPort.listAgents` 集合行派生列表（`evaluateAgentQuery` + 列表 chunk）、编辑器身份解析与顾问 agents 切片；详情 `AgentDetailPayload` 在其上附加 `framing` / `blocks`。

### 3. 行为契约

- 元数据字段来自 `AgentDefinition`（`agentName` / `name` / `description` / `source` / `origin` / `providerId` / `extra` / `modelOrder` / `model` / `requiredTools` / `skills` / `path` 等），不含 `body` 与 `digests`。
- `entryETag` 是服务端资源逻辑 ETag，`chunks` 按 slot 升序（与 `ChunkPayload` 数组同源）；`diagnostics` 为 `{ errors, hints }`，两项始终存在、非负整数、无逐条明细，与同范围详情同值。
- 集合与详情读不设 HTTP `ETag` / 304；`diagnostics` 只用于列表筛选 / 排序与轻量计数展示，完整 findings 归顾问按需读 `/findings`。

### 4. 不变量与状态 / 生命周期

- 纯 DTO、无内部状态 / 缓存；每次读取由服务端当前注册表内容派生；客户端不计算摘要、不组装 entry。
- 资源身份是 `providerId` / `origin` / `agentName` 三元组；同名但不同 provider 或 origin 视为不同资源。

### 5. 错误与失败语义

- 未知身份经 `ResourceNotFoundError` 映射 404；非法路径段 400；传输 / 形状失败由适配器映射 `ControlClientError`；取消为 `AbortError`。

### 6. 扩展点

- 新增资源字段须同时扩 `AgentResource`、服务端严格结果 codec（含宿主 Gateway 校验）与三适配器读器；不要把正文或完整 findings 塞回集合行。

### 7. 示例或测试指针

- 测试：`test/agent-read-port.test.ts`、`test/read-resources.test.ts`、`test/agent-resource-read-port.test.ts`、`test/host-result-codec-runtime.test.ts`、`test/agent-list-view.test.tsx`、`test/control-core.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AgentCollectionPayload 参考](./control.md#agentcollectionpayload)、[AgentDetailPayload 参考](./control.md#agentdetailpayload)、[AgentDiagnosticsCounts 参考](./control.md#agentdiagnosticscounts)、[AgentRow 参考](./control.md#agentrow)、[control README](../control/README.md)

## AgentDiagnosticsCounts

### 1. 一句话职责

`AgentDiagnosticsCounts` 是每个 agent 的轻量诊断计数形状 `{ errors, hints }`：两项始终存在（含 0）、为非负整数、不携带逐条明细；它是 `/agents` 集合行与 agent 详情的 `diagnostics` 字段。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **生产者**：`ControlCore.listAgents` / `agentDetail` 经内部 `agentDiagnosticCountsOf` 计算；宿主 strict result codec 校验非负整数。
- **客户端消费**：列表行直接取 `diagnostics.errors` / `diagnostics.hints` 做 `onlyIssues` 过滤与 issues 排序权重 `errors * 10 + hints`，不发 `/findings`。

### 3. 行为契约

- 只计带 `agentName` 的 `agent-scan` 与 `cross-layer` 发现：`unexpected-id` / `no-model-order` 归 hint，其余 `agent-scan` 归 error，`cross-layer` 按 `severity`；`registry-layer` 与无 `agentName` 的 finding 不计。
- 与 `/findings` 共用归属与严重度规则；集合每行与详情同值；`/models` / `/aliases` 不携带该字段；`/agents` 查询仍只收 `cwd`，筛选 / 排序由客户端按计数求值。

### 4. 不变量与状态 / 生命周期

- 纯数据、无缓存；随同代集合 / 详情读取产生；计数随注册表内容变化而在下次读取更新，不在客户端跨代缓存。

### 5. 错误与失败语义

- 服务端与客户端读器拒绝缺字段、负数、小数、非数字；非法响应折成 500 `internal`（宿主 strict codec 在 Gateway 层拒绝畸形结果）。

### 6. 扩展点

- 新增计数维度须同步内部 `agentDiagnosticCountsOf`、本形状、服务端 strict codec、列表查询权重与测试；完整发现仍只归 `/findings`。

### 7. 示例或测试指针

- 测试：`test/control-core.test.ts`、`test/read-resources.test.ts`、`test/agent-read-port.test.ts`、`test/host-result-codec-runtime.test.ts`、`test/agent-list-view.test.tsx`、`test/agent-list-request.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AgentResource 参考](./control.md#agentresource)、[AgentRow 参考](./control.md#agentrow)、[DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[control README](../control/README.md)

## AssembliesPayload

### 1. 一句话职责

`AssembliesPayload` 是只读诊断端点 `GET /agent-atelier/assemblies`（RPC `assemblies`）的响应：`cwd`、`scope` 与按 agent 名索引的装配计划映射；顾问面板展开后才按需读取。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.assemblies`、`ControlHandler.assemblies`；REST `GET /agent-atelier/assemblies`；RPC `assemblies(cwd?, signal?)`。
- **客户端消费**：主壳 `advisorReadHandlerOf` 经可选 `DiagnosticReadPort.readAssemblies` 绑定 `cwd` / `signal`；顾问面板只在展开时并行读取，关闭清状态。

### 3. 行为契约

- 响应带 `cwd` / `scope` 与 `assemblies: Partial<Record<agentName, AssemblyPlan>>`；某 agent 缺 key 表示链不可解析或组装服务未挂载，不伪造计划。
- 只读 GET、无 HTTP ETag / 304、查询只收软边界 `cwd`；不写盘、不触发预览 / observations 写入。

### 4. 不变量与状态 / 生命周期

- 纯派生、无缓存；每次请求按当前内容重新投影；客户端不把响应存进跨视图共享缓存。

### 5. 错误与失败语义

- 传输 / 形状失败映射 `ControlClientError`；取消为 `AbortError`；顾问面板展示加载失败与重试。

### 6. 扩展点

- 新增投影字段须同步 DTO、handler、宿主 strict codec 与三适配器 `readAssemblies`；不要把装配投影塞回 `/state`。

### 7. 示例或测试指针

- 测试：`test/control-assemblies.test.ts`、`test/rest-action-resources.test.ts`、`test/control-client.test.ts`、`test/agents-workspace.test.tsx`、`test/advisor-panel.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组装规划](../learn/composition.md#组装规划)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[AgentResource 参考](./control.md#agentresource)、[control README](../control/README.md)、[client README](../client/README.md)

## AliasCollectionPayload

### 1. 一句话职责

`AliasCollectionPayload` 是 `GET /agent-atelier/aliases` 的别名集合响应：归一化后的软 `cwd`、同代 `scope` 与服务端合并后的 `AliasDefinition[]`；它不携带提示词载荷，也不参与写面。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.listAliases`、`ControlHandler.listAliases`；REST `GET /agent-atelier/aliases`、RPC `listAliases(cwd?, signal?)`；共享结果校验器 `validateAliasCollectionPayload` 校验 `cwd` / `scope` / `aliases` 数组形状。
- **客户端消费**：`DiagnosticReadPort.readAliases` 供顾问面板消费；RPC 资源写成功后经 `listAliases` 取别名表示；legacy `snapshot()` 组合也读取该集合。

### 3. 行为契约

- `cwd` 是软边界回显（缺失 / 坏值退用户全局），`scope` 与同代读面同源；`aliases` 按服务端合并顺序给出（内置指针排最后），客户端不重排、不重新合并。
- 集合响应不含正文 / 提示词载荷、不设 HTTP ETag / 304；只读 GET 不要求 mutation marker 或 JSON content-type；查询只接受软 `cwd`。
- 别名条目是纯指针（目标名），客户端不把别名当成模型条目或在客户端展开别名池。

### 4. 不变量与状态 / 生命周期

- DTO 无缓存、无内部状态；每次请求现算，不跨代复用；别名合并与去重规则唯一归 catalog。

### 5. 错误与失败语义

- 传输 / 协议失败（含 2xx 缺必填字段或形状不符）由适配器映射为 `ControlClientError`；预取消 / 进行中取消为 `AbortError`；未知查询参数由宿主 400 `invalid-request`。

### 6. 扩展点

- 新增别名字段须同步 DTO、`ControlCore` / handler、宿主 strict result codec 与三适配器读器；不要在客户端重写合并或把别名集合塞进 `ControlSnapshot`。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（REST / RPC 别名集合镜像与无 ETag）、`test/control-client.test.ts`（三适配器 `readAliases`）、`test/result-validation.test.ts`（集合形状校验）、`test/rest-action-resources.test.ts`（路由与信封）。

### 8. 相关链接

- 概念：[模型与别名 · 别名](../learn/models.md#别名)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[ModelCollectionPayload 参考](./control.md#modelcollectionpayload)、[control README](../control/README.md)、[client README](../client/README.md)

## ModelCollectionPayload

### 1. 一句话职责

`ModelCollectionPayload` 是 `GET /agent-atelier/models` 的模型集合响应：归一化软 `cwd`、同代 `scope` 与服务端合并后的 `ModelResource[]`（元数据 + `entryETag` + 有序 `chunks`，不含 `sysPrompt` / 正文）。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.listModels`、`ControlHandler.listModels`；REST `GET /agent-atelier/models`、RPC `listModels(cwd?, signal?)`；共享结果校验器 `validateModelCollectionPayload` 校验 `cwd` / `scope` / `models` 数组形状。
- **客户端消费**：`DiagnosticReadPort.readModels` 供顾问面板消费；legacy `snapshot()` 组合读取该集合并与 `prompt-lineage` 的 `sysPrompt` 拼接。

### 3. 行为契约

- `models` 按跨层合并优先级给出（同名首个声明层胜出），客户端不重排、不重新合并、不自行计算摘要或组装 entry。
- 每行 `entryETag` 为服务端内容摘要或 `null`（模型无 `sysPrompt` / 空串时 `chunks: []`），`chunks` 按 slot 升序；列表不设 HTTP ETag / 304，只读 GET、查询只接受软 `cwd`。
- 模型详情（`ModelDetailPayload`）另有内容清单令牌与 ETag / 304；集合列表不携带 `sysPrompt` 正文。

### 4. 不变量与状态 / 生命周期

- DTO 无缓存、无内部状态；模型合并与摘要元数据由服务端同代投影给出，客户端只透传。

### 5. 错误与失败语义

- 传输 / 协议失败（含 2xx 缺必填字段或形状不符）由适配器映射为 `ControlClientError`；取消为 `AbortError`；宿主 strict result codec 与 HTTP 成功响应共用 `result-validation` 的字段清单。

### 6. 扩展点

- 新增模型集合字段须同步 DTO、服务端投影、宿主 strict result codec 与三适配器读器；不要把 `sysPrompt` 或完整 chunk 文本塞回集合行。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（REST / RPC 模型集合镜像、模型详情 ETag / 304）、`test/control-client.test.ts`（三适配器 `readModels`）、`test/result-validation.test.ts`（集合形状校验）、`test/rest-action-resources.test.ts`（路由与信封）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[ModelResource 参考](./control.md#modelresource)、[AliasCollectionPayload 参考](./control.md#aliascollectionpayload)、[control README](../control/README.md)、[client README](../client/README.md)

## FindingsPayload

### 1. 一句话职责

`FindingsPayload` 是只读诊断端点 `GET /agent-atelier/findings`（RPC `findings`）的响应：归一化软 `cwd`、同代 `scope`、原始 `agentDiagnostics` / `aliasDiagnostics` 与统一 `findings` 列表。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.findings`（经 `agent-diagnostics.ts` 的 `controlFindingsOf`）、`ControlHandler.findings`；REST `GET /agent-atelier/findings`、RPC `findings(cwd?, signal?)`。
- **客户端消费**：`DiagnosticReadPort.readFindings` 供顾问面板展开时按需消费；legacy `snapshot()` 组合也读取该载荷。

### 3. 行为契约

- `findings` 是单一归一化列表，按顺序拼接 `agentDiagnostics`（`origin: 'agent-scan'`）→ `aliasDiagnostics`（`origin: 'registry-layer'`）→ cross-layer findings（`origin: 'cross-layer'`）；消费方只渲染这一份，不自行重合并。
- 响应带 `cwd` / `scope`，无 HTTP ETag / 304；只读 GET、查询只接受软 `cwd`；不携带提示词正文。
- 集合 / 详情上的轻量 `diagnostics` 计数与该列表共用同一归属 / 严重度规则，但计数不是本载荷的替代品。

### 4. 不变量与状态 / 生命周期

- 纯派生、无缓存、无时钟；每次请求按同代扫描重新投影，客户端不持久化 findings。

### 5. 错误与失败语义

- 传输 / 形状失败映射 `ControlClientError`；取消为 `AbortError`；畸形 2xx 由适配器与宿主 strict codec 拒绝为内部错误，不伪装成空 findings。

### 6. 扩展点

- 新增 findings 字段或 origin 须同步 `controlFindingsOf`、DTO、宿主 strict codec 与三适配器 `readFindings`；不要把完整 findings 塞回 `/state` 或集合行。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（三适配器 `readFindings`）、`test/read-resources.test.ts`（REST / RPC 镜像与形状）、`test/result-validation.test.ts`、`test/control-core.test.ts`（findings 归一化）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[AssembliesPayload 参考](./control.md#assembliespayload)、[control README](../control/README.md)、[client README](../client/README.md)

## RegistryLayersPayload

### 1. 一句话职责

`RegistryLayersPayload` 是只读投影端点 `GET /agent-atelier/registry-layers`（RPC `registryLayers`）的响应：归一化软 `cwd`、同代 `scope` 与合并前各 `registry.yaml` 层的原始 `AliasRegistryLayerSnapshot[]`。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.registryLayers`、`ControlHandler.registryLayers`；REST `GET /agent-atelier/registry-layers`、RPC `registryLayers(cwd?, signal?)`。
- **客户端消费**：legacy `snapshot()` 组合读取原始层投影；顾问面板展开时四项诊断读取不请求本端点（`/registry-layers` 零请求）。

### 3. 行为契约

- `registryLayers` 按层优先级高到低给出各层原始声明，**不重新合并**；消费方不得从原始层自行推导合并结果或遮蔽关系。
- 响应带 `cwd` / `scope`，无 HTTP ETag / 304；只读 GET、查询只接受软 `cwd`；不携带提示词正文。

### 4. 不变量与状态 / 生命周期

- 纯派生、无缓存；与同代合并快照来自同一份 memoised 加载，不跨代复用。

### 5. 错误与失败语义

- 传输 / 形状失败映射 `ControlClientError`；取消为 `AbortError`；畸形 2xx 由适配器与宿主 strict codec 拒绝为内部错误。

### 6. 扩展点

- 新增原始层字段须同步 catalog 层投影、DTO、宿主 strict codec 与三适配器读器；不要在客户端重写层合并。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`（原始层投影与 REST / RPC 镜像）、`test/result-validation.test.ts`、`test/rest-action-resources.test.ts`（路由与信封）。

### 8. 相关链接

- 概念：[模型与别名 · 层](../learn/models.md#层)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [AssembliesPayload 参考](./control.md#assembliespayload)、[FindingsPayload 参考](./control.md#findingspayload)、[control README](../control/README.md)、[client README](../client/README.md)

## ModelResource

### 1. 一句话职责

`ModelResource` 是 `/models` 集合每行与 model 资源写响应里的模型元数据投影：`ModelDefinition` 去掉 `sysPrompt` 与 `digests` 后加服务端 `entryETag` 与有序 `chunks`。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/read-resources.ts`；经 `src/control/index.ts` type-only 导出。
- **服务端入口**：`ControlCore.listModels` / `modelDetail`（payload）与 model 资源写响应；`ControlHandler.modelDetail` 现算内容清单令牌并返回 `EndpointRead<ModelDetailPayload>`（`{ value, etag }`）；REST `GET /agent-atelier/models` 与 `/models/<name>`（模型详情带带引号强 `ETag`、精确 `If-None-Match` 304，304 仍重算清单仅省 body）；RPC `listModels` / `modelDetail`（`{ value, etag }` 数据，条件由调用方自行实现）。
- **客户端消费**：顾问面板经 `DiagnosticReadPort.readModels` 消费 models 切片（别名影响预览）；模型关联页只消费服务端 `RegistryView` 投影，不从本 DTO 推导关系。

### 3. 行为契约

- 字段：`modelName`、`provider`、`model`、`available`、可选 `modelGroup` / `source` / `path` 等声明元数据，加 `entryETag` 与有序 `chunks`；不含 `sysPrompt` / `digests`。
- 集合按服务端确定性顺序，无 HTTP ETag/304；模型详情有内容清单 ETag/304（RPC `{ value, etag }`）；model 缺少 `sysPrompt` 时写响应 / 详情的 `chunks` 为空数组，与单槽 / RPC chunks 语义一致（REST 集合数组已移除）。

### 4. 不变量与状态 / 生命周期

- 纯 DTO、无状态 / 缓存；资源身份为 `modelName`；客户端不计算摘要、不组装 entry。

### 5. 错误与失败语义

- 未知模型 404 `not-found`，非法路径段 400，传输 / 形状失败映射 `ControlClientError`，取消为 `AbortError`。

### 6. 扩展点

- 新增模型元数据字段须同步 DTO、服务端 strict codec 与三适配器读器；不要在集合行携带 `sysPrompt`。

### 7. 示例或测试指针

- 测试：`test/read-resources.test.ts`、`test/rest-action-resources.test.ts`、`test/control-client.test.ts`（诊断读端口）、`test/resource-write-face.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [DiagnosticReadPort 参考](./control.md#diagnosticreadport)、[AgentResource 参考](./control.md#agentresource)、[control README](../control/README.md)

## DiagnosticReadPort

### 1. 一句话职责

`DiagnosticReadPort` 是控制客户端上的可选诊断读面能力：`readFindings`、`readAssemblies`、`readModels`、`readAliases` 四个方法，均不扩冻结 `ControlClient` 成员表；顾问面板是客户端唯一消费者。

### 2. 定义 / 入口

- **类型定义**：`src/control/client-contract/diagnostic-read-port.ts`（`DiagnosticReadPort` / 规范守卫 `isDiagnosticReadCapable`）；经 `src/control/index.ts` type-only / 值导出。
- **实现**：内存适配器委托 core 的 `findings` / `assemblies` / `listModels` / `listAliases`；HTTP 适配器走既有 `GET /findings` / `/assemblies` / `/models` / `/aliases`；RPC 适配器走既有 `findings` / `assemblies` / `listModels` / `listAliases`；三适配器均纳入 `ControlClientWithCapabilities`。
- **客户端接线**：`src/client/ui-core/diagnostic-read-request.ts` 的 `advisorReadHandlerOf` 并行绑定四项读（`src/client/features/use-advisor-data.ts` 管加载 / 失败重试 / 隐藏不取 / 关闭清状态）。

### 3. 行为契约

- 四个方法都接受 `ControlClientOptions`（`cwd` / `signal`）；`/findings` 返回 `{ cwd, scope, agentDiagnostics, aliasDiagnostics, findings }`，`/assemblies` 返回 `{ cwd, scope, assemblies }`，`readModels` / `readAliases` 返回对应集合 payload。
- `isDiagnosticReadCapable` 只在四个方法均为函数时为真；无能力时返回 `undefined` 而不是回落到聚合快照。`/registry-layers` 不在本端口、客户端零请求。

### 4. 不变量与状态 / 生命周期

- 端口无内部缓存、无状态；每次调用独立请求；不写盘、不触发预览 / 装配或观测。

### 5. 错误与失败语义

- 传输 / 形状失败映射 `ControlClientError`，取消为 `AbortError`；读器校验 2xx 必填字段。

### 6. 扩展点

- 新增诊断读面先扩本端口、三适配器与契约测试，再补客户端 handler；不要把能力塞进冻结 `ControlClient` 或 `/state`。

### 7. 示例或测试指针

- 测试：`test/control-client.test.ts`（三适配器同值 + abort）、`test/control-port-guards.test.ts`（四方法守卫完整 / 缺失 / 非函数 / 部分对象负例）、`test/rest-action-resources.test.ts`、`test/agents-workspace.test.tsx`、`test/host-client-views.test.tsx`（顾问展开四项并行、关闭再取）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [ControlClient 参考](./control.md#controlclient)、[ControlClientWithCapabilities 参考](./control.md#controlclientwithcapabilities)、[AgentResource 参考](./control.md#agentresource)、[control README](../control/README.md)、[client README](../client/README.md)
