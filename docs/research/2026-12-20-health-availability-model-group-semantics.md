# 健康度、available 配置轴与 modelGroup 折叠的语义边界（#182）

> 日期：2026-12-20。工单：[#182](https://github.com/Golandro/dsh-agent-atelier/issues/182)（wayfinder:research，地图 [#178](https://github.com/Golandro/dsh-agent-atelier/issues/178) 子票；上游规格地图 [#176](https://github.com/Golandro/dsh-agent-atelier/issues/176)；相关地图 [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)、[#179](https://github.com/Golandro/dsh-agent-atelier/issues/179) 与子票 [#180](https://github.com/Golandro/dsh-agent-atelier/issues/180)、[#181](https://github.com/Golandro/dsh-agent-atelier/issues/181)）。  
> 范围：健康度与 `available` 配置轴的正交表示、`modelGroup` 折叠事实（声明 / 生效 / 触发者）、同路线共享、服务端关系投影 DTO 需要的机器事实与标志，以及与统一变更集 #177、提示词继承投影 #179 的共享边界。只做语义与接口事实研究，不修改源码、不实现路由。  
> 方法：按仓库约定先读项目文档（索引、Learn、域 README、Reference、GLOSSARY、模块 AGENTS 与既有研究），再核对源码；TS/TSX 符号定位先用 LSP 只读工具，Markdown 与受限符号回退到 read / grep。未改源码；按硬性约束只写本文件，未评论或修改 GitHub issue，未执行 git 操作。行号以 2026-12-20 当前工作树核验结果为准，漂移见 §8。  
> 性质：研究结论与建议，不是已落地能力。工单是起点：§1.3 与 §8 同时记录本次发现的客户端派生不一致与文档 / 源码漂移。

## 0. 直接回答

1. **两轴正交的关键是把观测面可用性与配置轴分开。** 现有 `healthOf` / `withAvailability` 总是返回 `active`/`degraded`/`disabled`（即使没有台账）；「无观测面时健康缺席」只能由投影层在调用它之前做门控：观测面不可用（未挂载、读取失败、缺少注入时刻）时，**所有行的 `health` 都缺席**，连 `available: false` 的条目也不输出 `disabled`，并在回答根级显式给出观测面不可用标志；配置轴照常给出 `available: false` 与折叠解释。观测面可用时（即使台账为空 `routes: []`）才调用既有规则：生效 `available: false` → `disabled`（不查台账），否则按失败计数 / 限流窗口 → `degraded`，否则 `active`；此时服务端直接给条目级最终 `health`，客户端**不**从配置轴推导 health，也不重判阈值。
2. **声明、生效与折叠解释都归服务端一份。** 每行给出：本行声明可用性 `declaredAvailable`（无层声明的内置 / 合成条目为缺席或 `null`，绝不用生效值顶替）、生效可用性 `available`（已含折叠）、生效组键 `group = effective.modelGroup ?? effective.modelName`、可选原始声明组键 `declaredGroup`、是否生效声明、只读 / 可写；组事实给出成员、触发者（**生效赢家声明** `available: false` 的成员及其声明层 `source`/`path`）、opaque 成员、折叠状态与请求空间下的 `editable`。触发者只认生效集合里的赢家声明，被高层覆盖的低层 `false` 不算触发者。客户端应删除 `declaredAvailableOf` / `effectiveGroupOf` / `availabilityFactsOf` / `triggersOf` / `modelGroupFactsOf` 及组折叠推导，只留文案翻译与展示排序。
3. **健康按路线共享，但最终值是逐条目受配置轴门控的。** 台账键是精确 `provider+model` 对（`routeKey` 为 JSON 二元数组，无拼接歧义）；同路线的失败计数 / 限流窗口是共享的运行时条件。完整 `health` 值不能只存成「路线 → health」：同路线的两条目可以一个 `available: true`（取共享运行时条件，可能是 `active` 或 `degraded`）、一个 `available: false`（`disabled`）。`available: false` 的条目不被选择，因此不产生新的路线失败记录；它自己求 health 时直接 `disabled`、不查台账；但它**不清空**该路线的既有观测，同路线兄弟条目与日后重新启用的条目继续看到同一记录。别名没有独立配置开关与独立 health：它是纯指针，池状态与选中目标按生效池由服务端给出，别名行 / 池条目的 `health` 是相关模型条目 health 的投影（推荐别名行取生效选中目标的 health，无选中目标时缺席）。
4. **投影只给读事实，写前计划与拒绝归 #177。** 投影给出组键、成员、触发者及其层、声明 / 生效值、只读、请求空间下的可写性与目标层信息，足够 UI 解释「现在为什么停用」与展示意图；真正「整组关闭 / 开启会写哪些条目、哪些会被拒绝」必须由统一变更集的 `plan` 从当前磁盘状态重新求值，返回规范化编辑与机器拒绝，`apply` 再重新计划。当前客户端 `groupTogglePlanOf` 用翻译后的文案与多笔 `setAvailable` 拼计划，迁移后不该再保留；但 #177 的「不新增编辑种类」与「客户端不得再拼整组开关小计划」之间有张力：若只收 7 种既有 `RegistryEdit`，客户端仍要自己决定写哪些成员。建议在 #177 / #187 明确由服务端接受组级意图（例如作为变更集的计划指令，而不是新增低层编辑种类）或由服务端计划端点产出扩展后的既有 `setAvailable` 编辑；否则组开关逻辑会残留在客户端。
5. **共享关系核心共享「静态配置关系事实」；健康是 #178 自己的运行时装饰。** #179 可复用模型条目、层声明、路线、声明 / 生效可用性与组事实、只读 / 可写落点、别名 / fan-in / 触达 Agent 等事实（即便继承投影 UI 不展示健康，也应共用这些配置事实与可写落点规则），但继承投影不需要失败台账、`now` 或 `health`。#177 的组计划与写目标解析应复用同一套组键、成员、触发者、只读与可写层规则；计划仍以重新读取的磁盘状态为准。共享核心不返回译文、不读时钟、不读 I/O、不重跑层合并；组键规则 `modelGroup ?? modelName` 目前在 catalog 深模块且未经公共入口导出，服务端若在 control 再写一遍就会产生第二份规则，建议由 catalog 公开一个纯组键助手或等效单一来源。
6. **地图决策：不推翻 #178 / #176 的既定决策。** 本研究的结论是在其未决项内补全精确口径；建议把「无观测面时所有 `health` 缺席（包括配置停用的条目），`disabled` 作为 health 值仅在观测面可用时出现」「空台账算观测面可用」「响应必须有根级观测面标志 + 注入时刻」「组事实含触发者层与请求空间可写性」「跨表统一使用无歧义路线身份」写进 #178 的 Decisions so far / 实现验收。需要跨地图决定的是上述 #177 的组级意图表达方式（不是新增 `setAvailable` 之外的底层编辑也能解决）；未发现需要推翻地图 #178 或 #176 现有决策的因素。

## 1. 证据（项目文档优先，再核对源码）

### 1.1 配置轴：层声明、合并与 modelGroup 折叠

- **模型条目与两层开关。** 学习页定义模型条目字段含 `available` 与可选 `modelGroup`，可用性挂模型条目不挂别名（`docs/learn/models.md`「模型条目」；`GLOSSARY.md` 模型条目）。原始声明 `ModelDeclaration` 的 `available` 是行级声明开关，`modelGroup?` 是模型级开关与聚合键、缺席读作自身名（`docs/reference/contract.md`「ModelDefinition」§3 表与 `#### ModelDeclaration`；源码 `src/contract/types.ts:156-184` 的 `ModelDeclaration.available`、`modelGroup?`）。
- **层是原始声明投影。** `registryLayers` 保留每层未合并、未做分组折叠的 `available`，不附加每条 `source`/`path`、不含内置指针或合成条目（`docs/reference/contract.md`「AliasRegistrySnapshot」§3 的 `AliasRegistryLayerSnapshot`；源码 `src/contract/types.ts:214-233`）。`readRegistryLayer` 对缺席的 `available` 补 `true`，但不发明 `modelGroup`/`effort` 缺省（`docs/reference/catalog.md`「readRegistryLayer」§3 与 §4；源码 `src/catalog/registry-file.ts:258-296`）。
- **合并与折叠顺序。** `createAliasRegistryService` 一次 load 完成：逐层读取 → 同名首层声明胜出合并 → 追加内置 `dsh-default` 指针（必要时合成模型，合成条目初始 `available: true`、无 `modelGroup`）→ 对合并后的生效集合做 `modelGroup` 折叠。折叠键是 `modelGroup ?? modelName`；组内任一成员 `available: false`，该组全部成员在合并快照读作 `available: false`；不改层投影、不删、不重排。由于基于生效集合，工作区覆盖会改变组成员与结果（`docs/reference/catalog.md`「createAliasRegistryService」§3；`docs/catalog/README.md`「心智模型与不变量」的 modelGroup 折叠；源码 `src/catalog/alias-registry.ts:123-176` 的 `load`，:218-237 的 `withBuiltInAlias`，:245-247 的 `modelGroupOf`，:459-475 的 `foldModelGroups`）。测试锚点：`test/alias-registry.test.ts:216-232`（层 raw 对比合并折叠）、:283-340（折叠、无 `modelGroup` 自成一组、工作区覆盖改变组与结果）。
- **折叠发生在追加内置之后。** `load` 先 `withBuiltInAlias` 再 `foldModelGroups`（`src/catalog/alias-registry.ts:175`）。因此严格说「内置 / 合成条目恒为 `available: true`」只在合成当时成立：若用户条目声明了与合成条目默认组同名的 `modelGroup`（合成条目默认组为 `dsh-default`），折叠仍可能把它读成 `false`。`readRegistryLayer` 对 `modelGroup` 只要求非空字符串、不保留 `dsh-default` 作为 `modelGroup`（`src/catalog/registry-file.ts:261-296`、`src/catalog/registry-file.ts:143`）；现有测试夹具也构造了无层声明、被同组 user 触发者折叠成 `false` 的内置组员（`test/registry-model-detail.test.ts:391-399`）。所以服务端 DTO 必须从生效快照推导，不能硬编码内置 / 合成恒可用或跳过折叠；把 `modelGroup` 与 `modelName` 的保留名规则混为一谈也不对（当前 schema 只保留 `modelName` / `alias`）。
- **组键助手当前不是跨域公共导出。** `modelGroupOf` 虽在 `src/catalog/alias-registry.ts` 导出，但不经 `src/catalog/index.ts` 导出（该入口仅导出 `aliasRegistryLayers` / `createAliasRegistryService` / `inspectAliasRegistry` 等），`src/catalog/AGENTS.md` 明确「深模块（… `modelGroupOf` 等）不跨域暴露」。服务端关系核心如果直接引用就必须新增公共导出，如果自行写 `modelGroup ?? modelName` 就出现第二份规则；这是 §5 建议单源化的依据。

### 1.2 健康轴：失败台账、判定顺序与「无观测面」缺口

- **两轴定义与 `RouteHealth`。** `docs/learn/models.md`「健康度」写明健康度由失败台账投影、不写回 `available`、不丢行不重排、没有台账时不发明结论；`available` 是用户持久配置、`health` 是临时投影。`RouteHealth` 是 `active` / `degraded` / `disabled`，其中 `disabled` 的注释明确就是 `available: false` 配置开关（`src/contract/types.ts:514-527`；`docs/reference/contract.md`「ChainObservations」§3 的 `RouteHealth`）。
- **台账按路线。** `routeKey` 是 `JSON.stringify([provider, model])`，只由精确 `provider`/`model` 决定，同路线不同条目共享同一条台账健康度，多余字段（如 `modelName`）不参与键（`docs/reference/resolve.md`「routeKey」§3；源码 `src/resolve/observations.ts:41-43`；测试 `test/observations.test.ts:31-38,93-103`）。
- **判定顺序与阈值唯一来源。** `healthOf` 顺序：`!entry.available` → `disabled`（不查台账）；该路线无记录 → `active`；`failures >= DEGRADED_FAILURES (2)` → `degraded`；`rateLimitStreak >= RATE_LIMIT_STREAK (3)` 且 `now` 与 `rateLimitSince` 都有值且 `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS (60000，含边界)` → `degraded`；否则 `active`。常量定义在同一模块（`src/resolve/observations.ts:27-33`、:89-99；`docs/reference/resolve.md`「withAvailability」§3；`docs/learn/models.md`「健康度」折叠细节）。`now` 由调用方注入，缺 `now` 不判限流窗口；记录器复用同一组常量与键编码（`docs/resolve/README.md`「心智模型与不变量」「关键符号与落点」；`src/control/failures.ts:154-161,238-260`）。
- **`withAvailability` 是纯投影且没有「未观测」状态。** 它接受任意带 `models` 的快照、可选 `observations` 与 `now`，返回等长新数组，每项浅拷贝加 `health`；`observations` / `now` 缺席时 `available: false` 仍是 `disabled`，其余全为 `active`。文档明确 `withAvailability(snapshot, undefined, undefined)` 是「无台账」投影（`docs/reference/resolve.md`「withAvailability」§3 默认与边界；源码 `src/resolve/observations.ts:110-117`）。这意味着它本身无法表达「观测面不可用 / 未判定」：投影层必须自己决定不调用它或不采信其输出。
- **链报告只在注入台账时才写 `health`。** 引擎在 `observations === undefined` 时不构造 health、报告保持 R2 之前形状；有台账（包括空 `routes`）时 `projectHealth` 用 `withAvailability` 构造 route → health，候选带 `health`，池内 `degraded` 后置、`disabled` 仍因 `available:false` 跳过（`docs/reference/resolve.md`「resolveModelChain」与「ChainObservations」；`src/resolve/model-chain.ts:114-130,237-240,345-364,385-401`）。宿主 summon 路径在读台账时若 `routes.length === 0` 故意不传 `observations`，以保持旧报告形状（`src/dsh/host/summon.ts:374-384`）。因此「空台账算不算观测面可用」在链报告与只读健康投影上是不同的问题：链报告为了兼容可省略；关系投影必须能区分「空台账」与「无观测面」，否则空台账会被误报成未判定。
- **宿主尚无只读健康暴露。** 失败台账是 summon 插件行局部内存实例（`createFailureRecorder`），由 `mountFailureLedger` 两条腿写入；`/state` 对应 `ControlSnapshot` 无健康字段，客户端 `RegistryBuildOptions.healthByRoute` 只有定义与测试、没有运行期调用方，所以当前 UI 行上的 `health` 恒缺席、显示「未判定」（`src/dsh/host/summon.ts:235-240`；`src/dsh/host/failures.ts:127`；`src/control/types.ts:190-219`；`src/client/chunks/registry/registry-model.ts:42-55,441-443`；`docs/reference/control.md`「ControlSnapshot」§3 表；`docs/reference/client.md`「buildRegistryRows」§3 与「ModelRow」§3）。这正是 #178 要接的读面、#180 要定的宿主接缝。
- **既有研究记录的设计口径。** 历史 R2 研究把两轴分开列为「最重要的一条接入点语义」，规定 `available: false` ⇒ `disabled`、台账计数 / 限流判 `degraded`、否则 `active`；并明确「不探测 `disabled` 的路由（`available: false` 是用户意志）」、`disabled` 不参与池序、白名单 / 台账不改变 `available`（`docs/research/2026-10-23-r2-load-control-failover.md`「2.4 429 策略」「2.5 恢复语义」「2.6 池序语义」「3.1 新增的纯数据形状」「4.1 §9-R2 修订文本」）。R1 研究把 `modelGroup` 定义为模型级开关、缺省自身名、在工作区覆盖后的生效集合上折叠、引擎仍逐条目判 `available`（`docs/research/2026-10-23-r1-alias-association.md`「2.2 Q2：两级故障结构（供应商故障 ≠ 模型故障）」「3.2 读器兼容评估与代码影响面」「6.2 R2 基于的输入结构（冻结给 R2 读）」）。这些是历史冻结快照，当前语义以现行文档与源码为准，但与本次结论一致。

### 1.3 客户端当前的派生（需迁移到服务端）

- **模型行。** `ModelRow` 同时带 `declaration`、`provider`/`model`/`route`、`effective`/`effectiveRoute`、`available`（生效含折叠）、`declaredAvailable`、`group`、`groupFolded`、`synthesized`、`aliases`/`fanIn`/`reach`、可选 `health`。`buildModelRow` 的 `declaredAvailable` 在 merged 行经 `declaredAvailableOf` 取最高优先级层声明，层行取本行 raw；`group` 取**本行 `declaration`** 的 `modelGroup ?? modelName`；`groupFolded` 只在生效声明行（merged 或 `source === effective.source`）且声明 true、生效 false 时为真；`health` 取 `effectiveRoute` 的 route 映射（`src/client/chunks/registry/registry-model.ts:163-204,335-348,580-631`；`docs/reference/client.md`「ModelRow」§3、「buildRegistryRows」§3；测试 `test/registry-model.test.ts:288-313,374-447,507-530`）。
- **详情可用性与组事实。** `model-detail.ts` 的 `effectiveGroupOf` 用生效赢家的 `modelGroup ?? modelName`；`availabilityFactsOf` 组合声明值 / 生效值 / 声明层 / 生效层 / `editable` / `readOnly` / `folded`（取 `row.groupFolded`）/ `group`（取 `effectiveGroupOf`）；`modelGroupFactsOf` 从合并快照的 `snapshot.models` 过滤同生效组成员，成员 `declaredAvailable` 用 `declaredAvailableOf`（赢家声明）、`declaredLayer`/`declaredPath` 取 `model.source`/`model.path`、`editable` 按请求空间收敛；`triggersOf` 把 `declaredAvailable === false` 的成员名按 `zh-CN` 排序；`opaque` 收集无声明成员；`groupTogglePlanOf` 按组员可写性产出多笔 `setAvailable` 计划、`blocked` 文案与说明（`src/client/chunks/registry/model-detail.ts:24-67,87-162,167-237`；测试 `test/registry-model-detail.test.ts:318-540`）。
- **详情与整组开关的消费。** `model-detail.tsx` 的 `ModelDetailBody` 消费 `availabilityFactsOf` / `modelGroupFactsOf` 渲染可用性开关、条件警告、成员行、触发者与整组按钮；`model-links.tsx` 的 `toggleGroup` 再次调用 `modelGroupFactsOf` + `groupTogglePlanOf`，有 `plan.edits` 才写，`blocked` 直接显示为错误（`src/client/chunks/registry/model-detail.tsx:73-157,248-343`；`src/client/chunks/registry/model-links.tsx:773-785`）。这些就是 #178 / #181 要搬到服务端、#177 要接管计划的客户端推导。
- **当前健康行的格式。** `healthByRoute` 是 `Record<string, RegistryHealth>`，键由客户端 `routeKey` 以 `${provider}/${model}` 拼接；`RegistryRow.health` 只是按路线字符串查表透传；别名行 / 池条目的 health 还可能在 `alias-detail.ts` 优先取链报告候选 health（`src/client/chunks/registry/registry-model.ts:271-274,441-443,494-520,536-577,629`；`src/client/chunks/registry/alias-detail.ts:84-90`；`docs/reference/client.md`「buildRegistryRows」§3）。这里存在与 resolve 的 `routeKey` 不同的拼接方式，若服务端沿用为健康映射键，provider 或 model 含 `/` 时有碰撞风险（`src/resolve/observations.ts:35-43`；`test/observations.test.ts:31-38`；catalog 的 fan-in 内部同样用 `${provider}/${model}` 标签，`src/catalog/alias-registry.ts:364-367`）。
- **已发现的派生不一致（不能原样搬进服务端 DTO）。** ① `ModelRow.group` 用本行 raw 声明的组（`registry-model.ts:622`），而详情与组成员用生效赢家的组（`model-detail.ts:49-51,144-162`）；当层行被覆盖且赢家换了 `modelGroup` 时，同一条行的 `group` 与 `effectiveGroupOf` 不同。② `AliasRow` 代码注释说 `pool` / `target` / `fanIn` 都按合并生效面求值（`registry-model.ts:134-137`），但实现里 `pool` / `target` / `selectedTarget` / `available` / `health` 都用本行 raw `declaration.targets` 求值，只有 `fanIn` / 关联路线用 `effective`（`:533-547,555-577`）；该行注释又说 `health` 是「本行 raw 池里选中 target 路线」（`:151-152`），而 `docs/reference/client.md`「buildRegistryRows」§3 把 `health` 列在按合并生效面求值的关联面里。③ `groupFolded` 只对生效声明行为真（`registry-model.ts:623`），被覆盖层行即使生效配置被组折叠也读不到折叠解释（要结合 `modelGroupFactsOf`）。服务端必须为每类行明确声明面与生效面的字段，不能用同一个 `group` / `health` 名在不同空间表达不同面。

### 1.4 写面：registry 编辑、整组开关与当前多请求写管线

- `RegistryEdit` 当前只有 7 种：`setAvailable` / `setSysPrompt` / `remapAlias` / `deleteAlias` / `deleteModel` / `addAlias` / `addModel`；`addModel` 字段不含 `modelGroup`（`src/control/types.ts:138-161`；`docs/reference/control.md`「RegistryEdit」§3）。`setAvailable` 只带 `modelName` 与布尔，服务端 `resolveEditFile` 经 `aliasRegistry.getModel(modelName, { cwd })` 解析生效模型声明（不是任意层行），内置 / 合成或无 `path` 拒绝，写入生效声明所在层文件；`applyRegistryEdit` 整层校验后原子写并 `invalidate()`（`src/control/registry-edit.ts:43-75,112-176,243-251`；`src/control/AGENTS.md` 关键符号表；`src/control/core.ts:104-109`）。
- 当前整组开关由客户端 `groupTogglePlanOf` 生成多笔 `setAvailable`，页面写管线 `registry-writes.ts` 按编辑逐笔 `applyRegistryEdit`（每笔一个 POST），有成功就回读一次，部分成功标 `partial`、失败逐行返回——没有跨编辑计划或拒绝，随后统一变更集要把 `plan → apply` 放到服务端（`src/client/ui-core/registry-writes.ts:63-133`；`src/client/chunks/registry/model-links.tsx:773-785`；`docs/reference/control.md`「RegistryEdit」；地图 [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)「Notes」「Decisions so far」）。
- 层空间的 `editable` 语义是客户端约定：模型行可写 = `!readOnly && row.source === effective.source`；组成员可写 = `!readOnly && (请求空间为 merged ? true : model.source === 该层 source)`（`model-detail.ts:54-67,120-162`）。但服务端 `setAvailable` 只按 `cwd` 解析生效声明，没有「层空间」参数；用户空间的整组关闭由客户端预先过滤掉非本层可写的成员再发多笔编辑（测试 `test/registry-model-detail.test.ts:421-435`）。若把整组计划搬到服务端，需要把「请求空间 / 作用域」也交给服务端计划，或明确一个组级意图如何按作用域挑选成员；否则部分写入 / 无法整组开启的判断无法由服务端一致给出。

### 1.5 既有地图与规格决策

- **#178 / #176 已定：** 关系规则（层、池、fan-in、触达、健康、问题谓词、查询）服务端一份；投影只消费同代合并快照与层投影，不重跑合并；健康只来自运行时失败台账，无观测面显式「未判定」并带不可用标志；`available` 与 `health` 两条轴；投影复用 resolve 既有健康规则与阈值（`available:false` 先判 `disabled`），不在 control 复制阈值、不读时钟；新增 `GET /agent-atelier/registry-view`；DTO 唯一形状由 control 公共面导出，浏览器只做 type-only 引用；不新增 Cordis 运行时服务、不持久化台账（地图 [#178](https://github.com/Golandro/dsh-agent-atelier/issues/178)「Decisions so far」「原任务范围与验收」；规格地图 [#176](https://github.com/Golandro/dsh-agent-atelier/issues/176)「Implementation Decisions」的关系投影读面与不撒谎条）。
- **#176 已定：** 模型行须含 `modelGroup` 折叠事实（成员、声明可用性、折叠触发事实）以支撑用户故事 5；有观测时 `active`/`degraded`/`disabled` 与阈值、注入时刻；无台账时健康缺席且标志不可用；不同空间一起用同一代。**#177 已定：** 统一变更集服务端 `plan → apply`，客户端不再拼 `setSysPrompt`、整组开关等小计划或循环直写；不新增编辑种类；旧 `/registry` 保留兼容。**#179 已定：** 继承投影与关系投影共享关系核心；内置 / 合成只读不伪造落点；不调用宿主装配。**#180 / #181** 分别还在研究宿主健康接缝与 DTO / 查询 / 迁移边界（地图 [#176](https://github.com/Golandro/dsh-agent-atelier/issues/176)「User Stories」「Implementation Decisions」；地图 [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)；地图 [#179](https://github.com/Golandro/dsh-agent-atelier/issues/179)；子票 [#180](https://github.com/Golandro/dsh-agent-atelier/issues/180)、[#181](https://github.com/Golandro/dsh-agent-atelier/issues/181)）。
- **现有文档口径的缺口。** `docs/learn/models.md`「健康度」的细节说 `available: false` 直接读 `disabled`、否则无记录 `active`，而摘要说「没有台账时不发明结论」；`docs/reference/resolve.md`「withAvailability」把无 `observations`/`now` 的调用定义为全 `active` 或 `disabled`。这是纯函数层的口径，并未声明「无观测面」的投影输出规则；地图 #178 的「无观测面时健康缺席」是投影层的额外门控，需要在实现时明确并把文档补清，避免实现者直接把 `withAvailability(snapshot, undefined, undefined)` 当投影结果（见 §2、§6）。

## 2. 两轴与折叠事实的精确定义

### 2.1 术语与定义

| 术语 | 精确定义 | 依据 |
| --- | --- | --- |
| 声明可用性 `declaredAvailable` | 一条模型声明里的原始 `available`（reader 对缺省补 `true`）。merged 行取**首层同名赢家声明**的值；project / user 层行取**本行所在层声明**的值；内置 / 合成条目没有任何层声明，读作缺席（JSON 可省略或 `null`，绝不能用生效值或 `false` 顶替）。 | `docs/reference/catalog.md`「readRegistryLayer」§3；`docs/reference/contract.md`「ModelDefinition」`ModelDeclaration`；`src/catalog/registry-file.ts:279-296`；`src/client/chunks/registry/registry-model.ts:335-348` |
| 生效可用性 `available` | 合并快照中同名模型条目的 `available`，**已含装载期 `modelGroup` 折叠**；层空间的层行也引用同名生效条目的值，而不是本行 raw 声明值。 | `docs/reference/catalog.md`「createAliasRegistryService」§3；`docs/reference/client.md`「ModelRow」§3；`src/catalog/alias-registry.ts:459-475` |
| 路线（route）与 `routeKey` | 精确的 `provider + model` 对；健康台账键是 `JSON.stringify([provider, model])`，只由这两个字段决定，条目名、别名、`modelGroup` 不参与。 | `docs/reference/resolve.md`「routeKey」§3；`src/resolve/observations.ts:35-43` |
| 生效组键 `group` | 生效赢家条目的 `modelGroup ?? modelName`；组成员是**合并生效快照**中所有生效组键相同的模型条目。组是模型条目维度，不是路线维度：同组可跨 provider / 路线，同路线也可分属不同组；别名不是组成员。 | `docs/reference/catalog.md`「createAliasRegistryService」§3；`docs/catalog/README.md`「心智模型与不变量」；`src/catalog/alias-registry.ts:239-247,459-475` |
| 原始声明组键 `declaredGroup` | 层行本行 raw 声明的 `modelGroup ?? modelName`。被覆盖的层行可能与同名生效赢家的组不同（工作区覆盖换组）；merged 赢家行的声明组键等于生效组键。 | `test/alias-registry.test.ts:319-333`；`src/client/chunks/registry/registry-model.ts:622` 与 `src/client/chunks/registry/model-detail.ts:49-51` 的差异 |
| 触发者（trigger） | 生效组内**赢家声明** `available === false` 的成员；它使整个生效组不可用。触发者的层是它赢家声明的层（`source` / `path`）；较低层被覆盖的 `false` 声明不是触发者；内置 / 合成条目没有层声明，永不成为触发者。 | `test/registry-model-detail.test.ts:332-343,382-399`；`src/client/chunks/registry/model-detail.ts:120-162`；`src/catalog/alias-registry.ts:459-475` |
| 折叠 / 生效禁用来源 | 绑定到**生效配置**而非某一行声明：生效 `available` 为 `false` 且赢家声明不是 `false`（存在组触发者）时是组折叠（`folded = true`，`effectiveDisabledBy = group`）；赢家声明自身为 `false` 时是声明关闭（`folded = false`，`effectiveDisabledBy = declaration`）。触发者自身是声明关闭；无声明可读的内置成员被同组触发者关掉时属于组折叠（`declaredAvailable` 缺席、`trigger = false`、`folded = true`）。当前客户端 `groupFolded` 只在生效声明行且声明 `true`、生效 `false` 时为真，语义比这里窄。 | `src/client/chunks/registry/registry-model.ts:623`；`src/client/chunks/registry/model-detail.ts:39-42,54-67,113-118`；`test/registry-model-detail.test.ts:391-399`；`src/catalog/alias-registry.ts:466-474` |
| opaque 成员 | 生效组内没有可读层声明的成员（内置 / 合成），`declaredAvailable` 缺席；`readOnly = true`；永不触发，但可被同组其他成员的触发者折叠（见 §1.1 的 `dsh-default` 边界）。 | `src/client/chunks/registry/model-detail.ts:107-109,159`；`src/contract/types.ts:187-193`；`src/catalog/alias-registry.ts:175,218-237` |
| 观测面（health observation surface） | 宿主能否提供一个当前 `ChainObservations` 与注入时刻 `now` 且读取成功。**ready / 可用**：有观测提供者且读取成功，即使 `routes` 为空（空台账）；**unavailable**：未挂载（或没有注入时刻）；**error**：读取失败 / 形状漂移等（#180 建议把未挂载与读取失败分开）。ready 与不可用 / error 是不同状态，不能合并；后两者都不输出 health。 | 地图 [#178](https://github.com/Golandro/dsh-agent-atelier/issues/178)「Decisions so far」；子票 [#180](https://github.com/Golandro/dsh-agent-atelier/issues/180)；`docs/research/2026-12-20-host-failure-ledger-health-seam.md`「2. 直接回答」「5.3 缺失 / 空 / 失败 / 有观测的状态语义」；`src/dsh/host/summon.ts:235-240,374-384` |
| 观测时刻 `observedAt` | 宿主注入、用来判定限流窗口的 epoch ms；同一请求、所有路线共用一个时刻，使同一输入产生同一答案。投影本身不读时钟，也不把时刻写进快照。 | `docs/reference/resolve.md`「withAvailability」§3-§4；`docs/research/2026-10-23-r2-load-control-failover.md`「3.1 新增的纯数据形状」；`src/resolve/observations.ts:89-99` |
| 运行时条件（per route） | 忽略 `available` 时，一条路线的台账结论：无记录或未达阈值 ⇒ `active`；`failures >= 2` 或窗口内 `rateLimitStreak >= 3` ⇒ `degraded`。它不是最终 `health`（没有 `disabled` 取值）。 | `src/resolve/observations.ts:61-99`；`src/resolve/model-chain.ts:345-364` |
| 最终 `health` | 当观测面可用时，对每个生效模型条目：`available === false` ⇒ `disabled`（优先，不查台账）；否则取其路线的运行时条件（`active` / `degraded`）。观测面不可用时没有最终 `health`（缺席）。它在语义上按条目呈现，但运行时条件按路线共享。 | `docs/reference/contract.md`「ChainObservations」§3；`docs/reference/resolve.md`「withAvailability」§3；`src/resolve/observations.ts:89-99` |
| 生效声明行 / 可写性 | 本行展示的声明是否为合并赢家声明：merged 行恒为真，层行当 `source === effective.source` 为真。`readOnly` 由 `isReadOnlyModelEntry(effective)`（`built-in` 或无 `path`）给出；`editable` 是当前空间下本行 / 本组成员能否由单条 `setAvailable` 写入生效声明层（`!readOnly` 且（merged 或 `source === effective.source`））；服务端 `applyRegistryEdit` 仍只按 `cwd` 解析生效模型，不含「层空间」参数。 | `src/client/chunks/registry/model-detail.ts:54-67,120-162`；`docs/reference/control.md`「isReadOnlyModelEntry」；`src/control/registry-edit.ts:112-176`；`src/control/model-entry.ts` |

### 2.2 两轴与折叠的完整情况表

下表列的是**关系投影 DTO 应呈现**的语义（不是要求改动 `withAvailability` 的纯函数约定）。所有行的 `health` 都以根级观测面标志为前提：根级非 `ready`（`unavailable` 或 `error`）时最后一列健康一律缺席。为便于阅读，下表把 ready 写成 `available`，对应 #180 的 `ready`。

| 场景 | 根级观测面 | 生效 `available` | 条目 `health` | 必须同时给出的事实 / 说明 |
| --- | --- | --- | --- | --- |
| 观测面不可用：提供者未挂载、读取失败、无注入时刻 | 非 ready（`unavailable` 或 `error`；可带 #180 定义的机器原因 / code） | 任意（`true` / 自身声明 `false` / 组折叠 `false`） | **缺席**；配置停用的条目也不得输出 `disabled` 作为 health | 配置事实照常：`available`、`declaredAvailable`、`folded`/`effectiveDisabledBy`、组事实。客户端健康显示「未判定」；配置停用由配置轴显示，不是 health。 |
| 观测面可用、台账为空（`routes: []`）、条目可用 | `available` + `observedAt` | `true` | `active` | 空台账是合法观测结论，不得显示「未判定」；用根级标志与 `observedAt` 与无观测面区分。 |
| 观测面可用、空台账、条目生效停用（自身声明 `false` 或组折叠） | `available` + `observedAt` | `false` | `disabled` | `declaredAvailable` + 生效禁用来源 / 组事实解释原因；`disabled` 命中 `healthOf` 第一分支，不查台账。 |
| 观测面可用、同路线有 1 次同类失败（未达阈值） | `available` + `observedAt` | `true` | `active` | 阈值只由 resolve 判定（不在 control 复制）；客户端不从原始计数推导。 |
| 观测面可用、同类失败 ≥ 2 次 | `available` + `observedAt` | `true` | `degraded` | 同上；健康不改变 `available`、不丢行、不重排。 |
| 观测面可用、连续限流 ≥ 3 且在窗口内（`now - rateLimitSince <= 60000`，含边界） | `available` + `observedAt` | `true` | `degraded` | 窗口判定需要注入的 `observedAt`；同一请求所有路线共用该时刻。 |
| 观测面可用、连续限流 ≥ 3 但窗口已过 | `available` + `observedAt` | `true` | `active` | 过期 streak 视作恢复；失败计数条件仍可判 `degraded`。 |
| 观测面可用、台账有高失败计数、但条目生效 `available: false` | `available` + `observedAt` | `false` | `disabled` | 配置开关优先，不查台账；不写回 `available`；同路线其他可用条目仍使用该路线记录（见下一行）。 |
| 观测面可用、组内一条触发者声明 `false`、另一条声明 `true` 被折叠 | `available` + `observedAt` | 两条都 `false` | 两条都 `disabled` | 触发者：`declaredAvailable = false`、`folded = false`、`effectiveDisabledBy = declaration`，本人是 `triggers` 成员且带声明层；被折叠者：`declaredAvailable = true`、`folded = true`、`effectiveDisabledBy = group`，组事实列出触发者名字与层。 |
| 观测面可用、同路线两条目：A 生效可用、B 生效停用 | `available` + `observedAt` | A `true`、B `false` | A = 路线运行时条件（`active` / `degraded`），B = `disabled` | 台账只看路线：A、B 共享路线失败记录；最终 `health` 逐条目加上配置门。若 A 也被组折叠则 A 同样 `disabled`。 |
| 观测面可用、同路线两条目都生效可用 | `available` + `observedAt` | 都是 `true` | 两条相同（共享路线记录的 `active` / `degraded`） | `routeKey` 只含 `provider` / `model`，不含条目名或别名；端点 / 模型 id 含 `/` 不改变键。 |
| 观测面可用、别名行 / 池条目 | `available` + `observedAt` | 由池与目标条目生效 `available` 决定 | 别名行：生效选中目标的 health；没有生效选中目标时**缺席**（此时不是「未判定」，而是无路线可判）。池条目：目标模型存在时取其模型 health（可为 `disabled`）；`unknown-model` 无 health | 别名没有独立配置开关 / 独立 health；池的 `selected` 只按配置顺序选第一个生效可用目标，health 不参与重排；`degraded` 的运行时后置只在链解析引擎 / 链报告中发生。 |
| 观测面不可用、别名行 | 非 ready（`unavailable` 或 `error`） | 任意 | 全部别名 / 池条目缺席 | 即使别名配置可用也不输出 `active`。 |
| 观测面可用、内置 / 合成成员（opaque）在同名组内 | `available` + `observedAt` | 通常 `true`；若有同组触发者则为 `false` | 同条目规则；被折叠时报 `disabled` | `declaredAvailable` 缺席或 `null`、`trigger = false`、`opaque` 包含它；若其生效被组折叠，`folded = true`、`effectiveDisabledBy = group`。不得用「内置恒 `available: true`」跳过折叠推导。 |
| 观测面可用、层空间的被覆盖行（raw 声明与赢家不同） | `available` + `observedAt` | 赢家生效值，不是本行 raw 值 | 按赢家生效条目 / 生效路线给出；本行 raw 声明的 route 不决定健康 | 行声明面保留本行 raw `declaredAvailable` / `declaredGroup` / 声明 route；生效面给 `effective` / `effectiveRoute` / 生效组与 health；`effectiveDeclaration = false` 时 `editable = false`。 |

补充规则：

- **`health` 的缺席有两种原因，必须能区分。** 根级观测面不可用：所有 health 缺席；根级可用但对某行无路线可判（别名没有生效选中目标、池条目 `unknown-model`）：该行 health 缺席。`healthLabel(undefined)` 当前统一渲染「未判定」，迁移后 UI 必须先看根级标志，不能把「无选中目标」也说成「未判定」；同理，根级不可用时配置停用仍应在可用性区显示「停用」，不能写成 health `disabled`。
- **`available: false` 的条目是否参与路线观测。** 记录器不按 `available` 过滤，它只按运行时信号的路由记录（`src/control/failures.ts:195-233`）；但条目停用后不会被链解析选中（`src/resolve/model-chain.ts:237-240`），因此通常不再产生新失败。它自己的 health 因配置优先直接 `disabled`、不查台账，但**不会清空、屏蔽或重置**该路线的既有记录；同路线可用兄弟与日后重新启用的条目继续看到同一记录（测试 `test/observations.test.ts:63-67,93-103`）。本次研究不改变失败分类、阈值、记录或重置语义（地图 #178 Out of scope）。
- **「是否只按路线计算健康」的准确答案。** 失败计数、限流窗口与阈值判定只按路线一份；但呈现的 `health` 最终值还读取条目生效 `available` 得 `disabled`，所以对外不要只暴露一个 `Record<routeKey, RouteHealth>` 让客户端再合并配置：同路线两个条目可以一个是 `disabled`、一个是 `degraded`，而且 `disabled` 是逐条目的。服务端应给每个条目 / 池条目最终 health；如果内部需要复用，可先算「路线 → 运行时条件」，再按每条目生效 `available` 门控。
- **别名池的 `selected` 不因健康重排。** 当前关系投影 `evaluatePool` 只按声明顺序和生效 `available` 选第一个可用目标（`src/client/chunks/registry/registry-model.ts:494-520`）；链解析引擎才会在注入台账后把同池 `degraded` 候选整体后置（`docs/reference/resolve.md`「resolveModelChain」；`src/resolve/model-chain.ts:350-364`）。关系投影的 `selected` 是配置轴事实，健康是并排注解；若 UI 需要运行时首选顺序，应消费链报告，而不是让 relation projection 重排或让客户端再算一次池序。
- **`now` 缺失的处理。** 投影契约推荐把「缺注入时刻」视为观测面非 ready（根级 `unavailable` 或按 #180 的原因分类），而不是拿缺失 `now` 调 `withAvailability` 得出「限流未判定所以可能 `active`」的结论；纯函数 `withAvailability(snapshot, observations, undefined)` 的既有行为保持不变（缺 `now` 不判限流），但那是调用方已知自己在做什么的底层语义，不适合对外 DTO 冒充完整观测。若 #180 选择暴露更细的「有观测但无时钟」原因，也应在机器标志里区分，不改变健康值规则。

## 3. DTO 所需字段与标志（语义建议；最终形状归 #181）

本节给的是服务端关系投影必须能表达的**机器事实 + 标志**；字段命名可随 #181 的 DTO 契约调整，但语义缺失会导致客户端重新推导或把缺证据说成健康。

### 3.1 响应级

| 事实 | 建议字段 / 取值 | 要求 |
| --- | --- | --- |
| 健康观测面状态 | `healthObservation`：建议按 #180 采用三态 `state`——`ready`（带注入时刻） / `unavailable`（未挂载） / `error`（读取失败 / 形状漂移，可带机器 `code`）；#181 若用顶层 `health.available` 布尔，至少要能区分 ready 与未判定，推荐保留三态 | 必填；非 ready 必须与空台账（ready）区分；未挂载与读取失败不要混同（运维 / 客户端可区分）；`code` 用稳定机器码，不返回译文、不把原因文本当语义。 |
| 注入时刻 | `healthObservation.observedAt`（或 #180 建议的 `at`；epoch ms，仅 ready 态） | 必填于 ready 态；与所有行健康判定同一时刻，由台账所有者产生 / 注入，不在快照持久化、不由投影读时钟。 |
| 可选去重组事实 | 例如 `groups: Record<groupKey, GroupFacts>`，行上 `group` 引用其键 | 若采用去重集合，返回结果中出现的每个模型行所需组事实都要可取到（包含未命中查询过滤的同组成员）；若内联到行上也必须语义相同。组事实不含最终 health 以外的译文。 |

### 3.2 模型行事实

| 事实 | 建议字段 | 精确定义 / 约束 |
| --- | --- | --- |
| 路线身份 | `route: { provider, model }`（或与 `routeKey` 等价的无歧义规范键）；显示用字符串另给 | 不能把 `` `${provider}/${model}` `` 拼接字符串当作健康 / 组 / 关联的身份键（`provider` 或 `model` 可含 `/`）。`effectiveRoute` 同理；health 绑定**生效路线**。 |
| 生效可用性 | `available`（布尔，沿用现有行字段名） | 合并快照同名字生效条目的 `available`，已含组折叠。 |
| 本行声明可用性 | `declaredAvailable`（布尔；无声明时缺席或 `null`） | merged 行 = 首层赢家 raw 声明；层行 = 本行 raw 声明；内置 / 合成无声明 → 缺席 / `null`，绝不用 `available` 顶替。 |
| 生效组键 | `group`（字符串） | 生效赢家 `modelGroup ?? modelName`，用于折叠、组事实查询与整组意图；不要让 merged / 层空间同名 `group` 表达不同含义。 |
| 原始声明组键 | `declaredGroup?`（字符串；层行有需要时给） | 本行 raw 声明 `modelGroup ?? modelName`；与 `group` 不同时 UI 可如实展示声明面，不重算赢家组。 |
| 生效禁用来源 / 折叠 | `effectiveDisabledBy` 取 `null`、`declaration` 或 `group`（建议）；等价布尔 `folded = (effectiveDisabledBy === group)` | `null` ⇔ 生效可用；`declaration` ⇔ 赢家声明 `false`（该成员自身是触发者）；`group` ⇔ 赢家声明不是 `false` 但组有触发者。这是**生效配置**的事实，对被覆盖层行、opaque 内置成员同样成立。若保留旧名 `groupFolded`，必须明确其新语义或至少在 DTO 同时提供上述精确事实，避免沿用现客户端只对生效声明行为真的窄义。 |
| 声明 / 生效层身份 | 声明面 `source`/`path`；生效面 `effective.source`/`effective.path`；`effectiveDeclaration` | `effectiveDeclaration = merged 为真，或层行 source === effective.source`；用于区分「本行声明是赢家」与「被覆盖」；`editable = !readOnly && effectiveDeclaration`（相对当前行空间；若 DTO 同时给多空间副本则各自求值）。 |
| 只读 / 可写 / 问题谓词 | `readOnly`、`editable`、`hasIssues`（或服务端问题谓词结果） | `readOnly` 由 `isReadOnlyModelEntry(effective)` 给（`built-in` 或无 `path`）；`hasIssues` 当前口径为 `declaredAvailable` 为 `false` 或 `!effective.available`（见 `docs/reference/client.md`「ModelRow」§3）；均为机器布尔，不由 UI 从其他字段拼。 |
| 组事实引用 | `groupFacts` 或 `groups[group]` | 字段见 §3.3；include 触发者层与成员可写性。 |
| 最终健康 | `health?` 取 `active`、`degraded` 或 `disabled` | 仅当根级 `healthObservation.available === true` 可存在；模型行此时必有；对应生效条目 / 生效路线。根级不可用时必须缺席。 |

补充：层空间的 `provider` / `model` / `route` 仍是本行声明面（用于展示声明原文和层差异），而 `available`、`effective`、`effectiveRoute`、组事实、`health` 是生效面；这要成为 DTO 文档化规则而不是客户端默认猜测。服务端也不该把 raw 声明 route 的健康塞进生效路线字段。

### 3.3 组事实（`GroupFacts` / 成员事实）

| 事实 | 建议字段 | 精确定义 |
| --- | --- | --- |
| 组键 | `name` | 生效组键 `effective.modelGroup ?? effective.modelName`；组事实只按生效集合计算，不受请求空间影响（除成员 `editable`）。 |
| 组可用性 | `available`（布尔） | 生效组当前是否可用；由组成员生效可用性决定（现有折叠下任一赢家声明 `false` 即整组 `false`；单成员组自身声明 `false` 也算组不可用）。不要用客户端 `row.available` 代替——如果是去重组事实，应服务端给出同一代值。 |
| 成员列表 | `members`（完整） | 合并生效快照中全部同生效组成员；不得因查询过滤而截断（否则从列表行打开详情时组成员的「整组」解释不完整）。顺序须确定性、与语言无关（例如合并快照声明顺序或码点序）；客户端若需本地化排序可自行做展示排序。 |
| 成员事实 | `modelName`、路线身份、`declaredAvailable`（布尔或 `null`）、`declaredSource` / `declaredPath?`、生效 `available`、`effectiveSource` / `effectivePath?`、`trigger`、`folded`、`readOnly`、`editable` | 成员 `declaredAvailable` 是赢家声明值（`declaredAvailableOf` 语义）；`declaredSource`/`declaredPath` 是赢家声明层（对声明型成员即 effective 层，opaque 为无）；`trigger = declaredAvailable === false`；`folded` 同 §3.2 生效折叠判定；`readOnly` 同模型行；`editable` 按本次请求 `space`（merged：`!readOnly`；project/user：`!readOnly && effectiveSource === 该层 source`）计算。 |
| 触发者列表 | `triggers`: 成员名 + 层引用（`source`、`path?`）+ 可选路线 | 只收赢家声明 `false` 的成员，带它能解释的声明层；结构化给出，避免客户端从 `members` 过滤再算 `triggersOf`。服务端排序确定性；客户端展示可本地化排序。覆盖层的低层 `false` 不进 `triggers`。 |
| 无声明成员 | `opaque`（名字列表） | `declaredAvailable` 缺席（内置 / 合成）的成组成员；`trigger` 恒 `false`；可能被同组其他触发者折叠。 |
| 请求空间可写 / 目标 | 成员 `editable` + 声明的 `source`/`path`（或统一 write-target 事实） | 支撑 UI 预览「从这里整组关闭 / 开启会写哪些成员、哪些只读或更高层写不到」。实际落盘计划与拒绝仍由 #177 基于当前磁盘重新求值，不把投影当提交依据。 |

组事实不应包含：本地化后的按钮文案 / `blocked` / `note` 句子（当前 `groupTogglePlanOf` 的 `t(...)` 产物）、字体颜色或 UI 状态。成员排序与触发者列表可以服务端给稳定机器顺序，语言排序留给客户端翻译层（现有 `triggersOf` 按 `zh-CN` 排序是展示选择，不应成为服务端机器语义）。

### 3.4 别名行与池条目

- 别名是纯指针：没有独立 `available` 开关，也没有独立健康记录；其配置状态是池选择的投影（`dangling`、`disabled`、`hasIssues`、`pool` 各目标状态）。池 `selected` / `not-reached` / `disabled` / `unknown-model` 只按**生效池**的声明顺序和生效 `available` 判（`docs/reference/client.md`「buildRegistryRows」§3；`src/client/chunks/registry/registry-model.ts:494-520`）。
- 推荐服务端统一：**生效面字段（含别名行 `health`、`available`、池选择）按合并后生效别名求值**，层空间的原始声明池若要展示，另给明确的 raw 字段或保留 `declaration` 原文，不把 raw 和生效混进同名字段。这样可消除 §1.3 ② 的当前不一致（`registry-model.ts:533-577` 用 raw 池算 `pool` / `target` / `available` / `health`，而 `AliasRow` 注释与 `docs/reference/client.md`「buildRegistryRows」§3 把它当生效面）。
- 健康字段：根级 `healthObservation.available === false` 时，别名行与所有池条目都不出现 health。根级可用时：别名行 `health` = 生效选中的目标模型条目 health（该目标必是生效可用，故为 `active` 或 `degraded`）；没有选中目标（全是被组折叠 / 自身停用 / 未知模型）时别名行 `health` 缺席，并由池状态与 `disabled` / `dangling` 解释；池条目若目标模型存在给其模型 health（包括 `disabled`），`unknown-model` 不给。不要为了「每条行都有 health」而在无选中目标时发明 `disabled` 或 `active`。
- 别名行 health 的展示与「无选中目标」缺席要靠根级标志和池状态区分：根级不可用 → 未判定；根级可用且无选中目标 → 无路线可判，不应渲染成未判定。

### 3.5 客户端保留 / 删除

| 客户端现状 | 处置 |
| --- | --- |
| `declaredAvailableOf`、`effectiveGroupOf`、`availabilityFactsOf`、`triggersOf`、`modelGroupFactsOf` | 删除推导；改为读取投影行 / 组事实；仅保留翻译 helper 与展示排序。 |
| `ModelRow.groupFolded`、`group`（raw 声明）与 `effectiveGroupOf` 的双口径 | 由服务端 `group`（生效） / `declaredGroup` / `folded` / `effectiveDisabledBy` / 组事实替换；客户端不再比较 `source` 或声明值来推折叠。 |
| `evaluatePool` 的配置选择、`targets` / `pool` / `disabled` / `hasIssues` 与 `healthByRoute` 查表 | 规则迁移到服务端关系投影；`healthByRoute` 不再作为最终形状（至少不能再用 `${provider}/${model}` 拼接键映射，也不能只给路线映射让客户端与 `available` 合并）。 |
| `groupTogglePlanOf` 与 `toggleGroup` 的 `plan.edits` 生成、`blocked` / `note` 文案 | 计划与拒绝归 #177 服务端；客户端只提交组级意图（或服务端扩展后的编辑）并渲染机器拒绝键 / 参数；若 #177 暂不接组级意图，此遗留必须在 #177 / #187 明确，不得悄悄保留为「客户端计划」。 |
| `healthLabel` / `registryLayerLabel` / `layerRelationLabel` / `poolStateLabel`、视图状态、编辑器 / 面板局部交互 | 保留（文案翻译与排序是客户端职责）；健康文案要按根级 `healthObservation` 与行 health 共同消费，不能把无面或无目标的缺席一律猜成未判定。 |


## 4. 备选方案与权衡

### 4.1 无观测面时的 health 表达

| 方案 | 做法 | 优点 | 代价 / 判断 |
| --- | --- | --- | --- |
| A1（推荐） | 根级观测面标志：不可用时所有行 `health` 缺席（即使 `available: false`）；可用时调用既有健康规则，包含 `disabled` | 保持两轴分开；不把缺证据说成 active/degraded/disabled；保留既有 `RouteHealth` 与地图验收里的四态（缺席 / active / degraded / disabled）；实现只需在投影层门控，不改 resolve 阈值 | 投影必须显式携带根级标志与 `observedAt`；客户端必须按根级标志区分「未判定」与「无路线可判」；UI 需把配置停用与健康未判定分开展示 |
| A2 | 无观测面时仍调用 `withAvailability(snapshot, undefined, undefined)`，输出 active / disabled | 实现省事、复用现成函数 | 直接违反地图 [#178](https://github.com/Golandro/dsh-agent-atelier/issues/178)「无观测面时健康缺席」与「健康只来自运行时失败台账」；会把无证据的 enabled 条目报成 active，是必须避免的缺陷 |
| A3 | 无观测面时仅对 `available: false` 输出 `disabled`，其余缺席 | 保留了现成健康规则中不依赖台账的一支；配置停用可见 | 同一字段的在场有两种来源，需要额外每值 provenance；容易让消费方把「有 disabled」误读为观测面存在；客户端仍要从配置轴看停用，收益有限。除非产品明确要求，不采纳 |
| A4 | 从投影 health 值域去掉 `disabled`，只输出 active / degraded（运行时），停用完全由配置轴表达 | 语义最纯的运行时健康；不会重复配置轴 | 与既有 `RouteHealth`、`healthOf` 第一分支和地图验收的「disabled」态冲突；所有消费方（行、池、以后可能的链报告）都要自己合并两轴，规则分叉；若未来要改属于契约变更。当前不采纳 |

### 4.2 组折叠事实与触发者

| 方案 | 做法 | 优点 | 代价 / 判断 |
| --- | --- | --- | --- |
| B1（推荐） | 服务端给完整组事实：生效组键、成员、触发者（名字 + 声明层）、opaque、折叠 / 禁用来源、按空间可写性；客户端只翻译文案与展示排序 | 满足地图 #178 / #176 的「解释由服务端统一给出」；覆盖层行也能拿到完整成员与触发层；删除客户端 `modelGroupFactsOf` / `triggersOf` / `effectiveGroupOf` | DTO 变大；若逐行内联会重复，建议按组去重或行引用组键；需要把 `group` 与 `declaredGroup` 区分清楚 |
| B2 | 只给 `triggers` 名字数组与 `group.available`，成员详情仍由客户端从 raw 快照拼 | DTO 小 | 无法回答「哪个组员在哪个层声明 false」；仍逼迫客户端重算成员与可写性；整组开关预览无法服务端化；不满足工单 |
| B3 | 继续由客户端从 `ControlSnapshot` 推导，投影只加 health | 改动最少 | 违反地图 #178「关系规则只在服务端一份」与 #176 共享关系核心决策；客户端 `ModelRow.group` 的 raw 与 `effectiveGroupOf` 已经出现口径分歧，继续保留会扩大漂移 |

### 4.3 整组开关计划归谁

| 方案 | 做法 | 优点 | 代价 / 判断 |
| --- | --- | --- | --- |
| C1（推荐） | 统一变更集（#177）接受组级意图 / 作用域，服务端按当前磁盘重新求值组成员、触发者、可写性与整组开 / 关约束，返回规范化编辑 / 机器拒绝；投影只给读事实 | 客户端不拼计划；服务端能拦截「开启时有一条触发者在更高层写不到」这类只有整组视野才能判的拒绝；与 #177 `plan → apply` 单一接缝一致 | 需要 #177 / #187 定「组级意图」放在变更集请求的哪一层（不一定是新低层 `RegistryEdit` 种类，可以是计划指令）；要定义请求空间如何影响可写成员 |
| C2 | 投影同时返回可直接提交的 `setAvailable` 编辑列表与 `blocked` | 客户端简单 | 投影是读面、可能过期；计划与拒绝不是数据驱动重新求值；同一规则在投影和变更集各算一次；违反 #177「落盘前按当前磁盘重新计划」精神。即使保留作提示，也不能作为提交依据或唯一拒绝来源 |
| C3 | 客户端继续用投影事实选择成员并发一组 `setAvailable` 给变更集逐条校验 | 改动少 | 若触发者在不可写层，客户端可只发可写成员，服务端若只逐条校验会放行并留下整组仍停用的半成品；若客户端负责拦下，又与「计划与拒绝规则只归服务端」冲突。除非 #177 明确接受「客户端组语义 + 服务端逐条校验」，否则不采纳 |

### 4.4 层空间的别名池面

| 方案 | 做法 | 判断 |
| --- | --- | --- |
| D1（推荐） | 层空间行保留 raw 声明原文（`declaration`、`declaredAvailable`、`declaredGroup`）作为声明面；`pool` / 选中目标 / `available` / `health` / `fanIn` / `reach` 统一在生效面求值；若确要展示本层声明的池，使用单独命名的 raw 字段 | 与 `docs/reference/client.md`「buildRegistryRows」§3 的关联面按生效面口径一致；消除现客户端 raw / effective 混用；服务端计划与 `setAvailable` 解析也按生效声明，天然一致 |
| D2 | 沿用现客户端：层行 `pool` / `target` / `available` / `health` 按 raw 池，`fanIn` 按生效别名 | 保留 raw 池展示，但 `health` 的解释变成「本层声明池里选中目标的健康」而不是实际生效别名会命中的目标；与文档口径和模型行按生效路线给 health 不一致；容易在覆盖别名详情里误导「当前会去哪条路线」。不推荐作为服务端 DTO 语义 |

## 5. 推荐方案（落到 #178 / #177 / #179 的边界）

### 5.1 健康投影（#178 消费 #180 的输入）

1. **输入三态（与 #180 对齐）。** control 关系投影接受 #180 定义的只读观测输入（推荐注入闭包），语义必须能区分：`ready`（`observations` + 注入时刻，包括 `routes: []` 空台账）、`unavailable`（未挂载 / 无注入时刻）、`error`（读取失败 / 形状漂移）；后两者都不输出 health，且不应使投影路由整体失败（把失败与未挂载区分开）。投影不读时钟、不持久化、不缓存健康到快照。
2. **只在可用态调用既有规则。** 可用态复用 resolve 的 `withAvailability`（或等价的同源调用；不在 control 复制阈值）对生效快照模型计算条目 health：生效 `available: false` 先判 `disabled`；否则失败计数 / 限流窗口判 `degraded` / `active`；`now` 用同一 `observedAt`。不可用态不输出任何 `health`（包括不输出 `disabled`），根级标志说明不可用。空台账走可用态，得到 `active` / `disabled`。
3. **根级标志与时刻。** 回答根级始终给出健康观测面状态（建议按 #180 三态）；ready 态携带注入时刻（`observedAt` / `at`，epoch ms）。空台账（ready）与 unavailable / error 必须可区分；error 可带机器码，不翻译。
4. **逐条目最终值，不发送让客户端合并的路线 health 映射。** 模型行 / 池条目的 `health` 是服务端最终值；同路线共享运行时条件，但 `disabled` 是逐条目门控的结果。不要让客户端拿 `healthByRoute` 与 `available` 再算；若过渡期保留映射，键必须无歧义且客户端不能成为规则所有者，推荐直接移除。
5. **别名行健康。** 根级可用时别名行取生效选中目标模型条目的 health；无生效选中目标则缺席，不发明 `disabled` / `active`；池条目按目标模型存在与否给模型 health；根级不可用全部缺席。池的配置选中不因 `degraded` 重排（运行时后置留给链报告）。
6. **不写回、不改行、不参与写拒绝。** 健康是临时读视图，绝不写回 `available`，不丢行、不重排；统一变更集计划 / 拒绝只按配置可用性与写规则，不因 `degraded` 拒绝或改写路由选择。

### 5.2 折叠 / 声明事实与共享关系核心

1. **服务端统一派生。** 从同代合并快照与层投影派生：每模型行的 `declaredAvailable`（按行空间定义）、`declaredGroup`（需要时）、`available`（生效）、`group`（生效）、`effectiveDisabledBy` / `folded`、`effectiveDeclaration`、`readOnly`、`editable`、`hasIssues`；以及组事实（成员、触发者含层引用、opaque、组可用性、按空间可写性）。不重跑层合并 / 折叠；合并与折叠仍是 catalog 唯一实现。
2. **触发者 = 生效赢家声明 `false`。** 触发者列表带成员名与赢家声明层 `source` / `path`；被覆盖层的 raw `false` 只是该行的声明事实，不进触发者。`folded` / `effectiveDisabledBy` 描述生效配置，适用于被覆盖层行与 opaque 成员；不要复用现客户端窄义 `groupFolded` 而不说明。
3. **组键单源。** `modelGroup ?? modelName` 必须只有一个定义。建议把 catalog 的 `modelGroupOf`（或等价纯函数）作为明确的跨域公共入口导出（按仓库纪律同步 `src/catalog/AGENTS.md`、docs/README 子入口 / 导出文档与守卫），或由 catalog 在既有读面提供等效已算好的组键；禁止 control、client 各写一份默认规则。若实现选择临时在 control 计算，须在文档 / 测试中记录这是待收口的重复规则，而不是无声第二实现。
4. **稳定顺序、无语义译文。** 组事实、触发者与成员顺序使用确定性机器顺序（不依赖语言环境）；现有客户端触发者按 `zh-CN` 排序是展示行为，可留给客户端翻译层做。组事实 / 行数据不包含最终文案、`blocked` / `note` 句子或颜色。
5. **空间维度。** 组事实成员、触发者与组可用性不随请求空间变；成员的 `editable`（以及行的可写目标）按请求空间计算，口径与现单条开关 / 整组写入一致（merged：非只读；project / user：只可写生效声明落在本层的成员）。这与服务端 `setAvailable` 只按 `cwd` 解析生效层存在接口差异，交付 #177 时需对齐（见 5.3）。

### 5.3 与统一变更集 #177 的边界

- **投影提供（读事实）：** 生效组键、完整成员、触发者及层引用、opaque、成员声明 / 生效可用性、`readOnly`、请求空间 `editable`、声明层与路径、行 / 池的配置事实与健康（健康不参与写决策）。这些事实用于 UI 展示「当前为什么停用 / 会涉及哪些成员 / 哪些只读或更高层」。
- **投影不提供（写权威）：** 不返回作为提交依据的编辑列表、不保证 `blocked` 结论永久有效、不负责 `apply` 时重新校验。投影可以辅助展示，但一律以统一变更集的计划回答为准。
- **变更集提供（计划与拒绝）：** `plan` 从当前磁盘重新读取并求值，接受组级意图（关闭 / 开启 + 作用域）时由服务端决定展开成哪些既有 `setAvailable` 编辑，并给出整集的机器拒绝（稳定码 / 诊断键 / 参数）；`apply` 再重新计划，任一拒绝阻断整集。以下只有整组视野才能判的拒绝必须归服务端：开启组时存在写不到的触发者（更高层 / 只读 / 无项目层 / 内置）、组名不存在、请求的层作用域下无可写成员、组成员或触发者在预览后因磁盘变化而改变等。
- **客户端不拼小计划。** 客户端的 `groupTogglePlanOf`、翻译后的 `blocked` / `note`、在 `model-links.tsx` 中把 `plan.edits` 交给多请求写管线的路径都应移除；客户端发送组意图（或服务端返回的规范编辑）并渲染服务端拒绝。单条开关可以继续是客户端发一条 `setAvailable` 意图，但计划 / 拒绝仍归服务端。
- **跨地图需决策的点（显式建议）：** 地图 #177 已定「不新增编辑种类」以及「客户端不再拼写整组开关等小计划」。这两条只有引入变更集的**计划层组意图 / 指令**（内部展开为既有 `RegistryEdit`，不改变底层 7 种编辑种类）或由服务端计划端点产出待提交编辑才能同时满足。若 #177 / #187 选择不引入任何组级意图，则应明确接受「客户端基于服务端读事实选择成员、服务端逐条校验」的残余逻辑，并说明如何阻止整组开启只清一半的拒绝；不能默不作声地保留当前客户端计划。本票建议在 #177（及 #187 研究）里把这一点作为待决项定下。
- **无健康参与写。** 写拒绝、只读、补丁与可用性切换只依据配置 / 生效层 / 规则；`degraded` 从不是写拒绝理由（地图 #178 Out of scope：不修改可用性折叠、失败策略、持久化台账）。

### 5.4 与提示词继承投影 #179 的边界

- **共享关系核心应提供给 #179 的静态事实：** 模型身份 / 路线、层声明与生效声明（含声明 / 生效可用性和组折叠事实）、只读 / 可写落点（与写面 `resolveEditFile` / `isReadOnlyModelEntry` 同源）、别名与 fan-in / 触达 Agent 的关联事实、稳定确定顺序。若 #179 的模型行需要展示可用性或组状态，可直接复用同一组事实，不要另写推导；若该 UI 暂不展示健康，投影不携带失败台账 / `now` / `health`。
- **不共享的：** 健康（运行时、依赖宿主观测面与时钟，属于 #178 的扩展装饰；`/prompt-preview` 的宿主装配产物与降级档属于独立读面，绝不混入继承投影）。
- **可写落点规则：** #179 的「可写落点」与 #177 的写适配器、#178 的 `editable` 应共用同一解析规则（生效声明层；内置 / 合成只读无落点；无项目层时 project 层不可用）。当前 `resolveEditFile` 在 control 内私有，`isReadOnlyModelEntry` 已是浏览器安全窄子入口；建议提取纯的生效声明 / 可写层事实供共享核心与写适配器共用，避免 #179 再写一套 `source`/`path` 判断。
- **继承投影不调用宿主装配或 `/prompt-preview`；** 这项 #179 决策不受本票影响。

### 5.5 共享关系核心边界一览

| 能力 / 事实 | 共享静态关系核心（#178 / #179 / #177 复用） | #178 关系投影 | #179 继承投影 | #177 变更集 |
| --- | --- | --- | --- | --- |
| 层读取、合并、折叠、内置合成 | 否——catalog 唯一拥有；核心只消费同代结果，不重做 | 消费结果 | 消费结果 | 写 plan 按磁盘重新读取，经 catalog 规则解析 |
| 模型 / 别名 / 层 / Agent 静态关系（行、池、fan-in、触达、层关系、组事实） | 是（唯一实现） | 选择行 + 查询 + 健康装饰 | 选择继承层序、可写落点与右侧关联事实 | 复用组 / 触发者 / 只读 / 可写层规则做计划与拒绝 |
| 声明 / 生效可用性与组折叠解释 | 是 | 是 | 可用性如需展示则复用；不需要则不投影 | 是（用于组意图展开与拒绝） |
| 失败台账、观测面、时刻、`health` 投影 | 否（运行时由 #178 注入；解析 / 阈值归 resolve） | 是（#178 根级标志 + 行 / 池 health） | 否 | 否（不参与写拒绝） |
| `sysPrompt` 继承值、层序来源、装配预览 | 否（继承投影自身；装配归 assembly / `/prompt-preview`） | 否 | 是（读面）；不调用装配 | 否（`setSysPrompt` 编辑仍经既有写规则） |
| 译文、排序展示词、UI 状态、按钮文案 | 否（客户端只做翻译与展示排序） | 否 | 否 | 否（拒绝返回机器码 / 键 / 参数） |

### 5.6 建议补入地图 / 后续票的口径

- **#178 建议记录：** 无观测面时所有条目 health 缺席（包含配置停用条目）；`disabled` 作为 health 值仅在观测面可用时出现，且来自生效 `available`（含组折叠）；空台账视为观测面可用并产出 active / disabled；根级必须有观测面标志与注入时刻；组事实含生效组键、成员、触发者声明层、opaque、按空间可写性；路线身份无歧义；客户端删除推导清单。
- **#178 文档同步（实现时）：** `docs/learn/models.md` 健康度细节、`docs/reference/resolve.md`「withAvailability」、`docs/reference/client.md`「buildRegistryRows」/「ModelRow」及 `healthByRoute` 迁移说明、`docs/reference/catalog.md`「createAliasRegistryService」若导出组键助手、`docs/reference/control.md` / `docs/reference/contract.md` 的新 DTO / 字段（按 #181 定归属）、GLOSSARY 新术语（模型关系投影 / 健康观测面 / 组折叠等，按 #176 建议与最终实现命名）。
- **#177 建议记录：** 组开关意图需要在计划层表达并附作用域；客户端不发送自拼多笔 `setAvailable`；计划拒绝只由服务端当前磁盘状态求值；投影事实只做展示输入。
- **不推翻决策：** 上述是 #178 / #176 未决项的填空与 #177 的跨图张力提示；不需要修改「健康只来自运行时失败台账」「available 与 health 两轴」「投影不重跑合并」「DTO 归 control 公共面」「不新增 Cordis 服务 / 不持久化」等既定决策。


## 6. 风险

- **实现者把 `withAvailability(snapshot, undefined, undefined)` 直接当投影结果。** 这会把无观测面对 enabled 条目报成 `active`、对停用条目报成 `disabled`，直接违反地图 #178「无观测面时健康缺席」。缓解：control 投影层显式门控观测面；测试覆盖「未挂载 / 空台账 / 有记录」三态并断言无面时所有 health 缺席；实现验收把「四态」写清（缺席 / active / degraded / disabled），文档同步 `withAvailability` 的底层语义。
- **`health` 缺席语义被 UI 混淆。** 根级观测面不可用时「未判定」，以及可用但别名无生效选中目标时「无路线可判」，都表现为行上无 `health`。缓解：根级 `healthObservation` 判别联合必填；DTO 文档写明别名行无选中目标时缺席不是未判定；客户端迁移测试固定两类渲染 / 不渲染规则；不要用 `healthLabel(undefined)` 统一处理。
- **两条健康来源漂移。** 关系投影用宿主注入的观测与时刻，链报告 / `/chain` 走 `composeSession` / `chainReport` 的 `observations`；若两处读取不同台账实例或不同时刻，同一路线会在别名详情候选与列表行显示不同 health。缓解：#180 统一观测提供者与所有权，同一请求所有读面取同一观测与 `observedAt`；共享 resolve 规则；测试断言同输入下关系投影与链报告同意。
- **路线身份用可碰撞拼接。** 现客户端 `routeKey` 与 catalog fan-in 标签用 `${provider}/${model}`，而 resolve 台账用 JSON 对；provider / model 含 `/` 时可能碰撞。缓解：DTO 的路线身份用无歧义结构（`provider` + `model` 对或 resolve `routeKey`）；若保留展示字符串仅作展示；不要发 `Record<joinString, RouteHealth>` 让客户端查表；顺手统一相关新代码的路线键。
- **raw / 生效组键与别名池口径继续混用。** 现客户端 `ModelRow.group` 用 raw 声明而详情用生效组，层空间别名池按 raw 计算却按文档承诺关联面生效；若服务端 DTO 直接复制单字段，覆盖层行的折叠解释、整组开关与 health 会各指一条路线。缓解：DTO 明确每字段是声明面还是生效面（§3）；测试覆盖「工作区换组 / 覆盖别名」；服务端计划按生效集求值。
- **内置 / 合成恒可用的硬编码假设。** `foldModelGroups` 在追加内置之后执行；合成的 `dsh-default` 默认组是 `dsh-default`，若用户模型声明同组 `false` 可把它折叠为不可用（现有测试夹具已出现 opaque 被折叠成员）。服务端若写「内置组员恒 true / 可直接跳过」会算错组状态与可写性。缓解：一律从生效快照推导；测试该边界并保留只读 / 不可触发语义。
- **组事实重复导致 payload 膨胀。** 每行内联全部成员在多行同组时会成倍增长。缓解：按组去重（响应级 `groups` 或仅返回涉及组的集合）并让行引用组键；同时保证被查询过滤掉的行不会导致组事实截断；#181 做性能 / 形状权衡。
- **#177 组级意图未定，客户端计划残留。** 若不引入服务端组意图 / 作用域，客户端仍要决定哪些成员可写并可能留下半组开启；反之若强行只加新低层编辑种类又违反 #177 既定「不新增编辑种类」。缓解：在 #177 / #187 明确计划层组意图 + 作用域（展开为既有 `RegistryEdit`），或以服务端计划端点产出规范编辑；禁止保留当前的客户端多笔自拼计划。
- **层空间可写性与服务端 `setAvailable` 的接口差异。** 客户端层空间只让用户写本层生效成员，服务端 `setAvailable` 只认 `cwd` 解析生效声明层、无「层空间」参数。若服务端整组计划不接收请求空间 / 作用域，用户空间的整组关闭可能写入更高层或与预览不一致。缓解：组意图携带作用域（或计划请求带层空间），服务端与投影使用同一 `editable` 规则；测试 merged / project / user 三种空间与无项目层。
- **投影过期被当作写权威。** 用户看着读投影点整组开关，期间磁盘被改，若客户端拿投影自己拼编辑或展示的 `blocked` 当承诺，会与真实日志不符。缓解：计划 / 应用都从当前磁盘重新求值；拒绝返回机器码 / 键 / 参数；UI 明确区分预览事实与提交结果。
- **时钟缺失 / 限流窗口未判定被报成完整健康。** 若观测面可用但缺少注入时刻，按缺失 `now` 调 `healthOf` 会跳过限流判定，可能把实际上应 `degraded` 的路线报成 `active`。缓解：契约要求可用态必须带 `observedAt`；缺时刻视为不可用；测试边界含/不含 `now`、窗口边界 60000 与 60001。
- **文档与测试资产漂移。** `docs/learn/models.md` 的「没有台账时不发明结论」与 `withAvailability` 默认全 active 并存，`docs/reference/client.md` 对别名层行 health 的生效面描述与源码 raw 池行为不一致，`modelGroupFactsOf` / `groupFolded` 的旧语义也在测试中有锚点；迁移时若不同步文档与迁移断言，容易出现「新投影对但旧测试仍钉旧语义」或反之。缓解：实现票同提交更新参考文档 / Learn 细节 / GLOSSARY / 基线；迁移测试先断言配置事实与新 DTO 等价，再删客户端推导并改写断言。
- **多 summon 行 / 多台账下的观测面。** 台账目前是 summon 行局部实例；多个行时有多个记录器，卸载 / 重建后的观测可见性由 #180 定义。在 #180 未定前，投影的「观测面可用」只能表示宿主所选观测输入的可读性，不应将其宣传为所有会话的全局运行状态。缓解：#180 输出明确的来源 / 可选性 / 时刻语义；投影 DTO 只表达一个一致的观测输入结果。

## 7. 测试办法 / seam

### 7.1 主 seam 与分层

- **语义主 seam 遵循 #176 Testing Decisions：** 用现有控制面真实核心 + 内存文件端口 + 注入观测 / 时刻走公共读面（新路由实现后走 HTTP wire 与控制面 DTO），不断言私有 helper 调用或内部派生顺序。读投影、健康缺省 / 可用、折叠事实、组拒绝都从这一条公共 seam 验收（地图 [#176](https://github.com/Golandro/dsh-agent-atelier/issues/176)「Testing Decisions」）。
- **阈值判定不重复测：** `withAvailability` / `healthOf` 的阈值、限流窗口、`routeKey` 无拼接歧义、同路线共享、disabled 优先已有 `test/observations.test.ts` 钉住（`test/observations.test.ts:31-135`）。投影测试重点补它自身特有的部分：观测面不可用 vs 空台账 vs 有记录、根级标志 + `observedAt`、按条目最终值（同路线可用性不同的两条目）、与配置折叠加成。
- **宿主接缝测试归 #180：** 观测提供者未挂载 / 读取失败 / 多行 / 时钟缺失等由 #180 的宿主测试覆盖；本投影测试用可注入的观测输入替身验证 DTO 状态，不把宿主事件腿重复搬进投影测试。
- **迁移期并行断言：** 在删除客户端 `registry-model.ts` / `model-detail.ts` 的推导前，用现有 fixture（`test/registry-model.test.ts`、`test/registry-model-detail.test.ts`）对比服务端投影与旧客户端在声明 / 生效 / 折叠 / 池 / 关联 / 问题谓词上一致；健康字段是有意的语义变化（当前客户端没有观测面输入），迁移时单列为新断言，不要求旧行为相等。随后删除旧 helper 及其测试，保留纯翻译 / 渲染测试。
- **后端轮询 / 无写入：** 复用控制面真实核心的内存文件端口和写盘 spy / 前后文件快照；投影读取不得写任何文件、不得 `invalidate` 注册表；同代读取可用同一 memoised load 的对象身份 / 夹具验证，不必测私有缓存实现。

### 7.2 建议用例清单

| 目标 | 用例 / 断言 | 备注 / 对应证据 |
| --- | --- | --- |
| 观测面三态 | ① 提供者缺席 / 读取抛错 / 无时刻：根级不可用，模型行（含 `available:false`、折叠行）与别名 / 池均无 health；② 空台账：根级可用 + `observedAt`，可用条目 active、停用条目 disabled；③ 有记录：按阈值给 degraded / active，根级仍带同一 `observedAt` | 最高优先级；钉住「不能用 withAvailability(undefined)」；参考 `src/resolve/observations.ts:110-117`、`src/dsh/host/summon.ts:374-384` |
| 健康阈值边界（投影集成层冒烟） | failures 1 → active、2 → degraded；rateLimitStreak 2 → active、3 且 `now - since = 60000` → degraded、`= 60001` → active；缺 `rateLimitSince` 不判；台账重复行取最高计数 | 细则已由 `test/observations.test.ts` 覆盖，此处只确认投影输出正确；边界 `60000` 含边界来自 `docs/reference/resolve.md`「withAvailability」§3 |
| 配置优先与组折叠 | `available:false` 条目即使台账 failures 9 也 disabled；组内触发者 false + 组员声明 true → 两者生效 false 且均 disabled；触发者自身 `effectiveDisabledBy=declaration` / `folded=false`，被折叠成员 `group` / `folded=true`；组事实触发者含赢家声明层，被覆盖低层 false 不进 triggers | `test/observations.test.ts:63-67`、`test/registry-model.test.ts:374-413`、`test/registry-model-detail.test.ts:332-343,382-399` |
| 组事实 / 层覆盖 | 工作区覆盖改变组成员与结果（`test/alias-registry.test.ts:319-333` 数据）；层行 raw `declaredGroup` 与生效 `group` 不同的场景；opaque 内置 / 合成成员（声明缺席、只读、非触发者，可被同组触发者折叠）；多触发者确定性排序；单成员组自身 false；project / user / merged 空间 `editable` 差异；查询过滤不截断组成员的组事实 | 需要同时验证 DTO 与 UI 预览；`dsh-default` 同组折叠要显式构造或记录为边界契约 |
| 路线共享与逐条目门 | 同路线两条目都可用：失败计数共享，health 同为 degraded / active；A 可用 B 停用：A 取路线运行时条件、B disabled；停用 B 不清空路线记录，A 重新启用后继承当前记录；`provider=a, model=b/c` 与 `provider=a/b, model=c` 路线键不碰撞且 health 映射不串 | `test/observations.test.ts:31-38,93-103`；`routeKey` JSON 编码 `src/resolve/observations.ts:41-43`；防止 DTO 使用可碰撞拼接键 |
| 别名 / 池健康 | 生效池 selected 仍只按配置顺序与生效可用选；`degraded` 不改投影 `selected`（只在链报告重排）；别名行 health = 生效选中目标 health；无选中目标且根级可用 → 别名行 health 缺席，不显示成未判定；池条目存在目标模型给模型 health（含 disabled），unknown-model 不给；根级不可用全部缺席 | 检查 server 不用客户端 `healthOf` 查表；`src/client/chunks/registry/registry-model.ts:494-520` 与引擎 `model-chain.ts:350-364` 的边界 |
| 层空间声明 vs 生效 | 被 project 覆盖的 user 模型行：声明 route 与声明可用性来自 raw，`available` / `effectiveRoute` / 组事实 / `health` 来自生效赢家；`effectiveDeclaration=false` 且 `editable=false`；user 别名行若展示 raw 声明，其 raw 池字段不覆盖生效面字段；raw 声明 false 被高层 true 覆盖时生效可用、声明面异常谓词保留 | 修正 §1.3 ①②；`test/registry-model.test.ts:288-313`、`docs/reference/client.md`「buildRegistryRows」§3 |
| 只读与无副作用 | 投影请求不写盘、不 mutate 快照 / 台账、不调用 `invalidate`、不读实际时钟（注入时刻决定）；同输入同输出（确定性，包含 `observedAt`）；缺省 / 坏 cwd 走既有软边界并在回答回显范围，非法 space / kind / 参数 400（按 #178 路由验收） | 结合控制面真实核心 + wire；`docs/reference/control.md`「ControlSnapshot」§4-§5 的既有只读纪律 |
| #177 写前预览 / 拒绝 | 组意图 plan 不写盘；任一拒绝（组名未知、开启时触发者在更高层 / 只读写不到、空间无可写成员、过期磁盘变化）阻断整集；apply 前重新计划；整组开启全清才成功、不得半批；层空间选中成员与 `editable` 一致；报告机器码 / 键 / 参数；客户端不再产生多笔 `setAvailable` 计划；旧 `/registry` 兼容 | 依赖 #177 组意图决策（§5.3）；测试走统一变更集 + control 公共面；健康不参与拒绝 |
| #179 共享事实一致性 | 继承投影的模型层序 / 生效 / 可写落点 / 别名 / fan-in / 触达与关系投影同源同值；继承投影不含 health、不读取观测与时钟、不调用装配 / 预览；`/prompt-preview` 契约不变 | 若 #179 投影包含可用性字段，复用同一组折叠事实测试 |
| 客户端迁移 | 删除 `groupTogglePlanOf` / `modelGroupFactsOf` / `triggersOf` / `availabilityFactsOf` / `declaredAvailableOf` / `effectiveGroupOf` 后，模型详情、整组按钮与健康标签只消费 DTO + 翻译；根级不可用显示未判定、空台账显示 active、无选中别名不误报未判定；旧图表 / 渲染测试按新 DTO 改写而不是复制推导 | 迁移票执行；本票只给定义与断言建议 |

### 7.3 验证边界

本研究是只读文档 / 源码 / 接缝调研，只新增本 Markdown 文件；未修改 TS/TSX，因此未做修改前后 LSP 诊断对比，也未运行 `pnpm run check` / `tsc --noEmit` / `vitest`（避免与并发实现票争用缓存与工作树，且无代码改动可验）。实现落地时以仓库 `pnpm run check` 为权威门，LSP 诊断只作第一层补充。

## 8. 工单代码参照核验与漂移

以下行号按 2026-12-20 当前工作树（干净状态）核验。

| 工单参照 | 当前实际位置 / 符号 | 结论 |
| --- | --- | --- |
| `src/catalog/alias-registry.ts:218-237`（withBuiltInAlias） | `withBuiltInAlias` 218-237 | ✓ 精确 |
| `src/catalog/alias-registry.ts:444-475`（折叠） | 注释 444-458、`foldModelGroups` 459-475 | ✓ 覆盖；函数体 459-475 |
| `src/catalog/alias-registry.ts` 的 `modelGroupOf` 240-247 | 注释 239-244、函数 245-247 | 差 1-5 行（起点在注释外）；符号已存在 |
| `src/contract/types.ts:214-230`（层投影） | 注释 214-224、`AliasRegistryLayerSnapshot` 225-233 | 结束少 3 行；形状本身已核验，非语义漂移 |
| `src/client/chunks/registry/registry-model.ts:163-204,580-630` | 注释 163-171、`ModelRow` 172-204、`buildModelRow` 580-631 | 基本 ✓（终点闭括号 631）；票面 172-204 / 580-630 的写法对应代码主体 |
| `src/client/chunks/registry/model-detail.ts:49-148,190-240`（及背景 49-240） | `effectiveGroupOf` 49-51、`availabilityFactsOf` 54-67、`triggersOf` 113-118、`groupMemberOf` 120-138、`modelGroupFactsOf` 144-162、`groupTogglePlanOf` 190-237；文件 491 行 | `49-148` 未含 `modelGroupFactsOf` 余下 149-162；背景的 49-240 与 190-240 可覆盖；语义位置已核验 |
| `src/resolve/observations.ts:75-99,110-117`（背景 89-99,110-117） | 注释 75-88、`healthOf` 89-99、`withAvailability` 110-117 | ✓ 精确 |
| `src/contract/types.ts:156-184,514-527` | `ModelDeclaration` 156-184；`RouteHealth` 注释 514-520、类型 521-527 | ✓ 精确 |
| `src/control/registry-edit.ts:250-265` | `spliceEdit` 从 243 起；`setAvailable` 245-251；`setSysPrompt` 252-265 | **有漂移**：现 250-265 主要落在 `setSysPrompt` 分支；若原意指 `setAvailable` / 开关拼接，起点约前移 5 行。`applyRegistryEdit` 43-75、`resolveEditFile` 112-176 与语义一致 |
| `src/control/types.ts:139-161` | `RegistryEdit` 139-161 | ✓ 精确 |
| 地图 #178 抽查：`src/control/core.ts:97-138,176-210` | `ControlCore` 方法 97-138、`snapshot` 实现 176-210 | ✓ 抽查通过 |
| 地图 #178 抽查：`src/dsh/host/summon.ts:231-248,375-385` | `applySummon` 231 起、记录器 235-240；观测读取与传入 374-384 | 基本 ✓；375-385 起点约差 1 行（关键行 376-383） |
| 地图 #178 抽查：`src/control/failures.ts:154-164,238-270` | `FailureRecorder` 154-161、`createFailureRecorder` 164 起、`observations` 238-260、`reset` 263-270 | ✓ 覆盖，行数略有出入 |
| 地图 #178 抽查：`src/client/chunks/registry/registry-model.ts:45-55` | `RegistryHealth` 42-49、`RegistryBuildOptions` 51-55 | ✓ 覆盖；`healthByRoute` 仅在 `registry-model.ts` 定义与测试出现，无运行期调用方 |

**本次额外发现的源码 / 文档不一致（不属于行号漂移，建议由实现票收口）：** ① `ModelRow.group` 取 raw 声明组（`registry-model.ts:622`）而 `effectiveGroupOf` / 组事实取生效组（`model-detail.ts:49-51,144-162`）；② `AliasRow` 的池 / 选中目标 / `available` / `health` 实际按 raw `declaration.targets` 求值（`registry-model.ts:533-577`），与同文件 134-137 注释的「都按合并生效面」及 `docs/reference/client.md`「buildRegistryRows」§3 把 health 列为生效面不一致，别名行 health 注释（`:151-152`）又描述为 raw 池选中目标；③ `model-detail.ts:187-188` 注释称内置 / 合成组员恒 `available: true`，但当前折叠在追加内置后执行，模型名 `dsh-default` 被用户 `modelGroup` 共享时仍可能被折叠（需要实现避免硬编码）；④ catalog 的 fan-in 内部路线键 `${provider}/${model}`（`src/catalog/alias-registry.ts:364-367`）与 client 的 `routeKey` 拼接同源于有碰撞风险的 join，而 resolve 台账用 JSON 对；新投影 / 组 / 健康身份不要复用该拼接。

## 9. LSP 使用记录与限制

### 9.1 使用过的工具与查询

- **`lsp_symbols`（按名查询）**：`withAvailability`（0）、`healthOf`（1，仅客户端 `src/client/chunks/registry/registry-model.ts:441-443` 的镜像函数）、`RouteHealth`（0）、`foldModelGroups`（0）、`modelGroupOf`（0）、`RegistryEdit`（15，含 `src/control/types.ts:139`、`src/control/index.ts:71`、`src/index.ts:47` 等）、`ControlSnapshot`（3，含 `src/control/types.ts:190`）、`ModelRow`（13，含 `src/client/chunks/registry/registry-model.ts:172`、`ModelRowView` 等）、`ModelAvailabilityFacts`（1，`model-detail.ts:24`）、`ModelGroupFacts`（2，含 `modelGroupFactsOf` `model-detail.ts:144`）、`groupTogglePlanOf`（1，`model-detail.ts:190`）、`declaredAvailableOf`（1，`registry-model.ts:339`）、`availabilityFactsOf`（1，`model-detail.ts:54`）、`setAvailable`（4，含无关同名旧点与 `setAvailableEditOf` `model-detail.ts:310`）、`createFailureRecorder`（2，`src/control/failures.ts:164`）、`observations`（12，含 `ChainObservations`、`indexObservations` 等）。
- **`lsp_symbols`（文件大纲）**：`src/resolve/observations.ts`（25 项，含 `DEGRADED_FAILURES` L27、`RATE_LIMIT_STREAK` L30、`RATE_LIMIT_WINDOW_MS` L33、`routeKey` L41-43、`indexObservations` L61-73、`healthOf` L89-99、`withAvailability` L110-117）、`src/catalog/alias-registry.ts`（211 项，截断只显示前 60）、`src/contract/types.ts`（158 项，截断）、`src/client/chunks/registry/registry-model.ts`（316 项，截断；`ModelRow` L172-204、`declaredAvailableOf` L339-348、`healthOf` L441-443、`buildModelRow` L580、`buildModelRows` L663）、`src/client/chunks/registry/model-detail.ts`（269 项，截断；`availabilityFactsOf` L54、`modelGroupFactsOf` L144、`groupTogglePlanOf` L190、`setAvailableEditOf` L310）、`src/control/registry-edit.ts`（215 项，截断；`applyRegistryEdit` L43 等）。
- **`lsp_diagnostics`**：对 `src/resolve/observations.ts`、`src/catalog/alias-registry.ts`、`src/contract/types.ts`、`src/client/chunks/registry/registry-model.ts`、`src/client/chunks/registry/model-detail.ts`、`src/control/registry-edit.ts`、`src/control/types.ts` 七份文件各查一次，全部 `source=cache total=0`。按 `.agents/rules/lsp-userguide.md`，`cache` 复用旧批次、0 项不等于文件干净；本任务未改 TS/TSX，因此未做修改前后对比，也未把诊断空结果当验证结论。
- **未使用 / 不适用**：本会话只注册了五个只读 LSP 工具（`lsp_symbols` / `lsp_diagnostics` / `lsp_completion` / `lsp_signature` / `lsp_inlay_hints`）；没有 go-to-definition / references / 重命名 / 格式化 / code action 工具。本任务无需补全 / 签名 / 内联提示；未调用任何写入类 LSP 工具。

### 9.2 LSP 支持的结论

- 源码落点与符号行范围已由文件大纲支持的：`healthOf` / `withAvailability` 及阈值常量（observations.ts）、`routeKey`、`ModelRow` / `declaredAvailableOf` / `healthOf` 镜像 / `buildModelRow` / `buildModelRows`、`availabilityFactsOf` / `modelGroupFactsOf` / `groupTogglePlanOf`、`RegistryEdit` / `ControlSnapshot`、`applyRegistryEdit` / `setAvailableEditOf` 等。研究中的语义结论以同文件源码读取为最终依据，而非仅凭符号名。
- LSP 按名查询不返回类型别名 / 私有深模块符号（`RouteHealth`、`withAvailability`、`foldModelGroups`、`modelGroupOf` 返回 0；`healthOf` 只返回客户端同名镜像）。这些不是符号不存在：通过文件大纲或直接读取源码确认了实际定义（`src/contract/types.ts:514-527`、`src/resolve/observations.ts:110-117`、`src/catalog/alias-registry.ts:245-247,459-475`）。文件大纲本身也被截断（只展示前 60 项），因此不能用截断结果断言缺失。

### 9.3 回退手段与原因

- **Markdown / 文档 / 项目规则 / GitHub issue**（`docs/**`、`AGENTS.md`、`GLOSSARY.md`、`.agents/rules/lsp-userguide.md`、`docs/research/**`、#176–#182 issue 正文）：这些不是 TS/TSX 符号面，无 LSP server；用 read / grep 读取并引用标题 / 行号，issue 用 `gh issue view --json` 读取（外部来源 URL 在文首 / 正文给出）。
- **符号使用处 / 调用方**：DSH 五件套没有 references 工具；用 grep 搜索 `healthByRoute`、`modelGroupFactsOf`、`groupTogglePlanOf`、`buildRegistryRows` 等调用点并读源码确认（例如 `healthByRoute` 只在 `registry-model.ts` 定义 / 测试出现，无运行期调用方；`toggleGroup` 在 `model-links.tsx` 使用客户端计划）。这是明确的工具能力回退，不是 LSP 语义结论。
- **`routeKey` 等跨文件字符串编码对比**：通过读取 `src/resolve/observations.ts`、`src/client/chunks/registry/registry-model.ts`、`src/catalog/alias-registry.ts` 源码与 `test/observations.test.ts` 确认，没有用 grep 命中与否作为结论。
- **宿主 / 外部 DSH 源码**：本票只核对本仓语义与文档，无需 `.vendor/deepseek-harness` 宿主声明，因此没有外部 LSP 覆盖问题；未访问网络。

## 10. 未决问题与限制

- **#180 宿主接缝的最终输入形状：** 观测面不可用的原因码（未挂载 / 读取失败 / 多行冲突等）、缺少时刻是否归为不可用、多个 summon 行 / 台账如何合成一个读面、读取时点与确定性。本文推荐三态输入（不可用 vs 可用 + `observations` + `now`）与根级 `observedAt`，最终字段命名与生命周期由 #180 决定；投影实现应直接消费其结论，不复制宿主观测逻辑。
- **#181 最终 DTO 形状与归属：** 行字段与响应级 `groups` 的取舍、路由身份结构、查询过滤下组事实的携带范围、空态 / 数量事实、`healthObservation` 字段名、control 公共面导出与浏览器 type-only 入口。本文定义的是必须保留的语义与事实，具体命名可调整；请勿在调整中丢掉「无面时全缺席」「逐条目 disabled」「触发者层」「原始组键 vs 生效组键」这些区分。
- **#177 / #187 组级意图与作用域：** 是否在变更集请求中加入计划层组意图（不新增低层 `RegistryEdit` 种类），或者由服务端计划端点产出待提交编辑；层空间作用域如何传给服务端计划；整组开启不可写触发者时的拒绝码 / 诊断键。本文建议必须由服务端拥有组计划，具体输入形态待该地图决定。
- **别名层空间面：** 推荐统一生效面并另放 raw 声明原文；是否在 DTO 中保留 raw 池的独立视图、还是只在 `declaration` 中给原文，由 #181 / 客户端迁移决定。现客户端 raw / 生效混用需在迁移时按本文语义纠正并有测试。
- **产品取舍待确认：** 无观测面时配置停用条目是否接受「health 缺席、只在配置轴显示停用」；如果产品要求首屏即便无观测面也在健康标签处显示 `disabled`，需要额外的来源标志与验收修订。本文推荐前者以守住「健康只来自运行时台账 / 无观测面缺席」。
- **是否在 DTO 中暴露台账细节（`lastFailureCode` / `lastFailureAt` / 计数）：** 对本次 health 语义不必要，地图 #178 的范围也未要求；若后续 UI 要显示上次失败详情，应作为独立扩展（并注意「展示字段不参与判定」的既有约束，`docs/reference/resolve.md`「withAvailability」§5）。
- **组键单一来源的实现路径：** 是导出 catalog 的 `modelGroupOf` 公共入口，还是在 catalog 读面预先给出组键，或由 control 暂时重复并在后续收口；这涉及 `src/catalog/AGENTS.md`「深模块不跨域暴露」、`docs/README.md` 子入口清单、矩阵 / 文档守卫，需要实现票按仓库文档纪律决定并同提交记录。
- **同批研究记录的交叉核对：** 落稿时同批 #180（`docs/research/2026-12-20-host-failure-ledger-health-seam.md`）与 #181（`docs/research/2026-12-20-registry-view-dto-query-contract.md`）的研究记录已落盘。核心语义与本文件一致：观测面未 ready 时 health 缺席（配置停用不伪装成 health），空台账 ready 时产出 active / disabled，`available:false` 先判 `disabled` 只在 ready 时由服务端投影体现；#180 建议顶层三态 `ready` / `unavailable` / `error` 与 `at`，#181 暂拟顶层 `health.available` 布尔与 `healthObservation` 归属，字段最终命名与形状留给 #181 合并定稿，本文件推荐保留三态区分。
- **未向 GitHub issue 回写：** 工单输出节要求把结论评论回 #182，但本次硬性约束禁止编辑 / 关闭 issue 与写其它文件；本文件即研究成果交付，由 lead 决定是否及如何回写。未修改地图 Decisions so far（仅在本文件给出建议）；未打开 PR、未切分支、未 git 操作。
- **研究限制：** 全部结论基于当前工作树（2026-12-20）与项目内文档 / 源码 / GitHub issue 正文，没有外部 web 来源；未运行实现测试或构建；行号会随后续代码变化漂移，引用以符号名为主、行号为核验时点；若 #180 / #181 / #177 后续结论与本文件假设不同，以它们的研究结论为准并应同步更新本文档之后的实现文档。

