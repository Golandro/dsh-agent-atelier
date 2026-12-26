/**
 * 顾问面板的 UI 状态 hook（票 #217 从 AdvisorPanel 拆出）。
 *
 * 只收页面下传的纯 props，持有切换维度 / 别名草案 / 目标草案三个局部状态，
 * 并把快照派生委托给 advisor-model.ts；不读 client、不触发写操作。
 */
import { useState } from 'react'
import {
  aliasImpactOf,
  declaringAgentsOf,
  findingFamiliesOf,
  planOf,
} from './advisor-model.ts'

import type {
  AliasImpact,
  AdvisorPanelProps,
  FindingFamilies,
  SnapshotAgent,
  SnapshotPlan,
} from './advisor-model.ts'

export interface AdvisorPanelState {
  readonly families: FindingFamilies
  readonly plan: SnapshotPlan | undefined
  readonly aliasImpact: AliasImpact
  readonly declaringAgents: readonly SnapshotAgent[]
  readonly switchKind: 'agent' | 'model'
  onSwitchKind(kind: 'agent' | 'model'): void
  onSelectAlias(alias: string): void
  onSelectTarget(target: string): void
}

export function useAdvisorPanel(props: AdvisorPanelProps): AdvisorPanelState {
  const { snapshot } = props
  const [switchKind, setSwitchKind] = useState<'agent' | 'model'>('agent')
  const [aliasDraft, setAliasDraft] = useState('')
  const [targetDraft, setTargetDraft] = useState('')

  const plan = planOf(snapshot, props.selectedAgent)
  const families = findingFamiliesOf(snapshot)
  const aliasImpact = aliasImpactOf(snapshot, aliasDraft, targetDraft)
  const declaringAgents = declaringAgentsOf(snapshot)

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
