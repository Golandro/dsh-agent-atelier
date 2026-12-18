/**
 * 注册面与全局译者运行时安装的行为锚点（票 #95 / #153）。
 *
 * 用一个**照宿主语义写的假 locale 服务**（三参 register + bind + getSnapshot /
 * subscribe + 活动语言切换）和一个假 slots 注册面驱动真的 `apply`：断言——zh 与
 * en 分别以三参形式注册到同一命名空间；全局译者运行时随 apply 安装、随卸载清理、
 * 重挂载不泄漏；两座注册都不再声明 locale 座位；侧栏标签 thunk 切语言后重读就换
 * 语言（宿主 `resolveSlotLabel` 正是这么做的，#90 探针四）。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { apply, inject } from '../src/dsh/client/index.ts'
import { ATELIER_NS } from '../src/client/index.ts'
import { useTranslator } from '../src/client/ui-react/translator-runtime.tsx'
import { en } from '../src/client/locales/en.ts'
import { zh } from '../src/client/locales/zh.ts'

import type { AtelierLocaleFace } from '../src/client/index.ts'
import type { ClientContext } from '../src/dsh/client/index.ts'
import type { ReactNode } from 'react'

interface FakeLocale extends AtelierLocaleFace {
  setLocale(id: 'zh' | 'en'): void
  registered(): [string, string][]
  subscriberCount(): number
  revision(): number
}

/**
 * The host locale service, reduced to the facts this bundle relies on:
 * three-argument registration, a bind that reads the active locale at call
 * time (stable reference per namespace, like the host), and a revision
 * observable (getSnapshot / subscribe).
 */
