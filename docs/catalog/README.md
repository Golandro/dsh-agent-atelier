# Catalog：发现与目录读面

状态：**写实**（2026-12-30）。

这一页写给改动 agent 发现、agent 文档读取或 registry.yaml 读取的人：读面的两个服务面在这里，写面与解析后的使用在别处。实现落点、符号清单与测试 seam 见 [src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)。

## 职责

本域只有一件职责：**把来源适配器交来的原始条目变成冻结的读模型**。它拥有发现、文档解析、registry 层读取、两层的合并与 roots；它不解析模型链、不组装提示词、不落盘、不碰宿主上下文。

## 概念地图

- **发现与身份**：Agent 文档、Agent 目录（agent-name）、发现根、Agent 注册表、预置技能、默认 Agent——把发现根里的 agent 目录读成 Agent 注册表可查询的定义。
- **模型与别名**：模型条目（model entry）、别名（alias）、别名注册表（alias registry）、层（layer）、生效声明（effective declaration）、Dsh-default——registry.yaml 的真实模型条目、纯指针别名与跨层合并语义。
- **写落点与组键纯叶子**：模型落点（model landing）、组键校验（group key）——与 `modelGroupOf` 同域的纯函数（#308 自 write-kernel 迁入 catalog 公共入口）：`modelLandingOf` / `isReadOnlyModelEntry` 与 `MAX_GROUP_KEY_LENGTH` / `groupKeyProblem`，无 I/O，供写面、模型组子包、组写与读投影共用。W4 终态（#310）确认四个纯叶子最终归 catalog，`control` 的 `write-kernel` / `model-group` / `policy-management` 子包与父层写面 / 投影只经 `src/catalog/index.ts` 单向消费，摘要规则与内容令牌规则不变。
- **校验信号**：诊断、发现（finding）——不阻断启动的问题记录与面向可修的信号。
- **提示词摘要**：提示词载荷（prompt payload）、摘要状态（digest state）、分块摘要 / chunk ETag、entry ETag（条目摘要）——提示词载荷是参与摘要的正文输入（Agent 去 frontmatter 正文或模型生效 `sysPrompt`），其 BLAKE3 双 ETag 以加载代际保存在两个注册表内，供其他域只读消费；同一 helper 另导出 `contentTokenOf`，对 control 读面传入的规范 JSON 清单做 BLAKE3 输出 `b3s:` 内容令牌，字段分类仍归 control。

## 心智模型与不变量

- **缺席是数据**：根不存在、文件缺失、目录不是目录，都以 `undefined` / `false` 表达，不抛错；registry 缺层投影为空层，`AliasRegistryLayerSnapshot.fileExists` 在同一次 memoised load 里 additive 记录文件是否存在（缺失 `false`、存在或整层弃用 `true`），不改变 `present` / `dropped` 旧语义与合并优先级。
- **一层全读或全丢**：registry.yaml 的语法错误汇总为 `unparseable-registry`，schema 错误各报一条 `invalid-registry`；坏层不半合并，诊断与层投影一起交给调用方。
- **rank / trust 来自 provider 声明**：按 provider 的 `rank` 升序，第一个认领 agent 名的来源胜出；trusted 根上的硬错误抛 `AgentDocumentError`，非 trusted 的硬错误只是一条诊断，`unexpected-id` / `no-model-order` 是可见的软诊断。
- **合并面即生效面**：两层按层序合并，首次出现的名字胜出，同名最多一条；`layers` 保存被遮蔽的声明只供 UI 展示层间阴影，任何消费方不得自己按层重算。
- **built-in `dsh-default` 是加载期快照**：它跟随宿主提供的默认 provider/model 对；找不到匹配条目时合成一个 `dsh-default` 模型，保证指针永远指向一个 model entry。只有 `invalidate(key?)`（按作用域 key 或全清）会重读默认对。
- **modelGroup 折叠**：某个 group 任一 entry 声明 `available: false`，合并后的整组读作 false；引擎仍是逐 entry 判断。
- **组键单源**：`modelGroup ?? modelName` 由公共 helper `modelGroupOf` 唯一实现，装载期折叠与 control 关系投影都复用它，不在调用方各写一份默认规则；策略管理器的模型提示词组态核心同样以它为唯一组键规则。
- **组态与动态层**：模型提示词组态核心归 `src/control/model-group/`（#308 子包），复用本域的 `aliasRegistryLayers` 与 `modelGroupOf`；内置通用管理器的动态层 v1 映射现有 `project-dsh` / `user-dsh` 两个层来源（组态文件与 `registry.yaml` 同目录的 `model-groups.yaml`），不改变 / 泛化 catalog 的层来源模型（`ALIAS_REGISTRY_LAYER_SOURCES` 仍是唯一层表）。
- **项目根先验存在**：`findProjectRoot` 先核对起点目录存在，不存在返回 `undefined`（不因祖先 `.git` 误报、也不回退请求目录）；两个 registry 把无项目根当作只扫用户层 / 只读全局层，读面与写面共用这一结果。
- **没有 watcher**：首次查询按项目根记忆，provider 的 register / unregister / invalidate 会清缓存；并发查询共享在途加载，失败的加载不缓存。
- **提示词摘要随读取代际**：Agent 原始正文（不含 frontmatter）恒有摘要（空正文 = 0 字节单 chunk）；模型生效 `sysPrompt` 缺失或空串 = 无 chunks / 无 entry ETag；摘要状态只在进程内按作用域 key 随加载代际保存，不落盘、无 watcher、不以 mtime/stat 判新鲜，按 key 失效 / 写成功 / 全清 `invalidate()` / 重启后由内容重建，缺失 / 损坏 / 版本不匹配丢弃重算且不导致读写失败；其他域只读结果上的 `digests`，不自行计算或维护状态（[ADR-0015](../adr/0015-blake3-prompt-digest.md)）。
- **读面令牌规范化**：`contentTokenOf` 按 JSON 语义规范化清单：对象键按码元排序、数组保序、对象里值为 `undefined` 的属性省略、数组里的 `undefined` 变 `null`；非有限数、函数 / symbol / bigint / undefined 顶层值与循环引用显式抛 `DigestError`，不产出空令牌；哈希后端由 `src/catalog/digest.ts` 唯一持有。

