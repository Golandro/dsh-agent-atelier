// @vitest-environment jsdom
/**
 * 全局译者运行时的行为锚点（票 #153）。
 *
 * 运行时由连接器安装（这里用可注入 locale face 安装同一运行时），主 bundle 组件
 * 经 `useTranslator()` 取当前 `t` 与封装 `T`：
 * - 同一 revision 内引用稳定，不换型、不重挂；
 * - locale revision 变化后换新的 `t` 引用并重新封装新的 `T`（`createTransText` 按
 *   引用换型 / 重渲染语义），组件重渲染出新文案；
 * - 卸载清理 locale 订阅，重装不泄漏（同一时刻只有一份订阅）。
 */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { createTransText } from '../src/client/ui-react/trans-text.tsx'
import { installTranslatorRuntime, useTranslator } from '../src/client/ui-react/translator-runtime.tsx'
import { testT, testTEn } from './support/i18n.ts'

import type { AtelierDict, AtelierKey, AtelierLocaleFace, AtelierT } from '../src/client/index.ts'
import type { BoundTransText } from '../src/client/ui-react/trans-text.tsx'
import type { ReactNode } from 'react'

interface LiveLocale extends AtelierLocaleFace {
  setLocale(id: 'zh' | 'en'): void
  subscriberCount(): number
}

/**
 * 与宿主同构的 locale face：`bind` 返回按命名空间稳定的函数（宿主就是这么做的），
 * 读活动语言发生在调用时；切换语言只推进 revision 并通知订阅者。
 */
function createLiveLocale(initial: 'zh' | 'en' = 'zh'): LiveLocale {
  let active: 'zh' | 'en' = initial
  let revision = 1
  let snapshot = { revision }
  const listeners = new Set<() => void>()
  let bound: AtelierT<AtelierKey, AtelierDict> | undefined
  const activeTranslator = (): AtelierT<AtelierKey, AtelierDict> => (active === 'zh' ? testT : testTEn)
  return {
    register: () => () => {},
    bind: () => {
      bound ??= ((key: string, params?: Record<string, string>) => {
        const translate = activeTranslator() as unknown as (key: string, params?: Record<string, string>) => string
        return params === undefined ? translate(key) : translate(key, params)
      }) as AtelierT<AtelierKey, AtelierDict>
      return bound
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setLocale: (id) => {
      active = id
      revision += 1
      snapshot = { revision }
      for (const listener of [...listeners]) listener()
    },
    subscriberCount: () => listeners.size,
  }
}

const seen: { t: AtelierT<AtelierKey, AtelierDict>; T: BoundTransText }[] = []

function Probe(): ReactNode {
  const { t, T } = useTranslator()
  seen.push({ t, T })
  return (
    <div>
      <span data-path="title">{t('panel.title')}</span>
      <span data-path="leaf"><T k="panel.editor.noDirty" /></span>
      <span data-path="param"><T k="panel.editor.dirtyCount" params={{ count: '3' }} /></span>
    </div>
  )
}

function copyUnder(container: HTMLElement, path: string): string {
  return container.querySelector(`[data-path="${path}"]`)?.textContent ?? ''
}

afterEach(() => {
  cleanup()
  seen.length = 0
})

describe('全局译者运行时', () => {
  it('安装后取当前语言；同一 revision 内 t / T 引用稳定', () => {
    const locale = createLiveLocale('zh')
    const dispose = installTranslatorRuntime(locale)
    try {
      const view = render(<Probe />)
      expect(copyUnder(view.container, 'title')).toBe('智能体工坊')
      expect(copyUnder(view.container, 'leaf')).toBe('无未保存改动')
      expect(copyUnder(view.container, 'param')).toBe('3 块未保存')

      const first = seen.at(-1)
      expect(first).toBeDefined()
      expect(seen.length).toBeGreaterThan(0)

      // 同 revision 重新渲染：uSES 看到的快照引用不变，t / T 不换。
      act(() => { view.rerender(<Probe />) })
      const last = seen.at(-1)
      expect(last?.t).toBe(first?.t)
      expect(last?.T).toBe(first?.T)
    } finally {
      dispose()
    }
  })

  it('locale revision 变化后产生新 t 引用并重新封装新 T，组件换新文案', () => {
    const locale = createLiveLocale('zh')
    const dispose = installTranslatorRuntime(locale)
    try {
      const view = render(<Probe />)
      const zh = seen.at(-1)
      expect(zh).toBeDefined()

      act(() => { locale.setLocale('en') })
      expect(copyUnder(view.container, 'title')).toBe('Agent Atelier')
      expect(copyUnder(view.container, 'leaf')).toBe('No unsaved changes')
      expect(copyUnder(view.container, 'param')).toBe('3 blocks unsaved')

      const en = seen.at(-1)
      expect(en).toBeDefined()
      expect(en?.t).not.toBe(zh?.t)
      expect(en?.T).not.toBe(zh?.T)
      // T 是对 TransText 的封装：仍走 createTransText(t) 的按引用缓存语义。
      expect(en?.T).toBe(createTransText(en!.t))
      expect(en?.T).not.toBe(createTransText(zh!.t))
    } finally {
      dispose()
    }
  })

  it('卸载清理订阅；重装不泄漏，旧 disposer 不影响新安装', () => {
    const locale = createLiveLocale('zh')
    const first = installTranslatorRuntime(locale)
    expect(locale.subscriberCount()).toBe(1)

    // 重装（插件重挂载）：旧订阅释放，任意时刻只有一份。
    const second = installTranslatorRuntime(locale)
    expect(locale.subscriberCount()).toBe(1)

    // 旧 disposer 是过期的，不能清掉新安装。
    first()
    expect(locale.subscriberCount()).toBe(1)

    second()
    expect(locale.subscriberCount()).toBe(0)

    const third = installTranslatorRuntime(locale)
    expect(locale.subscriberCount()).toBe(1)
    third()
    expect(locale.subscriberCount()).toBe(0)
  })
})
