// @vitest-environment jsdom
/**
 * 诊断渲染点翻译（票 #105）：tier A 的 `messageKey` + `params` 在**渲染点**翻。
 *
 * 三条纪律来自 ADR-0010：
 * - 翻译发生在渲染点（进 store 前拿不到 `ctx`；切语言不重取快照）；
 * - `message` 永久保留，键缺席 / 键不认识时退回它；
 * - **永不把键名上屏**。
 *
 * 这里按「渲染点」逐处断言，不是断言助手本身：每个 `describe` 对应一个真实
 * 上屏位置，中文座位读中文、英文座位读英文、缺键退回原文、原文里没有裸键名。
 * 简报 §24 的结论是「守卫绿不算数」——盲区助手的验收必须有一条「英文座位下
 * 读到英文」的断言，所以每条断言都成对出现。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AdvisorPanel } from '../src/client/features/advisor.tsx'
import { OperationHistory } from '../src/client/features/operation-history.tsx'
import { PlanPreview } from '../src/client/features/editor-parts.tsx'
import { PromptPreviewPanel } from '../src/client/chunks/registry/prompt-preview.tsx'
import { INITIAL_PREVIEW_PANEL_STATE } from '../src/client/chunks/registry/prompt-preview-model.ts'
import { diagnosticText } from '../src/control/client-contract/diagnostic-text.ts'
import { poolReasonLabel } from '../src/client/chunks/registry/alias-detail.ts'
import { writeLinesOf } from '../src/client/chunks/registry/model-detail.ts'
import zh from '../src/client/locales/zh.ts'
import { testT, testTEn, withTranslator } from './support/i18n.ts'
import { agentResourceFrom, modelResourceFrom } from './support/read-responses.ts'

import type { ControlSnapshot } from '../src/control/index.ts'
import type { AgentDefinition } from '../src/contract/index.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import type { PromptPreviewView } from '../src/dsh/client/chunk-contracts.ts'

/** 中文断言用的键名：任何断言里都不许出现这些字符串（裸键名上屏）。 */
const BARE_KEYS = [
  'diagnostic.finding.unknownAlias.notInRegistry',
  'diagnostic.finding.unknownModelTarget',
  'diagnostic.write.invalidEdit.modelNotInFile',
  'diagnostic.preview.missing.noLiveSession',
  'diagnostic.segment.aliasMismatch',
  'diagnostic.agent.invalidAgentName',
  'diagnostic.alias.invalidRegistry.unknownKey',
]

function noBareKey(html: string): void {
  for (const key of BARE_KEYS) expect(text(html)).not.toContain(key)
  expect(text(html)).not.toContain('diagnostic.')
}

/**
 * react-dom/server 会把 `"` 转成 `&quot;`、`'` 转成 `&#x27;`。断言读的是**上屏
 * 文本**，所以先把实体还原再比；否则「英文原文里有引号」这类断言会被转义绊倒。
 */
function text(html: string): string {
  return html
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
}

const CJK = /[\u4e00-\u9fff]/

/* ── 渲染点 ①：顾问面板的三族发现行 ─────────────────────────────── */

const AGENT: ControlSnapshot['agents'][number] = {
  agentName: 'atlas',
  name: 'Atlas',
  description: 'Reviews code.',
  body: 'You review code.',
  digests: TEST_DIGESTS,
  modelOrder: ['smart'],
  source: 'user-dsh',
  origin: 'user',
  providerId: 'user-dsh',
  extra: {},
  path: '/fixtures/atlas.agent.md',
}

function advisorSnapshot(findings: ControlSnapshot['findings']): ControlSnapshot {
  return {
    agents: [AGENT],
    models: [],
    aliases: [],
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings,
    assemblies: {},
    scope: { cwd: null, projectRoot: null },
  }
}

function renderAdvisor(findings: ControlSnapshot['findings'], t: typeof testT): string {
  const value = advisorSnapshot(findings)
  return withTranslator(t, () => renderToStaticMarkup(h(AdvisorPanel, {
    findings: value.findings,
    assemblies: value.assemblies,
    models: value.models.map(modelResourceFrom),
    aliases: value.aliases,
    agents: value.agents.map((agent) => agentResourceFrom(agent as AgentDefinition)),
    selectedAgent: 'atlas',
    onSelectAgent: () => {},
  })))
}

