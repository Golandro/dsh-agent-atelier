// @vitest-environment jsdom
/**
 * 票 #95 的端到端验收：同一份组件代码，换个译者座位就换语言。
 *
 * 这条路径必须穿透每一层，所以断言不落在「字典里有英文」这种弱事实上，
 * 而是**渲染整块界面**再读回来：
 *
 *   契约层泛型形状 → 字典两份 → 三参注册 → inject 拿 locale → 座位注入 t
 *   → 组件消费 t → 测试注入 testT
 *
 * 「不刷新页面」在静态渲染测试里的等价物是：同一个组件实例、同一份 props，
 * 只换 `t` 的引用就整块换语言——宿主渲染器正是靠 revision 换 `t` 引用来
 * 触发重渲染（#90 探针四）。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AgentControlIcon } from '../src/client/ui-react/agent-control-icon.tsx'
import { PanelHeader } from '../src/client/ui-react/panel-header.tsx'
import { AgentsWorkspace } from '../src/client/features/page.tsx'
import { DocStatus, EditorToolbar, PlanPreview } from '../src/client/features/editor-parts.tsx'
import { STALE_SCOPE_NOTICE, bootstrapScopeChoice } from '../src/client/ui-core/scope-bootstrap.ts'
import { USER_CHOICE } from '../src/client/ui-core/workspace-scope.ts'
import { testT, testTEn, withTranslator } from './support/i18n.ts'
import { UNAVAILABLE_WORKSPACES, workspacesHook } from './support/scope-hooks.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { builtinViews, testViews } from './support/views.tsx'

import type { AgentDefinition, AliasDefinition, ModelDefinition } from '../src/contract/index.ts'
import type { SaveState } from '../src/client/features/editor-parts.tsx'
import type { ControlClient, ControlSnapshot } from '../src/control/index.ts'
import type { WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'

const AGENT: AgentDefinition = {
  agentName: 'fast-agent',
  name: 'Fast Agent',
  description: '',
  body: '',
  digests: TEST_DIGESTS,
  source: 'user-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  path: '/home/u/.dsh/agents/fast-agent/fast-agent.agent.md',
}

const MODEL: ModelDefinition = {
  modelName: 'fast',
  provider: 'acme',
  model: 'chat',
  available: true,
  source: 'user-dsh',
  path: '/home/u/.dsh/agents/registry.yaml',
}

const ALIAS: AliasDefinition = {
  alias: 'fast-alias',
  targets: ['fast'],
  source: 'user-dsh',
  path: '/home/u/.dsh/agents/registry.yaml',
}

const SNAPSHOT: ControlSnapshot = {
  agents: [AGENT],
  models: [MODEL],
  aliases: [ALIAS],
  registryLayers: [],
  agentDiagnostics: [],
  aliasDiagnostics: [],
  findings: [],
  assemblies: {},
  scope: { cwd: null, projectRoot: null },
}

const STATE = { cwd: null, scope: { cwd: null, projectRoot: null } }

const unused = async (): Promise<never> => { throw new Error('static render must not call the control client') }

const CLIENT: ControlClient = {
  snapshot: async () => SNAPSHOT,
  compose: unused,
  chainReport: unused,
  plan: unused,
  commit: unused,
  applyRegistryEdit: unused,
  invalidate: async () => {},
}

function renderWorkspace(t: typeof testT): string {
  return withTranslator(t, () => renderToStaticMarkup(h(AgentsWorkspace, {
    client: CLIENT,
    initialState: STATE,
    initialChoice: USER_CHOICE,
    useWorkspaces: UNAVAILABLE_WORKSPACES,
    views: testViews(t),
    renderViews: (owner) => builtinViews(owner.activeViewId),
  })))
}

/** 有没有中日韩文字（守卫判据的「有词」那一半）。 */
function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text)
}

/** 取两个标记之间的片段（含起点标记之后、终点标记之前）。 */
function sliceBetween(text: string, from: string, to: string): string {
  const start = text.indexOf(from)
  expect(start, from + ' 应出现').toBeGreaterThan(-1)
  const end = text.indexOf(to, start)
  expect(end, to + ' 应出现在 ' + from + ' 之后').toBeGreaterThan(start)
  return text.slice(start, end)
}

