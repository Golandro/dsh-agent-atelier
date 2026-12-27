# DSH 连接器域

状态：**写实**（2026-12-27）。

面向维护者与实现者：读这一页知道 bundle 与 DeepSeek Harness 的唯一接触面分成哪两翼、wire 的边界在哪。落点清单、依赖矩阵、测试 seam 与后续边界见 [src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)。

## 职责

宿主翼负责把领域服务挂到 Cordis 上下文、注册 HTTP 路由、把 DSH 事件折成纯域输入；浏览器翼负责把面板注册进 `ctx.slots` 并懒加载本包 chunk。两翼不共享实现，只共享 contract 的 DTO（wire 是它的投影）。

## 概念地图

- **宿主接线**：宿主插件行（plugin row）、控制路由（wire）——`cordis.patch.yml` 的插件行与 `/agent-atelier/*` 固定 HTTP 路由集合及其信封校验。
- **Endpoint 接缝**：RPC 接缝、过程入口 / 资源入口——同一份双兼容 handler（二十个操作，含三读面与读资源方法）被 Typert strict 注册面与 REST 的 exact + prefix 路由两个面投影；RPC 的两段 `<namespace>/<method>` 是过程入口，REST 的 exact 路由与 `/agents`、`/models` 两个前缀资源面各自成形、不互相派生；三读面返回内容清单令牌，读资源与投影不设 HTTP ETag。
- **浏览器接线**：slots 注册（slots registration）、子槽（child slot）、所有者属性（owner props）、视图条目（view entry）、页签来源（views source）——把面板注册进 `ctx.slots` 两个座，`main` 声明 `agentAtelier.views` 子槽与视图条目的所有者属性 / hidden 契约，把内置四视图同步注册为视图条目，再把页签来源快照经注册面 `inject` 交给页面；同时安装主 bundle 的全局译者运行时；懒加载本包 chunk。
- **浏览器控制选面**：客户端选面——能力探测（`ctx.get('remote')`）+ 调试口（URL 参数 / 连接器 config）+ 成本权重输入接缝；连接器恢复窄 `get` 面探测可选 Remote 服务，需要时挂载手写 strict Client Remote contribution，再按面构造 RPC 或 HTTP 适配器；没有用户可见的「切到 REST」设置，调试口可强制一面，无 `remote` 落 REST。本地 `$mount` 失败时 `resolveClientControl` 折回 REST（`mountEndpointRemote` 原语仍 fail-closed），保证面板可挂载自救；`main` 注册面 `inject` 的 `controlClient` 座位（类型为冻结端口 `ControlClient`）由页面直接消费，仅座位缺席时页面才回退创建 HTTP 客户端。

## 心智模型与不变量

