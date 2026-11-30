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
 * texty 属性表：**22 条**。只认这些名字——用后缀正则会把 `onClick` /
 * `className` 这类也拖进来。
 *
 * 裁决 #91 的 20 条是**实测起点，不是永远 20**：票 #107 按实测补了 `notes`
 * 与 `reason` 两条（前者是 `PromptPreviewResponse.notes` 的内联数组，后者是
 * `FrontmatterFieldRefusal.reason` 的散文）。
 *
 * **故意不收 `sideEffects`**：本仓的 sideEffects 只有一处
 * `sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS`，那是**跨文件** const 引用，同文件
 * 数据流看不见它。收了这条名字只会制造「已覆盖」的错觉，实际增量恒为 0——要覆盖
 * 得先有跨文件数据流，而 #106 的裁定是「没有消费者的数据流分析不加」。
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
  'notes',
  'placeholder',
  'reason',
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

/**
 * 伴生键豁免：对象字面量里同时有 `messageKey` 属性时，这些属性的值**不计入**。
 *
 * 理由不是「它们不重要」，是「它们已经键化、且按 ADR-0010 第 2 条必须留着」：
 * `message` / `reason` / `text` 是日志面读的、键缺席时兜底的原文。把它们算进
 * 基线等于给棘轮设一个**永远到不了 0 的地板**——下一个人为了变绿只会去删兜底，
 * 反而把 ADR 破坏掉。
 *
 * 认的是**兄弟属性名**，不是文件路径、也不是「看起来像诊断」的形状：同一个对象
 * 里既然写了 `messageKey`，那条原文就一定有键可读。
 */
const COMPANION_KEY_ATTRIBUTES = new Set(['messageKey', 'textKey'])
const COMPANION_EXEMPT_ATTRIBUTES = new Set(['message', 'reason', 'text'])

/**
 * 纯助手返回通道（票 #107）：从输出位往下走值位置时，遇到**本地纯助手**的调用
 * 就进去取它在 `return` 位置写的字面量。
 *
 * 「纯助手」= 函数体里没有 `h()` / `createElement`。有的话它是组件，它内部那些
 * 字面量本来就在输出位上（守卫自己会抓到），再算一遍就是重复计数。
 *
 * 只认**同文件**的声明：跨文件建表在今天的树上与同文件口径**同结果**（实测都是
 * 1 条），而 #106 的裁定是「没有消费者的数据流分析不加」。
 */
const HELPER_RETURN_LIMIT = 4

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

/** 函数体里有没有元素工厂调用——有的话它是组件，不是纯助手。 */
function containsElementFactory(body) {
  let found = false
  const walk = (node) => {
    if (found) return
    if (isElementFactory(node)) {
      found = true
      return
    }
    ts.forEachChild(node, walk)
  }
  walk(body)
  return found
}

/** 对象字面量里有没有某个属性（只认属性赋值，简写属性名也对得上）。 */
function objectHasProperty(node, name) {
  if (!ts.isObjectLiteralExpression(node)) return false
  return node.properties.some((property) => {
    if (ts.isPropertyAssignment(property)) return nameText(property.name) === name
    if (ts.isShorthandPropertyAssignment(property)) return property.name.text === name
    return false
  })
}

/**
 * 这个对象字面量有没有**真能读的键**——`messageKey` / `textKey` 且值是
 * **非空字符串字面量**。
 *
 * 只查属性名在不在是不够的：`messageKey: ''`、`messageKey: k`、
 * `messageKey: pick()` 这三种都等于「这条文案没有键」，放行它们就是又一次
 * 「复制粘贴无声通过」。空串是键的**缺席**，不是键。
 *
 * 键形（`LOCALE_KEY`）不在这里管：那是提取器侧的独立断言，重复一遍只会
 * 让两处判定漂移。
 */
