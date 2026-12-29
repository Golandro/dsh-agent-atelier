// @vitest-environment jsdom
/**
 * 面板壳的数据链（票 #154 / #211）：范围输入来自宿主标准 hooks
 * （`PropsRuntime<'main'>` 的 `useWorkspaces` / `useSessions`），首帧与
 * sessionStorage 同步推导后直接带 cwd 发第一次快照请求。
 *
 * 这里断言的是用户可见结果：首次快照请求的 cwd、失效重选提示、列表不可用
 * 时的降级——不锁内部 hook 调用次数或订阅实现。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentControlPage } from '../src/client/features/agent-control-page.tsx'
import { useViewRuntime } from '../src/client/features/view-runtime.tsx'
import { installTranslatorRuntime } from '../src/client/ui-react/translator-runtime.tsx'
import { SCOPE_STORAGE_KEY } from '../src/client/ui-core/workspace-scope.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { testT } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { testViews } from './support/views.tsx'
import { agentResourceFrom, snapshotReadPayloads } from './support/read-responses.ts'

import type { AgentControlPageProps } from '../src/client/index.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentChainReport, AgentCollectionPayload, AgentDetailPayload, AgentResourceIdentity, ComposedAgentDocument, ControlClient, ControlSnapshot, DocumentEdit, PromptLineageView, RegistryEdit, RegistryView, RegistryViewQuery, WritePlan, WriteReport } from '../src/control/index.ts'
import type { PromptPreviewView } from '../src/contract/index.ts'
import type { SessionListLike, WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'
import type { ReactNode } from 'react'

vi.mock('../src/control/client-contract/http-client.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/control/client-contract/http-client.ts')>()
  return {
    ...actual,
    createHttpControlClient: vi.fn(actual.createHttpControlClient),
  }
})

const EMPTY_SESSIONS: SessionListLike = { byId: {} }

const ALPHA: WorkspaceListLike['items'][number] = {
  workspaceId: 'ws-alpha',
  path: '/work/alpha',
  title: 'Alpha',
  sessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}

const AGENT = {
  agentName: 'alpha',
  name: 'Alpha',
  description: '',
  body: '',
  digests: TEST_DIGESTS,
  source: 'user-dsh' as const,
  origin: 'user' as const,
  providerId: 'fs',
  extra: {},
  path: '/work/alpha/alpha.agent.md',
}

const BETA: WorkspaceListLike['items'][number] = { ...ALPHA, workspaceId: 'ws-beta', path: '/work/beta', title: 'Beta' }

function snapshot(scope: ControlSnapshot['scope']): ControlSnapshot {
  return {
    agents: [], models: [], aliases: [], registryLayers: [], agentDiagnostics: [],
    aliasDiagnostics: [], findings: [], assemblies: {}, scope,
  }
}

const SEAT_STATE: ControlSnapshot = {
  ...snapshot({ cwd: '/work/alpha', projectRoot: '/work/alpha' }),
  agents: [AGENT],
}

const SEAT_DETAIL: AgentDetailPayload = {
  agentName: 'alpha',
  name: 'Alpha',
  description: '',
  path: '/work/alpha/alpha.agent.md',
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
  blocks: [{ id: 'prose', kind: 'prose', file: '/work/alpha/alpha.agent.md', text: 'original' }],
}

const SEAT_PLAN: WritePlan = {
  entries: [{ agentName: 'alpha', file: '/work/alpha/alpha.agent.md', content: 'changed', blockIds: ['prose'], baseText: 'original' }],
  rejections: [],
  base: 'base:1',
}

const SEAT_REPORT: WriteReport = { results: [{ ok: true, file: '/work/alpha/alpha.agent.md' }], digests: [] }
const SEAT_RESOURCE = agentResourceFrom(AGENT)
const SEAT_OUTCOME = {
  status: 200 as const,
  resource: SEAT_RESOURCE,
  unchanged: false,
}
const MODEL_PLAN: WritePlan = {
  entries: [{ file: '/work/alpha/.dsh/agents/registry.yaml', content: 'changed', blockIds: [], baseText: 'original' }],
  rejections: [],
  base: 'model-base:1',
}
const MODEL_OUTCOME = {
  status: 200 as const,
  resource: {
    modelName: 'gpt5',
    provider: 'openai',
    model: 'gpt-5',
    available: true,
    source: 'user-dsh' as const,
    path: '/work/alpha/.dsh/agents/registry.yaml',
    entryETag: 'b3s:entry',
    chunks: [{ slot: 0, etag: 'b3s:chunk' }],
  },
  unchanged: false,
}

function hookOver<T>(value: T | undefined): SnapshotSelectorHook<T> {
  return <S,>(selector: (snapshot: T) => S): S => selector(value as T)
}

function pageProps(workspaces: WorkspaceListLike | undefined, sessions: SessionListLike | undefined = EMPTY_SESSIONS): AgentControlPageProps {
  const views = testViews(testT)
  return {
    useWorkspaces: hookOver(workspaces),
    useSessions: hookOver(sessions),
    useViews: (selector) => selector({ views }),
    renderSlot: (() => null) as unknown as AgentControlPageProps['renderSlot'],
  }
}

type SeatClient = ControlClient & {
  readSnapshot(options?: { cwd?: string; signal?: AbortSignal }): Promise<{ kind: 'fresh'; value: { cwd: string | null; scope: { cwd: string | null; projectRoot: string | null } }; token: string }>
  listAgents(options?: { cwd?: string; signal?: AbortSignal }): Promise<AgentCollectionPayload>
  promptLineage(options?: { cwd?: string; signal?: AbortSignal }): Promise<PromptLineageView>
  registryView(query: RegistryViewQuery, options?: { cwd?: string; signal?: AbortSignal }): Promise<RegistryView>
  readAgentDetail(identity: AgentResourceIdentity, options?: { cwd?: string; signal?: AbortSignal }): Promise<AgentDetailPayload>
  readAgentChainReport(identity: AgentResourceIdentity, options?: { cwd?: string; signal?: AbortSignal }): Promise<AgentChainReport>
  readAgentPromptPreview(identity: AgentResourceIdentity, options?: { cwd?: string; signal?: AbortSignal }): Promise<PromptPreviewView>
  planAgentWrite(identity: AgentResourceIdentity, edits: readonly DocumentEdit[], options?: { cwd?: string; signal?: AbortSignal }): Promise<WritePlan>
  applyAgentWrite(identity: AgentResourceIdentity, edits: readonly DocumentEdit[], options?: { cwd?: string; signal?: AbortSignal; base?: string }): Promise<typeof SEAT_OUTCOME>
  planModelWrite(modelName: string, edits: readonly RegistryEdit[], options?: { cwd?: string; signal?: AbortSignal }): Promise<WritePlan>
  applyModelWrite(modelName: string, edits: readonly RegistryEdit[], options?: { cwd?: string; signal?: AbortSignal; base?: string }): Promise<typeof MODEL_OUTCOME>
  planAliasWrite(alias: string, edits: readonly RegistryEdit[], options?: { cwd?: string; signal?: AbortSignal }): Promise<WritePlan>
  applyAliasWrite(alias: string, edits: readonly RegistryEdit[], options?: { cwd?: string; signal?: AbortSignal; base?: string }): Promise<typeof MODEL_OUTCOME>
}

const LEGACY_METHODS = ['compose', 'chainReport', 'plan', 'commit', 'applyRegistryEdit'] as const

interface Call {
  readonly method: keyof SeatClient
  readonly args: readonly unknown[]
}

interface SeatClientOverrides {
  readonly planAgentWrite?: SeatClient['planAgentWrite']
  readonly applyAgentWrite?: SeatClient['applyAgentWrite']
}

function createSeatClient(overrides: SeatClientOverrides = {}): { readonly client: SeatClient; readonly calls: Call[] } {
  const calls: Call[] = []
  const record = (method: keyof SeatClient, ...args: unknown[]): void => { calls.push({ method, args }) }
  const client: SeatClient = {
    async snapshot(options) { record('snapshot', options); return SEAT_STATE },
    async readSnapshot(options) {
      record('readSnapshot', options)
      const cwd = options?.cwd ?? null
      return { kind: 'fresh' as const, value: { cwd, scope: { cwd, projectRoot: cwd } }, token: 'tok-1' }
    },
    async compose(agentName, options) { record('compose', agentName, options); return SEAT_DETAIL as unknown as ComposedAgentDocument },
    async chainReport(agentName, options) {
      record('chainReport', agentName, options)
      return { report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } as unknown as AgentChainReport
    },
    async plan(agentName, edits, options) { record('plan', agentName, edits, options); return SEAT_PLAN },
    async commit(edits, options) { record('commit', edits, options); return SEAT_REPORT },
    async applyRegistryEdit(edit, options) { record('applyRegistryEdit', edit, options); return SEAT_REPORT },
    async invalidate(options) { record('invalidate', options) },
    async listAgents(options) {
      record('listAgents', options)
      return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, agents: [agentResourceFrom(AGENT)] }
    },
    async readAgentDetail(identity, options) {
      record('readAgentDetail', identity, options)
      return SEAT_DETAIL
    },
    async readAgentChainReport(identity, options) {
      record('readAgentChainReport', identity, options)
      return { report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } as unknown as AgentChainReport
    },
    async readAgentPromptPreview(identity, options) {
      record('readAgentPromptPreview', identity, options)
      return { agentName: identity.agentName } as unknown as PromptPreviewView
    },
    async planAgentWrite(identity, edits, options) {
      record('planAgentWrite', identity, edits, options)
      return await (overrides.planAgentWrite ?? (async () => SEAT_PLAN))(identity, edits, options)
    },
    async applyAgentWrite(identity, edits, options) {
      record('applyAgentWrite', identity, edits, options)
      return await (overrides.applyAgentWrite ?? (async () => SEAT_OUTCOME))(identity, edits, options)
    },
    async planModelWrite(modelName, edits, options) {
      record('planModelWrite', modelName, edits, options)
      return MODEL_PLAN
    },
    async applyModelWrite(modelName, edits, options) {
      record('applyModelWrite', modelName, edits, options)
      return MODEL_OUTCOME
    },
    async planAliasWrite(alias, edits, options) {
      record('planAliasWrite', alias, edits, options)
      return MODEL_PLAN
    },
    async applyAliasWrite(alias, edits, options) {
      record('applyAliasWrite', alias, edits, options)
      return MODEL_OUTCOME
    },
    async promptLineage(options) {
      record('promptLineage', options)
      return {
        cwd: '/work/alpha',
        scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
        layers: [],
        models: [],
      } as unknown as PromptLineageView
    },
    async registryView(query, options) {
      record('registryView', query, options)
      return {} as unknown as RegistryView
    },
  }
  return { client, calls }
}

function RuntimeProbe(): ReactNode {
  const runtime = useViewRuntime()
  return (
    <div
      data-testid="runtime-probe"
      data-doc-ready={runtime.agents.doc !== null ? 'yes' : 'no'}
      data-agents={runtime.agents.agents.length === 0 ? 'no' : 'yes'}
      data-dirty={String(runtime.agents.dirtyCount)}
      data-save={runtime.agents.save.status}
      data-agent-list={runtime.prompts.onAgentList === undefined ? 'no' : 'yes'}
      data-history-file={runtime.history.reports[0]?.results[0]?.file ?? ''}
    >
      <button onClick={() => runtime.agents.onSelect('alpha')}>select-alpha</button>
      <button onClick={() => runtime.agents.onDraftText('prose', 'changed')}>draft</button>
      <button onClick={() => runtime.agents.onSaveAll()}>save-all</button>
      <button onClick={() => runtime.agents.onConfirmCommit()}>commit</button>
      <button onClick={() => void runtime.models.onChainReport?.('alpha')}>chain</button>
      <button onClick={() => void runtime.prompts.onPreviewRequest?.('alpha')}>preview</button>
      <button onClick={() => void runtime.prompts.onPromptLineage?.()}>prompt-lineage</button>
      <button onClick={() => void runtime.prompts.onAgentList?.()}>agent-list</button>
      <button onClick={() => void runtime.models.onRegistryView?.({ space: 'merged', kind: 'model' })}>registry-view</button>
      <button
        onClick={() => {
          const pending = runtime.models.onRegistryWrite?.([{ kind: 'setAvailable', modelName: 'gpt5', available: false }])
          if (pending !== undefined) void pending.catch(() => {})
        }}
      >registry-write</button>
    </div>
  )
}

function seatPageProps(controlClient: AgentControlPageProps['controlClient']): AgentControlPageProps {
  return {
    ...pageProps({ items: [ALPHA], phase: 'ready' }),
    ...(controlClient === undefined ? {} : { controlClient }),
    renderSlot: (() => <RuntimeProbe />) as unknown as AgentControlPageProps['renderSlot'],
  }
}

let fetchCalls: string[] = []
let reply: ControlSnapshot = snapshot({ cwd: '/work/alpha', projectRoot: '/work/alpha' })
let disposeTranslator: (() => void) | undefined
const originalFetch = globalThis.fetch

beforeEach(() => {
  fetchCalls = []
  vi.mocked(createHttpControlClient).mockClear()
  reply = snapshot({ cwd: '/work/alpha', projectRoot: '/work/alpha' })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input)
    fetchCalls.push(href)
    const payloads = snapshotReadPayloads(reply)
    const pathname = new URL(href, 'http://atelier.test/').pathname
    return {
      ok: true,
      status: 200,
      headers: new Headers({ etag: '"tok-1"' }),
      text: async () => JSON.stringify(payloads[pathname] ?? {}),
    } as unknown as Response
  }) as typeof fetch
  const g = globalThis as unknown as Record<string, unknown>
  g.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  disposeTranslator = installTranslatorRuntime({
    register: () => () => {},
    bind: () => testT,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  })
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  disposeTranslator?.()
  disposeTranslator = undefined
  globalThis.fetch = originalFetch
  sessionStorage.clear()
})

function firstSnapshotCwd(): string | null {
  const url = new URL(fetchCalls[0]!, 'http://atelier.test/')
  return url.searchParams.get('cwd')
}

describe('面板壳：宿主 hook 数据链', () => {
  it('首帧 cwd：没有记忆时当前会话命中的工作空间就是首次快照的 cwd', async () => {
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBe('/work/beta')
  })

  it('记忆选择优先：sessionStorage 记住的工作区胜过当前会话', async () => {
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-alpha')
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBe('/work/alpha')
  })

  it('失效退化：记住的工作空间已消失时首帧落到重新推导的范围，并显示被迫重选提示', async () => {
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-gone')
    reply = snapshot({ cwd: '/work/beta', projectRoot: '/work/beta' })
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    const view = render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBe('/work/beta')
    await waitFor(() => {
      expect(view.container.textContent).toContain('上次的工作空间已不存在，已重新选择')
    })
    expect(sessionStorage.getItem(SCOPE_STORAGE_KEY)).toBe('ws-beta')
  })

  it('列表不可用：落到用户全局（首次快照不带 cwd），面板照常工作并提示列表不可用', async () => {
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-alpha')
    reply = snapshot({ cwd: null, projectRoot: null })
    const view = render(<AgentControlPage {...pageProps(undefined)} />)
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBeNull()
    await waitFor(() => {
      expect(view.container.textContent).toContain('工作区列表不可用')
    })
    expect(view.container.textContent).toContain('智能体工坊')
  })

  it('快照失败态的「重试」是宿主 Button，点击后重新请求并能恢复', async () => {
    let attempts = 0
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      attempts += 1
      if (attempts === 1) {
        return {
          ok: false,
          status: 500,
          text: async () => JSON.stringify({ error: { code: 'internal', message: 'boom' } }),
        } as unknown as Response
      }
      const payloads = snapshotReadPayloads(reply)
      const pathname = new URL(String(input), 'http://atelier.test/').pathname
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag: '"tok-1"' }),
        text: async () => JSON.stringify(payloads[pathname] ?? {}),
      } as unknown as Response
    }) as typeof fetch
    const view = render(<AgentControlPage {...pageProps({ items: [ALPHA], phase: 'ready' })} />)
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('boom'))
    const retry = view.getByRole('button', { name: '重试' })
    expect(retry.className.split(' ')).not.toContain('btn')
    fireEvent.click(retry)
    await waitFor(() => expect(attempts).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(view.container.textContent).toContain('智能体工坊'))
  })

  it('注入的 controlClient 座位承担全部读取、写入与回调，且不发任何 HTTP 请求', async () => {
    const { client, calls } = createSeatClient()
    const view = render(<AgentControlPage {...seatPageProps(client)} />)
    await waitFor(() => expect(calls.some((call) => call.method === 'readSnapshot')).toBe(true))
    expect(calls[0]?.method).toBe('readSnapshot')
    expect(calls[0]?.args[0]).toMatchObject({ cwd: '/work/alpha' })
    expect(calls.some((call) => call.method === 'snapshot')).toBe(false)
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-agents')).toBe('yes'))

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'readAgentDetail')).toBe(true))
    expect(calls.filter((call) => call.method === 'readAgentDetail')).toHaveLength(1)
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-doc-ready')).toBe('yes'))

    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'planAgentWrite')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'commit' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'applyAgentWrite')).toBe(true))

    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    fireEvent.click(view.getByRole('button', { name: 'prompt-lineage' }))
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    expect(view.getByTestId('runtime-probe').getAttribute('data-agent-list')).toBe('yes')
    await waitFor(() => expect(calls.some((call) => call.method === 'readAgentChainReport')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'readAgentPromptPreview')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'promptLineage')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'listAgents')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'registryView')).toBe(true))

    const listBeforeWrite = calls.filter((call) => call.method === 'listAgents').length
    fireEvent.click(view.getByRole('button', { name: 'registry-write' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'planModelWrite')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'applyModelWrite')).toBe(true))
    await waitFor(() => expect(calls.filter((call) => call.method === 'listAgents').length).toBeGreaterThan(listBeforeWrite))

    const statesBeforeRefresh = calls.filter((call) => call.method === 'readSnapshot').length
    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'invalidate')).toBe(true))
    await waitFor(() => expect(calls.filter((call) => call.method === 'readSnapshot').length).toBeGreaterThan(statesBeforeRefresh))

    const expectedMethods: readonly (keyof SeatClient)[] = [
      'readSnapshot', 'listAgents', 'readAgentDetail', 'planAgentWrite', 'applyAgentWrite',
      'readAgentChainReport', 'readAgentPromptPreview', 'promptLineage',
      'registryView', 'planModelWrite', 'applyModelWrite', 'invalidate',
    ]
    for (const method of expectedMethods) {
      expect(calls.some((call) => call.method === method), `${method} 应走注入的 client`).toBe(true)
    }
    for (const method of LEGACY_METHODS) {
      expect(calls.some((call) => call.method === method), `旧方法 ${method} 不应再被调用`).toBe(false)
    }
    expect(calls.some((call) => call.method === 'snapshot'), '冻结的 snapshot() 不应由 UI 调用').toBe(false)
    const identityCalls = calls.filter((call) => ['readAgentDetail', 'readAgentChainReport', 'readAgentPromptPreview', 'planAgentWrite', 'applyAgentWrite'].includes(String(call.method)))
    for (const call of identityCalls) {
      expect(call.args[0]).toEqual({ providerId: 'fs', origin: 'user', agentName: 'alpha' })
    }
    for (const call of calls) {
      const options = call.args.find((arg) => typeof arg === 'object' && arg !== null && 'cwd' in arg) as { cwd?: string } | undefined
      expect(options?.cwd).toBe('/work/alpha')
    }
    expect(calls.filter((call) => call.method === 'invalidate')).toHaveLength(1)
    const applyCall = calls.find((call) => call.method === 'applyAgentWrite')
    expect((applyCall?.args[1] as unknown[]).length).toBe(1)
    expect(applyCall?.args[2]).toMatchObject({ base: 'base:1' })
    expect(fetchCalls).toEqual([])
    expect(vi.mocked(createHttpControlClient)).not.toHaveBeenCalled()
  })

  it('net-zero unchanged 且 plan.entries 为空时，编辑器操作历史 file 仍取 outcome.resource.path', async () => {
    const { client } = createSeatClient({
      planAgentWrite: async () => ({ entries: [], rejections: [], base: 'base:net-zero' }),
      applyAgentWrite: async () => ({ status: 200 as const, resource: SEAT_RESOURCE, unchanged: true }),
    })
    const view = render(<AgentControlPage {...seatPageProps(client)} />)
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-agents')).toBe('yes'))
    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-doc-ready')).toBe('yes'))
    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'commit' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-history-file')).toBe(SEAT_RESOURCE.path))
    expect(SEAT_RESOURCE.path).toBe(SEAT_DETAIL.path)
  })

  it('座位缺席时页面回退到 HTTP 客户端：首帧快照带 cwd 打到 REST 路由', async () => {
    const view = render(<AgentControlPage {...seatPageProps(undefined)} />)
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0))
    const url = new URL(fetchCalls[0]!, 'http://atelier.test/')
    expect(url.pathname).toBe('/agent-atelier/state')
    expect(url.searchParams.get('cwd')).toBe('/work/alpha')
    expect(vi.mocked(createHttpControlClient)).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(view.container.textContent).toContain('智能体工坊'))
  })

  it('HTTP 回退的后续控制调用全部走新后端资源路由与查询串 cwd，旧动作路由零调用；chunk 端点即使配置为 500 也不影响文档编辑提交', async () => {
    interface RequestRecord {
      readonly url: URL
      readonly method: string
      readonly body: Record<string, unknown> | undefined
    }
    const requests: RequestRecord[] = []
    const failedChunkRequests: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const url = new URL(raw, 'http://atelier.test/')
      const bodyText = typeof init?.body === 'string' ? init.body : undefined
      const body = bodyText === undefined ? undefined : JSON.parse(bodyText) as Record<string, unknown>
      const method = init?.method ?? 'GET'
      requests.push({ url, method, body })
      if (url.pathname.includes('/chunks')) {
        failedChunkRequests.push(url.pathname)
        return {
          ok: false,
          status: 500,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify({ error: { code: 'internal', message: 'chunk endpoint failed' } }),
        } as unknown as Response
      }
      if (url.pathname === '/agent-atelier/cache') {
        return {
          ok: true,
          status: 204,
          headers: new Headers(),
          text: async () => '',
        } as unknown as Response
      }
      const readPayloads = snapshotReadPayloads(SEAT_STATE)
      let payload: unknown = readPayloads[url.pathname] ?? {}
      switch (url.pathname) {
        case '/agent-atelier/aliases': payload = readPayloads['/agent-atelier/aliases']; break
        case '/agent-atelier/agents/fs/user/alpha/write-plans': payload = SEAT_PLAN; break
        case '/agent-atelier/agents/fs/user/alpha':
          payload = method === 'GET' ? SEAT_DETAIL : SEAT_OUTCOME.resource
          break
        case '/agent-atelier/agents/fs/user/alpha/chain-report':
          payload = { cwd: '/work/alpha', report: {}, exhausted: false, healthObservation: { state: 'unavailable' } }
          break
        case '/agent-atelier/agents/fs/user/alpha/prompt-previews':
          payload = { cwd: '/work/alpha', assembledAt: '', scanId: 1, segments: {}, sideEffects: [], notes: [] }
          break
        case '/agent-atelier/models/gpt5/write-plans': payload = MODEL_PLAN; break
        case '/agent-atelier/models/gpt5': payload = MODEL_OUTCOME.resource; break
        case '/agent-atelier/registry-view':
          payload = {
            cwd: '/work/alpha', scope: {}, query: {}, counts: {}, availability: {},
            rows: [], healthObservation: { state: 'unavailable' },
          }
          break
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag: '"tok-1"' }),
        text: async () => JSON.stringify(payload),
      } as unknown as Response
    }) as typeof fetch

    const hasPath = (pathname: string): boolean => requests.some((request) => request.url.pathname === pathname)
    const view = render(<AgentControlPage {...seatPageProps(undefined)} />)
    await waitFor(() => expect(hasPath('/agent-atelier/state')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-agents')).toBe('yes'))

    // 首屏只有壳的 /state 与智能体页自己的 /agents；隐藏页签零请求。
    for (const pathname of [
      '/agent-atelier/findings',
      '/agent-atelier/assemblies',
      '/agent-atelier/models',
      '/agent-atelier/aliases',
      '/agent-atelier/registry-layers',
      '/agent-atelier/prompt-lineage',
      '/agent-atelier/registry-view',
      '/agent-atelier/cache',
    ]) {
      expect(hasPath(pathname), `${pathname} 不应在首屏被请求`).toBe(false)
    }

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(requests.some((request) => request.url.pathname === '/agent-atelier/agents/fs/user/alpha' && request.method === 'GET')).toBe(true))
    expect(requests.filter((request) => request.url.pathname === '/agent-atelier/agents/fs/user/alpha' && request.method === 'GET')).toHaveLength(1)
    expect(hasPath('/agent-atelier/agents/fs/user/alpha/chunks')).toBe(false)
    expect(requests.some((request) => request.url.pathname.includes('/chunks'))).toBe(false)
    expect(failedChunkRequests).toEqual([])
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-doc-ready')).toBe('yes'))
    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(hasPath('/agent-atelier/agents/fs/user/alpha/write-plans')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'commit' }))
    await waitFor(() => expect(requests.some((request) => request.url.pathname === '/agent-atelier/agents/fs/user/alpha' && request.method === 'PATCH')).toBe(true))
    const stateCallsAfterCommit = requests.filter((request) => request.url.pathname === '/agent-atelier/state').length
    await waitFor(() => expect(
      requests.filter((request) => request.url.pathname === '/agent-atelier/agents').length,
    ).toBeGreaterThan(1))
    expect(requests.filter((request) => request.url.pathname === '/agent-atelier/state').length).toBe(stateCallsAfterCommit)
    expect(hasPath('/agent-atelier/cache')).toBe(false)

    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    fireEvent.click(view.getByRole('button', { name: 'prompt-lineage' }))
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    const stateCallsBeforeWrite = requests.filter((request) => request.url.pathname === '/agent-atelier/state').length
    const agentCallsBeforeWrite = requests.filter((request) => request.url.pathname === '/agent-atelier/agents').length
    fireEvent.click(view.getByRole('button', { name: 'registry-write' }))
    await waitFor(() => expect(hasPath('/agent-atelier/models/gpt5/write-plans')).toBe(true))
    await waitFor(() => expect(requests.some((request) => request.url.pathname === '/agent-atelier/models/gpt5' && request.method === 'PATCH')).toBe(true))
    await waitFor(() => expect(
      requests.filter((request) => request.url.pathname === '/agent-atelier/agents').length,
    ).toBeGreaterThan(agentCallsBeforeWrite))
    expect(requests.filter((request) => request.url.pathname === '/agent-atelier/state').length).toBe(stateCallsBeforeWrite)
    expect(requests.some((request) => request.url.pathname === '/agent-atelier/cache')).toBe(false)

    const lineageCallsBeforeRefresh = requests.filter((request) => request.url.pathname === '/agent-atelier/prompt-lineage').length
    const registryViewCallsBeforeRefresh = requests.filter((request) => request.url.pathname === '/agent-atelier/registry-view').length
    const stateCallsBeforeRefresh = requests.filter((request) => request.url.pathname === '/agent-atelier/state').length
    const agentCallsBeforeRefresh = requests.filter((request) => request.url.pathname === '/agent-atelier/agents').length
    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(hasPath('/agent-atelier/cache')).toBe(true))
    await waitFor(() => expect(
      requests.filter((request) => request.url.pathname === '/agent-atelier/state').length,
    ).toBeGreaterThan(stateCallsBeforeRefresh))
    await waitFor(() => expect(
      requests.filter((request) => request.url.pathname === '/agent-atelier/agents').length,
    ).toBeGreaterThan(agentCallsBeforeRefresh))
    // 当前是智能体页：手动刷新不重取隐藏的 registry 页清单。
    expect(requests.filter((request) => request.url.pathname === '/agent-atelier/prompt-lineage').length).toBe(lineageCallsBeforeRefresh)
    expect(requests.filter((request) => request.url.pathname === '/agent-atelier/registry-view').length).toBe(registryViewCallsBeforeRefresh)
    for (const pathname of [
      '/agent-atelier/agents/fs/user/alpha/chain-report',
      '/agent-atelier/agents/fs/user/alpha/prompt-previews',
      '/agent-atelier/prompt-lineage',
      '/agent-atelier/agents',
      '/agent-atelier/registry-view',
      '/agent-atelier/cache',
    ]) {
      await waitFor(() => expect(hasPath(pathname), `${pathname} 应发出 HTTP 请求`).toBe(true))
    }

    for (const legacyPath of [
      '/agent-atelier/compose',
      '/agent-atelier/chain',
      '/agent-atelier/prompt-preview',
      '/agent-atelier/agents/fs/user/alpha/document',
      '/agent-atelier/plan',
      '/agent-atelier/commit',
      '/agent-atelier/registry',
      '/agent-atelier/invalidate',
    ]) {
      expect(hasPath(legacyPath), `${legacyPath} 旧动作路由不应再被调用`).toBe(false)
    }
    const cacheRequest = requests.find((request) => request.url.pathname === '/agent-atelier/cache')
    expect(cacheRequest?.method).toBe('DELETE')
    expect(cacheRequest?.url.searchParams.get('cwd')).toBe('/work/alpha')
    for (const request of requests) {
      if (request.url.pathname === '/agent-atelier/cache') continue
      expect(request.url.searchParams.get('cwd'), `${request.method} ${request.url.pathname} 应带查询串 cwd`).toBe('/work/alpha')
      expect(request.body ?? {}).not.toHaveProperty('cwd')
    }
    expect(vi.mocked(createHttpControlClient)).toHaveBeenCalledTimes(1)
  })
})
