# 独立宿主的 Vite dev/构建两态承载与 e2e 无人值守形态（研究）

> 日期：2026-12-19。研究票：#168（地图 #162「客户端 Vite 构建与源映射修复 + 独立编辑器宿主规格」）。
> 范围：一个不依赖 DSH 宿主的本地 Node 宿主，能否用同一份 Vite 配置同时承载「dev 直接跑真实客户端源码（原生 ESM / HMR / 源映射）」与「生产 / e2e 跑 `vite build` 产物」，把当前依赖 DSH chunk 通道的客户端（`window.__ModuleLoader__`、`require.async`、平台模块）在无 DSH 宿主下跑起来；以及宿主的进程 / 安全形态与 Playwright e2e 参考形态。
> 性质：**可行性实测 + 推荐形态**，不是裁决。研究票 #168 之外的取舍（宿主放哪、是否随包发布、e2e 是否进 `check`、主题 token 归属）留给后续规格。
> 方法与环境：Node v24.22.3、pnpm 11.28.5、Vite 8.3.4（Rolldown）、`@vitejs/plugin-react` 6.1.2、React 19.3.1、Vitest 5.0.5；DSH vendor 检出 HEAD `181d6850ad`（`0.3.0-rc.3`）。实验源码写在 worktree 的 gitignored `.probe/vite-exp/`（脚本与产物不入库，结束前删除），测试夹具在 `.probe/vite-exp/fixture/`；实验中的 Vite 配置通过 alias 指向 worktree 的真实 `src/`，用主工作区已安装的依赖只读运行。未改 `src/`，未跑 `pnpm run check`。**真实无头浏览器未跑通**：本沙箱没有浏览器二进制、`cdn.playwright.dev` 连接超时、`ldconfig` 里没有 `libnss3`（见 §5.4、§7）。因此浏览器内点击、HMR 文件改动传播、DevTools 源映射显示都未实测；文中逐项标了「已验证 / 推断与建议」。

## 0. 结论摘要

1. **客户端对 DSH chunk 通道的依赖是「构建包装 + 一个 seam 文件」，不是散落在源码里的运行时依赖。** 源码图里没有任何 `window.__ModuleLoader__` 或 `require.async` 调用，也没有 `require(...)`；DSH 格式只出现在 `scripts/build-client.mjs` / `scripts/build-chunks.mjs` 生成的包装里，以及被构建期整段替换的 `src/dsh/client/chunk-loader.ts`（`scripts/build-client.mjs:130-147`）。因此 Vite 侧不需要模拟 DSH 模块表，只需要把 `chunk-loader.ts` 这个 seam 接到真实 chunk 源码的动态 `import()` 上。
2. **推荐形态：一个本地 Node 服务自己持有端口，Vite 以 middleware mode 挂进来；同一个 Vite 配置同时服务 dev 与 build。** 实测 `createServer({ appType: 'custom', server: { middlewareMode: true, ws: { server: httpServer } } })` 加上一个 `resolveId/load` 虚拟模块插件即可：(a) dev 直接服务真实 TSX 源码、HTML 被注入 `/@vite/client` 与 React Refresh preamble；(b) 构建输出把 editor / list / registry 保留为三个独立的懒加载 ESM chunk；HMR WebSocket 与 HTTP 共用同一随机端口，客户端能收到 `{type:"connected"}`。
3. **Vite 8 的 middleware mode 不拥有 HTTP 服务。** `server.listen()` 会抛 `Cannot call server.listen in middleware mode`（`node_modules/vite/dist/node/chunks/node.js:25149-25151`），`printUrls()` 也会抛（同文件 `:24984-24987`）。宿主必须自己 `httpServer.listen(0, '127.0.0.1')` 并从 `httpServer.address().port` 取实际端口；HMR 若不给 `server.ws.server`，Vite 会另起固定 24678 端口的 WebSocket 服务（`node.js:17285-17286`、`:24584-24606`），随机端口会话里不可取。Vite 8 的 `server.hmr.*` WebSocket 选项已废弃，改用 `server.ws.*`（`node.js:2823`；官方 server-options 文档）。
4. **平台模块：standalone 只需要 `react` 与 `react/jsx-runtime`（宿主入口另用 `react-dom/client`），当前源码不 import zustand。** 不要照搬 DSH 的「React 作为 external、由宿主 seed 提供」——那会让独立构建出去找不存在的模块表。Vite 默认把 React 预打包 / 打进共享 chunk：实测构建后 list 与 registry 动态 chunk 都从 main 的 `index-*.js` 导入 React 运行时，editor chunk 完全 react-free，天然单例。`resolve.dedupe` 作为 monorepo / 链接包场景的保险。
5. **两个与 Vite 无关但会挡住「真实客户端跑起来 / e2e 干净」的事实。** (a) 页面 CSS 消费 43 个 `--dsw-*` / `--dsh-*` 主题 token，客户端自身不定义；vendored DSH `ui-theme` 的 CSS 找出 35 个，另有 3 个 `state-*-bg` token 在 DSH 树里也没找到定义，剩下 5 个是组件局部 / 带兜底值；独立宿主需要自带一层 token 样式。(b) 项目根解析从 `cwd` 向上找最近的 `.git`（`src/catalog/roots.ts:25-39`），临时工作区若放在某个 git 仓库内部又没有自己的 `.git` 标记，会被解析成祖先仓库根（实验中就发生了）；同时要设 `DSH_HOME` / `DSH_AGENTS_HOME`（`src/catalog/roots.ts:16,18,46,54`）把用户级根隔离到临时目录，否则会读真实用户 agent，写操作也可能碰到真实文件。
6. **宿主控制面可以完全脱离 DSH 运行在 Node 24 源码上。** Node v24.22.3 直接 `import` 本仓 `.ts` 源码成功（类型剥离，无需 `tsx` / 先构建）：实验用 `src/providers`、`src/catalog`、`src/control`、`src/dsh/host/wire.ts` 组装出真实 `ControlCore` 与 `dispatchControlRequest`，经 HTTP 完成 `GET /agent-atelier/state?cwd=…` 与 `POST /agent-atelier/compose`（返回了真实 agent 文档）；`/prompt-preview` 在未注入 preview 时按 wire 既有语义返回 503（`src/dsh/host/wire.ts:199-202`）。全程没有 import 任何 `@deepseek-ai/*`。
7. **e2e 推荐 Vitest runner + `playwright` 库（与 DSH 同构），命名为 `*.e2e.ts`，单独 `pnpm test:e2e`。** Vitest 5 默认 include 是 `**/*.{test,spec}.?(c|m)[jt]s?(x)`（`node_modules/.pnpm/vitest@5.0.5…/vitest/dist/chunks/defaults.B1FCaFfh.js:5`；本仓 `vitest.config.ts` 未覆盖 include），所以 `.e2e.ts` 不会进 `pnpm test`；DSH 自己的浏览器 e2e 也是 Vitest + `playwright` 库（`vitest.web.config.ts:30,37-39`、`apps/web/package.json:61`、`apps/web/tests/client-style-scope.e2e.ts:45-52`）。浏览器安装是本机 e2e 的最大环境风险：官方 `playwright install chromium` 依赖下载与系统库，本沙箱实测被卡住（§5.4）。
8. **源映射：dev 态 Vite 对转换后的 TSX 返回内联 base64 map；build 态需显式 `build.sourcemap: true`，每个 JS 产物旁出 `.map`。** 两态都带 `sourcesContent` 与原始 `src/client/...` 路径；实测用 `@jridgewell/trace-mapping` 把构建产物里的生成位置还原到了 `src/client/ui-react/editor-mount.tsx:96`。验证脚本可直接解码 map 断言（§3.3、§5.5），不依赖浏览器 DevTools。

## 1. 现状：客户端依赖的 DSH 面到底在哪

### 1.1 源码图（已验证事实）

客户端源码只包含普通 ESM / TSX：

