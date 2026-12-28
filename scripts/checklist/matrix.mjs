/**
 * import 矩阵检查（ticket 16 / 17）：TS AST 判定，不读 `lib/`。
 *
 * 扫描根为 `src/`；泛 UI 与三个 chunk 源码统一归 client 层。
 * 入口授权唯一真相是 ENTRY_AUTHORIZATION（#282 / #284 / W1-1）：目标文件 → 允许的
 * 运行期消费层 / 纯类型消费层；层 entries/typeEntries 与导出视图均由它派生。
 * 层归属按最长前缀；跨层运行期边只准 entries，纯类型边可落在 entries ∪ typeEntries；
 * browserSafe 层运行期边目标也必须是 browserSafe 层（闭包守卫共用同一 layerOf）。
 * `@deepseek-ai/*` 的边界按翼分（ADR-0012）：宿主翼（dsh/host）
 * 只认 cordis 且 type-only，另对 `dsh-typert-protocol` 开运行期例外（#197 / ADR-0004
 * 修订，用途 RemoteError）；浏览器翼（client / dsh/client / 三个 chunk）放开 type-only，
 * 运行期只对宿主平台模块 `ui-primitives` 开例外；node:fs 只在 providers/dsh/host。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { PRIMITIVES_EXTERNALS, PLATFORM_EXTERNALS } from '../platform-runtime.mjs'
import { listFiles } from './files.mjs'
import { parseSourceFile } from './parse-cache.mjs'
import { ROOT } from './paths.mjs'
import { dim, red } from './ui.mjs'

/**
 * 单一入口授权表（#282 / #284 / W1-1）：目标文件 → 允许的运行期消费层 / 纯类型消费层。
 * 各层 entries / typeEntries、导出视图 PUBLIC_ENTRIES / CLIENT_ENTRIES / CHUNK_ENTRIES 与
 * dsh/client、dsh/host 的 entries 全部由它派生；新增或调整入口只改这里与 self-test。
 */
