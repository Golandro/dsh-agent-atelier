/**
 * 文档交叉链接守卫（审计 F5）：
 *
 * - Learn / Guides（含 quick-starts）围栏之外的 inline-code 公共导出提及必须写成
 *   Markdown 链接，并指向该导出绑定的 `docs/reference/` 条目；
 * - `docs/reference/` 的每个符号条目（h2–h4，含白名单条目）至少链接一个
 *   `docs/learn/` 的 heading 锚点。
 *
 * 导出与条目的消歧义复用 `doc-coverage` 的按域绑定（`reference-entries.mjs`），
 * 不按裸名首命中；条目链接必须解析到真实存在的 Learn 标题锚点。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { defineDocGuard } from './doc-guard.mjs'
import { collectCoverageModel } from './doc-coverage.mjs'
import { collectCurrentDocs, collectHeadingAnchors, decodeFragment, extractMarkdownLinks, isExternalLink, linkFilePart, resolveLinkTarget } from './doc-utils.mjs'

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Learn / Guides 现行文档（含 quick-starts）。 */
export function collectLearnGuideDocs(root = ROOT) {
  return collectCurrentDocs(root)
    .filter((file) => file.startsWith('docs/learn/') || file.startsWith('docs/guides/'))
}

function normalizeLinkTarget(rawTarget) {
  let target = rawTarget.trim()
  if (target.startsWith('<')) {
    const close = target.indexOf('>')
    target = close === -1 ? target.slice(1) : target.slice(1, close)
  } else {
    target = target.split(/\s+/)[0] ?? ''
  }
  return target
}

