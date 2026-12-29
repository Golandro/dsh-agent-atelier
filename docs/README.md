# 文档索引与维护约定

状态：**2026-12-17 概念化完成**；能力域表与跨域专题按当前代码核对（含 2026-12-01 client / TSX 事实；包抽象 3；裁决见 [ADR-0008](adr/0008-domain-package-layout.md)）。本页是全部现行规范文档与项目 Skills 的唯一显式索引：先回答「去哪一页」，不复制分页结论；分页负责职责、不变量、入口、符号与测试 seam，签名真相在源码。组织约定见 [ADR-0011](adr/0011-document-organization-and-reader-split.md)，来源为规格 [#139](https://github.com/Golandro/dsh-agent-atelier/issues/139)。

第一次使用先走快速开始；学习概念按 Learn 的顺序读；具体任务看 Guides；查符号、字段与行为契约去 Reference（跨域专题）。

## 快速开始（`docs/guides/quick-starts/`）

每个 mode 一篇，导航首位；不假设你读过 Learn：

| 文档 | 你会得到 | 读者 |
| --- | --- | --- |
| [dsh-bundle.md](guides/quick-starts/dsh-bundle.md) | 作为 DSH bundle 安装进 profile，侧栏出现「智能体工坊」面板 | 安装者 / 使用者 |
| [cordis-rows.md](guides/quick-starts/cordis-rows.md) | 在自己的 Cordis profile 里按五行组合领域服务与控制路由 | 安装者 / 集成者 |
| [library-api.md](guides/quick-starts/library-api.md) | 在 Node.js ≥ 24 里调用公开库入口，输出一段可运行检查结果 | 集成者 / 开发者 |

## Learn（`docs/learn/`）

按学习地图顺序读：先概念，后细节；每个概念只在它的 heading 定义一次。

| 文档 | 核心概念 | 读者 |
| --- | --- | --- |
| [learn/README.md](learn/README.md) | Agent、Agent 文档、发现根、Rank、Agent 注册表 | 新使用者 / 集成者 |
| [models.md](learn/models.md) | 模型条目、别名、层、模型链、健康度 | 配置者 / 开发者 |
| [composition.md](learn/composition.md) | 组合会话、节、通道、组装规划、预览来源 | 开发者 / 维护者 |
| [writing.md](learn/writing.md) | 行级手术、原文往返、组合文档、写入计划 | 开发者 / 维护者 |
| [host-and-panel.md](learn/host-and-panel.md) | 宿主插件行、控制路由、slots、界面翼、面板 chunk | 维护者 / 集成者 |

## Guides（`docs/guides/`）

一任务一形状（结果 → 假设 → 步骤 → 完整结果），不教概念；快速开始见上方小节。

| 文档 | 任务 | 读者 |
| --- | --- | --- |
| [guides/README.md](guides/README.md) | Guides 与快速开始的入口页 | 所有读者 |
| [add-an-agent.md](guides/add-an-agent.md) | 新增一个 Agent 文档并让面板发现它 | 使用者 / 配置者 |
| [add-model-alias.md](guides/add-model-alias.md) | 在 registry.yaml 里新增模型条目与别名 | 配置者 |

## 根入口

| 文档 | 读者 | 放什么 |
| --- | --- | --- |
| [README.md](../README.md) | 使用者 / 安装者 | 项目定位、命令、安装与 DSH vendor 说明 |
| [AGENTS.md](../AGENTS.md) | 开发 agent / 维护者 | 仓库级工作规则与协作入口 |
| [GLOSSARY.md](../GLOSSARY.md) | 所有读者 | 领域术语；概念地图的词条与此对齐 |

## 项目 Skills（`.agents/skills/`）

项目级预置技能：一个目录一个 skill，入口固定为 `.agents/skills/<name>/SKILL.md`。本表只登记入口；知识内容由 skill 自己维护、守卫不评审；目录形状、frontmatter、索引、链接、示例与 URL 纳入文档维护（守卫：项目 Skills / 文档索引 / 文档链接 / 文档示例 / 文档 URL / anchors）。

| Skill | 用途 | 入口 |
| --- | --- | --- |
| [atelier-docs-maintenance](../.agents/skills/atelier-docs-maintenance/SKILL.md) | 文档维护：落点、单索引、同提交更新、守卫与基线 | `SKILL.md` |
| [atelier-docs-learn](../.agents/skills/atelier-docs-learn/SKILL.md) | Learn 概念页：概念 home、学习地图、交叉链接 | `SKILL.md` |
| [atelier-docs-guides](../.agents/skills/atelier-docs-guides/SKILL.md) | Guides 与按 mode 的快速开始：任务形状、示例与链接 | `SKILL.md` |
| [atelier-docs-reference](../.agents/skills/atelier-docs-reference/SKILL.md) | Reference 条目：八项模板、覆盖绑定、交叉链接 | `SKILL.md` |
| [lsp-autopilot](../.agents/skills/lsp-autopilot/SKILL.md) | agent-lsp 高层工具选型与升级判定 | `SKILL.md` |
| [lsp-surgical](../.agents/skills/lsp-surgical/SKILL.md) | agent-lsp 原子工具、编辑与诊断微操 | `SKILL.md` |
| [benchmark-checklist](../.agents/skills/benchmark-checklist/SKILL.md) | 性能数字核查：限制因素、基线、重复与误差判定 | `SKILL.md` |
| [blast-radius](../.agents/skills/blast-radius/SKILL.md) | 合并或交付前 diff 外破坏排查与关键安全事实实证 | `SKILL.md` |
| [correction-guide](../.agents/skills/correction-guide/SKILL.md) | 纠错与复盘候选落地为结构性防错与层级消错 | `SKILL.md` |
| [migration-guide](../.agents/skills/migration-guide/SKILL.md) | 大型迁移与高风险重构的实验式执行规程（维护者显式发起） | `SKILL.md` |
| [verify-atelier](../.agents/skills/verify-atelier/SKILL.md) | 隔离宿主验证：verify-host 启动 / doctor / 驱动 / 证据 / 清理与 feature map | `SKILL.md` |

## 能力域

| 能力域 | 状态 | 公共入口 | 一句职责 | 文档 |
| --- | --- | --- | --- | --- |
| contract | 写实 | `src/contract/index.ts` | 跨域冻结的 DTO 与服务 key；零外部 import、环境中立 | [contract/README.md](contract/README.md) |
| yaml | 写实 | `src/yaml/index.ts` | 在原始文本上做行级 YAML 手术，保留无法识别的字节 | [yaml/README.md](yaml/README.md) |
| catalog | 写实 | `src/catalog/index.ts`；窄子入口 `src/catalog/ports.ts` | 发现、agent 文档与 registry.yaml 读器、两个注册表（含提示词摘要投影）、roots、文件系统端口 | [catalog/README.md](catalog/README.md) |
| resolve | 写实 | `src/resolve/index.ts` | 模型链解析与失败台账投影，纯函数、数据进数据出 | [resolve/README.md](resolve/README.md) |
| control | 写实 | `src/control/index.ts`；五个二级子包入口 `src/control/client-contract/index.ts` / `src/control/document/index.ts` / `src/control/write-kernel/index.ts` / `src/control/policy-management/index.ts` / `src/control/model-group/index.ts`（模型组另有纯读窄入口 `src/control/model-group/read.ts`） | 写面与编排：compose / plan / commit / registry 编辑 / 资源写面 / 模型组与策略管理 / session / summon / failures | [control/README.md](control/README.md) |
| assembly | 写实 | `src/assembly/index.ts` | 五通道组装规划、兼容 sink、目录投影与摘要 | [assembly/README.md](assembly/README.md) |
| providers | 写实 | `src/providers/index.ts`；fs 子入口 `src/providers/fs/index.ts` | `agentProviders` 成员注册表与文件系统来源适配器 | [providers/README.md](providers/README.md) |
| client | 写实 | `src/client/index.ts` | 浏览器面板壳、页面状态机、泛 UI 与三个 chunk 源码 | [client/README.md](client/README.md) |
| dsh | 写实 | `src/dsh/host/index.ts`；浏览器侧 `src/dsh/client/index.ts` | DSH 连接器：宿主插件行、Cordis 服务、wire、slots、chunk-loader | [dsh/README.md](dsh/README.md) |

### 模块 AGENTS（开发 agent 入口）

创建判据：该模块被 `package.json` exports 对外暴露，或开发任务高频；按需创建，不批量建九份。当前据此建了 5 份；yaml / resolve / providers / assembly 暂未建，开发向小节留在各自 README。

| 模块 AGENTS | 放什么 |
| --- | --- |
| [src/contract/AGENTS.md](../src/contract/AGENTS.md) | 跨域冻结契约的逐文件映射、符号族、落点与测试 seam |
| [src/catalog/AGENTS.md](../src/catalog/AGENTS.md) | 发现与目录读面的文件职责、端口、依赖方向与测试 seam |
| [src/control/AGENTS.md](../src/control/AGENTS.md) | 写作核心的五个二级子包、根目录 18 文件责任制、core / endpoint 薄委托标准、唯一写锁、内部 seam 与测试 seam |
| [src/client/AGENTS.md](../src/client/AGENTS.md) | 界面翼目录职责、依赖方向、关键符号与 chunk 测试 seam |
| [src/dsh/AGENTS.md](../src/dsh/AGENTS.md) | 宿主 / 浏览器两翼的依赖矩阵、插件行、wire、测试 seam 与收口边界 |

## 按任务找入口

| 你要改什么 | 先读哪个分页 | 常见落点 |
| --- | --- | --- |
| 加一个可编辑 frontmatter 字段 | yaml → catalog → control | 字段表在 yaml；读器投影在 catalog；编译器与 wire 在 control / dsh |
| 改模型链的尝试顺序、可用性或降级 | resolve | catalog 提供快照与台账数据；control 只做会话接线 |
| 加一个来源（新 provider） | providers → catalog | provider 实现接口；catalog 消费注册表并决定 rank / trust |
| 改 HTTP route 或编辑器写回 | control → dsh | control 的编辑算法；dsh 的 wire / 路由与错误映射 |
| 改侧栏面板或页面交互 | client → dsh | client 的页面与 chunk 契约；dsh 的 slots / chunk-loader |
| 加跨域 DTO 或服务 key | contract | 只加在 `src/contract/index.ts` 的 re-export 面上，不放实现 |
| 改组装行、通道或目录摘要 | assembly | 规划器与 sink 在 `src/assembly/index.ts` 后面 |

## 状态怎么读

- **写实**：本页按当前代码逐符号核对；路径、关键符号、测试 seam 可以当事实读，改动前先看分页。当前九个能力域均为写实。
- **骨架**：只用于未来新能力域的过渡状态——职责、公共入口、依赖方向已落，关键符号与测试 seam 尚待核对；不得把骨架当最终文档。
- **归档**：历史快照，正文冻结、不再代表当前代码；状态行写「归档 + 日期」并注明取代它的文档 / ADR。归档文档不算现行规范，仅供历史追溯。
- 状态描述的是**文档成熟度，不是代码完成度**；未来工作可以保留在分页的后续边界中，但不得伪装成已经落地的能力。
- 能力域目录名跟着包名走；`src/assembly/` 对应 `docs/assembly/`。

## 依赖方向

- `contract` 是零外部 import 的叶子；所有域只经 `src/contract/index.ts` 读它。
- `yaml` 只读 contract；`catalog` 读 contract 与 yaml，外加 `node:path` / `node:os`，以及仅限私有摘要 helper `src/catalog/digest.ts` 的 `@napi-rs/blake-hash` 1.4.0（服务端 Node ≥24，矩阵只对此 helper 放行；客户端/浏览器不可达）；`resolve` 只读 contract。
- `control` 读 contract、yaml、catalog、resolve、providers；`assembly` 只读 contract。
- `providers` 读 contract 与 catalog 的 ports 子入口；client 读 contract、control 与 dsh/client 的授权入口；`dsh/host` 读各域公共入口；`dsh/client` 只读 contract、control 与 client 公共入口。
- 跨域只准落在入口授权表授权的公共入口或显式子入口；层内可以深引用。唯一执行面是 `scripts/checklist/matrix.mjs` 的 AST 矩阵与入口授权表（运行期 `entries`、纯类型 `typeEntries`、`browserSafe` 层闭包；规则见 [ADR-0008](adr/0008-domain-package-layout.md) 顶部修订）。control 的浏览器安全模块集中在二级子包 `src/control/client-contract/`（父 `control` 保持服务端层）；client 主壳与发布 chunk 的运行期值只走表里授权的浏览器安全目标，`src/control/index.ts` 仅作纯类型入口，避免构建图经 barrel 拉起服务端模块。control 另分 `document` / `write-kernel` / `policy-management` / `model-group` 四个服务端二级子包：策略管理只依赖 contract，模型组单向消费策略管理 / 写内核 / catalog 纯叶子，关系与投影只消费模型组纯读窄入口；模型落点 / 只读谓词与组键校验纯叶子最终归 catalog 公共入口，控制侧只经 `src/catalog/index.ts` 单向消费。control 根目录只保留 18 个白名单责任文件（守卫在 `scripts/checklist/matrix.mjs`）。

## 跨域专题（`docs/reference/`）

以下逐篇登记现行专题；分诊决定见 [ADR-0011](adr/0011-document-organization-and-reader-split.md)。

| 文档 | 状态 | 当前内容 |
| --- | --- | --- |
| [prompt-preview.md](reference/prompt-preview.md) | 现行专题（2026-12-17 升现行） | 系统提示词预览：概念索引、契约符号、不变量 |
| [i18n.md](reference/i18n.md) | 现行专题 | i18n：翻译键、字典与守卫 |
| [tsx.md](reference/tsx.md) | 现行专题 | TSX 写法规范 |
| [control.md](reference/control.md) | 现行专题（2026-12-20） | Control 核心接口参考：`ControlSnapshot` 样板与全部 Tier A/B 条目（Tier A 详写、Tier B 紧凑；条目数与清单以 `docs/reference/control.md` 及文档覆盖守卫为准） |
| [contract.md](reference/contract.md) | 现行专题（2026-12-17） | Contract 核心接口参考：主条目与 Tier B 子条目（八项模板；含资源管理归属与组态契约条目） |
| [assembly.md](reference/assembly.md) | 现行专题（2026-12-17） | Assembly 核心接口参考：Tier A/B 主条目与分段投影常用符号 |
| [resolve.md](reference/resolve.md) | 现行专题（2026-12-17） | Resolve 核心接口参考：Tier A/B 主条目、模型链上下文与观测投影 |
| [catalog.md](reference/catalog.md) | 现行专题（2026-12-17） | Catalog 核心接口参考：读面端口、agent 文档解析、registry.yaml、别名与 roots |
| [providers.md](reference/providers.md) | 现行专题（2026-12-17） | Providers 核心接口参考：成员注册表与文件系统适配器 |
| [yaml.md](reference/yaml.md) | 现行专题（2026-12-17） | YAML 核心接口参考：frontmatter 字段表与 `FrontmatterField` 契约 |
| [dsh.md](reference/dsh.md) | 现行专题（2026-12-17） | Dsh 核心接口参考：12 个 Tier A/B 导出符号（翻译器、宿主路由、summon、健康服务与列表契约） |
| [client.md](reference/client.md) | 现行专题（2026-12-17） | Client 核心接口参考：Tier A/B 主条目、三个导出 class 与 dsh/client 接线恢复（C1–C5） |

## 协作文档（`docs/agents/`）

人与 agent 的协作规则，逐篇登记：

| 文档 | 放什么 |
| --- | --- |
| [issue-tracker.md](agents/issue-tracker.md) | GitHub Issues / specs 的跟踪方式与管理工具优先级 |
| [triage-labels.md](agents/triage-labels.md) | 五个 triage 角色与仓库标签字符串的映射 |
| [domain.md](agents/domain.md) | 领域文档（GLOSSARY / ADR）的布局与消费约定 |
| [governance.md](agents/governance.md) | Agent 配置与治理：权威根、历史 / 现状分层、生命周期、剪枝边界与技能路由 |
| [harness-facts.md](agents/harness-facts.md) | 宿主事实与路径；参考库，按节选读 |
| [dsh-upgrade.md](agents/dsh-upgrade.md) | DSH 升版 SOP：pin 真相源、验收口径与配套记录 |
| [digest-verification.md](agents/digest-verification.md) | 提示词摘要验证记录：官方向量/金标、依赖守卫、内核与写路径/写后重算基准、平台/Node 矩阵 |
| [read-verification.md](agents/read-verification.md) | 读面内容清单与读资源验证记录：清单预算、真实 HTTP 200/304 证据、资源语义与回路 |

同目录的 `workspace.*`、`label-colors.*` 是工具配对数据，不是独立规范文档。

## ADR 目录

ADR 只新增、不重写；失效由新 ADR 取代并在旧 ADR 标 Superseded。全部记录逐篇登记：

| ADR | 主题 |
| --- | --- |
| [0001](adr/0001-structural-copy-not-skills-delegation.md) | agent 发现采用结构照抄，不委托 ctx.skills |
| [0002](adr/0002-directory-layout-path-identity.md) | agent 采用目录制布局，身份来自路径而非 frontmatter |
| [0003](adr/0003-layered-core-seams.md) | Core 按层隔离，跨 bundle 能力经 Cordis 服务组合 |
| [0004](adr/0004-runtime-cordis-service-base.md) | 运行期使用 `@deepseek-ai/cordis` 的 `Service` 基类 |
| [0005](adr/0005-text-surgery-serialization.md) | 序列化唯一实现＝yaml 文本手术，raw 往返为唯一真相源 |
| [0006](adr/0006-compat-base-replacement-wide-subtype.md) | 组装注册双模：兼容层是基础包，替换模式是额外包 |
| [0007](adr/0007-workspace-scope-soft-fallback.md) | 工作空间范围是软边界：非法 cwd 回退用户全局 |
| [0008](adr/0008-domain-package-layout.md) | 领域包布局：`src/` 按能力域拆包，跨包只走公共入口 |
| [0009](adr/0009-prompt-preview-data-source.md) | 提示词预览的数据来源：宿主装配产物优先，静态 config 回退 |
| [0010](adr/0010-diagnostic-wire-keys.md) | 诊断跨 wire 键化：并行字段，`message` 永久保留 |
| [0011](adr/0011-document-organization-and-reader-split.md) | 文档组织与读者划分：能力域为模块单位、单一显式索引与同提交维护 |
| [0012](adr/0012-browser-wing-host-type-access.md) | 浏览器翼的宿主类型接入与 `ui-primitives` 运行期例外
| [0013](adr/0013-rpc-primary-face-zero-abstraction.md) | Endpoint 接缝：RPC 主面与 Typert 之上的零抽象
| [0014](adr/0014-read-face-invalidation-token.md) | 读面失效令牌与同步留位（Superseded by [0015](adr/0015-blake3-prompt-digest.md)）
| [0015](adr/0015-blake3-prompt-digest.md) | BLAKE3 提示词摘要、双 ETag 与读面内容清单令牌

## 研究记录（`docs/research/`）

[docs/research/](research/) 收录带日期的研究记录，是当时事实与推导的冻结快照；只链接目录、不逐篇登记，正文不随代码或守卫基线更新。

## 归档区

`docs/archive/` 是历史快照类别：被取代或退役的文档移入此处，正文冻结，状态行标「归档 + 日期」并注明取代者，不参与现行规范与守卫基线。归档条目在本区登记：

| 文档 | 归档日期 | 取代者 / 处置 |
| --- | --- | --- |
| [core-design.md](archive/core-design.md) | 2026-12-17 | 历史快照，已被 [ADR-0008](adr/0008-domain-package-layout.md) 取代，不重写正文 |
| [agent-assembly.md](archive/agent-assembly.md) | 2026-12-17 | 有效约束已并入 [assembly README](assembly/README.md) 与 [prompt-preview.md](reference/prompt-preview.md)，其余为历史快照 |

## 概念簇指标与基线

模块 README 的「概念地图」是 C/K/H/S 的唯一计量数据源（概念词条与 owner 来自 [GLOSSARY.md](../GLOSSARY.md)）：

- **C** = 本域概念数；**K** = 簇数；**H** = 最大簇概念数 / C；**S** = C / H（C=0 时 H=S=0）。
- **触发拆模块评审**：K ≥ `minClusters` 且至少 `minLargeClusters` 簇各含 ≥ `largeClusterSize` 个概念，且 S > `maxS`；只触发评审，不自动拆模块，簇划分随文档同提交评审确认。
- **阈值**：以基线 `scripts/checklist/concept-metrics-baseline.json` 的 `values.thresholds` 为准（九域实测校准：K ≥ 2、两簇各 ≥ 3 概念、S > 12；高于未触发域最大值 8、低于触发域最小值 20.57）。
- **只报表不阻断**：`node scripts/check.mjs` 的「概念指标」步骤输出九域 C/K/H/S 报表与触发提示（`pnpm run check` 的摘要模式只计 `警告`）；词条缺失、owner 不一致、概念重复 / 缺失与基线漂移都只提示，不进入退出码。
- **基线维护**：一份守卫一份入库只读 JSON（最小字段 `version` / `command` / `values`），不手改，只由 `node scripts/check.mjs --write-concept-metrics-baseline` 生成，并与触发改动的文档同提交；重写时沿用既有阈值。

## 守卫与基线更新 SOP

`pnpm run check` 的静态守卫由 `scripts/check.mjs` 编排（`--summary` 只打印一行计数；完整逐项用 `node scripts/check.mjs`）：`self-test` 固定首位，其余步骤表、可选开关（`--scratch`）与执行顺序以 `scripts/checklist/steps.mjs` 为准；失败提示与 `--write-*` 命令以 `scripts/check.mjs` 头部与 `scripts/checklist/report.mjs` 为准；不新增 CI。

九项文档守卫（doc-coverage / doc-examples / doc-crosslinks / doc-links / doc-urls / doc-domains / doc-index / doc-sections / doc-skills）共享 `scripts/checklist/doc-guard.mjs` 的基线协议：守卫只提供扫描（`analyze`）与计数 / 文案，基线载入、构建、漂移判定、结果形状与 `--write-*` 写回由该模块统一实现；基线仍是一份守卫一份只读 JSON，不合并。文档覆盖守卫按 Tier A/B 公共导出与 `docs/reference/` 条目双向核对：公共导出必须有唯一条目，条目必须绑定公共导出或列入显式白名单，同名符号按所属域 / 导出页消歧义；`scripts/checklist/coverage-matrix.mjs` 保留为独立只读报表 CLI。文档示例守卫要求每个 fenced code block 显式分类：`ts` / `tsx` / `js` 块由 TypeScript 按当前源码检查（不得标 `not-code`），其余语言块必须带 `not-code`。文档交叉链接守卫要求 `docs/learn/` 与 `docs/guides/` 围栏外的每个公共导出 inline-code 提及都链接到其绑定条目，且每个 Reference 条目至少链接一个真实存在的 Learn heading 锚点。文档 URL 守卫维护现行文档的已发布 URL 清单（每页与每个 heading anchor，均写仓库相对路径、不写 base URI）：页面离开清单必须在基线 `redirects` 声明新页面，锚点离开清单必须在 `aliases` 声明新锚点或父页（永久保留，目标须存在、可链式解析且不得成环）；同时禁止文档与清单出现 base URI、带 scheme 的 URI、机器绝对路径或允许根之外的路径根，允许的根只有开发根、DSH 参考根（默认 `.vendor/deepseek-harness`）与运行时 `$DSH_HOME` 根。项目 Skills 守卫（doc-skills）只核对 `.agents/skills/<name>/SKILL.md` 的目录形状与 YAML frontmatter（`name` 与目录名一致且为 kebab-case ≤64 字符、`description` 必填且 ≤1024 字符），不评价知识内容；项目 Skills 的 `SKILL.md` 视为现行文档，同样参与文档示例、文档链接、文档 URL 与 anchors 扫描，并在本页「项目 Skills」表登记。基线管理遵循 [ADR-0011](adr/0011-document-organization-and-reader-split.md)。日常做法：

1. 改动文档、增删能力域、增删链接、登记新文档或增删项目 Skills 后，按守卫失败提示运行对应的 `node scripts/check.mjs --write-<guard>-baseline`；一次只重写一份，不手改 JSON。
2. 审阅基线 diff：`values` 只应反映本次改动带来的计数变化；出现意外变化先查漏登记或断链。
3. 基线 JSON 与触发改动的文档 / 代码同提交，commit 说明写清为什么变化；不为让守卫变绿而放宽扫描或删除守卫。
4. 带日期的 `docs/research/` 与 `docs/archive/` 是冻结快照，不参与链接 / 锚点扫描与基线。
5. 文档 URL 基线：`--write-doc-urls-baseline` 只重写 `urls` / `values`，保留既有 `redirects` / `aliases`；离开清单的页面 / 锚点缺声明或目标漂移时拒绝写回，先补声明再重写。

## 维护约定

文档组织与维护的决定以 [ADR-0011](adr/0011-document-organization-and-reader-split.md) 为准（唯一显式索引、同提交更新、入口文档边界、ADR 不可变、数字与清单、基线管理）；本页只补执行细则：

- **文档落点**：学习文档放 `docs/learn/`；任务指南放 `docs/guides/`（按 mode 的快速开始放 `docs/guides/quick-starts/`）；能力域目录只放该域的 README；跨域专题放 `docs/reference/`；协作规则放 `docs/agents/`；开发 agent 指南放 `src/<domain>/AGENTS.md`（按需创建，判据见 `AGENTS.md`）；历史快照放 `docs/archive/`；带日期研究放 `docs/research/`。
- **项目 Skills**：放 `.agents/skills/<name>/SKILL.md`；目录名 = frontmatter `name`（kebab-case，≤64 字符），`description` 必填且 ≤1024 字符；新增、移动、重命名或删除 skill 同一提交更新本页「项目 Skills」表与相关基线；知识内容不归守卫评审。
- **新增能力域**：先在 `src/` 下建 `<domain>/index.ts` 公共入口、矩阵层行与 self-test，再在本页加一行、建分页。
- **子入口**：子入口是显式窄面，不叫 index 的深路径不算入口。当前授权的子入口与消费层以 `scripts/checklist/matrix.mjs` 的入口授权表为唯一真相，本文不逐项手抄；新增或调整子入口先改矩阵与 self-test，再改代码与文档。
- **路径与锚点**：文档与项目 Skills 里反引号包裹的 `src/...` 令牌会被 anchors 守卫逐条检查，只写已存在的路径；不写 `path:line` 锚点（行号会漂）；不存在的未来路径不要放进反引号。
- **移动代码**：同步改入口、矩阵、测试 import 与本页链接，不要靠放宽扫描过关；禁止 `utils/`、`shared/`、`common/` 垃圾抽屉，共享代码必须归某个能力域。
- **守卫扩展**：新增文档守卫扩展现有 `pnpm run check`；不新增 CI，不引入 CODEOWNERS。

## 写法约定

- **语言**：正文以中文为主，英文术语与标识符保留原文（不套用英文文风要求）。
- **源码真相**：符号签名与字段形状只在源码（ADR-0011）；文档只描述数据模式、契约与行为，不复制签名、不内嵌由编译器检查的签名代码块；代码检索与跳转由 LSP 承担。
- **代码块**：每个 fenced code block 必须显式分类。`ts` / `tsx` / `js` 块由「文档示例」守卫按当前源码做类型检查，不得标 `not-code`；shell 命令、程序输出、Markdown 模板、配置清单等非代码块在 fence info 追加 `not-code`（如 `bash not-code`、`text not-code`、`markdown not-code`）。
- **交叉链接**：`docs/learn/` 与 `docs/guides/`（含 quick-starts）围栏外的公共导出 inline-code 提及必须链接到其绑定 Reference 条目；每个 Reference 条目至少链接一个真实存在的 Learn heading 锚点。公共导出按域绑定条目，同名符号按所属域 / 导出页消歧义。
- **URL 与路径根**：链接与清单只写仓库相对路径或允许根（开发根、DSH 参考根（默认 `.vendor/deepseek-harness`）、运行时 `$DSH_HOME` 根）；不写 base URI、带 scheme 的 URI 或机器绝对路径；已发布页面 / 锚点离开清单时在 `doc-urls` 基线的 `redirects` / `aliases` 声明。

## 模板

### 模块 README（`docs/<domain>/README.md`）

六个必备小节（标题固定；由「必备小节」守卫检查）：

1. **状态行**：紧接 H1，写「状态：**写实 / 骨架 / 归档 + 日期**」；归档另注明取代者。
2. `## 职责`
3. `## 概念地图`：概念簇分组列表，固定格式见下，概念名与 GLOSSARY 词条一致。
4. `## 心智模型与不变量`
5. `## 何时用 / 何时不用`：含去哪找细节。
6. `## 公共入口与链接`

开发向小节（关键符号与落点、测试 seam、不做的事、收口边界、依赖方向、文件与职责）在该模块有 `AGENTS.md` 时移入 `src/<domain>/AGENTS.md`；未建时暂留 README。

```markdown not-code
# <域> ...

状态：**<写实 | 骨架 | 归档>（<日期>）**。

## 职责

## 概念地图

- **<簇名>**：<概念 1>、<概念 2>……——<一句解释>

## 心智模型与不变量

## 何时用 / 何时不用

## 公共入口与链接
```

### 概念地图固定格式

每条一个簇，概念名与 GLOSSARY 词条一致；概念地图是 C/K/H/S 指标的唯一计量数据源（定义见 [ADR-0011](adr/0011-document-organization-and-reader-split.md)）：

```markdown not-code
## 概念地图

- **<簇名>**：<概念 1>、<概念 2>……——<一句解释>
```

### 模块 AGENTS.md（可选，`src/<domain>/AGENTS.md`）

- **读者**：开发 agent 的入口；模块 README 面向人类与代为使用的 agent。
- **创建判据**：该模块被 `package.json` exports 对外暴露，或开发任务高频；按需创建，不批量建九份。
- **内容**：先读 README 概念地图，再写本模块定位、常用命令、关键符号与落点、测试 seam、不做的事、改动时同提交更新的文档。

```markdown not-code
# <域> 开发说明

先读 `docs/<domain>/README.md` 的概念地图与公共入口。

## 本模块定位

## 常用命令

## 关键符号与落点

## 测试 seam

## 不做的事

## 改动时同提交更新的文档
```

### reference 条目模板（`docs/reference/*.md`）

核心接口参考页统一用这一份条目模板：每个高频符号（按外置覆盖清单的 Tier A → Tier B 顺序选取）占一个二级标题小节，标题就是符号名本身。正文用中文为主、英文术语保留原文，固定八项，缺项写「无」而不是省略：

1. **一句话职责**：这个符号在系统里回答什么问题、不回答什么；一句话说清边界。
2. **定义 / 入口**：只写真实源码路径与公共出口（域公共入口、bundle 兼容入口或窄子入口）；不复制签名，不写行号。
3. **行为契约**：输入、输出、默认值、`null` / `undefined` 与布尔语义；字段或返回值逐项写清「有值 / 缺省 / 缺失」各代表什么；适用时标注 wire 与客户端适配器的映射。
4. **不变量与状态 / 生命周期**：跨调用保持不变的性质、缓存与失效时机、是否响应外部变化、哪些数据是同一代读取。
5. **错误与失败语义**：抛出、reject、错误 Union、数据化降级与 abort 的边界；哪些失败被吞成数据、哪些必须冒泡。
6. **扩展点**：注入依赖、注册表、服务解析与新增字段/路由的落点；以及不允许旁路的位置。
7. **示例或测试指针**：真实调用方路径与测试文件；不内联签名或教程式步骤。
8. **相关链接**：域 README、ADR、模块 AGENTS 与术语表。

## 变更记录

- 2026-11-12：按 ADR-0008 建能力域二级目录；contract / yaml / catalog / resolve 写实，其余五页留可执行骨架。
- 2026-11-14：client 翼随包抽象 2 写实。
- 2026-11-15：control / assembly / providers / dsh 随包抽象 3 写实，索引状态与矩阵包表全量对齐。
- 2026-12-17：按 ADR-0011 与规格 #139 落文档组织约定与单索引；补 reference / agents 逐篇登记、ADR 目录表、research 链接、归档区与模板，不改存量文档正文。
- 2026-12-17：阶段 1 存量整理（#142）——reference 分诊（两篇归档、prompt-preview 升现行并去重、i18n / tsx 标历史与改指针），清扫审计漂移，补 `diagnostic-text` 窄子入口与 `agentAssembly` / `prompt-preview` 清单。
- 2026-12-17：阶段 2 概念化（#143）——GLOSSARY 词条 owner 全覆盖并归并专题；九域 README 补齐固定六小节与概念地图；按 exports / 高频判据建立 5 份模块 AGENTS；新增九域概念指标报表与基线（只报表不阻断）。
- 2026-12-17：阶段 3 守卫与基线（#144）——新增文档链接、领域文档、文档索引、必备小节四项守卫（各配 self-test 与基线 JSON 及 `--write-*` 命令），概念地图解析入 self-test；写入守卫与基线更新 SOP，README / 说明统一为静态守卫 13 项（`self-test` + 12 步）。
- 2026-12-17：核心 API reference 骨架——新增 [control.md](reference/control.md) 的 reference 条目模板与 `ControlSnapshot` 高频样板，登记入跨域专题；doc-links / doc-index 基线随文档计数变化同步重写。
- 2026-12-17：核心 API reference 第二篇——新增 [contract.md](reference/contract.md)（30 个 contract 主条目与 Tier B 子条目，八项模板：Tier A 详写、Tier B 紧凑），登记入跨域专题；合入只读「覆盖矩阵」步骤（`scripts/checklist/coverage-matrix.mjs`，不阻断、生成物不入库），静态守卫与说明统一为 14 项（`self-test` + 13 步）；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：核心 API reference 合入域参考页（1/5）——[control.md](reference/control.md) 扩为完整页：保留条目模板与 `ControlSnapshot` 样板，新增 26 个条目（Tier A 详写、Tier B 紧凑），跨域专题说明同步更新；doc-links 基线随链接计数变化同步重写。
- 2026-12-17：核心 API reference 合入域参考页（2/5）——新增 [assembly.md](reference/assembly.md)（Tier A/B 主条目与分段投影常用符号）与 [resolve.md](reference/resolve.md)（Tier A/B 主条目、模型链上下文与观测投影），登记入跨域专题；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：核心 API reference 合入域参考页（3/5）——新增 [catalog.md](reference/catalog.md)（读面端口、文档解析、registry、别名与 roots）、[providers.md](reference/providers.md)（成员注册表与文件系统适配器）与 [yaml.md](reference/yaml.md)（frontmatter 字段表与 `FrontmatterField`），登记入跨域专题；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：核心 API reference 合入域参考页（4/5）——新增 [dsh.md](reference/dsh.md)（Tier A/B 全部 11 个导出符号：翻译器、宿主路由与 summon），登记入跨域专题；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：核心 API reference 合入域参考页（5/5）——新增 [client.md](reference/client.md)（Tier A/B 主条目、三个导出 class 与 `dsh/client` 接线恢复 C1–C5），登记入跨域专题；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：文档守卫 harness 收拢——四份文档守卫共用 `scripts/checklist/doc-guard.mjs` 的共享基线协议（只保留 `analyze` 与计数 / 文案，基线仍一守卫一份只读 JSON）；不改变守卫 CLI、基线 JSON 与输出。
- 2026-12-17：Learn / Guides 与按 mode 的快速开始（审计 F1）——新增 `docs/learn/` 五篇（概念 home + 学习地图）、`docs/guides/` 三篇（入口 + 两个任务指南）与 `docs/guides/quick-starts/` 三篇（dsh-bundle / cordis-rows / library-api）；本页置入三张登记表，快速开始排首位；文档范围与索引守卫纳入 `learn` / `guides`（均不算能力域），self-test 补扫描与漏登记断言；doc-index / doc-links 基线随文档计数变化同步重写。
- 2026-12-17：文档主体收敛（审计 F2 / F6 / F8 / F9）——reference 条目模板迁入本页「模板」单一出处，各域参考页改为指针；`contract.md` 的 `FrontmatterField` 子条目改为指向 yaml.md 的 gloss；`assembly.md` / `resolve.md` 的覆盖符号表与 `contract.md` 的覆盖口径移除；本页 SOP 改指 `scripts/` 守卫实现；根 README 移除与 `steps.mjs` 漂移的步骤清单；新增写法约定（中文正文、源码真相）；document links 守卫新增 heading 锚点校验（断 `#fragment` 报错）。
- 2026-12-17：文档守卫分层覆盖（审计 F3）——新增文档覆盖守卫（`scripts/checklist/doc-coverage.mjs` 与基线），按 Tier A/B 公共导出 ↔ `docs/reference/` 条目双向核对：公共导出必须有唯一条目，条目必须绑定公共导出或列入显式白名单，同名符号按所属域 / 导出页消歧义；覆盖矩阵改为独立只读报表 CLI，`pnpm run check` 的「覆盖矩阵」步骤替换为「文档覆盖」（静态守卫仍为 14 项）；五项文档守卫共享基线协议，自测补消歧义 / 缺条目 / 重复 / 白名单断言；`contract.md` 的 `FrontmatterField` 子条目由重复标题改为 gloss 段落。
- 2026-12-17：文档示例全量分类与检查（审计 F4）——新增文档示例守卫（`scripts/checklist/doc-examples.mjs` 与基线）：现行文档每个 fenced code block 必须显式分类，`ts` / `tsx` / `js` 块由 TypeScript 按当前源码和 package 入口检查（不依赖 `lib/`），其余块追加 `not-code`；补全 `i18n.md` / `tsx.md` / `library-api.md` 的示例上下文，使全部 10 个 TS / TSX / JS 块可编译；静态守卫与说明统一为 15 项（`self-test` + 14 步），自测补分类 / 类型错误 / TSX / 基线断言。
- 2026-12-17：文档交叉链接守卫（审计 F5）——新增 `scripts/checklist/doc-crosslinks.mjs` 与基线：Learn / Guides（含 quick-starts）围栏外公共导出 inline-code 提及必须链接到按域绑定的 Reference 条目，每个 Reference 条目至少链接一个真实 Learn heading 锚点；补 `contract.md` 的 `AssemblySection` 与 `resolve.md` 的 `DEGRADED_FAILURES` / `RATE_LIMIT_STREAK` 条目，为全部 140 个条目补 Learn 概念链接；静态守卫与说明统一为 16 项（`self-test` + 15 步），文档守卫共七项。
- 2026-12-17：文档 URL 清单与路径根守卫（审计 F7）——新增 `scripts/checklist/doc-urls.mjs` 与基线 `doc-urls-baseline.json`：已发布 URL 清单覆盖现行文档每页与每个 heading anchor（仓库相对路径，不写 base URI），页面 / 锚点离开清单分别以 `redirects` / `aliases` 声明并永久保留（历史 `docs/reference/agent-assembly.md` / `docs/reference/core-design.md` 迁往 `docs/archive/` 与 `#9-预览读面` 锚点登记在内），目标须存在、可链式解析且不得成环；文档与清单禁止 base URI、带 scheme 的 URI、机器绝对路径与不在允许根内的路径根（只允许开发根、DSH 参考根与运行时 `$DSH_HOME` 根）；`paths.mjs` 的 `DSH_SOURCE` 默认值改为开发根 `.vendor/deepseek-harness`，清洗文档里的旧 home 与临时目录路径；静态守卫与说明统一为 17 项（`self-test` + 16 步），文档守卫共八项。
- 2026-12-18：项目 Skills 纳入文档维护——新增「项目 Skills」索引表（登记 6 个 `.agents/skills/<name>/SKILL.md`）与 `doc-skills` 守卫（只核对目录形状与 YAML frontmatter：`name` 与目录名一致且为 kebab-case ≤64 字符、`description` 必填且 ≤1024 字符，不评价知识内容）；项目 Skills 的 `SKILL.md` 纳入现行文档范围，参与文档示例、文档链接、文档 URL（URL 清单含 skill 页与 heading anchor）与 anchors 扫描；skill 示例中的伪链接收为多反引号行内代码，`file 协议 URI` 文案规避路径根扫描；静态守卫统一为 18 项（`self-test` + 17 步），文档守卫共九项；doc-links / doc-examples / doc-urls / doc-index / doc-skills 基线随文档与 Skills 计数变化重写。
- 2026-12-18：client UI slot 化文档收口（#158）——重写 GLOSSARY 的界面翼 / 面板 chunk / slots 注册 / 全局译者运行时词条并新增子槽、所有者属性、视图条目、页签来源与译者三层；`docs/dsh/README.md` 写入 `agentAtelier.views` 运行时契约，client / dsh README、模块 AGENTS、Learn、Reference、harness-facts 与 ADR-0004 / 0008 / 0012 的修订指针按最终代码对齐；文档守卫基线随计数变化重写。
- 2026-12-20：Vite 客户端构建评审收口（#173）——client 主壳与 chunk 运行期值改走 control 浏览器安全窄子入口（`query.ts` / `model-entry.ts` / `client-errors.ts` / `diagnostic-text.ts`）并登记矩阵与子入口清单；构建配置拆入 `scripts/client-build/` 内聚模块，source map 路径策略统一为根相对虚拟路径，chunk 元数据与命名规则单一来源；文档区分源码层封口与产物层共享 chunk，ADR-0008 / 0012 恢复原文并追加 #173 修订。
- 2026-12-20：服务端关系投影与健康观测接缝（#194）——control 新增 registry-view 纯投影 / 健康观测三态与 ControlCore.registryView；catalog 公开 modelGroupOf 单源 helper；/chain 顶层新增 healthObservation，summon 行提供内部只读观测服务键；文档、GLOSSARY 与控制概念地图及守卫基线同步。
- 2026-12-20：registry-view 只读路由与 wire 契约收口（#195）——新增 GET /agent-atelier/registry-view，显式只读路由集合（state / registry-view）不要求 mutation marker / body；按 #191 严格校验 space / kind / sort / direction / onlyIssues / text / 重复与未知参数，坏 cwd 软回退；返回 200 的 RegistryView 并保持 /state 与 prompt-preview 围栏不变；文档与基线同步。
- 2026-12-20：客户端模型关系列表迁移到服务端投影 DTO（#196）——新增可选 RegistryViewPort 与内存 / HTTP 适配器实现、RegistryViewHandler 注入；模型关联 chunk 改为消费 RegistryView 的行 / 计数 / 可用性 / 组事实 / healthObservation 与服务端查询结果（可中止、迟到丢弃、已见行缓存、写后重取），删除本地行构造 / 查询求值 / 池与组折叠规则 / 类型镜像及整组多笔计划；保留 snapshot 供提示词页与详情写表单过渡；文档、Reference 与基线同步。
- 2026-12-21：Endpoint 统一接缝定稿（#197）——带日期研究记录 `docs/research/2026-12-21-endpoint-seam-typert-rpc.md` 就地定稿（两路宿主事实核完、§5 收为已定决策、更正「宿主有 online/offline 模式」的错误前提）；新增 [ADR-0013](adr/0013-rpc-primary-face-zero-abstraction.md)（RPC 主面、零抽象、两面入口形状不同、失败沿用 Typert 形状、锁包不锁服务）与 [ADR-0014](adr/0014-read-face-invalidation-token.md)（读面失效令牌、跨两面同值、不做内容哈希、同步留位），[ADR-0004](adr/0004-runtime-cordis-service-base.md) 追加 #197 修订（宿主翼开 `dsh-typert-protocol` 运行期例外）；GLOSSARY 新增 RPC 接缝、双兼容 handler、过程入口 / 资源入口与读面失效令牌四个词条；三张实施票 #198 / #199 / #200 串行。
- 2026-12-22：prompt-lineage 双面接线与客户端端口适配器（#209）——新增 ControlHandler 第十操作 `promptLineage`、宿主 RPC strict descriptor / service 与手写 Client contribution、REST `GET /agent-atelier/prompt-lineage`（仅 `cwd`、ETag / 304、显式只读集合）；新增 `PromptLineagePort` 与 `ReadTokenPort.readPromptLineage`，内存 / HTTP / RPC 三适配器实现并共享读面令牌源；文档、Reference、GLOSSARY、ADR-0013 修订与基线同步。
- 2026-12-23：客户端 controlClient 座位接线与读令牌守卫收窄（#211）——`AgentControlPage` 直接消费 `main` 注入面的 `controlClient` 座位（类型收窄为冻结端口 `ControlClient`，仅座位缺席时回退 HTTP 客户端）；`resolveClientControl` 在本地 `$mount` 失败时折回 REST（`mountEndpointRemote` 原语保持 fail-closed 并清理半挂载），页面仍可挂载自救；`isReadTokenCapable` 改为 `ReadTokenPort` 结构守卫（入参 `unknown`）；文档、Reference 与 GLOSSARY 同步。
- 2026-12-23：Endpoint 操作元数据与 cwd 软边界单一来源（#212）——新增浏览器安全纯数据表 `src/control/client-contract/endpoint-operations.ts`，宿主 strict descriptor、客户端 `DESCRIPTORS` 与 `ENDPOINT_REMOTE_METHODS` 由同一张表派生，参数 `typeSymbol` 跨面统一；`wire.ts` 路由声明表自收敛并派生路径 / 方法 / 只读围栏 / 穷举 handler map；contract 新增四张查询枚举表，`normalizeEndpointCwd` 经 control 公共入口导出并作为唯一 cwd 软规则，内存预览与 RPC 网关参数错误码映射同步；`matrix.mjs` 新增浏览器窄入口运行期传递闭包守卫与 self-test 自检；ADR-0013、文档、Reference 与基线同步。
- 2026-12-27：REST 动作路由资源化与 RPC 单端点清理（#258）——新增规范资源 `GET /agent-atelier/agents/<provider>/<origin>/<name>/document` / `chain-report`、`POST .../prompt-previews`（身份取自路径、`cwd` 取自严格查询、无 HTTP ETag/304）与 `DELETE /agent-atelier/cache`（204、marker-only、全局幂等、不推进令牌）；`/agents` prefix 按具体子资源判定方法与 `Allow`；旧 `/compose` / `/chain` / `/prompt-preview` / `/invalidate` 保留为兼容 alias（旧形状 / 状态不变、同一领域实现驱动），`/plan` / `/commit` / `/registry` 不新增写资源；RPC 保持单 `agent-atelier` namespace 与现有 20 方法不变；ControlHandler 新增三个仅 REST 使用的严格身份读法，ControlClient / 仓库内 HTTP 客户端与 UI 不迁移；ADR-0015 §6、ADR-0013 指针、GLOSSARY、README / Learn / Guides / Reference / 模块 AGENTS 与文档守卫基线同步。
- 2026-12-27：大型 UI 入口组件拆分（W5 / #217）——`AgentsWorkspace`、`AdvisorPanel`、模型关联页（`ModelsPageView` / `ModelRegistryView`）与 `AgentListView` 入口改为薄容器，状态 / effect / 读写管线进入 `features/use-*.ts` 与 chunk 私有 hook，无 React 派生进入 `advisor-model.ts` / `models-page-state.ts` 等纯助手，纯视图组件只收纯 props；旧入口保留单一定义的 re-export / 薄容器，新增组件拆分与 hooks 落点约定、回归测试与文档同步；补齐新进 Tier B 的 `RegistryKind` / `AgentListViewProps` Reference 条目并重写文档守卫基线。
- 2026-12-27：ControlClient.plan 三适配器语义统一（#218）——内存适配器改用共享 `planDirtyEdits`，计划目标只由 `edits[].agentName` 决定，未知 agent 作为 `WritePlan.rejections` 数据返回（不再 404）；首参 `agentName` 保留为冻结签名的兼容位并在 JSDoc 标明待退役；三适配器参数化契约补齐未知 agent、首参失配与跨 agent 混合编辑；文档、Reference 与模块指南同步。
- 2026-12-27：健康观测形状解析单一来源（#214）——control 公共入口值导出 `parseObservationRead`，宿主 `observation-reader` 删除本地副本并复用同一解析器，错误态仍映射为 `observation-invalid-shape` / `observation-read-failed`；共享 fixture 测试覆盖正常形状、缺失字段、坏 `observedAt` 与非法 route；Reference、README、模块指南与守卫基线同步。
- 2026-12-27：写面摘要元数据与写后重算（#256）——`WriteReport.digests` 成为必填字段（`agent:<name>` / `model:<name>`，条目按 `resourceId` 升序、`chunks` 按 slot 升序、`entryETag: null` 时 `[]`）；`WritePlanEntry` 增加 `agentName` 身份映射供 `/commit` 成功行回读摘要；成功写后 `core.invalidate()` 再经一次权威写后 registry 读取/重算产出摘要（仅成功目标，`/registry` 仅 `setSysPrompt`/`addModel`，`deleteModel` 无墓碑、`setAvailable`/别名无条目，部分失败只列成功者，全失败/拒绝写 `[]`），写后读取/摘要失败显式内部错误（wire 500 `internal` / RPC `agent-atelier/internal` / 客户端 500，不返回 200 + 残缺摘要）；`/plan` 保持无摘要元数据；旧兼容 REST 写路由只保留既有 `{cwd, report}` / `{cwd, error, report}` 信封（不附带读面令牌或读面体），RPC strict result codec 校验必填 `digests`，客户端只透传不计算；新增 `src/control/write-kernel/write-digests.ts`、写路径/失败/哈希复用测试与独立基准 `scripts/bench-write-digests.mjs`（`pnpm run bench:write`，不进 `check`）；文档、Reference、GLOSSARY、模块指南与守卫基线同步；新 REST 资源写路由与资源表示接线按 #228 明确转交 #259。
- 2026-12-27：系统提示词页消费服务端 PromptLineageView（W4 / #216）——新增 `PromptLineageHandler` / `RegistryViewProps.onPromptLineage` 与 `src/client/ui-core/prompt-lineage-request.ts` 页面接线（handler 绑定 `cwd` / `signal`）；系统提示词页删除 `buildPromptCards` 快照平行推导，卡片与模型详情提示词 / 新增校验 / 重映射候选改读服务端 `PromptLineageView`，项目 → 合并回退读 `RegistryView.availability.spaces.project`、重映射受影响集合读 `AliasRow.users`；新增继承投影读取 hook / 页面与接线测试、Reference `PromptLineageHandler` 条目，文档、模块指南与守卫基线同步。
- 2026-12-27：BLAKE3 提示词摘要内核、依赖与位一致基线（#254）——`@napi-rs/blake-hash` 精确 pin 1.4.0 仅由 catalog 私有 helper `src/catalog/digest.ts` 静态导入（矩阵与 self-test 收窄放行，浏览器不可达）；`chunkDigest = BLAKE3(payload)` / `entryDigest = BLAKE3(concat(raw32(chunkDigest)))` 投影为 `AgentDefinition.digests` 与 `ModelDefinition.digests`，摘要状态随两注册表加载代际保存在进程内；新增 [ADR-0015](adr/0015-blake3-prompt-digest.md) 并更新 ADR-0014/0013/0006/0009 指针；新增官方向量/金标/失败关闭/守卫测试、独立基准 `scripts/bench-digest.mjs` 与验证记录；文档、contract/catalog 模块指南与守卫基线同步。
- 2026-12-27：资源管理归属原语与策略管理器协议（#262）——contract 新增 `src/contract/management.ts`（资源身份 `{kind,key,scope}` 与 `RESOURCE_KINDS` 表、owner 引用 / 宿主标签、显式能力位 `PolicyManager` 协议与 `policyManagers` plain-object 服务契约、组态逻辑记录与解析结果、机器诊断）；control 新增纯组态核心 `group-selection.ts`、注册面 / 归属派生 / 路由 `policy-managers.ts`、内置通用管理器 `generic-policy-manager.ts` 与严格单行手术的 `group-state-file.ts`（动态层 v1 映射现有 `project-dsh` / `user-dsh`，组态存同层 `model-groups.yaml`，写不触碰模型条目文件，`unlinked` 读时派生不回落，重复 key / 冲突 owner / 损坏 / 只读 / 不可用均数据化诊断）；dsh/host core 行 provide `policyManagers`；ALL IN 作为 registry 级内部强制有效开关只落服务构造配置 / 测试入口（非 mode、不进写面、不改写或伪造持久组态）；#264 读面字段与 #265 写面不在本票；补 `test/group-selection.test.ts` / `test/policy-managers.test.ts` / `test/generic-policy-manager.test.ts`，更新 GLOSSARY、Reference、各域 README / 模块 AGENTS 与守卫基线。
- 2026-12-27：模型提示词组选择读面与浏览器 DTO（#264）——扩展 `RegistryView.groups`（仅 `kind=model`、仅 E≥1 组）：沿用 `members`（E）、新增 `activeMembers`（A，与 members 同序）、`selection{mode?, active?, configured}`、`management{kind, status, reference?, unlinkedCause?}`（generic/provider/host 区分，provider 引用为不透明对象）、来源指针 `selectionSource` 与组级 / 顶层机器诊断；`unlinked` 保留旧 selection 展示但 A 为空、不回落默认 / 通用管理器，损坏 / 读取失败 / unlinked 使用不同码；孤儿组态记录不造 `members:[]` 假组而以顶层诊断暴露；查询过滤 / 排序不截断组事实、不改 counts，`space` 只收窄成员 `editable`；`PromptLineage` 不变。control 新增内部同代读取 seam `group-read.ts`，core 经 `resolvePolicyManagers` / `resolveGroupSelectionOwner` 消费 #262 解析；contract `PolicyManager` 增补只读 `listGroupSelections`（供孤儿诊断，不动写面能力表）；`/registry-view` 内容清单分类覆盖新字段并改由这些字段影响令牌；客户端新增 registry chunk 私有纯模块 `group-selection-state.ts` 三态派生（E===0 不 checked），DTO 仅经 control 公共入口 type-only 导出、`chunk-contracts` 不重导出 / 镜像、不新增窄入口与 UI 控件；文档、Reference、GLOSSARY、模块 AGENTS 与守卫基线同步（写面 #265 / 组可用性开关 #266 仍另票）。
- 2026-12-27：模型提示词组选择写面（#265）——新增独立单组选择写面 `ControlCore.planGroupSelection` / `applyGroupSelection`、`src/control/model-group/group-selection-write.ts`（五操作 `selectAll` / `clear` / `invert` / `unlink` / `deleteGroupState`、服务端按 `modelGroupOf` 解析 E、独立 `wbase:v1:` 读集 base、`invert` 强制 base 与 `409 stale-plan` 优先于计划拒绝且零写、幂等 `unchanged` 不写盘、共享写锁与保守失效 + 成功写后一次权威读取 / 重算、报告区分本地逐文件行与策略管理器结果词汇不伪造 `file` 行）；REST `PATCH /agent-atelier/model-groups/selection`（及 `POST .../selection/plan`）与 RPC `planGroupSelection` / `applyGroupSelection`（可选 `mode: 'stream'` 发送 `accepted → committed → state` 帧，仅原子写成功 + 写后回读成功才发 `committed`；REST 一元降级）；新增可选客户端能力端口 `GroupSelectionPort` 与三适配器实现共享契约测试（不扩冻结 `ControlClient`）；补齐 `diagnostic.write.*` 拒绝码与槽位及字典；更新 control/dsh/RPC/客户端文档、Reference、GLOSSARY、模块指南与守卫基线。
- 2026-12-27：新 REST/RPC 单实体资源写面与客户端写端口（#261）——在 #259 的 `planResource` / `applyResourcePlan` 内核上接线：REST `PATCH /agent-atelier/agents/<provider>/<origin>/<name>`、`PATCH/POST/DELETE /agent-atelier/models/<modelName>`、`PATCH/POST/DELETE /agent-atelier/aliases/<alias>`（body `edits[]` + 可选 `base`，PATCH 200 / POST 201 / DELETE 204，成功返回更新后资源表示 / 状态、顶层可带 `unchanged: true`，不套 `WriteReport` / 读面令牌 / 读面体，无 `If-Match`）；按 #228 例外另立只读写计划资源 `POST .../write-plans`（body 只带 `edits`、`cwd` 严格查询、响应为 `WritePlan` 本体、不接收 base）；错误语义严格（资源 reader 信封 400 `invalid-request`、计划拒绝 400 `edit-rejected` + `rejections`、base 不符 409 `stale-plan` 优先、写阶段非 2xx 带完整 report、写后摘要失败显式内部错误）；RPC 新增 `planAgentWrite` / `applyAgentWrite` / `planModelWrite` / `applyModelWrite` / `planAliasWrite` / `applyAliasWrite`（plan `{cwd, plan}` 带 base、apply `{cwd, report}` 必填 digests；26 操作同步 `ENDPOINT_OPERATIONS` / strict descriptor / remote / 客户端贡献）；新增可选 `ResourceWritePort`（不扩冻结 `ControlClient`），内存 / HTTP / RPC 三适配器归一为 `{status, resource?, unchanged}` 并跑同一契约套件，HTTP 客户端扩 PATCH / DELETE、全部非 GET 请求 marker + content-type、路径段百分号编码、客户端不计算摘要；旧 `/plan` `/commit` `/registry` 与旧 RPC / 客户端成员保持原形状；`agent` 资源写支持严格三元身份；文档、Reference、GLOSSARY、ADR-0013/0015 修订、模块指南与守卫基线同步。
- 2026-12-27：strict result codec 运行期校验落地（W1 / #213）——`src/dsh/host/endpoint.ts` 的 28 个结果 codec 全部经 `strictResultCodec` 补 `encode`（复用同一 strict `parse`），宿主 Gateway `/api` 的 `encodeRpcResult` 对一元结果执行 `encode` 从而真实运行期校验，畸形结果在宿主侧以 `gateway/internal` 被拒绝；`applyGroupSelection` 的 stream 下行不经 Gateway 结果 codec，宿主 `groupSelectionStream` 用同一 `readGroupSelectionFrameValue` 逐帧校验（畸形帧折 `agent-atelier/internal`）；客户端 result codec 不设 `decode`、不在浏览器重复解析；新增 `test/host-result-codec-runtime.test.ts`（真实宿主 Gateway + 真实 Client Remote 往返正负例），`test/endpoint-seam.test.ts` / `test/control-write-digests.test.ts` 改走 `encode` hook；RPC 方法集合保持 28 个不变，文档、Reference、模块 AGENTS 与守卫基线同步。
- 2026-12-27：模型成员关系写能力（#267）——按 #270 决议扩展单实体模型资源写面：新增第 8 种 `RegistryEdit` `setModelGroup`（`modelGroup` 为 `''` / `undefined` 删除字段行、字段不存在零写 `unchanged`，非空值按字面写入含等于自身 `modelName`）并给 `addModel` 增加可选 `modelGroup`（空串不写行）；非清空值复用 `groupKeyProblem`（`MAX_GROUP_KEY_LENGTH` / `groupKeyProblem` 迁入 `group-selection.ts` 单一来源），无效拒绝 `invalid-group-key` + `diagnostic.write.invalidGroupKey`（params `group` / `reason`）；`RESOURCE_EDIT_KINDS.model`、wire 穷举 reader 表、legacy `/registry`、REST `PATCH /agent-atelier/models/<name>`、RPC `planModelWrite` / `applyModelWrite` 与 `resourceWriteMethodOf` 同步；`setModelGroup` 不产出提示词摘要目标（`PROMPT_AFFECTING_EDIT_KINDS` 与 `resourceDigestTargets` 收成 `registryEditDigestTargets` 单一来源，`digests: []`）；不碰 `model-groups.yaml` / 组态 / `available` / 管理归属 / 策略管理器；新增 `test/control-model-group-edit.test.ts`，文档 / Reference / AGENTS / 守卫基线同步。
- 2026-12-27：移除客户端 `ControlSnapshot` 过渡消费（#268）——为浏览器控制客户端新增可选 `AgentReadPort`（`listAgents(options?)` → `AgentCollectionPayload`；`src/control/client-contract/agent-read-port.ts`，经 `src/control/index.ts` type-only 导出，内存 / HTTP / RPC 三适配器实现，`ControlClientWithCapabilities` 交集包含它）；系统提示词预览名单改为经主壳 `agentListHandlerOf` 绑定的 `RegistryViewProps.onAgentList` 读 `/agents` 集合（chunk 私有 `use-preview-agent-list.ts`：可中止、迟到丢弃、失败重试、loading / ready / error / 未接线四态如实呈现，名单就绪后仅校正选择且不自动请求预览，选中项被移除时中止在途预览并重置选择）；新增显式 `refreshKey` 刷新信号（仅成功回读推进；写后回读失败经 `outcome.reloadError` 触发本地重试），移除 `RegistryViewProps.snapshot` 与 `RegistryWriteOutcome.snapshot`，模型关联 / 系统提示词两页不再消费 `ControlSnapshot`（shell / 列表 / 顾问 / 编辑器保持快照主读路径）；新增 `test/agent-read-port.test.ts` 与 `test/agent-list-request.test.ts`，文档 / Reference / AGENTS / 守卫基线同步。
- 2026-12-27：组可用性开关的客户端迁移与 GroupSection 整组启停（#269）——新增可选 `GroupAvailabilityPort`（`applyGroupAvailability(request, options?)`，`src/control/client-contract/group-availability-port.ts`，经 `src/control/index.ts` type-only / 值导出 `isGroupAvailabilityCapable` 与 `groupAvailabilityResultOrThrow`；内存 / HTTP / RPC 三适配器实现并跑共享契约，HTTP 走 `PATCH /agent-atelier/model-groups/availability`，成功 / 未变返回 `GroupAvailabilityWriteReport`，计划拒绝 400 `edit-rejected` + `rejections`、写阶段失败带 `report` 的 `ControlClientError`，不扩冻结 `ControlClient`）；新增 `GroupAvailabilityHandler` / `RegistryViewProps.onGroupAvailability` 与 `src/client/ui-core/group-availability-request.ts` 页面 binder（只注入 models slice，能力缺席时按钮禁用 + 未接入说明）；`GroupSection` 恢复 `.model-group-action-row` 整组启停按钮（动作只由 `group.available` 推导，文案整组停用 / 整组启用，成员 ≤1 隐藏，不枚举成员 / 不拼 `edits[]`，不按空间 / 只读过滤，点击期间统一 `writeBusy`），成功 / `skipped` / `unchanged` / 计划拒绝 / 写失败复用模型详情 `WriteFeedback` 并结构化呈现；投影读升级为 token 感知（`RegistryViewHandler` 接受 `{ signal?, ifNoneMatch? }` 并返回 `fresh` + 可选 `etag` / `not-modified`；页面 binder 优先 `ReadTokenPort.readRegistryView`，缺能力回退无 etag；chunk 按 handler + 查询缓存 etag，组写成功后异步条件回读一次，304 / 同 token 不动、token 变替换、无 etag 降级一次无条件重取、不重试、拒绝 / 失败不回读）；新增 `test/group-availability-port.test.ts` / `test/group-availability-request.test.ts` / `test/registry-group-availability.test.tsx` 并扩展模型详情、模型视图、页面与工作空间回归；文档、Reference、GLOSSARY、模块 AGENTS 与守卫基线同步。
- 2026-12-27：组可用性开关的组级写面（#266）——新增 `ControlCore.applyGroupAvailability` 与内部纯规划模块 `src/control/model-group/group-availability-write.ts`；REST `PATCH /agent-atelier/model-groups/availability`（body `{ cwd?, group, action: 'open' | 'close' }`，组键任意字符串只在 body）与一元 RPC `applyGroupAvailability`（操作表 29 方法、宿主 strict codec / service、客户端 remote contribution），无 plan / base / stream；单写锁内保守失效并按 `modelGroupOf` 从合并生效快照求 E，展开既有 `setAvailable` 编辑（不新增编辑种类）；`open` 严格拒绝只读触发者、`close` 跳过只读成员并把 `skipped` / `unchanged` 放在 `GroupAvailabilityWriteReport` 顶层，`digests: []`；不碰组态 / 管理归属 / 策略管理器；回归测试 `test/control-group-availability.test.ts`，文档 / Reference / AGENTS 同步。

- 2026-12-27：前端切换新后端与 #257 地图收尾（#257）——新增可选 `AgentResourceReadPort`（`readAgentDocument` / `readAgentChainReport` / `readAgentPromptPreview`，三适配器实现：REST 走规范 `.../document` / `.../chain-report` / `.../prompt-previews`，RPC 走既有规范 `compose` / `chain` / `promptPreview`，内存委托 core 严格身份读取）；HTTP 适配器 `invalidate()` 改走 `DELETE /cache`；界面翼编辑器文档读 / 写入迁到 `AgentResourceReadPort` + `ResourceWritePort`（agent plan/apply 带 base），链报告与提示词预览经当前 agent 行解析严格身份走 `AgentResourceReadPort`，registry 写通道迁到 model / alias 资源 plan/apply，操作历史改为结果行（成功 / 写阶段 report / 拒绝）；`composeError` 同时映射 `ResourceNotFoundError` 为 404；新增 `test/agent-resource-read-port.test.ts` 并更新页面 / 工作空间 / 写通道 / 预览接缝测试，旧 `compose` / `chainReport` / `plan` / `commit` / `applyRegistryEdit` 不再由界面调用；文档、Reference（`AgentResourceReadPort` / `AgentResourceIdentity` / `AgentAtelierRpcRemote`）、Learn、Guides、模块 AGENTS 与守卫基线同步。

- 2026-12-28：chunks 读资源、删除 document 与 RPC 具名 chunks 方法（#276）——删除 `GET .../agents/<provider>/<origin>/<name>/document` 与 handler `agentDocument`；新增 agent / model `GET .../chunks`（纯 JSON 数组 `[{slot,text,etag}]`，槽位升序、无 HTTP ETag/304、只收 GET、软 `cwd`、400/404 语义），保留 `.../chunks/<slot>` 的 text/plain + 强 ETag + 精确 304/404；父详情返回字节精确 `framing` / `blocks`；RPC 追加具名 `agentChunks` / `modelChunks`（31 方法表、宿主 strict descriptor / service / result codec、客户端贡献、RPC 客户端与内存适配器同步）；客户端 `AgentResourceReadPort` 改为 `readAgentDetail` / `readAgentChunks`，编辑器经父详情组合文档；文档、Reference、GLOSSARY、模块 AGENTS 与守卫基线同步。
- 2026-12-28：cwd 作用域缓存分区与作用域失效（#277）——两个 registry 的 lazy memo / digestStates 与 `ControlCore.invalidate({cwd})` 按解析后的 projectRoot 或用户全局 `''` 分区；`DELETE /agent-atelier/cache?cwd=` 软边界（重复 / 未知 400、缺失 / 坏 / 不存在走用户全局、204 marker-only 幂等、不推进令牌），旧 `POST /invalidate` 仍全清；RPC `invalidate(cwd?, signal?)`、三适配器与客户端切空间 / 手动刷新时机同步（切空间不删缓存、手动刷新带 cwd）；写后按实际受影响作用域级联，覆盖 `attachWriteDigests`、组选择与组可用性写面，并识别 `resolveDshHome()/agents` 与 `resolveAgentsHome()/agents` 两个用户层根；文档、Reference 与守卫基线同步。
- 2026-12-28：`/agents` 集合与详情承载轻量诊断计数（#278）——`AgentResource` / `AgentDetailPayload` 增加 `diagnostics: {errors,hints}`（始终两项、非负整数、无逐条明细），core 经内部纯 helper 与 `/findings` 共用归属 / 严重度规则，集合 / 详情 / RPC / 内存同值；宿主 strict result codec 校验非负整数；`/models` / `/aliases` 与 `/registry-view` 不改；文档、Reference、GLOSSARY、模块 AGENTS 与守卫基线同步。
- 2026-12-28：客户端按需读取、视图激活模型与 `/agents` 诊断计数消费（#279）——壳只读 `/state`（`ReadTokenPort.readSnapshot`），四个内置视图首次激活才挂载、hidden 保活、隐藏冻结切片且陈旧只在重新激活重取；各页签独立按清单读取（智能体页 `/agents` + 选中父详情 / chunks + 顾问展开四项并行、模型关联页 `registry-view` + `prompt-lineage` + 显式别名 `chain-report`、系统提示词页 `prompt-lineage` + `/agents` + 按需预览、历史零读取，`/registry-layers` 零请求）；列表消费 `/agents.diagnostics` 并删除客户端 findings 扫描；新增可选 `DiagnosticReadPort`；写成功只推进 `refreshKey`，手动刷新 `DELETE /cache?cwd=` + `/state` + 当前页签清单，切空间只校验 `/state` 并读当前页签清单；UI 运行时零 `ControlSnapshot` / `snapshot()` 调用；`RegistryView` 附带 `agentIdentities` 供模型关联页链路身份解析，提示词预览身份取自本页 `/agents` 名单；文档、Reference、GLOSSARY、模块 AGENTS 与守卫基线同步。
- 2026-12-29：control 子包化与读面收口（W1 / #298-#301）——矩阵层模型支持 `control/<domain>/` 子层、`typeEntries` 与 `browserSafe` 标记及闭包守卫（#298）；注册 `control/client-contract` 浏览器安全子层并迁移十个纯客户端模块（#299）；抽出 `control/document` 文档深模块，承载块组合、文档类型与 `AgentDetailPayload`、同源详情读取与 v1 单槽 chunk helper，REST 集合式 chunks 数组移除、只留单槽 `.../chunks/<slot>`（#300）；落地面读同构、模型详情内容清单 ETag/304 与编辑器单次 `readAgentDetail`（#301）；评审收口补齐 HTTP 详情成功响应字段校验，统一文档单槽常量来源与 contract 运行期授权，收敛矩阵入口视图，校正父子层依赖方向与读面文档。

- 2026-12-29：control 类型合同按领域归还（W2-类型合同 / #302）——在 browser-safe `client-contract` 子层新增纯类型叶子 `call-contract.ts`（`ControlClient` / `ControlClientOptions`，零运行期导入导出、只 type-import 领域类型）与 `read-contract.ts`（ControlFinding 族 / `ControlScope` / `ControlStatePayload` / `SnapshotAgent` / `ControlSnapshot`）；`AgentListQuery` / `AgentRow` 归 `query.ts`，文档编辑族（`DocumentEdit` 等）归 `document/types.ts`，写面契约归 `write-contract.ts`、registry 编辑族归 `registry-edit-contract.ts`、组写操作词汇与组写 DTO 归 `src/control/model-group/group-operation.ts` / `src/control/model-group/group-write-contract.ts`；删除旧聚合 types 模块 不留转发壳，所有源码 / 夹具 import 与 `src/control/index.ts`、`src/index.ts` 导出名保持兼容；矩阵新增 control 运行期 + 纯类型导入图零 SCC、调用合同叶子出边 / 零运行期导出与反向依赖守卫及合成正负自检；文档、Reference、ADR-0013 修订、模块 AGENTS 与守卫基线同步。

- 2026-12-29：Agent 严格身份 31→33 RPC 与共享结果校验器（W2-严格身份与校验 / #304）——共享 RPC 操作表追加严格具名方法 `agentChainReport` / `agentPromptPreview`（31→33，参数 `providerId` / `origin` / `agentName` / `cwd`、cancellation），宿主 strict descriptor / result codec / service 与客户端 contribution 由同一张表派生，RPC 适配器 `readAgentChainReport` / `readAgentPromptPreview` 改调严格方法并透传三元身份，旧 `chain` / `promptPreview` 留给冻结客户端兼容，REST 规范路由与语义不变；严格三元身份查找与统一 `ResourceNotFoundError` 文案收敛到 `control/document` 单一 helper，`ControlCore` 新增最小身份断言 `assertAgentIdentity`，内存预览按预取消 → 503 → 404 → 注入桩顺序执行且桩可选接收严格身份；browser-safe `client-contract/result-validation.ts` 成为 HTTP 成功响应与宿主 strict result codec 的共同字段清单与字段路径错误来源；ADR-0013、文档、Reference、模块 AGENTS 与守卫基线同步。

- 2026-12-29：control 端口迁入 client-contract、别名收口与守卫统一（W2-端口收敛 / #303）——8 个可选能力端口迁入浏览器安全 `client-contract` 子层，删除 8 个 `*CapableControlClient` 转发别名并新增唯一全能力聚合 `ControlClientWithCapabilities`（含 `GroupSelectionPort`）用于三适配器 / 连接器 / 契约夹具；10 个端口各补全唯一全方法 `is<Capability>Capable` 结构守卫与共享结构切片 helper `methodSliceOf`，页面 binder 经精确窄入口消费规范守卫与 `Pick` 切片并删除本地重复接口 / 守卫；矩阵与 self-test 新增端口 browser-safe 归属、运行期 / 类型方向、聚合完整性、共享切片零依赖与反向依赖守卫；文档、GLOSSARY、Reference、ADR-0008 修订、模块 AGENTS 与基线同步。

- 2026-12-29：适配器薄化与 legacy 兼容外层隔离（W2-适配器薄化与兼容外层 / #305）——browser-safe `client-contract` 新增共享纯模块 `call-scope.ts`（调用级 cwd 优先级 `call.cwd` > 构造默认 > 组请求 cwd）、`group-selection-client.ts`（请求元数据提取、错误→终态结果、流式 accepted / committed / state 帧组装与组选 / 组可用性报告形状判定）、`resource-write-port.ts` 的 `resourceWriteOutcomeOf` 与 `client-errors.ts` 的 `writeInternalError` / `resourceWriteError`；HTTP 只保留 URL / 方法 / 头 / marker / cwd 放置 / ETag 引号与 304 / HTTP 错误映射，RPC 只保留命名空间 / 结果信封 / stream 帧 / RemoteError 翻译，内存适配器留在父层 `control/client.ts`；冻结 `ControlClient` 七成员（`snapshot` / `compose` / `chainReport` / `plan` / `commit` / `applyRegistryEdit` / `invalidate`）在 HTTP / RPC 上隔离为显式外层兼容模块 `http-legacy.ts` / `rpc-legacy.ts`，legacy 路由 / 响应不变、新能力路径不调用 legacy 成员、不建跨传输 legacy 抽象；`composeControlSnapshot` / `SnapshotReadInput` 从 `read-resources.ts` 迁入 browser-safe `legacy-snapshot.ts`，只准 legacy `snapshot()` 与兼容测试导入（矩阵与 self-test 新增导入隔离守卫，含新能力模块与后续 W3/W4 子模块负例）；测试按新能力契约（`test/control-client.test.ts`）、legacy 七成员兼容组（`test/control-client-legacy.test.ts`）、legacy 快照（`test/legacy-snapshot.test.ts`）与共享纯 helper 单测分组；ADR-0013、GLOSSARY、Reference、control/dsh README、模块 AGENTS 与守卫基线同步。

- 2026-12-29：统一写内核子包、单写锁与跨子包依赖交接（W3-1 / #306）——新增 `src/control/write-kernel/`（矩阵层 `control/write-kernel`，非 browserSafe）公共入口 `index.ts` 只暴露每 core 一个的 `createWriteKernel` / `WriteKernel`（`planResource` / `applyResource`、`commitPrepared`、`applyRegistryResourceEdit`、`runExclusive`、`invalidateScope` / `invalidateWriteScope` / `invalidateAll`、`planRegistryMembers`、`commitPlannedFiles`）、`writeBaseOf` / `WriteBaseDigest` / `planDocumentEdits` / `writePreparedFile`、依赖自由叶子（`modelLandingOf` / `isReadOnlyModelEntry` / `groupKeyProblem` / `MAX_GROUP_KEY_LENGTH`）与迁入的写 / registry 编辑契约；读集 / 校验 / base manifest / 纯规划 / `commitPlan` / `atomicWriteFile` / 摘要 helper 与 `WriteDigestError` 留内部 seam；`frontmatter-edit.ts` 迁入 `control/document/` 经 `document/index.ts` 导出；legacy 投影 / `planDirtyEdits` / `AgentDocPort` 集中父层 `legacy-writes.ts`；`createControlCore` 持有一个 `WriteKernel` 实例，legacy / 资源 / 组选择 / 组可用性写共用同一 Promise 链写锁与写域失效原语（纯计划不取锁，双 core 不互锁）；矩阵新增 `control/write-kernel` 层、精确入口授权、`yaml`→`document` 与 `document` / `client-errors` / `limits`→kernel 运行期授权、写内核隔离守卫（父层运行期业务 / `group-*` / 合成 `model-group` / `policy-managers` / 深引子层与组写私引负例）；测试按公共契约（`test/control-write-kernel.test.ts`）、内部 seam（`test/control-write-kernel-internal.test.ts`）、单锁（`test/control-write-lock.test.ts`）分层并收口旧深引；Reference、GLOSSARY、control README / 模块 AGENTS 与守卫基线同步。

- 2026-12-29：写后同源资源表示与写结果契约（W3-2 / #307）——按 #293 方案 B 收口 `ResourceWriteOutcome` 为判别联合（200/201 必带 `resource` 可带 `unchanged: true`，204 无 `resource` 且 `unchanged: false`）；RPC `applyAgentWrite` / `applyModelWrite` / `applyAliasWrite` 在既有 `{ cwd, report }` 上平铺附加薄 `resource`（agent 恒有；model / alias 非 DELETE 成功必有、DELETE 缺席；33 方法、方法名与参数表及旧 20 方法结果不变，REST 路由/状态不变），REST 与 RPC 只序列化同一 handler 结果；新增父层 `src/control/resource-projection.ts`（不进内核）作为唯一薄写后表示入口 `readResourceWriteAuthority` / `projectResourceWriteRepresentation`，复用 browser-safe `agentResourceOf` / `modelResourceOf` 与同 `/agents` 同源的 `agentDiagnosticCountsOf` 计数，不读正文、不 compose blocks、不借道 `agentDetail` / `modelDetail` / `listAliases`；写内核经注入 seam 在写后同一权威读取中同时产出 `WriteReport.digests` 与资源表示（非提示词 model / alias 编辑与净零 `unchanged` 也读当前权威表示，DELETE 不读表示、摘要行为不变），读取 / 摘要 / 投影任一失败显式 500 `internal` / `agent-atelier/internal`（仅 `cwd` details）无 report / 残缺 resource，写阶段失败仍按 `foldWriteReport` 带完整 report；wire 删除 `representationOf` 二次补读，宿主 strict result codec 与 `result-validation` 增加 `validateAgentResource` / `validateModelResource` / `validateAliasResource`（校验薄表示形状与禁止字段）并落实方法级存在 / 禁止规则；内存 / HTTP / RPC 客户端按方法执行存在 / 禁止与形状校验（缺 / 畸形 / DELETE 带表示按 500 `internal`）且不再补读 detail / list；补齐 `test/control-write-kernel` / `test/control-write-digests` / `test/control-write-digest-failures` / `test/resource-write-face` / `test/resource-write-port-contract` / `test/host-result-codec-runtime` 覆盖；更新 ADR-0013 / ADR-0015 修订、GLOSSARY、control/dsh README、模块 AGENTS、Reference 与矩阵 self-test。

- 2026-12-30：策略管理与模型组子包、组事实纯核心与依赖接线（W4-1 / #308）——新增服务端二级子包 `src/control/policy-management/`（矩阵层 `control/policy-management`，非 browserSafe，仅依赖 contract）与 `src/control/model-group/`（矩阵层 `control/model-group`，非 browserSafe，node 仅 `node:path`）；`policy-management/index.ts` 承载 `createPolicyManagers` 注册生命周期、`resolveResourceOwnership(s)` 读时派生、显式能力前置校验与通用调用路由（`missingPolicyCapabilities` / `isPolicyManagerOutcome` / `callPolicyManager`），不 import 模型组、无存储 I/O；`model-group/index.ts` 承载组态纯核心、组事实纯核心（`group-facts.ts`）、同代组读取 `readGroupFacts`（经 policy-management 公共入口调用路由）、组选择管理路由 `createPolicyManagement` 与内置通用管理器 / 私有 `model-groups.yaml` 存储，另设独立纯读窄入口 `read.ts` 供 `registry-relation.ts` 与两个纯投影单向消费；拆分 `registry-relation.ts` 后父层只留模型 / 别名 / 层关系核心并单向消费组纯核心（`modelGroupStateOf` 入参收窄为模型条目 + 声明赢家 / 本行声明）；模型落点与组键纯叶子从 write-kernel 最终迁入 `catalog` 公共入口（`model-entry.ts` / `group-key.ts`），`src/control/index.ts` 既有导出名保持兼容；删除旧平铺 `policy-managers.ts` / `group-selection.ts` / `group-state-file.ts` / `generic-policy-manager.ts` / `group-read.ts` 与 write-kernel 的 `model-entry.ts` / `group-key.ts`（不留转发壳）；矩阵新增两层、精确入口授权与模型组 / 策略管理边界守卫（策略管理引模型组、子包反向引父层、写内核引模型组 / 策略管理、关系 / 投影引 write-kernel / policy-management 或模型组公共入口、`client-contract` 对纯读入口仅 typeEntries）及 self-test 正负例；迁移受影响测试并新增策略管理与模型组读侧公共入口契约测试；同步 control / catalog / dsh README、模块 AGENTS、Reference、ADR-0008 修订、docs/README 与守卫基线（`group-*write` 与写面 DTO 留待下一张 W4 票）。
- 2026-12-30：模型组写面、帧/DTO 归属与 core 编排接线（W4-2 / #309）——将组选择写面 `group-selection-write.ts`（请求归一化 / E / 五操作目标与 `unchanged` / 独立 `wbase:v1:` base / 报告组装）、组可用性写面 `group-availability-write.ts`（请求归一化 / catalog `modelGroupOf` 与模型组纯核心声明赢家成员展开 / `open` 只读拒绝与 `close` `skipped` 计划，不反向引关系投影）、组写操作词汇 `group-operation.ts` 与领域写 DTO `group-write-contract.ts` 迁入 `src/control/model-group/` 并从公共入口导出，删除原平铺文件且不留转发壳（`src/control/` 根仅余 #297 白名单 18 个 TS 文件）；accepted → committed → state 传输帧 DTO、`GroupSelectionTerminalResult` 与共享定序常量 `GROUP_SELECTION_STREAM_FRAME_ORDER` 归 browser-safe `src/control/client-contract/group-selection-frames.ts`，领域请求 / 计划 / 报告 / apply 结果仅经矩阵 `typeEntries` 纯类型引用模型组，端口 / HTTP / RPC / 内存适配器 import 同步；core 经唯一 `WriteKernel` 实例与模型组 / policy-management 公共入口保持组选择与组可用性写顺序、保守失效、级联失效与写后一次权威读取语义，移除 core 内重复的拒绝 / 报告组装；矩阵与 self-test 增 `client-contract` 纯类型授权、运行期禁引与模型组反向引父层 / 关系投影负例；更新受影响写面、可用性、客户端、流帧与公共入口契约测试，同步 control README / 模块 AGENTS、Reference、docs/README 与守卫基线。
- 2026-12-30：根目录责任制守卫、GLOSSARY / 文档 / ADR 总账与全路线验收（W4-终态收口 / #310）——`scripts/checklist/matrix.mjs` 新增 `CONTROL_ROOT_ALLOWED_FILES`（18 个责任文件）与 `src/control/*.ts` 直属文件扫描守卫，白名单外报错并提示新能力进子包目录，self-test 增合成正例 / 未知根文件负例并断言白名单恰 18 项；复核 `core.ts` / `endpoint.ts` 薄委托标准后把 core 残留的组选择领域校验 / 拒绝 / 计划 / base / 管理器结果解释与报告组装收口到 `src/control/model-group/` 公共入口（`buildGroupSelectionWriteContext` / `interpretGroupSelectionManagerResult` / `requireAuthoritativeGroupSelectionResolution` / `groupSelectionPlanUnchangedReportOf` / `groupSelectionWrittenReportOf` / `groupAvailabilityReportOf` 等），core 只保留 scope / 依赖适配 / 唯一写锁 / 失效与权威读取编排，endpoint 保持取消守卫 + cwd 归一 + 方法级委托 + 传输中立结果映射；GLOSSARY 清理组键 / 组态 / 激活条目 / 组可用性开关 / 组选择写面 / 策略管理器 / 管理归属 / 内置通用管理器 / ALL IN / 管理诊断 / 写入拒绝 11 条词条至领域不变量并新增「策略管理（policy management）」，实现细节下沉到 Reference / README / AGENTS；重写 `docs/control/README.md`（五个二级子包、公共入口、二级子包与概念归属、根目录 18 文件责任制、组写编排与流帧职责、私有存储边界、测试 seam，删除旧平铺路径表）与 `src/control/AGENTS.md`（子包入口与依赖方向、根目录白名单、core / endpoint 薄委托标准、唯一写锁、内部 seam 与测试分层，删除旧 49 文件表）；同步 `docs/reference/control.md`（删除残留冲突标记，ControlCore / 组写 / createControlHandler 条目按 W4 更新，W4 变更指针）、`docs/reference/dsh.md`、`docs/dsh/README.md`、`src/dsh/AGENTS.md`、`docs/catalog/README.md`、`src/catalog/AGENTS.md`、`docs/README.md` 与 ADR-0008 / ADR-0013 / ADR-0015 的 W4 汇总修订块（不新立 ADR）；全路线验收核对 map #280 的 Decisions so far 覆盖 #281–#297 全部 17 张决策票、`Not yet specified` 为空且观察项在 Notes、地图已关闭，`package.json` exports / `src/index.ts` / `src/control/index.ts` 导出名、`ControlClient` 七成员、`ControlClientWithCapabilities` 十端口、33 个 RPC 方法与 `ControlHandler` 方法集保持不变。

- 2026-12-30：W4 评审 findings 收口（#308–#310）——`test/model-group-read.test.ts` 夹具改中性占位并复核 W4 新增 / 修改文本无品牌或外部模型名；ADR-0008 恢复 `f59d4c4` 旧正文（含旧 #306 / #299 / #173 / #110 条目），W4 终态事实只留顶部 #310 修订块，ADR-0013 / 0015 保持仅追加顶部块（旧路径文字通过 anchors 仅去掉 `src/` 前缀并在此记录偏差）；`scripts/checklist/matrix.mjs` 清理旧平铺名，`WRITE_KERNEL_FORBIDDEN_NAMES` 与模型组深引守卫迁到 `model-group` 路径，并把 `read-manifest.ts` / `agent-diagnostics.ts` 纳入纯投影禁反向引守卫，self-test 同步正负例；`client-contract/group-selection-client.ts` 注释、`docs/control/README.md` 重复端口项与 `docs/README.md` 冲突标记文字清理；GLOSSARY 组选择写面删操作字面量清单、补 `committed` 领域不变量并复核其余清理词条；`model-group` 按职责拆出 `group-protocol.ts` / `group-diagnostics.ts` / `group-selection-base.ts` / `group-selection-context.ts` / `group-selection-report.ts`，统一 `WriteRejection` builder（恢复 unavailable / invalid-selection params）、诊断码映射、资源身份与操作映射，删除死导出，`groupEntryProblem` / `MAX_GROUP_ENTRY_LENGTH` 复用 catalog 组键叶子；`core.ts` 合并 `scopeSnapshotOf`、`stale-plan` 下沉 `isGroupSelectionStalePlan` 并消费 `interpretGroupSelectionManagerResult` 返回的 `affectedPaths`；Reference 更新 `modelGroupOf` 消费方、新增 `groupKeyProblem` / `MAX_GROUP_KEY_LENGTH` / `PolicyManagerOutcome` 条目并修正流帧导出与消费者描述；守卫基线与测试同步。

## 本页不做的事

- 不复制各域的内部模块清单、符号签名与测试用例；细节读分页。
- 不把 ADR、协作规则、参考专题、研究记录或归档当能力域；它们在本页单列登记，不占能力域表的行。
- 不维护 `package.json` 的 exports、`cordis.patch.yml` 的行语义；那是 ADR 与安装面的事。
- 不替能力域决定内部结构；分页没写清的边界回到该域的收口票。
- 不评审项目 skill 的知识内容；只维护目录形状、frontmatter、索引、链接、示例、URL 与基线。
