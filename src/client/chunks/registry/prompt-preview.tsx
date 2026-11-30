/**
 * 系统提示词预览面板（票 85）：7 条来源分组可折叠、段内块可展开、改写 / 遮蔽 /
 * 降级标注、顶部新鲜度条与副作用提示。
 *
 * 位置：嵌在「系统提示词」页顶部（页签数不变——`panel-types.ts` 是 4 值封闭联合，
 * 新增第五个页签要同时改 4 处硬编码）。样式仍挂在 `.agent-atelier-page` 下。
 *
 * 数据纪律（规格 #82 §4、brief §1.7 / §8）：
 * - 只渲染宿主读面已经投影好的 `PromptSegmentsView`（经 `onPreviewRequest` 拿），
 *   本组件不重跑装配、不重跑层合并、不自己投影——chunk 也根本读不到 `src/assembly/`。
 * - 预览**不自动重载**：没有轮询、没有 `useEffect` 监听快照；只有用户点「读取预览 /
 *   重新读取」才发一次请求。新鲜度条如实写「文件 mtime 不可用」。
 * - `scanId` 是**每请求自增的序号**，不是数据代次：文案里不出现「数据代次」「加载代次」。
 * - 副作用先声明后执行：面板常驻「预览会真实执行装配链」，回答里的 `sideEffects`
 *   原样逐条展示（读面自己声明的说法，UI 不改写）。
 *
 * 四档降级（规格 §5）各有可见态：① 完整 / ② 链耗尽（附候选与未命中原因）/
 * ③ 静态回退（标「非宿主装配结果」并逐项列 missing）/ ④ 空态错误。
 */
/** @jsxRuntime automatic @jsxImportSource react */
import { createElement as h } from 'react'
import type { ReactNode } from 'react'
import {
  buildPreviewSourceRows,
  buildUnattributedRows,
  isPreviewCollapsed,
  previewChainSkipLines,
  previewDiagnosticLines,
  previewFreshnessLines,
  previewMissingLines,
  previewMtimeNote,
  previewNoAutoReloadNote,
  previewPartCount,
  previewPartsUnavailable,
  previewSegmentCount,
  previewSideEffectHeadline,
  previewStaticNotice,
  previewTierBanner,
  previewTierLabel,
  previewTierOf,
} from './prompt-preview-model.ts'

import { diagnosticText } from '../../../control/index.ts'

import type {
  PromptPreviewView,
  PromptSegmentsView,
  PromptSourceId,
  RegistryTranslator,
} from '../../../dsh/client/chunk-contracts.ts'
import type { PromptPreviewPanelState, PreviewSourceRow, PreviewTag } from './prompt-preview-model.ts'

/* ── 受控视图 ─────────────────────────────────────────────────────── */

export interface PromptPreviewPanelProps {
  /** 译者座位（票 #100）。 */
  readonly t: RegistryTranslator
  readonly state: PromptPreviewPanelState
  /** 可预览的 agent 名（来自快照，页面已按名字排序）。 */
  readonly agents: readonly string[]
  /** 没有 `onPreviewRequest` 时面板只读：按钮禁用并说明没接读面。 */
  readonly wired: boolean
  readonly onAgent?: ((agentName: string) => void) | undefined
  readonly onRequest?: (() => void) | undefined
  readonly onToggleGroup?: ((source: PromptSourceId) => void) | undefined
}

/** 受控视图：SSR / 组件测试按状态直接渲染，不跑 effect、不发请求。 */
export function PromptPreviewPanel(props: PromptPreviewPanelProps): ReactNode {
  const request = props.state.request
  const view = request.status === 'ready' ? request.view : undefined
  return h(
    'section',
    {
      className: 'prompt-preview',
      'data-preview-panel': '1',
      'data-preview-tier': view === undefined ? 'none' : previewTierOf(view.degraded),
      'aria-label': props.t('registry.preview.panel.label'),
    },
    previewHead(props),
    freshnessBar(props.t, view),
    sideEffectBlock(props.t, view),
    previewBody(props, view),
  )
}

