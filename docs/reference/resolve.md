# Resolve 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 resolve 域的核心接口：按外置覆盖清单 Tier A → Tier B 顺序逐条展开，并补充模型链上下文与观测投影的常用符号；其余公共导出在文末速览。本域唯一公共入口是 `src/resolve/index.ts`，只 re-export `src/resolve/model-chain.ts` 与 `src/resolve/observations.ts` 两个模块；bundle 入口 `src/index.ts` 不 re-export 本域任何符号。条目写法见 [docs/README.md](../README.md) 的「reference 条目模板」；resolve 未建独立模块 AGENTS，开发向小节在 [resolve README](../resolve/README.md)。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。

> 权威顺序：类型与字段形状以 [src/contract/types.ts](../../src/contract/types.ts) 与 [src/resolve/model-chain.ts](../../src/resolve/model-chain.ts)、[src/resolve/observations.ts](../../src/resolve/observations.ts) 为准；领域布局与依赖矩阵见 [ADR-0008](../adr/0008-domain-package-layout.md)；双模与范围语义见 [ADR-0006](../adr/0006-compat-base-replacement-wide-subtype.md)、[ADR-0007](../adr/0007-workspace-scope-soft-fallback.md)；文档组织约定见 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)。

## resolveModelChain

### 1. 一句话职责

模型链解析引擎的唯一入口：把一份 agent 文档输入、一份别名 / 模型 registry 快照、可选选择策略与运行时台账，折成一条可启动子 Agent 的模型路由（`ChainResolutionSuccess`），或一个携带整条链的硬错误数据（`ChainResolutionFailure`）。它是纯全函数：确定性、永不 throw，不读文件、环境、时钟或宿主。

### 2. 定义 / 入口

- **定义**：`src/resolve/model-chain.ts`。
- **公共出口**：`src/resolve/index.ts`（值导出 `resolveModelChain`、`routeKeyOf`；类型导出 `ChainItemEffort`、`ChainResolutionContext`、`SupportedEfforts`）。
- **上下文与类型**：`ChainResolutionContext`（见本页同名条目）；其余输入 / 输出类型在 `src/contract/types.ts`（`ChainResolutionInput`、`ChainResolution`、`ChainResolutionReport`、`ChainCandidateReport`、`AliasChainStep`、`ChainSkipReason`、`EffortSource`、`RouteHealth`、`RouteObservation`、`ChainObservations`、`ModelSelectionPolicy`、`ModelRoute` 等）。
- **调用方**：`src/control/core.ts` 的 `resolveAgentChain` 组装上下文并调用（`composeSession` 与 `chainReport` 共用这一条路径）；`src/control/resolve.ts` 的 `projectItemEffort` 把快照的 `effort` 列投影成 `itemEffort`，`sessionChainContext` 合并调用者覆盖并组装上下文；`src/control/session-agent.ts` 的 `ChainExhaustedError` 承载失败结果；`src/dsh/host/prompt-preview.ts` 经 control 的链解析结果进入降级档 `chain-exhausted`。

### 3. 行为契约

**上下文输入**（`ChainResolutionContext`）：必填 `agent`（`ChainResolutionInput`：`agentName`、`body`、可选 `modelOrder` / `model` / `reasoningEffort` / `requiredTools` / `spawn`）与 `snapshot`（`AliasRegistrySnapshot`：`models` / `aliases`）；可选 `policy`（`ModelSelectionPolicy`）、`flavor`（`'spawn' | 'fork'`）、`itemEffort`（按 registry model entry 名索引）、`observations`（`ChainObservations`）、`now`（epoch 毫秒）、`supportedEfforts`（按 `routeKeyOf(route)` 索引的能力表）。

**候选展开（两条来源汇入同一管线）**：

