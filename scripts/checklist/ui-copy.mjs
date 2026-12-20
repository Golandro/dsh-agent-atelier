/**
 * ui-copy 检查（票 96）：**输出位的字面量必须是翻译键**，中英文一视同仁。
 *
 * 判据来自裁决 #91，本模块只负责「接线 + 棘轮」；判定本身在
 * `checklist/i18n-ast.mjs` 的共用遍历里（守卫与键提取器同一份，不各写一遍）。
 *
 * 计数单位是**处**：同一文件里同一段文本出现几次就算几处。
 *
 * 为什么不是「条目」（按文本去重）：去重会让**复制粘贴无声**——往基线文件里再抄
 * 一遍已有文案，数字一动不动，而复制粘贴恰恰是硬编码扩散最常见的形态。票 #107
 * 复现过：`advisor.tsx` 里把 `'sysPrompt'` 写两遍，守卫 98/98 全绿。
 *
 * 换口径后 `#107` 之前的实测是 **105 处**（原口径记 98 条，折掉 7 处：
 * `registry-edit.ts` 4 / `summon.ts` 1 / `ui-host.ts` 1 / `wire.ts` 1）。
 * 「基线只许降」的语义不变，只是计量单位从「种说法」变成「处」。
 *
 * 闸门是**计数基线棘轮**（`i18n-baseline.json`）：
 *   - 基线外的文件出现任何一条 → 报错（新代码不许再写死文案）；
 *   - 基线内的文件只许降不许升（迁移批次每改完一批，把基线改小）；
 *   - 总数同理。
 *
 * 发现面防空转：扫描到的文件数低于下限直接判失败，而不是「0 违规通过」——
 * 宿主的 `MINIMUM_CLIENT_UI_SOURCES` 防的正是这个（DSH `scripts/verify-client-ui-i18n.ts`）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { listFiles } from './files.mjs'
import { analyzeUiCopy, extractDictionaryKeys, LOCALE_KEY, mayHoldOutput } from './i18n-ast.mjs'
import { ROOT } from './paths.mjs'
import { dim, red, yellow } from './ui.mjs'

/** 扫描根：所有运行时代码都在 `src/`。 */
export const UI_COPY_ROOTS = ['src']

/**
 * 发现面下限：`src/` 今天有 117 个 `.ts`/`.tsx`（不含 `.d.ts`）。
 * 门槛取 100，收窄到某个子目录（或遍历坏掉）会立刻报错而不是静默通过。
 */
export const MINIMUM_FILES = 100

/** 两段接线的翼定义：`ui` 是界面翼（含三个 chunk 与 dsh/client），`server` 是服务端翼。 */
export function wingOf(file) {
  return file.startsWith('src/client/') || file.startsWith('src/dsh/client/') ? 'ui' : 'server'
}

/** 基线文件路径（随仓库提交，迁移批次改小它）。 */
export const BASELINE_PATH = 'scripts/checklist/i18n-baseline.json'

/**
 * 字典文件：`zh` 是**单一键真相**（`AtelierKey = keyof typeof zh`）。
 *
 * 交叉核对（票 #111）拿它的属性名集合与提取器键集比对：字典有键、代码里却没有
 * 可提取的引用 = 静默丢键（`c335d7a` 就发生过一次，620 → 610）。守卫不看这个
 * 数字就永远发现不了——这是「提取器坏掉」与「键真的没人用」两种失败里前者唯一
 * 的观测点。
 */
export const DICTIONARY_PATH = 'src/client/locales/zh.ts'

/** 闭集契约文件：诊断键与界面状态提示键的类型真相。 */
export const CONTRACT_PATH = 'src/contract/diagnostics.ts'

/** 读基线；缺失就报错（不许「没有基线所以通过」）。 */
export function loadBaseline(root = ROOT, path = BASELINE_PATH) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'))
}

/** 源文件清单（`.ts`/`.tsx`，跳过 `.d.ts`）。 */
export function sourceFiles(root = ROOT) {
  return UI_COPY_ROOTS
    .flatMap((base) => listFiles(join(root, base), join(root, base)).map((file) => `${base}/${file}`))
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .sort()
}

/**
 * 扫全仓：输出位文案（逐处）＋ 每文件的处数清单 ＋ 键清单（同一次遍历）。
 * `entries` 的值**保留重复**（同一个文件里同一句写两遍就是两项）——棘轮按处数比。
 * @returns {{files: number, occurrences: {file: string, line: number, column: number, text: string, reason: string}[], entries: Map<string, string[]>, keys: [string, string[]][], dynamicKeys: string[], forwardedKeys: string[], dictionaryKeys: string[], translators: number, elementFactories: number}}
 */
