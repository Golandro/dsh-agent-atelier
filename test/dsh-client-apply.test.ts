// @vitest-environment jsdom
/**
 * 注册面、视图条目与页签来源快照的行为锚点（票 #95 / #153 / #155 / #211）。
 *
 * 用一个**照宿主语义写的假 locale 服务**（三参 register + bind + getSnapshot /
 * subscribe + 活动语言切换）和一个假 slots 注册面驱动真的 `apply`：断言——
 * zh 与 en 分别以三参形式注册到同一命名空间；全局译者运行时随 apply 安装、随卸载清理、
 * 重挂载不泄漏；两座注册都不再声明 locale 座位；侧栏标签与内置视图标签 thunk 切语言后
 * 重读就换语言；`main` 声明 `agentAtelier.views` 子槽并经注册面 inject 暴露 useViews；
 * 四个内置条目在 apply 时同步注册；快照源把条目账本 + locale 汇入，条目增删与语言变化
 * 都驱动新快照，第三方条目按元数据出现且未知 id 不崩；#211 起复用注入面渲染
 * `main` 页面组件，端到端验证默认 RPC、调试口 `rest`、无 `remote` 与本地
 * `$mount` 抛错落 REST 四组选面。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { apply, inject } from '../src/dsh/client/index.ts'
import { ATELIER_NS, ATELIER_VIEW_COMPONENTS } from '../src/client/index.ts'
import { ATELIER_VIEW_IDS } from '../src/dsh/client/slot-contracts.ts'
import { useTranslator } from '../src/client/ui-react/translator-runtime.tsx'
import en from '../src/client/locales/en.ts'
import zh from '../src/client/locales/zh.ts'
import { snapshotReadPayloads } from './support/read-responses.ts'

import type { AtelierLocaleFace } from '../src/client/index.ts'
import type { ClientContext } from '../src/dsh/client/index.ts'
import type { AgentControlPageProps, SessionListLike, WorkspaceListLike } from '../src/client/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import type {
  AtelierMainInjected,
  AtelierView,
  AtelierViewsSnapshot,
} from '../src/dsh/client/slot-contracts.ts'
import type { ReactNode } from 'react'

const originalFetch = globalThis.fetch

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  globalThis.sessionStorage.clear()
  globalThis.history.replaceState({}, '', '/')
})

interface FakeLocale extends AtelierLocaleFace {
  setLocale(id: 'zh' | 'en'): void
  active(): 'zh' | 'en'
  registered(): [string, string][]
  subscriberCount(): number
  revision(): number
}

/**
 * The host locale service, reduced to the facts this bundle relies on:
 * three-argument registration, a bind that reads the active locale at call
 * time (stable reference per namespace, like the host), and a revision
 * observable (getSnapshot / subscribe).
 */
