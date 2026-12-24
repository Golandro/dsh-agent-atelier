# 统一变更集写接缝：预览/提交一致性、过期计划与批处理失败/回读语义

日期：2026-12-24。状态：**研究结论（待 map #177 裁决）**。对应地图 [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177) 的写面接缝与票 #188。
事实来源：本仓当前工作树（含 #197 / #199 / #200 读面令牌与双兼容 handler 改造）；宿主断连与取消事实来自本仓 `.vendor/deepseek-harness`（pin 见既有研究记录）；相关既有裁决见 [ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0014](../adr/0014-read-face-invalidation-token.md) 与本仓既有网络适配器研究 `docs/research/2026-12-21-network-layer-adapters.md`。
范围边界：本文只回答 map #177 的服务端写面（文档编辑 + registry 编辑的统一 change-set plan → apply）及由此产生的客户端契约义务；不决定 #178/#179 等读面/其他地图，不决定客户端 UI 迁移方案、管理内核 04 或集合接缝 05 的结构，也不决定既有路由的退役节奏。
方法：对 `src/control/writes.ts` 使用 `lsp_symbols` 取符号基线（成功，90 个符号）；其余 TS/TSX 文件、Markdown 与 `.vendor/` 宿主源码走 `read` / `grep` 核对（Markdown 与 vendor 不在 LSP 索引覆盖内；本任务不改源码，故未跑 LSP diagnostics，也没有启动真实 Host 做运行时复现）。

## 0. 结论速览

1. **提交时重新计划是权威，但不足以让过期预览可见**：现状 `/commit` 根本不接收预览结果，只重发 edits；同一块的并发外部改动会在提交时被静默覆盖。推荐在统一 `plan` 响应中带一个**由服务端按读集内容重算的 plan base**，`apply` 接受可选 `base`；不匹配时返回 `stale-plan`（409）且零写入。不复用读面 `W/"revision"` 令牌、不存服务端计划、不靠 HTTP 头（RPC 是主面）。
2. **计划阶段全批拒绝，落盘阶段逐文件无事务**：统一计划必须同时包含文档与 registry 编辑；任一计划拒绝 → 400、零写入。无拒绝后逐文件原子落盘；某文件运行期失败不阻止后续条目、不回滚、不自动重试；报告按文件行并携带条目归属（`itemIndexes` / `editIndexes`），这是部分成功的唯一真相。
3. **非 2xx 带 report ≠ 没有写入**：HTTP 状态只作批次摘要；已执行批次的 body 必须始终带完整报告（含成功行）。状态 / `code` 必须从同一个确定性优先级推导（现状 `statusForWriteReport` 取首个失败、`codeForReport` 却看任意 conflict，二者会自相矛盾）。客户端适配层不得在非 2xx 时丢弃成功行（`registry-writes.ts` 当前会丢，统一 apply 不能继承）。
4. **进程内串行写 + 文件边界取消**：在 core/handler 用一个写临界区串行化 `plan → 校验 → 写 → 失效 → bump`（覆盖现有 `/commit`、`/registry` 与统一 apply）；文件一旦开始写（临时文件 / rename）不得被 abort 中断；abort 只在文件与文件之间生效。已成功落盘的调用即便响应丢失，也必须失效缓存并推进读令牌。
5. **写后先失效、再 bump，只 bump 一次**：现状文档 commit 只推进读令牌，**没有**调用 `agentRegistry.invalidate()`（registry 编辑只失效 aliasRegistry）；统一 apply 必须在返回前失效两个注册表。apply 响应不内联完整快照；客户端在任何成功行或结果未知后做一次回读。
6. **回读 / 草稿 / 历史统一规则**：只在「条目所在文件行成功」且「写后回读成功」时清对应草稿（继承 `prompt-model.ts` 第 179 行先例）；失败条目保留草稿；回读失败保留全部草稿并保留 `reloadError`；所有 apply 报告进入统一操作历史。
7. **时间 / 世代**：不在 `ControlSnapshot` 上新增全局修订号或 mtime；无 watcher 时服务端计数器无法诚实表达外部文件变化。保持「每次计划/应用读取最新磁盘」；预览过期只由 plan base 守卫，读面令牌继续只表示本 handler 的写 / invalidate 代际。
8. **幂等**：不引入通用 `Idempotency-Key`。状态设置类编辑（文档块 / 字段、`setAvailable` / `setSysPrompt` / `remapAlias`）在统一计划里做净零过滤，重复提交收敛为空计划；`add*` / `delete*` 重复提交按当前状态自然返回「已存在 / 不存在」拒绝，调用方读回后调整。
9. **需要地图补写**：见 §4（6 条决策要点）；典型场景预期结果与拒绝规则见 §3.4。

## 1. 现状事实（以活代码核对）

### 1.1 文档写面：纯计划 + 提交时重计划 + 逐文件原子写

