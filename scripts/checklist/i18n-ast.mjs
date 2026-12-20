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
 * 两条元素写法**同判据**（票 #111）：
 *   - **TSX / JSX 是一等写法**：JsxText 子节点、texty 属性（含 `{表达式}` 容器）、
 *     JsxExpression 里的三元 / `&&` / 模板串，都走同一套「从输出位往下走值位置」；
 *   - `h(...)` / `createElement(...)` **保留但非推荐**：判据一条都没放松，只是
 *     文档与报告面把它标成二等通道。
 *
 * 「本仓没有 JSX」那句话在 #111 之前是对的（当时 AST 实测 0 个 JSX 文本节点），
 * 范式改成 TSX 后失效，所以现在建 JSX 分支。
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
  // `<[A-Za-z>]` 是 JSX 标签的廉价预筛（`<div` / `<>`）：预筛只用于跳过，
  // 多解析几个文件只是慢一点，所以宁可放宽，不要漏掉 TSX。
  `(?:\\bh\\(|createElement|textContent|innerText|setAttribute|\\bt\\(|<[A-Za-z>]|${[...TEXTY_ATTRIBUTES].join('|')})`,
)

/** 这个源文本值不值得解析（见 `OUTPUT_MARKER` 的保守性说明）。 */
export function mayHoldOutput(text) {
  return OUTPUT_MARKER.test(text)
}

/** JSX 属性名 / 标签名 → 文本；命名空间属性（`ns:attr`）与成员表达式不收。 */
function jsxNameText(node) {
  if (node === undefined) return undefined
  if (ts.isIdentifier(node)) return node.text
  return undefined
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

/**
 * 穿透括号 / 断言五连（`(x)` / `x as T` / `x satisfies T` / `x!` / `<T>x`）：
 * 这些包装不改变值位置，判定与提取都该看里面那个表达式。
 *
 * 共享 AST 是 `setParentNodes: false` 解析的（见 parse-cache.mjs），没有父指针，
 * 所以这类「往上/往里看」的形状判断只能自己走，不能问 `node.parent`。
 */
function unwrapExpression(node) {
  let current = node
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isSatisfiesExpression(current)
    || ts.isNonNullExpression(current)
    || ts.isTypeAssertionExpression(current)
  ) current = current.expression
  return current
}

/** 这个调用是不是 translator（`t(…)` / `props.t(…)`）。 */
export function isTranslatorCall(node) {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (ts.isIdentifier(callee)) return translatorName(callee.text)
  if (ts.isPropertyAccessExpression(callee)) return translatorName(callee.name.text)
  return false
}

/**
 * 带接收者的 `createElement` 属于谁。**只有 React 命名空间算元素工厂**。
 *
 * 原生 DOM 的 `document.createElement('button')` 长得一模一样，但它是命令式
 * 建节点，不是 React 元素：`chunks/editor/chrome.ts` 整个文件都是这种写法
 * （编辑器 chunk 是 react-free 的，走 CodeMirror widget）。把它算进
 * `elementFactories` 有两个后果，第二个是实质的：
 *   1. `--verbose` 的统计数字虚高，读的人会以为「还有 h() 没迁完」；
 *   2. `containsElementFactory` 用它判「这是组件还是纯助手」——一个只是建了
 *      个 DOM 节点的纯助手会被误判成组件，于是丢掉守卫的助手返回通道
 *      （票 #107），那条链上的文案从此不可见。
 *
 * 判据按接收者名认：`React` / `react` / `ReactDOM` 之类的命名空间导入。
 * 不认其它名字——真要出现别的别名，那是新的写法，应该显式加进这张表，
 * 而不是让 `document` 混进来。
 */
const REACT_NAMESPACES = new Set(['React', 'react', 'ReactDOM'])