function createFakeLocale(): FakeLocale {
  const dicts = new Map<string, Map<string, Record<string, string>>>()
  const calls: [string, string][] = []
  let active: 'zh' | 'en' = 'zh'
  let revision = 1
  let snapshot = { revision }
  const listeners = new Set<() => void>()
  const publish = (): void => {
    revision += 1
    snapshot = { revision }
    for (const listener of [...listeners]) listener()
  }
  const bound = new Map<string, ReturnType<AtelierLocaleFace['bind']>>()
  return {
    register(namespace, locale, dict) {
      calls.push([namespace, locale])
      const perNs = dicts.get(namespace) ?? new Map()
      perNs.set(locale, dict as Record<string, string>)
      dicts.set(namespace, perNs)
      publish()
      return () => {
        const owner = dicts.get(namespace)
        if (owner?.get(locale) === dict) {
          owner.delete(locale)
          publish()
        }
      }
    },
    bind(namespace) {
      let translate = bound.get(namespace)
      if (translate === undefined) {
        const boundFn = (key: string, params?: Record<string, string>): string => {
          const template = dicts.get(namespace)?.get(active)?.[key] ?? key
          if (params === undefined) return template
          return template.replace(/\{(\w+)\}/g, (match, name: string) =>
            (name in params ? String(params[name]) : match))
        }
        translate = boundFn as ReturnType<AtelierLocaleFace['bind']>
        bound.set(namespace, translate!)
      }
      return translate!
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setLocale(id) {
      active = id
      publish()
    },
    active: () => active,
    registered: () => calls,
    subscriberCount: () => listeners.size,
    revision: () => revision,
  }
}

interface RegisteredOptions {
  readonly name: string
  readonly locale?: string
  readonly label?: string | (() => string)
  readonly id?: string
  readonly order?: number
  readonly key?: string
  readonly children?: unknown
  readonly inject?: unknown
}

interface Registered {
  readonly options: RegisteredOptions
  readonly component: unknown
}

interface FakeSlots {
  readonly slots: ClientContext['slots']
  entries(): Registered[]
  viewEntries(): Registered[]
  subscriberCount(key: string): number
  readonly disposed: number
}

function createFakeSlots(): FakeSlots {
  const entries: Registered[] = []
  const listeners = new Map<string, Set<() => void>>()
  let disposed = 0
  const notify = (key: string): void => {
    for (const listener of [...(listeners.get(key) ?? [])]) listener()
  }
  const slots = {
    inject: ((_name: string, register: () => (() => void) | void) => {
      const dispose = register()
      return () => { if (typeof dispose === 'function') dispose() }
    }) as ClientContext['slots']['inject'],
    register: ((options: RegisteredOptions, component: unknown) => {
      const entry: Registered = { options, component }
      entries.push(entry)
      notify(options.name)
      return () => {
        const index = entries.indexOf(entry)
        if (index !== -1) {
          entries.splice(index, 1)
          notify(options.name)
        }
        disposed += 1
      }
    }) as ClientContext['slots']['register'],
    entriesOfSlot: ((key: string) => {
      // list 槽投影：按 order 升序后每个 id 只保留首个（与宿主 list 槽的投影同形）。
      const seen = new Set<string>()
      return [...entries]
        .filter((entry) => entry.options.name === key)
        .sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
        .filter((entry) => {
          const id = entry.options.id
          if (id === undefined || seen.has(id)) return false
          seen.add(id)
          return true
        })
    }) as ClientContext['slots']['entriesOfSlot'],
    subscribe: ((key: string, listener: () => void) => {
      const set = listeners.get(key) ?? new Set()
      set.add(listener)
      listeners.set(key, set)
      return () => { set.delete(listener) }
    }) as ClientContext['slots']['subscribe'],
  }
  return {
    slots,
    entries: () => entries,
    viewEntries: () => entries.filter((entry) => entry.options.name === 'agentAtelier.views'),
    subscriberCount: (key: string) => listeners.get(key)?.size ?? 0,
    get disposed() { return disposed },
  }
}

interface FakeContext extends ClientContext {
  dispose(): void
}

function createContext(locale: AtelierLocaleFace, slots: ClientContext['slots'], remote?: unknown): FakeContext {
  const disposers: (() => void | Promise<void>)[] = []
  return {
    slots,
    locale,
    effect: (register) => {
      const dispose = register()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    get: (name) => name === 'remote' ? remote : undefined,
    dispose: () => { for (const dispose of disposers.splice(0)) void dispose() },
  }
}

function TranslatorProbe(): ReactNode {
  const { t } = useTranslator()
  return h('span', { 'data-path': 'title' }, t('panel.title'))
}

function renderProbe(): string {
  return renderToStaticMarkup(h(TranslatorProbe))
}

function ViewsProbe(props: { readonly useViews: AtelierMainInjected['useViews'] }): ReactNode {
  const views = props.useViews((snapshot: AtelierViewsSnapshot): readonly AtelierView[] => snapshot.views)
  return h(
    'ul',
    { 'data-path': 'views' },
    views.map((view) => h('li', { key: view.id, 'data-id': view.id }, view.label)),
  )
}

function renderViews(useViews: AtelierMainInjected['useViews']): string {
  return renderToStaticMarkup(h(ViewsProbe, { useViews }))
}

function viewLabels(html: string): string[] {
  return [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((match) => match[1] ?? '')
}

function viewIds(html: string): string[] {
  return [...html.matchAll(/<li[^>]*data-id="([^"]*)"/g)].map((match) => match[1] ?? '')
}

function mainEntry(slots: FakeSlots): Registered {
  const entry = slots.entries().find((registered) => registered.options.name === 'main')
  expect(entry, 'main 应注册').toBeDefined()
  return entry!
}

function injectedFace(slots: FakeSlots): AtelierMainInjected {
  const main = mainEntry(slots)
  expect(typeof main.options.inject).toBe('function')
  return (main.options.inject as () => AtelierMainInjected)()
}

function applyWith(locale: FakeLocale): { readonly slots: FakeSlots; readonly context: FakeContext } {
  const slots = createFakeSlots()
  const context = createContext(locale, slots.slots)
  apply(context)
  return { slots, context }
}

const RENDER_STATE: ControlSnapshot = {
  agents: [],
  models: [],
  aliases: [],
  registryLayers: [],
  agentDiagnostics: [],
  aliasDiagnostics: [],
  findings: [],
  assemblies: {},
  scope: { cwd: '/work/alpha', projectRoot: '/work/alpha' },
}

function selectorOver<T>(value: T): (selector: (snapshot: T) => unknown) => unknown {
  return (selector) => selector(value)
}

function renderMain(slots: FakeSlots): ReturnType<typeof render> {
  const main = mainEntry(slots)
  const Component = main.component as (props: AgentControlPageProps) => ReactNode
  const injected = injectedFace(slots)
  const workspaces: WorkspaceListLike = {
    items: [{
      workspaceId: 'ws-alpha',
      path: '/work/alpha',
      title: 'Alpha',
      sessionIds: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }],
    phase: 'ready',
  }
  const sessions: SessionListLike = { byId: {} }
  return render(h(Component, {
    ...injected,
    useWorkspaces: selectorOver(workspaces) as AgentControlPageProps['useWorkspaces'],
    useSessions: selectorOver(sessions) as AgentControlPageProps['useSessions'],
    renderSlot: (() => null) as unknown as AgentControlPageProps['renderSlot'],
  }))
}

function createRpcNamespace(calls: string[]): Record<string, (...args: unknown[]) => Promise<unknown>> {
  const ok = (value: unknown): Promise<unknown> => Promise.resolve({ ok: true, value })
  const payloads = snapshotReadPayloads(RENDER_STATE)
  return {
    snapshot: async (cwd?: unknown) => {
      calls.push(`rpc:snapshot:${typeof cwd === 'string' ? cwd : ''}`)
      return ok({ value: payloads['/agent-atelier/state'], etag: 'b3s:state' })
    },
    registryView: async () => ok({ value: {}, etag: 'b3s:view' }),
    compose: async () => ok({ cwd: null, document: {} }),
    chain: async () => ok({ cwd: null, report: {}, exhausted: false, healthObservation: { state: 'unavailable' } }),
    agentChainReport: async () => ok({ cwd: null, report: {}, exhausted: false, healthObservation: { state: 'unavailable' } }),
    plan: async () => ok({ cwd: null, plan: { entries: [], rejections: [] } }),
    commit: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
    applyRegistryEdit: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
    invalidate: async () => {
      calls.push('rpc:invalidate')
      return ok({ ok: true, scanId: 1 })
    },
    promptPreview: async () => ok({}),
    agentPromptPreview: async () => ok({}),
    promptLineage: async () => ok({ value: payloads['/agent-atelier/prompt-lineage'], etag: 'b3s:lineage' }),
    listAgents: async () => ok(payloads['/agent-atelier/agents']),
    listModels: async () => ok(payloads['/agent-atelier/models']),
    listAliases: async () => ok(payloads['/agent-atelier/aliases']),
    agentDetail: async () => ok(undefined),
    modelDetail: async () => ok(undefined),
    agentChunk: async () => ok(undefined),
    modelChunk: async () => ok(undefined),
    agentChunks: async () => ok([]),
    modelChunks: async () => ok([]),
    findings: async () => ok(payloads['/agent-atelier/findings']),
    assemblies: async () => ok(payloads['/agent-atelier/assemblies']),
    registryLayers: async () => ok(payloads['/agent-atelier/registry-layers']),
    planAgentWrite: async () => ok({ cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } }),
    applyAgentWrite: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
    planGroupSelection: async () => ok({ cwd: null, plan: { base: 'wbase:v1:x', rejections: [] } }),
    applyGroupSelection: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
    applyGroupAvailability: async () => ok({ cwd: null, report: { group: 'g', action: 'open', results: [], digests: [], skipped: [] } }),
    planModelWrite: async () => ok({ cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } }),
    applyModelWrite: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
    planAliasWrite: async () => ok({ cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } }),
    applyAliasWrite: async () => ok({ cwd: null, report: { results: [], digests: [] } }),
  }
}

