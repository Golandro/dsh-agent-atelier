#!/usr/bin/env node
/**
 * 本仓守卫的编排入口（本仓无 CI、无远端，所以守卫挂在 `pnpm run check` 与
 * `.githooks/pre-commit` 上）。
 *
 * 判定实现拆在 `scripts/checklist/`，本文件只负责参数解析、按序执行与汇总：
 *   self-test  → checklist/self-test.mjs   自身有牙：合成坏输入断言每条判定能报错
 *   bundle     → checklist/bundle.mjs      运行时依赖不得含 `@deepseek-ai/*`
 *   deps       → checklist/deps.mjs        声明的 devDependency 必须已安装
 *   pnpm store → checklist/pnpm-store.mjs node_modules 的 store 归属合法、无跨 worktree 引用
 *   宿主依赖   → checklist/pin-guard.mjs   本仓镜像依赖 ⊆ pin 的 catalog（票 #119；不比较版本）
 *   形状规则   → checklist/shape-rule.mjs  `src/dsh/host/` 的 `typeof x.method` 探测点必须紧邻
 *                                          `throw` 或在允许名单里（#132 §5 / 票 #134）
 *   matrix     → checklist/matrix.mjs      import 矩阵（AST，ticket 16/17）
 *   ui-copy    → checklist/ui-copy.mjs     输出位硬编码文案的计数棘轮（票 96）＋
 *                                           字典键集 ⊆ 提取器键集的交叉核对（票 111）
 *   概念指标   → checklist/concept-metrics.mjs  九域 C/K/H/S 概念簇指标报表与拆模块评审
 *                                               阈值提示（#143；只报表不阻断）
 *   文档覆盖   → checklist/doc-coverage.mjs    Tier A/B 公共导出 ↔ reference 条目双向覆盖
 *                                               （按域消歧义 + 显式白名单；阻断）
 *   文档示例   → checklist/doc-examples.mjs    现行文档 fenced code block 显式分类；
 *                                               ts/tsx/js 全部由类型检查器按当前源码检查（阻断）
 *   文档交叉链接 → checklist/doc-crosslinks.mjs Learn/Guides 公共导出提及必须链到条目，
 *                                               reference 条目必须链到 Learn heading（阻断）
 *   覆盖矩阵   → checklist/coverage-matrix.mjs  Core API 导出符号分层与覆盖率只读报表
 *                                               （独立 CLI 报表，不在 check 步骤表内）
 *   文档链接   → checklist/doc-links.mjs        现行规范文档的相对 Markdown 链接必须可解析 + 基线（#144）
 *   文档 URL   → checklist/doc-urls.mjs         已发布 URL / heading anchor 清单、redirect / alias、
 *                                               路径根与 base URI 约束 + 基线（审计 F7）
 *   领域文档   → checklist/doc-domains.mjs      src/<domain> ↔ docs/<domain>/README.md 双向齐备 + 索引一致 + 基线（#144）
 *   文档索引   → checklist/doc-index.mjs        docs/README.md 索引登记存在、逐篇登记、状态合法 + 基线（#144）
 *   必备小节   → checklist/doc-sections.mjs     能力域 README 状态行 + 五个固定小节 + 基线（#144）
 *   项目 Skills → checklist/doc-skills.mjs       `.agents/skills/<name>/SKILL.md` 目录形状与 frontmatter（不评价知识内容）
 *   anchors    → checklist/anchors.mjs     `docs` 的 `path:line` 与裸 `src/...` 断言（默认不扫 .scratch）
 *   scratch    → checklist/scratch.mjs     已知探针目录不得残留（**可选**，见下）
 *
 * 默认 18 项（self-test + 上表后 17 项）。`scratch` 是可选步骤（票 #112）：探针目录
 * 被 `.gitignore` 隐藏、本地留着是常态，默认不跑它，主分支系列就不会被残留挡住；
 * 要清残留时显式 `--scratch`。`--scratch` 同时让 anchors 增量扫描 `.scratch/`；
 * 默认只扫入 VCS 的文档，`.scratch/` 非空时 anchors 给警告。步骤表与开关口径见
 * `checklist/steps.mjs`。
 *
 * 本脚本只读 `src/` 源码，不要求 `lib/` 存在，也不触发构建：静态判定全部走
 * TypeScript AST（`typescript` 是 devDependency），类型层面交给 `pnpm run typecheck`。
 *
 * 用法：
 *   node scripts/check.mjs              全量静态检查（默认不含 scratch）
 *   node scripts/check.mjs --scratch    额外跑 scratch：探针目录残留即失败，anchors 加扫 .scratch（可与其它参数共存）
 *   node scripts/check.mjs --self-test  只跑守卫自测
 *   node scripts/check.mjs --hook       pre-commit 模式：附带分支/暂存文件与修复建议（同样默认不含 scratch）
 *   node scripts/check.mjs --verbose    打印每层扫描统计与逐条违规（默认只报数量）
 *   node scripts/check.mjs --summary    只输出一行汇总数据（全部/通过/警告/拒绝/问题/跳过/耗时）
 *   node scripts/check.mjs --no-color   关闭 ANSI 颜色
 *   node scripts/check.mjs --keys       只跑键提取器，打印键清单与字典交叉核对（迁移与字典核对用）
 *
 * ui-copy 的两种元素写法：**TSX/JSX 是一等**（`<div>文案</div>`、`title="文案"`、
 * `{cond ? '文案' : '文案'}`），`h()` / `createElement()` **保留但非推荐**——判据完全
 * 相同（票 #111），只是不再作为新代码的写法。
 *   node scripts/check.mjs --write-ui-copy-baseline  用实测值重写 ui-copy 基线（迁移批次改小它）
 *   node scripts/check.mjs --write-concept-metrics-baseline  用实测值重写九域概念指标基线（阈值随基线入库）
 *   node scripts/check.mjs --write-doc-coverage-baseline     重写文档覆盖基线
 *   node scripts/check.mjs --write-doc-examples-baseline     重写文档示例基线
 *   node scripts/check.mjs --write-doc-crosslinks-baseline   重写文档交叉链接基线
 *   node scripts/check.mjs --write-doc-links-baseline        重写文档链接基线（与触发改动的文档同提交）
 *   node scripts/check.mjs --write-doc-urls-baseline         重写文档 URL 基线（保留 redirect / alias）
 *   node scripts/check.mjs --write-doc-domains-baseline      重写领域文档基线
 *   node scripts/check.mjs --write-doc-index-baseline        重写文档索引基线
 *   node scripts/check.mjs --write-doc-sections-baseline     重写必备小节基线
 *   node scripts/check.mjs --write-doc-skills-baseline       重写项目 Skills 基线
 *   基线更新 SOP 见 docs/README.md「守卫与基线更新 SOP」。
 */
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { DSH_SOURCE, ROOT } from './checklist/paths.mjs'
import { gitContext, reportHookContext, reportHookFailure } from './checklist/report.mjs'
import { runSelfTest } from './checklist/self-test.mjs'
import { selectSteps, skippedNotes } from './checklist/steps.mjs'
import { BASELINE_PATH, buildBaseline, collectConceptMetrics, loadThresholds } from './checklist/concept-metrics.mjs'
import { docCoverageGuard } from './checklist/doc-coverage.mjs'
import { docCrosslinksGuard } from './checklist/doc-crosslinks.mjs'
import { docDomainsGuard } from './checklist/doc-domains.mjs'
import { docExamplesGuard } from './checklist/doc-examples.mjs'
import { docIndexGuard } from './checklist/doc-index.mjs'
import { docLinksGuard } from './checklist/doc-links.mjs'
import { docSectionsGuard } from './checklist/doc-sections.mjs'
import { docSkillsGuard } from './checklist/doc-skills.mjs'
import { docUrlsGuard } from './checklist/doc-urls.mjs'
import { BASELINE_PATH as UI_COPY_BASELINE_PATH, buildBaseline as buildUiCopyBaseline, collectUiCopy, formatKeys, runUiCopy } from './checklist/ui-copy.mjs'
import { bold, cyan, dim, green, red, reportStep } from './checklist/ui.mjs'

