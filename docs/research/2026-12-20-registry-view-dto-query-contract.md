# 模型关系投影的 DTO 契约、查询求值与客户端迁移边界（研究 #181）

> 日期：2026-12-20。范围：模型关系投影的契约、模块归属、查询求值、浏览器消费与迁移边界；服务于工单 [#181](https://github.com/Golandro/dsh-agent-atelier/issues/181)、所属地图 [#178](https://github.com/Golandro/dsh-agent-atelier/issues/178) 与上游规格 [#176](https://github.com/Golandro/dsh-agent-atelier/issues/176)。
> 性质：只读研究记录（冻结快照）。按委派硬约束只写了本文件：未修改任何其他文件、未执行 git 写操作、未编辑或关闭 GitHub issue（工单要求的「用评论回写本票」请主代理代做）。文中的源码行号均为 2026-12-20 实测；后续代码变动可能再漂移。

## 1. 范围与日期

- **回答的问题**：关系核心与查询求值放 control 的哪个公共面 / 内部 module；投影行与关系机器事实的 DTO 形状和归属；查询与空态事实的最小集合；`RegistryViewProps` 从原始 `ControlSnapshot` 切到投影 DTO 的后续路径；`/state` 兼容、双读 / 影子比对取舍、纯展示辅助去留、旧测试迁移；每请求同代求值、缓存、fan-in / reach 成本与无 watcher 失效；以及路由、矩阵、`chunk-contracts`、文档 / GLOSSARY / 基线的变更清单。
- **已读依据**：工单 #181（正文 0 条评论）、地图 #178、规格 #176、相关地图 #179；项目文档 [docs/README.md](../../README.md)、[docs/learn/models.md](../../learn/models.md)、[docs/control/README.md](../../control/README.md)、[docs/resolve/README.md](../../resolve/README.md)、[docs/catalog/README.md](../../catalog/README.md)、[docs/contract/README.md](../../contract/README.md)、[docs/dsh/README.md](../../dsh/README.md)、[docs/client/README.md](../../client/README.md)、`src/control/AGENTS.md`、`src/client/AGENTS.md`、`src/dsh/AGENTS.md`、`src/catalog/AGENTS.md`、`src/contract/AGENTS.md`、`docs/reference/control.md`、`docs/reference/client.md`、`docs/reference/dsh.md`、`docs/reference/contract.md`、`GLOSSARY.md`、ADR-0008 / ADR-0012、[docs/agents/domain.md](../../agents/domain.md)、[docs/agents/harness-facts.md](../../agents/harness-facts.md) 的按节选读（LSP 与 vendor 树、Web GUI / 路由 marker、进程内宿主验收测试、失败台账两条腿、07b 记录器），以及 `.agents/rules/lsp-userguide.md`。
- **代码核验方式**：先 LSP 符号定位（`lsp_symbols`），再按需读取源码；Markdown、`.mjs` 与部分 barrel 不在 LSP 覆盖，按规则声明限制后用 read / grep / 只读矩阵脚本核对（详见 §10、§11）。
- **不在本记录范围**：客户端 UI 实现本身、提示词继承投影（#179）、统一变更集（#177）、运行时失败台账的宿主注入接缝（#180，见研究票 #180）、健康 / 可用性 / modelGroup 精确语义（#182）；这些只在接口边界处标出依赖。

## 2. 直接回答

### 2.1 DTO 的唯一类型定义放哪里，浏览器如何只 type-only 拿到

- **放 control 公共面，不放 contract**。建议在 control 内新建投影 module（建议 `src/control/registry-view.ts`，可再拆内部共享关系核心），DTO 类型只定义一次，由 `src/control/index.ts` 做 type-only 导出。这与规格 #176 的已定决定一致：投影行等类型的唯一形状由 control 公共面导出，浏览器侧只做 type-only 引用，不复制形状、不新增运行时跨包入口（证据见 §3）。
- **不选 contract 的理由**：contract 的判定规则是「被两个以上能力域共同命名、且属于跨域协议」的形状（docs/contract/README「心智模型与不变量」「何时用 / 何时不用」）；这里生产者是 control、消费者是 `dsh/host` 的 wire 与 registry chunk，两端本来都允许读 `src/control/index.ts`。已有同型先例是 `AgentRow` / `AgentListQuery` 住在 `src/control/types.ts` 经 control 入口导出（docs/reference/control.md 的 AgentRow / AgentListQuery 条目）；prompt-preview 的 DTO 放 contract 是因为投影在 assembly 而 chunk 读不到 assembly、`chunk-contracts` 也读不到 assembly（src/client/AGENTS.md「预览视图类型…」；src/dsh/client/chunk-contracts.ts:284-319）。关系投影住在 control，chunk 的 `CHUNK_ENTRIES` 已含 `src/control/index.ts`，没有「够不着类型」的矩阵事实，不需要把形状搬去 contract。
- **浏览器拿到类型的路径**：chunk 源文件继续用 `import type` 从 `src/control/index.ts` 取 DTO；`scripts/checklist/matrix.mjs:74-81` 的 `CHUNK_ENTRIES` 已放行该入口，AST 矩阵对 type-only 记 `runtime: false`（同文件 :120-149、:159-178），Vite 转译会整条擦除，不把服务端实现拉进 chunk 构建图。`src/dsh/client/chunk-contracts.ts` 本来就 type-only 地从 control 入口取 `AgentChainReport` / `ControlSnapshot` / `RegistryEdit` 等类型（:33-34），因此若 `RegistryViewProps` 新增回调 / 数据 props，`chunk-contracts` 只需 type-only 引用新 control DTO 来声明该 prop，**不必在 chunk-contracts 重导出 DTO**；只有它自己的 `RegistryViewProps` 形状变了才改。chunk 也不应通过放宽矩阵或新增运行时窄子入口取 DTO。
- **唯一形状的边界**：DTO 里直接复用 contract 已有类型（`ModelDefinition`、`AliasDefinition`、`ModelDeclaration`、`AliasDeclaration`、`AliasRegistryLayerSnapshot`、`AliasRegistrySource`、`AliasRegistryLayerSource`、`RouteHealth` 等），不要造 `RegistryModelDefinition` / `RegistryHealth` 这类第二份镜像；浏览器侧若需要命名子类型，用 DTO 的索引访问（如 `RegistryRow['source']`），与当前 `ControlSnapshot['models'][number]` 的写法一致（src/client/chunks/registry/registry-model.ts:20-35）。

### 2.2 查询求值是否属于本次服务端投影范围；空态事实的最小集合

- **属于，且只在服务端求值**。规格 #176「关系投影读面 · 查询求值」已定：搜索、仅异常、排序与方向在服务端完成，先过滤后排序、并列按名称 / 稳定键升序兜底，返回全量计数与可用性事实，客户端不遍历原始快照；地图 #178 的验收也包含「查询与稳定并列」。因此不要为 registry 查询新增浏览器安全窄子入口或让客户端继续调用本地 `evaluateRegistryQuery`；`src/control/query.ts` 仍是智能体列表（`evaluateAgentQuery`）的浏览器安全入口，不把 registry 求值塞进去。
- **与 `evaluateAgentQuery` 的关系**：复用其「先过滤后排序、稳定并列、query 数据化、由唯一解释器求值、默认 name / 升序」的模式与测试写法，但两者行形状、haystack 字段、排序轴与层 rank 表不同，建议保持两个独立函数 / 类型；无需现在抽通用比较器。registry 查询不必（也不应）暴露成浏览器运行期入口。
- **空态所需的最小事实**（都来自同一请求的同代输入，不返回译文或界面状态）：
  1. `scope` / `cwd` 回显：请求的软边界归一化 `cwd` 与实际解析出的 `projectRoot`（判定「工作区不可用 / 回退 user-global」）。
  2. 计数：请求空间与类别在过滤前的 `total`、过滤后的 `visible`（等于 `rows.length`），以及 `merged` / `project` / `user` 三空间 × `models` / `aliases` 两类别的计数（替代客户端读快照的 `layerCountsOf` 与 `registryEmpty`）。
  3. 可用空间标志：至少 `project` 空间是否可用（`projectRoot !== null`）；`merged` / `user` 恒可用。类别是闭集，空类别由计数为 0 表达，不需要单独布尔。
  4. 层事实（含已弃用层）：每个层（`project-dsh` / `user-dsh`）在该代 `registryLayers` 中是否出现、各层声明计数、以及**层被整层弃用**的显式标志；弃用事实来自 `aliasDiagnostics` 中 `code` 为 `unparseable-registry` / `invalid-registry` 且 `path` 命中该层文件的诊断。建议同时返回弃用诊断的机器键 / 参数（`code`、`messageKey`、`params`），让客户端不需要快照即可解释「层为什么为空」。
  5. 健康读面可用性：响应顶层一个显式布尔（如 `health.available`），表示观测面是否已挂载且可读；为 false 时所有行与池条目的 `health` 字段缺席，客户端读作「未判定」，不得把缺席当 `active`（与 #180 的注入接缝协同）。
  6. 模型分组事实（规格 #176 用户故事 5）：`ModelRow` 的 `group` / `groupFolded` / `declaredAvailable` 之外，还必须给出组成员、成员的声明可用性 / 生效值 / 只读与可写事实、折叠触发者（现有客户端 `modelGroupFactsOf` 从快照重算，见 src/client/chunks/registry/model-detail.ts:101-162；否则分组开关仍要靠客户端遍历快照）。
- **可选但不必返回**：不要把 `emptyReason` 枚举、展示词、CSS 类、选中 / 聚焦 / 过滤状态塞进 DTO；客户端用上述机器事实推导空态原因（`filtered` / `space-unavailable` / `layer-missing` / `layer-empty` / `registry-empty`）并翻译。若要单独暴露「已弃用层」的空态，也应由客户端根据事实渲染，而不是在服务端生成文案。

### 2.3 浏览器消费：`RegistryViewProps` 后续怎样从 raw snapshot 切到 DTO

- **分阶段、增量**。当前 `RegistryViewProps` 由 `ModelRegistryView` 与 `PromptRegistryView` 共用（src/dsh/client/chunk-contracts.ts:227-282），且模型详情 / 别名详情 / 提示词页 / 写表单仍在读 `snapshot`（例如 model-detail.ts:144-162、:362-409，alias-detail.ts:264-314，prompt-model.ts:75-115，model-links.tsx:455-460、:676）。因此不能在服务端投影落地的同时把 `snapshot` 从 props 删除。后续迁移票应先**加性**加入投影请求 / 响应 props（最自然的是像 `onChainReport` / `onPreviewRequest` 那样加一个 `onRegistryView` handler，类型放在 `chunk-contracts.ts`、返回 control 的 DTO；响应数据亦可由页面按查询下传），保留 `snapshot` 供提示词页、详情与写表单过渡；等 #179 / #186 / #177 把那些消费面迁走后再移除 `snapshot`。
- **类型入口**：DTO 唯一形状在 control 公共面（§2.1）；chunk 直接 type-only 引用 control/index.ts，`chunk-contracts` 只在声明 `RegistryViewProps` 的新 prop 时引用它，不重导出 DTO、不复制形状。不要为让 chunk 拿到 DTO 而放宽矩阵围栏；当前 `CHUNK_ENTRIES` 已足够。
- **查询状态归属需在迁移票定案**：查询 UI 状态现在由 chunk 自己持有（`model-links.tsx:101-133` 的 `ModelsPageState`），而服务端求值意味着每次查询变化要发起请求。选项 A：chunk 保留状态、通过 handler prop 请求 DTO（与现有 `onChainReport` 模式同型，最小改动）；选项 B：页面持有查询状态并下传 DTO（需要把页面状态与 chunk 状态耦合，改动更大）。推荐 A：chunk 保留 UI 状态，新增带 `AbortSignal` 的加载回调 / 可中止请求，页面把单一 `ControlClient` 接到新客户端能力；具体 `ControlClient` 成员是否扩展现有冻结端口，见 §4 与 §8。
- **迁移边界与地图决策的张力**：地图 #178「Decisions so far」写「浏览器 chunk 不再推导（后续客户端迁移另票）」，而同一地图的 Out of scope 明确「客户端 UI 重构（删除 chunk 推导……）」不在本图实施范围。两者只有在解释为「#178 只交付服务端唯一实现，客户端迁移票最终删除本地推导」时才不矛盾。本记录建议在实现前把该决策措辞改为「本图只落服务端实现；客户端迁移票删除 chunk 推导前，旧 chunk 暂时保留本地推导、不得新增规则副本」或补一张明确的客户端迁移票；无需推翻服务端唯一实现的决策（详见 §9）。
- **不建议生产双读 / 影子比对**：服务端阶段 `/state` 原样保留，旧 chunk 继续从快照推导，新路由由测试驱动；在测试层做新旧投影的等价性对拍（可用临时 parity test，客户端改完即删）即可覆盖漂移。生产双读会带来双倍请求 / 负载、健康字段与 UI 状态映射不一致、还要求客户端同时解析两套行并长期维护差异；若迁移跨版本发布且确需线上观测，也只做 dev-only 影子日志而非常驻双读。唯一需要认真演进的过渡风险是选中详情（§6）与写后回读（§6）。

### 2.4 世代与性能

- **每请求从同代快照现算，不加第二层缓存**。control 的 snapshot 读面每次调用会并行读 agentRegistry.list、aliasRegistry.snapshot / layers / diagnostics（src/control/core.ts:176-210）；catalog 两个注册表按项目根 memoise 同一代加载（src/catalog/alias-registry.ts:123-176、183-207；src/catalog/lazy-load.ts:37-60），`registryLayers` 与合并快照来自同一次 `load`，无 watcher，`invalidate()` 是唯一失效点。投影应复用这一机制：一次请求解析一个 scope，并行读取所需输入，从同一代 `models` / `aliases` / `registryLayers` / `agents` 现算；不要重跑合并、不要读文件、不要自带 watcher。
- **不要为了投影调用完整的 `snapshot()`（若它顺带投影 assemblies）**：当前 `snapshot()` 还会调用 `projectAssemblies`，对每个 agent 走链路解析（core.ts:203-205、:346-369）。建议抽出内部「读取同代读面输入」helper，让 `snapshot` 与新投影共用同一组并行读（agents / alias snapshot / layers / diagnostics / scope），投影不复算 assemblies。
- **不缓存投影**的理由：健康依赖每请求注入的 `now` 与运行时台账观测，台账变化没有 registry 失效事件；投影缓存需要自己的失效与代际键，容易违背「不撒谎」与 no-watcher 语义。缓存带来的收益也远小于当前服务端一次请求替代客户端每次渲染重算的收益；若未来大注册表确有压力，另立票做带显式代际 / 观测版本的缓存并测试失效，不要现在做隐式缓存。
- **fan-in / reach 成本**：当前客户端实现里 `fanInForRoute`、`aliasesPointingAt`、`agentsUsingAlias`、`reachFor` 对每个行都扫描 aliases / agents（src/client/chunks/registry/registry-model.ts:277-284、441-491、524-631），整体是超线性的；服务端每请求一次虽然已省掉重复渲染，仍应在投影 module 内**按请求建索引**（modelsByName、aliasesByName、target→aliases、route→aliases、agent→modelOrder 命中、层声明桶），把行构造降为接近 O(rows + relations)；查询排序为 O(n log n)。建立索引也要保持「不修改快照、不重排快照」不变量。
- **不同 space 的读取约束**：单次请求内，请求的 `space` 行与全空间计数都由同一代输入计算，互不矛盾；不同 `space` 是不同 HTTP 请求，若中间发生写入 / `invalidate()`，后一个请求可看到新一代，这是 no-watcher 下的正常语义。现有 `scanId` 只是宿主每条路由请求的单调计数（src/dsh/host/ui-host.ts:67-73、:118），不是注册表代际号，不能拿来当跨请求同代租约。不要在同一请求内分别读两次 registry（避免拼半代）；一次 `Promise.all` 同步发起读取即可。

### 2.5 兼容与迁移

- **`/state` 原样保留**：不改 `ControlSnapshot` 字段、顺序或 `/state` 响应（规格 #176 已定「`/state` 与既有读路由保持兼容」；地图 #178 兼容验收同）。本阶段只新增只读路由与 control 读面，现有客户端继续从旧快照推导，不能破坏既有行为。
- **服务端先行的迁移步骤**见 §5.4；旧测试按地图 #178「Testing Decisions」迁到控制面真实核心 + wire 的 seam，不断言私有函数；纯展示辅助留下、域规则删除；客户端迁移票另立。

## 3. 证据

### 3.1 规格、地图与项目文档

- **规格已定边界**：`gh issue view 176`（https://github.com/Golandro/dsh-agent-atelier/issues/176）「Implementation Decisions · 模块归属与共享事实 / 关系投影读面」：读投影归 control 并共享内部关系核心；直接消费同代合并快照 / 层投影 / Agent 定义，不重跑合并；DTO 唯一形状由 control 公共面导出、浏览器只 type-only、不新增运行时跨包入口；新增 `GET /agent-atelier/registry-view`，查询参数 `cwd` / 必填 `space` / 必填 `kind` / 可选 `text` / `onlyIssues` / `sort`（name/refs/layer）/ `direction`；非法或缺失必填参数 400 `invalid-request`；cwd 按 ADR-0007 软边界并回报实际范围；只返回机器事实与种类，不返回译文；查询服务端求值并返回全量计数、空间 / 类别 / 层可用性等空态事实；健康复用 resolve 规则、无观测面时字段缺席且带显式标志；`/state` 等既有路由行为保留。
- **地图范围与验收**：`gh issue view 178`（https://github.com/Golandro/dsh-agent-atelier/issues/178）「原任务范围与验收」与「Out of scope」：服务端关系核心、健康读面、`GET /agent-atelier/registry-view`；客户端 UI 重构与删除 chunk 推导明确列在 Out of scope；「Decisions so far」又写「关系规则只在服务端一份实现；浏览器 chunk 不再推导（后续客户端迁移另票）」——两处需按 §2.3 / §9 澄清。
- **control 职责与入口**：[docs/control/README.md](../../control/README.md)「职责」说 control 承载列表查询求值、链解析投影与失败记录，「心智模型与不变量」说原始文本唯一真相源、不各写一份规则、不定义 HTTP 与 UI；「公共入口与链接」列出 `src/control/index.ts` 与浏览器安全窄子入口 `query.ts` / `model-entry.ts` 等。[src/control/AGENTS.md](../../../src/control/AGENTS.md)「关键符号与落点」「依赖方向」：control 可读 contract / yaml / catalog / resolve / providers；dsh/host 与浏览器窄入口只走允许面；测试可深引用内部 seam 但生产消费者走公共入口。
- **catalog 合并 / 层 / 无 watcher 不变量**：[docs/catalog/README.md](../../catalog/README.md)「心智模型与不变量」：一层读坏整层弃用记诊断、绝不半合并；合并面即生效面、`layers` 保存被遮蔽声明只供 UI 展示阴影、消费方不得自己按层重算；`modelGroup` 折叠；「没有 watcher」、首次查询按项目根记忆、`invalidate()` 清缓存、失败加载不缓存。[docs/learn/models.md](../../learn/models.md)「层」「生效声明」「发现」「健康度」与折叠细节同义。
- **resolve 健康规则唯一来源**：[docs/resolve/README.md](../../resolve/README.md)「心智模型与不变量」：健康度两轴不混、`available` 是持久配置、`health` 是临时视图、投影不写回 / 不丢行 / 不重排；阈值与窗口在 `src/resolve/observations.ts` 唯一实现；公共入口只 re-export `model-chain.ts` 与 `observations.ts`（同文「公共入口与链接」）；消费方只有 control（「依赖方向」）。
- **contract 的落点判据**：[docs/contract/README.md](../../contract/README.md)「心智模型与不变量」：形状而非逻辑、单一来源、跨域 DTO 只在 contract 定义一次、环境中立；「何时用 / 何时不用」：被两个以上能力域共同命名且属于跨域协议的形状才进 contract，写面 / 客户端类型 / 服务实现对象不进；[src/contract/AGENTS.md](../../../src/contract/AGENTS.md)「不在本域的形状」把 `ControlCore`、`ControlClient`、`DocumentEdit` 等归 control。[docs/README.md](../../README.md)「按任务找入口」确认「加跨域 DTO 或服务 key」才去 contract。
- **浏览器边界与先例**：[docs/README.md](../../README.md)「依赖方向」：client 读 contract、control 与 dsh/client 窄入口，运行期值只走 control 浏览器安全窄子入口（`client-errors` / `http-client` / `diagnostic-text` / `query` / `model-entry`），不经 control barrel；[docs/client/README.md](../../client/README.md)「职责」「心智模型与不变量」：界面翼只消费 control 线形契约与纯数据，不实现 compose / resolve / 查询求值，chunk 源码层各自封口、运行期值只走窄子入口、类型可 type-only；[src/client/AGENTS.md](../../../src/client/AGENTS.md)「预览视图类型能到 chunk 手里……」解释 prompt-preview DTO 放 contract 的矩阵原因，并指出 `chunk-contracts` 只做 type-only re-export；[docs/assembly/README.md](../../assembly/README.md)「投影函数在本层，视图 DTO 在 contract」同因。
- **wire / 路由 / 只读围栏**：[docs/dsh/README.md](../../dsh/README.md)「心智模型与不变量」：wire 只校验信封、调 control 公共面并序列化，不实现域规则；cwd 坏 / 缺失退用户全局、非字符串才 400；[docs/agents/harness-facts.md](../../agents/harness-facts.md)「Web GUI 认证与真机 HTTP 验证（2026-10-19）」记录：仅非 state 请求强制 mutation marker 与 JSON content-type，GET state 免 marker（CSRF 纵深）；具体路由清单与方法见 [docs/reference/dsh.md](../../reference/dsh.md) 的 `dispatchControlRequest` / `CONTROL_ROUTE_PATHS` 条目及 `docs/reference/control.md` 的 `ControlSnapshot` / `ControlCore` 条目。
- **ADR**：[docs/adr/0008-domain-package-layout.md](../../adr/0008-domain-package-layout.md)「目标布局」规定各域公共入口与依赖方向、矩阵是唯一执行面、禁止 utils/shared 抽屉；修订 #173 明确运行期值只走 control 浏览器安全窄子入口、类型可继续经 control 入口。[docs/adr/0012-browser-wing-host-type-access.md](../../adr/0012-browser-wing-host-type-access.md)「决策 1、2、4、5」：浏览器翼允许 type-only 宿主包 import、运行期只对 `ui-primitives` 开例外、守卫先于代码、slot 契约只在 `src/dsh/client/contracts`；与本次 DTO type-only 入口不冲突。
- **文档与守卫维护**：[docs/README.md](../../README.md)「守卫与基线更新 SOP」「维护约定」「写法约定」：新增文档 / 公共导出 / 子入口 / 锚点要同步索引、Reference、GLOSSARY、矩阵与对应基线（只由 `node scripts/check.mjs --write-*` 重写、不手改 JSON；带日期 `docs/research/` 与 `docs/archive/` 是冻结快照，不参与链接 / 锚点扫描）。[scripts/checklist/doc-coverage.mjs](../../../scripts/checklist/doc-coverage.mjs) 说明 Tier A/B 公共导出必须各有 Reference 条目、条目必须绑定公共导出或显式白名单；[scripts/checklist/reference-entries.mjs](../../../scripts/checklist/reference-entries.mjs) 说明条目按页域绑定导出、重复条目报错；[scripts/checklist/concept-metrics.mjs](../../../scripts/checklist/concept-metrics.mjs) 说明 GLOSSARY 词条 owner 与 README 概念地图必须互相覆盖、基线漂移要重写。

### 3.2 源码事实（当前实现与可迁移点）

- **客户端唯一关系投影现状**：`src/client/chunks/registry/registry-model.ts:1-19` 文件头说明它从 `ControlSnapshot` 计算行 / 层关系 / 池 / 关联，不重跑合并也不调用链解析，只跨包 type-only 引用 control 入口；`:21-40` 用 `ControlSnapshot[...]` 定义客户端类型别名；`:49-55` 定义 `RegistryHealth` 镜像和 `RegistryBuildOptions.healthByRoute`（页面不传，健康恒缺席）；`:56-219` 定义 `LayerRef` / `LayerRelation` / `AliasPoolEntry` / `ReachAgent` / 行 / `RegistryListQuery`；`:222-299` 定义 `rowKey`、层 / 关系 / 健康展示助手、`agentsUsingAlias`、`remapImpact`；`:312-437` 是层索引与层关系构造；`:441-520` 是健康透传、fan-in、reach、池求值；`:524-699` 是行构造与 `buildAliasRows`（:634）、`buildModelRows`（:663）、`buildRegistryRows`（:692）；`:703-769` 是 haystack、排序、`evaluateRegistryQuery`（:752）。
- **查询语义现状**：`registry-model.ts:703-705` refCount 为别名 `users.length` / 模型 `aliases.length`；`:707-735` haystack 覆盖名称、target / 路线、path、使用者 / 别名、fan-in、触达与来源机器词；`:713-718` 明确注释搜索面放层原值（机器词）不放译文，以免切语言改变命中集合；`:752-769` 先 text trim/lowercase 过滤、后 onlyIssues 过滤 `hasIssues`，方向缺省升序、sort 缺省 name，同轴 tie 依次按 `name`、`key` 用 `zh-CN` 比较；`:319-323` 层轴用客户端本地 `SOURCE_RANK`（`project-dsh:0, user-dsh:1, built-in:2`），未读 contract；层关系构造见 `:405-437`（merged 的 shadows / project 的 covers / user 的 covered / 无冲突 none）。
- **行与关系事实现状**：`registry-model.ts:116-161`（基座与别名行字段：key / kind / space / name / source / path / layer / readOnly / hasIssues / declaration / effective / targets / pool / target / selectedTarget / available / health / users / fanIn / dangling / disabled）、`:172-204`（模型行字段：provider / model / route / effectiveRoute / effective / available / declaredAvailable / group / groupFolded / synthesized / sysPrompt / aliases / fanIn / reach / health）；`:524-631` 计算池、选中目标、fan-in、users、reach、dangling/disabled/hasIssues、层关系、只读。注意 merged 行把生效条目直接传给 `declaration` 参数（`:646-648`、`:674-677`），当前静态类型却写 raw 声明形状——这是现有实现里的类型 / 运行时含混点，迁移到 DTO 时应明确文档语义或顺手清理。
- **控制核心与读面现状**：`src/control/core.ts:53-86` `ControlDependencies` 注入两个注册表、文件端口、`resolveProjectRoot` / `resolveProjectRootFor` / `resolveDshHome` / `warn` / `resolveSelectionPolicy` / `resolveAssembly`；`:89-138` `ControlCore` 八个方法（snapshot / compose / plan / commit / applyRegistryEdit / invalidate / composeSession / chainReport）；`:157-169` 统一的 `resolveScope` 软边界；`:176-210` `snapshot()` 并行读取 agent 列表、alias snapshot / layers / diagnostics 并归一化 findings，`scope` 始终返回；`:244-247` invalidate 同时清两个注册表；`:346-369` assemblies 逐 agent 做链路解析。`test/plugin.test.ts` 目前对 `Object.keys(control)` 的 8 个成员名做精确断言（`test/plugin.test.ts:91-99`），扩展 ControlCore 方法必须同步该断言。
- **健康规则现状**：`src/resolve/observations.ts:26-33` 阈值 `DEGRADED_FAILURES=2` / `RATE_LIMIT_STREAK=3` / `RATE_LIMIT_WINDOW_MS=60000`；`:41-43` `routeKey` 用 `JSON.stringify([provider, model])` 避免含 `/` 碰撞；`:89-99` `healthOf` 先判 `available:false` 为 disabled，再判 failures / 窗口内 streak，否则 active，`now` 注入；`:110-117` `withAvailability` 投影仅加 health、不修改 / 不重排 / 不丢行；`src/resolve/index.ts:6-9` 公共入口只导出 `DEGRADED_FAILURES` / `RATE_LIMIT_STREAK` / `RATE_LIMIT_WINDOW_MS` / `routeKey` / `withAvailability` / `resolveModelChain` / `routeKeyOf`（没有导出 `healthOf`）；`src/control/failures.ts:30` 已从 resolve 唯一入口复用窗口常量。
- **快照与同代加载**：`src/catalog/alias-registry.ts:86-93` 层表（workspace 优先、global 其次）；`:123-176` `load()` 一次读所有层并同时产出 snapshot / layers / diagnostics（缺文件推空层、坏层推空层并记诊断、合并先出现胜出）；`:183-207` 每项目根懒加载、`snapshot` / `layers` 共享同一 memoise、`invalidate()` 清缓存；`:459-475` 合并后折叠 modelGroup；`src/catalog/lazy-load.ts:37-60` 并发共享在途、失败不缓存、调用方 signal 不污染共享加载；`src/control/core.ts:196-199` 注释确认合并列表与 `registryLayers` 来自同一 memoised load。
- **wire / 路由现状**：`src/dsh/host/wire.ts:59-72` `CONTROL_BASE_PATH = '/agent-atelier'` 与 8 条 `CONTROL_ROUTE_PATHS`（state / compose / chain / plan / commit / registry / invalidate / prompt-preview）；`:98-107` `ROUTES` 方法表（state 是唯一 GET，其余 POST）；`:135-182` 分发器、`readOnly` 目前硬编码 `route.name === 'state'`（`:142`），非只读路由一律要求 marker + JSON content-type + 请求体（`:143-155`）；`:217-223` `handleState` 读 cwd 查询参数后调 `control.snapshot`；`:365-385` cwd 查询与软回退规则；`src/dsh/host/ui-host.ts:58-85` `applyUiHost` 遍历 `CONTROL_ROUTE_PATHS` 注册 exact 路由并声明 auth，`:89-121` `handleControlRequest` 对 GET/HEAD 不读 body，`:118` `scanId` 每请求递增。
- **类型与浏览器接入现状**：`src/dsh/client/chunk-contracts.ts:33-34` 从 contract 与 control 入口 type-only import；`:205-208` `RegistryChainHandler` 返回 control 的 `AgentChainReport`；`:227-273` `RegistryViewProps` 目前只有 `t`、`snapshot: ControlSnapshot`、`focus` / `onFocusConsumed` / `onRequestFocus`、`onRegistryWrite` / `registryWriteBusy`、`onChainReport`、`onPreviewRequest`；`:278-282` `RegistryChunk` 同时导出 ModelRegistryView / PromptRegistryView；`:284-319` 说明 prompt-preview 类型为何由 contract 经 chunk-contracts type-only re-export。`scripts/checklist/matrix.mjs:19-35` `PUBLIC_ENTRIES`、`:38-49` `CLIENT_ENTRIES`、`:74-81` `CHUNK_ENTRIES`（含 control/index.ts、query.ts、model-entry.ts、client-errors.ts、diagnostic-text.ts、chunk-contracts.ts）；`:105` control 层可读 contract / yaml / catalog / resolve / providers；`:108-115` 三个 chunk 子层与 client / dsh 层；`:120-149` AST 区分 type-only。
- **页面 / 组件对快照的消费**：`src/client/features/page.tsx:407-439` 唯一回读实现 `reloadSnapshot`（invalidate 可选 → `client.snapshot`）；`:535-553` 把同一 `snapshot` 同时传给 models / prompts 两个 runtime 切片；`src/client/features/views.tsx:241-289` `ModelsView` / `PromptsView` 都向 `RegistryMount` 传 `snapshot`；`src/client/ui-react/registry-mount.tsx:53-89` 把 `snapshot` 与现有回调传给 chunk 视图。`src/client/chunks/registry/model-links.ts:155-210` 空态 / 层计数直接用快照遍历；`:244-282` `modelsRowsOf` 合并空间回退（project 无项目根→merged）、查询、全量行与选中解析；`:287-384` 展示词 / CSS 类 / 行标签辅助；`model-links.tsx:163-175` 视图内部再算一次 `modelsRowsOf` / 空态 / 计数，`:676` chunk 入口再算一次；`model-links.tsx:776-785` 分组开关在客户端读快照计划；`:792-809` 聚焦定位读快照。`model-detail.ts:101-162` `modelGroupFactsOf` 遍历快照模型，`:362-419` `addModelCheckOf` 读 `registryLayers`；`alias-detail.ts:264-314` 重映射选项遍历快照模型与 agent；`prompt-model.ts:75-115` 提示词卡片遍历快照；`registry-model.ts` 之外，`model-links.ts` / `model-detail.ts` / `alias-detail.ts` 都在消费旧行模型。
- **测试现状**：`test/registry-model.test.ts` 25 例左右覆盖行 / 层 / 池 / 组折叠 / fan-in / reach / 健康透传 / 查询 / 模块边界（`:614-631` 断言该文件无 React / host / node IO，运行期跨包只允许 `control/model-entry.ts`，type-only 只允许 `control/index.ts` 与 `chunk-contracts.ts`）；`test/registry-model-page.test.ts`（24 处引用 `evaluateRegistryQuery` / `buildRegistryRows` 等）、`test/registry-model-detail.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch3/4.test.ts`、`test/registry-chunk.test.ts` 都直接或间接依赖旧行构造；`test/host-wiring.test.ts:638-667` 按 `CONTROL_ROUTE_PATHS` 对齐注册集合与数量；`test/prompt-preview-route/wire.test.ts:170-195` 同集合断言；`test/plugin.test.ts:106-116` 断言 ui-host 行只挂常量长度的路由；`test/support/memory.ts:160-185` 用真实 `createControlCore` + 内存端口，返回 `{...core, snapshot 包装, files}`。
- **分类与排序断言现状**：`test/registry-model.test.ts:569-612` 覆盖唯一查询求值器（文本命中名称 / target / 路线 / path / 使用者 / 层原值、onlyIssues、排序轴 / 方向 / tie-break、层轴与层表同序、built-in 末位、不修改输入）；`:507-552` 覆盖 health 缺省 / 透传与语言座位不改变搜索命中；这些行为锚点迁移时应保留到新控制路由 seam，成为新服务端语义的验收依据（而不是继续断言客户端私有实现）。

### 3.3 工单 / 地图 `path:line` 漂移核验

| 工单 / 地图引用 | 2026-12-20 实测 | 结论 |
| --- | --- | --- |
| `registry-model.ts` 约 769 行；`buildAliasRows` 634、`buildModelRows` 663、`evaluateRegistryQuery` 752 | 文件 769 行；函数起点分别 634 / 663 / 752（`src/client/chunks/registry/registry-model.ts`） | 一致 |
| `registry-model.ts:1-19,116-219,327-437,524-699,703-769` | 各区间与当前代码吻合（头注释 / 类型 / 层关系 / 行构造 / 查询） | 一致 |
| `model-links.ts` 约 384 行；`:133-286,287-367` | 文件 384 行；133 起 FocusTarget、287 起展示词，但 `rowAriaLabel` 实际延续到 384，工单截在 367 | 尾部截断 / 漂移：真实展示词段为 287-384 |
| `model-links.tsx:101-135,646-830` | 101-135 一致；`ModelRegistryView` 起 646、闭合在 831（830 是末尾 JSX 的 `)`） | 基本一致，末行差 1 |
| `control/types.ts:190-219`；`contract/types.ts:156-250` | ControlSnapshot 190-219；ModelDeclaration 起 156、AliasRegistryLayerSnapshot 止 250 | 一致 |
| `wire.ts:63-107` | CONTROL_ROUTE_PATHS 63-72、ROUTES 98-107（当前无 registry-view） | 一致 |
| `chunk-contracts.ts:180-273`；`matrix.mjs:37-81` | 180-273 一致；CLIENT_ENTRIES 38-49、CHUNK_ENTRIES 74-81 | 一致 |
| `views.tsx:241-264`；`registry-mount.tsx:53-88` | ModelsView 241-264 一致；RegistryMount 53-89（函数闭合 89） | 基本一致，末行差 1 |
| `model-entry.ts:19`；地图 `catalog/alias-registry.ts:123-176,218-237,459-475`、`resolve/observations.ts:27-33,89-117` | isReadOnlyModelEntry 19；load / withBuiltInAlias / foldModelGroups 与阈值 / healthOf / withAvailability 区间均吻合 | 一致 |

## 4. 备选方案与权衡

### 4.1 DTO 放 control 公共面 vs 放 contract vs 放一处 chunk-contracts

- **control 公共面（推荐）**：规格 #176 已定；生产者 / 消费方都可达；复用 contract 的子类型且不新增跨域协议；代价是公开类型增多，需在 docs/reference/control.md 补条目与覆盖基线（且若未来引入独立非本包客户端需要类型，只能靠文档 / 后续导出策略，而不是 contract 的天然浏览器中立性）。
- **放 contract**：浏览器中立、prompt-preview 先例熟悉；但违反规格 #176「由 control 公共面导出唯一形状」的决定，只把仅 control 自用的行 / 查询形状抬成跨域冻结 DTO，会让 contract 变宽；prompt-preview 是因为 chunk 无法读 assembly 才不得不放 contract，这里不存在该矩阵障碍；否决。
- **只在 chunk-contracts 定义 / 重导出副本**：违反「禁止第二份形状镜像」，且控制服务端无法引用 UI 契约（会把 dsh/client 变成上游）；否决。

### 4.2 控制读面落在哪里：`ControlCore` 新方法 vs 独立端口 vs wire 自己调两个服务

- **扩展 `ControlCore` 增加一个读方法（推荐，具体命名随 #180 定）**：与既有 `snapshot` / `chainReport` 的「新增成员而非改旧成员」先例一致（`src/control/core.ts:89-138` 已从六成员扩到八成员）；`test/support/memory.ts` 用 `...core` 自动继承新方法；route 通过 `ControlDispatchInput.control` 调用，wire 不接触注册表 / 不写域规则；代价是 `test/plugin.test.ts:91-99` 的成员列表与 docs/reference/control.md 的 ControlCore 条目要同步。健康观测与 `now` 的传入方式以 #180 的宿主注入接缝为准（核心方法接收注入数据或 core 依赖读取），wire 不计算健康。
- **独立读面端口（像 preview 那样由 ui-host 构造）**：可以不改 ControlCore，wire 仍只调端口；但该端口是「模型关系投影」而非宿主预览那样的可选宿主能力（预览需要活 context / assemble，core 做不了；关系投影本来就是 core 读注册表的事实），新增端口会多一层转发与测试装配，且规格要求读投影归 control；不优先。
- **wire 直接用 snapshot 计算 / 在 wire 调两个 registry**：违反「wire 只校验信封、不实现域规则」与「关系规则只在服务端一份实现」；否决。

### 4.3 查询：服务端求值 vs 抽出浏览器安全求值入口与客户端共享

- **服务端求值（推荐）**：规格 #176 与地图验收明确要求；客户端不再重算查询，测试同一顺序即用户所见顺序；代价是每次筛选 / 排序变化多一次 HTTP 请求，需要 loading / abort / 错误态（迁移票处理）。
- **浏览器安全窄入口（类似 `query.ts` 给 agent 列表）**：可以把筛选响应复用本地，但会保留第二份求值入口，且只有客户端从原始快照算行才有意义；与「客户端不再遍历原始快照」方向冲突；不采用。保留 `evaluateAgentQuery` 现状不动，仅复用模式。

### 4.4 响应行：只返回过滤后 rows vs 同时返回全量行 / 加 selected 参数

- **只返回过滤后 `rows` + 全量计数（推荐，符合规格参数表）**：负载小、快照遍历为零；但当前页面在「选中行被过滤掉」时仍从全量行显示详情（`modelsRowsOf` 的 `allRows` / `selectedRow`，`model-links.ts:267-282`、`model-links.tsx:168-175`），切换后客户端需缓存上次看到的目标行或在筛选隐藏时改变交互。**这是客户端迁移必须显式处理的回归点**，建议优先用客户端缓存已见行 + 写后刷新时重取，保持既有「详情不随筛选消失」语义；若无法接受缓存过期，则需评估给路由加 `selected` 参数或沿用 `/state` 数据，但那属于规格变更，应先更新地图 / 工单。
- **返回全部行 + `matched` 标记 / 额外 `allRows`**：保住选中语义且客户端只需一次请求，但响应尺寸翻倍、过滤语义泄漏到客户端展示层；与「回答带已求值行」的轻量目标有张力；不推荐作为默认。

### 4.5 迁移：测试对拍 + 单次切换 vs 生产双读 / 影子比对

- **测试层对拍、分阶段切换（推荐）**：服务端先行期间旧客户端完全不改；用临时 parity test 或夹具断言服务端结果与旧实现一致；随后迁移票一次性切模型列表并删域规则，风险由测试 + 分阶段文档同步控制；代价是迁移票期间短暂保留旧推导（与地图「不再推导」措辞需澄清）。
- **生产双读（旧本地行继续展示，新路由异步获取后比对）**：可在线暴露差异，但双请求、双份健康 / 排序比较、客户端复杂度与构建体积增加；且在旧客户端不改的前提下无法自然收敛。否决常驻方案；如确需线上观测，限定 dev-only 日志并设删除日期。

### 4.6 缓存：无缓存每请求现算 vs 投影缓存

- **每请求现算（推荐）**：复用 registry 同代 memoised load，避免第二份失效规则；健康 / `now` 天然实时；成本用请求内索引优化控制。
- **按项目根缓存投影**：命中时省 CPU，但必须覆盖 write / invalidate / 台账变化 / `now` 变化 / provider 注册变化，否则读到过期健康或过期行；no-watcher 语义下极易静默撒谎；除非未来明确代际键与测试，否则不做。

### 4.7 健康：复用 resolve 公共 `withAvailability` vs 导出 `healthOf` vs 复制阈值

- **复用 resolve 公共面（推荐）**：服务端对同代 `models` 调一次 `withAvailability(snapshot, observations, now)`，用 resolve 导出的 `routeKey` 按路线建索引，再把结果映射到行 / 池；不复制阈值、不另写规则，符合「阈值与窗口唯一来源」。限制：公共入口目前不导出 `healthOf`，一次全量投影是现成的最小复用方式；若 #182 需要按条目粒度的特殊语义，再评估从 resolve 公共面增量导出纯函数（需同步 resolve 文档与覆盖），不要在 control 复制常量 / 判定。
- **在 control 复制 health 判定**：违反规格与 docs/resolve README 的唯一实现要求；否决。

### 4.8 `project` 空间无项目根：服务端回退 merged 还是返回可用性事实

- **返回请求空间 + `spaces.project=false` + 空计数，让客户端按既有规则决定回退 / 禁用（推荐）**：路由语义干净、空态可由事实推导、客户端迁移可显式保留当前 `modelsRowsOf` 的 project→merged 回退（`model-links.ts:267-282`）或选择显示不可用；需在迁移票明确行为。
- **服务端静默把 `space=project` 改为 merged 并在响应回显**：减少客户端逻辑，但查询回答的「实际空间」与请求参数不一致，容易让独立客户端误以为请求成功且空间是 merged；需要额外 requested/effective 字段。除非规格另定，否则不推荐。无论选哪种，都应把选择写进地图 / 规格的「Not yet specified」或实现说明。

### 4.9 `chunk-contracts` 是否重导出 DTO

- **不重导出，chunk 直接 type-only control/index.ts（推荐）**：零重复形状、少一个公开入口；`chunk-contracts` 仅在 `RegistryViewProps` 新 prop 类型声明处引用 control 类型（现有模式）。
- **像 prompt-preview 那样在 chunk-contracts 重导出**：只有 chunk 读不到 control 时才需要；这里矩阵已经放行 control/index.ts，重导出会多一条同义入口并需文档解释；不必要。

## 5. 推荐方案

### 5.1 模块与依赖归属

- **新增内部纯 module**：建议 `src/control/registry-view.ts`（可再拆出供 #179 复用的关系核心，如 `src/control/relation-core.ts`；两者都在 control 层内，不新增公共入口 / 不新增包 exports / 不新增 Cordis 服务）。职责：
  - 关系与行派生：从同代 `agents` / 合并 `models` / `aliases` / `registryLayers`（及层诊断）纯计算出三空间 × 两类别行与关系机器事实，含层关系、池状态、选中 / 目标、availability / declared 值、组折叠与组成员事实、只读 / 问题谓词、aliases / fanIn / reach。直接读合并快照的赢家与原始层声明，**不调用 catalog 的读取 / 合并**，不复制阈值；复用 `isReadOnlyModelEntry` 判定只读（`src/control/model-entry.ts:19-21`）。
  - 查询求值与空态事实：服务端唯一 `evaluateRegistryQuery` / 新命名求值器（先过滤后排序、稳定 tie、haystack 含层机器词）、计数与可用性 / 层弃用标志聚合。
  - 健康：只消费 resolve 公共入口（`withAvailability` / `routeKey`）与注入的观测 / `now`，不读时钟、不写回 `available`、不重排；观测面不可用时显式标志并省略 health。
- **`ControlCore` 增加只读方法**（例如 `registryView(query, options)`；具体命名随实现 / #180 定）：解析 scope（复用 `src/control/core.ts:157-169` 的 `resolveScope` 规则），一次并行读取同代输入（建议抽出 snapshot 与投影共用的输入读取 helper，避开 `snapshot()` 的 assemblies 投影），调用纯 module 返回 DTO。wire 只校验请求并调用该方法；ui-host 照旧按 `CONTROL_ROUTE_PATHS` 注册，健康观测的宿主注入按 #180 的方案接进控制依赖或调用选项。
- **依赖方向**：`control` 继续只依赖 contract / yaml / catalog / resolve / providers（矩阵 `src/control/` 行不变）；纯投影 module 最多依赖 contract 类型、control 内 `model-entry.ts`、`resolve/index.ts`；不 import dsh / client / node fs / Cordis；不新增跨层入口。`relation-core` 数据进数据出，便于单元测试与 #179 复用；地图 #178 要求的测试主 seam 仍走控制核心 + wire（见 §7）。
- **不新增运行时窄子入口**：`CHUNK_ENTRIES`、`matrix.mjs` 无需为新 DTO 改动；浏览器只做 type-only 引用。若将来客户端迁移需要调用新路由，加的是 `ControlClient` 能力 / handler prop，不是从 chunk 直接 import 服务端实现。

### 5.2 DTO 契约建议

**类型去留（唯一来源归 control）**

| 类别 | 符号 / 内容 | 处理 |
| --- | --- | --- |
| 进入 control DTO 并公开（type-only via control/index.ts） | `RegistrySpace`、`RegistryKind`、`RegistryListQuery`（或含 space/kind 的 `RegistryViewQuery`）、`LayerRef`、`LayerRelationKind`、`LayerRelation`、`AliasPoolState`、`AliasPoolEntry`、`ReachAgent`、`RegistryRowBase`、`AliasRow`、`ModelRow`、`RegistryRow`、模型分组事实类型、请求 / 响应 / 计数 / 可用性类型 | 从 client `registry-model.ts` 搬到 control 唯一定义；字段名尽量与现有行事实保持一致，降低迁移摩擦；不在 contract 另定义 |
| 复用 contract 已有类型（不再造别名） | `ModelDefinition`、`AliasDefinition`、`ModelDeclaration`、`AliasDeclaration`、`AliasRegistryLayerSnapshot`、`AliasRegistrySource`、`AliasRegistryLayerSource`、`RouteHealth`、`ChainObservations` | DTO 字段直接引用；删除 `RegistryModelDefinition` / `RegistryAliasDefinition` / `RegistryHealth` 等第二份镜像 |
| 服务端内部规则（不公开函数） | 行构造、关系派生、查询求值、haystack / 比较器、聚合计数与可用性、`SOURCE_RANK`、池 / fan-in / reach、`remapImpact` 等 | 放内部 module；不导出到 control/index.ts；测试走路由 seam；#179 如需复用走 control 层内 import |
| 留在客户端（迁移票后） | `registryLayerLabel`、`layerRelationLabel`、`healthLabel`、`spaceLabel`、`spaceTitle`、`kindNoun`、`sourceTagClass`、`relationTagClass`、`aliasTargetLabel`、`rowRoute`、`rowRefCount`、`rowRefLabel`、`rowIssueTags`、`rowPathLabel`、`rowAriaLabel` 等展示 / 翻译助手；聚焦 / 选择 / 空态推导 / 查询参数序列化等 UI 状态辅助 | 纯展示与界面状态留客户端；它们可消费 DTO 字段，但不得再内置关系 / 查询域规则；空态助手改写为读计数与可用性事实 |
| 待迁移后删除 | 客户端 `buildAliasRows` / `buildModelRows` / `buildRegistryRows` / `evaluateRegistryQuery` / `declaredAvailableOf` / `layerSourceOf` / 本地 `SOURCE_RANK` / `agentsUsingAlias` / `registryHealth` 镜像 / `routes` 计算副本等 | 服务端实现落地后旧实现暂存到客户端迁移票；迁移票删净并更新测试 |

**查询请求形状（建议）**

| 字段 | 来源 / 语义 | 校验 |
| --- | --- | --- |
| `cwd`（HTTP 查询串） | 与 `/state` 相同软边界；`ControlCore` 的 options 接收已归一化值，`resolveScope` 解析实际 scope | GET 重复 `cwd` 400；非字符串不是 GET 场景；空 / 超长 / NUL / 非绝对退 `null`（ADR-0007） |
| `space` | 必填 `merged` / `project` / `user` | 缺失或非法值 400 `invalid-request` |
| `kind` | 必填 `alias` / `model` | 缺失或非法值 400 `invalid-request` |
| `text` | 可选搜索文本；trim + lowercase 后按 haystack 子串匹配 | 类型字符串；长度上限建议沿用 wire 具名常量（待定，未在规格列出） |
| `onlyIssues` | 可选布尔，缺省 false；只留 `hasIssues` 行 | GET 查询串按显式词（建议 `true` / `false`）解析，非法值 400；不接受静默乱猜 |
| `sort` | 可选 `name` / `refs` / `layer`，缺省 `name` | 非法值 400 |
| `direction` | 可选 `asc` / `desc`，缺省 `asc` | 非法值 400 |

**响应形状（建议）**：顶层带 `cwd`（wire 回显）与 `scope`，以及：

| 区域 | 字段 / 语义 |
| --- | --- |
| 查询回显 | `space`、`kind`（必要时规范化后的 `sort` / `direction` / `onlyIssues`），便于客户端确认实际执行的查询 |
| `rows` | 仅请求空间 + 类别的已求值行（按查询过滤并排序）；每行保留现有机器事实：基座 `key`（`kind:space:name`）、`kind`、`space`、`name`、`source`、`path?`、`layer`（`kind` / `count` / `coveredBy?` / `covered?` / `takeover?`）、`readOnly`、`hasIssues`；别名行的 `declaration` / `effective`（用 contract 类型）、`targets`、`pool`（逐项 `index` / `name` / `state` / `model?` / `route?` / `available?` / `health?`）、`target?`、`selectedTarget?`、`available?`、`health?`、`users`、`fanIn`、`dangling`、`disabled`；模型行的 `declaration` / `provider` / `model` / `route` / `effectiveRoute` / `effective` / `available` / `declaredAvailable` / `group` / `groupFolded` / `synthesized` / `sysPrompt?` / `aliases` / `fanIn` / `reach`（`agent` + `via`）/ `health?`。字段去留可按规格用户故事 2-5 精简，但不得丢现有行事实；`declaration` 在 merged 行的语义应明确写出（当前实现传入生效条目，见 §3.2） |
| `counts` | `total`（过滤前请求 space/kind 的行数）、`visible`（过滤后行数 = `rows.length`）、以及三空间 × 两类别计数（`merged` / `project` / `user` 各 `models` / `aliases`），支撑页脚与 `filtered` / `registry-empty` 判定 |
| `availability` | `spaces`: 各空间可用性（至少 `project` 由 `scope.projectRoot !== null` 决定，另两空间恒 true）；`layers`: 每层是否出现 / 声明计数 / `dropped` 标志与弃用诊断机器键（来自 `aliasDiagnostics` 的 `unparseable-registry` / `invalid-registry`）；`health`: `available` 布尔（观测面是否可用） |
| `groups`（建议，模型类别） | 以组名为键的分组事实：`name`、`available`、`triggers`、`opaque`、`members`（成员名 / route / `declaredAvailable` / 生效 `available` / 声明与生效层 / `readOnly` / `editable` / `trigger`）；按需按响应级去重，避免每行重复；别名类别可缺省或空 |
| `health` 语义 | 仅当 `availability.health.available` 为 true 时行 / 池的 `health` 才可出现，值用 contract `RouteHealth`；为 false 时字段缺席且客户端读作「未判定」。`available` 配置轴仍在行上独立表达，`health` 不写回、不重排、不丢行；观测面 / 空台账 / disabled 的精确边界以 #182 结论为准 |

- **不返回**：任何译文（`t` 输出）、展示词 / 文案、颜色 / CSS 类、`emptyReason` 枚举、选择 / 聚焦 / 草稿 / 展开状态、键盘 / UI 状态。源值保持机器词（`project-dsh` / `user-dsh` / `built-in`、`selected` / `not-reached` 等）；层关系的 `kind` 等闭集原样保留。
- **兼容与命名**：字段尽量沿用现有 `registry-model` 命名，避免迁移时改 UI；但对现有含混处（merged 行 `declaration`、`RegistryHealth` 复制 union）在 DTO 文档 / 注释中明确并最好在服务端类型上去掉不必要的镜像。若实现期希望把 `space` / `kind` 与 `RegistryListQuery` 分开命名，应在 Reference 中说明新名字与旧客户端类型的对应关系；禁止保留两套同名不同形的控制类型。

### 5.3 查询与空态语义（实现建议）

- **求值顺序**：先按 `text`（trim + lowercase 后非空才过滤）做 haystack 子串匹配 → 再按 `onlyIssues === true` 过滤 `hasIssues` → 再排序；返回新数组，不修改输入行。
- **haystack**：沿用当前字段集（`src/client/chunks/registry/registry-model.ts:707-735`）：别名名、声明 targets、选中目标路线与模型名、path、users、`source` 机器词、fanIn 别名；模型名、声明路线与生效路线、path、aliases、fanIn、reach 的 agent 与 via、`source` 机器词。**层标签用层源机器词（`project-dsh` / `user-dsh` / `built-in`），不用译文**，保证切换客户端语言不改变命中集合（有测试 `test/registry-model.test.ts:545-551` 与注释 :713-718 锚定）。
- **排序**：`name` 按名称 `localeCompare('zh-CN')`；`refs` 按引用数（别名 = `users.length`，模型 = `aliases.length`）差；`layer` 按服务端内部层 rank（`project-dsh` < `user-dsh` < `built-in`，= 当前 `SOURCE_RANK` 语义；不要保留客户端副本，也不需要因此改 contract 的 `AGENT_SOURCE_RANK`）；`direction` 只作用于主轴（`desc` 时主轴反向），**并列始终先 name 升序再 key 升序**（`zh-CN`），与当前实现一致；排序稳定且不修改输入。
- **层轴顺序来源**：当前客户端本地常量 `SOURCE_RANK` 是唯一实现（`registry-model.ts:319-323`），测试同时断言 snapshot 层表顺序（`test/registry-model.test.ts:598-603`）。迁移到服务端内部后保留该排序语义，并用测试钉住；不因为迁到服务端就改用客户端的展示顺序。
- **空态**：服务端只给 §2.2 / §5.2 的计数与可用性事实；客户端空态推导保持现有五种原因的语义，必要时加上「层已弃用」的展示分支。服务端不返回 `emptyReason` 或译文。
- **错误**：缺失必填 `space` / `kind`、非法枚举 / 布尔、重复查询参数、GET 的坏 `cwd` 重复 → 400 `invalid-request`；cwd 值本身坏退 `null` 不失败（与 `/state` 一致）；内部异常走一律 500 `internal`，abort 走 499 `aborted`。新路由是 GET，**不要求 mutation marker 与 JSON content-type / body**；分发器当前的 `readOnly` 硬编码只认 `state`（`wire.ts:142`），实现时应改为显式 GET / 只读路由集合或方法判定，不能误把 POST `prompt-preview` 也免围栏。

### 5.4 兼容迁移步骤

1. **澄清范围 / 票**：在地图 #178 决策措辞中区分「服务端唯一实现」与「客户端迁移票删除 chunk 推导」；补建或关联客户端迁移票（与 #179/#186/#177 的依赖写清）。服务端实现不修改 registry chunk 的推导逻辑，旧 `/state` 与旧 UI 行为完全不变。
2. **服务端投影（本图 / #178 实施）**：新增 control 内部关系核心 + 投影 / 查询 module；扩展 `ControlCore` 读方法与同代输入读取 helper（避开 assemblies）；DTO 类型经 `src/control/index.ts` type-only 导出；接入健康观测（依 #180）与 `health.available` 标志；在 `wire.ts` 增加 `GET /agent-atelier/registry-view`（路径清单、方法表、分发分支、GET 只读围栏、查询校验、400 / 200 响应，含 `cwd` / `scope` 回显），ui-host 路由清单自动覆盖；不新增 Cordis 服务、不新增运行时跨包入口、不改矩阵层行。
3. **服务端测试与临时对拍**：主 seam 用真实内存 control core + wire 断言三空间两类别行 / 关系 / 查询 / 健康 / 作用域 / 只读无写入 / `/state` 不变；把原 `test/registry-model.test.ts` 的行为锚点搬到该 seam（行字段、层关系、池、组折叠、fan-in / reach、查询 / tie-break、health 缺省 / 透传、语言不影响搜索）；测试中不复制阈值公式（阈值归 resolve 既有测试），可加临时 parity 测试与旧客户端构造器做夹具对拍，客户端迁移后删除。
4. **文档 / 基线同步（服务端阶段）**：更新 docs/control README、src/control/AGENTS.md、dsh README / src/dsh/AGENTS.md、docs/README（若新概念 / 子入口变化）、`docs/reference/control.md`（ControlCore、ControlSnapshot 的说明与新 DTO 条目）、`docs/reference/dsh.md`（路由清单与方法 / 只读说明、ControlClient 若加能力）、GLOSSARY 新词（模型关系投影）与 control README 概念地图、Learn models（若加概念入口）；更新相关守卫基线（见 §5.5）。
5. **客户端迁移票（后续）**：`chunk-contracts` 加性扩展 `RegistryViewProps`（如 `onRegistryView` handler / 数据 props，type-only 引用 control DTO）；客户端 adapter（HTTP / memory）新增调用（可先走可选能力交叉类型，见 §8）；chunk 保留查询 UI 状态，通过可中止请求获取 DTO；模型列表改消费 DTO 的行 / 计数 / 可用性 / 组事实，去掉对 `snapshot` 的列表遍历；处理过滤隐藏选中行的详情缓存与写后回读（`reloadSnapshot` 后重取投影）；聚焦路由与空态改读 DTO；`model-links.tsx` / `model-detail.ts` / `alias-detail.ts` 的域规则改读 DTO 事实或等待 #177 / #179；删除 `registry-model.ts` 的域规则与类型镜像，只保留展示辅助与 UI 状态辅助；提示词页与详情表单的 `snapshot` 依赖等 #179 / #186 / #177 后清理。
6. **测试迁移**：`test/registry-model.test.ts` 的域行为断言搬到控制面路由 seam；保留 / 改写展示助手、焦点、选择、空态、i18n 测试；`test/registry-model-page.test.ts`、`test/registry-model-detail.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch3/4.test.ts`、`test/registry-chunk.test.ts` 中依赖 `buildRegistryRows` / `evaluateRegistryQuery` / `ControlSnapshot` 的夹具与断言改为 DTO 夹具或 HTTP handler 结果（通过控制核心夹具构造，避免临时手写第二份行构造器）；更新 `test/plugin.test.ts` 的 control 成员断言、`test/host-wiring.test.ts` 与路由测试的集合断言；新增 seam 测试防形状镜像 / 运行期 import 回流。

### 5.5 公共路由、矩阵、chunk-contracts、文档 / GLOSSARY / 基线变更清单

**服务端阶段（#178 / 本图实现应同步）**

| 面 | 文件 / 入口 | 应做的改动 |
| --- | --- | --- |
| 公共路由 | `src/dsh/host/wire.ts`（`CONTROL_ROUTE_PATHS`、`ROUTES`、`RouteName`、dispatcher、只读围栏、查询校验、文件头路由注释）、`src/dsh/host/ui-host.ts`（经清单循环注册；若健康观测接线需要则按 #180 调整依赖） | 加入 `${CONTROL_BASE_PATH}/registry-view` 为 GET；缺失 / 非法必填参数 400 `invalid-request`；cwd 同 `/state`；成功 `{ cwd, ... }`；GET 不走 mutation marker；不改变已有 8 条路由方法 / 行为 |
| 控制公共面 | `src/control/index.ts`、新 `src/control/registry-view.ts`（及可选 `relation-core.ts`）、`src/control/core.ts`、`src/control/types.ts` | 唯一 DTO 类型定义与 type-only 导出；新增只读方法与会读依赖；不导出内部规则；不新增运行时窄入口；`ControlCore` 成员表变化同步测试 / 文档 |
| 解析 / 目录 / 契约 | `src/resolve/index.ts`（默认不改；如需新增健康纯函数导出则按 Reference/覆盖更新）、`src/contract/*`（默认不改，复用既有类型）、`src/catalog/*`（不改） | 不复制阈值、不重跑合并、不增 contract 镜像；若新增公开导出需补 docs/reference 与基线 |
| 矩阵 / 守卫 | `scripts/checklist/matrix.mjs`（默认不改；CHUNK_ENTRIES / PUBLIC_ENTRIES 已覆盖 control/index.ts）、`scripts/checklist/self-test.mjs`（如改矩阵则同步）、`scripts/checklist/coverage-matrix.mjs`（只读报告，不阻断） | 新逻辑留在 control 层内即无越层；不新增子入口 / 外部依赖；若错误地新增运行时窄入口才需改矩阵与 self-test（不推荐） |
| chunk 契约 | `src/dsh/client/chunk-contracts.ts`（服务端阶段不改；客户端迁移票才加 prop / handler 类型） | 服务端阶段保持 `RegistryViewProps` 不变，避免旧 chunk 契约提前漂移；不在 chunk-contracts 定义或重导出 DTO 副本 |
| 文档 | `docs/control/README.md`（职责 / 概念地图 / 公共入口）、`src/control/AGENTS.md`（关键符号 / 依赖 / 测试 seam）、`docs/dsh/README.md`、`src/dsh/AGENTS.md`（路由与只读语义）、`docs/README.md`（变更记录 / 若新概念或子入口）、`docs/learn/models.md`（若新增概念入口与链接）、`docs/reference/control.md`（ControlCore 方法表、ControlSnapshot 相关说明、DTO 公共导出条目）、`docs/reference/dsh.md`（`dispatchControlRequest` 路由清单 / 只读 / 响应表、`CONTROL_ROUTE_PATHS` 条目、`createHttpControlClient` 若加方法）、`docs/reference/client.md`（仅客户端迁移阶段涉及 registry-model 条目） | 只写契约摘要与指针，不复制签名 / 不写 `path:line`；新增公共导出若落入 Tier A/B 必须补 Reference 条目并绑定（`doc-coverage`） |
| GLOSSARY / 概念 | `GLOSSARY.md`、`docs/control/README.md` 的 `## 概念地图` | 按规格 #176「术语」建议新增「模型关系投影」（`_Owner_: control`）并同步控制概念地图；不要与「来源 / 层」混淆；概念指标基线随 C/K/H/S 重写（只报表不阻断但需同提交） |
| 基线 / 守卫命令 | `scripts/checklist/doc-urls-baseline.json`（新页面 / heading 锚点加入）、`doc-link` / `doc-index` / `doc-sections` / `doc-examples` / `doc-crosslinks` / `doc-coverage` 基线（按实际新增条目 / 链接 / 导出计数变化）、`concept-metrics-baseline.json`（若 GLOSSARY / 概念地图变）、`doc-domains`（无新域则不变） | 按 `docs/README.md`「守卫与基线更新 SOP」逐份用 `node scripts/check.mjs --write-<guard>-baseline` 生成并审阅 diff；不手改 JSON；带日期 research / archive 不参与链接 / 锚点守卫 |
| 测试 | 新增 `test/control-registry-view.test.ts`（或测试目录下的路由 / 核心 seam 文件）、wire 路由集合 / 校验测试；更新 `test/plugin.test.ts` 的 control 成员断言；保留并迁移旧行为测试 | 见 §7；不新开 DOM 测试做服务端语义断言 |

**客户端迁移阶段（后续票，与 #179 / #186 / #177 协调）**

| 面 | 文件 / 入口 | 应做的改动 |
| --- | --- | --- |
| chunk 契约 | `src/dsh/client/chunk-contracts.ts` | `RegistryViewProps` 加性新增投影 handler / 响应 props（type-only 引用 control DTO）；保留 `snapshot` 直到 prompts 与详情 / 写表单都迁移完；不重导出 DTO、不造镜像；注释说明新 prop 的可缺省语义（旧 shell / chunk 测试） |
| 客户端控制端口 | `src/control/client.ts`、`src/control/http-client.ts`、`src/control/preview.ts` 模式参考、`src/control/index.ts` | 若 UI 经 `ControlClient` 调新路由，评估按现有「交叉类型可选能力」模式（`PreviewCapableControlClient` 先例，`src/control/preview.ts:1-17`）或新端口成员；两个 adapter、契约测试、docs/reference/control.md 同步；HTTP GET 查询串与 `cwd` 透传、错误 / abort 语义与现有方法一致 |
| 客户端 chunk | `src/client/chunks/registry/registry-model.ts`（删域规则 / 保留展示辅助）、`model-links.ts` / `model-links.tsx`、`model-detail.ts`、`alias-detail.ts`、`prompts.tsx` / `prompt-model.ts`（等 #179）、`prompt-preview-model.ts` 等 | 模型列表查询 / 行 / 计数 / 可用性 / 组事实消费 DTO；选中详情缓存与写后重取；空态改事实推导；展示助手保留并类型改为 DTO；删除 `buildAliasRows` / `buildModelRows` / `buildRegistryRows` / `evaluateRegistryQuery` / `declaredAvailableOf` / `layerSourceOf` / `SOURCE_RANK` / 本地类型别名镜像；prompts 页仍走快照直到继承投影接上；不得在客户端再造行 / 查询规则 |
| 主壳 | `src/client/features/page.tsx`、`src/client/features/views.tsx`、`src/client/ui-react/registry-mount.tsx` | 页面把新 handler 接到单一 `ControlClient`；可中止请求与 loading / error 态；写后 `reloadSnapshot` 之外刷新投影；models / prompts runtime 切片分离；传 props 时按需保留 `snapshot` |
| 文档 / 基线 | `docs/reference/client.md`（`buildRegistryRows` / `ModelRow` / `RegistrySpace` 等条目迁移或退役）、`docs/reference/control.md`、`docs/dsh.md`、`docs/client/README.md`、`src/client/AGENTS.md`、`docs/reference/tsx.md` 中引用旧文件路径的示例、`scripts/checklist/doc-coverage.mjs` `ENTRY_ALLOWLIST`（移除已删内部条目豁免并迁移到 control 条目）、`doc-urls-baseline.json`（旧锚点离开清单需在 `aliases` 声明父页 / 新锚点；新锚点入清单）、doc-link / doc-examples / doc-crosslinks / doc-index 等基线 | 迁移路径引用、类型条目与测试指针；符号条目移页 / 改名遵守 URL 守卫（离开页面 / 锚点先补 `redirects` / `aliases` 再重写基线）；不要靠放宽扫描过关 |
| 测试 / i18n | 更新 `test/registry-model*.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch3/4.test.ts`、`test/registry-chunk.test.ts`、`test/chunk-primitives.test.tsx` 的夹具与断言；`test/control-client.test.ts` 若加 adapter 方法；`src/client/locales/*` 若新增空态 / 文案键则同步 i18n 基线 | 域行为测试走新控制路由 seam；展示 / i18n / 选择 / 焦点测试保留并改 DTO 夹具；不复制服务端规则做客户端单测 |

## 6. 风险

1. **范围措辞冲突**：地图「浏览器 chunk 不再推导（后续客户端迁移另票）」与 Out of scope「删除 chunk 推导不在本图」可能让实现者误删客户端逻辑或漏做服务端唯一实现。缓解：先在 #178 决策写清本图只落服务端、客户端迁移票再删旧推导（§2.3 / §9）。
2. **形状漂移 / 第二份镜像**：DTO 与旧客户端类型、`chunk-contracts`、contract 子类型之间出现副本；`RegistryHealth`、`RegistrySource`、`RegistrySpace` 等容易被顺手重定义。缓解：服务端唯一来源 + 复用 contract 类型 + seam 测试静态断言（只能有一个 union / 不能出现阈值常量 / chunk 只 type-only 引用）+ 删除旧实现而非长期并存。
3. **查询行为回归**：`zh-CN` 比较在 Node 与旧浏览器可能不同、haystack 字段漏掉 / 多出层机器词或 reach、方向只作用于主轴、tie-break 顺序、refCount 定义、只搜层原值不搜译文——任何偏差都会让迁移后的列表顺序或筛选项与用户预期不同。缓解：用当前 `test/registry-model.test.ts:545-612` 的行为锚点转为路由 seam 断言；固定 Node ICU 环境；对 parity 测试夹具覆盖边界（同名不同层、built-in、synthesized、空池、停用池、多别名 fan-in / reach）。
4. **健康撒谎 / 轴混用**：无观测面时误把缺省当 `active`；把 `available:false` 误写回配置；没有 `now` 时误判限流窗口；`routeKey` 用 `/` 拼接在 provider / model 含斜杠时碰撞；跨条目共享路线健康不一致。缓解：复用 resolve `withAvailability` 与 `routeKey`，显式 `health.available` 标志，保留 `available` 与 `health` 两轴，注入 `now`，不写回 / 不重排；阈值 / 窗口测试留在 resolve；与 #180 / #182 对齐。
5. **选中详情与筛选的交互**：旧 `modelsRowsOf` 在行被过滤后仍用全量行展示详情；新路由按规格只返回过滤结果且没有 `selected` 参数。迁移后若直接删除全量行，会出现「筛选隐去选中行后详情消失 / 变为首行」的回归；或为了补详情又加回快照遍历。缓解：迁移票明确保留「详情不随筛选消失」的策略（缓存已见行 + 写后刷新 / 或在规格评审后扩展参数），在迁移前用 UI 测试锚定。
6. **写后回读与多请求竞态**：现有写通道成功后仅刷新 `/state` 快照（`page.tsx:407-439`、`registry-writer`）；迁移到投影后需要同步刷新当前查询的投影，且切换 space / kind / text 时旧请求可能晚到覆盖新结果。缓解：迁移票使用可中止请求 + 请求序号 / 最新响应胜出；写成功后重新请求投影；与 #177 变更集写回协调。
7. **层事实的精度风险**：当前 `registryLayers` 对缺失文件、损坏整层、空层都只给空声明 +（损坏时）诊断，无法直接区分「文件不存在」与「存在但为空」；`project` 空间无项目根时层可能根本不在快照里。DTO 的 `present` / `dropped` 必须按现有事实定义（诊断匹配 path + code），不要凭空推断文件存在；否则空态文案会撒谎。缓解：只暴露可证明的机器事实 + 诊断码；测试覆盖缺层、整层弃用、空层、无项目根。
8. **性能 / 负载**：每请求现算 fan-in / reach 若无索引会随注册表规模放大；行同时带 `effective` / 声明 / fanIn / reach / 组事实可能使响应体变大；无分页 / 流式（规格 Out of scope）。缓解：请求内建索引、只返回请求 space/kind、按组事实响应级去重；不对投影做隐式缓存；压测大注册表再决定是否需要规格变更。
9. **路由只读围栏 / 校验错误**：当前 `readOnly = route.name === 'state'` 硬编码；新增 GET 路由若只往 ROUTES 加方法而漏改围栏，请求会被要求 marker / body（客户端 GET 失败）；反之若粗放地按「非 mutation」免围栏，可能破坏 `prompt-preview` 的 POST 围栏预期。缓解：显式 GET / 只读路由集合，补 wire 测试断言 `GET registry-view` 无 marker / 无 body 可用、非法参数 400、POST / 其他方法 405；保留 prompt-preview marker 测试。
10. **文档 / 守卫连锁失败**：新增公共导出会触发 `doc-coverage` Tier A/B 缺条目，新增 GLOSSARY 词条触发概念指标漂移与概念地图覆盖检查，客户端迁移删除 / 移动 `docs/reference/client.md` 条目会触发 doc-urls 锚点离开清单（需 `aliases`）、doc-coverage 白名单失效（需移除豁免）、doc-links / examples / crosslinks 断链或示例路径失效（`docs/reference/tsx.md` 引用旧 `registry-model.ts` 路径仍需存在或更新）。缓解：按 §5.5 清单逐阶段先写文档再按 SOP 重写基线，不在代码与文档间留半成品。

## 7. 测试办法 / seam

- **主 seam**：按规格 #176「Testing Decisions」与地图 #178，沿用控制面真实核心 + HTTP wire 的接缝，用内存文件端口 / 注册表夹具 / 注入健康观测与 `now` 驱动；不新开 DOM 测试做服务端投影语义断言。具体工具：`test/support/memory.ts` 的 `createInMemoryControlCore`（真实 `createControlCore` + 真实扫描 / 合并 / 写算法）、`test/support/control-fixture.ts` 的夹具、`dispatchControlRequest` / `applyUiHost`（或 `handleControlRequest`）走路由；需要直接测 wire 分发时参照 `test/host-wiring.test.ts` 与 `test/prompt-preview-route/wire.test.ts` 的写法；client 迁移后的组件测试继续用现有 `test/support/views.tsx` / `RegistryMount` 纯 props 夹具，测试 DTO 可通过控制夹具生成，避免另写行构造器。
- **服务端验收用例（建议新增 `test/control-registry-view.test.ts` 或同级 seam 文件）**：
  - 三空间（merged / project / user）× 两类别（alias / model）的行：稳定 key、source / path、层关系 shadows / covers / covered / none 及 takeover / covered / coveredBy、只读与问题谓词、池各状态（unknown-model / disabled / selected / not-reached 顺序）、target / selectedTarget / available / declaredAvailable / group / groupFolded / synthesized、aliases / fanIn / reach（按路线、排除 built-in）、users；验证不重跑层合并（用工作区覆盖用户层的夹具，行关联按合并生效面、层空间仍展示 raw 声明）。
  - 查询：text 命中名称 / target / 路线 / path / 使用者 / 层源机器词 / fan-in 等、不因语言座位变化、onlyIssues 的两种 hasIssues 公式、sort 三轴 × direction、过滤先于排序、tie-break（name 再 key）、不修改输入、无效 / 缺失参数 400、重复参数 / 布尔解析。
  - 空态与可用性：`filtered` / `space-unavailable` / `layer-missing` / `layer-empty` / `registry-empty` 对应事实；无项目根时 project 空间标志与计数；缺层 / 空层 / 整层弃用（损坏 registry.yaml）的 `present` / `dropped` 与诊断码事实；全空间计数。
  - 健康：观测面未挂载 / 不可读时行无 `health` 且 `health.available=false`；观测存在时注入 `now` 验证 active / degraded / disabled、阈值关闭 / 窗口外、disabled 优先（不复制阈值测试，仅验证接线与 DTO 字段映射）；验证 `available` 配置不被写回、行顺序 / 数量不变、同路线多条目共享健康。
  - 作用域与只读：显式 cwd、子目录向上找根、坏 / 缺失 / 非绝对 / 超长 cwd 回退 user-global 且响应回显 `cwd` 与 `scope`；`GET registry-view` 不要求 marker / 无 body 可调用，`POST` / 其他方法 405；投影调用前后文件系统无写入、快照 / 状态无变化；既有 `/state` 响应形状与行为不受影响（回归断言语义）。
  - 生成 / 公开：不调用 / 不依赖 assemblies 投影（可断言注入的 assembly 服务不被调用或结果不出现）；/state 与投影同代关联事实一致（同一夹具下 `/state` 的合并列表与投影行一致）。
- **静态接缝守卫（建议）**：仿照 `test/prompt-preview-seam.test.ts`，加一个测试检查：DTO 类型只在 control 唯一定义（`chunk-contracts` / client 没有第二份同名形状或 union 镜像）；client chunk 对 control 的引用是 type-only、运行期只走既有浏览器安全窄子入口（或迁移后只走允许面）；control 投影 module 不 import catalog 合并函数 / 不定义阈值常量 / 不 import dsh / client；如新增 ControlCore 成员则 `test/plugin.test.ts` 成员断言同步。现有矩阵检查也继续守门。
- **旧测试迁移**：`test/registry-model.test.ts` 的域行为断言语义迁移到控制路由 seam（不必保留对私有 `buildAliasRows` / `evaluateRegistryQuery` 的直接 import）；展示词 / 语言座位 / 焦点 / 选择 / 空态 / 行标签测试保留在客户端并对 DTO 夹具断言（`registryLayerLabel` / `layerRelationLabel` / `healthLabel` 等仍支持译者座位与字面量键约束）；`test/registry-model-page.test.ts`、`test/registry-model-detail.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch3/4.test.ts`、`test/registry-chunk.test.ts` 中的 `buildRegistryRows` / `evaluateRegistryQuery` 调用改为控制夹具产出的 DTO 或迁移后的客户端展示／选择辅助；`test/host-wiring.test.ts` / `test/plugin.test.ts` / `test/prompt-preview-route/wire.test.ts` 的路由集合与数量断言随 `CONTROL_ROUTE_PATHS` 自动更新，但要手动检查硬编码 8 条 / 成员列表 / 只读假设的文本断言。
- **验证命令（实施期）**：按仓库约定以 `pnpm run check`（静态守卫 + `tsc --noEmit` + `vitest`）为权威；文档 / 基线变化按 SOP 用 `node scripts/check.mjs --write-<guard>-baseline` 重写并审阅 diff。本研究未改代码，因此未运行这些检查；LSP 诊断基线见 §10。

## 8. 未决问题与限制

1. **健康注入接缝与空观测语义**（依赖 #180 / #182）：观测未挂载、读取失败、已挂载但无记录、`available:false` 的 disabled、未注入 `now` 的限流窗口各自如何反映到 `health.available` 与行 `health`；读取失败是降级为 unavailable + warn 还是 500；同路线多条目如何归属；这些直接决定 DTO 字段是否设为可选 / 必填，需在实施前冻结（本记录只建议「无可用观测面 ⇒ 省略行 health + 显式标志」）。
2. **规格未定的实现细节**：`text` 查询参数最大长度、unknown 查询参数忽略还是 400、`onlyIssues` 在 URL 中的合法拼写（`true` / `false` 与是否接受 `1` / `0`）、重复 `space` / `kind` 等参数的处理、空 `text` 与纯空白语义（当前 trim 后为空即不过滤）、响应 `query` 回显字段是否包含默认值——建议在实现票中统一成 wire 具名常量 / 测试锚点；本研究未擅自发明为规格。
3. **过滤隐藏选中行的详情策略**：按规格查询参数无 `selected`，若严格只返回过滤行，需要客户端缓存已见行或改变交互；若要服务端按 `selected` 返回详情 / 返回全量行，必须先更新规格与地图（不要在实现里静默加未声明参数）。
4. **`project` 空间无项目根时的路由行为**：规格只规定必填 `space` 与 ADR-0007 的 cwd 软边界，没有明确写明服务端是否应回退 merged；建议默认返回请求空间 + 可用性事实，并在客户端迁移票保留现有 project→merged 回退（需决策记录 / 工单确认，见 §4.8）。
5. **客户端迁移的 API 形态与 `ControlClient` 冻结面**：当前 `ControlClient` 是冻结的适配器契约，可选能力用交叉类型（`PreviewCapableControlClient`）而非改接口（`src/control/preview.ts:1-17`）；新增 registry-view 读取能力是扩 `ControlClient` 还是交叉类型 / 新端口、是否与 #177 变更集同时改控制客户端、项目 `package.json` 是否应对外导出类型（当前 `exports` 仅 main / core / assembly / summon / providers/fs / client，无 control 类型子路径；独立客户端目前只能靠 wire 文档）——尚未定。
6. **DTO 字段命名与既有含混点**：`declaration` 在 merged 行实际是生效条目（`registry-model.ts:646-648`、`:674-677`），`RegistryHealth` 与 contract `RouteHealth` 重复，`RegistryModelDefinition` 等别名的去留、`groups` 放响应级还是行内、计数结构的具体命名、是否把 `sysPrompt` 继续带在模型行（#179 继承投影也提供）——需要在实现票与 Reference 中一次定清，避免旧客户端与新 DTO 双名并存。
7. **无缓存 / 性能目标缺失**：地图要求研究缓存取舍但未给注册表规模或延迟目标；请求内索引方案成本低，建议先实现并测量；若未来要求缓存或分页，属于规格扩展，不在本轮隐式加。
8. **工单写回限制**：工单 #181 的输出要求「用评论回写本票」，并被委派为只能写本研究文件、不得编辑 GitHub issue；因此未回写评论，需由 lead 决定是否转贴 / 汇总。
9. **未运行的验证**：本研究为只读分析，没有运行 `pnpm run check` / tests；代码行为结论基于文档与源码静态核对及已有测试文本，不宣称当前全绿。

## 9. 与地图决策 / 既定规格的张力与建议

- **地图 #178「浏览器 chunk 不再推导（后续客户端迁移另票）」与 Out of scope**：建议不推翻「关系规则只在服务端一份实现」和「客户端迁移另票」，但要把决策措辞拆成两条：① 本图只新增服务端唯一实现与只读路由；② 在客户端迁移票完成前，旧 chunk 保留现有本地推导作为过渡，不得新增规则副本 / 不导出浏览器安全关系求值入口；③ 客户端迁移票删除旧推导、更新测试与文档。最好为该迁移新建明确票（或挂到 #178 后续），避免实现者误以为本图要同时删 `registry-model.ts` 而破坏旧 UI。
- **规格 #176「`/state` 保留」**：本记录的所有建议均以不改 `ControlSnapshot` 与既有路由行为为前提；新 DTO 是增量读面。若实现发现必须改 `ControlSnapshot`（例如为了层弃用 / 健康可用性标志），应优先把新事实放新路由响应，不要改 `/state` 既有字段语义。
- **规格 #176「DTO 类型由 control 公共面导出」** 与 docs/contract 的「跨域形状进 contract」原则在本次不冲突：浏览器消费 control 投影是单域生产 + 客户端 type-only 消费；若后续要求真正独立的第三方 TS 客户端直接从包入口 import DTO 类型，需要另立 ADR / 导出策略，而不是现在把这些 DTO 搬进 contract。
- **客户端迁移范围超出 #181 研究**：建议把「客户端关系列表迁到 DTO」「提示词页迁到继承投影」「删除 registry-model 域规则」拆成有序票，并显式列出彼此依赖：关系投影读面（本图）→ 客户端关系列表消费 DTO（依赖 CSV / 写面过渡决定）→ #179 继承投影 + #186 客户端消费 → #177 统一变更集；不要在一张票里同时改服务端契约、客户端 chunk、chunk-contracts 与写面而失去回归边界。

## 10. LSP 使用记录与限制

- **使用的 LSP 工具与查询**（均为会话提供的只读 `dsh-lsp-actions` 工具）：
  - `lsp_symbols` 文件大纲：`src/client/chunks/registry/registry-model.ts`（返回 316 项、`truncated=true`）、`src/client/chunks/registry/model-links.ts`（145 项、截断）、`src/client/chunks/registry/model-links.tsx`（324 项、截断）、`src/control/query.ts`（16 项、完整）、`src/control/model-entry.ts`（1 项、完整）、`src/control/core.ts`（149 项、截断）、`src/dsh/host/wire.ts`（361 项、截断）、`src/dsh/host/ui-host.ts`（完整）、`src/dsh/client/chunk-contracts.ts`（61 项）。
  - `lsp_symbols` 按名查询：`evaluateRegistryQuery`（仅 `src/client/chunks/registry/registry-model.ts:752`）、`RegistryViewProps`（`src/dsh/client/chunk-contracts.ts:227`；另命中 `src/client/features/views.tsx` 的 `RegistryBaseViewProps`）、`withAvailability`（`src/resolve/observations.ts:110` 与 `src/resolve/index.ts:8`）、`healthOf`（`src/resolve/observations.ts:89` 与客户端 `registry-model.ts:441` 的本地同名辅助、`alias-detail.ts` 的 `poolHealthOf`）、`CONTROL_ROUTE_PATHS`（`src/dsh/host/wire.ts:63` 与 `src/dsh/host/index.ts:32`）、`RegistrySpace`（`registry-model.ts:38`）、`ControlSnapshot`（`src/control/types.ts:190`、`src/control/index.ts:66`、`src/index.ts:45`）、`evaluateAgentQuery`（`src/control/query.ts:23`、`control/index.ts:57`、`src/index.ts:14`）。
  - `lsp_diagnostics` 基线：对 `src/client/chunks/registry/registry-model.ts`、`src/client/chunks/registry/model-links.tsx`、`src/dsh/client/chunk-contracts.ts`、`src/control/types.ts`、`src/dsh/host/wire.ts` 查询，均返回 `total=0`，但 `source` 为 `cache`（复用先前批次，按规则不得当作「干净」确认）；本次未改代码，未做修改后诊断对比，权威验证未运行（见 §8）。
- **有 LSP 支持的结论**：关键文件符号存在性 / 位置（`evaluateRegistryQuery` 在 registry-model.ts:752、`RegistryViewProps` 在 chunk-contracts:227、`withAvailability` 在 resolve observations:110 与 index:8、`CONTROL_ROUTE_PATHS` 在 wire:63、`ControlSnapshot` 定义在 control/types:190 等）、`evaluateAgentQuery` 的位置、文件大纲中的函数 / 类型边界，给本报告的路径与符号核对提供了第一层定位。
- **LSP 限制与降级**：
  - `.mjs` 无 LSP server：对 `scripts/checklist/matrix.mjs` 调 `lsp_symbols` 得到明确错误 `no LSP server is configured for files with the ".mjs" extension`，因此矩阵 / 守卫事实用 read / grep 核对（`scripts/checklist/matrix.mjs`、`doc-coverage.mjs` 等）；符合规则声明的降级。
  - Markdown（docs、GLOSSARY、ADR、harness-facts、Reference）无 LSP 覆盖：全部通过 read / grep 读取全文或按节选读；引用按文件路径 + 标题 / 行号核对，不表述为 LSP 语义结论。
  - 大文件大纲上限 / 截断：`registry-model.ts`（316 项）、`model-links.tsx`、`control/core.ts`、`wire.ts` 等大纲 `truncated=true`，只能按需 read 具体行核对；文件末尾行号（如 `ModelRegistryView` 闭合 831、`rowAriaLabel` 384）由 read 确认。
  - 纯 barrel / 重导出：`src/control/index.ts` 与 `src/dsh/client/chunk-contracts.ts` 的 re-export 不能仅靠大纲判定（chunk-contracts 大纲只显示 61 项、未完整列出所有 type-only re-export）；已直接 read 文件确认 `export type` 列表与 import。
  - 本会话只有五个只读 LSP 工具（`lsp_symbols` / `lsp_diagnostics` / `lsp_completion` / `lsp_signature` / `lsp_inlay_hints`），没有 `lsp_references` / 重命名 / 格式化 / code-action；引用与影响面（如 `buildRegistryRows` 在多个测试中的消费点、`CONTROL_ROUTE_PATHS` 在测试 / docs 中的引用）用 grep / read 补足，原因在工具面限制而非漏用 LSP。
  - 未调用宿主 `node_modules` / `.vendor` LSP 查询：本票未做需要宿主发布声明的新事实判断；涉及宿主 wire / 路由的事实取自本仓源码与 docs/agents/harness-facts.md，不冒充 LSP 结论。
- **LSP 使用体验反馈**：`lsp_symbols` 按名查询对仓内 TS/TSX 定位准确、响应即时，尤其适合快速确认 `evaluateRegistryQuery`、`withAvailability`、`CONTROL_ROUTE_PATHS` 的唯一落点；不足是大型源文件（registry-model / model-links.tsx / core / wire）大纲常截断、barrel 的 type-only re-export 不完整、`.mjs` 与 Markdown 完全无覆盖，且只读工具面缺少 references / definition 类查询，跨文件影响核对仍需 grep / read 补足；`lsp_diagnostics` 返回 `cache` 的 0 条无法作为干净结论。

## 11. 限制补充

- 本记录引用的外部来源只有仓库自身的 GitHub issue（#176 / #178 / #181）与当前工作区源码 / 文档；未使用外部网页或其他仓库资料。
- 本研究结论中的模块名（`src/control/registry-view.ts`、可选 `relation-core.ts`）与 DTO 字段名是建议落点 / 命名，不是已存在代码或冻结签名；真正的接口与签名由实施票在 control 源码中落到控制公共面，并由 docs/reference 只写契约摘要与指针。
- 本文所有源码行号与工单漂移表为 2026-12-20 当日快照；后续改动请以源码 / LSP / `pnpm run check` 为准。
