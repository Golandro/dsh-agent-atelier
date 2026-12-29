# contract 开发说明

先读 [docs/contract/README.md](../../docs/contract/README.md) 的概念地图与公共入口。

## 本模块定位

跨域冻结契约域：只承载跨域类型与字面量常量，没有运行时逻辑、解析、I/O 或宿主类型。依赖方向为零：目录外一律不可 import，包内仅允许 type-only 互相引用；`src/yaml/`、`src/catalog/`、`src/resolve/`、`src/providers/`、`src/assembly/`、`src/control/`、`src/client/`、`src/dsh/` 的矩阵行都把 `src/contract/index.ts` 列为允许入口。由于没有运行时 import，没有 `node:*`、`@deepseek-ai/*`、React / DOM，浏览器翼可安全引用契约类型。

公共入口 `src/contract/index.ts` 按以下模块 re-export（清单以该入口的 export 为准）：

| 文件 | 承载 |
| --- | --- |
| `src/contract/types.ts` | 目录读面、alias / model 注册表、模型链解析与失败台账的 DTO（层来源类型见 `layers.ts` / `registry-layers.ts`） |
| `src/contract/layers.ts` | 发现根的层优先级：全仓唯一的 rank 表（`AgentSource` 从表键派生） |
| `src/contract/registry-layers.ts` | registry 层来源的固定顺序表：派生 `AliasRegistryLayerSource` / `AliasRegistrySource` |
| `src/contract/registry-query.ts` | 关系投影查询值域的四张有序表：`REGISTRY_SPACES` / `REGISTRY_KINDS` / `REGISTRY_VIEW_SORTS` / `REGISTRY_VIEW_DIRECTIONS` |
| `src/contract/assembly.ts` | 组装规划、注册 sink 的窄切片与 `AgentAssembly` 基础面 |
| `src/contract/prompt-preview.ts` | 系统提示词预览的分段视图 DTO（来源 / 段 / 组 / 诊断 / 段内块视图）与固定来源顺序 |
| `src/contract/prompt-preview-route.ts` | 预览读面的线上契约：请求 / 回答、降级档、渲染信封与处理器类型 |
| `src/contract/providers.ts` | provider 契约、`AgentProviders` 服务面与 `SERVICE_API_VERSION` |
| `src/contract/service-keys.ts` | 四个服务 key 常量 |
| `src/contract/locale.ts` | 翻译座位 / 字典的泛型形状（无运行时值） |
| `src/contract/diagnostics.ts` | 诊断键闭集与 wire 键化载荷形状 |
| `src/contract/digests.ts` | 提示词摘要契约：`DIGEST_ETAG_PREFIX` / `DIGEST_BYTE_LENGTH` / `PROMPT_CHUNK_SLOT` 与 `PromptChunkDigest` / `PromptDigests` / `PromptResourceId` / `WriteReportDigest`（`AgentDefinition.digests` 恒有、`ModelDefinition.digests` 仅在生效 `sysPrompt` 存在时；计算归 catalog，写报告摘要投影归 control，见 ADR-0015） |
| `src/contract/management.ts` | 资源管理归属与组态契约：`RESOURCE_KINDS` / `RESOURCE_SCOPES` / `OWNER_KINDS`、`ResourceIdentity` / `ResourceOwner` / `ResourceDeclaration`、`PolicyManager` / `PolicyManagers` / `POLICY_MANAGERS_SERVICE` / `MANAGEMENT_API_VERSION` / 能力位与操作要求表、`GroupSelectionRecord` / `GroupSelectionState` / `GroupSelectionResolution`、`GroupSelectionListInput` / `GroupSelectionListEntry`（`PolicyManager.listGroupSelections` 只读列举）、`PolicyManagerResult` 与 `ManagementDiagnostic`（纯类型与数据表，无实现） |

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过；改动契约后据此验证。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵与 anchors）。
- `pnpm run typecheck`：单独检查签名漂移；跨域签名变化会在这里暴露。

## 关键符号与落点

按符号族看，不按文件猜：

