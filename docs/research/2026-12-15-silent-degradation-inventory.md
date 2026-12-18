# 静默退化清单（枚举）

> 日期：2026-12-15。范围：`src/dsh/host/` 全部 13 个文件（3051 行）。**M6 复测（2026-12-17）**：14 个文件 / 3522 行——多出的 `src/dsh/host/summon-health.ts` 是 R2 返修新增的掩码失败台账（清单第 4、5 项的读面），不是新的探测面。
> 背景：`0.2.2-rc.1` → `0.3.0-rc.2` 升版（commit `21a6fff`）修了九项连接器漂移，其中两项是**静默退化**——改名之后代码不报错，只是「拿不到能力就当没有」，于是产品悄悄少了一条保证。本文把这一类分支一次枚举完，不靠下次升版时再撞一遍。
> 性质：**枚举与判据**，不是 API 事实。API 事实在 `docs/agents/harness-facts.md`；过程经验在 `docs/research/2026-12-15-dsh-upgrade-lessons.md`。

## 判据

结构镜像（ADR-0001：宿主包不在运行时 import，服务形状靠本地结构声明）的代价是**改名不报错**。于是每一处「读宿主能力」的代码都必须回答一个问题：

> 拿不到这个能力时，它是让产品**失去一条承诺过的保证**，还是只是**这个功能本版本不可用**？

- **前者进清单**：授权、隔离、限制、可观测性——这四类保证的共同点是「沉默地少一条」不会被使用者察觉。模型照样跑、面板照样开、接口照样 200，只是边界不见了。
- **后者进「已排除」**：少一个可选文件系统、少一个预设服务，结果是「这个功能没有」，使用者看得见、代码路径短、没有隐含承诺。

三条附加边界，用来处理灰区：

1. **「没观测到」不能当成「没发生」。** 观测类分支返回 `false` / `[]` / `undefined` 时，要问：这个返回值在**消费侧**是不是与另一个事实同形？如果同形（`[]` 既可能是「没注册」也可能是「读不到」），就是静默退化——因为消费侧无法区分，必然在某个方向上撒谎。
2. **「服务缺席」与「服务在但形状不对」必须分开。** 前者是部署选择，后者是版本漂移。把它们合并成一个分支（`typeof x.method !== 'function' → undefined`）等于把版本漂移伪装成部署选择，这是本清单里出现最多的形状。
3. **已修的部分要认出来是哪一半。** `#115` 修的两项，修的都是「内层」：抛出的错误要传播、挂了的围栏要 fail-closed。两项「外层」的门（能力探测本身）**没有动**——见清单第 1、3 项。这是本文最重要的发现。

## 共同形状：能力探测即降级

`src/dsh/host/` 里共 11 个 `typeof x.method !== 'function'` 探测点，全部走同一个形状（**M6 复测口径**：`check` 第 8 项按 `===`/`!==` 两种比较与下标形式一起扫，实测 **13 行 / 14 处探测**；本节这 11 个是写作当时的 `!==` 计数，两个数字不要混用）：

```ts
if (typeof service.someMethod !== 'function') return undefined
```

`src/dsh/host/catalog.ts:394` 把它抽成了 `callableService`（一个探测点服务四处调用：`src/dsh/host/catalog.ts:284` 的 workingDirectory、`src/dsh/host/catalog.ts:317` 的 tools、`src/dsh/host/catalog.ts:331` 的 skills、`src/dsh/host/catalog.ts:356` 的 agentPresets），注释是「absent reads as undefined」——**「方法名不对」被读成「服务不存在」**。其余内联出现：`src/dsh/host/core.ts:163`（`allowedRoutes`）、`src/dsh/host/core.ts:215`（`plan`/`registerAssemblySections`）、`src/dsh/host/core.ts:233`（`currentSelection`）、`src/dsh/host/ui-host.ts:244`（`admit`）、`src/dsh/host/prompt-preview.ts:440`（`entries`）、`src/dsh/host/prompt-preview.ts:480`（`composedPreset`）、`src/dsh/host/prompt-preview.ts:528`（`plan`）、`src/dsh/host/prompt-preview.ts:550`（`model.current`）、`src/dsh/host/summon.ts:528`（`tools.restrict`）、`src/dsh/host/summon.ts:577`（`workingDirectory.ensure`）。

按判据分：**清单内 5 个探测点**（第 1、3、4、8/9、12 项，其中第 8、9 项共用 `callableService`），**第 13 项的触发点 1 个**（`src/dsh/host/prompt-preview.ts:528`），**已排除 5 个**（`src/dsh/host/core.ts:215`、`src/dsh/host/core.ts:233`、`src/dsh/host/prompt-preview.ts:440`、`src/dsh/host/prompt-preview.ts:550`、`src/dsh/host/summon.ts:577`）——它们的结果都是「功能不可用」，不是「保证消失」。`callableService` 那一个探测点服务四处调用，按调用点分：tools/skills 进清单（第 8、9 项），workingDirectory/agentPresets 属「已排除」。

这个形状本身不是错——ADR-0001 决定了只能结构探测。错的是**探测失败后的默认值选成了「没有这项能力」**，而不是「拒绝工作」。升版时宿主改一个方法名，这些点会同时安静地退回默认值，而 `pnpm run check` 全绿。清单要盯的正是那 6 处（5 个探测点 + 第 13 项的触发点）：它们的默认值恰好等于「边界不存在」。

## #115 已修的两项（作为范式）

这两项不是本文的清单项，而是**正确做法的样板**，后面每一项的正解都照它们写。

**允许列表：抛错必须传播。** 宿主对「enabled 但空列表」抛错。这个错误在 `src/dsh/host/core.ts:175` 被直接调用、不 try——吞掉它就等于把「坏掉的允许列表」变成「没有允许列表」，即所有路由放行。钉法是负面断言：`test/host-wiring.test.ts:615` 断言 `optionalSelectionPolicy` 对坏服务**抛错**。

**认证围栏：挂了服务就 fail-closed。** `src/dsh/host/ui-host.ts:133` 判 `!('peer' in admission)`，任何非 Peer 形状（含畸形响应）一律拒绝，只有服务**完全缺席**才放行（`src/dsh/host/ui-host.ts:117`）。钉法是四条断言：peer 放行、401/403 拒绝、畸形 403（`test/host-wiring.test.ts:770`）、服务缺席才放行（`test/host-wiring.test.ts:706`）。

范式总结成一句：**判据不是「这个函数返回什么」，而是「一条非法输入会不会被拒绝」。** 下面每项的「负面断言形状」都按这个口径写。

## 清单（逐项）

### 一、授权（3 项）

#### 1. 允许列表：方法名不对即等于没有允许列表

- **位置**：`src/dsh/host/core.ts:163`
- **当前行为**（**已修，#136 批一**）：修复前，服务存在而 `allowedRoutes` 不是函数 → `return undefined` → `optionalSelectionPolicy` 返回 `undefined` → `src/resolve/model-chain.ts:134` 判 `policy === undefined` 为「全部允许」，用户配置的模型白名单**整条消失**且没有任何日志。现在同一形状**抛错**（`src/dsh/host/core.ts:163`），错误沿 `resolveSelectionPolicy` → 链解析传播；只有 `ctx.get('subagentModelSelection')` **完全缺席**才返回 `undefined`。
- **被削弱的保证**：授权。用户在宿主设置里限定了这个 Agent 只能用哪几条路由，这是产品承诺的硬边界，不是偏好。
- **为什么它和 #115 修的不是同一件事**：`#115` 修的是 `allowedRoutes()` **抛错**时的传播（`src/dsh/host/core.ts:175`）。而这里说的是方法**根本不存在**（改名、降级宿主、半旧版本）。后者连抛错的机会都没有。
- **正确的 fail-closed 行为**：服务在场而接口不合规 → 抛错（或返回一个「拒绝一切」的策略），让挂载失败或路由解析失败。理由与 #115 完全一致：无法确认白名单时，不能当作没有白名单。
- **负面断言形状**：给 `optionalSelectionPolicy` 一个**没有** `allowedRoutes` 成员的服务对象，断言它 `toThrow`，而不是返回 `undefined`。正对照是 `test/host-wiring.test.ts:615`（宿主 enabled 但空列表的抛错要传播）与「服务完全缺席 → `undefined`」。已钉：`test/host-wiring.test.ts:623` 的两个 fixture（旧名 `allowedModels` 残留、成员存在但不可调用）。

