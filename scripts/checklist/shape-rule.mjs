/**
 * 形状规则守卫（#132 §5 / 票 #134）：`src/dsh/host/` 的 `typeof x.method` 探测点，
 * **要么紧邻 `throw`、要么在允许名单里**。
 *
 * 为什么需要它：本仓的宿主镜像只做**结构探测**（ADR-0001，不 import 宿主包），所以宿主
 * 改名/删方法时镜像不会编译失败，只会静默退化成 `undefined`。第 7 项 pin 守卫的 (d) 面查
 * 的是「探测到的 (服务键, 方法名) 对在 pin 的 catalog 里还在不在」，只覆盖 13 个探测点里的
 * 4 个（其余探测点归属不到服务键）。本条守的是另一半、也是更根本的一半：**代码有没有承认
 * 自己在降级**——探测失败时是抛错（fail-closed），还是悄悄返回 `undefined` / `false`。
 *
 * 判据是**纯语法形状**，不碰宿主 API、不读 `.vendor`：
 *   - 探测点 = `typeof <表达式> === 'function'` / `!== 'function'`（`==` / `!=` 同样算，
 *     字符串在左侧也认）。操作数可以是成员表达式 `x.m`、下标表达式 `x[m]`、裸标识符 `m`。
 *   - 合规 = 该比较出现在 `if` 或三元条件里，且**它的分支里含 `throw`**。分支里的 `throw`
 *     必须是这一分支真会执行到的：嵌在函数/箭头函数里的不算（不在分支执行路径上）。
 *     口径照 #132 §5 的实测定义（「探测所在 if 的 then 体内含 throw」），并放宽到 else：
 *     `if (typeof x.m === 'function') { use() } else { throw … }` 是正确的 fail-closed 形状，
 *     不能因为极性写反而漏判。
 *   - 不合规 = 其余一切形状（`return undefined`、三元返回、`const ok = …`、catch 里的条件
 *     重抛……）。它们必须逐条进允许名单，并在名单里写明理由。
 *
 * **已知漏报（票面已记，不是 bug）**：`summon.ts:488` 的 `throw` 是 `catch` 里的条件重抛
 * `if (signal.aborted)`，严格口径下算通过，但它不是无条件守卫。判据不区分「catch 里的
 * throw」，因为那会把「异常时重抛」误当「拿不到能力就抛错」；这类形状由 `strictPasses` 的
 * `throwInCatch` 标出来（跑 `--verbose` 可见），修批一时人工收紧。漏报不制造假红，这是
 * 有意的方向选择：守卫的假红会让人习惯性绕过它。
 *
 * 允许名单的键是 `相对路径#函数名`，覆盖的成员逐条列在 `members` 里，**不用行号**：修 15 项
 * 会大幅移动行号，行号键会在第一次改动后就静默指错（`anchors.mjs` 只查范围不查内容，同样
 * 的问题）。函数名在重排中稳定，改名/挪函数时则会变——那正是需要人重看一眼的时刻；同一
 * 函数里新增一个**别的**成员探测也照常报（`members` 是白名单，不是整函数豁免）。
 *
 * 四处刻意的取舍：
 *   1. **只认 `if` / 三元**，不认 `assert()` 之类的自定义闸门：本仓没有这种写法，先不猜。
 *   2. **棘轮只许降**（`ALLOWLIST_CEILING`，与 `ui-copy` 的基线同法）：名单每一条都是守卫
 *      看不见的地方。#132 §5 裁决首次定 12，修完批一（第 1、4 项抛错）后收紧到 10。
 *      注意这与 `pin-guard.mjs` 的 `ALLOWLIST_CEILING = 1` **是两条不同的扫描**，不要混用。
 *   3. **名单条目必须能对上真实探测点**（键与成员都要对得上）：对不上说明探测点被删/改名
 *      了，名单成了注释——报错逼人收紧，否则棘轮会在「删了代码但名单没减」时失效。
 *   4. **发现面空转要报**：`src/dsh/host/` 一个探测点都扫不到时不能当作 0 违规通过。
 */
import { readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import ts from 'typescript'
import { listFiles } from './files.mjs'
import { ROOT } from './paths.mjs'
import { parseSourceFile } from './parse-cache.mjs'

/** 探测点扫描面：宿主镜像目录（`src/dsh/host/` 下所有 `.ts`）。 */
export const HOST_DIR = 'src/dsh/host'

/**
 * 允许名单：本仓**有意**不抛错的探测点，每条必须写明理由。
 *
 * 只放真正需要的条目。名单里的每一条都是一处守卫看不见的地方，多放一条就多一个可以静默
 * 退化的角落——所以宁可让守卫报出来、再决定要不要加，也不要预先塞满。
 *
 * `members` 是该函数里被这条覆盖的探测成员（`[method]` 表示下标表达式）；`service` 是探测
 * 点归属的服务键（归属不到时 `null`）——本条的判定不看它，但修 15 项时要拿它和 pin 守卫
 * (d) 面的 catalog 对账，写下来比事后重推便宜。
 *
 * 12 条对应 #132 §5 的实测底账：13 个探测点里严格口径通过 1 个（`summon.ts:488`，见模块头
 * 的「已知漏报」），其余 12 个逐条列出。修完批一后第 1、4 项抛错，删掉对应两条并把
 * `ALLOWLIST_CEILING` 收紧到 10。
 */
export const SHAPE_ALLOWLIST = new Map([
  ['src/dsh/host/catalog.ts#callableService', {
    members: ['[method]'],
    service: null,
    reason: '通用服务读取器：方法名是运行时参数（`[method]`），无法为任意服务名写 throw；读不到就返回 undefined 由调用方决定降级，正是它被设计出来的用途（清单第 8、9 项修的是调用方，不是这里）',
  }],
  ['src/dsh/host/core.ts#optionalSelectionPolicy', {
    members: ['allowedRoutes'],
    service: 'subagentModelSelection',
    reason: '清单第 1 项：现状 fail-open；M4 批一把它改成抛错后删掉本条、棘轮收紧到 10（#132 §3.1 第 1 项）',
  }],
  ['src/dsh/host/core.ts#optionalAssembly', {
    members: ['plan', 'registerAssemblySections'],
    service: 'agentAssembly',
    reason: '装配服务缺席是常态（没有装配行的会话）：双成员探测任一缺失就整体判缺席，调用方回落到本仓直算，不是降级；两个探测在同一个返回表达式里，故共用一条',
  }],
  ['src/dsh/host/core.ts#optionalDefaultPair', {
    members: ['currentSelection'],
    service: 'agentDefaultModel',
    reason: '内置 `dsh-default` 别名的可选依赖：服务缺席等于「没有内置别名」，是产品语义而不是降级（没有可抛的错误对象，也没有需要保护的授权边界）',
  }],
  ['src/dsh/host/prompt-preview.ts#readStaticConfig', {
    members: ['entries'],
    service: 'loader',
    reason: '预览的只读数据源：loader 缺席时预览必须仍然返回，只是缺 `staticConfig` 这一项缺口（清单第 11 / 13 项的缺口机制），抛错会把整次预览打掉',
  }],
  ['src/dsh/host/prompt-preview.ts#presetComposedIn', {
    members: ['composedPreset'],
    service: 'agentPresets',
    reason: '清单第 12 项：改动面只在 catch 分支（抛错 → undefined），探测点保持「读不到就不猜」，返回类型改 `boolean | undefined` 后由调用方读那个字段',
  }],
  ['src/dsh/host/prompt-preview.ts#safePlan', {
    members: ['plan'],
    service: 'agentAssembly',
    reason: '清单第 13 项：装配服务缺席时回落到本仓直算（`planAssembly`）是显式设计；规划失败要变成缺口项，不是抛错',
  }],
  ['src/dsh/host/prompt-preview.ts#contextOf', {
    members: ['get'],
    service: null,
    reason: '探测的是 Agent 的 context 自身形状（`candidate.get`），不是服务成员：`SERVICE_API` 只收服务，这类非服务对象形状永远归属不到服务键',
  }],
  ['src/dsh/host/prompt-preview.ts#modelSelectionOf', {
    members: ['current'],
    service: null,
    reason: '探测 `agent.model.current`，同样是非服务对象形状；方法缺席时「没有模型选择」是合法状态，调用方据此不给模型行',
  }],
  ['src/dsh/host/providers.ts#isAgentProviders', {
    members: ['registerAgentProvider'],
    service: null,
    reason: '类型谓词（`value is AgentProviders`）：形状不对返回 false 后回落到 `ctx.get`，是有意的双通道交接（宿主 loader 的 `apply(ctx, config)` 第二参可能是行配置），不是降级',
  }],
  ['src/dsh/host/summon.ts#installRestrictions', {
    members: ['restrict'],
    service: 'tools',
    reason: '清单第 4 项：现状只 warn、掩码不生效；M4 批一把它改成抛错后删掉本条、棘轮收紧到 10（#132 §3.1 第 4 项）',
  }],
  ['src/dsh/host/ui-host.ts#optionalConnection', {
    members: ['admit'],
    service: 'connection',
    reason: '清单第 3 项：裁决选「恒拒 403」而不是挂载时抛错——面板是用户唯一的自救入口，挂载抛错等于把它一起拿掉；围栏坏了显式打在每一个请求上（#132 §3.2 第 3 项）',
  }],
])

/**
 * 棘轮：允许名单只许减不许增。
 *
 * 12 是 #132 §5 对**本仓当前源码**实测出来的真实缺口（13 个探测点、严格口径 1 个通过、
 * 其余 12 个进名单）。修完批一（第 1、4 项抛错）后收紧到 10。
 */
export const ALLOWLIST_CEILING = 12

/** 去掉括号 / 断言 / 非空断言，拿到真正的操作数。 */
function unwrap(node) {
  let current = node
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isTypeAssertionExpression(current) || ts.isNonNullExpression(current)) current = current.expression
  return current
}

