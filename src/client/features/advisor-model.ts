/**
 * 顾问面板的纯派生与展示词助手（票 #217 从 advisor.tsx 拆出）。
 *
 * 只消费 ControlSnapshot 与译者座位：发现分族、别名重映射即时影响、声明清单、
 * 选中 agent 的组装规划，以及规划表/断点展示词都在这里推导，不读 React 状态、
 * 不做写操作，也不重跑层合并或规划。
 */
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import type { ControlFinding, ControlSnapshot } from '../../control/index.ts'

/** 本模块的译者座位（票 #102）。 */
export type AdvisorT = AtelierT<AtelierKey, AtelierDict>

/** 顾问面板的纯 props（页面 / SSR 直接注入）。 */
export interface AdvisorPanelProps {
  readonly snapshot: ControlSnapshot
  /** 当前选中的 agent（通道表的选择器与发现的「打开」跳转用）；可为 null。 */
  readonly selectedAgent: string | null
  /** 快照所属的工作空间名（票 37）；缺省时头部不显示范围行。 */
  readonly workspaceTitle?: string | undefined
  /** 跳转选中某个 agent。 */
  onSelectAgent(agentName: string): void
}

/** cross-layer 家族的发现形状（判别联合收窄）。 */
export type CrossLayerItem = Extract<ControlFinding, { readonly origin: 'cross-layer' }>
export type AgentScanItem = Extract<ControlFinding, { readonly origin: 'agent-scan' }>
export type RegistryLayerItem = Extract<ControlFinding, { readonly origin: 'registry-layer' }>

/** 快照携带的一个 Agent 规划（缺 key = 模型链不可解析或组装服务未挂载）。 */
export type SnapshotPlan = NonNullable<ControlSnapshot['assemblies'][string]>
export type SnapshotSection = SnapshotPlan['sections'][number]
export type SnapshotDimension = SnapshotPlan['breakpoints'][number]['dimension']

/** 快照里一个声明类型 / 别名条目（纯数据切片）。 */
export type SnapshotAlias = ControlSnapshot['aliases'][number]
export type SnapshotModel = ControlSnapshot['models'][number]
export type SnapshotAgent = ControlSnapshot['agents'][number]

/** ① findings 按三个家族分组的派生结果。 */
export interface FindingFamilies {
  readonly crossLayer: readonly CrossLayerItem[]
  readonly agentScan: readonly AgentScanItem[]
  readonly registryLayer: readonly RegistryLayerItem[]
  readonly crossErrors: number
  readonly crossHints: number
}

export function findingFamiliesOf(snapshot: ControlSnapshot): FindingFamilies {
  const crossLayer = snapshot.findings.filter((f): f is CrossLayerItem => f.origin === 'cross-layer')
  const agentScan = snapshot.findings.filter((f): f is AgentScanItem => f.origin === 'agent-scan')
  const registryLayer = snapshot.findings.filter((f): f is RegistryLayerItem => f.origin === 'registry-layer')
  const crossErrors = crossLayer.filter((f) => f.finding.severity === 'error').length
  const crossHints = crossLayer.length - crossErrors
  return { crossLayer, agentScan, registryLayer, crossErrors, crossHints }
}

/** ③ S5 别名重映射即时影响预览的派生结果（纯预览，无写操作）。 */
export interface AliasImpact {
  readonly userAliases: readonly SnapshotAlias[]
  readonly modelOptions: readonly SnapshotModel[]
  readonly aliasDef: SnapshotAlias | undefined
  readonly aliasName: string
  readonly currentTarget: string
  readonly targetName: string
  readonly before: SnapshotModel | undefined
  readonly after: SnapshotModel | undefined
  readonly affectedAgents: readonly string[]
  readonly impactVisible: boolean
}

export function aliasImpactOf(
  snapshot: ControlSnapshot,
  aliasDraft: string,
  targetDraft: string,
): AliasImpact {
  const userAliases = snapshot.aliases.filter((a) => a.source !== 'built-in')
  const modelOptions = snapshot.models

  const aliasDef = userAliases.find((a) => a.alias === aliasDraft) ?? userAliases[0]
  const aliasName = aliasDef?.alias ?? ''
  const currentTarget = aliasDef?.targets[0] ?? ''
  // 目标草案失效（快照刷新后不在名单里）时回落到当前目标。
  const targetName = modelOptions.some((m) => m.modelName === targetDraft) ? targetDraft : currentTarget

  const before = aliasDef !== undefined ? snapshot.models.find((m) => m.modelName === currentTarget) : undefined
  const after = snapshot.models.find((m) => m.modelName === targetName)
  const affectedAgents = aliasName === ''
    ? []
    : snapshot.agents
      .filter((a) => (a.modelOrder ?? []).includes(aliasName))
      .map((a) => a.agentName)
  const impactVisible = aliasName !== '' && targetName !== ''
  return {
    userAliases,
    modelOptions,
    aliasDef,
    aliasName,
    currentTarget,
    targetName,
    before,
    after,
    affectedAgents,
    impactVisible,
  }
}

