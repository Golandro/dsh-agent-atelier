# 统一变更集写接缝：跨资源拒绝码、诊断键、状态映射与旧路由/适配器兼容

日期：2026-12-24。状态：**已研究定稿**（AFK 研究票 #189；结论待 map #177 采纳并由实施票落地）。
事实来源：当前工作树 `refactor/skill-doc-modernization`（含 #197 Endpoint 接缝等改造）的 `src/`、`test/`、`docs/` 活代码；map #177 与票 #189 正文；`docs/agents/harness-facts.md` 的 Web GUI / 实施约定小节。
工具与限制：用 `lsp_symbols` 定位了 `statusForWriteReport`、`planDirtyEdits`、`readEdits`、`readRegistryEdit`、`applyRegistryEdit`、`CONTROL_ROUTE_PATHS`、`reportOrThrow`；未用 LSP 做诊断 / 引用全集。TS / TSX 事实逐条经 `read` / `grep` 在活代码复核；Markdown、ADR 与宿主事实文档均为直读。指定的风格参照 `docs/research/2026-12-21-prompt-lineage-client-contract.md` 在当前工作树不存在（`docs/research/` 实有 12 篇，无此文件）；本文按同目录 `docs/research/2026-12-21-endpoint-seam-typert-rpc.md` 的体例撰写。
本文是冻结研究稿，只覆盖 map #177 的服务端写面（文档 + registry 编辑的统一 change-set plan → apply）；不替 #178/#179、客户端管理内核 04、集合接缝 05 或 UI 迁移做决定。

## 0. 结论速览

1. **统一编辑联合直接用并集**：`ChangeSetEdit = DocumentEdit | RegistryEdit`，保留现有 9 个 `kind` 字面量，不包一层 `{resource, edit}`，也不新增 `source` 字段。文档编辑仍由每条自己的 `agentName` 定位；统一契约在请求顶层不引入权威 `agentName`。
2. **新路由用并集校验，旧路由保持窄校验**：新增 `readChangeSetEdits`，按 `kind` 表分派并复用现有文档 reader 与 `REGISTRY_EDIT_READERS`；`/plan`、`/commit` 仍只收文档编辑，`/registry` 仍只收单笔 registry 编辑。
3. **拒绝码部分并集，不合并两个生命周期**：保留 `WriteRejection` 作为唯一计划拒绝形状，但把计划阶段会出现的 registry 码纳入 `WriteRejectionCode`：`not-found`、`read-only`、`invalid-content`、`io-error`（`invalid-edit` 已有）；`conflict` 仍只属提交失败码 `WriteFailureCode`。不新增码值，客户端不再需要第二套拒绝类型。
4. **跨资源不需要 `source`**：计划拒绝由 `editIndex` 指向原编辑，编辑的 `kind` 就是资源判别；报告行由 `file` 标识目标文件。诊断键本来就共用 `diagnostic.write.*` 一族（`src/contract/diagnostics.ts:112-147`），其 slot 已区分 `notFound.fileDisappeared` 与 `notFound.entryMissing` 等资源差异，不新增键族。
5. **计划拒绝保留可选 `file`**：为新 `/registry` 兼容投影保真，`WriteRejection` 增加可选 `file?: string`（目标未解析时缺席）；文档拒绝保持无 `file`。旧 `/plan` 响应仍不出现该字段。
6. **新路由信封沿用既有两套**：`POST /change-set-plan` 成功返回 `{ cwd, plan }`（计划拒绝是 200 数据）；`POST /change-set-apply` 成功或写失败沿用 `/commit` 的 `{ cwd, report }` / `{ cwd, error, report }` / 计划拒绝 `400 { cwd, error: { code: 'edit-rejected', message }, rejections }`。报告仍是逐文件 `WriteReport`。
7. **新 apply 对任何计划拒绝都给 400 `edit-rejected`**，包括原本在旧 `/registry` 上表现为 404 `not-found` / 409 `read-only` 的 registry 拒绝。旧 `/registry` 的兼容 adapter 必须把单笔拒绝投影回旧 `WriteReport` 行，继续给 404 / 409 / 500，不能把新路由的 400 直通。
8. **状态折叠只留一份**：三种客户端适配器只消费 `ControlClientError`，服务端只调用 `statusForWriteReport` / `codeForReport`，客户端只调用 `reportOrThrow`；混合报告沿用现有“首个失败行决定状态、任一 conflict 提升 409 code”的规则，不发明 207 / 422 或新优先级。
9. **旧路由 / 旧方法委托统一 module**：`/plan`、`/commit`、`/registry` 与 RPC 旧方法、内存 / HTTP 旧方法都走同一计划与提交实现，只在各自 adapter 做形状投影与窄输入校验；不在 wire 或客户端复制校验、不重复解析 registry 落点。
10. **客户端有三个适配器而不是两个**：内存 `src/control/client.ts:75`、HTTP `src/control/http-client.ts:49`、RPC `src/control/rpc-client.ts:155`，都实现 `ControlClient`；只要在 `ControlClient` 上新增必选统一方法，RPC 面必须同时在 `ControlHandler`、`ENDPOINT_OPERATIONS`、host strict descriptor 与客户端 Remote contribution 增加两个操作，否则 RPC 适配器不完整。
11. **`editIndex` 必须是调用方完整编辑数组的索引**：当前 `planDirtyEdits` 把编辑按 agent 分组后直接调用 `core.plan(doc, group.edits)`（`src/control/core.ts:491-527`），分组内索引在交错多 agent 时会写成组内下标，违反 `WriteRejection.editIndex` 的契约注释（`src/control/types.ts:142-143`）。统一变更集必须按全局索引输出，旧 `/plan` 也应在该边缘修正。
12. **浏览器边界不放大**：新类型可继续从 `src/control/index.ts` type-only 引用；若客户端需要运行期判别函数，必须放到已登记的浏览器安全窄子入口并同步矩阵，不能从 `endpoint.ts` / 新服务端模块取实现。

## 1. 票面事实复核（与活代码差异）

票面 `path:line` 多处来自较早快照；实施与验收以活代码为准：

| 票面说法 | 活代码事实 |
| --- | --- |
| `WriteRejectionCode` 在 `types.ts:96-110` | 实际 `src/control/types.ts:130-135`；`DocumentEditKind` 在 `:95`，`DocumentEdit` 在 `:118` |
| `WriteFailureCode` 在 `types.ts:119-131` | 实际 `src/control/types.ts:153` |
| `WriteReport` 在 `types.ts:134-137` | 实际 `src/control/types.ts:180-182` |
| `reportResult` 在 `wire.ts:304-311` | 实际 `src/dsh/host/wire.ts:399-407`；`/commit` 的 400 在 `:362-379`，`/registry` 在 `:381-391` |
| `readEdits` 在 `wire.ts:387-424` | 实际 `src/dsh/host/wire.ts:607-617`，内部 `readEdit` 在 `:619-644` |
| `readRegistryEdit` 在 `wire.ts:528-556` | 实际 `src/dsh/host/wire.ts:762-769`，七种 reader 表在 `:748-756` |
| `ControlClient` 端口在 `client.ts:36-48` | 实际 `src/control/client.ts:45-56`；`plan` 在 `:51`，`commit` 在 `:53`，`applyRegistryEdit` 在 `:54` |
| `http-client.ts:116-129` 是写方法 | 实际 `plan` / `commit` / `applyRegistryEdit` 在 `src/control/http-client.ts:176-189`；非 2xx 错误映射在 `:334-342` |
| 「内存 / HTTP 两适配器」 | 活代码有三个：内存 `src/control/client.ts:75`、HTTP `src/control/http-client.ts:49`、RPC `src/control/rpc-client.ts:155`；共享契约套件按三个适配器跑（`test/control-client.test.ts:58-65,110-122`） |
| 票面 / map 说 `ControlCore` 有旧 `plan` / `commit` / `applyRegistryEdit` | 属实（`src/control/core.ts:118-126`）；但宿主面已多一层双兼容 `ControlHandler`（`src/control/endpoint.ts:132-178`）和 RPC 操作表（`src/control/endpoint-operations.ts:103-155`） |
| `docs/agents/harness-facts.md:100` 说「仅非 state 请求强制 marker」 | 活代码的只读集合只有三条 GET：`/state`、`/registry-view`、`/prompt-lineage`（`src/dsh/host/wire.ts:98-107,143-146`），其余 POST（含 `/plan`、`/commit`、`/registry`、`/prompt-preview`、`/invalidate`）都要 marker + JSON + body（`:223-236`） |
| 风格参照 `docs/research/2026-12-21-prompt-lineage-client-contract.md` | 当前工作树无此文件；已用同目录 Endpoint 研究稿体例 |

