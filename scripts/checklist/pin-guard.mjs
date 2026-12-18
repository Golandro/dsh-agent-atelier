/**
 * pin 一致性守卫：本仓 pin 的宿主版本，与 vendor 树里真实的那个版本，是不是同一个。
 *
 * 为什么需要它：`src/dsh/host/` 是宿主 API 的结构镜像（ADR-0001，不 import 宿主包），
 * 所以宿主改名时镜像**不会编译失败**，只会静默退化成 `undefined`。这是本仓最主要的
 * 升版风险，而它不体现在任何类型检查里。
 *
 * 三面判定（裁决见 #119）：
 *   (a)+(b) `package.json` 里全部精确 pin 的宿主包（peer 与 dev 合计）必须全部等于 vendor 树的版本，
 *           且彼此一致。
 *           不一致是真正的 pin 漂移，**硬失败**。
 *   (c)     cordis 家族 4 个包单独比（`vendor/cordis` 等）。它们的版本谱系独立于
 *           宿主主版本，混进 (a) 的同一断言只会制造假红。
 *   (d)     本仓镜像依赖的 (服务键, 方法名) 对 ⊆ 该 pin 的 catalog。**只 warn**：
 *           它只覆盖 11 个能力探测点里的 4 个，是增量信息，不是「pin 一致」的充分条件。
 *           让它阻塞等于制造假红，最后大家会习惯性绕过守卫。
 *
 * 三种「查不了」都降 warn，但**文案各不相同**——它们都是常态（本机 6 个 worktree 里
 * 4 个是农场），阻塞会让所有人的提交立刻变红，而笼统的一句「跳过」会被读成「查过了」。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'
import { DSH_SOURCE, ROOT } from './paths.mjs'

/** 只有主版本 pin 参与 (a)+(b)；(c) 单独处理，(d) 是 warn。 */
const HOST_SCOPE = '@deepseek-ai/'

/** cordis 家族：版本谱系独立，比对对象是 `vendor/<dir>/package.json`。 */
export const CORDIS_FAMILY = [
  ['@deepseek-ai/cordis', 'cordis'],
  ['@deepseek-ai/schemastery', 'schemastery'],
  ['@deepseek-ai/cordis-plugin-include', 'include'],
  ['@deepseek-ai/cordis-plugin-loader', 'loader'],
]

