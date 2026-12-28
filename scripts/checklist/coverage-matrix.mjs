/**
 * 文档覆盖矩阵（只读报告，不阻断）：统计 `src/` 导出符号按 `src+test` 引用文件数
 * 分层（Tier A / B / C），标注公共出口与现行文档覆盖，并输出覆盖矩阵 Markdown。
 *
 * 口径：
 *   - 扫描面：`src/` 下全部 `.ts` / `.tsx` 的导出符号，用 TypeScript checker 的
 *     模块导出表逐文件解析；`export *` 与 `export { … } from` 重导出回溯到真正
 *     声明文件，同一符号只记一条（不重复计入 re-export 入口）。
 *   - 引用文件数：`src/` 与 `test/` 下 `.ts` / `.tsx` 中以标识符解析到该符号的
 *     去重文件数（import / re-export / 类型引用 / 值引用 / JSX 组件引用都算；
 *     不含声明符号本身的声明文件）。
 *   - 分层：Tier A = 总引用文件数排名前 30；Tier B = 排名 31–120；Tier C = 其余。
 *   - 现行文档覆盖：`collectCurrentDocs` 范围内的精确标识符提及；专题 = 在
 *     `docs/reference/` 下以该符号为条目小节的专属标题（h2–h4）。
 *
 * 只读报表：`problems` 恒为空，不进入 `pnpm run check` 的退出码；生成物默认不入库。
 * 阻断式双向覆盖（Tier A/B 必须有条目、条目必须是公共导出或显式白名单）由
 * `doc-coverage.mjs` 守卫承担；本脚本的 `topic` 与守卫共用同一套按域消歧义绑定。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { collectCurrentDocs, repoRelative, toPosix } from './doc-utils.mjs'
import { listFiles } from './files.mjs'
import { ROOT } from './paths.mjs'
import { bindReferenceEntries, parseReferenceEntries } from './reference-entries.mjs'
import { dim, yellow } from './ui.mjs'

export const TIER_A_SIZE = 30
export const TIER_B_LAST_RANK = 120

/** 显式窄子入口：与 `docs/README.md` 维护约定一致。 */
export const NARROW_ENTRIES = [
  'src/catalog/ports.ts',
  'src/providers/fs/index.ts',
  'src/control/client-contract/client-errors.ts',
  'src/control/client-contract/query.ts',
  'src/control/model-entry.ts',
  'src/control/client-contract/http-client.ts',
  'src/control/client-contract/diagnostic-text.ts',
  'src/dsh/client/chunk-contracts.ts',
  'src/dsh/client/chunk-loader.ts',
  'src/dsh/client/slot-contracts.ts',
]

const USAGE = [
  '用法：node scripts/checklist/coverage-matrix.mjs [--out <file>] [--json] [--verbose]',
  '  --out <file>   把覆盖矩阵 Markdown 写入指定文件（生成物默认不入库）',
  '  --json         以 JSON 输出总览与 Tier 前 35 行（不写 Markdown）',
  '  --verbose      打印扫描面统计与尚无现行文档提及的 Tier A 符号',
].join('\n')

/** 排名 → 层级：A = 前 30；B = 31–120；C = 其余。 */
export function tierForRank(rank, { tierASize = TIER_A_SIZE, tierBLastRank = TIER_B_LAST_RANK } = {}) {
  if (rank <= tierASize) return 'A'
  if (rank <= tierBLastRank) return 'B'
  return 'C'
}

function collectFiles(root, dir) {
  const base = join(root, dir)
  return listFiles(base, base)
    .map((file) => toPosix(file))
    .filter((file) => /\.(ts|tsx)$/.test(file) && !file.split('/').includes('.vendor'))
    .map((file) => ({ rel: `${dir}/${file}`, abs: join(base, file) }))
    .sort((a, b) => a.rel.localeCompare(b.rel))
}

