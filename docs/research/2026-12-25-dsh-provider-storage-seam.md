# DSH 宿主 Provider 注册、能力协商与键值存储接缝：宿主事实与内置通用管理方的最小落点

日期：2026-12-25。状态：**调研稿（冻结快照，待裁决）**。本稿服务于 wayfinder 研究票 [#237](https://github.com/Golandro/dsh-agent-atelier/issues/237)，由 [Map: 资源管理归属原语与模型提示词组级选择写面](https://github.com/Golandro/dsh-agent-atelier/issues/230) 与研究 [#229](https://github.com/Golandro/dsh-agent-atelier/issues/229) 引出；只回答宿主 DSH 的 Provider 注册面、能力协商、effect-scoped 生命周期、资源身份与系统提示词归属、KV 缓存 / 持久化接缝、与模型 API Provider 的边界，以及内置通用管理方在宿主 / 仓内的最小落点与能力位建议。本稿不写实现，不替代 [#232](https://github.com/Golandro/dsh-agent-atelier/issues/232) 的裁决，也不替代 [#236](https://github.com/Golandro/dsh-agent-atelier/issues/236) 的可配置资源盘点。

事实来源：
- 本仓当前工作树（分支 `research/dsh-provider-storage-seam`，基于 `1e32920`）的 `src/`、`docs/`、`package.json`、`cordis.patch.yml`、`docs/agents/harness-facts.md`（按节选读）；行号按本工作树核验。
- 宿主 DSH：主工作区与当前工作树 `.vendor/deepseek-harness`，pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3`（`.vendor/deepseek-harness/.dsh-vendor-pin:1`）；宿主文档、README 与 `packages/` 源码均按该 checkout 核验。为通过文档锚点与依赖守卫，本工作树按 `docs/agents/harness-facts.md:58-77` 的硬链接农场档物化了同一 pin 的 `.vendor/deepseek-harness`（未入库、未修改 vendor 内容）。
- 前序研究 [#229](https://github.com/Golandro/dsh-agent-atelier/issues/229) 的冻结快照 `be091b9`（`research/model-prompt-group-selection:docs/research/2026-12-24-model-prompt-group-selection.md`）仅作前序结论引用；本稿对当前宿主源码重新取证，不沿用其未经复核的行号。
- GitHub issues `#237`、`#230`、`#229`、`#232`、`#233`、`#234`、`#235`、`#236`、`#238` 的正文（`gh issue view` 读取；当时均无评论）。
- LSP：本会话 `lsp_symbols({ query: 'SubagentProvider' })` 直接返回 `no LSP server is configured for this file type`；全部符号定位与行号核对回退到 `read` / `grep` 与源码原文，未使用 `lsp_diagnostics` / 补全 / 签名 / 内联提示（本任务只读、不改 TS/TSX，无诊断基线需要对比）。

## 0. 结论速览

1. **宿主没有跨资源的「配置管理 Provider」注册表或通用能力协商协议。** 宿主只有按能力面拆分的注册表：Subagent Provider、系统提示词 section / context / tools / variable、LLM adapter、skills Provider、web Provider、credentials Provider、Agent Preset、storage backend 与 storageDomain（`.vendor/deepseek-harness/docs/capability-seams.md:893-946`；各面源码见 §3.1）。未发现可让插件声明「我能管理某类资源配置」的宿主 API，也没有 `unlinked`、管理绑定、默认管理方、代管等概念；#232 的协议必须在 atelier 侧新建，不能直接从宿主某个注册表改名复用。
2. **各注册面的共同形状是「effect-scoped 注册 + 精确 disposer + 按名身份」**：多数注册在调用方 Cordis fiber / `ctx.effect` 上，随插件卸载回滚；重复名字通常拒绝（`SubagentProvider`、LLM adapter 路由、skills provider、web provider、storage backend），系统提示词的 section 例外——同名 section 允许在同一 scope 内多次注册，按「最近 scope 优先、同 scope 最新注册优先」解析（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-568,707-718`）。
3. **能力协商没有统一形式，宿主用的是三种面内先例**：显式布尔能力对象并在使用前校验（`SubagentCapabilities`，缺能力抛 `UNSUPPORTED_CAPABILITY`，`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:657-678`、`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:140-146`）；可选方法覆写 / 默认实现（`LlmAdapter` 只有 `stream` 抽象，其余方法带默认实现，`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285`）；运行时可用 / 可写查询（`web.available()` / `ready?()`，`.vendor/deepseek-harness/packages/web/web/src/types.ts:122-148`；credentials `describe().writable`，`.vendor/deepseek-harness/docs/subsystems/credentials.md:37-58`）。仓内既有的「可选能力可降级、硬约束不可静默丢失」原则见 `src/control/summon.ts:21-25,82-121` 与 `src/dsh/host/summon.ts:111-133`。
4. **资源身份按面各自为政，没有跨面资源键 / 资源注册表；也没有「资源 → 管理 Provider」绑定。** 身份分别由 provider name、LLM 路由字符串、section name + `ScopeKey`、skill name + provider、domain / table / key、preset id 等承担（§3.3）。最接近「持久身份 + 绑定」的宿主先例是 Agent Preset：`presetForSession` 记在 Session 日志里、registry 不写声明（`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:48,56,60`），但它仍不是通用的配置资源管理。
5. **系统提示词不是单一的 Harness 资源对象。** 它由部署配置（`personaPrefix` / `personaSuffix` / `includeHarnessIdentity` / `toolOrder`）、插件在各自 scope 注册的 sections / contexts / tool providers / variables、`system-prompt/assemble` waterfall，以及 Session 已提交的 system message 投影共同组成（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:494-536,696-835`；`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48`）。`ctx.systemPrompt` 没有列出全部注册、按名读取持久记录或修改他人注册的 API（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:134-220`）；工作区 `AGENTS.md` 指令是持久的 `user/message` 内容，不是 system section（`.vendor/deepseek-harness/packages/context/agent-instructions/README.md:12,90`）。atelier 只在 Agent scope 上注册自己的 section 并记账（注册随 scope / 重挂载释放）（`src/assembly/sink.ts:50-100`；`src/contract/assembly.ts:147-177`），不能代表宿主管理全局 persona 配置或第三方插件的 section。
6. **`ctx.storageDomain` 是真实可用的宿主 KV 持久化接缝，但不适合作为 atelier 内置通用管理方的唯一真相源。** base bundle 默认挂载 `storage` + `storage-json`（根 `$DSH_HOME/storages`）+ `storage-domain`（backend `json`）（`.vendor/deepseek-harness/packages/bundle/base/cordis.patch.yml:189-204`），domain 提供 schema 校验、格式版本、每 domain 单写链、写入持久化后发 `domain/changed`、`unknown-state` 隔离（`.vendor/deepseek-harness/docs/subsystems/storage.md:49-170`）。但它没有项目 / 用户层、没有按 `cwd` 的项目软边界、没有文件可编辑性、格式版本不是内容 revision、没有 CAS / 乐观 base、事件只在进程内且 JSON backend 无跨进程写锁（`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:139-148`；`.vendor/deepseek-harness/packages/storage/storage-json/README.md:142-145`）；接入还要求 Zod schema（atelier 当前无 zod 依赖，`package.json:163-171`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:5-7,11,27-31`）并受宿主包 import 边界约束（`docs/adr/0004-runtime-cordis-service-base.md:3-7`；`src/contract/AGENTS.md:72-73`）。
7. **推荐：持久化真相留在 atelier 层文件；资源无关键值缓存放在 atelier 进程内；`storageDomain` 最多作为可选的辅助 / Provider 私有存储适配器，不是 v1 的默认依赖。** 层文件已有项目 / 用户优先级、原文唯一真相源、写后校验与失效协议（`src/catalog/alias-registry.ts:76-96,125-177`；`src/control/writes.ts:130-203`；`src/control/registry-edit.ts:38-75`；`docs/adr/0005-text-surgery-serialization.md:3,15`），且 atelier 当前没有任何 `ctx.storage` / `storageDomain` 使用。通用管理方的最小落点是仓内：契约类型进 `src/contract/`，管理 Provider 注册表与内置通用管理方作为 atelier 领域实现，由宿主行用 `ctx.effect(() => ctx.provide(...))` 提供（模式同 `src/dsh/host/core.ts:35-36` 的 `agentProviders`）。
8. **推荐的最小显式能力位**（供 #232 冻结命名）：服务 / Provider 级 `apiVersion`；Provider 级 `capabilities.manageConfig`（或按资源种类声明的等价物，硬门禁，禁止靠方法探测）；写入所需 `atomicApply`、`revision`（可提供稳定 base / revision）、`unlink`；可选 `stream`（一元终态结果仍是权威）。资源种类 / 可管理范围应显式声明，避免 Provider 仅因注册就默认接管全部资源。已绑定 Provider 不可用或移除时进入 `unlinked`，不得回落写本地副本；无绑定时才允许内置通用管理方承接（对齐 #229 §4.2 与 map #230 的已定归属规则）。
9. **Provider 变更 / 移除的观察在各面不同**：subagent 有 `subagent/provider-added` / `subagent/provider-removed`（移除不撤销已接受运行，`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:139-151,591-618`）；LLM 只有无载荷的 `llm/adapters-updated` 与按 provider 的 `llm/models-updated`（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:13-31`）；prompt 是全局无过滤的 `system-prompt/change`（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:43-48,503-506`）；skills 是 `skills/change`；web 是 `web/providers-changed`；storageDomain 只有数据写入后的 `domain/changed`，没有注册 / 移除事件（`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:36-47`）。管理 Provider 的移除观察应以 atelier 自己的注册表 disposer / `onChange` 为主，宿主事件只能作为同时为宿主插件者的补充。
10. **与模型 API Provider 的边界**：atelier 模型条目的 `provider` 是模型路由字符串（`src/contract/types.ts:407-410`；`GLOSSARY.md:58-65` 明确不要与 LLM provider 混用）；宿主 `ctx.llm` 的 provider 路由也是模型调用路由，`LlmAdapter` 负责流式请求、模型目录与调用元数据，不管理提示词或资源配置（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285,383-412`；`.vendor/deepseek-harness/docs/subsystems/llm-streaming.md:885-1003`）。管理 Provider 必须是独立身份；同一个插件可以同时注册两种 Provider，但两者能力位、生命周期与事件互不推导。

## 1. 范围与边界

- **本稿覆盖**：宿主 Provider 注册面清单（Subagent、systemPrompt、LLM、skills、web、credentials、Agent Preset、storage / storageDomain）；能力声明 / 协商与 effect-scoped 生命周期先例；资源身份、绑定、系统提示词归属与变更观察；`ctx.storage` / `storageDomain` 的版本、写链、事件、限制与作为 atelier 内置通用管理方落地的适配性；与模型 API Provider 的边界；推荐的最小落点与显式能力位；对 #232 及下游 #233 / #234 / #235 的直接输入。
- **本稿不决定**：具体的资源清单与每类资源的默认管理方映射（归 #236 / #232）；`GroupStateProvider` 或管理归属协议的最终类型 / 字段名与路由（归 #232 / #234）；unlink 的最终定义与成员关系缺口（归 #233）；组选择写面 / ALL 原语 / base / 流式 DTO（归 #234）；读面字段与浏览器 DTO（归 #235 / #238）；任何实现代码、宿主 fork 修改或客户端 UI。
- **术语前提（三个容易混淆的 Provider）**：
  - **管理 Provider**：本图指能管理某资源配置的归属方（#232 要裁决的协议角色）；宿主目前没有这种通用角色。
  - **宿主 Provider 注册面**：宿主各能力面已有的 Provider / adapter / backend 注册对象（如 `SubagentProvider`、`LlmAdapter`、`SkillProvider`、`WebSearchProvider`、`CredentialProvider`、`Context.storage.backend`）。
  - **模型 API Provider**：`ctx.llm` 的 provider 路由及其 LLM adapter（接模型 API 的提供方），以及 atelier 模型条目里的 `provider` 路由字符串；与提示词 / 资源管理无直接关系。
- **「Harness 资源」的核实口径**：宿主源码与文档里有多种叫 `resource` 的机制，但它们都不是「可配置资源配置」：客户端 `ctx.resources` 是浏览器侧按 `dsh-resource://` 地址取 live value 的协议注册表（`.vendor/deepseek-harness/packages/client/resources/README.md:5-55`）；Typert 的 resource kinds 是 RPC 资源解析 / 授权身份提取（`.vendor/deepseek-harness/packages/typert/protocol/src/types.ts:912-937`）。本稿按「宿主持有的可配置资源」核查，结论是宿主没有统一资源键或资源注册表（§3.3）。

## 2. 票面背景在当前工作树的复核（含差异）

| 票面 / 前序说法 | 当前工作树与宿主证据 | 差异 / 备注 |
| --- | --- | --- |
| 宿主有 `SubagentProvider`、system-prompt section provider、LLM adapter 等注册面 | Subagent 注册与能力见 `.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:591-678`、`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:294-332`；prompt 注册见 `.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-651`；LLM adapter 注册见 `.vendor/deepseek-harness/packages/llm/llm/src/index.ts:383-530`；另核实 skills / web / credentials / preset / storage（§3.1） | 票面列举成立但不止这三面；各面的能力模型与事件语义不同 |
| 存在显式能力协商 | 只有面内先例：Subagent 显式 `capabilities`；LLM 靠可选方法覆写；web / credentials 靠 `available()` / `describe().writable`。无跨面通用能力协商 | 「显式能力」不是宿主统一机制，不能直接假设一个 `capabilities` 契约可复用到所有面 |
| effect-scoped 注册与移除生命周期 | 注册对象普遍返回精确 Cordis disposer / 挂在 `ctx.effect`（subagent `.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:606-618`；LLM `.vendor/deepseek-harness/packages/llm/llm/src/index.ts:390-399,509-520`；prompt `.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:559-568` 经 `.vendor/deepseek-harness/packages/core/scope/src/store.ts:226-266`；storage backend / domain 同理） | 移除后的语义不同：subagent 移除阻止新启动但不撤销已接受运行；prompt 移除触发 retirement 流程而非立即删除 Session 历史；LLM 移除只改路由表 |
| 插件如何声明「可管理某资源配置」 | 未发现宿主 API：Subagent 只有执行能力位（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:140-146`），LLM 只有模型调用能力（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285`），prompt 只有注册方法（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:134-220`），storage 只有介质与数据表单（`.vendor/deepseek-harness/docs/subsystems/storage.md:5-24`） | 这是本票最重要的缺口；#232 的协议必须自建并保持显式能力位 |
| 资源身份与绑定；Harness 资源（系统提示词等）的显式资源键 / 注册表 | `ScopeKey` 是不透明运行时对象身份（`.vendor/deepseek-harness/docs/subsystems/scope.md:11-16`）；prompt 的身份是 scope 链上的 section name + 最新注册（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-568,707-718`）；prompt 无列表 / 无写入资源 API；Session 投影记已提交 sections（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48`） | 没有「Harness 资源」统一注册表；系统提示词是注册与装配结果，不是可被插件读写的单一资源对象 |
| KV 缓存 / 持久化：`ctx.storage` / `storageDomain` / 其他 | `storage` hub + form + domain 已在 base bundle 挂载（`.vendor/deepseek-harness/packages/bundle/base/cordis.patch.yml:189-204`）；domain 语义与限制见 `.vendor/deepseek-harness/docs/subsystems/storage.md:49-170,208-273`；atelier 当前 grep 无 `ctx.storage` / `storageDomain`；`package.json:163-171` 无 zod / storage 依赖 | 宿主接缝存在且可用，但形态与 atelier 层文件模型不同；需逐项比较，不能直接当默认真相源 |
| 与模型 API Provider 的边界 | atelier `ModelRoute.provider` 是路由字符串（`src/contract/types.ts:407-410`）；宿主 LLM provider 路由由 adapter 注册（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:230-235,252-285`）；`GLOSSARY.md:58-65` 明确区分 | 边界清晰：模型 API Provider 不承担资源配置管理；管理 Provider 不等于 `provider` 字段 |
| 前序研究 #229 §3.4 的宿主事实 | 本稿复核后结论一致；补充：base bundle 默认挂载 storage-domain；prompt registry 无枚举 API；`system-prompt/change` 为全局无过滤事件；atelier 当前无 storage / zod 依赖与 `ctx.storage` 调用 | 无事实漂移；新增细化供 #232-#235 使用 |

## 3. 现状事实

### 3.1 Provider 注册面总表

| 面 | 注册调用 | 身份 / 作用域 | 能力声明与协商 | 生命周期与变更观察 |
| --- | --- | --- | --- | --- |
| Subagent | `ctx.subagents.registerProvider(provider)`（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:591-618`） | `provider.name` 唯一；provider 为同进程实现 | `capabilities: { agentOptions, agentPreset, outputSchema, depthLimit }`（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:140-146`）；显式 `inheritsParentContext`、`continuable?: true`、`start?`（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:294-332`）；请求前校验（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:657-678`） | effect-scoped，返回精确 Cordis disposer（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:606`）；重复名抛 `DUPLICATE_PROVIDER`，既无 `continuable` 也无 `start` 抛 `UNSUPPORTED_CAPABILITY`；`subagent/provider-added` 可被同步监听器异常回滚，`subagent/provider-removed` 经 `emitLifecycle` 广播（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:139-151,602-618`；`.vendor/deepseek-harness/packages/subagent/subagent/src/lifecycle.ts:39-62`）；移除不撤销已接受运行（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:591-597`）；启动期间 provider 被替换会报 `PROVIDER_CHANGED`（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:630-635`） |
| 系统提示词 | `ctx.systemPrompt.section/context/tools/variable(...)`（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-651`） | section / context / variable 按 name，在调用 context 的 scope 层；tool provider 匿名追加；`ScopeKey` 为不透明对象身份 | 无能力位、无 provider 对象；section 是数据定义，文本可为静态或按 `AssembleContext` 求值（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:50-88`）；context 同名重复抛错，variable 非法 / 重复抛错，tool provider 返回保留名使装配失败（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:595-651`） | 全部经 `ScopedLayers.effect` 挂到调用方 Cordis effect（`.vendor/deepseek-harness/packages/core/scope/src/store.ts:226-266`）；section 同名同 scope 允许多次注册、最新生效，dispose 后揭示下一个 live 定义（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:550-568,707-718`）；任何注册 / 释放都触发无过滤 `system-prompt/change`（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:43-48,503-506`）；retirement 只有在可见 scope 链无 live 注册且 Session 曾提交该名时才进入装配（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:719-751`） |
| LLM | `ctx.llm.registerAdapter(providers, adapter)`、`registerConfigurableProviders(entries)`、`registerModelDiscovery(settingsNs, discover)`（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:383-412,477-530,551-570`） | 适配器以 provider 路由字符串为键，一个 adapter 可拥有多个路由；configurable provider 以 `provider` 路由为键并带 `settingsNs`（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:252-285`）；模型发现以 `settingsNs` 为键 | `LlmAdapter` 无 `capabilities` 对象：抽象方法只有 `stream`，其余 `providerInfo` / `providerRetryPolicy` / `imageRequestPricing` / `imageRequestTarget` / `listModels` / `resolveModel` / `prepareCall` 均有默认实现，按覆写声明支持面（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285`）；`LlmProviderInfo` 只有 `id` / `name`（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:230-235`）；模型目录为 advisory，adapter 仍可接受未列出模型（`.vendor/deepseek-harness/docs/subsystems/llm-streaming.md:885-891`） | 全部 `ctx.effect`，重复路由 / 重复 configurable provider / 重复 discovery 抛 `LlmError`，注册失败不部分生效（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:383-441,487-507,558-564`）；adapter 和 configurable provider 的 handle 支持原子 `replace`（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:288-309,315-330,403-410,522-528`）；`llm/adapters-updated` 无载荷、在每次 commit point 含释放时触发，监听器异常被包含（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:348-373`；`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:13-24`）；`llm/models-updated(provider)` 仅通知模型目录变化（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:25-30`） |
| skills | `ctx.skills.registerProvider(create)` / `ctx.skills.register(skill)`（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:400-449,458-480`） | provider name 在所在层唯一；skill name 为 kebab-case；summary 携带 `source`、`provider`、可选 `resourceBase`（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:64-92`）；按 calling context 进入 global 或 scope 层 | `SkillProvider` 只有 `name / list / get`，无能力位（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:267-288`）；注册期同步构造，失败抛错；`SkillProviderControl` 提供 `signal` 与仅对当前有效注册生效的 `invalidate()`（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:290-296,411-449`） | effect-scoped 注册（`registerProvider` 经 `layers.effect`，`register` 经 `ctx.effect`）；dispose 中止 control 并清缓存；`skills/change` 是无过滤失效通知且监听器异常被包含（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:309-318,674-684`）；无 TTL，变更只能由 provider 调 `invalidate()` 或运行时增删触发（`.vendor/deepseek-harness/packages/skill/skill/README.md:137-140`） |
| web | `ctx.web.registerSearchProvider(provider)` / `registerFetchProvider(provider)`（`.vendor/deepseek-harness/packages/web/web/src/index.ts:126-166`） | 能力分 search / fetch 两个表；`provider.id` 在各自表内唯一 | provider 必须实现 `available(): boolean`，可选 `ready?(llmProvider)`；无显式 capabilities 对象（`.vendor/deepseek-harness/packages/web/web/src/types.ts:122-148`）；选择策略：显式配置 id 且可用优先，否则恰好一个可用 provider，多个可用报 `WEB_PROVIDER_AMBIGUOUS`（`.vendor/deepseek-harness/packages/web/web/src/index.ts:89-102,284-329`） | `ctx.effect` 注册，重复 id 抛 `WEB_DUPLICATE_PROVIDER`，dispose 从表删除并通知（`.vendor/deepseek-harness/packages/web/web/src/index.ts:150-166`）；`web/providers-changed` 无载荷、监听器异常被包含（`.vendor/deepseek-harness/packages/web/web/src/index.ts:181-196`） |
| credentials | `ctx.credentials` 抽象 Service（`.vendor/deepseek-harness/packages/credentials/credentials/src/index.ts:205-290`） | 两套键空间：`CredentialRef`（环境变量式名称）与 `CredentialKey`（插件持有的记录）；来源层由 provider 定义（`ResolvedCredential.source`，`.vendor/deepseek-harness/packages/credentials/credentials/src/index.ts:119-125`） | 无显式 capabilities；以 `describe(ref).writable` 表示当前 provider 是否可写该引用，`describeRecord(key).writable` 表示记录可写（`.vendor/deepseek-harness/packages/credentials/credentials/src/index.ts:127-140,220-258`）；消费者每次操作重新 `resolve`，不跨操作缓存（`.vendor/deepseek-harness/docs/subsystems/credentials.md:23`） | provider-managed 写源优先于环境回退，外部对存储的修改也被观察并触发事件（`.vendor/deepseek-harness/docs/subsystems/credentials.md:37-58`）；`references` / `records` 更新事件在提交后发出且监听器异常被包含（`.vendor/deepseek-harness/packages/credentials/credentials/src/index.ts:293-317`）；`modifyRecord` 是记录的唯一写路径，在 backing store 支持时做跨进程互斥（`.vendor/deepseek-harness/packages/credentials/credentials/src/index.ts:270-290`） |
| Agent Preset | `ctx.agentPresets.register(definition)`（`.vendor/deepseek-harness/docs/subsystems/core.md:560-568`） | preset id；Agent / Session 绑定到 id 与保留的 revision；`presetForSession(session)` 从 Session 日志读已记录选择（`.vendor/deepseek-harness/docs/subsystems/core.md:553-557`；`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:48,56,60`） | 无能力位；definition 是插件行配置，registry 只读与挂载，不写声明（`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:48`） | `register` 返回 declaring plugin 拥有的 disposer（`.vendor/deepseek-harness/docs/subsystems/core.md:560-568`）；更新 / 移除声明会退休旧 revision，但被 Agent / 子 Agent / 历史读持有者保留到释放（`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:56,60`）；`agent-preset/selected` 记录在 Session 日志（`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:60`；`.vendor/deepseek-harness/docs/upgrade-guide/v0.2.3-alpha.4/unrecorded-session-preset/guide.md:14`） |
| storage / storageDomain | `ctx.storage.backend.register(name, backend)`；`ctx.storageDomain.open(spec)`；`ctx.storage.mount(form, facility)`（`.vendor/deepseek-harness/docs/subsystems/storage.md:9-24,114-147`） | backend 按 name；domain 按 spec.name（`UNIT_NAME_RE`）、table 名与 record key；facility 单实例内按 domain name 单开（`.vendor/deepseek-harness/packages/storage/storage-domain/src/index.ts:69-107`） | 无通用 capabilities；domain spec 显式声明 `version`、`layout`、`compatibleVersions`、`invalidRecords`、`tables`、可选 `global` 与 Zod schema（`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:34-76`） | backend 注册返回 disposer、重复名抛错、dispose 只摘名不 close 后端（`.vendor/deepseek-harness/docs/subsystems/storage.md:11`）；domain `open` 严格失败、caller 负责 `close()`，facility 卸载时关闭剩余 domain（`.vendor/deepseek-harness/packages/storage/storage-domain/src/index.ts:84-170`）；写后 `domain/changed`（`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:36-47`）；无注册 / 移除事件 |
| Agent 来源（atelier 自有） | `ctx.agentProviders.registerAgentProvider(create)`（`src/contract/providers.ts:130-145`；`src/providers/registry.ts:19-64`） | provider `id` 与 agent `source` 各自唯一；带 rank / trust / origin / format / apiVersion | 只有 `apiVersion: typeof SERVICE_API_VERSION`（当前 1）与只读 `listEntries` / `readDocument`，没有管理或能力位（`src/contract/providers.ts:19,102-122`） | plain-object 服务由 core 行 `ctx.provide`（`src/dsh/host/core.ts:35-36`），provider 行 `inject: ['agentProviders']`（`cordis.patch.yml:17-20`；`src/dsh/host/providers.ts:52,74-85`）；注册返回 disposer 并中止 `ProviderControl.signal`，重复 id/source 抛错；`onChange` 覆盖注册、注销、`invalidate()`（`src/providers/registry.ts:28-64`） |

补充事实：宿主 `.vendor/deepseek-harness/docs/capability-seams.md:893-946` 列出的是按面拆分的服务 / Provider / Consumer 关系，不是通用资源配置管理；`ctx.tools.register` 等其余注册面同样按面工作，未发现统一抽象。

### 3.2 能力声明 / 协商与 effect-scoped 生命周期

- **统一底层纪律是 Cordis effect**：注册通过 Cordis API 产生 effect，插件卸载 / 配置修改 / HMR / 显式 dispose 会撤销；不由 Cordis 管理的资源必须包在 `ctx.effect()` 中（`.vendor/deepseek-harness/docs/cordis-tutorial/02-lifecycle-and-effects.md:5-9`）。本稿核对的各注册面均遵守该纪律（§3.1 各行）。
- **显式布尔能力 + 调用前校验**：`SubagentProvider.capabilities` 是扁平布尔对象（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:140-146`）；每次准备子执行前由 manager 校验请求所需能力，缺则抛 `UNSUPPORTED_CAPABILITY`，不会假装支持（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:657-678`）；provider 既未声明 `continuable` 也无 `start` 时在注册前拒绝（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:602-604`）。
- **可选方法覆写 / 默认实现**：LLM adapter 没有 capabilities 字段，支持面由哪些方法被覆写与元数据表达；`listModels` 默认空目录、`resolveModel` 默认最小身份、`prepareCall` 默认走 `resolveModel` + `stream`（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285`）；这是「靠契约默认值」的面内先例，不能当作通用管理协议的能力协商模板。
- **运行时可用 / 可写查询**：web provider 的 `available()` 是廉价本地检查（不得联网），`ready?()` 是可选的凭据就绪检查（`.vendor/deepseek-harness/packages/web/web/src/types.ts:136-145`）；credentials 的 `describe` 返回 `writable`（`.vendor/deepseek-harness/docs/subsystems/credentials.md:37-54`）。这些是动态状态查询，不是静态能力声明；管理协议若需要区分两者，应分字段表达。
- **仓内既有的降级 / 拒绝原则**：`planSummonStart` 读宿主 `SubagentProvider` 的 `{ agentOptions, depthLimit }`；缺 `agentOptions` 时降级为让 provider 继承父路由并给警告，缺 `depthLimit` 且配置了深度上限时直接拒绝启动（`src/control/summon.ts:82-121`）；宿主侧结构切片也显式保留 `capabilities` / `continuable`（`src/dsh/host/summon.ts:111-133`）。管理协议可沿用同一取向：可选项缺失可降级并报告，硬约束（原子写、base / revision、归属）缺失必须拒绝。
- **观察者异常语义面内不同**：subagent 的 `provider-added` 通过 `ctx.emit` 抛出异常会回滚注册（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:615-617`），`provider-removed` 经 `emitLifecycle` 捕获并记录监听器异常（`.vendor/deepseek-harness/packages/subagent/subagent/src/lifecycle.ts:39-62`）；LLM `llm/adapters-updated`、skills `skills/change`、web `web/providers-changed`、storageDomain `domain/changed` 均包含监听器异常、不否决已提交变化（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:348-373`；`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:674-684`；`.vendor/deepseek-harness/packages/web/web/src/index.ts:181-196`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:266-285`）。新建的管理注册表应明确采用哪种语义，不能假设宿主统一。
- **版本 / 代际协商**：宿主没有跨面 `apiVersion` 约定；现有先例是 atelier `agentProviders` 的 `SERVICE_API_VERSION`（`src/contract/providers.ts:18-19,131`）与 storageDomain 的格式 `version` / `compatibleVersions`（`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:38-39,55-76`）。前者是服务 / Provider 契约版本，后者是持久化格式版本，语义不同，不可混用。

### 3.3 资源身份 / 绑定、系统提示词归属与 Provider 变更观察

**身份与作用域**
- 宿主提示词 / skills / tools 一类 scoped registry 共享 `ScopeKey` / `Scoped<T>` / `ScopeLayer` / `ScopedLayers` 原语：`ScopeKey` 是不透明对象身份（shipped loop 用 live Agent 对象作为 key），`Scope` 同时携带注册上下文、精确 disposer 与共享 quiescence 边界；注册既决定可见性又决定 Cordis effect 所有权（`.vendor/deepseek-harness/docs/subsystems/scope.md:11-57`；`.vendor/deepseek-harness/packages/core/scope/src/store.ts:155-266`）。scope 不是持久 key：Process 重启后同一 Agent / 会话不会复用同一 scope 对象，持久绑定要靠 Session 日志或 atelier 文件。
- Agent Preset 是宿主里最接近「持久资源身份 + Session 绑定」的先例：preset id 是稳定身份，Session 日志保留选择记录，registry 保留旧 revision 给已绑定 Agent / 子 Agent / 历史读；但 registry 本身不写声明，新增 / 覆盖走 bundle patch（`.vendor/deepseek-harness/packages/preset/agent-preset-registry/README.md:48,56-60`；`.vendor/deepseek-harness/docs/subsystems/core.md:553-661`）。它没有「Provider 管理该 preset 配置」或 `unlinked` 概念。

**系统提示词的实际组成与归属**
- 部署配置：`includeHarnessIdentity`（默认 true，注册 `harness:identity`）、`personaPrefix` / `personaSuffix`（注册 `deployment:persona-prefix` / `deployment:persona-suffix`，文本函数每次装配读 volatile 值）、`includeRuntimeContext`、`toolOrder`（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:494-536`；`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48-88`；`.vendor/deepseek-harness/packages/core/system-prompt/README.md:42-56`）。
- 插件贡献：各插件在自己的 context / scope 注册 sections、dynamic contexts、tool-schema providers、prompt variables 或 `system-prompt/assemble` waterfall 监听器（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:90-122,230-250`；`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-651,802-805`）。`dsh-persona` 行就是按 scope 注册两个 persona section 的普通插件先例（`.vendor/deepseek-harness/packages/preset/persona/README.md:63-69`）。
- Session 已提交状态：`systemUpdates()` 把本次装配的 sections 与 Session 已提交投影比较，生成 append 或 rebuilt head；retirement 只对曾提交过的名字生效（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:719-751,820-865`；`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:48`）。`sessionSources` 是 per-Session WeakMap（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:510-511`），不构成可全局枚举的持久资源表。
- 工作区指令（`AGENTS.md` / `CLAUDE.md` 等）由 `dsh-agent-instructions` 作为持久的 `user/message` 注入，属于会话内容而非 system section（`.vendor/deepseek-harness/packages/context/agent-instructions/README.md:12,90`）；它的刷新依赖文件系统操作触发与 Session resume 对齐，不是 watcher（`.vendor/deepseek-harness/packages/context/agent-instructions/README.md:12`）。
- atelier 的系统提示词接入：`src/assembly/sink.ts` 为每个 Agent scope 规划 sections，逐条调用 `scope.systemPrompt.section(host)` 注册，并保留 disposer 在重新挂载或释放时撤销（`src/assembly/sink.ts:50-100,100-150`）；结构切片只暴露 `section()` 与 `getSectionOrder()`（`src/contract/assembly.ts:147-177`）。模型条目的 `sysPrompt` 先在 planner 变成 `atelier:model-sys` 行，再经 sink 注册（`src/assembly/planner.ts:92-106`；`src/contract/types.ts:161-194`）。atelier 自己的 prompt ledger 记录的是本 bundle 注册了哪些 section（`src/assembly/sink.ts:80-122,127-145`；`src/dsh/host/prompt-preview.ts:223-260,499`），不是宿主全部注册的目录。
- **没有的 API**：`ctx.systemPrompt` 公开面只有 `section`、`getSectionOrder`、`context`、`suppressRuntimeContext`、`tools`、`variable`、`refreshContext`、`assemble`（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:134-220`；源码 `.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:543-651,660-835`）。没有列出全部注册、按资源键读取 / 写入、删除他人注册、枚举 scope 层或持久化 prompt 定义的 API；`assemble()` 返回当次 presentation / updates，不暴露注册所有者列表。
- **结论性事实**：若「系统提示词绑定 Harness 资源」指宿主 prompt registry，那么并不存在可被管理插件绑定的「系统提示词资源对象 / 资源键」；有的只是按 scope 生效的注册集合与会话提交状态。atelier 能管理的只能是它自己的来源文件（例如 agent 定义、模型条目字段或将来的 prompt 源），以 sink 注册为交付动作；它不能通过宿主 API 原子地接管、清除或重绑其他插件 / 部署配置注册的 section。

**资源 → Provider 的关联与变更观察**
- 已核对的宿主面没有通用的 `{ resourceKey -> providerId }` 绑定存储，也没有提供「这个资源由哪个 Provider 管理」的查询。面内存在的归属元数据只服务各自语义：skill summary 带 `provider` 字段并在模型提示中写「Resources for this skill are managed by provider "…"」（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:78-81,206-213`）；LLM 路由由 adapter 注册表拥有（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:383-457`）；credentials 有 provider 定义的 source layer（`.vendor/deepseek-harness/docs/subsystems/credentials.md:23-33`）；subagent 通过 provider name 选执行后端（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:294-298`）。这些都不能跨面组合成通用管理归属。
- Provider 变更 / 移除观察先例（管理协议可借鉴的是「有事件且消费方重新读取」，不是事件名或载荷形状）：
  - subagent：`subagent/provider-added(provider)` / `subagent/provider-removed(name)`；移除后 `getProvider` 返回 undefined，已被 holder 持有的 run 不撤销（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:139-151,591-627`）；启动中 provider 被替换可被 `assertProviderCurrent` 检出为 `PROVIDER_CHANGED`（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:630-635`）。这是最接近「Provider 变更 → 关联断掉」的宿主先例，但它只针对执行后端。
  - LLM：`llm/adapters-updated()` 在注册、替换、释放与 configurable provider 目录变化时触发，消费方须重新读 `listProviders()` / `listModels()` / `listConfigurableProviders()`；`llm/models-updated(provider)` 仅表示目录变化（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:13-31`；`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:348-373,461-539`）。
  - 系统提示词：`system-prompt/change()` 是任意 prompt provider 变化时发出的无过滤通知（全局变化影响每个 scope），不区分是哪个名字、增加还是移除，也没有 per-name 订阅（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:43-48,503-506`）。
  - skills：`skills/change()` 是无过滤失效通知；provider 注册的 disposer 中止其 control signal（`.vendor/deepseek-harness/packages/skill/skill/src/index.ts:290-318,432-443,674-684`）。
  - web：`web/providers-changed()` 在注册与释放时发出（`.vendor/deepseek-harness/packages/web/web/src/index.ts:126-196`）。
  - storageDomain：只有写入提交后的 `domain/changed(change)`；无注册 / 移除事件（`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:36-47`）。
  - atelier 自有 `agentProviders`：注册表直接提供 `onChange(listener)`，在注册、注销与 `control.invalidate()` 时触发；去重、版本号与 disposer 中止 control signal 都集中在这一个 plain-object 注册表（`src/contract/providers.ts:85-93,124-145`；`src/providers/registry.ts:19-64`）。

### 3.4 键值缓存 / 持久化接缝

**宿主 storage 栈与默认挂载**
- `ctx.storage` 是 hub，不是存储实现：`backend` 是按 name 注册的 backend 表；data form 是 merge-extensible 的 `StorageForms`，domain 层把 `domain: DomainFacility` 挂到 hub，使 `ctx.storage.domain` 与 `ctx.storageDomain` 为同一对象（`.vendor/deepseek-harness/docs/subsystems/storage.md:5-24,114-147`；`.vendor/deepseek-harness/packages/storage/storage/src/index.ts:42-88`）。
- base bundle 默认同时挂载 `storage`、`storage-json`（`root: dshHomePath('storages')`）与 `storage-domain`（`backend: json`）（`.vendor/deepseek-harness/packages/bundle/base/cordis.patch.yml:189-204`）；`sdk-minimal` 明确不叠 base（`.vendor/deepseek-harness/packages/bundle/sdk-minimal/cordis.patch.yml:1-2`），其补丁内无 storage 行。其他 base-backed profile（`acp-app` / `headless` / `sdk-app` / `web-app` 首行注明 over dsh-base：`.vendor/deepseek-harness/packages/bundle/acp-app/cordis.patch.yml:1`；`.vendor/deepseek-harness/packages/bundle/headless/cordis.patch.yml:1`；`.vendor/deepseek-harness/packages/bundle/sdk-app/cordis.patch.yml:1`；`.vendor/deepseek-harness/packages/bundle/web-app/cordis.patch.yml:1`）才默认具备该栈；atelier 必须按可选服务处理（参考 `src/dsh/host/fs.ts:4-14` 的 `optionalFileSystem` 读取模式）。

**domain 声明与版本**
- domain 由 owning package 用 `defineDomain(spec)` 声明一次：`name`（同时是 backend unit 名）、`version`、`layout`（`single` / `per-record`）、`compatibleVersions`、`invalidRecords`、可选 `global`、`tables`；record / global schema 是 Zod（`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:34-76,86-147`）。`name` 与 table 名必须匹配 `UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/`；version 是非负整数，`compatibleVersions` 只能小于当前 version；global schema 不能接受 `null`（`.vendor/deepseek-harness/packages/storage/storage/src/backend.ts:9-10`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:107-145`）。
- 版本是**格式版本**，不是内容 revision / 乐观锁 token：`compatibleVersions` 只允许旧格式读取，消费者必须在重写时自行转换；storage domain 没有 incompatible-value migration runner（`.vendor/deepseek-harness/docs/subsystems/storage.md:98-112`；`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:139-148`）。JSON `single` 布局在写回时 stamp 当前版本并保留未改值；`per-record` 文档各自校验版本，越界读作 absent（`.vendor/deepseek-harness/packages/storage/storage-json/README.md:56-60,70-75`）。

**open / close 与所有权**
- `ctx.storageDomain.open(spec)` 严格顺序：拒绝同名已打开（`already-open`）→ 解析路由（`backend-not-found`）→ 要求 backend `kv` facet（`facet-unsupported`）→ 打开 unit（`version-mismatch` / `malformed-medium` 透传）→ 校验每条存储记录（`invalid-record`；只有 spec 声明 `invalidRecords: 'backup-and-skip'` 且 backend 能 `backupRecord` 时才跳过坏记录）→ 构造 domain；打开失败会关闭 unit（`.vendor/deepseek-harness/packages/storage/storage-domain/src/index.ts:84-170`）。
- 调用方拥有返回 handle 的生命周期，通常用 `ctx.effect` disposer 调 `Domain.close()`；facility 卸载时关闭仍打开的 domain；domain name 在 teardown 完成后才释放（`.vendor/deepseek-harness/packages/storage/storage-domain/src/index.ts:96-107,152-158`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:245-264`）。

**写入、单写链、事件与故障语义**
- 读同步来自已校验的内存状态（`get` / `entries` / `keys` / `size` 都是稳定快照）；每次写（`put` / `delete` / `deleteMany` / `update` / `global.set`）排在每 domain 唯一写链上：先后端持久化成功，再改内存，再发 `domain/changed`；后端拒绝时内存不变且不发事件（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:1-10,43-137,158-314`；`.vendor/deepseek-harness/docs/subsystems/storage.md:143`）。
- `update(key, fn)` 在写链槽位内做原子读改写（缺失 key 报 `missing-key`）；`deleteMany` 是一个写链槽位的一次 batch；`delete` 缺失 key 无写无事件；`domain/changed` 的 `put` 只携带新值（不携带旧值），`deleted` 是无值墓碑（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:67-107`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:10-47`）。事件在提交点后发出，监听器同步异常被包含记录，不否决已持久化写入（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:266-285`）。
- `unknown-state` 会隔离 domain：读写与后续写都拒绝直到 `close()`；backend 在原子替换后（如目录 fsync）失败可能留下未知的磁盘结果，须关闭并重开检查后再决定重试（`.vendor/deepseek-harness/packages/storage/storage-json/README.md:56-60`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:287-313`；`.vendor/deepseek-harness/docs/subsystems/storage.md:104`）。
- **没有 CAS / 期望版本前置条件**：`KvTable` 的写 API 只有 `put(key,value)`、`delete(key)`、`deleteMany(keys)`、`update(key,fn)`，没有 `expectedVersion` / revision 参数；`DomainSpec.version` 是格式版本而非内容版本（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:43-107`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:34-76`；`.vendor/deepseek-harness/packages/storage/storage/src/backend.ts:78-87`）。单写链只串行进程内调用，不提供「盘面自 base 以来未变」的拒绝；需要 base / stale 语义调用方需自行在值里带 revision 并用 `update` 判断，或另建机制。

**限制清单（与 atelier 通用管理方相关的部分）**
| 维度 | 宿主事实 | 对 atelier 通用管理方的含义 |
| --- | --- | --- |
| 位置 / 作用域 | base bundle 的 JSON backend 根是 `dshHomePath('storages')`，全 host 共享；domain 是固定 package spec 身份，非按项目根或 cwd 分域（`.vendor/deepseek-harness/packages/bundle/base/cordis.patch.yml:193-204`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:34-39,69-107`） | 不能自然表达 atelier 的 `<project>/.dsh/agents/...` 与 `$DSH_HOME/agents/...` 两层优先级；项目作用域需要把 cwd / 资源键编码进 record key，失去层合并、文件可读性与逐文件写入 |
| 记录键 / 名字 | unit / table 名限 `UNIT_NAME_RE`；`per-record` 的 key 必须是 `[a-zA-Z0-9_-]+`，`single` 的 key 不透明（`.vendor/deepseek-harness/packages/storage/storage/src/backend.ts:9-10,99-101,134-137`） | 不能直接使用含 `/`、`.`、空格的资源路径 / 组键；需要编码或哈希；与现有 YAML key 约束也不一致 |
| 布局 / 写放大 | JSON `single` 每次写重发整个 unit；`per-record` 每条记录一文件、point write，但 batch 非 crash-atomic（`.vendor/deepseek-harness/packages/storage/storage-json/README.md:56,70-75,142-145`）；SQLite 适合频繁点写但同步驱动阻塞事件循环（`.vendor/deepseek-harness/packages/storage/storage-sqlite/README.md:130-134`） | 小数据可用 `single`；规模增长后布局 / backend 路由成为部署决策，不能假设一个 backend 对所有 atelier 资源都合适 |
| 并发 / 多进程 | domain 单写链只保证进程内顺序；JSON backend 无跨进程写锁（同文件 last-completion wins，`.vendor/deepseek-harness/packages/storage/storage-json/README.md:143`）；SQLite 无 busy-wait / retry，跨进程协调 out of scope（`.vendor/deepseek-harness/packages/storage/storage-sqlite/README.md:131`）；`domain/changed` 仅进程内（`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:139-146`；`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:1-7`） | 多 Host 进程 / 多个 GUI 客户端看不到变更推送；不能作为需要跨进程一致性或 watcher 的真相源 |
| 事务与索引 | 无跨表事务、二级索引、多段 key（`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:147`）；单次目标是一个表或 global | 资源无关管理器若需要跨资源原子更新或按资源键索引，要自己建数据结构或受限于单表记录 |
| 迁移 | 无 incompatible-value migration runner；格式版本不等于应用值迁移（`.vendor/deepseek-harness/docs/subsystems/storage.md:108-112`；`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:148`） | 管理状态 schema 变更需自建升级 / 重写策略，不能依赖 storageDomain 自动迁移 |
| 依赖 / 边界 | `DomainSpec` 需要 Zod schema；宿主参考包面向 `zod`（`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:5-7,11,27-31`；如 `.vendor/deepseek-harness/packages/workspace/workspace/src/spec.ts:8-11,76-84` 导入 `zod` 与 `defineDomain`）。atelier 当前无 `zod`，且 `@deepseek-ai/dsh-storage*` 不在 peer / dev 依赖、`dependencies` 只有第三方库（`package.json:70-88,163-171`）；运行期宿主包 import 受 ADR-0004 限制，contract 不引入 schema 语言（`docs/adr/0004-runtime-cordis-service-base.md:3-7`；`src/contract/AGENTS.md:72-73`） | 采用 storageDomain 需要新增 `zod` 运行期依赖 + 本地结构化宿主切片（或放宽 import 边界），并承受宿主 domain 契约变化风险；对一个以层文件为真相的 bundle 不是零成本 |

**其他持久化 / 配置接缝（为何不是通用管理方落点）**
- `ctx.settings`：project Config schema 为活跃 profile 条目提供 volatile 字段的表单视图，写操作经 Cordis patch 持久化并按完整 Config 校验 / 乐观 revision 拒绝（`.vendor/deepseek-harness/docs/subsystems/settings.md:5-13,104-158`）。它是插件配置表单服务，不是按资源 / 作用域存任意状态或管理归属的 KV。
- `ctx.credentials`：只保存凭据引用 / 授权记录与 provider-managed secret 源，不是资源配置存储（`.vendor/deepseek-harness/docs/subsystems/credentials.md:5-7,23-58`）。
- Session 持久化：Session 日志是事件溯源、模型可见状态重建的专属 seam；storage 文档明确区分「非 session 事件日志」才归 storage（`.vendor/deepseek-harness/docs/subsystems/storage.md:5`）。把资源配置状态写入 Session 日志会违背模型可见 / 日志语义。

### 3.5 与模型 API Provider 的边界

- atelier 的 `ModelDeclaration` 继承 `ModelRoute`，其 `provider` / `model` 是模型调用路由字符串（`src/contract/types.ts:161-194,407-410`）；`GLOSSARY.md:58-65` 要求「Provider（来源提供者）」不要与「LLM provider（那只是模型字符串）」混用，而 #232 新增的管理 Provider 是第三种角色，必须使用独立身份与契约。
- 宿主 `ctx.llm` 是模型调用 adapter 注册表：`registerAdapter(providers, adapter)` 以 provider 路由字符串为键，`LlmAdapter` 的 `stream()` 是唯一抽象方法，其余方法提供模型信息、重试策略、图片定价 / 目标、模型目录、精确模型解析与一代调用绑定（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285,376-412`；`.vendor/deepseek-harness/docs/subsystems/llm-streaming.md:885-1003`）。`registerConfigurableProviders` 声明的是「哪些模型路由在配置表单里可激活」及其 settings 路径，不管理任意资源（`.vendor/deepseek-harness/packages/llm/llm/src/types.ts:246-285`；`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:469-539`）。
- 模型 API Provider 的变更事件是 `llm/adapters-updated` / `llm/models-updated`（§3.3），只表示模型 route / 目录变化；它不应驱动 atelier 管理归属的绑定或 `unlinked` 判断（除非管理协议明确选择绑定到某个 LLM adapter，但那属于另一份决定，本稿不建议）。
- `ctx.systemPrompt` 与 `ctx.llm` 是彼此独立的宿主服务：system prompt 注册不经过 LLM provider，LLM provider 注册也不拥有 prompt sections；对话装配把二者与 tools / contexts 一起在 loop 中组合（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:5-11,134-220`；`.vendor/deepseek-harness/docs/subsystems/llm-streaming.md:885-891`）。`SubagentProvider.agentRouteDefaults` 可携带模型路由默认值（`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:306-312`），但那是子执行 provider 的可选路由，不是资源配置管理。

### 3.6 atelier 当前现状（层文件、写路径、缓存与 Provider 注册）

- **层文件与合并**：atelier 的模型 / 别名层固定为 `<project>/.dsh/agents/registry.yaml`（`project-dsh`）优先于 `$DSH_HOME/agents/registry.yaml`（`user-dsh`），按层读取、首个声明同名者胜出（`src/catalog/alias-registry.ts:76-96,125-177`；`src/contract/registry-layers.ts:13-15`）。agent 定义另有四个文件根 + bundled（`src/dsh/host/providers.ts:92-140` 附近）。因此 atelier 的「作用域」天然与项目根 / 用户 home / 层绑定，而不是 host-global 存储。
- **写路径与读后失效**：文档写面是纯计划 `planDocumentEdits` + `commitPlan`，逐文件 `commitEntry` 检查 disk 是否仍等于 `baseText`（冲突返回 `conflict`），再调用 `atomicWriteFile`（临时文件建在目标目录、`rename`、写后重读核对，失败清理临时文件）（`src/control/writes.ts:130-203`）。registry 编辑 `applyRegistryEdit` 解析目标层、重读原文校验、行级 `spliceEdit`、再校验、`atomicWriteFile`、成功后 `aliasRegistry.invalidate()`（`src/control/registry-edit.ts:38-75`）。当前 `applyRegistryEdit` 在「读原文到原子写」之间没有显式进程内互斥队列；并发请求可能同时读到同一旧文本再先后写（`src/control/registry-edit.ts:43-75`）；组装 sink 已有一个 per-scope promise 队列先例（`src/assembly/sink.ts:50-76`）。
- **读缓存**：两个注册表共用 per-project-root 的延迟加载 memo，带 in-flight 共享与失败不缓存；没有 watcher，`invalidate()` 是唯一重读触发（`src/catalog/lazy-load.ts:1-9,36-61`；`src/catalog/alias-registry.ts:98-103,180-207`）。写面成功写盘后由调用方 `invalidate()`，HTTP endpoint 再按 `reportChanged` bump 读令牌（`src/control/endpoint.ts:256-271`）。这是现成的「in-memory KV cache + 文件真相 + 失效」模式。
- **无 host storage 依赖**：atelier 当前 grep 未发现 `ctx.storage` / `storageDomain`；`package.json` 没有 `@deepseek-ai/dsh-storage*` 与 `zod`，`dependencies` 仅第三方库（`package.json:70-88,163-171`）；contract 域不引入宿主包或 schema 语言（`src/contract/AGENTS.md:7,72-73`；`docs/README.md:111-116`）。
- **Provider 注册先例**：`agentProviders` 是 plain-object 服务，`SERVICE_API_VERSION = 1`，注册即生效 / 返回 disposer、重复 id / source 抛错、`onChange` 通知、控制 signal 在注销或拒绝时 abort（`src/contract/providers.ts:18-19,85-145`；`src/providers/registry.ts:19-64`）；服务由 core 行 `ctx.effect(() => ctx.provide(...))` 提供，provider 行通过 `inject` 消费（`src/dsh/host/core.ts:35-36`；`cordis.patch.yml:13-34`；`src/dsh/host/providers.ts:52,74-85`）。服务 key 常量集中在 `src/contract/service-keys.ts` 与 `src/contract/providers.ts`；`agentProviders` 不在 Service 目录中，但可被 `inject` 消费。
- **能力协商先例**：`planSummonStart` 已按显式能力位区分可降级与必须拒绝（§3.2）；宿主侧 `HostSubagents` / `HostSubagentProvider` 结构切片保留 `capabilities` / `continuable`（`src/dsh/host/summon.ts:111-133`）。

## 4. 逐问题回答（推荐、理由与被否决选项）

### 4.1 宿主 Provider 注册面：可复用什么、缺什么

**推荐：复用宿主 / 仓内的注册纪律（effect-scoped、精确 disposer、按名唯一、版本号、变更通知、显式能力对象），不要在宿主已有注册表里硬塞管理 Provider；管理协议与注册表建在 atelier 侧。**

- 可直接复用的形状：`ctx.effect` / 返回 disposer 的生命周期（`.vendor/deepseek-harness/docs/cordis-tutorial/02-lifecycle-and-effects.md:5-9`；`src/contract/providers.ts:130-145`）；重复身份拒绝（subagent / LLM / skills / web / atelier agentProviders 各有先例）；显式 `capabilities` 对象（`SubagentCapabilities`，`.vendor/deepseek-harness/packages/subagent/subagent/src/types.ts:140-146`）；`apiVersion`（atelier agentProviders，`src/contract/providers.ts:18-19`）；注册清除时的 `onChange` / 事件通知（`src/providers/registry.ts:22-24,47-63`）；版本不匹配按「缺失能力」处理的 atelier 约定（`src/dsh/host/providers.ts:81-85`）。
- 缺少的部分：宿主没有通用管理 Provider 注册表、没有资源 → 管理方的绑定、没有 `unlinked` / 重绑、没有「可管理配置」能力位、没有跨面资源身份与枚举 API。宿主各面（Subagent / LLM / prompt / skills / web）都有自己专有的身份与能力模型，不能作为通用管理协议的直接基座（§3.1、§3.3）。
- **被否决选项**：
  - **把管理 Provider 注册进 `ctx.subagents` / `ctx.llm` / `ctx.skills` / `ctx.web`**：这些注册表的身份、能力位与生命周期语义务于「执行子代理 / 模型调用 / 技能发现 / web 访问」，与资源配置管理无关；强行并入会让移除语义、能力校验与事件含义错位（各面事实见 §3.1）。
  - **在宿主新增一个全局 `resourceManagers` 服务**：本票不写实现，而且宿主没有统一资源身份 / 层模型；最小落点在 atelier；除非未来有多个 bundle 需要共享同一管理协议，才另开架构票考虑升级为宿主服务。
  - **复用 `AgentSourceProvider` 并临时加写方法**：现有契约只承诺只读 `listEntries` / `readDocument`（`src/contract/providers.ts:95-122`）；加写会改变来源适配器的信任 / 能力边界，且只覆盖 Agent 定义来源，不覆盖模型条目、别名、提示词组态等 atelier 资源。若要覆盖 Agent 定义的默认管理方，更合适的是另立可选的管理协议并用适配器把来源 Provider 包装成管理 Provider，而不是改变来源 Provider 的语义。

### 4.2 插件如何声明「可管理某资源配置」：推荐协议与能力位

**推荐：在 atelier 契约层定义显式管理 Provider 描述与能力位；注册时声明，不靠方法探测；按资源种类 / 作用域限定可管理范围；移除通过 atelier 注册表通知，绑定资源进入 `unlinked`。**

下述形状为**推荐语义与字段集合**，最终字段名归 #232 冻结：

```text
managementProvider = {
  id: string                 // 稳定身份，与 LLM provider 路由字符串、AgentSourceProvider id 区分
  apiVersion: number         // 与 atelier 管理服务契约版本比较；不匹配按缺失能力处理
  capabilities: {
    manageConfig: boolean    // 硬门禁：不声明即不承接任何资源配置管理
    atomicApply?: boolean    // 写操作是否可保证单资源原子提交（决定能否承接写面）
    revision?: boolean       // 能否提供稳定 revision / 前置 base（决定 invert 等非幂等操作）
    unlink?: boolean         // 是否支持按同一不变量执行 unlink
    stream?: boolean         // 可选：是否提供流式观察 / 进度；非必需
  }
  resources: readonly ResourceKind[] // 声明可管理哪些资源种类（或按 kind 的能力映射）
  scopes?: readonly ScopeKind[]       // 声明可管理的作用域（project / user / agent 等）
  // 方法（read / apply / unlink / 可选 stream）只在能力位允许时被调用
}
```

- **显式能力位而非方法存在性**：#232 已要求显式能力位；宿主 `SubagentProvider` 以 `capabilities` 在调用前校验（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:657-678`）也是先例。若 Provider 只实现读方法或拒写方法，不得据此被路由为可写；必须看声明。若声明了 `manageConfig` 但缺少 `atomicApply` / `revision`，应根据操作要求拒绝（尤其非幂等 `invert` / 需要 base 的写），而不是回退本地代管。
- **能力位的软硬分级**：参考 atelier `planSummonStart` 的取向（`src/control/summon.ts:82-121`）与宿主 web `ready?()` 可选查询（`.vendor/deepseek-harness/packages/web/web/src/types.ts:136-145`）：`stream` 可缺省并降级为一元终态响应；`manageConfig`、所需写能力、`revision`（对 base 操作）是硬约束，缺失即拒绝 / 不满足管理资格，不得静默丢失。
- **资源种类与作用域必须显式**：宿主的 Provider 都是面内专属（`SubagentProvider` 只管子执行，`SkillProvider` 只管 skills，LLM adapter 只管模型调用）；没有任何面内 Provider 默认管理其他资源。若管理 Provider 只声明 `manageConfig: true` 而不限定 `resources` / `scopes`，就会把「注册了 Provider」误当「接管全部资源」，与 map #230 的归属规则冲突。建议至少声明资源种类列表（或 per-kind 能力映射）；是否进一步细到单资源由 #232 决定。
- **版本不匹配处理**：沿用 atelier `applyProviders` / `isAgentProviders` 的约定——服务 key 与 `apiVersion` 不匹配视为缺少可用契约，不猜测形状（`src/dsh/host/providers.ts:63-85`）；Provider 对象自身也可携带与 atelier 服务匹配的 API 版本（`src/contract/providers.ts:18-19`）。
- **注册 / 移除生命周期**：以 `ctx.effect` 或注册表返回的 disposer 挂在插件 fiber / Provider 行上；重复 `id` 拒绝并中止已构造的控制信号（参考 atelier `registerAgentProvider`，`src/providers/registry.ts:28-54`）；移除通知通过注册表 `onChange` / 专用事件发出，消费方重新读取或把绑定该 Provider 的资源标记 `unlinked`。宿主 `subagent/provider-removed` 的先例是「移除阻止新启动，但不撤销已返回给 holder 的已接受运行」（`.vendor/deepseek-harness/packages/subagent/subagent/src/index.ts:591-597,611-614`）；管理写面应据此明确在途操作的失败 / 未知语义，不能自动写本地副本。
- **失败 / 未知语义**：Provider 写失败或 I/O 结果未知必须如实回传失败 / 未知，不得伪装成功后再回落本地代管；可参考 storageDomain 对 `unknown-state` 的隔离处理（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:287-313`；`.vendor/deepseek-harness/docs/subsystems/storage.md:104`）与 #229 推荐的「已绑定 Provider 失败不写本地副本」。
- **被否决选项**：
  - **靠方法存在性探测能力**（`typeof provider.write === 'function'`）：被 #232 明确排除；方法存在不代表能原子写或能提供 base，仓库 `shape-rule` 也要求这类结构探测 fail-closed（`scripts/checklist/shape-rule.mjs:1-20`；`docs/agents/harness-facts.md:43`）。
  - **照搬 LLM adapter 的「可选方法覆写」作为管理能力**：LLM 这是模型调用契约的便利，不是管理能力协商；管理写面的归属 / 原子性 / 基线必须能被消费方在调用前查询。
  - **用 AgentSourceProvider 的 `trust` / `rank` / `format` 充当管理能力**：这些字段只服务发现源的合并与格式（`src/contract/providers.ts:102-122`），不表达写入、原子性或修订。
  - **由 Provider 在写失败时自行把状态落到本地代管**：制造两份真相，违反归属规则；应由 atelier 状态机进入失败 / `unlinked` 并拒绝后续写入，或走显式迁移决定。

### 4.3 资源身份 / 绑定与系统提示词归属

**推荐：由 atelier 定义资源身份 = `{ resourceKind, resourceKey, scope }`（scope 至少含项目根 / 用户 home 的层语境），绑定记录持久化在 atelier 层文件（`management: { kind: 'generic' | 'provider', providerId? }`），随资源层一起被用户可读、可迁移；宿主 prompt registry 只作为系统提示词的交付 / 注册目标，不作为可管理的 Harness 资源表。**

- **资源身份必须 atelier 自建**：宿主没有跨面资源键或资源注册表（§3.3）；宿主面内的 name / id 语义互不相同，且 prompt section 的 `ScopeKey` 是运行时对象身份（`.vendor/deepseek-harness/docs/subsystems/scope.md:11-16`），不能持久化。atelier 可按已有层 / 资源键模型定义 `{ kind, key, scope }`，并把 `cwd` 项目软边界归一沿用既有控制面的 `normalizeEndpointCwd` / 项目根解析思路（`src/control/endpoint.ts:227,237,250` 等处）。具体资源键与作用域枚举由 #236 / #232 定。
- **绑定记录的位置**：推荐放在 atelier 层文件（与资源同层或单独的 atelier 状态层文件，名称与形状由 #231 / #232 定），随 `project-dsh` / `user-dsh` 的层优先级解析，首个声明层胜出（同 `src/catalog/alias-registry.ts:125-177` 的合并规则）。这样绑定可被人阅读 / 版本控制，可随项目迁移，且与现有写面共用原子写 / 读回 / 失效协议。不要把绑定只放在宿主 `storageDomain`：它是 host-global、无项目层（§3.4）。
- **系统提示词归属的落地建议**：
  - 若 map #230 所说的「系统提示词 Harness 资源」是 atelier 自己要管的提示词来源（例如 agent 定义正文、模型 `sysPrompt`、或将来的 atelier prompt 文件），那么资源身份与绑定建在 atelier 层文件上；写入后由 sink 调 `scope.systemPrompt.section(...)` 注册，宿主负责装配 / 投递 / 会话提交（`src/assembly/sink.ts:80-100`；`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:550-568,696-835`）。宿主 registry 没有持久状态可损，卸载恢复由插件的 effect 生命周期与下一轮装配决定。
  - 若「系统提示词 Harness 资源」被理解为宿主 prompt registry 里的 section（例如部署 persona prefix / suffix 或第三方插件 section），则**不能**作为通用管理方可选的资源：宿主没有枚举 / 读取 / 修改他人注册的 API（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:134-220`）；部署 persona 配置属于 profile 配置（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:494-536`）；第三方注册属于各自插件 fiber；atelier 只能在自己 scope 注册同名覆盖或释放自己的注册。是否把「本 bundle 注册的 section 名」记作可管理资源，需要 #232 / #236 先定义，且范围仅限 atelier 自有注册（其 ledger 已知，`src/assembly/sink.ts:80-122,127-145`；`src/dsh/host/prompt-preview.ts:499`）。
  - 与模型 API Provider 无关：宿主 `ctx.systemPrompt` 与 `ctx.llm` 分开（§3.5），因此系统提示词资源的默认管理方与模型提供方（接 API 的）没有推导关系，符合 map #230 的已定前提。
- **Provider 变更 / 移除的绑定状态机（推荐，沿用 #229 §4.2）**：读取时对比持久绑定 `providerId`（及必要时 `apiVersion`）与 atelier 注册表中当前可用的管理 Provider；缺失 / 身份变化 / 明确拒绝管理 → 该资源状态 `unlinked`：保留旧状态数据但不再视为生效，写操作拒绝（直到显式重绑，而本图暂不支持重绑），读面可展示。无绑定且没有任何 Provider 声明管理时，才落 `management.kind: 'generic'` 由内置通用管理方承接。已绑定 Provider 不可用 / 拒绝时不得写本地副本。
- **观察 Provider 变更的落点**：首选 atelier 管理注册表的 disposer / `onChange`（模式同 `agentProviders`，`src/contract/providers.ts:141-145`；`src/providers/registry.ts:22-24,47-63`）；如果某个管理 Provider 同时以宿主插件形式存在，可以在 `src/dsh/host` 侧订阅宿主事件（§3.3）作为补充，但要处理各面事件语义差异（如 `system-prompt/change` 无过滤、`llm/adapters-updated` 无载荷、storage 无移除事件），且不能把宿主事件当作 atelier 自己注册表的一致来源。
- **被否决选项**：
  - **把宿主 `ctx.systemPrompt` 当资源注册表并尝试枚举 / 接管**：没有 API，且注册是 effect / scope 语义，不是持久资源；会打破插件卸载 / 重载与 session admission。
  - **用 Session ID / Agent 实例作为持久资源绑定键**：Agent scope 是运行时对象，Session 日志另有绑定模型（preset）；跨重启无法用对象身份；且会影响所有会话而非配置层。
  - **绑定存到 host storageDomain**：已绑定资源随项目 / 用户层变化，storageDomain 绑定在 `$DSH_HOME` 单根且无层合并（§3.4）；会导致项目移植 / 共享时绑定丢失或错挂。

### 4.4 KV 缓存 / 持久化：`storageDomain` 还是 atelier 层文件

**推荐：内置通用管理方采用「atelier 进程内资源无关 KV 缓存 + atelier 层文件持久化」的分层；`ctx.storageDomain` 不作为默认真相源，也不在 v1 引入依赖。可把存储抽成 atelier 自己的 port，`LayerFileStore` 为默认实现；如未来出现非文件 / 跨进程需求，再评估 `HostStorageDomainStore` 适配器。**

| 方案 | 做法 | 优点 | 代价 / 判断 |
| --- | --- | --- | --- |
| **A（推荐）atelier 层文件 + 进程内 KV 缓存** | 资源状态与 `management` 绑定写 atelier 层文件；读面 / 缓存按 `(scope, layer, resourceKind, key)` 维护内存快照或延迟读取结果；写入走原子写 + 读回 + 失效 / 读令牌 | 保留项目 / 用户层优先级与人类可编辑原文；沿用现有 `atomicWriteFile` / `baseText` 冲突 / `invalidate` 纪律；无新宿主依赖、无 Zod 依赖；与 atelier 现有资源可共处同一文件或同层文件 | 需自建资源无关注册表、缓存失效、单写队列；跨进程仍是文件级竞争（用 base 检出），非事务 |
| **B `storageDomain` 作为唯一真相** | 用 `ctx.storageDomain.open` 声明 domain，用表 / global 存资源与绑定 | 宿主现成的 schema 校验、格式版本、单写链、持久化后事件；跨进程事件是宿主的未来方向 | host-global、非项目层、非原文文件；无 CAS / base；JSON 无跨进程锁；需 Zod 依赖与结构化宿主访问；与现有 `registry.yaml` / `agent.md` 形成两套真相；不采纳 |
| **C 双写：层文件真相 + storageDomain 缓存** | 每次文件写同步写 domain 缓存；读取优先缓存 | 看似兼顾持久缓存与文件编辑 | 双重写入无事务、无 watcher 同步外部编辑、缓存失效复杂；收益仅是重启后缓存预热，而重建层文件读取成本可接受；不采纳 |
| **D 仅 Provider 自有状态用宿主存储** | 管理 Provider 自行决定如何持久化自己的状态；atelier 只保存绑定记录 | 尊重 Provider 自主与外部实现；atelier 不替 Provider 选存储 | 本就是 #232 推荐方向；但 atelier 自己的通用管理方与状态仍需 A 的层文件；宿主存储不能替代绑定记录 |

- **为什么 `storageDomain` 看似接近但不够**：它确实提供「版本、单写链、变更事件、持久化」这些票面点名的能力，且 base profile 默认挂载（§3.4）。但内置通用管理方要管理的是 atelier 跨项目 / 用户层、可被用户以文件编辑的资源；storageDomain 的 unit / table / record key 约束、全局位置、无层合并、无 CAS、无跨进程事件与无 watcher，使它无法承担「资源无关的 atelier 配置真相」。其格式版本不是内容 revision（`.vendor/deepseek-harness/packages/storage/storage-domain/src/spec.ts:34-76`），「单写链」只串行同一进程内的 domain 写入（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:1-10`），不能提供 #234 需要的 base / stale 拒写。
- **为什么保留进程内 KV 缓存**：atelier 已有 per-project-root 延迟加载 + `invalidate()` 的现成模式（`src/catalog/lazy-load.ts:1-9,36-61`；`src/catalog/alias-registry.ts:98-103,180-207`）；通用管理方可以把缓存键扩展到 `(scope, layer, resourceKind, resourceKey)`，在写操作成功、Provider 变更、外部 `invalidate` 时失效；无需持久化缓存（失败可重建）。若未来确有跨重启预热需求，可经 atelier 存储 port 接宿主或本地文件缓存，但不改变真相源与写纪律。
- **若 #232 最终决定引入宿主 storageDomain**：至少需要（本稿建议写成约束）① 明确它只承载 atelier 自己的状态且不替代层文件资源；② 接受新增 `zod` 依赖与宿主导入方式变化；③ 为根 / 项目作用域键设计与层合并单独裁决；④ 接受进程内事件与 JSON 无跨进程锁的边界，并在文档 / 能力位中声明；⑤ 不把 `DomainSpec.version` 当内容 revision 用于 base。按当前证据，这些代价换不来 v1 的必要收益。
- **被否决选项**：
  - **直接把 `ctx.storage` 的 backend KV 当通用存储**：宿主文档明确「product packages never touch backends directly」，domain 层才是唯一消费者（`.vendor/deepseek-harness/docs/subsystems/storage.md:5,114-147`）；绕开 domain 会失去 schema / 版本 / 事件语义。
  - **把 `ctx.settings` 当通用 KV**：它只投影插件 Config 表单，不是按资源 / cwd 存任意状态的存储（`.vendor/deepseek-harness/docs/subsystems/settings.md:5-13,104-158`）。
  - **把资源状态写入 Session 日志**：session persistence 是模型可见事件日志专属 seam，storage 明确只管非 session 日志（`.vendor/deepseek-harness/docs/subsystems/storage.md:5`）；混用会进入模型可见 / 历史重放语义。

### 4.5 内置通用管理方的最小落点与能力位

**推荐最小落点（仓内为主，宿主只做接线）**：
1. **契约层 `src/contract/`**：新增管理协议 DTO（资源身份 / 种类 / 作用域、管理 Provider 描述与显式能力位、绑定记录、`unlinked` 状态、操作结果映射到既有 `WriteReport` / 诊断词汇的最小公共形状）。契约域零外部 import、无函数 / 环境读取 / schema 语言（`src/contract/AGENTS.md:7,69-76`；`docs/README.md:111-116`）；服务 key 常量可放 `src/contract/service-keys.ts`（现有常量表见 `src/contract/service-keys.ts:1-38`）。
2. **atelier 领域层（推荐新增一个能力域，如 `src/management/`；若追求最小改动也可先落为 `src/control/` 子模块）**：管理 Provider 的 plain-object 注册表（`apiVersion`、按 `id` 去重、注册返回 disposer / 控制 signal、`list`、`onChange`，模式照 `src/providers/registry.ts:19-64` 与 `src/contract/providers.ts:124-145`）；以及内置通用管理方实现（管理资格判定、绑定路由、资源无关 KV 缓存、通过层文件 port 读写、失效）。不要把内置通用管理方的逻辑放进 `src/dsh/host/`（那里只是 Cordis 接线，见 `src/dsh/host/core.ts:2-8` 的职责说明）。
3. **宿主接线 `src/dsh/host/`**：由 atelier 的某一行（可扩展 core 行或新增独立行）用 `ctx.effect(() => ctx.provide(SERVICE_KEY, registry))` 提供 plain-object 管理服务，第三方 / atelier 自有 Provider 行通过 `inject` 消费（模式同 `src/dsh/host/core.ts:35-36`、`cordis.patch.yml:17-20`、`src/dsh/host/providers.ts:52,74-85`）。若希望进入 `Service.listService` / 拥有 `Config` schema，可在 `src/dsh/host/` 写成 `Service` 子类（ADR-0004 允许），但这不是 v1 必需；选 plain object 也意味着 `inspect` 目录看不到它（`docs/agents/harness-facts.md:16-18` 的已知现象），不影响 `inject` 与运行时消费。
4. **服务 key 命名**：宿主已占用 `agents` / `agentTeams` / `agentPresets` / `agentDefaultModel` / `agentLoop` / `skills` / `tools` / `commands` / `systemPrompt` / `compaction` / `subagents` / `storage` / `web` / `webServer` / `workspaceFiles`（`docs/agents/harness-facts.md:21`）；atelier 已有 `agentRegistry` / `aliasRegistry` / `agentControl` / `agentAssembly` / `agentProviders`（`src/contract/service-keys.ts:12,21,29,38`；`src/contract/providers.ts:16`）。新 key 应避开以上且语义明确（例如 `agentResourceManagers` 或 `agentManagement`，最终名称由 #232 / 实现票冻结）；不要复用宿主已占用 key 或 `provider` 这类过载词。
5. **持久化端口**：默认 `LayerFileStore` 复用 atelier 现有层解析与写面纪律（原子写、读后校验、base 冲突、失效）；写操作需补一个进程内单写队列（现有 `applyRegistryEdit` 未提供，`src/control/registry-edit.ts:43-75`；可参考 per-scope 队列 `src/assembly/sink.ts:50-76`）。内存缓存默认进程内、可重建；不默认持久化。

**内置通用管理方应实现的能力位（推荐）**：它是同一个管理契约的默认实现，字段语义与外部 Provider 一致；作为 fallback 时不需要 `providerId` 绑定，或持久化 `management.kind: 'generic'`。
- `apiVersion`：与 atelier 管理服务契约匹配。
- `capabilities.manageConfig: true`：它承接未绑定 / 未声明可管理的 atelier 文件资源。
- `capabilities.atomicApply: true`：前提是接入已有单文件原子写 + 写后读回（`src/control/writes.ts:177-203`）；若写面跨多个文件，只承诺逐文件报告，不承诺跨文件事务（与 #229 / map #177 一致）。
- `capabilities.revision: true`：以层文件原文 / 稳定读集摘要作为 base 来源（现有 `baseText` 冲突判断见 `src/control/writes.ts:161-170`），不要用 storageDomain 格式版本。
- `capabilities.unlink: true`（若 #232 / #233 把 unlink 纳入通用协议）：只对 atelier 文件管理的资源按约束执行，不触碰宿主 prompt registry 的他人注册。
- `capabilities.stream: false`（v1 默认）：一元终态结果权威（对齐 #229）；若将来 RPC stream 需求进入 #234，再按能力位增强。
- `resources` / `scopes`：声明覆盖 atelier 所有文件型可配置资源；资源种类枚举由 #236 / #232 冻结，不要由通用管理方硬编码宿主资源名。

**宿主侧最小改动：无。** 在 v1 不需要宿主新增 Provider 注册表、storage 服务或事件；只需保持 atelier 现有行 / 服务接线方式与可选宿主服务读取（参考 `src/dsh/host/fs.ts:4-14` 的 optional service 模式）。若未来第三方 bundle 要注册管理 Provider，它需要能访问 atelier 提供的 plain-object 服务（通过 `inject` 或宿主可见服务）；这属于跨 bundle 依赖设计问题，不是 v1 内置通用管理方的阻塞。

**被否决选项**：
- **把管理 Provider 注册表 / 通用管理方实现放进宿主 `packages/`**：宿主没有通用资源模型，且本仓不是 DSH 上游仓库；改变宿主需要另开上游票与升级 pin，超出本图。
- **把通用管理方实现成宿主 `storageDomain` 的薄封装**：继承 §4.4 的全部不匹配（全局位置、无 CAS、无层合并、zod 依赖）。
- **让内置通用管理方也要求一个 `providerId` 并注册成普通 Provider**：会增加一个必须存在的注册顺序依赖；它可以实现同一协议以保持语义一致，但应由 atelier 内置提供、作为无绑定时的默认，而不是外部插件行。

### 4.6 与模型 API Provider 的边界

**推荐：管理 Provider 使用独立注册表与独立身份，绝不由 atelier 模型条目的 `provider` 字符串或宿主 LLM 路由 id 推导；两者可在同一插件中并存但分别注册、分别声明能力。**

- 模型 API Provider 负责模型调用：`ctx.llm` 路由 -> adapter -> stream / 模型元数据 / 重试策略等（`.vendor/deepseek-harness/packages/llm/llm/src/index.ts:184-285,376-457`）；它不接触资源配置、组态选择、绑定或提示词 source 文件。宿主 `systemPrompt` 服务也不依赖 LLM provider（§3.5）。
- 管理 Provider 的移除 / 变更观察用管理注册表（§4.2 / §4.3）；LLM 的 `llm/adapters-updated`、`llm/models-updated` 只用于模型可用性 / 目录刷新，不应把模型路由下线等同为管理归属 `unlinked`。
- 如果未来资源是「模型路由的配置」（例如模型条目的某个字段），仍然由管理协议处理；模型 API provider 只是该资源中 `provider` 字段指向的外部标识，不是管理方。
- **被否决选项**：用 LLM route 字符串兼作 `management.providerId`；用 `ctx.llm.listProviders()` 判断资源是否被管理；因为管理 Provider 注册了同名 id 就认为它拥有某模型路由资源。

## 5. 推荐契约与规则（规范级）

- **H1（无宿主通用管理面）**：不假设宿主存在配置管理 Provider 注册表、资源键、绑定存储或 `unlinked`；管理协议与注册表在 atelier 侧定义，契约类型落 `src/contract/`，实现不得 import 宿主包。
- **H2（注册生命周期）**：管理 Provider 注册必须是 effect-scoped、返回 disposer、按稳定 `id` 去重、带 `apiVersion`；移除触发注册表通知；重复 / 版本不兼容拒绝且不部分注册。
- **H3（显式能力）**：声明 `manageConfig` 及操作所需能力（至少 `atomicApply`、`revision`、`unlink`，可选 `stream`），并声明可管理资源种类 / 作用域；不得用方法存在性推测能力；硬能力缺失必须拒绝，不静默降级或回退本地写。
- **H4（绑定与 unlinked）**：绑定记录随资源层持久化在 atelier 层文件；读取按层优先级解析；已绑定 Provider 缺失 / 身份变化 / 不可用 / 拒绝管理 → `unlinked`（保留旧状态但不生效、写拒绝、读面可见）；只有无绑定且 Provider 未声明管理时才由内置通用管理方承接；已绑定 Provider 失败不得写本地副本。
- **H5（系统提示词）**：宿主 `ctx.systemPrompt` 是注册 / 装配目标，不是可管理资源表；atelier 管理自己的来源文件与 scope 注册（`section` 返回的 disposer 归 atelier effect），不得假设可枚举或接管其他注册；部署 persona 配置不由 atelier 管理。
- **H6（持久化落点）**：真相源是 atelier 层文件；KV 缓存为进程内、可重建、写后 / Provider 变化 / 显式失效时清除；写入沿用单文件原子写 + 写后读回 + base 冲突 + 缓存失效 + 读令牌只推进一次；进程内写操作需串行化（补单写队列）；不承诺跨文件事务。
- **H7（不采用 storageDomain 作默认）**：不以 `ctx.storageDomain` 承载 atelier 资源状态或绑定；若未来做辅助 / Provider 私有存储适配，必须显式声明其 host-global、无层合并、无 CAS、进程内事件、无跨进程锁与依赖代价，且不得成为第二份真相。
- **H8（模型 API 边界）**：管理 Provider 身份与 LLM provider 路由字符串、`AgentSourceProvider` id、Subagent provider name 分开；管理变更事件与 LLM `llm/adapters-updated` / `llm/models-updated` 分开。
- **H9（宿主事件只作补充）**：若订阅宿主事件观察 Provider 变更，需逐面处理其载荷 / 过滤 / 异常语义（§3.3）；atelier 自己的注册表 `onChange` / disposer 才是管理归属的权威观察面。
- **H10（实现验证方向）**：可选宿主服务（`storageDomain`、`systemPrompt`）缺失时按可选处理；测试应覆盖 effect 释放、重复注册、能力缺失拒绝、Provider 移除后 `unlinked`、文件层 base 冲突与读回失败语义，不能依赖宿主 storage 写链来提供管理写面的串行性。

## 6. 对阻塞裁决票的输入

**给 [#232（阻塞）：资源无关的管理归属原语与默认管理方]**
- 宿主事实：没有通用管理 Provider 注册面 / 能力位 / 绑定 / `unlinked`（§3.1-§3.3）；#232 需要定义 atelier 自己的协议与注册表，最小落点按 §4.5（contract + atelier 领域 + host 行接线）。
- 推荐能力位与注册 / 移除语义见 §4.2、§5 H2-H4；尤其：显式 `manageConfig` / `resources` / `scopes`，硬能力缺失拒绝，Provider 移除不自动回退本地写。
- 「系统提示词绑定 Harness 资源」需要先厘清所指：宿主没有系统提示词资源注册表，只有 by-scope effect 注册与会话提交投影（§3.3）；若指宿主 prompt registry，则无法作为通用可管理资源；若指 atelier 提示词来源文件，则可归入 atelier 层文件资源、默认内置通用管理方。建议 #232（或先行澄清到 #236）把该映射写进裁决。
- 默认管理方映射：宿主不提供任何默认；atelier 现有唯一来源 Provider 是只读 `AgentSourceProvider`（§3.1）；模型条目 / 别名 / 提示词组态等没有外部 Provider 时只能由内置通用管理方承接。不要复用 LLM adapter 或 `AgentSourceProvider` 的既有能力模型来推断管理能力。
- 绑定存储落点建议：atelier 层文件（§4.3 / §4.4）；不要把绑定放进 `storageDomain` 或 Session 日志。
- 宿主事件观察只在 Provider 同时是宿主插件时补充；管理注册表自有 `onChange` 是主通道（§3.3）。

**给 [#233：unlink entry 安全与成员关系缺口]**
- 宿主没有 unlink / 成员关系原语；执行入口只能在 atelier 写面或管理 Provider。
- 系统提示词的「unlink」不能等同于删除宿主注册：`section()` 的 disposer 只撤销自己的注册，dispose 后揭示同一 scope 链的下一 live 定义；只有当可见 scope 链没有该名 live 注册且 Session 曾提交该名时，装配才走 retirement 文本（`.vendor/deepseek-harness/packages/core/system-prompt/src/index.ts:544-568,719-751`）；不能撤销其他插件的 section，也不能修改已提交 Session 历史。若 unlink 只针对 atelier 自有注册，按 effect dispose 处理即可，无持久撤销记录可留。
- 对于 atelier 层文件资源，现行 `applyRegistryEdit` 的读→写区间没有显式单写队列（`src/control/registry-edit.ts:43-75`），#233 的安全不变量若包含并发 / 原子性，需要在实现时补进程内串行队列（可参考 `src/assembly/sink.ts:50-76`），并沿用 `atomicWriteFile` 写后读回（`src/control/writes.ts:177-203`）与 base 冲突检查（`src/control/writes.ts:161-170`）。
- Provider 管理的 unlink 必须遵守同一不变量；Provider 失败 / `unlinked` 时拒绝，不写本地副本（§4.2 / §5 H4）。

**给 [#234：组选择写面、ALL 原语、基线与流式]**
- 宿主没有资源写面的传输 / base 原语可直接复用：`storageDomain` 没有 CAS / expected revision，格式 `version` 不是内容 baseline（§3.4）；不要把它映射为 `stale-plan` 的基础。
- `domain/changed` 是持久化**之后**的进程内通知，不是写进度流，也不支持跨进程推送（`.vendor/deepseek-harness/packages/storage/storage-domain/src/events.ts:1-7,36-47`；`.vendor/deepseek-harness/packages/storage/storage-domain/README.md:139-146`）；不能作为写面 committed 帧或跨端流。
- 推荐写面仍以 atelier 自己的 plan → apply / base / 单文件原子写 / 写入后失效 + 单回读为准；管理 Provider 的 `atomicApply` / `revision` / 可选 `stream` 能力位（§4.2）与之对接，缺失即拒绝而非降级成本地写。
- 若为了单写串行性考虑 `storageDomain`：它只串行同一进程内同一 domain 的写入（`.vendor/deepseek-harness/packages/storage/storage-domain/src/domain.ts:1-10,287-305`），且并不写 atelier 的层文件；建议在 atelier 文件写面自建队列，不为此引入 storageDomain。

**给 [#235：组选择读面字段与浏览器 DTO]**
- 宿主 prompt registry 没有枚举全部注册的 API（`.vendor/deepseek-harness/docs/subsystems/system-prompt.md:134-220`）；atelier 的 prompt preview 也是靠 `assemble()` + 自己的 ledger（`src/dsh/host/prompt-preview.ts:223-260,499`），不能从宿主拉取「系统提示词资源列表」。
- `management` / `unlinked` 等归属事实只能来自 atelier 持久化状态与 atelier 管理注册表；宿主不提供资源管理元数据；`system-prompt/change` 为全局无过滤事件，不足以支撑 per-resource 失效粒度（§3.3）。
- 若管理 Provider 同时提供事件，DTO 可携带 Provider 声明的可用性 / `unlinked` 结果，但需在 #235 明确字段与读面落点；不要假设宿主事件能给出资源级的 `members` / `active`。

**相关参考票**
- [#236](https://github.com/Golandro/dsh-agent-atelier/issues/236) 的资源盘点可引用本稿 §3.1-§3.3 的宿主注册面与归属事实；[#238](https://github.com/Golandro/dsh-agent-atelier/issues/238) 的读面投影可引用 §3.3 的「无枚举 API / prompt 变更广播粒度」事实。

## 7. 未决问题

1. **「系统提示词 Harness 资源」的精确所指**：是 atelier 侧提示词来源文件（agent 定义正文 / `sysPrompt` / 新 prompt 文件），还是宿主 `ctx.systemPrompt` registry 中的 section，还是部署 persona 配置？宿主没有统一的系统提示词资源键（§3.3）；这一映射直接决定 #232 的默认管理方映射，应由 #236 / #232 先澄清。
2. **管理 Provider 注册表落点**：采用 atelier plain-object 服务（`ctx.provide` / `inject`，模式同 `agentProviders`）还是 `src/dsh/host` 的 `Service` 子类（进入 `Service.listService`、带 `Config`）；跨 bundle 的第三方 Provider 如何获得服务 key；是否需要一个独立插件行。
3. **能力位粒度**：`manageConfig` 是全局布尔还是按资源种类 / 按单资源声明；`resources` / `scopes` 的最终枚举与命名；是否需要 `available()` / `writable` 这类动态查询字段（参考 web / credentials 先例）还是只靠操作失败码。
4. **「已绑定 Provider」与「Provider 注册的资源」的判定**：宿主只在面内提供归属标签（如 skills 的 `provider`），没有跨面资源 → Provider 映射；atelier 如何记录「资源由其 Provider 注册」、Provider id 是否跨 Bundle 稳定、与 `AgentSourceProvider` 的 `id` / `source` 关系。
5. **绑定持久化形状与层规则**：绑定与资源同文件还是独立状态文件；`management` 记录按整条首层胜出还是允许层间合并；项目层无项目根 / 只读层 / 损坏层的拒绝语义；是否允许没有对应资源的孤儿绑定及诊断。
6. **Provider 移除与在途操作**：移除时正在进行的写 / `invert` / `unlink` 是返回失败、未知还是参与 quiescence；是否沿用 subagent「移除不撤销已接受运行」先例；`unlinked` 时读面如何展示旧状态但不生效（归 #232 / #235）。
7. **单写队列与跨进程**：atelier 文件写面的进程内队列粒度（per-file / per-resource / per-scope）与多 Host 进程行为；跨进程冲突仍按 base 检出还是需要文件锁；与 #227 / #234 的最终写面语义对齐。
8. **是否在任何层使用 `ctx.storageDomain`**：若保留为可选适配器，是否接受新增 `zod` 运行期依赖与结构化宿主读取；若不保留，是否在文档中明确「atelier 不使用宿主 storage 栈」；若将来有非文件、host-global 资源，再另评估。
9. **系统提示词 section 的可管理范围**：是否只允许 unlink / 管理 atelier ledger 中自己注册的 section 名；如何避免把部署 persona 或第三方插件 section 误报为 atelier 资源；宿主 `system-prompt/change` 无 per-name 事件是否需要 atelier 在注册 / 释放时自行失效。
10. **服务 key 与命名冲突**：新服务 key、能力位名、`management` 字段名需避开宿主已占用 key 与 `provider` 一词的既有三义（来源 Provider / 管理 Provider / LLM 路由 provider），并在 GLOSSARY 中明确管理 Provider 词条（归 #232 / #235）。

## 8. LSP 记录与限制

- 本会话仅调用一次 LSP 工具：`lsp_symbols({ query: 'SubagentProvider' })` 失败，返回 `no LSP server is configured for this file type — add an entry to the lsp-actions servers table, or register an LSP provider on ctx.lsp`（错误来自 `ToolCallError`）。按 `AGENTS.md`「LSP first, honest fallback」与 `.agents/rules/lsp-userguide.md`，本稿声明无 LSP 覆盖并全部改用 `read` / `grep` 阅读源码与文档。
- 未使用 `lsp_diagnostics` / 补全 / 签名 / 内联提示：既无 LSP server，也无 TS/TSX 改动需要建立诊断基线。Markdown、`.vendor` 文档与 `.vendor` 源码本身也不在仓库 LSP 覆盖范围内。
- 行号核验时点：2026-12-25，本工作树基于 `1e32920`；宿主 `.vendor/deepseek-harness` 为 pin `22a53e17f6b4c38096bfa655da76c46f2f9887b3` 的硬链接农场（`.vendor/deepseek-harness/.dsh-vendor-pin:1`）。本稿只新增 `docs/research/` 下的 Markdown 文件，未修改任何 TS/TSX、`src/`、`test/` 或 vendor 内容；`docs/research/` 为冻结快照，不参与链接 / 锚点 / 裸路径扫描（`scripts/checklist/anchors.mjs:4-5`；`scripts/checklist/doc-utils.mjs:8,20-27`），因此无需更新文档索引或基线。
- 提交按仓库惯例使用项目式 commit message，且不带 AI 署名；未开 PR、未合并、未改动 GitHub 票据或评论。