/** 这个调用是不是元素工厂（`h(…)` / `React.createElement(…)`）。 */
function isElementFactory(node) {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (ts.isIdentifier(callee)) return callee.text === 'h' || callee.text === 'createElement'
  // `document.createElement` / `documentStub.createElement`：原生 DOM，不算。
  if (ts.isPropertyAccessExpression(callee)) {
    if (callee.name.text !== 'createElement') return false
    return ts.isIdentifier(callee.expression) && REACT_NAMESPACES.has(callee.expression.text)
  }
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
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.some((property) => {
      if (!ts.isPropertyAssignment(property)) return false
      if (!COMPANION_KEY_ATTRIBUTES.has(nameText(property.name) ?? '')) return false
      return isNonEmptyStringLiteral(property.initializer)
    })
  }
  // JSX 的兄弟属性在同一张开标签上（`<X message="…" messageKey="…" />`），
  // 共享 AST 没有父指针，所以判据按**属性表**（`JsxAttributes`）认，与对象字面量
  // 的「兄弟属性名」是同一条：同一张表里写了可读的键，兜底原文就不计入。
  if (ts.isJsxAttributes(node)) {
    return node.properties.some((property) => {
      if (!ts.isJsxAttribute(property)) return false
      if (!COMPANION_KEY_ATTRIBUTES.has(jsxNameText(property.name) ?? '')) return false
      const initializer = property.initializer
      if (initializer === undefined) return false
      if (ts.isStringLiteral(initializer)) return initializer.text.length > 0
      if (ts.isJsxExpression(initializer) && initializer.expression !== undefined) {
        return isNonEmptyStringLiteral(initializer.expression)
      }
      return false
    })
  }
  return false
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
  const inner = unwrapExpression(node)
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text.length > 0
  if (ts.isConditionalExpression(inner)) {
    return isNonEmptyStringLiteral(inner.whenTrue) && isNonEmptyStringLiteral(inner.whenFalse)
  }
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
 * @returns {{occurrences: {line: number, column: number, text: string, reason: string}[], keys: {line: number, key: string}[], dynamicKeys: {line: number, text: string}[], forwardedKeys: {line: number, key: string}[], translators: number, elementFactories: number}}
 *   `keys` 已包含 JSX 属性 `k` 抽出的键（与 `t()` 实参是同一张清单，消费者不必分开读）；
 *   `elementFactories` 是 `h()` / `createElement()` 的调用次数，只做统计、不参与判定。
 */
