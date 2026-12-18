/**
 * 文档 URL 守卫（审计 F7）：把「已发布 URL 清单 + redirect / alias」落成一份基线，
 * 同时校验文档与清单里的路径根与 base URI 约束。
 *
 * 规则：
 * - 已发布 URL = 现行文档（`collectCurrentDocs`）的每一页及每个 heading anchor，
 *   一律仓库相对路径（如 `docs/reference/contract.md#agentdefinition`），不写 base URI。
 * - 页面离开清单必须有 redirect 指向新页面（或被删条目的最近父页）；锚点离开清单
 *   必须有 alias 指向新锚点或父页。redirect / alias 永久保留，只增不减。
 * - redirect / alias 目标必须存在（页面文件 / heading anchor），可链式解析且不得成环。
 * - 清单与现行文档不得出现 base URI、`file://`、机器绝对路径或不在允许根内的路径；
 *   允许的根只有开发根（仓库相对路径 / `$ProjectRoot`）、DSH 参考根
 *   （`.vendor/deepseek-harness`，可用 `DSH_SOURCE` 覆盖）与运行时 `$DSH_HOME`
 *   （其源码默认 dotdir `~/.dsh` / `~/.agents` 视作同一运行时根）。
 *
 * `--write-doc-urls-baseline` 重写 `urls` / `values` 时保留已有 `redirects` /
 * `aliases`；若有离开清单的页面 / 锚点缺少声明，拒绝写回并报错。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { defineDocGuard } from './doc-guard.mjs'
import { collectCurrentDocs, collectHeadingAnchors, decodeFragment, extractMarkdownLinks } from './doc-utils.mjs'
import { bold, red } from './ui.mjs'

export const DOC_URLS_BASELINE_PATH = 'scripts/checklist/doc-urls-baseline.json'
export const DOC_URLS_WRITE_COMMAND = 'node scripts/check.mjs --write-doc-urls-baseline'

const PAGE_PATH_RE = /^(?:[A-Za-z0-9]|\.[A-Za-z0-9_@-])[A-Za-z0-9._/@-]*\.md$/
const URL_PATH_RE = /^(?:[A-Za-z0-9]|\.[A-Za-z0-9_@-])[A-Za-z0-9._/@-]*\.md(?:#[^\s#]+)?$/

/** 去掉围栏代码块，保留行号与行内代码（路径根校验看正文与 inline-code）。 */
function nonFencedLines(text) {
  const out = []
  let fence = null
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const marker = /^\s*(```|~~~)/.exec(line)
    if (fence === null && marker !== null) {
      fence = marker[1]
      continue
    }
    if (fence !== null) {
      if (marker !== null && marker[1] === fence) fence = null
      continue
    }
    out.push({ line: index + 1, text: line })
  }
  return out
}

/** 每个现行文档的页面与 heading anchor（仓库相对路径，排序稳定）。 */
export function collectPublishedUrls(root = ROOT) {
  const pages = collectCurrentDocs(root)
  const urls = []
  for (const page of pages) {
    urls.push(page)
    const text = readFileSync(join(root, page), 'utf8')
    for (const anchor of [...collectHeadingAnchors(text)].sort()) urls.push(`${page}#${anchor}`)
  }
  urls.sort()
  return { pages, urls }
}