const ENTRY_AUTHORIZATION = {
  'src/contract/index.ts': { runtime: ['yaml', 'catalog', 'resolve', 'providers', 'assembly', 'control', 'client', 'dsh/client', 'dsh/host', 'entry'], typeOnly: [] },
  'src/yaml/index.ts': { runtime: ['catalog', 'control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/catalog/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/catalog/ports.ts': { runtime: ['providers', 'control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/resolve/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/providers/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/providers/fs/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/assembly/index.ts': { runtime: ['dsh/host', 'entry'], typeOnly: [] },
  // 浏览器各层只准 type-only 引 control barrel（运行期值走授权表里的浏览器安全目标）。
  'src/control/index.ts': { runtime: ['dsh/host', 'entry'], typeOnly: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'dsh/client'] },
  'src/control/client-errors.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/endpoint-operations.ts': { runtime: ['dsh/client', 'dsh/host', 'entry'], typeOnly: [] },
  'src/control/query.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/model-entry.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/diagnostic-text.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/http-client.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/control/read-token-port.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/control/rpc-client.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/control/surface.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/dsh/host/index.ts': { runtime: ['entry'], typeOnly: [] },
  'src/dsh/client/chunk-contracts.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry'], typeOnly: [] },
  'src/dsh/client/chunk-loader.ts': { runtime: ['client'], typeOnly: [] },
  'src/dsh/client/slot-contracts.ts': { runtime: ['client'], typeOnly: [] },
  'src/client/index.ts': { runtime: ['dsh/client'], typeOnly: [] },
}

const CHUNK_LAYER_NAMES = ['client/chunk-editor', 'client/chunk-list', 'client/chunk-registry']

function targetsForLayer(layerName, kind) {
  return Object.entries(ENTRY_AUTHORIZATION)
    .filter(([, auth]) => auth[kind].includes(layerName))
    .map(([target]) => target)
}

function surfaceForLayer(layerName) {
  return Object.entries(ENTRY_AUTHORIZATION)
    .filter(([, auth]) => auth.runtime.includes(layerName) || auth.typeOnly.includes(layerName))
    .map(([target]) => target)
}

function surfaceForLayers(layerNames) {
  return Object.entries(ENTRY_AUTHORIZATION)
    .filter(([, auth]) => layerNames.some((name) => auth.runtime.includes(name) || auth.typeOnly.includes(name)))
    .map(([target]) => target)
}

/** 公共入口视图：入口层完整接触面（由 ENTRY_AUTHORIZATION 派生）。 */
export const PUBLIC_ENTRIES = surfaceForLayer('entry')

/** client 主壳的跨包接触面（entries ∪ typeEntries，由授权表派生）。 */
export const CLIENT_ENTRIES = surfaceForLayer('client')

/** 三个发布 chunk 的跨包接触面（entries ∪ typeEntries，由授权表派生）。 */
export const CHUNK_ENTRIES = surfaceForLayers(CHUNK_LAYER_NAMES)

/**
 * 平台注入的运行时模块白名单：`react` 本体，以及 automatic JSX 转换合成的
 * `react/jsx-runtime`。后者不出现在源码 AST 里（转译期才合成），所以必须写进
 * 白名单，否则它是一条未被守卫覆盖的运行时依赖。
 *
 * **单一真相**（票 #110 → #151 Q19-2）：整份平台 external 清单取
 * `scripts/platform-runtime.mjs`，不在这里抄第二份。「矩阵放行哪些 external」与
 * 「构建把哪些标成 external」是同一个决定，抄两份就会漂移成「守卫说允许、产物却没这个
 * external」或反过来。
 */
export const PLATFORM_RUNTIME = PLATFORM_EXTERNALS

/**
 * 浏览器翼允许运行期 import 的宿主包（#151 Q4 / Q9）：只有宿主平台模块
 * `ui-primitives`（bare 与 `/client` 子路径）。
 */
export const HOST_RUNTIME = PRIMITIVES_EXTERNALS

/**
 * 宿主翼（dsh/host）运行期例外（#197 / ADR-0004 修订）：只有 Typert protocol，
 * 用途是 `RemoteError`（失败沿用 Typert 形状，ADR-0013 §3）。服务仍按可选读取，
 * 包进 `peerDependencies`；其余宿主包照旧拒绝，浏览器翼不获得此例外。
 */
export const DSH_HOST_RUNTIME = ['@deepseek-ai/dsh-typert-protocol']

/** #254: the one server-only digest dependency and its only allowed file. */
export const DIGEST_DEPENDENCY = '@napi-rs/blake-hash'
export const DIGEST_HELPER_FILE = 'src/catalog/digest.ts'

/**
 * 每层的依赖面：`dir` 内部深引用随便（与最长前缀归属一致）；跨层运行期只准 `entries`，
 * 跨层纯类型边可落在 `entries ∪ typeEntries`；`entries` / `typeEntries` 由
 * ENTRY_AUTHORIZATION 派生；`browserSafe` 缺省 false，为 true 时 node 必须为空、
 * cordis 必须 false、不得允许摘要依赖，且运行期相对边目标层也必须 browserSafe；
 * `node` 列出允许的 `node:` 模块（true = 全部）；`cordis` = 允许 `@deepseek-ai/cordis`
 * 且仅 type-only（Q5 的运行期 `Service` 例外在 P2 生效）；`external` = 由宿主
 * 平台注入的运行时模块白名单（client 层的 `react` 与 automatic JSX 合成的
 * `react/jsx-runtime` 都由模块加载器提供，打包时保持 external）；
 * `thirdParty` = 浏览器 chunk：第三方库随 chunk 打包（自带 vendor）；
 * 摘要依赖 `@napi-rs/blake-hash` 只允许进入 catalog 私有摘要 helper（#254），
 * 其余层与文件一律禁止，客户端/浏览器运行期不可达；
 * `hostTypeOnly` = 浏览器翼（client / dsh/client / 三个 chunk）：`@deepseek-ai/*` 放开
 * type-only import（#151 Q6，编译期拿到宿主真实声明）；`hostRuntime` 列出该层允许运行期
 * import 的宿主包——只有宿主平台模块 `ui-primitives`，且只在主 bundle 源与 list / registry chunk；
 * 缺省即「只准 type-only」。宿主翼（dsh/host）仍只认 cordis 且 type-only；
 * 运行期上再开 `DSH_HOST_RUNTIME` 的 protocol 例外（#197 / ADR-0004 修订）。
 */
const IMPORT_MATRIX = [
  { name: 'contract', dir: 'src/contract/', node: [], cordis: false },
  // Shared raw-YAML text surgery: browser-safe, no host, used by both wings.
  { name: 'yaml', dir: 'src/yaml/', node: [], cordis: false },
  // Domain package: discovery, document/registry readers, roots, and the fs ports.
  { name: 'catalog', dir: 'src/catalog/', node: ['node:path', 'node:os'], cordis: false },
  // Pure model-chain resolution and failure-ledger projection; injected data only.
  { name: 'resolve', dir: 'src/resolve/', node: [], cordis: false },
  { name: 'providers', dir: 'src/providers/', node: true, cordis: false },
  { name: 'assembly', dir: 'src/assembly/', node: [], cordis: false },
  { name: 'control', dir: 'src/control/', node: ['node:path'], cordis: false },
  // 发布 chunk 是 client 包的子层而非独立包：源码层保留各自的封口，防止互相或向主壳回流；
  // 产物层允许 Vite 拆出共享 chunk。
  { name: 'client/chunk-editor', dir: 'src/client/chunks/editor/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true },
  { name: 'client/chunk-list', dir: 'src/client/chunks/list/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true, hostRuntime: HOST_RUNTIME },
  { name: 'client/chunk-registry', dir: 'src/client/chunks/registry/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true, hostRuntime: HOST_RUNTIME },
  { name: 'client', dir: 'src/client/', node: [], cordis: false, external: PLATFORM_RUNTIME, hostTypeOnly: true, hostRuntime: HOST_RUNTIME },
  { name: 'dsh/client', dir: 'src/dsh/client/', node: [], cordis: false, external: PLATFORM_RUNTIME, hostTypeOnly: true },
  { name: 'dsh/host', dir: 'src/dsh/host/', node: true, cordis: true, hostRuntime: DSH_HOST_RUNTIME },
  { name: 'entry', dir: null, node: [], cordis: false },
].map((layer) => ({
  ...layer,
  browserSafe: layer.browserSafe === true,
  entries: targetsForLayer(layer.name, 'runtime'),
  typeEntries: targetsForLayer(layer.name, 'typeOnly'),
}))

/** 矩阵扫描根：所有运行时代码（含发布 chunk 源码）都在 src/ 的领域包内。 */
const MATRIX_ROOTS = ['src']

/**
 * 浏览器窄入口清单（#212）：W1-2 完成 browserSafe 标记迁移前保留的旧闭包守卫起点。
 * 路径是相对 POSIX 路径；文件不存在时静默跳过，兼容 self-test 的合成残缺树。
 */
const BROWSER_NARROW_ENTRIES = [
  'src/control/http-client.ts',
  'src/control/rpc-client.ts',
  'src/control/client-errors.ts',
  'src/control/surface.ts',
  'src/control/read-token-port.ts',
  'src/control/endpoint-operations.ts',
  'src/control/preview.ts',
  'src/control/resource-write-port.ts',
  'src/control/query.ts',
  'src/control/model-entry.ts',
  'src/control/diagnostic-text.ts',
]

/** 浏览器窄入口运行期闭包不可到达的服务端模块。 */
function isBrowserServerForbidden(file) {
  return file === 'src/control/core.ts'
    || file === 'src/control/endpoint.ts'
    || file === 'src/control/client.ts'
    || file.startsWith('src/dsh/')
    || file.startsWith('src/providers/')
}

function readTextIfPresent(root, file) {
  try {
    return readFileSync(join(root, file), 'utf8')
  } catch {
    return undefined
  }
}

/** 相对 import/export 的仓库内目标（POSIX 形式），矩阵与新闭包守卫共用。 */
function resolveRelativeTarget(root, importer, source) {
  return relative(root, resolve(root, dirname(importer), source)).split('\\').join('/')
}

/** browserSafe 判定单一入口：矩阵、配置自检与闭包守卫共用。 */
function isBrowserSafe(layer) {
  return layer?.browserSafe === true
}

/**
 * 浏览器窄入口的运行期传递闭包守卫（#212）：只沿 runtime 相对 import 边 DFS，
 * 拒绝 node:* 模块与命中服务端禁止名单的传递链；type-only 边自动跳过。
 */
function browserClosureProblems(root) {
  const problems = []
  for (const entry of BROWSER_NARROW_ENTRIES) {
    const entryText = readTextIfPresent(root, entry)
    if (entryText === undefined) continue
    const visited = new Set([entry])
    const walk = (file, text, chain) => {
      for (const imp of scanImports(file, text)) {
        if (!imp.runtime) continue
        if (imp.source.startsWith('node:')) {
          problems.push(`浏览器窄入口闭包：${[...chain, imp.source].join(' -> ')}（浏览器窄入口运行期闭包引入 node 模块）`)
          continue
        }
        if (imp.source === DIGEST_DEPENDENCY) {
          problems.push(`浏览器窄入口闭包：${[...chain, imp.source].join(' -> ')}（浏览器窄入口运行期闭包引入摘要依赖）`)
          continue
        }
        if (!imp.source.startsWith('.')) continue
        const target = resolveRelativeTarget(root, file, imp.source)
        const targetText = readTextIfPresent(root, target)
        if (targetText === undefined) continue
        if (isBrowserServerForbidden(target)) {
          problems.push(`浏览器窄入口闭包：${[...chain, target].join(' -> ')}（命中服务端禁止名单）`)
          continue
        }
        if (visited.has(target)) continue
        visited.add(target)
        walk(target, targetText, [...chain, target])
      }
    }
    walk(entry, entryText, [entry])
  }
  return problems
}

/**
 * browserSafe 层运行期闭包守卫（#284 / W1-1）：与矩阵共用 layerOf 与同一判定，
 * 从 browserSafe 层全部文件（不再只从手写窄入口）出发沿 runtime 边遍历；
 * type-only 边跳过，错误带传递链。
 */
function browserSafeClosureProblems(root, layers, sourceFiles) {
  const problems = []
  const safeStarts = sourceFiles.filter((file) => isBrowserSafe(layerOf(file, layers)))
  const textCache = new Map()
  const textOf = (file) => {
    if (!textCache.has(file)) textCache.set(file, readTextIfPresent(root, file))
    return textCache.get(file)
  }
  for (const entry of safeStarts) {
    const entryText = textOf(entry)
    if (entryText === undefined) continue
    const visited = new Set([entry])
    const walk = (file, text, chain) => {
      for (const imp of scanImports(file, text)) {
        if (!imp.runtime) continue
        if (imp.source.startsWith('node:')) {
          problems.push(`浏览器安全闭包：${[...chain, imp.source].join(' -> ')}（browserSafe 层运行期闭包引入 node 模块）`)
          continue
        }
        if (imp.source === DIGEST_DEPENDENCY) {
          problems.push(`浏览器安全闭包：${[...chain, imp.source].join(' -> ')}（browserSafe 层运行期闭包引入摘要依赖）`)
          continue
        }
        if (!imp.source.startsWith('.')) continue
        const target = resolveRelativeTarget(root, file, imp.source)
        const targetLayer = layerOf(target, layers)
        if (!isBrowserSafe(targetLayer)) {
          const reason = targetLayer === undefined ? '目标不在任何层' : `运行期进入非 browserSafe 层 ${targetLayer.name}`
          problems.push(`浏览器安全闭包：${[...chain, target].join(' -> ')}（${reason}）`)
          continue
        }
        const targetText = textOf(target)
        if (targetText === undefined) continue
        if (visited.has(target)) continue
        visited.add(target)
        walk(target, targetText, [...chain, target])
      }
    }
    walk(entry, entryText, [entry])
  }
  return [...new Set(problems)]
}

/**
 * 用 TypeScript AST 扫一个模块的 import/export-from：静态、副作用、动态，
 * 以及类型查询 `import('…')`（`ImportTypeNode`，含 `typeof import('…')`）。
 * 不依赖 `lib/`，也不做类型检查——`pnpm run typecheck` 负责那一层。
 *
 * type-only 判定看语法节点而不是文本：`import type`、`import { type A }`、
 * `export type` 都会被正确识别（后者在 `verbatimModuleSyntax` 下不产生运行时加载）。
 * 类型查询只出现在类型位置、编译期整条擦除，因此一律记 `runtime: false`：
 * dsh 层的 cordis type-only 例外照样放行，但跨层/宿主包/node: 的依赖方向仍受管辖
 * （否则 `type LEAK = import('../../catalog/index').X` 是静默越层通道）。
 *
 * @param {string} fileName 用于 AST 推断脚本类型（`.ts`/`.tsx`）
 * @returns {{line: number, source: string, runtime: boolean}[]}
 */
export function scanImports(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  const imports = []
  const add = (node, source, runtime) => imports.push({ line: lineOf(node), source, runtime })

  const importIsTypeOnly = (node) => {
    const clause = node.importClause
    if (clause === undefined) return false
    if (clause.isTypeOnly) return true
    // `import A, { type B } from 'x'` still needs A at runtime.
    if (clause.name !== undefined) return false
    const bindings = clause.namedBindings
    if (bindings === undefined || ts.isNamespaceImport(bindings)) return false
    return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)
  }

  const exportIsTypeOnly = (node) => {
    if (node.isTypeOnly) return true
    const clause = node.exportClause
    if (clause === undefined || !ts.isNamedExports(clause)) return false
    return clause.elements.length > 0 && clause.elements.every((element) => element.isTypeOnly)
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, !importIsTypeOnly(node))
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, !exportIsTypeOnly(node))
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      add(node, node.moduleReference.expression.text, !node.isTypeOnly)
    } else if (ts.isImportTypeNode(node)) {
      // 类型查询 `import('…')` / `typeof import('…')`：编译期擦除，故 runtime=false；
      // 但依赖方向照样受管，否则它是绕过矩阵的静默通道。
      const literal = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined
      if (literal !== undefined && ts.isStringLiteralLike(literal)) add(node, literal.text, false)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments
      if (argument !== undefined && ts.isStringLiteralLike(argument)) add(node, argument.text, true)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return imports.sort((a, b) => a.line - b.line)
}

/**
 * src/ 文件属于哪一层（最长前缀匹配，与声明顺序无关；dir === null 的入口层只精确匹配
 * src/index.ts）；不在任何层返回 undefined（本身就是要报的问题）。
 */
function layerOf(file, layers = IMPORT_MATRIX) {
  let match
  for (const layer of layers) {
    if (layer.dir === null) {
      if (file === 'src/index.ts' && match === undefined) match = layer
      continue
    }
    if (typeof layer.dir === 'string' && file.startsWith(layer.dir)) {
      if (match === undefined || match.dir === null || layer.dir.length > match.dir.length) match = layer
    }
  }
  return match
}

function normalizeLayers(layers) {
  return layers.map((layer) => ({
    ...layer,
    browserSafe: layer.browserSafe === true,
    entries: Array.isArray(layer.entries) ? layer.entries : [],
    typeEntries: Array.isArray(layer.typeEntries) ? layer.typeEntries : [],
  }))
}

/** 层配置自检：name / dir 唯一、非 null dir 以 / 结尾、browserSafe 约束；坏配置作为矩阵问题上报。 */
function layerConfigProblems(layers) {
  const problems = []
  const seenNames = new Set()
  const seenDirs = new Set()
  for (const layer of layers) {
    if (seenNames.has(layer.name)) problems.push(`矩阵配置：层名重复 "${layer.name}"`)
    seenNames.add(layer.name)
    const dirKey = layer.dir === null ? '<null>' : String(layer.dir)
    if (seenDirs.has(dirKey)) problems.push(`矩阵配置：层 dir 重复 "${layer.dir === null ? 'null' : layer.dir}"`)
    seenDirs.add(dirKey)
    if (layer.dir !== null && (typeof layer.dir !== 'string' || !layer.dir.endsWith('/'))) {
      problems.push(`矩阵配置：层 "${layer.name}" 的 dir 必须以 "/" 结尾（实际为 "${String(layer.dir)}"）`)
    }
  }
  for (const layer of layers) {
    if (!isBrowserSafe(layer)) continue
    if (!Array.isArray(layer.node) || layer.node.length !== 0) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的 node 必须为 []`)
    }
    if (layer.cordis !== false) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的 cordis 必须为 false`)
    }
    if (typeof layer.dir === 'string' && DIGEST_HELPER_FILE.startsWith(layer.dir)) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 不得允许摘要依赖`)
    }
    for (const entry of layer.entries) {
      const targetLayer = layerOf(entry, layers)
      if (!isBrowserSafe(targetLayer)) {
        problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的运行期 entries 指向非 browserSafe 层（${entry}）`)
      }
    }
  }
  return problems
}

