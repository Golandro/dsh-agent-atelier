# Catalog 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 catalog 域的读面端口、agent 文档发现与解析、registry.yaml 读取、别名合并与检查、roots 以及配套类型。**签名与字段类型以源码为准，本页只写契约与行为**；不复制签名、不写教程、不写 `path:line` 锚点，反引号里的源码路径均指向仓库内真实文件。

> 权威顺序：类型与冻结契约以 [src/contract/types.ts](../../src/contract/types.ts) 与 [src/contract/providers.ts](../../src/contract/providers.ts) 为准；目录布局与路径身份见 [ADR-0002](../adr/0002-directory-layout-path-identity.md)；范围回退见 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md)；文本手术与字节保留见 [ADR-0005](../adr/0005-text-surgery-serialization.md)；领域包边界见 [ADR-0008](../adr/0008-domain-package-layout.md)；诊断键化约定见 [ADR-0010](../adr/0010-diagnostic-wire-keys.md)。

## AgentFileSystem

### 1. 一句话职责

`AgentFileSystem` 是发现与别名读面共用的最小文件系统端口：只列目录的直接子项、读一个 UTF-8 普通文件、询问路径是否存在；它不递归遍历、不负责写入、不定义原子性或权限策略，也不解析路径属于哪个根。

### 2. 定义 / 入口

- **类型定义**：`src/catalog/ports.ts`（`AgentFileSystem`、`AgentDirEntry`、`FileSystemDependencies`）；经 `src/catalog/index.ts` 导出类型，`src/catalog/ports.ts` 同时是供 providers 与宿主侧消费的窄子入口。
- **实现**：Node 后端 `createNodeFileSystem`（`src/providers/fs/node.ts`）、宿主 `fs` 后端 `createHostFileSystem`（`src/providers/fs/host.ts`）、测试用内存后端 `test/support/memory.ts`；三者都经 `src/providers/fs/index.ts` 或测试支持入口提供。
- **注入方式**：`FileSystemDependencies` 携带 `nodeFileSystem`、可选的 `resolveFileSystem` 与 `warn`。两个 registry 服务在使用时调用 `resolveFileSystem?.() ?? nodeFileSystem`，以尊重晚于插件加载才挂载的宿主 `fs` 服务。

### 3. 行为契约

- `listDirectory`：返回 `path` 的直接子项 `AgentDirEntry` 列表；`path` 不存在或不是目录时返回 `undefined`。端口不承诺排序，调用方需要稳定顺序时自行排序（discovery 按名字排序）。
- `readTextFile`：读取普通文件的 UTF-8 文本；路径缺失、不是普通文件或后端报告“非文本”时返回 `undefined`。不负责猜测编码，也不解析 frontmatter。
- `pathExists`：路径存在（文件或目录均可）返回 `true`，否则返回 `false`；这是发现层检查 `.git` 标记与根是否存在所用的探针。
- **缺席是数据**：实现把 `ENOENT`、`ENOTDIR`、`EISDIR`、`FS_NOT_FOUND`、`FS_NOT_DIRECTORY` 及宿主侧的 `FS_NOT_TEXT` 归一为 `undefined`，不是错误；`pathExists` 的实现把无法确认存在的情况视为 `false`。
- **取消**：`listDirectory` 与 `readTextFile` 接受可选 `AbortSignal` 并由实现尊重；Node 读取把 signal 传给 `readFile`，目录枚举在 `readdir` 后检查取消。`pathExists` 虽在端口形状中有 signal 参数，Node/host 实现并未把它传给内部查询。取消以 `AbortError` 暴露，不折叠为缺席。

### 4. 不变量与状态 / 生命周期

- 端口本身无状态、无缓存；每次调用都是对当前后端的实时查询。
- 路径始终是宿主路径，不引入不透明目标类型；相对路径的基准与规范化由调用方负责，discovery 在调用 `findProjectRoot` 前先 `resolve(cwd)`。
- 实现只表达“直接子项 / 单文件 / 存在性”，不承担递归、唯一性、覆盖保护或权限位策略；这些分别归 catalog 的扫描逻辑与 control 的提交策略。
- 宿主 `fs` 的解析发生在**使用期**，不是插件加载期：服务挂载变化后，下一次查询会自然改用新端口，无需重建 registry。

### 5. 错误与失败语义

- 缺席路径、非目录、非普通文件统一是 `undefined` 或 `false`，调用方不应把“没有根”当异常。
- 权限错误、I/O 故障、后端不可用等**非缺席**失败必须 reject 并冒泡；`pathExists` 是例外，它把无法确认存在的结果收敛为 `false`，使向上查找可以继续。
- `AbortSignal` 已取消时，实现 reject `AbortError`；取消不写入任何缓存，也不会污染共享的读取工作。

### 6. 扩展点

- 新增文件系统后端：实现 `AgentFileSystem`，由 providers 的适配器出口导出，并通过 `FileSystemDependencies.resolveFileSystem` 或 `nodeFileSystem` 注入 registry 服务。
- 写路径不属于本端口：control 的原子提交使用独立的 `ControlFileSystem`（`src/catalog/ports.ts` 的同一窄子入口），不要往 `AgentFileSystem` 上加写方法。
- 测试可替换为内存端口，保证扫描、解析与合并算法对后端无感知；不要在后端里提前解析 frontmatter 或决定 discover 顺序。

### 7. 示例或测试指针