/** 跑只读 git；清洗会改写仓库指向的环境变量（见 #123：GIT_DIR 污染会静默给出错答案）。 */
function git(args, { cwd }) {
  const env = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  try {
    // maxBuffer: `ls-tree -r` over the host tree is ~40k paths; the 1MB default
    // throws ENOBUFS, which would have been swallowed as "catalog 不可读".
    return { ok: true, stdout: execFileSync('git', args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (error) {
    return { ok: false, stdout: '', stderr: String(error.stderr ?? error.message) }
  }
}

/** 从索引读 gitlink 指向的 commit；没有 gitlink 时返回 undefined（第五形态）。 */
export function pinnedRef(root = ROOT) {
  const staged = git(['ls-files', '--stage', '--', '.vendor/deepseek-harness'], { cwd: root })
  if (!staged.ok) return undefined
  const match = /^160000 ([0-9a-f]{40})/m.exec(staged.stdout)
  return match?.[1]
}

/** `package.json` 里声明的宿主包版本，按版本分组。 */
export function declaredHostVersions(pkg) {
  const all = { ...(pkg.peerDependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  const byVersion = new Map()
  for (const [name, version] of Object.entries(all)) {
    if (!name.startsWith(HOST_SCOPE)) continue
    if (CORDIS_FAMILY.some(([family]) => family === name)) continue
    const bucket = byVersion.get(version) ?? []
    bucket.push(name)
    byVersion.set(version, bucket)
  }
  return byVersion
}
/**
 * vendor 树的形态。#121 的 census：农场、共享克隆、独立副本、缺席、无 gitlink。
 *
 * 判定顺序是刻意的：先看索引有没有 gitlink（没有就没什么可查），再看树在不在，
 * 最后看它有没有自己的对象库。农场没有 `.git`，`git -C` 会向上走到外层仓库并**成功**
 * 返回错误仓库的答案——这正是 #121 实测的「双重静默」，不能靠 exit code 识别。
 */
export function vendorShape(root = ROOT) {
  if (pinnedRef(root) === undefined) return { kind: 'no-gitlink' }
  const vendor = join(root, '.vendor/deepseek-harness')
  if (!existsSync(vendor)) return { kind: 'absent' }
  const toplevel = git(['-C', vendor, 'rev-parse', '--show-toplevel'], { cwd: root })
  if (!toplevel.ok) return { kind: 'absent' }
  if (toplevel.stdout.trim() !== vendor) return { kind: 'farm', resolvedTo: toplevel.stdout.trim() }
  return { kind: 'checkout' }
}

/**
 * vendor 树在 pin 处的版本。
 *
 * 优先读 pin 处的 `package.json`（`git show <pin>:package.json`），而不是工作树里的文件：
 * 工作树可能被改过，pin 才是声明。对象不在库里时返回 `{ ok: false }`——调用方据此
 * 决定是硬失败还是降级，绝不在这里猜。
 */
export function vendorVersionAt(root, pin) {
  const vendor = join(root, '.vendor/deepseek-harness')
  const blob = git(['-C', vendor, 'show', `${pin}:package.json`], { cwd: root })
  if (!blob.ok) return { ok: false, reason: 'missing-object' }
  try {
    return { ok: true, version: JSON.parse(blob.stdout).version }
  } catch {
    return { ok: false, reason: 'unparseable' }
  }
}

/** vendor 树里 cordis 家族某个目录的版本。 */
export function vendorFamilyVersion(root, pin, dir) {
  const vendor = join(root, '.vendor/deepseek-harness')
  const blob = git(['-C', vendor, 'show', `${pin}:vendor/${dir}/package.json`], { cwd: root })
  if (!blob.ok) return { ok: false }
  try {
    return { ok: true, version: JSON.parse(blob.stdout).version }
  } catch {
    return { ok: false }
  }
}

/** `~4.2.0` / `4.2.0` / `^4.2.0` 里那个具体版本。 */
export function stripRange(range) {
  return range.replace(/^[~^>=<\s]+/, '').trim()
}
/**
 * (d)：本仓镜像依赖的 (服务键, 方法名) 对，从 `src/dsh/host/` 的 AST 里提取。
 *
 * 手工维护一张表会漂——本仓已经有过一次「镜像比声明版本新」的漂移（#123：
 * `core.ts` 读的 `allowedRoutes` 在旧 pin 的 catalog 里是空方法表），靠人维护的表
 * 抓不住它。所以从源码提取，并配一张显式允许名单容纳永远查不到的几类。
 */
export function collectHostDependencies(files) {
  const pairs = new Set()
  for (const [file, source] of Object.entries(files)) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    /** Each scope owns its own identifiers: `candidate` in one function is a
     *  different service from `candidate` in the next one. Keying by name alone
     *  silently collapses them and attributes a method to the wrong service —
     *  which is worse than missing it, because it looks like an answer. */
    const keyByScope = new Map()
    const reads = []
    const scopeOf = (node) => {
      let current = node.parent
      while (current !== undefined) {
        if (ts.isFunctionLike(current)) return current
        current = current.parent
      }
      return sf
    }
    const keyIn = (scope) => {
      const existing = keyByScope.get(scope)
      if (existing !== undefined) return existing
      const created = new Map()
      keyByScope.set(scope, created)
      return created
    }

    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const key = serviceKeyOf(node.initializer)
        if (key !== undefined) keyIn(scopeOf(node)).set(node.name.getText(), key)
      }
      // `ctx.inject(['a', 'b'], ...)` declares a dependency on whole services.
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const callee = node.expression
        if (callee.name.getText() === 'inject' && node.arguments.length >= 1) {
          const arg = node.arguments[0]
          if (ts.isArrayLiteralExpression(arg)) {
            for (const element of arg.elements) {
              if (ts.isStringLiteral(element)) pairs.add(`${element.text}.<inject>`)
            }
          }
        }
      }
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        reads.push({ scope: scopeOf(node), variable: node.expression.getText(), method: node.name.getText() })
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)

    // Alias pass: `const candidate = ctx.get('x')` is followed by
    // `const service = candidate as Partial<HostX>`, and the methods are read off
    // `service`. Without following that cast the dependency is never found.
    for (const [scope, table] of keyByScope) {
      let grew = true
      while (grew) {
        grew = false
        for (const node of scopeChildren(scope)) {
          if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) continue
          const name = node.name.getText()
          if (table.has(name)) continue
          const alias = unwrapAlias(node.initializer)
          if (alias === undefined) continue
          const key = table.get(alias) ?? lookupOutward(keyByScope, scope, alias)
          if (key === undefined) continue
          table.set(name, key)
          grew = true
        }
      }
    }

    for (const { scope, variable, method } of reads) {
      const key = lookupOutward(keyByScope, scope, variable)
      if (key !== undefined) pairs.add(`${key}.${method}`)
    }
  }
  return [...pairs].sort()
}