function remoteWithMount(namespace: unknown, onMount?: () => void, onDispose?: () => void): Record<string, unknown> {
  const remote: Record<string, unknown> = {
    $mount: async () => {
      onMount?.()
      Object.defineProperty(remote, 'agent-atelier', { value: namespace, configurable: true, enumerable: true })
      return async () => {
        onDispose?.()
        delete remote['agent-atelier']
      }
    },
  }
  return remote
}

function stubFetch(): { readonly urls: string[] } {
  const urls: string[] = []
  const payloads = snapshotReadPayloads(RENDER_STATE)
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    urls.push(href)
    const pathname = new URL(href, 'http://atelier.test/').pathname
    return {
      ok: true,
      status: 200,
      headers: new Headers({ etag: '"b3s:state"' }),
      text: async () => JSON.stringify(payloads[pathname] ?? {}),
    } as unknown as Response
  }) as typeof fetch
  return { urls }
}

function installResizeObserver(): void {
  const g = globalThis as unknown as Record<string, unknown>
  g.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

describe('注册面', () => {
  it('inject 同时等待 slots 与 locale（#90 探针一：cordis 按服务等待）', () => {
    expect([...inject]).toEqual(['slots', 'locale'])
  })

  it('main 与侧栏行都不再声明 locale 座位；侧栏行靠 label thunk 取文案', () => {
    const { slots } = applyWith(createFakeLocale())
    const registered = slots.entries()
    expect(registered[0]?.options.name).toBe('sidebar.panellist')
    expect(registered[0]?.options.locale).toBeUndefined()
    expect(registered[0]?.options.id).toBe('agent-atelier')
    expect(registered[0]?.options.order).toBe(5)
    expect(typeof registered[0]?.options.label).toBe('function')
    const main = mainEntry(slots)
    expect(main.options.locale).toBeUndefined()
    expect(main.options.key).toBe('agent-atelier')
  })

  it('main 声明 agentAtelier.views 子槽，并经注册面 inject 暴露 useViews（不注入 scope）', () => {
    const { slots } = applyWith(createFakeLocale())
    const main = mainEntry(slots)
    expect(main.options.children).toEqual({
      'agentAtelier.views': { kind: 'list', scope: 'root' },
    })
    const injected = injectedFace(slots)
    expect(Object.keys(injected)).toEqual(['useViews', 'controlClient'])
    expect(typeof injected.useViews).toBe('function')
    expect(typeof injected.controlClient?.snapshot).toBe('function')
  })

  it('无 remote 服务时连接器正常激活，main 注入面拿到 REST 客户端', async () => {
    const slots = createFakeSlots()
    const context = createContext(createFakeLocale(), slots.slots)
    const calls: string[] = []
    const originalFetch = globalThis.fetch
    const snapshot = {
      agents: [], models: [], aliases: [], registryLayers: [], agentDiagnostics: [],
      aliasDiagnostics: [], findings: [], assemblies: {}, scope: { cwd: null, projectRoot: null },
    }
    const payloads = snapshotReadPayloads(snapshot)
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push(href)
      const pathname = new URL(href, 'http://atelier.test/').pathname
      return { ok: true, status: 200, text: async () => JSON.stringify(payloads[pathname] ?? {}) } as unknown as Response
    }) as typeof fetch
    try {
      await apply(context)
      const client = injectedFace(slots).controlClient
      expect(client).toBeDefined()
      await expect(client!.snapshot()).resolves.toEqual(snapshot)
      expect(calls).toHaveLength(8)
      expect(new URL(calls[0]!, 'http://atelier.test/').pathname).toBe('/agent-atelier/state')
      expect(new Set(calls.map((call) => new URL(call, 'http://atelier.test/').pathname))).toEqual(new Set([
        '/agent-atelier/state',
        '/agent-atelier/agents',
        '/agent-atelier/models',
        '/agent-atelier/aliases',
        '/agent-atelier/findings',
        '/agent-atelier/assemblies',
        '/agent-atelier/registry-layers',
        '/agent-atelier/prompt-lineage',
      ]))
    } finally {
      globalThis.fetch = originalFetch
      context.dispose()
    }
  })

  it('remote 在场时按调试口选择 RPC 并挂载贡献', async () => {
    const slots = createFakeSlots()
    let mounted: unknown
    let disposed = false
    const snapshot = {
      agents: [], models: [], aliases: [], registryLayers: [], agentDiagnostics: [],
      aliasDiagnostics: [], findings: [], assemblies: {}, scope: { cwd: null, projectRoot: null },
    }
    const payloads = snapshotReadPayloads(snapshot)
    const namespace = {
      snapshot: async () => ({ ok: true, value: { value: payloads['/agent-atelier/state'], etag: 'b3s:state' } }),
      registryView: async () => ({ ok: true, value: { value: {}, etag: 'b3s:view' } }),
      compose: async () => ({ ok: true, value: { cwd: null, document: {} } }),
      chain: async () => ({ ok: true, value: { cwd: null, report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } }),
      agentChainReport: async () => ({ ok: true, value: { cwd: null, report: {}, exhausted: false, healthObservation: { state: 'unavailable' } } }),
      plan: async () => ({ ok: true, value: { cwd: null, plan: { entries: [], rejections: [] } } }),
      commit: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
      applyRegistryEdit: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
      invalidate: async () => ({ ok: true, value: { ok: true, scanId: 1 } }),
      promptPreview: async () => ({ ok: true, value: {} }),
      agentPromptPreview: async () => ({ ok: true, value: {} }),
      promptLineage: async () => ({ ok: true, value: { value: payloads['/agent-atelier/prompt-lineage'], etag: 'b3s:lineage' } }),
      listAgents: async () => ({ ok: true, value: payloads['/agent-atelier/agents'] }),
      listModels: async () => ({ ok: true, value: payloads['/agent-atelier/models'] }),
      listAliases: async () => ({ ok: true, value: payloads['/agent-atelier/aliases'] }),
      agentDetail: async () => ({ ok: true, value: undefined }),
      modelDetail: async () => ({ ok: true, value: undefined }),
      agentChunk: async () => ({ ok: true, value: undefined }),
      modelChunk: async () => ({ ok: true, value: undefined }),
      agentChunks: async () => ({ ok: true, value: [] }),
      modelChunks: async () => ({ ok: true, value: [] }),
      findings: async () => ({ ok: true, value: payloads['/agent-atelier/findings'] }),
      assemblies: async () => ({ ok: true, value: payloads['/agent-atelier/assemblies'] }),
      registryLayers: async () => ({ ok: true, value: payloads['/agent-atelier/registry-layers'] }),
      planAgentWrite: async () => ({ ok: true, value: { cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } } }),
      applyAgentWrite: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
      planGroupSelection: async () => ({ ok: true, value: { cwd: null, plan: { base: 'wbase:v1:x', rejections: [] } } }),
      applyGroupSelection: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
      applyGroupAvailability: async () => ({ ok: true, value: { cwd: null, report: { group: 'g', action: 'open', results: [], digests: [], skipped: [] } } }),
      planModelWrite: async () => ({ ok: true, value: { cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } } }),
      applyModelWrite: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
      planAliasWrite: async () => ({ ok: true, value: { cwd: null, plan: { entries: [], rejections: [], base: 'wbase:v1:test' } } }),
      applyAliasWrite: async () => ({ ok: true, value: { cwd: null, report: { results: [], digests: [] } } }),
    }
    const remote: Record<string, unknown> = {
      $mount: async (contribution: unknown) => {
        mounted = contribution
        Object.defineProperty(remote, 'agent-atelier', { value: namespace, configurable: true, enumerable: true })
        return async () => {
          disposed = true
          delete remote['agent-atelier']
        }
      },
    }
    const context = createContext(createFakeLocale(), slots.slots, remote)
    await apply(context, { surface: 'rpc' })
    expect(mounted).toBeDefined()
    const client = injectedFace(slots).controlClient
    await expect(client!.snapshot()).resolves.toEqual(snapshot)
    context.dispose()
    await Promise.resolve()
    expect(disposed).toBe(true)
  })

  it('字典以三参形式分别注册 zh 与 en（两参重载在甲路线下不可用）', () => {
    const locale = createFakeLocale()
    applyWith(locale)
    expect(locale.registered()).toEqual([[ATELIER_NS, 'zh'], [ATELIER_NS, 'en']])
  })

  it('侧栏标签是 thunk：切语言后重读就换语言（不刷新、不重注册）', () => {
    const locale = createFakeLocale()
    const { slots } = applyWith(locale)
    const label = slots.entries()[0]?.options.label
    expect(typeof label).toBe('function')
    const read = label as () => string
    expect(read()).toBe(zh['panel.title'])
    locale.setLocale('en')
    expect(read()).toBe(en['panel.title'])
    locale.setLocale('zh')
    expect(read()).toBe(zh['panel.title'])
  })

  it('apply 安装全局译者运行时：渲染取当前语言，按 locale revision 更新', () => {
    const locale = createFakeLocale()
    applyWith(locale)
    expect(renderProbe()).toContain(zh['panel.title'])
    locale.setLocale('en')
    expect(renderProbe()).toContain(en['panel.title'])
    locale.setLocale('zh')
    expect(renderProbe()).toContain(zh['panel.title'])
  })

  it('卸载清理运行时与视图源订阅；插件重挂载不泄漏', () => {
    const locale = createFakeLocale()
    const firstSlots = createFakeSlots()
    const first = createContext(locale, firstSlots.slots)
    apply(first)
    expect(locale.subscriberCount()).toBe(2)
    expect(firstSlots.subscriberCount('agentAtelier.views')).toBe(1)
    first.dispose()
    expect(locale.subscriberCount()).toBe(0)
    expect(firstSlots.subscriberCount('agentAtelier.views')).toBe(0)

    const secondSlots = createFakeSlots()
    const second = createContext(locale, secondSlots.slots)
    apply(second)
    expect(locale.subscriberCount()).toBe(2)
    expect(firstSlots.subscriberCount('agentAtelier.views')).toBe(0)
    expect(renderProbe()).toContain(zh['panel.title'])
    second.dispose()
    expect(locale.subscriberCount()).toBe(0)
  })
})