function previewHead(props: PromptPreviewPanelProps): ReactNode {
  const busy = props.state.request.status === 'loading'
  const agent = props.state.agent
  const view = props.state.request.status === 'ready' ? props.state.request.view : undefined
  return h(
    'div',
    { className: 'preview-head' },
    h('h3', { className: 'preview-title' }, props.t('registry.preview.panel.label')),
    // 段数徽标只在 ① 档出现：降级档装配没发生，报一个「0 段」会被读成
    // 「装配了但什么都没产出」。降级档换成「本次未装配」的措辞。
    view === undefined
      ? null
      : previewTierOf(view.degraded) === 'full'
        ? h('span', { className: 'tag tag-dim', 'data-preview-count': '1' },
            props.t('registry.preview.count', { segments: String(previewSegmentCount(view.segments)) }))
        : h('span', { className: 'tag tag-dim', 'data-preview-unassembled': '1' }, props.t('registry.preview.unassembled')),
    h('span', { className: 'dim preview-note' }, props.t('registry.preview.note')),
    // 段内块标注位在本版永不亮（没有数据源）；说清楚，别让人读成「没有子块」。
    h('span', { className: 'dim preview-note', 'data-preview-parts-note': '1' }, previewPartsUnavailable(props.t)),
    h('span', { className: 'preview-head-fill' }),
    props.agents.length === 0
      ? h('span', { className: 'dim preview-note' }, props.t('registry.preview.noAgents'))
      : h(
          'select',
          {
            className: 'select preview-agent',
            value: agent ?? '',
            'aria-label': props.t('registry.preview.agentSelect'),
            onChange: (event: { target: { value: string } }) => props.onAgent?.(event.target.value),
          },
          agent === null ? h('option', { value: '' }, props.t('registry.preview.agentPlaceholder')) : null,
          props.agents.map((name) => h('option', { key: name, value: name }, name)),
        ),
    h(
      'button',
      {
        type: 'button',
        className: 'btn btn-sm btn-primary',
        'data-preview-request': '1',
        disabled: !props.wired || busy || agent === null,
        onClick: () => props.onRequest?.(),
      },
      busy
        ? props.t('registry.preview.reading')
        : view === undefined ? props.t('registry.preview.read') : props.t('registry.preview.reread'),
    ),
  )
}

/** 顶部数据新鲜度条（Captain 裁决：没有 mtime 数据源，如实说不可用）。 */
function freshnessBar(t: RegistryTranslator, view: PromptPreviewView | undefined): ReactNode {
  const notRead = t('registry.preview.freshness.notRead')
  const lines = view === undefined
    ? [
        { label: t('registry.preview.freshness.assembledAt'), value: notRead, note: undefined },
        {
          label: t('registry.preview.freshness.scanId'),
          value: notRead,
          note: t('registry.preview.freshness.scanIdNoteShort'),
        },
        { label: t('registry.preview.freshness.agent'), value: notRead, note: undefined },
        { label: t('registry.preview.freshness.cwd'), value: notRead, note: undefined },
        {
          label: t('registry.preview.freshness.mtime'),
          value: t('registry.preview.freshness.unavailable'),
          note: previewMtimeNote(t),
        },
      ]
    : previewFreshnessLines(t, view)
  return h(
    'div',
    { className: 'preview-freshness', 'data-preview-freshness': '1' },
    lines.map((line) => h(
      'div',
      { key: line.label, className: 'preview-freshness-row' },
      h('span', { className: 'dim preview-freshness-label' }, line.label),
      h('span', { className: 'preview-freshness-value' }, line.value),
      line.note === undefined ? null : h('span', { className: 'dim preview-freshness-note' }, line.note),
    )),
    h('div', { className: 'preview-freshness-row' },
      h('span', { className: 'dim preview-freshness-label' }, t('registry.preview.freshness.autoReload')),
      h('span', { className: 'preview-freshness-value' }, t('registry.preview.freshness.autoReloadValue')),
      h('span', { className: 'dim preview-freshness-note' }, previewNoAutoReloadNote(t))),
  )
}

/** 副作用：面板常驻一句 + 读面声明逐条（每次回答都带）。 */
function sideEffectBlock(t: RegistryTranslator, view: PromptPreviewView | undefined): ReactNode {
  // sideEffects 每条带 messageKey（#109）：键在场就翻，缺席退回 message 原文。
  const declared = view === undefined ? [] : view.sideEffects
  return h(
    'div',
    { className: 'preview-side-effect', role: 'note', 'data-preview-side-effect': '1' },
    h('strong', null, previewSideEffectHeadline(t)),
    h('span', { className: 'dim' }, t('registry.preview.sideEffectNote')),
    declared.length === 0
      ? null
      : h('ul', { className: 'preview-side-effect-list' },
          declared.map((line, index) => h('li', { key: index }, diagnosticText(t, line, line.message)))),
  )
}

