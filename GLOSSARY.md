# Agent Atelier

DSH 插件 Agent Atelier（npm 包 `dsh-agent-atelier`）的领域词汇：一个面向用户的「Agent（专家）」层——agent 文档定义人设与模型选用，与模型别名层正交。术语随 grilling 裁决落地。

每条词条的 `_Owner_:` 标注所属能力域（`contract` / `yaml` / `catalog` / `resolve` / `control` / `assembly` / `providers` / `client` / `dsh`）或「专题」；跨域共享概念归专题，不计入任何模块的概念地图。

## Language

### 发现与身份

**Agent**:
一个可召唤的智能体：人设、模型选用顺序、工具与预置技能需求，由一份 agent 文档完整定义。
_Owner_: 专题
_Avoid_: persona（指系统提示词）、subagent / teammate（运行时形态，不是定义）

**Agent 文档**:
定义一个 Agent 的 markdown 文件，是一种可插值的 skill：frontmatter 元数据 + 正文（persona）。
_Owner_: catalog

**Agent 目录（agent-name）**:
发现根下的 `<agent-name>/` 目录，一个目录一个 Agent。目录名是 Agent 的寻址键与跨层去重键；显示名缺省回退为目录名。`default` 为保留字。
_Owner_: catalog
_Avoid_: id（frontmatter 的 id 字段已废弃，身份来自路径）

**发现根**:
agent 目录所在的一层配置目录；对于同名 Agent，对应 Provider 配置的 rank 高者胜。
_Owner_: catalog
_Avoid_: 根目录（泛指）

**工作空间（Workspace）**:
宿主注册的一个目录（会话按它分组），也是面板选择读写范围的单位：选中它即把该目录交给项目层发现。没有任何工作空间可用时，面板落在用户全局。
_Owner_: 专题
_Avoid_: 工作区（`AgentsWorkspace` 是面板视图，不是范围单位）、项目根（由所选目录向上找最近的 `.git` 得到，不等同于工作空间）

**用户全局**:
范围里没有项目层时的发现状态：只扫用户级与随包根。面板可能因主动选择、所选工作空间失效、客户端列表不可用三种原因落在这里，三者的用户含义不同。
_Owner_: 专题
_Avoid_: 全局（泛指）、默认工作空间

**Rank**:
发现根的优先级数，低者胜，是跨根同名 Agent 的决胜规则。
_Owner_: contract

**Agent 来源（AgentSource）**:
Agent 的来源路径：绑在 **Provider** 上的来源（哪个 Provider 提供），连同该 Provider 定义的来源（如发现根、随包 / 用户 / 工作区等）。原 Origin（built-in / user）并入这条路径。
_Owner_: contract
_Avoid_: Source（会与提示词预览的「来源（Source）」混淆）、origin（旧称，已并入 Agent 来源）

**Agent 注册表**:
可发现 Agent 集合与其诊断的唯一查询面；解析、目录注入、UI 都从这里读。
_Owner_: catalog

**Provider（提供方）**:
一个可提供某类资源的适配器；Provider 包含不同种类，目前只有智能体 Provider，不是模型提供方（LLM Provider）。来源 Provider 只列原始条目、读原文，不做分类、frontmatter 解析、rank/trust 合并——那些全在 Agent 注册表。文件系统 Provider 是随包默认实现（4 个发现根 + bundled）；第三方来源经同一契约接入。
_Owner_: providers
_Avoid_: 连接器（宿主副作用面叫 sink）、LLM provider（那只是模型字符串）

**ProviderId**:
条目与诊断上标注「来自哪个 Provider」的字段；跨来源同名时的归因依据，注册表只用 Provider 给的路径、不自行猜。
_Owner_: providers

### 诊断与预置

**诊断**:
发现 / 解析期的非致命问题：跳过该文件并记录，不阻断启动，由 UI 呈现。被跳过的 Agent 不可见即不可用。
_Owner_: catalog
_Avoid_: 错误（硬错误另有所指，如链耗尽）

**预置技能**:
Agent 声明的技能名列表，召唤时预先带上，省去技能发现与加载的对话轮次；按名引用原生 skills 注册表，存在性只警告不保证。
_Owner_: catalog
_Avoid_: includes（旧字段名；旧义「相对路径引用 markdown 资源」已废弃）

**默认 Agent**:
默认 Agent 完全由宿主决定（部分宿主提供如 Ask / Code 等标识）；宿主不提供相应标识时使用保留字 `default`（如 Pi 和 DSH）。
_Owner_: catalog
_Avoid_: 内置回退 Agent（旧称，已由宿主决定）

### 用户自助可观测

**用户自助可观测性**:
用户在本机理解 Agent 生命周期中的结构化状态、事件与故障，并据此自行定位或主动请求协助的产品读面；不指面向开发者的远程遥测。
_Owner_: 专题
_Avoid_: 远程监控、自动上报

**顾问面板**:
主选项卡级的用户自助可观测性界面，是健康状态、诊断事件与诊断包动作的统一入口，不是 Agent 编辑器内的附属入口。
_Owner_: 专题
_Avoid_: 编辑器顾问入口、日志查看器

**诊断包**:
由用户主动生成、预览并可选择性排除内容的本地诊断导出物，汇集结构化事件、版本与环境摘要，供用户或 Agent 排障；默认不含会话正文与凭据。
_Owner_: 专题
_Avoid_: 日志导出（不只有日志）、自动上报

**诊断事件流**:
以关联标识连接 Agent 生命周期事实的统一有序记录；健康状态、统计指标与面板摘要都是它的投影，而不是各自独立的事实源。
_Owner_: 专题
_Avoid_: 散落日志、远程遥测

**带外 Agent 介入**:
由不继承故障会话隐式上下文的独立 Agent 或会话，依据诊断包与可访问仓库接管排查的工作方式；先只读分析，代码修改须获用户授权。
_Owner_: 专题
_Avoid_: 原会话自诊断、远程自动修复

### 模型与别名

**模型条目（model entry）**:
模型注册表接口中的一条真实模型：provider/model 对，加上 per-model 系统提示词与 `available` 开关。调优层（人设补充、可用性）挂在这里，不挂别名。
_Owner_: catalog
_Avoid_: 模型别名（那是别名，不是条目）

**别名（alias）**:
模型注册表接口中的一条**纯指针**，指向一个模型条目名；agent 的 `modelOrder` 按别名点名。别名自身不带 provider/model/提示词——v1 为单目标数组，池化（多目标）是 R1/R2 的落点。
_Owner_: catalog
_Avoid_: 模型（别名不是模型，是意图名）

**别名注册表（alias registry）**:
别名与模型条目合并后的唯一查询面（`ctx.aliasRegistry`），与 Agent 注册表正交：Agent 注册表管「谁在」，别名注册表管「用哪个模型」。解析引擎、目录注入与 UI 都从这里读。
_Owner_: catalog

**层（layer）**:
模型与别名注册表读取的配置来源层级，由**策略管理器**声明并注册；跨层同名条目按层优先级合并，一层读坏即整层弃用并记诊断，绝不半合并。
_Owner_: catalog
_层 ≠ 来源_：层是 registry 的配置来源，来源是提示词预览的注册者角色，两者不可互换。「层」不派生「生效层」——跨层合并后的赢家叫**生效声明**（附所在层），不是一种新的层。
_动态层_：层集合、顺序与名称由**策略管理器**声明并注册；v1 内置通用管理器把动态层映射现有 `project-dsh` / `user-dsh` 两个层来源，不泛化 catalog 的层来源模型。

**生效声明（effective declaration）**:
跨层合并后实际生效的那一条声明，连同它所在的层：同名时按层优先级胜出。它是**层轴上的一个位置**，不是新的一层——写面按它解析落点，UI 的只读判定与「去哪个落点写」都从这里读。
_Owner_: catalog
_Avoid_: 生效层（旧称，已退役：会把一个位置读成第四种层）

**发现（finding）**:
跨层校验产出的数据（错误级或提示级）：悬空别名、模型目标不存在、raw `model:` 逃逸口、多对一。与诊断同为「不阻断」信号，但发现面向「可修」，由 UI 呈现。
_Owner_: catalog
_Avoid_: 错误（硬错误另有所指，如链耗尽）

**Dsh-default（已弃用）**:
由于委托原则，此名称已弃用；默认模型对由宿主决定，不再由别名注册表合成内置别名。
_Owner_: catalog
_代码现状_：弃用是已定目标口径；当前合并快照仍可能合成 `dsh-default` 内置别名与只读合成模型条目，落地移除前组事实与可用性推演仍须把它当只读内置条目对待。
_Avoid_: dsh-default（作为术语名已弃用；仅作配置中现存的字面量值引用）

**模型链（model chain）**:
按 agent 的 `modelOrder`（别名展开）或 legacy `model:` 顺序排列的候选路由序列；纯函数解析器按声明顺序选第一个通过可用性、白名单与 effort 门的候选，链耗尽时返回携带整条链的错误而不是异常。
_Owner_: resolve

