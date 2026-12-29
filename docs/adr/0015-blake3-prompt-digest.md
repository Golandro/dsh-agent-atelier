# 0015 — BLAKE3 提示词摘要、双 ETag 与读面内容清单令牌

状态：**2026-12-27 落定**（来源：map [#241](https://github.com/Golandro/dsh-agent-atelier/issues/241) 决议票 [#244](https://github.com/Golandro/dsh-agent-atelier/issues/244) / [#245](https://github.com/Golandro/dsh-agent-atelier/issues/245) / [#246](https://github.com/Golandro/dsh-agent-atelier/issues/246) / [#247](https://github.com/Golandro/dsh-agent-atelier/issues/247) / [#248](https://github.com/Golandro/dsh-agent-atelier/issues/248) / [#249](https://github.com/Golandro/dsh-agent-atelier/issues/249) / [#250](https://github.com/Golandro/dsh-agent-atelier/issues/250) / [#251](https://github.com/Golandro/dsh-agent-atelier/issues/251)、交付决定 [#253](https://github.com/Golandro/dsh-agent-atelier/issues/253)，实施票 #254 / [#255](https://github.com/Golandro/dsh-agent-atelier/issues/255) / [#256](https://github.com/Golandro/dsh-agent-atelier/issues/256)）。本文是决议票的规范摘要与源码/验证指针，不复制接口签名；签名与字段形状以 `src/contract/digests.ts`、`src/contract/types.ts` 与 `src/catalog/digest.ts` 为准。

**修订（#310 / W4-终态收口）**：汇总 #295 / #296 / #297 的 W4 收口，不改本 ADR 摘要公式、令牌、报告与写后权威读取语义：

- 摘要公式（`b3s:` / `chunkDigest` / `entryDigest`）、内容清单令牌（`b3s:` + base64url(BLAKE3(规范 JSON 清单))）、三读面与模型详情令牌、写后一次权威读取 / 重算与 `WriteReport.digests` / 写后薄资源表示的报告语义全部不变。
- 内置通用管理器（`src/control/model-group/generic-policy-manager.ts`）经内核公共入口 `writePreparedFile` 原子写其私有 `model-groups.yaml`（同层配置目录；严格解析与单行手术私有在 `src/control/model-group/group-state-file.ts`，不从公共入口导出）；永不触碰 `registry.yaml` / 模型条目文件，不产生提示词摘要载荷，组选择写报告 `digests: []`；写后权威读取仍只在唯一 `WriteKernel` 写锁内做一次。
- 模型落点 / 只读谓词（`modelLandingOf` / `isReadOnlyModelEntry`，`src/catalog/model-entry.ts`）与组键校验（`groupKeyProblem` / `MAX_GROUP_KEY_LENGTH`，`src/catalog/group-key.ts`）纯叶子最终回迁 `catalog` 公共入口，供控制子包单向消费；纯叶子搬迁不影响摘要规则、摘要状态代际或读面令牌。
- 组写领域校验 / 计划 / 拒绝 / 独立 `wbase:v1:` 读集 base / 报告收口到 `src/control/model-group/` 公共入口，`core.ts` 保持唯一写锁与顺序编排；v1 单槽 chunk 放置（slot 0；Agent 空正文 0 字节槽；模型缺 / 空 `sysPrompt` 无 chunks / 无 entry ETag）与摘要 / 读取失败显式错误语义不变。

**修订（#285 / W1-4）**：读资源与 chunk 分面、模型详情内容清单令牌落地（不改本 ADR 原论证）：

- **父详情自包含确认**：agent 父详情一次返回元数据、`diagnostics`、`entryETag` / `chunks` 摘要索引（仅 `slot` + `etag`）、`framing` 与 `blocks`，不重复携带槽位提示词载荷正文；模型详情保持元数据 + `entryETag` + `chunks` 摘要索引、不含 `sysPrompt` 正文；旧 `POST /compose` 与 RPC `compose` 保留 `ComposedAgentDocument` 兼容 alias。
- **REST / RPC chunk 分面**：REST 移除集合式 `GET .../agents/<p>/<o>/<n>/chunks` 与 `GET .../models/<modelName>/chunks` 裸数组路由，只保留单槽 `.../chunks/<slot>`（`text/plain; charset=utf-8`、带引号强 `b3s:` ETag、精确 304、`no-store`、未知令牌 200、不存在 404）；RPC 保留 `agentChunk` / `agentChunks` / `modelChunk` / `modelChunks`（裸数组 / 单项，31 个方法不变），RPC 无内置 HTTP 条件语义，条件判断由调用方自行实现。全部 chunk 路径继续共用 v1 单槽校验。
- **模型详情内容清单 ETag / 304**：模型详情新增内容清单令牌（catalog `contentTokenOf` + 显式字段分类，`entryETag` / `chunks` 作为 catalog 摘要归属数据显式分类）；REST 以带引号强 `ETag` 头 + 精确 `If-None-Match` 304 承载（304 仍重算清单，仅省 body），RPC 以 `{ value, etag }` 数据承载、不新增条件参数。Agent 父详情仍无 HTTP ETag / 304，集合 / chunks 数组 / `chain-report` / `prompt-previews` 仍无 HTTP ETag；三读面令牌不变。读面同构定义与预览面边界见 [ADR-0013](0013-rpc-primary-face-zero-abstraction.md) 的 #285 修订。

**修订（#283 / W1-3）**：组合文档与提示词摘要的同源读取、v1 单槽锁死与外部改盘边界落地（实现落点 `src/control/document/`，不改本 ADR 原论证）：

- **摘要原像同源**：父详情同一响应里的 `blocks`、`entryETag` / `chunks` 索引与 chunk 读取面的 `text` / `etag` 必须来自同一注册表加载代际的同一份文档快照。判定用 catalog 已导出的 `parseAgentDocument(raw).body`（trim 口径）与同代 `AgentDefinition.body` 逐字节相等；control 不重算 BLAKE3，也不保留原文副本。失配（payload 不等、解析 problems、未闭合 fence）按既有作用域失效语义失效一次（`projectRoot` 为 null 时用户全局 `''`），重跑整组同代 `readAgentResourceInputs`（agents + alias snapshot + diagnostics counts）并重读文件一次、按同一身份重定位；仍失配抛显式内部错误（500 `internal`），不混发、无第二次重试。
- **边界**：同源核对证明「摘要原像同源」，不是「整份文件快照与定义元数据同代」；外部仅改 frontmatter（trim 后 payload 不变）且未失效时，元数据可落后于现读块。此边界写入契约测试与模块说明。
- **单槽锁死 v1**：所有 chunk 读取路径（`chunksPayloadOf`、`agentChunk`、`modelChunk` 及 HTTP/RPC 路由）共用 `src/control/document/` 导出的同一单槽校验/映射 helper；摘要形状非单槽或非槽位 0 属内部契约违例（500 `internal`），合法槽位未知仍 404；agent 空正文为 0 字节槽 0（`text: ''` 且 entry 存在）；模型缺/空 `sysPrompt` 为 `chunks: []`、`entryETag: null`、chunk 404。
- **外部改盘**：继续 §2 的「内容即真相、无 watcher」——不引入 watcher / mtime / 逐请求 contentToken；外部改盘未失效前 chunk-only 读仍返回上一代内部自洽载荷；仅父详情 / 组合文档读盘路径做一次同源核对；刷新仍靠显式 invalidate / `DELETE /cache`、写成功、provider 变更、详情核验触发或重启。legacy `/compose` 无摘要可混，保持同源实现与既有输出形状。

**修订（#306 / W3-1）**：写后摘要编排随统一写内核迁入 `src/control/write-kernel/`：每 core 一个 `WriteKernel` 实例在唯一 Promise 链写锁内完成写成功后的作用域失效与一次权威写后读取 / 摘要重算；`write-digests.ts` 及摘要目标 / 读取 helper、`WriteDigestError` 保持内核内部 seam，行为与 #256 规则不变；W3-1 只保留 W3-2 表示投影的同源读取接缝，不改写报告形状。

## 决策

### 1. 摘要输入、分块与双 ETag

- **对象**：Agent 原始正文（`AgentDefinition.body`，不含 frontmatter）与模型生效 `sysPrompt`（`ModelDefinition.sysPrompt`）的 UTF-8 字节流；不做重新编码、换行归一化或前缀/盐/资源 ID 拼接。Agent 空正文存在，是 0 字节的单 chunk；模型缺 `sysPrompt` 或空串是**无 chunks / 无 entry ETag**（`ModelDefinition.digests` 缺席）。
- **算法**：普通 BLAKE3 hash 模式、256 位完整输出；无盐、无密钥、无 keyed / derive_key、无内部 CID。v1 每个存在的提示词载荷 1 个资源级 chunk（槽位 0），不实现多 chunk 分块器与流式哈希；多 chunk **组装 helper**仍按有序列表 n ≥ 1 实现，供未来分块与测试使用。
- **公式**：`chunkDigest = BLAKE3(块字节)`；`entryDigest = BLAKE3(concat(raw32(chunkDigest_i)))`，按有序 chunk 列表 n ≥ 1；单块也按组装公式计算，因此单块 entry ETag 不等于 chunk ETag。重复块合法；顺序变化改变 entry ETag。
- **线格式**：`b3s:` + base64url（无填充、43 字符）的 256 位摘要；这是强内容验证器与 v1 硬切格式，前缀即版本，不做格式协商。内部字符串不带引号；HTTP `ETag` 头加引号只在传输层，RPC 结果可带 `etag` / `entryETag` 作为数据但没有 HTTP 条件语义。跨资源同内容同 ETag 允许；资源 ID 仍是 `agentName` / `modelName`，chunk 槽位 ID 为 (entry 资源 ID, 序号)。
- **投影位置**：`AgentDefinition.digests`（恒有）与 `ModelDefinition.digests`（仅生效 `sysPrompt` 存在时）由 catalog 两个注册表只读结果暴露；其他域只读，不得自行计算 BLAKE3 或维护摘要状态。共享类型/常量在 `src/contract/digests.ts`。

### 2. 摘要状态、失效与重建

- v1 **不落盘**摘要状态：没有磁盘缓存目录、格式、GC、跨进程锁或持久化端口；状态只在服务端进程内随 `agentRegistry` / `aliasRegistry` 的项目根加载代际保存，不保留提示词正文副本，不设独立顶层摘要服务。
- 状态记录包含版本、资源身份（`agentName` / `modelName`）、v1 槽位身份、完整 chunk 原始摘要与 entry 原始摘要 / ETag；无 CV、中间节点或盐。无 watcher，不以 mtime / stat 判新鲜，内容即真相。
- 写成功（包括现有 registry edit 触发的 `invalidate()`）、`invalidate()`、provider 变更或重启后从内容重建；失败的 load 丢弃该作用域的摘要状态。缺失、损坏或版本不匹配的记录被丢弃并按当前 payload 重建，不得导致读写失败；同一加载代际内重复读取复用已算出的摘要，不跨失效代际复用。

### 3. 实现形态、依赖与失败关闭

- 服务端（仅 Node ≥24）运行时依赖精确 pin `@napi-rs/blake-hash` `1.4.0`（MIT、原生 N-API、支持 14 个预编译目标），普通 BLAKE3 hash 模式一次输出 32 字节；无第二实现、无 WASM、无纯 JS 回退、无浏览器/客户端实现。
- 依赖只在私有 helper `src/catalog/digest.ts` 静态导入一次；不预热、不后台任务、不逐请求动态导入。导入矩阵把该依赖收窄放行到该 helper 文件：其他 catalog 文件、所有客户端/浏览器文件与 `browserSafe` 层运行期闭包一律拒绝；`package.json` 不放 peer/dev，客户端 bundle 不引入。
- 缺失平台二进制、不支持的平台/架构、原生加载失败或 hashing 失败必须显式失败并抛出错误；不得产出部分摘要、空 ETag、缺失 ETag 或静默降级。

### 4. 读面内容清单令牌与资源读取（实施 #255）

- 三个读面 `/state`、`/registry-view`、`/prompt-lineage` 的令牌改为**内容清单令牌**：`b3s:` + base64url(BLAKE3(规范 JSON 清单))，按精确字符串比较；无弱 `W/` 语义。清单由该读面同一投影派生：业务/展示字段入清单，提示词载荷由精确覆盖的 entry ETag 代位，仅传输/采集字段（`scanId`、`observedAt`）剔除；scope 与查询形状入清单；完整列表不分页、不截断。
- `/state` 瘦身为目标 `cwd` 的 `{cwd, scope}` 基本配置映射；原聚合字段由新的只读投影端点承接（本票落定路径）：`GET /agent-atelier/findings`（`cwd/scope/agentDiagnostics/aliasDiagnostics/findings`）、`/assemblies`（`cwd/scope/assemblies`）、`/registry-layers`（`cwd/scope/registryLayers`）；它们与集合资源都不设 HTTP ETag/304。`scanId` 只保留在旧 `/invalidate`、旧 `/prompt-preview` 与规范 `POST .../prompt-previews` 的预览响应中。
- 资源读取拆回 REST 资源：集合 `GET /agents`、`/models`、`/aliases` 不设 HTTP ETag/304，确定性顺序并剔除 agent `body` / model `sysPrompt`；详情 `GET /agents/<providerId>/<origin>/<agentName>`（`origin` 为 `built-in` / `user`）与 `GET /models/<modelName>` 返回元数据 + `entryETag` + `chunks: [{slot, etag}]` 而不含正文（模型无提示词时 `entryETag: null`、`chunks: []`）；正文 `.../chunks/<slot>` 为 `text/plain; charset=utf-8`、强 `ETag: "b3s:<chunkDigest>"`、`Cache-Control: no-store`，精确 `If-None-Match` 命中 304（带 ETag、`Cache-Control: no-store`、无 body），槽位 / 条目不存在 404，旧 / 未知令牌按 200 新内容处理，`*` / 多值列表 / 无引号 / `W/` 都不匹配；chunk 每次从当前内容纯派生且无物化依赖。
- 路由形态：三读面保持 exact；`/aliases`、`/findings`、`/assemblies`、`/registry-layers` 加入 exact；`/agents`、`/models` 作为 prefix 路由承接集合 / 详情 / chunk（`applyUiHost` 按 `CONTROL_PREFIX_ROUTE_PATHS` 注册 `kind: 'prefix'`）；所有只读资源 / 投影路由只接受 `cwd`（重复 / 未知 400），非法方法 405 带 `Allow: GET`。
- 客户端兼容：`ControlSnapshot` 仍是冻结 `ControlClient.snapshot()` 的聚合值，HTTP/RPC 适配器并读 `/state` 与新读资源 / 投影 / `/prompt-lineage` 后用客户端纯组合（`src/control/client-contract/read-resources.ts`）组装（不算摘要、不组装 entry；快照 agent 不带正文，模型 sysPrompt 取 lineage，digest 元数据取服务端 `entryETag`/`chunks`）；`ReadTokenPort` 保持三方法名与结果形状，`readSnapshot.value` 改为 `{cwd, scope}`，token 都是内容清单令牌。新增 RPC 方法与只读投影方法追加在旧 10 个之后，旧方法名保留；`src/control/client-contract/endpoint-operations.ts` 是宿主 descriptor / 客户端 contribution 的单一来源。
- revision / 读键 / `tokens.bump()` 退役（删除旧读面令牌源模块）；`/invalidate` 与规范 `DELETE /agent-atelier/cache` 只清扫描缓存并进入新加载代际，不推进任何令牌；同一内容 invalidate 后重算仍得同令牌。304 只省 body 的序列化与传输，不宣称跳过清单/摘要计算（服务端仍执行清单 / 投影，测试与基准记录该行为）。v1 不提供物化 chunk 删除；扫描缓存失效由 `DELETE /agent-atelier/cache` 承接（#258），未来物化 chunk 删除留给独立资源。

### 5. 写面摘要元数据与写后重算（实施 #256）

- 写成功 → `core.invalidate()` → 一次权威写后 registry 读取/重算，使用同一合并与生效赢家 `sysPrompt`；只对成功目标产出；失败显式错误，不产出部分摘要或空 ETag。
- `WriteReport.digests` 仅用于 RPC（含 #261 的 `apply*Write`）/ 旧兼容写方法；REST 资源写按 #228/#261 的形状返回资源表示，不套 `WriteReport`。客户端经 `ResourceWritePort` 也不计算摘要、不组装 entry，只把 ETag / digests 当不透明字符串。
- 本仓实现（#256）：共享条目类型 `WriteReportDigest` / `PromptResourceId` 在 `src/contract/digests.ts`，写后目标映射/权威读取/排序与 `WriteDigestError` 在 `src/control/write-kernel/write-digests.ts`（内部 seam）；`/commit` 计划条目携带 `agentName` 身份映射；摘要/写后读取失败在 wire / RPC / 客户端显式内部错误（不返回 200 + 残缺摘要）。统一写内核与旧路由兼容 adapter 由 #259 落定（保留本票摘要 / 写后重读规则）；新 REST 资源写路由与资源表示接线由 #261 落定（REST 表示不套 `WriteReport`；RPC `plan*Write` 只返回带 base 的计划、不返回摘要，`apply*Write` 返回必填 digests 的 `{cwd, report}`；写计划资源响应为 `WritePlan` 本体）。

**修订（#293 / W3-2）**：按 #293 方案 B，写后资源表示与写报告摘要同源：

- RPC `applyAgentWrite` / `applyModelWrite` / `applyAliasWrite` 在既有 `{ cwd, report }` 上平铺附加 `resource`：agent 恒有；model / alias 非 DELETE 成功必有，DELETE 缺席。旧 20 方法、方法数（33）、方法名与参数表不变；REST 仍只序列化同一 handler 结果，成功体直接是薄资源表示（顶层可带 `unchanged`），wire 删除 `representationOf` 二次补读，不再读取正文或组装块。
- 表示由服务端唯一薄投影 `src/control/resource-projection.ts` 从写后权威读取的 `AgentDefinition`（`agentDiagnosticCountsOf` 计数与 `/agents` 同源）/ `ModelDefinition` / alias 定义产出，复用 browser-safe `agentResourceOf` / `modelResourceOf`；投影不进写内核，不读正文、不 compose blocks、不借道 `agentDetail` / `modelDetail` / `listAliases`。
- 写内核在同一写临界区失效后的同一授权读取中同时派生 `WriteReport.digests` 与资源表示（同代、无重复 BLAKE3、不散列落盘字节）；非提示词 model / alias 编辑与净零 `unchanged` 也读一次权威表示；DELETE 不读表示、摘要行为不变；写后读取 / 摘要 / 投影任一失败显式 500 `internal` / `agent-atelier/internal`（仅 `cwd` details），不返回 report 或残缺 resource；写阶段失败仍按 `foldWriteReport` 带完整 report。
- `ResourceWriteOutcome` 收紧为判别联合：200/201 必带 `resource`（`unchanged` 可为 true），204 无 `resource` 且 `unchanged: false`；HTTP / RPC 客户端按方法执行存在 / 禁止规则并校验表示形状（缺 / 畸形 / DELETE 带表示按 500 `internal`），内存适配器同用 core 的薄投影结果且不补读；宿主 strict result codec 校验 apply*Write 结果的 `resource` 形状与存在规则。

### 6. REST / RPC 分面与迁移

**修订（#265）**：组选择写面是独立于统一变更集 v1 的单组资源写面——`planGroupSelection` / `applyGroupSelection` 与 REST `PATCH /agent-atelier/model-groups/selection` / `POST .../plan` 共用新的独立 `wbase:v1:` 读集 base（只覆盖作用域、层声明、E、组态解析与策略管理器结果 / 诊断，不复用读面清单令牌、entry / chunk ETag、revision 或 scanId，也不存 plan token）；apply 入口保守失效（零写拒绝 / `stale-plan` 也失效），仅真实成功写后做一次权威写后读取 / 重算，不推进任何读令牌；报告为 `GroupSelectionWriteReport`（继承 `WriteReport`，无提示词摘要载荷，`digests: []`），状态折叠 `foldGroupSelectionReport` 与 `foldWriteReport` 共用优先级；RPC 方法数增至 22（#265 两方法），stream 仅作帧视图，一元终态结果仍是权威。

- REST 与 RPC 是两个独立契约面：REST 走资源语义（名词路径、HTTP 方法/状态/表示、ETag 与条件请求），RPC 保持单端点（一个 namespace）+ 方法面，结果可带 `etag` 等数据但无 HTTP 条件语义；两面共享领域实现与令牌构造，不互相派生、不要求单射、不要求跨面同 token。

**修订（#276 / #277 / #278 / #279）**：`.../document` 由父详情 `framing` / `blocks` 与 `.../chunks` 裸数组取代，RPC 追加 `agentChunks` / `modelChunks`（31 方法），`/agents` 集合每行与详情带轻量 `diagnostics` 计数；`DELETE /cache` 接受软边界 `cwd` 并按解析后的 projectRoot 或用户全局 `''` 作用域失效（缺失 / 坏 / 不存在 cwd 走用户全局；旧 `/invalidate` 仍全清），RPC `invalidate(cwd?, signal?)` 同语义；写后按实际受影响作用域级联（同时识别 `~/.dsh/agents` 与 `~/.agents/agents` 用户层根）；`RegistryView` 附带 `agentIdentities` 供模型关联页在不读 `/agents` 时解析按需链报告，客户端改为按需读取 / 视图激活模型且 UI 运行时零 `ControlSnapshot`。本修订不改变内容清单令牌、摘要公式与 304 / 失效代语义。
- 迁移为一次性硬切，无格式协商（兼容 alias 亦不做格式协商）；`b3s:` 前缀即版本；静态 chunk 服务不在范围。
- 本票新增 RPC 能力按显式具名方法追加（`listAgents` / `listModels` / `listAliases` / `agentDetail` / `modelDetail` / `agentChunk` / `modelChunk` / `findings` / `assemblies` / `registryLayers`），不引入万能 `readResource`；RPC 读面 `etag` 不带引号作数据，REST 头只在传输层加引号。旧动作路由的资源化由 #258 承接（见下条）。
- **#258 规范路由集合、兼容窗口与下线顺序**：读/派生资源以规范路径暴露——`GET /agent-atelier/agents/<provider>/<origin>/<name>/document?cwd=…`（原 `/compose` 表示）、`GET .../chain-report?cwd=…`（原 `/chain` 报告，链耗尽仍 200 数据并带 `healthObservation`）、`POST .../prompt-previews?cwd=…`（必须 POST、mutation marker + JSON content-type、身份取自路径、`cwd` 取自严格查询；保留 `scanId` / `degraded` / `sideEffects` / `notes` 与 404/503 映射）、`DELETE /agent-atelier/cache`（全局无 `cwd` 作用域、幂等、仅要求 mutation marker 头、不要求 JSON content-type 或 body、成功 204 无 body、无 ETag/令牌/bump，清 registry 扫描/摘要缓存）。派生资源响应沿用原动作表示，不设 HTTP ETag/304，条件语义仍只在三读面与 chunks。旧读/派生动作路由 `POST /compose`、`/chain`、`/prompt-preview`、`/invalidate` 保留为兼容 alias 至少一个发布窗口（或到下一个破坏性版本），旧请求体 / 响应形状 / 状态不变、不双响应；由同一领域实现驱动。旧写路由 `/plan`、`/commit`、`/registry` 行为不变并继续作为 legacy 兼容 adapter，不新增 REST 写资源（#261 在旧路由之外另立新 REST 单实体资源写面与只读写计划资源，见 ADR-0013 #261 修订）；新 REST 资源写路由与客户端迁移归 #259/#228。下线顺序：先保留规范资源与旧 alias；兼容窗口到期后移除旧读/派生 alias；旧写路由待新写面与 UI 迁移完成后最后下线；v1 派生 chunk 保持只读，未来物化 chunk 的 `DELETE .../chunks/<slot>` 另行定义。RPC 保持单命名空间 `agent-atelier` 与现有 20 个方法名不变（不重命名/删除、不按 REST 路径派生方法名、不建映射表；#261 追加 6 个资源写方法且旧 20 个不变；结果 `etag`/`entryETag` 仅作数据、无 HTTP 条件语义、不要求跨面同 token；`invalidate` 保持清缓存语义）。

### 7. 物化面只读接口

- 物化面若暴露实际物化提示词的摘要/ETag，沿用本文公式、`b3s:` 线格式与同一实现；只给单个强内容 ETag，不复用编辑器 entry/chunk 身份、槽位、CID 或 `WriteReport.digests`。
- 接口形状：独立可选 Cordis 服务键 + contract 只读端口（新增服务键，不改 `AgentAssembly` 双成员）；由替换模式额外包或具备真实物化摘要的宿主连接器提供，compat 模式永不提供，也不探测 `agentAssembly`。目标为活 Agent 的 `agentName`，同步纯读、不触发物化。
- 两级缺席：服务缺席 / 显式 `unavailable` 无 ETag；不得以空摘要、预览、编辑面摘要或「未变化」冒充。本文不开公共 REST/RPC 读面；未来投影缺席无 ETag 不 304。未来物化 chunk 存储的删除/保留/重建语义另票定义。物化实现暂不建实施票。

### 8. 性能、验证与证据边界

- 性能在声明参考环境验收，不设跨硬件绝对毫秒 SLA：参考夹具 50 agent × 8 KiB + 50 model × 4 KiB（约 600 KiB）；压力夹具 1,000 × 1 KiB + 8 MiB。预算见 #250：冷/失效后全量摘要增量 p50 ≤10 ms；单条 ≤512 KiB chunk p50 ≤2 ms；启动静态导入相对基线 p50 ≤20 ms、最大 ≤50 ms；首个 hash ≤1 ms；加载后 RSS 增量 ≤32 MiB；同代热读复用摘要与清单；8 MiB 单载荷按线性时间完成。v1 不流式、不新增文件大小上限；额外瞬时内存上界为单条最大载荷 UTF-8 字节加常数，不保留正文副本。
- 基准入口是 `scripts/bench-digest.mjs`（`pnpm run bench:digest`），**不进** `pnpm run check`；至少 5 次交错测量并记录环境、p50/min/max、错误计数与预算判定。功能性官方向量、提示词金标、失败关闭与依赖守卫仍在 `pnpm run check`。
- 写路径与写后重算基准入口是 `scripts/bench-write-digests.mjs`（`pnpm run bench:write`，同样不进 check），记录见 [docs/agents/digest-verification.md](../agents/digest-verification.md) 与 `docs/agents/write-digest-benchmark.json`。
- 读面基准入口是 `scripts/bench-read.mjs`（`pnpm run bench:read`），**不进** `pnpm run check`；同样至少 5 次交错测量并记录环境、p50/min/max、错误计数与预算判定，覆盖同代热读清单序列化 + BLAKE3 增量相对同夹具基线读路径（预算 `max(5 ms, baseline p50 × 10%)`）、直接 handler / dispatcher 与真实 HTTP 层 200 / 304 的 TTFB、总耗时与 body bytes，以及 chunk 200 / 304；证据记录在 [读面验证记录](../agents/read-verification.md) 与 `docs/agents/read-benchmark.json`。
- 验收证据：官方 BLAKE3 35 组已知答案向量（32 字节输出）+ 本仓提示词金标（空/缺席、单块、合成多块组装、重复块、顺序敏感、UTF-8 多字节与 CRLF、base64url 规范）+ 缺失平台二进制/加载失败/不支持平台的失败关闭负向测试 + 依赖守卫测试。硬门为 Linux x64 / Node 24.x 的 `pnpm run check`；其他平台与可用 Node ≥24 主版本实跑记录，未跑目标明确标为未验证（见 [docs/agents/digest-verification.md](../agents/digest-verification.md) 与 `docs/agents/digest-benchmark.json`）。
- 指标观测只存在于基准脚本、测试与证据记录；生产代码不新增计时器、计数器、日志、特性开关或运行时遥测。正确性/位一致/失败关闭不通过直接拒绝；参考夹具预算未达标判为优化未达标，继续优化或另开后续票，不得静默跳过摘要、弱化 ETag、退回旧 revision 令牌或加运行时降级开关。仅超约定范围超大载荷或非常规硬件超标记录为已知边界，依赖/哈希失败仍显式报错。
- 首包与基准层次：RPC 共享同一 handler，不单列 RPC 专属性能；直接 handler 层与真实 HTTP 层（200/304、TTFB、总耗时、body bytes）在 I2/I3 端到端基准中覆盖；本票基准覆盖依赖启动/RSS/首次调用、冷/热摘要、尺寸与压力夹具。

## 实施拆分

- **#254（本票）**：`@napi-rs/blake-hash` 精确 pin、matrix/self-test 依赖守卫、catalog 私有摘要 helper、chunk/entry ETag 公式与每代摘要状态、`AgentDefinition.digests` / `ModelDefinition.digests` 投影、官方向量/提示词金标/失败关闭测试、独立基准入口、位一致平台/Node 矩阵记录、ADR 0015 与文档指针。
- **#255**：三读面内容清单令牌与守恒守卫、`/state` 瘦身、registry query 与 `/agents/...`、`/models/...`、`chunks/<slot>` 读取与 304、读取缓存失效、revision/读键/令牌退役、`ReadTokenPort` 适配与读路径基准。
- **#256**：`WriteReport.digests`、仅成功目标、写后 `invalidate()` + 一次权威重读/重算、`/commit` agent 映射、REST 写表示按 #228、RPC/旧兼容写方法与写路径基准。
- **#252 / #258**：旧动作路由资源化与 RPC 单端点清理由 #258 落地（规范文档 / 链报告 / 预览 / 缓存资源 + 兼容 alias，见 §6）；物化只读接口保留本文与 #251，等替换模式落地另开。

## 相关指针

- 决议票：[#244](https://github.com/Golandro/dsh-agent-atelier/issues/244)（范围与消费者）、[#245](https://github.com/Golandro/dsh-agent-atelier/issues/245)（分块模型与双 ETag）、[#246](https://github.com/Golandro/dsh-agent-atelier/issues/246)（ID/CID/盐边界）、[#247](https://github.com/Golandro/dsh-agent-atelier/issues/247)（状态、失效重建与位一致验收）、[#248](https://github.com/Golandro/dsh-agent-atelier/issues/248)（实现形态与启动成本）、[#249](https://github.com/Golandro/dsh-agent-atelier/issues/249)（读/写/迁移接缝）、[#250](https://github.com/Golandro/dsh-agent-atelier/issues/250)（性能、内存与证据口径）、[#251](https://github.com/Golandro/dsh-agent-atelier/issues/251)（物化只读接口）、[#253](https://github.com/Golandro/dsh-agent-atelier/issues/253)（交付落点与拆分）。
- 源码：[src/contract/digests.ts](../../src/contract/digests.ts)、[src/contract/types.ts](../../src/contract/types.ts)、[src/catalog/digest.ts](../../src/catalog/digest.ts)、[src/catalog/discovery.ts](../../src/catalog/discovery.ts)、[src/catalog/alias-registry.ts](../../src/catalog/alias-registry.ts)。
- 文档与验证：[catalog README](../catalog/README.md)、[catalog AGENTS](../../src/catalog/AGENTS.md)、[contract README](../contract/README.md)、[contract AGENTS](../../src/contract/AGENTS.md)、[摘要验证记录](../agents/digest-verification.md)、[读面验证记录](../agents/read-verification.md)、[GLOSSARY](../../GLOSSARY.md)。
- 被取代/指针 ADR：[ADR-0014](0014-read-face-invalidation-token.md) 已被本文取代；[ADR-0013](0013-rpc-primary-face-zero-abstraction.md) 加修订指针；[ADR-0006](0006-compat-base-replacement-wide-subtype.md) 与 [ADR-0009](0009-prompt-preview-data-source.md) 加最小指针。
