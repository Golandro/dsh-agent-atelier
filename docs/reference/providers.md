# Providers 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 providers 域的成员注册表与文件系统适配器：它把 Node 与宿主 `fs` 包装成读/写端口，并把文件系统根适配成来源 provider。**签名与类型以源码为准，本页只写契约与行为**，不复制签名、不写 `path:line` 锚点。

> 权威顺序：服务与来源契约以 [src/contract/providers.ts](../../src/contract/providers.ts) 与 [src/contract/types.ts](../../src/contract/types.ts) 为准；端口定义在 [src/catalog/ports.ts](../../src/catalog/ports.ts)；领域包边界见 [ADR-0008](../adr/0008-domain-package-layout.md)；运行期服务形态见 [ADR-0004](../adr/0004-runtime-cordis-service-base.md)。

## createNodeFileSystem

### 1. 一句话职责

`createNodeFileSystem` 创建基于 `node:fs/promises` 的 `AgentFileSystem` 端口实现，用作宿主没有挂载 `fs` 服务时的读面后端；它只负责目录枚举、UTF-8 文本读取与存在性查询，不解析 agent 文档，也不查找根。

### 2. 定义 / 入口

- **实现**：`src/providers/fs/node.ts`；经文件系统适配器窄入口 `src/providers/fs/index.ts` 导出。
- **返回契约**：`AgentFileSystem`（`src/catalog/ports.ts`）。
- **配对实现**：宿主后端 `createHostFileSystem`（`src/providers/fs/host.ts`）、测试内存后端 `test/support/memory.ts`；缺席归一化共用 `src/providers/fs/absence.ts`。
- **消费方式**：由宿主注入 `FileSystemDependencies.nodeFileSystem`，或作为 `resolveFileSystem` 缺失时的回退；发现与别名服务在每次使用时取端口。

### 3. 行为契约

- `listDirectory`：通过 `readdir` 读取直接子项，使用 `withFileTypes` 取得类型并经 `dirKind` 归一为 `AgentDirEntry`；不排序、不递归。路径不存在或后端报告“不是目录”等缺席错误时返回 `undefined`。
- `readTextFile`：用 UTF-8 读取普通文件；缺席路径或非普通文件返回 `undefined`。传入 `AbortSignal` 时将其交给 `readFile`。
- `pathExists`：通过 `access` 判断路径存在（文件或目录皆可）；存在返回 `true`，任何异常都返回 `false`，让根查找可以继续。
- **缺席归一**：`ENOENT`、`ENOTDIR`、`EISDIR` 等通过 `absentAs` 折为 `undefined`，不是错误。
- **取消**：目录枚举在 `readdir` 完成后调用 `signal?.throwIfAborted()`；文件读取把 signal 传给 Node。取消以 `AbortError` 呈现。

### 4. 不变量与状态 / 生命周期

- 无缓存、无状态；每次调用都反映调用时的文件系统状态。
- 不改变路径语义：路径按宿主路径直接传给 Node，不在此处做 `resolve`、`join` 或根推断。
- 只读：不创建、写入、重命名或删除文件；写路径由独立的 `ControlFileSystem` 与 `createNodeControlFileSystem` 承担。
- `pathExists` 的 false 既可能表示不存在，也可能表示无法访问或其它错误，这是为了让向上查找及空根处理具软失败语义；调用方不应据此区分具体原因。

### 5. 错误与失败语义

- 缺席路径、非目录、非普通文件统一返回 `undefined` 或 `false`，不抛错。
- 非缺席的 I/O、权限或后端错误 reject 并冒泡；不会被 `absentAs` 吞掉。
- `AbortSignal` 已取消时 reject `AbortError`；`pathExists` 没有接入 signal，所有异常都收敛成 `false`。

### 6. 扩展点

- 替换文件系统后端时实现 `AgentFileSystem` 并通过 `FileSystemDependencies` 注入；若属宿主服务，使用 `createHostFileSystem` 的适配方式而不是改 Node 实现。
- 不要在此端口增加递归、写入、锁或内容解析；端口刻意保持最小，以复用同一套 catalog 扫描算法。
- 新增缺席错误码时修改 `src/providers/fs/absence.ts`，让 Node 与宿主适配器保持一致。