/** ⑤ requiredTools / skills 声明清单的派生：只列有任一字段的 agent，不核验。 */
export function declaringAgentsOf(snapshot: ControlSnapshot): readonly SnapshotAgent[] {
  return snapshot.agents.filter(
    (a) => (a.requiredTools?.length ?? 0) > 0 || (a.skills?.length ?? 0) > 0,
  )
}

/** ② 选中 Agent 的组装规划（缺 key 即不可用，不编造）。 */
export function planOf(snapshot: ControlSnapshot, selectedAgent: string | null): SnapshotPlan | undefined {
  return selectedAgent === null ? undefined : snapshot.assemblies[selectedAgent]
}

/* ── 展示词助手（收译者座位、返回译文） ─────────────────────────── */

/**
 * 已知节的展示词；规划新增的节回落到原始节名。
 *
 * 票 #102：不用常量表 + `t(SECTION_LABEL[name])`。表的键是**动态的节名**（规划器
 * 可以新增节），提取器解不出值就是动态键（票 #106）；改成 switch 里的字面量键，
 * 未知节仍按原文回落到 `section.name`。
 */
export function sectionLabel(t: AdvisorT, name: string): string {
  switch (name) {
    case 'atelier:model-sys':
      return t('advisor.section.modelSys')
    case 'channel:tools':
      return t('advisor.section.tools')
    case 'deployment:persona-prefix':
      return t('advisor.section.persona')
    case 'atelier:skills':
      return t('advisor.section.skills')
    case 'channel:digest':
      return t('advisor.section.digest')
    case 'channel:first-message':
      return t('advisor.section.brief')
    case 'channel:pre-step':
      return t('advisor.section.preStep')
    default:
      return name
  }
}

/** 变维度的展示词（闭集，四种）。 */
export function dimensionLabel(t: AdvisorT, dimension: SnapshotDimension): string {
  switch (dimension) {
    case 'model':
      return t('advisor.dimension.model')
    case 'agent':
      return t('advisor.dimension.agent')
    case 'registry':
      return t('advisor.dimension.registry')
    case 'tools':
      return t('advisor.dimension.tools')
  }
}

/** 放置方式的展示词：system 通道可执行即「注册」，否则是「锚点」。 */
export function placementLabel(t: AdvisorT, executable: boolean): string {
  return executable ? t('advisor.plan.placementRegistered') : t('advisor.plan.placementAnchor')
}

/** 切换维度的按钮词（与上表的 agent / model 两行同源，但用在按钮上）。 */
export function switchLabel(t: AdvisorT, kind: 'agent' | 'model'): string {
  return kind === 'agent' ? t('advisor.plan.switchAgent') : t('advisor.plan.switchModel')
}

/** 某节最初依赖的维度（规划里只有第一个依赖行算断点）；天然尾巴为空。 */
export function breakpointDimensions(plan: SnapshotPlan): ReadonlyMap<string, readonly SnapshotDimension[]> {
  const bySection = new Map<string, SnapshotDimension[]>()
  for (const breakpoint of plan.breakpoints) {
    const found = bySection.get(breakpoint.section)
    if (found === undefined) bySection.set(breakpoint.section, [breakpoint.dimension])
    else found.push(breakpoint.dimension)
  }
  return bySection
}

/**
 * 一行里展示的变维度；没有则说明它是天然尾巴。
 *
 * 票 #102：**收座位、返回译文**（与 #100 / #101 的盲区助手同一形状，`t` 放第一
 * 个参数）。返回值当元素子节点用，守卫在调用处就停，看不见这里原来的字面量
 * （简报 §12）——所以这条必须手工清点，基线降多少都证明不了它已键化。
 */
export function sectionDependencies(t: AdvisorT, section: SnapshotSection): string {
  return section.variesWith.length === 0 ? t('advisor.section.naturalTail') : section.variesWith.join(' / ')
}