- 调用方：`src/catalog/discovery.ts`、`src/catalog/alias-registry.ts`、`src/providers/fs/source.ts`。
- 测试：[test/discovery.test.ts](../../test/discovery.test.ts)（根缺失、路径枚举与签名中止）、[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（层缺席）、[test/source-provider.test.ts](../../test/source-provider.test.ts)（真实临时目录与内存端口的一致性）、[test/control-node-write.test.ts](../../test/control-node-write.test.ts)（写端口的缺席语义）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 发现根](../learn/README.md#发现根)
- [catalog README](../catalog/README.md)、[providers README](../providers/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0005 文本手术](../adr/0005-text-surgery-serialization.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## modelGroupOf

### 1. 一句话职责

`modelGroupOf` 是模型组键的唯一纯 helper：返回模型声明的 `modelGroup ?? modelName`；它只决定组键字符串，不判断可用性、不执行折叠，也不拥有组成员关系。

### 2. 定义 / 入口

- **定义与入口**：`src/catalog/alias-registry.ts` 的 `modelGroupOf`；经 `src/catalog/index.ts`（域公共入口）导出，供目录装载期折叠与 control 模型组纯核心 / 组写 / 读投影共用。
- **消费方**：`src/catalog/alias-registry.ts` 的组折叠与混合组检查；`src/control/model-group/group-facts.ts` 的模型行 / 组事实构建（供 `registry-view` 与 `prompt-lineage` 纯投影使用）、`src/control/model-group/group-selection-write.ts` 的有效成员 E 计算与 `src/control/model-group/group-availability-write.ts` 的成员展开；浏览器侧不运行期 import 该函数，只消费投影 DTO 的 `group` 字段。

### 3. 行为契约

- 输入是实现 `ModelDeclaration` 形状的模型声明（至少含 `modelName` 与可选 `modelGroup`）；`modelGroup` 有值时原样返回，缺失（`undefined`）时返回 `modelName`。
- 纯函数、无 I/O、无缓存、不读时钟；相同声明恒返回相同组键。不规范化大小写、空白或保留名，也不替调用方校验声明形状（schema 校验归 registry reader）。

### 4. 不变量与状态 / 生命周期

- **单源组键**：合并折叠、control 模型组纯核心（组事实 / 有效成员 E / 组可用性成员展开）与后续组级意图共用这一份缺省规则，禁止在 control 或 client 再写 `modelGroup ?? modelName` 副本；原始声明字段 `declaredGroup`（见 [`ModelRow`](./control.md#modelrow)）例外：只取原始 `modelGroup`，未声明时缺席，不经过本缺省。
- 无状态：不持缓存，不随 `invalidate()` 变化；组键只由声明字段决定。

### 5. 错误与失败语义

- 不抛业务错误；对不合法的 `ModelDeclaration` 不做额外校验，类型系统与 registry reader 负责在更早的边界拒绝坏声明。

### 6. 扩展点

- 若未来组键引入额外字段或保留名规则，只在本 helper 与 registry schema 同步修改；control 投影和折叠逻辑继续调用公共 helper，不复制分支。

### 7. 示例或测试指针

- 调用方：`src/catalog/alias-registry.ts`、`src/control/model-group/group-facts.ts`（经模型组纯读窄入口进入 `registry-view` / `prompt-lineage` 投影）、`src/control/model-group/group-selection-write.ts`、`src/control/model-group/group-availability-write.ts`。
- 测试：`test/alias-registry.test.ts`（折叠与混合组）、`test/model-group-read.test.ts`（纯读入口组事实）、`test/control-group-selection-write.test.ts` 与 `test/control-group-availability.test.ts`（组写成员展开）、`test/control-registry-view.test.ts`（公共导出与模型 / 组事实）、`test/registry-file.test.ts`（声明 schema）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[模型与别名 · 生效声明](../learn/models.md#生效声明)
- [catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[control README](../control/README.md)
- 同域纯叶子：[modelLandingOf](./control.md#modellandingof)、[isReadOnlyModelEntry](./control.md#isreadonlymodelentry)、[groupKeyProblem](./catalog.md#groupkeyproblem)、[MAX_GROUP_KEY_LENGTH](./catalog.md#maxgroupkeylength)
- [Catalog 核心接口参考 · createAliasRegistryService](./catalog.md#createaliasregistryservice)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## groupKeyProblem

### 1. 一句话职责

判断一个模型组键是否合法并返回稳定的原因码：catalog 组键校验的单源纯叶子，被写内核 registry 规划与模型组组写 / 组可用性共用。

### 2. 定义 / 入口

- **定义**：`src/catalog/group-key.ts` 的 `groupKeyProblem`；经 `src/catalog/index.ts` 公共入口导出。
- **消费方**：`src/control/write-kernel/registry-edit.ts` 的 `setModelGroup` / `addModel.modelGroup` 组键校验、`src/control/model-group/group-selection-context.ts`（组键拒绝）、`src/control/model-group/group-selection-write.ts`（unlink entry 经 `groupEntryProblem`）、`src/control/model-group/group-availability-write.ts`（组键拒绝）。

### 3. 行为契约

- 输入字符串：长度 `0` 返回 `'empty'`；长度超过 `MAX_GROUP_KEY_LENGTH` 返回 `'tooLong'`；含 NUL（`\0`）返回 `'containsNul'`；否则返回 `undefined`（合法）。按此优先级判定，空串属于 `'empty'` 而非 `'tooLong'` / `'containsNul'`。
- 任意非空、无 NUL 且在长度上限内的字符串都合法（允许引号、换行等任意字符）；不规范化大小写或空白，不解析 YAML。
- 纯函数、无 I/O、无时钟、不缓存；不读取层或 registry 状态。

### 4. 不变量与状态 / 生命周期

- **单源校验**：组键与 unlink entry 的合法性判定只此一处；模型组 `groupEntryProblem` 在其上仅补充 `missing`（输入缺席）区分，上限常量与 `MAX_GROUP_KEY_LENGTH` 同源。
- 无状态：结果只由输入字符串决定，不随 `invalidate()` / 代际变化。

### 5. 错误与失败语义

- 永不抛错；非法输入以原因码返回，由调用方映射为数据化拒绝（如 `invalid-group-key` / `invalid-group-entry`）；信封形状错误（非字符串组键等）由更早的 reader 负责。

### 6. 扩展点

- 若组键形状规则变化，只改本模块与 `MAX_GROUP_KEY_LENGTH`，并同步调用方的拒绝码 / 文案键与测试；不要在 control 子包另写判空 / 长度 / NUL 分支。

### 7. 示例或测试指针

- 测试：`test/control-write-kernel-internal.test.ts`（空 / 超长 / NUL / 合法）、`test/control-model-group-edit.test.ts`（`setModelGroup` 拒绝 `invalid-group-key`）、`test/control-group-selection-write.test.ts` 与 `test/control-group-availability.test.ts`（组写 / 可用性组键拒绝）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [MAX_GROUP_KEY_LENGTH](./catalog.md#maxgroupkeylength)、[catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[control README](../control/README.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## MAX_GROUP_KEY_LENGTH

### 1. 一句话职责

模型组键与 unlink 目标 entry 接受的最大长度（4096 个代码单元）单源常量。

### 2. 定义 / 入口

- **定义**：`src/catalog/group-key.ts` 的 `MAX_GROUP_KEY_LENGTH`；经 `src/catalog/index.ts` 公共入口导出。
- **消费方**：同模块 `groupKeyProblem` 的上限比较、`src/control/model-group/group-selection-write.ts` 的 `MAX_GROUP_ENTRY_LENGTH`（与该常量同源）、`src/control/model-group/group-selection-context.ts` 的组键校验（经 `groupKeyProblem` 间接使用）、registry 规划器经 `groupKeyProblem` 间接使用。

### 3. 行为契约

- 值为 `4096`；`groupKeyProblem` 对 `length > 4096` 返回 `'tooLong'`，恰好等于上限仍合法（前提是非空且无 NUL）。
- 长度按 JavaScript 字符串 `length` 计数；常量本身无运行时行为、无 I/O、无状态。

### 4. 不变量与状态 / 生命周期

- **单源上限**：组键 / entry 长度上限只在 catalog `group-key.ts` 定义一次；模型组 `MAX_GROUP_ENTRY_LENGTH` 是同一值的导出别名，禁止其他模块复制 `4096`。
- 不随读面代际 / `invalidate()` 变化；npm 包版本内冻结。

### 5. 错误与失败语义

- 常量本身永不失败；越界由 `groupKeyProblem` 返回 `'tooLong'`，写面再数据化为拒绝（如 `invalid-group-key` / `invalid-group-entry`）。

### 6. 扩展点

- 调整上限时只改本常量并同步 `groupKeyProblem` 边界测试与组选择 / registry 规划的拒绝文案；不要在调用方写 `4096` 字面量。

### 7. 示例或测试指针

- 测试：`test/control-write-kernel-internal.test.ts`（断言常量为 4096 与越界返回 `'tooLong'`）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)
- [groupKeyProblem](./catalog.md#groupkeyproblem)、[catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[control README](../control/README.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## parseAgentDocument

### 1. 一句话职责

`parseAgentDocument` 把一份 agent 文档解析成**有类型的 frontmatter 视图、未知键原文与正文**；它是纯文本读器，不判断文档位于哪个根、不生成发现诊断，也不写回文件。

### 2. 定义 / 入口

- **实现**：`src/catalog/frontmatter.ts`（`parseAgentDocument`、`splitAgentFence`，以及 `AgentDocument`、`AgentFrontmatter`、`SplitAgentFence` 类型）。
- **公共出口**：经 `src/catalog/index.ts` 导出；`splitAgentFence` 也单独导出，供 control 的写面保留 fence 原始字节。
- **依赖**：已知键与标量/数组形状来自 `src/yaml/frontmatter-fields.ts`（经 `src/yaml/index.ts`）；引号、注释、流式序列等词法规则来自 `src/yaml` 的行与标量工具。写面在提交前用本读器复核组装后的文档。

### 3. 行为契约

- 接受整段文档文本，返回 `hasFrontmatter`、`frontmatter`（已知字段、`extra`、`problems`）与 `body`。
- **无 frontmatter 是合法文档**：起始行不是 `---` 时，`hasFrontmatter` 为 `false`，所有已知字段缺席，`extra` 为空，`problems` 为空，`body` 为整段文本 `trim()` 后的结果。
- **fence**：只有文本第一行恰为 `---`（允许行尾 CR，且该行以换行终止）才开启 frontmatter；找到闭合 `---` 才算完整。开启但未闭合时返回 `hasFrontmatter: true`、`body: ''`，并在 `problems` 里记录未闭合。
- **已知字段**：可编辑字段集合来自 `FRONTMATTER_FIELDS`；`model` 是读器额外认识的 legacy 直接链键，不在可编辑字段表里。标量字段支持 plain/quoted scalar 与裸 `|` 的 literal block（保留块内空行与 `#` 内容）；数组字段支持 flow 与 block 字符串序列；`model` 支持 flow `{provider, model}` 与 plain `provider: …, model: …` 映射项。空标量或空数组读作字段缺席，不产生空值。
- **字面量规则**：`spawn` 只接受 `spawn` 或 `fork`；引号、注释剥离、顶层逗号切分与 flow 平衡由 `src/yaml` 的共享规则决定；不支持折叠块 `>`、锚点/别名等构造，已知键遇到时记入 `problems`。
- **未知键**：任何不在已知集合中的键都原样保存在 `frontmatter.extra`（块值按公共缩进做去缩进、保留相对形态），不因形状无法表达而记 `problems`；这正是写面可以原样写回的边界。
- **CRLF**：frontmatter 文本按行读取时去掉行尾 `\r`，标量值不携带 `\r`；`splitAgentFence` 返回的 opening/frontmatterText/closing/body 保留原始字节，重组可逐字节还原。
- `problems` 非空时，文档仍被返回而不会被静默修正；discovery 将其映射为 `unparseable-frontmatter` 并跳过该 agent（trusted 根则按硬错误处理）。

### 4. 不变量与状态 / 生命周期

- 纯函数：无 I/O、无缓存、无全局状态；同一文本得到同一结果。
- 字段顺序与形状以 [src/yaml/frontmatter-fields.ts](../../src/yaml/frontmatter-fields.ts) 为唯一运行时来源，读器不维护第二份可编辑字段名单；`model` 的特殊映射解析留在本读器。
- `splitAgentFence` 是写面往返的基础：fence 原始字节与正文分离，正文解析时做 `trim()`，但原文件字节的再次组合不依赖 `parseAgentDocument` 的裁剪结果。
- 写面往返依赖两层保留：未知键的 raw 文本留在 `extra` 供考察；整块注释、键序与原始字节的逐字节保留由 `splitAgentFence` 的 `frontmatterText` 保证，写面不会用 `extra` 重新序列化整个 frontmatter。

### 5. 错误与失败语义

- 对文档内容不抛异常：语法或形状问题进入 `problems` 数组，供上层决定诊断级别。
- 空 frontmatter、未知键、注释、CRLF 都不是错误；`problems` 只表达已知键无法按子集读取、未闭合 fence、键重复冲突等无法安全半读的情况。
- discovery 对非空 `problems` 发出 `unparseable-frontmatter` 诊断；若来源 provider 标记为 `trusted` 且该诊断不是 advisory，则扫描抛 `AgentDocumentError`。这些是上层失败语义，不是本函数抛出。

### 6. 扩展点

- 新增可编辑 frontmatter 字段：先改 `src/contract/types.ts` 的 `FrontmatterField` 联合，再在 `FRONTMATTER_FIELDS` 增加形状与顺序；读器、control 编译器、wire 白名单与 discovery 投影会由字段表派生。
- 字段的枚举、必填、跨字段等**值语义**放在拥有 schema 的读器/编译器/wire，不塞进字段表；legacy `model` 链继续作为读器独有键保留。
- 写面必须复用 `splitAgentFence` 与 `parseAgentDocument` 做验证，不要另写一套 YAML 解析或绕过字段表。

### 7. 示例或测试指针

- 调用方：`src/catalog/discovery.ts`（发现解析）、`src/control/write-kernel/writes.ts`（提交前复核）、`src/control/document/frontmatter-edit.ts`（字段编译后的读回）。
- 测试：[test/frontmatter.test.ts](../../test/frontmatter.test.ts)（fence、已知键形状、引号/注释、literal block、flow/block 序列、未知键与错误聚合）、[test/discovery.test.ts](../../test/discovery.test.ts)（解析失败诊断与 trusted 硬错误）、[test/control-frontmatter-edit.test.ts](../../test/control-frontmatter-edit.test.ts)（字节保留与往返）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-文档](../learn/README.md#agent-文档)
- [catalog README](../catalog/README.md)、[yaml README](../yaml/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## ControlFileSystem

### 1. 一句话职责

`ControlFileSystem` 是 control 原子写入序列所依赖的**窄写端口**：读文本、建目录、独占新建文件、覆盖重命名、删除文件；它只提供原语，临时名唯一性归适配器，提交顺序与权限策略归 control 核心。

### 2. 定义 / 入口

- **类型定义**：`src/catalog/ports.ts`；它是显式窄子入口的一部分，**不**经 `src/catalog/index.ts` 作为域公共面导出。
- **使用方**：`src/control/write-kernel/writes.ts` 的提交与验证流程；`src/control/write-kernel/registry-edit.ts` 等写路径复用同一端口语义。
- **实现**：Node 适配器 `createNodeControlFileSystem`（`src/providers/fs/write.ts`，经 `src/providers/fs/index.ts` 暴露）；测试用内存实现位于 `test/support/memory.ts`。

### 3. 行为契约

- `readTextFile`：读取 UTF-8 文本；路径缺席或不是普通文件返回 `undefined`，不抛错。
- `ensureDirectory`：递归创建目录及其父目录；目录已存在视为成功。
- `writeNewFile`：在给定目录中以**独占**方式创建一个新文件，接收文本与权限 mode，创建失败而不是覆盖已有文件；返回实际创建的文件路径。临时文件名的唯一性由适配器负责（Node 实现使用目标目录下的 `.commit-<uuid>`）。
- `renameFile`：把源文件移动到目标路径并**替换**已存在的目标，从而支持“临时文件 → 目标”的原子替换。
- `removeFile`：删除文件；文件缺失视为成功。
- 权限 mode 由调用方传入：control 的 `atomicWriteFile` 固定传 `0o600`。POSIX 上 Node 适配器按该 mode 创建；Windows 不承诺 POSIX 位模式。
- 读面的缺席是数据，写面的失败必须 reject；端口本身不返回结果 Union，不定义重试。

### 4. 不变量与状态 / 生命周期

- 适配器只拥有临时名唯一性和底层系统调用；`ensureDirectory → writeNewFile → renameFile → 读回校验` 的顺序、临时文件清理与 `0600` 策略由 control 核心统一拥有。
- 同一个提交算法必须能跑在 Node 适配器与内存适配器上；端口不承诺跨目录重命名、锁、fsync 或并发协调。
- 提交失败后临时文件由核心清理；写入成功后核心重新读取目标并逐字比较，确认内容与计划一致。
- 无缓存、无 watcher；每次提交都是一次新的端口调用序列。

### 5. 错误与失败语义

- `readTextFile` 对缺席路径返回 `undefined`；其它 I/O 或权限错误 reject。
- `ensureDirectory`、`writeNewFile`、`renameFile` 失败直接 reject；`removeFile` 对缺失不报错。
- control 的 `commitPlan` 不向调用方抛异常，而是把每项结果收进 `WriteReport`：预验证失败为 `invalid-content`，文件消失为 `not-found`，磁盘已变更为 `conflict`，端口或校验失败为 `io-error`。只要已创建临时文件，写目录、独占新建或 rename 任一步失败都会尝试 `removeFile` 清理，并吞掉清理自身的异常。
- 端口不接收 `AbortSignal`，取消语义不在此层定义。

### 6. 扩展点

- 新增后端：实现 `ControlFileSystem` 并在 `src/providers/fs/index.ts` 暴露；硬性约束是独占新建、可覆盖重命名、缺失读取返回 `undefined`。
- 新增写语义（例如更多原子策略或保留策略）应放在 control 的编排层，不要污染端口或把序列下沉到适配器。
- 若变更临时文件命名约定，必须同步检查 control 的读回校验与清理路径，以及 `test/control-node-write.test.ts`。

### 7. 示例或测试指针

- 调用方：`src/control/write-kernel/writes.ts`（`atomicWriteFile`、`commitPlan`）、`src/control/write-kernel/registry-edit.ts`。
- 测试：[test/control-node-write.test.ts](../../test/control-node-write.test.ts)（temp 命名、`wx` 独占、rename、absence）、[test/control-core.test.ts](../../test/control-core.test.ts)（提交失败与清理）、[test/platform/posix.test.ts](../../test/platform/posix.test.ts)（`0600` 权限）、[test/platform/windows.test.ts](../../test/platform/windows.test.ts)（平台差异）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [catalog README](../catalog/README.md)、[providers README](../providers/README.md)、[control README](../control/README.md)
- [src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## findProjectRoot

### 1. 一句话职责

`findProjectRoot` 从给定的 `cwd` 开始沿父目录向上查找最近的 `.git` 标记，返回找到的目录；若一路到文件系统根都没有找到，则回退返回原始 `cwd`。传入的 `cwd` 不存在时返回 `undefined`（不返回 `cwd`，也不因祖先 `.git` 误报项目根）。它只定位范围，不读取 `.git` 内容。

### 2. 定义 / 入口

- **实现**：`src/catalog/roots.ts`；经 `src/catalog/index.ts` 导出。
- **依赖**：使用 `AgentFileSystem` 的 `pathExists` 先核对起点 `cwd` 存在，再检查 `<current>/.git`，因此可走宿主 `fs` 端口而非直接绑定 Node。
- **调用方**：`createAgentRegistryService` 与 `createAliasRegistryService` 在每次查询带 `cwd` 时调用；服务层先把 `cwd` 做 `path.resolve` 再传入。

### 3. 行为契约

- 输入是起点目录字符串与文件系统端口；异步逐级向上检查 `path.join(current, '.git')`。
- `.git` 存在（文件或目录均可）即返回当前目录；不会打开、解析或验证它是否是合法 git 元数据。
- 起点 `cwd` 的 `pathExists` 为 `false` 时立即返回 `undefined`，不会继续向上查找；因此已消失的目录不会因祖先 `.git` 误报项目根，也不会把不存在的 `cwd` 当作项目根。调用方（两个 registry）把 `undefined` 当作无项目根，只扫描用户层。
- 到达文件系统根（父目录等于自身）仍未命中时（起点存在、只是没有 `.git`），返回传入时的原始 `cwd`，而不是 `undefined`。
- 不缓存结果；每次调用都重新查询，范围是否使用 cwd 由调用方决定（不传 `cwd` 的查询根本不会调用本函数）。
- 不规范化路径：服务的约定是传入 `resolve(cwd)` 后的绝对路径；直接调用方需自行保证基准清晰。

### 4. 不变量与状态 / 生命周期

- 只读、无副作用；不会创建或修改 `.git`。
- 查找严格沿父链单向进行，直至根终止，不会循环；结果与注入的文件系统查询结果一致时才确定。
- 与 provider 的根解析职责分离：本函数只回答项目根，provider 不从环境变量或 `homedir` 推导根。
- 无 watcher：目录后来出现 `.git` 不会使已有 memo 自动更新；下一次带 cwd 的查询会重新解析根，若根变化则进入新的缓存键，根不变时已缓存扫描仍需 `invalidate()` 才会重读。

### 5. 错误与失败语义

- 起点 `pathExists` 返回 `false` 返回 `undefined`；起点之后的 `.git` 探测 `pathExists` 返回 `false` 时继续向上一级，均不视为失败。
- `pathExists` 抛出非预期错误时异常直接冒泡，调用方的 registry 查询随之 reject；不会静默吞错并返回错误根。
- 不接受 `AbortSignal`；需要在停止前响应的调用方由 registry 服务的查询前后取消检查负责。

### 6. 扩展点

- `.git` 标记语义或回退策略只在本函数和 roots 模块修改，不要在 discovery 或 alias service 里复制向上查找逻辑。
- 若需要额外的根解析规则，应通过宿主注入或在 roots 层提供共用函数，保持两个 registry 使用同一规则。
- 测试可注入内存 `AgentFileSystem` 验证父链行为，无需真实项目目录。

### 7. 示例或测试指针

- 调用方：`src/catalog/discovery.ts`、`src/catalog/alias-registry.ts`。
- 测试：[test/discovery.test.ts](../../test/discovery.test.ts)（子目录向上找 `.git`、无标记回退、目录不存在与祖先 `.git`）、[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（项目层定位与子目录 / 目录不存在）、[test/control-scope.test.ts](../../test/control-scope.test.ts)（范围解析、子目录选层落盘、目录不存在与三读面一致）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 发现根](../learn/README.md#发现根)
- [catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0007 工作空间范围软回退](../adr/0007-workspace-scope-soft-fallback.md)
- [docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)

## resolveDshHome

### 1. 一句话职责

`resolveDshHome` 解析 DeepSeek Harness 的用户级 home：显式配置优先，其次非空白的 `DSH_HOME` 环境变量，最后 `~/.dsh`；它只做路径选择与展开，不检查目录是否存在。

### 2. 定义 / 入口

- **实现**：`src/catalog/roots.ts`（`resolveDshHome`，并共用 `resolveAgentsHome` 的解析策略）；经 `src/catalog/index.ts` 导出。
- **调用方**：`createAliasRegistryService` 用其计算全局层 `<dshHome>/agents/registry.yaml` 的路径；宿主装配与测试可直接调用。
- **输入**：可选的显式路径、可选的环境映射（默认 `process.env`）；环境变量名为 `DSH_HOME`。

### 3. 行为契约

- 优先级固定为：`configured !== undefined` → 非空白环境变量 → 默认 `join(homedir(), '.dsh')`。
- 显式传空字符串也算“已配置”（`undefined` 才回退）；函数不验证它是否为空或存在，最终 `path.resolve` 决定其绝对化结果。
- 环境值只有在 `trim().length > 0` 时才胜出，但传给路径展开的是环境中的原始值，不会被 trim 改写；空白环境值回退默认。未定义环境变量也回退默认。
- 支持 `~`、`~/` 与 `~\` 前缀按当前 OS 的 `homedir()` 展开；其它形式按普通路径处理。
- 最终返回值经 `path.resolve` 变为绝对路径；纯同步、无 I/O。不会创建目录，也不会读取 registry 文件。

### 4. 不变量与状态 / 生命周期

- 同一输入（含相同的 `env` 映射）得到同一结果；函数自身不缓存，也不监听环境变化。服务在每次 load 构建层表时重新调用它。
- 与 `resolveAgentsHome` 共享“显式 → 环境 → 默认”的规则，但使用不同的变量（`DSH_AGENTS_HOME`）与默认目录（`~/.agents`）。
- 解析结果只是路径，不代表目录存在或层文件存在；层缺失在 alias registry 中按空层处理。
- 注入 `env` 的目的是让测试不触碰真实 `~/.dsh`，也避免路径解析与进程环境耦合。

### 5. 错误与失败语义

- 不因目录不存在、路径为空或环境变量空白而失败；空白环境值按未设置处理。
- 不验证路径可写或可读；后续 I/O 失败由调用方按各自语义处理。
- 不含 `AbortSignal`；同步路径运算不提供取消点。

### 6. 扩展点

- 全局层位置由 `aliasRegistryLayers` 基于本函数结果派生；改 home 规则只需改 roots，不要在 alias registry 或 control 里重写环境变量优先级。
- 新增环境变量/默认目录时，复用 roots 的内部解析策略并保持“显式 > 非空白环境 > 默认”的顺序。
- 测试通过 `options.dshHome` 与 `options.env` 注入隔离环境，不要读写真实用户目录。

### 7. 示例或测试指针

- 调用方：`src/catalog/alias-registry.ts`（`buildLayers` 和全局层路径）、宿主装配代码中的 home 解析。
- 测试：[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（显式 home、环境覆盖、默认值、全局层读取）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 用户全局](../learn/README.md#用户全局)
- [catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0003 分层核心接缝](../adr/0003-layered-core-seams.md)、[ADR-0007 工作空间范围软回退](../adr/0007-workspace-scope-soft-fallback.md)
- [docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)

## createAgentRegistryService

### 1. 一句话职责

`createAgentRegistryService` 创建 `ctx.agentRegistry` 的懒加载读服务：按 provider 扫描 agent 文档、按项目根记忆扫描结果，提供 `list`、`get`、`diagnostics` 与 `invalidate`。它不做模型链解析、不组装提示词，也不写入文件。

### 2. 定义 / 入口

- **实现**：`src/catalog/discovery.ts`（`createAgentRegistryService`、`AgentRegistryDependencies`）；经 `src/catalog/index.ts` 与 bundle 入口 `src/index.ts` 导出。
- **返回契约**：`AgentRegistry`（`src/contract/types.ts`）；底层定义容器为 `createAgentRegistry`（`src/catalog/registry.ts`）。
- **依赖**：`AgentRegistryDependencies` 继承 `FileSystemDependencies`，额外要求 `providers: AgentProviders`；`providers` 的成员变化会清空扫描缓存。
- **数据来源**：provider 通过 `listEntries` / `readDocument` 提供原始条目与文本；分类、解析、rank/trust 决策和诊断映射都在本服务内完成。

### 3. 行为契约

- 查询面：`list(options)` 返回全部发现定义，`get(agentName, options)` 返回指定名字或 `undefined`，`diagnostics(options)` 返回支撑当前扫描的诊断列表；`options.cwd` 选择项目范围，`options.signal` 只用于 `list` / `get`。
- **范围与缓存键**：不传 `cwd` 时不调用根查找，缓存键为“无项目根”；传入 `cwd` 时每次查询先 `resolve(cwd)` 再 `findProjectRoot`，目录不存在解析为无项目根（只扫用户级与 bundled），并按解析出的项目根缓存（无项目根共用“无项目根”键）。`diagnostics` 只接受 `cwd`，不接收 signal。
- **扫描顺序**：按 `AgentProviders.listAgentProviders()` 的 `rank` 升序（同 rank 保持注册序）遍历 provider；每个 provider 的条目按 `name.localeCompare` 排序；第一个认领某个 `agentName` 的定义胜出，后续同名定义跳过。`list` 按注册进容器的顺序返回（由该扫描顺序决定）。
- **条目分类**：仅处理 provider 给出的直接条目。目录名以 `.` 开头忽略；必须匹配小写 kebab `AGENT_NAME_PATTERN`；`default` 只允许来自 `source === 'bundled'`；缺少 `<name>/<name>.agent.md` 报 `missing-document`；匹配 kebab 名的平铺 `.md` / `.agent.md` 报 `misplaced-file`；frontmatter 解析有 `problems` 报 `unparseable-frontmatter`。
- **定义投影**：`name` 缺省取目录名，`description` 缺省为 `''`，`body` 来自解析结果；`FRONTMATTER_FIELDS` 中除 `name` / `description` 外的可编辑字段按原值投影；legacy `model` 单独保留；未知键进入 `extra`，并记录 `source`、`origin`、`providerId`、`path`。
- **advisory 诊断**：`unexpected-id` 与 `no-model-order` 是 advisory，仍会注册定义并出现在 `diagnostics`；其余非 advisory 诊断使候选不注册。每个不抛出的诊断都会调用 `warn`（缺省 no-op）。
- **trusted 根**：provider `trust === 'trusted'` 且诊断不是 advisory 时，扫描立即抛 `AgentDocumentError`，即使该名字已被更高 rank provider 认领也先抛；advisory 不抛。
- **懒加载与失效**：`load` 本身不带调用者 signal；调用者在等待前后检查 signal。同一项目根的并发查询共享 in-flight 扫描；失败不缓存，下一次查询重试。`invalidate()` 清空所有 lazy memo 与 digestStates（全清入口）；`invalidate(key)` 只清该作用域 key 的 lazy memo 与 digestStates（key 为解析后的项目根，用户全局为 `''`）；`providers.onChange` 也会全清。文件系统端口在查询使用时解析 `resolveFileSystem?.() ?? nodeFileSystem`。

### 4. 不变量与状态 / 生命周期

- 同一个 memo 扫描同时支撑 `list`、`get` 与 `diagnostics`，三者对同一项目根描述同一代结果。
- 无文件 watcher；`invalidate(key?)`、旧 `/invalidate` / provider 变更触发的全清，或 `control.invalidate({ cwd })` 触发的按 key 失效才导致重新扫描。
- 缓存按项目根隔离，无 `cwd` 的查询与带 `cwd` 的查询不共享条目（用户全局 key 为 `''`）；作用域仅供参考的失效只清对应 key，其他 key 不动；并发共享同一 key 的在途工作。
- 失败不污染缓存；调用者的取消不会中止共享扫描，也不会使缓存结果随首个调用者变化。
- rank 优先、首名认领与 `trusted` 硬错误是跨 provider 的唯一合并规则；provider 不得自行过滤或分派诊断。

### 5. 错误与失败语义

- provider 的 I/O 或实现异常直接 reject 整次查询；`AgentFileSystem` 的缺席则按空根/缺文档数据化处理。
- trusted provider 的非 advisory 诊断抛 `AgentDocumentError`，使 `list` / `get` / `diagnostics` 的 Promise reject；advisory 仍作为诊断返回。
- 失败加载不缓存，修复文档或 provider 后重试可能恢复。
- 调用者 `signal` 已取消时在等待前后 reject `AbortError`；`diagnostics` 不接受取消参数。
- 缺失 agent 是 `get` 返回 `undefined`，不是失败。

### 6. 扩展点

- 新增来源：实现 `AgentSourceProvider` 并通过 `AgentProviders.registerAgentProvider` 注册；提供 `id`、`source`、`rank`、`trust`、`origin` 与条目/文档读取，不要复制分类或解析逻辑。
- 新增诊断码：先在 `src/contract/types.ts` 定义，再在 discovery 产生并决定是否 advisory；`trusted` 的硬错误语义随 advisory 集合变化。
- 宿主注入：`resolveFileSystem` 决定读面后端，`warn` 接收诊断日志；不要从服务内部读取环境变量或直接解析项目根。
- 字段投影由 `FRONTMATTER_FIELDS` 驱动；新增可编辑字段时应同时更新字段表和契约联合，而不是在 discovery 里添加第三份名单。

### 7. 示例或测试指针

- 调用方：`src/control/core.ts`、`src/dsh/host/core.ts`、宿主装配与 wire。
- 测试：[test/discovery.test.ts](../../test/discovery.test.ts)（分类、rank、trusted 硬错误、解析失败、缓存与失效）、[test/providers-registry.test.ts](../../test/providers-registry.test.ts)（provider 变更通知）、[test/host-wiring.test.ts](../../test/host-wiring.test.ts)（宿主接线）、[test/control-core.test.ts](../../test/control-core.test.ts)（消费结果）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-注册表](../learn/README.md#agent-注册表)
- [catalog README](../catalog/README.md)、[providers README](../providers/README.md)、[contract README](../contract/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0007 工作空间范围软回退](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## createAliasRegistryService

### 1. 一句话职责

`createAliasRegistryService` 创建 `ctx.aliasRegistry` 的懒加载服务：读取项目与全局两层 `registry.yaml`，按优先级合并模型与别名，追加跟随宿主默认对的 built-in `dsh-default`，折叠 modelGroup 可用性，并把坏层转成数据化诊断。

### 2. 定义 / 入口

- **实现**：`src/catalog/alias-registry.ts`（`createAliasRegistryService`、`AliasRegistryDependencies`、`AliasRegistryOptions`、`AliasLayer`、`aliasRegistryLayers`）；经 `src/catalog/index.ts` 与 bundle 入口 `src/index.ts` 导出。
- **返回契约**：`AliasRegistry`（`src/contract/types.ts`）。
- **依赖**：`AliasRegistryDependencies` 继承 `FileSystemDependencies`，可选 `readDefaultPair`；构造选项可注入 `dshHome` 与 `env`。读取器为 `readRegistryLayer`，内置名为 `DEFAULT_ALIAS_NAME`。

### 3. 行为契约

- 查询面：`snapshot` 返回合并后的模型/别名，`layers` 返回各层原始声明投影，`getAlias` / `getModel` 按名字查找，均接受 `cwd` 与 `signal`；`diagnostics` 只接受 `cwd`。
- **层表**：带 `cwd` 时解析项目根（目录不存在则无项目根，不读 `project-dsh`），层序与成员来自 contract 的 `ALIAS_REGISTRY_LAYER_SOURCES` / `ALIAS_REGISTRY_SOURCE_ORDER`：`<projectRoot>/.dsh/agents/registry.yaml`（`project-dsh`）在前、`<dshHome>/agents/registry.yaml`（`user-dsh`）在后；无 `cwd` / 无项目根时只读全局层。`aliasRegistryLayers` 只把每个 contract 层来源绑定到路径并按表序返回。`dshHome` 经 `resolveDshHome(options.dshHome, env)` 得到。
- **逐层读取**：缺文件视为空层且无诊断，同次 load 把该层的 `fileExists` 记为 `false`；文件存在（解析成功或整层弃用）记为 `true`，不影响旧的 `present` / `dropped` 语义与合并优先级。读取成功保留文件声明顺序；任何 `readRegistryLayer` 失败使该层投影为空、按每个 failure 产生带 `path` 的 `AliasDiagnostic`，其他层继续；诊断同时交给 `warn`。坏层绝不半合并。
- **合并**：层按高到低遍历，models 与 aliases 分别在第一次出现某名字时胜出，并补上 `source` 与 `path`；合并结果保持首次声明的顺序；`layers()` 不做合并、不折叠 `available`、不含 built-in，只显示原始层声明。
- **built-in**：每次 load 调用一次 `readDefaultPair`。返回 `undefined` 时不产生 built-in；返回 provider/model 对时，先找合并后模型中首个 provider 与 model 均匹配的条目，命中则只在 aliases 末尾追加 `dsh-default` 指向该模型；未命中则在 models 末尾追加 `modelName: dsh-default` 的合成模型（`source: 'built-in'`、`synthesized: true`、`available: true`），再追加指向它的 alias。built-in 无 `path`。
- **modelGroup 折叠**：合并并追加 built-in 后，若模型数大于 1 且某 group（`modelGroup ?? modelName`）内有任一条目 `available: false`，该 group 的所有条目的快照 `available` 读作 `false`；不改 `layers`，不删除条目。折叠基于合并后的生效集合，因此工作区覆盖会改变 group 成员与结果。
- **缓存**：同一项目根（无 `cwd` 使用独立 key `''`）的一次 load 同时产生 snapshot、layers 与 diagnostics，lazy memo 与 digestStates 都按该 key 持有；并发查询共享 in-flight load，失败不缓存；`invalidate()` 全清（包括重新读取 default pair），`invalidate(key)` 只清该 key，无文件 watcher。文件系统端口在 load 时解析 `resolveFileSystem?.() ?? nodeFileSystem`。

### 4. 不变量与状态 / 生命周期

- 一次 load 的 snapshot、layers、diagnostics 是同一代读取；`getAlias` / `getModel` 也查同一份 snapshot。
- 层优先级不可被消费方重算：`layers` 是展示投影，合并顺序的唯一实现在这里；工作区同名声明覆盖全局。
- 只要 default pair 存在，`dsh-default` 就永远指向一个模型条目（真实或合成）；`invalidate()` 前它是加载期快照，不随宿主选择实时变化。
- modelGroup 折叠只改变快照的可用性表达，不重构原始层、不删除模型；解析消费方仍按逐条目的 `available` 判断。
- 无 watcher、无环境/文件变化订阅；重新加载只能通过 `invalidate(key?)`（全清或按作用域 key），缓存按项目根隔离，失败不缓存。

### 5. 错误与失败语义

- 畸形或 schema 非法的 `registry.yaml` 不抛错：整层丢弃，转成诊断数据并继续合并其他层；缺文件是无诊断的空层。两种空层由 `AliasRegistryLayerSnapshot.fileExists`（`false` / `true`）在同代层投影里区分。
- 文件系统 I/O、`readDefaultPair` 自身抛出的错误属于依赖失败，会使该次 load reject；失败不缓存，下一次查询重试。
- 调用者 signal 在等待前后检查；load 本身不携带调用者 signal。`diagnostics` 无 signal。
- 不存在的 alias/model 由 `getAlias` / `getModel` 返回 `undefined`；跨层语义问题由 `inspectAliasRegistry` 以 findings 表达，而不是本服务抛出。

### 6. 扩展点

- 宿主通过 `readDefaultPair` 注入默认 provider/model 对；通过 `dshHome` / `env` 控制全局层位置；不要把 `homedir` 或环境读取散落到服务内部。
- `aliasRegistryLayers` 把 contract 层来源绑定到文件路径并按表序返回，control 的编辑路径也由它定位目标文件；新增文件层先改 contract 的 `ALIAS_REGISTRY_LAYER_SOURCES`（`ALIAS_REGISTRY_SOURCE_ORDER` 由它加 `built-in` 派生），再同步这里的路径绑定。
- 新增 registry.yaml 字段需要同时更新 `src/catalog/registry-file.ts` 的读取与合并/折叠消费；字段约束应在拥有 schema 的读取器中实现。
- 消费方不得从 `layers()` 自行重算合并结果，也不得绕过服务直接拼装 built-in 指针。

### 7. 示例或测试指针

- 调用方：`src/control/core.ts`（快照与诊断聚合）、`src/dsh/host/core.ts`（服务提供与宿主默认对注入）、`src/control/write-kernel/registry-edit.ts`（层路径定位）。
- 测试：[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（层优先级、坏层、built-in 合成、modelGroup 折叠、invalidate）、[test/registry-file.test.ts](../../test/registry-file.test.ts)（单层读取）、[test/control-core.test.ts](../../test/control-core.test.ts)（合并快照消费）、[test/host-wiring.test.ts](../../test/host-wiring.test.ts)（接线）。

### 8. 相关链接

- 概念：[模型与别名 · 别名注册表](../learn/models.md#别名注册表)
- [catalog README](../catalog/README.md)、[control README](../control/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0007 工作空间范围软回退](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## DEFAULT_ALIAS_NAME

### 1. 一句话职责

`DEFAULT_ALIAS_NAME` 是宿主默认模型对对应的保留内置别名名（`'dsh-default'`）；它保证内置指针永远指向一个模型条目，同时禁止用户在 `models` 或 `aliases` 中声明同名条目。

### 2. 定义 / 入口

- **定义**：`src/catalog/registry-file.ts`；经 `src/catalog/index.ts` 导出。
- **消费方**：`readRegistryLayer`（保留名校验）、`createAliasRegistryService`（合成 built-in 指针与模型）、`inspectAliasRegistry`（缺失时的专属提示）、control 的新建/编辑与 wire 校验。

### 3. 行为契约

- 常量值为 `'dsh-default'`，是用户可见且固定的名字，不应由调用方另写字面量。
- 在 `registry.yaml` 的 `models` 与 `aliases` 两个映射中都保留：任一映射声明该名字都返回 `invalid-registry`（分别对应模型名/别名保留的 messageKey），整层被拒绝。
- 当宿主提供 `readDefaultPair` 时，合并后的快照在最后追加该别名；它优先指向已有匹配模型；无匹配时合成同名模型并指向它（见 `createAliasRegistryService`）。
- 没有可读的默认对时，快照中不存在该别名；此时 agent 的 `modelOrder` 引用它会在 `inspectAliasRegistry` 得到 `unknown-alias` 错误，并使用专属 messageKey 说明这是宿主缺少可读默认对，而非用户漏写声明。
- built-in 条目 `source` 为 `'built-in'` 且无 `path`；检查器在 fan-in 与 pool 检查中排除 built-in，避免把镜像默认对当作普通用户别名。

### 4. 不变量与状态 / 生命周期

- 用户层不能声明、覆盖或删除该名字；它是内置命名空间，永久保留。
- 有默认对时，快照中该别名始终存在且其 target 指向实际存在的模型条目（真实或合成）；别名追加在用户声明之后。
- 默认对是加载期快照：只有 alias registry 的 `invalidate()` 才会重新读取并刷新 built-in 条目。
- 常量本身不可变；层读取与合并不会把它当作普通用户条目写入原始层投影。

### 5. 错误与失败语义

- 用户文件声明该名字是层验证错误：读取器返回 `invalid-registry` failure，服务将其转成带路径的诊断并丢弃该层，不抛出。
- 缺少该别名时的 agent 引用是数据化 finding（`unknown-alias`，error 级别），不是运行时抛出；解析链耗尽等硬错误属于 resolve/control 层。
- 该常量自身不执行 I/O，也不产生异常。

### 6. 扩展点

- 默认对的来源由宿主通过 `readDefaultPair` 注入；不要为了“补上”默认别名而在用户层或 wire 中允许写入该名字。
- 若改变保留名、内置指针形态或合成模型规则，需要同时检查读取器、alias service、inspection、control 编辑与 wire 校验，并保持契约与文档一致。
- 新增相关 finding 文案时必须保留 built-in 缺默认对的专属 messageKey 语义，区分“宿主未提供默认对”和“用户未知别名”。

### 7. 示例或测试指针

- 使用方：`src/catalog/registry-file.ts`、`src/catalog/alias-registry.ts`、`src/control/write-kernel/registry-edit.ts`、`src/dsh/host/wire.ts`。
- 测试：[test/registry-file.test.ts](../../test/registry-file.test.ts)（保留名拒绝）、[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（built-in 存在、合成、invalidate 刷新）、[test/control-core.test.ts](../../test/control-core.test.ts)（findings 与诊断聚合）。

### 8. 相关链接

- 概念：[模型与别名 · dsh-default](../learn/models.md#dsh-default)
- [catalog README](../catalog/README.md)、[control README](../control/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## inspectAliasRegistry

### 1. 一句话职责

`inspectAliasRegistry` 是纯函数检查器：基于已合并的模型/别名快照和可选的 agent 链输入，产出可供用户修复的 `AliasFinding`；它不读文件、不解析模型链、不判断 allowlist、effort 或可用性耗尽。

### 2. 定义 / 入口

- **实现**：`src/catalog/alias-registry.ts`；经 `src/catalog/index.ts` 与 bundle 入口 `src/index.ts` 导出。
- **输入**：`AliasRegistrySnapshot` 与可选的 `AgentChainInput` 列表（仅 `agentName`、`modelOrder`、`model` 的普通数据）；返回 `AliasFinding[]`。
- **消费方**：control 的快照聚合把 findings 归入 `findings` 的 `cross-layer` 段；不直接扫描 agent 根，也不消费 `ctx.agentRegistry`。

### 3. 行为契约

输出顺序固定，消费方按顺序渲染即可：

1. **`unknown-model-target`（error）**：按 snapshot 中 alias 顺序、每个别名的 targets 顺序，为每个不存在的模型目标各产出一条。
2. **`alias-fan-in`（hint）**：排除 built-in alias；按模型条目的 `provider/model` route 聚合，同一 alias 指向同一 route 的多个模型名只算一次；≥2 个不同 alias 共享同一 route 时产出一条，`alias` 字段是逗号连接的名字列表。未知模型目标不参与 route 聚合。
3. **池提示**：排除 built-in alias，只统计 snapshot 中确实存在的目标；一个别名有至少两个已解析模型时：
   - 若成员跨越不同 model id，产出 `pool-mixed-models`（hint）；
   - 若成员跨越不同 `modelGroupOf`（`modelGroup ?? modelName`），产出 `pool-mixed-groups`（hint）。
   两者可同时存在，顺序固定为 mixed-models 在前、mixed-groups 在后；每个 alias 各至多一条。
4. **agent 检查**：按传入 `agents` 顺序，对 `modelOrder` 的每个名字（按声明顺序）：不存在对应 alias 时产出 `unknown-alias`（error）；若名字正是 `dsh-default`，改用专属 messageKey 说明宿主缺少可读默认对。若 agent 的 legacy `model` 数组非空，再产出 `raw-model-escape`（hint）。

- 所有 finding 都携带 `severity`、`code`、`message`，适用时带 `messageKey`、`params`、`agentName` 或 `alias`；同输入同输出，无副作用。

### 4. 不变量与状态 / 生命周期

- 纯、同步、确定性；不访问文件系统、环境变量或宿主上下文，不缓存。
- built-in 别名被排除在 fan-in 与池检查之外；它只是默认对的镜像，不应被当作用户意图重叠。
- unknown target 只产生 `unknown-model-target`，不再放入池提示；缺失 alias 的引用只产生 `unknown-alias`。
- 该函数只处理跨层配置问题；链是否耗尽、条目是否可用、route 是否白名单允许、effort 是否支持，均留给 resolve/control 的解析与判定。

### 5. 错误与失败语义

- 合法输入下不抛异常、不返回失败 Union：所有问题都是 findings 数据。
- 未知别名/目标是 error 级 finding；fan-in、池混用与 legacy 链是 hint，不阻止解析成功。
- 若调用方传入畸形 snapshot（违反类型的数据），函数没有防御性修复义务；正确性边界由契约类型保证。

### 6. 扩展点

- 新增检查项：先在 `src/contract/types.ts` 的 `AliasFindingCode` / 诊断类型定义 code、messageKey 与参数，再在检查器中按固定顺序追加并写测试。
- agent 侧输入以普通数据注入，保持本函数不扫描 catalog 的 agent registry；不要在这里加入 I/O 或把解析结果塞进 findings。
- UI/control 只需消费 findings，不要自行重算 fan-in 或池规则。

### 7. 示例或测试指针

- 调用方：`src/control/core.ts` 的跨层聚合路径；参考 [control 核心接口参考](control.md) 的 `ControlSnapshot.findings`。
- 测试：[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（未知目标/别名、fan-in、两类池提示、legacy 链、固定顺序与 built-in 排除）、[test/control-core.test.ts](../../test/control-core.test.ts)（findings 归一化）。

### 8. 相关链接

- 概念：[模型与别名 · 发现](../learn/models.md#发现)
- [catalog README](../catalog/README.md)、[control README](../control/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)、[control 核心接口参考](control.md)

## readRegistryLayer

### 1. 一句话职责

`readRegistryLayer` 读取单层 `registry.yaml` 的完整文本，校验并返回文件顺序的模型与别名声明，或返回整层被拒的失败列表；它不做文件 I/O，不合并层，也不附加路径或 built-in 条目。

### 2. 定义 / 入口

- **实现**：`src/catalog/registry-file.ts`（`readRegistryLayer` 及 `RegistryLayerRead`、`RegistryLayerData`、`RegistryLayerFailure` 类型）；经 `src/catalog/index.ts` 导出。
- **调用方**：`createAliasRegistryService`（逐层读取与诊断转译）、`src/control/write-kernel/registry-edit.ts`（编辑前后验证）。
- **文本规则**：使用 `src/yaml` 的行级与标量规则，不引入 YAML 库。

### 3. 行为契约

- 只识别顶层 `models` 与 `aliases` 两个映射；两者都只声明其一合法，空文件、纯注释或 `models: {}` / `aliases: {}` 都是合法空层。未知或重复的顶级键、非 mapping 的顶层值报 `invalid-registry`。
- `models` 的条目必须是 mapping，允许字段为 `provider`、`model`、`sysPrompt`、`available`、`modelGroup`、`effort`；`provider` 与 `model` 必须非空；`available` 缺省为 `true`，出现时只接受字面 `true` / `false`；未知字段、缺字段、重复模型名、保留名 `dsh-default` 都报 `invalid-registry`。
- `aliases` 的条目可为 flow 或 block 列表，必须是非空、无重复目标的模型名列表；重复别名、保留名 `dsh-default`、空池、重复 target 报 `invalid-registry`。
- 成功返回 `{ ok: true, data: { models, aliases } }`，保持文件中的声明顺序；条目不附加 `source` / `path`，`available` 缺省补齐，`modelGroup` / `effort` 等未声明字段保持缺席；不合成 built-in 模型或别名。
- 语法/不可表达构造（未闭合引号/flow、错误的缩进层级、不支持的 token 等）统一汇总为**单条** `unparseable-registry` failure（message 由各语法问题以 `; ` 拼接），并**优先于** schema 失败返回，不再附带 `invalid-registry`。
- 没有语法错误时，schema 失败全部收集、不短路：每个问题一条 `invalid-registry`，带 `message`、`messageKey` 与 `params`，按文件检查顺序排列。
- 支持 block 与 flow 条目、block 与 flow 别名列表、CRLF、制表符按一列计缩进；空行与注释作为 layout 不进入值。

### 4. 不变量与状态 / 生命周期

- 纯函数、无 I/O、无缓存；输入同一文本得到同一读结果。
- “一层全读或全丢”：成功不会包含被拒绝的条目；失败不会泄漏部分 models/aliases；“语法优先于 schema”保证不会把不可读文本归类成有限的 schema 失败。
- 声明顺序是用户意图，必须保留到 `RegistryLayerData`；合层与优先级由 `createAliasRegistryService` 负责，本函数不看层来源。
- `available` 只在缺省时补 `true`；`modelGroup` / `effort` 的“缺席”不被发明成默认值，供消费方保留自身的“默认属于本模型/未声明 effort”语义。

### 5. 错误与失败语义

- 不抛异常；所有失败通过 `RegistryLayerRead` 的 `{ ok: false, failures }` 返回。
- 语法失败只给一条 `unparseable-registry` 且不带 `messageKey`（拼接文案无法用单一键表达）；schema 失败每条都带 `invalid-registry` 及键化参数。
- 文件不存在、读取失败、规则路径拼接属于调用方（alias service），不在本函数语义内；合并时的 built-in 与层优先级也不属于本函数。

### 6. 扩展点

- 新增 `registry.yaml` 字段或约束：在本文件的 schema 表、读取与问题构造处实现，并同步 `src/contract/types.ts` 的声明类型与诊断键；不要在 control 或 UI 另写一份 schema。
- 行/标量词法规则只有 `src/yaml` 一份；若需要支持新的 YAML 构造，先评估对读面子集、写面往返和其他 reader 的影响。
- 新问题应保持“message + messageKey + params 同源”构造方式，确保诊断文案与键不会失配。

### 7. 示例或测试指针

- 调用方：`src/catalog/alias-registry.ts`、`src/control/write-kernel/registry-edit.ts`。
- 测试：[test/registry-file.test.ts](../../test/registry-file.test.ts)（成功读、两层映射、布尔、flow/block、重复/未知/保留名与语法优先）、[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（层失败转诊断）、[test/control-core.test.ts](../../test/control-core.test.ts)（写面复验）。

### 8. 相关链接

- 概念：[模型与别名 · 层](../learn/models.md#层)
- [catalog README](../catalog/README.md)、[yaml README](../yaml/README.md)、[control README](../control/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## AgentDirEntry

### 1. 一句话职责

`AgentDirEntry` 是 `AgentFileSystem.listDirectory` 返回的单个直接子项形状：只有名字与归一化的种类（文件、目录、其他），不携带路径或完整 stat 信息。

### 2. 定义 / 入口

- **类型定义**：`src/catalog/ports.ts`；经 `src/catalog/index.ts` 导出，并作为 `src/catalog/ports.ts` 窄子入口的一部分。
- **产生方**：Node 与宿主文件系统适配器通过 `src/providers/fs/absence.ts` 的 `dirEntry` / `dirKind` 归一化；测试内存适配器也直接构造。
- **消费方**：`createFileSystemAgentProvider` 把条目映射为 `SourceEntry` 并派生 `path`；discovery 按 `kind` 区分目录与平铺文档。

### 3. 行为契约

- 字段只有 `name` 与 `kind`；`name` 是父目录下的单个路径段（不是完整路径）；`kind` 取 `'file' | 'directory' | 'other'`。
- Node/host 后端的目录项若既不是普通文件也不是目录（如符号链接或特殊节点）归为 `other`；适配器不做跟随链接或解引用。
- 文件系统端口不承诺条目顺序；需要稳定顺序的 discovery 在使用前按名字排序。
- 不表示递归内容，也不保证读取权限；消费方要读取内容时再调用 `readTextFile`。
- provider 映射时用 `join(root, entry.name)` 形成 `SourceEntry.path`；discovery 忽略 `other` 和非匹配文件，不把它们当 agent 或文档。

### 4. 不变量与状态 / 生命周期

- 值对象：纯只读数据，无方法、无生命周期、无 I/O；同一次列目录返回的条目只描述当时状态。
- 没有文件系统 watcher；目录内容变化只有在调用方重新 `listDirectory` 后才会被观察到。
- 不在条目里缓存 stat、大小或内容；需要判断标准文档是否存在由 provider 的 `readDocument` 单独读取。

### 5. 错误与失败语义

- 类型本身不产生错误；构造错误的 `kind` 或带路径分隔符的 `name` 不是被防御的数据场景。
- 目录读取缺席由 `listDirectory` 返回 `undefined`，不是空数组；非缺席 I/O 错误 reject。
- `other` 不是错误，只是对发现层“不参与匹配”的数据表达。

### 6. 扩展点

- 新增后端必须把后端的目录项种类统一映射为三值 `kind`；需要更多元数据时先评估是否应扩端口契约及所有实现。
- provider 的路径拼接规则固定在使用已列出的 `path` 基础上，不要用 `entry.name` 重新猜根路径。

### 7. 示例或测试指针

- 调用方：`src/providers/fs/source.ts`、`src/catalog/discovery.ts`；适配器：`src/providers/fs/absence.ts`、`src/providers/fs/node.ts`、`src/providers/fs/host.ts`。
- 测试：[test/source-provider.test.ts](../../test/source-provider.test.ts)（目录项映射与路径拼接）、[test/discovery.test.ts](../../test/discovery.test.ts)（目录/文件/其他类型的分派）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-目录](../learn/README.md#agent-目录)
- [catalog README](../catalog/README.md)、[providers README](../providers/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)


## contentTokenOf

### 1. 一句话职责

`contentTokenOf` 把一份已构造好的读面清单对象规范化后做 BLAKE3，返回 `b3s:` + base64url 的内容令牌；它只提供摘要原语，不决定哪些字段应进入清单（字段分类与提示词代位归 control 的 `read-manifest.ts`）。

### 2. 定义 / 入口

- **定义**：`src/catalog/digest.ts`；经 `src/catalog/index.ts`（域公共入口）导出，不属于 `src/catalog/ports.ts` 窄入口，也不进入浏览器可达链。
- **配套**：`canonicalManifestJson(manifest)` 与 `contentTokenOf(manifest)` 都在同文件；底层复用 `chunkDigestOf` / `formatDigestEtag` 与唯一静态导入的 `@napi-rs/blake-hash` 1.4.0（失败显式抛 `DigestError`，不回退 WASM / 纯 JS）。
- **消费者**：`src/control/read-manifest.ts` 的三读面清单令牌（`/state`、`/registry-view`、`/prompt-lineage`）；benchmark `scripts/bench-read.mjs` 与 `test/read-manifest.test.ts`。

### 3. 行为契约

- 输入可为任意 JSON 形状的清单：对象键按 UTF-16 码元排序，数组保持顺序，对象中值为 `undefined` 的属性省略（JSON 语义），数组中的 `undefined` 写成 `null`；字符串 / 键经 `JSON.stringify` 转义，数字要求有限值。
- 输出为 `b3s:` + 43 字符无填充 base64url（32 字节 BLAKE3 摘要的前缀/格式与 chunk / entry ETag 相同），对同一规范化字节串稳定；不同清单（含键顺序以外差异）改变令牌。
- 非 JSON 值（顶层 `undefined` / 函数 / symbol / bigint / 非有限数字）与循环引用抛 `DigestError`，不返回空串或占位令牌；哈希后端异常同样冒泡。

### 4. 不变量与状态 / 生命周期

- 纯函数、无状态、无缓存、不读写文件；同输入同输出不依赖进程 / 平台（BLAKE3 位一致前提同 [ADR-0015](../adr/0015-blake3-prompt-digest.md)）。
- 不在 `contentTokenOf` 里排序数组或剔除业务字段：清单构造与字段分类是调用方责任；不要用它替代 entry ETag 公式（entry ETag 对原始 32 字节 chunk 摘要组装后再哈希，不是对 JSON 哈希）。

### 5. 错误与失败语义

- 非法 JSON 值 / 循环引用 / 后端失败抛 `DigestError`（`name === 'DigestError'`）；不静默降级为无令牌。`read-manifest.ts` 的守恒错误 `ManifestFieldClassificationError` 在调用本函数前独立抛出，不会被吞成内容令牌。

### 6. 扩展点

- 清单字段分类或提示词代位规则变化应在 control 的 `read-manifest.ts` 与 ADR/测试中改，不修改本函数的规范 JSON 规则；若未来确有非 JSON 值需进入令牌，必须先扩展契约并重新评估整条读面哈希边界。

### 7. 示例或测试指针

- 测试：`test/read-manifest.test.ts`（三面清单令牌格式、键顺序稳定、observedAt 剔除、提示词代位与未分类字段守卫）、`test/catalog-digest.test.ts`（BLAKE3 向量、ETag 格式与失败关闭）、`scripts/bench-read.mjs`（清单序列化 + BLAKE3 的预算测量）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [catalog README](../catalog/README.md)、[control README](../control/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)
- [ADR-0015 提示词摘要与读面内容令牌](../adr/0015-blake3-prompt-digest.md)、[GLOSSARY](../../GLOSSARY.md)


## AgentDocumentError

### 1. 一句话职责

`AgentDocumentError` 表示 trusted 来源（随包资产）中的 agent 文档出现非 advisory 失败：它把导致无法发现该文档的结构化 `AgentDiagnostic` 包成硬错误，使整次扫描拒绝，而不是把损坏的内置资产降级成不可见数据。

### 2. 定义 / 入口

- **定义**：`src/catalog/discovery.ts` 的模块级导出 class；**未**经 `src/catalog/index.ts` 或 bundle 入口导出，属于领域内部的硬错误类型，测试可直接引用 `src/catalog/discovery.ts`。
- **抛出来源**：`createAgentRegistryService` 的扫描循环在 provider `trust === 'trusted'` 且诊断不属于 advisory（`unexpected-id`、`no-model-order`）时抛出。
- **携带数据**：继承 `Error`，`name` 为 `'AgentDocumentError'`，只读 `diagnostic: AgentDiagnostic`；message 包含 `path`、`code` 与 `message`。

### 3. 行为契约

- 触发条件是 trusted provider 的非 advisory 诊断，包括非法目录名、保留 `default`、缺文档、平铺文件、不可解析 frontmatter 等使候选不可用的诊断；advisory 诊断不会触发。
- 错误在诊断被追加到返回列表、调用 `warn`、以及“名字是否已被更高 rank 认领”的判断之前抛出，因此即使同名已由其他 provider 发现，trusted 文档的硬失败仍然暴露。
- message 固定以 `trusted agent document` 开头并包含诊断路径、错误码与文案，便于宿主日志直接定位损坏资产。
- 结构化的 `diagnostic` 保留原始 `providerId`、路径、code、message 等字段，调用方不需要再解析 message 文本。

### 4. 不变量与状态 / 生命周期

- 错误实例只读、无状态变化；构造后不附加上下文。
- 一次硬失败使当前扫描的 Promise reject；由于 `createAgentRegistryService` 不缓存失败，下一次查询会重试，因此修复文档或重新注册 provider 后可恢复。
- 该错误只用于 built-in / trusted 资产；用户层和普通 provider 的同类诊断是数据化诊断，不会触发它。
- 没有 watcher；是否再次抛出取决于下一次扫描，而不是错误对象自身。

### 5. 错误与失败语义

- 作为 `Error` 抛出并沿 `list` / `get` / `diagnostics` 的 Promise 链 reject；调用方应把它视为应用自身资产损坏的硬错误，而不是可忽略的普通诊断。
- 不走 `diagnostics` 返回，也不会调用 `warn`；扫描不会把该文档作为“有诊断仍注册”的 advisory 处理。
- 若调用方需要展示，读取 `diagnostic`；不要通过字符串匹配提取 code/path。

### 6. 扩展点

- trusted provider 的失败诊断码由 `src/contract/types.ts` 统一定义；调整 advisory 集合会改变哪些诊断升级为 `AgentDocumentError`。
- 新增 trusted 来源时复用 provider 的 `trust: 'trusted'` 声明，并通过同一诊断通路表达失败；不要在 provider 内自行抛出同类错误或复制发现分类逻辑。
- 若未来要把该类型提升到公共出口，需同步公共入口与契约；当前消费者应通过 `createAgentRegistryService` 的错误语义而不是依赖公共导出。

### 7. 示例或测试指针

- 抛出来源：`src/catalog/discovery.ts`；调用方：`src/control/core.ts`、宿主 wire 对 `ctx.agentRegistry` 的调用路径。
- 测试：[test/discovery.test.ts](../../test/discovery.test.ts)（trusted 非 advisory 抛错、advisory 不抛、修复后重试、message 与 diagnostic 内容）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 诊断](../learn/README.md#诊断)
- [catalog README](../catalog/README.md)、[src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)