- 公共入口 `src/client/index.ts:2-17` 导出 `AgentControlPage`、`AgentControlIcon`、双语字典与译者座位构造函数；DSH 的 slots 注册面在另一个文件 `src/dsh/client/index.ts:127-161`（`inject = ['slots','locale']`，`apply(ctx)` 里注册侧栏行与 main 面板）。standalone 不应 import `src/dsh/client/index.ts`，直接 import `src/client/index.ts` 即可。
- 浏览器代码里的裸 import 只有 `react`、`react/jsx-runtime`（automatic runtime 合成）、`@codemirror/*` / `codemirror`、`@tanstack/react-table`；`zustand` 在 `src/`、`test/` 中没有任何 import。DSH 当前 pin 的 `PLATFORM_MODULES` 也不含 zustand（`.vendor/deepseek-harness/packages/client/web/src/platform.ts:13-17`）。
- 唯一的 DSH 加载通道 seam：`src/dsh/client/chunk-loader.ts:1-27`。源码体只给类型与形状，三个函数都直接 `throw`；注释明确「构建后的主 bundle 里由 `scripts/build-client.mjs` 换成 `require.async('./client.<name>.js')`」。消费方是 `src/client/ui-react/editor-mount.tsx:17,45`、`src/client/ui-react/registry-mount.tsx:15,53`、`src/client/features/page.tsx:37,53`。
- 三个 chunk 的源码入口导出：`src/client/chunks/editor/index.ts:250`（`createDocumentEditor`）、`src/client/chunks/list/index.tsx:95`（`AgentListView`）、`src/client/chunks/registry/index.tsx:15-16`（`ModelRegistryView` / `PromptRegistryView`）。它们**会**在运行期 import `../../../control/index.ts`（如 `evaluateAgentQuery`、`errorMessage`、`isReadOnlyModelEntry`），所以 standalone 的 Vite 图会在主壳与懒 chunk 之间拆出共享的 control 代码（实测产出了 `control-*.js`）；这与 DSH 产物里 chunk「各自封口、只依赖 React」的约束不同，但懒加载重库（CodeMirror / TanStack）不受影响。
- 页面唯一的 HTTP 入口是 `AgentControlPage` 内部创建的 `createHttpControlClient()`（`src/client/features/agent-control-page.tsx:35`；实现见 `src/control/http-client.ts:29,46,59-65`），默认相对地址 `agent-atelier`，GET 带 `?cwd=`，POST 带 `content-type: application/json` 与 `x-dsh-agent-atelier: 1`。它不接收 DSH 的 slots/ctx。
- 样式由 `src/client/features/agent-control-page.tsx:11` 的 `import * as pageStyles from './styles.css'` 引入，`useEffect` 里调用 `pageStyles.ensure?.()`（`:40`）；`src/client/features/styles.d.ts:1-9` 说明只有发布构建会提供 `ensure`，走原生 CSS 管线时它缺席。

### 1.2 DSH 加载契约（对照用，已验证事实）

| 事实 | 来源 |
| --- | --- |
| chunk 文件名规则 `^client\.[name]\.js$` | `.vendor/deepseek-harness/packages/client/modules/src/chunks.ts:14` |
| 主 bundle 与 chunk 用 `window.__ModuleLoader__.load({ id, chunk?, factory, deps?, provides? })` 注册；工厂接收 `require` | `scripts/build-client.mjs:157-179`、`scripts/build-chunks.mjs:39-57`；DSH `packages/client/modules/src/client/system.ts:252-282` |
| `require.async('./client.<name>.js')` 解析为同包 chunk，并按 `CLIENT_CHUNK` 规则校验；相对 specifier 走 chunk，非相对走 `import()` | `system.ts:510-530`、`:540-601`、`:633-649` |
| chunk URL 从包的 `client.<name>.js` 单资源 URL 派生；chunk 自身是 classic script，执行时向 `__ModuleLoader__` 注册 | `system.ts:91-108`；`scripts/build-chunks.mjs:1-21` |
| DSH 的 React 由平台 seed / `ui-react` 提供，chunk 把 `react`、`react/jsx-runtime` 设为 external (`REACT_EXTERNALS`) | `scripts/jsx-runtime.mjs:24-29`、`scripts/chunk-build.mjs:36-48` |
| DSH Web 前端自身用 Vite 构建（`apps/web`），有 `sourcemap: true`，并在裸 Vite dev 下直接拒绝启动（要求由 `dsh web` 注入 `window.__DSH_BOOT__`） | `.vendor/deepseek-harness/apps/web/vite.config.ts:12-14,48-55,173-177` |

### 1.3 standalone 入口需要的适配（已验证源码事实 + 实验）

`AgentControlPage` 需要两个 props（`src/client/features/agent-control-page.tsx:26-31`）：

- `scope: ScopeSource`：`ScopeSource` 只读 `{ readWorkspaces(), readSessions(), storage? }`（`src/client/ui-core/workspace-scope.ts:52-56`）。首帧范围由 `bootstrapScopeChoice` 推导：记忆的 sessionStorage 选择 → 当前会话 cwd → 最近活跃工作区 → 用户全局（`src/client/ui-core/scope-bootstrap.ts:29-31`；推导细节 `workspace-scope.ts:198-231`）。**要让它把 `cwd` 发给控制 API，适配器必须暴露一个含工作区行的快照，或预置 sessionStorage 记忆值**；否则范围是用户全局（`cwd` 缺省，由宿主自己的默认行为决定）。
- `t`：一个 `AtelierT<AtelierKey, AtelierDict>` 座位。standalone 可以实现 `AtelierLocaleFace` 的最小面：`register(namespace, locale, dict)` + `bind(namespace)`（`src/client/locales/index.ts:34-39,46-51,60-62`），用 `zh` / `en` 字典自己拼译者（占位符替换口径与 `test/support/i18n.ts:14-27` 相同），完全不需要 DSH locale 服务。

实验入口用查询参数 `?workspace=<绝对路径>` 构造一个「单工作区行 + phase ready」的 `ObservableSnapshot<WorkspaceListLike>`（`src/dsh/client/observable.ts:10-13` 的 `{getSnapshot, subscribe}` 形状），并实现了上述最小 locale 服务；页面模块的加载与页面 API 都通了（§2.2）。**注意**：若把 `workspace` 放进页面 HTML 或查询参数，这是实验手段；真实宿主应决定由服务端注入配置还是查询参数（见 §6 待裁决）。

## 2. Vite dev 侧：middleware mode + 虚拟 loader（已验证）

### 2.1 形态

实验配置的核心只有插件 + `@vitejs/plugin-react` + 普通 server / build 配置；指向 worktree 源码的 `@atelier-src` alias 是为了让实验根目录留在 `.probe/`，真实实现把 Vite root 放到包根时可省掉。

```js
// 插件：把 chunk-loader.ts 这个 seam 换成真实 chunk 的动态 import()。
const CHUNK_LOADER = path.join(SRC, 'dsh/client/chunk-loader.ts')
const VIRTUAL_ID = '\0virtual:atelier-chunk-loader'
function atelierChunkLoader() {
  return {
    name: 'atelier-standalone-chunk-loader',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '@atelier-chunk-loader') return VIRTUAL_ID
      if (importer !== undefined) {
        const resolved = source.startsWith('@atelier-src/')
          ? path.join(SRC, source.slice('@atelier-src/'.length))
          : source.startsWith('.') ? path.resolve(path.dirname(importer), source) : undefined
        if (resolved === CHUNK_LOADER) return VIRTUAL_ID
      }
      return null
    },
    load(id) {
      if (id !== VIRTUAL_ID) return null
      return [
        "export const loadEditorChunk = () => import('@atelier-src/client/chunks/editor/index.ts').then((m) => ({ createDocumentEditor: m.createDocumentEditor }))",
        "export const loadListChunk = () => import('@atelier-src/client/chunks/list/index.tsx').then((m) => ({ AgentListView: m.AgentListView }))",
        "export const loadRegistryChunk = () => import('@atelier-src/client/chunks/registry/index.tsx').then((m) => ({ ModelRegistryView: m.ModelRegistryView, PromptRegistryView: m.PromptRegistryView }))",
      ].join('\n')
    },
  }
}
```

