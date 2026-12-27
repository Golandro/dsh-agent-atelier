// @vitest-environment jsdom
/**
 * #155：agentAtelier.views child slot 的 jsdom slot bench（真实 SlotRegistry / renderer /
 * locale / 宿主原语）。
 *
 * 挂载真实连接器 `apply`：`main` 带 `children` 与 `inject` 注册进真实 SlotRegistry，
 * 四个内置条目同步注册进 `agentAtelier.views`；经真实 renderer 渲染 `main`（keyed
 * dispatch）后驱动完整的「页签来源 → 首帧快照 → 四个条目常驻」链路。断言的是
 * 用户可见行为：
 *   - 全部条目常驻：切 activeViewId 只切 hidden、不卸载（DOM 节点身份与状态探针）；
 *   - 页签由条目元数据生成：内置四项 + 第三方条目；点击 / SegmentedTabs 键盘切换；
 *   - locale 切换后页签标签与视图文案更新（全局译者运行时 + 页签来源快照源）。
 */
import { useState } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { apply } from '../src/dsh/client/index.ts'
import { hostRequire, installSlotBenchRuntime } from './support/client-host.ts'
import { snapshotReadPayloads } from './support/read-responses.ts'
import { viewOfSnapshot } from './support/registry-view.ts'

vi.mock('../src/dsh/client/chunk-loader.ts', () => ({
  loadEditorChunk: () => import('../src/client/chunks/editor/index.ts'),
  loadListChunk: () => import('../src/client/chunks/list/index.tsx'),
  loadRegistryChunk: () => import('../src/client/chunks/registry/index.tsx'),
}))

import type { ReactNode } from 'react'

/** 宿主 LocaleRuntime 的最小切片。 */
interface LocaleFace {
  setLocale(locale: string): void
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
}

/** SlotTestRuntime 的最小切片。 */
interface Bench {
  readonly ctx: { provide(name: string, value: unknown): void }
  readonly slots: {
    installLocale(locale: unknown): void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  declare(children: Record<string, unknown>): Promise<void>
  renderSlot(key: string, owner: object, opts?: Record<string, unknown>): { readonly container: HTMLElement }
  flush(): Promise<void>
  dispose(): Promise<void>
}

const EMPTY_SNAPSHOT = {
  agents: [],
  models: [],
  aliases: [],
  registryLayers: [],
  agentDiagnostics: [],
  aliasDiagnostics: [],
  findings: [],
  assemblies: {},
  scope: { cwd: null, projectRoot: null },
}

const originalFetch = globalThis.fetch

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  sessionStorage.clear()
})

/** 挂载真实连接器 + 真实 slot bench，并渲染 main(keyed) 面板。 */
async function mountPanel(): Promise<{
  readonly bench: Bench
  readonly locale: LocaleFace
  readonly container: HTMLElement
  readonly requests: { readonly url: URL; readonly method: string }[]
}> {
  const payloads = snapshotReadPayloads(EMPTY_SNAPSHOT)
  const requests: { readonly url: URL; readonly method: string }[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://atelier.test/')
    requests.push({ url, method: init?.method ?? 'GET' })
    const pathname = url.pathname
    if (pathname === '/agent-atelier/registry-view') {
      const query = {
        space: (url.searchParams.get('space') ?? 'merged') as 'merged',
        kind: (url.searchParams.get('kind') ?? 'alias') as 'alias',
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag: '"b3s:view"' }),
        text: async () => JSON.stringify({ cwd: null, scope: { cwd: null, projectRoot: null }, ...viewOfSnapshot(EMPTY_SNAPSHOT as never, query) }),
      } as unknown as Response
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({ etag: '"b3s:state"' }),
      text: async () => JSON.stringify(payloads[pathname] ?? {}),
    }
  }) as unknown as typeof fetch
  const g = globalThis as unknown as Record<string, unknown>
  g.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  await installSlotBenchRuntime()
  const { SlotTestRuntime } = (await import('@deepseek-ai/dsh-client-test-runtime')) as {
    SlotTestRuntime: { create(): Promise<Bench> }
  }
  const { LocaleRuntime } = hostRequire('@deepseek-ai/dsh-client-locale') as {
    LocaleRuntime: new (ctx: unknown) => LocaleFace
  }

  const bench = await SlotTestRuntime.create()
  onTestFinished(() => bench.dispose())
  const locale = new LocaleRuntime(bench.ctx)
  bench.ctx.provide('locale', locale)
  locale.setLocale('zh')
  bench.slots.installLocale(locale)

  // 真实宿主里 main 由 ui-layout 的 root 帧声明（keyed / root）；这里用 bench 的
  // 自动帧声明同样的槽形状，再渲染 main 并按键派发。
  await bench.declare({ main: { kind: 'keyed', scope: 'root' } })

  const disposers: (() => void | Promise<void>)[] = []
  onTestFinished(() => {
    for (const dispose of disposers.splice(0).reverse()) dispose()
  })
  act(() => {
    apply({
      slots: bench.slots as never,
      locale: locale as never,
      effect: (register) => {
        const dispose = register()
        if (typeof dispose === 'function') disposers.push(dispose)
      },
      get: () => undefined,
    })
  })

  const view = bench.renderSlot('main', {}, { entryKey: 'agent-atelier' })
  const container = view.container
  await waitFor(() => expect(container.textContent).toContain('智能体工坊'))
  await waitFor(() => expect(container.querySelector('#panel-view-agents')).not.toBeNull())
  return { bench, locale, container, requests }
}

