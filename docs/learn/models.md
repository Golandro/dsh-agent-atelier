# 模型与别名：一次会话用哪个模型

状态：**现行学习文档（2026-12-17）**。

Agent 文档的 `modelOrder` 写的不是某条写死的模型字符串，而是意图名。为了让意图名能按项目调优、按用户覆盖并在失败时回退，Agent Atelier 把「模型条目」「纯指针别名」和「运行时失败台账」分成三层。这一页按它们生效的顺序讲解。

## 问题：provider/model 会变，Agent 的意图不该跟着变

如果每个 Agent 都直接写 `deepseek/deepseek-chat`，那么换模型、换 provider、临时停用某个路线都要改所有 Agent 文档。更糟的是，会话失败后没有地方记录「这条路最近经常挂」，回退顺序也无从谈起。

## 从意图名到实际路由

### 模型条目

`registry.yaml` 的 `models:` 下一条真实模型：provider / model 对，加上 per-model 系统提示词、`available` 开关与可选的 `modelGroup`、`effort`。调优层（人设补充、可用性）挂在这里，不挂别名。字段规则由 [`readRegistryLayer`](../reference/catalog.md#readregistrylayer) 校验，合并后的形状见 [`ModelDefinition`](../reference/contract.md#modeldefinition)。

### 别名

`registry.yaml` 的 `aliases:` 下一条**纯指针**，指向一个或多个模型条目名；Agent 的 `modelOrder` 按别名点名。别名自身不带 provider、model 或提示词——它是意图名，不是模型。池是**有序**的：解析时按声明顺序走，不会自动轮转（[`AliasDefinition`](../reference/contract.md#aliasdefinition)）。

### 别名注册表

别名与模型条目合并后的唯一查询面（[`AliasRegistry`](../reference/contract.md#aliasregistry)），与 [Agent 注册表](README.md#agent-注册表)正交：Agent 注册表管「谁在」，别名注册表管「用哪个模型」。解析引擎、目录注入与 UI 都从这里读；构造入口见 [`createAliasRegistryService`](../reference/catalog.md#createaliasregistryservice)。

### 层

`registry.yaml` 的一个来源文件：工作区层 `<project>/.dsh/agents/registry.yaml` 压过全局层 `$DSH_HOME/agents/registry.yaml`，同名条目工作区胜。一层读坏即整层弃用并记 [诊断](README.md#诊断)，绝不半合并。层是文件来源，不等同于提示词预览里的[来源](composition.md#来源)。

### 生效声明

跨层合并后实际生效的那一条声明，连同它所在的层：工作区层与全局层同名时，赢家是工作区层那一条。写面按生效声明解析落点文件；UI 的只读判定与「去哪个文件写」都从这里读。名字相同的模型或别名在合并面最多只有一条。

### 发现

跨层校验产出的数据（错误级或提示级）：悬空别名、模型目标不存在、raw `model:` 逃逸口、多对一、池混用等。发现与诊断同为「不阻断」信号，但发现面向「可修」，由 UI 呈现。纯检查入口是 [`inspectAliasRegistry`](../reference/catalog.md#inspectaliasregistry)，它只读已合并快照和普通 agent 输入，不读文件、不解析模型链。

### Dsh-default

指向 DSH 子代理默认模型对的内置别名（[`DEFAULT_ALIAS_NAME`](../reference/catalog.md#defaultaliasname)）。装载时读取默认对并快照；匹配不到已声明条目时合成一条隐式模型条目，保持「别名 = 纯指针」不变式。该名在 `models:` 与 `aliases:` 两处都是保留字；`invalidate(key?)`（按作用域 key 或全清）是唯一刷新点。

## 从声明到一次选择

### 模型链

按 Agent 的 `modelOrder`（别名展开）或 legacy `model:` 顺序排列的候选路由序列。纯函数解析器按声明顺序选第一个通过可用性、白名单与 effort 门的候选；链耗尽时返回携带整条链的错误数据，而不是异常。唯一引擎入口是 [`resolveModelChain`](../reference/resolve.md#resolvemodelchain)，全部注入输入见 [`ChainResolutionContext`](../reference/resolve.md#chainresolutioncontext)。

### 候选

模型链解析器展开别名池或 legacy 数组后得到的单个路由条目。胜者不带 `skipped`，其余候选带跳过原因或 `not-reached`，都留在一份解析报告里（[`ChainResolutionReport`](../reference/contract.md#chainresolutionreport)）。候选按声明顺序排列；运行时台账只把 `degraded` 的候选在同一池内整体靠后，不改变门规则。

### 失败台账

控制核心的记录器按路由键归并的运行时失败观测，含失败次数、限流连续次数与窗口。记录与投影共用键编码与阈值；resolve 只读投影，不改写持久配置。路由键由 [`routeKey`](../reference/resolve.md#routekey) 生成，形状见 [`ChainObservations`](../reference/contract.md#chainobservations)。

### 健康度

由失败台账投影到模型条目上的临时视图（`active` / `degraded` / `disabled`），入口是 [`withAvailability`](../reference/resolve.md#withavailability)。它不写回 `available`，不丢行、不重排；没有台账时不发明结论。`available` 是用户的持久配置，`health` 是临时投影，两者不互相改写。

<details>
<summary>健康度阈值与窗口细节</summary>

`available: false` 的条目直接读作 `disabled`，不再查询台账。否则无记录为 `active`；同类失败达到 [`DEGRADED_FAILURES`](../reference/resolve.md#degradedfailures)（2 次）记为 `degraded`；或者窗口内连续限流达到 [`RATE_LIMIT_STREAK`](../reference/resolve.md#ratelimitstreak)（3 次）且 `now - rateLimitSince <= RATE_LIMIT_WINDOW_MS`（60 秒，含边界）记为 `degraded`。`now` 未注入时不判限流窗口。常量与判定同源于 `src/resolve/observations.ts`，记录器复用同一组值。

</details>

## 去哪里看细节

- 操作步骤：[新增模型条目与别名](../guides/add-model-alias.md)
- 代码验证：先用 [`inspectAliasRegistry`](../reference/catalog.md#inspectaliasregistry) 看配置发现，再用 [`resolveModelChain`](../reference/resolve.md#resolvemodelchain) 看链解析结果
- 域文档：[catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)、[control README](../control/README.md)
- 术语：[模型条目](../../GLOSSARY.md)、[别名](../../GLOSSARY.md)、[别名注册表](../../GLOSSARY.md)、[层](../../GLOSSARY.md)、[生效声明](../../GLOSSARY.md)、[发现](../../GLOSSARY.md)、[模型链](../../GLOSSARY.md)、[候选](../../GLOSSARY.md)、[失败台账](../../GLOSSARY.md)、[健康度](../../GLOSSARY.md)
