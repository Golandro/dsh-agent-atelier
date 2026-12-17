# 0003 — Core 按层隔离，跨 bundle 能力经 Cordis 服务组合

包内按六层隔离：`contract`（types only）、`core`（目录 / 编排 / 写面）、`providers`（来源与写入适配器）、`dsh`（宿主 / 浏览器连接器）、`ui-core`（界面核心）、`ui-react`（React 组件库）。依赖单向指向 `contract`；宿主翼与界面翼不共享实现，只共享 `contract`，wire 是它的投影。跨 bundle 的能力一律做成 Cordis 服务：`agentProviders`（provider 注册表）、`agentRegistry` / `aliasRegistry`（已冻结读面）、`agentOrchestrator`（编排）、`agentControl`（写面）；纯算法、sink、UI 内部 module 不 provide。Provider 实例由 provider bundle 通过 `ctx.agentProviders.registerAgentProvider(...)` 注册（镜像原生 `ctx.skills.registerProvider`），core 的 catalogs 只消费注册表，不认识具体 provider 包。使用 Cordis 的 `inject` / `ctx.get` / `ctx.provide` / `ctx.effect` / `ctx.on`；不造自定义插件加载器。Q5=B（ADR-0004）：允许运行期 import `@deepseek-ai/cordis`（仅此一个宿主包，peer ＋ dev），`Service` 子类只在 `dsh/host`，core 仍是纯行为对象。物理形态先单包多插件行（子路径导出 ＋ patch 多行），拆包与第三方 provider 由触发条件决定。详见 `docs/archive/core-design.md`。

## Considered Options

- **单体插件、静态装配 provider**（2026-10-18 首版提案）：无法让 provider / control / UI 成为不同 bundle；用户已裁决改为 Cordis 服务组合。
- **每层一个 Cordis 插件 / 服务**：过度；纯算法与 UI 内部没有跨 bundle 消费者，provide 会冻结未验证接口。采用「按 bundle 边界部分服务化」。
- **每个 provider 提供自己的 service key，消费者按配置枚举**：Cordis 服务目录不枚举任意 key，顺序 / 去重 / 生命周期都要自己拼；原生 `skills.registerProvider` 已有注册表先例，直接镜像。
- **自定义 provider 加载器 / 注册中心**：重复 Cordis 的职责；只保留一个 provider 注册表，绑定 / 卸载交给 `ctx.effect`。
- **运行期 import `@deepseek-ai/cordis` 以继承 `Service`**：Q5=B 已采纳，但只限 `cordis` 一个包、只限 `dsh/host`；见 ADR-0004。

## Consequences

- 服务 key 与 `apiVersion` 成为跨 bundle 契约；`agentProviders` / `agentOrchestrator` / `agentControl` 已核无 catalogued 占用。服务由 `dsh/host` 的 `Service` 子类提供；安装点用 loader entry ＋ 集成测试证明。
- Provider 有生命周期：注册返回 disposer（插件用 `ctx.effect` 挂载）、`ProviderControl.signal` 卸载时 abort、`invalidate()` 触发 catalog 清缓存；重复 `id` / `source` 直接 throw。
- `core` 完全不碰 `node:fs` / `process.env` / project root；workspace 解析下沉到文件系统 provider，catalog 按 `cwd` 记忆化。**P1 阶段例外（票 16 验收明示）**：现存 `process.env` 默认参数、`homedir()` 与 project-root 解析暂留 core，P2 随 workspace 解析一并下沉；`node:fs` 无例外，import 矩阵已强制。**修订（2026-10-18，票 18 Q6）**：P2 落地时裁决反转——project-root 走查**留在 registry**（每查询一次，经 `ProviderLookupOptions.projectRoot` 传给各 provider，provider 不各自 walk），registry 仍是深领域模块、provider 只做来源适配；`homedir()`/env 的用户根解析随 fs provider 行移至 `dsh/host`（`resolveDshHome`/`resolveAgentsHome` 每查询读）。
- P1 机械搬移仍要一次性更新约 29 处 `src/...` 锚点、测试 import 与 README 路径陈述，守卫全绿后再落服务行。
- 拆包 / 第三方 provider 前不建空壳；服务契约先放进 `contract`，拆包时 key 与 apiVersion 不变。
- `@deepseek-ai/cordis` 以 peer ＋ dev 声明，只允许 `dsh/host` 运行期 import；P2 先跑 loader 安装探针（服务目录可见 / inject / 卸载），失败回退 plain object（ADR-0004）。
