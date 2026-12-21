# 0004 — 运行期使用 `@deepseek-ai/cordis` 的 `Service` 基类

Q5=B（2026-10-18）：允许运行期 `import '@deepseek-ai/cordis'`——**仅此一个宿主包**，以 `peerDependencies` ＋ `devDependencies` 声明，禁止进 `dependencies`。用途限于 `dsh/host` 的服务定义：`extends Service`、`static Config`（需要时）、服务目录可见性；`core` / `providers` / `contract` / `ui-*` 仍不得 import 任何 `@deepseek-ai/*`，core 只返回纯行为对象，由 `dsh/host` 包装成 Service。理由：Q1/Q2 要求跨 bundle 能力服务化；plain object 虽可被 `ctx.provide` / `inject` 消费，但不进 `Service.listService`，也没有 Config schema 与属性注入的声明式契约。ADR-0001 的边界由此收窄为「**除 `@deepseek-ai/cordis` 外的宿主包仍不可运行期 import**」；agent 发现仍结构照抄，不 import `@deepseek-ai/dsh-skill*`。

**修订（#151，见 [ADR-0012](0012-browser-wing-host-type-access.md)）**：上文「仅 cordis」的边界只继续约束宿主翼与各领域包。浏览器翼（`src/client/`、`src/dsh/client/` 与三个 chunk 子层）放开 type-only 的宿主包 import；运行期只对宿主平台模块 `ui-primitives` 开例外，且仅限主 bundle 源与 list / registry chunk（editor chunk 与 `dsh/client` 层只准 type-only）。

**修订（#197，见 [ADR-0013](0013-rpc-primary-face-zero-abstraction.md)）**：宿主翼再开第二个运行期例外——`@deepseek-ai/dsh-typert-protocol`，仅限 `src/dsh/host/`，用途是 `RemoteError`（失败沿用 Typert 形状，见 ADR-0013 §3）。该包从 `devDependencies` 升 `peerDependencies`；服务仍按可选读取（`ctx.get('typert')`），**锁包不锁服务**。其余边界不变：领域包与其他层仍不得运行期 import 任何宿主包，浏览器翼边界见 ADR-0012。

## 风险与门

- 本仓是**软链安装**：profile 顶层 `node_modules/@deepseek-ai/` 下没有 `cordis`；当前靠 Node 对 realpath 的解析走到 workspace 的 devDependency。若改为打包 / 拷贝安装，peer 解析可能失败。
- P2 的第一道门是 **loader 安装探针**：加载后 `Service.listService` 能看到服务、`inject` 属性访问正常、卸载后服务消失。失败则回退 plain object ＋ `ctx.provide`（已探针验证可 inject）并回报，不静默降级。

## Considered Options

- **plain object ＋ `ctx.provide`**（原推荐）：可 inject，但服务目录不可见、无 Config schema；Q5=B 否决。
- **所有 `@deepseek-ai/*` 都可运行期 import**：软链 / 打包安装不可靠，且把领域绑死到宿主实现；否决。
- **只允许 `cordis`（选定）**：满足 `Service` 基类与声明式契约；peer ＋ dev；core 仍纯。

## Consequences

- `scripts/check.mjs`：`hostRuntimeDeps` 仍禁 `dependencies` 里的 `@deepseek-ai/*`；import 矩阵允许 `@deepseek-ai/cordis` **且仅**在 `dsh/host` 运行期出现，其余层连 type-only 都只允许 `cordis` 类型（当前不需要）。**P1 现状（票 16）：矩阵严于本文——运行期 `@deepseek-ai/cordis` 全层禁止，`dsh/host` 仅 type-only，层界定按 `src/dsh/host/`；P2 安装探针通过后按本文放开。**
- `package.json` 增 `peerDependencies`（P2）；`@deepseek-ai/cordis` 已在 devDependencies，沙箱内不需要安装新包；peer 字段是清单元数据变更，仍由维护者在沙箱外确认。
- `ctx.get` 返回服务代理，不能断言对象身份；测试断言行为（`hello()` 等）。
- 安装形态变化（打包 / 非软链 / SEA）必须重跑探针；回退路径保留 plain object。
- **修订（#197）**：矩阵对 `src/dsh/host/` 追加放行 `@deepseek-ai/dsh-typert-protocol` 运行期 import，self-test 两面有牙（放行 protocol / 拒绝其余宿主包运行期）；该包进 `peerDependencies`，`@deepseek-ai/dsh-error`（protocol 的传递类型依赖）按需进 `devDependencies`。软链安装下 peer 解析的风险与上一条同源：失败时按「不造旁路」记为不可行并回报，不内联、不伪造结构等价物。
