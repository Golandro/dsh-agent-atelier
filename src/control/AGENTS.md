# control 开发说明

先读 [docs/control/README.md](../../docs/control/README.md) 的概念地图、五个二级子包与公共入口清单。

## 本模块定位

写作核心域：把 agent 文档原始字节组成编辑器可读的块（compose），把编辑计划成逐文件写入并原子落盘（plan / commit），以统一写内核承载 agent 文档 / 模型条目 / 别名三类单实体资源写，并以模型组 / 策略管理子包承载模型提示词组态、组选择读面与组选择 / 组可用性写面；同时负责 frontmatter 与 `registry.yaml` 行级编辑、列表查询求值、会话链投影、服务端关系投影与提示词继承投影、读面内容清单令牌、健康观测、summon 启动决策与运行时失败台账。边界事实：原始文本是唯一真相源，任何字段编辑最终都编译成行拼接，不得在 control 里另建 frontmatter 数据模型；一次 commit 要么整文件成功、要么整文件拒绝，绝不半写。

五个二级子包与依赖方向（真实入口授权与层配置的唯一真相是 `scripts/checklist/matrix.mjs`，本页不手抄清单）：

- `src/control/client-contract/`（矩阵层 `control/client-contract`，`browserSafe: true`）：十个可选能力端口与规范守卫、唯一全能力聚合、调用合同 / 读契约 / 读资源 DTO、结果校验、适配器共享纯 helper、HTTP / RPC 适配器与显式 legacy 兼容外层、传输流帧 DTO 与定序常量、选面与查询求值。运行期闭包只能落在 `browserSafe` 层；对父 `control` 只准经矩阵 `typeEntries` 纯类型引用，不得运行期引父层或任何非 `browserSafe` 层，也不得 import / re-export 顶层 `src/control/index.ts`。
- `src/control/document/`（矩阵层 `control/document`，非 `browserSafe`）：块组合唯一实现、文档类型与 `AgentDetailPayload`、同源详情读取、严格三元身份 helper、v1 单槽 chunk helper、frontmatter 行拼接；运行期只依赖 `catalog/index.ts`、contract 槽位常量与 browser-safe `client-errors.ts`，不运行期引父 `control`，只对 `client-contract/read-resources.ts` 作纯类型引用。
- `src/control/write-kernel/`（矩阵层 `control/write-kernel`，非 `browserSafe`）：统一写内核公共门面、`writeBaseOf` / `planDocumentEdits` / `writePreparedFile`、写与 registry 编辑纯类型契约；读集 / 校验 / base / 纯规划 / 提交 / 摘要 helper 为内部 seam。只依赖 contract / yaml / catalog / `document/index.ts` / `client-errors.ts` / `limits.ts` / `node:path`，永不 import 父层运行期业务、`policy-management`、`model-group`、旧 `group-*` / `policy-managers` / 关系投影或视图；父层与模型组只经内核 `index.ts` 公共入口消费。
- `src/control/policy-management/`（矩阵层 `control/policy-management`，非 `browserSafe`）：策略管理器注册生命周期、管理归属读时派生、显式能力前置校验与数据化调用路由；只依赖 `contract/index.ts`，不做存储 I/O，不 import 模型组或父层。
- `src/control/model-group/`（矩阵层 `control/model-group`，非 `browserSafe`，node 仅 `node:path`）：组态纯核心、组事实纯核心、同代组读取、组选择管理路由、组选择与组可用性写面、领域纯类型、内置通用管理器与私有 `model-groups.yaml` 存储；可单向依赖 `policy-management` / `write-kernel` 公共入口与 catalog 纯叶子，不得反向引父层（含 `registry-relation.ts` / 两个投影）或写内核私有文件。独立纯读窄入口 `src/control/model-group/read.ts` 只暴露无 I/O 的组态 / 组事实核心，供 `registry-relation.ts`、`registry-view.ts`、`prompt-lineage.ts` 单向消费。

