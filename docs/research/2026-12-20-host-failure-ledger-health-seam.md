# 运行时失败台账到只读健康投影的宿主接缝（研究 #180）

> 日期：2026-12-20。冻结研究快照（docs/research/ 惯例：记录当时事实与推导，不随代码更新）。工单：https://github.com/Golandro/dsh-agent-atelier/issues/180 。所属地图：#178（服务端模型关系投影与健康读面，https://github.com/Golandro/dsh-agent-atelier/issues/178）；相邻研究票：#181（关系投影 DTO / 查询 / 客户端迁移）、#182（health / available / modelGroup 折叠语义）。本票只给宿主/控制接缝、生命周期与缺失状态语义、DTO 标志需求与测试办法；具体 DTO 字段命名归 #181，健康轴与配置轴的精确语义归 #182。

## 1. 范围与日期

- 问题：运行时失败台账（summon 行内的 FailureRecorder）如何安全地接到服务端只读关系投影与 /chain，并定义行缺席 / 重载 / HMR / 多行 / 无请求上下文时的读面行为。
- 方法：先按 docs/README.md 索引读 Learn / 域 README / Reference 条目 / 相关 ADR / 已有研究记录，再用 LSP 符号工具定位源码并逐条核对工单的 path:line 与结论。未修改任何代码或其它文档。
- 事实核对基准：当前工作树源码与文档（2026-12-20）；地图 #178 的 Decisions so far 以 gh issue view 178 读到的正文为准。

## 2. 直接回答

1. **推荐接缝：控制依赖注入的只读闭包，由宿主行内私有服务键做跨行交接媒介。** 在 ControlDependencies 增加一个可选的读时解析闭包（概念名如 resolveObservations，类型只需 contract 的 ChainObservations，不含 Cordis），由 applyCore 在构造 control core 时注入；闭包内部在调用时用 ctx.get(内部服务键) 读取 summon 行提供的只读观测面，返回同一时刻的 { observations, observedAt } 或 undefined（观测面未挂载）。这与 resolveSelectionPolicy / resolveAssembly / createPromptPreview(ctx) 的「读时解析、不依赖挂载顺序」既有模式同形，control 仍是纯域（不 import Cordis、不碰时钟）。
2. **不新增契约级只读 Cordis 服务。** 继续用「宿主内部服务键 + ctx.provide」的行间交接（先例：AGENT_LIVE_AGENTS_SERVICE、AGENT_SUMMON_HEALTH_SERVICE，都不进 src/contract/service-keys.ts），避免冻结新公共安装面；这与地图 #178 的「不新增 Cordis 运行时服务」一致，但需要在地图里把「不新增 Cordis 运行时服务」澄清为「不新增契约级 / 公共 Cordis 服务」，以免把既有内部 ctx.provide 先例误读成违反决策（见 §8）。
3. **不在 wire/ui-host 请求时组装观测。** wire 只应校验信封并调 control 公共面；把「读观测 + 取时刻 + 空台账省略 / 缺失状态判定」放到 wire，会让每个新消费入口重复一遍，正是导致同一时刻两接口结论不一致的来源。ui-host 已有的 preview 读面先例适合「需要宿主上下文的读面」，而观测读取可以收口在 control 的注入闭包。
4. **单所有者，不合并多来源。** 只有 summon 行提供该台账及只读面；读面取 ctx.get 解析到的那一个所有者，不合并多个 recorder。多个 summon 行并存属未支持配置（后挂载者覆盖同一键，读面看不到另一行记录）；生命周期与行同寿。
5. **生命周期语义**：行卸载 → 服务键与监听器一起撤下，读面 undefined（未挂载）；HMR 重载 → 新行重建空台账，旧观测消失，重载瞬间可能短暂未挂载；读面是行级而非请求/会话级，HTTP 读请求不需要任何 Agent 请求上下文。写侧「无请求上下文（session.requestContext() 取不到 route）」只是该失败不入账（不使读面缺席）。
6. **读时性与确定性**：每次投影调用（每次请求）读一次当前观测与时刻，同一回答所有路线共用同一个 observedAt；投影纯函数（withAvailability / resolveModelChain 全函数）；不把 health 存进 ControlSnapshot，/state 不变，响应只携带观测状态与投影时刻（新鲜度）；跨请求答案随台账/时间变化是刻意的读时性。
7. **与 /chain 的关系**：ChainReportOptions 已继承 ComposeSessionOptions 的 observations 与 now，chainReportFor 原样透传，只是 handleChain 现在不传。必须让 /chain 与关系投影走同一观测读面与同一解析规则（withAvailability / projectHealth），否则会出现「台账里有 degraded，但 /chain 候选没有 health、读作 active」的可见分歧。建议 /chain 在观测面 ready 时传当前观测与同一 now（空台账也传 { routes: [] } 以表达「已判定」），并在响应信封携带同样的观测状态标志；这需要地图/规格确认「既有读路由行为不变」的边界。
8. **可区分状态**：ready（观测面在位，已判定；含空台账与有观测）、unavailable（观测面未挂载）、error（服务在位但读取失败/形状漂移）必须能区分；health 逐行字段只在 ready 时出现。空台账时 active 是「已判定：无失败」，与未判定缺席不同（客户端当前把缺席渲染为「未判定」，把 active 渲染为健康），因此顶层状态标志是必需，不能只靠 health 缺席。available:false 先判 disabled 只在 ready 时由服务端投影体现；未挂载时 health 缺席（配置轴由 available 独立表达），不得把「没证据」写成 active 或 disabled。

## 3. 证据

### 3.1 现状与工单代码参照核验（含行号漂移）

