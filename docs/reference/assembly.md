# Assembly 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 assembly 域的核心接口：先列覆盖范围与公共入口，再按外置覆盖清单 Tier A → Tier B 顺序逐条展开，并补充分段投影的常用符号；其余公共导出在文末速览。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。条目写法沿用 [control.md](control.md) 的八项模板。

> 权威顺序：类型与字段形状以 [src/contract/assembly.ts](../../src/contract/assembly.ts)、[src/contract/prompt-preview.ts](../../src/contract/prompt-preview.ts) 与 [src/contract/types.ts](../../src/contract/types.ts) 为准；双模与提示词预览口径见 [ADR-0006](../adr/0006-compat-base-replacement-wide-subtype.md)、[ADR-0009](../adr/0009-prompt-preview-data-source.md)；诊断跨 wire 约定见 [ADR-0010](../adr/0010-diagnostic-wire-keys.md)；文档组织约定见 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)。

## 范围与公共入口

本域唯一跨包公共入口是 `src/assembly/index.ts`；bundle 兼容入口 `src/index.ts` 只按 contract 类型 re-export 装配类型，不 re-export 本域实现函数。源码中没有 `export class`。assembly 未建独立模块 AGENTS（见 [docs/README.md](../README.md)），开发向小节在 [assembly README](../assembly/README.md)。本页逐条覆盖的符号：

| 符号 | 层级 | 定义位置 | 公共出口 |
| --- | --- | --- | --- |
| `createAssemblyService` | A | `src/assembly/sink.ts` | `src/assembly/index.ts` |
| `planAssembly` | B | `src/assembly/planner.ts` | `src/assembly/index.ts` |
| `PromptSectionLedgerEntry` | B | `src/assembly/segments.ts` | `src/assembly/index.ts` |
| `buildPromptSegments` | B | `src/assembly/segments.ts` | `src/assembly/index.ts` |
| `createPromptLedger` | B | `src/assembly/ledger.ts` | `src/assembly/index.ts` |
| `PromptLedger` | C（补充） | `src/assembly/ledger.ts` | `src/assembly/index.ts` |
| `PromptSourceGroup` | C（补充） | `src/contract/prompt-preview.ts` | `src/contract/index.ts`；`src/assembly/index.ts` type-only re-export |

## createAssemblyService

### 1. 一句话职责

创建兼容模式（compat mode）的装配服务 `AgentAssembly`：按一个已解析的 `AssemblySession` 规划（委托 `planAssembly`），并把计划里 `executable` 的 system 行整组挂进该 Agent 的 scoped prompt registry。它不创建 Agent、不启动会话、不写文件。

### 2. 定义 / 入口

- **定义**：`src/assembly/sink.ts`；选项接口 `AssemblyServiceOptions` 同文件。
- **公共出口**：`src/assembly/index.ts`（值导出 `createAssemblyService`，类型导出 `AssemblyServiceOptions`）。
- **服务契约**：`src/contract/assembly.ts` 的 `AgentAssembly`（`plan` 与 `registerAssemblySections` 两个成员）、`AssemblyScope`、`AssemblyMountInput`、`AssemblyRegistration`、`PromptSection` 与原生名 `SystemPrompt` / `AssembleContext`。
- **宿主接线**：`src/dsh/host/assembly.ts` 的 `applyAssembly` 创建服务并 `provide` 服务 key `agentAssembly`（常量 `AGENT_ASSEMBLY_SERVICE`，定义在 `src/contract/service-keys.ts`），同时注入账本与 `onMount`。
- **调用方**：`src/dsh/host/summon.ts` 挂载子 Agent 时调用 `registerAssemblySections`；`src/control/core.ts` 的 `projectAssemblies` 只调用 `plan(session)` 生成 `ControlSnapshot.assemblies`；`src/dsh/host/core.ts` 按成员形状判断服务是否可用。

### 3. 行为契约

- **`options`**：`AssemblyServiceOptions` 三个可选字段——`config`（传给 `planAssembly` 的全局 `AssemblyConfig`）、`onMount`（接收本次注册的 `dispose` 回调，宿主行用它挂 `ctx.effect`）、`ledger`（注册侧账本；缺席时服务自己建一份私有 `createPromptLedger()`，测试可用但外部读不到）。
- **`plan(session)`**：等价于 `planAssembly(session, options.config)`；纯计算，状态无关。
- **`registerAssemblySections({scope, session})`**：异步返回 `AssemblyRegistration`（`{agentName, plan, dispose}`）。按 `scope` 分桶：同一 scope 再次挂载时，先 `await previous.dispose()`，再按新 session 重新规划并**整组替换**旧行。
- **只挂可执行行**：只注册 `plan.sections` 中 `executable === true` 的行（当前即 `atelier:model-sys` 与 `deployment:persona-prefix`）。交给宿主注册表的 section 形状只取 `{name, order, text}`，并在计划行带 `interpolate` 时才透传它：model-sys 带 `interpolate: false`（规划器已替换路由变量），persona 行保留原生名且不带该字段，让宿主自己的 `{{variable}}` 插值继续生效。
- **挂载顺序与账本记录**：注册成功后，若提供 `onMount`，以 `() => registration.dispose()` 调用它；只有 `onMount` 不抛错才把注册发布进本 scope 的挂载表，随后向账本 `record` 本次**真正进入宿主注册表**的节。账本条目的 `sectionName` 是宿主装配名，`source` 恒为 `atelier-section`（persona 行虽沿用宿主名，注册者仍是本仓 sink），`layer` 取 `session.agent.path`（非空字符串时），`registeredText` 取交给宿主的原文（宿主 section 的 `text` 为字符串时），`planName` 仅在规划名与宿主名不同时写入（当前两者总是一致，故恒不出现）。`rewrittenByWaterfall`、`shadowedBy`、`parts` 在注册时还不可知，不写。
- **`dispose()`**：幂等。首次调用把 `disposed` 置真，逐个调用宿主返回的 disposer，然后触发 `ledger.forget(scope)`；重复调用直接返回。

### 4. 不变量与状态 / 生命周期