另：map #177 正文的旧行号（如 `core.ts:89-138`、`types.ts:73-160`）同样早于当前代码；其已定范围（服务端写面、新路径、旧路由兼容、逐文件报告、不新增编辑种类）仍然成立，但「两个客户端适配器」需按本文第 7 节修正为三个适配器 + RPC 操作表。

## 2. 现状事实

### 2.1 编辑、计划、拒绝与报告形状

- 文档编辑两种 `kind`：`setBlockText`、`setFrontmatterField`（`src/control/types.ts:95-118`）；registry 编辑七种 `kind`：`setAvailable`、`setSysPrompt`、`remapAlias`、`deleteAlias`、`deleteModel`、`addAlias`、`addModel`（`:185-269`）。两组字面量无碰撞；只有文档编辑带 `agentName`。
- `WritePlanEntry` 是 `{ file, content, blockIds, baseText }`（`:121-127`），`blockIds` 只有 `'frontmatter' | 'prose'`（`:32`）；`WritePlan` 是 `{ entries, rejections }`（`:147-150`）。
- `WriteRejection` 继承 `DiagnosticWire<WriteDiagnosticKey>`，字段为 `code`、`message`、可选 `messageKey` / `params`、`editIndex`（`:137-144`）；目前 `WriteRejectionCode` 只有五码（`:130-135`）。
- 提交结果是逐文件 `WriteSuccess | WriteFailure`（`:160-177`），失败码六码（`:153`）；`WriteReport = { results }`（`:180-182`）。
- `DiagnosticWire` 允诺键 / 参数可选，且 `message` 永久保留（`src/contract/diagnostics.ts:315-324`；ADR-0010 第 2 条，`docs/adr/0010-diagnostic-wire-keys.md:17-19`）。

### 2.2 文档写路径

- 纯计划 `planDocumentEdits` 按传入编辑数组顺序累积工作文本，逐条产出拒绝并回滚失败编辑，`editIndex` 是传入数组的下标（`src/control/writes.ts:42-128`，尤其 `:48-61,71-116`）。它输出的五种拒绝码里 `invalid-edit` 当前没有任何发射点（活代码 grep 仅在类型与 `client-errors.ts` 映射出现；`writes.ts` 实际只发 `unknown-agent`、`unknown-block`、`invalid-field`、`unparseable-frontmatter`）。
- `planDirtyEdits` 按每条编辑的 `edit.agentName` 分组、对每组 `core.compose` 后调用 `core.plan(doc, group.edits)`（`src/control/core.ts:491-527`）。`unknown-agent` 在 compose 抛错时生成，且明确不键化（`:511-520`）；`writes.ts:62-69` 的 `agentMismatch` keyed 拒绝只在直接对某份文档调用 `core.plan` 时可达（例如内存旧 `plan(agentName, edits)` 先 compose 指定 agent，`src/control/client.ts:109-119`）。
- `planDirtyEdits` 只给 compose 错误保留 `group.firstIndex`（`core.ts:496-501,516-520`），没有把 `core.plan` 返回的组内 `editIndex` 映射回调用方全局下标。交错多 agent 编辑时（如 `[alpha0, beta1, alpha2]`），alpha 组第二条拒绝会报 `editIndex: 1` 而不是 `2`。
- 旧 `plan` 端口的线面实现不使用顶层 `agentName`：`/plan` 只读 `edits` 与 `cwd`（`src/dsh/host/wire.ts:350-360`），endpoint 的 `plan(edits, cwd)` 也不收 `agentName`（`src/control/endpoint.ts:249-254`）；但 HTTP 客户端仍发送 `{ agentName, edits }`（`src/control/http-client.ts:176-178`）而服务端忽略它，内存旧 `plan` 却用 `agentName` 先 compose（`client.ts:109-119`），RPC 旧 `plan` 也不带 `agentName`（`src/control/rpc-client.ts:112-116`）。这是现存的适配器语义分叉：错配 agent / 空 edits 时内存与 HTTP / RPC 行为不同。
- 提交 `commitPlan` / `commitEntry` 逐文件检查 frontmatter 再写：`invalid-content`、`not-found`（文件消失，key `fileDisappeared`）、`conflict`（磁盘既非 base 也非 content，key `changedOnDisk`）、`io-error`，随后 `atomicWriteFile`（`src/control/writes.ts:134-203`）。文档路径目前不会产出 `read-only` / `invalid-edit` 报告行。

### 2.3 registry 写路径

- `applyRegistryEdit` 是单一的读 → 解析落点 → 行级手术 → 写前校验 → 原子写流程（`src/control/registry-edit.ts:43-75`）；没有独立计划阶段，客户端当前逐笔调用它（`src/client/ui-core/registry-writes.ts:63-112`）。
- 业务拒绝有两种行的形状：`resolveEditFile` 拒绝（非法 / 保留名、目标未知、层不可用、条目缺失、只读）经 `refusalResult` 产出 `file: undefined` 的结果（`registry-edit.ts:112-184`）；进入文件后的拒绝（读失败、层解析失败、splice 的 `invalid-edit`、写后校验失败）经 `refusal` 产出带 `file` 的行（`:49-74,90-100`）。键覆盖 `invalidEdit.*`（`:124-149,201-215,268-353`）、`notFound.entryMissing`（`:162`）、`readOnly.notUserEditable`（`:169`）。
- 旧 `/registry` 把这些单笔拒绝作为报告行经 `reportResult` 输出：缺失条目 404 `not-found`、内置 / 合成只读 409 `read-only`、`invalid-edit` / `invalid-content` / `io-error` 500 `internal`（`src/dsh/host/wire.ts:381-407`；映射见 `src/control/client-errors.ts:69-96`）。旧 `/registry` 从不返回 `400 edit-rejected`：400 只用于信封 / 编辑解析失败（`wire.ts:382-388`）。
- 写成功会 `aliasRegistry.invalidate()`（`registry-edit.ts:72-74`）；endpoint 层仅在报告含至少一条成功行时推进读面令牌（`src/control/endpoint.ts:212,266-272`）。

### 2.4 HTTP 状态与错误折叠

- `statusForWriteReport` 按结果数组**首个失败行**映射：`conflict` / `read-only` → 409，`not-found` → 404，`invalid-content` / `invalid-edit` / `io-error` → 500；无失败 → 200（`src/control/client-errors.ts:69-85`）。
- `codeForReport`：404 → `not-found`；409 时只要报告中**任意**结果含 `conflict` 就返回 `conflict`，否则 `read-only`；其余 → `internal`（`:88-96`）。因此 `[read-only 行, conflict 行]` 会得到 409 + code `conflict`，而错误 `message` 仍取首个失败行（`wire.ts:403-405`；`reportOrThrow` 同理 `client-errors.ts:99-109`）。这是既有优先级，统一 apply 必须原样复用。
- `reportResult` 成功体 `{ cwd, report }`；非 200 体 `{ cwd, error: { code, message }, report }`（`src/dsh/host/wire.ts:399-407`）。`/commit` 的计划拒绝 400 体 `{ cwd, error: { code: 'edit-rejected', message }, rejections }`（`:371-376`）。信封校验失败走 `fail`，只有 `{ error: { code, message } }`、没有 `cwd`（`:409-412`）。
- 端点处理器返回的是业务数据：`plan` 返回 `{ cwd, plan }`，`commit` / `registry` 返回报告或 `plan-rejected` 联合（`src/control/endpoint.ts:75-94,114-124,249-272`）。

### 2.5 客户端适配器与 Endpoint 接缝