`resolveId` 按「解析后的绝对路径 == chunk-loader.ts」匹配，而不是按文件名正则，避免误伤；`load` 用字面量动态 `import()`，Vite 才能把它当真正的懒加载边界并在 build 里拆 chunk。返回里显式挑选导出名是一种写法，更稳的是把动态 `import()` 的模块命名空间原样返回（契约是结构性的，导出名由类型与构建测试钉住），避免在 Vite 配置里再抄一份导出名映射。

### 2.2 dev 实测（已验证）

实验进程：`node host.mjs`（Node v24.22.3）用 `createServer({ configFile, appType: 'custom', server: { middlewareMode: true, ws: { server: httpServer } } })`；HTML 由宿主读模板后 `vite.transformIndexHtml(url, template)` 注入；控制 API 路由在 Vite middleware 之前处理。结果：

| 项 | 实测结果 |
| --- | --- |
| 监听 | `httpServer.listen(0, '127.0.0.1')` → 随机端口（如 44950），ready JSON 行 `{ready:true,mode:'dev',url,port,workspace}` |
| `GET /` | 200；HTML 含 `/@vite/client` 与 `/@react-refresh` preamble（`index.html` 的 title/root 保留） |
| `GET /src/main.tsx` | 200；import 被改写为 `/@fs/.../src/client/index.ts`、`/.vite-cache/deps/react-dom_client.js?v=...`、`/.vite-cache/deps/react_jsx-dev-runtime.js?v=...` 等 |
| `page.tsx` 转换结果 | `import { loadListChunk } from "/@id/__x00__virtual:atelier-chunk-loader"`；原相对 import 被插件接走，未落到会 throw 的源码实现 |
| 虚拟 loader | 200；内容为三条 `import("/@fs/.../src/client/chunks/{editor,list,registry}/index.ts(x)")` |
| editor chunk 源 | 请求其动态 import 的 URL → 200，约 44 KB 转换文本 |
| HMR WebSocket | 客户端 `socketHost` 为 `${null || importMetaUrl.hostname}:${hmrPort || importMetaUrl.port}/`（`hmrPort` 为 null，即走页面同源端口，`node_modules/vite/dist/client/client.mjs:935-948`）；Node WebSocket 用 `vite-hmr` 子协议连接 `ws://127.0.0.1:<port>/?token=...` 成功，收到 `{"type":"connected"}` |
| 控制 API | `GET /agent-atelier/state?cwd=<fixture workspace>` 返回快照：agents = `['demo:project-agents','default:bundled']`、无 diagnostics；`POST /agent-atelier/compose {agentName:'demo',cwd}` 返回真实文档（cwd 与 path 均指向 fixture workspace） |
| 优雅退出 | `SIGTERM` → `vite.close()` + `httpServer.closeAllConnections?.()` + `close()`；子进程退出 `{code:0,signal:null}` |

### 2.3 为什么不需要 `window.__ModuleLoader__` / `require.async` 的垫片

三种可行通道的比较（已验证 / 推断）：

| 选项 | 做法 | 结论 |
| --- | --- | --- |
| A. 虚拟模块 / 插件替换 `chunk-loader.ts`（推荐） | 如 §2.1；源码仍 import 相对路径 `../../dsh/client/chunk-loader.ts`，解析期截获 | **已验证可行**。不新增源码文件、不动 DSH 构建产物与 `test/client-build.test.ts`；动态 import 同时满足 dev 懒加载与 build 拆 chunk |
| B. alias 到另一份实现文件 | `resolve.alias` 把 chunk-loader 指到例如 `host/chunk-loader.vite.ts` | 可行但需要新增一个只在 standalone 使用的文件，alias 需按精确路径或不易误伤的正则；容易与 DSH 构建期的 seam 漂移。若 alias 直接写成虚拟 id，仍要插件提供 load，等价于 A |
| C. 改 `chunk-loader.ts` 源码为 `import()` 实现 | 让源码自身在 Vite 下可用 | **不建议**。DSH 构建靠整段替换该模块（`scripts/build-client.mjs:138-145`），改为源码 import 后要为 TS CJS 转译的 `import()`、chunk 契约与构建测试另做处理，等于同时改两条发布链 |
| D. 模拟一个 `window.__ModuleLoader__` + `require.async` 的运行时，再加载 DSH 格式的 `lib/client*.js` | 在宿主页面先装模块表，用 script 标签加载构建产物 | 只有「要在 Vite dev 下预览/调试 DSH 格式构建产物」才需要；本票的目标是 dev 跑**源码**与 build 跑**Vite 产物**，源码没有这些调用，无需承担 DSH 模块表的 queue/live、依赖图、隔离、chunk 到达与版本失效语义（`system.ts` 约 766 行） |

补一条事实：`src/dsh/client/chunk-loader.ts` 的源码实现是故意 throw（`chunk-loader.ts:15-26`）；若哪个入口忘了接 seam，UI 会在 `useAbortableLoad` 的错误态显示「加载失败 + 重试」，而不是静默白屏。这既是安全网，也提醒测试要覆盖到 chunk 真正加载成功。

### 2.4 平台模块单例与 external / dedupe（已验证 + 解释）

- **dev**：Vite 的依赖预打包把 `react`、`react-dom/client` 收进 `.vite-cache/deps/*.js?v=…` 单份（实测 main 的 import 均指向同一批 `?v=` 文件），源码中的动态 chunk 也走同一个模块图；`react/jsx-runtime`（dev 下是 `react_jsx-dev-runtime`）由 `@vitejs/plugin-react` 的 automatic runtime 统一解析。
- **build**：不要把 React 设成 external。实测构建里 `list-*.js` 与 `registry-*.js` 分别 `import { a as require_react, n as require_jsx_runtime, ... } from "./index-C2mirtUe.js"`，即从主 ESM chunk 共享 React；`editor-*.js` 不 import React。主 `index-*.js` 的 sourcemap `sources` 中不含任何 `@codemirror` / `@tanstack` 路径（对应依赖只在各自懒 chunk 的 map 里），说明重库没有被提前拉进主壳。
- **dedupe**：配置里加了 `resolve.dedupe: ['react', 'react-dom', '@codemirror/state', '@codemirror/view']`。官方语义是「有重复副本（hoisting / monorepo linked packages）时强制从项目根解析同一份」（Vite shared-options 文档）。本仓 `prototype/settings-ui/vite.config.ts:8-12` 早就因为 `@codemirror/state` 的 `instanceof` 跨副本失败而 dedupe 过 codemirror 两个包；本实验没有单独制造重复副本去证明它必需，属**保险性配置**。
- **zustand**：当前 `src/client` 没有 import（grep 全 `src/`、`test/` 为空）；DSH 平台清单也不含它。如果未来引入，正常源码 import 即进入同一 Vite 图，单例由同一规则保证，不需要平台外部化。
- **`react/jsx-runtime`**：automatic JSX 由插件统一处理；只要所有 TSX 走同一套 Vite 插件，就不存在「哪份代码把第二份 jsx-runtime 内联进来」的问题（DSH chunk 构建里有专门的 external 与探针测试，正因为那边是独立构建、没有 bundler 共享图；standalone 不需要复制那套 external 约束）。

### 2.5 CSS、主题 token 与构建警告（已验证）