#### 2. 允许列表：返回形状不对即等于没有允许列表

- **位置**：`src/dsh/host/core.ts:180`
- **当前行为**（**已修，#136 批一**）：修复前，`allowedRoutes()` 返回非数组（对象、`null`、字符串）→ `return undefined` → 同样落到「全部允许」；逐项过滤还有一层：路由项形状不对就 `continue`，于是 `{routes: [{}, {}]}` 被过滤成空数组再变回 `undefined`。现在非数组**抛错**（`src/dsh/host/core.ts:180`），畸形项也**抛错**（`src/dsh/host/core.ts:190`、`src/dsh/host/core.ts:194`），而显式空数组返回 `{routes: []}`（拒绝一切，`src/dsh/host/core.ts:202`）——三态各有各的意思，不再合并成 `undefined`。
- **被削弱的保证**：授权。**畸形输入比缺失输入更危险**：缺失至少是「用户没配」，畸形是「用户配了但被静默作废」。
- **正确的 fail-closed 行为**：非数组 → 抛错。数组里出现不可解析的项 → 抛错（或至少把「丢弃了几项」记进诊断），不能过滤后当空集。
- **负面断言形状**：`allowedRoutes: () => ({})` 与 `allowedRoutes: () => [{}]` 两个 fixture 都断言抛错；再加一条正对照 `allowedRoutes: () => []` 必须得到**拒绝一切**的策略而不是 `undefined`（宿主对「enabled 但空列表」是抛错，只有 `enabled: false` 才落到 `undefined`；本仓把空数组映射成 `{routes: []}`，即拒绝一切，与宿主那一侧同向）。已钉：`test/host-wiring.test.ts:638`（非数组四种答案 + 六种畸形项）与 `test/host-wiring.test.ts:605` 的正对照 `{routes: []}`。

#### 3. 认证围栏：方法名不对即等于没有围栏

- **位置**：`src/dsh/host/ui-host.ts:244`
- **当前行为**（**已修，#136 批一**）：修复前，`connection` 服务存在而 `admit` 不是函数 → `optionalConnection` 返回 `undefined` → `src/dsh/host/ui-host.ts:117` 的 `if (dependencies.connection !== undefined)` 整段跳过 → **控制面所有路由无认证放行**，包括 `/commit` 这类写路由。现在同一形状返回一个**恒拒 403** 的围栏（`src/dsh/host/ui-host.ts:244`，并 warn 一次），`admit()` 本身抛错也归 403；无围栏分支只留给「服务完全缺席」。挂载不失败是裁决：面板是运维唯一的自救入口。
- **被削弱的保证**：授权。这是整个 bundle 最重的一条：面板能改 agent 文档、改模型绑定。
- **为什么它和 #115 修的不是同一件事**：`#115` 把 `requestRejection()` 换成 `admit()`，并把**挂了服务之后**的分支改成 fail-closed（`src/dsh/host/ui-host.ts:133`）。但「服务在、方法名不对」被 `optionalConnection` 提前归入「服务缺席」，绕过了那个 fail-closed 分支。旧名 `requestRejection` 的残留部署会正好命中这里：服务在、围栏不在、请求放行。
- **正确的 fail-closed 行为**：`connection` 服务在场而 `admit` 不可调用 → 视为部署错误：要么在挂载时抛错（`applyUiHost` 直接失败，路由不挂），要么让围栏恒拒（403）。只有 `ctx.get('connection')` 完全为空时才允许无围栏——这正是 `test/host-wiring.test.ts:706` 已经钉住的那条语义。
- **负面断言形状**：`connection: {}`（有服务、无 `admit`）时 `handleControlRequest` 必须返回 403；与现有 `test/host-wiring.test.ts:770` 的畸形 admission 断言并列，形成「三种失败形状，同一种结局」。已钉：`test/host-wiring.test.ts:723`（走完整 `applyUiHost` 挂载路径，旧名 `requestRejection` 残留 → 403）与 `test/host-wiring.test.ts:751`（`admit()` 抛错 → 403）。

### 二、隔离与限制（4 项）

#### 4. 工具掩码：scoped tools 不可用即不施加

- **位置**：`src/dsh/host/summon.ts:529`
- **当前行为**（**已修，#136 批一；R2 返修见下**）：修复前，`agent.ctx.tools` 缺席或 `restrict` 不是函数 → 只 `scope.logger.warn` → `src/control/summon.ts:148` 的 `summonRestriction` 算出的掩码被丢弃，于是**原生 `subagent`/`subagent_fork` 与递归的 `summon_agent` 全部保持可见**。现在同一形状**抛错**（`src/dsh/host/summon.ts:529`），`agent/created` 的处理失败使这次创建失败。**R2 返修**：抛错只对本仓召唤出来的子 Agent（`pending` 命中）成立；对已存在的 Agent（根 Agent、原生委派、别的插件的 Agent）改为记录进 `AGENT_SUMMON_HEALTH_SERVICE` 并 warn 一次——那类 Agent 已经创建，「创建失败」不是可选项，硬抛只会连带拿掉 `summon_agent` 与 `agent/created` 监听器（R2 F1 实测的静默 fail-open）。见 `src/dsh/host/summon.ts:472` 的两条路径说明。
- **被削弱的保证**：隔离。这个 bundle 的存在理由之一是「用 `summon_agent` 替换原生委派」，让专家带 persona 和工具面。掩码没施加时，产品表面上是「atelier 的专家系统」，实际退回成「原生 subagent + 一个多余的工具」。
- **正确的 fail-closed 行为**：Agent 创建时掩码施加失败 → 拒绝创建这个子 Agent（`installRestrictions` 抛错，`startActivation` 随之失败），而不是让一个不受限的子 Agent 跑起来。`src/dsh/host/summon.ts:496` 的 assembly 分支已经是这个写法，可以照抄。
- **负面断言形状**：给一个 `ctx.tools` 没有 `restrict` 的 Agent，断言 `agent/created` 处理抛错 / 该 Agent 不被创建；再加一条：正常路径下 `tools.getAll(child)` 里不含 `subagent`。已钉：`test/summon.test.ts:404`（`childTools: 'missing'` → 召唤 reject，`childMasks` 为空）与同文件的正对照（正常路径掩码为 `{deny: [...]}`）；R2 返修加 `test/summon.test.ts:421`（已存在的 Agent 同形状不 reject、失败进健康表）与 `test/summon.test.ts:451`（非 reserved 不 reject 的正对照）。

#### 5. 工具面应用：任何异常即放行

