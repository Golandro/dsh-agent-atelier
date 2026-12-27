// @vitest-environment jsdom
/**
 * #157：主 bundle 控件换成宿主 `ui-primitives` 的 DOM 契约与交互锚点。
 *
 * 断言外部可观察行为：可访问角色 / 名称 / 状态、宿主原语 DOM 标记（data-tone /
 * data-icon / data-path-label）与交互回调，不锁内部类名或组件实现。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { AdvisorPanel } from '../src/client/features/advisor.tsx'
import { OperationHistory } from '../src/client/features/operation-history.tsx'
import { AgentsView } from '../src/client/features/views.tsx'
import { DocStatus, EditorToolbar, PlanPreview } from '../src/client/features/editor-parts.tsx'
import { EditorMount } from '../src/client/ui-react/editor-mount.tsx'
import { RegistryMount } from '../src/client/ui-react/registry-mount.tsx'
import { installTranslatorRuntime } from '../src/client/ui-react/translator-runtime.tsx'
import { TEST_DIGESTS } from './support/digests.ts'
import { testT, withTranslator } from './support/i18n.ts'
import { agentResourceFrom, modelResourceFrom } from './support/read-responses.ts'

import type { AgentDefinition, AliasDefinition, ModelDefinition } from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import type { AgentsViewProps } from '../src/client/features/views.tsx'
import type { SaveState } from '../src/client/features/editor-parts.tsx'
import type { HistoryEntry } from '../src/client/features/operation-history.tsx'
import type { AgentDetailPayload } from '../src/control/index.ts'

const noop = (): void => {}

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
  modelOrder: ['smart'],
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
  alias: 'smart',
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
  findings: [
    {
      origin: 'cross-layer',
      finding: { code: 'unknown-alias', severity: 'error', message: 'alias ghost is not declared', agentName: 'fast-agent' },
    },
    {
      origin: 'cross-layer',
      finding: { code: 'unknown-model', severity: 'hint', message: 'hint only', agentName: 'fast-agent' },
    },
  ] as ControlSnapshot['findings'],
  assemblies: {},
  scope: { cwd: null, projectRoot: null },
}

const DOC: AgentDetailPayload = {
  agentName: 'fast-agent',
  name: 'Fast Agent',
  description: '',
  path: '/work/alpha/.dsh/agents/fast-agent/fast-agent.agent.md',
  source: 'user-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  entryETag: 'b3s:entry',
  chunks: [{ slot: 0, etag: 'b3s:chunk' }],
  diagnostics: { errors: 0, hints: 0 },
  cwd: '/work/alpha',
  scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
  framing: { kind: 'plain' },
  blocks: [],
}

function advisorPropsFromSnapshot(value: ControlSnapshot): {
  readonly findings: ControlSnapshot['findings']
  readonly assemblies: ControlSnapshot['assemblies']
  readonly models: ReturnType<typeof modelResourceFrom>[]
  readonly aliases: ControlSnapshot['aliases']
  readonly agents: ReturnType<typeof agentResourceFrom>[]
} {
  return {
    findings: value.findings,
    assemblies: value.assemblies,
    models: value.models.map(modelResourceFrom),
    aliases: value.aliases,
    agents: value.agents.map((agent) => agentResourceFrom(agent as AgentDefinition)),
  }
}

function agentsViewProps(overrides: Partial<AgentsViewProps> = {}): AgentsViewProps {
  return {
    activeViewId: 'agents',
    agents: [agentResourceFrom(AGENT, { errors: 1, hints: 1 })],
    agentsStatus: 'ready',
    agentsError: '',
    onRetryAgents: noop,
    selected: 'fast-agent',
    draftsForAgent: {},
    dirtyCount: 0,
    doc: DOC,
    docState: 'ready',
    docError: '',
    save: { status: 'idle' },
    saveBusy: false,
    advisorOpen: false,
    advisor: { status: 'idle' },
    onRetryAdvisor: noop,
    onToggleAdvisor: noop,
    workspaceTitle: 'Alpha 工作区',
    pane: { listWidth: 300, min: 200, max: 500, onResize: noop, onReset: noop },
    onSelect: noop,
    onDraftText: noop,
    onSaveBlock: noop,
    onRevertBlock: noop,
    onSaveAll: noop,
    onRevertAll: noop,
    onCancelPlan: noop,
    onConfirmCommit: noop,
    onRetryCompose: noop,
    ...overrides,
  }
}

function installTestTranslator(): () => void {
  return installTranslatorRuntime({
    register: () => () => {},
    bind: () => testT,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  })
}

afterEach(cleanup)

describe('编辑器 chrome：宿主原语替换', () => {
  it('路径展示走 PathLabel，.editor-path DOM 与 rtl 技巧退场', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(AgentsView, agentsViewProps())))
    expect(html).toContain('data-path-label')
    expect(html).toContain(`title="${DOC.path}"`)
    expect(html).toContain('fast-agent.agent.md')
    expect(html).not.toContain('editor-path')
    expect(html).not.toContain('direction: rtl')
  })

  it('来源层标签走 Tag（data-tone），关闭按钮走宿主 icon（不再显示 ×）', () => {
    const user = withTranslator(testT, () => renderToStaticMarkup(h(AgentsView, agentsViewProps())))
    expect(user).toContain('data-tone="neutral"')
    expect(user).not.toContain('tag-user')
    expect(user).toContain('data-icon="dsw-icon-close-outline-regular"')
    expect(user).not.toContain('>×<')
    expect(user).toContain('aria-label="关闭 fast-agent 的编辑器"')
    const bundled = withTranslator(testT, () => renderToStaticMarkup(h(AgentsView, agentsViewProps({ doc: { ...DOC, source: 'bundled' } }))))
    expect(bundled).toContain('data-tone="outline"')
    expect(bundled).not.toContain('tag-bundled')
  })

  it('顾问开关仍是按钮并与占位块共用同一状态', () => {
    let toggled = 0
    withTranslator(testT, () => {
      const view = render(h(AgentsView, agentsViewProps({ onToggleAdvisor: () => { toggled += 1 } })))
      const toggle = view.getByRole('button', { name: '顾问' })
      expect(toggle.getAttribute('aria-pressed')).toBe('false')
      expect(toggle.className.split(' ')).not.toContain('btn')
      fireEvent.click(toggle)
      expect(toggled).toBe(1)
    })
  })
})

describe('编辑器工具条与计划预览', () => {
  it('保存 / 回退仍是按钮（Button 组合），保留禁用与回调行为', () => {
    let reverted = 0
    let saved = 0
    withTranslator(testT, () => {
      const clean = render(h(EditorToolbar, {
        dirtyCount: 0,
        save: { status: 'idle' },
        busy: false,
        onRevertAll: () => { reverted += 1 },
        onSaveAll: () => { saved += 1 },
      }))
      const buttons = clean.getAllByRole('button')
      expect(buttons).toHaveLength(2)
      for (const button of buttons) {
        expect(button.getAttribute('type')).toBe('button')
        expect(button.className.split(' ')).not.toContain('btn')
        expect((button as HTMLButtonElement).disabled).toBe(true)
      }
      cleanup()
      const dirty = render(h(EditorToolbar, {
        dirtyCount: 2,
        save: { status: 'idle' },
        busy: false,
        onRevertAll: () => { reverted += 1 },
        onSaveAll: () => { saved += 1 },
      }))
      const revert = dirty.getAllByRole('button').find((b) => (b.textContent ?? '').includes('全部回退'))
      const save = dirty.getAllByRole('button').find((b) => (b.textContent ?? '').includes('保存全部'))
      expect(revert).toBeDefined()
      expect(save).toBeDefined()
      expect((revert as HTMLButtonElement).disabled).toBe(false)
      fireEvent.click(revert!)
      fireEvent.click(save!)
      expect(reverted).toBe(1)
      expect(saved).toBe(1)
      cleanup()
      const busy = render(h(EditorToolbar, {
        dirtyCount: 2,
        save: { status: 'planning' },
        busy: true,
        onRevertAll: noop,
        onSaveAll: noop,
      }))
      for (const button of busy.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
    })
  })

  it('计划预览的拒绝标签 / 取消 / 确认走宿主原语，保留回调', () => {
    const rejected = {
      status: 'planned' as const,
      plan: { entries: [], rejections: [{ code: 'STALE_BASE' as const, editIndex: 2, message: 'disk moved' }] },
      edits: [],
    } as unknown as SaveState
    const html = withTranslator(testT, () => renderToStaticMarkup(h(PlanPreview, { save: rejected, onCancel: noop, onConfirm: noop })))
    expect(html).toContain('data-tone="danger"')
    expect(html).not.toContain('tag tag-err')

    let cancelled = 0
    let confirmed = 0
    const planned: SaveState = {
      status: 'planned',
      plan: { entries: [{ agentName: 'alpha', file: '/tmp/a.agent.md', content: 'x', blockIds: ['prose'], baseText: 'x' }], rejections: [] },
      edits: [],
    }
    withTranslator(testT, () => {
      const view = render(h(PlanPreview, {
        save: planned,
        onCancel: () => { cancelled += 1 },
        onConfirm: () => { confirmed += 1 },
      }))
      fireEvent.click(view.getByRole('button', { name: '取消' }))
      fireEvent.click(view.getByRole('button', { name: /确认写入/ }))
      expect(cancelled).toBe(1)
      expect(confirmed).toBe(1)
    })
  })

  it('文档失败重试仍是按钮并保留回调', () => {
    let retried = 0
    withTranslator(testT, () => {
      const view = render(h(DocStatus, { state: 'error', error: 'ENOENT', onRetry: () => { retried += 1 } }))
      expect(view.getByRole('alert').textContent).toContain('ENOENT')
      const retry = view.getByRole('button', { name: '重试' })
      expect(retry.className.split(' ')).not.toContain('btn')
      fireEvent.click(retry)
      expect(retried).toBe(1)
    })
  })
})

describe('顾问面板：标签与按钮走宿主原语', () => {
  it('发现 / lint 标签走 Tag（data-tone），知识库徽标也不再带旧 tag 类', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(AdvisorPanel, {
      ...advisorPropsFromSnapshot(SNAPSHOT),
      selectedAgent: 'fast-agent',
      workspaceTitle: 'Alpha 工作区',
      onSelectAgent: noop,
    })))
    expect(html).toContain('data-tone="danger"')
    expect(html).toContain('data-tone="warning"')
    expect(html).toContain('data-tone="success"')
    expect(html).not.toContain('tag tag-err')
    expect(html).not.toContain('tag tag-ok')
    expect(html).not.toContain('tag tag-warn')
    expect(html).not.toContain('class="btn btn-sm')
    // 原生 <select> 保留：不被原语替换。
    expect(html).toContain('<select class="select"')
  })

  it('打开的跳转按钮与别名受影响项走 Button，点击仍回传 agent 名', () => {
    const picked: string[] = []
    withTranslator(testT, () => {
      const view = render(h(AdvisorPanel, {
        ...advisorPropsFromSnapshot(SNAPSHOT),
        selectedAgent: 'fast-agent',
        onSelectAgent: (name: string) => { picked.push(name) },
      }))
      const open = view.getAllByRole('button').find((b) => b.textContent === '打开')
      expect(open).toBeDefined()
      fireEvent.click(open!)
      const affected = view.getAllByRole('button').find((b) => b.textContent === 'fast-agent')
      expect(affected).toBeDefined()
      fireEvent.click(affected!)
      expect(picked).toEqual(['fast-agent', 'fast-agent'])
      const before = view.getByRole('button', { name: '切模型' }).className
      fireEvent.click(view.getByRole('button', { name: '切模型' }))
      expect(view.getByRole('button', { name: '切模型' }).className).not.toBe(before)
    })
  })
})

describe('操作历史：标签走宿主 Tag', () => {
  it('工作空间范围与写入结果标签带 data-tone，不再挂旧 tag 类', () => {
    const reports: readonly HistoryEntry[] = [{
      results: [
        { ok: true, file: '/tmp/a.agent.md' },
        { ok: false, file: '/tmp/b.agent.md', code: 'io-error' as const, message: 'denied' },
      ],
      workspace: 'Alpha 工作区',
    }]
    const html = withTranslator(testT, () => renderToStaticMarkup(h(OperationHistory, { plan: null, reports })))
    expect(html).toContain('data-tone="neutral"')
    expect(html).toContain('data-tone="success"')
    expect(html).toContain('data-tone="danger"')
    expect(html).not.toContain('tag tag-scope')
    expect(html).not.toContain('tag tag-ok')
    expect(html).not.toContain('tag tag-err')
  })
})

describe('懒加载失败重试：仍是宿主 Button', () => {
  it('编辑器 / registry / 列表 chunk 加载失败态的按钮不带旧 btn 类', async () => {
    const dispose = installTestTranslator()
    try {
      const editor = render(h(EditorMount, {
        agentName: 'fast-agent',
        framing: { kind: 'plain' },
        blocks: [],
        drafts: {},
        readonly: false,
        onDraftText: noop,
        onSaveBlock: noop,
        onRevertBlock: noop,
      }))
      const editorRetry = await editor.findByRole('button', { name: /重试/ })
      expect(editorRetry.className.split(' ')).not.toContain('btn')
      cleanup()
      const registry = render(h(RegistryMount, { view: 'models', refreshKey: 0 }))
      const registryRetry = await registry.findByRole('button', { name: /重试/ })
      expect(registryRetry.className.split(' ')).not.toContain('btn')
      cleanup()
      const list = render(h(AgentsView, agentsViewProps({ selected: null, doc: null, docState: 'idle' })))
      const listRetry = await list.findByRole('button', { name: /重试/ })
      expect(listRetry.className.split(' ')).not.toContain('btn')
    } finally {
      cleanup()
      dispose()
    }
  })
})
