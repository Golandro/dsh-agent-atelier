// @vitest-environment jsdom
/**
 * 票 #217：AgentsWorkspace 拆成 use-agents-workspace 等 hook + AgentsWorkspaceView
 * 纯视图后的关键回归：范围切换走同一回读链、按工作空间分桶恢复选中、失败回退选择器
 * 与记忆、刷新失败留错误提示。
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

import type { AgentChainReport, AgentDetailPayload, ComposedAgentDocument, ControlClient, ControlSnapshot, WritePlan, WriteReport } from '../src/control/index.ts'
import type { WorkspaceChoice } from '../src/client/ui-core/workspace-scope.ts'
import type { WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'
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
const REPORT: WriteReport = { results: [{ ok: true, file: '/work/alpha/alpha.agent.md' }], digests: [] }

function snapshotAt(cwd: string | undefined, agents: readonly AgentDefinition[] = [AGENT]): ControlSnapshot {
  return {
    agents,
    models: [],
    aliases: [],
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: cwd ?? null, projectRoot: cwd ?? null },
  }
}

function Probe(): ReactNode {
  const runtime = useViewRuntime()
  return (
    <div
      data-testid="probe"
      data-selected={runtime.agents.selected ?? ''}
      data-cwd={runtime.agents.snapshot.scope.cwd ?? ''}
      data-workspace={runtime.agents.workspaceTitle}
      data-models-refresh={String(runtime.models.refreshKey)}
      data-prompts-refresh={String(runtime.prompts.refreshKey)}
      data-agent-list={runtime.prompts.onAgentList === undefined ? '' : '1'}
      data-group-availability={runtime.models.onGroupAvailability === undefined ? '' : '1'}
    >
      <button onClick={() => runtime.agents.onSelect('alpha')}>select-alpha</button>
    </div>
  )
}

type WorkspaceClient = ControlClient & {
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
}

const APPLIED = {
  status: 200 as const,
  resource: { path: '/work/alpha/alpha.agent.md' },
  unchanged: false,
}

function clientWith(overrides: Partial<WorkspaceClient> = {}): WorkspaceClient {
  return {
    snapshot: vi.fn(async (options) => snapshotAt(options?.cwd)),
    compose: vi.fn(async () => DOC as unknown as ComposedAgentDocument),
    chainReport: vi.fn(async () => ({ report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } as unknown as AgentChainReport)),
    plan: vi.fn(async () => PLAN),
    commit: vi.fn(async () => REPORT),
    applyRegistryEdit: vi.fn(async () => REPORT),
    invalidate: vi.fn(async () => {}),
    readAgentDetail: vi.fn(async () => DOC),
    readAgentChainReport: vi.fn(async () => ({ report: {}, exhausted: false, healthObservation: { state: 'unavailable' } })),
    readAgentPromptPreview: vi.fn(async () => ({ agentName: 'alpha' })),
    planAgentWrite: vi.fn(async () => PLAN),
    applyAgentWrite: vi.fn(async () => APPLIED),
    planModelWrite: vi.fn(async () => PLAN),
    applyModelWrite: vi.fn(async () => APPLIED),
    planAliasWrite: vi.fn(async () => PLAN),
    applyAliasWrite: vi.fn(async () => APPLIED),
    ...overrides,
  }
}

function renderWorkspace(client: ControlClient, initialChoice: WorkspaceChoice = ALPHA_CHOICE) {
  return render(
    <AgentsWorkspace
      client={client}
      initialSnapshot={snapshotAt(initialChoice.kind === 'workspace' ? initialChoice.path : undefined)}
      initialChoice={initialChoice}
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

describe('AgentsWorkspace 拆分后的关键行为', () => {
  it('切换工作空间走统一回读链，选中按工作空间分桶，切回时重新读文档', async () => {
    setupRuntime()
    const client = clientWith()
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(client.readAgentDetail).toHaveBeenCalled())
    expect(client.readAgentDetail.mock.calls[0]?.[1]).toMatchObject({ cwd: '/work/alpha' })
    await waitFor(() => expect(probe().getAttribute('data-selected')).toBe('alpha'))

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(client.snapshot).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/beta' })))
    await waitFor(() => expect(probe().getAttribute('data-cwd')).toBe('/work/beta'))
    expect(probe().getAttribute('data-selected')).toBe('')
    expect(probe().getAttribute('data-workspace')).toBe('Beta')
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-beta')

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Alpha/ }))
    await waitFor(() => expect(probe().getAttribute('data-cwd')).toBe('/work/alpha'))
    await waitFor(() => expect(probe().getAttribute('data-selected')).toBe('alpha'))
    await waitFor(() => expect(
      client.readAgentDetail.mock.calls.some((call) => (call[1] as { cwd?: string } | undefined)?.cwd === '/work/alpha'),
    ).toBe(true))
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-alpha')
    // 切空间与初始加载都不发缓存删除；只有手动刷新才发。
    expect(client.invalidate).not.toHaveBeenCalled()
  })

  it('切换失败时把选择器与记忆退回原处并显示刷新失败', async () => {
    setupRuntime()
    const client = clientWith({
      snapshot: vi.fn(async (options) => {
        if (options?.cwd === '/work/beta') throw new Error('beta unavailable')
        return snapshotAt(options?.cwd)
      }),
    })
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    fireEvent.click(view.getByRole('combobox'))
    fireEvent.click(view.getByRole('option', { name: /Beta/ }))
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('beta unavailable'))
    expect(probe().getAttribute('data-workspace')).toBe('Alpha')
    expect(probe().getAttribute('data-cwd')).toBe('/work/alpha')
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-alpha')
  })

  it('刷新目录失败保留原快照并展示错误，不把选择器错判成切换', async () => {
    setupRuntime()
    const client = clientWith({
      snapshot: vi.fn(async () => { throw new Error('refresh failed') }),
    })
    const view = renderWorkspace(client)
    const probe = () => view.getByTestId('probe')

    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('refresh failed'))
    expect(client.invalidate).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/work/alpha' }))
    expect(probe().getAttribute('data-cwd')).toBe('/work/alpha')
    expect(probe().getAttribute('data-workspace')).toBe('Alpha')
    expect(probe().getAttribute('data-models-refresh')).toBe('0')
    expect(probe().getAttribute('data-prompts-refresh')).toBe('0')
  })

  it('用户全局手动刷新发当前 cwd（undefined）的失效请求后再重读', async () => {
    setupRuntime()
    const client = clientWith()
    const view = renderWorkspace(client, { kind: 'user' })
    expect(client.invalidate).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(client.invalidate).toHaveBeenCalledTimes(1))
    const invalidateCall = client.invalidate.mock.calls[0]?.[0] as { cwd?: string; signal?: AbortSignal } | undefined
    expect(invalidateCall?.cwd).toBeUndefined()
    await waitFor(() => expect(client.snapshot).toHaveBeenCalledWith(expect.objectContaining({ cwd: undefined })))
  })

  it('成功回读推进 registry 两页的 refreshKey，未接 listAgents 时名单 handler 缺席', async () => {
    setupRuntime()
    const base = clientWith()
    const withoutAgentRead = renderWorkspace(base)
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-models-refresh')).toBe('0')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-prompts-refresh')).toBe('0')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-agent-list')).toBe('')
    expect(withoutAgentRead.getByTestId('probe').getAttribute('data-group-availability')).toBe('')
    cleanup()

    const listAgents = vi.fn(async () => ({
      cwd: '/work/alpha',
      scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
      agents: [],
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
    await waitFor(() => expect(probe().getAttribute('data-cwd')).toBe('/work/beta'))
    expect(probe().getAttribute('data-models-refresh')).toBe('1')
    expect(probe().getAttribute('data-prompts-refresh')).toBe('1')
  })
})