- `planDocumentEdits` 是纯函数：同输入同输出，逐编辑拒绝；接收一条编辑后先拼装并 `parseAgentDocument` 校验，失败则回滚本地 `frontmatterText` / `bodyText` 并记 `unparseable-frontmatter`（`src/control/writes.ts:42-128`，校验回滚在 `108-115`）。编辑结果与原文件一致（净零）不产生 entry（`writes.ts:116-126`）；一个空 edits 数组也返回空 entries / 空 rejections。
- `WritePlanEntry` 携带整份被编辑文件的新内容、`blockIds` 与 `baseText`（`src/control/types.ts:120-127`）；`baseText` 是 compose 时读到的整份原文（`ComposedAgentDocument.baseText`，`types.ts:74-89`）。
- `commitPlan` 逐条调用 `commitEntry`，**不中断**：某条失败后继续后续条目；没有跨文件事务、没有回滚、没有重试（`src/control/writes.ts:134-140`）。
- `commitEntry` 在写前做防御性重校验，重新读盘并与 `baseText` 比较：磁盘既不是 `baseText` 也不是 `content` 就报 `conflict`；文件消失报 `not-found`；随后 `atomicWriteFile`（`writes.ts:143-175`）。因此**单次 commit 调用内**，`baseText` 只是 compose（或 `planDirtyEdits` 里 compose）到写之间的冲突检查，不覆盖用户预览到提交的时间窗。
- `atomicWriteFile`：目标目录建临时文件（独占新建）→ rename 覆盖 → 重读校验，失败清理临时文件（`writes.ts:182-203`）。端口只提供 `readTextFile` / `ensureDirectory` / `writeNewFile` / `renameFile` / `removeFile`，没有条件 rename 或锁原语（`src/catalog/ports.ts:61-85`）。
- `/plan` 和 `/commit` 都调用 `planDirtyEdits`：按 `edit.agentName` 分组、逐个 `core.compose` 读当前磁盘再计划（`src/control/core.ts:491-528`；`src/control/endpoint.ts:249-264`）。`/commit` 若计划有任一拒绝直接返回 `plan-rejected`（wire 映射 400）且不写；无拒绝才 `core.commit(plan)`（`endpoint.ts:256-263`；`src/dsh/host/wire.ts:363-379`）。
- `core.commit` 只调用 `commitPlan`，**不调用 `invalidate()`**（`src/control/core.ts:284-286`）。写后重新 compose 走 `core.compose`：先查 `agentRegistry.get`，再直接读磁盘 `baseText`（`core.ts:271-278`）；但 `agentRegistry` 是按项目根 memo 的扫描（`src/catalog/discovery.ts:85-91,263-288`；`src/catalog/lazy-load.ts:37-61`），无 watcher，只有 `invalidate()` 或 provider 变更清缓存。
- `plan` 的适配器参数存在既有分裂：内存适配器先按显式 `agentName` compose，再 `core.plan(doc, edits)`（`src/control/client.ts:109-119`）；HTTP 把 `agentName` 放进 body 但 wire 只读 `edits`/`cwd`（`src/control/http-client.ts:176-180`；`src/dsh/host/wire.ts:350-360`）；RPC 忽略 `agentName`（`src/control/rpc-client.ts:231-234`）。统一计划必须以条目自带的 agent / 目标为唯一归属，不再保留独立 `agentName` 参数。

### 1.2 registry 写面：无预览、读-改-写耦合、逐笔直写

- registry 没有纯计划函数：`applyRegistryEdit` 在同一函数里解析目标文件、读当前文件、按行拼接、写前用 `readRegistryLayer` 校验、原子写入、成功后 `aliasRegistry.invalidate()`（`src/control/registry-edit.ts:43-75`）。
- 目标解析依赖 `aliasRegistry` 的合并读（`getModel` / `getAlias`）与层路径表（`registry-edit.ts:112-175`）；built-in / synthesized 经 `modelLandingOf` 判只读（`165-173`）。`resolveEditFile` 与写之间的 `current = readTextFile(file) ?? ''` 才是拼接基线（`49-63`）。
- 客户端 registry 写是逐笔串行：对每笔调 `applyRegistryEdit`（一笔一个 HTTP 请求），失败继续下一笔，成功行计入 `changedCount`，只有 `changedCount > 0` 才回读一次快照；回读失败单独 `reloadError`（`src/client/ui-core/registry-writes.ts:63-133`；`RegistryWriteOutcome` 形状见 `src/dsh/client/chunk-contracts.ts:180-197`）。
- registry 视图没有 `/plan` 预览：模型关联与系统提示词页直接走 `onRegistryWrite`（`src/client/chunks/registry/model-links.tsx:788-810`；`src/client/chunks/registry/prompts.tsx:322-352`）；预检 / 只读 / 重复名检查分散在客户端展示层与宿主 `resolveEditFile` / `spliceEdit` 中（例：`registry-edit.ts:117-154,309-320`）。因此统一 change-set 的预览面需要先把 registry 编辑规划抽成纯函数（输入为同代读到的 registry 数据与目标文件原文）。

### 1.3 #197 之后的 endpoint / 读面令牌新事实（票面未覆盖）

- 当前有十个 exact 路由（`src/dsh/host/wire.ts:97-108`），REST 与 Typert RPC 共用一个宿主无关 `ControlHandler`（`src/control/endpoint.ts:200-303`；`src/dsh/host/endpoint.ts:383-490`）。
- 读面令牌是 handler 内 `createReadTokenSource()` 的弱修订令牌：`W/"revision:encodeURIComponent(JSON.stringify(parts))"`，`parts` 含操作与规范化读键（`src/control/read-token.ts:17-40`；`endpoint.ts:206,215-223,225-233,294-302`）。`revision` 只在 `invalidate` 或**任一成功写报告**后递增（`endpoint.ts:212,262,270,277`），失败写与计划拒绝不推进（测试见 `test/endpoint-seam.test.ts:192-238`）。
- 读令牌**不是内容哈希、也不感知外部文件改动**：外部编辑文件不会推进 revision；读键也不含注入观测 / 装配 / 策略（既有研究已指出 `docs/research/2026-12-21-network-layer-adapters.md:261-262`）。它不是可用的预览基线身份。
- **文档 commit 后的失效缺口**：`endpoint.commit` 成功只 `tokens.bump()`，不调用 `core.invalidate()`；`agentRegistry` 的 memo 仍返回旧 `AgentDefinition`（名字 / 描述 / 模型链等元数据），直到下一次显式 `/invalidate` 或 provider 变更。`core.compose` 因直接读磁盘，能拿到新原文，但 `snapshot.agents` 与依赖 registry 定义的投影（如 `promptLineage` 的模型/写落点等）可能仍旧。registry 编辑则在 `registry-edit.ts:73` 主动失效 `aliasRegistry`，但不失效 `agentRegistry`。统一 apply 必须同时失效两者。
- `scanId` 是每请求自增序号并回显（`src/control/endpoint.ts:201-208`；`wire.ts:157-158`），`ControlSnapshot.scope` 只有 `cwd` / `projectRoot`，没有 revision / mtime（`src/control/types.ts:314-319,321-350`）。

### 1.4 失败报告、状态与客户端两套状态机

