// @vitest-environment jsdom
/**
 * 票 #217：AgentListView 拆成 use-agent-list hook + list-view 纯视图后的关键回归。
 * 覆盖搜索 / 空态清空 / 层筛选 / 仅问题筛选 / 排序方向与内容/紧凑视图切换。
 */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AgentListView } from '../src/client/chunks/list/index.tsx'
import { testT } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'

import type { AgentDefinition } from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import type { AgentListViewProps } from '../src/dsh/client/chunk-contracts.ts'
import type { ReactElement } from 'react'

const ListView = AgentListView as unknown as (props: AgentListViewProps) => ReactElement

const ALPHA: AgentDefinition = {
  agentName: 'alpha',
  name: 'Alpha',
  description: 'first agent',
  body: '',
  modelOrder: ['smart'],
  source: 'project-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  path: '/work/.dsh/agents/alpha/alpha.agent.md',
  digests: TEST_DIGESTS,
}

const BETA: AgentDefinition = {
  agentName: 'beta',
  name: 'Beta',
  description: 'second agent',
  body: '',
  source: 'user-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  path: '/home/u/.dsh/agents/beta/beta.agent.md',
  digests: TEST_DIGESTS,
}

function snapshot(): ControlSnapshot {
  return {
    agents: [ALPHA, BETA],
    models: [],
    aliases: [],
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [{
      origin: 'cross-layer',
      finding: {
        code: 'unknown-alias',
        severity: 'error',
        message: 'bad link',
        agentName: 'alpha',
      },
    }] as unknown as ControlSnapshot['findings'],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

const scrollIntoView = vi.fn()
if (typeof HTMLElement !== 'undefined') {
  (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView = scrollIntoView
}

afterEach(() => {
  cleanup()
  scrollIntoView.mockClear()
})

function mount(selected: string | null = null) {
  const onSelect = vi.fn()
  const view = render(<ListView snapshot={snapshot()} selected={selected} onSelect={onSelect} t={testT} />)
  return { view, onSelect }
}

function rowOrder(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-agent]')).map((node) => node.dataset.agent ?? '')
}

describe('AgentListView 拆分后的行为', () => {
  it('内容 / 紧凑视图切换只改行展开态与根类名，选中样式保持', () => {
    const { view } = mount('beta')
    const container = view.container
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])
    expect(container.querySelector('[data-agent="beta"]')?.className).toContain('selected')
    expect(container.querySelector('[data-agent="alpha"]')?.className).not.toContain('selected')
    expect(container.querySelectorAll('.agent-row-secondary')).toHaveLength(2)
    expect(container.querySelector('.agent-list')?.className).toContain('content-mode')
    expect(scrollIntoView).toHaveBeenCalled()

    fireEvent.click(view.getByRole('tab', { name: testT('list.view.compact') }))
    expect(container.querySelector('.agent-list')?.className).toContain('compact-mode')
    expect(container.querySelectorAll('.agent-row-secondary')).toHaveLength(0)
    expect(container.querySelector('[data-agent="beta"]')?.className).toContain('selected')

    fireEvent.click(view.getByRole('tab', { name: testT('list.view.content') }))
    expect(container.querySelectorAll('.agent-row-secondary')).toHaveLength(2)
  })

  it('搜索命中、筛选无命中空态与清空按钮，以及层筛选 / 仅问题筛选', () => {
    const { view } = mount()
    const container = view.container
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')
    if (search === null) throw new Error('search input is missing')

    fireEvent.change(search, { target: { value: 'second' } })
    expect(rowOrder(container)).toEqual(['beta'])

    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(rowOrder(container)).toEqual([])
    expect(container.querySelector('.list-empty')?.textContent).toContain(testT('list.empty.noMatches'))
    fireEvent.click(view.getByRole('button', { name: testT('list.empty.clear') }))
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])

    const layer = container.querySelector<HTMLSelectElement>('select[aria-label="按层级筛选"]')
    if (layer === null) throw new Error('layer filter is missing')
    fireEvent.change(layer, { target: { value: 'project' } })
    expect(rowOrder(container)).toEqual(['alpha'])
    fireEvent.change(layer, { target: { value: 'all' } })
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])

    fireEvent.click(view.getByRole('button', { name: testT('list.filter.issues.only') }))
    expect(rowOrder(container)).toEqual(['alpha'])
    fireEvent.click(view.getByRole('button', { name: testT('list.filter.issues.only') }))
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])
  })

  it('排序方向与排序轴切换回写冻结查询状态', () => {
    const { view } = mount()
    const container = view.container
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])
    const direction = () => view.getByRole('button', { name: /升序|降序/ })
    expect(direction().getAttribute('aria-label')).toBe(testT('list.sort.asc'))
    fireEvent.click(direction())
    expect(direction().getAttribute('aria-label')).toBe(testT('list.sort.desc'))
    expect(rowOrder(container)).toEqual(['beta', 'alpha'])

    const sort = container.querySelector<HTMLSelectElement>('select[aria-label="排序字段"]')
    if (sort === null) throw new Error('sort select is missing')
    fireEvent.change(sort, { target: { value: 'issues' } })
    // 选诊断轴会把方向重置为降序（问题多的在前）。
    expect(direction().getAttribute('aria-label')).toBe(testT('list.sort.desc'))
    expect(rowOrder(container)).toEqual(['alpha', 'beta'])
  })
})