function loadBaseline(root = ROOT) {
  try {
    return JSON.parse(readFileSync(join(root, DOC_URLS_BASELINE_PATH), 'utf8'))
  } catch {
    return null
  }
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const sortObject = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** 单个 URL / 路径条目的合法性（base URI 与路径根约束）。 */
export function checkManifestEntry(value, { pageOnly = false, fragmentRequired = false } = {}) {
  if (typeof value !== 'string' || value.trim() === '') return '不是非空字符串'
  if (value !== value.trim()) return '首尾有空白'
  if (value.includes('://') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return '出现 base URI / 绝对 URL'
  if (value.startsWith('/') || value.startsWith('\\')) return '是根绝对路径（不得含 base URI）'
  if (value.startsWith('~') || value.startsWith('$')) return '不在允许根内（只允许开发根 / DSH 参考根 / $DSH_HOME 根）'
  if (value.includes('\\')) return '含反斜杠'
  if (value.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) return '路径越界或为空段'
  const hash = value.indexOf('#')
  if (hash !== -1 && value.indexOf('#', hash + 1) !== -1) return '含多个 #'
  if (pageOnly && hash !== -1) return '应为不带锚点的页面 URL'
  if (fragmentRequired && (hash === -1 || hash === value.length - 1)) return '应为带锚点的 URL'
  const filePart = hash === -1 ? value : value.slice(0, hash)
  if (!filePart.endsWith('.md')) return '不是 Markdown 页面路径'
  if (!(hash === -1 ? PAGE_PATH_RE : URL_PATH_RE).test(value)) return '不是仓库相对路径或 fragment 非法'
  return null
}

function normalizeMaps(baseline) {
  const redirects = baseline && isPlainObject(baseline.redirects) ? { ...baseline.redirects } : {}
  const aliases = baseline && isPlainObject(baseline.aliases) ? { ...baseline.aliases } : {}
  return { redirects, aliases }
}

/** 文档正文（围栏外）里的非法路径根、file:// 与 base URI / 根绝对链接。 */
export function scanDocPathRoots(root = ROOT) {
  const problems = []
  const rules = [
    { label: 'file:// URI', re: /file:\/\//g },
    { label: '机器绝对路径（POSIX）', re: /(?:^|[^A-Za-z0-9._-])\/(?:data|Users|home|root|tmp|var|opt)\//g },
    { label: '机器绝对路径（Windows）', re: /\b[A-Za-z]:[\\/]/g },
  ]
  const homePathRe = /(?:~|\$HOME)[\\/]([A-Za-z0-9._-]+)/g
  for (const file of collectCurrentDocs(root)) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const { line, text: raw } of nonFencedLines(text)) {
      for (const rule of rules) {
        rule.re.lastIndex = 0
        const match = rule.re.exec(raw)
        if (match !== null) problems.push(`${file}:${line} 禁止${rule.label}：${match[0].trim()}`)
      }
      homePathRe.lastIndex = 0
      let home = homePathRe.exec(raw)
      while (home !== null) {
        const dotDir = home[1]
        if (dotDir !== '.dsh' && dotDir !== '.agents') {
          problems.push(`${file}:${line} 禁止用户 home 路径根：${home[0]}（只允许开发根 / DSH 参考根 / $DSH_HOME 根）`)
        }
        home = homePathRe.exec(raw)
      }
    }
    for (const link of extractMarkdownLinks(text)) {
      if (link.target.startsWith('/')) {
        problems.push(`${file}:${link.line} 禁止根绝对链接 / base URI：${link.target}（只写相对路径）`)
      }
    }
  }
  return problems
}

function validateManifestShape(baseline) {
  const problems = []
  if (!Array.isArray(baseline.urls)) problems.push('URL 清单缺少 urls 数组')
  if (!isPlainObject(baseline.redirects)) problems.push('URL 清单缺少 redirects 映射')
  if (!isPlainObject(baseline.aliases)) problems.push('URL 清单缺少 aliases 映射')
  return problems
}

function validateManifestPaths(baseline) {
  const problems = []
  if (Array.isArray(baseline.urls)) {
    for (const url of baseline.urls) {
      const bad = checkManifestEntry(url)
      if (bad !== null) problems.push(`URL 清单条目非法（${bad}）：${String(url)}`)
    }
  }
  if (isPlainObject(baseline.redirects)) {
    for (const [from, to] of Object.entries(baseline.redirects)) {
      const badFrom = checkManifestEntry(from, { pageOnly: true })
      const badTo = checkManifestEntry(to, { pageOnly: true })
      if (badFrom !== null) problems.push(`URL 清单 redirect 源非法（${badFrom}）：${String(from)}`)
      if (badTo !== null) problems.push(`URL 清单 redirect 目标非法（${badTo}）：${String(to)}`)
    }
  }
  if (isPlainObject(baseline.aliases)) {
    for (const [from, to] of Object.entries(baseline.aliases)) {
      const badFrom = checkManifestEntry(from, { fragmentRequired: true })
      const badTo = checkManifestEntry(to)
      if (badFrom !== null) problems.push(`URL 清单 alias 源非法（${badFrom}）：${String(from)}`)
      if (badTo !== null) problems.push(`URL 清单 alias 目标非法（${badTo}）：${String(to)}`)
    }
  }
  return problems
}

function splitUrl(url) {
  const hash = url.indexOf('#')
  return hash === -1 ? { page: url, fragment: null } : { page: url.slice(0, hash), fragment: url.slice(hash + 1) }
}

/** 沿 redirect 链把页面解析到最终页面；成环返回 error。 */
export function resolveRedirectChain(page, redirects) {
  let current = page
  const seen = new Set()
  while (isPlainObject(redirects) && Object.hasOwn(redirects, current)) {
    if (seen.has(current)) return { error: `redirect 循环：${page}` }
    seen.add(current)
    const next = redirects[current]
    if (typeof next !== 'string') return { error: `redirect 目标非法：${current}` }
    current = next
  }
  return { page: current }
}

/** 沿 alias / redirect 链解析完整 URL（页面 + fragment）；成环返回 error。 */
export function resolveUrlChain(url, redirects, aliases) {
  let current = url
  const seen = new Set([`url:${url}`])
  while (true) {
    if (isPlainObject(aliases) && Object.hasOwn(aliases, current)) {
      const next = aliases[current]
      if (typeof next !== 'string') return { error: `alias 目标非法：${current}` }
      if (seen.has(`url:${next}`)) return { error: `alias 循环：${url}` }
      seen.add(`url:${next}`)
      current = next
      continue
    }
    const { page, fragment } = splitUrl(current)
    if (isPlainObject(redirects) && Object.hasOwn(redirects, page)) {
      const nextPage = redirects[page]
      if (typeof nextPage !== 'string') return { error: `redirect 目标非法：${page}` }
      const key = `page:${page}`
      if (seen.has(key)) return { error: `redirect 循环：${page}` }
      seen.add(key)
      current = fragment === null ? nextPage : `${nextPage}#${fragment}`
      continue
    }
    return { page, fragment }
  }
}

function headingsOf(root, page) {
  const abs = join(root, page)
  return existsSync(abs) ? collectHeadingAnchors(readFileSync(abs, 'utf8')) : null
}

/** redirect / alias 目标存在性与链式解析。 */
export function validateManifestTargets(root, redirects, aliases) {
  const problems = []
  for (const [from, to] of Object.entries(redirects)) {
    if (typeof to !== 'string') continue
    const resolved = resolveRedirectChain(from, redirects)
    if (resolved.error) {
      problems.push(`URL 清单：${resolved.error}（${from}）`)
      continue
    }
    if (!existsSync(join(root, resolved.page))) {
      problems.push(`URL 清单：redirect 目标漂移：${from} → ${to}（${resolved.page} 不存在）`)
    }
  }
  for (const [from, to] of Object.entries(aliases)) {
    if (typeof to !== 'string') continue
    const resolved = resolveUrlChain(to, redirects, aliases)
    if (resolved.error) {
      problems.push(`URL 清单：${resolved.error}（${from}）`)
      continue
    }
    const headings = headingsOf(root, resolved.page)
    if (headings === null) {
      problems.push(`URL 清单：alias 目标漂移：${from} → ${to}（${resolved.page} 不存在）`)
      continue
    }
    if (resolved.fragment !== null && resolved.fragment !== ''
      && !headings.has(decodeFragment(resolved.fragment).toLowerCase())) {
      problems.push(`URL 清单：alias 目标漂移：${from} → ${to}（${resolved.page} 缺少锚点 ${resolved.fragment}）`)
    }
  }
  return problems
}

/**
 * 对比旧清单与当前文档：离开清单的页面需要 redirect，离开清单的锚点需要
 * alias（或经同页 redirect 在目标页保留同 slug 标题时按继承覆盖）。
 */
function findRemovedUrlProblems(root, oldUrls, currentUrls, currentPages, redirects, aliases) {
  const problems = []
  const currentSet = new Set(currentUrls)
  const oldPages = new Set(oldUrls.filter((url) => !url.includes('#')))
  const removedPages = new Set([...oldPages].filter((page) => !currentPages.has(page)))
  for (const page of removedPages) {
    if (!Object.hasOwn(redirects, page)) {
      problems.push(`URL 清单：页面离开清单缺少 redirect：${page}（补 redirect 指向新页面或最近父页）`)
    }
  }
  for (const url of oldUrls) {
    if (!url.includes('#') || currentSet.has(url)) continue
    if (Object.hasOwn(aliases, url)) continue
    const { page, fragment } = splitUrl(url)
    if (removedPages.has(page)) {
      if (!Object.hasOwn(redirects, page)) continue
      const resolved = resolveRedirectChain(page, redirects)
      const headings = resolved.error ? null : headingsOf(root, resolved.page)
      if (fragment !== null && headings !== null && headings.has(decodeFragment(fragment).toLowerCase())) continue
      problems.push(`URL 清单：锚点离开清单缺少 alias：${url}（页面已 redirect，但目标页没有同 slug 标题）`)
      continue
    }
    problems.push(`URL 清单：锚点离开清单缺少 alias：${url}（补 alias 指向新 heading 或父页）`)
  }
  return problems
}

const describeBaselineUrls = (baseline) => (baseline && Array.isArray(baseline.urls) ? baseline.urls : [])

/**
 * 扫描现行文档与（可选）已提交 URL 基线。
 * `baseline === undefined` 时自行读盘；`null` 表示首次生成 / 基线缺失。
 */
export function analyzeDocUrls(root = ROOT, { baseline } = {}) {
  const manifest = baseline === undefined ? loadBaseline(root) : baseline
  const current = collectPublishedUrls(root)
  const { redirects, aliases } = normalizeMaps(manifest)
  const problems = [...scanDocPathRoots(root)]
  if (manifest) {
    problems.push(...validateManifestShape(manifest))
    problems.push(...validateManifestPaths(manifest))
    problems.push(...validateManifestTargets(root, redirects, aliases))
    const oldUrls = describeBaselineUrls(manifest)
    const currentSet = new Set(current.urls)
    const currentPages = new Set(current.pages)
    problems.push(...findRemovedUrlProblems(root, oldUrls, current.urls, currentPages, redirects, aliases))
    const oldSet = new Set(oldUrls)
    const added = current.urls.filter((url) => !oldSet.has(url))
    const removed = oldUrls.filter((url) => !currentSet.has(url))
    if (added.length > 0 || removed.length > 0) {
      problems.push(`URL 清单漂移：新增 ${added.length} 个 / 离开 ${removed.length} 个 URL；确认 redirect / alias 后跑 \`${DOC_URLS_WRITE_COMMAND}\` 重写清单`)
    }
  }
  return {
    pages: current.pages.length,
    urls: current.urls.length,
    redirects: Object.keys(redirects).length,
    aliases: Object.keys(aliases).length,
    urlList: current.urls,
    redirectsMap: sortObject(redirects),
    aliasesMap: sortObject(aliases),
    problems,
  }
}

const guard = defineDocGuard({
  kind: 'doc-urls',
  label: '文档 URL',
  baselinePath: DOC_URLS_BASELINE_PATH,
  writeCommand: DOC_URLS_WRITE_COMMAND,
  analyze: analyzeDocUrls,
  measure: (scan) => ({ pages: scan.pages, urls: scan.urls, redirects: scan.redirects, aliases: scan.aliases }),
  extraBaseline: (scan) => ({
    urls: scan.urlList,
    redirects: scan.redirectsMap,
    aliases: scan.aliasesMap,
  }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（${scan.pages} 页 / ${scan.urls} URL · redirect ${scan.redirects} · alias ${scan.aliases}）`
    : `${scan.pages} 页 / ${scan.urls} 个 URL · redirect ${scan.redirects} · alias ${scan.aliases}`,
  writeDetail: (scan) => `文档 URL 基线已重写（${scan.pages} 页 · ${scan.urls} URL · redirect ${scan.redirects} · alias ${scan.aliases}）`,
})

/**
 * 写回 URL 基线：保留已有 redirects / aliases（只增不减）并重算 urls / values。
 * 有非法路径、目标漂移或离开清单的页面 / 锚点缺少声明时拒绝写回并返回 false。
 */
export function writeDocUrlsBaseline(root = ROOT, { log = true } = {}) {
  const previous = loadBaseline(root)
  const current = collectPublishedUrls(root)
  const { redirects, aliases } = normalizeMaps(previous)
  const problems = [...scanDocPathRoots(root)]
  if (previous) {
    problems.push(...validateManifestShape(previous))
    problems.push(...validateManifestPaths(previous))
    problems.push(...validateManifestTargets(root, redirects, aliases))
    const oldUrls = describeBaselineUrls(previous)
    problems.push(...findRemovedUrlProblems(root, oldUrls, current.urls, new Set(current.pages), redirects, aliases))
  }
  if (problems.length > 0) {
    if (log) {
      for (const problem of problems) console.error(`      ${red('✗')} ${problem}`)
      console.error(`${red('check:')} 文档 URL 基线未重写（${problems.length} 处问题；先补 redirect / alias 或修非法路径）`)
    }
    return false
  }
  const sortedRedirects = sortObject(redirects)
  const sortedAliases = sortObject(aliases)
  const scan = {
    pages: current.pages.length,
    urls: current.urls.length,
    redirects: Object.keys(sortedRedirects).length,
    aliases: Object.keys(sortedAliases).length,
    urlList: current.urls,
    redirectsMap: sortedRedirects,
    aliasesMap: sortedAliases,
    problems: [],
  }
  const baseline = guard.buildBaseline(scan)
  writeFileSync(join(root, DOC_URLS_BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`)
  if (log) console.log(`${bold('check:')} 文档 URL 基线已重写（${scan.pages} 页 · ${scan.urls} URL · redirect ${scan.redirects} · alias ${scan.aliases}）→ ${DOC_URLS_BASELINE_PATH}`)
  return { scan, baseline }
}

export const docUrlsGuard = { ...guard, writeBaseline: writeDocUrlsBaseline }
export const runDocUrls = docUrlsGuard.run