- `ControlClient` 冻结成员为 `snapshot` / `compose` / `chainReport` / `plan` / `commit` / `applyRegistryEdit` / `invalidate`（`src/control/client.ts:45-56`），读面能力用交叉类型补。三个适配器：内存（`client.ts:75-182`）、HTTP（`http-client.ts:49-223`）、RPC（`rpc-client.ts:155-275`）；三者都在 `test/control-client.test.ts` 的同一套件里跑。
- 内存 `commit` 计划拒绝时直接抛 `ControlClientError(400, 'edit-rejected', first.message, { rejections })`（`client.ts:121-132`）；`applyRegistryEdit` 通过 `reportOrThrow` 把报告失败折成 404 / 409 / 500（`:134-139`）。HTTP `errorFromBody` 从响应体读 `error.code` / `error.message` / `rejections` / `report`（`http-client.ts:334-342`）。RPC `controlErrorOf` 从 RemoteError details 读 `rejections` / `report`，映射 `agent-atelier/edit-rejected` → 400、`not-found` → 404、`conflict` / `read-only` → 409（`rpc-client.ts:277-313`）。
- 宿主 RPC 面由共享纯数据表 `ENDPOINT_OPERATIONS` 驱动十个操作（`src/control/endpoint-operations.ts:103-155`）；host strict descriptor 的参数 codec 直接复用 wire 的 `readEdits` / `readRegistryEdit`（`src/dsh/host/endpoint.ts:28,152-158,273-297`），`commit` / `applyRegistryEdit` 用 `assertWriteReport` 套与 HTTP 相同的状态折叠（`:370-381,444-462`）；客户端 Remote contribution 的 descriptor 也从同一张表派生（`src/dsh/client/endpoint-remote.ts:24-56`）。测试硬编码十个操作及其参数（`test/endpoint-seam.test.ts:310-352,655`；`test/control-rpc-surface.test.ts:286-315`）。
- `ControlClientError.rejections` 当前类型是 `readonly WriteRejection[]`（`client-errors.ts:20`），RPC details 类型 `AgentAtelierEditRejectedDetails` 也是 `readonly WriteRejection[]`（`src/dsh/host/endpoint.ts:61-65`）。若拒绝码集扩宽，这两处必须一起扩宽，不能只改新路由。

### 2.6 诊断键与渲染

- `diagnostic.write` 已声明 11 个 camelCode 行，含 `unknownAgent`、`unknownBlock`、`invalidField`、`unparseableFrontmatter`、`invalidEdit`、`conflict`、`invalidContent`、`ioError`、`notFound`、`readOnly`（`src/contract/diagnostics.ts:112-147`）；注释明确「规划拒绝与提交失败共用一族」（`:112`）。`WriteDiagnosticKey` 从该表机械推导（`:247`）。
- `never` 的四行不键化：`unparseableFrontmatter`（problems 拼接）、`invalidContent`（problems 拼接）、`ioError`（任意 OS 串），另有 `invalidField` 可键化但其 reason 来自四条骨架（`diagnostics.ts:116-143`；ADR-0010 后果一节 `docs/adr/0010...:25`）。`notFound` 两槽分别对应文档文件消失与 registry 条目缺失（`:144-145`）。
- 渲染点 `diagnosticText` 只在键存在且译者能翻时使用译本，否则退回 `message`（`src/control/diagnostic-text.ts:72-82`）；`PlanPreview` 明确用 `diagnosticText(t, rejection, rejection.message)` 展示拒绝（`src/client/features/editor-parts.tsx:105-110`）；registry 写管线把失败行的 `messageKey` / `params` 原样透传（`src/client/ui-core/registry-writes.ts:179-192`）。

### 2.7 路由面与浏览器类型面

- 当前路由声明共十条（`src/dsh/host/wire.ts:97-108`），`CONTROL_ROUTE_PATHS` 从该表派生（`:111`），`ui-host` 遍历该常量注册 exact 路由并统一声明宿主 `auth`（`src/dsh/host/ui-host.ts:61-94`）；新增两条路径只需进入 `ROUTE_DECLARATIONS`，并保持 `readOnlyFence: false`，即可自动继承 marker / content-type / body / body 上限围栏（`wire.ts:223-236`；`ui-host.ts:84-93`；`limits.ts:9-22`）。
- 宿主 WebServer 准入由宿主按路由 `auth` 决策：有 `connection` 服务时 `required`，完全缺席时 `anonymous`（`ui-host.ts:69,84-92`）；这是现有机制，新路由不额外实现授权（map #177 也把宿主路由准入 / 身份授权列为范围外）。
- 浏览器安全窄子入口包括 `client-errors.ts`、`http-client.ts`、`rpc-client.ts`、`endpoint-operations.ts` 等（`src/control/AGENTS.md` 的消费者方向；`src/control/http-client.ts:1-10`、`rpc-client.ts:1-11`、`endpoint-operations.ts:1-10`）；`client-errors.ts` 明确零 `node:*`、零外部运行期依赖（`client-errors.ts:1-7`）。`chunk-contracts.ts` 仅从 `control/index.ts` type-only 取类型（`src/dsh/client/chunk-contracts.ts:33-43`）。
- `src/control/endpoint.ts` 第 10 行运行期 import `node:path`，因此浏览器 / chunk 不能运行期 import 它；新「编辑联合 / 计划」类型可放 `types.ts` 或新类型模块并只做 type-only 出口，运行期辅助函数若需要则必须放进浏览器安全入口并更新矩阵。

## 3. 逐问题回答

### Q1. 统一编辑联合如何建模与校验，才能同时兼容现有文档 / registry 请求体？

**推荐**：

- 类型：`export type ChangeSetEdit = DocumentEdit | RegistryEdit`。不新增包装层，不引入 `source` / `resource` 编辑字段。九种 `kind` 无碰撞，直接判别。
- wire：新增 `readChangeSetEdits(value)`，做数组长度 `MAX_EDITS` 检查后，对每个元素：先 `isRecord`；再取字符串 `kind`，用一张以 `DocumentEditKind | RegistryEditKind` 为键的 reader 表分派到现有文档 reader（`readEdit` 的正文）或 `REGISTRY_EDIT_READERS`（`wire.ts:619-644,748-769`）。**先认 kind 再进分派**，因为现有 `readEdit` 先读 `agentName`（`:621-622`）；若先试文档 reader，合法 registry 编辑会先报缺 `agentName`。
- 错误消息：保持现有 `edits[${index}]: ${message}` 前缀与每类 reader 的既有内部消息；未知 kind 的错误列出九种允许值（新路由独有消息，不必与旧 routes 相同）。旧 `/plan` / `/commit` 仍调用 `readEdits`（文档二选一消息），旧 `/registry` 仍调用 `readRegistryEdit`（单笔 + 七种消息）。三者共享 reader 表，但不共享“允许集合”。
- 字段策略：沿用现有 reader 的“只挑已知字段、忽略额外字段”纪律；不要在新路由突然拒绝未知字段（旧 payload 可能带顶层 `agentName` 等）。重复 kind / 错配字段不是额外规则：文档编辑的 `agentName` 校验归计划阶段（见下），registry 编辑本就不带 `agentName`。
- 目标定位：统一计划不使用请求顶层 `agentName`。文档编辑按各自 `agentName` 分组；registry 编辑按名称 / source 解析落点。这样统一接口同时兼容现有 `/plan` 请求体（`wire.ts:350-360` 本来就不读顶层 `agentName`）与七种 registry 请求体（`wire.ts:762-769`）。
- `editIndex`：拒绝中的 `editIndex` 必须是**调用方传入完整数组**的下标；注册表 / 文档顺序都按原数组。不要在分组后再拿组内下标当拒绝索引（见 §4 的修复点）。
- 上限：一个 `MAX_EDITS`（200，`src/dsh/host/limits.ts:12`）与 `MAX_BODY_BYTES`（1 MiB，`:10`）覆盖并集；registry `sysPrompt` 仍受 `MAX_TEXT_LENGTH`（512 KiB，`:16`）约束。文档编辑读 `agentName` 的上限；registry 名用既有 `readRegistryName` 长度 / 字符集规则（`wire.ts:771-778`）。

**理由**：两种编辑集合的判别字段本来就正交且无碰撞；包装层会增加客户端构造 / 迁移负担，并与旧请求体不兼容。统一 reader 若复制一套校验，会与旧 route 的字段校验（尤其 `readEdit` 的 agentName 顺序、`readRegistryEdit` 的层来源表）漂移。

