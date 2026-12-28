/**
 * 系统提示词预览的纯投影（票 85）。
 *
 * 数据纪律（规格 #82 §4 不变量、brief §1.7）：
 * - 本模块**只读**宿主读面已经投影好的 `PromptSegmentsView`：不重跑装配、不重跑层
 *   合并、不调 `buildPromptSegments`（那段代码在 `src/assembly/`，chunk 按 import
 *   矩阵 `CHUNK_ENTRIES` 根本读不到）。这里只做「视图怎么摆」。
 * - 分段视图的 7 组顺序由投影方（I2）保证；本模块不重排、不补造空组，只贴标签。
 * - 认不出的一律如实呈现：`shadowedBy.visibility === 'opaque'` 只写「遮蔽关系不可见」，
 *   不编遮蔽者（ADR-0009 后果第 2 条）。
 *
 * 新鲜度条的口径是 Captain 裁决（brief §8 #11 / #12），覆盖票面 #85 第 3 条：
 * 本仓**没有**文件 mtime 数据源（聚合快照无 scanId、`AgentFileSystem` 端口
 * 无 mtime、宿主 `FsInfo.version` 是不透明 token 且被 `createHostFileSystem` 丢弃），
 * 所以顶部条只给「装配时刻 + 本次请求序号 + 装配所用 agent / 扫描起点」，并**显式**
 * 写「文件 mtime 不可用」。scanId 是**每请求自增的序号**，不是数据代次——文案里不
 * 出现「数据代次」「加载代次」。预览**不自动重载**。
 *
 * 无 React、无 IO、无计时器：视图层只消费这里的行与词表。
 */
import { errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'
import { diagnosticText } from '../../../control/client-contract/diagnostic-text.ts'
import { chainSkipLabel } from './alias-detail.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'

import type {
  PromptPart,
  PromptPreviewView,
  PromptPreviewDegradation,
  PromptPreviewTier,
  PromptSegmentBase,
  PromptSegmentDiagnostic,
  PromptSegmentParts,
  PromptSegmentsView,
  PromptSourceId,
  UnattributedPromptSegment,
} from '../../../dsh/client/chunk-contracts.ts'

/* ── 一级来源词表（规格 §2 的 7 条，按注册者角色） ─────────────────── */

export interface PreviewSourceLabel {
  /** 圈号：①②③④⑤⑥⑦（规格里的编号，便于对照）。 */
  readonly ordinal: string
  /** 来源名（英文名照规格，中文一句话说明注册者）。 */
  readonly title: string
  /** 注册者一句话。 */
  readonly registrant: string
}

/**
 * 7 条来源的固定词表：**只有圈号是数据**，标题与注册者都是文案。
 *
 * 票 #104：原来这张表直接把中文塞进值里，换语言改不动。现在表里只留圈号
 * （规格编号，不翻译），两个词各走一个 switch + 字面量键——不用
 * `t(TABLE[k])`，那是运行时的表值，提取器解不出（#102 已踩）。
 */
export const PREVIEW_SOURCE_ORDINALS: Readonly<Record<PromptSourceId, string>> = {
  'harness-identity': '①',
  'deployment-persona': '②',
  'preset-persona': '③',
  'atelier-section': '④',
  'tool-guidance': '⑤',
  'runtime-context': '⑥',
  'tool-declaration': '⑦',
}

/** 一级来源的标题词（票 #104：座位参数，返回译文）。 */
export function previewSourceTitle(t: RegistryTranslator, source: PromptSourceId): string {
  switch (source) {
    case 'harness-identity':
      return t('registry.preview.source.harnessIdentity.title')
    case 'deployment-persona':
      return t('registry.preview.source.deploymentPersona.title')
    case 'preset-persona':
      return t('registry.preview.source.presetPersona.title')
    case 'atelier-section':
      return t('registry.preview.source.atelierSection.title')
    case 'tool-guidance':
      return t('registry.preview.source.toolGuidance.title')
    case 'runtime-context':
      return t('registry.preview.source.runtimeContext.title')
    case 'tool-declaration':
      return t('registry.preview.source.toolDeclaration.title')
  }
}

/** 一级来源的注册者说明（同上）。 */
export function previewSourceRegistrant(t: RegistryTranslator, source: PromptSourceId): string {
  switch (source) {
    case 'harness-identity':
      return t('registry.preview.source.harnessIdentity.registrant')
    case 'deployment-persona':
      return t('registry.preview.source.deploymentPersona.registrant')
    case 'preset-persona':
      return t('registry.preview.source.presetPersona.registrant')
    case 'atelier-section':
      return t('registry.preview.source.atelierSection.registrant')
    case 'tool-guidance':
      return t('registry.preview.source.toolGuidance.registrant')
    case 'runtime-context':
      return t('registry.preview.source.runtimeContext.registrant')
    case 'tool-declaration':
      return t('registry.preview.source.toolDeclaration.registrant')
  }
}

/** 一级来源的标题（含圈号），用于组标题。 */
export function previewSourceHeading(t: RegistryTranslator, source: PromptSourceId): string {
  return PREVIEW_SOURCE_ORDINALS[source] + ' ' + previewSourceTitle(t, source)
}

/* ── 段与组的行 ─────────────────────────────────────────────────── */

/** 标注分色，与既有 tag 族同名（tag-ok / tag-warn / tag-err / tag-dim）。 */
export type PreviewTagTone = 'ok' | 'warn' | 'err' | 'dim'

export interface PreviewTag {
  readonly text: string
  readonly tone: PreviewTagTone
}

/** 段内块视图：多块才可展开；单块 / 空表整段渲染（内容不丢）。 */
export function previewPartsOf(segment: PromptSegmentBase): PromptSegmentParts {
  // 与 src/assembly/segments.ts 的 promptSegmentParts 同一条判定；两份实现由
  // test/prompt-preview-ui/segments.test.ts 用真函数逐例对拍，不靠注释同步。
  const parts = segment.parts ?? []
  if (parts.length > 1) return { expandable: true, parts }
  return { expandable: false, parts: [{ name: segment.name, text: segment.text }] }
}

/**
 * 遮蔽标注文案。
 *
 * `opaque` 必须如实说「不可见」——兼容模式下宿主节的遮蔽关系没有审计面，
 * 猜一个遮蔽者就是撒谎（ADR-0009 后果第 2 条）。
 */
export function previewShadowText(
  t: RegistryTranslator,
  shadow: NonNullable<PromptSegmentBase['shadowedBy']>,
): string {
  return shadow.visibility === 'visible'
    ? t('registry.preview.shadow.visible', { name: shadow.displaced })
    : t('registry.preview.shadow.opaque')
}

/** 一段上的全部标注（只写宿主产物 / 账本真的给了的，缺席不等于「没有」）。 */
export function previewSegmentTags(t: RegistryTranslator, segment: PromptSegmentBase): readonly PreviewTag[] {
  const tags: PreviewTag[] = []
  if (segment.rewrittenByWaterfall === true) tags.push({ text: t('registry.preview.tag.rewritten'), tone: 'warn' })
  if (segment.shadowedBy !== undefined) tags.push({ text: previewShadowText(t, segment.shadowedBy), tone: 'warn' })
  if (segment.layer !== undefined) tags.push({ text: t('registry.preview.tag.layer', { layer: segment.layer }), tone: 'dim' })
  // 二级键是宿主装配名；规划名不同只作别名标注（诊断另有 alias-mismatch 一条）。
  if (segment.planName !== undefined && segment.planName !== segment.name) {
    tags.push({ text: t('registry.preview.tag.planName', { name: segment.planName }), tone: 'dim' })
  }
  if (segment.surface === 'context') tags.push({ text: t('registry.preview.source.runtimeContext.title'), tone: 'dim' })
  if (segment.surface === 'tool') tags.push({ text: t('registry.preview.source.toolDeclaration.title'), tone: 'dim' })
  return tags
}

export interface PreviewSegmentRow {
  /** React key；同一组内宿主装配名唯一。 */
  readonly key: string
  /** 二级键 = 宿主装配名。 */
  readonly name: string
  readonly text: string
  readonly tags: readonly PreviewTag[]
  /** 段内块视图（多块才可展开）。 */
  readonly parts: PromptSegmentParts
}

/**
 * 本版没有段内块数据源的固定说法（票 82 §3 / brief §2.6）。
 *
 * 兼容模式下宿主 `assemble()` 会丢弃节的扩展字段，工具说明节的子块又由 PTC
 * 注册（本仓账本收不到）——两条路都断了。所以「段内块」这个标注位在本版**永远
 * 不会亮**。与其留一个不亮的位子让人以为「没数据＝没子块」，不如在 UI 里说清楚
 * 缺的是数据源。将来宿主开放扩展字段时，改的是这条文案与投影，不是这里的判定。
 */
export function previewPartsUnavailable(t: RegistryTranslator): string {
  return t('registry.preview.partsUnavailable')
}

/** 一段的行；`groupKey` 只参与 React key，不进可见文案。 */
export function previewSegmentRowOf(
  t: RegistryTranslator,
  segment: PromptSegmentBase,
  groupKey: string,
): PreviewSegmentRow {
  return {
    key: groupKey + '\u0000' + segment.name,
    name: segment.name,
    text: segment.text,
    tags: previewSegmentTags(t, segment),
    parts: previewPartsOf(segment),
  }
}

export interface PreviewSourceRow {
  readonly source: PromptSourceId
  readonly heading: string
  readonly registrant: string
  readonly segments: readonly PreviewSegmentRow[]
  readonly empty: boolean
}

/** 一组分段行；`view.sources` 已按固定顺序给齐（投影方的责任，这里不重排）。 */
export function buildPreviewSourceRows(
  t: RegistryTranslator,
  view: PromptSegmentsView,
): readonly PreviewSourceRow[] {
  return view.sources.map((group) => ({
    source: group.source,
    heading: previewSourceHeading(t, group.source),
    registrant: previewSourceRegistrant(t, group.source),
    segments: group.segments.map((segment) => previewSegmentRowOf(t, segment, group.source)),
    empty: group.segments.length === 0,
  }))
}

/** 认不出一级来源的段：单独一组，不塞进任何来源（不猜）。 */
export function buildUnattributedRows(
  t: RegistryTranslator,
  view: PromptSegmentsView,
): readonly (PreviewSegmentRow & { readonly key: string })[] {
  return view.unattributed.map((segment: UnattributedPromptSegment) => previewSegmentRowOf(t, segment, 'unattributed'))
}

/* ── 折叠状态（受控；缺省展开） ───────────────────────────────────── */

/** 组折叠表：键为一级来源，值 true = 折叠。缺席读作展开。 */
export type PreviewCollapsed = Readonly<Partial<Record<PromptSourceId, boolean>>>

export function isPreviewCollapsed(collapsed: PreviewCollapsed, source: PromptSourceId): boolean {
  return collapsed[source] === true
}

/** 折叠 / 展开一组：展开即删键（不保留 false 噪音）。 */
export function toggledPreviewGroup(collapsed: PreviewCollapsed, source: PromptSourceId): PreviewCollapsed {
  if (isPreviewCollapsed(collapsed, source)) {
    const next = { ...collapsed }
    delete next[source]
    return next
  }
  return { ...collapsed, [source]: true }
}

/* ── 五档降级（规格 §5 / brief §1.7 + 清单第 13 项） ────────────────── */

/**
 * 界面口径的档位：① 完整（没有 `degraded` 字段）+ 契约层的四档。
 *
 * 契约层的那四档里最后一档 `plan-failed` 是 #137 加的：装配成功、只有本仓规划
 * 算不出来。它在界面上仍算「装配发生了」，所以与 ① 一样摆来源组。
 */
export type PreviewTier = 'full' | PromptPreviewTier

/**
 * 档位词：① 是「没有 degraded」，不是第四个字符串（契约层同口径）。
 *
 * 票 #104：常量表改成 switch + 字面量键（表值 → 动态键，#102 已踩）。
 */
export function previewTierLabel(t: RegistryTranslator, tier: PreviewTier): string {
  switch (tier) {
    case 'full':
      return t('registry.preview.tier.full')
    case 'chain-exhausted':
      return t('registry.preview.tier.chainExhausted')
    case 'static':
      return t('registry.preview.tier.static')
    case 'empty':
      return t('registry.preview.tier.empty')
    case 'plan-failed':
      return t('registry.preview.tier.planFailed')
  }
}

/** ③ 的固定说法：降级时必须一眼看出这不是宿主装配结果。 */
export function previewStaticNotice(t: RegistryTranslator): string {
  return t('registry.preview.staticNotice')
}

export function previewTierOf(degraded: PromptPreviewDegradation | undefined): PreviewTier {
  return degraded === undefined ? 'full' : degraded.tier
}

/** 档位横幅：一句话说清「这一档意味着什么」。 */
export function previewTierBanner(t: RegistryTranslator, tier: PreviewTier): string {
  switch (tier) {
    case 'full':
      return t('registry.preview.banner.full')
    case 'chain-exhausted':
      return t('registry.preview.banner.chainExhausted')
    case 'static':
      return t('registry.preview.banner.static', { notice: previewStaticNotice(t) })
    case 'empty':
      return t('registry.preview.banner.empty')
    case 'plan-failed':
      return t('registry.preview.banner.planFailed')
  }
}

/** 缺口的逐项文案（③ 的 missing 是「缺什么、为什么」的清单）。 */
export function previewMissingLines(
  t: RegistryTranslator,
  degraded: PromptPreviewDegradation | undefined,
): readonly string[] {
  if (degraded === undefined) return []
  // item 是宿主给的闭集值、原样透传；reason 是这条缺口的文案，键在场就翻（#105）。
  return degraded.missing.map((item) => t('registry.preview.missingLine', {
    item: item.item,
    reason: diagnosticText(t, item, item.reason),
  }))
}

/**
 * ② 的链解析报告：把每个候选与它的未命中原因摊开。
 *
 * 报告是引擎原样输出，这里只做「路线 · 原因」的排版，不重算解析、不判断谁该赢。
 */
export function previewChainSkipLines(
  t: RegistryTranslator,
  degraded: PromptPreviewDegradation | undefined,
): readonly string[] {
  const report = degraded?.report
  if (report === undefined) return []
  const lines = report.candidates.map((candidate) => {
    const route = candidate.route === undefined
      ? t('registry.alias.candidateRoute.missing')
      : candidate.route.provider + '/' + candidate.route.model
    const reason = candidate.skipped === undefined
      ? t('registry.chainSkip.hit')
      : chainSkipLabel(t, candidate.skipped)
    return route + ' · ' + reason
  })
  const source = report.selectedBy === 'alias'
    ? t('registry.preview.chain.byAlias')
    : report.selectedBy === 'raw'
      ? t('registry.preview.chain.byRaw')
      : t('registry.preview.chain.byNone')
  const head = t('registry.preview.chain.head', { count: String(report.candidates.length), source })
  return [head, ...lines]
}

/* ── 请求状态机（chunk 入口持有；受控视图只消费） ─────────────────── */

/** 一次预览请求的状态机。 */
export type PreviewRequestState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly agent: string }
  | { readonly status: 'ready'; readonly agent: string; readonly view: PromptPreviewView }
  | { readonly status: 'error'; readonly agent: string; readonly message: string }

