/**
 * self-test 检查：守卫自身有牙。
 *
 * 用合成坏输入断言其它检查模块的每条判定都能报错；守卫本身失灵时，
 * 后续任何“通过”都不可信。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { analyzeBarePaths, parseAnchors, parseBarePaths, resolveAnchor } from './anchors.mjs'
import { hostRuntimeDeps } from './bundle.mjs'
import { analyzeUiCopy, DICTIONARY_EXPORT, extractDictionaryKeys, extractKeys, TEXTY_ATTRIBUTES } from './i18n-ast.mjs'
import { checkImportMatrix, scanImports } from './matrix.mjs'
import { parseSourceFile } from './parse-cache.mjs'
import { findScratchDirs, runScratch } from './scratch.mjs'
// 两条扫描各有自己的棘轮，名字必须分开（#132 §5：数字不能混用）。
import { ALLOWLIST_CEILING as SHAPE_ALLOWLIST_CEILING, hostSourceFiles, judgeShapeProbes, runShapeRule, scanShapeProbes, SHAPE_ALLOWLIST } from './shape-rule.mjs'
import { DEPENDENCY_ALLOWLIST, ALLOWLIST_CEILING, collectHostDependencies, declaredHostVersions, missingDependencies, stripRange, vendorShape } from './pin-guard.mjs'
import { selectSteps, skippedNotes } from './steps.mjs'
import { buildBaseline, collectUiCopy, DICTIONARY_PATH, judgeUiCopy, readDictionaryKeys } from './ui-copy.mjs'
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
    // pin 守卫：每条判定都要有牙。坏输入必须报，好输入必须不报——只测一半的守卫，
    // 会在真正该报的时候沉默，而沉默比误报贵得多。
    check('pin 守卫：宿主包按版本分组，cordis 家族不混进来', (() => {
      const byVersion = declaredHostVersions({ devDependencies: { '@deepseek-ai/dsh-tools': '1.0.0', '@deepseek-ai/cordis': '~4.2.0', 'js-yaml': '4' } })
      return byVersion.size === 1 && byVersion.get('1.0.0')?.length === 1
    })())
    check('pin 守卫：两个宿主版本 = 内部不一致', declaredHostVersions({ devDependencies: { '@deepseek-ai/a': '1.0.0', '@deepseek-ai/b': '2.0.0' } }).size === 2)
    check('pin 守卫：stripRange 去掉 ~ ^ 与比较符', stripRange('~4.2.0') === '4.2.0' && stripRange('^1.0.0') === '1.0.0' && stripRange('>=2.0.0') === '2.0.0')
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
      put('src/control/client-errors.ts', 'export const e = 1\n')
      put('src/control/index.ts', 'export const e = 1\nexport function evaluateAgentQuery(): string { return \'q\' }\n')
      put('src/dsh/client/chunk-contracts.ts', 'export interface ChunkProps { readonly p: string }\n')
      put('src/dsh/client/chunk-loader.ts', 'export function load(): Promise<unknown> { return Promise.resolve(1) }\n')
      put('src/dsh/client/observable.ts', 'export function observableOf(value: unknown): unknown { return value }\n')
      put('src/client/index.ts', 'export { Page } from \'./ui-react.ts\'\n')
      put('src/client/ui-react.ts', 'import { e } from \'../control/client-errors.ts\'\nimport { load } from \'../dsh/client/chunk-loader.ts\'\nimport { createElement } from \'react\'\nexport function Page(): unknown { return createElement(\'div\', null, e, load) }\n')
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
      // 三个发布 chunk 收进 client 包；第三方库随包 vendor，宿主包与 node:* 仍禁止。
      put('src/client/chunks/editor/index.ts', 'import type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { layoutDocument } from \'./layout.ts\'\nexport const props: ChunkProps = { p: layoutDocument() }\n')
      put('src/client/chunks/editor/layout.ts', 'import { EditorState } from \'@codemirror/state\'\nexport function layoutDocument(): string { return EditorState.allowMultipleSelections.toString() }\n')
      put('src/client/chunks/list/rows.ts', 'export const rows: string[] = []\n')
      put('src/client/chunks/list/index.tsx', 'import { createElement as h } from \'react\'\nimport { useTable } from \'@tanstack/react-table\'\nimport { evaluateAgentQuery } from \'../../../control/index.ts\'\nimport type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { rows } from \'./rows.ts\'\nexport const view = (props: ChunkProps) => h(\'div\', null, useTable, evaluateAgentQuery(), rows, props)\n')
      put('src/client/chunks/registry/pane.tsx', 'export const pane = 1\n')
      put('src/client/chunks/registry/index.tsx', 'import { createElement as h } from \'react\'\nimport { evaluateAgentQuery } from \'../../../control/index.ts\'\nimport type { ChunkProps } from \'../../../dsh/client/chunk-contracts.ts\'\nimport { pane } from \'./pane.tsx\'\nexport const view = (props: ChunkProps) => h(\'div\', null, evaluateAgentQuery(), pane, props)\n')
      check('matrix client 三个 chunk 子层零违规（白名单 + vendor 第三方库）', checkImportMatrix(mtmp).length === 0)
      const violation = (name, file, content, needle) => {
        put(file, content)
        check(name, checkImportMatrix(mtmp).some((p) => p.includes(needle)))
      }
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
      violation('matrix chunk 类型查询引用宿主包应报错', 'src/client/chunks/list/bad-type-host.ts', 'export type Ctx = import(\'@deepseek-ai/cordis\').Context\n', 'bad-type-host.ts:1 引用宿主包 "@deepseek-ai/cordis"')
      // contract 层对任何包一律报「引用外部包」（既有判定，非本票新增）。
      violation('matrix contract 类型查询引用宿主包应报错', 'src/contract/bad-type-host.ts', 'export type Ctx = import(\'@deepseek-ai/cordis\').Context\n', 'bad-type-host.ts:1 引用外部包 "@deepseek-ai/cordis"')
      violation('matrix client 类型查询引用 node 内置应报错', 'src/client/bad-type-node.ts', 'export type S = import(\'node:fs\').Stats\n', 'bad-type-node.ts:1 引用 "node:fs"')
      put('src/dsh/host/type-query.ts', 'export type Cordis = typeof import(\'@deepseek-ai/cordis\')\n')
      check('matrix dsh 层 typeof import(cordis) 类型查询仍放行', !checkImportMatrix(mtmp).some((p) => p.includes('type-query.ts')))
      put('src/index.ts', 'export { f } from \'./catalog/inner.ts\'\n')
      check('matrix 入口走深路径应报错', checkImportMatrix(mtmp).some((p) => p.includes('src/index.ts:1')))
    } finally {
      rmSync(mtmp, { recursive: true, force: true })
    }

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
    }  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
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