**被否决**：
- 包装为 `{ resource: 'document' | 'registry', edit }`：新请求体与现有客户端 / 旧 payload 都要改写，且与“旧 /plan /registry 请求体兼容”目标冲突。
- 给每条编辑加 `source`：与 `kind` 重复，且会泄漏到拒绝 / 报告；判别不需要它。
- 在新路由直接复用 `readEdits` 再 fallback `readRegistryEdit`：错误消息与读取顺序失控，且 `readEdits` 对整数组做结构假设。
- 把旧 `/plan` / `/commit` / `/registry` 也放宽成并集：改变旧路由的 400 校验边界与拒绝种类，违反兼容。

### Q2. 拒绝 / 失败码、诊断键与 HTTP 状态如何统一或并存，旧客户端与测试如何保持零行为漂移？

**推荐**：

- **码集按生命周期并存，拒绝码扩为计划阶段并集**：`WriteRejectionCode` 扩为 `unknown-agent | unknown-block | invalid-field | unparseable-frontmatter | invalid-edit | invalid-content | not-found | read-only | io-error`；`WriteFailureCode` 保持现六码，`conflict` 只属提交失败。不要再新造 `ChangeSetRejection` 第二类型。这样 `WritePlan.rejections`、`ControlClientError.rejections`、RPC details `rejections` 都用同一形状与同一扩宽后的码域。
- **`invalid-edit` 语义固定为「编辑本身无法在目标资源上执行」**：registry 的名字 / 保留名 / 目标未知 / 层不可用 / 段缺失 / 条目不在地 / 重名 / splice 失败继续用 `invalid-edit`（保留全部 `invalidEdit.*` 键）；文档侧目前不发射它，继续保留字面量为将来文档侧编辑语义留位，不要把 `unknown-block` / `invalid-field` 改归类到它。它出现在计划阶段时是 `WriteRejection.code`；在旧 `/registry` 投影的报告行里仍是 `WriteFailureCode.invalid-edit`。新统一 apply 不应在报告行再产生 `invalid-edit`（这类问题在重新计划时已是拒绝）。
- **跨资源区分不加 `source`**：计划拒绝由 `editIndex` → 请求里的 edit → `kind` 判别资源；报告行由 `file` 判别。为兼容旧 `/registry` 投影，`WriteRejection` 增加可选 `file?: string`：registry 计划拒绝在已解析出目标文件时携带它（读失败 / 层解析失败 / splice 拒绝）；`resolveEditFile` 阶段的拒绝不携带；文档拒绝不携带。旧 `/plan` 适配器输出不含 `file`。
- **诊断键完全沿用 `diagnostic.write.*`**：不新增家族、不新增键、不改 slot。registry 计划拒绝原样沿用 `invalidEdit.*`、`notFound.entryMissing`、`readOnly.notUserEditable`；文档拒绝沿用 `unknownAgent.agentMismatch`、`unknownBlock.noFrontmatterBlock`、`invalidField.*`、`unparseableFrontmatter: never`。`unparseable-frontmatter` / `invalid-content` / `io-error` 与 compose 失败的 `unknown-agent` 继续不键化（拼串或任意串，ADR-0010 后果；`core.ts:511-520`）。`message` 必须始终保留，`diagnosticText` 消费点不改；`WriteDiagnosticKey` 类型不需要改。
- **HTTP 状态**：新 apply 的计划拒绝一律 400 `edit-rejected`（`error.code` 固定，语义码在 `rejections[].code`）；报告失败继续走 `statusForWriteReport` / `codeForReport`：首失败行决定 409 / 404 / 500，409 时任一 `conflict` 行决定 `conflict` 否则 `read-only`，错误 `message` 仍是首失败行。不要引入 207、422 或按最严重级别重排。
- **客户端**：`ControlClientError` 结构不变（已有 `status` / `code` / `rejections` / `report`），只需接受扩宽后的 `WriteRejection`；`reportOrThrow` 仍只抛首个失败行消息，不复制 wire 折叠。`rowsFromError` 沿用当前逻辑对 409 / 5xx 保留报告行；但注意现有 `rowsFromError` 对 400 会折成单行 `invalid-edit`（`registry-writes.ts:148-160,199-213`），新 apply 的 400 `edit-rejected` + `rejections` 若直接进旧 writer 会丢掉语义码——这是客户端 04/05 迁移的明确影响（见 §6）。

**旧客户端 / 测试零漂移边界**：旧 `/plan` 的 200 响应与拒绝对象字段不变（文档拒绝不新增 `file`；`WriteRejection` 类型扩宽不影响运行时字节）；旧 `/commit` 的 400 / 404 / 409 / 500 体不变；旧 `/registry` 的 200 报告与 404 / 409 / 500 错误体不变，详见 §5 兼容矩阵。类型层面，扩宽 `WriteRejectionCode` 是纯加性变更，仓内没有对拒绝码做穷举 switch 的旧消费者（活代码仅 `writes.ts` 用 `WriteRejectionCode` 参数、`client-errors.ts` 用失败码 switch）。若外部消费者需要穷举，扩走的是公开类型但仍是兼容的语义扩展。

**被否决**：
- 把拒绝码与失败码合并为一张表、让计划拒绝也能是 `conflict`：`conflict` 只能在提交时由磁盘状态产生，放进计划码会诱导 caller 等待无法出现的拒绝。
- 为 registry 拒绝另造 `ChangeSetRejectionCode` / `ChangeSetRejection`：会让 `rejections` 在 `ControlClientError`、RPC details、旧 adapter 投影、UI 四处出现两套形状，违背统一接缝。
- 给每条拒绝或结果加 `source: 'document' | 'registry'`：与 `editIndex` / `file` 冗余，且旧 `WriteFailure` 行会被迫增加字段、破坏旧响应字节。
- 新建 `diagnostic.changeSet.*` 族：`diagnostic.write` 已声明按 code 共用一个 family（`diagnostics.ts:112`），新族会让词典、闭集与渲染点都多一套。
- 把 `unparseable-frontmatter` / `invalid-content` / `io-error` 键化以“统一诊断”：它们要么是拼接串、要么是任意 OS 串，闭集已明确为 `never`（`diagnostics.ts:124-143`）；键化需改契约与大量断言，且违背 ADR-0010。

### Q3. 新路由的响应信封怎样让文档管理内核与 registry 写反馈都能直接消费？

**推荐契约**：

```ts
export type ChangeSetEdit = DocumentEdit | RegistryEdit

export type ChangeSetPlanEntry =
  | { readonly resource: 'document'; readonly file: string; readonly content: string; readonly blockIds: readonly BlockId[]; readonly baseText: string }
  | { readonly resource: 'registry'; readonly file: string; readonly content: string; readonly baseText: string }

export interface ChangeSetPlan {
  readonly entries: readonly ChangeSetPlanEntry[]
  readonly rejections: readonly WriteRejection[]
}
```

- `POST /agent-atelier/change-set-plan` 请求 `{ edits: ChangeSetEdit[], cwd? }`；成功 **200** `{ cwd, plan: { entries, rejections } }`。计划拒绝是数据，不写盘；未知 agent、registry 条目缺失 / 只读等都在 `rejections`，不是 4xx。
- `POST /agent-atelier/change-set-apply` 请求同形；成功 **200** `{ cwd, report }`；计划拒绝 **400** `{ cwd, error: { code: 'edit-rejected', message }, rejections }`；报告失败 **404 / 409 / 500** `{ cwd, error: { code, message }, report }`。不加新信封、不加 `plan` 字段、不改 `report.results` 行形状。
- 计划条目带 `resource` 判别：文档管理内核可直接筛 `resource === 'document'` 渲染现有块 / 文件预览（并保留 `blockIds`）；registry 消费方筛 `resource === 'registry'` 得到逐层文件 `{ file, content, baseText }`。**报告保持 `WriteReport` 逐文件行语义**（成功 / 失败行、每文件一行），因为旧 `/commit` 字节与 `registry-writes` 行模型都以它为输入。若 #188 的预览 / 提交语义研究采纳给条目 / 报告行补归属（`editIndexes` 或等价字段），只允许作为新路由的**加性字段**，旧 `/commit` / `/registry` 适配器必须剥离后再输出；不改成逐编辑结果行。
- 旧 `/plan` 适配器把 `ChangeSetPlanEntry` 的 document 分支投影为旧 `WritePlanEntry`（去掉 `resource`，保持字段 `file, content, blockIds, baseText` 顺序）；旧 `/registry` 适配器不暴露计划，只按 §5 投影报告行。这样新路由可同时被新消费方与旧管理内核的形状理解，旧路由字节不漂移。
- 旧 `/commit` 与新 apply 的报告失败信封、错误码与状态完全一致；文档管理内核现有的 `ControlClientError.report` / `rejections` 字段即可消费。registry 写反馈若仍用旧 `RegistryWriteOutcome.rows`（逐编辑 `editIndex`，`chunk-contracts.ts:173-178`），需在客户端 04/05 迁移时决定如何把逐文件报告映回逐编辑行；不应为了让旧 writer 直接吃新 apply 而把新 apply 报告改成逐编辑。
- 与 #188 预览 / 提交语义研究衔接：若地图采纳其「plan 返回不透明 `base`、apply 带可选 `base`，不匹配返回 409 `stale-plan`」方案，新 apply 需增加一个**新旧路由都未使用过的**错误码 `stale-plan`（REST 409，RPC `agent-atelier/stale-plan`，body 不带 `report`），其优先级在计划拒绝判断之前；这属于新路由的加性错误码，不改变旧路由与报告状态折叠，也不与本文的 400 `edit-rejected` / 404·409·500 报告映射冲突。本文的拒绝码 / 报告契约与之兼容。