/** 扫描 `src/` 导出与引用计数，并对照现行文档生成覆盖矩阵数据。 */
export function collectCoverageMatrix(root = ROOT) {
  const srcFilesAbs = collectFiles(root, 'src')
  const testFilesAbs = collectFiles(root, 'test')
  const docFiles = collectCurrentDocs(root)
  const docTexts = new Map(docFiles.map((file) => [file, readFileSync(join(root, file), 'utf8')]));

  const empty = () => ({
    totals: {
      exported: 0,
      srcFiles: srcFilesAbs.length,
      testFiles: testFilesAbs.length,
      docFiles: docFiles.length,
      covered: 0,
      topics: 0,
      mentions: 0,
      uncovered: 0,
    },
    tiers: { A: 0, B: 0, C: 0 },
    rows: [],
    docFiles,
  })
  if (srcFilesAbs.length === 0 && testFilesAbs.length === 0) return empty()

  const allFiles = [...srcFilesAbs.map((file) => file.abs), ...testFilesAbs.map((file) => file.abs)]
  const program = ts.createProgram(allFiles, {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    noEmit: true,
    skipLibCheck: true,
    noLib: true,
    types: [],
  })
  const checker = program.getTypeChecker()

  const sourceFiles = new Map()
  for (const { abs, rel } of [...srcFilesAbs, ...testFilesAbs]) {
    const sf = program.getSourceFile(abs)
    if (sf) sourceFiles.set(rel, sf)
  }

  const relOfAbs = (abs) => repoRelative(root, abs)

  /** 把 alias 链解析到目标符号。 */
  function targetSymbol(symbol) {
    let current = symbol
    const seen = new Set()
    while (current && (current.flags & ts.SymbolFlags.Alias) && !seen.has(current)) {
      seen.add(current)
      try {
        const next = checker.getAliasedSymbol(current)
        if (!next || next.flags === ts.SymbolFlags.None) break
        current = next
      } catch {
        break
      }
    }
    return current
  }

  const srcSet = new Set(srcFilesAbs.map((file) => file.rel))

  const exported = new Map()

  for (const { rel, abs } of srcFilesAbs) {
    if (rel.endsWith('.d.ts')) continue
    const sf = program.getSourceFile(abs)
    if (!sf) continue
    const moduleSymbol = checker.getSymbolAtLocation(sf)
    if (!moduleSymbol) continue
    let exports
    try {
      exports = checker.getExportsOfModule(moduleSymbol)
    } catch {
      continue
    }
    for (const raw of exports) {
      const sym = targetSymbol(raw)
      if (!sym) continue
      const decls = (sym.declarations ?? []).filter((decl) => {
        const file = relOfAbs(decl.getSourceFile().fileName)
        return srcSet.has(file) && !file.endsWith('.d.ts')
      })
      if (decls.length === 0) continue
      const declFile = relOfAbs(decls[0].getSourceFile().fileName)
      if (!exported.has(sym)) {
        let kind = 'other'
        const decl = decls[0]
        if (ts.isFunctionDeclaration(decl)) kind = 'function'
        else if (ts.isClassDeclaration(decl)) kind = 'class'
        else if (ts.isInterfaceDeclaration(decl)) kind = 'interface'
        else if (ts.isTypeAliasDeclaration(decl)) kind = 'type'
        else if (ts.isEnumDeclaration(decl)) kind = 'enum'
        else if (ts.isVariableDeclaration(decl)) kind = 'const'
        else if (ts.isModuleDeclaration(decl)) kind = 'namespace'
        else if (ts.isMethodSignature(decl) || ts.isPropertySignature(decl)) kind = 'member'
        exported.set(sym, {
          name: sym.getName(),
          file: declFile,
          kind,
          exportsFrom: new Set(),
        })
      }
      exported.get(sym).exportsFrom.add(rel)
    }
  }

  const publicEntries = new Set()
  for (const file of srcSet) {
    const isDomainEntry = /^src\/[^/]+\/index\.ts$/.test(file) || file === 'src/dsh/host/index.ts' || file === 'src/dsh/client/index.ts'
    if (isDomainEntry || file === 'src/index.ts' || NARROW_ENTRIES.includes(file)) publicEntries.add(file)
  }
  const publicEntryKind = (file) => {
    if (file === 'src/index.ts') return 'bundle 兼容入口'
    if (file === 'src/dsh/host/index.ts' || file === 'src/dsh/client/index.ts') return '域公共入口'
    if (file.endsWith('/index.ts')) return '域公共入口'
    return '窄子入口'
  }

  const domainOf = (file) => {
    const match = /^src\/([^/]+)\//.exec(file)
    if (match) return match[1]
    if (file === 'src/index.ts') return 'bundle'
    return 'other'
  }

  function isDeclarationName(id) {
    const parent = id.parent
    if (!parent) return false
    if (
      ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isInterfaceDeclaration(parent)
      || ts.isTypeAliasDeclaration(parent) || ts.isEnumDeclaration(parent) || ts.isModuleDeclaration(parent)
      || ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)
      || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) || ts.isMethodDeclaration(parent)
      || ts.isMethodSignature(parent) || ts.isEnumMember(parent) || ts.isTypeParameterDeclaration(parent)
      || ts.isImportClause(parent) || ts.isNamespaceImport(parent) || ts.isImportSpecifier(parent)
      || ts.isExportSpecifier(parent) || ts.isNamespaceExport(parent)
    ) {
      if (parent.name === id) {
        // import / export specifier 的名字在本文件算一次引用，不是此处写下的声明。
        if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false
        return true
      }
    }
    return false
  }

  const refs = new Map()
  for (const sym of exported.keys()) refs.set(sym, { src: new Set(), test: new Set() })

  function addRef(sym, file) {
    const entry = refs.get(sym)
    const info = exported.get(sym)
    if (!entry || !info) return
    if (file === info.file) return
    if (file.startsWith('src/')) entry.src.add(file)
    else if (file.startsWith('test/')) entry.test.add(file)
  }

  for (const [file, sf] of sourceFiles) {
    if (file.endsWith('.d.ts')) continue
    const visit = (node) => {
      if (ts.isIdentifier(node) && !isDeclarationName(node)) {
        let sym = checker.getSymbolAtLocation(node)
        if (sym) {
          sym = targetSymbol(sym)
          if (sym && exported.has(sym)) addRef(sym, file)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  function docsFor(name) {
    const escaped = escapeRegExp(name)
    const re = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`)
    const hits = []
    for (const [file, text] of docTexts) {
      if (re.test(text)) hits.push(file)
    }
    return hits
  }

  const rows = []
  for (const [sym, info] of exported) {
    const ref = refs.get(sym)
    const srcRefs = ref.src.size
    const testRefs = ref.test.size
    const publicFiles = [...info.exportsFrom].filter((file) => publicEntries.has(file)).sort()
    const publicVia = publicFiles
      .map((file) => `${file}（${publicEntryKind(file)}）`)
      .join('；')
    rows.push({
      name: info.name,
      kind: info.kind,
      domain: domainOf(info.file),
      file: info.file,
      srcRefs,
      testRefs,
      total: srcRefs + testRefs,
      tier: 'C',
      rank: 0,
      publicFiles,
      publicVia,
      docs: docsFor(info.name),
      topic: null,
      entry: null,
    })
  }
  rows.sort((a, b) => b.total - a.total || b.srcRefs - a.srcRefs || a.name.localeCompare(b.name) || a.file.localeCompare(b.file))

  // 按条目身份/所属域消歧义绑定（不按裸名首命中）。
  const entries = parseReferenceEntries(root)
  const binding = bindReferenceEntries(rows, entries)
  for (const row of rows) {
    const bound = binding.byRow.get(row) ?? []
    if (bound.length > 0) {
      row.topic = bound[0].page
      row.entry = `${bound[0].page}#${bound[0].anchor}`
    }
  }

  const tiers = { A: 0, B: 0, C: 0 }
  rows.forEach((row, index) => {
    row.rank = index + 1
    row.tier = tierForRank(row.rank)
    tiers[row.tier] += 1
  })

  const covered = rows.filter((row) => row.topic !== null || row.docs.length > 0).length
  const topics = rows.filter((row) => row.topic !== null).length

  return {
    totals: {
      exported: rows.length,
      srcFiles: srcFilesAbs.length,
      testFiles: testFilesAbs.length,
      docFiles: docFiles.length,
      covered,
      topics,
      mentions: covered - topics,
      uncovered: rows.length - covered,
    },
    tiers,
    rows,
    docFiles,
  }
}

const escapeCell = (value) => String(value).replace(/\|/g, '\\|')

/** 把覆盖矩阵数据渲染成 Markdown（无绝对路径、可直接外发）。 */
export function renderCoverageMatrix(result) {
  const { totals, tiers, rows } = result
  const tierRange = (tier) => {
    const values = rows.filter((row) => row.tier === tier).map((row) => row.total)
    if (values.length === 0) return '无'
    const min = Math.min(...values)
    const max = Math.max(...values)
    return min === max ? `${max} 个文件` : `${min}–${max} 个文件`
  }
  const tierBCount = Math.min(tiers.B, Math.max(0, TIER_B_LAST_RANK - TIER_A_SIZE))
  const lines = []
  lines.push('# Core API reference 覆盖清单')
  lines.push('')
  lines.push('> 只读报告生成物：不进入守卫退出码，默认不入库；重跑命令见文末「生成脚本」。')
  lines.push('')
  lines.push('## 统计口径')
  lines.push('')
  lines.push(`- **扫描面**：\`src/\` 下全部 \`.ts\` / \`.tsx\`（${totals.srcFiles} 个文件）的导出符号，用 TypeScript checker 的模块导出表逐文件解析；\`export *\` 与 \`export { … } from\` 重导出回溯到真正声明文件，同一符号只记一条（不重复计入 re-export 入口）。`)
  lines.push(`- **引用文件数**：在 \`src/\`（${totals.srcFiles} 个文件）与 \`test/\`（${totals.testFiles} 个文件）的 \`.ts\` / \`.tsx\` 中，以标识符解析到该符号的去重文件数（import / re-export / 类型引用 / 值引用 / JSX 组件引用都算；**不含声明符号本身的声明文件**）。按「总引用文件数 = src 其他文件数 + test 文件数」降序；同分按 src 数降序、再按名称与源文件排序。使用 TS checker 解析符号身份，避免同名符号与局部变量串计。`)
  lines.push(`- **分层规则**：**Tier A** = 总引用文件数排名前 ${TIER_A_SIZE}（当前 ${tierRange('A')}）；**Tier B** = 排名 ${TIER_A_SIZE + 1}–${TIER_B_LAST_RANK} 的中频符号（共 ${tierBCount} 个，当前 ${tierRange('B')}）；**Tier C** = 排名 ${TIER_B_LAST_RANK + 1} 以后（当前 ${tierRange('C')}，含大量域内/内部导出）。同分按 src 引用数降序、再按名称与源文件稳定排序。`)
  lines.push('- **所属域**：按声明文件在 `src/<domain>/` 的顶层目录归属；`src/index.ts` 记为 `bundle`。')
  lines.push(`- **公共出口**：符号出现在 \`src/<domain>/index.ts\`（域公共入口）、\`src/index.ts\`（bundle 兼容入口）或登记的窄子入口（${NARROW_ENTRIES.map((file) => `\`${file}\``).join('、')}）时列出；否则为域内/内部导出。`)
  lines.push('- **现行文档覆盖**：扫描现行规范文档（根入口、`docs/README.md`、能力域 README、`docs/reference/`、`docs/agents/`、`docs/adr/`、`docs/learn/`、`docs/guides/`、`src/<domain>/AGENTS.md`；不含 `docs/research/` 与 `docs/archive/` 冻结快照）中的精确标识符提及；**专题** = 在 `docs/reference/` 中以该符号为条目小节的标题（h2–h4，按域消歧义绑定到导出）；**提及** = 在现行文档正文出现符号名但无专属条目；**无** = 未出现。')
  lines.push('')
  lines.push('## 总览')
  lines.push('')
  lines.push(`- 导出符号总数：**${totals.exported}**`)
  lines.push(`- Tier A（前 ${TIER_A_SIZE}）：**${tiers.A}**；Tier B（${TIER_A_SIZE + 1}–${TIER_B_LAST_RANK}）：**${tiers.B}**；Tier C：**${tiers.C}**`)
  lines.push(`- 现行文档有专题或提及的符号：**${totals.covered}** / ${totals.exported}（专题 ${totals.topics} · 仅提及 ${totals.mentions}）`)
  lines.push(`- 扫描的现行文档文件数：**${totals.docFiles}**`)
  lines.push('')
  lines.push('## 分层清单')
  lines.push('')
  lines.push('| 排名 | 层级 | 符号 | 种类 | 域 | 源文件 | 引用文件数（总 / src / test） | 公共出口 | 现行文档覆盖 | 提及文档数 |')
  lines.push('| ---: | :---: | --- | --- | --- | --- | ---: | --- | --- | ---: |')
  for (const row of rows) {
    const coverage = row.topic ? `专题（${row.topic}）` : row.docs.length > 0 ? '提及' : '无'
    lines.push(`| ${row.rank} | ${row.tier} | \`${escapeCell(row.name)}\` | ${row.kind} | ${row.domain} | \`${row.file}\` | ${row.total} / ${row.srcRefs} / ${row.testRefs} | ${row.publicVia ? escapeCell(row.publicVia) : '—（域内/内部）'} | ${escapeCell(coverage)} | ${row.docs.length} |`)
  }
  lines.push('')
  lines.push('## 逐层小节')
  for (const tier of ['A', 'B', 'C']) {
    const list = rows.filter((row) => row.tier === tier)
    lines.push('')
    lines.push(`### Tier ${tier}（${list.length} 个）`)
    lines.push('')
    if (tier === 'C') {
      const byDomain = new Map()
      for (const row of list) {
        if (!byDomain.has(row.domain)) byDomain.set(row.domain, [])
        byDomain.get(row.domain).push(row)
      }
      for (const [domain, items] of [...byDomain.entries()].sort()) {
        lines.push(`- **${domain}**（${items.length}）：${items.map((row) => `\`${row.name}\`（${row.total}）`).join('、')}`)
      }
    } else {
      lines.push('| 排名 | 符号 | 域 | 源文件 | 总引用 | src | test | 提及文档（路径） |')
      lines.push('| ---: | --- | --- | --- | ---: | ---: | ---: | --- |')
      for (const row of list) {
        lines.push(`| ${row.rank} | \`${escapeCell(row.name)}\` | ${row.domain} | \`${row.file}\` | ${row.total} | ${row.srcRefs} | ${row.testRefs} | ${row.docs.length ? escapeCell(row.docs.join('、')) : '—'} |`)
      }
    }
  }
  lines.push('')
  lines.push('## 生成脚本')
  lines.push('')
  lines.push('只读报表脚本：`node scripts/checklist/coverage-matrix.mjs [--out <file>] [--json] [--verbose]`。`--out` 写出的 Markdown 即本清单；生成物默认不入库。阻断式双向覆盖由 `pnpm run check` 的「文档覆盖」步骤（`scripts/checklist/doc-coverage.mjs`）承担：Tier A/B 公共导出必须各有一个条目，条目必须绑定公共导出或列入显式白名单。')
  lines.push('')
  return lines.join('\n')
}

