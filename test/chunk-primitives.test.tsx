// @vitest-environment jsdom
/**
 * #156：list / registry chunk 的控件换成宿主 `ui-primitives`，并经修好的宿主桩真实加载。
 *
 * 这些断言看的是渲染出来的 DOM 行为（宿主原语的 role / data-tone / data-icon / wrapper 形状），
 * 不是实现细节；`ui-primitives` 不是替身：测试里的 `@deepseek-ai/dsh-client-ui-primitives/client`
 * 经 `test/support/ui-primitives-host.ts` 走宿主加载器，与 `hostRequire` 返回同一个模块实例。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Button as HostButton, Tag as HostTag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AgentListView } from '../src/client/chunks/list/index.tsx'
import { INITIAL_MODELS_PAGE_STATE, ModelsPageView } from '../src/client/chunks/registry/model-links.tsx'
import { registryQueryOf } from '../src/client/chunks/registry/model-links.ts'
import { INITIAL_PREVIEW_PANEL_STATE } from '../src/client/chunks/registry/prompt-preview-model.ts'
import { PromptPreviewPanel } from '../src/client/chunks/registry/prompt-preview.tsx'
import { fullView } from './prompt-preview-ui/fixtures.ts'
import { hostRequire, installSlotBenchRuntime } from './support/client-host.ts'
import { testT } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { viewOfSnapshot } from './support/registry-view.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import type { AgentDefinition, AliasDefinition, AliasRegistryLayerSnapshot, ModelDefinition } from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import type { AgentListViewProps } from '../src/dsh/client/chunk-contracts.ts'
import type { ModelsPageState, ModelsPageViewProps } from '../src/client/chunks/registry/model-links.tsx'
import type { ReactElement } from 'react'

// jsdom 没有 ResizeObserver；registry 页的 pane 宽度观察在 DOM 渲染时挂载 effect。
const testGlobals = globalThis as unknown as Record<string, unknown>
testGlobals.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof HTMLElement !== 'undefined') {
  (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView ??= () => {}
}

const AGENT: AgentDefinition = {
  agentName: 'fast-agent',
  name: 'Fast Agent',
  description: '',
  body: '',
  digests: TEST_DIGESTS,
  source: 'project-agents',
  origin: 'user',
  providerId: 'project-agents',
  extra: {},
  path: '/home/u/.dsh/agents/fast-agent/fast-agent.agent.md',
}

function snapshotWith(agents: readonly AgentDefinition[]): ControlSnapshot {
  return {
    agents,
    models: [],
    aliases: [],
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: null, projectRoot: null },
  }
}

const ListView = AgentListView as unknown as (props: AgentListViewProps) => ReactElement

function renderList(agents: readonly AgentDefinition[] = [AGENT]): string {
  return renderToStaticMarkup(h(ListView, {
    snapshot: snapshotWith(agents),
    selected: null,
    onSelect: () => {},
    t: testT,
  }))
}

describe('测试宿主桩与原语模块同源', () => {
  it('chunk 源码 import 的 ui-primitives 经宿主桩真实加载，不是替身', async () => {
    await installSlotBenchRuntime()
    const real = hostRequire('@deepseek-ai/dsh-client-ui-primitives/client') as { Button: unknown; Tag: unknown }
    expect(HostButton).toBe(real.Button)
    expect(HostTag).toBe(real.Tag)
  })
})

const REGISTRY_PATH = '/work/.dsh/agents/registry.yaml'
const FAST_MODEL: ModelDefinition = {
  modelName: 'fast',
  provider: 'acme',
  model: 'chat',
  available: true,
  source: 'project-dsh',
  path: REGISTRY_PATH,
}
const IDLE_MODEL: ModelDefinition = {
  modelName: 'idle',
  provider: 'acme',
  model: 'idle',
  available: false,
  source: 'project-dsh',
  path: REGISTRY_PATH,
}
const SMART_ALIAS: AliasDefinition = {
  alias: 'smart',
  targets: ['fast'],
  source: 'project-dsh',
  path: REGISTRY_PATH,
}
const BROKEN_ALIAS: AliasDefinition = {
  alias: 'broken',
  targets: ['ghost'],
  source: 'project-dsh',
  path: REGISTRY_PATH,
}

const PROJECT_LAYER: AliasRegistryLayerSnapshot = {
  source: 'project-dsh',
  path: REGISTRY_PATH,
  fileExists: true,
  models: [
    { modelName: 'fast', provider: 'acme', model: 'chat', available: true },
    { modelName: 'idle', provider: 'acme', model: 'idle', available: false },
  ],
  aliases: [
    { alias: 'smart', targets: ['fast'] },
    { alias: 'broken', targets: ['ghost'] },
  ],
}

function registrySnapshot(): ControlSnapshot {
  return {
    agents: [],
    models: [FAST_MODEL, IDLE_MODEL],
    aliases: [SMART_ALIAS, BROKEN_ALIAS],
    registryLayers: [PROJECT_LAYER],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

function registryState(patch: Partial<ModelsPageState> = {}): ModelsPageState {
  return { ...INITIAL_MODELS_PAGE_STATE, ...patch }
}

function renderModels(
  patch: Partial<ModelsPageState> = {},
  extra: Partial<ModelsPageViewProps> = {},
): string {
  const snapshot = registrySnapshot()
  const pageState = registryState(patch)
  const view = viewOfSnapshot(snapshot, registryQueryOf({
    space: pageState.space,
    kind: pageState.kind,
    text: pageState.text,
    sort: pageState.sort,
    direction: pageState.direction,
    onlyIssues: pageState.onlyIssues,
  }))
  const knownRows = viewOfSnapshot(snapshot, { space: view.query.space, kind: view.query.kind }).rows
  return renderToStaticMarkup(h(ModelsPageView, {
    t: testT,
    view,
    lineage: lineageOfSnapshot(snapshot),
    knownRows,
    state: pageState,
    onState: () => {},
    onSelect: () => {},
    ...extra,
  }))
}

const WRITE_EXTRAS: Partial<ModelsPageViewProps> = {
  onToggleAvailable: () => {},
  onDeleteModel: () => {},
  onAddModel: () => {},
}

describe('list chunk 控件换成宿主原语', () => {
  it('视图切换走 SegmentedControl（tablist/tab），搜索输入走 Input（wrapper + 原生 input）', () => {
    const html = renderList()
    expect(html).toContain('role="tablist"')
    expect(html).toContain('role="tab"')
    expect(html).toContain('>内容</button>')
    expect(html).toContain('>紧凑</button>')
    expect(html).not.toContain('agent-view-toggle')
    expect(html).toMatch(/<span[^>]*list-search[^>]*><input[^>]*type="search"/)
    expect(html).not.toContain('class="input list-search"')
  })

  it('行内标签走 Tag（data-tone），字符图标换成宿主 icon（data-icon）', () => {
    const html = renderList()
    expect(html).toContain('data-tone="info"')
    expect(html).toContain('>workspace</span>')
    expect(html).not.toContain('agent-source-tag')
    expect(html).toContain('data-icon=')
    expect(html).not.toContain('↑')
  })
})

describe('registry chunk 控件换成宿主原语', () => {
  afterEach(cleanup)

  it('空间 / 类别切换走 SegmentedControl，搜索走 Input，标签走 Tag，路径走 PathLabel', () => {
    const html = renderModels()
    expect(html.match(/role="tablist"/g)?.length).toBe(2)
    expect(html).toContain('aria-label="registry 空间"')
    expect(html).toContain('aria-label="条目类别"')
    expect(html).not.toContain('seg-switch')
    expect(html).toMatch(/<span[^>]*list-search[^>]*><input[^>]*type="search"/)
    expect(html).not.toContain('class="input list-search"')
    expect(html).toContain('data-tone="info"')
    expect(html).toContain('data-tone="danger"')
    expect(html).toContain('data-path-label')
    expect(html).not.toContain('model-row-path-text')
  })

  it('可用性开关走 Switch（role=switch / aria-checked），新增表单复选框走 Checkbox 且可访问名称等价，关闭按钮走宿主 icon', () => {
    const model = renderModels({ kind: 'model', selected: { kind: 'model', name: 'fast' } }, WRITE_EXTRAS)
    expect(model).toContain('role="switch"')
    expect(model).toContain('aria-checked="true"')
    expect(model).toContain('data-model-available="fast"')
    expect(model).toContain('data-icon="dsw-icon-close-outline-regular"')
    expect(model).not.toContain('>×<')
    expect(model).toContain('data-icon="dsw-icon-chevron-up-outline-regular"')

    const add = renderModels({ kind: 'model', selected: { kind: 'model', name: 'fast' }, addOpen: true }, WRITE_EXTRAS)
    expect(add).toContain('type="checkbox"')
    expect(add).toContain('新条目 available')
    expect(add).not.toContain('aria-label="新条目 available"')

    const snapshot = registrySnapshot()
    const viewState = registryState({ kind: 'model', selected: { kind: 'model', name: 'fast' }, addOpen: true })
    const view = viewOfSnapshot(snapshot, registryQueryOf({
      space: viewState.space,
      kind: viewState.kind,
      text: viewState.text,
      sort: viewState.sort,
      direction: viewState.direction,
      onlyIssues: viewState.onlyIssues,
    }))
    const testView = render(h(ModelsPageView, {
      t: testT,
      view,
      lineage: lineageOfSnapshot(snapshot),
      knownRows: viewOfSnapshot(snapshot, { space: view.query.space, kind: view.query.kind }).rows,
      state: viewState,
      onState: () => {},
      onSelect: () => {},
      ...WRITE_EXTRAS,
    }))
    const checkbox = testView.getByRole('checkbox', { name: '新条目 available' }) as HTMLInputElement
    expect(checkbox.checked).toBe(true)
  })

  it('详情里的跳转胶囊走 Pill，仍带 data-jump 与可访问名', () => {
    const html = renderModels({ kind: 'model', selected: { kind: 'model', name: 'fast' } }, WRITE_EXTRAS)
    expect(html).toContain('data-jump="alias"')
    expect(html).not.toContain('btn btn-sm alias-chip')
  })
})

describe('prompt-preview 控件换成宿主原语', () => {
  it('分组折叠按钮走 Button、折叠箭头走宿主 icon、标签走 Tag', () => {
    const html = renderToStaticMarkup(h(PromptPreviewPanel, {
      t: testT,
      state: { ...INITIAL_PREVIEW_PANEL_STATE, agent: 'atlas', request: { status: 'ready', agent: 'atlas', view: fullView() } },
      agentList: { status: 'ready', names: ['atlas'] },
      wired: true,
      onRequest: () => {},
      onToggleGroup: () => {},
    }))
    expect(html).toContain('data-preview-toggle="harness-identity"')
    expect(html).toContain('data-icon="dsw-icon-chevron-down-outline-regular"')
    expect(html).toContain('data-tone=')
    expect(html).not.toContain('▾')
    expect(html).toContain('data-preview-request="1"')
  })
})
