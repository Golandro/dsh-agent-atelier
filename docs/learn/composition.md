# 组装与提示词：一次会话里放什么

状态：**现行学习文档（2026-12-17）**。

模型链回答「用哪条路由」。会话启动还需要下一半答案：人设、per-model 系统提示词、工具与技能说明、目录摘要和首消息分别放在哪里，哪些内容随模型变、哪些随 Agent 变。Agent Atelier 把这一半做成确定性的规划与窄注册面，并让预览读取同一份宿主装配产物。

## 问题：同一段提示词，不同 Agent 要变，但前缀缓存不想断

把所有文本拼成一大段最省事，但换模型时 per-model 提示词变了，前面的稳定内容也跟着失效；换 Agent 时，工具说明和目录摘要混在一起，很难说清哪一段该重算。需要在「放在哪里」和「为什么变」之间建立固定词汇。

## 从一次会话启动开始

### 组合会话

控制核心 `composeSession` 的输出：一次会话启动的答案（route / reasoningEffort / persona / toolFilter / flavor）＋链解析报告＋选中的模型条目。它的 per-model 系统提示词是组装的数据源；它是组装规划的唯一输入面（[`ComposedAgentSession`](../reference/control.md#composedagentsession)）。

## 五通道规划

### 节

组装结果里的一个具名内容单元：名字、放置次序、文本、变维度标注。系统侧的节进 system 消息。规划里的节是 [`AssemblySection`](../reference/contract.md#assemblysection)；交给宿主的单节是原生 [`PromptSection`](../reference/contract.md#promptsection)。节是组装的计量单位，不是切片或段落。

### 通道

节的放置路由，五类：system 节、digest 门控 user 消息、pre-step、tools 字段、首消息。通道选择即缓存策略：digest 内容变化才断，pre-step 与首消息天然在尾巴。通道含字段级路由，不全是消息。

### 变维度

节依赖的变化来源，四个维度：`model` / `agent` / `registry` / `tools`。频率不一：切 Agent 高频（召唤即切），切模型罕见（回退才发生）。变维度不是通道，也不是顺序豁免。

### 缓存断点

某变维度的断点 = 节序中第一个依赖该维度的节；该维度一变，前缀缓存自此处断开。这只是建议性推演：Provider 层缓存不受本插件控制。

### 组装规划

组装规划器的输出：按推荐缓存分层排序的五通道节列表（含通道锚点）＋每变维度缓存断点＋顺序 lint。派生值、零落盘、确定性（同输入同输出）；顾问面板与警告消费同一份。入口是 [`planAssembly`](../reference/assembly.md#planassembly)，输出形状见 [`AssemblyPlan`](../reference/contract.md#assemblyplan)。

### 通道锚点

组装规划里代表一条非 system 通道的占位节（不可执行、文本为空），只用于缓存断点、顺序 lint 与面板呈现；通道内容由执行该通道的能力负责。

### 顺序豁免

顺序覆盖配置条目上的布尔标记（`cacheIsolated`）：豁免「易变节排在稳定节之前」的 lint；不改变放置、文本或运行时缓存行为，不是变维度。

## 从规划到宿主注册

### 组装注册

把一份组装规划里标记为可执行的 system 节以原生 [`PromptSection`](../reference/contract.md#promptsection) 挂进某个 Agent 的 scoped 上下文（`agent.ctx`）的运行时面：同名节遮蔽部署级同名节，全量替换（先撤销旧注册再注册全部），返回 disposer；disposer 是服务端重载的析构点。注册入口是 [`createAssemblyService`](../reference/assembly.md#createassemblyservice)，返回形状见 [`AgentAssembly`](../reference/contract.md#agentassembly)。

### 宿主提示词面

兼容模式直接 extend 的 DSH 原生注册面：方法名、参数、返回与 `ctx.systemPrompt` 一致。直接与宿主交互的数据用原生名（[`PromptSection`](../reference/contract.md#promptsection) 等），规划数据仍用 `Assembly*` 领域名；形状见 [`SystemPrompt`](../reference/contract.md#systemprompt)。

### 兼容模式

组装的默认产品形态：以基础包实现，scoped 节注册进原版提示词注册表，复用原生遮蔽与 order；兼容优先。

### 替换模式

组装的额外包形态：经 `cordis.patch.yml` 停用兼容组装行并插入自己，替换原版实现，功能更多；接口是基础接口的宽子类型。同一 profile 只允许一份实现提供同一个服务 key（[ADR-0006](../adr/0006-compat-base-replacement-wide-subtype.md)）。

### 宽子类型接口

基础成员全保留、只增不改的接口扩张。替换模式可以返回更丰富的值或增加成员，但下游只按基础面编码，不做能力探测。

## 预览同一份装配产物

### 来源

提示词预览的一级分段轴：按**注册者角色**划分的 7 类贡献者（harness identity / 部署 persona / preset persona / atelier 装配行 / 工具说明节 / 运行时 context / 工具声明）。来源是注册侧概念，不是装配侧概念——装配产物里没有贡献者身份，无法事后反推（[`PromptSourceId`](../reference/contract.md#promptsourceid)、[`buildPromptSegments`](../reference/assembly.md#buildpromptsegments)）。

### 段内块

一个提示词节内部的子块。典型场景是工具说明被打包成一个字符串注册成单节，预览需要拆开看。兼容模式靠注册侧账本记录（[`createPromptLedger`](../reference/assembly.md#createpromptledger)、[`PromptLedger`](../reference/assembly.md#promptledger)），完全模式靠 `PromptSection.parts` 原语。视图形状见 [`PromptSegmentsView`](../reference/contract.md#promptsegmentsview) 与 [`PromptPreviewView`](../reference/contract.md#promptpreviewview)。

<details>
<summary>预览为什么不能重跑装配或事后归因</summary>

预览消费宿主已经解析好的装配产物与注册侧账本，只做分段投影：不在客户端重算层合并，不在本仓重跑规划，也不根据段内容猜贡献者。被 waterfall 改写的段必须标注；认不出来源的段放进 `unattributed`。降级档位要能区分「装配失败」「服务缺席」「规划失败」，不能用空数组冒充「没有贡献」。详见 [prompt-preview 专题](../reference/prompt-preview.md) 与 [ADR-0009](../adr/0009-prompt-preview-data-source.md)。

</details>

## 去哪里看细节

- 域文档：[assembly README](../assembly/README.md)、[control README](../control/README.md)、[dsh README](../dsh/README.md)
- Reference：[`planAssembly`](../reference/assembly.md#planassembly)、[`createAssemblyService`](../reference/assembly.md#createassemblyservice)、[`buildPromptSegments`](../reference/assembly.md#buildpromptsegments)、[`PromptSegmentsView`](../reference/contract.md#promptsegmentsview)
- 专题：[系统提示词预览](../reference/prompt-preview.md)
