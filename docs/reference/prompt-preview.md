# 系统提示词预览

状态：**现行专题（2026-12-17 升现行）**；实现落于票 83/84/85（2026-11-26）。本文是系统提示词预览专题入口：把「概念 → 词条 → 契约符号 → 消费方 → 不变量」对齐，**不复述词义、不内联签名**。

> **权威顺序**：语义以 [GLOSSARY](../../GLOSSARY.md) 为准；数据来源裁决以 [ADR-0009](../adr/0009-prompt-preview-data-source.md) 为准；装配协议以 [assembly.ts](../../src/contract/assembly.ts) 为准；分段契约以规格 [issue #82](https://github.com/Golandro/dsh-agent-atelier/issues/82) 为准。

## 1. 阅读路径

| 你想做什么 | 先读什么 |
|---|---|
| 改分段的含义 | [规格 #82](https://github.com/Golandro/dsh-agent-atelier/issues/82) 与 [GLOSSARY](../../GLOSSARY.md) 的「来源（Source）」词条 |
| 改数据来源 | [ADR-0009](../adr/0009-prompt-preview-data-source.md) |
| 查为什么不能事后归因 | [GLOSSARY](../../GLOSSARY.md) 的「来源（Source）」词条与 `src/assembly/segments.ts` |
| 查装配本身 | [assembly README](../assembly/README.md) |
| 查预览读面 | `src/dsh/host/prompt-preview.ts`；规范资源 `POST /agent-atelier/agents/<provider>/<origin>/<name>/prompt-previews` 与兼容 alias `POST /agent-atelier/prompt-preview` 见 [dsh README](../dsh/README.md) |
| 查客户端渲染 | [client README](../client/README.md) |

## 2. 概念索引

| 概念 | 一句话角色 | 契约 / 代码符号 | 状态 |
|---|---|---|---|
| 来源（Source） | 一级分段轴：按注册者角色划分；成员与顺序以 `PROMPT_SOURCE_ORDER` 为准 | `PromptSourceId` / `PROMPT_SOURCE_ORDER`（`src/contract/prompt-preview.ts`） | 已实现（票 84） |
| 层（Layer） | registry 的工作区 / 用户 / 内置，**不是**来源 | `RegistrySource` | 既有 |
| 段内块（Part） | 一个节内部的子块（工具说明打包） | `PromptPart` / `PromptSegmentParts`（`src/contract/prompt-preview.ts`）；`promptSegmentParts` | 已实现（投影侧） |
| 分段视图 | 宿主装配产物 + 账本 → 按来源分组 | `PromptSegmentsView` / `PromptSegment` / `PromptSourceGroup`（`src/contract/prompt-preview.ts`）；`buildPromptSegments`（`src/assembly/segments.ts`） | 已实现（票 84） |
| 注册侧账本 | 注册方自己记「注册了哪些节、每节有哪些子块」 | `PromptLedger` / `createPromptLedger`（`src/assembly/ledger.ts`）；记录形状 `PromptSectionLedgerEntry` | 已实现（票 84，只记 executable 行） |
| 预览读面 | 只读 route，跑一次真实 `assemble()` | `PromptPreviewResponse`（`src/contract/prompt-preview-route.ts`）；`createPromptPreview()`（`src/dsh/host/prompt-preview.ts`） | 已实现（票 83） |
| 降级矩阵 | 档位以 `PromptPreviewTier` / `PROMPT_PREVIEW_TIERS` 为准（含 `plan-failed`） | `PromptPreviewTier` / `PromptPreviewDegradation`；`previewTierOf`（`src/client/chunks/registry/prompt-preview-model.ts`） | 已实现（票 83/85；`plan-failed` 来自 #137） |
| 渲染信封 | 客户端只渲染已投影好的分段 | `PromptPreviewView` / `PromptPreviewHandler`（`src/contract/prompt-preview-route.ts`） | 已实现（票 85） |
| 结构镜像 | 宿主装配产物的入参形状，不是契约 | `HostPromptAssembly` 等（`src/assembly/segments.ts`） | 已实现（票 84） |

## 3. 与装配的关系

预览是同一装配面的**读侧**：

- 装配（写侧）：规划器 → sink 注册 → 宿主装配。见 [assembly README](../assembly/README.md)。
- 预览（读侧）：宿主装配产物 → 分段投影 → UI。

两者共用同一套来源词汇与同一份装配产物形状：线上传输用 `PromptPreviewAssembly`，投影入参用它的结构镜像 `HostPromptAssembly`（名字带 `Host` 前缀，表示这是宿主形状的镜像而非契约，定义在 `src/assembly/segments.ts`）。预览**不重跑装配逻辑**，只读宿主产物；不重算层合并（对齐 #13 必删项）。

## 4. 不变量

1. **不重跑装配与本仓规划**：预览消费宿主已解析结果，不在客户端重算；装配成功但本仓规划抛错时走独立档位 `plan-failed`。
2. **不事后归因**：贡献者只能来自注册侧账本；认不出来源的段进 `unattributed`，不猜。
3. **只增不改**：完全模式的扩展是宽子类型，基础成员语义不变。
4. **不撒谎**：被 waterfall 改写的段必须标注；遮蔽关系不可见时必须说「不可见」。
5. **降级要有档位，不要有默认值**（#132 判据）：返回值必须能表达三态；`plan-failed` 与「链耗尽」「服务缺席」必须可区分。账本服务缺席（`noPromptLedger`）与「账本读到了但为空」（`noAtelierSections`）也必须分开说（见 [静默降级清单](../research/2026-12-15-silent-degradation-inventory.md) 第 11、13 项）。
6. **副作用必须自报**：预览会执行真实 `system-prompt/assemble` waterfall，不是 side-effect free；回答必须显式携带 `sideEffects`（`PROMPT_PREVIEW_SIDE_EFFECTS`），调用方不得把它当成无副作用读取。
7. **健康观测与 summon 同源同刻（#206）**：预览的会话组合与真实 `summon_agent` 共用同一失败台账来源；每次预览请求只读一次（同一 recorder / clock，折叠出单一的 `observedAt`），台账非空时把 `observations` / `now` 经 `composeSession` 的显式选项传入，空台账、服务缺席或读取失败时都不传。因此同一观测与时刻下预览的 `plan` 与 summon 时刻的会话解析一致；该读取本身只读、不持久化，不改变降级档、回退形状或错误映射。
