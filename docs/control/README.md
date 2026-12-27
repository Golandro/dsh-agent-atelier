# Control 写作核心

状态：**写实**（2026-12-27）。

面向维护者与实现者：读这一页知道一次编辑从 compose 到落盘经过哪里，以及哪些入口是公共契约、哪些只是内部 seam。落点清单、依赖方向与测试 seam 见 [src/control/AGENTS.md](../../src/control/AGENTS.md)。

## 职责

control 是写作核心域：把一份 agent 文档的原始字节组成编辑器可读的块（compose），把编辑计划成逐文件写入并原子落盘（plan / commit），并承载 frontmatter 与 `registry.yaml` 的行级编辑、列表查询求值、会话启动的模型链投影、服务端关系投影与提示词继承投影、读面内容清单令牌与资源读取投影、健康观测装饰、summon 启动决策与运行时失败台账折叠，以及资源管理归属原语、策略管理器注册/协议、内置通用管理器与模型提示词组态核心（#262）。它只回答「怎么读、怎么写、怎么解释快照与关系」，不注册 HTTP 路由，也不持有 UI 状态；组选择读面字段（#264）与 REST/RPC 写面（#265）不在本域已落地范围内。

## 概念地图

- **文档与写面**：组合文档（ComposedAgentDocument）、块（Block）、写入计划（WritePlan）——把原始字节成块、计划编辑并原子落盘的写作词汇。
- **写后摘要元数据**：写报告摘要（WriteReport.digests）——成功写目标的 `resourceId` / `entryETag` / 有序 `chunks`；写成功后经 `core.invalidate()` 与一次权威写后 registry 读取/重算得到，不是写路径自行散列落盘字节；`/plan` 不返回摘要元数据，REST 资源写按 #228 返回更新后的资源表示/状态、不套 `WriteReport`（新资源写路由与表示接线归 #259）。
- **会话启动**：组合会话（ComposedAgentSession）——一次会话启动的答案与链解析报告，是组装规划的唯一输入面。
- **关系投影**：模型关系投影（model relation projection）——由同代读面纯计算出的三空间两类别行、关系与健康装饰 DTO；查询、组折叠事实与可写性只在服务端求值一次。
- **提示词继承投影**：提示词继承投影（prompt lineage projection）、被覆盖声明（shadowed declaration）、可写落点（write landing）——按模型条目给出生效 facts、层继承栈（行键 `source:modelName`）、写落点与层状态 / 诊断的只读 DTO；`sysPrompt` 只给配置原文，不调用装配 / 预览 / 观测。与关系投影共享 `registry-relation.ts` 的索引、模型组 / 停用事实（行、组成员与继承投影同值）、层事实与 aliases / fanIn / reach 推导。
- **Endpoint 接缝与内容清单令牌**：双兼容 handler、内容清单令牌（清单令牌）——同一份宿主无关处理单元（当前二十个操作，含三读面与显式读资源方法）供 REST 与 Typert RPC 两个面调用，域规则仍只有一份；三读面 `/state`、`/registry-view`、`/prompt-lineage` 各自返回由同一投影派生的 `b3s:` 内容清单令牌，业务 / 展示字段入清单、提示词载荷由精确覆盖的 entry ETag 代位、仅传输 / 采集字段（`scanId` / `observedAt`）剔除；scope 与完整查询形状入清单，完整列表不分页；令牌按精确字符串比较、无弱比较，成功写只改变内容真正变化的读面，`/invalidate` 只清缓存不推进任何令牌。旧兼容写路由与 RPC 写方法返回的 `WriteReport` 必填 `digests`；旧 REST 写响应只保留既有 `{cwd, report}` / `{cwd, error, report}` 信封，不附带读面令牌或读面体；写后摘要失败经 500 `internal`（RPC `agent-atelier/internal`）显式返回，不带残缺摘要。
- **读面资源与投影**：读资源（read resource）、chunk 子资源（chunk subresource）、读面投影端点（read projection endpoint）——REST 集合 `/agents`、`/models`、`/aliases` 确定性顺序、剔除正文、不设 HTTP ETag/304；详情 `/agents/<provider>/<origin>/<name>`、`/models/<modelName>` 返回元数据 + `entryETag` + 有序 `chunks`（不含正文）；`.../chunks/<slot>` 为 `text/plain; charset=utf-8`、纯派生、强 `ETag` 与精确 `If-None-Match` 304 / 槽位不存在 404 / 旧或未知令牌 200；`/state` 缩为 `{cwd, scope}`，`scanId` 只留在 `/invalidate` 与 `/prompt-preview`；旧聚合字段由只读投影 `/findings`、`/assemblies`、`/registry-layers` 承接，不恢复进 `/state`。
- **控制客户端**：客户端控制端口——冻结的 `ControlClient` 加上可选能力端口（`PreviewCapableControlClient` / `RegistryViewPort` / `PromptLineagePort` / `ReadTokenPort`）；内存、HTTP 与 RPC 三个适配器实现同一端口，RPC 适配器浏览器安全地消费连接器传入的 Remote 实例，把结果折回 `ControlClientError` / `AbortError`；`ReadTokenPort` 保持三读面方法名与结果形状，但值改为不透明内容清单令牌，REST 用带引号的 `If-None-Match` 条件请求，RPC 透传 `etag` 数据字段；HTTP/RPC 的 `snapshot()` 从新读资源与投影端点在客户端组合 `ControlSnapshot`（不计算摘要、不组装 entry，快照 agent 不带正文；sysPrompt 取自 `prompt-lineage`，进度的 digest 元数据由服务端 `entryETag`/`chunks` 提供）。写适配器只透传服务端 `WriteReport.digests`（不计算摘要、不组装 entry）；HTTP 适配器校验成功响应的必填 digests 形状，写后摘要失败折为 500 `internal`。