- **位置**：`src/dsh/host/summon.ts:549`
- **当前行为**（**已修，#136 批一；R2 返修见下**）：修复前，整个「算掩码 → 施加掩码 → 校验必需工具」被一个 `try` 包住，`catch` 只 warn，注释明说这是故意的（「The native entries stay visible if it does, so the model can still work」）。现在那个 `catch` 已删：`restrict()` 抛错直接上抛（`src/dsh/host/summon.ts:549`），创建失败而不是带一个不受限的子 Agent 跑起来；只剩「声明了但不可见的必需工具」仍是 warn（D9，不削弱边界）。**R2 返修**：与第 4 项同一分叉——非 reserved 的 Agent 上 `restrict()` 抛错改为记录 + warn（`src/dsh/host/summon.ts:551`），不再让整个注入回调失败。
- **被削弱的保证**：隔离。这是**明示的 fail-open**——设计时把「模型能干活」排在「边界成立」前面。第 4 项是它的窄版本（只覆盖服务缺席），这一项覆盖其余所有异常。
- **正确的 fail-closed 行为**：掩码失败 → 子 Agent 创建失败，错误上抛给 `summon_agent` 的调用方。理由：一个没有掩码的子 Agent 与「召唤失败」相比，后者是使用者能理解并重试的失败，前者是看不见的越权。若确实要保留兼容开关，应该是显式配置（像 `keepNativeSubagentTools` 那样），而不是异常时的隐式兜底。
- **负面断言形状**：让 `tools.restrict` 抛错，断言子 Agent 创建失败（或 `summon_agent` 工具调用返回错误），**不是**「warn 一句然后继续」。已钉：`test/summon.test.ts:477`（`childTools: 'throwing'` → reject）；R2 返修加 `test/summon.test.ts:442`（已存在 Agent 上 `restrict()` 抛错改为记录）与 `test/summon.test.ts:468`（循环不因一个 Agent 失败而撤销已施加的掩码）。

#### 6. 非 continuable provider：persona 与掩码不施加

- **位置**：`src/dsh/host/summon.ts:407`
- **当前行为**（**已修，#136 批一**）：修复前，`provider.continuable === true` 之外的一切 provider → 没有本地子 Agent → 只 warn 一句「the persona and child tool mask are not applied」，然后**照常启动**，模型收到「started subagent ...」的成功回执。现在同一形状**拒绝召唤**（`src/dsh/host/summon.ts:407` 抛错），工具调用返回错误。
- **被削弱的保证**：隔离 + 承诺。工具描述（`src/dsh/host/summon.ts:306`）对模型说的是「The expert runs as a separate agent with its own persona, model chain and tool composition」——外部后端 provider 上这句话不成立，但工具照样返回成功。
- **正确的 fail-closed 行为**：`summon_agent` 只在能施加 persona 与掩码的 provider 上工作。其他 provider → 工具调用返回错误（「该后端无法承载 atelier 专家」），而不是降级成一个裸委派。这是「承诺了什么就必须做到，做不到就拒绝」，而不是「做不到就少做一点」。
- **负面断言形状**：`provider.continuable` 为 `false`/缺失时，`summon_agent` 的 `execute` 抛错；正对照是 continuable 为 `true` 时返回 `{kind:'activation'}` 且子 Agent 的 persona 节已注册。已钉：`test/summon.test.ts:381`（单元层，含正对照）与 `test/host-tools.test.ts:182`（真机工具注册表 + 执行器，`isError: true` 且 `starts` 为空）。

#### 7. 深度上限：provider 不能执行即放弃上限

- **位置**：`src/control/summon.ts:105`（载体：`src/dsh/host/summon.ts:394` 只把警告写进日志）
- **当前行为**（**已修，#136 批一**）：修复前，调用方（配置或宿主设置）给了 `maxDepth`，但 provider 的 `capabilities.depthLimit` 为 false → 攒一条警告、把 `depth` 置 `undefined` → 委派深度**不受限**，宿主行只是把这条警告打进日志。现在 `planSummonStart` **抛错**（`src/control/summon.ts:106`），这次召唤被拒；未配置上限时计划不变。
- **被削弱的保证**：限制。深度上限是防递归爆炸的唯一硬闸（工具掩码里隐藏 `summon_agent` 是另一条，见第 4 项，但那是「子 Agent 看不到」，不是「不能创建」）。
- **正确的 fail-closed 行为**：配置了上限而 provider 不能执行 → 拒绝这次召唤（或拒绝在该 provider 上使用带 `maxDepth` 的配置）。「无法执行这条限制」不能等于「取消这条限制」——这正是 #115 在允许列表上学到的同一课。
- **负面断言形状**：`planSummonStart(session, {depthLimit: false, ...}, 2)` 断言抛错或返回一个「拒绝」形状，**不是**返回 `maxDepth: undefined` 的警告版计划。已钉：`test/summon.test.ts:126`（`toThrow(/cannot enforce maxDepth/)`，附两条正对照：`depthLimit: true` 带 `maxDepth: 2`、未配置上限时计划不变）。

### 三、可观测性（8 项）

#### 8. 目录：tools 服务缺席时对「声明了但不可见的工具」沉默

- **位置**：`src/dsh/host/catalog.ts:318`
- **当前行为**（**已修，#135 批二 2a**）：修复前，`callableService(ctx, 'tools', 'getAll')` 拿不到（`src/dsh/host/catalog.ts:317`）→ 整个 `missingTools` 探测块跳过 → 每个 Agent 的 `missingTools` 恒为空数组。更严重的是 `incomplete` 标志**没有置位**（`src/dsh/host/catalog.ts:315` 初始 `false`，只有 skills 分支会改它）。于是目录消息以「完整」的口吻发布，而工具可见面根本没检查过。现在两个探测面同一口径：服务读不到即 `incomplete = true`（与「快照不完整」合流），且仍然不在不可读面上断言缺失。
- **被削弱的保证**：可观测性。目录的用途就是让模型知道「这个专家现在缺哪些必需工具」（`src/assembly/catalog.ts:434` 会把它渲染成 `missing tools: ...`）。缺席时目录不是「沉默」，是**断言了相反的事实**：看起来一个都不缺。
- **正确的 fail-closed 行为**：tools 服务拿不到 → `incomplete = true`。这与 skills 分支的既有裁决一致（`src/dsh/host/catalog.ts:341` 的「Never assert absence over an incomplete discovery; only say so」，`src/dsh/host/catalog.ts:342`）——同一份目录里，两个探测面用了两套口径，这本身就是 bug。
- **负面断言形状**：无 tools 服务的 context 里跑一次 `agent/pre-step`，断言快照 `incomplete === true`，且渲染文本含 `Discovery is incomplete`（`src/assembly/catalog.ts:417`）。已钉：`test/agent-catalog.test.ts:793`（负面）、`test/agent-catalog.test.ts:805`（正对照：两个面都读得到时目录仍是完整的）、`test/agent-catalog.test.ts:778`（同组的 skills 面）。

#### 9. 目录：skills 服务缺席时同样沉默

- **位置**：`src/dsh/host/catalog.ts:332`
- **当前行为**（**已修，#135 批二 2a**）：修复前，`callableService(ctx, 'skills', 'snapshot')`（`src/dsh/host/catalog.ts:331`）拿不到 → `missingSkills` 恒空、`incomplete` 不置位。注意 `src/dsh/host/catalog.ts:341` 的 incomplete 只在**服务在但快照不完整**时置位——服务整个缺席反而比服务半残更「完整」，这是反的。现在服务缺席与「快照不完整」合流，同一个 `incomplete` 标志。
- **被削弱的保证**：可观测性。同第 8 项：预设技能缺失是「这个专家现在少几条能力」，静默等于宣布它齐备。
- **正确的 fail-closed 行为**：服务缺席 → `incomplete = true`，与「快照不完整」合流。
- **负面断言形状**：无 skills 服务时快照 `incomplete === true`；与「`snapshot.complete === false` 时 `incomplete === true`」现有用例并列。已钉：`test/agent-catalog.test.ts:778`（负面）、`test/agent-catalog.test.ts:805`（正对照：两个面都读得到时目录仍是完整的）。