describe('顾问面板：tier A 发现按渲染点翻译', () => {
  const keyed: ControlSnapshot['findings'] = [{
    origin: 'cross-layer',
    finding: {
      code: 'unknown-alias',
      severity: 'error',
      message: 'agent "atlas" modelOrder names alias "smart", which the registry does not have',
      messageKey: 'diagnostic.finding.unknownAlias.notInRegistry',
      params: { agentName: 'atlas', alias: 'smart' },
    },
  }]

  it('中文座位：同一条发现显示中文（参数代入）', () => {
    const html = renderAdvisor(keyed, testT)
    expect(text(html)).toContain('agent「atlas」的 modelOrder 指名了别名「smart」，但 registry 里没有它')
    expect(text(html)).not.toContain('which the registry does not have')
    noBareKey(text(html))
  })

  it('英文座位：同一条发现显示英文', () => {
    const html = renderAdvisor(keyed, testTEn)
    expect(text(html)).toContain('agent "atlas" modelOrder names alias "smart", which the registry does not have')
    expect(text(html)).not.toContain('指名了别名')
    noBareKey(text(html))
  })

  it('键缺席时退回 message，界面不出现裸键名', () => {
    const plain: ControlSnapshot['findings'] = [{
      origin: 'cross-layer',
      finding: { code: 'unknown-alias', severity: 'error', message: 'ghost finding' },
    }]
    const zh = renderAdvisor(plain, testT)
    expect(text(zh)).toContain('ghost finding')
    noBareKey(text(zh))
    const en = renderAdvisor(plain, testTEn)
    expect(text(en)).toContain('ghost finding')
    noBareKey(text(en))
  })

  it('三个发现族（cross-layer / agent-scan / registry-layer）都翻译', () => {
    const all: ControlSnapshot['findings'] = [
      {
        origin: 'cross-layer',
        finding: {
          code: 'unknown-model-target',
          severity: 'error',
          message: 'alias "smart" points at model "ghost", which the registry does not have',
          messageKey: 'diagnostic.finding.unknownModelTarget',
          params: { alias: 'smart', target: 'ghost' },
        },
      },
      {
        origin: 'agent-scan',
        diagnostic: {
          path: '/fixtures/atlas.agent.md',
          code: 'invalid-agent-name',
          message: '"Atlas" is not a kebab-case agent name',
          providerId: 'user-dsh',
          messageKey: 'diagnostic.agent.invalidAgentName',
          params: { name: 'Atlas', pattern: '[a-z]+' },
        },
      },
      {
        origin: 'registry-layer',
        diagnostic: {
          path: '/fixtures/registry.yaml',
          code: 'invalid-registry',
          message: 'unknown key "ghost" at line 1',
          messageKey: 'diagnostic.alias.invalidRegistry.unknownKey',
          params: { key: 'ghost', line: 1 },
        },
      },
    ]
    const zh = renderAdvisor(all, testT)
    expect(text(zh)).toContain('别名「smart」指向模型「ghost」，而 registry 里没有这个模型')
    expect(text(zh)).toContain('「Atlas」不是 kebab-case 的 agent 名（应匹配 [a-z]+）')
    expect(text(zh)).toContain('未知的键「ghost」（第 1 行）')
    noBareKey(text(zh))

    const en = renderAdvisor(all, testTEn)
    expect(text(en)).toContain('alias "smart" points at model "ghost", which the registry does not have')
    expect(text(en)).toContain('"Atlas" is not a kebab-case agent name (expected [a-z]+)')
    expect(text(en)).toContain('unknown key "ghost" at line 1')
    expect(text(en)).not.toMatch(CJK)
    noBareKey(text(en))
  })

  it('枚举词（严重度徽标、code）仍由界面侧展示，不走 wire 参数', () => {
    const html = renderAdvisor(keyed, testT)
    // code 是 wire 上的英文闭集值，原样上屏；不因为切了中文就翻译。
    expect(text(html)).toContain('unknown-alias')
    expect(text(html)).toContain('data-tone="danger"')
  })

  it('切换语言时同一份快照实时换语言（不重新取数）', () => {
    const snapshot = advisorSnapshot(keyed)
    const props = {
      findings: snapshot.findings,
      assemblies: snapshot.assemblies,
      models: snapshot.models.map(modelResourceFrom),
      aliases: snapshot.aliases,
      agents: snapshot.agents.map((agent) => agentResourceFrom(agent as AgentDefinition)),
      selectedAgent: 'atlas',
      onSelectAgent: () => {},
    }
    const zh = withTranslator(testT, () => renderToStaticMarkup(h(AdvisorPanel, {
      ...props,
    })))
    const en = withTranslator(testTEn, () => renderToStaticMarkup(h(AdvisorPanel, {
      ...props,
    })))
    expect(text(zh)).toContain('指名了别名')
    expect(text(en)).toContain('names alias')
    // 同一对象渲染两次得到两种语言：翻译只发生在渲染点。
    expect(snapshot.findings[0]).toBe(keyed[0])
  })
})

