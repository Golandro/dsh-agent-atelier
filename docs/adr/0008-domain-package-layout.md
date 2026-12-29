# 0008 — 领域包布局：src/ 按能力域拆包，跨包只走公共入口

状态：**2026-11-12 落定，2026-11-15 完成包抽象 3**（地图 #21 / 票 #71、#73；维护者裁定「清理期间按领域拆 `src/` 子包，`docs/` 以能力域为二级目录同步维护」）。本 ADR 记录 client 翼与 control / assembly / providers 收口的裁决依据。

**修订（#310 / W4-终态收口）**：汇总 #295 / #296 / #297 的 W4 终态布局与宪法（不新立 ADR）：

- 根目录责任制：`src/control/` 只保留 18 个白名单责任文件（`index.ts` / `core.ts` / `endpoint.ts` / `client.ts` / `legacy-writes.ts` / `resource-projection.ts` / `limits.ts` / `registry-relation.ts` / `registry-view.ts` / `prompt-lineage.ts` / `read-manifest.ts` / `agent-diagnostics.ts` / `health-observation.ts` / `resolve.ts` / `session.ts` / `session-agent.ts` / `summon.ts` / `failures.ts`）；`scripts/checklist/matrix.mjs` 新增 `CONTROL_ROOT_ALLOWED_FILES` 与直属 `.ts` 扫描守卫（白名单外报错并提示新能力进子包目录，self-test 有合成正例与未知根文件负例）。旧平铺组 / 策略文件与转发壳全部删除，不在根层恢复。
- 五个二级子包分层与单向依赖：`client-contract`（browserSafe 客户端端口 / 契约 / 适配器 / 流帧 DTO）、`document`（文档内容与 chunk / 身份 helper）、`write-kernel`（统一写内核）、`policy-management`（仅依赖 contract 的策略管理器注册 / 归属读时派生 / 能力校验路由）、`model-group`（纯组态 / 组事实核心、同代组读取、组选择 / 组可用性写面、内置通用管理器与私有 `model-groups.yaml` 存储，另设纯读窄入口 `read.ts`）。依赖单向：写内核不引模型组 / 策略管理；模型组不反引父层业务 / 关系投影；策略管理不引模型组；父子包只经公共入口消费；`client-contract` 仅对领域类型模块作 `typeEntries` 纯类型引用。
- 组纯核心与关系核心拆分：`registry-relation.ts` 只保留模型 / 别名 / 层关系并单向消费 `model-group/read.ts` 的纯组核心；`registry-view.ts` / `prompt-lineage.ts` 同样只经纯读窄入口取组事实；组写领域校验 / 拒绝 / 计划 / 独立 `wbase:v1:` 读集 base / 管理器结果解释 / 报告归 `model-group` 公共入口，`core.ts` 只保留 scope / 依赖适配、唯一 `WriteKernel` 写锁与顺序编排（薄委托标准见 `src/control/AGENTS.md`）。
- 纯叶子最终归 `catalog`：`groupKeyProblem` / `MAX_GROUP_KEY_LENGTH`（`src/catalog/group-key.ts`）与 `modelLandingOf` / `isReadOnlyModelEntry`（`src/catalog/model-entry.ts`）经 `src/catalog/index.ts` 跨域导出；`write-kernel/model-entry.ts` 与 `write-kernel/group-key.ts` 旧路径不再存在，control 各子包与父层只单向消费 catalog 公共入口。
- 公共面保持：`package.json` exports 与 `src/index.ts` 不变；`src/control/index.ts` 既有导出名兼容；`ControlClient` 冻结 7 成员、`ControlClientWithCapabilities` 十端口、RPC 33 方法与 `ControlHandler` 方法集不变。

**修订（#303 / #289）**：按 W2-端口收敛裁决清理 `src/control/index.ts` 的内部导出名并收口端口归属，`src/index.ts` 与 `package.json` exports 保持不变：