**典型组合预期结果**（详见 §6）：
- 混合成功：plan 200 两条 `entries`（document / registry 各一）且 `rejections: []`；apply 200 `report.results` 每文件一行 `{ ok: true, file }`。
- 任一计划拒绝：plan 200（rejections 带全局 `editIndex`）；apply 400 `edit-rejected`，`rejections` 原样，磁盘零改动。
- 多文件提交失败（如文档 `conflict` + registry `io-error`）：apply 非 2xx，状态取首个失败行；报告行全部保留供逐文件反馈。

**理由**：两个消费方已经围绕 `WritePlan` / `WriteReport` / `ControlClientError` 形成稳定契约；新路由若发明第三套信封，客户端、wire、RPC、旧路由适配都要多一层。逐文件报告是 map #177 已定范围，不能为了旧 registry 的逐编辑 loop 模型回退。

**被否决**：
- 新 apply 返回 `{ plan, report }` 或逐编辑结果数组：与 map 的逐文件报告和旧信封冲突，客户端要两套解析。
- 给新 apply 的 registry 拒绝保留旧 `/registry` 的 404 / 409 状态：那会让“计划任一拒绝阻断整集”出现多套状态语义，并让混合集无法用单一 `edit-rejected` 表达；旧兼容由 `/registry` adapter 承担。
- 在报告行加 `resource` 或 `editIndex`：旧 `/commit` 字节会变，且 `registry-writes` 的逐编辑映射不是 wire 层能统一解决的。

### Q4. 旧路由 adapter 与新路由实现如何共用一套规则，且不在 wire / 客户端复制第二套校验或状态折叠？

**推荐**：

- **控制域内单一统一实现**：在 `src/control/` 内新增统一变更集 module（纯计划 + 逐文件提交 + 引用的层解析 / 行级手术 / 整层校验），对外提供 `ChangeSetEdit` 计划与 apply；`ControlCore` 增加相应入口（或等价模块函数，由实施票定签名），旧 `plan` / `commit` / `applyRegistryEdit` 与 `ControlHandler` 旧方法改为调用它后做形状投影。统一实现拥有：分组 / 顺序 / 文档 compose / 块与字段校验 / registry 落点与 splice / 整层校验 / baseText 冲突 / 原子写 / 写后失效。
- **adapter 只做输入窄校验与形状投影**：旧 wire 路由继续用现有 `readEdits` / `readRegistryEdit`（`wire.ts:607-617,762-769`）做信封校验；新路由用 `readChangeSetEdits`。旧 wire 的 `/plan` / `/commit` / `/registry` handler 不重新实现领域规则，只调用共享 handler / core 并序列化；状态折叠继续调用 `statusForWriteReport` / `codeForReport`（`wire.ts:399-407`），RPC 继续调用 `assertWriteReport`（`host/endpoint.ts:370-381`），客户端继续 `reportOrThrow`（`client-errors.ts:99-109`）。
- **旧 `/registry` 的关键投影**：单笔调用统一计划（`[edit]`）→ 若有拒绝，把拒绝行 `{ file: rejection.file, code, message, ...messageKey, ...params }` 包成 `WriteReport` 经 `reportResult` 返回：`not-found` → 404，`read-only` → 409，`invalid-edit` / `invalid-content` / `io-error` → 500 `internal`；不把 `400 edit-rejected` 暴露给旧客户端。若无拒绝，走统一 apply 的报告。`file` 字段由统一拒绝携带，adapter 不得再次调用层解析来猜文件。
- **RPC 面**：旧 RPC 方法保持签名与错误码（`edit-rejected` / `not-found` / `conflict` / `read-only` / `unavailable` / `internal`；`host/endpoint.ts:61-76,350-381`）；新增的两个操作（建议名 `changeSetPlan` / `changeSetApply`）放入 `ENDPOINT_OPERATIONS`，新增参数种类 `changeSetEdits` 与 `typeSymbol`（如 `dsh-agent-atelier#change-set-edits`），host strict codec 复用 `readChangeSetEdits`，结果 strict codec 校验 `{ cwd, plan }` / `{ cwd, report }` / 400 details。客户端 `rpc-client.ts` 与 `endpoint-remote.ts` 从同一张表派生，不在客户端另写参数校验。
- **三个客户端适配器**：`ControlClient` 增加统一方法（建议 `planChangeSet(edits, options?)` / `applyChangeSet(edits, options?)`）；内存适配器调用统一实现并复用同一投影 / 错误折叠；HTTP 适配器 POST 新路径并复用 `errorFromBody`；RPC 适配器调用新增 Remote 方法并复用 `controlErrorOf`。旧 `plan` / `commit` / `applyRegistryEdit` 保留为委托：内存旧 `applyRegistryEdit` 必须先经旧 registry 投影保持 404 / 409 / 500，**不能直接委托到新统一 apply 再把 400 抛出去**；HTTP / RPC 旧方法继续打旧路由 / 旧 RPC 操作（它们本身就是服务端 adapter）。
- **共享契约套件**：扩展 `test/control-client.test.ts`，三个适配器跑同一套统一 plan/apply 用例与旧方法兼容用例。修正现有内存旧 `plan(agentName, edits)` 与 HTTP / RPC 的语义分叉（见 §2.2）：推荐内存旧 `plan` 也按 `edits` 的 `agentName` 分组（与 wire 一致），并补 `plan(agentName, [])` 与 `plan('alpha', [edit for beta])` 两个跨适配器用例；若地图要求保留旧内存错配行为，则必须在套件里显式写特例并说明它是唯一的非 wire 语义，但这正是本图要消除的第二套规则。

**理由**：旧路由的差异只在输入契约（单笔 / 批、各自 kind 集合）与输出投影（旧 `/registry` 把拒绝折成报告行）；它们不共享的是信封，不是业务规则。把校验留在 wire 各自的窄 reader、把状态折叠留在 `client-errors.ts` 一处，既满足旧字节兼容，也满足「不在 wire / 客户端复制校验或状态折叠」。

**被否决**：
- 旧路由保留旧实现、新路由另写一套计划 / 提交：会被同批编辑顺序、restart 重计划、状态映射的分叉拖垮；map 已明确旧路由是统一 module 的 adapter。
- 让旧 `/registry` 直接调用新 apply 并把 400 `edit-rejected` 原样返回：缺失 model 的旧客户端从 404 变 400，且 `registry-writes.rowsFromError` 会把 400 折成 `invalid-edit` 单行，语义丢失。
- 在 wire 里把 registry 计划拒绝码直接映射成 HTTP 状态（`not-found` → 404 等）：新路由必须遵守“计划拒绝 400”的统一语义；状态映射只留给报告和旧 `/registry` 投影。
- 让旧 adapter 再次 `resolveEditFile` 来补 `file`：第二套落点解析会与统一 module 漂移；带 `file` 的拒绝已足够。
- 把统一方法只加在 HTTP 适配器上：`ControlClient` 是三个适配器共同端口，RPC 默认面会缺能力（且 `test/control-client.test.ts` 的三适配器套件要求同契约）。