function renderHeader(t: typeof testT): string {
  return withTranslator(t, () => renderToStaticMarkup(h(PanelHeader, {
    views: testViews(t),
    activeViewId: 'agents',
    onViewChange: () => {},
    reload: { status: 'idle' },
    onRefresh: () => {},
    scope: { choice: USER_CHOICE, choices: [USER_CHOICE], status: 'ready' },
    onSelectWorkspace: () => {},
  })))
}

describe('面板标题与侧栏标签随座位换语言', () => {
  it('中文座位：标题、四个页签名与占位块都是中文', () => {
    const html = renderWorkspace(testT)
    expect(html).toContain('智能体工坊')
    for (const label of ['智能体', '模型关联', '系统提示词', '操作历史']) expect(html).toContain(label)
    expect(html).toContain('从左侧选择一个智能体开始编辑。')
    expect(html).toContain('草稿按 agent 保留；关闭编辑器不会丢弃未保存改动。')
  })

  it('英文座位：同一个组件、同一份 props，本票覆盖的面整块换英文', () => {
    const html = renderWorkspace(testTEn)
    expect(html).toContain('Agent Atelier')
    for (const label of ['Agents', 'Model links', 'System prompts', 'History']) expect(html).toContain(label)
    expect(html).toContain('Select an agent on the left to start editing.')
    expect(html).toContain('Drafts are kept per agent')
    expect(html).toContain('Advisor panel')
  })

  it('本票覆盖的两个面切过去后没有中文残留（半中半英就是没落干净）', () => {
    // 范围严格限定在本票的键化面：题头行 + 页签行 + 刷新按钮，以及占位块。
    // 工作空间选择器、registry chunk 的加载态、操作历史属于后续批次，现在仍是
    // 中文；这里不假装它们已经键化，所以只切出本票这两块来断言。
    const header = renderHeader(testTEn)
    const title = sliceBetween(header, 'panel-header-top', 'panel-workspace-anchor')
    const tabs = sliceBetween(header, 'panel-header-tabs-row', '</header>')
    expect(title).toContain('Agent Atelier')
    expect(hasCjk(title)).toBe(false)
    expect(hasCjk(tabs)).toBe(false)

    const html = renderWorkspace(testTEn)
    const placeholder = sliceBetween(html, 'pane-placeholder', '</div>')
    expect(placeholder).toContain('Select an agent')
    expect(hasCjk(placeholder)).toBe(false)
  })

  it('切回中文复原：座位换回 testT，英文文案整块退场', () => {
    const back = renderWorkspace(testT)
    expect(back).toContain('智能体工坊')
    expect(back).not.toContain('Agent Atelier')
    expect(back).not.toContain('Model links')
  })

  it('头部的 aria 标签也走字典（不是只翻可见文字）', () => {
    expect(renderHeader(testT)).toContain('aria-label="智能体工坊视图"')
    expect(renderHeader(testTEn)).toContain('aria-label="Agent Atelier views"')
    expect(renderHeader(testTEn)).toContain('aria-label="Refresh registry"')
    expect(renderHeader(testTEn)).toContain('title="Refresh registry (invalidate)"')
  })

  it('失败态把 message 作为参数透传，模板来自字典', () => {
    const html = withTranslator(testTEn, () => renderToStaticMarkup(h(PanelHeader, {
      views: testViews(testTEn),
      activeViewId: 'agents',
      onViewChange: () => {},
      reload: { status: 'failed', message: 'boom' },
      onRefresh: () => {},
      scope: { choice: USER_CHOICE, choices: [USER_CHOICE], status: 'ready' },
      onSelectWorkspace: () => {},
    })))
    expect(html).toContain('Refresh failed: boom')
  })

  it('渲染输出不含未替换的占位符（兜底断言）', () => {
    // 收紧的正则：朴素版会把 advisor.tsx 里合法渲染的 {{provider}} 误报。
    for (const t of [testT, testTEn]) {
      expect(renderWorkspace(t)).not.toMatch(/(?<!\{)\{\w+\}(?!\})/)
    }
  })
})