- Vite 原生处理 `styles.css`：dev 注入 style，build 抽出独立 CSS 文件并从 `index.html` 链接（实验产物 `index-*.css`，约 75 KB 未压缩）。`pageStyles.ensure?.()` 在 Vite 下恒为 undefined，是 no-op。
- build 时 Rolldown 报一条非致命警告：`IMPORT_IS_UNDEFINED` — `Import 'ensure' will always be undefined because there is no matching export in '../../src/client/features/styles.css'`（来自 `src/client/features/agent-control-page.tsx:40`）。不影响产物；若想消除，可在源码侧把 `ensure` 的访问改成更弱形状，或用插件处理 CSS 模块，但那是后续实现取舍。
- **主题 token 缺口（重要）**：`src/client/features/styles.css:25-32` 明确「配色不在这里声明：所有规则直接消费宿主在 body 上发布的 `--dsw-*` 别名 token，字体与滚动条消费 `--dsh-*`」。脚本统计（去注释后 `var(--…)`）显示该文件使用 **43 个** token；vendored `.vendor/deepseek-harness/packages/client/ui-theme/src/styles/*.css` 中能找到定义的有 **35 个**；`--dsw-alias-state-success-bg` / `-warn-bg` / `-error-bg` 三个在该 DSH checkout 里也未找到定义；`--region-rail`、`--head-reserve`、`--list-width`、`--splitter-w`、`--models-list-w` 是组件局部设置或带 CSS 兜底值（`styles.css:252,455-487,591`，`page.tsx:524`，`model-links.tsx:220`）。结论：**只加 Vite 配置不会让客户端样式完整**；standalone 宿主必须提供 DSH token 表（例如从 `ui-theme` 样式派生 / 复制一份最小 token 层）或自带主题。原型的 `prototype/settings-ui/styles/dsh-theme.css` 是另一套 `--dsh-*` 原型变量，覆盖不了真实客户端直接用的 `--dsw-alias-*`（脚本比对 43 个里只撞上 2 个），不能直接当 standalone 主题。
- 其他外观依赖：字体 token 未定义时回退浏览器的初始字体（不致命）；颜色/背景/圆角大量走 `var()`，没有 token 时对应声明会被丢弃，视觉会明显退化。e2e 若只断言文案/结构/DOM 存在，可与主题解耦；若要截图对比，必须先补 token。

### 2.6 两个 HMR / 监视范围风险（部分已验证，需实现时确认）

1. **Vite 只监视 root 树**：Vite 8 的 watcher 初始化是 `chokidar.watch([root, ...configFileDependencies, ...envFiles, publicDir], resolvedWatchOptions)`（`node_modules/vite/dist/node/chunks/node.js:24850-24855`）。本实验为了让探针不落在源码树里，把 root 设成 `.probe/vite-exp`，源码在 root 外经 `@fs` 取——**这种布局下改 `src/client/...` 不会被 watcher 看到，HMR 不会传播**（未实测文件改动；这是从 watcher 初始化代码推断）。真实实现应把 Vite root 放在包含 `src/` 的包根，或在服务里显式 `server.watcher.add(srcDir)`（需自行承担 HMR 语义），推荐前者。
2. **root = 包根会连带监视大目录**：本仓包根包含 `.vendor/`（DSH 源码树）、`.agents/`（worktrees，含多个副本）等；chokidar 默认忽略 `.git/`、`node_modules/`、`test-results/`、缓存与 outDir，但不会自动忽略 `.vendor` / `.agents`。实现时应通过 `server.watch.ignored`（chokidar 选项）排除 `.vendor/**`、`.agents/**`、`.dsh/**`、`.codebuddy/**`、`.qoder/**`、`lib/**` 等（与 `vitest.config.ts:71-85` 的排除集合同源），否则 dev 启动与文件事件开销大。此项未在实验测量。
3. `server.fs.strict` 默认 true、`server.fs.allow` 默认工作区根（Vite server-options 文档；`node.js:25230-25234`）。root 在包根时源码与 node_modules 通常自动允许（pnpm 虚拟 store 也被 `resolveServerOptions` 自动加入，`node.js:25247-25254`）；实验的 root 在 `.probe` 外，所以显式加了 `fs.allow`。若未来宿主把 root 放到 `host/` 子目录，记得加 `fs.allow` 或 alias。

## 3. Vite build 侧（已验证）

### 3.1 构建入口与产物

同一份 `vite.config.mjs` 既被 `createServer`（dev）加载，也被 `vite build` 使用；`plugins`、`resolve` 共享，`server` 只对 dev 生效、`build` 只对 build 生效。实验命令：

```sh
node /home/gg/dsh-plugin/agents-manager/node_modules/vite/bin/vite.js build --config .probe/vite-exp/vite.config.mjs
```

结果（236 个模块，`build.minify: false` 便于观察）：

| 产物 | 大小 | 备注 |
| --- | --- | --- |
| `assets/index-*.js` | 775,849 B | 主入口，含 React / react-dom / 页面壳；有 sourceMappingURL `/assets/...map` |
| `assets/control-*.js` | 8,261 B | 页面与懒 chunk 共享的 control 运行期小件；被主入口静态 import |
| `assets/list-*.js` | 140,151 B | 动态 import；含 TanStack；从主入口导入 React 运行时 |
| `assets/registry-*.js` | 159,601 B | 动态 import；从主入口导入 React 运行时 |
| `assets/editor-*.js` | 1,155,965 B | 动态 import；CodeMirror；react-free |
| `assets/index-*.css` | 75,400 B | 页面样式 |
| 每个 JS 旁 `.map` | 约 84 KB–2.26 MB | `sourcesContent` 为数组，含原始 `src/client/...` 源文本 |

主入口里三条动态导入是 `import("./editor-*.js")`、`import("./list-*.js")`、`import("./registry-*.js")`（相对 `/assets/`），说明 v1 的懒加载语义在 Vite 产物里保留。产物是普通 ESM + `<script type="module">`，没有 `window.__ModuleLoader__`、没有 DSH chunk 包装，也没有外部 bare import。

### 3.2 与现有 DSH 产物并存

已验证的约束与建议（实现时）：

- **不要把 `build.outDir` 指到 `lib/` 根**。现有 `pnpm run build` 把 DSH 契约产物写到 `lib/client.js`、`lib/client.editor.js`、`lib/client.list.js`、`lib/client.registry.js`（`scripts/build-client.mjs:182-183`、`scripts/build-chunks.mjs:98-101`），而 Vite 默认在 outDir 位于 root 内时构建前清空 outDir（Vite build-options 文档：`build.emptyOutDir`）。并存应选子目录，例如 `lib/standalone/`（落在现有 `.gitignore:2` 的 `lib/` 下，自动忽略；且 `package.json:34-39` 的 `files` 含 `lib`，可自行决定是否随包发布）或独立的 `dist/`（当前 `.gitignore` 没有根 `dist/`，需要新增忽略；仅 `prototype/settings-ui/dist/` 被忽略，`.gitignore:20`）。
- 现有 `prototype` 的 Vite 构建用 `prototype/settings-ui/vite.config.ts` 产出 `prototype/settings-ui/dist/`，与 standalone 配置互不引用，无冲突。
- 产物是带 hash 的 ESM 文件 + HTML；若未来由宿主从固定根路径 `/` 提供，默认 `base: '/'` 即可（实验做法）。若要放到子路径或做可搬移的静态包，需要 `base: './'`（DSH `apps/web/vite.config.ts:162-165` 有先例）；本实验未测相对 base。
- 配置命名：仓库目前没有根 `vite.config.ts`（只有原型与 `vitest.config.ts`）。Vitest 会优先用自己的 `vitest.config.ts`，不会自动加载根 `vite.config.ts`；但将 standalone 配置命名为独立文件（如 `vite.host.config.ts`）能更明确地与单元测试隔离。此点属建议。
- Vite 8 用 Rolldown：`build.rollupOptions` 已改名为 `build.rolldownOptions`（旧名保留为 deprecated alias；Vite migration guide）。本实验未自定义 rolldown 选项，不涉及迁移；若需要 manualChunks 等，按 Vite 8 文档写 `rolldownOptions`。

### 3.3 源映射（已验证）