#### 10. 目录：发布失败保留旧目录，模型不知情

- **位置**：`src/dsh/host/catalog.ts:170`
- **当前行为**（**已修，#137 批二 2b**）：修复前，`publishCatalog` 抛错 → `catch` 只 warn 一句「agent catalog skipped」→ `return decision`（原样返回，不改消息）。模型继续持有**上一份**目录。而目录的替换语义明确要求「旧名字不再可用」（`src/assembly/catalog.ts:422`）。现在 `catch` 调 `withStaleNotice`（`src/dsh/host/catalog.ts:182`），往 decision 里追加一条独立来源的消息（`agents-catalog-stale`，`src/assembly/catalog.ts:29` 的 `CATALOG_STALE_SOURCE_KIND`），正文由 `renderCatalogStale`（`src/assembly/catalog.ts:286`）渲染，失败原因原样带出。同一个 step 只加一条（`isStaleNotice` 去重，`src/dsh/host/catalog.ts:192`）。
- **被削弱的保证**：可观测性 + 承诺。目录是一份「当前可用名单」，模型据此选名字。发布失败时它拿到的是一份**过期名单**，且没有任何字段说明这一点。
- **正确的 fail-closed 行为**：保留旧目录可以（比清空更安全），但必须**说明**：在 decision 里附一条「本次目录刷新失败，以下名单可能已过期」的说明消息。与 `src/dsh/host/prompt-preview.ts:283` 的 note 机制同构。**为什么是独立 source kind 而不是 `CatalogSource` 加个标志位**：说明不是一份目录，给它目录形状的 payload 会让 `lastCatalog`（`src/dsh/host/catalog.ts:368`）把空条目的摘要当成「模型已经有的那份」。
- **负面断言形状**：让 `publishCatalog` 依赖的 registry 抛错，断言返回的 `decision.messages` 里有一条显式的「目录可能过期」说明，**不是**原样返回。已钉：`test/agent-catalog.test.ts:657`（负面）、`test/agent-catalog.test.ts:680`（正对照：正常发布不出现该说明）、`test/agent-catalog.test.ts:690`（一个失败的 step 只加一条）。

#### 11. 预览：账本读不到被呈现成「本仓没注册任何节」

- **位置**：`src/dsh/host/prompt-preview.ts:498`
- **当前行为**（**已修，#137 批二 2b**）：修复前，`ctx.get(PROMPT_LEDGER_SERVICE)` 拿不到（原 `src/dsh/host/prompt-preview.ts:446`）→ `return []` → 原来的 `ledger.length === 0` 成立 → 附上 `NO_ATELIER_SECTIONS_NOTE`，其原文是「本次装配的 scope 上没有本仓注册的节」（`src/dsh/host/prompt-preview.ts:598`）。现在 `ledgerOf`（`src/dsh/host/prompt-preview.ts:498`）返回 `readonly Entry[] | undefined`：`undefined` 是「服务没挂载」，与「读到了但为空」分开。`notes` 的三分支在 `src/dsh/host/prompt-preview.ts:287`：服务缺席 → `NO_LEDGER_SERVICE_NOTE`（`src/dsh/host/prompt-preview.ts:649`，键 `diagnostic.preview.notes.noPromptLedger`）；读到了且为空 → `NO_ATELIER_SECTIONS_NOTE`；读到了且有内容 → 都不加。
- **被削弱的保证**：可观测性，且是**主动撒谎**：把「读不到账本」呈现成「本仓没注册节」。这两件事在 UI 上是完全不同的结论——后者说明装配配置错了，前者说明读取通路断了。装配行与读面是两个 bundle row（`src/dsh/host/assembly.ts:25` 的键就是这条交接），漏挂一行完全可能。
- **正确的 fail-closed 行为**：账本服务缺席 → 单独的说明（本次落地用 `notes` 的 `noPromptLedger` 而不是 `missing` 的缺口项，理由见下），文案说「账本服务未挂载，本仓的归因不可用」；`NO_ATELIER_SECTIONS_NOTE` 只在账本**读到了且为空**时使用。**为什么走 notes 而不是 missing**：账本缺席不影响装配成功，硬塞进 `missing` 就得连带挑一个降级档，而 ①②③④ 没有一个说的是「装配好了但归因读不到」——为它新开一档的代价（UI 三处 switch + 契约注 + 四档口径）远大于收益；`notes` 本来就是「其余事实」的容器，两条互斥的说明放这里最贴合。
- **负面断言形状**：不提供 `PROMPT_LEDGER_SERVICE` 时，响应的 `notes` 里出现账本缺口项、**不出现** `noAtelierSections` 键。已钉：`test/host-prompt-preview.test.ts:660`（负面）、`test/host-prompt-preview.test.ts:677`（正对照：账本在但为空 → `noAtelierSections`）、`test/host-prompt-preview.test.ts:690`（正对照：账本有内容 → 两条都不出现）。

#### 12. 预览：preset 观测抛错被呈现成「没有 preset 在 compose」

- **位置**：`src/dsh/host/prompt-preview.ts:476`
- **当前行为**（**已修，#137 批二 2b**）：修复前，`composedPreset.call(...)` 抛错 → `catch { return false }`。`false` 在消费侧（原 `src/assembly/segments.ts:183`）的含义是「没观测到 preset 在 compose」→ 部署级 persona 节**不标** `shadowedBy: {visibility: 'opaque'}`。同一形状还有两处更早的返回：服务不是对象（`src/dsh/host/prompt-preview.ts:478`）、方法不是函数（`src/dsh/host/prompt-preview.ts:480`）。现在 `presetComposedIn` 返回 `boolean | undefined`（`src/dsh/host/prompt-preview.ts:476`），`catch` 里返回 `undefined`（`src/dsh/host/prompt-preview.ts:486`）；投影侧的 `presetShadowOpaque`（`src/assembly/segments.ts:159`）把 `true` 与 `undefined` 都算作「遮蔽关系不可见」，只有 `false` 与**字段缺席**不标。
- **被削弱的保证**：可观测性，且违反 ADR-0009 的明文后果：「被遮蔽」只能由自带账本的注册方展示；宿主节的遮蔽关系显示为「不可见」，**不猜**。现在的行为是「观测失败就当没发生」，即用「未记录」冒充「没有」——而契约里这两个含义是分开的（`shadowedBy` 缺席 = 未记录）。
- **正确的 fail-closed 行为**：观测失败 → 标 `opaque`（「遮蔽关系不可见」），而不是留空。函数名 `presetComposedIn` 返回 `boolean` 是根因：它把三态（有 / 没有 / 不知道）压成了两态。返回 `boolean | undefined` 即可，`undefined` 走 `opaque`。**边界（#129 裁决）**：只有「抛错」算「不知道」；方法返回非字符串仍算「观测到了、结论是没有 preset」——把它也算进去会打红 `test/host-prompt-preview.test.ts:604` 那条钉「没有 preset 在 compose 时不标遮蔽」的用例，而那条钉的是另一件事。字段缺席（没有 `agentPresets` 面）同样不标：那是部署没有这一层，不是读失败。
- **负面断言形状**：`composedPreset` 抛错时，部署级 persona 段的 `shadowedBy` 为 `{visibility:'opaque'}`，**不是** `undefined`。已钉：`test/host-prompt-preview.test.ts:619`（负面）、`test/host-prompt-preview.test.ts:642`（正对照：服务整个不在场 → 不标）、`test/host-prompt-preview.test.ts:604`（正对照：返回 `undefined` → 不标，原断言保持绿）。