describe('侧栏图标不受语言影响', () => {
  it('图标只吃尺寸与选中态（没有可翻译文案）', () => {
    const html = renderToStaticMarkup(h(AgentControlIcon, { size: 18, active: false }))
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toMatch(/[\u4e00-\u9fff]/)
  })
})

describe('主壳批次二：整页英文（#102）', () => {
  /** 整页英文渲染里，本批覆盖的面一条中文都不许剩。 */
  const BATCH_TWO_SLICE_IDS = ['panel-view-agents', 'panel-view-history']

  it('历史视图整块换英文（标题 / 计数 / 空态）', () => {
    const html = withTranslator(testTEn, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT, initialState: STATE, initialChoice: USER_CHOICE,
      useWorkspaces: UNAVAILABLE_WORKSPACES,
      views: testViews(testTEn),
      renderViews: (owner) => builtinViews(owner.activeViewId),
      initialTab: 'history',
    })))
    const history = sliceBetween(html, 'id="panel-view-history"', '</section>')
    expect(history).toContain('History')
    expect(history).toContain('0 written · 0 files')
    expect(history).toContain('(no operations yet)')
    expect(hasCjk(history)).toBe(false)
  })

  it('历史视图中文侧逐字不变', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT, initialState: STATE, initialChoice: USER_CHOICE,
      useWorkspaces: UNAVAILABLE_WORKSPACES,
      views: testViews(testT),
      renderViews: (owner) => builtinViews(owner.activeViewId),
      initialTab: 'history',
    })))
    expect(html).toContain('操作历史')
    expect(html).toContain('0 笔 · 0 文件')
    expect(html).toContain('（尚无操作）')
  })

  it('列表 chunk 的加载态走座位（#101 交接的三条）', () => {
    // 列表 chunk 是懒加载的：静态渲染停在这里，正好验证这三条。
    expect(renderWorkspace(testT)).toContain('列表加载中…')
    const en = renderWorkspace(testTEn)
    expect(en).toContain('Loading list…')
    expect(en).not.toContain('列表加载中…')
  })

  it('占位块与顾问开关随座位换语言（本批接管的部分）', () => {
    const en = renderWorkspace(testTEn)
    expect(en).toContain('Advisor panel')
    expect(en).toContain('Select an agent on the left to start editing.')
    expect(hasCjk(sliceBetween(en, 'pane-placeholder', '</div>'))).toBe(false)
  })

  it('整页英文：本批覆盖的两个视图切片没有中文残留', () => {
    const html = renderWorkspace(testTEn)
    for (const id of BATCH_TWO_SLICE_IDS) {
      expect(html, id).toContain(id)
    }
    // 历史切片必须干净；智能体切片的列表 chunk 是懒加载（上面单独验）。
    const history = sliceBetween(html, 'id="panel-view-history"', '</section>')
    expect(hasCjk(history)).toBe(false)
  })
})