矩阵守卫（`scripts/checklist/matrix.mjs` 与 `scripts/checklist/self-test.mjs`）强制：策略管理不引模型组、两子包不反向引父层、写内核不引模型组 / 策略管理、关系 / 投影只可消费模型组纯读窄入口、写内核引父层业务或旧平铺路径报错、`client-contract` 对模型组只可 `typeEntries` 纯类型引用；control 源码运行期 + 纯类型导入图零强连通分量；调用合同叶子零运行期导出 / 导入且只 type-import 领域类型模块。

## 根目录 18 文件责任制

`src/control/*.ts` 直属文件只允许 `CONTROL_ROOT_ALLOWED_FILES` 白名单中的 18 个责任文件（`scripts/checklist/matrix.mjs` 扫描直属 `.ts`，白名单外直接报错并提示新能力进子包目录；`scripts/checklist/self-test.mjs` 有合成正例与未知根文件负例）：

- 入口与适配：`index.ts`（公共 barrel）、`core.ts`（`createControlCore` 组装根与写编排）、`endpoint.ts`（双兼容 handler 薄门面）、`client.ts`（内存适配器）、`legacy-writes.ts`（legacy 投影与 `planDirtyEdits`）。
- 写内核接缝：`resource-projection.ts`（写后权威读取 / 薄资源表示投影，不进内核）、`limits.ts`（`MAX_EDITS` 单一来源）。
- 读面与投影：`registry-relation.ts`（模型 / 别名 / 层关系纯核心）、`registry-view.ts`（关系投影）、`prompt-lineage.ts`（提示词继承投影）、`read-manifest.ts`（内容清单分类与守恒）、`agent-diagnostics.ts`（轻量诊断计数与 findings 归一）、`health-observation.ts`（健康观测三态）。
- 会话与运行时：`resolve.ts`（链输入投影）、`session.ts` / `session-agent.ts`（会话与链报告）、`summon.ts`（启动决策）、`failures.ts`（失败台账）。

不保留旧平铺的组 / 策略文件或同路径转发壳；新增能力一律进入相应子包目录，子包公共入口与矩阵授权必须同提交对齐。根目录白名单是终态责任制，不是迁移过渡名单。

## core / endpoint 薄委托标准

`src/control/core.ts` 只做依赖组装、依赖适配、调用顺序编排与公共委托：不含领域解析 / 校验 / 计划 / 差异 / manifest 分类 / 存储格式 / 类型复制。具体分工：

- 范围解析、同代输入读取、依赖适配（`resolvePolicyManagers` / `policyManagers`、`resolveDshHome` 等读时注入）与写锁/失效顺序留在 core；领域计划、组键 / 归属 / 层 / 能力校验、拒绝记录、读集 base、管理器结果解释、写后报告与存储格式归模型组 / 策略管理 / 写内核子包公共入口。
- 组选择写面的 `buildGroupSelectionWriteContext`、`interpretGroupSelectionManagerResult`、`requireAuthoritativeGroupSelectionResolution`、`groupSelectionPlanUnchangedReportOf`、`groupSelectionWrittenReportOf` 等均由 `model-group` 公共入口提供；组可用性报告组装由 `groupAvailabilityReportOf` / `groupAvailabilityUnchangedReportOf` 提供；core 不再内联拒绝 / 报告 / base 组装。
- 证伪标准：若某个 helper 在 core 里开始解析请求字段、拼装领域拒绝码或诊断、构造 `wbase:v1:` 清单、读写 `model-groups.yaml`、复制领域类型或决定组态/折叠规则，它就是违规点，应回到对应子包入口。

