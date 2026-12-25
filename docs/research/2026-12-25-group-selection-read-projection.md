# 组选择事实的读面投影与浏览器 DTO：现有读面盘点、挂载点与边界

日期：2026-12-25。状态：**调研稿（冻结快照，待裁决）**。本稿服务 wayfinder 研究票 [#238](https://github.com/Golandro/dsh-agent-atelier/issues/238)（地图 [#230](https://github.com/Golandro/dsh-agent-atelier/issues/230)），为被本票阻塞的裁决票 [#235](https://github.com/Golandro/dsh-agent-atelier/issues/235) 提供现状事实、落点选项与待裁点。本稿只做只读研究，不改源码、不写实现。

事实来源：
- 本仓当前工作树（分支 `research/group-selection-read-projection`，基于 `1e32920`）的 `src/`、`test/`、`docs/`、`scripts/`、`GLOSSARY.md`、`src/*/AGENTS.md`；行号按本工作树核验。
- 前序研究 [#229](https://github.com/Golandro/dsh-agent-atelier/issues/229) 的冻结快照：分支 `research/model-prompt-group-selection` 的 `docs/research/2026-12-24-model-prompt-group-selection.md`（`be091b9`，以 `git show` 读取）；该快照的 §4.1 / §4.5 / §7 是本文对照的推荐前提，但当前源码事实逐项重新核验。
- 票面来源：`gh issue view` 读取的 [#238](https://github.com/Golandro/dsh-agent-atelier/issues/238)、地图 [#230](https://github.com/Golandro/dsh-agent-atelier/issues/230) 与阻塞票 [#235](https://github.com/Golandro/dsh-agent-atelier/issues/235)。
- 宿主事实仅用于核对 UI 原语：`.vendor/deepseek-harness` 按 pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3` 物化（`.vendor/deepseek-harness/.dsh-vendor-pin`；pin 状态与安装包一致性的口径见 `docs/agents/harness-facts.md:131`），只读了 `packages/client/ui-primitives/src/client/Checkbox.tsx`；未整篇读取 `docs/agents/harness-facts.md`。
- LSP：本会话 `lsp_symbols` 直接报 `no LSP server is configured for this file type`（详见 §6）；全部符号与行号改用 `read` / `grep` 与源码原文核对。本稿只新增 Markdown；`docs/research/` 冻结快照不参与链接 / 锚点扫描与基线（`docs/README.md:206`、`scripts/checklist/anchors.mjs:1-5`）。

## 0. 结论速览

1. **现状没有组选择读面**：`GroupFacts` 只有 `name` / `available` / `members` / `triggers` / `opaque`（`src/control/registry-relation.ts:63-70`），`RegistryView` 仅在 `kind=model` 时附带 `groups`（`src/control/registry-view.ts:271`），`ModelRow` 只有声明面 / 生效面与 `available` 折叠事实（`src/control/registry-view.ts:122-147`），`PromptLineageModel` 只有组键、可用性与继承事实（`src/control/prompt-lineage.ts:86-120`）；三者均无 `selection` / `active` / `management` / `unlinked`。
2. **推荐主落点：扩展 `RegistryView.groups` 的组事实（同一 `groups` 对象；或同 DTO 内的并列映射，见 §3.1）**。`groups` 已随模型类查询返回、成员完整且不随查询过滤截断（`src/control/registry-relation.ts:63,252-288`；`src/control/registry-view.ts:269-271`）；增量字段用现有关系投影读面、现有 `onRegistryView` 与现有读令牌即可到达浏览器，不需要新路由、新 RPC 操作或新端口。若 Provider 托管状态的读取需要独立失败语义或独立生命周期，再拆专用读端口（依赖 #232 / #234 的最终结论）。
3. **投影保持纯、状态在投影外解析**：`projectRegistryView` 明确声明无 I/O、无时钟、无缓存（`src/control/registry-view.ts:1-7`）；`resolveObservations` 先由 core 解析再把结果传入投影（`src/control/core.ts:95-102,316-327`）是可复用的先例。推荐把组态 / 绑定 / Provider 解析结果作为**同一次读取解析出的输入**传入，纯投影只做归属装配；`registry-relation.ts` 继续拥有成员、组键与折叠事实，不读文件或 Provider（`src/control/registry-relation.ts:1-9`）。
4. **`members` 已经是「组内有效成员」（E）的事实源**：`buildGroups` 按合并快照的 `modelGroupOf` 分组，成员完整、按码点排序，`editable` 只随请求空间变化（`src/control/registry-relation.ts:252-313`；`src/catalog/alias-registry.ts:241-249`）。读面只需增量给出 `active`（服务端按组态求值后的激活成员，必为 `members` 子集）与 `selection`（组态声明），客户端用 `E = members.length`、`A = active.length` 派生复选框三态。
5. **不要用「生效」表达激活**：`GLOSSARY.md:129-134` 的「生效声明」专指跨层合并赢家；本稿推荐机器字段用 `members` / `active` / `selection` / `management`，中文术语用「组内有效条目」「激活条目」「组态」「管理归属」，避免与「生效声明 / 生效模型条目」产生第二义（§2.8、§3.6）。
6. **过滤 / 计数 / 读令牌可保持现状**：查询只过滤并排序行，`groups` 在过滤语义之外；`counts.total` 是过滤前、`visible` 是过滤后、空间计数与组事实不随文本 / `onlyIssues` 变化（`src/control/registry-view.ts:269-285,621-633`；`test/control-registry-view.test.ts:402-469`）。若选择事实挂在 `groups` 上，`RegistryViewQuery` / `registryViewTokenKey` 无需新增查询轴；但未来的组选择写操作必须走同一 handler 的 revision bump 与失效，且 UI 需要显式刷新触发（当前模型页靠 `snapshot` 引用变化触发重取，`src/client/chunks/registry/registry-view-read.ts:103-137`）。
7. **`management` 与 `unlinked` 必须分离「持久绑定」与「读时状态」**：`unlinked` 是 Provider 绑定与当前解析结果的比较结论，不应作为持久字段；Provider 状态读取失败应成为受控事实（参考观测失败只降级状态、保留行的先例，`test/control-registry-view.test.ts:657-672`），不能静默回退成默认 `none` 或 atelier 托管。具体词表取决于 #232（管理归属原语）与 #234（写面）。
8. **浏览器边界无需为新 DTO 开新入口**：现有 DTO 只经 `src/control/index.ts` type-only 导出（`src/control/index.ts:41-79`），`chunk-contracts.ts` 只 type-only 引用、不重导出 `RegistryView`（`src/dsh/client/chunk-contracts.ts:33-43,218-227`；`test/registry-view-request.test.ts:80-86`）。客户端 checked / 方形 / 无派生是纯展示计算，建议放 registry chunk 私有纯模块（模型页与提示词页同属 registry chunk，可共用），不新增窄入口；若提升为跨 chunk / 主壳共享，才按 §3.5 更新矩阵、自测与文档。
9. **UI 现状没有组选择控件**：组区只读展示成员 / 触发器 / 整组可用状态（`src/client/chunks/registry/model-detail.tsx:228-259`），唯一写入是单条 `available` 开关（`Switch`，`:171-179`）与新增表单里的 `available` 复选框（`Checkbox`，`:634-638`）；测试显式断言页面没有 `data-model-group-toggle` / `data-model-group-action`（`test/registry-model-detail.test.ts:549-583`）。宿主 `Checkbox` 已支持 `indeterminate`（`Checkbox.tsx:20-29,33-36`）。
10. **既有守卫会约束后续实现**：DTO 必须保持纯机器事实（组数据不能含中文，`test/registry-i18n-batch3.test.ts:540-544`）；`chunk-contracts` 不得镜像 DTO（`test/registry-view-request.test.ts:80-86`）；REST 查询严格键集与只读围栏（`test/registry-view-route.test.ts:107-130,186-237`）；RPC 操作元数据与描述符必须对齐（`test/control-rpc-surface.test.ts:283-299`）；浏览器窄入口清单与运行期闭包检查在 `scripts/checklist/matrix.mjs:89-151,174-203` 与自测中。

## 1. 范围与边界

- **本稿覆盖**：现有关系 / 继承读面的结构、同代读取 / 过滤 / 计数 / 令牌语义；组选择事实（`selection` / `active` / 有效成员 / `management` / `unlinked`）的落点、形状与输入；浏览器类型 / 窄入口 / `chunk-contracts` / UI 现状；客户端三态派生位置；测试与守卫约束；`GLOSSARY.md` 术语冲突与新增建议；对 #235 的输入与未决点。
- **本稿不决定**：组态的持久文件与默认模式（#231）、资源无关管理归属原语与默认管理方（#232）、写面归属 / ALL 原语 / 流式 / 基线与幂等（#234）；不设计客户端组复选框交互、草稿或操作历史；不涉及提示词装配如何消费选择态。除明确标注的「推荐示意」外，均为对当前源码的复述。
- **术语前提**：本稿沿用 #230 的口径：这里讨论的「Provider」是**管理提供方**角色，不是模型条目的路由 `provider` 字段，也不是 `GLOSSARY.md:58-65` 的来源提供者或 LLM provider 字符串；「模型提示词」指模型条目的 `sysPrompt`（`src/contract/types.ts:171-172`）及其组级选择态，不新增组级提示词内容对象。

## 2. 现状事实

### 2.1 `RegistryView`：结构、查询与过滤

- **查询值域**：空间三值 `merged` / `project` / `user`、类别两值 `alias` / `model` 来自 contract 的冻结表（`src/contract/registry-query.ts:10-14`）；排序轴 `name` / `refs` / `layer` 与方向 `asc` / `desc` 同表（`:16-20`）。`RegistryViewQuery` 可带 `text` / `onlyIssues` / `sort` / `direction`，响应以 `RegistryViewQueryEcho` 回显规范化结果（trim `text`、补默认值，`src/control/registry-view.ts:200-218,254-261`）。
- **顶层 DTO**：`RegistryView` 包含 `cwd`、`scope`、`query`、`rows`、`counts`、`availability`、可选 `groups`、`healthObservation`（`src/control/registry-view.ts:220-230`）；`RegistryViewInput` 由 `agents` / `aliasSnapshot` / `registryLayers` / `aliasDiagnostics` / `scope` / `cwd` 组成（`:232-240`）。输入 / 计算 / 输出全部是纯函数：`projectRegistryView` 不读 I/O、时钟或缓存（`:1-7,248-287`）。
- **行形状**：`ModelRow` 明确区分声明面与生效面（`declaration` / `effective`、`route` / `effectiveRoute`、`declaredAvailable` / `available`、`declaredGroup` / `group`），并带 `layer`、`readOnly`、`editable`、`folded`、`effectiveDisabledBy`、`synthesized`、`aliases` / `fanIn` / `reach`、可选 `health`（`src/control/registry-view.ts:122-147`）；`AliasRow` 带 `declaration` / `effective` / `targets` / `pool` / `selectedTarget` / `users` 等（`:104-120`）。**两者都没有选择轴或管理归属字段**。
- **`groups` 的出现条件**：只有 `query.kind === 'model'` 才计算并附带 `groups`（`src/control/registry-view.ts:269-271`）；类别为 `alias` 时响应不含 `groups` 键（测试钉住 `'groups' in view === false`，`test/control-registry-view.test.ts:254`；`test/registry-view-route.test.ts:158`）。
- **查询求值**：先构造该空间 / 类别的全部行，再用 `evaluateQuery` 做 `text` 子串过滤（大小写不敏感）、`onlyIssues` 过滤与排序；主排序并列后按 `name`（`zh-CN`）再按 `key` 稳定排序（`src/control/registry-view.ts:621-633`）。`counts.total` 是过滤前行数，`visible` 是过滤后行数，`counts.spaces` 是三个空间的模型 / 别名总数（`:272-282,611-619`；测试 `test/control-registry-view.test.ts:402-469`）。
- **健康装饰**：仅当注入观测解析为 `ready` 时，按模型名挂上最终 `health`，不改 `available`（`src/control/registry-view.ts:262-267,441,473`）；`healthObservation` 顶层状态与 `/chain` 共享（`test/registry-view-route.test.ts:239-273`）。观测解析错误映射为受控状态并保留行（`test/control-registry-view.test.ts:657-672`）；未就绪时不出现 `health` 字段（`:526-543`）。
- **只读投影测试锚点**：不调用 assemblies、不写文件、不携带 `assemblies` / `findings`，并与同次 `snapshot()` 的模型 / 别名集合同代对齐（`test/control-registry-view.test.ts:676-700`）；同代读取与 `invalidate` 后整体换代的语义在 `test/control-prompt-lineage.test.ts:490-517` 同样被钉住。

### 2.2 `GroupFacts`、`ModelRow` 与 `registry-relation` 共享核心

- **共享核心的定位**：`registry-relation.ts` 是 `registry-view.ts` 与 `prompt-lineage.ts` 共用的纯关系核心，负责同代输入索引、组事实、关系事实（aliases / fanIn / reach）与层事实；文件头明确「No I/O, no clock, no caching」（`src/control/registry-relation.ts:1-9`；`src/control/AGENTS.md:32`）。
- **组键单源**：组的唯一键规则是 `modelGroupOf(entry) = entry.modelGroup ?? entry.modelName`（`src/catalog/alias-registry.ts:241-249`）；`modelGroup` 是模型声明上的可选字段（`src/contract/types.ts:180-186`）。装载期 `foldModelGroups` 只做 `available` 折叠：同组任一 `available:false` 让整组读作 `false`，不删除条目（`src/catalog/alias-registry.ts:446-477`）；这不等于组选择轴。
- **组事实形状**：`GroupFacts` 只有 `name` / `available` / `members` / `triggers` / `opaque`（`src/control/registry-relation.ts:63-70`）；`GroupMemberFacts` 有 `name` / `route` / `declaredAvailable?` / `declaredSource?` / `declaredPath?` / `available` / `effectiveSource` / `effectivePath?` / `readOnly` / `editable` / `trigger` / `folded` / `effectiveDisabledBy`（`:40-55`）；`GroupTriggerFacts` 只有 `name` / `source` / `path?` / `route`（`:57-61`）。
- **组事实的生成语义**：`buildGroups` 遍历合并快照 `context.snapshot.models`，按 `modelGroupOf` 分组；组名按码点排序，成员按名称码点排序；`available = members.every(member => member.available)`，`triggers` 取 `declaredAvailable === false` 的成员，`opaque` 取没有声明 `declaredAvailable` 的成员（内置 / 合成）名字；注释明确「a query filter never narrows this map」（`src/control/registry-relation.ts:252-288`）。
- **请求空间只影响可写性，不影响成员集合**：`groupMemberOf` 的 `editable` 用 `spaceSource === undefined || model.source === spaceSource` 计算（`src/control/registry-relation.ts:290-313`）；因此 `space=project/user` 的组事实仍以合并快照的全部组员为成员，只把可写性收窄到该空间（测试 `test/registry-model-detail.test.ts:327-343`）。
- **组没有独立声明对象，也没有组态 / 管理字段**：组由模型条目隐式形成（`src/control/registry-relation.ts:257-263`）；`ModelRow.group` 是唯一进入模型的组键引用（`src/control/registry-view.ts:128-137,432-437,464`）；`modelGroupStateOf` 返回 `declaredGroup?` / `group` / `folded` / `effectiveDisabledBy`，仍不含选择态（`src/control/registry-relation.ts:209-222`）。

### 2.3 `PromptLineageView`：结构与边界

- **DTO 结构**：`PromptLineageView` 只有 `cwd` / `scope` / `layers` / `models`（`src/control/prompt-lineage.ts:128-134`）；`PromptLineageModel` 给出全部生效模型条目的 `name` / `route` / `available` / `source` / `path?` / `sysPrompt?` / `readOnly` / `synthesized` / `writeTarget?` / `declarations` / `declaredAvailable?` / `declaredGroup?` / `modelGroup?` / `group` / `folded` / `effectiveDisabledBy` / `effort?` / `aliases` / `fanIn` / `reach`（`:86-120`）。它**没有**组级聚合、`groups` 映射、选择、管理或 `unlinked` 字段。
- **计算与输入**：`PromptLineageInput` 在 `RegistryRelationInput` 上只加 `scope` / `cwd`（`src/control/prompt-lineage.ts:122-126`）；`projectPromptLineage` 是纯函数（`:136-145`）；层状态五态与层计数 / 诊断来自 `layerFactsOf`（`:147-169`）；模型按 `zh-CN` 名称升序、并列按 `provider` / `model`（`:171-180`）；声明栈固定按 contract 层顺序（`:206-243`）。
- **边界**：`promptLineage` 走同一 `readControlInputs` 同代读取，但不调用 assemblies / 观测，也不写盘（`src/control/core.ts:329-339`）；测试钉住不调用装配 / 观测、无 `health` / `hasIssues` / `findings` 等字段（`test/control-prompt-lineage.test.ts:466-488`）。接线是 `ControlHandler.promptLineage` + REST `GET /agent-atelier/prompt-lineage` + RPC 第十操作（`src/control/endpoint.ts:174-177,294-302`；`src/dsh/host/wire.ts:107,308-314`；`src/control/endpoint-operations.ts:150-154`）。
- **提示词页现状**：`PromptRegistryView` 的卡片由 `buildPromptCards(snapshot)` 直接从 `snapshot.models` 构造（`src/client/chunks/registry/prompt-model.ts:72-110`），不消费 `PromptLineageView`，也不把 `modelGroup` 带进卡片（同文件 `:85-102`）。本稿在 `src/client` 与 `src/dsh/client` 下检索 `promptLineage` / `PromptLineage` 未发现调用方；客户端对提示词继承投影只有 control 层的端口 / 适配器定义与测试（`src/control/prompt-lineage-port.ts:11-14`；`src/control/read-token-port.ts:65-70`）。

### 2.4 同代读取、读面令牌与查询过滤

- **同代输入**：`readControlInputs` 为一次调用并行读取 agents、合并 alias 快照、原始层投影、agent 诊断与 alias 诊断（`src/control/core.ts:202-231`）；`snapshot()` 与 `registryView()` 共用它（`:242-269,316-327`），`promptLineage()` 也已接入（`:329-339`）。`registryView` 的同代性指**一次调用内**五项输入来自同一轮读取；`snapshot()` 与 `registryView()` 是两个调用，不构成跨调用事务。
- **懒加载与失效**：alias registry 首次查询按项目根加载并记忆结果，没有 watcher，`invalidate()` 是唯一重载触发（`src/catalog/alias-registry.ts:98-104,180-188`；`core.invalidate()` 调用 agent / alias 两个 registry 的 `invalidate()`，`src/control/core.ts:303-306`）。测试钉住：未失效前即使文件已改仍读旧代，`invalidate()` 后 `snapshot()` / `promptLineage()` 一起换到新代（`test/control-prompt-lineage.test.ts:503-517`）。
- **令牌形状与推进**：`createReadTokenSource` 持有单调 `revision`，令牌是 `W/"<revision>:<encodeURIComponent(JSON.stringify(parts))>"`，是 revision + 读键的弱验证器，不是内容哈希（`src/control/read-token.ts:1-25`）。`createControlHandler` 创建自己的 token source（`src/control/endpoint.ts:200-206`）；`commit` / `registry` 仅在 `reportChanged` 为真（至少一条成功写）时 `bump()`（`:212,256-272`），`invalidate` 无条件 `bump()`（`:274-279`），被拒绝 / 失败的写不推进（`test/prompt-lineage-route.test.ts:189-238`）。
- **读键**：`registryViewTokenKey` 是 `['registryView', scope, space, kind, text, onlyIssues, sort, direction]`（`src/control/read-token.ts:32-35`），且用回显后的 `view.query` 计算（`src/control/endpoint.ts:225-233`），所以等价规范化查询共享令牌、不同查询形状不共享；`promptLineageTokenKey` 只有操作与 scope（`src/control/read-token.ts:37-40`）。`state` 同样只有操作与 scope（`:27-30`）。
- **HTTP / RPC 面**：`registry-view` 与 `prompt-lineage` 都是显式只读 GET 路由（`src/dsh/host/wire.ts:97-108,143-146`），不需要 mutation marker / content-type / body；`readResult` 把 token 作为弱 `etag`，命中 `if-none-match`（弱比较）返回无 body 的 304（`:272-290`）。REST 适配器发 `If-None-Match` 并把 304 折为 `not-modified`，RPC 从不条件请求、始终返回 fresh + token，内存适配器返回 fresh + token，两面令牌同值（`src/control/read-token-port.ts:1-9,51-71`；`test/control-rpc-surface.test.ts:142-216`）。
- **严格查询**：`GET /registry-view` 只接受 `space` / `kind` / `text` / `onlyIssues` / `sort` / `direction` / `cwd`；缺必填、非法枚举、重复键、未知键、`onlyIssues` 非小写布尔、`text` 超过 `MAX_QUERY_TEXT_LENGTH` 都 400（`src/dsh/host/wire.ts:496-540`；`test/registry-view-route.test.ts:107-130`）；`GET /prompt-lineage` 只接受 `cwd`（`src/dsh/host/wire.ts:542-558`；`test/prompt-lineage-route.test.ts:106-135`）。坏 / 缺 `cwd` 软回退用户全局，不报错（`src/dsh/host/wire.ts:191-197`；`test/registry-view-route.test.ts:161-184`）。
- **RPC 结果校验是浅层结构检查**：宿主的 `registryViewResultCodec` 只检查外层 `token` 非空与 `value` 是记录（`src/dsh/host/endpoint.ts:183-204`）；`promptLineageResultCodec` 额外检查 `cwd` / `scope` / `layers` / `models` 顶层类型（`:206-215`）。HTTP 客户端对 registry-view 2xx body 检查 `cwd`、`scope` / `query` / `counts` / `availability`、`rows` 数组、`groups` 若存在必须为记录（`src/control/http-client.ts:237-258`；测试 `test/registry-view-port.test.ts:178-188`）。因此向 `groups` 内增量加字段不会触发这些外层校验失败，但新顶层字段或新读面必须同步这两层。
- **UI 消费路径**：主壳通过 `registryViewHandlerOf` 结构探测 `ControlClient` 的可选 `RegistryViewPort`，把当前 `cwd` 与 `signal` 绑进 handler（`src/client/ui-core/registry-view-request.ts:12-26`；`src/control/registry-view-port.ts:11-17`）；页面只在 `models` 切片注入该 handler（`src/client/features/page.tsx:291-295,543-562`；测试 `test/registry-view-request.test.ts:88-101`）。chunk 用 `useRegistryProjection` 发可中止请求、丢弃迟到响应、缓存已见行，并在 `snapshot` 变化或重试时重取（`src/client/chunks/registry/registry-view-read.ts:88-137`；`test/registry-model-view.test.tsx:110-260`）。本稿在 `src/client` / `src/dsh/client` 下未发现对 `readRegistryView` / `readPromptLineage` 的调用；模型页走的是非令牌的 `client.registryView`（`src/client/ui-core/registry-view-request.ts:25`）。

### 2.5 浏览器类型、窄入口矩阵与 `chunk-contracts`

- **类型归属**：`RegistryView` / `GroupFacts` / `ModelRow` / `PromptLineageView` 等 DTO 由 `src/control/` 拥有，经 `src/control/index.ts` type-only 导出（`src/control/index.ts:41-79`）；`chunk-contracts.ts` 只从 `../../control/index.ts` type-only 导入 `RegistryView` 等类型和 `RegistryViewQuery`，并定义 `RegistryViewHandler`（`(query, signal?) => Promise<RegistryView>`）与 `RegistryViewProps.onRegistryView`；**不在 `chunk-contracts` 重导出或镜像 DTO**（`src/dsh/client/chunk-contracts.ts:33-43,218-227,246-298`；`src/client/AGENTS.md:60`；测试 `test/registry-view-request.test.ts:80-86`）。
- **浏览器安全窄入口（运行期）**：`src/control/AGENTS.md:13` 列出的当前运行期窄入口为 `client-errors` / `endpoint-operations` / `http-client` / `rpc-client` / `surface` / `diagnostic-text` / `query` / `model-entry`；`matrix.mjs` 的 `BROWSER_NARROW_ENTRIES` 还包含 `preview.ts`（`scripts/checklist/matrix.mjs:136-151`）；`docs/control/README.md:40-52` 逐项说明公共入口与窄子入口。运行期闭包守卫沿这些入口的相对运行期 import 递归，拒绝到达 `node:*`、`src/control/core.ts`、`src/control/endpoint.ts`、`src/control/client.ts`、`src/dsh/` 或 `src/providers/`（`:153-203`）。
- **各层允许的 control / 宿主入口**：`PUBLIC_ENTRIES` 含 `control/index.ts` 与上述窄入口以及 `read-token-port.ts`（`scripts/checklist/matrix.mjs:20-40`）；`CLIENT_ENTRIES` 含 `control/index.ts`、`client-errors`、`query`、`model-entry`、`diagnostic-text`、`http-client`、`read-token-port`、`rpc-client`、`surface` 与 `dsh/client` 的 `chunk-contracts` / `chunk-loader` / `slot-contracts`（`:42-57`）；三个发布 chunk 的 `CHUNK_ENTRIES` 只有 `control/index.ts`、`query`、`model-entry`、`client-errors`、`diagnostic-text` 与 `chunk-contracts`（`:84-96`）；`dsh/client` 另有 `endpoint-operations`、`http-client`、`read-token-port`、`rpc-client`、`surface`、`client/index` 等（`:128`）。
- **chunk 间与 chunk 与主壳**：三个 chunk 源码层各自封口，不能回流主壳或互相 import；registry chunk 内的模型页与提示词页共用同一份 chunk 私有件（`src/client/AGENTS.md:36,47`；`src/dsh/client/chunk-contracts.ts:300-307`）。`RegistryViewProps` 已是 registry chunk 的纯数据 + 回调入口；若未来增加写回调需按 `onRegistryView` 的先例加性扩展 prop 并逐层转发（`src/dsh/client/chunk-contracts.ts:246-298`；`src/client/ui-react/registry-mount.tsx:70-87`；`src/client/features/views.tsx:253-264,279-289`）。
- **新入口的守卫面**：新增 control 运行期窄入口必须至少登记到 `CHUNK_ENTRIES`（供 registry chunk 使用）与 `BROWSER_NARROW_ENTRIES`（让闭包守卫真正扫描它），并在 `src/control/AGENTS.md` / `docs/control/README.md` / `src/client/AGENTS.md` 同步消费者方向；若主壳或 `dsh/client` 也要用，则分别登记到 `CLIENT_ENTRIES` / `dsh/client` 的 entries，跨层公开时还需 `PUBLIC_ENTRIES`。自测在合成树上验证矩阵与闭包负例（`scripts/checklist/self-test.mjs:231-361`，特别是 `:290-294,352-358`）。

### 2.6 现有模型页只读组区、复选框 / 组开关 UI 与写通道

- **组区只读**：`ModelDetailBody` 以 `props.view.groups?.[row.group]` 查组并传给 `GroupSection`（`src/client/chunks/registry/model-detail.tsx:71-77,123-134`）；`GroupSection` 仅展示组员、触发者、整组可用标签，注释明确「整组写面归 #177 / #193」，并在 `members.length <= 1` 时直接返回 `null`（`:228-259`）。成员行展示声明 / 生效可用性、触发 / 折叠、可写性与路径（`:261-313`）。
- **现有控件**：单条可用性开关是宿主 `Switch`，绑定 `row.declaredAvailable === true`、由 `onToggleAvailable` 走写通道（`src/client/chunks/registry/model-detail.tsx:153-194`；调用与状态在 `src/client/chunks/registry/model-links.tsx:812-814`）；新增模型表单里的 `Checkbox` 只用于草稿 `available`（`src/client/chunks/registry/model-detail.tsx:634-638`）。就源码检索所见，registry chunk 没有组复选框、全选 / 反选或 `indeterminate` 使用；测试显式断言无 `data-model-group-toggle` / `data-model-group-action`（`test/registry-model-detail.test.ts:549-583`；重复于 `test/registry-i18n-batch3.test.ts:239,365`）。
- **宿主三态原语已具备**：`Checkbox` 接受 `indeterminate?: boolean`，通过 ref 设置 `element.indeterminate`，注释说明这是「partly checked group toggle」的混合态，原生语义向辅助技术暴露 `mixed`（`.vendor/deepseek-harness/packages/client/ui-primitives/src/client/Checkbox.tsx:16-29,33-36`；发布声明 `node_modules/@deepseek-ai/dsh-client-ui-primitives/lib/types/client/Checkbox.d.ts:11-24`）。现有 primitive 契约测试覆盖 `Switch` 与新增表单 `Checkbox`（`test/chunk-primitives.test.tsx:220-255`）。
- **写通道**：页面用 `createRegistryWriter` 建立唯一写通道：一批在途、逐条 `applyRegistryEdit`、失败是数据、成功数 > 0 才做一次快照回读；写后回读调用不带 `invalidate` 的 `reloadSnapshot`（`src/client/features/page.tsx:449-476`；`src/client/ui-core/registry-writes.ts:1-18,50-70`）。模型 chunk 把 `setAvailable` / 删除 / 新增包成 `runWrite`，成功后若回读 snapshot 存在则依赖快照换新触发投影重取，否则主动 `retryTick`（`src/client/chunks/registry/model-links.tsx:788-837`）。
- **提示词页**：卡片来自 `snapshot.models`，不读组事实或关系投影（`src/client/chunks/registry/prompt-model.ts:72-110`）；`PromptRegistryView` 没有 `onRegistryView` prop（`src/client/features/views.tsx:279-289` 只转发 `onPreviewRequest` 等，`test/registry-view-request.test.ts:88-101` 断言只有 models 切片拿到该 handler）。
- **现有文案词汇**：组区已有「组成员」「整组可用 / 整组停用」「折叠触发」「被组折叠」「成员生效」等译文（`src/client/locales/zh.ts:443-451`、`src/client/locales/en.ts:427-438`），尚无组选择 / 激活 / 管理模式 / 断联文案。

### 2.7 现有测试与守卫的约束点

| 测试 / 守卫 | 对读面 / DTO / 浏览器入口的约束 |
| --- | --- |
| `test/control-registry-view.test.ts` | 组事实只在模型类查询出现（`:118,254`）；组事实形状与成员 / 触发者 / opaque（`:190-248`）；查询过滤 / 排序 / 计数（`:402-469`）；健康与观测错误（`:525-673`）；不调用 assembly、不写、同代对齐（`:676-700`）。 |
| `test/registry-view-route.test.ts` | GET 只读、无 mutation header / body（`:72-105`）；严格参数校验（`:107-130`）；规范化回显（`:132-159`）；只读围栏不放松（`:186-237`）；`/state` 形状不变（`:275-289`）。 |
| `test/control-prompt-lineage.test.ts` | 禁止 `health` / `hasIssues` / `findings` 等字段（`:466-488`）；同代对齐与 `invalidate` 换代（`:490-517`）；层顺序与排序稳定（`:519-567`）。 |
| `test/prompt-lineage-route.test.ts` | 只接受 `cwd`（`:106-135`）；ETag / 304 与仅成功写推进（`:189-238`）；不触达 preview / assembly / observation（`:240-254`）。 |
| `test/support/registry-view.ts` | UI 测试 DTO 由真实 `projectRegistryView` 生成（`:19-36`）；若投影输入新增必填字段，所有 fixture 与 UI 测试需同步；新增可选字段可能掩盖漏接线。 |
| `test/registry-model-detail.test.ts` | 组事实按空间可写性（`:327-360`）；组区只读且无 toggle / action（`:549-583`）；单条 `Switch` 行为（`:585-601`）；新增表单 `Checkbox` 的 DOM 契约另由 `test/chunk-primitives.test.tsx:220-255` 覆盖。 |
| `test/registry-i18n-batch3.test.ts` | DTO 只放机器事实，`rows` 与 `groups` 序列化不得含 CJK（`:540-544`）；组区无 toggle 断言（`:239,365`）。 |
| `test/registry-model-view.test.tsx` | 查询切换中止旧请求与迟到丢弃、错误重试、已见行缓存、写后快照变化重取、cwd / handler 缓存隔离（`:110-260`）。 |
| `test/registry-view-request.test.ts` | `chunk-contracts` 必须 type-only 引用 control 的 `RegistryView` 且不重导出 DTO（`:80-86`）；只有 models 切片注入 handler 并逐层转发（`:88-101`）。 |
| `test/control-rpc-surface.test.ts` | RPC 操作表 / 客户贡献 / 宿主 strict descriptor 的方法与 codec 对齐（`:283-299`）；REST / RPC 同值令牌与条件请求（`:142-216`）。 |
| `scripts/checklist/matrix.mjs` + `scripts/checklist/self-test.mjs` | AST import 矩阵（`PUBLIC_ENTRIES` / `CLIENT_ENTRIES` / `CHUNK_ENTRIES` / 层 entries，`:20-131`）；浏览器窄入口运行期闭包禁 node 与服务端模块（`:136-203`）；自测用合成树证明正负例（`self-test.mjs:231-361`）。 |
| `scripts/check.mjs` / 文档守卫 | 18 项静态检查含 ui-copy、文档覆盖 / 示例 / 交叉链接 / 链接 / URL / 领域 / 索引 / 必备小节 / anchors（`scripts/check.mjs:6-39`）；`docs/research/` 冻结快照不参与链接与锚点扫描（`docs/README.md:206`）。 |
| `docs/reference/control.md` / `docs/reference/client.md` | 关系投影已有 Reference 条目（`docs/reference/control.md:841-885`）；新增公共 DTO 字段 / 导出需同步 Reference 与文档覆盖守卫（`docs/reference/control.md:880` 要求新增查询轴 / 空间 / 可写性规则同步 wire、求值器与 Reference / Learn；`docs/reference/client.md:1145-1146` 固化 chunk 契约）。 |

### 2.8 `GLOSSARY.md` 术语现状与冲突

- **已有且与本文相邻的条目**：`Provider（来源提供者）` 明确 `_Avoid_: LLM provider`（`GLOSSARY.md:58-65`）；`模型条目` 描述 provider/model 对、per-model 系统提示词与 `available`，但未提 `modelGroup`（`:112-115`）；`层` / `生效声明` 规定跨层合并赢家叫「生效声明」（`:126-134`）；`被覆盖声明` 的 `_Avoid_: 生效声明（赢家那一条）` 明确被覆盖声明不是赢家，避免把两者混用（`:200-203`）；`模型关系投影`（`:190-193`）；`提示词继承投影`（`:195-198`）；`读面失效令牌`（`:210-213`）；`健康度` 的取值含 `active` / `degraded` / `disabled`（`:157-159`）。
- **缺口**：本稿在 `GLOSSARY.md` 中检索 `组态`、`激活`、`组选择`、`管理归属`、`unlink`、`代管`、`模型提示词` 均无条目；`模型组` / `modelGroup` 也未作为术语列出。
- **三个具体冲突**：① 若把组内合并成员或激活条目叫「生效条目 / 有效条目」，会与「生效声明（跨层合并赢家）」及「全部生效模型条目」（`src/control/prompt-lineage.ts:3-5`；`GLOSSARY.md:196`）混淆；② `active` 已用于 `RouteHealth` 的健康态（`src/contract/types.ts:530-536`；`GLOSSARY.md:157-159`），组选择的「激活」若在文案 / 字段文档里裸写 `active` 会产生同词异义；③ 新「管理提供方 / 管理归属」与 `GLOSSARY.md:58-65` 的来源 `Provider`、模型路由 `provider`（`src/contract/types.ts:407-410` 的 `ModelRoute`）以及 LLM provider 三者需显式区分。

## 3. 逐问题回答（推荐 / 选项比较 / 被否决项）

### 3.1 组选择事实挂在哪里：选项比较与推荐

| 方案 | 做法 | 优点 | 代价 / 风险 | 判断 |
| --- | --- | --- | --- | --- |
| **A-1（推荐）** | 把 `selection` / `active` / `management` 等增量字段挂到 `RegistryView.groups` 的每个组事实（同一组对象） | 已有 `groups` 覆盖全部组、成员完整不过滤、随 `kind=model` 返回；现有 `onRegistryView`、REST / RPC、读令牌与 UI 详情路径全部复用；类型经 `control/index.ts` type-only 到 chunk，无需新入口 | 需要给 `RegistryViewInput` / `readControlInputs` 增加同代组态解析结果；`GroupFacts` 从纯关系事实扩成关系 + 选择/管理事实；空间语义（有效态 vs 层原始态）需冻结；fixture / Reference 文档需同步 | **推荐**（无新增读面接线） |
| A-2 | 同 DTO 增加并列的 `groupSelections` / 类似映射，键与 `groups` 相同，不扩 `GroupFacts` | `registry-relation` 与 `GroupFacts` 保持纯关系；可选字段对旧 fixture 影响更小；可独立演进 | 客户端要按组名连接两张映射；键集必须始终一致；DTO 内的组事实被拆成两处；同样需要注入同代状态输入 | 可接受备选；若维护者坚持关系核心零状态耦合，选此 |
| B | 新开专用组选择读投影 / 端口（如 `GroupSelectionView` + 新 handler / port） | 组资源有独立生命周期、独立失败模型、独立令牌键；未来 Provider 托管可独立读；不把状态语义混进关系 DTO | 新 REST 路由 / RPC 操作 / `ENDPOINT_OPERATIONS` / strict codec / 客户端端口 / 窄入口 / 读令牌键 / chunk handler 与测试；模型页需要第二次读取，且 rows 与 selection 可能跨代（需协调）；成员关系若不复用 `buildGroups` 会重复规则 | 仅当 Provider 状态需要独立失败 / 流式 / 独立权限时再选；作为 #235 的保留方案 |
| C | 扩 `PromptLineageView`，模型级或组级携带选择事实 | 提示词继承与提示词选择在语义上接近；已有路由和只接受 `cwd` 的查询；无查询过滤 | `PromptLineage` 目前没有组聚合，也不读观测；加入 Provider / 管理状态会引入新输入与失败语义；它与 `RegistryView` 会产生两套组选择事实；提示词页当前并不消费 `PromptLineageView`；其测试钉住只读配置事实的窄边界 | 不作为主落点；若未来「提示词装配 / 提示词页」需要单独选择事实，评估专用读面或复用 A，不在两处各造一份 |
| D | 把选择态挂到 `ModelRow` / `PromptLineageModel` 每条模型 | 详情页直接拿成员级标记；与现有 `group` 字段相邻 | 选择是组级事实（`mode` / 新 entry 规则无法在单行完整表达）；行受查询过滤与空间轴影响；同一组态在每行重复；容易让客户端从行状态反推组态 | 被否决（最多作为服务端提供的派生成员标记，不作为主落点） |
| E | 扩 `ControlSnapshot`（`/state` 旧读面） | 提示词页与页面已经持有 `snapshot`，看似无需新 handler | `ControlSnapshot` 只有合并模型 / 别名、层、诊断、findings、assemblies、scope，没有组事实与查询语义（`src/control/types.ts:321-350`）；`RegistryView` 正是为关系 / 组事实与查询建立的独立读面；会制造第二份组事实来源并破坏「关系投影只在服务端算一次」 | 否决 |

**推荐结论**：选 **A-1**（若团队要求严格分离关系核心与组状态，选 **A-2**，两者共享同一接入与令牌结论）。理由：① `groups` 已经是模型类查询的完整组事实集合，且天然不受查询过滤截断；② 不新增 wire / RPC / 客户端能力端口，符合 #235 关注的最小边界；③ 组态解析可在 core 层完成并作为输入传入，保持纯投影；④ 浏览器只扩类型即可。**条件**：如果 #232 决定的 Provider 状态读取无法作为每次调用的快照输入（例如需要订阅流、分页或独立权限读取），则把 Provider 托管组的状态拆分到方案 B 的新端口，而 `RegistryView.groups` 只保留可由同代输入解析的绑定 / 可读状态（仍然推荐不把未解析的旧状态冒充为生效选择）。

**共享核心的承载方式（推荐）**：
- `registry-relation.ts` 继续只负责成员、组键、可用性折叠与关系事实；**不**在其中读文件、调 Provider 或做能力协商（`src/control/registry-relation.ts:1-9`；`src/control/AGENTS.md:32`）。
- 在 core 组装 `RegistryView` 输入时解析出同代 `groupStates`（键 = `modelGroupOf` 的组键，值含组态、绑定与读时状态），再交给纯投影；可参考观测解析的模式：`resolveObservations` 在 core 调用、结果传给 `projectRegistryView`（`src/control/core.ts:95-102,316-327`；`src/control/registry-view.ts:248-267`）。
- 若只在 `registry-view.ts` 做「组事实 + 状态」合并，而 `prompt-lineage.ts` 继续使用不带状态的 `buildGroups`，则 `PromptLineage` 不受影响；若把状态并入 `buildGroups` 的输入，则它的所有调用方 / 测试输入都要同步，且要防止 `PromptLineage` 意外开始依赖 Provider / 观测（其现有边界见 `test/control-prompt-lineage.test.ts:466-488`）。
- 服务端的 `active` 必须在投影内对 `members` 求交集，未知 / 悬空名字不进入 `active`；客户端不得负责从 `mode` 与原始名单重算成员关系或新 entry 规则（`src/client/AGENTS.md:60,86` 的「唯一规则来源」原则；#230 已定前提）。

### 3.2 推荐读面数据形状（示意，字段名与默认值待 #231 / #232 / #235 冻结）

下面的形状只表达语义，不是对现有 DTO 的复述；`selection` 表示组态声明，`active` 表示服务端求值后的激活成员，`management` 表示归属与绑定状态。

```ts
// 仅研究示意：不是落地代码，字段名与层级由 #235 冻结
interface GroupSelectionFacts {
  mode: 'all' | 'none' | 'custom' // 缺省模式由 #231 决定；缺失记录与显式值是否可区分待定
  names: readonly string[] // 持久名单（仅 custom 有意义；若 #231 冻结为 active，见下方命名冲突）
}

interface GroupReadFacts { // 现有 GroupFacts 的增量
  // 现有字段：name / available / members / triggers / opaque
  members: readonly GroupMemberFacts[] // E：现状已有，来自合并快照
  active: readonly string[] // 派生：⊆ members 的激活成员（#232 的 Provider 状态解析后）
  selection: GroupSelectionFacts
  selectionSource?: AliasRegistryLayerRef | { kind: 'provider'; providerId: string } // 来源（名称待定）
  management: {
    kind: 'atelier' | 'provider' // 持久归属（#232）；缺省管理方由其裁决
    providerId?: string // kind=provider 时
    status: 'linked' | 'unlinked' | 'unavailable' // 读时派生，不持久化；unavailable 表达读取失败 / 不可读
  }
}
```

要点：
- **`members` 不重命名**：它已经是组内有效成员（合并生效快照中同组键的全部模型条目），且不按 `available` / `health` / `sysPrompt` / `readOnly` / `editable` 过滤（`src/control/registry-relation.ts:252-313`）；不要另造 `effectiveMembers` 之类与「生效声明」撞义的字段。
- **`selection.mode` 与派生 `active` 必须分开**：`mode=all` 与 `mode=custom` 且 `names` 恰为全部当前成员，在客户端都显示 checked，但新 entry 行为不同（`all` 应用，`none`/`custom` 不应用，见 #229 §4.1）；只返回 active 集合或只返回 count 会让客户端或未来新 entry 规则失去依据。
- **命名冲突待裁**：#229 的持久记录示例用 `selection.active` 表示持久名单，而 #235 又把「激活条目」简称为 `active`；若读面同时出现 `group.selection.active` 与 `group.active`，同名不同义。建议读 DTO 用 `selection.names` / `selection.selected` + 派生 `active`，或在保持 `selection.active` 时把派生字段命名 `activeMembers`（或把 `active: boolean` 放到成员事实里）；这一点需 #235 显式冻结。
- **组态缺失的表示**：若没有任何组态记录，读面应返回按 #231 默认模式解析后的 `selection`（或明确省略并让客户端走默认分支），同时用 `selectionSource` 缺失 / `configured: false` 告诉调用方「无持久记录」；不要让「缺失」与「显式 `none`」在写面上不可区分（该区分也影响未来写面）。
- **`unlinked` 不持久化**：`status` 由持久绑定与当前 Provider 解析结果比较得出；`unlinked` 时旧 `selection` 可展示为历史 / 原记录，但不得把旧 `active` 当作当前生效选择；建议 `active` 为空或与 `status` 一起表达为不可用（具体口径待 #235）。
- **机器事实无本地化文案**：所有枚举 / 状态必须是机器 token，不能带中文或英文展示词（`test/registry-i18n-batch3.test.ts:540-544`）；展示文案留给 chunk 的译文字典（`src/client/locales/zh.ts:443-451` 的模式）。

### 3.3 同代、过滤、计数与令牌一致性

- **同代组织**：将组态 / 绑定读取放进与 `readControlInputs` 相同的一次调用（并行读或同批解析），再把解析结果传给纯投影；这样 `groups` 与 `rows` 的成员关系来自同一轮 registry 快照，组态来自同一次状态读取。现有架构不提供跨 registry 的事务快照（`readControlInputs` 并行读五项，`src/control/core.ts:217-231`），因此「同代」应继续定义为**同一次读取调用**，而不是跨文件原子快照；Provider 状态若读取失败，应像观测错误一样产出受控状态并保留行 / 组，不因单组状态失败而丢弃整个关系视图（先例：`test/control-registry-view.test.ts:657-672`）。
- **过滤与计数**：组事实不参与 `evaluateQuery`；若选择事实挂在 `groups` 上，文本 / `onlyIssues` / 排序只改变 `rows` 与 `visible`，不改 `groups` / `members` / `active`；`counts.total`、`counts.spaces` 保持现状（`src/control/registry-view.ts:269-285,611-633`）。不要为了显示「选中 N 个」而把 `RegistryViewCounts` 混入组选择计数；需要计数时让客户端从 `members` / `active` 派生，或作为组事实字段由服务端给出（需 #235 决定是否值得加字段）。
- **查询与令牌键**：若只给 `RegistryView.groups` 增量加字段，`RegistryViewQuery` 与 `registryViewTokenKey`（`src/control/read-token.ts:32-35`）无需变化；`groups` 仍然只在 `kind=model` 查询返回（`src/control/registry-view.ts:271`），组选择读取因此复用模型类查询。若 #235 要让选择事实在 `kind=alias` 或独立查询轴下返回，则必须同时改 `RegistryViewQuery`、wire strict reader、RPC 参数元数据（`src/control/endpoint-operations.ts:100-155`）、token key 与全套测试。
- **写后令牌**：未来组选择写操作若经同一 handler / core 执行，成功后必须失效相关缓存并 `bump()` 一次同一 token source（现有成功写只在 `reportChanged` 时推进，`src/control/endpoint.ts:212,256-272`）；失败 / 拒绝 / 净零不推进。若写操作绕开 handler 或使用另一 token source，REST / RPC 读面的 ETag 会与写脱节。
- **UI 刷新触发（对后续实现的关键约束）**：当前模型页把 `snapshot` 引用变化或显式重试作为投影重取触发（`src/client/chunks/registry/registry-view-read.ts:103-137`）；现有写通道成功后经 `reloadSnapshot` 重新读取 `/state`，core 每次构造新的 snapshot 对象并触发重取（`src/client/features/page.tsx:449-476`；`src/control/core.ts:242-269`）。mutation 本身不直接刷新 `groups`；若未来组选择写走独立通道、没有触发这次快照回读或投影重取，模型页不会自动看到新选择。因此写面落地时需要让写后的页面刷新覆盖组选择事实（沿用写后快照回读 / 显式投影重取 / 使用读令牌条件读取），这是 #235 与写面票需要对齐的接线点；本稿不设计该实现。
- **外部 / Provider 变更与令牌**：读面令牌是 revision + 读键的写代验证器，不是数据内容哈希；registry 装载没有 watcher（`src/catalog/AGENTS.md` 的「不做 watcher / 轮询」；`src/catalog/alias-registry.ts:98-104,180-188`），外部改文件或 Provider 在 handler 外改变状态都不会自行 `bump()`（`src/control/read-token.ts:1-25`）。若 Provider 托管状态可能在本 handler 之外变化，ETag / 304 或 `ReadTokenPort` 消费方可能拿到旧缓存；#235 需决定是否要求 Provider 变更触发 `invalidate` / bump、把 Provider revision 纳入 token key，或规定提供方状态不走条件缓存。

### 3.4 客户端 checked / 方形 / 无的派生与放置

- **语义来源**：#230 已定「组复选框 checked / 方形 / 无是客户端按『有效条目数 = 激活条目数』的派生展示，不是服务端字段」；#235 把它细化为从 `E` / `A` 派生。令 `E = members.length`、`A = active.length`（`active` 必须是 `members` 子集，由服务端保证）：`E > 0 && A === E` → checked；`0 < A < E` → indeterminate（方形）；`A === 0` → 无；`E === 0` 需由 #235 明确为禁用 / 无（不能因 `A === E` 而误判 checked）。
- **不要返回 checkbox 字段**：`checked` / `indeterminate` / `none` 是展示派生，不是 DTO 字段，也不是持久状态；服务端只返回组态与成员 / 激活事实（#230；#229 §4.5）。这与现有 `RegistryView` 把展示词留给客户端的做法一致（`src/dsh/client/chunk-contracts.ts:239-245`；`src/client/AGENTS.md:60`）。
- **派生函数放在哪**：
  1. **推荐：registry chunk 私有纯模块**（例如 `src/client/chunks/registry/group-selection.ts`，或并入既有 `model-links.ts` / `model-detail.ts` 的纯函数区）。模型页与提示词页同属 registry chunk，源码层可共享该私有件（`src/client/AGENTS.md:36,47`），无需新窄入口；测试可直接 import chunk 私有模块（现有 UI 测试即直接 import `src/client/chunks/registry/*.ts`，`test/registry-model-detail.test.ts:36-42`；`test/registry-view-request.test.ts:12`）。
  2. **备选：新的 control 浏览器安全窄入口**（如 `src/control/group-selection-state.ts`），仅在主壳或另一个发布 chunk 也需要同一派生、或团队要求把展示纯函数集中到 control 窄入口时采用；代价与清单见 §3.5。不要把派生函数放进 contract（contract 明确不放运行时逻辑，`src/contract/AGENTS.md` 的「不做的事」）。
  3. 不要把派生放进 `RegistryView` 本身，也不要在客户端重写 `modelGroupOf`、层合并、折叠或 `active` 求值；客户端只做 E/A 计数比较。
- **宿主控件**：`Checkbox` 已有 `indeterminate` 属性并设置原生 `indeterminate`（`Checkbox.tsx:16-29,33-36`），因此 UI 不需要自绘三方框；但点击混合态时原生 `onChange` 给出的布尔语义仍由 UI 票决定如何映射为 `selectAll` / `clear` 等 scope 操作（#230 定客户端不枚举成员）。现有测试钉住 `Switch` 与新增表单 `Checkbox` 的 DOM 契约（`test/chunk-primitives.test.tsx:220-255`），新组控件若落地需扩展其契约测试。
- **显示条件**：服务端 `buildGroups` 会返回单成员组（`src/control/registry-relation.ts:265-286`），但现有 `GroupSection` 在 `members.length <= 1` 时隐藏（`src/client/chunks/registry/model-detail.tsx:242`）。若组选择 UI 要出现在所有组上，后续 UI 票需改隐藏条件；读面不应因此省略单成员组的 selection / active 事实（也不应让客户端从隐藏条件反推组态）。

### 3.5 浏览器边界与新增入口清单

**若采用推荐方案 A-1 / A-2（只扩 DTO 字段，客户端只做 E/A 派生）**：
- 必需改动面（后续实现时）：`src/control/registry-view.ts` 扩 DTO（或在其内/新 control 模块定义组状态事实，再经 `registry-view.ts` / `control/index.ts` type-only 导出）；`src/control/core.ts` 增加同代组态解析输入；`src/control/registry-relation.ts` 保持成员 / 关系事实，按需加可选输入或把状态装配留在 `registry-view.ts`。不需要改 `RegistryViewQuery`、wire 路由表、`ENDPOINT_OPERATIONS`、`chunk-contracts` 的 handler 签名或浏览器窄入口列表（类型增量不经过运行期 import 图）。
- 类型：新 DTO 类型放 control 并在 `src/control/index.ts` type-only 导出（沿用 `src/control/index.ts:41-79`）；`chunk-contracts.ts` 不重导出、不镜像（继续 `import type` 既有 `RegistryView`；`test/registry-view-request.test.ts:80-86`）。
- 客户端派生函数放 registry chunk 私有模块即可（§3.4）；不新增 `BROWSER_NARROW_ENTRIES` / `CHUNK_ENTRIES`。
- 若未来因写面增加 handler prop（如组选择写操作），按 `onRegistryView` 先例加性扩展 `RegistryViewProps`、`RegistryMount`、`views.tsx`、`page.tsx`，并同步 `test/registry-view-request.test.ts:88-101` 的转发断言与 `src/dsh/AGENTS.md:44` / `docs/reference/client.md:1145-1146`。

**若必须新增运行期窄入口（例如共享三态派生或独立读面）**：
1. 新文件（例如 `src/control/group-selection-state.ts` 或新读面模块）只做纯数据 / 纯函数或只依赖允许入口；若浏览器运行期值可导入，必须加入 `PUBLIC_ENTRIES`（`scripts/checklist/matrix.mjs:20-40`，若属公开面）与 `BROWSER_NARROW_ENTRIES`（`:136-151`）；
2. registry chunk 要运行期 import 则加入 `CHUNK_ENTRIES`（`:84-96`）；主壳要 import 则加入 `CLIENT_ENTRIES`（`:42-57`）；`dsh/client` 要 import 则加入 `dsh/client` 的 entries（`:128`）；
3. 运行期闭包守卫会自动检查新入口的相对 import 闭包（`scripts/checklist/matrix.mjs:174-203`）；在合成树自测中补正 / 负例（`scripts/checklist/self-test.mjs:290-294,352-358`）；
4. 同步消费者方向文档：`src/control/AGENTS.md:13`、`docs/control/README.md:40-52`、`src/client/AGENTS.md:30`、必要时 `src/dsh/AGENTS.md` 与 `docs/README.md` 子入口清单（`docs/README.md:216`）；
5. 若是**新读面**（方案 B）：还需要 `ENDPOINT_OPERATIONS` 新操作与参数种类 / typeSymbol（`src/control/endpoint-operations.ts:100-155`）、宿主 strict descriptor 与结果 codec / 客户端贡献（`src/dsh/host/endpoint.ts:199-215,286-296`；测试 `test/control-rpc-surface.test.ts:283-299`）、`ROUTE_DECLARATIONS` 新只读路由与严格查询 reader / ETag（`src/dsh/host/wire.ts:97-108,272-314,496-558`）、`ReadToken` 新 key（`src/control/read-token.ts:27-40`）、新 `ControlHandler` 方法与 `ControlClient` 可选端口（参照 `src/control/prompt-lineage-port.ts:11-14`、`src/control/read-token-port.ts:51-79`）、`chunk-contracts` handler 与页面转发，并补 route / port / RPC / token 测试；
6. 若改动公共导出集合或新增文档页，按仓库规则同步 Reference（`docs/reference/control.md` / `docs/reference/client.md`）与文档覆盖守卫基线（`scripts/check.mjs:19-39`；`docs/reference/control.md:880`）。

**不可越过**：chunk / 主壳不得运行期 import `control/index.ts`（会经 barrel 拉起服务端模块，`src/client/AGENTS.md:30`）；不得在 `chunk-contracts.ts` 重导出 DTO 或造镜像（`src/client/AGENTS.md:60,93`）；不得在客户端重写 `modelGroupOf` / 层合并 / 折叠 / 激活求值（`src/client/AGENTS.md:86`；`test/registry-view-request.test.ts:80-86`）。

### 3.6 GLOSSARY 术语建议（供 #235 的词条裁决）

- **保留**：`生效声明` 只指跨层合并赢家（`GLOSSARY.md:131-134`）；`被覆盖声明` 保持其 `_Avoid_`（`:200-203`）；`模型关系投影`、`提示词继承投影`、`读面失效令牌` 等既有条目不改义（`:190-198,210-213`）。
- **新增词条（建议）**：
  - **组态 / 组选择**：组自身的选择状态（模式 + 名单）与组作用域集合操作；与模型条目 `available`、健康度无关；引用 #231 的存储定稿与 #234 的原语定稿。
  - **组内有效条目（建议用此词或「组内成员」）**：合并生效快照中满足 `modelGroupOf` 命中的全部模型条目；不按 `available` / `health` / `sysPrompt` / 只读过滤；避免说成「生效条目」，以免与「生效声明」混淆。
  - **激活条目**：在有效条目中，由组态判定为应用（apply）的成员；激活与否与 entry 设置、`available`、健康度无关；保留「新 entry 仅由组态判定」的说明（#229 §4.5）。
  - **管理归属 / 管理提供方**：说明管理提供方与 `GLOSSARY.md:58-65` 的来源 `Provider`、模型路由 `provider`、LLM provider 的区别；按 #232 定稿命名，避免裸用「Provider」。
  - **unlinked（断联）**：已绑定管理提供方但当前无法解析 / 已变更 / 不可用时的读时状态；说明不是持久记录的枚举值（除非 #232 另有决定）。
- **更新既有词条**：`模型条目` 描述补充 `modelGroup` 与组关系（`GLOSSARY.md:112-115`）；`模型关系投影` 说明组选择事实是否随 `groups` 返回（待 #235 定）；`读面失效令牌` 补充组选择写面的推进与外部 / Provider 变更边界（若 #235 要求）。
- **避免用词**：不要把「激活」写成「生效」；不要在无上下文的中文文档里裸写 `active` 代指组选择（健康度已有 `active`，`GLOSSARY.md:157-159`）；不要用「Provider」不加限定地同时指三种角色。

## 4. 对阻塞裁决票 #235 的输入

按 #235 的六个裁决面给出可直接引用的输入：

1. **字段口径**：服务端推荐返回 `members`（现状已有，E）+ `active`（服务端求值后的激活成员名，⊆ `members`，A）+ `selection`（组态声明：`mode` 与持久名单）+ `management`（持久归属 + 读时 `status`）；**不存也不返回 checkbox 状态**。客户端按 `E` / `A` 派生 checked / 方形 / 无（`E>0 && A===E` / `0<A<E` / `A===0`，`E===0` 另定）。新 entry 默认沿用 #231 裁决；若 `mode` 不随读面返回，客户端无法区分 `all` 与「`custom` 且当前全选」。
2. **机器字段与术语**：`members` / `active` / `selection` / `management` 的语义如上；需显式解决 `selection.active`（持久名单）与派生 `active` 同名问题（建议 `selection.names` 或派生 `activeMembers`，二选一）；`unlinked` 作为 `management.status` 的读时值而非持久状态；`Provider` 不得裸用，按 #232 定稿命名。`GLOSSARY` 需新增「组态 / 激活条目 / 管理归属 / unlinked」等词条并把「生效声明」留给跨层合并语义。
3. **读面落点**：推荐 A-1（可选 A-2）：在 `RegistryView.groups` 承载可由同代输入解析的组事实，`registry-relation.ts` 保持纯关系核心，状态由 core 解析后传给纯投影；`PromptLineage` 不作主落点；`ControlSnapshot` / 逐行 `ModelRow` 不作主落点。若 Provider 状态需要独立接口 / 失败模型，保留方案 B。`groups` 仍只在 `kind=model` 返回，查询过滤 / 计数 / 读令牌键不变（除非 #235 决定新增查询轴）。
4. **浏览器边界**：DTO 继续由 `src/control/index.ts` type-only 暴露；`chunk-contracts` 不重导出、不镜像；当前无新窄入口必要；三态派生放 registry chunk 私有纯模块（模型页与提示词页共用），若提升为跨 chunk 共享再按 §3.5 清单同步矩阵 / 自测 / 文档。禁止客户端重写 `modelGroupOf` / 层合并 / 折叠 / 激活求值（`src/client/AGENTS.md:60,86`）。
5. **边界**：读面只返回事实，不负责写、不负责提示词装配注入；`selection` / `management` 语义必须与 #231/#232/#234 的最终结论一致；本稿不修改现有 `available` 折叠、健康观测或只读规则。若 #235 要冻结字段名，请同时冻结缺失记录、unlinked 时的 `active`、provider 读取失败的表示，以及 `E===0` 的 UI 约定。
6. **证据**：#229 冻结快照 §4.5 的字段口径与解耦要求；本稿 §2.1-§2.8 的当前源码事实；关键源码锚点：`src/control/registry-relation.ts:63-70,252-313`、`src/control/registry-view.ts:122-147,220-230,248-287,621-633`、`src/control/prompt-lineage.ts:86-145`、`src/control/core.ts:202-231,316-339`、`src/control/read-token.ts:16-40`、`src/dsh/host/wire.ts:272-314,496-558`、`src/dsh/client/chunk-contracts.ts:33-43,218-227,246-298`、`src/client/chunks/registry/model-detail.tsx:71-77,228-259,634-638`、`scripts/checklist/matrix.mjs:20-203`。

## 5. 未决问题

1. **缺省组态与「缺失 vs 显式」**：#231 最终选 `none` 还是 `all`；读面是否必须区分「没有组态记录」与「显式写入了默认值」（若需要，用 `selectionSource` 缺失、`configured` 或独立事实表达）。
2. **层语义**：`RegistryView.groups` 的成员来自合并快照、仅 `editable` 随空间变化；组态按层持久化（#229 建议首层胜出）时，读面是只给**有效组态**（附 `selectionSource`），还是同时给请求层的原始组态？`selectionSource` 的层 / Provider 形态以及 `space=project/user` 时的展示需要 #235 冻结。
3. **命名**：`selection.active` 持久名单与派生 `active` 的同名问题；是否改为 `selection.names` / `selected`，或把派生改成成员级 `active: boolean`。`management` 顶层字段与 `status` 枚举命名依赖 #232。
4. **`unlinked` / Provider 不可用时的 data**：旧 `selection` 是否继续展示；`active` 应返回空集、省略还是标记为未知；Provider 读取失败是每组的 `status: unavailable` 还是整个读面报错；是否新增诊断字段。
5. **`management` 事实的读取代价**：Provider 状态是否允许作为同代输入在 `registryView` 每次读取时解析；若 Provider 可能异步 / 流式 / 独立权限读取，是否触发方案 B 独立端口。
6. **新 entry 语义的读面表达**：客户端除 `mode` 外是否还需要服务端给出「新 entry 是否应用」的派生说明（或由 #235 决定只保留 `mode` + 文档说明）；`mode=all` 与 `custom` 全选在 UI 上如何提示。
7. **提示词页 / 装配消费**：提示词页当前不读 `RegistryView` 也不接收 `onRegistryView`；未来是否把组选择展示 / 操作放到提示词页，还是只在模型页提供？若提示词页也需要，是复用 `RegistryView` 读面还是由装配域独立消费？本图不决定装配注入。
8. **`E===0` 与只读 / 内置 / 单成员组**：空组的三态约定；`dsh-default` 等 opaque / 内置成员是否计入 E 并允许出现在 checkbox 语义中（按 #229 不按 readOnly 过滤，但 UI 需明确只读组的表现）；单成员组当前被 `GroupSection` 隐藏，后续 UI 是否放开。
9. **写后刷新与令牌覆盖**：若组选择写不改变 `ControlSnapshot`，模型页如何重取投影；需要新的写回调 / 刷新触发还是把组态纳入受令牌保护的读取；读令牌是否需要覆盖 Provider 外部变更。
10. **测试与文档落点**：若最终方案 A-1/A-2，需同步 `test/support/registry-view.ts` fixture、`test/control-registry-view.test.ts` 组事实断言、`test/registry-model-detail.test.ts` 组区断言、`docs/reference/control.md:841-885` 与 `docs/reference/client.md:1145-1146`；若方案 B，需补新 route / RPC / port / token / chunk handler 测试。

## 6. LSP 记录与限制

- 本会话唯一的 LSP 调用是 `lsp_symbols({ query: 'GroupFacts' })`，直接抛出 `ToolCallError: no LSP server is configured for this file type — add an entry to the lsp-actions servers table, or register an LSP provider on ctx.lsp`。按 `AGENTS.md`「LSP first, honest fallback」与 `.agents/rules/lsp-userguide.md`，本稿声明**无 LSP 覆盖**，未使用 `lsp_diagnostics` / 补全 / 签名 / 内联提示；全部符号定位、行号与结构事实改用 `read` / `grep` 核对源码，无法由 LSP 提供的部分不伪造覆盖。
- 本稿未修改任何 TS / TSX，未运行类型检查或单测作为事实来源；所有行号以当前工作树（`1e32920`）为准。`.vendor/deepseek-harness` 只按 pin 读取了 `Checkbox.tsx`（pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3`）；`docs/agents/harness-facts.md` 仅按需检索 vendor / pin 相关段落，未整篇读取。
- 已知限制：① `GLOSSARY.md` 未收录的术语只能报告「检索无命中」，不代表项目永远不会采用；② 本稿对「客户端未调用 `readRegistryView` / `readPromptLineage`」的判断来自对 `src/client`、`src/dsh/client` 的 `grep` 范围，若后续分支新增调用需重核；③ 实现落地时所有 `path:line` 需要按实现后的源码重新对齐（`docs/research/` 冻结快照本身不再随代码更新，`docs/README.md:206`）。