- 删除全部八个 `*CapableControlClient` 纯转发交叉别名（`AgentReadCapableControlClient` / `DiagnosticReadCapableControlClient` / `RegistryViewCapableControlClient` / `PreviewCapableControlClient` / `GroupSelectionCapableControlClient` / `GroupAvailabilityCapableControlClient` / `ResourceWriteCapableControlClient` / `ReadTokenCapableControlClient`），不保留兼容别名或转发壳；`PromptPreviewPort` 与 `promptPreview` 方法保留。
- 在浏览器安全 `client-contract` 子层新增唯一全能力聚合 `ControlClientWithCapabilities`（冻结 `ControlClient` + 全部十个可选能力端口，含此前遗漏的 `GroupSelectionPort`，`client-contract/capabilities.ts`，纯类型），作为内存 / HTTP / RPC 三适配器、连接器解析结果与契约夹具的返回类型；`AtelierMainInjected.controlClient` 仍保持冻结的 `ControlClient`。
- 其余八个能力端口文件（`agent-read-port` / `agent-resource-read-port` / `diagnostic-read-port` / `group-availability-port` / `group-selection-port` / `prompt-lineage-port` / `read-token-port` / `registry-view-port`）迁入 `src/control/client-contract/`，与 `preview.ts` / `resource-write-port.ts` 同址；十个端口各导出唯一全方法结构守卫，共享浏览器安全结构切片 helper `structural-slice.ts`（`methodSliceOf`）；页面 binder 经矩阵授权的精确窄入口消费守卫与 `Pick` 切片，删除本地重复接口与守卫。
- 矩阵入口授权表按消费层登记精确窄入口，不新增父 `control` 层运行期 blanket 权限；矩阵与 self-test 新增端口 browser-safe 归属、运行期 / 纯类型方向、共享切片零依赖、全能力聚合完整性与反向依赖守卫；端口只 type-import 领域类型模块，领域模块与后续 W3/W4 子包不得反向导入端口或调用合同叶子。
- `src/control/index.ts` 保留兼容名字全部继续解析，仅删除 #289 点名的别名；文档、GLOSSARY、Reference 与基线同步，测试新增十端口守卫与聚合覆盖。

**修订（#306 / W3-1）**：新增服务端二级子包 `control/write-kernel`（`src/control/write-kernel/`，非 `browserSafe`，node 仅 `node:path`），公共入口 `index.ts` 供父 `control` 与组写单向消费（每 core 一个 `createWriteKernel` / `WriteKernel`；读集 / 校验 / base manifest / 纯规划 / 提交 / 摘要 helper 与 `WriteDigestError` 保持内部 seam）；`frontmatter-edit.ts` 迁入 `control/document/` 经 `document/index.ts` 导出；legacy 投影 / `planDirtyEdits` / `AgentDocPort` 留父层 `legacy-writes.ts`；`model-entry.ts` 与组键叶子迁入内核经内核公共入口导出（父层 `model-entry.ts` 不再存在，不新增 package 导出；`modelLandingOf` 列入文档覆盖白名单；#308 起这两组纯叶子最终迁入 `catalog`，落点 `src/catalog/model-entry.ts` / `src/catalog/group-key.ts`，`write-kernel/model-entry.ts` / `write-kernel/group-key.ts` 旧路径不再存在，见 W4 修订）；矩阵新增层与精确入口授权、写内核隔离守卫及 self-test 正负例，`document` / `yaml` / `limits` 的授权按 #306 修订登记。