export function collectUiCopy(root = ROOT, files = sourceFiles(root)) {
  const occurrences = []
  const entries = new Map()
  const keyIndex = new Map()
  const dynamicKeys = []
  const forwardedKeys = []
  let translators = 0
  let elementFactories = 0
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    // 一次遍历同时出「输出位文案」与「键清单」——守卫与提取器不各扫一遍。
    // 预筛只跳文件、不判文案：误留只会慢，不会漏。
    const result = mayHoldOutput(text)
      ? analyzeUiCopy(file, text)
      : { occurrences: [], keys: [], dynamicKeys: [], forwardedKeys: [], translators: 0, elementFactories: 0 }
    translators += result.translators
    elementFactories += result.elementFactories
    // 按**处**计数：不去重。同一句文案在同一个文件里写两遍就是两处，
    // 第二遍必须让棘轮动（见文件头的理由）。
    for (const occurrence of result.occurrences) occurrences.push({ file, ...occurrence })
    entries.set(file, result.occurrences.map((occurrence) => occurrence.text))
    for (const entry of result.keys) {
      const bucket = keyIndex.get(entry.key) ?? []
      bucket.push(`${file}:${entry.line}`)
      keyIndex.set(entry.key, bucket)
    }
    for (const entry of result.dynamicKeys) dynamicKeys.push(`${file}:${entry.line} ${entry.text}`)
    for (const entry of result.forwardedKeys) forwardedKeys.push(`${file}:${entry.line} ${entry.key}`)
  }
  // 闭集类型本身就是键引用：渲染器用键变量转发后，键域由 contract 的联合类型钉住。
  for (const key of readContractKeys(root)) {
    const bucket = keyIndex.get(key) ?? []
    const where = `${CONTRACT_PATH}:closed-set`
    if (!bucket.includes(where)) bucket.push(where)
    keyIndex.set(key, bucket)
  }
  return {
    files: files.length,
    occurrences,
    entries,
    keys: [...keyIndex.entries()].sort(([a], [b]) => a.localeCompare(b)),
    dynamicKeys,
    forwardedKeys,
    dictionaryKeys: readDictionaryKeys(root),
    translators,
    elementFactories,
  }
}

/**
 * 从契约层的闭集类型解析全部诊断键与状态提示键。
 *
 * 渲染器不再逐键写 `t('literal')`，键域由 `DiagnosticKey` / `ScopeNoticeKey`
 * 在类型层表达；这里用 TypeScript 类型检查器把这两个联合展开成运行期键集，
 * 让交叉核对仍能证明「字典里的闭集键都有人引用」。契约文件缺席（如自测临时根）
 * 时返回空数组，不制造假键。
 * @param {string} root - 仓库根。
 * @returns {string[]} 排序后的闭集键。
 */
export function readContractKeys(root = ROOT) {
  const file = join(root, CONTRACT_PATH)
  if (!existsSync(file)) return []
  const program = ts.createProgram([file], {
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
  })
  const checker = program.getTypeChecker()
  const sourceFile = program.getSourceFile(file)
  if (sourceFile === undefined) return []
  const keys = new Set()
  for (const name of ['DiagnosticKey', 'ScopeNoticeKey']) {
    let symbol
    ts.forEachChild(sourceFile, (node) => {
      if (ts.isTypeAliasDeclaration(node) && node.name.text === name) {
        symbol = checker.getSymbolAtLocation(node.name)
      }
    })
    if (symbol === undefined) continue
    const type = checker.getDeclaredTypeOfSymbol(symbol)
    const literals = type.isUnion() ? type.types : [type]
    for (const literal of literals) {
      if (literal.isStringLiteral()) keys.add(literal.value)
    }
  }
  return [...keys].sort((a, b) => a.localeCompare(b))
}

/**
 * 读字典的键清单；字典缺席就返回 `null`（判定侧据此报「交叉核对空转」，
 * 而不是「没有字典所以通过」）。
 */
export function readDictionaryKeys(root = ROOT) {
  const path = join(root, DICTIONARY_PATH)
  if (!existsSync(path)) return null
  return extractDictionaryKeys(DICTIONARY_PATH, readFileSync(path, 'utf8'))
}

/**
 * 棘轮判定。
 * @param {ReturnType<typeof collectUiCopy>} scan
 * @param {{scope?: 'ui'|'all', total: number, wings?: Record<string, number>, files: Record<string, number>}} baseline
 * @param {{minimumFiles?: number}} options
 */
