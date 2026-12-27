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
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'

import { apply } from '../src/dsh/client/index.ts'
import { hostRequire, installSlotBenchRuntime } from './support/client-host.ts'
import { snapshotReadPayloads } from './support/read-responses.ts'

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
async function mountPanel(): Promise<{ readonly bench: Bench; readonly locale: LocaleFace; readonly container: HTMLElement }> {
  const payloads = snapshotReadPayloads(EMPTY_SNAPSHOT)
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://atelier.test/').pathname
    return {
      ok: true,
      status: 200,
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
  return { bench, locale, container }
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
  it('main 声明子槽、四个内置条目经真实 renderer 同时挂载，只有当前视图可见', async () => {
    const { container } = await mountPanel()
    for (const tab of ['agents', 'models', 'prompts', 'history']) {
      const panel = container.querySelector(`#panel-view-${tab}`)
      expect(panel, tab).not.toBeNull()
      expect(panel?.getAttribute('role')).toBe('tabpanel')
      expect(panel?.getAttribute('aria-labelledby')).toBe(`panel-tab-${tab}`)
      if (tab === 'agents') expect(panel?.hasAttribute('hidden')).toBe(false)
      else expect(panel?.hasAttribute('hidden')).toBe(true)
    }
    const tabs = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.id)
    expect(tabs).toEqual(['panel-tab-agents', 'panel-tab-models', 'panel-tab-prompts', 'panel-tab-history'])
    // 隐藏视图内容照样渲染（常驻证据）：操作历史空态与智能体占位都在。
    expect(container.textContent).toContain('（尚无操作）')
    expect(container.textContent).toContain('从左侧选择一个智能体开始编辑。')
  })

  it('切 activeViewId 只切 hidden、不卸载：DOM 节点身份与状态探针都保留', async () => {
    const { bench, container } = await mountPanel()
    await registerProbe(bench)

    const agentsNode = container.querySelector('#panel-view-agents')
    const historyNode = container.querySelector('#panel-view-history')
    expect(agentsNode).not.toBeNull()
    expect(historyNode).not.toBeNull()

    // 切到历史页
    fireEvent.click(container.querySelector('#panel-tab-history')!)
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
    expect(container.querySelector('#panel-view-models')?.hasAttribute('hidden')).toBe(false)
    expect(container.querySelector('#panel-view-agents')?.hasAttribute('hidden')).toBe(true)

    fireEvent.keyDown(modelsTab, { key: 'End' })
    const historyTab = container.querySelector('#panel-tab-history') as HTMLButtonElement
    expect(historyTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(historyTab)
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
})