| 符号族 | 落点 | 代表符号 |
| --- | --- | --- |
| 目录读面 | `src/contract/types.ts` | `AgentDefinition`、`AgentRegistry`、`AgentDiagnostic`、`AgentOrigin`、`AgentLookupOptions`（`AgentSource` 在 `layers.ts`） |
| 层优先级 | `src/contract/layers.ts` | `AGENT_SOURCE_RANK`（宿主 provider 注册、查询求值器、列表层列共用；`AgentSource` 是键联合） |
| registry 层来源 | `src/contract/registry-layers.ts` | `ALIAS_REGISTRY_LAYER_SOURCES`、`ALIAS_REGISTRY_SOURCE_ORDER`、`AliasRegistryLayerSource`、`AliasRegistrySource`（catalog / control / wire / client 共用） |
| 查询值域 | `src/contract/registry-query.ts` | `REGISTRY_SPACES`、`REGISTRY_KINDS`、`REGISTRY_VIEW_SORTS`、`REGISTRY_VIEW_DIRECTIONS`（control / dsh 共用，类型在 `src/control/registry-view.ts` 从表派生） |
| alias / model 读面 | `src/contract/types.ts` | `AliasRegistry`、`AliasRegistrySnapshot`、`AliasRegistrySourceRef`、`AliasRegistryLayerRef`、`ModelDefinition`、`AliasDefinition`、`AliasFinding` |
| 提示词摘要契约 | `src/contract/digests.ts` | `DIGEST_ETAG_PREFIX`、`DIGEST_BYTE_LENGTH`、`PROMPT_CHUNK_SLOT`、`PromptChunkDigest`、`PromptDigests`、`PromptResourceId`、`WriteReportDigest`（`b3s:` 线格式；HTTP 加引号只在传输层；`WriteReportDigest` 仅用于 RPC/旧兼容 `WriteReport.digests`） |
| 资源管理归属与组态 | `src/contract/management.ts` | `ResourceIdentity`、`ResourceOwner`、`ResourceDeclaration`、`PolicyManagerRef`、`HostResourceState`、`RESOURCE_KINDS`、`RESOURCE_SCOPES`、`OWNER_KINDS`、`PolicyManager`、`PolicyManagerCapabilities`、`PolicyManagers`、`POLICY_MANAGERS_SERVICE`、`MANAGEMENT_API_VERSION`、`GENERIC_MANAGER_ID`、`POLICY_MANAGER_REQUIRED_CAPABILITIES`、`GroupSelectionMode`、`GroupSelectionDefaultMode`、`GroupSelectionRecord`、`GroupSelectionState`、`GroupSelectionResolution`、`GroupSelectionListInput`、`GroupSelectionListEntry`、`PolicyManagerResult`、`ManagementDiagnostic`、`UnlinkedCause` |
| 模型链与台账 | `src/contract/types.ts` | `ChainResolutionInput`、`ChainResolutionReport`、`ChainResolution`、`ModelRoute`、`RouteObservation`、`RouteHealth` |
| 组装面 | `src/contract/assembly.ts` | `AssemblyPlan`、`AssemblySection`、`AssemblySession`、`AgentAssembly`、`PromptSection`、`SystemPrompt` |
| 预览分段视图 | `src/contract/prompt-preview.ts` | `PromptSourceId`、`PROMPT_SOURCE_ORDER`、`PromptSegment`、`PromptSourceGroup`、`PromptSegmentsView`、`PromptShadow`、`PromptPart`、`PromptSegmentParts` |
| 预览读面 | `src/contract/prompt-preview-route.ts` | `PromptPreviewResponse`、`PromptPreviewView`、`PromptPreviewHandler`、`PromptPreviewTier`、`PromptPreviewDegradation`、`PROMPT_PREVIEW_SIDE_EFFECTS` |
| provider 面 | `src/contract/providers.ts` | `AgentProviders`、`AgentSourceProvider`、`SourceEntry`、`SourceRead`、`ProviderControl` |

`ChainResolutionContext`、`ChainItemEffort`、`SupportedEfforts` 是解析引擎的**注入上下文**，定义在 `src/resolve/model-chain.ts`，不在 contract；contract 只放跨域传递的输入、结果与报告。`FrontmatterField` 联合定义在 `src/contract/types.ts`，可编辑字段的运行时表在 `src/yaml/frontmatter-fields.ts`。

### 不在本域的形状

跨域边界容易放错的几组 DTO：

- **写面与客户端**：`ControlCore` 在 `src/control/core.ts`，`ControlClient` 在 `src/control/client-contract/call-contract.ts`，`DocumentEdit` 在 `src/control/document/types.ts`，`RegistryEdit` 在 `src/control/write-kernel/registry-edit-contract.ts`，`WriteReport` 在 `src/control/write-kernel/write-contract.ts`；它们经 `src/control/index.ts` 导出，由 control 域拥有。
- **文件系统端口**：`AgentFileSystem`、`AgentDirEntry`、`ControlFileSystem`、`FileSystemDependencies` 在 `src/catalog/ports.ts`；这是 catalog 的窄子入口，不是 contract 的形状。
- **服务实现对象**：`AgentProviders` 的实例由 providers 域构造，contract 只冻结接口；provider 行通过 plain object 注入，不需要 Cordis `Service` 目录。
- **宿主形状的结构镜像**：`AssembledSection` / `AssembledContext` / `ToolDeclaration` / `HostPromptAssembly` 在 `src/assembly/segments.ts`，是宿主装配产物的镜像（名字带 `Host` 前缀以免与契约同名），不是契约。镜像只服务投影函数的入参，谁要命名宿主产物就自己镜像，不要把它提升成跨域 DTO。