- **alias 半**：按 `agent.modelOrder` 声明顺序逐步展开。每个 alias 查 `snapshot.aliases`：找不到 → 记一步 `{orderIndex, alias, targets: [], skipped: 'unknown-alias'}`，不产生候选；找到 → 记一步 `{orderIndex, alias, targets}`，对其每个 target 按指针顺序查 `snapshot.models`：target 不在快照 → 产生候选 `{origin: 'alias', orderIndex, modelName: target, skipped: 'unknown-model'}`（无 route）；存在 → route 取 `{provider: entry.provider, model: entry.model}`，候选带 `origin: 'alias'`、`orderIndex`、`modelName: target`、`route`，并在注入了台账时带 `health`。
- **raw 半**：`agent.model` 按声明顺序逐项产生 `origin: 'raw'` 的候选与精确 route（无 `modelName` / `orderIndex`）；raw 候选没有 registry 条目，不经过 `available` 门。
- **候选门顺序**（alias 已知 model 的候选）：先 `!entry.available` → `skipped: 'unavailable'`（此时不问白名单与 effort）；否则查白名单 `isAllowed(policy, route)` → 不通过 `skipped: 'not-allowed'`；否则查 effort 能力 → 不通过 `skipped: 'unsupported-effort'`；否则无 `skipped`。raw 候选从白名单开始，再到 effort。
- **白名单**：`policy` 或 `policy.routes` 缺席 → 全部允许；`routes` 为空数组 → 全部拒绝；否则要求 `provider` 与 `model` 精确成对匹配。
- **effort**：每个候选的 effective effort——alias 候选且 `modelName` 存在时取 `itemEffort?.[modelName] ?? agent.reasoningEffort`；raw 候选取 `agent.reasoningEffort`。能力判定仅在 `supportedEfforts`、候选 route、effective effort 三者都有值时进行：以 `routeKeyOf(route)` 查表，表中无该 route 的行视为「能力未知」不拒绝；有行但不含该 effort 才拒为 `unsupported-effort`。引擎从不改写 effort。
- **池内排序**：对 alias 候调整体做稳定排序，`health === 'degraded'` 的候选整体移到所有非 degraded 的 alias 候选之后，同层内保持声明顺序；raw 候选不参与池排序，按声明顺序追加在 alias 半之后。未注入 `observations` 时所有候选无 `health`（按 active 读），排序是恒等变换；`disabled` 候选已被 `unavailable` 跳过，留在非 degraded 层内。

**胜者与报告**：

- 候选全序为「池内排序后的 alias 候选 + raw 候选」。取第一个 `skipped === undefined` 的候选为胜者；胜者之后（严格位于其后的）每个候选在报告里都标 `skipped: 'not-reached'`（覆盖其原有原因），胜者之前保留各自跳过原因，胜者没有 `skipped`。
- **报告结构**：`aliasChain`、`rawFallbackUsed`、`candidates`、`selectedBy`、`effortSource`。
  - `aliasChain`：每个 `modelOrder` 一步；未跳过且正是胜者来源的步骤（胜者 `origin === 'alias'` 且 `orderIndex` 相同）写入胜者的 `modelName`，否则保持原步骤（`unknown-alias` 只有该步跳过；单目标的拒绝原因在 `candidates` 里逐条报告）。
  - `rawFallbackUsed`：`agent.model` 是否声明了任何 raw 候选（无论是否被选中）；用于 escape-hatch 警告，不表示一定被选中。
  - `candidates`：按上述候选全序逐条给出 `route?`、`origin`、`modelName?`、`orderIndex?`、`skipped?`、`health?`。`route` 仅未知 alias target 缺席；`modelName` 仅 raw 候选缺席（未知 target 仍带 target 名）；`orderIndex` 仅 raw 缺席；`skipped` 在胜者缺席；`health` 仅在注入 `observations` 时写入（即使台账为空，已知路由也会读出 `active`；未注入时报告与 R2 之前逐字段一致，不出现 `health` 键）。
  - `selectedBy`：`'alias'` / `'raw'` / `'none'`；失败链为 `'none'`。
  - `effortSource`：成功时为 `'chain'`（胜者 alias 的 `itemEffort[modelName]` 非 `undefined`）、`'agent'`（否则 `agent.reasoningEffort` 非 `undefined`）、否则 `'none'`；失败链恒为 `'none'`。

**成功结果**（`ok: true`）：`provider`、`model` 取胜者 route；`reasoningEffort` 仅在 effective effort 非 `undefined` 时出现（链项覆盖优先于 agent 默认，不发明值）；`persona: agent.body` 原样透传；`toolFilter: agent.requiredTools ?? []`；`flavor: context.flavor ?? agent.spawn ?? 'spawn'`；`report` 如上。

**失败结果**（`ok: false`）：`code: 'chain-exhausted'`；`message` 回显整条链，格式为 `agent "<agentName>" has no resolvable model; the chain was exhausted: ...`，逐项列出 `modelOrder[i] <alias>`（`unknown-alias` / `no targets` / `→ target (provider/model): reason, ...`）与 `model[i]: raw ...: reason`；空链用 `neither modelOrder aliases nor model entries are declared`；`report` 的 `selectedBy` 与 `effortSource` 均为 `'none'`。

### 4. 不变量与状态 / 生命周期