export function analyzeUiCopy(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const occurrences = []
  const keys = []
  const dynamicKeys = []
  const forwardedKeys = []
  const reported = new Set()
  let translators = 0
  /** `h()` / `createElement()` 调用次数——只做统计，不参与判定（票 #111）。 */
  let elementFactories = 0
  /**
   * 已经按**属性值容器**处理过的 `JsxExpression`（票 #111，复查缺陷 1）。
   *
   * 属性位置与子节点位置的表达式容器判据不同：属性位置只有 texty 名字才是输出位，
   * 子节点位置（`<span>{…}</span>`）一律是。共享 AST 没有父指针，所以在开标签处
   * 把属性值容器记下来，子节点分支据此跳过——不引入 `setParentNodes: true`
   * （那是全局性能契约）。
   */
  const jsxAttributeContainers = new WeakSet()

  const positionOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))

  /**
   * @param {ts.Node} node 承载文案的节点（位置与去重键）
   * @param {string} value 上屏文本
   * @param {string} reason 命中理由
   * @param {ts.ObjectLiteralExpression | ts.JsxAttributes | undefined} owner
   *   承载这段文案的**兄弟表**：对象字面量，或 JSX 开标签的属性表（`JsxAttributes`）。
   *   伴生键与机器值豁免要读它的兄弟属性，所以 JSX 侧必须把属性表本身传进来。
   * @param {string | undefined} attribute 它在兄弟表里的属性名（若有）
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
   * @param {{owner?: ts.ObjectLiteralExpression | ts.JsxAttributes, attribute?: string}} [context]
   *   `owner` 是承载这段文案的兄弟表（对象字面量或 JSX 属性表；伴生键与机器值
   *   豁免要读它的兄弟），`attribute` 是它在表里的属性名。
   */
  const collect = (node, reason, context) => {
    if (node === undefined) return
    if (isTranslatorCall(node)) return
    const literal = literalText(node)
    if (literal !== undefined) {
      if (context !== undefined && isMachineValue(literal, context.attribute)) return
      return report(node, literal, reason, context?.owner, context?.attribute)
    }
    const unwrapped = unwrapExpression(node)
    if (unwrapped !== node) return collect(unwrapped, reason, context)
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

  /**
   * 键转发通道（票 #111）：`t(x)` 里 x 去掉类型断言后是**一个标识符**，且这个标识符
   * 是**最内层封闭函数的参数**。
   *
   * 理由：这等于「函数把它没有自造的键转出去」。它与 `diagnostic-text.ts` 的键变量
   * 转发是同一类问题的两种解法——那里键域由闭集键类型钉住，`t(key)` 走同一通道；
   * 这里键**必然**来自调用点，函数体里根本没有字面量可写。典型形态是译文展示原语
   * `translate(t, k, …) { return t(k as PlainKeys) }`：`k` 的每个值都在调用点
   * 以字面量出现（`<T k="panel.editor.noDirty" />`），只是要穿过一层原语。
   *
   * 安全网是**交叉核对**：转发的键如果没人用字面量提取出来，字典里的那条就成了
   * 「字典有键、代码里没有可提取的引用」，ui-copy 直接红。所以放行不会造成静默丢键。
   *
   * 只认**参数**：非参数的变量（`const K = …; t(K)`）、调用结果（`t(pick())`）、
   * 对象属性（`t(copy.title)`）仍然记动态键。
   *
   * 实现用遍历时维护的**函数参数栈**（最内层在栈顶）。
   *
   * 不用 `node.parent`：共享 AST 是 `setParentNodes: false` 解析的（见
   * parse-cache.mjs），父指针不存在。遍历时自己压栈既便宜又不改缓存契约。
   */
  const parameterScopes = []
  const parametersOf = (node) => {
    const names = new Set()
    for (const parameter of node.parameters) {
      if (ts.isIdentifier(parameter.name)) names.add(parameter.name.text)
    }
    return names
  }
  const forwardedKeyOf = (argument) => {
    const node = unwrapExpression(argument)
    if (!ts.isIdentifier(node)) return undefined
    const name = node.text
    const innermost = parameterScopes[parameterScopes.length - 1]
    return innermost !== undefined && innermost.has(name) ? name : undefined
  }

  /**
   * JSX 属性 `k`（票 #111）：`<T k="a.b" />` 与 `k={'a.b'}` 都是**已键化**。
   *
   * 只认 `k`，不认 React 的 `key`：`key` 是列表项身份（`<li key={i}>`），它的值
   * 从来不是翻译键；把两者混在一起会让 `key={i}` 进键清单、`key="x"` 报动态键。
   * 这是「键化原语的座位名」而不是「React 约定」，所以按字面量名严格比对。
   */
  const collectJsxKey = (attribute) => {
    const { line } = positionOf(attribute)
    const initializer = attribute.initializer
    // `<T k />`：没有初值，等于没写键。
    if (initializer === undefined) return
    // 字符串字面量：`k="a.b"`。`k='a.b'` 在 TSX 里非法，无需照顾。
    if (ts.isStringLiteral(initializer)) {
      keys.push({ line: line + 1, key: initializer.text })
      return
    }
    // `{表达式}` 容器：穿透断言后仍可能是字面量 / 三元 / 模板串。
    if (ts.isJsxExpression(initializer) && initializer.expression !== undefined) {
      const expression = initializer.expression
      const resolved = resolveKeys(expression)
      if (resolved !== undefined) {
        for (const key of resolved) keys.push({ line: line + 1, key })
        return
      }
      const forwarded = forwardedKeyOf(expression)
      if (forwarded !== undefined) {
        forwardedKeys.push({ line: line + 1, key: forwarded })
        return
      }
      dynamicKeys.push({ line: line + 1, text: expression.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 60) })
    }
  }

  /**
   * JSX texty 属性：初值可能是字符串字面量（`title="模型关联"`），也可能是
   * `{表达式}` 容器（`title={p.x ? 'a' : 'b'}`）。两种都走 `collect`，与 `h()`
   * props 的 texty 属性**同判据**（同一段文本、同一处数、同一套豁免）。
   *
   * `attributes` 是这张开标签的属性表：伴生键（`messageKey`）与机器值（`reason`）
   * 豁免要读**兄弟属性**，JSX 的兄弟就在同一张 `JsxAttributes` 上。
   */
  const collectJsxAttribute = (attributes, attribute, reason) => {
    const initializer = attribute.initializer
    if (initializer === undefined) return
    const context = { owner: attributes, attribute: jsxNameText(attribute.name) }
    if (ts.isStringLiteral(initializer)) {
      collect(initializer, reason, context)
      return
    }
    if (ts.isJsxExpression(initializer) && initializer.expression !== undefined) {
      collect(initializer.expression, reason, context)
    }
  }

  /**
   * 一张 JSX 属性表（`JsxAttributes`）统一处理（票 #111，复查缺陷 1 / 2）：
   * 与 `h()` 的 props 对象**同判据**——
   *   - `k` 是键座位，它的值本身是键，不再当文案；
   *   - 只有 `TEXTY_ATTRIBUTES` 里的属性是输出位；
   *   - 伴生键 / 机器值豁免按同一张表的兄弟属性认（owner 就是属性表本身）。
   *
   * 非 texty 属性（`className` / `onClick` / …）**不是**输出位：`className={c ? 'a' : 'b'}`
   * 与 `h('div', { className: c ? 'a' : 'b' })` 同判据，都 0 处。它们值里的
   * `t()` / `h()` 由后续子节点遍历照常处理，这里不重复收。
   *
   * 处理时机必须在**开标签**上：共享 AST 没有父指针，只有在
   * `JsxOpeningElement` / `JsxSelfClosingElement` 才拿得到整张兄弟属性表。
   */
  const collectJsxAttributes = (attributes) => {
    for (const property of attributes.properties) {
      if (!ts.isJsxAttribute(property)) continue
      const initializer = property.initializer
      if (initializer !== undefined && ts.isJsxExpression(initializer)) jsxAttributeContainers.add(initializer)
      const name = jsxNameText(property.name)
      if (name === 'k') {
        collectJsxKey(property)
        continue
      }
      if (name !== undefined && TEXTY_ATTRIBUTES.has(name)) collectJsxAttribute(attributes, property, 'JSX attribute')
    }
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
    // 函数参数栈：键转发通道要知道「这个标识符是不是最内层封闭函数的参数」。
    const isScope = ts.isFunctionLike(node)
    if (isScope) parameterScopes.push(parametersOf(node))
    try {
      visitNode(node)
    } finally {
      if (isScope) parameterScopes.pop()
    }
  }

  const visitNode = (node) => {
    if (isTranslatorCall(node)) {
      translators += 1
      const [argument] = node.arguments
      const { line } = positionOf(node)
      const resolved = resolveKeys(argument)
      if (resolved !== undefined) {
        for (const key of resolved) keys.push({ line: line + 1, key })
        return
      }
      // 参数转发：函数把它没有自造的键转出去，键的值来自调用点（见 forwardedKeyOf）。
      const forwarded = forwardedKeyOf(argument)
      if (forwarded !== undefined) {
        forwardedKeys.push({ line: line + 1, key: forwarded })
      } else {
        dynamicKeys.push({ line: line + 1, text: argument === undefined ? '(no argument)' : argument.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 60) })
      }
      return
    }
    if (isElementFactory(node)) {
      elementFactories += 1
      const props = node.arguments[1]
      if (props !== undefined) collectProps(props, `h() props`)
      for (const child of node.arguments.slice(2)) collect(child, 'h() child')
    }
    // JSX 分支（票 #111）：与 h() 共用同一套「从输出位往下走值位置」判据。
    if (ts.isJsxText(node)) {
      // 纯空白 / 纯换行不算：模板里 `<div>` 与 `</div>` 之间总有缩进。
      const text = node.text.replace(/\s+/g, ' ').trim()
      if (text !== '') report(node, text, 'JSX text')
      return
    }
    // 属性表在开标签处统一处理：兄弟关系看整张 `JsxAttributes`（伴生键豁免）。
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) collectJsxAttributes(node.attributes)
    // 只有**子节点位置**的表达式容器是输出位。属性值容器已由属性表按名字判过：
    // `className={…}` / `onClick={…}` 不是输出位，与 h() props 同判据。
    if (ts.isJsxExpression(node) && node.expression !== undefined && !jsxAttributeContainers.has(node)) {
      collect(node.expression, 'JSX expression')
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
  // JSX 属性 `k` 抽出的键与 `t()` 实参抽出的键是**同一张清单**（`keys`）：两者都是
  // 「已键化」，提取器与守卫不该关心它来自哪种元素写法——所以不另立字段。
  return { occurrences, keys, dynamicKeys, forwardedKeys, translators, elementFactories }
}

