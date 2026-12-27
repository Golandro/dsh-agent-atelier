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
import { createHttpControlClient } from '../src/control/http-client.ts'
import { testT } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { testViews } from './support/views.tsx'
import { snapshotReadPayloads } from './support/read-responses.ts'

import type { AgentControlPageProps } from '../src/client/index.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentChainReport, AgentCollectionPayload, ComposedAgentDocument, ControlClient, ControlSnapshot, PromptLineageView, RegistryView, RegistryViewQuery, WritePlan, WriteReport } from '../src/control/index.ts'
import type { PromptPreviewView } from '../src/contract/index.ts'
import type { SessionListLike, WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'
import type { ReactNode } from 'react'

vi.mock('../src/control/http-client.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/control/http-client.ts')>()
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

const SEAT_DOC: ComposedAgentDocument = {
  agentName: 'alpha',
  path: '/work/alpha/alpha.agent.md',
  source: 'user-dsh',
  origin: 'user',
  providerId: 'fs',
  frontmatterText: '',
  bodyText: 'original',
  baseText: 'original',
  framing: { kind: 'plain' },
  blocks: [{ id: 'prose', kind: 'prose', file: '/work/alpha/alpha.agent.md', text: 'original' }],
}

const SEAT_PLAN: WritePlan = {
  entries: [{ agentName: 'alpha', file: '/work/alpha/alpha.agent.md', content: 'changed', blockIds: ['prose'], baseText: 'original' }],
  rejections: [],
}

const SEAT_REPORT: WriteReport = { results: [{ ok: true, file: '/work/alpha/alpha.agent.md' }], digests: [] }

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
  listAgents(options?: { cwd?: string; signal?: AbortSignal }): Promise<AgentCollectionPayload>
  promptPreview(agentName: string, options?: { cwd?: string; signal?: AbortSignal }): Promise<PromptPreviewView>
  promptLineage(options?: { cwd?: string; signal?: AbortSignal }): Promise<PromptLineageView>
  registryView(query: RegistryViewQuery, options?: { cwd?: string; signal?: AbortSignal }): Promise<RegistryView>
}

interface Call {
  readonly method: keyof SeatClient
  readonly args: readonly unknown[]
}