- **scope 生命周期**：挂载表与串行队列都按 `scope` 对象键存于 `WeakMap`，不持有 scope 的强引用；注册 scope-visible、scope-lifetime。
- **同 scope 并发串行化**：`registerAssemblySections` 把本次挂载接在该 scope 上一条任务之后的 Promise 链上。队列尾只吞错（不影响后续挂载），错误仍原样 reject 给它自己的调用方；因此前一次挂载失败不会毒化后续挂载，较慢的早期调用也不能覆盖后来的调用。
- **全量替换**：同一 scope 的新挂载先完全撤销旧注册，再注册新计划；不存在新旧混挂。
- **失败不留半挂载**：注册循环中途有 section 抛错时，调用本调用已收集的 disposer 撤销本次已注册的行并重新抛出；旧挂载已经按全量替换语义先行撤销。`onMount` 抛错时同样先 `await registration.dispose()` 再重新抛出，且不发布到挂载表。
- **冻结面**：`AgentAssembly` 成员表固定（账本不是它的成员，由宿主行注入 sink）；替换模式以同 key 的宽子类型提供实现，本服务没有 `mode` 标志或能力探测（[ADR-0006](../adr/0006-compat-base-replacement-wide-subtype.md)）。
- **纯宿主副作用面**：服务自身不建 Agent、不启会话、不写文件；只调用 `scope.systemPrompt.section()` 拿宿主 disposer。

### 5. 错误与失败语义

- **注册失败 reject**：宿主 `section()` 抛错或同名节冲突时，回滚本次已注册行并 reject 本次 `registerAssemblySections`；队列尾保持已解决状态。
- **`onMount` 失败**：同步回调抛错时先释放本次注册再重新抛出，挂载表不指向已释放注册；账本也不会留下半份记录。
- **旧挂载 `dispose()` 失败**：`await previous.dispose()` 的 reject 直接让本次挂载 reject，没有额外 catch；`dispose()` 自身在设置 `disposed` 标志后逐个调用 disposer，不吞异常。
- **调用方包装**：`src/dsh/host/summon.ts` 把挂载异常包成带 `summon_agent: cannot mount the assembly for "<agentName>": ...` 前缀的错误抛出。
- 本服务没有错误 Union，也没有降级返回；错误只以 reject/throw 出现。

### 6. 扩展点

- **`options.config`**：全局 `sectionOrder` 覆盖的唯一注入点；`plan` 与 `registerAssemblySections` 都使用同一配置，保证预览/面板计划与 summon 实际注册不分叉。
- **`options.onMount`**：宿主把一次挂载的释放登记到插件上下文（`ctx.effect`）的落点；HMR 卸载经它走到宿主的 section disposer。
- **`options.ledger`**：注册侧账本由持有它的插件行创建并注入，同一实例也供读面查询；`src/dsh/host/assembly.ts` 还以内部服务键 `PROMPT_LEDGER_SERVICE = 'agentPromptLedger'` 提供它（刻意不进 `src/contract/service-keys.ts`）。
- **替换模式**：不新增模式字段，不改 `AgentAssembly` 成员；用同 key `agentAssembly` 的宽子类型替换实现。
- **不要旁路**：读面不得自行重算计划或层合并（见 `src/dsh/host/prompt-preview.ts`），`ControlSnapshot.assemblies` 也只能经 `assembly.plan(session)` 投影。

### 7. 示例或测试指针

- 真实调用点：`src/dsh/host/assembly.ts`（`applyAssembly` 注入 `config.assembly`、共享账本与 `ctx.effect`）；`src/dsh/host/summon.ts`（挂载子 Agent）；`src/control/core.ts`（`projectAssemblies` 只调 `plan`）；`src/dsh/host/prompt-preview.ts`（预览档 ① 读同一账本服务键）。
- 测试：`test/agent-assembly.test.ts` 的 `createAssemblyService: compat registration`（可执行行与插值标志、空 persona 仍注册、无 sysPrompt 不注册、整组替换、部分失败回滚、并发串行、`onMount` 传递、同名节冲突回滚）；`test/prompt-preview-segments/ledger.test.ts`（账本记录范围、dispose 清空、重挂载替换、失败不留半份）；`test/control-assemblies.test.ts`；`test/host-system-prompt.test.ts` 与 `test/host-wiring.test.ts`。

### 8. 相关链接

- [assembly README](../assembly/README.md)、[dsh README](../dsh/README.md)、[control README](../control/README.md)
- [ADR-0006 兼容为基、替换为宽子类型](../adr/0006-compat-base-replacement-wide-subtype.md)、[ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)
- [prompt-preview.md](prompt-preview.md)、[GLOSSARY](../../GLOSSARY.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)

## planAssembly

### 1. 一句话职责

纯函数规划器：一个已解析的 `AssemblySession` 加可选 `AssemblyConfig`，产出确定性的 `AssemblyPlan`（固定行集、缓存断点与顺序 lint）。它不读宿主、文件、registry 快照或时钟。

### 2. 定义 / 入口

- **定义**：`src/assembly/planner.ts`；同文件导出七个 section 名常量。
- **公共出口**：`src/assembly/index.ts`。
- **类型**：`src/contract/assembly.ts` 的 `AssemblyPlan`、`AssemblySection`、`AssemblyConfig`、`AssemblyOrderEntry`、`AssemblyBreakpoint`、`AssemblyLint`、`AssemblyChannel`、`AssemblyVariesWith`、`AssemblySession`；`AssemblySession` 由 `ComposedAgentSession`（control）结构满足，contract 不 import control。
- **消费**：`src/control/core.ts` 经 `assembly.plan(session)`；`src/dsh/host/prompt-preview.ts` 在降级档与 `plan-failed` 分支直接调用 `planAssembly`。

### 3. 行为契约