describe('内置视图条目', () => {
  it('apply 时同步注册四个轻量条目：id、order 与页签顺序', () => {
    const { slots } = applyWith(createFakeLocale())
    const entries = slots.viewEntries()
    expect(entries.map((entry) => entry.options.id)).toEqual([...ATELIER_VIEW_IDS])
    const orders = entries.map((entry) => entry.options.order ?? 0)
    expect(orders).toEqual([10, 20, 30, 40])
    for (const entry of entries) expect(typeof entry.component).toBe('function')
    expect(Object.keys(ATELIER_VIEW_COMPONENTS)).toEqual([...ATELIER_VIEW_IDS])
    for (const id of ATELIER_VIEW_IDS) expect(typeof ATELIER_VIEW_COMPONENTS[id]).toBe('function')
  })

  it('每个条目带 label thunk：切语言后重读就换语言', () => {
    const locale = createFakeLocale()
    const { slots } = applyWith(locale)
    const entries = slots.viewEntries()
    const keys = {
      agents: 'panel.tab.agents',
      models: 'panel.tab.models',
      prompts: 'panel.tab.prompts',
      history: 'panel.tab.history',
    } as const
    for (const entry of entries) {
      const label = entry.options.label
      expect(typeof label).toBe('function')
      const read = label as () => string
      const key = keys[entry.options.id as keyof typeof keys]
      expect(read()).toBe(zh[key])
      locale.setLocale('en')
      expect(read()).toBe(en[key])
      locale.setLocale('zh')
      expect(read()).toBe(zh[key])
    }
  })
})

