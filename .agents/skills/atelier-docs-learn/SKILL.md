---
name: atelier-docs-learn
description: "Use when 需要新增或修改 Agent Atelier 的 Learn 概念页（docs/learn/）、给概念定唯一 home、调整学习地图顺序，或处理 Learn 页的交叉链接、代码块与基线时。"
user-invocable: true
license: MIT
---

# Agent Atelier Learn 写作

Learn 教概念：读者第一次见到的概念在 Learn 有且只有一个 home heading，其它页面链接过去，不重复定义。Reference 描述导出与契约，Guides 只做任务。

## 读前定位

- 文件：`docs/learn/*.md`；入口与学习地图在 `docs/learn/README.md`。先读 `GLOSSARY.md` 确认术语；术语词条带 `_Owner_: <域>` 或专题。
- 先画概念依赖：每个概念依赖哪些概念必须先出现；按序排小节，勿制造前向提及（forward mention）。不可避免时只保留名字 + 链接，并记为代价。
- 结构：先问题（读者想做什么/缺什么，用读者的话）→ 概念（按 glossary 术语，链接前置概念）→ 概念如何运作（简洁示例）→ 它解锁什么（指向后续小节）。Learn 的首篇首节是唯一可以「推销」的地方；其他页面只陈述事实。
- 先广后深、相关概念同节；可选深度/边界/叶子概念放 `<details><summary>…</summary>` aside（默认折叠），不塞进首次定义。

## 写作红线

- 概念名与 `GLOSSARY.md` 一致，不在同页或跨页用同义词替换；同一概念只在它的 Learn heading 定义一次。
- 中文正文为主，英文术语/标识符保留原文；句子短、一句一个想法、陈述事实；不写模糊限制或广告腔。
- 不复制签名/字段类型；签名真相在源码，不写 `path:line`；反引号 `src/...` 必须真实存在（anchors 守卫）。
- 公共导出：Learn 围栏外每次 inline-code 提及公共导出都必须链接到其 Reference 条目（标签包住反引号），锚点是符号名小写 slug，例如 ``[`AgentSourceProvider`](../reference/contract.md#agentsourceprovider)``、``[`AgentRegistry`](../reference/contract.md#agentregistry)``。每次提及都要链，不只第一次。
- 代码块：每个 fenced block 必须显式分类；`ts`/`tsx`/`js` 由 TypeScript 按当前源码检查且不得标 `not-code`；shell/输出/配置/模板等加 `not-code`（如 ```bash not-code、```text not-code）。Learn 页通常不需要代码块；示例只留解问题的内容，不写教程。
- 一个事实只有一个 home：其它 Learn/Guides/Reference 需要时写一行 gloss 并链接过来。Reference 条目依赖你的 heading 锚点链接回 Learn，改名前先核对影响。

## 新页与改动

- 新页放 `docs/learn/<topic>.md`，状态行 `状态：**现行学习文档（YYYY-MM-DD）**。`
- 新页必须在 `docs/README.md` 的 `## Learn` 表登记；在 `docs/learn/README.md` 的「学习地图」加行，并更新前一页的「接着读」保持顺序连续；必要时同步 `docs/README.md` 变更记录。
- 涉及新术语时更新 `GLOSSARY.md`（owner 域或专题）；若导致某域概念地图变化，同步 `docs/<domain>/README.md` 并更新概念指标基线。
- 改/删已有 heading 会改变已发布 URL 锚点：新页面由 writer 写入；锚点离开清单必须在 `scripts/checklist/doc-urls-baseline.json` 的 `aliases` 声明（或页面 `redirects`）后再运行 `node scripts/check.mjs --write-doc-urls-baseline`。

## 验证与基线

1. 先运行 `node scripts/check.mjs --verbose` 看失败；修好内容、链接、索引后再写基线。
2. 只运行触发失败的 writer，一次一份（常见：`--write-doc-index-baseline`、`--write-doc-links-baseline`、`--write-doc-crosslinks-baseline`、`--write-doc-examples-baseline`、`--write-doc-urls-baseline`；改概念地图才加 `--write-concept-metrics-baseline`）；不手改基线 JSON，`values`/`urls` 由命令生成，`redirects`/`aliases` 才手工追加。
3. 审阅 `git diff`，确认基线变化只来自本次文档改动。
4. 最终运行一次 `pnpm run check`（静态守卫 + `tsc --noEmit` + `vitest`）；绿后不重复手跑。

## 交付前自审

- 是否每个概念只在一个 heading 定义，且其它页面链接它？
- 是否按学习地图顺序无前向提及？每节是否问题优先？
- 每个公共导出提及是否链接到 Reference 条目？每个引用的事实是否指向其 home？
- 是否还有模糊措辞 / 同义词 / 复制签名 / 未分类代码块？
