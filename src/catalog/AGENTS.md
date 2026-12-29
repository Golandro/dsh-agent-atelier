# catalog 开发说明

先读 [docs/catalog/README.md](../../docs/catalog/README.md) 的概念地图与公共入口。

## 本模块定位

发现与目录读面：把来源适配器交来的原始条目变成冻结的读模型，拥有发现、文档解析、registry 层读取、两层合并与 roots；不解析模型链、不组装提示词、不落盘、不碰宿主上下文。

依赖方向：矩阵给 catalog 的允许面是 contract、yaml 和 `node:path` / `node:os`；没有 `node:fs`，没有 Cordis。唯一第三方运行期依赖是 `@napi-rs/blake-hash` 1.4.0（服务端 Node ≥24），矩阵收窄为只允许私有摘要 helper `src/catalog/digest.ts` 静态导入一次；其他 catalog 文件、客户端/浏览器链一律拒绝。文件 I/O 全部经注入的 `AgentFileSystem`，由 provider 或 Node adapter 实现；catalog 直接发出的文件调用只有项目根走查时的 `pathExists` 探测。消费方向有两级：

- `src/control` 与 `src/dsh/host` 经 `src/catalog/index.ts` 读两个注册表、读器与 roots；control 的 compose / commit 与 registry 编辑复用同一套读器与合并规则，不另写 YAML 实现。
- `src/providers` 与 `src/dsh/client` 的 catalog 读取面被矩阵限定为 `src/catalog/ports.ts`。当前 `src/providers/fs/` 的适配器确实只从 ports 取 `AgentFileSystem` / `ControlFileSystem`；`src/dsh/client/chunk-contracts.ts` 此刻只引用 contract，ports 是它日后需要文件端口时的唯一入口。
- 反向依赖不存在：catalog 不 import resolve、providers、assembly、control、dsh。发现需要的 `AgentProviders` 是**接口注入**，不是 import 实现。

深模块（`src/catalog/lazy-load.ts`、`AgentDocumentError` 等）不跨域暴露；`modelGroupOf`、`modelLandingOf` / `isReadOnlyModelEntry`、`groupKeyProblem` / `MAX_GROUP_KEY_LENGTH` 是组键、模型落点与组键校验的单源纯叶子（#308 后两者自 write-kernel 迁入，W4 终态 #310 确认最终归 catalog），随 `src/catalog/index.ts` 跨域导出；跨域只用 `src/catalog/index.ts` 与 `src/catalog/ports.ts` 两个面。control 的 `write-kernel` / `model-group` / `policy-management` 子包与父层写面 / 投影只经 `src/catalog/index.ts` 消费这些纯叶子，不复制缺省、只读或校验规则。

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵与 anchors）。
- `pnpm run typecheck`：单独检查跨域签名漂移。

## 关键符号与落点

| 文件 | 职责 | 是否跨域可见 |
| --- | --- | --- |
| `src/catalog/discovery.ts` | 按 provider 注册表扫描、分类、rank/trust 合并，提供 `AgentRegistry` 服务面 | 是（index） |
| `src/catalog/registry.ts` | 同步的内存定义容器：`size` / `register` / `list` / `get` | 是（index） |
| `src/catalog/frontmatter.ts` | agent 文档的 fence 切分与最小 YAML 子集读器 | 是（index） |
| `src/catalog/registry-file.ts` | 单层 registry.yaml 的校验读器、`DEFAULT_ALIAS_NAME` | 是（index） |
| `src/catalog/alias-registry.ts` | 两层加载与合并、built-in `dsh-default`、分层投影（含 additive `fileExists` 文件存在事实，同次 load 产出）、纯检查 | 是（index） |
| `src/catalog/model-entry.ts` | 模型条目写落点 / 只读谓词纯叶子（#308 自 write-kernel 迁入）：`modelLandingOf` / `isReadOnlyModelEntry` / `ModelLandingReadOnlyReason`，只 type 引 contract，无 I/O | 是（index） |
| `src/catalog/group-key.ts` | 组键校验依赖自由纯叶子（#308 自 write-kernel 迁入）：`MAX_GROUP_KEY_LENGTH` / `groupKeyProblem` | 是（index） |
| `src/catalog/roots.ts` | 项目根走查与两个 home 的解析 | 是（index） |
| `src/catalog/ports.ts` | 读 / 写文件系统端口与依赖注入形状 | 是（ports 子入口） |
| `src/catalog/digest.ts` | BLAKE3 摘要 helper：`b3s:` 双 ETag 公式、多 chunk 组装、进程内摘要状态与损坏重建、失败显式抛错；并从 index 导出 `contentTokenOf`（配合 `canonicalManifestJson` 给 control 读面算规范 JSON 内容令牌），其余能力仍私有 | 仅 `contentTokenOf`（经 index） |
| `src/catalog/lazy-load.ts` | 两个注册表共享的按项目根懒加载与失效 | 否 |

