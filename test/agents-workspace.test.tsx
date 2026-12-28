// @vitest-environment jsdom
/**
 * AgentsWorkspace 按需读取 / 视图激活模型的关键回归（票 #279）：
 * 外壳只读 /state；切工作空间先校验新 cwd 的 /state，失败回退；
 * 智能体页首读 /agents，选中后只读一次父详情（不再读 chunks）；写后只推进 refreshKey；
 * 手动刷新发带 cwd 的 invalidate 再重读 /state，隐藏页签不重取。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AgentsWorkspace } from '../src/client/features/page.tsx'
import { useViewRuntime } from '../src/client/features/view-runtime.tsx'
import { SCOPE_STORAGE_KEY } from '../src/client/ui-core/workspace-scope.ts'
import { installTranslatorRuntime } from '../src/client/ui-react/translator-runtime.tsx'
import { testT } from './support/i18n.ts'
import { workspacesHook } from './support/scope-hooks.ts'
import { testViews } from './support/views.tsx'
import { TEST_DIGESTS } from './support/digests.ts'
import { agentResourceFrom } from './support/read-responses.ts'

import type { AgentChainReport, AgentDetailPayload, ControlClient, DocumentEdit, RegistryView, WritePlan, WriteReport } from '../src/control/index.ts'
import type { WorkspaceChoice, WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'
import type { AgentDefinition } from '../src/contract/index.ts'
import type { ReactNode } from 'react'

const testGlobals = globalThis as unknown as Record<string, unknown>
testGlobals.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const AGENT: AgentDefinition = {
  agentName: 'alpha',
  name: 'Alpha',
  description: '',
  body: '',
  source: 'project-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  path: '/work/alpha/alpha.agent.md',
  digests: TEST_DIGESTS,
}

const ALPHA_WS: WorkspaceListLike['items'][number] = {
  workspaceId: 'ws-alpha',
  path: '/work/alpha',
  title: 'Alpha',
  sessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}
const BETA_WS: WorkspaceListLike['items'][number] = {
  ...ALPHA_WS,
  workspaceId: 'ws-beta',
  path: '/work/beta',
  title: 'Beta',
}
const ALPHA_CHOICE: WorkspaceChoice = { kind: 'workspace', workspaceId: 'ws-alpha', title: 'Alpha', path: '/work/alpha' }

const DOC: AgentDetailPayload = {
  agentName: 'alpha',
  name: 'Alpha',
  description: '',
  path: '/work/alpha/alpha.agent.md',
  source: 'project-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  entryETag: 'b3s:entry',
  chunks: [{ slot: 0, etag: 'b3s:chunk' }],
  diagnostics: { errors: 0, hints: 0 },
  cwd: '/work/alpha',
  scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
  framing: { kind: 'plain' },
  blocks: [{ id: 'prose', kind: 'prose', file: '/work/alpha/alpha.agent.md', text: 'original' }],
}
const PLAN: WritePlan = {
  entries: [{ agentName: 'alpha', file: '/work/alpha/alpha.agent.md', content: 'changed', blockIds: ['prose'], baseText: 'original' }],
  rejections: [],
}
const APPLIED = {
  status: 200 as const,
  resource: { path: '/work/alpha/alpha.agent.md' },
  unchanged: false,
}

function stateFor(choice: WorkspaceChoice): { cwd: string | null; scope: { cwd: string | null; projectRoot: string | null } } {
  const cwd = choice.kind === 'workspace' ? choice.path : null
  return { cwd, scope: { cwd, projectRoot: cwd } }
}

function Probe(): ReactNode {
  const runtime = useViewRuntime()
  return (
    <div
      data-testid="probe"
      data-selected={runtime.agents.selected ?? ''}
      data-agents={runtime.agents.agents.map((agent) => agent.agentName).join(',')}
      data-agents-status={runtime.agents.agentsStatus}
      data-doc-ready={runtime.agents.doc !== null ? 'yes' : 'no'}
      data-save={runtime.agents.save.status}
      data-dirty={String(runtime.agents.dirtyCount)}
      data-advisor={runtime.agents.advisor.status}
      data-workspace={runtime.agents.workspaceTitle}
      data-models-refresh={String(runtime.models.refreshKey)}
      data-prompts-refresh={String(runtime.prompts.refreshKey)}
      data-agent-list={runtime.prompts.onAgentList === undefined ? '' : '1'}
      data-group-availability={runtime.models.onGroupAvailability === undefined ? '' : '1'}
    >
      <button onClick={() => runtime.agents.onSelect('alpha')}>select-alpha</button>
      <button onClick={() => runtime.agents.onToggleAdvisor()}>toggle-advisor</button>
      <button onClick={() => runtime.models.onRequestFocus?.({ kind: 'agent', name: 'alpha' })}>focus-alpha</button>
      <button onClick={() => { void runtime.models.onRegistryView?.({ space: 'merged', kind: 'alias' }).catch(() => {}) }}>registry-view</button>
      <button onClick={() => { void runtime.models.onChainReport?.('alpha').catch(() => {}) }}>chain</button>
      <button onClick={() => { void runtime.prompts.onAgentList?.().catch(() => {}) }}>agent-list</button>
      <button onClick={() => { void runtime.prompts.onPreviewRequest?.('alpha').catch(() => {}) }}>preview</button>
      <button onClick={() => runtime.agents.onDraftText('prose', 'changed')}>draft</button>
      <button onClick={() => runtime.agents.onSaveAll()}>save-all</button>
      <button onClick={() => runtime.agents.onConfirmCommit()}>confirm</button>
    </div>
  )
}

type WorkspaceClient = ControlClient & {
  readonly readSnapshot: ReturnType<typeof vi.fn>
  readonly listAgents: ReturnType<typeof vi.fn>
  readonly invalidate: ReturnType<typeof vi.fn>
  readonly readAgentDetail: ReturnType<typeof vi.fn>
  readonly readAgentChainReport: ReturnType<typeof vi.fn>
  readonly readAgentPromptPreview: ReturnType<typeof vi.fn>
  readonly planAgentWrite: ReturnType<typeof vi.fn>
  readonly applyAgentWrite: ReturnType<typeof vi.fn>
  readonly planModelWrite: ReturnType<typeof vi.fn>
  readonly applyModelWrite: ReturnType<typeof vi.fn>
  readonly planAliasWrite: ReturnType<typeof vi.fn>
  readonly applyAliasWrite: ReturnType<typeof vi.fn>
  readonly registryView: ReturnType<typeof vi.fn>
}

function clientWith(overrides: Partial<WorkspaceClient> = {}): WorkspaceClient {
  const listAgents = vi.fn(async (options?: { cwd?: string }) => {
    const cwd = options?.cwd ?? null
    return {
      cwd,
      scope: { cwd, projectRoot: cwd },
      agents: [agentResourceFrom(AGENT)],
    }
  })
  const readSnapshot = vi.fn(async (options?: { cwd?: string }) => {
    const cwd = options?.cwd ?? null
    return { kind: 'fresh' as const, value: stateFor(cwd === null ? { kind: 'user' } : { kind: 'workspace', workspaceId: 'ws', title: cwd, path: cwd }), token: 'tok-1' }
  })
  return {
    snapshot: vi.fn(async () => { throw new Error('snapshot must not be called from the UI') }),
    compose: vi.fn(async () => DOC as unknown as never),
    chainReport: vi.fn(async () => ({ report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } as unknown as AgentChainReport)),
    plan: vi.fn(async () => PLAN),
    commit: vi.fn(async () => ({ results: [], digests: [] } as WriteReport)),
    applyRegistryEdit: vi.fn(async () => ({ results: [], digests: [] } as WriteReport)),
    invalidate: vi.fn(async () => {}),
    readSnapshot,
    listAgents,
    readAgentDetail: vi.fn(async () => DOC),
    readAgentChainReport: vi.fn(async () => ({ report: {}, exhausted: false, healthObservation: { state: 'unavailable' } })),
    readAgentPromptPreview: vi.fn(async () => ({ agentName: 'alpha' })),
    planAgentWrite: vi.fn(async (_identity: unknown, _edits: readonly DocumentEdit[]) => PLAN),
    applyAgentWrite: vi.fn(async () => APPLIED),
    planModelWrite: vi.fn(async () => PLAN),
    applyModelWrite: vi.fn(async () => APPLIED),
    planAliasWrite: vi.fn(async () => PLAN),
    applyAliasWrite: vi.fn(async () => APPLIED),
    registryView: vi.fn(async () => ({ agentIdentities: [] }) as unknown as RegistryView),
    ...overrides,
  } as WorkspaceClient
}

function renderWorkspace(client: ControlClient, initialChoice: WorkspaceChoice = ALPHA_CHOICE, initialTab?: string) {
  return render(
    <AgentsWorkspace
      client={client}
      initialState={stateFor(initialChoice)}
      initialChoice={initialChoice}
      {...(initialTab === undefined ? {} : { initialTab })}
      useWorkspaces={workspacesHook({ items: [ALPHA_WS, BETA_WS], phase: 'ready' })}
      storage={sessionStorage}
      views={testViews(testT)}
      renderViews={() => <Probe />}
    />,
  )
}

let disposeTranslator: (() => void) | undefined

afterEach(() => {
  cleanup()
  disposeTranslator?.()
  disposeTranslator = undefined
  sessionStorage.clear()
})

function setupRuntime(): void {
  sessionStorage.clear()
  disposeTranslator = installTranslatorRuntime({
    register: () => () => {},
    bind: () => testT,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  })
}

describe('AgentsWorkspace 按需读面与视图激活', () => {
  it('首次激活只读 /agents；选中后只读一次父详情；切空间先校验 /state 再取新 cwd 清单', async () => {
    setupRuntime()
    const client = clientWith()
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    await waitFor(() => expect(client.listAgents).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/alpha' })))
    expect(client.readSnapshot).not.toHaveBeenCalled()
    expect(client.readAgentDetail).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(client.readAgentDetail).toHaveBeenCalled())
    expect(client.readAgentDetail).toHaveBeenCalledTimes(1)
    expect(client.readAgentDetail.mock.calls[0]?.[1]).toMatchObject({ cwd: '/work/alpha' })
    await waitFor(() => expect(probe().getAttribute('data-selected')).toBe('alpha'))

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(client.readSnapshot).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/beta' })))
    await waitFor(() => expect(probe().getAttribute('data-workspace')).toBe('Beta'))
    await waitFor(() => expect(client.listAgents).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/beta' })))
    expect(probe().getAttribute('data-selected')).toBe('')
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-beta')

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Alpha/ }))
    await waitFor(() => expect(probe().getAttribute('data-workspace')).toBe('Alpha'))
    await waitFor(() => expect(probe().getAttribute('data-selected')).toBe('alpha'))
    await waitFor(() => expect(
      client.readAgentDetail.mock.calls.some((call) => (call[1] as { cwd?: string } | undefined)?.cwd === '/work/alpha'),
    ).toBe(true))
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-alpha')
    expect(client.invalidate).not.toHaveBeenCalled()
    expect(client.snapshot).not.toHaveBeenCalled()
  })

  it('无 chunk 能力或 readAgentChunks 抛错时，编辑器仍只读一次详情并可编辑保存', async () => {
    setupRuntime()
    const toxicChunks = vi.fn(async () => { throw new Error('chunk route should never be read') })
    const client = Object.assign(clientWith(), { readAgentChunks: toxicChunks }) as WorkspaceClient & { readAgentChunks: typeof toxicChunks }
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    await waitFor(() => expect(probe().getAttribute('data-agents')).toBe('alpha'))
    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(probe().getAttribute('data-doc-ready')).toBe('yes'))
    expect(client.readAgentDetail).toHaveBeenCalledTimes(1)
    expect(toxicChunks).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(probe().getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(client.planAgentWrite).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(probe().getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'confirm' }))
    await waitFor(() => expect(client.applyAgentWrite).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(client.readAgentDetail).toHaveBeenCalledTimes(2))
    expect(toxicChunks).not.toHaveBeenCalled()
    const [identity, edits] = client.planAgentWrite.mock.calls[0] as [unknown, { kind: string; blockId?: string; text?: string }[]]
    expect(identity).toEqual({ providerId: 'fs', origin: 'user', agentName: 'alpha' })
    expect(edits).toEqual([{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'changed' }])
  })

  it('切换失败：/state 校验失败时选择器保持原值并显示刷新失败，不读新 cwd 清单', async () => {
    setupRuntime()
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-alpha')
    const client = clientWith({
      readSnapshot: vi.fn(async (options?: { cwd?: string }) => {
        if (options?.cwd === '/work/beta') throw new Error('beta unavailable')
        return { kind: 'fresh', value: stateFor(ALPHA_CHOICE), token: 'tok-1' }
      }),
    })
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('beta unavailable'))
    expect(probe().getAttribute('data-workspace')).toBe('Alpha')
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-alpha')
    expect(client.listAgents.mock.calls.some((call) => (call[0] as { cwd?: string } | undefined)?.cwd === '/work/beta')).toBe(false)
  })

  it('手动刷新失败保留原状态并展示错误，refreshKey 不推进', async () => {
    setupRuntime()
    const client = clientWith({
      readSnapshot: vi.fn(async () => { throw new Error('refresh failed') }),
    })
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    await waitFor(() => expect(probe().getAttribute('data-agents')).toBe('alpha'))
    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('refresh failed'))
    expect(client.invalidate).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/alpha' }))
    expect(probe().getAttribute('data-workspace')).toBe('Alpha')
    expect(probe().getAttribute('data-models-refresh')).toBe('0')
    expect(probe().getAttribute('data-prompts-refresh')).toBe('0')
  })

  it('用户全局手动刷新发当前 cwd（undefined）的作用域失效并重读 /state', async () => {
    setupRuntime()
    const client = clientWith()
    const view = renderWorkspace(client, { kind: 'user' })
    expect(client.invalidate).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(client.invalidate).toHaveBeenCalledTimes(1))
    const invalidateCall = client.invalidate.mock.calls[0]?.[0] as { cwd?: string; signal?: AbortSignal } | undefined
    expect(invalidateCall?.cwd).toBeUndefined()
    await waitFor(() => expect(client.readSnapshot).toHaveBeenCalledTimes(1))
    expect((client.readSnapshot.mock.calls[0]?.[0] as { cwd?: string } | undefined)?.cwd).toBeUndefined()
  })

  it('成功读回推进 refreshKey；未接 listAgents 时名单与组写面缺席', async () => {
    setupRuntime()
    const base = clientWith({ listAgents: undefined as never })
    const withoutAgentRead = renderWorkspace(base)
    await waitFor(() => expect(withoutAgentRead.getByTestId('probe').getAttribute('data-agents-status')).toBe('unwired'))
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-models-refresh')).toBe('0')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-prompts-refresh')).toBe('0')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-agent-list')).toBe('')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-group-availability')).toBe('')
    cleanup()

    const listAgents = vi.fn(async () => ({
      cwd: '/work/alpha',
      scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
      agents: [agentResourceFrom(AGENT)],
    }))
    const applyGroupAvailability = vi.fn(async () => ({
      group: 'gpu', action: 'open', results: [], digests: [], skipped: [], unchanged: true,
    }))
    const client = Object.assign(clientWith(), { listAgents, applyGroupAvailability }) as ControlClient
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')
    expect(probe().getAttribute('data-agent-list')).toBe('1')
    expect(probe().getAttribute('data-group-availability')).toBe('1')
    expect(probe().getAttribute('data-models-refresh')).toBe('0')
    expect(probe().getAttribute('data-prompts-refresh')).toBe('0')

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(probe().getAttribute('data-workspace')).toBe('Beta'))
    expect(probe().getAttribute('data-models-refresh')).toBe('1')
    expect(probe().getAttribute('data-prompts-refresh')).toBe('1')
  })

  it('展开顾问才并行读四项诊断，关闭清状态，再开再取', async () => {
    setupRuntime()
    const calls: string[] = []
    const client = clientWith({
      readFindings: vi.fn(async () => { calls.push('findings'); return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, agentDiagnostics: [], aliasDiagnostics: [], findings: [] } }),
      readAssemblies: vi.fn(async () => { calls.push('assemblies'); return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, assemblies: {} } }),
      readModels: vi.fn(async () => { calls.push('models'); return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, models: [] } }),
      readAliases: vi.fn(async () => { calls.push('aliases'); return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, aliases: [] } }),
    } as unknown as Partial<WorkspaceClient>)
    const view = renderWorkspace(client)
    await waitFor(() => expect(view.getByTestId('probe').getAttribute('data-agents')).toBe('alpha'))
    expect(calls).toEqual([])

    fireEvent.click(view.getByRole('button', { name: 'toggle-advisor' }))
    await waitFor(() => expect(calls.sort()).toEqual(['aliases', 'assemblies', 'findings', 'models']))
    await waitFor(() => expect(view.getByTestId('probe').getAttribute('data-advisor')).toBe('ready'))

    fireEvent.click(view.getByRole('button', { name: 'toggle-advisor' }))
    fireEvent.click(view.getByRole('button', { name: 'toggle-advisor' }))
    await waitFor(() => expect(calls.filter((name) => name === 'findings')).toHaveLength(2))
  })

  it('跨页聚焦到智能体：切到智能体页，等 /agents 就绪后选中；找不到只切页不假装选中', async () => {
    setupRuntime()
    let release: ((value: unknown) => void) | undefined
    const listAgents = vi.fn(() => new Promise((resolve) => { release = resolve }))
    const client = clientWith({ listAgents })
    const view = renderWorkspace(client, { kind: 'user' })
    const probe = () => view.getByTestId('probe')
    fireEvent.click(view.getByRole('button', { name: 'focus-alpha' }))
    expect(probe().getAttribute('data-selected')).toBe('')
    if (release === undefined) throw new Error('listAgents was not called')
    release({ cwd: null, scope: { cwd: null, projectRoot: null }, agents: [agentResourceFrom(AGENT)] })
    await waitFor(() => expect(probe().getAttribute('data-selected')).toBe('alpha'))
  })

  it('模型关联页/提示词页不依赖隐藏的智能体集合，切空间后仍用各自读面解析链报告与预览身份', async () => {
    setupRuntime()
    const listAgents = vi.fn(async (options?: { cwd?: string }) => {
      const cwd = options?.cwd ?? null
      const agent = { ...AGENT, providerId: cwd === '/work/beta' ? 'fs-beta' : 'fs' }
      return { cwd, scope: { cwd, projectRoot: cwd }, agents: [agentResourceFrom(agent)] }
    })
    const registryView = vi.fn(async (_query: unknown, options?: { cwd?: string }) => ({
      agentIdentities: [{
        providerId: options?.cwd === '/work/beta' ? 'fs-beta' : 'fs',
        origin: 'user',
        agentName: 'alpha',
      }],
    }) as unknown as RegistryView)
    const client = clientWith({ listAgents, registryView })
    const view = renderWorkspace(client, ALPHA_CHOICE, 'prompts')

    // 提示词页：自己读 /agents 后解析预览身份；智能体页从未激活。
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    await waitFor(() => expect(listAgents).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/alpha' })))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    await waitFor(() => expect(client.readAgentPromptPreview).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fs', origin: 'user', agentName: 'alpha' }),
      expect.objectContaining({ cwd: '/work/alpha' }),
    ))

    // 模型关联页：不读 /agents，按其 registry-view 附带的身份解析链报告。
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    await waitFor(() => expect(registryView).toHaveBeenCalledWith(
      { space: 'merged', kind: 'alias' },
      expect.objectContaining({ cwd: '/work/alpha' }),
    ))
    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    await waitFor(() => expect(client.readAgentChainReport).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fs', origin: 'user', agentName: 'alpha' }),
      expect.objectContaining({ cwd: '/work/alpha' }),
    ))

    // 切到 Beta：两个页签各自的新读面更新身份，旧集合不参与。
    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(view.getByTestId('probe').getAttribute('data-workspace')).toBe('Beta'))
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    await waitFor(() => expect(listAgents).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: '/work/beta' })))
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    await waitFor(() => expect(client.readAgentPromptPreview).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerId: 'fs-beta', origin: 'user', agentName: 'alpha' }),
      expect.objectContaining({ cwd: '/work/beta' }),
    ))
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    await waitFor(() => expect(registryView).toHaveBeenLastCalledWith(
      { space: 'merged', kind: 'alias' },
      expect.objectContaining({ cwd: '/work/beta' }),
    ))
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    await waitFor(() => expect(client.readAgentChainReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerId: 'fs-beta', origin: 'user', agentName: 'alpha' }),
      expect.objectContaining({ cwd: '/work/beta' }),
    ))
  })
})
