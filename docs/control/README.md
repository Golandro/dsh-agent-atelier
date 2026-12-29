# Control 写作核心

状态：**写实**（2026-12-30）。

面向维护者与实现者：读这一页知道一次编辑从 compose 到落盘经过哪里、五个二级子包各自负责什么、根目录为什么只保留 18 个责任文件，以及哪些入口是公共契约、哪些只是内部 seam。逐文件落点、依赖方向与测试分层见 [src/control/AGENTS.md](../../src/control/AGENTS.md)。

## 职责

control 是写作核心域：把一份 agent 文档的原始字节组成编辑器可读的块（compose），把编辑计划成逐文件写入并原子落盘（plan / commit），经统一写内核（每 core 一个 `WriteKernel`、三类资源 adapter、读集 base、唯一写锁与写域失效原语）承载 agent 文档 / 模型条目 / 别名三类单实体资源写，并经模型组与策略管理子包承载模型提示词组态、组选择读面与组选择 / 组可用性写面；同时负责 frontmatter 与 `registry.yaml` 行级编辑、列表查询求值、会话启动的模型链投影、服务端关系投影与提示词继承投影、读面内容清单令牌与资源读取投影、健康观测装饰、summon 启动决策与运行时失败台账折叠。它只回答「怎么读、怎么写、怎么解释快照与关系」，不注册 HTTP 路由，也不持有 UI 状态。

## 二级子包

`src/control/client-contract/`（矩阵层 `control/client-contract`，`browserSafe: true`）承载浏览器运行期闭包可达的客户端模块：十个可选能力端口与规范守卫、唯一全能力聚合 `ControlClientWithCapabilities`、调用合同纯类型叶子 `call-contract`、共享读契约 `read-contract`、读资源 DTO 与纯投影 `read-resources`、共享结果校验器 `result-validation`、适配器共享纯 helper（`call-scope` / `group-selection-client` / `resource-write-port` 结果拼装 / `client-errors` 错误归一）、HTTP / RPC 适配器与其显式外层 legacy 兼容面（`http-legacy` / `rpc-legacy`）、独立 legacy 快照模块 `legacy-snapshot`、传输流帧 DTO 与定序常量 `group-selection-frames`、端点操作元数据 `endpoint-operations`、选面与查询求值（`surface` / `query` / `diagnostic-text`）。公共入口 `src/control/client-contract/index.ts` 聚合运行期值与类型，不得 import / re-export 顶层 `src/control/index.ts`；浏览器层只经矩阵授权的精确窄入口消费规范守卫与共享 helper，不把子包 barrel 拉进构建图。

`src/control/document/`（矩阵层 `control/document`，非 `browserSafe`）是文档内容深模块：唯一块切分实现 `composeAgentDocument` / `assembleAgentDocument`、文档内容与编辑类型 `DocumentEdit` 族与 `AgentDetailPayload`、`composeStoredAgentDocument`、同源详情读取 `readAgentDetail`、严格三元身份查找与统一未找到文案 helper、v1 单槽 chunk helper、以及 #306 迁入的 frontmatter 行拼接编译器（`frontmatter-edit.ts`）。公共入口 `src/control/document/index.ts` 运行期只依赖 `catalog/index.ts`、contract 的槽位常量与 browser-safe `client-errors.ts`，不运行期引父 `control`；契约叶子只对其 `types.ts` 作纯类型引用。

`src/control/write-kernel/`（矩阵层 `control/write-kernel`，非 `browserSafe`）是服务端统一写内核（#306 / #307）：公共入口 `src/control/write-kernel/index.ts` 只暴露每 core 一个的 `createWriteKernel` / `WriteKernel` 门面（`planResource` / `applyResource`、`commitPrepared`、`applyRegistryResourceEdit`、`runExclusive`、`invalidateScope` / `invalidateWriteScope` / `invalidateAll`、`planRegistryMembers`、`commitPlannedFiles`）、共享 helper（`writeBaseOf` / `WriteBaseDigest` / `planDocumentEdits` / `writePreparedFile`）与写 / registry 编辑纯类型契约（`write-contract.ts` / `registry-edit-contract.ts`）；读集捕获、请求校验、base manifest、纯 `planResourceEdits` / `planRegistryResource`、`commitPlan` / `atomicWriteFile`、摘要目标 / 读取 helper 与 `WriteDigestError` 保持内部 seam。内核只依赖 contract / yaml / catalog / `document/index.ts` / browser-safe `client-errors.ts` / 父层窄入口 `limits.ts` 与 `node:path`，永不 import 父层运行期业务、`policy-management`、`model-group`、旧 `group-*` / `policy-managers` / 关系投影或视图。`createControlCore` 构造并持有唯一内核实例；legacy `commit` / `applyRegistryEdit`、资源 `applyResourcePlan`、`applyGroupSelection`、`applyGroupAvailability` 共用该实例的同一 Promise 链写锁与写域失效原语，纯计划不取锁、无模块级全局锁。写后同源资源表示与摘要由 core 注入的权威读取 / 薄投影 seam（`src/control/resource-projection.ts`，不进内核）一次产出。