**修订（#308 / W4-1）**：新增服务端二级子包 `control/policy-management`（`src/control/policy-management/`，非 `browserSafe`，仅依赖 contract）与 `control/model-group`（`src/control/model-group/`，非 `browserSafe`，node 仅 `node:path`）。前者的公共入口 `index.ts` 承载策略管理器注册生命周期、管理归属读时派生、显式能力前置校验与通用调用路由；后者的公共入口 `index.ts` 承载组态纯核心（`group-selection.ts`）、组事实纯核心（`group-facts.ts`）、同代组读取（`group-read.ts`）、组选择管理路由（`group-management.ts`）与内置通用管理器 / 私有 `model-groups.yaml` 存储（`generic-policy-manager.ts` / `group-state-file.ts`，后者不从公共入口导出），另设独立纯读窄入口 `read.ts` 供 `registry-relation.ts` 与两个纯投影单向消费。父层删除 `policy-managers.ts` / `group-selection.ts` / `group-state-file.ts` / `generic-policy-manager.ts` / `group-read.ts`（不留同路径转发壳），关系核心只保留模型 / 别名 / 层关系并单向消费组纯核心；模型落点与组键纯叶子从 write-kernel 最终迁入 `catalog` 公共入口（`src/catalog/model-entry.ts` / `src/catalog/group-key.ts`，`modelLandingOf` 随之成为 catalog 公共导出并移出文档覆盖白名单）。矩阵新增两层与精确入口授权、模型组 / 策略管理边界守卫及 self-test 正负例（策略管理引模型组、子包反向引父层、写内核引模型组 / 策略管理、关系 / 投影引 write-kernel / policy-management 或模型组公共入口、`client-contract` 对模型组纯读入口仅 typeEntries）；`group-*write` 与写面 DTO 暂留父层，后续实施票迁入模型组。

**修订（#282 / #284 / W1-1）**：矩阵层模型扩展为子层与运行期 / 纯类型入口分离：

- 领域包可登记 `control/<domain>/` 形式的子层；`layerOf` 取最长前缀匹配，与层表声明顺序无关；`dir === null` 的入口层只精确匹配 `src/index.ts`；所有非 null `dir` 必须以 `/` 结尾，`name` 与 `dir` 全表唯一，坏配置作为矩阵问题上报。
- 同层判定改为 `layerOf(target) === layer`，父层目录前缀不再覆盖子层；层内深引用继续放行。
- 跨层运行期边（值 import / export-from / 动态 `import()`）只准落在消费层的 `entries`；纯类型边（`import type`、全 type 命名导入、`export type`、`ImportTypeNode` 类型查询）可落在 `entries ∪ typeEntries`。浏览器各层把 `src/control/index.ts` 从运行期 `entries` 移入 `typeEntries`；子层（含 `index.ts`）不得运行期引用或回环 `src/control/index.ts` / `src/index.ts` 顶层 barrel。
- 层配置新增 `browserSafe`（缺省 false）：为 true 时 `node: []`、`cordis: false`、不得允许摘要依赖；运行期相对边的目标层也必须 `browserSafe`。闭包守卫与矩阵共用 `layerOf` 与同一判定，检查 `browserSafe` 层全部文件的运行期出边（不再只从手写窄入口出发），错误带传递链；纯类型边不参与运行期安全闭包，但仍受 `entries ∪ typeEntries` 授权约束。
- `scripts/checklist/matrix.mjs` 只维护唯一「目标文件 → 允许的运行期消费层 / 纯类型消费层」授权表；各层 `entries` / `typeEntries`、导出视图 `PUBLIC_ENTRIES` / `CLIENT_ENTRIES` / `CHUNK_ENTRIES` 以及 `dsh/client`、`dsh/host` 的 `entries` 均由它派生；`analyzeImportMatrix` / `checkImportMatrix` 支持可选注入 `{ layers }`（默认现行层表），self-test 以合成层表覆盖正负例。
- W1-1 只落地机制与 self-test：真实仓库暂不启用 `browserSafe` 标记迁移，保留旧闭包守卫直到 W1-2 注册真实子层并迁移 10 个浏览器安全模块。
- 补记（W1-2 / #299）：真实仓库已注册 `control/client-contract` 二级子层并启用 `contract` / `yaml` / `client` / 三个 `client/chunk-*` / `dsh/client` 的 `browserSafe` 标记；十个浏览器安全模块迁入子层、旧路径与旧窄入口黑名单已删除，父 `control` 运行期消费子层授权入口 / 模块（如 `control/client-contract/index.ts`、`client-errors.ts`、`read-resources.ts`、`document/index.ts` 等，以 `scripts/checklist/matrix.mjs` 入口授权表为准），子层只经 `typeEntries` 纯类型引用父 `control` 授权文件、禁止运行期引父层或任何非 `browserSafe` 层；`read-token-port.ts` 留在父 `control` 层且当前无浏览器运行期消费（`model-entry.ts` 于 #306 曾迁入 `control/write-kernel`，其旧路径 `write-kernel/model-entry.ts` 已于 #308 删除并最终归 `src/catalog/model-entry.ts` 公共入口，见 #306 / #308 / W4 修订）。入口与闭包细节以 `scripts/checklist/matrix.mjs` 为准。

