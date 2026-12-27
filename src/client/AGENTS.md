# client 开发说明

先读 [docs/client/README.md](../../docs/client/README.md) 的概念地图与公共入口。

## 本模块定位

浏览器界面翼：面板壳、页面状态机、ui-core / ui-react / features 泛 UI 与三个发布 chunk 源码。它只消费 control 公共面与线形契约，不实现 compose / resolve / 查询求值，不访问 `node:*`；对宿主包只做 type-only import，运行期只取宿主平台模块 `ui-primitives`（主 bundle 与 list / registry chunk；editor chunk 除外）；工作空间 / 会话数据经宿主标准 hooks（`PropsRuntime<'main'>`）交付。

## 常用命令

- `pnpm run check`：静态守卫、`tsc --noEmit` 与 `vitest` 一次通过。
- `pnpm run check:static`：只跑静态守卫（含 import 矩阵与 anchors）。
- `pnpm run typecheck`：单独检查签名漂移。

## 文件与职责

- `src/client/ui-core/`：纯逻辑、类型与写管线，包括首帧范围推导、视图 / 聚焦模型（`PanelTab` 是 `AtelierViewId` 的别名，只覆盖内置聚焦目的地，`panelViewId` 接受任意视图 id）、稳定快照选择器（`selectors.ts`）、registry 写通道与命名空间类；页签键盘契约交由宿主 `SegmentedTabs` 实现。
- `src/client/ui-react/`：React 绑定与可复用组件，包括侧栏图标、abortable-load、chunk 挂载器、页头（视图元数据 → 宿主 `SegmentedTabs`，无本地键盘处理）、工作区选择与拖拽分栏。
- `src/client/ui-core/registry-view-request.ts`：把页面单一 `ControlClient` 上可选的投影读面（结构判定，同 `previewHandlerOf`）绑定当前 `cwd`、`signal` 与 `ifNoneMatch`，生成 registry chunk 的 `onRegistryView` handler（#269 token 感知：优先 `ReadTokenPort.readRegistryView`，`fresh` / `not-modified` 映射为 `{ kind: 'fresh', view, etag }` / `{ kind: 'not-modified', etag }`；缺该能力时回退 `RegistryViewPort.registryView` 且结果无 etag）；客户端没有该能力时如实返回 `undefined`。
- `src/client/ui-core/group-availability-request.ts`（#269）：把页面单一 `ControlClient` 上可选的 `GroupAvailabilityPort`（结构判定，同 `agentListHandlerOf`）绑定当前 `cwd` 与 `signal`，生成 registry chunk 的 `onGroupAvailability` handler；客户端没有该能力时如实返回 `undefined`（只注入 models slice，整组按钮禁用 + 未接入说明）。
- `src/client/ui-core/prompt-lineage-request.ts`：把页面单一 `ControlClient` 上可选的 `PromptLineagePort`（结构判定，同 `registryViewHandlerOf`）绑定当前 `cwd` 与 `signal`，生成 registry chunk 的 `onPromptLineage` handler；客户端没有该能力时如实返回 `undefined`，提示词页与模型关联页不从快照重建继承事实。
- `src/client/ui-core/agent-list-request.ts`（#268）：把页面单一 `ControlClient` 上可选的 `AgentReadPort`（结构判定，同 `promptLineageHandlerOf`）绑定当前 `cwd` 与 `signal`，生成 registry chunk 的 `onAgentList` handler；客户端没有该能力时如实返回 `undefined`，提示词页不从快照推导预览名单。
- `src/client/ui-react/translator-runtime.tsx`：全局译者运行时（票 #153）。`installTranslatorRuntime(locale)` 由连接器在 `apply` 安装，订阅 locale face 的 `getSnapshot()` / `subscribe()`，按 revision 产生新的 `t` 引用并重新封装 `T`（`createTransText(t)`）；主 bundle 组件经 `useTranslator()` 取 `t` / `T`，不保留显式 `t` props 通道。`installTranslatorRuntime` 经 `src/client/index.ts` 供连接器消费；`trans-text.tsx` 的 `TransText` / `createTransText` 保持平台无关。
- `src/client/features/`：面板壳、工作区页面、顾问与操作历史，以及页面样式。票 #155 起拆出 `views.tsx`（四个纯 props 业务视图，各自渲染 `role=tabpanel` 根）、`editor-parts.tsx`（编辑器工具条 / 计划预览 / 文档状态 / 懒加载列表 / 来源层标签）、`view-runtime.tsx`（主页面共享状态的 React 上下文）、`view-entries.tsx`（`ATELIER_VIEW_COMPONENTS` 薄入口表，只收所有者属性 `{ activeViewId }`）；票 #217 把 `page.tsx` 的 `AgentsWorkspace` 拆成入口薄容器 + `use-agents-workspace.ts`（范围 / 视图路由编排）与 `use-agent-editor.ts` / `use-workspace-reload.ts` / `use-workspace-registry-write.ts`（编辑器、回读、registry 写管线）+ `agents-workspace-view.tsx` 纯视图；`advisor.tsx` 拆成入口容器 + `use-advisor-panel.ts` + `advisor-model.ts` 纯派生 + `advisor-parts.tsx` 纯 props 分区。`AgentsWorkspace` 仍经 `renderViews` 回调渲染 `agentAtelier.views` 子槽。
- `src/client/chunks/`：editor / list / registry 三份发布 chunk 源码；list chunk 的 `index.tsx` 只做薄入口，交互状态 / 求值 / 表引擎在 `use-agent-list.ts`，纯视图在 `list-view.tsx`；registry chunk 内两个页（`model-links*` 模型关联、`prompts.tsx` + `prompt-model.ts` 系统提示词）共用同一份 chunk 私有件——`prompts.tsx` 复用 `model-detail.tsx` 的写反馈与 `model-links.ts` 的来源词表，页间共享只发生在 chunk 内部，跨 chunk 源码仍然互不引用（产物层可共享公共依赖 chunk）。模型关联页进一步拆成状态契约 `models-page-state.ts`、受控视图 `models-page-view.tsx` + `use-models-page.ts`、详情壳 `model-detail-pane.tsx`、状态提示 `models-status.tsx`、入口状态机 `use-model-registry-view.ts` + `model-registry-view.tsx`；`model-links.tsx` 只保留既有导入路径的公共 re-export。`use-prompt-lineage.ts` 收拢提示词继承投影的可中止读取 / 迟到丢弃 / 重试 / 写后刷新，两页共用（提示词页卡片、模型详情提示词 / 新增校验 / 重映射候选都消费它）；`group-selection-state.ts` 是 registry chunk 私有纯模块，按 E / A 计数派生复选三态（checked / indeterminate / unchecked，E===0 永远 unchecked），不引入 UI 控件或新窄入口。
- 宿主原语复用（#156 / #157）：list / registry chunk 与主 bundle 的按钮、标签、筛选胶囊、分段切换、输入、复选框、可用性开关、路径与字符图标换成 `@deepseek-ai/dsh-client-ui-primitives/client` 的 `Button` / `Tag` / `Pill` / `SegmentedControl` / `Input` / `Checkbox` / `Switch` / `PathLabel` 与宿主 icon，经宿主加载器解析。主 bundle 的页头刷新、编辑器 chrome（层标签 / 路径 / 关闭）、工具条保存与回退、计划预览、顾问、操作历史与加载失败重试都是同一批原语的普通组件组合（不设 header / editor 扩展点）；`WorkspaceSelect` 保留自定义 combobox 只换 caret / 选中态 icon，原生 `<select>`、`PaneSplitter` 与 CodeMirror 保留。editor chunk 保持 react-free 自绘块头 DOM，`✓` / `↩` 仍由 `dataset.icon` 喂 CSS 伪元素（保留例外）。
- 样式与 DOM 契约（#157）：`styles.css` 全部规则挂在 `.agent-atelier-page` 下并由主 bundle 以 `CSS_STYLE_MARKER`（`dsh-agent-atelier#page`）+ 幂等 `ensure()` 注入；每个视图根显式声明 `[hidden] { display: none }`；接受宿主 renderer 的 `[data-slot]` / `[data-slot-item]` 包装（`display: contents`），不写跨 outlet 直接子选择器。主 bundle 控件全部使用宿主原语，不维护自绘控件样式；现存样式只保留布局、未替换组件（`WorkspaceSelect` / 原生 select / `PaneSplitter`）、chunk textarea 的 `.input` 与 editor chunk 块头按钮的 `.btn` / `.btn-sm`。
- `src/client/index.ts`：client 包公共入口，导出 `AgentControlPage`、`AgentControlIcon`、`ATELIER_VIEW_COMPONENTS`、页面 props、`AtelierMainInjected` 与两个快照切片类型（`WorkspaceListLike` / `SessionListLike`）；DSH slots 适配只消费这一份。
- 三个发布入口：`src/client/chunks/editor/index.ts`（`createDocumentEditor`）、`src/client/chunks/list/index.tsx`（`AgentListView`）与 `src/client/chunks/registry/index.tsx`（`ModelRegistryView` / `PromptRegistryView`）；`scripts/vite-client.config.ts`（由 `scripts/build-client.ts` 调用，元数据 / 插件 / source map 路径策略在 `scripts/client-build/`）从唯一入口 `src/dsh/client/index.ts` 单次构建，经构建期 chunk-loader 替换的动态 `import()` 拆出 `lib/client.editor.js` / `lib/client.list.js` / `lib/client.registry.js` 及可能的共享 chunk（命名规则见 `scripts/client-build/chunks.ts`）；源码层三个 chunk 互相独立，产物层共享 chunk 由主入口 / 懒加载 chunk 注册头 `deps` 先注册（完整构建链与产物规则见 [docs/client/README.md](../../docs/client/README.md#构建链与产物)）。

## 组件拆分与 hooks 约定（票 #217）

- **入口组件只做薄容器**：`AgentsWorkspace` / `AdvisorPanel` / `ModelRegistryView` / `AgentListView` 只接收 props、调用对应 hook、装配上下文或分支渲染；不在入口组件里新增长段状态机、effect 或读写管线。纯视图组件（如 `AgentsWorkspaceView` / `AdvisorPanelView` / `ModelsPageViewLayout` / `AgentListViewLayout`）只收纯 props（数据 + 回调），不持有状态、不跑 effect、不直接调用 client / 宿主服务。
- **业务逻辑落点**：状态、effect、异步读面、写通道与取消控制收进 `use-*.ts` hook（主 bundle 的 `features/use-agents-workspace.ts` / `use-agent-editor.ts` / `use-workspace-reload.ts` / `use-workspace-registry-write.ts` / `use-advisor-panel.ts`；chunk 私有的 `chunks/registry/use-models-page.ts` / `use-model-registry-view.ts`、`chunks/list/use-agent-list.ts`）；无 React / 无 IO 的推导与展示词落 `*-model.ts` 或既有 `model-links.ts` 纯助手。新增逻辑先判断这两类落点，不塞回组件。
- **拆分不留双路径**：实现迁到新文件后，旧入口文件（如 `features/advisor.tsx`、`chunks/registry/model-links.tsx`、`chunks/list/index.tsx`）只做公共导出 / 薄容器 re-export，定义只有一处；状态契约与初始值放 `models-page-state.ts`，不复制第二份。
- **译者座位**：主 bundle 组件（含纯视图分区）经 `useTranslator()` 取 `t` / `T`，不收显式 `t` props；chunk 组件只经 props 的 `t` 座位下传，不 import 主 bundle，也不写 `<T>`。

## 依赖方向

client 层只准跨包读取 contract、control 公共入口及 `client-errors` / `http-client` / `diagnostic-text` / `query` / `model-entry` 子入口，加上 dsh/client 的 `chunk-contracts` / `chunk-loader` / `slot-contracts` 三个窄入口（后者只作 type-only 的 slot 契约与宿主 hooks 声明）；主壳与 chunk 的运行期值只走 control 的浏览器安全窄子入口（避免经 barrel 拉起服务端模块），类型可继续取 `control/index.ts`。node 与 cordis 均为空；第三方库只进入浏览器产物。`@deepseek-ai/*` 的 type-only import 放开（编译期取宿主真实声明）；运行期只许宿主平台模块 `@deepseek-ai/dsh-client-ui-primitives`（bare 与 `/client`），editor chunk 除外——它保持 react-free 自绘。平台 external 清单（React 运行时面加 `ui-primitives`）的唯一来源是 `scripts/platform-runtime.mjs`（React 运行时面来自 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`），import 矩阵与客户端 Vite 构建读同一份。裁决见 [ADR-0012](../../docs/adr/0012-browser-wing-host-type-access.md)。

译者边界：全局运行时只在主 bundle 生效，依赖可注入的 `AtelierLocaleFace`（`getSnapshot` / `subscribe` / `bind` / `register` 的结构镜像），不运行期依赖宿主；三个独立发布 chunk 不能回引主 bundle，仍由挂载器（`EditorMount` / `RegistryMount` / `LazyAgentListView`）经 `ChunkTranslator` 接收当前 `t`。

范围与视图边界：`AgentControlPage` 从 `PropsRuntime<'main'>` 拿 `useWorkspaces` / `useSessions`、从注册面 `AtelierMainInjected` 拿 `useViews` 与可选的 `controlClient` 座位；座位存在时直接作为唯一 client 实例（不再创建 HTTP 回退实例），仅缺席时惰性回退 `createHttpControlClient()`，座位引用在挂载生命周期内稳定（换客户端须重挂载）。顶层无条件调用后把 `useWorkspaces` 快照选择函数、存储面、`views`（视图元数据）与 `renderViews`（绑定 `renderSlot('agentAtelier.views', owner)` 的回调）经 props 下传；`AgentsWorkspace` 仍是纯 props 组件，其 `client` prop 即选出的 `ControlClient`，预览与关系投影回调继续经 `previewHandlerOf` / `registryViewHandlerOf` 结构探测绑定该 client。首帧用 hook 快照 + `sessionStorage` 同步调 `bootstrapScopeChoice({ workspaces, sessions, storage })`；范围推导保留 `workspace-scope.ts` 纯函数，输入为 `WorkspaceListLike` / `SessionListLike` 结构切片。四个条目薄组件从 `view-runtime.tsx` 上下文读共享状态，业务视图（`views.tsx`）只收纯 props；宿主 renderer 细节不进业务组件，测试不经 renderer 也能渲染纯视图。不得 import 真实的 `ui-workspace/client` / `ui-session/client`。

dsh/client 只额外读 contract、control 与 `src/client/index.ts`，不得走 client 深路径。矩阵扫描根已收敛为 `src/`，三个 chunk 作为 client 子层在源码层各自封口：只读 control（公共入口与浏览器安全窄子入口）与 `chunk-contracts`，不能回流主壳或互相 import；产物层允许 Vite 拆出共享 chunk 并在注册头带 `deps`。当前没有构建单测，产物形状与源映射验收留待独立编辑器无头单测（#167/#169）。

预览视图类型能到 chunk 手里，靠的是「形状放 contract」而不是放宽围栏：chunk 读不到 `src/assembly/`，`chunk-contracts` 也读不到，所以 DTO 定义在 `src/contract/prompt-preview.ts`，由 `chunk-contracts` 做 type-only re-export。投影函数仍在 assembly，运行期代码不过界（`test/prompt-preview-seam.test.ts` 守着）。

## 关键符号与落点

| 落点 | 关键符号 / 事实 |
| --- | --- |
| `src/client/features/agent-control-page.tsx` | `AgentControlPage`。页面单 client 实例，座位优先、缺席回退 HTTP：座位存在时作为唯一 client 实例，仅缺席时惰性回退 `createHttpControlClient()`；座位引用在挂载生命周期内稳定，不响应运行期换座位。壳只跑 loading / error / retry；`AgentControlPageProps = Pick<PropsRuntime<'main'>, 'useWorkspaces' \| 'useSessions'> & PropsRenderSlots<'agentAtelier.views'> & AtelierMainInjected`。顶层无条件调用 `useWorkspaces` / `useSessions` / `useViews`，首帧用 hook 快照 + `sessionStorage` 调 `bootstrapScopeChoice({ workspaces, sessions, storage })` 得 `initialChoice`（首次快照即带 cwd）；把 `useWorkspaces`、存储面、`views` 与 `renderViews`（`renderSlot('agentAtelier.views', owner)`）经 props 下传给 `AgentsWorkspace`；首帧快照与后续 compose / plan / commit / invalidate / 预览 / 关系回调全部走选出的 client。 |
| `src/client/ui-react/translator-runtime.tsx` | 全局译者运行时：`installTranslatorRuntime` 安装 / 清理订阅（重挂载不泄漏），`useTranslator()` 返回当前 revision 的 `t` 与封装的 `T`；同一 revision 引用稳定，revision 变化换新 `t` / `T`。 |
| `src/client/ui-react/trans-text.tsx` | `TransText` / `createTransText(t)`：平台无关的译文字段实现（参数、语义元素、未注册键诊断），按 `t` 引用缓存绑定组件；全局 `T` 由运行时封装。 |
| `src/client/ui-react/agent-control-icon.tsx`、`src/client/ui-core/scope-bootstrap.ts` | 纯侧栏图标，以及首帧范围推导 / 失效记忆提示；均不读取宿主实现。 |
| `src/client/features/page.tsx`、`use-agents-workspace.ts`、`agents-workspace-view.tsx`、`use-agent-editor.ts`、`use-workspace-reload.ts`、`use-workspace-registry-write.ts` | `AgentsWorkspace` 入口薄容器：纯 props（`client: ControlClient` 来自页面壳选出的座位或 HTTP 回退 / `views` / `renderViews` / 范围与存储面），调用 `useAgentsWorkspace` 后装配 `ViewRuntime` 切片并经 `ViewRuntimeProvider` 渲染 `AgentsWorkspaceView`（纯 props：页头 + 测量锚点容器）。状态与管线在 hook：范围选择 / 当前视图 id / 聚焦路由（`use-agents-workspace.ts`）；drafts 按「工作空间 + agent」分桶、compose / 保存走 plan 预览再 commit（`use-agent-editor.ts`）；刷新 / 切空间 / registry 写后回读共用的快照管线（`use-workspace-reload.ts`，每次成功回读推进 `refreshKey`，失败不推进；`use-agents-workspace.ts` 另把 `agentListHandlerOf` 绑定为提示词页的 `onAgentList`）；一批在途的 registry 写通道（`use-workspace-registry-write.ts`）。工作空间列表经下传的 `useWorkspaces` 快照选择函数读取（`listStatusOf`），切换记忆经下传的 `storage` 写回。 |
| `src/client/features/views.tsx`、`editor-parts.tsx`、`view-runtime.tsx`、`view-entries.tsx` | 四个纯 props 业务视图（`AgentsView` / `ModelsView` / `PromptsView` / `HistoryView`，各自渲染 tabpanel 根并保持常驻）；编辑器子件（`EditorToolbar` / `PlanPreview` / `DocStatus` / `LazyAgentListView` / `layerLabel`）在 `editor-parts.tsx`，chrome / 空态与重试的按钮、标签、路径（`PathLabel`，自带目录 / 文件名拆分与左侧渐隐）与 icon 走宿主原语（#157）；主页面共享状态上下文（`ViewRuntime` / `useViewRuntime`）；`ATELIER_VIEW_COMPONENTS` 薄入口表（只收所有者属性 `activeViewId`，不读宿主 renderer）。 |
| `src/client/features/advisor.tsx`、`use-advisor-panel.ts`、`advisor-model.ts`、`advisor-parts.tsx` | `AdvisorPanel` 入口只调用 `useAdvisorPanel` 并渲染 `AdvisorPanelView`（纯 props 组合）；切换维度 / 别名草案 / 目标草案三个局部状态在 `use-advisor-panel.ts`；发现分族、别名即时影响、声明清单、选中 agent 规划与展示词在 `advisor-model.ts`（纯派生，可单测）；发现三族、规划表、别名预览与声明清单分区在 `advisor-parts.tsx`（不持有 client 或写操作）；fork 知识库的有意不译语法字面块留在 `advisor.tsx` 以守住 ui-copy 基线。 |
| `src/client/ui-react/abortable-load.ts` | `createAbortableLoad` 与 `useAbortableLoad`；列表、编辑器、registry 与壳快照共用同一状态机。 |
| `src/client/ui-react/editor-mount.tsx`、`src/client/ui-react/registry-mount.tsx` | chunk 的 React 包装；chunk 只收纯数据与回调，不收 client / service 对象。 |
| `src/client/ui-core/workspace-scope.ts`、`src/client/ui-core/scope-bootstrap.ts` | 范围优先级：记住的选择 → 当前会话 cwd → 最近活跃工作区 → 用户全局；输入改为宿主 hook 快照的结构切片，缺失或坏值退化，不抛；`bootstrapScopeChoice({ workspaces, sessions, storage })` 做首帧推导与失效记忆写回，`SCOPE_STORAGE_KEY` / `writeRemembered` 保留。 |
| `src/client/ui-react/panel-header.tsx`、`src/client/ui-react/workspace-select.tsx`、`src/client/ui-core/panel-types.ts`、`src/client/ui-core/panel-focus.ts` | 页签条由 `SegmentedTabs` 渲染（`{ value, label, id, panelId }`，←/→/Home/End 自动激活 + 焦点跟随，宿主实现）；页头只投影视图元数据、不保留本地键盘处理；刷新按钮是宿主 `Button` + 宿主 icon；`WorkspaceSelect` 仍是自定义 combobox（仅 caret / 选中态换宿主 icon，键盘契约不变）；`panelViewId` 对任意视图 id 生成 `panel-view-<id>`；`PanelTab` 与 `panel-focus.ts` 保留内置视图与跨页聚焦路由。 |
| `src/client/features/advisor.tsx`、`src/client/features/operation-history.tsx` | 顾问入口与纯视图分区只渲染 snapshot 的 findings / assemblies（标签 `Tag`、按钮 `Button`，原生 `<select>` 保留），派生在 `advisor-model.ts`、状态在 `use-advisor-panel.ts`；历史只呈现真实 commit 报告与 plan 预览（标签 `Tag`）。 |
| `src/client/ui-react/pane.tsx`、`src/client/ui-core/class-names.ts` | 拖拽夹取与插件命名空间类。 |
| `src/client/ui-core/registry-writes.ts` | 无 React / host 的纯写管线：逐条 `applyRegistryEdit`，折叠报告与 wire failure，成功批次后一次 read-back。 |
| `src/client/chunks/registry/prompt-model.ts`、`prompts.tsx`、`use-prompt-lineage.ts`、`use-preview-agent-list.ts`、`prompt-preview-model.ts`、`prompt-preview.tsx` | 系统提示词页：每模型名一张生效声明卡片，模型 / 层 / 路线 / sysPrompt / 别名 / 只读事实只消费服务端 `PromptLineageView`（`onPromptLineage`，可中止、迟到丢弃、失败重试、`refreshKey` 推进或回读失败重试刷新），不重跑层合并、不从快照重建；客户端保留显示词、草稿（按「范围 + 模型名」分桶 / 脏标记 / `setSysPrompt` 空串 = 移除字段）、写状态、页面级一次写反馈与跨页落点滚动 + 高亮（定时器只在卸载时清理）。预览 agent 名单经 `onAgentList` 读 `/agents` 集合（#268）：`use-preview-agent-list.ts` 负责可中止 / 迟到丢弃 / 失败重试 / loading-ready-error-未接线状态，`prompt-preview-model.ts` 的 `previewStateForAgents` 在名单就绪后保持有效选择或选排序第一项（不自动请求预览），选中项被移除时中止在途预览；`prompt-preview.tsx` 的四态呈现与禁用说明只消费 `PreviewAgentList`，不再消费 `snapshot.agents`。 |
| `src/client/chunks/list/index.tsx`、`use-agent-list.ts`、`list-view.tsx` | 列表 chunk 入口 `AgentListView` 只调用 `useAgentList` 并渲染 `AgentListViewLayout`；查询 UI 状态（搜索 / 层 / 排序 / 视图模式）、冻结查询组装、表引擎与选中滚动在 `use-agent-list.ts`；行投影为纯数据 `AgentListRow[]`，布局在 `list-view.tsx` 只收纯 props。 |
| `src/client/chunks/registry/registry-model.ts`、`model-links.ts`、`model-links.tsx`、`model-detail.ts`、`alias-detail.ts`、`registry-view-read.ts`、`models-page-state.ts`、`models-page-view.tsx`、`use-models-page.ts`、`model-detail-pane.tsx`、`models-status.tsx`、`use-model-registry-view.ts`、`model-registry-view.tsx` | 模型关联页：`ModelRegistryView` 入口只做分支渲染，状态机在 `use-model-registry-view.ts`（UI 状态、token 感知 `onRegistryView(query, { signal, ifNoneMatch? })` 投影读取、`onPromptLineage` 继承投影读取、写 / 链 / 复制 / 聚焦管线与 #269 整组可用性写动作）；`registry-view-read.ts` 的 `useRegistryProjection` 收拢可中止请求、旧响应丢弃、已见行缓存（按 handler / cwd 隔离）、隐藏选中行补读、聚焦行查询与写后条件回读 `revalidate`（etag 按 handler + 查询缓存；304 / 同 token 不动视图、token 变替换、无 etag 降级一次无条件重取、不重试、失败静默）；行 / 计数 / 可用性 / 组事实 / 健康观测都来自 DTO，项目 → 合并回退读 `RegistryView.availability.spaces.project`。受控视图 `ModelsPageView`（`models-page-view.tsx`）只组合 `use-models-page.ts` 与 `ModelsPageViewLayout` 纯布局；详情壳在 `model-detail-pane.tsx`、状态提示在 `models-status.tsx`；`model-links.tsx` 保留公共 re-export，状态 / props 契约在 `models-page-state.ts`。`registry-model.ts` 只保留展示词、结构化路线比较与 `rowKey`；`model-detail.ts` / `alias-detail.ts` 保留展示、删除/新增校验、重映射预览与写结果词表：详情提示词、新增层路径 / 重名与重映射候选读 `PromptLineageView`（缺席时 fail-closed / 说明，不回落快照），重映射受影响集合读 `AliasRow.users`。`RegistryViewProps`（#268 不再携带 `snapshot`）携带必填 `refreshKey: number`、`onAgentList`、`onRegistryView`（#269 token 感知结果）与 `onGroupAvailability`（#269 组可用性写，缺席时整组按钮禁用 + 未接入说明）及既有 `onPromptLineage`；`model-detail.ts` / `model-detail.tsx` 的 `ModelWriteUi` 增 `done-group` 变体与 `error` 可选的 `rejections` / `report`，写反馈结构化呈现 `skipped`（成员名 + `built-in` / `missing-path` 文案）与 `unchanged`（已是目标状态（无写入））、计划拒绝与写阶段失败；`GroupSection` 恢复 `.model-group-action-row` 整组启停按钮（动作只由 `group.available` 推导，文案整组停用 / 整组启用，成员 ≤1 隐藏，不枚举成员 / 不拼 `edits[]`、不按空间 / 只读过滤，点击期间统一 `writeBusy`）；写后回读成功推进 `refreshKey` 触发重取、回读失败经 `outcome.reloadError` 触发本地重试。 |
| `src/client/chunks/registry/group-selection-state.ts` | registry chunk 私有纯模块（不进 `src/client/index.ts` / `chunk-contracts`）：`groupSelectionCheckState(effectiveCount, activeCount)` 输出三态，E===0 无 / 禁用且不得 checked；无 React / node / control 运行期 import，不重写 `modelGroupOf` / 层合并 / 折叠 / 选择求值。本票只落纯函数，不新建组选择 UI 控件 / 草稿 / 写后刷新编排。 |

registry chunk 不再保留本地行构造、查询求值、池推导、组折叠规则或路线拼接身份键；服务端关系投影是唯一规则来源。`RegistryViewProps`（#268 移除 `snapshot`）携带必填 `refreshKey: number` 与 `onRegistryView` / `RegistryViewHandler`、`onPromptLineage` / `PromptLineageHandler`、`onAgentList` / `AgentListHandler`；DTO 仅 type-only 引用 `src/control/index.ts`（含 `AgentCollectionPayload`），不在 `chunk-contracts` 重导出或造镜像（含 `RegistryView.groups` 的 `activeMembers` / `selection` / `management` / `selectionSource` / `diagnostics` 与顶层 `diagnostics`）。registry 两页（模型关联 / 系统提示词）不再消费 `ControlSnapshot`；shell / 列表 / 顾问 / 编辑器保留快照主读路径，不再新增 snapshot 推导。

## 测试 seam

- 构建产物：当前没有构建单测（原产物形状测试随单入口 Vite 迁移删除，#174）；产物形状与源映射验收留待独立编辑器无头单测（#167/#169）。
- `test/chunk-primitives.test.tsx`：jsdom 下经修好的宿主桩真实加载 `ui-primitives`（不靠 stub），断言 list / registry chunk 的宿主原语 DOM 契约；`test/chunk-i18n.test.ts` 的密封舱断言同钉宿主运行期依赖只限 `ui-primitives`（editor chunk 为零）。
- `test/main-primitives.test.tsx`：主 bundle 的控件替换（`PathLabel` / `Tag` / `Button` / 宿主 icon / 错误重试）DOM 契约与交互回调；`test/pane-layout-css.test.ts` 另钉样式全部挂在 `.agent-atelier-page` 下、视图根 `[hidden]` 与旧控件样式退役。
- `test/panel-focus.test.ts`、`test/panel-header.test.ts`、`test/panel-shell.test.ts`：页签、页头（`SegmentedTabs` 真实 tablist 的 jsdom 键盘切换）、聚焦与壳行为；纯视图元素经 `test/support/views.tsx` 渲染，不经宿主 renderer。
- `test/workspace-scope.test.ts`、`test/agent-control-page.test.tsx`：范围纯推导（首帧 cwd、记忆优先、失效退化、列表不可用）与壳的数据链（首次快照 cwd、失效提示、降级）；页面级座位消费（显式传 `controlClient` 覆盖首帧快照、compose / chainReport / plan / commit / applyRegistryEdit / invalidate / 刷新快照、预览与关系回调，且 `fetch` 零调用）与座位缺席时 HTTP 回退（按请求路径与 `cwd` 参数断言）。
- `test/dsh-client-apply.test.ts`：连接器注册面（两座注册、无 locale 座位、`main` 子槽声明与 `useViews` 注入面、四个内置条目、页签来源快照与第三方条目、全局译者运行时安装 / 清理）；并复用 `injectedFace` 渲染 `main` 页面组件，端到端覆盖默认 RPC、调试口 URL / config `rest`（不触发 `$mount`）、无 `remote` 与本地 `$mount` 抛错落 REST 四组选面。
- `test/host-client-views.test.tsx`：jsdom slot bench（真实 `SlotRegistry` / renderer / locale，挂载真的 `apply` 与 `main` 面板）：全部条目常驻、切 `activeViewId` 只切 `hidden` 不卸载、`SegmentedTabs` 键盘切换、locale 切换后页签标签与视图文案更新。
- `test/advisor-panel.test.ts`、`test/advisor-model.test.ts`、`test/registry-chunk.test.ts`、`test/abortable-load.test.ts`：顾问渲染、拆出的纯派生 / 展示词助手、chunk 挂载与共享状态机。
- `test/agents-workspace.test.tsx`、`test/agent-list-view.test.tsx`、`test/model-registry-actions.test.tsx`：票 #217 拆分后的关键回归——工作空间切换 / 失败回退 / 刷新失败与分桶选中；列表搜索 / 筛选 / 排序 / 视图切换；复制反馈与删除二次确认走单一写通道。
- `test/registry-prompts-page.test.ts`：系统提示词页的生效声明卡片、草稿分桶与脏标记、`setSysPrompt`、回读失败保留草稿、写反馈只出现一次，以及高亮的 effect 结构（TS AST 断言，含 CSS 断点与常量同源断言）。
- `test/registry-prompts-view.test.tsx`、`test/prompt-lineage-request.test.ts`、`test/agent-list-request.test.ts`：`onPromptLineage` / `onAgentList` 的页面接线与提示词页异步投影 / 预览名单读取（可中止 / 迟到丢弃 / 失败重试 / 写后回读刷新与清草稿；loading / ready / error / 未接线四态、选择校正与移除时中止预览），以及 handler 绑定 `cwd` / `signal`、缺省能力返回 `undefined`、页面 / 挂载器透传。
- `test/registry-model*.test.ts`、`test/registry-alias-detail.test.ts`、`test/registry-i18n-batch3/4.test.ts`：模型关联页展示 / 选择 / 空态 / 详情 / i18n 与迁移守卫；DTO 由 `test/support/registry-view.ts` 经真实 control 投影生成。
- `test/registry-group-selection-state.test.ts`：registry chunk 私有纯函数三态 E/A 边界（checked / indeterminate / unchecked 与 E===0 不得 checked）及浏览器边界守卫（DTO 只在 control、不进 `chunk-contracts` 或新运行期窄入口）。
- `test/registry-model-view.test.tsx`：异步投影读面的查询中止与迟到响应丢弃、错误重试、已见行缓存保详情、写后 `refreshKey` 重取隐藏选中行与 handler / cwd 切换缓存隔离；`test/registry-view-port.test.ts`：内存 / HTTP 适配器共享契约、错误映射与进行中 abort；`test/registry-view-request.test.ts`：页面 handler 注入与透传、优先 `readRegistryView` 并转发 `ifNoneMatch`、缺能力回退无 etag；`test/registry-group-availability.test.tsx`：整组开关动作推导 / busy / 未接入说明 / 写反馈 / 条件回读；`test/group-availability-request.test.ts`：页面 binder 与 models slice 注入、缺省能力返回 `undefined`、契约与透传；`test/agent-read-port.test.ts`：`AgentReadPort.listAgents` 三适配器同值、GET 查询与 abort；`test/agents-workspace.test.tsx`：成功回读推进 `refreshKey`、失败不推进、`onAgentList` / `onGroupAvailability` 接线。
- 写路径由 `test/control-client.test.ts` 与 `test/host-wiring.test.ts` 覆盖协议，界面测试不复制协议。

## 不做的事

- 不 import `node:*`、不执行磁盘 I/O、不读环境变量。
- 不运行期 import `ui-primitives` 以外的 `@deepseek-ai/*`（type-only import 可以），不从 `src/dsh/host/` 取实现。
- 不 import 宿主 `ui-workspace` / `ui-session` 的真实类型声明：它们与 slot 契约（`src/dsh/client/slot-contracts.ts`）的钩子声明在同一编译单元里互斥。
- 数据只经宿主标准 hooks（`PropsRuntime<'main'>`）与下传的纯 props 交付，`AgentsWorkspace` / `PanelHeader` / `WorkspaceSelect` 保持纯 props，不自建宿主客户端服务读取面。页签来源快照源只投影 `agentAtelier.views` 视图条目元数据（条目账本 + 本地 label 解析 + slots / locale 订阅），不承担范围数据。
- 不把宿主 renderer / slot 细节写进业务组件；四个视图条目只拿所有者属性 `{ activeViewId }`、共享状态走 React 上下文；不在页头或页面硬编码页签清单；页签键盘由宿主 `SegmentedTabs` 提供，页签标签按宿主 `resolveSlotLabel` 等价语义本地解析，不运行期 import 宿主 `resolveSlotLabel` / `dsh-client-store`。
- 主 bundle 组件不收显式 `t` props（全局运行时之外的显式座位只存在于 chunk 接口 `ChunkTranslator`）；测试 / 嵌入通过可注入 locale face 安装同一运行时。
- 不在视图里重算列表查询、模型链或装配计划。
- 不在客户端重算关系行、池、fan-in / reach、组折叠、健康或路线拼接身份；模型关联页只消费服务端 `RegistryView` DTO，旧 `snapshot` 推导与类型镜像已删除。
- 不在客户端从 `ControlSnapshot` 重建提示词继承卡片、详情提示词、新增层事实或重映射候选；系统提示词页与模型详情只消费服务端 `PromptLineageView` / `RegistryView` 投影（草稿、显示词与写状态仍在客户端）。
- 不在客户端重写 `modelGroupOf` / 层合并 / 组折叠 / 选择求值；组选择事实只消费 `RegistryView.groups` DTO，复选框三态只经 registry chunk 私有纯函数按 E / A 计数派生（不从 `selection.mode` / `selection.active` 反推，也不新增 `chunk-contracts` 镜像或运行期窄入口）。
- chunk 源码层不 import 主 bundle 或另一个发布 chunk（产物层共享 chunk 由 Vite 从公共依赖拆出并登记 `deps`）；插件样式只由主 bundle 注入（宿主原语自身样式由宿主提供）。主 bundle 控件只用宿主原语，不保留自绘旧控件样式；editor chunk 的 `btn btn-sm` 与 `dataset.icon` 例外保持原实现。
- 不做 UI 状态持久化（除工作空间选择的 sessionStorage 记忆）。

## 收口边界

- 包抽象 2 已落定：泛 UI 按 ui-core / ui-react / features 分层，三个发布 chunk 的源码归 chunks；DSH 侧只保留 slots 注册、slot 契约与 chunk 契约 / 加载（在 `src/dsh/client/`）。范围链收敛到宿主标准 hooks + ui-core `workspace-scope.ts` 纯推导 + `sessionStorage` 记忆，连接器不自建数据读取面。
- 预览视图 DTO 的唯一定义在 `src/contract/prompt-preview.ts`，`chunk-contracts` 只做 type-only re-export；不为 chunk 放宽矩阵围栏。
- 源码层跨 chunk 共享只发生在各自 chunk 内部（产物层公共依赖可由 Vite 拆成共享 chunk）；新增源码共享先判断归属（client 公共入口 / contract / chunk 私有件），不新增跨 chunk 直接引用。

## 改动时同提交更新的文档

- [docs/client/README.md](../../docs/client/README.md)：职责、概念地图、不变量或公共入口变化时同步。
- [docs/README.md](../../docs/README.md)：能力域表、子入口清单或索引变化时同步。
- `scripts/platform-runtime.mjs` / `scripts/jsx-runtime.ts`：平台 external 清单（含 React 运行时面）变化时同步矩阵、客户端 Vite 构建（`scripts/vite-client.config.ts`）与 [ADR-0012](../../docs/adr/0012-browser-wing-host-type-access.md)。
- 对应 ADR（如 [ADR-0008](../../docs/adr/0008-domain-package-layout.md)）、`scripts/checklist/matrix.mjs` / `scripts/checklist/self-test.mjs` 与 `scripts/vite-client.config.ts` / `scripts/build-client.ts` / `scripts/client-build/`：入口、产物形状或构建链变化时同步。