- **固定行集与推荐顺序**（缓存分层视图）：`atelier:model-sys`（仅当 `session.model?.sysPrompt` 既非 `undefined` 也非空串时出现）→ `channel:tools` → `deployment:persona-prefix` → `atelier:skills` → `channel:digest` → `channel:first-message` → `channel:pre-step`。
- **三个 system 行**：`MODEL_SYSTEM_SECTION`（channel `system`，order `-500`，`variesWith: ['model']`，`interpolate: false`，`executable: true`；文本只把 `{{provider}}` / `{{model}}` 替换为 `session.parameters.route` 的两个字段，其余 `{{...}}` 原样保留字面量）；`PERSONA_PREFIX_SECTION`（`system`，order `0`，`['agent']`，正文取 `session.parameters.persona` 原文，`executable: true`；空正文也保留该行，以便同 scope 注册遮蔽部署级 persona）；`SKILLS_SECTION`（`system`，order `100`，`['agent']`，文本 `''`，`executable: false`，预留给 07）。
- **四个通道锚点**：`TOOLS_CHANNEL_SECTION`（`tools` 通道，`['tools']`）、`DIGEST_CHANNEL_SECTION`（`digest`，`['registry']`）、`FIRST_MESSAGE_CHANNEL_SECTION`（`first-message`，`[]`）、`PRE_STEP_CHANNEL_SECTION`（`pre-step`，`[]`）；均 order `0`、文本 `''`、`executable: false`、`cacheIsolated: false`，只是规划锚点，不由 sink 注册。
- **`sectionOrder` 覆盖**：列出的行先按给定顺序排，未列出的行按推荐顺序追后。未知名字、重复名字与畸形条目（既非字符串也没有字符串 `name` 的对象）被忽略。至少命中一条时，最终数组里的 `system` 行 `order` 重编号为该行在最终数组中的下标，非 system 行恒为 `0`；一条都没命中时返回推荐顺序的副本，保留推荐值。override 条目可携带 `cacheIsolated: true`，它只豁免顺序 lint，不改变位置、文本或宿主缓存行为。
- **`breakpoints`**：按固定维度顺序 `['model', 'agent', 'registry', 'tools']` 扫描**最终** `sections` 顺序，每个维度取第一个 `variesWith` 含该维度的行，记 `{dimension, channel, section: name}`；没有依赖行的维度不出现。
- **`lints`**：只比较 `system` 行，按 `order` 升序（平局按名字 code-unit 升序）相邻成对。较前行未被 `cacheIsolated` 豁免、且其最易变维度（`variesWith` 中频度最高者）的频度排名**大于**较后行时，产出一条 `{code: 'volatile-before-stable', severity: 'warning', channel: 'system', section: 较前行名, message}`。频度排名 `model` 0、`registry` 1、`tools` 2、`agent` 3；无维度的行按 `-1`（最稳定）计。
- **确定性**：同一 session 与 config 必得逐字段相同的 plan；输出只是普通数据，不挂方法。

### 4. 不变量与状态 / 生命周期

- **零 IO、零落盘**：不读宿主、不读文件、不读 registry、不读时钟；不修改入参。
- **规划即派生值**：plan 没有持久化与缓存失效；每次调用按当前 session/config 现算。
- **只有 system 行有宿主落点**：非 system 行的 `order` 恒为 `0`，其缓存分层位置只由 `sections` 数组顺序表达。
- **只有两个可执行系统行**：`executable: true` 只属于 model-sys 与 persona；锚点行永远不可执行。
- **lint 只是建议**：产出 `warning` 数据，既不阻断规划也不影响注册。

### 5. 错误与失败语义

- **全函数**：对类型合法的 session/config 不抛异常，也没有错误 Union。
- **畸形覆盖项静默忽略**：未知、重复、畸形条目被跳过，不当作错误。
- **lint 不抛出**：`volatile-before-stable` 只出现在 `lints` 数组里；消费者自行决定展示。
- 源码不校验运行时输入形状；类型契约在 `src/contract/assembly.ts`。

### 6. 扩展点

- **配置注入**：`AssemblyConfig.sectionOrder` 是唯一的规划期配置面；`cacheIsolated` 是唯一豁免开关。
- **行集与常量**：新增行/通道/维度须同步 `src/contract/assembly.ts` 的联合类型与 `src/assembly/planner.ts` 的实现；常量名从 `src/assembly/index.ts` 导出给消费方。
- **不要另立规划路径**：面板、预览、summon 共用 `planAssembly`（或经 `AgentAssembly.plan`），消费方不得自行推导行序、断点或 lint。

### 7. 示例或测试指针

- 调用点：`src/assembly/sink.ts`（`plan` 与挂载内部两次调用同一规划）、`src/control/core.ts`、`src/dsh/host/prompt-preview.ts`。
- 测试：`test/agent-assembly.test.ts` 的 `planAssembly: fixed row set and placement`、`sectionOrder overrides`、`breakpoints`（包含固定行集、空 persona 保留、无 sysPrompt 删除 model 行、只替换两个变量、覆盖重编号、cacheIsolated 豁免、畸形条目忽略、断点扫描最终顺序）。
- 设计背景见 [assembly README](../assembly/README.md) 的「关键符号与落点」。

### 8. 相关链接

- [assembly README](../assembly/README.md)、[src/contract/assembly.ts](../../src/contract/assembly.ts)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0006 双模接口](../adr/0006-compat-base-replacement-wide-subtype.md)
- [prompt-preview.md](prompt-preview.md)、[GLOSSARY](../../GLOSSARY.md)

## PromptSectionLedgerEntry

### 1. 一句话职责

注册侧账本的一条记录：注册方自己声明「我注册了哪些节、每节有哪些标注与子块」。它只由注册方填写，**不从装配产物反推**；缺席字段表示「注册方没记」，不是「没有」。

### 2. 定义 / 入口

- **定义**：`src/assembly/segments.ts`。
- **公共出口**：`src/assembly/index.ts`（type 导出）。
- **线上镜像**：`src/contract/prompt-preview-route.ts` 的 `PromptPreviewLedgerEntry`；两者可互相赋值，由 `test/prompt-preview-route/wire.test.ts` 在编译期钉住。
- **生产方**：`createAssemblyService` 的 `registeredEntries` 写入（见 `createAssemblyService`）；消费方是 `buildPromptSegments`。

### 3. 行为契约