#### 13. 预览：规划函数抛错时 `plan` 静默缺席

- **位置**：`src/dsh/host/prompt-preview.ts:526`
- **当前行为**（**已修，#137 批二 2b**）：修复前，装配服务的 `plan()` 抛错 → `catch { return undefined }`；回落直算也抛错 → 同一个 `return undefined`。响应里 `plan` 缺席。契约说 `plan` 只有档位 ②④ 会缺席（原 `src/contract/prompt-preview-route.ts:194`），而这里是在档位 ① 缺席的第三种原因。现在 `safePlan` 返回两态 `PlanAttempt`（`src/dsh/host/prompt-preview.ts:511`）：`planned` 带 plan、`failed` 带原因。① 档在 `src/dsh/host/prompt-preview.ts:299` 把 `failed` 折成新档位 `plan-failed`（`src/contract/prompt-preview-route.ts:99`），`degraded.missing` 里带一条 `plan` 缺口（`src/contract/prompt-preview-route.ts:121` 的闭集新增项）。
- **被削弱的保证**：可观测性。UI 对 `plan === undefined` 的渲染是「模型链无法解析，或组装服务未挂载；该 Agent 当前不可召唤」（`src/client/locales/zh.ts:173`）——文案列了两种原因，实际原因（规划函数抛错）不在其中，而且这句话会让用户去查一个不存在的问题。
- **正确的 fail-closed 行为**：规划抛错 → 带一条缺口项（`plan` 是纯函数，抛错说明有真 bug），让响应能区分「链耗尽」「服务缺席」「规划失败」三种。`safePlan` 的名字暗示「失败不该毁掉预览」是对的，但「不毁掉」不等于「不说」。**为什么新开一档而不是复用 ③**：③ 的语义是「宿主面不可用」，而这里装配真的发生了（`assembly` / `ledger` / `segments` 都是本次真数据），用它等于抹掉那一档其余字段可信的原因。这是**契约变更**，已写进 `src/contract/prompt-preview-route.ts:179` 的档位说明与 `PROMPT_PREVIEW_TIERS`（`src/contract/prompt-preview-route.ts:109`）。
- **负面断言形状**：让 `assembly.plan` 抛错，断言响应的 `degraded.missing` 里有一条 plan 相关缺口，**不是**只有 `plan` 字段为空。已钉：`test/host-prompt-preview.test.ts:704`（负面，同时断言 `tier === 'plan-failed'` 且 `assembly` 仍在）、`test/host-prompt-preview.test.ts:723`（正对照：正常规划无该缺口）。

#### 14. 失败账本：`requestContext` 缺席时全部失败不入账

- **位置**：`src/dsh/host/failures.ts:164`
- **当前行为**（**已修，#135 批二 2a**）：修复前，`payload.agent.session.requestContext?.()` 缺席或返回 `undefined` → `return`，不记录。设计上这是对的：「不可判定不入账」（`src/dsh/host/failures.ts:172` 的注释，理由是不该拿 `agent.model.current()` 顶替——那是下一步的选择）。现在「成员不存在」（宿主形状漂移）与「成员存在但返回 undefined」（正常不可判定）分开：前者 warn 一次（每行一次），后者仍然静默跳过。
- **被削弱的保证**：可观测性 —— 但要说清是哪一半。**单条**不可归因而不入账是设计；**整条通路**因方法改名而失明不是设计。宿主把 `requestContext` 改个名，`src/dsh/host/failures.ts:171` 的可选调用会安静地返回 `undefined`，于是**所有** `agent/request-error` 都不入账 → `src/control/failures.ts:202` 的 `lastFailureCode` 永不更新 → 降级判定（R2 §2.2）永不触发 → 一直失败的模型永远不会被换掉，而日志里一句话都没有。
- **正确的 fail-closed 行为**：区分「这个方法不存在」与「这个方法返回了 undefined」。前者是宿主形状漂移 → **warn 一次**（每行一次，不刷屏）；后者是正常的不可判定 → 静默跳过。一条 warn 就能把「整条通路失明」变成「升版时看得见的问题」。
- **负面断言形状**：`session` 上**没有** `requestContext` 成员时，断言 `warn` 被调用一次且消息含 `requestContext`；正对照是方法存在但返回 `undefined` 时 `warn` 不被调用。已钉：`test/failures-wiring.test.ts:138`（负面）、`test/failures-wiring.test.ts:155`（正对照）。

#### 15. 失败账本：finish chunk 形状漂移时失败不入账

- **位置**：`src/dsh/host/failures.ts:276`
- **当前行为**（**已修，#135 批二 2a**）：修复前，`errorFinishOf`（`src/dsh/host/failures.ts:265`）逐层判形状：不是对象、`type !== 'finish'`、`reason.kind !== 'error'`、`failure` 不是对象、`failure.code` 不是字符串——任一不满足就 `return undefined`，`src/dsh/host/failures.ts:214` 的调用点当它「这个 chunk 不是失败」。现在两态换成三态 `ErrorFinishRead`：形状漂移（`kind` 都对上了却缺 `code`）与「这个 chunk 不是失败」分开，前者 warn 一次。
- **被削弱的保证**：可观测性。这一层**无法**区分「正常的非失败 chunk」（绝大多数）与「失败的 chunk 但形状变了」（升版后）。后者会让腿 B 完全失明，而腿 B 是流式失败的唯一来源。
- **正确的 fail-closed 行为**：形状漂移的检测放在**通道级**而不是 chunk 级：若一个 `type === 'finish'` 且 `reason.kind === 'error'` 的 chunk 拿不到 `code`，这是明确的异常形状（`kind` 都对上了，只是缺字段）→ warn 一次。前半段（`type`/`kind` 不匹配）继续静默，那是正常流量。
- **负面断言形状**：喂一个 `{type:'finish', reason:{kind:'error', failure:{}}}` 的 chunk，断言 `warn` 被调用且消息点明缺 `code`；正对照是普通 chunk 不触发 warn。已钉：`test/failures-wiring.test.ts:210`（负面）、`test/failures-wiring.test.ts:195`（正对照：非 error finish 静默通过）。

## 已排除

以下分支同样「拿不到宿主能力就降级」，但按判据属于「这个功能本版本不可用」，不进清单。

