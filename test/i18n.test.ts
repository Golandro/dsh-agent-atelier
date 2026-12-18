/**
 * 字典与 t 座位的行为锚点（票 #95）。
 *
 * 这里只测运行期事实：两份字典键集完全一致（编译期由
 * `en: as const satisfies Record<AtelierKey, string>` 保证，此处是双保险）、
 * 占位符替换与宿主同构、未知键兜底成键名而不是崩溃。
 * 类型层面的四类错误断言在 `test/i18n-types.test.ts`。
 */
import { describe, expect, it } from 'vitest'

import { en } from '../src/client/locales/en.ts'
import { zh } from '../src/client/locales/zh.ts'
import { testT, testTEn } from './support/i18n.ts'

describe('字典两份', () => {
  it('zh 与 en 键集完全一致（键真相只有一处：keyof typeof zh）', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.keys(zh).length).toBeGreaterThan(0)
  })

  it('每条键的占位符集合在中英两版一致（en 少写 {message} 会当场炸）', () => {
    const names = (template: string): string[] => [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort()
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(names(en[key]), key).toEqual(names(zh[key]))
    }
  })

  it('英文不是中文的副本：没有一条译文与中文相同', () => {
    const unchanged = (Object.keys(zh) as (keyof typeof zh)[])
      .filter((key) => (en[key] as string) === (zh[key] as string))
    expect(unchanged).toEqual([])
  })

  it('每个键都过宿主的 LOCALE_KEY 形状（键命名规则的唯一外部仲裁者）', () => {
    const LOCALE_KEY = /^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/
    for (const key of Object.keys(zh)) expect(LOCALE_KEY.test(key), key).toBe(true)
  })
})

describe('t 座位（与宿主同构的占位符替换）', () => {
  it('无占位符的键直接取译文', () => {
    expect(testT('panel.title')).toBe('智能体工坊')
    expect(testTEn('panel.title')).toBe('Agent Atelier')
  })

  it('命名占位符 {name} 按参数替换', () => {
    expect(testT('panel.refresh.failed', { message: 'boom' })).toBe('刷新失败：boom')
    expect(testTEn('panel.refresh.failed', { message: 'boom' })).toBe('Refresh failed: boom')
  })

  it('漏给的占位符原样留在串里、未知键兜底成键名（宿主行为，都不抛）', () => {
    // 类型层已经挡掉「漏参」与「错键」；这里探的是运行期兜底，故放宽成裸签名。
    const raw = testT as unknown as (key: string, params?: Record<string, string>) => string
    expect(raw('panel.refresh.failed', {})).toBe('刷新失败：{message}')
    expect(raw('panel.notAKey')).toBe('panel.notAKey')
  })
})
