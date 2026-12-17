/**
 * 能力域文档守卫（#144）：`src/<domain>/` 与 `docs/<domain>/README.md` 双向齐备，
 * 且与 `docs/README.md` 的能力域表一致（行集合、文档链接、状态列）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { collectDomainLayout, DOMAIN_STATUS, findStatusLine, judgeBaselineDrift } from './doc-utils.mjs'
import { red } from './ui.mjs'

export const BASELINE_PATH = 'scripts/checklist/doc-domains-baseline.json'
export const BASELINE_VERSION = 1
export const WRITE_COMMAND = 'node scripts/check.mjs --write-doc-domains-baseline'
export const INDEX_PATH = 'docs/README.md'

/** 解析 docs/README.md 的 `## 能力域` 表（5 列：能力域 / 状态 / 公共入口 / 一句职责 / 文档）。 */
export function parseDomainTable(indexText) {
  const lines = indexText.split(/\r?\n/)
  const start = lines.findIndex((line) => /^##\s+能力域\s*$/.test(line.trim()))
  if (start === -1) return { missing: true, rows: [], problems: [`${INDEX_PATH} 缺少「## 能力域」小节`] }
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^#{2,6}\s/.test(lines[index])) {
      end = index
      break
    }
  }
  const rows = []
  const problems = []
  for (const line of lines.slice(start + 1, end)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue
    if (cells[0] === '能力域') continue
    if (cells.length !== 5) {
      problems.push(`${INDEX_PATH} 能力域表行格式不符（应为 5 列）：${trimmed}`)
      continue
    }
    const link = /\[[^\]]*\]\(([^)]+)\)/.exec(cells[4])
    rows.push({
      domain: cells[0].replace(/`/g, '').trim(),
      status: cells[1],
      entry: cells[2],
      docLink: link === null ? null : link[1].trim(),
      raw: trimmed,
    })
  }
  return { missing: false, rows, problems }
}

export function analyzeDocDomains(root = ROOT) {
  const problems = []
  let indexText = ''
  try {
    indexText = readFileSync(join(root, INDEX_PATH), 'utf8')
  } catch {
    problems.push(`读不到 ${INDEX_PATH}`)
  }
  const table = parseDomainTable(indexText)
  problems.push(...table.problems)
  const { srcDirs, docsDirs, docsPages } = collectDomainLayout(root)

  for (const domain of srcDirs) {
    if (!docsPages.includes(domain)) {
      problems.push(`能力域文档缺失：src/${domain}/ 缺少对应的 docs/${domain}/README.md`)
    }
  }
  for (const domain of docsDirs) {
    if (!srcDirs.includes(domain)) {
      problems.push(`能力域源码缺失：docs/${domain}/ 缺少对应的 src/${domain}/`)
    }
    if (!docsPages.includes(domain)) {
      problems.push(`能力域文档缺失：docs/${domain}/ 缺少 README.md`)
    }
  }

  const rowsByDomain = new Map()
  for (const row of table.rows) {
    if (rowsByDomain.has(row.domain)) {
      problems.push(`重复登记：${INDEX_PATH} 能力域表出现两次 ${row.domain}`)
      continue
    }
    rowsByDomain.set(row.domain, row)
  }
  for (const domain of new Set([...srcDirs, ...docsDirs])) {
    if (!rowsByDomain.has(domain)) problems.push(`漏登记：${INDEX_PATH} 能力域表缺少 ${domain}`)
  }
  for (const row of table.rows) {
    if (!srcDirs.includes(row.domain) || !docsDirs.includes(row.domain)) {
      problems.push(`索引漂移：能力域表登记了 ${row.domain}，但没有对应的 src/${row.domain}/ 与 docs/${row.domain}/README.md`)
    }
    const expectedLink = `${row.domain}/README.md`
    if (row.docLink !== expectedLink) {
      problems.push(`能力域表 ${row.domain} 的文档链接应为 ${expectedLink}（实际 ${row.docLink ?? '缺失'}）`)
    }
    if (!DOMAIN_STATUS.includes(row.status)) {
      problems.push(`能力域表 ${row.domain} 的状态「${row.status}」非法（应为 ${DOMAIN_STATUS.join(' / ')}）`)
    }
    const page = join(root, 'docs', row.domain, 'README.md')
    if (existsSync(page)) {
      const status = findStatusLine(readFileSync(page, 'utf8'))
      if (status !== null && status.value !== null && status.value !== row.status) {
        problems.push(`索引漂移：${row.domain} 的索引状态「${row.status}」≠ README 状态「${status.value}」；同提交更新两处`)
      }
    }
  }

  return {
    srcDirs,
    docsDirs,
    docsPages,
    rows: table.rows,
    problems,
    counts: { srcDirs: srcDirs.length, docsPages: docsPages.length, indexRows: table.rows.length },
  }
}

export function buildBaseline(scan) {
  return {
    version: BASELINE_VERSION,
    command: WRITE_COMMAND,
    values: { ...scan.counts },
  }
}

export function judgeDocDomains(scan, baseline, { path = BASELINE_PATH, version = BASELINE_VERSION, command = WRITE_COMMAND } = {}) {
  const problems = [...scan.problems]
  problems.push(...judgeBaselineDrift({
    baseline,
    path,
    version,
    command,
    measured: scan.counts,
    label: '领域文档',
  }))
  return { problems }
}

export function runDocDomains({ root = ROOT, baseline } = {}) {
  const scan = analyzeDocDomains(root)
  let loaded = baseline
  if (loaded === undefined) {
    try {
      loaded = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))
    } catch {
      loaded = null
    }
  }
  const verdict = judgeDocDomains(scan, loaded)
  const failed = verdict.problems.length > 0
  const detail = failed
    ? `${verdict.problems.length} 处问题（src ${scan.srcDirs.length} 域 / docs ${scan.docsPages.length} 页 / 索引 ${scan.rows.length} 行）`
    : `${scan.srcDirs.length} 域 src ↔ docs 双向齐备 · 能力域表 ${scan.rows.length} 行一致`
  return {
    kind: 'doc-domains',
    status: failed ? 'fail' : 'ok',
    detail,
    problems: verdict.problems.map((text) => ({ kind: 'doc-domains', text })),
    errors: verdict.problems.map((text) => `${red('✗')} ${text}`),
  }
}