`src/control/policy-management/`（矩阵层 `control/policy-management`，非 `browserSafe`，仅依赖 contract）承载策略管理子包：公共入口 `src/control/policy-management/index.ts` 提供 `createPolicyManagers` 注册生命周期（effect-scoped disposer、唯一 id、保留 `generic`、`onChange`、`apiVersion`）、`resolveResourceOwnership` / `resolveResourceOwnerships` 读时派生、显式能力前置校验 `missingPolicyCapabilities` 与数据化调用路由 `callPolicyManager` / `isPolicyManagerOutcome`。不做存储 I/O、不 import 模型组。

`src/control/model-group/`（矩阵层 `control/model-group`，非 `browserSafe`，node 仅 `node:path`）承载模型组与组策略写面：公共入口 `src/control/model-group/index.ts` 导出组态纯核心（`group-selection.ts`）、组事实纯核心（`group-facts.ts`）、同代组读取 `readGroupFacts`、组选择管理路由 `createPolicyManagement`、组选择写面（请求归一化 / E / 五操作目标与 `unchanged` / 独立读集 base / 拒收与报告 / 组写上下文构建 `buildGroupSelectionWriteContext`）、组可用性写面、领域纯类型模块与内置通用管理器 `createGenericPolicyManager`；独立纯读窄入口 `src/control/model-group/read.ts` 只暴露无 I/O 的组态 / 组事实核心，供父层 `registry-relation.ts` 与 `registry-view.ts` / `prompt-lineage.ts` 单向消费。`model-groups.yaml` 的解析与行手术只在私有 `generic-policy-manager.ts` / `group-state-file.ts`，后者不从公共入口导出。

## 概念地图

- **文档与写面**：组合文档（ComposedAgentDocument）、块（Block）、写入计划（WritePlan）、写入报告（WriteReport）、写入拒绝（WriteRejection）——把原始字节成块、计划编辑并原子落盘的写作词汇。
- **统一写内核与基线**：统一写内核（resource write kernel）、计划基线（plan base / stale-plan）、写报告状态折叠（foldWriteReport）、写报告摘要（WriteReport.digests）——每 core 一个写内核实例的单一写锁、读集基线与写后权威摘要。
- **资源写面与写端口**：REST 资源写面（resource write face）、写计划资源（write-plan resource）、资源写端口（ResourceWritePort）——单实体资源写面的 REST / RPC 入口与客户端可选能力端口。
- **组与策略写面**：组选择写面（group selection write face）——独立单组选择写面的领域契约（模型组 / 策略概念本体归专题，见下节子包归属）。
- **读资源与令牌**：读资源（read resource）、内容清单令牌（清单令牌）、chunk 子资源（chunk subresource）、缓存失效资源（cache resource）、读面投影端点（read projection endpoint）、诊断计数（agent diagnostics counts）——只读派生资源、内容清单令牌、单槽 chunk 与作用域缓存失效。
- **客户端能力端口**：客户端控制端口、agent 集合读取端口（AgentReadPort）、agent 资源读端口（AgentResourceReadPort）、诊断读面能力端口（DiagnosticReadPort）——冻结端口与可选能力端口的接口与守卫。
- **服务端投影**：模型关系投影（model relation projection）、提示词继承投影（prompt lineage projection）、被覆盖声明（shadowed declaration）、可写落点（write landing）——同代输入纯投影出的关系 / 继承读面。
- **会话与处理单元**：组合会话（ComposedAgentSession）、双兼容 handler——会话启动答案与 REST / RPC 共用的宿主无关处理单元。

## 二级子包与概念归属

GLOSSARY 的 `_Owner_` 只写顶层能力域（`control` / `专题`），不新增子包 owner；二级子包的概念归属只在本表登记。