| 位置 | 降级行为 | 为什么不算 |
| --- | --- | --- |
| `src/dsh/host/fs.ts:15` | 无 `fs` 服务 → `optionalFileSystem` 返回 `undefined` → 调用方回落 Node（`src/dsh/host/core.ts:83`、`src/dsh/host/providers.ts:90`） | 宿主 `fs` 服务是**可选替换**（沙箱/远程），Node 是等价实现。没有承诺被削弱，只是走了另一条实现。 |
| `src/dsh/host/ui-host.ts:75` | `control` 或 `webServer` 缺席 → warn 一次，路由不挂（`src/dsh/host/ui-host.ts:77`） | 结果明确可见：面板打不开。没有隐含承诺。注意它**没有**「挂一半」的失败模式——两个依赖一起判。 |
| `src/dsh/host/summon.ts:255` | `tools`/`agents`/`subagents` 任一缺席 → 整行 inert，只 warn（`src/dsh/host/summon.ts:261`） | 整行不注册 = `summon_agent` 不存在。这是「功能不可用」，且因为没有接管，原生委派保持可用，没有半吊子状态。 |
| `src/dsh/host/core.ts:215` | `agentAssembly` 面不全 → 视为未挂载 → 面板规划空（`src/control/core.ts:352`）、预览回落直算 | 装配是可选 row（`src/dsh/host/assembly.ts` 就是为「单独禁用」而拆的）。UI 会显示「组装服务未挂载」。 |
| `src/dsh/host/core.ts:233` | `agentDefaultModel.currentSelection` 不可调用 → 无 `dsh-default` 别名 | 少一个内置别名，用户看得见（别名列表里没有它）。没有边界被削弱。 |
| `src/dsh/host/prompt-preview.ts:440` | `loader` 缺席或 `entries` 不可调用 → `staticConfig` 缺席 | **正确降级**：不是静默，而是追加一条 `host-config` 缺口（`src/dsh/host/prompt-preview.ts:372` 起）。这是清单第 10、11、13 项应该照抄的写法。 |
| `src/dsh/host/prompt-preview.ts:183` | 无活跃会话 / 无 scoped context / 无模型选择 / 无 tools / 无 systemPrompt → 档位 ③ static fallback，逐项 `missing` | **正确降级**：每一档都带 `degraded` + `missing`，UI 只按 `degraded` 判档位。 |
| `src/dsh/host/catalog.ts:287` | `workingDirectory.ensure` 抛错 → 回落 `session.header.cwd`（warn 一次） | cwd 是**发现起点不是身份**（ADR-0007），回落是软边界的设计本身。且已 warn。 |
| `src/dsh/host/summon.ts:575` | `workingDirectory` 缺席或抛错 → 回落 `parent.session.header.cwd`（warn，`src/dsh/host/summon.ts:583`） | 同上。子 Agent 的 cwd 只影响它在哪读文件，不影响任何边界。 |
| `src/dsh/host/summon.ts:496` | `registerAssemblySections` 抛错 → **抛错**，子 Agent 创建失败 | **正确的 fail-closed**，是清单第 4、5 项的正解样板。列在这里作为对照。 |
| `src/dsh/host/wire.ts:144` | 写路由缺客户端标记 → 403 | **正确的 fail-closed**。 |
| `src/dsh/host/wire.ts:201` | 预览读面未挂载 → 503 `unavailable` | **正确的 fail-closed**：明确说「没挂」，不是假装成功。 |
| `src/dsh/host/wire.ts:338` | JSON 解析失败 → `{ok:false}` → 400 | **正确的 fail-closed**。 |

## 对升版流程的含义

1. **升版 checklist 的第 6 步要带这份清单。** `docs/research/2026-12-15-dsh-upgrade-lessons.md` 第 10 节把「修静默退化」排在第 6 位、把「每修一项补一条负面断言」排在第 7 位。这份清单就是第 6 步的**枚举输入**：升版后逐项核对「这一项的宿主能力还在吗」，而不是等行为异常再回溯。

2. **`typeof service.method !== 'function'` 应该在 `src/dsh/host/` 里被当成告警形状。** 11 个同形探测点意味着一次改名会同时静默退化多处。可行的机械守卫：`scripts/check.mjs` 加一项，扫 `src/dsh/host/` 下的方法名探测，要求每个探测点要么有紧邻的 `throw`，要么在允许名单里（现在这个名单应该是空的）。这比每次升版人工读 3051 行便宜得多。

3. **「已修」要认到哪一半。** `#115` 修了两条内层路径（错误传播、挂载后 fail-closed），两条外层的能力探测（`src/dsh/host/core.ts:163`、`src/dsh/host/ui-host.ts:244`）原封不动。经验教训文档说「修完之后 typecheck 是绿的、原有测试也绿」——这条经验要补一句：**修内层不会让外层变绿，因为外层根本没有断言**。第 1、3 项就是那两个缺口。

4. **降级要有「档位」，不要有「默认值」。** 本文里正确的降级全部长成同一个形状：返回一个**带说明的降级结果**（`degraded` + `missing`），让消费侧必须读那个字段才知道发生了什么。错误的降级全部长成另一个形状：返回 `undefined` / `false` / `[]`，让消费侧**无法区分**「没有」与「读不到」。这条差别可以直接当 review 判据用——看返回值能不能表达三态。

5. **可观测性也是保证。** 清单 15 项里有 8 项（第 8–15 项）削弱的是可观测性，看起来比授权轻，但它们的共同后果是「升版时的失明被藏起来」：目录说工具齐备、预览说本仓没注册节、失败账本一条不记。这些恰恰是下次升版**唯一**的早期信号源。把信号源本身做成 fail-open，等于把下一次升版变回「靠行为异常回溯」。

## 统计

- 枚举分支总数：**15 项**进清单（授权 3、隔离与限制 4、可观测性 8），**13 项**进「已排除」（含 6 项「正确 fail-closed」对照）。
- 与 `#115` 两项**同族但未被修**的外层缺口：**2 项**（清单第 1、3 项——`#115` 修的是内层传播/fail-closed，这两个外层探测没动）。
- 其余**新发现 13 项**（其中第 2 项虽同在允许列表面，但是 `#115` 未触及的形状过滤分支）。
- 共用「能力探测即降级」形状的：`src/dsh/host/` 内共 **11 个** `typeof … !== 'function'` 探测点（清单内 5 个 + 第 13 项触发点 1 个 + 已排除 5 个）。
- 已用负面断言钉住的：**13 项**——`#115` 的 2 项（`test/host-wiring.test.ts:615` 的允许列表、`test/host-wiring.test.ts:770` 的围栏，不在上述 15 项之内）+ 清单里的 **11 项**（批一 / M4 #136：第 1–7 项；批二 2a / M3 #135：第 8、9、14、15 项；批二 2b / M5 #137：第 10–13 项）。**15 项现在全部有断言**，每条都配了正对照。

### 批一（M4 / #136）落地记录

第 1–7 项一次落地，判据统一为 #117 范式：**负面断言钉「一条非法输入会不会被拒绝」**，每项配一条正对照。

| 项 | 改法 | 负面断言 | 正对照 |
| --- | --- | --- | --- |
| 1 | 服务在场而 `allowedRoutes` 不可调用 → 抛错 | `test/host-wiring.test.ts:623` | 服务完全缺席 → `undefined`（同用例末行） |
| 2 | 非数组 → 抛错；畸形项 → 抛错；空数组 → `{routes: []}` | `test/host-wiring.test.ts:638` | 空数组得「拒绝一切」（`test/host-wiring.test.ts:605`） |
| 3 | 服务在场而 `admit` 不可调用 → 恒拒 403 的围栏；`admit()` 抛错 → 403 | `test/host-wiring.test.ts:723`、`test/host-wiring.test.ts:751` | 服务完全缺席 → 200（`test/host-wiring.test.ts:706`） |
| 4 | 掩码算得出却施加不了 → 抛错（创建失败） | `test/summon.test.ts:404` | 正常路径掩码 `{deny: [...]}`（`test/summon.test.ts:341`） |
| 5 | 删掉整个掩码分支的 `catch`，`restrict()` 抛错上抛 | `test/summon.test.ts:477` | 同上 |
| 6 | 非 continuable provider → 拒绝召唤 | `test/summon.test.ts:381`、`test/host-tools.test.ts:182` | continuable provider 正常激活且 persona 节已注册（`test/summon.test.ts:381` 后半段） |
| 7 | 配了上限而 provider 不能执行 → 抛错 | `test/summon.test.ts:126` | `depthLimit: true` 带 `maxDepth: 2`；未配上限时计划不变（同用例） |

**棘轮同步**：第 1、4 项改成抛错后，`core.ts#optionalSelectionPolicy` 与 `summon.ts#installRestrictions` 两个探测点变成严格合规，从 `SHAPE_ALLOWLIST` 删除，`ALLOWLIST_CEILING` 从 12 收紧到 **10**（实测 `13 行 / 14 处探测 · 严格合规 3 · 名单 10 条`）。

