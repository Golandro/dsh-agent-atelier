// @vitest-environment jsdom
/**
 * 票 #109：预览的 `notes` / `sideEffects` 键化。
 *
 * #105 只接了**诊断**（`DiagnosticWire` 有 `messageKey`）。`notes` / `sideEffects`
 * 当时是 `readonly string[]`——没有可承载键的对象，`diagnosticText` 的签名在类型
 * 层面就进不去。本票把两者改成 `{ message, messageKey?, params? }[]`（与
 * `DiagnosticWire` 同构），于是 #99 放进字典的 9 条键第一次发得出去。
 *
 * 三条验收各自对应一组断言：
 * 1. **中文逐字不变**——键化不许顺手改写中文（#105 踩过一次：复用词表导致
 *    `命中` → `本次命中`）。这里用**发射点原文**做期望值，不是字典值。
 * 2. **英文座位全变英文**——端到端渲染整块面板，全 html 零 CJK。
 * 3. **9 条键被消费**——`diagnostic.preview.notes.*` 6 + `diagnostic.preview.sideEffects.*` 3。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  PROMPT_PREVIEW_SIDE_EFFECTS,
} from '../src/contract/prompt-preview-route.ts'
import {
  PromptPreviewPanel,
} from '../src/client/chunks/registry/prompt-preview.tsx'
import { INITIAL_PREVIEW_PANEL_STATE } from '../src/client/chunks/registry/prompt-preview-model.ts'
import zh from '../src/client/locales/zh.ts'
import en from '../src/client/locales/en.ts'
import { diagnosticText } from '../src/control/client-contract/diagnostic-text.ts'
import { testT, testTEn } from './support/i18n.ts'
import { fullView } from './prompt-preview-ui/fixtures.ts'

import type { PromptPreviewView } from '../src/dsh/client/chunk-contracts.ts'

const CJK = /[\u4e00-\u9fff]/

/** react-dom/server 会把 `'` 转成 `&#x27;`、`"` 转成 `&quot;`；断言读的是上屏文本。 */
function text(html: string): string {
  return html
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
}

/**
 * 真实档位 ① 的形状：notes / sideEffects 全部带键，`message` 是**发射点原文**。
 *
 * 不用 `fullView()` 的默认夹具——那里刻意留未键化的短句，用来测「原样透传」这条
 * 独立行为（`preview-panel.test.ts` 的断言）。本文件测的是键化之后的路径。
 */
function keyedView(overrides: Partial<PromptPreviewView> = {}): PromptPreviewView {
  return fullView({
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [
      { message: '新鲜度：只带装配时刻（assembledAt）与本次请求的 scanId；本仓没有文档 mtime 的数据源，因此不提供 mtime，也不假装文档是新的。', messageKey: 'diagnostic.preview.notes.freshness' },
      { message: '本次装配的 scope 上没有本仓注册的节：产物里的节来自别的插件，它们不写本仓账本，因此不归因。', messageKey: 'diagnostic.preview.notes.noAtelierSections' },
      { message: '档位 ②：装配没有发生，因此没有 assembly；report 是链解析引擎的原样输出。', messageKey: 'diagnostic.preview.notes.tierChainExhausted' },
      { message: '档位 ④：空态。错误原文在 degraded.reason，未改写。', messageKey: 'diagnostic.preview.notes.tierEmpty' },
      { message: '档位 ③：这不是宿主装配结果——没有跑 assemble()，没有 waterfall，也没有工具声明。', messageKey: 'diagnostic.preview.notes.tierStatic' },
      { message: 'staticConfig 来自宿主 loader 的 fiber.effectiveConfig（补丁合成后、!!js 已求值）。', messageKey: 'diagnostic.preview.notes.staticConfigSource' },
    ],
    ...overrides,
  })
}

function renderFull(t: typeof testT, view: PromptPreviewView = fullView()): string {
  return renderToStaticMarkup(h(PromptPreviewPanel, {
    t,
    state: { ...INITIAL_PREVIEW_PANEL_STATE, agent: 'fast-agent', request: { status: 'ready', agent: 'fast-agent', view } },
    agentList: { status: 'ready', names: ['fast-agent'] },
    wired: true,
  }))
}

/* ── 1. 中文逐字不变（期望值取自发射点，不是字典） ─────────────────── */

describe('中文逐字不变：键化不改写原有措辞', () => {
  /**
   * 这六条是**改形状之前**实际写进 `notes` 数组的原文，逐字抄自
   * `src/dsh/host/prompt-preview.ts` 的历史实现。它们是「中文逐字不变」的
   * 唯一可信期望值——拿字典值当期望值等于让实现给自己判卷（#105 的教训）。
   */
  const EMITTED_BEFORE = {
    freshness: '新鲜度：只带装配时刻（assembledAt）与本次请求的 scanId；本仓没有文档 mtime 的数据源，因此不提供 mtime，也不假装文档是新的。',
    noAtelierSections: '本次装配的 scope 上没有本仓注册的节：产物里的节来自别的插件，它们不写本仓账本，因此不归因。',
    tierChainExhausted: '档位 ②：装配没有发生，因此没有 assembly；report 是链解析引擎的原样输出。',
    tierEmpty: '档位 ④：空态。错误原文在 degraded.reason，未改写。',
    tierStatic: '档位 ③：这不是宿主装配结果——没有跑 assemble()，没有 waterfall，也没有工具声明。',
    staticConfigSource: 'staticConfig 来自宿主 loader 的 fiber.effectiveConfig（补丁合成后、!!js 已求值）。',
  } as const

  it('字典里 6 条 notes 的值就是原来上屏的中文（逐字）', () => {
    for (const [slot, original] of Object.entries(EMITTED_BEFORE)) {
      const key = 'diagnostic.preview.notes.' + slot
      expect(zh[key as keyof typeof zh], key).toBe(original)
    }
  })

  it('sideEffects 三条常量原文不变', () => {
    expect(PROMPT_PREVIEW_SIDE_EFFECTS.map((note) => note.message)).toEqual([
      '本接口会真实执行 system-prompt/assemble waterfall 的每个 handler：任何插件注册的 handler 都会被调用，它自己的副作用（IO、缓存、日志）照常发生。',
      '只读指的是不改 agent 文档、不改 registry、不写会话；不是「无副作用」。',
      '装配产物是「此刻这一次调用」的结果，不等于任何真实回合：handler 可以按自己的状态返回不同文本，工具声明也只是本次解析的可见集。',
    ])
  })

  it('中文座位渲染出来的 notes 与改形状之前逐字相同', () => {
    const html = renderFull(testT, fullView({
      notes: [{ message: EMITTED_BEFORE.freshness, messageKey: 'diagnostic.preview.notes.freshness' }],
    }))
    expect(text(html)).toContain(EMITTED_BEFORE.freshness)
  })
})

