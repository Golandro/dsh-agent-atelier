/**
 * 文档守卫共享工具（#144）：现行文档范围、Markdown 链接解析、状态行解析、
 * 冻结快照口径与基线漂移判定口径。文档守卫（含 anchors）与概念指标共用这一份，
 * 避免各自写一套扫描。
 *
 * 范围口径：现行规范文档 = 根入口（README / AGENTS / GLOSSARY）+ docs/README.md +
 * 能力域 README + docs/reference + docs/agents + docs/adr + docs/learn + docs/guides + src/<domain>/AGENTS.md。
 * docs/research/ 与 docs/archive/ 是冻结快照，不参与链接扫描与基线（ADR-0011）。
 */
import { existsSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { listFiles } from './files.mjs'

export const ROOT_ENTRY_DOCS = ['README.md', 'AGENTS.md', 'GLOSSARY.md']
export const NON_DOMAIN_DOC_DIRS = new Set(['adr', 'agents', 'archive', 'guides', 'learn', 'reference', 'research'])
export const DOMAIN_STATUS = ['写实', '骨架', '归档']

export const toPosix = (path) => path.split(sep).join('/')

/** 冻结快照目录：正文冻结，不参与链接 / 锚点 / 裸路径扫描与基线（ADR-0011）。 */
export const FROZEN_SNAPSHOT_DOC_DIRS = ['research', 'archive']

/** 是否为冻结快照文档（`docs/research/` 或 `docs/archive/` 下；入参可传相对或绝对路径）。 */
export function isFrozenSnapshotDoc(file) {
  const normalized = toPosix(file)
  return FROZEN_SNAPSHOT_DOC_DIRS.some((dir) => normalized.startsWith(`docs/${dir}/`) || normalized.includes(`/docs/${dir}/`))
}

export function repoRelative(root, abs) {
  return toPosix(relative(root, abs))
}

export function listTopLevelDirs(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git')
    .map((entry) => entry.name)
    .sort()
}

export const SKILLS_DIR = '.agents/skills'

/** 项目 Skills 入口：`.agents/skills/<name>/SKILL.md`（直接子目录，按路径排序）。 */
export function collectSkillDocs(root) {
  const base = join(root, SKILLS_DIR)
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, file: `${SKILLS_DIR}/${entry.name}/SKILL.md` }))
    .filter((skill) => existsSync(join(root, skill.file)))
    .sort((a, b) => a.file.localeCompare(b.file))
}

/** 现行规范文档（不含 research / archive 冻结快照；含项目 Skills 的 SKILL.md）。 */
export function collectCurrentDocs(root) {
  const files = []
  for (const entry of ROOT_ENTRY_DOCS) {
    if (existsSync(join(root, entry))) files.push(entry)
  }
  if (existsSync(join(root, 'docs/README.md'))) files.push('docs/README.md')
  const docsRoot = join(root, 'docs')
  if (existsSync(docsRoot)) {
    for (const entry of readdirSync(docsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || NON_DOMAIN_DOC_DIRS.has(entry.name)) continue
      const page = `docs/${entry.name}/README.md`
      if (existsSync(join(root, page))) files.push(page)
    }
  }
  for (const sub of ['reference', 'agents', 'adr', 'learn', 'guides']) {
    const base = join(root, 'docs', sub)
    for (const file of listFiles(base, base)) {
      if (file.endsWith('.md')) files.push(`docs/${sub}/${toPosix(file)}`)
    }
  }
  const srcRoot = join(root, 'src')
  if (existsSync(srcRoot)) {
    for (const entry of readdirSync(srcRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const guide = `src/${entry.name}/AGENTS.md`
      if (existsSync(join(root, guide))) files.push(guide)
    }
  }
  for (const skill of collectSkillDocs(root)) files.push(skill.file)
  return [...new Set(files)].sort()
}

/** 能力域布局：src 顶层目录、docs 顶层非特殊目录、已有 README 的分页。 */
export function collectDomainLayout(root) {
  const srcDirs = listTopLevelDirs(join(root, 'src'))
  const docsRoot = join(root, 'docs')
  const docsDirs = existsSync(docsRoot)
    ? readdirSync(docsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !NON_DOMAIN_DOC_DIRS.has(entry.name))
      .map((entry) => entry.name)
      .sort()
    : []
  const docsPages = docsDirs.filter((domain) => existsSync(join(root, 'docs', domain, 'README.md')))
  return { srcDirs, docsDirs, docsPages }
}

/** 去掉行内代码段（支持单/多反引号定界）。 */
function stripInlineCode(line) {
  let out = ''
  let index = 0
  while (index < line.length) {
    if (line[index] !== '`') {
      out += line[index]
      index += 1
      continue
    }
    let run = 1
    while (line[index + run] === '`') run += 1
    const delim = '`'.repeat(run)
    const close = line.indexOf(delim, index + run)
    if (close === -1) {
      out += line.slice(index, index + run)
      index += run
      continue
    }
    index = close + run
  }
  return out
}

/** 去掉围栏代码块与行内代码后的正文行（保留原始行号）。 */
export function markdownProseLines(text) {
  const out = []
  let fence = null
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const marker = /^\s*(```|~~~)/.exec(line)
    if (fence === null && marker !== null) {
      fence = marker[1]
      out.push({ line: index + 1, text: '' })
      continue
    }
    if (fence !== null) {
      if (marker !== null && marker[1] === fence) fence = null
      out.push({ line: index + 1, text: '' })
      continue
    }
    out.push({ line: index + 1, text: stripInlineCode(line) })
  }
  return out
}

const LINK_RE = /!?\[[^\]]*\]\(([^)]+)\)/g

export function extractMarkdownLinks(text) {
  const links = []
  for (const { line, text: prose } of markdownProseLines(text)) {
    for (const match of prose.matchAll(LINK_RE)) {
      let raw = match[1].trim()
      if (raw.startsWith('<')) {
        const close = raw.indexOf('>')
        raw = close === -1 ? raw.slice(1) : raw.slice(1, close)
      } else {
        raw = raw.split(/\s+/)[0]
      }
      if (raw === '') continue
      links.push({ target: raw, line })
    }
  }
  return links
}

export function isExternalLink(target) {
  return target === '' || target.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)
}

/** GitHub 风格 heading slug：小写、去行内标记与标点、空白转连字符；中文等 Unicode 字母保留。 */
export function slugifyHeading(heading) {
  return heading
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}

/** 收集 Markdown 文档的 heading 锚点（围栏代码块内的 # 不算 heading；重复标题追加 -1、-2…）。 */
export function collectHeadingAnchors(text) {
  const anchors = new Set()
  const counts = new Map()
  let fence = null
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(```|~~~)/.exec(line)
    if (fence === null && marker !== null) {
      fence = marker[1]
      continue
    }
    if (fence !== null) {
      if (marker !== null && marker[1] === fence) fence = null
      continue
    }
    const match = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (match === null) continue
    const slug = slugifyHeading(match[1])
    if (slug === '') continue
    const seen = counts.get(slug) ?? 0
    counts.set(slug, seen + 1)
    anchors.add(seen === 0 ? slug : `${slug}-${seen}`)
  }
  return anchors
}