**候选（candidate）**:
模型链解析器展开别名池或 legacy 数组后得到的单个路由条目；胜者不写 `skipped`，其余带跳过原因或 `not-reached`，都留在一份解析报告里。
_Owner_: resolve

**失败台账（failure ledger）**:
控制核心的记录器按路由键归并的运行时失败观测，含限流连续次数与窗口；记录与投影共用键编码与阈值，resolve 只读投影，不改写持久配置。
_Owner_: resolve

**可用性（available）**:
模型条目是否启用的持久配置轴：声明值（`declaredAvailable`）是**生效声明**上写明的 `available`（未声明则缺席），生效值（`available`）是跨层合并与**组折叠**后的布尔结果；与运行时**健康度**正交。
_Owner_: 专题
_Avoid_: 健康度（运行时观测投影，不写回 available）、组态（策略选择记录，不影响可用性）

**组折叠（group availability fold）**:
同一**组键**下任一成员的生效声明含 `available: false` 时，合并后该组全部成员的生效**可用性**都读作 `false` 的读面规则；只改读面值、不写回声明文件、不删成员，触发折叠的成员称为触发者（仅统计生效赢家声明 `false` 者）。
_Owner_: 专题
_Avoid_: 组可用性开关（批量写 available 声明的操作意图，不是读面折叠规则）、组态（策略选择，不触发折叠）

**健康度（health）**:
由失败台账投影到模型条目上的临时视图（`active` / `degraded` / `disabled`），不写回 `available`、不丢行、不重排；仅观测面就绪（含空台账）时给出，先按配置可用性判 `disabled` 再按失败 / 限流判 `degraded`，观测面未就绪时一律缺席。
_Owner_: resolve
_Avoid_: 可用性（持久配置轴；health 的 disabled 不等于 available 字段本身）

### 资源管理归属与组态

**模型组（model group）**:
以**组键**为身份的逻辑分组：当前成员是合并后模型条目中组键相同的全部成员（见**有效条目**），不随查询过滤缩减；组身份由组键承载，即使当前无成员，挂在组键上的**组态**仍可保留。
_Owner_: 专题
_Avoid_: 独立组对象（组本身不是独立持久化实体，成员由模型声明的 modelGroup 聚合而来）

**组键（group key）**:
**模型组**的身份键：取模型声明的 `modelGroup` 字段，缺省回退该条目的模型名（单源规则 `modelGroupOf`），允许任意字符串；同名跨层声明以**生效声明**的 `modelGroup` 决定其归属。
_Owner_: 专题
_Avoid_: 模型名（仅在缺省 modelGroup 时等于组键）、别名（别名指向模型条目，不参与模型分组）
_写面（#267）_：成员关系经单实体模型资源写面 `setModelGroup`（`modelGroup` 字段行，`''` / `undefined` 清除）与 `addModel.modelGroup` 写入；只写 `registry.yaml` 生效声明层，不碰组态 / `available` / 管理归属，非清空值复用 `groupKeyProblem`（无效 `invalid-group-key`），不产生提示词摘要条目。

**有效条目**:
一个**模型组**当前的成员全集（记作 E）：合并生效快照中**组键**等于该组键的全部模型条目，包含 `available: false`、被**组折叠**、只读或内置 / 合成的成员；E 是组态选择的作用域上界，**激活条目**（A）是 E 的子集。
_Owner_: 专题
_Avoid_: 可用条目（E 不按 available / 健康 / 只读过滤）、激活条目（A 是被组态选中的子集，不是全集）、生效声明（单条跨层赢家声明，不是成员集合）

**组态（selection state）**:
一个**模型组**自身的持久选择记录（`selection`），含选择模式（`all` / `none` / `custom`）与显式名单：模式决定**有效条目**中哪些进入**激活条目**以及新成员是否默认进入激活条目，与成员的 `available`、**健康度**或只读无关。
_Owner_: 专题
_「新 entry 应用」_：指新出现的组内成员是否按选择模式默认纳入激活（`all` 纳入，`none` / `custom` 不纳入），与变更集写面的 apply（提交落盘）无关；客户端复选三态只由有效条目与激活条目的数量关系派生，不能反推 `mode`。
_缺失与持久化_：缺失组态按当前**策略管理器**声明的默认模式解析（内置通用管理器默认 `all`），读结果区分「缺失按默认」与「显式记录」；物理持久化形状由管理器拥有（内置通用管理器写同层配置目录的 `model-groups.yaml`，不触碰模型条目文件）；损坏组态不得静默按默认回退。
_读面与客户端_：`RegistryView.groups`（仅 `kind=model`、仅 E 非空的组）给 `members`（E）、`activeMembers`（A，按 E 顺序、不含失效 / 孤儿名）、`selection`（`{ mode?, active?, configured }`；resolved 时 `mode` 为按当前管理器默认解析后的有效 mode，`configured` 区分缺失按默认与显式记录，`active` 仅 `custom` 且原样保留失效名）、`management`、来源指针（缺失按默认时为管理器指针）与组级机器诊断；损坏 / 读取失败 / 无旧记录的 `unlinked` / 宿主无有效 mode，`unlinked` 的旧 `selection` 可作历史展示但 `activeMembers` 为空、不参与激活 / 计数、不回落默认或内置通用管理器（ALL IN 开启时非宿主可被强制 A=E）；孤儿记录不作 `members: []` 伪组而以顶层诊断暴露；查询过滤 / 排序不截断组事实、不改计数，`space` 只收窄成员 `editable`。客户端三态派生纯函数只按 E / A 计数（checked：`E > 0 && A === E`；indeterminate：`0 < A < E`；unchecked：`A === 0`；`E === 0` 视为无 / 禁用且不得 checked），放在 registry chunk 私有模块，客户端不重写 `modelGroupOf` / 层合并 / 折叠 / 选择求值。
_Avoid_: 组设置（泛指）、复选框状态（客户端派生展示，不是服务端字段）、整组开关 / 组级意图（歧义裸词，须指明组可用性开关还是组态）

**激活条目（active entry）**:
**组态**判定为选中的**有效条目**子集（A，A ⊆ E）：由组态从当前有效条目中求值得出（不在 E 内的失效名单项不计入），与条目 `available`、**健康度**或只读无关。
_读面_：`RegistryView.groups` 的 `activeMembers` 是 A 的名字序列（与 `members` 同序，不含失效 / 孤儿名）；每个组成员事实的 `active` 标记该成员是否在 A 中；`unlinked` / 宿主无有效激活。
_Owner_: 专题
_Avoid_: 有效条目（E 是全部成员，不按选中过滤）、生效条目 / 生效声明（跨层合并赢家，与组态无关）、健康度 active（health 的 active 枚举值，不是组态选中）

**组可用性开关（group availability toggle）**:
对同一**组键**下模型条目的 `available` 声明做整组开启或停用的批量操作意图：开启需把声明 `available: false` 的触发者改回可用，停用则写入 `available: false` 并借助**组折叠**生效；只写**可用性**配置轴，不改**组态**。
_写面（#266）_：独立组资源单写面，REST `PATCH /agent-atelier/model-groups/availability` 与一元 RPC `applyGroupAvailability`（`group + action: open | close`，无 plan / base / stream）；服务端在单写锁内按 `modelGroupOf` 求 E 并展开既有 `setAvailable` 编辑，`skipped` / `unchanged` 在报告顶层，`digests: []`，不碰组态与管理归属。
_Owner_: 专题
_Avoid_: 整组开关 / 组级意图（歧义裸词，可能误指组态选择）、组态（持久策略选择记录，不写 available）

**策略通道（policy channel）**:
提供条目的 **Provider** 向注册表提交条目时同步附上、交由**策略管理器**解析的策略输入；可持久化的策略通道必须由 Provider 提供。断言式（开 / 关）策略可内联在条目里，需要解析的策略经独立来源（source）或 Provider 级通道提交。
_Owner_: 专题
_Avoid_: 组态（组态是持久的组选择记录，不是随条目提交的输入通道）

**组选择写面（group selection write face）**:
独立于统一变更集 v1 的单组选择写面（#234 / #265）：只收单组 scope（软 `cwd` 边界 + 任意组键 + 目标层）与 ALL 原语 / 显式操作（`selectAll` / `clear` / `invert` / `unlink` / `deleteGroupState`），服务端按 `modelGroupOf` 从合并生效快照求 E；客户端不枚举成员、不持有复选框状态。返回规范选择 / 数据拒绝 / 独立构造的 `wbase:v1:` 读集 base（不存 plan token、无 `If-Match` / 通用幂等键），`invert` 强制 base 不符回 409 `stale-plan`；幂等操作与重复 `unlink` 收敛 `unchanged` 且不写盘；报告区分真实本地逐文件行与策略管理器结果词汇（不伪造本地 `file` 行）。REST `PATCH /agent-atelier/model-groups/selection` 接受一元终态降级，RPC 两方法可选 `mode: 'stream'` 发送 `accepted → committed → state` 帧（仅原子写成功且写后回读成功才发 `committed`）。
_Owner_: control
_Avoid_: 跨组 / 全局 / 当前配置 ALL 补丁、客户端枚举成员、服务端复选框字段、组可用性开关（写 `available` 是另一能力轴）、统一变更集新编辑种类

