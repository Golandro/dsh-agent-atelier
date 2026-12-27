# dsh 开发说明

先读 [docs/dsh/README.md](../../docs/dsh/README.md) 的概念地图与公共入口。

## 本模块定位

bundle 与 DeepSeek Harness 的唯一接触面，分宿主翼（`src/dsh/host/`）与浏览器翼（`src/dsh/client/`）：宿主翼把领域服务挂到 Cordis 上下文、注册 HTTP 路由、把 DSH 事件折成纯域输入；浏览器翼负责 slots 注册（两座 + `main` 声明的 `agentAtelier.views` 子槽与四个内置视图条目）、slot 契约与页签来源快照、chunk 契约 / 加载（工作空间 / 会话数据由宿主标准 hooks 经 `main` 座位 props 交付，不在连接器自建读面）。两翼不共享实现，只共享 contract 的 DTO（wire 是它的投影）。

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵、ui-copy 与 anchors）。
- `pnpm run typecheck`：单独检查签名漂移。

## 依赖方向

矩阵：

- `src/dsh/host/` entries：`src/contract/index.ts`、`src/yaml/index.ts`、`src/catalog/index.ts`、`src/catalog/ports.ts`、`src/resolve/index.ts`、`src/providers/index.ts`、`src/providers/fs/index.ts`、`src/assembly/index.ts`、`src/control/index.ts`、`src/control/endpoint-operations.ts`；node 全允许；cordis 只 type-only；运行期另放行 `@deepseek-ai/dsh-typert-protocol`（#197 / ADR-0004 修订，仅 RemoteError）。
- `src/dsh/client/` entries：`src/contract/index.ts`、`src/control/index.ts`、`src/control/endpoint-operations.ts`、`src/control/http-client.ts`、`src/control/read-token-port.ts`、`src/control/rpc-client.ts`、`src/control/surface.ts` 与 `src/client/index.ts`；node 为空；cordis false；平台 external 取 `scripts/platform-runtime.mjs` 的清单（`react`、automatic JSX 运行时合成的 `react/jsx-runtime` 与宿主平台模块 `ui-primitives`）。浏览器翼各层放开 type-only 的 `@deepseek-ai/*`；运行期只许宿主平台模块 `ui-primitives`，且只限主 bundle 与 list / registry chunk（editor chunk 保持 react-free 自绘例外；`dsh/client` 层只准 type-only，见 [ADR-0012](../../docs/adr/0012-browser-wing-host-type-access.md)）。

宿主只经领域入口读实现，不深路径取；浏览器翼不能读 host、不能用 node，也不能共享宿主实现。dsh/client 承担 slots 注册、slot 契约 / 页签来源快照、chunk-loader 与客户端控制选面；泛 UI 已进 client 包；连接器只经窄只读 `get` 探测可选 `remote` 服务（不写进 `inject`），范围数据由 `main` 座位的标准 hooks（`useWorkspaces` / `useSessions`）经 `PropsRuntime<'main'>` 交付，页签来源快照经注册面 `inject` 的 `useViews` 交付，选出的客户端经同面可选 `controlClient` 座位（类型为 `ControlClient`）交付并由页面直接消费；无 `remote` 或本地 `$mount` 失败时落 REST，页面仅座位缺席时回退自建 HTTP 客户端。

## 关键符号与落点