| 字段 | 语义 |
| --- | --- |
| `sectionName` | 必填。二级键，宿主装配名（与产物里的 `name` 对齐）。 |
| `planName` | 可选。本仓规划名；与 `sectionName` 不同即别名不一致，投影会记 `alias-mismatch`。 |
| `source` | 可选。注册方声明的 `PromptSourceId`（7 个来源之一）；只用于消解产物里无法区分的同名节（例如部署 persona 与 preset persona）。 |
| `layer` | 可选。这段文本来自哪个配置文件（若有）。 |
| `rewrittenByWaterfall` | 可选。注册方显式观测到 waterfall 改写了登记文本；未记 ≠ `false`。 |
| `shadowedBy` | 可选。`PromptShadow`（`visible` 带被挤走的来源名，或 `opaque` 表示遮蔽关系不可见）；未记 ≠ 没被遮蔽。 |
| `parts` | 可选。段内块数组 `PromptPart[]`；纯数据入参，由调用方决定喂什么。 |
| `registeredText` | 可选。注册时刻的原文；投影时与产物文本比较，得到是否被 waterfall 改写。 |

- **优先与派生**：投影时 `rewrittenByWaterfall` 先看本字段显式值，其次比较 `registeredText` 与产物文本；两者都没有则不输出该字段（不是 `false`）。
- **同名多条**：投影按 `sectionName` 建索引，同名多条只认第一条，保证确定性。
- **注册方事实**：本仓 sink 写入的条目固定带 `sectionName`、`source: 'atelier-section'`，并按可用性带 `layer` / `registeredText` / `planName`；不写 `rewrittenByWaterfall`、`shadowedBy`、`parts`（注册时未知）。

### 4. 不变量与状态 / 生命周期

- **只记真正注册的节**：规划里 `executable: false` 的行没有注册动作，不由本仓账本记录；账本是不含推测的普通数据。
- **只由注册方填**：不从产物反推贡献者；没有账本记录时投影不会猜标注。
- **纯数据**：字段全部只读、可 JSON 序列化；随 scope 账本 `record` 整批替换、`forget` 清空。
- **冻结字段集**：装配侧与线上 DTO 的镜像关系由测试守着，漂移会在编译期失败。

### 5. 错误与失败语义

- 本类型不产生运行时错误；字段缺失就是「未记录」。
- 账本里出现重复 `sectionName` 属于上游 bug，投影取第一条而不是抛错；条目不合法形状不在本类型契约内（`readCatalogSource` 之类的防御只适用于目录 source，不适用于账本）。

### 6. 扩展点

- **新增字段**：先在 `PromptSectionLedgerEntry` 加可选字段，并同步 `src/contract/prompt-preview-route.ts` 的 `PromptPreviewLedgerEntry` 镜像与 `test/prompt-preview-route/wire.test.ts`。
- **注册方扩展**：自带账本的注册方可填 `rewrittenByWaterfall`、`shadowedBy`、`parts` 等注册方才知道的事实；本仓 sink 只填注册时刻能确知的事实。
- **不要写回产物**：账本只读于投影，不回写宿主注册表；`PromptSourceId` 是契约词表，新增来源需改 contract 与 GLOSSARY。

### 7. 示例或测试指针

- 生产端：`src/assembly/sink.ts` 的 `registeredEntries`。
- 测试：`test/prompt-preview-segments/segments.test.ts`（每段标注、账本来源优先、别名与 missing 诊断、②/③ 同名节只按账本区分）；`test/prompt-preview-segments/ledger.test.ts`（sink 写账本的范围与不写未知事实）；`test/prompt-preview-route/wire.test.ts`（线上 DTO 与装配侧镜像可互相赋值）。

### 8. 相关链接

- [prompt-preview.md](prompt-preview.md)、[assembly README](../assembly/README.md)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)

## buildPromptSegments

### 1. 一句话职责

纯投影函数：把宿主 `assemble()` 的产物（`HostPromptAssembly` 结构镜像）与注册侧账本折成按 7 个一级来源分组的 `PromptSegmentsView`。它不重跑装配、不重跑层合并、不事后猜贡献者。

### 2. 定义 / 入口

- **定义**：`src/assembly/segments.ts`。
- **公共出口**：`src/assembly/index.ts`（同时 re-export 视图 DTO 类型；DTO 唯一定义在 `src/contract/prompt-preview.ts`）。
- **入参形状**：同文件定义的宿主镜像 `AssembledSection`、`AssembledContext`、`ToolDeclaration`、`HostPromptAssembly`（带 `Host` 前缀，不是契约）与 `PromptProjectionObservations`。
- **输出 DTO**：`PromptSegmentsView`、`PromptSourceGroup`、`PromptSegment`、`UnattributedPromptSegment`、`PromptSegmentDiagnostic`、`PromptSegmentParts`、`PROMPT_SOURCE_ORDER`，均定义在 `src/contract/prompt-preview.ts`；浏览器 chunk 经 `src/dsh/client/chunk-contracts.ts` type-only 可达。
- **调用方**：`src/dsh/host/prompt-preview.ts`（宿主侧调用 `buildPromptSegments`）；档位 ②③④ 用 `emptyPromptSegments`，`plan-failed` 档仍用 `buildPromptSegments`（装配已发生）。

### 3. 行为契约