- **dev**：请求 `/@fs/.../src/client/features/agent-control-page.tsx` 的转换结果尾部含 `//# sourceMappingURL=data:application/json;base64,...`；解码后 `sources: ['agent-control-page.tsx']`、`sourcesContent` 存在、`mappings` 长度 1117。Vite dev 默认对转换后的模块附内联源映射，无需开关（官方 `server.sourcemapIgnoreList` 只决定是否标记 ignoreList，默认忽略 `node_modules` 路径，见 Vite 类型注释 `node_modules/vite/dist/node/index.d.ts:2420-2427`）。
- **build**：显式 `build.sourcemap: true`（Vite 文档：`true` 产出独立 `.map`，`inline` 追加 data URI，`hidden` 保留 map 但不加注释；`node_modules/vite/dist/node/index.d.ts:2882`）。实测每个 JS 旁有 `.map`，每个 js 末尾有 `//# sourceMappingURL=<name>.map`；主 map 38 个 sources（含 `src/client/features/page.tsx`、`src/client/features/agent-control-page.tsx`、`src/main.tsx`），editor/list/registry 的 map 分别含其 chunk 源文件；全部 `sourcesContent` 为数组、`mappings` 非空。
- **映射还原实测**：用 `@jridgewell/trace-mapping`（Vite 安装树内 0.3.31，非根直接依赖）对主 `index-*.js` 中生成行 `editor.mount.loading` 的列做 `originalPositionFor`，得到 `source: '../../../../src/client/ui-react/editor-mount.tsx', line: 96, column: 16`。实验根目录在 `.probe` 下，所以 sources 是相对 root 的很多层 `../`；真实实现 root 在包根时路径会更短。
- **验证方式建议**（不依赖 DevTools）：把「解码 map + 断言生成位置能还原到指定 `src/client/...` 文件与行 + `sourcesContent` 含源码」做成 e2e / 构建测试；dev 从 dev server 取模块文本解析内联 map，build 从静态宿主的 `.map` 读取，两态共用同一个断言函数。运行时浏览器 `pageerror` 栈是否被 headless Chromium 自动还原尚未验证（没有浏览器）；不要把它当成唯一证据。

## 4. 独立宿主进程、安全与自动启动（已验证 + 建议）

### 4.1 服务结构与路由顺序（已验证的参考实现）

实验 `host.mjs`（仅作形态参考，未入库）结构：

1. **构造控制面**：`createAgentProviders()` + 5 个 `createFileSystemAgentProvider`（project-dsh / project-agents / user-dsh / user-agents / bundled，rank 取 `AGENT_SOURCE_RANK`，`src/contract/layers.ts:16-22`）；`createAgentRegistryService`、`createAliasRegistryService`、`createNodeControlFileSystem()`；`createControlCore({...})`。控制核心的依赖面见 `src/control/core.ts:53-86`，DSH 宿主里的同构装配在 `src/dsh/host/core.ts:31-101`。`prompt-preview` 需要真实 DSH 装配树（`src/dsh/host/prompt-preview.ts:32-42`），standalone 不注入 preview，wire 对 `/prompt-preview` 返回 503（`src/dsh/host/wire.ts:199-202`）；其余 7 条路由（state/compose/plan/commit/registry/invalidate/chain）走同一个 `ControlCore` 与 wire 分发器，装配路径齐全；其中只有 state 与 compose 在实验里经 HTTP 实测，plan/commit/registry/invalidate/chain 未逐条实测。
2. **HTTP 处理顺序**：控制 API 路径（`CONTROL_ROUTE_PATHS`，`src/dsh/host/wire.ts:60-72`）→ 读请求体后调 `dispatchControlRequest`（标记头 / content-type / 大小上限由 wire 校验，`wire.ts:142-155`，adapter 只负责读 body 与写 JSON）→ 再交给 Vite middleware（dev）或静态文件（prod）→ `GET /`（dev 时读模板、`vite.transformIndexHtml`）。控制路由在 Vite 前面处理，因此控制响应不带 Vite 的 CORS 头；跨源浏览器预检（带自定义标记头的 POST 必然触发）不会被放行，这对本地开发工具是好事（仍无真正认证，见 §4.4）。
3. **Vite（dev）**：`createServer({ configFile, appType: 'custom', server: { middlewareMode: true, ws: { server: httpServer } } })`；先建 `httpServer`，把 `httpServer` 传给 `ws.server`，Vite 才能在 upgrade 事件上服务 HMR（`node.js:24602-24606`、`:24631-24640`）。
4. **就绪与退出**：`createServer` 完成 → `httpServer.listen(0, '127.0.0.1')` → 输出 ready JSON（含实际端口与 URL）；`SIGTERM`/`SIGINT` 先 `await vite.close()` 再 `httpServer.closeAllConnections?.(); httpServer.close()`，进程正常退出。实测 `{code:0}`。

### 4.2 端口与 `--port 0`（已验证）

- 在 middleware mode 下，**端口完全由宿主自己的 `httpServer.listen(0, '127.0.0.1')` 决定**，不要等待 Vite 分配或 `printUrls()`（两者都会抛，见 `node.js:25149-25151`、`:24984-24987`）。Vite 8 自己的服务器支持 `port: 0`（`httpServerStart` 里对 `startPort === 0` 走 `getAvailableEphemeralPort`，`node.js:14687-14696`），但那是 Vite 拥有服务器时；middleware mode 不适用。
- HMR：`server.ws.server = httpServer` 时，注入的 HMR 客户端里 `__HMR_PORT__` 为 null，连接地址取页面自己的 `hostname:port`（`client.mjs:935-948`）；实测 WS 握手成功、收到 connected。若不给 `ws.server`，middleware mode 会让客户端连固定 24678，并另起一个 24678 的 WS 服务器（`node.js:17285-17286`、`:24584-24606`），不适合多实例 / 随机端口。
- 固定端口时注意 `EADDRINUSE`：`httpServer.once('error')` 必须在 listen 前后接住并以非零码退出；`strictPort` 不是给这个服务器用的。实验只验证了端口 0 与正常退出。
- 本次 ready 信号用的是 stdout 的单行 JSON，人在 stderr 打日志（实验里 Vite 日志也会到 stderr）。e2e 可解析 stdout 行；更好的做法是同时提供编程式 `startHost()` 返回 `{url, port, close}`，让多数测试进程内起停，仅留一条 CLI 测试验证子进程信号与退出。这是建议。

### 4.3 安全边界（已验证的默认值 + 建议）

- **只绑回环**：显式 `127.0.0.1`，不要 `0.0.0.0` / `host: true`。e2e 导航地址也用 `127.0.0.1` 而非 `localhost`（Vite 文档特别提示 localhost 的地址解析/优先级坑）。
- **Vite 自身防线**：`server.allowedHosts` 默认 `[]`（`localhost`、`.localhost` 子域和所有 IP 默认放行；文档与 `index.d.ts:808-829`）；不要设 `true`，否则 DNS rebinding 可读源码（Vite 文档警告）。`server.cors` 默认只允许 localhost / 127.0.0.1 / [::1] 源（`index.d.ts:862-874`），不要改成 `true`。`server.fs.strict` 默认 true、`server.fs.allow` 默认工作区根（文档；`node.js:25230-25234`）；我们实验里为 `.probe` root 显式列了 allow。
- **控制 API 的现状**：wire 要求所有非 GET 请求带 `content-type: application/json` 与 `x-dsh-agent-atelier: 1`（`wire.ts:142-155`），这是对「普通跨站表单/简单请求」的防线，不是认证。宿主没有 auth；任何能访问 loopback 端口的本机进程都能调用 `/state`、`/plan`、`/commit`。URL 里的 cwd 是「扫描起点」软边界：`/state?cwd=/` 可能扫描系统路径上的用户级 / 项目级配置，`/commit` 可以把编辑写入解析到的工作区文件或用户级根（取决于 UI 选择的范围）。**这是独立宿主规格必须裁决的点**：保持 wire 语义（本地开发工具信任本机），还是让 standalone 适配器把 cwd 限制在 `--workspace`（对非该目录下的 cwd 返回错误），并在只读/写入上都做归属检查。本研究只指出边界，不裁决。
- **用户级根的隔离**：默认用户根是 `~/.dsh` 与 `~/.agents`（`src/catalog/roots.ts:46-57`，由 `DSH_HOME` / `DSH_AGENTS_HOME` 覆盖，单测里也有 `DSH_HOME` 环境用途）。独立宿主若不加隔离，会读/写真实用户配置；e2e 的宿主进程必须把这两个环境变量指向临时目录（实验如此，并同时把 `DSH_HOME` 置空目录，结果快照只出现 project-agents 的 demo 与 bundled 的 default）。注意 bundled 根固定为包内 `bundled/`（`src/dsh/host/providers.ts:44-49` 的模式，实验直接挂包内目录），所以快照里始终有 `default` 内置 agent——e2e 断言要预期它，或由宿主提供关闭内置根的选项（未实现，待裁决）。
- **临时工作区夹具**：agent 文档布局是 `<root>/<name>/<name>.agent.md`（`src/providers/fs/source.ts:64-68`；bundled 的 `bundled/default/default.agent.md` 同构），所以工作区夹具建 `.agents/agents/demo/demo.agent.md`（或 `.dsh/agents/...`）即可。项目根 = 自 `cwd` 向上找最近的 `.git`（`src/catalog/roots.ts:25-39`）：实验里 fixture 建在 worktree 内且没有自己的 `.git`，结果项目根被解析到祖先 worktree，`.agents/agents/demo` 根本没被扫到（state 里只有 bundled 的 default，compose 报 unknown agent）；补上 `<workspace>/.git` 标记后立刻出现 `demo:project-agents`。**e2e 应使用 `mkdtemp` 在仓库外创建临时工作区（或 `git init` / 写 `.git` 标记）**，并在 `onTestFinished` 删除。

