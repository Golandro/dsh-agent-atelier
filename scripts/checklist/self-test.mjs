/**
 * self-test 检查：守卫自身有牙。
 *
 * 用合成坏输入断言其它检查模块的每条判定都能报错；守卫本身失灵时，
 * 后续任何“通过”都不可信。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { analyzeBarePaths, parseAnchors, parseBarePaths, resolveAnchor, runAnchors } from './anchors.mjs'
import { hostRuntimeDeps } from './bundle.mjs'
import { buildBaseline as buildConceptMetricsBaseline, DOMAINS as CONCEPT_DOMAINS, judgeConceptMetrics, parseConceptMap, parseGlossary } from './concept-metrics.mjs'
import { collectCoverageMatrix, renderCoverageMatrix, runCoverageMatrix, tierForRank } from './coverage-matrix.mjs'
import { analyzeDocCoverage, docCoverageGuard, ENTRY_ALLOWLIST } from './doc-coverage.mjs'
import { analyzeDocCrosslinks, collectLearnGuideDocs, docCrosslinksGuard } from './doc-crosslinks.mjs'
import { analyzeDocExamples, docExamplesGuard, extractFencedCodeBlocks } from './doc-examples.mjs'
import { judgePnpmStoreState } from './pnpm-store.mjs'
import { analyzeDocUrls, checkManifestEntry, collectPublishedUrls, docUrlsGuard, DOC_URLS_BASELINE_PATH, resolveRedirectChain, resolveUrlChain, writeDocUrlsBaseline } from './doc-urls.mjs'
import { bindReferenceEntries, parseReferenceEntries } from './reference-entries.mjs'
import { analyzeDocDomains, docDomainsGuard } from './doc-domains.mjs'
import { analyzeDocIndex, docIndexGuard } from './doc-index.mjs'
import { analyzeDocLinks, docLinksGuard } from './doc-links.mjs'
import { analyzeDocSections, docSectionsGuard } from './doc-sections.mjs'
import { analyzeDocSkills, docSkillsGuard } from './doc-skills.mjs'
import { defineDocGuard } from './doc-guard.mjs'
import { collectHeadingAnchors, extractMarkdownLinks, findStatusLine } from './doc-utils.mjs'
import { analyzeUiCopy, DICTIONARY_EXPORT, extractDictionaryKeys, extractKeys, TEXTY_ATTRIBUTES } from './i18n-ast.mjs'
import { analyzeImportMatrix, checkImportMatrix, CHUNK_ENTRIES, CLIENT_ENTRIES, CONTROL_ROOT_ALLOWED_FILES, PUBLIC_ENTRIES, scanImports } from './matrix.mjs'
import { parseSourceFile } from './parse-cache.mjs'
import { findScratchDirs, runScratch } from './scratch.mjs'
// 两条扫描各有自己的棘轮，名字必须分开（#132 §5：数字不能混用）。
import { ALLOWLIST_CEILING as SHAPE_ALLOWLIST_CEILING, hostSourceFiles, judgeShapeProbes, runShapeRule, scanShapeProbes, SHAPE_ALLOWLIST } from './shape-rule.mjs'
import { DEPENDENCY_ALLOWLIST, ALLOWLIST_CEILING, collectHostDependencies, missingDependencies, vendorShape } from './pin-guard.mjs'
import { selectSteps, skippedNotes } from './steps.mjs'
import { buildBaseline, collectUiCopy, DICTIONARY_PATH, judgeUiCopy, readContractKeys, readDictionaryKeys } from './ui-copy.mjs'
import { red } from './ui.mjs'

function selfTest() {
  const failures = []
  let total = 0
  const check = (name, condition) => {
    total += 1
    if (!condition) failures.push(name)
  }
  const tmp = mkdtempSync(join(tmpdir(), 'check-selftest-'))
  try {
    mkdirSync(join(tmp, 'src'))
    writeFileSync(join(tmp, 'src', 'index.ts'), 'export const a = 1\n')

    // AST：type-only / runtime / 副作用 / 动态 import 的判定。
    const scan = (text) => scanImports('memory.ts', text)
    check('AST：import type 判 type-only', scan('import type { A } from \'./a.ts\'\n')[0]?.runtime === false)
    check('AST：全 type 修饰符判 type-only', scan('import { type A, type B } from \'./a.ts\'\n')[0]?.runtime === false)
    check('AST：值 import 判 runtime', scan('import { A } from \'./a.ts\'\n')[0]?.runtime === true)
    check('AST：default 值 import 判 runtime', scan('import A, { type B } from \'./a.ts\'\n')[0]?.runtime === true)
    check('AST：副作用 import 判 runtime', scan('import \'./a.ts\'\n')[0]?.runtime === true)
    check('AST：动态 import 判 runtime', scan('async function f() { return import(\'./a.ts\') }\n')[0]?.runtime === true)
    check('AST：export type 判 type-only', scan('export type { A } from \'./a.ts\'\n')[0]?.runtime === false)
    check('AST：export { type A } 判 type-only', scan('export { type A } from \'./a.ts\'\n')[0]?.runtime === false)
    check('AST：多行 import 行号取语句头', scan('import {\n  A,\n} from \'./a.ts\'\n')[0]?.line === 1)
    // 类型查询 import('…')（ImportTypeNode）：编译期擦除，但依赖方向必须入扫描面（#97）。
    check('AST：类型查询 import(…) 也入扫描面', scan('type L = import(\'./a.ts\').A\n')[0]?.source === './a.ts')
    check('AST：类型查询判 type-only', scan('type L = import(\'./a.ts\').A\n')[0]?.runtime === false)
    check('AST：typeof import(…) 也入扫描面', scan('type L = typeof import(\'./a.ts\')\n')[0]?.source === './a.ts')
    check('AST：类型查询行号取类型节点头', scan('\n\ntype L = import(\'./a.ts\').A\n')[0]?.line === 3)
    check('AST：非字面量类型查询不误报', scan('type L = import(someName).A\n').length === 0)

    mkdirSync(join(tmp, '.probe'))
    check('findScratchDirs 能发现 .probe', findScratchDirs(tmp).includes('.probe/'))
    // 票 #112：scratch 是可选步骤。默认不入选（.probe 残留不让守卫变红），
    // 显式 --scratch 才入选并报残留；提示句只在跳过时出现，且不进 problems。
    // 判定不写死常量：默认模式断言「scratch 不在步骤表里」，即便将来 steps.mjs
    // 换了口径，这里也会跟着报错而不是空转。
    const labelsOf = (args) => selectSteps(args).map((step) => step.label)
    check('scratch 默认不入选步骤表', !labelsOf(new Set()).includes('scratch'))
    check('scratch 在 --scratch 时入选步骤表', labelsOf(new Set(['--scratch'])).includes('scratch'))
    check('--scratch 可与 --hook / --verbose 共存', labelsOf(new Set(['--hook', '--verbose', '--scratch'])).includes('scratch'))
    check('有 .probe 时默认模式不跑 scratch（尽管跑了会报）', !labelsOf(new Set()).includes('scratch') && runScratch({ root: tmp }).problems.length > 0)
    check('有 .probe 时 --scratch 模式报残留', labelsOf(new Set(['--scratch'])).includes('scratch') && runScratch({ root: tmp }).problems.length > 0)
    check('跳过提示明说没跑，启用时不出现', skippedNotes(new Set()).length === 1 && skippedNotes(new Set())[0].includes('未启用') && skippedNotes(new Set(['--scratch'])).length === 0)
    // pin 守卫只做宿主依赖 catalog 判定，不比较 pin 版本与声明版本。
    check('pin 守卫：没有 gitlink 时形态是 no-gitlink', vendorShape(tmp).kind === 'no-gitlink')
    check('pin 守卫：依赖对从 ctx.get 提取，并跟随 as 别名', (() => {
      const source = [
        "const candidate: unknown = ctx.get('agentDefaultModel')",
        'const service = candidate as Partial<HostDefaultModel>',
        "if (typeof service.currentSelection !== 'function') return undefined",
      ].join('\n')
      const pairs = collectHostDependencies({ 'probe.ts': source })
      return pairs.length === 1 && pairs[0] === 'agentDefaultModel.currentSelection'
    })())
    check('pin 守卫：ctx.inject 的整服务依赖也被提取', collectHostDependencies({ 'probe.ts': "ctx.inject(['tools', 'subagents'], () => {})" }).length === 2)
    check('pin 守卫：catalog 里没有的方法算缺失', missingDependencies(['tools.nope'], new Map([['tools', new Set(['get'])]]))[0] === 'tools.nope')
    check('pin 守卫：catalog 里有的方法不算缺失', missingDependencies(['tools.get'], new Map([['tools', new Set(['get'])]])).length === 0)
    check('pin 守卫：允许名单里的条目被跳过', missingDependencies(['loader.entries'], new Map()).length === 0)
    check('pin 守卫：允许名单每条都有非空理由', [...DEPENDENCY_ALLOWLIST.values()].every((reason) => typeof reason === 'string' && reason.length > 0))
    check('pin 守卫：允许名单不超过棘轮上限', DEPENDENCY_ALLOWLIST.size <= ALLOWLIST_CEILING)
    // 形状规则守卫（#132 §5 / 票 #134）：每条判定都要有牙。正反两向都测——只测一半的守卫，
    // 会在真正该报的时候沉默，而沉默比误报贵得多（与上面 pin 守卫同一套理由）。
    // 判据是纯语法形状：合成源码，不碰宿主 API。
    const shape = (text) => scanShapeProbes('src/dsh/host/probe.ts', text)
    const shapeJudge = (text, allowlist = new Map(), options) => judgeShapeProbes(shape(text), allowlist, options)
    const BARE = "function f(ctx) {\n  const service = ctx.get('x')\n  if (typeof service.run !== 'function') return undefined\n  return service.run()\n}\n"
    check('形状规则：探测点无 throw 且不在名单必须报', (() => {
      const verdict = shapeJudge(BARE)
      return verdict.problems.length === 1 && verdict.problems[0].text.includes('probe.ts:3') && verdict.problems[0].text.includes('f.run')
    })())
    check('形状规则：探测失败即抛错不报（正对照）', shapeJudge("function f(ctx) {\n  const service = ctx.get('x')\n  if (typeof service.run !== 'function') throw new Error('missing')\n  return service.run()\n}\n").problems.length === 0)
    check('形状规则：=== 极性把 throw 放在 else 也合规', shapeJudge("function f(ctx) {\n  const service = ctx.get('x')\n  if (typeof service.run === 'function') { return service.run() } else { throw new Error('missing') }\n}\n").problems.length === 0)
    check('形状规则：!= / == 与字符串在左侧同样识别', (() => {
      const ne = shapeJudge("if (typeof s.run != 'function') throw new Error('x')\n")
      const left = shapeJudge("if ('function' !== typeof s.run) throw new Error('x')\n")
      return ne.problems.length === 0 && left.problems.length === 0
    })())
    // 三元分支里写不出 `throw` 语句（只能是 IIFE，而 IIFE 里的 throw 按「不在执行路径上」排除），
    // 所以三元形状一律算不合规：它只能返回降级值，正是本条要抓的那类静默退化。
    check('形状规则：三元条件没有 throw 语句，一律报（`return undefined` 同判据）', (() => {
      const ternary = shapeJudge("const v = typeof s.run !== 'function' ? undefined : s.run()\n")
      const statement = shapeJudge('if (typeof s.run !== \'function\') { return undefined }\n')
      return ternary.problems.length === 1 && statement.problems.length === 1
    })())
    check('形状规则：throw 嵌在箭头函数里不算（不在分支执行路径上）', shapeJudge("if (typeof s.run !== 'function') { const later = () => { throw new Error('x') }; void later }\n").problems.length === 1)
    check('形状规则：下标表达式探测点按 [method] 记名', (() => {
      const probes = shape("function f(ctx, method) {\n  if (typeof s[method] !== 'function') return undefined\n}\n")
      return probes.length === 1 && probes[0].member === '[method]'
    })())
    check('形状规则：名单命中同函数同成员时放行', (() => {
      const allowlist = new Map([['src/dsh/host/probe.ts#f', { members: ['run'], service: null, reason: '合成用例：读不到就不给这一行，由调用方决定' }]])
      return shapeJudge(BARE, allowlist).problems.length === 0
    })())
    check('形状规则：名单只豁免点名的成员，同函数里别的探测照报', (() => {
      const allowlist = new Map([['src/dsh/host/probe.ts#f', { members: ['other'], service: null, reason: '合成用例：只覆盖 other' }]])
      const verdict = shapeJudge(BARE, allowlist)
      return verdict.problems.some((problem) => problem.text.includes('f.run')) && verdict.problems.some((problem) => problem.text.includes('other'))
    })())
    check('形状规则：名单条目对不上任何探测点要报（探测点被删/改名）', (() => {
      const allowlist = new Map([['src/dsh/host/probe.ts#gone', { members: ['run'], service: null, reason: '合成用例：已删除的函数' }]])
      return shapeJudge(BARE, allowlist).problems.some((problem) => problem.text.includes('对不上任何探测点'))
    })())
    check('形状规则：名单条目没写理由要报', (() => {
      const allowlist = new Map([['src/dsh/host/probe.ts#f', { members: ['run'], service: null, reason: '   ' }]])
      return shapeJudge(BARE, allowlist).problems.some((problem) => problem.text.includes('没有理由'))
    })())
    check('形状规则：名单条目没列 members 要报（否则整函数被豁免）', (() => {
      const allowlist = new Map([['src/dsh/host/probe.ts#f', { service: null, reason: '合成用例：漏了 members' }]])
      return shapeJudge(BARE, allowlist).problems.some((problem) => problem.text.includes('没列 members'))
    })())
    check('形状规则：名单超棘轮上限要报', shapeJudge(BARE, new Map([['src/dsh/host/probe.ts#f', { members: ['run'], service: null, reason: 'x' }]]), { ceiling: 0 }).problems.some((problem) => problem.text.includes('超过棘轮上限')))
    check('形状规则：发现面空转要报（扫不到探测点不能当 0 违规）', judgeShapeProbes([], new Map()).problems.some((problem) => problem.text.includes('发现面空转')))
    check('形状规则：允许名单每条都有非空理由且点名了成员', [...SHAPE_ALLOWLIST.values()].every((entry) => typeof entry.reason === 'string' && entry.reason.trim() !== '' && Array.isArray(entry.members) && entry.members.length > 0))
    check('形状规则：允许名单不超过棘轮上限', SHAPE_ALLOWLIST.size <= SHAPE_ALLOWLIST_CEILING)
    check('形状规则：端到端（临时树）坏探测点报、合规探测点不报', (() => {
      const stmp = mkdtempSync(join(tmpdir(), 'check-shape-'))
      try {
        mkdirSync(join(stmp, 'src/dsh/host'), { recursive: true })
        const file = join(stmp, 'src/dsh/host/probe.ts')
        const body = (line) => `export function f(ctx: { get(name: string): unknown }): unknown {\n  const service = ctx.get('x') as { run?: unknown }\n  ${line}\n  return (service as { run(): unknown }).run()\n}\n`
        writeFileSync(file, body("if (typeof service.run !== 'function') return undefined"))
        const bad = runShapeRule({ root: stmp, allowlist: new Map() })
        writeFileSync(file, body("if (typeof service.run !== 'function') throw new Error('missing x.run')"))
        const good = runShapeRule({ root: stmp, allowlist: new Map() })
        return bad.status === 'fail' && bad.problems.some((problem) => problem.text.includes('probe.ts:3')) && good.status === 'ok' && good.problems.length === 0
      } finally {
        rmSync(stmp, { recursive: true, force: true })
      }
    })())
    check('形状规则：真实源码上零问题（名单与探测点逐条对得上）', (() => {
      const probes = Object.entries(hostSourceFiles()).flatMap(([file, text]) => scanShapeProbes(file, text))
      return probes.length >= 12 && judgeShapeProbes(probes).problems.length === 0
    })())
    check('hostRuntimeDeps 能发现宿主运行时依赖', hostRuntimeDeps({ dependencies: { 'js-yaml': '1', '@deepseek-ai/cordis': '2' } }).length === 1 && hostRuntimeDeps({ dependencies: { 'js-yaml': '1', zod: '2' } }).length === 0)
    check('parseAnchors 抽得到范围锚点', parseAnchors('`a/b.ts:10-20`')[0]?.line === 20)
    check('resolveAnchor 对不存在路径报 missing', resolveAnchor({ path: 'nope/not-here.ts', line: 1 }, { root: tmp, dshSource: tmp }).status === 'missing')
    check('resolveAnchor 对超范围行号报 out-of-range', resolveAnchor({ path: 'src/index.ts', line: 999 }, { root: tmp, dshSource: tmp }).status === 'out-of-range')
    check('resolveAnchor 对唯一命中报 ok', resolveAnchor({ path: 'src/index.ts', line: 1 }, { root: tmp, dshSource: tmp }).status === 'ok')
    mkdirSync(join(tmp, 'packages', 'a'), { recursive: true })
    mkdirSync(join(tmp, 'packages', 'b'), { recursive: true })
    writeFileSync(join(tmp, 'packages', 'a', 'x.ts'), '\n\n')
    writeFileSync(join(tmp, 'packages', 'b', 'x.ts'), '\n\n')
    check('resolveAnchor 对同名多命中报 ambiguous', resolveAnchor({ path: 'x.ts', line: 1 }, { root: tmp, dshSource: tmp }).status === 'ambiguous')

    // 冻结快照（docs/research、docs/archive）不随代码更新，不参与锚点与裸路径扫描；
    // 现行文档里的越界锚点仍必须报错。
    const atmp = mkdtempSync(join(tmpdir(), 'check-anchors-'))
    try {
      mkdirSync(join(atmp, 'src'), { recursive: true })
      writeFileSync(join(atmp, 'src', 'index.ts'), 'export const a = 1\n')
      mkdirSync(join(atmp, 'docs', 'research'), { recursive: true })
      writeFileSync(join(atmp, 'docs', 'research', 'frozen.md'), '见 `src/index.ts:999` 与 `src/gone.ts`\n')
      const researchOnly = runAnchors({ root: atmp, dshSource: atmp })
      check('anchors：冻结快照 docs/research 不参与锚点与裸路径扫描', researchOnly.status === 'ok')
      check('anchors：冻结快照不计入扫描文件数', researchOnly.detail.includes('扫描 0 个 markdown 文件') && analyzeBarePaths(atmp).files === 0)
      mkdirSync(join(atmp, 'docs', 'archive'), { recursive: true })
      writeFileSync(join(atmp, 'docs', 'archive', 'frozen.md'), '见 `src/index.ts:999` 与 `src/gone.ts`\n')
      check('anchors：冻结快照 docs/archive 不参与锚点与裸路径扫描', runAnchors({ root: atmp, dshSource: atmp }).status === 'ok')
      writeFileSync(join(atmp, 'docs', 'current.md'), '见 `src/index.ts:999`\n')
      const withCurrent = runAnchors({ root: atmp, dshSource: atmp })
      check('anchors：现行文档越界锚点仍报失败', withCurrent.status === 'fail')
      check('anchors：扫描文件数只统计现行文档', withCurrent.detail.includes('扫描 1 个 markdown 文件') && analyzeBarePaths(atmp).files === 1)
    } finally {
      rmSync(atmp, { recursive: true, force: true })
    }

    // scratch 默认不扫（仅入 VCS 文件）；非空时给警告；--scratch 才纳入增量扫描。
    const scrtmp = mkdtempSync(join(tmpdir(), 'check-anchors-scratch-'))
    try {
      mkdirSync(join(scrtmp, 'src'), { recursive: true })
      mkdirSync(join(scrtmp, '.scratch'), { recursive: true })
      writeFileSync(join(scrtmp, 'src', 'index.ts'), 'export const a = 1\n')
      writeFileSync(join(scrtmp, '.scratch', 'note.md'), '见 `src/index.ts:999` 与 `src/gone.ts`\n')
      const defaultScratch = runAnchors({ root: scrtmp, dshSource: scrtmp })
      check('anchors：默认不扫描 .scratch，非空时仅给警告', defaultScratch.status === 'warn' && defaultScratch.problems.length === 0 && defaultScratch.detail.includes('.scratch 非空'))
      check('anchors：默认模式冻结快照外只计 docs 文件数（.scratch 不计）', analyzeBarePaths(scrtmp).files === 0)
      const withScratch = runAnchors({ root: scrtmp, dshSource: scrtmp, scratch: true })
      check('anchors：--scratch 时扫描 .scratch 并报漂移', withScratch.status === 'fail' && withScratch.problems.some((problem) => problem.text.includes('.scratch/note.md')))
      check('anchors：--scratch 时裸路径计数包含 .scratch', analyzeBarePaths(scrtmp, { scratch: true }).files === 1)
    } finally {
      rmSync(scrtmp, { recursive: true, force: true })
    }

    // 裸路径守卫（ticket 17）：存在的放行、缺失的报错，围栏与带行号写法不误报。
    const btmp = mkdtempSync(join(tmpdir(), 'check-bare-'))
    try {
      mkdirSync(join(btmp, 'src'), { recursive: true })
      mkdirSync(join(btmp, 'docs'), { recursive: true })
      writeFileSync(join(btmp, 'src', 'index.ts'), 'export const a = 1\n')
      const doc = (text) => writeFileSync(join(btmp, 'docs', 'note.md'), text)
      doc('见 `src/index.ts`、`src/...`（省略写法）与 `src/index.ts:3`（带行号，归锚点项）\n')
      check('裸路径：存在的令牌与省略/带行号写法都放行', analyzeBarePaths(btmp).problems.length === 0)
      check('裸路径：抽得到裸令牌且跳过带行号令牌', parseBarePaths('`src/a/b.ts` `src/a/b.ts:7`\n').length === 1)
      doc('```\n`src/gone/away.ts`\n```\n')
      check('裸路径：围栏代码块里的令牌不扫', analyzeBarePaths(btmp).problems.length === 0)
      doc('见 `src/gone/away.ts`\n')
      check('裸路径：缺失的令牌必须报错', analyzeBarePaths(btmp).problems.some((p) => p.includes('src/gone/away.ts')))
      writeFileSync(join(btmp, 'README.md'), '见 `src/gone/away.ts`\n')
      check('裸路径：README.md 也在扫描面内', analyzeBarePaths(btmp).problems.filter((p) => p.includes('README.md')).length === 1)
    } finally {
      rmSync(btmp, { recursive: true, force: true })
    }

    // import 矩阵：干净的领域包树零违规；各种合成越界都必须报错（ticket 16 / 包抽象 1）。
    const mtmp = mkdtempSync(join(tmpdir(), 'check-matrix-'))
    try {
      const put = (file, content) => {
        mkdirSync(dirname(join(mtmp, file)), { recursive: true })
        writeFileSync(join(mtmp, file), content)
      }
      put('src/contract/types.ts', 'export interface A { a: string }\n')
      put('src/contract/index.ts', 'export * from \'./types.ts\'\n')
      put('src/yaml/scalar.ts', 'export const y = 1\n')
      put('src/yaml/index.ts', 'export * from \'./scalar.ts\'\n')
      put('src/catalog/ports.ts', 'export interface P { p: string }\n')
      put('src/catalog/inner.ts', 'import type { A } from \'../contract/index.ts\'\nimport { join } from \'node:path\'\nexport function f(): string { return join(\'a\', \'b\') }\n')
      put('src/catalog/index.ts', 'export * from \'./ports.ts\'\nexport * from \'./inner.ts\'\n')
      // #254：catalog 私有摘要 helper 是唯一允许引用 @napi-rs/blake-hash 的位置。
      put('src/catalog/digest.ts', 'import { blake3 } from \'@napi-rs/blake-hash\'\nexport const digest = blake3\n')
      put('src/resolve/engine.ts', 'import type { A } from \'../contract/index.ts\'\nexport function g(a: A): string { return a.a }\n')
      put('src/resolve/index.ts', 'export * from \'./engine.ts\'\n')
      put('src/providers/registry.ts', 'export function create(): number { return 1 }\n')
      put('src/providers/index.ts', 'export * from \'./registry.ts\'\n')
      put('src/providers/fs/node.ts', 'import { readFile } from \'node:fs/promises\'\nimport type { P } from \'../../catalog/ports.ts\'\nexport function r(): Promise<unknown> { return readFile(\'x\') }\n')
      put('src/providers/fs/index.ts', 'export * from \'./node.ts\'\n')
      put('src/dsh/host/plugin.ts', 'import type { Context } from \'@deepseek-ai/cordis\'\nimport { r } from \'../../providers/fs/index.ts\'\nexport function apply(ctx: Context): void { void r }\n')
      put('src/dsh/host/index.ts', 'export * from \'./plugin.ts\'\n')
      put('src/index.ts', 'export { A } from \'./contract/index.ts\'\n')
      check('matrix 干净领域包树应零违规', checkImportMatrix(mtmp).length === 0)
      put('src/control/client-contract/client-errors.ts', 'export const e = 1\nexport function errorMessage(): string { return \'e\' }\n')
      put('src/control/index.ts', 'export const e = 1\n')
      put('src/control/client-contract/query.ts', 'export function evaluateAgentQuery(): string { return \'q\' }\nexport function layerRankOf(): number { return 1 }\n')
      put('src/control/client-contract/diagnostic-text.ts', 'export function diagnosticText(): string { return \'d\' }\n')
      put('src/dsh/client/chunk-contracts.ts', 'export interface ChunkProps { readonly p: string }\n')
      put('src/dsh/client/chunk-loader.ts', 'export function load(): Promise<unknown> { return Promise.resolve(1) }\n')
      put('src/dsh/client/slot-contracts.ts', 'export interface AtelierViewsOwner { readonly activeViewId: string }\n')
      put('src/client/index.ts', 'export { Page } from \'./ui-react.ts\'\n')
      put('src/client/ui-react.ts', 'import { e, errorMessage } from \'../control/client-contract/client-errors.ts\'\nimport { evaluateAgentQuery } from \'../control/client-contract/query.ts\'\nimport { load } from \'../dsh/client/chunk-loader.ts\'\nimport type { AtelierViewsOwner } from \'../dsh/client/slot-contracts.ts\'\nimport { createElement } from \'react\'\nexport type Owner = AtelierViewsOwner\nexport function Page(): unknown { return createElement(\'div\', null, e, errorMessage, evaluateAgentQuery, load) }\n')
      put('src/dsh/client/index.ts', 'import { view } from \'../../client/index.ts\'\nimport { createElement } from \'react\'\nexport function apply(): unknown { return createElement(\'div\', null, view) }\n')
      check('matrix client 层允许 react、control 子入口与 dsh/client 窄入口', checkImportMatrix(mtmp).length === 0)
      // 票 110：automatic JSX 运行时合成的 `react/jsx-runtime` 是平台 external，
      // client 与 dsh/client 两层都必须放行（它不出现在源码 AST 里也能被 import）。
      put('src/client/jsx-runtime-probe.ts', 'import { jsx } from \'react/jsx-runtime\'\nexport const element = (type: unknown) => jsx(type as never, {})\n')
      put('src/dsh/client/jsx-runtime-probe.ts', 'import { jsxs } from \'react/jsx-runtime\'\nexport const fragment = (type: unknown) => jsxs(type as never, { children: [] })\n')
      check('matrix client 与 dsh/client 两层都放行 react/jsx-runtime（平台 JSX 运行时）', checkImportMatrix(mtmp).length === 0)
      put('src/client/bad-other-runtime.ts', 'import { jsx } from \'preact/jsx-runtime\'\nexport const element = (type: unknown) => jsx(type as never, {})\n')
      check('matrix client 层仍拒绝别的 jsx 运行时（白名单只放行 react 的）', checkImportMatrix(mtmp).some((p) => p.includes('src/client/bad-other-runtime.ts:1') && p.includes('preact/jsx-runtime')))
      rmSync(join(mtmp, 'src/client/bad-other-runtime.ts'))
      // #151 §8：浏览器翼（client / dsh/client / 三个 chunk）放开 type-only `@deepseek-ai/*`；
      // 运行期只对宿主平台模块 ui-primitives（bare 与 `/client`）开例外，且只在主 bundle 源。
      put('src/client/host-types.ts', 'import type { SlotMap } from \'@deepseek-ai/dsh-client-ui-slots/client\'\nexport type Views = keyof SlotMap\n')
      put('src/dsh/client/host-types.ts', 'export type Ctx = import(\'@deepseek-ai/dsh-client-ui-slots/client\').SlotMap\n')
      put('src/client/primitives.ts', 'import { Button } from \'@deepseek-ai/dsh-client-ui-primitives/client\'\nimport { Checkbox } from \'@deepseek-ai/dsh-client-ui-primitives\'\nexport const controls = [Button, Checkbox]\n')
      check('matrix client 与 dsh/client 放行 type-only 宿主包', checkImportMatrix(mtmp).length === 0)
      check('matrix client 层放行 ui-primitives 运行期（bare 与 /client）', checkImportMatrix(mtmp).length === 0)
      // 三个发布 chunk 收进 client 包；第三方库随包 vendor，node:* 仍禁止。
      put('src/client/chunks/editor/index.ts', 'import type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { layoutDocument } from \'./layout.ts\'\nexport const props: ChunkProps = { p: layoutDocument() }\n')
      put('src/client/chunks/editor/layout.ts', 'import { EditorState } from \'@codemirror/state\'\nexport function layoutDocument(): string { return EditorState.allowMultipleSelections.toString() }\n')
      put('src/client/chunks/list/rows.ts', 'export const rows: string[] = []\n')
      put('src/client/chunks/list/index.tsx', 'import { createElement as h } from \'react\'\nimport { useTable } from \'@tanstack/react-table\'\nimport { evaluateAgentQuery } from \'../../../control/client-contract/query.ts\'\nimport type { ControlSnapshot } from \'../../../control/index.ts\'\nimport type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { rows } from \'./rows.ts\'\nexport const view = (props: ChunkProps) => h(\'div\', null, useTable, evaluateAgentQuery(), rows, props) as unknown as ControlSnapshot\n')
      put('src/client/chunks/registry/pane.tsx', 'export const pane = 1\n')
      put('src/client/chunks/registry/index.tsx', 'import { createElement as h } from \'react\'\nimport { errorMessage } from \'../../../control/client-contract/client-errors.ts\'\nimport { diagnosticText } from \'../../../control/client-contract/diagnostic-text.ts\'\nimport type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { pane } from \'./pane.tsx\'\nexport const view = (props: ChunkProps) => h(\'div\', null, errorMessage(), diagnosticText(), pane, props)\n')
      check('matrix client 三个 chunk 子层零违规（白名单 + vendor 第三方库）', checkImportMatrix(mtmp).length === 0)
      // #299：浏览器安全层经 typeEntries 纯类型引父 control 类型放行（运行期不进入闭包）。
      put('src/control/client-contract/local-data.ts', 'export const local = 1\n')
      put('src/control/client-contract/rpc-client.ts', 'import type { ControlHandler } from \'../endpoint.ts\'\nimport { local } from \'./local-data.ts\'\nexport const f = (handler: ControlHandler) => local\n')
      check('matrix 浏览器安全层：type-only 引父 control 类型放行', checkImportMatrix(mtmp).length === 0)
      put('src/client/chunks/editor/host-types.ts', 'import type { SlotMap } from \'@deepseek-ai/dsh-client-ui-slots/client\'\nexport type Views = keyof SlotMap\n')
      put('src/client/chunks/list/host-types.ts', 'import type { SlotMap } from \'@deepseek-ai/dsh-client-ui-slots/client\'\nexport type Views = keyof SlotMap\n')
      put('src/client/chunks/list/primitives.ts', 'import { Button } from \'@deepseek-ai/dsh-client-ui-primitives/client\'\nexport const control = Button\n')
      put('src/client/chunks/registry/primitives.ts', 'import { Checkbox } from \'@deepseek-ai/dsh-client-ui-primitives\'\nexport const control = Checkbox\n')
      check('matrix chunk 三层放行 type-only 宿主包，list / registry 放行 ui-primitives 运行期', checkImportMatrix(mtmp).length === 0)
      const violation = (name, file, content, needle) => {
        put(file, content)
        check(name, checkImportMatrix(mtmp).some((p) => p.includes(needle)))
      }
      violation('matrix chunk 走 control 非白名单子入口应报错', 'src/client/chunks/list/bad-control-deep.ts', 'import { f } from \'../../../control/writes.ts\'\n', 'bad-control-deep.ts:1')
      violation('matrix chunk-editor 引用 node:fs 应报错', 'src/client/chunks/editor/bad-node.ts', 'import { readFileSync } from \'node:fs\'\n', 'src/client/chunks/editor/bad-node.ts:1')
      violation('matrix chunk-list 引用宿主包应报错', 'src/client/chunks/list/bad-host.ts', 'import { Context } from \'@deepseek-ai/cordis\'\n', 'src/client/chunks/list/bad-host.ts:1')
      violation('matrix client 走 catalog 公共入口应报错', 'src/client/chunks/list/bad-catalog.ts', 'import { f } from \'../../../catalog/index.ts\'\n', 'src/client/chunks/list/bad-catalog.ts:1')
      violation('matrix client 走 catalog 深路径应报错', 'src/client/chunks/editor/bad-deep.ts', 'import { f } from \'../../../catalog/inner.ts\'\n', 'src/client/chunks/editor/bad-deep.ts:1')
      violation('matrix chunk-editor 越层到 chunk-list 应报错', 'src/client/chunks/editor/bad-cross.ts', 'import { view } from \'../list/index.tsx\'\n', 'src/client/chunks/editor/bad-cross.ts:1')
      violation('matrix chunk-list 回流 client 主壳应报错', 'src/client/chunks/list/bad-shell.ts', 'import { Page } from \'../../ui-react.ts\'\n', 'src/client/chunks/list/bad-shell.ts:1')
      violation('matrix client 主壳引用 chunk 专用第三方库应报错', 'src/client/bad-heavy.ts', 'import { useTable } from \'@tanstack/react-table\'\n', 'src/client/bad-heavy.ts:1')
      violation('matrix dsh/client 走 client 深路径应报错', 'src/dsh/client/bad-client-deep.ts', 'import { Page } from \'../../client/ui-react.ts\'\n', 'src/dsh/client/bad-client-deep.ts:1')
      violation('matrix dsh/client 走 control 非白名单子入口应报错', 'src/dsh/client/bad-control-sub.ts', 'import { e } from \'../../control/client-errors.ts\'\n', 'src/dsh/client/bad-control-sub.ts:1')
      violation('matrix dsh/client 走 catalog ports 应报错', 'src/dsh/client/bad-catalog-ports.ts', 'import type { P } from \'../../catalog/ports.ts\'\n', 'src/dsh/client/bad-catalog-ports.ts:1')
      violation('matrix client 走 dsh/client 非白名单入口应报错', 'src/client/bad-dsh.ts', 'import { apply } from \'../dsh/client/index.ts\'\n', 'src/client/bad-dsh.ts:1')
      violation('matrix client 走已删除的 observable 入口应报错', 'src/client/bad-observable.ts', 'import { observableOf } from \'../dsh/client/observable.ts\'\nexport const f = observableOf\n', 'src/client/bad-observable.ts:1')
      violation('matrix chunk-registry 引用宿主包应报错', 'src/client/chunks/registry/bad-host.ts', 'import { Context } from \'@deepseek-ai/cordis\'\n', 'src/client/chunks/registry/bad-host.ts:1')
      violation('matrix client 层引用 node:fs 应报错', 'src/client/bad-node.ts', 'import { readFileSync } from \'node:fs\'\n', 'bad-node.ts:1')
      violation('matrix catalog+node:fs 应报错', 'src/catalog/bad-fs.ts', 'import { readFileSync } from \'node:fs\'\n', 'bad-fs.ts:1')
      violation('matrix catalog 走 providers 深路径应报错', 'src/catalog/bad-deep.ts', 'import { r } from \'../../providers/fs/index.ts\'\n', 'bad-deep.ts:1')
      violation('matrix providers type-only cordis 应报错', 'src/providers/fs/bad-cordis.ts', 'import type { Context } from \'@deepseek-ai/cordis\'\n', 'bad-cordis.ts:1')
      violation('matrix dsh 运行期 cordis 应报错', 'src/dsh/host/bad-runtime.ts', 'import { Context } from \'@deepseek-ai/cordis\'\n', 'bad-runtime.ts:1')
      violation('matrix contract 任何 import 应报错', 'src/contract/bad-import.ts', 'import type { P } from \'../catalog/ports.ts\'\n', 'bad-import.ts:1')
      violation('matrix dsh 走 catalog 深路径应报错', 'src/dsh/host/bad-catalog-deep.ts', 'import { f } from \'../../catalog/inner.ts\'\n', 'bad-catalog-deep.ts:1')
      violation('matrix providers 走 catalog/index 应报错（设计只准 ports 子入口）', 'src/providers/fs/bad-catalog-index.ts', 'import { f } from \'../../catalog/index.ts\'\n', 'bad-catalog-index.ts:1')
      violation('matrix resolve 走 catalog 深路径应报错（新包边界）', 'src/resolve/bad-catalog.ts', 'import { f } from \'../catalog/inner.ts\'\n', 'bad-catalog.ts:1')
      // 类型查询 import('…') 不许当越层后门（#97）：三条通道各来一发，加一条正例。
      // 断言带上判定文本，防止「碰巧因为别的规则红」冒充覆盖。
      violation('matrix chunk 类型查询越层应报错', 'src/client/chunks/list/bad-type-deep.ts', 'export type LEAK = import(\'../../../catalog/index.ts\').A\n', 'bad-type-deep.ts:1 相对引用 "../../../catalog/index.ts" 越层')
      // 运行期例外的边界（#151 Q4 / Q9）：editor chunk、dsh/client 与 ui-primitives 以外的宿主包仍禁。
      violation('matrix chunk-editor 运行期引用 ui-primitives 应报错', 'src/client/chunks/editor/bad-primitives.ts', 'import { Button } from \'@deepseek-ai/dsh-client-ui-primitives/client\'\n', 'bad-primitives.ts:1 运行期引用宿主包 "@deepseek-ai/dsh-client-ui-primitives/client"')
      violation('matrix dsh/client 运行期引用 ui-primitives 应报错', 'src/dsh/client/bad-primitives.ts', 'import { Button } from \'@deepseek-ai/dsh-client-ui-primitives\'\n', 'bad-primitives.ts:1 运行期引用宿主包 "@deepseek-ai/dsh-client-ui-primitives"')
      violation('matrix client 运行期引用 ui-primitives 以外的宿主包应报错', 'src/client/bad-host-runtime.ts', 'import type {} from \'@deepseek-ai/dsh-client-ui-slots/client\'\nimport { SlotCore } from \'@deepseek-ai/dsh-client-ui-slots/client\'\n', 'bad-host-runtime.ts:2 运行期引用宿主包 "@deepseek-ai/dsh-client-ui-slots/client"')
      violation('matrix client 副作用 import 宿主包应报错', 'src/client/bad-host-side-effect.ts', 'import \'@deepseek-ai/dsh-client-ui-primitives/locales\'\n', 'bad-host-side-effect.ts:1 运行期引用宿主包')
      violation('matrix list chunk 运行期引用 ui-primitives 以外的宿主包应报错', 'src/client/chunks/list/bad-host-runtime.ts', 'import { Button } from \'@deepseek-ai/dsh-client-ui-primitives/client\'\nimport { SlotCore } from \'@deepseek-ai/dsh-client-ui-slots/client\'\n', 'bad-host-runtime.ts:2 运行期引用宿主包')
      violation('matrix dsh/host type-only 引用 cordis 以外的宿主包应报错', 'src/dsh/host/bad-host-type.ts', 'import type { SlotMap } from \'@deepseek-ai/dsh-client-ui-slots/client\'\n', 'bad-host-type.ts:1 引用外部包 "@deepseek-ai/dsh-client-ui-slots/client"')
      // 宿主翼运行期例外（#197 / ADR-0004 修订）：只有 dsh/host 放行 protocol 运行期；
      // 其余宿主包与其余层的 protocol 运行期仍禁（两面有牙）。
      put('src/dsh/host/remote-error.ts', 'import { RemoteError } from \'@deepseek-ai/dsh-typert-protocol\'\nexport const remoteError = RemoteError\n')
      check('matrix dsh/host 运行期放行 typert-protocol', !checkImportMatrix(mtmp).some((p) => p.includes('remote-error.ts')))
      violation('matrix dsh/host 运行期引用 protocol 以外的宿主包应报错', 'src/dsh/host/bad-other-host-runtime.ts', 'import { SlotCore } from \'@deepseek-ai/dsh-client-ui-slots/client\'\n', 'bad-other-host-runtime.ts:1 引用外部包 "@deepseek-ai/dsh-client-ui-slots/client"')
      violation('matrix client 运行期引用 typert-protocol 应报错', 'src/client/bad-protocol-runtime.ts', 'import { RemoteError } from \'@deepseek-ai/dsh-typert-protocol\'\n', 'bad-protocol-runtime.ts:1 运行期引用宿主包 "@deepseek-ai/dsh-typert-protocol"')
      put('src/client/chunks/list/type-query-host.ts', 'export type Ctx = import(\'@deepseek-ai/dsh-client-ui-slots/client\').SlotMap\n')
      check('matrix chunk 类型查询宿主包按 type-only 放行', !checkImportMatrix(mtmp).some((p) => p.includes('type-query-host.ts')))
      // contract 层对任何包一律报「引用外部包」（既有判定，非本票新增）。
      violation('matrix contract 类型查询引用宿主包应报错', 'src/contract/bad-type-host.ts', 'export type Ctx = import(\'@deepseek-ai/cordis\').Context\n', 'bad-type-host.ts:1 引用外部包 "@deepseek-ai/cordis"')
      violation('matrix client 类型查询引用 node 内置应报错', 'src/client/bad-type-node.ts', 'export type S = import(\'node:fs\').Stats\n', 'bad-type-node.ts:1 引用 "node:fs"')
      put('src/dsh/host/type-query.ts', 'export type Cordis = typeof import(\'@deepseek-ai/cordis\')\n')
      check('matrix dsh 层 typeof import(cordis) 类型查询仍放行', !checkImportMatrix(mtmp).some((p) => p.includes('type-query.ts')))
      put('src/index.ts', 'export { f } from \'./catalog/inner.ts\'\n')
      check('matrix 入口走深路径应报错', checkImportMatrix(mtmp).some((p) => p.includes('src/index.ts:1')))
      // #254：摘要依赖只收窄放行到 catalog 私有 helper；其他 catalog 文件、
      // 客户端 chunk 与浏览器主壳都不能引用它。
      violation('matrix catalog 非摘要 helper 引用 @napi-rs/blake-hash 应报错', 'src/catalog/bad-blake.ts', 'import { blake3 } from \'@napi-rs/blake-hash\'\nexport const b = blake3\n', 'bad-blake.ts:1 引用外部包 "@napi-rs/blake-hash"（仅 src/catalog/digest.ts 允许摘要依赖）')
      violation('matrix client chunk 引用 @napi-rs/blake-hash 应报错', 'src/client/chunks/list/bad-blake.ts', 'import { blake3 } from \'@napi-rs/blake-hash\'\nexport const b = blake3\n', 'bad-blake.ts:1 引用外部包 "@napi-rs/blake-hash"（仅 src/catalog/digest.ts 允许摘要依赖）')
      violation('matrix client 主壳引用 @napi-rs/blake-hash 应报错', 'src/client/bad-blake.ts', 'import { blake3 } from \'@napi-rs/blake-hash\'\nexport const b = blake3\n', 'bad-blake.ts:1 引用外部包 "@napi-rs/blake-hash"（仅 src/catalog/digest.ts 允许摘要依赖）')
      // #299：共享 browserSafe 闭包守卫在迁移后的子层坐标上保留等价负例。
      put('src/control/client-contract/http-client.ts', 'import { isAbsolute } from \'node:path\'\nexport const f = isAbsolute\n')
      check('matrix 浏览器安全闭包：直接 node 模块应报错并带链', checkImportMatrix(mtmp).some((p) => p.includes('浏览器安全闭包：') && p.includes('src/control/client-contract/http-client.ts -> node:path')))
      put('src/control/client-contract/internal-pure.ts', 'import { x } from \'../endpoint.ts\'\nexport const y = x\n')
      put('src/control/endpoint.ts', 'export const x = 1\n')
      put('src/control/client-contract/http-client.ts', 'import { y } from \'./internal-pure.ts\'\nexport const f = y\n')
      check('matrix 浏览器安全闭包：传递链进入非 browserSafe 层应报错并带链', checkImportMatrix(mtmp).some((p) => p.includes('浏览器安全闭包：src/control/client-contract/http-client.ts -> src/control/client-contract/internal-pure.ts -> src/control/endpoint.ts') && p.includes('非 browserSafe 层 control')))
      put('src/control/client-contract/internal-pure.ts', 'import { digest } from \'../../catalog/digest.ts\'\nexport const y = digest\n')
      check('matrix 浏览器安全闭包：传递链进入非 browserSafe 的摘要层应报错并带链', checkImportMatrix(mtmp).some((p) => p.includes('浏览器安全闭包：src/control/client-contract/http-client.ts -> src/control/client-contract/internal-pure.ts -> src/catalog/digest.ts') && p.includes('非 browserSafe 层 catalog')))
    } finally {
      rmSync(mtmp, { recursive: true, force: true })
    }

    // W1-1 / W1-2（#282 / #284 / #298 / #299）：合成层表注入验证子层、typeEntries 与
    // browserSafe 机制；真实仓库已开启 browserSafe 层标记，本段继续以独立合成树覆盖规则。
    const ltmp = mkdtempSync(join(tmpdir(), 'check-matrix-layers-'))
    try {
      const lput = (file, content) => {
        mkdirSync(dirname(join(ltmp, file)), { recursive: true })
        writeFileSync(join(ltmp, file), content)
      }
      // 最长前缀的最坏声明顺序：父层 control 声明在子层之前。
      const controlLayers = [
        { name: 'contract', dir: 'src/contract/', entries: [], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'catalog', dir: 'src/catalog/', entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false },
        { name: 'control', dir: 'src/control/', entries: ['src/contract/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'control/document', dir: 'src/control/document/', entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false },
        { name: 'control/server', dir: 'src/control/server/', entries: ['src/contract/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'control/browser', dir: 'src/control/browser/', entries: ['src/contract/index.ts', 'src/control/browser-shared/index.ts'], typeEntries: ['src/control/index.ts', 'src/control/limits.ts'], node: [], cordis: false, browserSafe: true },
        { name: 'control/browser-shared', dir: 'src/control/browser-shared/', entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'control/pseudo', dir: 'src/control/pseudo/', entries: [], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'entry', dir: null, entries: ['src/contract/index.ts', 'src/control/index.ts'], typeEntries: [], node: [], cordis: false },
      ]
      lput('src/index.ts', 'export const top = 1\n')
      lput('src/contract/index.ts', 'export interface A { readonly a: string }\nexport const contractValue = 1\n')
      lput('src/control/index.ts', 'export interface RootShape { readonly root: number }\nexport const rootValue = 1\n')
      lput('src/control/limits.ts', "import { join } from 'node:path'\nexport interface SharedShape { readonly p: string }\nexport const sharedPath = join('a', 'b')\n")
      lput('src/control/document/internal.ts', 'export interface DocInternal { readonly x: string }\nexport const docInternal = 1\n')
      lput('src/control/document/within.ts', "import { docInternal } from './internal.ts'\nexport const within = docInternal\n")
      lput('src/control/server/internal.ts', 'export interface ServerThing { readonly s: string }\nexport const serverInternal = 1\n')
      lput('src/control/server/core.ts', "import { join } from 'node:path'\nexport const serverCore = join('a', 'b')\n")
      lput('src/control/browser/local.ts', "import { contractValue } from '../../contract/index.ts'\nexport const local = contractValue\n")
      lput('src/control/browser/index.ts', "import { local } from './local.ts'\nexport const browserEntry = local\n")
      lput('src/control/browser-shared/index.ts', 'export const sharedValue = 2\n')
      lput('src/control/browser/use-shared.ts', "import { sharedValue } from '../browser-shared/index.ts'\nexport const used = sharedValue\n")
      lput('src/control/browser/type-reader.ts', "import type { RootShape } from '../index.ts'\nimport type { SharedShape } from '../limits.ts'\nexport type Reads = RootShape & SharedShape\n")

      const cleanMatrix = analyzeImportMatrix(ltmp, { layers: controlLayers })
      const cleanReversed = analyzeImportMatrix(ltmp, { layers: [...controlLayers].reverse() })
      check('matrix 合成层：合法树零违规（层内深引、跨 browserSafe 层运行期与跨层 type-only 放行）', cleanMatrix.problems.length === 0)
      check('matrix 合成层：最长前缀归属与声明顺序无关', cleanMatrix.byLayer.contract === 1
        && cleanMatrix.byLayer['control'] === 2
        && cleanMatrix.byLayer['control/document'] === 2
        && cleanMatrix.byLayer['control/browser'] === 4
        && cleanReversed.byLayer.contract === 1
        && cleanReversed.byLayer['control'] === 2
        && cleanReversed.byLayer['control/document'] === 2
        && cleanReversed.byLayer['control/browser'] === 4
        && cleanReversed.problems.length === 0)
      check('matrix 入口视图由授权表派生（control 公共入口保留在客户端与 chunk 视图、子层 barrel 不授权浏览器层、contract 不授权 chunk）',
        PUBLIC_ENTRIES.every((path) => typeof path === 'string')
        && PUBLIC_ENTRIES.includes('src/control/index.ts')
        && CLIENT_ENTRIES.includes('src/control/index.ts')
        && CLIENT_ENTRIES.includes('src/control/client-contract/query.ts')
        && CHUNK_ENTRIES.includes('src/control/index.ts')
        && CHUNK_ENTRIES.includes('src/dsh/client/chunk-contracts.ts')
        && !CLIENT_ENTRIES.includes('src/control/client-contract/index.ts')
        && !CHUNK_ENTRIES.includes('src/control/client-contract/index.ts')
        && !CHUNK_ENTRIES.includes('src/contract/index.ts'))
      const layersWithoutTypeEntries = controlLayers.map(({ typeEntries, ...rest }) => rest)
      check('matrix 合成层：typeEntries 缺省为 []（不授权跨层 type-only）',
        checkImportMatrix(ltmp, { layers: layersWithoutTypeEntries }).some((p) => p.includes('src/control/browser/type-reader.ts:1') && p.includes('越层')))

      // 负例：子层、父层、类型边、顶层 barrel、browserSafe 闭包与摘要/node 边界。
      lput('src/control/document/bad-to-server.ts', "import { serverInternal } from '../server/internal.ts'\nexport const leaked = serverInternal\n")
      lput('src/control/document/index.ts', "import { rootValue } from '../index.ts'\nexport const docIndex = rootValue\n")
      lput('src/control/document/bad-root-loop.ts', "import { top } from '../../index.ts'\nexport const loop = top\n")
      lput('src/control/bad-parent-runtime.ts', "import { docInternal } from './document/internal.ts'\nexport const leaked = docInternal\n")
      lput('src/control/bad-parent-type.ts', "import type { DocInternal } from './document/internal.ts'\nexport type Leak = DocInternal\n")
      lput('src/control/document/bad-type-cross.ts', "import type { ServerThing } from '../server/internal.ts'\nexport type Leak = ServerThing\n")
      lput('src/control/document/bad-type-query.ts', "export type Leak = import('../server/internal.ts').ServerThing\n")
      lput('src/control/browser/bad-runtime-barrel.ts', "import { rootValue } from '../index.ts'\nexport const leaked = rootValue\n")
      lput('src/control/browser/bad-unsafe.ts', "import { serverInternal } from '../server/internal.ts'\nexport const leaked = serverInternal\n")
      lput('src/control/browser/bad-parent-runtime.ts', "import { sharedPath } from '../limits.ts'\nexport const leaked = sharedPath\n")
      lput('src/control/server/deep/moved-core.ts', 'export const movedCore = 1\n')
      lput('src/control/browser/chain-mid.ts', "import { movedCore } from '../server/deep/moved-core.ts'\nexport const mid = movedCore\n")
      lput('src/control/browser/chain-entry.ts', "import { mid } from './chain-mid.ts'\nexport const entry = mid\n")
      lput('src/control/browser/http-client.ts', "import { isAbsolute } from 'node:path'\nexport const f = isAbsolute\n")
      lput('src/control/server/endpoint.ts', 'export const endpoint = 1\n')
      lput('src/control/browser/internal-pure.ts', "import { endpoint } from '../server/endpoint.ts'\nexport const pure = endpoint\n")
      lput('src/control/browser/http-client-chain.ts', "import { pure } from './internal-pure.ts'\nexport const f = pure\n")
      lput('src/catalog/digest.ts', "import { blake3 } from '@napi-rs/blake-hash'\nexport const digest = blake3\n")
      lput('src/control/browser/internal-digest.ts', "import { digest } from '../../catalog/digest.ts'\nexport const d = digest\n")
      lput('src/control/browser/digest-chain.ts', "import { d } from './internal-digest.ts'\nexport const de = d\n")
      lput('src/control/browser/digest-mid.ts', "import { blake3 } from '@napi-rs/blake-hash'\nexport const b = blake3\n")
      lput('src/control/browser/digest-entry.ts', "import { b } from './digest-mid.ts'\nexport const de = b\n")
      lput('src/control/pseudo/index.ts', "export { serverCore } from '../server/core.ts'\n")
      lput('src/index.tsx', 'export const root = 1\n')

      const afterNegatives = analyzeImportMatrix(ltmp, { layers: controlLayers })
      const layerProblems = afterNegatives.problems
      const reversedLayerProblems = checkImportMatrix(ltmp, { layers: [...controlLayers].reverse() })
      check('matrix 合成层：子 A → 子 B 内部文件跨子层运行期深引报错',
        layerProblems.some((p) => p.includes('src/control/document/bad-to-server.ts:1') && p.includes('越层')))
      check('matrix 合成层：父层根文件 → 子层内部文件运行期报错（父层先声明也成立）',
        layerProblems.some((p) => p.includes('src/control/bad-parent-runtime.ts:1') && p.includes('越层'))
        && reversedLayerProblems.some((p) => p.includes('src/control/bad-parent-runtime.ts:1') && p.includes('越层')))
      check('matrix 合成层：父层根文件 → 子层内部文件 type-only 仍报错',
        layerProblems.some((p) => p.includes('src/control/bad-parent-type.ts:1') && p.includes('越层') && p.includes('纯类型')))
      check('matrix 合成层：跨子层未授权 type-only 报错',
        layerProblems.some((p) => p.includes('src/control/document/bad-type-cross.ts:1') && p.includes('越层') && p.includes('纯类型')))
      check('matrix 合成层：跨子层未授权 import() 类型查询报错',
        layerProblems.some((p) => p.includes('src/control/document/bad-type-query.ts:1') && p.includes('越层') && p.includes('纯类型')))
      check('matrix 合成层：子层 index.ts 运行期引顶层 control barrel 报错',
        layerProblems.some((p) => p.includes('src/control/document/index.ts:1') && p.includes('越层')))
      check('matrix 合成层：子层文件运行期回环顶层 src/index.ts 报错',
        layerProblems.some((p) => p.includes('src/control/document/bad-root-loop.ts:1') && p.includes('越层')))
      check('matrix 合成层：浏览器层运行期值 import 仅列在 typeEntries 的 control barrel 报错，type-only 放行',
        layerProblems.some((p) => p.includes('src/control/browser/bad-runtime-barrel.ts:1') && p.includes('越层') && p.includes('运行期'))
        && !layerProblems.some((p) => p.includes('type-reader.ts')))
      check('matrix 合成层：dir=null 只精确匹配 src/index.ts（src/index.tsx 不在任何层）',
        layerProblems.some((p) => p.includes('src/index.tsx') && p.includes('不在任何层'))
        && afterNegatives.byLayer.entry === 1)
      check('matrix browserSafe：服务端模块移入非 browserSafe 深层子目录后仍被入口传递引用，报错带链',
        layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/chain-entry.ts -> src/control/browser/chain-mid.ts -> src/control/server/deep/moved-core.ts')
          && p.includes('非 browserSafe 层')))
      check('matrix browserSafe：browserSafe 子层运行期引非 browserSafe 子层报错',
        layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/bad-unsafe.ts -> src/control/server/internal.ts'))
        && layerProblems.some((p) => p.includes('src/control/browser/bad-unsafe.ts:1') && p.includes('越层')))
      check('matrix browserSafe：子层运行期引父 control 根文件报错（仅 typeEntries 授权不够）',
        layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/bad-parent-runtime.ts -> src/control/limits.ts') && p.includes('非 browserSafe 层 control'))
        && layerProblems.some((p) => p.includes('src/control/browser/bad-parent-runtime.ts:1') && p.includes('越层')))
      check('matrix browserSafe：伪 browserSafe index.ts 运行期 re-export 服务端模块报错',
        layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/pseudo/index.ts -> src/control/server/core.ts'))
        && layerProblems.some((p) => p.includes('src/control/pseudo/index.ts:1') && p.includes('越层')))
      check('matrix browserSafe：node:* 与摘要依赖仍拒（矩阵与闭包都有牙）',
        layerProblems.some((p) => p.includes('src/control/browser/http-client.ts:1') && p.includes('引用 "node:path"'))
        && layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/http-client.ts -> node:path'))
        && layerProblems.some((p) => p.includes('src/control/browser/digest-mid.ts:1') && p.includes('@napi-rs/blake-hash') && p.includes('browserSafe'))
        && layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/digest-entry.ts -> src/control/browser/digest-mid.ts -> @napi-rs/blake-hash')))
      check('matrix browserSafe：既有 endpoint / internal-pure 闭包负例在子层坐标保留等价覆盖',
        layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/http-client-chain.ts -> src/control/browser/internal-pure.ts -> src/control/server/endpoint.ts'))
        && layerProblems.some((p) => p.includes('浏览器安全闭包：src/control/browser/digest-chain.ts -> src/control/browser/internal-digest.ts -> src/catalog/digest.ts')))

      // 层配置坏例：无树根只检查配置问题。
      const configRoot = join(ltmp, '__config_only__')
      const configProblems = (layers) => checkImportMatrix(configRoot, { layers })
      const layer = (name, dir, extra = {}) => ({ name, dir, entries: [], typeEntries: [], node: [], cordis: false, ...extra })
      check('matrix 层配置：dir 必须以 / 结尾',
        configProblems([layer('x', 'src/x')]).some((p) => p.includes('dir 必须以 "/" 结尾') && p.includes('"x"')))
      check('matrix 层配置：name 全表唯一',
        configProblems([layer('x', 'src/x/'), layer('x', 'src/y/')]).some((p) => p.includes('层名重复 "x"')))
      check('matrix 层配置：dir 全表唯一',
        configProblems([layer('x', 'src/x/'), layer('y', 'src/x/')]).some((p) => p.includes('层 dir 重复 "src/x/"')))
      check('matrix 层配置：browserSafe 层 node 必须为空',
        configProblems([layer('safe', 'src/safe/', { browserSafe: true, node: ['node:path'] })]).some((p) => p.includes('browserSafe 层 "safe"') && p.includes('node 必须为 []')))
      check('matrix 层配置：browserSafe 层 cordis 必须为 false',
        configProblems([layer('safe', 'src/safe/', { browserSafe: true, cordis: true })]).some((p) => p.includes('browserSafe 层 "safe"') && p.includes('cordis 必须为 false')))
      check('matrix 层配置：browserSafe 层运行期 entries 不得指向非 browserSafe 层',
        configProblems([
          layer('server', 'src/server/'),
          layer('safe', 'src/safe/', { browserSafe: true, entries: ['src/server/index.ts'] }),
        ]).some((p) => p.includes('browserSafe 层 "safe"') && p.includes('运行期 entries 指向非 browserSafe 层') && p.includes('src/server/index.ts')))
      check('matrix 层配置：browserSafe 层不得允许摘要依赖',
        configProblems([layer('catalog', 'src/catalog/', { browserSafe: true })]).some((p) => p.includes('browserSafe 层 "catalog"') && p.includes('不得允许摘要依赖')))
    } finally {
      rmSync(ltmp, { recursive: true, force: true })
    }

    // #302 / #288：零类型环、调用合同叶子方向与反向依赖守卫的合成正负例。
    const ctmp = mkdtempSync(join(tmpdir(), 'check-matrix-contract-'))
    try {
      const cput = (file, content) => {
        mkdirSync(dirname(join(ctmp, file)), { recursive: true })
        writeFileSync(join(ctmp, file), content)
      }
      const contractLayers = [
        { name: 'contract', dir: 'src/contract/', entries: [], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'control', dir: 'src/control/', entries: ['src/contract/index.ts'], typeEntries: ['src/contract/index.ts', 'src/control/client-contract/call-contract.ts', 'src/control/document/types.ts'], node: [], cordis: false },
        { name: 'control/client-contract', dir: 'src/control/client-contract/', entries: [], typeEntries: ['src/contract/index.ts', 'src/control/document/types.ts', 'src/control/write-kernel/write-contract.ts', 'src/control/write-kernel/registry-edit-contract.ts', 'src/control/session.ts'], node: [], cordis: false, browserSafe: true },
        { name: 'control/document', dir: 'src/control/document/', entries: [], typeEntries: ['src/contract/index.ts', 'src/control/client-contract/read-contract.ts'], node: [], cordis: false },
        { name: 'entry', dir: null, entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false },
      ]
      const leafSource = "import type { DocType } from '../document/types.ts'\nimport type { WriteType } from '../write-kernel/write-contract.ts'\nimport type { EditType } from '../write-kernel/registry-edit-contract.ts'\nimport type { ReadType } from './read-contract.ts'\nimport type { SessionType } from '../session.ts'\nexport interface PortLeaf { readonly a: DocType; readonly b: WriteType; readonly c: EditType; readonly d: ReadType; readonly e: SessionType }\n"
      const writeSource = "import type { DocType } from '../document/types.ts'\nexport interface WriteType { readonly write: DocType }\n"
      cput('src/contract/index.ts', 'export interface ContractValue { readonly value: string }\n')
      cput('src/control/document/types.ts', "import type { ContractValue } from '../../contract/index.ts'\nexport interface DocType { readonly doc: ContractValue }\n")
      cput('src/control/write-kernel/write-contract.ts', writeSource)
      cput('src/control/write-kernel/registry-edit-contract.ts', "import type { ContractValue } from '../../contract/index.ts'\nexport interface EditType { readonly edit: ContractValue }\n")
      cput('src/control/client-contract/read-contract.ts', "import type { ContractValue } from '../../contract/index.ts'\nexport interface ReadType { readonly read: ContractValue }\n")
      cput('src/control/session.ts', "import type { ContractValue } from '../contract/index.ts'\nexport interface SessionType { readonly session: ContractValue }\n")
      cput('src/control/client-contract/call-contract.ts', leafSource)
      cput('src/control/client-contract/client-errors.ts', 'export interface ErrorShape { readonly message: string }\n')
      cput('src/control/client-contract/structural-slice.ts', 'export function methodSliceOf(): undefined { return undefined }\n')
      const syntheticPortFiles = [
        'src/control/client-contract/agent-read-port.ts',
        'src/control/client-contract/agent-resource-read-port.ts',
        'src/control/client-contract/diagnostic-read-port.ts',
        'src/control/client-contract/group-availability-port.ts',
        'src/control/client-contract/group-selection-port.ts',
        'src/control/client-contract/prompt-lineage-port.ts',
        'src/control/client-contract/read-token-port.ts',
        'src/control/client-contract/registry-view-port.ts',
        'src/control/client-contract/preview.ts',
        'src/control/client-contract/resource-write-port.ts',
      ]
      const syntheticPortSource = "import type { PortLeaf } from './call-contract.ts'\nexport interface PortShape { readonly leaf?: PortLeaf }\n"
      cput(syntheticPortFiles[0], "import { methodSliceOf } from './structural-slice.ts'\nimport type { PortLeaf } from './call-contract.ts'\nexport interface PortShape { readonly leaf?: PortLeaf }\nexport function isAgentReadCapable(client: unknown): client is PortShape { return methodSliceOf(client) !== undefined }\n")
      for (const file of syntheticPortFiles.slice(1)) cput(file, syntheticPortSource)
      const capabilitiesSource = (omitted = '') => {
        const lines = ["import type { PortLeaf } from './call-contract.ts'"]
        const names = []
        syntheticPortFiles.forEach((file, index) => {
          if (omitted !== '' && file.endsWith(omitted)) return
          lines.push('import type { PortShape as Port' + index + " } from './" + file.split('/').pop() + "'")
          names.push('Port' + index)
        })
        lines.push('export type ControlClientWithCapabilities = PortLeaf & ' + names.join(' & '))
        return lines.join('\n') + '\n'
      }
      cput('src/control/client-contract/capabilities.ts', capabilitiesSource())
      cput('src/control/client.ts', "import type { PortLeaf } from './client-contract/call-contract.ts'\nexport function createMemory(leaf?: PortLeaf): PortLeaf | undefined { return leaf }\n")
      cput('src/control/client-contract/http-client.ts', "import type { PortLeaf } from './call-contract.ts'\nexport function createHttp(leaf?: PortLeaf): PortLeaf | undefined { return leaf }\n")
      cput('src/control/client-contract/rpc-client.ts', "import type { PortLeaf } from './call-contract.ts'\nexport function createRpc(leaf?: PortLeaf): PortLeaf | undefined { return leaf }\n")
      cput('src/control/client-contract/index.ts', "export type { PortLeaf } from './call-contract.ts'\n")
      cput('src/control/index.ts', "export type { PortLeaf } from './client-contract/call-contract.ts'\n")
      const cleanContract = analyzeImportMatrix(ctmp, { layers: contractLayers })
      check('matrix 合同守卫：端口 / 三适配器 / 聚合入口导入调用合同叶子放行（正例零违规）', cleanContract.problems.length === 0)

      // 合成负例 1：叶子运行期导出 / 运行期导入 / 非领域类型目标。
      cput('src/control/client-contract/call-contract.ts', "import type { DocType } from '../document/types.ts'\nimport type { WriteType } from '../write-kernel/write-contract.ts'\nimport type { EditType } from '../write-kernel/registry-edit-contract.ts'\nimport type { ReadType } from './read-contract.ts'\nimport type { SessionType } from '../session.ts'\nimport type { ErrorShape } from './client-errors.ts'\nexport interface PortLeaf { readonly a: DocType; readonly b: WriteType; readonly c: EditType; readonly d: ReadType; readonly e: SessionType; readonly f?: ErrorShape }\n")
      const leafTarget = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 合同守卫：叶子导入非领域类型模块报错', leafTarget.some((p) => p.includes('调用合同叶子') && p.includes('./client-errors.ts')))
      cput('src/control/client-contract/call-contract.ts', "import { WriteType } from '../write-kernel/write-contract.ts'\nexport interface PortLeaf { readonly b: WriteType }\n")
      const leafRuntime = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 合同守卫：叶子运行期导入报错', leafRuntime.some((p) => p.includes('调用合同叶子') && p.includes('运行期出边') && p.includes('../write-kernel/write-contract.ts')))
      cput('src/control/client-contract/call-contract.ts', leafSource + 'export const leaked = 1\n')
      const leafExport = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 合同守卫：叶子运行期导出报错', leafExport.some((p) => p.includes('调用合同叶子') && p.includes('必须零运行期导出')))
      cput('src/control/client-contract/call-contract.ts', leafSource)

      // 合成负例 2：领域类型模块反向导入调用合同叶子，与叶子出边构成类型环，并报反向依赖。
      cput('src/control/write-kernel/write-contract.ts', "import type { DocType } from '../document/types.ts'\nimport type { PortLeaf } from '../client-contract/call-contract.ts'\nexport interface WriteType { readonly write: DocType; readonly leaf?: PortLeaf }\n")
      const reverseProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 合同守卫：领域类型模块反向导入叶子构成类型环并报出', reverseProblems.some((p) => p.includes('控制类型环') && p.includes('src/control/write-kernel/write-contract.ts') && p.includes('src/control/client-contract/call-contract.ts')) && reverseProblems.some((p) => p.includes('控制合同反向依赖') && p.includes('src/control/write-kernel/write-contract.ts')))
      cput('src/control/write-kernel/write-contract.ts', writeSource)

      // 合成负例 3：领域类型模块反向导入端口定义文件。
      cput('src/control/write-kernel/write-contract.ts', "import type { DocType } from '../document/types.ts'\nimport type { AgentReadPort } from '../client-contract/agent-read-port.ts'\nexport interface WriteType { readonly write: DocType; readonly port?: AgentReadPort }\n")
      check('matrix 合同守卫：领域类型模块导入端口定义文件报反向依赖', analyzeImportMatrix(ctmp, { layers: contractLayers }).problems.some((p) => p.includes('控制合同反向依赖') && p.includes('src/control/write-kernel/write-contract.ts') && p.includes('../client-contract/agent-read-port.ts')))
      cput('src/control/write-kernel/write-contract.ts', writeSource)

      // 合成负例 4：与调用合同无关的纯类型双向环也由零 SCC 守卫报出。
      cput('src/control/cycle-a.ts', "import type { CycleB } from './cycle-b.ts'\nexport interface CycleA { readonly b?: CycleB }\n")
      cput('src/control/cycle-b.ts', "import type { CycleA } from './cycle-a.ts'\nexport interface CycleB { readonly a?: CycleA }\n")
      const cycleProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 零类型环：类型含边双向环报错并点出链', cycleProblems.some((p) => p.includes('控制类型环') && p.includes('src/control/cycle-a.ts') && p.includes('src/control/cycle-b.ts')))
      rmSync(join(ctmp, 'src/control/cycle-a.ts'), { force: true })
      rmSync(join(ctmp, 'src/control/cycle-b.ts'), { force: true })

      // #303：端口 browser-safe 归属、运行期/类型出边、共享切片与全能力聚合守卫。
      const portPath = syntheticPortFiles[0]
      cput(portPath, "import type { PortLeaf } from './call-contract.ts'\nimport type { ErrorShape } from './client-errors.ts'\nexport interface PortShape { readonly leaf?: PortLeaf; readonly error?: ErrorShape }\n")
      const portTypeProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 端口守卫：端口 type-import 非领域模块报错', portTypeProblems.some((p) => p.includes('控制端口：src/control/client-contract/agent-read-port.ts:2') && p.includes('不是领域类型模块')))
      cput(portPath, "import { writeSource } from '../write-kernel/write-contract.ts'\nexport const leaked = writeSource\n")
      const portRuntimeProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 端口守卫：端口运行期导入父 control 报错', portRuntimeProblems.some((p) => p.includes('控制端口：src/control/client-contract/agent-read-port.ts:1') && p.includes('运行期出边') && p.includes('../write-kernel/write-contract.ts')))
      cput(portPath, "import { methodSliceOf } from './structural-slice.ts'\nimport type { PortLeaf } from './call-contract.ts'\nexport interface PortShape { readonly leaf?: PortLeaf }\nexport function isAgentReadCapable(client: unknown): client is PortShape { return methodSliceOf(client) !== undefined }\n")
      const unsafePortLayers = contractLayers.map((layer) => layer.name === 'control/client-contract' ? { ...layer, browserSafe: false } : layer)
      check('matrix 端口守卫：端口所在层非 browserSafe 报错', analyzeImportMatrix(ctmp, { layers: unsafePortLayers }).problems.some((p) => p.includes('控制端口：src/control/client-contract/agent-read-port.ts 必须在 browserSafe 层')))
      cput('src/control/client-contract/capabilities.ts', capabilitiesSource('/agent-read-port.ts'))
      check('matrix 能力聚合：漏掉任一能力端口报错', analyzeImportMatrix(ctmp, { layers: contractLayers }).problems.some((p) => p.includes('控制能力聚合：未包含能力端口 src/control/client-contract/agent-read-port.ts')))
      cput('src/control/client-contract/capabilities.ts', capabilitiesSource() + 'export const leaked = 1\n')
      const capabilityExportProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 能力聚合：运行期导出报错', capabilityExportProblems.some((p) => p.includes('控制能力聚合') && p.includes('必须零运行期导出')))
      cput('src/control/client-contract/capabilities.ts', capabilitiesSource().replace("import type { PortLeaf }", "import { PortLeaf }"))
      check('matrix 能力聚合：运行期导入报错', analyzeImportMatrix(ctmp, { layers: contractLayers }).problems.some((p) => p.includes('控制能力聚合') && p.includes('运行期出边')))
      cput('src/control/client-contract/capabilities.ts', capabilitiesSource())
      const restoredProblems = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix 端口守卫：恢复后合成合同树零违规', restoredProblems.length === 0)

      // #305：legacy snapshot 兼容隔离正负例（只准 HTTP / RPC legacy 外层导入）。
      cput('src/control/client-contract/legacy-snapshot.ts', 'export function composeControlSnapshot(): void {}\n')
      cput('src/control/client-contract/http-legacy.ts', "import { composeControlSnapshot } from './legacy-snapshot.ts'\nexport const legacySnapshot = composeControlSnapshot\n")
      const legacyAllowed = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix legacy snapshot：HTTP / RPC legacy 外层导入放行', legacyAllowed.length === 0)
      cput('src/control/client-contract/new-capability.ts', "import { composeControlSnapshot } from './legacy-snapshot.ts'\nexport const leaked = composeControlSnapshot\n")
      const legacyLeak = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix legacy snapshot：新能力模块导入报隔离违规', legacyLeak.some((p) => p.includes('legacy snapshot 隔离') && p.includes('new-capability.ts')))
      rmSync(join(ctmp, 'src/control/client-contract/new-capability.ts'), { force: true })
      cput('src/control/client-contract/w3/capability.ts', "import { composeControlSnapshot } from '../legacy-snapshot.ts'\nexport const leaked = composeControlSnapshot\n")
      const legacyFuture = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix legacy snapshot：后续 W3/W4 子模块导入报隔离违规', legacyFuture.some((p) => p.includes('legacy snapshot 隔离') && p.includes('w3/capability.ts')))
      rmSync(join(ctmp, 'src/control/client-contract/w3'), { recursive: true, force: true })
      cput('src/control/client-contract/read-resources.ts', 'export function composeControlSnapshot(): void {}\nexport interface SnapshotReadInput { readonly x: string }\n')
      const legacyReadResources = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix legacy snapshot：read-resources 不得再导出 legacy 快照组合', legacyReadResources.some((p) => p.includes('legacy snapshot 隔离') && p.includes('read-resources.ts')))
      rmSync(join(ctmp, 'src/control/client-contract/read-resources.ts'), { force: true })
      const restoredLegacy = analyzeImportMatrix(ctmp, { layers: contractLayers }).problems
      check('matrix legacy snapshot：清理后合成合同树仍零违规', restoredLegacy.length === 0)
    } finally {
      rmSync(ctmp, { recursive: true, force: true })
    }
    // #306：write-kernel 子包隔离与授权正负例。
    const ktmp = mkdtempSync(join(tmpdir(), 'check-matrix-kernel-'))
    try {
      const kput = (file, content) => {
        mkdirSync(dirname(join(ktmp, file)), { recursive: true })
        writeFileSync(join(ktmp, file), content)
      }
      const kernelLayers = [
        { name: 'contract', dir: 'src/contract/', entries: [], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'yaml', dir: 'src/yaml/', entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'catalog', dir: 'src/catalog/', entries: ['src/contract/index.ts', 'src/yaml/index.ts'], typeEntries: [], node: [], cordis: false },
        { name: 'control/client-contract', dir: 'src/control/client-contract/', entries: ['src/contract/index.ts'], typeEntries: ['src/control/write-kernel/write-contract.ts', 'src/control/write-kernel/registry-edit-contract.ts'], node: [], cordis: false, browserSafe: true },
        { name: 'control/document', dir: 'src/control/document/', entries: ['src/contract/index.ts', 'src/yaml/index.ts', 'src/catalog/index.ts'], typeEntries: ['src/control/client-contract/client-errors.ts', 'src/control/document/types.ts'], node: [], cordis: false },
        { name: 'control/write-kernel', dir: 'src/control/write-kernel/', entries: ['src/contract/index.ts', 'src/yaml/index.ts', 'src/catalog/index.ts', 'src/control/document/index.ts', 'src/control/client-contract/client-errors.ts', 'src/control/limits.ts'], typeEntries: ['src/control/document/types.ts', 'src/control/client-contract/read-resources.ts'], node: ['node:path'], cordis: false },
        { name: 'control/model-group', dir: 'src/control/model-group/', entries: ['src/control/write-kernel/index.ts'], typeEntries: [], node: [], cordis: false },
        { name: 'control', dir: 'src/control/', entries: ['src/contract/index.ts', 'src/control/write-kernel/index.ts', 'src/control/document/index.ts', 'src/control/client-contract/client-errors.ts', 'src/control/limits.ts'], typeEntries: ['src/control/write-kernel/write-contract.ts'], node: ['node:path'], cordis: false },
        { name: 'entry', dir: null, entries: ['src/control/index.ts'], typeEntries: [], node: [], cordis: false },
      ]
      kput('src/index.ts', 'export const top = 1\n')
      kput('src/contract/index.ts', 'export interface Contract { readonly x: string }\n')
      kput('src/yaml/index.ts', 'export const yamlValue = 1\n')
      kput('src/catalog/index.ts', 'export const catalogValue = 1\n')
      kput('src/control/client-contract/client-errors.ts', "import type { WriteType } from '../write-kernel/write-contract.ts'\nexport class InvalidWriteRequestError extends Error {}\nexport type ErrorWrite = WriteType\n")
      kput('src/control/document/types.ts', 'export interface DocType { readonly d: string }\n')
      kput('src/control/document/index.ts', "import { yamlValue } from '../../yaml/index.ts'\nexport const documentValue = yamlValue\n")
      kput('src/control/document/internal.ts', 'export const docInternal = 1\n')
      kput('src/control/limits.ts', 'export const MAX_EDITS = 200\n')
      kput('src/control/client-contract/read-resources.ts', 'export interface ReadType { readonly r: string }\nexport const readValue = 1\n')
      kput('src/control/write-kernel/write-contract.ts', "import type { ReadType } from '../client-contract/read-resources.ts'\nexport interface WriteType { readonly w: string; readonly r?: ReadType }\n")
      kput('src/control/write-kernel/registry-edit-contract.ts', 'export interface EditType { readonly e: string }\n')
      kput('src/control/write-kernel/private.ts', 'export const privateValue = 1\n')
      kput('src/control/write-kernel/index.ts', "import { join } from 'node:path'\nimport type { Contract } from '../../contract/index.ts'\nimport { yamlValue } from '../../yaml/index.ts'\nimport { catalogValue } from '../../catalog/index.ts'\nimport { documentValue } from '../document/index.ts'\nimport type { DocType } from '../document/types.ts'\nimport { InvalidWriteRequestError } from '../client-contract/client-errors.ts'\nimport { MAX_EDITS } from '../limits.ts'\nexport const kernelValue = [join('a', 'b'), yamlValue, catalogValue, documentValue, MAX_EDITS, InvalidWriteRequestError]\nexport type KernelType = Contract & DocType\n")
      kput('src/control/model-group/index.ts', "import { kernelValue } from '../write-kernel/index.ts'\nexport const modelGroupValue = kernelValue\n")
      kput('src/control/core.ts', 'export const coreValue = 1\n')
      kput('src/control/legacy-writes.ts', 'export const legacyValue = 1\n')
      const cleanKernel = analyzeImportMatrix(ktmp, { layers: kernelLayers })
      check('matrix 写内核：合法窄入口与父层公共入口消费零违规', cleanKernel.problems.length === 0)

      kput('src/control/write-kernel/bad-parent.ts', "import { coreValue } from '../core.ts'\nexport const leaked = coreValue\n")
      check('matrix 写内核：引父层运行期业务报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-parent.ts') && p.includes('不得引用父层业务/组/策略管理器模块')))
      kput('src/control/read-manifest.ts', 'export const manifestValue = 1\n')
      kput('src/control/write-kernel/bad-group.ts', "import { manifestValue } from '../read-manifest.ts'\nexport const leaked = manifestValue\n")
      check('matrix 写内核：引父层投影模块报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-group.ts') && p.includes('不得引用父层业务/组/策略管理器模块')))
      kput('src/control/write-kernel/bad-model-group.ts', "import { modelGroupValue } from '../model-group/index.ts'\nexport const leaked = modelGroupValue\n")
      check('matrix 写内核：引 model-group 子层报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-model-group.ts') && p.includes('不得引用模型组子层')))
      kput('src/control/write-kernel/bad-policy.ts', "import { policyValue } from '../policy-management/index.ts'\nexport const leaked = policyValue\n")
      check('matrix 写内核：引 policy-management 子层报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-policy.ts') && p.includes('不得引用策略管理子层')))
      kput('src/control/write-kernel/bad-document.ts', "import { docInternal } from '../document/internal.ts'\nexport const leaked = docInternal\n")
      check('matrix 写内核：深引 document 子层内部报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-document.ts') && p.includes('不得深引')))
      kput('src/control/write-kernel/bad-resources-runtime.ts', "import { readValue } from '../client-contract/read-resources.ts'\nexport const leaked = readValue\n")
      check('matrix 写内核：运行期引资源 DTO 子层报隔离违规', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-resources-runtime.ts') && p.includes('不得深引')))
      kput('src/control/model-group/group-selection-write.ts', "import { privateValue } from '../write-kernel/private.ts'\nexport const groupWriteValue = privateValue\n")
      check('matrix 写内核：模型组组写引内核私有文件报越层隔离', analyzeImportMatrix(ktmp, { layers: kernelLayers }).problems.some((p) => p.includes('模型组组写只准经内核公共入口') && p.includes('src/control/model-group/group-selection-write.ts') && p.includes('write-kernel/private.ts')))
    } finally {
      rmSync(ktmp, { recursive: true, force: true })
    }

    // #308：model-group / policy-management 子包边界、纯读窄入口与类型授权正负例。
    const ngtmp = mkdtempSync(join(tmpdir(), 'check-matrix-model-group-'))
    try {
      const nput = (file, content) => {
        mkdirSync(dirname(join(ngtmp, file)), { recursive: true })
        writeFileSync(join(ngtmp, file), content)
      }
      const modelGroupLayers = [
        { name: 'contract', dir: 'src/contract/', entries: [], typeEntries: [], node: [], cordis: false, browserSafe: true },
        { name: 'catalog', dir: 'src/catalog/', entries: ['src/contract/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'control/client-contract', dir: 'src/control/client-contract/', entries: ['src/contract/index.ts'], typeEntries: ['src/control/model-group/read.ts', 'src/control/model-group/group-operation.ts', 'src/control/model-group/group-write-contract.ts'], node: [], cordis: false, browserSafe: true },
        { name: 'control/write-kernel', dir: 'src/control/write-kernel/', entries: ['src/contract/index.ts', 'src/catalog/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'control/policy-management', dir: 'src/control/policy-management/', entries: ['src/contract/index.ts'], typeEntries: [], node: [], cordis: false },
        { name: 'control/model-group', dir: 'src/control/model-group/', entries: ['src/contract/index.ts', 'src/catalog/index.ts', 'src/control/write-kernel/index.ts', 'src/control/policy-management/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'control', dir: 'src/control/', entries: ['src/contract/index.ts', 'src/catalog/index.ts', 'src/control/policy-management/index.ts', 'src/control/model-group/index.ts', 'src/control/model-group/read.ts', 'src/control/write-kernel/index.ts'], typeEntries: [], node: ['node:path'], cordis: false },
        { name: 'entry', dir: null, entries: ['src/control/index.ts'], typeEntries: [], node: [], cordis: false },
      ]
      nput('src/index.ts', 'export const top = 1\n')
      nput('src/contract/index.ts', 'export interface Contract { readonly x: string }\n')
      nput('src/catalog/index.ts', 'export const catalogValue = 1\n')
      nput('src/control/write-kernel/index.ts', 'export const kernelValue = 1\n')
      nput('src/control/policy-management/index.ts', 'export const policyValue = 1\n')
      nput('src/control/model-group/read.ts', 'export const groupReadValue = 1\n')
      nput('src/control/model-group/group-operation.ts', "export type GroupSelectionOperationKind = 'selectAll'\n")
      nput('src/control/model-group/group-write-contract.ts', "import type { GroupSelectionOperationKind } from './group-operation.ts'\nexport interface GroupSelectionRequest { readonly operation: GroupSelectionOperationKind }\n")
      nput('src/control/model-group/index.ts', "import { groupReadValue } from './read.ts'\nimport { policyValue } from '../policy-management/index.ts'\nimport { kernelValue } from '../write-kernel/index.ts'\nexport const modelGroupValue = groupReadValue + policyValue + kernelValue\n")
      nput('src/control/registry-relation.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const relationValue = groupReadValue\n")
      nput('src/control/registry-view.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const viewValue = groupReadValue\n")
      nput('src/control/prompt-lineage.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const lineageValue = groupReadValue\n")
      nput('src/control/read-manifest.ts', "import { catalogValue } from '../catalog/index.ts'\nexport const manifestValue = catalogValue\n")
      nput('src/control/index.ts', 'export const controlValue = 1\n')
      nput('src/control/core.ts', 'export const coreValue = 1\n')
      nput('src/control/client-contract/type-reader.ts', "import type { Contract } from '../../contract/index.ts'\nimport type { GroupFacts } from '../model-group/read.ts'\nimport type { GroupSelectionOperationKind } from '../model-group/group-operation.ts'\nimport type { GroupSelectionRequest } from '../model-group/group-write-contract.ts'\nexport type Reader = Contract & GroupFacts & { readonly operation: GroupSelectionOperationKind; readonly request: GroupSelectionRequest }\n")
      const cleanModelGroup = analyzeImportMatrix(ngtmp, { layers: modelGroupLayers })
      check('matrix 模型组：子包公共入口 / 纯读窄入口与 client-contract typeEntries 正例零违规', cleanModelGroup.problems.length === 0)

      nput('src/control/policy-management/bad-model-group.ts', "import { modelGroupValue } from '../model-group/index.ts'\nexport const leaked = modelGroupValue\n")
      check('matrix 策略管理：引模型组子层报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('策略管理隔离') && p.includes('bad-model-group.ts') && p.includes('不得引用模型组子层')))
      rmSync(join(ngtmp, 'src/control/policy-management/bad-model-group.ts'), { force: true })
      nput('src/control/model-group/bad-parent.ts', "import { coreValue } from '../core.ts'\nexport const leaked = coreValue\n")
      check('matrix 模型组：反向引父层报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('bad-parent.ts') && p.includes('不得反向引用父层')))
      rmSync(join(ngtmp, 'src/control/model-group/bad-parent.ts'), { force: true })
      nput('src/control/policy-management/bad-parent.ts', "import { controlValue } from '../index.ts'\nexport const leaked = controlValue\n")
      check('matrix 策略管理：反向引父层报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('策略管理隔离') && p.includes('bad-parent.ts') && p.includes('不得反向引用父层')))
      rmSync(join(ngtmp, 'src/control/policy-management/bad-parent.ts'), { force: true })
      nput('src/control/write-kernel/bad-model-group.ts', "import { modelGroupValue } from '../model-group/index.ts'\nexport const leaked = modelGroupValue\n")
      check('matrix 写内核：引模型组子层报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('写内核隔离') && p.includes('bad-model-group.ts') && p.includes('不得引用模型组子层')))
      rmSync(join(ngtmp, 'src/control/write-kernel/bad-model-group.ts'), { force: true })
      nput('src/control/registry-relation.ts', "import { groupReadValue } from './model-group/read.ts'\nimport { policyValue } from './policy-management/index.ts'\nexport const relationValue = groupReadValue + policyValue\n")
      check('matrix 关系投影：引 policy-management 报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/registry-relation.ts:2') && p.includes('关系/投影层不得引用写内核/策略管理子层')))
      nput('src/control/registry-relation.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const relationValue = groupReadValue\n")
      nput('src/control/prompt-lineage.ts', "import { groupReadValue } from './model-group/read.ts'\nimport { kernelValue } from './write-kernel/index.ts'\nexport const lineageValue = groupReadValue + kernelValue\n")
      check('matrix 关系投影：引 write-kernel 报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/prompt-lineage.ts:2') && p.includes('关系/投影层不得引用写内核/策略管理子层')))
      nput('src/control/prompt-lineage.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const lineageValue = groupReadValue\n")
      nput('src/control/read-manifest.ts', "import { kernelValue } from './write-kernel/index.ts'\nexport const manifestValue = kernelValue\n")
      check('matrix 关系投影：read-manifest 引 write-kernel 报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/read-manifest.ts:1') && p.includes('关系/投影层不得引用写内核/策略管理子层')))
      nput('src/control/read-manifest.ts', "import { policyValue } from './policy-management/index.ts'\nexport const manifestValue = policyValue\n")
      check('matrix 关系投影：read-manifest 引 policy-management 报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/read-manifest.ts:1') && p.includes('关系/投影层不得引用写内核/策略管理子层')))
      nput('src/control/read-manifest.ts', "import { coreValue } from './core.ts'\nexport const manifestValue = coreValue\n")
      check('matrix 关系投影：read-manifest 引父层写面报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/read-manifest.ts:1') && p.includes('关系/投影层不得运行期引用父层写面')))
      nput('src/control/read-manifest.ts', "import { groupReadValue } from './model-group/group-read.ts'\nexport const manifestValue = groupReadValue\n")
      check('matrix 关系投影：read-manifest 引模型组非纯读入口报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/read-manifest.ts:1') && p.includes('关系/投影层只可消费模型组纯读窄入口')))
      nput('src/control/read-manifest.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const manifestValue = groupReadValue\n")
      nput('src/control/registry-view.ts', "import { modelGroupValue } from './model-group/index.ts'\nexport const viewValue = modelGroupValue\n")
      check('matrix 关系投影：只可消费模型组纯读窄入口（引公共入口报错）', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('src/control/registry-view.ts:1') && p.includes('关系/投影层只可消费模型组纯读窄入口')))
      nput('src/control/registry-view.ts', "import { groupReadValue } from './model-group/read.ts'\nexport const viewValue = groupReadValue\n")
      nput('src/control/client-contract/runtime-reader.ts', "import { groupReadValue } from '../model-group/read.ts'\nexport const runtimeValue = groupReadValue\n")
      check('matrix 客户端合同：运行期引模型组纯读模块被拒（仅 typeEntries 放开）', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('runtime-reader.ts') && (p.includes('越层') || p.includes('browserSafe'))))
      rmSync(join(ngtmp, 'src/control/client-contract/runtime-reader.ts'), { force: true })
      nput('src/control/client-contract/runtime-write-reader.ts', "import { groupWriteValue } from '../model-group/group-write-contract.ts'\nexport const runtimeWriteValue = groupWriteValue\n")
      check('matrix 客户端合同：运行期引模型组组写纯类型模块被拒（仅 typeEntries 放开）', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('runtime-write-reader.ts') && (p.includes('越层') || p.includes('browserSafe'))))
      rmSync(join(ngtmp, 'src/control/client-contract/runtime-write-reader.ts'), { force: true })
      nput('src/control/model-group/group-availability-write.ts', "import { relationValue } from '../registry-relation.ts'\nexport const availabilityValue = relationValue\n")
      check('matrix 模型组：可用性写面反向引关系投影报隔离违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.some((p) => p.includes('模型组隔离') && p.includes('group-availability-write.ts') && p.includes('不得反向引用父层')))
      rmSync(join(ngtmp, 'src/control/model-group/group-availability-write.ts'), { force: true })
      check('matrix 模型组：恢复后合成树零违规', analyzeImportMatrix(ngtmp, { layers: modelGroupLayers }).problems.length === 0)
    } finally {
      rmSync(ngtmp, { recursive: true, force: true })
    }

    // #310：control 根目录责任制守卫（18 文件白名单）正负例。
    check('matrix control 根目录白名单：恰好 18 个责任文件', CONTROL_ROOT_ALLOWED_FILES.size === 18)
    const rtmp = mkdtempSync(join(tmpdir(), 'check-matrix-control-root-'))
    try {
      const rput = (file, content) => {
        mkdirSync(dirname(join(rtmp, file)), { recursive: true })
        writeFileSync(join(rtmp, file), content)
      }
      rput('src/control/index.ts', 'export const controlEntry = 1\n')
      rput('src/control/core.ts', 'export const controlCore = 1\n')
      rput('src/control/model-group/rogue.ts', 'export const subpackageFile = 1\n')
      check('matrix control 根目录白名单：白名单直属文件与子包内文件正例零违规', analyzeImportMatrix(rtmp).problems.length === 0)
      rput('src/control/rogue.ts', 'export const leaked = 1\n')
      const rootProblems = analyzeImportMatrix(rtmp).problems
      check('matrix control 根目录白名单：未知直属文件报错并提示进子包目录', rootProblems.some((p) => p.includes('control 根目录责任制') && p.includes('src/control/rogue.ts') && p.includes('CONTROL_ROOT_ALLOWED_FILES') && p.includes('子包目录')))
    } finally {
      rmSync(rtmp, { recursive: true, force: true })
    }

    check('matrix 真实仓库：control 零类型环与调用合同方向守卫关闭发现面空转', analyzeImportMatrix().problems.length === 0)

    // ui-copy 守卫（票 96）：输出位的字面量必须键化，中英文一视同仁；
    // 判据与键提取器共用一次遍历，闸门是计数棘轮，发现面空转必须报错。
    const utmp = mkdtempSync(join(tmpdir(), 'check-ui-copy-'))
    try {
      const uput = (file, content) => {
        mkdirSync(dirname(join(utmp, file)), { recursive: true })
        writeFileSync(join(utmp, file), content)
      }
      const ui = (text) => analyzeUiCopy('memory.tsx', text)
      const clean = (text) => ui(text).occurrences.length === 0
      const TEMPLATE_COUNT = 'h(\'span\', null, `共 ${n} 条`)\n'

      // 裁决 #91 的 20 条是**实测起点，不是永远 20**：#107 按实测补了
      // notes（PromptPreviewResponse.notes 的内联数组）与 reason（拒绝语散文）。
      // sideEffects 故意不收——本仓只有一处跨文件 const 引用，同文件数据流看不见。
      check('ui-copy 属性表 22 条（#107 在 #91 的 20 条上补 notes / reason）', TEXTY_ATTRIBUTES.size === 22)
      check('ui-copy 属性表收 notes 与 reason', TEXTY_ATTRIBUTES.has('notes') && TEXTY_ATTRIBUTES.has('reason'))
      check('ui-copy 属性表故意不收 sideEffects（跨文件引用，同文件数据流看不见）', !TEXTY_ATTRIBUTES.has('sideEffects'))
      // 三条必须有的牙：英文 UI 文案、中文 UI 文案、键化后放行。
      check('ui-copy 英文 UI 文案必须被抓', ui("h('button', null, 'Save')\n").occurrences.some((o) => o.text === 'Save'))
      check('ui-copy 中文 UI 文案必须被抓', ui("h('span', null, '保存')\n").occurrences.some((o) => o.text === '保存'))
      check('ui-copy 已键化的调用放行', clean("h('span', null, t('panel.registry.title'))\n"))
      check('ui-copy 模板串整串计一条', ui(TEMPLATE_COUNT).occurrences.length === 1)
      check('ui-copy 模板串里的一个汉字也算有词', ui(TEMPLATE_COUNT).occurrences[0]?.text.includes('条') === true)
      // 五类输出位各来一发。
      check('ui-copy h() 第 3 参起是输出位', ui("h('div', null, '保存', '取消')\n").occurrences.length === 2)
      check('ui-copy h() props 的 texty 属性是输出位', ui("h('input', { placeholder: '搜索' })\n").occurrences.some((o) => o.text === '搜索'))
      check('ui-copy 任意位置对象的 texty 属性是输出位', ui("const x = { title: '模型关联' }\n").occurrences.some((o) => o.text === '模型关联'))
      check('ui-copy textContent 赋值是输出位', ui("node.textContent = '未保存'\n").occurrences.some((o) => o.text === '未保存'))
      check('ui-copy setAttribute 是输出位', ui("node.setAttribute('aria-label', '保存')\n").occurrences.some((o) => o.text === '保存'))
      // 不误报：类名、对象键名、import 说明符、注释、比较操作数。
      check('ui-copy className 不误报', clean("h('div', { className: 'agent-row selected' })\n"))
      check('ui-copy 对象键名不误报', clean("const x = { 'data-agent': agent.agentName }\n"))
      check('ui-copy import 说明符不误报', clean("import { evaluateAgentQuery } from '../../../control/index.ts'\n"))
      check('ui-copy 注释不误报', clean('// 保存状态：未保存时追加保存/回退按钮\nexport const a = 1\n'))
      check('ui-copy 比较操作数不误报', clean("const isAsc = direction === 'asc'\n"))
      // 三元判别式不误判：只有两个分支算文案。
      check('ui-copy 三元只抓两个分支、不抓判别式', ui("h('span', null, direction === 'asc' ? '升序' : '降序')\n").occurrences.length === 2)
      check('ui-copy 三元判别式本身不算文案', clean("h('span', null, direction === 'asc' ? a : b)\n"))
      // 常量表盲区：经变量才上屏的文案。
      check('ui-copy 常量表属性取值被抓（对象）', ui("const SORT_LABEL = { name: '名称' }\nh('div', null, SORT_LABEL.name)\n").occurrences.some((o) => o.text === '名称'))
      check('ui-copy 常量表下标取值被抓（记录）', ui("const SORT_LABEL = { name: '名称' }\nh('div', null, SORT_LABEL[sort])\n").occurrences.some((o) => o.text === '名称'))
      check('ui-copy 常量表下标取值被抓（数组元素）', ui("const SPACES = [{ label: '合并' }]\nh('div', null, SPACES[0].label)\n").occurrences.some((o) => o.text === '合并'))
      check('ui-copy 常量表没上屏就不算（不当死代码告警）', clean("const SORT_LABEL = { name: '名称' }\n"))
      check('ui-copy 常量表经函数返回再上屏被抓', ui("function emptyCopy() { return { title: '工作区层不可用' } }\nh('div', null, emptyCopy().title)\n").occurrences.some((o) => o.text === '工作区层不可用'))
      // 协议面按函数形状豁免（不按文件路径）。
      check('ui-copy fail() 第 3 参按形状豁免', clean("function fail(status, code, message) { return { status, code, message } }\nfail(400, 'invalid-request', 'request body is required')\n"))
      check('ui-copy 形状不同（texty 参数换位）就照常拦', ui("function emit(message, status) { return 1 }\nemit('保存', 400)\n").occurrences.some((o) => o.text === '保存'))
      check('ui-copy 同名函数但参数名不是 message 不豁免', ui("function fail(status, code, detail) { return 1 }\nfail(400, 'x', '请求体缺失')\n").occurrences.some((o) => o.text === '请求体缺失'))
      // 伴生键豁免（#107）：对象里带**可读**的 messageKey / textKey 时，
      // message / reason / text 是「已键化且按 ADR-0010 必须留着的兜底」，不计入。
      check('ui-copy 带 messageKey 字面量的兜底原文不计数', clean("const x = { message: '工作区列表不可用', messageKey: 'scope.notice.listUnavailable' }\n"))
      check('ui-copy 带 textKey 字面量的兜底原文不计数（#108 的 ScopeNotice 形状）', clean("const x = { text: '工作区列表不可用', textKey: 'scope.notice.listUnavailable' }\n"))
      check('ui-copy 空串键等于没有键，照常计数', ui("const x = { message: '工作区列表不可用', messageKey: '' }\n").occurrences.some((o) => o.text === '工作区列表不可用'))
      check('ui-copy 变量键读不到值，照常计数', ui("const k = 'a.b'\nconst x = { message: '工作区列表不可用', messageKey: k }\n").occurrences.some((o) => o.text === '工作区列表不可用'))
      check('ui-copy 调用结果键读不到值，照常计数', ui("const x = { message: '工作区列表不可用', messageKey: pick() }\n").occurrences.some((o) => o.text === '工作区列表不可用'))
      check('ui-copy 三元两支都是字面量的键可读，豁免', clean("const x = { message: '工作区列表不可用', messageKey: c ? 'a.b' : 'a.c' }\n"))
      // 类型断言要穿透（#109 实测的边界）：`'a.b' as const` 的值仍然是那个字面量。
      // 不穿透的后果是「写得越严谨，豁免越失效」——#109 的两处条件展开加 as const
      // 之后基线多出 2 处，改成模块常量才回到预期。
      check('ui-copy as const 键仍可读，豁免', clean("const x = { message: '工作区列表不可用', messageKey: 'a.b' as const }\n"))
      check('ui-copy satisfies 键仍可读，豁免', clean("const x = { message: '工作区列表不可用', messageKey: 'a.b' as const satisfies string }\n"))
      check('ui-copy as const 包住空串仍等于没有键，照常计数', ui("const x = { message: '工作区列表不可用', messageKey: '' as const }\n").occurrences.some((o) => o.text === '工作区列表不可用'))
      check('ui-copy as const 包住变量仍读不到值，照常计数', ui("const x = { message: '工作区列表不可用', messageKey: k as const }\n").occurrences.some((o) => o.text === '工作区列表不可用'))
      // 伴生键豁免要抬到**函数参数**层：`reject(code, messageKey, params, message)`
      // 的参数在体内被塞进带键的对象，调用点那处也是已键化的兜底。
      check(
        'ui-copy 参数流进带键对象时，调用点字面量豁免',
        clean("function reject(code, messageKey, params, message) { return { code, message, messageKey, params } }\nreject('x', 'diagnostic.write.a.b', {}, 'edit names agent \"\" but the document is \"\"')\n"),
      )
      check(
        'ui-copy 同上但调用点传变量键，照常计数',
        ui("function reject(code, messageKey, params, message) { return { code, message, messageKey, params } }\nconst K = 'diagnostic.write.a.b'\nreject('x', K, {}, 'edit names agent \"\" but the document is \"\"')\n").occurrences.length === 1,
      )
      check(
        'ui-copy 可选键参数没传时不豁免（没有键可读）',
        ui("function refusal(code, message, wire) { return { code, message, ...wire } }\nrefusal('invalid-content', 'layer file does not parse, refusing to edit it')\n").occurrences.some((o) => o.text.startsWith('layer file does not parse')),
      )
      // 纯助手返回通道（#107(a)）：`h('span', null, helper(x))` 里 helper 的 return 字面量。
      check(
        'ui-copy 纯助手 return 的字面量被计入',
        ui("function kindNoun(kind) { return kind === 'alias' ? '别名' : '模型条目' }\nh('span', null, kindNoun(row.kind))\n").occurrences.length === 2,
      )
      check(
        'ui-copy texty 属性值是纯助手调用时也计入',
        ui("function promptPathLabel(card) { return '提示词路径' }\nh('div', { title: promptPathLabel(card) }, 'x')\n").occurrences.some((o) => o.text === '提示词路径'),
      )
      check(
        'ui-copy 助手调助手（两层）仍能解析',
        ui("function inner() { return '内层文案' }\nfunction outer() { return inner() }\nh('span', null, outer())\n").occurrences.some((o) => o.text === '内层文案'),
      )
      check(
        'ui-copy 助手自调不会无限递归（环保护）',
        (() => {
          const result = analyzeUiCopy('memory.ts', "function loop() { return loop() }\nh('span', null, loop())\n")
          return result.occurrences.length === 0
        })(),
      )
      check(
        'ui-copy 组件不算纯助手（函数体含 h()，不展开 return）',
        (() => {
          // 组件里 `h()` 的子节点本来就由 h() 分支计入；若把组件当助手展开它的
          // return，子树会被再数一遍。这里用「组件里有一处早退字面量」来观察：
          // 组件被正确排除时它不出条，被误当助手时会出现 `Widget() return`。
          const result = analyzeUiCopy('memory.tsx', "function Widget(p) { if (p.x) return '组件早退文案'; return h('div') }\nfunction helper() { return '助手文案' }\nh('div', null, Widget(p), helper())\n")
          const returnReasons = result.occurrences.filter((o) => o.reason.endsWith('() return')).map((o) => o.reason)
          return returnReasons.length === 1 && returnReasons[0] === 'helper() return'
        })(),
      )
      check(
        'ui-copy 机器值（reason 的单小写标识符）不计数',
        clean("const x = { kind: 'missing', path: '/a', reason: 'absent' }\n"),
      )
      check(
        'ui-copy reason 是散文时照常计数',
        ui("const x = { kind: 'refusal', reason: 'field \"spawn\" must be spawn or fork, got: x' }\n").occurrences.some((o) => o.reason === 'reason property'),
      )

      // 提取器与守卫同一份遍历：键清单与「已键化」判据同一个函数。
      const extracted = extractKeys([{ file: 'memory.tsx', text: "h('span', null, t('panel.registry.title'))\nt('panel.registry.title')\n" }])
      check('提取器抽出键并去重合并', extracted.keys.length === 1 && extracted.keys[0][0] === 'panel.registry.title' && extracted.keys[0][1].length === 2)
      check('提取器把非字面量实参记为动态键', extractKeys([{ file: 'memory.tsx', text: 't(KEY)\n' }]).dynamic.length === 1)
      // 两条合法但非字面的写法（合并 #95 时真仓同时出现）：三元两支与表格遍历。
      const conditionalKeys = extractKeys([{ file: 'memory.tsx', text: "t(open ? 'panel.a.x' : 'panel.a.y')\n" }])
      check('提取器解开三元两支的键', conditionalKeys.keys.length === 2 && conditionalKeys.dynamic.length === 0)
      const tableKeys = extractKeys([{
        file: 'memory.tsx',
        text: "const TABS = [{ id: 'a', key: 'panel.tab.a' }, { id: 'b', key: 'panel.tab.b' }]\nTABS.map((tab) => t(tab.key))\n",
      }])
      check('提取器解开表格遍历的键', tableKeys.keys.length === 2 && tableKeys.keys.every(([key]) => key.startsWith('panel.tab.')))
      check('提取器解不开的表格属性仍记动态键', extractKeys([{ file: 'memory.tsx', text: 'TABS.map((tab) => t(tab.other))\n' }]).dynamic.length === 1)
      check('提取器与守卫共用判据（已键化处守卫不出条）', clean("h('span', null, t('panel.registry.title'))\n"))

      // 闸门：基线外新文件必须 0、基线内只许降、发现面空转必须报错。
      uput('src/client/a.tsx', "export const a = h('span', null, '保存')\n")
      const scanOne = () => {
        const files = ['src/client/a.tsx']
        const occurrences = []
        const entries = new Map()
        for (const file of files) {
          const result = analyzeUiCopy(file, readFileSync(join(utmp, file), 'utf8'))
          for (const occurrence of result.occurrences) occurrences.push({ file, ...occurrence })
          entries.set(file, [...new Set(result.occurrences.map((occurrence) => occurrence.text))])
        }
        // `dictionaryKeys: []` = 空字典：交叉核对不产生孤儿键（票 #111 之后
        // `judgeUiCopy` 要求这个字段在场，缺席会被判成「交叉核对空转」）。
        return { files: files.length, occurrences, entries, keys: [], dynamicKeys: [], forwardedKeys: [], dictionaryKeys: [], translators: 0, elementFactories: 0 }
      }
      const one = scanOne()
      check('ui-copy 基线外新文件必须报错', judgeUiCopy(one, { scope: 'all', total: 1, files: {} }, { minimumFiles: 1 }).problems.some((problem) => problem.text.includes('基线外新文件')))
      check('ui-copy 基线内不许升', judgeUiCopy(one, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 0 } }, { minimumFiles: 1 }).problems.some((problem) => problem.text.includes('基线回退')))
      check('ui-copy 基线内不升就放行', judgeUiCopy(one, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).problems.length === 0)
      check('ui-copy 总数回退要报错', judgeUiCopy(one, { scope: 'all', total: 0, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).problems.some((problem) => problem.text.includes('基线总数回退')))
      check('ui-copy 发现面空转必须报错（文件数低于下限）', judgeUiCopy(one, { scope: 'all', total: 1, files: {} }, { minimumFiles: 99 }).problems.some((problem) => problem.text.includes('发现面空转')))
      check('ui-copy 动态键要报错', judgeUiCopy({ ...one, dynamicKeys: ['memory.tsx:1 t(KEY)'] }, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).problems.some((problem) => problem.text.includes('动态键')))
      check('ui-copy 键形不合规要报错', judgeUiCopy({ ...one, keys: [['Not_A_Key', ['memory.tsx:1']]] }, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).problems.some((problem) => problem.text.includes('键形不合规')))
      check('ui-copy 合规键不报错', judgeUiCopy({ ...one, keys: [['panel.registry.title', ['memory.tsx:1']]] }, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).problems.length === 0)
      check('ui-copy 界面翼范围只算 UI 翼', judgeUiCopy(one, { scope: 'ui', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 }).wings.server === 0)
      const built = buildBaseline(one, { scope: 'ui' })
      check('ui-copy 基线生成器按文件计处数', built.total === 1 && built.files['src/client/a.tsx'] === 1 && built.wings.ui === 1)

      // #107(c)：计数单位是**处**，不是「不同文案」。同一句写三遍必须记三处——
      // 按文本去重会让复制粘贴完全无声，那正是这条要关掉的失败。
      uput('src/client/b.tsx', "export const b = h('span', null, '可用')\nexport const c = h('span', null, '可用')\nexport const d = h('span', null, '可用')\n")
      const scanRepeated = collectUiCopy(utmp, ['src/client/b.tsx'])
      check('ui-copy 同一句写三遍计三处（不再按文本去重）', scanRepeated.occurrences.length === 3 && scanRepeated.entries.get('src/client/b.tsx').length === 3)
      check('ui-copy 基线按处数写，重复不折', buildBaseline(scanRepeated, { scope: 'ui' }).files['src/client/b.tsx'] === 3)
      check(
        'ui-copy 复制一份已有文案会顶破基线（复制粘贴必须被抓）',
        judgeUiCopy(scanRepeated, { scope: 'all', total: 1, files: { 'src/client/b.tsx': 1 } }, { minimumFiles: 1 })
          .problems.some((problem) => problem.text.includes('从 1 处升到 3 处')),
      )

      // ── JSX 一等支持（票 #111）────────────────────────────────────────
      // 四个验收探针：JSX 写法与 h() 等价写法**同判据**（同一段文本、同一处数）。
      // 断言的左边是 JSX 的结果、右边是 h() 的结果，形状相同才算过——这样
      // 「JSX 分支写歪了但碰巧也报了一条」骗不过去。
      const probePair = (jsx, hform) => {
        const a = analyzeUiCopy('probe.tsx', `${jsx}\n`)
        const b = analyzeUiCopy('probe.ts', `${hform}\n`)
        return {
          a,
          b,
          same: JSON.stringify(a.occurrences.map((o) => o.text).sort()) === JSON.stringify(b.occurrences.map((o) => o.text).sort()),
        }
      }
      const textProbe = probePair('<div>模型关联</div>', "h('div', null, '模型关联')")
      check('JSX 文本子节点是输出位，且与 h() 子节点同判据', textProbe.same && textProbe.a.occurrences.length === 1 && textProbe.a.occurrences[0].reason === 'JSX text')
      const titleProbe = probePair('<span title="模型关联" />', "h('span', { title: '模型关联' })")
      check('JSX texty 属性（字符串字面量）是输出位，且与 h() props 同判据', titleProbe.same && titleProbe.a.occurrences.length === 1)
      const ariaProbe = probePair('<span aria-label="模型关联" />', "h('span', { 'aria-label': '模型关联' })")
      check('JSX aria-label 是输出位（属性白名单在 JSX 侧同样生效）', ariaProbe.same && ariaProbe.a.occurrences.length === 1)
      const ternaryProbe = probePair('<span>{p.x ? "模型关联" : "系统提示词"}</span>', "h('span', null, p.x ? '模型关联' : '系统提示词')")
      check('JSX 表达式容器里的三元两支都是输出位', ternaryProbe.same && ternaryProbe.a.occurrences.length === 2)
      check('JSX 表达式容器里的 && 右支是输出位', ui('<span>{p.x && "模型关联"}</span>\n').occurrences.length === 1)
      check('JSX 表达式容器里的模板串是输出位', ui('<span>{`共 ${n} 条`}</span>\n').occurrences.some((o) => o.text.includes('条')))
      check('JSX 表达式容器里的 t() 放行', clean("<span>{t('panel.title')}</span>\n"))
      check('JSX 纯空白文本子节点不算文案', clean('<div>\n  <span />\n</div>\n'))
      check('JSX className 不误报', clean('<div className="agent-row selected" />\n'))
      check('JSX texty 属性的表达式容器也走判据', ui("<span title={cond ? '模型关联' : '系统提示词'} />\n").occurrences.length === 2)
      check('JSX 属性里的 t() 也算 translator 调用', ui("<span onClick={() => t('panel.refresh.label')}>x</span>\n").keys.length === 1)
      const placeholderProbe = probePair("<input placeholder={'搜索'} />", "h('input', { placeholder: '搜索' })")
      check('JSX texty 属性的 {表达式} 容器（placeholder）是输出位，与 h() 同判据', placeholderProbe.same && placeholderProbe.a.occurrences.length === 1)
      // 键提取器：`k` 是键化原语的座位名，`key` 是 React 的列表身份，两者不能混。
      const jsxKeyScan = analyzeUiCopy('probe.tsx', 'const a = <T k="panel.editor.noDirty" />\nconst b = <T k={\'panel.editor.saveAll\'} />\nconst c = <li key="not-a-key" />\n')
      check('提取器认得 <T k="…" /> 的键', jsxKeyScan.keys.some((entry) => entry.key === 'panel.editor.noDirty'))
      check('提取器认得 k={"…"} 的键', jsxKeyScan.keys.some((entry) => entry.key === 'panel.editor.saveAll'))
      check('React 的 key 属性不进键清单（key ≠ k）', !jsxKeyScan.keys.some((entry) => entry.key === 'not-a-key'))
      check('k={非参数变量} 记动态键', analyzeUiCopy('probe.tsx', '<T k={key} />\n').dynamicKeys.length === 1)
      // 参数形式走的是**转发通道**（键值在调用点），不是动态键——文档口径以实测为准。
      const jsxKeyForwarded = analyzeUiCopy('probe.tsx', 'function view(t, k) { return <T k={k} /> }\n')
      check('k={最内层函数参数} 记转发键、不记动态键', jsxKeyForwarded.forwardedKeys.length === 1 && jsxKeyForwarded.dynamicKeys.length === 0)
      check('k 的值不再被当成硬编码文案', analyzeUiCopy('probe.tsx', 'const a = <T k="panel.editor.noDirty" />\n').occurrences.length === 0)

      // ── 复查缺陷 1 / 2（#110 / #111 复查）：属性容器判据与 h() 同、伴生键豁免 ──
      // 属性位置与子节点位置判据不同：属性位置只有 TEXTY_ATTRIBUTES 是输出位。
      const classNamePair = probePair(
        "<div className={c ? 'agent-row' : 'agent-row selected'} />",
        "h('div', { className: c ? 'agent-row' : 'agent-row selected' })",
      )
      check('JSX 非 texty 属性（className 三元）不是输出位，且与 h() 同判据（各 0 处）', classNamePair.same && classNamePair.a.occurrences.length === 0 && classNamePair.b.occurrences.length === 0)
      const onClickLiteral = probePair(
        "<button onClick={c ? 'agent-row' : 'x'} />",
        "h('button', { onClick: c ? 'agent-row' : 'x' })",
      )
      check('JSX onClick 表达式容器不是输出位，与 h() 同判据（各 0 处）', onClickLiteral.same && onClickLiteral.a.occurrences.length === 0)
      // 子节点位置的表达式容器照旧拦：不能为了修属性判据把这条一起改掉。
      check('JSX 子节点表达式容器仍拦（修属性判据不放松子节点）', ui("<span>{p.x ? '模型关联' : '系统提示词'}</span>\n").occurrences.length === 2)
      // 伴生键豁免在 JSX 侧同样生效：兄弟属性看同一张 JsxAttributes。
      const jsxCompanion = probePair("<X message='编辑被拒' messageKey='a.b' />", "h(X, { message: '编辑被拒', messageKey: 'a.b' })")
      check('JSX 带 messageKey 兄弟属性的兜底原文不计数（与 h() 同判据）', jsxCompanion.same && jsxCompanion.a.occurrences.length === 0 && jsxCompanion.b.occurrences.length === 0)
      check('JSX 空串键等于没有键，照常计数', ui("<X message='编辑被拒' messageKey='' />\n").occurrences.length === 1)
      check('JSX 变量键读不到值，照常计数', ui("<X message='编辑被拒' messageKey={k} />\n").occurrences.length === 1)
      check('JSX as const 键仍可读，豁免', clean("<X message='编辑被拒' messageKey={'a.b' as const} />\n"))
      check('JSX 兄弟属性名不是键时照常计数', ui("<X message='编辑被拒' other='a.b' />\n").occurrences.length === 1)
      check('JSX 机器值（reason 的单小写标识符）不计数', clean('<X reason="absent" />\n'))
      check('JSX 与 h() 的机器值判据一致', probePair('<X reason="absent" />', "h(X, { reason: 'absent' })").a.occurrences.length === 0)
      check('JSX 属性值里的 t() 仍放行且进键清单', (() => {
        const scan = analyzeUiCopy('probe.tsx', "<button onClick={() => t('panel.editor.saveAll')} />\n")
        return scan.occurrences.length === 0 && scan.keys.length === 1
      })())

      // ── 键转发通道（票 #111）──────────────────────────────────────────
      // 一边放行：参数转发（函数把它没有自造的键转出去）。
      // 一边仍然拦：非参数的变量 / 调用结果 / 对象属性。
      const forwardParam = analyzeUiCopy('probe.tsx', 'function translate(t, k) { return t(k as PlainKeys) }\n')
      check('键转发：t(参数 as 类型) 记为转发键、不记动态键', forwardParam.forwardedKeys.length === 1 && forwardParam.forwardedKeys[0].key === 'k' && forwardParam.dynamicKeys.length === 0)
      check('键转发：转发键不进键清单（键值在调用点）', forwardParam.keys.length === 0)
      check('键转发：穿透括号 / ! / satisfies 后仍是参数才放行', analyzeUiCopy('probe.tsx', 'function f(t, k) { return t((k as X)! satisfies Y) }\n').forwardedKeys.length === 1)
      check('键转发：非参数变量仍记动态键', analyzeUiCopy('probe.tsx', "const K = 'a.b'\nt(K)\n").dynamicKeys.length === 1)
      check('键转发：调用结果仍记动态键', analyzeUiCopy('probe.tsx', 't(pick())\n').dynamicKeys.length === 1)
      check('键转发：对象属性仍记动态键', analyzeUiCopy('probe.tsx', 't(copy.title)\n').dynamicKeys.length === 1)
      check(
        '键转发：标识符是**外层**函数的参数时不算（只看最内层封闭函数）',
        analyzeUiCopy('probe.tsx', 'function outer(t, k) { return () => t(k) }\n').dynamicKeys.length === 1,
      )
      check(
        '键转发：同名但并非参数的标识符（函数体内重新声明）仍记动态键',
        analyzeUiCopy('probe.tsx', 'function f(t) { const k = pick(); return t(k) }\n').dynamicKeys.length === 1,
      )

      // ── 交叉核对（票 #111）：字典键集必须是提取器键集的子集 ────────────
      check('字典键提取穿透 as const', JSON.stringify(extractDictionaryKeys('zh.ts', `export const ${DICTIONARY_EXPORT} = { 'a.b': '甲', 'a.c': '乙' } as const\n`)) === JSON.stringify(['a.b', 'a.c']))
      check('字典键提取穿透 satisfies / 括号', extractDictionaryKeys('zh.ts', `export const ${DICTIONARY_EXPORT} = ({ 'a.b': '甲' } satisfies Record<string, string>)\n`).length === 1)
      check('字典键提取只认顶层导出名', extractDictionaryKeys('zh.ts', "export const other = { 'a.b': '甲' }\n").length === 0)
      check('字典键提取支持默认导出 as const', JSON.stringify(extractDictionaryKeys('zh.ts', "export default { 'a.b': '甲', 'a.c': '乙' } as const\n")) === JSON.stringify(['a.b', 'a.c']))
      check('字典键提取支持默认导出 satisfies / 括号', extractDictionaryKeys('zh.ts', "export default ({ 'a.b': '甲' } satisfies Record<string, string>)\n").length === 1)
      check('字典键提取不认命名导出 default 别名', extractDictionaryKeys('zh.ts', "const dict = { 'a.b': '甲' }\nexport { dict as default }\n").length === 0)
      const crossOk = judgeUiCopy(
        { ...one, keys: [['a.b', ['m.ts:1']]], dictionaryKeys: ['a.b'] },
        { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } },
        { minimumFiles: 1 },
      )
      check('交叉核对：字典键全被引用时通过', crossOk.problems.length === 0)
      const crossMissing = judgeUiCopy(
        { ...one, keys: [['a.b', ['m.ts:1']]], dictionaryKeys: ['a.b', 'a.orphan'] },
        { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } },
        { minimumFiles: 1 },
      )
      check(
        '交叉核对：字典有键、代码里没有可提取的引用必须报错',
        crossMissing.problems.some((problem) => problem.text.includes('字典有键、代码里没有可提取的引用') && problem.text.includes('a.orphan')),
      )
      check(
        '交叉核对：只报缺的那条，不误报已引用的',
        crossMissing.problems.filter((problem) => problem.text.includes('字典有键')).length === 1,
      )
      check(
        '交叉核对：读不到字典必须报错（不能当作全被引用）',
        judgeUiCopy({ ...one, dictionaryKeys: null }, { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } }, { minimumFiles: 1 })
          .problems.some((problem) => problem.text.includes('交叉核对空转')),
      )
      check('交叉核对：转发键没人用字面量写时会以「字典有键」落网', judgeUiCopy(
        { ...one, keys: [], forwardedKeys: ['m.tsx:1 k'], dictionaryKeys: ['panel.editor.noDirty'] },
        { scope: 'all', total: 1, files: { 'src/client/a.tsx': 1 } },
        { minimumFiles: 1 },
      ).problems.some((problem) => problem.text.includes('panel.editor.noDirty')))
      check('契约闭集读取：DiagnosticKey + ScopeNoticeKey 展开为完整键集', (() => {
        const keys = readContractKeys()
        return keys.length === 91 && keys.includes('diagnostic.agent.invalidAgentName') && keys.includes('scopeNotice.projectRoot.path')
      })())
      check('字典读取：真实字典非空且键形合规', (() => {
        const keys = readDictionaryKeys()
        return keys !== null && keys.length > 0 && keys.every((key) => /^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/.test(key))
      })())
      check('字典读取：文件缺席时返回 null（判定侧会报空转）', readDictionaryKeys(join(utmp, 'nope')) === null)

      // ── h() 二等（票 #111）：判据一条都没放松 ─────────────────────────
      check('h() 判据不放松：子节点仍被拦', ui("h('div', null, '保存')\n").occurrences.length === 1)
      check('h() 判据不放松：props 的 texty 属性仍被拦', ui("h('input', { placeholder: '搜索' })\n").occurrences.length === 1)
      check('h() 计数只做统计、不参与判定（JSX 写法不计入）', (() => {
        const withH = analyzeUiCopy('probe.tsx', "h('div', null, t('panel.title'))\n")
        const withJsx = analyzeUiCopy('probe.tsx', "<div>{t('panel.title')}</div>\n")
        return withH.elementFactories === 1 && withJsx.elementFactories === 0
      })())
      // 原生 DOM 的 createElement 不是 React 元素工厂。误判的后果不只是统计虚高：
      // containsElementFactory 用它判「组件还是纯助手」，误判会让纯助手丢掉
      // 助手返回通道（票 #107），那条链上的文案从此不可见。
      check('元素工厂：document.createElement 不算（原生 DOM）', (() => {
        const dom = analyzeUiCopy('probe.ts', "const b = document.createElement('button')\n")
        const stub = analyzeUiCopy('probe.ts', "const b = documentStub.createElement('button')\n")
        return dom.elementFactories === 0 && stub.elementFactories === 0
      })())
      check('元素工厂：React.createElement 算（带接收者）', (() => {
        const named = analyzeUiCopy('probe.tsx', "import * as React from 'react'\nconst b = React.createElement('div', null)\n")
        return named.elementFactories === 1
      })())

      // 共享 AST 缓存（矩阵与 ui-copy 共用）：同名文件换了文本必须重新解析，不能串味。
      const cachedFirst = parseSourceFile('cache-probe.ts', "export const a = h('span', null, '保存')\n")
      const cachedAgain = parseSourceFile('cache-probe.ts', "export const a = h('span', null, '保存')\n")
      const cachedChanged = parseSourceFile('cache-probe.ts', "export const a = h('span', null, '取消')\n")
      check('parse-cache 同文本命中同一个 AST', cachedFirst === cachedAgain)
      check('parse-cache 换文本必须重新解析', cachedChanged !== cachedFirst && cachedChanged.text.includes('取消'))
    } finally {
      rmSync(utmp, { recursive: true, force: true })
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  // ── 文档守卫与基线（#144）──────────────────────────────────────────
  // 规格 §4 的四类坏样例（断链 / 漏登记 / 缺失小节 / 索引漂移）都要能被合成输入复现。
  const makeTree = (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    const put = (file, content) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), content)
    }
    return { dir, put }
  }
  const domainReadme = (domain, status = '状态：**写实**（2026-12-17）。', headings = ['## 职责', '## 概念地图', '## 心智模型与不变量', '## 何时用 / 何时不用', '## 公共入口与链接']) => [
    `# ${domain}`,
    '',
    status,
    '',
    headings.flatMap((heading) => [heading, '', 'x', '']).join('\n'),
  ].join('\n')

  // 文档链接：合法解析、代码块/外链/锚点不误报、断链与基线漂移必报。
  const linkTree = makeTree('check-doc-links-')
  try {
    const { dir: ldir, put } = linkTree
    put('README.md', '# root\n\n## Top\n\n[home](docs/README.md) [web](https://example.com) [anchor](#top)\n')
    put('docs/README.md', '# docs\n\n## Sec\n\n[home](../README.md)\n')
    put('docs/reference/topic.md', '# topic\n\n状态：**现行专题（2026-12-17）**。\n\n[home](../README.md) [frag](../README.md#sec)\n')
    put('docs/agents/note.md', '# note\n')
    put('docs/adr/0001-x.md', '# adr\n')
    put('docs/alpha/README.md', '# alpha\n')
    put('docs/learn/README.md', '# learn\n\n[home](../README.md)\n')
    put('docs/guides/quick-starts/start.md', '# start\n\n[learn](../../learn/README.md)\n')
    put('docs/research/r.md', '# r\n[broken](missing.md)\n')
    put('docs/archive/a.md', '# a\n[broken](missing.md)\n')
    put('src/alpha/index.ts', 'export const a = 1\n')
    put('src/alpha/AGENTS.md', '# guide\n[ref](../../docs/reference/topic.md)\n')
    put('.agents/skills/alpha/SKILL.md', '# alpha\n\n[ref](../../../docs/README.md)\n')
    const linksGood = analyzeDocLinks(ldir)
    check('doc-links：合法相对链接零问题，research / archive 冻结快照不扫', linksGood.problems.length === 0)
    check('doc-links：learn / guides 与项目 Skills 现行文档纳入扫描', linksGood.scanned.includes('docs/learn/README.md') && linksGood.scanned.includes('docs/guides/quick-starts/start.md') && linksGood.scanned.includes('.agents/skills/alpha/SKILL.md') && !linksGood.scanned.includes('docs/research/r.md'))
    check('doc-links：抽取链接时跳过围栏与行内代码（含多反引号）', extractMarkdownLinks('a [x](b.md) `[y](gone.md)` ``[`z`](../gone2.md)``\n```\n[z](gone2.md)\n```\n').map((l) => l.target).join(',') === 'b.md')
    check('doc-links：计数进入基线（version / command / values）', (() => {
      const built = docLinksGuard.buildBaseline(linksGood)
      return built.version === 1 && built.command === 'node scripts/check.mjs --write-doc-links-baseline'
        && built.values.files === linksGood.files && built.values.links === linksGood.links && built.values.links >= 4
    })())
    check('doc-links：基线缺失要报且指引重跑命令', docLinksGuard.judge(linksGood, null).problems.some((p) => p.includes('--write-doc-links-baseline')))
    check('doc-links：基线版本不符要报', docLinksGuard.judge(linksGood, { ...docLinksGuard.buildBaseline(linksGood), version: 99 }).problems.some((p) => p.includes('版本')))
    check('doc-links：基线漂移要报且指引重跑命令', (() => {
      const built = docLinksGuard.buildBaseline(linksGood)
      return docLinksGuard.judge(linksGood, { ...built, values: { ...built.values, links: built.values.links + 1 } }).problems
        .some((p) => p.includes('实测计数与基线不一致') && p.includes('--write-doc-links-baseline'))
    })())
    put('docs/reference/topic.md', '# topic\n\n状态：**现行专题（2026-12-17）**。\n\n断 [gone](../missing.md)\n')
    const linksBroken = analyzeDocLinks(ldir)
    check('doc-links：断链必报（规格 §4 断链样例）', linksBroken.problems.some((p) => p.includes('docs/reference/topic.md') && p.includes('../missing.md')))
    check('doc-links：heading 锚点收集（围栏内不算、重复标题编号）', (() => {
      const anchors = collectHeadingAnchors('# Top\n## Top\n```\n# NotAHeading\n```\n### `Code` 小节\n')
      return anchors.has('top') && anchors.has('top-1') && !anchors.has('notaheading') && anchors.has('code-小节')
    })())
    check('doc-links：页内断锚点必报', (() => {
      put('docs/reference/anchor.md', '# anchor\n\n[ok](#anchor) [bad](#missing)\n')
      return analyzeDocLinks(ldir).problems.some((p) => p.includes('断锚点') && p.includes('docs/reference/anchor.md') && p.includes('#missing'))
    })())
    check('doc-links：跨文件断锚点必报', (() => {
      put('docs/reference/anchor2.md', '# anchor2\n\n[bad](../README.md#nope)\n')
      return analyzeDocLinks(ldir).problems.some((p) => p.includes('断锚点') && p.includes('docs/reference/anchor2.md') && p.includes('../README.md#nope'))
    })())
    check('doc-links：learn / guides 里的断链同样必报', (() => {
      put('docs/learn/broken.md', '# broken\n\n[gone](../missing-learn.md)\n')
      return analyzeDocLinks(ldir).problems.some((p) => p.includes('断链') && p.includes('docs/learn/broken.md') && p.includes('../missing-learn.md'))
    })())
    check('doc-links：项目 Skills 里的断链同样必报', (() => {
      put('.agents/skills/broken/SKILL.md', '# broken\n\n[gone](../../../docs/missing.md)\n')
      return analyzeDocLinks(ldir).problems.some((p) => p.includes('断链') && p.includes('.agents/skills/broken/SKILL.md') && p.includes('../../../docs/missing.md'))
    })())

    // doc-guard harness：共享基线壳自身的判定、结果形状与 baseline 注入语义。
    const synthetic = defineDocGuard({
      kind: 'synthetic-guard',
      label: '合成守卫',
      baselinePath: 'synthetic-baseline.json',
      writeCommand: 'node scripts/check.mjs --write-synthetic-baseline',
      analyze: () => ({ count: 1, problems: [] }),
      measure: (scan) => ({ count: scan.count }),
      detail: ({ scan, problems }) => problems.length > 0 ? `${problems.length} 处问题` : `${scan.count} 项`,
      writeDetail: (scan) => `合成守卫基线已重写（${scan.count} 项）`,
    })
    const syntheticScan = synthetic.analyze(ldir)
    const syntheticBaseline = synthetic.buildBaseline(syntheticScan)
    check('doc-guard：基线带 version / command / values', syntheticBaseline.version === 1
      && syntheticBaseline.command === 'node scripts/check.mjs --write-synthetic-baseline'
      && syntheticBaseline.values.count === 1)
    check('doc-guard：基线缺失指引重跑命令', synthetic.judge(syntheticScan, null).problems.some((p) => p.includes('缺少合成守卫基线') && p.includes('--write-synthetic-baseline')))
    check('doc-guard：基线版本不符必报', synthetic.judge(syntheticScan, { ...syntheticBaseline, version: 99 }).problems.some((p) => p.includes('版本')))
    check('doc-guard：计数漂移指引重写基线', synthetic.judge(syntheticScan, { ...syntheticBaseline, values: { count: 2 } }).problems
      .some((p) => p.includes('实测计数与基线不一致') && p.includes('--write-synthetic-baseline')))
    check('doc-guard：run 返回 check 结果形状且通过时无错误', (() => {
      const result = synthetic.run({ root: ldir, baseline: syntheticBaseline })
      return result.kind === 'synthetic-guard' && result.status === 'ok' && result.detail === '1 项'
        && Array.isArray(result.problems) && result.problems.length === 0
        && Array.isArray(result.errors) && result.errors.length === 0
    })())
    check('doc-guard：run 失败时 problems 带 kind、errors 带 ✗ 前缀', (() => {
      const result = synthetic.run({ root: ldir, baseline: { ...syntheticBaseline, values: { count: 2 } } })
      return result.status === 'fail' && result.problems.length === 1 && result.problems[0].kind === 'synthetic-guard'
        && result.errors.length === 1 && result.errors[0].includes('✗') && result.errors[0].includes('实测计数与基线不一致')
    })())
    check('doc-guard：run 显式 baseline:null 视为缺失且不回退读盘', (() => {
      put('synthetic-baseline.json', JSON.stringify(syntheticBaseline))
      const result = synthetic.run({ root: ldir, baseline: null })
      return result.status === 'fail' && result.problems.some((problem) => problem.text.includes('缺少合成守卫基线'))
    })())
    check('doc-guard：run 默认从磁盘读基线并判定通过', synthetic.run({ root: ldir }).status === 'ok')
  } finally {
    rmSync(linkTree.dir, { recursive: true, force: true })
  }

  // 领域文档：src ↔ docs 双向、能力域表行集/链接/状态一致、基线漂移。
  const domainTree = makeTree('check-doc-domains-')
  try {
    const { dir: ddir, put } = domainTree
    const indexRow = (domain, status = '写实', link = `${domain}/README.md`) => `| ${domain} | ${status} | \`src/${domain}/index.ts\` | 职责 | [${domain}/README.md](${link}) |`
    const writeIndex = (...rows) => put('docs/README.md', `# docs\n\n## 能力域\n\n| 能力域 | 状态 | 公共入口 | 一句职责 | 文档 |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`)
    put('src/alpha/index.ts', 'export const a = 1\n')
    put('docs/alpha/README.md', domainReadme('alpha'))
    put('docs/learn/README.md', '# learn\n')
    put('docs/guides/quick-starts/start.md', '# start\n')
    writeIndex(indexRow('alpha'))
    const domainsGood = analyzeDocDomains(ddir)
    check('doc-domains：双向齐备且索引一致零问题', domainsGood.problems.length === 0 && domainsGood.counts.indexRows === 1)
    check('doc-domains：learn / guides 不算能力域', !domainsGood.docsDirs.includes('learn') && !domainsGood.docsDirs.includes('guides'))
    put('src/beta/index.ts', 'export const b = 1\n')
    check('doc-domains：src 域缺少 docs README 必报', analyzeDocDomains(ddir).problems.some((p) => p.includes('src/beta/') && p.includes('docs/beta/README.md')))
    put('docs/gamma/README.md', domainReadme('gamma'))
    check('doc-domains：docs README 缺少 src 域必报', analyzeDocDomains(ddir).problems.some((p) => p.includes('docs/gamma/') && p.includes('src/gamma/')))
    check('doc-domains：未登记能力域必报（规格 §4 漏登记样例）', analyzeDocDomains(ddir).problems.some((p) => p.includes('漏登记') && p.includes('beta')))
    writeIndex(indexRow('alpha', '骨架'))
    check('doc-domains：索引状态与 README 状态不一致必报（索引漂移）', analyzeDocDomains(ddir).problems.some((p) => p.includes('索引漂移') && p.includes('骨架') && p.includes('写实')))
    writeIndex(indexRow('alpha'), indexRow('ghost'))
    check('doc-domains：索引表登记不存在的域必报', analyzeDocDomains(ddir).problems.some((p) => p.includes('索引漂移') && p.includes('ghost')))
    check('doc-domains：基线漂移与缺失指引重跑命令', (() => {
      const built = docDomainsGuard.buildBaseline(domainsGood)
      return docDomainsGuard.judge(domainsGood, { ...built, values: { ...built.values, indexRows: 99 } }).problems.some((p) => p.includes('--write-doc-domains-baseline'))
        && docDomainsGuard.judge(domainsGood, null).problems.some((p) => p.includes('--write-doc-domains-baseline'))
    })())
  } finally {
    rmSync(domainTree.dir, { recursive: true, force: true })
  }

  // 必备小节：六件齐备、缺失小节 / 非法状态行 / 顺序错误必报、基线漂移。
  const sectionTree = makeTree('check-doc-sections-')
  try {
    const { dir: sdir, put } = sectionTree
    put('src/alpha/index.ts', 'export const a = 1\n')
    put('docs/alpha/README.md', domainReadme('alpha'))
    const sectionsGood = analyzeDocSections(sdir)
    check('doc-sections：状态行 + 五个固定小节齐备零问题', sectionsGood.problems.length === 0 && sectionsGood.counts.domains === 1 && sectionsGood.counts.statusLines === 1 && sectionsGood.counts.headings === 5)
    put('docs/alpha/README.md', domainReadme('alpha', '状态：**写实**（2026-12-17）。', ['## 职责', '## 概念地图']))
    const missing = analyzeDocSections(sdir)
    check('doc-sections：缺失小节必报（规格 §4 缺失小节样例）', missing.problems.filter((p) => p.includes('缺失小节')).length === 3 && missing.problems.some((p) => p.includes('心智模型与不变量')))
    put('docs/alpha/README.md', domainReadme('alpha', '状态：**草稿**（2026-12-17）。'))
    check('doc-sections：非法状态行必报', analyzeDocSections(sdir).problems.some((p) => p.includes('状态行缺失或非法')))
    put('docs/alpha/README.md', domainReadme('alpha', '状态：**写实**。'))
    check('doc-sections：状态行缺日期必报', analyzeDocSections(sdir).problems.some((p) => p.includes('状态行缺失或非法')))
    put('docs/alpha/README.md', domainReadme('alpha', '状态：**写实**（2026-12-17）。', ['## 职责', '## 心智模型与不变量', '## 概念地图', '## 何时用 / 何时不用', '## 公共入口与链接']))
    check('doc-sections：固定小节顺序不符必报', analyzeDocSections(sdir).problems.some((p) => p.includes('小节顺序不符')))
    check('doc-sections：基线漂移与缺失指引重跑命令', (() => {
      const built = docSectionsGuard.buildBaseline(sectionsGood)
      return docSectionsGuard.judge(sectionsGood, { ...built, values: { ...built.values, headings: 0 } }).problems.some((p) => p.includes('--write-doc-sections-baseline'))
        && docSectionsGuard.judge(sectionsGood, null).problems.some((p) => p.includes('--write-doc-sections-baseline'))
    })())
  } finally {
    rmSync(sectionTree.dir, { recursive: true, force: true })
  }

  // 文档索引：登记存在、逐篇登记、状态合法；漏登记与索引漂移必报。
  const indexTree = makeTree('check-doc-index-')
  try {
    const { dir: idir, put } = indexTree
    const writeIndexFixture = (dir, { extraRefRow = false, missingRefRow = false, topicStatus = '现行专题', archivedAt = '2026-12-17' } = {}) => {
      const write = (file, content) => {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(join(dir, file), content)
      }
      write('README.md', '# root\n')
      write('AGENTS.md', '# agents\n')
      write('GLOSSARY.md', '# glossary\n')
      write('docs/alpha/README.md', '# alpha\n')
      write('src/alpha/index.ts', 'export const a = 1\n')
      write('src/alpha/AGENTS.md', '# guide\n')
      write('.agents/skills/demo/SKILL.md', '---\nname: demo\ndescription: Use when testing.\n---\n\n# Demo\n')
      write('docs/reference/topic.md', `# topic\n\n状态：**${topicStatus}（2026-12-17）**。\n`)
      write('docs/agents/note.md', '# note\n')
      write('docs/adr/0001-x.md', '# adr\n')
      write('docs/research/r.md', '# r\n')
      write('docs/archive/old.md', `# old\n\n状态：**归档（${archivedAt}）**。\n`)
      write('docs/learn/README.md', '# learn\n')
      write('docs/learn/topic.md', '# topic\n')
      write('docs/guides/README.md', '# guides\n')
      write('docs/guides/task.md', '# task\n')
      write('docs/guides/quick-starts/start.md', '# start\n')
      write('docs/README.md', [
        '# docs',
        '',
        '## 快速开始（`docs/guides/quick-starts/`）',
        '',
        '| 文档 | 你会得到 |',
        '| --- | --- |',
        '| [start.md](guides/quick-starts/start.md) | x |',
        '',
        '## Learn（`docs/learn/`）',
        '',
        '| 文档 | 核心概念 |',
        '| --- | --- |',
        '| [learn/README.md](learn/README.md) | x |',
        '| [topic.md](learn/topic.md) | x |',
        '',
        '## Guides（`docs/guides/`）',
        '',
        '| 文档 | 任务 |',
        '| --- | --- |',
        '| [guides/README.md](guides/README.md) | x |',
        '| [task.md](guides/task.md) | x |',
        '',
        '## 根入口',
        '',
        '| 文档 | 读者 | 放什么 |',
        '| --- | --- | --- |',
        '| [README.md](../README.md) | a | b |',
        '| [AGENTS.md](../AGENTS.md) | a | b |',
        '| [GLOSSARY.md](../GLOSSARY.md) | a | b |',
        '',
        '## 项目 Skills（`.agents/skills/`）',
        '',
        '| Skill | 用途 | 入口 |',
        '| --- | --- | --- |',
        '| [demo/SKILL.md](../.agents/skills/demo/SKILL.md) | x | `SKILL.md` |',
        '',
        '## 能力域',
        '',
        '| 能力域 | 状态 | 公共入口 | 一句职责 | 文档 |',
        '| --- | --- | --- | --- | --- |',
        '| alpha | 写实 | `src/alpha/index.ts` | x | [alpha/README.md](alpha/README.md) |',
        '',
        '### 模块 AGENTS（开发 agent 入口）',
        '',
        '| 模块 AGENTS | 放什么 |',
        '| --- | --- |',
        '| [src/alpha/AGENTS.md](../src/alpha/AGENTS.md) | x |',
        '',
        '## 跨域专题（`docs/reference/`）',
        '',
        '| 文档 | 状态 | 当前内容 |',
        '| --- | --- | --- |',
        '| [topic.md](reference/topic.md) | 现行专题 | x |',
        extraRefRow ? '| [extra.md](reference/extra.md) | 现行专题 | x |' : '',
        missingRefRow ? '| [gone.md](reference/gone.md) | 现行专题 | x |' : '',
        '',
        '## 协作文档（`docs/agents/`）',
        '',
        '| 文档 | 放什么 |',
        '| --- | --- |',
        '| [note.md](agents/note.md) | x |',
        '',
        '## ADR 目录',
        '',
        '| ADR | 主题 |',
        '| --- | --- |',
        '| [0001](adr/0001-x.md) | x |',
        '',
        '## 研究记录（`docs/research/`）',
        '',
        '[docs/research/](research/) 冻结。',
        '',
        '## 归档区',
        '',
        '| 文档 | 归档日期 | 取代者 / 处置 |',
        '| --- | --- | --- |',
        '| [old.md](archive/old.md) | 2026-12-17 | 历史 |',
        '',
      ].join('\n'))
    }
    const goodDir = join(idir, 'good')
    writeIndexFixture(goodDir)
    const indexGood = analyzeDocIndex(goodDir)
    check('doc-index：完整索引树零问题且计数入基线', indexGood.problems.length === 0 && indexGood.counts.documents === 13 && indexGood.counts.skills === 1 && indexGood.counts.quickStarts === 1 && indexGood.counts.learn === 2 && indexGood.counts.guides === 2 && indexGood.counts.reference === 1 && indexGood.counts.archive === undefined)
    const built = docIndexGuard.buildBaseline(indexGood)
    check('doc-index：基线字段 version / command / values', built.version === 1 && built.command === 'node scripts/check.mjs --write-doc-index-baseline' && built.values.documents === 13 && built.values.skills === 1 && built.values.quickStarts === 1 && built.values.learn === 2 && built.values.guides === 2)
    check('doc-index：基线漂移与缺失指引重跑命令', docIndexGuard.judge(indexGood, { ...built, values: { ...built.values, adr: 0 } }).problems.some((p) => p.includes('--write-doc-index-baseline'))
      && docIndexGuard.judge(indexGood, null).problems.some((p) => p.includes('--write-doc-index-baseline')))
    const unregisteredDir = join(idir, 'unregistered')
    writeIndexFixture(unregisteredDir)
    writeFileSync(join(unregisteredDir, 'docs/reference/extra.md'), '# extra\n')
    check('doc-index：磁盘新增文档未登记必报（规格 §4 漏登记样例）', analyzeDocIndex(unregisteredDir).problems.some((p) => p.includes('漏登记') && p.includes('docs/reference/extra.md')))
    const goneDir = join(idir, 'gone')
    writeIndexFixture(goneDir, { missingRefRow: true })
    check('doc-index：索引登记不存在的文档必报（索引漂移）', analyzeDocIndex(goneDir).problems.some((p) => p.includes('索引漂移') && p.includes('reference/gone.md')))
    const badStatusDir = join(idir, 'bad-status')
    writeIndexFixture(badStatusDir, { topicStatus: '草稿' })
    check('doc-index：reference 状态非法必报', analyzeDocIndex(badStatusDir).problems.some((p) => p.includes('状态非法') && p.includes('docs/reference/topic.md')))
    const badArchiveDir = join(idir, 'bad-archive')
    writeIndexFixture(badArchiveDir, { archivedAt: '2026-12-16' })
    check('doc-index：归档状态日期与索引不一致必报（索引漂移）', analyzeDocIndex(badArchiveDir).problems.some((p) => p.includes('索引漂移') && p.includes('归档日期')))
    const moduleDir = join(idir, 'module')
    writeIndexFixture(moduleDir)
    mkdirSync(join(moduleDir, 'src/beta'), { recursive: true })
    writeFileSync(join(moduleDir, 'src/beta/AGENTS.md'), '# beta guide\n')
    check('doc-index：模块 AGENTS 漏登记必报', analyzeDocIndex(moduleDir).problems.some((p) => p.includes('漏登记') && p.includes('src/beta/AGENTS.md')))
    const learnDir = join(idir, 'learn-unregistered')
    writeIndexFixture(learnDir)
    writeFileSync(join(learnDir, 'docs/learn/extra.md'), '# extra\n')
    check('doc-index：Learn 漏登记必报', analyzeDocIndex(learnDir).problems.some((p) => p.includes('漏登记') && p.includes('docs/learn/extra.md')))
    const guideDir = join(idir, 'guide-unregistered')
    writeIndexFixture(guideDir)
    writeFileSync(join(guideDir, 'docs/guides/extra.md'), '# extra\n')
    check('doc-index：Guides 漏登记必报', analyzeDocIndex(guideDir).problems.some((p) => p.includes('漏登记') && p.includes('docs/guides/extra.md')))
    const skillDir = join(idir, 'skill-unregistered')
    writeIndexFixture(skillDir)
    mkdirSync(join(skillDir, '.agents/skills/extra'), { recursive: true })
    writeFileSync(join(skillDir, '.agents/skills/extra/SKILL.md'), '---\nname: extra\ndescription: Use when testing.\n---\n')
    check('doc-index：Skills 漏登记必报', analyzeDocIndex(skillDir).problems.some((p) => p.includes('漏登记') && p.includes('.agents/skills/extra/SKILL.md')))
  } finally {
    rmSync(indexTree.dir, { recursive: true, force: true })
  }

  // 项目 Skills 守卫：只核对目录形状与 frontmatter，不评价知识内容。
  const skillTree = makeTree('check-doc-skills-')
  try {
    const { dir: skdir, put } = skillTree
    put('.agents/skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Use when testing alpha.\n---\n\n# alpha\n')
    const skillsGood = analyzeDocSkills(skdir)
    check('doc-skills：合法 skill 零问题且计数入基线', skillsGood.problems.length === 0 && skillsGood.skills === 1)
    const builtSkills = docSkillsGuard.buildBaseline(skillsGood)
    check('doc-skills：基线字段 version / command / values', builtSkills.version === 1 && builtSkills.command === 'node scripts/check.mjs --write-doc-skills-baseline' && builtSkills.values.skills === 1)
    check('doc-skills：基线漂移与缺失指引重跑命令', docSkillsGuard.judge(skillsGood, { ...builtSkills, values: { ...builtSkills.values, skills: 2 } }).problems.some((p) => p.includes('--write-doc-skills-baseline')) && docSkillsGuard.judge(skillsGood, null).problems.some((p) => p.includes('--write-doc-skills-baseline')))
    mkdirSync(join(skdir, '.agents/skills/empty'), { recursive: true })
    check('doc-skills：缺少 SKILL.md 必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('缺少 SKILL.md') && p.includes('.agents/skills/empty/SKILL.md')))
    put('.agents/skills/loose.md', '# loose\n')
    check('doc-skills：Skills 根目录下的平铺文件必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('只允许 <name>/SKILL.md') && p.includes('.agents/skills/loose.md')))
    put('.agents/skills/no-frontmatter/SKILL.md', '# no frontmatter\n')
    check('doc-skills：缺少 frontmatter 必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('缺少 YAML frontmatter') && p.includes('.agents/skills/no-frontmatter/SKILL.md')))
    put('.agents/skills/bad-yaml/SKILL.md', '---\nname: [\n---\n')
    check('doc-skills：YAML 解析失败必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('frontmatter YAML 解析失败') && p.includes('.agents/skills/bad-yaml/SKILL.md')))
    put('.agents/skills/other/SKILL.md', '---\nname: alpha\ndescription: x\n---\n')
    const mismatch = analyzeDocSkills(skdir).problems
    check('doc-skills：frontmatter name 与目录名不一致/重复都必报', mismatch.some((p) => p.includes('与目录名「other」不一致')) && mismatch.some((p) => p.includes('重复 skill name')))
    put('.agents/skills/Bad_Name/SKILL.md', '---\nname: Bad_Name\ndescription: x\n---\n')
    check('doc-skills：name 非 kebab-case 必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('frontmatter name 非法') && p.includes('Bad_Name')))
    put('.agents/skills/no-desc/SKILL.md', '---\nname: no-desc\n---\n')
    check('doc-skills：缺少 description 必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('description 必须是非空字符串') && p.includes('.agents/skills/no-desc/SKILL.md')))
    put('.agents/skills/long-desc/SKILL.md', `---\nname: long-desc\ndescription: ${'x'.repeat(1025)}\n---\n`)
    check('doc-skills：description 超过 1024 字符必报', analyzeDocSkills(skdir).problems.some((p) => p.includes('description 超长') && p.includes('.agents/skills/long-desc/SKILL.md')))
  } finally {
    rmSync(skillTree.dir, { recursive: true, force: true })
  }

  // 概念指标：GLOSSARY / 概念地图解析、阈值触发、基线字段与漂移提示（只报表不阻断）。
  check('概念指标：GLOSSARY 解析出词条与 owner，缺 owner 记 null', (() => {
    const entries = parseGlossary('**Alpha**:\n_Owner_: contract\n\n**Beta**:\n\n')
    return entries.length === 2 && entries[0].owner === 'contract' && entries[1].owner === null
  })())
  check('concept-metrics：概念地图固定格式解析出簇与概念', (() => {
    const issues = []
    const clusters = parseConceptMap('## 概念地图\n\n- **簇一**：甲、乙——解释\n- **簇二**：丙——解释\n', 'x', issues)
    return clusters.length === 2 && clusters[0].concepts.join(',') === '甲,乙' && issues.length === 0
  })())
  check('概念指标：概念地图格式不符与缺解释入 issues', (() => {
    const issues = []
    parseConceptMap('## 概念地图\n\n- 没星号\n- **簇**：甲\n', 'x', issues)
    return issues.some((p) => p.includes('格式不符')) && issues.some((p) => p.includes('缺少「——」解释'))
  })())
  check('概念指标：阈值触发拆模块评审，未触发域不报', (() => {
    const domains = Object.fromEntries(CONCEPT_DOMAINS.map((domain) => [domain, { c: 0, k: 0, largestCluster: 0, h: 0, s: 0, rawS: 0, clusters: [] }]))
    domains.catalog = { c: 14, k: 3, largestCluster: 6, h: 0.4286, s: 32.6667, rawS: 32.6667, clusters: [6, 5, 3].map((n) => ({ name: 'x', concepts: Array.from({ length: n }, (_, i) => `t${i}`) })) }
    domains.contract = { c: 3, k: 1, largestCluster: 3, h: 1, s: 3, rawS: 3, clusters: [{ name: 'x', concepts: ['a', 'b', 'c'] }] }
    const scan = { domains, issues: [] }
    const baseline = buildConceptMetricsBaseline(scan)
    const verdict = judgeConceptMetrics(scan, { ...baseline })
    return verdict.domains.catalog.triggered === true && verdict.domains.contract.triggered === false
      && verdict.issues.length === 0 && verdict.driftNotes.length === 0
      && baseline.command === 'node scripts/check.mjs --write-concept-metrics-baseline'
  })())
  check('概念指标：基线版本不符与实测漂移只入提示（不阻断）', (() => {
    const domains = Object.fromEntries(CONCEPT_DOMAINS.map((domain) => [domain, { c: 0, k: 0, largestCluster: 0, h: 0, s: 0, rawS: 0, clusters: [] }]))
    const scan = { domains, issues: [] }
    const baseline = buildConceptMetricsBaseline(scan)
    const verdict = judgeConceptMetrics(scan, { ...baseline, version: 99, values: { ...baseline.values, domains: { ...baseline.values.domains, contract: { c: 9, k: 9, largestCluster: 9, h: 1, s: 9 } } } })
    return verdict.issues.some((p) => p.includes('--write-concept-metrics-baseline'))
      && verdict.driftNotes.some((p) => p.includes('--write-concept-metrics-baseline'))
  })())
  check('状态行解析：写实/归档/现行专题与非法值', (() => {
    const a = findStatusLine('# x\n\n状态：**写实**（2026-12-17）。\n')
    const b = findStatusLine('# x\n\n> **状态：归档（2026-12-17）**。\n')
    const c = findStatusLine('# x\n\n状态：**现行专题（2026-12-17 升现行）**。\n')
    const d = findStatusLine('# x\n\n状态：**草稿**（2026-12-17）。\n')
    return a?.value === '写实' && a.date === '2026-12-17' && b?.value === '归档' && b.date === '2026-12-17'
      && c?.value === '现行专题' && d?.value === null
  })())

  // 覆盖矩阵：分层排名、公共出口、现行文档专题/提及与只读报表（默认不阻断）。
  const coverageTree = makeTree('check-coverage-matrix-')
  try {
    const { dir: cdir, put } = coverageTree
    put('src/contract/types.ts', [
      'export interface Widget { readonly id: string }',
      'export type WidgetId = string',
      "export const WIDGET_ORDER = ['primary'] as const",
      '',
    ].join('\n'))
    put('src/contract/index.ts', "export * from './types.ts'\n")
    put('src/index.ts', "export * from './contract/index.ts'\n")
    put('src/catalog/ports.ts', 'export interface PortThing { readonly name: string }\n')
    put('src/app/use.ts', [
      "import type { Widget } from '../contract/types.ts'",
      "import { WIDGET_ORDER } from '../contract/types.ts'",
      'export const first = (widget: Widget) => WIDGET_ORDER[0] ?? widget.id',
      '',
    ].join('\n'))
    put('test/widget.test.ts', [
      "import type { Widget, WidgetId } from '../src/contract/types.ts'",
      'export const idOf = (widget: Widget): WidgetId => widget.id',
      '',
    ].join('\n'))
    put('docs/README.md', '# docs\n\n覆盖矩阵测试夹具。\n')
    put('docs/contract/README.md', '# contract\n\n正文提及 `WIDGET_ORDER`。\n')
    put('docs/reference/widget.md', '# Widget\n\n## Widget\n\n正文提及 `WidgetId`。\n')
    const matrix = collectCoverageMatrix(cdir)
    const byName = (name) => matrix.rows.find((row) => row.name === name)
    const widget = byName('Widget')
    check('覆盖矩阵：重导出回溯到声明文件并按 src+test 引用文件数计分', Boolean(widget
      && widget.kind === 'interface'
      && widget.file === 'src/contract/types.ts'
      && widget.srcRefs === 1 && widget.testRefs === 1 && widget.total === 2
      && widget.tier === 'A'))
    check('覆盖矩阵：公共出口标注域入口与 bundle 兼容入口', Boolean(widget
      && widget.publicVia.includes('src/contract/index.ts（域公共入口）')
      && widget.publicVia.includes('src/index.ts（bundle 兼容入口）')))
    check('覆盖矩阵：窄子入口符号单独标注', byName('PortThing')?.publicVia.includes('src/catalog/ports.ts（窄子入口）') === true)
    check('覆盖矩阵：reference 专题标题与提及文档可区分', Boolean(widget?.topic === 'docs/reference/widget.md'
      && byName('WidgetId')?.topic === null && byName('WidgetId')?.docs.includes('docs/reference/widget.md')
      && byName('WIDGET_ORDER')?.topic === null && byName('WIDGET_ORDER')?.docs.includes('docs/contract/README.md')))
    check('覆盖矩阵：排名边界 A ≤ 30 / B ≤ 120 / 其余 C',
      tierForRank(1) === 'A' && tierForRank(30) === 'A' && tierForRank(31) === 'B' && tierForRank(120) === 'B' && tierForRank(121) === 'C')
    const report = runCoverageMatrix({ root: cdir })
    check('覆盖矩阵：只读报表恒不产生 problems', report.kind === 'coverage-matrix'
      && report.status === 'ok' && report.problems.length === 0 && report.errors.length === 0
      && report.notes.length >= 2)
    const rendered = renderCoverageMatrix(matrix)
    check('覆盖矩阵：Markdown 含口径/总览/分层与专题标注且不泄漏绝对路径',
      rendered.includes('## 统计口径') && rendered.includes('## 总览') && rendered.includes('## 分层清单')
      && rendered.includes('专题（docs/reference/widget.md）')
      && !rendered.includes(cdir) && !rendered.includes(cdir.replace(/\\/g, '/')))
    const emptyTree = makeTree('check-coverage-empty-')
    try {
      const emptyReport = runCoverageMatrix({ root: emptyTree.dir })
      check('覆盖矩阵：空扫描面只提示警告，仍不阻断',
        emptyReport.status === 'warn' && emptyReport.problems.length === 0 && emptyReport.notes.length > 0)
    } finally {
      rmSync(emptyTree.dir, { recursive: true, force: true })
    }
  } finally {
    rmSync(coverageTree.dir, { recursive: true, force: true })
  }

  // 文档覆盖守卫（审计 F3）：双向 entry 覆盖、Tier 分层、按域消歧义与显式白名单。
  const covTree = makeTree('check-doc-coverage-')
  try {
    const { dir: dcov, put } = covTree
    put('src/contract/types.ts', 'export interface AgentDefinition { readonly id: string }\n')
    put('src/contract/index.ts', "export * from './types.ts'\n")
    put('src/client/rows.ts', 'export interface AgentDefinition { readonly row: string }\n')
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n公开条目。\n')
    const baseModel = collectCoverageMatrix(dcov)
    const contractRow = baseModel.rows.find((row) => row.domain === 'contract' && row.name === 'AgentDefinition')
    const clientRow = baseModel.rows.find((row) => row.domain === 'client' && row.name === 'AgentDefinition')
    check('文档覆盖：同名导出按页域消歧义，私有导出不抢公共条目',
      contractRow?.topic === 'docs/reference/contract.md' && clientRow?.topic === null && contractRow?.publicFiles.length === 1)
    const emptyAllowlist = new Map()
    const good = analyzeDocCoverage(dcov, { allowlist: emptyAllowlist, fresh: true })
    check('文档覆盖：Tier A/B 公共导出有唯一条目零问题且计数入基线',
      good.problems.length === 0 && good.counts.requiredExports === 1 && good.counts.entries === 1 && good.counts.boundEntries === 1)
    const builtCoverage = docCoverageGuard.buildBaseline(good)
    check('文档覆盖：基线字段 version / command / values',
      builtCoverage.version === 1 && builtCoverage.command === 'node scripts/check.mjs --write-doc-coverage-baseline'
      && builtCoverage.values.requiredExports === 1 && builtCoverage.values.entries === 1)
    check('文档覆盖：基线漂移与缺失指引重跑命令',
      docCoverageGuard.judge(good, { ...builtCoverage, values: { ...builtCoverage.values, entries: 99 } }).problems.some((p) => p.includes('--write-doc-coverage-baseline'))
      && docCoverageGuard.judge(good, null).problems.some((p) => p.includes('--write-doc-coverage-baseline')))
    put('docs/reference/contract.md', '# Contract\n\n正文无条目。\n')
    check('文档覆盖：Tier A/B 公共导出缺条目必报', analyzeDocCoverage(dcov, { allowlist: emptyAllowlist, fresh: true }).problems.some((p) => p.includes('缺条目') && p.includes('AgentDefinition')))
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n公开条目。\n')
    put('docs/reference/client.md', '# Client\n\n## AgentDefinition\n\n内部条目。\n')
    const nonPublic = analyzeDocCoverage(dcov, { allowlist: emptyAllowlist, fresh: true })
    check('文档覆盖：非公共导出条目未豁免必报（按页域绑定到 client 私有导出）',
      nonPublic.problems.some((p) => p.includes('非公共导出条目') && p.includes('docs/reference/client.md:3') && p.includes('src/client/rows.ts')))
    const allowlist = new Map([['docs/reference/client.md#AgentDefinition', '合成用例：内部高频符号显式豁免']])
    const exempted = analyzeDocCoverage(dcov, { allowlist, fresh: true })
    check('文档覆盖：显式白名单放行非公共导出条目并计数', exempted.problems.length === 0 && exempted.counts.allowlistedEntries === 1)
    check('文档覆盖：白名单过期条目必报',
      analyzeDocCoverage(dcov, { allowlist: new Map([...allowlist, ['docs/reference/contract.md#Gone', '已删除条目']]), fresh: true }).problems.some((p) => p.includes('白名单失效')))
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n公开条目。\n\n## AgentDefinition\n\n重复条目。\n')
    check('文档覆盖：同一导出重复条目必报', analyzeDocCoverage(dcov, { allowlist, fresh: true }).problems.some((p) => p.includes('重复条目') && p.includes('AgentDefinition')))
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n公开条目。\n\n## NoSuchExport\n\n未知条目。\n')
    check('文档覆盖：无对应导出的未知条目必报（同时缺 AgentDefinition 之外仍绑定）',
      analyzeDocCoverage(dcov, { allowlist, fresh: true }).problems.some((p) => p.includes('未知条目') && p.includes('NoSuchExport')))
    const sameNameRows = [
      { name: 'Dup', domain: 'a', file: 'src/a/x.ts', publicFiles: ['src/a/index.ts'] },
      { name: 'Dup', domain: 'b', file: 'src/b/y.ts', publicFiles: [] },
    ]
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n公开条目。\n\n### NestedThing\n\nh3 条目。\n\n#### DeepThing\n\nh4 条目。\n')
    const parsedEntries = parseReferenceEntries(dcov)
      .filter((entry) => entry.page === 'docs/reference/contract.md')
    check('reference-entries：条目解析得到 h2–h4 符号标题与锚点',
      parsedEntries.length === 3
      && parsedEntries[0].level === 2 && parsedEntries[0].anchor === 'agentdefinition'
      && parsedEntries[1].level === 3 && parsedEntries[1].anchor === 'nestedthing'
      && parsedEntries[2].level === 4 && parsedEntries[2].anchor === 'deepthing')
    const ambiguous = bindReferenceEntries(sameNameRows, [
      { page: 'docs/reference/c.md', name: 'Dup', level: 2, line: 1, endLine: 2, anchor: 'dup', key: 'docs/reference/c.md#Dup' },
    ])
    check('reference-entries：同名导出无域匹配且多候选时报无法消歧', ambiguous.problems.some((p) => p.includes('无法消歧')))
    const ambiguousTwo = bindReferenceEntries([
      { name: 'Dup', domain: 'z', file: 'src/z/x.ts', publicFiles: ['src/z/index.ts'] },
      { name: 'Dup', domain: 'z', file: 'src/z/y.ts', publicFiles: [] },
    ], [
      { page: 'docs/reference/z.md', name: 'Dup', level: 2, line: 1, endLine: 2, anchor: 'dup', key: 'docs/reference/z.md#Dup' },
    ])
    check('reference-entries：同域多候选时优先唯一公共导出', ambiguousTwo.problems.length === 0 && ambiguousTwo.byEntry.size === 1)
    check('文档覆盖：真实仓库白名单每条都有非空理由', [...ENTRY_ALLOWLIST.values()].every((reason) => typeof reason === 'string' && reason.trim() !== ''))
  } finally {
    rmSync(covTree.dir, { recursive: true, force: true })
  }

  // 文档示例守卫（审计 F4）：围栏块显式分类、TS/TSX/JS 类型检查与 not-code 边界。
  const exTree = makeTree('check-doc-examples-')
  try {
    const { dir: dex, put } = exTree
    const parsedBlocks = extractFencedCodeBlocks('```ts\nconst a = 1\n```\n\n~~~bash not-code\npnpm run build\n~~~\n')
    check('文档示例：围栏解析得到语言、内容起始行与 not-code 标记',
      parsedBlocks.length === 2
      && parsedBlocks[0].lang === 'ts' && parsedBlocks[0].notCode === false && parsedBlocks[0].contentStartLine === 2
      && parsedBlocks[1].lang === 'bash' && parsedBlocks[1].notCode === true)
    put('src/math.ts', 'export const add = (a: number, b: number): number => a + b\n')
    put('src/index.ts', "export { add } from './math.ts'\n")
    put('docs/reference/widget.md', [
      '# Widget',
      '',
      '```ts',
      "import { add } from 'dsh-agent-atelier'",
      'export const total = add(1, 2)',
      '```',
      '',
      '```bash not-code',
      'pnpm run build',
      '```',
      '',
    ].join('\n'))
    const goodExamples = analyzeDocExamples(dex)
    check('文档示例：TS 块按当前源码检查，not-code 块跳过并计数',
      goodExamples.problems.length === 0 && goodExamples.blocks === 2
      && goodExamples.checked === 1 && goodExamples.notCode === 1)
    put('docs/reference/widget.md', [
      '# Widget',
      '',
      '```ts',
      "import { add } from 'dsh-agent-atelier'",
      "export const total = add('one', 2)",
      '```',
      '',
    ].join('\n'))
    const brokenTs = analyzeDocExamples(dex)
    check('文档示例：TS 类型错误报回原文档行号',
      brokenTs.problems.some((p) => p.includes('docs/reference/widget.md:5') && p.includes('（ts）') && p.includes('string')))
    put('docs/reference/widget.md', [
      '# Widget',
      '',
      '```js',
      "import { add } from 'dsh-agent-atelier'",
      "export const total = add('one', 2)",
      '```',
      '',
    ].join('\n'))
    const brokenJs = analyzeDocExamples(dex)
    check('文档示例：JS 块同样由类型检查器检查',
      brokenJs.problems.some((p) => p.includes('docs/reference/widget.md:5') && p.includes('（js）')))
    put('docs/reference/widget.md', [
      '# Widget',
      '',
      '```bash',
      'pnpm run build',
      '```',
      '',
      '```',
      '无语言块也不得跳过分类',
      '```',
      '',
    ].join('\n'))
    const unclassified = analyzeDocExamples(dex)
    check('文档示例：未标 not-code 的非代码块与无语言块必报',
      unclassified.problems.some((p) => p.includes('未分类') && p.includes('widget.md:3') && p.includes('bash'))
      && unclassified.problems.some((p) => p.includes('未分类') && p.includes('widget.md:7') && p.includes('(无)')))
    put('docs/reference/widget.md', [
      '# Widget',
      '',
      '```ts not-code',
      'export const skipped = 1',
      '```',
      '',
    ].join('\n'))
    check('文档示例：ts/tsx/js 块标 not-code 必报',
      analyzeDocExamples(dex).problems.some((p) => p.includes('不得标 not-code') && p.includes('widget.md:3')))
    put('docs/reference/widget.md', '# Widget\n\n```tsx\nexport const view = <div className="tag" />\n```\n')
    put('node_modules/react/package.json', JSON.stringify({
      name: 'react',
      version: '0.0.0',
      types: 'index.d.ts',
      exports: { './jsx-runtime': './jsx-runtime.d.ts' },
    }))
    put('node_modules/react/index.d.ts', 'export {}\n')
    put('node_modules/react/jsx-runtime.d.ts', [
      'export namespace JSX {',
      '  interface Element { readonly __jsx: unique symbol }',
      '  interface IntrinsicElements { div: { className?: string } }',
      '}',
      'export function jsx(type: unknown, props: unknown, key?: unknown): JSX.Element',
      'export function jsxs(type: unknown, props: unknown, key?: unknown): JSX.Element',
      'export function Fragment(props: { children?: unknown }): JSX.Element',
      '',
    ].join('\n'))
    const goodTsx = analyzeDocExamples(dex)
    check('文档示例：TSX 块按 automatic runtime 检查',
      goodTsx.problems.length === 0 && goodTsx.checked === 1)
    const examplesBaseline = docExamplesGuard.buildBaseline(goodTsx)
    check('文档示例：基线字段 version / command / values',
      examplesBaseline.version === 1
      && examplesBaseline.command === 'node scripts/check.mjs --write-doc-examples-baseline'
      && examplesBaseline.values.blocks === 1 && examplesBaseline.values.checked === 1)
    check('文档示例：基线漂移与缺失指引重跑命令',
      docExamplesGuard.judge(goodTsx, { ...examplesBaseline, values: { ...examplesBaseline.values, checked: 9 } })
        .problems.some((p) => p.includes('--write-doc-examples-baseline'))
      && docExamplesGuard.judge(goodTsx, null).problems.some((p) => p.includes('--write-doc-examples-baseline')))
  } finally {
    rmSync(exTree.dir, { recursive: true, force: true })
  }

  // 文档交叉链接守卫（审计 F5）：Learn / Guides 公共导出提及必须链到条目，
  // Reference 条目必须链到 Learn heading；同名绑定复用 F3 的按域消歧义。
  const cxTree = makeTree('check-doc-crosslinks-')
  try {
    const { dir: dcx, put } = cxTree
    put('src/contract/types.ts', 'export interface AgentDefinition { readonly id: string }\nexport const Orphan = 1\n')
    put('src/contract/index.ts', "export * from './types.ts'\n")
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n[`AgentDefinition`](../reference/contract.md#agentdefinition) 的概念。\n')
    put('docs/guides/quick-starts/start.md', '# Start\n\n[`AgentDefinition`](../../reference/contract.md#agentdefinition) 的快速开始。\n')
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n概念见 [Agent](../learn/README.md#agent)。\n')
    check('文档交叉链接：Learn / Guides 文档范围含 quick-starts',
      collectLearnGuideDocs(dcx).includes('docs/learn/README.md') && collectLearnGuideDocs(dcx).includes('docs/guides/quick-starts/start.md'))
    const cxGood = analyzeDocCrosslinks(dcx, { fresh: true })
    check('文档交叉链接：公共导出提及全部链到条目且条目链到 Learn heading 时零问题',
      cxGood.problems.length === 0 && cxGood.files === 2 && cxGood.mentions === 2 && cxGood.linkedMentions === 2
      && cxGood.entries === 1 && cxGood.entriesWithLearnLink === 1)
    const cxBaseline = docCrosslinksGuard.buildBaseline(cxGood)
    check('文档交叉链接：基线字段 version / command / values',
      cxBaseline.version === 1 && cxBaseline.command === 'node scripts/check.mjs --write-doc-crosslinks-baseline'
      && cxBaseline.values.mentions === 2 && cxBaseline.values.entriesWithLearnLink === 1)
    check('文档交叉链接：基线漂移与缺失指引重跑命令',
      docCrosslinksGuard.judge(cxGood, { ...cxBaseline, values: { ...cxBaseline.values, linkedMentions: 1 } })
        .problems.some((p) => p.includes('--write-doc-crosslinks-baseline'))
      && docCrosslinksGuard.judge(cxGood, null).problems.some((p) => p.includes('--write-doc-crosslinks-baseline')))
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n规划里的 `AgentDefinition` 没有链接。\n')
    const cxUnlinked = analyzeDocCrosslinks(dcx, { fresh: true })
    check('文档交叉链接：公共导出提及未链接必报并给出绑定条目',
      cxUnlinked.problems.some((p) => p.includes('公共导出提及未链接') && p.includes('docs/learn/README.md:5')
        && p.includes('AgentDefinition') && p.includes('docs/reference/contract.md#agentdefinition')))
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n[`AgentDefinition`](../reference/contract.md#wrong) 的链接。\n')
    check('文档交叉链接：链接目标不是绑定条目必报',
      analyzeDocCrosslinks(dcx, { fresh: true }).problems.some((p) => p.includes('交叉链接目标错误') && p.includes('#wrong')))
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n```md\n`AgentDefinition`\n```\n')
    put('docs/guides/quick-starts/start.md', '# Start\n\n无导出提及。\n')
    const cxFence = analyzeDocCrosslinks(dcx, { fresh: true })
    check('文档交叉链接：围栏代码块内的提及不扫', cxFence.mentions === 0 && cxFence.problems.length === 0)
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n没有条目的 `Orphan` 提及。\n')
    check('文档交叉链接：公共导出无 reference 条目必报',
      analyzeDocCrosslinks(dcx, { fresh: true }).problems.some((p) => p.includes('公共导出无条目') && p.includes('Orphan')))
    put('docs/learn/README.md', '# Learn\n\n## Agent\n\n[`AgentDefinition`](../reference/contract.md#agentdefinition) 的概念。\n')
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n没有 Learn 链接。\n')
    check('文档交叉链接：reference 条目缺 Learn heading 链接必报',
      analyzeDocCrosslinks(dcx, { fresh: true }).problems.some((p) => p.includes('条目缺 Learn 链接')
        && p.includes('docs/reference/contract.md:3') && p.includes('AgentDefinition')))
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n见 [Agent](../learn/README.md#gone)。\n')
    check('文档交叉链接：指向不存在 Learn 锚点的链接不算数',
      analyzeDocCrosslinks(dcx, { fresh: true }).problems.some((p) => p.includes('条目缺 Learn 链接') && p.includes('AgentDefinition')))
    put('docs/reference/contract.md', [
      '# Contract',
      '',
      '## AgentDefinition',
      '',
      '概念见 [Agent](../learn/README.md#agent)。',
      '',
      '#### NestedThing',
      '',
      '子条目也有 [Agent](../learn/README.md#agent)。',
      '',
    ].join('\n'))
    const cxNested = analyzeDocCrosslinks(dcx, { fresh: true })
    check('文档交叉链接：h4 子条目计入条目总数并各自满足 Learn 链接',
      cxNested.problems.length === 0 && cxNested.entries === 2 && cxNested.entriesWithLearnLink === 2)
    put('docs/reference/contract.md', '# Contract\n\n## AgentDefinition\n\n概念见 [Agent](../learn/README.md#agent)。\n\n#### NestedThing\n\n没有链接。\n')
    check('文档交叉链接：h4 子条目缺 Learn 链接同样必报',
      analyzeDocCrosslinks(dcx, { fresh: true }).problems.some((p) => p.includes('条目缺 Learn 链接') && p.includes('NestedThing')))
  } finally {
    rmSync(cxTree.dir, { recursive: true, force: true })
  }

  // 文档 URL 守卫（审计 F7）：已发布 URL 清单必须是仓库相对路径（不写 base URI），
  // 页面 / 锚点离开清单分别需要 redirect / alias，目标必须存在可链式解析；
  // 文档路径根只允许开发根、DSH 参考根与 $DSH_HOME 根。
  const uTree = makeTree('check-doc-urls-')
  try {
    const { dir: dur, put } = uTree
    const contractDoc = (extra = '') => `# Contract\n\n## Agent\n\n正文。${extra}\n`
    put('docs/reference/contract.md', contractDoc())
    put('docs/learn/README.md', '# Learn\n\n## 概念\n\n见 [Contract](../reference/contract.md#agent)。\n')
    put(DOC_URLS_BASELINE_PATH, '')
    const published = collectPublishedUrls(dur)
    check('文档 URL：清单含页面与 heading anchor，全部仓库相对',
      published.pages.includes('docs/reference/contract.md')
      && published.urls.includes('docs/reference/contract.md')
      && published.urls.includes('docs/reference/contract.md#agent')
      && published.urls.every((url) => !url.includes('://') && !url.startsWith('/') && !url.startsWith('~')))
    const cleanUrls = analyzeDocUrls(dur, { baseline: null })
    check('文档 URL：首次扫描无基线时现行文档零问题且计数正确',
      cleanUrls.problems.length === 0 && cleanUrls.pages === 2 && cleanUrls.urls === 6)
    const firstUrls = writeDocUrlsBaseline(dur, { log: false })
    check('文档 URL：写基线产出 version / command / values 与 URL / redirect / alias 清单',
      firstUrls !== false
      && firstUrls.baseline.version === 1
      && firstUrls.baseline.command === 'node scripts/check.mjs --write-doc-urls-baseline'
      && firstUrls.baseline.values.pages === 2 && firstUrls.baseline.values.urls === 6
      && Array.isArray(firstUrls.baseline.urls) && firstUrls.baseline.urls.length === 6
      && typeof firstUrls.baseline.redirects === 'object' && typeof firstUrls.baseline.aliases === 'object'
      && JSON.parse(readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8')).urls.length === 6)
    check('文档 URL：基线一致后守卫 run 通过', docUrlsGuard.run({ root: dur }).status === 'ok')
    check('文档 URL：清单条目出现 base URI / 根绝对路径必报',
      checkManifestEntry('https://example.com/docs/a.md') !== null
      && checkManifestEntry('/docs/reference/contract.md') !== null
      && checkManifestEntry('~/repo/a.md') !== null
      && checkManifestEntry('$HOME/a.md') !== null
      && checkManifestEntry('.agents/skills/demo/SKILL.md') === null
      && checkManifestEntry('.agents/skills/demo/SKILL.md#heading') === null
      && checkManifestEntry('docs/reference/contract.md#agent') === null)
    const baseUriScan = analyzeDocUrls(dur, { baseline: { ...firstUrls.baseline, urls: [...firstUrls.baseline.urls, 'https://example.com/x.md'] } })
    check('文档 URL：URL 清单含 base URI 必报', baseUriScan.problems.some((p) => p.includes('base URI')))
    put('docs/reference/contract.md', contractDoc('\n见 `~/repo/deepseek-harness` 与 `/data/shared/x`。\n'))
    const badRoots = analyzeDocUrls(dur, { baseline: firstUrls.baseline })
    check('文档 URL：文档正文路径根不在允许范围必报',
      badRoots.problems.some((p) => p.includes('禁止用户 home 路径根'))
      && badRoots.problems.some((p) => p.includes('禁止机器绝对路径')))
    put('docs/reference/contract.md', contractDoc('\n见 `file:///tmp/x` 与 [x](/docs/a.md)。\n'))
    const uriAndRootLink = analyzeDocUrls(dur, { baseline: firstUrls.baseline })
    check('文档 URL：file:// 与根绝对 Markdown 链接必报',
      uriAndRootLink.problems.some((p) => p.includes('file:// URI'))
      && uriAndRootLink.problems.some((p) => p.includes('禁止根绝对链接')))
    put('docs/reference/contract.md', contractDoc('\n```text\n~/repo/x /data/foo\n```\n'))
    check('文档 URL：围栏代码块内的路径样例不扫', analyzeDocUrls(dur, { baseline: firstUrls.baseline }).problems.length === 0)
    put('docs/reference/contract.md', contractDoc('\n只用 `$DSH_HOME/.dsh/...`、`.vendor/deepseek-harness/packages` 与 `~/.dsh/sessions`。\n'))
    check('文档 URL：允许的根不误报', analyzeDocUrls(dur, { baseline: firstUrls.baseline }).problems.length === 0)
    put('docs/reference/contract.md', '# Contract\n\n## Agent\n\n## Old\n\n## Notes\n')
    put('docs/reference/old.md', '# Old\n\n## Notes\n')
    const withOld = writeDocUrlsBaseline(dur, { log: false })
    check('文档 URL：写入含旧页面的基线', withOld !== false)
    rmSync(join(dur, 'docs/reference/old.md'))
    const noRedirect = analyzeDocUrls(dur, { baseline: withOld.baseline })
    check('文档 URL：页面离开清单缺 redirect 必报',
      noRedirect.problems.some((p) => p.includes('页面离开清单缺少 redirect') && p.includes('docs/reference/old.md')))
    const withRedirectBaseline = { ...withOld.baseline, redirects: { 'docs/reference/old.md': 'docs/reference/contract.md' } }
    const redirected = analyzeDocUrls(dur, { baseline: withRedirectBaseline })
    check('文档 URL：补 redirect 且目标页保留同 slug 标题时按继承覆盖，只提示漂移',
      !redirected.problems.some((p) => p.includes('缺少 redirect') || p.includes('缺少 alias'))
      && redirected.problems.some((p) => p.includes('URL 清单漂移')))
    const rawBeforeWrite = readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8')
    const refused = writeDocUrlsBaseline(dur, { log: false })
    check('文档 URL：离开清单缺声明时 --write 拒绝写回且不改旧基线',
      refused === false && readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8') === rawBeforeWrite)
    put(DOC_URLS_BASELINE_PATH, `${JSON.stringify(withRedirectBaseline, null, 2)}\n`)
    const rewritten = writeDocUrlsBaseline(dur, { log: false })
    const rewrittenBaseline = JSON.parse(readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8'))
    check('文档 URL：补 redirect 后 --write 重算清单并保留 redirects',
      rewritten !== false
      && rewrittenBaseline.redirects['docs/reference/old.md'] === 'docs/reference/contract.md'
      && !rewrittenBaseline.urls.some((url) => url.startsWith('docs/reference/old.md'))
      && JSON.stringify(rewrittenBaseline.urls) === JSON.stringify(rewritten.scan.urlList)
      && analyzeDocUrls(dur).problems.length === 0)
    put('docs/reference/contract.md', '# Contract\n\n## Agent\n\n## Old\n')
    const anchorRemoved = analyzeDocUrls(dur)
    check('文档 URL：锚点离开清单缺 alias 必报',
      anchorRemoved.problems.some((p) => p.includes('锚点离开清单缺少 alias') && p.includes('docs/reference/contract.md#notes')))
    const onDisk = JSON.parse(readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8'))
    const aliasedBaseline = { ...onDisk, aliases: { 'docs/reference/contract.md#notes': 'docs/reference/contract.md#agent' } }
    const aliased = analyzeDocUrls(dur, { baseline: aliasedBaseline })
    check('文档 URL：补 alias 指向现存锚点后缺 alias 问题消除（仅剩漂移提示）',
      !aliased.problems.some((p) => p.includes('缺少 alias')) && aliased.problems.some((p) => p.includes('URL 清单漂移')))
    const aliasDriftBaseline = { ...aliasedBaseline, aliases: { 'docs/reference/contract.md#notes': 'docs/reference/contract.md#gone' } }
    check('文档 URL：alias 目标锚点不存在必报',
      analyzeDocUrls(dur, { baseline: aliasDriftBaseline }).problems.some((p) => p.includes('alias 目标漂移')))
    const ghostRedirectBaseline = {
      ...aliasedBaseline,
      redirects: { ...aliasedBaseline.redirects, 'docs/reference/ghost.md': 'docs/reference/missing.md' },
    }
    check('文档 URL：redirect 目标页面不存在必报',
      analyzeDocUrls(dur, { baseline: ghostRedirectBaseline }).problems.some((p) => p.includes('redirect 目标漂移')))
    check('文档 URL：redirect / alias 链式解析并识别循环',
      resolveRedirectChain('docs/reference/old.md', { 'docs/reference/old.md': 'docs/reference/contract.md' }).page === 'docs/reference/contract.md'
      && resolveRedirectChain('docs/reference/a.md', { 'docs/reference/a.md': 'docs/reference/b.md', 'docs/reference/b.md': 'docs/reference/a.md' }).error?.includes('循环') === true
      && resolveUrlChain('docs/reference/contract.md#a', {}, {
        'docs/reference/contract.md#a': 'docs/reference/contract.md#b',
        'docs/reference/contract.md#b': 'docs/reference/contract.md#a',
      }).error?.includes('alias 循环') === true)
    const cycleBaseline = {
      ...aliasedBaseline,
      redirects: { 'docs/reference/a.md': 'docs/reference/b.md', 'docs/reference/b.md': 'docs/reference/a.md' },
    }
    check('文档 URL：清单 redirect 成环必报',
      analyzeDocUrls(dur, { baseline: cycleBaseline }).problems.some((p) => p.includes('redirect 循环')))
    const driftScan = analyzeDocUrls(dur, { baseline: aliasedBaseline })
    const urlsBaseline = docUrlsGuard.buildBaseline(driftScan)
    check('文档 URL：基线字段 version / command / values 与清单',
      urlsBaseline.version === 1
      && urlsBaseline.command === 'node scripts/check.mjs --write-doc-urls-baseline'
      && typeof urlsBaseline.values.pages === 'number'
      && Array.isArray(urlsBaseline.urls)
      && urlsBaseline.redirects['docs/reference/old.md'] === 'docs/reference/contract.md'
      && urlsBaseline.aliases['docs/reference/contract.md#notes'] === 'docs/reference/contract.md#agent')
    check('文档 URL：基线漂移与缺失指引重跑写命令',
      docUrlsGuard.judge(driftScan, { ...urlsBaseline, values: { ...urlsBaseline.values, urls: 999 } })
        .problems.some((p) => p.includes('--write-doc-urls-baseline'))
      && docUrlsGuard.judge(driftScan, null).problems.some((p) => p.includes('--write-doc-urls-baseline')))
    put(DOC_URLS_BASELINE_PATH, `${JSON.stringify(aliasedBaseline, null, 2)}\n`)
    const finalWrite = writeDocUrlsBaseline(dur, { log: false })
    check('文档 URL：补 alias 后写回保留 alias 且守卫 run 转绿',
      finalWrite !== false
      && JSON.parse(readFileSync(join(dur, DOC_URLS_BASELINE_PATH), 'utf8')).aliases['docs/reference/contract.md#notes'] === 'docs/reference/contract.md#agent'
      && docUrlsGuard.run({ root: dur }).status === 'ok')
  } finally {
    rmSync(uTree.dir, { recursive: true, force: true })
  }

  // pnpm store 守卫：store 归属、软链、跨 worktree 引用与降级判定都要有牙。
  const pnpmBase = (overrides = {}) => ({
    currentRoot: overrides.currentRoot ?? '/repo/.agents/worktrees/a',
    canonical: { root: '/repo/.pnpm/store', resolved: '/repo/.pnpm/store/v11', exists: true, probe: { ok: overrides.mainWritable ?? true } },
    worktrees: [
      { path: '/repo', isMain: true, local: { root: '/repo/.pnpm/store', resolved: '/repo/.pnpm/store/v11' }, localStoreExists: false, legacyStoreExists: false, nodeModules: overrides.mainNm ?? { kind: 'managed', storeDir: '/repo/.pnpm/store/v11' } },
      { path: '/repo/.agents/worktrees/a', isMain: false, local: { root: '/repo/.agents/worktrees/a/.pnpm/store', resolved: '/repo/.agents/worktrees/a/.pnpm/store/v11' }, localStoreExists: false, legacyStoreExists: false, nodeModules: overrides.childNm ?? { kind: 'managed', storeDir: '/repo/.pnpm/store/v11' } },
      { path: '/repo/.agents/worktrees/b', isMain: false, local: { root: '/repo/.agents/worktrees/b/.pnpm/store', resolved: '/repo/.agents/worktrees/b/.pnpm/store/v11' }, localStoreExists: false, legacyStoreExists: false, nodeModules: overrides.otherNm ?? { kind: 'missing' } },
    ],
  })
  const pnpmCodes = (state) => judgePnpmStoreState(state).violations.map((violation) => violation.code)
  check('pnpm store：规范的 canonical store 合法', pnpmCodes(pnpmBase()).length === 0)
  check('pnpm store：node_modules 软链必须报', pnpmCodes(pnpmBase({ mainNm: { kind: 'symlink', target: '../x' } })).includes('linked-node-modules'))
  check('pnpm store：全局 store 必须报', pnpmCodes(pnpmBase({ mainNm: { kind: 'managed', storeDir: '/home/u/.local/share/pnpm/store/v11' } })).includes('foreign-store'))
  check('pnpm store：主工作区指向子 worktree store 必须报', pnpmCodes(pnpmBase({ mainNm: { kind: 'managed', storeDir: '/repo/.agents/worktrees/a/.pnpm/store/v11' } })).includes('cross-worktree-store'))
  check('pnpm store：子 worktree 指向另一个子 worktree store 必须报', pnpmCodes(pnpmBase({ childNm: { kind: 'managed', storeDir: '/repo/.agents/worktrees/b/.pnpm/store/v11' } })).includes('cross-worktree-store'))
  check('pnpm store：主 store 可写却用本地降级必须报', pnpmCodes(pnpmBase({ childNm: { kind: 'managed', storeDir: '/repo/.agents/worktrees/a/.pnpm/store/v11' } })).includes('fallback-despite-main-store'))
  check('pnpm store：主 store 不可写时本地降级合法', pnpmCodes(pnpmBase({ mainWritable: false, childNm: { kind: 'managed', storeDir: '/repo/.agents/worktrees/a/.pnpm/store/v11' } })).length === 0)
  check('pnpm store：用 canonical store 且主 store 不可写仍合法', pnpmCodes(pnpmBase({ mainWritable: false })).length === 0)

  return { failures, total }
}

export function runSelfTest() {
  const self = selfTest()
  const ok = self.failures.length === 0
  return {
    kind: 'self-test',
    status: ok ? 'ok' : 'fail',
    detail: ok ? `${self.total} 条断言全部有牙` : `${self.failures.length}/${self.total} 条判定失灵`,
    problems: ok ? [] : [{ kind: 'self-test', text: `self-test 失败：${self.failures.length}/${self.total} 条判定失灵（守卫本身不可信）` }],
    errors: self.failures.map((failure) => `${red('FAIL')} ${failure}`),
  }
}