`src/` 的层名不再按技术分层表达（`core` / `control` / `providers` 这类名字只说明「在流水线的哪一段」），改按**能力域**拆包。每个包一个职责、一个公共入口（`index.ts`，或显式列出的窄子入口），跨包只准落在入口上；包内部可以深引用。依赖方向由 `scripts/checklist/matrix.mjs` 的 AST 矩阵强制执行，矩阵与 self-test 是唯一执行面。

## 目标布局

| 包 | 职责 | 公共入口 | 可 import | 文档 |
| --- | --- | --- | --- | --- |
| contract | 跨包的数据形状、服务 key、DTO；types and 字面量常量 only | `src/contract/index.ts` | 无（运行时 import 禁止） | `docs/contract/` |
| yaml | 原始 YAML 的行级手术：行工具、scalar 规则、frontmatter 字段表 | `src/yaml/index.ts` | contract | `docs/yaml/` |
| catalog | 发现、frontmatter / registry.yaml 读器、alias registry、roots、文件系统端口 | `src/catalog/index.ts`；端口窄子入口 `src/catalog/ports.ts` | contract、yaml、`node:path`、`node:os` | `docs/catalog/` |
| resolve | 纯算法：模型链解析、失败台账投影 | `src/resolve/index.ts` | contract | `docs/resolve/` |
| control | 写作核心：compose / plan / commit / frontmatter 与 registry 编辑 / session / chain 查询 | `src/control/index.ts`；子入口 `src/control/client-contract/client-errors.ts`、`src/control/client-contract/http-client.ts`、`src/control/client-contract/diagnostic-text.ts` | contract、yaml、catalog、resolve、providers | `docs/control/` |
| assembly | 装配规划与目录注入渲染 | `src/assembly/index.ts` | contract | `docs/assembly/` |
| providers | `agentProviders` 注册表 + 文件系统 provider | `src/providers/index.ts`；`src/providers/fs/index.ts` | contract、catalog 的 ports 子入口、`node:*` | `docs/providers/` |
| client | 浏览器界面翼：ui-core / ui-react / features / chunks | `src/client/index.ts` | contract；control 入口与 `client-contract` 二级子层的精确窄子入口；dsh/client 的 `chunk-contracts` / `chunk-loader` / `slot-contracts` 窄入口 | `docs/client/` |
| dsh | DSH 连接器：宿主插件行、wire、slots、chunk-loader | `src/dsh/host/index.ts`；浏览器侧入口 `src/dsh/client/index.ts` | 宿主翼可读各领域包；浏览器侧只读 contract、control 与 client 公共入口 | `docs/dsh/` |

**修订（#173，2026-12-20）**：control 新增浏览器安全窄子入口 `src/control/client-contract/query.ts`（模型落点入口现为 `src/catalog/model-entry.ts`，见 #306 / #308 修订）；client 主壳与三个发布 chunk 的运行期值只走 `client-errors.ts` / `diagnostic-text.ts` / `query.ts` / `model-entry.ts`（类型可继续经 `src/control/index.ts`），避免构建图经 barrel 拉起服务端模块。

