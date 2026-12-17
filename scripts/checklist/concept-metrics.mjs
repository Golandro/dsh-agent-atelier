/**
 * 概念指标（#143）：按 ADR-0011 的概念簇指标输出九域 C/K/H/S 报表与拆模块评审提示。
 *
 * 计量数据源只有两处：`GLOSSARY.md` 的词条 owner 标注，与 9 篇
 * `docs/<domain>/README.md` 的 `## 概念地图` 固定行格式。守卫只解析计数并输出
 * 报表 / 阈值提示，不替人分簇。
 *
 * 口径：
 *   C = 本域概念数；K = 簇数；H = 最大簇概念数 / C；S = C / H（C=0 时 H=S=0）。
 *   触发拆模块评审：K ≥ minClusters 且至少 minLargeClusters 簇各含 ≥ largeClusterSize
 *   个概念，且 S > maxS。阈值以基线 `values.thresholds` 为准，只报表不阻断。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { dim, yellow } from './ui.mjs'

/** 九个能力域，按 `docs/README.md` 能力域表顺序。 */
export const DOMAINS = ['contract', 'yaml', 'catalog', 'resolve', 'control', 'assembly', 'providers', 'client', 'dsh']

export const GLOSSARY_PATH = 'GLOSSARY.md'
export const BASELINE_PATH = 'scripts/checklist/concept-metrics-baseline.json'
export const BASELINE_VERSION = 1
export const WRITE_COMMAND = 'node scripts/check.mjs --write-concept-metrics-baseline'

/** 阈值默认值 = 九域实测校准结果（#143）：高于未触发域最大值 8，低于触发域最小值 20.57。 */
export const DEFAULT_THRESHOLDS = { minClusters: 2, minLargeClusters: 2, largeClusterSize: 3, maxS: 12 }

const TOPIC_OWNER = '专题'
const round4 = (value) => Math.round(value * 10000) / 10000

/** 读基线；文件缺失或 JSON 损坏时抛出。 */
export function loadBaseline(root = ROOT, path = BASELINE_PATH) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'))
}

/** 写基线时沿用既有阈值；没有基线时用默认校准值。 */
export function loadThresholds(root = ROOT) {
  try {
    const raw = loadBaseline(root)?.values?.thresholds
    if (raw && typeof raw === 'object') return { ...DEFAULT_THRESHOLDS, ...raw }
  } catch {
    // 首次生成基线：走默认值。
  }
  return { ...DEFAULT_THRESHOLDS }
}

/** 解析 GLOSSARY.md 的词条与 `_Owner_:` 行。 */
export function parseGlossary(text) {
  const entries = []
  let current = null
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const term = /^\*\*(.+?)\*\*:\s*$/.exec(line)
    if (term !== null) {
      current = { term: term[1].trim(), owner: null, line: index + 1 }
      entries.push(current)
      continue
    }
    if (current !== null) {
      const owner = /^_Owner_:\s*(.+?)\s*$/.exec(line)
      if (owner !== null) {
        current.owner = owner[1].trim()
        continue
      }
      if (/^#{1,6}\s/.test(line)) current = null
    }
  }
  return entries
}

