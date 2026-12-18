# DSH 连接器域

状态：**写实**（2026-12-17）。

面向维护者与实现者：读这一页知道 bundle 与 DeepSeek Harness 的唯一接触面分成哪两翼、wire 的边界在哪。落点清单、依赖矩阵、测试 seam 与后续边界见 [src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)。

## 职责

宿主翼负责把领域服务挂到 Cordis 上下文、注册 HTTP 路由、把 DSH 事件折成纯域输入；浏览器翼负责把面板注册进 `ctx.slots` 并懒加载本包 chunk。两翼不共享实现，只共享 contract 的 DTO（wire 是它的投影）。

## 概念地图

- **宿主接线**：宿主插件行（plugin row）、控制路由（wire）——`cordis.patch.yml` 的插件行与 `/agent-atelier/*` 固定 HTTP 路由集合及其信封校验。
- **浏览器接线**：slots 注册（slots registration）——把面板注册进 `ctx.slots` 两个座，`main` 声明 `agentAtelier.views` 子槽并将内置四视图同步注册为条目，再把页签来源快照经注册面 `inject` 交给页面；同时安装主 bundle 的全局译者运行时；懒加载本包 chunk。

## 心智模型与不变量

- **唯一接触面，两翼不共享实现**：宿主翼与浏览器翼只共享 contract 的 DTO；浏览器翼不能读 host、不能用 node，dsh/client 只剩 slots 注册、slot 契约与 chunk-loader，泛 UI 归 client 包。
- **范围数据走宿主标准 hooks**：面板经 `main` 座位的 `PropsRuntime<'main'>` 取得 `useWorkspaces` / `useSessions`，连接器不注入 scope、不自建 observable / `ScopeSource` 订阅链，也不读取宿主客户端服务；首帧范围推导与 `sessionStorage` 记忆留在 client。
- **两个座取宿主真实声明**：`sidebar.panellist` 取 `ui-sidebar`、`main` 取 `ui-layout`、`slots` 服务面取 `ui-renderer` 的 `SlotRegistry`（全部 type-only），连接器不复述 slot / owner 形状；`main` 不声明 locale 座位，文案由 `apply` 安装的全局译者运行时提供。`main` 的注册面 `inject` 只返回 `AtelierMainInjected`（`useViews`），不是 scope 注入；`children` 声明 `agentAtelier.views`（list / root）并要求组件 props 显式含 `PropsRenderSlots<'agentAtelier.views'>`。
- **视图条目槽与页签来源**：`agentAtelier.views` 是唯一内部 child slot；连接器在 `apply` 时同步注册四个内置轻量条目（`agents` / `models` / `prompts` / `history`，带 order 与 `panel.tab.*` label thunk），第三方按同一 owner `{ activeViewId }` / `hidden` 契约注册。页签来源快照（`entriesOfSlot` + 本地 label 解析 + `slots.subscribe` / `locale.subscribe`）由连接器构建并经 `useViews` 暴露；条目增删与 locale 变化驱动页签重读，不运行期 import 宿主包的 `resolveSlotLabel` 或 `dsh-client-store`。
- **结构化镜像，不 vendor 宿主**：宿主服务与事件形状在 `src/dsh/host/` 里用本地结构化镜像读取，不 vendor / 不运行期 import 宿主包；`@deepseek-ai/cordis` 目前只 type-only（运行期 Service 基类归 ADR-0004 的 P2）。浏览器翼相反的一半：type-only import 宿主包取真实声明，运行期只对宿主平台模块 `ui-primitives` 开例外（[ADR-0012](../adr/0012-browser-wing-host-type-access.md)）。
- **wire 只校验信封**：只校验信封、调 control 公共面并序列化结果，不实现域规则；mutation 要 JSON content-type + `x-dsh-agent-atelier: 1`；cwd 缺失 / 坏值退用户全局，非字符串才是 400。
- **插件行是安装面**：省略 config（或给 `{}`）依序挂 core / assembly / summon / providers 是包根 `main` 的兼容承诺；`role: 'ui-host'` 只挂控制路由；`./assembly` 子路径与 `apply` 同义。
- **缺服务不伪造能力**：缺服务时 warning 且不挂路由，不编造规划；`connection` 服务在而 `admit` 不可调用时围栏恒拒 403 而不是退成「没有围栏」；读不到 tools / skills 时目录快照标 `incomplete`；刷新失败保留上一份目录并追加独立来源的过期说明。

## 何时用 / 何时不用

- **何时用**：改宿主插件行与 `cordis.patch.yml` 挂载、Cordis 服务 provide / 生命周期、HTTP wire 路由或错误映射、host 事件折叠（失败台账 / catalog / summon）、slots 注册或 chunk 加载器时。
- **何时不用**：域规则归各能力域——compose / plan / commit / 会话归 control，发现与读面归 catalog，链解析与健康度归 resolve，组装规划归 assembly，泛 UI 组件归 client。去哪找细节：依赖矩阵、关键符号与落点、测试 seam 与后续边界见 [src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)；安装面裁决见 [ADR-0008](../adr/0008-domain-package-layout.md) 与 [ADR-0004](../adr/0004-runtime-cordis-service-base.md)。

## 公共入口与链接

- 宿主入口 `src/dsh/host/index.ts`：插件行 `apply` / `applyCore` / `applyProviders` / `applyAssembly` / `applySummon` / `applyUiHost`，失败台账 `mountFailureLedger`、wire 的 `CONTROL_BASE_PATH` / `CONTROL_ROUTE_PATHS` / `dispatchControlRequest` / `MAX_BODY_BYTES` / `MAX_EDITS`、`handleControlRequest`、`optionalFileSystem`，以及 provider rank 常量与 `BUNDLED_AGENTS_DIR`。
- 浏览器入口 `src/dsh/client/index.ts`：`apply`、`inject`、`AgentControlPage`、`AgentControlIcon` 与类型 `AgentControlPageProps` / `AtelierMainInjected`；连接面是 `ctx.slots` 的两个座（`main` 声明 `agentAtelier.views` 子槽并经注册面 `inject` 提供 `useViews`，不注入 scope）。chunk 合约与加载器分别是 `src/dsh/client/chunk-contracts.ts` 与 `src/dsh/client/chunk-loader.ts`，slot 契约（条目槽、页签来源快照类型与 `useWorkspaces` / `useSessions` 的声明合并）在 `src/dsh/client/slot-contracts.ts`，页签来源快照源在 `src/dsh/client/views-source.ts`；连接器不再读取宿主客户端服务（`ClientContext` 无 `get`），范围数据由宿主标准 hooks 经 slot props 交付。
- 包级入口：`src/index.ts` 是兼容 all-in-one 入口；`package.json` 的 `./core`、`./assembly`、`./providers/fs` 子路径挂载 granular 行，根行以 `config.role: 'ui-host'` 只装路由（根名必须可被 client 扫描器看到）。
- 链接：[dsh 开发说明](../../src/dsh/AGENTS.md)、[ADR-0004 运行期 Cordis Service 基类](../adr/0004-runtime-cordis-service-base.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
