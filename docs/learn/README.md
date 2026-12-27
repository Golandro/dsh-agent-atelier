# Learn：Agent Atelier 的核心概念

状态：**现行学习文档（2026-12-17）**。

DeepSeek Harness（DSH）已经能运行会话、调用工具、挂载子代理。它缺的是**可复用的专家定义**：一份写清楚人设、模型偏好、所需工具和预置技能的文档，能在项目之间共享、按项目覆盖，并且可以在侧栏里直接编辑。Agent Atelier 补的就是这一层。

这一页先讲一个专家如何被发现和查询，再给出其余概念的学习顺序。每个概念只在这里定义一次；Reference 与 Guides 需要时链接回来。

## 问题：会话会跑，但专家定义没有家

假设你希望「代码审查」总是用同一段人设、优先走推理模型、只带只读工具。DSH 原生子代理可以启动，但这份配置没有统一存放与复用入口：复制到每个会话里会漂移，写死在代码里又无法按项目调整。

Agent Atelier 把这个缺口变成一个可安装的 Cordis bundle：它发现 `agent.md` 文档，把它们作为服务提供给宿主，并提供写入面与侧栏面板。模型选择、提示词组装与界面渲染仍由各域按自己的契约完成。

## 一个专家如何被发现

### Agent

一个可召唤的专家：人设、模型选用顺序、工具需求与预置技能，由一份 [Agent 文档](#agent-文档)完整定义。Agent 是定义，不是运行中的实例；运行时实例与子代理生命周期仍归 DSH（[`AgentDefinition`](../reference/contract.md#agentdefinition)）。

### Agent 文档

定义一个 Agent 的 Markdown 文件：frontmatter 元数据 + 正文（persona）。正文原样成为该 Agent 的人设；frontmatter 的可编辑字段来自 [frontmatter 字段表](writing.md#frontmatter-字段表)。

### Agent 目录

发现根下的 `<agent-name>/` 目录，一个目录一个 Agent。目录名是 Agent 的寻址键与跨层去重键，显示名缺省回退为目录名；标准文档路径是 `<root>/<agent-name>/<agent-name>.agent.md`。`default` 是保留字（[ADR-0002](../adr/0002-directory-layout-path-identity.md)）。

### 发现根

agent 目录所在的一层配置目录。项目级有 `.dsh/agents` 与 `.agents/agents`，用户级有 `$DSH_HOME/agents` 与 `$DSH_AGENTS_HOME/agents`，随包根是 `bundled`。同名 Agent 由 [Rank](#rank) 决胜：项目级压过用户级，随包最后。

### 工作空间

宿主注册的一个目录（会话按它分组），也是面板选择读写范围的单位：选中它即把该目录交给项目层发现。没有任何工作空间可用时，面板落在 [用户全局](#用户全局)。

### 用户全局

范围里没有项目层时的发现状态：只扫用户级与随包根。面板可能因主动选择、所选工作空间失效、客户端列表不可用三种原因落在这里，三者的用户含义不同。

### Rank

发现根的优先级数，低者胜，是跨根同名 Agent 的决胜规则。rank 由 [Provider](#provider) 声明，合并与去重发生在 [Agent 注册表](#agent-注册表)。

### Agent 来源

Agent 来自哪个发现根（根标签：项目级 / 用户级 / 随包；代码类型 [`AgentSource`](../reference/contract.md#agentsource)）。它与提示词预览里的[来源](composition.md#来源)不是同一个词。

### Origin

Agent 的出身：`built-in`（随包分发）或 `user`（用户或工作区）。来源回答「从哪一层找到」，出身回答「是不是随包资产」。

### Provider

一个定义来源的适配器：只列原始条目、读原文，不做分类、frontmatter 解析或 rank / trust 合并——那些全在 Agent 注册表。文件系统 Provider 是随包默认实现，注册四个文件根与随包根；第三方来源经同一契约接入（[`AgentProviders`](../reference/contract.md#agentproviders)、[`AgentSourceProvider`](../reference/contract.md#agentsourceprovider)）。

### ProviderId

条目与诊断上标注「来自哪个 Provider」的字段，是跨来源同名时的归因依据。注册表只使用 Provider 给出的路径与标识，不自行猜来源。

### Agent 注册表

可发现 Agent 集合与其诊断的唯一查询面（[`AgentRegistry`](../reference/contract.md#agentregistry)）。解析、目录注入与 UI 都从这里读。它按项目根作用域记忆扫描结果与摘要状态，没有文件 watcher；失效由 `invalidate(key?)`（按作用域 key 或全清）或 Provider 变更触发。读服务的构造入口见 [`createAgentRegistryService`](../reference/catalog.md#createagentregistryservice)。

### 诊断

发现或解析期的非致命问题：跳过该文件并记录，不阻断启动，由 UI 呈现。被跳过的 Agent 不可见即不可用。诊断是可修的数据（[`AgentDiagnostic`](../reference/contract.md#agentdiagnostic)）；随包可信来源的非 advisory 失败则升级为硬错误，避免损坏的随包资产被静默忽略。

### 预置技能

Agent 声明的技能名列表，召唤时预先带上，省去技能发现与加载的对话轮次。技能按名引用原生 skills 注册表；存在性只警告，不保证一定能加载。

### 默认 Agent

内置的回退 Agent（agent-name `default`）：无人设、模型走 `dsh-default` 别名；召唤它等价于原生子代理调用，是替换机制的兼容桥。因为它承担回退路径，`default` 是保留字。

<details>
<summary>为什么注册表服务不叫 <code>agents</code></summary>

宿主已经拥有原生的 `agents` 服务。bundle 不能遮蔽原生服务，因此这个服务叫 `agentRegistry`；对外的服务 key 与冻结形状见 [contract README](../contract/README.md#服务-key)。

</details>

## 学习地图

按下面的顺序读，后一页只建立在前面已经出现的概念上：

| 页面 | 你会得到的核心概念 | 接着读 |
| --- | --- | --- |
| 本页 | Agent、Agent 文档、发现根、Rank、Agent 注册表 | [模型与别名](models.md) |
| [模型与别名](models.md) | 模型条目、别名、层、发现、模型链、健康度 | [组装与提示词](composition.md) |
| [组装与提示词](composition.md) | 组合会话、节、通道、组装规划、组装注册、预览来源 | [编辑与写回](writing.md) |
| [编辑与写回](writing.md) | 行级手术、原文往返、组合文档、写入计划 | [宿主接线与面板](host-and-panel.md) |
| [宿主接线与面板](host-and-panel.md) | 宿主插件行、控制路由、slots 注册、界面翼、面板 chunk | 回到 quick starts 或 Reference |

## 三种使用方式

- 安装整套 DSH bundle：[DSH bundle 快速开始](../guides/quick-starts/dsh-bundle.md)
- 在现有 profile 按 Cordis 插件行组合：[Cordis 插件行快速开始](../guides/quick-starts/cordis-rows.md)
- 在 Node.js 程序里调用公开库入口：[库 API 快速开始](../guides/quick-starts/library-api.md)

术语的权威定义在 [GLOSSARY](../../GLOSSARY.md)；完整文档索引在 [docs/README.md](../README.md)。
