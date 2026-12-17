# Control 核心接口参考

状态：**现行专题（2026-12-17）**。本页是「核心 API reference」的首篇样板：先固定条目模板，再以 `ControlSnapshot` 为第一条例题示范写法。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。

> 权威顺序：类型与字段形状以 [src/control/types.ts](../../src/control/types.ts) 与 [src/contract/types.ts](../../src/contract/types.ts) 为准；范围语义以 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 为准；诊断跨 wire 约定以 [ADR-0010](../adr/0010-diagnostic-wire-keys.md) 为准；文档组织约定见 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)。

## 条目模板

每个高频符号（按外置覆盖清单的 Tier A → Tier B 顺序选取）占一个二级标题小节，标题就是符号名本身。正文用中文为主、英文术语保留原文，固定八项，缺项写「无」而不是省略：

1. **一句话职责**：这个符号在系统里回答什么问题、不回答什么；一句话说清边界。
2. **定义 / 入口**：只写真实源码路径与公共出口（域公共入口、bundle 兼容入口或窄子入口）；不复制签名，不写行号。
3. **行为契约**：输入、输出、默认值、`null` / `undefined` 与布尔语义；字段或返回值逐项写清「有值 / 缺省 / 缺失」各代表什么；适用时标注 wire 与客户端适配器的映射。
4. **不变量与状态 / 生命周期**：跨调用保持不变的性质、缓存与失效时机、是否响应外部变化、哪些数据是同一代读取。
5. **错误与失败语义**：抛出、reject、错误 Union、数据化降级与 abort 的边界；哪些失败被吞成数据、哪些必须冒泡。
6. **扩展点**：注入依赖、注册表、服务解析与新增字段/路由的落点；以及不允许旁路的位置。
7. **示例或测试指针**：真实调用方路径与测试文件；不内联签名或教程式步骤。
8. **相关链接**：域 README、ADR、模块 AGENTS 与术语表。

## ControlSnapshot

### 1. 一句话职责

`ControlSnapshot` 是设置面板首屏「一次读取」拿到的只读聚合投影：同一扫描范围下的 agents、合并后的 models / aliases 与其原始层投影、归一化 findings、逐 agent 的 assembly 计划，以及这次读取实际生效的 `scope`。它只描述读面，不携带编辑、写回或 UI 状态。

### 2. 定义 / 入口