- **输入**：`assembly`（`sections` / `contexts` / `variables` / `tools` 四通道）、`ledger`（`PromptSectionLedgerEntry` 数组）、`observations`（默认 `{}`，`presetComposed?: boolean | undefined` 三态观测）。
- **固定 7 组**：输出 `sources` 恒按 `PROMPT_SOURCE_ORDER` 给齐 7 组且保留空组，顺序固定为 `harness-identity`、`deployment-persona`、`preset-persona`、`atelier-section`、`tool-guidance`、`runtime-context`、`tool-declaration`；`unattributed` 与 `diagnostics` 恒为数组。
- **账本索引**：按 `sectionName` 建索引，同名多条只认第一条。
- **sections 归因**：优先使用账本条目声明的 `source`；否则按宿主命名约定：`harness:identity` → `harness-identity`，前缀 `deployment:persona-` → `deployment-persona`，前缀 `atelier:` → `atelier-section`，前缀 `tools:` → `tool-guidance`；认不出的进入 `unattributed`，不猜来源。
- **contexts 与 tools**：每条 context 一律归 `runtime-context`（`surface: 'context'`），账本条目的其余标注仍生效，但账本的 `source` 不覆盖它；每条 tool 一律归 `tool-declaration`（`surface: 'tool'`，文本取工具声明的 `description`），不读账本条目；`variables` 不属于任何一级来源，不进任何组，也不进 `unattributed`。
- **段标注**：`planName` / `layer` / `parts` 仅在账本记了时带入；`rewrittenByWaterfall` 取账本显式值，否则当 `registeredText` 有值时按「注册原文 ≠ 产物文本」计算，两者都没有则缺席；`shadowedBy` 取账本显式值，否则仅对以 `deployment:persona-` 开头的 section，在 `observations` 含 `presetComposed` 字段且其值不等于 `false` 时标 `{visibility: 'opaque'}`（`true` 与观测失败的 `undefined` 都算不可见；字段缺席或 `false` 不标）。字段缺席与否定严格区分。
- **段内块**：`parts` 原样带入；`promptSegmentParts(segment)` 仅在 `parts.length > 1` 时返回 `expandable: true` 并给原块；否则返回 `expandable: false` 且给单块 `{name, text}`（不丢整段文本；空块表也不展开）。
- **诊断**：
  - `alias-mismatch`：已归组段落的 `planName` 存在且不等于 `name`；带 `messageKey: 'diagnostic.segment.aliasMismatch'`、`params: {host, plan}`。
  - `missing-from-assembly`：账本记录（按 `sectionName` 去重后）在 `sections` / `contexts` / `tools` 任一通道都找不到；带 `messageKey: 'diagnostic.segment.missingFromAssembly'`、`params: {sectionName}`。
  - 诊断是信号，不是错误；不抛出、不改数据。
- **排序**：组序固定；组内及 `unattributed` 按 `name` 的 code-unit 升序（不依赖 locale/ICU）；诊断按 `(code, name)` 的 code-unit 升序。
- **空骨架**：`emptyPromptSegments()` 返回 7 个空组、空 `unattributed`、空 `diagnostics`，只给装配未发生的降级档使用，不表示「装配发生了但没有来源贡献」。
- **自足输出**：全部是可 JSON 序列化的普通数据，不挂方法、不引用别的层类型。

### 4. 不变量与状态 / 生命周期

- **纯函数**：无 React、无 `node:`、无宿主 import，不读宿主 `systemPrompt` 私有层，不做装配/合并；测试 `purity.test.ts` 钉住。
- **不修改入参、不共享可变引用**：返回的对象与输入隔离；同一输入两次求值逐字段相同，输入数组顺序打乱不影响分组结果（组内重排）。
- **缺席即未记**：账本没记的标注不发明；来源认不出就进 `unattributed`。
- **单一定义**：视图 DTO 只在 `src/contract/prompt-preview.ts` 定义一次，本模块仅 re-export；跨层接缝由 `test/prompt-preview-seam.test.ts` 守。
- **无状态**：不缓存、不响应外部变化；调用方每次传入当次产物与当次账本。

### 5. 错误与失败语义

- **全函数**：不抛出，也没有错误 Union；诊断以数据形式返回。
- **观测三态**：`{ presetComposed: undefined }`（观测失败）与 `{}`（没做观测）运行时不同，代码用 `in` 区分，前者标 `opaque`，后者不标。
- **账本重复/缺失**：同名多条只取首条；账本记了但产物没有的条目转为 `missing-from-assembly` 诊断，不为它编造段。
- **降级档**：装配没有发生时由调用方使用 `emptyPromptSegments()` 的空骨架，并配 `degraded` 档位表达降级，投影本身不承载档位。

### 6. 扩展点

- **`observations`**：读面能观测到但产物看不见的事实从这里注入；新增 observation 字段须在此类型与投影逻辑同步。
- **来源词表**：新增 `PromptSourceId` 属于契约变更（`src/contract/prompt-preview.ts` + `PROMPT_SOURCE_ORDER` + GLOSSARY「来源（Source）」7 类词条）。
- **宿主结构镜像**：`HostPromptAssembly` 等镜像留在装配层且带 `Host` 前缀；不要把它们并入 contract。
- **跨 chunk 消费**：客户端只能经 `src/dsh/client/chunk-contracts.ts` 拿 DTO 类型，运行期投影只在宿主侧调用（`src/dsh/host/prompt-preview.ts`）。

### 7. 示例或测试指针

- 真实调用点：`src/dsh/host/prompt-preview.ts`（档 ① 与 `plan-failed` 传入 `assembly`、`ledger ?? []` 与 preset 观测；档位 ②③④ 用 `emptyPromptSegments`）。
- 测试：`test/prompt-preview-segments/segments.test.ts`（7 组固定、每种来源 fixture、段标注与 `rewrittenByWaterfall` 缺席语义、遮蔽可见/不可见、块展开、别名与 missing 诊断、不可归因、②/③ 只按账本区分、排序稳定与可序列化）；`test/prompt-preview-segments/purity.test.ts`；`test/prompt-preview-segments/ledger.test.ts`；`test/prompt-preview-seam.test.ts`；`test/host-prompt-preview.test.ts`（宿主读面真实调用与降级空骨架）。

### 8. 相关链接

- [prompt-preview.md](prompt-preview.md)、[assembly README](../assembly/README.md)、[contract README](../contract/README.md)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)

## createPromptLedger

### 1. 一句话职责

创建一份按 scope 分桶的注册侧账本 `PromptLedger`：提供记录、撤销与查询「某 scope 当前注册了哪些节」的纯内存表。

### 2. 定义 / 入口

