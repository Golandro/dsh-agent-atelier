// @vitest-environment jsdom
/**
 * #269 组可用性客户端迁移：GroupSection 整组开关（只提交 group + action）、
 * 统一写反馈（成功 / skipped / unchanged / 计划拒绝 / 写失败）与写后异步条件回读
 * （etag 相同不动视图、token 变才替换、无 etag 降级一次无条件重取、不重试）。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ModelRegistryView } from '../src/client/chunks/registry/model-links.tsx'
import { ControlClientError } from '../src/control/index.ts'
import { testT } from './support/i18n.ts'
import { viewOfSnapshot } from './support/registry-view.ts'

import type {
  ControlSnapshot,
  GroupAvailabilityRequest,
  GroupAvailabilityWriteReport,
  RegistryView,
  RegistryViewQuery,
} from '../src/control/index.ts'
import type {
  GroupAvailabilityHandler,
  RegistryViewReadOptions,
  RegistryViewReadResult,
} from '../src/dsh/client/chunk-contracts.ts'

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

interface SnapshotModel {
  readonly name: string
  readonly model: string
  readonly available?: boolean | undefined
  readonly modelGroup?: string | undefined
}

function snapshotOf(models: readonly SnapshotModel[]): ControlSnapshot {
  return {
    agents: [],
    models: models.map((entry) => ({
      modelName: entry.name,
      provider: 'acme',
      model: entry.model,
      available: entry.available ?? true,
      ...(entry.modelGroup === undefined ? {} : { modelGroup: entry.modelGroup }),
      source: 'project-dsh',
      path: PROJECT_PATH,
    })),
    aliases: [],
    registryLayers: [{
      source: 'project-dsh',
      path: PROJECT_PATH,
      fileExists: true,
      models: models.map((entry) => ({
        modelName: entry.name,
        provider: 'acme',
        model: entry.model,
        available: entry.available ?? true,
        ...(entry.modelGroup === undefined ? {} : { modelGroup: entry.modelGroup }),
      })),
      aliases: [],
    }],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

/** Folded group `gpu`: gpu-a declares available:false, so the group is unavailable → action `open`. */
function userSnapshotOf(models: readonly SnapshotModel[]): ControlSnapshot {
  const base = snapshotOf(models)
  const userPath = '/home/me/.dsh/agents/registry.yaml'
  return {
    ...base,
    models: base.models.map((model) => ({ ...model, source: 'user-dsh', path: userPath })),
    registryLayers: [{
      source: 'user-dsh',
      path: userPath,
      fileExists: true,
      models: models.map((entry) => ({
        modelName: entry.name,
        provider: 'acme',
        model: entry.model,
        available: entry.available ?? true,
        ...(entry.modelGroup === undefined ? {} : { modelGroup: entry.modelGroup }),
      })),
      aliases: [],
    }],
  }
}

const FOLDED_SNAPSHOT = snapshotOf([
  { name: 'gpu-a', model: 'gpu', available: false, modelGroup: 'gpu' },
  { name: 'gpu-b', model: 'gpu2', available: true, modelGroup: 'gpu' },
  { name: 'fast', model: 'chat' },
])

/** Available group `gpu`: both members declare available:true → action `close`. */
const OPEN_SNAPSHOT = snapshotOf([
  { name: 'gpu-a', model: 'gpu', available: true, modelGroup: 'gpu' },
  { name: 'gpu-b', model: 'gpu2', available: true, modelGroup: 'gpu' },
  { name: 'fast', model: 'chat' },
])

const EXTRA_SNAPSHOT = snapshotOf([
  { name: 'gpu-a', model: 'gpu', available: false, modelGroup: 'gpu' },
  { name: 'gpu-b', model: 'gpu2', available: true, modelGroup: 'gpu' },
  { name: 'extra', model: 'extra' },
])

function viewFor(snapshot: ControlSnapshot, query: RegistryViewQuery): RegistryView {
  return viewOfSnapshot(snapshot, {
    space: query.space,
    kind: query.kind,
    text: query.text,
    sort: query.sort,
    direction: query.direction,
    onlyIssues: query.onlyIssues,
  })
}

interface ViewCall {
  readonly query: RegistryViewQuery
  readonly options: RegistryViewReadOptions | undefined
}