### 4.4 Node 24 直接跑宿主源码（已验证）

实验宿主是 `.mjs`，但动态 `import()` 了 `.ts` 源码模块：`src/contract/index.ts`、`src/providers/index.ts`、`src/providers/fs/index.ts`、`src/catalog/index.ts`、`src/control/index.ts`、`src/dsh/host/wire.ts`，全部成功（Node v24.22.3 的类型剥离，没有实验告警）。因此开发态宿主**不需要 `tsx` 或先构建 `lib/`**（本仓 `engines.node >= 24`，`package.json:52`）；宿主自己的 `.ts` 也可直接由 Node 运行，但 Node 不做类型检查，需在 tsc 的 include 里（当前 `tsconfig.json:39` 只含 `src`、`test`）。不能用 Node 跑的是 TSX 客户端入口（含 JSX 与浏览器 API），它必须经 Vite。实验未引入任何 `@deepseek-ai/*` 运行期 import；这保持了本仓「包运行期依赖不含 `@deepseek-ai/*`」的守卫前提（`scripts/check.mjs:8` 的 bundle 规则说明）。

## 5. e2e 参考形态（建议；浏览器执行未验证）

### 5.1 Runner 与文件位置

两个可行方案：

| 方案 | 内容 | 优点 | 代价 |
| --- | --- | --- | --- |
| A. Vitest 作为 runner + `playwright` 库（推荐） | `playwright` 只提供 `chromium` API；用 Vitest 的 `it/expect/onTestFinished`；单独 `vitest.e2e.config.ts` | 仓内已有 Vitest 5；断言、过滤、报告一致；DSH 浏览器 e2e 正是此形态（`apps/web/tests/*.e2e.ts` + `playwright`，`vitest.web.config.ts:30`）；无需第二个 runner 与第二套报告 | 截图 / trace / retry 需手工封装；无 Playwright Test 的 fixtures、HTML reporter、trace 开关 |
| B. `@playwright/test` | `playwright.config.ts` + `npx playwright test` | 内置 trace/screenshot/video、retries、`webServer`、HTML 报告、trace viewer | 引入第二个测试运行器与配置体系；与 `pnpm run check` 的 Vitest 语言分离；本仓无 CI，收益打折 |

选型建议留给规格，但先例与仓库现状偏向 A。若选 A，建议：

- 测试放 `test/e2e/*.e2e.ts`（会被 `tsconfig.json:39` 的 `include: ["src", "test"]` 自动类型检查，只要不 import 会声明合并 Cordis 事件的宿主包；若放 `e2e/` 顶层则需另加 include 或放弃 tsc 覆盖）。
- 文件后缀 `.e2e.ts`，Vitest 默认 include 不收集它（`defaultInclude = ["**/*.{test,spec}.?(c|m)[jt]s?(x)"]`，`vitest/dist/chunks/defaults.B1FCaFfh.js:5`；`vitest.config.ts` 未覆盖），所以 `pnpm test` / `pnpm run check` 语义不变。
- 新增 `vitest.e2e.config.ts`：`test.include: ['test/e2e/**/*.e2e.ts']`、`testTimeout` 放大（DSH 用 180s）、`fileParallelism: false`（DSH 同样如此，因端口/工作区/HMR 会互相干扰；`vitest.web.config.ts:30,37-39`）。
- `package.json` 加 `"test:e2e": "vitest run --config vitest.e2e.config.ts"`；不并入 `check`。若 prod e2e 依赖构建产物，可先 `vite build`（一次）或让测试 `beforeAll` 构建到临时目录；不要写 main 工作区。
- 依赖只新增 `playwright`（devDependency）；Vite、plugin-react、React、Vitest 都已在 devDependencies（`package.json:146-154`）。

### 5.2 启动宿主与浏览器（参考流程）

1. **临时工作区**：`mkdtemp(join(tmpdir(), 'atelier-e2e-'))`；写 `<ws>/.git`（或 `git init`）与 `<ws>/.agents/agents/demo/demo.agent.md`；宿主 env 设 `DSH_HOME`、`DSH_AGENTS_HOME` 指向同一临时根下的空目录；`onTestFinished` 关闭宿主、关浏览器、`rm(ws, {recursive:true, force:true})`（DSH 的 `onTestFinished` + `mkdtemp` + `rm` 模式见 `apps/web/tests/client-style-scope.e2e.ts:45-47`）。
2. **宿主**：优先 `startHost({ workspace, mode: 'prod'|'dev', port: 0 })` 编程式返回 `{url, port, close}`；一条独立测试用子进程跑 CLI，断言 stdout ready JSON、`SIGTERM` 退出码 0、以及（可选）端口冲突失败。prod 用静态 `dist`，dev 用 Vite middleware；两者共用同一个控制 API 与测试逻辑（可按 `mode` 参数化）。
3. **页面**：`chromium.launch()`（DSH 同款，`apps/web/tests/client-style-scope.e2e.ts:49-52`），`page.goto(url)`；用 `[data-testid="agent-atelier-page"]`（壳，`src/client/features/agent-control-page.tsx:18,53`）与 `[data-agent="demo"]`（列表行，`src/client/chunks/list/row-view.tsx:53-58`）作为等待锚点。点击行会触发 `compose` 并懒加载 editor chunk，等 `.doc-editor .cm-editor`（`editor-mount.tsx:107` 的容器 + CodeMirror 自身 DOM）可验证 editor chunk 到达与挂载。
4. **懒加载 / 构建态断言建议**：监听 `page.on('request')`，记录 chunk 请求时间线——在页面就绪、未选中 agent 前，list chunk 应已加载而 editor chunk 未加载；点击后 editor chunk 才被请求。prod 中动态 chunk URL 为 `/assets/editor-<hash>.js`，dev 中为 `/@fs/.../chunks/editor/index.ts`（真实实现 root 在包根时为 `/src/client/chunks/editor/index.ts`）。这只是参考，未在浏览器实测。
5. **失败诊断建议**：始终挂 `page.on('pageerror')`、`page.on('console')`（尤其 error / warning）、`page.on('requestfailed')`、`response` >= 400；失败时截图并写 trace（Playwright docs 的 `context.tracing.start({screenshots:true, snapshots:true})` / `trace: 'retain-on-failure'`，以及 `page.screenshot`）；产物放被忽略的目录（例如 `test-results/`，需加 `.gitignore`），避免污染工作树。dev 态额外检查 `vite-error-overlay` 元素是否出现；Vite 8 还有 `server.forwardConsole`（默认在检测到 AI agent 时开启，把浏览器未捕获错误与 console.error/warn 转回服务端，Vite server-options 文档），可把服务端 stderr 一起收进失败诊断。DSH 的浏览器测试用 `watchConsole(page)` 收集控制台，是同类先例。