/** 解析单个 README 的 `## 概念地图` 小节（固定格式：`- **簇名**：概念、概念——解释`）。 */
export function parseConceptMap(text, path, issues) {
  const lines = text.split(/\r?\n/)
  const heading = lines.findIndex((line) => /^##\s+概念地图\s*$/.test(line))
  if (heading === -1) {
    issues.push(`${path}：缺少「## 概念地图」小节`)
    return []
  }
  const clusters = []
  for (let index = heading + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^##\s/.test(line)) break
    if (line.trim() === '') continue
    const match = /^- \*\*(.+?)\*\*：(.*)$/.exec(line)
    if (match === null) {
      issues.push(`${path}:${index + 1}：概念地图行格式不符（应为「- **簇名**：概念、概念——解释」）`)
      continue
    }
    const rest = match[2]
    const separator = rest.indexOf('——')
    if (separator === -1) {
      issues.push(`${path}:${index + 1}：概念地图簇「${match[1]}」缺少「——」解释`)
    }
    const conceptsPart = separator === -1 ? rest : rest.slice(0, separator)
    const explanation = separator === -1 ? '' : rest.slice(separator + 2).trim()
    const concepts = conceptsPart.split('、').map((concept) => concept.trim()).filter((concept) => concept !== '')
    if (concepts.length === 0) {
      issues.push(`${path}:${index + 1}：概念地图簇「${match[1]}」没有概念`)
    }
    clusters.push({ name: match[1].trim(), concepts, explanation, line: index + 1 })
  }
  return clusters
}

/** 九域实测：解析 GLOSSARY + 9 篇 README，返回每域 C/K/H/S 与口径提示（不阻断）。 */
export function collectConceptMetrics(root = ROOT) {
  const issues = []
  let glossaryText = ''
  try {
    glossaryText = readFileSync(join(root, GLOSSARY_PATH), 'utf8')
  } catch {
    issues.push(`读不到 ${GLOSSARY_PATH}`)
  }
  const entries = parseGlossary(glossaryText)
  const byTerm = new Map()
  for (const entry of entries) {
    if (byTerm.has(entry.term)) issues.push(`${GLOSSARY_PATH}:${entry.line}：词条「${entry.term}」重复`)
    else byTerm.set(entry.term, entry)
    if (entry.owner === null) {
      issues.push(`${GLOSSARY_PATH}:${entry.line}：词条「${entry.term}」缺少 _Owner_: 标注`)
    } else if (entry.owner !== TOPIC_OWNER && !DOMAINS.includes(entry.owner)) {
      issues.push(`${GLOSSARY_PATH}:${entry.line}：词条「${entry.term}」的 owner「${entry.owner}」不是九域或「专题」`)
    }
  }

  const domains = {}
  const mappedTerms = new Map(DOMAINS.map((domain) => [domain, new Set()]))
  for (const domain of DOMAINS) {
    const path = `docs/${domain}/README.md`
    let text = ''
    try {
      text = readFileSync(join(root, path), 'utf8')
    } catch {
      issues.push(`读不到 ${path}`)
    }
    const clusters = parseConceptMap(text, path, issues)
    const seen = new Set()
    for (const cluster of clusters) {
      for (const concept of cluster.concepts) {
        if (seen.has(concept)) {
          issues.push(`${path}：概念「${concept}」在概念地图中重复出现`)
          continue
        }
        seen.add(concept)
        mappedTerms.get(domain).add(concept)
        const entry = byTerm.get(concept)
        if (entry === undefined) {
          issues.push(`${path}：概念「${concept}」不在 ${GLOSSARY_PATH}`)
        } else if (entry.owner !== domain) {
          issues.push(`${path}：概念「${concept}」的 owner 是「${entry.owner ?? '未标注'}」（应为 ${domain}）`)
        }
      }
    }
    const counts = clusters.map((cluster) => cluster.concepts.length)
    const c = counts.reduce((sum, count) => sum + count, 0)
    const k = clusters.length
    const largestCluster = counts.length === 0 ? 0 : Math.max(...counts)
    const h = c === 0 ? 0 : largestCluster / c
    const s = h === 0 ? 0 : c / h
    domains[domain] = {
      c,
      k,
      largestCluster,
      h: round4(h),
      s: round4(s),
      rawS: s,
      clusters: clusters.map(({ name, concepts }) => ({ name, concepts })),
    }
  }

  for (const [term, entry] of byTerm) {
    if (entry.owner === null || entry.owner === TOPIC_OWNER || !DOMAINS.includes(entry.owner)) continue
    if (!mappedTerms.get(entry.owner).has(term)) {
      issues.push(`${GLOSSARY_PATH}:${entry.line}：词条「${term}」owner 为 ${entry.owner}，但未出现在 docs/${entry.owner}/README.md 概念地图`)
    }
  }

  return { domains, entries, byTerm, issues }
}

function normalizeThresholds(raw, issues) {
  const thresholds = { ...DEFAULT_THRESHOLDS }
  if (raw === undefined || raw === null) {
    issues.push(`基线缺少 values.thresholds；使用默认阈值 ${JSON.stringify(DEFAULT_THRESHOLDS)}`)
    return thresholds
  }
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) thresholds[key] = value
    else issues.push(`基线阈值 values.thresholds.${key} 非法；回退到默认值 ${DEFAULT_THRESHOLDS[key]}`)
  }
  return thresholds
}