/* ── 渲染点 ②：写结果行（操作历史 / 写反馈） ────────────────────── */

describe('操作历史：写失败行按渲染点翻译', () => {
  const results = [{
    ok: false as const,
    file: '/fixtures/registry.yaml',
    code: 'conflict' as const,
    message: 'file changed on disk since it was composed: /fixtures/registry.yaml',
    messageKey: 'diagnostic.write.conflict.changedOnDisk' as const,
    params: { file: '/fixtures/registry.yaml' },
  }]

  function renderHistory(t: typeof testT): string {
    return withTranslator(t, () => renderToStaticMarkup(h(OperationHistory, {
      plan: null,
      reports: [{ results, workspace: 'Alpha' }],
    })))
  }

  it('中文座位：写失败原因显示中文', () => {
    const html = renderHistory(testT)
    expect(text(html)).toContain('文件在规划之后被改过：/fixtures/registry.yaml')
    noBareKey(text(html))
  })

  it('英文座位：写失败原因显示英文', () => {
    const html = renderHistory(testTEn)
    expect(text(html)).toContain('file changed on disk since it was composed: /fixtures/registry.yaml')
    expect(text(html)).not.toMatch(CJK)
    noBareKey(text(html))
  })

  it('键缺席时退回 message', () => {
    const plain = {
      results: [{
        ok: false as const,
        file: '/fixtures/registry.yaml',
        code: 'io-error' as const,
        message: 'EACCES: permission denied',
      }],
    }
    const html = withTranslator(testTEn, () => renderToStaticMarkup(h(OperationHistory, {
      plan: null, reports: [{ results: plain.results, workspace: 'Alpha' }],
    })))
    expect(text(html)).toContain('EACCES: permission denied')
    noBareKey(text(html))
  })
})

describe('计划预览：拒绝行按渲染点翻译', () => {
  const plan = {
    entries: [],
    rejections: [{
      code: 'invalid-edit' as const,
      editIndex: 2,
      message: 'model "ghost" is not in /fixtures/registry.yaml',
      messageKey: 'diagnostic.write.invalidEdit.modelNotInFile' as const,
      params: { modelName: 'ghost', file: '/fixtures/registry.yaml' },
    }],
  }

  it('中文座位显示中文，英文座位显示英文', () => {
    const zh = withTranslator(testT, () => renderToStaticMarkup(h(PlanPreview, {
      save: { status: 'planned', plan, edits: [] } as never,
      onCancel: () => {}, onConfirm: () => {},
    })))
    expect(text(zh)).toContain('模型「ghost」不在 /fixtures/registry.yaml 里')
    noBareKey(text(zh))

    const en = withTranslator(testTEn, () => renderToStaticMarkup(h(PlanPreview, {
      save: { status: 'planned', plan, edits: [] } as never,
      onCancel: () => {}, onConfirm: () => {},
    })))
    expect(text(en)).toContain('model "ghost" is not in /fixtures/registry.yaml')
    expect(text(en)).not.toMatch(CJK)
    noBareKey(text(en))
  })
})

/* ── 渲染点 ③：预览缺口与段诊断 ─────────────────────────────────── */

function previewState(view: PromptPreviewView): Parameters<typeof PromptPreviewPanel>[0]['state'] {
  return {
    ...INITIAL_PREVIEW_PANEL_STATE,
    agent: 'fast-agent',
    request: { status: 'ready', agent: 'fast-agent', view },
  }
}

function basePreviewView(patch: Partial<PromptPreviewView>): PromptPreviewView {
  return {
    agentName: 'fast-agent',
    cwd: '/work',
    assembledAt: '2026-11-26T05:00:00.000Z',
    scanId: 42,
    segments: { sources: [], unattributed: [], diagnostics: [] },
    sideEffects: [],
    notes: [],
    ...patch,
  }
}

function renderPreview(view: PromptPreviewView, t: typeof testT): string {
  return renderToStaticMarkup(h(PromptPreviewPanel, {
    t, state: previewState(view), agentList: { status: 'ready', names: ['fast-agent'] }, wired: true,
  }))
}