## 4. 推荐规则汇总（实现 / 规格 / 地图影响）

### 4.1 类型与契约落点

1. `src/control/types.ts`：新增 `ChangeSetEdit`、`ChangeSetPlanEntry`、`ChangeSetPlan`；扩宽 `WriteRejectionCode`（加上 `invalid-content` / `not-found` / `read-only` / `io-error`）；`WriteRejection` 加可选 `file`；`WriteFailureCode` 不变。`src/control/index.ts` 以 type-only 导出新类型（模式同现有 `:190-221` 的 `export type { ... }`）。
2. 诊断闭集无需改 `src/contract/diagnostics.ts`；`WriteDiagnosticKey` 复用。若实施中发现必须新增骨架，先按闭集流程加槽位 / 词典 / 守卫，而不是在路由里写裸字符串键。
3. 控制域新增统一模块；`ControlCore` 可加 `planChangeSet` / `applyChangeSet`（或模块函数，和 `planDirtyEdits` 同层），旧 `plan` / `commit` / `applyRegistryEdit` 保留并委托。`ControlHandler` 增加 `changeSetPlan` / `changeSetApply`，旧 `plan` / `commit` / `registry` 保留旧返回类型。
4. `planDirtyEdits` 的分组必须把 `core.plan` 返回的每个 `WriteRejection.editIndex` 从组内下标映射到调用方全局下标（记录每组下标映射，或按全局索引直接计划）；`unknown-agent` compose 失败仍取该组首个全局索引（`core.ts:496-520`）。补交错多 agent 回归测试。
5. 统一计划拒绝的 `editIndex` 按完整输入数组计；计划条目 / 报告行按文件计，不要求每编辑一行。

### 4.2 路由 / 状态映射规则

| 场景 | `/change-set-plan` | `/change-set-apply` | 旧路由行为（必须保持） |
| --- | --- | --- | --- |
| 信封 / 读取失败（非数组、>200 条、非法 kind、坏 cwd 非字符串、坏 marker / content-type / body 过大） | 400 `invalid-request`（marker / size 由 dispatcher） | 同左 | `/plan` / `/commit` / `/registry` 既有 400 / 403 / 405 / 413 / 415，消息不变 |
| 计划有任一拒绝（文档或 registry） | 200 `{ cwd, plan }`，`rejections` 数据 | 400 `{ cwd, error: { code: 'edit-rejected', message: rejections[0].message }, rejections }`，不写任何文件 | `/plan` 200 同；`/commit` 400 同形；`/registry` 不用 400，投影为单行报告 → 404 / 409 / 500 |
| 计划无拒绝，全部写成功 | 200 `{ cwd, plan }` | 200 `{ cwd, report }`，每文件 `{ ok: true, file }` | `/commit` 200 同；`/registry` 200 单文件成功行 |
| 计划无拒绝，提交有失败 | — | `reportResult` 状态：404 / 409 / 500 `{ cwd, error: { code, message }, report }`；首失败行定状态，409 时任一 conflict 行定 `conflict` | `/commit` 同；`/registry` 旧路径同样经 `reportResult` |

- 新 apply 的 400 计划拒绝沿用 `/commit` 的 `error.code = 'edit-rejected'` 与 `error.message = first?.message ?? 'edit rejected'`（`wire.ts:371-376`）；语义码只看 `rejections[].code`，不要另造顶层 `not-found` / `read-only` 错误码。
- 新路由的 200 / 400 plan-rejected / 报告错误体都带 `cwd`（按软边界归一后的值）；信封校验失败保持无 `cwd` 的 `fail` 形状（`wire.ts:409-412`）。cwd 归一由 `normalizeEndpointCwd` 唯一实现（`endpoint.ts:191-197`；`wire.ts:601-605`）。
- 新 routes 在 `ROUTE_DECLARATIONS` 中 `methods: ['POST']`、`readOnlyFence: false`；加入 `CONTROL_ROUTE_PATHS` 后 `ui-host` 自动注册 exact 路由并声明 `auth`（`wire.ts:97-111`；`ui-host.ts:84-93`）。`READ_ONLY_ROUTES` 仍只含三条 GET；GET 新路径由 dispatcher 返回 405 `method-not-allowed`（`wire.ts:219-221`）。
- 端点处理器的新 apply 应在报告含至少一条成功行时推进读面令牌（复用 `reportChanged`，`endpoint.ts:212,261-271`）；计划与纯拒绝不推进（符合现有语义与测试 `test/control-client.test.ts:232-250` 的写令牌约定）。

### 4.3 旧路由兼容矩阵（字节级关注点）

| 旧入口 | 请求校验（不得放宽） | 委托统一实现的方式 | 响应 / 状态保持 | 必须回归的字节点 |
| --- | --- | --- | --- | --- |
| `POST /plan` | `readEdits`（仅两种文档 kind；`edits` 前缀消息） | 统一计划文档编辑 → 投影旧 `WritePlan`（`WritePlanEntry` 四字段、拒绝原字段） | 200 永远（即使 rejections）；拒绝不 404；校验失败 400 | 空 edits、`unknown-agent`（compose 失败无 key）、`unknown-block`、`invalid-field` 四骨架、`unparseable-frontmatter`、净零无 entry；拒绝对象字段顺序 |
| `POST /commit` | `readEdits` | 统一 apply 文档编辑；plan-rejected 形状不变 | 200 报告；计划拒绝 400 `edit-rejected` + rejections；报告失败 404 / 409 / 500 + report | 400 `error.code` / `message` / `rejections[0].code`；`conflict` → 409 `conflict`；只读 mock → 409 `read-only`（`test/host-wiring.test.ts:268-334`） |
| `POST /registry` | `readRegistryEdit`（`edit` 单笔；七种 reader 错误消息） | 对 `[edit]` 调统一计划：拒绝 → 旧单行 `WriteFailure` 报告再 `reportResult`；无拒绝 → 统一 apply 报告 | 200 单文件报告；缺失条目 404 `not-found`；只读 409 `read-only`；`invalid-edit` / `invalid-content` / `io-error` 500 `internal`；**永不 400 `edit-rejected`** | 拒绝行 `file` 是否为 undefined（resolve 拒绝 vs 文件内拒绝）、`messageKey` / `params` 是否存在与字段顺序、`error.message` 取首失败行 |
| RPC 旧 `plan` / `commit` / `applyRegistryEdit` | host strict codec 仍用 `readEdits` / `readRegistryEdit` | 同旧 handler 方法；`assertWriteReport` 不变 | RemoteError code 集合不变（`edit-rejected` / `not-found` / `conflict` / `read-only` / `internal` / `unavailable`） | `AgentAtelierEditRejectedDetails` / details.report / details.rejections 形状（`host/endpoint.ts:55-76,444-462`） |
| 内存旧 `plan` / `commit` / `applyRegistryEdit` | 端口签名不变 | 委托统一实现 + 各自旧投影 | `commit` 400 `edit-rejected`；`applyRegistryEdit` 404 / 409 / 500（不是 400）；`plan` 因 `agentName` 分叉需对齐（见 §3 Q4） | 三适配器套件 `test/control-client.test.ts:253-344`；新增旧方法兼容用例 |

**字节级验证建议**：旧 `/plan`、`/commit`（200 / 400 / 409）、`/registry`（200 / 404 / 409 / 500）各挑典型请求，对 `JSON.stringify(result.body)` 做黄金断言（不仅 `toEqual`），覆盖 `file: undefined` 与可选 `messageKey` / `params` 的省略行为；旧 route 的请求校验错误消息单独保持现有 `test/host-wiring.test.ts:502-549` 断言。

### 4.4 诊断键与文案延续

- 所有新拒绝 / 失败都携带原有 `message`；能键化的继续带 `messageKey` + `params`（registry `invalidEdit.*` / `notFound.entryMissing` / `readOnly.notUserEditable`；doc `unknownAgent.agentMismatch` / `unknownBlock.noFrontmatterBlock` / `invalidField.*`）。
- `unparseable-frontmatter`、`invalid-content`、`io-error`、compose 失败 `unknown-agent` 保持无 key；不得为了让新 UI 好看而在新路由临时拼接新键或把 key 塞进 `message`（ADR-0010 第 1、2 条）。
- 渲染点继续 `diagnosticText(t, rejection, rejection.message)`；新统一计划若被客户端新 UI 消费，仍走同一函数。当前 `PlanPreview` 的 `code` Tag 会直接显示新码值（如 `not-found` / `read-only`），其本地化展示属于 UI 迁移票，不在服务端本图。