- 服务端报告：`WriteReport = { results: WriteResult[] }`，行只有 `ok/file/code/message/...`，没有条目下标或覆盖条目（`src/control/types.ts:152-182`）。`WriteRejection` 有 `editIndex`（`types.ts:137-144`）。
- HTTP 状态映射：`statusForWriteReport` 顺序扫描，遇到第一个失败就返回：`conflict`/`read-only`→409，`not-found`→404，`invalid-content`/`invalid-edit`/`io-error`→500，无失败→200（`src/control/client-errors.ts:69-85`）。`codeForReport` 却对 409 检查报告里任意 `conflict`（`client-errors.ts:88-96`）——状态取首个失败、code 可取后出现的 conflict，二者不一致。RPC 宿主 `assertWriteReport` 复用同一对函数（`src/dsh/host/endpoint.ts:370-381`）。
- wire 的 `reportResult` 对非 200 仍返回完整 `report`：`{ cwd, error, report }`（`src/dsh/host/wire.ts:400-407`）；HTTP 客户端 `errorFromBody` 把 `report` 保留在 `ControlClientError.report`（`src/control/http-client.ts:335-342`）。但内存适配器 `reportOrThrow` 直接抛首个失败、RPC 客户端也经 `reportOrThrow`（`src/control/client-errors.ts:99-109`；`src/control/client.ts:121-139`；`src/control/rpc-client.ts:236-244`），调用方不读 report 就不知道有部分成功。
- `registry-writes.ts` 的 `rowsFromError` 只对 409 与 ≥500 保留 report 中的**失败行**，并过滤掉成功行（`src/client/ui-core/registry-writes.ts:148-177`）；注释「a non-2xx cannot have written ok rows」只对当前单笔 `/registry` 成立，对多文件统一 apply 不成立。其 `reportFailures` 会让部分成功的批次被当成 `failed`、`changedCount=0`、且不触发回读（`registry-writes.ts:78-87,172-177`）；测试钉住了当前行为 `test/registry-writes.test.ts:287-305`。
- 页面文档保存：`plan` 预览后 `confirmCommit` 重发 edits 给 `commit`；成功才 `recordReport` + `clearCommittedDrafts` + 重 compose；失败带 report 时只 `recordReport` 和置 `failed`，**不清成功条目草稿、不重 compose、不刷新快照**（`src/client/features/page.tsx:361-401`）。`clearCommittedDrafts` 只按 `edits` 删除草稿（`390-401`），不考虑失败行。
- 页面 registry 写：成功批次经 `reloadSnapshot({invalidate:false, recompose:false})` 回读一次；`reloadSnapshot` 内部可发 `invalidate` 后读快照，但 registry 写绑定不走 invalidate（`page.tsx:415-476`）。系统提示词页的草稿清理先例：`draftClearedBy = changedCount > 0 && reloadError === undefined`，回读失败保留草稿（`src/client/chunks/registry/prompt-model.ts:174-185`）。模型关联页在回读失败时主动重取投影（`model-links.tsx:790-801`）。
- 操作历史 `reports` 只由文档 commit 写入（`page.tsx:386-388`；`src/client/features/operation-history.tsx:29-43`）；registry 写反馈留在各 registry 视图的局部状态（`RegistryWriteOutcome` 行），不进统一历史。两套状态机确实分裂。
- 端点入口的 `commit` 结果形状 `CommitEndpointResult` 只有 `plan-rejected` 与 `report`（`src/control/endpoint.ts:75-94`）；没有 `stale-plan`，也没有「已执行但部分失败」的独立结果类型。

### 1.5 并发、取消与写后时序缺口

- 没有写队列 / 互斥 / CAS：`commitEntry` 的「读盘比对」与 `atomicWriteFile` 的 rename 是两个 await 之间（`writes.ts:149-174,182-188`）；两个并发 commit 可同时通过比对并依次 rename，后写覆盖前写，两份报告都可以是 `ok`。registry 编辑的「读当前 → 拼接 → 写」同样无版本前置条件（`registry-edit.ts:49-74`），并发编辑同一层文件会丢失先到者的修改。
- 取消只在入口与请求信封：endpoint 每个方法开头 `guard(call)` 调 `throwIfAborted(call?.signal)`（`src/control/endpoint.ts:208-211`）；core / `commitPlan` / `applyRegistryEdit` / `atomicWriteFile` 均不接收 `signal`，写盘中途不会停也不会回滚。宿主 `webServer` 在 `res.close` 时 abort（`.vendor/deepseek-harness/packages/host/webserver/src/index.ts:619-629`），本仓 `ui-host` 也把 response close 转成 `controller.abort()`（`src/dsh/host/ui-host.ts:97-107`），wire 只在入口 `throwIfAborted`（`src/dsh/host/wire.ts:238-245`）。已开始的写仍会完成，客户端只收到 AbortError / 499 / `gateway/cancelled`；结果未知。
- `applyRegistryEdit` 写成功即失效 `aliasRegistry`（`registry-edit.ts:72-73`），但 `invalidate` 与令牌 bump 发生在写后、响应前；没有「未送达响应也算成功」的补偿逻辑（不过当前响应是随后同步 `sendResult`，只要 handler 执行完，bump 已发生）。

### 1.6 票面 path:line 漂移点

- `/commit` 不在 `src/dsh/host/wire.ts:272-289`（那是 `readResult` / `ifNoneMatchMatches`）；当前在 `363-379`，状态映射在 `400-407`。
- `ui-host.ts:89-122` 已扩为 `97-142`；路由从九条变十条（`wire.ts:97-108`），控制面已有共享 handler 与读令牌（`endpoint.ts`），票面背景未纳入，这些新事实直接决定「不能拿 revision 当 plan token」。
- `registry-edit.ts:43-75`、`registry-writes.ts:63-133`、`page.tsx:411-468`、`prompt-model.ts:178-185` 与票面基本吻合（`page.tsx` 现到 `476`）。
- `src/control/writes.ts` 实际为 `planDocumentEdits:42-128`、`commitPlan:134-140`、`commitEntry:143-175`、`atomicWriteFile:182-203`（与票面一致）。

## 2. 关键问题逐题回答

### Q1. 过期预览后提交：重新计划是否足够，还是必须暴露 plan token / base identity？