describe('预览面板：缺口与段诊断按渲染点翻译', () => {
  it('缺口项（missing.reason）中文座位读中文、英文座位读英文', () => {
    const view = basePreviewView({
      degraded: {
        tier: 'static',
        reason: '"fast-agent" has no live session right now',
        messageKey: 'diagnostic.preview.missing.noLiveSession',
        params: { agentName: 'fast-agent' },
        missing: [{
          item: 'live-agent',
          reason: '"fast-agent" has no live session right now',
          messageKey: 'diagnostic.preview.missing.noLiveSession',
          params: { agentName: 'fast-agent' },
        }],
      },
    })
    const zh = renderPreview(view, testT)
    expect(text(zh)).toContain('「fast-agent」当前没有活跃会话')
    noBareKey(text(zh))

    const en = renderPreview(view, testTEn)
    expect(text(en)).toContain('"fast-agent" has no live session right now')
    expect(text(en)).not.toMatch(CJK)
    noBareKey(text(en))
  })

  it('段诊断（diagnostic.message）中文座位读中文、英文座位读英文', () => {
    const view = basePreviewView({
      segments: {
        sources: [],
        unattributed: [],
        diagnostics: [{
          code: 'alias-mismatch',
          name: 'atelier:model-sys',
          message: 'host section name "atelier:model-sys" differs from the planned name',
          messageKey: 'diagnostic.segment.aliasMismatch',
          params: { host: 'atelier:model-sys', plan: 'model-system' },
        }],
      },
    })
    const zh = renderPreview(view, testT)
    expect(text(zh)).toContain('宿主装配名「atelier:model-sys」与本仓规划名「model-system」不一致')
    noBareKey(text(zh))

    const en = renderPreview(view, testTEn)
    expect(text(en)).toContain('host section name "atelier:model-sys" differs from')
    expect(text(en)).not.toMatch(CJK)
    noBareKey(text(en))
  })

  it('键缺席时缺口退回 reason，界面上仍是宿主原文', () => {
    const view = basePreviewView({
      degraded: {
        tier: 'empty',
        reason: 'registry 读不到：ENOENT registry.yaml',
        missing: [{ item: 'session', reason: 'registry 读不到：ENOENT registry.yaml' }],
      },
    })
    const html = renderPreview(view, testTEn)
    expect(text(html)).toContain('ENOENT registry.yaml')
    noBareKey(text(html))
  })
})

/* ── 渲染点 ④：别名链与写反馈 ───────────────────────────────────── */

describe('诊断渲染助手：键闭集之外的值一律退回原文', () => {
  it('不认识的键退回 fallback，绝不返回键名本身', () => {
    const text = diagnosticText(testT, {
      // 运行期可能来自更新的宿主：类型上说不可能，wire 上必须有兜底。
      messageKey: 'diagnostic.finding.doesNotExist' as never,
      params: { alias: 'smart' },
    }, 'fallback text')
    expect(text).toBe('fallback text')
    expect(text).not.toContain('diagnostic.')
  })

  it('无 messageKey 时直接退回 fallback', () => {
    expect(diagnosticText(testTEn, {}, 'raw')).toBe('raw')
  })

  it('params 原样代入（数字也代入，不 stringify 成对象）', () => {
    const text = diagnosticText(testT, {
      messageKey: 'diagnostic.alias.invalidRegistry.unknownKey',
      params: { key: 'ghost', line: 7 },
    }, 'fallback')
    expect(text).toBe('未知的键「ghost」（第 7 行）')
  })
})
/* ── 渲染点 ⑤：别名池原因与写反馈 ───────────────────────────────── */

