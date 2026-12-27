/**
 * 票 #217：顾问面板拆出的纯派生 / 展示词助手（advisor-model.ts）的回归。
 */
import { describe, expect, it } from 'vitest'

import { planAssembly } from '../src/assembly/index.ts'
import {
  aliasImpactOf,
  breakpointDimensions,
  declaringAgentsOf,
  dimensionLabel,
  findingFamiliesOf,
  placementLabel,
  planOf,
  sectionDependencies,
  sectionLabel,
  switchLabel,
} from '../src/client/features/advisor-model.ts'
import { testT, testTEn } from './support/i18n.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { agentResourceFrom, modelResourceFrom } from './support/read-responses.ts'

import type { AgentDefinition, AliasDefinition, AssemblySession, ModelDefinition } from '../src/contract/index.ts'
import type { AssembliesPayload, ControlFinding } from '../src/control/index.ts'

const ATLAS: AgentDefinition = {
  agentName: 'atlas',
  name: 'Atlas',
  description: 'reviewer',
  body: '',
  modelOrder: ['smart', 'legacy'],
  requiredTools: ['read', 'edit'],
  skills: ['tdd'],
  source: 'project-dsh',
  origin: 'user',
  providerId: 'test',
  extra: {},
  path: '/work/.dsh/agents/atlas/atlas.agent.md',
  digests: TEST_DIGESTS,
}

const PLAIN: AgentDefinition = {
  ...ATLAS,
  agentName: 'plain',
  name: 'Plain',
  modelOrder: undefined,
  requiredTools: [],
  skills: [],
  path: '/work/.dsh/agents/plain/plain.agent.md',
}

const CHAT: ModelDefinition = {
  modelName: 'chat',
  provider: 'deepseek',
  model: 'deepseek-chat',
  available: true,
  source: 'user-dsh',
}

const ALT: ModelDefinition = {
  modelName: 'alt',
  provider: 'acme',
  model: 'alt-chat',
  available: false,
  source: 'user-dsh',
}

const SMART: AliasDefinition = { alias: 'smart', targets: ['chat'], source: 'user-dsh' }
const LEGACY: AliasDefinition = { alias: 'legacy', targets: ['alt'], source: 'user-dsh' }
const BUILTIN: AliasDefinition = { alias: 'dsh-default', targets: ['chat'], source: 'built-in' }

const SESSION: AssemblySession = {
  agent: ATLAS,
  parameters: {
    route: { provider: 'deepseek', model: 'deepseek-chat' },
    persona: 'review',
  },
  model: CHAT,
}

interface AdvisorSlices {
  readonly agents: readonly ReturnType<typeof agentResourceFrom>[]
  readonly models: readonly ReturnType<typeof modelResourceFrom>[]
  readonly aliases: readonly AliasDefinition[]
  readonly findings: readonly ControlFinding[]
  readonly assemblies: AssembliesPayload['assemblies']
}

function slices(overrides: Partial<AdvisorSlices> = {}): AdvisorSlices {
  return {
    agents: [agentResourceFrom(ATLAS), agentResourceFrom(PLAIN)],
    models: [modelResourceFrom(CHAT), modelResourceFrom(ALT)],
    aliases: [SMART, LEGACY, BUILTIN],
    findings: [
      { origin: 'cross-layer', finding: { code: 'unknown-alias', severity: 'error', message: 'bad', agentName: 'atlas' } },
      { origin: 'cross-layer', finding: { code: 'unused-alias', severity: 'hint', message: 'unused', agentName: 'atlas' } },
      { origin: 'agent-scan', diagnostic: { code: 'missing-tool', message: 'missing', agentName: 'atlas' } },
      { origin: 'registry-layer', diagnostic: { code: 'shadowed', message: 'shadow' } },
    ] as unknown as ControlFinding[],
    assemblies: { atlas: planAssembly(SESSION) },
    ...overrides,
  }
}

