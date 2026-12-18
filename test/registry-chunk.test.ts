// @vitest-environment jsdom
/**
 * 票 59 / 63 / 68 registry chunk 的行为锚点（SSR 静态输出；jsdom 只用于宿主原语加载）。
 *
 * 用 react-dom/server 渲染 chunk 视图：模型关联页（票 63）走列表外壳、纯数据
 * 计数与真实行；系统提示词页（票 68）走生效层卡片。挂载器首帧是加载态（静态
 * 渲染不执行 effect，也不会真的请求 chunk）。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ModelRegistryView, PromptRegistryView } from '../src/client/chunks/registry/index.tsx'
import { RegistryMount } from '../src/client/ui-react/registry-mount.tsx'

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
  it('模型关联视图：ListPane 外壳 + 可见/全部计数 + 行', () => {
    const html = renderToStaticMarkup(h(ModelRegistryView, { t: testT, snapshot }))
    expect(html).toContain('data-registry-view="models"')
    expect(html).toContain('list-pane-title')
    expect(html).toContain('模型关联')
    expect(html).toContain('1/1')
    expect(html).toContain('role="listbox"')
    expect(html).toContain('model-row')
    expect(html).toContain('smart')
    // 票 #103：chunk 外壳换英文座位必须整体变英文。只断批次三负责的外壳与行
    // ——别名正文（目标池 / 链诊断）归批次四 #104，现在还是中文。
    const en = renderToStaticMarkup(h(ModelRegistryView, { t: testTEn, snapshot }))
    expect(en).toContain('aria-label="Model links"')
    expect(en).toContain('aria-label="Alias list"')
    expect(en).toContain('aria-label="Entry details"')
    expect(en).toContain('Search aliases / targets / users')
    expect(en).toContain('Issues only')
    expect(en).not.toContain('aria-label="模型关联"')
    expect(en).not.toContain('aria-label="条目详情"')
  })

  it('系统提示词视图：空快照走空态，有模型时出生效层卡片', () => {
    const empty = renderToStaticMarkup(h(PromptRegistryView, { t: testT, snapshot: snapshotWith([]) }))
    expect(empty).toContain('data-registry-view="prompts"')
    expect(empty).toContain('系统提示词')
    expect(empty).toContain('0 条目')
    expect(empty).toContain('还没有任何模型条目')
    expect(empty).not.toContain('model-row')

    const filled = renderToStaticMarkup(h(PromptRegistryView, { t: testT, snapshot }))
    expect(filled).toContain('data-prompt-card="fast"')
    expect(filled).toContain('1 条目')
    expect(filled).not.toContain('model-row')

    // 系统提示词页本身的文案归批次四 #104；这里只确认批次三没有把它的
    // 空态词表抢过去（模型关联页的空态是 registry.empty.*，两套互不覆盖）。
  })

  it('两个视图的层标签都随座位换语言（票 #100）', () => {
    // 层标签是这三个助手里唯一出现在两个页面上的词；换座位即换语言。
    expect(renderToStaticMarkup(h(ModelRegistryView, { t: testT, snapshot }))).toContain('project · .dsh')
    const modelsEn = renderToStaticMarkup(h(ModelRegistryView, { t: testTEn, snapshot }))
    expect(modelsEn).toContain('Project · .dsh')
    expect(modelsEn).not.toContain('project · .dsh')

    expect(renderToStaticMarkup(h(PromptRegistryView, { t: testT, snapshot }))).toContain('project · .dsh')
    const promptsEn = renderToStaticMarkup(h(PromptRegistryView, { t: testTEn, snapshot }))
    expect(promptsEn).toContain('Project · .dsh')
    expect(promptsEn).not.toContain('project · .dsh')
  })
})

describe('registry 挂载器', () => {
  it('首帧是加载态，带页名与加载中样式，不会白屏', () => {
    const html = withTranslator(testT, () => renderToStaticMarkup(h(RegistryMount, { view: 'models', snapshot: snapshotWith([]) })))
    expect(html).toContain('list-chunk-status')
    expect(html).toContain('模型关联加载中…')
  })
})