/** 逐行扫描围栏之外的正文，同时给出该行的链接标签范围与行内代码 span。 */
function scanProse(text) {
  const rows = []
  const lines = text.split(/\r?\n/)
  let fence = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence === null) {
      if (marker !== null) {
        fence = { char: marker[1][0], length: marker[1].length }
        continue
      }
    } else {
      const close = new RegExp('^\\s{0,3}' + fence.char + '{' + fence.length + ',}\\s*$').test(line)
      if (close) fence = null
      continue
    }
    const links = []
    const linkRe = /!?\[([^\]]*)\]\(([^)]*)\)/g
    let match
    while ((match = linkRe.exec(line)) !== null) {
      const labelStart = match.index + (match[0].startsWith('!') ? 2 : 1)
      const labelEnd = labelStart + match[1].length
      links.push({ labelStart, labelEnd, target: normalizeLinkTarget(match[2]) })
    }
    const spans = []
    const codeRe = /`([^`]*)`/g
    while ((match = codeRe.exec(line)) !== null) {
      spans.push({ start: match.index, end: match.index + match[0].length, text: match[1].trim() })
    }
    rows.push({ line: index + 1, links, spans })
  }
  return rows
}

/** 实测：Learn / Guides 公共导出提及链接 + Reference 条目到 Learn heading 的链接。 */
export function analyzeDocCrosslinks(root = ROOT, { fresh = false } = {}) {
  const model = collectCoverageModel(root, { fresh })
  const publicByName = new Map()
  for (const row of model.matrix.rows) {
    if ((row.publicFiles ?? []).length === 0) continue
    if (!publicByName.has(row.name)) publicByName.set(row.name, [])
    publicByName.get(row.name).push(row)
  }

  const files = collectLearnGuideDocs(root)
  const problems = []
  let mentions = 0
  let linkedMentions = 0

  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const row of scanProse(text)) {
      for (const span of row.spans) {
        const name = span.text
        if (!IDENT_RE.test(name)) continue
        const rows = publicByName.get(name)
        if (rows === undefined) continue
        mentions += 1
        const entries = rows.flatMap((candidate) => model.binding.byRow.get(candidate) ?? [])
        if (entries.length === 0) {
          problems.push(`公共导出无条目：${file}:${row.line} 的 \`${name}\` 在 docs/reference 没有可链接条目（先补条目或改写正文）`)
          continue
        }
        const expected = entries.map((entry) => `${entry.page}#${entry.anchor}`).join(' 或 ')
        const link = row.links.find((candidate) => span.start >= candidate.labelStart && span.end <= candidate.labelEnd)
        if (link === undefined) {
          problems.push(`公共导出提及未链接：${file}:${row.line} 的 \`${name}\` 应链接到 ${expected}`)
          continue
        }
        const target = link.target
        const hash = target.indexOf('#')
        const filePart = linkFilePart(target)
        const fragment = hash === -1 ? '' : target.slice(hash + 1)
        let rel = null
        if (!isExternalLink(target) && filePart !== '' && fragment !== '') {
          rel = resolveLinkTarget(root, file, filePart).rel
        }
        const matched = rel !== null && entries.some((entry) => (
          entry.page === rel && decodeFragment(fragment).toLowerCase() === entry.anchor.toLowerCase()
        ))
        if (matched) {
          linkedMentions += 1
        } else {
          problems.push(`交叉链接目标错误：${file}:${row.line} 的 \`${name}\` 指向 ${target}，应为 ${expected}`)
        }
      }
    }
  }

  const learnDocs = new Set(
    collectCurrentDocs(root).filter((file) => file.startsWith('docs/learn/') && file.endsWith('.md')),
  )
  const anchorsByFile = new Map()
  const anchorsOf = (rel) => {
    if (!anchorsByFile.has(rel)) {
      anchorsByFile.set(rel, collectHeadingAnchors(readFileSync(join(root, rel), 'utf8')))
    }
    return anchorsByFile.get(rel)
  }
  const pageLines = new Map()
  const linesOf = (page) => {
    if (!pageLines.has(page)) pageLines.set(page, readFileSync(join(root, page), 'utf8').split(/\r?\n/))
    return pageLines.get(page)
  }

  let learnLinks = 0
  let entriesWithLearnLink = 0
  for (const entry of model.entries) {
    const lines = linesOf(entry.page)
    const slice = lines.slice(entry.line - 1, entry.endLine - 1).join('\n')
    let found = false
    for (const link of extractMarkdownLinks(slice)) {
      if (isExternalLink(link.target)) continue
      const hash = link.target.indexOf('#')
      if (hash === -1) continue
      const filePart = linkFilePart(link.target)
      const fragment = link.target.slice(hash + 1)
      if (filePart === '' || fragment === '') continue
      const { rel } = resolveLinkTarget(root, entry.page, filePart)
      if (rel === null || !learnDocs.has(rel)) continue
      if (!anchorsOf(rel).has(decodeFragment(fragment).toLowerCase())) continue
      found = true
      learnLinks += 1
    }
    if (found) entriesWithLearnLink += 1
    else problems.push(`条目缺 Learn 链接：${entry.page}:${entry.line}（${entry.name}）的条目正文没有链接到 docs/learn 的标题锚点`)
  }

  return {
    files: files.length,
    mentions,
    linkedMentions,
    entries: model.entries.length,
    entriesWithLearnLink,
    learnLinks,
    problems,
    scanned: files,
  }
}

export const docCrosslinksGuard = defineDocGuard({
  kind: 'doc-crosslinks',
  label: '文档交叉链接',
  baselinePath: 'scripts/checklist/doc-crosslinks-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-crosslinks-baseline',
  analyze: analyzeDocCrosslinks,
  measure: (scan) => ({
    files: scan.files,
    mentions: scan.mentions,
    linkedMentions: scan.linkedMentions,
    entries: scan.entries,
    entriesWithLearnLink: scan.entriesWithLearnLink,
    learnLinks: scan.learnLinks,
  }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（公共导出提及 ${scan.mentions} 处 / 已链接 ${scan.linkedMentions}；条目 ${scan.entries} 条 / 有 Learn 链接 ${scan.entriesWithLearnLink}）`
    : `公共导出提及 ${scan.mentions} 处全部链到条目（扫描 ${scan.files} 个 Learn/Guides 文档）；reference 条目 ${scan.entries} 条均有 Learn 链接`,
  writeDetail: (scan) => `文档交叉链接基线已重写（Learn/Guides ${scan.files} 篇 · 提及 ${scan.mentions} / 已链接 ${scan.linkedMentions} · 条目 ${scan.entries} / 有 Learn 链接 ${scan.entriesWithLearnLink}${scan.problems.length > 0 ? ` · ${scan.problems.length} 处问题` : ''}）`,
})

export const runDocCrosslinks = docCrosslinksGuard.run
