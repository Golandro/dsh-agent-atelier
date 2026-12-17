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
import { collectCurrentDocs, extractMarkdownLinks, isExternalLink, linkFilePart, resolveLinkTarget } from './doc-utils.mjs'
import { defineDocGuard } from './doc-guard.mjs'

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

export const docLinksGuard = defineDocGuard({
  kind: 'doc-links',
  label: '文档链接',
  baselinePath: 'scripts/checklist/doc-links-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-links-baseline',
  analyze: analyzeDocLinks,
  measure: (scan) => ({ files: scan.files, links: scan.links }),
  detail: ({ scan, problems, scanProblems, driftProblems }) => problems.length > 0
    ? `${problems.length} 处问题（断链 ${scanProblems} / 基线 ${driftProblems}；扫描 ${scan.files} 个现行文档）`
    : `${scan.links} 处相对链接全解析（扫描 ${scan.files} 个现行文档）`,
  writeDetail: (scan) => `文档链接基线已重写（${scan.files} 个现行文档 · ${scan.links} 处相对链接${scan.problems.length > 0 ? ` · ${scan.problems.length} 处断链` : ''}）`,
})

export const runDocLinks = docLinksGuard.run