- 现状「ControlSnapshot 没有健康字段」成立：src/control/types.ts:190-219 的 ControlSnapshot 成员为 agents / models / aliases / registryLayers / agentDiagnostics / aliasDiagnostics / findings / assemblies / scope（lsp_symbols(file_path=src/control/types.ts) 大纲核对；docs/reference/control.md 的 ControlSnapshot 条目表同列这些字段，无健康字段）。docs/reference/control.md:55 定义快照是某一刻的冻结读、刷新靠 invalidate。
- 现状「healthByRoute 无生产调用方」基本成立但需精确化：src/client/chunks/registry/registry-model.ts:45-55（RegistryHealth 镜像与 RegistryBuildOptions.healthByRoute，注释「缺省 = 未判定」）、:316、:332（RegistryContext 内部透传）、:441-443（healthOf(context, route) 查表）；src 内没有调用方传它（grep 仅这些定义/内部使用）；**测试有一处调用** test/registry-model.test.ts:518（传 healthByRoute），:528 传空对象。工单中的 442 对应 healthByRoute?.[route] 读取（发现：生产无调用方、测试有）。
- 现状「运行时失败台账是 summon 行内内存实例」成立：src/control/failures.ts:163-164 的 createFailureRecorder() 注释「every recorder is its own ledger, never shared」；src/dsh/host/summon.ts:238-240（clock / createFailureRecorder() / ctx.effect(() => mountFailureLedger(ctx, failures, { now: clock }))）；src/dsh/host/failures.ts:127 的 mountFailureLedger 精确命中（两腿 agent/request-error 与 llm/stream 定义见 :137-160；可注入的 now / warn 见 :112-118）。
- 现状「summon 调用 composeSession 前取观测并且空台账不传」成立，但**行号有约 1 行漂移**：工单写 src/dsh/host/summon.ts:375-385，实际 :374 是注释、:376 const observedAt = clock()、:377 failures.observations(observedAt)、:378-384 调 control.composeSession（:383 空台账不传 observations/now）。地图 #178 写的 :377-385 同样偏移 1 行（实际 :376-384）。231-248 范围成立（231 是 applySummon；248 是 const summonHealth = createSummonHealth()）。
- 其余工单参照全部命中：src/control/failures.ts:154-161（FailureRecorder 接口）、:238-270（observations(now) 与 reset）；src/control/session.ts:77-92（ComposeSessionOptions 的 observations?/now?，注释「every field is per call, never cached」）；src/control/resolve.ts:66、:109（observations 字段与 sessionChainContext 透传）；src/control/core.ts:273-307（resolveAgentChain，内部把 options.observations/options.now 传给 sessionChainContext）；src/resolve/observations.ts:27-33（DEGRADED_FAILURES / RATE_LIMIT_STREAK / RATE_LIMIT_WINDOW_MS）、:89-99（healthOf）、:110-117（withAvailability）；src/resolve/observations.ts:61-73（indexObservations 多行取最大值，失败计数不因重复行被掩盖）。
- 容易混淆的既有事实：AGENT_SUMMON_HEALTH_SERVICE / SummonHealth 不是运行时失败台账，而是工具掩码失败记录；docs/reference/dsh.md 的「AGENT_SUMMON_HEALTH_SERVICE」条目（行 617）明确「与运行期失败台账区分：本表只记掩码施加失败……不要混读」。实施时内部服务键命名应避开 agentSummonHealth（如 agentFailureObservations 一类）。

### 3.2 宿主先例：行内只读面 + 读时解析（本推荐方案的现成骨架）

- 现有两条同形先例都是从 summon 行 ctx.effect(() => ctx.provide(内部键, 表)) 提供，读面在调用时 ctx.get：
  - src/dsh/host/live-agents.ts:13-22：「它作为宿主内部服务提供……这个键只是本 bundle 两个宿主行之间的交接」；src/dsh/host/summon.ts:244-245 provide AGENT_LIVE_AGENTS_SERVICE。
  - src/dsh/host/summon-health.ts:19-27：「刻意不进 src/contract/service-keys.ts——契约层不该知道宿主 Agent 的存在」；src/dsh/host/summon.ts:248-249 provide AGENT_SUMMON_HEALTH_SERVICE。
- 读侧模式（src/dsh/host/prompt-preview.ts）：
  - :140-149 createPromptPreview(ctx) 注释「服务在调用时才从 context 读，所以这个工厂可以在 applyUiHost 里先建好、由后面的行补上服务，不需要挂载顺序」；:173-175 的测试夹具同形。
  - :156-166 ctx.get(AGENT_CONTROL_SERVICE) 缺席时降级而非抛 500；:182-191 活表缺席时返回静态档并逐项说明；:258-260 明确「账本缺席与『账本空』是两个事实」；:498-502 ledgerOf 返回 undefined 表示账本服务没挂载；:642-652 NO_LEDGER_SERVICE_NOTE 说「读不到账本，所以不判断」；:629-640 掩码健康表缺席时返回 undefined，「不能把『没记录』说成『没失败』——但也不能反过来说失败过，所以什么都不说」。:660-666 的 freshnessNote：只有装配时刻（assembledAt）与 scanId，无 mtime。
  - 先例来源：docs/research/2026-12-15-silent-degradation-inventory.md:139-141 记录清单第 11 项「把读不到账本呈现成本仓没注册节是主动撒谎」及修复（缺失走单独 notes，不硬塞进 missing 降级档）。
- 装配与可见性事实：
  - src/dsh/host/core.ts:25-30：「a provide inside one apply() is not visible to ctx.get() until the callback returns」；src/dsh/host/plugin.ts:47-53 同注解，且 all-in-one 的顺序是 core → assembly → summon → providers，role: ui-host 只走 applyUiHost。
  - cordis.patch.yml:13-34 是五行安装面（core / providers / assembly / summon / 裸包名 ui-host）；:4 记「HMR 把 bundle 的所有 row 当 required，任一 pending 即激活失败」；:8 记「两行不得同时 provide 同一个 key」（assembly 替换模式语境）。docs/agents/harness-facts.md「工具链与沙箱」段（:143-144）：注入未满足时 cordis 让插件静默挂起、ctx.get() 返回 undefined。harness-facts「bundle 安装 / 回退」:34 同样记 HMR 把全部行当 required。
  - src/dsh/host/core.ts:93、:97：resolveSelectionPolicy 与 resolveAssembly 都是读时解析闭包（注释「the assembly row may mount after this one, so the service is resolved per snapshot」）；docs/reference/control.md:73 将 resolveAssembly 列为扩展点「按读时解析」。
- 行级监听范围：docs/research/2026-11-09-07a-llm-stream-scope.md:78 记录「插件行的监听者没有 kScope 标签 ⇒ 收到所有 Agent 的 agent/request-error；若把记录器挂在某个 Agent 的 scope 下，则只收该 Agent 及其派生（这正是『每 Agent 一条台账』的可选实现方式）」。当前实现选择行级一张台账汇总该上下文所有 Agent（applySummon 的 ctx.on），不是每 Agent 台账；harness-facts「失败台账两条腿」:151 与「失败台账记录器 07b」:162 同记这一接线与「空 ledger 不传」。
- 接线原始决策：docs/research/2026-10-23-r2-load-control-failover.md:213-216（resolveModelChain 增两个可选字段、时间注入不读 Date.now()；withAvailability 重新投影）与 :294-295（「§3.3 的『投影快照等价』硬口径不成立……withAvailability 只承担展示投影，排序由显式 observations 入参承担」）。所以健康展示与池内重排都读同一 observations，不要用「先算好的 ProjectedModel 列表」代替台账注入；接缝返回原始 ChainObservations + now 是最稳的形状。

### 3.3 读时性、确定性与时钟

