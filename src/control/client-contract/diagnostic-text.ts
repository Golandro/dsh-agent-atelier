/**
 * 诊断文案的渲染点翻译（票 #105）。
 *
 * 服务端在 wire 上并行给 `messageKey` + `params`，`message` 原样保留（ADR-0010）。
 * 本模块是**两翼共用的那一份翻译**：拿得到键就翻，拿不到（或键不在这份闭集里）
 * 就退回调用方给的原文。翻译必须发生在渲染点——进 store 前拿不到 `ctx`，切语言
 * 也不重取快照；而在错误通道里统一翻译会被 import 矩阵挡住。
 *
 * ## 为什么住在控制层
 *
 * 两个界面翼（`src/client/features/` 主壳与 `src/client/chunks/registry/` 发布
 * chunk）**没有任何别的共同运行期入口**：chunk 的运行期值只走
 * `scripts/checklist/matrix.mjs` 入口授权表为浏览器安全层授权的窄子入口
 * （`src/control/index.ts` 对浏览器层仅 type-only），主壳又引不到 chunk。所以
 * 这份纯函数（零 I/O、只依赖 contract 的形状）落在控制层，作为一条窄公共子入口
 * 被两翼共用——与 `client-errors.ts` 已有的做法同构。
 *
 * ## 为什么不维护逐键渲染表
 *
 * 键域直接来自解析后的翻译键子树：`DiagnosticWire.messageKey` / `ScopeNotice.textKey`
 * 的类型已是闭集成员，公共座位 `KeySeat<K>` 也要求译者覆盖同一子树，漏键、错键由
 * TSC 在调用点拦住。运行期不再维护第二份键清单：把键变量交给译者，宿主契约对未注册
 * 键原样返回键名，渲染点据此退回原文（键名永不上屏）。i18n 键提取器把 `t(key)`
 * 记为参数转发，闭集契约本身（`DiagnosticKey` / `ScopeNoticeKey`）由守卫从 contract
 * 解析并计入键集。
 *
 * 两个闭集仍不合并：{@link diagnosticText} 只收 `DiagnosticKey`，
 * {@link scopeNoticeText} 只收 `ScopeNoticeKey`。合并会把入参放宽成并集，破坏
 * 「`diagnosticText` 只回答 wire 可能出现的键」这一闭集不变式（票 #98 / #108）。
 */
import type {
  DiagnosticKey,
  DiagnosticParams,
  DiagnosticWire,
  ScopeNoticeKey,
} from '../../contract/index.ts'

/**
 * 一个译者座位在给定键子树上必须覆盖的全部键。
 *
 * 泛型签名允许用任意子树内键（字面量或变量）调用；`AtelierT<AtelierKey, AtelierDict>`
 * 覆盖全部键，因此结构上满足这里的子树约束。`params` 在这里保持 wire 的
 * `DiagnosticParams`——参数名与模板的逐键关系归字典，不在控制层复制一份。
 */
type KeySeat<K extends string> = <Key extends K>(key: Key, params?: DiagnosticParams) => string

/** 渲染点拿到的诊断译者座位：两翼的 `t` 都满足这个键子树约束。 */
type DiagnosticSeat = KeySeat<DiagnosticKey>

/** 界面状态提示的译者座位：独立子树，不与诊断键合并。 */
type ScopeNoticeSeat = KeySeat<ScopeNoticeKey>

/**
 * 把键变量转交译者。键是函数参数，i18n 提取器按「参数转发通道」放行；
 * 键值域由 `KeySeat<K>` 在编译期钉住，运行期未知键由译者原样返回键名。
 */
function translate<K extends string>(
  t: KeySeat<K>,
  key: K,
  params?: DiagnosticParams,
): string {
  return t(key, params)
}

/**
 * 一条诊断在渲染点的文案。
 *
 * @param seat - props 里的译者座位（`t`）；按 `DiagnosticKey` 子树约束。
 * @param wire - 带可选 `messageKey` / `params` 的 wire 载荷。
 * @param fallback - 键缺席、或键不在这份闭集里时上屏的原文（`message` / `reason`）。
 * @returns 译文；永不返回键名。
 */
export function diagnosticText(
  seat: DiagnosticSeat,
  wire: DiagnosticWire,
  fallback: string,
): string {
  const key = wire.messageKey
  if (key === undefined) return fallback
  const translated = translate(seat, key, wire.params)
  // 宿主比本包新时键不认识：宿主的未注册键契约是原样返回键名，退回原文。
  return translated === key ? fallback : translated
}

/* ── 界面状态提示（票 #108）───────────────────────────────────────────
 *
 * `ScopeNotice` 不是诊断：它没有 wire、没有 `code`，是界面自己算出来的状态提示。
 * 但它照抄了 `DiagnosticWire` 的形状（`{text, textKey?, params?}`），所以翻译
 * 与诊断走同一条路——**渲染点翻**，数据层只带键与参数。
 *
 * 为什么数据层不带座位：`STALE_SCOPE_NOTICE` 是模块级 `Object.freeze` 字面量，
 * 在模块加载期就算出来了，那时没有 `t`；而且 `ui-core` 是纯函数层（只 import
 * 一个类型），给它塞座位等于让纯函数层依赖 UI 层的字典，方向反了。
 *
 * **⚠️ 别把下面这个函数合并进 `diagnosticText`（#108 的裁定，captain 已复核）。**
 *
 * 两个函数看起来几乎一样，但守的是**两个不同的闭集**：`diagnosticText` 守
 * `DiagnosticKey`（wire 上的诊断键），这里守 `ScopeNoticeKey`（界面自己产生的
 * 状态提示键）。合并必须把入参类型放宽成 `DiagnosticKey | ScopeNoticeKey`，那样
 * `diagnosticText` 就不再能回答「哪些键是 wire 可能出现的」——**那条不变式是
 * #98 的全部价值**（`ScopeNoticeKey ⊆ AtelierKey` 的子集断言也依赖它）。
 *
 * 同样的理由让 `ScopeNoticeKey` 独立成表，没有塞进 `DiagnosticKeyTable`：那张表
 * 每行对应一个 wire 上的 `code`，这些提示没有 code。
 *
 * @param seat - props 里的译者座位（`t`）；按 `ScopeNoticeKey` 子树约束。
 * @param notice - `{text, textKey?, params?}` 的提示载荷。
 * @returns 译文；`textKey` 缺席或不在闭集里时退回 `notice.text`。
 */
export function scopeNoticeText(
  seat: ScopeNoticeSeat,
  notice: {
    readonly text: string
    readonly textKey?: ScopeNoticeKey | undefined
    readonly params?: DiagnosticParams | undefined
  },
): string {
  const key = notice.textKey
  if (key === undefined) return notice.text
  const translated = translate(seat, key, notice.params)
  return translated === key ? notice.text : translated
}
