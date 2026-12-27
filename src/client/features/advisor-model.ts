/**
 * 顾问面板的纯派生与展示词助手（票 #217 从 advisor.tsx 拆出；#279 改吃数据切片）。
 *
 * 只消费 findings / assemblies / models / aliases / agents 的纯切片与译者座位：
 * 发现分族、别名重映射即时影响、声明清单、选中 agent 的组装规划，以及规划表 /
 * 断点展示词都在这里推导；不读 React 状态、不做写操作，也不重跑层合并或规划。
 */
import type { AliasDefinition } from '../../contract/index.ts'
import type {
  AgentResource,
  AssembliesPayload,
  ControlFinding,
  ModelResource,
} from '../../control/index.ts'
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'

/** 本模块的译者座位（票 #102）。 */
export type AdvisorT = AtelierT<AtelierKey, AtelierDict>

/** 顾问面板的纯 props（页面 / SSR 直接注入；数据来自五份切片，不再聚合快照）。 */
export interface AdvisorPanelProps {
  readonly findings: readonly ControlFinding[]
  readonly assemblies: AssembliesPayload['assemblies']
  readonly models: readonly ModelResource[]
  readonly aliases: readonly AliasDefinition[]
  readonly agents: readonly AgentResource[]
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

/** 一个 Agent 规划（缺 key = 模型链不可解析或组装服务未挂载）。 */
export type AdvisorPlan = NonNullable<AssembliesPayload['assemblies'][string]>
export type AdvisorSection = AdvisorPlan['sections'][number]
export type AdvisorDimension = AdvisorPlan['breakpoints'][number]['dimension']

/** 声明类型 / 别名 / 模型 / agent 的纯数据切片。 */
export type AdvisorAlias = AliasDefinition
export type AdvisorModel = ModelResource
export type AdvisorAgent = AgentResource

/** ① findings 按三个家族分组的派生结果。 */
export interface FindingFamilies {
  readonly crossLayer: readonly CrossLayerItem[]
  readonly agentScan: readonly AgentScanItem[]
  readonly registryLayer: readonly RegistryLayerItem[]
  readonly crossErrors: number
  readonly crossHints: number
}

export function findingFamiliesOf(findings: readonly ControlFinding[]): FindingFamilies {
  const crossLayer = findings.filter((f): f is CrossLayerItem => f.origin === 'cross-layer')
  const agentScan = findings.filter((f): f is AgentScanItem => f.origin === 'agent-scan')
  const registryLayer = findings.filter((f): f is RegistryLayerItem => f.origin === 'registry-layer')
  const crossErrors = crossLayer.filter((f) => f.finding.severity === 'error').length
  const crossHints = crossLayer.length - crossErrors
  return { crossLayer, agentScan, registryLayer, crossErrors, crossHints }
}

/** ③ S5 别名重映射即时影响预览的派生结果（纯预览，无写操作）。 */
export interface AliasImpact {
  readonly userAliases: readonly AdvisorAlias[]
  readonly modelOptions: readonly AdvisorModel[]
  readonly aliasDef: AdvisorAlias | undefined
  readonly aliasName: string
  readonly currentTarget: string
  readonly targetName: string
  readonly before: AdvisorModel | undefined
  readonly after: AdvisorModel | undefined
  readonly affectedAgents: readonly string[]
  readonly impactVisible: boolean
}

export function aliasImpactOf(
  aliases: readonly AliasDefinition[],
  models: readonly ModelResource[],
  agents: readonly AgentResource[],
  aliasDraft: string,
  targetDraft: string,
): AliasImpact {
  const userAliases = aliases.filter((a) => a.source !== 'built-in')
  const modelOptions = models

  const aliasDef = userAliases.find((a) => a.alias === aliasDraft) ?? userAliases[0]
  const aliasName = aliasDef?.alias ?? ''
  const currentTarget = aliasDef?.targets[0] ?? ''
  // 目标草案失效（数据刷新后不在名单里）时回落到当前目标。
  const targetName = modelOptions.some((m) => m.modelName === targetDraft) ? targetDraft : currentTarget

  const before = aliasDef !== undefined ? modelOptions.find((m) => m.modelName === currentTarget) : undefined
  const after = modelOptions.find((m) => m.modelName === targetName)
  const affectedAgents = aliasName === ''
    ? []
    : agents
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
export function declaringAgentsOf(agents: readonly AgentResource[]): readonly AdvisorAgent[] {
  return agents.filter(
    (a) => (a.requiredTools?.length ?? 0) > 0 || (a.skills?.length ?? 0) > 0,
  )
}

/** ② 选中 Agent 的组装规划（缺 key 即不可用，不编造）。 */
export function planOf(assemblies: AssembliesPayload['assemblies'], selectedAgent: string | null): AdvisorPlan | undefined {
  return selectedAgent === null ? undefined : assemblies[selectedAgent]
}

/* ── 展示词助手（收译者座位、返回译文） ─────────────────────────── */

/**
 * 已知节的展示词；规划新增的节回落到原始节名。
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
export function dimensionLabel(t: AdvisorT, dimension: AdvisorDimension): string {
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
export function breakpointDimensions(plan: AdvisorPlan): ReadonlyMap<string, readonly AdvisorDimension[]> {
  const bySection = new Map<string, AdvisorDimension[]>()
  for (const breakpoint of plan.breakpoints) {
    const found = bySection.get(breakpoint.section)
    if (found === undefined) bySection.set(breakpoint.section, [breakpoint.dimension])
    else found.push(breakpoint.dimension)
  }
  return bySection
}

/**
 * 一行里展示的变维度；没有则说明它是天然尾巴。
 */
export function sectionDependencies(t: AdvisorT, section: AdvisorSection): string {
  return section.variesWith.length === 0 ? t('advisor.section.naturalTail') : section.variesWith.join(' / ')
}