- docs/resolve/README.md「心智模型与不变量 · 解析语义」：health 两轴不混、不注入台账时引擎不写 health；「now 不注入时限流不判」。docs/reference/resolve.md 的「withAvailability」条目（:322-378）：投影是「一次性投影」、纯全函数、不丢行不重排、不改 available；扩展点明说「不要在别处重写一套 health 判定」。docs/reference/contract.md「ChainObservations」条目（:626-674）：两轴永不合并；引擎侧 observations === undefined 时候选不带 health 字段；阈值只属于 src/resolve/observations.ts。docs/learn/models.md 的「健康度」与折叠块：now 未注入时不判限流窗口。
- src/resolve/model-chain.ts:345-348 projectHealth：observations === undefined 返回空 Map（不写 health，报告保持 R2 前逐字段形状，见 :181-188 的 healthProp 注释与 :342-343）；有观测时用 withAvailability(snapshot, observations, now) 得到全部快照路线 → health 的映射。**推论**：即使空台账 { routes: [] }，因为有 observations，projectHealth 也会给出每个快照模型路线的 active/disabled，别名候选会在报告里带 health: active；而 observations: undefined 时候选无 health 字段。空台账与未观测在 /chain 的报告形状上可区分（前提是调用方确实把空台账传下去），但「结论」都是 active 语义。
- src/control/core.ts:53-86 ControlDependencies 已有读时注入闭包先例（resolveSelectionPolicy、resolveAssembly）；:172-210 createControlCore 的 snapshot() 现读现存字段，不含健康。
- 文档 docs/control/README.md「心智模型与不变量」：失败台账「不读时钟，observations(now) 用注入时刻」；docs/dsh/README.md：wire「只校验信封」；docs/resolve/README.md「依赖方向」：dsh/host 不直接 import resolve，经 control 会话面消费。docs/adr/0003：跨 bundle 能力一律做 Cordis 服务，「纯算法、sink、UI 内部 module 不 provide」；docs/adr/0004：Service 子类只在 dsh/host、core 纯对象；P1 现状矩阵严于 ADR：运行期 @deepseek-ai/cordis 全层禁止、dsh/host 仅 type-only。scripts/checklist/matrix.mjs:102-113：control 行 cordis: false、entries 无 dsh；dsh/host 行 cordis: true、entries 含 src/control/index.ts。
- 客户端已有「未判定」语义：src/client/chunks/registry/registry-model.ts:14 注释「当前 /state wire 不携带健康，缺省读作『未判定』」；:49 RegistryHealth = active / degraded / disabled；:257-268 healthLabel 缺省固定为「未判定」，「不是按 available 猜测」。:572、:629 行在 health 为 undefined 时省略字段，继承「未判定」。

### 3.4 与 /chain 的关系

- 路由与响应：src/dsh/host/wire.ts:63-72 的固定路由表共 8 条；:98-107 中只有 GET state 是只读，其余（含 chain）走 mutation 信封；:243-257 handleChain 只传 { cwd } 给 control.chainReport，没有 observations / now；响应是 { cwd, report, exhausted }。
- control 已支持：src/control/core.ts:129-137 的 chainReport 文档明说「what lets a settings view echo not-reached / skipped / health」；ChainReportOptions 继承 ComposeSessionOptions（src/control/session.ts:58-61,77-92）所以含 observations/now；chainReportFor（src/control/core.ts:327-335）把 options 原样交给 resolveAgentChain，报告来自与 composeSession 相同的引擎调用（src/control/session.ts:63-74「so the two can never disagree」）。
- 由此推出：只需在 /chain 的读取路径补上「当前观测 + 同一时刻」的输入，两个接口共享同一个 resolve 规则即可；/chain 若保持不传，则在台账有记录时与关系投影出现可见分歧（一个显示 degraded，另一个候选无 health、按 active 读）。docs/dsh/README.md 的「心智模型与不变量」与 docs/reference/dsh.md「dispatchControlRequest」条目录「只校验信封并调用 control 公共面或提示词预览读面；不在 wire 层重写领域规则」。
- 注意 summon 路径的现状：src/dsh/host/summon.ts:383 空台账时不传 observations（保持 pre-R2 报告形状）。这属于 summon 内部路径，不等于读面接口的语义；/chain 与关系投影若要让客户端区分「未观测」vs「已观测且空台账」，需要在响应层显式表达（见 §5.4），不能仅靠报告字段是否出现。

### 3.5 可区分状态与 DTO 标志（现状依据）

- 现「无观测面时健康缺席」在客户端表现为 health === undefined → 「未判定」（registry-model.ts:46-49, 257-268）；若把空台账经 withAvailability 投影，则非 disabled 条目全为 active（src/resolve/observations.ts:89-99,110-117），客户端会渲染为健康状态。因此必须有顶层（或响应级）标志区分「已判定」与「未判定」；仅靠逐行 health 是否在场，在「空台账」时不够（行在场且是 active）。
- disabled 先判规则：healthOf 第一行 if (!entry.available) return 'disabled'，且不查台账（src/resolve/observations.ts:75-99）；docs/resolve/README.md 与 docs/learn/models.md 的「健康度」折叠块同述。available 是合并后、已包含 foldModelGroups 折叠的值（#182 的背景；src/catalog/alias-registry.ts）。因此「available:false 先判 disabled」只在观测面 ready、服务端执行投影时成立；观测面未挂载时不得把配置轴结论伪装成健康结论（客户端可独立显示配置可用性，健康档为未判定）。
- 「读取失败」目前没有现成类型：withAvailability、healthOf、FailureRecorder.observations 都是全函数、不抛（src/resolve/observations.ts:101-117、src/control/failures.ts:150-152,238-261）。真正的读取失败只可能来自：服务形状漂移（ctx.get 得到非预期对象）、提供者实现抛错、防御性边界外异常。先例是 prompt-preview.ts 把「服务缺席」与「读取/观测失败」分开表述（:642-652 vs :629-640、需求清单第 11/12 项），以及 :660-666 只带 assembledAt + scanId 的新鲜度口径。
- 浏览器边界：docs/adr/0012、docs/client/README.md、docs/dsh/AGENTS.md 规定浏览器翼只经 control 公共入口 / 浏览器安全窄子入口与 type-only 宿主类型；scripts/checklist/matrix.mjs:105 的 control entries 含 src/resolve/index.ts、src/contract/index.ts（可复用 withAvailability、routeKey、ChainObservations 类型），但不含 dsh。若 DTO 定义在 control 公共面或 contract，浏览器只能 type-only 拿到（#181 会决定归属与引用入口）。

## 4. 三种宿主接缝的比较（备选方案与权衡）

