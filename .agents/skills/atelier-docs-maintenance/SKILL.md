---
name: atelier-docs-maintenance
description: "Use when 需要维护 Agent Atelier 仓库的文档体系：新增/移动/归档或重命名文档、登记 docs/README.md 索引、改动能力域边界/公共入口/不变量，或修复文档守卫与基线（含 URL redirect/alias）漂移。"
user-invocable: true
license: MIT
---

# Agent Atelier 文档维护

本仓没有 CI，也没有 CODEOWNERS；文档基线由 `pnpm run check` 与 pre-commit 守卫。本技能覆盖文档落点、同提交更新、能力域文档与守卫/基线；写 Learn、Guides、Reference 的具体内容时，若上下文提供对应的 `atelier-docs-learn` / `atelier-docs-guides` / `atelier-docs-reference` skill 则配合使用；否则按本节的落点与内容红线执行。

## 文档落点与索引

`docs/README.md` 是所有现行规范文档的唯一显式索引。新增、移动、退役或归档任何文档，都在同一提交登记它；不维护第二份完整清单。

| 文档 | 落点 | 登记 / 备注 |
| --- | --- | --- |
| 快速开始 | `docs/guides/quick-starts/<mode>.md` | 每个 mode 一篇；放 `docs/README.md`「快速开始」表（导航首位）与 `docs/guides/README.md` 表 |
| Learn | `docs/learn/*.md` | `docs/README.md` Learn 表；概念学习顺序写 `docs/learn/README.md` 学习地图 |
| Guides | `docs/guides/*.md` | `docs/README.md` Guides 表与 `docs/guides/README.md` |
| Reference | `docs/reference/*.md` | `docs/README.md` 跨域专题表；状态行 `现行专题（YYYY-MM-DD）` |
| 能力域 README | `docs/<domain>/README.md` | 与 `src/<domain>/` 双向齐备；`docs/README.md` 能力域表；每域只此一篇 |
| 模块 AGENTS | `src/<domain>/AGENTS.md` | 仅当模块被 `package.json` exports 暴露或开发高频，按需创建，不批量建九份 |
| ADR | `docs/adr/NNNN-*.md` | 只新增、不重写；失效标 Superseded；逐篇登记 ADR 目录 |
| 协作文档 | `docs/agents/*.md` | 逐篇登记 |
| 归档 | `docs/archive/*.md` | 正文冻结；状态行 `状态：**归档（YYYY-MM-DD）**` + 取代者；登记归档区，日期与状态行一致 |
| 研究 | `docs/research/*.md` | 带日期冻结快照；只链接目录、不逐篇登记、不参与链接扫描与基线 |
| 根入口 | `README.md` / `AGENTS.md` / `GLOSSARY.md` | README=使用者/安装者；AGENTS=仓库开发协作；GLOSSARY=术语，三者不互相吞并 |

## 同提交更新

改动能力域边界、公共入口、不变量、文档位置或文档组织约定时，同一提交更新对应 `docs/<domain>/README.md`、`src/<domain>/AGENTS.md`、`docs/README.md`、必要时新 ADR。ADR 不可变；research / archive 冻结。

### 能力域 README（六件固定小节，顺序固定）

1. 紧接 H1 的状态行：`状态：**写实|骨架|归档（YYYY-MM-DD）**`
2. `## 职责`
3. `## 概念地图`
4. `## 心智模型与不变量`
5. `## 何时用 / 何时不用`
6. `## 公共入口与链接`

概念地图每条：`- **<簇名>**：<概念 1>、<概念 2>……——<一句解释>`；概念名与 `GLOSSARY.md` 词条一致。开发向小节（关键符号与落点、测试 seam、不做的事、收口边界、依赖方向、文件与职责）在模块有 AGENTS.md 时移入其中，否则留在 README。概念簇指标 C/K/H/S 与阈值保存在 `scripts/checklist/concept-metrics-baseline.json`；`concept-metrics` 步骤只报表不阻断，触发条件为 K≥2、至少两簇各≥3 概念且 S 超阈值（只触发评审，不自动拆模块）；改概念地图或 GLOSSARY owner 后运行 `node scripts/check.mjs --write-concept-metrics-baseline`，保留既有阈值。

## 守卫与基线

文档守卫（8 个，均有 `scripts/checklist/<guard>-baseline.json` 基线）：`doc-coverage`、`doc-examples`、`doc-crosslinks`、`doc-links`、`doc-urls`、`doc-domains`、`doc-index`、`doc-sections`；另有 `concept-metrics`（报表）与 `anchors`。基线只读，不手改 `urls`/`values` 等生成字段；只运行对应 writer，一次一份，审阅 diff 后与触发改动的文档/代码同提交并说明原因；不放宽扫描、不删守卫、不新增 CI。

| 场景 | writer 命令 |
| --- | --- |
| 文档/链接/示例/索引/领域/小节/覆盖/交叉链接计数漂移 | `node scripts/check.mjs --write-doc-<guard>-baseline`（`coverage` / `examples` / `crosslinks` / `links` / `urls` / `domains` / `index` / `sections`） |
| 概念地图或 GLOSSARY owner 变化 | `node scripts/check.mjs --write-concept-metrics-baseline` |
| 其它守卫（ui-copy 等） | 按其失败提示的 `--write-*` 命令 |

`doc-urls` 的 `scripts/checklist/doc-urls-baseline.json` 记录所有现行页面与 heading anchor（仓库相对路径，无 base URI）。页面离开清单时在 `redirects` 声明 `旧页 → 新页`；锚点离开清单时在 `aliases` 声明 `旧页#旧锚 → 新页#新锚`（或父页）。声明永久保留、目标必须存在、可链式解析且不成环；`redirects`/`aliases` 是唯一需手工追加的基线字段，补齐后运行 `--write-doc-urls-baseline`（只重写 `urls`/`values`，缺声明会拒绝写回）。若只移动页面且标题不变，页面 redirect 覆盖原锚点；改标题或删锚点必须补 alias。

## 内容红线

- 只写仓库相对路径或允许根（开发根、`.vendor/deepseek-harness` DSH 参考根、运行时 `$DSH_HOME` 根）；禁止 base URI、带 scheme URI、file 协议 URI、机器绝对路径、越界路径段。
- 不写 `path:line` 锚点（行号会漂）；反引号包裹的 `src/...` 路径必须存在（anchors 守卫）。
- 不复制签名/字段形状；签名与类型真相在源码，文档只写契约、行为与指针。
- 每个 fenced code block 必须显式分类：`ts`/`tsx`/`js` 由 TypeScript 按当前源码检查且不得标 `not-code`；其它语言加 `not-code`（如 ```bash not-code）。
- 相对链接与 heading 锚点必须可解析；一个事实只有一个 home，其它页面链接过去，不重复复述。
- 中文正文为主，英文术语与标识符保留原文；术语用 `GLOSSARY.md` 的定义，不混用同义词。

## 验证

1. 先运行 `node scripts/check.mjs --verbose` 看问题；先修内容/链接/索引，再写基线。
2. 按失败步骤逐份运行对应 `--write-*`；审阅 `git diff` 确认 `values` 只反映本次改动。
3. 最终运行一次 `pnpm run check`（静态守卫 + `tsc --noEmit` + `vitest`）；绿后不重复手跑，pre-commit 会重复同一套。
