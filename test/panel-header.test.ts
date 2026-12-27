// @vitest-environment jsdom
/**
 * 面板头部 / 选择器 / 操作历史 / 页签条的行为锚点（票 05；票 37；票 60；票 #155）。
 *
 * 组件级 seam：静态标记用 react-dom/server 断言，不经宿主 renderer；页签条的键盘
 * 行为用 jsdom + real SegmentedTabs 断言（←/→/Home/End 自动激活并带入焦点）。
 */
import { useState } from 'react'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { OperationHistory } from '../src/client/features/operation-history.tsx'
import { PanelHeader } from '../src/client/ui-react/panel-header.tsx'
import { panelViewId } from '../src/client/ui-core/panel-types.ts'
import { USER_CHOICE } from '../src/client/ui-core/workspace-scope.ts'
import { WORKSPACE_LIST_ID, WorkspaceListbox, workspaceChoiceLabel, workspaceOptionId, workspaceSelectKey } from '../src/client/ui-react/workspace-select.tsx'
import { testT, testTEn, withTranslator } from './support/i18n.ts'
import { testViews } from './support/views.tsx'

import type { WritePlan } from '../src/control/index.ts'
import type { AtelierView } from '../src/dsh/client/slot-contracts.ts'
import type { HistoryEntry } from '../src/client/features/operation-history.tsx'
import type { PanelHeaderScope } from '../src/client/ui-react/panel-header.tsx'
import type { WorkspaceChoice } from '../src/client/ui-core/workspace-scope.ts'

const noop = (): void => {}

const ALPHA: WorkspaceChoice = { kind: 'workspace', workspaceId: 'ws-alpha', title: 'Alpha 工作区', path: '/work/alpha' }

function defaultScope(overrides: Partial<PanelHeaderScope> = {}): PanelHeaderScope {
  return { choice: USER_CHOICE, choices: [USER_CHOICE], status: 'ready', ...overrides }
}

function renderHeader(
  activeViewId: string,
  scope: PanelHeaderScope = defaultScope(),
  t: typeof testT = testT,
  views: readonly AtelierView[] = testViews(t),
): string {
  return withTranslator(t, () => renderToStaticMarkup(h(PanelHeader, {
    views,
    activeViewId,
    onViewChange: noop,
    reload: { status: 'idle' },
    onRefresh: noop,
    scope,
    onSelectWorkspace: noop,
  })))
}

afterEach(cleanup)

