# 模型提示词的组级选择写面：组态、Provider 管理 / 代管、ALL 原语、unlink 安全与流式持久化

日期：2026-12-24。状态：**调研稿（冻结快照，待裁决）**。本稿服务于 wayfinder 研究票 [#229](https://github.com/Golandro/dsh-agent-atelier/issues/229)，由裁决 [#193](https://github.com/Golandro/dsh-agent-atelier/issues/193) 从 [#192](https://github.com/Golandro/dsh-agent-atelier/issues/192) 引出；只回答「模型提示词」策略选择资源在服务端侧的持久化形状、Provider 管理 / 代管、unlink 安全、组作用域 ALL 原语、流式 + 持久化写入模型与字段口径，并给出落图建议。它不替代架构裁决，也不决定客户端 UI、实际提示词装配注入、Provider 的具体宿主实现或 map #177 现有接缝的实现。

事实来源：
- 本仓当前工作树（分支 `research/model-prompt-group-selection`，基于 `1e32920`）的 `src/`、`test/`、`docs/`、`GLOSSARY.md`、`src/*/AGENTS.md`；行号按本工作树核验。
- 已关闭 / 进行中的裁决与研究：#177 / #187 / #188 / #189 / #192 / #193 / #226 / #227 / #228 / #229 的 GitHub issue 正文与评论（`gh issue view` 读取）。其中 #187 `research/change-set-batch-semantics`（1c85a83）、#188 `research/change-set-preview-apply-semantics`（88c1a40）、#189 `research/change-set-contract-compat`（bf2faff）、#182 `research/health-availability-model-group-semantics`（0bc2784）的冻结快照仅作为前序结论引用。
- 宿主 DSH 事实来自主工作区 `.vendor/deepseek-harness`（pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，见 `.vendor/deepseek-harness/.dsh-vendor-pin`）；为通过提交前钩子的锚点守卫，本工作树按 `docs/agents/harness-facts.md:58-77` 的 vendor 分档物化了同一 pin 的硬链接农场并同步 node_modules（均未入库、未修改 vendor 内容）。
- LSP：本会话未配置任何 LSP server（`lsp_symbols` 直接报 `no LSP server is configured for this file type`），因此全部符号定位与行号核对回退到 `read` / `grep` 与源码原文；未修改任何 TS/TSX。提交前钩子运行了 `pnpm run check` 并通过（静态守卫、`tsc --noEmit`、`vitest` 全通过；无代码改动）。

## 0. 结论速览

1. **「组态」目前不存在，是一个真正的新资源**：现状 `modelGroup` 只是模型声明上的可选字段（`src/contract/types.ts:180-186`），没有独立组对象或组级字段；组键由 catalog 单一 helper `modelGroupOf` 定义（`modelGroup ?? modelName`，`src/catalog/alias-registry.ts:241-249`，经 `src/catalog/index.ts:15` 导出），组事实由合并生效快照分组派生（`src/control/registry-relation.ts:252-288`），装载期 `foldModelGroups` 只折叠 `available`（`src/catalog/alias-registry.ts:446-477`）。现有 `registry.yaml` 读器只认 `models` / `aliases` 两个顶层 key，未知 key 会使**整层**被拒（`src/catalog/registry-file.ts:142,160-167,192-203`；`src/catalog/alias-registry.ts:142-161`）。
2. **现有写面容纳不了它**：编辑联合只有 2 种文档编辑与 7 种 `RegistryEdit`（`src/control/types.ts:94-118,184-269`），没有组级 kind；`addModel` 也没有 `modelGroup` 字段，`spliceEdit` 不写该字段（`src/control/types.ts:250-259`；`src/control/registry-edit.ts:317-333`），且没有 `setModelGroup` 编辑——通过现有 API 无法让新 entry 加入某个组（只能直接改文件或将来新增编辑种类）。map #177 的 Out of scope 明确列了「新增编辑种类」与「分页 / 流式」，因此本资源不能塞进 #177 v1（[#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)）。
3. **推荐存储：每层一份独立的组资源文件（如 `agents/model-groups.yaml`），不改 `registry.yaml` 的顶层 schema**。理由：扩展 `registry.yaml` 的顶层 key 会让旧版本读器把整层丢弃（`registry-file.ts:160-167,192-203`），连模型 / 别名一起失读；独立文件可沿用项目 / 用户两层优先级（`alias-registry.ts:85-96`）、整文件原子写与写后读回（`src/control/writes.ts:182-203`），旧版本看不到它也不受影响。推荐形状是组自身的 `selection: { mode: all | none | custom, active: [entryName...] }`，缺省读作 `none`（推荐值，需裁决）；整条组态按层「首个声明该组键的层胜出」，不跨层混合成员。
4. **选择轴与 entry 设置 / `available` / health 完全解耦**：有效条目＝合并生效快照中 `modelGroupOf(entry) === groupKey` 的组内成员，不按 `available`（含组折叠）、`health`、`sysPrompt`、`readOnly`/`editable` 过滤；激活条目＝组态判定为 apply 的成员。新 entry 只由组态判定：`mode=all` 应用，`mode=none|custom` 不应用；不读新 entry 的任何设置或组当前可用性。组复选框 `checked` / 方形 / 无是客户端按「有效条目数 = 激活条目数」派生展示，服务端不存也不返回复选框状态（现状 `RegistryView` 的 `ModelRow`/`GroupFacts` 不含选择态，`src/control/registry-view.ts:123-147,228`；`src/control/registry-relation.ts:63-70`）。
5. **组作用域 ALL 原语应只接收「单个组键 + 目标层 + 操作」**：`selectAll` / `clear` / `invert` 由服务端解析成员并改写组态；拒绝任何跨组、全局 / 当前配置的 ALL 补丁（`scope.all`、多组列表、通配）与未知组。`selectAll` / `clear` 是幂等集合写；`invert` **不幂等**（响应丢失后重放会把选择翻回去），因此必须带服务端可核验的不透明 base（读集内容摘要），base 不符返回 409 `stale-plan`、零写入（沿用 #188 的结论：不引入通用 `Idempotency-Key`，只做状态语义幂等；见 #188 分支快照 §0 第 8 条与 #227）。
6. **Provider 管理协议仓内与宿主都不存在现成实现**：仓内 `AgentSourceProvider` 只是只读发现源适配器（`src/contract/providers.ts:102-145`；`src/providers/registry.ts:19-64`；`GLOSSARY.md:58-65` 明确 `_Avoid_: LLM provider（那只是模型字符串）`），没有管理、能力协商、代管或 unlink API；DSH 有可借鉴的 `SubagentProvider` 能力位与注册生命周期（`.vendor/deepseek-harness/docs/subsystems/subagent.md:30-36,346-362`，移除事件 `:708-718`）、Web provider 的显式 / 唯一可用选择策略（`.vendor/deepseek-harness/docs/subsystems/web.md:136,150`）与 prompt section provider 注册（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48-90`），但没有任何「组态 Provider 管理 + 代管 + unlink entry」协议。推荐新增最小 `GroupStateProvider` 能力协议与持久化的归属 / 绑定标记；Provider 不支持或拒绝时只在没有既有 Provider 绑定状态的前提下回落 atelier 代管；Provider 变更 / 移除使绑定变成 `unlinked`，不自动把旧选择迁给新 Provider，写操作拒绝直到显式重绑。
7. **unlink entry 的「安全」必须定义清楚并守住不变量**：现状没有 unlink 概念；可落地的定义是一组原子组态写操作（清掉该 entry 的显式选择 / 绑定，不改 entry 的任何字段），不变量包括：只改组态文件、单次原子写、base 前置条件、单写临界区、幂等、拒绝非成员 / 未知组 / 只读绑定、失败零写入、不留下可被同名新 entry 复活的陈旧选择。若 unlink 指的是把 entry 从组里移出（改 `modelGroup` 或删除），现有编辑联合无 `modelGroup` 写面，需新增编辑种类或跨资源配置规则；这一点必须由裁决票定。
8. **流式 + 持久化的推荐模型：持久化结果是唯一权威，流只是同一结果的可选帧视图**。现状 10 条控制路由都是单次 JSON 响应（`src/dsh/host/wire.ts:97-108,173-179`；`src/dsh/host/ui-host.ts:96-130,177-205`），RPC 操作表没有 `mode`（`src/control/endpoint-operations.ts:104-155`）；宿主只在 `@Remote({ mode: 'stream' })` 时经 `/api/remote.mux` 交付帧，且流代表一代、断线不自动续接（`.vendor/deepseek-harness/docs/api-gateway.md:60`；`docs/research/2026-12-21-endpoint-seam-typert-rpc.md:43,110`；`docs/research/2026-12-21-network-layer-adapters.md:127`）。推荐：HTTP / RPC 一元调用返回同一终态结果（report + 终态组态事实 / 读令牌），需要流时以 RPC stream 模式按 `accepted` → `committed` → `state` 顺序产出帧；只有「原子写成功 + 写后回读成功」才发 `committed`，abort 时沿文件边界处理。单组态写是单文件原子写，因此不存在部分持久化，只有「未写 / 已写但响应丢失 / 未知」；已写但响应丢失（尤其是 `invert`）靠 base 重试拒绝而不是通用幂等键。
9. **字段口径与浏览器边界**：推荐机器字段为 `members`（组内有效条目，按生效合并成员定义）、`active`（激活条目）、`selection.mode`，计数与复选框状态均由客户端从 `members` + `active` 派生（`checked`: `E>0 && A===E`；`indeterminate`: `0<A<E`；`unchecked`: `A===0`）。浏览器继续只经 `src/control/index.ts` 做 type-only 引用，运行期值只走已登记的浏览器安全窄子入口（`src/control/AGENTS.md`「消费者方向」与 `docs/control/README.md:40-52`）；若把复选框派生做成跨 chunk 纯函数，需放进已登记窄入口并同步矩阵 / 自测。
10. **落点建议：新开地图，不放进 map #177 v1**；本资源是一个新的写面 + 新存储 + Provider 生命周期 + 可选流式，和 #177 的「文档编辑 + 7 种 RegistryEdit」并集、以及其 Out of scope 的「新增编辑种类、分页 / 流式」直接冲突。建议新地图沿用 #177 已研究定下的写面纪律（`plan → apply`、不透明 base、整集计划拒绝零写、单文件原子写、不承诺跨文件事务、写后失效 + 单次回读、不引入通用幂等键，见 #187 / #188 / #189 与 #226-#228），并在接缝实现后再评估是否把组选择登记为统一变更集的后续 resource；本票本身只产出研究与落图建议。

## 1. 范围与边界

- **本稿覆盖**：模型提示词策略选择资源的组级写面——组态持久化形状与默认、新 entry 判定时机、已有 entry 选择态的存储与合并、组键单源；Provider 管理 / 代管协议、改 Provider 断联检测与处理、unlink entry 安全不变量；组作用域 ALL 原语（全选 / 清除 / 反选）的输入形态、拒绝规则、与统一变更集 `plan → apply` / 基线过期 / 报告语义的接合；流式 + 持久化的写入模型（流式响应、幂等、部分失败、写后回读）；字段口径（有效条目、激活条目及其与 entry 设置 / `available` / health 的解耦）与浏览器侧类型边界；推荐写面与存储契约、契约边界、未决问题、落图建议。
- **本稿不决定**：
  - 客户端 UI 布局、组复选框 / 列表交互、草稿与操作历史迁移；这些归客户端迁移票。
  - 「模型提示词」的具体内容来源与注入语义（当前 `sysPrompt` 是模型条目的可选字段，在装配中生成 `atelier:model-sys` 行：`src/contract/types.ts:171-172`、`src/assembly/planner.ts:94-101`；选择态是否 / 如何影响装配属于新的读面 / 装配集成，不在本票写面内）。
  - Provider 在宿主 DSH 的真实服务注册 / 权限 / 传输实现；本稿只给协议不变量与对现有宿主先例的取舍。
  - 修改 `available` 折叠、健康阈值 / 观测面、只读规则、失败分类或 registry 合并优先级。
  - map #177 的统一 change-set 实现与 #226 / #227 / #228 的最终裁决；本稿只要求新写面沿用它们的结论，不替它们裁决。
- **术语前提**：本稿把「Provider」按与研究问题一致的「管理 / 提供方」理解（类似仓内 `AgentSourceProvider` / 宿主 `SubagentProvider` 的 `Provider` 角色），**不是**模型条目的 `provider` 路由字段，也不是 `GLOSSARY.md:58-65` 所说的 LLM provider 字符串；两者必须在裁决票里显式区分。由于「模型提示词」策略选择资源当前在代码中不存在，本稿给出的组态形状、Provider 协议与 unlink 定义均为**推荐契约**，不是对现状的复述。

## 2. 票面背景在当前工作树的复核（含差异）

| 票面 / 前序说法 | 当前工作树证据 | 差异 / 备注 |
| --- | --- | --- |
| 组态是组自身的持久字段；`modelGroup` 是模型声明可选字段，无独立组对象 / 组级字段 | `src/contract/types.ts:180-186`（`modelGroup?`）；`src/control/registry-relation.ts:252-288`（按组键分组派生 `GroupFacts`） | 现状确无组对象、组态字段或组级写面；「组自身的持久字段」是**新增**存储要求，不是既有字段 |
| 组键单源 helper 拟从 catalog 导出 | `src/catalog/alias-registry.ts:241-249`；`src/catalog/index.ts:15` 已导出 `modelGroupOf`；control 的 relation/view/lineage 已统一使用（`src/control/registry-relation.ts:11,210-222,259`；`src/control/registry-view.ts:8,433,464`；`src/control/prompt-lineage.ts:109,184`） | #192 / #193 时的「拟导出」已落地；新写面必须复用它，不得自写 `modelGroup ?? modelName` |
| 折叠事实：组内任一有效成员声明 `available:false` ⇒ 整组不可用；组键 `modelGroup ?? modelName` | `src/catalog/alias-registry.ts:446-477`（装载期折叠，作用于合并后含 built-in 快照）；`src/control/registry-relation.ts:290-313`（组事实与 `effectiveDisabledBy`） | 与票面一致；折叠只涉及 `available` 轴，**不**等于本票的「选择轴」 |
| 统一变更集只收「文档编辑 + 7 种 RegistryEdit」并集；#177 不新增编辑种类 | `src/control/types.ts:94-118,184-269`；`src/control/registry-edit.ts:43-75`；#177 正文 Out of scope（[#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)） | 现状与 #177 已定边界都容纳不了组选择资源；#177 的 `change-set-plan` / `apply` 路由尚不存在（`src/dsh/host/wire.ts:97-108`） |
| 新 entry 由组态判定应用 / 不应用 | 现状没有组态字段；`addModel` 编辑没有 `modelGroup` 字段，`spliceEdit` 的 `addModel` 分支只写 provider / model / sysPrompt / available（`src/control/types.ts:250-259`；`src/control/registry-edit.ts:317-333`） | 经现有 API 新增的模型无法加入已有组（只能直接改文件）；这是新 entry 判定与 unlink 安全的真实前置缺口 |
| 客户端组复选框 checked / 方形 / 无是展示，不是服务端字段 | 现客户端组区只读展示成员 / 触发者 / 可用状态，注释明确「整组写面归 #177 / #193」（`src/client/chunks/registry/model-detail.tsx:228-259`）；唯一开关是单条 `setAvailable`（`src/client/chunks/registry/model-links.tsx:812-814`；`src/client/chunks/registry/model-detail.ts:98-101`） | 现状没有组选择复选框，也没有选择态读面字段；`RegistryView.groups` 只有 `name/available/members/triggers/opaque`（`src/control/registry-relation.ts:63-70`；`src/control/registry-view.ts:228`） |
| 服务端数据以组为单位并要求流式 + 持久化 | 现状全部控制路由一元 JSON（`src/dsh/host/wire.ts:97-108,173-179`；`src/dsh/host/ui-host.ts:96-130,177-205`）；RPC 操作表十个方法均无 `mode`（`src/control/endpoint-operations.ts:104-155`）；仓内没有用宿主 `ctx.storageDomain` | 「流式 + 持久化」是新要求；仓内当前没有写流，也没有组态持久化层 |
| Provider / 代管 / unlink 概念 | 仓内 grep 无 `groupState` / `unlink` / `代管` / `组态` 实现；`Provider` 语境只有发现源适配器（`src/contract/providers.ts:102-145`）、路由 `provider` 字段（`src/contract/types.ts:156-168`）与宿主 provider 概念 | 无现成管理协议可复用；需要新建协议并裁决 |
| 前序研究 #187 / #188 / #189 与待裁 #226 / #227 / #228 | 分支与快照已存在；#226-#228 仍 OPEN（批次求值、基线 / 并发 / 取消 / 回读、编辑联合 / 拒绝 / 路由兼容等待裁决） | 本稿引用其**推荐结论**，不假设它们已生效；实现必须以最终裁决为准 |

## 3. 现状事实

### 3.1 组与组键

- `modelGroup` 是模型声明上的可选字段，`ModelDeclaration` 里与 `provider`/`model`/`sysPrompt`/`available`/`effort` 同级（`src/contract/types.ts:161-194`）；单层读器只接受 `provider`/`model`/`sysPrompt`/`available`/`modelGroup`/`effort` 六个字段（`src/catalog/registry-file.ts:143,247-296`），且 `modelGroup` 缺省时不会补默认值（`src/catalog/registry-file.ts:261-264,286-296`）。
- 组键的唯一规则是 `modelGroupOf(entry) = entry.modelGroup ?? entry.modelName`（`src/catalog/alias-registry.ts:241-249`）；catalog 已把它作为跨域公共入口导出（`src/catalog/index.ts:15`；`src/catalog/AGENTS.md` 关键符号表）；control 的 `registry-relation.ts`、`registry-view.ts`、`prompt-lineage.ts` 都从 catalog 读取它（`src/control/registry-relation.ts:11,259`；`src/control/registry-view.ts:8,464`；`src/control/prompt-lineage.ts:109,184`）。
- 组没有独立声明：组由合并生效快照中同组键的模型条目隐式形成；`buildGroups` 遍历 `context.snapshot.models` 分组（`src/control/registry-relation.ts:252-263`），成员排序按码点、组可用性为 `members.every(member => member.available)`（`:264-285`）。`RegistryView` 仅在 `query.kind === 'model'` 时附带 `groups`（`src/control/registry-view.ts:271`），且 `GroupFacts` 当前只有 `name/available/members/triggers/opaque`（`src/control/registry-relation.ts:63-70`）。
- 组的 `available` 来自 `foldModelGroups`：在同一份合并快照（含 `withBuiltInAlias` 追加的合成条目）里，任一 `available:false` 的成员让同组所有条目的 `available` 读作 `false`；折叠不删除条目（`src/catalog/alias-registry.ts:446-477`；load 调用 `foldModelGroups(withBuiltInAlias(...))` 在 `:177`）。这只证明现有 `available` 轴与组的关系，**不能**作为选择轴的实现蓝本。
- 层合并规则：`aliasRegistryLayers` 固定先 `project-dsh` 后 `user-dsh`（`src/catalog/alias-registry.ts:85-96`；顺序表 `src/contract/registry-layers.ts:15-24`）；`load` 逐层读原文，首层声明同名模型 / 别名者胜，坏层整层丢弃并记诊断（`src/catalog/alias-registry.ts:126-178`）。
- registry schema 的硬约束：顶层只认 `models` / `aliases`，未知顶层 key 产生 `unknownKey` 诊断并使整层校验失败（`src/catalog/registry-file.ts:142,160-167,193-203`）；YAML key 统一受 `KEY_NAME_RE = ^[A-Za-z0-9_.-]+$` 约束（`src/yaml/lines.ts:14-20,47-52`），而 `modelGroup` 作为标量值可以带引号写任意文本（`src/catalog/registry-file.ts:263-264,450-477`）——组键若来自带空格 / 特殊字符的 `modelGroup` 值，不能直接当作现有读器可读的 YAML key。
- 模型名受 `KEY_NAME_RE` 约束（`src/control/registry-edit.ts:200-217`；`src/catalog/registry-file.ts:220-227` 保留 `dsh-default`），且 addModel 的 `modelName` / 写入校验使用同一规则（`src/control/types.ts:250-259`；`src/control/registry-edit.ts:117-154,317-333`）。

### 3.2 「模型提示词」与现有写面

- 当前「模型提示词」在数据上就是模型条目的可选 `sysPrompt` 字段（`src/contract/types.ts:171-172`；`src/catalog/registry-file.ts:260,292`）；写面唯一入口是 `setSysPrompt` 编辑（`src/control/types.ts:221-225`；`src/control/registry-edit.ts:251-263`：空串删除该行，非空按标量序列化写入该条目块）；装配侧仅当 `session.model?.sysPrompt` 非空时生成 `atelier:model-sys` 行（`src/assembly/planner.ts:94-101`；`docs/reference/assembly.md:82`）。没有任何组级提示词、组级选择态或 `sysPrompt` 的组态字段。
- 写面编辑联合：文档 2 种（`setBlockText` / `setFrontmatterField`，`src/control/types.ts:94-118`）与 registry 7 种（`setAvailable` / `setSysPrompt` / `remapAlias` / `deleteAlias` / `deleteModel` / `addAlias` / `addModel`，`src/control/types.ts:184-269`）。没有 `group*` / `selection*` / `link*` / `provider*` 编辑。
- registry 写路径现状：`applyRegistryEdit` 是「解析落点 → 读目标层原文 → `readRegistryLayer` 校验 → 行级 `spliceEdit` → 再校验 → `atomicWriteFile` → 成功后 `aliasRegistry.invalidate()`」的单笔流程（`src/control/registry-edit.ts:43-75`）；没有纯计划函数，也没有计划 / 应用两阶段（`src/control/core.ts:288-301` 直接调用它）。文档侧有纯计划 `planDocumentEdits`（`src/control/writes.ts:42-128`）、按 agent 分组重读的 `planDirtyEdits`（`src/control/core.ts:491-528`）与逐文件提交 `commitPlan` / `commitEntry`（`src/control/writes.ts:134-175`）；`/plan` 与 `/commit` 走 `planDirtyEdits`（`src/control/endpoint.ts:249-264`），`/commit` 有拒绝即返回 `plan-rejected` 不写。
- 原子写与保真：`atomicWriteFile` 在目标目录建临时文件（`writeNewFile`）→ `renameFile` → 写后重读核字节，失败清理临时文件（`src/control/writes.ts:177-203`）；`commitEntry` 用 `baseText` 判断盘面是否被外部改动（既非 base 也非 content → `conflict`，`:143-175`）；ADR-0005 要求原文是唯一真相源、写面只用共用行 / 标量规则、不做「解析成对象再整份重序列化」（`docs/adr/0005-text-surgery-serialization.md:1-15`）。
- 现有 registry 规则里没有组的关系：`addModel` 不能写 `modelGroup`，没有修改既有条目 `modelGroup` 的编辑；模型条目一旦落盘，其所属组只能由文件内容决定（`src/control/types.ts:250-259`；`src/control/registry-edit.ts:317-333`）。

### 3.3 读面投影与浏览器边界

- 关系投影 `projectRegistryView` 从同代 agents / 合并模型与别名快照 / 层投影 / 层诊断计算行与组事实；组事实只在模型类查询返回（`src/control/registry-view.ts:248-287`；组事实由 `buildGroups` 计算，`src/control/registry-relation.ts:252-288`）。`ModelRow` 有声明面 / 生效面、`available`、`declaredAvailable`、`group`、`folded`、`effectiveDisabledBy`、`health?` 等字段（`src/control/registry-view.ts:122-147`），没有选择轴字段。
- 提示词继承投影 `PromptLineageView` 给出全部生效模型条目的 `sysPrompt` 原文、层继承栈、写落点与组 / 关系事实（`src/control/prompt-lineage.ts:86-134,182-204`）；它同样只读配置事实，不含组选择态，也不读观测 / 装配（`src/control/AGENTS.md` 提示词继承投影一行）。
- 客户端组区只读展示 `GroupFacts`（`src/client/chunks/registry/model-detail.tsx:228-259`），唯一写入是单条 `setAvailable` / 新增 / 删除（`src/client/chunks/registry/model-links.tsx:788-837`；`src/client/ui-core/registry-writes.ts:63-93` 逐笔串行调用、失败继续、成功数 > 0 才回读一次）；写结果行与状态折叠在 `src/control/client-errors.ts:68-109`（首失败行决定状态，409 时任一 `conflict` 提升 code）。
- 浏览器边界：类型可继续从 `src/control/index.ts` type-only 引用；运行期值只走已登记的浏览器安全窄子入口（`src/control/AGENTS.md`「消费者方向」；`docs/control/README.md:40-52` 列出 `client-errors` / `query` / `model-entry` / `http-client` / `rpc-client` / `endpoint-operations` 等）；chunk 源码层互不引用，只经 `chunk-contracts` 交换纯数据（`src/client/AGENTS.md` 依赖方向与关键符号）。

### 3.4 Provider 概念盘点（仓内与宿主）

- **仓内 `Provider`＝发现源适配器**：`AgentSourceProvider` 有 `id/source/rank/trust/origin/format/apiVersion` 与只读方法 `listEntries` / `readDocument`，没有能力位、没有写方法、没有「代管」或绑定概念（`src/contract/providers.ts:102-122`）；`AgentProviders` 服务只有注册 / 列表 / `onChange`，重复 `id` 或 `source` 抛错、dispose 时中止控制 signal 并通知（`src/contract/providers.ts:130-145`；`src/providers/registry.ts:19-64`）。`GLOSSARY.md:58-65` 明确把它与 LLM provider 字符串分开。
- **仓内能力协商 / 降级先例**：`planSummonStart` 读宿主 `SubagentProvider` 的 `{ agentOptions, depthLimit }` 能力位——缺 `agentOptions` 降级为让 provider 继承父路由并给出 warning，缺 `depthLimit` 而配置了上限则**拒绝**启动（`src/control/summon.ts:21-120`，特别是 `:82-120`）。这说明本仓的既有立场是「可选能力可降级、硬约束不可静默丢失」。
- **宿主 `SubagentProvider`**：显式 `capabilities` 结构（`agentOptions` / `agentPreset` / `outputSchema` / `depthLimit`，`.vendor/deepseek-harness/docs/subsystems/subagent.md:30-36`），provider 接口带 `capabilities` 与 `continuable` 等（同文件 `:346-362`），注册是 effect-scoped / HMR 安全，移除 provider 不撤销已接受运行（`:642-718`），`resolveMaxDepth` 支持 `provider-managed`（`:452-455`）。这是最接近「Provider 能力协商 + 部分管理委托」的宿主先例，但**没有**组态、选择、unlink 或本地代管。
- **宿主其他 provider 先例**：Web provider 选择是「显式配置 id，否则仅在有且仅有一个可用 provider 时自动选择；多个可用且未配置报 `WEB_PROVIDER_AMBIGUOUS`，没有 first-wins」，并在每次操作时读取配置（`.vendor/deepseek-harness/docs/subsystems/web.md:136,150`）；prompt section 是插件按作用域注册 / 处置、可带 replacement / retirement 通知（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48-90`）；LLM adapter 是 provider 契约，带可选 `providerInfo` / `listModels` / `resolveModel` / `providerRetryPolicy`（`.vendor/deepseek-harness/docs/subsystems/llm-streaming.md:887`）。都没有「组态管理」协议。
- **宿主存储**：DSH 有一个可选 `ctx.storage` / `ctx.storageDomain` 能力接缝（`.vendor/deepseek-harness/docs/subsystems/storage.md:5,9-24`），domain 有版本、单写链、`unknown-state` 隔离与 `domain/changed`（`:95,143,149-170`），但仓内没有使用它（grep 未发现 `ctx.storage` / `storageDomain`；`src/control/AGENTS.md` 未列存储依赖），且它是可选宿主能力、后端路由与 atelier 的层 / 文件模型无关。它可作为「Provider 自行持久化」的一种实现，不适合作为 atelier 代管状态的唯一真相源。

### 3.5 写传输、流式与持久化现状

- 当前控制面有 10 条 exact 路由（`src/dsh/host/wire.ts:97-108`），其中三项 GET 只读、其余为 POST JSON；`dispatchControlRequest` 返回单一 `{ status, body?, headers? }`（`src/dsh/host/wire.ts:173-179`），REST 包装在 `ui-host.ts` 中以一次 `sendResult` / `JSON.stringify` 结束（`src/dsh/host/ui-host.ts:96-130,177-205`），没有 SSE / chunked / NDJSON 写面。
- RPC 侧：宿主 `buildInvocationDescriptor` 支持 `mode: 'stream'` 并把它写进 descriptor（`src/dsh/host/endpoint.ts:87-125`；测试 `test/endpoint-seam.test.ts:438-475`），但 `ENDPOINT_OPERATIONS` 十个操作只有 parameters / cancellation / resultCodecKey，没有 mode，客户端与宿主也未派生任何流方法（`src/control/endpoint-operations.ts:104-155`；仓内 grep 无 `AsyncIterable` 控制操作）。宿主网关能力：`@Remote({ mode: 'stream' })` 返回 `Iterable` / `AsyncIterable` / `RemoteStream`，帧经 `/api/remote.mux` WebSocket 或进程内载体交付，客户端得到 `RemoteStreamHandle`（`.vendor/deepseek-harness/docs/api-gateway.md:60`）；流方法代表一个 generation，carrier 丢失即失败结束、不自动续接（`docs/research/2026-12-21-endpoint-seam-typert-rpc.md:43,74,110`），mux 有 1 MiB outbox / 256 KiB inbox 级限制（`docs/research/2026-12-21-network-layer-adapters.md:127`）。
- 限额：`MAX_BODY_BYTES` 1 MiB、`MAX_EDITS` 200（注释明确仅文档编辑）、`MAX_TEXT_LENGTH` 512 KiB 等（`src/dsh/host/limits.ts:10-22`）；wire 的 `readEdits` 只校验文档编辑，`/registry` 只收单笔（`src/dsh/host/wire.ts:97-108` 与既有研究 #189）。新的 ALL 操作不枚举成员，请求本身应很小，但需要显式的 scope 校验与上限。
- 幂等 / 基线前例：#188 推荐不使用通用 `Idempotency-Key`，状态设置类编辑用净零过滤实现重复提交收敛，`add*`/`delete*` 按当前状态自然拒绝；计划返回按读集内容摘要计算的不透明 base，apply 带 base 且不符时 409 `stale-plan` 零写；不复用读面 revision 令牌 / scanId，不存服务端 plan token（#188 分支快照 §0 第 1、8 条；map #177 Decisions so far）。#189 推荐统一拒绝 / 报告形状与状态映射复用 `statusForWriteReport` / `codeForReport` / `reportOrThrow`，旧路由 adapter 保持各自状态语义（#189 分支快照 §0 第 3-8 条；当前 helper 在 `src/control/client-errors.ts:68-109`）。#226 / #227 / #228 仍 OPEN，尚未最终裁决。

## 4. 逐问题回答（推荐、理由与被否决选项）

### 4.1 组的持久化形状：组态字段取值与默认、新 entry 判定时机、已有 entry 选择态存储与合并、组键单源

**推荐：组态是组自己的持久记录，推荐放在每层独立文件 `model-groups.yaml`（名称待定，放同层 `agents/` 目录）；记录由 `selection.mode` 与 `selection.active` 组成；整条记录按层首层胜出；组键只用 `modelGroupOf`；新 entry 在每次读取 / 求值时按 `mode` 判定。**

推荐记录形状（示意，最终 YAML 形状与字段名由裁决票冻结）：

```yaml
groups:
  <groupKey>:
    promptSelection:
      mode: custom          # all | none | custom
      active: [a, b]        # 仅 mode=custom 有意义；按稳定顺序存储或语义无序
    management:             # 可选；缺省/值为 atelier 表示代管
      kind: atelier         # atelier | provider
      provider: <providerId>
```

字段与默认：
- `mode` 取值：`all`（该组全部有效成员激活，且新 entry 加入即应用）、`none`（全部不激活，新 entry 不应用）、`custom`（仅 `active` 列出的有效成员激活；新 entry 不应用）。组态缺失时推荐等价于 `mode: none`、`active: []`（**需裁决**：也可选缺省 `all` 以兼容「默认全选」的直觉；本稿选 `none` 的理由是选择是一种显式策略，新策略默认不应悄悄作用于已有 / 新 entry）。
- `active` 只在 `mode=custom` 下有意义；`mode=all/none` 时写空集合或省略。`active` 中的名字若不再是当前有效成员，**不参与激活与计数**，由读面报 dangling 诊断；写操作可顺带清理它们或拒绝（建议：写操作规范化为只保留当前有效成员，并在结果中报告清理数量）。
- 列出 `mode=all` 与 `mode=custom` 且 `active` 恰为全部有效成员在客户端可能都显示 checked；两者区别在新 entry：`all` 会应用新 entry，`custom` 不会。这正是「服务端只用组态判定新 entry」的可见后果，客户端不能从复选框状态反推 `mode`。
- **新 entry 判定时机**：服务端在每次读投影 / 写计划求值时，按当前组态与当前有效成员关系计算激活集合；不要求在新 entry 声明时写一条激活记录，也不读取新 entry 的 `available`、`sysPrompt`、`health`、`readOnly` 或组的当前可用性。若新 entry 属于 `mode=custom` 的组，它默认不激活，除非显式被加入 `active`（或先执行 `selectAll` 切到 `all`）。
- **已有 entry 选择态的存储与合并语义**：已有 entry 的选择态**不写在模型条目上**，而是由组态的 `mode` 与 `active` 表示；这样 7 种 `RegistryEdit` 的 `setAvailable` / `setSysPrompt` 等语义完全不受影响，也满足「组态是组自身字段」。跨层合并时，按 `ALIAS_REGISTRY_LAYER_SOURCES` 的优先级找**首个声明该组键**的层，整条 `promptSelection` 胜出；不逐 entry 合并 `active`（避免项目层的 `active` 混入用户层的陈旧名字，也避免同名条目在层间迁移时产生半套选择）。
- **组键单源**：读写层只能用 `modelGroupOf`（`src/catalog/alias-registry.ts:241-249`）；不得在 `control` / `client` 复制 `entry.modelGroup ?? entry.modelName`。组键的 YAML 键约束：由于 repo 的 YAML key 规则是 `KEY_NAME_RE`（`src/yaml/lines.ts:14-20,47-52`），而 `modelGroup` 作为标量值可含任意字符，推荐写面明确拒绝不满足 `KEY_NAME_RE` 的组键（稳定拒绝码 / 诊断键），或在裁决票改成列表记录形状（需要新的读器，不与现有 `collectEntries` 混用）。
- **为什么不扩展 `registry.yaml`（被否决选项）**：现行读器把任何未知顶层 key 判为 `invalid-registry` 并丢弃整层（`src/catalog/registry-file.ts:142,160-167,192-203`）。如果直接在 `registry.yaml` 加 `groups:`，旧版本 / 未升级的读器会连该层的 `models:` / `aliases:` 一起丢掉；独立文件在旧版本里被忽略，不破坏现有模型 / 别名层。若裁决仍选扩展 `registry.yaml`，必须同时要求读器对未知顶层 key 采取「保留但不理解」的宽容策略或版本门控，这是行为变更。
- **被否决选项**：
  - **把选择标志写在每个模型条目上（如 `selected: true/false`）**：违反「组态是组自身的持久字段」；每个 ALL 操作要改所有成员块，写面多文件 / 多块、易半状态，并混入 entry 字段语义。
  - **只用 `active: string[]` 列表而不存 `mode`**：无法区分「显式激活全部现有成员」与「新 entry 默认应用」；也无法在不枚举成员的情况下表达 `selectAll` / `clear` 的意图（尤其是新 entry 规则）。
  - **跨层逐 entry 合并 `active`**：会让被覆盖条目与同名新条目继承旧层状态，unlink / 覆盖语义容易产生「复活」；与现有 models/aliases 的「首层同名胜出」不一致。
  - **用宿主 `ctx.storageDomain` 作为代管存储**：它是可选宿主能力，需要后端挂载与路由，且与 atelier 的层 / 文件 / cwd 软边界模型脱节（`.vendor/deepseek-harness/docs/subsystems/storage.md:5`）；可作为 Provider 自己的持久化实现，不宜作为 atelier 代管状态的唯一真相源。

### 4.2 Provider 管理 / 代管协议；改 Provider 断联的检测与处理；unlink entry 的安全不变量

**先回答「有没有」：没有。** 仓内与宿主的 Provider 先例（3.4 所述）都是「发现源 / 执行后端 / 内容提供者」的只读或执行协议：`AgentSourceProvider` 无管理方法、无能力协商（`src/contract/providers.ts:102-122`）；DSH `SubagentProvider` 有能力位与 `provider-managed` 深度语义、注册 / 移除事件，但没有组态资源或本地代管（`.vendor/deepseek-harness/docs/subsystems/subagent.md:30-36,346-362,452-455,708-718`）；DSH Web provider 有类似「显式指定或唯一可用」的选择策略但没有代管（`.vendor/deepseek-harness/docs/subsystems/web.md:136,150`）；`GLOSSARY.md:58-65` 还明确不要把它与 LLM provider 字符串混用。因此这是一个必须新建的最小协议，不能悄悄复用路由 `provider` 字段或 Agent 发现源 Provider 的现成形状。

**推荐协议（`GroupStateProvider`，名称待定）**：
- 注册面沿用仓内 plain-object 服务先例：`apiVersion`、重复 `id` 拒绝、注册 disposer 中止控制 signal、变更通知可由消费方 `invalidate`（结构参考 `src/contract/providers.ts:130-145` 与 `src/providers/registry.ts:19-64`），并在宿主侧按 DSH provider 的 effect-scoped / HMR 安全注册纪律（`.vendor/deepseek-harness/docs/subsystems/subagent.md:642-718`）提供。
- 能力声明用显式布尔 / 枚举，不用「方法是否存在」探测：至少 `manageGroupState: boolean`、`atomicApply: boolean`、`revision: boolean`（是否能提供稳定 base / revision）；如支持流式再声明 `stream: boolean`。语义参考 DSH `SubagentCapabilities`（先检查能力，再决定是否执行）与本仓 `SummonProviderCapabilities`（可选能力缺失可声明降级，硬约束缺失必须拒绝：`src/control/summon.ts:82-120`）。
- 方法建议（最小集）：`readGroup(scope)` 返回 `{ state?, revision? }`，`applyGroup(scope, operation, { base? })` 返回持久结果或拒绝 / 未知；可选 `streamGroup` / 订阅。所有方法接受同一 `cwd` 软边界作用域与操作内 signal；provider 实现负责自身的持久化与原子性，若不能保证 `atomicApply` 或无法提供 `revision`，则不得声明可管理，或只能支持 `selectAll` / `clear` 这类幂等操作、不得支持 `invert`。
- **归属与绑定标记持久化**：每个组的组态记录带 `management`（见 4.1 示意）：`atelier`（代管，状态存 atelier 层文件）或 `provider` + `providerId`（状态由该 provider 持有；atelier 文件只留绑定，不存第二份状态）。读取时按绑定路由到对应来源；**同一组不允许 atelier 与 provider 同时持有状态**。
- **回落代管的规则**：
  - 组无 Provider 绑定，且 Provider 未注册 / `manageGroupState !== true` / 明确拒绝（如返回 `unsupported` / `declined`）→ 允许回落 atelier 代管，并在持久记录写入 `management.kind: atelier`；这是显式、可读的状态，不是静默假设。
  - 组已绑定某 Provider，但该 Provider 暂时不可用 / 拒绝 / 能力声明不支持 → **不得**写入本地代管副本（避免 split-brain / 双真相）；返回稳定的 unavailable / provider-refused 错误，读面标记 provider 不可用；是否允许用户显式「改回代管」放在裁决票定义，必须是一次显式迁移写。
- **改 Provider 断联检测与处理**：读取时比较持久绑定 `providerId`（及必要的 `apiVersion` / 代际）与当前解析到的 Provider；不一致或 Provider 已被移除 → 组态进入 `unlinked`（机器状态，保留旧状态数据但不再当作生效选择）。`unlinked` 期间：读取可展示旧记录与「已断联」事实，**不**把旧 `active` 自动套到新 Provider 的组上；写操作拒绝直到显式 `relink` / `rebind`（重绑必须显式决定保留或丢弃旧状态，不能自动迁移）。如果「Provider」被用来指模型条目的路由 `provider` 字段：`modelGroupOf` 只读 `modelGroup`/`modelName`（`src/catalog/alias-registry.ts:247-249`），改路由 `provider` 不会改组键或成员关系，因此选择态不应被静默清空；但若业务上「改 Provider」指更换管理 Provider，则按上面的绑定断联处理。两个含义必须在裁决票里区分（`GLOSSARY.md:58-65`）。
- **unlink entry 的安全不变量（推荐定义：从组态的显式选择 / 绑定中摘除一个 entry，不改 entry 的声明字段）**：
  1. **作用域校验**：请求必须给单组键 + entry 名，entry 必须是该组当前有效成员；非成员 / 未知组 / 组键非法 / 多组或全局 scope 一律拒绝，不写文件。
  2. **只改组态**：只修改该组的 `promptSelection`（如从 `custom.active` 移除该名；必要时为保持语义把 `all` 转成不含该名的 `custom` 或拒绝，需裁决），不触碰 `models:` / `aliases:` / `available` / `sysPrompt`，也不改 entry 的 `modelGroup`。
  3. **原子性**：单文件单次 `atomicWriteFile`（临时文件 → rename → 写后重读，`src/control/writes.ts:182-203`）；失败零写入，不产生半状态；事务临界区覆盖「读 → 校验 base → 计算新状态 → 写 → 失效 / 回读」。
  4. **前置条件与并发**：带不透明 base；盘面与 base 不符返回 409 `stale-plan` 零写；与同组 ALL / 其他 unlink 同时到达时，进程内单一写临界区串行（沿用 #188 推荐），跨进程 last-writer-wins 由 base 检出，不静默覆盖。
  5. **幂等**：对已不在选择 / 绑定中的 entry 再次 unlink 应返回 `unchanged`（200 报告：未写 / 未变），不报错也不重复写盘；这样响应丢失后的重试安全。
  6. **不复活**：显式 unlink 必须清掉该 entry 的显式状态（或明确写成显式 inactive），使同名 entry 将来重新加入该组时按组默认（`mode`）判定，而不是继承旧选择；陈旧条目名不参与激活并作为诊断报告；若成员关系变化由外部文件编辑造成（现有 API 不能改 `modelGroup`，见 3.2），必须有明确的「孤儿例外」诊断与清理策略，不能静默复活。
  7. **Provider 侧**：Provider 管理的组，unlink 由 Provider 按同一不变量原子执行；Provider 失败 / 能力不足时拒绝，不回落写本地状态；Provider 变更导致 `unlinked` 时，unlink 也不能在未重绑的情况下绕过。
  8. **权限 / 只读**：Provider 管理的组对 atelier 写面是只读（除经 Provider 的 unlink）；atelier 代管组若目标层不可用（无项目根而写 `project-dsh`）或组态文件损坏，拒绝且不改文件（参考 `src/control/registry-edit.ts:117-154,56-60` 的层 / 坏层拒绝先例）。

**被否决选项**：
- **直接复用 `AgentSourceProvider` 并给它加写方法**：发现源 Provider 的职责是「列条目 + 读原文」（`src/contract/providers.ts:4-9,102-122`），写入会改变其信任边界与幂等 / 原子契约；另开管理 Provider 角色更干净。
- **Provider 不可用就自动切回代管，并把旧状态复制过去**：会制造两份真相与不可控迁移；应只在无绑定时允许代管，或走显式迁移写。
- **Provider 变更时把旧 active 列表直接套到新 Provider 的条目上**：同名不同义的条目容易被误选，违背「改 Provider 使关联断掉」；应进入 `unlinked` 并显式重绑。
- **引入通用 `Idempotency-Key` / 全局操作台账**：前序 #188 / #189 已定不引入通用幂等键；用 base + 状态语义幂等（尤其对 `invert` 强制 base）即可覆盖响应丢失。

### 4.3 组作用域 ALL 原语（全选 / 清除 / 反选）的输入形态、拒绝规则，以及与统一变更集 plan → apply / 基线过期 / 报告语义的接合

**推荐输入形态**：一个操作 = `{ scope, operation }`（若走统一变更集则再带可选 `base` 或由计划响应给出 base）：
- `scope` 必填且**只允许单个组**：`{ cwd, group: <groupKey>, layer: 'project-dsh' | 'user-dsh' }`（`cwd` 经 `normalizeEndpointCwd` 软边界归一，`src/control/endpoint.ts:191-197`）；客户端不提交成员列表。层语义建议与 `addModel` 的 `source` 一致（显式层，缺层时 `layerUnavailable`，`src/control/registry-edit.ts:145-154`）；合并空间到层的映射由服务端统一规则决定（`addModelTargetOf` 的 space→层先例，`src/client/chunks/registry/model-detail.ts:150-173`），不在客户端拼成员或路径。
- `operation` 三个值：`selectAll` / `clear` / `invert`（名称待定，最终 DTO 归裁决票）。
- 可选 / 必需 `base`：由计划响应或读面返回的不透明读集内容摘要（见 #188 建议）；`invert` 强制要求 base，`selectAll` / `clear` 可接受 base（推荐统一要求 / 至少校验），拒绝不匹配。

**操作语义（推荐）**：

| 组态当前 | `selectAll` | `clear` | `invert` |
| --- | --- | --- | --- |
| 缺失（读作 `none`） | 写 `all` | 净零（不写 / unchanged） | 写 `all`（或按裁决的互补语义） |
| `all` | 净零 | 写 `none` | 写 `none` |
| `none` | 写 `all` | 净零 | 写 `all` |
| `custom(active)` | 写 `all`（清空 active） | 写 `none`（清空 active） | 对当前有效成员取补集写入 `custom`，并清理陈旧名；若补齐后恰为全部成员，仍保留 `custom`（新 entry 不自动应用）——或按裁决规范化，两者对客户端复选框都可显示 checked，须写进规格 |

**拒绝规则**：
- 任何非单组作用域（`scope: 'all'` / 缺 group / 多组数组 / 通配 / 「当前配置」全局）→ 拒绝，稳定码（建议 `invalid-edit` 或专门 `scope-unsupported`；不得静默忽略或截断为单组）。这是「不支持当前配置 ALL Patch」的硬边界。
- 未知组（当前生效合并成员里没有 `modelGroupOf === groupKey` 的条目）→ `not-found` 风格拒绝；空成员组无有效条目可选。
- 组键为空 / 违反存储键约束 / 目标层不可用 → 拒绝；组态文件损坏（整层校验失败）→ 拒绝且不改写（参照 `readRegistryLayer` 整层校验语义，`src/control/registry-edit.ts:56-71`）。
- Provider 绑定且非 atelier 代管、或 `unlinked` / Provider 不可用 → `read-only` / provider 专属拒绝，不写本地文件。
- base 不匹配 → 409 `stale-plan`（或统一后的等价冲突码），零写入、不失效缓存、不推进读令牌（#188 推荐）。

**与统一变更集语义的接合**：
- 若未来作为统一变更集的新 resource：request 联合扩展为一个新的显式 resource 判别（如 `GroupSelectionEdit` / `ChangeSetResource`），而非硬塞进现有 9 个 kind；plan 纯读当前磁盘 / 层状态与 Provider 状态，返回目标组态、受影响文件 / 条目 / 拒绝（数据化，保留原下标与稳定码）；apply 从当前状态重新计划，任一拒绝整集零写（#187 / #188 / #189 结论）；报告仍是逐文件 `WriteReport`，带条目归属；单文件原子写、不承诺跨文件事务；写后失效相关 registry / 组态缓存并只推进一次读令牌；客户端一次回读。
- 单组 ALL 操作写入抽象上是「单组态文件的一次原子变更」，没有跨文件部分成功面；与文档 / registry 混合批次时，若采纳统一接缝，必须沿用其文件预检、状态折叠与冲突语义。
- **报告语义**：一次 ALL 操作 = 至多一个组态文件写行（成功 / 失败 / unchanged / 净零）；拒绝仍是计划阶段数据，不产生成功行；Provider 管理的写报告由 Provider 约定映射到同一 `WriteReport` 词汇（若不能，需在裁决票定义 provider 结果形状，不得伪造本地写行）。
- **幂等**：`selectAll` / `clear` 是状态收敛写（重复执行净零）；`invert` 非幂等必须带 base；`unlinkEntry` 幂等（见 4.2）。不引入通用幂等键（#188 / #189）。
- **取消**：abort 只在文件边界 / 操作边界生效，不中断已开始的原子写（#188 推荐）；若 Provider 正在写，取消的语义由 Provider 协议声明，至少不能伪装成「未写」。

**被否决选项**：
- **由客户端枚举成员后发多条 `setAvailable`**：与「客户端只提交作用域 + 操作，不枚举成员」直接冲突；也会把组语义留在客户端，无法做单组视野拒绝（#192 / #182 已明确反对客户端拼计划）。
- **客户端提交每个 entry 的布尔清单**：成员可能在请求与写之间变化，且违背作用域原语；无法保证新 entry / unlink 语义由服务端唯一裁决。
- **只实现 `selectAll` / `clear` 而不实现 `invert`**：违反票面原语要求；且 `invert` 的幂等陷阱正好界定了 base 契约，不能省略。
- **把组选择做成「跨组 / 当前配置 ALL Patch」**：票面明确不支持；全局写会让作用域语义、Provider 归属与层选择全部塌缩，必须拒绝。

### 4.4 流式 + 持久化的写入模型（流式响应、幂等、部分失败、写后回读）

**推荐：持久化为权威，流帧是同一结果的观察视图（可选）；先落盘、回读确认，再发终态帧。**

- **现状约束**：REST 没有流式写面（`src/dsh/host/wire.ts:173-179`、`src/dsh/host/ui-host.ts:177-205`）；RPC stream 只在 `mode: 'stream'` 时存在，走 mux WebSocket / 进程内载体，客户端 `RemoteStreamHandle` 是单 generation、断线不自动续接（`.vendor/deepseek-harness/docs/api-gateway.md:60`；`docs/research/2026-12-21-endpoint-seam-typert-rpc.md:43,74`），有帧上行 / 下行大小限制（`docs/research/2026-12-21-network-layer-adapters.md:127`）。新增流式必须同时决定 REST 是否有等价降级（否则 REST 回退客户端拿不到进度帧）以及 RPC 操作表 / 客户端 Remote contribution / strict descriptor 的扩展（`src/control/endpoint-operations.ts:104-155`；`src/dsh/host/endpoint.ts:87-125`；`src/control/AGENTS.md` 的 Endpoint 接缝一行）。
- **推荐形状**：
  1. 写操作本身定义为一个确定性的 service 方法：读取当前组态 + 绑定 → 校验 scope / 层 / Provider / base → 计算目标组态 → 单文件原子写（临时文件 + rename + 写后读）→ 失效相关缓存 → 推进读令牌一次 → 单次回读。该方法的终态结果（成功 / 拒绝 / 失败 / unchanged + report + 终态组态事实 / 读令牌）是唯一权威。
  2. 一元 REST / RPC 调用直接返回终态结果（与现有 `/commit`、`/registry` 信封及 `WriteReport` 风格一致），保证没有 stream 能力的宿主 / 客户端也能完整工作。
  3. 需要流式时，在同一业务方法上叠加 `mode: 'stream'` 的 RPC 操作，按顺序产出最小帧集：`accepted`（归一化后的 scope / 操作 / 绑定确认，未写盘）→ `committed`（原子写 + 回读成功的持久确认，附 `WriteReport`）/ `rejected` / `failed` → `state`（终态组态事实与读令牌，或并入 `committed`）。也可以把流用于后续读面 follow（像宿主 session/workspace follow 那样每代 opening baseline + 后续增量），但不要把「写流」误当「按成员逐条持久化」。
  4. **禁止**在持久确认前发 `committed` 或伪装成功；逐成员进度帧最多是 advisory（若 Provider 提供），不能作为任何成员已持久化的事实。单文件原子写保证一个 ALL 操作要么全写要么全不写，因此帧语义里没有「半持久化」这个状态。
  5. **响应丢失与幂等**：`selectAll` / `clear` / `unlinkEntry` 可安全重试（状态收敛 / 幂等）；`invert` 必须带 base，重试同 base 会因当前状态已变而 409 `stale-plan`，不会翻回；调用方需要先读回再决定是否重新 invert。不引入通用幂等键（#188 / #189）。
  6. **部分失败**：本资源只有单文件（或 Provider 自己承诺原子），没有跨文件部分写；如果未来与模型编辑混合在同一批次，才继承 #188 的「逐文件成功 / 失败报告、不跨文件事务、不回滚、不自动重试」语义。Provider 侧失败必须如实返回失败 / 未知，不得把「未知」报成失败后再自动写本地代管。
  7. **写后回读 / 失效**：写成功后失效 alias registry / 组态缓存（以及未来需要的关系投影缓存；沿用 `invalidate` / handler 读令牌一次性 bump 的纪律，`src/control/endpoint.ts:212-272`，但按 #188 要求在返回前同时失效相关缓存，不内联快照），客户端只做一次回读；回读失败时报告「已写成功 + 回读失败」，保留草稿 / 状态未知，不把失败回写成未写。
- **不推荐**：把每次 ALL 写成「逐个成员流式写文件 / 逐成员持久化」（会产生半状态与大量写入）；让 REST 新造 SSE / NDJSON 协议作为唯一流通道（现有分发器与 `sendResult` 都是单响应，改动大且破坏两适配器对称）；把 `invert` 做成无参幂等（语义上不可能）。

### 4.5 字段口径：有效条目、激活条目，及其与 entry 设置、`available`、health 的解耦；浏览器侧类型边界

**推荐定义（语义建议；最终字段名由 DTO 裁决票冻结）**：

| 概念 | 推荐定义 | 明确不读 / 不依赖 |
| --- | --- | --- |
| 组内有效条目（effective group members） | 当前生效合并快照中满足 `modelGroupOf(entry) === groupKey` 的全部模型条目；一层覆盖后只有赢家算有效成员；包含内置 / 合成成员（opaque 成员也计入成员集合） | 不按 `available`（含组折叠）、`health`、`sysPrompt` 是否为空、`readOnly` / `editable`、Provider 可用性过滤或重新排序 |
| 激活条目（active entries） | 在有效条目中，组态 `selection` 判定为 apply 的成员：`mode=all` 全部；`mode=none` 无；`mode=custom` 为 `active` 与有效成员的交集 | 不受 entry 设置、entry / 组实际启用情况、health 影响；不把 `available:false` 或 `degraded` 当未激活 / 不可选 |
| 新 entry | 每次求值时按 `mode` 判定：`all` 应用；`none` / `custom` 不应用；不要求把新 entry 写进 `active` | 不读新 entry 的任何设置、不读组当前可用性、不读其他成员的选择态来推断 |
| 组复选框 `checked` / 方形 / 无 | 纯客户端展示派生：设 `E = 有效条目数`、`A = 激活条目数`；`E>0 且 A===E` → checked；`0<A<E` → 方形；`A===0` → 无（`E===0` 时按 UI 约定禁用 / 无） | 不是服务端持久字段，也不是服务端必须返回的字段；服务端不存 checkbox 状态，不据它做写判定 |

- 与现有术语的冲突提醒：`GLOSSARY.md:131-134` 的「生效声明」专指跨层合并赢家；不要在 DTO 里用 `effective` 表示本稿的「组内有效条目」而引入第二义。建议机器字段用 `members` / `active` / `selection`，并在 GLOSSARY 增加「组态 / 激活条目」条目（最终命名由裁决票冻结）。
- 读面建议：把组选择事实放进同一代共享关系核心（`src/control/registry-relation.ts` 的 `buildGroups` 附近），在 `GroupFacts` 上增量给出 `selection` 与每成员 `active`（或等效的组态 + 激活集合），并让组事实继续不随查询过滤截断（`src/control/registry-relation.ts:252-288` 已保证成员完整、稳定顺序）。`RegistryView` 只有 `kind=model` 返回 `groups`（`src/control/registry-view.ts:271`），选择事实应同样只在需要时返回并保持查询 / 计数 / 令牌同代。是否扩展 `GroupFacts` 还是新开只读端口，需与关系投影 DTO 的归属裁决协调；不要让客户端从 `ControlSnapshot` 或 `active` 名单自推成员关系。
- 浏览器侧类型边界：新增的 DTO 类型继续从 `src/control/index.ts`（或 contract，仅当跨域共用时）type-only 导入；客户端运行期只经已登记的窄子入口（`src/control/AGENTS.md`）。复选框派生若作为跨 chunk 共用纯函数，应放进浏览器安全窄子入口（如 `src/control/group-selection.ts` 之类，新增入口须同步矩阵与 `self-test`），或留在单一 chunk 内部；禁止在客户端重新实现 `modelGroupOf`、层合并或 `available` 折叠（现有客户端模型页已明确删除本地组折叠推导，`src/client/AGENTS.md`）。
- 写入与读面的解耦：`available` / health 的变化不推进也不改变组态；写组态不修改 `available` / `sysPrompt`。`health` 仍旧只在观测面 ready 时由关系投影装饰（`src/control/registry-view.ts:262-267`、`src/control/health-observation.ts` 三态），不参与组选择的任何计算或拒绝。

### 4.6 写面归属：统一变更集的新 resource，还是独立写面？

| 方案 | 做法 | 优点 | 代价 / 判断 |
| --- | --- | --- | --- |
| **A（推荐）新地图 + 独立组选择写面** | 新开地图（如「模型提示词组级选择写面 / 组态资源」），本资源有独立的读写模块、存储文件与操作契约；写面可复用 #177 的通用写纪律（base / 单写临界区 / 原子写 / 报告 / 失效 / 回读），但不在 #177 v1 的编辑联合里 | 满足票面「不在现有并集内」与 #177「Out of scope 新增编辑种类、分页 / 流式」；可独立裁决组态 / Provider / unlink / 流式四项高风险设计；不阻塞 #177 已排队的 #226-#228 裁决与实现 | 短期存在两条写面；若将来要混合模型编辑与组态编辑做单批原子，需要再协调（见下） |
| B 作为统一变更集的新 resource | 扩展统一变更集 request 联合，新增 `GroupSelection` resource / 编辑类型；plan → apply 共享一套基线、拒绝、报告 | 长期统一入口、客户端单一写通道；若已有 #177 的 base / 报告 / 单写临界区，可直接复用 | 当前 #177 已定不新增编辑种类，且 Out of scope 明列分页 / 流式；#226-#228 尚未裁决、接缝未实现；把组选择并入会扩大范围、拖延 #177，且组选择的 Provider / 流式与 #177 的「文件编辑 + 原子写」生命周期不同；必须先改 #177 的已定边界并设计 resource 通用层 |
| C 只做独立写面且永不接统一变更集 | 类似 A，但明确不复用 / 不预留接缝 | 边界最简单 | 与地图 #177 的「资源无关接缝」长期方向相悖；模型新增 / 删除与组态清理的混合修改将来仍需协调 |

**结论：选 A（新地图、独立写面），并把共享写面纪律与未来 resource 接入点写清楚。** 理由：
1. #177 的 Out of scope 明文包含「新增编辑种类」与「分页 / 流式」，且「不新增编辑种类」写进了 Decisions so far（[#177](https://github.com/Golandro/dsh-agent-atelier/issues/177)）；本票的资源需要新编辑 / 操作类型、组态存储与可选流式，属于范围外。
2. 现有 9 类编辑没有组级意图，`RegistryEdit` 也无法改 `modelGroup`（`src/control/types.ts:184-269`；`src/control/registry-edit.ts:317-333`）；即使把组选择硬塞进 `RegistryEdit`，也无法表达「作用域 + ALL 原语」「新 entry 规则」「Provider 代管」「unlink」这些语义。
3. 组选择有独立的生命周期：新文件 / 层、Provider 绑定、未决流式传输；与 #177 的「原始文本行手术 + 逐文件原子写」共享的只是写纪律而非资源模型。
4. 采用 A 不等于拒绝统一：把组选择实现成独立 resource 模块（纯计划 / 提交 / provider 适配），并在新地图里明确「将来若 #177 提供 resource 注册点，本模块可作为 GroupSelectionResource 接入」；这保留了资源无关接缝的长期方向，也不会现在把未裁决的 #226-#228 / 流式问题绑在一起。

**需要新的裁决 / 研究票**：至少需要三张裁决票（或一张 grilling 票分组裁决下列问题），因为这些问题都是产品 / 架构选型，超出本研究的证据能代替的范围：
- 裁决 1（存储与语义）：组态文件 vs `registry.yaml` 扩展；`mode: all|none|custom` vs `default + exceptions` 形状；缺省模式（推荐 `none`）；`invert` 对 new-entry 默认的影响与 `custom` 规范化；组键不满足 `KEY_NAME_RE` 时的处理；孤儿组态 / 内置 / 合成成员是否可被选择；unlink 的定义（选择绑定 vs 成员关系）及成员变化（`addModel` 无 `modelGroup`、无 `setModelGroup`）的补齐方式。
- 裁决 2（Provider 协议）：Provider 身份与注册面（仓内 / 宿主服务 / 配置）；能力位与代管回落条件；`management` 绑定持久化的形状与层归属；Provider 变更 / 移除的断联状态与重绑流程；Provider 失败 / 未知语义；unlink 的 Provider 侧原子性要求。
- 裁决 3（写面 / 传输 / 读面）：独立写面 vs 统一变更集 resource（本稿建议前者）；ALL 操作输入 DTO 与拒绝码；`invert` 强制 base 与通用幂等键不引入；流式是否必需、RPC-only 流与 REST 一元降级是否接受；读面在 `RegistryView.groups` / 新端口 / `PromptLineage` 的落点与浏览器窄入口；与 #226-#228 / #227 最终状态 / 错误码决策的合并方式。
- 可选补研究：若 Provider 要作为宿主 DSH 服务落地，需要一张针对宿主注册面 / 权限 / 生命周期的研究（现有 `SubagentProvider` / `AgentSourceProvider` 只是先例）；若选择态要影响提示词装配，需要一张读面 / 装配集成研究（与 #179 / #74 协调），本稿不覆盖。

## 5. 推荐契约与规则（规范级）

- **G1（作用域）**：组选择操作的作用域必须是恰好一个组键（`modelGroupOf` 派生的生效组键）+ 一个可写层（或合并空间的层映射）；任何跨组 / 全局 / 当前配置 ALL 补丁一律拒绝；`cwd` 走既有软边界。
- **G2（持久化）**：组态是组自身记录，推荐独立层文件 `model-groups.yaml`，按 `project-dsh` → `user-dsh` 的首个声明组键层整条胜出；缺省组态读作 `selection.mode = none`（推荐值待裁决）；不把选择态写到模型条目；不引入 `registry.yaml` 新顶层 key（除非同时解决旧读器整层丢弃问题）。
- **G3（选择语义）**：有效成员 = 合并生效快照中同组键的全部模型条目，不按 `available` / health / entry 设置 / 可写性过滤；激活 = `mode` 与 `active` 判定；新 entry 仅按 `mode` 判定（`all` 应用，其余不应用）；写选择不改 entry 字段，也不受 entry / 组当前启用状态影响。
- **G4（ALL 原语）**：支持 `selectAll` / `clear` / `invert`，客户端只送 scope + operation（+ base），服务端解析成员；`invert` 非幂等必须带 base 且不符即 409 `stale-plan` 零写；`selectAll` / `clear` 幂等且重复执行可净零；未知组 / 非法组键 / 无可写层 / 损坏层 / Provider 只读均数据化拒绝。
- **G5（Provider 与代管）**：新增显式能力协商的 `GroupStateProvider` 协议（`apiVersion`、能力位、注册 / 撤销 / 变更通知）；组记录持久化 `management` 归属；无绑定且 Provider 不支持 / 拒绝时允许回落 atelier 代管并记录；已有 Provider 绑定时故障不得写本地代管副本；Provider 变化 / 移除进入 `unlinked`，不自动迁移状态；Provider 管理组对 atelier 写面只读。
- **G6（unlink 安全）**：unlink entry 只改组态的选择 / 绑定；要求单组 + 成员有效、base 前置、进程内单写临界区、单文件原子写、幂等 `unchanged`、失败零写、不留下可复活的陈旧状态；Provider 侧遵循同一不变量；若 unlink 指移出组，需要单独的模型编辑 / 协调规则（本稿建议裁决票明确）。
- **G7（写面纪律）**：plan 纯、apply 从当前磁盘重算；任一计划拒绝整集零写；单文件原子写、不承诺跨文件事务；报告沿用 `WriteReport` 逐文件行；错误 / 拒绝码与诊断键沿用现有 `diagnostic.write.*` 族并新增所需键（`src/contract/diagnostics.ts:112-147`）；状态为 0 或未写时不推进读令牌，成功写入后失效相关缓存并只推进令牌一次。
- **G8（流式与幂等）**：一元终态结果是权威；流式（若需要）是 RPC stream 模式下的可选帧视图，仅「写成功 + 回读成功」后发 `committed`；REST 返回同一终态结果；不引入通用幂等键；响应丢失后的 `invert` 由 base 拒绝重放；取消不中断已开始的原子写。
- **G9（回读 / 草稿 / 历史）**：不内联快照；成功且回读成功才清草稿 / 确认状态；回读失败报告「写成功 + 回读失败」并保留未知；所有报告进入统一历史（沿用 #188 的客户端规则）。
- **G10（字段与浏览器）**：服务端返回组态（`mode` / `active`）与有效成员 / 激活事实，不返回也不持久化复选框状态；客户端按 `E` / `A` 派生 checked / 方形 / 无；DTO 经 control 公共入口 type-only，运行期窄入口白名单不变（新增需同步矩阵 / 自测）。
- **G11（落图）**：本资源落新地图，不进 map #177 v1；在新地图中记录与 #177 写面纪律的共享关系及未来 resource 接入点；将 #177 已有的 `plan → apply` / base / 报告 / 单写临界区 / 不引入通用幂等键结论作为引用约束，避免第二套写语义。
- **G12（验证边界）**：实现落地时测试走控制面真实核心 + 内存文件端口 + Provider 替身（参考 `src/control/AGENTS.md` 的测试 seam），不复制层合并 / `modelGroupOf` / 状态折叠；`pnpm run check` 为权威门。

## 6. 典型组合预期与测试样例

以下为推荐契约落地后的验收样例（不依赖尚未裁决的最终字段名，按语义描述）：

1. **缺省与解耦**：组 g 有成员 `a`（`available:false`）、`b`（观测面 ready 且 `degraded`）、`c`（无 `sysPrompt`）；组态缺失读作 `none`。断言有效条目数 3、激活数 0、客户端派生 unchecked；调用 `selectAll` 后激活数 3（`available:false` 的 `a` 仍计入并激活），写盘只改组态文件，`models:` 字节与 `available` / `sysPrompt` 不变；health 从 `degraded` 变成 `active` 不改变激活数或组态。
2. **新 entry 判定**：`mode: all` 时新增同组条目（直接改文件或未来带 `modelGroup` 的 addModel）→ 读面激活；`mode: custom` / `none` 时同一新条目 → 不激活；不要求写 `active`。外部变更文件后重新计划可见；不读取新条目设置。
3. **ALL 原语与幂等**：`none` + `selectAll` → `all`；重复 `selectAll` → 净零不变（不写盘 / `unchanged`）；`clear` → `none`；`custom [a]`（成员 a,b,c）+ `invert` → `custom [b,c]`；`all` ↔ `none` 互转；同 base 的 `invert` 重放 → 409 `stale-plan` 且状态不变；`custom` 清理陈旧名并保留非陈旧补集。
4. **作用域拒绝**：缺 group / `scope: all` / 多组数组 / 通配 / 当前配置全局 → 计划阶段数据化拒绝，零写入；请求体只带 scope + operation，不枚举成员；未知组 / 空组 / 不可写层 / 损坏组态文件分别按约定拒绝且不改写。
5. **基线过期与冲突**：plan 后外部修改组态文件（或成员组关系 / Provider 状态），apply 带旧 base → 409 `stale-plan` 零写入、不失效缓存、不推进读令牌；Provider 返回冲突同理。
6. **Provider 代管与断联**：Provider 未注册或能力 `manageGroupState: false` 或明确拒绝 → 组落入 `atelier` 代管并写组态文件；Provider 声明管理并成功 → 不写本地组态，读面来自 Provider；Provider 绑定后不可用 / 移除 / `providerId` 变更 → 读面 `unlinked`，apply 拒绝，旧 active 不套到新 Provider；Provider 写失败不写本地副本；Provider 完成后回读一致才报成功。
7. **unlink 安全**：unlink 有效成员删除其显式选择并原子写；非成员 / 未知组拒绝；重复 unlink 幂等 unchanged；unlink 与 invert 并发 / 旧 base 冲突时只允许一个成功且无半状态；Provider 写失败 / 回读失败语义按 G5 / G9；外部改 `modelGroup` 造成 orphan 选择时读面报诊断且不激活 / 不复活的规则被测试钉住。
8. **存储形状与兼容**：组态文件按层合并首层胜出；项目层 `all` 覆盖用户层 `custom`；损坏组态文件整层诊断且不影响 `registry.yaml` 的模型 / 别名读取；旧版本读器只读 `registry.yaml` 不受新文件影响；`modelGroup` 含非 `KEY_NAME_RE` 字符的组键按裁决拒绝或编码并可读回。
9. **传输 / 流式（若采纳）**：一元 REST / RPC 返回与流终态相同的 report + state；RPC stream 帧顺序 `accepted` → `committed` → `state`，`committed` 前无持久化声称；abort 在写前零写、写后未知不伪报；mux 断线后不自动续接（generation 语义）；响应丢失后 `selectAll` 重试安全、`invert` 同 base 被 409 拒绝。
10. **字段与浏览器边界**：`E` / `A` 组合（0/0、1/1、1/2、2/3、3/3）的 checked / 方形 / 无派生；服务端 DTO 无 checkbox 字段；`src/control` 运行期入口未被客户端绕过；组键只用 `modelGroupOf`（不得在测试外出现第二份 `modelGroup ?? modelName`）。

## 7. 未决问题（需要裁决 / 后续研究）

1. **「有效条目」的最终定义与命名**：本稿把它定义为「合并生效的组内成员（不按 available / health / entry 设置过滤）」，与现有「生效声明」（`GLOSSARY.md:131-134`）区分；票面「有效条目数 = 激活条目数」是否就是这个意思、是否排除只读 / 内置成员，需要裁决。
2. **缺省模式**：缺失组态读作 `none`（本稿推荐）还是 `all`；新策略首次出现时是否应默认全选。
3. **`invert` 与 `custom` 的规范化**：`invert` 是否只对当前成员取补集、是否保留 `custom`（新 entry 不自动应用）还是归一成 `all`；`custom` 清空后是 `none` 还是 `custom []`；`mode=all` 时 unlink 单条目如何表示（转 `custom` 排除或拒绝）。
4. **存储形状**：`mode + active` vs `default + exceptions`；独立文件 vs `registry.yaml` 扩展（知其会整层丢弃旧 reader）；组键非 `KEY_NAME_RE` 的拒绝 / 编码；层内多条组键排序 / 规范写；是否允许预先为不存在的组写组态（推荐拒绝，或诊断）。
5. **Provider 语义**：`Provider` 在 DSH 宿主上的真实身份（注册服务？配置？）；能力位与代管的判定时机（静态能力 vs 每次操作拒绝）；Provider 绑定存放在哪个层 / 文件；改 Provider 时旧状态是保留待重绑还是清除；Provider 不可用时是否禁止一切写；Provider 管理的状态是否需要 atelier 读面缓存 / 失效。
6. **unlink 定义**：从选择 / 绑定摘除（本稿推荐）还是从组移除（改 `modelGroup` / 删条目）；若是后者，是否新增带 `modelGroup` 的 `addModel` / `setModelGroup` 编辑种类（现有并集做不到）以及与组态清理是否要求同批原子。
7. **与 #226 / #227 / #228 的衔接**：批次语义 / plan base / 并发 / 取消 / 报告 / 状态码 / 诊断键的最终裁决仍 OPEN；本稿引用的是推荐结论，实现前需确认统一结论；`invert` 强制 base 是否与最终 apply 语义一致。
8. **流式的必要性**：票面「要求流式 + 持久化」是否要求写操作本身跑在 RPC stream 上；若要求，REST 是否接受一元降级（本稿推荐）或另造流式 REST（会改变分发器 / 客户端）；是否把组选择做成读面 follow 流 + 一元写。
9. **读面落点**：组选择事实进 `RegistryView.groups`（按模型类查询返回，`src/control/registry-view.ts:271`）还是新端口；是否进入 `PromptLineage`；读令牌 / 缓存 / 过滤下组事实完整性的要求；客户端窄入口新增与否。
10. **与「模型提示词」注入语义的关系**：激活条目如何真正影响提示词装配（现有只有 `sysPrompt` → `atelier:model-sys`，`src/assembly/planner.ts:94-101`）；这是否属于 Provider 的职责；本资源是否只是选择状态，消费者在 #74 / #179 还是新研究。
11. **只读 / 内置 / 合成 / 无项目层**：组含 `dsh-default` 合成成员、纯内置组、无项目根（不能写 `project-dsh`）时的可写性与拒绝码；Provider 与内建成员的优先级。
12. **错误 / 报告词汇**：新增的错误码 / 诊断键（`diagnostic.write.*` 闭集扩展）与 HTTP / RPC 状态映射；是否复用 #189 的 `WriteRejection` / `WriteReport` 或 provider 专用结果；与 #228 统一。

## 8. 对地图落点建议

- **结论：新开地图，不放进 map [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177) v1。** 建议地图目的：建立「模型提示词」组级选择资源的服务端持久化、写面、Provider 管理 / 代管与可选流式，并为以后接入统一变更集留 resource 层。
- **对 map #177 的处理**：不改既有的「文档编辑 + 7 种 RegistryEdit」并集与 Out of scope；在新地图引用 #177 的已定写面纪律（#187 / #188 / #189 与 #226-#228 的最终结论）作为共享约束；把本资源记为「资源无关接缝的候选后续 resource」，待 #177 接缝实现后再评估登记（而不是现在反向扩大 #177）。
- **对 map #177 的边界注记（建议写入其 Not yet specified / Out of scope 备注）**：模型提示词组级选择资源由新地图承接；它与现有 9 类编辑并集不重叠；若将来接入，必须扩展资源 / 编辑联合并支持组作用域原语，届时另开裁决。
- **需要的后续票**：
  - 裁决 1：【裁决：组态持久形状、默认、组键与层合并】（或并入一张 grilling 票）。
  - 裁决 2：【裁决：组态 Provider 管理 / 代管协议、改 Provider 断联与 unlink entry 不变量】。
  - 裁决 3：【裁决：组选择写面归属、ALL 原语 / 流式传输、基线幂等与读面字段口径】。
  - 可选研究：【研究：组选择事实的关系 / 继承读面投影与浏览器 DTO】（与关系投影 DTO、客户端迁移协调）；【研究：DSH 宿主 Provider 注册面与能力协商实现】（若 Provider 需宿主服务）。
  - 后续实施（裁决后）：catalog 组态文件读器 + 层合并 + 单源组键复用；control 组选择资源（plan / apply / unlink / provider 适配 / 单写临界区 / base）；endpoint / RPC 操作与可选 stream 帧；客户端复选框派生 / 写通道 / 回读与草稿；文档 / Reference / GLOSSARY / 测试与守卫同步。
- **不推翻**：`available` 折叠、健康观测三态、只读 / 写落点规则、既有 `/plan` / `/commit` / `/registry` 行为（其中旧 `/registry` 的 404 / 409 / 500 兼容与 #177 的新路由适配由该图决定）；本稿不要求修改 `modelGroupOf` 或改变现有 7 种 `RegistryEdit` 的语义。

## 9. LSP 使用记录与限制

- 本会话的 LSP 工具调用：`lsp_symbols({ query: 'modelGroupOf' })` 直接失败并返回 `no LSP server is configured for this file type`（错误来自 `ToolCallError`）。按 `AGENTS.md`「LSP first, honest fallback」与 `.agents/rules/lsp-userguide.md`，本票声明无 LSP 覆盖并全部改用 `read` / `grep` 阅读源码与文档。
- 未使用 `lsp_diagnostics` / 补全 / 签名 / 内联提示（无符号索引，且本任务不改 TS/TSX，无诊断基线需要对比）。本稿为只读研究，只新增本 Markdown 文件；为通过提交前钩子的锚点守卫，本工作树物化了 `.vendor/deepseek-harness` 并同步 node_modules（未入库）；钩子的 `pnpm run check` 通过（无代码改动）。
- 行号核验时点：2026-12-24，本工作树基于 `1e32920`。宿主 DSH 文档以主工作区 `.vendor/deepseek-harness` 的 pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3` 为准；本工作树物化的是同一 pin 的硬链接农场。
- 外部 / 不可由本工作树直接 LSP 的文档 / issue：Markdown、ADR、GLOSSARY、GitHub issue 与 `.vendor` 文档直接 read / grep / `gh issue view` 读取；前序研究快照用 `git show <branch>:<path>` 读取。