| 维度 | A. 控制依赖注入的只读闭包（推荐） | B. 单独只读 Cordis 服务（契约级 key） | C. wire/ui-host 请求时组装并传入 |
| --- | --- | --- | --- |
| 形状 | ControlDependencies 增可选读时闭包；applyCore 注入；闭包内 ctx.get(内部键) 读 summon 行只读面，返回 {observations, observedAt} 或 undefined | 新公共 key（如 agentFailureObservations）由 summon 行 provide；需改 service-keys.ts、服务目录与 provider 面；control 因不能 import Cordis 仍须注入闭包或返回服务对象供 host 消费 | handleChain / 新 handleRegistryView 内每次请求 ctx.get 内部键（或 ui-host 构造的 reader）+ 取时刻，再传 observations/now 给 control |
| 耦合度 | 低：control 只多一个纯函数依赖（类型只用 contract 的 ChainObservations）；dsh/host 依赖 control 公共面；control 仍不认识 Cordis | 高：新增公共安装面并被文档/基线固定；键仍只是同 bundle 行间交接，第三方无消费者；control 仍需桥接层 | 低（control 签名不变），但健康语义知识从 control 移到 wire；ControlDispatchInput 需承载读面或预读数据 |
| 装配顺序 | 无要求：读时解析；core 行可在 summon 行之前挂载（现有 applyCore / resolveAssembly 同形）；行缺席时 undefined | 无本质优势：服务提供者仍是 summon 行，消费者仍需读时 ctx.get（inject 等必需服务未就绪会静默挂起，harness-facts 144） | 无要求：每次请求 ctx.get；但若沿用 preview 缺失→503 的做法会把「未判定」变成路由失败（不可取） |
| 测试替身 | createControlCore 直接注入假闭包；test/support/memory.ts:132-170 的 InMemoryControlOptions 加一项即可；无需 Context | 需要 Context + ctx.provide（test/host-prompt-preview.test.ts:116-165 先例）；测试 / 卸载生命周期要真 ctx；仍要验证 control 侧的闭包消费 | wire 测试构造假 control 与假 reader（dispatchControlRequest 已是可注入 input 的纯函数，test/host-wiring.test.ts:367 附近）；但要多写 handler 级用例 |
| 浏览器安全边界 | 闭包与宿主服务只存在服务端；DTO 类型（control/contract）type-only 给浏览器；不新增 chunk 运行期 import | 服务端服务，浏览器不可访问（无收益）；若把服务 key/接口提升进 contract 公共面，会扩大浏览器可见的跨域形状审计面 | 同 A：只有响应 JSON 过界；但 wire 的输入类型若携带宿主 reader，会污染 ControlDispatchInput（其目前已在 src/dsh/host/index.ts 公共导出） |
| 时钟归属 | 归台账所有者：只读面 read() 原子返回 {observations, observedAt}（与写侧 mountFailureLedger({now: clock}) 同一 clock） | 取决于接口：read(now) 把时钟放调用方，可能多时钟域；read() 才归所有者 | 容易在 ui-host 用 Date.now()，与 summon 行注入时钟不同域；要额外约定传 reader 而不是现取 now |
| 多行 / 卸载 | 取当前解析到的一个所有者；卸载后 undefined；不合并；不加缓存 | 同左；额外风险：公共 key 的覆盖行为会被外部消费者当作契约 | 同左，但每个 handler 各自实现缺失语义，易漂移 |
| 与 /chain 一致性 | 易：chainReportFor 与关系投影方法调用同一个内部读取 helper | 若 host 层注入同一 helper 也可易；否则难 | 可一致，但靠 wire 两处各自记得传；正是本票要防的分叉 |
| 文档 / 守卫成本 | 改 ControlDependencies 文档（docs/reference/control.md、control AGENTS）、DTO 文档；不新增服务 key 文档行 | 新增 contract 服务表行、GLOSSARY、coverage 基线、矩阵 self-test 等；与地图「不新增 Cordis 运行时服务」正面冲突 | 改 ControlDispatchInput 文档（dsh reference）、wire 行为说明；不改 control 依赖 |

## 5. 推荐方案

### 5.1 接缝形状（控制依赖注入的只读闭包 + 内部行键）

- **唯一所有者**：applySummon 的 FailureRecorder 保持唯一写侧与唯一台账；在同一个 ctx.effect 组里以内部服务键（不进 src/contract/service-keys.ts，命名避开 agentSummonHealth）provide 一个只读面。只读面只暴露一个方法：read(): { observations: ChainObservations; observedAt: number }（或等价形状，不暴露 record / reset 写方法，避免读面成为第二写者）。read() 用 summon 行现有的 clock 调 failures.observations(now) 并返回同一个 now；不缓存结果、不写回。
- **control 侧依赖**：ControlDependencies 新增可选闭包（如 resolveObservations?: () => { readonly observations: ChainObservations; readonly observedAt: number } 或 undefined）。语义严格：
  - 返回 undefined = 观测面未挂载（不是空台账、不是无失败）；
  - 返回对象 = 观测面 ready，observations.routes 可为空（空台账），observedAt 是本次投影唯一时刻；
  - 闭包自身（宿主侧实现）负责防御形状漂移与异常：放在 applyCore 的闭包内部 try/catch；可把「失败」用独立哨兵表达（如 { state: 'error', ... } 或第二返回值）而不要与 undefined 混同——若不想扩公共类型，至少 control 侧对闭包抛错/坏形状与 undefined 分开处理（见 §5.4），并在宿主侧 warn 一次。
  - 闭包必须在每次调用时求值，不得在 createControlCore 构造时调用。
- **注入位置**：src/dsh/host/core.ts 的 applyCore 构造 createControlCore(...) 时加该闭包；闭包实现形如「ctx.get(内部键) 取服务 → 形状校验 → 调 read()」。与 :93 / :97 两个读时解析闭包并列。因为 applyCore 早于 applySummon 挂载，闭包只能读时解析、不得捕获，注释要写明理由（src/dsh/host/core.ts:25-30 的「same tick 不可见」与 prompt-preview.ts:140-143 先例）。
- **消费位置**：control 内部增加一个共享 helper（闭包或函数），供关系投影读面（新方法，如 registryView，由 #181 定名）与 chainReportFor 共用：每次调用求值一次，显式入参 options.observations / options.now 优先（保持既有调用方与测试不受影响；summon 工具路径继续显式传它自己的读数）；否则用注入闭包。composeSession 不默认自动读观测（summon 已显式传；prompt-preview 等调用方保持原行为），除非单独裁决。/state 与 ControlSnapshot 不变。
- **DTO 归属**：按 #181 结论放 control 公共面或 contract；本票只要求形状里出现 ChainObservations 所需的纯数据类型与状态标志，不得出现 Cordis、Context、函数或服务对象。浏览器只 type-only 消费。

### 5.2 生命周期语义

