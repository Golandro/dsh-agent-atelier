/**
 * 文档覆盖守卫（审计 F3）：双向 entry 覆盖，按 Tier 分层 + 显式白名单。
 *
 * 规则：
 *   - Tier A/B 的公共导出（出现在域公共入口、bundle 兼容入口或窄子入口）必须
 *     各自绑定一个 `docs/reference/*.md` 条目（标题文本为符号名的 h2–h4）。
 *   - 每个条目必须绑定一个公共导出；非公共导出条目只能经 `ENTRY_ALLOWLIST`
 *     显式豁免（每条写明理由，过期条目要报）。
 *   - 同名导出按条目所在页的域 / 公共入口消歧义，不按裸名首命中（见
 *     `reference-entries.mjs`）；同一导出出现多个条目报重复。
 *   - Tier C 导出不强制条目；白名单之外的条目失败。
 */
import { ROOT } from './paths.mjs'
import { collectCoverageMatrix } from './coverage-matrix.mjs'
import { defineDocGuard } from './doc-guard.mjs'
import { bindReferenceEntries, parseReferenceEntries } from './reference-entries.mjs'

/**
 * 非公共导出条目的显式白名单：key 为 `docs/reference/<page>.md#<符号名>`。
 * 这些是覆盖矩阵 Tier A/B 选出的界面翼内部高频符号与一个 catalog 内部错误类，
 * 参考页记录了它们的契约，但它们不在任何公共入口上，因此不能算公共导出。
 */
export const ENTRY_ALLOWLIST = new Map([
  ['docs/reference/catalog.md#AgentDocumentError', 'catalog 发现层的错误类型（Tier C 内部导出），参考页说明解析失败语义'],
  ['docs/reference/client.md#registryLayerLabel', '界面翼 Tier A 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#createTransText', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#layerRelationLabel', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#USER_CHOICE', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#buildRegistryRows', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#INITIAL_PREVIEW_PANEL_STATE', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#PromptPreviewPanel', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#nsClass', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#RegistrySpace', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#sourceTagClass', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#ModelRow', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#PanelTab', '界面翼 Tier B 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#FrontmatterHeaderWidget', '界面翼 Tier A 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#RegionRailMarker', '界面翼 Tier A 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
  ['docs/reference/client.md#UnregisteredTranslationKeyError', '界面翼 Tier A 高频内部导出（按覆盖矩阵选入 client 参考页，非公共入口导出）'],
])

const cache = new Map()

/** 计算并缓存导出矩阵 + 条目绑定（同一进程内多个文档守卫共享一次扫描）。 */
export function collectCoverageModel(root = ROOT, { fresh = false } = {}) {
  if (!fresh && cache.has(root)) return cache.get(root)
  const matrix = collectCoverageMatrix(root)
  const entries = parseReferenceEntries(root)
  const binding = bindReferenceEntries(matrix.rows, entries)
  const model = { matrix, entries, binding }
  cache.set(root, model)
  return model
}

export function analyzeDocCoverage(root = ROOT, { allowlist = ENTRY_ALLOWLIST, fresh = false } = {}) {
  const { matrix, entries, binding } = collectCoverageModel(root, { fresh })
  const problems = [...binding.problems]
  const publicRows = matrix.rows.filter((row) => (row.publicFiles ?? []).length > 0)
  const requiredRows = publicRows.filter((row) => row.tier === 'A' || row.tier === 'B')
  const usedAllowlist = new Set()

  for (const row of requiredRows) {
    const bound = binding.byRow.get(row) ?? []
    if (bound.length === 0) {
      problems.push(`缺条目：Tier ${row.tier} 公共导出 ${row.name}（${row.domain} · ${row.file}）在 docs/reference 没有条目`)
    }
  }

  for (const entry of entries) {
    const row = binding.byEntry.get(entry) ?? null
    const isPublic = row !== null && (row.publicFiles ?? []).length > 0
    if (isPublic) continue
    if (allowlist.has(entry.key)) {
      usedAllowlist.add(entry.key)
      continue
    }
    if (row === null) {
      const ambiguous = binding.problems.some((problem) => problem.includes(`${entry.page}:${entry.line}`))
      if (!ambiguous) problems.push(`未知条目：${entry.page}:${entry.line} 的 ${entry.name} 没有对应导出`)
    } else {
      problems.push(`非公共导出条目：${entry.page}:${entry.line} 的 ${entry.name} 绑定到内部导出 ${row.file}（未列入白名单）`)
    }
  }

  for (const key of allowlist.keys()) {
    if (!usedAllowlist.has(key)) problems.push(`白名单失效：${key} 不对应任何需要豁免的条目`)
  }

  const boundEntries = entries.filter((entry) => binding.byEntry.get(entry) !== null).length
  const counts = {
    exports: matrix.rows.length,
    publicExports: publicRows.length,
    requiredExports: requiredRows.length,
    tierA: matrix.tiers.A,
    tierB: matrix.tiers.B,
    entries: entries.length,
    boundEntries,
    allowlistedEntries: usedAllowlist.size,
  }
  return { counts, problems }
}

export const docCoverageGuard = defineDocGuard({
  kind: 'doc-coverage',
  label: '文档覆盖',
  baselinePath: 'scripts/checklist/doc-coverage-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-coverage-baseline',
  analyze: (root) => analyzeDocCoverage(root),
  measure: (scan) => ({ ...scan.counts }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（Tier A/B 公共导出 ${scan.counts.requiredExports} 条 · 条目 ${scan.counts.entries} 条）`
    : `Tier A/B 公共导出 ${scan.counts.requiredExports} 条全有条目；条目 ${scan.counts.entries} 条（绑定 ${scan.counts.boundEntries} · 白名单 ${scan.counts.allowlistedEntries}）`,
  writeDetail: (scan) => `文档覆盖基线已重写（Tier A/B 导出 ${scan.counts.requiredExports} · 条目 ${scan.counts.entries}${scan.problems.length > 0 ? ` · ${scan.problems.length} 处问题` : ''}）`,
})

export const runDocCoverage = docCoverageGuard.run