/** 面板全部状态：选中 agent、请求状态、折叠表。 */
export interface PromptPreviewPanelState {
  /** 选中的 agent 名；null = 还没选（有 agent 时页面默认选第一个）。 */
  readonly agent: string | null
  readonly request: PreviewRequestState
  readonly collapsed: PreviewCollapsed
}

export const INITIAL_PREVIEW_PANEL_STATE: PromptPreviewPanelState = {
  agent: null,
  request: { status: 'idle' },
  collapsed: {},
}

/** Agent-directory read state for the preview panel (#268), never derived from a snapshot. */
export type PreviewAgentList =
  | { readonly status: 'unwired' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly names: readonly string[] }

/** 可预览的 agent 名：来自 `/agents` 集合，按名字排序（稳定，不随发现顺序漂）。 */
export function previewAgentNames(agents: readonly { readonly agentName: string }[]): readonly string[] {
  return agents.map((agent) => agent.agentName).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/**
 * Reconcile the preview selection with a ready agent list (#268): keep a still
 * valid selection, otherwise select the first sorted name, and reset the
 * request to idle when the selection is gone. Never issues a preview request;
 * when the selection is already valid this returns the same state object.
 */
export function previewStateForAgents(
  state: PromptPreviewPanelState,
  names: readonly string[],
): PromptPreviewPanelState {
  if (names.length === 0) {
    if (state.agent === null && state.request.status === 'idle') return state
    return { ...state, agent: null, request: { status: 'idle' } }
  }
  if (state.agent !== null && names.includes(state.agent)) return state
  return { ...state, agent: names[0] ?? null, request: { status: 'idle' } }
}

/** 选中 agent：换人即把请求状态退回 idle（旧回答不属于新 agent）。 */
export function previewStateWithAgent(
  state: PromptPreviewPanelState,
  agent: string,
): PromptPreviewPanelState {
  return { ...state, agent, request: { status: 'idle' } }
}

/** 发请求：只有选中 agent 且读面已接入才动状态。 */
export function previewStateLoading(
  state: PromptPreviewPanelState,
  wired: boolean,
): PromptPreviewPanelState {
  if (!wired || state.agent === null) return state
  return { ...state, request: { status: 'loading', agent: state.agent } }
}

/**
 * 请求落点：成功进 ready，abort 不动状态（旧状态原样保留），其余进 error。
 *
 * 到达时 agent 已被换掉就丢弃（陈旧回答不覆盖新 agent 的面板）。
 */
export function previewStateSettled(
  state: PromptPreviewPanelState,
  agent: string,
  result:
    | { readonly ok: true; readonly view: PromptPreviewView }
    | { readonly ok: false; readonly error: unknown },
): PromptPreviewPanelState {
  if (state.agent !== agent) return state
  if (result.ok) return { ...state, request: { status: 'ready', agent, view: result.view } }
  if (isAbortError(result.error)) return { ...state, request: { status: 'idle' } }
  return { ...state, request: { status: 'error', agent, message: errorMessage(result.error) } }
}

/* ── 顶部新鲜度条（Captain 裁决口径） ─────────────────────────────── */

export interface PreviewFreshnessLine {
  readonly label: string
  readonly value: string
  /** 补充说明（可选）；mtime 那一行靠它把「不可用」说清楚。 */
  readonly note?: string | undefined
}

/** 「文件 mtime 不可用」的完整说法：不判断「文件是否已改」，也不假装文档是新的。 */
export function previewMtimeNote(t: RegistryTranslator): string {
  return t('registry.preview.freshness.mtimeNote')
}

/** 「不自动重载」：预览是一次快照，文件改动后要用户自己再读一次。 */
export function previewNoAutoReloadNote(t: RegistryTranslator): string {
  return t('registry.preview.freshness.noAutoReloadNote')
}

/** 新鲜度条的行（顺序固定；不出现「数据代次」「加载代次」这类词）。 */
export function previewFreshnessLines(
  t: RegistryTranslator,
  view: {
    readonly agentName: string
    readonly cwd: string | null
    readonly assembledAt: string
    readonly scanId: number
  },
): readonly PreviewFreshnessLine[] {
  // label / note 是我们的文案；value 里只有 cwd 可能是用户路径（原样透传）。
  return [
    { label: t('registry.preview.freshness.assembledAt'), value: view.assembledAt },
    {
      label: t('registry.preview.freshness.scanId'),
      value: String(view.scanId),
      note: t('registry.preview.freshness.scanIdNote'),
    },
    { label: t('registry.preview.freshness.agent'), value: view.agentName },
    {
      label: t('registry.preview.freshness.cwd'),
      value: view.cwd === null ? t('registry.preview.freshness.userOnly') : view.cwd,
    },
    {
      label: t('registry.preview.freshness.mtime'),
      value: t('registry.preview.freshness.unavailable'),
      note: previewMtimeNote(t),
    },
  ]
}

/** 副作用提示：读面自己声明的那些行（每次回答都带），UI 原样展示。 */
export function previewSideEffectLines(sideEffects: readonly string[]): readonly string[] {
  return sideEffects
}

/** 预览页常驻的副作用声明：即使还没请求，也要先告诉用户这次点击会真的跑装配。 */
export function previewSideEffectHeadline(t: RegistryTranslator): string {
  return t('registry.preview.sideEffectHeadline')
}

/** 诊断信号（alias-mismatch / missing-from-assembly）：不是错误，逐条列出。 */
export function previewDiagnosticLines(
  t: RegistryTranslator,
  diagnostics: readonly PromptSegmentDiagnostic[],
): readonly string[] {
  // code / name 是宿主原文，原样透传；message 键在场就翻（#105），否则读原文。
  return diagnostics.map((diagnostic) => t('registry.preview.diagnosticLine', {
    code: diagnostic.code,
    name: diagnostic.name,
    message: diagnosticText(t, diagnostic, diagnostic.message),
  }))
}

/** 视图里的段总数（标题计数用）。 */
export function previewSegmentCount(view: PromptSegmentsView): number {
  const grouped = view.sources.reduce((sum, group) => sum + group.segments.length, 0)
  return grouped + view.unattributed.length
}

/** 一段的块数（「N 块」标注用）。 */
export function previewPartCount(parts: readonly PromptPart[]): number {
  return parts.length
}
