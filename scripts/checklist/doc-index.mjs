/**
 * 文档索引守卫（#144）：`docs/README.md` 是现行规范文档的唯一显式索引。
 *
 * 判定三件事：
 *   1. 索引登记的表行指向的文档必须存在（索引漂移 / 断链）；
 *   2. 磁盘上的现行文档必须逐篇登记（漏登记：根入口 / 模块 AGENTS / reference /
 *      agents / ADR / archive / quick starts / learn / guides；能力域表与
 *      src↔docs 双向由 doc-domains 守卫）；
 *   3. 状态合法：reference 专题为「现行专题（日期）」，归档文档为「归档（日期）」
 *      且与索引归档日期一致；能力域状态由 doc-sections 校验、与索引一致性由
 *      doc-domains 校验。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ROOT } from './paths.mjs'
import {
  collectSkillDocs,
  findStatusLine,
  listTopLevelDirs,
  repoRelative,
  ROOT_ENTRY_DOCS,
  toPosix,
} from './doc-utils.mjs'
import { listFiles } from './files.mjs'
import { parseDomainTable } from './doc-domains.mjs'
import { defineDocGuard } from './doc-guard.mjs'

export const INDEX_PATH = 'docs/README.md'

const listMarkdown = (root, relativeDir) => {
  const base = join(root, relativeDir)
  return listFiles(base, base)
    .filter((file) => file.endsWith('.md'))
    .map((file) => `${relativeDir}/${toPosix(file)}`)
    .sort()
}

const CATEGORIES = [
  {
    key: 'quickStarts',
    label: '快速开始',
    heading: '## 快速开始（`docs/guides/quick-starts/`）',
    disk: (root) => listMarkdown(root, 'docs/guides/quick-starts'),
    checkPath: (rel) => rel.startsWith('docs/guides/quick-starts/'),
  },
  {
    key: 'learn',
    label: 'Learn',
    heading: '## Learn（`docs/learn/`）',
    disk: (root) => listMarkdown(root, 'docs/learn'),
    checkPath: (rel) => rel.startsWith('docs/learn/'),
  },
  {
    key: 'guides',
    label: 'Guides',
    heading: '## Guides（`docs/guides/`）',
    disk: (root) => listMarkdown(root, 'docs/guides').filter((file) => !file.startsWith('docs/guides/quick-starts/')),
    checkPath: (rel) => rel.startsWith('docs/guides/') && !rel.startsWith('docs/guides/quick-starts/'),
  },
  {
    key: 'root',
    label: '根入口',
    heading: '## 根入口',
    disk: (root) => ROOT_ENTRY_DOCS.filter((file) => existsSync(join(root, file))),
    checkPath: (rel) => ROOT_ENTRY_DOCS.includes(rel),
  },
  {
    key: 'skills',
    label: '项目 Skills',
    heading: '## 项目 Skills（`.agents/skills/`）',
    disk: (root) => collectSkillDocs(root).map((skill) => skill.file),
    checkPath: (rel) => /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(rel),
  },
  {
    key: 'moduleAgents',
    label: '模块 AGENTS',
    heading: '### 模块 AGENTS（开发 agent 入口）',
    disk: (root) => listTopLevelDirs(join(root, 'src'))
      .map((domain) => `src/${domain}/AGENTS.md`)
      .filter((file) => existsSync(join(root, file))),
    checkPath: (rel) => /^src\/[^/]+\/AGENTS\.md$/.test(rel),
  },
  {
    key: 'reference',
    label: '跨域专题',
    heading: '## 跨域专题（`docs/reference/`）',
    disk: (root) => listMarkdown(root, 'docs/reference'),
    checkPath: (rel) => rel.startsWith('docs/reference/'),
  },
  {
    key: 'agents',
    label: '协作文档',
    heading: '## 协作文档（`docs/agents/`）',
    disk: (root) => listMarkdown(root, 'docs/agents'),
    checkPath: (rel) => rel.startsWith('docs/agents/'),
  },
  {
    key: 'adr',
    label: 'ADR 目录',
    heading: '## ADR 目录',
    disk: (root) => listMarkdown(root, 'docs/adr'),
    checkPath: (rel) => rel.startsWith('docs/adr/'),
  },
  {
    key: 'archive',
    label: '归档区',
    heading: '## 归档区',
    disk: (root) => listMarkdown(root, 'docs/archive'),
    checkPath: (rel) => rel.startsWith('docs/archive/'),
  },
]

export function sliceSection(lines, heading) {
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start === -1) return null
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^#{1,6}\s/.test(lines[index])) {
      end = index
      break
    }
  }
  return lines.slice(start + 1, end)
}

export function parseTableDocs(lines) {
  const docs = []
  const problems = []
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim()
    if (!trimmed.startsWith('|')) continue
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length === 0 || cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue
    const next = lines[index + 1]?.trim() ?? ''
    if (/^\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(next)) continue
    const link = /\[[^\]]*\]\(([^)]+)\)/.exec(cells[0] ?? '')
    if (link === null) {
      problems.push(`索引行缺少文档链接：${trimmed}`)
      continue
    }
    docs.push({ target: link[1].trim(), cells, raw: trimmed })
  }
  return { docs, problems }
}

export function analyzeDocIndex(root = ROOT) {
  const problems = []
  let indexText = ''
  try {
    indexText = readFileSync(join(root, INDEX_PATH), 'utf8')
  } catch {
    return { counts: { documents: 0, quickStarts: 0, learn: 0, guides: 0, root: 0, skills: 0, domains: 0, moduleAgents: 0, reference: 0, agents: 0, adr: 0 }, problems: [`读不到 ${INDEX_PATH}`] }
  }
  const lines = indexText.split(/\r?\n/)
  const counts = { documents: 0, quickStarts: 0, learn: 0, guides: 0, root: 0, skills: 0, domains: 0, moduleAgents: 0, reference: 0, agents: 0, adr: 0 }
  const indexDir = join(root, 'docs')

  for (const category of CATEGORIES) {
    const slice = sliceSection(lines, category.heading)
    if (slice === null) {
      problems.push(`索引缺少小节「${category.heading}」`)
      continue
    }
    const parsed = parseTableDocs(slice)
    problems.push(...parsed.problems)
    const registered = new Map()
    for (const row of parsed.docs) {
      const abs = resolve(indexDir, row.target)
      const rel = repoRelative(root, abs)
      const exists = existsSync(abs)
      if (!exists) problems.push(`索引漂移：${category.label}登记了不存在的文档 ${row.target}`)
      if (!category.checkPath(rel)) {
        problems.push(`索引错类：${category.label}表登记了 ${rel}（不在该类别路径下）`)
        continue
      }
      if (registered.has(rel)) {
        problems.push(`重复登记：${category.label}表重复登记 ${rel}`)
        continue
      }
      registered.set(rel, row)
      if (category.key === 'reference' && exists) {
        const status = findStatusLine(readFileSync(abs, 'utf8'))
        if (status === null || status.value !== '现行专题' || status.date === null) {
          problems.push(`状态非法：${rel} 应为「状态：**现行专题（YYYY-MM-DD）**」`)
        }
        const indexStatus = row.cells[1] ?? ''
        if (!indexStatus.startsWith('现行专题')) {
          problems.push(`索引状态非法：${rel} 的索引状态「${indexStatus}」应以「现行专题」开头`)
        }
      }
      if (category.key === 'archive' && exists) {
        const archivedAt = row.cells[1] ?? ''
        if (!/^\d{4}-\d{2}-\d{2}$/.test(archivedAt)) {
          problems.push(`索引状态非法：${rel} 的归档日期「${archivedAt}」应为 YYYY-MM-DD`)
        }
        const status = findStatusLine(readFileSync(abs, 'utf8'))
        if (status === null || status.value !== '归档' || status.date === null) {
          problems.push(`状态非法：${rel} 应为「归档（YYYY-MM-DD）」`)
        } else if (status.date !== archivedAt) {
          problems.push(`索引漂移：${rel} 的归档日期「${archivedAt}」≠ 文档状态日期「${status.date}」`)
        }
      }
    }
    const disk = category.disk(root)
    for (const rel of disk) {
      if (!registered.has(rel)) {
        problems.push(`漏登记：${rel} 未出现在 ${INDEX_PATH}「${category.label}」`)
      }
    }
    if (category.key === 'skills') {
      counts.skills = registered.size
    } else if (category.key !== 'archive') {
      counts[category.key] = registered.size
      counts.documents += registered.size
    }
  }

  const domainTable = parseDomainTable(indexText)
  counts.domains = domainTable.rows.length
  counts.documents += domainTable.rows.length

  const researchSlice = sliceSection(lines, '## 研究记录（`docs/research/`）')
  if (researchSlice === null) {
    problems.push('索引缺少小节「## 研究记录（`docs/research/`）」')
  } else {
    const link = researchSlice
      .flatMap((line) => [...line.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1].trim()))
      .find((target) => !target.startsWith('http'))
    if (link === undefined) {
      problems.push('索引研究记录小节缺少 docs/research/ 目录链接')
    } else {
      const abs = resolve(indexDir, link)
      if (!existsSync(abs) || !statSync(abs).isDirectory()) {
        problems.push(`索引漂移：研究记录目录链接 ${link} 解析不到目录`)
      }
    }
  }

  return { counts, problems }
}

export const docIndexGuard = defineDocGuard({
  kind: 'doc-index',
  label: '文档索引',
  baselinePath: 'scripts/checklist/doc-index-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-index-baseline',
  analyze: analyzeDocIndex,
  measure: (scan) => ({ ...scan.counts }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（索引 ${scan.counts.documents} 篇现行文档）`
    : `${scan.counts.documents} 篇现行文档全登记：快速开始 ${scan.counts.quickStarts} · Learn ${scan.counts.learn} · Guides ${scan.counts.guides} · 根入口 ${scan.counts.root} · Skills ${scan.counts.skills} · 能力域 ${scan.counts.domains} · 模块 AGENTS ${scan.counts.moduleAgents} · 专题 ${scan.counts.reference} · 协作 ${scan.counts.agents} · ADR ${scan.counts.adr}`,
  writeDetail: (scan) => `文档索引基线已重写（${scan.counts.documents} 篇现行文档 · ${scan.counts.skills} 个 Skills${scan.problems.length > 0 ? ` · ${scan.problems.length} 处问题` : ''}）`,
})

export const runDocIndex = docIndexGuard.run
