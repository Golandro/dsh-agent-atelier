/**
 * 别名详情（票 64）：池状态、解析链诊断、fan-in / 使用者与重映射影响预览的
 * 纯投影。无 React、无 IO；链诊断只消费 A2 的按需读面（POST /agent-atelier/chain）
 * 返回的 AgentChainReport，UI 不重跑解析引擎。
 *
 * 链报告是「某个 agent 的一次解析」：本别名在这条链里的候选由
 * aliasChain 的 orderIndex 与 candidates 对齐。池里每条 target 的健康只按
 * 路线匹配候选；匹配不到读作「未判定」，不按 available 猜测。
 */
import type {
  AgentChainReport,
  AliasPoolEntry,
  AliasPoolState,
  AliasRow,
  ControlSnapshot,
  RegistryView,
} from '../../../control/index.ts'
import { formatRoute, healthLabel, sameRoute } from './registry-model.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'

/** 链报告（票 58 的 AgentChainReport 投影），不 import contract 深路径。 */
export type AliasChainReport = AgentChainReport['report']
export type AliasChainStep = AliasChainReport['aliasChain'][number]
export type AliasChainCandidate = AliasChainReport['candidates'][number]
/** 候选未命中的原因（含链停在前序目标上的 not-reached）。 */
export type AliasChainSkip = NonNullable<AliasChainCandidate['skipped']>

/** 页面持有的按需读面状态；alias 用来丢弃切换选中后到达的旧报告。 */
export type AliasChainState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly alias: string; readonly agent: string }
  | {
      readonly status: 'ready'
      readonly alias: string
      readonly agent: string
      readonly report: AliasChainReport
      readonly exhausted: boolean
    }
  | { readonly status: 'error'; readonly alias: string; readonly agent: string; readonly message: string }

/** 复制名称的一次性反馈。 */
export type AliasCopyStatus = 'idle' | 'copied' | 'failed'

/** 选中切换后仍拿到旧报告时按未读取处理（effect 下一帧会换掉它）。 */
export function chainForAlias(chain: AliasChainState, alias: string): AliasChainState {
  if (chain.status === 'idle' || chain.alias === alias) return chain
  return { status: 'idle' }
}

/** 本别名在这次解析里的那条 alias 步骤；不在 modelOrder 里则没有。 */
export function aliasStepOf(report: AliasChainReport, alias: string): AliasChainStep | undefined {
  return report.aliasChain.find((step) => step.alias === alias)
}

/** 本别名按目标声明顺序展开出的候选；报告里 alias half 在前，顺序可依赖。 */
export function aliasCandidatesOf(
  report: AliasChainReport,
  alias: string,
): readonly AliasChainCandidate[] {
  const step = aliasStepOf(report, alias)
  if (step === undefined) return []
  return report.candidates.filter(
    (candidate) => candidate.origin === 'alias' && candidate.orderIndex === step.orderIndex,
  )
}

/** 候选的路线文案；未知 target 的候选没有路线（票 #104：座位参数，返回译文）。 */
export function candidateRouteLabel(t: RegistryTranslator, candidate: AliasChainCandidate): string {
  return candidate.route === undefined
    ? t('registry.alias.candidateRoute.missing')
    : formatRoute(candidate.route)
}

/** 池条目按路线对齐候选；缺路线的条目（悬空目标）不硬猜是哪一条候选。 */
export function candidateForPool(
  entry: AliasPoolEntry,
  candidates: readonly AliasChainCandidate[],
): AliasChainCandidate | undefined {
  if (entry.route === undefined) return undefined
  return candidates.find(
    (candidate) => sameRoute(candidate.route, entry.route),
  )
}

/**
 * 池条目的健康：链候选健康来自 /chain 报告本身，命中时优先展示；否则回落到
 * 关系投影 DTO 的池条目健康，它只在投影观测 ready 时有效，非 ready 保持未判定。
 */
export function poolHealthOf(
  entry: AliasPoolEntry,
  candidates: readonly AliasChainCandidate[],
  healthObservation: RegistryView['healthObservation'],
): AliasPoolEntry['health'] {
  const candidateHealth = candidateForPool(entry, candidates)?.health
  if (candidateHealth !== undefined) return candidateHealth
  return healthObservation.state === 'ready' ? entry.health : undefined
}

/**
 * 池状态词（存在 / available / 命中位置）。
 *
 * 票 #104：收译者座位、返回译文。这是守卫的已知盲区助手（#107），
 * 形状与 #100 / #103 一致：`t` 放第一个参数，键字面量留在 switch 里。
 */
