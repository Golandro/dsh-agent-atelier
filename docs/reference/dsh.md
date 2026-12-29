# Dsh 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖清单中 dsh 域的 Tier A 与 Tier B 全部 12 个导出符号，按 Tier A → Tier B 顺序排列；dsh 域没有导出 class，因此没有 class 条目。每个符号沿用 [Control 核心接口参考](./control.md) 的固定八项模板。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line`；反引号里的源码路径与 Markdown 相对链接都指向仓库中真实存在的文件。Tier C 导出不在本页单列，只通过条目内引用和域 README 指路。

> 权威顺序：浏览器侧窄子入口与类型以 [src/dsh/client/chunk-contracts.ts](../../src/dsh/client/chunk-contracts.ts)、[src/dsh/client/index.ts](../../src/dsh/client/index.ts) 为准；宿主 wire、路由与宿主准入以 [src/dsh/host/wire.ts](../../src/dsh/host/wire.ts) 与 [src/dsh/host/ui-host.ts](../../src/dsh/host/ui-host.ts) 为准；summon 与两张宿主交换表以 [src/dsh/host/summon.ts](../../src/dsh/host/summon.ts)、[src/dsh/host/live-agents.ts](../../src/dsh/host/live-agents.ts)、[src/dsh/host/summon-health.ts](../../src/dsh/host/summon-health.ts) 为准；范围语义见 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md)，结构化镜像与不 import 宿主包见 [ADR-0001](../adr/0001-structural-copy-not-skills-delegation.md)，诊断键跨 wire 约定见 [ADR-0010](../adr/0010-diagnostic-wire-keys.md)；域边界与文档约定见 [dsh README](../dsh/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[ADR-0008](../adr/0008-domain-package-layout.md) 与 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)。
>
> W4 终态（#308 / #309 / #310）同步：宿主 core 行以 plain-object 服务提供 `policyManagers`（`createPolicyManagers` 来自 `src/control/policy-management/index.ts`，内置通用管理器 `createGenericPolicyManager` 来自 `src/control/model-group/index.ts`），并在 `createControlCore` 读时注入 `resolvePolicyManagers` / `policyManagers`；`/registry-view` 模型类别的组选择 / 管理归属解析由 `src/control/model-group/group-read.ts` 经策略管理器协议读取后传入纯投影；组选择 / 组可用性写面、流帧 `accepted → committed → state`（`committed` 仅真实原子写成功且写后权威回读成功后发出）由 control 子包提供数据与领域结果、传输 adapter 组装帧，RPC 仍 33 方法、方法名 / 参数表 / 信封与 REST 路由不变。

## RegistryTranslator

### 1. 一句话职责

`RegistryTranslator` 是 registry 懒加载页面（模型关联 / 系统提示词）从主壳 props 接收的译者座位（translator seat）类型：它回答“这块 chunk 用哪份键表、按什么参数形状翻译显示词”，不选择当前语言、不订阅 locale revision，也不拥有第二套字典。

### 2. 定义 / 入口

- **类型定义**：`src/dsh/client/chunk-contracts.ts` 中的 `RegistryTranslator`，是指向 `ChunkTranslator` 的类型别名；后者又等价于 `AtelierT<AtelierKey, AtelierDict>`。键 union 与词典形状由 `src/client/locales/index.ts`（`AtelierKey` 来自默认导出 `zh` 的 `keyof typeof zh`、`AtelierDict` 来自 `typeof zh`）和 `src/client/locales/en.ts`（以 `satisfies Record<AtelierKey, string>` 保持键平衡）提供；通用座位形状在 `src/contract/locale.ts`，经 `src/contract/index.ts` 与 `src/client/index.ts` 转出。
- **导出位置**：只从窄子入口 `src/dsh/client/chunk-contracts.ts` 导出，不在 `src/dsh/client/index.ts` 或 bundle 兼容入口 `src/index.ts` 导出。它是纯类型导出，没有运行期工厂或值；它是 `RegistryViewProps.t` 的必填类型，也用作 registry 展示词助手的首参类型。
- **运行时来源**：`src/dsh/client/index.ts` 的 `apply` 用 `registerAtelierLocales(ctx.locale)` 以三参形式把 `zh` 与 `en` 注册到命名空间 `agentAtelier`，并安装全局译者运行时（按 locale revision 产生新 `t` 引用）；主 bundle 组件经 `useTranslator()` 取当前 `t`，`RegistryMount` 再把当前 `t` 经 `RegistryViewProps.t` 传给懒加载视图。相关机制见 [src/client/locales/index.ts](../../src/client/locales/index.ts)、[src/client/ui-react/translator-runtime.tsx](../../src/client/ui-react/translator-runtime.tsx) 与 [src/dsh/client/chunk-loader.ts](../../src/dsh/client/chunk-loader.ts)。

### 3. 行为契约

- **唯一的键域**：键集合来自中文字典 `zh`，英文 `en` 只用编译期 `satisfies` 对齐同一键集合；没有生成文件或第二份键清单。新增显示词只改这两份字典。
- **两种调用能力**：无占位符的键只传键；带占位符的键必须同时传参数对象，且该键模板里的每个占位符都要给出字符串值。参数是否齐全、键是否存在都在编译期检查；参数按“键”而不是按“全键并集”约束，避免拿另一个键的参数顶替。
- **按调用时语言解析**：座位绑定到宿主 locale 服务，`t(key, …)` 在调用时读当前活动语言；这个类型本身不保存语言状态。
- **主 bundle 走全局运行时，chunk 仍走 props**：主 bundle 组件经连接器安装的 `useTranslator()` 取当前 `t` / `T`，不再逐层补 `t` props；registry / list / editor 三个独立 chunk 的工厂只拿得到 `require`，拿不到 `ctx.locale`，`t` 仍由挂载器经 `RegistryViewProps` 等契约 props 传入。语言 revision 变化时运行时换新 `t` 引用，挂载器重渲染并传下新座位。
- **展示词助手的首参约定**：registry chunk 的展示词助手把 `t` 作为第一个参数并直接返回译文，例如 `registryLayerLabel`、`layerRelationLabel`、`healthLabel`（`src/client/chunks/registry/registry-model.ts`）以及 `src/client/chunks/registry/model-detail.ts`、`src/client/chunks/registry/prompt-model.ts` 中的同类助手。调用方不得写成 `t(helper(x))`：助手返回动态键会让键提取器读不到字面量键。
- **三处同源**：侧栏 label thunk 用 `atelierTranslator(ctx.locale)` 的自绑定座位；主 bundle（含 `main` 面板）由连接器安装的全局运行时按 revision 取 `t` / `T`；懒加载 registry chunk 则由 `RegistryViewProps.t` 接收当前座位。三者共享同一个 `agentAtelier` 命名空间与同一份 `AtelierKey` / `AtelierDict`，不是三套翻译器。
- **命名空间固定**：本仓只注册 `ATELIER_NS = 'agentAtelier'` 一个命名空间；zh 与 en 以宿主的三参注册形式挂到同一命名空间下，注册 disposer 由 `apply` 的 effect 统一回收。

### 4. 不变量与状态 / 生命周期

- **座位身份就是语言代际**：同一引用代表同一语言座位；宿主在每次 locale revision 换新引用。registry chunk 不订阅 revision，所以“座位引用变了”是它判断语言变化的唯一依据。列表等直接按 props 渲染的 chunk 在 React 重渲染时直接读新座位；命令式编辑器则把座位加入视图身份，引用一变就重建视图（见 `ChunkTranslator`）。
- **键真相只有一份**：`zh` 是键 union 的源头，`en` 必须同键；改词不产生新键，增删键同时改两份字典。所有 chunk 只引用同一套 `AtelierKey` / `AtelierDict`，不复制键域。
- **注册先于首帧**：`apply` 把字典注册与全局运行时安装放进 `ctx.effect`，在注册 slots 条目之前完成；effect 回收时卸载两份词典并清理运行时订阅。首帧渲染时主 bundle 已经能取到当前 `t`；`main` 不再声明 locale 座位。
- **无 chunk 侧缓存**：座位本身只做翻译调用，不在 chunk 内缓存字典或语言；旧座位在视图被替换或卸载后自然失效。

### 5. 错误与失败语义

- **编译期拒绝**：键不在 `AtelierKey`、占位符参数缺失或类型不对，均为 TypeScript 错误；该类型没有运行时错误 Union，也不以异常表达“字未找到”。
- **缺座位是契约错误**：主 bundle 组件不接收显式 `t` props，缺运行时安装会在渲染时显式报错；chunk 侧把 `t` 设为必填，不在视图内部伪造默认译者。`main` 不声明 `locale` 座位、不合并 `LocaleNamespaceMap`。
- **动态键不是可接受的回退**：把键藏在助手返回值再把 `t(helper(x))` 当动态键调用，键提取器无法静态读取，属于契约禁止的写法；正确做法是让助手接收 `t` 并返回最终译文。
- **缺词 / 缺语言的返回值**：本类型只约束调用形状；实际查找失败时宿主 locale 返回什么由宿主实现决定，本页不把它定义成新的错误码。

### 6. 扩展点

- 新增显示词：先在中文字典 `src/client/locales/zh.ts` 落字面量键，再在 `src/client/locales/en.ts` 补同键英文；不为 chunk 另建键表。
- 新增展示词助手：助手放在 registry chunk 内，把 `RegistryTranslator` 放在第一参数，内部只用字面量键调用 `t`，返回值是最终字符串。
- 新增命名空间：由宿主 `LocaleNamespaceMap` 或全局运行时的 `ATELIER_NS` 决定；本仓当前只用 `agentAtelier`，不合并宿主命名空间表。
- 新 chunk 需要翻译时：沿用 props 座位线程（挂载器 → chunk），不通过 `ctx.locale`、全局变量或宿主 import 旁路取译者。

### 7. 示例或测试指针