| 情形 | 读面看到什么 | 依据 / 理由 |
| --- | --- | --- |
| summon 行挂载且正常 | ready；每次调用读当前 fold（无缓存） | 写侧双腿持续 record 进同一 recorder；observations(now) 是纯读 |
| summon 行缺席（未装 ./summon 行、被 patch 停用） | unavailable；逐行 health 缺席；路由仍成功 | ctx.get 无服务；与 prompt-preview 的「服务缺席降级」同形 |
| 行卸载（dispose / patch 移除） | unavailable；监听器与服务一起撤下 | mountFailureLedger 返回 disposer 经 ctx.effect 清理（src/dsh/host/failures.ts:156-159）；ctx.provide 同样挂 effect（summon.ts:245-249）；test/failures-wiring.test.ts:259 有卸载用例 |
| HMR 重载 | 重载间隙可能短暂 unavailable；新行挂载后 ready 且为空台账；旧记录消失 | 每次 applySummon 新建 createFailureRecorder()；地图决策「不持久化台账」；cordis.patch.yml:4 HMR 全行 required；不得缓存之前的健康结果来「平滑过渡」 |
| 多个 summon 行并存 | 只读当前 ctx.get 解析到的那个所有者；不合并；读面无法报告另一行 | 地图「不新增持久化 / 第二份台账」；建议在文档写明「单一台账所有者，重复提供属未支持配置」；地图的「不新增 Cordis 运行时服务」不应被用作禁止该行内 ctx.provide 的理由 |
| 会话/请求没有 Agent 请求上下文 | 读面不依赖请求上下文，照常 ready（HTTP 读请求即可）；写侧的不可归因失败（session.requestContext() 缺失/返回 undefined）不入账 ⇒ 该路线无记录 ⇒ 若 ready 则显示 active | src/dsh/host/failures.ts:170-184：成员缺席 warn 一次、返回 undefined 静默；harness-facts「失败台账两条腿」:151-153。**限制**：读面无法把「确实没失败」与「失败未能归因」区分开；不要因此伪造证据 |
| 多个 workspace / 多个 plugin 实例 | 每个 Cordis 行上下文各自解析；同一上下文内取一个所有者 | ctx.get 沿 scope 链上溯；harness-facts「工具链与沙箱」:145（ctx.root 已删、沿链上溯） |

### 5.3 缺失 / 空 / 失败 / 有观测的状态语义（接缝 → DTO）

| 观测面状态 | 顶层标志（建议语义） | 逐路线 health | 客户端读法 |
| --- | --- | --- | --- |
| 未挂载 | unavailable（无 at） | 缺席 | 「未判定」；不推断 active / disabled |
| 读取失败 / 形状漂移 | error（可带机器 code / 受控 message，无 at） | 缺席 | 「未判定」；运维可区分于未挂载；不使整个投影路由失败（除非投影本身也读不到） |
| 空台账（已挂载、0 条记录） | ready，带 observedAt | 每行在场：available:false → disabled（先判），其余 active | 「已判定：无失败」；不要把 active 当「未判定」 |
| 有观测 | ready，带 observedAt | 每行在场：按 healthOf 顺序 disabled / degraded / active | 与 /chain 同路线同结论；健康只表达运行时轴，不改 available |

- 「active 已判定」的语义来自 docs/learn/models.md 与 docs/reference/contract.md「ChainObservations」：无监督失败或已恢复，按声明顺序优先尝试。空台账时不产生 degraded，但 disabled 仍由配置轴（含 modelGroup 折叠后的 available:false）先判——这是 #182 的语义边界，接缝只需在 ready 时把投影交给同一个 withAvailability。
- 多模型条目 / 别名指向同一路线共享健康：由 routeKey（src/resolve/observations.ts:41-43，JSON 编码 [provider,model]）与 withAvailability 的按条目投影自然成立；关系投影按生效路线关联，不要自写健康规则（docs/reference/resolve.md「withAvailability」扩展点）。
- 只读面与写面的关系：FailureRecorder.reset 是写方法，不属本票（地图 Out of scope：健康重置写面）；读面不要暴露 reset。

### 5.4 DTO 标志要求（给 #181 的契约输入，不替它定名）

1. **可判别字段在响应层（或投影 DTO 顶层）**，如 healthObservation: { state: 'ready' | 'unavailable' | 'error'; at?: number; code?: string }（具体名字由 #181 定）：
   - state 三值必须能区分「未挂载」「读取失败」「已判定」；
   - at 只在 ready 时出现，代表本次投影唯一 now（单位与 RouteObservation.lastFailureAt 一致，epoch ms；或由最终 DTO 决定并写清换算）；不放进 ControlSnapshot；
   - error 不带栈或原始宿主错误文本，只带机器码与受控文案键（可翻译；遵循 diagnostic-text / ADR-0010 的键化思路）。
2. **逐行 health?: 'active' | 'degraded' | 'disabled' 仅在 ready 时存在**；未判定时省略字段（不要发明第四种 'unknown' 写进 RouteHealth，也不要填 active 或 disabled 占位）。客户端现有的 healthLabel 缺省已按「未判定」渲染（src/client/chunks/registry/registry-model.ts:257-268），但必须结合 state 才能把「空台账的 active」与「没有观测」区分开。
3. **health 与配置轴分开**：available（合并后、含组折叠）、declaredAvailable、groupFolded 的归属由 #182 定；未 ready 时客户端只能从配置轴显示「可用性（配置）」而不能把 disabled 当健康读；ready 时 disabled 由服务端按 available:false 先判给出。
4. **空台账 vs 有观测**：两者都 ready，逐行 health 字段都出现；若 UI 要展示「台账有 N 条记录 / 最近失败时刻」，在 ready 标志旁可选给 routeCount 或逐路线展示字段（lastFailureCode / lastFailureAt 等来自 RouteObservation，由 #182 决定是否外露）。不得用 health 缺席来表达空台账。
5. **/chain 的一致性标志**：若 /chain 也统一接观测，响应信封需要同样能判别 ready/unavailable/error（当前 {cwd, report, exhausted} 无此位）。至少满足：台账有记录时 /chain 候选的 health 与关系投影同一路线同一时刻一致；若 /chain 确定不接观测，则应在规格 / 地图写明「/chain 永远是未观测报告」，否则两接口会互相矛盾。
6. **新鲜度**：响应只带 observedAt（与现有 scanId、cwd 回显并列）；不提供持久历史、不提供客户端可传入的 now（时钟由宿主注入；若允许调用方传 now 会变成伪造健康）。prompt-preview 的 freshnessNote（src/dsh/host/prompt-preview.ts:660-666）是口径先例。

### 5.5 与 /chain 共享的实现要点

- 建议在 control 内部把「当前观测 + 同一时刻」的读取收成一个 helper；chainReportFor 与关系投影读面都用它。chainReport 对既有显式参数（options.observations / options.now）保持优先，现有测试与调用方不受影响。
- 只要观测面 ready，/chain 就应传 observations 与同一个 now（空台账传 { routes: [] } 或与关系投影同样的表达），这样：
  - 别名候选在报告里会带 health: active | degraded | disabled（src/resolve/model-chain.ts:181-188, 229, 342-348），与关系投影一致；
  - projectHealth / poolOrdered 与 withAvailability 共享同一规则与阈值（src/resolve/model-chain.ts:345-364、src/resolve/observations.ts:89-117），不存在第二套健康实现；
  - 关系投影不能通过「先调 withAvailability 得到列表再交给引擎」来代替台账注入（R2 研究的 §3.3 口径修正：docs/research/2026-10-23-r2-load-control-failover.md:294-295）。