**推荐：提交时重新计划仍是权威，但必须增加可选的 plan 基线（base identity），并在统一 `plan` 的响应里返回；`apply` 带 `base` 且与当前重计划读到的基线不同时，返回 `stale-plan`（409）、零写入。**

理由：
- 只靠重计划会静默吞掉预览后的外部改动：`setBlockText` 是整块替换，`planDirtyEdits` 在提交时重新 compose 当前磁盘，用户确认的是旧预览，却会把当前块整段写成自己的文本，外部对该块的修改被静默覆盖；frontmatter 编辑同理会带上预览时没见过的外部正文变化。`baseText` 比较发生在提交内部（`writes.ts:149-170`），此时 `baseText` 就是刚读到的新盘，永远匹配，挡不住「预览之后」的变化。
- registry 侧同样：预览（将来）解析目标层、生成拼接结果；提交时才读盘，若外部已改同一层或同一目标行，会按当前内容重新拼接并覆盖目标行。
- 但 base 不能复用读面令牌：读面 `revision` 只由本 handler 的成功写 / `invalidate` 推进（`endpoint.ts:212,262,270,277`），外部文件改动不推进；读键是「操作 + 查询 + scope」，也不是本次计划读过的文件集合。拿它当 plan token 会让过期预览被误接受。
- 也不能依赖 HTTP 条件头：RPC 是主面，REST 只是薄包装（ADR-0013 / ADR-0014），基线必须作为域参数在两面同值；客户端哈希也不可信，应由服务端计算。

**推荐契约（不引入服务端计划存储，保持无状态）：**
- 统一 `plan(changeSet, scope)` 在读取当前磁盘生成 entries/rejections 的同一趟里，记录本次规划实际读取的基线文件集合（文档文件的 `baseText`，以及 registry 规划解析所依赖的层文件原文/合并输入），用**注入的摘要函数**（与 `assembly/catalog.ts:31,139-141`、`dsh/host/catalog.ts:139-140` 的 `CatalogHash` 注入先例同型；`src/control` 依赖矩阵只允许 `node:path`，不能直接 import `node:crypto`，见 `scripts/checklist/matrix.mjs:121`）算出一个不透明 `base` 字符串；plan 响应返回 `{ plan, base }`。
- `apply(changeSet, scope, { base? })` 在写临界区内**始终重新读取当前磁盘并重新计划一次**，同时得到新的 `base`：若调用方给了 `base` 且与新的 `base` 不等，返回 `kind: 'stale-plan'`（HTTP 409，code `stale-plan`），零写入、不失效、不 bump；未给 `base` 的调用方保留现有无状态重计划语义。面板客户端在预览后提交时**必须**带 `base`；脚本 / 无预览调用可省略。
- `base` 覆盖范围是本次计划的**读集**，不是整个 snapshot：规划器返回/记录哪些文件/输入参与了计划，就摘要哪些；读集之外的文件变化不触发 stale-plan（例如只改另一个 agent 的文件不影响对当前 agent 的编辑）。若外部改动让读集本身变化（如新增/移除层文件、目标条目移到另一层），摘要也不同。
- base 校验先于计划拒绝判断：预览过期时先报 `stale-plan`（让用户重新预览），而不是混在 400 的编辑拒绝里。

**被否决的选项：**
- **只靠提交时重新计划、不暴露任何基线**：简单，但会静默覆盖外部并发修改，也做不到「预览过的就是将要写的」；否决。
- **复用读面 revision / ETag 作为 plan token**：不感知外部改动；且绑定 handler 实例与读键；否决。
- **服务端保存 plan id / 计划对象并 TTL**：破坏 REST 无状态、引入清理与多实例不一致；摘要可重算，不需要；否决。
- **把整份 `baseText` 回传给客户端再回传**：体积大、暴露无关内容、客户端还可伪造/过期；摘要是更窄的接口；否决。
- **强制所有 apply 都带 base**：无预览的自动化 / 脚本调用会无谓失效；服务端设为可选、面板强制；否决「全局强制」。

**影响**：`WritePlan` / 统一计划 DTO 新增 `base`；`apply` 入参新增可选 `base`；endpoint 与 RPC descriptor / REST reader 需读取并校验它（字符串、长度上限）；新增域错误 / 结果 `stale-plan`（REST 409；RPC `RemoteError('agent-atelier/stale-plan')`，details `{cwd}`）；handler 需要把摘要函数注入 core 或由 endpoint 层在 core 返回读集摘要后计算。

### Q2. 多文件混合提交部分失败的报告 / 状态 / 客户端回读契约应如何定义？

**推荐：计划阶段全批拒绝不写；落盘阶段逐文件独立、继续后续、不回滚、不自动重试；报告是唯一真相，按文件行并带条目归属；非 2xx 带完整 report 表示批次已执行且可能部分成功；状态 / code 用同一个确定性优先级。**

