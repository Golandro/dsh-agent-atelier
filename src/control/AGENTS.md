# control 开发说明

先读 [docs/control/README.md](../../docs/control/README.md) 的概念地图与公共入口。

## 本模块定位

写作核心域：把一份 agent 文档的原始字节组成编辑器可读的块（compose），把编辑计划成逐文件写入并原子落盘（plan / commit），并承载 frontmatter 与 `registry.yaml` 的行级编辑、列表查询求值、会话启动的模型链投影、服务端关系投影与提示词继承投影、健康观测接缝、summon 启动决策与运行时失败台账折叠。

边界事实：原始文本是唯一真相源，任何字段编辑最终都编译成行拼接，不得在 control 里另建一份 frontmatter 数据模型；一次 commit 要么整文件成功、要么整文件拒绝，绝不半写。

依赖方向：矩阵（`scripts/checklist/matrix.mjs`）给 control 的 entries：`src/contract/index.ts`、`src/yaml/index.ts`、`src/catalog/index.ts`、`src/catalog/ports.ts`、`src/resolve/index.ts`、`src/providers/index.ts`、`src/providers/fs/index.ts`；node 只准 `node:path`，不许 `node:fs`，不许 Cordis。I/O 一律经 `ControlFileSystem` 端口注入。

消费者方向：dsh/host 的 wire 与 ui-host 只读 `src/control/index.ts` 的公共面；dsh/client 与客户端主壳/发布 chunk 的运行期值只经浏览器安全窄子入口 `src/control/client-errors.ts`、`src/control/endpoint-operations.ts`、`src/control/http-client.ts`、`src/control/rpc-client.ts`、`src/control/surface.ts`、`src/control/diagnostic-text.ts`、`src/control/query.ts`、`src/control/model-entry.ts`（类型可继续经 `src/control/index.ts`），避免构建图经 barrel 拉起服务端模块；`src/index.ts` 兼容入口从 control 入口取既有导出名。control 反向不 import dsh、host 包或 UI。

内部 seam 不扩大公共面：`test/support/memory.ts` 的 `createInMemoryControlCore`（簇 N 迁出生产 bundle）、`src/control/writes.ts` 的纯计划函数、`src/control/compose.ts` 的块切分仍由 core 组装，测试直接 import 模块。

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵与 anchors）。
- `pnpm run typecheck`：单独检查跨域签名漂移。

## 关键符号与落点

