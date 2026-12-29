# 0013 — Endpoint 接缝：RPC 主面与 Typert 之上的零抽象

状态：**2026-12-21 落定**（来源：map [#197](https://github.com/Golandro/dsh-agent-atelier/issues/197)；研究记录 [2026-12-21-endpoint-seam-typert-rpc.md](../research/2026-12-21-endpoint-seam-typert-rpc.md)）。本文修订 [ADR-0004](0004-runtime-cordis-service-base.md) 的宿主翼运行期边界（见该 ADR 的 #197 修订）；只记决策摘要与指针，符号真相在 `src/`。

**修订（#310 / W4-终态收口）**：汇总 #295 / #296 / #297 的 W4 契约收口，不改 RPC 主面与 Typert 之上零抽象的决定：

- RPC 仍为 33 方法，方法名、参数表、信封与 REST 路由均不变；`ControlHandler` 保持薄门面（取消守卫、cwd 归一、方法级委托与传输中立结果映射），不新增领域规则，不拆 `endpoint.ts` / `core.ts`，不在 Typert 之上叠新抽象层。
- 组端口 `GroupSelectionPort` / `GroupAvailabilityPort` 与 `onFrame` 选项留在 browser-safe `src/control/client-contract/`；模型组领域请求 / 计划 / 报告 / apply 结果 DTO 来自 `src/control/model-group/group-operation.ts` / `group-write-contract.ts` 纯类型模块（仅经矩阵 `typeEntries` 纯类型引用）；`GroupSelectionAcceptedFrame` / `CommittedFrame` / `StateFrame` / `StreamFrame` 与共享定序常量归浏览器安全 `src/control/client-contract/group-selection-frames.ts`，帧由传输 adapter 组装，内核与 core 不生成帧。
- 组写顺序仍由 `core.ts` 经唯一 `WriteKernel` 实例的同一写锁编排（入口保守失效 → abort → 同代读取与组计划 → stale / plan-rejected / unchanged 数据返回 → 管理器调用 → 按目标路径级联失效 → 仅真实成功一次权威写后读取）；领域校验 / 计划 / 拒绝 / 独立 `wbase:v1:` 读集 base / 管理器结果解释 / 报告收口 `src/control/model-group/` 公共入口，单写锁归写内核，不留第二把锁。
- `ControlClient` 冻结 7 成员、`ControlClientWithCapabilities` 十端口、`package.json` exports 与 `src/index.ts` 不变；不恢复八个 `*CapableControlClient` 转发别名；三适配器行为与 RPC / REST 契约无回归。

**修订（#305 / #291）**：按 map #291 的 W2 裁决薄化三传输适配器并隔离 legacy 兼容外层（连同 #304 已落地的 31→33 严格身份方法与共享结果校验器）：

- **共享纯模块收敛进 browser-safe `client-contract`**：新增 `call-scope.ts`（调用级 cwd 优先级 `call.cwd` > 构造默认 > 组请求 cwd；软边界归一只留 `control/endpoint.ts` 的 `normalizeEndpointCwd`，内存仍在 core 边界归一）、`group-selection-client.ts`（请求元数据提取、错误→终态结果、流式 accepted / committed / state 帧组装与组选 / 组可用性报告形状判定）与 `resource-write-port.ts` 的 `resourceWriteOutcomeOf`；`client-errors.ts` 收敛适配器中立的 `writeInternalError` / `resourceWriteError`（保留 `composeError`）。复用 #304 的 `result-validation.ts` 不另建第二校验器。
- **传输适配器只管传输**：HTTP 适配器保留 base URL、路径段编码、HTTP 方法、marker / content-type 头、cwd 查询 / body 放置、ETag 引号与 304 折叠、HTTP 状态 / body 错误映射与资源写状态响应；RPC 适配器保留命名空间解析与 503 缺失挂载、结果信封校验、RemoteError 翻译、流帧迭代与取消。内存适配器留在父层 `control/client.ts`。
- **legacy 兼容外层隔离**：冻结 `ControlClient` 的七个成员（`snapshot` / `compose` / `chainReport` / `plan` / `commit` / `applyRegistryEdit` / `invalidate`）在 HTTP / RPC 适配器上各自收进显式外层兼容模块 `http-legacy.ts` / `rpc-legacy.ts`；legacy 路由、响应与错误映射不变，新能力路径不调用 legacy 成员，不建跨传输 legacy 抽象或新兼容子层；`ControlClient` / `ControlClientOptions` 留在 `call-contract.ts`，`ControlClientWithCapabilities` 留在 `capabilities.ts`。
- **legacy 快照组合隔离**：`composeControlSnapshot` 与 `SnapshotReadInput` 从 `read-resources.ts` 迁入 browser-safe `legacy-snapshot.ts`，只准 HTTP / RPC legacy `snapshot()` 与 legacy 快照兼容测试导入，`read-resources.ts` 只留当前读资源 DTO 与纯投影；`ControlSnapshot` / `SnapshotAgent` 类型仍在 `read-contract.ts`。矩阵与 self-test 新增导入隔离守卫。
- **不改范围**：不拆 `endpoint.ts` / `core.ts`，不做 W3 写内核与写后表示重构；不新增请求 DSL、拦截器框架、跨传输 legacy 抽象、兼容子层、包 export 或 Cordis 服务键。

**修订（#306 / W3-1）**：统一写内核抽入 `src/control/write-kernel/` 子包（每 core 一个 `WriteKernel`），legacy / 资源 / 组选择 / 组可用性写共享同一 Promise 链写锁与写域失效原语；legacy 响应投影隔离到父层 `legacy-writes.ts`。RPC 主面、`ControlHandler` 方法集、旧 `/plan` `/commit` `/registry` 与旧 RPC 写方法名称 / 信封 / 响应形状不变；不新增 package export。

**修订（#293 / W3-2）**：按 #293 方案 B，RPC `applyAgentWrite` / `applyModelWrite` / `applyAliasWrite` 在既有 `{ cwd, report }` 上平铺附加薄 `resource`（agent 恒有；model / alias 非 DELETE 成功必有、DELETE 缺席）；`agent-atelier` 命名空间仍为 33 方法，方法名与参数表不变，旧 20 方法结果与 REST 路由不变。REST 与 RPC 只序列化同一 handler 结果，wire 删除 `representationOf` 二次补读；表示与 `WriteReport.digests` 来自写后同一次权威读取（`src/control/resource-projection.ts` 薄投影，不读正文、不 compose、不走详情 / 列表），写后读取 / 摘要 / 投影失败为 500 `internal` / `agent-atelier/internal` 且无 report / resource。宿主 strict result codec 校验 `resource` 形状与方法级存在规则；`ResourceWriteOutcome` 收紧为 200/201 必带 resource、204 无 resource 且 `unchanged=false` 的判别联合。维护者前提不变：当前 Typert 通道，下一主要版本方向 RPC 优先 + remote.mux 优先，本票不迁移通道，不新增 package export。

**修订（#285 / W1-4）**：读面同构定义、chunk 两面分工与模型详情内容清单令牌落地，并关闭 map #271 遗留 Fog「RPC 与 REST 读面同构」。

- **读面同构**：同一领域读模型经共享 handler / 领域投影在 REST 与 RPC 两面提供时，资源身份、字段名、字段语义、排序、空值 / 缺席规则、错误码与 `cwd` 软边界保持一致；RPC 以单一 `agent-atelier` 命名空间的具名方法与结构化结果承载，REST 以资源路径、HTTP 方法 / 状态码与传输适配承载（如 `text/plain`、带引号强 ETag、条件请求 304，以及用 REST header 表达 RPC `{ value, etag }` 的等价值）。两面不互相派生路由或方法名、不建 endpoint ↔ path 映射表；结构化读结果（集合 / 详情 / chunks 数组）在 REST JSON body 与 RPC result 中字段级同构；RPC 的 `compose` 返回 `{ cwd, document }`，REST `POST /compose` 同语义，旧动作 alias 保留既有兼容窗口。
- **读资源与 chunk 分面**：不新增 `GET .../document` 端点和 RPC `agentDocument`；agent 父详情保持自包含（元数据、`diagnostics`、`entryETag` / `chunks` 摘要索引仅 `slot` + `etag`、`framing`、`blocks`），不重复携带槽位正文；旧 `POST /compose` 与 RPC `compose` 继续是兼容 alias 并共用领域实现。REST 只保留单槽 `GET .../agents/<provider>/<origin>/<name>/chunks/<slot>` 与模型槽位路由（`text/plain; charset=utf-8`、带引号强 `b3s:` ETag、精确 `If-None-Match` 304、`Cache-Control: no-store`、未知令牌 200、不存在 404），移除集合式 `GET .../chunks` 裸数组路由；RPC 保留 `agentChunk` / `agentChunks` / `modelChunk` / `modelChunks`（31 个 RPC 方法不增删），条件判断由调用方基于返回的 etag / token 数据自行实现。所有 chunk 路径继续共用 v1 单槽校验。
- **模型详情内容清单令牌**：模型详情新增内容清单令牌（catalog `contentTokenOf` + 显式字段分类，`entryETag` / `chunks` 作为 catalog 摘要归属的服务器数据显式入清单）；REST 以带引号强 `ETag` 头承载并支持精确 `If-None-Match` 304（304 仍重算清单，仅省略 body），RPC 以 `{ value, etag }` 数据承载、不新增条件参数。Agent 父详情仍无 HTTP ETag / 304；集合列表 / chunks 数组 / `chain-report` / `prompt-previews` 仍无 HTTP ETag；`/state` / `/registry-view` / `/prompt-lineage` 三读面令牌不变；软 `cwd`、400 / 404 / 405 / `Allow` 与信封语义不变。预览继续走有副作用的物化 / 装配面（`prompt-previews` / 旧 `/prompt-preview`），不并入纯读资源、不作文档端点或缓存单位。

**修订（#304）**：RPC 命名空间在共享纯数据表 `ENDPOINT_OPERATIONS` 追加两个严格身份具名方法 `agentChainReport` / `agentPromptPreview`（31 → 33，参数 `providerId` / `origin` / `agentName` / `cwd`、`cancellation: true`）；宿主 strict descriptor / strict result codec / service 薄方法与客户端 contribution 全部由同一张表派生。RPC 适配器的 `readAgentChainReport` / `readAgentPromptPreview` 改调新严格方法并透传三元身份，旧 `chain` / `promptPreview` 仅留给冻结 `ControlClient` 兼容；REST 规范路由、状态语义与路径不变。严格三元身份查找与统一 `ResourceNotFoundError` 文案收敛到 `control/document` 的单一 helper（detail / chunks / 链解析 / 资源写读集 / 预览共用），内存预览改为最小身份断言并保持预取消 → 503 → 404 → 注入桩顺序；browser-safe `client-contract/result-validation.ts` 成为 HTTP 成功响应与宿主 strict result codec 的共同字段清单与字段路径错误来源，传输语义（ETag / 304 / RPC 信封）留在各适配器。

**修订（#302 / #288）**：客户端调用合同类型与冻结端口 `ControlClient` / `ControlClientOptions` 迁入 browser-safe 纯类型叶子 `src/control/client-contract/call-contract.ts`；旧聚合 types 模块 按领域归还到 `read-contract` / `query` / `write-contract` / `registry-edit-contract` / `group-operation` / `group-write-contract` / `document` 并整体删除、不留转发壳；`src/control/index.ts` 与 `src/index.ts` 保持既有导出名。control 源码运行期 + 纯类型导入图零强连通分量、调用合同叶子出边只指领域类型模块（零运行期导入 / 导出）且只有端口 / 三适配器 / 聚合入口可导入合同与端口，由 `scripts/checklist/matrix.mjs` 与 `scripts/checklist/self-test.mjs` 强制；`ControlClient` 7 成员、RPC / REST 方法与读面语义不变。

**修订（#209）**：REST 固定路由清单由九条增至十条——新增只读 `GET /agent-atelier/prompt-lineage`，作为第 10 个 `ControlHandler` 操作 `promptLineage` 与 RPC 双面暴露；RPC 主面、两面入口形状不同与不互相派生的决定不变。

**修订（#212）**：RPC 方法名与业务参数元数据（顺序、可选性、参数种类、参数 `typeSymbol`）、`cancellation` 与结果 codec 键收敛到浏览器安全的纯数据表，宿主 strict descriptor 与客户端手写 contribution 由同一张表派生；REST exact 路由与显式只读围栏仍由 `wire.ts` 本地声明（#258 起扩展为按具体路径 / 子资源的信封策略）、不从 RPC 派生，也不建跨面 endpoint ↔ path 映射表；`ControlHandler`、宿主 service 薄方法与三适配器保留显式实现，「零抽象」不变。

**修订（#254 / [ADR-0015](0015-blake3-prompt-digest.md)）**：读面令牌由 revision 弱验证器改为内容清单令牌（`b3s:` + base64url(BLAKE3(规范 JSON 清单))），三读面保留，registry query 列表/详情不设 HTTP ETag，资源读取与 304 语义按 ADR-0015；RPC 主面、零抽象、两面入口形状不同与不互相派生的决定不变。

**修订（#258 / [ADR-0015](0015-blake3-prompt-digest.md) §6）**：读/派生动作路由资源化（`agents/<provider>/<origin>/<name>/document`、`.../chain-report`、`.../prompt-previews`、`DELETE /agent-atelier/cache`）并保留旧路由为兼容 alias；RPC 仍为单一 `agent-atelier` 命名空间与现有 20 个方法名（不增删改、不按 REST 路径派生、不建映射表），结果 `etag` 仍只作数据；零抽象与 REST 薄包装决定不变。

**修订（#265）**：组选择写面按显式具名方法追加两个 RPC 方法（`planGroupSelection` / `applyGroupSelection`，后者为 strict stream descriptor，可选 `mode: 'stream'` 发送 `accepted → committed → state` 帧，一元 await 仍返回终态）；REST 独立增加 `PATCH /agent-atelier/model-groups/selection` 与 `POST /agent-atelier/model-groups/selection/plan`（只接受一元终态，不建 SSE/NDJSON），不按 RPC 方法派生路径、不要求跨面同 token；客户端以可选 `GroupSelectionPort` 交叉类型实现，不扩冻结 `ControlClient` 成员表；零抽象与两面入口形状不同不变。
**修订（#261）**：REST 新增单实体资源写面 `PATCH /agent-atelier/agents/<provider>/<origin>/<name>`、`PATCH/POST/DELETE /agent-atelier/models/<modelName>`、`PATCH/POST/DELETE /agent-atelier/aliases/<alias>`，以及按 #228 例外仅按 #252 资源语义另立的只读写计划资源 `POST .../write-plans`（返回 `WritePlan` 本体，不包 `{cwd, plan}` 动作信封）；RPC 单一 `agent-atelier` 命名空间在保留旧 20 个方法名与结果的前提下追加 6 个资源写方法 `planAgentWrite` / `applyAgentWrite` / `planModelWrite` / `applyModelWrite` / `planAliasWrite` / `applyAliasWrite`（同名表派生两端的 descriptor / remote，不建跨面映射表）；两面对应同一 plan/apply handler，错误语义对齐（信封 `invalid-request`、计划拒绝 `edit-rejected`、`stale-plan`、写阶段完整 report）；不引入条件写、零抽象与两面入口形状不同的决定不变。

## 背景

**修订（#276 / #277 / #278 / #279）**：读资源 `.../document` 删除，改为父详情（含 `framing` / `blocks` 与轻量 `diagnostics`）与 `GET .../agents/<provider>/<origin>/<name>/chunks`、`GET .../models/<modelName>/chunks`（裸 JSON 数组、无 HTTP ETag/304）；RPC 追加具名 `agentChunks` / `modelChunks`（共 31 方法，保留单项 chunk 与旧方法）；`DELETE /agent-atelier/cache` 改为按软边界 `cwd` 作用域失效，RPC `invalidate` 接受可选 `cwd`，旧 `POST /invalidate` 保持全清；`RegistryView` 附带 `agentIdentities`，客户端按需读取与视图激活模型运行且 UI 运行时零 `ControlSnapshot` / `snapshot()` 调用（冻结端口与适配器兼容实现保留）。RPC 主面、零抽象、两面入口形状不同且不互相派生的决定不变。

- 本仓要把「写与同步」从 exact HTTP 路由迁到宿主托管的 RPC，必须先回答树外 bundle 能不能挂上 Typert。宿主侧事实已核对：浏览器翼必然有 `ctx.remote`；树外可以手写 strict contribution（zod 非必需，客户端只查 `mode` 与 `result.decode`）；`readBinding` 只比 `service` / `serviceKey` / `namespace` 三项，strict 路径不需要原型 marker。
- 生成器绑死 DSH 式工作区（要求祖先目录同时有 `tsconfig.host.json` 与 `packages/`），树外单包用不了；树内四处先例全是生成产物，手写先例只在测试里。
- 现有 REST 面是九条 exact 路由（`src/dsh/host/wire.ts`），只做信封校验再调 control core；`ControlClient`（`src/control/client-contract/call-contract.ts`，由 #302 从 `src/control/client.ts` 迁入）是冻结端口，内存与 HTTP 两适配器实现它。

## 决策

### 1. RPC 是主面，REST 是同一 handler 的薄包装

服务端在 Typert 接口上实现**双兼容 handler**：一个 handler 对象既被 typert 注册为 RPC 方法，也被 REST wrapper 调用。**不在 Typert 之上新增自己的抽象层**——不建 seam 层，不建自己的描述符或错误类型。

handler 本身**宿主无关**（落 control 域，不 import 宿主包）；**factory 在连接器**（`dsh` 域，宿主绑定）——它把 handler 装成 Typert 形状（strict descriptor、手写 binding、失败翻译成 `RemoteError`），并同时供 REST wrapper 复用。factory 只能在连接器实现，因此必须足够抽象：两个面共享同一份处理，域规则仍只有 control 一份。「零抽象」指不在 Typert 之上再叠一层自己的契约层，不是不要 factory。

### 2. 两个面的入口形状不同，不互相派生

RPC endpoint 恰好两段 `<namespace>/<method>`（过程入口）；REST 保留九条 exact 路由 `/agent-atelier/*`（资源入口）。两者不 1:1 映射，也不从 descriptor 派生路由，共享的只有 handler。

### 3. 失败沿用 Typert 的形状

失败在 **RPC 边界**（连接器）表达为 `RemoteError`；handler 自身保持宿主无关的域失败形状（拒绝与报告是数据，硬失败是 control 的域错误），由 factory 翻译。该类文档写明「Discrimination is always by `code`, never by instanceof」，宿主 gateway 只读 `code` / `message` / `details` 把它原样送上 wire（`.vendor/deepseek-harness/packages/typert/protocol/src/remote-error.ts`、`.vendor/deepseek-harness/packages/api/gateway/src/index.ts`）。REST wrapper 沿用既有状态映射，RPC 面不做二次包装。

### 4. 锁包不锁服务

可以静态 import `@deepseek-ai/dsh-typert-protocol`（只发生在连接器），但**服务一律按可选读取**——宿主侧 `ctx.get('typert')`、浏览器侧 `ctx.get('remote')`；宿主自己就有「用 `ctx.get` 读、不写进 `inject`」的先例（`.vendor/deepseek-harness/packages/client/ui-entry-customization/src/client/index.ts`）。服务缺席时 REST 面照常工作，RPC 面缺席并降级。

### 5. 待遇由方法形参决定

endpoint 在宿主那里享受什么待遇，取决于方法签名声明了哪些便于 C/S 决策的形参。第一刀只声明具名业务参数、`cwd`（软边界）与末位 `signal`；不声明流控与条件请求形参，因此不获得对应待遇。不支持流控就没有 REST 对价节点，记为实现缺陷。

### 6. RPC 可移植性优先

实现只管实现 RPC 方法，不假设承载（JSON-RPC over HTTP 或 WebSocket）；不为 REST 扭曲接缝形状。

## Considered Options

- **在 core 之上新增 seam 层**（两面的统一契约层）：能让「两面投影同一份契约」在代码里成立，但与「在 Typert 接口基础上零抽象」直接冲突；否决。
- **RPC 注册复用 `dispatchControlRequest`**：会把 HTTP 专属语义（GET/POST、marker 头、状态码映射、只读路由集合）带进 RPC 面，而 RPC 的失败是返回值、取消走末位 signal，两套信封塞进一个函数会互相污染；否决。
- **从 descriptor 派生 REST 路由**：会把冻结的九条 exact 路由变成派生结果，并要求额外维护一张 endpoint ↔ path 映射表；否决。
- **手搓结构等价的远端错误**（不 import protocol）：机制上可行（判定是结构性的），但那是在本仓硬造宿主类的等价物；按「不造旁路」否决。
- **「不得假设宿主有受管 RPC 通道」**：这个说法不准确——大家都是 JSON-RPC，承载在 HTTP 或 WebSocket；真正的约束是「只管实现 RPC 方法，待遇由形参决定」。

## Consequences

- handler 落 control（宿主无关，矩阵不变）；factory 与两个面的投影落 `src/dsh/host/`（宿主绑定）：protocol 根入口运行期 import cordis（`.vendor/deepseek-harness/packages/typert/protocol/src/index.ts`），而 control 的依赖矩阵禁 cordis 与宿主包。
- `@deepseek-ai/dsh-typert-protocol` 从 `devDependencies` 升 `peerDependencies`；宿主翼因此需要 ADR-0004 的第二个运行期例外，矩阵与 self-test 先于代码改。
- 客户端连接器恢复一个窄 `get` 面（#154 曾移除），用 `ctx.get('remote')` 探测，不写进 `inject`。
- 写面 endpoint 清单归 #177，读面投影 DTO 归 #179；本接缝不定义它们。
