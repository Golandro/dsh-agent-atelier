# Endpoint 统一接缝：RPC 主面、REST 薄包装与读面失效令牌

日期：2026-12-21。状态：**已定稿**（原 §4 的两路待核对事实已核完，原 §5 收为已定决策；裁决见 map [#197](https://github.com/Golandro/dsh-agent-atelier/issues/197)，决策记录见 [ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0014](../adr/0014-read-face-invalidation-token.md) 与 [ADR-0004](../adr/0004-runtime-cordis-service-base.md) 的 #197 修订）。
事实来源：本仓 `.vendor/deepseek-harness`（pin `22a53e17f6`，DSH `0.3.0-rc.4`）源码；本仓 `src/` 现状。
本文是冻结快照，不随代码更新；结论以「已核对 / 待实验」分区。

## 0. 问题（两处前提已更正）

**更正一**：原文写「RPC 生效后客户端缓存不再免费：进入在线模式，缓存失效由服务端驱动，不由浏览器自管」。**宿主没有 online/offline 应用模式**——唯一相关开关是连接的 `interactions: 'answer' | 'none'`（`none` 时 `$stream` / `$on` 不可用，`packages/api/gateway/src/client/index.ts:198-203,226-232`）；"online" 在宿主代码里只指浏览器网络事件，仅用于喂 `ConnectionController.setNetworkAvailable`（`packages/client/connection/src/client/index.ts:215-226`）。真正的机制是三条契约：`connection/reset` 的声明注释（wire 派生缓存必须重取，长生命周期流自己管续接与基线，`packages/client/connection/src/client/index.ts:26-30`）、流每代强制 opening baseline、投影 store 的 seq 合并加重连清空。localStorage 持久化从不承载 wire 数据。

**更正二**：原文写「任何实现不得假设宿主有受管 RPC 通道」。准确说法是——**实现只管实现 RPC 方法，不假设承载**（大家都是 JSON-RPC，承载在 HTTP 或 WebSocket）；endpoint 在宿主那里享受什么待遇，取决于方法签名声明了哪些便于 C/S 决策的形参。

要回答：本仓（树外第三方 bundle）能否把写与同步迁到 Typert RPC，统一 Endpoint 接缝应该怎么切。

**结论：能。接缝按 RPC 主面切，REST 是同一 handler 的手写薄包装；第一刀只做读面失效令牌，不实现 RPC 流控、不做同步，但接缝留位。**

## 1. 已核对：宿主侧（Host）

1. 生成器绑死在 DSH 式工作区。`findWorkspaceRoot` 要求祖先目录同时有 `tsconfig.host.json` 与 `packages/`（`packages/typert/generator/src/workspace.ts:187-195`）；`loadRegistrations` 只登记 aggregate 的 project reference，且包根必须在 `<root>/packages` 内（`packages/typert/generator/src/analyzer.ts:531-544`）。本仓是树外单包，无此结构。
2. 生成器对包面是硬校验。必须导出 `./typert` → `lib/typert.host.{js,d.ts}`；有 Remote 方法时还必须导出 `./remote` → `lib/typert.remote-client.{js,d.ts,d.ts.map}`，且 `files` 必须逐条列出；没有 Remote 方法却发布 `./remote` 直接报错（`packages/typert/generator/src/workspace.ts:116-175`）。
3. Loader 自动认领已挂载的 loader entry。只看包是否导出 `./typert`（`packages/typert/loader/src/index.ts:40`），按实时 `ctx.loader.entries()` 判定并 `ctx.typert.register()`（`:424-455`），监听 `internal/plugin` 增量扫描（`:476-487`）。**子路径 entry 名永久判为非贡献者**（`:362-374`）——本仓 `dsh-agent-atelier/core` 等四行不会被认领，只有裸包名行 `agent-atelier-ui` 可能被认领。
4. Loader 结论按包名缓存且永不过期（`:349`、`:394-395`）：新增 `./typert` 导出必须重启 Host。嵌套插件需在 `typert-loader` 行配 `packages: [...]`（`:48-56`）。
5. Loader 校验强度：manifest 的 `package` 必须等于导出它的包名、`face === 'host'`、schemas/model/invocations 结构完整，调用描述符必须是带 `create()` 的 strict codec，直接方法需 `input`/`invoke`（`:90-149`、`:203-292`）；激活期已挂载条目的错误聚合成一次抛出（`:492-501`）。
6. 注册表拒绝重复：endpoint 与 invocation id 重复即抛（`packages/typert/registry/src/service.ts:124-139`）、`<package>#<face>` 重复即抛（`:661-677`）、Client 侧 remote 包名重复即抛（`:200-217`）。contribution 形状见 `packages/typert/registry/src/types.ts:82-89`。
7. Gateway 只认领**恰好两段**的 endpoint（`<namespace>/<method>`），来源是严格描述符 / `hasSeen` / 活跃 SRC marker（`packages/api/gateway/src/index.ts:357-364`）。本仓 `/agent-atelier/*` 多段路径不能直接搬。
8. 严格优先，且**已撤回过的严格 endpoint 禁止降级到 SRC**（`:855-866`）。SRC 描述符从原型 marker + 函数源码参数名构造，codec 一律 `src-json`，参数必须是唯一标识符、禁解构/默认值/rest、`signal` 必须是末位（`:868-949`、`:1563-1605`）。
9. 访问控制只对非 owner 生效（`:781-803`）；本机 GUI 侧栏是 owner principal，不需要 `resources` 读取函数或 policy。无 marker 时 `resourceReaders` 返回 undefined，`remote-access` 直接 deny `resource-invalid`（`:372-376`）。
10. 接收者必须是 `descriptor.service` 下的活对象（`:804-812`），且带一致的 `typertRemote` binding：`readBinding` 要求 `service === original`、`serviceKey` 与 `namespace` 三项都对（`:1516-1556`）。
11. `args` 字段集合必须与描述符完全一致；SRC 下 JSON 参数可省略，严格描述符只有显式 `acceptsUndefined` 才可省略（`:1607-1633`）。
12. 方法在「调用派生的 Context 视图」上执行，`this.ctx.invocation` 是本次调用；取消 signal 追加在末位（`:814-844`）。未分类异常折成 `gateway/internal`，结构化 `RemoteError` 原样上 wire（`:1493-1506`）。
13. 协议侧：marker 写在**原型**上的带版本描述符，键是字符串 `@deepseek-ai/dsh-typert-protocol/remote-methods`（`packages/typert/protocol/src/index.ts:224`、`:428-476`），`remoteMethods(service)` 读原型（`:404-408`）。`bindTypertRemote` 返回冻结的 `{ service, serviceKey, namespace }`，并在服务拥有 Cordis Context 时装 `invocation` accessor（`:236-247`）；`TypertRemoteService` 是它的类基座（`:250-264`）。
    - 推论**已核实成立**：`readBinding` 只检查三个字段，strict 路径**不需要**原型 marker；方法取 `descriptor.implementation ?? descriptor.method`（`packages/api/gateway/src/index.ts:838-843`）；`this.ctx.invocation` 在调用期内由 `receiverContext.extend({ invocation })` 提供（`:833-834`），只有调用之外读才需要 accessor（`packages/typert/protocol/src/index.ts:266-275`）。
14. base bundle 已挂 typert registry / loader / gateway / remote-access（`packages/bundle/base/cordis.patch.yml:46-58`），树外 bundle 不需要改 DSH 仓库即可被认领。
15. **新增**：`RemoteError` 的判定是结构性的——类文档写明「Discrimination is always by `code`, never by instanceof」（`packages/typert/protocol/src/remote-error.ts:14`），带结构标记 `isDSHRemoteError`（`:16`）；gateway 的 `rpcFailure` 在 `remoteErrorOf` 之后只读 `code` / `message` / `details`，不调 `HarnessError` 方法、不做 instanceof（`packages/api/gateway/src/index.ts:1493-1506`）。客户端重建实例以保留 throw 语义（`packages/api/gateway/src/client/index.ts:872-873`）。
16. **新增**：`RemoteError` / `remoteErrorOf` 只从 protocol **根入口**导出（`packages/typert/protocol/src/index.ts:16`），而根入口运行期 import cordis（`:8`）并依赖 `@deepseek-ai/dsh-error`。`./remote-info` 子路径无运行期 import（`packages/typert/protocol/src/remote-info.ts:1-14`），但不含错误类。

## 2. 已核对：客户端（Client）

1. `ctx.remote` 是 Cordis 服务：gateway 客户端 `inject = ['typert', 'connection']`，`new ClientRemoteService(ctx)` 注册服务键 `remote`（`packages/api/gateway/src/client/index.ts:136`、`:142-156`）。
2. `$mount(contribution)` 走 `typert.remotes.register` 并按 namespace 安装方法（`:216-224`、`:256-282`）；`validateContribution` 要求 strict 输入 codec，`src-json` 被拒（`:284-326`，`requireStrictInputs` 在 `:304`）。
3. 一元调用 = `connection.rpc.call('/api', endpoint, { args }, signal)`；**失败是返回值不是抛异常**（`{ ok: false, error }`），carrier 抛错 → `carrierFailure`，调用方 abort → `cancelledFailure`（`:446-476`）。
4. namespace 服务键是 `remote.<namespace>`，方法以 getter 形式装在服务上（`:640-720`、`:767-769`）。
5. 流方法返回 `RemoteStreamHandle`，**代表一个 generation**：carrier 丢失即失败结束，不自动续接（`:479-499`、`:558-631`）。`$stream` 与 `$on` 都要求 `interactions=answer`（`:198-203`、`:226-232`）。
6. `$host` 提供 `home` / `isLoopback` 两个固定事实（`:205-214`）；连接建立时在客户端 root 上发 `connection/reset`（`:181`）。
7. 转发事件名单由应用侧 `api-remotes` 拥有（`packages/api/remotes/src/remote-events.ts:31-64` 的 `API_REMOTE_FORWARDED_EVENTS`），它同时是 `ctx.remote.$on` 的合法键集——**树外 bundle 不能新增自己的转发事件**；同步只能走自己的 Remote stream 或自己的 exact Fetch 路由。

## 3. 已核对：本仓现状

- 端口：`ControlClient` 冻结接口 + 内存 / HTTP 两个适配器（`src/control/client.ts:38-49`、`:68`）；可选能力用交叉类型补：`src/control/preview.ts` 的 `PreviewCapableControlClient`、`src/control/registry-view-port.ts` 的 `RegistryViewPort`。
- 宿主路由：九条 exact 路由（`src/dsh/host/wire.ts:66-76`），显式只读集合只有 GET `/state` 与 GET `/registry-view`（`:117`），其余要 `x-dsh-agent-atelier: 1` + JSON（`:152-165`）。
- 客户端：页面唯一回读 `reloadSnapshot`（`src/client/features/page.tsx:415-447`），唯一写通道 `createRegistryWriter`（`src/client/ui-core/registry-writes.ts:63`），chunk 只经 handler props 拿能力。
- 依赖面：矩阵只放行浏览器翼运行期 import `ui-primitives`，`dsh/host` 只准 cordis type-only（`scripts/checklist/matrix.mjs:95-115`），平台 external 单一来源 `scripts/platform-runtime.mjs`；ADR-0012 §2 明确宿主翼仍受 ADR-0004 的 cordis-only 边界约束。
- 包面：`package.json` 无 `zod` 依赖；devDependencies 已含 `@deepseek-ai/dsh-api-gateway`、`dsh-api-remote-access`、`dsh-typert-protocol`、`dsh-client-connection`、`dsh-client-store`；peerDependencies 只含 cordis 与运行时消费的宿主包。
- patch 行：裸包名行 `agent-atelier-ui`（`role: ui-host`）+ 四条子路径行（`cordis.patch.yml:13-34`）；`cordis.patch.yml:4` 注明 HMR 把 bundle 所有 row 当 required，任一 pending 即激活失败——**加子路径行等于硬锁**。
- 已知限制：没有 `optionalPeerDependencies`，「可选 peer」只能靠 devDeps 表达、语义丢失（`docs/research/2026-12-15-dsh-upgrade-lessons.md:105`）。

## 4. 已核对：客户端装配（原「待核对 4.1」）

1. **`ctx.remote` 在浏览器翼必然存在**。client row 只认裸包名 / 路径型 entry、要求 `dsh.client.platform === 'web'` 且导出 `./client`（`packages/client/modules/src/index.ts:713-716`、`:930-958`）；base bundle 有裸行 `typert-gateway`（`packages/bundle/base/cordis.patch.yml:52-53`），web-app patch 另插 `connection` 行（`packages/bundle/web-app/cordis.patch.yml:265-270`）。headless / CLI 无 `remote`。树内先例只写 `export const inject = ['remote']`（`packages/shared-texture/frame-forwarding/src/client/mount.ts:19`）。
2. **可选服务读法有先例**：客户端用 `ctx.get('productAnalytics')?.…` 而不写进 `inject`（`packages/client/ui-entry-customization/src/client/index.ts:44-48`，其 README 明说按可选方式读取）；宿主侧 `ctx.get('typert')`（`packages/experimental/liveshare/src/host/share-host.ts:295,305`）。
3. **`$mount` 调用链与校验**：`$mount`（`:216-224`）→ `mountContribution`（`:256-282`）→ `validateContribution`（`:284-326`）→ `typert.remotes.register`（`:261`）→ namespace 服务键 `remote.<ns>`（`:767-769`）。contribution 形状 `{ package, descriptors }`（`packages/typert/protocol/src/types.ts:527-532`）。客户端校验：codec 必须 `mode === 'strict'`（`:805-820`，只查 mode）、方法不重复且未挂载（`:287-302`）、namespace 不撞 `remote` 自身字段（`:308-320`）、方法名不撞保留名（`:644-648`、`:765`）。注册表侧：包名非空无 `#` 且唯一（`packages/typert/registry/src/service.ts:200-206`、`:807-810`）、endpoint / id 唯一（`:124-139`）、`validateInvocation`（`:729-791`）要求 namespace / method / wire 字符集 `[A-Za-z0-9_$.-]+`（`:801-805`）、`cancellation` 只能 `signal`、`mode` 只能 `stream`、strict codec 必须 `typeSymbol` 非空且 `create` 是函数（`:793-799`）。
4. **手写 contribution 可行，zod 非必需**。客户端从不调 `create()`，只查 mode 与 `result.decode`（`packages/api/gateway/src/client/index.ts:464-466`）；只有宿主调 `codec.create().parse(value)`（`packages/api/gateway/src/index.ts:1657-1665`）。协议只要求 `TypertSchema = { parse(v) }`（`packages/typert/protocol/src/types.ts:326-333`），所以手写 `{ mode: 'strict', typeSymbol, create: () => ({ parse: (v) => v }) }` 零依赖即可。`zod` 确实在浏览器平台模块表（`packages/client/web/src/platform.ts:13-21`），但不必用。
5. **树内四处先例全是生成产物**（`packages/client/hmr`、`packages/host/device-hub`、`packages/computer-use/cua`、`packages/shared-texture/frame-forwarding`，产物头 `packages/typert/generator/src/emitter.ts:253-259`）；手写先例只在测试：`packages/client/hmr/tests/generated-remote-stub.ts:6-27`、`packages/computer-use/cua/tests/generated-remote-stub.ts`。
6. **构建与依赖面**：运行期真相是模块表，`require(spec)` 只命中已注册 / 已物化模块，否则抛 "missed the module table"（`packages/client/modules/src/client/system.ts:494-503`；`/client` 由 `resolveModuleId` 归一，`:240-246`）。树外声明依赖靠 `dsh.client.inject`（行依赖）与 `dsh.client.external`（模块表请求，`packages/client/modules/src/index.ts:569-598`）。**只调 `ctx.remote.*` 时运行期零宿主包**，`matrix.mjs` / `vite-client.config.ts` / `platform-runtime.mjs` 都不用改；type-only import 在转译期擦除。
7. **不可行 / 高风险**：运行期 import protocol 根入口（不在模块表且拖入 cordis 运行期 import）；宿主走 SRC 而客户端手写 strict（两端参数名人肉对齐）；把 `@deepseek-ai/*` 加进 vite external 却不加 `dsh.client.external`（运行期 "missed the module table"）；非 owner peer 调用被 deny（本仓面板是 owner，不受影响）。

## 5. 已核对：在线模式缓存所有权（原「待核对 4.2」）

### 5.1 宿主客户端读数据的四种形态

| 形态 | 先例 | 缓存归属 / 失效信号 / 重连 |
| --- | --- | --- |
| 一元 Remote | `ctx.remote.session.page(...)`（`packages/api/session-controller/src/client/transport.ts:270-277`）；`ctx.remote.settings.describe()`（`packages/client/ui-settings/src/client/settings-mirror.ts:176`） | 缓存 = 客户端 mirror（`createSnapshotStore`）；失效 = 转发事件 + `connection/reset`；重连 = 显式重取基线。允许缓存，但只允许服务端驱动失效 |
| Remote stream | 宿主 `@Remote({ mode: 'stream' })`（`packages/api/session-controller/src/index.ts:444`、`:423`；`packages/client/ui-session-status/src/index.ts:88`）；客户端 `ctx.remote.$stream`（`packages/client/ui-session-status/src/client/read.ts:36-46`） | 缓存 = 域所有者；失效 = 流帧本身；重连 = 重开新 generation，**新代必须以 opening baseline 开始** |
| 快照流 + 事件失效 | 控制快照流（`transport.ts:118-137`）+ `ctx.remote.$on('api-session/added' \| 'removed' \| 'status' \| 'activity' \| 'error')`（`packages/api/session-controller/src/client/index.ts:127-141`） | 快照流管投影、转发事件管列表行；两者都无客户端 TTL |
| Host 投影 DTO | `packages/api/session-controller/src/client/sessions/projection-store.ts:1-14`（"the host is the only computation site"）、`manager.ts:627-645` | 服务端算完整值，客户端按 key 存整值；`sequenced` 行 higher-seq-wins，`cached` 行永远让位（`:159-182`） |

### 5.2 快照流机制

- 帧形状由域定，`isSnapshot` 判别 baseline / delta（`packages/api/gateway/src/client/snapshot-stream.ts:12-23`）。
- generation 语义：**每代恰好一个 opening snapshot**；第二个 snapshot、或 snapshot 之前的 update 都抛 `gateway/internal` 协议违规（`:76-87`）。
- 丢弃过期帧：`item.generation !== generation` → `snapshotSeen = false`（`:72-75`）；`RemoteStream` 侧 `revision !== this.revision` 即 break（`packages/api/gateway/src/client/remote-stream.ts:121,134`）；`accept()` 只在域成功应用后调用（`:82`）。
- 断线重连**由流自身驱动**：carrier 失败后等 `connection.generation` 变化再重开（`:139-157`、`:175-218`），重开即重新 `open(signal)`、服务端重发基线；客户端无定时器。非 carrier 失败 → `options.failed`（`:90-92`）。

### 5.3 `packages/client/store` 与 `connection/reset`

- `dsh-client-store` 是框架中立原语库、**不是服务**（`package.json` 无 `dsh` 字段；`createSnapshotStore` `src/client/index.ts:132`、`defineStore` `:246`）。持久化是 localStorage（`:168-192`），宿主实际用途**全是 UI 偏好**（`packages/client/ui-workspace/src/client/stores.ts:98`），README 明确「无跨设备同步」；包内无 `connection/reset` 耦合。它是 shell 预置 platform module（`packages/client/web/src/platform.ts:13-22`）→ 树外可运行期 import，但缓存语义 / 失效必须自己写。
- `connection/reset` 消费方：`packages/client/ui-settings/src/client/index.ts:44`、`packages/api/session-controller/src/client/index.ts:143-152`、`packages/host/device-hub/src/client/index.ts:100,106`、`packages/computer-use/cua/src/client/mount.ts:98,124` 等。订阅方式 `ctx.on('connection/reset', fn)`，键类型来自 declaration merging（`packages/client/connection/src/client/index.ts:25-31`），树外只需 type-only import。

### 5.4 写路径先例

- Remote 一元写：`ctx.remote.settings.mutate(ns, ops, expectedRevision)`（`packages/client/ui-settings-models/src/client/operations.ts:87`）、`credentials.set/unset`（`:79-83`）。
- 写后返回**带新 revision 的新视图**（`packages/api/settings-controller/src/index.ts:59`、`:210-217`）；客户端把答案直接折进缓存、不再回读，并作废在飞读（`packages/client/ui-settings/src/client/settings-mirror.ts:139-152`）。其他客户端失效走宿主 emit `settings/document-updated(ns, revision)` → 转发 → `$on` → `mirror.load()`（`packages/settings/settings/src/index.ts:319,340`）。
- exact Fetch 只用于非 Typert 通道（`packages/client/ui-deliverables/src/client/present-open.ts:137` 等）。**没有「写后返回失效令牌」的先例**。
- 乐观并发 `expectedRevision`（`undefined` = 不设防，`packages/api/settings-controller/src/index.ts:115-125`、`:156-161`）；冲突以错误码作**返回值**（`packages/client/ui-settings-models/src/client/operations.ts:88-91`）；取消 = 末位 `signal` → `RemoteError('gateway/cancelled')`（`packages/api/settings-controller/src/index.ts:173-181`）；**无通用幂等键**，只有语义级幂等（`packages/client/ui-settings-models/src/client/operations.ts:43`）。

### 5.5 树外可复用边界

| 机制 | 判定 | 依据 |
| --- | --- | --- |
| `ctx.on('connection/reset')` | 可复用 | cordis Events 键，宿主多插件消费 |
| `dsh-client-store` 运行期 import | 可复用 | platform module（`packages/client/web/src/platform.ts:13-22`），但只该存 UI 偏好 |
| `ctx.remote` 一元 / `$stream` / `$on` | 需实验 | 服务存在；`$stream` / `$on` 还要求 `interactions === 'answer'` |
| 运行期 import `@deepseek-ai/dsh-api-gateway/client` | 需实验 | 树内先例 `packages/client/ui-session-status/src/client/read.ts:3` |
| 宿主 `sessions` / `remoteAccess` / `resources` / `useProjection` 座位 | 不可复用 | 域专属；`projection-store.ts:1-14` 明确 no client-side domain folding |
| 新增转发事件 | 不可复用 | `packages/api/remotes/src/remote-events.ts:29-64`，`as const satisfies`，同时是 `$on` 合法键集 |

### 5.6 同步通道的可行路径

1. **自有 Remote stream（宿主首选形态）**：宿主 `@Remote({ mode: 'stream' })` + 客户端 `ctx.remote.$stream` + `RemoteSnapshotStream`，每代 opening baseline，断线自动重开（先例 `packages/client/ui-session-status`、`packages/host/device-hub` 的 followPresence、`packages/computer-use/cua/src/client/session-apps-resource.ts:47`）。
2. **`connection/reset` 重连重取基线**：免费（`packages/client/ui-settings/src/client/index.ts:44`）。
3. **宿主服务订阅**：`ctx.remoteAccess.whenAccess(...)` + `scope.resources.register`（`packages/host/device-hub/src/client/index.ts:94-107`）——树外可用性需实验。
4. **轮询**：仅开发 / 本地通道有先例（`packages/client/hmr/src/index.ts:140`），无数据轮询先例 → 只作兜底。
5. 转发事件：不可用。6. 自有 exact 路由 + 显式重取：现状保留。

## 6. 已定决策（取代原「初步设计方向」）

完整决策记录见 [ADR-0013](../adr/0013-rpc-primary-face-zero-abstraction.md)、[ADR-0014](../adr/0014-read-face-invalidation-token.md) 与 [ADR-0004](../adr/0004-runtime-cordis-service-base.md) 的 #197 修订；实施拆成三张串行票（#198 守卫与依赖面 → #199 `src/dsh/host/` → #200 `src/dsh/client/` 与 `src/control/` 的 RPC 适配器）。摘要：

1. **RPC 主面 + 零抽象**：服务端在 Typert 接口上实现双兼容 handler，REST 是同一 handler 的手写薄包装；不新增自己的抽象层。handler 宿主无关（落 control），factory 在连接器（`src/dsh/host/`）把它装成 Typert 形状并同时供 REST wrapper 复用。
2. **两个面入口形状不同**：RPC 恰好两段 `<namespace>/<method>`（过程入口），REST 保留九条 exact 路由（资源入口）；不互相派生、不维护映射表。
3. **失败沿用 Typert 形状**：handler 保持宿主无关的域失败形状（拒绝与报告是数据，硬失败是 control 的域错误），连接器 factory 在 RPC 边界翻译成 `RemoteError`；REST wrapper 沿用既有状态映射，RPC 面原样上 wire。
4. **锁包不锁服务**：可以静态 import protocol（进 `peerDependencies`），但服务一律 `ctx.get('typert')` / `ctx.get('remote')` 读，缺席时 REST 面照常工作。
5. **待遇由形参决定**：第一刀只声明具名业务参数 + `cwd` + 末位 `signal`；不声明流控与条件请求形参，因此不获得对应待遇（不支持流控就没有 REST 对价节点，记为实现缺陷）。
6. **读面失效令牌**：服务端权威的 revision / 代际令牌，覆盖完整输入空间，弱验证器风格，**不做内容哈希**；接缝算一次、两面投影同一值——REST 做条件请求（`ETag` / `If-None-Match` → 304），RPC 只把令牌随结果透传。写面不设令牌。
7. **同步不做但留位**：留位写成可检查验收——`parameters` / `cancellation` / `mode` 不被写死，后续加形参不需要改接缝形状。
8. **客户端选面**：能力探测（`ctx.get('remote')`，不写进 `inject`）+ 调试口（URL 参数 / 连接器 config）+ 成本权重输入接缝；不提供用户可见的「切到 REST」设置；第一刀只有调试口驱动权重，不读浏览器网络信息 API。
9. **不造旁路**：事实不利就停在研究、如实记不可行；不内联、不伪造、不硬造等价物。
10. **边界**：写面 endpoint 清单归 #177，读面投影 DTO 归 #179；`src/client/` 页面层不动；`ControlClient` 冻结成员不动。

## 7. 待实验（真实 DSH）

1. 树外行加可选服务读法后若一度 pending，boot audit 是否只 warn（`packages/client/web/src/boot-client.ts:110-120` 仅 required 名单报错）。
2. 手写 strict codec 的 `create()` 返回非 zod 对象时，宿主 `decode()` / `assertJsonValue` / `encodeRpcResult` 是否完全容忍（`packages/api/gateway/src/index.ts:1657-1680`）。
3. 服务若是 `ctx.provide` 的 plain object 而非 Cordis Service，`originalOf`（`:1558-1561`）与 binding 的 `service` 身份是否成立。
4. `ctx.typert.register` 用包名 `dsh-agent-atelier` 与未来 loader 认领的冲突面（当前不导出 `./typert`，无冲突）。
5. 走 `ctx.get` 路线后 `package.json` 的 `dsh.client.inject` 是否仍需追加 `@deepseek-ai/dsh-api-gateway`。
6. `@deepseek-ai/dsh-error`（protocol 的传递类型依赖）是否需要进 `devDependencies`。