| 符号 | 落点 | 契约 |
| --- | --- | --- |
| `createAgentRegistryService` | `src/catalog/discovery.ts` | 注册 `agentRegistry` 的读模型：`list` / `get` / `diagnostics` / `invalidate(key?)`；首次查询按项目根扫描并记忆，lazy memo 与 digestStates 都按作用域 key（解析后的 projectRoot 或用户全局 `''`）持有；`invalidate(key)` 只清该 key，省略为全清入口 |
| `createAgentRegistry` | `src/catalog/registry.ts` | 同步容器，供内存测试与扫描结果落地；服务面没有 `size` 是刻意的 |
| `parseAgentDocument` | `src/catalog/frontmatter.ts` | 文档文本 → typed frontmatter + body；已知键来自 yaml 字段表，另加 legacy `model` |
| `splitAgentFence` | `src/catalog/frontmatter.ts` | 保留 opening / frontmatterText / closing / body 原始字节，供写面逐字节重组 |
| `readRegistryLayer` | `src/catalog/registry-file.ts` | 单层 registry.yaml → `models` / `aliases`，或整层拒绝与全部失败原因 |
| `DEFAULT_ALIAS_NAME` | `src/catalog/registry-file.ts` | `dsh-default`；在 models / aliases 两张表里都保留，用户声明它是校验错误 |
| `createAliasRegistryService` | `src/catalog/alias-registry.ts` | 注册 `aliasRegistry`：`snapshot` / `layers`（每层带 `fileExists`）/ `getAlias` / `getModel` / `diagnostics` / `invalidate(key?)`；lazy load 与 digestStates 按作用域 key 持有，按 key 清理或全清 |
| `aliasRegistryLayers` | `src/catalog/alias-registry.ts` | 每项目根的层路径表（workspace 优先、global 其次），写面按 source 找落点 |
| `inspectAliasRegistry` | `src/catalog/alias-registry.ts` | 纯检查：unknown alias / unknown model target / raw escape / fan-in / pool 混合；只产出 finding，不 throw |
| `modelGroupOf` | `src/catalog/alias-registry.ts` | 组键单源 helper：`modelGroup ?? modelName`；装载期折叠、control 模型组纯核心与写面 `effectiveGroupMembersOf` 共用，不在调用方复制缺省规则 |
| `modelLandingOf` / `isReadOnlyModelEntry` | `src/catalog/model-entry.ts` | 模型条目写落点 / 只读原因（`built-in` / `missing-path`）纯叶子；写内核规划、组可用性、视图与提示词继承投影共用，`isReadOnlyModelEntry` 经 `src/control/index.ts` 保持既有导出名 |
| `groupKeyProblem` / `MAX_GROUP_KEY_LENGTH` | `src/catalog/group-key.ts` | 组键校验单源（空 / 超 4096 / 含 NUL 拒绝）；write-kernel registry 规划、组写、组可用性与模型组子包共用 |
| `findProjectRoot` | `src/catalog/roots.ts` | 从 cwd 向上找最近的 `.git`，找不到回退 cwd；起点 cwd 不存在返回 `undefined`（不因祖先 `.git` 误报，registry 只扫用户层） |
| `resolveDshHome` / `resolveAgentsHome` | `src/catalog/roots.ts` | 显式路径 > 环境变量（`DSH_HOME` / `DSH_AGENTS_HOME`）> 默认 home；支持 `~` |

端口面由 `src/catalog/ports.ts` 定义：`AgentDirEntry`、`AgentFileSystem`、`FileSystemDependencies`（Node 回退、宿主 `fs` 解析器与 warn 汇），以及写面用的 `ControlFileSystem`。端口是**原语**：唯一性、原子性与权限策略由 control 的提交序列拥有，catalog 不替它决定。