/** 探测到的成员名：`x.m` -> `m`，`x[m]` -> `[method]`，裸标识符 -> 标识符文本。 */
function memberOf(node, sf) {
  const inner = unwrap(node)
  if (ts.isPropertyAccessExpression(inner)) return inner.name.getText(sf)
  if (ts.isElementAccessExpression(inner)) return `[${inner.argumentExpression.getText(sf)}]`
  if (ts.isIdentifier(inner)) return inner.getText(sf)
  return '<expression>'
}

/** 探测点所在的函数名（名单键的稳定部分）；顶层返回 `<top>`。 */
function enclosingFunctionName(ancestors, sf) {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const node = ancestors[index]
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isFunctionExpression(node)) {
      return node.name === undefined ? '<anonymous>' : node.name.getText(sf)
    }
    if (ts.isArrowFunction(node)) {
      const owner = ancestors[index - 1]
      if (owner !== undefined && ts.isVariableDeclaration(owner) && ts.isIdentifier(owner.name)) return owner.name.text
      return '<anonymous>'
    }
  }
  return '<top>'
}

/**
 * 分支里有没有 `throw`；`inCatch` 记下它是否落在 catch 子句里（#132 §5 的已知漏报）。
 *
 * 嵌在函数/箭头函数里的 `throw` 不算：它不在分支的执行路径上，只是定义了一个可能抛的
 * 闭包。不排除它等于把「随便包一层函数」当成合规，守卫会立刻退化成注释。
 */
function findThrow(node) {
  if (node === undefined) return { found: false, inCatch: false }
  const walk = (current, inCatch) => {
    if (ts.isFunctionLike(current)) return { found: false, inCatch: false }
    if (ts.isThrowStatement(current)) return { found: true, inCatch }
    let result = { found: false, inCatch: false }
    ts.forEachChild(current, (child) => {
      if (result.found) return
      const next = walk(child, inCatch || ts.isCatchClause(current))
      if (next.found) result = next
    })
    return result
  }
  return walk(node, false)
}

/** 两个分支的 throw 探测结果合起来：任一侧有 `throw` 即合规；catch 里的算带 caveat。 */
function mergeBranches(a, b) {
  if (a.found) return { guarded: true, inCatch: a.inCatch }
  if (b.found) return { guarded: true, inCatch: b.inCatch }
  return { guarded: false, inCatch: false }
}

/**
 * 比较节点所在的条件有没有把「拿不到能力」交给 `throw`。
 *
 * 只看 `if` / 三元；`then` 与 `else` 任一侧含 `throw` 都算合规——判据不区分极性，是因为
 * 极性的两种写法都是正确形状（`!==` 抛 then、`===` 抛 else），而写反极性的错误形状本来
 * 就过不了任何一条。放宽到两侧的代价只是多几个漏报，不会制造假红。
 */