| 落点 | 关键符号 / 事实 |
| --- | --- |
| `src/dsh/host/plugin.ts` | `apply`、`AgentManagerPluginConfig`。省略 config（或给 `{}`）依序挂 core / assembly / summon / providers——这是包根 `main` 的兼容承诺；`role: 'ui-host'` 只挂控制路由。`role` 只有这一个取值：簇 M 删掉了从未有人传、语义等同省略的 `'all'` 字面量。all-in-one 把 core 刚造的 `providers` 实例直接交给 provider 半，避开同 tick `ctx.get` 不可见。 |
| `src/dsh/host/core.ts` | `applyCore`。provide `agentProviders`（plain object）、`agentRegistry` / `aliasRegistry` 与 `agentControl`；安装 pre-step catalog 监听器；`resolveFileSystem` 每次用时读 `optionalFileSystem(ctx)`，不捕获早期服务；`resolveObservations` 经 `createObservationResolver(ctx, warn)` 读时解析 summon 行的内部只读观测面；`resolveProjectRootFor` 直接委托 catalog `findProjectRoot`（含目录存在性核对，目录不存在即无项目根，与 registry 读面同源）。`optionalSelectionPolicy` 把「服务缺席」与「服务在但读不出允许列表」分开：前者 `undefined`（没配就是不限制），后者抛错，空数组回 `{routes: []}`（清单第 1、2 项）。 |
| `src/dsh/host/endpoint.ts` | `createHostEndpoint`、`installHostEndpoint`、`buildInvocationDescriptor`、`AGENT_ENDPOINT_SERVICE`、`ENDPOINT_PACKAGE` / `ENDPOINT_NAMESPACE`。宿主绑定：把 `src/control/endpoint.ts` 的 handler 装成 Typert strict descriptor（手写带 `create()` 的 codec，形参、`cancellation`、`mode` 由输入供给、不写死；含 `promptLineage` 与二十操作的全部 strict result codec，读面 `etag` 字段按数据校验）与手写 `typertRemote` binding（`service` / `serviceKey` / `namespace`）；`invocations` 由共享纯数据表 `ENDPOINT_OPERATIONS` 派生，参数 / 结果 codec 映射留在本文件并用穷举 `Record` 约束；`HostEndpointService` 参数元组复用 `Parameters<AgentAtelierRpcNamespace['…']>`，`methods` 以 `satisfies Omit<HostEndpointService, 'typertRemote'>` 约束后挂载 `typertRemote`；`strictEnum` 共用 contract 的查询枚举表，`cwdCodec` 经 `readCwdValue` 薄包装，读资源参数 `providerId` / `origin` / `modelName` / `slot` 复用 wire reader；`installHostEndpoint` 总是 provide endpoint service（`typertRemote` 指向同一 service），`ctx.get('typert')` 缺席即不注册（锁包不锁服务），服务在场但无 `register()` 时 fail-closed 抛错；RPC 边界把 `UnknownAgentError` / `ResourceNotFoundError` / `EndpointUnavailableError` / 写报告失败 / plan 拒绝翻译成 `RemoteError`（details 带 `cwd`、`report` 或 `rejections`；abort 原样让网关折 `gateway/cancelled`）。 |
| `src/dsh/host/limits.ts` | REST 与 RPC 共用的边界上限：`MAX_BODY_BYTES` / `MAX_EDITS` / `MAX_AGENT_NAME_LENGTH` / `MAX_TEXT_LENGTH` / `MAX_FIELD_VALUE_LENGTH` / `MAX_FIELD_ITEMS` / `MAX_QUERY_TEXT_LENGTH`，并重导出 control 的 `MAX_CWD_LENGTH`；`wire.ts` 按原常量名再导出以保持公共入口不变。 |
| `src/dsh/host/providers.ts` | `applyProviders`。注册四个根 + bundled 根；rank 由 contract 的 `AGENT_SOURCE_RANK` 派生：`PROJECT_DSH_RANK` 100 / `PROJECT_AGENTS_RANK` 200 / `USER_DSH_RANK` 400 / `USER_AGENTS_RANK` 500 / `BUNDLED_AGENT_RANK` 600（300 是 contract 保留给 v2 自定义根的槽，本行不导出常量——没有 provider 注册它）；根在本行解析，provider 不读环境。 |
| `src/dsh/host/assembly.ts` | `applyAssembly`。把 `createAssemblyService` 的挂载登记为 `ctx.effect`，provide `agentAssembly`；`./assembly` 子路径与 `apply` 同义。 |
| `src/dsh/host/summon.ts` | `applySummon`、`SUMMON_TOOL_NAME = 'summon_agent'`、`DEFAULT_NATIVE_SUBAGENT_TOOLS`。模型侧 summon 工具 + `agent/created` 子上下文装配钩子；用 `tools.restrict()` 隐藏原生委托入口；挂失败台账。同行用 `ctx.effect` 提供 `AGENT_OBSERVATION_READER_SERVICE`（只读 `read()`，同一 recorder / clock；行卸载或 HMR 即撤下，重挂载从空台账开始）；工具内部仍显式读取台账并在空台账时不传 `observations`。工具面不是「尽力而为」：掩码算得出却施加不了、`restrict()` 抛错、provider 不是本地 continuable，三者都让召唤失败而不是降级成裸委派（清单第 4、5、6 项）。 |
| `src/dsh/host/failures.ts` | `mountFailureLedger`。腿 A（`agent/request-error`）先 `await next()` 再记录，返回原 action；腿 B（`llm/stream`）只记 attempt 级。路由从 `session.requestContext()` 读，绝不从下一次选择反推。`requestContext` 成员整个缺席（宿主形状漂移）时 warn 一次，方法在但返回 `undefined` 时静默：不可归因是设计，整条通路失明不是（清单第 14、15 项）。 |
| `src/dsh/host/catalog.ts` | `installAgentCatalog`。pre-step waterfall 监听器；structurally 读 registry 与宿主能力面，注入 SHA-256 / 消息 id，失败探测只降级为 warning，不阻断 turn。tools / skills 服务读不到时快照标 `incomplete`，绝不把「读不到」说成「一个都不缺」（清单第 8、9 项）。目录**刷新失败**时保留上一份目录，但追加一条**独立来源**（`agents-catalog-stale`，不是 `agents-catalog`）的说明，明确告诉模型「以下名单可能已过期，召唤失败不要当成名字从来不存在」；说明按 step 幂等，一次失败只加一条（清单第 10 项）。 |
| `src/dsh/host/ui-host.ts` | `applyUiHost`、`handleControlRequest`。建一份共享 `createControlHandler`（带 `createPromptPreview(ctx)` 与同一 `nextScanId`），经 `installHostEndpoint` 挂 endpoint service 并按 `typert` 在场注册 strict 贡献；在 `ctx.webServer` 注册 exact 路由与 `/agents`、`/models` 两个 prefix 路由并声明宿主 `auth` 准入：有 `connection` 服务时 `required`、完全缺席时 `anonymous`；handler 接收宿主传入的 Peer 参数（#161 的 owner 检查入口），准入由宿主 WebServer 按 `auth` 决策。补请求大小上限、response-close → AbortController；发送结果时写 `etag` 等头，304 / 无 body 时不传 body，`text/plain` chunk 原样写文本，304 保留 `Cache-Control: no-store`；缺服务时 warning 且不挂路由。挂载不失败是裁决：面板是运维唯一的自救入口；旧形状 `connection` 无人响应 `webserver/authorize` 时由宿主按 `required` 返回 503。 |
| `src/dsh/host/wire.ts` | `dispatchControlRequest`、`CONTROL_BASE_PATH = '/agent-atelier'`、`CONTROL_ROUTE_PATHS`、`CONTROL_PREFIX_ROUTE_PATHS`。本地 `EXACT_ROUTE_DECLARATIONS` + `PREFIX_ROUTE_DECLARATIONS` 派生路径表 / `RouteName` / `ROUTES` / `READ_ONLY_ROUTES`，分发先精确后最长前缀，走穷举 `ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS` 映射表（`invalidate` 独立 handler，不读 body）；固定路由清单以该常量为准（含 `prompt-preview` / `registry-view` / `prompt-lineage` / `aliases` / `findings` / `assemblies` / `registry-layers` 与前缀资源 `agents` / `models`）；信封校验后改道同一 `ControlHandler`（直接 dispatcher 省略 `handler` 时按 core 缓存一份），保留共享输入归一化与上限再导出；mutation 要 JSON content-type + `x-dsh-agent-atelier: 1`；显式只读集合覆盖全部读面与读资源（不要求 marker / body），405 带 `Allow`；`registry-view` 严格校验查询参数（必填 `space` / `kind`、枚举值取自 contract 查询枚举表、`onlyIssues` 小写布尔、`text` ≤1024、重复 / 未知参数 400），查询键集由共享参数 spec 与 `keyof RegistryViewQuery` 编译期对齐；`prompt-lineage` 与全部读资源只接受 `cwd` 且至多一次（未知 / 重复参数 400），软 cwd 缺失/坏值退用户全局；`readCwdValue` 仅保留非字符串信封策略，字符串软规则委托 `normalizeEndpointCwd`；三读面带带引号的强 `etag` 头并按精确单令牌 `if-none-match` 回 304（带 ETag、`Cache-Control: no-store`、无 body），`*` / 列表 / 无引号 / `W/` 不匹配；读资源集合 / 详情 / 投影无 HTTP ETag/304；chunk 子资源写入 `text/plain; charset=utf-8`、强 ETag、精确 304 / 404 / 未知令牌 200、`Cache-Control: no-store`；`/chain` 响应顶层带与关系投影共享的 `healthObservation`（POST 信封与校验不变）；`RegistryEdit` 的 `source` 校验与错误文案从 contract `ALIAS_REGISTRY_LAYER_SOURCES` 派生（`readLayerSource` 返回 `AliasRegistryLayerSource`，不再写内联联合）。 |
| `src/dsh/host/observation-reader.ts` | `AGENT_OBSERVATION_READER_SERVICE`（宿主内部键，不进 `src/contract/service-keys.ts`，不从 host 公共入口导出）、`ObservationReader`、`createObservationReader`、`createObservationResolver`。`read()` 只返回 `{ observations, observedAt }` 且不暴露写方法；resolver 用时取服务，复用 control 公共入口导出的 `parseObservationRead` 校验形状（无本地解析副本），把形状漂移 / 读取异常映射为 `observation-invalid-shape` / `observation-read-failed`，失败只 warn 一次。`core.ts` 注入 control 的 `resolveObservations`，`prompt-preview.ts` 的预览行也用它读时解析台账（#194 / #206 / #214）。 |
| `src/dsh/host/prompt-preview.ts` | `createPromptPreview`、`PromptPreview`、`PromptPreviewRequest`。一次预览跑真实装配面并折成分段视图；`composeSession` 走显式 summon 路径（不读宿主注入闭包），所以预览行每次请求从 `AGENT_OBSERVATION_READER_SERVICE` 只读一次台账并在同一时刻取 `observedAt`，台账非空才把 `observations` / `now` 传给 `composeSession`，空台账 / 不可用 / 读取失败不传（保持报告形状与降级档）；预览仅读、不持久化，降级档 / 回退 / 错误映射不变（#206）。 |
| `src/dsh/host/fs.ts` | `optionalFileSystem`：没有宿主 `fs` 服务时返回 `undefined`，发现回退 Node。 |
| `src/dsh/client/index.ts` | `apply(ctx, config?)` / `inject`。两个 slots 注册（`sidebar.panellist` 行 + `main` 面板）取宿主真实声明（`main` 取 `ui-layout`、`sidebar.panellist` 取 `ui-sidebar`，不镜像 slot 形状；`slots` 服务面取 `ui-renderer` 的 `SlotRegistry` 的 `inject` / `register` / `entriesOfSlot` / `subscribe`）；`apply` 在 `ctx.effect` 中注册 zh / en 字典、安装全局译者运行时（主 bundle 组件经 `useTranslator` 取当前 `t` / `T`，`main` 不声明 locale 座位），并在 `apply` 中创建页签来源快照源、以另一 `ctx.effect` 登记卸载清理（`views-source.ts`）。`ClientContext` 含窄只读 `get` 探测可选 `remote`（不写进 `inject`）；`apply` 经 `resolveClientControl` 选择 RPC/REST（无 remote 同步落 REST；本地 `$mount` 失败也折回 REST，不阻断 `apply` 完成注册），需要时挂载手写 Client Remote contribution 并以 `ctx.effect` 登记 disposer。`main` 注册声明 `children: { 'agentAtelier.views': { kind: 'list', scope: 'root' } }` 与 `inject: () => ({ useViews, controlClient })`（注册面 `AtelierMainInjected`，不是范围数据注入；B-2 形状），并把 `PropsRuntime<'main'>` 所需钩子 + `PropsRenderSlots<'agentAtelier.views'>` + `AtelierMainInjected` 显式写进 `AgentControlPageProps`；`controlClient` 座位由页面直接消费（RPC 或 REST 适配器随选面走），仅座位缺席时页面回退 HTTP。`inject('agentAtelier.views', ...)` 在子槽声明时按 `ATELIER_VIEW_IDS` 顺序同步注册四个内置视图条目（id 取常量、order 按位次派生，带 `panel.tab.*` label thunk，组件来自 `ATELIER_VIEW_COMPONENTS`）。页面实现由 client 公共入口注入。 |
| `src/dsh/client/control-client.ts` | `resolveClientControl`、`ClientConfig` / `ClientControlInput` / `ClientControlResolution`。探测可选 remote、需要时同步/异步挂载 Client Remote contribution，按 `selectControlSurface` 创建 RPC 或 HTTP 适配器并返回可选挂载 disposer；无 remote 或调试口强制 rest 时不挂载。本地挂载失败（`$mount` reject、返回值不是函数 disposer、或 resolve 后 namespace 不完整）时捕获并折回 REST（`surface: 'rest'`、`mountDispose` 不带无效清理器），使面板仍可挂载自救；`mountEndpointRemote` 原语保持 fail-closed。 |
| `src/dsh/client/endpoint-remote.ts` | `ENDPOINT_REMOTE_CONTRIBUTION`、`ENDPOINT_REMOTE_METHODS`、`createEndpointRemoteContribution`、`hasEndpointRemoteNamespace`、`isEndpointRemoteService`、`mountEndpointRemote`。手写 strict Client Remote contribution（二十方法、参数 wire 名、可选参数与 cancellation 与宿主 #199 descriptor 对齐，含 `promptLineage` 与读资源方法）由共享纯数据表 `ENDPOINT_OPERATIONS` 派生：`DESCRIPTORS` 与 `ENDPOINT_REMOTE_METHODS` 直接取表，参数 `typeSymbol` 统一为宿主现值，结果 `typeSymbol` 保持 `${PACKAGE}#${resultCodecKey}-result`；`$mount` 失败或未装出命名空间时 fail-closed；运行期零宿主包（protocol 仅 type-only）。 |
| `src/dsh/client/chunk-contracts.ts` | 主 bundle 与三个发布 chunk 的唯一跨块形状：translator 座位、`RegistryViewProps`、写结果/处理器、聚焦与 `PanelFocus`、prompt preview 的 type-only re-export。`RegistryViewProps` 加性携带 `onRegistryView?: RegistryViewHandler`（`(RegistryViewQuery, signal?) => Promise<RegistryView>`）；DTO 只在 `src/control/index.ts` 定义并以 type-only 引用，不重导出、不造镜像。 |
| `src/dsh/client/slot-contracts.ts` | 本插件 slot 契约的唯一类型声明落点：合并宿主 `ui-slots` 的 slot 表（视图条目槽 `agentAtelier.views`）与全局座位上的两个数据钩子（`useWorkspaces` / `useSessions`）；导出视图条目槽所有者属性类型 `AtelierViewsOwner`、四个内置视图条目 id 常量 `ATELIER_VIEW_IDS` / `AtelierViewId`，以及页签来源契约 `AtelierView` / `AtelierViewsSnapshot` / `AtelierMainInjected`（`useViews` 选择钩子与可选 `controlClient: ControlClient`，B-2）。`AgentControlPage` 经 `PropsRuntime<'main'>` 消费数据钩子、经 `AtelierMainInjected` 消费 `useViews` 与 `controlClient` 座位（仅缺席时回退 HTTP），把 `views` / `renderViews` 下传给 `AgentsWorkspace`。只做类型与常量，不进 package `exports`；client 层作为窄入口 type-only import。 |
| `src/dsh/client/views-source.ts` | 页签来源快照源（`createViewsSnapshotSource`）：`entriesOfSlot('agentAtelier.views')` + 本地 label 解析（按宿主 `resolveSlotLabel` 等价语义：thunk 调用或字符串，缺省回退 id；不运行期 import 宿主 `resolveSlotLabel`）+ `slots.subscribe` / `locale.subscribe` 失效通知，汇成 `getSnapshot` / `subscribe` 源；无变化时引用稳定，条目增删与 locale 切换驱动新快照。第三方条目按元数据进入页签，未知 id 不崩。 |
| `src/dsh/client/chunk-loader.ts` | 三个 `load*Chunk`：构建期由 `scripts/client-build/plugins.ts` 的 chunk-loader 插件（`scripts/vite-client.config.ts` 组装）按 `scripts/client-build/chunks.ts` 的 `CLIENT_CHUNKS` 元数据替换为对三个 chunk 源入口的动态 `import()`（产物 CJS 中改写成宿主 `require.async`）；源码体只给 `pnpm run typecheck` 的 throw 形状检查，未构建即抛。构建链与产物规则见 [client README](../../docs/client/README.md#构建链与产物)。 |

## 测试 seam

- `test/host-*.test.ts`：`host-failures`（07b 在真实 host 上的两条腿）、`host-llm-events`（07a 探针，失败台账的可观测量在此覆盖；仓内没有名为 observability 的测试文件）、`host-summon`（AgentLoop + subagent）、`host-system-prompt`（prompt registry + assembly sink）、`host-tools`（tool registry + summon 行）。
- `test/host-wiring.test.ts`：wire dispatcher 的校验 / 状态映射与 cwd 作用域回退；证明 HTTP 入口不另造域规则。
- `test/endpoint-cwd-contract.test.ts`：cwd 四层表驱动契约（直接 handler / 内存、REST GET/POST、宿主 strict codec、RPC 客户端网关错误折回），并钉住 HTTP / RPC 的 `call.cwd ?? options.cwd` 优先级。
- `test/endpoint-seam.test.ts`：双兼容 handler 内容清单令牌、Typert strict 注册 / `typertRemote` binding / `RemoteError` 翻译、REST 与 RPC 两面同值 token 与带引号强 ETag / 精确 304 / `*`·列表·弱标签 200（含 `promptLineage` 与读资源方法）、无 `typert` 服务时 REST 照常。
- `test/failures-wiring.test.ts`：两条腿的 delegating / attempt-only 与卸载生命周期。
- `test/health-observation.test.ts`：只读观测面 handoff、共享形状 fixture 同时驱动 control `parseObservationRead` 与宿主 resolver（正常形状 / 缺失字段 / 坏 `observedAt` / 非法 route）、解析错误与 warn 一次、真 Context 下 summon 行挂载 / 卸载 / HMR、`/chain` 顶层状态与 `/state` 形状回归；preview 每次请求只读一次台账、空台账 / 不可用 / 读取失败不传 `observations` / `now`，以及健康观测改变链胜者时 preview 的 plan 与同观测同 now 下 summon 解析一致（#206 回归）。
- `test/registry-view-route.test.ts`：GET `/agent-atelier/registry-view` 的无 marker / body 调用、查询校验、坏 cwd 软回退、只读围栏、内容清单 ETag / `observedAt` 剔除与 `/state` / `/chain` 共享字段回归。
- `test/prompt-lineage-route.test.ts`：GET `/agent-atelier/prompt-lineage` 的只读围栏、严格查询（仅 `cwd`）、坏 cwd 软回退、非 GET 405、强 ETag / 304 与成功写后内容变化、失败 / 拒绝写不变，以及不触达 preview / assembly / observation。
- `test/read-resources.test.ts`：读资源集合 / 详情 / chunk 的 200/304/404、纯派生、无 HTTP ETag 资源、RPC 镜像与 304 仍重算清单。
- `test/dsh-client-apply.test.ts`：连接器注册面（假 slots / locale：`main` 子槽声明与 `useViews` / `controlClient` 注入面、四个内置条目与 label thunk、页签来源快照与第三方条目、卸载清理、无 remote 落 REST 与 remote 在场按调试口挂载 RPC）；并复用 `injectedFace` 渲染 `main` 页面组件，端到端覆盖默认 RPC、调试口 URL / config `rest`（不触发 `$mount`）、无 `remote` 与本地 `$mount` 抛错落 REST 四组选面。
- `test/control-rpc-surface.test.ts`：纯选面与调试口解析、RPC/REST 同值内容令牌与带引号条件请求、RPC 失败映射、手写 Client contribution 与宿主 strict descriptor 对齐（含共享元数据表、参数 `typeSymbol` 与长度、读资源方法）、挂载失败关闭。
- `test/host-client-views.test.tsx`：jsdom slot bench（真实 `SlotRegistry` / renderer / locale）：条目常驻、切 `hidden` 不卸载、`SegmentedTabs` 键盘切换、locale 切换后页签标签与视图文案更新。
- 领域行为（compose / plan / commit / chain）由 `test/control-*.test.ts` 覆盖，本页不复制。

## 不做的事

- 宿主不解析 frontmatter、不判层、不重算链：这些由 catalog / resolve / control 的公共入口完成。
- wire 不实现编辑语义：它只校验信封、调 `ControlClient` / control core 的公共面并序列化结果。
- 宿主翼不运行期 import 宿主包：DSH 的服务 / 事件形状用本地结构化镜像；`@deepseek-ai/cordis` 目前只 type-only；唯一例外是 `src/dsh/host/` 为 RPC 边界 `RemoteError` 运行期 import `@deepseek-ai/dsh-typert-protocol`（#197 / ADR-0004 修订）。浏览器翼放开 type-only，运行期只许宿主平台模块 `ui-primitives`，且只限主 bundle 与 list / registry chunk（editor chunk 与 `dsh/client` 层只 type-only，见依赖方向）。
- 浏览器翼不 import 宿主 `ui-workspace` / `ui-session` 的真实类型声明：它们与 slot 契约里的钩子声明在同一编译单元里互斥（编译期报错）；两个钩子的快照用结构化切片声明。
- 连接器只做注册、快照投影与可选控制选面：工作空间 / 会话范围数据由宿主标准 hooks（`PropsRuntime<'main'>`）交付，`ClientContext` 只保留 `slots` / `locale` / `effect` 与窄只读 `get` 探测 `remote`（不写进 `inject`），不读取其他宿主客户端服务；首帧推导与 `sessionStorage` 记忆留在 client。页签来源快照源只投影 `agentAtelier.views` 视图条目元数据，不承担范围数据，也不运行期 import 宿主 `resolveSlotLabel` / `dsh-client-store`。客户端只调 `ctx.remote.*` / 手写 strict contribution 时运行期零宿主包；`dsh.client.inject` 不追加 `@deepseek-ai/dsh-api-gateway`（网关是 `immediately` 基础行，该字段只排模块到达、不等待服务激活）。
- 浏览器翼不 import host、不碰 `node:*`、不共享宿主实现；两翼只共享 contract DTO。
- 浏览器翼的 type-only 宿主类型 import 只用于取真实声明（两座注册类型、slot 契约与宿主原语类型），不进入运行期；全局译者运行时只在主 bundle 生效，边界止于连接器 / chunk 接口（独立 chunk 仍经 `ChunkTranslator` 收 `t`）。
- 浏览器翼不在 `main` 的 `SlotMap` 条目上再合并第二次（`ui-layout` 已声明），也不给 `main` 追加 slot 级 `inject.hooks`；页签来源走注册面 `inject` 的 `AtelierMainInjected` 并显式写进组件 props（宿主不从选项反推）。
- dsh 不承载泛 UI 组件：那是 client 包的职责（包抽象 2 已落地）。

## 收口边界

- Cordis 运行期 Service 基类仍属 ADR-0004 的 P2，不属于包抽象 3；矩阵对 cordis 现在仍只放行 type-only（#197 的 `@deepseek-ai/dsh-typert-protocol` 运行期例外已落），未来落地时要同时改矩阵、self-test 与 `package.json` peer 面。
- 宿主翼与浏览器翼均已按当前代码写实；`src/assembly/` 是宿主读取装配域的唯一公共入口。
- 宿主翼的服务与事件形状只按本地结构化镜像消费，不 vendor、不运行期 import 宿主包（#197 的 `@deepseek-ai/dsh-typert-protocol` 例外仅用于 RPC 边界 `RemoteError`）；浏览器翼的类型来源是宿主包的发布声明（type-only）；改宿主形状时按 [dsh-upgrade.md](../../docs/agents/dsh-upgrade.md) 的 SOP 核对。
- 范围链已收敛到宿主标准 hooks + `src/client/ui-core/workspace-scope.ts` 的纯推导 + `scope-bootstrap.ts` 的首帧推导 / `sessionStorage` 记忆；`scope-bootstrap.ts` 只收 `{ workspaces, sessions, storage }`，连接器不再扩展数据读取面。

## 改动时同提交更新的文档

- [docs/dsh/README.md](../../docs/dsh/README.md)：职责、概念地图、不变量或公共入口变化时同步。
- [docs/README.md](../../docs/README.md)：能力域表、子入口清单或索引变化时同步。
- 对应 ADR（如 [ADR-0004](../../docs/adr/0004-runtime-cordis-service-base.md)、[ADR-0008](../../docs/adr/0008-domain-package-layout.md)、[ADR-0012](../../docs/adr/0012-browser-wing-host-type-access.md)）与 `scripts/checklist/matrix.mjs` / `scripts/checklist/self-test.mjs`：入口或依赖面变化时同步。