| 落点 | 关键符号 / 事实 |
| --- | --- |
| `src/control/compose.ts` | `composeAgentDocument`、`assembleAgentDocument`。fence 内 frontmatter 与 body 都按原始字节成块；无 fence 的文档合成单 prose 块，字段编辑时才由 assemble 合成 fence（D14）。 |
| `src/control/core.ts` | `createControlCore`、`ControlCore`、`ControlDependencies`、`planDirtyEdits`、`createAgentDocPort`、`AgentDocPort`。票 11 的六成员（snapshot / compose / plan / commit / applyRegistryEdit / invalidate）加 `composeSession` / `chainReport` / `registryView` / `promptLineage`，以及 #255 的 token 读方法 `readState` / `readRegistryView` / `readPromptLineage`、读资源 `listAgents` / `listModels` / `listAliases` / `agentDetail` / `modelDetail` / `agentChunk` / `modelChunk` 与投影 `findings` / `assemblies` / `registryLayers`；`readControlInputs` 与 `snapshot()` / 读面共用同代读取（跳过 findings / assemblies 供 projection），`resolveObservations` 读时注入并在 chainReport / registryView 中共用一次解析（promptLineage 不读观测）；作用域解析与 registry 编辑都收在这里；scope 解析出的 `projectRoot` 是读面与写面唯一的项目根（子目录 cwd 先走查，目录不存在为 null：读面退用户全局、写面不落项目层）。`commit(plan, { cwd? })` 与 `applyRegistryEdit` 在任一成功写后调用内部同一 `invalidate()` 进入新代，再由 `computeWriteDigests` 做一次权威写后 registry 读取/重算并附加必填 `WriteReport.digests`（仅成功目标、按 resourceId 升序；`/commit` 用计划条目 `agentName` 映射成功行）；全失败/拒绝写不 invalidate、返回 `digests: []`；写后摘要失败显式抛错。#258：`compose` 与 `chainReport` / `composeSession` 的选项可带严格 `identity: { providerId, origin }`，按同代 `findAgentDefinition` 三元身份解析并抛 `ResourceNotFoundError`；旧路径仍按 `agentName` 解析（`UnknownAgentError`）。 |
| `src/control/endpoint.ts` | `createControlHandler`、`ControlHandler`、`EndpointUnavailableError`、`EndpointRead`（`{value, etag}`）、`EndpointStatePayload`、`EndpointCallOptions`、`ControlPreviewPort` / `ControlPreviewRequest`、`CommitEndpointResult`、`MAX_CWD_LENGTH`、`normalizeEndpointCwd`。双兼容 handler：宿主无关（只依赖 core 公共面、contract 类型与 `node:path`，不 import 宿主包）；`normalizeEndpointCwd` 是字符串 cwd 软边界的唯一实现并经公共入口导出，wire 的 `readCwdValue` 与宿主 strict codec 共用；`state` / `registryView` / `promptLineage` 返回内容清单令牌（`etag`，由 core 从同代投影派生，不做 revision），`invalidate` 只清 core 缓存、不推进任何令牌；`scanId` 只由旧 `invalidate` / `promptPreview` 与规范 `agentPromptPreview` 的预览响应回显；plan 拒绝与写报告保持数据，未知 agent / 未知资源与缺失 preview 分别是 control 域错误 / `EndpointUnavailableError`；读资源方法归一化 cwd 后委托 core；二十个 RPC 操作之外另有三个仅 REST 资源路由使用的严格身份读法 `agentDocument` / `agentChainReport` / `agentPromptPreview`（按 `providerId/origin/agentName` 解析并透传 `identity` 到 core / preview）；两个面共享同一实例与同一读面值。 |
| `src/control/endpoint-operations.ts` | 浏览器安全纯数据模块（零运行期 import / export-from）：`ENDPOINT_OPERATIONS` 是二十个 RPC 方法名、业务参数顺序 / 可选性 / 参数种类 / 参数 `typeSymbol`、`cancellation` 与结果 codec 键的单一来源；宿主 strict descriptor、客户端 `DESCRIPTORS` 与 `ENDPOINT_REMOTE_METHODS` 由它派生，codec 实例映射留在宿主 / 客户端各自层；REST exact / prefix 路由不从该表派生。 |
| `src/control/read-manifest.ts` | 内部纯模块（仅 core 与测试消费，不扩公共入口）：三读面字段分类与守恒守卫（`ManifestFieldClassificationError` 拒绝未分类字段）、提示词载荷在精确覆盖时由 entry ETag 代位、`observedAt` / `scanId` 等采集字段剔除；通过 catalog `contentTokenOf` 构造 `b3s:` 内容清单令牌。 |
| `src/control/read-resources.ts` | 浏览器安全纯模块：读资源 DTO（`AgentResource` / `ModelResource` / 集合与详情 payload / `ChunkPayload` / findings / assemblies / registry layers payload）、`agentResourceOf` / `modelResourceOf`（剔除正文并暴露服务端 `entryETag` + `chunks`）与 `composeControlSnapshot`（HTTP/RPC 适配器把读资源重组成旧 `ControlSnapshot`，不算摘要、不组装 entry）。 |
| `src/control/registry-relation.ts` | 内部共享关系核心（不扩公共入口）：同代输入索引、`DeclaredEntry`、`effectiveDisabledByOf` / `declaredGroupOf` 与唯一模型组 / 停用事实构建 `modelGroupStateOf`（模型行、组事实成员与提示词继承投影共用；声明字段取生效赢家或空间行声明，停用来源始终对生效赢家声明）、`modelRelationOf`（aliases / fanIn / reach）、`buildGroups` / 组事实、`layerFactsOf`（层可用性与原始诊断）与字符串比较器；由 `registry-view.ts` 与 `prompt-lineage.ts` 共用，不读 I/O、不缓存。 |
| `src/control/group-selection.ts` | 纯组态核心（经公共入口导出）：`normalizeSelectionRecord` / `resolveGroupSelection` / `unlinkSelectionEntry`；按 E + `GroupSelectionState` + 管理器默认模式 + `allIn` 求值 `configured` / 有效 `mode` / A / `staleActive` / `orphan` / 来源指针与机器诊断；缺失按默认、空 `custom` 归一 `none`、损坏 / `unlinked` 不回落默认、宿主不受 ALL IN 强制；无 I/O、无时钟、不缓存。 |
| `src/control/policy-managers.ts` | 管理归属与注册面（经公共入口导出）：`createPolicyManagers(genericManager, { allIn })` plain-object 服务（effect-scoped disposer、唯一 id、保留 `generic`、`onChange`、`apiVersion`）；`resolveResourceOwnership` / `resolveResourceOwnerships` 读时派生 `linked` / `unlinked`（管理器未注册 / 版本 / `manageConfig` / kind / scope / 注册表不可用）与宿主状态，冲突 owner / 重复资源键诊断拒绝；`createPolicyManagement` 路由按 contract 能力表前置校验（不探测方法、失败 / 未知如实回传、不回落）。 |
| `src/control/generic-policy-manager.ts` | 内置通用管理器（`createGenericPolicyManager` 与 `MODEL_GROUP_STATE_FILE_NAME` 经公共入口导出）：隐式默认模式 `all`、能力位 `manageConfig` / `atomicApply` / `unlink` 为真而 `revision` / `stream` 为假；动态层 v1 经 catalog `aliasRegistryLayers` 映射 `project-dsh` / `user-dsh`，层序首个声明组键的层整条胜出；读 / 写 / 显式删除 / 单条 unlink 均走注入 `ControlFileSystem` 与共享 `atomicWriteFile`，写不触碰 `registry.yaml`；损坏 / 只读 / 不可用层数据化拒绝且不改原文件。 |
| `src/control/group-state-file.ts` | 内部管理器文件形状：严格解析同层 `model-groups.yaml`（JSON 引号组键 + 单行 JSON 记录，支持任意组键；重复组键 / 畸形记录整层 corrupt，不半读）与单行保留的 upsert / delete 文本手术；不引 YAML 库。 |
| `src/control/registry-view.ts` | 纯关系投影核心：`projectRegistryView` 与唯一 DTO 形状（`RegistryView`、`RegistryViewQuery` / 回显、`RegistryRow` / `AliasRow` / `ModelRow`、`GroupFacts` / 成员 / 触发者、层关系、池、fan-in、reach、计数、空间 / 层可用性）；共享索引 / 组事实 / 层事实 / reach 来自 `registry-relation.ts`。层身份与行来源复用 contract 的 `AliasRegistrySourceRef` / `AliasRegistryLayerRef`，`layer` 排序按 `ALIAS_REGISTRY_SOURCE_ORDER` 索引（本域不维护 rank 表）；只消费同代输入与解析后的观测；组键用 catalog `modelGroupOf`，模型组 / 停用事实经 `registry-relation.ts` 的唯一构建（不内联重算组键、声明字段或停用来源），健康用 resolve `withAvailability` / `routeKey`，只读谓词用 `isReadOnlyModelEntry`；不读 I/O、不调用 catalog 合并、不缓存、不重跑阈值。 |
| `src/control/prompt-lineage.ts` | 纯提示词继承投影：`projectPromptLineage` 与唯一 DTO 形状（`PromptLineageView` / 模型 / 层 / 声明 / 写落点 / 层状态）。模型按名称 zh-CN 升序（并列 provider / model）；声明栈固定 `project-dsh` → `user-dsh` → `built-in`，行键 `source:modelName`；生效 facts 取合并快照，逐层声明取原始层投影；`sysPrompt` 只给配置原文；层状态五态 `not-scanned` / `missing` / `empty` / `declared` / `dropped`，诊断内嵌保留 `message` 兜底；写能力经 `modelLandingOf`，模型组 / 停用与关联事实经 `registry-relation.ts` 的共享构建；不调用装配 / 预览 / 观测、不读时钟、不缓存、不写盘。双面接线：`ControlHandler.promptLineage`、宿主 RPC strict descriptor / service、REST `GET /agent-atelier/prompt-lineage`，客户端经 `PromptLineagePort` 与 `ReadTokenPort.readPromptLineage` 消费。 |
| `src/control/health-observation.ts` | `HealthObservation` 三态、`ObservationRead` / `ObservationResolution` / `ObservationResolver`、`resolveInjectedObservation` / `resolveExplicitObservation` 与观测形状校验（`parseObservationRead` / `isChainObservations` 唯一实现；`parseObservationRead` 经公共入口值导出，宿主 `observation-reader` 复用、不保留本地副本）；`observation-read-failed` / `observation-invalid-shape` 受控错误码，不含异常文本；显式 `observations` / `now` 优先。 |
| `src/control/writes.ts` | `planDocumentEdits` 是纯函数（同输入同计划，逐编辑拒绝；条目携带 `agentName` 身份映射，计划不含摘要元数据）；`commitPlan` / `commitEntry` / `atomicWriteFile` 走目录内临时文件、rename、写后重读，返回逐文件结果行且不抛；`WriteReport.digests` 由 core 写后重算附加。 |
| `src/control/write-digests.ts` | 内部 seam（不扩公共入口）：post-write 摘要目标映射与权威读取/排序/形状校验、`WriteDigestError`；`commitDigestTargets` 按成功结果行索引映射计划条目的 `agentName`，`registryEditDigestTargets` 仅 `setSysPrompt` / `addModel` 产出 model 目标，`computeWriteDigests` 去重目标、按 resourceId 升序、chunks 按 slot 升序，目标缺失/读取异常/摘要残缺显式抛错；模型缺 `sysPrompt` 或空串返回 `entryETag: null, chunks: []`。 |
| `src/control/frontmatter-edit.ts` | `applyFrontmatterField` 一次只替换 / 插入 / 删除一条顶层键行及其缩进块；`serializeFrontmatterScalar` / `serializeFrontmatterArray` 只生成读器可读回的形状，空数组即删除。 |
| `src/control/registry-edit.ts` | `applyRegistryEdit` 先经 alias registry 解析生效模型定义再选层；`addModel` / `addAlias` 按走查后的 `projectRoot` 选层（`resolveProjectRoot` 不返回原始请求 cwd，目录不存在时无项目层、不建目录不写盘），既有条目经 `modelLandingOf` 判只读与落点（built-in / synthesized 条目只读）；写前用 `readRegistryLayer` 校验，坏层整体拒绝；返回单行结果（不自行失效/算摘要），写成功后的 `core.invalidate()` 与摘要附加归 core。 |
| `src/control/session.ts`、`src/control/session-agent.ts` | 会话启动形状（`SessionStartParameters`、`ComposedAgentSession`、`AgentChainReport` 含顶层 `healthObservation`）与 `ChainExhaustedError`、`chainInputOf`、`composeSessionOf`。chain 跑空是硬错误，message / report 原样透传。`ComposeSessionOptions` 可选严格 `identity: { providerId, origin }`（`ChainReportOptions` 继承；资源路由与预览透传用，未知三元身份抛 `ResourceNotFoundError`）。 |
| `src/control/summon.ts` | `planSummonStart`、`readSummonArguments`、`summonRestriction`、`isDefaultBridge`、`missingRequiredTools`。纯决策，不碰宿主；默认桥不加 persona、不覆盖父路由（D4）。缺 `agentOptions` 是降级（子 Agent 仍按父路由跑，附一条警告）；缺 `depthLimit` 而配了上限是**拒绝**——`planSummonStart` 抛错，不返回丢掉上限的计划（清单第 7 项）。 |
| `src/control/query.ts` | `evaluateAgentQuery`：列表筛选与排序的唯一解释者；层轴 `layerRankOf` 读 contract 的 `AGENT_SOURCE_RANK`（唯一 rank 表，本地不再维护），问题权重与稳定并列由它决定，视图与测试不得各写一份；浏览器安全窄子入口。 |
| `src/control/model-entry.ts` | `isReadOnlyModelEntry` 与 `modelLandingOf`：模型条目只读谓词与写落点解析（可写 `{ source, path }` 或 `read-only` 原因 `built-in` / `missing-path`）；写面、视图与提示词继承投影共用，浏览器安全窄子入口。 |
| `src/control/failures.ts` | `classify`、`createFailureRecorder`。请求终态失败记 `failures`，attempt 级只更新展示字段；rate-limit 按 `(session, turn, step)` 去重；不读时钟，`observations(now)` 用注入时刻。 |
| `src/control/resolve.ts` | `sessionChainContext`、`projectItemEffort`、`routeNotAllowed`。把文档与已读快照投影进纯链引擎，本身不重排、不改写失败。 |
| `src/control/client.ts` | `ControlClient` / `createMemoryControlClient` 是适配器的共同端口。内存适配器本身是测试装配，簇 N 起在 `test/support/memory.ts`（见「测试 seam」）；`plan` 与 `commit` 共用 `planDirtyEdits`，目标只由 `edits[].agentName` 决定，未知 agent 为拒绝数据，首参 `agentName` 是冻结签名的兼容位（忽略、待退役）；`commit` / `applyRegistryEdit` 以同一 scope 调 core，报告携带必填 `digests`（只透传不计算），写后摘要失败折为 `ControlClientError(500, 'internal')`；HTTP 适配器校验成功响应 `report.digests` 必填形状（缺失/乱序/残缺为 500 `internal`），客户端不计算摘要、不组装 entry。可选能力用交叉类型补：`src/control/preview.ts` 的 `PreviewCapableControlClient`、`src/control/registry-view-port.ts` 的 `RegistryViewPort` / `RegistryViewCapableControlClient`、`src/control/prompt-lineage-port.ts` 的 `PromptLineagePort` 与 `src/control/read-token-port.ts` 的 `ReadTokenPort` / `ReadTokenCapableControlClient`；三个适配器都实现 `registryView`、`promptLineage` 与令牌读，内存适配器直接委托 core 的 `readState` / `readRegistryView` / `readPromptLineage` 返回内容清单令牌，`promptPreview` 向注入读面传归一化 cwd（软非法值归一为 `undefined`），不扩冻结成员表。 |
| `src/control/rpc-client.ts` | `createRpcControlClient`、`AGENT_ATELIER_RPC_PACKAGE` / `AGENT_ATELIER_RPC_NAMESPACE` / `AGENT_ATELIER_RPC_SERVICE`、结构切片 `AgentAtelierRpcNamespace` / `AgentAtelierRpcRemote` / `RpcControlResult` / `RpcEndpointRead`（`{value, etag}`）。浏览器安全窄子入口，运行期零宿主包；由连接器传入 Client Remote 实例，按 `agent-atelier` 命名空间调二十个方法（含 `promptLineage` 与读资源方法），结果 / RemoteError / 取消折回 `ControlClientError` / `AbortError`，读面 `etag` 作为数据透传；`snapshot()` 并调读资源方法后经 `composeControlSnapshot` 组合；写方法结果校验必填 `WriteReport.digests`；`gateway/input-invalid` 与 `gateway/arguments-invalid` 同 `gateway/bad-request` 映射为 400 `invalid-request`。 |
| `src/control/prompt-lineage-port.ts` | 可选提示词继承读取端口 `PromptLineagePort`（`promptLineage(options?)` 返回 `PromptLineageView`）；经 `src/control/index.ts` type-only 导出，三个适配器都实现，不扩冻结 `ControlClient`。 |
| `src/control/read-token-port.ts` | `ReadTokenPort`、`ReadTokenOptions`、`ReadTokenResult`、`ReadTokenCapableControlClient`（全可选能力交集，不改名、不改成员）、`isReadTokenCapable`（入参 `unknown`、谓词 `ReadTokenPort`，只判定三方法的结构守卫）。`readSnapshot`（值改为 `/state` 的 `{cwd, scope}`）/ `readRegistryView` / `readPromptLineage` 三读面带不透明内容清单令牌；REST 适配器把 `ifNoneMatch` 以带引号 `If-None-Match` 发送并折 304 为 `not-modified`；RPC 适配器不条件请求、返回 fresh + token（由 `etag` 数据映射）；内存适配器直接返回 core 的内容令牌；令牌按精确字符串比较、无弱比较。 |
| `src/control/surface.ts` | `ControlSurface` / `ControlSurfaceDebug`、`CONTROL_SURFACE_QUERY_PARAM`、`parseControlSurfaceDebug` / `readControlSurfaceDebug` / `resolveControlSurfaceDebug`、`selectControlSurface` 与成本权重输入接缝；无用户可见切换设置，URL 调试口优先于连接器 config，RPC 不可用强制落 REST。 |
| `src/control/types.ts` | 域形状：composed document、edit、write plan / report、registry edit、snapshot / query。`WritePlanEntry` 携带 `agentName` 身份映射；`WriteReport` 必填 `results` + `digests`（条目类型 `WriteReportDigest` 在 `src/contract/digests.ts`），REST 资源写按 #228 不套 `WriteReport`（资源表示/写路由接线归 #259）。公共联合用显式命名基面 + 字面量判别字段（`RegistryEditBase` 及其变体、`DocumentEditBase` 及其变体、`WriteSuccess` / `WriteFailure`、`ControlFindingBase` 及其变体、`PlainDocumentFraming` / `FencedDocumentFraming`）；`addAlias` / `addModel` 的 `source` 用 contract 派生的 `AliasRegistryLayerSource`。不引入字符偏移或编辑器状态。 |