export function poolStateLabel(t: RegistryTranslator, state: AliasPoolState): string {
  switch (state) {
    case 'selected':
      return t('registry.alias.poolState.selected')
    case 'not-reached':
      return t('registry.alias.poolState.notReached')
    case 'unknown-model':
      return t('registry.alias.poolState.unknownModel')
    case 'disabled':
      return t('registry.alias.poolState.disabled')
  }
}

/** 池状态分色：命中 ok、未到达灰、不存在 err、停用 warn。 */
export function poolStateTagClass(
  state: AliasPoolState,
): 'tag-ok' | 'tag-warn' | 'tag-err' | 'tag-dim' {
  switch (state) {
    case 'selected':
      return 'tag-ok'
    case 'not-reached':
      return 'tag-dim'
    case 'unknown-model':
      return 'tag-err'
    case 'disabled':
      return 'tag-warn'
  }
}

/** 健康分色：未判定灰（不是按 available 猜），正常 ok，降级 warn，已停用 err。 */
export function healthTagClass(
  health: AliasPoolEntry['health'],
): 'tag-ok' | 'tag-warn' | 'tag-err' | 'tag-dim' {
  switch (health) {
    case 'active':
      return 'tag-ok'
    case 'degraded':
      return 'tag-warn'
    case 'disabled':
      return 'tag-err'
    case undefined:
      return 'tag-dim'
  }
}

export function poolHealthLabel(
  t: RegistryTranslator,
  entry: AliasPoolEntry,
  candidates: readonly AliasChainCandidate[],
  healthObservation: RegistryView['healthObservation'],
): string {
  return healthLabel(t, poolHealthOf(entry, candidates, healthObservation))
}

/**
 * 候选未命中的一句话原因。
 *
 * 票 #100：收译者座位、返回译文，键字面量留在 switch 里（提取器读得到字面量，
 * 调用方写 `t(chainSkipLabel(x))` 则是动态键）。
 */
export function chainSkipLabel(t: RegistryTranslator, skip: AliasChainSkip): string {
  switch (skip) {
    case 'not-reached':
      return t('registry.chainSkip.notReached')
    case 'unknown-alias':
      return t('registry.chainSkip.unknownAlias')
    case 'unknown-model':
      return t('registry.chainSkip.unknownModel')
    case 'unavailable':
      return t('registry.chainSkip.unavailable')
    case 'not-allowed':
      return t('registry.chainSkip.notAllowed')
    case 'unsupported-effort':
      return t('registry.chainSkip.unsupportedEffort')
  }
}

/**
 * 池条目那句原因（detail 判色的辅助文案）。
 *
 * 数据层 `AliasPoolEntry.reason` 是构建器写下的中文原句，直接上屏会在英文座位
 * 下露中文（#105）。这里按 `state` 重新取词——键字面量留在 switch 里，提取器
 * 读得到；`state` 是闭集，所以不存在「翻不出来」的分支。
 */
export function poolReasonLabel(t: RegistryTranslator, entry: AliasPoolEntry): string {
  switch (entry.state) {
    case 'selected':
      return t('registry.alias.poolReason.selected')
    case 'not-reached':
      return t('registry.alias.poolReason.notReached')
    case 'unknown-model':
      return t('registry.alias.poolReason.unknownModel')
    case 'disabled':
      return t('registry.alias.poolReason.disabled')
  }
}

/** 候选结论：命中或未命中的原因。 */
export function candidateSkipText(t: RegistryTranslator, candidate: AliasChainCandidate): string {
  return candidate.skipped === undefined ? t('registry.chainSkip.hit') : chainSkipLabel(t, candidate.skipped)
}

/** 命中这条别名的候选（无 skipped 且有路线）。 */
export function aliasWinnerCandidate(
  report: AliasChainReport,
  alias: string,
): AliasChainCandidate | undefined {
  return aliasCandidatesOf(report, alias).find(
    (candidate) => candidate.skipped === undefined && candidate.route !== undefined,
  )
}

export interface ChainVerdict {
  readonly text: string
  readonly tone: 'ok' | 'warn' | 'err'
}

/**
 * 链对这条别名的结论：命中（路线） / 未命中（后续别名或原始 model 命中） /
 * 链耗尽（会话启动会失败）。文案只消费报告，不重算。
 */