/**
 * `ctx.get('literal')` -> `literal`; anything else -> undefined.
 *
 * The cast is unwrapped first because the mirror writes both shapes:
 * `const candidate: unknown = ctx.get('x')` and
 * `const service = ctx.get('x') as Partial<HostX> | undefined`. Only the first
 * is a bare call, so testing the initializer without unwrapping misses every
 * `as`-annotated read — half the dependencies, silently.
 */
function serviceKeyOf(init) {
  if (init === undefined) return undefined
  const inner = ts.isAsExpression(init) || ts.isSatisfiesExpression(init) ? init.expression : init
  if (!ts.isCallExpression(inner)) return undefined
  if (!ts.isPropertyAccessExpression(inner.expression)) return undefined
  if (inner.expression.name.getText() !== 'get') return undefined
  if (inner.arguments.length !== 1) return undefined
  const arg = inner.arguments[0]
  return ts.isStringLiteral(arg) ? arg.text : undefined
}

/** `x as T` / `x satisfies T` / `<T>x` / a bare identifier -> the identifier name. */
function unwrapAlias(init) {
  if (init === undefined) return undefined
  if (ts.isIdentifier(init)) return init.getText()
  if (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isTypeAssertionExpression(init)) {
    return ts.isIdentifier(init.expression) ? init.expression.getText() : undefined
  }
  return undefined
}

/** Nearest binding for `name`, walking outward through enclosing function scopes. */
function lookupOutward(keyByScope, scope, name) {
  let current = scope
  while (current !== undefined) {
    const key = keyByScope.get(current)?.get(name)
    if (key !== undefined) return key
    current = ts.isSourceFile(current) ? undefined : enclosingScope(current)
  }
  return undefined
}

/** The scope that encloses a given scope. */
function enclosingScope(node) {
  let current = node.parent
  while (current !== undefined) {
    if (ts.isFunctionLike(current)) return current
    current = current.parent
  }
  return undefined
}