function createFakeLocale(): FakeLocale {
  const dicts = new Map<string, Map<string, Record<string, string>>>()
  const calls: [string, string][] = []
  let active: 'zh' | 'en' = 'zh'
  let revision = 1
  let snapshot = { revision }
  const listeners = new Set<() => void>()
  const publish = (): void => {
    revision += 1
    snapshot = { revision }
    for (const listener of [...listeners]) listener()
  }
  const bound = new Map<string, ReturnType<AtelierLocaleFace['bind']>>()
  return {
    register(namespace, locale, dict) {
      calls.push([namespace, locale])
      const perNs = dicts.get(namespace) ?? new Map()
      perNs.set(locale, dict as Record<string, string>)
      dicts.set(namespace, perNs)
      publish()
      return () => {
        const owner = dicts.get(namespace)
        if (owner?.get(locale) === dict) {
          owner.delete(locale)
          publish()
        }
      }
    },
    bind(namespace) {
      let translate = bound.get(namespace)
      if (translate === undefined) {
        const boundFn = (key: string, params?: Record<string, string>): string => {
          const template = dicts.get(namespace)?.get(active)?.[key] ?? key
          if (params === undefined) return template
          return template.replace(/\{(\w+)\}/g, (match, name: string) =>
            (name in params ? String(params[name]) : match))
        }
        translate = boundFn as ReturnType<AtelierLocaleFace['bind']>
        bound.set(namespace, translate!)
      }
      return translate!
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setLocale(id) {
      active = id
      publish()
    },
    registered: () => calls,
    subscriberCount: () => listeners.size,
    revision: () => revision,
  }
}

interface RegisteredOptions {
  readonly name: string
  readonly locale?: string
  readonly label?: string | (() => string)
  readonly id?: string
  readonly order?: number
  readonly key?: string
  readonly inject?: unknown
}

interface Registered {
  readonly options: RegisteredOptions
  readonly component: unknown
}

interface FakeSlots {
  readonly slots: ClientContext['slots']
  entries(): Registered[]
  readonly disposed: number
}

function createFakeSlots(): FakeSlots {
  const entries: Registered[] = []
  let disposed = 0
  const slots = {
    inject: ((_name: string, register: () => () => void) => {
      register()
      return () => {}
    }) as ClientContext['slots']['inject'],
    register: ((options: RegisteredOptions, component: unknown) => {
      entries.push({ options, component })
      return () => { disposed += 1 }
    }) as ClientContext['slots']['register'],
  }
  return {
    slots,
    entries: () => entries,
    get disposed() { return disposed },
  }
}

interface FakeContext extends ClientContext {
  dispose(): void
}

function createContext(locale: AtelierLocaleFace, slots: ClientContext['slots']): FakeContext {
  const disposers: (() => void)[] = []
  return {
    slots,
    locale,
    effect: (register) => {
      const dispose = register()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    dispose: () => { for (const dispose of disposers.splice(0)) dispose() },
  }
}

function TranslatorProbe(): ReactNode {
  const { t } = useTranslator()
  return h('span', { 'data-path': 'title' }, t('panel.title'))
}

function renderProbe(): string {
  return renderToStaticMarkup(h(TranslatorProbe))
}

describe('注册面', () => {
  it('inject 同时等待 slots 与 locale（#90 探针一：cordis 按服务等待）', () => {
    expect([...inject]).toEqual(['slots', 'locale'])
  })

  it('main 与侧栏行都不再声明 locale 座位；侧栏行靠 label thunk 取文案', () => {
    const slots = createFakeSlots()
    apply(createContext(createFakeLocale(), slots.slots))
    const registered = slots.entries()
    expect(registered.map((entry) => entry.options.name)).toEqual(['sidebar.panellist', 'main'])
    // 侧栏行没有 t 可消费（图标无文案），文案在 label 上；main 也不再从 locale 座位合成 t。
    expect(registered[0]?.options.locale).toBeUndefined()
    expect(registered[0]?.options.id).toBe('agent-atelier')
    expect(registered[0]?.options.order).toBe(5)
    expect(typeof registered[0]?.options.label).toBe('function')
    expect(registered[1]?.options.locale).toBeUndefined()
    expect(registered[1]?.options.key).toBe('agent-atelier')
  })

  it('main 注册不再经 inject 注入 scope（数据改由宿主标准 hooks 提供）', () => {
    const slots = createFakeSlots()
    apply(createContext(createFakeLocale(), slots.slots))
    const registered = slots.entries()
    expect(registered[1]?.options.name).toBe('main')
    expect(registered[1]?.options.inject).toBeUndefined()
  })

  it('字典以三参形式分别注册 zh 与 en（两参重载在甲路线下不可用）', () => {
    const locale = createFakeLocale()
    apply(createContext(locale, createFakeSlots().slots))
    expect(locale.registered()).toEqual([[ATELIER_NS, 'zh'], [ATELIER_NS, 'en']])
  })

  it('侧栏标签是 thunk：切语言后重读就换语言（不刷新、不重注册）', () => {
    const locale = createFakeLocale()
    const slots = createFakeSlots()
    apply(createContext(locale, slots.slots))
    const label = slots.entries()[0]?.options.label
    expect(typeof label).toBe('function')
    const read = label as () => string
    expect(read()).toBe(zh['panel.title'])
    locale.setLocale('en')
    expect(read()).toBe(en['panel.title'])
    locale.setLocale('zh')
    expect(read()).toBe(zh['panel.title'])
  })

  it('apply 安装全局译者运行时：渲染取当前语言，按 locale revision 更新', () => {
    const locale = createFakeLocale()
    apply(createContext(locale, createFakeSlots().slots))
    expect(renderProbe()).toContain(zh['panel.title'])
    locale.setLocale('en')
    expect(renderProbe()).toContain(en['panel.title'])
    locale.setLocale('zh')
    expect(renderProbe()).toContain(zh['panel.title'])
  })

  it('卸载清理运行时订阅；插件重挂载不泄漏', () => {
    const locale = createFakeLocale()
    const first = createContext(locale, createFakeSlots().slots)
    apply(first)
    expect(locale.subscriberCount()).toBe(1)
    first.dispose()
    expect(locale.subscriberCount()).toBe(0)

    const secondSlots = createFakeSlots()
    const second = createContext(locale, secondSlots.slots)
    apply(second)
    expect(locale.subscriberCount()).toBe(1)
    expect(renderProbe()).toContain(zh['panel.title'])
    second.dispose()
    expect(locale.subscriberCount()).toBe(0)
  })
})
