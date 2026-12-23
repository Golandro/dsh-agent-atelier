# Agent 配置与治理

状态：**现行配置（2026-12-23）**

本页约定项目 Agent 配置的权威根、历史与现状分层、规则与散文生命周期、文档剪枝边界、项目技能路由与禁写条款。相关索引见 [docs/README.md](../../docs/README.md)，文档组织约定见 [ADR-0011](../../docs/adr/0011-document-organization-and-reader-split.md)。

## 权威根与命名空间

- `.agents/`（`agents` 命名空间）是项目 Agent 配置唯一的入库权威根，承载：
  - `.agents/skills/`：项目技能；
  - `.agents/rules/`：规则唯一编辑源。
- 协作与治理文档（`issue-tracker.md`、`triage-labels.md`、`domain.md` 与本页）位于 `docs/agents/`，随 `docs/README.md` 登记并纳入现行文档守卫。
- 本地其他 harness 加载目录与 `.agents/` 的链接 / 投影关系由本机环境统一维护；不写品牌专属目录名，不把本地投影副本当编辑源。
- 技能逻辑命名空间记作 `agents:<name>`；物理 `frontmatter name` 为 kebab-case，与目录同名，不含冒号。

## 历史（防篡改）与现状（状态转移验证）分层

| 对象 | 分层 | 约定 |
| --- | --- | --- |
| 生效项目技能（`.agents/skills/`） | 现状 | 只准新增、原地修改或退役删除；退役须移出目录并同步 `docs/README.md` 与基线，不留 `.bak` 或废弃副本。 |
| 协作与治理文档（`docs/agents/`） | 现状 | 实质修改须同改动更新文件状态行日期与 `docs/README.md` 登记；退役时移出目录并同步索引与基线。 |
| 规则（`.agents/rules/`） | 现状 | 原地修改；保持与本地加载投影内容一致。 |
| ADR 的现行决策效力（`docs/adr/`） | 现状 | 原始论证正文不改；现状推进用顶部「修订（#issue）」块或新 ADR 取代声明，并更新索引。 |
| `verify-atelier` 的 feature map | 现状 | 描述与入口必须有最近实跑证据支撑。 |
| `docs/archive/` 归档文档 | 历史（冻结） | 入库即冻结；归档状态行日期与索引锁死，正文不改。 |
| `docs/research/` 冻结快照 | 历史（冻结） | 入库即冻结快照，不改写。 |
| 单次执行审计流水 / 试错记录 / 复盘原始记录 | 历史（默认不入库） | **默认不入库**：写当次 PR 描述或临时笔记；确需长期留存时归档，入库即只读，只准追加 supersede 更正行，禁止编辑或删除旧行。**严禁放进 `docs/agents/` 或 `.agents/rules/` 冒充现行规则，也不与 ADR 并列命名 decision-log。** |

现状对象按状态转移验证：Agent 配置的现状日期由文件状态行与索引行机械比对；ADR 现状推进保留原始论证并追加修订块或取代声明；feature map 以最近实跑证据为准。历史对象入库即防篡改：归档日期由归档状态行与索引行锁死，冻结快照与原始记录只读，更正只以追加方式记录。

历史流水确需用 TSV 时，格式内联约定如下：单行 TSV，列为 `ts / phase / decision / why / evidence / result`；单元格内去 tab 与换行；`evidence` 只写指针（commit SHA、`file:line`、PR / issue 链接或产物路径），不写段落；以 `=`、`+`、`-`、`@` 开头的单元格前缀 `'` 防公式注入；只记决策点、检查点与转折，不记琐碎动作。

## 规则与散文生命周期闭环

1. **提出候选**：人纠正或人手动斜杠发起 `/retro`，产出按严重度排序的候选清单。
2. **人拍板**：未批准不改规则。
3. **定级落地**：`correction-guide` 按「架构 → 类型 → `scripts/checklist` 守卫 / 测试 → 按需散文」定级落地；`migration-guide` 管大型迁移。
4. **验证门禁**：运行 `pnpm run check`，改脚本另跑 `pnpm run test:script`；可在本地提交，推送由人决定。
5. **剪枝退役**：人发起 `prose-pruning-guide`，只审规则散文。

## 文档剪枝边界与豁免

- 规则剪枝只审规则与指令型散文；永不以「不可编码」为由剪掉：`docs/adr/` 的背景 / 理由 / 修订论证、`docs/learn/`、`docs/guides/`、`docs/reference/` 的人读叙事、`docs/research/` 与 `docs/archive/` 冻结快照、`scripts/checklist/*-baseline.json`、`.vendor/`、`.agents/notes/`。
- 人读产品文档的维护归现有 `atelier-docs-*` 技能与 ADR-0011 体系；两套判据不混用。

## 技能路由与外部接缝表

### 项目技能（`.agents/skills/`）

| 技能 | 职责 | 互不重叠的触发场景 |
| --- | --- | --- |
| `atelier-docs-guides` | `docs/guides/` 与 `docs/guides/quick-starts/` 的任务指南 / 快速开始内容与形状 | 新增或修改 Guide / Quick start，处理其示例、链接、索引与基线 |
| `atelier-docs-learn` | `docs/learn/` 概念学习页、概念唯一 home 与学习地图顺序 | 新增或修改 Learn 概念页，处理 Learn 交叉链接、代码块与基线 |
| `atelier-docs-maintenance` | 仓库文档体系落点、索引登记、同提交更新、能力域边界 / 公共入口 / 不变量变更、守卫与基线（含 URL redirect / alias） | 新增 / 移动 / 归档 / 重命名文档，或修复文档守卫与基线漂移 |
| `atelier-docs-reference` | `docs/reference/` 公共导出条目、覆盖 / 交叉链接 / URL 守卫失败 | 新增或更新公开导出条目，判断符号是否应写入 Reference |
| `lsp-autopilot` | agent-lsp 高层操作选型与升级判定（单符号全景、爆炸半径、安全编辑、服务端重构等） | 一次高层调用可完成的维护动作；`agent-lsp` MCP 可用时优先 |
| `lsp-surgical` | agent-lsp 原子操作、逐步编辑与诊断微操 | 高层工具不可用 / 返回 partial，或需要多文件有序编辑、重命名确认、诊断与格式化 |

`lsp-autopilot` 与 `lsp-surgical` 仅在 `agent-lsp` MCP 可用时生效；高层可完成时不降到原子层。

### 与 `matt-skills` 的分工

- 项目技能负责仓库特定的文档体系与 LSP 操作层；通用工程流程交给 `matt-skills`，两类技能不互相替代，也不改变对方的触发条件。
- 模型可见、可按名引用的 `matt-skills`：`tdd`、`code-review`、`diagnosing-bugs`、`codebase-design`、`domain-modeling`。
- `disable-model-invocation: true` 的 `matt-skills`：`retro`、`to-spec`、`to-tickets`、`implement`、`triage`；它们不出现在模型技能列表里，只能由维护者以斜杠显式发起。

## 术语与禁写条款

- 测试接缝统一用 `seam`；外部输入校验的「边界」保留原义，不改称 `seam`。
- 新增与修改的仓库文本严禁出现任何品牌名称、品牌特色非标目录、外部模型名称、私有会话记录目录路径或跨供应商模型评审要求。
- 可在本地 commit；不代为 push、不自动开 PR，不做多代理 / 多模型扇出；推送由维护者决定。