- **定义**：`src/assembly/ledger.ts`（同文件定义 `PromptLedger`）。
- **公共出口**：`src/assembly/index.ts`（值导出 `createPromptLedger`，类型导出 `PromptLedger`）。
- **接线**：`src/dsh/host/assembly.ts` 的 `applyAssembly` 每行创建一份账本，传给 `createAssemblyService({ ledger })` 并以内部服务键 `PROMPT_LEDGER_SERVICE = 'agentPromptLedger'` 提供；`src/dsh/host/prompt-preview.ts` 经该键读同一实例；`src/assembly/sink.ts` 在挂载成功与 dispose 时写入/清除记录。

### 3. 行为契约

- **`record(scope, entries)`**：整批替换该 scope 的记录；传空数组等价于清空。记录内容为 `readonly PromptSectionLedgerEntry[]`。
- **`forget(scope)`**：删除该 scope 的全部记录；sink 的注册 `dispose()` 调用它。
- **`of(scope)`**：返回该 scope 当前记录；没记过返回空数组，不返回 `undefined`。
- **内存实现**：用 `WeakMap<object, readonly PromptSectionLedgerEntry[]>` 按 scope 对象分桶，不持有 scope 强引用；scope 被回收后记录随之消失。
- **不做归因**：账本只存注册方交来的记录，不到产物里反推，不补充 `rewrittenByWaterfall` / `shadowedBy` / `parts`。

### 4. 不变量与状态 / 生命周期

- **按 scope 隔离**：不同 scope 的记录互不可见；同一 scope 的生命周期跨「挂载 → dispose → 重挂载」时，新挂载的 `record` 全量替换旧记录，不是累加。
- **纯内存、无 IO**：不读宿主、不读文件、不依赖 React，只是普通数据表。
- **共享实例**：同一插件行里写入方（sink）与读面（预览）必须拿到同一实例，否则读面只会看到空表；因此由宿主行创建并注入，而非由服务私有创建（私有账本仅测试可用）。
- **不扩大冻结面**：`AgentAssembly` 的成员表不含账本；账本经 `AssemblyServiceOptions.ledger` 单独注入。

### 5. 错误与失败语义

- 接口全函数，不抛异常、没有错误 Union。
- 未知 scope 的 `of()` 返回 `[]`（空表），不区分「从未记录」与「记录后清空」。
- 写入调用方负责传入正确的 `PromptSectionLedgerEntry`；本模块不做形状校验。

### 6. 扩展点

- **自定义账本**：`AssemblyServiceOptions.ledger` 接受任何实现 `PromptLedger` 的对象；生产默认由宿主行用 `createPromptLedger()` 创建。
- **新增字段**：沿用 `PromptSectionLedgerEntry` 的扩展点与线上 DTO 镜像。
- **不要把它做成服务成员**：账本是宿主行之间的交接（写方 sink 与读方预览共享），不是 `AgentAssembly` 契约的一部分。

### 7. 示例或测试指针

- 接线：`src/dsh/host/assembly.ts`（创建、注入、provide 服务键）、`src/dsh/host/prompt-preview.ts`（读取）、`src/assembly/sink.ts`（`record` / `forget`）。
- 测试：`test/prompt-preview-segments/ledger.test.ts`（挂载后列出真实注册节、不可执行行不记、dispose 清空、重挂载替换不累加、失败不留半份记录、无挂载 scope 为空）。

### 8. 相关链接

- [prompt-preview.md](prompt-preview.md)、[assembly README](../assembly/README.md)、[dsh README](../dsh/README.md)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)
- [GLOSSARY](../../GLOSSARY.md)

## PromptLedger

### 1. 一句话职责

注册侧账本的接口契约：按 scope 回答「本仓 sink 注册了哪些节」，供注册方写入、读面查询与投影消费。

### 2. 定义 / 入口

- **定义**：`src/assembly/ledger.ts`。
- **公共出口**：`src/assembly/index.ts`（type 导出）。
- **实现**：`createPromptLedger`；写入方 `src/assembly/sink.ts`；读面 `src/dsh/host/prompt-preview.ts`，经 `src/dsh/host/assembly.ts` 提供的 `PROMPT_LEDGER_SERVICE`。

### 3. 行为契约

- 只有三个方法：`record(scope, entries)`（整批替换该 scope 记录；空数组即清空）、`forget(scope)`（删除该 scope 记录）、`of(scope)`（返回当前记录；没有返回空数组）。
- `scope` 参数类型是 `object`，实际传入 `AssemblyScope` / Agent scope；键按对象身份，不做结构比较。
- 记录值是 `PromptSectionLedgerEntry[]` 的只读视图；账本不解释字段，字段语义由投影决定。

### 4. 不变量与状态 / 生命周期

- 按 scope 分桶、无强引用（`WeakMap` 语义）；scope 释放记录即消失。
- `record` 全量替换，`forget` 后 `of` 返回空数组。
- 纯内存、无 IO、无 React；不是 `AgentAssembly` 成员，实例由插件行持有并注入。
- 只记录「真正注册的节」，不记录 `executable: false` 规划行与注册时未知的事实。

### 5. 错误与失败语义

- 全函数、不抛异常；对未知 scope 查询返回 `[]`。
- 不校验条目形状；调用方负责传入合法 `PromptSectionLedgerEntry[]`。

### 6. 扩展点

- 自定义实现可注入 `AssemblyServiceOptions.ledger`；必须保持「按 scope、全量替换、无强引用」语义。
- 不要向 `AgentAssembly` 增加账本成员；扩展记录字段走 `PromptSectionLedgerEntry` 与线上 DTO 镜像。

### 7. 示例或测试指针

- 生产实现：`src/assembly/ledger.ts`；接线与读面：`src/dsh/host/assembly.ts`、`src/dsh/host/prompt-preview.ts`。
- 测试：`test/prompt-preview-segments/ledger.test.ts`（scope 记录、替换、清空与失败路径）。

### 8. 相关链接

- [prompt-preview.md](prompt-preview.md)、[assembly README](../assembly/README.md)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)、[GLOSSARY](../../GLOSSARY.md)

## PromptSourceGroup

### 1. 一句话职责

视图契约中的一个一级来源分组：把一个 `PromptSourceId` 与归入该来源的段列表绑在一起；视图固定给齐 7 组（空组保留），是排序与渲染的契约事实，不是实现细节。

### 2. 定义 / 入口