describe('别名池原因：按 state 从词表取词，不读数据层文案', () => {
  const entries = [
    { index: 0, name: 'fast', state: 'selected' as const },
    { index: 1, name: 'slow', state: 'disabled' as const },
    { index: 2, name: 'ghost', state: 'unknown-model' as const },
    { index: 3, name: 'late', state: 'not-reached' as const },
  ]

  it('中文座位：四条原因都是中文词表里的说法', () => {
    expect(entries.map((entry) => poolReasonLabel(testT, entry)))
      .toEqual(['命中', 'available:false · 解析时跳过', '目标模型条目不存在', '前序目标已命中，未到达'])
  })

  it('英文座位：四条原因都是英文（数据层的中文原句一个字都不露）', () => {
    const labels = entries.map((entry) => poolReasonLabel(testTEn, entry))
    expect(labels).toEqual([
      'Matched',
      'available:false, skipped during resolution',
      'Target model entry does not exist',
      'Not reached: an earlier target already matched',
    ])
    for (const label of labels) expect(label).not.toMatch(CJK)
  })

  /**
   * 池原因有**专用**词表，不许复用 chainSkip.*。
   *
   * 第一版复用了 chainSkip.*，两条措辞因此漂移（`命中` → `本次命中`、
   * `available:false · 解析时跳过` → `available:false，解析时跳过`），被 `f1bac54`
   * 判为回归还原。根因是 chainSkip.hit / chainSkip.unavailable 还被
   * candidateSkipText 与 prompt-preview-model.ts 共用——改共用键会连带改动另外两个面。
   *
   * 这条断言钉的是「池原因取自专用命名空间」，与措辞无关：只要有人把
   * poolReasonLabel 改回复用 chainSkip.*，它就变红。
   */
  it('池原因走 registry.alias.poolReason.* 专用键，不复用 chainSkip.*', () => {
    for (const entry of entries) {
      const label = poolReasonLabel(testT, entry)
      const fromPoolReason = Object.entries(zh)
        .filter(([key]) => key.startsWith('registry.alias.poolReason.'))
        .map(([, value]) => value)
      expect(fromPoolReason, 'poolReason 词表里应能取到这一条：' + entry.state).toContain(label)
    }
  })
})

describe('写反馈：写结果行的 message 按渲染点翻译', () => {
  const outcome = {
    status: 'failed' as const,
    changedCount: 0,
    rows: [{
      ok: false as const,
      editIndex: 0,
      file: '/fixtures/registry.yaml',
      code: 'invalid-edit' as const,
      message: 'model "ghost" is not in /fixtures/registry.yaml',
      messageKey: 'diagnostic.write.invalidEdit.modelNotInFile' as const,
      params: { modelName: 'ghost', file: '/fixtures/registry.yaml' },
    }],
  }

  it('中文座位：写失败行显示中文', () => {
    const lines = writeLinesOf(testT, outcome)
    expect(lines[0]?.text).toContain('模型「ghost」不在 /fixtures/registry.yaml 里')
  })

  it('英文座位：写失败行显示英文', () => {
    const lines = writeLinesOf(testTEn, outcome)
    expect(lines[0]?.text).toContain('model "ghost" is not in /fixtures/registry.yaml')
    expect(lines[0]?.text ?? '').not.toMatch(CJK)
  })

  it('键缺席时退回 message（宿主原文照旧可见）', () => {
    const plain = {
      ...outcome,
      rows: [{
        ok: false as const,
        editIndex: 0,
        file: '/fixtures/registry.yaml',
        code: 'io-error' as const,
        message: 'EACCES: permission denied',
      }],
    }
    const lines = writeLinesOf(testTEn, plain)
    expect(lines[0]?.text).toContain('EACCES: permission denied')
  })
})

describe('写通道把 messageKey 透传到 UI 行', () => {
  it('资源写计划拒绝行不丢 messageKey / params', async () => {
    const { createRegistryWriter } = await import('../src/client/ui-core/registry-writes.ts')
    const writer = createRegistryWriter({
      planModelWrite: async () => ({
        entries: [],
        rejections: [{
          code: 'invalid-edit' as const,
          message: 'model "ghost" is not in /fixtures/registry.yaml',
          messageKey: 'diagnostic.write.invalidEdit.modelNotInFile' as const,
          params: { modelName: 'ghost', file: '/fixtures/registry.yaml' },
          editIndex: 0,
          file: '/fixtures/registry.yaml',
        }],
        base: 'base',
      }),
      applyModelWrite: async () => { throw new Error('must not apply') },
      planAliasWrite: async () => { throw new Error('unexpected alias plan') },
      applyAliasWrite: async () => { throw new Error('unexpected alias apply') },
      reloadAfterWrite: async () => { throw new Error('must not reload') },
    })
    const outcome = await writer.run([{ kind: 'deleteModel', modelName: 'ghost' }], { signal: new AbortController().signal })
    const row = outcome.rows[0]
    expect(row?.ok).toBe(false)
    expect(row?.ok === false ? row.messageKey : undefined).toBe('diagnostic.write.invalidEdit.modelNotInFile')
    expect(row?.ok === false ? row.params : undefined).toEqual({ modelName: 'ghost', file: '/fixtures/registry.yaml' })
  })
})