- **唯一接触面，两翼不共享实现**：宿主翼与浏览器翼只共享 contract 的 DTO；浏览器翼不能读 host、不能用 node，dsh/client 承担 slots 注册、slot 契约 / 页签来源快照、chunk-loader 与客户端控制选面，泛 UI 归 client 包。
- **范围数据走宿主标准 hooks**：面板经 `main` 座位的 `PropsRuntime<'main'>` 取得 `useWorkspaces` / `useSessions`，连接器 `ClientContext` 保留 `slots` / `locale` / `effect` 与窄只读 `get` 探测面（#200 用于可选 `remote` 服务），不读取其他宿主客户端服务；首帧范围推导与 `sessionStorage` 记忆留在 client。
- **两个座取宿主真实声明**：`sidebar.panellist` 取 `ui-sidebar`、`main` 取 `ui-layout`、`slots` 服务面取 `ui-renderer` 的 `SlotRegistry`（全部 type-only），连接器不复述 slot / 所有者属性形状；`main` 不声明 locale 座位，文案由 `apply` 安装的全局译者运行时提供。`main` 的注册面 `inject` 返回 `AtelierMainInjected`（`useViews`，另提供可选 `controlClient` 座位，类型为冻结端口 `ControlClient`；页面直接消费该座位，缺席时回退 HTTP），不是范围数据注入；`children` 声明 `agentAtelier.views`（list / root）并要求组件 props 显式含 `PropsRenderSlots<'agentAtelier.views'>`。
- **本地选面的能力边界**：客户端本地 `$mount` 只证明浏览器本地 namespace 就绪；宿主 `ctx.get('typert')` 缺席（`installHostEndpoint` 不注册 Typert contribution）但浏览器 `ctx.get('remote')` 有 `$mount` 时，本地仍可能选出 RPC 面并在首次调用时报错显示在页面 error 态。连接器只保证「无 `remote` 落 REST」与「本地 `$mount` 失败落 REST」；不做宿主跨进程 RPC 可用性探测、`remote` / `typert` 迟到或 HMR 卸载重选面，也不做运行期跨面自动重试（`commit` / `applyRegistryEdit` 非幂等，违背 ADR-0013 的零抽象 / 非统一通道裁决）。
- **视图条目槽与页签来源**：`agentAtelier.views` 是唯一内部子槽；连接器在 `apply` 时按 `ATELIER_VIEW_IDS` 顺序同步注册四个内置轻量视图条目（内置顺序 `agents` → `models` → `prompts` → `history`，order 按位次派生，带 `panel.tab.*` label thunk），第三方按同一所有者属性 `{ activeViewId }` / `hidden` 契约注册。页签来源快照（视图条目账本 + 标签解析 + `slots.subscribe` / `locale.subscribe`）由连接器构建并经 `useViews` 暴露；条目增删与 locale 变化驱动页签重读（完整运行时契约见下）。
- **结构化镜像，不 vendor 宿主**：宿主服务与事件形状在 `src/dsh/host/` 里用本地结构化镜像读取，不 vendor / 不运行期 import 宿主包；`@deepseek-ai/cordis` 目前只 type-only（运行期 Service 基类归 ADR-0004 的 P2），唯一运行期例外是 `src/dsh/host/` 为 RPC 边界 `RemoteError` import `@deepseek-ai/dsh-typert-protocol`（[ADR-0004](../adr/0004-runtime-cordis-service-base.md) #197 修订、[ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md) §3）。浏览器翼相反的一半：type-only import 宿主包取真实声明；运行期只对宿主平台模块 `ui-primitives` 开例外，且仅限主 bundle 与 list / registry chunk（editor chunk 与连接器只 type-only，见 [ADR-0012](../adr/0012-browser-wing-host-type-access.md)）。
- **wire 只校验信封并改道共享 handler**：wire 本地 `EXACT_ROUTE_DECLARATIONS` + `PREFIX_ROUTE_DECLARATIONS` 派生 `CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` / `ROUTES` / `READ_ONLY_ROUTES`，分发先精确匹配再按最长前缀匹配，走穷举 `ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS` 映射表；校验信封后调用 `src/control/endpoint.ts` 的同一 handler，不实现域规则；mutation 要 JSON content-type + `x-dsh-agent-atelier: 1`；GET `/state`、`/registry-view`、`/prompt-lineage` 与全部读资源 / 投影路由是显式只读路由（不要求 marker 或 body），非允许方法 405 且带 `Allow`；`/registry-view` 严格校验查询串后返回关系投影（枚举值取自 contract 查询枚举表，查询键集与共享参数 spec 编译期对齐），`/prompt-lineage` 只接受 `cwd`（未知 / 重复参数 400）后返回提示词继承投影；cwd 缺失 / 坏值退用户全局，非字符串才是 400（字符串软规则委托 `normalizeEndpointCwd`，`readCwdValue` 仅保留非字符串信封策略）。`RegistryEdit` 的 `source` 只能取 contract `ALIAS_REGISTRY_LAYER_SOURCES` 中的文件层，校验与错误文案从同一张表派生。
- **三读面内容清单令牌**：`GET /state` 只回 `{cwd, scope}`（不再含 agents / models / layers / diagnostics / findings / assemblies，`scanId` 只在 `/invalidate` 与 `/prompt-preview`），`GET /registry-view` 与 `GET /prompt-lineage` 保留原路径；三者的服务端内容清单令牌由 control 同代投影派生（`b3s:` + base64url(BLAKE3(规范 JSON 清单))），以带引号的强 `ETag` 发出，精确单令牌 `If-None-Match` 命中回 304（带 `ETag`、`Cache-Control: no-store`、无 body），`*` / 多值列表 / 无引号 / `W/` 一律 200 新内容；304 仍重算清单只省 body；RPC 结果用 `etag` 数据字段，不带 HTTP 条件语义。
- **REST 读资源与投影路由**：exact 路由 `GET /aliases`、`/findings`、`/assemblies`、`/registry-layers` 承接原聚合快照字段并剔除正文 / 交互字段，不设 HTTP `ETag` / 304；prefix 路由 `/agents`、`/models` 同时承接集合、详情与 `/chunks/<slot>`：集合确定性顺序、无 HTTP ETag、无正文；详情按 `/agents/<provider>/<origin>/<name>` 与 `/models/<modelName>` 解析，返回元数据 + `entryETag` + 有序 `chunks`（不含 `body` / `sysPrompt`）；chunk 子资源为 `text/plain; charset=utf-8`，强 `ETag` 取块摘要，精确条件 304、槽位 / 条目不存在 404、旧 / 未知令牌 200，每次从当前内容纯派生且无副作用。所有读资源查询只接受 `cwd`（重复 / 未知 400），软 cwd 规则与其它读面一致；集合与详情不参与 HTTP 条件请求。
- **旧兼容写路由只返回既有信封**：`POST /commit` 与 `POST /registry` 的成功体为 `{ cwd, report }`、非 2xx 为 `{ cwd, error, report }`，其中 `report` 是带必填 `digests` 的 `WriteReport`；写响应不附带读面令牌、ETag 头或读面体；`/plan` 只返回 `{ cwd, plan }`（计划条目保留 `agentName` 身份映射，绝无摘要元数据）。写后摘要/读取失败在 wire 映射为 500 `internal` 且不带残缺 report。新 REST 资源写路由（按 #228 返回更新后的资源表示/状态、不套 `WriteReport`）与资源表示接线由 #259 承接，本模块不新增 PATCH/POST/DELETE 资源写路由。
- **Typert strict 注册与失败翻译**：`applyUiHost` 建一份 handler 并供 `src/dsh/host/endpoint.ts` 的 `createHostEndpoint` 装成 Typert strict descriptor（手写带 `create()` 的 codec）与手写 `typertRemote` binding（`service` / `serviceKey` / `namespace`）；宿主 `invocations` 与客户端手写 contribution 均由浏览器安全纯数据表 `ENDPOINT_OPERATIONS` 派生（二十个方法，新增 `listAgents` / `listModels` / `listAliases` / `agentDetail` / `modelDetail` / `agentChunk` / `modelChunk` / `findings` / `assemblies` / `registryLayers`），参数 `typeSymbol` 跨面统一为宿主现值，结果 `typeSymbol` 各自保持原值，`HostEndpointService` 参数元组复用 `AgentAtelierRpcNamespace`；`ctx.get('typert')` 缺席即不注册（锁包不锁服务），服务在场但无 `register()` 时 fail-closed 抛错。RPC 边界把 control 域硬失败（含 `ResourceNotFoundError` / 未知条目 / 槽位）翻译成 `RemoteError`（plan 拒绝与写报告仍作数据 / details）；`commit` / `applyRegistryEdit` 的结果 codec 校验必填 `WriteReport.digests`（条目形状、resourceId 升序、chunk slot 升序、`entryETag: null` 时 chunks 为空）；写后摘要/读取失败翻译为 `agent-atelier/internal`（details 只有 `cwd`，不带残缺 report）；客户端 RPC 适配器把 `gateway/input-invalid` 与 `gateway/arguments-invalid` 同 `gateway/bad-request` 映射为 400 `invalid-request`；REST wrapper 沿用 `CONTROL_ROUTE_PATHS`、marker、content-type、上限、只读集合与 `statusForWriteReport` / `codeForReport` 状态映射。
- **浏览器窄入口运行期传递闭包守卫**：`scripts/checklist/matrix.mjs` 从十个浏览器窄入口沿 runtime 相对 import 边 DFS，拒绝 `node:*` 与 `src/control/{core,endpoint,client}.ts`、`src/dsh/`、`src/providers/` 服务端禁止名单并打印传递链；type-only 边跳过，文件缺失时安全跳过；`self-test.mjs` 以 type-only 正例、直接 `node:` 负例与传递链负例钉住守卫。
- **插件行是安装面**：省略 config（或给 `{}`）依序挂 core / assembly / summon / providers 是包根 `main` 的兼容承诺；`role: 'ui-host'` 只挂控制路由；`./assembly` 子路径与 `apply` 同义。
- **缺服务不伪造能力**：缺服务时 warning 且不挂路由（客户端无 `remote` 时正常激活并落 REST 面），不编造规划；控制路由按宿主 WebServer 路由准入声明 `auth`（有 `connection` 服务时 `required`、完全缺席时 `anonymous`），准入由宿主按 `webserver/authorize` 决策，旧形状 `connection` 没有授权决策时由宿主返回 503；读不到 tools / skills 时目录快照标 `incomplete`；刷新失败保留上一份目录并追加独立来源的过期说明。
- **健康观测只读交接**：summon 行用内部只读服务键提供 `read(): { observations, observedAt }`，不算契约级 Cordis 服务、不持久化、不合并多行台账；control 的 `resolveObservations` 闭包在用时解析该键，形状校验复用 control 公共入口导出的 `parseObservationRead`（宿主不再保留本地解析副本，错误仍映射为 `observation-invalid-shape` / `observation-read-failed`），形状漂移或读取异常只 warn 一次并返回受控错误码，不使路由失败。关系投影与 `/chain` 顶层共用同一三态 `healthObservation`；行卸载 / HMR 后自然回到 `unavailable`，summon 内部 `composeSession` 路径保持空台账 pre-R2 形状。提示词预览也经同一只读面每次请求读一次台账，并把同一时刻的 `observations` / `now` 传给 `composeSession`（空台账 / 不可用 / 读取失败时不传），使同一观测下预览的 `plan` 与 summon 的会话解析一致，且不改变降级档、回退形状与错误映射（#206）。