- 若 /chain 与关系投影在同一 HTTP 请求中不存在（它们是两个路由），无法共享同一个 observedAt；一致性靠「同一读面、同一 now 注入规则、同一观测源」保证，而不靠跨请求缓存。不要为了「跨请求一致」缓存健康结果——那会违反读时性并引入过期结论（docs/reference/control.md:55 的快照冻结读语义同理）。

## 6. 风险

1. **/chain 行为扩展的规格冲突**：地图 #178 的既定验收含「/state 与既有路由行为不变」。让 /chain 在 summon 行存在时携带 health（及状态标志）是兼容性增字段，但严格说是既有路由输出变化。需在更新地图 / 新规格中明确：把 /chain 纳入健康一致化范围，或明确排除并接受两接口不同健康结论。建议前者，并由地图记一条决策。
2. **公共依赖签名变化**：ControlDependencies 在 src/control/index.ts 公共导出（grep 确认导出行），加可选字段会改公共类型文档（docs/reference/control.md、src/control/AGENTS.md）；实施时须同步 reference / 覆盖矩阵 / 文档守卫基线，且不要让它出现宿主类型。test/support/memory.ts 的 InMemoryControlOptions 也要能注入假值（测试 seam）。
3. **时钟域错误**：若读面在 control 或 wire 调 Date.now()，会与 mountFailureLedger({ now: clock }) 的注入时钟脱节（测试会偶尔在窗口边界失败、生产会与写入时刻不同源）。推荐 read() 原子返回 observedAt 由台账所有者产生；若只能由 control 传 now，必须注入同一 clock（并让 summon 的 SummonPluginConfig 可注入测试时钟或经内部服务提供 clock）。
4. **未判定被误报为 active / disabled**：最可能的事故是把 withAvailability(snapshot, undefined, now) 当「无观测」投影（它会给出 active/disabled），或把空台账当未挂载（都无 degraded）。必须用顶层状态标志 + 测试钉死四种状态。
5. **空台账在 /chain 与 registry-view 的形状不同**：summon 路径目前空台账不传（报告不带 health）；若 /chain 或 registry-view 传 {routes:[]}，报告里会出现 health: active。结论一致但形状不同；测试要钉住，并统一读面路径的「空台账」规则（建议：读面路径 ready 即传空 observations；summon 路径保持现状不动或另票统一）。
6. **多行并存 / 重复 provide**：ctx.provide 同 key 的覆盖行为由 Cordis 决定，读面无法看到另一行；若用户/第三方手工 patch 出第二个 summon 行，会出现只读其中一个的静默偏差。至少文档写明单所有者；是否在启动时检测并 warn 由后续票决定（Cordis 无公共服务目录枚举注册冲突，成本需评估）。
7. **形状漂移失明**：读面的 ctx.get 若拿到坏形状而静默当作「没有」，会重演 silent-degradation 清单第 14/15 项的失明事故。应在宿主闭包处 warn 一次并把状态标为 error；不要 swallow 到 unavailable。
8. **浏览器读取路径**：新 DTO 只能 type-only 引用；不要为了省事让 chunk 运行期 import control 的投影模块（src/control/index.ts barrel 会拉起服务端模块）。若 DTO 类型放 contract，浏览器引用自然安全；若放 control 公共面，类型可以 type-only 读 barrel，运行期值不可从 barrel 取。这是 #181 的迁移约束，本票要求接缝返回的只是纯数据。
9. **/registry-view 新路由的 wire 规范**：新路由需要进 CONTROL_ROUTE_PATHS、ROUTES、文档 reference/GLOSSARY、matrix self-test 与宿主 auth 声明；这是 #181 的实施面。本票提醒观测状态（unavailable/error）不应变成 503（prompt-preview 的「读面整体未挂载→503」先例不适用于「健康轴未知」）。
10. **available 组折叠与路线健康归属**：健康按 provider/model 路线共享、配置按条目；多条目同路线共享 degraded 时，某些条目可能因组折叠而 disabled（先判）。接缝传原始 ChainObservations + now 让服务端投影统一判，避免客户端二次推导（与 #182 对齐）。

## 7. 测试办法 / seam

- **control 单元（推荐通过注入闭包测试）**：
  - 扩展 test/support/memory.ts（InMemoryControlOptions 已有 selectionPolicy / assembly 读时闭包字段，:161-170）加假观测读取；直接 createControlCore 断言：
    - resolveObservations 返回 undefined ⇒ 顶层 unavailable、逐行 health 缺席；即便某条目 available:false 也不在 health 轴给 disabled（配置轴仍可读）。
    - 返回 { observations: {routes: []}, observedAt } ⇒ ready、每行 active/disabled（disabled 先判）、at 在场。
    - 返回含 failures: 2 的路线 ⇒ degraded；限流 streak=3 且窗口内 ⇒ degraded；窗口外靠注入的新 observedAt 翻转回 active（同一快照、不同 now 两答案，测试时钟注入有效）。
    - 同路线多个模型条目/多个别名共享同一个 health；被遮蔽层行按生效路线取健康（由 #181/#182 的投影语义定，测试同样钉住）。
    - 观测读取闭包每次调用被调用一次；同一次投影调用内所有行共用一个读取结果（用计数 spy + 不可变对象）。
    - 闭包抛错/返回畸形 ⇒ error 状态且逐行 health 缺席、响应其余部分正常；不把异常冒成 500。
  - 保证同输入同答案：固定 snapshot（内存 registry）、固定观测、固定 now，两次投影深等；不修改输入对象（冻结对象或深比较备份）。
- **/chain 一致性**：
  - 同一 control core、同一注入观测下，关系投影与 chainReport 对同一路线同一 observedAt 的 health 相等（含 disabled 先判与 degraded 池重排）。
  - 无观测面时既有 /chain 测试的 report 逐字段不变（保持无 health 字段的回归）；有观测时 report.candidates[].health 出现，空台账时出现 active/disabled（若采用空台账也传的规则）。
  - 若实现是 control 内部 helper：直接测 chainReport 的 options 显式优先于注入闭包（既有行为不变）；用 spy 确认显式传参时不调用闭包。