- **定义**：`src/contract/prompt-preview.ts`（唯一一份）；`src/assembly/index.ts` 仅 type-only re-export 供本域读者命名。
- **公共出口**：`src/contract/index.ts`；浏览器 chunk 经 `src/dsh/client/chunk-contracts.ts` type-only 可达。
- **相关契约**：同文件定义 `PromptSourceId`、`PROMPT_SOURCE_ORDER`、`PromptSegmentsView`、`PromptSegmentBase` / `PromptSegment` / `UnattributedPromptSegment`、`PromptShadow`、`PromptSegmentParts`、`PromptSegmentDiagnostic`；运行期投影是 `src/assembly/segments.ts` 的 `buildPromptSegments`。
- **接缝守卫**：`test/prompt-preview-seam.test.ts`（DTO 只在契约层定义一次；镜像留在装配层且带 `Host` 前缀；chunk 只经 `chunk-contracts` 可达且为 type-only）。

### 3. 行为契约

- **分组形状**：`PromptSourceGroup` 由 `source`（`PromptSourceId`）与 `segments`（`readonly PromptSegment[]`）组成；`PromptSegmentsView` 由固定 7 组的 `sources`、`unattributed` 与 `diagnostics` 组成。
- **7 个来源与固定顺序**（`PROMPT_SOURCE_ORDER`，已冻结）：`harness-identity`（宿主内联身份节）、`deployment-persona`（部署级 persona 前缀/后缀）、`preset-persona`（preset scope 的同名 persona，遮蔽部署级）、`atelier-section`（本仓 sink 注册的行）、`tool-guidance`（工具插件/执行器注册的 `tools:` 说明节）、`runtime-context`（插件 `systemPrompt.context()` 的运行时 context）、`tool-declaration`（`ToolsService` 单一 provider 的工具声明）。
- **段形状**：有来源的段是 `PromptSegment`（`source` 必填），`PromptSegmentBase` 提供 `name`（宿主装配名）、`surface`（`'section' | 'context' | 'tool'`）、`text` 与可选的 `planName`、`layer`、`rewrittenByWaterfall`、`shadowedBy`、`parts`；无法归因的段是 `UnattributedPromptSegment`（`source?: undefined`）。
- **遮蔽与分块**：`PromptShadow` 为 `{visibility: 'visible', displaced}` 或 `{visibility: 'opaque'}`；`PromptSegmentParts` 为 `{expandable, parts}`，只有多块记录才可展开。
- **诊断形状**：`PromptSegmentDiagnostic` 含 `code`（`alias-mismatch` 或 `missing-from-assembly`）、`name`、`message`，并经 `DiagnosticWire` 携带 `messageKey` 与 `params`（键化约定见 [ADR-0010](../adr/0010-diagnostic-wire-keys.md)）。
- **消费方**：`src/assembly/segments.ts` 的 `buildPromptSegments` / `emptyPromptSegments` 生产该视图；`src/dsh/host/prompt-preview.ts` 宿主侧调用后把成品交给客户端。

### 4. 不变量与状态 / 生命周期

- **空组也保留**：恒为 7 组、顺序恒为 `PROMPT_SOURCE_ORDER`；任何消费方（宿主读面、降级档占位、UI 排序）不得自己再抄一份顺序。
- **同一输入逐字段稳定**：组内按 `name` 的 code-unit 升序，诊断按 `(code, name)` 升序；输出是可 JSON 序列化的普通数据。
- **单一定义**：视图 DTO 只存在于 `src/contract/prompt-preview.ts`，装配层只 re-export；宿主镜像（`HostPromptAssembly` 等）属于装配层，不并入契约。
- **词表一致**：7 个来源的成员与顺序与 GLOSSARY「来源（Source）」词条一一对应，由 `test/prompt-preview-segments/purity.test.ts` 校验。

### 5. 错误与失败语义

- 该类型是纯数据契约，不产生运行时错误；没有错误 Union，也不抛异常。
- 无法归入任何来源的段走 `unattributed`，不硬凑 `source`；投影诊断（别名不一致、账本记录缺失）是信号数据，不是异常。
- 降级档使用 `emptyPromptSegments()` 的空骨架（7 个空组），但该骨架本身不是「7 个来源均无贡献」的声明，后者由装配真正发生时的投影表达。

### 6. 扩展点

- **新增来源**：属于契约变更，需同步 `PromptSourceId`、`PROMPT_SOURCE_ORDER`、`src/assembly/segments.ts` 的归因规则、GLOSSARY 与相关测试；不得在消费方复制一份顺序表。
- **新增字段**：先改 `PromptSegmentBase` / `PromptSegment` 等契约类型，再同步宿主镜像 `HostPromptAssembly` 与线上 DTO 的接缝测试；不把宿主结构镜像拉进契约。
- **客户端读法**：chunk 只读契约类型（经 `src/dsh/client/chunk-contracts.ts`），不调用装配层运行期函数。

### 7. 示例或测试指针

- 生产：`src/assembly/segments.ts` 的 `buildPromptSegments` 与 `emptyPromptSegments`；调用方 `src/dsh/host/prompt-preview.ts`。
- 测试：`test/prompt-preview-segments/segments.test.ts`（固定 7 组、空装配为空组、来源分组与排序）；`test/prompt-preview-segments/purity.test.ts`（命名与 GLOSSARY 7 来源一致）；`test/prompt-preview-seam.test.ts`（定义唯一、镜像不撞名、chunk 可达）；`test/prompt-preview-route/wire.test.ts`（线上 DTO 与装配侧镜像可互相赋值）。

### 8. 相关链接

- [prompt-preview.md](prompt-preview.md)、[contract README](../contract/README.md)、[assembly README](../assembly/README.md)
- [ADR-0009 提示词预览的数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)

## 其余公共导出速览

以下符号不单独展开，按 `src/assembly/index.ts` 的导出分组列出职责与契约要点；签名与字段形状以源码和 `src/contract/` 为准。