提示词摘要契约在 [src/contract/digests.ts](../contract/digests.ts)（`b3s:` 前缀、32 字节、槽位 0、`PromptDigests`）；`AgentDefinition.digests` 恒有，`ModelDefinition.digests` 仅对生效 `sysPrompt` 存在时出现。摘要状态由两个注册表按作用域 key（解析后的项目根或用户全局 `''`）与加载代际保存在进程内（无磁盘、无 watcher、不以 mtime/stat 判新鲜）；按 key 的 `invalidate(key)` / 全清 `invalidate()` / provider 变更 / 失败的 load 清除对应状态，缺失、损坏或版本不匹配的记录由 payload 重建。其他域只读定义上的 `digests`，不得自行计算或维护摘要状态（[ADR-0015](../../docs/adr/0015-blake3-prompt-digest.md)）。

## 测试 seam

- `test/registry.test.ts`：同步容器的注册、替换、列表与按名查找。
- `test/discovery.test.ts`：四根扫描、provider rank / trust、诊断分类、项目根走查、懒加载与按作用域 key 的失效（用户全局 `''` / 各项目互不影响、全清入口）；用真实临时目录与注入端口各测一遍。
- `test/frontmatter.test.ts`：fence 切分、已知键形状、引号 / 注释 / literal block / flow / block 序列、未知键保留、不可表达构造的诊断。
- `test/registry-file.test.ts`：模型与 alias 两张表的 schema、布尔、重复名、未知字段、整层拒绝与失败聚合。
- `test/alias-registry.test.ts`：workspace 覆盖 global、built-in 与合成、分层投影与 `fileExists` 存在事实、两个诊断码、findings 的纯判定、按作用域 key 的失效隔离。
- `test/source-provider.test.ts`：文件系统 provider 对着 `AgentFileSystem` 端口的行为；同一算法能换内存端口测试。
- `test/catalog-digest.test.ts`：官方 35 组 BLAKE3 向量、本仓提示词金标、多 chunk 组装 / 重复块 / 顺序敏感、UTF-8 / CRLF、摘要状态复用与缺失 / 损坏 / 版本不匹配重建、注册表加载代际与无写盘副作用、缺平台二进制 / 加载失败 / 不支持平台的失败关闭，以及依赖声明。

## 不做的事

- **不引 YAML 库**：不 import `js-yaml` / `zod`，不解析整份 YAML；只读 agent 文档与 registry.yaml 需要的最小子集。
- **不直接碰 `node:fs`**：文件访问只经注入端口；providers 拥有 Node / host `fs` 的选择策略。
- **不认识宿主上下文**：不 import Cordis，不读 `ctx`，不注册服务；服务接线在 dsh/host。
- **不做模型链解析或组装**：链解析归 resolve，提示词规划归 assembly，写盘归 control。
- **不写文件**：editor / registry 编辑使用本域读器与 `src/yaml/` 的手术规则，但提交序列与落盘是 control 的职责。
- **不做 watcher / 轮询**：失效只能由 `invalidate(key?)`（按作用域 key 或全清）或 provider 变更触发，不做文件监听；摘要不以 mtime/stat 判新鲜。
- **不落盘摘要、不做第二实现**：摘要状态只在进程内随加载代际存在，不写摘要文件、不做 CV/中间节点/盐；只用 `@napi-rs/blake-hash` 1.4.0 普通 hash 模式，不回退 WASM/纯 JS/第二后端，失败显式抛错而非产出空 ETag。
- **不算摘要于本域之外**：其他域不得 import 摘要 helper、维护摘要状态或自行实现 BLAKE3；只读 `AgentDefinition.digests` / `ModelDefinition.digests`。
- **不判断环境策略**：四个根的路径、home 覆盖与 provider 注册顺序由 dsh/host 组装，catalog 只消费解析好的根。

## 改动时同提交更新的文档

- [docs/catalog/README.md](../../docs/catalog/README.md)：职责、概念地图、不变量或公共入口变化时同步。
- [docs/README.md](../../docs/README.md)：能力域表、子入口清单或索引变化时同步。
- [ADR-0015](../../docs/adr/0015-blake3-prompt-digest.md) 与 [docs/agents/digest-verification.md](../../docs/agents/digest-verification.md)：摘要公式、依赖、状态边界或验证矩阵变化时同步。
- 对应 `scripts/checklist/matrix.mjs`、`scripts/checklist/self-test.mjs` 与 `scripts/bench-digest.mjs`：依赖面、矩阵或基准变化时同步。
