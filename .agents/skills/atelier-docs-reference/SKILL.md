---
name: atelier-docs-reference
description: "Use when 需要在 docs/reference/ 新增或更新公开导出条目、处理文档覆盖/交叉链接/URL 守卫失败，或判断一个符号该不该写进 Reference 时。"
user-invocable: true
license: MIT
---

# Agent Atelier Reference 条目

Reference 手工写每个公开导出的契约与行为，读者已经懂概念；概念教学在 Learn，任务步骤在 Guides。每个公开导出恰好一个条目，条目至少链接一个 Learn heading。

## 条目身份与放置

- 条目 = `docs/reference/*.md` 中标题文本恰为符号名（裸名或反引号）的 h2–h4；锚点是符号名的小写 slug（`FooBar` → `#foobar`）。条目内子标题用模板的编号中文小节，不要用标识符作子标题，否则会被解析成多余条目。
- 放在绑定导出所属域的 `docs/reference/<domain>.md`；同名符号按条目所在页域与导出域消歧义。不要为单个符号新建专题页。
- 新条目追加到该页末尾：同一页的编号子标题（`### 1. 一句话职责` 等）按出现次序生成 `-1`/`-2`… 锚点，插到中间会让既有条目的锚点语义漂移（即使 URL 集合不变）。
- 覆盖（doc-coverage 守卫）：所有 Tier A/B 公共导出必须有唯一条目；每个条目必须绑定公共导出，或已在 `scripts/checklist/doc-coverage.mjs` 的 `ENTRY_ALLOWLIST` 中显式豁免（每条写明理由；不得把公共导出放进白名单；过期豁免也报错）。分层与绑定以 `node scripts/checklist/coverage-matrix.mjs --json` 实测为准。
- 只有新增公共导出（域公共入口 / 窄子入口）才需要新条目；Tier C 导出不强制。不要为不存在的符号、深路径内部符号写条目；仅概念/配置类可写手工专题页，但要避免标识符 heading 被当成未绑定条目。

## 八项条目模板（固定小节，缺项写「无」）

1. **一句话职责** — 回答什么问题、不回答什么。
2. **定义 / 入口** — 真实源码路径与公共出口/窄子入口；不复制签名、不写行号。
3. **行为契约** — 输入、输出、默认值、`null`/`undefined`/布尔语义、顺序、字段缺失含义、适用时的 wire/客户端映射。
4. **不变量与状态 / 生命周期** — 跨调用保持的性质、缓存与失效时机、外部变化响应、快照代际。
5. **错误与失败语义** — throw/reject、错误 Union、数据化降级、abort；哪些失败被吞成数据、哪些必须冒泡。
6. **扩展点** — 注入依赖、注册表、服务解析、新增字段/路由落点；禁止旁路的位置。
7. **示例或测试指针** — 真实调用方路径与测试文件；不内联签名或教程。
8. **相关链接** — 域 README、ADR、模块 AGENTS、GLOSSARY、docs/README；至少一个真实存在的 `docs/learn/*.md#<anchor>`。

## 交叉链接与红线

- 每个条目正文至少一个 Markdown 链接指向真实存在的 `docs/learn/*.md` heading 锚点（只链文件不带锚点不算）。
- Learn/Guides 围栏外每次公共导出 inline-code 提及都必须链接到它绑定的 Reference 条目（标签包住反引号），如 ``[`DocumentEdit`](../reference/control.md#documentedit)``（链接目标按实际域/条目）。
- 不复制签名/字段类型；签名真相在源码；不写 `path:line`；反引号 `src/...` 必须存在（anchors 守卫）。
- 代码块显式分类：`ts`/`tsx`/`js` 由 TypeScript 按当前源码检查且不得标 `not-code`；其它语言加 `not-code`；条目优先用调用方/测试指针代替代码块。
- 只写仓库相对链接或允许根；禁止 base URI、带 scheme URI、file 协议 URI、机器绝对路径；中文正文为主，英文术语/标识符保留原文；术语用 `GLOSSARY.md`。
- 新 reference 页：登记 `docs/README.md` 跨域专题表并写 `状态：**现行专题（YYYY-MM-DD）**。`；同提交更新基线。改/删条目 heading 需在 `scripts/checklist/doc-urls-baseline.json` 的 `aliases` 声明后再重写。

## 验证与基线

1. `node scripts/check.mjs --verbose` 先看失败；修好条目内容、Learn 链接、交叉链接后再写基线。
2. 按失败步骤逐份运行 writer（常见：`--write-doc-coverage-baseline`、`--write-doc-crosslinks-baseline`、`--write-doc-links-baseline`、`--write-doc-urls-baseline`；有代码块才 `--write-doc-examples-baseline`；新页才 `--write-doc-index-baseline`）；不手改 `values`/`urls`，`redirects`/`aliases` 才手工追加；一次一份并审 diff。
3. 最终一次 `pnpm run check`（静态守卫 + `tsc --noEmit` + `vitest`）；绿后不重复手跑。

## 交付前自审

- 是否唯一绑定的公共导出、标题恰为符号名、没有多余标识符子标题？
- 八项是否齐全（缺项写「无」）、无签名/行号、至少一个 Learn heading 链接？
- 所有相对链接/锚点可解析、代码块分类正确、基线只随本次改动变化？
