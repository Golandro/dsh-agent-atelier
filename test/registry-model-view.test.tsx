// @vitest-environment jsdom
/**
 * #196 模型关联 chunk 的异步读面行为：服务端投影请求可中止，旧响应不得
 * 覆盖新查询；失败可重试；过滤隐藏选中行用已见行缓存保详情，写后重取。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { ModelRegistryView } from '../src/client/chunks/registry/model-links.tsx'
import { viewOfSnapshot } from './support/registry-view.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { testT } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'

import type {
  ControlSnapshot,
  RegistryView,
  RegistryViewQuery,
} from '../src/control/index.ts'
import type { RegistryViewReadOptions, RegistryViewReadResult, RegistryWriteOutcome } from '../src/dsh/client/chunk-contracts.ts'
import type { ReactNode } from 'react'

const testGlobals = globalThis as unknown as Record<string, unknown>
testGlobals.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof HTMLElement !== 'undefined') {
  (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView ??= () => {}
}

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'

function snapshot(): ControlSnapshot {
  return {
    agents: [],
    models: [
      { modelName: 'fast', provider: 'acme', model: 'chat', available: true, source: 'project-dsh', path: PROJECT_PATH },
      { modelName: 'one', provider: 'acme', model: 'one', available: true, source: 'project-dsh', path: PROJECT_PATH },
      { modelName: 'two', provider: 'acme', model: 'two', available: true, source: 'project-dsh', path: PROJECT_PATH },
    ],
    aliases: [
      { alias: 'one', targets: ['one'], source: 'project-dsh', path: PROJECT_PATH },
      { alias: 'two', targets: ['two'], source: 'project-dsh', path: PROJECT_PATH },
    ],
    registryLayers: [{
      source: 'project-dsh',
      path: PROJECT_PATH,
      fileExists: true,
      models: [
        { modelName: 'fast', provider: 'acme', model: 'chat', available: true },
        { modelName: 'one', provider: 'acme', model: 'one', available: true },
        { modelName: 'two', provider: 'acme', model: 'two', available: true },
      ],
      aliases: [
        { alias: 'one', targets: ['one'] },
        { alias: 'two', targets: ['two'] },
      ],
    }],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

function viewOf(text = ''): RegistryView {
  return viewOfSnapshot(snapshot(), { space: 'merged', kind: 'alias', text })
}

function modelViewOf(text = ''): RegistryView {
  return viewOfSnapshot(snapshot(), { space: 'merged', kind: 'model', text })
}

function snapshotWith(available: boolean, cwd = '/work'): ControlSnapshot {
  const base = snapshot()
  const models = base.models.map((model) => model.modelName === 'one' ? { ...model, available } : model)
  const registryLayers = base.registryLayers.map((layer) => ({
    ...layer,
    models: layer.models.map((model) => model.modelName === 'one' ? { ...model, available } : model),
  }))
  return {
    ...base,
    models,
    registryLayers,
    scope: { cwd, projectRoot: cwd },
  }
}

interface DeferredCall {
  readonly query: RegistryViewQuery
  readonly options: RegistryViewReadOptions | undefined
  readonly signal: AbortSignal | undefined
  resolve(view: RegistryView): void
  resolveResult(result: RegistryViewReadResult): void
  reject(error: unknown): void
}

/** A handler whose promises resolve manually; the options (signal / ifNoneMatch) are recorded, not auto-rejected. */
function deferredHandler(calls: DeferredCall[]) {
  return (query: RegistryViewQuery, options?: RegistryViewReadOptions): Promise<RegistryViewReadResult> =>
    new Promise<RegistryViewReadResult>((resolve, reject) => {
      calls.push({
        query,
        options,
        signal: options?.signal,
        resolve: (view: RegistryView) => resolve({ kind: 'fresh', view }),
        resolveResult: resolve,
        reject,
      })
    })
}

afterEach(() => {
  cleanup()
})

