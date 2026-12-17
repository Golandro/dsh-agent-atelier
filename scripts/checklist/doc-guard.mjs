/**
 * 文档守卫 harness：收拢文档守卫共用的基线协议壳。
 *
 * 一份文档守卫只声明自己的领域事实（analyze / measure / detail / writeDetail），
 * 基线载入、构建、漂移判定、check 结果形状与 `--write-*` 写回都在这里；
 * 文档守卫不再各复制一套 load / build / judge / run 壳。
 *
 * 协议不变量（ADR-0011）：
 * - 一份守卫一份入库只读基线 JSON（`scripts/checklist/<guard>-baseline.json`），
 *   不合并基线；最小字段 `version` / `command` / `values`。
 * - 判定用 `judgeBaselineDrift` 比较 `measure(scan)` 与基线 `values`，并校验
 *   `version` 与 `command`；漂移阻断并提示重跑 `writeCommand`。
 * - `run({ root, baseline })` 仅在 `baseline === undefined` 时读盘；显式传 `null`
 *   表示「基线缺失」，不得回退读盘。
 *
 * 新增文档守卫：写 `analyze(root)` 返回带 `problems` 的扫描结果，用
 * `defineDocGuard(spec)` 声明 `kind` / `label` / `baselinePath` / `writeCommand` /
 * `measure` / `detail` / `writeDetail`，不要复制本文件的基线壳。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { judgeBaselineDrift } from './doc-utils.mjs'
import { bold, red } from './ui.mjs'

/**
 * 用守卫 spec 生成统一的基线协议 API。
 *
 * `measure(scan)` 提取被基线追踪的计数对象（写入 `values`、用于漂移判定）；
 * 可选的 `extraBaseline(scan)` 提供 `version` / `command` / `values` 之外的
 * 清单字段（如 doc-urls 的 URL / redirect / alias 映射）；
 * `analyze(root, { baseline })` 拿到本次判定使用的基线（缺省 undefined 表示
 * 由守卫自行读盘，`null` 表示基线缺失）；`detail(...)` 返回步骤 detail 文案；
 * `writeDetail(scan)` 返回 `--write-*` 摘要（不含 `check:` 前缀与路径）。
 */
export function defineDocGuard({
  kind,
  label,
  baselinePath,
  writeCommand,
  version = 1,
  analyze,
  measure,
  extraBaseline,
  detail,
  writeDetail,
}) {
  const buildBaseline = (scan) => ({
    version,
    command: writeCommand,
    values: { ...measure(scan) },
    ...(extraBaseline ? extraBaseline(scan) : {}),
  })

  const judge = (scan, baseline) => {
    const problems = [...scan.problems]
    problems.push(...judgeBaselineDrift({
      baseline,
      path: baselinePath,
      version,
      command: writeCommand,
      measured: measure(scan),
      label,
    }))
    return { problems }
  }

  const loadBaseline = (root = ROOT) => {
    try {
      return JSON.parse(readFileSync(join(root, baselinePath), 'utf8'))
    } catch {
      return null
    }
  }

  const run = ({ root = ROOT, baseline } = {}) => {
    const loaded = baseline === undefined ? loadBaseline(root) : baseline
    const scan = analyze(root, { baseline: loaded })
    const verdict = judge(scan, loaded)
    const failed = verdict.problems.length > 0
    const scanProblems = scan.problems.length
    const driftProblems = verdict.problems.length - scanProblems
    const text = detail({ scan, problems: verdict.problems, scanProblems, driftProblems })
    return {
      kind,
      status: failed ? 'fail' : 'ok',
      detail: text,
      problems: verdict.problems.map((problem) => ({ kind, text: problem })),
      errors: verdict.problems.map((problem) => `${red('✗')} ${problem}`),
    }
  }

  const writeBaseline = (root = ROOT) => {
    const scan = analyze(root)
    const baseline = buildBaseline(scan)
    writeFileSync(join(root, baselinePath), `${JSON.stringify(baseline, null, 2)}\n`)
    console.log(`${bold('check:')} ${writeDetail(scan)}→ ${baselinePath}`)
    return { scan, baseline }
  }

  return {
    kind,
    label,
    baselinePath,
    version,
    writeCommand,
    analyze,
    measure,
    buildBaseline,
    judge,
    loadBaseline,
    run,
    writeBaseline,
  }
}
