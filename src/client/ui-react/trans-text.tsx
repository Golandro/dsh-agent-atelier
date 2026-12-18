/**
 * 译文的展示原语：`const T = createTransText(t)` 之后写
 * `<T k="key" as="p" />`，取代 `<p>{t('key')}</p>`。
 *
 * 边界（刻意收窄，后续按需加）：
 * - **只管「键 → 文本 + 一个语义元素」**：`k` 决定文本，`as` 决定元素；
 *   不接收 `children`，避免退化成任意 HTML 包装器。`as` 的取值集见
 *   {@link TransTextTag}——按实测调用点开，不按「以后可能要用」开。
 * - **`t` 仍是显式座位**：`createTransText(t)` 只是把 `t` 预置进组件闭包，
 *   不引入 context / 订阅。绑定按 `t` 引用缓存：同一引用返回同一组件类型，
 *   普通重渲染不会换型；语言切换产生新 `t`，绑定组件整体换型一次（叶子文本，
 *   无状态，代价可忽略）。
 * - **只开放展示属性**：`className` / `id` / `role` / `title` / `dir` /
 *   `aria-hidden`。事件、布局、业务态和响应式变体不进来；它们属于调用点或
 *   更高层的 `Label` 组件。
 * - **参数按键收窄**：单泛型签名 + 条件类型区分无参键与带参键；带参键的
 *   `params` 由字典占位符推出，不用 `Record<string, string>` 放宽。
 * - **未注册键默认报告一次**：宿主 `t` 查不到键时返回键名本身（不抛错），
 *   这里据此合成英文 `UnregisteredTranslationKeyError` 并 `console.error`
 *   一次，然后仍渲染键名；`strict` 模式改为直接抛错，供测试或错误边界使用。
 */
import type { AtelierDict, AtelierKey, AtelierT, NoParamKeys, Placeholders, WithParamKeys } from '../locales/index.ts'
import type { HTMLAttributes, ReactNode } from 'react'

/**
 * 译文允许落到的语义元素；不开放任意标签，避免变成多态 HTML 包装器。
 *
 * 这一组不是猜的：迁移 703 处 `h()` 之前先实测了「唯一子节点就是一个
 * `t('字面量键')` 调用」的形状——共 69 处，按承载标签分布是
 * span 28 / div 16 / p 11 / b 5 / th 5 / h4 2 / h5 1 / summary 1。
 * 标签集就取这 8 个，一个不多：`<T as="td">` 这类今天没有调用点，
 * 开了只会让「原语能当任意 HTML 包装器用」的滑坡重新出现。
 *
 * 加标签的前提是**实测有调用点**，不是「以后可能要用」。
 */
export type TransTextTag = 'span' | 'p' | 'div' | 'b' | 'th' | 'h4' | 'h5' | 'summary'

type ParamKeys = WithParamKeys<AtelierKey, AtelierDict>
type PlainKeys = NoParamKeys<AtelierKey, AtelierDict>
type Translator = AtelierT<AtelierKey, AtelierDict>

/** 所有译文共享的展示属性。 */
export type TransTextDisplayProps =
  Pick<HTMLAttributes<HTMLElement>, 'className' | 'id' | 'role' | 'title' | 'dir' | 'aria-hidden'> & {
    /** 目标元素，默认 `span`（内联文案）。 */
    readonly as?: TransTextTag
  }

/** 带参键要求 `params` 恰好覆盖字典占位符；无参键禁止传 `params`。 */
type TransTextParams<K extends AtelierKey> = K extends ParamKeys
  ? { readonly params: Record<Placeholders<AtelierDict[K] & string>, string> }
  : { readonly params?: never }

/**
 * 已注册键的“展示别名”。直接写 `AtelierKey` 时，TS 会把 620 个成员
 * 摊进错误消息（`... 614 more ...`）；经由映射类型 + 索引访问取同一个
 * 并集，TS 会保留别名不展开，同时仍用完整并集计算
 * “Did you mean ...” 建议。
 *
 * 这是纯展示层的奇技淫巧：类型身份与 `AtelierKey` 等价，只影响报错文案。
 */
type AtelierKeyUnion = { [P in AtelierKey]: P }[AtelierKey]

/** 未注册键的英文诊断错误；信息面向开发者与日志，不走翻译字典。 */
export class UnregisteredTranslationKeyError extends Error {
  readonly code = 'translation-key-unregistered' as const
  readonly key: string
  readonly params: Readonly<Record<string, string>> | undefined

  constructor(
    key: string,
    params?: Readonly<Record<string, string>>,
    options?: ErrorOptions,
  ) {
    super(`Translation key "${key}" is not registered in the active locale or its fallbacks`, options)
    this.name = 'UnregisteredTranslationKeyError'
    this.key = key
    this.params = params
  }
}