禁止 `utils/`、`shared/`、`common/` 垃圾抽屉：共享代码必须属于某个领域包（例如原始 YAML 规则归 yaml，文件系统端口归 catalog）；「不知道放哪」意味着包边界还没想清楚，不是新建抽屉的理由。

## 本票已落地（包抽象 1）

- 旧 src/core/catalog/* → src/catalog/*，旧 src/core/resolve/* → src/resolve/*；新增两个 `index.ts` 公共入口。
- 旧 src/core/ports.ts → `src/catalog/ports.ts`，保留为窄子入口：providers 与 dsh/client 只需要端口类型，不需要整个 catalog。
- 旧 src/core/providers-registry.ts → `src/providers/registry.ts`，`createAgentProviders` 经新入口 `src/providers/index.ts` 暴露。
- 旧 src/core/ 目录删除（core/index.ts 不再存在）；消费者按符号归属分流到 catalog 或 resolve，没有兼容转发层。
- 矩阵删除 `core` 层、新增 `catalog` / `resolve` 层；self-test 补一条「resolve 走 catalog 深路径」越界断言。
- 行为保持：公共符号名与签名不变（`src/index.ts` 导出名集合不变）；测试 635 / 43 文件与迁移前一致；`package.json` exports 与 `cordis.patch.yml` 行语义未动。

## 本票已落地（包抽象 2，2026-11-14）

- 泛 UI 按职责归入 `src/client/ui-core/`、`src/client/ui-react/` 与 `src/client/features/`；三个根 chunk 目录收进 `src/client/chunks/`。
- 新增 `src/client/index.ts` 公共入口；`src/dsh/client/` 只保留 slots、chunk 契约 / 加载、observable 与 scope 宿主读取面，并 re-export 既有页面符号。**修订（#154）**：observable / scope 宿主读取面已随数据链迁移到宿主标准 hooks 删除；`src/dsh/client/` 只剩 slots 注册、slot 契约与 chunk 契约 / 加载。
- 矩阵新增 client 层与三个 client/chunk 子层，收敛为 `src/` 单扫描根；主壳只 external React 运行时面，chunk 子层各自封口。**修订（票 #110）**：平台 external 面是 `react` 加 automatic JSX 转换合成的 `react/jsx-runtime`（唯一来源 `scripts/jsx-runtime.mjs` 的 `REACT_EXTERNALS`，矩阵直接 import 它），不再是单一个 `react`。构建产物名、`package.json` exports、`cordis.patch.yml` 与包根导出面不变。**修订（#173，2026-12-20）**：客户端构建改为 `scripts/vite-client.config.ts` 组装的单入口 Vite lib CJS 构建（`scripts/build-client.ts` 调用；旧手写 `scripts/build-client.mjs` / `scripts/build-chunks.mjs` 等与 JSX 探针、`test/client-build.test.ts` 已删除），平台 external 的唯一来源仍为 `scripts/platform-runtime.mjs` 的 `PLATFORM_EXTERNALS`（React 运行时面来自 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`，由矩阵与 Vite 构建共用）；当前没有构建单测，产物形状与源映射验收留待独立编辑器无头单测（#167/#169）。chunk 源码层仍各自封口，产物层允许 Vite 拆出共享 `client.<name>.js` chunk 并在注册头带同步 `deps`；client 主壳与发布 chunk 的运行期值改走 control 浏览器安全窄子入口（`query.ts` / `model-entry.ts` / `client-errors.ts` / `diagnostic-text.ts`），矩阵同步放行 `src/control/client-contract/query.ts` 与模型落点入口（其最终落点 `src/catalog/model-entry.ts` 见 #308 修订）。
- registry 层轴保留视图常量，以 snapshot 层表同序断言守门，不改变查询求值器签名。

## 本票已落地（包抽象 3，2026-11-15）

- 旧 agent-assembly 源码目录更名为 `src/assembly/`；公共入口、矩阵层名、dsh/host 与测试 import、文档锚点同步更新，不保留兼容转发层。`package.json` exports 与 `cordis.patch.yml` 未改。
- control 已位于目标域，不再做额外模块搬迁；公共导出名与签名保持不变。`FrontmatterField` 的定义仍唯一属于 contract，control 的 re-export 只是公共面投影，不复制定义。
- providers 不新增 default / writer 运行时插件行。Node 写端口继续归 `src/providers/fs/write.ts`，control 消费端口并负责提交算法；默认 provider 模型链若未来需要独立运行时行，必须另立票据与 ADR，先定服务 key、apiVersion、注册顺序和行为契约。
- 所有能力域文档按当前代码与矩阵写实；未来工作保留为明确的后续边界，不属于包抽象 3 的实施范围。

## client 与 dsh 的耦合线

dsh 不再承载泛客户端 UI。client 翼需要 DSH 结构时，只经 `src/dsh/client/` 暴露的 slots / chunk-loader / 宿主服务读取面接触宿主；宿主翼（`src/dsh/host/`）是唯一可运行期 import `@deepseek-ai/cordis` 的包。两翼之间不共享实现，只共享 contract 的 DTO（wire 是它的投影）。这条线是包抽象 2 的验收口径。**修订（#151，见 [ADR-0012](0012-browser-wing-host-type-access.md)）**：client 翼对宿主包不再一律禁止——type-only import 放开（编译期取宿主真实声明）；运行期只对宿主平台模块 `ui-primitives` 开例外，且仅限 `src/client/` 主 bundle 源与 list / registry chunk（editor chunk 与 `src/dsh/client/` 只准 type-only）；宿主槽契约仍收在 `src/dsh/client/`（`slot-contracts.ts`）。**修订（#154）**：工作空间 / 会话数据链迁到宿主标准 hooks（`useWorkspaces` / `useSessions` 经 `PropsRuntime<'main'>`），`dsh/client` 不再提供宿主数据读取面，连接器只做注册与快照投影。

## Considered Options

- **保留 `core` + 子目录（只搬目录不改矩阵）**：依赖方向仍然糊在同一个层里，providers 仍可从 core 任意深路径取类型；否决——矩阵无法表达「catalog 与 resolve 互不依赖」。
- **按技术分层拆（读 / 写 / 适配 / UI）**：与领域职责交叉（frontmatter 读器与编辑器必须共享 yaml 规则），拆完还是要跨层走入口；否决。
- **一次搬完 client 翼与 control/providers 收口**：单票过大，且与仍在进行的簇 G/Q、M+N+P 测试改造冲突；否决——按当前落地顺序拆成 1/2/3 三片。
- **按打包产物拆（chunk 目录独立成包）**：chunk 是构建产物布局，不是领域；否决——chunk 源码归 client 包，构建根保持现状直到包抽象 2。

## Consequences

- 包名即文档目录名：`docs/README.md` 是能力域索引，`docs/<capability>/README.md` 是二级目录；移动代码时同步重指文档锚点（anchors 守卫默认扫描 `docs` / README 的 `path:line` 与裸 `src/...` 令牌；`.scratch` 仅在 `--scratch` 时增量扫描、默认非空时给警告，不得靠放宽扫描过关）。
- 新包边界需要新入口时，先改矩阵与 self-test，再写代码；深路径绕过矩阵视为契约回退。
- `src/index.ts` 仍是兼容入口，`package.json` exports 子路径本票不动；改变导出面要独立 ADR 与人工确认。
- 未来若 DSH 连接器与 client 翼进一步解耦，ADR-0001 的结构化读取原则不变：宿主服务只按形状读取，不 vendor DSH 源码。
