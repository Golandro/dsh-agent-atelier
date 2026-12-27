// @vitest-environment jsdom
/**
 * 票 #217：ModelRegistryView 拆出 use-model-registry-view / 纯视图后的关键交互回归：
 * 复制名称反馈（成功 / 失败 / 切选中复位）与删除二次确认走单一写通道。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ModelRegistryView } from '../src/client/chunks/registry/model-links.tsx'
import { testT } from './support/i18n.ts'
import { viewOfSnapshot } from './support/registry-view.ts'

import type {
  ControlSnapshot,
  RegistryEdit,
  RegistryView,
  RegistryViewQuery,
} from '../src/control/index.ts'
import type { RegistryWriteOutcome } from '../src/dsh/client/chunk-contracts.ts'

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'
const testGlobals = globalThis as unknown as Record<string, unknown>
testGlobals.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof HTMLElement !== 'undefined') {
  (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView ??= () => {}
}

function snapshot(): ControlSnapshot {
  return {
    agents: [],
    models: [
      { modelName: 'one', provider: 'acme', model: 'one', available: true, source: 'project-dsh', path: PROJECT_PATH },
      { modelName: 'two', provider: 'acme', model: 'two', available: true, source: 'project-dsh', path: PROJECT_PATH },
      { modelName: 'free', provider: 'acme', model: 'free', available: true, source: 'project-dsh', path: PROJECT_PATH },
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
        { modelName: 'one', provider: 'acme', model: 'one', available: true },
        { modelName: 'two', provider: 'acme', model: 'two', available: true },
        { modelName: 'free', provider: 'acme', model: 'free', available: true },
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

function handlerFor(snapshotValue: ControlSnapshot) {
  return async (query: RegistryViewQuery): Promise<{ readonly kind: 'fresh'; readonly view: RegistryView }> => ({
    kind: 'fresh',
    view: viewOfSnapshot(snapshotValue, {
      space: query.space,
      kind: query.kind,
      text: query.text,
      sort: query.sort,
      direction: query.direction,
      onlyIssues: query.onlyIssues,
    }),
  })
}

const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

afterEach(() => {
  cleanup()
  if (originalClipboard === undefined) delete (globalThis.navigator as unknown as Record<string, unknown>).clipboard
  else Object.defineProperty(globalThis.navigator, 'clipboard', originalClipboard)
})

describe('ModelRegistryView 拆分后的交互', () => {
  it('复制名称：成功反馈按当前别名归属，切换选中复位，剪贴板失败给失败反馈', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText }, configurable: true })
    const snapshotValue = snapshot()
    const view = render(
      <ModelRegistryView t={testT} refreshKey={0} onRegistryView={handlerFor(snapshotValue)} />,
    )

    await waitFor(() => expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).not.toBeNull())
    const copy = () => view.container.querySelector<HTMLButtonElement>('.model-detail-copy')
    expect(copy()?.textContent).toBe(testT('registry.copy.idle'))
    fireEvent.click(copy()!)
    await waitFor(() => expect(copy()?.textContent).toBe(testT('registry.copy.copied')))
    expect(writeText).toHaveBeenCalledWith('one')

    fireEvent.click(view.container.querySelector('[data-model-row="alias:merged:two"]')!)
    await waitFor(() => expect(view.container.querySelector('.model-detail-name')?.textContent).toBe('two'))
    expect(copy()?.textContent).toBe(testT('registry.copy.idle'))

    writeText.mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(copy()!)
    await waitFor(() => expect(copy()?.textContent).toBe(testT('registry.copy.failed')))
    expect(writeText).toHaveBeenLastCalledWith('two')
  })

  it('删除二次确认：只提交一笔 deleteModel，确认后关闭确认区', async () => {
    const snapshotValue = snapshot()
    const writeHandler = vi.fn(async (_edits: readonly RegistryEdit[]): Promise<RegistryWriteOutcome> => ({
      status: 'ok',
      rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }],
      changedCount: 1,
    }))
    const view = render(
      <ModelRegistryView
        t={testT}
        refreshKey={0}
        onRegistryView={handlerFor(snapshotValue)}
        onRegistryWrite={writeHandler}
      />,
    )

    await waitFor(() => expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).not.toBeNull())
    fireEvent.click(view.getByRole('tab', { name: testT('registry.kind.model') }))
    await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:free"]')).not.toBeNull())

    fireEvent.click(view.container.querySelector('[data-model-row="model:merged:free"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-delete="free"]')).not.toBeNull())
    fireEvent.click(view.container.querySelector('[data-model-delete="free"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-delete-confirm="free"]')).not.toBeNull())

    fireEvent.click(view.container.querySelector('[data-model-delete-confirm="free"]')!)
    await waitFor(() => expect(writeHandler).toHaveBeenCalledTimes(1))
    expect(writeHandler.mock.calls[0]?.[0]).toEqual([{ kind: 'deleteModel', modelName: 'free' }])
    await waitFor(() => expect(view.container.querySelector('[data-model-delete-confirm="free"]')).toBeNull())
  })

  it('写后回读失败（reloadError）触发本地重取投影，不依赖快照变化', async () => {
    const snapshotValue = snapshot()
    let views = 0
    const viewHandler = async (query: RegistryViewQuery): Promise<{ readonly kind: 'fresh'; readonly view: RegistryView }> => {
      views += 1
      return {
        kind: 'fresh',
        view: viewOfSnapshot(snapshotValue, {
          space: query.space,
          kind: query.kind,
          text: query.text,
          sort: query.sort,
          direction: query.direction,
          onlyIssues: query.onlyIssues,
        }),
      }
    }
    const writeHandler = vi.fn(async (): Promise<RegistryWriteOutcome> => ({
      status: 'ok',
      rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }],
      changedCount: 1,
      reloadError: 'GET /agent-atelier/state 503',
    }))
    const view = render(
      <ModelRegistryView t={testT} refreshKey={0} onRegistryView={viewHandler} onRegistryWrite={writeHandler} />,
    )
    await waitFor(() => expect(view.container.querySelector('[data-model-row="alias:merged:one"]')).not.toBeNull())
    fireEvent.click(view.getByRole('tab', { name: testT('registry.kind.model') }))
    await waitFor(() => expect(view.container.querySelector('[data-model-row="model:merged:free"]')).not.toBeNull())
    fireEvent.click(view.container.querySelector('[data-model-row="model:merged:free"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-delete="free"]')).not.toBeNull())
    fireEvent.click(view.container.querySelector('[data-model-delete="free"]')!)
    await waitFor(() => expect(view.container.querySelector('[data-model-delete-confirm="free"]')).not.toBeNull())
    const before = views
    fireEvent.click(view.container.querySelector('[data-model-delete-confirm="free"]')!)
    await waitFor(() => expect(writeHandler).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(views).toBeGreaterThan(before))
  })
})