**形状规则守卫的已知边界（本次实测）**：第 3 项的 `optionalConnection` 改成了「返回恒拒围栏」而不是抛错，因此它仍在名单里——这是**裁决**不是遗漏：挂载时抛错会连带拿掉面板这个唯一自救入口。

### 批二 2b（M5 / #137）落地记录

第 10–13 项：四项都**不新增 throw**，改的是「降级要带说明」这一半。改动面最宽的是第 11、13 项——它们各动四个目录的闭集（契约 ×2 + control 文本 + 中英 locales）。

| 项 | 改法 | 负面断言 | 正对照 |
| --- | --- | --- | --- |
| 10 | 发布失败 → decision 里追加一条独立来源（`agents-catalog-stale`）的说明，正文带失败原文；同一 step 只加一条 | `test/agent-catalog.test.ts:657` | 正常发布不出现该说明（`test/agent-catalog.test.ts:680`）；一个失败 step 只有一条（`test/agent-catalog.test.ts:690`） |
| 11 | `ledgerOf` 返回 `Entry[] \| undefined`；`undefined` → `notes` 的 `noPromptLedger`，空表 → `noAtelierSections`，有内容 → 都不加 | `test/host-prompt-preview.test.ts:660` | 账本在但为空 → `noAtelierSections`（`test/host-prompt-preview.test.ts:677`）；账本有内容 → 两条都没有（`test/host-prompt-preview.test.ts:690`） |
| 12 | `presetComposedIn` 返回 `boolean \| undefined`（只有 `catch` 变成 `undefined`）；投影侧 `presetShadowOpaque` 把 `true`/`undefined` 都标 `opaque`，`false` 与字段缺席不标 | `test/host-prompt-preview.test.ts:619` | 服务整个不在场 → 不标（`test/host-prompt-preview.test.ts:642`）；返回 `undefined` → 不标（`test/host-prompt-preview.test.ts:604`，原断言保持绿） |
| 13 | `safePlan` 返回两态 `PlanAttempt`；`failed` → 新档位 `plan-failed` + `missing` 的 `plan` 缺口 | `test/host-prompt-preview.test.ts:704` | 正常规划无该缺口（`test/host-prompt-preview.test.ts:723`） |

**闭集同步（第 11、13 项各四处）**：`src/contract/prompt-preview-route.ts`（`PromptPreviewMissingItem` 加 `plan`、`PromptPreviewTier` 加 `plan-failed`）、`src/contract/diagnostics.ts`（`preview.notes` 加 `noPromptLedger`）、`src/control/diagnostic-text.ts`（switch 加一条 case）、`src/client/locales/zh.ts` + `en.ts`（中英各加两条：`noPromptLedger` 与 `tier.planFailed` / `banner.planFailed`）。诊断键总数 71 → 72，`test/i18n-diagnostic-emit.test.ts:91` 的硬编码同步。

**棘轮**：本轮**没有新增探测点**（第 12 项的探测点本来就在名单里，改的是它返回什么），形状规则仍是 `13 行 / 14 处探测 · 严格合规 3 · 名单 10 条`，`ALLOWLIST_CEILING` 不动。ui-copy 仍是 67/67 处，键 620 → 623（新增 3 条字典条目：`noPromptLedger`、`tier.planFailed`、`banner.planFailed`），两侧同增。

**为什么第 11 项走 notes 而不是 missing**：账本缺席不影响装配成功，硬塞进 `missing` 就得连带挑一个降级档，而 ①②③④ 没有一个说的是「装配好了但归因读不到」；为它新开一档的代价远大于收益，而 `notes` 本来就是「其余事实」的容器。第 13 项不同：`plan` 缺席本来就只有 ②④ 两种解释，加第三种必须能被消费侧区分，所以它走 `missing` + 新档位。

### R2 返修（#136 评审 needs_revision）落地记录

批一落地后 t6 评审判 `needs_revision`，两条必修：第 4/5 项的 `await` 把失败变成了新的静默 fail-open（F1），抛错范围过宽会把根 Agent 创建也打死（F2）。

**F1（blocker）：注入阶段失败不再静默**

实测（真 cordis + 真 `applySummon`）：注入子 fiber 自己 FAILED（state=3），但 bundle 行仍是 ACTIVE，`await row` 正常 resolve；子 fiber 已收集的 effect 被回滚——`tools.register` 的 disposer 执行（`summon_agent` 工具不存在）、`agent/created` 监听器根本没挂上、同一循环里先施加成功的健康 Agent 掩码被 LIFTED。全程只剩一条 `logger.error`。

改法：**按「这次创建还是不是我们的」分叉**（`src/dsh/host/summon.ts:472` 的两条路径说明）。

- **reserved 子 Agent**（`pending` 命中）：这次调用就是它的创建，抛错 = 创建失败 = 那个不受限的 Agent 从来不存在。仍然抛错。
- **其它 Agent**（根 Agent、原生委派、别的插件的 Agent）：已经创建并在跑，「创建失败」不是可选项；抛错只会连带拿掉工具与监听器。改为记录进 `AGENT_SUMMON_HEALTH_SERVICE`（新模块 `src/dsh/host/summon-health.ts`，与 `live-agents.ts` 同形状）+ 行级 warn 一次。

**为什么选「行级降级信号」而不是「真的让行 FAILED」**：让行 FAILED 不能撤销一个已存在的 Agent 的掩码，只会连带拿掉 `summon_agent` 与 `agent/created`——那正是 F1 实测到的更糟的静默。可读性必须由读面提供：`prompt-preview` 的 `notes` 新增 `diagnostic.preview.notes.summonMaskUnapplied`（带 `params.count` / `params.affected`），`src/dsh/host/prompt-preview.ts:629` 的 `maskUnappliedNote`。**只写 `logger.error` 不算可见**，这条 note 才算。

顺带修正 `src/dsh/host/summon.ts:273`：工具注册与 `agent/created` 监听器移到 sweep 之前，这样无论 sweep 怎么失败，回滚拿掉的都是同一组东西，不会出现「工具在、监听器不在」的半截状态。原注释「must fail the row's load」与实测不符，已改成两条路径的真实语义。

**F2（high）：抛错限定在 reserved**

`summonRestriction` 在正常部署恒返回掩码（全局有原生 subagent 工具名且未 `keepNative` 是常态），所以一次 scoped tools 形状漂移会让**每一次** Agent 创建都 reject，含根 Agent（宿主 `register()` 不吞异常）——会话起不来。而票面 #136 第 4 项只要求「拒绝创建子 Agent」；#132 §3.2 还给第 3 项专门论证过「形状漂移不得拿掉用户的自救入口」。现在抛错限定在 `reserved !== undefined`；非 reserved 走 warn-once + 不施加掩码，保留它作为普通 Agent 的可用性。

**断言（能区分「静默」与「可见」）**：

| 项 | 断言 | 正对照 |
| --- | --- | --- |
| F1（scoped tools 缺席） | `test/summon.test.ts:421`：工具仍在、根 Agent 无掩码、`health.of('root')` 含原因、该 warn 恰好一次 | `test/summon.test.ts:404`：reserved 子 Agent 同形状仍 reject |
| F1（`restrict()` 抛错） | `test/summon.test.ts:442`：记录而非失败 | `test/summon.test.ts:477`：reserved 子 Agent 仍 reject |
| F1（不回滚） | `test/summon.test.ts:468`：一个 Agent 失败后，召唤出的子 Agent 仍被掩码 | 同上 |
| F1（读面，R5 修成行级） | `test/host-prompt-preview.test.ts:443`（**端到端**：真 applySummon + 真 preview，真 `agent/created` 写表，note 真的出现在档位 ① 的回答里，列出受影响的宿主 `agent.id`）、`test/host-prompt-preview.test.ts:735`（读面函数单测：手工塞表） | `test/host-prompt-preview.test.ts:754`：掩码正常时不出现 |
| F2 | `test/summon.test.ts:451`：非 reserved 的 Agent 在 scoped tools 缺席时不 reject | 同用例后半段：reserved 子 Agent 仍 reject |