**策略管理器（policy manager）**:
管理非宿主资源配置与策略状态的逻辑实现：凭资源上的**管理归属**引用独占其承接的资源，通过显式能力声明界定可承接的管理范围；它不是与宿主交互的**连接器**，也不是模型调用提供方。无管理归属引用的非宿主资源由**内置通用管理器**承接。
_Owner_: 专题
_声明与断联_：**Provider** 在运行时声明所使用的策略管理器，若该策略管理器不可用，声明使用它的对应 Provider 即废置（不可用）。
_协议_：以 atelier 侧 plain-object 服务（`policyManagers`）注册，effect-scoped、稳定 `id` 唯一，声明 `apiVersion` 与显式能力位（`manageConfig` 硬门禁、`atomicApply`、`revision`、`unlink`、可选 `stream`）以及 `resources` / `scopes`；不靠方法探测，缺能力 / 失败 / 未知结果数据化拒绝或如实回传，不静默降级、不回落本地副本或内置通用管理器。
_只读列举_：`listGroupSelections` 按声明层序列出管理器存储的组态键与记录（首个声明组键的层整条胜出），供读面发现无有效成员组的孤儿记录；它是只读协议操作，不改变写面能力表。
_Avoid_: 管理提供方（同义旧称，统一用策略管理器）、管理器（单用简称易歧义）、连接器（宿主资源出口，不做策略管理）、LLM provider（模型调用提供方）

**管理归属（management ownership）**:
资源实例上对**策略管理器**的引用（不是 ID 字符串），只能由 **Provider** 指定；单实例单归属，无引用即未注册、归**内置通用管理器**。绑定随资源存储，不设第二份绑定表。
_冲突与拒绝_：同一实例的 owner 标签冲突或同 `kind` / `scope` 下资源键重复作为错误诊断拒绝，不按优先级或后写者择一；宿主资源标 `ownerKind: 'host'`（可带 `host-owned` / `host-readonly` / `host-limited-write` 状态），永不归内置通用管理器、不进策略写路由。
_读面_：`RegistryView.groups[group].management` 给 `{ kind: 'generic' | 'provider' | 'host', status: 'linked' | 'unlinked' | 'host-owned' | 'host-readonly' | 'host-limited-write', reference?: { id, apiVersion }, unlinkedCause? }`；provider 归属以引用对象暴露（不是裸 ID 字符串），`generic` 与 `host` 区分，`linked` / `unlinked` 与宿主状态读时派生；宿主资源不受 ALL IN 强制。
_Owner_: 专题
_Avoid_: 生效声明（层合并赢家）、unlinked（有引用但实现方不可用时的读时状态）

**内置通用管理器（generic manager）**:
atelier 自带的、资源无关的隐式默认**策略管理器**实现，遵守同一管理协议，承接无**管理归属**引用（未注册）的非宿主资源（组态默认选择模式为 `all`）；不需要外部注册，也不是必须存在的来源 **Provider**。仅从未有过引用的资源归它承接；带引用但实现方失效的资源进入 **unlinked**，绝不回落到这里。
_实现约束_：默认选择模式 `all`，显式能力位与统一结果面；动态层 v1 映射现有 `project-dsh` / `user-dsh` 两个层来源，按声明层序首个声明组键的层整条胜出；组态记录存放在同层配置目录的 `model-groups.yaml`，写不触碰模型条目文件，支持读、只读列举（供孤儿诊断）、写、显式清理（孤儿记录）与单条 unlink。
_Owner_: 专题
_Avoid_: 内置通用管理方（旧称，统一用内置通用管理器）、代管（旧口语，指同一默认承接实现）、外部 Provider、连接器

**连接器（connector）**:
与宿主交互的模块，负责宿主内置功能的出口与宿主控制的常规文件 / 网络 / 功能 API；本插件的连接器与扩展插件自己的连接器并列。连接器不是**策略管理器**、不转发**管理归属**；**宿主资源**完全走宿主路径，插件层不管理。
_Owner_: 专题
_Avoid_: 策略管理器（管理非宿主资源逻辑，连接器只做宿主能力出口）、Provider（来源提供者）

**宿主资源（host resource）**:
由宿主所有、经**连接器**暴露的资源（如宿主 Agent / persona、系统提示词）。`ownerKind: 'host'`，永不归**内置通用管理器**，不进策略管理的写路由；即使被物化，行为也完全由宿主控制，最多只能当不可靠预览（其他宿主可能有副作用）。
_Owner_: 专题
_Avoid_: atelier 资源、组态资源

**unlinked**:
资源带有**管理归属**引用但其实现方（**策略管理器** / **连接器**）当前未注册、接口版本不匹配、不再声明相应能力或覆盖不到该资源，或注册表不可用时在读面派生的状态：旧状态保留但不生效、写拒绝、不自动清理 / 迁移 / 重绑，也不回退**内置通用管理器**。
_Owner_: 专题
_Avoid_: 未注册（无管理归属引用，归**内置通用管理器**）、host-readonly（宿主只读声明）
_与相邻状态区分_：损坏组态不得静默按默认回退；宿主只读 / 宿主状态由 `ownerKind: 'host'` 表达，不派生 `unlinked`；`unlinked` 的旧状态保留但不生效，写拒绝且不自动清理 / 迁移 / 重绑。

**ALL IN（registry 级逃生口）**:
registry 级内部强制有效开关：开启时跳过策略管理、把全部有效成员强制激活（`activeMembers` 取 E），但既不是组态 `mode`、也不进写面、读面不伪造持久组态，仅作为服务构造配置 / 测试入口；常规损坏 / 只读语义与状态诊断不因此改变。
_Owner_: 专题
_Avoid_: 组态模式、强制写操作、客户端开关、损坏静默回退

**管理诊断（management diagnostic）**:
管理归属与组态解析产出的机器可读诊断：无 CJK 的稳定 `code` 加结构化字段（无展示文案），覆盖 owner 冲突 / 重复资源键、`unlinked` 原因、能力缺失、损坏组态 / 重复组键 / 空组 / 孤儿记录 / 失效名单项、只读 / 不可用层与管理器失败 / 未知结果。
_读面落点_：组级诊断在 `RegistryView.groups[group].diagnostics`（失效名单项、损坏 / 读取失败 / unlinked / host 等），顶层 `RegistryView.diagnostics`（仅模型类别）暴露孤儿记录与管理器列举失败；损坏（如 `corrupt-group-state`）、读取失败（`manager-failure` / `unknown-result` 等）与 `unlinked`（`unlinked-owner`）使用不同码。
_Owner_: 专题
_Avoid_: 诊断文案键（那是面向 UI 翻译的 `diagnostic.*` 键族）、错误异常

### 组合与写面

**行级手术（line-level surgery）**:
只替换、插入或删除目标行及其缩进块、其余字节原样保留的文本编辑方式；读面与写面共用同一套引号、注释与 flow 规则，由 `src/yaml/` 唯一实现。
_Owner_: yaml

**原文往返（byte-exact round-trip）**:
raw frontmatter 原文与拼接结果的逐字节往返保证，保留注释、未知键、键序与 CRLF；`frontmatterText` 是唯一真相源，写回不是「先解析成对象再输出」。
_Owner_: yaml

**frontmatter 字段表（FRONTMATTER_FIELDS）**:
可编辑 frontmatter 字段及其标量 / 数组成员形状的唯一运行时表；读器、编译器、wire 白名单与 discovery 投影四个消费者共用，不另写字段名单。类型层真相在 `src/contract/types.ts` 的 `FrontmatterField`。
_Owner_: yaml

**组合文档（ComposedAgentDocument）**:
控制核心 `compose` 的输出：一份 Agent 文档的域视图——身份字段 ＋ `frontmatterText`/`bodyText` 原始字节 ＋ 块序列 ＋ framing ＋ `baseText`。域形状，无编辑器字符偏移；写回以 `baseText` 为底，commit 靠它拒绝覆盖外部改动。
_Owner_: control
_Avoid_: 编辑器视图模型（偏移/折叠状态归 UI 层）、AgentDefinition（冻结读面的扁平形状，其 body 已 trim，不携带原始字节）

**块（Block）**:
组合文档里一段连续原文（`id` / `kind` / `file` / `text`）。v1 只有两种：`frontmatter` 与 `prose`（Q1 裁决：单文件 body，无切片）；`id` 是稳定派生键，行号与数组下标不是身份。
_Owner_: control
_Avoid_: 切片 / section（v1 不存在，归 14 票再议）