`src/control/endpoint.ts` 只做取消守卫（`throwIfAborted`）、cwd 软边界归一（`normalizeEndpointCwd`）、方法级委托（调 `ControlCore` 或传输 adapter 共享纯 helper）与传输中立结果形状映射（如 `resourceWriteResultOf`）；不做领域解析 / 校验 / 计划，不生成第二套 cwd 或错误规则。`accepted → committed → state` 流帧由传输 adapter 按 `client-contract/group-selection-frames.ts` 的共享 DTO / 定序常量组装，内核与 core 不生成帧；`committed` 只在 `report.changed === true`（真实原子写 + 写后权威回读成功）时发出。

## 唯一写锁与组写编排

- 每 core 一个由 `createWriteKernel` 构造的 `WriteKernel` 实例持有唯一 Promise 链写锁；legacy `commit` / `applyRegistryEdit`、资源 `applyResourcePlan`、组选择 `applyGroupSelection`、组可用性 `applyGroupAvailability` 经同一实例串行，纯 `plan` / 计划读面不取锁，两 core 不互锁；禁止模块级全局锁、第二把写锁或文件锁（跨进程为 LWW，取消只在文件边界生效）。
- 组选择 apply 顺序（顺序由 core 编排，领域步骤由模型组公共入口完成）：共享写锁 → 解析 scope → 入口保守失效请求作用域（零写拒绝 / `stale-plan` / 幂等成功 / 只读拒绝也失效）→ abort 检查 → 同代快照求 E + 模型组计划 / 校验 / base → `stale-plan` / 计划拒绝 / `unchanged` 数据返回 → 经模型组管理路由调用策略管理器 → 凡调用过管理器（含失败 / 未知）按目标路径级联失效受影响作用域 → 仅成功且真实变更时在同一临界区做一次权威写后读取并校验 resolved / 非 unavailable-layer，读取失败抛内部错误、无 report。
- 组可用性 apply：同锁入口保守失效 → 模型组展开成员与 `setAvailable` 编辑计划 → 内核成员计划 / 提交 → 内核按实际落盘文件级联失效 → `digests: []`、`skipped` / `unchanged` 与部分失败报告语义由模型组报告 helper 给出。
- 写后摘要 / 资源表示来自同一次权威读取；读取 / 摘要 / 投影失败显式 500 `internal`（不返回残缺 report / resource）；写报告状态折叠只经 `foldWriteReport` / `foldGroupSelectionReport`。

## 关键符号与落点

