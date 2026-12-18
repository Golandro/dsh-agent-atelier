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

import type { AtelierT } from '../../src/contract/index.ts'
import type { AtelierDict, AtelierKey } from '../../src/client/locales/zh.ts'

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