describe('插件面板头部', () => {
  it('题头行右侧是工作空间选择器，主要页签在第二行', () => {
    const html = renderHeader('agents')
    expect(html).toContain('panel-header-top')
    expect(html).toContain('panel-header-tabs-row')
    expect(html).toContain('panel-workspace')
    expect(html).toContain('用户全局')
    expect(html.indexOf('panel-header-top')).toBeLessThan(html.indexOf('panel-header-tabs-row'))
    expect(html.indexOf('panel-header-tabs-row')).toBeLessThan(html.indexOf('panel-tabs'))
  })

  it('刷新按钮换成宿主 Button + 宿主 icon：保留可访问名 / title / 禁用与点击行为', () => {
    let refreshed = 0
    withTranslator(testT, () => {
      const view = render(h(PanelHeader, {
        views: testViews(testT),
        activeViewId: 'agents',
        onViewChange: noop,
        reload: { status: 'idle' },
        onRefresh: () => { refreshed += 1 },
        scope: defaultScope(),
        onSelectWorkspace: noop,
      }))
      const button = view.getByRole('button', { name: '刷新目录' })
      expect(button.getAttribute('title')).toBe('刷新目录（invalidate）')
      expect(button.querySelector('svg[data-icon="dsw-icon-refresh-outline-regular"]')).not.toBeNull()
      expect(button.textContent).not.toContain('↻')
      fireEvent.click(button)
      expect(refreshed).toBe(1)
    })
    cleanup()
    withTranslator(testT, () => {
      const view = render(h(PanelHeader, {
        views: testViews(testT),
        activeViewId: 'agents',
        onViewChange: noop,
        reload: { status: 'reloading' },
        onRefresh: noop,
        scope: defaultScope(),
        onSelectWorkspace: noop,
      }))
      expect((view.getByRole('button', { name: '刷新目录' }) as HTMLButtonElement).disabled).toBe(true)
    })
  })

  it('工作空间选择器的 caret 换成宿主 icon（不再显示字符 ▾）', () => {
    const html = renderHeader('agents')
    expect(html).toContain('data-icon="dsw-icon-chevron-down-outline-regular"')
    expect(html).not.toContain('▾')
  })

  it('选择器是 listbox combobox 形态：闭合时不指向不存在的弹层', () => {
    const html = renderHeader('agents', defaultScope({ choice: ALPHA, choices: [USER_CHOICE, ALPHA] }))
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-haspopup="listbox"')
    expect(html).toContain('aria-expanded="false"')
    // 弹层只在展开时挂载：闭合态的 aria-controls 会指向不存在的 id（悬空引用）。
    expect(html).not.toContain(`aria-controls="${WORKSPACE_LIST_ID}"`)
    expect(html).not.toContain('aria-activedescendant')
    expect(html).toContain('Alpha 工作区')
  })

  it('列表不可用时触发件带警示态，并把原因写进状态区', () => {
    const html = renderHeader('agents', defaultScope({
      status: 'unavailable',
      notice: { severity: 'warn', text: '工作区列表不可用' },
    }))
    expect(html).toContain('panel-workspace warn')
    expect(html).toContain('工作区列表不可用')
  })

  it('页签来源是 entries 元数据：顺序为 智能体 → 模型关联 → 系统提示词 → 操作历史，配置占位已退场', () => {
    const html = renderHeader('agents')
    expect(html).toContain('role="tablist"')
    expect(html).toContain('智能体')
    expect(html).toContain('模型关联')
    expect(html).toContain('系统提示词')
    expect(html).toContain('操作历史')
    expect(html).not.toContain('配置')
    expect(html.indexOf('panel-tab-agents')).toBeLessThan(html.indexOf('panel-tab-models'))
    expect(html.indexOf('panel-tab-models')).toBeLessThan(html.indexOf('panel-tab-prompts'))
    expect(html.indexOf('panel-tab-prompts')).toBeLessThan(html.indexOf('panel-tab-history'))
    expect(html).toContain('aria-label="刷新目录"')
  })

  it('当前页签由 aria-selected 标记', () => {
    expect(renderHeader('agents')).toMatch(/aria-selected="true"[^>]*>智能体<\/button>/)
    expect(renderHeader('models')).toMatch(/aria-selected="true"[^>]*>模型关联<\/button>/)
    expect(renderHeader('prompts')).toMatch(/aria-selected="true"[^>]*>系统提示词<\/button>/)
    expect(renderHeader('history')).toMatch(/aria-selected="true"[^>]*>操作历史<\/button>/)
  })

  it('aria-controls 指向四个视图共用的稳定 id', () => {
    const html = renderHeader('agents')
    expect(html).toContain('aria-controls="panel-view-agents"')
    expect(html).toContain('aria-controls="panel-view-models"')
    expect(html).toContain('aria-controls="panel-view-prompts"')
    expect(html).toContain('aria-controls="panel-view-history"')
    expect(panelViewId('models')).toBe('panel-view-models')
    expect(panelViewId('prompts')).toBe('panel-view-prompts')
    expect(panelViewId('third-party-view')).toBe('panel-view-third-party-view')
  })

  it('roving tabindex：只有当前页签可 Tab 进入', () => {
    const html = renderHeader('models')
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect((html.match(/tabindex="-1"/g) ?? []).length).toBe(3)
    expect(html).toMatch(/id="panel-tab-models"[^>]*tabindex="0"/)
  })

  it('第三方条目按元数据进入页签（未知 id 不崩）', () => {
    const views: readonly AtelierView[] = [
      ...testViews(testT),
      { id: 'third-party-view', label: 'Probe view' },
    ]
    const html = renderHeader('third-party-view', defaultScope(), testT, views)
    expect(html).toContain('id="panel-tab-third-party-view"')
    expect(html).toContain('aria-controls="panel-view-third-party-view"')
    expect(html).toMatch(/aria-selected="true"[^>]*>Probe view<\/button>/)
  })
})