### 4.5 浏览器 / 类型 / RPC 影响

- `ControlClient` 新方法返回 `ChangeSetPlan` / `WriteReport`，错误继续 `ControlClientError`；这些类型可经 `src/control/index.ts` type-only 引用，不进服务端运行期。
- `chunk-contracts.ts` 目前只定义 `RegistryWriteRow` / `Outcome` / `Handler`（`chunk-contracts.ts:162-204`）；本图不要求改 chunk 契约。若 04/05 票以后需要统一写 handler，只能加 type-only 形状与回调，不把统一服务端 module 引入 chunk。
- 若需要运行期「是否 registry 编辑」判别，放到浏览器安全窄子入口并登记 `scripts/checklist/matrix.mjs` / `self-test.mjs`（参照 `diagnostic-text.ts` 的入口处理），不要在 `http-client.ts`、`rpc-client.ts` 或 chunk 内再写一份 kind 列表。
- 新增 RPC 操作时同步：`endpoint-operations.ts` 的表与 `EndpointParameterKind` / `ENDPOINT_PARAMETER_TYPE_SYMBOLS`、`host/endpoint.ts` 的 `parameterCodecs` / `resultCodecs` / `HostEndpointService`、`rpc-client.ts` 的 `AgentAtelierRpcNamespace` 与实现、`dsh/client/endpoint-remote.ts` 自动派生；并更新 `test/endpoint-seam.test.ts:310-352,655`、`test/control-rpc-surface.test.ts:286-315`、`test/control-client.test.ts:80-107` 的十个操作清单。

## 5. 典型组合预期结果与拒绝规则示例

1. **混合成功（索引 0 文档，索引 1 registry）**
   - 请求：`[ { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }, { kind: 'setAvailable', modelName: 'gpt5', available: false } ]`
   - plan：200 `{ cwd, plan: { entries: [document 条目, registry 条目], rejections: [] } }`；目标文件分别为 agent 文档与 `registry.yaml`，都不落盘。
   - apply：200 `{ cwd, report: { results: [{ ok: true, file: <docPath> }, { ok: true, file: <registryPath> }] } }`；两个文件同时更新；成功写后读面令牌推进。
2. **混合计划拒绝（未知 agent + 缺失 registry 条目）**
   - 请求：索引 0 文档编辑 `agentName: 'ghost'`，索引 1 `{ kind: 'setAvailable', modelName: 'ghost', available: false }`。
   - plan：200；索引 0 拒绝 `{ code: 'unknown-agent', editIndex: 0, message: 'unknown agent: "ghost"' }`（compose 失败，无 key / 无 file）；索引 1 拒绝 `{ code: 'not-found', editIndex: 1, message: 'registry has no entry named "ghost"', messageKey: 'diagnostic.write.notFound.entryMissing', params: { name: 'ghost' } }`（无 file）。
   - apply：400 `{ cwd, error: { code: 'edit-rejected', message: '<索引 0 的 message>' }, rejections: [上述两条] }`；磁盘不变。
3. **registry 只读 / 条目缺失在新旧入口的差异**
   - `setAvailable` 目标为内置 / 合成模型：plan 拒绝 `{ code: 'read-only', messageKey: 'diagnostic.write.readOnly.notUserEditable', params: { source: ... }, editIndex }`；新 apply 400 `edit-rejected`（语义码看 `rejections[].code`）。
   - 同一编辑打旧 `POST /registry`：200 以外而是 409 `{ cwd, error: { code: 'read-only', message }, report: { results: [{ ok: false, file: undefined, code: 'read-only', ... }] } }`；缺失条目同理 404 `not-found`。这是有意的兼容投影，不是新 apply 的状态。
4. **报告混合失败（进入提交后）**
   - 若文档文件在重新计划与落盘之间变化，`commitEntry` 产出 `conflict` 行（`writes.ts:161-170`）；若另一 registry 文件写入 `io-error`，报告两行按结果顺序排列。
   - 若首失败是 `conflict`、后续有 `io-error`：409 `conflict`；若首失败是 `io-error`、后续 `conflict`：500 `internal`；若首失败是 `not-found`、后续 `conflict`：404 `not-found`。错误 `message` 始终取首失败行，`report.results` 全量保留。
   - 若测试 / 旧投影构造出 `[read-only 行, conflict 行]`：409，`codeForReport` 返回 `conflict`，`message` 仍可能来自 `read-only` 行——沿用既有 helper，勿“修正”为另一套优先级。
5. **新旧客户端调用同一 registry 编辑**
   - `client.planChangeSet([registryEdit])` / `applyChangeSet([registryEdit])` 走新语义（缺失条目：plan 数据拒绝，apply 400 `edit-rejected`）；`client.applyRegistryEdit(registryEdit)` 保留旧语义（404 / 409 / 500 的 `ControlClientError`）。两条路都通过共享控制域实现，不在客户端各写规则。

## 6. 测试要点

1. **统一校验**：`readChangeSetEdits` 接受九种 kind（两种文档 + 七种 registry），保留各自既有字段错误消息与 `edits[i]:` 前缀；拒绝未知 kind、非数组、超过 `MAX_EDITS`、非对象、错配必填字段。旧 `/plan` / `/commit` 仍拒绝 registry 编辑，旧 `/registry` 仍拒绝文档编辑或数组（`test/host-wiring.test.ts` 的 `EDIT_CASES` / `REGISTRY_CASES` / `FIELD_VALUE_CASES` 扩展新路由对应项）。
2. **计划语义**：混合计划的 entries 含两类文件、rejections 的 `editIndex` 为全局索引（含交错多 agent / 多 registry 的回归）；plan 不改磁盘、不推进令牌。
3. **拒绝阻断**：任一混合计划拒绝 → apply 400 `edit-rejected` + 原 `rejections`，磁盘与令牌均不变；拒绝通过 HTTP（`errorFromBody.rejections`）、RPC（details.rejections）、内存（构造参数）三条路都保真。
4. **状态映射**：对 `statusForWriteReport` / `codeForReport` / `reportResult` 做组合表测试（全成功、单失败各码、首失败顺序、任一 conflict 提升、message 取首失败）；新 apply 与旧 `/commit` 共用同一结果。
5. **旧路由字节兼容**：§4.3 的黄金 JSON 断言；旧 `/registry` 拒绝行的 `file` 有无、`messageKey` / `params` 省略、404 / 409 / 500 状态与 `error.code`；旧 RPC details 形状。
6. **RPC / descriptor**：新增两个操作的 `ENDPOINT_OPERATIONS` 参数顺序（`edits`, `cwd`）、typeSymbol、resultCodecKey、cancellation；`test/endpoint-seam.test.ts:310-352,655`、`test/control-rpc-surface.test.ts:286-315` 更新操作清单；strict codec 复用的校验测试与 REST 同值。
7. **三适配器共享套件**：新 `planChangeSet` / `applyChangeSet` 的内存 / HTTP / RPC 三适配器同结果、同错误状态 / code / rejections / report、同写令牌推进；旧 `plan` / `commit` / `applyRegistryEdit` 旧用例全绿；补内存旧 `plan` 的空 edits / 跨 agent 用例（对齐 wire）。
8. **路由面**：`CONTROL_ROUTE_PATHS` 含两个新路径；host row 自动注册并继承 `auth`（`test/host-wiring.test.ts:639-647`）；新路径缺 marker 403、非 JSON 415、超体 413、GET 405；不进入 `READ_ONLY_ROUTES`。
9. **诊断 / i18n**：无新增 key 时闭集与 `zh.ts` / `en.ts` 不动；`test/i18n-diagnostic-emit.test.ts` 的 `agentMismatch` 等发射点仍由直接 `core.plan` 覆盖。若新增任何 key / code，必须同步闭集、词典、`test/i18n-*` 与静态守卫。
10. **静态与浏览器边界**：`pnpm run check`（含 `tsc --noEmit`、矩阵、自测）；新增浏览器窄入口（若有）必须更新依赖矩阵与 self-test；chunk 只 type-only 引用新类型。