- 运行时注册示例：`src/dsh/client/index.ts` 的 `apply`、`src/client/locales/index.ts` 的 `registerAtelierLocales` 与 `src/client/ui-react/translator-runtime.tsx`；消费示例：`src/client/ui-react/registry-mount.tsx`、`src/client/chunks/registry/model-links.tsx`、`src/client/chunks/registry/model-detail.ts`。
- 测试：`test/dsh-client-apply.test.ts`（三参 zh/en 注册与侧栏 label thunk）；`test/registry-chunk.test.ts`（两个 registry 视图换座位即换语言）；`test/chunk-i18n.test.ts`；`test/registry-i18n-batch3.test.ts`；`test/registry-i18n-batch4.test.ts`；渲染测试用 `test/support/i18n.ts` 的 `testT` / `testTEn`。
- 键域与参数类型守卫：`test/i18n-types.test.ts` 与 `test/fixtures/i18n/seat-ok.ts` 等类型夹具。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [dsh README](../dsh/README.md)、[client README](../client/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [i18n 核心接口参考](./i18n.md)、[Control 核心接口参考](./control.md)、[GLOSSARY](../../GLOSSARY.md)

## PanelFocus

### 1. 一句话职责

`PanelFocus` 描述一次跨页聚焦请求的目标（模型 / 别名 / 智能体及其名字，附可选的来源层提示）；它只承载“要定位谁”，不负责在页面里滚动、高亮、选空间或读取宿主数据。

### 2. 定义 / 入口

- **类型定义**：`src/dsh/client/chunk-contracts.ts` 的 `PanelFocus` 与 `PanelFocusKind`；`src/client/ui-core/panel-focus.ts` 将其转出并实现纯路由（`panelTabOfFocus`、`focusedAgentName`、`routeFocusRequest`）。
- **消费与入口**：作为 `RegistryViewProps.focus` 的挂起目标、`RegistryViewProps.onFocusConsumed` 的消费确认，以及 `onRequestFocus` 的请求对象；页面状态与分发在 `src/client/features/page.tsx`，模型/别名页的定位函数在 `src/client/chunks/registry/model-links.ts` 与 `src/client/chunks/registry/prompt-model.ts`。
- **字段**：`kind` 为 `model` / `alias` / `agent`；`name` 是目标名；可选的 `source` 取 `AliasRegistrySource`（`project-dsh` / `user-dsh` / `built-in`），注释语义是“目标所在的 registry 层”，缺席表示合并面。

### 3. 行为契约

- **默认目的地**：`panelTabOfFocus` 对 `agent` 恒选 `agents`（忽略显式 destination）；其余目标优先采用 `destination`，未给时 `model → prompts`、`alias → models`。显式 destination 可把模型目标改落 `models`，也可把别名目标落 `models`；路由函数不校验 `kind` 与 destination 的语义搭配。
- **路由结果**：`routeFocusRequest(focus, destination)` 返回 `{ tab, pending }`：实际选中的页签与待目的页消费的目标。`agent` / `model` / `alias` 目标都会登记 `pending`（`pending.destination` 是实际页签 `PanelTab`），不依赖当前快照；`agent` 目标等目标页的 `/agents` 名单就绪后再按名选中，找不到时只切到智能体页、不伪造选中。
- **页面生命周期**：`handleFocusRequest` 是跨页跳转的唯一入口：设置页签并登记单一 `pendingFocus`；`pending` 只在目标页主数据就绪后消费（agent 等 `/agents`，模型 / 别名等对应投影），目的页确认后调用 `onFocusConsumed` 清空；手动切页签（`handleTab` / `handleViewChange`）会先清空 pending，避免之后回到旧页时误跳。
- **空间回退归目的页**：模型关联页的 `resolveFocusTarget` 先查当前空间，查不到再查合并空间；提示词页的 `promptFocusTarget` 只在合并快照中找模型。壳层不替页面选空间。
- **`source` 的实现边界**：字段随目标原样透传，供目的地未来按层定位；当前 `resolveFocusTarget` 与 `promptFocusTarget` 均不读取 `source`，实际定位按当前空间 / 合并面进行。调用方不应把 `source` 当作已生效的层过滤条件。

### 4. 不变量与状态 / 生命周期

- `PanelFocus` 是不可变的纯数据；路由函数无副作用、无缓存，同一输入得到同一结果。
- 页面最多持有一个 pending 目标；pending 不持久化、不跨页面刷新保留；新请求覆盖旧请求，手动切页签清空，目的页确认后清空。
- 目标暂时不在当前名单 / 投影中不是失败，也不是丢弃理由；目标页等自己的主数据就绪后再消费。
- `source` 与目标绑定传递，不在壳层重写；空间选择与合并回退始终由目的页持有，避免壳层和页面各自算一套空间。

### 5. 错误与失败语义

- 路由与 `focusedAgentName` 是纯函数，不抛出、不返回错误 Union；找不到对应行或 agent 只返回 `null`。
- `agent` 名未在 `/agents` 名单中出现时，只切页不选中，属于数据化降级；没有“未知 agent”异常。
- 目标名与 destination 的合法性由 TypeScript 类型和调用方约束；运行期不校验名称，也不对 `kind` 与 destination 的搭配报错（例如把 model 显式送往 `models` 是合法的）。
- `onFocusConsumed` / `onRequestFocus` 是可缺省回调；缺失时视图不发起或不上报聚焦，不伪造确认。

### 6. 扩展点

- 新增目标种类：同时扩展 `PanelFocusKind`、`panelTabOfFocus`、`focusedAgentName` 及页面的 pending / 视图分发；新种类一律经目的页主数据就绪后消费。
- 新增目的地：扩展 `RegistryDestination` 与 `PanelTab`，并在页面中按 destination 分发 `focus`；`agent` 的“恒选 agents”分支需重新评审。
- 层定位：如果未来启用 `source`，应在目的页的定位函数中消费并配套层切换测试，而不是让壳层偷偷过滤数据。
- 新增页面的消费点：复用 `RegistryViewProps` 的 `focus` / `onFocusConsumed` 约定，不另建第二套跨页全局状态。

### 7. 示例或测试指针

- 调用方：`src/client/features/use-agents-workspace.ts` 的 `handleFocusRequest` / `handleViewChange` / `handleFocusConsumed`；页面内定位：`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/prompt-model.ts`。
- 显式 destination 的页面调用：`src/client/chunks/registry/model-detail.tsx`（模型 / 别名跳转）与 `src/client/chunks/registry/alias-detail.tsx`。
- 测试：`test/panel-focus.test.ts` 覆盖默认目的地、显式目的地与所有目标登记 pending 的纯路由规则；`test/agents-workspace.test.tsx` 覆盖 agent 目标等 `/agents` 就绪后选中与未命中不伪造。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[dsh README](../dsh/README.md)、[Control 核心接口参考](./control.md)、[GLOSSARY](../../GLOSSARY.md)

## RegistryWriteOutcome

### 1. 一句话职责

`RegistryWriteOutcome` 是一批 registry 写请求的客户端结果信封：它把每条宿主结果行、成功计数与写后回读错误分开报告，回答“哪些行写成了、哪些没写成、唯一一次回读是否失败”，不决定写策略、不携带快照、不持有传输层，也不把失败变成异常。

### 2. 定义 / 入口

- **类型定义**：`src/dsh/client/chunk-contracts.ts` 中的 `RegistryWriteOutcome`、`RegistryWriteRow`、`RegistryWriteFailureCode`、`RegistryWriteHandler`；窄子入口导出。
- **客户端生产**：`src/client/ui-core/registry-writes.ts` 的 `createRegistryWriter`、`RegistryWriteDependencies`、`REGISTRY_WRITE_BUSY`。它接收 `applyRegistryEdit` 与唯一一次 `reloadAfterWrite`，向页面提供 `run` 与 `isBusy`。
- **页面入口**：`src/client/features/page.tsx` 的 `handleRegistryWrite` 组装 writer；registry chunk 通过 `RegistryViewProps.onRegistryWrite` 与 `registryWriteBusy` 消费结果。`onRegistryWrite` 缺席就是视图唯一的只读信号。
- **字段形状**：`status` 为 `ok` / `partial` / `failed` / `busy`；`rows` 为 `RegistryWriteRow` 列表；`changedCount` 是成功结果行数；可选的 `reloadError` 是写已落地但唯一一次回读失败时的错误消息；成功回读不携带快照，而由页面 reload 管线推进 `refreshKey`。结果行携带 `editIndex`；成功行有 `file`，失败行有 `code`、`message`，并按宿主原样保留可选的 `messageKey` / `params`（失败行的 `file` 在宿主解析出文件前可能缺席）。

### 3. 行为契约

| `status` | 含义 |
| --- | --- |
| `ok` | 本批每一行都成功。 |
| `partial` | 至少一行成功且至少一行失败。 |
| `failed` | 本批没有任何成功行。 |
| `busy` | 同一 writer 实例已有批次在途，本批没有发送任何请求。 |

- **一批的真实结果**：writer 串行处理 edits，遇到某条 edit 失败仍继续后续 edit；每条 edit 映射为一或多个结果行，行按宿主结果顺序排列并用 `editIndex` 指回源 edit。`changedCount` 只数成功行。
- **空批**：空 edits 返回 `ok`、`rows: []`、`changedCount: 0`，不发请求也不回读。
- **有成功仍回读**：只要有至少一行成功，就只做一次写后回读；回读成功时页面 reload 管线替换状态并推进 `refreshKey`（页面据此重取投影 / 继承 / 名单）；回读失败时 status 仍保留 `ok` / `partial`（status 只描述写行），只补 `reloadError`，消费方据此触发本地重试。全部失败时不做回读。
- **写后不是聚合快照**：成功写只推进 `refreshKey`，当前激活视图按自己的清单重取（registry 页按 token 感知读、通用视图重新读取），隐藏页签重新激活再取；`reloadAfterWrite` 即页面这个刷新信号，不再调用 `reloadSnapshot`。写面已在服务端按受影响作用域级联失效，客户端不额外删缓存；切换工作空间先校验 `/state` 再读新作用域，不发 `DELETE /cache`；仅手动「刷新目录」发 `DELETE /cache?cwd=<当前 cwd>`（用户全局不带 cwd）→ 重读 `/state` → 当前页签清单；初始加载不发。
- **单飞**：一个 writer 实例同一时刻只允许一批在途；第二批立即得到 `REGISTRY_WRITE_BUSY`（`status: busy`、空 `rows`、`changedCount: 0`），不触网。`finally` 复位在途标记。页面同时维护 `registryWriteBusy`、禁用写入口，并在刷新或切换工作空间前中止在途写。
- **失败词汇**：失败行 `code` 是宿主 `WriteFailureCode`（`conflict`、`invalid-content`、`io-error`、`invalid-edit`、`not-found`、`read-only`）加上唯一的客户端原因 `network`；UI 只根据这套词汇分支，宿主 `message` 原文不重写。
- **非 2xx 映射**：遇到 `ControlClientError` 且状态为 409 或 ≥500，并带有非空失败行 report 时，保留 report 中的失败行（丢弃非失败行）；否则合成一行失败：404 → `not-found`，409 → `conflict`，400/403/413/415 → `invalid-edit`，其余 → `io-error`，`file` 为 `undefined`。非 `ControlClientError` 映射为 `network`。200 但 report 零行时保持零行，不造假行。

### 4. 不变量与状态 / 生命周期

- **status 与回读解耦**：`status` 永远只根据写行聚合成 `ok` / `partial` / `failed`；`reloadError` 不把成功的写行降级成失败。
- **最多一次回读、仅在有成功时**：空批和全失败批不回读；有成功就恰好一次；回读期间取消仍按 abort 处理，不会把半批结果伪装成完成。
- **串行且有界**：edits 按数组顺序逐条走 `applyRegistryEdit`；某个 edit 的网络/协议失败只转为结果行，继续后面的 edit；writer 不隐式重试，重试由上层再发起一批。
- **结果行与 edit 对应**：`rows` 不承诺一条 edit 恰一行（宿主可返回多行），但 `editIndex` 必须指向产生它的 edit；失败行的 `messageKey` / `params` 原样透传到渲染点，便于诊断里按 locale 重建文案。

### 5. 错误与失败语义

- **写失败是数据**：请求失败、宿主拒绝、网络异常都落成 `rows` 中的失败行，`run` 正常 resolve 一个 `RegistryWriteOutcome`；只有 abort 会让 `run` reject。
- **abort 必须冒泡**：发送前、每条 edit 前、回读前以及 edit 调用链中遇到的 abort 原样抛出，不写入 `rows`，也不吞成 `failed`；`finally` 仍负责清空 in-flight。回读抛出的非 abort 错误则转成 `reloadError`，写结果与 `changedCount` 保留。
- **协议漂移与只读降级**：200 零行 report 不伪造成功行；非 2xx 只有 409 与 ≥500 的报告行被视为可信。chunk 只通过 `onRegistryWrite` 是否存在判断只读，没有 handler 时不展示可执行写操作，也不发请求。

### 6. 扩展点

- 新增客户端失败原因：先扩展宿主的 `WriteFailureCode` 或在此契约层定义新词汇，并同步 `rowsFromError` / `codeForStatus` 映射与 UI 文案；不能让渲染点按自由字符串判断。
- 新增写入口：所有 registry 修改必须继续经过唯一 writer 和 `applyRegistryEdit`，不要在视图里直接构造 HTTP 请求或另起写后刷新链。
- 回读策略：`RegistryWriteDependencies.reloadAfterWrite` 是唯一边界；必须保持“写后最多一次、不额外删缓存”，刷新信号与回读后重取由页面的 reload 管线与 `refreshKey` 驱动而不是 writer 携带快照。
- 视图契约：只暴露 `RegistryViewProps` 上的 `onRegistryWrite` / `registryWriteBusy` 与 `RegistryWriteOutcome` 的结果字段（`reloadError` 触发本地重试；成功回读由页面 `refreshKey` 驱动）；chunk 不 import `src/client/ui-core/registry-writes.ts`。

### 7. 示例或测试指针

- 生产接线：`src/client/features/page.tsx` 的 `createRegistryWriter` / `handleRegistryWrite` / `registryWriteBusy`；控制层接口 `RegistryEdit` 来自 `src/control/write-kernel/registry-edit-contract.ts`、`WriteReport` 来自 `src/control/write-kernel/write-contract.ts`，错误工具来自 `src/control/client-contract/client-errors.ts`。
- 消费方：`src/client/chunks/registry/model-detail.ts` 的 `writeHeadlineOf` / `writeToneOf` / `writeLinesOf`；`src/client/chunks/registry/prompt-model.ts` 的 `draftClearedBy` / `draftsAfterWrite`；`src/client/chunks/registry/prompts.tsx`。
- 测试：`test/registry-writes.test.ts`（串行、聚合、单飞、回读、abort 与非 2xx 映射）；`test/registry-model-detail.test.ts`、`test/registry-prompts-page.test.ts`（视图消费）；`test/registry-i18n-batch3.test.ts` 与 `test/registry-i18n-batch4.test.ts`（失败行文案座位）；`test/agents-workspace.test.tsx`（成功回读推进 `refreshKey`、失败不推进）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [client README](../client/README.md)、[control README](../control/README.md)、[dsh README](../dsh/README.md)
- [Control 核心接口参考](./control.md)、[i18n 核心接口参考](./i18n.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## applySummon

### 1. 一句话职责

`applySummon` 是宿主侧的 summon 插件行：它注册模型可见的 `summon_agent` 工具、在子 Agent 的 `agent/created` 窗口装配 assembly 与工具掩码、把既有 Agent 也纳入同一套掩码，并通过宿主内部服务把活 Agent、掩码失败与只读观测面交给读侧；它不重新实现会话组装、链解析或子代理 provider。

### 2. 定义 / 入口

- **函数、配置与出口**：`src/dsh/host/summon.ts` 的 `applySummon` 与 `SummonPluginConfig`；同文件导出 `SUMMON_TOOL_NAME`（`summon_agent`）、`DEFAULT_NATIVE_SUBAGENT_TOOLS`（`subagent` / `subagent_fork`），并以 `apply` 作为插件加载器入口的别名。`src/dsh/host/index.ts` 导出函数、配置类型、工具名与默认常量；`src/index.ts`（bundle 兼容入口）再导出 `apply`、`applySummon`、`SUMMON_TOOL_NAME` 等兼容面。配置项为 `keepNativeSubagentTools`（默认关闭）、`nativeToolNames`（缺省或去空后为空时回退默认原生工具）与 `maxDepth`（数字为上限，`'provider-managed'` 交给 provider，省略时读 `subagents.resolveMaxDepth(undefined)`）。
- **依赖边界**：运行期服务与事件形状全部用本地结构化镜像（`HostTools`、`HostSubagents`、`HostAgents`、`HostWorkingDirectory`、`HostAgentControl` 等），不运行期 import 宿主包；纯决策（参数校验、启动规划、掩码计算、必需工具缺口）在 `src/control/summon.ts`，失败台账在 `src/control/failures.ts` 与 `src/dsh/host/failures.ts`。

### 3. 行为契约

**挂载与装配时机**

- 进入 `applySummon` 即建立 row-lived 失败台账、活 Agent 表与 summon 健康表，并用 `ctx.effect` 提供 `AGENT_LIVE_AGENTS_SERVICE`、`AGENT_SUMMON_HEALTH_SERVICE` 与内部只读观测服务键（`src/dsh/host/observation-reader.ts` 的 `AGENT_OBSERVATION_READER_SERVICE`，不进 `src/contract/service-keys.ts`）；观测服务的 `read()` 用同一 recorder 与 clock 返回 `{ observations, observedAt }`，不暴露写方法。同时监听 `agent/disposed`，从两张表删除对应 Agent。
- 用 `ctx.inject` 等待 `tools`、`subagents`、`agents` 三个宿主服务；三者任一缺席时记一条 warn 并保持 inert。
- 服务就绪后按固定顺序动作：先注册 `summon_agent` 工具，再注册 `agent/created` 监听，最后遍历 `agents.list()` 清扫已有 Agent（覆盖热重载时已经存在的 Agent）。先注册工具和监听器，确保清扫抛错回滚的是同一组资源，也确保替换隐藏原生入口前本包自己的入口已经存在。

**`summon_agent` 工具调用**

- 参数只接受 `agent`、`description`、`prompt`（必填非空字符串）、`flavor`（可选 `spawn` / `fork`）、`cwd`（可选非空字符串）；未知字段直接拒绝，不做静默忽略。成功输出 `{ kind: 'activation', subagentId }`，`isConcurrencySafe` 恒为真。
- 调用必须带调用方 agent（`exec.agent`）且能取到 `agentControl`；否则抛错。父工作目录优先由 `workingDirectory.ensure(parent, signal)` 解析，非 abort 的失败 warn 后回落到 `parent.session.header.cwd`，abort 原样抛出。
- 用同一时钟读数读取失败台账，并调用 `agentControl.composeSession` 解析专家会话；台账为空时不传 `observations`，保持原有报告形状（读面 `/chain` 与关系投影走 `chainReport` / `registryView`，ready 时即使空台账也传 `{ routes: [] }`，两条路径形状差异有意保留）。provider 取解析后会话的 `parameters.flavor`，而不是原始参数。
- `planSummonStart` 决定 `provider`、可选 `agentOptions`、`maxDepth` 与告警：`default` 桥接不强制 `agentOptions`；provider 不支持 `agentOptions` 时只 warn（子 Agent 继承父路由）；配置了深度上限但 provider 不支持 `depthLimit` 时拒绝启动，不静默丢弃上限。
- 只有声明 `continuable === true` 的 provider 才能承载本包专家：否则没有本地子 Agent、也没有 `agent/created` 可装配 persona 与工具掩码，工具调用直接抛错而不是降级成裸委派。
- 预留 `randomUUID()` 的 `childId` 并写入 pending 表，再用扁平 activation spec（`provider`、`label`、`childId`、`prompt`、`parent`、可选 `agentOptions` / `maxDepth` / `cwd`、`signal`、`delivery: 'parent'`）调用 `startActivation`。`activation.result` settle 或启动抛错时清理对应 pending 项。

**`agent/created` 与掩码**

- 从 pending 表按 `agent.id` 命中预留项并删除；命中是“本包创建的保留子 Agent”，未命中是“根 Agent、原生委派或其他插件的 Agent”。
- 对保留子：在活 Agent 表以解析后的 atelier `agentName` 记录 `HostLiveAgent`；若 `agentAssembly` 服务存在，调用 `registerAssemblySections`（抛错会使本次创建失败），服务缺席则 warn 并让子 Agent 不带 assembly 运行。
- 工具掩码由 `summonRestriction` 按全局已存在的工具名计算：`keepNativeSubagentTools` 关闭时隐藏原生工具；`origin === 'subagent'` 的委派子额外隐藏 `summon_agent`；只隐藏全局已注册的名字，未算任何要隐藏项时返回 `undefined`，不调用 `restrict`。掩码通过 `scope.effect(() => scoped.restrict(mask))` 绑到本行生命周期，卸载/重载时自动解除。
- 保留子的掩码失败（无 scoped tools、`restrict()` 抛错）会使创建失败；非保留 Agent 的同类失败写入 summon 健康表并只 warn 一次，不抛错，Agent 继续运行。保留子声明了必需工具但当前不可见时只 warn，属于 advisory，不阻断创建。

### 4. 不变量与状态 / 生命周期

- **pending 表以子 Agent 主键精确关联**：`childId` 在调用前预留，只有命中 `pending.get(agent.id)` 的 `agent/created` 才视为本包保留子；并发召唤不靠时序猜身份。pending 在监听命中、启动异常或 `activation.result` settle 时删除，不留跨批次残留。
- **一张活 Agent 表、一张健康表**：两者都是 row-lived 的宿主行内交换；活 Agent 表只由 `installRestrictions` 的保留子分支写入，健康表只由 summon 行写入；`agent/disposed` 同时清理二者。
- **结构性只读**：活 Agent 表只按 `agentName` 保存强引用（活 Agent 本身应由会话持有）；预览读取不通过 `ctx.agents.list()` 或会话头反推名字，拿不到就如实降级。健康表按宿主 `agent.id` 记录，不混用 atelier 名字。
- **一次失败只警告一次**：非保留路径用 `warnOnce` 防止热重载清扫或大量 Agent 创建把同一条形状漂移刷屏；持久信号在健康表，重复记录保留第一次根因。工具注册、监听器、掩码、服务 provide 和失败台账都挂在 Cordis effect 上，行卸载时撤销，掩码不留在仍在运行的 Agent 上；观测服务键随行卸载 / HMR 撤下，宿主 resolver 在行缺席时看到 `unavailable`、重挂载后从空台账开始。

### 5. 错误与失败语义

- **工具调用抛错**：参数非法（非对象、未知字段、必填为空、`flavor` 非枚举）、缺少调用方 agent、缺少 `agentControl`、`composeSession` 失败、provider 未注册、配置深度上限但 provider 不支持 `depthLimit`、provider 非 `continuable`、`startActivation` 拒绝，都会让该次工具调用失败；启动失败先清 pending。
- **保留子失败抛错**：保留子没有 scoped tools、`restrict()` 抛错、assembly 注册抛错都让本次创建失败——不让不受限的子 Agent 存在。`agentAssembly` 服务整体缺席只 warn，子 Agent 无 assembly 运行。
- **非保留 Agent 失败数据化**：没有 scoped tools 或 `restrict()` 抛错时记录到 `AGENT_SUMMON_HEALTH_SERVICE` 并 warn 一次，不抛错、不回滚行；既有 Agent 保持运行，后续预览显示部署级说明。
- **声明缺口与工作目录**：保留子声明了不可见的必需工具时只 warn，不拒绝创建；`workingDirectory.ensure` 失败但未 abort 时 warn 并回落到会话头 `cwd`，`signal.aborted` 时原样抛出。

### 6. 扩展点

- **配置扩展**：`SummonPluginConfig` 的字段由插件行 loader 传入；新增能力开关时同时处理默认值、`applySummon` 的规范化与 `test/summon.test.ts` 的纯函数用例。
- **provider 扩展**：新的子代理 provider 必须提供 `name`、`capabilities.agentOptions` / `depthLimit`，以及保留子身份所需的 `continuable: true`；启动仍只走 `startActivation` 与扁平 spec。
- **掩码 / 必需工具规则**：把纯决策放进 `src/control/summon.ts`（`summonRestriction`、`missingRequiredTools`），宿主行只负责收集全局工具名、施加 `restrict()` 和记健康状态。
- **宿主形状升级**：只更新 `src/dsh/host/summon.ts` 的本地结构化镜像与 `docs/agents/dsh-upgrade.md` 的升级核对项，不引入运行期宿主 import；新增宿主事件/服务字段须同步结构镜像与测试夹具。

### 7. 示例或测试指针

- **调用方与测试**：安装面在 `src/dsh/host/plugin.ts` 与 `src/index.ts`；工具与 Agent 生命周期由 `test/host-tools.test.ts`、`test/host-summon.test.ts`、`test/summon.test.ts` 覆盖参数校验、provider 能力、深度上限、掩码计算与保留/非保留两路；`test/host-prompt-preview.test.ts` 覆盖端到端后的活表与健康表读面；`test/health-observation.test.ts` 覆盖只读观测 handoff、行卸载 / HMR 与宿主 resolver 错误态。升级步骤见 `docs/agents/dsh-upgrade.md`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [dsh README](../dsh/README.md)、[control README](../control/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [Control 核心接口参考](./control.md)、[Prompt Preview 核心接口参考](./prompt-preview.md)、[ADR-0001 结构化镜像而非 vendoring](../adr/0001-structural-copy-not-skills-delegation.md)、[ADR-0007 工作空间软边界](../adr/0007-workspace-scope-soft-fallback.md)、[dsh 升级说明](../agents/dsh-upgrade.md)

## dispatchControlRequest

### 1. 一句话职责

`dispatchControlRequest` 是 `/agent-atelier/*` 的纯请求分发器：它校验方法、mutation 围栏、请求体与字段信封，把请求交给 control 公共面或提示词预览读面，再把领域结果映射成固定的 HTTP 状态与 JSON 响应；它不接触 `req` / `res`，不在 wire 层重写领域规则。

### 2. 定义 / 入口

- **函数、类型与出口**：`src/dsh/host/wire.ts` 的 `dispatchControlRequest`、`ControlDispatchInput`、`ControlDispatchResult`；同文件持有本地 `EXACT_ROUTE_DECLARATIONS` + `PREFIX_ROUTE_DECLARATIONS` 声明表、由它们派生的 `CONTROL_BASE_PATH`（`/agent-atelier`）/ `CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` / `RouteName` / `ROUTES`、路径级方法与信封判定（`matchRoute` / `checkEnvelope`）、各校验上限常量（`MAX_EDITS` 从 control 单一来源 `src/control/limits.ts` 重导出），以及 `CLIENT_MARKER_HEADER` / `CLIENT_MARKER_VALUE` 的宿主侧转出（唯一定义在 `src/control/client-contract/client-errors.ts`）。本函数与类型仅经 `src/dsh/host/index.ts`（域公共入口）导出，不在 bundle 兼容入口 `src/index.ts` 导出。
- **传输适配器**：`src/dsh/host/ui-host.ts` 的 `applyUiHost` 把 exact 路由与 `/agents`、`/models`、`/aliases` 三个 prefix 路由注册到 `ctx.webServer` 并声明宿主 `auth` 准入：有 `connection` 服务时 `required`、完全缺席时 `anonymous`；handler 接收宿主传入的 Peer 参数。`handleControlRequest` 读取有上限的 UTF-8 请求体、创建 response-close 的 `AbortController`，然后调用本分发器；准入由宿主 WebServer 在进入 handler 前完成。`applyUiHost` 需要的 `agentControl` / `webServer` 缺席时只 warn、不挂路由、不使插件激活失败；挂载了旧形状 `connection` 而无人响应 `webserver/authorize` 时，路由仍声明 `required`，由宿主返回 503。

### 3. 行为契约

**信封与路由**

- 固定 14 条 exact 路径 + 3 条 prefix 路径：`GET /agent-atelier/state`、`/registry-view`、`/prompt-lineage` 与读资源 / 投影 `GET /findings`、`/assemblies`、`/registry-layers` 以及 `/agents…`、`/models…`、`/aliases…`（读 / 写方法按子资源声明，见下）构成资源路由；旧读 / 派生动作路由 `POST compose`、`chain`、`prompt-preview`、`invalidate` 保留为兼容入口（`/invalidate` 保持全清语义），`POST plan`、`commit`、`registry` 保持 legacy 兼容写路由。分发先按 exact 路径匹配，再按最长 prefix 匹配，并按具体路径 / 子资源判定允许方法与 `Allow`（不能只看前缀级单一方法列表）。信封策略四类：只读路由不要求 marker / content-type / body；mutation（旧 `compose`/`chain`/`plan`/`commit`/`registry`/`invalidate`/`prompt-preview`、新 REST 资源写 PATCH / POST / DELETE 与 `POST .../write-plans`）要 marker + JSON content-type + 请求体；`POST .../prompt-previews` 要 marker + JSON content-type（无业务请求体，身份取自路径、`cwd` 取自严格查询）；`DELETE /cache` 只要求 marker，成功 204 无 body，查询只接受 `cwd`（重复 / 未知参数 400）。
- 路径不属于 `ROUTES` / prefix 集合 → 404 `not-found`；方法不符 → 405 `method-not-allowed`（带该路径的 `Allow`）。mutation 缺少 `x-dsh-agent-atelier: 1` → 403 `forbidden`；需要 JSON content-type 的路由中 `content-type` 不以大小写不敏感的 `application/json` 开头 → 415 `unsupported-media-type`；mutation 的 `bodyText` 缺席或为 `null` → 400 `invalid-request`；UTF-8 字节数超过 `MAX_BODY_BYTES`（1 MiB）→ 413 `payload-too-large`。`DELETE /cache` 不检查 content-type 与 body，但查询参数重复 / 未知 → 400 `invalid-request`。
- 请求类失败都返回 `{ error: { code, message } }` 形态的结果对象，不抛异常；进入业务后 `throwIfAborted` 检测取消，abort 映射 499 `aborted`；`InvalidWriteRequestError`（资源写 reader 的 kind / 身份 / 未知资源 / MAX_EDITS 信封错误）映射 400 `invalid-request`；其他未归类的抛出映射 500 `internal`。

**字段校验**

- `cwd` 是软边界：GET 查询串重复给 `cwd` → 400；POST 中 `cwd` 非字符串 → 400；`undefined` / `null` / 空串 / 超过 `MAX_CWD_LENGTH`（4096）/ 含 NUL / 非绝对路径都归一为 `null`（user-global），不使请求失败；`readCwdValue` 只保留非字符串信封策略，字符串软规则委托 `src/control/endpoint.ts` 的 `normalizeEndpointCwd`。响应回显归一化后的 `cwd`。
- `GET /agent-atelier/registry-view` 的查询串：`space`（`merged` / `project` / `user`）与 `kind`（`alias` / `model`）必填且为枚举；`sort`（`name` / `refs` / `layer`）与 `direction`（`asc` / `desc`）非法值 400；四组允许值取自 contract 查询枚举表，查询键集由共享参数 spec 与 `keyof RegistryViewQuery` 编译期对齐；`onlyIssues` 只接受小写 `true` / `false`；`text` 上限 1024 字符，trim 后为空不过滤；任意未知参数或任意重复已知参数（含 `cwd`）400；缺必填、非法值与超长都返回 400 `invalid-request`；坏 `cwd` 仍按上面的软边界回退 `null`，响应 `query` 回显含默认值与 trim 后 `text` 的规范查询。
- `GET /agent-atelier/prompt-lineage` 的查询串：只接受 `cwd` 且至多一次；任意未知参数或重复 `cwd` 返回 400 `invalid-request`；坏 / 缺失 `cwd` 按软边界回退 `null`（user-global）。RPC 侧 `promptLineage` 的 strict codec 同样只接受可省略的 `cwd`，非字符串值是 `TypeError`。
- 读资源、派生资源、写计划资源与投影查询串：`/aliases`、`/findings`、`/assemblies`、`/registry-layers`、`/agents`、`/models` 及其子路径（含 `chain-report`、`prompt-previews`、`chunks/<slot>`、`write-plans`）都只接受 `cwd` 且至多一次（未知 / 重复参数 400）；资源写 PATCH / POST / DELETE 同样只接受 `cwd` 查询（查询缺省时兼容 body `cwd`）。`providerId` / agentName / `modelName` / `alias` / `slot` 段做严格百分号解码、空值 / 分隔符 / 控制字符 / 枚举 / 槽位非负整数校验，非法段返回 400 `invalid-request`（或 404 表示未知路径）；`/agents/<providerId>/<origin>/<agentName>` 三元身份缺一或 origin 不是 `built-in` / `user` → 400；槽位不存在或未知条目 / 三元身份 → 404 `not-found`（写面未知资源按资源 reader 映射 400 `invalid-request`）。
- `agentName` 必须是非空字符串、不超过 128 字符、不含 NUL、不是 `.` / `..`、不含路径分隔符；`edits`（agent 文档编辑）与资源写 model / alias 的 registry 编辑数组必须为数组且不超过 `MAX_EDITS`（200；单一来源 `src/control/limits.ts`，资源写 reader 共用同一上限并走信封错误）。
- `DocumentEdit` 只有 `setBlockText` 与 `setFrontmatterField`：前者 `blockId` 仅 `frontmatter` / `prose`，`text` 不超过 `MAX_TEXT_LENGTH`（512 KiB）；后者 `field` 必须属于 `FRONTMATTER_FIELD_KEYS`，值可为字符串、字符串数组或 `undefined`（`null` 归一为 `undefined`），单值不超过 `MAX_FIELD_VALUE_LENGTH`（64 KiB），数组不超过 `MAX_FIELD_ITEMS`（64）。
- 资源写 body 另接受可选 `base`（字符串；apply 才校验）；`.../write-plans` 忽略 body 中任何 `base`，不接收 / 不校验；plan / apply 各自只读 `edits`（与 apply 的 `base` / body `cwd`）。资源写不解析、不校验 `If-Match` 或其它条件头，不做条件写。
- `RegistryEdit` 接受 8 种 kind：`setAvailable`、`setSysPrompt`、`setModelGroup`、`remapAlias`、`deleteAlias`、`deleteModel`、`addAlias`、`addModel`（control 侧的命名判别联合，`RegistryEditBase` 共享判别字段）。名字字段必须匹配 `[A-Za-z0-9_.-]+`；只有 `addAlias` / `addModel` 的 `source` 接受 `AliasRegistryLayerSource`（contract `ALIAS_REGISTRY_LAYER_SOURCES` 中的 `project-dsh` / `user-dsh`），`readLayerSource` 直接查同一张表并按表生成错误文案。`setModelGroup.modelGroup` 与 `addModel.modelGroup` 为可选文本，wire reader 只校验类型（非 string / undefined 时 400）；长度 / NUL 等组键校验归控制规划器，以 `invalid-group-key` + `diagnostic.write.invalidGroupKey` 数据拒绝。`REGISTRY_EDIT_READERS` 以 `RegistryEdit['kind']` 为键类型，新增 kind 未补 reader 会在编译期失败。

**各路由的响应**

| 路由 | 成功响应与异常语义 |
| --- | --- |
| `GET state` | 调用 handler 的 `state(cwd)`，返回 200 的 `{ cwd, scope }` 与带引号强 `ETag`（内容清单令牌，精确 `If-None-Match` 命中回 304 无 body 且 `Cache-Control: no-store`）；`cwd` 重复是 400；不再返回 `scanId` / `snapshot`。 |
| `GET registry-view` | 校验查询串后调用 handler 的 `registryView(query, cwd)`，返回 200 的 `RegistryView`（`cwd` / `scope` / `query` / `rows` / `counts` / `availability` / 可选 `groups` / `healthObservation`）与带引号内容清单 `ETag`（精确 304）；无 mutation marker / body 要求；`project` 无根按请求空间返回空行与零计数并标 `availability.spaces.project=false`，不回退 `merged`。 |
| `GET prompt-lineage` | 严格校验查询串后调用 handler 的 `promptLineage(cwd)`，返回 200 的 `PromptLineageView`（`cwd` / `scope` / `layers` / `models`）与带引号内容清单 `ETag`（精确 304，`Cache-Control: no-store`）；无 mutation marker / body 要求；不触达预览 / 装配 / 观测。 |
| `GET aliases` / `GET findings` / `GET assemblies` / `GET registry-layers` | 只读投影端点：返回 `{ cwd, scope, aliases / agentDiagnostics+aliasDiagnostics+findings / assemblies / registryLayers }`；无 HTTP `ETag` / 304，查询只接受 `cwd`。`/aliases` 同时是 prefix 资源面（item 写与 `write-plans` 见下）。 |
| `GET agents` / `GET models` | 集合：返回 `{ cwd, scope, agents / models }`，顺序确定、剔除正文 / `sysPrompt`、每项带服务端 `entryETag` 与 `chunks`；无 HTTP `ETag` / 304。 |
| `GET agents/<providerId>/<origin>/<agentName>` | Agent 详情：剔除正文，只给元数据 + `entryETag` + 有序 `chunks` + `diagnostics` 计数，另带字节精确的 `framing` 与 `blocks`（frontmatter / 原始 prose）；未知身份 404 `not-found`；无 HTTP `ETag` / 304。 |
| `GET models/<modelName>` | Model 详情：剔除 `sysPrompt` / `digests`，给元数据 + `entryETag` + 有序 `chunks`，并带 `b3s:` 内容清单 ETag（带引号强 `ETag`、精确 `If-None-Match` 304，304 仍重算清单只省 body）；未知条目 404 `not-found`。 |
| `GET agents/<providerId>/<origin>/<agentName>/chunks/<slot>` / `GET models/<modelName>/chunks/<slot>` | 纯派生分块：`text/plain; charset=utf-8`，强 `ETag: "<chunk etag>"`，`Cache-Control: no-store`；精确 `If-None-Match` 304 无 body；槽位不存在 / 条目未知 404；旧 / 未知令牌、`*`、列表、无引号、`W/` 均 200 新内容。 |
| `GET agents/<providerId>/<origin>/<agentName>/chain-report` | 规范派生资源（#258）：按三元身份返回当前 chain 报告 `{ cwd, report, exhausted, healthObservation }`；规则与 `POST chain` 一致（观测三态、链耗尽仍 200、未知身份 404、无 HTTP `ETag` / 304）；旧 `POST chain` 为兼容 alias。 |
| `POST agents/<providerId>/<origin>/<agentName>/prompt-previews` | 规范派生资源（#258）：必须 POST（GET 405 `Allow: POST`），marker + JSON content-type（无业务请求体）；`cwd` 取自严格查询、身份取自路径；透传原预览响应（含 `scanId` / `degraded` / `sideEffects` / `notes`），保留 404 / 503 映射；无 HTTP `ETag` / 304；旧 `POST prompt-preview` 为兼容 alias。 |
| `PATCH agents/<providerId>/<origin>/<agentName>` | 单实体资源写（#261）：mutation 信封（marker + JSON content-type + body `{ edits, base? }`）；身份取自路径、`cwd` 取自严格查询（缺省兼容 body `cwd`）；成功 200 返回更新后的 Agent 资源表示（剔除正文 / `framing` / `blocks` 的元数据 + `entryETag` + 有序 `chunks`，不套 `WriteReport` / 读面令牌 / `cwd` / `scope` 包装，顶层可带 `unchanged: true`），无 HTTP `ETag`；非法 kind / 身份 / 未知资源 / MAX_EDITS → 400 `invalid-request`；计划拒绝 → 400 `edit-rejected` + `rejections` 零写无 report；base 不符 → 409 `stale-plan` 零写无 report；写阶段失败按 `foldWriteReport`（409 `conflict` /`read-only`、404 `not-found`、500 `internal`）且 body 带完整 `report`；写后读取 / 摘要 / 投影失败 500 `internal` 无 report / resource；#307 起成功体直接来自同一 handler 结果的薄资源表示（与 digests 同一次权威读取，不再经 detail / list 补读）；DELETE 不读表示；agent 仅收 PATCH（POST / DELETE 405）。 |
| `PATCH/POST/DELETE models/<modelName>` | 单实体 model 资源写（#261）：mutation 信封；PATCH 200 返回更新后模型表示、POST 201 返回创建后表示、DELETE 204 无 body；成功体规则同上（无 `WriteReport` / 读面令牌 / 包装，可带顶层 `unchanged: true`）；错误语义同上；资源 reader 只收 `setSysPrompt` / `setModelGroup` / `setAvailable` / `addModel`（可带 `modelGroup?`）/ `deleteModel`（#267）；未知资源（无 add 创建）为 400 `invalid-request`。 |
| `PATCH/POST/DELETE aliases/<alias>` | 单实体 alias 资源写（#261）：路径 / 状态 / 错误语义与 model 相同；成功体为更新后 `AliasDefinition`（`alias` / `targets` 等）；资源 reader 只收 `remapAlias` / `addAlias` / `deleteAlias`；集合 `GET aliases` 保持原形状。 |
| `POST agents/<p>/<o>/<n>/write-plans` / `models/<modelName>/write-plans` / `aliases/<alias>/write-plans` | 只读派生写计划资源（#261）：必须 POST（GET 405 `Allow: POST`），marker + JSON content-type + body `{ edits[] }`（不接收 / 不校验 `base`；`cwd` 取自严格查询并遵守软边界）；响应 200 直接是 `WritePlan` 本体（`entries` / `rejections` / `base`，不包 `{ cwd, plan }` 信封、无 HTTP `ETag`）；不写盘；信封错误 400 `invalid-request`；计划拒绝作为 `rejections` 数据 200 返回。 |
| `DELETE cache` | 规范缓存失效资源：接受 `cwd` 查询软边界（缺失 / 坏 / 不存在走用户全局 `''`），只清解析出的 projectRoot key 在两个 registry 的 lazy memo 与 digestStates，其他 key 不动；查询重复 / 未知参数 400；幂等、204 无 body；只要求 marker 头（不要求 JSON content-type 或 body）；不产生 `ETag` / 令牌 / bump；其他方法 405 `Allow: DELETE`。 |
| `POST compose` | 旧兼容入口：返回 `{ cwd, document }`；`UnknownAgentError` → 404 `not-found`；旧请求体 / 响应形状 / 状态不变；`.../document` 规范资源已删除，编辑器改读父详情 `framing` / `blocks`。 |
| `POST chain` | 兼容 alias：返回 `{ cwd, report, exhausted, healthObservation }`；观测面 `ready`（含空台账）时把当前观测与同一 `observedAt` 传给链解析，候选带 `health`；`unavailable` / `error`（`observation-read-failed` / `observation-invalid-shape`）时候选不带 `health` 且仍为 200，不转 503；链耗尽仍是 200 数据；未知 agent → 404。 |
| `POST plan` | `planDirtyEdits` 的逐条拒绝作为 `{ cwd, plan }` 的 200 数据返回，不写入；legacy 投影计划只含 `entries` / `rejections`（无 `base`、`file` 拒绝字段与 `editIndices`），计划条目携带 `agentName` 身份映射，不携带任何摘要元数据（`/plan` 无 `digests`）。 |
| `POST commit` | 先 `planDirtyEdits`（组内拒绝映射回原输入下标、未知 agent 逐笔拒绝）；有 rejections 时返回 400，`error.code` 为 `edit-rejected` 并附 `rejections`，不写入。无拒绝时调用 `control.commit`（同一 scope，legacy 投影），经 `reportResult`（`foldWriteReport`）映射为 200/404/409/500；报告含必填 `digests`（仅成功 agent，按 `resourceId` 升序），行只保留旧字段（不新增 `editIndices` / `unchanged`）。写后摘要/读取失败映射 500 `internal` 且不带 report。 |
| `POST registry` | 读取一条 `RegistryEdit` 后调用 `control.applyRegistryEdit`（委托统一内核但走 legacy 单行投影），同样经 `reportResult`；报告含必填 `digests`（仅 `setSysPrompt`/`addModel` 等提示词编辑的目标，`deleteModel` 无墓碑、`setAvailable`/别名编辑无条目）；拒绝行映射 404 / 409 / 500，绝不暴露 400 `edit-rejected`；净零变更不重写文件且不暴露 `unchanged`；写后摘要失败同 `commit` 映射 500 `internal` 且不带残缺 report。 |
| `PATCH model-groups/selection` | 组选择写面 apply（#265）：body `{ cwd?, group, layer, operation, entry?, base?, mode? }`（任意组键放 body、不进路径段；跨组 / 未知字段 400 `invalid-request`）；经共享 handler 在单一写锁内重读重计划，返回 200 `{ cwd, report }`；计划拒绝 400 `edit-rejected` + `rejections`；`invert` 缺失或不符 base / 不匹配 base 409 `stale-plan`（优先于计划拒绝且零写）；管理器失败 report 经 `foldGroupSelectionReport` 映射 404/409/500（非 2xx 带 report 仅限已进入管理器写调用）；`mode: 'stream'` 在此面降级为一元终态结果。 |
| `POST model-groups/selection/plan` | 组选择纯计划（#265）：同一请求形状，返回 200 `{ cwd, plan }`（`selection?` / `effectiveMembers` / `rejections` / `base` / `unchanged`），不写盘；语义拒绝作为数据返回。 |
| `PATCH model-groups/availability` | 组可用性开关写面（#266）：body `{ cwd?, group, action: 'open' | 'close' }`（任意组键只在 body；未知字段 / 非法形状 400 `invalid-request`）；共享 handler 在单写锁内保守失效并按 `modelGroupOf` 展开既有 `setAvailable`（不新增编辑种类）；成功 200 `{ cwd, report }`（顶层 `skipped` / `unchanged`，`digests: []`），计划拒绝 400 `edit-rejected` + `rejections`，写阶段失败非 2xx 带完整 report；无 plan / base / stream。 |
| `POST invalidate` | 兼容入口：保持原有全局清空行为（调用 core 全清入口），返回 `{ ok: true, scanId }`；作用域清理只走 `DELETE /cache` 与 RPC `invalidate(cwd?)`。 |
| `POST prompt-preview` | 兼容 alias：校验 `agentName` 与 `cwd`；`preview` 未挂载 → 503 `unavailable`；调用 `preview.preview` 成功返回 200 的原始预览响应；`UnknownAgentError` → 404；其余错误走外层 500。 |

**写报告映射**

 - `foldWriteReport` 把 `WriteReport` 按全局严重度映射为 200/404/409/500：任一 `conflict` / `read-only` → 409（有 `conflict` 取 `conflict`，否则 `read-only`）；否则任一 `not-found` → 404；否则任一 `invalid-content` / `invalid-edit` / `io-error` → 500 `internal`；全部成功为 200。旧 `/commit` 多文件混合失败按此有意变更。
 - 200 时响应为 `{ cwd, report }`；非 200 时响应为 `{ cwd, error: { code, message }, report }`，`code` 与决定层 `message` 由同一 `foldWriteReport` 给出（`message` 取决定状态的严重度层中报告顺序第一条失败行，不再取所有失败行的第一条）。
- 写报告 `report` 带必填 `digests`（RPC / 旧兼容写方法语义，见 [Control 核心接口参考 · WriteReport](./control.md#writereport)）；旧 REST 写响应不附带读面令牌、ETag 头或读面体。写后读取 / 摘要 / 投影失败是显式内部错误：wire 返回 500 `{ error: { code: 'internal', message } }`，无 report / resource，绝不返回 200 + 残缺摘要，也不伪造 report。
- REST 资源写按 #228/#261 返回更新后的资源表示/状态、不套 `WriteReport`；新 REST 资源写路由与资源表示接线已由 #261 落地（PATCH/POST/DELETE `/agents` / `/models` / `/aliases` 与 `POST .../write-plans`）；写阶段失败（进入提交后非 2xx）在旧路由既有形状或新资源写为 `{ cwd, error, report }` 并带完整 `WriteReport`（含 ok 行与 `unchanged` 行），写前 / stale-plan / 计划拒绝 / 信封错误一律不带 report；#307 起资源写成功（含 unchanged）直接返回同源薄 `resource`，DELETE 204 无 body 且不读表示，wire 不再补读 detail / list，缺 / 畸形 / 越权 resource 按 500 `internal` 失败。写内核与旧路由兼容 adapter 在 control，旧路由不新增可见 `base` / `editIndices` / `unchanged` 字段；#265 另新增独立组选择写面 `PATCH /model-groups/selection` 与计划预览 `POST /model-groups/selection/plan`（不扩统一变更集编辑种类）；#266 另新增独立组可用性写面 `PATCH /model-groups/availability`（同样不扩统一变更集编辑种类，`skipped` / `unchanged` 必须在报告顶层）。

### 4. 不变量与状态 / 生命周期

- **纯分发且先信封后业务**：本函数不读写 `req` / `res`、不发网络、不访问文件系统；路由、方法、mutation 围栏、`content-type`、请求体存在性/大小先于 JSON 解析与业务调用，错误路径不触碰 control。同一输入（含 `scanId` 与 `signal`）产生同一状态/响应对象，唯一外部副作用来自 control / preview 服务。
- **scanId 只回显**：`scanId` 不再进入 `/state` 响应；分发器只把它原样放进旧 `invalidate`、旧 `prompt-preview` 与规范 `.../prompt-previews` 的预览响应；`DELETE /cache` 不产出 scanId；单调计数与每个宿主行的生命周期由 `applyUiHost` 持有。
- **无写入的 plan 与拒绝 commit**：`plan` 永远只返回计划且无摘要元数据；`commit` 存在拒绝时先返回 400，绝不调用 `control.commit`；成功 commit / registry 后由 core 按受影响作用域级联失效 + 一次权威重读/重算，wire 只原样序列化必填 `WriteReport.digests`，不二次散列。
- **取消与路由同步**：`signal` 传入 control 与 `preview.preview`，response close 由 `ui-host` 触发 abort；`CONTROL_ROUTE_PATHS` / `CONTROL_PREFIX_ROUTE_PATHS` / `ROUTES` 与分发 handler map 由 `EXACT_ROUTE_DECLARATIONS` + `PREFIX_ROUTE_DECLARATIONS` 派生，`applyUiHost` 按路径清单注册 exact / prefix，测试对齐数量与集合；分发查穷举 `ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS`（`invalidate`、`cache` 独立 handler：旧路由全清、`cache` 校验 `cwd` 查询后作用域清，不读 body）；三条 GET 读面与模型详情共用 `readResult` 的带引号强 ETag / 精确 304 投影，304 仍执行 handler（重算清单）只省 body；派生资源与旧 alias 共用同一 handler 领域实现；资源写与写计划复用同一 `ControlHandler.plan*/apply*Write`；#307 起资源写响应直接序列化 handler 的同源 `resource`，wire 不再调用 `agentDetail` / `modelDetail` / `listAliases` 补读。
- **资源写结果 codec（#307）**：`applyAgentWrite` / `applyModelWrite` / `applyAliasWrite` 的 strict result codec 在 `WriteReport.digests` 校验之外校验平铺 `resource`：agent 必有；model / alias 非 DELETE 必有、DELETE 缺席且 forbidden；形状复用 `validateAgentResource` / `validateModelResource` / `validateAliasResource`（拒绝 `cwd` / `scope` / 正文 / `digests` / `framing` / `blocks` 等非薄字段），缺 / 畸形按 `gateway/internal` 拒绝；service 侧在写后读取 / 摘要 / 投影失败或缺 / 越权资源时抛 `agent-atelier/internal`（仅 `cwd` details，无 report / resource）。
- **资源写零写 / 报告不变量**：REST 与 RPC 单实体资源写共享 `applyResourcePlan` 的 stale-plan → plan-rejected → report 顺序；写前 / 拒绝 / stale-plan / 信封错误不写盘、不带 report；进入写阶段后的成功或失败都来自同一份完整 `WriteReport`（部分失败含 ok 行）；写后摘要失败显式内部错误、绝不 200 + 残缺摘要；资源表示响应在写后从同一权威读取（与 `WriteReport.digests` 同源）产出，不计算摘要；读取 / 摘要 / 投影失败显式内部错误无 report / resource。

### 5. 错误与失败语义

- **请求错误不 throw**：格式、路由、围栏、限制、未知 agent、未知读资源与资源写信封错误等请求类问题都转成 `ControlDispatchResult` 状态；业务调用抛出的非 abort 异常在 catch 中变成 500 `internal`（消息经 `errorMessage` 规整），abort 变 499 `aborted`，`InvalidWriteRequestError` 变 400 `invalid-request`。状态集合为 404 `not-found`、405 `method-not-allowed`、403 `forbidden`、415 `unsupported-media-type`、400 `invalid-request` / `edit-rejected`、409 `stale-plan` / `conflict` / `read-only`、413 `payload-too-large`、503 `unavailable`、499 `aborted`、500 `internal`。
- **写报告与预览降级不是异常**：commit / registry 的写失败以 report 结果返回，按 404 / 409 / 500 映射并携带 `report`；写后摘要/读取失败是显式内部错误（500 `internal` 无 report，绝不 200 + 残缺摘要）；预览读面的缺服务、缺会话、缺模型选择、装配失败等降级档由 `preview.preview` 自答为 200 响应中的 `degraded` 数据，分发器只额外把未知 agent 映射为 404、读面未挂载映射为 503；`/chain` 的观测面未挂载 / 读取失败也是 200 数据中的 `healthObservation` 状态，不映射 503。
- **路由准入**：控制路由在注册时声明宿主 WebServer 的 `auth` 策略——有 `connection` 服务时 `required`、完全缺席时 `anonymous`。准入集中在宿主 WebServer 的 `webserver/authorize`：拒绝时返回 401/403/503 且在进入本分发器前结束，只有获准的请求（连同选定的 Peer）到达 handler；旧形状 `connection` 没有授权决策时按 `required` 返回 503。请求体在传输层先做有界读取，超限和 abort 也可在进分发器前返回 413 / 499。

### 6. 扩展点

- 新增路由：向 `src/dsh/host/wire.ts` 的 `EXACT_ROUTE_DECLARATIONS` / `PREFIX_ROUTE_DECLARATIONS` 追加声明并补对应穷举 handler（路径表 / `ROUTES` 自动派生，路径级方法与信封策略在 `matchRoute` / `prefixRoutePolicy` / `checkEnvelope` 显式声明），再同步客户端适配器；只读 GET 严格查询参照 `registry-view` / `prompt-lineage` 的未知 / 重复参数校验；`applyUiHost` 按路径清单注册 exact 或 prefix 路由，不靠无约束通配。新增 RPC 方法则同步 `ENDPOINT_OPERATIONS`、`AgentAtelierRpcNamespace` 与两端显式方法体（宿主 strict descriptor / service 的 codec 映射与客户端 contribution 由共享表派生，codec 留在各自层）。观测面通过 `ControlDependencies.resolveObservations` 注入，wire 只序列化顶层 `healthObservation`，不自行读时钟或判定健康。策略管理器注册面由 core 行 `ctx.provide`（`createPolicyManagers` / `createGenericPolicyManager` 经 `src/control/policy-management/index.ts` / `src/control/model-group/index.ts` 公共入口取得）并经 `createControlCore` 读时注入，wire 不直接构造或访问存储。写报告状态映射只经 control 公共入口 `foldWriteReport` / `foldGroupSelectionReport`，不在 wire 或 RPC 边界重写严重度；组选择流帧由传输 adapter 按 `client-contract/group-selection-frames` 共享定序组装，handler / core 不生成帧。
- 新增编辑种类：`DocumentEdit` / `RegistryEdit` 的新 kind 必须同时补上 `readEdit` 或 `REGISTRY_EDIT_READERS` 的 reader；后者以键类型做穷尽检查，漏掉 reader 会编译失败。
 - 调整限制：`MAX_EDITS` 只改 control 单一来源 `src/control/limits.ts`（宿主层仅重导出）；其余传输上限在 `src/dsh/host/limits.ts` / `wire.ts` 具名常量处改，并让 `ui-host` 的传输层读取上限与之一致；不要在 handler 内嵌私有限制。
- 预览扩展：`preview` 注入是可缺省的读面端口；新读能力走 `PromptPreview` 的实现与 `createPromptPreview`，wire 只做信封校验和状态映射，不重写投影；领域规则继续落在 `control` / `catalog` / `assembly` 公共入口，wire 不复制合并、编辑或链解析逻辑。

### 7. 示例或测试指针

- **传输与测试**：传输与挂载见 `src/dsh/host/ui-host.ts` 的 `applyUiHost` / `handleControlRequest` 与 `src/dsh/host/plugin.ts`。测试：`test/host-wiring.test.ts`（路由集合、prefix/exact 注册、宿主 `auth` 声明、字段校验、状态映射、`cwd` 回退、投影端点）；`test/control-write-digests.test.ts`（旧兼容写信封只含 `cwd`/`report` 与必填 `digests`、`/plan` 无摘要、RPC descriptor 校验 digests）；`test/control-write-digest-failures.test.ts`（wire 写后摘要失败映射 500 `internal` 且无 report）；`test/registry-view-route.test.ts`（GET `/registry-view` 查询校验、坏 cwd、只读、内容清单 ETag / `observedAt` 剔除与 `/state` 回归）；`test/prompt-lineage-route.test.ts`（GET `/prompt-lineage` 严格查询、坏 cwd、只读、强 ETag / 304、写后变化与不触达预览 / 装配 / 观测）；`test/read-resources.test.ts`（集合 / Agent 详情（含 `framing` / `blocks`）/ 模型详情 ETag 与 304 / 单槽 200/304/404 / 纯派生 / RPC 镜像 / 304 仍重算清单）；`test/read-manifest.test.ts`（清单守恒与代位守卫）；`test/health-observation.test.ts`（`/chain` 顶层观测状态与 `/state` 形状回归）；`test/prompt-preview-route/wire.test.ts`（预览路由与活表接线）；`test/prompt-preview-port.test.ts`（读面端口）；`test/i18n-diagnostic-emit.test.ts`（tier A 诊断消息键经 `/findings` 透传）；`test/control-client.test.ts`（HTTP 适配器与服务端契约一致）；`test/rest-action-resources.test.ts`（#258 规范派生资源 / #276 / #285 单槽 chunks、集合数组与 `document` 删除 / `DELETE cache` 矩阵、`/agents` 子资源方法与 `Allow`、旧 alias 等价与 RPC 33 方法（20 既有 + 6 资源写 + 2 组选择 + 1 组可用性 + 2 chunks 读 + 2 严格身份读））；`test/resource-write-face.test.ts`（#261 REST 资源写 PATCH/POST/DELETE、write-plans 派生资源、错误 / stale-plan / report / 围栏 / 百分号编码与 RPC 方法）；`test/resource-write-port-contract.test.ts`（三适配器 `ResourceWritePort` 契约；#307 补 200/201 必带 resource、unchanged 有表示、DELETE 无表示、缺 / 畸形 / DELETE 带表示 500 与无 detail / list 补读）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [dsh README](../dsh/README.md)、[control README](../control/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [Control 核心接口参考](./control.md)、[Prompt Preview 核心接口参考](./prompt-preview.md)、[ADR-0001 结构化镜像](../adr/0001-structural-copy-not-skills-delegation.md)、[ADR-0007 工作空间软边界](../adr/0007-workspace-scope-soft-fallback.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## CONTROL_ROUTE_PATHS

### 1. 一句话职责

`CONTROL_ROUTE_PATHS` 是 dsh 控制面在 `ctx.webServer` 上注册的 17 条路径（14 条 exact + 3 条 prefix）的冻结清单；它回答“控制面占用了哪些已知路径”，不回答各路径的方法或业务语义（方法表与处理器仍在 `wire.ts`；prefix 集合另由 `CONTROL_PREFIX_ROUTE_PATHS` 标出）。

### 2. 定义 / 入口

- **定义**：`src/dsh/host/wire.ts` 中由本地 `EXACT_ROUTE_DECLARATIONS` + `PREFIX_ROUTE_DECLARATIONS` 派生的只读路径元组，元素都由 `CONTROL_BASE_PATH`（`/agent-atelier`）拼接：`state`、`compose`、`chain`、`plan`、`commit`、`registry`、`invalidate`、`cache`、`prompt-preview`、`registry-view`、`prompt-lineage`、`findings`、`assemblies`、`registry-layers`、`agents`（prefix）、`models`（prefix）、`aliases`（prefix）。`CONTROL_PREFIX_ROUTE_PATHS` 是其中 prefix 路径 `['/agent-atelier/agents', '/agent-atelier/models', '/agent-atelier/aliases']` 的子集清单。
- **导出**：`src/dsh/host/index.ts`（域公共入口）导出；bundle 兼容入口没有导出它。`CONTROL_BASE_PATH` 同样在同处定义并由 host 入口导出。
- **消费者**：`src/dsh/host/ui-host.ts` 的 `applyUiHost` 遍历该清单，按 `CONTROL_PREFIX_ROUTE_PATHS` 注册 `kind: 'prefix'`，其余注册 `kind: 'exact'`；`src/dsh/host/wire.ts` 的 `ROUTES` 由同一张声明表派生，路径级方法与信封由 `matchRoute` / `checkEnvelope` 判定，`ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS` 分别按 `RouteName` / prefix 名穷举分发。

### 3. 行为契约

- 清单顺序固定为 exact 声明顺序（`state → compose → chain → plan → commit → registry → invalidate → cache → prompt-preview → registry-view → prompt-lineage → findings → assemblies → registry-layers`）再接 prefix 声明顺序（`agents → models → aliases`）；每个元素是完整的绝对 pathname（包含 `/agent-atelier` 前缀），不是相对段。
- 清单只表示“已挂路由”，不包含方法：`/state`、`/registry-view`、`/prompt-lineage`、`/findings`、`/assemblies`、`/registry-layers` 与 `/agents` / `/models` / `/aliases` prefix 的集合 / 读子路径是 GET，`/agents/<p>/<o>/<n>` 收 GET / PATCH，`/models/<modelName>` 收 GET / PATCH / POST / DELETE，`/aliases/<alias>` 收 PATCH / POST / DELETE，`/agents/<p>/<o>/<n>/prompt-previews` 与三个 `.../write-plans` 子路径只收 POST（marker + JSON content-type；write-plans 还需请求体），`/cache` 只收 DELETE（marker-only，204，查询只收 `cwd`），旧 `compose`、`chain`、`plan`、`commit`、`registry`、`invalidate`、`prompt-preview` 是 POST；信封、`content-type`、请求体大小与 `Allow` 由 `dispatchControlRequest` 按具体路径 / 方法判定应用，而不是由路径清单本身携带，也不会误免旧 `prompt-preview` 的 POST 围栏。
- `applyUiHost` 对 exact 路径注册 `kind: 'exact'`，对 `/agents` / `/models` / `/aliases` 注册 `kind: 'prefix'`（能匹配其下详情、写资源、派生资源、写计划资源与 chunk 子路径，未知子路径仍 404）；注册 disposer 挂在本行的 `ctx.effect` 上，随行卸载撤销。
- 宿主缺少 `agentControl` 或 `webServer` 时 `applyUiHost` warn 并直接返回，因此清单中的路由一条都不注册；`connection` 服务存在但形状不对时路由仍注册并声明 `required`，没有 `webserver/authorize` 决策时由宿主返回 503。
- 分发器遇到清单内但不属于 `ROUTES` 的路径仍会 404；遇到方法不符返回 405 `method-not-allowed`。

### 4. 不变量与状态 / 生命周期

- 常量本身无状态、不可变；一旦发布同一进程内稳定。不要让运行期动态增删路径；新增路由必须改源码和测试。
- 与 `ROUTES` 的集合必须一致：`test/host-wiring.test.ts` 对齐实际注册路由集合与清单；`test/plugin.test.ts` 检查 `ui-host` 角色只挂这些路由且数量等于常量长度。
- 路由注册的生命周期跟随宿主插件行的 fiber：实例挂载时注册，effect 回收时逐条注销；不会跨行遗留旧 handler。
- 清单位于 host 模块，不进入 browser chunk 或 contract service key；浏览器仅通过路径字符串认识的 HTTP 适配器调用。

### 5. 错误与失败语义

- 常量求值不抛错；没有错误 Union。
- 清单不自带校验：路径拼写错误不会在常量处报错，而会在注册后表现为分发器 404，或由路由集合测试失败暴露。
- 路由注册失败由宿主 `webServer.register` 的异常沿 `applyUiHost` 传播；没有“跳过一条继续挂其余路由”的静默容错（挂载期即暴露）。
- `CONTROL_ROUTE_PATHS` 不负责决定是否返回 401/403/404/405；这些由宿主 WebServer 路由准入与分发器按请求决定。

### 6. 扩展点

- 新增控制路由：向 `EXACT_ROUTE_DECLARATIONS` 或 `PREFIX_ROUTE_DECLARATIONS` 追加 pathname / 方法 / 名称 / 信封策略（exact）或路径级子资源规则（prefix），在对应 `ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS` 增加穷举 handler，并在 `ui-host` 的预览 / 依赖接线中提供所需服务，再同步客户端适配器与测试；不要分别手改派生清单或 `CONTROL_PREFIX_ROUTE_PATHS`。
- 调整基础路径：改 `CONTROL_BASE_PATH` 会影响全部元素与客户端调用；不得只改其中一条，保持“一个命名空间、一组预算好的路径”这一形状。
- 变更路由方法：改 `matchRoute` 的路径级方法集合 / `EXACT_ROUTE_DECLARATIONS` 的方法数组并同步客户端、`Allow` 与信封测试；路径清单本身不记录方法。
- 不要为无界子路径增加通配；只有 `/agents`、`/models`、`/aliases` 三个声明过的 prefix 面内部按有限段解析，其他控制路径保持 exact pathname。

### 7. 示例或测试指针

- 注册消费：`src/dsh/host/ui-host.ts` 的 `applyUiHost`；分发方法表：`src/dsh/host/wire.ts` 的 `EXACT_ROUTE_DECLARATIONS` / `PREFIX_ROUTE_DECLARATIONS` / `ROUTES` / `ROUTE_HANDLERS` / `PREFIX_ROUTE_HANDLERS`。
- 测试：`test/host-wiring.test.ts`（注册集合、数量、方法/状态）、`test/plugin.test.ts`（`role: 'ui-host'` 只挂控制路由且数量匹配）、`test/prompt-preview-route/wire.test.ts`（预览路由接入后仍按统一清单注册）、`test/prompt-lineage-route.test.ts`（继承读面接入后仍按统一清单注册）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 控制路由](../learn/host-and-panel.md#控制路由)
- [dsh README](../dsh/README.md)、[control README](../control/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)
- [Control 核心接口参考](./control.md)、[Prompt Preview 核心接口参考](./prompt-preview.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)

## ClientContext

### 1. 一句话职责

`ClientContext` 是 `src/dsh/client/index.ts` 的客户端插件入口收到的宿主上下文切片：列出连接器用到的 `slots` 面（注册、等待声明与页签来源需要的账本 / 订阅）、`locale` 可观测面、`effect` 与窄只读 `get(name)`；它不实现 slot 渲染或 locale 服务，也不复述宿主 slot 形状。票 #154 曾移除数据注入与 `get(name)`，票 #200 恢复窄 `get` 仅用于探测可选 `remote` 服务（不写进 `inject`）；票 #155 增加页签来源所需的 `entriesOfSlot` / `subscribe` 两个 slots 面。

### 2. 定义 / 入口

- **定义与出口**：`src/dsh/client/index.ts` 导出 `ClientContext`、`apply(ctx, config?)`、`inject` 与 `ClientConfig`，并 re-export 页面实现 `AgentControlIcon` / `AgentControlPage` 与类型 `AgentControlPageProps` / `AtelierMainInjected`；页签来源快照源在 `src/dsh/client/views-source.ts`，客户端选面在 `src/dsh/client/control-client.ts`，Client Remote 挂载在 `src/dsh/client/endpoint-remote.ts`。
- **字段来源**：`slots` 取宿主 `ui-renderer` 的 `SlotRegistry` 的 `inject` / `register` / `entriesOfSlot` / `subscribe` 四面；`locale` 是本仓 `AtelierLocaleFace` 结构镜像；`effect` 是 cordis 客户端上下文的最小面。
- **类型声明来源**：`main` 的 `SlotMap` 条目取 `@deepseek-ai/dsh-client-ui-layout/client`，`sidebar.panellist` 取 `@deepseek-ai/dsh-client-ui-sidebar/client`（全部 type-only）；连接器不再声明 `ClientSlots` / `RegistrationOptions` / `SlotOwnerProps` 镜像。

### 3. 行为契约

- **`apply(ctx, config?)`**：先经 `resolveClientControl` 探测可选 `remote`、需要时挂载手写 strict Client Remote contribution（并登记卸载 disposer），按调试口 / 能力选择 RPC 或 HTTP 客户端；无 `remote` 或强制 `rest` 时不挂载并同步落 REST；本地 `$mount` 失败（reject、返回值不是函数 disposer、或 resolve 后 namespace 不完整）时捕获并折回 REST（`mountEndpointRemote` 原语保持 fail-closed，已拿到可用 disposer 时先清理半挂载），不阻断 `apply` 完成注册。随后在 `ctx.effect` 中注册 zh+en 字典（`registerAtelierLocales`）并调用 `installTranslatorRuntime(ctx.locale)` 安装全局译者运行时，卸载时向运行时释放订阅并回收字典 disposer；并创建页签来源快照源（`createViewsSnapshotSource`：`entriesOfSlot('agentAtelier.views')` + 本地 label 解析 + `slots.subscribe` / `locale.subscribe` 失效通知）、以另一 `ctx.effect` 登记卸载清理；随后注册：
  - `sidebar.panellist`：`id: 'agent-atelier'`、`order: 5`、`label: () => t('panel.title')` thunk（宿主解析标签并在语言变化时重读），组件 `AgentControlIcon`，不声明 `locale` 座位；
  - `main`：`key: 'agent-atelier'`，组件 `AgentControlPage`；声明 `children: { 'agentAtelier.views': { kind: 'list', scope: 'root' } }` 与 `inject: () => ({ useViews, controlClient })`（注册面注入 `AtelierMainInjected`，不是范围数据注入；`controlClient` 类型为 `ControlClient`，由页面直接消费，仅缺席时回退 HTTP），**不声明 `locale` 座位**、不合并 `LocaleNamespaceMap`；工作空间 / 会话数据由宿主标准 hooks（`useWorkspaces` / `useSessions`，经 `PropsRuntime<'main'>`）交付，`AgentControlPageProps` 显式组合 `PropsRuntime<'main'>` 的所需钩子 + `PropsRenderSlots<'agentAtelier.views'>` + `AtelierMainInjected`；
  - `agentAtelier.views`：经 `ctx.slots.inject('agentAtelier.views', ...)` 在子槽声明时按 `ATELIER_VIEW_IDS` 顺序同步注册四个内置视图条目（id 取常量、order 按位次派生，各带 `panel.tab.*` label thunk），组件来自 `ATELIER_VIEW_COMPONENTS`；第三方视图条目经同一槽按 id / order / label thunk 注册，自动进入页签（完整运行时契约见 [dsh README](../dsh/README.md#agentatelierviews-运行时契约)）。
- **注册类型取宿主真实声明**：`slots.register` 直接使用宿主 `SlotRegistry['register']` 的签名与 `SlotMap` 合并后的两个座；组件所有者属性（owner props）与视图条目选项由宿主的 `PropsRuntime` / kind 选项推导，不再有本仓第二份形状。
- **`inject(name, register)`**：向目标 slot 名注入注册函数，返回 disposer；`ctx.slots.register` 与 `inject` 的调度由宿主执行，连接器只消费注册结果。
- **页签来源快照**：`useViews` 读取快照源；条目账本或 locale 变化时缓存失效并通知订阅者，无变化时引用稳定；标签在读取时按当前语言解析（thunk；缺省回退条目 id；按宿主 `resolveSlotLabel` 等价语义本地解析，不运行期 import 宿主 `resolveSlotLabel`）。

### 4. 不变量与状态 / 生命周期

- **先装运行时再注册条目**：字典与全局译者运行时在同一 `ctx.effect` 中先于两座注册安装；快照源订阅另挂 `ctx.effect`；卸载释放运行时 / 快照源订阅与两份字典，插件重挂载不泄漏。
- **面板标识稳定**：两个座的 `id` / `key` 同为 `agent-atelier`；侧栏入口的位置（`order: 5`）与标题 thunk 不变。
- **页签来源唯一**：视图条目的账本（`entriesOfSlot` + label thunk）是页签 id / 顺序 / 标签的唯一来源；内置四个视图条目与第三方视图条目遵守同一所有者属性 `{ activeViewId }` / `hidden` 契约，不在页面或页头硬编码页签清单。
- **注册面 inject 显式写出**：`main` 的 `SlotMap` 条目归 `ui-layout`，本仓不能再合并一次；也没有给 `main` 追加 slot 级 `inject.hooks` 的位置，因此 `AtelierMainInjected` 由注册面 `inject` 返回并必须在组件 props 显式声明（宿主不从选项反推）。`children` 声明的 `RendersCheck` 要求组件 props 含 `renderSlot`。
- **无第二条翻译通道**：`main` 组件不接收宿主 locale 座位合成的 `t`；主 bundle 文案统一经全局运行时取（详见 [`AtelierLocaleFace`](./client.md#atelierlocaleface) 与 `translator-runtime.tsx`）。
- **服务等待由 `inject` 常量完成**：入口等待 `slots` 与 `locale`；连接器只经窄 `get('remote')` 探测可选 Remote 服务，不写进 `inject`、不读取其他宿主客户端服务；无 `remote` 时正常激活并落 REST，本地 `$mount` 失败时也落 REST。客户端本地 `$mount` 只证明浏览器本地 namespace 就绪；宿主 `ctx.get('typert')` 缺席但浏览器 `ctx.get('remote')` 有 `$mount` 时仍可能选出 RPC 面并在首次调用时报错显示在页面 error 态；不做宿主跨进程可用性探测、生命周期重选面或跨面自动重试（`commit` / `applyRegistryEdit` 非幂等）。范围数据由宿主全局座位上的标准 hooks 提供。

### 5. 错误与失败语义

- **编译期**：注册类型由宿主 `SlotRegistry` 校验；`locale: 'agentAtelier'` 因本仓不合并 `LocaleNamespaceMap` 而报错，组件要求 `t` 而未声明座位在注册点报错，`AgentControlPageProps` 不再含由 locale 座位合成的 `t`；声明 `children` 后组件 props 缺少 `renderSlot` 或缺少 `AtelierMainInjected` 的显式声明会在注册点报错。
- **运行时缺失服务**：`slots` 或 `locale` 未就绪由宿主按 `inject` 的依赖等待决定是否调用 `apply`；本接口不返回错误 Union。
- **宿主数据缺席**：`useWorkspaces` / `useSessions` 的来源由宿主 `ui-workspace` / `ui-session` 提供；本连接器不自建读面。快照缺席或形状不对时由 client 的范围推导落到用户全局并提示列表不可用（不白屏）。
- **视图条目异常**：条目缺 id 时被页签快照跳过，缺 label 时回退 id；未知条目 id 只按字符串传播、不抛错；label thunk 的异常按宿主同语义冒泡。

### 6. 扩展点

- 新增宿主 slot：优先在宿主包（`ui-layout` / `ui-sidebar` 等）合并 `SlotMap` 后以 type-only import 引入；不在本仓复述 slot / owner 形状，不新增结构镜像。
- 新增面板条目：经 `ctx.slots.inject(slotName, () => ctx.slots.register(...))` 注册并返回 disposer，资源随 `ctx.effect` 回收；新增视图条目按 `agentAtelier.views` 的所有者属性 / hidden 契约（内置见 [ATELIER_VIEW_COMPONENTS](./client.md#atelierviewcomponents)，视图元数据见 [AtelierMainInjected](./client.md#ateliermaininjected)，契约见 [dsh README](../dsh/README.md#agentatelierviews-运行时契约)）。
- 新增语言能力：扩展 `AtelierLocaleFace` 镜像与全局运行时，不改 `main` 的 locale 座位；chunk 能力仍走 `ChunkTranslator`。
- 不改的边界：dsh/client 不承载通用 UI 组件实现，页面实现来自 `src/client/` 公共入口。

### 7. 示例或测试指针

- 运行时接线：`src/dsh/client/index.ts` 的 `apply` / `inject`、slot 契约 `src/dsh/client/slot-contracts.ts`（`AtelierViewsOwner`、`ATELIER_VIEW_IDS`、`AtelierMainInjected` 与 `GlobalStandardProps` 的两个数据钩子）、页签来源快照源 `src/dsh/client/views-source.ts`；页面实现来自 `src/client/index.ts`，范围数据链见 [slot 契约](client.md#c6-srcdshclientslot-contractstsslot-契约) 与 `test/agent-control-page.test.tsx`、`test/workspace-scope.test.ts`。
- 测试：`test/dsh-client-apply.test.ts`（假 slots / locale 验证两座注册与 `main` 子槽 / `useViews` / `controlClient` 注入面、四个内置条目与 label thunk、三参 zh/en 注册、不声明 locale 座位、运行时与视图源随 apply 安装 / 随卸载清理 / 重挂载不泄漏、第三方条目与未知 id；并渲染 `main` 页面组件端到端覆盖默认 RPC、调试口 `rest`、无 `remote` 与本地 `$mount` 抛错落 REST）；`test/host-client-views.test.tsx`（真实 SlotRegistry / renderer / locale 下条目常驻、`hidden` 切换与 locale 文案更新）；`test/i18n-types.test.ts` 的 `seat-ok.ts`、`seat-without-locale.ts`、`seat-component-needs-t.ts`、`seat-wrong-namespace.ts`、`seat-key-domain.ts`、`panel-props-no-t.ts` 验证宿主真实声明的正反向例；`test/translator-runtime.test.tsx` 覆盖运行时按 revision 换引用与卸载。

### 8. 相关链接

- 概念：[宿主接线与面板 · slots-注册](../learn/host-and-panel.md#slots-注册)
- [dsh README](../dsh/README.md)、[client README](../client/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [i18n 核心接口参考](./i18n.md)、[AtelierLocaleFace](./client.md#atelierlocaleface)、[GLOSSARY](../../GLOSSARY.md)

## ChunkTranslator

### 1. 一句话职责

`ChunkTranslator` 是懒加载 chunk 从 props 拿到的译者座位类型：它让没有 `ctx.locale` 的编辑器 / 列表 / registry chunk 复用主壳的同一套键表与按调用时语言翻译的能力；它不提供订阅机制，也不拥有自己的词典或键清单。

### 2. 定义 / 入口

- **类型定义**：`src/dsh/client/chunk-contracts.ts` 的 `ChunkTranslator`，等价于 `AtelierT<AtelierKey, AtelierDict>`；键域与字典来自 `src/client/locales/zh.ts` 与 `src/client/locales/en.ts`，通用形状来自 `src/contract/locale.ts`。
- **窄子入口**：只经 `src/dsh/client/chunk-contracts.ts` 导出；`RegistryTranslator` 是它的别名。`DocumentEditorOptions.t`、`AgentListViewProps.t`、`RegistryViewProps.t` 都以此类型为必填字段。
- **线程**：主 bundle 组件经全局运行时的 `useTranslator()` 取当前 `t`（不再逐层透传）；挂载器（`src/client/ui-react/registry-mount.tsx`、`editor-mount.tsx`、`page.tsx` 的列表挂载）把它传给 chunk；chunk（`src/client/chunks/`）只认 `ChunkTranslator` 契约。chunk 的加载由 `src/dsh/client/chunk-loader.ts` 负责。

### 3. 行为契约

- **同一份键与参数约束**：与 `RegistryTranslator` 相同的 `AtelierT` 形状——无占位符键可单参调用，带占位符键必须给齐全部字符串参数；键与参数在编译期检查，不在 chunk 内再定义一份键 union。
- **按调用时解析**：座位绑定到宿主 locale 命名空间，调用时读取当前活动语言；主 bundle 的全局运行时按 revision 产生新 `t` 引用，chunk 只通过传入的座位读取当前语言，不保存语言状态。
- **引用改变代表语言变化**：chunk 没有 revision 订阅；宿主在语言 revision 时铸造新的座位引用。React 渲染的列表 / registry 视图在 props 更新后自然读到新座位；命令式编辑器把 `t` 放进视图身份（`src/client/chunks/editor/layout.ts` 的 `sameViewIdentity` 比较 `readonly`、`agentName`、`t`），座位引用一变就重建视图，避免 DOM 里的块头文案停留旧语言。
- **编辑器 `sync` 语义**：`DocumentEditorOptions.t` 在每次 `sync` 时重新读取；座位相同的同步走对账，不同则按身份变化重建。`DocumentEditorOptions` 还要求 `framing`、`blocks`、`drafts`、回调等数据，本页只列与译者座位相关的契约。
- **chunk 无宿主依赖**：chunk 不 import `@deepseek-ai/*`，不读取 `ctx.locale`，不订阅 locale 服务；它只通过 `ChunkTranslator` 类型与其 props 使用译者能力。

### 4. 不变量与状态 / 生命周期

- **座位不可变、按代际替换**：同一个座位引用在其生命周期内只代表一个语言 revision；不修改座位内部，而是由宿主替换整个引用。
- **座位只顺流**：主 bundle 从全局运行时取座位，挂载器再向 chunk 传递；chunk 不能向上读取主壳或宿主服务；加载器也不把 locale 服务塞进 chunk factory。
- **语言切换与视图身份**：`sameViewIdentity` 必须把 `t` 与 `readonly`、`agentName` 一并比较；只要少比一项，命令式编辑器就会在对应变化时保留旧 DOM。React chunk 依赖 props 重渲染而非订阅 revision，因此不需要额外 effect 订阅。
- **键表单一真相**：所有 chunk 与 registry 视图共用 `AtelierKey` / `AtelierDict`；新增键先改中文词表的字面量键，再补英文同键。

### 5. 错误与失败语义

- **类型错误前置**：未知键、缺少必需占位符、占位符类型不对都在编译期报错；`ChunkTranslator` 不定义运行时错误 Union。
- **缺少座位**：选项 / props 把 `t` 设为必填；视图不会在内部创建替代译者。主 bundle 缺运行时安装会在渲染时显式报错；chunk 缺 `t` 在类型层报错。
- **动态键不合法**：展示词助手应把 `t` 作为首参直接返回译文，不能返回键让调用方做 `t(helper(x))`，因为静态键提取器读不到动态表达式。
- **运行时缺词**：本层不保证回退文案；返回值由宿主 locale 绑定决定，不把缺词伪装成译文缺失错误。
- **chunk 未构建**：`src/dsh/client/chunk-loader.ts` 的源码体在未构建时抛出；这是加载器契约，不属于翻译失败。

### 6. 扩展点

- 新 chunk：需要翻译时把 `ChunkTranslator` 设为 props / options 的必填项，并由挂载器把壳的座位传下去；不直接 import 宿主或主壳。
- 新增显示词：改 `src/client/locales/zh.ts` 与 `src/client/locales/en.ts`，复用同一 `AtelierKey` / `AtelierDict`；chunk 内不维护第二份键名。
- 语言切换行为：如果新 chunk 用命令式 DOM 写死文案，必须在自己的身份比较中加入 `t`；若用 React 渲染，则用 props 驱动重渲染。
- 不要扩展为订阅式服务：`ChunkTranslator` 的契约是函数座位而不是 locale 服务；若需要新能力，先确认它是否属于主壳而非 chunk。

### 7. 示例或测试指针

- 运行时消费：`src/client/chunks/editor/layout.ts`、`src/client/chunks/editor/chrome.ts`、`src/client/chunks/list/index.tsx`、`src/client/chunks/list/rows.ts`、`src/client/chunks/registry/registry-model.ts`、`src/client/chunks/registry/model-links.tsx`、`src/client/chunks/registry/prompt-preview-model.ts`。
- 测试：`test/chunk-i18n.test.ts`（chunk 座位与键/参数类型）、`test/registry-chunk.test.ts`（双座位换语言）、`test/i18n-types.test.ts`、`test/support/i18n.ts`（`testT` / `testTEn` 测试座位）；文档见 [i18n 核心接口参考](./i18n.md)。

### 8. 相关链接

- 概念：[宿主接线与面板 · 面板-chunk](../learn/host-and-panel.md#面板-chunk)
- [dsh README](../dsh/README.md)、[client README](../client/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [i18n 核心接口参考](./i18n.md)、[Control 核心接口参考](./control.md)、[GLOSSARY](../../GLOSSARY.md)

## RegistryDestination

### 1. 一句话职责

`RegistryDestination` 是 registry 页签目的地的二值联合：模型 / 别名聚焦请求可以显式选择落在 `models` 还是 `prompts`；它不决定目标是否存在，也不执行空间切换。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts` 的 `RegistryDestination`，值为 `'models' | 'prompts'`；`src/client/ui-core/panel-focus.ts` 转出该类型。
- **使用位置**：`PanelFocus` 路由的显式覆盖参数、`RegistryViewProps.onRequestFocus` 的第二个参数；`FocusPending.destination` 是实际选中的 `PanelTab`（含 `agents` / `models` / `prompts` 等），由 `panelTabOfFocus` 与 `routeFocusRequest`（`src/client/ui-core/panel-focus.ts`）派生。
- **页面上下文**：`PanelTab` 定义在 `src/client/ui-core/panel-types.ts`，比 destination 多了 `agents` 与 `history`；`RegistryDestination` 只覆盖两个 registry 页签。

### 3. 行为契约

- **默认与覆盖**：`panelTabOfFocus` 对模型默认 `prompts`、对别名默认 `models`；显式传 destination 时对非 agent 目标优先采用该值。`agent` 目标始终去 `agents`，即使传了 destination 也忽略。
- **不校验搭配**：路由只依据 `focus.kind` 是否为 agent 与显式 destination 选择页签，不检查“模型只能去 prompts / 别名只能去 models”之类的语义搭配；调用方按页面意图负责传入正确的 destination。
- **实际页面**：模型详情的 `PromptSection` 用 `'prompts'` 跳模型对应提示词，模型详情和别名详情中跳转到模型 / 别名行的地方用 `'models'`；页面收到 `FocusPending` 后按 `pendingFocus.destination` 分发给对应视图（`agent` 目标等 `/agents` 就绪后选中），模型关联页可自行切换到合并空间。
- **目标不存在时**：destination 只是页签目的地，不保证目标在该页签可见；页面保留 pending 等待目标页主数据就绪，或在当前空间找不到时按页面自己的空间规则定位。找不到并不会改成另一个 destination。
- **与 `source` 的关系**：destination 由调用方显式指定，`source` 是目标层提示；两者均随 focus 不重写，定位函数自行决定是否消费 `source`（当前不消费）。

### 4. 不变量与状态 / 生命周期

- 纯联合类型，无实例状态与生命周期；值一经传入不可变。
- `routeFocusRequest` 的 `pending.destination` 总是实际选中的 `PanelTab`（含 `agents` / `models` / `prompts` 等）；`agent` 目标同样挂 pending，等目标页 `/agents` 就绪后消费。
- destination 的生命周期跟一次 pending 目标相同：目的页确认 (`onFocusConsumed`) 或手动切页签 / 新聚焦请求覆盖时结束。
- `models` / `prompts` 与 `PanelTab` 的映射由页面分发处消费；不要在别处复制一套“destination → 页签”映射。

### 5. 错误与失败语义

- 类型层只允许 `'models'` 或 `'prompts'`；传入其他字符串是 TypeScript 错误，本类型不提供运行期错误码。
- 路由函数不因目标缺失或 destination 与 kind 不常用搭配而抛错；找不到目标时交给目的页返回 `null` 或保留 pending。
- 传 destination 给 `agent` 目标不会报错，但会被忽略并落 `agents`；`agent` 的选中与否只看快照中是否存在同名 agent。

### 6. 扩展点

- 新增 registry 目的地：扩展 `RegistryDestination`、`PanelTab`、`panelTabOfFocus` 与页面按 destination 分发 focus 的位置，并补充聚焦测试。
- 新增 agent 以外的页签：不要把 `agents` / `history` 塞进 `RegistryDestination` 的语义；它们是 `PanelTab` 的页签，不是 registry 聚焦目的地。
- 语义校验若未来需要（例如禁止某些 `kind` 与 destination 组合），应集中在纯路由函数并返回数据化拒绝，不要分散到各视图的点击处理器。
- 页面新接入聚焦：通过 `RegistryViewProps.onRequestFocus` / `onFocusConsumed` 使用同一通道，不新建跨页全局事件。

### 7. 示例或测试指针

- 调用点：`src/client/ui-core/panel-focus.ts` 的 `panelTabOfFocus` / `routeFocusRequest`；`src/client/features/page.tsx` 的 pending 分发与 `handleFocusRequest`；`src/client/chunks/registry/model-detail.tsx` 的 `PromptSection` 与别名跳转、`src/client/chunks/registry/alias-detail.tsx` 的模型 / 别名跳转。
- 测试：`test/panel-focus.test.ts`（默认 / 显式目的地、agent 忽略 destination、pending destination 与消费）；`test/registry-model-detail.test.ts` 与 `test/registry-prompts-page.test.ts` 覆盖页面消费路径。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[dsh README](../dsh/README.md)、[Control 核心接口参考](./control.md)、[GLOSSARY](../../GLOSSARY.md)

## AGENT_LIVE_AGENTS_SERVICE

### 1. 一句话职责

`AGENT_LIVE_AGENTS_SERVICE` 是宿主 bundle 内部的 Cordis 服务键，用于把 atelier 的 `agentName` 映射到当前活跃的宿主 `HostLiveAgent`；它只服务本 bundle 的 summon 写入与提示词预览读取，不进入 contract 服务表，也不允许从会话头猜测映射。

### 2. 定义 / 入口

- **定义**：`src/dsh/host/live-agents.ts` 的常量 `AGENT_LIVE_AGENTS_SERVICE = 'agentLiveAgents'`、工厂 `createLiveAgents()`、接口 `LiveAgents`、`HostLiveAgent` 与 `HostModelSelection`；服务键与工厂由 `src/dsh/host/index.ts` 导出，刻意不进 `src/contract/service-keys.ts`。
- **写入**：`src/dsh/host/summon.ts` 的 `applySummon` 用 `ctx.effect(() => ctx.provide(...))` 提供该表；唯一写入点是 `installRestrictions` 命中 pending 的保留子分支，调用 `record(reserved.session.agent.agentName, agent)`。同行的 `agent/disposed` 监听调用 `forget(agent)`。
- **读取**：`src/dsh/host/prompt-preview.ts` 用 `ctx.get(AGENT_LIVE_AGENTS_SERVICE)` 取表，按 `live?.get(agentName)` 取活 Agent；表缺席或未命中时走静态降级档，不向别处反推。
- **表形状**：`LiveAgents` 提供 `record(agentName, agent)`、`forget(agent)`（只删指向该引用的条目）、`get(agentName)`、`clear()`；`HostLiveAgent` 是宿主 Agent 的结构镜像，只暴露 `id`、`ctx.get(name)` 与可选的 `model.current()`，`HostModelSelection` 镜像 provider / model / 可选 reasoningEffort。

### 3. 行为契约

- **键空间是 atelier 名**：表键是经过 `composeSession` 解析出的 atelier `agentName`，值是对应的活宿主 Agent 强引用；同一个名字覆盖写入最新的活 Agent 引用（`record` 覆盖同名键）。
- **唯一写入时机**：只有 `summon_agent` 工具启动并在 `agent/created` 中命中预留 `childId` 的保留子才写入；根 Agent、原生委派、其他插件的 Agent 不会写入。写入发生在 `installRestrictions` 命中 pending 后，不等待 assembly 注册成功。
- **生命周期**：`applySummon` 的 `agent/disposed` 监听对退出的 Agent 调用 `forget(agent)`，按引用删除所有指向它的条目；`provide` 本身挂在 row 的 `ctx.effect` 上，行卸载时服务从上下文撤下。`clear()` 提供显式清空能力，生产行不在额外 effect 中自动调用它。
- **预览消费**：提示词预览按 `agentName` 查表并用该 Agent 的 scoped context / tools / systemPrompt / model selection 读取活会话信息；没有活会话时不编造选择，而是返回静态降级档并附缺失项 `live-agent`（键 `diagnostic.preview.missing.noLiveSession` / `noScopedContext` 等）。
- **不反推**：不能通过 `ctx.agents.list()` 或会话头里的宿主名字重建这个映射；宿主名字与 atelier 名字可能错位，造成“看起来成立、实际装配错对象”。表里取不到就是取不到。
- **强引用**：活 Agent 本身应由会话持有，表保存强引用是预期行为；条目在 `agent/disposed` 删除，避免已释放的 Agent 被再次装配。

### 4. 不变量与状态 / 生命周期

- **单一写者**：生产路径中只有 summon 行的预留子分支写表；其他模块即使拿到键也不得 `record`。读侧是提示词预览，形成单向交接。
- **单向真相**：`agentName` 与活 Agent 的对应关系只在同时拿到两者的 `agent/created` 时成立；表不扫描、不推断、不缓存旧名字。
- **条目与 Agent 同寿**：写入后随 `agent/disposed` 删除；同一 Agent 被替换时按新引用覆盖或按旧引用删除，不把两个不同对象混在一个条目里。
- **服务缺席可降级**：服务不在上下文（summon 行未挂或已卸载）时，预览返回降级档而非抛错；表存在但无该名字时同样按无活跃会话处理。
- **不跨 contract**：该键只属于宿主 bundle 的内部交接，不作为公共契约暴露给浏览器或外部插件；新增使用方必须留在 `src/dsh/host/` 的同一组合边界内。

### 5. 错误与失败语义

- `record` / `forget` / `get` / `clear` 不定义错误 Union，也不抛业务错误；未命中返回 `undefined`，删除只删引用相等的条目。
- 预览读表未命中或服务缺席是数据化降级：静态降级档提供固定缺失项与可翻译消息键，不返回 500；只有真正的契约异常（如未知 agent 由其他路径处理）才向上走 wire 的 404/500。
- `HostLiveAgent` 的 `ctx` 若无法提供可读 scoped context，预览读出的是 `noScopedContext` 缺失项而不是让整个路由失败；`model.current()` 缺席则走缺少模型选择的降级。
- 表中条目的 `id` 仅用于诊断，不用于和 atelier 名互换；不要把 `agent.id` 当作表键。

### 6. 扩展点

- 新增活 Agent 消费能力：继续通过 `HostLiveAgent` 的结构化镜像读取，不运行期 import 宿主包；宿主字段变化时只更新镜像与 `docs/agents/dsh-upgrade.md` 的核对项。
- 新增写入者：原则上不允许；如果确需另一路（例如新的本地保留子创建路径），必须在同一 `agent/created` 窗口同时拿到 atelier 名与宿主 Agent，并更新单一写者不变量与测试。
- 新增服务消费：使用同一个键 `AGENT_LIVE_AGENTS_SERVICE` 与 `LiveAgents` 接口，不把该键复制到 `src/contract/service-keys.ts`；读取失败按预览降级处理。
- 测试 / 诊断：`clear` 可在卸载或测试夹具中显式重置；不要依赖行卸载自动清表。

### 7. 示例或测试指针

- 生产写入：`src/dsh/host/summon.ts` 的 `applySummon` / `installRestrictions`；读取：`src/dsh/host/prompt-preview.ts` 的 `previewOnce`。
- 测试：`test/host-prompt-preview.test.ts`（服务缺席与命中、真实 summon 端到端后按 `agentName` 取到活 Agent、缺 scoped context / 模型选择降级）；`test/prompt-preview-route/wire.test.ts`（wire 上 provide 活表后的预览读面）；`test/summon.test.ts`（保留子写表路径的单元断言）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [dsh README](../dsh/README.md)、[control README](../control/README.md)、[Prompt Preview 核心接口参考](./prompt-preview.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[dsh 升级说明](../agents/dsh-upgrade.md)、[ADR-0009 提示词预览数据源](../adr/0009-prompt-preview-data-source.md)

## AGENT_SUMMON_HEALTH_SERVICE

### 1. 一句话职责

`AGENT_SUMMON_HEALTH_SERVICE` 是 summon 与提示词预览之间的宿主内部服务键，记录“哪些已存在的宿主 Agent 没能施加工具掩码、原因是什么”，供预览把这些部署级的失败作为可见病态说明出来；它不是运行时失败台账，也不负责具体的掩码决策。

### 2. 定义 / 入口

- **定义**：`src/dsh/host/summon-health.ts` 的常量 `AGENT_SUMMON_HEALTH_SERVICE = 'agentSummonHealth'`、工厂 `createSummonHealth()`、接口 `SummonHealth` 与 `SummonMaskFailure`；由 `src/dsh/host/index.ts` 导出，但不进 `src/contract/service-keys.ts`。
- **写入**：`src/dsh/host/summon.ts` 的非保留 Agent 失败路径：`applySummon` 创建表并用 `ctx.effect(() => ctx.provide(...))` 挂载；`installRestrictions` 在 agent 没有 scoped tools、或 `restrict()` 抛错且 `reserved === undefined` 时调用 `record(agent.id, reason)`，并通过 `warnOnce` 记一次 warn。`agent/disposed` 监听调用 `forget(agent.id)`。
- **读取**：`src/dsh/host/prompt-preview.ts` 的 `maskUnappliedNote` 通过 `ctx.get(AGENT_SUMMON_HEALTH_SERVICE)` 取表并调用 `all()`；有记录时在预览 `notes` 中加入 `diagnostic.preview.notes.summonMaskUnapplied`，参数包含数量与受影响清单。
- **接口形状**：`SummonHealth` 提供 `record(agentId, reason)`（同 id 只保留首次原因）、`forget(agentId)`、`of(agentId)`、`all()`（返回记录快照数组）；`SummonMaskFailure` 含宿主 `agentId` 与原始 `reason`。

### 3. 行为契约

- **键是宿主 `agent.id`**：掩码失败发生在拿到 atelier 展示名之前，所以表键使用宿主 Agent 的 `id`，与 `AGENT_LIVE_AGENTS_SERVICE` 的 atelier `agentName` 键空间不相交。
- **只在“无法回滚”的路径写表**：保留子（本次召唤创建的 Agent）失败时会抛错让创建失败，不写健康表；已存在的根 Agent / 原生委派 / 其他插件的 Agent 无法靠创建失败撤销，于是记录健康表并让 Agent 继续运行，由预览呈现。
- **首次原因优先**：`record` 只在同一 `agentId` 没有记录时写入；后续重试或形状漂移的连锁错误不会覆盖根因。
- **记录是部署级说明**：预览不按当前 Agent 的 `agent.id` 查单条，而是读取 `all()`。这些 Agent 没有 atelier 名字，因此文案说的是“部署里有 N 个已存在 Agent 没被掩码”，不是“这个专家”的个案；只要记录还在，每次预览都会带这条说明。
- **预览输出**：有记录时 note 的 `params` 为 `{ count, affected }`，`affected` 按 `agentId（reason）` 串联；无记录或服务缺席时不追加 note，不能把“没有表”说成“没有失败”，也不能反过来说失败过。
- **注销清理**：`agent/disposed` 时 `forget(agent.id)`；行重载会重新建表，`applySummon` 的 `ctx.effect` 随行撤下服务与监听。

### 4. 不变量与状态 / 生命周期

- **表是 row-lived**：与活 Agent 表同形的宿主内部交接；`createSummonHealth` 每次 `applySummon` 建一张，服务 provide 与 `agent/disposed` 监听都绑在该行的 Cordis effect 上。
- **不覆盖首次原因**：同一 id 重复 `record` 不会改写已有原因；`forget` 后再次记录视为新记录。
- **读侧是全局读**：预览读取全表，不尝试用活表的 atelier 名去关联单个 Agent；两条表的键空间设计上不相交，不能按 id 互相查询。
- **快照拷贝**：`all()` 每次返回由表内容投影出的新数组对象，读侧不能拿它反向修改内部表。
- **生命周期终结**：Agent 释放清理其记录；行卸载撤掉服务。服务缺席时预览选择静默不追加该 note，因为没有记录不等于没有失败，本页不替它编造结论。

### 5. 错误与失败语义

- **数据化记录，不抛错**：`SummonHealth.record` / `forget` / `of` / `all` 不定义异常路径；非保留 Agent 的掩码失败被转成 `{ agentId, reason }` 记录并只 warn 一次，不阻断行加载，也不让 Agent 创建失败。
- **保留子失败不写表**：保留子缺少 scoped tools、`restrict()` 抛错或 assembly 注册失败都会抛错，阻止不受限的子 Agent 存在；这些路径不写健康表，避免把“已失败创建的子 Agent”误报成“仍在运行的未掩码 Agent”。
- **服务缺席 / 空表**：`maskUnappliedNote` 在服务缺席或 `all()` 为空时返回 `undefined`，预览不报错也不显示 note。
- **重复记录**：同 id 后续失败不覆盖第一次原因；诊断展示保留首次根因。
- **与运行期失败台账区分**：本表只记掩码施加失败，不记录 LLM / 请求错误；运行时失败走 `mountFailureLedger` 的失败台账，两者不要混读。

### 6. 扩展点

- 新增掩码失败来源：只要发生在非保留 Agent 且无法回滚的路径，就调用 `health.record(agent.id, reason)` 并配一条单次 warn；保留子路径继续保持抛错不写表。
- 新增读面：通过 `AGENT_SUMMON_HEALTH_SERVICE` 取 `SummonHealth`，需要部署级概览就 `all()`，不要复制键或另建表；新增 note 文案时同时补 `diagnostic.preview.notes.summonMaskUnapplied` 键型与 `zh` / `en` 翻译。
- 宿主字段变化：`agent.id` 与 `reason` 的结构镜像保持最小面；变更写入点或展示词时同步 `src/dsh/AGENTS.md` 与 `docs/reference/prompt-preview.md` 的契约。
- 不要把它提升为 contract 服务：该键只在本 bundle 两个宿主行之间交接，浏览器与外部插件无需也不应知道宿主 Agent 的内部失败状态。

### 7. 示例或测试指针

- 生产写入 / 注销：`src/dsh/host/summon.ts` 的 `installRestrictions` 与非保留分支、`applySummon` 的 `agent/disposed` 监听；读取：`src/dsh/host/prompt-preview.ts` 的 `maskUnappliedNote`。
- 测试：`test/summon.test.ts`（非保留 Agent 掩码失败不失败行、记录首次原因、只 warn 一次；保留子失败抛错；已有 Agent 不回滚）；`test/host-prompt-preview.test.ts`（fixture 记录后预览出现 note、真实接线端到端 note 的受影响清单不含保留子、无失败正对照不出现）；`test/i18n-diagnostic-emit.test.ts`（note 键与参数跨 wire 透传）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 宿主插件行](../learn/host-and-panel.md#宿主插件行)
- [dsh README](../dsh/README.md)、[control README](../control/README.md)、[Prompt Preview 核心接口参考](./prompt-preview.md)、[i18n 核心接口参考](./i18n.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[ADR-0009 提示词预览数据源](../adr/0009-prompt-preview-data-source.md)、[ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)
## RegistryViewProps

### 1. 一句话职责

`RegistryViewProps` 是懒加载 registry 两页（模型关联 / 系统提示词）的最小纯 props 契约：它把译者座位、页面刷新信号、聚焦目标与跨页跳转回调、读面 handler 与写通道交给 chunk，不再携带 `ControlSnapshot` 或 client / service 对象。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts` 的窄子入口导出；`RegistryMount`（`src/client/ui-react/registry-mount.tsx`）只补当前 `t` 座位再交给 `ModelRegistryView` / `PromptRegistryView`。
- **页面装配**：`src/client/features/page.tsx` 的 models / prompts slice 只下传 `refreshKey`（prompts 另带 `onAgentList`，models 另带 `onRegistryView` / `onGroupAvailability`）；`use-agents-workspace.ts` 用 `agentListHandlerOf` / `registryViewHandlerOf` / `groupAvailabilityHandlerOf` 把 `ControlClient` 的可选 `AgentReadPort` / token 感知投影读 / `GroupAvailabilityPort` 绑定为对应 handler，`views.tsx` 与挂载器只做纯透传。
- **字段**：必填 `t` 与 `refreshKey: number`；可选 `focus` / `onFocusConsumed` / `onRequestFocus`、`onRegistryWrite` / `registryWriteBusy`、`onChainReport`、`onRegistryView`、`onGroupAvailability`、`onPromptLineage`、`onAgentList`、`onPreviewRequest`。DTO 全部从 `src/control/index.ts` type-only 引用（含 `AgentCollectionPayload` / `GroupAvailabilityRequest` / `GroupAvailabilityWriteReport`），不在本文件重导出或复制。
- **边界**：`AgentListViewProps` 消费 `/agents` 集合与 `diagnostics`，不携带 `snapshot`；`AgentsView`、顾问、编辑器与 `panel-focus` 都按各自读面按需读取，UI 运行时零 `ControlSnapshot`。

### 3. 行为契约

- `refreshKey` 是显式刷新信号（初值 0）：`useWorkspaceReload` 在成功写或显式列表回读后递增；手动刷新先发当前 cwd 作用域 `DELETE /cache?cwd=`，再重读 `/state` 与当前页签清单；切换工作空间只校验新 cwd 的 `/state` 后由激活页签读自己的清单，不发缓存删除；初始加载不发；失败 / 拒绝 / 零写不推进。隐藏页签冻结切片，只有 cwd 或 refreshKey 变化导致陈旧时在重新激活后重取。模型关联页据此重取投影 / 隐藏选中行，提示词页据此重取继承投影与预览 agent 名单。
- 成功写推进 `refreshKey` 触发当前页签按自己清单重取；写后刷新失败时 `RegistryWriteOutcome.reloadError` 在场，两页各自推进本地 `retryTick` 触发重取，`RegistryWriteOutcome` 不再携带快照。
- handler 只在对应读面接线时存在：缺席时各页如实呈现未接线说明；`onAgentList` 只注入 prompts slice，预览名单来自 `/agents` 集合的 `agents[].agentName`，不从 `ControlSnapshot` 推导；`onRegistryView`（token 感知结果，`fresh` 可带 `etag` / `not-modified`）与 `onPromptLineage` 分别驱动模型关联投影与提示词继承投影。
- `onGroupAvailability` 只注入 models slice：整组开关只提交 `group + action`（服务端展开成员），缺席时按钮禁用并显示未接入说明；写成功（含 `unchanged`）后由 chunk 发一次异步条件回读（带上次 etag），token 未变不动视图、变化才替换，不重试，拒绝 / 失败不回读。
- 聚焦回调由主壳路由：`focus` 由目的页消费后调用 `onFocusConsumed()`；跨页跳转经 `onRequestFocus(focus, destination?)` 回传目标，页内找不到目标时等待下一次投影 / 名单，不伪造。

### 4. 不变量与状态 / 生命周期

- 纯 props、无内部生命周期；请求取消、迟到回答丢弃、已见行缓存隔离、etag 缓存（按 handler + 查询隔离）与重试状态留在 registry chunk 私有 hook（`useModelRegistryView` / `useRegistryProjection` / `usePromptLineage` / `usePreviewAgentList`）。
- 契约不加回 `snapshot`，不声明 `ControlSnapshot` 字段，不镜像 `RegistryView.groups` / `AgentCollectionPayload` / `GroupAvailability*` 等 DTO 字段，不新增运行期窄入口。

### 5. 错误与失败语义

- handler Promise reject 由各 chunk 渲染为错误态与重试（abort 不算错误）；缺 handler 时显示未接线说明并禁用对应操作，不静默回落快照或伪造空列表。
- 写失败行与 `reloadError` 作为数据进入 `RegistryWriteOutcome`，由页面 / chunk 渲染写反馈与重试，不抛出 DOM 或 IO 异常；`onGroupAvailability` 的计划拒绝（`edit-rejected` + `rejections`）与写阶段失败（`report`）经 `ControlClientError` 在现有错误样式里列出逐条诊断。

### 6. 扩展点

- 扩展 props 时只做加性字段，并同步 `chunk-contracts`、`RegistryMount`、`views.tsx`、`page.tsx` / `use-agents-workspace.ts` 与测试夹具；新读面先扩 control 可选端口、三适配器与请求绑定 helper。
- 不要在 registry 两页重新引入 `snapshot` 或从快照重建投影 / 继承 / 预览名单。

### 7. 示例或测试指针

- 测试：`test/agent-list-request.test.ts`（页面 slice 只向 prompts 注入 `onAgentList`、views / mount 透传、契约无 snapshot 字段）、`test/group-availability-request.test.ts`（页面 slice 只向 models 注入 `onGroupAvailability`、views / mount 透传）、`test/agents-workspace.test.tsx`（成功回读推进 `refreshKey`、失败不推进、`onAgentList` / `onGroupAvailability` 接线）、`test/registry-model-view.test.tsx` 与 `test/registry-prompts-view.test.tsx`（`refreshKey` 重取 / 写后刷新 / 名单四态）、`test/registry-group-availability.test.tsx`（整组开关、写反馈与条件回读）、`test/agent-control-page.test.tsx`（座位与 HTTP 回退经页面透传）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[RegistryViewHandler 参考](./dsh.md#registryviewhandler)、[GroupAvailabilityHandler 参考](./dsh.md#groupavailabilityhandler)、[AgentListHandler 参考](./dsh.md#agentlisthandler)、[PromptLineageHandler 参考](./dsh.md#promptlineagehandler)、[AgentCollectionPayload 参考](./control.md#agentcollectionpayload)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)
## RegistryViewHandler

### 1. 一句话职责

`RegistryViewHandler` 是 registry chunk 向主壳发起关系投影查询的纯回调座位（#196 / #269）：接收 `RegistryViewQuery` 与可选的 `{ signal?, ifNoneMatch? }` 选项，返回 token 感知的结果（`fresh` + 视图 + 可选 `etag`，或 `not-modified` + `etag`）；它不持有 client、不重算投影。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts`（`RegistryViewHandler` / `RegistryViewReadOptions` / `RegistryViewReadResult`）；类型只从该窄子入口导出，不进入 `src/dsh/client/index.ts` 或 `src/index.ts`。
- **类型来源**：`RegistryView` / `RegistryViewQuery` 由 `src/control/index.ts` type-only 引用，不在 `chunk-contracts` 重导出或复制。
- **接线**：`RegistryViewProps.onRegistryView`；主壳 `src/client/features/page.tsx` 经 `src/client/ui-core/registry-view-request.ts` 的 `registryViewHandlerOf` 把当前 `cwd` 与调用 `signal` / `ifNoneMatch` 绑定到 `ControlClient`：优先用 `ReadTokenPort.readRegistryView`（`fresh` → `{ kind: 'fresh', view, etag }`、`not-modified` → `{ kind: 'not-modified', etag }`），缺该能力时回退 `RegistryViewPort.registryView` 且结果无 etag。

### 3. 行为契约

- 调用方（模型关联 chunk）保留查询 UI 状态，每次变化发新请求并中止旧请求；迟到回答不得覆盖新结果；主查询不发 `ifNoneMatch`。
- chunk 按 handler + 查询缓存最近一次 fresh 的 etag；组可用性写成功（含 `unchanged`）后经 `revalidate` 对当前查询发一次异步条件回读（带上次 etag）：`not-modified` 或同 token 不动视图，token 变才替换并更新缓存；无 etag 时降级为一次无条件重取；不重试、失败静默、拒绝 / 失败不触发回读。
- handler 缺席表示投影读面未接线，chunk 如实显示未接线说明；不在客户端从 `ControlSnapshot` 重算行或查询。
- HTTP 适配走 `GET /agent-atelier/registry-view` 严格查询串（`readRegistryView` 另带带引号 `If-None-Match`）；内存适配走 `ControlCore.registryView` / `readRegistryView`；两者返回同一 DTO。

### 4. 不变量与状态 / 生命周期

- 纯回调、无内部状态；handler 身份随 `client` 与当前 `cwd` 变化，query 变化由 chunk 的 AbortController / 请求序号处理；条件回读的结果只在 handler / 查询仍未变化且没有更新主请求时落地。

### 5. 错误与失败语义

- 失败由 handler 返回的 Promise reject 表达（`ControlClientError` / 网络错误）；abort 为 `AbortError`，chunk 不把它渲染成错误态；写后条件回读失败被静默吞掉、保留当前视图，不重试。

### 6. 扩展点

- 新增投影读取能力时同步 `RegistryViewPort` / `ReadTokenPort`、三个控制适配器、本 handler 形状与 chunk 查询状态；不要在 chunk 内直接构造 HTTP 请求。

### 7. 示例或测试指针

- 测试：`test/registry-view-request.test.ts`（handler 绑定 cwd / options、优先 `readRegistryView` 并转发 `ifNoneMatch`、缺能力回退无 etag、页面 / 挂载器透传）、`test/registry-group-availability.test.tsx`（条件回读、304 / 同 token 不动、token 变替换、无 etag 降级、不重试）、`test/registry-model-view.test.tsx`（中止、迟到回答、重试、缓存按 cwd 隔离与写后 `refreshKey` 重取隐藏选中行）、`test/registry-view-port.test.ts`（适配器契约、错误映射与进行中 abort）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[RegistryView 参考](./control.md#registryview)、[ReadTokenPort 参考](./control.md#readtokenport)、[control README](../control/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentListViewProps

### 1. 一句话职责

`AgentListViewProps` 是懒加载列表 chunk 的纯数据 props 契约：它把快照、当前选中 agent、选中回调与译者座位交给列表视图，回答“列表组件从主壳拿到什么”，不携带 client / service 对象，也不负责读写或查询求值。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts` 的窄子入口契约；不进入 `src/dsh/client/index.ts` 或 `src/index.ts`，也不在客户端主壳重导出。
- **类型来源**：`ControlSnapshot` 与 `ChunkTranslator` 只经 type-only 引用；DTO 定义仍归 `src/control/index.ts` 与 `src/client/locales/index.ts`。
- **实现与消费**：chunk 侧 `src/client/chunks/list/index.tsx` 的 `AgentListView` 消费该契约（入口薄容器 + `use-agent-list.ts` + `list-view.tsx`），挂载器 `src/client/features/editor-parts.tsx` 的 `LazyAgentListView` 与 `src/client/ui-react/editor-mount.tsx` 传递 props。

### 3. 行为契约

- 字段固定为 `t`（chunk 译者座位，必填）、`snapshot`（`ControlSnapshot`）、`selected`（当前选中的 agent 名或 `null`）与 `onSelect`（回传选中的 agent 名，`null` 表示清空）。
- 传输方向单向：主壳 / 挂载器只下传纯数据与回调，列表 chunk 不反向调用 client，也不从外部取服务。
- `t` 是独立 chunk 的显式译者座位：全局译者运行时只在主 bundle 生效，列表 chunk 由挂载器取当前 `t` 后经本契约传入。

### 4. 不变量与状态 / 生命周期

- 契约是纯数据结构；列表的搜索 / 筛选 / 排序 / 视图模式状态属于 chunk 内部 hook，不在本接口上暴露或持久化。
- `selected` 可随外部切换变化；`onSelect` 是回调而非受控 store。
- 懒加载挂载器的重试会重跑 loader 并重新传入同一形状的 props。

### 5. 错误与失败语义

- 本契约不定义错误字段：加载失败与重试由挂载器 / 列表 chunk 的加载状态机处理；回调返回 void，不向上抛协议错误。
- 缺省或坏形态的 props 属于编程错误，契约不提供静默兜底。

### 6. 扩展点

- 扩展 props 时只做加性字段，并同步 `src/dsh/client/chunk-contracts.ts`、`src/client/chunks/list/index.tsx`、挂载器与测试夹具；把新业务状态放进 hook，不把 client / service 塞进契约。
- 列表需要新的读面或写面时，仍由主壳经 DOM 外的既有 control 接缝提供，不通过本契约直传宿主实现。

### 7. 示例或测试指针

- 调用方：`src/client/features/editor-parts.tsx`、`src/client/chunks/list/index.tsx`；契约测试：`test/chunk-primitives.test.tsx`、`test/chunk-i18n.test.ts`、`test/agent-list-view.test.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 面板 chunk](../learn/host-and-panel.md#面板-chunk)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [dsh README](../dsh/README.md)、[client README](../client/README.md)、[src/dsh/AGENTS.md](../../src/dsh/AGENTS.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)

## PromptLineageHandler

### 1. 一句话职责

`PromptLineageHandler` 是 registry chunk 向主壳发起提示词继承投影读取的纯回调座位：接收可选 `AbortSignal`，返回服务端 `PromptLineageView`；它不持有 client、不从快照重建继承事实。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts`；类型只从该窄子入口导出，不进入 `src/dsh/client/index.ts` 或 `src/index.ts`。
- **类型来源**：`PromptLineageView` 由 `src/control/index.ts` type-only 引用，不在 `chunk-contracts` 重导出或复制。
- **接线**：`RegistryViewProps.onPromptLineage`；主壳 `src/client/features/page.tsx` 经 `src/client/ui-core/prompt-lineage-request.ts` 的 `promptLineageHandlerOf` 把当前 `cwd` 与调用 `signal` 绑定到 `ControlClient` 的可选 `PromptLineagePort`，再经 `src/client/features/views.tsx` 与 `src/client/ui-react/registry-mount.tsx` 下传到 registry chunk 的两个页。

### 3. 行为契约

- 调用方（系统提示词页与模型关联 chunk）不传查询串；`cwd` 由主壳绑定，切换工作空间换 handler 身份。
- 每次引擎读取都可中止、丢弃迟到回答、失败重试，并在页面 `refreshKey` 推进或回读失败重试时重取；系统提示词页卡片与模型详情提示词 / 新增校验 / 重映射候选只消费该投影，显示词、草稿与写状态留在客户端。
- handler 缺席表示继承投影读面未接线：提示词页如实显示未接线说明，模型详情的提示词 / 新增校验 / 重映射候选 fail-closed 或说明，不回落 `ControlSnapshot` 推导。

### 4. 不变量与状态 / 生命周期

- 纯回调、无内部状态；handler 身份随 `client` 与当前 `cwd` 变化，请求生命周期（取消、旧响应丢弃、重试、写后刷新）收在 chunk 私有 `use-prompt-lineage.ts`。

### 5. 错误与失败语义

- 失败由 handler 返回的 Promise reject 表达（`ControlClientError` / 网络错误）；abort 为 `AbortError`，chunk 不把它渲染成错误态；错误态提供重试并保留本地草稿 / 写状态。

### 6. 扩展点

- 新增继承投影读取能力先扩 `PromptLineagePort`、适配器与端口契约测试，再同步本 handler 形状与页面接线；不要在 chunk 内直接构造 HTTP 请求或在客户端从 `snapshot.registryLayers` 重算继承规则。

### 7. 示例或测试指针

- 测试：`test/prompt-lineage-request.test.ts`（handler 绑定 `cwd` / `signal`、缺省能力返回 `undefined`、页面 / 挂载器透传）、`test/registry-prompts-view.test.tsx`（提示词页中止、迟到回答、失败重试、写后回读刷新）、`test/registry-model-view.test.tsx`（项目 → 合并回退读投影可用性、详情提示词来自继承投影）。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[PromptLineageView 参考](./control.md#promptlineageview)、[PromptLineagePort 参考](./control.md#promptlineageport)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentListHandler

### 1. 一句话职责

`AgentListHandler` 是 registry chunk 向主壳发起 agent 集合读取的纯回调座位：接收可选 `AbortSignal`，返回服务端 `AgentCollectionPayload`；它不持有 client、不从快照推导预览名单。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts`；类型只从该窄子入口导出，不进入 `src/dsh/client/index.ts` 或 `src/index.ts`。
- **类型来源**：`AgentCollectionPayload` 由 `src/control/index.ts` type-only 引用，不在 `chunk-contracts` 重导出或复制。
- **接线**：`RegistryViewProps.onAgentList`；主壳 `src/client/features/page.tsx` 经 `src/client/ui-core/agent-list-request.ts` 的 `agentListHandlerOf` 把当前 `cwd` 与调用 `signal` 绑定到 `ControlClient` 的可选 `AgentReadPort`，再经 `src/client/features/views.tsx`（仅 prompts 切片）与 `src/client/ui-react/registry-mount.tsx` 下传到系统提示词页。

### 3. 行为契约

- 调用方不传查询串；`cwd` 由主壳绑定，切换工作空间换 handler 身份，旧请求被中止、迟到回答被丢弃。
- 系统提示词页经 chunk 私有 `use-preview-agent-list.ts` 读取 `/agents`：loading / ready / error（可重试）/ 未接线如实呈现；名单就绪后才校正选择（保持有效选择，否则选排序第一项，不自动发预览请求），选中项被移除时中止在途预览并重置选择。
- handler 缺席表示名单读面未接线：预览面板显示未接线说明并禁用请求按钮，不从 `ControlSnapshot` 推导名单，也不把失败或未接线伪装成空列表。

### 4. 不变量与状态 / 生命周期

- 纯回调、无内部状态；请求生命周期（取消、迟到回答丢弃、重试、刷新）收在 chunk 私有 `use-preview-agent-list.ts`；handler 身份随 `client` 与当前 `cwd` 变化。

### 5. 错误与失败语义

- 失败由 handler 返回的 Promise reject 表达（`ControlClientError` / 网络错误）；abort 为 `AbortError`，chunk 不把它渲染成错误态；错误态提供重试并保留当前选择等本地状态。

### 6. 扩展点

- 新增集合读取能力先扩 `AgentReadPort`、适配器与端口契约测试，再同步本 handler 形状与页面接线；不要在 chunk 内直接构造 HTTP 请求或从 `snapshot.agents` 推导名单。

### 7. 示例或测试指针

- 测试：`test/agent-list-request.test.ts`（handler 绑定 `cwd` / `signal`、缺省能力返回 `undefined`、页面 / 挂载器透传、契约无 `snapshot` 属性）、`test/registry-prompts-view.test.tsx`（预览名单加载 / 失败重试 / 未接线 / 选择校正 / 中止旧请求）、`test/agent-read-port.test.ts` 与 `test/registry-prompts-page.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[AgentCollectionPayload 参考](./control.md#agentcollectionpayload)、[AgentReadPort 参考](./control.md#agentreadport)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## GroupAvailabilityHandler

### 1. 一句话职责

`GroupAvailabilityHandler` 是 registry chunk 向主壳提交整组可用性写的纯回调座位（#269）：接收 `GroupAvailabilityRequest`（只含 `group` + `action`）与可选 `AbortSignal`，返回服务端 `GroupAvailabilityWriteReport`；它不持有 client、不枚举成员、不拼 `edits[]`。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/chunk-contracts.ts`；类型只从该窄子入口导出，不进入 `src/dsh/client/index.ts` 或 `src/index.ts`。
- **类型来源**：`GroupAvailabilityRequest` / `GroupAvailabilityWriteReport` 由 `src/control/index.ts` type-only 引用，不在 `chunk-contracts` 重导出或复制。
- **接线**：`RegistryViewProps.onGroupAvailability`；主壳 `src/client/features/page.tsx` 经 `src/client/ui-core/group-availability-request.ts` 的 `groupAvailabilityHandlerOf` 把当前 `cwd` 与调用 `signal` 绑定到 `ControlClient` 的可选 `GroupAvailabilityPort`，只经 models slice、`views.tsx` 与 `registry-mount.tsx` 下传到模型关联页。

### 3. 行为契约

- 调用方只提交 `group + action`（动作由服务端 `RegistryView` 组事实 `group.available` 推导：`true → close`，否则 `open`）；不枚举成员、不拼 `edits[]`、不按空间过滤、不做客户端只读判定。
- 成功 / 幂等未变 resolve 报告：chunk 在现有写反馈区显示写入摘要、结构化 `skipped`（成员名 + 原因）与 `unchanged`（已是目标状态（无写入））；计划拒绝与写阶段失败在现有错误样式里列出服务端逐条诊断。
- 成功（含 `unchanged`）后 chunk 异步发一次条件回读（带缓存 etag）；拒绝 / 失败不触发回读；回读不阻塞反馈。
- handler 缺席表示整组写面未接线：整组按钮禁用并显示未接入说明，布局保持。

### 4. 不变量与状态 / 生命周期

- 纯回调、无内部状态；写与回读的生命周期（中止、迟到丢弃、卸载取消）收在 `useModelRegistryView` 与 `useRegistryProjection`；handler 身份随 `client` 与当前 `cwd` 变化。

### 5. 错误与失败语义

- 计划拒绝 / 写阶段失败由 Promise reject 表达为 `ControlClientError`（带 `rejections` 或 `report`）；abort 为 `AbortError`，chunk 不渲染成错误态。

### 6. 扩展点

- 新增整组写能力先扩 `GroupAvailabilityPort`、三适配器与端口契约测试，再同步本 handler 形状、页面接线与 chunk 写反馈；不要在客户端枚举成员或直接构造 HTTP 请求。

### 7. 示例或测试指针

- 测试：`test/group-availability-request.test.ts`（handler 绑定 `cwd` / `signal`、缺省能力返回 `undefined`、页面 / 挂载器透传）、`test/registry-group-availability.test.tsx`（整组开关动作推导、写反馈、条件回读与不重试）、`test/group-availability-port.test.ts` 与 `test/control-group-availability.test.ts`。

### 8. 相关链接

- 概念：[模型与别名 · 模型条目](../learn/models.md#模型条目)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[GroupAvailabilityPort 参考](./control.md#groupavailabilityport)、[GroupAvailabilityWriteReport 参考](./control.md#groupavailabilitywritereport)、[RegistryViewProps 参考](./dsh.md#registryviewprops)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)
