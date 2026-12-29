# Contract 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 `src/contract/` 的 30 个主条目：**Tier A 详写、Tier B 紧凑**，其余 Tier B 符号以四级标题收进所属主条目；条目写法见 [docs/README.md](../README.md) 的「reference 条目模板」。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。

> 权威顺序：类型与字段形状以 `src/contract/index.ts` re-export 的十一个模块为准（定义集中在 `src/contract/types.ts`、`src/contract/layers.ts`、`src/contract/registry-layers.ts`、`src/contract/registry-query.ts`、`src/contract/assembly.ts`、`src/contract/prompt-preview.ts`、`src/contract/prompt-preview-route.ts`、`src/contract/providers.ts`、`src/contract/diagnostics.ts`、`src/contract/locale.ts`、`src/contract/service-keys.ts`）；范围语义以 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 为准；预览数据来源以 [ADR-0009](../adr/0009-prompt-preview-data-source.md) 为准；诊断跨 wire 约定以 [ADR-0010](../adr/0010-diagnostic-wire-keys.md) 为准；领域布局与文档组织见 [ADR-0008](../adr/0008-domain-package-layout.md) 与 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)；逐文件映射与开发落点见 [src/contract/AGENTS.md](../../src/contract/AGENTS.md)。

## 条目模板

每个高频符号（按覆盖矩阵的 Tier A → Tier B 顺序选取）占一个二级标题小节，标题就是符号名本身。正文用中文为主、英文术语保留原文，固定八项，缺项写「无」而不是省略：

1. **一句话职责**：这个符号在系统里回答什么问题、不回答什么；一句话说清边界。
2. **定义 / 入口**：只写真实源码路径与公共出口（域公共入口、bundle 兼容入口或窄子入口）；不复制签名，不写行号。
3. **行为契约**：输入、输出、默认值、`null` / `undefined` 与布尔语义；字段或返回值逐项写清「有值 / 缺省 / 缺失」各代表什么；适用时标注 wire 与客户端适配器的映射。
4. **不变量与状态 / 生命周期**：跨调用保持不变的性质、缓存与失效时机、是否响应外部变化、哪些数据是同一代读取。
5. **错误与失败语义**：抛出、reject、错误 Union、数据化降级与 abort 的边界；哪些失败被吞成数据、哪些必须冒泡。
6. **扩展点**：注入依赖、注册表、服务解析与新增字段/路由的落点；以及不允许旁路的位置。
7. **示例或测试指针**：真实调用方路径与测试文件；不内联签名或教程式步骤。
8. **相关链接**：域 README、ADR、模块 AGENTS 与术语表。

## AgentDefinition

### 1. 一句话职责

一份已发现并成功解析的 agent 文档的只读内存模型，是 registry 交给所有下游消费者的规范形状；它不携带「解析失败」态，也不含任何编辑能力。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AgentDefinition`、`AgentOrigin`）、`src/contract/layers.ts`（`AgentSource`、`AGENT_SOURCE_RANK`）；经 `src/contract/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **实现构造**：`src/catalog/discovery.ts` 的 `buildDefinition` / `discoverDirectory`；frontmatter 解析在 `src/catalog/frontmatter.ts` 的 `parseAgentDocument`；内部容器在 `src/catalog/registry.ts`。
- **消费者**：`src/resolve/model-chain.ts`（经 `ChainResolutionInput`）、`src/control/document/compose.ts` / `src/control/session.ts` / `src/control/session-agent.ts`、`src/assembly/planner.ts`（经 `AssemblySession.agent`）、`src/client/chunks/list/rows.ts`。
- **可编辑字段类型**：`FrontmatterField` 同文件导出，运行时字段表在 `src/yaml/frontmatter-fields.ts`。

### 3. 行为契约

| 字段 | 语义 |
| --- | --- |
| `agentName` | 地址键：`<agent-name>` 目录名（kebab-case），**不是** frontmatter 的 `id`（`id` 被忽略并产生 advisory 诊断）；保留名 `default` 是内置 agent。 |
| `name` | 展示名：frontmatter `name`，缺省回退 `agentName`。 |
| `description` | 一行摘要：frontmatter `description`，缺省 `''`。 |
| `body` | frontmatter fence 之后的正文并 `.trim()`；无 frontmatter 时整篇 `.trim()`；fence 未闭合时 `body` 为 `''` 并报 `unparseable-frontmatter`。 |
| `modelOrder?` | 别名链（alias 名数组），先于 `model` 尝试。 |
| `model?` | 旧版直连 `provider`/`model` 链（`AgentModelTarget[]`）兜底。 |
| `requiredTools?` | 期望工具名；本域只警告不强制执行，解析成功时原样进 `toolFilter`。 |
| `skills?` | 预设技能名；存在性由其他层提示，本域不校验。 |
| `spawn?` | `'spawn' \| 'fork'`，文档声明的默认 flavor（调用点可覆盖）。 |
| `reasoningEffort?` | agent 级 effort 默认值（链项自身 effort 优先）。 |
| `color?` / `emoji?` | 可选展示属性（Agency 兼容）。 |
| `source` / `origin` | 胜出的发现根（`AgentSource`）；`origin` 仅 `bundled` 根为 `'built-in'`，其余 `'user'`。 |
| `providerId` | 该文档来自哪个 source provider。 |
| `extra` | 未识别的 frontmatter 键，保留原始文本值，供编辑器原样回写。 |
| `path` | 产出该定义的文档绝对路径。 |
| `digests` | 原始正文 `body` 的 UTF-8 字节 BLAKE3 双摘要：`entryETag` + `chunks: [{slot: 0, etag}]`（空正文为 0 字节单 chunk；入口 `b3s:` 前缀，详见 [ADR-0015](../adr/0015-blake3-prompt-digest.md)）。 |

- **布局**：固定为 `<root>/<name>/<name>.agent.md`；名字必须匹配 `AGENT_NAME_PATTERN`（kebab-case）；`default` 目录只在 `bundled` provider 合法；以 `.` 开头的目录直接跳过；provider 根下平铺的 `*.md` / `*.agent.md` 不注册，只产生 `misplaced-file` 诊断。
- **合并**：按 provider `rank` 升序扫描，每个 provider 内按 `name.localeCompare` 排序；同名 agent **先到先得**（`claimed` 集合），低 rank 胜出。
- **缺省**：缺失 frontmatter 合法，所有字段取默认值、整篇（trim 后）为 `body`；未知 frontmatter 键进 `extra`；`id` 键被忽略并产生 advisory 诊断 `unexpected-id`；`modelOrder` 与 `model` 都为空时产生 advisory 诊断 `no-model-order`。

