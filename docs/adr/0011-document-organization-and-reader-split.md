# 0011 — 文档组织与读者划分：能力域为模块单位、单一显式索引与同提交维护

状态：**2026-12-17 落定**（来源：规格 [#139](https://github.com/Golandro/dsh-agent-atelier/issues/139) / Map [#140](https://github.com/Golandro/dsh-agent-atelier/issues/140)；本票 #141 只落约定与索引，分诊、概念化与守卫按阶段 1–3 执行）。本文只记决策摘要与指针，不复制源码签名；符号真相在 `src/`，现行文档入口见 [docs/README.md](../README.md)。

## 决策

### 模块单位

- 模块单位是 `src/` 顶层的 9 个能力域（布局与包边界见 [ADR-0008](0008-domain-package-layout.md)）；不按技术分层或文件数另造模块。
- 域内子模块默认由父域 README 覆盖；不为 1:1 硬造文档。只有出现两个能分别命名、分别演进、分别负责的 Why，才拆模块或拆文档。
- 拆分评审只看概念簇量化指标（见下），不看篇幅；指标只触发评审，不自动拆模块。

### 入口文档边界

- 入口文档只放稳定内容：职责、心智模型、不变量、何时用 / 何时不用、去哪找细节。
- API 清单、示例、迁移账本放子页或留在源码开头注释；跨域主题（i18n、TSX 写法、错误模型）单独成专题文档，不塞进入口。
- 符号签名只在源码；文档引用名称和指针，不复制签名。

### 读者划分

- 模块 README（`docs/<domain>/README.md`）= 人类以及代为使用 agent 的入口；模块 `AGENTS.md` = 开发 agent 的入口。
- 模块 `AGENTS.md` 位于 `src/<domain>/AGENTS.md`。创建判据：该模块被 `package.json` exports 对外暴露，或开发任务高频；按需创建，不批量建九份。
- 模块 `AGENTS.md` 先读 README 概念地图，再写本模块定位、常用命令、关键符号与落点、测试 seam、不做的事、改动时同提交更新的文档。
- 根 `README.md` 与根 `AGENTS.md` 保持各自读者定位：前者面向使用者 / 安装者，后者面向仓库级开发协作；不互相吞并。

### 唯一显式索引

- `docs/README.md` 是所有现行规范文档的唯一显式索引：能力域表、`docs/reference/` 与 `docs/agents/` 逐篇登记、ADR 目录表、research 目录链接、归档区。
- 新增、移动、退役或归档文档时，同一提交更新 `docs/README.md`；其它文档只做交叉链接，不维护第二份完整清单。
- 索引只回答「去哪一页」，不复制分页结论、模块清单或签名。

### reference 逐篇分诊与归档

- `docs/reference/core-design.md` → 历史快照归档，标「已被 ADR-0008 取代」，不重写正文。
- `docs/reference/agent-assembly.md` → 有效约束并入 `docs/assembly/README.md` 与预览专题后归档。
- `docs/reference/prompt-preview.md` → 升为现行专题入口并去重。
- `docs/reference/i18n.md`、`docs/reference/tsx.md` → 保留现行专题，修数字与历史标记。
- 被取代或退役的文档进入 `docs/archive/` 类别：历史快照，正文冻结，状态行标「归档 + 日期」并注明取代者；不算现行规范，不跟随代码与基线改写。具体分诊执行在阶段 1（#142），本阶段只登记决定与索引。

### 同提交更新

- 改动模块边界、公共入口、不变量、文档位置或文档组织约定时，同一提交更新对应 README / 模块 `AGENTS.md` / `docs/README.md` / ADR（如需）。
- `AGENTS.md` 写明同提交规则与模块 `AGENTS.md` 位置及判据；`docs/README.md` 写明维护约定与模板；三者与本 ADR 互相指针。
- ADR 不可变：只新增，不重写；失效由新 ADR 取代，旧 ADR 标注 Superseded。
- 数字与清单：能机械取数的不在正文写死，改为指向源码入口或守卫输出；必须保留的清单由守卫做源码断言。带日期研究记录保留当时快照。
- 防漂移守卫扩展现有 `pnpm run check`（相对 Markdown 链接、`src/<domain>` ↔ `docs/<domain>/README.md` 双向齐备、索引一致、必备小节，以及概念地图解析）；不新增 CI，不引入 CODEOWNERS。守卫与基线机制在阶段 3（#144）落地，本 ADR 先定约定。

### 概念簇指标（拆模块评审信号）

- **概念**：`GLOSSARY.md` 中标注 owner 域的词条；跨域共享概念归专题，不计入模块（owner 标注在阶段 2 补齐）。
- **概念簇**：模块 README「概念地图」小节按理解簇分组；概念地图是唯一计量数据源，簇划分随文档同提交维护、评审确认。
- **计数**：C = 本域概念数；K = 簇数；H = 最大簇概念数 / C；综合 S = C / H。
- **触发拆模块评审**：K ≥ 2 且至少两簇各含 ≥3 个概念，且 S 越过用九域实测校准的阈值；只触发评审，不自动拆。阈值写入基线报表，先报告不阻断。
- 守卫只解析概念地图计数并输出报表 / 阈值提示，不替人分簇。

### 基线管理

- 每个守卫一份入库只读 JSON 基线：`scripts/checklist/<guard>-baseline.json`。不手改，只由 `node scripts/check.mjs --write-<guard>-baseline` 生成；文件记录生成命令与格式版本。
- 最小字段：`version`（基线格式版本）、`command`（生成命令）、`values`（各计数）。
- 守卫按「实测 == 基线」或棘轮方向判定；失败时给出重跑该 `--write-*` 命令的指引。
- 基线变更与触发它的代码 / 文档改动同提交，并在 git log 留下原因；历史就是基线文件的 git 历史。带日期的 `docs/research/` 不跟随基线。
- 现有 `scripts/checklist/i18n-baseline.json` + `--write-ui-copy-baseline` 是先例；新基线沿用同一模式、按守卫分文件，不合并成单个大 JSON。落地在阶段 3（#144）。

## Considered Options

- **每个子模块 1:1 建文档**：文档数量按实现目录膨胀，父域概念地图失去可读性；否决——默认由父文档覆盖，只有具备独立 Why 才拆。
- **只保留各模块 README，不设总索引**：新增文档不可达，读者与 agent 各自猜入口；否决——`docs/README.md` 作为唯一显式索引。
- **README 同时服务人类和开发 agent，不设模块 AGENTS.md**：稳定概念与开发落点混在一起，README 随实现漂移；否决——读者划分，模块 AGENTS.md 按需创建。
- **用篇幅或复杂度代替概念簇指标触发拆分**：篇幅不表达理解边界，自动拆分没有评审；否决——只以 C/K/H/S 触发评审。
- **把基线手工维护或合并为单个 JSON**：容易漏改、冲突面大、历史不可追溯；否决——按守卫分文件、入库只读、命令生成、同提交更新。

## Consequences

- 文档入口更稳定：README 守住概念地图与边界，开发落点按需进入模块 `AGENTS.md`；`docs/README.md` 成为现行规范文档的唯一显式出口。
- 新增维护负担：改模块边界 / 入口 / 不变量时须同提交更新文档与索引；阶段 3 之后由守卫核对链接、索引与必备小节。
- 阶段 0 只落约定、索引与模板；存量 reference 的迁移、9 域概念地图与 GLOSSARY owner、守卫与基线分别由阶段 1–3 落地，不在本 ADR 中提前实施。