export function judgeUiCopy(scan, baseline, { minimumFiles = MINIMUM_FILES } = {}) {
  const problems = []
  const scope = baseline.scope ?? 'all'
  const inScope = (file) => scope === 'all' || wingOf(file) === 'ui'

  if (scan.files < minimumFiles) {
    problems.push({
      kind: 'ui-copy',
      text: `发现面空转：只扫到 ${scan.files} 个源文件（下限 ${minimumFiles}）——遍历坏了或扫描根被收窄，不能当作 0 违规通过`,
    })
    return { problems, total: 0, wings: {}, files: 0 }
  }

  const wings = { ui: 0, server: 0 }
  let total = 0
  for (const [file, texts] of [...scan.entries.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!inScope(file) || texts.length === 0) continue
    total += texts.length
    wings[wingOf(file)] += texts.length
    const allowed = baseline.files[file]
    if (allowed === undefined) {
      // 按处计数后同一段文本可能出现多次，这里直接取该文件的前几处，不再按文本匹配。
      const where = scan.occurrences.filter((occurrence) => occurrence.file === file).slice(0, 3)
      problems.push({
        kind: 'ui-copy',
        text: `基线外新文件：${file} 有 ${texts.length} 条输出位硬编码文案（基线里没有这个文件，必须为 0）：` +
          where.map((occurrence) => `${file}:${occurrence.line} ${JSON.stringify(occurrence.text)}`).join(' · '),
      })
      continue
    }
    if (texts.length > allowed) {
      // 基线只存处数，存不下文本，所以这里只报差额；具体是哪一处靠 --verbose 列该文件全部条目。
      problems.push({
        kind: 'ui-copy',
        text: `基线回退：${file} 从 ${allowed} 处升到 ${texts.length} 处（只许降不许升；多出 ${texts.length - allowed} 处）。` +
          '用 `node scripts/check.mjs --verbose` 看该文件的全部条目',
      })
    }
  }

  if (total > baseline.total) {
    problems.push({
      kind: 'ui-copy',
      text: `基线总数回退：${baseline.total} → ${total} 处（只许降不许升；迁移批次改完文案后把 ${BASELINE_PATH} 的数字改小）`,
    })
  }

  // 抽出来的键必须过宿主的键形正则（`LOCALE_KEY` 是外部仲裁者，见简报 §2）：
  // 过不了就是「字典里注册了但宿主不认」的键，等到运行期才发现太晚。
  for (const [key, where] of scan.keys) {
    if (LOCALE_KEY.test(key)) continue
    problems.push({
      kind: 'ui-copy',
      text: `键形不合规：${JSON.stringify(key)}（${where.join(', ')}）——必须过宿主的 LOCALE_KEY 正则 ${LOCALE_KEY}`,
    })
  }

  // 键提取器的完整性：非字面量实参抽不出键，键清单会静默缺条（docs/reference/i18n.md 的「动态键禁令」）。
  for (const entry of scan.dynamicKeys) {
    problems.push({
      kind: 'ui-copy',
      text: `动态键：${entry} —— t() 的实参不是字面量，键提取器看不到值（禁 t(KEY) / 模板串拼键）`,
    })
  }

  // 交叉核对（票 #111）：**字典键集必须是提取器键集的子集**。
  //
  // 方向不能反：提取器多抽的键（代码里有、字典里没有）由 tsc 的
  // `AtelierKey = keyof typeof zh` 拦住；而「字典有、提取器没有」是纯静默失败——
  // 键还在字典里、类型仍合法，只是守卫再也数不到它。`c335d7a` 把 10 条
  // `panel.editor.*` 迁到 `<T k="…" />` 后正是这个形态：620 → 610，无人察觉。
  //
  // 转发的键（参数转发通道）在这里是**安全网的一半**：它们不进键清单，所以
  // 「转发出去但没人用字面量写」的那条会以「字典有键、代码里没有引用」落网。
  if (scan.dictionaryKeys === null || scan.dictionaryKeys === undefined) {
    problems.push({
      kind: 'ui-copy',
      text: `交叉核对空转：读不到字典 ${DICTIONARY_PATH}——字典缺席不能当作「键全被引用」通过`,
    })
  } else {
    const extracted = new Set(scan.keys.map(([key]) => key))
    const missing = scan.dictionaryKeys.filter((key) => !extracted.has(key))
    for (const key of missing) {
      problems.push({
        kind: 'ui-copy',
        text: `字典有键、代码里没有可提取的引用：${JSON.stringify(key)}（字典 ${DICTIONARY_PATH} 有这条，但全仓扫不到任何 t(…)/<T k="…"> 之类的字面量引用）` +
          '——要么补调用点，要么删字典条目；转发键（参数转发通道）没人用字面量写时也会落到这里',
      })
    }
  }

  return { problems, total, wings }
}

/**
 * 从实测结果生成基线（迁移批次改完文案后跑
 * `node scripts/check.mjs --write-ui-copy-baseline`）。
 * 只写范围内文件；基线外文件保持「不存在」——那正是「新文件必须为 0」的判据。
 * `files[file]` 是该文件的**处数**（不去重），与判定用的口径一致。
 */