### 5.3 与现有 vitest/jsdom 单测共存（已验证事实）

- 现有单测由 `vitest run` 收集（`vitest.config.ts` 使用默认 include）；e2e 命名 `.e2e.ts` 后默认不被收集（见 §5.1），无需改现有 include / exclude。
- 单测中的 jsdom 槽位基准（`test/host-client-t-seat.test.tsx`、`test/support/client-host.ts`）通过 `window.__ModuleLoader__` 垫片加载 DSH 构建后的 `lib/client.js`，那是**测试 DSH 加载链路**的既有路径，不应被 standalone 替换；standalone e2e 是另一条「真实浏览器 + 真实 Vite 产物/源码 + 本地宿主」的链。两者共享的应该是业务断言与夹具，而不是加载器 shim。
- 若 e2e 目录放 `test/e2e/`，`tsconfig` 会类型检查它们；`playwright` 的类型只来自 npm 包，不会引入 Cordis 声明合并。若某天 e2e 需要 import 真实 DSH 宿主包做对照，注意 `tsconfig.json:42-52` 已把 `test/host-*`、`test/support/host.ts`、`test/support/client-host.ts` 排除出 tsc（宿主包会声明合并 Cordis Events），届时需同样隔离。

### 5.4 依赖 / 浏览器安装的现实约束（本机实测）

- Playwright 官方安装：`npm i -D playwright`（或 `@playwright/test`）+ `npx playwright install chromium`；系统库用 `npx playwright install-deps` 或 `install --with-deps chromium`（Playwright browsers 文档）；只跑无头可 `--only-shell` 只下 chromium headless shell（文档）。`PLAYWRIGHT_BROWSERS_PATH` 可把浏览器缓存放到自定义目录。
- **本沙箱实测（作为环境风险证据，不构成对 CI 的结论）**：在 worktree `.probe/pw` 安装 `playwright` npm 包时，默认 npm 缓存在 `~/.npm` 只读失败（`EROFS`），改 `npm_config_cache` 到工作目录后安装成功；随后 `npx playwright install chromium` 下载 Chrome for Testing（约 208 MiB，`cdn.playwright.dev`）到 0% 后一直无进展（后台数分钟，`curl -I` 8 秒连接超时），最终放弃；`ldconfig -p` 里没有 `libnss3`，系统缺少 Chromium 所需库，`--with-deps` 需要 root。**因此本环境目前跑不了 Playwright Chromium**；e2e 需要先解决浏览器二进制与系统依赖（预装浏览器 / 容器 / 有网络与 root 的机器），或在规格里明确 e2e 为可选本地 lane。
- 仓库无 CI（`scripts/check.mjs:3-4` 注释说明无 CI、无远端）；浏览器安装不适合塞进 `pnpm run check`。

### 5.5 源映射在 dev 与 build 两态的验证（已验证方法，浏览器部分未验证）

- dev：抓取 dev server 返回的任一 TSX/TS 模块文本，匹配 `sourceMappingURL=data:application/json;base64,...`，base64 解码为 map JSON，断言 `sources` 含目标源文件、`sourcesContent` 存在、`mappings` 非空（实验对 `agent-control-page.tsx` 已做）。
- build：从静态宿主取主入口 `<script>` 的 URL 与同目录 `<file>.map`（或直接读构建目录），解析 map JSON 断言 `sourcesContent` 与 `sources`；再用 sourcemap 解码器对产物中一个已知源码标识符的生成位置做 `originalPositionFor`，断言回到 `src/client/...` 的期望文件/行。实验用 `@jridgewell/trace-mapping` 验证了 `editor.mount.loading` → `editor-mount.tsx:96`。若要 import 该库做正式测试，请显式声明 devDependency（当前只是 Vite 的传递依赖，pnpm 未 hoist 到根 `node_modules`；实验从 `.pnpm/@jridgewell+trace-mapping@0.3.31/...` 加载）。
- 若做浏览器内运行时验证：可在源码里由测试触发的错误点抛错，用 `page.on('pageerror')` 读 `error.stack`，断言栈里出现 `src/client/...tsx:<line>`（构建态应出现原始文件路径而不是仅 hashed bundle）。headless Chromium 是否会无条件把 source map 应用到 JS `Error.stack` 我**没有验证**；如要依赖它，请先做最小页面实测，否则以机械 map 断言为准。

## 6. 推荐与待裁决

### 6.1 推荐（按证据强度排序）

1. **采用「宿主自有 http server + Vite middleware + 虚拟 chunk-loader 插件」形态**（§2、§4）。已验证模块加载、HMR 连接、控制 API、构建拆分与两态源映射；不引入 DSH 运行时、不改 DSH 构建产物。
2. **dev 与 build 共用一份 Vite 配置 / 一个插件**；插件只在 resolve/load 层做 seam 替换，不复制 `@vitejs/plugin-react`、不 external React、不模拟 `window.__ModuleLoader__`。构建 outDir 选 `lib/` 之外或 `lib/` 下的独立子目录，避免清掉 DSH 产物。
3. **e2e 默认针对 build 产物（prod 模式）**，dev 模式只留少量覆盖（懒加载 / HMR / dev 源映射）；用 Vitest + `playwright` 库、`*.e2e.ts`、单独 `test:e2e`；画面稳定后再考虑做成可选项并解决浏览器安装环境。
4. **宿主与 e2e 的隔离当作硬要求**：`127.0.0.1` + 随机端口、stdout ready JSON、SIGTERM 先关 Vite 再关 server、临时工作区带 `.git` 标记、`DSH_HOME` / `DSH_AGENTS_HOME` 指向临时目录。
5. **standalone 需要自带主题 token 层**（或明确只做结构/功能验证，不做视觉对比）；这是客户端真实可用的前置条件，不能只靠 Vite 配置。

### 6.2 待裁决 / 未验证（留给人）

1. **浏览器级 e2e 尚未验证**：本环境无浏览器、CDN 超时、缺 `libnss3`。需要决定 e2e 的浏览器安装途径（预装 / 容器 / 联网安装 + 系统依赖）以及是否在规格中承诺无人值守。未验证项：真实页面渲染与交互、chunk 按需请求时序、HMR 文件改动传播、浏览器内 source map 栈还原、截图。
2. **宿主放哪、如何发布**：新建独立包 / 工作区，还是本包的 `scripts/`、`host/` 或 `src/standalone-host/`？这会影响：`tsconfig.json` include（目前只 `src`、`test`）、`scripts/checklist/matrix.mjs` 的 import 矩阵（目前只扫 `src/` 的域入口）、`package.json` 的 `files`/`exports`、`lib/` 产物的命名与 `.gitignore`。本研究的实验放在 `.probe/` 不能入库；规格需先定位置。
3. **主题 token 的来源与授权**：DSH `ui-theme` CSS 定义了 35/43 个 token；是随 standalone 复制一份 token 表、作为非运行期样式依赖，还是重做一个最小主题？另有 3 个 `state-*-bg` token 在 vendored DSH 里也未定义，需要确认是否本来就该由别处提供。
4. **安全边界**：standalone 是否沿用 wire 的「cwd 软边界」（任意绝对路径都可作为扫描起点），还是把状态读取与写入限制在 `--workspace` 内？prompt-preview 在无 DSH 宿主时返回 503，UI 的提示词预览入口是否保留 / 禁用？这些超出 #168 的纯承载问题，但会影响宿主适配器。
5. **HMR 配置的落点**：Vite root 是否放在包根（从而自动监视 `src/`），以及 `.vendor` / `.agents` 等大目录的 ignore 清单；需要实现后用一次真实文件修改验证 HMR 传播（本研究只从 watcher 源码推断 root 外不监视）。
6. **e2e runner 选型与门禁**：Vitest + `playwright` 库（本仓与 DSH 现状一致）还是 `@playwright/test`；e2e 是否永远不进 `pnpm run check`；是否把构建放在 e2e 的 setup 还是独立 `build:host` 脚本。
7. **`chunk-loader` seam 的长期归属**：继续由 Vite 插件虚拟模块替换（本研究推荐，对 DSH 产物零影响），还是未来让该 seam 变成环境中立的 `import()` 实现（需同步改 DSH 构建脚本与 `test/client-build.test.ts` 的产物守卫）。