/** 阈值判定与基线漂移报告（只产生 notes，不产生阻断问题）。 */
export function judgeConceptMetrics(scan, baseline) {
  const issues = [...scan.issues]
  const driftNotes = []
  if (baseline === null || baseline === undefined) {
    issues.push(`缺少或读不到概念指标基线 ${BASELINE_PATH}；跑 \`${WRITE_COMMAND}\` 生成`)
  } else if (baseline.version !== BASELINE_VERSION) {
    issues.push(`基线版本 ${String(baseline.version)} ≠ ${BASELINE_VERSION}；跑 \`${WRITE_COMMAND}\` 重写`)
  }
  const thresholds = normalizeThresholds(baseline?.values?.thresholds, issues)

  const domains = {}
  for (const domain of DOMAINS) {
    const measured = scan.domains[domain]
    const largeClusters = measured.clusters.filter((cluster) => cluster.concepts.length >= thresholds.largeClusterSize).length
    const triggered = measured.k >= thresholds.minClusters
      && largeClusters >= thresholds.minLargeClusters
      && measured.rawS > thresholds.maxS
    domains[domain] = {
      c: measured.c,
      k: measured.k,
      largestCluster: measured.largestCluster,
      h: measured.h,
      s: measured.s,
      largeClusters,
      triggered,
    }
    const stored = baseline?.values?.domains?.[domain]
    if (baseline !== null && baseline !== undefined) {
      if (stored === undefined) {
        driftNotes.push(`基线缺少 ${domain} 的指标；跑 \`${WRITE_COMMAND}\` 重写基线`)
      } else {
        const fields = ['c', 'k', 'largestCluster', 'h', 's']
        const changed = fields.filter((field) => stored[field] !== domains[domain][field])
        if (changed.length > 0) {
          driftNotes.push(`${domain} 实测与基线不一致（${changed.map((field) => `${field} ${String(stored[field])}→${String(domains[domain][field])}`).join('，')}）；跑 \`${WRITE_COMMAND}\` 重写基线`)
        }
      }
    }
  }
  return { thresholds, domains, issues, driftNotes }
}

/** 从实测生成基线：最小字段 version / command / values，阈值随基线入库。 */
export function buildBaseline(scan, { thresholds = DEFAULT_THRESHOLDS } = {}) {
  const merged = { ...DEFAULT_THRESHOLDS, ...thresholds }
  const domains = Object.fromEntries(DOMAINS.map((domain) => {
    const measured = scan.domains[domain]
    return [domain, {
      c: measured.c,
      k: measured.k,
      largestCluster: measured.largestCluster,
      h: measured.h,
      s: measured.s,
    }]
  }))
  return {
    version: BASELINE_VERSION,
    command: WRITE_COMMAND,
    values: { thresholds: merged, domains },
  }
}

const formatMetrics = (metrics) => `C=${metrics.c} K=${metrics.k} H=${metrics.h} S=${metrics.s}`

/**
 * 检查步骤：只报表不阻断。`problems` 恒为空；触发评审、口径提示与基线漂移都走
 * `notes` 与 `warn` 状态，不影响退出码。
 */
export function runConceptMetrics({ root = ROOT, baseline } = {}) {
  const scan = collectConceptMetrics(root)
  let loaded = baseline
  if (loaded === undefined) {
    try {
      loaded = loadBaseline(root)
    } catch {
      loaded = null
    }
  }
  const verdict = judgeConceptMetrics(scan, loaded)
  const triggered = DOMAINS.filter((domain) => verdict.domains[domain].triggered)
  const notes = []
  notes.push(dim(`指标（C/K/H/S）：${DOMAINS.map((domain) => `${domain} ${formatMetrics(verdict.domains[domain])}`).join(' · ')}`))
  notes.push(dim(`阈值（${BASELINE_PATH} · values.thresholds）：K ≥ ${verdict.thresholds.minClusters} · 大簇(≥${verdict.thresholds.largeClusterSize}) ≥ ${verdict.thresholds.minLargeClusters} · S > ${verdict.thresholds.maxS}；只报表不阻断`))
  for (const domain of triggered) {
    const metrics = verdict.domains[domain]
    notes.push(yellow(`! ${domain} 触发拆模块评审（${formatMetrics(metrics)}；只触发评审，不自动拆）`))
  }
  for (const issue of verdict.issues) notes.push(yellow(`! ${issue}`))
  for (const note of verdict.driftNotes) notes.push(dim(note))

  const ok = triggered.length === 0 && verdict.issues.length === 0 && verdict.driftNotes.length === 0
  let detail = '九域 C/K/H/S 已在阈值内（不阻断）'
  if (triggered.length > 0) detail = `九域 C/K/H/S 已报告 · 触发拆模块评审 ${triggered.length} 域（${triggered.join('、')}；不阻断）`
  else if (verdict.issues.length > 0) detail = `九域 C/K/H/S 已报告 · ${verdict.issues.length} 条口径提示（不阻断）`
  else if (verdict.driftNotes.length > 0) detail = '九域 C/K/H/S 已报告 · 基线待重写（不阻断）'

  return {
    kind: 'concept-metrics',
    status: ok ? 'ok' : 'warn',
    detail,
    problems: [],
    notes,
    errors: [],
  }
}