export function buildBaseline(scan, { scope = 'all' } = {}) {
  const inScope = (file) => scope === 'all' || wingOf(file) === 'ui'
  const files = {}
  const wings = { ui: 0, server: 0 }
  let total = 0
  for (const [file, texts] of scan.entries) {
    if (!inScope(file) || texts.length === 0) continue
    files[file] = texts.length
    total += texts.length
    wings[wingOf(file)] += texts.length
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)))
  return { scope, total, wings, files: sorted }
}

/**
 * 检查步骤：接线 + 报告。
 * @returns {{kind: string, status: 'ok'|'fail', detail: string, problems: object[], notes: string[], errors: string[]}}
 */
export function runUiCopy({ root = ROOT, verbose = false, baseline } = {}) {
  const loaded = baseline ?? loadBaseline(root)
  const scan = collectUiCopy(root)
  const verdict = judgeUiCopy(scan, loaded)
  const ok = verdict.problems.length === 0
  const scope = loaded.scope === 'ui' ? '界面翼' : '界面翼 + 服务端翼'
  const wings = Object.entries(verdict.wings).map(([wing, count]) => `${wing} ${count}`).join(' · ')
  const notes = []
  if (verbose) {
    notes.push(dim(`扫描 ${scan.files} 文件 · ${verdict.total} 处输出位文案（${wings}）· 基线 ${loaded.total} · 键 ${scan.keys.length} 条 · 字典 ${scan.dictionaryKeys?.length ?? 0} 条 · translator 调用 ${scan.translators} 次`))
    // h() 是**保留但非推荐**的写法（票 #111）：TSX 是一等。这一行只做统计，
    // 不参与判定——h() 的判据一条都没放松。
    notes.push(dim(`h() 元素工厂 ${scan.elementFactories} 处（非推荐写法；TSX 是一等）`))
    if (scan.forwardedKeys.length > 0) {
      notes.push(dim(`键转发通道 ${scan.forwardedKeys.length} 处（参数转发，键值来自调用点）：${scan.forwardedKeys.join(', ')}`))
    }
    for (const problem of verdict.problems) notes.push(`${red('✗')} ${problem.text}`)
    // 回退时把涉事文件的全部条目列出来：基线只存条数，差额要人来定位。
    const flagged = new Set(verdict.problems
      .map((problem) => /^(?:基线回退|基线外新文件)：([^ ]+)/.exec(problem.text)?.[1])
      .filter((file) => file !== undefined))
    for (const file of [...flagged].sort()) {
      notes.push(dim(`${file} 的全部输出位条目：`))
      for (const occurrence of scan.occurrences.filter((item) => item.file === file)) {
        notes.push(dim(`  ${file}:${occurrence.line} [${occurrence.reason}] ${JSON.stringify(occurrence.text)}`))
      }
    }
  }
  return {
    kind: 'ui-copy',
    status: ok ? 'ok' : 'fail',
    detail: ok
      ? `输出位零新增（${scope} ${verdict.total}/${loaded.total} 处 · ${scan.files} 文件 · 键 ${scan.keys.length} 条 = 字典 ${scan.dictionaryKeys?.length ?? 0} 条）`
      : `${verdict.problems.length} 处输出位文案问题（${scope} ${verdict.total}/${loaded.total} 处）`,
    problems: verdict.problems,
    notes,
    errors: ok ? [] : verdict.problems.map((problem) => `${red('✗')} ${problem.text}`),
  }
}

/** 键提取器的人读输出（`node scripts/check.mjs --keys`）。 */
export function formatKeys({ root = ROOT } = {}) {
  const scan = collectUiCopy(root)
  const lines = []
  lines.push(`键提取器：${scan.files} 文件 · ${scan.translators} 次 translator 调用 · ${scan.keys.length} 个键 · 字典 ${DICTIONARY_PATH} ${scan.dictionaryKeys?.length ?? 0} 条`)
  for (const [key, where] of scan.keys) lines.push(`  ${key}  ← ${where.join(', ')}`)
  if (scan.dynamicKeys.length > 0) {
    lines.push(yellow('动态键（提取器看不到值）：'))
    for (const entry of scan.dynamicKeys) lines.push(`  ${entry}`)
  }
  if (scan.forwardedKeys.length > 0) {
    lines.push(yellow('键转发通道（参数转发，键值来自调用点；不进键清单）：'))
    for (const entry of scan.forwardedKeys) lines.push(`  ${entry}`)
  }
  if (scan.dictionaryKeys !== null && scan.dictionaryKeys !== undefined) {
    const extracted = new Set(scan.keys.map(([key]) => key))
    const orphan = scan.dictionaryKeys.filter((key) => !extracted.has(key))
    lines.push(orphan.length === 0
      ? `交叉核对：字典 ${scan.dictionaryKeys.length} 条全部有引用`
      : red(`交叉核对：字典有键、代码里没有可提取的引用 ${orphan.length} 条：${orphan.join(', ')}`))
  }
  return lines.join('\n')
}