**写入计划（WritePlan）**:
纯规划的输出：逐文件条目 `{ agentName?, resourceKind?, resourceName?, file, content, blockIds, baseText, editIndices?, createFile? }` ＋ 数据化拒绝（rejection，带 `editIndex` 与可选的已解析目标 `file`，永不 throw）；`agentName` 保留文档身份映射供 legacy `/commit` 写后摘要读取，资源内核计划另带不透明读集 `base`，计划本身不带摘要元数据（旧 `/plan` 无 `digests`）。`commit` 逐条目原子落盘（temp ＋ rename、`0600`）、写后重读验证、覆盖冲突拒绝；所有失败都是 `WriteReport` 里的行，不是异常。0600 私密保证仅 POSIX 成立；Windows 不承诺位模式。旧 `/plan` 的 legacy 投影只保留 `entries` / `rejections`，不输出 `base`、`editIndices` 或拒绝 `file`；#261 的写计划资源（`POST .../write-plans`）与 RPC `plan*Write` 返回带 `base` 的资源计划。
_Owner_: control
_Avoid_: 伪造行数 / 占位文件名（原型的 bug 面，禁止回归）

**写入报告（WriteReport）**:
一次写回的汇总结果：逐文件 `WriteResult` 行（成功 `{ok,file}`，失败 `{ok:false,file,code,message,messageKey?,params?}`；资源内核行另带 `editIndices` 与净零 `unchanged: true`，旧兼容投影剥离）+ 必填 `digests`（只列成功写目标的提示词摘要，见**写报告摘要**）；写失败行数据化返回，写后摘要读取/重算失败显式抛内部错误。
_Owner_: control
_Avoid_: 把失败写成异常、客户端自算摘要、legacy 路由暴露新字段

**写入拒绝（WriteRejection）**:
计划阶段逐编辑 / 组选择操作的数据化拒绝：`code`（文档规划码、registry 计划码 `not-found` / `read-only` / `invalid-content` / `io-error`，以及组选择写面拒绝码 `invalid-group-key` / `invalid-group-entry` / `unknown-group` / `orphan-group-record` / `unknown-layer` / `unlinked` / `host-owned` / `capability-missing` / `manager-failure` / `manager-unknown` / `corrupt-group-state` / `unavailable-layer` / `invalid-selection`；`conflict` 仅属提交失败）、`message`、原始输入下标 `editIndex`（组选择为 0）、可选 `messageKey` / `params`、已解析目标 `file` 与组选择元数据 `groupKey` / `layer` / `operation` / `outcome` / `diagnostics`；绝不 throw。信封层错误（不允许的 kind、身份失配、未知资源、超 `MAX_EDITS`、跨组 / 全局组选择形状）由 reader 抛 `InvalidWriteRequestError`（400 `invalid-request`），不是拒绝。
_Owner_: control
_Avoid_: 把拒绝当异常、把信封错误伪装成拒绝、丢失原始 `editIndex`

**统一写内核（resource write kernel）**:
资源无关的 `plan → apply` 写接缝：`planResourceEdits` 纯计划与 `applyResourcePlan`（单写临界区重读重计划 → base 校验 → 逐文件原子写 → 写后失效与权威摘要重算），由 agent 文档、模型条目、别名三类单实体资源 adapter 共用；资源内多笔补丁按输入顺序在虚拟状态求值并合并为单文件一次原子写，任一计划拒绝整集零写，净零目标不重写磁盘并报 `unchanged`。资源 reader 严格限制允许的编辑 kind 与身份一致，非法 kind / 身份失配 / 未知资源（无 add 创建）/ 超 `MAX_EDITS` 走信封 `InvalidWriteRequestError`（400 `invalid-request`），不产生 `WriteRejection`；#261 的 agent 写入可带严格 `identity: { providerId, origin }` 按三元身份解析。新 REST/RPC 单实体资源写面与新写计划资源消费同一内核的计划与 apply 结果；旧 `/plan` `/commit` `/registry` 与旧 RPC 写方法委托同一内核并走 legacy 投影，保持旧响应形状与状态语义。
_Owner_: control
_Avoid_: 两套独立写路径、资源包装层 / 通用幂等键、跨文件事务、条件写（`If-Match`）

**计划基线（plan base / stale-plan）**:
资源计划随 `WritePlan.base` 返回的不透明、可重现读集值（`wbase:v1:` 前缀；默认对读集规范 JSON 做 BLAKE3，摘要函数可经 core 注入），覆盖实际读取的文档 / registry 层原文与存在性、作用域及影响解析的快照输入；不复用读面清单令牌、entry ETag、chunk ETag、revision 或 scanId，也不存服务端计划缓存。`applyResourcePlan` 带 base 且不符时在计划拒绝判定前返回 `stale-plan`（REST 409 `stale-plan` / RPC `agent-atelier/stale-plan`，零写、无 report）；不带 base 按当前盘面重新计划；RPC plan 与 REST 写计划资源返回 base，写计划资源不接收 / 不校验 base；不新增条件写。
_Owner_: control
_Avoid_: 读面内容清单令牌 / entry ETag 充当 base、服务端 plan token、`If-Match`

**写报告状态折叠（foldWriteReport）**:
把 `WriteReport` 折叠为唯一 HTTP 状态 / 客户端错误码 / 决定消息的 helper：任一 `conflict` / `read-only` → 409（有 `conflict` 取 `conflict`，否则 `read-only`）；否则任一 `not-found` → 404；否则任一 `invalid-content` / `invalid-edit` / `io-error` → 500 `internal`；全成功 → 200。`message` 取决定状态的严重度层中报告顺序第一条失败行；wire、RPC 边界与客户端 `reportOrThrow` 共用同一实现，取代旧 `statusForWriteReport` / `codeForReport` 分叉，旧 `/commit` 多文件混合失败按全局优先级有意变更。
_Owner_: control
_Avoid_: 首失败行定状态、两套并行状态映射

**写报告摘要（WriteReport.digests）**:
RPC / 旧兼容写方法 `WriteReport` 的必填摘要元数据：只为成功写目标给一条 `{ resourceId, entryETag, chunks }`，`resourceId` 为 `agent:<name>` 或 `model:<name>`；`entryETag` 为 `b3s:…` 或 `null`（为 `null` 时 `chunks: []`，模型缺 `sysPrompt` 或空串即此边界），`chunks` 按 slot 升序、条目按 `resourceId` 升序；Agent 空正文仍是 0 字节单 chunk 的 entry。写成功后按实际受影响作用域级联失效，再经一次权威写后 registry 读取/重算（读取仍用写请求作用域），不自行散列落盘字节；`/commit` 计划保留 `agentName` 映射，`/registry` 仅 `setSysPrompt` / `addModel` 等影响提示词的编辑有条目，`deleteModel` 无墓碑，`setAvailable` 与别名编辑无条目；部分失败只列成功者、失败/拒绝写为 `[]`；读取/重算失败显式内部错误，绝不返回 200 + 残缺摘要。`/plan` 无摘要元数据；RPC `apply*Write` 返回必填 digests 的 `{ cwd, report }`；REST 资源写按 #228/#261 返回更新后的资源表示/状态，不套 `WriteReport`；客户端经 `ResourceWritePort` 只透传服务端摘要元数据，不计算摘要、不组装 entry。
_Owner_: control
_Avoid_: 读面清单令牌（读面内容令牌，不是写报告）、chunk ETag 充当 entry ETag、墓碑条目、客户端自算摘要

**REST 资源写面（resource write face）**:
#261 的单实体 REST 写面：`PATCH /agent-atelier/agents/<provider>/<origin>/<name>`、`PATCH/POST/DELETE /agent-atelier/models/<modelName>`、`PATCH/POST/DELETE /agent-atelier/aliases/<alias>`；mutation 信封（marker + JSON content-type + body `{ edits[], base? }`），`cwd` 走严格查询（缺省兼容 body `cwd`、软边界），路径段严格百分号编码 / 解码。成功 PATCH 200 / POST 201 / DELETE 204，成功体只返回更新后的资源表示（或删除无 body），顶层可带 `unchanged: true`，不套 `WriteReport`、不附读面令牌或读面体、不设 ETag；资源 reader 的非法 kind / 身份 / 未知资源 / MAX_EDITS → 400 `invalid-request`；计划拒绝 400 `edit-rejected` + `rejections` 零写无 report；base 不符 409 `stale-plan` 优先且零写无 report；写阶段失败按 `foldWriteReport` 且带完整 `WriteReport`；写后摘要失败 500 `internal` 无 report；不使用 `If-Match` / 条件写。RPC 侧对应 `planAgentWrite` / `applyAgentWrite` 等 6 个方法（plan 返回 `{cwd, plan}` 带 base，apply 返回 `{cwd, report}` 必填 digests），错误码对齐 REST；旧写路由与旧客户端成员保留。
_Owner_: control
_Avoid_: 资源写成功套 `WriteReport` / 读面令牌 / 读面体、把信封错误做成 `WriteRejection`、在写阶段非 2xx 丢 report、动作式新 `/plan` 路由或 `/change-set-*`、`If-Match` 条件写

