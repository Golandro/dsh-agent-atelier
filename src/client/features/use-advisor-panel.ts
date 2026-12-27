/**
 * 顾问面板的 UI 状态 hook（票 #217 从 AdvisorPanel 拆出）。
 *
 * 只收页面下传的纯数据切片，持有切换维度 / 别名草案 / 目标草案三个局部状态，
 * 并把派生委托给 advisor-model.ts；不读 client、不触发写操作。
 */
import { useState } from 'react'
import {
  aliasImpactOf,
  declaringAgentsOf,
  findingFamiliesOf,
  planOf,
} from './advisor-model.ts'

import type {
  AdvisorAgent,
  AdvisorPanelProps,
  AdvisorPlan,
  AliasImpact,
  FindingFamilies,
} from './advisor-model.ts'

export interface AdvisorPanelState {
  readonly families: FindingFamilies
  readonly plan: AdvisorPlan | undefined
  readonly aliasImpact: AliasImpact
  readonly declaringAgents: readonly AdvisorAgent[]
  readonly switchKind: 'agent' | 'model'
  onSwitchKind(kind: 'agent' | 'model'): void
  onSelectAlias(alias: string): void
  onSelectTarget(target: string): void
}

export function useAdvisorPanel(props: AdvisorPanelProps): AdvisorPanelState {
  const { findings, assemblies, models, aliases, agents } = props
  const [switchKind, setSwitchKind] = useState<'agent' | 'model'>('agent')
  const [aliasDraft, setAliasDraft] = useState('')
  const [targetDraft, setTargetDraft] = useState('')

  const plan = planOf(assemblies, props.selectedAgent)
  const families = findingFamiliesOf(findings)
  const aliasImpact = aliasImpactOf(aliases, models, agents, aliasDraft, targetDraft)
  const declaringAgents = declaringAgentsOf(agents)

  return {
    families,
    plan,
    aliasImpact,
    declaringAgents,
    switchKind,
    onSwitchKind: setSwitchKind,
    onSelectAlias: (alias: string) => {
      setAliasDraft(alias)
      const next = aliasImpact.userAliases.find((a) => a.alias === alias)
      setTargetDraft(next?.targets[0] ?? '')
    },
    onSelectTarget: setTargetDraft,
  }
}