describe('ModelRegistryView 异步投影读面', () => {
  it('切换查询会中止旧请求，迟到响应不能覆盖新结果', async () => {
    const calls: DeferredCall[] = []
    const view = render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: deferredHandler(calls),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0]?.resolve(viewOf('')) })

    const input = view.container.querySelector<HTMLInputElement>('input[type="search"]')
    if (input === null) throw new Error('search input is missing')
    fireEvent.change(input, { target: { value: 'one' } })
    await waitFor(() => expect(calls).toHaveLength(2))
    fireEvent.change(input, { target: { value: 'two' } })
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[1]?.query.text).toBe('one')
    expect(calls[2]?.query.text).toBe('two')
    expect(calls[1]?.signal?.aborted).toBe(true)

    await act(async () => { calls[2]?.resolve(viewOf('two')) })
    await waitFor(() => expect(view.container.querySelector('[data-model-row="alias:merged:two"]')).not.toBeNull())
    expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).toBeNull()

    // Late answer from the superseded query: must be ignored even if it resolves.
    await act(async () => { calls[1]?.resolve(viewOf('one')) })
    expect(view.container.querySelector('[data-model-row="alias:merged:two"]')).not.toBeNull()
    expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).toBeNull()
  })

  it('投影读取失败时显示错误与重试，重试成功后恢复列表', async () => {
    const calls: DeferredCall[] = []
    render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: deferredHandler(calls),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0]?.reject(new Error('boom')) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('模型关联读取失败：boom'))

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    await act(async () => { calls[1]?.resolve(viewOf('')) })
    await waitFor(() => expect(document.querySelector('[data-model-row="alias:merged:one"]')).not.toBeNull())
  })

  it('项目 → 合并回退读服务端投影可用性，不按快照 scope 预判', async () => {
    const withProject = snapshot()
    const withoutProject: ControlSnapshot = {
      ...withProject,
      scope: { cwd: '/work', projectRoot: null },
    }
    const calls: DeferredCall[] = []
    const view = render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: deferredHandler(calls),
      onPromptLineage: async () => lineageOfSnapshot(withProject),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.query.space).toBe('merged')
    await act(async () => { calls[0]?.resolve(viewOfSnapshot(withProject, { space: 'merged', kind: 'alias' })) })

    fireEvent.click(view.getByRole('tab', { name: testT('registry.space.project') }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]?.query.space).toBe('project')
    // 服务端投影说项目空间不可用（scope.projectRoot 解析为 null）。
    await act(async () => {
      calls[1]?.resolve(viewOfSnapshot(withoutProject, { space: 'project', kind: 'alias' }))
    })
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2]?.query.space).toBe('merged')
    await act(async () => {
      calls[2]?.resolve(viewOfSnapshot(withoutProject, { space: 'merged', kind: 'alias' }))
    })
    await waitFor(() => expect(view.container.textContent).toContain('已显示合并视图。'))
  })

  it('模型详情提示词来自服务端继承投影（onPromptLineage）', async () => {
    const base = snapshot()
    const withPrompt: ControlSnapshot = {
      ...base,
      models: base.models.map((model) => model.modelName === 'fast' ? { ...model, sysPrompt: 'Be terse.' } : model),
    }
    const calls: DeferredCall[] = []
    const view = render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: deferredHandler(calls),
      onPromptLineage: async () => lineageOfSnapshot(withPrompt),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0]?.resolve(viewOf('')) })
    fireEvent.click(view.getByRole('tab', { name: testT('registry.kind.model') }))
    await waitFor(() => expect(calls).toHaveLength(2))
    await act(async () => { calls[1]?.resolve(modelViewOf('')) })
    const fastRow = view.container.querySelector<HTMLButtonElement>('[data-model-row="model:merged:fast"]')
    if (fastRow === null) throw new Error('model row fast is missing')
    fireEvent.click(fastRow)
    await waitFor(() => expect(view.container.querySelector('[data-model-prompt="fast"]')?.textContent).toBe('Be terse.'))
  })

  it('过滤隐藏选中行时用已见行缓存保住详情，写后刷新信号变化触发重取', async () => {
    const nextSnapshot = snapshotWith(false)
    const calls: DeferredCall[] = []
    const handler = deferredHandler(calls)

    function Harness(): ReactNode {
      const [refreshKey, setRefreshKey] = useState(0)
      return createElement(ModelRegistryView, {
        t: testT,
        refreshKey,
        onRegistryView: handler,
        onRegistryWrite: async (): Promise<RegistryWriteOutcome> => {
          setRefreshKey((value) => value + 1)
          return {
            status: 'ok',
            changedCount: 1,
            rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }],
          }
        },
      })
    }

    const view = render(createElement(Harness))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0]?.resolve(viewOf('')) })

    fireEvent.click(screen.getByRole('tab', { name: '模型条目' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]?.query).toMatchObject({ space: 'merged', kind: 'model', text: '' })
    await act(async () => { calls[1]?.resolve(modelViewOf('')) })

    const oneRow = view.container.querySelector<HTMLButtonElement>('[data-model-row="model:merged:one"]')
    if (oneRow === null) throw new Error('row one is missing')
    fireEvent.click(oneRow)

    const input = view.container.querySelector<HTMLInputElement>('input[type="search"]')
    if (input === null) throw new Error('search input is missing')
    fireEvent.change(input, { target: { value: 'two' } })
    await waitFor(() => expect(calls).toHaveLength(3))
    await act(async () => { calls[2]?.resolve(modelViewOf('two')) })
    await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:two"]')).not.toBeNull())
    // The selected row is filtered out, but its detail survives from the seen-row cache.
    expect(view.container.querySelector('.model-detail-name')?.textContent).toBe('one')

    const toggle = screen.getByRole('switch', { name: /本条 available 开关 one/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(calls).toHaveLength(5))
    expect(calls[3]?.query).toMatchObject({ space: 'merged', kind: 'model', text: 'two' })
    const refresh = calls.slice(3).find((call) => call.query.text === 'one')
    expect(refresh?.query).toMatchObject({
      space: 'merged',
      kind: 'model',
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    })
    await act(async () => { calls[3]?.resolve(viewOfSnapshot(nextSnapshot, { space: 'merged', kind: 'model', text: 'two' })) })
    await act(async () => { refresh?.resolve(viewOfSnapshot(nextSnapshot, { space: 'merged', kind: 'model', text: 'one' })) })
    await waitFor(() => expect(
      screen.getByRole('switch', { name: /本条 available 开关 one/ }).getAttribute('aria-checked'),
    ).toBe('false'))
    expect(view.container.querySelector('.model-detail-name')?.textContent).toBe('one')
  })

  it('切换工作空间（handler / cwd）时已见行缓存不串用', async () => {
    const callsA: DeferredCall[] = []
    const callsB: DeferredCall[] = []
    const view = render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: deferredHandler(callsA),
    }))
    await waitFor(() => expect(callsA).toHaveLength(1))
    await act(async () => { callsA[0]?.resolve(viewOf('')) })

    fireEvent.click(screen.getByRole('tab', { name: '模型条目' }))
    await waitFor(() => expect(callsA).toHaveLength(2))
    await act(async () => { callsA[1]?.resolve(modelViewOf('')) })

    const oneRow = view.container.querySelector<HTMLButtonElement>('[data-model-row="model:merged:one"]')
    if (oneRow === null) throw new Error('row one is missing')
    fireEvent.click(oneRow)
    const input = view.container.querySelector<HTMLInputElement>('input[type="search"]')
    if (input === null) throw new Error('search input is missing')
    fireEvent.change(input, { target: { value: 'two' } })
    await waitFor(() => expect(callsA).toHaveLength(3))
    await act(async () => { callsA[2]?.resolve(modelViewOf('two')) })
    await waitFor(() => expect(view.container.querySelector('.model-detail-name')?.textContent).toBe('one'))

    const otherSnapshot = snapshotWith(true, '/other')
    view.rerender(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 1,
      onRegistryView: deferredHandler(callsB),
    }))
    await waitFor(() => expect(callsB).toHaveLength(1))
    await act(async () => {
      callsB[0]?.resolve(viewOfSnapshot(otherSnapshot, { space: 'merged', kind: 'model', text: 'two' }))
    })
    await waitFor(() => expect(view.container.querySelector('.model-detail-name')?.textContent).toBe('two'))
  })

  it('首次激活并行读 registry-view 与 prompt-lineage；别名链报告按显式选中才读', async () => {
    const calls: string[] = []
    const withAgent = {
      ...snapshot(),
      agents: [{
        agentName: 'alpha',
        name: 'Alpha',
        description: '',
        body: '',
        digests: TEST_DIGESTS,
        modelOrder: ['one'],
        source: 'project-dsh',
        origin: 'user',
        providerId: 'fs',
        extra: {},
        path: '/work/.dsh/agents/alpha/alpha.agent.md',
      }],
    } as ControlSnapshot
    const view = render(createElement(ModelRegistryView, {
      t: testT,
      refreshKey: 0,
      onRegistryView: async () => {
        calls.push('registry-view')
        return { kind: 'fresh' as const, view: viewOfSnapshot(withAgent, { space: 'merged', kind: 'alias' }), etag: 'tok-1' }
      },
      onPromptLineage: async () => {
        calls.push('prompt-lineage')
        return lineageOfSnapshot(withAgent)
      },
      onChainReport: async () => {
        calls.push('chain-report')
        return { report: { aliasChain: [], rawFallbackUsed: false, candidates: [], selectedBy: 'none', effortSource: 'none' }, exhausted: false, healthObservation: { state: 'unavailable' } } as never
      },
    }))
    await waitFor(() => expect(calls).toContain('registry-view'))
    await waitFor(() => expect(calls).toContain('prompt-lineage'))
    await waitFor(() => expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).not.toBeNull())
    expect(calls).not.toContain('chain-report')

    fireEvent.click(view.container.querySelector('[data-model-row="alias:merged:one"]')!)
    await waitFor(() => expect(calls).toContain('chain-report'))
  })
})