## 心智模型与不变量

- **原始文本是唯一真相源**：任何字段编辑最终都编译成行拼接，不得在 control 里另建一份 frontmatter 数据模型。
- **整文件原子提交**：一次 commit 要么整文件成功、要么整文件拒绝，绝不半写；失败是 `WriteReport` 的行，不是抛出的异常。
- **写后摘要来自权威重读**：任一成功写后 `core.invalidate()` 进入新加载代际，再由一次权威写后 registry 读取/重算只为成功目标产出 `WriteReport.digests`（`agent:<name>` / `model:<name>`，`entryETag` 为 `b3s:…` 或模型无 `sysPrompt` 时的 `null`，`chunks` 按 slot 升序、`entryETag: null` 时为空，条目按 `resourceId` 升序）。`/commit` 计划条目携带 `agentName` 身份映射；`/registry` 仅 `setSysPrompt`/`addModel` 等影响提示词的编辑有条目，`deleteModel` 无墓碑、`setAvailable` 与别名编辑无条目，部分失败只列成功者；读取/重算失败显式内部错误，绝不返回 200 + 残缺摘要。写请求不新增客户端自算摘要；客户端只把 ETag 当不透明字符串。
- **纯计划与确定性**：`plan` 同输入同计划、逐编辑数据化拒绝；列表查询、链解析投影和失败记录不各写一份规则，列表层轴统一读 contract 的 `AGENT_SOURCE_RANK`，registry 层序统一读 `ALIAS_REGISTRY_SOURCE_ORDER` / `ALIAS_REGISTRY_LAYER_SOURCES`（不维护本地 rank 表）。
- **计划目标由编辑决定**：`ControlClient.plan` 与 `commit` 共享 `planDirtyEdits`，目标文档集合只由 `edits[].agentName` 决定，未知 agent 等拒绝作为 `WritePlan.rejections` 数据返回、绝不抛 404；首参 `agentName` 是冻结签名的兼容位（忽略、待退役）。
- **链耗尽与 summon 失败必须响**：链跑空是硬错误，message / report 原样透传；默认桥不加 persona、不覆盖父路由；缺 `depthLimit` 而配了上限是拒绝而非静默丢上限。
- **失败台账语义固定**：请求终态失败记 `failures`，attempt 级只更新展示字段；rate-limit 按 `(session, turn, step)` 去重；不读时钟，`observations(now)` 用注入时刻。
- **关系投影只在服务端算一次**：`registryView` 与 `snapshot` 共用同代输入读取 helper（避开 assemblies 投影），每请求现算不缓存、不重跑 catalog 合并；模型与别名的声明面 / 生效面、组折叠事实、池、fan-in / reach、层关系、计数与可用性全部来自同一代输入；模型行、组事实成员与提示词继承投影的 `declaredAvailable` / `declaredGroup` / `group` / `folded` / `effectiveDisabledBy` 来自 `registry-relation.ts` 的同一模型组 / 停用事实构建（`merged` 与组事实取生效赢家声明，`project` / `user` 行取本行声明；停用来源对照生效赢家声明与生效可用性），行与组成员构造不内联重算；浏览器只 type-only 消费 DTO，不在生产路径双读。
- **项目根单一来源**：scope、读面（`readState` / `snapshot` / `registryView` / `promptLineage` 与读资源）及 registry 写面共用 `resolveScope` 走查并核对存在的项目根；子目录 cwd 先解析到项目根再选层 / 落盘，目录不存在时 `projectRoot` 为 `null`，不扫描项目层也不在不存在路径建目录或写文件。
- **提示词继承只读配置事实**：`promptLineage` 经同一 `readControlInputs` 同代读取，不触发 assemblies / 观测、不读时钟、不缓存、不写盘；模型排序名称 zh-CN 升序、并列 provider / model，声明按 `project-dsh` → `user-dsh` → `built-in`；层状态为 `not-scanned` / `missing` / `empty` / `declared` / `dropped`（`root-unresolvable` 由 `scope` 表达，层事实与 `scope` 同源：项目根不可解析时 `project-dsh` 为 `not-scanned`），坏层不使其他层不可写；写落点与写面共用 `modelLandingOf`，被覆盖的更低层声明只读展示。读面经 `ControlHandler.promptLineage` 双面接线（REST GET `/agent-atelier/prompt-lineage` 只接受 `cwd`、RPC strict descriptor / service），客户端经 `PromptLineagePort` 与 `ReadTokenPort.readPromptLineage` 消费；系统提示词页与模型详情经 `RegistryViewProps.onPromptLineage`（`src/client/ui-core/prompt-lineage-request.ts`）消费该投影，不扩冻结 `ControlClient`。
- **内容清单守恒与精确条件**：清单按面显式分类每个响应字段（含嵌套对象与动态 record）；出现未分类字段即抛 `ManifestFieldClassificationError` 而不是漏进或漏出令牌。清单与响应由同一投影派生，完整列表不截断，`scope`、查询回显与全部业务 / 展示字段入清单；`observedAt` / `scanId` 等采集字段剔除；`sysPrompt` 在自身 digest 或同代入口 ETag 精确覆盖原文时由 entry ETag 代位，不能覆盖的原始声明文本仍入清单。HTTP 头的 `ETag` 是带引号的强验证器，`If-None-Match` 只接受单个精确匹配（`*`、列表、无引号与 `W/` 一律不匹配并回 200 新内容）；304 仍重算清单 / 投影，只省 body。chunk 每次从注册表当前内容派生，不依赖先拉详情或物化存储，GET 无副作用；v1 不提供 `DELETE chunks`。
- **读资源身份与剔除**：Agent 详情按 `providerId/origin/agentName` 三元身份解析，Model 详情按 modelName；集合 / 详情响应不携带 agent `body` 与 model `sysPrompt` 正文，`entryETag` / `chunks` 来自 catalog 读模型；读资源、集合与投影端点不设 HTTP `ETag` / 304，查询只接受 `cwd`（重复 / 未知 400），非 GET 405 带 `Allow`。
- **类型命名与层权威**：层来源类型由 contract 的 `ALIAS_REGISTRY_LAYER_SOURCES` / `ALIAS_REGISTRY_SOURCE_ORDER` 数据表派生；本域公共联合（`RegistryEdit`、`DocumentEdit`、`WriteResult`、`ControlFinding`、`DocumentFraming`、端点结果与读令牌结果）均为显式命名基面 + 字面量判别字段的判别联合，不再用匿名内联对象 / 联合充当公共类型，也不使用 TS `enum`。
- **健康观测三态门控**：`healthObservation` 与 `/chain` 共用 `ready` / `unavailable` / `error`；只有 `ready`（含空台账）才输出逐条目最终 `health`（先判 `available:false`→`disabled`，再复用 resolve 阈值），未就绪全部缺席且配置轴照常；失败带受控错误码、warn 一次、不变 503；不写回 `available`，summon 内部路径保持空台账 pre-R2 形状；观测形状解析器 `parseObservationRead` 从公共入口值导出，是 control 与宿主 `observation-reader` 共用的唯一实现（宿主不保留本地副本）。
- **不自造 HTTP 与 UI**：control 不注册路由、不做 CSRF / origin 校验，也不持有 UI 状态；这些分别归 dsh/host 与 client。
- **管理归属只派生不回落**：资源身份为 `{kind, key, scope}`，owner 标签随资源存储（不设第二份绑定表）；无标签的非宿主资源归隐式内置通用管理器，带引用但管理器未注册 / 版本不符 / 缺 `manageConfig` / 不覆盖 kind 或 scope / 注册表不可用时读时派生 `unlinked`，旧状态保留但不生效、写拒绝、不自动清理/迁移/重绑，也不回落内置通用管理器或本地副本；重复管理器 id 注册拒绝，同实例冲突 owner / 重复资源键以诊断拒绝且不择一；宿主资源永不归内置通用管理器、不进策略写路由。
- **策略管理器显式能力、不探测**：`policyManagers` 是 plain-object atelier 服务（effect-scoped 注册 + disposer、`onChange`、`apiVersion`），协议声明 `manageConfig`（硬门禁）/ `atomicApply` / `revision` / `unlink` / 可选 `stream` 与 `resources` / `scopes`；操作所需能力由 contract 只读表给出，缺能力在调用前数据化拒绝，不按方法是否存在推断、不静默降级、不回落；失败 / 未知如实回传，抛错折为 `failure`、非法结果形状折为 `unknown`。
- **组态缺失按管理器默认，损坏不静默回退**：组态逻辑记录为 `selection: { mode: 'all' | 'none' | 'custom', active }`（`active` 仅 `custom` 有意义，空 `custom` 归一 `none`）；缺失记录按当前管理器声明的默认模式解析并标 `configured: false`，显式记录标 `configured: true`；E 为同组键全部生效模型条目（含内置 / 合成 / 只读，不按 available / 健康过滤），A 按 E 顺序求值；失效名单项与孤儿记录以机器诊断暴露，损坏 / `unlinked` 不回落默认；层由管理器声明并按序首个声明组键的层整条胜出（内置通用管理器 v1 映射现有 `project-dsh` / `user-dsh`，不改 catalog 层来源模型）。
- **ALL IN 是内部逃生口**：`PolicyManagers.allIn` 仅服务构造配置 / 测试入口，开启时 `readGroupSelection` 强制 `activeMembers = E`，但不是组态 `mode`、不进写面、不改写或伪造持久组态，并保留状态诊断与持久 `mode` / `configured` 回显；宿主资源不受强制。

