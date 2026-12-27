# Client 界面翼

状态：**写实**（2026-12-17）。

面向维护者与设计者：读这一页知道浏览器面板由哪几层组成、哪些规则归它、哪些归别的域。实现落点、依赖方向、测试 seam 与不做的事见 [src/client/AGENTS.md](../../src/client/AGENTS.md)。

## 职责

浏览器界面翼负责「智能体工坊」面板：消费连接器选出的 `controlClient` 座位（仅座位缺席时回退创建 HTTP control client）、经 `agentAtelier.views` 子槽渲染四个内置视图条目（智能体 / 模型关联 / 系统提示词 / 操作历史，全部常驻、只切 `hidden`）、懒加载编辑器与列表 / registry chunk、把草稿走 `/plan` → `/commit` 的写管线，并维护工作空间范围与操作历史。页签由视图条目元数据生成：连接器在 `apply` 时同步注册四个轻量视图条目（id / order / label thunk），第三方插件按同一所有者属性 / hidden 契约注册（契约见 [dsh README 的运行时契约](../dsh/README.md#agentatelierviews-运行时契约)）；页签条用宿主 `SegmentedTabs`（←/→/Home/End 由它自己实现），文案标签随 locale 重读。control 三适配器已提供可选的单实体资源写端口 `ResourceWritePort`（#261），但界面翼仍走既有 `/plan` → `/commit` 草稿写管线，写面 UI 迁移不在 #261 范围内。

- 界面翼只消费 control 的线形契约与纯数据；不实现 compose / resolve / 查询求值，不访问 `node:*`；对宿主包只做 type-only import，运行期只取宿主平台模块 `ui-primitives`（editor chunk 例外，保持 react-free 自绘；[ADR-0012](../adr/0012-browser-wing-host-type-access.md)）。chunk 源码层各自封口（互不 import、不回流主壳），产物层可由 Vite 自然拆出共享 `client.<name>.js` chunk 并在注册头带 `deps`；列表与 registry 的平台 external 是 `scripts/platform-runtime.mjs` 的平台清单（React 运行时面来自 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`：`react` 与 automatic JSX 转换合成的 `react/jsx-runtime`，加宿主平台模块 `ui-primitives`），编辑器 chunk 不依赖 React，也不取宿主原语。列表与 registry chunk 的控件已换成宿主 `Button` / `Tag` / `Pill` / `SegmentedControl` / `Input` / `Checkbox` / `Switch` / `PathLabel` 与宿主 icon；主 bundle 的页头刷新、编辑器 chrome（来源层标签 / 路径 / 关闭）、工具条保存与回退、计划预览、顾问、操作历史、空态与加载失败重试也换成同一批宿主原语（#157）：路径走 `PathLabel`（自带目录 / 文件名拆分与左侧渐隐）、标签走 `Tag`、按钮走 `Button`、字符图标走宿主 icon；`WorkspaceSelect` 保留自定义 combobox 只换 caret / 选中态 icon，原生 `<select>`、`PaneSplitter` 与 CodeMirror 保留。编辑器 chunk 的块头 chrome 仍是自绘 DOM（`✓` / `↩` 由 `dataset.icon` 喂 CSS 伪元素，保留为例外）。

主 bundle 的文案经连接器安装的全局译者运行时（`t` / `TransText` / `T` 三层）：`useTranslator()` 取当前 `t` / `T`，运行时订阅可注入 locale face 的 revision，按 revision 换新 `t` 引用并重新封装 `T`，卸载清理订阅；组件不收显式 `t` props。独立 chunk 不能回引主 bundle，仍由挂载器经 `ChunkTranslator` 接收当前 `t`。

工作空间 / 会话范围数据由宿主 `main` 座位的标准 hooks 交付：`AgentControlPage` 经 `PropsRuntime<'main'>` 顶层无条件调用 `useWorkspaces` / `useSessions`，并经注册面注入的 `AtelierMainInjected` 顶层调用 `useViews` 读取页签来源快照、消费可选的 `controlClient` 座位（座位存在时直接作为唯一 client 实例，仅缺席时回退 HTTP 客户端；座位引用在挂载生命周期内稳定）；首帧用 hook 快照 + `sessionStorage` 同步调 `bootstrapScopeChoice({ workspaces, sessions, storage })` 得 `initialChoice`（首次快照即带 cwd），再把 `useWorkspaces` 快照选择函数、存储面、`views`（视图元数据）与 `renderViews`（绑定 `renderSlot('agentAtelier.views', owner)` 的回调）经 props 下传给 `AgentsWorkspace`。主页面持有 snapshot / drafts / save / reports / 焦点回调与当前视图 id，通过 React 上下文（`view-runtime.tsx`）把纯 props 切片供给四个条目薄适配层（`ATELIER_VIEW_COMPONENTS`），业务视图（`views.tsx`；编辑器子件在 `editor-parts.tsx`）只收纯 props，测试不经宿主 renderer 也能渲染；`PanelHeader` / `WorkspaceSelect` 保持纯 props。票 #217 起入口组件（`AgentsWorkspace`、`AdvisorPanel`、`ModelRegistryView`、`AgentListView`）只做薄容器：状态 / effect / 读写管线收进 `use-*.ts` hook，无 React 的派生与展示词收进 `*-model.ts` 纯助手，纯视图组件（如 `AgentsWorkspaceView`、`AdvisorPanelView`、`ModelsPageViewLayout`、`AgentListViewLayout`）只收纯 props；旧入口文件保留公共 re-export 或薄容器，不留双路径。范围推导仍是 `workspace-scope.ts` 的纯函数，输入为 `WorkspaceListLike` / `SessionListLike` 结构切片；连接器只做注册面注入与字典 / 运行时生命周期，不读取宿主客户端服务，也不 import 真实的 `ui-workspace` / `ui-session` 类型声明（[src/client/AGENTS.md](../../src/client/AGENTS.md)）。

## 概念地图

- **界面分层**：界面翼（client）——面板壳、页面状态机、泛 UI 与三个发布 chunk 的浏览器侧能力域。
- **懒加载与写回**：面板 chunk（client chunk）、草稿写管线（panel write pipeline）——三个源码层各自封口、产物层可共享 `client.<name>.js` 共享 chunk 的懒加载发布产物，与统一 `/plan` → `/commit` 的草稿写路径；组选择写面经可选 `GroupSelectionPort` 交叉能力消费（`planGroupSelection` / `applyGroupSelection`，不扩冻结 `ControlClient`、本票不新增客户端 UI / 草稿 / 历史），RPC 可取 `accepted → committed → state` 帧回调，REST 只接受一元终态降级。
- **译者运行时**：全局译者运行时（global translator runtime）、译者三层（`t` / `TransText` / `T`）——连接器在 `apply` 安装、按 locale revision 生成新 `t` 引用并封装 `T` 的主 bundle 翻译运行时，以及 `t` / `TransText` / `T` 三层分发；独立 chunk 仍经 `ChunkTranslator` 收当前 `t`。

## 心智模型与不变量

### 构建链与产物

构建口径（#173/#174）：客户端由 `scripts/vite-client.config.ts` 组装的单入口 Vite lib CJS 配置（`scripts/build-client.ts` 调用；chunk 元数据、插件与 source map 路径策略分在 `scripts/client-build/` 的内聚模块）一次产出 `lib/client.js` 与 Vite 自然拆出的懒加载 / 共享 chunk。构建期 chunk-loader 插件按 `scripts/client-build/chunks.ts` 的 `CLIENT_CHUNKS` 元数据把 `src/dsh/client/chunk-loader.ts` 替换为对三个 chunk 源入口的动态 `import()`；client 主壳与 chunk 的运行期值只经 control 的浏览器安全窄子入口（`query.ts` / `model-entry.ts` / `client-errors.ts` / `diagnostic-text.ts`）进入构建图，不经过 `control/index.ts` barrel。产物按 chunk 元数据生成 `window.__ModuleLoader__.load` 的注册头与 `deps`（Vite 拆出的共享 chunk 列入引用方 `deps` 先注册），CJS 产物里的动态 chunk require 再改写成宿主 `require.async('./client.<name>.js')`。平台 external 统一取 `scripts/platform-runtime.mjs` 的 `PLATFORM_EXTERNALS`（React 运行时面来自 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`）；每个 JS 产物都带 Vite 原生 flat v3 source map（保留 `sourcesContent`，sources 由 `scripts/client-build/sourcemap.ts` 单点归一为根相对虚拟路径：根内 `/src/...`、根外 `/node_modules/...` 或 `/__external__/...`、虚拟源 `/__virtual__/...`，不输出物理绝对路径或带 scheme 的 URL）。`.css` 导入由构建插件内联为幂等 `ensure()` 模块，不产出 CSS asset；构建前只清理 `client.js` / `client.<name>.js` 及其 `.map` 与历史 CSS asset，不碰 tsc 主机产物。当前没有构建单测；产物形状与源映射验收留待独立编辑器无头单测（#167/#169）。

JSX 口径（票 #110）：全仓统一 **automatic runtime**——`tsconfig.json` 是 `jsx: "react-jsx"`，客户端构建在 `scripts/vite-client.config.ts` 的 Oxc 配置里显式钉死 production + automatic（`importSource: 'react'`），React 运行时面 external 的唯一来源是 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`（经 `scripts/platform-runtime.mjs` 汇总）。TSX 是一等源语法，不需要逐文件 `@jsxRuntime` 编译指示；产物里的 `require("react/jsx-runtime")` 由宿主模块加载器解析（宿主 platform seed 提供该模块）。

写法口径：界面翼组件**全部是 TSX**，`h()` / `createElement()` 保留可用但非推荐。转换判据（逐形状对照表、四个会咬人的坑、怎样证明渲染没变）见 [tsx.md](../reference/tsx.md)。**2026-12-01 起 `src/client/` 的 `h()` 调用为 0**：列表与 registry 两个 chunk 的产物现在真的 `require("react/jsx-runtime")`（editor chunk 仍 react-free）。

- **视图不重算域规则**：不在视图里重算列表查询、模型链或装配计划；chunk 只收纯数据与回调，不收 client / service 对象。
- **入口薄容器与 hooks 分工**：入口组件只接收 props、调用对应 hook 并装配纯视图 / 上下文；纯视图组件只收纯 props（数据 + 回调），不持有状态、不跑 effect、不直接调用 client 或宿主服务。主 bundle 的 state / effect / 读面 / 写通道落 `features/use-*.ts`，无 React 派生落 `*-model.ts`；chunk 内部按同一规则拆（`chunks/list/use-agent-list.ts` + `list-view.tsx`，`chunks/registry/use-models-page.ts` / `use-model-registry-view.ts` + 纯视图），拆分后实现只有一处。约定细则见 [src/client/AGENTS.md](../../src/client/AGENTS.md)。
- **模型关系与提示词继承都消费服务端投影**：页面把唯一 `ControlClient` 的可选 `RegistryViewPort` 绑定当前 `cwd` / `signal` 成 `RegistryViewProps.onRegistryView`，把可选 `PromptLineagePort` 绑定成 `onPromptLineage`。模型关联 chunk 只保留查询 UI 状态并发可中止请求，行、计数、可用性、组事实与 `healthObservation` 全部来自服务端 `RegistryView` DTO，项目 → 合并回退读 `availability.spaces.project`，重映射受影响集合读 `AliasRow.users`；#264 起 `RegistryView.groups` 的 `members` / `activeMembers` / `selection` / `management` / `selectionSource` / 组级诊断与模型类别顶层 `diagnostics` 同样只消费服务端投影，客户端不重写 `modelGroupOf` / 层合并 / 组折叠 / 选择求值；组选择复选框三态由 registry chunk 私有纯模块 `group-selection-state.ts` 按 E / A 计数派生（checked / indeterminate / unchecked，`E===0` 永远 unchecked），本票不新建 UI 控件、草稿或写后刷新编排。系统提示词页的卡片与模型详情的提示词 / 新增校验 / 重映射候选取自服务端 `PromptLineageView`，客户端只保留显示词、草稿与写状态，删除从 `ControlSnapshot` 重建继承事实的平行推导。已见行缓存按 handler（绑定 `cwd`）隔离，继承投影读取同样可中止、丢弃迟到回答、失败重试并随写后快照变化重取，切换工作空间不串数据。`snapshot` 只保留提示词预览的 agent 名单与写后刷新触发等过渡消费；过渡移除随预览 / Agent 资源读取迁移（本票不新建移除票，登记于模块指南与实施容器 #257；迁移前不新增 snapshot 继承推导）。
- **视图条目常驻且来源唯一**：`agentAtelier.views` 的视图条目账本（`entriesOfSlot` + label thunk）是页签 id / 顺序 / 标签的唯一来源；全部条目一次挂载、按所有者属性 `activeViewId` 切 `hidden` 不卸载，切页签不丢编辑器 / 草稿 / 滚动状态。内置四视图与第三方视图条目遵守同一契约；页面不硬编码页签清单，业务组件不接触宿主 renderer。
- **主 bundle 样式与 DOM 契约**：样式全部挂在 `.agent-atelier-page` 下并由主 bundle 以 `CSS_STYLE_MARKER`（`dsh-agent-atelier#page`）+ 幂等 `ensure()` 注入；每个视图根显式声明 `[hidden] { display: none }`；接受宿主 renderer 的 `[data-slot]` / `[data-slot-item]` 包装（`display: contents`），不依赖跨 outlet 直接子选择器。主 bundle 控件全部使用宿主原语，不维护自绘控件样式；现存样式只保留布局、未替换组件（`WorkspaceSelect` / 原生 select / `PaneSplitter`）、chunk textarea 的 `.input` 与 editor chunk 块头按钮的 `.btn` / `.btn-sm`。
- **chunk 源码层各自封口，产物层可共享 chunk**：源码层三个发布 chunk 互不 import、不能回流主壳，运行期值只走 control 的浏览器安全窄子入口；跨 chunk 与主壳只经 `chunk-contracts` 与挂载器交换形状（当前 `t` 经 `ChunkTranslator` 传入），插件样式只由主 bundle 注入（宿主原语自身样式由宿主提供）。产物层由 Vite 从公共依赖自然拆出 `lib/client.<name>.js` 共享 chunk（如 `lib/client.control.js` / `lib/client.diagnostic-text.js` 或等价），主入口与懒加载 chunk 的注册头带同步 `deps`；源码层封口不等于产物层彼此零依赖。
- **registry chunk 内两页共享私有件**：模型关联与系统提示词两页共用同一份 chunk 私有件（`prompts.tsx` 复用 `model-detail.tsx` 的写反馈与 `model-links.ts` 的来源词表），另含私有纯模块 `group-selection-state.ts`（按 E / A 计数派生复选框三态，模型页与提示词页未来共用）；页间共享只发生在 chunk 内部；跨 chunk 源码仍然互不引用（产物层仍可共享公共依赖 chunk）。DTO 仍只在 `src/control/index.ts` 以 type-only 引用，`chunk-contracts` 不重导出或镜像组选择 / 管理归属类型，也不新增运行期窄入口。
- **预览投影发生在宿主侧**：`/prompt-preview` 拿到 `assembly` + 账本后立刻调 `buildPromptSegments`，随回答送出 `segments`。降级档（非完整档）没有装配产物，给的是空骨架（来源组按 `PROMPT_SOURCE_ORDER`、组内无段）；它不表示「装配了但没贡献」，那个区别只由 `degraded` 的在场表达，UI 在降级档不摆来源组。
- **`plan-failed` 是唯一例外**：它属于 ① 的残缺形态——装配真的跑完了，`assembly` / `ledger` / `segments` 都是真数据，只有本仓规划算不出来（清单第 13 项）。所以 UI 在 `plan-failed` 下照摆来源组、照摆段数徽标（与 ① 档同一判据），只把档位标签换成 warn 色调；它既不是「装配失败」，也不是「装配了但没贡献」。按「降级档一律不摆来源组」写代码会把这一档做错。

## 何时用 / 何时不用

- **何时用**：改面板壳、页签 / 聚焦路由、页面状态机、chunk 挂载与构建产物形状、草稿写管线、工作空间范围推导或提示词预览呈现时。
- **何时不用**：写面算法与查询规则归 control；HTTP 路由、slots 注册与 chunk 加载器归 dsh；模型链归 resolve；装配规划归 assembly。去哪找细节：目录职责、依赖方向、关键符号与测试 seam 见 [src/client/AGENTS.md](../../src/client/AGENTS.md)；TSX 写法见 [tsx.md](../reference/tsx.md)。

## 公共入口与链接

- `src/client/index.ts`：client 包公共入口，导出 `AgentControlPage`、`AgentControlIcon`、`ATELIER_VIEW_COMPONENTS`（四个内置视图条目薄入口）、页面 props、`AtelierMainInjected` 与两个快照切片类型（`WorkspaceListLike` / `SessionListLike`）；字典注册、全局译者运行时安装与 `AtelierLocaleFace` 也经这一份出去，DSH slots 适配只消费这一份。
- 三个发布入口：`src/client/chunks/editor/index.ts`（`createDocumentEditor`）、`src/client/chunks/list/index.tsx`（`AgentListView`）与 `src/client/chunks/registry/index.tsx`（`ModelRegistryView` / `PromptRegistryView`）；`scripts/vite-client.config.ts` 的单入口构建把这三个源入口拆成 `lib/client.editor.js` / `lib/client.list.js` / `lib/client.registry.js`（chunk 文件名规则见 `scripts/client-build/chunks.ts`），并可能产出 Vite 自动拆分的共享 chunk（如 `lib/client.control.js` / `lib/client.diagnostic-text.js` 或等价）；完整构建链与产物规则见上文「构建链与产物」。
- 链接：[client 开发说明](../../src/client/AGENTS.md)、[TSX 写法规范](../reference/tsx.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[docs/README.md](../README.md)、[GLOSSARY](../../GLOSSARY.md)。