function guardOf(comparison, ancestors) {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const node = ancestors[index]
    if (ts.isIfStatement(node) && node.expression.pos <= comparison.pos && comparison.end <= node.expression.end) {
      return mergeBranches(findThrow(node.thenStatement), findThrow(node.elseStatement))
    }
    if (ts.isConditionalExpression(node) && node.condition.pos <= comparison.pos && comparison.end <= node.condition.end) {
      return mergeBranches(findThrow(node.whenTrue), findThrow(node.whenFalse))
    }
  }
  return { guarded: false, inCatch: false }
}

/** 相等比较的四个运算符（`==` / `!=` / `===` / `!==`）。 */
function isEquality(kind) {
  return kind === ts.SyntaxKind.EqualsEqualsToken || kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
}

/**
 * 从一个源文件里抽探测点。
 *
 * 判定只依赖语法形状，不解析类型、不解析符号——这也是它误报率为 0 的原因：它不会「不该报
 * 的报了」，只会「该报的没报」。那一半由第 7 项 pin 守卫的 (d) 面管：两条扫描互补，缺一
 * 不可（#119 / #132 §5）。
 */
export function scanShapeProbes(file, text) {
  const sf = parseSourceFile(file, text)
  const probes = []
  const ancestors = []
  const visit = (node) => {
    if (ts.isTypeOfExpression(node)) {
      const parent = ancestors[ancestors.length - 1]
      if (parent !== undefined && ts.isBinaryExpression(parent) && isEquality(parent.operatorToken.kind)) {
        const other = parent.left === node ? parent.right : parent.left
        if (ts.isStringLiteral(other) && other.text === 'function') {
          const verdict = guardOf(parent, ancestors)
          probes.push({
            file,
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            fn: enclosingFunctionName(ancestors, sf),
            member: memberOf(node.expression, sf),
            compliant: verdict.guarded,
            throwInCatch: verdict.guarded && verdict.inCatch,
          })
        }
      }
    }
    ancestors.push(node)
    ts.forEachChild(node, visit)
    ancestors.pop()
  }
  visit(sf)
  return probes
}

/** `src/dsh/host/` 下所有 `.ts` 的内容，键是仓库相对路径（POSIX 分隔符）。 */
export function hostSourceFiles(root = ROOT) {
  const dir = join(root, HOST_DIR)
  const files = {}
  for (const name of listFiles(dir)) {
    if (!name.endsWith('.ts')) continue
    files[`${HOST_DIR}/${name.split(sep).join('/')}`] = readFileSync(join(dir, name), 'utf8')
  }
  return files
}

/** 名单键：`相对路径#函数名`。 */
function keyOf(probe) {
  return `${probe.file}#${probe.fn}`
}

/**
 * 判定：每条探测点要么紧邻 throw，要么在名单里；名单条目要能对上探测点、要有理由、不超棘轮。
 *
 * 五类问题各自独立报，一条坏了不掩盖另一条：
 *   1. 裸探测点（既不合规也不在名单）——本条守卫的主目标。
 *   2. 名单条目的键对不上任何探测点——探测点被删/改名了，名单退化成注释。
 *   3. 名单条目列了 `members` 里某个成员，但该函数里没有这个探测——同上，收窄到成员级。
 *   4. 名单条目没写理由——没有理由的名单会立刻退化成注释（与 pin 守卫同法）。
 *   5. 名单超棘轮上限 / 发现面空转——守卫自己失灵时的兜底。
 */
