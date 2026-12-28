# 宿主接线与面板：从 Cordis 行到侧栏

状态：**现行学习文档（2026-12-17）**。

前面几页讲的是领域能力：发现、模型选择、组装与写入。它们要真正出现在 DSH 里，还需要宿主插件行把服务挂到 Cordis 上下文、控制路由接 HTTP 请求、浏览器侧把面板注册进 slots 并懒加载 chunk。这一页是最后一站，之后可以从 quick starts 直接动手。

## 问题：领域服务齐了，用户还看不到入口

领域包只暴露纯函数与服务对象，不注册路由、不碰宿主生命周期。要让用户在侧栏点开「智能体工坊」，必须有人把服务绑定到 DSH 的上下文，把 HTTP 信封校验放在域的公共面之前，并把浏览器组件按宿主 slots 契约挂上去。

## 宿主侧

### 宿主插件行

`cordis.patch.yml` 中按子路径挂载的插件条目：`/core`、`/assembly`、`/summon`、`/providers/fs` 与裸包名行分别调用对应入口；裸包名 `role: 'ui-host'` 只挂控制路由。包根的裸包名行省略 config 时是 all-in-one 兼容入口（core ＋ assembly ＋ summon ＋ providers），不包含控制路由（`src/dsh/host/plugin.ts`）。最小安装面由 `cordis.patch.yml` 的五条行组成。

### 控制路由