/** 错误边界/调用点用来解包；同时认 `code`，跨 chunk 复制模块时 `instanceof` 会失效。 */
export function isUnregisteredTranslationKeyError(error: unknown): error is UnregisteredTranslationKeyError {
  if (error instanceof UnregisteredTranslationKeyError) return true
  return typeof error === 'object'
    && error !== null
    && (error as { readonly code?: unknown }).code === 'translation-key-unregistered'
}

/** 未注册键的处理方式；`strict` 默认关闭，避免生产面板因一处漏注册整树卸载。 */
export interface TransTextOptions {
  readonly strict?: boolean
}

/** 显式传译者的形态；无法预绑定 `t` 时使用。 */
export type TransTextProps<K extends string> = TransTextDisplayProps & TransTextOptions & {
  /** 宿主注入的译者座位。 */
  readonly t: Translator
} & (K extends AtelierKey
  ? { readonly k: K } & TransTextParams<K>
  : { readonly k: AtelierKeyUnion })

/** `createTransText(t)` 返回的预绑定形态：调用点不再重复传 `t`。 */
export type BoundTransTextProps<K extends string> = TransTextDisplayProps & (
  K extends AtelierKey
    ? { readonly k: K } & TransTextParams<K>
    : { readonly k: AtelierKeyUnion }
)

/** 预绑定组件：`t` 已闭包在工厂里，类型参数仍按键收窄。 */
export type BoundTransText = <K extends string>(props: BoundTransTextProps<K>) => ReactNode

type RuntimeProps = TransTextDisplayProps & {
  readonly k: string
  readonly params?: Record<string, string>
}

const warnedKeys = new Set<string>()

function translate(t: Translator, k: string, params: Record<string, string> | undefined, strict: boolean): string {
  const text = params === undefined
    ? t(k as PlainKeys)
    : t(k as ParamKeys, params as never)
  // 宿主的未注册键契约就是「原样返回键名」（不抛错），所以这里没有异常可解；
  // 自定义错误是在渲染点合成的。键形含 `.`/`_`/`-`，正常译文不会等于键名。
  if (text !== k) return text
  const error = new UnregisteredTranslationKeyError(k, params)
  if (strict) throw error
  if (!warnedKeys.has(k)) {
    warnedKeys.add(k)
    console.error(error)
  }
  return text
}

function renderTranslated(t: Translator, props: RuntimeProps, strict: boolean): ReactNode {
  const { k, params, as = 'span', ...attributes } = props
  const text = translate(t, k, params, strict)

  // 每个标签一个分支而不是 `const Tag = as` 动态组件：动态组件在 JSX 里要
  // 先落成一个首字母大写的绑定，类型上会退化成「任意标签」，正好抵消上面
  // 收窄 `TransTextTag` 的意义。分支是穷举的，加标签时 TS 会在这里报错。
  switch (as) {
    case 'p': return <p {...attributes}>{text}</p>
    case 'div': return <div {...attributes}>{text}</div>
    case 'b': return <b {...attributes}>{text}</b>
    case 'th': return <th {...attributes}>{text}</th>
    case 'h4': return <h4 {...attributes}>{text}</h4>
    case 'h5': return <h5 {...attributes}>{text}</h5>
    case 'summary': return <summary {...attributes}>{text}</summary>
    case 'span': return <span {...attributes}>{text}</span>
  }
}

export function TransText<K extends string>(props: TransTextProps<K>): ReactNode
export function TransText(props: TransTextDisplayProps & TransTextOptions & {
  readonly t: Translator
  readonly k: string
  readonly params?: Record<string, string>
}): ReactNode {
  const { t, strict, ...rest } = props
  return renderTranslated(t, rest, strict === true)
}

interface BoundVariants {
  loose?: BoundTransText
  strict?: BoundTransText
}

const boundCache = new WeakMap<Translator, BoundVariants>()

/**
 * 把译者座位预置进组件，返回 `<T k="key" />` 形式的绑定组件。
 *
 * 按 `t` 引用缓存：宿主在语言切换时铸造新的 `t`，于是得到新的绑定组件；
 * 同一 `t` 下反复调用返回同一组件类型，避免每次渲染都 remount。
 * `strict` 也参与缓存键，宽松与严格绑定互不复用。
 */
export function createTransText(t: Translator, options: TransTextOptions = {}): BoundTransText {
  const strict = options.strict === true
  let variants = boundCache.get(t)
  if (variants === undefined) {
    variants = {}
    boundCache.set(t, variants)
  }
  const cached = strict ? variants.strict : variants.loose
  if (cached !== undefined) return cached
  const Bound: BoundTransText = <K extends string,>(props: BoundTransTextProps<K>): ReactNode =>
    renderTranslated(t, props, strict)
  if (strict) variants.strict = Bound
  else variants.loose = Bound
  return Bound
}
