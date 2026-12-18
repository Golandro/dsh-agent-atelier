---
name: atelier-docs-guides
description: "Use when 需要新增或修改 Agent Atelier 的 Guide 或快速开始（docs/guides/、docs/guides/quick-starts/），把一条任务写成可执行步骤并保持示例、链接、索引与基线通过检查时。"
user-invocable: true
license: MIT
---

# Agent Atelier Guides 与快速开始

Guide = 一个任务、一份做法，标题按开发者会搜索的说法；Quick start = 一个使用 mode 的最短可运行路径。两者不教概念：概念链接回 Learn 的 home。

## 选题与落点

- 任务指南放 `docs/guides/<task>.md`，入口 `docs/guides/README.md`；快速开始放 `docs/guides/quick-starts/<mode>.md`（每个 mode 一篇，如 DSH bundle、Cordis 插件行、库 API）。
- 从真实问题取题（issue、讨论、使用问题、搜索词）；按 API 清单/符号表生成的题属于 Reference，不是 Guide。
- 新增页面登记 `docs/README.md` 的 Guides 表或快速开始表（快速开始在导航首位），并同步 `docs/guides/README.md` 表；可在 `docs/README.md` 变更记录加一行。

## 页面形状（固定顺序）

1. 标题：任务名（按搜索说法）；状态行 `状态：**现行指南（YYYY-MM-DD）**。`（Quick start 标题写 `# Quick start：…`）。
2. `## 你会得到`：1–2 句说明结果（Quick start：该 mode 的第一段可工作代码/结果）。
3. `## 假设`：列出前置条件和需要的 Learn 概念链接；Quick start 不假设读过 Learn。
4. `## 步骤`：每步一个动作 + 可复制代码/命令；步骤里的代码必须能按当前源码工作。
5. `## 完整结果`：完整可运行的最终文件/命令与输出（不重复贴第二份冗余代码；如页面已有唯一完整脚本，写清它就是完整结果）。
6. `## 接下来` / 下一步：链接相关 Learn、Reference 与相邻 Guide。

## 写作红线

- 不教概念、不重复定义；概念写 `[概念名](../learn/...md#anchor)` 链接到 Learn home；术语用 `GLOSSARY.md` 定义。
- 公共导出：围栏外每次 inline-code 提及都必须链接到其 Reference 条目（标签包住反引号），锚点为符号名小写 slug，如 ``[`DocumentEdit`](../../reference/control.md#documentedit)``。每次提及都要链。
- 每个 fenced code block 必须显式分类：`ts`/`tsx`/`js`/`javascript` 由 doc-examples 守卫按当前源码与 package 入口做类型检查，必须可编译且不得标 `not-code`；shell/输出/配置/Markdown 等加 `not-code`（如 ```bash not-code、```text not-code、```markdown not-code）。JS/TS 示例要自包含（import 齐全、变量齐全），不要拆成缺上下文的片段；列表项里的代码块保持正确缩进与围栏闭合。
- 不复制签名/字段形状；签名与类型真相在源码，不写 `path:line`；反引号 `src/...` 必须存在。
- 只写仓库相对链接或允许根（开发根、`.vendor/deepseek-harness`、运行时 `$DSH_HOME`）；禁止 base URI、带 scheme URL、file 协议 URI、机器绝对路径。
- 中文正文为主，英文术语与标识符保留原文；短句、陈述事实、不写广告腔。
- 改/删已有 heading 会改变已发布锚点：在 `scripts/checklist/doc-urls-baseline.json` 的 `aliases` 声明后再重写；纯新增页面由 writer 写入。

## 验证与基线

1. 先 `node scripts/check.mjs --verbose`；修好内容/链接/索引后再写基线。
2. 按失败步骤逐份运行对应 writer（常见：`--write-doc-index-baseline`、`--write-doc-examples-baseline`、`--write-doc-crosslinks-baseline`、`--write-doc-links-baseline`、`--write-doc-urls-baseline`；必要时 `--write-doc-coverage-baseline`）；不手改 JSON 里的 `values`/`urls`，`redirects`/`aliases` 才手工追加；一次一份并审 diff。
3. 最终 `pnpm run check`（静态守卫 + `tsc --noEmit` + `vitest`）跑一次；绿后不重复手跑。