describe('页签来源快照（useViews）', () => {
  it('从条目账本投影视图：id、顺序与当前语言标签', () => {
    const { slots } = applyWith(createFakeLocale())
    const html = renderViews(injectedFace(slots).useViews)
    expect(viewIds(html)).toEqual(['agents', 'models', 'prompts', 'history'])
    expect(viewLabels(html)).toEqual([
      zh['panel.tab.agents'],
      zh['panel.tab.models'],
      zh['panel.tab.prompts'],
      zh['panel.tab.history'],
    ])
  })

  it('语言切换后快照重算标签（不重建条目、不刷新页面）', () => {
    const locale = createFakeLocale()
    const { slots } = applyWith(locale)
    const useViews = injectedFace(slots).useViews
    expect(viewLabels(renderViews(useViews))[0]).toBe(zh['panel.tab.agents'])
    locale.setLocale('en')
    expect(viewLabels(renderViews(useViews))).toEqual([
      en['panel.tab.agents'],
      en['panel.tab.models'],
      en['panel.tab.prompts'],
      en['panel.tab.history'],
    ])
    locale.setLocale('zh')
    expect(viewLabels(renderViews(useViews))[0]).toBe(zh['panel.tab.agents'])
  })

  it('第三方条目按元数据进入页签：order 排序、label thunk、缺 label 回退 id、未知 id 不崩', () => {
    const locale = createFakeLocale()
    const { slots } = applyWith(locale)
    const useViews = injectedFace(slots).useViews
    const disposeProbe = slots.slots.register(
      {
        name: 'agentAtelier.views',
        id: 'third-party-view',
        order: 25,
        label: () => (locale.active() === 'en' ? 'Probe view' : '探针视图'),
      },
      () => null,
    )
    const disposeUnlabelled = slots.slots.register(
      { name: 'agentAtelier.views', id: 'unlabelled-view', order: 26 },
      () => null,
    )
    const html = renderViews(useViews)
    expect(viewIds(html)).toEqual(['agents', 'models', 'third-party-view', 'unlabelled-view', 'prompts', 'history'])
    expect(viewLabels(html)).toEqual([
      zh['panel.tab.agents'],
      zh['panel.tab.models'],
      '探针视图',
      'unlabelled-view',
      zh['panel.tab.prompts'],
      zh['panel.tab.history'],
    ])
    locale.setLocale('en')
    expect(viewLabels(renderViews(useViews))[2]).toBe('Probe view')
    disposeProbe()
    disposeUnlabelled()
    expect(viewIds(renderViews(useViews))).toEqual(['agents', 'models', 'prompts', 'history'])
  })

  it('快照引用在无变化时稳定：同一份快照重复读取身份不变', () => {
    const { slots } = applyWith(createFakeLocale())
    const useViews = injectedFace(slots).useViews
    const snapshots: AtelierViewsSnapshot[] = []
    function Probe(): ReactNode {
      const snapshot = useViews((value: AtelierViewsSnapshot) => value)
      snapshots.push(snapshot)
      return h('span', null, snapshot.views.length)
    }
    const first = renderToStaticMarkup(h(Probe))
    const second = renderToStaticMarkup(h(Probe))
    expect(first).toBe('<span>4</span>')
    expect(second).toBe('<span>4</span>')
    expect(snapshots).toHaveLength(2)
    expect(snapshots[0]).toBe(snapshots[1])
  })
})