## 测试 seam

- `test/support/memory.ts`：内存适配器（`createInMemoryControlCore`），用 `Map<string, string>` 跑真实的 provider、registry 与写算法，不复制 merge / serialization。簇 N 把它迁出生产 bundle——它不是公共入口，也不该占领域落点表的位置。
- `test/control-*.test.ts` 与读面专测覆盖本域：`control-compose`（fence 与逐字节往返）、`control-core`（内存适配器上的完整读写）、`control-write-digests`（多 agent `/commit` 映射、空/缺席/重复、各 `RegistryEdit` 类别、`/plan` 无摘要、旧 REST 信封与 RPC descriptor/HTTP 适配器摘要校验）、`control-write-digest-failures`（写后摘要失败显式内部错误、部分失败只列成功者、只读成功目标/新代读取、代际隔离）、`control-write-digest-hash`（同代不重复哈希、只刷新受影响 registry、内容变化换代）、`control-frontmatter-edit`、`control-node-write`（临时文件 / rename）、`control-scope`（工作空间作用域与 registry 编辑；子目录 cwd 选层落盘、目录不存在 / 祖先 `.git` 无项目层、三读面 scope 与层事实一致）、`control-session`（链解析与 allowlist）、`control-failures`、`control-client`（内存 / HTTP / RPC 三适配器同一契约，含 promptLineage、`readSnapshot` 状态形状 / readPromptLineage 与 abort）、`control-assemblies`（snapshot 的装配投影）、`control-registry-view`（三空间两类别行 / 关系 / 组事实 / 查询 / 健康 / 只读与同代）、`control-prompt-lineage`（层状态 / 声明栈 / 赢家与覆盖 / 写落点 / 关联事实与关系投影同值同序 / 隔离与同代）、`control-rpc-surface`（选面、跨面同值内容令牌与带引号条件请求、Client Remote 贡献与宿主 descriptor 对齐、读资源方法、挂载失败关闭）、`read-manifest`（三面清单令牌、精确提示词代位、`observedAt` 剔除、未分类字段负向守卫）、`read-resources`（集合 / 详情 / chunk 纯派生与 304/404、无 ETag 资源、RPC 镜像与 304 仍重算清单）、`rest-action-resources`（规范 document / chain-report / prompt-previews / DELETE cache 路由矩阵、`/agents` 子资源方法与 `Allow`、缓存失效与令牌不变、旧 alias 等价、RPC 20 方法不变）。
- `test/health-observation.test.ts`：观测闭包注入 / 错误态 / warn 一次、共享形状 fixture 同时驱动 control `parseObservationRead` 与宿主 `createObservationResolver`（正常形状 / 缺失字段 / 坏 `observedAt` / 非法 route）、真 Context 下 summon 行读面挂载 / 卸载 / HMR、`/chain` 顶层 `healthObservation` 与 `/state` 形状回归。
- `test/host-wiring.test.ts`：wire 路由只做信封校验再调 control core，字段编辑与冲突 / 只读映射不另造规则。
- `test/endpoint-cwd-contract.test.ts`：cwd 四层表驱动契约（直接 handler / 内存、REST GET/POST、宿主 strict codec、RPC 客户端网关错误折回），并钉住 HTTP / RPC 的 `call.cwd ?? options.cwd` 优先级。
- `test/endpoint-seam.test.ts`：双兼容 handler 的内容清单令牌 / 软边界语义、寄存器 / 方法顺序与 strict descriptor 参数 codec、`RemoteError` 翻译、同一 handler 两个面同值读面值、带引号强 ETag 与精确 `If-None-Match` 304 / `*` / 列表 / 弱标签 200 回归（含读资源方法）。
- `test/control-rpc-surface.test.ts` 的 descriptor 对齐测试钉住共享元数据表派生、参数 `typeSymbol` 与长度；`scripts/checklist/matrix.mjs` 的浏览器窄入口运行期传递闭包守卫与 `self-test.mjs` 合成正负例钉住 `node:*` / 服务端禁止名单。
- `test/prompt-lineage-route.test.ts`：GET `/agent-atelier/prompt-lineage` 的只读围栏、严格查询（仅 `cwd`）、坏 cwd 软回退、非 GET 405、内容清单 ETag / 304 与成功写后变化、失败 / 拒绝写不变，以及不触达 preview / assembly / observation。
- `test/failures-wiring.test.ts`：两条宿主腿「先 delegate 再记录」与 attempt-only 的语义。
- `test/group-selection.test.ts`、`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`：组态 all/none/custom、失效项、孤儿、E===0、内置/合成/只读成员、损坏不回落、unlinked 旧状态、ALL IN；策略管理器注册生命周期 / 重复与保留 id / 版本 / 能力位 / 失败与未知 / 方法不探测 / 冲突 owner / 宿主写拒绝 / 服务接线；内置通用管理器任意组键持久化与读回、层序首声明胜出、重复组键损坏、只读/不可用层拒绝且不改文件、显式清理、unlink、不触碰 `registry.yaml`。