function summarizeCoverageMatrix(result, { verbose = false } = {}) {
  const { totals, tiers, rows } = result
  const notes = []
  if (rows.length === 0) {
    notes.push(yellow('! 未扫描到 src/ 导出符号（只读报告，不阻断）'))
    return { status: 'warn', detail: '未扫描到导出符号（只读报告，不阻断）', notes }
  }
  notes.push(dim(`覆盖总览：导出符号 ${totals.exported} · Tier A ${tiers.A} / Tier B ${tiers.B} / Tier C ${tiers.C} · 现行文档覆盖 ${totals.covered}/${totals.exported}（专题 ${totals.topics} · 仅提及 ${totals.mentions}）`))
  notes.push(dim('生成完整矩阵：node scripts/checklist/coverage-matrix.mjs --out <path>（只读报告，不阻断）'))
  if (verbose) {
    notes.push(dim(`扫描文件：src ${totals.srcFiles} · test ${totals.testFiles} · 现行文档 ${totals.docFiles}`))
    const uncovered = rows.filter((row) => row.tier === 'A' && row.topic === null && row.docs.length === 0).map((row) => row.name)
    if (uncovered.length > 0) notes.push(yellow(`! 尚无现行文档提及的 Tier A 符号：${uncovered.join('、')}`))
  }
  return {
    status: 'ok',
    detail: `${totals.exported} 个导出符号 · Tier A ${tiers.A} / B ${tiers.B} / C ${tiers.C} · 覆盖 ${totals.covered}/${totals.exported}（只读不阻断）`,
    notes,
  }
}