### 7. 示例或测试指针

- 调用方：`src/dsh/host/core.ts`（构造 fallback 端口）、`src/catalog/discovery.ts`、`src/catalog/alias-registry.ts`。
- 测试：[test/discovery.test.ts](../../test/discovery.test.ts)（读面与缺席语义）、[test/alias-registry.test.ts](../../test/alias-registry.test.ts)（层读取）、[test/source-provider.test.ts](../../test/source-provider.test.ts)（与内存端口的一致性）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · 发现根](../learn/README.md#发现根)
- [providers README](../providers/README.md)、[catalog README](../catalog/README.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## createAgentProviders

### 1. 一句话职责

`createAgentProviders` 返回 `ctx.agentProviders` 的 plain-object 成员注册表：维护来源 provider 的注册、重复约束、按 `rank` 排序的列举和变更通知；它不解析文档、不合并层，也不判断 trust。

### 2. 定义 / 入口

- **实现**：`src/providers/registry.ts`；经 providers 域公共入口 `src/providers/index.ts` 导出。
- **契约**：`AgentProviders`、`AgentSourceProvider`、`ProviderControl`（`src/contract/providers.ts` 与 `src/contract/types.ts`）；`SERVICE_API_VERSION` 也在契约中定义。
- **消费方**：宿主 `src/dsh/host/core.ts` 创建并 provide；`src/catalog/discovery.ts` 注入并消费 `listAgentProviders` / `onChange`；宿主 provider 行 `src/dsh/host/providers.ts` 通过它注册根。

### 3. 行为契约

- 返回对象的 `apiVersion` 固定为 `SERVICE_API_VERSION`（当前为 1）；它不是 Cordis `Service` 子类，而是注入用的 plain object。
- `registerAgentProvider(create)`：先构造独立的 `AbortController` 与 `ProviderControl`（`signal` 与 `invalidate`），再把该 control 传给工厂函数。工厂返回 provider 后检查重复：`id` 已存在或 `source` 已被其他 provider 占用时，先 abort 该 controller 再抛出错误；provider 不加入列表，也不触发通知。工厂自身抛错直接冒泡，同样不注册。
- 注册成功时把 provider 加入列表并触发 `onChange`；返回一个 disposer。disposer 若找到该 provider 则移出列表、abort 其 signal、并触发 `onChange`；可重复调用且不抛错（重复调用仍会 abort 并通知）。
- `listAgentProviders()` 每次返回新数组，按 `rank` 升序排列；同 rank 保持注册顺序。调用方修改返回数组不会影响内部成员。
- `onChange(listener)` 注册无参回调，返回退订函数；通知时遍历监听器副本，因此回调中增删监听器不会破坏本轮遍历。
- 下列动作都触发 `onChange`：成功注册、disposer 注销、任意 provider 的 `control.invalidate()`。`invalidate` 绑定到同一 `notify`，因此它只广播“数据已变”的信号，不清空注册表、不修改 provider 自身状态；消费方（如 agent registry）收到后清自己的扫描缓存。

### 4. 不变量与状态 / 生命周期

- 成员关系只有一份：`id` 与 `source` 各自全局唯一；`rank` 与 `trust` 是 provider 的声明属性，注册表不重新解释。
- 注册顺序用于同 rank 的稳定次序；`listAgentProviders` 的结果是当时成员的快照。
- 每次注册的 `ProviderControl.signal` 与 provider 生命周期绑定：注销或重复注册被拒绝时 abort；已注册 provider 可在自己的 signal 上响应清理。
- `control.invalidate()` 是数据变更通知而非成员变更，所有监听者共享同一通知通道；没有 watcher、自动刷新或内部缓存。
- 退订函数只移除对应 listener，重复退订无副作用。

### 5. 错误与失败语义

- 重复 `id`：抛错说明该 provider id 已注册；重复 `source`：抛错说明该来源已由另一个 provider 提供。两种失败都会 abort 刚创建的 control，防止已运行的工厂泄漏活跃 signal。
- 工厂函数抛错：错误原样冒泡，不发生注册或通知。
- 失败注册不影响既有成员；disposer 重复调用不抛错。
- 监听器抛错不被注册表捕获：异常会从触发通知的调用（注册、注销或 `control.invalidate()`）冒泡，并可能中断本轮对后续监听器的通知；通知本身不把失败包装成返回结果。

### 6. 扩展点

- 新增来源：实现 `AgentSourceProvider` 并通过 `registerAgentProvider` 注册；必须提供唯一 `id`、唯一 `source`、`rank`、`trust`、`origin` 与契约要求的读取方法。
- 需要在数据变化时让下游重扫的 provider 调用自己的 `control.invalidate()`；不要在下游手工维护 provider 列表副本。
- 不要把它改造成 Cordis Service 或加入解析、合并逻辑；需要新增服务形态或扩展契约时先通过 ADR/契约变更。
- 排序冲突用 `rank` 明确表达，不依赖注册先后作为跨 provider 的优先级。

### 7. 示例或测试指针

- 调用方：`src/dsh/host/core.ts`、`src/dsh/host/providers.ts`、`src/catalog/discovery.ts`。
- 测试：[test/providers-registry.test.ts](../../test/providers-registry.test.ts)（注册/注销、重复 id/source、rank 排序、invalidate 与 onChange、退订）、[test/source-provider.test.ts](../../test/source-provider.test.ts)（真实 provider 注册行为）、[test/plugin.test.ts](../../test/plugin.test.ts)（四根与 bundled 根注册）、[test/discovery.test.ts](../../test/discovery.test.ts)（变更后清缓存）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · provider](../learn/README.md#provider)
- [providers README](../providers/README.md)、[contract README](../contract/README.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0004 运行期 Cordis Service 基类](../adr/0004-runtime-cordis-service-base.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## createFileSystemAgentProvider

### 1. 一句话职责

`createFileSystemAgentProvider` 把“列一个根的直接子项 + 读取每个条目的标准 agent 文档”包装成 `AgentSourceProvider`；它是纯来源适配器，不做过滤、分类、frontmatter 解析、rank/trust 决策，也不解析根路径。

### 2. 定义 / 入口

- **实现**：`src/providers/fs/source.ts`（`createFileSystemAgentProvider`、`FileSystemAgentProviderOptions`）；经 `src/providers/fs/index.ts` 导出。
- **契约**：`AgentSourceProvider`、`SourceEntry`、`SourceRead` 来自 `src/contract/providers.ts`；文件系统端口来自 `src/catalog/ports.ts`。
- **宿主使用**：`src/dsh/host/providers.ts` 为四个内容根与 bundled 根分别构造 provider 并注册；根由宿主 `resolveRoot` 注入。

### 3. 行为契约

- 构造选项包括 `id`、`source`、`rank`、`trust`、`origin`、`resolveRoot(projectRoot)` 与 `selectFileSystem()`；返回对象的 `format` 固定为 `'agent-md'`，`apiVersion` 为 `SERVICE_API_VERSION`。
- `listEntries(lookup)`：每次调用先调用 `resolveRoot(lookup.projectRoot)`；返回 `undefined` 表示该 provider 在此查询不参与。随后在**调用时**调用 `selectFileSystem()` 取端口，并用 `lookup.signal` 调用 `listDirectory(root, lookup.signal)`；目录端口返回 `undefined` 时本 provider 也返回 `undefined`。
- 列出的每个 `AgentDirEntry` 映射为 `SourceEntry`：保留 `name` 与 `kind`，路径为 `join(root, name)`，`providerId` 为本 provider 的 `id`；不排序、不筛选目录名、不按文件后缀过滤。
- `readDocument(entry, lookup)`：文档路径由已列出的条目派生，固定为 `entry.path` 下的 `<entry.name>.agent.md`；每次读取重新选择端口，并用 `lookup.signal` 读文本。端口返 `undefined` 时返回 `{ kind: 'missing', path, reason: 'absent' }`；有文本时返回原始文本和路径的 `kind: 'text'` 结果，**不解析 frontmatter**。
- 根由宿主传入：provider 不调用 `findProjectRoot`、不读环境变量、不访问 `homedir`；`selectFileSystem` 允许不同根在每次 list/read 时选择不同后端（例如 bundled 根固定走 Node，用户根走宿主 `fs` 或 Node 回退）。

### 4. 不变量与状态 / 生命周期

- 无缓存、无自有状态；同一 `lookup` 下每次 list/read 都实时走端口。端口选择发生在使用期，可在服务挂载变化后自然切换。
- `lookup.signal` 是契约的一部分，provider 会把它透传给文件系统端口；但当前 agent registry 扫描构造 lookup 时只带 `projectRoot`，因此经由该扫描到达 provider 的 signal 为缺省值，取消由 registry 的查询前后检查负责。
- 文档路径永远从已列出的 `SourceEntry` 派生，不在读取阶段重新猜根，保证 list 与 read 描述同一个候选。
- provider 只声明自己的 `source` / `rank` / `trust` / `origin`；名字冲突、保留名、解析诊断与是否注册由 catalog 的扫描器决定。
- `listEntries` 返回 `undefined` 表示“本次无根/不参与”，与返回空数组不同；缺失文档则是带 `reason` 的 typed miss。

### 5. 错误与失败语义

- 根解析结果为 `undefined` 或目录端口缺席时返回 `undefined`，不抛错；缺标准文档返回 `missing` 数据，不抛错。
- 目录读取、文件读取、端口选择或 `resolveRoot` 的非缺席异常 reject 并冒泡；provider 不把它们吞成空列表。
- 不负责把解析失败转成诊断；catalog 在拿到原文本后才决定 `unparseable-frontmatter` 等语义。

### 6. 扩展点

- 新增根：在宿主 provider 行配置 `id`、`source`、`rank`、`trust`、`origin`、`resolveRoot` 与 `selectFileSystem`，经 `AgentProviders.registerAgentProvider` 注册；优先级由 `rank` 表达。
- 需要不同来源布局时实现新的 `AgentSourceProvider`；文件系统 provider 固定读取 `<name>/<name>.agent.md` 约定。
- 不要在此处提前过滤 `.` 开头目录、检查 kebab 名或解析 frontmatter；这些规则属于 catalog 的唯一扫描路径。

### 7. 示例或测试指针

- 调用方：`src/dsh/host/providers.ts`（注册各根）、`src/dsh/host/core.ts`、[test/support/memory.ts](../../test/support/memory.ts)（测试装配）。
- 测试：[test/source-provider.test.ts](../../test/source-provider.test.ts)（真实目录与换装内存端口、根缺席、缺文档、路径派生）、[test/plugin.test.ts](../../test/plugin.test.ts)（宿主 provider 注册与 rank）、[test/discovery.test.ts](../../test/discovery.test.ts)（经 provider 扫描）、[test/host-wiring.test.ts](../../test/host-wiring.test.ts)（宿主集成）。

### 8. 相关链接

- 概念：[Agent Atelier 的核心概念 · agent-来源](../learn/README.md#agent-来源)
- [providers README](../providers/README.md)、[catalog README](../catalog/README.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0002 目录布局与路径身份](../adr/0002-directory-layout-path-identity.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## createNodeControlFileSystem

### 1. 一句话职责

`createNodeControlFileSystem` 创建基于 `node:fs/promises` 的 `ControlFileSystem` 写端口实现，供 control 的原子提交使用：它在目标目录生成唯一临时名、独占新建、rename 覆盖，并让读取保持 absence 语义。

### 2. 定义 / 入口

- **实现**：`src/providers/fs/write.ts`；经 `src/providers/fs/index.ts` 导出。
- **返回契约**：`ControlFileSystem`（`src/catalog/ports.ts` 的窄子入口）。
- **使用方**：`src/control/write-kernel/writes.ts` 的 `atomicWriteFile` / `commitPlan`、`src/control/write-kernel/registry-edit.ts`；宿主装配把该端口注入 control。
- **依赖**：`node:fs/promises` 的 `mkdir` / `readFile` / `rename` / `rm` / `writeFile` 与 `node:crypto` 的 `randomUUID`；读缺席归一复用 `src/providers/fs/absence.ts`。

### 3. 行为契约

- `readTextFile`：经 `absentAs` 读取 UTF-8 文本；文件缺失或不是普通文件返回 `undefined`，不抛错。
- `ensureDirectory`：`mkdir(..., { recursive: true })`，目标已存在也成功。
- `writeNewFile`：在给定目录拼接 `.commit-<uuid>` 临时路径，用 `writeFile` 的 `wx` 标志独占创建，并应用调用方传入的 mode；返回临时路径。若同名已存在则失败，不覆盖。
- `renameFile`：调用 `rename` 把临时文件移动到目标路径并替换已有目标。
- `removeFile`：调用 `rm` 并设置 `force: true`，缺失文件视为成功；用于提交失败时清理临时文件。
- 临时名唯一性由适配器拥有；mode 由调用方提供，control 固定传 `0o600`。POSIX 上按该 mode 创建，Windows 不保证 POSIX 位模式。

### 4. 不变量与状态 / 生命周期

- 适配器无自有状态；每次调用是直接的 Node I/O。临时文件名随机生成，位于目标目录内，保证与目标同目录以便 rename 替换。
- 独占 `wx` 与 `rename` 覆盖共同构成 control 的原子替换原语；适配器不决定写入顺序、不做读回校验、不重试。
- 读面缺席是数据；写面异常是 Promise reject，由 control 的提交路径统一转为 `WriteReport`。
- 不承诺 fsync、跨目录 rename、锁或并发事务；同一目标上的并发提交由上层策略/冲突检测负责。

### 5. 错误与失败语义

- `readTextFile` 的缺席返回 `undefined`；其它 I/O 错误 reject。
- `writeNewFile` 遇到同名临时文件、权限问题等 reject；`ensureDirectory` / `renameFile` 失败 reject；`removeFile` 对缺失不报错，其它错误 reject。
- control 的 `atomicWriteFile` 捕获端口失败并返回 `io-error`；只要临时文件已创建，后续步骤（含 rename）失败都会尝试 `removeFile` 清理临时文件（清理失败被吞掉）。`commitPlan` 整体不抛异常。
- 端口不接收 `AbortSignal`，取消不在本层处理。

### 6. 扩展点

- 新增写后端：实现 `ControlFileSystem` 并在 `src/providers/fs/index.ts` 暴露；必须保留独占新建、覆盖重命名与缺席读取语义。
- 临时名规则属于适配器，顺序、`0600`、读回校验与清理属于 control；不要在适配器中提前 rename 或校验内容，也不要把临时名策略下沉进 control。
- 变更临时路径格式时同步检查 `src/control/write-kernel/writes.ts` 的验证/清理与平台测试。

### 7. 示例或测试指针

- 调用方：`src/control/write-kernel/writes.ts`、`src/control/write-kernel/registry-edit.ts`、宿主装配的 control 依赖。
- 测试：[test/control-node-write.test.ts](../../test/control-node-write.test.ts)（临时名、`wx`、rename、absence）、[test/control-core.test.ts](../../test/control-core.test.ts)（提交失败与清理）、[test/platform/posix.test.ts](../../test/platform/posix.test.ts)（`0600`）、[test/platform/windows.test.ts](../../test/platform/windows.test.ts)（平台差异）。

### 8. 相关链接

- 概念：[编辑与写回 · 写入计划](../learn/writing.md#写入计划)
- [providers README](../providers/README.md)、[control README](../control/README.md)、[catalog README](../catalog/README.md)
- [src/control/AGENTS.md](../../src/control/AGENTS.md)、[src/contract/AGENTS.md](../../src/contract/AGENTS.md)
- [ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)