**写计划资源（write-plan resource）**:
#261 的只读派生资源 `POST /agent-atelier/agents/<provider>/<origin>/<name>/write-plans`、`POST /agent-atelier/models/<modelName>/write-plans`、`POST /agent-atelier/aliases/<alias>/write-plans`：mutation 信封，body 只带 `edits[]`（不接收 / 不校验 `base`），`cwd` 走严格查询并遵守软边界；响应 200 直接是 `WritePlan` 本体（`entries` / `rejections` / `base`），不包 `{ cwd, plan }` 信封、无 HTTP ETag；不写盘，计划拒绝作为数据返回，信封错误 400 `invalid-request`；与 RPC `plan*Write` 复用同一 handler 逻辑。
_Owner_: control
_Avoid_: 新动作式 `plan` REST 路由、通用 `/change-set-*`、把 `{cwd, plan}` 塞回 REST、plan 接收 base、计划资源写盘

**资源写端口（ResourceWritePort）**:
#261 的控制客户端可选能力交叉类型（不扩冻结 `ControlClient`）：`planAgentWrite` / `applyAgentWrite`、`planModelWrite` / `applyModelWrite`、`planAliasWrite` / `applyAliasWrite`；内存、HTTP、RPC 三适配器实现并跑同一契约套件。`plan*` 返回带 base 的 `WritePlan`；`apply*` 把 REST 资源表示与 RPC `WriteReport` 归一为面中立结果 `ResourceWriteOutcome<Resource>`（`{ status: 200 | 201 | 204, resource?, unchanged }`），HTTP 适配器按编辑种类派生 PATCH/POST/DELETE、对路径段百分号编码、全部非 GET 请求带 marker + JSON content-type；失败折为 `ControlClientError`（400 `invalid-request` / `edit-rejected`、409 `stale-plan` / `conflict`、写阶段 report 等），abort 为 `AbortError`；客户端不计算摘要、不组装 entry。
_Owner_: control
_Avoid_: 扩冻结 `ControlClient` 成员、客户端自算摘要 / 组装 entry、HTTP plan 不支持 / 跳过、条件写

**agent 集合读取端口（AgentReadPort）**:
#268 的控制客户端可选能力交叉类型（不扩冻结 `ControlClient`）：`listAgents(options?)` 读 `GET /agent-atelier/agents` 集合（`AgentCollectionPayload`），内存、HTTP、RPC 三适配器实现并跑同一契约；HTTP 只发软 `cwd` 查询、无 mutation 头；主壳经 `agentListHandlerOf` 绑定为 `RegistryViewProps.onAgentList` 供系统提示词页预览名单，智能体页也经该能力读 `/agents` 作为列表唯一数据源并由此派生行（`diagnostics` 计数，客户端不再扫描 findings），不从 `ControlSnapshot` 推导。
_Owner_: control
_Avoid_: 扩冻结 `ControlClient` 成员、客户端从快照推导预览名单、把集合读当写面

**agent 资源读端口（AgentResourceReadPort）**:
#257 / #276 的控制客户端可选严格身份读能力（不扩冻结 `ControlClient`）：`readAgentDetail` / `readAgentChunks` / `readAgentChainReport` / `readAgentPromptPreview` 按 `providerId` / `origin` / `agentName` 三元身份读取；REST 走规范 `GET .../agents/<p>/<o>/<n>` 父详情 / `GET .../chunks` 裸数组 / `.../chain-report` / `.../prompt-previews`，RPC 走 `agentDetail` / `agentChunks` / `chain` / `promptPreview`，内存委托 core 严格身份读取；界面翼用 `/agents` 集合解析身份，选中后并行读父详情（`framing` / `blocks`）与 chunks，链报告与提示词预览也经 `agentIdentityOf` 解析身份后消费，不再有 `.../document` 资源，旧按名动作路由只作兼容。
_Owner_: control
_Avoid_: 扩冻结 `ControlClient` 成员、按名回落旧动作路由、在页面拼 REST 路径

**诊断读面能力端口（DiagnosticReadPort）**:
#279 的控制客户端可选能力交叉类型（不扩冻结 `ControlClient`）：`readFindings` / `readAssemblies` / `readModels` / `readAliases`；HTTP 走既有 `GET /findings` / `/assemblies` / `/models` / `/aliases`，RPC 走既有 `findings` / `assemblies` / `listModels` / `listAliases`，内存委托 core；`isDiagnosticReadCapable` 结构判定。客户端只有顾问面板在展开时经 `advisorReadHandlerOf` 并行消费四项（关闭清状态、再开再取），`/registry-layers` 不在端口内、客户端零请求。
_Owner_: control
_Avoid_: 把四项塞进冻结 `ControlClient` 或 `/state`、首屏预取、客户端扫描 findings 重建诊断

**刷新信号（refreshKey）**:
#268 / #279 的页面显式刷新信号：`useWorkspaceReload` 在成功读回 `/state`（切换校验 / 手动刷新）或写成功后递增，经 `RegistryViewProps.refreshKey` 与视图切片驱动当前激活视图按自己的清单重取（编辑器重 compose 父详情 + chunks，registry 页按既有 token 感知读面回读）；隐藏视图冻结切片，只在重新激活且 cwd / refreshKey 陈旧时再取；`RegistryWriteOutcome` 不再携带快照，回读失败经 `reloadError` 触发本地重试；失败 / 拒绝 / 零写不推进。
_Owner_: client
_Avoid_: 把快照引用变化当刷新信号、回读失败推进信号、在 chunk 内自行发起 reload、写后重读聚合快照

**模型关系投影（model relation projection）**:
控制核心从同代 agents / 合并模型与别名快照 / 原始层投影 / 层诊断、注入观测与同代组态 / 管理归属解析计算出的只读 DTO：三空间两类别行、层关系、池与 fan-in / 触达、组折叠与组选择 / 管理归属事实、计数、可用性与查询结果；健康只在就绪观测轴上给逐条目最终值，不写回配置、不缓存、不重跑层合并。组选择 / 管理归属 / 来源指针 / 诊断字段属业务展示字段并进入 `/registry-view` 内容清单令牌；`PromptLineage` 不承载组选择事实。
_Owner_: control
_Avoid_: 快照（`ControlSnapshot` 是旧聚合读面；`/state` 已缩为 `{cwd, scope}`）、健康映射（客户端不得自行把路线健康与配置轴合并）

**提示词继承投影（prompt lineage projection）**:
控制核心从同一代 agents / 合并模型与别名快照 / 原始层投影 / 层诊断计算出的只读 DTO（`PromptLineageView`）：全部生效模型条目（含合成 `dsh-default`）、层继承栈、原始与生效 `sysPrompt`、写能力、响应级 `scope` 与层状态 / 计数 / 诊断、关联别名 / fan-in / 触达；`sysPrompt` 只给配置原文，不调用装配 / 预览 / 观测，不读时钟、不缓存、不写盘，不返回空态原因或译文。经 `ControlHandler.promptLineage` 双面接线（REST GET `/agent-atelier/prompt-lineage` 只接受 `cwd`，RPC strict descriptor / service），客户端经 `PromptLineagePort` 与 `ReadTokenPort.readPromptLineage` 读取，令牌为内容清单令牌。
_Owner_: control
_Avoid_: 提示词预览（按 Agent 运行真实宿主装配的独立读面）、模型关系投影（按空间 / 类别查询的关系 DTO）

**被覆盖声明（shadowed declaration）**:
同一模型名在较低优先层里的原始声明：跨层合并后它不是赢家，现有 `RegistryEdit` 没有按层编辑既有声明的入口，因此在提示词继承投影中永久只读展示（`effective: false`、`editable: false`、`readOnlyReason: 'shadowed'`），不进入生效 `sysPrompt` 或可用性，也不从赢家缺字段处回填。
_Owner_: control
_Avoid_: 生效声明（赢家那一条）、双读回退

**可写落点（write landing）**:
既有模型条目唯一的可写目标 `{ source, path }`，由 `modelLandingOf` 从生效条目解析并与写面 registry 资源 adapter 共用；仅当条目有 registry 层文件时存在（`writeTarget`），内置 / 合成 / 无 `path` 条目只读且不伪造落点，只读原因区分为 `built-in` 或 `missing-path`。
_Owner_: control
_Avoid_: 项目根 / 扫描 cwd（目录不是条目落点）、损坏层的写拒绝（由写报告给出，层本身不另给 writable）

**内容清单令牌（清单令牌）**:
每个读面从与响应同一份投影派生的内容令牌：`b3s:` + base64url(BLAKE3(规范 JSON 清单))。清单显式分类字段：业务 / 展示字段入清单，提示词载荷在 entry ETag 精确覆盖时由 entry ETag 代位，仅传输 / 采集字段剔除；scope 与查询形状入清单，列表完整、不分页、不截断。令牌是按精确字符串比较的不透明内容值，无弱 / 强验证器语义；保留在三读面 `/state`、`/registry-view`、`/prompt-lineage`，registry query 列表 / 详情不设 HTTP ETag；HTTP `ETag` 头仅在传输层加引号，RPC 可带 `etag` 作为数据但无 HTTP 条件语义。
_Owner_: control
_Avoid_: 读面失效令牌 / 读令牌 / revision / 读键（旧称，已退役）、内容哈希（不是整段响应哈希）、弱 ETag（无 `W/` 比较）

