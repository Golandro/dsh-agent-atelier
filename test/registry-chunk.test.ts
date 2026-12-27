// @vitest-environment jsdom
/**
 * 票 59 / 63 / 68 / #196 / #216 registry chunk 的行为锚点（SSR 静态输出；jsdom
 * 只用于宿主原语加载）。模型关联页的列表内容由 ModelsPageView + 服务端
 * RegistryView 夹具覆盖；提示词卡片由 PromptsPageView + 服务端
 * PromptLineageView 夹具覆盖；chunk 入口断层两类投影读面的缺席 / 加载态。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ModelRegistryView, PromptRegistryView } from '../src/client/chunks/registry/index.tsx'
import { INITIAL_MODELS_PAGE_STATE, ModelsPageView } from '../src/client/chunks/registry/model-links.tsx'
import { INITIAL_PROMPTS_PAGE_STATE, PromptsPageView } from '../src/client/chunks/registry/prompts.tsx'
import { RegistryMount } from '../src/client/ui-react/registry-mount.tsx'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { viewOfSnapshot } from './support/registry-view.ts'

import { testT, testTEn, withTranslator } from './support/i18n.ts'

import type { AliasDefinition, ModelDefinition } from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'

/** 一份最小的宿主快照：registry chunk 只读 models/aliases，其余字段按契约置空。 */
function snapshotWith(
  models: readonly ModelDefinition[],
  aliases: readonly AliasDefinition[] = [],
): ControlSnapshot {
  return {
    agents: [],
    models,
    aliases,
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

const FAST: ModelDefinition = {
  modelName: 'fast',
  provider: 'acme',
  model: 'chat',
  available: true,
  source: 'project-dsh',
  path: '/work/.dsh/agents/registry.yaml',
}

const SMART: AliasDefinition = {
  alias: 'smart',
  targets: ['fast'],
  source: 'project-dsh',
  path: '/work/.dsh/agents/registry.yaml',
}

const snapshot = snapshotWith([FAST], [SMART])

describe('registry chunk 视图', () => {
  it('模型关联视图：未接入投影读面时如实说明，不自行从快照推导', () => {
    const html = renderToStaticMarkup(h(ModelRegistryView, { t: testT, refreshKey: 0 }))
    expect(html).toContain('data-registry-view="models"')
    expect(html).toContain('没有接入关系投影读面')
    expect(html).not.toContain('model-row')
    const en = renderToStaticMarkup(h(ModelRegistryView, { t: testTEn, refreshKey: 0 }))
    expect(en).toContain('aria-label="Model links"')
    expect(en).toContain('No relation-projection read face is wired')
  })

  it('模型关联视图：接入 handler 后首帧是投影读取态', () => {
    const handler = async () => ({ kind: 'fresh' as const, view: viewOfSnapshot(snapshot, { space: 'merged', kind: 'alias' }) })
    const html = renderToStaticMarkup(h(ModelRegistryView, { t: testT, refreshKey: 0, onRegistryView: handler }))
    expect(html).toContain('正在读取模型关联…')
    const en = renderToStaticMarkup(h(ModelRegistryView, { t: testTEn, refreshKey: 0, onRegistryView: handler }))
    expect(en).toContain('Reading model links…')
  })

  it('系统提示词视图：未接入继承读面时如实说明，不从快照推导卡片', () => {
    const html = renderToStaticMarkup(h(PromptRegistryView, { t: testT, refreshKey: 0 }))
    expect(html).toContain('data-registry-view="prompts"')
    expect(html).toContain('没有接入提示词继承读面')
    expect(html).not.toContain('data-prompt-card')
    const en = renderToStaticMarkup(h(PromptRegistryView, { t: testTEn, refreshKey: 0 }))
    expect(en).toContain('No prompt-inheritance read face is wired')
    expect(en).not.toContain('data-prompt-card')
  })

  it('系统提示词视图：接入 handler 后首帧是继承投影读取态', () => {
    const handler = async () => lineageOfSnapshot(snapshot)
    const html = renderToStaticMarkup(h(PromptRegistryView, { t: testT, refreshKey: 0, onPromptLineage: handler }))
    expect(html).toContain('正在读取系统提示词…')
    const en = renderToStaticMarkup(h(PromptRegistryView, { t: testTEn, refreshKey: 0, onPromptLineage: handler }))
    expect(en).toContain('Reading system prompts…')
  })

  it('系统提示词受控视图：空投影走空态，有模型时出生效声明卡片', () => {
    const empty = renderToStaticMarkup(h(PromptsPageView, {
      t: testT,
      lineage: lineageOfSnapshot(snapshotWith([])),
      state: INITIAL_PROMPTS_PAGE_STATE,
    }))
    expect(empty).toContain('data-registry-view="prompts"')
    expect(empty).toContain('系统提示词')
    expect(empty).toContain('0 条目')
    expect(empty).toContain('还没有任何模型条目')
    expect(empty).not.toContain('model-row')

    const filled = renderToStaticMarkup(h(PromptsPageView, {
      t: testT,
      lineage: lineageOfSnapshot(snapshot),
      state: INITIAL_PROMPTS_PAGE_STATE,
    }))
    expect(filled).toContain('data-prompt-card="fast"')
    expect(filled).toContain('1 条目')
    expect(filled).not.toContain('model-row')
  })

  it('两个视图的层标签都随座位换语言（票 #100）', () => {
    const view = viewOfSnapshot(snapshot, { space: 'merged', kind: 'alias' })
    const knownRows = view.rows
    const modelsPage = (t: typeof testT) => renderToStaticMarkup(h(ModelsPageView, {
      t,
      view,
      lineage: lineageOfSnapshot(snapshot),
      knownRows,
      state: INITIAL_MODELS_PAGE_STATE,
      onState: () => {},
      onSelect: () => {},
    }))
    expect(modelsPage(testT)).toContain('project · .dsh')
    const modelsEn = modelsPage(testTEn)
    expect(modelsEn).toContain('Project · .dsh')
    expect(modelsEn).not.toContain('project · .dsh')

    const promptsPage = (t: typeof testT) => renderToStaticMarkup(h(PromptsPageView, {
      t,
      lineage: lineageOfSnapshot(snapshot),
      state: INITIAL_PROMPTS_PAGE_STATE,
    }))
    expect(promptsPage(testT)).toContain('project · .dsh')
    const promptsEn = promptsPage(testTEn)
    expect(promptsEn).toContain('Project · .dsh')
    expect(promptsEn).not.toContain('project · .dsh')
  })
})

describe('registry 挂载器', () => {
  it('首帧是加载态，带页名与加载中样式，不会白屏', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(RegistryMount, { view: 'models', refreshKey: 0 })))
    expect(html).toContain('list-chunk-status')
    expect(html).toContain('模型关联加载中…')
  })
})