function createSeatClient(): { readonly client: SeatClient; readonly calls: Call[] } {
  const calls: Call[] = []
  const record = (method: keyof SeatClient, ...args: unknown[]): void => { calls.push({ method, args }) }
  const client: SeatClient = {
    async snapshot(options) { record('snapshot', options); return SEAT_STATE },
    async compose(agentName, options) { record('compose', agentName, options); return SEAT_DOC },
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
      return { cwd: '/work/alpha', scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' }, agents: [] }
    },
    async promptPreview(agentName, options) {
      record('promptPreview', agentName, options)
      return { agentName } as unknown as PromptPreviewView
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
      data-dirty={String(runtime.agents.dirtyCount)}
      data-save={runtime.agents.save.status}
      data-agent-list={runtime.prompts.onAgentList === undefined ? 'no' : 'yes'}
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
    await waitFor(() => expect(calls.some((call) => call.method === 'snapshot')).toBe(true))
    expect(calls[0]?.method).toBe('snapshot')
    expect(calls[0]?.args[0]).toMatchObject({ cwd: '/work/alpha' })

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'compose')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-doc-ready')).toBe('yes'))

    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'plan')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'commit' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'commit')).toBe(true))

    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    fireEvent.click(view.getByRole('button', { name: 'prompt-lineage' }))
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    expect(view.getByTestId('runtime-probe').getAttribute('data-agent-list')).toBe('yes')
    await waitFor(() => expect(calls.some((call) => call.method === 'chainReport')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'promptPreview')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'promptLineage')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'listAgents')).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.method === 'registryView')).toBe(true))

    const snapshotsBeforeWrite = calls.filter((call) => call.method === 'snapshot').length
    fireEvent.click(view.getByRole('button', { name: 'registry-write' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'applyRegistryEdit')).toBe(true))
    await waitFor(() => expect(calls.filter((call) => call.method === 'snapshot').length).toBeGreaterThan(snapshotsBeforeWrite))

    const snapshotsBeforeRefresh = calls.filter((call) => call.method === 'snapshot').length
    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'invalidate')).toBe(true))
    await waitFor(() => expect(calls.filter((call) => call.method === 'snapshot').length).toBeGreaterThan(snapshotsBeforeRefresh))

    for (const method of Object.keys(client) as (keyof SeatClient)[]) {
      expect(calls.some((call) => call.method === method), `${method} 应走注入的 client`).toBe(true)
    }
    for (const call of calls) {
      const options = call.args.find((arg) => typeof arg === 'object' && arg !== null && 'cwd' in arg) as { cwd?: string } | undefined
      expect(options?.cwd).toBe('/work/alpha')
    }
    expect(calls.filter((call) => call.method === 'invalidate')).toHaveLength(1)
    expect(calls.some((call) => call.method === 'commit' && (call.args[0] as unknown[]).length === 1)).toBe(true)
    expect(fetchCalls).toEqual([])
    expect(vi.mocked(createHttpControlClient)).not.toHaveBeenCalled()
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

  it('HTTP 回退的后续控制调用：compose / plan / commit / invalidate / 预览 / 关系投影都带 cwd', async () => {
    interface RequestRecord {
      readonly url: URL
      readonly method: string
      readonly body: Record<string, unknown> | undefined
    }
    const requests: RequestRecord[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const url = new URL(raw, 'http://atelier.test/')
      const bodyText = typeof init?.body === 'string' ? init.body : undefined
      const body = bodyText === undefined ? undefined : JSON.parse(bodyText) as Record<string, unknown>
      requests.push({ url, method: init?.method ?? 'GET', body })
      const readPayloads = snapshotReadPayloads(SEAT_STATE)
      let payload: unknown = readPayloads[url.pathname] ?? {}
      switch (url.pathname) {
        case '/agent-atelier/aliases': payload = readPayloads['/agent-atelier/aliases']; break
        case '/agent-atelier/compose': payload = { document: SEAT_DOC }; break
        case '/agent-atelier/plan': payload = { plan: SEAT_PLAN }; break
        case '/agent-atelier/commit': payload = { report: SEAT_REPORT }; break
        case '/agent-atelier/registry': payload = { report: SEAT_REPORT }; break
        case '/agent-atelier/chain': payload = { report: {}, exhausted: false, healthObservation: { state: 'unavailable' } }; break
        case '/agent-atelier/prompt-preview':
          payload = { cwd: '/work/alpha', assembledAt: '', scanId: 1, segments: {}, sideEffects: [], notes: [] }
          break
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

    fireEvent.click(view.getByRole('button', { name: 'select-alpha' }))
    await waitFor(() => expect(hasPath('/agent-atelier/compose')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-doc-ready')).toBe('yes'))
    fireEvent.click(view.getByRole('button', { name: 'draft' }))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-dirty')).toBe('1'))
    fireEvent.click(view.getByRole('button', { name: 'save-all' }))
    await waitFor(() => expect(hasPath('/agent-atelier/plan')).toBe(true))
    await waitFor(() => expect(view.getByTestId('runtime-probe').getAttribute('data-save')).toBe('planned'))
    fireEvent.click(view.getByRole('button', { name: 'commit' }))
    await waitFor(() => expect(hasPath('/agent-atelier/commit')).toBe(true))

    fireEvent.click(view.getByRole('button', { name: 'chain' }))
    fireEvent.click(view.getByRole('button', { name: 'preview' }))
    fireEvent.click(view.getByRole('button', { name: 'prompt-lineage' }))
    fireEvent.click(view.getByRole('button', { name: 'agent-list' }))
    fireEvent.click(view.getByRole('button', { name: 'registry-view' }))
    const stateCallsBeforeWrite = requests.filter((request) => request.url.pathname === '/agent-atelier/state').length
    fireEvent.click(view.getByRole('button', { name: 'registry-write' }))
    await waitFor(() => expect(hasPath('/agent-atelier/registry')).toBe(true))
    await waitFor(() => expect(
      requests.filter((request) => request.url.pathname === '/agent-atelier/state').length,
    ).toBeGreaterThan(stateCallsBeforeWrite))
    fireEvent.click(view.getByRole('button', { name: '刷新目录' }))
    for (const pathname of [
      '/agent-atelier/chain',
      '/agent-atelier/prompt-preview',
      '/agent-atelier/prompt-lineage',
      '/agent-atelier/agents',
      '/agent-atelier/registry-view',
      '/agent-atelier/registry',
      '/agent-atelier/invalidate',
    ]) {
      await waitFor(() => expect(hasPath(pathname), `${pathname} 应发出 HTTP 请求`).toBe(true))
    }

    for (const request of requests) {
      if (request.method === 'GET') expect(request.url.searchParams.get('cwd')).toBe('/work/alpha')
      else expect(request.body).toMatchObject({ cwd: '/work/alpha' })
    }
    expect(vi.mocked(createHttpControlClient)).toHaveBeenCalledTimes(1)
  })
})