### planner 常量

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `MODEL_SYSTEM_SECTION` | `atelier:model-sys` | per-model system 行；仅 `sysPrompt` 非空时出现，可执行，`interpolate: false` |
| `PERSONA_PREFIX_SECTION` | `deployment:persona-prefix` | persona 行；沿用宿主原生名以便遮蔽部署级 prefix，空正文也保留，可执行 |
| `SKILLS_SECTION` | `atelier:skills` | preset-skills 规划行；`executable: false`，由 07 执行 |
| `TOOLS_CHANNEL_SECTION` | `channel:tools` | tools 通道锚点；不可执行 |
| `DIGEST_CHANNEL_SECTION` | `channel:digest` | digest 通道锚点；不可执行 |
| `FIRST_MESSAGE_CHANNEL_SECTION` | `channel:first-message` | first-message 通道锚点；不可执行 |
| `PRE_STEP_CHANNEL_SECTION` | `channel:pre-step` | pre-step 通道锚点；不可执行 |

### sink 与分段投影的其余导出

| 符号 | 定义 | 要点 |
| --- | --- | --- |
| `AssemblyServiceOptions` | `src/assembly/sink.ts` | `config?`、`onMount?`、`ledger?` 三选填字段；经 `src/assembly/index.ts` type 导出 |
| `PROMPT_SOURCE_ORDER` | `src/contract/prompt-preview.ts`，经 `src/assembly/segments.ts` re-export | 冻结的 7 来源固定顺序 |
| `emptyPromptSegments` | `src/assembly/segments.ts` | 7 空组 + 空数组的空骨架，只给装配未发生的降级档 |
| `promptSegmentParts` | `src/assembly/segments.ts` | 仅 `parts.length > 1` 可展开；否则单块给整段文本，空块表也不展开 |
| `AssembledSection` / `AssembledContext` / `ToolDeclaration` / `HostPromptAssembly` | `src/assembly/segments.ts` | 宿主装配产物的结构镜像，带 `Host` 前缀，不是契约 |
| `PromptProjectionObservations` | `src/assembly/segments.ts` | `presetComposed` 可选布尔三态观测（`true` / `false` / `undefined`，字段缺席另算）；缺席 ≠ `undefined` |
| 视图 DTO re-export | `src/contract/prompt-preview.ts` | `PromptPart`、`PromptSegment`、`PromptSegmentBase`、`PromptSegmentDiagnostic`、`PromptSegmentDiagnosticCode`、`PromptSegmentParts`、`PromptSegmentSurface`、`PromptSegmentsView`、`PromptShadow`、`PromptSourceGroup`、`PromptSourceId`、`UnattributedPromptSegment`；定义只在 contract 一份 |

### catalog 公共面

| 符号 | 定义 | 要点 |
| --- | --- | --- |
| `CATALOG_DESCRIPTION_MAX_LENGTH` | `src/assembly/catalog.ts` | `500`；描述折空白后按该上限截断，含省略号 |
| `CATALOG_SOURCE_KIND` | 同上 | `'agents-catalog'`；目录消息的稳定 source kind |
| `CATALOG_STALE_SOURCE_KIND` | 同上 | `'agents-catalog-stale'`；过期说明独立的 source kind，不当作目录 |
| `projectCatalog` | 同上 | registry 顺序保留；空显示名回退 `agentName`；描述折空白并截到 500（超长取前 497 字符加 `...`）；`modelOrder` 拷贝；`missingTools` / `missingSkills` 排序；aliases 末尾追加；`mode` 未定义时省略，`incomplete` 必在 |
| `catalogCanonicalText` | 同上 | 首两行是 mode 的 JSON 元组（无则空串）与 `incomplete`（假则空串），随后每 entry 一行 JSON 元组（agent 7 元组 / alias 2 元组），`\n` 连接 |
| `catalogDigest` | 同上 | 对 `catalogCanonicalText` 调注入的 hash；alias 目标不进摘要 |
| `planCatalogPublish` | 同上 | 有 `batchDigest`：相同 `{remove, update:false}`，不同 `{replace, update:true}`；否则有 `visibleDigest`：相同 `{keep, false}`，不同 `{append, true}`；否则 `newIsEmpty` → `{keep, false}`，否则 `{append, false}` |
| `catalogSourcePayload` | 同上 | 由 snapshot 与 `update` 组 durable source：`kind`、`form: 'catalog'`、`entries`、可选 `mode` / `incomplete` / `update` |
| `createCatalogMessage` | 同上 | 深冻结的 user 消息：给定 id、单个 text block（`renderCatalog` 文本）、`source` payload |
| `readCatalogSource` | 同上 | 校验 kind 与结构并读回 `CatalogSnapshot`；不可读/kind 不符返回 `undefined`，不抛 |
| `digestCatalogSource` | 同上 | 读回后重算摘要；不可读返回 `undefined` |
| `renderCatalog` | 同上 | 生成单个 `<system-reminder>` 英文消息：agent/alias 分节、空集合与 update 清空句、mode / incomplete 行；文本做 `&` / `<` / `>` 转义，名字用反引号 |
| `createCatalogStaleMessage` | 同上 | 深冻结的 user 消息；单 text block（`renderCatalogStale`）；source `{kind: 'agents-catalog-stale', form: 'catalog-stale'}`，无 entries |
| `renderCatalogStale` | 同上 | 过期说明的 `<system-reminder>` 文本；`reason` 转义后原样转出 |
| Catalog 类型族 | 同上 | `CatalogAgentEntry`、`CatalogAgentInput`、`CatalogAliasEntry`、`CatalogEntry`、`CatalogGateInput`、`CatalogHash`、`CatalogMessage`、`CatalogProjectionInput`、`CatalogPublishPlan`、`CatalogRenderOptions`、`CatalogSnapshot`、`CatalogSource`、`CatalogStaleMessage`、`CatalogStaleSource`、`CatalogTextBlock`；经 `src/assembly/index.ts` type 导出 |

catalog 的宿主接线在 `src/dsh/host/catalog.ts`（pre-step 监听器注入 SHA-256 与消息 id）；测试见 `test/agent-catalog.test.ts`（投影、digest canonical form、摘要门、渲染、durable source round-trip、冻结消息与 pre-step 接线）。
