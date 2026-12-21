# 网络层适配器专题调研：RPC/REST 双面、读写纪律与渐进式健壮性

日期：2026-12-21。状态：**调研稿（冻结快照）**。本稿是专题调研，不代替架构决策；涉及本仓双面的已定决策仍以 [ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0014](../adr/0014-read-face-invalidation-token.md) 为准，本稿引用它们时只作现状与原因说明。

事实来源：
- 宿主源码：`.vendor/deepseek-harness`（pin `22a53e17f6`，DSH `0.3.0-rc.4`）；下文 `V/` 代表 `.vendor/deepseek-harness/`。
- 本仓：`src/`、`test/`、`docs/adr/`、`docs/research/`、`GLOSSARY.md`；本仓研究记录只作决策与本仓现状依据。
- 协议规范：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.txt)（HTTP Semantics）、[RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.txt)（HTTP Caching）、[RFC 5789](https://www.rfc-editor.org/rfc/rfc5789.txt)（PATCH）、[RFC 6585](https://www.rfc-editor.org/rfc/rfc6585.txt)（429）、[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.txt)（Problem Details）、[JSON-RPC 2.0](https://www.jsonrpc.org/specification)、[Fielding 论文第 5 章](https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm)。
- 口径：**强制**＝源码/规范在构建期或运行期拒绝、抛错或必须满足；**惯例**＝源码不检查，现有实现遵循；**无先例/未找到**＝本轮在 DSH 源码中未发现对应机制；本仓状态单列「已实现 / 留位未做 / 缺口 / 推断」。

## 0. 结论速览

1. REST 与 RPC 的差别不在 JSON，而在语义归属：REST 把语义放在资源标识、方法、头、状态码与表示上（RFC 9110 §3.1、§3.2、§9、§15）；RPC 把语义放在过程名与参数上，传输只是承载之一。
2. DSH 有两条不同的 RPC：浏览器 Typert RPC 使用 Connection 自定义信封（`client-request` / `server-response` + `rpcId`），不是 JSON-RPC 2.0；真正的 JSON-RPC 2.0 在 SDK stdio 通道。本仓旧研究记录 `docs/research/2026-12-21-endpoint-seam-typert-rpc.md:11` 把所有承载概括为 JSON-RPC，本稿按源码更正见 §1.1。
3. Typert RPC 协议层没有 read/write、safe、idempotent 元数据；读写纪律来自领域方法命名、末位 `AbortSignal`、访问控制、`expectedRevision` / `requestId` 等惯例与领域规则（`V/packages/typert/protocol/src/types.ts:389-441`）。
4. DSH 的 REST API 以 `GET`/`HEAD` 读、`POST` 写为主；WebServer `resource` 强制只接 GET/HEAD，Connection exact Fetch 路由强制 owner-only 且方法不匹配不会自动 405（`V/packages/host/webserver/src/index.ts:817-831`、`V/packages/client/connection/src/rpc-host.ts:154-166`）。
5. 能力域提供 RPC 的硬门槛在宿主侧是包导出与 manifest、strict descriptor/codec、服务绑定、两段式 endpoint、参数精确匹配、访问控制与 Client contribution；提供 REST 的硬门槛是选对注册面、路径/方法约束、认证准入、请求体模式/上限与 handler 自己的状态映射（§3）。
6. 从“核心 Handler”到宿主适配器的封装链为：领域 Core → 宿主无关 Handler → 宿主连接器 factory（strict descriptor + 绑定 + 错误翻译）→ Registry / Loader / Gateway / Connection / WebServer；客户端为 ControlClient 端口 ← 内存 / HTTP / RPC 适配器 ← 选面连接器（§4）。
7. DSH 没有“把 Typert 方法自动暴露成 REST”的机制，RPC 与 REST 是两套独立注册面；本仓采用“同一 Handler 两个投影”的渐进式双面：RPC 主面、REST 薄包装，读面令牌跨面同值（§5.1）。
8. 渐进式支持 REST 会带来协议级健壮性新增项（安全/幂等语义、条件请求、304/412、状态码分类、缓存声明、内容协商、方法/Allow、限流），同时增加路由冲突、权限旁路、错误体不统一、重试安全与测试面翻倍等成本；本仓当前只落地了其中一部分，其余见 §5.2 与 §6。

## 1. RPC 与 REST 作为 C/S 交互协议的区别

### 1.1 先澄清 DSH 里的两条 RPC

- **浏览器 Typert RPC（Gateway + Connection）**：自定义 JSON 信封。请求固定为 `type: 'client-request'`、`rpcId`、`method`、`payload`；响应为 `type: 'server-response'`、`rpcId`、`result`（`V/packages/client/connection/src/rpc.ts:79-95`），运行期按 zod 校验这些字段（`V/packages/client/connection/src/rpc-schema.ts:35-47`）。HTTP 形态是 `POST /api/<namespace>/<method>`，`content-type: application/json`；结果由 `{ ok, value | error }` 区分成功与失败，业务失败也是 HTTP 200（`V/packages/client/connection/src/rpc-host.ts:274-315`、`V/packages/client/connection/src/client/rpc.ts:55-66`）。流式方法走 WebSocket `/api/remote.mux`（`V/packages/api/gateway/src/index.ts:262-301`）。
- **SDK JSON-RPC 2.0（stdio）**：newline-delimited，带 `jsonrpc: '2.0'` 与 JSON-RPC 保留错误码（`V/packages/sdk/protocol/src/transport.ts:1-6,126-130,207-264`）。它不走浏览器 `/api`。
- 因此：**分析 Typert RPC 时，不能套用 JSON-RPC 2.0 的字段、通知或批量规则**；应把浏览器 RPC 理解为“过程调用 + 相关 id + 统一错误结果的 RPC 风格协议”，只有 SDK stdio 通道才是 JSON-RPC 2.0。

### 1.2 核心区别表

| 维度 | REST / HTTP 语义 | Typert RPC（浏览器）与 JSON-RPC 2.0 参照 | 依据 |
| --- | --- | --- | --- |
| 面向对象 | 资源（URI 标识），通过表示操作资源；统一接口 | 过程：`<namespace>/<method>` + 结构化参数；资源不进入协议原语 | RFC 9110 §3.1、§3.2；Fielding §5.1.5、§5.2.1.1；`V/packages/typert/protocol/src/types.ts:389-441` |
| 表示层与承载 | HTTP 方法、头、媒体类型、状态码共同表达语义；HTTP 是应用层协议 | 规范上传输无关；DSH 浏览器一元调用走 HTTP POST，流走 WebSocket，固定 JSON（可带 multipart 二进制附件） | RFC 9110 §9、§15；JSON-RPC 2.0 §1、§4；`V/packages/client/connection/src/rpc-host.ts:237-282` |
| 安全方法 | GET/HEAD/OPTIONS/TRACE 为 safe；客户端不应要求状态改变 | 无 safe 概念；DSH 所有一元方法都用 POST，包括读方法 | RFC 9110 §9.2.1；`V/packages/client/connection/src/rpc-host.ts:243-247` |
| 幂等性 | PUT/DELETE 及安全方法幂等；POST 非幂等；PATCH 非 safe 非幂等，建议 If-Match | 协议无幂等标记；DSH 领域自建 `expectedRevision`（CAS）或 `requestId`（幂等重放）；一元调用不自动重试 | RFC 9110 §9.2.2；RFC 5789 §2；`V/packages/api/settings-controller/src/index.ts:115-125`；`V/packages/api/session-controller/src/commands.ts:417-439` |
| 状态语义 | 201/204/304、400/401/403/404/405/409/412/415/422/429 等是协议级结果分类 | 业务结果放响应体 `{ok:false, error:{code,message,details}}`，HTTP 多为 200；传输错误才用 4xx/5xx；DSH 的 Gateway 错误折叠为 `gateway/internal` | RFC 9110 §15；JSON-RPC 2.0 §5、§5.1；`V/packages/api/gateway/src/index.ts:1493-1506` |
| 条件请求 | If-Match / If-None-Match / 304 / 412；有严格求值顺序 | 无定义；DSH 的 `expectedRevision` 是 body 内 CAS，不是 HTTP 前置条件 | RFC 9110 §13.1.2、§13.2.2；RFC 9111 §4.3；`V/packages/api/settings-controller/src/index.ts:115-161` |
| 内容协商 | Accept / Accept-Language / Accept-Encoding / Vary / 406 | 不定义；DSH RPC 固定 JSON 或 multipart，请求只收 `application/json`；未见通用 Accept 协商/406 | RFC 9110 §12.1、§15.5.7、§15.5.16；`V/packages/client/connection/src/rpc-host.ts:249-252` |
| 缓存 | 缓存是 HTTP 架构约束；Cache-Control / ETag / Vary / private / no-store 由响应声明 | 不定义；DSH RPC 响应无统一缓存头，读缓存主要是客户端投影/镜像或流 | Fielding §5.1.4；RFC 9111 §1、§4.2、§4.3；`V/packages/client/connection/src/rpc-host.ts:309-326` |
| 流与取消 | Range / 206；取消依赖连接关闭或扩展 | JSON-RPC 无流/取消；DSH 流走 WebSocket 帧（open/item/end/cancel/error），取消 = 末位 `AbortSignal`，断连由桥触发 abort | RFC 9110 §14、§15.3.7；`V/packages/api/gateway/src/stream-protocol.ts:235-258`；`V/packages/api/gateway/src/index.ts:814-830` |
| 批处理 | HTTP/1.1 pipelining 属传输层；现代 REST 通常无批量语义 | JSON-RPC 2.0 定义 batch 与 notification；DSH 浏览器通道无 batch/notification（`rpcId` 必带），SDK 传输也未实现数组 batch | RFC 9110 §9.3.1；JSON-RPC 2.0 §4.1、§6；`V/packages/client/connection/src/rpc.ts:79-95` |
| 发现与版本化 | URI、OPTIONS、媒体类型参数、链接、OpenAPI 等 | JSON-RPC 只有版本字段与保留方法名；DSH 靠构建期生成 `./typert` / `./remote` 产物与 registry 反射，不在线发现 | JSON-RPC 2.0 §3、§8；`V/packages/typert/protocol/src/index.ts:220-224`；`V/packages/api/remotes/src/client/index.ts:160-190` |

### 1.3 规范要点

- REST 的语义中心是资源与表示：RFC 9110 §3.1 定义资源，§3.2 说明表示是资源状态的可传输形式，§12.1 规定内容协商；Fielding §5.1.5 给出统一接口约束。
- 方法语义决定客户端能否自动重试：RFC 9110 §9.2.1（safe）、§9.2.2（idempotent，并明确 POST 非幂等、客户端不应自动重试非幂等方法）；PUT 可创建或替换（§9.3.4），POST 用于处理/创建/追加（§9.3.3），PATCH 建议强 ETag + If-Match（RFC 5789 §2）。
- 条件请求与缓存的健壮性靠协议组合：RFC 9110 §13.1.2（If-None-Match 弱比较，命中可 304）、§13.2.2（If-Match 等前置条件的求值顺序）、RFC 9111 §4.2（freshness）、§4.3（revalidation）、§5.2.2（Cache-Control 指令）。
- JSON-RPC 2.0 定义的是数据结构与错误对象（§4 请求、§4.1 通知、§5 响应、§5.1 错误码、§6 批量、§8 保留名），不规定 HTTP 状态码、缓存、内容协商与取消。

### 1.4 DSH 的实际形态

- DSH 的浏览器 RPC 不是 JSON-RPC 2.0，而是 Connection 自定义信封；但 JSON-RPC 2.0 的核心风格（过程名、参数、相关 id、错误对象）仍可用于对照。
- DSH 的 REST 面不是一套统一框架生成的 API：WebServer `resource` 路由强制 GET/HEAD；`handler` 路由把响应生命周期完全交给 handler；Connection exact Fetch 路由限制在 `/api` 下且强制 owner-only；错误形状在 RPC 与各 REST 路由之间并不统一（§2.2）。
- 因此“RPC vs REST”的讨论要分两层：协议规范层（理想的 HTTP 语义/REST 约束）与 DSH 现状层（两套注册面、惯例与强制并存）。本稿后续两节都按这两层写。

## 2. 读面与写面的纪律

### 2.1 Typert RPC 侧

**协议层无读写标记。** `InvocationDescriptor` 只记录 `id`、`service`、`namespace`、`method`、`implementation`、`mode`、`invocation`、`scope`、`parameters`、`uplink`、`cancellation`、`result`、`description`、`sourceLocation`（`V/packages/typert/protocol/src/types.ts:389-441`），没有 `readOnly`、`safe`、`idempotent` 或 HTTP 方法字段。以下纪律来自领域实现、访问控制与代码惯例：

| 纪律 | DSH 先例 | 源码行为 | 性质 |
| --- | --- | --- | --- |
| 读方法接受取消 | `session.list/search/page/events/state`、`workspaceFiles.read/readBytes/stat/list/search`、`settings.openSettingsDocument` 等 | 末位参数 `signal: AbortSignal` 被描述符记为 `cancellation: { parameter: 'signal' }`；Gateway 在调用时追加；方法内 `throwIfAborted()` 或透传 | 描述符规则强制；方法是否观察是惯例 |
| 非 owner 列表逐项过滤 | `session.list/search` 用 `ctx.remoteAccess.allows({kind:'session', id})` 过滤；`session.control` 逐帧过滤 | 这是方法主体显式调用；Gateway 不会自动过滤列表结果，但方法入口对非 owner 走 `decide()` | 入口决策强制；列表过滤惯例 |
| 只读能力域 | `workspace-files` 只暴露 read/readBytes/stat/list/search 与流式 `changes`，不提供 write/delete/move | 方法全部 `@Remote`；无写方法 | 领域惯例（协议不限制） |
| 写前校验 | `settings.update/replace/mutate` 校验 `ns` 等参数，失败抛 `gateway/bad-request`；`session.prompt` 校验空白内容与时区 | 校验失败抛 `RemoteError`，Gateway 原样编码 code/message/details | 强制（Gateway codec / 参数校验 + 领域校验） |
| 乐观并发 | `settings` 的 `expectedRevision`；`team.update` 的 `expectedRevision` | `undefined` 表示无条件写；不匹配在领域内失败（`settings/conflict`、`TEAM_TASK_STALE_REVISION`） | 领域惯例/规则，需调用方传 |
| 写入幂等 | `session.prompt` 的 `requestId`，重复返回 `{accepted:true}`；`commands` 从会话日志重放 `source.rpcId` | 先查已有请求；属领域幂等，不是通用机制 | 领域规则 |
| 写后回传新视图 | `settings.update/replace/mutate` 成功后重新 `describe({redactSecrets:true})` 返回新视图 | 客户端可直接折入缓存；没有自动失效令牌；读结果逐字段脱敏 | 领域惯例 + 保密强制 |
| 取消传播 | `settings.openSettingsDocument`、`fileUploads.upload`、`workspaceFiles.*`、`session.prompt` | 取消是调用契约；方法在等待前后检查 `signal`；`settings.openSettingsDocument` 抛 `gateway/cancelled` | 描述符只认末位 `signal` 是强制；深度传播是惯例 |

**访问控制只对非 owner 生效。** Gateway 在参数校验后、lookup/Context 解析前检查 `peer.principal`：非 owner 必须解析资源并调用 `ctx.remoteAccess.decide({principal, action: '<namespace>/<method>', resources, args})`，拒绝抛 `remote-access/denied`（`V/packages/api/gateway/src/index.ts:770-803`）；owner 跳过资源解析与决策。无 policy 默认拒绝（`remote-access/denied` 的 `no-allow`）。本地 GUI 的 Token 登录 Peer 直接是 `{kind:'owner'}`（`V/packages/host/authentication-token/src/login-peers.ts:187`）。liveshare 的 `share-viewer` 是现有非 owner policy 注册点，并用穷举端点分类表防止新增端点悄悄放大权限（`V/packages/experimental/liveshare/src/endpoint-classification.ts:1-16,39-165`）。

### 2.2 DSH 的 REST 端点纪律

DSH 的 REST 路由分布在三层，读写纪律因此不同：
1. **WebServer `resource` 路由（只读）**：只接收 GET/HEAD，其他方法 405 + `Allow: GET, HEAD`（`V/packages/host/webserver/src/index.ts:817-831`）。
2. **WebServer `handler` 路由（读写均可）**：handler 自己负责方法检查、状态码、头和 body（`V/packages/host/webserver/src/index.ts:116-125`）。
3. **Connection exact Fetch 路由**：挂在 `/api` 下，方法只允许 GET/HEAD/POST，body 模式声明 buffered/streaming；重复 path 抛错；exact 路由只允许 owner，非 owner 直接 403（`V/packages/client/connection/src/rpc-host.ts:154-187`）。

真实先例与读写分工：
- `/api/file`：GET/HEAD；无 `v` 时 302 到版本化 URL（`Cache-Control: private, no-store`）；带 `v` 时 immutable 长缓存 + nosniff + CSP sandbox（`V/packages/api/session-controller/src/media-references.ts:17-83`）。
- `/api/session.export`、`/api/session.markdown`：GET/HEAD；返回 zip 或 markdown；HEAD 去 body；无显式 cache-control（`V/packages/session-query/session-log-export/src/index.ts:89-115,132-160`）。
- `/api/session/uploadFileBinary`：POST streaming；非 POST 由 handler 405；content-type 必须 `application/octet-stream` 否则 415；成功/失败都 200 JSON `{ok,value|error}`；`cache-control: no-store`（`V/packages/client/file-upload/src/http-route.ts:23-71`）。
- `/api/present.open`、`present.host`、`changes.*`：GET 读元数据，POST 执行打开/显示；POST 成功 204；错误可用纯文本；`cache-control: no-store`（`V/packages/client/ui-deliverables/src/present-open.ts:20-184`）。
- 静态资源：`/plugins` 资源、前端静态文件使用强/弱 ETag 与 304；`/api/file` 改用版本化 URL（`V/packages/host/frontend-static/src/index.ts:77-143`、`V/packages/client/modules/src/index.ts:1264-1327`）。
- 认证与权限是两条独立通道：WebServer 路由默认 `auth: 'required'`；Connection 通过 `webserver/authorize` 做 Host/Origin/Sec-Fetch-Site 信任检查与凭证校验；exact Fetch 路由再强制 owner-only（`V/packages/host/webserver/src/index.ts:635-640,780-793`、`V/packages/client/connection/src/api-request-trust.ts:121-151`）。来源检查防 DNS rebinding/CSRF，不是认证本身。

**强制 vs 惯例：**
| 纪律 | 性质 | 依据 |
| --- | --- | --- |
| resource 只接 GET/HEAD，否则 405 + Allow | 强制 | `V/packages/host/webserver/src/index.ts:817-831` |
| 路由 path/方法/body 模式校验、重复注册抛错 | 强制 | `V/packages/host/webserver/src/index.ts:520-558`；`V/packages/client/connection/src/rpc-host.ts:170-187,334-345` |
| Connection exact 路由 owner-only；未匹配 404；方法不匹配不会自动 405 | 强制/源码行为 | `V/packages/client/connection/src/rpc-host.ts:151-166` |
| 业务错误统一 JSON envelope、进行内容协商/406、发送 Vary、使用 Idempotency-Key/If-Match | 无通用先例 | 各路由自写；见 §5.2 |
| REST 读写方法与状态码映射（GET 读、POST 写、409/412/415 等） | 惯例，按路由手写 | `V/packages/host/open-in-app/src/index.ts:170-299`；`V/packages/client/ui-deliverables/src/present-open.ts:75-184` |

### 2.3 本仓双面的读写纪律（已实现）

- **共享 handler**：`applyUiHost` 只创建一份 `createControlHandler`，同时交给 `installHostEndpoint`（RPC）与 REST `dispatchControlRequest`（`src/dsh/host/ui-host.ts:76-83,118-129`）；域规则只有 control core 一份。
- **REST 九条 exact 路由**：GET `/state`、GET `/registry-view` 是显式只读集合（免 marker/content-type/body）；其余七条 POST 写面/命令面必须带 `x-dsh-agent-atelier: 1` 与 JSON content-type，受共享 body 上限约束（`src/dsh/host/wire.ts:122-135,199-212`）。
  - 特例：`POST /prompt-preview` 语义上是读式路由（返回预览），但走 POST、需要 marker 与 JSON body、不进读令牌/ETag 投影，并且会实际运行 assembly waterfall、可能有副作用（`src/dsh/host/wire.ts:252-267`、`src/control/endpoint.ts:233-244`、ADR-0009）。这是当前读写分类的不对称点。
  - 只读查询串严格校验：`registry-view` 只认固定键且不可重复，`space`/`kind` 必填枚举，`onlyIssues` 只接受小写布尔，`text` ≤ 1024；`state` 只认 `cwd` 且最多一次（`src/dsh/host/wire.ts:422-494`）。
- **软 `cwd` 边界**：缺失、空串、非绝对路径、过长或含 NUL 都降为用户全局 `null`；非字符串才 400（`src/control/endpoint.ts:124-134`）。`agentName` 则拒绝空串、`.`、`..`、分隔符、NUL、超长（`src/dsh/host/wire.ts:503-517`）。
- **读面失效令牌**：handler 内有局部单调 `revision`，`tokenOf(parts)` 生成 `W/` 前缀的弱 ETag 风格字符串（`revision` + `encodeURIComponent(JSON.stringify(parts))`），不读取内容、不做内容哈希（`src/control/endpoint.ts:137-155`）。`state` 的读键是 `('state', normalizedScope)`；`registryView` 的读键是操作名 + scope + space/kind/text/onlyIssues/sort/direction（`src/control/endpoint.ts:158-185`）。成功写（报告至少一条成功结果）与 `invalidate` 推进 revision；plan 拒绝与失败写不推进（`src/control/endpoint.ts:152-155,208-231`，回归见 `test/endpoint-seam.test.ts:181-219`）。
- **跨面同值及 304**：在共享 handler 的宿主装配下，REST 与 RPC 得到同一 token 字符串；REST 把它放 `etag` 响应头并按 `If-None-Match` 弱比较（忽略 `W/`、支持 `*`）命中返回无 body 的 304；RPC 不处理条件请求，token 随读结果 `EndpointRead.token` 透传（`src/dsh/host/wire.ts:269-287`、`src/control/rpc-client.ts:169-189`）。前提是两面确实共用同一个 handler；`wire.ts` 在直接调用且省略 `handler` 时会按 core 另建一个（`src/dsh/host/wire.ts:170-181`），这会破坏同值前提。
- **写面形状**：handler 的 `plan` 拒绝与 `WriteReport` 保持数据形状；REST 映射为 400 `edit-rejected` + `rejections`，或按报告状态映射 404/409/500 并保留 report；RPC 边界只把硬失败翻译为 `RemoteError`（`src/dsh/host/endpoint.ts:298-329,450-468`、`src/control/client-errors.ts:69-96`）。写面不设条件请求或失效令牌。
- **RPC 侧**：九条 strict host descriptor（末位 `cancellation: {parameter:'signal'}`），host service 绑定 `typertRemote = {service, serviceKey:'agentControlEndpoint', namespace:'agent-atelier'}`；客户端手写 strict contribution 与宿主 descriptor 在测试中逐字段对齐（`src/dsh/host/endpoint.ts:338-410,479-489`、`src/dsh/client/endpoint-remote.ts:20-79`、`test/control-rpc-surface.test.ts:215-232`）。

## 3. 一个能力域提供读/写 API 的硬性条件

### 3.1 宿主 Typert RPC 侧（DSH）

按失败发生时机分组：

| 条件 | 具体要求 | 不满足时 | 性质 |
| --- | --- | --- | --- |
| 1. 包面/构建产物 | 业务包导出 `./typert`（Host Loader）与有 Remote 方法时的 `./remote`（Host-for-Client）；generator 校验导出路径、文件列表与 manifest 形状；没有 Remote 方法却发布 `./remote` 会报错 | 构建期 `TypertAnalysisError`；Loader 激活期 manifest 校验失败；树外单包用不了 DSH 式 generator 时需手写 manifest / 放到 `packages/` 结构内 | 强制（构建/Loader） |
| 2. 服务绑定 | 服务类继承 `TypertRemoteService`（或 `bindTypertRemote`），构造绑定 serviceKey/namespace；实例上有 `typertRemote`；`service`、`serviceKey`、`namespace` 与描述符一致；方法是 public 非静态实例方法，参数不允许解构/默认值/rest/泛型 | Gateway 抛 `gateway/binding-invalid` / `gateway/service-unavailable` / `gateway/method-unavailable` / `gateway/signature-invalid` | 强制 |
| 3. endpoint 形状与唯一性 | endpoint 恰好两段 `<namespace>/<method>`，每段字符集 `[A-Za-z0-9_$.-]+`；namespace/method 不与保留端点冲突；endpoint、invocation id、package+face、Remote 包名在各自 registry 唯一 | 注册表拒绝/抛错；Gateway 不认领多段或无名 endpoint | 强制 |
| 4. 参数与 codec | 方法参数名即 wire 字段名；`args` 字段集合与描述符完全一致；仅 strict descriptor 显式 `acceptsUndefined: true` 的 JSON 参数可省略；每个 JSON 参数过 strict codec；结果经可选 `encode`/`decode` 或原值返回 | 多/少字段 `gateway/arguments-invalid`；codec 解析失败 `gateway/input-invalid`；strict 描述符出现过后禁止降级到 SRC | 强制 |
| 5. 取消 | 末位参数必须是 `signal: AbortSignal`，描述符记录 `cancellation` 且不进 wire args；方法负责观察信号 | 描述符不识别该参数；未观察信号则只是惯例缺口 | 描述符强制；观察惯例 |
| 6. 流 | `@Remote({mode:'stream'})` 返回 Iterable/AsyncIterable/RemoteStream；流走 WebSocket mux；uplink 有 1 MiB outbox / 256 KiB inbox 级限制 | 一元调用流方法抛 `gateway/signature-invalid`；越限/end 后发送失败 | 强制 |
| 7. 权限 | Gateway 对非 owner 强制 `remoteAccess.decide`；资源读者必须覆盖方法触达的每个资源；列表逐项 `allows()` 过滤；owner 绕过 | 无 policy 或无资源读者时拒绝（`resource-invalid` / `no-allow`）；资源漏报会放大非 owner 权限 | 强制（入口）；列表过滤惯例 |
| 8. Client 装配 | 生成或手写 `TypertRemoteContribution`，经 `ctx.remote.$mount` 挂载；Client 输入必须 strict codec；namespace/method 不能撞已有服务；调用成功/失败都返回 `RemoteResult` 而非抛异常 | `$mount` 校验抛错；`$stream`/`$on` 还要求 `connection.interactions === 'answer'` | 强制（Client） |
| 9. 误差词汇 | 业务错误应使用 `RemoteError`（code 为 `RemoteErrorDetailsMap` 键，details 类型化）；未分类异常折为 `gateway/internal` | 客户端按 `code` 识别，不按 instanceof；错误语义丢失 | 结构强制/使用规范 |
| 10. 组合与挂载 | base bundle 挂 typert-registry/loader/gateway/remote-access；web-app 挂 connection；Gateway 在 connection+webServer 下注册 `/api/remote.mux` 与 `/api` 拦截 | 缺 combo 时 Gateway 不工作；`ctx.typert` 缺席时本仓不注册 RPC 但 REST 可用 | 强制（组合层）；本仓可降级 |

补充：`ctx.typert.register()` 手动注册仍受 registry 的 `validate()` / `validateInvocation()` 结构校验（`V/packages/typert/loader/src/index.ts:21-23`）。手写 wire schema 可以绕过 generator，但不能绕过运行期结构校验。generator 目前要求祖先目录同时有 `tsconfig.host.json` 与 `packages/`，并且只登记 `<root>/packages` 下的包（`V/packages/typert/generator/src/workspace.ts:180-195`、`V/packages/typert/generator/src/analyzer.ts:531-544`）；树外单包（如本仓）只能手写 strict manifest 或借助 `ctx.typert.register`，且 Loader 包名判定按缓存永不过期，新增 `./typert` 导出通常需重启 Host（`V/packages/typert/loader/src/index.ts:18-20,346-374`）。

### 3.2 HTTP/REST 侧（DSH）

| 条件 | 具体要求 | 不满足时 | 性质 |
| --- | --- | --- | --- |
| 1. 注册面 | 静态资源/进程内读取用 `ctx.webServer.register({kind, path, resource, auth})`；浏览器 `/api` 数据路由用 `ctx.connection.fetch.register(...)`；传统 node handler 用 `handler` 路由 | 选错面则拿不到预期方法限制/认证/fence；重复注册抛错 | 强制 |
| 2. 路径 | WebServer path 必须是绝对 pathname、无尾斜杠；`exact`/`prefix` 有语义；Connection fetch path 必须位于 `/api` 下且每段符合 endpoint 字符集 | 注册时抛错 | 强制 |
| 3. 方法 | WebServer resource 只接 GET/HEAD（405+Allow）；Connection fetch 只支持 GET/HEAD/POST 且 methods 非空不重复；handler 路由自查方法 | 不匹配时可能 404（Connection）或由 handler 自行 405；不会自动补齐 | 强制声明 + 惯例 |
| 4. 认证与来源 | WebServer 路由默认 `auth: 'required'`（可 `anonymous`/`deny`）；Connection 做 Host/Origin/Sec-Fetch-Site 检查与认证；exact Fetch 路由再强制 owner-only | 拒绝返回 401/403/503 且 `Cache-Control: no-store`；非 owner 访问 exact 路由 403 | 强制 |
| 5. 请求体 | buffered body 默认上限 300 MiB（可配），超限 413 并关连接；streaming 无聚合上限，由 handler 自己限流；content-type/JSON/字段校验由 handler 做 | 超限 413；媒体类型错由 handler 返回 415；坏 JSON 400 | 强制（模式/上限）+ 惯例（内容校验） |
| 6. 响应与错误 | WebServer/Connection 不校验响应的 status/headers/body 结构；handler 全责；WebServer handler 抛异常统一折 400（若 headers 已发则 destroy） | 错误形状/状态码不一致；未捕获异常变 400 或断连 | 强制兜底 + 惯例 |
| 7. 生命周期 | 注册走 `ctx.effect` 或 disposer；卸载注销；后台工作随 `request.signal` / 插件 lifetime 取消 | 泄漏、悬挂请求、卸载后仍响应 | 强制机制；清理策略惯例 |

### 3.3 本仓 control 域提供双面 API 的附加条件

- **领域归位**：业务规则留在 `src/control/`（或注入的域端口），contract 只放类型/字面量；跨域只走公共入口（`src/control/core.ts:229-320`、`src/control/index.ts`、`scripts/checklist/matrix.mjs:120-129`）。
- **Handler 契约**：新增操作必须扩 `ControlHandler` 并实现 `createControlHandler`；handler 保持宿主无关（只依赖 core 公共面、contract 类型、`node:path`），`cwd` 软归一化，读面返回 `EndpointRead<Value>`，写面保留 `WriteReport`/拒绝数据，硬失败抛域错误（`src/control/endpoint.ts:74-115,137-246`）。
- **宿主连接器**：每个操作在 `src/dsh/host/endpoint.ts` 增加 strict descriptor（参数名/wire/codec/`acceptsUndefined`/`cancellation`/`mode`）与 service 方法；硬失败在边界翻译成 `RemoteError` 并扩错误详情类型；服务仍通过 `ctx.get('typert')` 可选读取，缺 `typert` 时 REST 照常工作（`src/dsh/host/endpoint.ts:332-519`）。
- **REST 面**：新增路由必须同步 `ROUTES`/`CONTROL_ROUTE_PATHS`、显式只读集合、`dispatchControlRequest` 的校验与状态映射、共享 limits；路由注册与宿主 `auth` 声明在 `ui-host`（`src/dsh/host/wire.ts:88-135,192-242`、`src/dsh/host/ui-host.ts:84-93`）。
- **客户端**：手写 contribution 必须与宿主 descriptor 对齐（方法顺序/参数名/可选标记/cancellation/namespace/service），`$mount` 失败即 fail-closed；可选能力用交叉类型端口（`ReadTokenPort` / `RegistryViewPort` / `PreviewCapableControlClient`），不扩冻结的 `ControlClient` 成员表（`src/control/client.ts:38-49`、`src/control/read-token-port.ts:30-54`）。
- **依赖与守卫**：`src/control/` 禁 Cordis/宿主包（只准 `node:path`）；只有 `src/dsh/host/` 可运行期 import `@deepseek-ai/dsh-typert-protocol`（ADR-0004 #197 修订）；浏览器翼运行期只允许宿主平台模块白名单，RPC contribution 自身运行期零宿主包；最终以 `pnpm run check`（静态守卫 + tsc + vitest）为准（`scripts/checklist/matrix.mjs:20-56,81,127`、`package.json`）。
- **结果 codec 的运行期缺口**：当前 host 结果 codec 与 client 结果 codec 只有 `create()` 没有 `encode()`/`decode()`，而 Gateway 仅在可选方法存在时才编码/解码结果；所以这层「结果 strict」目前只是声明/测试手动解析，不是运行期输出校验（`src/dsh/host/endpoint.ts:111-113,175-246`、`src/dsh/client/endpoint-remote.ts:22-27,42-52`、`V/packages/api/gateway/src/index.ts:1100-1109`、`V/packages/api/gateway/src/client/index.ts:464-466`）。

## 4. 从核心 Handler 到宿主适配器：抽象层与封装原因

### 4.1 DSH 宿主侧抽象链

```text
业务 Service（Cordis Service，@Remote 方法）
  → typert-protocol：声明、描述符、codec、RemoteError、Peer/Principal、资源
  → typert-generator（构建期）：TS 类型 → lib/typert.host.* / lib/typert.remote-client.*
  → typert-loader → typert-registry（ctx.typert）：发现、manifest 校验、注册、唯一性
  → api-gateway Host（ctx.typertGateway）：描述符解析、strict 优先、参数校验、访问控制、lookup/context、调用、结果编码、流/事件 mux
      ├─ api-remote-access（ctx.remoteAccess）：非 owner 方法级/资源级决策与列表过滤
      ├─ connection（ctx.connection）：RPC channel、exact Fetch 路由、Peer、认证、信任 fence、/api 桥接
      │     └─ host-webserver（ctx.webServer）：监听、路由匹配、resource/handler/upgrade/fallback、压缩、断连取消
      └─ (connection + webServer) /api 拦截与 /api/remote.mux upgrade
```

客户端方向相反：`connection`（client）→ `ctx.remote`（gateway client）→ `api-remotes` 装配（显式选择并 `$mount` 贡献）→ 业务 UI。

| 层 | 职责 | 为什么封装 | 依据 |
| --- | --- | --- | --- |
| 业务 Service + `@Remote` | 实现能力；标记暴露方法；抛领域错误 | 业务只写能力，不写传输/线协议；同一方法可进程内、RPC、测试调用 | `V/packages/api/gateway/README.md:27-29`；`V/packages/typert/protocol/src/index.ts:282-317` |
| typert-protocol | 共享调用描述、codec 契约、错误类型、Peer/Principal/invocation、资源声明 | Host/Client/生成器共享一份定义，避免字段名/类型漂移；错误的 `code` 判别可跨 realm/副本 | `V/packages/typert/protocol/src/types.ts:325-441,527-617`；`V/packages/typert/protocol/src/remote-error.ts:12-50` |
| generator | 从 TypeScript 签名生成反射模型、strict codec、描述符与 Client 产物；拒绝无法安全表达的声明 | 把源码类型变成运行期边界校验；产物使 Client 不依赖 Host 源码 | `V/packages/typert/generator/README.md:5-16`；`V/packages/typert/generator/src/workspace.ts:116-175` |
| registry (`ctx.typert`) | 保存 local 调用、Remote 贡献、lookup/context 提供者、资源声明；按 Cordis fiber 自动注销；唯一性校验 | 把「代码里有什么」与「当前激活了什么」分开；支持热卸载/重载；防止两个服务争同一 endpoint | `V/packages/typert/registry/src/service.ts:124-139,200-217,568-588` |
| loader | 观察 Loader 条目，按包名解析 `./typert` 并注册 | 包只声明导出即可被发现，无需手写装配；把构建产物接到运行期 | `V/packages/typert/loader/src/index.ts:1-25,424-455` |
| api-gateway (Host) | 把 `(namespace, method, args)` 变成一次方法调用；描述符解析、strict 校验、权限、lookup/context、取消、结果编码、流/事件复用 | 唯一持有「什么 endpoint 存在」的调度者；把传输、身份、访问控制、业务解耦；防止直接反射绕过校验 | `V/packages/api/gateway/src/index.ts:401-411,748-866,1493-1506` |
| api-remote-access | 非 owner 方法级/资源级决策；`allows()` 供列表过滤；per-Peer 权限快照流 | 访问规则属于业务/部署，不应写死在 Gateway；owner 本地场景零开销 | `V/packages/api/remote-access/src/index.ts:1-8,120-166,199-257` |
| connection (Host) | 与传输无关的 RPC channel / exact Fetch 路由；Peer、认证、Host/Origin fence、`/api` 桥接、body 模式与上限、二进制附件 | 把 HTTP/WebSocket/worker/test 载体统一为一个接口；把认证与来源检查集中到唯一入口 | `V/packages/client/connection/src/index.ts:101-135`；`V/packages/client/connection/src/rpc-host.ts:1-27,138-168` |
| host-webserver | 监听、TLS、路由匹配、resource/handler/upgrade/fallback、默认 auth、压缩、断连时 abort、异常兜底 | 传输与业务路由分离；部署配置绑定地址/TLS/压缩 | `V/packages/host/webserver/src/index.ts:1-12,423-431,608-770` |
| connection (Client) + gateway (Client) | 浏览器/工作线程载体：HTTP POST 一元调用、WebSocket 多路流、`rpcId` 相关、重连 generation、`connection/reset`；`ctx.remote` 校验并挂载贡献、折叠 `RemoteResult`、`$stream`/`$on`/`$host` | 上层不知道底层是 HTTP 还是 worker postMessage；重连/代际/取消集中；消费者只面对类型化 namespace | `V/packages/client/connection/src/client/index.ts:1-31,77-121,229-280`；`V/packages/api/gateway/src/client/index.ts:136-232,256-326,446-499` |

### 4.2 本仓的 Handler → 宿主适配器落地链

```text
核心领域（纯行为对象）
  ControlCore（src/control/core.ts）
     ↑ 注入 registries / ControlFileSystem / observations，不碰宿主
  ControlHandler（src/control/endpoint.ts）—— 宿主无关的九个操作
     ├─ RPC 面：createHostEndpoint（src/dsh/host/endpoint.ts）
     │     → strict InvocationDescriptor + typertRemote binding + RemoteError 翻译
     │     → installHostEndpoint：ctx.provide(service) + 可选 ctx.get('typert').register(contribution)
     │     → 宿主 typert-loader → typert-registry → api-gateway → connection → /api 或 /api/remote.mux
     └─ REST 面：dispatchControlRequest（src/dsh/host/wire.ts）
           → ui-host 注册九条 exact 路由（ctx.webServer）与宿主 auth
           → envelope/查询串/JSON/上限校验 → 同一 handler → 状态码/ETag/错误信封
客户端：
  ControlClient（冻结端口）+ 可选端口（ReadTokenPort / RegistryViewPort / Preview）
     ├─ createMemoryControlClient（直接调 core，测试装配）
     ├─ createHttpControlClient（九条 exact 路由；If-None-Match/304；marker）
     └─ createRpcControlClient（ctx.remote 命名空间；RemoteResult → ControlClientError/AbortError）
  选择与装配：resolveClientControl（ctx.get('remote') 探测、$mount 手写贡献、调试口/成本权重接缝）
```

- **为什么 Handler 放在 control 域**：保持宿主无关，两个面共享同一处理；`ControlHandler` 只依赖 `ControlCore`、contract 类型和 `node:path`，不含宿主包（`src/control/endpoint.ts:1-27,117-122`）。
- **为什么 factory 放在 `dsh/host`**：`strict descriptor`、`typertRemote` 绑定、`RemoteError` 翻译是宿主绑定；只有这里允许运行期 import `@deepseek-ai/dsh-typert-protocol`（`src/dsh/host/endpoint.ts:332-492`、ADR-0004 #197 修订）。
- **为什么 REST 仍走同一个 Handler**：不在 Typert 之上再新增一层抽象，不派生路由映射表；两个面只共享 handler，规则只有一份（ADR-0013 §1-§2）。
- **为什么客户端有端口与适配器**：`ControlClient` 冻结公共面，内存/HTTP/RPC 三适配器共用一种错误/取消词汇；可选能力用交叉类型，不破坏旧页面/测试（`src/control/client.ts:38-49`、`src/control/read-token-port.ts:30-54`、`test/control-client.test.ts:122-311`）。
- **为什么服务按 `ctx.get` 可选读取**：锁包不锁服务；`typert`/`remote` 缺席时 REST 面照常工作、客户端落 REST，而不是整体启动失败（ADR-0013 §4；`src/dsh/host/endpoint.ts:504-519`；`test/control-rpc-surface.test.ts:251-255`）。

## 5. 从 RPC 渐进式支持 REST：路径与健壮性变化

### 5.1 可用的渐进路径

1. **先共享处理单元**：在 RPC 主 handler 上增加 REST 薄投影，而不是各写一套业务（本仓现状）。这保证同一逻辑状态、同一失败数据、同一校验边界。
2. **为读面增加协议级缓存验证器**：令牌需要是服务端权威、覆盖完整读输入空间；REST 投影成 `ETag` + `If-None-Match` + 304，RPC 随结果透传；同一个逻辑状态跨两面必须同值，否则切面时缓存全废（ADR-0014；`src/control/endpoint.ts:149-185`；`src/dsh/host/wire.ts:269-287`）。
3. **补齐 REST 协议语义**：状态码分类、统一错误 envelope、方法/Allow、内容协商、缓存头、取消与超时、限流与 Retry-After、幂等/条件写。DSH 在这些点上大部分没有统一先例（§5.2）。
4. **客户端选面接缝**：能力探测（`ctx.get('remote')`）、调试口、成本权重输入；当前是 apply 时一次性选择，不是调用期自动降级（`src/dsh/client/control-client.ts:45-84`、`src/control/surface.ts:26-40,84-94`）。
5. **把双面一致性变成机械测试**：共享 descriptor/参数约束/错误码/token 的回归；最终需真实 Gateway 的端到端往返，而不只是 direct service 替身（§6 测试项）。

DSH 本身**不会**自动把 Typert 方法暴露为 REST；Gateway 认领两段 `<namespace>/<method>`，exact Fetch 路由与它是两套独立注册面，没有交叉唯一性检查（`V/packages/api/gateway/src/index.ts:357-364`、`V/packages/client/connection/src/rpc-host.ts:151-166`）。因此“渐进式优化到 REST 支持”在 DSH 语境里只能是显式增加 REST 投影与路由，而非打开开关。

### 5.2 健壮性变化矩阵

| 维度 | RPC 现状 | 加 REST 后需要补/改变的 | DSH 先例 | 本仓状态 |
| --- | --- | --- | --- | --- |
| 条件请求 / 304 | Typert 无 ETag/条件请求；settings/team 只做 body 内 `expectedRevision` | 读返回稳定验证器；`If-None-Match` 弱比较 → 304；`If-Match` 冲突 → 412；304 需带缓存元数据 | 静态资源/包资源有 ETag+304；`/api/file` 用版本化 URL + immutable（`V/packages/host/frontend-static/src/index.ts:88-112`、`V/packages/api/session-controller/src/media-references.ts:17-54`） | 已实现：`state`/`registry-view` 令牌、ETag/If-None-Match/304（`src/dsh/host/wire.ts:269-287`）；覆盖范围有缺口（§6.3） |
| 幂等键 / 重试 | 无通用 `Idempotency-Key`；`requestId` 仅领域幂等；一元调用不自动重试 | 写 POST 跨重试需幂等键、结果持久化/重放、同键并发语义、TTL；区分「确定未执行」与「未知是否执行」 | assert prompt `requestId` + 会话日志重放（`V/packages/api/session-controller/src/commands.ts:346-348,417-439`）；无 HTTP 头先例 | 未实现（`src/control/endpoint.ts:59-66` 等无此字段）；无 CAS/幂等键 |
| 乐观并发 | `expectedRevision` 是 body 字段，冲突是领域错误/业务结果 | REST 可用 `ETag` + `If-Match` → 412 或 body + 409；错误体应带回当前版本；需定义 409/412 边界 | settings/team 有 `expectedRevision`；无 HTTP 412 先例 | `commit` 以磁盘 `baseText` 比较；registry 读改写无调用方版本 CAS（`src/control/writes.ts:149-170`、`src/control/registry-edit.ts:49-74`）；gap |
| 错误 envelope / 状态码 | 业务失败 HTTP 200 + `result.ok=false` + `{code,message,details}`；非 owner 拒绝也为 200 内错误 | REST 用状态码分类错误；统一 envelope 或 Problem Details；避免 handler 抛错被折 400；映射 403/404/409/412/415/422/429/500 | 现有 REST 路由形状混用：纯文本、`{code,message}`、NDJSON outcome、`{ok,error}`；无 Problem Details 先例（`V/packages/client/ui-deliverables/src/present-open.ts`、`V/packages/account/deepseek-chat-import/src/upload.ts`） | 本仓 REST 有统一 `{error:{code,message}}`；但 `registry invalid-edit` 等映射 500，RPC 真实 gateway 输入错误码未映射（§6.1） |
| 取消与超时 | 末位 `signal`；断连/abort 由桥触发；流有 cancel 帧 | 请求取消传播到副作用前；写操作需明确「取消后是否已提交」；超时/断连状态码需定义 | WebServer `res.close` abort 请求、upload/export 使用 `request.signal`（`V/packages/host/webserver/src/index.ts:619-646`）；无 408/499/504 统一先例 | 本仓 handler 只在方法入口 `guard` 一次；已开始写可能继续完成（推断，`src/control/endpoint.ts:145-148,208-215`） |
| 流控 / 背压 | RPC 流有 outbox/inbox 上限、心跳、超时；HTTP 桥有响应背压；buffered body 300 MiB 上限、streaming 由 handler 限 | REST 流式响应需并发上限、单请求速率/字节上限、慢消费者策略、错误时 429/503 + Retry-After | RPC/流有强先例；REST 限流仅配对登录 429（`V/packages/client/remote-connection/src/pairing-routes.ts:107,125`） | 留位未做；descriptor builder 支持 `mode`/参数但当前九条都是一元、取消不深传（`src/dsh/host/endpoint.ts:70-82,338-410`） |
| 内容协商 | RPC 固定 JSON/multipart，只收 `application/json` | 同一资源多种表示需 `Accept` 解析（q 值、通配、406、`Vary`）、`Content-Type` 明确 charset，错误响应也有媒体类型，HEAD 与 GET 头一致 | 固定媒体类型先例有（export 返回 markdown/zip；`/api/file` mime lookup）；Accept 协商/406/Vary 无先例 | 未实现（只 JSON，`src/dsh/host/wire.ts:204-207`、`src/control/http-client.ts:79-86`） |
| 缓存声明 | RPC 无统一 Cache-Control | 读端点声明 private/no-store/no-cache/immutable；写端点 no-store；304 也带缓存元数据；按头变化加 Vary | 现有路由逐条手写 no-store/immutable/no-cache（`V/packages/host/frontend-static/src/index.ts:111`、`V/packages/client/modules/src/index.ts:1301-1307`）；无统一策略 | 本仓读写未统一发 Cache-Control；304 响应只有 ETag（`src/dsh/host/wire.ts:269-277`、`src/dsh/host/ui-host.ts:189-205`） |
| 方法与 Allow | RPC 非 POST 返回 404；不产生 405/Allow | 已知路径但方法不允许需 405 + Allow；HEAD 返回同头无 body；OPTIONS 若实现需说明 | WebServer resource 自动 405+Allow；handler/exact Fetch 需自查；Connection exact 方法不匹配不自动 405 | 本仓 REST `dispatchControlRequest` 对已知路由错误方法返回 405，但路由未经 Connection exact Fetch 面；`/prompt-preview` 是 POST 读式特例 |
| 路由冲突 / 影子 | Gateway 只认两段 endpoint，与 exact Fetch 路由无交叉唯一性检查 | 双面路径/端点需要命名契约与冲突检测；REST 方法与 RPC endpoint 不应相互遮蔽 | 共享 handler 匹配顺序：exact route 命中 → 路由，否则 Gateway 拦截器，否则 404（`V/packages/client/connection/src/rpc-host.ts:151-166`） | 本仓 RPC endpoint 为 `<namespace>/<method>`，REST 为 `/agent-atelier/*`，当前不冲突；但无机械共享注册/冲突检测 |
| 可观测性 / 限流 | Gateway/Connection 无结构化访问日志；失败码进响应但无指标；配对登录有 429 | 需要访问日志、错误码/延迟/降级指标、限流（429/Retry-After） | 扩展点 `webserver/request`、`connection/request` waterfall 可做拦截/审计（`V/packages/client/connection/src/index.ts:58-69`）；无通用 429/指标先例 | 无选面/降级计数遥测；测试主要用直接替身（`test/control-rpc-surface.test.ts:43-67`） |
| 版本与升级 | 描述符 version 1；endpoint 无 URL 版本；客户端产物来自构建期；Loader 包名判定缓存不过期 | REST 若引入 `/v1`、媒体类型版本或 ETag 算法变化，需要版本协商；双面发布需同步 descriptor/客户端贡献 | `V/packages/typert/protocol/src/index.ts:410-423`；`V/packages/typert/loader/src/index.ts:18-20,346-374` | `protocol` 进 peer 与 dev 依赖；树外手写 strict manifest 与潜在升级风险（ADR-0004） |

### 5.3 结论：健壮性发生了哪些改变

- **新增的是协议级确定性**：REST 让「读是 safe 的、可缓存的、可用验证器省流量」「写是否幂等/可重试」「错误是 4xx 还是 5xx」「资源冲突是 409 还是 412」成为协议可判定问题；RPC 把这些留给领域结果与调用方解释（RFC 9110 §9.2、§13、§15）。
- **新增的是服务端负担**：缓存头/304 元数据、条件请求求值顺序、幂等键存储与重放、限流与背压、内容协商、Allow/405、路由冲突检测、访问日志与指标；这些不因共享 handler 自动获得。
- **不自动增加业务正确性**：共享 handler 只保证规则一份；若令牌只跟本 handler 的写 revision（本仓现状），外部文件/观测源/装配/策略变化不会自动产生新验证器；若写面无 CAS/幂等键，REST 的 POST 仍可能重复/覆盖。
- **双面并存使错误语义分层**：RPC 业务失败多为 HTTP 200 + `ok:false`，REST 业务失败多为 4xx/5xx + envelope；运维、重试、缓存、监控必须理解两套规则（§6.1）。
- **本仓的「渐进」实际落点**：目前完成了共享 handler、RPC 主面 strict 注册/客户端贡献、REST 九路由与两读面的令牌/304、超限校验、可选服务降级；未完成的是条件写的完整闭环、幂等、深取消、流控、协商、观测与真实 Gateway 链路验证（§6）。

## 6. 维护者会感兴趣的议题

### 6.1 失败语义双轨制与错误码映射
Typert 把业务失败放在响应体 `{ok:false,error}`（HTTP 200），传输失败才走 4xx/5xx；客户端又把 carrier 异常折进 `RemoteResult` 错误分支（`V/packages/api/gateway/src/client/index.ts:446-475`；`V/packages/api/gateway/README.md:62`）。REST 的失败天生由 HTTP 状态码 + body 表达。**本仓缺口**：`rpc-client` 只把 `gateway/bad-request` 折成 400，而真实 Gateway 的参数集合错误/严格 codec 错误是 `gateway/arguments-invalid` / `gateway/input-invalid`（`V/packages/api/gateway/src/index.ts:1632,1672-1677`），当前会落入默认 500 分支；`registry` 的 `invalid-edit` 经 `statusForWriteReport` 映射为 500（`src/control/client-errors.ts:69-96`）。建议维护者决定：是否把 Gateway 边界错误码映射做成显式表，以及 `invalid-edit` 是否应归 4xx；同时统一 REST 错误 envelope（是否采用 Problem Details 可作为独立决策，DSH 当前无先例）。

### 6.2 身份、准入与权限边界
本地 GUI 的 Token 登录 Peer 是 owner，Gateway 跳过 `remoteAccess`；Connection exact Fetch 路由又直接强制 owner-only；非 owner（如 liveshare viewer）只有显式 policy 才能读/写，且端点分类表默认拒绝（`V/packages/host/authentication-token/src/login-peers.ts:187`；`V/packages/client/connection/src/rpc-host.ts:154-158`；`V/packages/experimental/liveshare/src/endpoint-classification.ts:1-16`）。因此把本地能力包装成 REST 时，容易在「owner-only 便捷路由」与「非 owner 方法级策略」之间出现权限旁路。另：Host/Origin/sec-fetch-site 是来源信任检查，不是身份认证；Source fence 不能替代 `remoteAccess` / 登录鉴权（`V/packages/client/connection/src/api-request-trust.ts:121-151`）。本仓 `ui-host` 在 `connection` 服务存在时声明 `auth: 'required'`，完全缺席时声明 `anonymous`，当前把准入完全交给宿主 WebServer；部署方需知道这一边界（`src/dsh/host/ui-host.ts:69`）。

### 6.3 读面令牌的失效覆盖范围
ADR-0014 的后果写「外部改动可检测」，但当前实现中的 `revision` 只由本 handler 的成功写与 `invalidate` 推进；读键也不含注入的健康观测、assembly 状态或策略（`src/control/endpoint.ts:149-185`、`src/control/core.ts:303-318,431-453`、ADR-0014）。如果外部文件变化、观测服务变化、宿主装配或策略变化没有显式 `invalidate`，同 scope/查询的条件 GET 可能错误得到 304。需要决定：是由文件/观测/装配服务触发 bump，还是把令牌文档收窄为「仅本面写代次 + 读键」，并在相应服务挂接/卸载处补回归。

### 6.4 写并发、取消与重试语义
当前没有 `expectedRevision`、通用幂等键或写前 CAS：`commit` 只靠磁盘 `baseText` 比较（同名并发编辑会被 conflict 拦住），但 `registry` 是读当前层→拼接→写，两个并发 registry edit 之间没有版本前置条件；`planDirtyEdits` 等核心写函数也不接收 signal，handler 只在入口检查取消，客户端 abort/断连后已开始的写可能仍完成（推断）。`plan` 的 `agentName` 还存在适配器差异：内存适配器使用它先 compose，HTTP 把 `agentName` 放进 body 但 wire 只读 `edits`/`cwd`，RPC 适配器直接丢弃该参数（`src/control/client.ts:99-109`、`src/control/http-client.ts:177-180`、`src/control/rpc-client.ts:210-213`、`src/dsh/host/wire.ts:339-349`）。这些都会在网络重试、多面板并发或取消后重放时变成正确性问题。

### 6.5 双面路由所有权与影子风险
Connection 的共享 fetch 处理顺序是：exact Fetch 路由命中且方法属于该路由 → 路由；否则尝试 Gateway 的 `/api` 拦截器；否则 404。exact Fetch 路由与 Gateway 端点是两套独立注册面，源码没有交叉唯一性检查；exact 路由的非支持方法会落到 Gateway 或 404，而不是 405（`V/packages/client/connection/src/rpc-host.ts:145-166`、`V/packages/api/gateway/src/index.ts:357-364`）。本仓目前 REST `/agent-atelier/*` 与 RPC `agent-atelier/*` 命名分离，暂时安全；但若未来把 REST 迁到 `/api` 或从 descriptor 派生路由，需要显式的命名契约与冲突检测，且不能依赖宿主发现。

### 6.6 结果校验与手写双份契约
本仓宿主 descriptor 与客户端 contribution 全部手写，靠 `test/control-rpc-surface.test.ts:215-232` 逐字段比对防漂移；结果 codec 只有 `create()`，Gateway 的两侧都只在存在可选 `encode`/`decode` 时才执行，导致结果 strict 声明实际不执行运行期校验。另有 REST 查询串规则与 RPC codec 规则两份手写（`src/dsh/host/wire.ts:428-494` 与 `src/dsh/host/endpoint.ts:338-410`）。建议增加「同一操作经 REST 与经真实 Gateway RPC 得到同一 domain 结果/错误分类」的契约测试，或至少补 `encode`/`decode` 并测试字段漂移被拒绝。

### 6.7 可观测性、限流与部署边界
Gateway/Connection 没有结构化访问日志；认证 provider 失败只 `logger.warn`；WebServer 记录 handler 异常并回 400；`webserver/request` 与 `connection/request` waterfall 是可用的拦截/审计扩展点，但需自建（`V/packages/client/connection/src/index.ts:58-69`、`V/packages/host/webserver/src/index.ts:61-68,654-663`）。限流在 DSH API 路由没有通用先例，仅配对登录有 429；若把本仓控制路由暴露给不稳定网络或非 owner，需要自建限流/重试策略，并明确 429/503/Retry-After。另，`/api` 外围是否由代理附加缓存/访问日志本轮未核实，部署核对时要包含代理层。

### 6.8 版本与升级
Typert 描述符带 `version: 1`，读取非 1 会抛 TypeError；浏览器 RPC 信封无协议版本字段；Typert endpoint 没有 URL 版本；Loader 的包名判定缓存且不过期，新增 `./typert` 导出需重启 Host（`V/packages/typert/protocol/src/index.ts:410-423`、`V/packages/typert/loader/src/index.ts:18-20,346-374`）。本仓为树外单包，generator 绑死含 `tsconfig.host.json` + `packages/` 的 DSH 工作区，手写 strict manifest 是可行路径但需自担与宿主协议结构/校验的同步；`@deepseek-ai/dsh-typert-protocol` 已进入 `peerDependencies`，安装形态（软链/打包）变化与宿主 rc 升级都要按 pin 清单重跑真实宿主探针（`docs/adr/0004-runtime-cordis-service-base.md:7-12,26`）。

### 6.9 测试边界
本仓单测主要用直接 endpoint service 替身验证 descriptor/错误翻译/令牌；没有一条用例把真实 `ClientRemoteService` 接到真实 host Gateway 走完整 RPC 往返（`test/control-rpc-surface.test.ts:43-67`、`test/endpoint-seam.test.ts:104-122`）。建议按风险分层补：①真实 Gateway 的参数错误码/结果 codec/取消/重连；②REST 与 RPC 同一输入的等价性（含 `plan` 的 `agentName`、失败状态映射）；③`remote`/`typert` 迟到或卸载的时序；④外部变化下条件 GET 是否误 304；⑤路由冲突与 method 不匹配；⑥非 owner 路径的最小权限回归。

## 7. 未决问题（建议后续调研或裁决）

1. **REST 错误契约**：409（状态冲突）与 412（前置条件失败）如何分工？错误体用 `{error:{code,message,details}}` 还是 RFC 9457 Problem Details？RPC 与 REST 的错误码映射表由谁拥有？
2. **令牌失效范围**：是否引入文件监视/观测源/装配变化触发的 `invalidate`，或把令牌收窄为「本面写 revision + 读键」并禁止用它表达外部变化？跨面同值以「共享同一 handler」为隐含前提，是否需要类型/装配检查保证？
3. **写面并发与幂等**：是否引入通用 `Idempotency-Key`，还是复用领域 `requestId` / `expectedRevision`？`registry` 写入是否补 CAS？取消后已开始的写应回滚、拒绝还是报告为未知结果？
4. **渐进 REST 的边界**：是否允许某些新操作只走 RPC，还是必须 REST 保底？`/prompt-preview` 这类「POST 读式」接口要不要纳入令牌/缓存语义，或永久排除？
5. **真实宿主链路验证**：结果 codec 是否补齐 `encode`/`decode`？`gateway/arguments-invalid` / `gateway/input-invalid` / carrier 取消/重连的真实行为如何纳入测试与错误映射？
6. **路由冲突检测与观测**：双面命名/路径是否需要机械的冲突检测与迁移规则；是否在连接器/宿主层接入选面、降级、延迟与错误码指标？

## 8. 来源与事实分级

- **本仓源码/测试**：文内逐条给出 `src/...:行`、`test/...:行`；未特别标注的 `src/dsh/...` 行为均已核对当前工作树。
- **宿主源码**：`V/packages/typert/protocol`、`typert/registry`、`typert/loader`、`typert/generator`、`api/gateway`（Host/Client）、`api/remote-access`、`client/connection`、`host/webserver`、`api/settings-controller`、`api/session-controller`、`experimental/liveshare` 等，路径:行见各节。
- **规范**：RFC 9110、RFC 9111、RFC 5789、RFC 6585、RFC 9457、JSON-RPC 2.0、Fielding 第 5 章（链接见文首）。
- **方法限制**：上述「强制/惯例/无先例」来自静态源码与规范阅读，未启动真实 Host 逐条复现 405/404、缓存、并发、取消与重连；「未找到先例」限于本轮检索到的包与模式，不是全仓穷尽。
- **对旧研究记录的更正**：`docs/research/2026-12-21-endpoint-seam-typert-rpc.md:11` 把浏览器 RPC 与 SDK JSON-RPC 合并称「大家都是 JSON-RPC」；按源码，浏览器 Typert RPC 使用 Connection 自定义信封，仅 SDK stdio 才是 JSON-RPC 2.0。该旧文件是冻结快照，故在此记录而不回改。
