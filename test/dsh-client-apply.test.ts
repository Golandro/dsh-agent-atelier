/**
 * 注册面与字典注册的行为锚点（票 #95）。
 *
 * 用一个**照宿主语义写的假 locale 服务**（三参 register + bind + 活动语言
 * 切换）驱动真的 `apply`：断言两件事——zh 与 en 分别以三参形式注册到同一
 * 命名空间；侧栏标签是 thunk，切语言后重读就换语言（宿主 `resolveSlotLabel`
 * 正是这么做的，#90 探针四）。
 */
import { describe, expect, it } from 'vitest'

import { apply, inject } from '../src/dsh/client/index.ts'
import { ATELIER_NS } from '../src/client/index.ts'
import { en } from '../src/client/locales/en.ts'
import { zh } from '../src/client/locales/zh.ts'

import type { AtelierLocaleFace } from '../src/client/index.ts'
import type { ClientSlots, ClientContext } from '../src/dsh/client/index.ts'

/**
 * The host locale service, reduced to the three facts this bundle relies on:
 * three-argument registration, a bind that reads the active locale at call
 * time, and a switch that changes what `bind` returns.
 */
function createFakeLocale(): AtelierLocaleFace & { setLocale(id: 'zh' | 'en'): void; registered(): [string, string][] } {
  const dicts = new Map<string, Map<string, Record<string, string>>>()
  const calls: [string, string][] = []
  let active: 'zh' | 'en' = 'zh'
  return {
    register(namespace, locale, dict) {
      calls.push([namespace, locale])
      const perNs = dicts.get(namespace) ?? new Map()
      perNs.set(locale, dict as Record<string, string>)
      dicts.set(namespace, perNs)
      return () => { perNs.delete(locale) }
    },
    bind(namespace) {
      const translate = (key: string, params?: Record<string, string>): string => {
        const template = dicts.get(namespace)?.get(active)?.[key] ?? key
        if (params === undefined) return template
        return template.replace(/\{(\w+)\}/g, (match, name: string) =>
          (name in params ? String(params[name]) : match))
      }
      return translate as never
    },
    setLocale(id) { active = id },
    registered: () => calls,
  }
}

interface Registered {
  readonly options: { readonly name: string; readonly locale?: string; readonly label?: string | (() => string) }
  readonly component: unknown
}

function createFakeSlots(): ClientSlots & { entries(): Registered[]; disposed: number } {
  const entries: Registered[] = []
  let disposed = 0
  const slots: ClientSlots & { entries(): Registered[]; readonly disposed: number } = {
    inject: (_name: string, register: () => () => void): void => { register() },
    register: ((options: Registered['options'], component: unknown) => {
      entries.push({ options, component })
      return () => { disposed += 1 }
    }) as ClientSlots['register'],
    entries: () => entries,
    get disposed() { return disposed },
  }
  return slots
}

function createContext(locale: AtelierLocaleFace, slots: ClientSlots): ClientContext {
  return {
    slots,
    locale,
    effect: (register) => { register() },
    get: () => undefined,
  }
}

describe('注册面', () => {
  it('inject 同时等待 slots 与 locale（#90 探针一：cordis 按服务等待）', () => {
    expect([...inject]).toEqual(['slots', 'locale'])
  })

  it('main 条目声明 agentAtelier 座位（组件靠它拿 t）；侧栏行靠 label thunk 取文案', () => {
    const slots = createFakeSlots()
    apply(createContext(createFakeLocale(), slots))
    const registered = slots.entries()
    expect(registered.map((entry) => entry.options.name)).toEqual(['sidebar.panellist', 'main'])
    // 侧栏行没有 t 可消费（图标无文案），文案在 label 上；给它合成 t 只是死重量。
    expect(registered[0]?.options.locale).toBeUndefined()
    expect(typeof registered[0]?.options.label).toBe('function')
    expect(registered[1]?.options.locale).toBe(ATELIER_NS)
  })

  it('字典以三参形式分别注册 zh 与 en（两参重载在甲路线下不可用）', () => {
    const locale = createFakeLocale()
    apply(createContext(locale, createFakeSlots()))
    expect(locale.registered()).toEqual([[ATELIER_NS, 'zh'], [ATELIER_NS, 'en']])
  })

  it('侧栏标签是 thunk：切语言后重读就换语言（不刷新、不重注册）', () => {
    const locale = createFakeLocale()
    const slots = createFakeSlots()
    apply(createContext(locale, slots))
    const label = slots.entries()[0]?.options.label
    expect(typeof label).toBe('function')
    const read = label as () => string
    expect(read()).toBe(zh['panel.title'])
    locale.setLocale('en')
    expect(read()).toBe(en['panel.title'])
    locale.setLocale('zh')
    expect(read()).toBe(zh['panel.title'])
  })
})