| 二级子包 | 承担的领域概念 / 机制 | 公共入口 |
| --- | --- | --- |
| `client-contract` | 客户端控制端口、十个可选能力端口、`ResourceWritePort` / `AgentReadPort` / `AgentResourceReadPort` / `DiagnosticReadPort`、流帧 `accepted → committed → state` DTO 与共享 helper、共享结果校验、legacy 兼容外层 | `src/control/client-contract/index.ts`（浏览器层只经矩阵授权的精确窄入口） |
| `document` | 组合文档（ComposedAgentDocument）、块（Block）、`AgentDetailPayload`、块组合 / 同源详情 / 严格三元身份 / v1 单槽 chunk helper、frontmatter 行拼接 | `src/control/document/index.ts` |
| `write-kernel` | 统一写内核（resource write kernel）、写入计划（WritePlan）、写入报告（WriteReport）、写入拒绝（WriteRejection）、计划基线（plan base / stale-plan）、写报告摘要（WriteReport.digests）、单写锁与写域失效 | `src/control/write-kernel/index.ts` |
| `policy-management` | 策略管理（policy management）、策略管理器（policy manager）、管理归属（management ownership）、内置通用管理器（generic manager）、ALL IN、管理诊断（management diagnostic）的注册 / 归属 / 能力路由部分 | `src/control/policy-management/index.ts` |
| `model-group` | 模型组（model group）、组键（group key）、有效条目、组态（selection state）、激活条目、组可用性开关（group availability toggle）、组折叠（group availability fold）、模型组读面与管理归属解析、组选择写面、内置通用管理器的私有 `model-groups.yaml` 存储；内部按职责拆为组写计划 / base / 上下文 / 报告与共享协议 / 诊断 helper，公共入口 `index.ts` 不变 | `src/control/model-group/index.ts`；纯读窄入口 `src/control/model-group/read.ts` |
| 父 `control` 根层 | 模型关系投影、提示词继承投影、被覆盖声明、可写落点、读资源 / 内容清单令牌 / 缓存失效资源 / 诊断计数、组合会话、双兼容 handler、读面与写面的范围 / 锁 / 权威读取编排 | `src/control/index.ts` |

策略管理相关词条（策略管理器、管理归属、内置通用管理器、ALL IN、管理诊断）的 `_Owner_` 仍为 `专题`；根层 `模型关系投影` 等词条的 `_Owner_` 仍为 `control`。

## 心智模型与不变量