/** 探针条目：状态只初始化一次，切视图只切 hidden 不卸载。 */
let probeMounts = 0
function ProbeEntry({ activeViewId }: { readonly activeViewId: string }): ReactNode {
  const [token] = useState(() => ++probeMounts)
  const [clicks, setClicks] = useState(0)
  return (
    <div id="panel-view-probe" role="tabpanel" aria-labelledby="panel-tab-probe" hidden={activeViewId !== 'probe'}>
      <span data-path="probe-token">{token}</span>
      <button type="button" data-path="probe-inc" onClick={() => setClicks((value) => value + 1)}>
        {clicks}
      </button>
    </div>
  )
}

async function registerProbe(bench: Bench): Promise<void> {
  await act(async () => {
    bench.slots.register(
      { name: 'agentAtelier.views', id: 'probe', order: 50, label: () => 'Probe view' },
      ProbeEntry,
    )
    await bench.flush()
  })
  await waitFor(() => expect(document.querySelector('#panel-tab-probe')).not.toBeNull())
}

describe('agentAtelier.views child slot（jsdom slot bench）', () => {
  it('内置条目首次激活前不渲染：首屏只有当前智能体视图与全部页签', async () => {
    const { container } = await mountPanel()
    const agentsPanel = container.querySelector('#panel-view-agents')
    expect(agentsPanel).not.toBeNull()
    expect(agentsPanel?.getAttribute('role')).toBe('tabpanel')
    expect(agentsPanel?.getAttribute('aria-labelledby')).toBe('panel-tab-agents')
    expect(agentsPanel?.hasAttribute('hidden')).toBe(false)
    for (const tab of ['models', 'prompts', 'history']) {
      expect(container.querySelector(`#panel-view-${tab}`), tab).toBeNull()
    }
    const tabs = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.id)
    expect(tabs).toEqual(['panel-tab-agents', 'panel-tab-models', 'panel-tab-prompts', 'panel-tab-history'])
    expect(container.textContent).toContain('从左侧选择一个智能体开始编辑。')
    expect(container.textContent).not.toContain('（尚无操作）')
  })

  it('激活后切走只切 hidden、不卸载：DOM 节点身份与状态探针都保留', async () => {
    const { bench, container } = await mountPanel()
    await registerProbe(bench)

    const agentsNode = container.querySelector('#panel-view-agents')
    expect(agentsNode).not.toBeNull()

    // 切到历史页：历史页首次激活才挂载
    fireEvent.click(container.querySelector('#panel-tab-history')!)
    const historyNode = container.querySelector('#panel-view-history')
    expect(historyNode).not.toBeNull()
    expect(agentsNode?.hasAttribute('hidden')).toBe(true)
    expect(historyNode?.hasAttribute('hidden')).toBe(false)
    expect(container.querySelector('#panel-view-agents')).toBe(agentsNode)

    // 切到第三方探针页并改内部状态
    fireEvent.click(container.querySelector('#panel-tab-probe')!)
    const probeNode = container.querySelector('#panel-view-probe')
    expect(probeNode?.hasAttribute('hidden')).toBe(false)
    fireEvent.click(probeNode!.querySelector('[data-path="probe-inc"]')!)
    expect(probeNode!.querySelector('[data-path="probe-inc"]')?.textContent).toBe('1')
    expect(probeMounts).toBe(1)

    // 切走再切回：探针与内置视图都没有卸载，状态与节点身份保持
    fireEvent.click(container.querySelector('#panel-tab-agents')!)
    expect(probeNode?.hasAttribute('hidden')).toBe(true)
    expect(probeNode?.isConnected).toBe(true)
    expect(container.querySelector('#panel-view-agents')).toBe(agentsNode)
    expect(container.querySelector('#panel-view-history')).toBe(historyNode)
    expect(historyNode?.hasAttribute('hidden')).toBe(true)
    expect(agentsNode?.hasAttribute('hidden')).toBe(false)

    fireEvent.click(container.querySelector('#panel-tab-probe')!)
    expect(container.querySelector('#panel-view-probe')).toBe(probeNode)
    expect(probeNode!.querySelector('[data-path="probe-inc"]')?.textContent).toBe('1')
    expect(probeMounts).toBe(1)
  })

  it('SegmentedTabs 键盘切换当前视图（←/→/Home/End 自动激活 + 焦点跟随）', async () => {
    const { container } = await mountPanel()
    const agentsTab = container.querySelector('#panel-tab-agents') as HTMLButtonElement
    const modelsTab = container.querySelector('#panel-tab-models') as HTMLButtonElement
    expect(agentsTab.getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(agentsTab, { key: 'ArrowRight' })
    expect(modelsTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(modelsTab)
    await waitFor(() => expect(container.querySelector('#panel-view-models')).not.toBeNull())
    expect(container.querySelector('#panel-view-models')?.hasAttribute('hidden')).toBe(false)
    expect(container.querySelector('#panel-view-agents')?.hasAttribute('hidden')).toBe(true)

    fireEvent.keyDown(modelsTab, { key: 'End' })
    const historyTab = container.querySelector('#panel-tab-history') as HTMLButtonElement
    expect(historyTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(historyTab)
    await waitFor(() => expect(container.querySelector('#panel-view-history')).not.toBeNull())
    expect(container.querySelector('#panel-view-history')?.hasAttribute('hidden')).toBe(false)

    fireEvent.keyDown(historyTab, { key: 'Home' })
    expect(agentsTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(agentsTab)
  })

  it('locale 切换后页签标签与视图文案更新（全局运行时 + 页签来源快照）', async () => {
    const { locale, container } = await mountPanel()
    expect(container.querySelector('#panel-tab-agents')?.textContent).toBe('智能体')
    expect(container.querySelector('#panel-tab-history')?.textContent).toBe('操作历史')
    expect(container.textContent).toContain('从左侧选择一个智能体开始编辑。')

    act(() => { locale.setLocale('en') })
    await waitFor(() => {
      expect(container.querySelector('#panel-tab-agents')?.textContent).toBe('Agents')
    })
    expect(container.querySelector('#panel-tab-models')?.textContent).toBe('Model links')
    expect(container.querySelector('#panel-tab-prompts')?.textContent).toBe('System prompts')
    expect(container.querySelector('#panel-tab-history')?.textContent).toBe('History')
    expect(container.textContent).toContain('Agent Atelier')
    expect(container.textContent).toContain('Select an agent on the left to start editing.')
    expect(container.textContent).not.toContain('智能体')

    act(() => { locale.setLocale('zh') })
    await waitFor(() => {
      expect(container.querySelector('#panel-tab-agents')?.textContent).toBe('智能体')
    })
    expect(container.textContent).toContain('从左侧选择一个智能体开始编辑。')
  })

  it('逐页签请求轨迹：首屏只 /state + /agents；模型关联两项；提示词两项；历史零请求；纯切回零请求', async () => {
    const { container, requests } = await mountPanel()
    const paths = (): string[] => requests.map((request) => request.url.pathname)
    await waitFor(() => expect(paths()).toContain('/agent-atelier/agents'))
    expect([...new Set(paths())].sort()).toEqual(['/agent-atelier/agents', '/agent-atelier/state'])

    const beforeModels = requests.length
    fireEvent.click(container.querySelector('#panel-tab-models')!)
    await waitFor(() => expect(paths()).toContain('/agent-atelier/registry-view'))
    await waitFor(() => expect(paths()).toContain('/agent-atelier/prompt-lineage'))
    expect(paths().slice(beforeModels).sort()).toEqual([
      '/agent-atelier/prompt-lineage',
      '/agent-atelier/registry-view',
    ])

    const beforePrompts = requests.length
    fireEvent.click(container.querySelector('#panel-tab-prompts')!)
    await waitFor(() => expect(paths().slice(beforePrompts)).toContain('/agent-atelier/agents'))
    await waitFor(() => expect(paths().slice(beforePrompts)).toContain('/agent-atelier/prompt-lineage'))
    expect(paths().slice(beforePrompts).sort()).toEqual([
      '/agent-atelier/agents',
      '/agent-atelier/prompt-lineage',
    ])
    for (const pathname of [
      '/agent-atelier/findings',
      '/agent-atelier/assemblies',
      '/agent-atelier/models',
      '/agent-atelier/aliases',
      '/agent-atelier/registry-layers',
      '/agent-atelier/cache',
    ]) {
      expect(paths(), pathname).not.toContain(pathname)
    }

    const beforeHistory = requests.length
    fireEvent.click(container.querySelector('#panel-tab-history')!)
    await waitFor(() => expect(container.querySelector('#panel-view-history')).not.toBeNull())
    expect(requests.length).toBe(beforeHistory)

    const beforeBack = requests.length
    fireEvent.click(container.querySelector('#panel-tab-agents')!)
    await waitFor(() => expect(container.querySelector('#panel-view-agents')?.hasAttribute('hidden')).toBe(false))
    expect(requests.length).toBe(beforeBack)
  })

  it('顾问面板展开才并行读四项诊断，关闭卸载、再开再取，/registry-layers 零请求', async () => {
    const { container, requests } = await mountPanel()
    const paths = (): string[] => requests.map((request) => request.url.pathname)
    const advisorButton = (): HTMLButtonElement | undefined => [...container.querySelectorAll('button')]
      .find((button) => button.textContent === '顾问面板' || button.textContent === '收起顾问面板')
    const before = requests.length
    fireEvent.click(advisorButton()!)
    await waitFor(() => expect(paths().slice(before)).toContain('/agent-atelier/findings'))
    await waitFor(() => expect(paths().slice(before)).toContain('/agent-atelier/assemblies'))
    await waitFor(() => expect(paths().slice(before)).toContain('/agent-atelier/models'))
    await waitFor(() => expect(paths().slice(before)).toContain('/agent-atelier/aliases'))
    expect(paths()).not.toContain('/agent-atelier/registry-layers')
    const findingsCount = paths().filter((path) => path === '/agent-atelier/findings').length

    fireEvent.click(advisorButton()!)
    await waitFor(() => expect(paths().filter((path) => path === '/agent-atelier/findings').length).toBe(findingsCount))
    await waitFor(() => expect(container.textContent).not.toContain('（诊断非阻挡 · 建议不是门禁）'))

    const reopened = requests.length
    fireEvent.click(advisorButton()!)
    await waitFor(() => expect(paths().slice(reopened)).toContain('/agent-atelier/findings'))
    await waitFor(() => expect(container.textContent).toContain('（诊断非阻挡 · 建议不是门禁）'))
  })

  it('手动刷新：当前页签重读自己的清单，不重取隐藏页签；/cache 按当前 cwd', async () => {
    const { container, requests } = await mountPanel()
    const paths = (): string[] => requests.map((request) => request.url.pathname)
    await waitFor(() => expect(paths()).toContain('/agent-atelier/agents'))
    fireEvent.click(container.querySelector('#panel-tab-models')!)
    await waitFor(() => expect(paths()).toContain('/agent-atelier/registry-view'))
    await waitFor(() => expect(paths()).toContain('/agent-atelier/prompt-lineage'))

    const before = requests.length
    fireEvent.click(container.querySelector('button[aria-label="刷新目录"]')!)
    await waitFor(() => expect(requests.slice(before).some((request) => (
      request.url.pathname === '/agent-atelier/cache' && request.method === 'DELETE'
    ))).toBe(true))
    const added = (): readonly { readonly url: URL; readonly method: string }[] => requests.slice(before)
    await waitFor(() => expect(added().some((request) => request.url.pathname === '/agent-atelier/state')).toBe(true))
    await waitFor(() => expect(added().some((request) => request.url.pathname === '/agent-atelier/registry-view')).toBe(true))
    await waitFor(() => expect(added().some((request) => request.url.pathname === '/agent-atelier/prompt-lineage')).toBe(true))
    expect(added().filter((request) => request.url.pathname === '/agent-atelier/agents')).toHaveLength(0)
    const cache = added().find((request) => request.url.pathname === '/agent-atelier/cache')
    expect(cache?.url.searchParams.get('cwd')).toBeNull()
  })
})