/**
 * 字典文件的键清单（票 #111 的交叉核对用）：顶层 `export default { … } as const`
 * 的属性名集合（同时兼容 `export const zh = { … } as const` 的同名声明）。
 *
 * 要穿透 `as const`：默认导出的初值是一个 `AsExpression`，直接问「是不是对象字面量」
 * 会得到 false，于是核对恒通过——那正是「发现面空转」的形态。
 *
 * 只认**顶层默认导出或声明名**，不做跨文件解析：字典是单一真相文件（`docs/reference/i18n.md`
 * 的「键形规则」），换文件等于换真相，应该显式改常量而不是让核对自动跟着跑。
 */
export const DICTIONARY_EXPORT = 'zh'

/** @returns {string[]} 字典里声明的键（按出现顺序） */
export function extractDictionaryKeys(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const keys = []
  const collectFromObject = (init) => {
    const unwrapped = unwrapExpression(init)
    if (!ts.isObjectLiteralExpression(unwrapped)) return
    for (const property of unwrapped.properties) {
      const name = ts.isPropertyAssignment(property) ? nameText(property.name) : undefined
      if (name !== undefined) keys.push(name)
    }
  }
  const walk = (node) => {
    if (ts.isExportAssignment(node) && !node.isExportEquals) {
      collectFromObject(node.expression)
    } else if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === DICTIONARY_EXPORT
      && node.initializer !== undefined
    ) {
      collectFromObject(node.initializer)
    }
    ts.forEachChild(node, walk)
  }
  walk(sourceFile)
  return keys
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