**读资源（read resource）**:
REST 读面的资源化读取：`GET /agent-atelier/agents` / `/models` / `/aliases` 集合（确定性顺序、完整不分页、剔除 agent `body` 与 model `sysPrompt`）、`/agents` 集合每行与 `/agents/<providerId>/<origin>/<agentName>` 详情带轻量 `diagnostics: { errors, hints }` 计数（见「诊断计数」）、详情（元数据 + `entryETag` + 有序 `chunks` + `diagnostics` + 字节精确 `framing` / `blocks`）、`/models/<modelName>` 详情（元数据 + `entryETag` + 有序 `chunks`）、`GET .../chunks` 提示词载荷分块数组（agent / model 裸 JSON 数组 `[{slot,text,etag}]`，槽位升序；agent 空正文为单槽 0 字节块，model 缺 / 空 `sysPrompt` 为 `[]`；无 HTTP `ETag` / 304）、`.../chunks/<slot>` 正文子资源，以及 `GET .../chain-report`、`POST .../prompt-previews`（无 HTTP `ETag` / 304，沿用原动作表示）；`.../document` 已删除。集合、详情、chunks 数组、派生资源与投影端点不设 HTTP `ETag` / 304；chunk 槽位带强 `ETag` 与精确条件请求。资源身份稳定、每次从当前注册表内容纯派生；v1 不提供物化 chunk 删除，扫描缓存失效由 `DELETE /agent-atelier/cache` 承接。
_Owner_: control
_Avoid_: `/state` 快照聚合（旧形状已退役）、RPC 万能 `readResource`、HTTP 列表分页 / 截断、把兼容 alias 当成第二套响应格式

**诊断计数（agent diagnostics counts）**:
`AgentResource`（`/agents` 集合每行与 agent 详情）上的轻量 `diagnostics: { errors, hints }`：两项始终存在（含 0）、为非负整数、不携带逐条明细；由服务端从同代 `agents` + `aliasSnapshot` + `agentDiagnostics` 经与 `/findings` 共用的纯计数规则计算——只计带 `agentName` 的 `agent-scan` 与 `cross-layer`（`unexpected-id` / `no-model-order` 归 hint，其余 agent-scan 归 error；cross-layer 按 `severity`），`registry-layer` 与无 `agentName` 的 finding 不计；集合行与详情同值，宿主 strict result codec 校验非负整数，`/findings` 完整端点与 `/agents` 查询参数（仍只收 `cwd`）不变，`/models` / `/aliases` 不加；客户端列表用 `/agents` 集合行直接派生（`AgentRow` 携带 `diagnostics`）并消费计数筛选 / 排序（`onlyIssues`/issues 排序按 `errors + hints` 本地求值，不新增服务端查询参数，不请求 `/findings`；完整 findings 只归顾问）。
_Owner_: control
_Avoid_: 把计数当完整 findings、在行上携带逐条诊断明细、`/models` 或 `/aliases` 加 `diagnostics`、服务端新增 `onlyIssues` / `sort` 查询参数、客户端重扫 findings 计数

**缓存失效资源（cache resource）**:
`DELETE /agent-atelier/cache?cwd=…`：清 registry 扫描 / 摘要缓存的规范资源：作用域键是解析后的 projectRoot（子目录共享同一项目根）或用户全局 `''`，只清该 key 在两个 registry 的 lazy memo 与 digestStates，其他 key 不动；`cwd` 查询遵守软边界（缺失 / 坏 / 不存在走用户全局），重复 / 未知参数 400；幂等、成功 204 无 body；仅要求 mutation marker 头，不要求 JSON content-type 或 body；其他方法 405 带 `Allow: DELETE`；不产出 ETag、不推进任何读令牌。旧 `POST /invalidate` 保留为兼容入口且保持原有全局清空行为（仍返回 `{ok: true, scanId}`）。写面按实际受影响作用域级联失效：项目层写只清该 projectRoot；用户层写或跨层 / 无法判定清用户全局 `''` + 全部 projectRoot key；提供方变更 / HMR / 旧 `/invalidate` / 测试夹具仍走全清入口。
_Owner_: control
_Avoid_: chunk 删除（未来物化存储的另一套资源）、读令牌 bump、把旧 `/invalidate` 当成作用域失效、写入未按受影响作用域级联

**动作路由兼容别名（action route compat alias）**:
旧读/派生动作路由保留为兼容入口至少一个发布窗口（或到下一个破坏性版本）：`POST /agent-atelier/chain`、`/prompt-preview` 分别是 `.../chain-report`、`.../prompt-previews` 的兼容 alias；`POST /agent-atelier/invalidate` 保留为兼容入口（保持原有全局清空语义，旧请求体 / 响应形状不变，`/invalidate` 仍返回 `{ok: true, scanId}`；作用域清理只走 `DELETE /cache?cwd=…` 与 RPC `invalidate(cwd?, signal?)`）；`POST /agent-atelier/compose` 仍是旧 `ComposedAgentDocument` 读动作的 legacy 入口（不再有 `.../document` 规范资源，编辑器改读父资源详情 `framing` / `blocks`）。旧请求体 / 响应形状 / 状态不变、不双响应、不做格式协商或特性开关，且由同一领域实现驱动。旧写路由 `/plan`、`/commit`、`/registry` 继续作为 legacy 兼容 adapter，不新增 REST 写资源；兼容窗口后先移除旧读 / 派生 alias，旧写路由待新写面与客户端迁移后最后下线。
_Owner_: dsh
_Avoid_: 双写双响应、格式协商、靠别名派生新的 RPC 方法名

**chunk 子资源（chunk subresource）**:
`GET /agent-atelier/agents/<providerId>/<origin>/<agentName>/chunks` 与 `/models/<modelName>/chunks` 返回裸 JSON 数组 `[{ slot, text, etag }]`（槽位升序；无信封、无 HTTP ETag / 304；agent 空正文 = 一个 0 字节槽 0，model 缺 / 空 `sysPrompt` = `[]`）；槽位子资源 `GET .../chunks/<slot>` 为 `text/plain; charset=utf-8`，强 `ETag: "b3s:<chunkDigest>"`，精确单令牌 `If-None-Match` 命中回 304（带 ETag、`Cache-Control: no-store`、无 body），槽位 / 条目不存在 404，旧或未知令牌、`*`、多值列表、无引号、`W/` 都按 200 新内容；每次从当前内容派生、不依赖先读详情或物化缓存。
_Owner_: control
_Avoid_: 静态 chunk 文件 / 物化依赖（v1 不采用）、整段响应哈希、弱 ETag

**读面投影端点（read projection endpoint）**:
承接 `/state` 瘦身后原聚合字段的只读 HTTP 端点：`GET /agent-atelier/findings`（诊断与 findings）、`/assemblies`（逐 agent 装配计划）、`/registry-layers`（原始层投影）；响应统一带 `cwd` / `scope`，与原读面同源同代；都不设 HTTP `ETag` / 304。客户端消费：`/findings`、`/assemblies`、`/models`、`/aliases` 只在顾问面板展开时经 `DiagnosticReadPort` 并行读取（关闭清状态），`/registry-layers` 客户端零请求。
_Owner_: control
_Avoid_: 把聚合字段塞回 `/state`、客户端重算 findings / assemblies / layers

**摘要状态（digest state）**:
提示词摘要按作用域键（解析后的 projectRoot 或用户全局 `''`）与加载代际保存在进程内的状态：覆盖 Agent 原始正文与模型生效 `sysPrompt` 的 UTF-8 字节；不落盘、无 watcher，作用域失效 / 写成功 / 全清 `invalidate()` / 重启后由内容重建，缺失、损坏或版本不符即丢弃重算；缺失依赖或加载失败必须显式失败，不静默回退。摘要 helper 内化在资源注册表读写面，其他模块只读消费。
_Owner_: catalog
_Avoid_: 持久化摘要文件（v1 不落盘）、watcher（无）、mtime 新鲜度

**分块摘要 / chunk ETag**:
服务端资源级逻辑块的完整 BLAKE3 摘要，线格式为 `b3s:` + base64url(BLAKE3(块字节))。v1 每个存在的提示词载荷 1 块，Agent 空正文为 0 字节块，模型缺 `sysPrompt` 或为空串时无摘要；HTTP ETag 加引号只在传输层，RPC 可带 `etag` 作为数据。
_Owner_: catalog
_Avoid_: 整段 1 KiB 分块（v1 不采用）、弱 ETag、按摘要寻址

**entry ETag（条目摘要）**:
资源条目的组装摘要，线格式为 `b3s:` + base64url(BLAKE3(按序拼接的 32 字节完整 chunk 摘要))；单块也按组装公式计算，因此单块 entry ETag 不等于 chunk ETag。Agent 空正文仍有 entry 摘要；模型缺 `sysPrompt` 或为空串时无 chunks、无 entry ETag。与 plan base 独立构造，不复用。
_Owner_: catalog
_Avoid_: chunk ETag（分块摘要，二者不同）、整段一次性散列