function hasReadableKey(node) {
  if (!ts.isObjectLiteralExpression(node)) return false
  return node.properties.some((property) => {
    if (!ts.isPropertyAssignment(property)) return false
    if (!COMPANION_KEY_ATTRIBUTES.has(nameText(property.name) ?? '')) return false
    return isNonEmptyStringLiteral(property.initializer)
  })
}

/**
 * 函数体侧的宽松版：这个对象**可能**带着键——字面量键，或 `messageKey` 参数简写。
 * 简写的值在函数体里读不到，所以真正的判定要等到**调用点**：那里能看到实参是
 * 不是非空字符串字面量（`hasReadableKeyFromArgument`）。两处合起来才等价于
 * 「这条文案有一个真能读的键」。
 */
function objectCarriesKey(node) {
  if (!ts.isObjectLiteralExpression(node)) return false
  return node.properties.some((property) => {
    const name = ts.isPropertyAssignment(property)
      ? nameText(property.name)
      : ts.isShorthandPropertyAssignment(property) ? property.name.text : undefined
    if (name === undefined || !COMPANION_KEY_ATTRIBUTES.has(name)) return false
    if (ts.isShorthandPropertyAssignment(property)) return true
    return isNonEmptyStringLiteral(property.initializer)
  })
}

/**
 * 静态可解析的**非空键**：字符串字面量、无插值模板串，或两支都是键的三元。
 *
 * 三元这一支不是放宽：`messageKey: cond ? 'a.b' : 'a.c'` 在类型层是
 * `'a.b' | 'a.c'`，两个分支都能读，与 `t(cond ? 'a' : 'b')` 是同一类写法
 * （键提取器也这么解）。真正要挡住的是**读不到值的键**：
 * `''`（空串 = 键的缺席）、`k`（变量）、`pick()`（调用结果）。
 *
 * **类型断言要穿透**：`'a.b' as const` / `'a.b' satisfies X` 的值仍然是那个字面量，
 * 只是包了一层表达式。不穿透的后果是「写得越严谨，豁免越失效」——#109 实测过：
 * 两处条件展开里加了 `as const` 之后豁免不生效，基线多出 2 处，改成带类型标注的
 * 模块常量才回到预期。那 2 处不是漏判，是**判据看错了节点**。
 */
function isNonEmptyStringLiteral(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.length > 0
  if (ts.isConditionalExpression(node)) {
    return isNonEmptyStringLiteral(node.whenTrue) && isNonEmptyStringLiteral(node.whenFalse)
  }
  if (
    ts.isParenthesizedExpression(node)
    || ts.isAsExpression(node)
    || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node)
    || ts.isTypeAssertionExpression(node)
  ) return isNonEmptyStringLiteral(node.expression)
  return false
}

/**
 * 函数体里，哪些**参数**流进了「带 `messageKey` 兄弟的对象」的兜底字段。
 *
 * 这是伴生键豁免往上抬一层：`reject(code, messageKey, params, message)` 里
 * 参数本身不在对象字面量上，但它在体内被塞进 `{ code, message, messageKey, params }`。
 * 调用点 `reject('x', 'k', {}, '英文原文')` 的那个字面量因此也是「已键化的兜底」。
 *
 * 不这么做，豁免只在「就地写字面量」的形状上生效，四个助手（`reject` /
 * `refusalResult` / `keyedMissing` / `problem`）的 25 处会照常计入——
 * 那正是 ADR-0010 说必须留着的那批原文。
 */
