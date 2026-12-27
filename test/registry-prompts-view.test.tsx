// @vitest-environment jsdom
/**
 * #216 系统提示词 chunk 的异步读面行为：经 onPromptLineage 读取服务端
 * PromptLineageView（可中止、迟到回答丢弃、失败重试），写后回读刷新投影并清草稿。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { PromptRegistryView } from '../src/client/chunks/registry/prompts.tsx'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { testT } from './support/i18n.ts'

import type { ControlSnapshot, PromptLineageView } from '../src/control/index.ts'
import type { RegistryWriteOutcome } from '../src/dsh/client/chunk-contracts.ts'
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

function snapshotOf(prompt?: string): ControlSnapshot {
  return {
    agents: [],
    models: [{
      modelName: 'fast',
      provider: 'acme',
      model: 'chat',
      available: true,
      source: 'project-dsh',
      path: PROJECT_PATH,
      ...(prompt === undefined ? {} : { sysPrompt: prompt }),
    }],
    aliases: [],
    registryLayers: [{
      source: 'project-dsh',
      path: PROJECT_PATH,
      fileExists: true,
      models: [{ modelName: 'fast', provider: 'acme', model: 'chat', available: true, ...(prompt === undefined ? {} : { sysPrompt: prompt }) }],
      aliases: [],
    }],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

function lineageOf(prompt = 'Be terse.'): PromptLineageView {
  return lineageOfSnapshot(snapshotOf(prompt))
}

interface DeferredCall {
  readonly signal: AbortSignal | undefined
  resolve(view: PromptLineageView): void
  reject(error: unknown): void
}

function deferredHandler(calls: DeferredCall[]) {
  return (signal?: AbortSignal): Promise<PromptLineageView> =>
    new Promise<PromptLineageView>((resolve, reject) => {
      calls.push({ signal, resolve, reject })
    })
}

afterEach(() => {
  cleanup()
})

describe('PromptRegistryView 异步继承投影读面', () => {
  it('未接入 onPromptLineage 时如实说明未接线，不从快照推导卡片', () => {
    const view = render(createElement(PromptRegistryView, { t: testT, snapshot: snapshotOf() }))
    expect(view.container.textContent).toContain('没有接入提示词继承读面')
    expect(view.container.querySelector('[data-prompt-card]')).toBeNull()
  })

  it('首帧读取中，读到投影后渲染卡片与 sysPrompt', async () => {
    const calls: DeferredCall[] = []
    const view = render(createElement(PromptRegistryView, {
      t: testT,
      snapshot: snapshotOf(),
      onPromptLineage: deferredHandler(calls),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(view.container.textContent).toContain('正在读取系统提示词…')
    expect(view.container.querySelector('[data-prompt-card]')).toBeNull()

    await act(async () => { calls[0]?.resolve(lineageOf('Be terse.')) })
    await waitFor(() => expect(view.container.querySelector('[data-prompt-card="fast"]')).not.toBeNull())
    const area = view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')
    expect(area?.value).toBe('Be terse.')
  })

  it('读取失败显示错误与重试，重试成功后恢复卡片', async () => {
    const calls: DeferredCall[] = []
    render(createElement(PromptRegistryView, {
      t: testT,
      snapshot: snapshotOf(),
      onPromptLineage: deferredHandler(calls),
    }))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0]?.reject(new Error('boom')) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('系统提示词读取失败：boom'))

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    await act(async () => { calls[1]?.resolve(lineageOf('Be terse.')) })
    await waitFor(() => expect(document.querySelector('[data-prompt-card="fast"]')).not.toBeNull())
  })

  it('切换 handler（cwd）中止旧请求，迟到回答不覆盖新结果', async () => {
    const callsA: DeferredCall[] = []
    const callsB: DeferredCall[] = []
    const handlerA = deferredHandler(callsA)
    const handlerB = deferredHandler(callsB)
    const view = render(createElement(PromptRegistryView, {
      t: testT,
      snapshot: snapshotOf(),
      onPromptLineage: handlerA,
    }))
    await waitFor(() => expect(callsA).toHaveLength(1))

    view.rerender(createElement(PromptRegistryView, {
      t: testT,
      snapshot: snapshotOf(),
      onPromptLineage: handlerB,
    }))
    await waitFor(() => expect(callsB).toHaveLength(1))
    expect(callsA[0]?.signal?.aborted).toBe(true)

    await act(async () => { callsB[0]?.resolve(lineageOf('from B')) })
    await waitFor(() => expect(view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')?.value).toBe('from B'))
    await act(async () => { callsA[0]?.resolve(lineageOf('from A')) })
    expect(view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')?.value).toBe('from B')
  })

  it('写后回读换快照触发重取投影，清草稿并显示新值', async () => {
    const initialSnapshot = snapshotOf('old')
    const nextSnapshot = snapshotOf('written')
    let currentSnapshot = initialSnapshot
    const handler = async (): Promise<PromptLineageView> => lineageOfSnapshot(currentSnapshot)

    function Harness(): ReactNode {
      const [snapshot, setSnapshot] = useState(initialSnapshot)
      return createElement(PromptRegistryView, {
        t: testT,
        snapshot,
        onPromptLineage: handler,
        onRegistryWrite: async (edits): Promise<RegistryWriteOutcome> => {
          expect(edits).toEqual([{ kind: 'setSysPrompt', modelName: 'fast', sysPrompt: 'draft' }])
          currentSnapshot = nextSnapshot
          setSnapshot(nextSnapshot)
          return {
            status: 'ok',
            rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }],
            changedCount: 1,
            snapshot: nextSnapshot,
          }
        },
      })
    }

    const view = render(createElement(Harness))
    await waitFor(() => expect(view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')?.value).toBe('old'))
    const area = view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')
    if (area === null) throw new Error('prompt area is missing')
    fireEvent.change(area, { target: { value: 'draft' } })
    await waitFor(() => expect(view.container.textContent).toContain('未保存'))

    const save = view.container.querySelector<HTMLButtonElement>('[data-prompt-save="fast"]')
    if (save === null) throw new Error('save button is missing')
    fireEvent.click(save)
    await waitFor(() => expect(view.container.querySelector<HTMLTextAreaElement>('[data-prompt-area="fast"]')?.value).toBe('written'))
    expect(view.container.textContent).not.toContain('未保存')
    expect(view.container.textContent).toContain('1 条目')
  })
})
