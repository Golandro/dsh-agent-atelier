/**
 * Reference 条目解析与导出绑定（审计 F3）。
 *
 * 条目 = `docs/reference/*.md` 中标题文本恰为标识符（可带反引号）的 h2–h4
 * 标题；标题锚点就是符号名。绑定按导出符号身份消歧义：
 *   1. 同名候选先按「条目所在页的域」匹配导出域（声明域或公共入口所在域）；
 *   2. 域匹配不到且同名导出唯一时，绑定该唯一导出；
 *   3. 仍有多候选时报告「无法消歧」，不按裸名首命中。
 * 同一条目只绑定一个导出；同一导出出现多个条目时报告「重复条目」。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { slugifyHeading } from './doc-utils.mjs'

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
export const REFERENCE_DIR = 'docs/reference'

export function referencePages(root) {
  const dir = join(root, REFERENCE_DIR)
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => `${REFERENCE_DIR}/${entry.name}`)
      .sort()
  } catch {
    return []
  }
}

export function pageDomain(page) {
  const match = /^docs\/reference\/([^/]+)\.md$/.exec(page)
  return match === null ? null : match[1]
}

/** 解析现行 reference 页里的符号条目（h2–h4、标题为裸/反引号标识符）。 */
export function parseReferenceEntries(root) {
  const entries = []
  for (const page of referencePages(root)) {
    const lines = readFileSync(join(root, page), 'utf8').split(/\r?\n/)
    const headings = []
    let fence = null
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const marker = /^\s*(```|~~~)/.exec(line)
      if (fence === null && marker !== null) {
        fence = marker[1]
        continue
      }
      if (fence !== null) {
        if (marker !== null && marker[1] === fence) fence = null
        continue
      }
      const match = /^(#{2,4})\s+(.+?)\s*$/.exec(line)
      if (match !== null) headings.push({ line: index + 1, level: match[1].length, text: match[2] })
    }
    for (let index = 0; index < headings.length; index += 1) {
      const heading = headings[index]
      const name = heading.text.replace(/^`|`$/g, '').trim()
      if (!IDENT_RE.test(name)) continue
      let endLine = lines.length + 1
      for (let next = index + 1; next < headings.length; next += 1) {
        if (headings[next].level <= heading.level) {
          endLine = headings[next].line
          break
        }
      }
      entries.push({
        page,
        name,
        level: heading.level,
        line: heading.line,
        endLine,
        anchor: slugifyHeading(name),
        key: `${page}#${name}`,
      })
    }
  }
  return entries.sort((a, b) => a.page.localeCompare(b.page) || a.line - b.line)
}

function fileDomain(file) {
  if (file === 'src/index.ts') return 'bundle'
  const match = /^src\/([^/]+)\//.exec(file)
  return match === null ? null : match[1]
}

function rowDomains(row) {
  const domains = new Set()
  if (row.domain) domains.add(row.domain)
  for (const file of row.publicFiles ?? []) {
    const domain = fileDomain(file)
    if (domain) domains.add(domain)
  }
  return domains
}

/**
 * 把条目绑定到导出符号（按域消歧义）。
 * @returns {{byEntry: Map<object, object|null>, byRow: Map<object, object[]>, problems: string[]}}
 */
export function bindReferenceEntries(rows, entries) {
  const rowsByName = new Map()
  for (const row of rows) {
    if (!rowsByName.has(row.name)) rowsByName.set(row.name, [])
    rowsByName.get(row.name).push(row)
  }
  const byEntry = new Map()
  const byRow = new Map()
  const problems = []
  for (const entry of entries) {
    const candidates = rowsByName.get(entry.name) ?? []
    if (candidates.length === 0) {
      byEntry.set(entry, null)
      continue
    }
    const entryDomain = pageDomain(entry.page)
    let matched = candidates.filter((row) => rowDomains(row).has(entryDomain))
    if (matched.length === 0) {
      if (candidates.length === 1) {
        matched = candidates
      } else {
        byEntry.set(entry, null)
        problems.push(`无法消歧：条目 ${entry.page}:${entry.line}（${entry.name}）有 ${candidates.length} 个同名导出且没有域匹配（${candidates.map((row) => `${row.domain}:${row.file}`).join('、')}）`)
        continue
      }
    }
    if (matched.length > 1) {
      const publicMatched = matched.filter((row) => (row.publicFiles ?? []).length > 0)
      if (publicMatched.length === 1) {
        matched = publicMatched
      } else {
        byEntry.set(entry, null)
        problems.push(`无法消歧：条目 ${entry.page}:${entry.line}（${entry.name}）在域 ${entryDomain} 匹配到多个导出（${matched.map((row) => `${row.domain}:${row.file}`).join('、')}）`)
        continue
      }
    }
    const row = matched[0]
    byEntry.set(entry, row)
    if (!byRow.has(row)) byRow.set(row, [])
    byRow.get(row).push(entry)
  }
  for (const [row, list] of byRow) {
    if (list.length > 1) {
      problems.push(`重复条目：导出 ${row.name}（${row.domain} · ${row.file}）被多个条目绑定（${list.map((entry) => `${entry.page}:${entry.line}`).join('、')}）`)
    }
  }
  return { byEntry, byRow, problems }
}