判定规则：形状被**两个以上能力域**共同命名、且属于跨域协议时，才进 contract；某个域的写面、端口或实现细节留在该域入口。不要把 contract 变成「所有类型的垃圾桶」。

## 测试 seam

- `test/plugin.test.ts`：静态断言五个 key 的字面量与互不相等（`agentRegistry` 不得是原生 `agents`），并钉住 `agentProviders` 的 `apiVersion` 与成员集合、provide / dispose 生命周期。
- `test/host-wiring.test.ts`：用 `AGENT_CONTROL_SERVICE` 注入测试 core 并驱动 wire 路由，证明常量就是宿主的查找 key。
- `test/providers-registry.test.ts`：独立验证 `SERVICE_API_VERSION` 与 `AgentProviders` 的成员面。
- `test/contract-layers.test.ts`：钉住 registry 层来源表与查询值域表的顺序与运行时冻结；`test/discovery.test.ts` 钉住 `AGENT_SOURCE_RANK` 的顺序、唯一性与保留槽。
- `test/group-selection.test.ts`、`test/policy-managers.test.ts`、`test/generic-policy-manager.test.ts`：钉住管理归属 / 组态解析结果形状、策略管理器注册面与内置通用管理器持久化契约。
- 全仓 import：各域都从 contract 取形状，`pnpm run typecheck` 把任何签名漂移暴露在编译期；矩阵把深路径绕过暴露在静态检查期。

## 不做的事

- **不做运行时校验**：空值、枚举、必填组合由认识自己 schema 的读器 / 编译器负责；contract 只描述已成立的形状。
- **不做 schema 语言**：不引入 zod、JSON Schema 或第二套类型生成。
- **不 import 宿主**：不出现 Cordis、DSH 类型、`node:*`；宿主事实只按结构化切片进入实现域。
- **不重复定义 DTO**：实现域不得为同一协议保留第二份副本；需要扩展时在拥有该语义的域加字段，再决定是否提升为跨域契约。
- **不改名兼容**：服务 key 与既有读面形状冻结；破坏性变更用新 key / 新 ADR，不做静默改名。
- **不承载实现**：没有函数、没有环境读取；字面量常量仅限服务 key、apiVersion、`DIGEST_ETAG_PREFIX` / `DIGEST_BYTE_LENGTH` / `PROMPT_CHUNK_SLOT` 提示词摘要格式常量、`AGENT_SOURCE_RANK` 这张发现根优先级表、registry 层来源的两张有序表 `ALIAS_REGISTRY_LAYER_SOURCES` / `ALIAS_REGISTRY_SOURCE_ORDER`、关系投影查询值域的四张表 `REGISTRY_SPACES` / `REGISTRY_KINDS` / `REGISTRY_VIEW_SORTS` / `REGISTRY_VIEW_DIRECTIONS`（成员、先后与 rank 的唯一权威；类型从表派生，不用 TS `enum`），以及预览视图的三份数据表 `PROMPT_SOURCE_ORDER` / `PROMPT_PREVIEW_TIERS`（档位名以该常量为准，含末尾 `plan-failed`） / `PROMPT_PREVIEW_SIDE_EFFECTS`（都是数据，不是逻辑：顺序、档位名、副作用声明本身就是跨域承诺，谁都不该自己抄一份），以及管理归属与组态的数据表 `RESOURCE_KINDS` / `RESOURCE_SCOPES` / `OWNER_KINDS` / `GROUP_SELECTION_MODES` / `POLICY_MANAGER_OPERATIONS` / `POLICY_MANAGER_REQUIRED_CAPABILITIES` 与常量 `MANAGEMENT_API_VERSION` / `POLICY_MANAGERS_SERVICE` / `GENERIC_MANAGER_ID`。

## 改动时同提交更新的文档

- [docs/contract/README.md](../../docs/contract/README.md)：公共入口、服务 key 或跨域不变量变化时同步。
- [docs/README.md](../../docs/README.md)：能力域表、子入口清单与索引变化时同步。
- 对应 ADR（如 [ADR-0008](../../docs/adr/0008-domain-package-layout.md)）与 `scripts/checklist/matrix.mjs` / self-test：入口或依赖面变化时同步。
