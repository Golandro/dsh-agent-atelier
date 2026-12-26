/**
 * 步骤编排：默认步骤表与可选项口径（票 #112）。
 *
 * `scratch` 扫的是 `.probe/` 这类探针目录。探针目录被 `.gitignore` 隐藏、
 * `git status` 看不出来，本地留着是常态（`c335d7a` 就是在 `.probe/` 残留时
 * 落地的），所以它**默认不跑**，只在显式 `--scratch` 时入选步骤表并参与退出码。
 * 这不是说它不重要：要清残留时它仍是唯一看得见那条目录的闸门。
 * `--scratch` 同时把 `.scratch/` 纳入 anchors 的增量扫描；默认 anchors 只扫入 VCS
 * 的文档，`.scratch/` 非空时给警告。
 *
 * `--hook` 的口径相同：pre-commit 每次提交都跑，探针残留是本地常态，hook 默认
 * 带上它等于没分离；`--hook --scratch` 同时给时照跑。
 *
 * self-test 不在这张表里——它固定排在 `check.mjs` 首位（`--self-test` 的早退
 * 依赖它），而且它自己 import 本模块断言可选口径，放进表里会成环。
 */
import { runAnchors } from './anchors.mjs'
import { runBundle } from './bundle.mjs'
import { runConceptMetrics } from './concept-metrics.mjs'
import { runDocCoverage } from './doc-coverage.mjs'
import { runDocCrosslinks } from './doc-crosslinks.mjs'
import { runDeps } from './deps.mjs'
import { runPnpmStore } from './pnpm-store.mjs'
import { runDocDomains } from './doc-domains.mjs'
import { runDocExamples } from './doc-examples.mjs'
import { runDocIndex } from './doc-index.mjs'
import { runDocLinks } from './doc-links.mjs'
import { runDocSections } from './doc-sections.mjs'
import { runDocSkills } from './doc-skills.mjs'
import { runDocUrls } from './doc-urls.mjs'
import { runMatrix } from './matrix.mjs'
import { runPinGuard } from './pin-guard.mjs'
import { runScratch } from './scratch.mjs'
import { runShapeRule } from './shape-rule.mjs'
import { runUiCopy } from './ui-copy.mjs'

/** 默认步骤表；`optional: true` 的项只在显式开关下入选。 */
export const STEPS = [
  { label: 'scratch', run: runScratch, optional: true },
  { label: 'bundle', run: runBundle },
  { label: 'deps', run: runDeps },
  { label: 'pnpm store', run: runPnpmStore },
  { label: '宿主依赖', run: runPinGuard },
  { label: '形状规则', run: runShapeRule },
  { label: 'import 矩阵', run: runMatrix },
  { label: 'ui-copy', run: runUiCopy },
  { label: '概念指标', run: runConceptMetrics },
  { label: '文档覆盖', run: runDocCoverage },
  { label: '文档示例', run: runDocExamples },
  { label: '文档交叉链接', run: runDocCrosslinks },
  { label: '文档链接', run: runDocLinks },
  { label: '文档 URL', run: runDocUrls },
  { label: '领域文档', run: runDocDomains },
  { label: '文档索引', run: runDocIndex },
  { label: '必备小节', run: runDocSections },
  { label: '项目 Skills', run: runDocSkills },
  { label: 'anchors', run: runAnchors },
]

/** 可选项的显式开关：`--scratch` 与其他参数（`--hook` / `--verbose` 等）可共存。 */
export const OPT_IN = { scratch: '--scratch' }

/** 按参数挑出本次要跑的步骤；未启用的可选项整步缺席，不产生问题、不影响退出码。 */
export function selectSteps(args = new Set(), steps = STEPS) {
  return steps.filter((step) => !step.optional || args.has(OPT_IN[step.label]))
}

/** 跳过提示的文案：必须明说「没跑」，否则「通过」会被读成「全查过」。 */
export const SCRATCH_SKIP_NOTE = 'scratch 未启用（探针目录本地留存是常态，不阻塞主分支系列；需要时 node scripts/check.mjs --scratch 显式运行）'

/** 本次跳过的可选项提示；启用时不出现（不留「好像跑过」的痕迹）。 */
export function skippedNotes(args = new Set()) {
  return args.has(OPT_IN.scratch) ? [] : [SCRATCH_SKIP_NOTE]
}