/** Every node directly inside a scope, function bodies included but not nested scopes. */
function scopeChildren(scope) {
  const out = []
  const visit = (node) => {
    if (node !== scope && ts.isFunctionLike(node)) return
    if (ts.isVariableDeclaration(node)) out.push(node)
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return out
}

/**
 * (d) 的允许名单：本仓依赖、但**永远查不到**的条目，每条必须写明理由。
 *
 * 只放真正需要的条目。名单里的每一条都是一处守卫看不见的地方，多放一条就多一个
 * 可以静默退化的角落——所以宁可让守卫报出来、再决定要不要加，也不要预先塞满。
 *
 * 理由强制非空不是形式主义：没有理由的名单会立刻退化成注释，而注释不会因为宿主
 * 删了一个服务就变红。
 */
export const DEPENDENCY_ALLOWLIST = new Map([
  ['loader.entries', 'loader 由 cordis-plugin-loader 提供，不在 harness catalog 里（#123 实测唯一一条）'],
])

/**
 * 棘轮：允许名单只许减不许增（与 ui-copy 的 `BASELINE_PATH` 同法）。
 *
 * 当前值 1，是 (key, method) 这一面对**本仓当前源码**实测出来的真实缺口。
 * #119 里提到的「10」是另一条扫描（`typeof x.method` 形状规则）的数字，不要搬过来：
 * 两条扫描覆盖面不同，把数字混用会让这条棘轮从第一天起就形同虚设。
 */
export const ALLOWLIST_CEILING = 1
/** 读该 pin 的 catalog，产出 (服务键 -> 方法名集合)。查不到时返回 undefined。 */
export function catalogAt(root, pin) {
  const vendor = join(root, '.vendor/deepseek-harness')
  const listing = git(['-C', vendor, 'ls-tree', '-r', '--name-only', pin], { cwd: root })
  if (!listing.ok) return undefined
  const matches = listing.stdout
    .split('\n')
    .filter((path) => /\/src\/api-catalog\.ts$/.test(path) && !path.includes('/client/'))
  if (matches.length !== 1) return undefined
  const blob = git(['-C', vendor, 'show', `${pin}:${matches[0]}`], { cwd: root })
  if (!blob.ok) return undefined
  const sf = ts.createSourceFile(matches[0], blob.stdout, ts.ScriptTarget.Latest, true)
  const services = new Map()
  let table = null
  const visit = (node) => {
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (decl.name.getText() === 'SERVICE_API' && decl.initializer !== undefined && ts.isArrayLiteralExpression(decl.initializer)) table = decl.initializer
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (table === null) return undefined
  for (const entry of table.elements) {
    if (!ts.isObjectLiteralExpression(entry)) continue
    let key
    const methods = new Set()
    for (const prop of entry.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      if (prop.name.getText() === 'key' && ts.isStringLiteral(prop.initializer)) key = prop.initializer.text
      if (prop.name.getText() === 'methods' && ts.isArrayLiteralExpression(prop.initializer)) {
        for (const method of prop.initializer.elements) {
          if (!ts.isObjectLiteralExpression(method)) continue
          for (const field of method.properties) {
            if (!ts.isPropertyAssignment(field) || field.name.getText() !== 'signature') continue
            if (!ts.isStringLiteral(field.initializer)) continue
            const open = field.initializer.text.indexOf('(')
            if (open < 0) continue
            methods.add(field.initializer.text.slice(0, open).replace(/<.*$/, '').replace(/^\*+/, '').trim())
          }
        }
      }
    }
    if (key !== undefined) services.set(key, methods)
  }
  return services
}

/** (d)：哪些依赖对在该 pin 的 catalog 里查不到。跳过允许名单里的条目。 */
export function missingDependencies(pairs, catalog) {
  const missing = []
  for (const pair of pairs) {
    if (DEPENDENCY_ALLOWLIST.has(pair)) continue
    const [key, method] = pair.split('.')
    if (method === '<inject>') {
      if (!catalog.has(key)) missing.push(pair)
      continue
    }
    const methods = catalog.get(key)
    if (methods === undefined || !methods.has(method)) missing.push(pair)
  }
  return missing
}
/**
 * 守卫主体。返回 `{ kind, status, detail, problems }`，与其余步骤同形。
 *
 * 判定层级是刻意的：
 *   1. 三情形（无 gitlink / 树不在 / 农场）先降级——它们让**所有人**的提交立刻变红，
 *      而且它们都说明「未判定」，不是「不一致」。
 *   2. pin 不在对象库是**硬失败**：pin 本身是错的，与「树不在」完全不同。
 *   3. (a)+(b) 版本不一致是**硬失败**：这才是真正的 pin 漂移。
 *   4. (c) cordis 家族不一致也是硬失败，但比对对象是 `vendor/<dir>`。
 *   5. (d) 只 warn：它覆盖 4/11，是增量信息不是充分条件。
 */
export function runPinGuard({ root = ROOT, dshSource = DSH_SOURCE } = {}) {
  const shape = vendorShape(root)
  const skipped = (detail) => ({ kind: 'pin-guard', status: 'warn', detail, problems: [] })

  if (shape.kind === 'no-gitlink') {
    return skipped('本仓未 pin 宿主（索引无 gitlink），跳过 pin 一致性判定')
  }
  if (shape.kind === 'absent') {
    return skipped('vendor 未物化，pin 一致性未判定 → 跑 `node scripts/vendor-worktree.mjs`')
  }
  if (shape.kind === 'farm') {
    // 农场没有对象库，pin 与 vendor 的比对无从做起；但「宿主包彼此一致」这一半仍然可判，
    // 而且这一半不依赖任何 git 对象。文案说「只能校验内部一致性」，就必须真的校验它——
    // 否则这句话本身就成了「看起来查过」的假信号。
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const byVersion = declaredHostVersions(pkg)
    if (byVersion.size > 1) {
      const versions = [...byVersion].map(([version, names]) => `${version}（${names.length} 个）`).join('、')
      return {
        kind: 'pin-guard',
        status: 'fail',
        detail: `宿主包彼此版本不一致：${versions}`,
        problems: [{ kind: 'pin-guard', text: `宿主包彼此版本不一致：${versions}（精确 pin 的宿主包必须全部同版本）` }],
      }
    }
    return skipped(
      `vendor 是农场（无自己的对象库，git 会向上走到外层仓库），pin 一致性未判定；package.json 内部一致性 ✓（${byVersion.size} 组版本）`,
    )
  }

  const pin = pinnedRef(root)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const byVersion = declaredHostVersions(pkg)
  const problems = []

  const atPin = vendorVersionAt(root, pin)
  if (!atPin.ok) {
    return {
      kind: 'pin-guard',
      status: 'fail',
      detail: `pin ${pin.slice(0, 10)} 的对象不在 vendor 对象库里（${atPin.reason}）`,
      problems: [{ kind: 'pin-guard', text: `pin ${pin} 不在对象库：拉取该 commit，或改 pin 到一个本机存在的版本` }],
    }
  }

  // (a)+(b)：50 个精确 pin 必须都等于 vendor 版本，且彼此一致。
  const mismatched = [...byVersion].filter(([version]) => stripRange(version) !== atPin.version)
  if (mismatched.length > 0) {
    const detail = mismatched.map(([version, names]) => `${version}（${names.length} 个包）`).join('、')
    problems.push({
      kind: 'pin-guard',
      text: `宿主包声明版本与 vendor pin 不一致：vendor 是 ${atPin.version}，package.json 声明 ${detail}`,
    })
  }
  if (byVersion.size > 1) {
    const versions = [...byVersion.keys()].map(stripRange).join('、')
    problems.push({ kind: 'pin-guard', text: `宿主包彼此版本不一致：${versions}（精确 pin 的宿主包必须全部同版本）` })
  }

  // (c)：cordis 家族单独比。
  const all = { ...(pkg.peerDependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  for (const [name, dir] of CORDIS_FAMILY) {
    const declared = all[name]
    if (declared === undefined) continue
    const actual = vendorFamilyVersion(root, pin, dir)
    if (!actual.ok) continue
    if (stripRange(declared) !== actual.version) {
      problems.push({ kind: 'pin-guard', text: `${name} 声明 ${declared}，vendor/vendor/${dir} 是 ${actual.version}` })
    }
  }

  if (problems.length > 0) {
    return { kind: 'pin-guard', status: 'fail', detail: `pin ${pin.slice(0, 10)} 与 vendor ${atPin.version} 不一致`, problems }
  }

  // (d)：只 warn，不 push 进 problems。
  const catalog = catalogAt(root, pin)
  const dependencyNote = dependencySummary(root, catalog)
  return {
    kind: 'pin-guard',
    status: dependencyNote === undefined ? 'ok' : 'warn',
    detail: `pin ${pin.slice(0, 10)} == vendor ${atPin.version}（${byVersion.size} 组版本）${dependencyNote === undefined ? '' : ` · ${dependencyNote}`}`,
    problems: [],
  }
}

/** (d) 的一句话结论；没有问题时不返回。 */
function dependencySummary(root, catalog) {
  if (catalog === undefined) return 'catalog 不可读，(d) 未判定'
  const files = hostSources(root)
  const pairs = collectHostDependencies(files)
  const missing = missingDependencies(pairs, catalog)
  if (missing.length === 0) return undefined
  return `${missing.length} 个镜像依赖在该 pin 的 catalog 里查不到：${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' …' : ''}`
}

/** `src/dsh/host/` 下所有 `.ts` 的内容，键是相对路径。 */
export function hostSources(root = ROOT) {
  const dir = join(root, 'src/dsh/host')
  const out = {}
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) out[path.slice(root.length + 1)] = readFileSync(path, 'utf8')
    }
  }
  walk(dir)
  return out
}
