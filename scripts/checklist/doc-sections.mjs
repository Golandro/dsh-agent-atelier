/**
 * 能力域分页必备小节守卫（#144，规格 §3.1）：每篇 `docs/<domain>/README.md`
 * 必须紧接 H1 写合法状态行（写实 / 骨架 / 归档 + 日期），并按固定顺序包含
 * 五个固定标题小节。开发向小节是否建在 README 还是移入 AGENTS.md 不在本守卫范围。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { collectDomainLayout, DOMAIN_STATUS, findStatusLine, judgeBaselineDrift } from './doc-utils.mjs'
import { red } from './ui.mjs'

export const BASELINE_PATH = 'scripts/checklist/doc-sections-baseline.json'
export const BASELINE_VERSION = 1
export const WRITE_COMMAND = 'node scripts/check.mjs --write-doc-sections-baseline'
export const REQUIRED_HEADINGS = ['## 职责', '## 概念地图', '## 心智模型与不变量', '## 何时用 / 何时不用', '## 公共入口与链接']

export function analyzeDocSections(root = ROOT) {
  const { docsPages } = collectDomainLayout(root)
  const problems = []
  let statusLines = 0
  let headings = 0
  for (const domain of docsPages) {
    const path = `docs/${domain}/README.md`
    const text = readFileSync(join(root, path), 'utf8')
    const lines = text.split(/\r?\n/)
    const firstH2 = lines.findIndex((line) => /^##\s/.test(line))
    const status = findStatusLine(text)
    if (status === null || status.value === null || !DOMAIN_STATUS.includes(status.value) || status.date === null) {
      problems.push(`状态行缺失或非法：${path}（应为「状态：**写实 | 骨架 | 归档**（YYYY-MM-DD）」）`)
    } else if (firstH2 !== -1 && status.line - 1 >= firstH2) {
      problems.push(`状态行位置非法：${path} 的状态行必须紧接 H1（位于首个 ## 小节之前）`)
    } else {
      statusLines += 1
    }
    const positions = []
    for (const heading of REQUIRED_HEADINGS) {
      const index = lines.findIndex((line) => line.trim() === heading)
      if (index === -1) {
        problems.push(`缺失小节：${path} 缺少「${heading}」`)
      } else {
        headings += 1
        positions.push({ heading, index })
      }
    }
    for (let index = 1; index < positions.length; index += 1) {
      if (positions[index].index < positions[index - 1].index) {
        problems.push(`小节顺序不符：${path} 的「${positions[index].heading}」应在「${positions[index - 1].heading}」之后`)
      }
    }
  }
  return {
    domains: docsPages.length,
    counts: { domains: docsPages.length, statusLines, headings },
    problems,
  }
}

export function buildBaseline(scan) {
  return {
    version: BASELINE_VERSION,
    command: WRITE_COMMAND,
    values: { ...scan.counts },
  }
}

export function judgeDocSections(scan, baseline, { path = BASELINE_PATH, version = BASELINE_VERSION, command = WRITE_COMMAND } = {}) {
  const problems = [...scan.problems]
  problems.push(...judgeBaselineDrift({
    baseline,
    path,
    version,
    command,
    measured: scan.counts,
    label: '必备小节',
  }))
  return { problems }
}

export function runDocSections({ root = ROOT, baseline } = {}) {
  const scan = analyzeDocSections(root)
  let loaded = baseline
  if (loaded === undefined) {
    try {
      loaded = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))
    } catch {
      loaded = null
    }
  }
  const verdict = judgeDocSections(scan, loaded)
  const failed = verdict.problems.length > 0
  const detail = failed
    ? `${verdict.problems.length} 处问题（${scan.domains} 个能力域 README）`
    : `${scan.domains} 域 README 六件齐备（状态行 ${scan.counts.statusLines} + 固定小节 ${scan.counts.headings}）`
  return {
    kind: 'doc-sections',
    status: failed ? 'fail' : 'ok',
    detail,
    problems: verdict.problems.map((text) => ({ kind: 'doc-sections', text })),
    errors: verdict.problems.map((text) => `${red('✗')} ${text}`),
  }
}