## 何时用 / 何时不用

- **何时用**：改动 agent 文档 compose / 编辑 / 提交、frontmatter 与 registry 行级编辑、列表查询求值、会话模型链投影、summon 启动决策或运行时失败记录时；改动资源管理归属、策略管理器注册/能力协议、内置通用管理器或模型提示词组态核心（`src/control/policy-managers.ts`、`generic-policy-manager.ts`、`group-selection.ts`、`group-state-file.ts`）时。
- **何时不用**：HTTP 信封、路由与宿主生命周期归 dsh/host；YAML 行 / 标量规则归 yaml；registry schema 与层语义归 catalog；链与健康度纯计算归 resolve；浏览器面板状态归 client。去哪找细节：公共子入口与内部 seam 见 [src/control/AGENTS.md](../../src/control/AGENTS.md)。

## 公共入口与链接

- `src/control/index.ts`：公共入口，re-export control core、session / summon / resolve 的纯决策、failure recorder、健康观测形状解析器 `parseObservationRead`、两种 client 适配器、query 求值器与全部域类型（含 `RegistryView`、`PromptLineageView` 等 DTO、可选能力端口 `RegistryViewPort` / `RegistryViewCapableControlClient` / `PromptLineagePort` 与 `ObservationResolver` 的 type-only 导出）。跨包读取可经此入口；浏览器主壳与发布 chunk 的运行期值只走下列浏览器安全窄子入口，避免构建图经 barrel 拉起服务端模块。
- `src/control/endpoint.ts`（经公共入口导出）：双兼容 handler `createControlHandler`、`normalizeEndpointCwd` 与 `EndpointUnavailableError` / `ControlHandler` / `EndpointCallOptions` / `EndpointRead`（`{ value, etag }`）/ `ControlPreviewPort` 等类型；宿主无关，只依赖 core 公共面、contract 类型与 `node:path`，不 import 宿主包。宿主 RPC 与 REST wrapper 共享同一 handler 实例与同一读面 token；当前二十个操作，含三读面与读资源方法；字符串 cwd 软规则只保留 `normalizeEndpointCwd` 一份实现，REST 的 `readCwdValue` 与宿主 strict codec 共用它。
- `src/control/endpoint-operations.ts`：浏览器安全窄模块（零运行期 import / export-from）。`ENDPOINT_OPERATIONS` 纯数据表是二十个 RPC 方法名、业务参数顺序 / 可选性 / 参数种类 / 参数 `typeSymbol`、`cancellation` 与结果 codec 键的单一来源；宿主 strict descriptor、客户端 `DESCRIPTORS` 与 `ENDPOINT_REMOTE_METHODS` 由它派生，codec 实例映射留在宿主 / 客户端各自层；REST exact / prefix 路由不从该表派生，也不建 endpoint ↔ path 映射表。
- `src/control/group-selection.ts`（经公共入口导出）：组态核心纯函数 `normalizeSelectionRecord` / `resolveGroupSelection` / `unlinkSelectionEntry`；有效模式、`configured`、E / A、失效项、孤儿、损坏、`unlinked` 与 ALL IN 求值，无 I/O。
- `src/control/policy-managers.ts`（经公共入口导出）：`createPolicyManagers` 注册服务、`resolveResourceOwnership` / `resolveResourceOwnerships` 归属派生与冲突诊断、`createPolicyManagement` 路由（含能力位前置校验、失败/未知如实回传、不回落）。
- `src/control/generic-policy-manager.ts` / `src/control/group-state-file.ts`（`createGenericPolicyManager` 与文件名常量经公共入口导出）：内置通用管理器与 `model-groups.yaml` 严格解析 / 单行手术；动态层 v1 复用 `aliasRegistryLayers` 映射现有层，写经共享 `atomicWriteFile`，不触碰模型条目文件。
- `src/control/read-resources.ts`（内部纯模块）：读资源 DTO（`AgentResource` / `ModelResource` / 集合与详情 payload / `ChunkPayload` / 三个投影 payload）与 `agentResourceOf` / `modelResourceOf` 映射、`composeControlSnapshot` 客户端聚合；浏览器安全，类型与纯函数不依赖 Node。
- `src/control/read-manifest.ts`（内部纯模块，仅 core 与测试消费）：三读面的字段分类表、守恒校验（`ManifestFieldClassificationError`）、提示词代位与 `b3s:` 内容清单令牌构造；只经 catalog 的 `contentTokenOf` 做 BLAKE3，不自行散列。
- `src/control/registry-view-port.ts`：可选关系投影读取端口的交叉类型定义（不单独作为包 exports 子入口，经公共入口 type-only 导出）；三个适配器都实现它，不扩冻结的 `ControlClient` 成员表。
- `src/control/prompt-lineage-port.ts`：可选提示词继承读取端口 `PromptLineagePort` 的交叉类型定义（不单独作为包 exports 子入口，经公共入口 type-only 导出）；三个适配器都实现它，不扩冻结的 `ControlClient` 成员表。
- `src/control/client-errors.ts`：窄子入口。wire 形状的错误类、写入报告到 HTTP 状态的映射、abort 判据与 mutation 标记头；浏览器安全。
- `src/control/query.ts`：窄子入口。列表查询求值器 `evaluateAgentQuery` 与层序读取 `layerRankOf`；只依赖 contract，浏览器安全。
- `src/control/model-entry.ts`：窄子入口。模型条目只读谓词 `isReadOnlyModelEntry` 与共享写落点解析 `modelLandingOf`（可写层文件 / 只读原因，写面与继承投影共用）；只依赖 contract 类型，浏览器安全。
- `src/control/http-client.ts`：窄子入口。`ControlClient` 的 HTTP 适配器，面向 `src/dsh/host/wire.ts` 的固定路由（含读资源与 GET `prompt-lineage`），把非 2xx body 映射成同一个 `ControlClientError`；实现 `PromptLineagePort` 与 `ReadTokenPort`，`ifNoneMatch` 按带引号 `If-None-Match` 发送并把 304 折成 `not-modified`；`snapshot()` 并读新读资源 / 投影后组合 `ControlSnapshot`；`registryViewQueryParams` 的键集由 `RegistryViewQuery` 类型约束。
- `src/control/rpc-client.ts`：窄子入口。`ControlClient` 的 RPC 适配器（浏览器安全，运行期零宿主包），按 `ctx.get('remote')` 传入的 Remote 实例读取 `agent-atelier` 命名空间（二十个方法，含三读面与读资源），结果 / 失败 / 取消折回与 HTTP 相同的语义，读面 `etag` 作为数据透传；`snapshot()` 并调读资源方法后在客户端组合 `ControlSnapshot`；`gateway/input-invalid` 与 `gateway/arguments-invalid` 同 `gateway/bad-request` 映射为 400 `invalid-request`。
- `src/control/read-token-port.ts`：可选读面令牌端口 `ReadTokenPort` / `ReadTokenResult` / `ReadTokenOptions` 与全可选能力交集 `ReadTokenCapableControlClient`；方法名保持 `readSnapshot` / `readRegistryView` / `readPromptLineage`，`readSnapshot` 值改为 `/state` 的 `{cwd, scope}` 形状，token 是不透明内容清单令牌，三适配器都实现。结构守卫 `isReadTokenCapable` 只判定 `ReadTokenPort` 能力（入参 `unknown`、谓词 `ReadTokenPort`，仅检查这三个方法为函数），与全能力交集类型区分开。
- `src/control/surface.ts`：纯选面函数 `selectControlSurface`、调试口解析 `parseControlSurfaceDebug` / `readControlSurfaceDebug` / `resolveControlSurfaceDebug` 与 `CONTROL_SURFACE_QUERY_PARAM`；无用户可见切换设置，权重输入留作后续信号源接缝。
- `src/control/diagnostic-text.ts`：窄子入口。渲染侧诊断文案翻译（`diagnosticText` / `scopeNoticeText`），两翼共用；只依赖 contract 形状。
- 链接：[control 开发说明](../../src/control/AGENTS.md)、[ADR-0005 文本手术](../adr/0005-text-surgery-serialization.md)、[ADR-0007 工作空间软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0010 诊断 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0015 BLAKE3 提示词摘要与读面内容清单令牌](../adr/0015-blake3-prompt-digest.md)、[读面基准与证据](../agents/read-verification.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