- **纯与全**：所有输入都是注入的普通数据；不读文件、环境、时钟、宿主；不修改 `snapshot` / `agent` / 上下文；同一输入必得同一结果；任意文档与快照组合都不抛异常（测试覆盖）。
- **两条来源一次汇合**：alias 展开与 raw fallback 都变成同一种候选记录，`origin` 只作 provenance（消费者据此提醒 raw 是逃生门），解析逻辑不按来源分叉。白名单对两类候选都适用，没有「纯继承」豁免。
- **两轴不混**：`available` 是用户的持久配置（只由 registry 条目决定，决定 `unavailable`）；`health` 是运行时台账的临时投影（决定池内降序与报告的 `health` 字段）。引擎从不改写 `available`，也不把快照条目里已有的 `health` 当台账用（必须显式注入 `observations`）。
- **健康不改变规则**：`degraded` 只在池内降序，**不**改变谁能被选；被白名单拒绝的候选仍带其 `health`；`disabled` 先于一切（`unavailable`，不查台账）。白名单与 effort 门不受台账影响。
- **无台账逐字段相等**：未注入 `observations` 时不写 `health`、排序恒等、报告与 R2 增强之前逐字段一致。注入 `observations`（含空 routes）时，已知路由候选都会带 `health`。
- **no-later-tried**：胜者之后的候选一律 `not-reached`，不暗示它们输在某条规则上。

### 5. 错误与失败语义

- **失败即数据**：链耗尽返回 `{ok: false, code: 'chain-exhausted', message, report}`，不 throw；`message` 面向人（回显整条链），`report` 面向 UI / catalog 警告。
- **永不抛出**：即使 alias 不存在、target 缺失、白名单全拒、effort 不受支持、空链，都走返回数据；没有错误 Union 之外的分支。
- **下游转换**：`src/control/core.ts` 的 `composeSession` 把失败转成 `ChainExhaustedError`（`src/control/session-agent.ts`，带 `code`、`report` 与 `notAllowed` 标志）；`chainReport` 保留失败为数据；`src/dsh/host/prompt-preview.ts` 把链耗尽映射为 `degraded.tier = 'chain-exhausted'` 并原样带出 report。
- **不吞不改**：引擎不重写失败消息、不截断 report；调用方不得自行重写跳过原因或补链。

### 6. 扩展点

- **可选注入面**：`policy`、`flavor`、`itemEffort`、`observations`、`now`、`supportedEfforts` 都是可选字段；各自缺席即「不判断 / 保持旧行为」，新能力的注入通过 `ChainResolutionContext` 扩展，不在引擎内读外部状态。
- **控制层适配**：`src/control/resolve.ts` 负责 `projectItemEffort`（把 `ModelDefinition.effort` 列投影成 `itemEffort`，调用方覆盖后合并）与 `sessionChainContext`（组装除 `agent` / `snapshot` 外的引擎上下文）；新增注入表应在这层投影并传入。
- **能力表键**：`SupportedEfforts` 必须用 `routeKeyOf(route)`（等价 `routeKey`）编码，调用方与引擎共享同一函数，避免编码漂移；新增 skip 原因需改 contract 的 `ChainSkipReason` 与报告消费方。
- **不要加模式开关**：解析语义只有一条管线；`origin` 仅用于报告与警告，不让解析逻辑按来源分叉。

### 7. 示例或测试指针