export function decodeFragment(fragment) {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

export function linkFilePart(target) {
  const hash = target.indexOf('#')
  return hash === -1 ? target : target.slice(0, hash)
}

/** 把相对链接按来源文件解析成绝对路径与仓库相对路径（越界时 rel 为 null）。 */
export function resolveLinkTarget(root, fromFile, target) {
  const abs = resolve(root, fromFile, '..', target)
  const rel = repoRelative(root, abs)
  return { abs, rel: rel.startsWith('..') ? null : rel }
}

/**
 * 文档首部状态行：兼容 `状态：**写实**（2026-12-17）。`、`> **状态：归档（2026-12-17）**`
 * 与 `状态：**现行专题（...）**` 写法。值不在固定闭集时 value 为 null，由调用方判非法。
 */
export function findStatusLine(text) {
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < Math.min(lines.length, 12); index += 1) {
    const raw = lines[index].replace(/^\s*>\s?/, '').trim()
    const normalized = raw.replace(/\*/g, '')
    if (!/^状态[：:]/.test(normalized)) continue
    const match = /^状态[：:]\s*(写实|骨架|归档|现行专题)(.*)$/.exec(normalized)
    const dateMatch = /[（(]\s*(\d{4}-\d{2}-\d{2})/.exec(match === null ? normalized : match[2])
    return {
      line: index + 1,
      raw,
      value: match === null ? null : match[1],
      date: dateMatch === null ? null : dateMatch[1],
    }
  }
  return null
}

/** 基线漂移判定（§2.1）：最小字段 version / command / values，实测 == 基线。 */
export function judgeBaselineDrift({ baseline, path, version, command, measured, label }) {
  const problems = []
  if (baseline === null || baseline === undefined) {
    problems.push(`缺少${label}基线 ${path}；跑 \`${command}\` 生成`)
    return problems
  }
  if (baseline.version !== version) {
    problems.push(`${label}基线版本 ${String(baseline.version)} ≠ ${version}；跑 \`${command}\` 重写`)
    return problems
  }
  if (typeof baseline.command !== 'string' || baseline.command === '') {
    problems.push(`${label}基线缺少 command 字段；跑 \`${command}\` 生成`)
  } else if (baseline.command !== command) {
    problems.push(`${label}基线 command 字段（${baseline.command}）与生成命令（${command}）不一致；跑 \`${command}\` 重写`)
  }
  const stored = baseline.values
  if (stored === null || typeof stored !== 'object') {
    problems.push(`${label}基线缺少 values 计数；跑 \`${command}\` 生成`)
    return problems
  }
  const changed = []
  for (const [key, value] of Object.entries(measured)) {
    if (stored[key] !== value) changed.push(`${key} ${String(stored[key])}→${String(value)}`)
  }
  if (changed.length > 0) {
    problems.push(`${label}实测计数与基线不一致（${changed.join('，')}）；跑 \`${command}\` 重写基线（与触发改动的文档同提交）`)
  }
  return problems
}