describe('页面消费连接器选出的 controlClient 座位', () => {
  it('默认 RPC：页面首帧快照与刷新都走 RPC 适配器，且不发 HTTP 请求', async () => {
    installResizeObserver()
    const calls: string[] = []
    const slots = createFakeSlots()
    const remote = remoteWithMount(createRpcNamespace(calls))
    const context = createContext(createFakeLocale(), slots.slots, remote)
    let fetchCalls = 0
    globalThis.fetch = (async () => {
      fetchCalls += 1
      throw new Error('HTTP fallback must not be used when the RPC seat is mounted')
    }) as typeof fetch
    try {
      await apply(context)
      const view = renderMain(slots)
      await waitFor(() => expect(calls).toContain('rpc:snapshot:/work/alpha'))
      expect(fetchCalls).toBe(0)
      expect(view.container.textContent).toContain(zh['panel.title'])

      fireEvent.click(view.getByRole('button', { name: zh['panel.refresh.label'] }))
      await waitFor(() => expect(calls).toContain('rpc:invalidate'))
      await waitFor(() => expect(calls.filter((call) => call === 'rpc:snapshot:/work/alpha').length).toBeGreaterThan(1))
      expect(fetchCalls).toBe(0)
    } finally {
      cleanup()
      context.dispose()
    }
  })

  it('调试口 rest：URL 参数压过 config 且不触发 $mount，页面走 REST', async () => {
    installResizeObserver()
    globalThis.history.replaceState({}, '', '/?agentAtelierSurface=rest')
    const { urls } = stubFetch()
    let mountCalls = 0
    const slots = createFakeSlots()
    const remote = remoteWithMount(createRpcNamespace([]), () => { mountCalls += 1 })
    const context = createContext(createFakeLocale(), slots.slots, remote)
    try {
      await apply(context, { surface: 'rpc' })
      const view = renderMain(slots)
      await waitFor(() => expect(urls.length).toBeGreaterThan(0))
      expect(mountCalls).toBe(0)
      const url = new URL(urls[0]!, 'http://atelier.test/')
      expect(url.pathname).toBe('/agent-atelier/state')
      expect(url.searchParams.get('cwd')).toBe('/work/alpha')
      expect(view.container.textContent).toContain(zh['panel.title'])
    } finally {
      cleanup()
      context.dispose()
    }
  })

  it('config rest：即使 remote 在场也不触发 $mount，页面走 REST', async () => {
    installResizeObserver()
    const { urls } = stubFetch()
    let mountCalls = 0
    const slots = createFakeSlots()
    const remote = remoteWithMount(createRpcNamespace([]), () => { mountCalls += 1 })
    const context = createContext(createFakeLocale(), slots.slots, remote)
    try {
      await apply(context, { surface: 'rest' })
      renderMain(slots)
      await waitFor(() => expect(urls.length).toBeGreaterThan(0))
      expect(mountCalls).toBe(0)
      const url = new URL(urls[0]!, 'http://atelier.test/')
      expect(url.pathname).toBe('/agent-atelier/state')
      expect(url.searchParams.get('cwd')).toBe('/work/alpha')
    } finally {
      cleanup()
      context.dispose()
    }
  })

  it('无 remote：连接器同步落 REST，页面首帧快照带 cwd', async () => {
    installResizeObserver()
    const { urls } = stubFetch()
    const slots = createFakeSlots()
    const context = createContext(createFakeLocale(), slots.slots)
    try {
      await apply(context)
      const view = renderMain(slots)
      await waitFor(() => expect(urls.length).toBeGreaterThan(0))
      const url = new URL(urls[0]!, 'http://atelier.test/')
      expect(url.pathname).toBe('/agent-atelier/state')
      expect(url.searchParams.get('cwd')).toBe('/work/alpha')
      expect(view.container.textContent).toContain(zh['panel.title'])
    } finally {
      cleanup()
      context.dispose()
    }
  })

  it('本地 $mount 抛错：apply 照常完成注册，页面回退 REST 并可渲染自救', async () => {
    installResizeObserver()
    const { urls } = stubFetch()
    const slots = createFakeSlots()
    const remote = {
      $mount: async () => { throw new Error('local mount failed') },
    }
    const context = createContext(createFakeLocale(), slots.slots, remote)
    try {
      await expect(apply(context)).resolves.toBeUndefined()
      expect(slots.entries().some((entry) => entry.options.name === 'main')).toBe(true)
      const view = renderMain(slots)
      await waitFor(() => expect(urls.length).toBeGreaterThan(0))
      const url = new URL(urls[0]!, 'http://atelier.test/')
      expect(url.pathname).toBe('/agent-atelier/state')
      expect(url.searchParams.get('cwd')).toBe('/work/alpha')
      expect(view.container.textContent).toContain(zh['panel.title'])
    } finally {
      cleanup()
      context.dispose()
    }
  })
})
