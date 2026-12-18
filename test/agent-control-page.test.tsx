// @vitest-environment jsdom
/**
 * 面板壳的数据链（票 #154）：范围输入来自宿主标准 hooks
 * （`PropsRuntime<'main'>` 的 `useWorkspaces` / `useSessions`），首帧与
 * sessionStorage 同步推导后直接带 cwd 发第一次快照请求。
 *
 * 这里断言的是用户可见结果：首次快照请求的 cwd、失效重选提示、列表不可用
 * 时的降级——不锁内部 hook 调用次数或订阅实现。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentControlPage } from '../src/client/features/agent-control-page.tsx'
import { installTranslatorRuntime } from '../src/client/ui-react/translator-runtime.tsx'
import { SCOPE_STORAGE_KEY } from '../src/client/ui-core/workspace-scope.ts'
import { testT } from './support/i18n.ts'
import { testViews } from './support/views.tsx'

import type { AgentControlPageProps } from '../src/client/index.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ControlSnapshot } from '../src/control/index.ts'
import type { SessionListLike, WorkspaceListLike } from '../src/client/ui-core/workspace-scope.ts'

const EMPTY_SESSIONS: SessionListLike = { byId: {} }

const ALPHA: WorkspaceListLike['items'][number] = {
  workspaceId: 'ws-alpha',
  path: '/work/alpha',
  title: 'Alpha',
  sessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}

const BETA: WorkspaceListLike['items'][number] = { ...ALPHA, workspaceId: 'ws-beta', path: '/work/beta', title: 'Beta' }

function snapshot(scope: ControlSnapshot['scope']): ControlSnapshot {
  return {
    agents: [], models: [], aliases: [], registryLayers: [], agentDiagnostics: [],
    aliasDiagnostics: [], findings: [], assemblies: {}, scope,
  }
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

let calls: string[] = []
let reply: ControlSnapshot = snapshot({ cwd: '/work/alpha', projectRoot: '/work/alpha' })
let disposeTranslator: (() => void) | undefined
const originalFetch = globalThis.fetch

beforeEach(() => {
  calls = []
  reply = snapshot({ cwd: '/work/alpha', projectRoot: '/work/alpha' })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ snapshot: reply }),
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
  const url = new URL(calls[0]!, 'http://atelier.test/')
  return url.searchParams.get('cwd')
}

describe('面板壳：宿主 hook 数据链', () => {
  it('首帧 cwd：没有记忆时当前会话命中的工作空间就是首次快照的 cwd', async () => {
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBe('/work/beta')
  })

  it('记忆选择优先：sessionStorage 记住的工作区胜过当前会话', async () => {
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-alpha')
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBe('/work/alpha')
  })

  it('失效退化：记住的工作空间已消失时首帧落到重新推导的范围，并显示被迫重选提示', async () => {
    sessionStorage.setItem(SCOPE_STORAGE_KEY, 'ws-gone')
    reply = snapshot({ cwd: '/work/beta', projectRoot: '/work/beta' })
    const sessions: SessionListLike = { byId: { s1: { cwd: '/work/beta', updatedAt: 5, retainedBy: { mainView: 1 } } } }
    const view = render(<AgentControlPage {...pageProps({ items: [ALPHA, BETA], phase: 'ready' }, sessions)} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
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
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(firstSnapshotCwd()).toBeNull()
    await waitFor(() => {
      expect(view.container.textContent).toContain('工作区列表不可用')
    })
    expect(view.container.textContent).toContain('智能体工坊')
  })

  it('快照失败态的「重试」是宿主 Button，点击后重新请求并能恢复', async () => {
    let attempts = 0
    globalThis.fetch = (async () => {
      attempts += 1
      if (attempts === 1) {
        return {
          ok: false,
          status: 500,
          text: async () => JSON.stringify({ error: { code: 'internal', message: 'boom' } }),
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ snapshot: reply }),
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
})