### `agentAtelier.views` 运行时契约

第三方插件作者按本节即可向工坊面板注册视图条目；类型与字段真相在 [src/dsh/client/slot-contracts.ts](../../src/dsh/client/slot-contracts.ts)，连接器注册在 [src/dsh/client/index.ts](../../src/dsh/client/index.ts)，页签来源实现在 [src/dsh/client/views-source.ts](../../src/dsh/client/views-source.ts)，本节不复制接口签名。

| 项 | 约定 |
| --- | --- |
| 槽 key | `agentAtelier.views`（由 `main` 面板在 `children` 中声明，不是新的宿主扩展点） |
| kind / scope | `kind: 'list'`、`scope: 'root'` |
| 所有者属性 | `{ activeViewId: string }`（`AtelierViewsOwner`），面板壳每次渲染都传 |
| 渲染方式 | 壳调用 `renderSlot('agentAtelier.views', { activeViewId })` 且不传 `only`；全部视图条目同时挂载 |
| 条目义务 | 视图条目组件以 `hidden={activeViewId !== <自身 id>}` 决定显隐，不自行卸载；内置视图根在样式表中保留显式 `[hidden] { display: none }` 规则，第三方条目也须保证 `hidden` 生效 |
| 内置条目 | 内置顺序 `agents` → `models` → `prompts` → `history`（id 常量与顺序真相在 `ATELIER_VIEW_IDS`，注册 order 按位次派生）；组件入口来自 `ATELIER_VIEW_COMPONENTS`，标签键为 `panel.tab.*` |
| 标签 | 视图条目给出 `label`（thunk 或字符串；thunk 随语言重读；缺省回退条目 id）。按宿主 `resolveSlotLabel` 等价语义解析：本仓由 `views-source.ts` 本地解析（函数调用或字符串，不运行期 import 宿主 `resolveSlotLabel`），locale revision 变化即重读 |
| 页签来源 | `entriesOfSlot('agentAtelier.views')`（条目枚举）+ 标签解析 + `slots.subscribe('agentAtelier.views')` / `locale.subscribe()` 失效通知汇成快照源，经 `main` 注册面 `inject` 的 `AtelierMainInjected.useViews` 暴露；条目增删、排序变化或 locale 切换驱动重读，无变化时快照引用稳定 |
| 注册入口 | 经宿主 `ctx.slots.inject('agentAtelier.views', () => ctx.slots.register(...))` 注册并返回 disposer（注册方在自己的 `ctx.effect` 中回收）；页签由视图条目元数据生成，不在页头硬编码清单 |