| 落点 | 关键符号 / 事实 |
| --- | --- |
| `src/control/index.ts` | 公共 barrel：保持既有导出名；不新增 package exports，不恢复已删除的 `*CapableControlClient` 转发别名。 |
| `src/control/core.ts` | `ControlDependencies` / `ControlCore` / `createControlCore`；唯一 `WriteKernel` 实例、scope 解析、同代读取、读写编排与公共委托；`readGroupSelectionWriteContext` 只做 scope / 快照 / 依赖适配后调用模型组入口。 |
| `src/control/endpoint.ts` | `createControlHandler` / `ControlHandler` / `normalizeEndpointCwd` / `EndpointRead` / `MAX_CWD_LENGTH`；取消守卫 + cwd 归一 + 方法级委托 + 传输中立结果映射，33 个 RPC 方法与 REST wrapper 共享。 |
| `src/control/model-group/index.ts` | 模型组公共入口：组态 / 组事实纯核心、`resolveGroupSelection` / `normalizeSelectionRecord`、`readGroupFacts`、`createPolicyManagement`、`buildGroupSelectionWriteContext`、`normalizeGroupSelectionRequest` / `normalizeGroupAvailabilityRequest`、`planGroupSelectionTarget` / `planGroupAvailability`、`groupSelectionBaseOf`、`groupSelectionReportOf` / `groupSelectionWrittenReportOf` / `groupSelectionPlanUnchangedReportOf`、`interpretGroupSelectionManagerResult`、`createGenericPolicyManager` / `MODEL_GROUP_STATE_FILE_NAME`；不导出私有存储模块。 |
| `src/control/model-group/read.ts` | 纯读窄入口：只导出无 I/O 的组态核心与组事实核心（`resolveGroupSelection` / `normalizeSelectionRecord` / `unlinkSelectionEntry` / `modelGroupStateOf` / `buildGroups` / `compareCodepoint` 等）；父层关系核心与两个投影只消费它。 |
| `src/control/model-group/group-selection-write.ts` / `group-selection-base.ts` / `group-selection-context.ts` / `group-selection-report.ts` | 组选择写面领域规则（公共入口统一从 `index.ts` 导出）：`group-selection-write.ts` 负责请求归一化、E 与目标 / `stale-plan` 计划，`group-selection-base.ts` 独立 `wbase:v1:` 读集 base，`group-selection-context.ts` 上下文校验 / 拒绝 / 计划，`group-selection-report.ts` 管理器结果解释与写后报告；共享身份 / 操作映射与 outcome 诊断码在 `group-protocol.ts` / `group-diagnostics.ts`；不缓存、不存 plan token、不伪造本地 `file` 行。 |
| `src/control/model-group/group-availability-write.ts` | 组可用性写面：请求归一化、按 `modelGroupOf` 与纯核心声明赢家展开成员、`open` 只读拒绝与 `close` `skipped` / `unchanged` 计划、报告组装；只产既有 `setAvailable` 编辑。 |
| `src/control/model-group/generic-policy-manager.ts` / `src/control/model-group/group-state-file.ts` | 内置通用管理器默认 `all`、动态层 v1 映射 `project-dsh` / `user-dsh`、写经内核公共 `writePreparedFile`；`group-state-file.ts` 私有实现 `model-groups.yaml` 严格解析与单行手术（不从公共入口导出，写不触碰 `registry.yaml`）。 |
| `src/control/policy-management/index.ts` | `createPolicyManagers` / `resolveResourceOwnership(s)` / `missingPolicyCapabilities` / `isPolicyManagerOutcome` / `callPolicyManager`；注册 effect disposer、唯一 id、保留 `generic`、`onChange`、`apiVersion`；只依赖 contract、无存储 I/O。 |
| `src/control/write-kernel/index.ts` | `createWriteKernel` / `WriteKernel` 门面（`planResource` / `applyResource` / `commitPrepared` / `applyRegistryResourceEdit` / `runExclusive` / `invalidateScope` / `invalidateWriteScope` / `invalidateAll` / `planRegistryMembers` / `commitPlannedFiles`）、`writeBaseOf` / `WriteBaseDigest` / `planDocumentEdits` / `writePreparedFile`、写 / registry 编辑契约；内部 seam 不经此导出。 |
| `src/control/document/index.ts` | `composeAgentDocument` / `assembleAgentDocument` / `readAgentDetail` / `composeStoredAgentDocument` / `findStrictAgentDefinition` / `requireStrictAgentDefinition` / `chunksPayloadOf` / `chunkPayloadOf` / `DocumentContractError` / frontmatter 编译器与文档类型。 |
| `src/control/client-contract/index.ts` | 客户端端口 / 守卫、`ControlClientWithCapabilities`、调用合同与共享读 / 写 DTO、结果校验、`group-selection-frames` 流帧 DTO、HTTP / RPC 适配器与 legacy 外层；浏览器安全，不运行期引父层。 |
| `src/control/resource-projection.ts` / `src/control/legacy-writes.ts` | `readResourceWriteAuthority` / `projectResourceWriteRepresentation`（写后同源薄表示，不进内核）；`projectLegacyPlan` / `projectLegacyReport` / `planDirtyEdits` / `createAgentDocPort`（legacy 兼容投影，不进内核）。 |
| `src/control/registry-relation.ts` / `registry-view.ts` / `prompt-lineage.ts` | 模型 / 别名 / 层关系纯核心与两个纯投影；只消费 `src/control/model-group/read.ts` 的组纯核心，不接触策略管理器 / 写面 / I/O。 |
| `src/control/read-manifest.ts` / `agent-diagnostics.ts` / `health-observation.ts` | 三读面与模型详情内容清单分类 / 守恒、轻量诊断计数与 findings 归一、健康观测三态解析；只经公共入口消费。 |
| `src/control/resolve.ts` / `session.ts` / `session-agent.ts` / `summon.ts` / `failures.ts` / `client.ts` | 链输入投影、会话与链报告形状、启动决策、失败台账、内存适配器；纯决策与适配，不触碰宿主。 |

