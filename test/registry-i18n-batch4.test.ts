// @vitest-environment jsdom
/**
 * 批次四（票 #104）的双语渲染锚点：别名详情、提示词预览、提示词列表与两个数据层。
 *
 * 两条方向都要断：
 * - **中文逐字不变**：迁移前的中文输出冻在这里，任何一次「顺手改词」都会红；
 * - **英文真的键化**：同一份输入换英文座位，界面整体变英文。
 *
 * 本文件的存在理由（简报 §19）：**守卫看不见盲区助手**。实测把本批 5 个盲区助手
 * 全部改回硬编码中文，守卫仍是 98/98 全绿、check 通过。所以它们的回潮防线只能是
 * 这里的断言——每个助手都至少有一条「英文座位下读到英文」的渲染断言。
 */
import { createElement as h } from 'react'
import { TEST_DIGESTS } from './support/digests.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AliasDetailBody } from '../src/client/chunks/registry/alias-detail.tsx'
import type { AliasChainState } from '../src/client/chunks/registry/alias-detail.ts'
import {
  candidateRouteLabel,
  chainVerdictOf,
  effortSourceLabel,
  poolStateLabel,
} from '../src/client/chunks/registry/alias-detail.ts'
import { PromptPreviewPanel } from '../src/client/chunks/registry/prompt-preview.tsx'
import {
  INITIAL_PREVIEW_PANEL_STATE,
  buildPreviewSourceRows,
  previewChainSkipLines,
  previewDiagnosticLines,
  previewFreshnessLines,
  previewMissingLines,
  previewMtimeNote,
  previewNoAutoReloadNote,
  previewSegmentTags,
  previewShadowText,
  previewSideEffectHeadline,
  previewSourceRegistrant,
  previewSourceTitle,
  previewStaticNotice,
  previewTierBanner,
  previewTierLabel,
} from '../src/client/chunks/registry/prompt-preview-model.ts'
import { INITIAL_PROMPTS_PAGE_STATE, PromptsPageView } from '../src/client/chunks/registry/prompts.tsx'
import { promptActionLabel, promptPathLabel } from '../src/client/chunks/registry/prompt-model.ts'
import { viewOfSnapshot } from './support/registry-view.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { testT, testTEn } from './support/i18n.ts'

import type { ControlSnapshot } from '../src/control/index.ts'

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'
const USER_PATH = '/home/me/.dsh/agents/registry.yaml'