第三方视图条目的最小形状（注册与条目组件示意）见 [client reference 的视图条目注册示例](../reference/client.md#视图条目注册示例)；字段类型以宿主 `ui-slots` 与 [slot 契约](../../src/dsh/client/slot-contracts.ts) 为准。

页签 id 固定为 `panel-tab-<id>`、面板根 id 为 `panel-view-<id>`；第三方条目按自己的 id 写 `aria-labelledby` 与视图根 `id`（`PanelHeader` 的 `panelViewId` 约定）。[`AtelierMainInjected`](../reference/client.md#ateliermaininjected) 与 [`ATELIER_VIEW_COMPONENTS`](../reference/client.md#atelierviewcomponents) 的完整行为见 client reference。

## 何时用 / 何时不用

- **何时用**：改宿主插件行与 `cordis.patch.yml` 挂载、Cordis 服务 provide / 生命周期、HTTP wire 路由或错误映射、host 事件折叠（失败台账 / catalog / summon）、slots 注册或 chunk 加载器时。
- **何时不用**：域规则归各能力域——compose / plan / commit / 会话归 control，发现与读面归 catalog，链解析与健康度归 resolve，组装规划归 assembly，泛 UI 组件归 client。去哪找细节：依赖矩阵、关键符号与落点、测试 seam 与后续边界见 [src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)；安装面裁决见 [ADR-0008](../adr/0008-domain-package-layout.md) 与 [ADR-0004](../adr/0004-runtime-cordis-service-base.md)。

## 公共入口与链接

- 宿主入口 `src/dsh/host/index.ts`：插件行 `apply` / `applyCore` / `applyProviders` / `applyAssembly` / `applySummon` / `applyUiHost`，失败台账 `mountFailureLedger`、wire 的 `CONTROL_BASE_PATH` / `CONTROL_ROUTE_PATHS` / `dispatchControlRequest` / `MAX_BODY_BYTES` / `MAX_EDITS`、`handleControlRequest`、`optionalFileSystem`，以及 provider rank 常量与 `BUNDLED_AGENTS_DIR`。
- 宿主 Endpoint 接缝：`src/dsh/host/endpoint.ts` 的 `createHostEndpoint` / `installHostEndpoint` / `buildInvocationDescriptor`（strict descriptor、手写 `typertRemote` binding、Typert 贡献与 `RemoteError` 翻译）；`invocations` 由 `ENDPOINT_OPERATIONS` 派生，`HostEndpointService` 参数元组复用 `AgentAtelierRpcNamespace`，`methods` 以 `satisfies` 约束后挂载 `typertRemote`；边界上限集中在 `src/dsh/host/limits.ts`，REST 与 RPC 共用同一组输入归一化与上限。
- 宿主内部读面：`src/dsh/host/observation-reader.ts` 的 `createObservationReader`（summon 行提供）与 `createObservationResolver`（`core.ts` 注入 control、`prompt-preview.ts` 的预览行读时解析，形状校验复用 control 公共入口的 `parseObservationRead`、无本地副本），只读交接失败台账；键留在宿主 bundle，刻意不进 `src/contract/service-keys.ts`。
- 浏览器入口 `src/dsh/client/index.ts`：`apply(ctx, config?)`、`inject`、`AgentControlPage`、`AgentControlIcon` 与类型 `AgentControlPageProps` / `AtelierMainInjected`；连接面是 `ctx.slots` 的两个座（`main` 声明 `agentAtelier.views` 子槽并经注册面 `inject` 提供 `useViews` 与可选 `controlClient` 座位，不注入范围数据）。`controlClient` 座位类型是冻结端口 `ControlClient`，页面壳直接消费它（首帧快照、写面与预览 / 关系回调都走该适配器），仅座位缺席时回退创建 HTTP 客户端。客户端选面在 `src/dsh/client/control-client.ts`，手写 strict Client Remote contribution 与挂载在 `src/dsh/client/endpoint-remote.ts`（`DESCRIPTORS` 与 `ENDPOINT_REMOTE_METHODS` 由 `ENDPOINT_OPERATIONS` 派生，参数 `typeSymbol` 统一为宿主现值）；`ClientContext` 恢复窄只读 `get` 探测可选 `remote`，不写进 `inject`，没有 `remote` 时落 REST，本地 `$mount` 失败时也折回 REST（原语保持 fail-closed；宿主跨进程 RPC 可用性边界见「心智模型与不变量」）。`dsh.client.inject` 不追加 `@deepseek-ai/dsh-api-gateway`：网关行是 `immediately` 基础行，客户端不运行期 import 其包，且该字段只排模块工厂到达顺序、不等待 Cordis 服务激活。chunk 合约与加载器分别是 `src/dsh/client/chunk-contracts.ts` 与 `src/dsh/client/chunk-loader.ts`；`chunk-contracts` 的 `RegistryViewProps` 加性携带 `onRegistryView?: RegistryViewHandler`，handler 经 type-only 引用 control 的 `RegistryView` / `RegistryViewQuery` DTO（不重导出、不造镜像），由主壳把 `ControlClient` 的可选 `RegistryViewPort` 绑定 `cwd` / `signal` 注入。slot 契约（视图条目槽、页签来源快照类型与 `useWorkspaces` / `useSessions` 的声明合并）在 `src/dsh/client/slot-contracts.ts`，页签来源快照源在 `src/dsh/client/views-source.ts`；范围数据仍由宿主标准 hooks 经 `main` 座位 props 交付。
- 客户端读适配：HTTP 与 RPC 适配器的 `snapshot()` 现在并读 `/state`、`/agents`、`/models`、`/aliases`、`/findings`、`/assemblies`、`/registry-layers`、`/prompt-lineage`（RPC 为对应方法）后在客户端组合 `ControlSnapshot`（`src/control/read-resources.ts` 的纯组合，客户端不算摘要、不组装 entry，agent 正文不进快照，模型 sysPrompt 取自 prompt-lineage，digest 元数据直接取服务端 `entryETag` / `chunks`）；`ReadTokenPort.readSnapshot` 返回 `/state` 的 `{cwd, scope}` 与内容清单令牌。
- 包级入口：`src/index.ts` 是兼容 all-in-one 入口；`package.json` 的 `./core`、`./assembly`、`./providers/fs` 子路径挂载 granular 行，根行以 `config.role: 'ui-host'` 只装路由（根名必须可被 client 扫描器看到）。
- 链接：[dsh 开发说明](../../src/dsh/AGENTS.md)、[ADR-0004 运行期 Cordis Service 基类](../adr/0004-runtime-cordis-service-base.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0015 BLAKE3 提示词摘要与读面内容清单令牌](../adr/0015-blake3-prompt-digest.md)、[读面基准与证据](../agents/read-verification.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