function previewBody(props: PromptPreviewPanelProps, view: PromptPreviewView | undefined): ReactNode {
  const request = props.state.request
  if (!props.wired) {
    return h('p', { className: 'dim preview-empty' }, props.t('registry.preview.unwired'))
  }
  if (request.status === 'idle') {
    return h('p', { className: 'dim preview-empty' }, props.t('registry.preview.idle'))
  }
  if (request.status === 'loading') {
    return h('p', { className: 'preview-status', role: 'status' }, props.t('registry.preview.loading', { agent: request.agent }))
  }
  if (request.status === 'error') {
    return h(
      'div',
      { className: 'preview-error', role: 'alert' },
      h('p', null, props.t('registry.preview.failed', { message: request.message })),
      h('button', { type: 'button', className: 'btn btn-sm', onClick: () => props.onRequest?.() }, props.t('shell.retry')),
    )
  }
  if (view === undefined) return null
  const tier = previewTierOf(view.degraded)
  // 段组只在「这次真的装配了」或「真有段」时出现：②③④ 档装配没发生，摆 7 个空组
  // 会让人以为「宿主装配了但什么都没产出」——那是另一种事实。① 档即使 0 段也摆，
  // 因为那时「7 条来源本次都没贡献」正是要看的结论（规格 §9 第 1 条）。
  const showGroups = tier === 'full' || previewSegmentCount(view.segments) > 0
  return h(
    'div',
    { className: 'preview-body' },
    tierBanner(props.t, tier, view),
    showGroups ? sourceGroups(props, view.segments) : null,
    unattributedBlock(props.t, view),
    diagnosticsBlock(props.t, view),
    notesBlock(props.t, view),
  )
}

function tierBanner(t: RegistryTranslator, tier: ReturnType<typeof previewTierOf>, view: PromptPreviewView): ReactNode {
  const tone = tier === 'full' ? 'tag-ok' : tier === 'static' ? 'tag-warn' : 'tag-err'
  return h(
    'div',
    { className: 'preview-tier', 'data-preview-tier': tier },
    h('span', { className: 'tag ' + tone }, previewTierLabel(t, tier)),
    h('span', { className: 'preview-tier-text' }, previewTierBanner(t, tier)),
    view.degraded === undefined
      ? null
      : h('span', { className: 'dim preview-tier-reason' }, t('registry.preview.reason', {
          reason: diagnosticText(t, view.degraded, view.degraded.reason),
        })),
    tier === 'static' ? h('span', { className: 'tag tag-warn' }, previewStaticNotice(t)) : null,
    missingBlock(t, view),
    chainBlock(t, view),
    // ③ 档的两块证据：本仓规划 + 生效 config。①②④ 档 plan 也可能在（②③ 有），
    // 但只有 ③ 档需要它来解释「宿主不可用」；按需渲染，不按档位硬编码。
    tier === 'static' ? planBlock(t, view) : null,
    tier === 'static' ? staticConfigBlock(t, view) : null,
  )
}

function missingBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const lines = previewMissingLines(t, view.degraded)
  if (lines.length === 0) return null
  return h(
    'div',
    { className: 'preview-missing', 'data-preview-missing': '1' },
    h('div', { className: 'preview-sub-title' }, t('registry.preview.missingTitle')),
    h('ul', { className: 'preview-missing-list' }, lines.map((line, index) => h('li', { key: index }, line))),
  )
}

function chainBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const lines = previewChainSkipLines(t, view.degraded)
  if (lines.length === 0) return null
  return h(
    'div',
    { className: 'preview-chain', 'data-preview-chain': '1' },
    h('div', { className: 'preview-sub-title' }, t('registry.preview.chainTitle')),
    h('ul', { className: 'preview-chain-list' }, lines.map((line, index) => h('li', { key: index }, line))),
  )
}

/**
 * ③ 档的 plan 行：本仓规划**不依赖宿主**，所以宿主面不可用时它仍然是真的。
 *
 * 这是「宿主装配跑不了，但本仓知道该装什么」的证据面——不摊开它，③ 档就只剩
 * 一句「不可用」，读者无法判断是缺宿主还是缺声明。
 */
function planBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const plan = view.plan
  if (plan === undefined) return null
  return h(
    'div',
    { className: 'preview-plan', 'data-preview-plan': '1' },
    h('div', { className: 'preview-sub-title' }, t('registry.preview.planTitle', { count: String(plan.sections.length) })),
    h('ul', { className: 'preview-plan-list' }, plan.sections.map((row) => h(
      'li',
      { key: row.name, 'data-preview-plan-row': row.name, className: row.executable ? '' : 'dim' },
      row.name + (row.executable ? '' : t('registry.preview.planRowNote')),
    ))),
  )
}

/**
 * ③ 档的生效 config 行：补丁合成后、`!!js` 已求值的那份。
 *
 * 拿不到时读面已经在 `missing` 里说了 `host-config`，这里就什么都不渲染——
 * 不拿未求值的原文顶替（那是在撒谎）。
 */
function staticConfigBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const rows = view.staticConfig
  if (rows === undefined || rows.length === 0) return null
  return h(
    'div',
    { className: 'preview-config', 'data-preview-config': '1' },
    h('div', { className: 'preview-sub-title' }, t('registry.preview.configTitle')),
    h('ul', { className: 'preview-config-list' }, rows.map((row) => h(
      'li',
      { key: row.id, 'data-preview-config-row': row.id },
      row.name + '：' + JSON.stringify(row.config),
    ))),
  )
}