- 消费链：`src/control/core.ts`（`resolveAgentChain`、`composeSession`、`chainReport`）；`src/control/resolve.ts`（`projectItemEffort`、`sessionChainContext`、`routeNotAllowed`）；`src/control/session-agent.ts`（`ChainExhaustedError`）。
- 测试：`test/resolve-model-chain.test.ts`（alias 链、raw fallback、白名单、链耗尽与消息回显、effort 优先级、session-start 负载、报告确定性、失败台账与池内排序、`not-reached`、effort 能力、两链收敛、绝不抛出）；`test/observations.test.ts`（`routeKey`、阈值与窗口、投影不变量）；`test/control-failures.test.ts`（记录器台账改变会话路径选择）；`test/failures.test.ts`（记录器共享常量与键编码）；`test/host-prompt-preview.test.ts`（链耗尽降级档）。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)、[contract README](../contract/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0007 工作空间范围](../adr/0007-workspace-scope-soft-fallback.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## RATE_LIMIT_WINDOW_MS

### 1. 一句话职责

限流窗口长度（毫秒）常量 `60000`：一条路由的限流 streak 只有在距首次命中不超过该窗口时才仍判 `degraded`；它同时被失败记录器与健康度投影共用，保证两边窗口不漂。

### 2. 定义 / 入口

- **定义**：`src/resolve/observations.ts`；同文件还有阈值常量 `DEGRADED_FAILURES`、`RATE_LIMIT_STREAK`。
- **公共出口**：`src/resolve/index.ts`（值导出）。
- **消费**：`src/resolve/observations.ts` 的 `healthOf` 判定限流窗口；`src/control/failures.ts` 用同一常量做窗口重置与 fold，保证记录器与投影共享同一时间窗。

### 3. 行为契约

- **值**：`60000`（毫秒，即 60 秒）。
- **判定条件**：`healthOf` 在 `!entry.available` 已否决（直接 `disabled`，不查台账）之后，依次判定：无该 route 的记录 → `active`；`failures >= DEGRADED_FAILURES`（`2`）→ `degraded`；`rateLimitStreak >= RATE_LIMIT_STREAK`（`3`）**且** 注入的 `now` 与记录中的 `rateLimitSince` 都存在 **且** `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS` → `degraded`；否则 `active`。
- **边界含等号**：`<=`，恰好 `60000` 毫秒仍算窗口内（`degraded`），`60001` 毫秒不再因限流判 `degraded`。
- **缺失即不判**：`now` 缺席或 `rateLimitSince` 缺席时，限流条件整条不判（不会因「不知道多久以前」而猜 `degraded`）；`failures` 阈值与限流条件互相独立。
- **记录器共享**：`src/control/failures.ts` 用同一常量判断新限流命中是否开启新 streak（超出窗口则重置计数），并在导出 `observations(now)` 时把窗外 streak 归零；两条路径使用同一个数值来源，不在别处复制 `60000`。

### 4. 不变量与状态 / 生命周期

- 编译期常量，不可变；修改它即同时改变投影与失败记录器的行为。
- 时间来源只有注入的 `now`（epoch 毫秒）；resolve 域自身从不读系统时钟。
- 与 `available` 两轴分离：`available: false` 的条目永远是 `disabled`，台账不被查询；窗口判定只影响 `active` / `degraded`。
- 与 `DEGRADED_FAILURES`、`RATE_LIMIT_STREAK` 一起构成健康度阈值的唯一来源，`healthOf` 与 `withAvailability` 共同使用。

### 5. 错误与失败语义

- 常量本身不抛错；缺失 `now` / `rateLimitSince` 时只是不触发限流降级，不是错误。
- `rateLimitStreak` 未达 `RATE_LIMIT_STREAK` 时窗口不参与判定；台账里针对未知 route 的行被忽略。

### 6. 扩展点

- 阈值与窗口都是 `src/resolve/observations.ts` 的模块常量，不接受按调用配置；需要调整时改这一处并同步 `test/observations.test.ts`、`test/failures.test.ts`。
- 记录器与投影都从 `src/resolve/index.ts` 导入同一常量；不要在 control 或更上层再定义一份窗口值。

### 7. 示例或测试指针

- 使用处：`src/resolve/observations.ts`（`healthOf`）、`src/control/failures.ts`（窗口重置与 fold）。
- 测试：`test/observations.test.ts` 的 `degrades a sustained rate-limit streak only while it is inside the window`、`needs both the streak count and the clock: either one missing judges nothing`、`folds a duplicated row to its highest count instead of hiding a failure`；`test/failures.test.ts`（记录器共享常量与键编码）；`test/control-failures.test.ts`（阈值到达后会话改选 sibling）。

### 8. 相关链接

- 概念：[模型与别名 · 健康度](../learn/models.md#健康度)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## DEGRADED_FAILURES

### 1. 一句话职责

健康度投影的失败次数阈值常量（`2`）：同一路由累计失败达到该值即判 `degraded`；同时是记录器与投影共享的唯一阈值来源。

### 2. 定义 / 入口

- **定义**：`src/resolve/observations.ts`；经 `src/resolve/index.ts`（域公共入口）值导出。
- **消费**：`src/resolve/observations.ts` 的 `healthOf`（判定 `failures >= DEGRADED_FAILURES`）；`src/control/failures.ts` 的记录器共享同一语义。

### 3. 行为契约

- **值**：`2`。仅当路由 `available: true`（或未显式关闭）且台账中该路由 `failures >= 2` 时，`healthOf` / `withAvailability` 把该条目投影为 `degraded`。
- **优先级**：`available: false` 先在 `healthOf` 判为 `disabled`，不查询台账；阈值不参与该分支。
- **独立判定**：失败次数阈值与限流窗口判定互相独立，任一成立即 `degraded`；`failures` 小于阈值且未满足限流条件时为 `active`。

### 4. 不变量与状态 / 生命周期

- 编译期常量、不可变；修改它同时改变投影与记录器行为。
- 与 `RATE_LIMIT_STREAK`、`RATE_LIMIT_WINDOW_MS` 构成健康度阈值的唯一来源，不得在调用方另抄数值。

### 5. 错误与失败语义

- 常量本身不抛错；无台账或未知 route 行被忽略，读数不因缺失记录而升级为 `degraded`。

### 6. 扩展点

- 阈值调整只改 `src/resolve/observations.ts` 并同步 `test/observations.test.ts`、`test/failures.test.ts`；不要在 control 或 UI 再定义一份阈值。

### 7. 示例或测试指针

- 使用处：`src/resolve/observations.ts`（`healthOf`）、`src/control/failures.ts`（记录器）。
- 测试：`test/observations.test.ts`（阈值边界与投影不变量）、`test/control-failures.test.ts`（记录器台账改变会话路径选择）。

### 8. 相关链接

- 概念：[模型与别名 · 健康度](../learn/models.md#健康度)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## RATE_LIMIT_STREAK

### 1. 一句话职责

窗口内连续限流次数阈值常量（`3`）：同一路由在限流窗口内连续命中达到该次数才判 `degraded`，单次限流不触发降级。

### 2. 定义 / 入口

- **定义**：`src/resolve/observations.ts`；经 `src/resolve/index.ts`（域公共入口）值导出。
- **消费**：`src/resolve/observations.ts` 的 `healthOf`；`src/control/failures.ts` 的记录器维护 `rateLimitStreak`。

### 3. 行为契约

- **值**：`3`。`healthOf` 要求 `rateLimitStreak >= RATE_LIMIT_STREAK`，且注入的 `now` 与记录中的 `rateLimitSince` 都存在，且 `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS`（含等号），才把条目判为 `degraded`。
- **缺失即不判**：`now` 或 `rateLimitSince` 缺席时整条限流条件不成立；`failures` 阈值分支仍独立生效。
- **记录器共享**：`src/control/failures.ts` 复用同一常量与窗口，窗口外命中重新开 streak，不在别处复制 `3`。

### 4. 不变量与状态 / 生命周期

- 编译期常量、不可变；与 `DEGRADED_FAILURES`、`RATE_LIMIT_WINDOW_MS` 同源。
- 时间来源只有注入的 `now`；resolve 域不读系统时钟。

### 5. 错误与失败语义

- 常量本身不抛错；`rateLimitStreak` 未达阈值或时间信息缺失时只是不触发降级，不是错误。

### 6. 扩展点

- 阈值调整只改 `src/resolve/observations.ts` 并同步 `test/observations.test.ts`、`test/failures.test.ts`；不要在 control 或 UI 再定义一份阈值。

### 7. 示例或测试指针

- 使用处：`src/resolve/observations.ts`（`healthOf`）、`src/control/failures.ts`（记录器）。
- 测试：`test/observations.test.ts`、`test/failures.test.ts`、`test/control-failures.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 健康度](../learn/models.md#健康度)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## ChainResolutionContext

### 1. 一句话职责

`resolveModelChain` 的全部注入输入形状：文档、registry 快照，以及可选的选择策略、flavor 覆盖、条目 effort 表、运行时台账、时钟与 effort 能力表。所有字段都是调用方读好后注入的普通数据。

### 2. 定义 / 入口

- **定义**：`src/resolve/model-chain.ts`（同文件定义 `ChainItemEffort`、`SupportedEfforts`）。
- **公共出口**：`src/resolve/index.ts`（type 导出）。
- **构造方**：`src/control/core.ts` 的 `resolveAgentChain` 把 `agent`、`snapshot` 与 `sessionChainContext(...)` 的字段合并为上下文；`src/control/resolve.ts` 定义了 `SessionResolutionRequest` / `SessionChainContext`（即去掉 `agent` 与 `snapshot` 后的引擎上下文部分）与 `sessionChainContext` 组装函数。
- **上游类型**：`ChainResolutionInput`、`AliasRegistrySnapshot`、`ModelSelectionPolicy`、`ChainObservations`、`RouteObservation`、`ModelDefinition`、`ModelRoute` 在 `src/contract/types.ts`。

### 3. 行为契约

| 字段 | 必填 | 语义 |
| --- | --- | --- |
| `agent` | 是 | `ChainResolutionInput`：`agentName`、`body`（原样成为成功结果的 `persona`）、可选 `modelOrder`、`model`、`reasoningEffort`、`requiredTools`、`spawn`。 |
| `snapshot` | 是 | `AliasRegistrySnapshot`：`models` 与 `aliases`，作为唯一的模型 / alias 查找来源。 |
| `policy` | 否 | `ModelSelectionPolicy`：`routes` 缺席 = 全部允许；空数组 = 全部拒绝；否则精确匹配 `provider` + `model`。 |
| `flavor` | 否 | 调用点的 `'spawn'` 或 `'fork'` 覆盖，优先于文档的 `spawn`；两者都无时取 `'spawn'`。 |
| `itemEffort` | 否 | `ChainItemEffort`（按 key 到字符串或 `undefined` 的只读记录），按 registry model entry 名索引；仅对带 `modelName` 的 alias 候选生效，缺席回退 `agent.reasoningEffort`。 |
| `observations` | 否 | `ChainObservations`（`{routes: RouteObservation[]}`）；注入后决定 `health` 字段与 alias 池内 degraded 降序，不改变可用性与白名单。缺席 = 无台账，报告不出现 `health`。 |
| `now` | 否 | epoch 毫秒；只用于限流窗口判定；缺席时限流不判。 |
| `supportedEfforts` | 否 | `SupportedEfforts`（按 key 到只读字符串数组或 `undefined` 的只读记录），按 `routeKeyOf(route)` 索引；表无该 route 行 = 能力未知（不拒绝），有行但不含 effective effort = 拒绝为 `unsupported-effort`。 |

- **派生关系**：`itemEffort` 的常规来源是快照 `models` 条目的 `effort` 列（由 control 的 `projectItemEffort` 投影，调用方覆盖后合并）；`supportedEfforts` 由宿主能力表提供；`observations` / `now` 由调用方注入。
- **默认语义**：可选字段全部缺席时，引擎行为与没有 R2 增强时完全一致（无 `health` 键、声明顺序不变、不判 effort 能力）。

### 4. 不变量与状态 / 生命周期

- 所有字段只读，上下文是一次调用的输入；引擎不修改它、不缓存它、不读宿主或时钟。
- `agent` 文档原样传入（不复制裁剪），保证 persona / tool filter / flavor 等透传通道与引擎的优先级一致。
- `observations` 与 `now` 必须成对考虑：没有 `now` 时 `rateLimitStreak` 不判；`observations` 缺席时 `now` 无效。
- `itemEffort` 是按 model entry 名的投影表，不覆盖 raw 候选（raw 没有 model entry 名）。

### 5. 错误与失败语义

- 本类型是纯数据形状，不抛异常、没有错误 Union；形状错误在类型层捕获，运行时引擎仍对任意输入保持不抛（`test/resolve-model-chain.test.ts` 的 never throws 用例）。
- 可选字段为 `undefined` 与字段缺席等价（「不判断」），不会触发默认拒绝。

### 6. 扩展点

- **新增注入字段**：先在 `ChainResolutionContext` 与 `src/contract/` 的对应类型落定义，再经 control 的 `SessionResolutionRequest` / `sessionChainContext` 传入；不要在引擎内读外部状态绕过上下文。
- **能力表编码**：`SupportedEfforts` 的键必须由 `routeKeyOf` 生成，与观测台账的 `routeKey` 同编码。
- **控制层适配**：`src/control/resolve.ts` 的 `projectItemEffort` 与 `sessionChainContext` 是快照 → 引擎上下文的唯一投影点；新增表（例如新的能力来源）应加在这一层。

### 7. 示例或测试指针

- 组装点：`src/control/core.ts` 的 `resolveAgentChain`；投影与覆盖：`src/control/resolve.ts` 的 `projectItemEffort`、`sessionChainContext`。
- 测试：`test/resolve-model-chain.test.ts`（各可选输入的单独与组合行为）；`test/control-core.test.ts`（会话路径与链报告一致）；`test/control-failures.test.ts`（台账注入后路径改变）。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)、[src/contract/types.ts](../../src/contract/types.ts)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## routeKey

### 1. 一句话职责

把一条 `ModelRoute`（`provider` + `model`）编码成失败台账与能力表共用的字符串键：`JSON.stringify([route.provider, route.model])`，避免简单拼接在 provider 或 model 含 `/` 时产生碰撞。

### 2. 定义 / 入口

- **定义**：`src/resolve/observations.ts`。
- **公共出口**：`src/resolve/index.ts`（值导出）。
- **同编码入口**：`src/resolve/model-chain.ts` 的 `routeKeyOf(route)` 直接委托本函数，供 `SupportedEfforts` 能力表与引擎读取共用（`src/resolve/index.ts` 同样导出）。
- **使用处**：`src/resolve/observations.ts`（`indexObservations` 聚合、`healthOf` 查询）；`src/resolve/model-chain.ts`（`projectHealth` 映射、能力表查询 `routeKeyOf`）；`src/control/failures.ts`（失败记录器台账键）。

### 3. 行为契约

- **输入**：`ModelRoute`（`{provider, model}` 两个字符串字段）；**输出**：稳定字符串，即包含 `[provider, model]` 二元数组的 JSON 文本。
- **等价性**：两条 route 得到相同键，当且仅当 `provider` 与 `model` 都相同；键按对构造，provider/model 内含 `/`、引号、换行等字符都不会与另一对碰撞。
- **稳定性**：无规范化、无大小写处理、无 locale 影响；同一对字段永远同键，同 route 的不同条目共享同一条台账健康度。
- **只读用途**：键是不透明字符串，消费方只作 Map 键使用，不解析其内容。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态、无 IO、不受环境影响；`routeKey` 与 `routeKeyOf` 编码保持同一份实现（后者直接调用前者），台账写入、台账读取、能力表与报告投影不会漂移。
- 改变编码属于破坏性变化：既有持久化台账 / 能力表的键都会失配，需同步所有写入方与读取方。
- 多余字段（如 registry 条目的 `modelName`）不参与编码；只有 `provider` 与 `model` 决定键。

### 5. 错误与失败语义

- 不抛出；对合法 `ModelRoute` 是全集函数。
- 无校验 / 无默认值：调用方必须传完整的 `provider` 与 `model`；不会把缺失字段兜底成空串之外的语义（类型层保证）。

### 6. 扩展点

- 新出现的按 route 索引的表（能力、健康、统计）必须复用 `routeKey` / `routeKeyOf`，不要手写 `provider + '/' + model` 或自建编码。
- 引擎对外侧（`SupportedEfforts`）暴露的是 `routeKeyOf`；两侧都指向同一函数，扩展编码时只改一处。

### 7. 示例或测试指针

- 使用处：`src/resolve/observations.ts`、`src/resolve/model-chain.ts`、`src/control/failures.ts`。
- 测试：`test/observations.test.ts` 的 `routeKey`（精确 provider/model 对、无拼接歧义、同 route 共享健康度）；`test/resolve-model-chain.test.ts`（effort 能力表用 `routeKeyOf` 构造键）；`test/failures.test.ts`（记录器共享键编码）。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## withAvailability

### 1. 一句话职责

失败台账投影的入口：把 `snapshot.models` 的每个条目加上运行时 `health`，产出 `ProjectedModel` 列表；它只加 `health`，不修改 `available`、不丢行、不重排、不修改原快照。

### 2. 定义 / 入口

- **定义**：`src/resolve/observations.ts`（同文件定义 `ProjectedModel` 与阈值常量；模块内导出 `healthOf` 供本文件使用，不经 `src/resolve/index.ts` 公共导出）。
- **公共出口**：`src/resolve/index.ts`（值导出 `withAvailability`，类型导出 `ProjectedModel`）。
- **输入形状**：接受任何带只读 `models: ModelDefinition[]` 的快照（结构化参数，不必是完整 `AliasRegistrySnapshot`）；`observations` 与 `now` 都可选。
- **调用链**：`resolveModelChain` 内部的 `projectHealth` 用同一函数把台账折成「route 键 → health」映射；外部调用方也可直接用其渲染或检查 `ProjectedModel[]`。

### 3. 行为契约

- **台账折叠（`indexObservations`）**：按 `routeKey(observation.route)` 聚合 `observations.routes`；同一 route 出现多行时，`failures` 取最大值、`rateLimitStreak` 取最大值、`rateLimitSince` 取首个已定义的（`prev ?? obs` 语义），因此重复 / 陈旧行不会掩盖已记录失败。快照里不存在的 route 的台账行无害，不被读取。
- **逐条投影（`healthOf` 顺序）**：
  1. `!entry.available` → `'disabled'`（配置开关优先，台账不查询）；
  2. 该 route 无台账记录 → `'active'`；
  3. `failures >= DEGRADED_FAILURES`（`2`）→ `'degraded'`；
  4. `rateLimitStreak >= RATE_LIMIT_STREAK`（`3`）且 `now` 与 `rateLimitSince` 都有值且 `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS`（`60000`，含边界）→ `'degraded'`；
  5. 否则 `'active'`。
- **投影结果**：返回与 `snapshot.models` 等长、同序的新数组，每项是原条目的浅拷贝加 `health`；其余字段原样保留，`available` 从不改写。
- **默认与边界**：`withAvailability(snapshot, undefined, undefined)` 是「无台账」投影——`available: false` 仍为 `disabled`，其余全为 `active`；`now` 缺失时限流条件不判；`rateLimitSince` 缺失时同理；`observations.routes` 缺失等同无记录。
- **两轴分离**：`health` 是临时视图，`available` 是持久配置；两者不互相写回，`disabled` 只由 `available` 决定。

### 4. 不变量与状态 / 生命周期

- **纯全函数**：不读时钟、不读宿主、不写文件；不修改 `snapshot` 或 `observations`；同一输入必得逐字段相同输出（测试 `is deterministic and total` 钉住）。
- **不丢行、不重排、不改 `available`**：长度与顺序与输入一致；只新增 `health`。
- **一次性投影**：`health` 是调用时刻的静态快照，不随新台账自动更新；`resolveModelChain` 不读取快照条目上的 `health`，只读显式注入的 `observations`（把投影后的 `ProjectedModel[]` 直接喂给引擎不会触发降级或排序）。
- **阈值唯一来源**：`DEGRADED_FAILURES`、`RATE_LIMIT_STREAK`、`RATE_LIMIT_WINDOW_MS` 都在同模块定义，`healthOf` 与失败记录器共享同一组值。

### 5. 错误与失败语义

- **不抛出**：纯投影无错误 Union；台账缺失字段按 `?? 0` 读取，缺少 `now` / `rateLimitSince` 不触发限流判定；未知 route 的台账行被忽略。
- **`disabled` 优先**：`available: false` 的条目即使台账有记录也返回 `disabled`，且不查询台账。
- **不推断**：不从原始错误文本推阈值，不把台账写回配置；台账行里的展示字段（`lastFailureCode` / `lastFailureAt`）不参与判定。

### 6. 扩展点

- **阈值 / 窗口**：改 `src/resolve/observations.ts` 的常量（`DEGRADED_FAILURES`、`RATE_LIMIT_STREAK`、`RATE_LIMIT_WINDOW_MS`）并同步测试；记录器自动共享。
- **台账形状**：`RouteObservation` 在 `src/contract/types.ts`；新增计数字段需同步 `indexObservations` 折叠规则与 `healthOf` 判定。
- **引擎接线**：`projectHealth` 已从本投影派生候选的 `health`，两条读法（先投影快照，或注入 `observations` 让引擎投影）共用同一规则；不要在别处重写一套 health 判定。
- **输出扩展**：`ProjectedModel` 只加 `health`；需要更多派生字段应另立投影，不改本函数语义。

### 7. 示例或测试指针

- 使用处：`src/resolve/model-chain.ts` 的 `projectHealth`（构造 route → health 映射）；测试/调用方可直接传快照投影。
- 测试：`test/observations.test.ts`（无台账全 `active` 或 `disabled`、保留其余字段、`available: false` 优先且不改写、`DEGRADED_FAILURES` 阈值、限流窗口与边界、缺 `now` / `rateLimitSince` 不判、同 route 共享 health、忽略未知 route 行、重复行取最高计数、保持顺序不修改原快照、确定性）；`test/resolve-model-chain.test.ts`（投影后的快照再喂引擎不改变报告 / 不借 health）；`test/control-failures.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 健康度](../learn/models.md#健康度)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## 其余公共导出速览

以下符号不单独展开；签名与字段形状以源码与 `src/contract/types.ts` 为准。

| 符号 | 定义 | 要点 |
| --- | --- | --- |
| `routeKeyOf` | `src/resolve/model-chain.ts` | 路由能力表的键；直接委托 `routeKey`，与台账共享同一编码。`SupportedEfforts` 的键必须用它生成。 |
| `ChainItemEffort` | `src/resolve/model-chain.ts` | 按 registry model entry 名索引的只读 effort 覆盖表（值为字符串或 `undefined`）；缺项回退 agent 默认，不发明值。 |
| `SupportedEfforts` | `src/resolve/model-chain.ts` | 按 `routeKeyOf` 索引的只读能力表（值为只读字符串数组或 `undefined`）；route 缺行 = 未知而非不支持。 |
| `ProjectedModel` | `src/resolve/observations.ts` | `ModelDefinition` 加 `health: RouteHealth` 的投影行；不复制 / 不替换原快照。 |
| `healthOf` | `src/resolve/observations.ts` | 模块内 export（**不经** `src/resolve/index.ts` 公共导出）；被 `withAvailability` 调用，判定顺序与阈值见 `withAvailability` 条目。 |

另：resolve 域的输入 / 输出契约类型（`ModelRoute`、`ModelSelectionPolicy`、`ChainResolutionInput`、`AliasChainStep`、`ChainCandidateReport`、`ChainSkipReason`、`RouteObservation`、`ChainObservations`、`RouteHealth`、`EffortSource`、`ChainResolutionReport`、`ChainResolutionSuccess`、`ChainResolutionFailure`、`ChainResolution` 等）全部定义在 `src/contract/types.ts`，通过 `src/contract/index.ts` 供本域与 control 共同引用；测试与调用方按 `ChainResolutionReport` 的字段读法见 [resolve README](../resolve/README.md) 的「报告怎么读」。