拒绝码与诊断键：`WriteRejectionCode` 的文档规划码、registry 计划码（`not-found` / `read-only` / `invalid-content` / `io-error` 等）与组选择扩展码（`invalid-group-key` / `invalid-group-entry` / `unknown-group` / `orphan-group-record` / `unknown-layer` / `unlinked` / `host-owned` / `capability-missing` / `manager-failure` / `manager-unknown` / `corrupt-group-state` / `unavailable-layer` / `invalid-selection`）定义在 `src/control/write-kernel/write-contract.ts`；组可用性复用既有 `invalid-group-key` / `not-found` / `read-only`；`conflict` 只属提交失败（`WriteFailureCode`）；信封层错误（不允许的 kind、身份失配、未知资源、`MAX_EDITS`、跨组 / 全局组选择形状）由 reader 抛 `InvalidWriteRequestError`（400 `invalid-request`）。完整字段形状、诊断键与契约见 [docs/reference/control.md](../../docs/reference/control.md)。

## 按需链报告身份

- `RegistryView` 附带 scope 内 `agentIdentities: AgentResourceIdentity[]`（`providerId/origin/agentName`，不含正文；并入 `/registry-view` 内容清单）；模型关联页在「不读 `/agents`」时据此解析 `/chain-report` 身份，切空间后由本页重新读取的投影更新；客户端只在模型关联页自己的投影读取上消费该字段，不把智能体页集合缓存跨页共享。
- 写后作用域级联同时识别 `resolveDshHome()/agents` 与 `resolveAgentsHome()/agents` 两个用户层根；任一用户层根命中即清用户全局与全部 projectRoot key。

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵、root 白名单、anchors 与文档守卫）。
- `pnpm run typecheck`：单独检查跨域签名漂移。
- `pnpm run test:script`：跑 `test/script/` 的脚本守卫自测；改动矩阵或 self-test 后必须运行并记录。
- 基线 / 锚点只通过 `node scripts/check.mjs --write-*` 写入，不手改 JSON。

## 测试 seam

- 领域行为在 `test/control-*.test.ts`；写内核公共契约走 `test/control-write-kernel.test.ts`（只 import 内核 `index.ts` 与 contract / 公共错误），唯一允许深引内核私有文件的是 `test/control-write-kernel-internal.test.ts`（纯文档 / registry 规划、base manifest、摘要目标 / 读取 helper、commit / atomic 辅助）；跨面 / 适配器测试只走公共入口；单写锁由 `test/control-write-lock.test.ts` 验证五类写入口两两串行与双 core 不互锁。
- 策略管理与模型组只经公共入口 / 纯读窄入口钉住公共契约：`test/policy-management.test.ts`、`test/model-group-read.test.ts`、`test/control-group-selection-write.test.ts`、`test/control-group-availability.test.ts`、`test/control-registry-group-read.test.ts`、`test/group-selection.test.ts`、`test/generic-policy-manager.test.ts`；不深引私有存储文件。
- 内存夹具 `test/support/memory.ts` 的 `createInMemoryControlCore` 用真实 provider / registry / 写算法，不复制 merge / serialization；不是公共入口，也不占领域落点表。
- 矩阵 / 脚本守卫：`scripts/checklist/self-test.mjs` 覆盖根目录白名单正负例、子包边界与零类型环；改动矩阵或 self-test 后运行 `pnpm run test:script`。
- 文档 / 锚点守卫与基线由 `scripts/check.mjs` 统一执行，不在测试里重写；详情见 [docs/README.md](../../docs/README.md) 的守卫与基线 SOP。