/**
 * import 矩阵判定（ticket 16 / 17），AST 版。
 * 扫描根：`src/`。
 * @returns {{problems: string[], files: number, imports: number, byLayer: Record<string, number>}}
 */
export function analyzeImportMatrix(root = ROOT, options = {}) {
  const injected = options.layers !== undefined
  const layers = normalizeLayers(injected ? options.layers : IMPORT_MATRIX)
  const problems = layerConfigProblems(layers)
  const byLayer = Object.fromEntries(layers.map((layer) => [layer.name, 0]))
  let files = 0
  let imports = 0
  const sourceFiles = MATRIX_ROOTS
    .flatMap((base) => listFiles(join(root, base), join(root, base)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${base}/${f}`))
    .sort()
  for (const rel of sourceFiles) {
    const layer = layerOf(rel, layers)
    if (layer === undefined) {
      problems.push(`矩阵：${rel} 不在任何层（${layers.map((item) => item.name).join('/')}，或入口 src/index.ts）`)
      continue
    }
    files += 1
    byLayer[layer.name] += 1
    for (const imp of scanImports(rel, readFileSync(join(root, rel), 'utf8'))) {
      imports += 1
      const where = `${rel}:${imp.line}`
      const source = imp.source
      if (source.startsWith('.')) {
        const target = resolveRelativeTarget(root, rel, source)
        const targetLayer = layerOf(target, layers)
        const within = targetLayer === layer
        if (within) continue
        if (imp.runtime) {
          if (!layer.entries.includes(target)) {
            problems.push(`矩阵：${where} 相对引用 "${source}" 越层（${layer.name} 层运行期跨层只准 ${layer.entries.join(', ') || '无'}）`)
            continue
          }
          if (isBrowserSafe(layer) && !isBrowserSafe(targetLayer)) {
            problems.push(`矩阵：${where} 运行期相对引用 "${source}" 目标层 ${targetLayer?.name ?? '(不在任何层)'} 不是 browserSafe（${layer.name} 层运行期边只准落在 browserSafe 层）`)
          }
        } else if (!layer.entries.includes(target) && !layer.typeEntries.includes(target)) {
          const allowed = [...layer.entries, ...layer.typeEntries]
          problems.push(`矩阵：${where} 相对引用 "${source}" 越层（${layer.name} 层纯类型跨层只准 ${allowed.join(', ') || '无'}）`)
        }
      } else if (source.startsWith('node:')) {
        if (layer.node !== true && !layer.node.includes(source)) {
          problems.push(`矩阵：${where} 引用 "${source}"（${layer.name} 层只准 ${Array.isArray(layer.node) && layer.node.length > 0 ? layer.node.join('/') : '无 node:'}）`)
        }
      } else if (source === DIGEST_DEPENDENCY) {
        if (isBrowserSafe(layer)) {
          problems.push(`矩阵：${where} 引用外部包 "${source}"（${layer.name} 层为 browserSafe，不得允许摘要依赖）`)
        } else if (rel !== DIGEST_HELPER_FILE) {
          problems.push(`矩阵：${where} 引用外部包 "${source}"（仅 ${DIGEST_HELPER_FILE} 允许摘要依赖）`)
        }
      } else if (layer.cordis && source === '@deepseek-ai/cordis') {
        if (imp.runtime) problems.push(`矩阵：${where} 运行期引用 "${source}"（dsh 层本票只准 type-only，Q5 的运行期例外在 P2）`)
      } else if (layer.cordis && layer.hostRuntime?.includes(source) === true) {
        // 宿主翼运行期例外（#197 / ADR-0004 修订）：仅 DSH_HOST_RUNTIME 列出的包。
      } else if (layer.hostTypeOnly === true && source.startsWith('@deepseek-ai/')) {
        // 浏览器翼：type-only 放开；运行期只对宿主平台模块开例外（#151 Q4 / Q9）。
        if (imp.runtime && layer.hostRuntime?.includes(source) !== true) {
          const allowed = layer.hostRuntime === undefined
            ? '运行期一律禁止'
            : `运行期只准 ${layer.hostRuntime.join('、')}`
          problems.push(`矩阵：${where} 运行期引用宿主包 "${source}"（${layer.name} 层宿主包只准 type-only，${allowed}）`)
        }
      } else if (layer.thirdParty === true) {
        // 浏览器 chunk 自带 vendor：第三方库随包打进 chunk（宿主包已在上一分支判定）。
      } else if (Array.isArray(layer.external) && layer.external.includes(source)) {
        // 平台注入的运行时模块（react 运行时面），打包时保持 external。
      } else {
        problems.push(`矩阵：${where} 引用外部包 "${source}"（${layer.name} 层不准依赖任何包）`)
      }
    }
  }
  problems.push(...browserSafeClosureProblems(root, layers, sourceFiles))
  // 旧闭包守卫只随默认真实层表运行（W1-2 完成 browserSafe 标记迁移后删除）。
  if (!injected) problems.push(...browserClosureProblems(root))
  return { problems, files, imports, byLayer }
}

/** 兼容旧调用：只取违规清单。@returns {string[]} 每条 `矩阵：<file>:<line> …` */
export function checkImportMatrix(root = ROOT, options = {}) {
  return analyzeImportMatrix(root, options).problems
}

export function runMatrix({ root = ROOT, verbose = false } = {}) {
  const matrix = analyzeImportMatrix(root)
  const ok = matrix.problems.length === 0
  const notes = []
  const errors = []
  if (verbose) {
    const layers = Object.entries(matrix.byLayer).map(([name, count]) => `${name} ${count}`).join(' · ')
    notes.push(dim(`层文件数：${layers}`))
    for (const problem of matrix.problems) errors.push(`${red('✗')} ${problem}`)
  }
  return {
    kind: 'matrix',
    status: ok ? 'ok' : 'fail',
    detail: ok
      ? `依赖方向零违规（扫描 ${matrix.files} 文件 / ${matrix.imports} 条 import，含 client 三个 chunk 子层）`
      : `${matrix.problems.length} 处违规（扫描 ${matrix.files} 文件 / ${matrix.imports} 条 import）`,
    problems: matrix.problems.map((text) => ({ kind: 'matrix', text })),
    notes,
    errors,
  }
}