- **宿主接缝（真 Context）**：
  - 参照 test/summon.test.ts:329 的 ctx.get(AGENT_SUMMON_HEALTH_SERVICE) 模式，给新内部键写同形测试：applySummon 挂载后 ctx.get 可取、read() 返回空 routes + 数字 observedAt（或注入时钟下的固定值）；卸载行后 ctx.get 为 undefined（参考 test/failures-wiring.test.ts:259「lifts both listeners on dispose」）；重挂载后新行为空台账（旧记录消失）。
  - 通过 applyCore 的闭包验证读时解析：先建 core 再挂 summon 行（模拟 core 行先于 summon 行），投影从 unavailable 变为 ready；卸载回 unavailable；不需要顺序依赖。
  - 写侧不可归因：mountFailureLedger 的既有测试（test/failures-wiring.test.ts:127,138,155）已钉「不记录/ warn 一次/静默」；读面测试应断言读面仍 ready、该路线 active（无证据），并把此限制写入文档。
  - 两条腿真机合流后看到观测：参考 test/host-failures.test.ts（docs/agents/harness-facts.md「失败台账记录器 07b」:163）与 test/host-llm-events.test.ts；阈值判定用「两次终端 transient 失败」避开限流窗口，或注入可重复的时钟。若让真行测试可控时间，需要在测试夹具/内部服务提供者处注入 clock（见 §9）。
- **wire / 路由**：
  - test/host-wiring.test.ts 已用可注入的 dispatchControlRequest 输入驱动 route（:367 附近）；为新 registry-view 加：信封 / 查询校验（若 #181 定）、unavailable 仍 200 + 标志、观测 error 仍 200 + 标志、只读无 mutation、cwd 回显与 scanId；/chain 响应带同一状态标志（若统一）。
  - /state 回归：无 health 字段、字段集合不变。
- **客户端过渡**：test/registry-model.test.ts:518,528 的 healthByRoute 用例保留（旧构建器仍接受映射）；#181 的迁移测试接管新 DTO；healthLabel 缺省「未判定」的现有断言继续保证未判定呈现。
- **守卫**：pnpm run check（静态矩阵：control 无 cordis / 无 dsh import；新增 DTO 若进 reference 则同步 coverage 基线）；若新增文档页面/链接则按文档维护 SOP 更新基线。本票是研究记录，不参与守卫。

## 8. 对地图 #178 决策与规格的影响

- **未推翻**地图 Decisions so far 的实质决策：不持久化台账、不重跑层合并、健康只来自运行时台账、available 与 health 两轴分开、/state 与既有读路由保持兼容。本票推荐沿用既有行内 ctx.provide 私有键先例，不新增契约级服务 key。
- **建议明确写进地图 Decisions so far 的一条**：把「不新增 Cordis 运行时服务」澄清为「不新增契约级 / 公共 Cordis 服务；允许沿用宿主内部行间交接键（agentLiveAgents / agentSummonHealth 同类，不进 src/contract/service-keys.ts）给只读观测面」。否则按字面会与既有两个先例矛盾，或把推荐接缝误判为违反决策。
- **建议新增/更新的地图决策**（或新票）：
  1. 失败台账只读面走「summon 行内提供内部只读服务键 + 控制依赖注入读时闭包」；单所有者，不合并多行台账。
  2. /chain 纳入统一观测输入与健康一致性范围（在观测面 ready 时传当前观测与注入的同一 now，响应携带观测状态标志），并对既有「/state 与既有读路由行为不变」加注「/chain 的 health 字段为兼容性增字段」——这一步会轻微改写既定验收口径，需要地图决策确认（见 §9 未决）。
  3. 观测状态三值（ready/unavailable/error）与「空台账 active 是已判定」的 DTO 标志要求，作为 #181 DTO 契约的输入；#182 负责 disabled 先判与组折叠的精确归属。
- **建议由 #181 承接的 DTO 事项**：顶层观测状态字段名与归属、observedAt 单位、/chain 信封是否共享该字段、routeCount 是否需要；**#182**：配置轴字段与 health 字段在无观测面时的呈现边界、组折叠导致 available:false 时 ready 状态下的 disabled 先判。
- 本票不要求新建独立票；若地图决定不统一 /chain，则应新建一条说明 /chain 健康读面排除范围的决策记录（或规格注记），避免两接口语义漂移。

## 9. 未决问题与限制

- **/chain 是否算「既有读路由行为不变」**：地图原验收含「/state 与既有路由行为不变」。把健康观测接入 /chain 会增字段。需地图/规格裁决（建议接纳为兼容性增字段并记决策）。
- **DTO 标志字段的命名与归属**：#181 的范围（控制公共面 vs contract、chunk-contracts 是否重导出、浏览器 type-only 入口）。本票只给必需语义。
- **健康按条目 vs 路线、disabled 归属、组折叠**：#182 的范围；本票接缝返回原始观测 + now，不预设投影输出形状。
- **「读取失败」的准确定义与责任层**：目前 resolve/recorder 全函数不抛，真正失败只来自服务形状漂移或防御边界；检测放 applyCore 闭包还是 ui-host/control 尚无定论（建议宿主闭包，warn 一次 + error 状态）。错误码集合与文案键需与 #181 一起设计（键化遵循 ADR-0010 / diagnostic-text 先例）。
- **多 summon 行并存**：是否要启动时 warn/拒绝、或者接受「last provider wins」；Cordis 服务提供冲突的可观测性未核对（未读 Cordis 源码，属宿主 .vendor 范围外的声明事实），本票只建议文档声明单所有者。
- **真实行集成测试的时钟注入**：applySummon 内部 clock = () => Date.now() 不可由外部注入（SummonPluginConfig 无 clock 字段）；现有测试 seam 是 mountFailureLedger 的 FailureLedgerOptions.now 与替换内部服务提供者。若要端到端测「重挂载空台账 / 限流窗口翻转」，可能需要新增仅测试用时钟注入（改公共配置面需谨慎）或经由内部服务替身；未裁决。
- **空台账的 /chain 形状统一**：summon 路径空台账不传（保持 pre-R2 形状），读面路径若传空台账则会令候选带 health: active。是否统一（并接受 summon 报告形状变化）未裁决；本票建议读面路径统一、summon 路径看回归成本。
- **观测新鲜度/展示字段**：observedAt 是否需要随每行展示、是否外露 lastFailureAt / lastFailureCode（诊断包/顾问面板可能想要），由 #181/#182 决定。
- **未核验/未读范围**：未读 src/dsh/host/wire.ts 全部、src/control/index.ts 全量导出（仅 grep 关键导出）、src/dsh/host/assembly.ts、test/support/host.ts、Cordis 源码（服务覆盖与 HMR 行为依据文档/现有代码注释，未独立在宿主源码核对）；未运行 pnpm run check（本票不改代码、只读研究）。外部 web 来源未使用，全部证据为仓库内文档/源码/工单。

## 10. LSP 使用记录与限制

**用过的 LSP 工具**：lsp_symbols（按名查询与 file_path 文件大纲）；未用 lsp_diagnostics（只读研究、无代码改动，无基线可报）、未用 lsp_completion / lsp_signature / lsp_inlay_hints（不适用）。