describe('编辑器外壳三块接缝（#102）', () => {
  const noop = (): void => {}

  function toolbar(save: SaveState, dirtyCount: number, t: typeof testT): string {
    return withTranslator(t, () => renderToStaticMarkup(h(EditorToolbar, { dirtyCount, save, busy: false, onRevertAll: noop, onSaveAll: noop })))
  }

  it('工具条：脏计数 / 状态词 / 两个动作都随座位换语言', () => {
    const clean = toolbar({ status: 'idle' }, 0, testT)
    expect(clean).toContain('无未保存改动')
    expect(clean).toContain('全部回退')
    expect(clean).toContain('保存全部')
    expect(toolbar({ status: 'idle' }, 0, testTEn)).toContain('No unsaved changes')

    const dirty = toolbar({ status: 'idle' }, 3, testT)
    expect(dirty).toContain('3 块未保存')
    expect(dirty).toContain('3 块')
    const dirtyEn = toolbar({ status: 'idle' }, 3, testTEn)
    expect(dirtyEn).toContain('3 blocks unsaved')
    expect(dirtyEn).toContain('Revert all')
    expect(dirtyEn).toContain('Save all')
    expect(dirtyEn).not.toContain('全部回退')
  })

  it('工具条：三种进行中 / 失败状态各自成键', () => {
    const plan = { entries: [], rejections: [] }
    expect(toolbar({ status: 'planning' }, 0, testTEn)).toContain('Planning the write…')
    expect(toolbar({ status: 'committing', plan, edits: [] }, 0, testTEn)).toContain('Writing…')
    expect(toolbar({ status: 'failed', message: 'boom' }, 0, testTEn)).toContain('Save failed: boom')
    expect(toolbar({ status: 'failed', message: 'boom' }, 0, testT)).toContain('保存失败：boom')
  })

  it('计划预览：待写入与拒绝两档都走字典', () => {
    const entries = [{ agentName: 'alpha', file: '/tmp/a.agent.md', content: 'x', blockIds: ['prose' as const], baseText: 'x' }]
    const planned = { status: 'planned' as const, plan: { entries, rejections: [] }, edits: [] }
    expect(withTranslator(testT, () => renderToStaticMarkup(h(PlanPreview, { save: planned, onCancel: noop, onConfirm: noop }))))
      .toContain('确认写入（1 文件）')
    const en = withTranslator(testTEn, () => renderToStaticMarkup(h(PlanPreview, { save: planned, onCancel: noop, onConfirm: noop })))
    expect(en).toContain('Confirm write (1 files)')
    expect(en).toContain('Cancel')

    const empty = { status: 'planned' as const, plan: { entries: [], rejections: [] }, edits: [] }
    expect(withTranslator(testTEn, () => renderToStaticMarkup(h(PlanPreview, { save: empty, onCancel: noop, onConfirm: noop }))))
      .toContain('(nothing to write)')

    const rejected = {
      status: 'planned' as const,
      plan: { entries: [], rejections: [{ code: 'STALE_BASE' as const, editIndex: 2, message: 'disk moved' }] },
      edits: [],
    } as unknown as SaveState
    const zh = withTranslator(testT, () => renderToStaticMarkup(h(PlanPreview, { save: rejected, onCancel: noop, onConfirm: noop })))
    expect(zh).toContain('计划拒绝了以下编辑，未写入：')
    expect(zh).toContain('编辑 #2')
    const rejectedEn = withTranslator(testTEn, () => renderToStaticMarkup(h(PlanPreview, { save: rejected, onCancel: noop, onConfirm: noop })))
    expect(rejectedEn).toContain('The plan rejected these edits; nothing was written:')
    expect(rejectedEn).toContain('Edit #2')
  })

  it('文档状态区：加载中 / 失败带 message / 就绪不渲染', () => {
    expect(withTranslator(testT, () => renderToStaticMarkup(h(DocStatus, { state: 'loading', error: '', onRetry: noop }))))
      .toContain('正在加载文档…')
    expect(withTranslator(testTEn, () => renderToStaticMarkup(h(DocStatus, { state: 'loading', error: '', onRetry: noop }))))
      .toContain('Loading the document…')
    const failed = withTranslator(testTEn, () => renderToStaticMarkup(h(DocStatus, { state: 'error', error: 'ENOENT', onRetry: noop })))
    expect(failed).toContain('Document failed to load: ENOENT')
    expect(failed).toContain('Retry')
    expect(withTranslator(testT, () => renderToStaticMarkup(h(DocStatus, { state: 'ready', error: '', onRetry: noop })))).toBe('')
  })
})