逐项规则：
1. **计划阶段（含 registry）**：任何条目被拒绝 → 整个 apply 返回 `plan-rejected`（400）且零写入。这保留当前 `/commit` 行为（`endpoint.ts:260`），并把 registry 的解析 / 只读 / 重复名 / 拼接校验前移到统一计划（现状 `registry-edit.ts:43-75` 的读-改-写要拆成纯 plan + apply）。
2. **执行阶段**：没有 plan 拒绝时，按计划条目顺序逐文件写。每个文件独立：失败不影响后续条目、不回滚已成功文件、不自动重试（与当前 `commitPlan:134-140` 及 `registry-writes` 的串行继续一致）。
3. **报告行**：一行对应一个**被写入的文件条目**（一个文件可能合并多条编辑，如同一 agent 文档的多个块、同一 registry 层的多条编辑）。行需带 `itemIndexes`（或等价归属字段）指回 change-set 条目；计划条目也要带同一归属，拒绝仍带 `itemIndex`。这样客户端才能只清成功条目的草稿、只重提失败条目。报告顶层建议带明确的汇总状态（`applied` / `partial` / `not-applied`）或由 `results` 推导的确定规则；不要让调用方猜「有 1 行 ok 算不算成功」。
4. **净零与空批次**：统一计划对文档（已有）与 registry（需新增）都做净零过滤：计划后文件内容等于当前磁盘内容就不产生 entry；空 change-set / 全净零 → 空报告、零写入、不失效、不 bump。净零条目如需 UI 反馈，由 plan 结果显式回显（如 `noopItems`），不进报告行。
5. **重复提交与重试**：状态设置类编辑天然收敛（第二次计划为空）；`addAlias`/`addModel` 第二次计划拒绝「已存在」，`delete*` / `remapAlias` 目标不存在时拒绝「不存在」（沿用 `registry-edit.ts:309-320` 等既有拒绝码）。#177 **不引入通用幂等键**；若未来要做跨网络自动重放，另票评估。
6. **HTTP 状态**：保留现有状态词汇，不引入 207 / 200-with-ok:false：
   - 计划拒绝 → 400 `edit-rejected` + `rejections`；
   - `stale-plan` → 409 `stale-plan`，无 report；
   - 已执行批次（`report`）：全部行 ok → 200；任一行失败 → 按**统一优先级**取状态：任一 `conflict` 或 `read-only` → 409，否则任一 `not-found` → 404，否则任一 `invalid-content` / `invalid-edit` / `io-error` → 500；body 必须带完整 `report`（含 ok 行）。`code` 从同一优先级推导：409 → 有 conflict 则 `conflict` 否则 `read-only`；404 → `not-found`；500 → `internal`。修掉 `statusForWriteReport` 与 `codeForReport` 各看不同失败行的分叉（`client-errors.ts:69-96`）。
   - 建议把计划阶段已覆盖的编辑类拒绝从运行期 `invalid-edit` 中消掉；运行期仅剩状态冲突（例如条目并发消失 / 变只读）与 I/O 失败。
7. **非 2xx 语义声明**：一旦响应 body 带 `report`，就表示命令已执行（可能部分成功）；调用方不得把非 2xx 当成「零写入」。只有 400 计划拒绝 / 409 stale-plan / 信封错误（400/403/413/415）与无 report 的传输失败才意味着没有命令执行。

**被否决的选项：**
- **207 Multi-Status / 局部成功返回 200 + ok:false**：破坏既有 `statusForWriteReport` 状态词汇与测试，DSH 与本仓都无 207 先例；客户端仍必须读 report，状态码换法不增加信息；否决。
- **跨文件 staging 后统一 rename / 失败回滚**：跨目录 rename 本身不原子，回滚也会失败，还会制造「已承诺事务」的假象；规格已明确不虚构成事务；否决。
- **预检所有文件后一有冲突就全批不写，或遇首个失败即停**：预检与真正写入之间仍有竞态（`ControlFileSystem` 无条件写原语），停写只会让后续条目状态变成未尝试、增加第三种行状态；与现有「逐文件继续、报告行是结果」不符；否决。预检只保留已有的计划阶段拒绝。
- **失败自动重试（尤其 conflict）**：conflict 表示状态已变，自动重试需要重新预览；io-error 重试可能掩盖权限/磁盘问题并重复副作用；否决。
- **通用 Idempotency-Key / 结果重放表**：需持久化结果、TTL、并发同键语义；本仓现状与 DSH 都无通用先例（`docs/research/2026-12-21-network-layer-adapters.md:233,265`），且状态设置类编辑已可净零收敛；#177 不做，留作后续需要时再议。

**客户端回读契约（无论现有两套 UI 还是后续统一 UI，都按此规则）：**
- 适配器必须保留已执行批次的完整 report（含 ok 行），把写失败作为数据而不是丢弃成功行的异常；`registry-writes.ts` 现有 `rowsFromError` / `reportFailures` 的「非 2xx 无成功行」假设必须删除或仅限单行旧路由。
- 只要报告中至少有一行 `ok`，或结果未知（abort / 传输失败但命令可能已执行），客户端就执行**一次**写后回读（`readSnapshot` / 重 compose）；服务端已失效 + bump，回读不需要再发 `/invalidate`（沿用 `page.tsx:415-447,450-461` 的 `invalidate:false` 分支）。
- 草稿清理：仅当「条目归属的 report 行为 ok」且「本次回读成功」才清该条目的草稿；失败行与回读失败时保留草稿。这直接继承 `prompt-model.ts:174-185` 的 `changedCount > 0 && reloadError === undefined` 先例，并把文档编辑的 `clearCommittedDrafts`（`page.tsx:390-401`）从「全清 / 全不清」改为按成功条目。
- 操作历史：所有统一 apply 的报告（文档 + registry）进入同一历史账本；视图内即时写反馈可以保留，但不能作为唯一记录。

### Q3. 写盘中途 abort、并发写与失效时序如何保证不撒谎？

**推荐：进程内单一写临界区串行化；abort 只在「文件边界」生效、绝不中断已开始的单文件写；已成功落盘的调用即使响应丢失也先失效再 bump；跨进程不假装互斥，明确 last-writer-wins。**

1. **并发**：在 core（或共享 handler）加一个写队列，临界区覆盖 `重新计划 → 基线校验 → 逐文件提交 → 失效两个注册表 → bump 读令牌`。现有 `/commit`、`/registry` 与统一 apply 共用该队列，防止两种通道交错写同一批文件。只给 `applyRegistryEdit` 或只给 `commit` 加锁都不够。
   - 仅在「写前重新读盘比对」仍不够：比对与 rename 之间有 await，两个调用可同时通过；`ControlFileSystem` 没有条件 rename（`src/catalog/ports.ts:61-85`）。所以进程内必须串行。
   - 跨进程 / 其他编辑器写同一文件：没有可移植的锁端口，不新增锁文件机制；明确文档化为 last-writer-wins，由 commit 前的 `baseText` 比对与 plan base 捕获能捕获的竞争；无法捕获的窗口如实声明。
