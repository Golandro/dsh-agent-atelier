/**
 * 文档链接守卫（#144）：现行规范文档里的相对 Markdown 链接必须全部可解析。
 *
 * 扫描范围见 `doc-utils.mjs`：根入口 + docs/README.md + 能力域 README +
 * docs/reference + docs/agents + docs/adr + src/<domain>/AGENTS.md。
 * 外部 URL、页内锚点与围栏 / 行内代码不算链接断言；`#fragment` 只校验文件存在。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './paths.mjs'
import { collectCurrentDocs, extractMarkdownLinks, isExternalLink, judgeBaselineDrift, linkFilePart, resolveLinkTarget } from './doc-utils.mjs'
import { red } from './ui.mjs'

export const BASELINE_PATH = 'scripts/checklist/doc-links-baseline.json'
export const BASELINE_VERSION = 1
export const WRITE_COMMAND = 'node scripts/check.mjs --write-doc-links-baseline'

/** 实测：扫描现行文档，数相对链接并收集断链。 */
export function analyzeDocLinks(root = ROOT) {
  const files = collectCurrentDocs(root)
  const problems = []
  let links = 0
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const link of extractMarkdownLinks(text)) {
      if (isExternalLink(link.target)) continue
      const target = linkFilePart(link.target)
      if (target === '') continue
      links += 1
      const { abs } = resolveLinkTarget(root, file, target)
      if (!existsSync(abs)) {
        problems.push(`断链：${file}:${link.line} → ${link.target} 解析不到`)
      }
    }
  }
  return { files: files.length, links, problems, scanned: files }
}

export function buildBaseline(scan) {
  return {
    version: BASELINE_VERSION,
    command: WRITE_COMMAND,
    values: { files: scan.files, links: scan.links },
  }
}

export function judgeDocLinks(scan, baseline, { path = BASELINE_PATH, version = BASELINE_VERSION, command = WRITE_COMMAND } = {}) {
  const problems = [...scan.problems]
  problems.push(...judgeBaselineDrift({
    baseline,
    path,
    version,
    command,
    measured: { files: scan.files, links: scan.links },
    label: '文档链接',
  }))
  return { problems }
}

export function runDocLinks({ root = ROOT, baseline } = {}) {
  const scan = analyzeDocLinks(root)
  let loaded = baseline
  if (loaded === undefined) {
    try {
      loaded = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))
    } catch {
      loaded = null
    }
  }
  const verdict = judgeDocLinks(scan, loaded)
  const failed = verdict.problems.length > 0
  const broken = scan.problems.length
  const drift = verdict.problems.length - broken
  const detail = failed
    ? `${verdict.problems.length} 处问题（断链 ${broken} / 基线 ${drift}；扫描 ${scan.files} 个现行文档）`
    : `${scan.links} 处相对链接全解析（扫描 ${scan.files} 个现行文档）`
  return {
    kind: 'doc-links',
    status: failed ? 'fail' : 'ok',
    detail,
    problems: verdict.problems.map((text) => ({ kind: 'doc-links', text })),
    errors: verdict.problems.map((text) => `${red('✗')} ${text}`),
  }
}
