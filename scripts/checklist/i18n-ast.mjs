/**
 * i18n 守卫与键提取器的**共用 AST 遍历**（票 96）。
 *
 * 一份遍历同时回答两个问题：
 *   1. 这个字面量在不在输出位（守卫要拦的东西）；
 *   2. 这个调用是不是 translator（`t()`）——是的话它就是「已键化」，同时把实参抽成键。
 *
 * 为什么必须共用：守卫判「是否已键化」的判据就是「是不是某个 translator 调用的
 * 实参」。两套遍历各自认一遍边界，迟早漂移，表现是「键清单缺条」的静默失败。
 *
 * 方向是**从输出位表达式往下走值位置**，不是从字面量往上找父节点——后者会把
 * 三元判别式（`direction === 'asc' ? … : …` 里的 `'asc'`）误判成文案。
 *
 * 本仓没有 JSX（AST 实测 0 个 JSX 文本节点），所以不建 JSX 分支；React 元素
 * 一律走 `h(...)` / `createElement(...)`。
 */
import ts from 'typescript'
import { parseSourceFile } from './parse-cache.mjs'

/**
 * 「有词」判据：一个汉字算词，拉丁字母要两个。
 * 朴素的 `/[A-Za-z\u4e00-\u9fff]{2,}/` 会漏掉 `共 ${n} 条` 这类模板串。
 */
export const WORD = /[\u4e00-\u9fff]|[A-Za-z]{2,}/

/** 键形（与宿主 `LOCALE_KEY` 同一条正则）：`a.b` / `a.b.c` / `a-b`。 */
export const LOCALE_KEY = /^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/

/**
 * texty 属性表：**20 条**，一条不多一条不少（裁决 #91 的实测口径）。
 * 只认这些名字——用后缀正则会把 `onClick` / `className` 这类也拖进来。
 */
export const TEXTY_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-valuetext',
  'body',
  'caption',
  'description',
  'detail',
  'heading',
  'hint',
  'label',
  'message',
  'note',
  'placeholder',
  'subtitle',
  'summary',
  'text',
  'title',
  'tooltip',
  'header',
])

/** 赋值即上屏的属性名（DOM 直写）。 */
const DOM_TEXT_PROPERTIES = new Set(['textContent', 'innerText', 'title'])

/**
 * 协议面按**函数形状**豁免：本地函数叫 `fail`、第 3 参叫 `message`，
 * 它的第 3 个实参是首方客户端造不出来的协议报文（裁决 #91 的 tier B）。
 * 按形状认，不按文件路径放行——同名的 `fail` 换文件也一样豁免，别处的
 * `fail` 形状不同则不豁免。
 */
const PROTOCOL_EXEMPT_FUNCTION = 'fail'
const PROTOCOL_EXEMPT_PARAMETER = 'message'
const PROTOCOL_EXEMPT_INDEX = 2

const translatorName = (name) => name === 't'

/**
 * 廉价预筛：文件里连一个可能构成输出位的词都没有，就不必付 AST 解析的钱。
 * 只用于**跳过**，不参与判定——判定永远在解析后的 AST 上做，所以误留（多解析
 * 几个文件）只是慢一点，绝不会漏判。
 */
const OUTPUT_MARKER = new RegExp(
  `(?:\\bh\\(|createElement|textContent|innerText|setAttribute|\\bt\\(|${[...TEXTY_ATTRIBUTES].join('|')})`,
)

/** 这个源文本值不值得解析（见 `OUTPUT_MARKER` 的保守性说明）。 */
export function mayHoldOutput(text) {
  return OUTPUT_MARKER.test(text)
}

/** 属性名 / 绑定名 → 文本（标识符或字符串字面量）。 */
function nameText(node) {
  if (node === undefined) return undefined
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return undefined
}

/** 字面量或模板串 → 上屏文本；非字面量返回 undefined。 */
function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('')
  return undefined
}