export function judgeShapeProbes(probes, allowlist = SHAPE_ALLOWLIST, { ceiling = ALLOWLIST_CEILING } = {}) {
  const problems = []
  const seen = new Set()
  const push = (text) => {
    if (seen.has(text)) return
    seen.add(text)
    problems.push({ kind: 'shape-rule', text })
  }
  const byKey = new Map()
  for (const probe of probes) {
    const list = byKey.get(keyOf(probe)) ?? []
    list.push(probe)
    byKey.set(keyOf(probe), list)
  }
  let allowlisted = 0
  let strict = 0
  const caveats = []
  for (const probe of probes) {
    if (probe.compliant) {
      strict += 1
      if (probe.throwInCatch) caveats.push(`${probe.file}:${probe.line} ${probe.fn}.${probe.member}`)
      continue
    }
    const entry = allowlist.get(keyOf(probe))
    if (entry !== undefined && Array.isArray(entry.members) && entry.members.includes(probe.member)) {
      allowlisted += 1
      continue
    }
    push(`${probe.file}:${probe.line} 的探测点 ${probe.fn}.${probe.member} 既不紧邻 throw（探测失败时没有抛错），也不在允许名单里 → 改成 fail-closed（拿不到能力就抛错），或按形状在 SHAPE_ALLOWLIST 里加一条并写明理由`)
  }
  for (const [key, entry] of allowlist) {
    const list = byKey.get(key)
    if (list === undefined) {
      push(`允许名单条目 ${key} 对不上任何探测点：探测点被删/改名了，名单成了注释 → 删掉这条并把 ALLOWLIST_CEILING 收紧到 ${Math.max(0, allowlist.size - 1)}`)
      continue
    }
    if (typeof entry?.reason !== 'string' || entry.reason.trim() === '') push(`允许名单条目 ${key} 没有理由：没有理由的名单会立刻退化成注释（理由要说清「为什么这里不能抛错」）`)
    if (!Array.isArray(entry?.members) || entry.members.length === 0) {
      push(`允许名单条目 ${key} 没列 members：条目必须点名它覆盖哪个探测成员，否则整个函数都被豁免`)
      continue
    }
    const present = new Set(list.map((probe) => probe.member))
    for (const member of entry.members) {
      if (!present.has(member)) push(`允许名单条目 ${key} 列的成员 ${member} 在该函数里没有对应探测点 → 删掉这个成员，名单要与源码逐条对得上`)
    }
  }
  if (allowlist.size > ceiling) push(`允许名单 ${allowlist.size} 条，超过棘轮上限 ${ceiling}：名单只许降不许增（棘轮）`)
  if (probes.length === 0) push(`发现面空转：${HOST_DIR} 下一个探测点都没扫到——遍历坏了或扫描根被收窄，不能当作 0 违规通过`)
  return { problems, allowlisted, strict, caveats, total: probes.length }
}

/**
 * 守卫主体。返回 `{ kind, status, detail, problems }`，与其余步骤同形。
 *
 * 不读 `.vendor`、不读宿主 `node_modules`：`dshSource` 收下但不用，这是它相对第 7 项 (d) 面
 * 的唯一优势（新克隆无 vendor 也能跑，`DSH_SOURCE=/nonexistent` 下同样通过）。
 */
export function runShapeRule({ root = ROOT, verbose = false, allowlist = SHAPE_ALLOWLIST, ceiling = ALLOWLIST_CEILING } = {}) {
  const probes = Object.entries(hostSourceFiles(root)).flatMap(([file, text]) => scanShapeProbes(file, text))
  const verdict = judgeShapeProbes(probes, allowlist, { ceiling })
  const notes = []
  if (verdict.caveats.length > 0) {
    notes.push(`严格口径通过但 throw 在 catch 里（条件重抛，不是无条件守卫）：${verdict.caveats.join('、')}（#132 §5 已知漏报）`)
  }
  if (verbose) {
    for (const probe of probes) notes.push(`${probe.compliant ? '✓' : '·'} ${probe.file}:${probe.line} ${probe.fn}.${probe.member}`)
  }
  const lines = new Set(probes.map((probe) => `${probe.file}:${probe.line}`)).size
  const count = `${lines} 行 / ${verdict.total} 处探测 · 严格合规 ${verdict.strict} · 名单 ${allowlist.size} 条（覆盖 ${verdict.allowlisted} 处，上限 ${ceiling}）`
  if (verdict.problems.length > 0) {
    return {
      kind: 'shape-rule',
      status: 'fail',
      detail: `${count} · ${verdict.problems.length} 个问题`,
      problems: verdict.problems,
      errors: verdict.problems.map((problem) => problem.text),
      notes,
    }
  }
  return {
    kind: 'shape-rule',
    status: 'ok',
    detail: count,
    problems: [],
    notes,
  }
}
