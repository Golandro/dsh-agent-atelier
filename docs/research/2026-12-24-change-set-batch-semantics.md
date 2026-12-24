# 统一变更集同批多编辑的求值、排序与合并语义（文档 + registry 写面）

日期：2026-12-24。状态：**调研稿（冻结快照）**。本稿服务于 wayfinder map [#177](https://github.com/Golandro/dsh-agent-atelier/issues/177) 的研究票 #187，只回答服务端写面（文档编辑 + registry 编辑的统一 change-set plan → apply）的批次语义；不替代架构裁决，也不决定 #178 / #179 的读面投影 DTO、管理内核 04、集合接缝 05 或客户端 UI 迁移。

事实来源：
- 本仓当前工作树（分支 `refactor/skill-doc-modernization`，HEAD `1e32920`）的 `src/control/`、`src/catalog/`、`src/contract/`、`src/client/`、`src/dsh/host/`、`test/`、`docs/adr/0005-text-surgery-serialization.md`、`docs/control/README.md`。
- 符号定位用 `lsp_symbols` 核对 `planDocumentEdits`、`planDirtyEdits`、`applyRegistryEdit`、`resolveEditFile`、`spliceEdit`、`foldModelGroups`、`withBuiltInAlias`、`modelLandingOf` 的行列；文件原文与行为用 `read` / `grep` 逐条核对。LSP 未覆盖 Markdown / ADR 与测试文本，这部分直接读原文。
- 本专题只涉及本仓自己的写入、合并与文本手术，不涉及宿主 DSH API / 机制事实，因此未查阅 `.vendor/deepseek-harness` 或 `docs/agents/harness-facts.md`。
- 本稿是冻结快照，不随代码更新；票面引用的行号与现状差异见 §2。

## 0. 结论速览

1. **批次模型＝输入顺序上的虚拟状态顺序求值**：先在同一代读取上建立批次局部的虚拟文档与虚拟 registry 层，再按调用方输入顺序逐笔求值；没有显式依赖图、没有自动重排、没有按最终状态统一裁决。
2. **同批依赖编辑允许，但必须把前置笔排在前面**：`addModel` → `setSysPrompt` / `setAvailable` / `addAlias` 可在同一批成功；反过来先 `setSysPrompt` / `addAlias` 会按当时虚拟状态拒绝（`not-found` / 未知目标）。任何一笔被拒绝，整个 change-set 的 **apply 零写入**；`plan` 仍可同时列出已接受编辑的候选文件与全部拒绝（数据化预览）。
3. **registry 与文档分组不同**：文档沿用 `planDirtyEdits` 先例，按 `agentName` 首次出现分组、组内保存输入顺序、每份文档只 compose 一次合并成该文件的一个 entry；registry 编辑**求值时不按文件预先分组**，必须在所有层的全局输入顺序上推进有效合并状态（因为删掉高优先层声明会让后续笔改落到低优先层），只在最后把同一文件的终态文本合并成一次写入。
4. **临时状态**：文档每 agent 一份虚拟 frontmatter / body；registry 每层一份虚拟原始文本 + 解析声明 + 每次成功编辑后按 catalog 同一套层序 / 首层胜出 / built-in 指针与合成条目 / 默认模型对 / 组折叠规则重算的有效合并视图。被拒绝的编辑只回滚自己，后续编辑看到的是「没有这一笔」的状态。
5. **合并与字节保真**：一个被改动的文件在计划中最多一个 `WritePlanEntry`（`content` + `baseText`），同一文件内所有被接受编辑按输入顺序走既有行级手术；注释、未知键、键序、CRLF 与末尾换行保持原字节（ADR-0005 / D14）。最终文本与 `baseText` 相等即净零，不产出 entry、不写盘、不失效缓存；同字段重复编辑后写覆盖前写，不报冲突。
6. **读写规则时机**：可写性 / 只读 / 有效落点 / 重名判定均按「该笔当时的虚拟状态」逐笔裁决；组折叠与最终 availability 只是读面事实，不参与写拒绝、不写回文件。新增模型在尚未落盘时即可被后续笔的校验使用（因为整批先在虚拟状态求值），前提是整批无拒绝且文件写入按文件原子提交。
7. **与逐笔串行的一致性**：无拒绝且同一基准、同一顺序时，最终每个文件的字节应与今天客户端逐笔串行调用一致；实现必须复用同一套合并 / 手术 / 读器逻辑并在每笔成功后重算有效状态。失败语义有意收紧：今天 `registry-writes` 遇到某笔失败会继续并可能部分落盘（`src/client/ui-core/registry-writes.ts:78-83`，`test/registry-writes.test.ts:308-328`），统一 change-set 任一笔规划拒绝即整集不写。
8. **契约缺口必须补**：现状 `WriteRejection` 只有文档拒绝码与单文档下标，registry 失败是单行 `WriteResult` 且不带 `editIndex`（`src/control/types.ts:129-182`）；分组计画还会把文档拒绝下标重排为组内下标（`src/control/core.ts:496-525`）。统一接缝必须把 `editIndex` 固定为原输入下标，并统一拒绝 / 结果词表与 `file ↔ editIndices` 映射；跨文件不做事务，但每个文件必须一次原子写且 apply 前校验基准未被改动。

## 1. 范围与边界

- **本稿覆盖**：同批混合编辑（`DocumentEdit` 与 `RegistryEdit`）在服务端 plan → apply 中的求值模型、状态模拟、排序 / 分组、同文件合并、`editIndex` 与拒绝 / 结果映射、净零 / 冲突 / 只读 / 重名规则、对关系投影事实的消费方式，以及测试样例。
- **本稿不决定**：
  - #178 / #179 读面关系投影 / 提示词继承投影的 DTO、查询与缓存策略；本稿只要求写面消费其共享事实源而不复制规则。
  - 客户端 UI 是否 / 何时把手势改成多笔批次、页面状态与错误展示、群组开关 UI；当前 UI 甚至已经不再发送多笔 `setAvailable`（见 §2）。
  - 管理内核 04 / 集合接缝 05、endpoint 传输形状（REST / RPC 方法名与参数布局）与 README 索引；这些由各自地图与规格决定。
  - 跨文件事务、分布式锁、通用幂等键；本稿明确只保证单文件内一致与文件原子写。
- 当前工作树中并不存在 `change-set-plan` / `change-set-apply` 路由；现状是文档 `plan` / `commit` 与单笔 `registry`（`src/control/endpoint.ts:249-272`）。本稿是它们统一之前的语义输入。

## 2. 票面背景在当前工作树的复核（含差异）

| 票面说法 | 当前工作树证据 | 差异 / 备注 |
| --- | --- | --- |
| `planDocumentEdits`（`src/control/writes.ts:42-128`）按编辑顺序累加，拒绝带原始 `editIndex`，净零不产出 entry | `src/control/writes.ts:42-128` 一致；逐笔循环在 `:48-117`，拒绝在 `:59-61` 带当前循环下标，parse 失败回滚该笔在 `:107-115`，终态与 `baseText` 比较在 `:118-126` | 只对「传入 `planDocumentEdits` 的那个数组」成立；经 `planDirtyEdits` 分组后下标会被重排（下一条） |
| `planDirtyEdits`（`src/control/core.ts:385-422`）按 `agentName` 分组、每组重新 compose 当前磁盘文档后再计划 | 实际位于 `src/control/core.ts:491-528`；分组 `:496-503`，compose 失败只记 `group.firstIndex`（`:506-521`），组内调用 `core.plan(doc, group.edits)`（`:523-525`） | 行号过期；**拒绝的 `editIndex` 实际是组内下标**（`writes.ts:48` 从 0 计），不是原输入下标；compose 失败也只报组首笔。统一接缝必须修正 |
| registry 编辑以单笔调用为原子单位；`applyRegistryEdit`（`src/control/registry-edit.ts:43-75`）一次解析一笔、读文件、校验、实施；成功后 `invalidate()` | 一致；`resolveEditFile` 在 `:112-175`，`spliceEdit` 在 `:242-338`；`atomicWriteFile` 后仅成功时 `aliasRegistry.invalidate()`（`:72-73`） | 单笔 registry 写入前没有重新核对磁盘基准（`:49-54` 读后直接在 `:72` 写），与文档 `commitEntry` 的冲突检查不同；见 §3.2 |
| `resolveEditFile` 用当前别名注册表判 `addAlias` 目标存在、条目名合法、层可用与只读 / 内置 / 合成限制 | 一致：`addAlias` 目标存在 `:122-134`，`addModel` 的 provider/model 非空 `:135-144`，名字保留 / 字符集 `:118-121` 与 `:201-217`，层可用 `:145-154`，既有条目有效落点与只读 `:156-174` | 补充：仅 `addAlias` 校验目标模型存在；`remapAlias` 不校验新目标（`:156-174` 只查现有 alias 与只读）；`addModel` / `addAlias` 的重名检查只在目标层内（`spliceEdit` `:308-315`、`:317-334`），跨层同名允许覆盖 |
| 客户端 `model-detail.ts:190-240` 的 `groupTogglePlanOf` 产出多笔 `setAvailable` | 当前 `src/client/chunks/registry/model-detail.ts:190-240` 是 `addModelCheckOf` / `buildAddModelEdit`；全仓没有 `groupTogglePlanOf` 实现（仅 `test/registry-model.test.ts:212` 把它列入禁止局部重算的正则）；`model-detail.tsx:228-239` 注明客户端不再拼整组开关的多笔 `setAvailable`，组级意图 / 服务端展开归 #177 / #193 | **样本已过期**：`git log -S groupTogglePlanOf` 指向 `12ffee0`（#196 模型关系列表迁移到服务端投影 DTO）。当前 UI 的写调用全部只传单元素数组（`model-links.tsx:812-837`、`prompts.tsx:344-352`）；多笔能力只存在于 `registry-writes.ts` 循环与 `registry-writes` 测试 |
| 客户端 `model-links.tsx:728-785` 新增模型 / 删除 / 开关；`prompts.tsx:344-352` `setSysPrompt`；`registry-writes.ts:68-92` 逐个发 `/registry` | `prompts.tsx:344-352` 一致；`model-links.tsx` 对应写函数在 `:790-837`（`728-785` 现在是关系投影查询与选中态代码）；`registry-writes.ts:63-133` 一致，`run` 串行循环在 `:78-83`，失败后继续、任一笔成功才回读一次 `:85-87` 与 `:115-133` | 行为一致，仅行号漂移；当前 writer 的批量失败是**部分成功**（`test/registry-writes.test.ts:308-328`），与推荐的新整集语义不同，迁移时需明确替换 |
| `src/catalog/alias-registry.ts:123-176,459-475` | 实际加载 / 合并在 `:126-178`，组折叠 `foldModelGroups` 在 `:461-477`；层路径表 `:85-96`；built-in 别名与合成条目在 `:220-239` | 行号漂移 2-3 行；语义一致 |
| 统一 change-set `change-set-plan` / `change-set-apply` 将把混合编辑放进一个请求 | 当前树中不存在这两个操作；文档为 `plan(edits)` / `commit(edits)`（`src/control/endpoint.ts:249-264`），registry 为单笔 `registry(edit)`（`:266-272`） | 本稿是前向设计输入；也意味着没有既有实现可约束新的批次 DTO |

## 3. 现状事实

### 3.1 文档编辑路径

- `planDirtyEdits`（`src/control/core.ts:491-528`）先把 `DocumentEdit[]` 按 `agentName` 聚成组（Map 插入顺序＝首次出现顺序），组内保持输入相对顺序（`:496-503`）；对每个组调用 `core.compose(agentName, options)` 读当前磁盘文档一次，再 `core.plan(doc, group.edits)`（`:506-525`）。未知 agent / 读不到文档时只对组首笔产生一条 `unknown-agent` 拒绝（`:506-521`），不下发到组内其余笔。
- `planDocumentEdits(doc, edits)` 是纯函数（`src/control/writes.ts:42-128`）：从 `doc.frontmatterText` / `doc.bodyText` 开始，按编辑顺序累积；每笔先校验 `agentName`（`:62-70`），`setBlockText` 改对应块（frontmatter 强制以换行结束 `:84-86`），`setFrontmatterField` 经 `applyFrontmatterField`（`:91-106`）；每次修改后用 `assembleAgentDocument` 重组并重新解析 frontmatter，解析失败则只回滚该笔到上一虚拟文本并记 `unparseable-frontmatter`（`:107-115`）；有效的 no-op 也会置 `dirty`（`:116`），但最终只有 `content !== doc.baseText` 才产出一个 `WritePlanEntry`（`:118-126`），`blockIds` 由前后文本差异反推（`:121-123`）。
- 端点 `plan` 直接返回 `WritePlan`（entries + rejections 都是数据，`src/control/endpoint.ts:249-254`）；`commit` 先 `planDirtyEdits`，只要 `plan.rejections.length > 0` 就返回 `plan-rejected` 且不调用 commit（`:256-260`），成功后才 `tokens.bump()`（`:261-262`）。
- `commitPlan` 顺序遍历 entry（`src/control/writes.ts:134-140`），每个文件独立 `commitEntry`：重新解析防御性校验（`:144-148`）、读盘缺失返回 `not-found`（`:149-160`）、盘面既不是 `baseText` 也不是最终 `content` 时返回 `conflict`（`:161-170`）、否则 `atomicWriteFile` 用同目录临时文件 `writeNewFile` → `renameFile` → 写后重读核字节（`:177-203`）。某个文件冲突或 IO 失败不会阻止后续 entry 的尝试，也没有跨文件回滚。
- 控制核心的 `commit(plan)` 只做 `commitPlan`（`src/control/core.ts:284-286`）；`core.plan` 是纯的 `planDocumentEdits`（`:280-282`）。

### 3.2 registry 编辑路径

- 当前只有单笔入口 `applyRegistryEdit(edit, context)`（`src/control/registry-edit.ts:43-75`）与核心包装（`src/control/core.ts:288-301`，携带解析后的 cwd scope 给 `resolveProjectRoot`）。
- 目标文件解析在 `resolveEditFile`（`src/control/registry-edit.ts:112-175`）：`addAlias` / `addModel` 先校验名字（保留名 `dsh-default` 与 `KEY_NAME_RE`，`:118-121`、`:201-217`），`addAlias` 还要求非空 target 且当前有效模型快照里有该名字（`:122-134`），`addModel` 要求 provider/model 非空（`:135-144`）；然后从 `aliasRegistryLayers(projectRoot, dshHome)` 找 named source（`:145-154`）。其余五种编辑通过 `aliasRegistry.getAlias` / `getModel` 查当前有效合并条目的来源与路径，再用 `modelLandingOf` 判只读（`:156-174`；共享谓词在 `src/control/model-entry.ts:52-61`，`built-in`（含合成的 `dsh-default`）或缺少 path 即只读）。
- 写入阶段：读目标层原文（缺失按 `''`，`registry-edit.ts:49-54`），先用 `readRegistryLayer` 校验原层，坏层整层拒绝 `invalid-content`（`:57-60`）；转成可编辑行或保留末尾换行后缀（`:62`、`:456-467`），调用 `spliceEdit`（`:63`、`:242-338`），失败映射 `invalid-edit`（`:64-66`）；对手术结果再次 `readRegistryLayer` 校验（`:68-71`），通过后 `atomicWriteFile`（`:72`），成功才 `context.aliasRegistry.invalidate()`（`:73`）。**单笔写入没有在写前复核盘面是否仍是读到的文本**。
- `spliceEdit` 的七种手术都只改动目标行 / 块：`setAvailable` 在目标模型块里替换或插入 `available` 行（`:244-249`）；`setSysPrompt` 空值删行、非空替换或插入（`:251-263`）；`remapAlias` 整块替换为单行 flow 序列（`:265-283`）；`deleteAlias` / `deleteModel` 删整块（`:284-307`）；`addAlias` / `addModel` 用传进来 `before`（当前文件解析结果）做**文件内**重名检查后追加（`:308-334`）。注意 `before` 是本次调用重新读该文件解析出来的；多笔同批时如果沿用初始 `before`，第二笔的重复检查会失真。
- 客户端 `createRegistryWriter`（`src/client/ui-core/registry-writes.ts:63-93`）把一批 `RegistryEdit` 逐笔 `await applyRegistryEdit`（`:78-80`、`:96-112`），任何一笔失败后继续后续笔（`:78-83`）；每笔成功由服务端自身 `invalidate`，客户端只在至少一笔成功后回读一次快照（`:85-87`、`:115-133`）。测试钉住「串行发送、失败后继续、聚合逐笔行、部分成功状态 `partial`」（`test/registry-writes.test.ts:308-328`）。当前 UI 所有调用都只传一笔（`model-links.tsx:812-837`、`prompts.tsx:344-352`）。

### 3.3 registry 合并、组折叠与关系投影

- 层表与优先级由 contract 单一来源 `ALIAS_REGISTRY_LAYER_SOURCES`（`project-dsh`, `user-dsh`；`src/contract/registry-layers.ts:15-24`）与 `aliasRegistryLayers` 派生（`src/catalog/alias-registry.ts:85-96`）；无项目根时不产生 `project-dsh` 层。
- 别名注册表加载（`src/catalog/alias-registry.ts:126-178`）：按层序读取每层原文，缺失层为空层；`readRegistryLayer` 解析（`src/catalog/registry-file.ts:152-205`）；坏层整层丢弃并记录 diagnostics（`alias-registry.ts:142-161`）；`models` / `aliases` 按「首个声明该名字的层胜出」合并（`:166-175`），保留层内文件顺序；最后追加 built-in 指针 `dsh-default`，并在默认模型对没有匹配声明时合成一个 `dsh-default` 模型条目（`withBuiltInAlias`，`:220-239`），再执行 `foldModelGroups`（`:461-477`）：同 `modelGroup`（缺省为 `modelName`，`modelGroupOf` 为单一规则 `src/catalog/alias-registry.ts:247-249`）任一成员 `available: false` 会让整组读作 `available: false`，但列表不删除条目。`getModel` / `getAlias` 读的就是这个已合并、已折叠的 memoized snapshot（`:191-208`）。
- 关系投影共享纯核心 `src/control/registry-relation.ts`：从同代 `agents` / `aliasSnapshot` / `registryLayers` / `aliasDiagnostics` 建索引（`:120-181`），`modelGroupStateOf` 归因声明禁用 / 组折叠（`:209-222`），`buildGroups` 产出组事实、成员声明值、生效值与触发者（`:252-288`），`layerFactsOf` 产出层可用性与诊断（`:315-329`）。`registryView` / `promptLineage` 经同一投影核心消费，prompt 写落点也复用 `modelLandingOf`（`src/control/prompt-lineage.ts:193,219`）。
- 现状的写面校验只碰「存在 / 有效落点 / 只读 / 目标层解析」，不读取折叠后的 availability 作门禁；组折叠值是读时派生，不会写回 YAML。

### 3.4 文本保真与原子写

- ADR-0005 定死：原始文本是唯一真相源；读与写共用 `src/yaml/` 的标量 / 行规则；frontmatter 字段编辑与 registry 编辑都是行级手术（`docs/adr/0005-text-surgery-serialization.md:1-15`）；`planDocumentEdits` 只拼装受影响的块（`src/control/compose.ts:62-76`），registry 每笔只替换目标行 / 块（`registry-edit.ts:242-338`），因此注释、未知键、键序、CRLF、末尾换行后缀都按原字节保留。
- `toEditableLines` / `fromEditableLines`（`registry-edit.ts:456-467`）保留原文件是否以换行结尾；`ensureSection`（`:369-383`）在新增条目时会把 `models: {}` / `aliases: {}` 规范化成无内联空映射的 `models:` / `aliases:`，这会使「先 add 再 delete」未必逐字节等于初始文本（若初始是 `{}` 形式）；这是现有手术的规范化行为，不是多笔合并新引入的差异。
- 原子写只在 `atomicWriteFile`（`src/control/writes.ts:182-203`）：同目录 `writeNewFile`（`wx`、`0600`）→ `renameFile` → 写后重新读文件比对内容；失败清理临时文件。registry 与文档共用它。
- 文档 `WritePlanEntry` 携带 `baseText` 给提交期冲突判断（`writes.ts:161-170`）；registry 单笔没有对应基准校验（见 §3.2）。

## 4. 逐问题回答（推荐、理由与被否决选项）

### 4.1 同批依赖编辑：允许、拒绝，还是要求客户端拆批？

**推荐：允许同批依赖编辑，条件是调用方按依赖顺序放置（前置事实先执行）；统一 change-set 按输入顺序在虚拟状态上逐笔求值，任一笔拒绝则整批 apply 不写。**

理由：
1. **与既有文档先例一致**：`planDocumentEdits` 本来就在同一个文档上按输入顺序逐笔累积，后笔能看到前笔的虚拟结果；`planDirtyEdits` 只负责分组不改变组内顺序（`writes.ts:42-128`、`core.ts:496-525`）。
2. **与当前客户端串行语义同构**：今天客户端每笔 `applyRegistryEdit` 成功就 `invalidate()`，下一笔重新读盘，所以 `addModel` 后接 `setSysPrompt` / `addAlias` 的逐笔串行调用能成功。批次若退回「全部按批次开始快照判」就会破坏这类流程，逼客户端拆批并重新引入中间失败状态。
3. **语义最少撒谎且可测**：只有一个顺序，没有隐式拓扑排序；对任意输入可用一台虚拟状态机做 oracle，逐笔断言拒绝与最终每文件字节；与「逐笔成功调用」的字节结果可直接对拍。
4. **满足自然的一次请求编辑**：新增模型同时带提示词 / 初始可用性 / 别名可在一次 plan → apply 中表达，避免客户端先加模型、等回读、再发第二笔的竞态窗口。

被否决的替代方案：
- **拒绝一切依赖编辑 / 强制客户端拆批**：语义保守但把原子性和一致性退还给客户端；且同文件多笔编辑本来就需要虚拟合并，省不掉状态，只省了对虚拟合并规则的显式定义。
- **批次开始快照统一校验（所有编辑都对初始状态判）**：最简单但会拒绝 `addModel` → `setSysPrompt` / `setAvailable` / `addAlias`，与文档顺序先例和客户端串行结果不一致；若客户端拆批，又失去批次原子提交的意义。
- **显式依赖 DAG + 自动拓扑排序**：强加不存在的调用复杂度；多个可执行顺序会产生字节差异（例如同文件两笔手术顺序），必须再定义 tie-break；文档路径没有先例。v1 不建议引入。
- **并行 / 可交换合并 + 冲突拒绝**：与现有「后写覆盖」「行级手术按输入顺序」不一致；检测语义冲突（如同一字段两次设置）反而会拒绝今天能成功的编辑。

### 4.2 若允许顺序累积，服务端需要维护什么临时状态？如何保证与逐笔调用最终一致？

**推荐：维护「同一代基准上的虚拟文件文本 + 域级虚拟视图」，每成功一笔只更新虚拟状态、不写盘、不失效真实注册表；全部求值通过后按文件合并成一次原子写。**

需要模拟的状态（最小集）：
1. **文档侧（复用现有逻辑）**：每个出现过的 `agentName` 一份 `ComposedAgentDocument` 虚拟副本（当前 `frontmatterText` / `bodyText` / framing 不变）；每笔文档编辑用 `planDocumentEdits` 内同一套字段编译 / 解析回滚逻辑推进。compose 一次取批次基准（`baseText` 保留用于提交冲突检查）。
2. **registry 层文件侧**：对 scope 内每个层 source（`project-dsh` 若存在、`user-dsh`）保存 `{ text, parsed }`：初始文本从磁盘读一次（缺失＝`''`），初始解析用 `readRegistryLayer`；每次接受一笔修改时，在该层当前虚拟文本上做 `spliceEdit`，再用 `readRegistryLayer` 验证结果并把新文本 / 新解析声明写回虚拟层。坏层维持现状：不参与合并，且以它为目标的 add 编辑会被 `invalid-content` 拒绝。
3. **registry 有效合并视图**：每次虚拟层文本或解析变化后，用与 catalog 完全相同的规则重算：按 `ALIAS_REGISTRY_LAYER_SOURCES` 层序、首个声明胜出、built-in `dsh-default` 指针与默认对合成、`foldModelGroups`；默认模型对在一次批次计划开始取一次快照（同一代输入），不在每笔重读宿主配置。后续笔的「条目是否存在 / 有效声明在哪层 / 是否只读 / `addAlias` 目标模型是否存在」都查这个虚拟有效视图。
4. **每笔的拒绝回滚**：解析 / 手术 / 校验失败时不提交该笔的虚拟文本变化，也不把该笔写入虚拟有效视图；后续笔基于「上一次成功状态」继续求值。这样 `plan` 一次能返回全部拒绝，且任何拒绝都会让 apply 整集不写。

实现要点（避免第二套规则）：当前 `alias-registry.ts` 的合并 / built-in / 折叠在闭包 `load` 内（`src/catalog/alias-registry.ts:126-178`、`:220-239`、`:461-477`），公共 `AliasRegistry` 只返回 memoized 结果。推荐在 catalog 侧提供可注入虚拟层文本的同源加载入口，或抽出纯的「声明层 → 合并快照」函数供服务与批次计划共用；control 不得在 `registry-edit.ts` 里复制层序、默认对、built-in 合成或折叠逻辑。

与逐笔串行的一致性条件：
- 批次基准与串行起点磁盘状态相同（同一代读取；apply 前还要做基准校验防外部改动，见 §5 R7）；
- 输入顺序与串行调用顺序相同；
- 单笔验证与手术复用同一函数（`resolveEditFile` 依赖的校验、`spliceEdit`、`readRegistryLayer`、`modelLandingOf`、catalog 合并）；
- 每笔成功后重算有效合并视图，而不是只算一次（删除高优先层声明后后续笔改落到低优先层，见 §6 例子）。
- 文档侧同一 agent 多笔的顺序本来已由 `planDocumentEdits` 保证。

有意不同的两处（必须写进契约）：
1. **规划拒绝的原子性**：逐笔串行客户端在某一笔失败后会继续后续调用，并可能留下前面成功写入的部分（`registry-writes.ts:78-83`、`test/registry-writes.test.ts:308-328`）；统一批次任何一笔被拒 → apply 零写入。
2. **净零写入**：文档 plan 已跳过终态等于 `baseText` 的 entry（`writes.ts:118-126`），而单笔 `applyRegistryEdit` 对同值修改仍无条件 `atomicWriteFile`（`registry-edit.ts:72`，没有内容比较）。统一批次推荐统一采用「终态等于 baseText 不写盘」，因此 final bytes 与串行一致，但 mtime / 失效令牌副作用在纯 no-op 上更省。若规格要求保留单笔同值也写一次旧行为，需要显式记录这个例外。

### 4.3 同文件多笔编辑如何合并、保序与保字节？`editIndex` 与拒绝如何映射？

**推荐：求值时保序，落盘时按文件合并；每个文件一个 `WritePlanEntry` 与一次原子写；所有拒绝 / 结果都映射回原输入下标。**

- **合并粒度**：文档文件与 registry 层文件都按绝对路径聚合。一个文件无论被多少笔编辑命中，计划里最多一个 entry：`baseText` 是计划开始时的盘面文本，`content` 是按输入顺序执行所有被接受编辑后的唯一终态文本。每条 entry 应携带贡献它的原输入 `editIndex` 列表（文档 entry 另保留既有 `blockIds` 语义），供 apply 报告与 UI 对齐。
- **保序**：同一文件内的手术顺序即原输入顺序；文档按 `agentName` 分组后组内仍是原输入相对顺序；registry 不能先按文件预分组再各自求值，因为跨层操作会改变后续笔的落点（§6 例 5 / 例 8）。
- **字节保真**：每一笔仍走原 `spliceEdit` / `applyFrontmatterField` 行级手术，在上一笔的虚拟文本上继续；因此除目标行 / 块外字节不动，`toEditableLines` 的换行后缀、CRLF、注释、未知键全部保留。不得「解析成对象再重序列化整个文件」。
- **净零**：终态 `content === baseText` 时省略 entry（不写、不失效、不推进读令牌）。注意 `ensureSection` 对 `models: {}` / `aliases: {}` 的规范化可能让先 add 再 delete 得到与原文不同的字节；此时按终态不等即正常产出 entry，不特殊处理。
- **重复 / 冲突**：同字段（如两次 `setAvailable`、两次 `setSysPrompt`）按顺序后写覆盖前写，不视为冲突；`addAlias` / `addModel` 若在**同一目标层**已有同名（含本批前面刚加入的虚拟声明）则拒绝 `invalid-edit`（`aliasAlreadyExists` / `modelAlreadyExists`）；跨层同名允许，遵循现有「首层胜出」的覆盖语义；`addModel` 与 `addAlias` 同批不同 kind 互不冲突。
- **`editIndex` 映射（推荐规则）**：`editIndex` 永远是该笔在调用方本次输入数组（混合编辑打平后）的 0 基下标，不因按 agent / 文件分组而改变。拒绝按 `editIndex` 升序（或计划扫描顺序，等同于原输入顺序）返回；每笔拒绝保留其原域诊断键 / 参数；文件 entry 保留贡献的 `editIndex` 列表。
- **现状缺陷必须顺带修**：`planDirtyEdits` 把每组的 edits 交给 `planDocumentEdits` 后直接合并 rejections（`src/control/core.ts:523-525`），所以拒绝的 `editIndex` 是组内下标（`writes.ts:48` 从 0 计）；同批混合多个 agent 时会与输入下标错位。compose 失败也只报组首 `firstIndex`（`core.ts:506-521`）。统一接缝应把分组结果映射回原下标，并对未知 agent 文档的每一笔都输出原 `editIndex` 的拒绝（若规格决定组级单条拒绝，也必须保留原输入定位，二者择一并测试钉住）。
- **契约词表缺口**：`WriteRejection`（`src/control/types.ts:137-144`）带 `editIndex` / `code` / `DiagnosticWire`，但 `WriteRejectionCode`（`:129-135`）只有文档侧拒绝码；registry 失败当前走 `WriteResult` / `WriteFailureCode`（`:153-182`）且 `WriteResult` 没有 `editIndex`，客户端 `registry-writes` 只能把一份单行报告配给单笔下标（`:139-192`）。统一 change-set 必须设计统一的 plan / apply 响应：至少包含「每文件写入结果」与「每编辑结果 / 拒绝」两层映射，或把拒绝与文件结果明确分型，不能丢掉原 `editIndex`、`messageKey` / `params`、`file` 与失败码。

### 4.4 组折叠 / 可用性等事实由关系投影（#178）提供时，批次计划如何消费而不重算第二套规则？

**推荐：写计划不做折叠 / 可用性判定；只消费共享纯事实（存在性、有效声明层、`modelLandingOf` 只读、层合并）做写决策。若预览需要展示最终 availability / 组事实，把虚拟同代输入交给共享的关系投影核心计算，不在写面复制折叠实现。**

- **写面不拿 availability 当门禁**：`setAvailable` / `setSysPrompt` 只关心「有效声明存在且可写落盘」，完全不依赖该条目是否被组折叠禁用；即使某成员因同组另一成员 `available: false` 而被读面折叠为不可用，写面仍照常把该字段写进其声明层，最终读面投影再决定组状态。可用性不是只读原因，内置 / 合成与缺 path 才是（`modelLandingOf`，`src/control/model-entry.ts:52-61`）。
- **虚拟有效视图必须复用唯一合并规则**：写面解析落点需要「当前有效 merge 视图」，这份视图应由 catalog 的同源合并函数从虚拟层文本生成（含层序、首层胜出、built-in 合成与折叠规则）。禁止在 control 里另写 `modelGroupOf` 默认值、组折叠或层优先级。当前 `modelGroupOf` 已由 catalog 导出为单源（`src/catalog/alias-registry.ts:247-249`），`foldModelGroups`（`:461-477`）与 `registry-relation.ts` 的组事实是读面事实源。
- **预览如何消费 #178**：如果 `plan` 或客户端需要展示「应用后哪些组可用 / 成员折叠状态」，应以同一份虚拟层声明 + 虚拟合并快照 +（只读）当前 agents 构成同代输入，调用共享的纯关系投影核心（`createRegistryRelationContext` / 组事实 helpers，`src/control/registry-relation.ts:120-288`；或 #178 规格确定的公共投影入口），不新增一套写面规则。写计划本身仍以「文件、字节、拒绝、原 editIndex」为主，不应把派生可用性写回 YAML 或混进写决策。
- **不做隐式组展开**：当前 `RegistryEdit` 联合只有显式逐条目编辑（`src/control/types.ts:184-269`），没有「切换整组」kind；批次写面只接受显式编辑，不把一条组意图悄悄展开成多条 `setAvailable`。若地图后续（#177 / #193 / #178 协调）决定服务端提供组级意图，必须作为显式契约 / 独立规则层在规格中定义并复用关系投影，而不是在批次 planner 里加第二套组逻辑。

### 4.5 可写性 / 只读 / 组折叠 / 可用性是逐笔还是逐最终状态？新增模型、内置 / 合成、无项目层如何表现？

**推荐：一律逐笔、按该笔发生时的虚拟状态判断；不是按批次开始快照，也不是按批次最终状态。**

- 依次求值意味着：`addModel` 后的 `setSysPrompt` / `setAvailable` / `addAlias` 能看到该虚拟条目及其层路径，正常通过；`setSysPrompt` 在第一笔 `addModel` 之前则拒绝 `not-found`（或 `addAlias` 拒绝 `aliasTargetUnknown`）。
- 删除会让低层声明重新成为有效声明：先 `deleteModel` 高优先层声明，后一笔 `setAvailable` / `setSysPrompt` 会按此时虚拟合并结果落到低优先层；若没有低层回退则后一笔拒绝 `not-found`。反过来先 `setAvailable` 再 `deleteModel` 会先写高优先层再删除它，最终低层不变——顺序就是语义，必须保留输入顺序。
- `addModel` / `addAlias` 跨层同名按目标层重复检查：若高优先层已有同名，向低优先层 `addModel` 仍可成功写入（被覆盖、有效视图不变）；随后 `setSysPrompt(同名)` 会落到高优先层的有效声明，而不是刚新增的低层声明。
- **内置 / 合成 / 无项目层**：虚拟合并视图仍包含 `dsh-default` 指针与其可能合成的模型；对其执行 `setSysPrompt` / `setAvailable` / `deleteModel` / `deleteAlias` 仍是 `read-only`（`modelLandingOf`）；`addModel` / `addAlias` 使用 `dsh-default` 名称仍被名字校验拒绝（保留名）。若删除唯一匹配默认模型对的用户模型，重算虚拟合并时可能重新合成 `dsh-default`，后续针对它的写也会 `read-only`——与逐笔串行（每次成功后 reload）一致。无项目根时 `aliasRegistryLayers` 不提供 `project-dsh`，对 `project-dsh` 的 `addModel` / `addAlias` 仍是 `layerUnavailable`；前面或后面的批次编辑都不能凭空创建该层，scope 是请求级固定。
- **新增模型尚未落盘就能被后续笔校验**只发生在计划 / apply 的虚拟状态里；只要整批有任何拒绝，apply 不写任何文件，因此磁盘上不会出现「模型已建但依赖它的提示词 / 别名未写」的中间态；同文件多笔编辑永远一次原子写。跨文件依赖在写期 IO 失败时仍可能部分落盘（见 §5 R7 与 §8）。
- 文档侧今天没有「只读 / 可用性」判断，只有 `unknown-agent`、块限制、字段值合法性、frontmatter 可解析性，均按该笔虚拟文本判断；本稿不改文档校验词表。

### 4.6 与文档分组 / 排序先例的一致性、混合批次排序与显式依赖

**推荐：族内各自保输入顺序；文档按 agent 分组、registry 按全局输入顺序求值；族间无需互相排序（当前规则下互不影响），但统一输出按确定规则排序。v1 不引入显式依赖字段。**

- **文档先例**：`planDirtyEdits` 的 Map 首次出现顺序 + 组内输入顺序（`core.ts:496-503`）就是文档侧唯一分组 / 排序先例；统一 change-set 沿用，仅把拒绝下标映射回原输入，并让每个文档文件最多一个 entry。
- **registry 先例**：现状单笔串行等价于全局输入顺序逐笔推进；统一批次若先按文件分组求值会改变「删除暴露低层 / 新增被覆盖层」等结果，因此求值必须是全局顺序，文件分组只作为最后合并与写入单位。
- **混合批次**：当前文档校验只读文档文本，registry 校验只读 registry 层与模型快照，彼此不引用（`writes.ts:42-128` vs `registry-edit.ts:43-175`）；因此同一请求里的文档编辑与 registry 编辑可以分区求值而结果不变。它们共享同一个请求级 `cwd`（`normalizeEndpointCwd` / `resolveScope`；`endpoint.ts:256-272`、`core.ts:188-200`），每个编辑不能携带自己的 workspace。为了输出确定性，所有文件 entry 按触及它的最小原 `editIndex`（首次出现）升序，拒绝按原 `editIndex` 升序；跨族交错只改变这两个输出序号，不改变各域内结果。
- **显式依赖**：不建议在 v1 批次里加入依赖字段或自动重排。输入顺序就是唯一依赖顺序；客户端 / 上层若需要先加模型再设提示词 / 别名，按业务顺序构造数组即可；若需要独立失败语义，就拆成多个 change-set 批次（或继续单笔调用）。

## 5. 推荐契约与规则（规范级）

- **R1（批次与 scope）**：一个 change-set 是同一次请求内的有序编辑序列（文档与 registry 编辑可混合），共享单个经软边界归一化的 `cwd`；`editIndex` 是该序列的原 0 基下标，任何分组 / 合并都不得改写它。
- **R2（求值顺序）**：按输入顺序在批次局部虚拟状态上逐笔求值；前置编辑先执行。先 `addModel` 后 `setSysPrompt` / `setAvailable` / `addAlias` 允许；逆序按当时状态拒绝。不接受隐式重排或按最终状态统一裁决。
- **R3（分组）**：文档编辑按 `agentName` 首次出现分组、组内保序，每个文档文件一次 compose + 一次虚拟累积；registry 编辑必须在所有层上按全局输入顺序推进有效合并状态，只在输出阶段按目标文件合并。
- **R4（虚拟状态）**：文档为每 agent 的虚拟 raw 文本；registry 为每层虚拟 raw 文本 + 解析声明 + 由 catalog 同源合并 / built-in 合成 / 默认对 / 组折叠生成的有效视图。默认对在计划开始时取一次；每成功一笔更新对应虚拟层并重算有效视图；拒绝笔只回滚自身，后续笔继续在无该笔状态上求值。
- **R5（拒绝与 apply 原子性）**：`plan` 以数据返回候选文件 entries 与全部拒绝（拒绝按原 `editIndex` 升序）；只要存在任一拒绝，`apply` 拒绝整个 change-set，**零文件写入、不失效缓存、不推进读令牌**。只有零拒绝的计划才可 apply。
- **R6（合并与净零）**：同一文件所有被接受编辑合并为一个终态 `content`，每笔仍走既有文本手术；注释 / 未知键 / 键序 / CRLF / 末尾换行保留。终态等于 `baseText` 时不产出 entry、不写盘。同字段重复后写覆盖前写；同层重名 add 拒绝，跨层同名允许；每文件 entry 记录贡献的原 `editIndex` 列表。
- **R7（apply 提交与冲突）**：每个改动文件经既有 `atomicWriteFile` 一次原子写；不承诺跨文件事务。推荐先在写任何文件前对全部目标文件做 `baseText` 预检（盘面既非 `baseText` 也非终态 `content` 即冲突）：任一冲突则整次 apply 零写入并返回 `conflict` 报告；预检通过后写期 IO 失败按文件报告，已写文件不回滚。若规格决定沿用现有 `commitPlan` 逐文件继续策略，也必须明确记录「预检失败可能已写前面文件」的差异。
- **R8（缓存与令牌）**：支持批次写入的注册表 cache 在任意 registry 文件成功写入后、返回前失效（`aliasRegistry.invalidate()`）；文档文件沿现有提交后读路径。只有至少一个文件实际写入时才触发既有失效 / 读令牌推进；拒绝、净零、仅失败均不推进（与 `endpoint.ts:260-271` 及 `registry-edit.ts:72-73` 形状一致）。
- **R9（关系事实消费）**：写决策不使用折叠 availability；只读 / 落点 / 存在性走共享 `modelLandingOf` 与 catalog 合并视图。任何需要组 / 可用性事实的预览或结果消费 #178 共享投影核心，不复制 `foldModelGroups`、组归属或层序；不提供隐式组展开。
- **R10（响应映射）**：统一 plan / apply DTO 必须能表达原 `editIndex` 的拒绝（含消息键与参数）、每文件写入结果、文件与编辑的对应关系、净零 / unchanged 结果；并保留文档与 registry 两类失败码的既有 HTTP / RPC 状态映射。文档分组与 compose 失败必须映射回原输入下标。

## 6. 典型组合预期结果与拒绝规则

以下假设 `cwd` 指向项目根，`project-dsh`（P）与 `user-dsh`（U）层可用，默认模型对存在但无特殊影响；示例只描述写面，最终读面 findings / availability 由共享投影计算。

| 组合（按输入顺序） | 预期计划 / 拒绝 | 落盘与说明 |
| --- | --- | --- |
| `addModel(sonnet, ..., sysPrompt: 'Be terse.')` → `setSysPrompt(sonnet,'Be brief.')` → `setAvailable(sonnet,false)` → `addAlias(fast, sonnet, P)` | 全部接受；P 一个 entry，`editIndex` 列表 `[0,1,2,3]`；无拒绝 | P 一次原子写：新增 sonnet（provider/model 按 addModel，sysPrompt 最终 `'Be brief.'`，保留 `available: false` 行），aliases 追加 `fast: [sonnet]`；与四次串行成功后的字节一致 |
| `addAlias(fast, sonnet, P)` → `addModel(sonnet, ...)` | 第 0 笔拒绝 `invalid-edit`（`aliasTargetUnknown`，虚拟模型集无 sonnet）；第 1 笔接受 | plan 返回「拒绝 + 新增模型候选 entry」；apply 因有拒绝零写入。调用方需调整顺序或拆批 |
| `addModel(sonnet, ...)` → `deleteModel(sonnet)`（同层，初始无 sonnet） | 两笔均接受；终态文本等于 `baseText`（除非触发了 `models: {}` 规范化） | 不产出 entry、不写盘、不失效缓存；若初始 `models: {}` 被 `ensureSection` 规范化，则终态 `models:` 与原文不同，按普通变更写一次（与串行结果一致） |
| `deleteModel(kimi)` → `setAvailable(kimi, true)`，仅 P 声明 kimi | 第 0 笔接受；第 1 笔拒绝 `not-found` | apply 零写入（即使第 0 笔在计划中已接受）；不写 P |
| `deleteModel(kimi)` → `setAvailable(kimi, true)`，P 与 U 都声明 kimi | 两笔均接受：第 0 笔删 P 声明，虚拟有效视图回退到 U；第 1 笔落 U | P 少 kimi 条目，U 更新 `available: true`；两个文件各自一次原子写（跨文件无事务）。若反序：第 1 笔先改 P 的 kimi，第 0 笔再删 P，最终 U 不变 |
| `setAvailable(gpt5, false)` → `setAvailable(gpt5, true)`，初始无 available 行 | 两笔接受；后写覆盖；P 终态多出 `available: true` 行 | 不是冲突；后写值决定字节；若初始已有 `available: true`，则终态等于 baseText → 净零不写 |
| 同层 `addAlias(fast, gpt5, P)` 两次 | 第 0 笔接受；第 1 笔拒绝 `invalid-edit`（`aliasAlreadyExists`，虚拟层已声明） | plan 有拒绝 → apply 零写入；不能把第二次当作幂等覆盖 |
| `addAlias(fast, gpt5, U)` 时 P 已声明 fast；随后 `remapAlias(fast, kimi)` | 两笔均接受；第 0 笔写入 U（只在 U 内重名检查）；`remapAlias` 查有效别名仍指向 P 的 fast，因此落 P | U 增加被覆盖的 fast，P 的 fast 被重映射；后续 `addAlias(fast, ..., P)` 仍会按 P 内已有 fast 拒绝 |
| P 已有 gpt5；`addModel(gpt5, provider/model, U)` → `setSysPrompt(gpt5, 'x')` | 第 0 笔接受（U 内无同名）；第 1 笔按有效视图落 P（P 的 gpt5 才是 winner） | U 新增被覆盖声明；P 的 gpt5 增加 sysPrompt；不会改 U 的新声明 |
| `deleteAlias(smart)` → `addAlias(smart, kimi, P)`（初始 P 有 smart） | 两笔均接受；删除后再追加 | 终态 smart 出现在 aliases 段末尾（可能与原位置不同）；与逐笔串行字节一致 |
| `remapAlias(smart, sonnet)` 后 `deleteModel(sonnet)`（或直接 `remapAlias(smart, ghost)`） | 两笔 / 该笔按现状均无「目标模型必须存在」校验，接受 | 终态产生指向缺失模型的 alias（读面会出现 `unknown-model-target` 类 finding）；这是当前单笔规则，批次不得私自加严之外还需规格决定是否另行修规则（见 §8） |
| 组 g 有成员 a、b；`setAvailable(a, true)` → `setAvailable(b, false)`（或相反） | 两笔均按各自有效声明接受；规划不读取 / 拒绝折叠 availability | 写面只改对应 `available` 行；最终组可用性由共享投影按最后声明计算，不落盘组状态 |
| 对内置 `dsh-default` 或合成 `dsh-default` 执行 `setSysPrompt` / `setAvailable` / `deleteModel` / `deleteAlias` | 该笔拒绝 `read-only`（`modelLandingOf`）；不会因为同批其他编辑而变成可写 | 保留名 / 合成条目不被用户编辑改变；即使删除匹配默认对的用户模型使虚拟视图重新合成 `dsh-default`，后续对它写仍是 `read-only` |
| 无项目根（`cwd: null`）时 `addModel(..., source: 'project-dsh')` 或 `addAlias(..., source: 'project-dsh')` | 该笔拒绝 `invalid-edit`（`layerUnavailable`） | `user-dsh` 的既有编辑仍可正常落入 U；本批不会创建项目层 |
| 文档编辑 `alpha` + registry 编辑 + 文档编辑 `beta` 混合 | 各族内部按自身顺序与虚拟状态；互不影响；输出文件按首次原 `editIndex` 排序，拒绝按原 `editIndex` | 同请求共享 cwd；每个目标文件最多一个 entry；拒绝下标不得被 agent 分组重排 |

## 7. 测试样例与边界

1. **顺序依赖与零写**：`addModel` → `setSysPrompt` / `setAvailable` → `addAlias` 全通过并在同层落一个 entry；逆序（依赖笔在前）产生拒绝且 apply 后磁盘字节、缓存失效计数、读令牌全部不变；plan 同时返回拒绝与候选 entry。
2. **原 `editIndex` 映射**：构造多 agent 分组交错输入，例如 `[alpha 合法(0), beta 非法字段(1), alpha 非法字段(2)]`；断言拒绝的 `editIndex` 为 `[1,2]`（当前实现会给出组内下标 `[1,0]`，`core.ts:496-525` + `writes.ts:48`）。另测未知 agent 组含多笔时每笔的原下标拒绝。
3. **跨层回退与顺序差异**：P、U 同名时 `deleteModel` → `setAvailable` 落 U，无 U 回退时第二笔 `not-found`；反序只改 P；断言两条序列最终字节不同。
4. **同文件多笔手术字节保真**：同一层上 `setAvailable`、`setSysPrompt`（含空串删行）、`addAlias`、`addModel`、`remapAlias`（block sequence 旧形式）、`deleteAlias` 多种组合在一个批次；断言只产生一个 entry、未涉及行（注释、未知键、空行、CRLF、末尾换行）逐字节不变，并与逐笔串行成功路径对拍终态字节完全相等。
5. **净零与规范化边界**：no-op `setBlockText`、先 `addModel` 后 `deleteModel`（普通文件终态等于 base 不写）；`setAvailable(false)` 再 `(true)` 若回到 base 不写；初始 `models: {}` 时先 add 后 delete 留下 `models:` 应写一次；断言无写入时无 `invalidate` / token 推进。
6. **重复与跨层覆盖**：同层 `addAlias` 两次第二笔拒绝；U 与 P 同名 `addAlias` 均接受且后一笔 remap 落 P；P 已有模型时向 U `addModel` 后 `setSysPrompt` 落 P；断言字节与快照有效条目符合首层胜出。
7. **只读 / 合成 / 无项目层**：内置与合成 `dsh-default` 的 4 种既有条目编辑均 `read-only`；`addModel` / `addAlias` 用保留名 / 非法字符 / 空 provider / 空 alias target 均按 `registry-edit.ts:112-175` 既有码拒绝；`cwd: null` 的 project-dsh add 拒绝 `layerUnavailable`；删除匹配默认对的模型后，后续对重新合成的 `dsh-default` 的写拒绝 `read-only`。
8. **组折叠与关系投影**：两个同 `modelGroup` 成员，批次只含逐条 `setAvailable`；断言 planner 结果不依赖折叠 availability（例如先把成员设 false 再改另一成员仍接受），终态文件不出现任何组级字段，读面 `registryView` / relation projection 对同一最终状态给出一致组事实。
9. **apply 冲突与文件原子性**：plan 后外部修改其中一个目标层文件，另一目标文件未变；断言 apply 预检后零写入并报告 `conflict`（若规格选继续策略则按规格断言）；写期模拟 IO 失败断言不发生半写文件，报告逐文件诚实。
10. **分子族独立性**：同一批文档 + registry 编辑，分别交换两族内部交错位置；断言文档字节、registry 字节与各自拒绝不变，仅输出顺序按最小 `editIndex` 调整；所有编辑共享同一 cwd。
11. **批大小与性能边界**：注意 `MAX_EDITS = 200` 目前只限制文档编辑（`src/dsh/host/limits.ts:11-12`、`src/dsh/host/wire.ts:607-609`）；统一批次需为混合编辑定义上限（含 registry 笔数），并测上限边界与层数 × 笔数的最坏合并成本。

## 8. 风险、开放决策与需地图 / 规格补写事项

1. **DTO 与失败词表尚未统一（必须由规格裁决）**：`WriteRejectionCode` 只有文档拒绝码，registry 失败码（`invalid-content` / `invalid-edit` / `not-found` / `read-only` / `io-error` / `conflict`）在 `WriteFailureCode`，且 `WriteResult` 不带 `editIndex`（`src/control/types.ts:129-182`）。统一 change-set 需要统一或分型的 plan / apply DTO、拒绝码到 HTTP / RPC 状态的映射（现有 `statusForWriteReport` / `codeForReport`，`src/control/client-errors.ts:68-108`）、以及按原 `editIndex` 的逐编辑结果 / Net-zero 结果表达，否则客户端没法诚实展示哪一笔被拒或未改。
2. **apply 入参形态与冲突策略**：`apply` 是接收同一 edits 列表在服务端重新计划，还是接收带基准的 plan 对象，需要规格决定；无论哪种，推荐写入前对全部目标文件做基准预检，冲突零写入（R7）。现有 `commitPlan` 逐文件继续的策略（`writes.ts:134-140`）保留但不强制用于新 apply；若统一后要替换旧 `commit` / `registry`，需显式记录行为变化。
3. **规划拒绝的原子性与现有客户端测试冲突**：`registry-writes.ts` 目前的「失败后继续、可部分成功」被 `test/registry-writes.test.ts:308-328` 钉住；统一 change-set 的「任一拒绝整集零写」若替代 writer 批次路径，会改变 UI 失败语义（现有 UI 全是单笔调用，影响主要在未来批次功能）。这是客户端迁移票需要知道的契约变化，但不在本稿替客户端做迁移决定。
4. **净零与单笔旧行为**：单笔 `applyRegistryEdit` 对同值修改仍无条件写文件（`registry-edit.ts:72`），文档 `planDocumentEdits` 跳过净零（`writes.ts:118-126`）。推荐统一批次净零不写；若单笔 `applyRegistryEdit` 继续保留旧路径，需要接受同一逻辑值在单笔 / 批次下的 mtime 与失效令牌副作用不同，或后续把单笔入口委托到同一求值器。
5. **组折叠 / 可用性规则的第二实现风险**：若在 control 的批次 planner 里为了预览方便直接重算 `foldModelGroups` / 组可用性，会与 catalog 与 #178 关系投影漂移。必须协调 #178 暴露共享纯入口（或先在 catalog 抽出同源合并函数），本稿只定消费约束。另注意当前 `remapAlias` 不校验目标模型存在（`registry-edit.ts:156-175`），与 `addAlias` 不同；建议批次保持现有单笔规则不在写面偷偷加严，但规格应决定是否单独修正（修正必须同时作用于单笔与批次，并补拒绝码 / 测试）。
6. **跨文件依赖与部分写入**：允许 `addModel` 落 U、`addAlias` 落 P 等跨文件依赖；预检冲突可避免已知 stale 导致的零写，但写期 IO 失败仍可能留下先写文件。按「不要求跨文件事务」接受，规格应写明不做回滚与不做跨文件锁。
7. **群组级操作归属**：当前 UI 已无 `groupTogglePlanOf`（§2），组级意图 / 服务端展开由 #177 / #193（及 #178 关系事实）另行协调；本稿建议统一写面 v1 只接受显式逐条编辑，不隐式生成组展开，避免把 UI 便利语义混进服务端写规则。
8. **需在 map #177 的 Decisions so far / 规格补写**：
   - 决策条目：同批编辑按输入顺序在虚拟状态逐笔求值；允许有序依赖（先 `addModel` 后 `setSysPrompt` / `setAvailable` / `addAlias`）；任一拒绝整集 apply 零写；文档按 agent 分组、registry 按全局输入顺序，按文件合并一次原子写，净零不落盘；无显式依赖 / 自动重排。
   - 规格条目：统一 plan / apply 响应形状（entries + rejections + 原 `editIndex` + file↔editIndices + net-zero / unchanged）；统一失败码与状态映射；apply 基准预检与冲突时零写策略；混合批次上限（现 `MAX_EDITS=200` 只覆盖文档）；registry 虚拟合并消费共享 catalog / 关系投影的接口约束；单文件原子与跨文件不事务声明；以及与现有 `registry-writes` 部分成功测试的迁移说明。
   - 不在本票替其他地图决定的：客户端 UI 迁移 / 批次手势、#178 关系投影 DTO 与 #193 组级交互、管理内核 04、集合接缝 05。