2. **取消**：在入口 guard 之外，把 `signal` 作为可选参数传进统一 apply（可先只覆盖 apply 编排，不必穿进 `atomicWriteFile` 内部）：在开始前、计划完成后写第一个文件前、每个文件开始前检查信号；**一个文件的临时写 / rename / 写后重读一旦开始就完整做完**。若中途 abort：已完成的文件记为 ok，未开始的记为未执行（不写、不报成功）；若调用方已断连，响应送不到，但服务端仍按实际 ok 行执行失效与 bump。
   - 这与当前不同：当前 wire / endpoint 只在入口检查，abort 后整批仍会写完（`endpoint.ts:209-211`；`writes.ts` 无 signal）。推荐改为「文件边界可停、不中断进行中的文件」，避免用户取消后还继续写后面的文件，同时不承诺撤销已完成的原子写。
   - 客户端把 abort / 连接中断视为**结果未知**：不宣称成功也不宣称失败，保留草稿；下一次可用时回读快照并按当前磁盘对账（若回读成功且报告可恢复则以报告为准）。
3. **失效与 bump 时序**：任何实际落盘成功的行 > 0（包括 partial 与 abort 前已写的部分）都必须在返回 / 结束前：
   - 先调用 `core.invalidate()`（`agentRegistry.invalidate()` + `aliasRegistry.invalidate()`，`src/control/core.ts:303-306`），再 `tokens.bump()` 一次；
   - 顺序不能反过来：若先 bump 再失效，并发读可能在新 revision 下拿到旧 memo 结果并用新令牌缓存，之后条件 GET 会错误 304；先失效后 bump，最坏是读到新数据但旧令牌、多一次 200，安全。
   - 只 bump 一次（不是每文件一次），令牌语义仍是「本面成功写的代际」，不是内容哈希（ADR-0014 §2）。
4. **不撒谎的边界**：一次 apply 不是原子快照；并发读可能看到部分文件已更新的中间态。原子 rename 只能保证单文件「旧或新」，不能保证跨文件一致；报告按文件说明谁成功，历史与 UI 不得把 partial 说成全部完成，也不得把失败说成回滚。

**被否决的选项：**
- **在 `atomicWriteFile` 内响应 abort 中断 rename 或删已写文件**：rename 已完成后无法安全撤销，删除会破坏别的并发读者；abort 只保证「尚未开始的写不做」；否决。
- **忽略 abort 把整批写完**：简化实现，但用户取消后仍写后续文件；且响应丢失时仍无法告知用户；否决（除非只对已开始文件完成、其余停在边界）。
- **跨进程文件锁 / lockfile**：当前端口无锁原语，增加平台相关锁与陈旧锁清理超出 #177；否决，改为明示边界。
- **只在 client 端防并发（按钮 busy）**：`registry-writes` 的 `busy`（`src/client/ui-core/registry-writes.ts:63-69`）只覆盖同一页面实例，挡不住第二页面 / 脚本 / REST 直调；服务端仍需串行；否决仅靠 UI。

### Q4. 写后失效与回读：统一 apply 返回新快照 / 失效信号？草稿、历史如何不再分裂？

**推荐：apply 不内联完整快照，也不新增专用「失效信号」字段；服务端保证写后先失效再 bump 一次；响应只返回 `{cwd, report}`（加结果 kind）；客户端按报告做一次回读，草稿按成功条目且回读成功才清，报告统一入历史。**

- **为什么不在 apply 里返回新快照**：`ControlSnapshot` 含 agents / models / aliases / registryLayers / diagnostics / findings / assemblies / scope（`types.ts:321-350`）；assemblies 可能依赖宿主装配与当前 provider，与写命令的 scope 绑定，内联进写响应会把命令与重投影耦合、放大响应并制造第二份读面。读面已有唯一 `state` / `snapshot` 通道与令牌；写面保持「返回报告」，客户端写完读一次即可。
- **为什么不需要新的失效信号字段**：服务端 bump 后客户端手里的旧 ETag 自然失效（旧 `If-None-Match` 得 200），而统一 apply 的客户端本来就该在成功或未知后回读；报告里的成功行已经能判断是否需要回读。跨客户端同步（主动推送）不在 #177（ADR-0014 §5 未做同步流），不要用 apply 响应替代。
- **服务端时序**（同 Q3）：写文件 → 若任一 ok 行则 `invalidate()` 两个注册表 → `tokens.bump()` 一次 → 返回；abort 前已写成功同样执行。文档 commit 现状只 bump 不失效 `agentRegistry`，这是必须补的缺口；统一 apply 有 registry 与文档两类文件，必须两者都失效。
- **客户端统一状态机**（替代现在文档 / registry 两套分裂）：
  1. 计划预览（`plan`）带 `base`；用户确认后 `apply` 带同一 `base`。
  2. 结果处理：`plan-rejected`（400）清预览错误、保留草稿；`stale-plan`（409）保留草稿、重新 `plan`；`report`（200 或带 report 的非 2xx）取出每行，按 `itemIndexes` 清「成功且已安全回读」的草稿，保留失败行草稿，并把报告追加到操作历史；abort / 无 report 的传输失败 → 结果未知，保留草稿并尝试回读对账。
  3. 只要存在 ok 行或结果未知，调用一次 `reloadSnapshot({ cwd, invalidate:false, recompose:<有文档条目或未知> })`；成功则更新页面 snapshot 并重 compose 选中文档；失败则保留草稿、保留 `reloadError` 供界面提示（docs / registry 一致）。
  4. 所有 apply 报告（文档 + registry）进 `reports` 历史；registry 视图原有局部反馈（`RegistryWriteOutcome`）可继续显示，但不再是唯一记录。
- 这与既有先例完全同向：`prompt-model.ts:178-185` 的「仅回读成功才清草稿」，以及 `model-links.tsx:797-800` 的回读失败主动重取。

**被否决的选项：**
- **apply 响应内联完整 `ControlSnapshot`**：命令/投影耦合、assemblies 成本与作用域问题、双份读面；否决。
- **新增 `invalidated: true` 字段但客户端仍各自决定回读**：信息冗余且无法防止漏回读；直接以报告成功行 + 未知结果驱动一次回读；否决。
- **沿用文档编辑「成功只重 compose、不读快照」与 registry「只读快照、不重 compose」两条路径**：继续让 snapshot 与选中文档各更新一半，且文档 commit 的 memo 失效缺口不会被发现；否决。

### Q5. 时间 / 世代：是否需要暴露一代读取标识，还是保持「每次计划读取最新」？