## 不做的事

- 不在 `write-kernel` 引入父层运行期业务、`policy-management`、`model-group`、旧平铺路径或关系投影；父层与组写只经内核公共入口消费，不复制第二把锁或第二份失效规则。
- 不在 `policy-management` 做存储 I/O、不 import 模型组；不在 `model-group` 反向引父层 / 关系投影 / 写内核私有文件；不在 `client-contract` 运行期引非 `browserSafe` 层。
- 不在 `core.ts` 堆领域算法、拒绝 / 报告组装或类型复制；不在 `endpoint.ts` 实现域规则；不把 cwd 软规则或错误折叠复制第二份。
- 旧 `/plan` `/commit` `/registry` 与旧 RPC 写方法保持 legacy 投影（无 `base` / `editIndices` / `unchanged` / 拒绝 `file`，`/registry` 单行投影不暴露 400 `edit-rejected`）；legacy 命名 / 响应投影不进入内核。
- 不新增 watcher / mtime / 轮询；不落盘摘要状态；不做跨文件事务或条件写（`If-Match`）；组选择 / 组可用性写不扩统一变更集编辑种类。

## 收口边界

- `src/control/` 已符合 ADR-0008 的目标布局：根目录只留 18 个白名单责任文件，五个二级子包 `client-contract` / `document` / `write-kernel` / `policy-management` / `model-group` 各有公共入口，模型组另有纯读窄入口；旧平铺文件与转发壳全部删除。
- 公共入口维持当前导出集合（不新增 package exports 名），未来新增或收窄必须先改 `scripts/checklist/matrix.mjs` 与 `scripts/checklist/self-test.mjs` 再改代码 / 文档；禁止用深路径兼容。
- 新能力进子包目录，不进根层；根目录白名单、子包边界与浏览器安全闭包守卫均须保持有牙（self-test 正负例）。

## 改动时同提交更新的文档

- [docs/control/README.md](../../docs/control/README.md)：子包职责、概念归属、公共入口或写面不变量变化时同步。
- [docs/reference/control.md](../../docs/reference/control.md)：公共符号 / 字段 / 行为契约变化时同步对应条目。
- [docs/dsh/README.md](../../docs/dsh/README.md) 与 [src/dsh/AGENTS.md](../dsh/AGENTS.md)：宿主注入、`policyManagers` 接线、RPC / REST 路由或流帧职责变化时同步。
- [docs/catalog/README.md](../../docs/catalog/README.md) 与 [src/catalog/AGENTS.md](../catalog/AGENTS.md)：模型落点 / 组键 / 组态相关纯叶子或 catalog 公共入口变化时同步。
- [GLOSSARY.md](../../GLOSSARY.md)：领域术语或不变量变化时同步；实现细节（`model-groups.yaml`、`wbase:v1:`、拒绝码表、路由 / 字段形状、三态公式、chunk 放置）只留 Reference / README / 本页，不写进词条。
- [docs/README.md](../../docs/README.md)：能力域、专题索引或变更记录变化时同步。
- [ADR-0008](../../docs/adr/0008-domain-package-layout.md) / [ADR-0013](../../docs/adr/0013-rpc-primary-face-zero-abstraction.md) / [ADR-0015](../../docs/adr/0015-blake3-prompt-digest.md)：包边界、Endpoint 接缝或摘要 / 写后规则变化时按修订块更新。
- `scripts/checklist/matrix.mjs`、`scripts/checklist/self-test.mjs` 与文档 / 锚点基线：入口、矩阵或文档变化时同提交更新；基线只经 `node scripts/check.mjs --write-*` 生成。