变异验证：把 F2 的分叉删掉（恢复「一律抛错」）后 `test/summon.test.ts:421` 与 `test/summon.test.ts:451` 同时变红，恢复即绿。

**F3 / F4 / F5（文档）**：逐条读目标行内容核对锚点（`anchors.mjs` 只查范围不查内容，497bda1 声称的「648 处全解析」并不等于指对了），修正 `prompt-preview.ts` 与 `catalog.ts` 的偏移；`docs/reference/i18n.md` 的 71 键 / 61 已发射 / notes（6）同步到 73 / 61 / notes（8）；第 8、9、14、15 项补「已修 / 已钉」标记，与其余 11 项同口径。

### M6 收口核对（2026-12-17，#138）

一次全量 `pnpm run check` 绿（静态 **8/8**、`tsc --noEmit` 绿、vitest **1156 passed / 4 skipped**，71 passed / 1 skipped 文件）后逐项复核：每项**读源码确认改法在位**、**读断言所在行确认它钉的是「非法输入被拒绝」**、**并确认同组有一条正对照**。下表的三列就是验收口径（#132 §10 第 1 条）。

| 项 | 源码已改 | 负面断言 | 正对照 |
| --- | --- | --- | --- |
| 1 允许列表方法名 | `src/dsh/host/core.ts:163` 抛错 | `test/host-wiring.test.ts:623`（两个 fixture：旧名残留、成员存在但不可调用） | `test/host-wiring.test.ts:620`：服务完全缺席 → `undefined` |
| 2 允许列表返回形状 | `src/dsh/host/core.ts:180`（非数组）、`:190` / `:194`（畸形项）抛错；`:202` 空数组 → `{routes: []}` | `test/host-wiring.test.ts:638`（四种非数组答案 + 六种畸形项） | `test/host-wiring.test.ts:605`：`allowed = []` → `{routes: []}` |
| 3 认证围栏 | `src/dsh/host/ui-host.ts:244` 恒拒 403 的围栏 + warn 一次 | `test/host-wiring.test.ts:723`（旧名 `requestRejection` 残留走完整挂载路径）、`:751`（`admit()` 抛错） | `test/host-wiring.test.ts:706`：服务完全缺席 → 200 |
| 4 工具掩码不可用 | `src/dsh/host/summon.ts:529` 抛错（reserved 子 Agent）；非 reserved 记录进 `summon-health` | `test/summon.test.ts:404`（`childTools: 'missing'` → 召唤 reject） | `test/summon.test.ts:341`：正常路径掩码 `{deny: [...]}` |
| 5 工具面异常即放行 | `src/dsh/host/summon.ts:549`：`catch` 已删，`restrict()` 抛错上抛 | `test/summon.test.ts:477`（`childTools: 'throwing'` → reject） | `test/summon.test.ts:474`：正常路径子 Agent 掩码为 `{deny: [...]}` |
| 6 非 continuable provider | `src/dsh/host/summon.ts:407` 拒绝召唤 | `test/summon.test.ts:381`（`rejects.toThrow`）、`test/host-tools.test.ts:182`（真机执行器 `isError: true` 且 `starts` 为空） | `test/summon.test.ts:398`：continuable provider 正常启动且 persona 节已注册 |
| 7 深度上限 | `src/control/summon.ts:106` 抛错 | `test/summon.test.ts:126`（`toThrow(/cannot enforce maxDepth/)`） | `test/summon.test.ts:136`：未配上限时计划不变；`:123`：`depthLimit: true` 带 `maxDepth: 2` |
| 8 tools 服务缺席 | `src/dsh/host/catalog.ts:318` → `incomplete = true` | `test/agent-catalog.test.ts:793`（快照 `incomplete === true` 且文本含 `Discovery is incomplete`） | `test/agent-catalog.test.ts:805`：两个面都读得到时目录完整 |
| 9 skills 服务缺席 | `src/dsh/host/catalog.ts:332` → `incomplete = true` | `test/agent-catalog.test.ts:778`（同一口径） | `test/agent-catalog.test.ts:805`（同上） |
| 10 目录发布失败 | `src/dsh/host/catalog.ts:170` → `withStaleNotice`（`:182`），独立来源 `agents-catalog-stale` | `test/agent-catalog.test.ts:657`（说明消息在，失败原因原样带出） | `test/agent-catalog.test.ts:680`：正常发布不出现；`:690`：一个失败 step 只加一条 |
| 11 账本读不到 | `src/dsh/host/prompt-preview.ts:498` `ledgerOf` 返回 `Entry[] \| undefined`，`:287` 三分支 | `test/host-prompt-preview.test.ts:660`（`noPromptLedger` 在、`noAtelierSections` 不在） | `test/host-prompt-preview.test.ts:677`（空表 → `noAtelierSections`）、`:690`（有内容 → 两条都没有） |
| 12 preset 观测抛错 | `src/dsh/host/prompt-preview.ts:476` 返回 `boolean \| undefined`（`:486` 只在 `catch`）；`src/assembly/segments.ts:159` `presetShadowOpaque` | `test/host-prompt-preview.test.ts:619`（`shadowedBy = {visibility:'opaque'}`） | `test/host-prompt-preview.test.ts:642`（服务不在场不标）、`:604`（返回 `undefined` 不标） |
| 13 规划抛错 | `src/dsh/host/prompt-preview.ts:511` `PlanAttempt`，`:299` 折成 `plan-failed`；契约 `src/contract/prompt-preview-route.ts:99` / `:121` | `test/host-prompt-preview.test.ts:704`（`tier === 'plan-failed'` + `missing` 含 `plan` + `assembly` 仍在） | `test/host-prompt-preview.test.ts:723`：正常规划无该缺口 |
| 14 `requestContext` 缺席 | `src/dsh/host/failures.ts:164`：成员不存在 → warn 一次（每账本一次） | `test/failures-wiring.test.ts:138`（两次失败只 warn 一次，消息含 `requestContext`） | `test/failures-wiring.test.ts:155`：成员在但返回 `undefined` → 不 warn、不入账 |
| 15 finish 形状漂移 | `src/dsh/host/failures.ts:276` `ErrorFinishRead` 三态（`:265` `errorFinishOf`） | `test/failures-wiring.test.ts:210`（`{failure:{}}` → warn 一次，点明缺 `code`） | `test/failures-wiring.test.ts:195`：非 error finish 静默通过、不 warn |

**核对时发现并当场修掉的文档漂移（守卫看不见的部分）**：`anchors.mjs` 只查范围不查内容，所以逐条读了目标行。本轮修了 6 处指错内容的锚点——`catalog.ts:391 → :394`（`callableService` 的探测行本体）、`prompt-preview.ts:549 → :550`（`modelSelectionOf` 的 `typeof current` 在下一行，`:549` 只是取值）、第 6 项工具描述 `summon.ts:283 → :306`、第 6 项断言 `summon.test.ts:360 → :381`（`:360` 是 `keepNative` 那条）、第 11 项 `prompt-preview.ts:633 → :649`（`NO_LEDGER_SERVICE_NOTE` 的常量声明行）、R2 段的 `prompt-preview.ts:615 → :629`（`maskUnappliedNote` 的函数行）并同步参数名 `params.reason → params.count / params.affected`。`docs/research/2026-12-16-host-api-surface-diff.md` 的 `:549` / `:391` 两处同源漂移也已改准。

