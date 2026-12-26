# 现有 ETag、读面令牌、plan base 与 chunk 资源构造现状

日期：2026-12-26。状态：**调研稿（冻结快照，待裁决）**。关联票：[#243](https://github.com/Golandro/dsh-agent-atelier/issues/243)；地图：[#241](https://github.com/Golandro/dsh-agent-atelier/issues/241)（原生 BLAKE3 分块散列合成组装散列的 ETag 优化设计）。

基线：本仓活代码取分支 `research/etag-read-token-plan-base-inventory`，基于 HEAD `4e7383b`；宿主源码取 `.vendor/deepseek-harness`，pin `22a53e17f6`（DSH `dsh-v0.3.0-rc.4`）。该参考树先自主工作树只读查阅；提交守卫前按仓库文档用 `node scripts/vendor-worktree.mjs --root <worktree>` 将同一 pin 以共享 inode 农场物化到本工作树（只读使用，未写入 vendor）。本文是冻结快照，不随代码或守卫基线更新；只盘点现状与约束，不写实现、不做裁决。

方法：逐文件源码直读（本仓 + vendor），票面经 `gh` 读取；行号对 HEAD `4e7383b` 手工核对。LSP 工具在本会话不可用，详见末节「LSP 使用与限制」。

## 0. 结论速览

1. **读面失效令牌是「进程内 revision + 规范化读键」的弱 ETag，不是内容哈希**：`W/"<revision>:<encodeURIComponent(JSON.stringify(parts))>"`，`revision` 是每个 handler / 内存适配器自己的计数器（初值 0）；只有成功写（报告里至少一条 `ok`）与 `invalidate` 推进，计划拒绝、全失败写与净零（当前不产生 entry）不推进。仅 `GET /state`、`GET /registry-view`、`GET /prompt-lineage` 带令牌；REST 做 `ETag` / `If-None-Match` 弱比较 → 无 body 304，RPC 只透传 `{ value, token }`；同一共享 handler 下两面同值。当前 200 读响应带 `cache-control: no-store` 与 `etag`，304 只带 `etag`。`ReadTokenPort` 三适配器已实现，但当前 `src/client` 没有调用方（没有客户端缓存消费者）。
2. **地图 #177 已落定的 plan base / stale-plan 与统一变更集写面，在 HEAD `4e7383b` 的活代码中尚未实现**：没有 `WritePlan.base`、`stale-plan` 状态码、`apply` 资源写面、统一写内核、单一写临界区、`unchanged: true`、`editIndices` 或全局状态优先级 helper。活代码只有旧 `/plan` / `/commit` / `/registry`：每文件 `WritePlanEntry.baseText` 仅在提交写盘前做一次冲突检查（`conflict` → 409），`/commit` 重新读盘重新计划；`/registry` 逐笔读改写、无预览、无版本前置条件。
3. **写后失效纪律与已落定决议不一致（活代码事实）**：`/commit` 成功只 `tokens.bump()`，不调用 `core.invalidate()`（`agentRegistry` 可能仍返回旧定义）；`/registry` 成功只在 `applyRegistryEdit` 内失效 `aliasRegistry`；两者只在报告含 `ok` 行时 bump，失败 / 拒绝不 bump。决策 #226 Q13 / #227 要求「一切写提交无论结果统一失效两注册表 + bump 一次」尚未落地。
4. **DSH 宿主的静态资源先例分三类，互不统一**：`frontend-static` 普通文件用「字节内容 SHA-1 base64url」的**弱 ETag** + `cache-control: no-cache` + 精确字符串 `If-None-Match` 相等 → 304（index 无缓存头）；`dsh-client-modules` 的 bundle / combo / chunk 用**基于文件 stat（mtimeMs / ctimeMs / size）的 SHA-1 12 位十六进制 rev 查询串** + `cache-control: public, max-age=31536000, immutable`，**不发送 ETag**，URL 的 rev 必须等于当前 rev 否则 404；包资源（图片 / 字体）用「内容 SHA-1 12 位写进文件名」+ **强 ETag `"<assetPath>"`** + immutable + 精确相等 → 304。未发现宿主内共享的 ETag / 验证器工具，也没有 BLAKE3。
5. **客户端模块加载器的 chunk 身份是「包名 + 文件名」而非内容哈希**：注册走 `window.__ModuleLoader__.load({ id, chunk?, deps?, factory, meta?, provides? })`；chunk 文件名为 `client.<name>.js`（宿主正则 `^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$`），模块表 id 为 `<ownerId>/<fileName>`；包内 chunk 的 URL 派生自 owner 的 boot graph 行与当前 owner rev（`/plugins/<pkg>/client.<name>.js?rev=<rev>`）；`deps` 列同包同步依赖的 chunk，`require.async("./client.<name>.js", { deps? })` 触发按需下载；宿主按每包 stat 哈希生成 rev，**不做 chunk 内容哈希、没有仓库侧 chunk 清单**（boot graph `window.__DSH_BOOT__` 是宿主运行时生成的图）。
6. **本仓客户端构建产出稳定文件名、无内容哈希、无 manifest、无缓存头**：单入口 `src/dsh/client/index.ts` → `lib/client.js`，Vite 自然拆出 `lib/client.editor.js` / `client.list.js` / `client.registry.js` 及共享 `client.<name>.js`；注册头带 `id` / `chunk?` / `deps` / `factory`；动态 import 改写成 `require.async("./client.<name>.js")`；构建结束 `touch lib/client.js` 强制宿主 owner rev（mtime / ctime / size）变化；平台 external 仅 React 运行时面 + `ui-primitives`；source map 为 Vite 原生 flat v3。源码里没有 ETag / cache-control 逻辑，本仓也没有独立宿主实现（地图 #162 把独立宿主实现列为 out of scope；#167 / #169 仍开放）。
7. **仓内哈希用法很少且分层受限**：运行时唯一的摘要用法是 catalog digest（`CatalogHash` 注入，宿主实现为 SHA-256，`src/assembly/catalog.ts` / `src/dsh/host/catalog.ts`）；`randomUUID` 仅用于临时文件名 / 消息 id；`scripts/verify-host.mjs` 的 SHA-256 是验证工具；没有文档 / registry / chunk 的内容摘要，没有 BLAKE3 依赖；Node `v24.22.3` 的 `node:crypto` 不提供 `blake3`；control 层矩阵只允许 `node:path`，浏览器翼 `node` 为空。
8. **「chunk 资源 ID + 内部 CID + 服务端盐值」只存在于 wayfinder 票面转述**：全仓当前文件、所有本地 / 远端分支历史、research worktrees、`.scratch` 与未提交 handoff 均无命中；GitHub 搜索仅命中 #241 / #243 / #244 / #245 / #246 / #249（以及提及盐 / BLAKE3 方向的 #177 / #227）。没有代码、ADR、研究稿或提交记录定义过这套构造；不能从仓库核实其原意，只能以票面文字为准。
9. **对 BLAKE3 双 ETag 的硬约束**：ADR-0014 明确规定读面令牌不是内容哈希、两面同值、写面不设令牌、RPC 不做条件请求；浏览器翼禁用 `node:*` 且平台 external 只有 React 运行时面与 `ui-primitives`，不能直接 `import node:crypto` 或引入未列入平台清单的宿主模块；DSH 宿主源码不在本仓可控范围；control 层不能直接用 `node:crypto`，已有 `CatalogHash` 依赖注入先例；仓内没有任何持久化散列状态或分块 CV 构造。

## 1. 读面失效令牌（现状盘点）

### 1.1 落点与形状

| 落点 | 形状 / 现有语义 | 证据 |
| --- | --- | --- |
| `src/control/read-token.ts` | `createReadTokenSource()` 返回 `{ tokenOf(...parts), bump() }`；`tokenOf` 生成 `W/"<revision>:<encodeURIComponent(JSON.stringify(parts))>"`；`revision` 从 0 开始，`bump` 只做 `revision += 1`。注释与 ADR 一致：weak ETag-style revision verifier，never a content hash。 | `src/control/read-token.ts:17-25` |
| 读键构造 | `stateTokenKey(scope)` → `['state', scope]`；`registryViewTokenKey(scope, query)` → `['registryView', scope, query.space, query.kind, query.text, query.onlyIssues, query.sort, query.direction]`；`promptLineageTokenKey(scope)` → `['promptLineage', scope]`。`scope` 经 `normalizeEndpointCwd` 归一：绝对路径字符串或 `null`（软回退到用户全局）。 | `src/control/read-token.ts:27-40`、`src/control/endpoint.ts:191-197` |
| 读键不含的维度 | `scanId`（每请求序号）、解析后的 `projectRoot`、注入的健康观测 / assembly / 策略、外部文件状态都不在键里；当前 `scope` 是请求的 cwd（非实际根）。 | `src/control/endpoint.ts:215-233,294-302`；`src/client/chunks/registry/prompt-preview-model.ts:13-16` 对 `scanId` 的说明 |
| 令牌源归属 | README / 注释描述为「one handler or in-memory adapter」；`createControlHandler` 每次新建一个 `createReadTokenSource()`；内存适配器 `createMemoryControlClient` 自己再建一个独立令牌源（不共享 handler 的 revision）。 | `src/control/read-token.ts:10-24`、`src/control/endpoint.ts:200-206`、`src/control/client.ts:75-83` |
| 推进条件 | `endpoint.commit` 与 `endpoint.registry` 仅在 `reportChanged(report)`（`report.results.some(result => result.ok)`）时 `tokens.bump()`；`plan` / `/plan` 不 bump；计划拒绝（`plan-rejected`）与全失败报告不 bump；`invalidate` 调 `core.invalidate()` 后 bump；成功写报告里任何一条 `ok` 都会 bump（部分成功也 bump）。内存适配器 commit / applyRegistryEdit / invalidate 采用同样规则。 | `src/control/endpoint.ts:212,256-279`、`src/control/client.ts:121-145`；测试 `test/endpoint-seam.test.ts:148-238` |
| 成功写语义边界 | 文档 `/commit` 成功不调用 `core.invalidate()`（`core.commit` 只调 `commitPlan`）；registry 成功只在 `applyRegistryEdit` 内 `aliasRegistry.invalidate()`（不动 `agentRegistry`）。净零计划（无 entry）报告为空，`reportChanged` 为 false，不 bump。 | `src/control/core.ts:280-306`、`src/control/writes.ts:118-140`、`src/control/registry-edit.ts:43-75`、`src/control/endpoint.ts:256-272` |
| 不 tokenized 的路由 | 只有三个 GET：`/state`、`/registry-view`、`/prompt-lineage`；`/compose`、`/chain`、`/plan`、`/commit`、`/registry`、`/invalidate`、`/prompt-preview` 不返回令牌；`/prompt-preview` 是 POST 读式且可能有副作用，明确不参与。 | `src/dsh/host/wire.ts:8-18,97-108,143-146,255-314`；`docs/adr/0014-read-face-invalidation-token.md:13-15` |

### 1.2 REST / RPC 投影与 HTTP 行为

- **REST**：`readResult` 从 `handler` 答案取 `token` 作为 `etag` 头；`if-none-match` 与 `etag` 匹配时返回 `304`、无 body、仅 `etag` 头，否则返回 `200` + `{ value }` body（`src/dsh/host/wire.ts:272-280`）。`ifNoneMatchMatches` 做弱比较：去掉两侧 `W/`、按逗号切分列表、`*` 匹配任意，故强形式同 opaque-tag 也命中（`wire.ts:282-290`；测试 `test/endpoint-seam.test.ts:675-753` 覆盖 304 / 去掉 `W/` / `*` / 不匹配 200）。
- **响应头**：`ui-host.ts` 的 `sendResult` 先写 dispatcher 返回的 `etag`，若 `status === 304` 直接 `res.end()`；200 有 body 时再写 `content-type: application/json; charset=utf-8` 与 `cache-control: no-store`（`src/dsh/host/ui-host.ts:188-205`）。即当前 200 读响应是 `no-store + etag`，304 响应只有 `etag`，没有 `cache-control`。写 / 错误 JSON 由 `sendJson` 写 `cache-control: no-store`（`ui-host.ts:177-186`）。
- **RPC**：宿主的 `HostEndpointService` 直接把 `ControlHandler` 的 `EndpointRead` 返回给 Typert；结果 codec 要求 `token` 为非空字符串且 `value` 为对象（`src/dsh/host/endpoint.ts:183-215,407-474`）。RPC 读不做条件请求：`ReadTokenOptions.ifNoneMatch` 只由 REST 适配器使用；RPC 客户端始终返回 `{ kind: 'fresh', value, token }`（`src/control/rpc-client.ts:185-210,259-273`）。
- **双面同值前提**：`applyUiHost` 只建一个 `createControlHandler` 实例，同时交给 `installHostEndpoint`（RPC）与 REST dispatcher（`src/dsh/host/ui-host.ts:61-93`）；测试 `test/endpoint-seam.test.ts:675-801` 与 `test/control-rpc-surface.test.ts:142-215` 钉住 REST `etag` 与 RPC `token` 同值、RPC 写后 REST 令牌失效。若分别创建 handler（或只在直接测试里调用 dispatcher 且不给 `handler`，`wire.ts:181-192` 会按 core 缓存一个），则不在同一令牌源上；内存适配器也不与 HTTP / RPC 共享。
- **HTTP 客户端**：`requestRead` 发 `If-None-Match`（若给 `ifNoneMatch`），兼容 304 / 空 body；从 `etag` 响应头读 token，304 缺 `etag` 时回退到 `ifNoneMatch`，缺 token 视为 500 `internal`；返回 `not-modified` / `fresh`（`src/control/http-client.ts:120-141,283-288`）。
- **读令牌端口**：`ReadTokenPort` 仅三方法（`readSnapshot` / `readRegistryView` / `readPromptLineage`），`ReadTokenOptions.ifNoneMatch`；`ReadTokenResult` 是 `fresh`（带 value + token）/ `not-modified`（带 token）判别联合；`isReadTokenCapable` 只做结构守卫（`src/control/read-token-port.ts:20-96`）。三适配器均实现（内存 `src/control/client.ts:162-181`、HTTP `src/control/http-client.ts:155-217`、RPC `src/control/rpc-client.ts:259-273`）。`ReadTokenCapableControlClient` 是可选能力交集，未扩冻结 `ControlClient` 成员表。
- **客户端消费现状**：在 `src/client` 与 `src/features` 下检索 `readSnapshot` / `readRegistryView` / `readPromptLineage` / `ifNoneMatch` / `ReadTokenPort` 无调用点；页面仍用 `snapshot()` 与 `compose` / `plan` / `commit` / `registry` 旧方法，令牌目前只由适配器与测试消费。

### 1.3 已核实的语义边界与风险

- **不感知外部改动**：revision 只由本 handler 的 `invalidate` 与成功写推进；外部编辑文件、观测服务变化、assembly / 策略变化不会 bump。按相同 scope 与读键重取时，可能对已变化的外部数据返回 304。前序研究 `docs/research/2026-12-21-network-layer-adapters.md` §6.3 已指出，当前 HEAD 仍成立。ADR-0014 的 Consequences 写「外部改动可检测」，与实现现状有张力。
- **进程内、非持久**：revision 初值 0、无持久化；新 handler 实例（重载 / 重启）回到 0。令牌是弱验证器，不表达内容身份，也不保证跨实例同值；双面同值只在共享同一 handler 时成立。
- **令牌只覆盖显式读路由**：`/plan`、`/compose`、`/chain` 也不带令牌；若未来要让预览 / 计划绑定读代次，需要新读键或新面，不能直接复用这三个 GET 的令牌。
- **304 头部**：304 没有 `cache-control`；浏览器或中间缓存是否会保留验证器 / 如何重验证由客户端实现与代理决定（当前 200 读又是 `no-store`，实际只支持显式条件请求）。
- **测试锁定**：现有回归钉住稳定弱令牌、按 scope / 操作 / 查询区分、invalidate 与成功写推进、拒绝 / 失败不推进（`test/endpoint-seam.test.ts:148-238`），以及双面同值与 REST 304（`test/endpoint-seam.test.ts:675-801`、`test/prompt-lineage-route.test.ts:189-236`、`test/control-rpc-surface.test.ts:142-215`）。任何令牌格式 / 推进条件变更都会改这批测试。

## 2. 统一变更集写面：plan base、stale-plan、写后失效与回读

### 2.1 活代码现状（HEAD `4e7383b`）

| 面 | 活代码形状与语义 | 可接缝 / 冲突 | 证据 |
| --- | --- | --- | --- |
| 文档计划 / 提交 | `ControlCore.plan(doc, edits)` 是纯函数 `planDocumentEdits`：按编辑顺序累积工作文本，逐条拒绝（`unknown-agent` / `unknown-block` / `invalid-field` / `unparseable-frontmatter`），净零不产 entry；`WritePlan` 只有 `{ entries, rejections }`，entry 含 `file` / `content` / `blockIds` / `baseText`。`/plan` / `/commit` 都经 `planDirtyEdits`：按 `agentName` 分组、对当前磁盘重新 compose 再计划。 | 没有计划级 `base` / token；`baseText` 是单文件原文，只在 `commitEntry` 写前比较磁盘（磁盘既非 base 也非 content → `conflict`）；不覆盖预览到提交的时间窗。分组后未知 agent 只在组首 `editIndex` 记一条拒绝（组内下标漂移仍是活行为，与 #226 Q2 相反）。 | `src/control/writes.ts:42-128,134-175`、`src/control/types.ts:120-150`、`src/control/core.ts:280-286,491-528`、`src/control/endpoint.ts:249-264`、`src/dsh/host/wire.ts:350-379` |
| `/commit` 流程 | 先重新计划；任一拒绝返回 `400 edit-rejected` + rejections（零写）；无拒绝后 `core.commit(plan)` 逐文件执行 `commitEntry`（写前重校验 / 读盘冲突 / 原子写 / 写后重读），失败继续、不回滚、不重试；报告 `WriteReport.results` 是逐文件行，无条目归属字段。 | 没有跨文件事务 / 锁；无 `base` 可选参数；写处理未接收 cancellation（handler 只在入口 `guard`）；`WriteSuccess` 只有 `{ ok: true, file }`，无 `unchanged`。 | `src/control/endpoint.ts:256-264`、`src/control/writes.ts:134-203`、`src/control/types.ts:153-182`、`src/dsh/host/wire.ts:362-379` |
| registry 编辑 | `applyRegistryEdit(edit, context)` 每次一柄 `RegistryEdit`：解析落点文件 → 读原文 → `readRegistryLayer` 校验 → 行级 splice → 再校验 → `atomicWriteFile` → 成功时 `aliasRegistry.invalidate()`；无纯计划函数、无预览、无版本前置条件；`resolveEditFile` 按当前合并读与只读谓词决定落点 / 拒绝。 | 服务端没有 plan 面；与文档写面是两套独立实现；写前 `baseText` 式比较不存在（并发 registry 编辑后写覆盖）；`agentRegistry` 不被失效。 | `src/control/registry-edit.ts:43-75`、`src/control/endpoint.ts:266-272`、`src/control/core.ts:288-301` |
| 失败 / 状态映射 | `WriteReport.results` 逐行；`statusForWriteReport` 顺序扫描取**第一条**失败：`conflict` / `read-only` → 409，`not-found` → 404，`invalid-content` / `invalid-edit` / `io-error` → 500，无失败 → 200；`codeForReport` 对 409 却检查**任意**行 `conflict`（有则 `conflict`，否则 `read-only`），与「首失败定状态」可能矛盾。wire 的 `reportResult` 非 200 保留完整 `report`：`{ cwd, error, report }`。 | 与 #227 Q4 决定的统一全局优先级（409 conflict/read-only > 404 not-found > 500 internal）相反；旧 `/commit` 多文件混合失败按首失败；RPC 宿主 `assertWriteReport` 复用同套 helper。 | `src/control/client-errors.ts:69-96`、`src/dsh/host/wire.ts:399-407`、`src/dsh/host/endpoint.ts:370-381` |
| 写后失效 / 回读（服务端） | handler：`commit` 成功有 `ok` → `tokens.bump()`；`registry` 成功有 `ok` → `tokens.bump()`；`invalidate` → `core.invalidate()` + bump。`core.commit` 不调 `invalidate()`；`core.invalidate()` 同时失效 `agentRegistry` 与 `aliasRegistry`，但除 `invalidate` 外只有 registry 编辑内部对 `aliasRegistry` 调失效。 | 写后 registry 定义可能陈旧；文档提交后 `agentRegistry` memo 未清（前序 #188 指出的缺口仍在）；与 #226 Q13 / #227 的「一切写提交无论结果统一 invalidate 两注册表 + bump 一次」不一致。 | `src/control/endpoint.ts:256-279`、`src/control/core.ts:284-306`、`src/control/registry-edit.ts:72-74` |
| 客户端文档写 | 页面 `runPlan` 调 `client.plan(selected, edits, { cwd })`；`confirmCommit` 重发 `client.commit(edits, { cwd })`；成功 → `recordReport`、`clearCommittedDrafts(edits)`、触发 recompose；失败带 `report` 时只 `recordReport`，不清草稿、不刷新快照。 | 预览结果没有 `base` 可带回；提交后不调用 `invalidate` 或统一快照回读；失败部分成功不会清成功条目草稿。 | `src/client/features/page.tsx:299-313,361-401` |
| 客户端 registry 写 | `createRegistryWriter` 对一批 edits **逐笔串行**调用 `applyRegistryEdit`（一笔一请求），失败继续；`changedCount` 累加 `ok` 行，只有 `changedCount > 0` 才 `reloadAfterWrite`（页面绑定 `reloadSnapshot({ invalidate: false, recompose: false })`，即读一次快照）；`rowsFromError` 对非 2xx 只保留失败行（过滤成功行），409 / 5xx 才保留 report 行。系统提示词草稿清理条件是 `changedCount > 0 && reloadError === undefined`。 | 与统一 `apply` 单次请求 / 完整 report / 统一回读的决议不一致；`invalidate: false` 依赖 `/registry` 在宿主侧只失效了 `aliasRegistry`，而 `agentRegistry` 未失效；非 2xx 过滤成功行的前提只对当前单笔 `/registry` 成立。 | `src/client/ui-core/registry-writes.ts:62-133,144-177`、`src/client/features/page.tsx:410-461`、`src/client/chunks/registry/prompt-model.ts:174-185` |
| 内存适配器 | `createMemoryControlClient` 维护独立令牌源；`commit` 计划拒绝抛 400、成功后 bump、`reportOrThrow`；`applyRegistryEdit` 同样 bump + `reportOrThrow`；`invalidate` 调 `core.invalidate()` + bump。 | 与 HTTP / RPC 适配器共享「令牌推进规则」而不是同一令牌源；`reportOrThrow` 让调用方不读 error 就不知道部分成功。 | `src/control/client.ts:75-145`、`src/control/client-errors.ts:99-109` |

### 2.2 地图 #177 已落定、活代码未落地

[Map: 统一变更集写接缝](https://github.com/Golandro/dsh-agent-atelier/issues/177) 的 Decisions so far 收录了 2026-12-25 的 #226 与 2026-12-26 的 #227 决议；#188 研究稿（分支 `research/change-set-preview-apply-semantics`，commit `88c1a40`）是前序建议。按当前 HEAD 核对，这些决议**都还没有落到活代码**：在 `src/` 检索不到 `stale-plan`、`editIndices`、计划级 `base` 字段或统一写内核；在全部本地 / 远端分支中检索 `stale-plan` / `editIndices` 也无命中。地图 #177 仍开着，#228 仍开放（编辑联合、拒绝 / 诊断码扩展、新路由信封、状态折叠、RPC 操作表与客户端能力端口均待裁）。

| 已落定决议（地图 #177 / #226 / #227） | 活代码 `4e7383b` 核对 |
| --- | --- |
| 新资源写面 `plan` 返回按**本次计划读集**计算的不透明 `base`：覆盖文档原文、registry 解析依赖的层原文 / 存在性、归一化 scope、影响解析的输入；**不含盐**、不含观测 / 健康等易变项；可重现、可带算法与构造版本前缀。 | 无 `base` 字段 / 无读集摘要计算；`WritePlan` 只有 entries + rejections；`WritePlanEntry.baseText` 是单文件原文，不是计划级基线。 |
| `apply` 在写临界区内重读重计划、重算 base；带 `base` 且不等 → `409 stale-plan`、零写入，仍按 #226 Q13 失效两注册表 + bump 一次 + 统一回读；先比对 base 再判计划拒绝；不带 `base` 保留重计划语义；客户端 `base` 当不透明字符串（限长 + 原文精确比较）；不复用读面弱 ETag / revision / `scanId`，不存服务端 plan token，不靠 HTTP 条件头。 | 没有新资源写面 / `apply` 路由 / `409 stale-plan`；没有条件头或 base 校验；只有旧 `/plan` / `/commit` / `/registry`；`/commit` 无 base、写盘前只比较 `baseText`。 |
| 摘要函数经 core 依赖注入（`control` 矩阵只允许 `node:path`，参照 `CatalogHash` 先例），测试可注入确定性实现。 | 尚无计划基线的摘要函数；`CatalogHash` 注入先例存在（`src/assembly/catalog.ts:31-32,141-143`；宿主 SHA-256 在 `src/dsh/host/catalog.ts:139-140`）。 |
| 所有进程内写路径（新资源 apply、旧 `/commit`、旧 `/registry`、组资源写）共用共享写编排层单一写临界区，覆盖「重读 → 重计划 → base 校验 → 逐文件写盘 → 失效两注册表 → bump 读令牌一次」；纯 plan 不入锁；跨进程 LWW、无 lockfile；取消只在文件边界。 | 没有写临界区 / 锁 / 文件边界取消；`guard` 只在 handler 入口；`planDirtyEdits` 不接 signal；旧 `/commit`、`/registry` 仍各自为政。 |
| 一切写提交端点无论 2xx / 计划拒绝 / 冲突 / 部分失败 / 未知 / 中断，返回前统一 `core.invalidate()`（两注册表）+ `tokens.bump()` 恰好一次；客户端写后统一回读一次；净零 `unchanged: true` 仍失效 + bump。 | 只有含 `ok` 行的报告 bump；计划拒绝 / 全失败 / 净零不 bump；`/commit` 不失效 `agentRegistry`；`/registry` 只失效 `aliasRegistry`；`WriteSuccess` 无 `unchanged`；客户端两套回读状态机未统一。 |
| 状态 / `code` 统一全局优先级（409 conflict/read-only > 404 not-found > 500 internal，同一套浏览器安全 helper 取代 `statusForWriteReport` 首失败 + `codeForReport` 任意 conflict 分叉）；旧 `/commit` 多文件混合失败按此修正；报告行归属统一 `editIndices`（弃 `itemIndexes`）。 | 仍是首失败定状态 + 任意 conflict 定 409 code；`WriteReport` 行没有 `editIndices` / `itemIndexes` 归属；`planDirtyEdits` 仍按分组 `firstIndex` 记未知 agent 拒绝。 |
| `MAX_EDITS = 200` 单一来源移至 control；`WriteRejectionCode` 扩展到 registry 计划码等（#189 建议，随 #228 裁）。 | `MAX_EDITS = 200` 仍在 `src/dsh/host/limits.ts:11-12`；`WriteRejectionCode` 仍只有 5 个文档码（`src/control/types.ts:130-135`）；registry 拒绝码仍是单行报告 + 旧码（`WriteFailureCode`）。 |
| 旧 `/plan`、`/commit`、`/registry` 定为过渡 legacy 兼容 adapter，委托统一内核；旧 RPC 方法与 `ControlClient` 旧写成员同进退；退役条件与 Deprecation / Sunset 另定。 | 旧三路由就是当前唯一写路径，没有委托对象；RPC 仍是旧 10 操作；`ControlClient` 仍含旧写成员（`plan` / `commit` / `applyRegistryEdit` / `invalidate`）。 |

**结论**：plan base 的**契约方向已定**（读集内容摘要、不透明、无盐、可注入摘要函数、409 `stale-plan`、写后仍失效 + bump），但**计算方式、编码、版本前缀、状态码落线、统一写内核、失效力与回读**都未实现；`#228` 也尚未裁决新写面的编辑联合与信封。本文只记录这一差距，不代替裁决。

## 3. 宿主静态资源与客户端模块加载器（DSH `dsh-v0.3.0-rc.4`，pin `22a53e17f6`）

### 3.1 静态资源 / 缓存验证器先例

| 资源面 | 服务方 / URL | 验证器与缓存头 | 摘要 / 版本来源 | 证据 |
| --- | --- | --- | --- | --- |
| Web shell 普通静态文件（非 index） | `frontend-static`，按 dist 相对路径读取 | **弱 ETag** `W/"<base64url(sha1(body))>"`；`cache-control: no-cache`；`If-None-Match` 与 ETag **精确字符串相等**才 304（无列表 / 无 `*` / 不做 `W/` 归一）；304 无 body，响应头带同一 ETag 与 no-cache | 对实际读出字节做 SHA-1（base64url）；注释说明选弱是因为 gzip 会改变传输字节 | `.vendor/deepseek-harness/packages/host/frontend-static/src/index.ts:88-113`、`packages/host/frontend-static/README.md:48`、`packages/host/frontend-static/tests/frontend-static.spec.ts:392-419` |
| 渲染后的 index | 同上，仅 index 路径 | 不携带缓存头 / ETag（由 `renderIndex` 生成 HTML） | — | `frontend-static/src/index.ts:97-108`；README `.48` |
| 插件 combo 入口脚本 / source map | `dsh-client-modules`，`/plugins/??<ids...>&rev=<rev>`（及其 map） | `cache-control: public, max-age=31536000, immutable`；**无 ETag**；rev 不匹配 / 未知 URL → 404；首次 GET 构建 body 并缓存；HEAD 不构建 body | 每包 `artifactRevision` = SHA-1 12 位十六进制，输入为 `('plugin-artifact', mtimeMs, ctimeMs, size)`（不读内容）；combo rev = 对有序行 `(id, rev)` 做 framed SHA-1 12 位 | `packages/client/modules/src/index.ts:208-214,233-249,455-462,500-525,781-795`；README `.123` |
| 包内 chunk / chunk map | `dsh-client-modules`，`/plugins/<pkg>/client.<name>.js?rev=<ownerRev>`（map 加 `.map`） | `cache-control: immutable`；**无 ETag**；只有 URL 与当前 owner rev 及文件名规则完全匹配才 200，否则 404；不扫描 / 不预读 sibling chunk；`client.node.js` / `client.node.*` 永不作为浏览器 chunk 提供 | chunk 名必须匹配 `CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/`；复用 owner 的 stat 哈希 rev；chunk 不单独计算内容哈希 | `packages/client/modules/src/chunks.ts:10-13`、`packages/client/modules/src/index.ts:1211-1267,1317-1345`；README `.43, .123` |
| 包资源（图片 / 字体） | `dsh-client-modules`，`/plugins/<pkg>/assets/<path>`，落点由包的 `./assets/*` 导出 + 包的 manifest `require.resolve` 决定 | **强 ETag** `"<assetPath>"`；`cache-control: public, max-age=31536000, immutable`；`x-content-type-options: nosniff`（SVG 加 `content-security-policy: script-src 'none'`）；`If-None-Match` 与 ETag 精确相等 → 304 且不打开文件；每次请求从磁盘流式读 body | 构建把资源字节 SHA-1 的前 12 位十六进制插入扩展名前（`<name>-<rev>.<ext>`），因此 URL 路径本身即内容版本；每个路径段按 `encodeURIComponent` 后补编码 `! ' ( ) *` | `packages/client/modules/src/assets.ts:38-61,63-90`、`src/index.ts:1277-1312`；README `.39` |
| 宿主设置数据面 | `settings-controller` | 读结果带 `revision`；写方法带 body 内 `expectedRevision`（`undefined` 为无条件写）；不是 ETag，不使用 `If-Match` / 412 | 领域 revision，不是内容哈希 | `.vendor/deepseek-harness/packages/api/settings-controller/src/index.ts:59,115-161,195-206`；ADR-0014 `.8` 的背景说明 |
| WebServer 准入拒绝 | `host/webserver` | 认证 / 来源拒绝响应带 `Cache-Control: no-store`；无统一 ETag / 缓存验证中间件 | — | `packages/host/webserver/README.md:67`、`src/index.ts:638,727` |

补充：在 `.vendor/deepseek-harness/packages` 源码中检索 ETag 只命中 `frontend-static/src/index.ts` 与 `client/modules/src/index.ts` 两处（另有 README / 测试与上述 `no-store` 等通用头）；没有共享的 validator 库，也没有 BLAKE3 相关的 ETag 实现。`frontend-static`、`modules` 的 ETag 比较都是**精确字符串相等**，与我在第 1 节 control wire 的弱比较（去 `W/`、逗号列表、`*`）不同。

### 3.2 客户端模块加载器：注册、chunk 身份、命名与清单

- **注册接口**：`window.__ModuleLoader__` 是宿主注入的 facade，启动前是 queue 模式、`create()` 之后切到 live 模式；`load(registration)` 接收 `DshClientModuleManifest`。字段（来自 `@deepseek-ai/dsh-package-manifest`）：`id: string`、`chunk?: string`、`deps?: readonly string[]`、`factory: (require) => exports`、`meta?`、`provides?`（`provides` 仅限 `immediately` 行的 entry 注册）（`.vendor/deepseek-harness/packages/util/package-manifest/src/client-module.ts:49-69`；`client/modules/src/client/manifest.ts:451-467`）。
- **chunk 身份与命名**：entry 的模块 id 是包名；chunk 的模块表 id 是 `${ownerId}/${fileName}`（`client/modules/src/client/system.ts:90-93`）；`fileName` 必须匹配 `CLIENT_CHUNK_FILE`（`client.<name>.js`），`deps` 只能列同包 `./client.<name>.js`（`system.ts:57-77,254-257`）。注册的 `chunk` 与 `id` 必须一致，否则拒绝（`system.ts:254-263`）。
- **加载路径**：`require.async("./client.<name>.js", { deps? })` 是包内懒加载通道；`deps` 只省一轮（预取同组 chunk），真正必须先到达的是**被请求 chunk 自己注册里的 `deps`**，模块系统递归下载并在运行 factory 前注册（`system.ts:516-594`；`package-manifest/src/client-module.ts:27-43`）。同步 `require("./client.<name>.js")` 只接受同包已注册 chunk，否则抛错（`system.ts:617-631`）。
- **URL 派生**：浏览器从 owner 的 boot graph 行（`row.url` 形如 `plugins/??<pkg>/client.js&rev=<rev>`）与当前 rev 计算 chunk URL：`/plugins/<pkg>/client.<name>.js?rev=<rev>`（`system.ts:95-106`）。宿主端 `chunkRequest` 要求请求的 `pathname + search` 精确等于按当前 record 计算的 `chunkUrl(id, fileName, rev, sourceMap)`，否则 404（`modules/src/index.ts:1211-1229`）。
- **boot graph 即运行时清单**：宿主把结构化的 boot graph 注入 `window.__DSH_BOOT__`（行含 `id` / `rev` / `url` / `external` / 隔离等；`manifest.ts:463-468`、README `.129`）。每包 rev 来自文件 stat（mtimeMs / ctimeMs / size）经 framed SHA-1 12 位；combo rev 由有序行 rev 派生；不变 artifact 重启后保留 rev。宿主不在服务端扫描 sibling chunk；chunk-only 重建由构建侧 stamp `client.js` 改变 owner rev（README `.123`）。
- **没有的东西**：没有 per-chunk 内容哈希、没有 chunk 级 ETag 响应头、没有发布侧 manifest 文件、没有 chunk 内容寻址 URL（资源 asset 除外，见 3.1）；chunk 身份只由「包名 + 文件名 + owner rev」确定。

## 4. 本仓客户端构建与产物（`scripts/`）

| 面 | 现状 | 证据 |
| --- | --- | --- |
| 入口与命名 | 唯一入口 `src/dsh/client/index.ts` → `lib/client.js`；三个懒加载 chunk 源为 `editor` / `list` / `registry`，目标名 `client.editor.js` / `client.list.js` / `client.registry.js`；共享 chunk 也由 `chunkFileNames: "client.[name].js"` 命名（本次实跑产出 `client.diagnostic-text.js`；文档示例里的 `client.control.js` 可能随依赖拆分变化）。**无内容哈希**，名称稳定。 | `scripts/vite-client.config.ts:32-53`、`scripts/client-build/chunks.ts:11-20,33-38`；本工作树实跑构建产物 |
| Vite 构建配置 | 单入口 Vite lib CJS；`formats: ['cjs']`；`outDir: lib`、`emptyOutDir: false`、`sourcemap: true`、`exports: "named"`、`sourcemapExcludeSources: false`；`external: PLATFORM_EXTERNALS`；banner `registrationBanner`、intro/footer 包出 `factory:` 的 CJS 导出壳；source map 走 Vite 原生 flat v3 + `sourcemapPathTransform`。 | `scripts/vite-client.config.ts:22-54`、`scripts/client-build/sourcemap.ts:85-112` |
| 注册头 / `deps` | 每个 JS chunk 的 banner 生成 `window.__ModuleLoader__.load({ id: "dsh-agent-atelier", chunk: "<fileName>"?, deps: [...], factory: (require) => { ... } })`；主入口不带 `chunk`；`deps` 从 Vite `chunk.imports` 过滤出匹配包内 chunk 文件名的项并加 `./` 前缀、去重。 | `scripts/client-build/chunks.ts:58-85`、`scripts/client-build/plugins.ts:22-46,107-141` |
| chunk-loader / 异步通道 | 构建期插件按 `CLIENT_CHUNKS` 元数据把 `src/dsh/client/chunk-loader.ts` 替换为三个源入口的动态 `import()`；Rolldown 输出的 `Promise.resolve().then(() => require("./client.<name>.js"))` 被改写为 `require.async("./client.<name>.js")`（等长替换，保留行号 / source map）。 | `scripts/client-build/plugins.ts:22-45,107-141`、`src/dsh/client/chunk-loader.ts:1-33` |
| CSS / 资源 | 本仓 `.css` 导入被内联为幂等 `ensure()` 虚拟模块（注入 `<style data-plugin="dsh-agent-atelier#page">`），不产出 CSS asset；没有包资源（assets）流程。 | `scripts/client-build/plugins.ts:48-105` |
| 产物生命周期 | `build-client.ts` 清理 `lib/` 顶层的 `client.js` / `client.<name>.js` 及 `.map` 与历史 CSS asset，跑一次 Vite build，成功后 `utimesSync(lib/client.js)`，让宿主 owner rev（mtime / ctime / size）变化（即使只重建 chunk）。 | `scripts/build-client.ts:18-35`、`scripts/client-build/chunks.ts:46-56` |
| 内容哈希 / manifest / 缓存头 | **均无**：产物没有 hash 文件名、没有 manifest 文件（宿主 `__DSH_BOOT__` 是运行时 boot graph）、本仓源码不发 ETag / cache-control（静态资源由宿主 DSH 模块服务负责，见 §3）。 | 全仓 `src` / `scripts` 检索 `cache-control` / `ETag` 仅命中 control wire 与 read-token 相关；`scripts/client-build/chunks.ts` 命名模板不带 hash |
| 平台 external / 边界 | `PLATFORM_EXTERNALS = REACT_EXTERNALS + PRIMITIVES_EXTERNALS`（`react`、`react/jsx-runtime`、`@deepseek-ai/dsh-client-ui-primitives` 与其 `/client`）；矩阵中 `client` 与三个 chunk 层 `node: []`、`dsh/client` `node: []`、`control` 只许 `node:path`；浏览器窄入口运行期闭包禁止 `node:*` 与 `src/dsh/` / `providers/` / `core.ts` / `endpoint.ts` / `client.ts` 等服务端模块。 | `scripts/platform-runtime.mjs:13-22`、`scripts/checklist/matrix.mjs:121-129,140-193`、`docs/adr/0012-browser-wing-host-type-access.md:12-26` |
| 独立宿主 | 当前 `src/` / `scripts/` 未见独立宿主实现；地图 #162 把独立编辑器 / 独立宿主**实现**列为 out of scope，仅定规格；#167 / #169 仍开放。 | 地图 #162；本仓检索无 standalone 实现 |

**本工作树实跑验证（2026-12-26，`pnpm run build` 退出码 0；`lib/` 被 `.gitignore` 忽略，未提交）：**

- 产出 `lib/client.js`、`lib/client.editor.js`、`lib/client.list.js`、`lib/client.registry.js` 与共享 `lib/client.diagnostic-text.js`（无其他共享 chunk），各有对应 `.js.map`；`lib/` 顶层无 manifest / JSON 产物，文件名不含内容哈希。
- 注册头实样：`client.js` 为 `window.__ModuleLoader__.load({id:"dsh-agent-atelier",deps:["./client.diagnostic-text.js"],factory:...})`（主入口无 `chunk`）；`client.diagnostic-text.js` 带 `chunk:"client.diagnostic-text.js"`、`deps:[]`；`client.registry.js` 带 `chunk:"client.registry.js"`、`deps:["./client.diagnostic-text.js"]`；`client.editor.js` / `client.list.js` 的 `deps` 为空。
- `client.js` 内三处懒加载已变为 `e.async("./client.editor.js")` / `e.async("./client.list.js")` / `e.async("./client.registry.js")`（CJS factory 参数被压缩重命名，等价于 `require.async`）。
- 全部五个 map 均为 flat v3（无 `sections`）、`sourcesContent` 为真、`sources` 以 `/src/...` / `/node_modules/...` 开头；每个 JS 末尾为 `//# sourceMappingURL=<file>.map`。
- 构建过程中 Rolldown 对 `@tanstack/react-table` 的 `"use client"` 指令给出保留性 warning，不影响退出码；构建产物未提交、未改变工作树跟踪文件。

## 5. 仓内哈希 / 摘要 / 身份用法盘点

| 用法 / 落点 | 算法 / 形状 | 输入与用途 | 备注 / 证据 |
| --- | --- | --- | --- |
| Catalog digest（运行时唯一摘要） | 注入函数 `CatalogHash = (text: string) => string`；生产实现是 `createHash("sha256").update(text).digest("hex")` | `catalogCanonicalText(snapshot)`（mode / incomplete / 每条 agent 或 alias 的 JSON tuple，换行拼接）→ digest；写入 catalog message 的 source 并做发布闸门（相同 digest 不重复、变化追加替换） | `src/assembly/catalog.ts:31-32,124-143,346-350`、`src/dsh/host/catalog.ts:139-140,246,375`；`CatalogHash` 是「哈希函数经依赖注入」的先例 |
| `randomUUID` | `node:crypto.randomUUID()` | 原子写临时文件名（`.commit-<uuid>`）；catalog message id / stale notice id；summon 子 Agent id | `src/providers/fs/write.ts:13,28`、`src/dsh/host/catalog.ts:14,187,263`、`src/dsh/host/summon.ts:24,418` |
| `verify-host.mjs` SHA-256 | `createHash("sha256")` | 验证工具：文本 digest、lib 构建新鲜度、文件快照 sha256；不是运行时请求 / 资源路径 | `scripts/verify-host.mjs:16,184-186,430` 及 `:681` |
| 读令牌 revision | 每 handler / 内存适配器一个 `let revision = 0`，成功写 / `invalidate` 自增 | 生成 `W/"<revision>:<key>"`；不是内容摘要 | `src/control/read-token.ts:17-24`、`src/control/endpoint.ts:206,262,270,277` |
| `scanId` | 每请求自增序号（`ui-host` / handler localScanId），回显在 `/state`、`/invalidate`、`/prompt-preview` / `preview` | 丢弃过期回答 / 追踪请求，不是数据代次；不进入读令牌键 | `src/dsh/host/ui-host.ts:69-73`、`src/control/endpoint.ts:201-208`、`src/dsh/host/wire.ts:157-158`；`src/client/chunks/registry/prompt-preview-model.ts:13-16` |
| locale revision | 客户端译者运行时读 `AtelierLocaleFace` 的 `revision`，用于换新 `t` / `T` 引用 | 渲染身份，不是服务端数据 ETag | `src/client/ui-react/translator-runtime.tsx:100-107` |
| 宿主（vendor）哈希 | 静态文件弱 ETag：SHA-1 base64url；包资源：SHA-1 12 位内容版本文件名；bundle / combo rev：SHA-1 12 位 over stat / 行 rev | 宿主静态服务与模块解算（见 §3） | 无 BLAKE3；`createHash` 在 vendor 多用于 SHA-256 身份 / 完整性，非 ETag |
| 文档 / registry / chunk 内容摘要 | **不存在** | 没有文件字节哈希、内容寻址文档 / registry、chunk 内容哈希或持久化摘要存储 | 全仓 `src` 检索 `createHash` 只命中 `src/dsh/host/catalog.ts`；`node:crypto` 只在 providers/fs/write、dsh/host/catalog、dsh/host/summon |
| BLAKE3 | **无依赖 / 无实现** | `package.json` 无 blake3 包；Node `v24.22.3` 实测 `require("node:crypto").getHashes()` 不含 `blake3`；浏览器翼不能 `node:*` | 本地实测（2026-12-26，本工作树 `node -p`）；宿主源码也无 BLAKE3 ETag |

**分层约束提醒**：control 层矩阵只允许 `node:path`，若 plan base 用 SHA-256 / BLAKE3 等算法，按 #227 的决议应走依赖注入（`CatalogHash` 先例），由宿主或调用方提供实现；浏览器翼无 `node:crypto`、无新增平台 external，目前不能直接算哈希；`scanId` 与 revision 都不是内容摘要，不能替代内容摘要做基线 / 验证器。

## 6. 「chunk 资源 ID + 内部 CID + 服务端盐值」检索结果

检索范围与方法（全部只读取证）：

- 当前工作树全文（`docs`、`src`、`scripts`、`test`、根文档、`GLOSSARY.md`、`.scratch`）：检索 `BLAKE3` / `blake3`、`CID`、`盐` / `盐值` / `服务端盐`、`chunk 资源 ID` / `资源 ID` / `资源ID`；未命中实现或设计文档。
- 全部 git 引用（`git log --all -S` 对 `BLAKE3` / `盐值` / `CID`；`git grep` 对所有本地 / 远端分支的 `stale-plan` / `editIndices`）：无 BLAKE3 / 盐 / CID 提交记录；没有隐藏的 plan base 实现分支。
- 所有 research worktree 的 `docs/` 与主工作树未提交文件（`GLOSSARY.md` 改动、`handoff-2026-12-23.md`、`.scratch/` 等）：无相关命中。
- GitHub Issues 搜索（`gh issue list --state all --search`）：与主题相关的命中只有 wayfinder 票面：地图 #241、研究 #243、裁决 #244 / #245 / #246 / #249；`salt` 只命中 #246；#227 与 #177 的决议中出现「不含盐」「不复用读面弱 ETag / scanId」等相关表述。另有若干 `资源 ID` 泛词命中（#230 / #232 / #233 / #234 / #235 / #237 / #173 等）与本主题无关，不构成定义来源。

**结论**：仓库没有任何入库资料定义过「chunk 资源 ID + 内部 CID + 服务端盐值」的具体形状、字段、生成方式或存放位置。最完整的文字是地图 #241 Notes 的转述（「此前讨论中出现『chunk 资源 ID + 内部 CID + 服务端盐值』的 ETag 构造」）；#243 的问题重复同一表述；#246 把它列为待裁问题；#245 提到「与 chunk 资源 ID 等既有身份的关系」；#244 / #249 只作为范围 / 接缝相邻票出现。按检索结果，这属于维护者此前会话、未在本仓留档，不能从代码或文档核实原意。唯一相关的已落定约束是 #227：「plan base 不含盐、不含观测 / 健康等易变项」「不复用读面弱 ETag / revision / scanId」。若需知道原构造内容，必须由维护者补充。

## 7. 约束清单及其对 BLAKE3 双 ETag 的影响（只列事实与直接后果）

### 7.1 ADR-0014：读面令牌的边界

- 决策（`docs/adr/0014-read-face-invalidation-token.md:13-27`）：①令牌只服务读面，写面不设；②令牌是服务端权威的代际令牌，**不是内容哈希**——理由是「哈希要求先把结果算出来，正好抵消收益；本仓读面还要跑层合并；两个面的字节表示不同（REST 有信封，RPC 是裸结果），强验证器跨面不成立」；③一个令牌跨两面同值（REST 投影 `ETag` / `If-None-Match` → 304，RPC 不做条件请求，只随结果透传）；④第一刀不实现 RPC 流控；⑤同步不做但留位。
- 对 BLAKE3 双 ETag 的直接影响：
  - 若把读面令牌改成 BLAKE3 内容摘要 ETag，属于对 ADR-0014 决策 2 的**正面修订**，不能只改实现；需要重新讨论内容哈希成本、跨面强 / 弱验证器、REST 信封 vs RPC 裸结果不同字节的跨面同值问题。
  - 若保留现有读面令牌而另加 BLAKE3 双 ETag，则两者语义不同（存在性 / 代际 vs 内容同一性）；同一 URL / 同一面上的两个验证器如何并存、谁驱动 304，尚未裁决。
  - ADR-0014 的「写面不设令牌」意味着现状没有 `If-Match` / 412 或写面条件头先例；#227 的 plan base 明确不复用读面 ETag / revision / `scanId`、不靠 HTTP 条件头，base 是 body 内不透明字符串。
  - 实现事实与 ADR 后果的差异：当前 revision 只反映本 handler 的写 / `invalidate`，不检测外部改动（见 §1.3）；ADR 后果写「外部改动可检测」并未被实现满足；改成内容摘要会改变这一点，也会改变令牌的生成时机（读时算 hash）与性能假设。

### 7.2 浏览器翼运行期边界与分层矩阵

- 矩阵（`scripts/checklist/matrix.mjs:112-129`）：`control` 只放行 `node:path`；`client`、三个 chunk 层、`dsh/client` 的 `node` 均为空数组；`dsh/host` 允许 node / cordis；浏览器窄入口闭包还拒绝任何 `node:*` 与 `src/dsh/` / `providers/` / `control/core.ts` / `endpoint.ts` / `client.ts` 等服务端模块（`matrix.mjs:140-193`）。
- 平台 external（`scripts/platform-runtime.mjs:13-22`、`docs/adr/0012-browser-wing-host-type-access.md:16-26`）：浏览器运行期允许 import 的只有 React 运行时面（`react`、`react/jsx-runtime`）与宿主平台模块 `ui-primitives`（bare 与 `/client`）；其余 `@deepseek-ai/*` 只能 type-only；editor chunk 保持 react-free、不引入宿主原语。
- 对 BLAKE3 双 ETag 的直接影响：
  - 浏览器翼当前**不能** `import node:crypto`，也没有任何 BLAKE3 依赖；若浏览器侧需要计算 / 校验分块或组装散列，只能打包纯 JS / WASM 实现，或把算法作为宿主平台模块（需要改宿主平台清单与 ADR，超出本仓现状）。
  - BLAKE3 若只在构建 / 服务端算（静态 chunk 内容哈希、读面 ETag、plan base），浏览器只接收字符串，则不触发浏览器 `node:*` 限制；这是当前约束下唯一不需要改浏览器依赖图的路径。
  - 浏览器产物不能新增 bare 宿主 import；若要把哈希结果从宿主传入客户端，走已有 RPC / REST 响应字段或网页平台模块，不得绕过模块加载器 / 平台 external 清单。
  - control 层不能 `node:crypto`；plan base 的摘要函数必须是注入端口（`CatalogHash` 先例）或落在允许 node 的宿主层。

### 7.3 地图 #162 / #170 / #173：chunk 与独立宿主约定

- 已落定（地图 #162 Decisions so far / #170 / 规格 #173）：唯一入口 `src/dsh/client/index.ts` → `lib/client.js`；保留四个入口名 `client.js` / `client.editor.js` / `client.list.js` / `client.registry.js` 与懒加载 chunk 通道；共享 chunk 命名 `client.<name>.js` 一并发布；生产产物走 CJS factory + `window.__ModuleLoader__.load`；平台 external 取 `PLATFORM_EXTERNALS`；每个 JS 产物带 Vite 原生 flat v3 source map（`sources` 根相对、保留 `sourcesContent`）；不保留构建产物守卫（`test/client-build.test.ts` 已删）；构建后 touch `lib/client.js` 刷新 owner rev；薄构建链在 `scripts/vite-client.config.ts` / `scripts/build-client.ts` / `scripts/client-build/`。
- 独立编辑器 / 独立宿主规格（地图 #162 Notes）：独立宿主为本地 Node 服务 / CLI，默认绑定 `127.0.0.1`、仅本机、无鉴权、可传 port（含 0）；dev 用 Vite middleware 跑真实客户端源码（原生 ESM + HMR + 源映射），生产 / e2e 加载 `vite build` 产物；独立宿主不使用 DSH 相关包、复用本仓 DSH-free 包时用独立命名空间；加载通道用 Vite 配置（不模拟 DSH chunk 加载器）；数据面 REST、控制面 RPC 的边界先定，RPC 实现不在该图范围；**独立编辑器 / 独立宿主实现均 out of scope**（后续实施票）；e2e 独立命令（如 `pnpm test:e2e`）不进 `pnpm check`。当前仓内没有这些实现（#167 / #169 等仍开放）。
- 对 BLAKE3 双 ETag 的直接影响：
  - 在 DSH 真实宿主上，插件 chunk 的 URL / 缓存头 / ETag 由宿主 `dsh-client-modules` 决定；本仓无法只靠插件代码改变 `/plugins` 响应头或 chunk 身份规则；地图 #162 也把修改 DSH 宿主列为 out of scope。若要让 DSH 宿主的 chunk 带内容 ETag / 内容寻址，需要独立宿主实现或上游宿主接口变更（本仓现状不具备）。
  - 本仓构建侧可控制的是产物文件名、注册头（`id` / `chunk` / `deps`）与 source map；宿主约束 chunk 文件名必须匹配 `client.<name>.js` 正则，且浏览器按 owner rev 构造 URL；当前稳定名 + 每包 stat 哈希 rev 与「chunk 内容哈希」语义不同（任一 chunk 变化都会随 `touch client.js` 改变 owner rev，即使文件名不变）。
  - 若把内容哈希编码进文件名（例如 `client.editor.<hash>.js`），从宿主正则与 chunk URL 规则看**文件名理论上可容纳额外字符**（`[A-Za-z0-9._-]`），但当前构建、注册头、`deps` 正则、动态 require 改写与宿主 route 匹配都按现有规则工作，且 chunk 响应仍无 ETag、仍受 owner rev 查询串约束；这属于待裁决 / 待验证的接缝，不是现状。
  - 独立宿主尚未实现，因此「独立宿主的静态服务缓存头 / manifest」目前只有规格承诺（Vite 配置加载、DSH-free、本地服务），没有既存 ETag / 缓存头实现可供复用；BLAKE3 双 ETag 若落在独立宿主，可从零定义，若落在 DSH 宿主则受 §3 现状约束。
  - source map 与 chunk 文件一一对应；若引入内容哈希文件名或 chunk 级清单，需同步 Vite `chunkFileNames`、`registrationBanner` 的 `chunk` / `deps` 生成、`chunk-loader` 的动态 import 产物、以及宿主对 `client.<name>.js` 的识别；当前没有 manifest 发布物可做映射。

## 8. 供下游裁决的事实清单

**给 #244（目标范围与消费者）**

- 当前实际使用读面令牌的面只有 3 个 GET（`state` / `registry-view` / `prompt-lineage`），且客户端 UI 尚未消费 `ReadTokenPort`；`plan` / `commit` / `registry` / `prompt-preview` 等其他面没有令牌。
- 当前 `plan base` 没有任何活代码消费者或生成器；`/plan` 的 `WritePlan` 不携带 base；`/commit` 只按当前磁盘重新计划。
- 静态 chunk 由宿主 `dsh-client-modules` 服务（非本仓静态服务），宿主不发送 chunk ETag；包资源才有内容版本文件名 + 强 ETag。本仓独立宿主尚不存在。
- 读令牌是 revision 代际而不是内容哈希；外部改动不触发 bump；ADR-0014 明确否决用内容哈希做读面令牌；任何改为内容 ETag 的方案需要 ADR 修订或另立并存语义。
- 仓内唯一可复用的摘要注入先例是 `CatalogHash`（`src/assembly/catalog.ts`），且只在宿主侧由 `src/dsh/host/catalog.ts` 提供 SHA-256；没有 BLAKE3 依赖。
- 浏览器翼禁止 `node:*`，平台 external 只有 React + `ui-primitives`；独立宿主 / DSH 宿主的边界见 §7.2 / §7.3。

**给 #245（分块模型、组装散列输入与双 ETag 语义）**

- 当前「chunk」是构建 chunk（editor / list / registry / 共享 chunk），不是 BLAKE3 的 1KiB 数据分块；两者之间没有现成映射或 CV 持久化。
- 宿主 chunk 身份 = 包名 + 文件名 + owner stat 哈希 rev；无 per-chunk 内容哈希；chunk 响应无 ETag；未知 rev 直接 404；同一包的所有 chunk 共用一个 owner rev。
- 宿主包资源是「内容版本文件名 + 强 ETag（路径）」先例；`frontend-static` 是「字节 SHA-1 弱 ETag + `no-cache`」先例；两者都没有 BLAKE3，也没有分块 / 组装双 ETag。
- 当前 HTTP 条件读只对 3 个读路由存在；`If-None-Match` 弱比较支持列表与 `*`，304 只有 ETag；无 `If-Match` / 412 先例；`ETag` / 304 的语义选择会影响测试与客户端。
- 宿主的 `window.__ModuleLoader__.load` 注册只接受 `id` / `chunk` / `deps` / `factory` / `meta` / `provides` 形状；chunk 文件名受正则约束；没有可放「内部 CID」的字段或清单。

**给 #246（分块资源 ID、内部 CID、服务端盐值与 BLAKE3 角色边界）**

- 仓库无任何 `CID` / 服务端盐 / chunk 资源 ID 的定义、字段、存储或生成代码（§6）；仅票面引用维护者此前会话。
- 现有读令牌不含盐；#227 明确 plan base「不含盐」；宿主静态资源 ETag 也不含盐；无旧盐值可迁移 / 轮换。
- 现有身份命名：读令牌键（`state` / `registryView` / `promptLineage` + scope + query）、chunk 模块 id（`<pkg>/<fileName>`）、包资源路径（含内容 rev）、plan base 尚无实现；没有内容寻址 ID 体系。
- 若保留 / 引入盐，需回答：盐的存放、轮换、对位一致 / 跨端缓存与持久化的影响；仓库现状没有任何盐存储或配置面。
- `chunk 资源 ID` 若指每个构建 chunk 的稳定标识，当前事实是「包名 + 文件名」；若指内容寻址 ID，则需新增构建 / 宿主 / 清单能力，现有规则不提供。

**给 #247（持久化状态、失效重建、增量更新与位一致验收）**

- 仓内没有持久化摘要 / CV / 哈希状态；`revision` 在被令牌源构造时从 0 开始、不落盘；宿主 rev 每次从 stat（mtimeMs / ctimeMs / size）现算；包资源 rev 在构建时由内容 SHA-1 写进文件名；catalog digest 每 pre-step 现算。
- 宿主对 mtime / ctime / size 相同的 artifact 视为未变；只重建 map 不改 rev 时需保持一致性（既有研究提到 map 响应缓存与 rev 的关系）。
- 没有 BLAKE3 依赖、没有 CV 序列化格式或持久化文件约定；若引入持久化状态，需要新增存储位置 / 失效重建策略（本仓无先例可复用，除了上述零散缓存）。
- Node 24.22.3 自带的 `node:crypto` 不含 BLAKE3（本地实测），跨端位一致需依赖外部实现（归 #242 研究覆盖，本文不重复）。

**给 #249（与现有读令牌、HTTP 条件请求、plan base 的接缝与迁移兼容）**

- 读令牌现格式：`W/"<revision>:<encodeURIComponent(JSON.stringify(parts))>"`；REST 以 `etag` 头 + `if-none-match` 弱比较（去 `W/`、逗号列表、`*`）→ 无 body 304；RPC 透传 `{ value, token }`；200 读 `cache-control: no-store`，304 仅 `etag`；双面同值依赖共享 handler 实例。
- 写面：旧 `/commit` 成功才 bump（且不 invalidate agentRegistry）；`/registry` 成功才 bump + 仅 aliasRegistry.invalidate；`invalidate` 显式 bump；无 `stale-plan` / base / `If-Match`；旧 helper 状态优先级与 #227 决定不一致（§2.2）。
- 宿主先例：`frontend-static` 弱 ETag + `no-cache` + 精确比较；`client/modules` chunk/combo 无 ETag + rev URL + immutable + 未知 rev 404；包资源强 ETag（路径）+ immutable + 精确比较。三者的验证器语义 / 比较规则不一致，最新协议若统一需明确采用哪一种。
- 迁移面：令牌实现集中在 `src/control/read-token.ts`、`endpoint.ts`、`src/dsh/host/wire.ts`、`http-client.ts`、`read-token-port.ts`、`src/dsh/host/endpoint.ts` 与既有测试（`test/endpoint-seam.test.ts`、`test/control-rpc-surface.test.ts`、`test/prompt-lineage-route.test.ts`、`test/control-client.test.ts` 等）；客户端 UI 尚未消费令牌读方法，但改动仍会触及三适配器、RPC codec 与宿主静态服务。
- 旧路由 / 旧 RPC：`/plan` / `/commit` / `/registry` 与旧 `ControlClient` 写成员仍在；#227 已定它们为 legacy adapter 并计划与 UI 迁移同版删除，但无实现 / 迁移进度。
- ADR-0014 是否需要修订、是否允许强 ETag、是否保留弱令牌，属于 #244 / #249 的裁决范围；本文不预设结论。

## 9. 前序研究与 ADR 指针、已核实差异

- **ADR-0014** `docs/adr/0014-read-face-invalidation-token.md`（2026-12-21 落定）：读面令牌是代际令牌而非内容哈希、双面同值、写面不设、RPC 不做条件请求、同步留位。
  - 已核实差异：ADR 背景 `.8` 说「ETag 只出现在静态资源，且是弱验证器」，并引用 `settings-controller` / `client/modules` / `frontend-static`。在当前 rc.4 vendor 中：`frontend-static` 普通文件确实是弱 ETag（SHA-1 字节）；但 `client/modules` 的包资源使用**强 ETag** `"<assetPath>"`，bundle / combo / chunk 则**没有 ETag**（只有 rev URL 查询串 + immutable）；`settings-controller` 用的是 body 内 `revision` / `expectedRevision` 而非 ETag。也就是说「弱验证器」不是宿主所有静态资源的统一现状；若下游把「宿主静态 ETag 先例」当单一语义，需要区分这三类。
  - 已核实差异：ADR 后果 `.43` 写「外部改动可检测」，但现实现 revision 只由本 handler 的成功写与 `invalidate` 推进（§1.3），外部文件 / 观测 / 装配 / 策略变化不会自动产生新令牌；前序研究 `docs/research/2026-12-21-network-layer-adapters.md` §6.3 已指出，现状未变。
- **`docs/research/2026-12-21-endpoint-seam-typert-rpc.md`**（pin `22a53e17f6`）与 **`docs/research/2026-12-21-network-layer-adapters.md`**：记录了读面令牌的初版设计与宿主静态资源先例。
  - 行号 / 路由数已漂移：旧研究引用的 `src/control/endpoint.ts:137-185` 等令牌代码现在位于 `src/control/read-token.ts` 与 `src/control/endpoint.ts:200-302`；旧文写「九条 exact 路由 / 两读面」，当前是十条路由、三个带令牌读面（含 `prompt-lineage`）。网络适配器研究 §6.3 的失效覆盖缺口、§5.2 的「304 仅 ETag」观察仍基本成立；当前额外确认 200 读带 `cache-control: no-store`。
- **#188 研究稿**（票 #188 评论 2026-12-24；分支 `research/change-set-preview-apply-semantics`，commit `88c1a40`，`docs/research/2026-12-24-change-set-preview-apply-semantics.md`，未合入 HEAD）：首次推荐「plan 返回按读集内容摘要计算的不透明 base；apply 带 base 不符 → 409 stale-plan 零写；不复用读面 revision / scanId；不存服务端 plan token」。
  - 其「stale-plan 不失效、不 bump」的旧表述已被 #227（2026-12-26）明确否定：按 #226 Q13，stale-plan 仍统一 `core.invalidate()` 两注册表 + `tokens.bump()` 一次并统一回读。
  - 其行号引用基于 #199 / #200 后、#209 前版本；当前活代码复核：其指出的「文档 commit 不调 `agentRegistry.invalidate()`、registry 只失效 `aliasRegistry`」缺口仍存在；其余部分（统一内核未落地、两套客户端状态机、状态 helper 分叉、非 2xx 过滤 ok 行）仍与 HEAD 一致。
- **#189 研究稿**（分支 `research/change-set-contract-compat`，commit `bf2faff`）与 **#187 研究稿**（`research/change-set-batch-semantics`，commit `1c85a83`）：前序批次 / 契约研究；未合入 HEAD，供 #228 参考。
- **地图 #177 的 Decisions so far**（2026-12-25 #226、2026-12-26 #227）：已记录统一变更集 / 单实体资源写面 / plan base / stale-plan / 写临界区 / 状态优先级 / legacy adapter 等决议；**均未在 HEAD 实现**（§2.2）。
  - 票面记录差异：#227 评论 §4 已裁「状态 / code 统一全局优先级，同一套 helper 取代 `statusForWriteReport` / `codeForReport`」；而 #228 票面（截至 2026-12-26）第 4 点仍把「是否继续 `statusForWriteReport` / `codeForReport` 单一实现，还是采纳 #227 全局严重度优先级」列为待裁。下游以 #227 决议为最新记录，但需 #228 收口时对齐票面，避免两套口径。
- **#162 地图 / #170 / #173 规格**：Vite 单入口动态 chunk、四入口名 + 共享 chunk 命名、CJS factory + `window.__ModuleLoader__.load`、`require.async` 改写、source map、external 单源、touch `client.js`、删除构建守卫，均已按当前 `scripts/` 源码核对；独立宿主只有规格、无实现（§7.3）。
- **#241 / #243 转述的「chunk 资源 ID + 内部 CID + 服务端盐值」**：无仓库 / 分支 / 文档 / 代码 / 提交痕迹（§6）；仅票面文字。`#242`（BLAKE3 链值 / 持久化 / 实现生态研究，同事正在进行）与本文互补，本文不重复其生态调研。
- **未发现的前序资料**：`docs/research/` 现有篇目中没有更早的 ETag / plan base / chunk 内容哈希专门研究；此前的读令牌、网络层、写接缝研究见上。

## 10. 未决问题（交下游裁决，不在本文收口）

1. **范围（#244）**：BLAKE3 双 ETag 先服务静态 chunk、读面令牌、plan base，还是先抽统一摘要层？读面令牌是否继续保留 revision 语义、还是修订 ADR-0014 改为内容验证器？DSH 宿主静态服务 / 独立宿主的边界如何分？
2. **读令牌与 HTTP（#249）**：若引入内容哈希 ETag，是替换 `W/"<revision>:<key>"` 还是并存？强 / 弱验证器如何选？是否保留两面同值（REST 信封 vs RPC 裸结果）？304 / 缓存头（当前 200 读 `no-store`、304 仅 ETag）怎么定？是否引入 `If-Match` / 412 或维持写面不设令牌？外部改动检测、revision 重启归零、客户端 `ReadTokenPort` 消费如何补？
3. **plan base（#177 / #228）**：读集如何定义 / 规范化（文档原文、registry 层原文 / 存在性 / scope / 解析输入）？摘要算法（是否 BLAKE3）、编码、版本前缀、注入端口如何定？base 比对与计划拒绝顺序、409 stale-plan、写后 invalidate + bump + 回读的落地时机与旧路由兼容？`#228` 的编辑联合 / 拒绝码 / 信封 / 状态优先级 / RPC 操作表 / 客户端端口仍未决。
4. **静态 chunk / ID / CID / 盐（#245 / #246）**：BLAKE3 分块是规范 1KiB 分块还是资源级 chunk？资源 ID / 内部 CID / 服务端盐是否保留、由谁生成、放哪里、如何轮换？盐是否与位一致 / 跨端缓存冲突？chunk ETag 编码、强 / 弱、清单 / 文件名 / 响应头落点？DSH 宿主 `/plugins` 目前不发送 chunk ETag 且限制 rev 路由；要么依赖宿主变更 / 独立宿主，要么接受当前无 ETag 的 chunk 服务。
5. **持久化与验收（#247 / #248 / #250）**：分块 CV / 组装散列状态如何持久化、失效重建、增量更新与位一致验收？实现形态（原生 / WASM / 纯 JS）与启动 / 内存成本、性能口径？这些依赖 #242 的研究输入，本文只提供仓内无现成实现、Node 24 crypto 无 BLAKE3 等约束事实。
6. **迁移（#249）**：旧读令牌、旧 `/plan` / `/commit` / `/registry`、旧 `ControlClient` 写成员、REST / RPC 两面的迁移顺序与兼容窗口；旧测试与契约更新；ADR-0014 / 相关研究稿修订落点。

## 11. LSP 使用与限制

- **尝试的工具**：`lsp_symbols`，目标 `src/control/read-token.ts`（计划再查 `src/control/endpoint.ts`）。调用返回 `ToolCallError: no LSP server is configured for files with the ".ts" extension — add an entry to the lsp-actions servers table, or register an LSP provider on ctx.lsp`。因此本会话的五个只读 LSP 工具（`lsp_symbols` / `lsp_diagnostics` / `lsp_completion` / `lsp_signature` / `lsp_inlay_hints`）在本工作区不可用；未执行 diagnostics 基线（本任务不改 TS / TSX；且同一配置错误）。
- **回退**：全部 TS / TSX 定位改为 `grep` + `read` 逐文件核对；Markdown / `.mjs` 与 `.vendor` 宿主源码按仓库规则本就不在 LSP 覆盖范围。本稿所有行号均对当前工作树 HEAD `4e7383b` 的 `read` / `nl` 输出手工核对，未使用旧研究稿的行号（并在 §9 标明漂移）。
- **使用反馈**：若希望在 research / 实施会话中依赖 LSP 做符号定位，需要在当前会话 / worktree 配置 `.ts` 的 LSP server（`lsp-actions` 或 `ctx.lsp` provider）；否则应按 AGENTS.md 如实记录不可用并回退，不要把「LSP 失败」当成符号不存在。前序研究 #188 的记录称其 `lsp_symbols` 对 `writes.ts` 成功（90 个符号），说明这是会话 / 配置差异而非仓库无 TS 源码。
- **权威门**：本任务是纯 Markdown 研究稿，未改任何 TS / TSX；依赖按仓库规则用 `node scripts/pnpm-worktree.mjs sync --root <worktree>` 同步；为让 anchors 守卫解析 `.vendor` 路径，按 `docs/agents/harness-facts.md` 用 `node scripts/vendor-worktree.mjs --root <worktree>` 物化共享 inode 农场（未写 vendor）。提交由 pre-commit 钩子执行静态守卫 + typecheck + vitest（不以 `--no-verify` 绕过）。

## 12. 一手来源清单

**本仓活代码（HEAD `4e7383b`）**

- 读令牌与读面：`src/control/read-token.ts`、`src/control/read-token-port.ts`、`src/control/endpoint.ts`、`src/control/client.ts`、`src/control/http-client.ts`、`src/control/rpc-client.ts`、`src/dsh/host/wire.ts`、`src/dsh/host/ui-host.ts`、`src/dsh/host/endpoint.ts`。
- 写面：`src/control/core.ts`、`src/control/writes.ts`、`src/control/registry-edit.ts`、`src/control/types.ts`、`src/control/client-errors.ts`、`src/dsh/host/limits.ts`、`src/client/features/page.tsx`、`src/client/ui-core/registry-writes.ts`、`src/client/chunks/registry/prompt-model.ts`。
- 构建与约束：`scripts/vite-client.config.ts`、`scripts/build-client.ts`、`scripts/client-build/chunks.ts`、`scripts/client-build/plugins.ts`、`scripts/client-build/sourcemap.ts`、`scripts/platform-runtime.mjs`、`scripts/checklist/matrix.mjs`、`src/dsh/client/chunk-loader.ts`、`src/dsh/client/chunk-contracts.ts`。
- 哈希 / 摘要：`src/assembly/catalog.ts`、`src/dsh/host/catalog.ts`、`src/providers/fs/write.ts`、`src/dsh/host/summon.ts`、`scripts/verify-host.mjs`。
- 测试：`test/endpoint-seam.test.ts`、`test/control-rpc-surface.test.ts`、`test/control-client.test.ts`、`test/prompt-lineage-route.test.ts`、`test/host-wiring.test.ts`。
- 文档：`docs/adr/0014-read-face-invalidation-token.md`、`docs/adr/0012-browser-wing-host-type-access.md`、`docs/adr/0013-rpc-primary-face-zero-abstraction.md`、`docs/control/README.md`、`docs/client/README.md`、`docs/dsh/README.md`、`docs/agents/harness-facts.md`（路径 / LSP / vendor / worktree 节）、`docs/research/2026-12-21-endpoint-seam-typert-rpc.md`、`docs/research/2026-12-21-network-layer-adapters.md`。

**宿主 vendor（主工作树 `.vendor/deepseek-harness`，pin `22a53e17f6` / `dsh-v0.3.0-rc.4`）**

- `packages/host/frontend-static/src/index.ts`、`README.md`、`tests/frontend-static.spec.ts`。
- `packages/client/modules/src/index.ts`、`src/chunks.ts`、`src/assets.ts`、`src/client/system.ts`、`src/client/manifest.ts`、`README.md`。
- `packages/util/package-manifest/src/client-module.ts`；`packages/api/settings-controller/src/index.ts`；`packages/host/webserver/src/index.ts` 与 `README.md`。

**GitHub 票面（均 `Golandro/dsh-agent-atelier`）**

- 本票 [#243](https://github.com/Golandro/dsh-agent-atelier/issues/243) 与地图 [#241](https://github.com/Golandro/dsh-agent-atelier/issues/241)（Notes / Decisions so far）。
- 写面地图 [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)（Decisions so far 收录 #226 / #227）、[#226](https://github.com/Golandro/dsh-agent-atelier/issues/226)、[#227](https://github.com/Golandro/dsh-agent-atelier/issues/227)（2026-12-26 决议评论）、[#228](https://github.com/Golandro/dsh-agent-atelier/issues/228)（open）。
- 前序研究 [#188](https://github.com/Golandro/dsh-agent-atelier/issues/188)（评论与分支 `research/change-set-preview-apply-semantics`，`88c1a40`，`docs/research/2026-12-24-change-set-preview-apply-semantics.md`）、[#189](https://github.com/Golandro/dsh-agent-atelier/issues/189)（`research/change-set-contract-compat`，`bf2faff`）、[#187](https://github.com/Golandro/dsh-agent-atelier/issues/187)（`research/change-set-batch-semantics`，`1c85a83`）。
- 客户端构建 / 独立宿主：[#162](https://github.com/Golandro/dsh-agent-atelier/issues/162)（地图，#170 / #164 / #165 / #168 等子票决策）、[#170](https://github.com/Golandro/dsh-agent-atelier/issues/170)、规格 [#173](https://github.com/Golandro/dsh-agent-atelier/issues/173)；[#167](https://github.com/Golandro/dsh-agent-atelier/issues/167) / [#169](https://github.com/Golandro/dsh-agent-atelier/issues/169)（open）。
- 相关方向票：[#242](https://github.com/Golandro/dsh-agent-atelier/issues/242)（BLAKE3 链值 / 持久化 / 实现生态研究，另一张进行中的 research）、[#244](https://github.com/Golandro/dsh-agent-atelier/issues/244)、[#245](https://github.com/Golandro/dsh-agent-atelier/issues/245)、[#246](https://github.com/Golandro/dsh-agent-atelier/issues/246)、[#247](https://github.com/Golandro/dsh-agent-atelier/issues/247)、[#249](https://github.com/Golandro/dsh-agent-atelier/issues/249)。