`/agent-atelier/*` 固定 HTTP 路由集合及其信封校验、mutation 标记头、宿主 WebServer 路由准入（`auth`）与请求大小上限（[`CONTROL_ROUTE_PATHS`](../reference/dsh.md#controlroutepaths)、[`dispatchControlRequest`](../reference/dsh.md#dispatchcontrolrequest)）。三读面 `/state`、`/registry-view`、`/prompt-lineage` 返回带引号强 `ETag` 的内容清单令牌并按精确 `If-None-Match` 回 304；`/agents`、`/models` 是读资源 prefix 路由（集合 / 详情（agent 详情带 `framing` / `blocks`、无 HTTP ETag；模型详情带内容清单 `ETag` / 304）/ 单槽 `chunks/<slot>` / `chain-report` / `prompt-previews`；集合式 `chunks` 数组与 `document` 已删除；RPC 保留 chunk 方法），除模型详情与单槽 chunk 外，集合、Agent 详情、派生资源与 `/aliases`、`/findings`、`/assemblies`、`/registry-layers` 投影不设 HTTP ETag；`DELETE /cache?cwd=…` 按解析后的 projectRoot / 用户全局 `''` 清该作用域扫描 / 摘要缓存（204，marker-only，不推进令牌），旧 `POST /invalidate` 保持全局清空。旧动作路由 `/compose`、`/chain`、`/prompt-preview` 保留为兼容 alias，`/invalidate` 保留为兼容入口，`/plan`、`/commit`、`/registry` 保持 legacy 兼容写路由。它只校验信封并调用 control 公共面，不实现域规则；cwd 缺失或坏值退到用户全局，非字符串才是 400。

### slots 注册

DSH 浏览器翼把面板注册进 `ctx.slots` 的两个座（`sidebar.panellist` 行与同 id 的 `main` 面板），两座注册的类型取宿主 `ui-layout` / `ui-sidebar` 的真实声明；连接器安装全局译者运行时并懒加载本包 chunk，泛 UI 组件由 client 公共入口注入。面板的工作空间 / 会话范围由宿主 `main` 座位的标准 hooks（`useWorkspaces` / `useSessions`）经 `PropsRuntime<'main'>` 交付；连接器只做注册面注入（`useViews`）与生命周期管理，不交付范围数据。

面板内部只有一条子槽 `agentAtelier.views`（list / root，所有者属性只给 `{ activeViewId }`）：`main` 注册时声明它，连接器启动时按 [`ATELIER_VIEW_IDS`](../reference/client.md#atelierviewids) 顺序同步注册四个内置视图条目（id 取常量、order 按位次派生，带 label thunk），组件入口见 [`ATELIER_VIEW_COMPONENTS`](../reference/client.md#atelierviewcomponents)。第三方插件按同一所有者属性 / hidden 契约注册视图条目，页签自动出现在面板里（运行时契约见 [dsh README](../dsh/README.md#agentatelierviews-运行时契约)）。页签来源（条目枚举 + 标签解析 + slots / locale 订阅）汇成一个快照源，经注册面注入的 [`AtelierMainInjected`](../reference/client.md#ateliermaininjected)（`useViews`）交给壳；全部条目常驻、只切 `hidden`，不卸载编辑器与草稿。注册上下文与运行时的落点见 [`ClientContext`](../reference/dsh.md#clientcontext) 与 [`AtelierLocaleFace`](../reference/client.md#atelierlocaleface)。

## 浏览器侧

### 界面翼

浏览器侧泛 UI 能力域：面板壳、页面状态机、泛 UI 组件与三个发布 chunk；只消费 control 公共面与线形契约，不访问 `node:*`；对宿主包只做 type-only import，运行期只取宿主平台模块 `ui-primitives`（editor chunk 除外）。工作空间 / 会话范围经宿主标准 hooks 交付，纯推导留在 ui-core。主页面（`AgentsWorkspace`）持有 snapshot / drafts / save / reports / 焦点回调与当前视图 id，通过 React 上下文把纯 props 切片供给四个条目薄适配层；业务视图只收纯 props，页签条用宿主 `SegmentedTabs`（←/→/Home/End 自动激活 + 焦点跟随），页签文案与视图文案随全局译者运行时（`t` / `TransText` / `T` 三层）换语言。主 bundle 的页头刷新、编辑器 chrome / 工具条、计划预览、顾问、操作历史与失败重试同样复用宿主 `Button` / `Tag` / `PathLabel` / `SegmentedTabs` 与宿主 icon（路径标签自带目录 / 文件名拆分与左侧渐隐；`WorkspaceSelect` 保留自定义 combobox 只换图标）；样式收口在 `.agent-atelier-page` 下、每个视图根保留显式 `[hidden]` 规则（[client README](../client/README.md)）。

### 面板 chunk

editor / list / registry 三个懒加载的浏览器发布产物：源码层三个 chunk 各自封口、互不 import，只经 `chunk-contracts` 与挂载器交换形状；产物层 Vite 可拆出共享 `client.<name>.js` 共享 chunk，主入口 / 懒加载 chunk 的注册头带同步 `deps`（构建链与产物规则见 [client README](../client/README.md#构建链与产物)）。样式由主 bundle 注入；list / registry chunk 的控件复用宿主 `ui-primitives`，editor chunk 保持 react-free 自绘块头（`✓` / `↩` 由 `dataset.icon` 喂 CSS 伪元素，保留为例外）。

### 草稿写管线

面板草稿按「工作空间 + agent」或「范围 + 模型名」分桶，统一走新后端单实体资源写面的 plan → apply 客户端写路径：编辑器读取 agent 父资源详情（`framing` / `blocks`）经 [`AgentResourceReadPort`](../reference/control.md#agentresourcereadport) 的规范资源路由（收窄为 `readAgentDetail` / `readAgentChainReport` / `readAgentPromptPreview`，编辑器激活后只读一次 `readAgentDetail`、不读 chunks、不依赖 chunk 请求；不再经 `.../document`），保存走 [`ResourceWritePort`](../reference/control.md#resourcewriteport) 的 `planAgentWrite` / `applyAgentWrite`（带 plan base）；模型 / 别名编辑由 registry 写通道按目标资源分派到 model / alias 资源 plan/apply；写失败保留草稿并把拒绝或写阶段 report 折成结果行，成功批次后回读一次。旧 `/plan` → `/commit` 与 `/registry` 路由仅作兼容保留。写面算法本身见 [编辑与写回](writing.md) 的写入计划。

## 一份完整链路

1. 安装入口把 [宿主插件行](#宿主插件行)放进 profile，core 行提供两个注册表与 `agentControl`，provider 行注册文件系统来源，assembly 行提供兼容组装，summon 行注册 `summon_agent`，ui-host 行只挂 [控制路由](#控制路由)。
2. 面板通过 [slots 注册](#slots-注册)出现在侧栏，`agentAtelier.views` 的四个内置条目常驻渲染；页面加载 [面板 chunk](#面板-chunk)，通过 [`ControlClient`](../reference/control.md#controlclient) 调用固定路由。
3. 用户编辑时，客户端走单实体资源写面（agent 文档与模型 / 别名资源各自 plan 取 base 再 apply）；control 生成 [写入计划](writing.md#写入计划)并原子落盘，成功结果行回到操作历史。

<details>
<summary>为什么宿主服务走结构化镜像</summary>

除 `src/dsh/host/` 在 RPC 边界为 `RemoteError` 运行期 import `@deepseek-ai/dsh-typert-protocol`（[ADR-0004](../adr/0004-runtime-cordis-service-base.md) #197 修订）外，bundle 不在运行期 import 宿主包，而是在 `src/dsh/host/` 里用本地结构化镜像读取宿主服务与事件形状；缺少服务时给出警告并不挂对应能力，不伪造规划。控制路由按宿主 WebServer 的 `auth` 声明准入：有 `connection` 服务时 `required`、完全缺席时 `anonymous`，准入由宿主按 `webserver/authorize` 决策并返回对应拒绝状态；旧形状 `connection` 没有授权决策时宿主按 `required` 返回 503，仍保持 fail-closed; 浏览器翼的宿主类型接入与 `ui-primitives` 运行期例外按 [ADR-0012](../adr/0012-browser-wing-host-type-access.md) 的层界执行。

</details>

## 接下来

- 三种安装 / 使用方式：[DSH bundle](../guides/quick-starts/dsh-bundle.md)、[Cordis 插件行](../guides/quick-starts/cordis-rows.md)、[库 API](../guides/quick-starts/library-api.md)
- 两个任务指南：[新增 Agent](../guides/add-an-agent.md)、[新增模型条目与别名](../guides/add-model-alias.md)
- 完整索引、维护约定与 Reference：[docs/README.md](../README.md)
- 域文档：[dsh README](../dsh/README.md)、[client README](../client/README.md)、[providers README](../providers/README.md)