- **原始文本是唯一真相源**：任何字段编辑最终都编译成行拼接，不得在 control 里另建一份 frontmatter 数据模型。
- **整文件原子提交**：一次 commit 要么整文件成功、要么整文件拒绝，绝不半写；失败是 `WriteReport` 的行，不是抛出的异常。
- **唯一写锁，无第二把锁**：每 core 持有一个 `WriteKernel` 实例持有唯一 Promise 链写锁；legacy `commit` / `applyRegistryEdit`、资源 `applyResourcePlan`、组选择 `applyGroupSelection`、组可用性 `applyGroupAvailability` 全部经该实例串行；纯 `plan` / `planResource` / `planGroupSelection` 不入锁，两个 core 各有独立锁、无模块级全局锁。
- **组写编排顺序（core 只编排）**：入口经共享写锁 → 解析 scope → 入口保守失效请求作用域（零写拒绝 / `stale-plan` 也失效）→ abort 检查 → 同代读取与模型组计划（`buildGroupSelectionWriteContext` 负责领域校验 / 拒绝 / 计划 / base）→ `stale-plan` / 计划拒绝 / `unchanged` 按数据返回、不进入写 → 经模型组管理路由调用策略管理器 → 凡调用过管理器按目标路径级联失效 → 仅真实成功且变更时做一次权威写后读取与报告；读取 / 校验 / 报告规则都在模型组子包，core 不定义第二份领域算法或类型。
- **流帧职责归传输 adapter**：`accepted → committed → state` 的 DTO、终态结果与共享定序常量在 browser-safe `client-contract/group-selection-frames.ts`；帧由传输 adapter（RPC 流、内存 `onFrame`、HTTP 一元终态降级）按共享 helper 组装，内核 / core 不生成帧；`committed` 只在真实原子写成功且写后权威回读成功（`report.changed === true`）后发出，失败 / 拒绝仍以终态 `state` 帧收尾。
- **私有存储边界**：`model-groups.yaml` 的严格解析与单行 upsert / delete 文本手术由 `model-group/group-state-file.ts` 私有实现、不从公共入口导出；内置通用管理器经内核公共入口 `writePreparedFile` 原子写，动态层 v1 复用 catalog `aliasRegistryLayers` 映射现有 `project-dsh` / `user-dsh` 来源，永不触碰 `registry.yaml` 或其他模型条目文件；`policy-management` 不做存储 I/O。
- **计划基线（wbase:v1:）**：资源计划与组选择计划各自返回独立构造的不透明读集 base（前缀 `wbase:v1:`，默认规范 JSON BLAKE3，可经 `writeBaseDigest` 注入），不复用读面内容清单令牌 / entry ETag / chunk ETag / revision / scanId，不存 plan token；apply 在写临界区重读重计划，base 不符先回 `stale-plan`（零写无 report）；`invert` 强制 base。
- **写后摘要来自权威重读**：成功写后按实际受影响作用域级联失效（项目层写只清该 projectRoot；用户层 / 跨层 / 无法判定清用户全局 `''` + 全部 projectRoot key），再由一次权威写后 registry 读取 / 重算只为成功目标产出 `WriteReport.digests`；`/commit` 计划条目携带 `agentName` 映射，`/registry` 仅影响提示词的编辑有条目，部分失败只列成功者；读取 / 摘要 / 投影失败显式内部错误，绝不返回 200 + 残缺摘要 / resource。
- **写报告状态折叠与拒绝码**：`foldWriteReport` 是唯一报告状态折叠（409 conflict/read-only > 404 not-found > 500 internal），wire、RPC 边界与客户端共用；`foldGroupSelectionReport` 与其共用优先级。文档规划、registry 计划与组选择 / 组可用性拒绝码的完整清单、信封错误边界（`InvalidWriteRequestError` 400 `invalid-request`）与诊断键族见 `docs/reference/control.md`（`WriteRejectionCode` / `WriteRejection`）与 `src/control/AGENTS.md`。
- **组选择读面字段、三态与 chunk 放置**：`RegistryView.groups`（仅模型类别、仅 E 非空组）给出 `members`（E）、`activeMembers`（A，与 E 同序、不含失效 / 孤儿名）、`selection`（`{ mode?, active?, configured }`：resolved 的 `mode` 已按管理器默认解析，`configured` 区分缺失按默认与显式记录，`active` 仅 `custom` 原样保留失效名）、`management`、`selectionSource` 与组级诊断；损坏 / 读取失败 / `unlinked` 分开出码，`unlinked` 的旧 selection 仅历史展示、A 为空、不回落默认或通用管理器；孤儿记录只在顶层 `diagnostics` 暴露、不伪造 `members: []` 组，查询过滤 / 排序不截断组事实、不改计数。客户端三态纯函数只按 E / A 计数：checked = `E > 0 && A === E`，indeterminate = `0 < A < E`，unchecked = `A === 0`（`E === 0` 视为无 / 禁用且不得 checked），客户端不重写 `modelGroupOf` / 层合并 / 折叠 / 选择求值。chunk 按 v1 单槽（slot 0）放置：Agent 空正文是 0 字节槽 0，模型缺 / 空 `sysPrompt` 为 `chunks: []`、`entryETag: null`、chunk 404；非单槽 / 非 0 槽摘要形状 500 `internal`，合法槽未知 404。
- **组选择写面保守失效与独立基线**：`applyGroupSelection` 在共享写锁内先保守失效请求作用域（含零写拒绝与 `stale-plan`）；策略管理器调用后按目标层路径级联失效受影响作用域，仅成功写后做一次权威读取 / 重算（失败显式内部错误、流式不发 `committed`）；`unlink` 只摘除显式选择，`deleteGroupState` 显式删除既有 / 孤儿记录，孤儿记录不自动清理，`unlink` / `deleteGroupState` 不碰条目 / 归属 / `available`；幂等操作与重复 `unlink` 收敛 `unchanged` 且不写盘。组可用性写面同样在写锁内先保守失效、按 `modelGroupOf` 求 E 并展开既有 `setAvailable` 编辑，`open` 只改声明 false 的触发者（任一触发者只读整单拒绝），`close` 跳过只读成员并把 `skipped` / `unchanged` 放报告顶层，`digests: []`，不碰组态与管理归属。
- **读面字段与同代一致性**：`registryView` 与 `snapshot` 共用同代输入读取 helper（跳过 assemblies），模型类别在同代读取内经模型组 `readGroupFacts` 调用策略管理器路由解析组选择 / 管理归属，再将纯数据传入 `projectRegistryView`；`registry-relation.ts` 只保留模型 / 别名 / 层关系并单向消费模型组纯读窄入口；`promptLineage` 经同一 `readControlInputs` 同代读取、不触达装配 / 观测、不缓存、不写盘；两者都只在服务端计算一次，客户端只 type-only 消费 DTO。
- **范围与缓存失效**：scope 解析出的 `projectRoot` 是读面与写面唯一的项目根（子目录 cwd 先走查，目录不存在为 `null`：读面退用户全局、写面不落项目层）；无文件 watcher；无参 `invalidate()` 全清，`invalidate({ cwd })` / `DELETE /cache?cwd=…` / RPC `invalidate(cwd?)` 按解析后的 scope key 只清该 key；读面内容清单令牌只由当前投影内容决定，失效 / 清理不推进令牌。
- **关系与继承投影的共享边界**：模型行、组事实成员与提示词继承投影的 `declaredAvailable` / `declaredGroup` / `group` / `folded` / `effectiveDisabledBy` 来自模型组纯核心同一 `modelGroupStateOf` / `buildGroups` 构建；组键单源 `catalog.modelGroupOf`，模型落点与只读谓词单源 catalog `modelLandingOf` / `isReadOnlyModelEntry`，组键校验单源 catalog `groupKeyProblem` / `MAX_GROUP_KEY_LENGTH`；`control` 不复制这些缺省、折叠或错误规则。
- **内容清单守恒与精确条件**：清单按面显式分类每个响应字段（含嵌套对象与动态 record），出现未分类字段即抛 `ManifestFieldClassificationError` 而不是漏进或漏出令牌；提示词载荷由精确覆盖的 entry ETag 代位，仅传输 / 采集字段（`scanId` / `observedAt`）剔除；令牌按精确字符串比较、无弱比较；三读面 `/state`、`/registry-view`、`/prompt-lineage` 与模型详情返回内容清单令牌，HTTP `ETag` 加引号只在传输层。
- **策略管理器显式能力、不探测**：`policyManagers` 是 plain-object 服务（effect-scoped 注册、唯一 id、保留 `generic`、`onChange`、`apiVersion`）；能力位与 `resources` / `scopes` 为显式声明，缺能力 / 失败 / 未知结果数据化拒绝或如实回传，不静默降级、不回落本地副本或内置通用管理器；`unlinked` 保留旧状态但不生效、写拒绝、不自动清理 / 迁移 / 重绑；ALL IN 仅服务构造配置 / 测试入口，非组态模式、不进写面、不伪造持久组态。
- **项目根先验存在与安全边界**：`findProjectRoot` 先核对起点目录存在，目录不存在返回 `undefined`；control 不注册 HTTP 路由、不做 CSRF / origin 校验、不持有 UI 状态；浏览器安全子层不运行期 import 父层或任何非 `browserSafe` 层，`client-contract` 仅对领域类型模块作纯类型引用。