describe('端到端：英文座位下整块面板零中文（票 #108）', () => {
  /**
   * captain 的 #108 验收补充：**整块面板**英文座位渲染，`/\u4e00-\u9fff/` 零匹配。
   * 只断言这四条不够——scope-bootstrap 那条走的是不同分支（staleRemembered），
   * 空快照渲染碰不到它，所以这里额外用 initialNotice 把那条也带进来。
   */
  const STALE = {
    severity: 'info' as const,
    text: '上次的工作空间已不存在，已重新选择',
    textKey: 'scopeNotice.staleRemembered' as const,
  }
  const LIST_UNAVAILABLE = {
    severity: 'warn' as const,
    text: '工作区列表不可用',
    textKey: 'scopeNotice.listUnavailable' as const,
  }

  const TABS = ['agents', 'models', 'prompts', 'history'] as const

  function renderTab(tab: typeof TABS[number], t: typeof testT, initialNotice?: unknown): string {
    return withTranslator(t, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT,
      initialState: STATE,
      initialChoice: USER_CHOICE,
      useWorkspaces: UNAVAILABLE_WORKSPACES,
      views: testViews(t),
      renderViews: (owner) => builtinViews(owner.activeViewId),
      initialTab: tab,
      initialNotice: initialNotice as never,
    })))
  }

  it('四个页签、两种提示下都零中文（空快照 + 列表不可用 + 记住的工作区失效）', () => {
    const cases: { name: string; notice?: unknown }[] = [
      { name: '无提示' },
      { name: '列表不可用', notice: LIST_UNAVAILABLE },
      { name: '记住的工作区失效', notice: STALE },
    ]
    for (const tab of TABS) {
      for (const item of cases) {
        const html = renderTab(tab, testTEn, item.notice)
        const cjk = html.match(/[\u4e00-\u9fff]+/g) ?? []
        expect(cjk, `${tab} / ${item.name} 仍有中文：${JSON.stringify(cjk)}`).toEqual([])
      }
    }
  })

  it('同一组用例在中文座位下保留原文（证明上面的零中文不是「什么都没渲染」）', () => {
    for (const tab of TABS) {
      expect(renderTab(tab, testT, LIST_UNAVAILABLE), tab).toContain('工作区列表不可用')
    }
  })

  /**
   * `STALE_SCOPE_NOTICE` 由**首帧推导**产生（`bootstrapScopeChoice`），只在「记住的
   * 工作区已不存在」时出现；而 `scopeNoticeOf(...) ?? bootNotice` 意味着列表一不可用
   * 它就被盖掉。所以这条要走「列表就绪 + 记住的行已消失」的 scope 才到得了。
   */
  const STALE_STORE = new Map<string, string>([['dsh-agent-atelier/workspace-scope/v1', 'ws-deleted']])
  const STALE_STORAGE = {
    getItem: (key: string) => STALE_STORE.get(key) ?? null,
    setItem: (key: string, value: string) => { STALE_STORE.set(key, value) },
  }
  const STALE_WORKSPACES: WorkspaceListLike = {
    items: [{
      workspaceId: 'ws-alive',
      title: 'Alive',
      path: '/work/alive',
      sessionIds: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }],
    phase: 'ready',
  }

  it('记住的工作区已消失：首帧推导出的提示也走座位（英文座位读到英文）', () => {
    // AgentsWorkspace 只吃 initialNotice，不自己重推：这里直接喂 bootstrap 的结果，
    // 与 agent-control-page 的真实接线一致（它在壳里推导一次再传下来）。
    const boot = bootstrapScopeChoice({ workspaces: STALE_WORKSPACES, sessions: undefined, storage: STALE_STORAGE })
    expect(boot.staleRemembered).toBe('ws-deleted')
    expect(boot.choice.kind).toBe('workspace')

    // 快照必须**属于所选范围**，否则 `scopeNoticeOf` 会先给出「已回退」把 bootNotice
    // 盖掉（那是真实行为，不是测试瑕疵）。所以这里让快照的 projectRoot 与选择一致。
    const settled = { cwd: '/work/alive', scope: { cwd: '/work/alive', projectRoot: '/work/alive' } }
    const renderWith = (t: typeof testT): string => withTranslator(t, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT,
      initialState: settled,
      initialChoice: boot.choice,
      initialNotice: STALE_SCOPE_NOTICE,
      useWorkspaces: workspacesHook(STALE_WORKSPACES),
      views: testViews(t),
      renderViews: (owner) => builtinViews(owner.activeViewId),
      storage: STALE_STORAGE,
    })))

    const en = renderWith(testTEn)
    expect(en).toContain('The remembered workspace no longer exists')
    expect(en).not.toContain('上次的工作空间已不存在')
    // 中文座位保留原文（证明上面不是「什么都没渲染」）。
    expect(renderWith(testT)).toContain('上次的工作空间已不存在，已重新选择')
  })
})