type ViewReply = (call: ViewCall, index: number) => RegistryViewReadResult | Promise<RegistryViewReadResult>

/** A registry-view handler that answers from a reply function and records every call. */
function recordingViewHandler(calls: ViewCall[], reply: ViewReply) {
  return (query: RegistryViewQuery, options?: RegistryViewReadOptions): Promise<RegistryViewReadResult> => {
    const call = { query, options }
    const index = calls.length
    calls.push(call)
    return Promise.resolve().then(() => reply(call, index))
  }
}

function freshHandler(snapshot: ControlSnapshot, calls: ViewCall[], etag: string | undefined): ReturnType<typeof recordingViewHandler> {
  return recordingViewHandler(calls, (call) => ({
    kind: 'fresh',
    view: viewFor(snapshot, call.query),
    ...(etag === undefined ? {} : { etag }),
  }))
}

const OK_REPORT: GroupAvailabilityWriteReport = {
  group: 'gpu',
  action: 'open',
  results: [{ ok: true, file: PROJECT_PATH }],
  digests: [],
  skipped: [],
}

const SKIPPED_REPORT: GroupAvailabilityWriteReport = {
  group: 'gpu',
  action: 'close',
  results: [{ ok: true, file: PROJECT_PATH }],
  digests: [],
  skipped: [{ name: 'gpu-a', reason: 'built-in' }],
}

const UNCHANGED_REPORT: GroupAvailabilityWriteReport = {
  group: 'gpu',
  action: 'open',
  results: [],
  digests: [],
  skipped: [],
  unchanged: true,
}

async function renderView(props: {
  readonly snapshot?: ControlSnapshot | undefined
  readonly viewCalls?: ViewCall[] | undefined
  readonly viewHandler?: ReturnType<typeof recordingViewHandler> | undefined
  readonly groupHandler?: GroupAvailabilityHandler | undefined
}): Promise<ReturnType<typeof render>> {
  const viewCalls = props.viewCalls ?? []
  const handler = props.viewHandler ?? freshHandler(props.snapshot ?? FOLDED_SNAPSHOT, viewCalls, 'tok-1')
  const view = render(createElement(ModelRegistryView, {
    t: testT,
    refreshKey: 0,
    onRegistryView: handler,
    ...(props.groupHandler === undefined ? {} : { onGroupAvailability: props.groupHandler }),
  }))
  await waitFor(() => expect(viewCalls).toHaveLength(1))
  await waitFor(() => expect(view.getByRole('tab', { name: testT('registry.kind.model') })).toBeTruthy())
  fireEvent.click(view.getByRole('tab', { name: testT('registry.kind.model') }))
  await waitFor(() => expect(viewCalls.length).toBeGreaterThanOrEqual(2))
  await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:gpu-b"]')).not.toBeNull())
  return view
}

async function openGpuDetail(view: ReturnType<typeof render>): Promise<void> {
  const row = view.container.querySelector<HTMLButtonElement>('[data-model-row="model:merged:gpu-b"]')
  if (row === null) throw new Error('gpu-b row is missing')
  fireEvent.click(row)
  await waitFor(() => expect(view.container.querySelector('[data-model-group="gpu"]')).not.toBeNull())
}

afterEach(() => {
  cleanup()
})