export function chainVerdictOf(
  t: RegistryTranslator,
  report: AliasChainReport,
  alias: string,
  exhausted: boolean,
): ChainVerdict {
  const step = aliasStepOf(report, alias)
  if (step === undefined) return { text: t('registry.alias.verdict.notInOrder'), tone: 'err' }
  if (step.skipped === 'unknown-alias') return { text: t('registry.alias.verdict.unknownAlias'), tone: 'err' }
  const winner = aliasWinnerCandidate(report, alias)
  if (winner !== undefined) {
    const route = candidateRouteLabel(t, winner)
    // 命中时目标名可能有也可能没有：两档各自成句，英文语序与中文不同。
    return {
      text: winner.modelName === undefined
        ? t('registry.alias.verdict.hitUnnamed', { route })
        : t('registry.alias.verdict.hitNamed', { name: winner.modelName, route }),
      tone: 'ok',
    }
  }
  if (exhausted) return { text: t('registry.alias.verdict.exhausted'), tone: 'err' }
  if (report.selectedBy === 'raw') return { text: t('registry.alias.verdict.fellBackRaw'), tone: 'warn' }
  if (report.selectedBy === 'alias') return { text: t('registry.alias.verdict.laterAliasWon'), tone: 'warn' }
  return { text: t('registry.alias.verdict.missed'), tone: 'warn' }
}

/** 生效 reasoning effort 的来源词（票 #104：座位参数，返回译文）。 */
export function effortSourceLabel(t: RegistryTranslator, source: AliasChainReport['effortSource']): string {
  switch (source) {
    case 'chain':
      return t('registry.alias.effortSource.chain')
    case 'agent':
      return t('registry.alias.effortSource.agent')
    case 'none':
      return t('registry.alias.effortSource.none')
  }
}

/* ── 重映射影响预览（只读现有快照） ─────────────────────────────── */

export interface RemapOption {
  readonly name: string
  readonly route: string
  readonly current: boolean
}

/** 可选的新目标：合并快照里 available 的模型条目，当前目标排第一。 */
export function remapOptionsOf(
  snapshot: ControlSnapshot,
  row: AliasRow,
): readonly RemapOption[] {
  const currentName = row.selectedTarget?.name
  return snapshot.models
    .filter((entry) => entry.available)
    .map((entry) => ({
      name: entry.modelName,
      route: formatRoute(entry),
      current: entry.modelName === currentName,
    }))
    .sort((left, right) => {
      if (left.current !== right.current) return left.current ? -1 : 1
      return left.name.localeCompare(right.name, 'zh-CN')
    })
}

/** 当前预览的目标：请求值命中选项就用它，否则落回当前目标，再否则第一个。 */
export function activeRemapOption(
  options: readonly RemapOption[],
  requested: string | null,
): RemapOption | undefined {
  if (requested !== null) {
    const hit = options.find((option) => option.name === requested)
    if (hit !== undefined) return hit
  }
  return options.find((option) => option.current) ?? options[0]
}

export interface RemapPreview {
  readonly target: RemapOption
  readonly current: boolean
  /** 改到该目标后受影响的 agent；走 #61 的 remapImpact，不重跑链解析。 */
  readonly affected: readonly string[]
}

/** 目标不在可选集合里（被停用 / 已删除）时没有预览。 */
export function remapPreviewOf(
  snapshot: ControlSnapshot,
  row: AliasRow,
  targetName: string,
): RemapPreview | undefined {
  const target = remapOptionsOf(snapshot, row).find((option) => option.name === targetName)
  if (target === undefined) return undefined
  return {
    target,
    current: target.current,
    affected: remapImpact(row.name, [target.name], snapshot.agents),
  }
}

/* ── 重映射影响（只读旧快照的 agent modelOrder，不重跑链解析） ─────── */

/** `agent.modelOrder` 命中该别名的 agent 名，按快照顺序。 */
export function agentsUsingAlias(
  alias: string,
  agents: ControlSnapshot['agents'],
): readonly string[] {
  return agents
    .filter((agent) => (agent.modelOrder ?? []).includes(alias))
    .map((agent) => agent.agentName)
}

/**
 * 重映射影响预览：只按 `modelOrder` 是否命中别名统计受影响 agent，不重跑
 * 链解析。`newTargets` 收 0 / 1 / N 个目标（#36 落地前 UI 先传单元素）；
 * 目标形状不影响受影响集合，因为改名不改注入名。
 */
export function remapImpact(
  alias: string,
  newTargets: readonly string[],
  agents: ControlSnapshot['agents'],
): readonly string[] {
  // 形状是接口的一部分；受影响集合只由 agent 侧 modelOrder 决定。
  void newTargets
  return agentsUsingAlias(alias, agents)
}