- 按名查询：ControlSnapshot、FailureRecorder、createFailureRecorder、mountFailureLedger、chainReport、withAvailability、applySummon、ChainObservations、RegistryBuildOptions、healthByRoute、createSummonHealth、AGENT_SUMMON_HEALTH_SERVICE、AGENT_LIVE_AGENTS_SERVICE、createLiveAgents、SummonHealth、LiveAgents、RouteObservation、RouteHealth、ModelDefinition、projectHealth、poolOrdered、provide、lifecycle。
- 文件大纲：src/control/types.ts、src/control/failures.ts、src/control/core.ts、src/control/session.ts、src/control/resolve.ts、src/dsh/host/summon.ts、src/dsh/host/failures.ts、src/dsh/host/core.ts、src/dsh/host/plugin.ts、src/dsh/host/wire.ts、src/dsh/host/ui-host.ts、src/dsh/host/prompt-preview.ts、src/dsh/host/index.ts、src/dsh/host/summon-health.ts、src/resolve/observations.ts。
- **有 LSP 支持的结论**：ControlSnapshot 成员（src/control/types.ts:190 起，无 health 成员，lsp_symbols(file_path=src/control/types.ts) 大纲）；FailureRecorder 接口成员（src/control/failures.ts:154-161 大纲显示 observations(now)、record、reset 与 L238 的 observations 实现）；withAvailability / healthOf 存在与行号（src/resolve/observations.ts 大纲 L110 / L89）；createSummonHealth / AGENT_SUMMON_HEALTH_SERVICE / AGENT_LIVE_AGENTS_SERVICE 全面命中；RegistryBuildOptions.healthByRoute 命中 src/client/chunks/registry/registry-model.ts:52/54；projectHealth / poolOrdered 命中 src/resolve/model-chain.ts:345/357。
- **按名查询的 0 结果与索引限制（如实记录）**：FailureRecorder、createFailureRecorder、mountFailureLedger、withAvailability、applySummon、ChainObservations（首次查询）按名查询返回 0，但对应 file_path 大纲中符号存在（如 src/control/failures.ts 大纲的 createFailureRecorder L164、src/resolve/observations.ts 大纲的 withAvailability L110、src/dsh/host/summon.ts 大纲的 applySummon L231）——属于按名符号查询的漏报/索引限制，不据此判断符号不存在，均以文件大纲与源码核对。ControlSnapshot 按名查询只命中 .agents/worktrees/vite-client-build/src/control/types.ts:190（工作树副本），未返回主工作树结果；主工作树用 lsp_symbols(file_path=src/control/types.ts) 确认存在——索引包含旧 worktree 副本，产生歧义。chainReport 按名只找到 src/dsh/client/chunk-contracts.ts 的 AgentChainReport / onChainReport，未命中 src/control/core.ts 的成员方法 chainReport L137（成员查询限制，文件大纲可见）。
- **回退（无 LSP server / 不在覆盖范围）**：所有 Markdown 文档（docs/**、GLOSSARY.md、docs/research/*）、cordis.patch.yml、scripts/checklist/matrix.mjs（.mjs 无 server）与 test/** 的行号读取/检索用 read/grep 完成，不宣称为 LSP 结论；.vendor/node_modules 宿主声明未查（本票事实以项目文档/结构化镜像/已发布文档为准，不按 host 源码验证）；src/dsh/host/* 的 .ts 文件大纲可用（非官方声明范围）；docs/research/2026-12-15-silent-degradation-inventory.md 的行号由 grep 引用。
- **体验反馈**：lsp_symbols(file_path=…) 大纲对定位接口成员与行号很可靠；按名查询在同一仓库存在 .agents/worktrees/* 副本时优先命中副本，且对部分 interface / 函数名漏报（与大纲不一致），建议按当前 workspace 主树过滤或提供「主工作树优先」选项，避免误判。未启用写入类工具（本票只读）。

## 11. 引用来源

- 工单与地图：https://github.com/Golandro/dsh-agent-atelier/issues/180 、https://github.com/Golandro/dsh-agent-atelier/issues/178 ；相邻票：https://github.com/Golandro/dsh-agent-atelier/issues/181 、https://github.com/Golandro/dsh-agent-atelier/issues/182 。
- 文档索引与学习页：docs/README.md、docs/learn/models.md（失败台账 / 健康度）、docs/learn/host-and-panel.md（宿主插件行 / 控制路由）。
- 域文档：docs/control/README.md、docs/resolve/README.md、docs/contract/README.md、docs/dsh/README.md、docs/client/README.md、docs/catalog/README.md；src/control/AGENTS.md、src/dsh/AGENTS.md、src/client/AGENTS.md、src/contract/AGENTS.md、src/catalog/AGENTS.md。
- Reference 条目：docs/reference/control.md（ControlSnapshot）、docs/reference/resolve.md（withAvailability）、docs/reference/contract.md（ChainObservations）、docs/reference/dsh.md（applySummon / dispatchControlRequest / CONTROL_ROUTE_PATHS / AGENT_LIVE_AGENTS_SERVICE / AGENT_SUMMON_HEALTH_SERVICE）。
- ADR：docs/adr/0003-layered-core-seams.md、docs/adr/0004-runtime-cordis-service-base.md、docs/adr/0012-browser-wing-host-type-access.md。
- 研究记录：docs/research/2026-11-09-07a-llm-stream-scope.md（:78 行级/每 Agent 台账选择）、docs/research/2026-10-23-r2-load-control-failover.md（§3.2 / :213-216、:294-295）、docs/research/2026-12-15-silent-degradation-inventory.md（清单第 11 项、:139-141）。
- 宿主事实：docs/agents/harness-facts.md「bundle 安装 / 回退」:26-34、「工具链与沙箱」:143-146、「失败台账两条腿」:148-154、「失败台账记录器 07b」:156-163。
- 源码：src/control/types.ts、src/control/failures.ts、src/control/session.ts、src/control/resolve.ts、src/control/core.ts、src/resolve/observations.ts、src/resolve/model-chain.ts、src/contract/types.ts、src/dsh/host/summon.ts、src/dsh/host/failures.ts、src/dsh/host/core.ts、src/dsh/host/plugin.ts、src/dsh/host/wire.ts、src/dsh/host/ui-host.ts、src/dsh/host/prompt-preview.ts、src/dsh/host/live-agents.ts、src/dsh/host/summon-health.ts、src/dsh/host/index.ts、src/client/chunks/registry/registry-model.ts、cordis.patch.yml、scripts/checklist/matrix.mjs；测试：test/control-failures.test.ts、test/failures-wiring.test.ts、test/observations.test.ts、test/host-prompt-preview.test.ts、test/host-wiring.test.ts、test/host-failures.test.ts、test/summon.test.ts、test/registry-model.test.ts、test/support/memory.ts。