describe('GroupSection 整组开关（#269）', () => {
  it('未接入写面时按钮禁用并说明未接入，布局保持；成员数 ≤ 1 不渲染该节', async () => {
    const calls: ViewCall[] = []
    const view = await renderView({ viewCalls: calls })
    await openGpuDetail(view)
    const button = view.container.querySelector<HTMLButtonElement>('[data-model-group-toggle="gpu"]')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(true)
    expect(button?.getAttribute('data-model-group-action')).toBe('open')
    expect(button?.textContent).toBe('整组启用')
    expect(view.container.querySelector('.model-group-action-row')?.textContent).toContain('整组停用')
    expect(view.container.textContent).toContain('未接入整组写通道')

    fireEvent.click(view.container.querySelector('[data-model-row="model:merged:fast"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-group="fast"]')).toBeNull())
  })

  it('动作只由 group.available 推导：不可用 → open（整组启用），可用 → close（整组停用）', async () => {
    const groupCalls: { request: GroupAvailabilityRequest; signal?: AbortSignal | undefined }[] = []
    const groupHandler = async (request: GroupAvailabilityRequest, signal?: AbortSignal) => {
      groupCalls.push({ request, ...(signal === undefined ? {} : { signal }) })
      return OK_REPORT
    }
    const folded = await renderView({ snapshot: FOLDED_SNAPSHOT, groupHandler })
    await openGpuDetail(folded)
    const openButton = folded.container.querySelector<HTMLButtonElement>('[data-model-group-toggle="gpu"]')
    expect(openButton?.disabled).toBe(false)
    expect(openButton?.getAttribute('data-model-group-action')).toBe('open')
    expect(openButton?.textContent).toBe('整组启用')
    fireEvent.click(openButton!)
    await waitFor(() => expect(groupCalls).toHaveLength(1))
    expect(groupCalls[0]?.request).toEqual({ group: 'gpu', action: 'open' })
    expect(Object.keys(groupCalls[0]?.request ?? {}).sort()).toEqual(['action', 'group'])
    expect(groupCalls[0]?.signal).toBeInstanceOf(AbortSignal)
    cleanup()

    const open = await renderView({ snapshot: OPEN_SNAPSHOT, groupHandler })
    await openGpuDetail(open)
    const closeButton = open.container.querySelector<HTMLButtonElement>('[data-model-group-toggle="gpu"]')
    expect(closeButton?.getAttribute('data-model-group-action')).toBe('close')
    expect(closeButton?.textContent).toBe('整组停用')
    fireEvent.click(closeButton!)
    await waitFor(() => expect(groupCalls).toHaveLength(2))
    expect(groupCalls[1]?.request).toEqual({ group: 'gpu', action: 'close' })
  })

  it('整组写入在途期间按钮受统一 writeBusy 禁用', async () => {
    let resolveWrite: ((report: GroupAvailabilityWriteReport) => void) | undefined
    const groupHandler = vi.fn(() => new Promise<GroupAvailabilityWriteReport>((resolve) => {
      resolveWrite = resolve
    }))
    const view = await renderView({ snapshot: FOLDED_SNAPSHOT, groupHandler })
    await openGpuDetail(view)
    const button = () => view.container.querySelector<HTMLButtonElement>('[data-model-group-toggle="gpu"]')
    fireEvent.click(button()!)
    await waitFor(() => expect(groupHandler).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(button()?.disabled).toBe(true))
    await act(async () => { resolveWrite?.(OK_REPORT) })
    await waitFor(() => expect(button()?.disabled).toBe(false))
    expect(view.container.querySelector('[data-model-group-write]')).not.toBeNull()
  })

  it('不做只读 / 空间过滤：user 空间同样提交整组动作', async () => {
    const groupHandler = vi.fn(async () => OK_REPORT)
    const calls: ViewCall[] = []
    const view = await renderView({ snapshot: userSnapshotOf([
      { name: 'gpu-a', model: 'gpu', available: false, modelGroup: 'gpu' },
      { name: 'gpu-b', model: 'gpu2', available: true, modelGroup: 'gpu' },
    ]), viewCalls: calls, groupHandler })
    await openGpuDetail(view)
    fireEvent.click(view.getByRole('tab', { name: testT('registry.space.user') }))
    await waitFor(() => expect(calls.some((call) => call.query.space === 'user')).toBe(true))
    const row = view.container.querySelector<HTMLButtonElement>('[data-model-row="model:user:gpu-b"]')
    if (row === null) throw new Error('user-space gpu-b row is missing')
    fireEvent.click(row)
    await waitFor(() => expect(view.container.querySelector('[data-model-group="gpu"]')).not.toBeNull())
    const button = view.container.querySelector<HTMLButtonElement>('[data-model-group-toggle="gpu"]')
    expect(button?.disabled).toBe(false)
    fireEvent.click(button!)
    await waitFor(() => expect(groupHandler).toHaveBeenCalledWith({ group: 'gpu', action: 'open' }, expect.any(AbortSignal)))
  })
})