## 7. 复现与统计

环境（provenance）：Node v24.22.3；pnpm 11.28.5；Vite 8.3.4（`rolldown ~1.2.12` 为依赖）；`@vitejs/plugin-react` 6.1.2；React 19.3.1；Vitest 5.0.5；DSH vendor 检出 HEAD `181d6850ad`（`0.3.0-rc.3`）；本仓 worktree 基线 `e88eb79`（main），所有实验文件在 `.probe/`，不入库。

关键实验（均在 worktree `.probe/vite-exp` 内执行；文件已清理，以下为结果摘要）：

```text
# 1) build：同一份 vite.config.mjs（含虚拟 chunk-loader 插件、@vitejs/plugin-react、dedupe）
node <main>/node_modules/vite/bin/vite.js build --config .probe/vite-exp/vite.config.mjs
# => 236 modules transformed; 产出 index-*.js / control-*.js / list-*.js / registry-*.js /
#    editor-*.js / index-*.css 及每个 JS 的 .map（dist 在 .probe 下，未入库）
# 警告仅一条：IMPORT_IS_UNDEFINED ensure（styles.css 无 ensure 导出）

# 2) dev：host.mjs 子进程（Vite middleware mode + http server + 真实 ControlCore），probe.mjs 驱动
node host.mjs   # stdout ready: {"ready":true,"mode":"dev","url":"http://127.0.0.1:<port>/",...}
node probe.mjs  # STATE agents=['demo:project-agents','default:bundled']; COMPOSE 返回真实文档;
                # PAGE 200 且 import 虚拟 loader; LOADER 200 且 3 条动态 import; EDITOR CHUNK 200;
                # WS 收到 {"type":"connected"}; SIGTERM -> {code:0,signal:null}

# 3) prod：ATELIER_MODE=prod host.mjs 静态服务 dist + 同一控制 API
node probe-prod.mjs   # HTML 200; 主资源 200; .map 200 且 sourcesContent 非空;
                      # 动态 import 保留 editor/list/registry; STATE 正常

# 4) 源映射还原（@jridgewell/trace-mapping，从 .pnpm 加载）
#    生成位置 editor.mount.loading -> source '../../../../src/client/ui-react/editor-mount.tsx', line 96, column 16
```

统计：本仓客户端源码裸 import 只有 react / react/jsx-runtime / codemirror / @codemirror/* / @tanstack/react-table；`zustand` import 为 0；`src/client/features/styles.css` 使用 43 个 CSS 自定义属性 token；bundled + project 根在 fixture 下返回 2 个 agent（1 内置 + 1 项目）；dev 源映射 inline map `mappings` 长度 1117；build 主 map `sources` 38、`mappings` 长度 365186。

## 8. 主要来源索引

本仓：

- 构建与产物：`scripts/build-client.mjs:130-179`、`scripts/build-chunks.mjs:39-101`、`scripts/chunk-build.mjs:27-49`、`scripts/jsx-runtime.mjs:26-29`、`package.json:41-47,52,146-154`、`vitest.config.ts:71-85`、`tsconfig.json:39,46-52`、`.gitignore:2,5,20`。
- 客户端与 seam：`src/client/index.ts:2-17`、`src/client/features/agent-control-page.tsx:11,26-46`、`src/client/features/page.tsx:37,53`、`src/client/ui-react/editor-mount.tsx:17,45`、`src/client/ui-react/registry-mount.tsx:15,53`、`src/client/ui-react/abortable-load.ts`、`src/client/locales/index.ts:34-62`、`src/client/ui-core/workspace-scope.ts:52-56,198-231,268-272`、`src/client/ui-core/scope-bootstrap.ts:29-31`、`src/dsh/client/observable.ts:10-13`、`src/dsh/client/chunk-loader.ts:1-27`、`src/dsh/client/index.ts:127-161`、`src/client/features/styles.css:25-32`、`src/client/features/styles.d.ts:1-9`、`src/client/chunks/{editor/index.ts,list/index.tsx,registry/index.tsx}` 对应导出行、`src/providers/fs/source.ts:64-68`。
- 宿主与 wire：`src/control/core.ts:53-86`、`src/control/http-client.ts:29,46,59-65`、`src/dsh/host/wire.ts:60-72,142-155,199-202`、`src/dsh/host/ui-host.ts:58-86`、`src/dsh/host/core.ts:31-101`、`src/dsh/host/providers.ts:44-49`、`src/catalog/roots.ts:16,18,25-39,46-57`、`src/providers/fs/index.ts`、`src/contract/layers.ts:16-22`、`src/dsh/host/prompt-preview.ts:32-42`、`scripts/check.mjs:3-4,8`。
- 原型 / 测试先例：`prototype/settings-ui/vite.config.ts:5-15`、`prototype/settings-ui/README.md`、`test/support/i18n.ts:14-27`、`test/support/client-host.ts:133-161`。

DSH（`.vendor/deepseek-harness`，HEAD `181d6850ad`）：

- `packages/client/modules/src/chunks.ts:14`；`packages/client/modules/src/client/system.ts:58-61,91-108,252-282,510-530,540-601,633-649`。
- `packages/client/web/src/platform.ts:13-17`；`apps/web/vite.config.ts:12-14,48-55,162-177`；`apps/web/package.json:61`；`apps/web/tests/client-style-scope.e2e.ts:45-52`；`apps/web/tests/scaffold.ts:666`；`vitest.web.config.ts:30,37-39`；根 `package.json:70,240`。

Vite 8.3.4（`node_modules/vite`）：

- `dist/node/chunks/node.js:2823`（server.hmr WS 选项废弃提示）、`:14687-14696`（port 0 分配）、`:17285-17286`（middleware mode HMR 默认 24678）、`:24584-24640`（WebSocket server 与 ws.server）、`:24845`（middleware httpServer 为 null）、`:24850-24855`（watcher 只看 root 等）、`:24984-24987`（printUrls 抛）、`:25084-25087`（CORS / allowedHosts 中间件）、`:25149-25151`（listen 抛）、`:25189`（默认值）、`:25221-25234,25247-25259`（fs.allow / pnpm store）、`:14687-14715`（端口占用重试与 strictPort）。
- `dist/node/index.d.ts:808-829`（port/host/allowedHosts）、`:2396-2403`（middlewareMode）、`:2420-2427`（sourcemapIgnoreList）、`:2455-2480`（fs.strict/allow/deny）、`:2699`（resolve.dedupe）、`:2882`（build.sourcemap）。
- `dist/client/client.mjs:935-948`（HMR socketHost 取页面端口）。
- 官方文档：[Server Options](https://vite.dev/config/server-options.html)、[JavaScript API](https://vite.dev/guide/api-javascript.html)、[SSR / middleware mode](https://vite.dev/guide/ssr.html)、[Build Options](https://vite.dev/config/build-options.html)、[Shared Options（resolve.dedupe）](https://vite.dev/config/shared-options.html)、[Migration（rolldownOptions）](https://vite.dev/guide/migration.html)。

Playwright / Vitest / Node：

- Playwright 文档：[Browsers（install / install-deps / --only-shell / PLAYWRIGHT_BROWSERS_PATH）](https://playwright.dev/docs/browsers)、[Installation](https://playwright.dev/docs/intro)、[Trace Viewer](https://playwright.dev/docs/trace-viewer)。
- Vitest 默认 include：`node_modules/.pnpm/vitest@5.0.5…/vitest/dist/chunks/defaults.B1FCaFfh.js:5`；[include 文档](https://vitest.dev/config/include.html)。
- Node 24 原生类型剥离执行由本机实验验证（`node --input-type=module -e "await import('file://…/src/control/index.ts')"` 成功）：环境 Node v24.22.3，`package.json:52` 的 `engines.node >= 24`。