/* ── 2. 英文座位：端到端零 CJK ───────────────────────────────────── */

describe('英文座位渲染档位 ①：全 html 零 CJK', () => {
  it('整块面板（含 notes 与 sideEffects）在英文座位下一个中文字符都不出现', () => {
    const html = renderFull(testTEn, keyedView())
    const offenders = html.match(new RegExp(CJK.source + '[^<>]*', 'g')) ?? []
    expect(offenders, '英文座位下仍上屏的中文片段：' + JSON.stringify(offenders)).toEqual([])
    expect(html).not.toMatch(CJK)
  })

  it('三条 sideEffects 在英文座位下变成英文', () => {
    const html = renderFull(testTEn, keyedView())
    for (const key of [
      'diagnostic.preview.sideEffects.executesWaterfall',
      'diagnostic.preview.sideEffects.notSideEffectFree',
      'diagnostic.preview.sideEffects.pointInTime',
    ] as const) {
      expect(text(html), key).toContain(en[key])
      expect(text(html), key).not.toContain(zh[key])
    }
  })

  it('六条 notes 在英文座位下变成英文', () => {
    const html = renderFull(testTEn, keyedView())
    for (const slot of [
      'freshness', 'noAtelierSections', 'tierChainExhausted',
      'tierEmpty', 'tierStatic', 'staticConfigSource',
    ]) {
      const key = 'diagnostic.preview.notes.' + slot
      expect(text(html), key).toContain(en[key as keyof typeof en])
    }
    expect(html).not.toMatch(CJK)
  })
})

/* ── 3. 9 条孤儿键被真正消费 ─────────────────────────────────────── */

describe('9 条孤儿键被消费', () => {
  const NOTES = [
    'diagnostic.preview.notes.freshness',
    'diagnostic.preview.notes.noAtelierSections',
    'diagnostic.preview.notes.tierChainExhausted',
    'diagnostic.preview.notes.tierEmpty',
    'diagnostic.preview.notes.tierStatic',
    'diagnostic.preview.notes.staticConfigSource',
  ] as const
  const SIDE = [
    'diagnostic.preview.sideEffects.executesWaterfall',
    'diagnostic.preview.sideEffects.notSideEffectFree',
    'diagnostic.preview.sideEffects.pointInTime',
  ] as const

  it('每条键都能被 diagnosticText 翻出来（不是键名本身）', () => {
    for (const key of [...NOTES, ...SIDE]) {
      const out = diagnosticText(testT, { messageKey: key }, 'FALLBACK')
      expect(out, key).not.toBe('FALLBACK')
      expect(out, key).not.toBe(key)
      expect(out, key).toBe(zh[key])
      expect(out, key).not.toContain('diagnostic.')
    }
  })

  it('sideEffects 常量三条都带 messageKey', () => {
    expect(PROMPT_PREVIEW_SIDE_EFFECTS.map((note) => note.messageKey)).toEqual([...SIDE])
  })
})

/* ── 4. 键缺席 / 未知键：退回 message，永不吐键名 ────────────────── */

describe('退路：键缺席或未知时读 message 原文', () => {
  it('无 messageKey 的 note 原样上屏', () => {
    const view = fullView({
      notes: [{ message: '读面给的一条未键化注记' }],
      sideEffects: [{ message: '一条未键化的副作用声明' }],
    })
    const html = renderFull(testTEn, view)
    expect(text(html)).toContain('读面给的一条未键化注记')
    expect(text(html)).toContain('一条未键化的副作用声明')
  })

  it('未知键退回 message，且界面上不出现键名', () => {
    const view = fullView({
      notes: [{ message: '原始注记', messageKey: 'diagnostic.preview.notes.doesNotExist' as never }],
      sideEffects: [{ message: '原始副作用', messageKey: 'diagnostic.preview.sideEffects.nope' as never }],
    })
    const html = renderFull(testT, view)
    expect(text(html)).toContain('原始注记')
    expect(text(html)).toContain('原始副作用')
    expect(html).not.toContain('diagnostic.')
  })
})

/* ── 5. 日志面仍读得到可读串（message 永久保留） ─────────────────── */

describe('日志面：message 永久保留', () => {
  it('每条 note 都同时带 message 与 messageKey，message 是完整可读串', () => {
    for (const note of PROMPT_PREVIEW_SIDE_EFFECTS) {
      expect(note.message.length).toBeGreaterThan(10)
      expect(note.message).toMatch(CJK) // 原文是中文，日志面读它
      expect(note.messageKey).toBeDefined()
    }
  })
})