## 何时用 / 何时不用

- **何时用**：改动 agent 文档 compose / 编辑 / 提交、frontmatter 与 registry 行级编辑、列表查询求值、会话模型链投影、关系 / 提示词继承投影、资源写面或客户端端口、模型提示词与策略管理相关子包，或调整文字或读写编排时；具体子包入口见上表与下方「公共入口与链接」。
- **何时不用**：HTTP 信封、路由与宿主生命周期归 dsh/host；YAML 行 / 标量规则归 yaml；registry schema 与层语义归 catalog；链与健康度纯计算归 resolve；浏览器面板状态归 client。去哪找细节：子包入口、依赖方向、薄委托标准、根目录 18 文件责任制、内部 seam 与测试分层见 [src/control/AGENTS.md](../../src/control/AGENTS.md)；完整符号契约见 [docs/reference/control.md](../reference/control.md)。

## 公共入口与链接

- **公共入口**：`src/control/index.ts` 是域公共面，保持既有导出名（`createControlCore`、`ControlHandler` / `createControlHandler`、`createMemoryControlClient`、`createHttpControlClient`、`createRpcControlClient`、各客户端端口类型 / 规范守卫与 `ControlClientWithCapabilities`、`createPolicyManagers` / `createGenericPolicyManager` / `createPolicyManagement`、`isReadOnlyModelEntry`、`MAX_EDITS`、观测与失败记录符号等）；不新增 package exports，也不保留已删除的 `*CapableControlClient` 转发别名。跨包运行期 / 纯类型入口的唯一真相仍是 `scripts/checklist/matrix.mjs` 的入口授权表：浏览器主壳与发布 chunk 的运行期值只走授权给它们的浏览器安全目标，`src/control/index.ts` 仅作纯类型入口。
- **五个二级子包公共入口**：`src/control/client-contract/index.ts`、`src/control/document/index.ts`、`src/control/write-kernel/index.ts`、`src/control/policy-management/index.ts`、`src/control/model-group/index.ts`；模型组另设纯读窄入口 `src/control/model-group/read.ts`。子包入口不得互相绕行或反向 import 父 `control`；可被哪一层以运行期 / 纯类型消费以矩阵授权表为准。
- **父层窄入口与孤立模块**：`src/control/endpoint.ts`（双兼容 handler 与 cwd 软边界）、`src/control/core.ts`（组装根与公共编排）、`src/control/limits.ts`（写批量上限单一来源）、`src/control/legacy-writes.ts`（legacy 投影与 `planDirtyEdits`）、`src/control/resource-projection.ts`（写后薄资源表示）、`src/control/read-manifest.ts`（内容清单分类与守恒）、`src/control/agent-diagnostics.ts`、`src/control/registry-relation.ts`、`src/control/registry-view.ts`、`src/control/prompt-lineage.ts`、`src/control/health-observation.ts`、`src/control/session.ts` / `session-agent.ts`、`src/control/resolve.ts`、`src/control/summon.ts`、`src/control/failures.ts`、`src/control/client.ts`。
- **根目录 18 文件责任制**：`src/control/*.ts` 直属文件只允许 `index.ts`、`core.ts`、`endpoint.ts`、`client.ts`、`legacy-writes.ts`、`resource-projection.ts`、`limits.ts`、`registry-relation.ts`、`registry-view.ts`、`prompt-lineage.ts`、`read-manifest.ts`、`agent-diagnostics.ts`、`health-observation.ts`、`resolve.ts`、`session.ts`、`session-agent.ts`、`summon.ts`、`failures.ts` 这 18 个；白名单由 `scripts/checklist/matrix.mjs` 的 `CONTROL_ROOT_ALLOWED_FILES` 维护，新增能力一律进入相应二级子包目录，不把旧平铺文件或转发壳放回根层。`src/control/endpoint.ts` 只做取消守卫、cwd 归一、方法级委托与传输中立结果映射；`src/control/core.ts` 只做组装、依赖适配、调用顺序编排与公共委托，两者都不含领域解析 / 校验 / 计划 / 差异 / manifest 分类 / 存储格式 / 类型复制（标准见 [src/control/AGENTS.md](../../src/control/AGENTS.md)）。
- **父层文件的存在理由**：`index.ts` 公共 barrel；`core.ts` `createControlCore` 组装根与范围 / 写编排；`endpoint.ts` 双兼容 handler 薄门面；`client.ts` 内存适配器；`legacy-writes.ts` legacy 兼容投影；`resource-projection.ts` 写后同源表示；`limits.ts` 写批量上限；`registry-relation.ts` / `registry-view.ts` / `prompt-lineage.ts` 纯关系与两个投影；`read-manifest.ts` / `agent-diagnostics.ts` 读面清单与诊断计数；`health-observation.ts` 健康观测三态；`resolve.ts` 链输入投影；`session.ts` / `session-agent.ts` 会话与链报告；`summon.ts` 启动决策；`failures.ts` 失败台账。
- **测试 seam**：领域行为由 `test/control-*.test.ts` 覆盖；写内核公共契约 `test/control-write-kernel.test.ts`，唯一允许深引内核私有文件的 `test/control-write-kernel-internal.test.ts`，单写锁 `test/control-write-lock.test.ts`；策略管理 / 模型组只经公共入口与纯读窄入口的 `test/policy-management.test.ts`、`test/model-group-read.test.ts`、`test/control-group-selection-write.test.ts`、`test/control-group-availability.test.ts`、`test/control-cache-scope.test.ts`；内存适配器与读面在 `test/support/memory.ts` / `test/control-core.test.ts` / `test/control-registry-view.test.ts` / `test/control-prompt-lineage.test.ts`；矩阵 / 脚本守卫自测在 `scripts/checklist/self-test.mjs` 与 `pnpm run test:script`（见 [src/control/AGENTS.md](../../src/control/AGENTS.md)）。
- **链接**：[control 开发说明](../../src/control/AGENTS.md)、[control 接口参考](../reference/control.md)、[ADR-0005 文本手术](../adr/0005-text-surgery-serialization.md)、[ADR-0007 工作空间软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0010 诊断 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0013 Endpoint 接缝](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0015 BLAKE3 提示词摘要](../adr/0015-blake3-prompt-digest.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