describe('advisor-model 纯派生', () => {
  it('发现按三个家族分组并统计 severity', () => {
    const families = findingFamiliesOf(slices().findings)
    expect(families.crossLayer.map((item) => item.finding.code)).toEqual(['unknown-alias', 'unused-alias'])
    expect(families.crossErrors).toBe(1)
    expect(families.crossHints).toBe(1)
    expect(families.agentScan.map((item) => item.diagnostic.code)).toEqual(['missing-tool'])
    expect(families.registryLayer.map((item) => item.diagnostic.code)).toEqual(['shadowed'])
    expect(findingFamiliesOf(slices({ findings: [] }).findings)).toMatchObject({
      crossLayer: [], agentScan: [], registryLayer: [], crossErrors: 0, crossHints: 0,
    })
  })

  it('别名影响预览排除 built-in、默认取首个用户别名，失效目标草案回落到当前目标', () => {
    const base = slices()
    const initial = aliasImpactOf(base.aliases, base.models, base.agents, '', '')
    expect(initial.userAliases.map((a) => a.alias)).toEqual(['smart', 'legacy'])
    expect(initial.aliasDef?.alias).toBe('smart')
    expect(initial.aliasName).toBe('smart')
    expect(initial.currentTarget).toBe('chat')
    expect(initial.targetName).toBe('chat')
    expect(initial.before?.modelName).toBe('chat')
    expect(initial.after?.modelName).toBe('chat')
    expect(initial.affectedAgents).toEqual(['atlas'])
    expect(initial.impactVisible).toBe(true)

    const switched = aliasImpactOf(base.aliases, base.models, base.agents, 'legacy', '')
    expect(switched.aliasName).toBe('legacy')
    expect(switched.currentTarget).toBe('alt')
    expect(switched.targetName).toBe('alt')
    expect(switched.after?.modelName).toBe('alt')

    const staleDraft = aliasImpactOf(base.aliases, base.models, base.agents, 'smart', 'gone')
    expect(staleDraft.targetName).toBe('chat')
    const remapped = aliasImpactOf(base.aliases, base.models, base.agents, 'smart', 'alt')
    expect(remapped.targetName).toBe('alt')
    expect(remapped.after?.modelName).toBe('alt')
    expect(remapped.after?.available).toBe(false)
  })

  it('无用户别名时影响预览为不可见；声明清单只列带工具/技能声明的 agent', () => {
    const base = slices()
    const builtinOnly = aliasImpactOf([BUILTIN], base.models, base.agents, '', '')
    expect(builtinOnly.userAliases).toEqual([])
    expect(builtinOnly.aliasDef).toBeUndefined()
    expect(builtinOnly.aliasName).toBe('')
    expect(builtinOnly.affectedAgents).toEqual([])
    expect(builtinOnly.impactVisible).toBe(false)

    expect(declaringAgentsOf(base.agents).map((agent) => agent.agentName)).toEqual(['atlas'])
    expect(declaringAgentsOf(slices({ agents: [agentResourceFrom(PLAIN)] }).agents)).toEqual([])
  })

  it('planOf 只按 selectedAgent 取规划切片，不选中 / 缺失为 undefined', () => {
    const base = slices()
    expect(planOf(base.assemblies, 'atlas')).toBe(base.assemblies.atlas)
    expect(planOf(base.assemblies, 'plain')).toBeUndefined()
    expect(planOf(base.assemblies, null)).toBeUndefined()
  })

  it('展示词助手与断点维度派生', () => {
    const plan = planAssembly(SESSION)
    expect(sectionLabel(testT, 'atelier:model-sys')).toBe(testT('advisor.section.modelSys'))
    expect(sectionLabel(testTEn, 'custom:section')).toBe('custom:section')
    expect(dimensionLabel(testT, 'model')).toBe(testT('advisor.dimension.model'))
    expect(dimensionLabel(testTEn, 'tools')).toBe(testTEn('advisor.dimension.tools'))
    expect(placementLabel(testT, true)).toBe(testT('advisor.plan.placementRegistered'))
    expect(placementLabel(testT, false)).toBe(testT('advisor.plan.placementAnchor'))
    expect(switchLabel(testT, 'agent')).toBe(testT('advisor.plan.switchAgent'))
    expect(switchLabel(testT, 'model')).toBe(testT('advisor.plan.switchModel'))

    const bySection = breakpointDimensions(plan)
    for (const breakpoint of plan.breakpoints) {
      expect(bySection.get(breakpoint.section)).toContain(breakpoint.dimension)
    }
    const tail = plan.sections.find((section) => section.variesWith.length === 0)
    if (tail !== undefined) expect(sectionDependencies(testT, tail)).toBe(testT('advisor.section.naturalTail'))
    const varies = plan.sections.find((section) => section.variesWith.length > 1)
    if (varies !== undefined) expect(sectionDependencies(testT, varies)).toBe(varies.variesWith.join(' / '))
  })
})