/** 两层同名 + 悬空别名 + 组折叠：把别名详情与提示词页的每条分支都点亮。 */
function fixture(): ControlSnapshot {
  return {
    agents: [
      { agentName: 'reviewer', name: 'reviewer', description: '', body: '', digests: TEST_DIGESTS, modelOrder: ['smart'], source: 'project-agents', origin: 'user', providerId: 'project-agents', extra: {}, path: '/work/.agents/reviewer/agent.md' },
    ],
    models: [
      { modelName: 'fast', provider: 'acme', model: 'chat', available: true, source: 'project-dsh', path: PROJECT_PATH, sysPrompt: 'be terse', modelGroup: 'gpu' },
      { modelName: 'gpu-a', provider: 'acme', model: 'gpu', available: false, source: 'project-dsh', path: PROJECT_PATH, modelGroup: 'gpu' },
      { modelName: 'gpu-b', provider: 'acme', model: 'gpu2', available: true, source: 'user-dsh', path: USER_PATH, modelGroup: 'gpu' },
      { modelName: 'idle', provider: 'acme', model: 'idle', available: true, source: 'project-dsh', path: PROJECT_PATH },
      { modelName: 'dsh-default', provider: 'acme', model: 'def', available: true, source: 'built-in', synthesized: true },
    ],
    aliases: [
      { alias: 'smart', targets: ['fast', 'gpu-a', 'ghost'], source: 'project-dsh', path: PROJECT_PATH },
      { alias: 'broken', targets: ['ghost'], source: 'project-dsh', path: PROJECT_PATH },
      { alias: 'smart', targets: ['gpu-b'], source: 'user-dsh', path: USER_PATH },
    ],
    registryLayers: [
      {
        source: 'project-dsh',
        path: PROJECT_PATH,
        fileExists: true,
        models: [
          { modelName: 'fast', provider: 'acme', model: 'chat', available: true, modelGroup: 'gpu', sysPrompt: 'be terse' },
          { modelName: 'gpu-a', provider: 'acme', model: 'gpu', available: false, modelGroup: 'gpu' },
          { modelName: 'idle', provider: 'acme', model: 'idle', available: true },
        ],
        aliases: [
          { alias: 'smart', targets: ['fast', 'gpu-a', 'ghost'] },
          { alias: 'broken', targets: ['ghost'] },
        ],
      },
      {
        source: 'user-dsh',
        path: USER_PATH,
        fileExists: true,
        models: [{ modelName: 'gpu-b', provider: 'acme', model: 'gpu2', available: true, modelGroup: 'gpu' }],
        aliases: [{ alias: 'smart', targets: ['gpu-b'] }],
      },
    ],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

function aliasRowOf(name: string) {
  const found = viewOfSnapshot(fixture(), { space: 'merged', kind: 'alias' }).rows.find((row) => row.name === name)
  if (found === undefined || found.kind !== 'alias') throw new Error('fixture is missing alias ' + name)
  return found
}

/** 一条命中的解析链：候选 0 命中，候选 1 停用，候选 2 目标缺失。 */
const CHAIN_READY = {
  status: 'ready',
  alias: 'smart',
  agent: 'reviewer',
  exhausted: false,
  report: {
    agent: 'reviewer',
    effortSource: 'chain',
    selectedBy: 'alias',
    aliasChain: [{ alias: 'smart', orderIndex: 0, hit: true }],
    candidates: [
      { orderIndex: 0, origin: 'alias', modelName: 'fast', route: { provider: 'acme', model: 'chat' }, health: 'active' },
      { orderIndex: 1, origin: 'alias', modelName: 'gpu-a', route: { provider: 'acme', model: 'gpu' }, skipped: 'unavailable' },
      { orderIndex: 2, origin: 'alias', modelName: 'ghost', skipped: 'unknown-model' },
    ],
  },
} as unknown as AliasChainState

const CHAIN_IDLE: AliasChainState = { status: 'idle' }
const CHAIN_LOADING: AliasChainState = { status: 'loading', alias: 'smart', agent: 'reviewer' }
const CHAIN_ERROR: AliasChainState = { status: 'error', alias: 'smart', agent: 'reviewer', message: 'boom' }

function aliasBody(t: typeof testT, row = aliasRowOf('smart'), chain: AliasChainState = CHAIN_READY, space: 'merged' | 'project' | 'user' = 'merged'): string {
  return renderToStaticMarkup(h(AliasDetailBody, {
    t,
    lineage: lineageOfSnapshot(fixture()),
    row,
    space,
    healthObservation: viewOfSnapshot(fixture(), { space, kind: 'alias' }).healthObservation,
    chain,
    remapTarget: 'gpu-b',
    onRetryChain: () => {},
    onRemapTarget: () => {},
    onRequestFocus: () => {},
  }))
}

/** 一份七组齐全、带改写 / 遮蔽 / 未归因 / 诊断的分段视图。 */
function segmentsView(degraded?: unknown): any {
  const seg = (name: string, text: string, extra: Record<string, unknown> = {}) => ({ name, text, surface: 'section', ...extra })
  return {
    sources: [
      { source: 'harness-identity', segments: [seg('identity', 'You are helpful.')] },
      { source: 'deployment-persona', segments: [seg('persona', 'Be terse.', { rewrittenByWaterfall: true })] },
      { source: 'preset-persona', segments: [] },
      { source: 'atelier-section', segments: [seg('atelier:brief', 'brief text', { layer: 'project-dsh', planName: 'brief' })] },
      { source: 'tool-guidance', segments: [seg('tools:sdk', 'tool text', { surface: 'tool' })] },
      { source: 'runtime-context', segments: [seg('ctx', 'ctx text', { surface: 'context', shadowedBy: { visibility: 'opaque' } })] },
      { source: 'tool-declaration', segments: [seg('decl', 'decl text', { shadowedBy: { visibility: 'visible', displaced: 'preset scope' } })] },
    ],
    unattributed: [seg('unknown:section', 'unknown text')],
    diagnostics: [{ code: 'alias-mismatch', name: 'atelier:brief', message: 'alias differs' }],
    ...(degraded === undefined ? {} : { degraded }),
  }
}

const FULL_VIEW: any = {
  agent: 'reviewer', assembledAt: 'now', scanId: 7, cwd: '/work',
  segments: segmentsView(),
  sideEffects: [{ message: '执行了一次 assemble()' }],
  notes: [{ message: '读面给的注记' }],
  missing: [],
}
// degraded 挂在 **view 顶层**（previewTierOf 读 view.degraded），不是 segments 里。
const STATIC_VIEW: any = {
  agent: 'reviewer', assembledAt: 'now', scanId: 8, cwd: null,
  segments: segmentsView(),
  degraded: { tier: 'static', reason: 'host-config 缺失', missing: [{ item: 'host-config', reason: '读面没给' }] },
  sideEffects: [], notes: [], missing: [{ item: 'host-config', reason: '读面没给' }],
  plan: { sections: [{ name: 'persona', executable: true }, { name: 'brief', executable: false }] },
  staticConfig: [{ id: 'row-1', config: { model: 'x' } }],
}
const CHAIN_VIEW: any = {
  agent: 'reviewer', assembledAt: 'now', scanId: 9, cwd: '/work',
  segments: segmentsView(),
  degraded: { tier: 'chain-exhausted', reason: '链耗尽', missing: [], report: { candidates: [{ route: { provider: 'acme', model: 'chat' } }, { route: undefined }], selectedBy: 'none' } },
  sideEffects: [], notes: [], missing: [],
}
const EMPTY_VIEW: any = {
  agent: 'reviewer', assembledAt: 'now', scanId: 10, cwd: '/work',
  segments: segmentsView(), degraded: { tier: 'empty', reason: '空态', missing: [] },
  sideEffects: [], notes: [], missing: [],
}

function previewPanel(t: typeof testT, request: unknown, extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(h(PromptPreviewPanel, {
    t,
    state: { ...INITIAL_PREVIEW_PANEL_STATE, agent: 'reviewer', request } as any,
    agentList: { status: 'ready', names: ['reviewer', 'coder'] },
    wired: true,
    onAgent: () => {},
    onRequest: () => {},
    onToggleGroup: () => {},
    ...extra,
  }))
}

function promptsPage(t: typeof testT, extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(h(PromptsPageView, {
    t,
    lineage: lineageOfSnapshot(fixture()),
    state: INITIAL_PROMPTS_PAGE_STATE,
    ...extra,
  }))
}

describe('批次四：中文逐字不变', () => {
  it('别名详情：事实表、目标池、解析链、使用者、fan-in、重映射', () => {
    const html = aliasBody(testT)
    expect(html).toContain('<dt>空间</dt>')
    expect(html).toContain('合并 · project · .dsh')
    expect(html).toContain('<dt>目标</dt>')
    expect(html).toContain('打开模型详情')
    expect(html).toContain('目标池 · 顺序即优先级（3 项）')
    // 池里三种状态都出现：命中（fast）/ 停用（gpu-a）/ 不存在（ghost）。
    // 「未到达」需要第二个可用目标，由下面的助手级断言覆盖。
    expect(html).toContain('命中')
    expect(html).toContain('停用')
    expect(html).toContain('不存在')
    expect(html).toContain('解析链诊断')
    expect(html).toContain('解析链诊断（agent reviewer）')
    // 候选数来自 aliasCandidatesOf：按 orderIndex 对齐本别名那一步（fixture 只有 1 条）。
    expect(html).toContain('候选 1 个 · reasoning effort 来源：目标条目 · 只读现有快照')
    expect(html).toContain('来自 /agent-atelier/chain 的解析报告；页面不重跑引擎。')
    expect(html).toContain('使用者（Agent ×1）')
    expect(html).toContain('同线路别名（fan-in）')
    expect(html).toContain('重映射影响预览')
    expect(html).toContain('新目标 gpu-b · acme/gpu2')
    expect(html).toContain('受影响（Agent ×1）')
    expect(html).toContain('只读服务端投影：预览不改写、不重跑引擎')
  })

  it('别名详情：三种链状态各有自己的说法', () => {
    expect(aliasBody(testT, aliasRowOf('smart'), CHAIN_IDLE)).toContain('解析链未读取（按需读面 /agent-atelier/chain）。')
    expect(aliasBody(testT, aliasRowOf('smart'), CHAIN_LOADING)).toContain('正在读取 reviewer 的解析链…')
    expect(aliasBody(testT, aliasRowOf('smart'), CHAIN_ERROR)).toContain('解析链读取失败：boom')
    expect(aliasBody(testT, aliasRowOf('smart'), CHAIN_ERROR)).toContain('重试')
  })

  it('提示词预览：四档横幅与标题', () => {
    expect(previewPanel(testT, { status: 'ready', view: FULL_VIEW })).toContain('本次预览读的是宿主真实装配产物')
    expect(previewPanel(testT, { status: 'ready', view: STATIC_VIEW })).toContain('非宿主装配结果')
    expect(previewPanel(testT, { status: 'ready', view: CHAIN_VIEW })).toContain('链耗尽：模型链没有选中任何路由')
    expect(previewPanel(testT, { status: 'ready', view: EMPTY_VIEW })).toContain('空态：连 agent 文档与模型链都取不到')
    expect(previewPanel(testT, { status: 'ready', view: FULL_VIEW })).toContain('系统提示词预览')
    expect(previewPanel(testT, { status: 'ready', view: FULL_VIEW })).toContain('按来源分段：谁注册的')
  })

  it('提示词预览：来源标题带圈号、注册者、段内块说明', () => {
    const html = previewPanel(testT, { status: 'ready', view: FULL_VIEW })
    expect(html).toContain('① harness identity')
    expect(html).toContain('⑤ 工具说明节')
    expect(html).toContain('⑦ 工具声明')
    expect(html).toContain('本仓 sink 注册的节（atelier: 前缀）')
    expect(html).toContain('本版没有段内块数据源')
    expect(html).toContain('诊断信号（不是错误）')
    expect(html).toContain('未归因段')
    expect(html).toContain('账本没记、产物也认不出一级来源：如实列出，不猜。')
  })

  it('提示词预览：新鲜度条与副作用', () => {
    const html = previewPanel(testT, { status: 'ready', view: FULL_VIEW })
    expect(html).toContain('装配时刻')
    expect(html).toContain('本次请求序号')
    expect(html).toContain('装配所用 agent')
    expect(html).toContain('扫描起点')
    expect(html).toContain('文件 mtime')
    expect(html).toContain('不可用')
    expect(html).toContain('自动重载')
    expect(html).toContain('不做')
    expect(html).toContain('预览会真实执行装配链')
    expect(html).toContain('：这条路由会真的跑一次宿主装配，不是静态推断。')
  })

  it('提示词预览：未读 / 读取中 / 失败 / 未接线', () => {
    expect(previewPanel(testT, { status: 'idle' })).toContain('还没读取预览。选一个 agent 后点「读取预览」')
    expect(previewPanel(testT, { status: 'loading', agent: 'reviewer' })).toContain('正在装配 reviewer 的系统提示词…')
    expect(previewPanel(testT, { status: 'error', agent: 'reviewer', message: 'boom' })).toContain('预览读取失败：boom')
    expect(renderToStaticMarkup(h(PromptPreviewPanel, {
      t: testT, state: INITIAL_PREVIEW_PANEL_STATE, agentList: { status: 'ready', names: [] }, wired: false,
    }))).toContain('没有接入预览读面')
  })

  it('提示词页：标题、计数、空态、卡片、按钮', () => {
    const html = promptsPage(testT, { onDraft: () => {}, onSave: () => {}, onRevert: () => {} })
    expect(html).toContain('aria-label="系统提示词"')
    expect(html).toContain('5 条目')
    expect(html).toContain('停用 · 解析时跳过')
    // 卡片头只有「只读」（复用 registry.group.readOnly）；「内置 · 只读」是列表行的 tag。
    expect(html).toContain('>只读</span>')
    expect(html).toContain('无别名指向')
    expect(html).toContain('别名 ×1')
    expect(html).toContain('回退')
    expect(html).toContain('保存')
    expect(html).toContain('（无 sysPrompt —— 未调优）')
    expect(html).toContain('内置 / 合成条目只读：没有 registry 层文件可写。')
    expect(promptsPage(testT)).toContain('当前没有接入写通道，提示词只读。')
    expect(renderToStaticMarkup(h(PromptsPageView, {
      t: testT, lineage: lineageOfSnapshot({ ...fixture(), models: [], aliases: [] }), state: INITIAL_PROMPTS_PAGE_STATE,
    }))).toContain('还没有任何模型条目')
  })
})

describe('批次四：英文真的键化（§19 盲区助手的唯一防线）', () => {
  it('别名详情整块变英文', () => {
    const html = aliasBody(testTEn)
    expect(html).toContain('<dt>Space</dt>')
    expect(html).toContain('Merged · Project · .dsh')
    expect(html).toContain('<dt>Target</dt>')
    expect(html).toContain('Open the model details')
    expect(html).toContain('Target pool · order is priority (3 entries)')
    expect(html).toContain('Chain diagnostics')
    expect(html).toContain('Chain diagnostics (agent reviewer)')
    expect(html).toContain('Users (Agents ×1)')
    expect(html).toContain('Aliases on the same route (fan-in)')
    expect(html).toContain('Remap impact preview')
    expect(html).toContain('New target gpu-b · acme/gpu2')
    expect(html).toContain('Affected (Agents ×1)')
    // 反向：这些位置一个中文都不该剩。
    expect(html).not.toContain('目标池')
    expect(html).not.toContain('解析链诊断')
    expect(html).not.toContain('使用者（Agent ×')
    expect(html).not.toContain('重映射影响预览')
  })

  it('盲区助手 poolStateLabel / candidateRouteLabel / effortSourceLabel / chainVerdictOf', () => {
    expect(['selected', 'not-reached', 'unknown-model', 'disabled'].map((s) => poolStateLabel(testT, s as never)))
      .toEqual(['命中', '未到达', '不存在', '停用'])
    expect(['selected', 'not-reached', 'unknown-model', 'disabled'].map((s) => poolStateLabel(testTEn, s as never)))
      .toEqual(['Hit', 'Not reached', 'Missing', 'Disabled'])

    expect(candidateRouteLabel(testT, { route: undefined } as never)).toBe('（目标模型条目缺失）')
    expect(candidateRouteLabel(testTEn, { route: undefined } as never)).toBe('(the target model entry is missing)')

    expect(['chain', 'agent', 'none'].map((s) => effortSourceLabel(testT, s as never))).toEqual(['目标条目', 'agent 默认', '未设置'])
    expect(['chain', 'agent', 'none'].map((s) => effortSourceLabel(testTEn, s as never))).toEqual(['Target entry', 'agent default', 'Not set'])

    const report = (CHAIN_READY as any).report
    expect(chainVerdictOf(testT, report, 'smart', false)).toEqual({ text: '命中 fast · acme/chat', tone: 'ok' })
    expect(chainVerdictOf(testTEn, report, 'smart', false).text).toBe('Hit fast · acme/chat')
    expect(chainVerdictOf(testT, report, 'nope', false).text).toBe('该 agent 的 modelOrder 未包含这个别名')
    expect(chainVerdictOf(testTEn, report, 'nope', false).text).toBe("This agent's modelOrder does not include the alias")
  })

  it('盲区助手 previewTierBanner / previewTierLabel / previewStaticNotice', () => {
    const tiers = ['full', 'chain-exhausted', 'static', 'empty'] as const
    expect(tiers.map((tier) => previewTierLabel(testT, tier))).toEqual(['完整装配', '链耗尽', '静态回退', '空态'])
    expect(tiers.map((tier) => previewTierLabel(testTEn, tier))).toEqual(['Full assembly', 'Chain exhausted', 'Static fallback', 'Empty'])
    // 四档横幅各自不同，且英文都不含中文。
    for (const tier of tiers) {
      expect(previewTierBanner(testTEn, tier)).not.toBe(previewTierBanner(testT, tier))
      expect(previewTierBanner(testTEn, tier)).not.toMatch(/[\u4e00-\u9fff]/)
    }
    expect(previewStaticNotice(testT)).toBe('非宿主装配结果')
    expect(previewStaticNotice(testTEn)).toBe('Not a host assembly result')
    // static 横幅把 notice 嵌进整句（嵌套 t 的兜底词已提到局部变量）。
    expect(previewTierBanner(testT, 'static')).toContain('非宿主装配结果')
    expect(previewTierBanner(testTEn, 'static')).toContain('Not a host assembly result')
  })

  it('盲区助手 promptActionLabel / promptPathLabel', () => {
    expect(promptActionLabel(testT, 'save', 'fast')).toBe('保存 fast 的 sysPrompt')
    expect(promptActionLabel(testT, 'revert', 'fast')).toBe('回退 fast 的 sysPrompt')
    expect(promptActionLabel(testTEn, 'save', 'fast')).toBe('Save the sysPrompt for fast')
    expect(promptActionLabel(testTEn, 'revert', 'fast')).toBe('Revert the sysPrompt for fast')

    expect(promptPathLabel(testT, { path: undefined } as never)).toBe('（内置，无文件）')
    expect(promptPathLabel(testTEn, { path: undefined } as never)).toBe('(built-in, no file)')
    expect(promptPathLabel(testTEn, { path: '/x' } as never)).toBe('/x')
  })

  it('提示词预览整块变英文', () => {
    const html = previewPanel(testTEn, { status: 'ready', view: FULL_VIEW })
    expect(html).toContain('aria-label="System prompt preview"')
    expect(html).toContain('① Harness identity')
    expect(html).toContain('⑤ Tool guidance sections')
    expect(html).toContain('⑦ Tool declarations')
    expect(html).toContain('Diagnostic signals (not errors)')
    expect(html).toContain('Unattributed segments')
    expect(html).toContain('Assembled at')
    expect(html).toContain('Auto reload')
    expect(html).toContain('The preview really runs the assembly chain')
    expect(html).not.toContain('系统提示词预览')
    expect(html).not.toContain('诊断信号')
    expect(html).not.toContain('未归因段')
  })

  it('提示词页整块变英文', () => {
    const html = promptsPage(testTEn, { onDraft: () => {}, onSave: () => {}, onRevert: () => {} })
    expect(html).toContain('aria-label="System prompts"')
    expect(html).toContain('5 entries')
    expect(html).toContain('Disabled · skipped during resolution')
    expect(html).toContain('>Read-only</span>')
    expect(html).toContain('No alias points here')
    expect(html).toContain('Aliases ×1')
    expect(html).toContain('Revert')
    expect(html).toContain('Save')
    expect(html).toContain('(no sysPrompt — untuned)')
    expect(html).toContain('Built-in / synthesized entries are read-only: there is no registry layer file to write.')
    expect(html).not.toContain('系统提示词')
    expect(html).not.toContain('停用 · 解析时跳过')
    expect(promptsPage(testTEn)).toContain('No write channel is wired up, so prompts are read-only.')
  })

  it('其余预览助手在英文座位下也是英文', () => {
    expect(previewSourceTitle(testTEn, 'harness-identity')).toBe('Harness identity')
    expect(previewSourceRegistrant(testTEn, 'harness-identity')).toContain('Registered inline')
    expect(previewShadowText(testTEn, { visibility: 'opaque' } as never)).toBe('The shadowing relation is not visible')
    expect(previewShadowText(testTEn, { visibility: 'visible', displaced: 'preset scope' } as never))
      .toBe('Shadows a same-name registration (preset scope)')
    expect(previewSegmentTags(testTEn, { name: 'a', surface: 'section', text: '', rewrittenByWaterfall: true } as never)[0]?.text)
      .toBe('Rewritten by a waterfall')
    expect(previewSegmentTags(testTEn, { name: 'a', surface: 'section', text: '', layer: 'project-dsh' } as never)[0]?.text)
      .toBe('From project-dsh')
    expect(previewMtimeNote(testTEn)).not.toMatch(/[\u4e00-\u9fff]/)
    expect(previewNoAutoReloadNote(testTEn)).not.toMatch(/[\u4e00-\u9fff]/)
    expect(previewSideEffectHeadline(testTEn)).toBe('The preview really runs the assembly chain')
    expect(previewMissingLines(testTEn, { tier: 'static', reason: 'x', missing: [{ item: 'host-config', reason: 'nope' }] } as never))
      .toEqual(['host-config: nope'])
    expect(previewDiagnosticLines(testTEn, [{ code: 'alias-mismatch', name: 'n', message: 'm' }] as never))
      .toEqual(['alias-mismatch · n: m'])
    expect(previewChainSkipLines(testTEn, { tier: 'chain-exhausted', reason: 'x', missing: [], report: { candidates: [{ route: { provider: 'acme', model: 'chat' } }], selectedBy: 'none' } } as never)[0])
      .toBe('1 candidates · selected by: nothing (chain exhausted)')
    expect(previewFreshnessLines(testTEn, { agentName: 'a', cwd: null, assembledAt: 'now', scanId: 1 })[3]?.value)
      .toBe('User-global (no project root)')
    expect(buildPreviewSourceRows(testTEn, segmentsView())[0]?.registrant).not.toMatch(/[\u4e00-\u9fff]/)
  })
})
