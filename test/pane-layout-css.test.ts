/**
 * 分栏布局的断点单一事实源：CSS 容器查询与 pane.tsx 的 rem 常量必须同步。
 *
 * 票 05：大块布局（双栏 ↔ 单栏）由 CSS `@container pane` 决定，JS 只负责
 * 拖拽宽度夹取。这条测试只读源码文本，不依赖构建产物，也不需要 DOM。
 */
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  KEYBOARD_STEP_PX,
  PANE_CONTENT_MIN_REM,
  PANE_LIST_DEFAULT_REM,
  PANE_LIST_MIN_REM,
  PANE_SPLITTER_REM,
} from '../src/client/ui-react/pane.tsx'
import {
  KEYBOARD_STEP_PX as CHUNK_KEYBOARD_STEP_PX,
  PANE_CONTENT_MIN_REM as CHUNK_CONTENT_MIN_REM,
  PANE_LIST_DEFAULT_REM as CHUNK_LIST_DEFAULT_REM,
  PANE_LIST_MIN_REM as CHUNK_LIST_MIN_REM,
  PANE_SPLITTER_REM as CHUNK_SPLITTER_REM,
} from '../src/client/chunks/registry/pane.tsx'

const CSS_URL = new URL('../src/client/features/styles.css', import.meta.url)
const css = readFileSync(CSS_URL, 'utf8')
const breakpoint = PANE_LIST_MIN_REM + PANE_CONTENT_MIN_REM + PANE_SPLITTER_REM

describe('分栏布局（CSS 容器查询）', () => {
  it('断点与 pane.tsx 的常量一致', () => {
    expect(css).toContain(`@container pane (max-width: ${breakpoint}rem)`)
  })

  it('窄容器单栏模式隐藏列表，而不是用浮层盖住', () => {
    const start = css.indexOf(`@container pane (max-width: ${breakpoint}rem)`)
    expect(start).toBeGreaterThanOrEqual(0)
    const narrow = css.slice(start)
    expect(narrow).toMatch(
      /\.agents-page:not\(\.editor-closed\) > \.agent-list[\s\S]*?\{[^}]*display: none/,
    )
  })

  it('不再存在 JS 侧的 editor-overlay 布局类', () => {
    expect(css).not.toContain('editor-overlay')
  })

  it('registry chunk 的私有分栏常量与主 bundle 同口径', () => {
    expect(CHUNK_LIST_MIN_REM).toBe(PANE_LIST_MIN_REM)
    expect(CHUNK_CONTENT_MIN_REM).toBe(PANE_CONTENT_MIN_REM)
    expect(CHUNK_SPLITTER_REM).toBe(PANE_SPLITTER_REM)
    expect(CHUNK_LIST_DEFAULT_REM).toBe(PANE_LIST_DEFAULT_REM)
    // 键盘步进也是两份副本的共同口径：它没有 CSS 对应量，漂移只能靠这里拦。
    expect(CHUNK_KEYBOARD_STEP_PX).toBe(KEYBOARD_STEP_PX)
  })

  it('模型关联页的窄容器单栏规则用同一断点', () => {
    expect(css).toContain(`.agent-atelier-page .models-page .models-body { grid-template-columns: minmax(0, 1fr); }`)
  })
})

/** 去掉注释后收集所有样式规则的选择器列表（at-rule 的前导不算规则）。 */
function styleSelectors(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors: string[] = []
  const stack: ('at' | 'rule')[] = []
  let buffer = ''
  for (const ch of code) {
    if (ch === '{') {
      const prelude = buffer.trim()
      buffer = ''
      if (prelude.startsWith('@')) {
        stack.push('at')
      } else {
        selectors.push(prelude)
        stack.push('rule')
      }
    } else if (ch === '}') {
      buffer = ''
      stack.pop()
    } else if (ch === ';') {
      buffer = ''
    } else {
      buffer += ch
    }
  }
  return selectors
}

describe('主 bundle 样式收口与 DOM 契约（#157）', () => {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')

  it('全部规则仍挂在 .agent-atelier-page 下', () => {
    const selectors = styleSelectors(css)
    expect(selectors.length).toBeGreaterThan(0)
    for (const rule of selectors) {
      for (const part of rule.split(',')) {
        expect(part.trim(), part).toContain('.agent-atelier-page')
      }
    }
  })

  it('三个视图根保留显式 [hidden] { display: none } 规则', () => {
    expect(code).toMatch(/\.agents-page\[hidden\]\s*\{\s*display:\s*none;\s*\}/)
    expect(code).toMatch(/\.registry-view\[hidden\]\s*\{\s*display:\s*none;\s*\}/)
    expect(code).toMatch(/\.history-view\[hidden\]\s*\{\s*display:\s*none;\s*\}/)
  })

  it('已被宿主原语替换且无保留调用点的旧控件样式已删除', () => {
    // 标签、主按钮 / 图标按钮、旧页签、编辑器路径（含 rtl 技巧）、刷新 / 关闭旧样式。
    expect(code).not.toMatch(/\.tag\b/)
    expect(code).not.toContain('.btn-primary')
    expect(code).not.toContain('.btn-icon')
    expect(code).not.toMatch(/\.panel-tab(?!s)/)
    expect(code).not.toContain('.panel-refresh')
    expect(code).not.toContain('.editor-path')
    expect(code).not.toContain('direction: rtl')
    expect(code).not.toMatch(/\.editor-close(?!d)/)
  })

  it('保留编辑器 chunk / 未替换组件仍需要的样式', () => {
    // 编辑器 chunk 块头按钮仍是自绘 DOM（无法用 React 原语）。
    expect(code).toMatch(/\.btn\s*\{/)
    expect(code).toMatch(/\.btn-sm\s*\{/)
    // chunk 的 textarea 仍挂 .input 外观。
    expect(code).toMatch(/\.input\s*\{/)
    // 原生 select 与 WorkspaceSelect 保留。
    expect(code).toMatch(/\.select\s*\{/)
    expect(code).toMatch(/\.panel-workspace\s*\{/)
  })
})