describe('整组写反馈（#269）', () => {
  it('成功显示写入摘要 + skipped 结构化成员名与原因；unchanged 显示已是目标状态', async () => {
    const reports: GroupAvailabilityWriteReport[] = [SKIPPED_REPORT, UNCHANGED_REPORT]
    const groupHandler = vi.fn(async (): Promise<GroupAvailabilityWriteReport> => reports.shift() ?? UNCHANGED_REPORT)
    const view = await renderView({ snapshot: OPEN_SNAPSHOT, groupHandler })
    await openGpuDetail(view)
    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-group-write]')).not.toBeNull())
    const write = view.container.querySelector('[data-model-group-write]')!
    expect(write.getAttribute('data-model-write')).toBe('ok')
    expect(write.textContent).toContain('已写入（1 笔）')
    expect(write.textContent).toContain(testT('registry.group.write.skipped', {
      name: 'gpu-a',
      reason: testT('registry.group.write.reason.builtIn'),
    }))
    expect(write.textContent).toContain('gpu-a')
    expect(write.textContent).toContain('内置条目只读')

    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-group-write]')?.textContent).toContain('已是目标状态（无写入）'))
  })

  it('计划拒绝与写失败在现有错误样式里列出服务端拒绝数据，且不触发回读', async () => {
    const calls: ViewCall[] = []
    const planRejection = new ControlClientError(400, 'edit-rejected', 'member gpu-a is read-only', {
      rejections: [{
        code: 'read-only',
        message: 'member gpu-a is read-only',
        editIndex: 0,
        params: {},
        groupKey: 'gpu',
        action: 'open',
        member: 'gpu-a',
        reason: 'built-in',
      }],
    })
    const failing = vi.fn(async () => { throw planRejection }) as unknown as GroupAvailabilityHandler
    const view = await renderView({ viewCalls: calls, groupHandler: failing })
    await openGpuDetail(view)
    const before = calls.length
    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-write="error"]')).not.toBeNull())
    const errorBox = view.container.querySelector('[data-model-write="error"]')!
    expect(errorBox.textContent).toContain('member gpu-a is read-only')
    expect(errorBox.textContent).toContain('写入失败')
    await act(async () => { await Promise.resolve() })
    expect(calls.length).toBe(before)

    cleanup()
    const writeFailureReport: GroupAvailabilityWriteReport = {
      group: 'gpu',
      action: 'open',
      results: [{ ok: false, file: PROJECT_PATH, code: 'io-error', message: 'disk full' }],
      digests: [],
      skipped: [],
    }
    const writeFailure = new ControlClientError(500, 'internal', 'write failed', { report: writeFailureReport })
    const failingWrite = vi.fn(async () => { throw writeFailure }) as unknown as GroupAvailabilityHandler
    const calls2: ViewCall[] = []
    const view2 = await renderView({ viewCalls: calls2, groupHandler: failingWrite })
    await openGpuDetail(view2)
    const before2 = calls2.length
    fireEvent.click(view2.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(view2.container.querySelector('[data-model-write="error"]')).not.toBeNull())
    const errorBox2 = view2.container.querySelector('[data-model-write="error"]')!
    expect(errorBox2.textContent).toContain('write failed')
    expect(errorBox2.textContent).toContain('disk full')
    expect(errorBox2.textContent).toContain('io-error')
    await act(async () => { await Promise.resolve() })
    expect(calls2.length).toBe(before2)
  })
})

