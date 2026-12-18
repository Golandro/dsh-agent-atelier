/**
 * 设计证据（不是待修的错误）：**变长元组**写法会把「错键」误报成参数个数问题。
 *
 * 本文件独立复现 #95 票面与 #92 Q4 记下的实测：把译者座位写成
 * `<X extends K>(key: X, ...params: [P] extends [never] ? [] : [Record<P, string>])`
 * 时，`t('panel.NOT_A_KEY')` 报的是 **`TS2554` "Expected 2 arguments, but got 1"** ——
 * 调用方看到的是「参数少了」，而真正的错是「键不存在」。在 604 键规模下这条
 * 提示会把排查引到错误方向。
 *
 * 本仓因此改用「按键能力切两个重载」（`NoParamKeys` / `WithParamKeys`），
 * 四类错误各自报准（见同目录 `wrong-key.ts` 等）。这条探针把「变长元组确实
 * 会误报」钉住，防止有人后来把它当成等价简化改回去。
 *
 * 期望：`TS2554`。
 */
type Placeholders<S extends string> =
  S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never

type VariadicT<K extends string, D extends Record<K, string>> = <X extends K>(
  key: X,
  ...params: [Placeholders<D[X] & string>] extends [never]
    ? []
    : [params: Record<Placeholders<D[X] & string>, string>]
) => string

declare const zh: {
  readonly 'panel.title': '智能体工坊'
  readonly 'panel.refresh.failed': '刷新失败：{message}'
}

declare const variadic: VariadicT<keyof typeof zh, typeof zh>

export const wrongKeyUnderVariadic = variadic('panel.NOT_A_KEY')