## 7. 风险与待裁决

1. **RPC 是否纳入本图**：map #177 与票 #189 写「两个适配器」，但活代码是三个适配器 + 双兼容 `ControlHandler` + RPC 操作表。若为图省事只给 HTTP / 内存加统一方法，RPC 适配器会在 `ControlClient` 必选方法上缺项，且「客户端只走统一接口」在默认 RPC 面不成立。建议 map 明确把 RPC 面纳入本图（新增两个操作），并修正文档 / 测试中的“十个操作”计数。
2. **旧 `/registry` 的语义差是真实的**：统一 apply 对 registry 计划拒绝给 400 `edit-rejected`，旧 `/registry` 给 404 / 409 / 500 report；且现有 `registry-writes.rowsFromError` 会把 400 折成单行 `invalid-edit`（`registry-writes.ts:148-160,199-213`）。在新统一 apply 被 UI 采用前，必须由客户端管理内核 / 集合接缝票处理 rejection 与逐文件报告映射；本图不能把旧 writer 直接切到新 apply 当作“无迁移成本”。
3. **`editIndex` 全局化会改变一个旧 `/plan` 边缘**：交错多 agent 编辑下旧行为是组内下标，修正后是调用方全局下标。这是按契约注释（`types.ts:142-143`）修 bug；map 接受后需在旧路由兼容测试里明确此边缘为有意修正，其余旧路由输出逐字节不变。
4. **registry 提交阶段是否新增 `conflict`**：旧 `applyRegistryEdit` 读完即写，没有 baseText 冲突报告行；统一 apply 若对所有文件做冲突检测（map 的「冲突检测与报告纪律」），旧 `/registry` 的并发窗口理论上会新出现 409 `conflict`（旧 vocabulary 已有该码但 registry 路径此前不可达）。这属于 #188 的一致性与冲突研究范围；#189 只确认状态折叠可表达它，兼容矩阵需标注「并发变更时可达、非普通路径」。
5. **`io-error` 作为计划拒绝是否可接受**：建议保持计划不抛领域异常（与 `planDirtyEdits` 把 compose 错误折成拒绝一致），把 registry 读失败作为 `io-error` 拒绝；新 apply 对它给 400 `edit-rejected`，旧 `/registry` 投影为 500 `internal`。若实施票认为磁盘故障应直接 500 而不带 `rejections`，需在实现前裁决；本文推荐前者以维持“计划数据化、拒绝阻断”的统一语义。
6. **内存旧 `plan(agentName, edits)` 的 `agentName` 语义**：当前内存与 HTTP / RPC 对错配 / 空 edits 不一致（§2.2）。推荐对齐 wire（按编辑的 `agentName` 分组）并补三适配器回归；若为保持旧内存行为而保留特例，必须在共享套件注明它是唯一例外，且与「旧方法委托同一 module」冲突，需 map 裁决。
7. **计划条目 `resource` 标签与局部性**：推荐的新 `ChangeSetPlanEntry` 是新路由独有形状，旧 `/plan` 适配器必须显式投影（不得直接透传）；若实施票更倾向资源无关的通用条目，需同时解决旧 `PlanPreview` 的 `blockIds` 与两类消费方的判别，工作量不低于带标签，本文不推荐。
8. **文档键 `agentMismatch` 的可达性**：统一计划按编辑 `agentName` 分组，线面上文档 `unknown-agent` 来自 compose 失败（无 key）；`agentMismatch` 仍由直接 `core.plan(doc, edits)` / 内存旧方法覆盖。不要把 `planDirtyEdits` 的 compose 失败强行键化成 `agentMismatch`（服务器不解析异常文本，且 ADR-0010 已记录这条不键化边界）。
9. **状态优先级与同批 #188 研究的分歧（需地图裁决）**：本文从「旧路由字节级兼容 + map 沿用既有状态映射」出发，推荐继续用 `statusForWriteReport` / `codeForReport` 的既有规则（首失败行定状态，409 时任一 conflict 定 code），并在测试里钉住其混合组合；同期 #188 预览 / 提交语义研究提出「任一 conflict / read-only → 409、否则任一 not-found → 404、否则 5xx」的全局确定性优先级，理由是现有状态与 code 取自不同失败行。若地图采纳后者，必须把旧路由混合报告的响应变化视为**显式行为变更**（并更新旧路由兼容断言），不能只让新路由用新规则而旧路由留旧规则——那会制造第二套状态折叠。本文不推荐在未裁决前改 `statusForWriteReport` / `codeForReport`。
10. **条目归属字段的命名与归属**：同批批次语义研究 #187 也要求 `file ↔ editIndices` 映射，本文不反对在新路由的计划条目与报告行加同一归属字段（建议统一为 `editIndexes`，拒绝仍用 `editIndex`），但只能加在新路由形状上、由旧路由适配器剥离；本票的拒绝码、状态、逐文件报告规则不受其影响，具体字段名 / 是否必填留给 #187/#188 与地图统一裁决。

## 8. 边界提醒（不替其他地图做决定）

- 不决定 #178 的健康观测 / 组折叠事实，也不决定 #179 的继承落点；本文只把它们当作 registry 计划 / 拒绝的既有共享输入，不改其语义。
- 不决定同批编辑内的依赖、顺序、合并（如 addModel 后 setSysPrompt、组开关、删除后引用）——那是 #187 同批依赖 / 归并研究；本文只定跨资源契约、码 / 键 / 状态与旧路由兼容，并指出统一计划必须维持全局 `editIndex` 与计划阶段拒绝阻断。
- 不决定预览 / 提交之间过期计划的版本化 / 重试 / 幂等协议（#188 方向）；本文只明确 apply 重新计划后仍有拒绝 → 400 且不写，冲突报告沿用既有状态映射，并记录与 #188 状态优先级提案的分歧。
- 不决定客户端管理内核 04、集合接缝 05、UI 迁移或 registry 写反馈的逐编辑行模型改造；本文只给服务端契约与客户端适配器接口的影响面。
- 不改变宿主 WebServer 的 `auth` 声明规则与访问控制（`ui-host.ts:69` 现有策略）；新路由只落入既有 `CONTROL_ROUTE_PATHS` 注册循环。

## 9. 对地图 #177 的 Decisions so far 补写建议

- 统一变更集以 `DocumentEdit | RegistryEdit` 并集建模，保留九种 kind，不引入包装层或 `source`；新路由用并集 reader，旧路由保持各自窄校验。
- 计划拒绝沿用 `WriteRejection`，`WriteRejectionCode` 扩宽纳入 registry 计划码（`not-found` / `read-only` / `invalid-content` / `io-error`，已有 `invalid-edit`），`conflict` 仅属提交失败码；不新增诊断键族，继续 `diagnostic.write.*`。
- 新 apply 对任何计划拒绝（含 registry `not-found` / `read-only`）返回 400 `edit-rejected` + `rejections`；旧 `/commit` 同形；旧 `/registry` 通过适配器把单笔拒绝投影回旧报告行与 404 / 409 / 500，绝不暴露 400 `edit-rejected`。
- 新 apply 报告保持逐文件 `WriteReport`；报告状态折叠继续由 `statusForWriteReport` / `codeForReport` / `reportOrThrow` 单一实现（首失败行定状态、任一 conflict 定 409 code），不新增报告状态优先级；若 #188 采纳 `base` / `stale-plan`，只在新路由新增 409 `stale-plan`（无 report）。
- `editIndex` 必须是调用方完整编辑数组的全局索引；修正 `planDirtyEdits` 分组内下标漂移。`WriteRejection` 为旧 `/registry` 投影增加可选 `file`（旧 `/plan` 不输出）。
- 客户端统一方法必须覆盖内存 / HTTP / RPC 三个适配器并保留旧方法委托；RPC 需新增两个操作到 `ControlHandler`、`ENDPOINT_OPERATIONS` 与 strict descriptor / Remote contribution；旧 `/registry` 兼容投影在控制域共用，不在 wire / 客户端复制校验或状态折叠。

（本文为研究结论，不包含实施代码变更；实施前若地图采纳，应同步修正 map #177 / 票 #189 的旧 `path:line` 与「两个适配器」表述，并按 `docs/control/README.md`、GLOSSARY、Reference 的现行文档流程落地契约说明。）
