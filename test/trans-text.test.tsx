/**
 * `TransText` / `createTransText` 的行为锚点：键 → 文本、语义元素、展示属性。
 *
 * `TransText(t, props)` 是平台无关的渲染实现；`createTransText(t)` 把它封装成
 * `<T k="…" />` 绑定组件（全局运行时按 locale revision 重新封装 `T`）。纯静态
 * 渲染断言真实字典文本，不依赖宿主。有效键走 JSX，和调用点同一条类型推断路径；
 * 未注册键的运行时探针用 `h()` 绕过类型层。
 */
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  TransText,
  UnregisteredTranslationKeyError,
  createTransText,
  isUnregisteredTranslationKeyError,
} from '../src/client/ui-react/trans-text.tsx'
import { testT, testTEn } from './support/i18n.ts'

describe('TransText（平台无关实现）', () => {
  it('给定译者与键渲染默认 span', () => {
    expect(renderToStaticMarkup(TransText(testT, { k: 'panel.editor.noDirty' })))
      .toBe('<span>无未保存改动</span>')
  })
})

describe('createTransText', () => {
  const T = createTransText(testT)

  it('默认用 span 承载无参译文', () => {
    expect(renderToStaticMarkup(<T k="panel.editor.noDirty" />))
      .toBe('<span>无未保存改动</span>')
  })

  it('as 切换语义元素，className 等展示属性原样落下', () => {
    expect(renderToStaticMarkup(
      <T k="panel.editor.noDirty" as="p" className="dim" dir="auto" />,
    )).toBe('<p class="dim" dir="auto">无未保存改动</p>')
  })

  it('带参键按字典占位符替换', () => {
    expect(renderToStaticMarkup(
      <T k="panel.editor.dirtyCount" params={{ count: '3' }} />,
    )).toBe('<span>3 块未保存</span>')
  })

  it('每个允许的语义元素都能承载译文', () => {
    // 标签集是按实测调用点开的（69 处唯一子节点 t() 的形状里 span 28 / div 16 /
    // p 11 / b 5 / th 5 / h4 2 / h5 1 / summary 1），所以逐个钉住——
    // 「类型里加了、渲染分支忘了」会在这里立刻炸。
    const tags = ['span', 'p', 'div', 'b', 'th', 'h4', 'h5', 'summary'] as const
    for (const as of tags) {
      expect(renderToStaticMarkup(<T k="panel.editor.noDirty" as={as} />), as)
        .toBe(`<${as}>无未保存改动</${as}>`)
    }
  })

  it('role / aria-hidden 透传到目标元素', () => {
    expect(renderToStaticMarkup(
      <T
        k="panel.editor.saveFailed"
        params={{ message: 'boom' }}
        className="save-failed"
        role="alert"
      />,
    )).toBe('<span class="save-failed" role="alert">保存失败：boom</span>')

    expect(renderToStaticMarkup(
      <T k="panel.editor.planning" aria-hidden={true} />,
    )).toBe('<span aria-hidden="true">正在计划写入…</span>')
  })

  it('预置译者后，调用点直接写 T 不再传 t', () => {
    expect(renderToStaticMarkup(<T k="panel.editor.noDirty" as="p" className="dim" />))
      .toBe('<p class="dim">无未保存改动</p>')
  })

  it('预绑定形态同样按键收窄参数', () => {
    expect(renderToStaticMarkup(
      <T k="panel.editor.saveFailed" params={{ message: 'boom' }} role="alert" />,
    )).toBe('<span role="alert">保存失败：boom</span>')
  })

  it('同一 t 复用同一绑定组件，换 t 才换绑定；换译者座位就换语言', () => {
    expect(createTransText(testT)).toBe(createTransText(testT))
    expect(createTransText(testTEn)).not.toBe(createTransText(testT))
    const TEn = createTransText(testTEn)
    expect(renderToStaticMarkup(<TEn k="panel.editor.noDirty" />))
      .toBe('<span>No unsaved changes</span>')
  })
})

describe('未注册键', () => {
  it('默认合成英文错误、只报告一次，并继续渲染键名', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const key = 'panel.editor.__missing_warn__'
    const Broken = createTransText(testT) as unknown as (props: { k: string }) => ReactNode
    try {
      expect(renderToStaticMarkup(h(Broken, { k: key }))).toBe(`<span>${key}</span>`)
      expect(renderToStaticMarkup(h(Broken, { k: key }))).toBe(`<span>${key}</span>`)
      expect(report).toHaveBeenCalledTimes(1)
      const error: unknown = report.mock.calls[0]?.[0]
      expect(isUnregisteredTranslationKeyError(error)).toBe(true)
      if (!isUnregisteredTranslationKeyError(error)) throw new Error('expected a translation error')
      expect(error.key).toBe(key)
      expect(error.message).toBe(`Translation key "${key}" is not registered in the active locale or its fallbacks`)
    } finally {
      report.mockRestore()
    }
  })

  it('strict 模式抛出可解包的自定义错误', () => {
    const key = 'panel.editor.__missing_strict__'
    const Broken = createTransText(testT, { strict: true }) as unknown as (props: { k: string }) => ReactNode
    expect(() => renderToStaticMarkup(h(Broken, { k: key }))).toThrow(UnregisteredTranslationKeyError)
    try {
      renderToStaticMarkup(h(Broken, { k: key }))
    } catch (error) {
      expect(isUnregisteredTranslationKeyError(error)).toBe(true)
      if (!isUnregisteredTranslationKeyError(error)) return
      expect(error.key).toBe(key)
    }
  })
})