const ARGS = new Set(process.argv.slice(2))
const DOC_GUARD_WRITES = new Map([
  ['--write-doc-coverage-baseline', docCoverageGuard],
  ['--write-doc-examples-baseline', docExamplesGuard],
  ['--write-doc-crosslinks-baseline', docCrosslinksGuard],
  ['--write-doc-links-baseline', docLinksGuard],
  ['--write-doc-urls-baseline', docUrlsGuard],
  ['--write-doc-domains-baseline', docDomainsGuard],
  ['--write-doc-index-baseline', docIndexGuard],
  ['--write-doc-sections-baseline', docSectionsGuard],
  ['--write-doc-skills-baseline', docSkillsGuard],
])

function summaryLine(total, statusCounts, problems, skipNotes, elapsed) {
  const parts = [
    `全部 ${total}`,
    `通过 ${statusCounts.ok}`,
    `警告 ${statusCounts.warn}`,
    `拒绝 ${statusCounts.fail}`,
    `问题 ${problems.length}`,
  ]
  if (skipNotes.length > 0) parts.push(`跳过 ${skipNotes.length}`)
  parts.push(`${elapsed}ms`)
  return `${bold('check:')} ${parts.join(' · ')}`
}

function main() {
  const hook = ARGS.has('--hook')
  const verbose = ARGS.has('--verbose')
  const summary = ARGS.has('--summary')
  if (ARGS.has('--keys')) {
    console.log(formatKeys({ root: ROOT }))
    return 0
  }
  if (ARGS.has('--write-ui-copy-baseline')) {
    const baseline = buildUiCopyBaseline(collectUiCopy(ROOT))
    writeFileSync(join(ROOT, UI_COPY_BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`)
    console.log(`${bold('check:')} ui-copy 基线已重写（${baseline.total} 条 · 界面翼 ${baseline.wings.ui} · 服务端翼 ${baseline.wings.server} · ${Object.keys(baseline.files).length} 文件）→ ${UI_COPY_BASELINE_PATH}`)
    return 0
  }
  if (ARGS.has('--write-concept-metrics-baseline')) {
    const scan = collectConceptMetrics(ROOT)
    const baseline = buildBaseline(scan, { thresholds: loadThresholds(ROOT) })
    writeFileSync(join(ROOT, BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`)
    console.log(`${bold('check:')} 概念指标基线已重写（九域 · 阈值 S > ${baseline.values.thresholds.maxS}${scan.issues.length > 0 ? ` · ${scan.issues.length} 条口径提示` : ''}）→ ${BASELINE_PATH}`)
    return 0
  }
  for (const [flag, guard] of DOC_GUARD_WRITES) {
    if (ARGS.has(flag)) {
      const written = guard.writeBaseline(ROOT)
      if (written === false) return 1
      return 0
    }
  }
  // self-test 固定首位：`--self-test` 在它跑完后早退，可选步骤与它无关。
  const steps = [{ label: 'self-test', run: runSelfTest }, ...selectSteps(ARGS)]
  const skipNotes = skippedNotes(ARGS)
  const problems = []
  const statusCounts = { ok: 0, warn: 0, fail: 0 }
  const started = performance.now()
  const hookContext = hook ? gitContext(ROOT) : null

  if (!summary) {
    console.log(`${bold('check:')} 仓库守卫（TS AST · typescript ${ts.version}${hook ? ' · pre-commit' : ''}）`)
    if (hook) reportHookContext(hookContext)
  }

  for (const [index, step] of steps.entries()) {
    const stepStarted = performance.now()
    const result = step.run({ root: ROOT, dshSource: DSH_SOURCE, verbose, scratch: ARGS.has('--scratch') })
    if (result.status === 'ok') statusCounts.ok += 1
    else if (result.status === 'warn') statusCounts.warn += 1
    else statusCounts.fail += 1
    if (!summary) {
      for (const note of result.preNotes ?? []) console.log(`      ${note}`)
      reportStep(index + 1, steps.length, step.label, result.status, result.detail, Math.round(performance.now() - stepStarted))
      for (const note of result.notes ?? []) console.log(`      ${note}`)
      for (const line of result.errors ?? []) console.error(`      ${line}`)
    }
    problems.push(...result.problems)
    if (step.label === 'self-test' && ARGS.has('--self-test')) {
      const elapsed = Math.round(performance.now() - started)
      if (summary) console.log(summaryLine(1, statusCounts, problems, [], elapsed))
      else console.log(problems.length === 0 ? `${green('check: 通过')}（self-test 模式）` : `${red('check: 未通过')}（self-test 模式）`)
      return problems.length === 0 ? 0 : 1
    }
  }

  const elapsed = Math.round(performance.now() - started)
  if (summary) {
    console.log(summaryLine(steps.length, statusCounts, problems, skipNotes, elapsed))
    return problems.length === 0 ? 0 : 1
  }

  // 跳过的可选项要留话：不打这句，「通过」会被读成「全都查过」。提示走 stdout、
  // 不进 problems——它描述的是范围，不是问题，不能影响退出码。
  for (const note of skipNotes) console.log(`  ${dim(`- ${note}`)}`)

  if (problems.length === 0) {
    console.log(`\n${green('check: 通过')}（${steps.length} 项检查 · ${elapsed}ms）`)
    if (hook) console.log(`  ${dim('静态守卫通过；pre-commit 接下来跑 typecheck + 单测。')}`)
    return 0
  }
  const counts = [...problems.reduce((map, problem) => map.set(problem.kind, (map.get(problem.kind) ?? 0) + 1), new Map())]
    .map(([kind, count]) => `${kind} ×${count}`)
    .join(' · ')
  console.error(`\n${red('check: 未通过')}（${problems.length} 个问题 · ${counts} · ${elapsed}ms）`)
  if (hook) {
    reportHookFailure(problems, hookContext)
  } else {
    console.error(`  修复后重跑：${cyan('pnpm run check:static')}  |  全量：${cyan('pnpm run check')}`)
  }
  return 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main())
