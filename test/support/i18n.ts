/**
 * 测试侧译者座位（票 #95）：渲染测试不挂宿主渲染器，直接把字典注进组件的
 * `t` 座位。占位符替换与宿主实现同构（`/\{(\w+)\}/g`，#88），未知键
 * 兜底成键名（宿主同样不抛），所以断言读到的是真译文。
 *
 * 座位类型是**组件 props 声明的那个类型**（`AtelierT<AtelierKey, D>`）：字典的
 * 键集与占位符集都是座位类型的一部分，所以测试注入与宿主注入在类型上等价，
 * 不会出现「测试能过、真机类型不成立」。
 */
import { en } from '../../src/client/locales/en.ts'
import { zh } from '../../src/client/locales/zh.ts'
import { installTranslatorRuntime } from '../../src/client/ui-react/translator-runtime.tsx'

import type { AtelierT } from '../../src/contract/index.ts'
import type { AtelierDict, AtelierKey } from '../../src/client/locales/zh.ts'
import type { AtelierLocaleFace } from '../../src/client/locales/index.ts'

/**
 * Build a translator over one complete dictionary.
 * @param dict - a complete dictionary keyed by the zh key union.
 * @returns a `t` seat the components accept.
 */
export function translatorFor<D extends Record<AtelierKey, string>>(
  dict: D,
): AtelierT<AtelierKey, D> {
  const translate = (key: string, params?: Record<string, string>): string => {
    const template = (dict as Record<string, string>)[key] ?? key
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      (name in params ? String(params[name]) : match))
  }
  return translate as AtelierT<AtelierKey, D>
}

/** 中文字典的译者座位：现有断言里的中文文案因此原样成立。 */
export const testT: AtelierT<AtelierKey, AtelierDict> = translatorFor(zh)

/** 英文字典的译者座位：断言「切到 English 后同一组件渲染英文」。 */
export const testTEn = translatorFor(en)

/**
 * 以一份固定译者安装全局运行时，执行同步渲染后再卸下（票 #153）。
 *
 * 主 bundle 组件不再收 `t` props，测试与嵌入统一走可注入 locale face 安装的同一
 * 运行时；这个助手只包一层「一份测试译者对应一个 face」。
 *
 * @param t - 该次渲染使用的译者座位（通常为 {@link testT} / {@link testTEn}）。
 * @param fn - 在运行时生效期间执行的回调。
 * @returns 回调的返回值。
 */
export function withTranslator<T>(t: AtelierT<AtelierKey, AtelierDict>, fn: () => T): T {
  const face: AtelierLocaleFace = {
    register: () => () => {},
    bind: () => t,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  }
  const dispose = installTranslatorRuntime(face)
  try {
    return fn()
  } finally {
    dispose()
  }
}