### 组装与通道

**组合会话（ComposedAgentSession）**:
控制核心 `composeSession` 的输出：一次会话启动的答案（route / reasoningEffort / persona / toolFilter / flavor）＋链解析报告＋选中的模型条目（其 per-model 系统提示词是组装的数据源）。组装规划的唯一输入面。
_Owner_: control
_Avoid_: 解析结果（泛指；正式名是它携带的链解析报告）

**节（Section）**:
组装结果里的一个具名内容单元：名字、放置次序（order）、文本、变维度标注（variesWith）各一。系统侧的节进 system 消息。规划里的节是 `AssemblySection`；交给宿主的单节是原生 `PromptSection`。
_Owner_: assembly
_Avoid_: 段（spec 旧词）、切片（另义，归 14 票再议）

**通道（Channel）**:
节的放置路由，五类：① system 节、② digest 门控 user 消息、③ pre-step、④ tools 字段、⑤ 首消息。通道选择即缓存策略：②内容变化才断、③⑤天然尾巴。
_Owner_: assembly
_Avoid_: 消息（通道含字段级路由，不都是消息）

**变维度（variesWith）**:
节依赖的变化来源，四个可变维度：`model` / `agent` / `registry` / `tools`。频率不一：切 Agent 高频（召唤即切）、切模型罕见（回退才发生）。
_Owner_: assembly
_Avoid_: 通道（通道是放置路由，不是变化来源）、顺序豁免（cacheIsolated 是 lint 豁免，不是变维度）

**缓存断点（Cache Breakpoint）**:
某变维度的断点 = 节序中第一个依赖该维度的节；该维度一变，前缀缓存自此处断开。纯建议性推演：Provider 层缓存不受本插件控制。
_Owner_: assembly
_Avoid_: 断点（泛指程序断点）

**组装规划（Assembly Plan）**:
组装规划器的输出：按推荐缓存分层排序的五通道节列表（含通道锚点）＋ 每变维度缓存断点 ＋ 顺序 lint。派生值、零落盘、确定性（同输入同输出）；顾问面板与警告消费同一份。
_Owner_: assembly
_Avoid_: 组装上下文（泛指会话上下文）

**通道锚点（Channel Anchor）**:
组装规划里代表一条非 system 通道的占位节（不可执行、文本为空），只用于缓存断点、顺序 lint 与面板呈现；通道内容由执行该通道的票决定。
_Owner_: assembly
_Avoid_: 占位节（泛称；锚点是规划概念）

**顺序豁免（cacheIsolated）**:
顺序覆盖配置条目上的布尔标记：豁免「易变节排在稳定节之前」的 lint；不改变放置、文本或运行时缓存行为，不是变维度。
_Owner_: assembly
_Avoid_: 缓存标记（会误读为可执行的缓存语义）

**组装注册（Assembly Registration）**:
把一份组装规划里标记为可执行的 system 节以原生 `PromptSection` 挂进某个 Agent 的 scoped 上下文（`agent.ctx`）的运行时面：同名节遮蔽部署级同名节，全量替换（先撤销旧注册再注册全部），返回 disposer；disposer 是服务端重载的析构点。
_Owner_: assembly
_Avoid_: 挂载（泛指生命周期）、sink（连接器副作用面的总称）

**宿主提示词面（SystemPrompt）**:
兼容模式直接 extend 的 DSH 原生注册面：方法名、参数、返回与 `ctx.systemPrompt` 一致（当前为 `section()` 与 `getSectionOrder()`；06/07 按通道加 `context()` 等）。直接与宿主交互的数据用原生名（`PromptSection` 等），规划数据仍用 `Assembly*` 领域名。
_Owner_: assembly
_Avoid_: 提示词适配层（v1 不做解耦）、平行 PromptSection（原生名就是它）

**兼容模式（Compat Mode）**:
组装的默认产品形态：以基础包实现，scoped 节注册进原版提示词注册表，复用原生遮蔽与 order；**只加不改**、不换掉系统实现。对 Pi 和 DSH 可利用的 hook 很多，兼容模式的边界可能等实际 bug 出现后才收缩；当前范围是只写系统提示词、只加 Agent 工具，边界升级不在当前讨论范围。
_Owner_: assembly
_Avoid_: 基础模式（易混）、扩展模式（旧称）

**替换模式（Replacement Mode）**:
组装的额外包形态：经 `cordis.patch.yml` 停用兼容组装行并插入自己，替换原版实现，功能更多；接口是基础接口的宽子类型，本阶段不实现。
_Owner_: assembly
_Avoid_: 上游补丁（维护者已裁决不可行）

**宽子类型接口（Wide Subtype Interface）**:
基础成员全保留、只增不改的接口扩张。替换模式可以返回更丰富的值或增加成员，但下游只按基础面编码，无能力探测。
_Owner_: assembly
_Avoid_: 平行适配器（旧读法，已修正）、双接口（旧读法）

**来源（Source）**:
提示词预览的一级分段轴：按**注册者角色**划分的 7 类贡献者（harness identity / 部署 persona / preset persona / atelier 装配行 / 工具说明节 / 运行时 context / 工具声明）。来源是**注册侧概念**，不是装配侧概念——装配产物里没有贡献者身份，无法事后反推。
_Owner_: 专题
_Avoid_: 层（层是 registry 的文件来源，见上）、生效层（已退役，改「生效声明 + 来源」）

**段内块（Part）**:
一个提示词节内部的子块。典型场景是工具说明被打包成一个字符串注册成单节（如 PTC 的 `tools:sdk`），预览需要能拆开看。兼容模式靠注册侧账本记录，完全模式靠 `PromptSection.parts` 原语。
_Owner_: 专题
_Avoid_: 子节（会与宿主 section 混淆）

### 界面与宿主

**界面翼（client）**:
浏览器侧泛 UI 能力域：面板壳、页面状态机、ui-core / ui-react / features 与三个发布 chunk；只消费 control 公共面与线形契约，不访问 `node:*`；UI 运行时零 `ControlSnapshot`（壳只读 `/state`，各页签按需读 `/agents` / registry 投影 / `/prompt-lineage` / 诊断四端点，历史页零服务端读面），对宿主包只做 type-only import 取真实声明，运行期只经宿主平台模块 `ui-primitives` 访问宿主（仅主 bundle 与 list / registry chunk；editor chunk 与连接器只 type-only，见 ADR-0012）。工作空间 / 会话范围经宿主标准 hooks（`useWorkspaces` / `useSessions`）读取，纯推导留在 ui-core；主 bundle 文案经全局译者运行时取当前 `t` / `T`。四个内置视图是 `agentAtelier.views` 子槽的视图条目（薄适配层只拿所有者属性，业务视图收纯 props），页签条由宿主 `SegmentedTabs` 渲染、来源取视图条目元数据与 locale 订阅。主 bundle 与 list / registry chunk 的控件复用宿主 `ui-primitives`（`Button` / `Tag` / `PathLabel` / icon 等），样式收口在 `.agent-atelier-page` 下并由主 bundle 幂等注入；editor chunk 的块头自绘 DOM 与 `dataset.icon` 的 `✓` / `↩` 是保留例外。
_Owner_: client

**面板 chunk（client chunk）**:
editor / list / registry 三个懒加载的独立浏览器发布产物；各自封口、不互相引用，只经 `chunk-contracts` 与挂载器交换形状，样式由主 bundle 注入，当前文案由挂载器经 `ChunkTranslator` 传入当前 `t`。list / registry chunk 的控件复用宿主 `ui-primitives`；editor chunk 保持 react-free 自绘块头（`✓` / `↩` 由 `dataset.icon` 喂 CSS 伪元素，是保留例外），不依赖 React、不取宿主原语。
_Owner_: client

**草稿写管线（panel write pipeline）**:
面板草稿按「工作空间 + agent」或「范围 + 模型名」分桶，统一走 `/plan` 预览再 `/commit` 落盘的客户端写路径；写失败保留草稿并折叠 wire 报告，成功批次后回读一次。
_Owner_: client

**视图条目（view entry）**:
注册进 `agentAtelier.views` 子槽的一条视图记录：由 id、order、label（thunk 或字符串，缺省回退 id）与组件组成；内置条目由 `ATELIER_VIEW_IDS` 给出（顺序即注册 order 升序），第三方按同一契约注册。视图条目是页签 id、顺序与标签的唯一元数据来源；内置条目由 `view-entries.tsx` 薄适配层在首次激活前不渲染、首次激活才挂载，之后按所有者属性 `{ activeViewId }` 设置 `hidden` 保活不卸载，隐藏期间冻结数据切片（仅 cwd / refreshKey 陈旧时在重新激活再取）；第三方条目沿用宿主同时挂载的既有行为。它不是页签本身，也不是业务视图组件。
_Owner_: dsh
_Avoid_: 页签（页签是视图条目经宿主 `SegmentedTabs` 投影的 UI）、模型条目（另有所指）、section（旧自绘视图段）