**`FrontmatterField`**：可经字段表单编辑的 frontmatter 字段名联合，定义在 `src/contract/types.ts`；字段表、成员与契约细节见 [yaml.md 的 FrontmatterField 条目](yaml.md#frontmatterfield)。

### 4. 不变量与状态 / 生命周期

- **不可变数据**：无方法、无状态、无生命周期回调；registry 合并后的 `AgentDefinition` 不原地修改。
- **地址即路径**：身份来自目录名与发现根，不来自 frontmatter；改文档内容只能经 control 写面重建新定义，再经 registry 重扫生效。
- **同代扫描**：定义与诊断来自同一次记忆化扫描，直到该作用域 key 的 `invalidate(key)` / 全清 `invalidate()` 或 provider 变化才换代。

### 5. 错误与失败语义

- **软诊断跳过**：frontmatter 解析有 `problems` 时产 `unparseable-frontmatter` 诊断（`message = problems.join('; ')`，无 `messageKey`），不产出定义；其余使 agent 不可见的 code 是 `invalid-agent-name`、`reserved-id`、`missing-document`、`misplaced-file`。
- **trusted 根抛错**：`bundled` 根上任何非 advisory 诊断立即抛 `AgentDocumentError`（message 带 code 与原文），内置资产损坏显式暴露；`unexpected-id` 与 `no-model-order` 是 advisory，即使在 trusted 根也只记诊断、agent 仍可见。
- **provider 失败冒泡**：provider 的 `listEntries` / `readDocument` 抛错向上传播为扫描失败，失败结果不缓存。

### 6. 扩展点

- 新增字段：先在 `src/contract/types.ts` 加字段，再同步 `src/catalog/frontmatter.ts` 解析、`src/yaml/frontmatter-fields.ts` 表与 control 写面；`FrontmatterField` 变化必须同改字段表与 wire。
- 新增来源：在 `src/contract/layers.ts` 的 `AGENT_SOURCE_RANK` 加键与 rank（`AgentSource` 从表键派生），并注册 provider（契约变更）；不修改 discovery 的读取流程。
- 不允许旁路：consumer 不得绕过 registry 直接读磁盘构造 `AgentDefinition`。

### 7. 示例或测试指针

- 实现与消费者：`src/catalog/discovery.ts`、`src/catalog/frontmatter.ts`、`src/catalog/registry.ts`、`src/control/document/compose.ts`、`src/control/session-agent.ts`、`src/client/chunks/list/rows.ts`。
- 测试：`test/discovery.test.ts`、`test/frontmatter.test.ts`、`test/registry.test.ts`、`test/agent-catalog.test.ts`、`test/agent-assembly.test.ts`、`test/control-session.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-文档](../learn/README.md#agent-文档)
- [contract README](../contract/README.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)、[catalog README](../catalog/README.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0015 摘要与内容令牌](../adr/0015-blake3-prompt-digest.md)、[GLOSSARY](../../GLOSSARY.md)

## ModelDefinition

### 1. 一句话职责

`registry.yaml` 中一个真实模型条目在两层合并后的读模型；`ModelDeclaration` 是它在单个层文件里未合并的原始声明。它不包含运行时健康，健康是 resolve 域的独立投影。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`ModelDeclaration`、`ModelDefinition`、`ModelRoute`、`AliasRegistrySourceRef`）、`src/contract/registry-layers.ts`（`AliasRegistrySource`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/registry-file.ts`（解析/校验）、`src/catalog/alias-registry.ts`（合并、分组折叠、内置合成）。
- **消费者**：`src/resolve/model-chain.ts`、`src/catalog/model-entry.ts`、`src/control/resolve.ts`、`src/control/session.ts`、`src/control/session-agent.ts`、客户端模型/别名详情。

### 3. 行为契约

| 字段 | 语义 |
| --- | --- |
| `modelName` | `models:` 下的键；alias 指向的名字；内置合成条目名为 `dsh-default`。 |
| `provider` / `model` | 扁平的精确路由对（与旧版 `AgentModelTarget` 同写法，无嵌套）。 |
| `sysPrompt?` | 该模型专属 system prompt（装配通道 ①）；缺席或空字符串都不产生 `atelier:model-sys` 行。 |
| `available` | 行级可用开关，默认 `true`；`false` 在链解析中被跳过（skip reason `unavailable`）。 |
| `modelGroup?` | 模型级开关与账本聚合键；缺省等于自身 `modelName`。 |
| `effort?` | 该 `provider`+`model` 行的 reasoning effort；由解析引擎按 `modelName` 注入链项，调用方 override 仍优先。 |
| `source` | `AliasRegistrySource`（由 `ALIAS_REGISTRY_SOURCE_ORDER` 派生：`project-dsh` / `user-dsh` / `built-in`）；`path?` 与 `source` 共同继承 `AliasRegistrySourceRef`。 |
| `synthesized?` | 仅内置默认对合成的隐式条目为 `true`。 |
| `path?` | 声明所在层文件绝对路径；内置（含合成）条目缺席。 |
| `digests?` | 生效 `sysPrompt` 的 UTF-8 字节 BLAKE3 双摘要（`entryETag` + `chunks`）；`sysPrompt` 缺席或空串时本字段缺席（无 chunks / 无 entry ETag），详见 [ADR-0015](../adr/0015-blake3-prompt-digest.md)。 |

- **层序**：`project-dsh`（`<projectRoot>/.dsh/agents/registry.yaml`）先于 `user-dsh`（`$DSH_HOME/agents/registry.yaml`，默认 `~/.dsh`），顺序唯一来自 contract 的 `ALIAS_REGISTRY_SOURCE_ORDER` / `ALIAS_REGISTRY_LAYER_SOURCES`；无 `cwd` / 无项目根时只有用户层。同名**先出现层**胜出，列表保持层序。
- **布尔严格**：`available` 只接受 YAML 字面量 `true` / `false`；写 `yes` / `no` 或带引号字符串触发 slot `modelAvailableMustBeBoolean` 并丢弃整层。
- **分组折叠**：同一 `modelGroup` 内任一条目 `available: false` 时，组内其他条目被读成 `false`；条目不删除、不重排、其余字段不变，引擎仍逐条目判定。
- **保留名 `dsh-default`**：用户/项目层声明该名触发 `modelNameReserved` / `aliasNameReserved`，整层丢弃。
- **内置 `dsh-default`**：仅当宿主默认对可读（`agentDefaultModel.currentSelection()` 返回非空 `provider`/`model`）时在每次 load 末尾追加：已有同路由条目则追加指向该 `modelName` 的内置 alias；否则合成 `dsh-default` 条目（`available: true`、`synthesized: true`）并让内置 alias 指向它；默认对不可读则不发明路由。

#### ModelDeclaration

单层文件里未合并的原始模型声明：`ModelDeclaration extends ModelRoute`，保留 `modelName`、`sysPrompt?`、`available`、`modelGroup?`、`effort?` 与继承的 `provider` / `model`。没有 `source` / `path` / `synthesized`（层快照在层级携带 `source` 与 `path`），也不含分组折叠后的结果；`available` 缺省为 `true`，非法非布尔值使整层被拒。

概念见 [模型与别名 · 模型条目](../learn/models.md#模型条目)。

### 4. 不变量与状态 / 生命周期

- **每次 load 重读默认对**：没有 watcher；`invalidate(key?)` 触发该 key 或全部 key 的下一次 load 并重新调用 `readDefaultPair`。
- **失败整层丢弃**：语法或模式错误都使整层 `{models:[], aliases:[]}`，绝不半合并（详见 `AliasDiagnostic`）。
- **纯数据**：无方法、无缓存字段；`AliasRegistrySnapshot.models` 是只读数组。

### 5. 错误与失败语义

- 解析/校验失败不抛：`readRegistryLayer` 返回 `{ok:false, failures}`，由 registry 转成 `AliasDiagnostic` 并整层丢弃。
- 语法问题 > 0 只产一条 `unparseable-registry`（无键）；否则每个模式问题一条 `invalid-registry`（带 `messageKey`/`params`）。
- 层文件读取返回 `undefined`（缺失）按空层处理、无诊断。

### 6. 扩展点

- 新字段：先改 `ModelDeclaration` / `ModelDefinition`，再同步 `src/catalog/registry-file.ts` 校验槽位、`src/catalog/alias-registry.ts` 合并/折叠与 `src/contract/diagnostics.ts` 的 `invalidRegistry` 槽位。
- 新层：在 contract 的 `src/contract/registry-layers.ts` 扩展 `ALIAS_REGISTRY_LAYER_SOURCES`（`ALIAS_REGISTRY_SOURCE_ORDER` 由它加末尾 `built-in` 派生；类型从表派生），并同步 `src/catalog/alias-registry.ts` 的路径表；若新增的是非文件来源，再调整 `registry-layers.ts` 的完整来源顺序推导。消费方只按快照顺序读，不自行排序。

### 7. 示例或测试指针

- 实现与消费者：`src/catalog/registry-file.ts`、`src/catalog/alias-registry.ts`、`src/resolve/model-chain.ts`、`src/catalog/model-entry.ts`。
- 测试：`test/alias-registry.test.ts`、`test/registry-file.test.ts`、`test/resolve-model-chain.test.ts`、`test/model-entry.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)、[contract README](../contract/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0015 摘要与内容令牌](../adr/0015-blake3-prompt-digest.md)、[GLOSSARY](../../GLOSSARY.md)

## AliasDefinition

### 1. 一句话职责

agent 的 `modelOrder` 引用的别名指针；`targets` 是按优先级排列的模型条目池，解析按顺序遍历、绝不轮询或轮转。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AliasDeclaration`、`AliasDefinition`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/registry-file.ts`（解析/校验）、`src/catalog/alias-registry.ts`（合并、内置指针、inspection）。
- **消费者**：`src/resolve/model-chain.ts`、`src/control/client-contract/query.ts`、`src/control/write-kernel/registry-edit.ts`、客户端别名/模型详情。

### 3. 行为契约

| 字段 | 语义 |
| --- | --- |
| `alias` | 别名名（agent `modelOrder` 中的键）。 |
| `targets` | 一个或多个 `modelName`，按优先级；v1 单目标数组等价于长度 1 的池；必须非空且不得重复 target。 |
| `source` | `AliasRegistrySource`（由 `ALIAS_REGISTRY_SOURCE_ORDER` 派生：`project-dsh` / `user-dsh` / `built-in`）；`path?` 与 `source` 共同继承 `AliasRegistrySourceRef`。 |
| `path?` | 声明所在层文件绝对路径；内置 `dsh-default` 指针无 `path`。 |

- 合并与层序同 `ModelDefinition`：同名别名先到先得，内置 `dsh-default` 追加末尾，仅在宿主默认对可读时存在。
- 跳过原因（`unknown-model`、`unavailable`、`not-allowed`、`unsupported-effort`）由模型链引擎判定，alias 本身不判定。

#### AliasDeclaration

单层文件里未合并的原始别名声明，只有 `alias` 与 `targets` 两个字段；层级 `source` / `path` 由 `AliasRegistryLayerSnapshot` 携带。解析校验槽位：`aliasMustBeList`、`aliasMustNameOneModel`、`aliasDuplicateTarget`、`aliasDeclaredTwice`、`aliasNameReserved`，任一失败整层丢弃。

概念见 [模型与别名 · 别名](../learn/models.md#别名)。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法、无惰性；每次查询都来自同一份记忆化快照。
- 解析器按 `targets` 顺序展开候选；同池健康重排只改变尝试顺序，不改变 `targets` 数据。
- 内置 `dsh-default` 指针不写入任何层文件、无 `path`。

### 5. 错误与失败语义

- 层内非法声明属于 `invalid-registry`：整层丢弃并逐条诊断。
- 跨层检查 `inspectAliasRegistry(snapshot, agents)` 纯函数、不抛，返回 `AliasFinding[]`：`unknown-model-target`（error）、`unknown-alias`（error，1:2 键：`builtInAliasNeedsDefaultPair` / `notInRegistry`）、`raw-model-escape`（hint）、`alias-fan-in`（hint）、`pool-mixed-models`（hint）、`pool-mixed-groups`（hint）。
- 池检查只针对存在且至少 2 个条目的用户别名；`inspect` 不报链耗尽（那是解析引擎的硬错误数据）。

### 6. 扩展点

- 写面（`src/control/write-kernel/registry-edit.ts`）修改别名的落点是 `registry.yaml` 层文件；contract 侧只冻结形状。
- 新增 finding code 需同步 `AliasFindingCode`、`DiagnosticKeyTable.finding`、locale 与发射测试。

### 7. 示例或测试指针

- 实现与消费者：`src/catalog/alias-registry.ts`（`withBuiltInAlias`、`inspectAliasRegistry`）、`src/catalog/registry-file.ts`、`src/resolve/model-chain.ts`。
- 测试：`test/alias-registry.test.ts`、`test/registry-file.test.ts`、`test/registry-alias-detail.test.ts`、`test/i18n-diagnostic-emit.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 别名](../learn/models.md#别名)
- [catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0007 工作空间范围软边界](../adr/0007-workspace-scope-soft-fallback.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentSource

### 1. 一句话职责

枚举 agent 定义的 5 个发现根及其来源属性；配套的 `AGENT_SOURCE_RANK` 是全仓唯一的层优先级数据。

### 2. 定义 / 入口

- **类型定义**：`src/contract/layers.ts`（`AgentSource`、`AGENT_SOURCE_RANK`）、`src/contract/types.ts`（`AgentOrigin`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/dsh/host/providers.ts`（默认 provider 注册与根解析）、`src/providers/fs/source.ts`、`src/catalog/discovery.ts`、`src/control/client-contract/query.ts`。

### 3. 行为契约

| source | rank | 默认 provider 属性 |
| --- | ---: | --- |
| `project-dsh` | 100 | untrusted、`user`，根 `<projectRoot>/.dsh/agents` |
| `project-agents` | 200 | untrusted、`user`，根 `<projectRoot>/.agents/agents` |
| `user-dsh` | 400 | untrusted、`user`，根 `$DSH_HOME/agents` |
| `user-agents` | 500 | untrusted、`user`，根 `$DSH_AGENTS_HOME/agents`（默认 `~/.agents/agents`） |
| `bundled` | 600 | trusted、`built-in`，包内 `bundled/`，固定读 Node 文件系统 |

- `AgentSource` 是 `AGENT_SOURCE_RANK` 的键联合（成员与声明顺序从表派生，不再另写来源字面量联合）；表运行时冻结。数值越低优先级越高（lower wins），5 个 rank 互不相同；`project-agents`（200）与 `user-dsh`（400）之间保留 300 作为 v2 自定义根槽位，当前无人占用。
- `AgentOrigin` 只有 `'built-in' | 'user'`，仅 `bundled` 根对应 `'built-in'`。
- 同 rank 按注册顺序稳定；同 provider 内条目按 `name.localeCompare` 排序。

### 4. 不变量与状态 / 生命周期

- rank 是唯一真相：宿主 provider 注册、registry 扫描顺序、control 列表排序、客户端层列都读同一张表，`AgentSource` 也从表键派生；消费方不得复制数值或另写来源联合。
- 纯枚举与常量，无生命周期；由 provider 声明并被 registry 抄进 `AgentDefinition` 与诊断。

### 5. 错误与失败语义

- rank 表无运行时校验；两个 provider 声称同一 `source` 时注册阶段即抛错（`AgentProviders.registerAgentProvider`）。
- 根不存在/不可解析：provider 的 `listEntries` 返回 `undefined`，registry 跳过该 provider，不产生诊断。

### 6. 扩展点

- 新增根 = 新的 `AgentSource` 值 + rank 数值（避开 300 槽位）+ provider 注册，属契约变更。
- provider 实现落在 `src/providers/fs/source.ts`，注册落在 `src/dsh/host/providers.ts`。

### 7. 示例或测试指针

- 消费者：`src/catalog/discovery.ts`、`src/control/client-contract/query.ts`、`src/providers/fs/source.ts`。
- 测试：`test/discovery.test.ts`、`test/providers-registry.test.ts`、`test/source-provider.test.ts`、`test/plugin.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-来源](../learn/README.md#agent-来源)
- [providers README](../providers/README.md)、[catalog README](../catalog/README.md)、[dsh README](../dsh/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)

## AgentRegistry

### 1. 一句话职责

以 `ctx.agentRegistry`（`AGENT_REGISTRY_SERVICE`）提供的 agent 定义只读查询面；按项目根惰性扫描并记忆化，无 watcher。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AgentRegistry`、`AgentLookupOptions`、`AgentDiagnosticsOptions`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/discovery.ts` 的 `createAgentRegistryService`；惰性加载在 `src/catalog/lazy-load.ts`；内部容器 `src/catalog/registry.ts`；项目根解析 `src/catalog/roots.ts`。
- **注册与消费者**：`src/dsh/host/core.ts`（provide）、`src/control/core.ts` / `src/control/client-contract/query.ts`、`src/catalog/discovery.ts`。

### 3. 行为契约

| 成员 | 语义 |
| --- | --- |
| `list(options?)` | 全部已发现 agent：按 provider `rank` 升序、同 provider 内 `name.localeCompare`，同名只留首个；`options.cwd` 选项目根（缺省只扫用户级 + bundled），`options.signal` 可取消。 |
| `get(agentName, options?)` | 按名字查定义；未找到返回 `undefined`；内置 `default` 在 bundled 根健康时始终存在。 |
| `diagnostics(options?)` | 同一次扫描产生的 `AgentDiagnostic[]`；只有 `cwd?`，**没有 `signal`**。 |
| `invalidate(key?)` | 传 key 时只清该作用域 key 的 lazy memo 与 digestStates（解析后的项目根，用户全局 `''`）；省略时清空全部记忆化扫描；下一次查询重新扫描。 |

- **项目根**：从 `cwd` 向上找最近包含 `.git` 标记的目录，找不到回退为 `cwd` 本身；`cwd` 不存在时解析为无项目根（不扫描项目层，也不因祖先 `.git` 误报）；`cwd === undefined` 时不解析项目根，直接做 user-level-only 扫描。
- **惰性**：首次查询扫描并记忆化；provider 变化经 `providers.onChange` 触发 `lazy.invalidate()`。
- **诊断输出**：每条诊断同时经 `warn()` 输出一行；`diagnostics` 与 `list` 描述同一代扫描结果。

### 4. 不变量与状态 / 生命周期

- 记忆化键是解析后的项目根；无项目根用空串键（用户全局 `''`）。同一键并发查询共享同一 in-flight Promise，**失败的加载不缓存**（`pending.catch` 清缓存），下次查询重试。按 key 失效只删除该键的 memo 与摘要状态，其他键保持缓存。
- 调用者 `signal` 只在 `await` 前后检查，共享 `load` 不接收调用者 signal，避免单个 abort 污染共享结果。
- `invalidate(key?)` 或 provider 变化是唯一强制重扫时机；无 watcher。

### 5. 错误与失败语义

- trusted provider 的非 advisory 诊断抛 `AgentDocumentError`，使该次查询 reject；provider 的 `listEntries` / `readDocument` 拒绝同样向上传播。
- untrusted provider 的非法/不可读 agent 只产生软诊断并被跳过；无项目根 / provider 根缺失不是错误。
- `list` / `get` 的调用方 abort 使 Promise 以 abort 错误 reject；`diagnostics` 不可取消。

### 6. 扩展点

- 新增 provider 只需实现 `AgentSourceProvider` 并注册到 `AgentProviders`；查询行为不因来源变化。
- 新增成员属契约变更：先改 `AgentRegistry` 接口，再补实现与消费者；服务面不暴露容器 `size` / `register`。

### 7. 示例或测试指针

- 实现：`src/catalog/discovery.ts`、`src/catalog/lazy-load.ts`、`src/catalog/registry.ts`、`src/catalog/roots.ts`、`src/catalog/ports.ts`。
- 测试：`test/discovery.test.ts`、`test/registry.test.ts`、`test/agent-catalog.test.ts`、`test/abortable-load.test.ts`、`test/control-core.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-注册表](../learn/README.md#agent-注册表)
- [catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[control README](../control/README.md)
- [ADR-0007 工作空间范围软边界](../adr/0007-workspace-scope-soft-fallback.md)

## AgentDiagnostic

### 1. 一句话职责

一次发现扫描对单个候选或文档给出的一条诊断；同时是「agent 是否可见」和「trusted 根是否抛错」的依据。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AgentDiagnostic`、`AgentDiagnosticCode`）；键闭集在 `src/contract/diagnostics.ts` 的 `agent` 族；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/discovery.ts`。
- **消费者**：`src/dsh/host/catalog.ts`、`src/control/client-contract/read-contract.ts` / `src/control/client-contract/query.ts`、`src/client/chunks/list/rows.ts`（经 `src/control/client-contract/diagnostic-text.ts` 渲染）。

### 3. 行为契约

- 继承 `DiagnosticWire<AgentDiagnosticKey>`：可选 `messageKey?`、`params?`；另有 `path`（被发现的绝对路径）、`code`、`message`（单行、可安全写日志与显示）、`agentName?`、`providerId`。
- `code` 是 7 值闭集，后果与键如下：

| code | 触发条件 | 后果 | `messageKey` |
| --- | --- | --- | --- |
| `invalid-agent-name` | 目录名不匹配 kebab-case 模式 | 不注册 | `diagnostic.agent.invalidAgentName`（params `{name, pattern}`） |
| `reserved-id` | 非 bundled 根出现 `default` 目录 | 不注册 | `diagnostic.agent.reservedId`（`{name}`） |
| `missing-document` | 目录存在但 `<name>.agent.md` 缺失/读不到 | 不注册 | `diagnostic.agent.missingDocument`（`{name}`） |
| `misplaced-file` | provider 根下平铺 `*.md` 文档 | 不注册 | `diagnostic.agent.misplacedFile`（`{agentName}`） |
| `unparseable-frontmatter` | frontmatter 解析 problems 非空 | 不注册 | **无键**（`never`），message 为 `problems.join('; ')` |
| `unexpected-id` | frontmatter 出现 `id` | advisory，仍注册 | `diagnostic.agent.unexpectedId` |
| `no-model-order` | `modelOrder` 与 `model` 均未声明 | advisory，仍注册 | `diagnostic.agent.noModelOrder` |

- `misplaced-file` 的 `agentName` 从文件名推导（kebab-case + 可选 `.agent` + `.md`）。

### 4. 不变量与状态 / 生命周期

- `ADVISORY_CODES` 只有 `{unexpected-id, no-model-order}`；只有这两码不阻止 agent 可见，且在 trusted provider 上也不抛错。
- 诊断与定义在同一次记忆化扫描中产生，`diagnostics()` 与 `list()` 同代，直到该 key 的 `invalidate(key)` / 全清或 provider 变化。
- 诊断本身是纯数据，无方法、无生命周期。

### 5. 错误与失败语义

- 诊断对象不抛错；仅在 trusted provider 且非 advisory 时触发 `AgentDocumentError`（携带该 diagnostic）。
- 不解析的路径/缺失路径以诊断数据表达；扫描失败（provider 抛错）是另一层错误（Promise reject）。

### 6. 扩展点

- 新增 code 是契约变更：同步 `AgentDiagnosticCode`、`DiagnosticKeyTable.agent`、locale 词典与发射测试；渲染侧由 `diagnosticText` 按闭集映射翻译，不在组件里查键名。
- 不键化的 code 必须保持 `never`，渲染回退 `message` 原文。

### 7. 示例或测试指针

- 实现：`src/catalog/discovery.ts`；i18n 键域在 `src/contract/diagnostics.ts`。
- 测试：`test/discovery.test.ts`、`test/i18n-diagnostic-emit.test.ts`、`test/i18n-diagnostic-render.test.ts`、`test/fixtures/i18n/diag-ok.ts`、`test/fixtures/i18n/diag-never-key.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)
- [catalog README](../catalog/README.md)、[catalog AGENTS](../../src/catalog/AGENTS.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[i18n 索引](i18n.md)

## AliasRegistrySnapshot

### 1. 一句话职责

两层 `registry.yaml` 合并后的纯数据快照，以及按层展开的原始声明投影（`AliasRegistryLayerSnapshot`）。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AliasRegistrySnapshot`、`AliasRegistryLayerSnapshot`、`AliasRegistrySourceRef`、`AliasRegistryLayerRef`）、`src/contract/registry-layers.ts`（`ALIAS_REGISTRY_LAYER_SOURCES`、`ALIAS_REGISTRY_SOURCE_ORDER`、`AliasRegistryLayerSource`、`AliasRegistrySource`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/alias-registry.ts`。
- **消费者**：`src/resolve/model-chain.ts`（`ChainResolutionContext.snapshot`）、`src/control/session-agent.ts`、`src/control/resolve.ts`、`src/control/core.ts`、`inspectAliasRegistry`。

### 3. 行为契约

- **`AliasRegistrySnapshot`**：`models` 是合并后的模型条目（层序、首层声明者胜，末尾可能追加内置合成的 `dsh-default`）；`aliases` 是合并后的别名（同序，内置指针在最后）；无文件系统、无宿主上下文、无惰性。
- **层序**：`project-dsh` 先于 `user-dsh`（顺序由 `ALIAS_REGISTRY_LAYER_SOURCES` / `ALIAS_REGISTRY_SOURCE_ORDER` 冻结）；用户全局查询只有 `user-dsh` 一层。

#### AliasRegistryLayerSnapshot

- `source` 为 `AliasRegistryLayerSource`（`ALIAS_REGISTRY_LAYER_SOURCES` 派生：`project-dsh` 或 `user-dsh`）；`path` 是层文件绝对路径（无论存在与否）。
- `fileExists` 是 additive 文件存在事实：同一次 memoised load 中文件缺失为 `false`，文件存在（含解析成功与整层弃用）为 `true`；不改变 `present` / `dropped` 旧语义与合并优先级。
- `models` / `aliases` 是本层原始声明（文件顺序、未合并、未做分组折叠的 `available`）。
- 缺失或被丢弃的层投影为空层（两数组皆空）；`fileExists` 区分缺失（`false`）与被丢弃（`true`），诊断留在 `AliasRegistry.diagnostics`，不在层快照里。
- 不含每条的 `source` / `path`、折叠后的 `available`、内置指针或合成条目。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### AliasRegistrySourceRef

所有带层来源的 registry 形状的共享基面：`source`（`AliasRegistrySource`，由 `ALIAS_REGISTRY_SOURCE_ORDER` 派生）与可选 `path`（内置指针无 `path`）。`ModelDefinition`、`AliasDefinition` 以 `extends` 继承它；control 的 `LayerRef` / `RegistryRowBase` / `GroupTriggerFacts` 复用同一基面。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### AliasRegistryLayerRef

文件层的身份基面：在 `AliasRegistrySourceRef` 上把 `source` 收窄为 `AliasRegistryLayerSource`、把 `path` 收成必填绝对路径。`AliasRegistryLayerSnapshot` 与 catalog 的 `AliasLayer` 以 `extends` 继承它。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### AliasRegistryLayerSource

由 `ALIAS_REGISTRY_LAYER_SOURCES` 派生的文件层来源联合：`project-dsh`（工作区层）或 `user-dsh`（用户全局层）。它是所有文件层选择（`RegistryEdit` 的 `addAlias` / `addModel` `source`、`AliasRegistryLayerRef`、catalog `AliasLayer` 等）的类型。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### AliasRegistrySource

由 `ALIAS_REGISTRY_SOURCE_ORDER` 派生的 registry 来源联合：`project-dsh` / `user-dsh` / `built-in`（内置指针）。模型与别名定义、行模型、`LayerRef` 与 `GroupTriggerFacts` 共用该来源类型。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### ALIAS_REGISTRY_LAYER_SOURCES

冻结的有序二元数组 `['project-dsh', 'user-dsh']`（工作区层 → 用户全局层），是文件层来源的唯一权威；`AliasRegistryLayerSource` 由该表派生，catalog 的 `aliasRegistryLayers` 按该表顺序建层，wire 的 `readLayerSource` 按该表校验并按同源层名生成错误文案。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### ALIAS_REGISTRY_SOURCE_ORDER

冻结的有序三元数组 `['project-dsh', 'user-dsh', 'built-in']`（文件层在前、内置指针最后），是 registry 来源顺序 / 秩的唯一权威；`AliasRegistrySource` 由该表派生，control 关系投影的层排序直接按该表索引比较，不再维护本地 rank 表。

概念见 [模型与别名 · 层](../learn/models.md#层)。

#### REGISTRY_SPACES

冻结的有序三元数组 `['merged', 'project', 'user']`，是关系投影查询空间域的唯一权威；`RegistrySpace` 类型由该表派生，wire 的 `readRegistryViewQuery` 与宿主 strict codec 共用该表校验。

概念见 [模型与别名 · 模型条目](../learn/models.md#模型条目)。

#### REGISTRY_KINDS

冻结的有序二元数组 `['alias', 'model']`，是关系投影查询条目类别的唯一权威；`RegistryKind` 类型由该表派生，wire 与宿主 strict codec 共用该表校验。

概念见 [模型与别名 · 模型条目](../learn/models.md#模型条目)。

#### REGISTRY_VIEW_SORTS

冻结的有序三元数组 `['name', 'refs', 'layer']`，是关系投影查询排序轴唯一权威；`RegistryViewSort` 类型由该表派生，wire 与宿主 strict codec 共用该表校验。

概念见 [模型与别名 · 模型条目](../learn/models.md#模型条目)。

#### REGISTRY_VIEW_DIRECTIONS

冻结的有序二元数组 `['asc', 'desc']`，是关系投影查询排序方向唯一权威；`RegistryViewDirection` 类型由该表派生，wire 与宿主 strict codec 共用该表校验。

概念见 [模型与别名 · 模型条目](../learn/models.md#模型条目)。

### 4. 不变量与状态 / 生命周期

- `layers()` 与 `snapshot()` 从同一份记忆化加载结果读取，两面永远同一代数据。
- 快照是只读值数据；每次调用返回记忆中该次 load 的同一结果对象；无 watcher，该 key 的 `invalidate(key)` / 全清后换代。

### 5. 错误与失败语义

- 快照本身不抛错。层读取失败时该层为空层，故障原因在 `diagnostics()`；不完整层不会进入合并列表。
- 内置默认对不可读时快照中完全没有 `dsh-default`（不合成猜测条目）。

### 6. 扩展点

- 新层类型必须扩展 `ALIAS_REGISTRY_LAYER_SOURCES`（`ALIAS_REGISTRY_SOURCE_ORDER` 由它加 `built-in` 派生，`AliasRegistryLayerSource` / `AliasRegistrySource` 由表派生）与 `aliasRegistryLayers` 的路径表；新增非文件来源时才调整 `registry-layers.ts` 的完整顺序推导。消费者只按快照顺序读，不自行给层排序。
- 实现落点：`src/catalog/alias-registry.ts`（load、合并、`withBuiltInAlias`、`foldModelGroups`）。

### 7. 示例或测试指针

- 测试：`test/alias-registry.test.ts`、`test/resolve-model-chain.test.ts`、`test/control-session.test.ts`、`test/registry-alias-detail.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 别名注册表](../learn/models.md#别名注册表)
- [catalog README](../catalog/README.md)、[resolve README](../resolve/README.md)、[control README](../control/README.md)
- [ADR-0007 工作空间范围软边界](../adr/0007-workspace-scope-soft-fallback.md)

## AliasRegistry

### 1. 一句话职责

以 `ctx.aliasRegistry`（`ALIAS_REGISTRY_SERVICE`）提供的 alias/model 读模型；首次查询按项目根加载并记忆化两层 `registry.yaml`。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AliasRegistry`、`AliasLookupOptions`、`AliasDiagnosticsOptions`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/alias-registry.ts` 的 `createAliasRegistryService`；惰性加载复用 `src/catalog/lazy-load.ts`。
- **注册与消费者**：`src/dsh/host/core.ts`（provide 并注入 `readDefaultPair`）、`src/control/core.ts`、`src/control/resolve.ts`、`src/control/session.ts`、`src/control/write-kernel/registry-edit.ts`。

### 3. 行为契约

| 成员 | 语义 |
| --- | --- |
| `snapshot(options?)` | 合并快照（`models`、`aliases`）；`cwd` 选项目根，`signal` 可取消。 |
| `layers(options?)` | 按优先级排列的逐层原始声明投影（workspace 在前、global 在后）；与 `snapshot` 共享同一次加载代次。 |
| `getAlias(aliasName, options?)` | 在快照别名中按名字线性查找；缺失返回 `undefined`。 |
| `getModel(modelName, options?)` | 在快照模型中按名字线性查找；缺失返回 `undefined`。 |
| `diagnostics(options?)` | 支撑本次加载的 `AliasDiagnostic[]`；只有 `cwd?`，无 `signal`。 |
| `invalidate(key?)` | 传 key 时只清该作用域 key 的 lazy load 与 digestStates；省略时清空全部记忆化加载；下一次查询重新加载层并重新读取宿主默认对。 |

- **项目根解析**同 `AgentRegistry`：向上找 `.git`，找不到回退 `cwd`；`cwd` 不存在解析为无项目根；无 `cwd` / 无项目根只加载 `user-dsh` 层。
- **每次 load 顺序**：读 `project-dsh`（如存在）与 `user-dsh` 层 → 解析每层 → 合并（先到先得）→ 默认对可读时附加内置 `dsh-default` 指针（必要时合成模型条目）→ 分组折叠 `modelGroup` 可用性。

### 4. 不变量与状态 / 生命周期

- 惰性 + 共享并发 in-flight Promise；失败不缓存；调用者 `signal` 只在前后检查，不传给共享 `load`。缓存键为解析后的项目根，用户全局为 `''`；按 key 失效只清该 key。
- `layers()` 与 `snapshot()` 同代，不会跨代不一致。
- `invalidate(key?)` 是唯一强制重载入口（按 key 或全清），也是重新读取默认对的唯一时刻；无 watcher。

### 5. 错误与失败语义

- 层文件损坏不抛：转成 `AliasDiagnostic` 并整层丢弃；缺失层按空层处理、无诊断。
- 每条诊断同时经 `warn()` 输出一行；provider 收到 abort 时查询 Promise 以 abort 错误 reject；`diagnostics` 不可取消。
- 跨层检查 `inspectAliasRegistry` 不抛，只返回 findings。

### 6. 扩展点

- 层外入口由 `aliasRegistryLayers(projectRoot, dshHome)` 决定；消费方不得自建层表或重排层序。
- 宿主接线在 `src/dsh/host/core.ts`；实现与解析在 `src/catalog/alias-registry.ts`、`src/catalog/registry-file.ts`。

### 7. 示例或测试指针

- 测试：`test/alias-registry.test.ts`、`test/agent-catalog.test.ts`、`test/control-session.test.ts`、`test/plugin.test.ts`、`test/registry-file.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 别名注册表](../learn/models.md#别名注册表)
- [catalog README](../catalog/README.md)、[control README](../control/README.md)、[dsh README](../dsh/README.md)
- [ADR-0004 运行期 Cordis 服务基类](../adr/0004-runtime-cordis-service-base.md)

## AliasDiagnostic

### 1. 一句话职责

报告某个 `registry.yaml` 层为何被整层丢弃的一条软诊断；损坏层绝不半合并、也不抛错。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`AliasDiagnostic`、`AliasDiagnosticCode`）；键闭集在 `src/contract/diagnostics.ts` 的 `alias` 族；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/catalog/registry-file.ts` 的 `readRegistryLayer`、`src/catalog/alias-registry.ts` 的 `load`。

### 3. 行为契约

- 继承 `DiagnosticWire<AliasDiagnosticKey>`：可选 `messageKey?` / `params?`；`path` 是被丢弃层的绝对路径；`code` 为 `'unparseable-registry' | 'invalid-registry'`；`message` 单行、可日志可显示。
- `unparseable-registry`：语法问题；`message = syntax.join('; ')`，无 `messageKey`（闭集里 `never`）。
- `invalid-registry`：模式问题逐条发射，每条带 `messageKey` 与 `params`；15 个 slot：`unknownKey`、`keyDeclaredTwice`、`notAMapping`、`modelDeclaredTwice`、`modelNameReserved`、`modelMustBeMapping`、`modelUnknownField`、`modelRequiresProvider`、`modelRequiresModel`、`aliasDeclaredTwice`、`aliasNameReserved`、`aliasMustBeList`、`aliasMustNameOneModel`、`aliasDuplicateTarget`、`modelAvailableMustBeBoolean`。

### 4. 不变量与状态 / 生命周期

- 解析器先累积语法问题与模式问题：语法问题 > 0 时只返回一条 `unparseable-registry`（不再报模式问题）；否则每个模式问题各一条 `invalid-registry`。
- 任一失败使整层丢弃并在 `layers()` 显示为空层；诊断保留在 `AliasRegistry.diagnostics()`，与诊断代次一起记忆化，重新加载才改变。
- 层文件不存在（`readTextFile` 返回 `undefined`）不产生诊断。

### 5. 错误与失败语义

- 诊断即数据：读取/解析失败不抛错（契约注释：broken layer never merges half of itself, and never throws）。
- `unparseable-registry` 与 `unparseable-frontmatter` 同为不键化消息，命中时渲染层必须退回 `message` 原文。

### 6. 扩展点

- 扩展 slot 需同步 `DiagnosticKeyTable.alias.invalidRegistry`、locale 词典与发射计数测试。
- 实现落点：`src/catalog/registry-file.ts`（`readRegistryLayer`、`RegistryProblem`、各 slot 发射点）、`src/catalog/alias-registry.ts`。

### 7. 示例或测试指针

- 测试：`test/alias-registry.test.ts`、`test/registry-file.test.ts`、`test/i18n-diagnostic-emit.test.ts`、`test/fixtures/i18n/diag-missing-slot.ts`、`test/fixtures/i18n/diag-unknown-key.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 发现](../learn/models.md#发现)
- [catalog README](../catalog/README.md)、[i18n 索引](i18n.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)

## ModelRoute

### 1. 一句话职责

一个精确的子 LLM 路由 `{provider, model}`，贯穿选择策略、链解析、失败台账键、装配会话参数与报告；不做通配、不做默认 provider、不做大小写或 Trim 规范化。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`ModelRoute`、同形的旧版 `AgentModelTarget`、`ChainResolutionInput`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现与消费者**：`src/resolve/model-chain.ts`、`src/resolve/observations.ts`、`src/assembly/planner.ts`、`src/control/resolve.ts`、`src/control/session.ts`、`src/control/failures.ts`、`src/dsh/host/core.ts`、`src/dsh/host/wire.ts`。

### 3. 行为契约

- 字段只有 `provider` 与 `model`，匹配语义是**精确字符串相等**。
- 解析结果中 `ChainResolutionSuccess` 用顶层 `provider` / `model` 返回（不是嵌套对象）；报告中候选带可选 `route`。
- 跨模块统一键编码：失败台账 `routeKey(route) = JSON.stringify([provider, model])`（`src/resolve/observations.ts` 的 `routeKey`），避免 id 含 `/` 时与拼接串碰撞；链引擎与 `/chain` 候选报告复用同一 key。
- `inspectAliasRegistry` 的 fan-in 用 `provider/model` 字符串分组展示（不参与跨模块键传递）。
- `ChainResolutionInput` 把文档字段投影为解析输入；解析所需 `policy`、`snapshot`、`flavor`、`itemEffort`、`observations`、`now`、`supportedEfforts` 在 resolve 域的 `ChainResolutionContext`，不在 contract。

#### AgentModelTarget

`{provider, model}` 的旧版写法，用于 frontmatter `model:` 兜底链与宿主默认对读取；字段与 `ModelRoute` 完全相同，匹配语义同为精确相等。raw 候选没有注册表 `modelName`，不参与 `itemEffort` 注入。

概念见 [模型与别名 · 模型链](../learn/models.md#模型链)。

#### ChainResolutionInput

把 `AgentDefinition` 的解析相关字段投影成引擎输入：`agentName`、`modelOrder?`、`model?: AgentModelTarget[]`、`reasoningEffort?`、`body`、`requiredTools?`、`spawn?`。不包含策略、快照、时钟等注入上下文（它们由 resolve 域的 `ChainResolutionContext` 提供）。

概念见 [模型与别名 · 模型链](../learn/models.md#模型链)。

### 4. 不变量与状态 / 生命周期

- 纯值数据；生命周期由包含它的对象（`AgentSession.parameters.route`、`ChainCandidateReport.route`、`RouteObservation.route`、宿主选择返回的数组）决定。
- 路由对的 key 编码跨模块唯一，不得再造第二种拼接方式。

### 5. 错误与失败语义

- `ModelRoute` 本身不校验空串；宿主设置读取 `optionalSelectionPolicy` 会拒绝空 `provider`/`model` 条目并抛错（fail closed）。
- 无可解析候选时引擎返回 `ChainResolutionFailure`（`code: 'chain-exhausted'`）数据，不抛错；控制层再换算成 `ChainExhaustedError`。

### 6. 扩展点

- 新增路由维度属契约变更；不得在消费方各自比较或序列化路由对。
- 策略适配落点在 `src/dsh/host/core.ts` 的 `optionalSelectionPolicy` 与 `src/resolve/model-chain.ts` 的 `isAllowed`。

### 7. 示例或测试指针

- 消费者：`src/resolve/model-chain.ts`、`src/resolve/observations.ts`、`src/assembly/planner.ts`、`src/control/failures.ts`、`src/dsh/host/wire.ts`。
- 测试：`test/resolve-model-chain.test.ts`、`test/observations.test.ts`、`test/control-session.test.ts`、`test/control-failures.test.ts`、`test/host-wiring.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)、[assembly README](../assembly/README.md)
- [GLOSSARY](../../GLOSSARY.md)

## ModelSelectionPolicy

### 1. 一句话职责

会话允许选择的精确路由白名单；映射 DSH 的 `ModelSelectionPolicy`，对 agent 的每个候选生效，没有「纯继承」豁免。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`ModelSelectionPolicy`）；经 `src/contract/index.ts`（域公共入口）导出。
- **适配与实现**：`src/dsh/host/core.ts` 的 `optionalSelectionPolicy`（宿主服务结构切片 `HostModelSelection`）与 `src/resolve/model-chain.ts` 的 `isAllowed`。

### 3. 行为契约

- `routes` 三态：
  - 缺省 / `undefined` → **没有白名单**，所有路由允许；
  - 空数组 `[]` → **不允许任何路由**（与 `undefined` 语义相反）；
  - 非空数组 → 仅当候选与其中某条 `provider` 且 `model` 完全相等时允许。
- 策略适用于 alias 展开候选与 raw `model:` 兜底候选，候选级跳过原因 `not-allowed`。
- 宿主适配 `optionalSelectionPolicy`：
  - `ctx.get('subagentModelSelection')` 不存在或非对象/`null` → `undefined`（该部署没有白名单，不算降级）；
  - 服务存在但 `allowedRoutes` 不是函数 → **throw**（fail closed）；
  - `allowedRoutes()` 返回 `undefined` → `undefined`（宿主设置未启用，不得留下陈旧白名单）；
  - 返回非数组 → **throw**；数组逐条验证对象且 `provider` / `model` 为非空字符串，任何畸形条目 → **throw**（不静默过滤）；合法数组（含空）→ `{routes: allowed}`；
  - `allowedRoutes()` 自己抛错原样传播（不吞成「无白名单」）。

### 4. 不变量与状态 / 生命周期

- 策略由调用方按每次会话注入（`ComposeSessionOptions.policy` / `ChainResolutionContext.policy`）；无缓存、无变更通知。
- 宿主设置每次会话重读，不在 contract 或引擎里截图。

### 5. 错误与失败语义

- `optionalSelectionPolicy` 的 throw 是显式安全失败：服务形态漂移或白名单不可读时拒绝解析，避免 fail-open。
- 引擎侧 `not-allowed` 是候选级跳过；全部候选被跳过后返回 `chain-exhausted` 失败数据。

### 6. 扩展点

- 新增策略字段属契约变更；当前只有 `routes`。
- 宿主服务发现与校验集中 `src/dsh/host/core.ts`；引擎判定集中 `src/resolve/model-chain.ts`。

### 7. 示例或测试指针

- 消费者：`src/control/core.ts`、`src/control/resolve.ts`、`src/control/session.ts`、`src/dsh/host/summon.ts`。
- 测试：`test/resolve-model-chain.test.ts`、`test/host-wiring.test.ts`、`test/control-session.test.ts`、`test/control-assemblies.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型链](../learn/models.md#模型链)
- [resolve README](../resolve/README.md)、[dsh README](../dsh/README.md)、[control README](../control/README.md)

## ChainObservations

### 1. 一句话职责

运行时失败台账的纯数据输入，以及把台账投影为每条路由健康状态的规则；它与配置开关 `available` 是两条互不覆盖的轴。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`ChainObservations`、`RouteObservation`、`RouteHealth`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/resolve/observations.ts`（`healthOf`、`withAvailability`、`routeKey`、阈值常量）、`src/resolve/model-chain.ts`（`projectHealth`、`poolOrdered`）。

### 3. 行为契约

- `RouteObservation`：`route`（台账键：精确 `provider`+`model`，同路由多条注册表条目共享健康）、`lastFailureCode?`、`lastFailureAt?`（仅展示）、`failures?`（同类别失败计数）、`rateLimitStreak?`（连续 `RATE_LIMIT` 计数）、`rateLimitSince?`（首次命中时刻 epoch ms，用于窗口判断）。
- `RouteHealth`：
  - `active`：无监督失败或已恢复，按声明顺序优先尝试；
  - `degraded`：有监督失败记录，仍可选但在同池内排到所有 `active` 兄弟之后；
  - `disabled`：`available: false`（配置开关），永不选择。
- **阈值**（只在 `src/resolve/observations.ts`）：`failures >= 2` → `degraded`；`rateLimitStreak >= 3` 且 `now` 存在、`rateLimitSince` 存在且 `now - rateLimitSince <= 60_000` → `degraded`。
- **判定顺序**（`healthOf`）：先 `!entry.available` → `disabled`（不查台账）；再 `failures`；再 rate-limit 窗口；否则 `active`。`now` 必须由调用方注入，引擎不读时钟；缺 `now` 不判 rate-limit。
- **投影**（`withAvailability`）：纯全函数，返回附加 `health` 的 `ProjectedModel[]`；不改 `available`、不删除、不重排。
- **折叠**（`indexObservations`）：同 `routeKey` 多行合并时 `failures` 取最大、`rateLimitStreak` 取最大、`rateLimitSince` 取首次值；快照中不存在的路由行忽略。

### 4. 不变量与状态 / 生命周期

- 两条轴永不合并：`available` 是用户持久配置，「健康」是运行时临时视图；投影只读 `available` 回答 `disabled`，绝不写回。
- 引擎侧：`observations === undefined` 时候选不带 `health` 字段；有台账时 `undefined` 健康按 `active` 处理。
- 池内重排只作用于 alias 展开的候选池（同池 `active` 保持声明顺序在前、`degraded` 按声明顺序在后）；不同别名池之间不全局重排；raw `model:` 兜底链保持声明顺序。

### 5. 错误与失败语义

- 投影不抛错；畸形/多余台账行被忽略，不溢出到其他路由。
- 缺 `now` 或 `rateLimitSince` 时 rate-limit 条件不成立，但 `failures` 条件仍可判 `degraded`。
- 健康永不使路由不可选；跳过原因仍是 `unavailable` / `not-allowed` / `unsupported-effort`，报告 `health` 只是附加字段。

### 6. 扩展点

- 写侧由 `src/control/failures.ts` 的 `FailureRecorder` 产出观测数据；阈值只属于 `src/resolve/observations.ts`，引擎与测试复用同一投影，不复制阈值。
- 新增健康轴或阈值属契约/实现变更，需同步投影与引擎重排规则。

### 7. 示例或测试指针

- 消费者：`src/control/failures.ts`、`src/control/resolve.ts`、`src/control/session.ts`、`src/dsh/host/summon.ts`、`src/dsh/host/core.ts`。
- 测试：`test/observations.test.ts`、`test/resolve-model-chain.test.ts`、`test/control-failures.test.ts`、`test/summon.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 失败台账](../learn/models.md#失败台账)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## ChainResolutionReport

### 1. 一句话职责

模型链解析的完整可渲染 traces 与结果/失败数据；消费方（UI、catalog 警告、summon）直接渲染该报告，不需要重新解析。

### 2. 定义 / 入口

- **类型定义**：`src/contract/types.ts`（`ChainResolutionReport`、`AliasChainStep`、`ChainCandidateReport`、`ChainCandidateOrigin`、`ChainSkipReason`、`EffortSource`、`ChainResolutionSuccess`、`ChainResolutionFailure`、`ChainResolution`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/resolve/model-chain.ts` 的 `resolveModelChain`。
- **消费者**：`src/control/session.ts`、`src/control/core.ts`、`src/dsh/host/prompt-preview.ts`、`src/control/resolve.ts`、客户端链报告。

### 3. 行为契约

- `ChainSkipReason = 'unknown-alias' | 'unknown-model' | 'unavailable' | 'not-allowed' | 'unsupported-effort'`；报告候选另有 `'not-reached'`（非跳过原因枚举）。
- `ChainCandidateOrigin = 'alias' | 'raw'`：只标来源，可用性/白名单/effort 走同一管线。
- `AliasChainStep`（每个 `modelOrder` 位置一项）：`orderIndex`（0 基）、`alias`、`targets`（别名指针顺序）、可选 `modelName?`（仅 alias 候选最终获胜时由胜者反推记录）、可选 `skipped?`（仅 `unknown-alias`）。
- `ChainCandidateReport`（每个被考虑候选）：`route?`（未知 target 时缺席）、`origin`、`modelName?`（raw / 未知 target 缺席）、`orderIndex?`（raw 缺席）、`skipped?`（胜者缺席，可为 `not-reached`）、`health?`（仅注入台账时出现）。
- `ChainResolutionReport`：`aliasChain`（声明顺序）、`rawFallbackUsed`（按 `raw.length > 0` 计算，即声明了 raw 兜底条目即 true，不代表一定被尝试）、`candidates`（alias 半区在前，raw 在后保持声明顺序）、`selectedBy`（`'alias' | 'raw' | 'none'`，链耗尽为 `none`）、`effortSource`（`'chain' | 'agent' | 'none'`）。
- `ChainResolutionSuccess`（`ok: true`）：`provider`、`model`、可选 `reasoningEffort?`（链项 effort > agent 默认 > 缺席，绝不发明）、`persona`（原样 `body`）、`toolFilter`（`requiredTools ?? []`）、`flavor`（调用点 `flavor` ?? 文档 `spawn` ?? `'spawn'`）、`report`。
- `ChainResolutionFailure`（`ok: false`）：`code: 'chain-exhausted'` 稳定机器码、`message`（回显整条链）、`report`。

### 4. 不变量与状态 / 生命周期

- 确定性、全函数：相同输入永远相同报告，永不抛错；失败以 `ChainResolutionFailure` 返回。
- 解析顺序：`modelOrder` 别名链按声明顺序 → raw `model:` 链；每候选依次过可用性、白名单、effort 支持（仅当注入 `supportedEfforts`），首个存活者胜出。
- `not-reached` 标记胜者之后的候选；同池健康重排只改尝试顺序。
- `effort`：alias 胜者且有 `modelName` 时查 `itemEffort[modelName]`，否则 agent 默认；`itemEffort` 不作用于 raw 候选。
- 缺席字段即「无此信息」：无 `reasoningEffort` 不带该字段；无 `observations` 时候选不带 `health`。

### 5. 错误与失败语义

- 链耗尽是数据：`{ok:false, code:'chain-exhausted', message, report}`；message 包含所有别名/raw 尝试与跳过原因。
- 控制层 `composeSession` 把失败换成 `ChainExhaustedError`（携带同一 report）；预览读面捕获后生成 `degraded.tier = 'chain-exhausted'` 并原样带出 report。
- 未知别名/未知 target 是候选级 `skipped` 数据，不导致中途抛错。

### 6. 扩展点

- 实现：`src/resolve/model-chain.ts`（`resolveModelChain`、`expandAliases`、`expandRaw`、`poolOrdered`、`describeChain`）；控制层投影在 `src/control/resolve.ts`（`sessionChainContext`、`projectItemEffort`）。
- `ChainResolutionContext`、`ChainItemEffort`、`SupportedEfforts` 定义在 `src/resolve/model-chain.ts`，属注入上下文而非 contract 导出。
- 新增报告字段属契约变更，需同步引擎、wire/客户端渲染与预览 DTO。

### 7. 示例或测试指针

- 消费者：`src/control/session.ts`、`src/control/core.ts`、`src/dsh/host/prompt-preview.ts`、`src/assembly/planner.ts`。
- 测试：`test/resolve-model-chain.test.ts`、`test/control-session.test.ts`、`test/observations.test.ts`、`test/host-prompt-preview.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 候选](../learn/models.md#候选)
- [resolve README](../resolve/README.md)、[control README](../control/README.md)、[prompt-preview 专题](prompt-preview.md)

## AgentAssembly

### 1. 一句话职责

`ctx.agentAssembly`（`AGENT_ASSEMBLY_SERVICE`）的基础装配面：把已解析会话规划为 `AssemblyPlan`，并把可执行的 system 行注册进宿主 scoped prompt registry；compat / replacement 两种模式共用同一 key 与成员签名。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`AgentAssembly`、`AssemblyRegistration`、`AssemblyMountInput`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/assembly/sink.ts` 的 `createAssemblyService`；规划器 `src/assembly/planner.ts`；账本 `src/assembly/ledger.ts`。
- **注册与消费者**：`src/dsh/host/assembly.ts`（provide 并持共享账本）、`src/dsh/host/core.ts`（`optionalAssembly`）、`src/dsh/host/summon.ts`、`src/dsh/host/prompt-preview.ts`、`src/control/core.ts`。

### 3. 行为契约

- `plan(session)`：纯、确定性、无 I/O、无持久化；等价于 `planAssembly(session, options.config)`（`sectionOrder` 来自装配行配置）。
- `registerAssemblySections(input)`：完整替换式挂载。`input` 为 `{scope, session}`，`scope` 传 agent 的 scoped context（`agent.ctx`，在 setup 窗口内传入）；返回 `AssemblyRegistration`（`agentName = session.agent.agentName`、`plan`、幂等 `dispose()`）。
- **注册内容**：只遍历 `plan.sections` 中 `executable === true` 的行（`atelier:model-sys`（若有）与 `deployment:persona-prefix`），调用 `scope.systemPrompt.section(hostSection)`；`order` / `interpolate` 以 plan 为准（model 行已代入模型路由变量并置 `interpolate: false`，persona 行保留原样让宿主插值）。
- **记账本**：成功后 `ledger.record(scope, entries)`，只记录真正到达宿主 registry 的 executable 行（`source: 'atelier-section'`、`sectionName = host.name`、`layer = session.agent.path`（非空时）、`registeredText` 为字符串时）；非 executable 锚点行不记录。

### 4. 不变量与状态 / 生命周期

- **scope 身份键控**：挂载表与队列都是 `WeakMap<AssemblyScope, ...>`，不延长 scope 生命周期；同一 scope 第二次挂载先 dispose 旧挂载，再整体注册新计划。
- **并发串行化**：同 scope 调用进入按 scope 的 Promise 队列，后调用者胜；队列尾部总是 resolved（失败只 reject 自己的调用者）。
- `options.onMount?.(() => registration.dispose())` 在注册成功、发布挂载记录之前调用（宿主行传 `ctx.effect`）；只有 hook 接受后才写入挂载表。
- `dispose()`：首次遍历所有 host disposer 并 `ledger.forget(scope)`；重复调用直接 resolve（幂等）。
- 装配服务不创建 Agent、不启动 session、不写文件；不修改入参。

### 5. 错误与失败语义

- `scope.systemPrompt.section` 抛错 → 逆序调用本次已获得的 host disposer 回滚并 reject；旧挂载已释放，无半挂载。
- `onMount` 抛错 → dispose 本次注册并 rethrow，挂载表不指向已 dispose 的 registration。
- 同一 scope 前一次挂载的 `dispose()` 若 reject，会作为本次挂载的 reject 传出。
- `plan(session)` 对合法输入不抛错；未知/重复/畸形 `sectionOrder` 条目只是被忽略。

### 6. 扩展点

- 实现：`src/assembly/sink.ts`、`src/assembly/planner.ts`、`src/assembly/ledger.ts`、`src/assembly/segments.ts`。
- replacement 模式是提供同一 key 的宽子类型（`cordis.patch.yml` 激活），基础面成员名、参数与返回契约保持不变，下游不做能力探测。
- 新增 executable section 必须在 planner 标 `executable: true` 并由 sink 注册，不允许另起注册旁路。

### 7. 示例或测试指针

- 测试：`test/agent-assembly.test.ts`、`test/host-system-prompt.test.ts`、`test/control-assemblies.test.ts`、`test/prompt-preview-segments/ledger.test.ts`、`test/host-summon.test.ts`、`test/plugin.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组装注册](../learn/composition.md#组装注册)
- [assembly README](../assembly/README.md)、[dsh README](../dsh/README.md)
- [ADR-0006 兼容基础包与替换模式宽子类型](../adr/0006-compat-base-replacement-wide-subtype.md)

## AssemblySection

### 1. 一句话职责

组装规划里的一行节描述：名字、通道、放置次序、变维度依赖、文本与是否可执行；是 planner 输出与宿主注册之间的纯数据契约。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`AssemblySection`、`AssemblyChannel`、`AssemblyVariesWith` 等）；经 `src/contract/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **生产**：`src/assembly/planner.ts` 的 `planAssembly`；**消费**：`src/assembly/sink.ts`（`hostSectionOf`、注册）、`src/dsh/host/prompt-preview.ts`、客户端 advisor 面板。
- **配套**：`AssemblyPlan`（同页条目）、`PromptSection`（交给宿主时的原生形状，同页条目）。

### 3. 行为契约

- 字段：`channel`（`'system' | 'tools' | 'digest' | 'first-message' | 'pre-step'`）、`name`、`order`（`system` 行宿主插入顺序、升序；非 system 行恒 0）、`variesWith`（依赖维度，空数组=自然尾部）、`text`、`interpolate?`、`executable`（只有本包 sink 注册的 system 行 `true`）、`cacheIsolated`（仅豁免顺序 lint）。
- `executable: true` 的行会由 sink 转为原生 `PromptSection` 注册；非 executable 行只参与规划、缓存断点、顺序 lint 与面板呈现。
- `sectionOrder` 覆盖只重排推荐行并重编号 `system` 行 `order`；未知/畸形/重复名字被忽略，不生成新行。

### 4. 不变量与状态 / 生命周期

- 纯值数据、可 JSON 序列化；每次 `planAssembly` 生成新对象，不共享可变引用。
- 节本身没有生命周期；注册后的生命周期由 `AgentAssembly.registerAssemblySections` 的 disposer 管理。

### 5. 错误与失败语义

- 构造与消费 `AssemblySection` 不抛错；畸形规划输入由 `planAssembly` 的忽略规则吸收。
- 唯一运行时失败点是 sink 调用宿主 `section()` 抛错（重复同名等），由 `AgentAssembly` 逆序回滚。

### 6. 扩展点

- 新增通道或变维度是契约变更：同步 `AssemblyChannel` / `AssemblyVariesWith`、planner 推荐行、sink 与测试；不要仅在消费方扩展字符串。
- 新增节属性需同步 `src/contract/assembly.ts`、planner 构造与预览/面板投影。

### 7. 示例或测试指针

- 生产：`src/assembly/planner.ts`；消费：`src/assembly/sink.ts`。
- 测试：`test/agent-assembly.test.ts`、`test/control-assemblies.test.ts`、`test/advisor-panel.test.ts`、`test/host-prompt-preview.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 节](../learn/composition.md#节)
- [assembly README](../assembly/README.md)、[contract README](../contract/README.md)
- [ADR-0006 兼容基础包与替换模式宽子类型](../adr/0006-compat-base-replacement-wide-subtype.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)

## AssemblyPlan

### 1. 一句话职责

一次提示装配的纯函数规划结果：按推荐缓存层级排列的固定行集、维度断点与顺序 lint 建议。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`AssemblyPlan`、`AssemblySection`、`AssemblyChannel`、`AssemblyVariesWith`、`AssemblyBreakpoint`、`AssemblyLintCode`、`AssemblyLint`、`AssemblyOrderEntry`、`AssemblyOrderNamedEntry`、`AssemblyConfig`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/assembly/planner.ts` 的 `planAssembly`。
- **消费者**：`src/assembly/sink.ts`、`src/control/core.ts`、`src/dsh/host/prompt-preview.ts`、客户端 advisor 面板。

### 3. 行为契约

- `AssemblyPlan` 含 `sections`、`breakpoints`、`lints`。
- `AssemblySection`：`channel`（`'system' | 'tools' | 'digest' | 'first-message' | 'pre-step'`）、`name`、`order`（`system` 行宿主插入顺序、升序；非 system 行恒 0）、`variesWith`（依赖维度，空数组=自然尾部）、`text`、`interpolate?`、`executable`（只有本包 sink 注册的 system 行 true）、`cacheIsolated`（仅豁免顺序 lint）。
- **固定 7 行推荐顺序**：
  1. `atelier:model-sys`：`system`，order `-500`，`variesWith ['model']`，`text` 由 `session.model?.sysPrompt` 替换 `{{provider}}` / `{{model}}`（可多次），`interpolate: false`，`executable: true`；仅当 `sysPrompt` 非 `undefined` 且非空串时出现；
  2. `channel:tools`：`tools`，`variesWith ['tools']`，`text: ''`，非 executable；
  3. `deployment:persona-prefix`：`system`，order 0，`variesWith ['agent']`，`text = parameters.persona` 原样，`executable: true`；恒存在（空正文也注册以遮蔽全局 persona）；
  4. `atelier:skills`：`system`，order 100，`variesWith ['agent']`，`text: ''`，非 executable；
  5. `channel:digest`（`digest`，`variesWith ['registry']`）、6. `channel:first-message`（`first-message`，`[]`）、7. `channel:pre-step`（`pre-step`，`[]`）：锚点行（order 0、text `''`、非 executable）。
- **`sectionOrder` 覆盖**：只认推荐行集里的名字，未知/畸形/重复名字忽略（首次出现生效）；列出的行按数组顺序排最前（`cacheIsolated` 仅对象形式 `=== true`），其余按推荐顺序追加；只要有匹配，最终 `system` 行 `order` 重编号为最终数组索引（0 起），非 system 行 `order` 归 0；无匹配则与推荐完全一致且不重编号。
- **断点**：对固定维度顺序 `['model','agent','registry','tools']`，若有行 `variesWith` 含该维度，取排序后第一个依赖行的 channel 与 name；无则无该项。断点用覆盖排序后的 sections 计算。
- **lint**：只比较 `channel === 'system'` 的行，按 `(order 升序, name code-unit 升序)` 看相邻两行；每行取 `variesWith` 中最频繁维度（`model < registry < tools < agent`；空为 `-1`）；若 `rank(earlier) > rank(later)` 且 `earlier.cacheIsolated !== true`，产出 `volatile-before-stable` warning（`severity: 'warning'`、`channel: 'system'`、`section = earlier.name`）。lint 是 advisory，不阻断、不改变行。

### 4. 不变量与状态 / 生命周期

- `planAssembly` 纯、确定性、无 I/O、不修改入参；每次 plan 生成新对象，纯值产物无方法。
- 装配输入只读切片：`AssemblySession` 的 `agent`、`parameters`（`route`、`persona`）、可选 `model`（仅别名目标获胜时存在；raw 路由获胜时缺席不是错误）。

### 5. 错误与失败语义

- 对合法 `AssemblySession` / `AssemblyConfig` 不抛错；畸形 `sectionOrder` 被跳过而不是报错。
- lint 只是 warning 建议；ADR-0010 不键化其 `message`（UI 由 `code` / `channel` / `section` 组装），闭集 `lint` 族仍存在以保持键集完整。

### 6. 扩展点

- 新增 section/维度需改 planner 的推荐行与 `AssemblyVariesWith` / `FREQUENCY` / `DIMENSIONS`；`sectionOrder` 名称是跨域契约面（用户配置可写）。
- 哨兵常量（`MODEL_SYSTEM_SECTION`、`PERSONA_PREFIX_SECTION`、`SKILLS_SECTION` 等）在 `src/assembly/planner.ts`。

### 7. 示例或测试指针

- 消费者：`src/assembly/sink.ts`、`src/control/core.ts`、`src/dsh/host/prompt-preview.ts`、`src/index.ts`。
- 测试：`test/agent-assembly.test.ts`、`test/host-prompt-preview.test.ts`、`test/control-assemblies.test.ts`、`test/advisor-panel.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组装规划](../learn/composition.md#组装规划)
- [assembly README](../assembly/README.md)、[prompt-preview 专题](prompt-preview.md)、[ADR-0009 预览数据来源](../adr/0009-prompt-preview-data-source.md)

## AssemblySession

### 1. 一句话职责

装配规划与挂载所需的最小已解析会话视图（纯结构切片，不 import control 域）。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`AssemblySession`、`AssemblySessionParameters`）；经 `src/contract/index.ts`（域公共入口）导出。
- **对应实现**：control 域 `ComposedAgentSession`（`src/control/session.ts`）；使用方 `src/assembly/planner.ts`、`src/assembly/sink.ts`、`src/dsh/host/prompt-preview.ts`、`src/dsh/host/summon.ts`。

### 3. 行为契约

- `agent: AgentDefinition`：提供 `agentName`、`path`、`body` 给计划与账本。
- `parameters: AssemblySessionParameters`：`route`（胜出的精确路由）、`persona`（本次装配 persona 文本，通常即 `agent.body`）。
- `model?`：**胜出的注册表条目**，仅当别名目标获胜时存在；raw `model:` 对胜出时缺席，装配不发明注册表条目。
- `ComposedAgentSession` 结构上满足本切片：其 `parameters` 额外含 `reasoningEffort?`、`toolFilter`、`flavor`、`effortSource`，结构类型下可赋给只要求 `route` / `persona` 的切片。

### 4. 不变量与状态 / 生命周期

- 纯数据、只读、无方法；生命周期由调用方（control `composeSession` → summon / prompt-preview）持有。
- 对规划的影响：`model.sysPrompt` 决定是否产生 `atelier:model-sys` 行；`parameters.route` 用于替换路由变量；`parameters.persona` 写入 persona 行。
- 对挂载的影响：`agent.agentName` 写入 `AssemblyRegistration.agentName`；`agent.path` 写入账本 `layer`。

### 5. 错误与失败语义

- 类型不校验字段；`model` 缺席是 raw 路由获胜的合法正常态（无 model-system 行）；`persona` 为空仍生成并注册 persona 行。
- 无独立错误语义；上游链耗尽以 `ChainExhaustedError` 或 control 失败报告呈现，不会构造 `AssemblySession`。

### 6. 扩展点

- 构造方：`src/control/session.ts` 的 `composeSession`（经 `src/control/document/compose.ts` / `src/control/core.ts`）。
- 新增装配输入字段只需在 contract 加可选字段并由 control 投影；contract 不依赖 control 类型。

### 7. 示例或测试指针

- 测试：`test/agent-assembly.test.ts`、`test/host-system-prompt.test.ts`、`test/control-session.test.ts`、`test/host-prompt-preview.test.ts`、`test/advisor-panel.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组合会话](../learn/composition.md#组合会话)
- [assembly README](../assembly/README.md)、[control README](../control/README.md)、[dsh README](../dsh/README.md)

## AssemblyScope

### 1. 一句话职责

装配 sink 所需的 scoped host registry 切片；宿主每个 agent 的 `agent.ctx` 在结构上满足它。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`AssemblyScope`）；经 `src/contract/index.ts`（域公共入口）导出。
- **使用方**：`src/assembly/sink.ts`、`src/dsh/host/summon.ts`、`src/dsh/host/prompt-preview.ts`、`src/assembly/ledger.ts`。

### 3. 行为契约

- 唯一成员 `systemPrompt: SystemPrompt`：该 scope 的 scoped prompt registry；`section()` 注册到当前 scope 并返回宿主 disposer。
- 对象本身是 scoped 挂载的 identity 键；`src/assembly/sink.ts` 用 `WeakMap` 以 scope 为键保存当前挂载与队列。
- 同名 scoped section 遮蔽全局 section（例如 `deployment:persona-prefix`），故 agent 的 persona 行替换而不是重复部署级 persona。

### 4. 不变量与状态 / 生命周期

- 一个 scope 同一时刻只有一个有效挂载；再次 `registerAssemblySections` 先 dispose 前挂载再注册新计划。
- 不延长 scope 生命周期，也不阻止 GC；不同 scope 之间的挂载、队列与账本相互隔离。
- `dispose()` 后 scope 恢复为无本包挂载；生命周期与宿主 agent 的 scoped context 一致。

### 5. 错误与失败语义

- 同 scope 重复注册同名 section 时由宿主约定抛错；sink 捕获后回滚本次已注册项并 reject。
- 传入无效 scope 会在成员调用时失败并 reject；contract 不额外做运行时校验。

### 6. 扩展点

- `scope` 的唯一用途是 identity 与其上的 `systemPrompt`；不要在 contract 里加与宿主无关的成员。
- 实现/消费者：`src/assembly/sink.ts`、`src/dsh/host/summon.ts`、`src/dsh/host/prompt-preview.ts`、`src/assembly/ledger.ts`。

### 7. 示例或测试指针

- 测试：`test/agent-assembly.test.ts`、`test/host-system-prompt.test.ts`、`test/host-prompt-preview.test.ts`、`test/prompt-preview-segments/ledger.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 组装注册](../learn/composition.md#组装注册)
- [assembly README](../assembly/README.md)、[dsh README](../dsh/README.md)、[ADR-0006 兼容宽子类型](../adr/0006-compat-base-replacement-wide-subtype.md)

## SystemPrompt

### 1. 一句话职责

宿主 `systemPrompt` 服务的原生命名结构切片（成员名、参数、返回契约保持宿主原样），使兼容包无需依赖宿主类型即可注册 scoped sections。

### 2. 定义 / 入口

- **类型定义**：`src/contract/assembly.ts`（`SystemPrompt`、`PromptSection`、`PromptSectionOrderName`、`AssembleContext`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：真实宿主 `ctx.systemPrompt` / `agent.ctx.systemPrompt`（结构满足即用）；消费者 `src/assembly/sink.ts`（`hostSectionOf`）、`src/dsh/host/prompt-preview.ts`（宿主切片并调 `assemble`）。

### 3. 行为契约

| 成员 | 语义 |
| --- | --- |
| `section(section)` | 在当前 scope 注册一个 section，返回宿主 disposer；同名 scoped section 遮蔽全局同名 section；同 scope 重复同名抛错。 |
| `getSectionOrder(name)` | 返回宿主原生 section 的放置顺序；`PromptSectionOrderName` 当前只声明 `'DEPLOYMENT_PERSONA_PREFIX'`（原生 order 0）；保留用于形状对齐，compat sink 不调用它。 |

#### PromptSection

- `name`：注册名（`system` 行按 plan 行名注册）；`order`：宿主放置顺序（planner 已算好覆盖后顺序）；`text`：字符串或按 `AssembleContext` 求值的函数（planner 当前只发静态字符串）。
- `interpolate?`：仅 model-system 行置 `false`（planner 已替换路由变量，其余 `{{...}}` 保持字面）；其他行省略以启用宿主原生插值。
- `complete?`：原生 complete-prompt 标记；当前 compat sink 不设置，保留字段不分叉宿主类型。
- `AssembleContext`：`scope?` 为不透明 scope（其 provider 与 waterfall listener 参与文本生成），`signal?` 为本次请求文本的显式取消信号。

概念见 [组装与提示词 · 节](../learn/composition.md#节)。

### 4. 不变量与状态 / 生命周期

- `section()` 注册在 scope 生命周期内有效；返回的 disposer 由 sink 收集并在 `dispose()` / 回滚时调用。
- 同名遮蔽发生在求值前：scoped 注册覆盖全局，产品只保留胜者（persona 行复用 `deployment:persona-prefix` 的机制）。
- `getSectionOrder` 仅形状对齐；装配规划不查询宿主 order。

### 5. 错误与失败语义

- 同 scope 重复同名 `section()` → 宿主抛错；`AgentAssembly.registerAssemblySections` 捕获并回滚。
- 原生 order 查询未知名字的行为由宿主决定；contract 不包装宿主异常，错误原样传播。

### 6. 扩展点

- 只当 compat 行调用需要新成员时才添加成员；replacement 模式是宽子类型，不改变这些成员。
- `SystemPrompt` 在 locale 词典文本中出现是统计噪声，不是代码引用。

### 7. 示例或测试指针

- 测试：`test/host-system-prompt.test.ts`、`test/agent-assembly.test.ts`、`test/host-prompt-preview.test.ts`、`test/prompt-preview-route/wire.test.ts`、`test/support/host.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 宿主提示词面](../learn/composition.md#宿主提示词面)
- [assembly README](../assembly/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[ADR-0006 兼容宽子类型](../adr/0006-compat-base-replacement-wide-subtype.md)

## PromptSegmentsView

### 1. 一句话职责

系统提示词预览的分段视图 DTO；把宿主装配产物 + 注册侧账本 + 观测折叠成按 7 个来源分组的纯 JSON 可序列化视图。

### 2. 定义 / 入口

- **类型定义**：`src/contract/prompt-preview.ts`（`PromptSegmentsView`、`PromptSourceGroup`、`UnattributedPromptSegment`、`PromptSegment`、`PromptSegmentBase`、`PromptPart`、`PromptShadow`、`PromptSegmentDiagnostic`、`PromptSegmentDiagnosticCode`、`PromptSegmentParts`、`PromptSegmentSurface`）；经 `src/contract/index.ts`（域公共入口）与 `src/dsh/client/chunk-contracts.ts`（窄子入口）导出。
- **实现投影**：`src/assembly/segments.ts`（`buildPromptSegments`、`emptyPromptSegments`、`promptSegmentParts`）；宿主侧 `src/dsh/host/prompt-preview.ts`。
- **消费者**：`src/control/client-contract/preview.ts`、`src/client/chunks/registry/prompt-preview-model.ts` / `prompt-preview.tsx` / `prompts.tsx`、`src/client/ui-core/preview-request.ts`。

### 3. 行为契约

- `PromptSegmentsView`：`sources`（固定 7 组、按 `PROMPT_SOURCE_ORDER` 顺序、**空组保留**；组内 segments 按 `name` code-unit 升序）、`unattributed`（无法归因的段，按 name 升序，不猜测来源）、`diagnostics`（按 `(code, name)` code-unit 升序；是信号而非错误）。

#### PromptPart

`{name, text}` 的段内块；仅用于可展开分段的 `parts`。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

#### PromptShadow

`PromptShadow` 是命名判别联合：共享基面 `PromptShadowBase`（`visibility`）加字面量判别字段，两个变体 `VisiblePromptShadow`（`visibility: 'visible'`、`displaced`：被顶替注册来自哪里）与 `OpaquePromptShadow`（`visibility: 'opaque'`：只知道发生了遮蔽、被顶替者不可见，UI 必须说「遮蔽关系不可见」，不得猜测）。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

#### PromptSegmentBase

- `name`（宿主二级键：section / context / tool 名）、`surface`（`'section' | 'context' | 'tool'`）、`text`（装配产物文本；工具声明用 description）；可选 `planName?`、`layer?`、`rewrittenByWaterfall?`、`shadowedBy?`、`parts?`。
- **缺席 ≠ 否定**：`rewrittenByWaterfall` 缺席不是「未改写」，`shadowedBy` 缺席不是「未遮蔽」；缺席只表示未记录/不知道。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

#### PromptSegment

在 `PromptSegmentBase` 上加必填 `source: PromptSourceId`。`UnattributedPromptSegment` 同样扩展基类但 `source` 缺席/`undefined`，只能进 `unattributed` 列表。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

#### PromptSegmentDiagnostic

继承 `DiagnosticWire<SegmentDiagnosticKey>`：`code` 为 `'alias-mismatch' | 'missing-from-assembly'`、`name`（宿主名）、`message`。`alias-mismatch`：`planName` 存在且不等于 `name`；`missing-from-assembly`：账本记录名在 sections / contexts / tools 任一通道都找不到。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

#### PromptSegmentParts

`{expandable: boolean; parts: readonly PromptPart[]}`。`promptSegmentParts(segment)`：仅当 `parts.length > 1` 时返回 `{expandable: true, parts}`（原 parts）；否则返回 `{expandable: false, parts: [{name: segment.name, text: segment.text}]}`（0/1 块不展开、不丢内容）。

- **归因规则**：账本记录的 `source` 优先（同名节在产物里不可区分，只能由注册方账本声明）；否则按命名约定推断：`harness:identity` → `harness-identity`、`deployment:persona-*` → `deployment-persona`、`atelier:*` → `atelier-section`、`tools:*` → `tool-guidance`；所有 `assembly.contexts[]` 归 `runtime-context`；所有 `assembly.tools[]` 整组归 `tool-declaration`；其余进 `unattributed`。
- 账本同名 `sectionName` 重复时只认第一条。
- `rewrittenByWaterfall`：账本显式值优先；否则若记录了 `registeredText`，比较 `registeredText !== productText`；两者都无则缺席。
- `shadowedBy`：账本显式值优先；否则若观测到 `presetComposed` 存在且为 `true` 或 `undefined`（观测抛错的未知态）且段名以 `deployment:persona-` 开头，则标 `{visibility: 'opaque'}`；`false` 或字段完全缺席不标。
- `emptyPromptSegments()` 返回 7 个空组 + 空 `unattributed` + 空 `diagnostics`（所有降级档的空骨架）。

概念见 [组装与提示词 · 段内块](../learn/composition.md#段内块)。

### 4. 不变量与状态 / 生命周期

- 投影在宿主侧完成（浏览器 chunk 读不到 `src/assembly/`）；contract 只冻结形状与常量。
- 纯函数：不改输入、不共享可变引用、输出无方法且 JSON 可序列化；同一输入稳定同序。

### 5. 错误与失败语义

- 投影自身不抛错；来源/账本不一致以诊断表达，不当作异常；未知来源列入 `unattributed`。
- 观测失败用三态语义表示（字段存在但 `undefined` → 标 `opaque`），不把「不知道」当「没有」。

### 6. 扩展点

- 新增 `PromptSourceId` 是契约变更（须更新 `PROMPT_SOURCE_ORDER` 与消费方）；新增 `PromptSegmentDiagnosticCode` 须同步 `DiagnosticKeyTable.segment`。
- 实现：`src/assembly/segments.ts`、`src/assembly/index.ts`。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-segments/segments.test.ts`、`ledger.test.ts`、`purity.test.ts`、`test/prompt-preview-port.test.ts`、`test/prompt-preview-ui/segments.test.ts`、`test/host-prompt-preview.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 段内块](../learn/composition.md#段内块)
- [prompt-preview 专题](prompt-preview.md)、[assembly README](../assembly/README.md)、[ADR-0009 预览数据来源](../adr/0009-prompt-preview-data-source.md)

## PromptSourceId

### 1. 一句话职责

系统提示词的 7 个一级来源分类（按注册方角色划分），以及契约层冻结的固定展示顺序。

### 2. 定义 / 入口

- **类型定义**：`src/contract/prompt-preview.ts`（`PromptSourceId`、`PROMPT_SOURCE_ORDER`）；经 `src/contract/index.ts`（域公共入口）与 `src/dsh/client/chunk-contracts.ts`（窄子入口）导出；`src/assembly/segments.ts` 与 `src/assembly/index.ts` 也 re-export。
- **消费者**：`src/assembly/segments.ts`（分桶与排序）、`src/dsh/host/prompt-preview.ts`、客户端预览模型/面板。

### 3. 行为契约

| 值 | 角色 |
| --- | --- |
| `harness-identity` | ① 宿主 `SystemPrompt` 构造器内联注册的身份段（名 `harness:identity`）。 |
| `deployment-persona` | ② `system-prompt` 行配置的部署级 persona prefix/suffix（`deployment:persona-*`）。 |
| `preset-persona` | ③ 预设 scope 的同名 persona 段（遮蔽部署级，只能由账本标明）。 |
| `atelier-section` | ④ 本包 sink 注册的装配行（`atelier:` 命名空间；含复用 `deployment:persona-prefix` 名的 persona 行，按注册方归因）。 |
| `tool-guidance` | ⑤ 工具插件/执行器注册的 guidance 段（`tools:`）。 |
| `runtime-context` | ⑥ 各插件 `systemPrompt.context()` 产出的运行时上下文。 |
| `tool-declaration` | ⑦ `ToolsService` 单一 provider 的工具声明（不在 sections 中）。 |

#### PROMPT_SOURCE_ORDER

冻结的 7 元数组，顺序为 `harness-identity` → `deployment-persona` → `preset-persona` → `atelier-section` → `tool-guidance` → `runtime-context` → `tool-declaration`。顺序是契约事实：宿主读面、降级档空骨架、UI 排序、投影函数都必须使用这一份常量，不得各自复制。

概念见 [组装与提示词 · 来源](../learn/composition.md#来源)。

### 4. 不变量与状态 / 生命周期

- 常量在模块加载时冻结，无生命周期/状态。
- 来源归因优先级：账本显式 `source` > 命名约定；无法归因放 `unattributed`，不猜。
- `emptyPromptSegments()` 用 `PROMPT_SOURCE_ORDER` 生成降级档空骨架并保留空组。

### 5. 错误与失败语义

- 无运行时错误；未知来源名在类型层被拒绝；运行时投影只能落入这 7 组之一或 `unattributed`。

### 6. 扩展点

- 新来源与顺序调整必须同提交更新契约联合类型、`PROMPT_SOURCE_ORDER`、投影、UI 与测试。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-segments/segments.test.ts`、`purity.test.ts`、`test/prompt-preview-port.test.ts`、`test/host-prompt-preview.test.ts`、`test/prompt-preview-ui/preview-panel.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 来源](../learn/composition.md#来源)
- [prompt-preview 专题](prompt-preview.md)、[assembly README](../assembly/README.md)、[GLOSSARY](../../GLOSSARY.md)

## PromptPreviewView

### 1. 一句话职责

渲染信封——已投影好的预览视图，把宿主读面的回答裁成 UI 真正需要的字段；`PromptPreviewHandler` 是页面侧/主壳向预览 chunk 提供的唯一回调签名。

### 2. 定义 / 入口

- **类型定义**：`src/contract/prompt-preview-route.ts`（`PromptPreviewView`、`PromptPreviewHandler`）；经 `src/contract/index.ts`（域公共入口）与 `src/dsh/client/chunk-contracts.ts`（窄子入口）导出。
- **接线与搬移**：`src/client/ui-core/preview-request.ts`（`previewHandlerOf`）、`src/client/ui-core/agent-identity.ts`（`agentPromptPreviewReaderOf` 切片）、`src/control/client-contract/preview.ts`（`PromptPreviewPort`、`isPromptPreviewCapable`、`previewViewOf`）、`src/control/client-contract/http-client.ts`。
- **宿主投影**：`src/dsh/host/prompt-preview.ts`。

### 3. 行为契约

- `PromptPreviewView` 字段：
  - `agentName`：被预览的 agent 名（由调用方传入，不从响应回读）。
  - `cwd`：请求时的工作目录；`null` = 用户全局（ADR-0007）。
  - `assembledAt`：装配时刻的 ISO 8601 字符串（不是文件 mtime）。
  - `scanId`：请求令牌，与 `/state` 共用同一计数器（不是数据代次）。
  - `segments`：**恒在**；档位 ① 与 `plan-failed` 是真投影，②③④ 是 7 组空骨架。
  - `degraded?`：**缺席 = 完整装配（档位 ①）**；存在即降级。
  - `plan?`：仅档位 ① 与 ③（`static`）可能带；②④ 与 `plan-failed` 缺席。
  - `staticConfig?`：仅档位 ③ 且宿主配置可读时存在。
  - `sideEffects`：每次固定 3 条（`PROMPT_PREVIEW_SIDE_EFFECTS`）。
  - `notes`：装配来源/降级说明。
  - **不携带** `assembly` 与 `ledger`（原始产物与账本留在宿主侧）。
- `PromptPreviewHandler = (agentName, signal?) => Promise<PromptPreviewView>`；`signal` 透传以取消请求。
- `PromptPreviewPort` 是可选能力（`promptPreview(agentName, options?)`），不加入冻结的 `ControlClient` 成员表；规范结构守卫 `isPromptPreviewCapable` 判定该方法存在（只检查本端口）。当前页面预览 binder `previewHandlerOf` 经 `agentPromptPreviewReaderOf` 的 `Pick` 切片走 `AgentResourceReadPort` 规范资源路由（无读面返回 `undefined`，面板据此禁用按钮并说明未接入预览读面）。

### 4. 不变量与状态 / 生命周期

- `previewViewOf(response, agentName)` 是**纯搬移**：只复制上述字段并省略 `undefined`，不搬 `assembly` / `ledger`，不改写宿主或引擎的 `degraded` / `notes`，不在浏览器侧重造来源顺序或空骨架。
- `cwd` 跟随页面当前工作空间（与 `chainReport` 同口径）：切空间后预览读新空间的 agent 文档。
- 面板口径：`degraded === undefined` → 界面档位 `'full'`；`previewTierOf` 直接返回 `degraded.tier`。界面把 `plan-failed` 与完整档一样摆出 7 个来源组；`chain-exhausted` / `static` / `empty` 三档不摆来源组。① 即使 0 段也摆 7 组空组。
- 纯数据（无方法、可 JSON 序列化）；`sideEffects` 每次请求都必须展示。

### 5. 错误与失败语义

- `previewHandlerOf` 对非对象/无 `promptPreview` 方法的 client 返回 `undefined`，不抛错。
- 回调内的网络/HTTP 错误由 `ControlClient.promptPreview` 抛出（`UnknownAgentError` → 404，abort → 499）；视图本身不做错误包装或降级兜底。
- `previewViewOf` 不校验响应、不抛错，假设宿主返回合法 `PromptPreviewResponse`。

### 6. 扩展点

- 新增视图字段须同步 `PromptPreviewResponse`、`previewViewOf` 与响应型测试；不得把 `assembly` / `ledger` 带进渲染信封。
- 消费/渲染落点：`src/client/chunks/registry/prompt-preview-model.ts`、`prompt-preview.tsx`、`prompts.tsx`、`src/dsh/client/index.ts`。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-port.test.ts`、`test/prompt-preview-seam.test.ts`、`test/prompt-preview-ui/preview-panel.test.ts`、`test/prompt-preview-ui/preview-model.test.ts`、`test/host-prompt-preview.test.ts`、`test/i18n-preview-notes.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 段内块](../learn/composition.md#段内块)
- [prompt-preview 专题](prompt-preview.md)、[control README](../control/README.md)、[client README](../client/README.md)

## PromptPreviewResponse

### 1. 一句话职责

`POST /agent-atelier/prompt-preview` 的 200 回答体——预览读面的完整线上 DTO，包含档位信息、投影后的分段、可选 plan / staticConfig，以及 sideEffects / notes。

### 2. 定义 / 入口

- **类型定义**：`src/contract/prompt-preview-route.ts`（`PromptPreviewResponse` 及相关 DTO）；经 `src/contract/index.ts`（域公共入口）导出。
- **宿主构造**：`src/dsh/host/prompt-preview.ts`（`createPromptPreview`、`previewOnce`、`staticFallback`）；wire 路由与校验在 `src/dsh/host/wire.ts`（`handlePromptPreview`）。

### 3. 行为契约

- **请求体**（JSON 对象）：`agentName` 必填（非空字符串、≤128 字符、不含 NUL、非 `.`/`..`、不含 `/` 或 `\`，否则 400 `invalid-request`）；`cwd?`：非字符串（且非 `undefined`/`null`）→ 400；`undefined`/`null` → `null`（用户全局）；空串、超 4096 字符、含 NUL、非绝对路径 → **静默降级为 `null`**（不失败）。
- **响应字段**：`cwd`、`scanId`、`assembledAt`、可选 `assembly?`、`segments`（恒在）、`ledger`（①/`plan-failed` 真账本，其余 `[]`）、可选 `plan?`、可选 `staticConfig?`、可选 `degraded?`（① 缺席）、`sideEffects`（固定 3 条）、`notes`。
- **四档表**：

| 档位 | `degraded` | `assembly` | `ledger` | `segments` | `plan` | `staticConfig` | `notes` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ① 完整 | 无 | 有 | 真账本 | 真投影 | 有 | 无 | `freshness` + 账本/遮蔽相关 |
| `plan-failed` | `{tier:'plan-failed', ...}` | 有 | 真账本 | 真投影 | 无 | 无 | 与 ① 相同（不改写） |
| ② `chain-exhausted` | `{tier:'chain-exhausted', ...}` | 无 | `[]` | 空骨架 | 无 | 无 | `freshness`、`tierChainExhausted` |
| ③ `static` | `{tier:'static', ...}` | 无 | `[]` | 空骨架 | 有则带 | 可读则有 | `freshness`、`tierStatic`、可选 `staticConfigSource` |
| ④ `empty` | `{tier:'empty', ...}` | 无 | `[]` | 空骨架 | 无 | 无 | `freshness`、`tierEmpty` |

- **协议**：仅 `POST`（其他方法 405 `method-not-allowed`）；非 state 路由先校验 `x-dsh-agent-atelier: 1`（缺失/不符 → 403 `forbidden`）与 `content-type: application/json`（不符 → 415 `unsupported-media-type`）；body 必需（缺失 → 400）、>1 MiB → 413 `payload-too-large`；预览读面未挂载 → 503 `unavailable`。
- 宿主侧完成投影与降级：`segments` 总是存在，浏览器不重造；`sideEffects` 每次固定返回同一份声明；`plan-failed` 仍是真装配（有 `assembly` / `ledger` / 真投影），只是 `plan` 缺席并追加 `degraded.tier = 'plan-failed'`。

### 4. 不变量与状态 / 生命周期

- 响应纯数据（无方法、可 JSON 序列化）；同一请求在相同状态与 clock 下稳定（`assembledAt` / `scanId` 除外）。
- `PromptPreviewAssembly` 与宿主装配产物、`PromptPreviewLedgerEntry` 与 `PromptSectionLedgerEntry` 互相可赋值（由 `test/host-prompt-preview.test.ts` 钉住）。

### 5. 错误与失败语义

- wire 状态映射：400 `invalid-request`、403 `forbidden`、404 `not-found`（`UnknownAgentError` 不降级）、405 `method-not-allowed`、413 `payload-too-large`、415 `unsupported-media-type`、499 `aborted`（abort 原样抛出，不折成降级）、500 `internal`、503 `unavailable`。
- 宿主内部失败折叠为降级档：`ChainExhaustedError` → ②；宿主面不可用（无 control 服务 / 无 live agent / 无 scoped ctx / 无 model selection / 无 tools / 无 systemPrompt / 相关调用抛错）→ ③；`composeSession` 的其他非预期异常 → ④（`registryUnreadable` 项）。
- `UnknownAgentError` 与 abort 是唯二不被降级吸收的失败，必须映射为 404 / 499。

### 6. 扩展点

- 新增字段须同步 `PromptPreviewView` 搬移、wire 测试与 UI 模型；构造逻辑集中 `src/dsh/host/prompt-preview.ts`，路由集中 `src/dsh/host/wire.ts`。
- `notes` / `sideEffects` 在 `PromptPreviewNote` 的闭集里，渲染侧按 `messageKey + params` 查字典，不经 `diagnosticText` wire 通道。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-route/wire.test.ts`、`test/host-prompt-preview.test.ts`、`test/prompt-preview-port.test.ts`、`test/prompt-preview-seam.test.ts`、`test/prompt-preview-ui/preview-model.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 来源](../learn/composition.md#来源)
- [prompt-preview 专题](prompt-preview.md)、[dsh README](../dsh/README.md)、[ADR-0009 预览数据来源](../adr/0009-prompt-preview-data-source.md)

## PromptPreviewDegradation

### 1. 一句话职责

预览降级的四档分类、每档的缺口清单与静态配置行形状；用数据说明「为什么这不是一份完整装配结果」。

### 2. 定义 / 入口

- **类型定义**：`src/contract/prompt-preview-route.ts`（`PromptPreviewDegradation`、`PromptPreviewTier`、`PROMPT_PREVIEW_TIERS`、`PromptPreviewMissingItem`、`PromptPreviewMissing`、`PromptPreviewStaticRow`，以及关联 DTO `PromptPreviewAssembly`、`PromptPreviewSection`、`PromptPreviewContext`、`PromptPreviewToolDeclaration`、`PromptPreviewLedgerEntry`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现**：`src/dsh/host/prompt-preview.ts`；wire 在 `src/dsh/host/wire.ts`。

### 3. 行为契约

- `PromptPreviewTier = 'chain-exhausted' | 'static' | 'empty' | 'plan-failed'`；`PROMPT_PREVIEW_TIERS` 按此顺序冻结。完整装配（①）**没有对应字符串**，判据是 `degraded === undefined`。
- `PromptPreviewMissingItem`（7 值）：`'session' | 'live-agent' | 'model-selection' | 'tool-resolution' | 'host-assembly' | 'host-config' | 'plan'`。
- `PromptPreviewMissing` 继承 `DiagnosticWire<PreviewMissingKey>`，另有 `item`、`reason`（给人读）、`message`。
- `PromptPreviewDegradation` 继承 `DiagnosticWire<PreviewMissingKey>`：`tier`、`reason`、可选 `report?`（仅 ② 带 `ChainResolutionReport`）、`missing`。
  - `reason`：③ 复制 `missing[0].reason`；② 是 `ChainExhaustedError.message` 原样；④ 是 `errorMessage(error)`；②④ 不键化，③ 的 `messageKey` / `params` 与 `missing[0]` 相同。
  - `missing`：② 为 `session` + `chainExhausted`；④ 为 `session` + `registryUnreadable`；③ 首项为触发回退的缺口，其后若 `staticConfig` 不可读追加 `host-config` + `noEffectiveConfig`；`plan-failed` 为 `[{item: 'plan', reason}]`（无 `messageKey`）。
- `PromptPreviewStaticRow`：`{id, name, config}`；只在 `fiber.effectiveConfig !== undefined` 时读取（绝不用未求值的 `options.config`），`id` 取字符串 `options.id` 否则索引字符串。
- 关联 DTO：`PromptPreviewSection {name, text, interpolate?}`、`PromptPreviewContext {name, text, interpolate?}`、`PromptPreviewToolDeclaration {name, description, parameters, deferLoading?}`、`PromptPreviewAssembly {sections, contexts, variables, tools}`、`PromptPreviewLedgerEntry {sectionName, planName?, source?, layer?, rewrittenByWaterfall?, shadowedBy?, parts?}`。

### 4. 不变量与状态 / 生命周期

- 档位来源：① `composeSession` 成功且 `safePlan` 成功；`plan-failed` = 装配成功、`safePlan` 失败（保留真 `assembly` / `ledger` / `segments`，去掉 `plan`，追加 `degraded`，`notes` 不改写）；② `composeSession` 抛 `ChainExhaustedError`；③ 宿主读面不可用；④ `composeSession` 抛其他异常。
- ③ 首缺口固定键表：无 control → `session` + `noControlService`；无 live agent → `live-agent` + `noLiveSession`；无 scoped ctx → `live-agent` + `noScopedContext`；无 model selection → `model-selection` + `noModelSelection`；无 tools → `tool-resolution` + `noToolsService`；`tools.getAll` 抛错 → `tool-resolution` 无键；无 systemPrompt → `host-assembly` + `noSystemPromptService`；`assemble` 抛错 → `host-assembly` 无键；`staticConfig` 不可读 → `host-config` + `noEffectiveConfig`。
- `staticConfig` 读取：挑 `options.name` 以 `dsh-system-prompt` 结尾且 `fiber.effectiveConfig !== undefined` 的 loader 条目；为空则 `undefined` 并产生缺口。
- **账本缺席不是降级档**：账本服务缺失/为空由 `notes` 表达（`noPromptLedger` 与 `noAtelierSections` 互斥），不改变档位。
- 每次降级回答仍必带 `sideEffects`（3 条）与 `notes`（首项恒 `freshness`）。

### 5. 错误与失败语义

- 降级是数据不是异常：除 `UnknownAgentError`（→ 404）与 abort（→ 499）外，宿主读面失败都被吸收进四档；`signal` 在关键点前后 `throwIfAborted`。
- 消费方不得把「缺席」当「空」：`degraded` 缺席才表示完整；`report` 缺席于非 ② 档；`staticConfig` 缺席于未读取或不可读。

### 6. 扩展点

- 新增档位 = contract + wire + UI 模型 + i18n 四边同步；新增缺口项须同时更新 `PromptPreviewMissingItem`、`PreviewMissingKey` 与词典。
- 实现：`src/dsh/host/prompt-preview.ts`（`previewOnce`、`staticFallback`、`readStaticConfig`）；消费：`src/control/client-contract/preview.ts`、`src/client/chunks/registry/prompt-preview-model.ts`。

### 7. 示例或测试指针

- 测试：`test/host-prompt-preview.test.ts`、`test/prompt-preview-route/wire.test.ts`、`test/prompt-preview-ui/preview-model.test.ts`、`preview-panel.test.ts`、`test/i18n-preview-notes.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 来源](../learn/composition.md#来源)
- [prompt-preview 专题](prompt-preview.md)、[dsh README](../dsh/README.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)

## AgentProviders

### 1. 一句话职责

agent 来源 provider 的注册中心接口——插件在宿主行注册/注销来源（内置、项目、用户、bundled），并订阅变更。

### 2. 定义 / 入口

- **类型定义**：`src/contract/providers.ts`（`AgentProviders` 与服务键 `AGENT_PROVIDERS_SERVICE = 'agentProviders'`）；经 `src/contract/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **实现**：`src/providers/registry.ts`（`createAgentProviders`）；宿主接线 `src/dsh/host/providers.ts`（`applyProviders`）。
- **消费者**：`src/catalog/discovery.ts`、`src/dsh/host/core.ts`、`src/dsh/host/ui-host.ts`、`src/control/*`。

### 3. 行为契约

- `apiVersion`：`typeof SERVICE_API_VERSION`（值 `1`）。
- `registerAgentProvider(create)`：`create` 收到 `ProviderControl`（`{signal, invalidate}`）；返回**注销函数**（幂等）。实现先创建 `AbortController` 与 `control`，再 `create(control)`，随后校验重复 `id` 与重复 `source`，通过才 push 并 `notify()`。
- `listAgentProviders()`：当前存活 provider，按 `rank` 升序、同 rank 保持注册序。
- `onChange(listener)`：订阅注册/注销/失效通知；返回取消订阅函数。通知按快照遍历，监听者抛错不破坏注册表。
- 默认接线注册 5 个 fs provider：`project-dsh`（100，untrusted）、`project-agents`（200，untrusted）、`user-dsh`（400，untrusted）、`user-agents`（500，untrusted）、`bundled`（600，trusted，固定读包内 `bundled/` 目录、绕过宿主 fs）；rank 全部取自 `AGENT_SOURCE_RANK`。
- `applyProviders` 判定需 `apiVersion === SERVICE_API_VERSION` 且 `registerAgentProvider` 为函数；不匹配时按缺失或版本错误抛错；通过 `ctx.effect` 注册 5 个默认 provider 并返回 disposer。

### 4. 不变量与状态 / 生命周期

- `AgentProviders` 是普通对象（非 Cordis `Service`），对象键恰为 `apiVersion`、`listAgentProviders`、`onChange`、`registerAgentProvider`（`test/plugin.test.ts` 钉死）。
- 注销时移除 provider、`abort()` 其 `control.signal`、`notify()`；重复调用幂等。
- `control.invalidate()`、注册、注销三处都触发 `onChange`。

### 5. 错误与失败语义

- 重复 `id` → abort 新 provider 并抛 `agent provider "<id>" is already registered`；重复 `source` → abort 并抛 `agent source "<source>" is already served by provider "<id>"`；不留下半注册状态。
- 外源 provider 的 `create` 抛错则注册失败、`control` 随之中止；服务缺失与 `apiVersion` 不匹配均抛错（不静默忽略）。
- 注销后 `signal.aborted === true`、`invalidate()` 不再产生有效通知；消费者应检查 `signal.aborted`。

### 6. 扩展点

- 插件可经 `ctx.get(AGENT_PROVIDERS_SERVICE)` 注册新 provider；新来源需派生唯一 `id` 与未占用的 `source`。
- 实现落点：`src/providers/registry.ts`、`src/providers/fs/source.ts`、`src/dsh/host/providers.ts`。

### 7. 示例或测试指针

- 测试：`test/providers-registry.test.ts`、`test/plugin.test.ts`、`test/host-wiring.test.ts`、`test/source-provider.test.ts`、`test/discovery.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · provider](../learn/README.md#provider)
- [providers README](../providers/README.md)、[providers fs 子入口](../../src/providers/fs/index.ts)、[dsh README](../dsh/README.md)

## AgentSourceProvider

### 1. 一句话职责

一个 agent 文档来源的读写端口——列目录项、按条目读原始文档；宿主通过它发现并读取各来源的 `*.agent.md`。

### 2. 定义 / 入口

- **类型定义**：`src/contract/providers.ts`（`AgentSourceProvider`、`ProviderLookupOptions`、`SourceEntry`、`SourceDocument`、`SourceRead`、`ProviderControl`）；经 `src/contract/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **实现**：`src/providers/fs/source.ts`（`createFileSystemAgentProvider`）、`src/providers/fs/absence.ts`、`src/providers/fs/node.ts`、`src/providers/fs/host.ts`；经 `src/providers/fs/index.ts`（窄子入口）导出。

### 3. 行为契约

- `AgentSourceProvider` 字段：`id`、`source`（`AgentSource`，同一 `source` 只允许一个 provider）、`rank`（小在前）、`trust`（`'trusted' | 'untrusted'`）、`origin`（`AgentOrigin`）、`format`（`'agent-md'`）、`apiVersion`（`typeof SERVICE_API_VERSION`）、`listEntries(options)`、`readDocument(entry, options)`。
- `listEntries` 返回 `readonly SourceEntry[] | undefined`：`undefined` 表示根缺失/不可解析 → 发现流程跳过该来源，不报错；`SourceEntry {name, kind, path, providerId, sourceRef?}`，`path` 为绝对路径。
- `readDocument` 返回 `SourceRead`（共享基面 `SourceReadBase` + 字面量 `kind` 判别）：`SourceTextRead`（`kind:'text'`、`document:{path, text}`，`text` 原样未解析）或 `SourceMissingRead`（`kind:'missing'`、`path`、`reason: SourceMissingReason = 'absent' | 'not-text' | 'unavailable'`）。
- `ProviderLookupOptions {cwd?, projectRoot?, signal?}`：`projectRoot` 由注册中心按查询解析后传入（provider 不自行解析项目根）；`undefined` 表示仅用户级来源。
- `ProviderControl {signal, invalidate}`：`signal` 在 provider 注销时 abort；`invalidate()` 触发 `AgentProviders.onChange`。
- FS provider 行为：先 `resolveRoot(projectRoot)` 再 `listDirectory(root, signal)`，任一返回 `undefined` 则 `listEntries` 返回 `undefined`；`readDocument` 路径为 `<entry.path>/<entry.name>.agent.md`，`readTextFile` 返回 `undefined` → `missing/absent`。缺失错误码（`ENOENT`、`ENOTDIR`、`EISDIR`、`FS_NOT_FOUND`、`FS_NOT_DIRECTORY`；host fs 另把 `FS_NOT_TEXT` 视作缺文本）折成 `undefined`。

### 4. 不变量与状态 / 生命周期

- 返回路径必须为绝对路径；`readDocument` 原样返回文本，解析与 frontmatter 校验在 catalog 域完成。
- `signal` abort 时 I/O 应尽快拒绝/返回；注销后 `control.signal.aborted === true`。
- provider 是无状态适配器，不缓存根解析结果。

### 5. 错误与失败语义

- 根缺失/不可解析 → `undefined`（跳过）不抛错；单条目文档缺失 → `SourceRead` 的 `missing` 变体；真正 I/O 错误（权限等不可折成缺席的）按宿主实现抛出，由上层发现流程处理。
- `trust: 'untrusted'` 的解析失败降级为诊断；`trust: 'trusted'` 的失败构造 `AgentDocumentError`。

### 6. 扩展点

- 新增来源实现只需满足本接口并在 `AgentProviders` 注册；共享路径解析、信任分类与 `source` 唯一性由注册中心约束。
- 实现落点：`src/providers/fs/{source,absence,node,host}.ts`；注册：`src/providers/registry.ts`、`src/dsh/host/providers.ts`。

### 7. 示例或测试指针

- 测试：`test/source-provider.test.ts`、`test/providers-registry.test.ts`、`test/discovery.test.ts`、`test/host-wiring.test.ts`、`test/plugin.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · provider](../learn/README.md#provider)
- [providers README](../providers/README.md)、[catalog README](../catalog/README.md)、[providers fs 窄子入口](../../src/providers/fs/index.ts)

## SERVICE_API_VERSION

### 1. 一句话职责

provider 服务契约的版本号——`AgentProviders` 与每个 `AgentSourceProvider` 对象都带同一 `apiVersion`，宿主接线做严格等值校验。

### 2. 定义 / 入口

- **定义**：`src/contract/providers.ts`（字面量 `1`）；经 `src/contract/index.ts`（域公共入口）与 `src/index.ts`（bundle 兼容入口）导出。
- **使用**：`src/providers/registry.ts`（`createAgentProviders` 暴露 `apiVersion`）、`src/providers/fs/source.ts`、`src/dsh/host/providers.ts`（`isAgentProviders` / `applyProviders`）。

### 3. 行为契约

- 值为 `1`；`AgentProviders.apiVersion` 与 `AgentSourceProvider.apiVersion` 共享 `typeof SERVICE_API_VERSION` 类型。
- 校验只在运行时入口：`isAgentProviders` 要求 `apiVersion === SERVICE_API_VERSION` 且 `registerAgentProvider` 为函数；`applyProviders` 对外源服务做同样校验，不匹配抛 `...has apiVersion <X>, expected 1`。
- 版本缺失（`undefined`）同样视为不匹配；默认 provider 创建时带 `SERVICE_API_VERSION`。

### 4. 不变量与状态 / 生命周期

- 模块加载即冻结的字面量，无生命周期/状态；类型层只保证字面量 `1`，运行期入口做等值校验。
- 升级版本是破坏性契约变更：所有 provider、注册表、宿主接线与测试同步更新，旧版本被拒绝（抛错，不兼容运行）。

### 5. 错误与失败语义

- 版本不匹配 → `applyProviders` 抛错；`isAgentProviders` 返回 `false` 导致服务查找失败 → 缺失服务错误（`...requires the "agentProviders" service...`）。

### 6. 扩展点

- 新增不兼容字段时递增版本号并在 `applyProviders` 同步校验；不允许消费方绕过版本检查直接用外源服务。

### 7. 示例或测试指针

- 测试：`test/plugin.test.ts`、`test/providers-registry.test.ts`、`test/source-provider.test.ts`、`test/host-wiring.test.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · provider](../learn/README.md#provider)
- [providers README](../providers/README.md)、[dsh README](../dsh/README.md)、[contract README](../contract/README.md)

## AGENT_CONTROL_SERVICE

### 1. 一句话职责

Cordis 宿主服务查找用的字符串 key；把宿主行的服务名冻结为契约常量，避免各域手工抄写字符串。

### 2. 定义 / 入口

- **定义**：`src/contract/service-keys.ts`（`AGENT_CONTROL_SERVICE` 等 4 个 key）与 `src/contract/providers.ts`（`AGENT_PROVIDERS_SERVICE`）；经 `src/contract/index.ts`（域公共入口）导出。
- **提供/消费**：`src/dsh/host/core.ts`（provide `agentProviders` / `agentRegistry` / `aliasRegistry` / `agentControl`）、`src/dsh/host/assembly.ts`（provide `agentAssembly` 与 `promptLedger`）、`src/dsh/host/ui-host.ts`、`src/dsh/host/prompt-preview.ts`、`src/dsh/host/providers.ts`、`src/catalog/discovery.ts`、`src/catalog/alias-registry.ts`。

### 3. 行为契约

| 常量 | 值 | 提供的服务/角色 |
| --- | --- | --- |
| `AGENT_CONTROL_SERVICE` | `'agentControl'` | 控制/组合服务：写面与组合面（草稿、commit、chain、plan、composeSession 等），由 `./core` 宿主行 provide。 |
| `AGENT_ASSEMBLY_SERVICE` | `'agentAssembly'` | 提示词装配/账本服务（`AgentAssembly`）。 |
| `AGENT_REGISTRY_SERVICE` | `'agentRegistry'` | agent 文档注册表读取服务（`AgentRegistry`）。 |
| `ALIAS_REGISTRY_SERVICE` | `'aliasRegistry'` | 别名注册表服务（`AliasRegistry`）。 |
| `AGENT_PROVIDERS_SERVICE` | `'agentProviders'` | provider 注册中心（`AgentProviders`），定义在 `src/contract/providers.ts`。 |

#### AGENT_REGISTRY_SERVICE

`'agentRegistry'`：由 `src/dsh/host/core.ts` provide；`src/catalog/discovery.ts` 的 `createAgentRegistryService` 产出读面；刻意不叫 `'agents'`（那是宿主原生服务名，会冲突）。

概念见 [宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)。

#### ALIAS_REGISTRY_SERVICE

`'aliasRegistry'`：由 `src/dsh/host/core.ts` provide 并注入 `readDefaultPair`；`src/catalog/alias-registry.ts` 的 `createAliasRegistryService` 产出读面。

概念见 [宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)。

#### AGENT_ASSEMBLY_SERVICE

`'agentAssembly'`：由 `src/dsh/host/assembly.ts` 的宿主行 provide 并持有共享 `PromptLedger`；`optionalAssembly` 读取缺失时 `ControlSnapshot.assemblies` 为空映射、summon 警告并跳过装配。

概念见 [宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)。

#### AGENT_PROVIDERS_SERVICE

`'agentProviders'`：由 `src/dsh/host/core.ts` provide；`src/providers/registry.ts` 的 `createAgentProviders` 实现；`applyProviders` 按它取注册中心，缺失直接抛错。

概念见 [宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)。

### 4. 不变量与状态 / 生命周期

- 5 个字面量由 `test/plugin.test.ts` 钉死为 `['agentRegistry','aliasRegistry','agentProviders','agentControl','agentAssembly']`；`host-wiring.test.ts` 证明这些常量就是宿主查找 key。
- 服务 key 是字符串常量，无状态；宿主行每次 `ctx.get(key)` 查找。
- 浏览器端不持有 Cordis 服务，只持有 wire client；服务 key 仅用于宿主/插件侧查找。

### 5. 错误与失败语义

- 服务未挂载 → `ctx.get` 返回 `undefined`，由调用方决定降级或抛错（例如 `prompt-preview` 进入 `static` 档并记 `noControlService` 缺口；`applyProviders` 缺服务直接抛错）。
- 使用错误 key 名（如 `'agents'`）会查找失败或误命中宿主原生服务——这正是常量被测试钉死的原因。

### 6. 扩展点

- 新增跨域宿主服务应先在此登记 key，并更新 `test/plugin.test.ts` 的键表断言。
- 服务实现与 provide 落点在 `src/dsh/host/*` 与各域工厂；contract 只存 key 字符串。

### 7. 示例或测试指针

- 测试：`test/plugin.test.ts`、`test/host-wiring.test.ts`、`test/host-prompt-preview.test.ts`、`test/agent-assembly.test.ts`、`test/providers-registry.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [dsh README](../dsh/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[contract README](../contract/README.md)

## AtelierT

### 1. 一句话职责

本包 UI 文案的类型安全翻译函数——按键查字典，键上是否带 `{占位符}` 决定是否必须传 `params`，在编译期拒绝错键、缺参、多参、错参名。

### 2. 定义 / 入口

- **类型定义**：`src/contract/locale.ts`（`AtelierT`、`Placeholders`、`NoParamKeys`、`WithParamKeys`、`PropsLocale`）；经 `src/contract/index.ts`（域公共入口）与 `src/client/index.ts`（域公共入口）导出。
- **运行期**：`src/client/locales/zh.ts`（中文字典默认导出）、`src/client/locales/en.ts`（英文字典默认导出）、`src/client/locales/index.ts`（`AtelierKey` / `AtelierDict`、`ATELIER_NS`、`registerAtelierLocales`、`atelierTranslator`、`AtelierLocaleFace` 镜像）；主 bundle 的全局译者运行时在 `src/client/ui-react/translator-runtime.tsx`，连接器在 `src/dsh/client/index.ts`；chunk 座位契约在 `src/dsh/client/chunk-contracts.ts`。

### 3. 行为契约

- `Placeholders<S>`：递归提取模板字符串中的 `{name}` 占位名（联合类型）。
- `NoParamKeys<K, D>`：键集合中字典值不含占位符的键；`WithParamKeys<K, D>`：含至少一个占位符的键。
- `AtelierT<K, D>` 两个重载：无参键只传 key；有参键必须传 `params`，参数名恰为占位符集合、值均为 `string`。
- `PropsLocale<K, D>`：通用形状，描述组件 `Props` 里 `t` 座位的形状；本仓 `main` 注册不再声明 locale 座位、不合并 `LocaleNamespaceMap`，主 bundle 组件改由全局运行时的 `useTranslator()` 取 `t` / `T`。
- 运行期字典：`zh.ts` 默认导出中文键真相，`index.ts` 由其推导 `AtelierKey`（`keyof typeof zh`）与 `AtelierDict`（`typeof zh`）；`en.ts` 默认导出并以 `as const satisfies Record<AtelierKey, string>` 强制覆盖全部键（漏键编译失败）。
- `atelierTranslator(locale)` 返回 `locale.bind(ATELIER_NS)`，读取**当前语言**实时切换文案（不缓存语言）；全局运行时在每次 locale revision 变化时包一层新的 `t` 引用并重新 `createTransText(t)` 封装 `T`（保留按引用换型 / 重渲染语义）。
- `DiagnosticKey` 是 `AtelierKey` 的子集（`test/i18n-diagnostic-emit.test.ts` 钉住）；键的存在以 `zh.ts` 为运行期真相。

### 4. 不变量与状态 / 生命周期

- 无状态/纯函数；对同一 locale 与 key 稳定返回当前语言文案；语言切换由绑定对象在读取时解析。
- 类型层与字典同提交演进：`zh.ts` 是键全集，`en.ts` 与占位符类型跟随。

### 5. 错误与失败语义

- **编译期**：错键、有参键漏 `params`、多传/错传参数名、不合并 locale 命名空间却写 `locale: 'agentAtelier'`、未声明座位却访问 `props.t` 等均产生 TS 类型错误；由 `test/i18n-types.test.ts` 的 `test/fixtures/i18n/*.ts`（`diag-*.ts`、`seat-*.ts`、`panel-props-no-t.ts`、`wrong-param-name.ts` 等）用预期诊断码钉死。
- **运行期**：字典缺键（不应发生）按宿主 i18n 约定回退（键名或默认文案），不抛错；参数缺失/未知占位符的防护在类型层。

### 6. 扩展点

- 新增文案键先加 `zh.ts`（`AtelierKey` 自动扩展），`en.ts` 必须补齐；新增占位符后 `AtelierT` 自动要求调用方传对参数。
- 渲染 helper 在 `src/control/client-contract/diagnostic-text.ts`（`diagnosticText`）与 UI 组件；主 bundle 的座位接线在 `src/client/ui-react/translator-runtime.tsx`，连接器在 `src/dsh/client/index.ts` 安装它。

### 7. 示例或测试指针

- 测试：`test/i18n-types.test.ts`、`test/fixtures/i18n/seat-ok.ts`、`test/fixtures/i18n/seat-without-locale.ts`、`test/host-client-t-seat.test.tsx`、`test/chunk-i18n.test.ts`、`test/i18n-panel.test.ts`、`test/trans-text.test.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](i18n.md)、[client README](../client/README.md)、[dsh README](../dsh/README.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)

## DiagnosticParams

### 1. 一句话职责

诊断文案的 i18n 中间层契约——`DiagnosticParams` 定义可传的插值标量，`DiagnosticWire` 定义「消息 + 可选键 + 可选参数」的线上形状，`DiagnosticKeyTable` 冻结允许的键闭集（运行时以 `zh.ts` 为真相）。

### 2. 定义 / 入口

- **定义**：`src/contract/diagnostics.ts`（`DiagnosticParams`、`DiagnosticWire`、`DiagnosticKeyTable`、`DiagnosticKeysOf`、`DiagnosticKey`、各族键别名、`ScopeNoticeKeyTable`、`ScopeNoticeKey`）；经 `src/contract/index.ts`（域公共入口）导出。
- **渲染点**：`src/control/client-contract/diagnostic-text.ts`；字典 `src/client/locales/zh.ts` / `en.ts`。

### 3. 行为契约

- `DiagnosticParams`：只允许 `string | number` 的只读记录；原样透传、不翻译；枚举词（`ChainSkipReason`、`RouteHealth`、层名等）不进参数。
- `DiagnosticWire<K = DiagnosticKey>`：`message` **永久保留**（日志、测试、兜底）；`messageKey?` 缺席或不在闭集时显示 `message`，**绝不显示键名**；`params?` 仅与 `messageKey` 搭配，键存在时用于查字典插值。
- `DiagnosticKeyTable`（7 族，键形 `diagnostic.<family>.<camelCode>[.<slot>]`）：
  - `agent`（7 个 code；`unparseableFrontmatter` = `never`，其余 `null`）；
  - `alias`（`unparseableRegistry` = `never`，`invalidRegistry` 15 个 slot）；
  - `finding`（6 个 code；`unknownAlias` 1:2 slot：`builtInAliasNeedsDefaultPair` / `notInRegistry`，其余 `null`）；
  - `write`（多 slot；`unparseableFrontmatter` / `invalidContent` / `ioError` = `never`）；
  - `segment`（`aliasMismatch` / `missingFromAssembly` 均 `null`）；
  - `lint`（`volatileBeforeStable` 为 `null`，但 ADR-0010 不将其键化，保留 `message`）；
  - `preview`（20 个无 code 键：`missing` 9 / `notes` 8 / `sideEffects` 3）。
  - slot 值 `null` 表示无子变体（键即 `...<code>`）；`never` 表示无键（仅 `message`）；`string[]`/对象表示带 slot 枚举。
- `DiagnosticKeysOf<F>` 生成某族键的并集模板字面量类型；`DiagnosticKey` 为 7 族并集；`PreviewMissingKey` / `PreviewNotesKey` / `PreviewSideEffectKey` 按前缀从 `PreviewDiagnosticKey` 提取。
- `ScopeNoticeKeyTable` / `ScopeNoticeKey`：4 条 scope 通知键（`scopeNotice.*`），**独立于** `DiagnosticKeyTable`，不进入 `DiagnosticWire` 的 `K`。

#### DiagnosticWire

所有诊断形状复用的基座：`{message, messageKey?, params?}`。`AgentDiagnostic`、`AliasDiagnostic`、`PromptSegmentDiagnostic`、`PromptPreviewMissing`、`PromptPreviewDegradation`、`PromptPreviewNote` 都扩展它；`message` 永不缺席，`messageKey` 只在闭集允许时出现。

- **渲染**（`diagnosticText(t, diag, fallback)`）：键域由 `DiagnosticKey` 与 `KeySeat<K>` 在编译期约束，运行期把键变量交给译者；`messageKey` 在闭集且字典有键 → 翻译 `params`；否则返回 `message`；不显示 key 名。
- `notes` / `sideEffects` 不进 `diagnosticText` wire 通道，由渲染侧按 `messageKey + params` 直接查字典。

概念见 [Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)。

### 4. 不变量与状态 / 生命周期

- 闭集是契约，运行期真相仍是 `zh.ts` 的 `AtelierKey`；`DiagnosticKey ⊆ AtelierKey` 由测试钉住。
- 纯类型与常量（表为类型定义），无状态、无生命周期；渲染是纯函数。

### 5. 错误与失败语义

- 诊断是数据：渲染永不因未知键抛错——未知/缺席回退 `message`；`params` 只做字符串插值。
- 表内 `never` 的 code 不允许生成 `messageKey`（编译期拒绝）；`DiagnosticParams` 拒绝对象/布尔/数组参数。
- `ScopeNoticeKey` 与 `DiagnosticKey` 互不赋值；混用是编译错误。

### 6. 扩展点

- 新增诊断族先扩展 `DiagnosticKeyTable`，再补 `zh.ts` / `en.ts` 与发射测试。
- 生产侧：`src/catalog/{discovery,frontmatter,registry-file,alias-registry}.ts`、`src/resolve/observations.ts`、`src/assembly/{planner,segments}.ts`、`src/dsh/host/prompt-preview.ts`、`src/control/*`。

### 7. 示例或测试指针

- 测试：`test/i18n-diagnostic-emit.test.ts`、`test/i18n-diagnostic-render.test.ts`、`test/i18n-preview-notes.test.ts`、`test/i18n-types.test.ts`、`test/fixtures/i18n/diag-ok.ts`、`test/fixtures/i18n/diag-missing-slot.ts`。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)
- [i18n 索引](i18n.md)、[contract README](../contract/README.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## PromptPreviewNote

### 1. 一句话职责

预览响应的说明性文案条目（`notes`）与固定副作用声明（`sideEffects`）的线上形状；带可选 `messageKey` 供 UI 翻译，`message` 始终保留作兜底。

### 2. 定义 / 入口

- **定义**：`src/contract/prompt-preview-route.ts`（`PromptPreviewNote`、`PROMPT_PREVIEW_SIDE_EFFECTS`）；键闭集在 `src/contract/diagnostics.ts` 的 `preview` 族（`PreviewMissingKey` / `PreviewNotesKey` / `PreviewSideEffectKey`）；经 `src/contract/index.ts`（域公共入口）导出。
- **实现与渲染**：`src/dsh/host/prompt-preview.ts`；`src/client/chunks/registry/prompt-preview-model.ts`、`src/client/locales/{zh,en}.ts`。

### 3. 行为契约

- `PromptPreviewNote`：`message`（永久保留，键缺席/未知时回退此文案）、可选 `messageKey?`（仅限 `notes` 8 键或 `sideEffects` 3 键，共 11 键）、可选 `params?`（`DiagnosticParams`，例如 `summonMaskUnapplied` 的 `{count, affected}`）。
- 预览闭集 20 键（`diagnostic.preview.*`）：
  - `missing`（9）：`noControlService`、`noLiveSession`、`noScopedContext`、`noModelSelection`、`noToolsService`、`noSystemPromptService`、`chainExhausted`、`registryUnreadable`、`noEffectiveConfig`；
  - `notes`（8）：`freshness`、`noAtelierSections`、`noPromptLedger`、`summonMaskUnapplied`、`tierChainExhausted`、`tierEmpty`、`tierStatic`、`staticConfigSource`；
  - `sideEffects`（3）：`executesWaterfall`、`notSideEffectFree`、`pointInTime`。

#### PROMPT_PREVIEW_SIDE_EFFECTS

冻结的 3 条 `PromptPreviewNote`（`Object.freeze`），顺序固定为 `executesWaterfall` / `notSideEffectFree` / `pointInTime`，各带固定中文 `message`；契约层持有唯一一份文案，路由与 UI 共用，消费方不得改写或复制。

- **notes 生成规则**：① `freshness` 恒有；无账本服务 → `noPromptLedger`，读到但为空 → `noAtelierSections`（互斥）；`maskUnappliedNote` 读 `AGENT_SUMMON_HEALTH_SERVICE` 的 `all()`，非空 → `summonMaskUnapplied`；② `[freshness, tierChainExhausted]`；③ `[freshness, tierStatic]`，`staticConfig` 可读再追加 `staticConfigSource`；④ `[freshness, tierEmpty]`；`plan-failed` 保持 ① 的 `notes` 不改写。
- `notes` 与 `sideEffects` 不进 `diagnosticText` wire 通道：渲染侧按 `messageKey + params` 查字典，键缺席/未知回退 `message`。

概念见 [组装与提示词 · 来源](../learn/composition.md#来源)。

### 4. 不变量与状态 / 生命周期

- 每次 `PromptPreviewResponse.sideEffects` 都等于 `PROMPT_PREVIEW_SIDE_EFFECTS`（3 条）；UI 必须展示，不可省略或折叠掉。
- 纯数据（无方法、可 JSON 序列化）；`PROMPT_PREVIEW_SIDE_EFFECTS` 冻结、模块级单例。

### 5. 错误与失败语义

- 无运行时抛错：`PromptPreviewNote` 是数据形状；生成侧只返回或省略键，不做异常路径。
- 未知键/缺键时渲染回退 `message`，绝不显示键名；`params` 缺省时按渲染层约定处理占位符。

### 6. 扩展点

- 新增说明条目先加 `notes` 键（`DiagnosticKeyTable.preview` + 词典）或直接以 `message` 兜底；修改副作用声明必须同改 `PROMPT_PREVIEW_SIDE_EFFECTS`、文案字典与测试。
- 生产：`src/dsh/host/prompt-preview.ts`；消费：`src/control/client-contract/preview.ts`、`src/client/chunks/registry/prompt-preview-model.ts`。

### 7. 示例或测试指针

- 测试：`test/i18n-preview-notes.test.ts`、`test/host-prompt-preview.test.ts`、`test/prompt-preview-ui/preview-model.test.ts`、`preview-panel.test.ts`、`test/i18n-diagnostic-emit.test.ts`。

### 8. 相关链接

- 概念：[组装与提示词 · 来源](../learn/composition.md#来源)
- [prompt-preview 专题](prompt-preview.md)、[i18n 索引](i18n.md)
- [ADR-0009 预览数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)- [prompt-preview 专题](prompt-preview.md)、[i18n 索引](i18n.md)
- [ADR-0009 预览数据来源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)


## ResourceIdentity

### 1. 一句话职责

管理归属原语的资源身份：稳定种类、资源键与作用域的只读三元组；外部只能声明 `RESOURCE_KINDS` 已登记的种类。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`ResourceIdentity`、`RESOURCE_KINDS`、`RESOURCE_SCOPES`）；经 `src/contract/index.ts` 导出。
- **消费者**：`src/control/policy-management/index.ts` 的归属解析与 `src/control/model-group/generic-policy-manager.ts` 的层/组键寻址。

### 3. 行为契约

- `kind` 取 `RESOURCE_KINDS` 之一（v1：`agent-definition`、`alias`、`model-entry`、`model-prompt-group-selection`）；新增种类必须改契约表。
- `key` 为该种类内原样资源键（模型组态为 `modelGroupOf` 原始字符串，可以是任意文本）；`scope` 取 `RESOURCE_SCOPES` 之一：`project`（项目根）、`user`（用户 home）、`host`（宿主全局）。
- 资源实例与可选 owner 标签组成 `ResourceDeclaration`；标签随资源存储，不另设绑定表。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法；相同三元组即同一资源实例，批量解析时重复身份按错误诊断拒绝。
- `host` 作用域的无标签资源按宿主所有处理，不归内置通用管理器。

### 5. 错误与失败语义

- 本形状不校验；未知 `kind` 在实现域按契约外输入拒绝。重复键与冲突 owner 由 `resolveResourceOwnerships` 数据化诊断（`duplicate-resource-key` / `owner-conflict`）。

### 6. 扩展点

- 新增资源种类只加 `RESOURCE_KINDS` 表并同步协议/文档；不要在调用方保留第二份字面量联合。

### 7. 示例或测试指针

- 测试：`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)
// refused_by: fail_closed · collision: ``

## ResourceOwner

### 1. 一句话职责

资源实例的 owner 标签：对策略管理器的引用（只能由 Provider 指定）或宿主所有； distinguishes linked、`unlinked` 与宿主只读/宿主状态。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`ResourceOwner`、`ProviderResourceOwner`、`HostResourceOwner`、`PolicyManagerRef`、`HostResourceState`）；经 `src/contract/index.ts` 导出。
- **解析**：`resolveResourceOwnership`（`src/control/policy-management/index.ts`）返回 `ResourceOwnershipResolution`。

### 3. 行为契约

- `ownerKind: 'provider'` 携带 `ref: PolicyManagerRef`（`id` + `apiVersion`），不是裸 ID 字符串；只有 Provider 可挂该标签。
- `ownerKind: 'host'` 标记宿主资源，可选 `state: 'host-owned' | 'host-readonly' | 'host-limited-write'`（缺省 `host-owned`）；宿主资源永不归内置通用管理器、不进策略管理写路由。
- 无 owner 标签的非宿主资源归隐式内置通用管理器；Provider 不自动认领无标签资源。

### 4. 不变量与状态 / 生命周期

- `unlinked` 是读时派生、不持久化：owner 引用存在但管理器未注册、版本不匹配、缺 `manageConfig`、不覆盖该 `kind`/`scope` 或注册表不可用时得到；旧状态保留不生效、写拒绝、不自动清理/迁移/重绑，也不回落内置通用管理器。
- 同一实例只允许一个 owner；重复身份 / 冲突 owner 由批量解析拒绝并诊断。

### 5. 错误与失败语义

- 归属解析不抛错；失败以 `state: 'unlinked'` + `unlinkedCause` + 机器诊断返回。宿主写路由返回 `host-owned`，不调用任何策略管理器。

### 6. 扩展点

- 宿主连接器通过 `ownerKind: 'host'` 的 `state` 标注宿主能力范围；新增 `UnlinkedCause` 需同步诊断与读面。

### 7. 示例或测试指针

- 测试：`test/policy-managers.test.ts`（`unlinked` 各原因、冲突 owner、宿主只读、写拒绝）、`test/generic-policy-manager.test.ts`（旧状态保留、文件不改写）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## PolicyManager

### 1. 一句话职责

策略管理器协议：显式能力位、声明的资源种类与作用域、默认选择模式、动态层声明与组态读写/清理/摘除操作；消费者按能力位判断，不做方法探测。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`PolicyManager`、`PolicyManagerCapabilities`、`PolicyManagerContext`、`PolicyManagerLayer`、`PolicyManagerResult`、`PolicyManagerOutcome`、`POLICY_MANAGER_REQUIRED_CAPABILITIES`、`GroupSelectionListInput`、`GroupSelectionListEntry`）；经 `src/contract/index.ts` 导出。
- **内置实现**：`createGenericPolicyManager`（`src/control/model-group/generic-policy-manager.ts`）；**注册服务**：`PolicyManagers` / `POLICY_MANAGERS_SERVICE`（`src/control/policy-management/index.ts`）。

### 3. 行为契约

- 能力位：`manageConfig`（硬门禁）、`atomicApply`、`revision`、`unlink`、可选 `stream`；操作所需能力表为只读数据：`read → manageConfig`、`apply → manageConfig + atomicApply`、`unlink → manageConfig + atomicApply + unlink`、`delete → manageConfig + atomicApply`。声明缺失/不足以数据化 `capability-missing` 拒绝，不按方法是否存在推断，不静默降级；`stream` 缺席显式降级为一元终态响应。
- `resources` / `scopes` 声明可管理范围；`defaultSelectionMode` 声明缺失记录的默认模式（`all` 或 `none`，内置通用管理器为 `all`）；`listLayers(context)` 按管理器自身顺序声明动态层（名称、可选映射源、路径、可写性）。
- 结果统一为 `PolicyManagerResult<Value>`（`outcome` 为 `ok` / `capability-missing` / `unlinked` / `host-owned` / `read-only` / `unavailable` / `corrupt` / `not-found` / `invalid-input` / `failure` / `unknown`）；失败与未知如实回传，不伪装成功、不回落本地副本或内置通用管理器。
- 五个操作：`readGroupSelection`、`listGroupSelections`（只读列举存储的组态键与记录，按声明层序首个声明组键层整条胜出，供读面发现孤儿记录）、`applyGroupSelection`、`deleteGroupSelection`（显式孤儿清理）、`unlinkGroupSelection`（单条摘除）；`listGroupSelections` 不是写面能力位，也不改变 `POLICY_MANAGER_REQUIRED_CAPABILITIES`。

### 4. 不变量与状态 / 生命周期

- 管理器经 `registerPolicyManager` 注册时创建 `AbortController` 与 `PolicyManagerControl`（`signal` / `invalidate()`）；注销时移除、abort 并 `notify()`，重复调用幂等。
- `apiVersion` 与 `MANAGEMENT_API_VERSION` 不一致按缺失能力处理（归属解析得到 `unlinked` 的 `api-version-mismatch`）。

### 5. 错误与失败语义

- 注册时重复/保留 `id` 或空 `id` 抛错且不部分注册；所有者归属解析不抛错，失败数据化。
- 调用抛错折为 `failure`；返回非法 outcome 形状折为 `unknown`；能力缺失在调用前拒绝（不探测方法）。

### 6. 扩展点

- 外部策略管理器经 `ctx.get(POLICY_MANAGERS_SERVICE)` 注册，并自行用 `ctx.effect` 回收 disposer；不可用管理器不影响其他管理器，其承接资源进入 `unlinked`。
- 实现落点：`src/contract/management.ts`、`src/control/policy-management/index.ts`、`src/control/model-group/index.ts`、`src/control/model-group/group-management.ts`、`src/control/model-group/generic-policy-manager.ts`、`src/control/model-group/group-state-file.ts`、`src/dsh/host/core.ts`；读面消费在 `src/control/model-group/group-read.ts` 与 `src/control/registry-view.ts`。

### 7. 示例或测试指针

- 测试：`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`（含 `listGroupSelections` 层序 / 损坏 / 不可读层）、`test/group-selection.test.ts`、`test/control-registry-group-read.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## PolicyManagerOutcome

### 1. 一句话职责

策略管理器一次操作的结果判别联合：成功或结构化的失败 / 未知分类，供协议与路由层数据化处理。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts` 的 `PolicyManagerOutcome`；经 `src/contract/index.ts` 导出。
- **消费方**：`PolicyManagerResult` / `PolicyManager`、`src/control/policy-management/` 的调用路由、`src/control/model-group/group-diagnostics.ts` 的诊断码映射。

### 3. 行为契约

- 取值集合：`ok` / `capability-missing` / `unlinked` / `host-owned` / `read-only` / `unavailable` / `corrupt` / `not-found` / `invalid-input` / `failure` / `unknown`；是闭合字符串联合，不含扩展 open 字段。
- 只有 `ok` 携带有效结果；其余 outcome 由调用方映射为数据化拒绝、诊断或报告行，不伪装成功、不回落本地副本或通用管理器。
- `unknown` 表示管理器返回形状非法或调用结果不可判定；`capability-missing` 由显式能力表前置校验产生；`unlinked` 表示归属无法路由到可用管理器。

### 4. 不变量与状态 / 生命周期

- 纯类型合同，无运行时状态、无 I/O、无注册生命周期；新值必须同步调用方的诊断 / 拒绝映射与文档。

### 5. 错误与失败语义

- 类型本身不抛错；管理器终止结果与非法形状在运行期被路由层折为对应的 outcome / 诊断；`ok` 之外的 outcome 不产生成功报告。

### 6. 扩展点

- 新增 outcome 时同步 `src/control/model-group/group-diagnostics.ts` 的码映射、路由 / 写面拒绝文案与策略管理器协议文档；不要在别处重建字符串字面量联合。

### 7. 示例或测试指针

- 测试：`test/policy-management.test.ts`、`test/policy-managers.test.ts`（各 outcome 的路由 / 诊断）、`test/control-group-selection-write.test.ts`（写面 manager-failure / manager-unknown 映射）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [PolicyManager](./contract.md#policymanager)、[PolicyManagers](./contract.md#policymanagers)、[contract README](../contract/README.md)、[control README](../control/README.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## PolicyManagers

### 1. 一句话职责

策略管理器注册面（plain-object atelier 服务，服务键 `policyManagers`）：外部管理器注册/注销/变更订阅、隐式内置通用管理器与 registry 级 ALL IN 内部开关。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`PolicyManagers`、`POLICY_MANAGERS_SERVICE = 'policyManagers'`、`GENERIC_MANAGER_ID`、`MANAGEMENT_API_VERSION`）；经 `src/contract/index.ts` 导出。
- **实现**：`createPolicyManagers`（`src/control/policy-management/index.ts`）；宿主接线 `src/dsh/host/core.ts` 的 core 行 `ctx.provide(POLICY_MANAGERS_SERVICE, ...)`。

### 3. 行为契约

- 对象字段：`apiVersion`（恒为 `MANAGEMENT_API_VERSION`）、`genericManager`（始终存在的内置通用管理器）、`allIn`（registry 级内部强制有效开关，仅服务构造配置/测试入口）、`registerPolicyManager(create)`、`listPolicyManagers()`、`onChange(listener)`。
- `listPolicyManagers()` 只返回外部注册的管理器（按注册序）；内置通用管理器经 `genericManager` 访问，不重复计入，也不能被外部以同一 id 注册。
- `registerPolicyManager(create)` 返回幂等 disposer；注册/注销/`control.invalidate()` 都触发 `onChange`。

### 4. 不变量与状态 / 生命周期

- 服务是普通对象（非 Cordis `Service`），宿主以 `ctx.effect(() => ctx.provide(...))` 挂载；外部行通过 `inject`/`ctx.get` 读取。
- `allIn` 不是选择模式、不进写面、不进任何持久组态；开启后 `readGroupSelection` 的 `activeMembers` 被强制为全部有效成员，同时保留持久 `mode` / `configured` 回显与状态诊断（宿主资源不强制）。

### 5. 错误与失败语义

- 重复 id、保留 id（`generic`）、空 id 抛错并 abort 新 control，不部分注册；管理器版本/能力/范围不符不阻止注册，在归属解析时按 `unlinked` 原因暴露。

### 6. 扩展点

- 外部插件注册策略管理器时提供显式能力位与协议方法；宿主行只负责提供注册面与隐式内置通用管理器。

### 7. 示例或测试指针

- 测试：`test/policy-managers.test.ts`（注册生命周期、重复 id、版本/能力/失败/未知、ALL IN、宿主接线）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## MANAGEMENT_API_VERSION

策略管理器协议版本常量（`src/contract/management.ts`，值 `1`）：`PolicyManagers.apiVersion` 与 `PolicyManager.apiVersion` 的契约版本；`PolicyManagerRef.apiVersion` 不匹配时归属解析数据化为 `unlinked` 的 `api-version-mismatch`，注册面与内置通用管理器都使用该常量。

- 测试：`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`、`test/policy-management.test.ts`。
- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)

## GENERIC_MANAGER_ID

保留给内置通用管理器的稳定 id（`generic`）；定义在 `src/contract/management.ts`，经 `src/contract/index.ts` 导出。

- `PolicyManagers.genericManager.id` 恒等于它；外部注册不得使用该保留 id（注册面抛错并 abort）；组选择写面报告按该 id 识别内置通用管理器并生成本地逐文件行，不伪造外部管理器的 `file` 行。

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)；[PolicyManagers 参考](#policymanagers)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## GroupSelectionState

### 1. 一句话职责

一个模型组组态的读时状态判别联合：显式记录、缺失按管理器默认、损坏、不生效的 `unlinked` 旧状态或宿主所有；损坏与 `unlinked` 绝不静默回退默认。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`GroupSelectionState`、`GroupSelectionRecord`、`GroupSelectionSource`、`GroupSelectionMode`、`GroupSelectionDefaultMode`、`UnlinkedCause`、`ManagementDiagnostic`）；经 `src/contract/index.ts` 导出。
- **消费**：`resolveGroupSelection`（`src/control/model-group/group-selection.ts`）把它与有效成员 E 合成为 `GroupSelectionResolution`；`src/control/model-group/generic-policy-manager.ts` 从层文件读出该状态。

### 3. 行为契约

- `kind` 判别：`explicit`（带 `record` 与 `source`）、`missing`（无显式记录，按管理器声明的默认解析）、`corrupt`（解析/模式错误，可带 `source` 与诊断）、`unlinked`（带 `owner`、`unlinkedCause`，可带旧 `record` 作历史展示）、`host`（宿主所有，不进入组态语义）。
- 逻辑记录为 `{ mode: 'all' | 'none' | 'custom', active: string[] }`，`active` 仅在 `custom` 有意义；`all` 激活全部有效成员，`none` 无人激活，`custom` 仅激活显式有效名单（覆盖全部有效成员也保留 `custom`）；空 `custom` 归一为 `none`。
- 缺失与显式分开：`resolveGroupSelection` 输出 `configured: false` + 管理器默认 `mode` 与 `configured: true` + 显式 `mode`；`source` 指出管理器与层（缺失时无来源层）。
- 诊断码为无 CJK 的机器码：`corrupt-group-state`、`duplicate-group-key`、`empty-group`、`orphan-group-record`、`stale-active-entry`、`unlinked-owner`、`host-resource` 等。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法；`unlinked` 只在读时派生，不写回、不持久化标记；旧状态保留但不生效、不自动清理/迁移/重绑。
- 有效条目 E 含 `available: false`、组折叠、只读与内置/合成成员；状态不按这些轴过滤（E 由调用方从合并生效快照按 `modelGroupOf` 求出）。

### 5. 错误与失败语义

- 损坏状态不得按默认 `all` 回退：`resolveGroupSelection` 返回 `status: 'corrupt'`、无 `mode`、`activeMembers: []` 并保留诊断；写面拒绝且不改写原文件。
- 缺失记录不是错误，按当前管理器默认解析；管理器读取失败或未知结果在路由层形成 `failed` 状态并保留机器诊断。

### 6. 扩展点

- 组态物理存储形状由各策略管理器决定；内置通用管理器把每层记录存为同目录 `model-groups.yaml`（`upsertGroupStateFile` / `deleteGroupStateFile` 只改单行、保留其余行）且不触碰 `registry.yaml`。
- `resolveGroupSelection` 是唯一组态解析核心（`src/control/model-group/group-selection.ts`）；读面经 `src/control/model-group/group-read.ts` 接入 `RegistryView.groups`（#264），写面基线与 ALL 原语在 #265 接入。

### 7. 示例或测试指针

- 测试：`test/group-selection.test.ts`（all/none/custom、失效项、孤儿、E===0、损坏、unlinked、ALL IN）、`test/generic-policy-manager.test.ts`（层序、任意组键、重复键损坏、只读/不可用层）、`test/policy-managers.test.ts`（路由与宿主接线）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## ManagementDiagnostic

### 1. 一句话职责

`ManagementDiagnostic` 是管理归属与组态解析产出的机器可读诊断：稳定无 CJK 的 `code` 加结构化字段，不含展示文案；供读面组级 / 顶层诊断、策略管理器结果与归属解析共用。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`ManagementDiagnostic`、`ManagementDiagnosticCode`）；经 `src/contract/index.ts` 导出。
- **产出 / 消费**：`resolveGroupSelection`、`resolveResourceOwnership` / `resolveResourceOwnerships`、模型组 `createPolicyManagement` 路由与内置通用管理器产出；`RegistryView.groups[].diagnostics` 与顶层 `RegistryView.diagnostics` 原样承载；`read-manifest.ts` 对全部字段分类。

### 3. 行为契约

- `code` 闭集：`owner-conflict`、`duplicate-resource-key`、`unlinked-owner`、`host-resource`、`capability-missing`、`corrupt-group-state`、`duplicate-group-key`、`empty-group`、`orphan-group-record`、`stale-active-entry`、`read-only-layer`、`unavailable-layer`、`manager-failure`、`unknown-result`。
- 结构化字段按需出现：`resource`（`{kind,key,scope}`）、`groupKey`、`entry`、`entries`、`managerId`、`layer`、`path`、`operation`、`unlinkedCause`、`conflictOwner`；不含异常文本、文案或译文键。
- 损坏（`corrupt-group-state` / `duplicate-group-key`）、读取失败（`manager-failure` / `unknown-result` / `capability-missing` / 层不可用等）与 `unlinked`（`unlinked-owner`）使用不同码；宿主资源用 `host-resource`。

### 4. 不变量与状态 / 生命周期

- 纯数据、无方法、无生命周期；一次解析对应一组同代诊断，按码与结构化字段可稳定去重。
- 读面组级诊断归 `RegistryView.groups[].diagnostics`；孤儿记录与管理器列举失败归顶层 `RegistryView.diagnostics`，不用来伪造空成员组。

### 5. 错误与失败语义

- 诊断是数据，不抛错；缺字段保持缺席（`undefined`），不写空串占位。
- 无论渲染语言如何，`code` 与字段值均保持机器码（无 CJK），展示才能交给 UI 词表。

### 6. 扩展点

- 新增诊断码先扩 `ManagementDiagnosticCode` 闭集并同步 contract / control 文档、读面清单分类与测试；不要新建第二套诊断键族或塞入中文说明。

### 7. 示例或测试指针

- 测试：`test/group-selection.test.ts`、`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`、`test/control-registry-group-read.test.ts`、`test/read-manifest.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## GroupSelectionRecord

### 1. 一句话职责

`GroupSelectionRecord` 是一个模型组组态的逻辑记录：选择模式（`all` / `none` / `custom`）与仅在 `custom` 有意义的显式名单 `active`；物理持久化形状由管理方拥有。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`GroupSelectionRecord`、`GroupSelectionMode`、`GROUP_SELECTION_MODES`）；经 `src/contract/index.ts` 导出。
- **规范化与消费**：`normalizeSelectionRecord`（`src/control/model-group/group-selection.ts`）把非 `custom` 的 `active` 丢弃、重复项保序去重、空 `custom` 归一 `none`；内置通用管理器以同目录 `model-groups.yaml` 的一行 JSON 记录持久化。

### 3. 行为契约

- `mode` 取 `all` / `none` / `custom`；`all` 激活全部有效成员、`none` 无激活、`custom` 只激活 `active` 中仍有效的成员（覆盖全部有效成员也保留 `custom`）。
- `active` 仅在 `custom` 有意义；失效 / 孤儿名单项原样保留在记录中，显式删除才移除，不自动清理；空名单 `custom` 归一为 `none`，只含失效项的 `custom` 保留 `custom`。
- 缺失记录不是隐式空记录：由当前策略管理器的默认模式解析；记录不携带 checkbox 状态、校验轴（`available` / 健康 / 只读）或版本墓碑。

### 4. 不变量与状态 / 生命周期

- 纯数据、可序列化、与读写器形状无关；组键即身份，同名组重现时按持久记录恢复。
- 读面 `RegistryView.groups[].selection` 只投影有效模式 / `configured` / `custom` 显式名单；不返回每层原始记录。

### 5. 错误与失败语义

- 非法 mode / 非字符串 active / 非 custom 带 active 的记录由持久化解析器判为整层损坏（不半读、不按默认回退）。
- 空 `custom` 归一为 `none` 是规范化，不是错误；越界 / 重复组键视为管理器层错误并诊断。

### 6. 扩展点

- 新增模式需同时改 contract 闭集、`resolveGroupSelection`、写面规范化、读面清单分类与策略管理器实现；v1 不引入新 mode 或隐藏字段（ALL IN 不是 mode）。

### 7. 示例或测试指针

- 测试：`test/group-selection.test.ts`、`test/generic-policy-manager.test.ts`（持久化 / 规范化 / 损坏）、`test/control-registry-group-read.test.ts`（读面事实）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)


## GroupSelectionResolution

### 1. 一句话职责

一个模型组按「有效成员 E + 组态状态 + 管理器默认模式 + registry ALL IN 开关」求值后的统一读结果：有效模式、`configured`、E、激活成员 A、失效名单项、孤儿标记、来源指针与机器诊断。

### 2. 定义 / 入口

- **定义**：`src/contract/management.ts`（`GroupSelectionResolution`、`GroupSelectionResolutionStatus`、`GroupSelectionResolutionInput`）；经 `src/contract/index.ts` 导出。
- **核心**：`resolveGroupSelection` / `normalizeSelectionRecord`（`src/control/model-group/group-selection.ts`）；经 `src/control/index.ts` 导出，作为读面（#264）与写面（#265）共用实现。

### 3. 行为契约

- `status`：`resolved`（含缺失按默认与显式）、`unlinked`、`corrupt`、`host`、`failed`；对应 `configured`、可选 `mode`、`active`（持久显式名单，仅 `custom`）、`effectiveMembers`（E）、`activeMembers`（A，始终按 E 顺序）、`staleActive`、`orphan`、`source`、`managerId`、`allIn`、`unlinkedCause`、`diagnostics`。
- 缺失：`configured: false`、`mode` 为管理器默认（`all` / `none`），`all` 时 A=E；显式：`configured: true`、规范化后 `mode` 生效，`custom` 只激活 `active ∩ E`。
- 孤儿记录（E=0 且有显式记录）：`orphan: true`、A=[]、诊断 `orphan-group-record` + `empty-group`；失效名单项逐个产生 `stale-active-entry` 诊断并保留在 `staleActive`。
- `unlinked`：旧记录可作为 `mode`/`active` 历史展示，但 A=[]（`allIn` 时 A=E）、不回落默认、不回落内置通用管理器；`corrupt`：无 `mode`、A=[]（`allIn` 时 A=E）、诊断 `corrupt-group-state`；`host`：A=[]，不受 ALL IN 强制。
- ALL IN 只影响 A，不改变持久 `mode` / `configured` / `active`，也不是一种 `mode`。

### 4. 不变量与状态 / 生命周期

- 纯函数、确定性、无 I/O / 时钟 / 缓存；同一输入同结果；E 的顺序决定 A 与 `activeMembers` 顺序。
- `resolveGroupSelection` 不读管理器、不调用 I/O；不会自行合并层或改选层（层解析归管理器）。

### 5. 错误与失败语义

- 不抛错；损坏 / `unlinked` / `host` / 读取失败都是数据状态与诊断；`allIn` 是显式逃生口，不代表损坏被当作缺失。
- 写面拒绝条件（E=0 不新建组态、只读/不可用层、损坏组态）由写面在调用管理器前判定；本核心提供状态与诊断依据。

### 6. 扩展点

- 读面（#264）把本结果作为 `RegistryView.groups` 的选择事实来源（`GroupSelectionFacts` 取 `mode?` / `configured` / `active?`，`activeMembers` 取经 E 顺序交集后的 A）；写面（#265）应复用它求有效模式与规范化记录，不在客户端重写求值；客户端三态派生只按 E / A 计数，不反推 mode。
- 组键用 catalog 的 `modelGroupOf`；层与默认模式由管理器声明，不在解析核心硬编码。

### 7. 示例或测试指针

- 测试：`test/group-selection.test.ts`、`test/policy-managers.test.ts`（路由读结果）、`test/generic-policy-manager.test.ts`（层序首声明胜出）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [contract README](../contract/README.md)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)