describe('组写后条件回读（#269）', () => {
  it('带上次 etag 的条件回读：304 / 同 token 不动视图，token 变才替换并更新缓存', async () => {
    const calls: ViewCall[] = []
    const handler = recordingViewHandler(calls, (call) => {
      if (call.options?.ifNoneMatch === undefined) {
        return { kind: 'fresh', view: viewFor(FOLDED_SNAPSHOT, call.query), etag: 'tok-1' }
      }
      // First conditional reread: same token fresh (no view replacement).
      if (calls.filter((entry) => entry.options?.ifNoneMatch !== undefined).length === 1) {
        return { kind: 'fresh', view: viewFor(EXTRA_SNAPSHOT, call.query), etag: 'tok-1' }
      }
      // Second conditional reread: changed token replaces the view.
      return { kind: 'fresh', view: viewFor(EXTRA_SNAPSHOT, call.query), etag: 'tok-2' }
    })
    const groupHandler = vi.fn(async () => OK_REPORT)
    const view = await renderView({ viewCalls: calls, viewHandler: handler, groupHandler })
    await openGpuDetail(view)
    expect(calls.some((call) => call.options?.ifNoneMatch === 'tok-1')).toBe(false)

    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(calls.some((call) => call.options?.ifNoneMatch === 'tok-1')).toBe(true))
    // Same-token fresh answer must not replace the view: the extra row stays absent.
    expect(view.container.querySelector('[data-model-row="model:merged:extra"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(calls.filter((call) => call.options?.ifNoneMatch === 'tok-1')).toHaveLength(2))
    await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:extra"]')).not.toBeNull())
    expect(calls.some((call) => call.options?.ifNoneMatch === 'tok-2')).toBe(false)
  })

  it('304 不动视图；无 etag 时降级为一次异步无条件重取', async () => {
    const calls: ViewCall[] = []
    const handler = recordingViewHandler(calls, (call) => {
      if (call.options?.ifNoneMatch !== undefined) return { kind: 'not-modified', etag: call.options.ifNoneMatch }
      return { kind: 'fresh', view: viewFor(FOLDED_SNAPSHOT, call.query), etag: 'tok-1' }
    })
    const groupHandler = vi.fn(async () => OK_REPORT)
    const view = await renderView({ viewCalls: calls, viewHandler: handler, groupHandler })
    await openGpuDetail(view)
    const before = calls.length
    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(calls.length).toBe(before + 1))
    expect(calls[before]?.options?.ifNoneMatch).toBe('tok-1')
    expect(view.container.querySelector('[data-model-group-write]')).not.toBeNull()
    cleanup()

    const noEtagCalls: ViewCall[] = []
    const noEtagHandler = recordingViewHandler(noEtagCalls, (call, index) => ({
      kind: 'fresh',
      view: viewFor(index === 0 || index === 1 ? FOLDED_SNAPSHOT : EXTRA_SNAPSHOT, call.query),
    }))
    const view2 = await renderView({ viewCalls: noEtagCalls, viewHandler: noEtagHandler, groupHandler })
    await openGpuDetail(view2)
    const before2 = noEtagCalls.length
    fireEvent.click(view2.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(noEtagCalls.length).toBe(before2 + 1))
    expect(noEtagCalls[before2]?.options?.ifNoneMatch).toBeUndefined()
    await waitFor(() => expect(view2.container.querySelector('[data-model-row="model:merged:extra"]')).not.toBeNull())
  })

  it('反馈不等待回读完成；回读失败不重试', async () => {
    const calls: ViewCall[] = []
    let releaseReread: (() => void) | undefined
    const handler = recordingViewHandler(calls, (call) => {
      if (call.options?.ifNoneMatch === undefined) {
        return { kind: 'fresh', view: viewFor(FOLDED_SNAPSHOT, call.query), etag: 'tok-1' }
      }
      return new Promise<RegistryViewReadResult>((resolve) => {
        releaseReread = () => resolve({ kind: 'fresh', view: viewFor(EXTRA_SNAPSHOT, call.query), etag: 'tok-2' })
      })
    })
    const groupHandler = vi.fn(async () => OK_REPORT)
    const view = await renderView({ viewCalls: calls, viewHandler: handler, groupHandler })
    await openGpuDetail(view)
    fireEvent.click(view.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-group-write]')).not.toBeNull())
    await waitFor(() => expect(releaseReread).toBeDefined())
    // Feedback is already visible while the conditional reread is still pending.
    expect(view.container.querySelector('[data-model-group-write]')?.textContent).toContain('已写入（1 笔）')
    await act(async () => { releaseReread?.() })
    await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:extra"]')).not.toBeNull())
    cleanup()

    const failingCalls: ViewCall[] = []
    const failingHandler = recordingViewHandler(failingCalls, (call) => {
      if (call.options?.ifNoneMatch !== undefined) throw new Error('reread failed')
      return { kind: 'fresh', view: viewFor(FOLDED_SNAPSHOT, call.query), etag: 'tok-1' }
    })
    const view2 = await renderView({ viewCalls: failingCalls, viewHandler: failingHandler, groupHandler })
    await openGpuDetail(view2)
    const before = failingCalls.length
    fireEvent.click(view2.container.querySelector('[data-model-group-toggle="gpu"]')!)
    await waitFor(() => expect(failingCalls.length).toBe(before + 1))
    await act(async () => { await Promise.resolve() })
    expect(failingCalls.length).toBe(before + 1)
    expect(view2.container.querySelector('[data-model-group-write]')).not.toBeNull()
  })
})