function keyedParameters(body, parameters) {
  /** 兜底参数名 → 承载它的对象里 `messageKey` 来自哪个参数（`undefined` = 常量键）。 */
  const keyed = new Map()
  if (body === undefined) return keyed
  const walk = (node) => {
    if (ts.isObjectLiteralExpression(node) && objectCarriesKey(node)) {
      // 这个对象的键是从哪个参数来的？字面量键（`messageKey: 'a.b'`）→ `undefined`
      // （= 键恒定，一定有）；`messageKey` 参数简写 → 该参数的序号（调用点必须真的传）。
      const keyProperty = node.properties.find((property) =>
        (ts.isPropertyAssignment(property) && COMPANION_KEY_ATTRIBUTES.has(nameText(property.name) ?? ''))
        || (ts.isShorthandPropertyAssignment(property) && COMPANION_KEY_ATTRIBUTES.has(property.name.text)))
      let keyFrom
      if (keyProperty !== undefined && ts.isShorthandPropertyAssignment(keyProperty)) {
        keyFrom = parameters.get(keyProperty.name.text)
      }
      for (const property of node.properties) {
        const name = ts.isPropertyAssignment(property)
          ? nameText(property.name)
          : ts.isShorthandPropertyAssignment(property) ? property.name.text : undefined
        if (name === undefined || !COMPANION_EXEMPT_ATTRIBUTES.has(name)) continue
        const value = ts.isPropertyAssignment(property) ? property.initializer : property.name
        if (ts.isIdentifier(value) && parameters.has(value.text) && !keyed.has(value.text)) {
          keyed.set(value.text, keyFrom)
        }
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(body)
  return keyed
}

/** 调用点那个「键实参」是不是非空字符串字面量（`reject(…, 'diagnostic.x.y', …)`）。 */
function hasReadableKeyFromArgument(node) {
  return node !== undefined && isNonEmptyStringLiteral(node)
}

/** 机器值：单个小写 ASCII 标识符（`absent` / `not-text`），不是散文。 */
const MACHINE_VALUE = /^[a-z][a-zA-Z0-9_-]*$/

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

  /**
   * @param {ts.Node} node 承载文案的节点（位置与去重键）
   * @param {string} value 上屏文本
   * @param {string} reason 命中理由
   * @param {ts.ObjectLiteralExpression | undefined} owner 该文案所在的对象字面量（若有）
   * @param {string | undefined} attribute 它在对象里的属性名（若有）
   */
  const report = (node, value, reason, owner, attribute) => {
    if (!WORD.test(value)) return
    // 伴生键豁免：同一对象里写了 messageKey，这条原文就是「已键化的兜底」。
    // 只豁免三个**兜底字段**（message / reason / text）：同一对象里的
    // description / label 之类与 messageKey 无关，照常计数。
    //
    // 有意放宽：这里只问「对象上有没有可读的键」，不问「这条文案是否真的上屏」。
    // 于是一个从不上屏的 `{ message, messageKey }` 也自动免疫。取舍理由：误放行
    // 的代价是「少算一条」，误拦的代价是「逼人去删 ADR-0010 要求留着的兜底」，
    // 后者会破坏裁决。**这是设计，不是 bug。**
    if (
      owner !== undefined
      && attribute !== undefined
      && COMPANION_EXEMPT_ATTRIBUTES.has(attribute)
      && hasReadableKey(owner)
    ) return
    const start = node.getStart(sourceFile)
    if (reported.has(start)) return
    reported.add(start)
    const { line, character } = positionOf(node)
    occurrences.push({ line: line + 1, column: character + 1, text: value.replace(/\s+/g, ' ').trim().slice(0, 80), reason })
  }

  /**
   * 机器值豁免：`reason` 这个字段在本仓**是判别值，不是散文**——
   * `SourceRead.reason: 'absent' | 'not-text' | 'unavailable'`、
   * `ScopeReason`（`'remembered'` / `'fallback'` / `'current-session'` / `'recent'`）
   * 都是给代码分支读的标签。
   *
   * 判据：单个小写 ASCII 标识符（允许连字符/下划线）算机器值；散文的 reason
   * （`field "spawn" must be spawn or fork, got: x`）带空格，中文的带汉字，
   * 两条都躲不过 `MACHINE_VALUE`。
   *
   * 只在 `reason` 上生效：`message` 的短值多半是真文案（`'edit rejected'`），
   * `label` 的短值多半是协议字段名（守卫另外按票 #103 保留在基线里）。
   */
  const isMachineValue = (value, attribute) => {
    if (attribute !== 'reason') return false
    return MACHINE_VALUE.test(value.trim())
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
  /**
   * 纯助手名 → 它在 `return` 位置写的表达式。
   * 只收函数体里**没有** `h()` / `createElement` 的函数：有的话它是组件，
   * 它内部的字面量本来就在输出位上，再进一遍是重复计数。
   */
  const helperReturns = new Map()
  /** 本地函数的形状：参数名 + 哪些参数流进了带 messageKey 的对象。 */
  const describeFunction = (parameters, body) => {
    const names = parameters.map((parameter) => nameText(parameter.name))
    const index = new Map()
    for (const [position, name] of names.entries()) if (name !== undefined && !index.has(name)) index.set(name, position)
    return { parameters: names, keyed: keyedParameters(body, index) }
  }

  /**
   * 记下一个**纯助手**在 `return` 位置写的表达式。
   * 组件（函数体里出现 `h()` / `createElement`）不收：它内部的字面量本来就在
   * 输出位上，守卫自己会抓；再进一遍就是重复计数。
   */
  const indexHelperReturns = (name, body) => {
    if (body === undefined || helperReturns.has(name)) return
    if (containsElementFactory(body)) return
    const returns = []
    if (ts.isBlock(body)) {
      const walk = (node) => {
        if (ts.isReturnStatement(node) && node.expression !== undefined) returns.push(node.expression)
        ts.forEachChild(node, walk)
      }
      walk(body)
    } else {
      returns.push(body)
    }
    if (returns.length > 0) helperReturns.set(name, returns)
  }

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
        localFunctions.set(node.name.text, describeFunction(node.parameters, node.body))
      }
      indexHelperReturns(node.name.text, node.body)
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const init = node.initializer
      if (!constants.has(node.name.text)) constants.set(node.name.text, init)
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        if (!localFunctions.has(node.name.text)) {
          localFunctions.set(node.name.text, describeFunction(init.parameters, init.body))
        }
        indexHelperReturns(node.name.text, init.body)
      }
    }
    ts.forEachChild(node, indexDeclarations)
  }
  indexDeclarations(sourceFile)

  const resolving = new Set()
  /** 纯助手调纯助手的环保护：正在展开的助手名。 */
  const helperVisiting = new Set()

  /**
   * 往下走值位置。`reason` 是命中理由，直接进报告。
   * @param {ts.Expression | undefined} node
   * @param {string} reason 命中理由
   * @param {{owner?: ts.ObjectLiteralExpression, attribute?: string}} [context]
   *   `owner` 是承载这段文案的对象字面量（伴生键与机器值豁免要读它的兄弟），
   *   `attribute` 是它在对象里的属性名。
   */
  const collect = (node, reason, context) => {
    if (node === undefined) return
    if (isTranslatorCall(node)) return
    const literal = literalText(node)
    if (literal !== undefined) {
      if (context !== undefined && isMachineValue(literal, context.attribute)) return
      return report(node, literal, reason, context?.owner, context?.attribute)
    }
    if (
      ts.isParenthesizedExpression(node)
      || ts.isAsExpression(node)
      || ts.isSatisfiesExpression(node)
      || ts.isNonNullExpression(node)
      || ts.isTypeAssertionExpression(node)
    ) return collect(node.expression, reason, context)
    if (ts.isConditionalExpression(node)) {
      // 只走两个分支；`test` 是判别式，不是文案。
      collect(node.whenTrue, reason, context)
      collect(node.whenFalse, reason, context)
      return
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return collect(node.right, reason, context)
      if (
        operator === ts.SyntaxKind.PlusToken
        || operator === ts.SyntaxKind.BarBarToken
        || operator === ts.SyntaxKind.QuestionQuestionToken
      ) {
        collect(node.left, reason, context)
        collect(node.right, reason, context)
      }
      // 比较 / 相等 / 算术：操作数不是文案。
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collect(element, reason, context)
      return
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) && TEXTY_ATTRIBUTES.has(nameText(property.name) ?? '')) {
          collect(property.initializer, reason, { owner: node, attribute: nameText(property.name) })
        }
      }
      return
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return collect(node.body, reason, context)
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      return collectConstant(node, reason, context)
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      // 纯助手返回通道（票 #107）：进函数体取 return 位置的表达式。
      // 只认同文件、函数体里没有元素工厂的声明（组件不算助手）。
      const returns = helperReturns.get(node.expression.text)
      if (returns !== undefined && !helperVisiting.has(node.expression.text)) {
        helperVisiting.add(node.expression.text)
        try {
          for (const expression of returns) collect(expression, `${node.expression.text}() return`, context)
        } finally {
          helperVisiting.delete(node.expression.text)
        }
        return
      }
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
  const collectConstant = (node, reason, context) => {
    if (ts.isIdentifier(node)) {
      const init = constants.get(node.text)
      if (init === undefined || resolving.has(init)) return
      resolving.add(init)
      collectAllValues(init, reason, context)
      resolving.delete(init)
      return
    }
    if (ts.isElementAccessExpression(node)) {
      const init = ts.isIdentifier(node.expression) ? constants.get(node.expression.text) : undefined
      if (init === undefined) return
      if (resolving.has(init)) return
      resolving.add(init)
      collectAllValues(init, reason, context)
      resolving.delete(init)
      return
    }
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text
      const init = ts.isIdentifier(node.expression) ? constants.get(node.expression.text) : undefined
      if (init === undefined) return
      if (resolving.has(init)) return
      resolving.add(init)
      collectProperty(init, name, reason, context)
      resolving.delete(init)
    }
  }

  /** 常量表整体取值：对象字面量取全部属性值（键名不是文案），数组取全部元素。 */
  const collectAllValues = (node, reason, context) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property)) collect(property.initializer, reason, { owner: node, attribute: nameText(property.name) })
      }
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collect(element, reason, context)
      return
    }
    collect(node, reason, context)
  }

  /** `copy.title`：在常量初值里找同名属性（数组则逐元素找）。 */
  const collectProperty = (node, name, reason, context) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) && nameText(property.name) === name) {
          collect(property.initializer, reason, { owner: node, attribute: name })
        }
      }
      return
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) collectProperty(element, name, reason, context)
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
        collect(property.initializer, reason, { owner: node, attribute: nameText(property.name) })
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
          collect(property.initializer, `${nameText(property.name)} property`, { owner: node, attribute: nameText(property.name) })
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
      const shape = localFunctions.get(node.expression.text)
      if (shape !== undefined) {
        for (const [index, parameter] of shape.parameters.entries()) {
          if (parameter === undefined || !TEXTY_ATTRIBUTES.has(parameter)) continue
          if (isProtocolExemptArgument(node, index)) continue
          // 伴生键豁免抬一层：这个参数在函数体里被塞进了带 messageKey 的对象
          // （`reject(code, messageKey, params, message)` 的 message 就是这种），
          // 调用点这一处也是「已键化的兜底」，不计入。
          //
          // **但键必须是这次调用真的带上的**：`refusal(…, message, wire?)` 的
          // wire 是可选的，`refusal(ctx, file, 'invalid-content', '…')` 那两处
          // 根本没传键——它们没有键可读，必须照常计入。
          if (shape.keyed.has(parameter)) {
            const keyFrom = shape.keyed.get(parameter)
            if (keyFrom === undefined || hasReadableKeyFromArgument(node.arguments[keyFrom])) continue
          }
          const argument = node.arguments[index]
          // 参数名就是这段实参的「属性名」：机器值豁免按它判断（`reason` 参数
          // 收的是判别值，不是散文）。
          if (argument !== undefined) collect(argument, `${node.expression.text}() ${parameter}`, { attribute: parameter })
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