function sourceGroups(props: PromptPreviewPanelProps, view: PromptSegmentsView): ReactNode {
  const rows = buildPreviewSourceRows(props.t, view)
  return h(
    'div',
    { className: 'preview-groups' },
    rows.map((row) => groupBlock(row, props)),
  )
}

function groupBlock(row: PreviewSourceRow, props: PromptPreviewPanelProps): ReactNode {
  const collapsed = isPreviewCollapsed(props.state.collapsed, row.source)
  return h(
    'section',
    {
      key: row.source,
      className: 'preview-group' + (row.empty ? ' empty' : ''),
      'data-preview-source': row.source,
      'data-preview-collapsed': collapsed ? '1' : '0',
    },
    h(
      'button',
      {
        type: 'button',
        className: 'preview-group-head',
        'aria-expanded': !collapsed,
        'data-preview-toggle': row.source,
        onClick: () => props.onToggleGroup?.(row.source),
      },
      h('span', { className: 'preview-group-caret' }, collapsed ? '▸' : '▾'),
      h('span', { className: 'preview-group-heading' }, row.heading),
      h('span', { className: 'tag tag-dim' }, props.t('registry.preview.segmentCount', { count: String(row.segments.length) })),
      h('span', { className: 'dim preview-group-registrant' }, row.registrant),
    ),
    collapsed
      ? null
      : row.empty
        ? h('p', { className: 'dim preview-group-empty' }, props.t('registry.preview.groupEmpty'))
        : h('div', { className: 'preview-group-body' }, row.segments.map((segment) => segmentBlock(props.t, segment))),
  )
}

function segmentBlock(
  t: RegistryTranslator,
  segment: ReturnType<typeof buildPreviewSourceRows>[number]['segments'][number],
): ReactNode {
  return h(
    'article',
    { key: segment.key, className: 'preview-segment', 'data-preview-segment': segment.name },
    h(
      'div',
      { className: 'preview-segment-head' },
      h('code', { className: 'preview-segment-name' }, segment.name),
      segment.tags.map((tag: PreviewTag, index: number) => h('span', { key: index, className: 'tag tag-' + tag.tone }, tag.text)),
    ),
    segment.parts.expandable
      ? h(
          'details',
          { className: 'preview-parts', 'data-preview-parts': String(previewPartCount(segment.parts.parts)) },
          h('summary', null, t('registry.preview.partsSummary', { count: String(previewPartCount(segment.parts.parts)) })),
          h(
            'div',
            { className: 'preview-parts-body' },
            segment.parts.parts.map((part, index) => h(
              'div',
              { key: index, className: 'preview-part' },
              h('div', { className: 'dim preview-part-name' }, part.name),
              h('pre', { className: 'preview-text' }, part.text),
            )),
          ),
        )
      : h('pre', { className: 'preview-text' }, segment.parts.parts[0]?.text ?? segment.text),
  )
}

function unattributedBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const rows = buildUnattributedRows(t, view.segments)
  if (rows.length === 0) return null
  return h(
    'section',
    { className: 'preview-group preview-unattributed', 'data-preview-source': 'unattributed' },
    h(
      'div',
      { className: 'preview-group-head' },
      h('span', { className: 'preview-group-heading' }, t('registry.preview.unattributedTitle')),
      h('span', { className: 'tag tag-warn' }, t('registry.preview.segmentCount', { count: String(rows.length) })),
      h('span', { className: 'dim preview-group-registrant' }, t('registry.preview.unattributedNote')),
    ),
    h('div', { className: 'preview-group-body' }, rows.map((segment) => segmentBlock(t, segment))),
  )
}

function diagnosticsBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  const lines = previewDiagnosticLines(t, view.segments.diagnostics)
  if (lines.length === 0) return null
  return h(
    'div',
    { className: 'preview-diagnostics', 'data-preview-diagnostics': '1' },
    h('div', { className: 'preview-sub-title' }, t('registry.preview.diagnosticsTitle')),
    h('ul', { className: 'preview-diagnostics-list' }, lines.map((line, index) => h('li', { key: index }, line))),
  )
}

function notesBlock(t: RegistryTranslator, view: PromptPreviewView): ReactNode {
  if (view.notes.length === 0) return null
  return h(
    'ul',
    { className: 'preview-notes' },
    // 每条带 messageKey（#109）：键在场就翻，缺席退回 message 原文。
    view.notes.map((note, index) => h('li', { key: index, className: 'dim' }, diagnosticText(t, note, note.message))),
  )
}