**页签来源（views source）**:
由 `agentAtelier.views` 的视图条目账本（`entriesOfSlot`）、标签解析（宿主 `resolveSlotLabel` 等价语义；本仓本地解析，不运行期 import 宿主包）与 `slots.subscribe` / `locale.subscribe` 失效通知汇成的快照源，经 `main` 注册面 `inject` 的 `useViews` 选择钩子交给面板壳；驱动页签的 id、顺序与标签，条目增删、排序变化或 locale 切换时重读，无变化时快照引用稳定。它不承担工作空间 / 会话范围数据。
_Owner_: dsh
_Avoid_: 页签清单（页签由视图条目生成，不硬编码）、范围快照

**宿主插件行（plugin row）**:
`cordis.patch.yml` 中按子路径挂载的插件条目：`./core`、`./assembly`、`./summon`、`./providers/fs` 与裸包名行分别调用对应 `apply*`；裸包名 `role: 'ui-host'` 只挂控制路由。
_Owner_: dsh

**控制路由（wire）**:
`/agent-atelier/*` 固定 HTTP 路由集合（`CONTROL_ROUTE_PATHS`）及其信封校验、mutation 标记头、宿主 WebServer 路由准入与请求大小上限；只校验信封并调用 control 公共面，不实现域规则。
_Owner_: dsh

**slots 注册（slots registration）**:
DSH 浏览器翼把面板注册进 `ctx.slots` 的两个座（`sidebar.panellist` 行与同 id 的 `main` 面板），注册类型取宿主 `ui-layout` / `ui-sidebar` 的真实声明；`main` 在 `children` 声明唯一内部子槽 `agentAtelier.views`（list / root），并经注册面 `inject` 提供 `useViews`（页签来源）；四个内置视图在 `apply` 时同步注册为轻量视图条目（带 order 与 `panel.tab.*` label thunk），第三方按同一所有者属性 / hidden 契约注册。连接器在 `apply` 安装全局译者运行时并管理其订阅生命周期，泛 UI 组件由 client 公共入口注入；`main` 不声明 locale 座位、不合并 `LocaleNamespaceMap`，范围数据经宿主标准 hooks（`PropsRuntime<'main'>`）交付。
_Owner_: dsh

**子槽（child slot）**:
宿主 slots 机制中由某个注册条目在 `children` 里声明的嵌套槽；本仓只声明 `agentAtelier.views` 一个内部子槽（kind list、scope root），由 `main` 面板声明，连接器与第三方经同一槽注册视图条目，页签与视图都从它投影。它不是新的宿主扩展点。
_Owner_: dsh
_Avoid_: 扩展点（本仓不新增宿主扩展点）、section（旧自绘分段）

**所有者属性（owner props）**:
子槽视图条目组件由槽所有者经宿主渲染器传入的 props；`agentAtelier.views` 的所有者属性只有 `{ activeViewId: string }`，面板壳每次渲染都传，条目据此设置 `hidden` 并常驻（内置条目首次激活才挂载），不自行卸载。它不是注册面 `inject` 的 `AtelierMainInjected`（页签来源 `useViews`），也不是 locale 座位。
_Owner_: dsh
_Avoid_: 注入面（inject 面与所有者属性不是同一层）、scope（范围数据经宿主标准 hooks 交付）

**全局译者运行时（global translator runtime）**:
由连接器在 `apply` 安装、订阅可注入 locale face（`AtelierLocaleFace`）的运行时：按 locale revision 生成新的 `t` 引用并重新封装 `T`（`createTransText(t)` 封装平台无关的 `TransText` 实现），主 bundle 组件经 `useTranslator()` 取当前 `t` / `T`，卸载清理订阅；独立 chunk 不经它，仍由挂载器经 `ChunkTranslator` 接收当前 `t`。全局只有一个由连接器管理的运行时，重挂载不泄漏。
_Owner_: client
_Avoid_: 全局 `t`（泛指键服务）、t 座位透传（主 bundle 不接收显式 `t` props）

**译者三层（`t` / `TransText` / `T`）**:
主 bundle 译文字段的三层分发：`t` 是当前 locale revision 的翻译函数（绑定 `agentAtelier` 命名空间，按调用时语言取译文；同一 revision 内引用稳定，切语言换新引用）；`TransText` 是平台无关实现，按 `t` 把键与参数渲染成带展示属性的语义元素；`T` 是全局运行时以 `createTransText(t)` 封装出的绑定组件，按 `t` 引用缓存，随 revision 换型触发重渲染。主 bundle 组件经 `useTranslator()` 取当前 `t` / `T`，不接收显式 `t` props；独立 chunk 仍经 `ChunkTranslator` 收当前 `t`。
_Owner_: client
_Avoid_: t 座位透传（主 bundle 已无显式 `t` props 通道）、`T` 的接口签名（签名真相在 `src/client/ui-react/trans-text.tsx`）

**RPC 接缝**:
本仓与宿主之间的 Endpoint 接缝：REST 与 RPC 是两个独立契约面，共享领域实现与内容令牌构造，但不互相派生、不要求单射、不要求跨面同 token。REST 只走资源语义（名词路径、HTTP 方法 / 状态 / 表示、ETag 与条件请求）；RPC 保持单端点（一个 namespace）+ 方法面，复用宿主传输（含 WS），结果可带 `etag` 等字段作为数据但无 HTTP 条件语义。两面共用底层**双兼容 handler** 实现领域规则。
_Owner_: dsh
_Avoid_: RPC 主面 / REST 薄包装（旧称，已由 #249 修订）、统一通道（会误读成单一传输）、seam 层（已裁决零抽象）

**客户端控制端口**:
浏览器控制客户端的端口面：冻结的 `ControlClient` 加可选能力端口（`PreviewCapableControlClient` / `RegistryViewPort` / `PromptLineagePort` / `AgentReadPort` / `AgentResourceReadPort` / `DiagnosticReadPort` / `ReadTokenPort` / `GroupSelectionPort` / `GroupAvailabilityPort` / `ResourceWritePort`），内存、HTTP 与 RPC 三个适配器实现同一端口（含 `promptLineage` 与 `readPromptLineage`）；RPC 适配器浏览器安全地消费连接器传入的 Remote 实例，结果折回 `ControlClientError` / `AbortError`。壳只消费 `ReadTokenPort.readSnapshot`（`/state` 的 `{ cwd, scope }`）用于启动 / 切空间校验 / 手动刷新，各页签读自己的清单；UI 运行时零 `ControlSnapshot` 使用，`ControlClient.snapshot()` 与三适配器组合只保留为冻结端口 / 测试兼容。读面令牌为内容清单令牌，不要求跨面同值，客户端不计算摘要或组装 entry。
_Owner_: control
_Avoid_: seam 层、传输封装（适配器只投影端口，不新增抽象层）、UI 调用聚合快照

**客户端选面**:
客户端连接器按能力探测（`ctx.get('remote')`）、调试口（URL 参数 / 连接器 config）与成本权重输入接缝在 RPC 主面与 REST 回退面之间选择；没有用户可见的「切到 REST」设置，调试口可强制一面，无 `remote` 或本地 `$mount` 失败落 REST；本地 `$mount` 只证明浏览器本地 namespace 就绪，不承诺宿主跨进程 RPC 可用性必落 REST，当前不读取浏览器网络信息 API。
_Owner_: dsh
_Avoid_: 用户设置（无可见切换项）、自动测速（权重输入只留接缝）

**双兼容 handler**:
宿主无关的服务端处理单元：连接器的 factory 把它装成宿主 RPC 形状并同时供 REST 调用；两个面共享领域实现，但入口形状与路由约定各自独立（REST 资源语义、RPC 单端点方法），域规则仍只有一份。
_Owner_: control
_Avoid_: seam 层、适配器（适配器是端口实现，不是处理单元）、连接器（连接器是宿主绑定的那一层，handler 不是）

**过程入口 / 资源入口**:
两个面各自的入口形状：RPC 的两段 endpoint（`<namespace>/<method>`）按过程命名，REST 按资源命名（`/agent-atelier/*` 及资源子路径，经 exact / prefix 路由承载）。两者不互相派生，也不维护映射表。
_Owner_: dsh
_Avoid_: 统一入口、路由映射表

### 文档守卫与基线

**文档守卫（doc guard）**:
约束现行规范文档结构、链接与索引的四份静态守卫（doc-links / doc-domains / doc-index / doc-sections），共享同一套基线协议。
_Owner_: 专题

**基线漂移（baseline drift）**:
守卫实测计数，或基线的 version / command，与入库只读基线不一致；文档守卫遇到即阻断并提示重跑对应的 `--write-*` 重写命令。
_Owner_: 专题

**文档守卫 harness（doc-guard harness）**:
收拢文档守卫基线载入、构建、漂移判定、结果形状与写回入口的共享协议实现，落点为 `scripts/checklist/doc-guard.mjs`；一份守卫一份只读基线 JSON，不合并基线。
_Owner_: 专题