**推荐：不新增全局 snapshot 世代；保持「每次 plan/apply 读取最新磁盘」，预览过期只由 plan base 守卫；读面令牌继续只承担读面条件请求与本面写代际。**

- `scanId` 是请求序号，不是数据版本（`endpoint.ts:201-208`；`wire.ts:157-158`）；读令牌 revision 是 handler 本地计数、只随本面成功写 / invalidate 变化（`read-token.ts:17-25`；`endpoint.ts:206,212`），并且两个不同 handler 实例各有自己的源（`endpoint.ts:206`）。拿任何一个当「这一代数据」都会对外部改动与跨实例撒谎。
- 给 `ControlSnapshot` 加 `revision` / `mtime` 需要在读盘时 stat 或哈希整份数据，且无 watcher 时仍不能推动其他客户端失效；`ControlFileSystem` 也没有 stat 端口（`ports.ts:70-85`）。若未来要做主动同步 / 自动外部变化检测，应另开读面研究（#179 或后续同步票），不在 #177 冒充已解决。
- 统一 plan 对文档与 registry 的同代读取：应像 `readControlInputs`（`core.ts:217-231`）那样在一次 plan 调用里读取本次编辑需要的文档与 registry 输入，并把实际读到的基线记入 `base`；不承诺跨文件的文件系统快照原子性，只承诺「本计划按这些基线规划，apply 若发现基线不同就拒绝」。

**被否决的选项：**
- **在 snapshot 上放服务端写计数器**：外部改动不变，读键不含全部输入，会被误当数据代际；否决。
- **把 mtime 当基线**：跨平台精度 / 时钟回拨问题，且端口没有 stat；字段内容摘要更准确；否决。
- **用 `scanId` 做乐观并发**：它是每请求序号，不是数据状态（已核对）；否决。

## 3. 推荐契约与规则（汇总，可直接转成规格条目）

### 3.1 领域结果形状（只给规则，接口签名落源码）

- `plan(changeSet, scope)` → `{ plan, base, rejections }`（或 `{ entries, rejections, base, noopItems? }`）；`plan.entries` 每项包含目标文件、写入内容、覆盖的条目归属（`itemIndexes`）、基线身份；`base` 为读集摘要。
- `apply(changeSet, scope, { base? })` → 三态：`{ kind: 'stale-plan', cwd }`（仅当给了 base 且不匹配）、`{ kind: 'plan-rejected', cwd, rejections }`、`{ kind: 'report', cwd, report }`。`report.results` 每行包含 `ok`、`file`、失败码/文案与可选的 `itemIndexes`。
- 读面 / 写面分离不变：写响应不带 snapshot / 令牌；读令牌仅读面返回（`src/control/read-token-port.ts:50-71`）。

### 3.2 判定顺序（统一 apply）

1. 入口 `throwIfAborted(signal)`；进入写队列。
2. 读取当前磁盘并重新计划（含文档 + registry）；计算本次 `base`。
3. 若请求带 `base` 且与本次 `base` 不同 → `stale-plan`（409），零写入，不失效、不 bump。
4. 若计划有任何 `rejections` → `plan-rejected`（400），零写入，不失效、不 bump。
5. 对每个计划文件（按顺序）：写前检查 abort；读盘校验基线 / 存在性 / 内容；`atomicWriteFile`；记录行。失败行不阻止后续条目；不回滚；不重试。
6. 若至少一行 `ok`：`core.invalidate()`（两个注册表）→ `tokens.bump()` 一次。
7. 返回 `report`（HTTP 状态按 §3.3；非 200 时 body 仍带完整 report）。

### 3.3 HTTP / RPC 结果映射

| 情况 | REST | RPC（RemoteError / 结果） | body | 写入情况 |
| --- | --- | --- | --- | --- |
| 计划拒绝 | 400 `edit-rejected` | `agent-atelier/edit-rejected` + rejections details | error + rejections | 零写入 |
| 预览过期 | 409 `stale-plan` | `agent-atelier/stale-plan` + cwd details | error | 零写入 |
| 全部行 ok | 200 | 返回 `{cwd, report}` | cwd + report | 全部落盘 |
| 任一行失败（含部分成功） | 409 / 404 / 500（按 §3.3 优先级） | `agent-atelier/conflict` / `read-only` / `not-found` / `internal` + report details | error + **完整 report** | 已尝试条目；可能部分落盘 |
| 信封 / marker / 权限 / 大小 | 400 / 403 / 413 / 415 | gateway/bad-request 等 | error | 零写入 |
| 无 report 的传输失败 / abort | 客户端 AbortError 或网络错误 | 取消/传输失败 | 无 | **未知** |

状态优先级（同一套函数供 REST 与 RPC 使用）：任意 `conflict` 或 `read-only` → 409（`conflict` 优先于 `read-only`）；否则任意 `not-found` → 404；否则任意 `invalid-content` / `invalid-edit` / `io-error` → 500；否则 200。替换现行顺序扫描（`client-errors.ts:69-96`）与 RPC 的重复判断（`dsh/host/endpoint.ts:370-381`）。

### 3.4 典型组合的预期结果与拒绝规则