## 何时用 / 何时不用

- **何时用**：改动 agent 发现、发现根解析、agent 文档读取、registry.yaml 层读取 / 合并、两个注册表服务面或文件系统端口时。
- **何时不用**：模型链解析归 resolve，提示词规划归 assembly，编辑提交与落盘归 control，服务接线与宿主生命周期归 dsh/host；本域不提供 YAML 库或文件写入。去哪找细节：逐文件职责、符号契约与测试 seam 见 [src/catalog/AGENTS.md](../../src/catalog/AGENTS.md)；分层裁决见 [ADR-0008](../adr/0008-domain-package-layout.md)。

## 公共入口与链接

- `src/catalog/index.ts`：跨域读取的唯一入口，导出两个注册表服务、文档读器、registry 读器、roots 与少量类型。
- 公共 helper：`modelGroupOf` 导出 `modelGroup ?? modelName` 的单源组键规则，供 catalog 自身与 control 关系投影共用。
- 公共 helper：`modelLandingOf` / `isReadOnlyModelEntry`（`src/catalog/model-entry.ts`）与 `MAX_GROUP_KEY_LENGTH` / `groupKeyProblem`（`src/catalog/group-key.ts`）经 `src/catalog/index.ts` 导出（#308）；模型写落点与组键校验纯函数只此一处，control 写面 / 组写 / 模型组子包 / 读投影不再各留一份。
- 公共 helper：`contentTokenOf`（经 `src/catalog/index.ts` 导出）给读面清单令牌提供 BLAKE3 原语，control 的 `read-manifest.ts` 只负责字段分类与提示词代位，不自行散列。
- `src/catalog/ports.ts`：显式窄子入口，只给文件系统端口类型。providers 与 dsh/client 只需要端口，不需要整个 catalog，所以矩阵为它们开的是这个入口而不是 index。
- **提示词摘要投影**：由私有 `src/catalog/digest.ts` 用唯一第三方运行期依赖 `@napi-rs/blake-hash` 1.4.0（仅服务端 Node ≥24，静态导入一次）计算；矩阵只放行该 helper 引用此依赖，浏览器/客户端不可达；`AgentDefinition.digests` 与 `ModelDefinition.digests` 随注册表只读结果暴露，其他域不得自行计算或保存摘要状态。
- 链接：[catalog 开发说明](../../src/catalog/AGENTS.md)、[ADR-0015 摘要与内容令牌](../adr/0015-blake3-prompt-digest.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0005 文本手术](../adr/0005-text-surgery-serialization.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