describe('页签条键盘契约（SegmentedTabs 真实 tablist）', () => {
  function StatefulHeader(props: { readonly views: readonly AtelierView[] }): ReturnType<typeof PanelHeader> {
    const [activeViewId, setActiveViewId] = useState('agents')
    return h(PanelHeader, {
      views: props.views,
      activeViewId,
      onViewChange: setActiveViewId,
      reload: { status: 'idle' },
      onRefresh: noop,
      scope: defaultScope(),
      onSelectWorkspace: noop,
    })
  }

  it('←/→ 循环、Home/End 首尾：自动激活并把焦点带到新页签', () => {
    withTranslator(testT, () => {
      const view = render(h(StatefulHeader, { views: testViews(testT) }))
      const agentsTab = view.getByRole('tab', { name: '智能体' })
      const modelsTab = view.getByRole('tab', { name: '模型关联' })
      const historyTab = view.getByRole('tab', { name: '操作历史' })
      expect(agentsTab.getAttribute('aria-selected')).toBe('true')

      fireEvent.keyDown(agentsTab, { key: 'ArrowRight' })
      expect(modelsTab.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(modelsTab)

      fireEvent.keyDown(modelsTab, { key: 'ArrowLeft' })
      expect(agentsTab.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(agentsTab)

      fireEvent.keyDown(agentsTab, { key: 'End' })
      expect(historyTab.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(historyTab)

      fireEvent.keyDown(historyTab, { key: 'ArrowRight' })
      expect(agentsTab.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(agentsTab)

      fireEvent.keyDown(agentsTab, { key: 'Home' })
      expect(agentsTab.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(agentsTab)
    })
  })

  it('点击页签切换当前视图；不认领的键不改变选择', () => {
    withTranslator(testT, () => {
      const view = render(h(StatefulHeader, { views: testViews(testT) }))
      const agentsTab = view.getByRole('tab', { name: '智能体' })
      const promptsTab = view.getByRole('tab', { name: '系统提示词' })
      fireEvent.click(promptsTab)
      expect(promptsTab.getAttribute('aria-selected')).toBe('true')
      expect(agentsTab.getAttribute('aria-selected')).toBe('false')
      fireEvent.keyDown(promptsTab, { key: 'ArrowDown' })
      expect(promptsTab.getAttribute('aria-selected')).toBe('true')
      expect(agentsTab.getAttribute('aria-selected')).toBe('false')
    })
  })
})

describe('工作空间选择器选项', () => {
  it('选项列表带 role=option、勾选态与路径副行', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(WorkspaceListbox, {
      choices: [USER_CHOICE, ALPHA],
      selectedKey: ALPHA.workspaceId,
      activeIndex: 1,
      listId: WORKSPACE_LIST_ID,
      onSelect: noop,
      onHover: noop,
    })))
    expect(html).toContain('role="listbox"')
    expect(html).toContain(`id="${WORKSPACE_LIST_ID}"`)
    expect(html).toContain(`id="${workspaceOptionId(0)}"`)
    expect(html).toContain('role="option"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('/work/alpha')
    expect(html).toContain('只扫用户级与随包根')
    expect(html).toContain('data-icon="dsw-icon-check-outline-regular"')
    expect(html).not.toContain('✓')
  })

  it('标题为空时回退到路径末段（座位是第一个参数）', () => {
    expect(workspaceChoiceLabel(testT, { ...ALPHA, title: '  ' })).toBe('alpha')
    expect(workspaceChoiceLabel(testT, USER_CHOICE)).toBe('用户全局')
  })

  it('键盘契约：关闭时打开、打开时循环 / 首尾 / 选择 / 关闭回焦', () => {
    const closed = workspaceSelectKey({ open: false, active: 0, count: 3 }, 'ArrowDown')
    expect(closed).toMatchObject({ handled: true, open: true, active: 0 })
    expect(workspaceSelectKey({ open: false, active: 0, count: 3 }, 'ArrowUp')).toMatchObject({ open: true, active: 2 })
    expect(workspaceSelectKey({ open: false, active: 0, count: 3 }, 'a').handled).toBe(false)

    expect(workspaceSelectKey({ open: true, active: 2, count: 3 }, 'ArrowDown')).toMatchObject({ active: 0 })
    expect(workspaceSelectKey({ open: true, active: 0, count: 3 }, 'ArrowUp')).toMatchObject({ active: 2 })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Home')).toMatchObject({ active: 0 })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'End')).toMatchObject({ active: 2 })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Enter')).toMatchObject({ select: true })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, ' ')).toMatchObject({ select: true })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Escape')).toMatchObject({ open: false, refocus: true })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Tab')).toMatchObject({ open: false, refocus: false })
    // 空列表也要能开、能关（选择器会兜底成「用户全局」一项）。
    expect(workspaceSelectKey({ open: false, active: 0, count: 0 }, 'Enter')).toMatchObject({ open: true, active: 0 })
  })

  it('Tab 只关弹层，不吃浏览器的默认焦点移动', () => {
    // 注释承诺「Tab 关闭并让焦点自然离开」：关弹层但必须放行默认行为，
    // 否则焦点停在触发件上，用户得按两次 Tab。
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Tab'))
      .toMatchObject({ handled: true, preventDefault: false, open: false })
  })

  it('其余被认领的键仍然吃掉默认行为', () => {
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'ArrowDown')).toMatchObject({ preventDefault: true })
    expect(workspaceSelectKey({ open: true, active: 1, count: 3 }, 'Escape')).toMatchObject({ preventDefault: true })
    expect(workspaceSelectKey({ open: false, active: 0, count: 3 }, 'Enter')).toMatchObject({ preventDefault: true })
    expect(workspaceSelectKey({ open: false, active: 0, count: 3 }, 'a')).toMatchObject({ handled: false, preventDefault: false })
  })
})

