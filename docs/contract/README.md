# Contract：跨域冻结契约

状态：**写实**（2026-12-17）。

面向任何要跨能力域编程的人：这一页说明哪些形状是冻结的、谁拥有它们、什么时候该把形状放进 contract。实现落点、符号清单与测试 seam 见 [src/contract/AGENTS.md](../../src/contract/AGENTS.md)。

## 职责

本域只有一件职责：**承载跨域类型与字面量常量**。没有运行时逻辑、没有解析、没有 I/O、没有宿主类型；它不 import 目录之外的任何模块，只做包内 re-export 与 type-only 引用。因此它是环境中立的，可被浏览器翼安全引用。

## 概念地图

- **来源与身份**：Rank、Agent 来源（AgentSource）、Origin——发现根排序、来源标签、registry 层来源（`AliasRegistrySource` / `AliasRegistryLayerSource`）与 Agent 出身在跨域契约里的冻结词汇。

## 心智模型与不变量

- **形状而非逻辑**：contract 只描述已经成立的跨域形状与字面量常量；空值、枚举、必填组合由认识自己 schema 的读器 / 编译器负责。
- **单一来源**：跨域 DTO 只在 contract 定义一次，实现域不得为同一协议保留第二份副本；实现细节、写面、端口与宿主结构镜像留在各自域。
- **数据表权威**：层来源与查询值域的成员和顺序由 contract 的有序 `as const` 数据表给出（`AGENT_SOURCE_RANK`、`ALIAS_REGISTRY_LAYER_SOURCES`、`ALIAS_REGISTRY_SOURCE_ORDER`、`REGISTRY_SPACES`、`REGISTRY_KINDS`、`REGISTRY_VIEW_SORTS`、`REGISTRY_VIEW_DIRECTIONS`）；管理归属与组态表（`RESOURCE_KINDS`、`RESOURCE_SCOPES`、`OWNER_KINDS`、`GROUP_SELECTION_MODES`、`POLICY_MANAGER_OPERATIONS`、`POLICY_MANAGER_REQUIRED_CAPABILITIES`）同样是成员与顺序的唯一权威；类型从表派生，实现域只读表与派生类型，不复制字面量联合、本地 rank 表或 TS `enum`。
- **服务 key 即安装面**：服务 key 与既有读面形状冻结；`agentRegistry` 刻意不叫 `agents`，避免遮蔽宿主原生服务。两个读面（`AgentRegistry` / `AliasRegistry`）以形状本身为契约；`agentProviders` 与 provider 对象带 `SERVICE_API_VERSION`，`policyManagers` 服务与策略管理器对象带 `MANAGEMENT_API_VERSION`，版本不匹配按能力缺失处理。
- **单向依赖**：实现域依赖 contract，contract 永不反向依赖实现域；跨域读取只准落在 `src/contract/index.ts`。
- **环境中立**：没有 `node:*`、`@deepseek-ai/*` 或 React / DOM，浏览器翼可以安全引用契约类型。
- **提示词摘要契约**：`src/contract/digests.ts` 冻结提示词摘要的类型与常量（`DIGEST_ETAG_PREFIX`、`DIGEST_BYTE_LENGTH`、`PROMPT_CHUNK_SLOT`、`PromptChunkDigest`、`PromptDigests`、`PromptResourceId`、`WriteReportDigest`），并把 `digests` 挂在 `AgentDefinition`（恒有）与 `ModelDefinition`（生效 `sysPrompt` 存在时）上；`WriteReportDigest` 是 RPC / 旧兼容写方法 `WriteReport.digests` 的共享条目形状（REST 资源写按 #228 返回资源表示/状态，不套 `WriteReport`）；计算与状态归 catalog、写后投影归 control，其他域只读结果（[ADR-0015](../adr/0015-blake3-prompt-digest.md)）。

## 何时用 / 何时不用

- **何时用**：新增或修改被两个以上能力域共同命名的跨域协议形状、服务 key、服务接口或跨域字面量常量；需要确认某个 DTO 归谁拥有时先读这一页。
- **何时不用**：写面与客户端类型、文件系统端口、服务实现对象、宿主装配产物的结构镜像都不进 contract；运行时校验、schema 语言或宿主类型也不进。去哪找细节：逐文件映射、符号族与测试 seam 见 [src/contract/AGENTS.md](../../src/contract/AGENTS.md)；布局裁决见 [ADR-0008](../adr/0008-domain-package-layout.md)。

## 公共入口与链接

- `src/contract/index.ts`：唯一跨域公共入口，按文件 re-export 目录读面、发现根与 registry 层来源表 / 查询值域表、alias / model 读面、提示词摘要契约（`src/contract/digests.ts`）、资源管理归属 / 策略管理器协议 / 组态契约（`src/contract/management.ts`，含 `PolicyManager` 的只读 `listGroupSelections` 列举输入 / 条目、`ManagementDiagnostic` 与组态记录类型）、组装面、预览分段视图与路由、provider 面、locale 泛型形状与诊断键形状；完整清单以该入口的 export 为准。
- `src/index.ts`：也 re-export 这些名字，作为 bundle 兼容安装面的一部分；实现域不得从 `src/index.ts` 反向取形状。
- 链接：[contract 开发说明](../../src/contract/AGENTS.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。

### 服务 key

key 是跨 bundle 的唯一集成面。宿主 patch 与测试都按字面量读取，改名等于破坏安装面：

| 常量 | 字面量 | 定义文件 | 由谁 provide |
| --- | --- | --- | --- |
| `AGENT_REGISTRY_SERVICE` | `agentRegistry` | `src/contract/service-keys.ts` | core 插件行 |
| `ALIAS_REGISTRY_SERVICE` | `aliasRegistry` | `src/contract/service-keys.ts` | core 插件行 |
| `AGENT_CONTROL_SERVICE` | `agentControl` | `src/contract/service-keys.ts` | core 插件行（control 面与读面同一条行挂载） |
| `AGENT_ASSEMBLY_SERVICE` | `agentAssembly` | `src/contract/service-keys.ts` | assembly 行 |
| `AGENT_PROVIDERS_SERVICE` | `agentProviders` | `src/contract/providers.ts` | core 插件行 |
| `SERVICE_API_VERSION` | `1` | `src/contract/providers.ts` | provider 对象与服务对象都带它 |
| `POLICY_MANAGERS_SERVICE` | `policyManagers` | `src/contract/management.ts` | core 插件行（plain-object 服务 + 隐式内置通用管理器） |
| `MANAGEMENT_API_VERSION` | `1` | `src/contract/management.ts` | 策略管理器服务与策略管理器对象都带它 |