/** 这个调用是不是 translator（`t(…)` / `props.t(…)`）。 */
export function isTranslatorCall(node) {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (ts.isIdentifier(callee)) return translatorName(callee.text)
  if (ts.isPropertyAccessExpression(callee)) return translatorName(callee.name.text)
  return false
}

/** 这个调用是不是元素工厂（`h(…)` / `createElement(…)`）。 */
function isElementFactory(node) {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (ts.isIdentifier(callee)) return callee.text === 'h' || callee.text === 'createElement'
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text === 'createElement'
  return false
}

/**
 * 扫一个源文件：返回输出位上的硬编码文案（`occurrences`）与 translator 抽出的键
 * （`keys`）。两者出自同一次遍历。
 *
 * @param {string} fileName 用于推断脚本类型（`.ts`/`.tsx`），也是报告里的路径
 * @param {string} text 源码
 * @returns {{occurrences: {line: number, column: number, text: string, reason: string}[], keys: {line: number, key: string}[], dynamicKeys: {line: number, text: string}[], translators: number}}
 */
export function analyzeUiCopy(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const occurrences = []
  const keys = []
  const dynamicKeys = []
  const reported = new Set()
  let translators = 0

  const positionOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))

  const report = (node, value, reason) => {
    if (!WORD.test(value)) return
    const start = node.getStart(sourceFile)
    if (reported.has(start)) return
    reported.add(start)
    const { line, character } = positionOf(node)
    occurrences.push({ line: line + 1, column: character + 1, text: value.replace(/\s+/g, ' ').trim().slice(0, 80), reason })
  }

  /**
   * 一次预扫收两张表（不建作用域，重名取第一个）：
   * - `constants`：`const X = <init>` 的初值，给常量表盲区的轻量数据流用；
   * - `localFunctions`：本地函数/箭头常量的参数名，给「第 N 参是 texty 名字」的形状判定用。
   */
  const constants = new Map()
  const localFunctions = new Map()
  /** `.map((tab) => …)` 的回调参数 → 被遍历的常量数组，给 `t(tab.key)` 这类实参解值。 */
  const mapBindings = new Map()
  const indexDeclarations = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map') {
      const [callback] = node.arguments
      const receiver = node.expression.expression
      if (
        callback !== undefined
        && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
        && ts.isIdentifier(receiver)
      ) {
        const [parameter] = callback.parameters
        const parameterName = parameter === undefined ? undefined : nameText(parameter.name)
        const source = constants.get(receiver.text)
        if (parameterName !== undefined && source !== undefined && ts.isArrayLiteralExpression(source) && !mapBindings.has(parameterName)) {
          mapBindings.set(parameterName, source)
        }
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      if (!localFunctions.has(node.name.text)) {
        localFunctions.set(node.name.text, { parameters: node.parameters.map((parameter) => nameText(parameter.name)) })
      }
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const init = node.initializer
      if (!constants.has(node.name.text)) constants.set(node.name.text, init)
      if ((ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && !localFunctions.has(node.name.text)) {
        localFunctions.set(node.name.text, { parameters: init.parameters.map((parameter) => nameText(parameter.name)) })
      }
    }
    ts.forEachChild(node, indexDeclarations)
  }
  indexDeclarations(sourceFile)

  const resolving = new Set()

  /**
   * 往下走值位置。`reason` 是命中理由，直接进报告。
   * @param {ts.Expression | undefined} node
   */
  const collect = (node, reason) => {
    if (node === undefined) return
    if (isTranslatorCall(node)) return
    const literal = literalText(node)
    if (literal !== undefined) return report(node, literal, reason)
    if (
      ts.isParenthesizedExpression(node)
      || ts.isAsExpression(node)
      || ts.isSatisfiesExpression(node)
      || ts.isNonNullExpression(node)
      || ts.isTypeAssertionExpression(node)
    ) return collect(node.expression, reason)
    if (ts.isConditionalExpression(node)) {
      // 只走两个分支；`test` 是判别式，不是文案。
      collect(node.whenTrue, reason)
      collect(node.whenFalse, reason)
      return
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return collect(node.right, reason)
      if (
        operator === ts.SyntaxKind.PlusToken
        || operator === ts.SyntaxKind.BarBarToken
        || operator === ts.SyntaxKind.QuestionQuestionToken
      ) {
        collect(node.left, reason)
        collect(node.right, reason)
      }
      // 比较 / 相等 / 算术：操作数不是文案。
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collect(element, reason)
      return
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) && TEXTY_ATTRIBUTES.has(nameText(property.name) ?? '')) {
          collect(property.initializer, reason)
        }
      }
      return
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return collect(node.body, reason)
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      return collectConstant(node, reason)
    }
    // 调用表达式：结果是动态的；它自己的实参在别处按输出位判定（元素工厂 / 赋值 /
    // setAttribute / texty 参数名）。`function f() { return '文案' }` 再经 `{ text: f() }`
    // 上屏的形状**不跟进**——裁决 #91 的口径就到此为止，跟进会把基线从 570 抬到 577，
    // 与迁移链赖以验收的数字对不上。要跟进就先改裁决与基线，不要偷偷改判据。
  }

  /**
   * 常量表盲区：`SORT_LABEL[k]`、`copy.title` 这类经变量才上屏的文案。
   * 另外解两种**键**位置的合法写法（裁决 #87 允许、类型层也允许）：
   *   - 三元两支都是字面量键：`t(open ? 'a.b' : 'a.c')`；
   *   - 表格遍历：`TABS.map((tab) => t(tab.key))`（表是同文件 `const` 数组）。
   * 解不出值的仍是动态键。
   */
  const collectConstant = (node, reason) => {
    if (ts.isIdentifier(node)) {
      const init = constants.get(node.text)
      if (init === undefined || resolving.has(init)) return
      resolving.add(init)
      collectAllValues(init, reason)
      resolving.delete(init)
      return
    }
    if (ts.isElementAccessExpression(node)) {
      const init = ts.isIdentifier(node.expression) ? constants.get(node.expression.text) : undefined
      if (init === undefined) return
      if (resolving.has(init)) return
      resolving.add(init)
      collectAllValues(init, reason)
      resolving.delete(init)
      return
    }
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text
      const init = ts.isIdentifier(node.expression) ? constants.get(node.expression.text) : undefined
      if (init === undefined) return
      if (resolving.has(init)) return
      resolving.add(init)
      collectProperty(init, name, reason)
      resolving.delete(init)
    }
  }

  /** 常量表整体取值：对象字面量取全部属性值（键名不是文案），数组取全部元素。 */
  const collectAllValues = (node, reason) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property)) collect(property.initializer, reason)
      }
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collect(element, reason)
      return
    }
    collect(node, reason)
  }

  /** `copy.title`：在常量初值里找同名属性（数组则逐元素找）。 */
  const collectProperty = (node, name, reason) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) && nameText(property.name) === name) collect(property.initializer, reason)
      }
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collectProperty(element, name, reason)
    }
  }

  /**
   * 把一个 translator 实参解成键清单。
   * 解得出 → 全部键都进 `keys`（提取器看得到值）；解不出 → 记一条动态键。
   */
  const resolveKeys = (argument) => {
    if (argument === undefined) return []
    const literal = literalText(argument)
    if (literal !== undefined) return [literal]
    if (ts.isConditionalExpression(argument)) {
      const branches = [argument.whenTrue, argument.whenFalse].map((branch) => literalText(branch))
      if (branches.every((branch) => branch !== undefined)) return branches
      return undefined
    }
    // `tab.key`：回调参数绑到同文件的常量数组，逐元素取同名属性。
    if (ts.isPropertyAccessExpression(argument) && ts.isIdentifier(argument.expression)) {
      const source = mapBindings.get(argument.expression.text)
      if (source === undefined) return undefined
      const values = []
      for (const element of source.elements) {
        if (!ts.isObjectLiteralExpression(element)) return undefined
        const property = element.properties.find((item) => ts.isPropertyAssignment(item) && nameText(item.name) === argument.name.text)
        if (property === undefined || !ts.isPropertyAssignment(property)) return undefined
        const value = literalText(property.initializer)
        if (value === undefined) return undefined
        values.push(value)
      }
      return values.length > 0 ? values : undefined
    }
    return undefined
  }

  /** 元素工厂的 props 对象：texty 属性是输出位（类 2），其余不算。 */
  const collectProps = (node, reason) => {
    if (!ts.isObjectLiteralExpression(node)) return
    for (const property of node.properties) {
      if (ts.isPropertyAssignment(property) && TEXTY_ATTRIBUTES.has(nameText(property.name) ?? '')) {
        collect(property.initializer, reason)
      }
    }
  }

  /** 协议面形状豁免：本地 `fail(status, code, message)` 的第 3 个实参。 */
  const isProtocolExemptArgument = (call, index) => {
    if (!ts.isIdentifier(call.expression)) return false
    if (call.expression.text !== PROTOCOL_EXEMPT_FUNCTION) return false
    if (index !== PROTOCOL_EXEMPT_INDEX) return false
    const entry = localFunctions.get(PROTOCOL_EXEMPT_FUNCTION)
    return entry !== undefined && entry.parameters[PROTOCOL_EXEMPT_INDEX] === PROTOCOL_EXEMPT_PARAMETER
  }

  const visit = (node) => {
    if (isTranslatorCall(node)) {
      translators += 1
      const [argument] = node.arguments
      const { line } = positionOf(node)
      const resolved = resolveKeys(argument)
      if (resolved !== undefined) {
        for (const key of resolved) keys.push({ line: line + 1, key })
      } else {
        dynamicKeys.push({ line: line + 1, text: argument === undefined ? '(no argument)' : argument.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 60) })
      }
      return
    }
    if (isElementFactory(node)) {
      const props = node.arguments[1]
      if (props !== undefined) collectProps(props, `h() props`)
      for (const child of node.arguments.slice(2)) collect(child, 'h() child')
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) && TEXTY_ATTRIBUTES.has(nameText(property.name) ?? '')) {
          collect(property.initializer, `${nameText(property.name)} property`)
        }
      }
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left)
      && DOM_TEXT_PROPERTIES.has(node.left.name.text)
    ) {
      collect(node.right, `${node.left.name.text} assignment`)
    }
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'setAttribute'
    ) {
      const value = node.arguments[1]
      if (value !== undefined) collect(value, 'setAttribute')
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      // 函数形状：本地函数的第 N 参叫 texty 名字 ⇒ 第 N 个实参是输出位。
      const parameters = localFunctions.get(node.expression.text)?.parameters
      if (parameters !== undefined) {
        for (const [index, parameter] of parameters.entries()) {
          if (parameter === undefined || !TEXTY_ATTRIBUTES.has(parameter)) continue
          if (isProtocolExemptArgument(node, index)) continue
          const argument = node.arguments[index]
          if (argument !== undefined) collect(argument, `${node.expression.text}() ${parameter}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { occurrences, keys, dynamicKeys, translators }
}

/** 键提取器：一次遍历只取键（守卫与提取器共用 `analyzeUiCopy`）。 */
export function extractKeys(files) {
  const keys = new Map()
  const dynamic = []
  let translators = 0
  for (const { file, text } of files) {
    const result = analyzeUiCopy(file, text)
    translators += result.translators
    for (const entry of result.keys) {
      const bucket = keys.get(entry.key) ?? []
      bucket.push(`${file}:${entry.line}`)
      keys.set(entry.key, bucket)
    }
    for (const entry of result.dynamicKeys) dynamic.push(`${file}:${entry.line} ${entry.text}`)
  }
  return { keys: [...keys.entries()].sort(([a], [b]) => a.localeCompare(b)), dynamic, translators }
}