| # | 场景 | 预期结果 | 写入 / 失效 | 拒绝规则 |
| --- | --- | --- | --- | --- |
| 1 | 预览文档编辑 + registry 编辑，期间无人改盘，apply 带 base | `report`，2 行 ok（doc 文件 + registry 层文件）；200 | 两文件都写；先失效两注册表、bump 一次；客户端回读一次并清两条草稿 | 无 |
| 2 | 预览后外部改了文档被编辑块，apply 带 base | 409 `stale-plan` | 零写入、不失效、不 bump | 预览过期；客户端保留草稿并重新 plan |
| 3 | 同 #2 但调用方不带 base（脚本直调） | 重计划当前磁盘并成功；`report` 行 ok（内容为外部改动 + 用户编辑块） | 正常写入；文档块被用户文本覆盖是已声明语义 | 不拒绝；文档明确说明无 base 时 last-writer-wins |
| 4 | 计划中 addAlias 目标不存在，或 edit 指向未知 agent / 只读条目 | `plan-rejected`（400），rejections 带 itemIndex | 零写入、不失效、不 bump | 计划阶段整批拒绝 |
| 5 | 两文件批次：文件 A 成功、文件 B 写入时 `io-error` | 报告行 `[A ok, B io-error]`；HTTP 500，body 带完整 report；客户端呈现部分成功 | A 保留；先失效两注册表、bump 一次；回读后清 A 的草稿、保留 B 的草稿；历史记完整报告 | 仅 B 失败；不回滚 A；重试只需重提 B（重新预览） |
| 6 | 两客户端以同一 base 并发 apply | 服务端串行；先到者成功并 bump；后到者因 base 不匹配得 `stale-plan`（409），零写入 | 仅先到者写 | 后到者重新预览；无 base 的并发同块编辑为 last-writer-wins |
| 7 | apply 写文件 A 完成后、写 B 前 abort | A 已落盘并记为 ok，B 未尝试；服务端仍失效 + bump；客户端收到 AbortError → 结果未知 | 仅 A 写 | 客户端不宣称全部失败；保留草稿，恢复后回读对账 |
| 8 | 提交与已成功结果完全相同的状态设置类编辑 | 计划为空（净零），`report.results=[]`；200 | 零写入、不失效、不 bump | 无 |
| 9 | 重复提交 addModel / deleteAlias | 计划拒绝「已存在 / 不存在」（400 `edit-rejected`） | 零写入 | 非幂等编辑按当前状态自然拒绝；不自动重试 |
| 10 | 请求在服务端处理完但响应丢失 | 服务端已按成功行失效 + bump；客户端网络错误 → 结果未知 | 可能已写 | 客户端保留草稿并回读；读到的磁盘为权威 |

## 4. 需要地图 #177 决策补写的内容

1. **预览基线**：统一 `plan` 返回由服务端按读集内容摘要计算的不透明 `base`；`apply` 接受可选 `base`，与当前重计划基线不符时 409 `stale-plan` 且零写入；不复用读面 revision / `scanId`、不存服务端计划、不靠 HTTP 头；面板流程必须带 base。
2. **统一计划与拒绝**：计划同时覆盖文档与 registry（把 registry 的解析 / 校验 / 拼接规划从 `applyRegistryEdit` 拆成纯计划）；任何计划拒绝 → 400、整批零写入；净零文档与净零 registry 编辑都过滤为空计划。
3. **落盘与报告**：逐文件原子写、无跨文件事务 / 回滚 / 自动重试，失败后继续后续条目；报告按文件行并提供条目归属；非 2xx 带 report 表示命令已执行且可能部分成功；状态与 code 使用统一优先级（409 conflict/read-only > 404 not-found > 500 其余），不引入 207。
4. **并发与取消**：core/handler 单一写临界区串行化所有写路径（含既有 commit / registry）；abort 只在文件边界生效、不中断已开始的文件；已落盘成功的部分即便响应丢失也要先失效两注册表再 bump 一次；跨进程明确 last-writer-wins。
5. **写后失效与回读**：写后必须先失效 `agentRegistry` 与 `aliasRegistry` 再 bump 读令牌一次；apply 不内联快照；客户端在存在成功行或结果未知时做一次回读；草稿只在条目成功且回读成功时清；所有 apply 报告统一进操作历史。
6. **幂等与世代**：不引入通用幂等键（状态设置类净零收敛，add/delete 按当前状态自然报告）；不给 snapshot 加全局世代 / mtime；保持每次计划/应用读最新磁盘，预览过期由 plan base 承担。

## 5. 风险与待裁决

- **既有客户端契约改动**：现有 `ControlClient` 的 `commit` / `applyRegistryEdit` 在任何失败行时抛 `ControlClientError`（`client-errors.ts:99-109`；`client.ts:121-139`）；统一 apply 若要把失败行作为数据返回，需要新增或演进客户端结果类型，并同步 `registry-writes`、`page.tsx`、`prompt-model.ts` 的调用点。是否保留旧方法 / 旧路由的兼容窗口、以及何时迁移页面 UI，按边界由地图 / 后续 UI 票决定。
- **既有测试会变**：`test/registry-writes.test.ts:287-305` 钉住「非 2xx 丢弃成功行」；`test/endpoint-seam.test.ts:192-238` 与 `test/host-wiring.test.ts:308-320` 钉住当前令牌 / 状态映射；统一 apply 落地时需改测试与状态函数，不能保留两套语义。
- **摘要函数注入**：`src/control` 矩阵只允许 `node:path`（`scripts/checklist/matrix.mjs:121`），plan base 摘要需经注入（先例 `src/assembly/catalog.ts:31,139-141` / `src/dsh/host/catalog.ts:139-140`）或在宿主 handler 层计算；若选择在 core 内自带纯 JS 摘要，需要单独评估并避免复制密码学实现。
- **读令牌与外部变化**：本稿明确读令牌不感知外部改动；若未来 #179 或其他票让文件变更 / 观测源变化推进 revision，需要同步读面令牌文档与回归；不要让这次新写的 plan base 与读令牌语义互相污染。
- **面板并发**：`createRegistryWriter` 的 `busy` 只在一个页面实例内（`registry-writes.ts:63-69`），不能替代服务端串行；多页面同时编辑同一层文件时，依赖 plan base / 提交时冲突检测捕获，首次写入前的窗口仍需服务端串行兜底。
- **状态码词汇是否需要新增 4xx**：`invalid-edit` / `invalid-content` 目前映射 500（`client-errors.ts:78-81`）；统一计划把编辑校验移到计划阶段后，运行期剩 `conflict` / `io-error` 等。是否把剩余 `invalid-edit` 改为 409，属于地图/规格可再确认的小决策；本稿建议计划期拒绝归 400，运行期状态冲突归 409，I/O 归 500。
- **未做运行时验证**：本稿为静态源码与既有测试核对，未起真实 Host 发出并发请求 / 中途断连来复现部分成功与 abort 行为；实施票应补真实 HTTP + RPC 契约测试（含带 base 过期、partial report、abort 边界、写后条件 GET）。