/** 检查步骤：只读报表、不阻断；`problems` 恒为空。 */
export function runCoverageMatrix({ root = ROOT, verbose = false } = {}) {
  const result = collectCoverageMatrix(root)
  const summary = summarizeCoverageMatrix(result, { verbose })
  return {
    kind: 'coverage-matrix',
    status: summary.status,
    detail: summary.detail,
    problems: [],
    notes: summary.notes,
    errors: [],
  }
}

function parseArgs(argv) {
  const options = { out: null, json: false, verbose: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--out') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error('--out 需要一个文件路径')
      options.out = value
      index += 1
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length)
      if (options.out === '') throw new Error('--out 需要一个文件路径')
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return options
}

function main(argv = process.argv.slice(2)) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(`coverage-matrix: ${error.message}`)
    console.error(USAGE)
    return 1
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }
  const result = collectCoverageMatrix(ROOT)
  if (options.out !== null) {
    const target = resolve(process.cwd(), options.out)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, renderCoverageMatrix(result))
    console.log(`coverage-matrix: 已写入 ${toPosix(options.out)}（${result.totals.exported} 个导出符号 · Tier A ${result.tiers.A} / B ${result.tiers.B} / C ${result.tiers.C}）`)
  }
  if (options.json) {
    console.log(JSON.stringify({
      totals: result.totals,
      tiers: result.tiers,
      top: result.rows.slice(0, 35).map((row) => ({
        rank: row.rank,
        tier: row.tier,
        name: row.name,
        kind: row.kind,
        domain: row.domain,
        file: row.file,
        srcRefs: row.srcRefs,
        testRefs: row.testRefs,
        total: row.total,
        publicVia: row.publicVia,
        topic: row.topic,
        docs: row.docs,
      })),
      docFiles: result.docFiles,
    }, null, 2))
    return 0
  }
  if (options.out === null || options.verbose) {
    const summary = summarizeCoverageMatrix(result, { verbose: options.verbose })
    console.log(`覆盖矩阵：${summary.detail}`)
    for (const note of summary.notes) console.log(`  ${note}`)
  }
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main())