## 不做的事

- 不注册路线、不读请求体、不做 CSRF / origin 校验：HTTP 入口归 `src/dsh/host/wire.ts` 与 `src/dsh/host/ui-host.ts`，来源准入由宿主 WebServer 按路由 `auth` 负责，control 不做校验。
- 不定义 host 服务生命周期、不 import Cordis；control 只通过注入的 registries 与文件端口工作。
- 不解析整份 YAML、不持有独立 registry schema：行 / 标量规则归 yaml，schema 与层语义归 catalog。
- 不把 chain 解析、列表查询或写计划复制到 UI；所有视图消费 control 的投影或公共函数。
- 不在 control 读时钟、不缓存健康 / 关系投影、不写回 `available`；观测来源只能经 `ControlDependencies.resolveObservations` 注入，不在 projection 中调用 assemblies 或重复 catalog 合并。
- 不探测策略管理器方法、不把能力位缺失降级或回落本地副本 / 内置通用管理器；不把 `allIn` 当组态 mode、写面操作或读面持久字段；不在本票实现组选择读面字段（#264）或 REST/RPC 写面（#265）。

## 收口边界

- `src/control/` 已符合 ADR-0008 的目标布局，包抽象 3 不做额外模块搬迁；公共入口维持当前导出集合，未来新增或收窄必须先改矩阵与 self-test，禁止用深路径兼容。
- `test/support/memory.ts`、`src/control/compose.ts` 与 `src/control/writes.ts` 保持内部 seam：测试可以直接读取，生产跨包消费者只走公共入口。
- `FrontmatterField` 的唯一类型定义在 `src/contract/types.ts`；control 的 re-export 只是既有公共面的投影，不复制定义，也不为「去重」删除公共导出名。
- dsh/host 只负责 HTTP 信封、宿主生命周期与错误映射；本文所列编辑、查询和会话规则均归 control。

## 改动时同提交更新的文档

- [docs/control/README.md](../../docs/control/README.md)：职责、概念地图、不变量或公共入口变化时同步。
- [docs/README.md](../../docs/README.md)：能力域表、子入口清单或索引变化时同步。
- 对应 ADR（如 ADR-0005 / ADR-0007 / ADR-0010）与 `scripts/checklist/matrix.mjs`、`scripts/checklist/self-test.mjs`：行为边界或矩阵变化时同步。