describe('操作历史视图', () => {
  it('空状态说明还没有操作', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(OperationHistory, { plan: null, reports: [] })))
    expect(html).toContain('操作历史')
    expect(html).toContain('（尚无操作）')
  })

  it('逐条呈现真实 commit 报告与产生它的工作空间', () => {
    const reports: HistoryEntry[] = [{ report: { results: [{ ok: true, file: '/tmp/default.agent.md' }], digests: [] }, workspace: 'Alpha 工作区' }]
    const html = withTranslator(testT, () => renderToStaticMarkup(h(OperationHistory, { plan: null, reports })))
    expect(html).toContain('已写入')
    expect(html).toContain('/tmp/default.agent.md')
    expect(html).toContain('Alpha 工作区')
  })

  it('待写入计划与提交报告同屏呈现', () => {
    const plan: WritePlan = {
      entries: [{ agentName: 'alpha', file: '/tmp/default.agent.md', content: 'x', blockIds: ['prose'], baseText: 'x' }],
      rejections: [],
    }
    const html = withTranslator(testT, () => renderToStaticMarkup(h(OperationHistory, { plan, reports: [] })))
    expect(html).toContain('待写入预览')
    expect(html).toContain('/tmp/default.agent.md')
  })
})

describe('状态提示在渲染点翻（票 #108）', () => {
  /**
   * 这四条的形状与 #98 的 DiagnosticWire 同构：数据层只带 textKey + params，
   * 翻译发生在渲染点。所以「守卫绿」证明不了任何事——必须真的在英文座位下渲染。
   */
  const NOTICES = [
    { severity: 'warn' as const, text: '工作区列表不可用', textKey: 'scopeNotice.listUnavailable' as const },
    { severity: 'warn' as const, text: '该工作空间不可用，已回退到用户全局', textKey: 'scopeNotice.fellBackToUser' as const },
    { severity: 'info' as const, text: '项目根：/work', textKey: 'scopeNotice.projectRoot.path' as const, params: { path: '/work' } },
    { severity: 'info' as const, text: '上次的工作空间已不存在，已重新选择', textKey: 'scopeNotice.staleRemembered' as const },
  ]

  const EN: Record<string, string> = {
    'scopeNotice.listUnavailable': 'Workspace list unavailable',
    'scopeNotice.fellBackToUser': 'That workspace is unavailable; fell back to user-global',
    'scopeNotice.projectRoot.path': 'Project root: /work',
    'scopeNotice.staleRemembered': 'The remembered workspace no longer exists; the scope was re-selected',
  }

  it('中文座位：四条逐字不变（title 与文本节点同源）', () => {
    for (const notice of NOTICES) {
      const html = renderHeader('agents', defaultScope({ notice }))
      expect(html, notice.textKey).toContain(notice.text)
      // title 与文本节点必须说同一句话，所以各出现一次以上。
      expect(html.split(notice.text).length - 1, notice.textKey).toBeGreaterThanOrEqual(2)
    }
  })

  it('英文座位：四条全部变英文（这条是验收主体）', () => {
    for (const notice of NOTICES) {
      const html = renderHeader('agents', defaultScope({ notice }), testTEn)
      expect(html, notice.textKey).toContain(EN[notice.textKey] as string)
      // 中文原文整块退场（title 与文本节点都不许残留）。
      expect(html, notice.textKey).not.toContain(notice.text)
    }
  })

  it('参数原样透传：路径进 params，不进键', () => {
    const html = renderHeader('agents', defaultScope({ notice: NOTICES[2] }), testTEn)
    expect(html).toContain('Project root: /work')
    expect(html).not.toContain('{path}')
  })

  it('textKey 缺席时退回原文（中间态与第三方构造的 notice）', () => {
    const legacy = { severity: 'warn' as const, text: '旧格式提示' }
    expect(renderHeader('agents', defaultScope({ notice: legacy }))).toContain('旧格式提示')
    // 没有键就没有翻译——英文座位下它仍是原文，这是 ADR-0010 的兜底语义。
    expect(renderHeader('agents', defaultScope({ notice: legacy }), testTEn)).toContain('旧格式提示')
  })

  it('键不在闭集里也退回原文，绝不把键名漏上屏', () => {
    const bogus = { severity: 'warn' as const, text: '兜底', textKey: 'scopeNotice.notAKey' as never }
    const html = renderHeader('agents', defaultScope({ notice: bogus }), testTEn)
    expect(html).toContain('兜底')
    expect(html).not.toContain('scopeNotice.notAKey')
  })
})
