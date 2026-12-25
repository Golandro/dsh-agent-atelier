# 可配置资源盘点与现有管理方 / 读写面

日期：2026-12-25。状态：**调研稿（冻结快照，待裁决）**。本稿服务于 wayfinder 研究票 [#236](https://github.com/Golandro/dsh-agent-atelier/issues/236)（[Map #230](https://github.com/Golandro/dsh-agent-atelier/issues/230)），直接阻塞 [裁决：资源无关的管理归属原语与默认管理方 #232](https://github.com/Golandro/dsh-agent-atelier/issues/232)，并供 [裁决：组态存储形状、默认与选择语义 #231](https://github.com/Golandro/dsh-agent-atelier/issues/231)、[裁决：unlink entry 安全与成员关系缺口 #233](https://github.com/Golandro/dsh-agent-atelier/issues/233)、[裁决：组选择写面、ALL 原语、基线与流式 #234](https://github.com/Golandro/dsh-agent-atelier/issues/234)、[裁决：组选择读面字段与浏览器 DTO #235](https://github.com/Golandro/dsh-agent-atelier/issues/235) 与宿主研究 [#237](https://github.com/Golandro/dsh-agent-atelier/issues/237) 参考。它只盘点仓内与宿主当前可配置资源的身份、作用域 / 层、存储、读方、写方 / 拥有者、现有管理方 / 缓存 / 代管事实与写后失效 / 回读协议；**不写实现，不替代裁决**。

事实来源：
- 本仓当前工作树（分支 `research/configurable-resources-inventory`，基于 `1e32920`）的 `src/`、`test/`、`docs/`、`GLOSSARY.md`、`bundled/`、`cordis.patch.yml`；行号均按本工作树核验。
- 参考研究快照：#229（分支 `research/model-prompt-group-selection`，提交 `be091b9`，`docs/research/2026-12-24-model-prompt-group-selection.md`），以 `git show` 读取，只引用其冻结结论；本稿对当前源码逐条复核，不假设其推荐已落地。
- GitHub issue 正文：#230、#231、#232、#233、#234、#235、#236、#237、#238（`gh issue view` / `gh api` 读取；TLS 瞬断后重试成功）。
- 宿主 DSH 事实来自主工作区 `.vendor/deepseek-harness`，pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3`（`.vendor/deepseek-harness/.dsh-vendor-pin`），读取其 `docs/` 与 `packages/` 相关切片；`docs/agents/harness-facts.md` 仅按标题选读路径、service key 等节。
- LSP：本会话未配置任何 LSP server；`lsp_symbols({ query: 'modelGroupOf' })` 返回 `no LSP server is configured for this file type`（`ToolCallError [lsp_symbols]`）。按 `AGENTS.md` 的「LSP first, honest fallback」，本稿全部定位改用 `read` / `grep` / 源码原文；未修改任何 TS/TSX。
- 本稿只新增本 Markdown。`docs/research/` 属带日期的冻结快照、不参与文档链接 / 锚点扫描（`docs/README.md:174-176,206`）。

## 0. 结论速览

1. **仓内可配置资源只有三条持久化主线**：Agent 定义文档（`<agentName>/<agentName>.agent.md`）、`registry.yaml` 的 `models:` / `aliases:` 两层文件、以及部署行配置（`cordis.patch.yml` 里的 row config，属宿主 profile 侧）；其余是这些资源的字段、派生读面（`ControlSnapshot` / `RegistryView` / `PromptLineageView` / `AssemblyPlan`）或运行时观测（失败台账）。仓内没有通用资源注册表、资源键服务或资源存储。
2. **身份均为各自局部键**：Agent 键是目录名（frontmatter `id` 被忽略）；模型键是 `models:` 下的 YAML key（`modelName`）；别名键是 `aliases:` 下的 YAML key；组键是派生值 `modelGroupOf(entry) = entry.modelGroup ?? entry.modelName`，**没有独立组对象 / 组态字段 / 组键存储**；健康台账键是路由对 `{provider, model}`（不是模型名）。
3. **层优先级固定且两套**：Agent 发现根按 `project-dsh 100 → project-agents 200 → user-dsh 400 → user-agents 500 → bundled 600`（唯一 rank 表，先声明者胜）；registry 只有 `project-dsh → user-dsh` 两层文件，首层声明同名条目胜、坏层整层丢弃，另在装载末尾追加内置 `dsh-default` 别名 / 合成条目。组、别名、模型条目都只在合并后的有效快照上派生，不存在资源级层表之外的管理绑定。
4. **「管理方 Provider」在仓内与宿主均不存在**：仓内 `AgentSourceProvider` 是只读发现源适配器（`listEntries` / `readDocument`），没有写方法、能力位、管理归属声明；没有「默认管理方」「代管」「unlink」「groupState / promptSelection」实现，也没有资源级键值缓存或持久化缓存；只有内存懒加载 memo（按项目根、Promise 共享、无 watcher）与运行期台账 Map。宿主有若干**子系统专用** provider 注册面（subagent、skills、LLM adapter、prompt section、preset、storage domain），也没有通用的「可管理某资源配置」声明 / 协议（详见 §3.4、§6）。
5. **「系统提示词绑定 Harness 资源」在当前代码 / 宿主中不是既有事实**。仓内只有模型条目上的 per-model `sysPrompt` 字段（装配时生成 `atelier:model-sys` 行，经 assembly sink 注册为活动 Agent 作用域的宿主 `PromptSection`）；宿主「system prompt」是 `ctx.systemPrompt` 的作用域注册面 + `@deepseek-ai/dsh-system-prompt` 的 profile 配置行（固定 opener、`personaPrefix/Suffix`、`toolOrder`），其已提交内容进入 session log；没有名为「Harness 资源」的资源键 / 注册表 / 拥有者绑定。DSH 里的其他「resource」是 client-resources 地址、API gateway 访问控制资源、MCP resources 等无关子系统。因此地图 #230 的「系统提示词绑定 Harness 资源，默认内置通用管理方」应作为 **#232 / #237 要新建并裁决的设计前提**，不能当成现状引用。
6. **与管理方 Provider 必须区分的三类 `provider`**：模型路由字段 `provider`（`ModelRoute.provider` / `ModelDeclaration.provider`）是 LLM adapter 路由字符串（宿主 `ctx.llm.registerAdapter(providers, adapter)` 注册的 provider route）；`AgentSourceProvider` 是 Agent 定义发现源适配器；地图 #230 所说的管理提供方（管理资源配置的 Provider）当前没有代码类型或宿主服务。`GLOSSARY.md:58-65` 明确警告不要把来源 Provider 与「只是模型字符串」的 LLM provider 混用。
7. **健康观测只读、易失、非持久化**：宿主 summon 行持有内存 `FailureRecorder`，经只读 observation reader 服务暴露给 control；`registryView` 与 `/chain` 每次调用至多解析一次，输出三态 `healthObservation`（`ready / unavailable / error`）；`available: false` 属配置轴、优先判定为 `disabled`；health 永远不写回 `available`。没有任何管理方 / 缓存 / 持久化 / 写路由。
8. **现行写面是两套不同纪律**：文档侧有纯计划 `planDocumentEdits` → `/plan`（拒绝即不写）→ `/commit`（整份计划有拒绝则不写；逐文件检查 disk 是否等于 base、临时文件 + rename + 写后重读核字节），但提交成功**不失效两个 registry 的缓存、也不刷新页面快照**（客户端只重新 compose 当前文档）；registry 侧 `applyRegistryEdit` 是单笔「现读 → 校验 → 行级 splice → 再校验 → 原子写 → 成功才 `aliasRegistry.invalidate()`」，**没有计划 / base / 冲突令牌**，只有单笔原子写与写后回读校验。两套都在任一成功写后由 endpoint 推进一次读令牌（弱 ETag 风格 revision，非内容哈希），失败 / 拒绝不推进。
9. **宿主键值 / 持久化接缝存在但不是现成通用资源管理器**：`ctx.storageDomain` 是可选能力接缝，domain 由拥有它的包静态声明 `DomainSpec`（版本、表、`single / per-record` 布局、单写链、`domain/changed` 只在持久确认后发、进程内事件、跨进程推送是已记录限制）；atelier 当前完全未使用。是否用它承载内置通用管理方的缓存 / 持久化，必须由 #237 裁定；它不能直接提供「任意资源 / 作用域键」的通用 KV。
10. **对 #232 最关键的缺口**：没有资源身份 ↔ Provider 的绑定存储与观察面；没有能力声明 / 「可管理」位；没有默认管理方映射；没有系统提示词资源；没有组态 / 选择态存储；成员关系没有 `modelGroup` 写面（`addModel` 不写 `modelGroup` / `effort`，也没有 `setModelGroup` 或被覆盖层声明的按层编辑）；文档提交后的缓存一致性存在缺口；健康台账是否纳入资源管理范围未定。

## 1. 范围与边界

- **本稿覆盖**：仓内 Agent 定义（文档与字段）、`registry.yaml` 的模型声明、per-model 系统提示词 `sysPrompt`、模型组 / 组键、别名、可用性开关、健康观测、内置 `dsh-default` / 默认模型对、registry 层文件；宿主侧与被管理资源相关的 profile 配置行、Agent preset、`ctx.systemPrompt`、Agent instructions、skills、tools、LLM adapter 路由、subagent provider、storage domain；每类资源的身份 / 键、作用域 / 层、存储、读方、写方 / 拥有者、现有管理方 / 缓存 / 代管、写面与写后失效 / 回读协议；资源表与宿主事实清单。
- **本稿不决定**：管理归属原语的最终协议 / 字段 / 路由；组态存储形状与选择语义（#231）；unlink 定义与成员关系方案（#233）；组选择写面 / ALL 原语 / 流式实现（#234）；读面 DTO 落点与浏览器边界（#235）；宿主 storage / provider 接缝的最终选型（#237）；也不修改现有 `available` 折叠、健康阈值、只读规则、registry 合并优先级或既有 7 种 `RegistryEdit` 语义。
- **术语前提**：
  - 「资源」在本稿指可被配置 / 持久化 / 观测并有可辨认身份的对象，不预设已存在通用资源层。
  - 「Provider（管理提供方）」按地图 #230 的意图理解为「管理某资源配置的一方」，**不是**模型条目路由字段 `provider`，**不是** `AgentSourceProvider`（发现源），也**不是**宿主 LLM adapter 路由字符串；三者必须在裁决票里分开命名。
  - 「Harness 资源」不是仓内或宿主已实现的术语（§3.3 逐项核对）；本稿只报告可对应到的事实，不替设计命名。
  - 「有效条目 / 激活条目」等组选择语义尚未存在；本稿只报告现状，相关推荐留给 #231。

## 2. 票面背景在当前工作树的复核（含差异）

| 票面说法 / 前序研究 | 当前工作树证据 | 差异 / 备注 |
| --- | --- | --- |
| Agent 定义是 `agent.md`，四种发现根 + bundled | 实际是 `<agent-name>/<agent-name>.agent.md`（`src/catalog/discovery.ts:13,149-193`；`src/providers/fs/source.ts:63-73`）；五个发现根 rank 100/200/400/500/600（`src/contract/layers.ts:15-21`；`src/dsh/host/providers.ts:92-153`） | 文件名不是 `agent.md`；`bundled/default/default.agent.md` 是内置默认 Agent；frontmatter `id` 被忽略并记 advisory `unexpected-id`（`discovery.ts:210-220`） |
| 有可配置资源盘点对象：Agent、系统提示词、模型提示词、模型组 / 模型声明、别名、可用性、健康观测 | 模型声明 / 别名 / 可用性确在 `registry.yaml`；`sysPrompt` / `modelGroup` 是模型条目的可选字段；组无独立对象；健康观测是内存台账投影（`src/contract/types.ts:168-215,489-536`；`src/control/registry-relation.ts:63-70,252-313`） | 需把「字段级资源」（`sysPrompt`、`available`、`modelGroup`）与「条目 / 文件资源」区分；地图里「系统提示词」「模型提示词」不是同一个对象 |
| 「系统提示词绑定 Harness 资源」，默认内置通用管理方，与模型提供方无关 | 仓内找不到 `Harness 资源` / 系统提示词资源键或管理绑定；只有模型条目 `sysPrompt` → `atelier:model-sys` → 宿主 scoped `PromptSection`，以及宿主 `ctx.systemPrompt` 的内存注册 + profile 配置行（§3.3） | 「与模型提供方无关」可核实（两套 `provider` 无管理关系）；「绑定 Harness 资源」是待裁决设计，不是现状。不能把它当作已有接口来设计 #232 |
| 现有管理方 / 能力位 / 默认管理方 / 键值缓存 / 代管 | 仓内 grep 无 `groupState` / `promptSelection` / `unlink` / `代管` / 管理能力位实现；`AgentSourceProvider` 只读；`AgentProviders` 只登记 + 通知；无资源级 KV / 持久化缓存（§3.4） | 必须新建；可复用的是宿主子系统专用的显式能力位 / effect-scoped 注册 / 只读观测等**先例**，不是现成管理协议 |
| 模型组 / 组态是组自身字段 | 现状无组对象、无组态字段、无选择轴；只有模型条目的 `modelGroup` 字段与派生组键（`src/contract/types.ts:180-186`；`src/catalog/alias-registry.ts:241-249`） | 「组态」是新资源；`RegistryView.groups` 只有 `name / available / members / triggers / opaque`（`src/control/registry-relation.ts:63-70`；`src/control/registry-view.ts:221-229`） |
| 现有写面 2 文档编辑 + 7 RegistryEdit，但缺成员写面 | 确认：`DocumentEdit` 2 种、`RegistryEdit` 7 种（`src/control/types.ts:94-118,184-269`）；`addModel` 只有 provider/model/sysPrompt/available，没有 `modelGroup` / `effort`；无 `setModelGroup` | 通过现有 API 无法让新模型加入组，也无法改已有条目的 `modelGroup`；只能直接改文件或新增编辑类型（供 #233） |
| 已有能力协商 / 部分降级的仓内先例 | `planSummonStart` 读宿主 `SubagentProvider` 的 `{ agentOptions, depthLimit }`：缺可选能力降级为警告，缺 `depthLimit` 而配置上限则拒绝启动（`src/control/summon.ts:21-120`；`src/dsh/host/summon.ts:399`） | 这是**启动调用能力**的降级 / 拒绝纪律，不是资源配置管理；但可作为能力位「可选可降级、硬约束不静默丢失」的仓内立场参考 |
| 前序 #229 冻结快照与待裁 #226–#228 | #229 在分支 `research/model-prompt-group-selection`（`be091b9`）；#226–#228 仍 OPEN；本稿事实由当前源码重新核验 | 本稿引用 #229 只作前序背景；所有事实引用均指向当前工作树或当前宿主 pin |

## 3. 现状事实

### 3.1 仓内资源表（身份 / 层 / 存储 / 读 / 写 / 管理方 / 缺口）

| 资源 | 身份 / 键 | 作用域 / 层 | 存储位置 | 读方 | 写方 / 拥有者 | 现有管理方 / 缓存 / 代管 | 缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Agent 定义文档** | `agentName` = 目录名（kebab；保留 `default`）；frontmatter `id` 忽略（`src/catalog/discovery.ts:40-42,149-177,210-220`；`src/contract/types.ts:61-96`） | 五个发现根 rank 100/200/400/500/600，先声明者胜；项目根为 cwd 向上最近 `.git`；无项目根即仅用户级；用户根由 `$DSH_HOME` / `$DSH_AGENTS_HOME`（默认 `~/.dsh` / `~/.agents`）解析（`src/contract/layers.ts:15-21`；`src/dsh/host/providers.ts:92-153`；`src/catalog/roots.ts:25-59`） | `<root>/<name>/<name>.agent.md`；随包 `bundled/default/default.agent.md`；读经宿主 `fs` 服务或 Node，bundled 固定 Node（`src/providers/fs/source.ts:51-74`；`src/providers/fs/host.ts:23-45`） | `agentRegistry.list/get/diagnostics`；`ControlCore.snapshot/compose/chain/composeSession`；`agent/pre-step` 目录消息；UI（`src/catalog/discovery.ts:267-289`；`src/control/core.ts:242-278,357-402`；`src/dsh/host/catalog.ts:216-245`） | control 的 `DocumentEdit`（`setBlockText` / `setFrontmatterField`）经 plan → commit 落盘（`src/control/types.ts:94-118`；`src/control/writes.ts:42-128,134-175`）；文件是唯一真相源；发现 Provider 没有写方法 | 发现 Provider 只读，无管理声明 / 默认管理方 / KV；注册表仅按项目根内存 memo（Promise 共享、无 watcher、`invalidate` 清空；Provider 变更触发清空）（`src/contract/providers.ts:95-145`；`src/catalog/discovery.ts:267-274`） | 无 Provider 写 / 能力位；文档提交不失效 registry 缓存；frontmatter 字段白名单外只能整块改；「Provider 默认管理方」当前无法从读取反推 |
| **Agent 文档字段** | frontmatter `name / description / color / emoji / spawn / reasoningEffort / modelOrder / requiredTools / skills` + legacy `model`；正文即 persona（`src/yaml/frontmatter-fields.ts:32-42`；`src/catalog/frontmatter.ts:35-53,64-67`；`src/contract/types.ts:590-599`） | 随所属 Agent 文档的根 / 层；跨来源同名时只有 rank 最高的文档定义生效（`claimed` 集合，`discovery.ts:103-126`） | 同一文档的 frontmatter 或正文 | `chainInputOf` 读 `modelOrder / model / reasoningEffort / body / requiredTools / spawn`；组装读 persona；目录摘要读 `requiredTools / skills` 存在性（只警告 / incomplete）；`PromptLineageView` 不读 Agent 字段（`src/control/session-agent.ts:52-62`；`src/assembly/planner.ts:92-130`；`src/dsh/host/catalog.ts:302-352`） | `setFrontmatterField` 仅 9 个白名单字段；正文经 `setBlockText(prose)`；frontmatter 整块经 `setBlockText(frontmatter)`；legacy `model` 仅能经整块文本改；拥有者为用户 / bundled（`src/control/frontmatter-edit.ts:49-100`；`src/control/writes.ts:73-106`） | 无管理方 / KV；「skills」「requiredTools」只是宿主 skills / tools 注册表的按名引用，存在性不保证（`src/dsh/host/catalog.ts:302-352`） | 引用型字段跨资源存在性只在 pre-step 警告且宿主服务缺席时标 incomplete；无管理绑定；未知键保留为原始文本 `extra`（`src/contract/types.ts:92-93`） |
| **模型声明（`models:` 条目）** | `modelName` = `models:` 下 YAML key（`KEY_NAME_RE`）；保留 `dsh-default`；字段仅 `provider / model / sysPrompt / available / modelGroup / effort`；provider/model 必填（`src/catalog/registry-file.ts:142-143,220-296`；`src/contract/types.ts:168-194`；`src/yaml/lines.ts:14-20`） | `project-dsh` `<project>/.dsh/agents/registry.yaml` 优先于 `user-dsh` `$DSH_HOME/agents/registry.yaml`；首层同名胜；坏层整层丢弃；内置 `dsh-default` 合成条目追加在末尾（`src/catalog/alias-registry.ts:85-96,126-178,220-239`；`src/contract/registry-layers.ts:15-28`） | YAML 文件行；按层整文件读取 / 校验 / 写回；无其他存储 | `aliasRegistry.snapshot/layers/getModel/diagnostics`；链解析；`registryView` / `promptLineage`；UI（`src/catalog/alias-registry.ts:190-209`；`src/control/registry-view.ts`；`src/control/prompt-lineage.ts`） | `RegistryEdit` 中模型相关：`setAvailable` / `setSysPrompt` / `deleteModel` / `addModel`；既有条目按生效声明找落点，仅文件层可写，内置 / 合成只读；行级 splice；写前写后都用 `readRegistryLayer` 校验；`atomicWriteFile` 后 `aliasRegistry.invalidate()`（`src/control/registry-edit.ts:43-75,112-175,242-335`；`src/control/model-entry.ts:52-61`；`src/control/types.ts:215-259`） | 无管理方 / 默认管理方 / KV / 代管；只有 aliasRegistry 内存 lazy load；可写落点是文件路径，不是管理绑定（`src/control/model-entry.ts:52-61`） | `addModel` 不能写 `modelGroup` / `effort`；无 `setModelGroup`；被覆盖层声明永久只读、无按层编辑入口；registry 编辑无计划 / base / 冲突令牌；Provider 写 / 能力位缺失 |
| **模型提示词（`sysPrompt`）** | 模型声明的可选字符串字段；缺省表示不注入；空串在编辑与装配读作「缺席」（`src/contract/types.ts:171-172`；`src/catalog/registry-file.ts:260,292`；`src/control/registry-edit.ts:251-263`；`src/assembly/planner.ts:94-105`） | 跟随所属模型条目所在层；仅生效赢家条目的值进入 `ComposedAgentSession.model`；被覆盖声明不进生效值（`src/catalog/alias-registry.ts:163-175`；`src/control/prompt-lineage.ts:192`；`src/control/session-agent.ts:97-106`） | `registry.yaml` 该模型块内 `sysPrompt: <scalar>` 行；无独立文件 / 字段存储 | 链解析赢家（仅 alias 胜出才有 `model` 条目；raw `model:` 不产生条目）；`planAssembly` 生成可执行 `atelier:model-sys`（order −500、`variesWith [model]`、只替换 `{{provider}}/{{model}}`、`interpolate:false`）；assembly sink 向活动 Agent scope 调 `systemPrompt.section()`；`promptLineage` 给配置原文；预览经宿主真实装配（`src/assembly/planner.ts:28-54,92-106,145-147`；`src/assembly/sink.ts:69-123`；`src/control/prompt-lineage.ts:96-97,192`；`src/dsh/host/prompt-preview.ts:156-181,246-250`） | `setSysPrompt`（空 / undefined 删行，非空标量序列化）或 `addModel` 可选 `sysPrompt`；文件由用户所有；客户端草稿按「范围 + 模型名」分桶，只有写后回读成功才清草稿（`registry-edit.ts:251-263,330`；`src/client/chunks/registry/prompt-model.ts:140-179`） | 无管理方 / KV / 代管；无组级提示词、组态或 Harness 资源键；无组级写面 | 没有独立「系统提示词资源」身份 / 拥有者 / 层；无法针对被覆盖层编辑；与模型条目的生命周期绑定；组选择态如何影响此字段未定（不在本票） |
| **模型组键 / 成员（`modelGroup`）** | 可选字段 `modelGroup` 是标量字符串；派生组键仅 `modelGroupOf(entry) = entry.modelGroup ?? entry.modelName`（catalog 公共入口导出）（`src/contract/types.ts:180-186`；`src/catalog/alias-registry.ts:241-249`；`src/catalog/index.ts:15`） | 没有组声明 / 组层 / 组文件；组由合并生效快照中同组键的模型条目隐式形成；成员可跨层（只要各自是同名赢家）；组键来自标量，可含不符合 `KEY_NAME_RE` 的字符（`src/control/registry-relation.ts:252-263`；`src/catalog/registry-file.ts:261-264`；`src/yaml/lines.ts:14-20`） | 仅各模型条目块里的 `modelGroup` 字段；无组自身存储 | `buildGroups` 从 snapshot 派生 `GroupFacts`；装载期 `foldModelGroups` 折叠组可用性；`registryView.groups` 仅模型查询返回；`promptLineage` 给组键 / 折叠事实；别名池混合组 finding（`src/control/registry-relation.ts:63-70,252-313`；`src/catalog/alias-registry.ts:426-441,446-477`；`src/control/registry-view.ts:228`；`src/control/prompt-lineage.ts:105-114`） | **无写路径**：`addModel` 无 `modelGroup` 字段，无 `setModelGroup` 或其他组编辑；只有直接改文件（`src/control/types.ts:250-259`；`src/control/registry-edit.ts:317-333`） | 无管理方 / 无组态 / 无 KV / 无选择态；组可用性只是装载折叠，不写回文件（`src/catalog/alias-registry.ts:446-477`） | 组没有资源键 / 拥有者 / 存储；无成员关系编辑；组键可能是非法 YAML key；选择轴与组态完全缺席 |
| **别名（`aliases:` 条目）** | `alias` = `aliases:` 下 YAML key（`KEY_NAME_RE`；保留 `dsh-default`）；目标为至少一个、无空项无重复的有序模型名数组（池）；别名自身不携带路由 / 提示词（`src/catalog/registry-file.ts:314-371`；`src/contract/types.ts:203-215`；`GLOSSARY.md:117-120`） | 同 registry 两层 `project-dsh → user-dsh`，首层同名胜；`dsh-default` 内置指针追加在末尾（`src/catalog/alias-registry.ts:126-178,220-239`） | `registry.yaml` 的 `aliases:` 块 | `aliasRegistry.snapshot/layers/getAlias`；链解析按别名展开目标并按序尝试；跨层检查 findings（未知目标 / fan-in / 池混合模型 / 混合组 / 未知别名 / raw escape）；关系行；`promptLineage` 关联（`src/resolve/model-chain.ts:198-244`；`src/catalog/alias-registry.ts:261-364,393-444`；`src/control/registry-view.ts:104-120`） | `addAlias`（显式层；目标模型必须存在；校验名 / 目标）、`remapAlias`、`deleteAlias`；内置只读；行级 splice + 原子写 + `aliasRegistry.invalidate()`（`src/control/registry-edit.ts:112-175,265-314`；`src/control/types.ts:227-248`） | 无管理方 / 默认管理方 / KV；aliasRegistry 内存 lazy load | `remapAlias` 只写单元素数组，不能编辑多目标池；无按层改被覆盖声明；无 Provider 写 / 能力位；别名引用目标的存在性只在写 addAlias 时校验，删除模型不会级联清理别名（留悬空由 findings 报） |
| **可用性开关（`available`）** | 模型条目上的布尔字段；缺省 true；出现时只能是字面 true / false；组级折叠为装载期派生（`src/catalog/registry-file.ts:479-491`；`src/catalog/alias-registry.ts:446-477`） | 单模型条目；同组任一成员显式 false ⇒ 整组在合并快照中读 false，但不删除、不写回文件（`src/catalog/alias-registry.ts:446-477`；`src/contract/types.ts:173-193`） | `registry.yaml` 模型块内 `available:` 行；写面仅在显式 false 时写行（`src/control/registry-edit.ts:331-332`） | 链解析跳过 `unavailable`（先于 allowlist / effort 检查）；`registryView` 行含 `available / declaredAvailable / folded / effectiveDisabledBy`；组可用性；`promptLineage`；health 的 `disabled`（`src/resolve/model-chain.ts:231-240`；`src/control/registry-view.ts:131-141,262-284`；`src/control/registry-relation.ts:279-313`；`src/resolve/observations.ts:89-99`） | `setAvailable`；`addModel` 可选 `available`（仅显式 false 写行）；拥有者为文件；无组级开关写面 | 无管理方 / KV；无组级写；不缓存，仅快照 | 组级 unavailable 只能靠单成员 false + 折叠；无组级写面；health 与 available 分轴但 UI 同时展示；无管理绑定 |
| **Registry 层文件 / 层诊断** | 层来源固定两值 `project-dsh` / `user-dsh`；文件路径 / `fileExists`；整层校验结果 / 诊断（`src/contract/registry-layers.ts:15-28`；`src/catalog/alias-registry.ts:126-178`） | 每项目根固定两层，工作区压过全局；无项目根只有 global；层内任何未知顶层 key / 校验错误使整层被丢弃并产生诊断（`src/catalog/registry-file.ts:142-143,152-192`；`src/catalog/alias-registry.ts:134-161`） | `<project>/.dsh/agents/registry.yaml` 与 `$DSH_HOME/agents/registry.yaml` | `aliasRegistry.layers / diagnostics`；`registryView` 的层可用性 / 诊断；`promptLineage` 的层状态（not-scanned / missing / empty / declared / dropped）；UI（`src/control/prompt-lineage.ts:41-59,147-150`；`src/control/registry-relation.ts:315-329`） | `applyRegistryEdit` 经落点解析写单文件；`add*` 显式源层；不提供整层写 / 删 / 重命名；坏层拒绝写（`src/control/registry-edit.ts:43-75,117-154`） | 无管理方 / KV；按项目根内存 memo；无 watcher；`invalidate` 或 Provider 变更才重载（`src/catalog/alias-registry.ts:180-209`；`src/catalog/discovery.ts:272-274`） | 无层管理方 / 资源绑定；无计划 / base / 冲突保护；无按层编辑覆盖声明；旧读器 / 新顶层 key 不兼容（任何未知顶层 key 整层丢弃） |
| **内置别名 `dsh-default` / 宿主默认模型对** | 保留名 `dsh-default`；默认对为宿主 `agentDefaultModel.currentSelection()` 的 `{provider, model}`；匹配已有模型则别名指向它，匹配不到则合成 `dsh-default` 模型条目（`src/catalog/registry-file.ts:44-51`；`src/catalog/alias-registry.ts:220-239`；`src/dsh/host/core.ts:233-241`） | 每次 aliasRegistry load 的装载期快照；不是用户可声明模型 / 别名（两处保留字）；无默认对即不发明内置别名（`src/catalog/registry-file.ts:220-227,327-333`；`src/catalog/alias-registry.ts:48-56,183`） | 名称与指针在内存合成；来源宿主配置行 `@deepseek-ai/dsh-agent-default-model` 的 `provider / model / reasoningEffort`（Volatile，profile 配置持久化）（`.vendor/deepseek-harness/docs/config-catalog.md:58-76`；`src/dsh/host/core.ts:51-59`） | 链解析若 `modelOrder` 含 `dsh-default` 则用该别名；缺默认对时 finding 报 `unknown-alias` 并说明是宿主组合缺口；`promptLineage` 也识别它（`src/catalog/alias-registry.ts:329-350`；`src/control/session-agent.ts:97-106`） | `dsh-default` 不可经 `RegistryEdit` 写 / 删；默认对由宿主配置 / settings 修改，atelier 只读；改后需 `invalidate` 才重读（`src/catalog/alias-registry.ts:180-209`；`src/control/registry-edit.ts:200-217`） | 无管理方 / KV / 代管；装载期快照不随宿主选择实时变化 | 无 atelier 写路径与绑定；与宿主默认模型配置的归属分离；缓存失效依赖手动 / API `invalidate`；不能经 atelier 资源管理 |
| **健康观测 / 故障台账** | 路由对 `{provider, model}`（`routeKey` 为两字段 JSON 键）；每路由记录计数 / 最近失败 / 限流 streak；无模型名身份（`src/contract/types.ts:389-404,489-536`；`src/resolve/observations.ts:26-43`） | 运行时、按请求注入；每个 summon 行一份内存台账；不持久化；跨条目共享同路由（`src/dsh/host/summon.ts:233-245`；`src/control/failures.ts:150-166`） | 内存 `FailureRecorder` 的两个 Map（记录 + 有限去重键）；时钟注入；无文件 / 数据库（`src/control/failures.ts:164-166,238-272`） | 宿主两条监听腿 `agent/request-error`（只把终态当请求级）与 `llm/stream`（attempt 级只更新展示字段）；只读 observation reader 服务；control 的 `registryView` 与 `/chain` 每次调用至多解析一次；三态 `healthObservation`（`src/dsh/host/failures.ts:127-160`；`src/dsh/host/observation-reader.ts:11-32`；`src/control/health-observation.ts:20-64,111-145`；`src/control/core.ts:316-326,411-441`） | 由 summon 行写入；`reset` 只在 recorder 上存在，控制路由未暴露写接口；健康永不写回 `available`（「两个轴永不混」，`src/resolve/observations.ts:6-17`；`src/control/failures.ts:263-272`）；拥有者 = 宿主 summon 行 | 无管理方 / 无 KV / 无代管；不是持久配置资源；只读观测面 | 易失；重新挂载 / HMR 从空台账开始；三态可能 unavailable / error；控制面没有 reset / 回读写面；是否属于资源管理范围未定；只能按路由键而非模型条目键关联 |
| **部署行配置（bundle 行 config）** | `cordis.patch.yml` 的 row `id` / package name / `config`；仓内形状：core / providers/fs / assembly / summon（`keepNativeSubagentTools` 等）/ ui-host（`role`）（`cordis.patch.yml:13-34`；`src/dsh/host/plugin.ts:36-53`；`src/dsh/host/assembly.ts:27-31`；`src/dsh/host/summon.ts:54-70`） | 宿主 profile 层（bundle patch / profile patch / home patch / --patch overlay）；属部署面，不是 atelier 面板可写资源 | 宿主 profile 的 `cordis.patch.yml` 等；由 DSH loader / plugin_manager 注入（`.vendor/deepseek-harness/docs/architecture.md:17`；`.vendor/deepseek-harness/docs/user/develop/basic/publish.md:70-73,125-126`） | 宿主 Loader 读取行 config；各 apply 行读取自己的 config（如 assembly `sectionOrder`、summon 兼容开关 / 深度） | 用户 / `plugin_manager` / 配置编辑器经 Cordis patch 持久化；修改会热替换插件（effect 清理旧注册）；atelier 运行期控制面不写它（`.vendor/deepseek-harness/docs/user/develop/basic/config.md:100`；`.vendor/deepseek-harness/docs/subsystems/settings.md:5,15`） | 无 atelier 管理方 / KV；由宿主 loader / settings 体系拥有 | 不在 atelier 资源读写面内；无跨资源管理原语；版本 / 回退依赖宿主 bundle 机制 |

### 3.2 宿主 DSH 资源表（与 #237 相关）

| 宿主资源 | 身份 / 键 | 存储 / 配置 | 写方 / 拥有者 | 读方 / 注册面 | 现有管理 / 缓存 / 代管 |
| --- | --- | --- | --- | --- | --- |
| **Profile 与插件配置行** | row `id` / package name；profile 名 | `$DSH_HOME/profiles/<profile>/package.json`（bundles 清单）与 `cordis.patch.yml`；加载顺序：各 bundle patch → profile patch → home patch → `--patch` overlay；后层整行覆盖 config（`.vendor/deepseek-harness/docs/architecture.md:17`；`.vendor/deepseek-harness/docs/user/develop/basic/publish.md:70-73,121-134`；`docs/agents/harness-facts.md:10`） | 用户 / `plugin_manager`（安装 bundle 或 patch） / 配置编辑器；loader 为读者；修改配置会热替换插件（`docs/subsystems/settings.md:5,15`；`docs/user/develop/basic/config.md:100`） | 宿主 Loader、`settings` 表单服务（describe / update / replace / mutate，按 profile entry id 寻址，经 Cordis patch 持久化）；「cordis_inspect_query」 可读 service 目录（`docs/subsystems/settings.md:54-100`；`docs/agents/harness-facts.md:14-21`） | 无「管理方 Provider」概念；配置文件由 profile / settings 体系拥有；无资源级 KV / 默认管理方 |
| **Agent presets（`agentPresets`）** | preset `id`；定义为 `PresetDefinition`（`id / plugins / name / description / order`） | 定义是普通 plugin row（`@deepseek-ai/dsh-agent-preset` 的 config）在 profile / bundle 中；**不扫描目录、不接受 preset 路径**；注册表不写定义；新建 / 覆盖是 bundle patch + `plugin_manager`；用户选择默认值持久化在 `selectedDefault` volatile 字段（`packages/preset/agent-preset-registry/README.md:46-48`；`docs/config-catalog.md:143-173`） | 用户 / bundle 作者经 profile patch & plugin_manager；注册表维护修订与 Agent 绑定；Session log 记录 `agent-preset/selected`；重启恢复按当前定义（`packages/preset/agent-preset-registry/README.md:60`；`packages/preset/agent-preset-registry/src/index.ts:56-57,404-414`） | `ctx.agentPresets` 服务；组件运行时由 preset 的 plugins 拥有工具 / 提示词节；client Remote 读声明 / 组合；会话绑定可查询 | 无外部管理方 / 无资源级 KV / 无代管；修订仅进程内保留，重启不保留旧实现（README 已知限制）；声明写入只能走 bundle / patch 层 |
| **系统提示词（`ctx.systemPrompt` + 行配置）** | 节 = `name` + 作用域（最近 scope 胜，同 scope 最新 live 注册胜）；变量 / context 按名；工具 schema provider 按调用 scope 合并；无资源键 / 资源注册表（`packages/core/system-prompt/README.md:28,64`；`docs/subsystems/system-prompt.md:46-48`） | 内存注册（`ctx.systemPrompt.section() / context() / variable() / tools()`，effect-scoped，Cordis teardown 移除）；部署配置在 `@deepseek-ai/dsh-system-prompt` 行 config：`includeHarnessIdentity` / `includeRuntimeContext` / `personaPrefix` / `personaSuffix` / `toolOrder`（`docs/config-catalog.md:5193-5232`；`packages/core/system-prompt/src/index.ts:316-332,550,595,627,643,696`） | 注册方插件 / 作用域（节、context、变量、工具 provider）；部署配置由 profile / settings 编辑；`personaPrefix/Suffix` 每次 assembly 读取且更新不重挂载；其他字段改变会重挂载（`packages/core/system-prompt/README.md:48-54`） | 宿主 AgentLoop 每步调用 `assemble()`；waterfall `system-prompt/assemble` 可改写；通知事件 `system-prompt/change` 无 payload；已提交 prompt 写入 session log（`system-prompt` 消息源 + 节状态，而非配置资源）（`docs/subsystems/system-prompt.md:230-269`；`packages/core/system-prompt/README.md:123,139-147`；`docs/persistence-catalog.md:5234-5273`） | 无「Harness 资源」键 / 管理方 / 绑定 / KV；作用域注册生命周期 = Cordis effect；无持久化资源所有权；config row 由 profile 拥有 |
| **Agent instructions（`dsh-agent-instructions`）** | 项目 / 用户指令文件链（候选文件名由 `instructionFileCandidates` 等配置）；按 workspace 根向上及 user-global 读 | 工作区 / 用户目录中的指令文件（如 AGENTS.md 候选）；配置在 profile 行：`projectRootMarkers` / `maxBytes` / `maxSourceBytes` / 候选列表（`docs/config-catalog.md:79-112`；`packages/context/agent-instructions/src/config.ts:20-33`） | 用户写文件；配置由 profile 编辑；运行时 loader 读入 context（baseline / 动态批次），有字节上限 | 宿主 instruction loader 消费；模型在上下文中看到其内容；无专用资源注册表 | 无管理方 / 无 KV / 无资源绑定；由宿主 profile + 文件系统拥有 |
| **Skills（`ctx.skills`）** | skill `name`（kebab-case）；provider `name`（层内唯一） | 本地文件系统 provider 根：project-dsh `<projectRoot>/.dsh/skills`、project-agents `<projectRoot>/.agents/skills`、custom、user-dsh `<dshHome>/skills`、user-agents `<agentsHome>/skills`、bundled（可配置）；文件形状 `<name>/SKILL.md` 或 `<name>.md`；打包 provider 经 `resourceBase`（`docs/subsystems/skills.md:9,64-81`） | 用户 / 提供者插件；provider 以同步 factory 注册进调用 scope 的层（host global 或 preset scope），返回 disposer；provider control 有 signal 与 invalidate；文件系统变更由 watcher / 写入观察失效（`docs/subsystems/skills.md:15,81,294`；`packages/skill/skill/src/index.ts:268-302,411`） | `ctx.skills.list / snapshot / get`；按 scope 链合并层；返回摘要 / 完整体；不完整观测不缓存；变更事件 `skills/change` 无 diff，消费方重取（`docs/subsystems/skills.md:294-340,368-384`） | 无管理方 / 默认管理方 / 资源级 KV / 代管；缓存是按 cwd/provider 的目录缓存；provider 与文件系统共同拥有 |
| **Tools（`ctx.tools`）** | tool `name`；scope 内唯一；root 由 scope 选择（native / PTC） | 工具定义在插件代码 / preset composition 中注册（`ctx.tools.register / include`）；工具可带静态 `guidance`，与工具同 effect 注册为 prompt section，只在工具对该 scope 可见时渲染（`docs/subsystems/tools.md:153-172,835-885`；`packages/core/tools/src/index.ts:168,273`） | 插件在调用 scope 注册 / include / restrict；作用域限制可叠加；接近 scope 遮蔽更远 scope；`tools/change` 通知（`docs/subsystems/tools.md:256-303,989-1008`） | `ctx.tools.get / getAll(scope)`、模型步捕获 `ToolStep` 并交给 loop；没有持久化工具存储；定义拥有者是注册插件 | 无管理方 / KV / 代管；无工具配置资源；只有注册与限制；工具 guidance 与 prompt sections 耦合 |
| **LLM adapter / 路由与默认模型** | 路由 provider 字符串（`provider` route，如 `deepseek` 等 adapter 注册名）；model id 由 adapter 拥有；模型选择允许表以 `{provider, model}` 匹配 | adapter 由插件代码注册；`registerAdapter(providers, adapter)` 一次注册一个或多个 provider route，返回 disposer + `replace(providers)` 原子换路由；`registerConfigurableProviders` 声明可能经设置启用的 dormant provider；设置 / 凭据由 profile / settings / credentials 体系持久化（`docs/subsystems/llm-streaming.md:438-481,887,1057-1125`；`packages/llm/llm/src/index.ts:291-308,383,477`） | 插件注册 adapter；用户经 settings / profile 配置 provider 行与凭据；默认模型行 `@deepseek-ai/dsh-agent-default-model` 的 `provider/model/reasoningEffort` Volatile 配置（`docs/config-catalog.md:58-76`；`packages/core/agent-default-model/src/index.ts:25-31`） | `ctx.llm.listProviders / listModels / resolveModelInfo / stream`；`agentDefaultModel.currentSelection()`；`subagentModelSelection.allowedRoutes()`（atelier 读取默认对与允许表；`src/dsh/host/core.ts:111-129,156-207,233-241`）；事件 `llm/adapters-updated / llm/models-updated`（`docs/subsystems/llm-streaming.md:1258-1276`） | 无管理方 / 无通用资源绑定 / 无 KV；adapter 注册是 effect-scoped，移除后新请求不可用；已有 in-flight 把注册捕获的 retry policy 随调用保存（无管理语义） |
| **Subagent providers（`ctx.subagents`）** | provider `name`（如 spawn / fork / acp 等）；能力位 `SubagentCapabilities { agentOptions, agentPreset, outputSchema, depthLimit }`；`continuable?: true`、`inheritsParentContext`、`agentRouteDefaults?`（`packages/subagent/subagent/src/types.ts:140-147,294-322`；`docs/subsystems/subagent.md:333-381`） | 插件在 apply 期间注册；注册为 effect-scoped / HMR 安全；无持久化 provider 配置资源（除部署行 config / 代码） | 插件注册 / 移除；宿主管理器检查请求选项与能力位后再准备 / 启动；移除 provider 阻断新启动但不撤销已返回的运行；事件 `subagent/provider-added / removed`（`docs/subsystems/subagent.md:7-10,642-650,708-718`；`packages/subagent/subagent/src/index.ts:600-618`） | `ctx.subagents.getProvider / startActivation / listDescendants` 等；atelier 通过结构镜像读取能力位并调用 `startActivation`（`src/dsh/host/summon.ts:118-133,399`） | 无配置管理协议 / 无管理方 / 无资源绑定 / 无 KV；显式能力对象是最接近「能力声明」的宿主先例 |
| **Storage / KV（`ctx.storage` / `ctx.storageDomain`）** | domain `name`（符合 `UNIT_NAME_RE`）+ 静态 `DomainSpec`（版本、表、`layout: single / per-record`、`compatibleVersions`、全局槽、`invalidRecords`）；表名 / 记录键；无任意 per-resource 键空间（`packages/storage/storage-domain/src/spec.ts:35-62,107`；`docs/subsystems/storage.md:49-95`） | 可选能力接缝：hub `ctx.storage` + 后端插件（json、sqlite），data form `ctx.storageDomain`；后端拥有单一介质（文件树根 / DB 文件）；domain 由拥有它的包静态声明，打开客户端持有 handle 并负责 close（`docs/subsystems/storage.md:5,9-24,145-147`） | 拥有 domain 的包打开 / 写（`put / delete / update / global.set` 排队经每 domain 单写链，先持久化成功再更新内存、再 emit `domain/changed`）；调用者拥有 handle；卸载时 facility 关闭残留 domain；写失败不发布变更，`unknown-state` 隔离本 domain 直到 close（`docs/subsystems/storage.md:139-170,208-255`） | 句柄读取内存权威状态；`domain/changed` 仅进程内通知（跨进程推送是已记录限制）；读 / 写受 zod schema 与版本校验；「single / per-record」布局限制（`docs/subsystems/storage.md:95,149-170`） | 无资源管理器 / 管理方 / 代管 / 默认管理方；atelier 未使用；不能直接当任意「资源键 ↔ Provider」注册表 |
| **Session / 持久化中的配置性事实** | 会话 id；增量 session log 事件（如 `agent-preset/selected`、`system-prompt` 消息源 + 节状态） | 宿主 session persistence（与 storage 分开的 session event log 接缝）；非配置文件存储（`docs/subsystems/storage.md:5`；`docs/persistence-catalog.md:5234-5273`） | 宿主 AgentLoop / 服务写入；用户会话驱动 | 会话恢复 / 投影读取；atelier 只经会话 / 默认对与模型链读取（不写 session log） | 不是可配置资源存储；没有管理方 / 代管；只用于证明「系统提示词 / preset 的持久化落点是会话日志而不是资源存储」 |

### 3.3 「系统提示词绑定 Harness 资源」在当前仓与宿主中的对应

**结论：当前没有「系统提示词资源」或「绑定 Harness 资源」的实现。** 核对到的只有两条相互独立的链路，以及宿主的若干无关「resource」用法：

1. **仓内 per-model `sysPrompt` → 运行期宿主 prompt section**：
   - `sysPrompt` 是 `registry.yaml` 模型条目上的可选字段（`src/contract/types.ts:171-172`；`src/catalog/registry-file.ts:260,292`），归属模型条目 / registry 层文件。
   - `composeSession` 把链解析赢家条目放进 `ComposedAgentSession.model`（仅 alias 胜出；raw `model:` 不产生条目），装配规划读取 `session.model?.sysPrompt`，非空时生成可执行 `atelier:model-sys` 行（order −500、`variesWith [model]`、只替换路由变量的 `{{provider}}/{{model}}`、`interpolate:false`）（`src/control/session-agent.ts:97-106`；`src/assembly/planner.ts:28-54,92-106,145-147`）。
   - 组装服务在 Agent scope 上调用 `scope.systemPrompt.section(host)`，只注册可执行 system 行（`model-sys` 非空时 + `deployment:persona-prefix` 人设行；后者复用宿主同名节以遮蔽部署级人设并保留原生插值）（`src/assembly/sink.ts:69-123,194-200`；`src/contract/assembly.ts:147-177,190-212`）。
   - 因此，若把「Harness 资源」理解为宿主的 **scoped prompt section 注册面**，绑定发生在**运行期注册**（`section()`），身份是节名 + 作用域，生命周期归 Cordis effect，不产生任何持久化资源键 / 拥有者绑定 / 管理方。
2. **宿主 `ctx.systemPrompt` 与其配置行**：
   - `ctx.systemPrompt` 是宿主提示词注册表：`section() / context() / variable() / tools() / assemble()`，作用域遮蔽（最近 scope 与同 scope 最新 live 注册胜）、替换 / 退休 notice、`complete` 节、waterfall `system-prompt/assemble`、无 payload 的 `system-prompt/change`；Cordis teardown 移除注册（`packages/core/system-prompt/src/index.ts:66-101,550,595,627,643,696`；`docs/subsystems/system-prompt.md:46-48,134-219,230-269`；`packages/core/system-prompt/README.md:28,64-82`）。
   - 部署级系统提示词配置属于 `@deepseek-ai/dsh-system-prompt` 行的 config（`includeHarnessIdentity`、`includeRuntimeContext`、`personaPrefix`、`personaSuffix`、`toolOrder`），随 profile 配置持久化；`personaPrefix/Suffix` 每次 assembly 读取，改动不必重挂载即作为普通节更新到达 Session（`docs/config-catalog.md:5193-5232`；`packages/core/system-prompt/README.md:48-54`）。这仍是**部署行配置**，不是按资源键寻址、拥有管理方的资源。
   - 已接受装配的提示词事实写入 session log 的 `system-prompt` 消息源（`SystemPromptMessageSource` 含节状态；不是独立资源存储）（`docs/persistence-catalog.md:5234-5273`；`packages/core/system-prompt/README.md:139-147,171`）。
3. **DSH 的「resource」一词在别处有别的含义，均非系统提示词资源**：
   - Client resources 是 Web 客户端按 `dsh-resource://<type>/…` 地址读取实时数据、由 protocol provider 提供的 UI 数据模型（`docs/subsystems/client-resources.md:5,11,24`）。
   - API gateway 的 `resources` 是访问控制的资源身份读取器 / 策略输入（`docs/api-gateway.md:15,130`）。
   - MCP resources 是外部 MCP server 提供的可发现 / 读取资源，服务器 instructions 会加入系统提示词（`docs/subsystems/mcp.md:7`）。
4. **与模型 API 提供方的区分**：
   - 模型条目 / `ModelRoute` 的 `provider` 字段是 LLM adapter 路由字符串（`src/contract/types.ts:161-168,407-410`；`docs/subsystems/llm-streaming.md:887,1057-1070`）；宿主默认模型对也由该路由字段构成（`docs/config-catalog.md:58-76`）。
   - `AgentSourceProvider` 是 Agent 定义来源适配器（「来源提供者」，`src/contract/providers.ts:95-122`；`GLOSSARY.md:58-65`）。
   - 管理提供方是「管理某资源配置的一方」，当前**没有**代码接口 / 宿主服务 / 持久化绑定；与上述两种 `provider` 都不是同一概念。地图 #230 的「与模型提供方（接 API 的）无关」这一句在当前事实下成立，因为系统提示词根本没有绑定到模型 API 提供方；但「绑定 Harness 资源」并不是已实现事实。

**对地图前提的影响**：若 #232 接受「系统提示词绑定 Harness 资源，默认由内置通用管理方管理」这一设计前提，至少需要先由 #232 / #237 定义「系统提示词资源」的身份 / 键、作用域 / 层、存储位置、拥有者与绑定记录；当前既没有这个资源，也没有可绑定的 Host 资源注册表。现有的 `sysPrompt` 仍归属于模型条目；把它升级为独立系统提示词资源（或定义独立的系统提示词资源）是一次数据模型变更，不应伪装为盘点现状。

### 3.4 现有管理方 / 默认管理方 / 键值缓存 / 代管事实

- **仓内没有任何「管理方声明 / 默认管理方 / 代管 / unlink」实现**：对 `src/` 的检索未发现 `groupState` / `promptSelection` / `unlink` / `代管` / 管理能力位 / 资源级管理协议；仅存在：
  - `AgentSourceProvider`：只读发现源适配器，成员 `id / source / rank / trust / origin / format / apiVersion / listEntries / readDocument`，无写方法、无能力位、无管理或绑定状态（`src/contract/providers.ts:95-122`；`src/providers/fs/source.ts:42-75`）。
  - `AgentProviders`：成员注册 / 列表 / `onChange`；重复 `id` 或重复 agent `source` 抛错；dispose 时 abort 控制信号并通知；按 `rank` 升序列表（`src/providers/registry.ts:19-64`；`src/contract/providers.ts:130-145`）。它只是发现源注册表，不拥有资源配置。
  - `AgentAssembly`：只做规划与把可执行 system 节挂到 scoped `systemPrompt` 注册表；替换模式是同 key 宽子类型；不写配置、不管理资源（「组装注册（Assembly Registration）」，`src/assembly/sink.ts:50-124`；`src/contract/assembly.ts:153-177`；`GLOSSARY.md:255-265`）。
  - `modelLandingOf` / `isReadOnlyModelEntry`：只判定一个模型条目是否有可写层文件 / 只读原因（`built-in` / `missing-path`），不是管理归属绑定（`src/control/model-entry.ts:52-61`）。
- **能力协商先例只属于启动 / 执行面**：`planSummonStart` 读宿主 `SubagentProvider.capabilities` 的 `agentOptions / depthLimit`：缺 `agentOptions` 降级为警告（子 Agent 继承父路由），缺 `depthLimit` 但配置了上限则抛错拒绝（`src/control/summon.ts:21-120`；`src/dsh/host/summon.ts:118-133,399`）。这支持「显式能力位、可选可降级、硬约束不静默丢失」的仓内立场，但**没有任何配置管理能力位**。
- **键值缓存 / 持久化缓存不存在**：
  - 仓内只有内存态缓存：agentRegistry / aliasRegistry 的每项目根 lazy memo（Promise 共享、失败不缓存、无 watcher、`invalidate` / Provider 变更清空；`src/catalog/lazy-load.ts:37-61`；`src/catalog/discovery.ts:267-274`；`src/catalog/alias-registry.ts:180-209`）；read token revision 计数（`src/control/read-token.ts:11-25`）；运行时台账 / 观测（`src/control/failures.ts:164-166`）；`liveAgents` 与 `summonHealth` 的进程内表（`src/dsh/host/summon.ts:247-255`）；客户端草稿 / 焦点在内存（页面状态）。
  - `src/` 未发现 `ctx.storage` / `storageDomain` / 持久化 KV 的使用（仅「浏览器 sessionStorage」之类无关引用）；没有跨重启的 atelier 资源缓存或键值仓库。
  - 宿主的 `ctx.storage` / `ctx.storageDomain` 是可选 capability seam，不是 atelier 现有存储（§3.2 表；`docs/subsystems/storage.md:5-9`）。
- **「代管」与委派**：仓内无概念。宿主「provider-managed」只在 subagent 深度上限语义出现（`src/control/summon.ts:102-106`；「resolveMaxDepth」，宿主文档），不是配置代管。管理器对资源的所有权 / 委派必须新建。

### 3.5 写面、失效与回读协议现状

**控制面路由与读取令牌**

- 10 条 exact 路由（3 条 GET 只读 + 7 条 POST）：`state / compose / chain / plan / commit / registry / invalidate / prompt-preview / registry-view / prompt-lineage`（`src/dsh/host/wire.ts:97-108`）；RPC 侧有同一组 10 个操作（`src/control/endpoint-operations.ts:103-155`），均为单结果调用，未在操作表中声明 `mode: 'stream'`（`src/dsh/host/endpoint.ts:87-125` 支持描述符的 stream 模式，但当前 ops 未使用）。变更路由需 JSON content-type 与 `x-dsh-agent-atelier: 1` marker；三条 GET 不需 marker（`src/dsh/host/wire.ts:28-34`）。
- 三条 GET 读面（state / registry-view / prompt-lineage）返回弱 ETag 风格读令牌 `W/"<revision>:<key>"`；revision 是进程内计数，不是内容哈希；read key 覆盖 scope、操作与查询形状（`src/control/read-token.ts:3-40`；`src/control/endpoint.ts:215-233,294-301`）。成功写由 endpoint 推进 revision；失败 / 拒绝不推进；`/invalidate` 调 `core.invalidate()` 并推进 revision（`src/control/endpoint.ts:256-279`）。
- 限制：`MAX_BODY_BYTES` 1 MiB、`MAX_EDITS` 200（注释明确文档编辑）、`MAX_TEXT_LENGTH` 512 KiB、`MAX_FIELD_VALUE_LENGTH` 64 KiB、`MAX_FIELD_ITEMS` 64、`MAX_AGENT_NAME_LENGTH` 128、`MAX_CWD_LENGTH` 4096（`src/dsh/host/limits.ts:7-22`；`src/control/endpoint.ts:36-37`）。

**文档编辑（Agent 定义）**

- 写入对象：`ComposedAgentDocument`（原始 frontmatter / body 块 + `baseText` + `framing`；`src/control/core.ts:271-278`；`src/control/compose.ts`）；编辑联合为 `setBlockText`（frontmatter / prose 原始文本）与 `setFrontmatterField`（9 个字段）（`src/control/types.ts:73-118`）。
- 计划：`planDocumentEdits` 纯函数，逐编辑校验并拒绝（`unknown-agent / unknown-block / invalid-field / unparseable-frontmatter / invalid-edit`）；净零编辑不产出条目；每文件一个 `WritePlanEntry { file, content, blockIds, baseText }`（`src/control/writes.ts:42-128`）。`/plan` 调用 `planDirtyEdits`（按 agent 分组、重读当前文档再计划；`src/control/core.ts:491-528`；`src/control/endpoint.ts:249-254`）。
- 提交：`/commit` 若存在任一计划拒绝，直接返回 `kind: 'plan-rejected'` 且不写（整集零写）；否则 `commit` 逐文件提交。`commitEntry` 先防御性重新解析，再读盘：文件消失 → `not-found`；磁盘既不等于 `baseText` 也不等于 `content` → `conflict`；否则 `atomicWriteFile`（目标目录临时文件独占创建 0600 → rename → 写后重读并逐字节比较；失败清理临时文件；返回逐文件行，不 throw）（`src/control/endpoint.ts:256-264`；`src/control/writes.ts:134-203`）。
- 失效 / 回读：endpoint 仅在报告有任一成功行时 `tokens.bump()`（`src/control/endpoint.ts:212,256-264`）；**文档提交不调用 `agentRegistry.invalidate()` 或 `aliasRegistry.invalidate()`**（`src/control/core.ts:284-286`；「`/invalidate` 才调 `deps.core.invalidate()`」，`src/control/endpoint.ts:274-279`）。客户端写后只重新 compose 当前文档（`setComposeAttempt`），不重读快照 / 不触发 registry 失效（`src/client/features/page.tsx:368-372`）。因此提交后 ① 当前文档从磁盘重读可更新；② registry 的 list / snapshot、目录摘要、链解析对 Agent 字段的读取仍可能停留在旧缓存，直到显式 `/invalidate` 或 Provider 变更 / 页面刷新 / 切空间（`src/client/features/page.tsx:410-418,479` 的刷新 / 切空间路径传 `invalidate: true`）。
- 失败反馈：逐行 `WriteResult` 经 `WriteReport`；HTTP 状态由 `statusForWriteReport` 决定（`conflict / read-only` → 409，`not-found` → 404，`invalid-content / invalid-edit / io-error` → 500，全成功 → 200）；客户端把失败报告折成错误 / 行（`src/control/client-errors.ts:68-109`）。

**Registry 编辑（模型 / 别名 / 可用性 / 提示词）**

- 写入对象：单层 `registry.yaml` 文件；7 种编辑：`setAvailable`、`setSysPrompt`、`remapAlias`、`deleteAlias`、`deleteModel`、`addAlias`、`addModel`（`src/control/types.ts:184-269`）。
- 落点：`setAvailable / setSysPrompt / deleteModel` 通过 aliasRegistry 查生效条目，经 `modelLandingOf` 决定可写文件；内置 / 合成 / 无 path 只读并返回 `read-only`。`remapAlias / deleteAlias` 查生效别名（内置只读）。`addAlias / addModel` 显式给 `source: AliasRegistryLayerSource`，按 `aliasRegistryLayers` 找对应层文件；无项目根时 `project-dsh` 不可用返回 `invalid-edit`（layerUnavailable）（`src/control/registry-edit.ts:112-175`；`src/catalog/alias-registry.ts:85-96`）。
- 写流程：读当前文件原文 → `readRegistryLayer` 整层校验，坏层拒绝（`invalid-content`）→ 行级 splice（保留注释 / 未知行 / 未知字段；写前校验 name 合法与保留名、addAlias 目标存在、addModel 重名等）→ 再用 `readRegistryLayer` 校验结果（无效则拒绝且不写）→ `atomicWriteFile` → 成功才 `context.aliasRegistry.invalidate()` → 返回单行报告（`src/control/registry-edit.ts:43-75,197-217,242-335`）。
- 缺失的基线 / 计划 / 并发保护：没有纯 plan、没有调用方提供的 base / revision、没有写前读集摘要比对、没有进程内单一写临界区；读 - 改 - 写之间其他进程可改盘；单笔本身经原子 rename 落盘，但**不提供冲突码 `conflict`**（registry 写只产生 `invalid-content / invalid-edit / io-error / not-found / read-only`；对比文档提交才有 base 比较）。客户端一批 registry 编辑笔串行发送，任一行失败继续后续编辑（不整批拒绝），有成功行才做一次回读（`src/client/ui-core/registry-writes.ts:62-131`；`src/client/chunks/registry/model-links.tsx:792-806`）。
- 失效 / 回读：成功写后 endpoint 若报告含成功行则 `tokens.bump()`（`src/control/endpoint.ts:266-272`）；`applyRegistryEdit` 只失效 `aliasRegistry`，不失效 `agentRegistry`（合理，因 registry 不改变 Agent 文档；`src/control/registry-edit.ts:72-74`）；客户端不调 `/invalidate`，只做一次快照回读（`GET /state`，`invalidate:false` 分支）；若回读失败，报告保留为「写成功 + 回读失败」，不把失败写成未写；草稿只在回读成功且变更行数 > 0 时清除（`src/client/ui-core/registry-writes.ts:1-13,115-131`；`src/client/features/page.tsx:410-418,450-458`；`src/client/chunks/registry/prompt-model.ts:171-179`）。

**读面投影与派生状态（非持久化资源）**

- `Snapshot` 从同代 agents / 合并模型 + 别名 / 层投影 / 层诊断 / assemblies 构造；`RegistryView` 从同代输入 + 一次注入观测构造；`PromptLineage` 从同代 registry 输入构造，不读观测 / 不跑装配；均为纯计算、无缓存、不写盘的 DTO（`src/control/core.ts:242-269,316-339`；`src/control/registry-view.ts:1-8,221-285`；`src/control/prompt-lineage.ts:1-7,137-145`）。目录 pre-step 消息、assembly plan、catalog 摘要、prompt preview 也是派生视图；目录消息由 pre-step 监听器生成并带 digest 去重，不进入 atelier 存储（`src/dsh/host/catalog.ts:149-173,233-275`）。
- 读取缓存生命周期：agentRegistry / aliasRegistry 首次按具体项目根加载并缓存 Promise，之后同根共享，无 watcher；`invalidate()` 清空全部；Provider 的注册 / 卸载 / `ProviderControl.invalidate()` 触发 Provider 变更通知，进而使 agentRegistry 清空缓存（discovery 的 `providers.onChange`）；aliasRegistry 本身没有 Provider 变更订阅，仅靠自身 `invalidate()` 或下次调用方触发（`src/catalog/lazy-load.ts:37-61`；`src/catalog/discovery.ts:267-289`；`src/catalog/alias-registry.ts:180-209`；`src/providers/registry.ts:22-64`）。
- 读令牌：见上；另外 `invalidate` 路由同时调 `core.invalidate()`（清两个 registry 缓存）并 bump 读令牌；客户端刷新 / 切空间时先 `/invalidate` 再读快照（`src/control/endpoint.ts:274-279`；`src/client/features/page.tsx:410-418`）。

### 3.6 现状派生 / 引用关系（便于避免把派生对象当资源）

- Agent `modelOrder` 引用别名名（或内置 `dsh-default`），legacy `model` 是 raw `{provider, model}` 对；链解析在 alias 与 raw 候选合并的同一管道中按 `available`、allowlist、effort 支持性筛选，首个幸存者胜，耗尽为硬错误（`src/contract/types.ts:420-442`；`src/resolve/model-chain.ts:198-244,350-395`）。
- 别名 `targets` 引用模型条目名；别名自身只是指针，不携带 provider / model / 提示词（`src/contract/types.ts:203-215`；`GLOSSARY.md:117-120`）。
- `requiredTools` / `skills` 是 Agent 文档对宿主 tools / skills 的引用；目录 pre-step 只在宿主服务可读时核对存在性，不可读时标记 `incomplete`，不阻断（`src/dsh/host/catalog.ts:302-352`）。
- `RegistryView.groups` 的 `GroupFacts` 与 `PromptLineageView` 的 `group / effectiveDisabledBy / sysPrompt` 是读面事实，不是额外存储（`src/control/registry-relation.ts:63-70,252-313`；`src/control/prompt-lineage.ts:87-134`）。
- 组复选框 / 选择态在客户端与管理端均不存在；现有唯一组相关 UI 是只读成员 / 触发器 / 可用性展示与单条 `setAvailable` 开关（参照 #229 冻结快照；当前代码以 `registry-relation.ts:63-70` 与 `registry-view.ts:221-229` 为准）。

## 4. 逐问题回答（推荐、选项与被否决项）

以下为对票面研究问题的回答；「推荐」仅指盘点 / 读法上的建议与供裁决的输入，不是已裁决契约。

### 4.1 哪些资源可配置，其身份 / 作用域 / 层 / 存储 / 读写方是什么？

- **回答**：见 §3.1 与 §3.2 表。按当前代码可分成四类：
  1. **文件文档资源**：Agent 定义（5 个发现根，文件路径为唯一真相源）与部署行配置（宿主 profile patch，atelier 不写）。
  2. **registry 文件资源**：`registry.yaml` 的模型条目、别名，以及模型条目上的字段（`sysPrompt`、`available`、`modelGroup`、`effort`）；两层文件、首层同名胜、整层读坏即丢。
  3. **派生 / 只读资源**：组键 / 组可用性折叠、内置 `dsh-default`、关系投影与提示词继承投影；没有独立存储或写面。
  4. **运行时观测**：内存失败台账 / `healthObservation`，易失、只读、与配置轴解耦。
- **推荐记法**：在后续裁决里统一用「资源类型 + 身份键 + 作用域 / 层 + 存储」描述；不要把字段（`sysPrompt`、`available`、`modelGroup`）说成独立存储资源，除非裁决显式拆分；不要把派生读面（`RegistryView` / `PromptLineageView`）当成资源。
- **被否决做法**：把 `registry.yaml` 的单文件 / 单层视为全局唯一资源键（忽略层优先级与坏层整丢）；把组键 `modelGroupOf` 当成独立资源键存储（当前无此存储）。

### 4.2 「系统提示词绑定 Harness 资源」到底对应什么？与模型 API 提供方如何区分？

- **回答**：§3.3 已逐项核对。当前没有「系统提示词资源」或「Harness 资源」注册表 / 键 / 拥有者绑定。可对应到：
  - 仓内 per-model `sysPrompt`：模型条目的可选字段，装配时生成 `atelier:model-sys` 行；运行期经 assembly sink 注册为活动 Agent scope 的 `PromptSection`。
  - 宿主 `ctx.systemPrompt`：scope 级内存提示词注册表（section / context / variable / tools），配套 profile 配置行 `@deepseek-ai/dsh-system-prompt`（persistent 的 persona 配置），已提交提示词进入 session log 的 `system-prompt` 消息源。
  - DSH 其他「resource」用法（client resources / API gateway resources / MCP resources）与系统提示词无直接关系，不能拿来充当「Harness 资源」注册表。
- **与模型 API 提供方区分**：模型 API 提供方 = LLM adapter route 字符串（`ModelRoute.provider`、`ctx.llm.registerAdapter`、默认模型对配置）；它只决定模型调用走哪个 adapter，**不**拥有系统提示词或任何配置资源。仓内来源 Provider（AgentSourceProvider）也只是读 Agent 文件的发现适配器。管理提供方是第三个概念，当前没有代码表示。
- **推荐（给 #232 / #237 的输入）**：
  - 将「系统提示词资源绑定 Harness 资源」作为**待裁决的新设计**处理；不要把宿主 `ctx.systemPrompt` 注册面或 atelier `sysPrompt` 直接等同于可管理资源。若要以系统提示词作为首个 / 通用性验算资源，先定义资源身份（键）、层 / 作用域、存储位置（继续驻留模型条目字段还是独立资源文件 / 宿主存储）、拥有者 / 绑定字段；若继续绑定模型条目，需要裁决模型条目的管理层与「独立系统提示词资源」的关系。
  - 保留「与模型 API 提供方无关」为现状事实，并在术语表中与模型路由字段 `provider`、来源 Provider 显式区分。
- **被否决选项**：
  - 把「系统提示词绑定 Harness 资源」写成现状事实（无对应实现 / 键 / 存储）。
  - 把 `sysPrompt` 直接当作独立系统提示词资源（它当前是模型条目字段，随模型条目层 / 可见性 / 只读规则）。
  - 把 `ctx.systemPrompt` 的 scoped section 注册当作可持久化 / 可委派管理的资源（它没有资源键 / 拥有者绑定，生命周期是 Cordis effect，临时 / 进程内）。
  - 把模型路由 `provider` 或 `AgentSourceProvider` 当作管理提供方。

### 4.3 每类资源当前谁读、谁写、谁拥有；是否已有管理方声明 / 默认管理方 / 键值缓存 / 代管？

- **回答**：§3.4 已列。总结：
  - **无管理方声明、无默认管理方映射、无键值缓存 / 代管、无 unlink**。仓内只有发现源 Provider（只读，注册 / 列表 / 通知）与组件服务（assembly / control）。
  - **读写 / 拥有**：
    - Agent 定义：发现源 Provider 读（rank 最高者胜，`providerId` 标注来源）；control 经文档计划 / 提交写；文件系统 / 用户（bundled 随包）拥有；Provider 无写。
    - 模型 / 别名 / 可用性 / `sysPrompt`：aliasRegistry 读；control 的 `applyRegistryEdit` 写；层文件拥有；内置 / 合成只读；没有外部 Provider 写。
    - 组：由 snapshot 派生，无写路径；模型条目字段拥有。
    - 健康：宿主 summon 行写内存台账，control 读投影；不是配置资源。
    - 宿主：profile / preset / systemPrompt / skills / tools / LLM / subagent / storage 各自有子系统注册或配置拥有者；无通用管理方。
  - **缓存**：内存 memo（按项目根）与运行时 Map；无持久化 KV；atelier 未使用宿主 storage。
- **推荐（给 #232 默认管理方映射的事实输入）**：
  - 按「Provider 是否注册并显式声明可管理该资源配置」判定；**读取权限 / 来源适配器身份不能当作管理声明**。
  - 以现状盘点，**没有任何外部 Provider 对模型 / 别名 / 组 / 可用性 / 提示词声明管理能力**，因此若 #232 采纳「未注册 / 未声明 → 内置通用管理方承接」，这些资源当前应落到内置通用管理方（包括 Agent 定义：现有 AgentSourceProvider 只读且无能力位，除非 #232 为它新增管理声明，否则也落通用管理方）。如果 #232 决定 Agent 默认管理方是「读 Agent 定义文件的 Provider」，那是对 AgentSourceProvider 的能力扩展 / 新角色，不是现状。
  - 系统提示词资源目前没有身份；在定义前不能分配默认管理方；若把现有 `sysPrompt` 视为附属模型条目的字段，则其管理方随模型条目 / registry 文件；若拆成独立资源，需要同时决定存储与默认管理方。
  - 健康台账不建议套管理归属（它是运行时观测，非持久配置）；若未来要纳入，需单独定义「观测资源」及其范围。
- **被否决选项**：
  - 用「谁当前能读 / 写这个文件」反推管理方（Provider 只读事实会被误当能力）。
  - 在 Provider 不可用 / 移除时自动回退本地副本并双写（拆分真相；前序 #229 §4.2 已指出；当前也无任何实现可复用）。
  - 把宿主子系统的 provider 注册（skills / subagent / LLM / systemPrompt section）当成已有的「资源管理 Provider 协议」。
  - 把 `ctx.storageDomain` 当成现成的通用资源 KV：它是静态声明的 domain、单写链、无按资源键寻址，且可选 / 未在 atelier 使用。

### 4.4 现有写面与写后失效 / 回读协议是什么？哪些缺口影响管理归属原语？

- **回答**：§3.5 已列两套协议。关键事实：
  - 文档：有纯 plan + 计划拒绝零写 + 单文件原子写 + 写前 base 比较（仅 commit 时比较 disk 与 base/content）+ 写后回读核字节；但提交后**不失效 registry 缓存**、不作为整集与 registry 写同批；写失败 / 拒绝为数据行。
  - registry：单笔即时读 - 校验 - splice - 校验 - 原子写 - 成功失效 aliasRegistry；无 plan / base / 并发令牌 / 冲突码；无进程内单一写临界区；一批编辑不整批拒绝；只失效别名注册表。
  - 读面：弱 revision 令牌由 endpoint 在成功写 / invalidate 后推进；客户端写后只回读一次快照；registry 写后客户端不调 `/invalidate`；文档写后不刷新快照。
  - 写回失败保持「写成功 + 回读失败」事实；进行中的草稿保护 / 清除规则依客户端实现（提示词草稿保留到回读成功）。
- **缺口清单（影响 #232 管理归属原语 / 后续写面）**：
  1. 没有 Provider 写路由 / 统一报告协议：外部 Provider 如何写、如何报告失败 / 未知、如何与 `WriteReport` / 状态映射对接都未定义。
  2. 没有「管理归属」存储 / 读面：资源 ↔ Provider 绑定、unlinked 状态、默认管理方读面不存在。
  3. 没有能力声明 / 协商：仓内无配置管理能力位；宿主只有子系统能力先例。
  4. 文档写后缓存一致性：提交成功后 registry 缓存 / 快照仍旧，需要显式 `invalidate` 或后续读路径重读；管理归属若依赖「写后立即按新归属路由读」，必须有失效协议。
  5. registry 编辑缺 base / 并发 / 计划：若未来管理 Provider 与 atelier 同写同一文件或 Provider 代管组态，现状无法检测外部改动 / 冲突（文档侧有 base，registry 侧没有）。
  6. 成员关系写面缺失：`addModel` 无 `modelGroup`，无 `setModelGroup`，不能改已有条目组归属；unlink 若需移出组无现成编辑。
  7. 无组态 / 选择资源：组键派生、无存储、无读面字段；无法从现有资源管理语义复用。
  8. 无独立系统提示词资源 / 键；若管理协议拿系统提示词验证，先要定义它。
  9. 无持久化通用 KV / 缓存失效接缝在 atelier 内；宿主 storage 可选且受结构与单写链限制。
  10. 健康台账不可写 / 不持久 / 以路由键为身份；不能假定它能作为资源元数据或管理状态载体。
- **推荐（给 #232 / #234）**：把上述缺口写成管理原语验收边界（能力显式、绑定独立、失败无本地回落、写后统一失效 + 回读、单写序列、无通用幂等键等）；但最终裁决仍归 #232 / #234。

### 4.5 宿主是否有可直接复用的资源注册 / 能力协商 / KV 接缝？

- **回答**：有若干**类似但非同一**的接缝（§3.2 / §6）：
  - Provider 注册面各有形状：subagent provider 带显式能力位 + effect-scoped + 生命周期事件；skills provider 带 control（signal / invalidate）+ 分层 + 变更事件；LLM adapter 带 route 注册 + 原子 `replace` + 配置目录 + 事件；systemPrompt 是 scoped 注册表而非 provider 对象；tools 是 scope 注册 + restrict；presets 是 plugin row 声明 + 修订注册表；storage 是 domain 声明 + 后端路由。
  - 没有任何一个声明「可管理某配置资源」或持久化「资源 ↔ Provider 绑定」；没有资源注册表；没有通用键值缓存 / 默认管理方。
  - `ctx.storageDomain` 可提供持久化 KV 能力（若部署开启后端），但 domain 由包静态声明、一次只开一个、单写链由调用者使用、事件仅进程内、无资源级键空间；atelier 当前未接入，且其层 / 文件 / cwd 边界与宿主 domain 不直接对应。
- **推荐（给 #237 的输入）**：把「宿主 Provider 注册 / 能力协商」与「资源身份 / 绑定 / 存储」分开研究；优先确认是否新增 atelier 自己的资源管理 Provider 注册面（plain object 服务先例）与绑定存储，而不是把现有 subsystem provider 强改成管理器；若复用宿主 storage，需验证 resource 键空间、层 / cwd、并发单写链、跨进程事件与失败语义。
- **被否决选项**：
  - 把 `ctx.systemPrompt` 的注册面当作资源管理 Provider 接口（它只接受提示词节，不是任意配置资源）。
  - 把 `SubagentProvider.capabilities` 直接当成「资源管理能力位」的完整答案（它只覆盖启动选项）。
  - 把宿主 storage domain 当成现成的通用管理方缓存（无任意键、可选、静态 spec、未使用）。

## 5. 对阻塞裁决票的输入

### 5.1 对 [裁决 #232：资源无关的管理归属原语与默认管理方](https://github.com/Golandro/dsh-agent-atelier/issues/232)（本票直接阻塞）

- **事实底线**：
  - 仓内无管理方 Provider 协议、无默认管理方、无资源 ↔ Provider 绑定、无 unlink / 代管实现；唯一 Provider 面 `AgentSourceProvider` 是只读发现源（§3.4）。
  - 宿主无通用资源注册表 / 管理能力声明 / 绑定存储；有 subsystem 专有能力位与 effect-scoped 注册先例（§3.2、§6），但没有「管理配置」协议。
  - 系统提示词资源不存在；「绑定 Harness 资源」是设计前提，不是现状；模型路由 `provider`、来源 Provider、管理 Provider 必须三词分明（§3.3）。
  - 现状默认映射（按「未注册 / 未声明 → 内置通用管理方」规则的事实输入）：

| 资源 | 当前可识别的「提供方 / 拥有者」 | 是否声明了配置管理能力 | 若按回落规则的当前归属 |
| --- | --- | --- | --- |
| Agent 定义 | 发现源 Provider（rank 胜者；`providerId`）；文件系统 / bundled 拥有 | 否（只读 listEntries / readDocument） | 通用管理方（除非 #232 给 AgentSourceProvider 新增管理角色） |
| 模型声明 / `sysPrompt` / `available` | 层文件；control 的 RegistryEdit | 否（无外部 Provider） | 通用管理方（需先决定存储是否仍为 registry.yaml 层文件） |
| 模型组 / 组态 / 选择 | 无独立资源；组键派生；当前无存储 | 无资源 | 新资源；按定义后归属裁决 |
| 别名 | 层文件；control 的 RegistryEdit | 否 | 通用管理方 |
| 健康观测 | 宿主 summon 行内存台账；只读观测 | 不适用（非持久配置） | 建议不纳入资源管理；若纳入需单独定义 |
| 系统提示词 | 仓内 `sysPrompt` 属模型条目；宿主 `ctx.systemPrompt` 注册属插件 scope / 配置行 | 无独立资源 | 先定义资源；当前无可分配的管理方 |
| 宿主资源（preset / skills / tools / LLM / subagent / config） | 各子系统拥有 | 无通用管理声明 | 宿主子系统自己拥有；atelier 除非注册管理协议否则不接管 |

  - **协议输入**：显式能力位 / 声明优于方法探测；绑定持久化与状态存储分离；已有绑定但 Provider 不可用 / 拒绝 / 移除时必须进入 unlinked / 拒绝而不写本地副本；Provider 变更 / 移除需要可观察信号——宿主只有子系统级事件（`subagent/provider-added / removed`、`skills/change`、`llm/adapters-updated`、`system-prompt/change` 等），没有通用「资源 Provider 变化」事件；需要新建；默认管理方回落只能在没有既有绑定时发生（前序 #229 §4.2 推荐，本稿事实支持「无现成替代」）。
  - **存储输入**：atelier 侧目前只有层文件与内存 memo；宿主 storage 是可选 capability seam、domain 静态声明；#232 必须决定内置通用管理方的 KV + 持久化落点（宿主 storage 还是 atelier 自身文件 / 层），并与 #237 对齐。
- **本票未决 / 需 #232 裁决**：管理方身份与注册面、能力位集合、绑定持久化的层 / 字段、默认管理方映射（尤其 Agent 与系统提示词）、断联状态与观察、失败 / 未知语义、是否清理 / 诊断规则、与现有读写面（registry / 文档）的接入方式。

### 5.2 对 [裁决 #231：组态存储形状、默认与选择语义](https://github.com/Golandro/dsh-agent-atelier/issues/231)（G1）

- 现状无组对象 / 组态字段 / 组选择态；组仅由 `modelGroupOf = modelGroup ?? modelName` 在合并快照上派生，组可用性由 `foldModelGroups` 折叠（§3.1）。
- 组键可能来自不受 `KEY_NAME_RE` 约束的 YAML 标量；若组态作为 `registry.yaml` 顶层或独立 YAML 键写入，需要裁决是否拒绝 / 编码 / 换列表形状（`registry-file.ts:263-264,142-143`；`yaml/lines.ts:14-20`）。
- 现有编辑联合无 `modelGroup` 写面：`addModel` 只写 provider/model/sysPrompt/available，无 `effort` / `modelGroup`；无 `setModelGroup`；被覆盖层声明无按层编辑入口（§3.1 模型声明 / §2 复核）。若组态或成员变更需要经 API 实现，必须补齐编辑种类或明确只做独立组态文件（不能通过现有 API 让新 entry 入组）。
- 现状层规则：`registry.yaml` 首层同名胜、整层校验；组态若独立文件 / 新资源，需另定层合并与缺省；若扩展现有文件，任何未知顶层 key 会让旧读器整层丢弃（`registry-file.ts:142-143,152-192`）。#231 的「首层声明整组胜出 / 不逐 entry 合并」可沿用该层纪律，但属裁决。
- `available` 与组折叠只证明可用性轴，不是选择轴；有效成员 / 激活条目 / new-entry 语义在当前代码完全不存在，需 #231 定义。

### 5.3 对 #233 / #234 / #235 / #237

- **#233（unlink / 成员关系）**：现状无 unlink 概念；若定义为改写组态选择，现有写面必须新增（组态存储）；若定义为移出 group，现有 9 类编辑无 `modelGroup` 写路径，需新增编辑种类或跨资源配置规则；单条成员关系只存在于层文件文本，无成员变更历史 / 清理 API。模型删除不会清理别名 / 组态（若未来有）；别名 / 组引用可留下悬空，需裁决清理 / 诊断。
- **#234（写面 / ALL / 流式）**：现状 control 都是单次响应，10 个 RPC 操作无 `mode: 'stream'`（`endpoint-operations.ts:103-155`）；REST 无 SSE/NDJSON 分发，写后只 bump 读令牌并单次回读；文档有 plan / base，registry 无 plan / base / 冲突码；无通用幂等键。未来写面必须决定是否补齐这些纪律，以及如何与现有 `WriteReport` / `statusForWriteReport` / 读令牌协议接合。
- **#235（读面 / DTO）**：当前 `RegistryView.groups` 只有 `name / available / members / triggers / opaque`；`PromptLineageView.models` 有 `sysPrompt / group / effectiveDisabledBy / listed` 等但无选择 / 管理字段；读令牌是弱 revision（非内容哈希）；组事实完整、不随查询过滤截断；健康只在观测就绪时装饰；无 `management` / `unlinked` 字段。读面追加选择 / 绑定事实需与 #238 协同并保持同代输入与令牌语义。
- **#237（宿主事实）**：见 §6 清单；本票已核实的宿主事实与未决宿主问题均列在其中。

## 6. 宿主事实清单（交 #237 深挖）

以下按 #237 的问题域列事实与待查项；引用均指向当前 vendor pin 的 docs / packages 源。

### 6.1 Provider 注册面

- [x] **Subagent provider**：`ctx.subagents.registerProvider(provider)`；注册是 effect-scoped 且 HMR 安全；移除 provider 阻止新启动但不撤销已返回运行；事件 `subagent/provider-added` / `subagent/provider-removed`；provider 形状有 `name`、`capabilities: SubagentCapabilities`、`inheritsParentContext`、可选 `agentRouteDefaults`、可选 `continuable: true`、`start`（`packages/subagent/subagent/src/index.ts:600-618`；`packages/subagent/subagent/src/types.ts:140-147,294-322`；`docs/subsystems/subagent.md:333-381,642-650,708-718`）。
- [x] **Skills provider**：`ctx.skills.registerProvider(create(control) => SkillProvider)`；同步在插件 apply 中注册进调用 context 所在层（host global 或 preset scope）；provider 有 `name / list / get`，control 有 `signal / invalidate`；注册 / 卸载 / 变更触发 `skills/change`（无 payload diff）；无写方法（读候选 / 读完整 body）（`packages/skill/skill/src/index.ts:268-302,411`；`docs/subsystems/skills.md:9-15,294,368-384`）。
- [x] **Tools registry**：`ctx.tools.register(definition)` 返回 disposer；`include` 另一个 registry；`restrict({ allow, deny })` 限制继承工具；scope 路由与遮蔽；注册 / 选择变更触发 `tools/change`；工具 `guidance` 以同 effect 注册为 prompt section（`packages/core/tools/src/index.ts:168,273`；`docs/subsystems/tools.md:153-172,256-303,835-950`）。
- [x] **System prompt providers / 注册面**：不是集中的 provider 对象；契约是 `ctx.systemPrompt.section(PromptSection)`、`context(PromptContext)`、`variable(name, provider)`、`tools(provider)`、`assemble(context)`；`PromptSection` 字段 `name / order / text / interpolate? / complete? / replacement? / retirement?`；作用域遮蔽 + 同 scope 最新 live 注册胜；Cordis teardown 移除；`system-prompt/assemble` waterfall 与 `system-prompt/change` 事件（`packages/core/system-prompt/src/index.ts:66-101,316-332,550,595,627,643,696`；`docs/subsystems/system-prompt.md:46-48,134-219,230-269`；`packages/core/system-prompt/README.md:28,64-82`）。
- [x] **LLM adapter**：`ctx.llm.registerAdapter(providers, adapter)` 返回 `AdapterRegistrationHandle`（disposer + `replace(providers)` 原子换路由）；`registerConfigurableProviders(entries)` 声明配置可启用但休眠的 provider；`registerModelDiscovery` 提供端点模型探测；事件 `llm/adapters-updated` / `llm/models-updated`（`packages/llm/llm/src/index.ts:291-308,383,477`；`docs/subsystems/llm-streaming.md:438-481,887,1057-1125,1258-1276`）。LLM provider route 与模型 `provider` 字段同域，但**不是**管理配置 Provider。
- [x] **Agent default model / model selection**：`@deepseek-ai/dsh-agent-default-model` 行 config `provider / model / reasoningEffort` 均为 Volatile，服务提供 `currentSelection()`；atelier 读它作为内置 `dsh-default`；`subagentModelSelection.allowedRoutes()` 提供路由 allowlist；`ctx.modelController` 管理全局默认模型与 catalog（`docs/config-catalog.md:58-76`；`packages/core/agent-default-model/src/index.ts:25-31`；`docs/subsystems/settings.md:31-53`；`src/dsh/host/core.ts:111-129,156-207,233-241`）。
- [x] **Agent presets**：不是扫描文件系统；preset 定义是普通 plugin row（`@deepseek-ai/dsh-agent-preset` config），由 bundle patch / profile patch 声明；注册表只读声明、运行时保留修订，Session log 记录选择；默认值 `default` 与用户选择 `selectedDefault` 在配置行（`packages/preset/agent-preset-registry/README.md:46-48,60`；`docs/config-catalog.md:143-173`；`packages/preset/agent-preset-registry/src/index.ts:56-57,123,404-414`）。
- [ ] **待查 / 未发现**：任何 generalized `registerResourceProvider` / `capability: manageConfig` / 资源注册表 / 资源键服务；任何「Provider 声明可管理某资源配置」的接口。仅找到各子系统自己的注册 API。

### 6.2 能力声明 / 协商方式

- [x] 显式能力位先例：`SubagentCapabilities { agentOptions, agentPreset, outputSchema, depthLimit }`，由管理器在准备 / 启动前检查请求选项；`continuable` 是独立声明而非方法探测；atelier 自己消费 `agentOptions / depthLimit` 并做可选降级 / 硬约束拒绝（§6.1；`src/control/summon.ts:21-120`）。
- [x] 生命周期声明先例：`SkillProviderControl` 提供 signal / invalidate，注册绑定精确 registration；LLM adapter 注册返回 disposer + 原子 `replace`；Cordis effect 卸载清理所有注册；配置改动会热替换插件并清掉旧注册（`docs/user/develop/basic/config.md:100`）。
- [x] Provider 必须显式声明 / 被显式校验而不是只靠方法存在：subagent 无 `start` 且无 `continuable` 会在注册前被拒（UNSUPPORTED_CAPABILITY）；atelier 的 `isAgentProviders` / `optionalAssembly` / `optionalSelectionPolicy` 也做结构校验，但那些是消费端形状检查，不是资源管理能力协商。
- [ ] **待查 / 未发现**：资源 / 配置管理能力位的通用位置（服务对象？Provider 对象属性？配置表单？），以及能力变更与绑定失效如何联动。

### 6.3 资源身份与绑定

- [x] 宿主没有通用「Harness 资源」键 / 注册表；各子系统身份局部：preset id、skill name、tool name、prompt section name + scope、LLM provider route、subagent provider name、storage domain name、session id。
- [x] 唯一的跨重启绑定先例是 Session → preset id 记录在 session log（`agent-preset/selected`），恢复时按当前定义解析，缺定义则拒绝（`packages/preset/agent-preset-registry/README.md:60`；`packages/preset/agent-preset-registry/src/index.ts:78,404-414`）——这是**会话绑定**，不是资源 ↔ Provider 配置管理绑定。
- [x] Provider 变化 / 移除可观察面只到子系统：`subagent/provider-added / removed`、`skills/change`、`llm/adapters-updated / models-updated`、`system-prompt/change`、`tools/change`；没有「资源管理 Provider 变化 / 解除绑定」事件。
- [x] 系统提示词归属：节由注册它的插件 / scope 拥有，Cordis teardown 移除；配置行由 profile / settings 拥有；已提交节状态进 session log；插件可通过同名节遮蔽 / 替换 / complete 模式影响某 scope 的 prompt，但这是**提示词贡献**而非配置资源管理（§3.3）。
- [ ] **待查**：若 #232 定义系统提示词资源，宿主侧是否有可绑定的资源身份（如 session 级 prompt 配置、profile 级 prompt 资源）；当前核对结果是没有统一注册表，需 #237 进一步确认是否要新建宿主服务还是留在 atelier 文件层。

### 6.4 键值缓存 / 持久化接缝（是否适合内置通用管理方）

- [x] `ctx.storage`（可选 capability seam）→ backends `json` / `sqlite`；`ctx.storageDomain` 打开静态声明的 `DomainSpec`，有版本 / 兼容版本、表 / 全局槽、`single / per-record` 布局、zod 校验、`unknown-state` 隔离、每 domain 单写链（写先持久化再改内存再 emit `domain/changed`）、后端写失败不发布变更、事件仅进程内、跨进程推送是已记录限制（`docs/subsystems/storage.md:5,47,95,139-170,208-255`；`packages/storage/storage-domain/src/spec.ts:35-62,107`）。
- [x] domain 是包级静态声明（`defineDomain`），一个 domain 一次只能 open 一次，调用者拥有 handle / 负责 close；无「按资源任意键」的开放命名空间；记录键约束 / 表名约束存在。
- [x] atelier 当前未挂载 / 使用 `ctx.storage` 或 `ctx.storageDomain`；其资源模型是 cwd 软边界 + 层文件 + 原子写回读，不映射到单一 domain。
- [ ] **待查 / 需 #237 裁决**：
  - 内置通用管理方应该是 atelier 自有的层文件 / KV（和现有写面同边界）还是宿主 domain / 服务？
  - 若用宿主 storage：如何表达资源类型 / 作用域 / 层 / cwd（单 domain 多表？多 domain？）？资源 ↔ Provider 绑定的持久化放哪？Provider 被移除 / 变更后的 unlinked 如何被观察与清理？单写链与 atelier 文件写临界区如何协调？版本与迁移策略？
  - 宿主是否应该提供通用的资源管理 Provider 注册 / 资源绑定服务（当前没有）；还是仅在 atelier 内部扩展 plain-object 服务？#237 需给出宿主最小落点建议。

### 6.5 系统提示词所有 / 管理边界与模型 API 提供方

- [x] 宿主系统提示词归 `ctx.systemPrompt` 服务与注册插件 / scope；部署配置归 `@deepseek-ai/dsh-system-prompt` profile 行；persist 的只是 session log 中已接受 prompt 消息（`system-prompt` source 与节状态）。插件可以贡献 / 遮蔽 / 替换（含 complete）节，Cordis 卸载即移除；但无「插件管理另一个插件所拥有的系统提示词资源」接口。
- [x] 模型 API 提供方 = `ctx.llm` 注册的 adapter route（`ModelRoute.provider` / `ModelDeclaration.provider`）；其默认模型对由 `@deepseek-ai/dsh-agent-default-model` 配置，allowlist 由 `subagentModelSelection` 提供；与 `ctx.systemPrompt` 的节注册 / 配置行无关（§3.3、§6.1）。
- [x] 宿主有 client resources（`dsh-resource://` 地址 + protocol provider）、API gateway resources（访问控制身份）、MCP resources（外部服务器资源）等「resource」用法；均不提供系统提示词配置资源管理（§3.3）。
- [ ] **待查**：#232 若坚持「系统提示词绑定 Harness 资源」，需要宿主侧先定义 / 注册该资源；#237 应回答宿主是否应新增此概念、与 preset / systemPrompt 配置行的关系，以及上述「resource」用法是否会造成命名冲突。

## 7. 未决问题（需要裁决 / 后续研究）

1. **「Harness 资源」的准确定义与系统提示词资源身份**：是宿主 `ctx.systemPrompt` 的 scoped section、独立持久资源，还是模型条目的 `sysPrompt` 字段的重新包装？若是独立资源，其键、层 / 作用域、存储位置与拥有者由哪张票定义（#232 / #237）？
2. **默认管理方映射**：Agent 定义的默认管理方是读文件的发现源 Provider（需扩展其管理能力 / 声明）、还是内置通用管理方？模型 / 别名 / `sysPrompt` / 可用性 / 组态 / 系统提示词各自默认归属？存量资源（已有 Provider 只读注册但未声明可管理）如何处理？
3. **管理方能力与注册面**：管理方身份是仓内 plain-object 服务还是宿主服务 / 插件？能力位集合（读 / 写 / 原子性 / 版本 / 流式 / 删除…）与绑定持久化层 / 字段？Provider 变更 / 移除 / 不可用如何被观察到并进入 unlinked？
4. **内置通用管理方实现落点**：KV + 持久化落在 atelier 文件 / 宿主 `ctx.storageDomain` / 其他？与现有层 / cwd / 只读 / 坏层语义如何对齐？「代管」是否就是唯一实现？
5. **系统提示词资源存储与注入**：若拆成独立资源，与 `sysPrompt` / 宿主 prompt section / 配置行 `personaPrefix/Suffix` 的关系？选择态是否进入后续装配（不在本图实现）？
6. **成员关系与组态写面**：`modelGroup` / `effort` 写入缺口（`addModel` 无这些字段、无 `setModelGroup`、被覆盖层不可编辑）由 #231 / #233 哪张票补？unlink 若要求移出组，是否新增编辑种类或独立组态文件？
7. **写面纪律补齐**：registry 侧是否需要 plan / base / 冲突码 / 单写临界区？文档提交后缓存 / 快照不自动刷新是否是管理原语必须修补的缺口？#232 / #234 需明确与既有 #177 / #226-#228 的衔接。
8. **健康观测范围**：是否纳入「资源」？其身份当前是路由对而非模型名；无持久化、无写 / reset 路由；若纳入管理归属，需定义为观测资源还是明确排除。
9. **宿主侧资源管理协议**：是否在宿主新增「可管理资源配置」的 Provider 能力 / 注册面，或由 atelier 自建并仅以宿主子系统 provider 为先例？#237 需给出最小落点与限制。
10. **命名与术语**：管理方 Provider、来源 Provider、LLM provider / route `provider` 三者在 GLOSSARY / 文档 / 接口中如何唯一定义；`Harness 资源` 是否作为正式术语引入。

## 8. 对阻塞裁决票的最小事实包（速查）

- 无管理协议 / 默认管理方 / 绑定 / KV / 代管 / unlink：§3.4、§5.1。
- `sysPrompt` 与宿主 prompt 的实际链路：§3.3；模型 API provider 区分：§3.3、§6.5。
- 资源表：§3.1（仓内）、§3.2（宿主）。
- 宿主 Provider 注册 / 能力 / 存储接缝与 #237 待查项：§6。
- 现行写面 / 失效 / 回读协议与缺口：§3.5、§4.4。
- 对 #231 / #233 / #234 / #235 的输入：§5.2、§5.3。
- 若只需结论：读 §0 与 §5.1。

## 9. LSP 使用记录与限制

- 本会话只调用一次 `lsp_symbols({ query: 'modelGroupOf' })`，直接返回错误 `no LSP server is configured for this file type — add an entry to the lsp-actions servers table, or register an LSP provider on ctx.lsp`（`ToolCallError [lsp_symbols]`）。按 `AGENTS.md`「LSP first, honest fallback」与 `.agents/rules/lsp-userguide.md`，本稿声明无 LSP 覆盖，全部符号定位与行号核验改用 `read` / `grep` 与源码原文；未使用 `lsp_diagnostics` / 补全 / 签名 / 内联提示（无符号索引，且本任务不改 TS/TSX，无诊断基线需求）。
- 未修改任何代码、测试、配置或 `.vendor` / `node_modules` 内容；只新增本 Markdown 并提交到 `research/configurable-resources-inventory` 分支。
- 行号核验时点：2026-12-25；本工作树基于 `1e32920`。宿主 DSH 事实以主工作区 `.vendor/deepseek-harness` 的 pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3` 为准（与参考快照 #229 同一 pin）；本工作树物化的是同一 pin 的硬链接农场。Markdown / ADR / GLOSSARY / GitHub issue / vendor 文档均直接 `read` / `grep` / `gh` 读取；前序快照用 `git show be091b9:docs/research/2026-12-24-model-prompt-group-selection.md` 读取。
- 提交前钩子会运行 `pnpm run check`；`docs/research/` 冻结快照不参与文档链接 / 锚点扫描（`docs/README.md:174-176,206`），因此本稿新增不在现行规范文档守卫范围内。