- **类型定义**：`src/control/types.ts`（`ControlSnapshot`、`ControlScope`、`ControlFinding`）；经 `src/control/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **宿主生产**：`ControlCore.snapshot()`（接口定义在 `src/control/core.ts`，实现由 `createControlCore` 返回）；`ControlDependencies` 在同一文件。
- **客户端消费**：`ControlClient.snapshot()`（`src/control/client.ts`），两个适配器：内存版 `createMemoryControlClient`（`src/control/client.ts`）与 HTTP 版 `createHttpControlClient`（`src/control/http-client.ts`）。调用选项是 `ControlClientOptions`（`cwd?`、`signal?`）。
- **wire 入口**：`GET /agent-atelier/state?cwd=…`，由 `dispatchControlRequest`（`src/dsh/host/wire.ts`）处理，路由经 `src/dsh/host/ui-host.ts` 注册到 `ctx.webServer`；路径清单常量 `CONTROL_ROUTE_PATHS` 也在 `src/dsh/host/wire.ts`。
- **数据来源**：agent 列表与诊断来自 `AgentRegistry`，模型/别名合并、层投影与诊断来自 `AliasRegistry`（catalog 域，入口 `src/catalog/index.ts`）；跨层 findings 由 `inspectAliasRegistry`（`src/catalog/alias-registry.ts`）计算。

### 3. 行为契约

生产入口 `ControlCore.snapshot()` 的输入只有可选的 `cwd`，输出总是带值的 `ControlSnapshot`：

| 字段 | 有值 / 缺省语义 |
| --- | --- |
| `agents` | 当前范围下 agent registry 列出的 `AgentDefinition` 列表（含用户层与随包层，项目层按 `scope` 决定是否参与）。 |
| `models` | 合并后的生效模型：**每个名字一条**，按层优先级从高到低，第一个声明该名字的层胜出。 |
| `aliases` | 合并后的生效别名：与 `models` 同一合并顺序；内置指针始终排最后。 |
| `registryLayers` | 合并背后的原始层投影：每个 `registry.yaml` 层自己的声明，高优先级层在前；**不重新合并**。 |
| `agentDiagnostics` / `aliasDiagnostics` | 两类扫描的原始诊断列表，保留给按类别消费的调用方；它们也是 `findings` 前两段的来源。 |
| `findings` | 归一化后的单一列表，按顺序拼接三段：`agentDiagnostics` → `origin: 'agent-scan'`（携带 `diagnostic`）；`aliasDiagnostics` → `origin: 'registry-layer'`（携带 `diagnostic`）；`inspectAliasRegistry(aliasSnapshot, agents)` → `origin: 'cross-layer'`（携带 `finding`）。消费方只渲染这一份，不自行重合并三个族。 |
| `assemblies` | 按 `agentName` 键的 `AssemblyPlan` 投影。**缺 key = 该 agent 不可组装**（链不可解析，含宿主 allowlist 拒绝导致链耗尽），或整个 assembly 服务未挂载（此时为空映射 `{}`）；绝不编造计划。每个计划走与 `composeSession` 相同的链解析路径再调 `assembly.plan(session)`，所以面板计划与 summon 计划不会分叉。 |
| `scope` | `ControlScope`，**始终有值**：`cwd` 是请求并生效的扫描起点（经宿主默认后），`null` 表示 user-global；`projectRoot` 是 registry 实际解析到的项目根（向上找 `.git` 标记），`null` 表示本次未扫描项目层（user-global，或请求目录已消失）。 |

`cwd` 与 `scope` 的解析规则：

- `options.cwd === null`：显式要求 user-global，不扫描项目层；`scope = { cwd: null, projectRoot: null }`。
- `options.cwd === undefined`：回退宿主默认 `resolveProjectRoot?.()`；宿主默认也缺失时等同 user-global（`cwd: null`）。
- `options.cwd` 为字符串（或宿主默认给出目录）：registry 以该目录为起点向上解析项目根；若注入了 `resolveProjectRootFor`，它对请求目录走同一套向上查找，返回 `undefined` 时 `projectRoot` 报 `null`（如目录已不存在，数据退化为 user-global 读取，但 `scope.cwd` 仍如实回显请求目录）；未注入 `resolveProjectRootFor` 时把请求目录本身报为 `projectRoot`。

客户端与 wire 的行为：

- **内存适配器**：`cwd` 取「调用参数 → 构造选项 → `null`（user-global）」的第一个已定义值；调用前检查 `signal`，已取消则抛 `AbortError`。
- **HTTP 适配器**：`snapshot()` 发 `GET state`；仅当调用参数或构造选项给出了 `cwd` 才附加 `?cwd=` 查询参数。响应必须是 JSON 对象且带 `snapshot` 字段，返回该字段（`cwd` 回显与 `scanId` 不进入领域类型）。
- **wire 路由**：`GET /agent-atelier/state` 是只读路由，**不要求** mutation marker 头与 `content-type`；成功返回 `{ cwd, scanId, snapshot }`，其中回显的 `cwd` 是软回退归一化后的请求值，`scanId` 是该宿主行挂载后的单调扫描序号。查询参数 `cwd` 重复出现为协议错误（400）；空串、超过上限长度、含 NUL、非绝对路径按 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 降级为 `null`（user-global），不让请求失败（`POST` 路由里非字符串 `cwd` 才按协议错误 400 处理）。
- **宿主挂载**：`src/dsh/host/ui-host.ts` 注册精确路由并应用宿主连接的 origin/host fence；`webServer` 或 `agentControl` 服务缺席时只记一条 warn，不挂路由、不使插件激活失败。

### 4. 不变量与状态 / 生命周期

- **同一范围、同一代读取**：一次 `snapshot()` 在解析出的同一 `scanCwd` 下并行读取 agent 列表、别名合并快照、层投影与两类诊断；合并列表与 `registryLayers` 来自同一份 memoised 加载，不能对「某层声明了什么」互相矛盾。
- **不重合并**：消费方不得从 `registryLayers` 自行推导合并结果或遮蔽关系之外的模型/别名列表；合并顺序的唯一实现归 catalog。
- **缺 key 不是错误**：`assemblies` 缺 key 是「不可用」的数据化答案；消费方不得用默认计划或回退链补齐。
- **`scope` 不缺席、不说谎**：`scope` 永远存在，消费方无需发明回退；`cwd`（要求的东西）与 `projectRoot`（实际扫到的东西）必须分开报告，目录消失时不得编造项目根。
- **快照是某一刻的冻结读**：没有文件 watcher；`createControlCore` 的快照读依赖 registry 的按项目根 memoise。刷新由 `ControlCore.invalidate()`（清两个 registry 的 memoise 缓存）或客户端 `invalidate()`（HTTP 发 `POST /invalidate`）触发，下一次 `snapshot()` 重新扫描；UI 的刷新路径即「invalidate → snapshot」。
- **只读视图**：`ControlSnapshot` 不携带字符偏移、编辑器范围或写回意图；编辑走 `DocumentEdit` / `WritePlan` / `WriteReport` 一路。

### 5. 错误与失败语义

- **core 不返回错误 Union**：`ControlCore.snapshot()` 的返回类型就是 `ControlSnapshot`。依赖的 registry 读取失败时 Promise reject；宿主 wire 把未分类异常映射为 `500 internal`，abort 映射为 `499 aborted`。
- **assembly 服务缺席不是失败**：`ControlDependencies.resolveAssembly` 缺席或返回 `undefined` 时，`assemblies` 为 `{}`，本次快照仍成功。
- **只吞链耗尽**：投影 assembly 时只有 `ChainExhaustedError` 被转成「省略该 key」；其它错误原样重新抛出，使整次快照 reject，不把缺陷伪装为不可用。
- **客户端错误**：
  - 内存适配器在调用前 `throwIfAborted`；HTTP 适配器在请求前、`fetch` 结束后、读取响应体后都检查 `signal`，已取消统一抛 `name === 'AbortError'` 的错误（`abortError()`）。
  - HTTP 非 2xx：抛 `ControlClientError`，带 `status`、`code`、`message`，可选 `rejections` / `report`；`code` 优先取响应体 `error.code`，缺失时按状态码默认（400 `invalid-request`、401 `unauthorized`、403 `forbidden`、404 `not-found`、409 `conflict`、413 `payload-too-large`、415 `unsupported-media-type`、499 `aborted`，其余 `internal`）。
  - HTTP 2xx 但响应体不是合法 JSON 或不是对象：抛 `ControlClientError`（`code: 'internal'`，状态取响应状态）；JSON 对象缺少 `snapshot` 字段：抛 `ControlClientError`（`500`，`code: 'internal'`）。
- **wire 失败**：未知路径 404 `not-found`、方法不符 405 `method-not-allowed`、`cwd` 参数重复 400 `invalid-request`；abort 为 499 `aborted`；其它抛出为 500 `internal`。请求被宿主 connection fence 拒绝时由宿主层在进 dispatcher 之前返回对应 401/403/503，不进入本快照语义。

### 6. 扩展点

- `ControlDependencies.resolveProjectRootFor`：宿主注入的「请求目录 → 项目根」向上查找，必须与 registry 实际扫描使用同一规则；缺席时退回「请求目录即项目根」。
- `ControlDependencies.resolveProjectRoot`：宿主默认工作空间，按调用时读取；返回 `undefined` 表示只有用户层。
- `ControlDependencies.resolveAssembly`：按**读时**解析 assembly 服务（服务可能晚于本行挂载）；只提供 `plan(session)` 投影，不允许另起第二条规划路径。
- `AgentRegistry` / `AliasRegistry`：数据与合并规则的上游来源；新增快照字段须先在 `src/control/types.ts` / contract 落类型，再同步 wire 与两个客户端适配器，wire 只做信封校验与序列化、不重写领域规则。

### 7. 示例或测试指针

- 消费示例：`src/client/features/advisor.tsx`（按 `findings.origin` 分组；`assemblies[selectedAgent]` 缺 key 渲染为不可用）；`src/client/chunks/list/rows.ts` 的 `deriveRows`；`src/client/features/page.tsx` 的 `reloadSnapshot`（invalidate → snapshot，并用 `snapshot.scope` 判断是否回退到 user-global）。
- 测试：`test/control-core.test.ts`（合并顺序、`findings` 归一化、`cwd: null` 省略 workspace 层、invalidate 后重扫）；`test/control-scope.test.ts`（宿主默认、显式 cwd、子目录向上找根、`cwd: null`、目录消失时 `scope` 报告无项目根且数据退化）；`test/control-assemblies.test.ts`（可解析 agent 有 key、无服务为 `{}`、策略拒绝省略 key、计划与 `composeSession` / `assembly.plan` 一致）；`test/control-client.test.ts` 与 `test/host-wiring.test.ts`（适配器契约、wire 与挂载行为）。

### 8. 相关链接

- [control README](../control/README.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [assembly README](../assembly/README.md)、[client README](../client/README.md)、[dsh README](../dsh/README.md)
- [ADR-0007 工作空间范围是软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)
