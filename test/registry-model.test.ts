/**
 * Registry display-helper anchors (ticket #196). Server relation/query rules are
 * covered at the control seam in test/control-registry-view.test.ts; here we
 * keep only the client presentation helpers and the module boundary.
 */
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  formatRoute,
  healthLabel,
  layerRelationLabel,
  registryLayerLabel,
  rowKey,
  sameRoute,
} from '../src/client/chunks/registry/registry-model.ts'
import { TEST_DIGESTS } from './support/digests.ts'
import { viewOfSnapshot } from './support/registry-view.ts'
import { testT, testTEn } from './support/i18n.ts'

import type {
  AgentDefinition,
  AliasDeclaration,
  AliasDefinition,
  AliasRegistryLayerSnapshot,
  ModelDeclaration,
  ModelDefinition,
} from '../src/contract/index.ts'
import type { ControlSnapshot, RegistryRow, RegistryView } from '../src/control/index.ts'

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'
const USER_PATH = '/home/me/.dsh/agents/registry.yaml'

function modelDefinition(
  modelName: string,
  provider: string,
  model: string,
  options: { readonly source?: ModelDefinition['source']; readonly available?: boolean; readonly synthesized?: boolean } = {},
): ModelDefinition {
  const source = options.source ?? 'project-dsh'
  const path = source === 'built-in' ? undefined : source === 'project-dsh' ? PROJECT_PATH : USER_PATH
  return {
    modelName,
    provider,
    model,
    available: options.available ?? true,
    source,
    ...(path === undefined ? {} : { path }),
    ...(options.synthesized === true ? { synthesized: true } : {}),
  }
}

function aliasDefinition(
  alias: string,
  targets: readonly string[],
  source: AliasDefinition['source'] = 'project-dsh',
): AliasDefinition {
  return {
    alias,
    targets,
    source,
    ...(source === 'built-in' ? {} : { path: source === 'project-dsh' ? PROJECT_PATH : USER_PATH }),
  }
}

function rawModel(modelName: string, provider: string, model: string, available = true): ModelDeclaration {
  return { modelName, provider, model, available }
}

function rawAlias(alias: string, targets: readonly string[]): AliasDeclaration {
  return { alias, targets }
}

function layer(
  source: AliasRegistryLayerSnapshot['source'],
  models: readonly ModelDeclaration[] = [],
  aliases: readonly AliasDeclaration[] = [],
): AliasRegistryLayerSnapshot {
  return { source, path: source === 'project-dsh' ? PROJECT_PATH : USER_PATH, fileExists: true, models, aliases }
}

function agentDefinition(agentName: string, modelOrder: readonly string[]): AgentDefinition {
  return {
    agentName,
    name: agentName,
    description: '',
    body: '',
    digests: TEST_DIGESTS,
    modelOrder,
    source: 'project-agents',
    origin: 'user',
    providerId: 'project-agents',
    extra: {},
    path: `/work/.agents/${agentName}/agent.md`,
  }
}

function snapshot(): ControlSnapshot {
  return {
    models: [
      modelDefinition('fast', 'acme', 'chat'),
      modelDefinition('slow', 'acme', 'slow', { source: 'user-dsh', available: false }),
      modelDefinition('dsh-default', 'deepseek', 'chat', { source: 'built-in', synthesized: true }),
    ],
    aliases: [
      aliasDefinition('primary', ['fast']),
      aliasDefinition('legacy', ['slow'], 'user-dsh'),
      aliasDefinition('dsh-default', ['dsh-default'], 'built-in'),
    ],
    registryLayers: [
      layer('project-dsh', [rawModel('fast', 'acme', 'chat')], [rawAlias('primary', ['fast'])]),
      layer('user-dsh', [rawModel('slow', 'acme', 'slow', false)], [rawAlias('primary', ['slow']), rawAlias('legacy', ['slow'])]),
    ],
    agents: [agentDefinition('alpha', ['primary'])],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

function pick(rows: readonly RegistryRow[], name: string): RegistryRow {
  const row = rows.find((entry) => entry.name === name)
  if (row === undefined) throw new Error(`the fixture has no row named "${name}"`)
  return row
}

describe('展示词与稳定 UI key', () => {
  it('rowKey 与服务端 DTO 的行 key 同形，包含空间', () => {
    const snapshotValue = snapshot()
    const merged = viewOfSnapshot(snapshotValue, { space: 'merged', kind: 'alias' }).rows
    expect(rowKey('alias', 'merged', 'primary')).toBe('alias:merged:primary')
    expect(pick(merged, 'primary').key).toBe(rowKey('alias', 'merged', 'primary'))
  })

  it('层关系展示词随关系形态与译者座位变化', () => {
    const snapshotValue = snapshot()
    const merged = viewOfSnapshot(snapshotValue, { space: 'merged', kind: 'alias' }).rows
    const project = viewOfSnapshot(snapshotValue, { space: 'project', kind: 'alias' }).rows
    const user = viewOfSnapshot(snapshotValue, { space: 'user', kind: 'alias' }).rows
    expect(pick(merged, 'primary').layer).toMatchObject({ kind: 'shadows', count: 1 })
    expect(layerRelationLabel(testT, pick(merged, 'primary').layer)).toBe('遮蔽 1')
    expect(layerRelationLabel(testTEn, pick(merged, 'primary').layer)).toBe('Shadows 1')
    expect(layerRelationLabel(testT, pick(project, 'primary').layer)).toBe('覆盖 1')
    expect(layerRelationLabel(testTEn, pick(project, 'primary').layer)).toBe('Covers 1')
    expect(layerRelationLabel(testT, pick(user, 'primary').layer)).toBe('被覆盖')
    expect(layerRelationLabel(testTEn, pick(user, 'primary').layer)).toBe('Overridden')
    expect(layerRelationLabel(testT, pick(merged, 'legacy').layer)).toBe('')
  })

  it('层标签与健康词走译者座位', () => {
    expect(registryLayerLabel(testT, 'project-dsh')).toBe('project · .dsh')
    expect(registryLayerLabel(testT, 'user-dsh')).toBe('user · ~/.dsh')
    expect(registryLayerLabel(testT, 'built-in')).toBe('built-in')
    expect(registryLayerLabel(testTEn, 'project-dsh')).toBe('Project · .dsh')
    expect(registryLayerLabel(testTEn, 'user-dsh')).toBe('User · ~/.dsh')
    expect(registryLayerLabel(testTEn, 'built-in')).toBe('Built-in')
    expect(healthLabel(testT, undefined)).toBe('未判定')
    expect(healthLabel(testT, 'active')).toBe('正常')
    expect(healthLabel(testT, 'degraded')).toBe('降级')
    expect(healthLabel(testT, 'disabled')).toBe('已停用')
    expect(healthLabel(testTEn, undefined)).toBe('Not determined')
    expect(healthLabel(testTEn, 'active')).toBe('Healthy')
    expect(healthLabel(testTEn, 'degraded')).toBe('Degraded')
    expect(healthLabel(testTEn, 'disabled')).toBe('Disabled')
  })

  it('健康由服务端投影给出；观测 ready 时行与池继承同一答案', () => {
    const snapshotValue = snapshot()
    const withoutObservation: RegistryView = viewOfSnapshot(snapshotValue, { space: 'merged', kind: 'alias' })
    expect(pick(withoutObservation.rows, 'primary').health).toBeUndefined()
    const ready: RegistryView = viewOfSnapshot(
      snapshotValue,
      { space: 'merged', kind: 'alias' },
      { observations: { routes: [{ route: { provider: 'acme', model: 'chat' }, failures: 2 }] }, observedAt: 1000 },
    )
    const primary = pick(ready.rows, 'primary')
    expect(primary.health).toBe('degraded')
    if (primary.kind !== 'alias') throw new Error('expected alias row')
    expect(primary.pool[0]?.health).toBe('degraded')
    expect(healthLabel(testT, primary.health)).toBe('降级')
  })

  it('路线身份按 provider/model 结构比较，展示串不作身份键', () => {
    const left = { provider: 'a/b', model: 'c' }
    const right = { provider: 'a', model: 'b/c' }
    expect(formatRoute(left)).toBe('a/b/c')
    expect(formatRoute(right)).toBe('a/b/c')
    expect(sameRoute(left, right)).toBe(false)
    expect(sameRoute(left, { provider: 'a/b', model: 'c' })).toBe(true)
    expect(sameRoute(undefined, left)).toBe(false)
  })
})

describe('模块边界', () => {
  it('只留展示助手：无 React / host / node IO / 客户端行构造与查询求值', () => {
    const source = readFileSync(new URL('../src/client/chunks/registry/registry-model.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from\s+['"]react['"]/)
    expect(source).not.toMatch(/from\s+['"]node:/)
    expect(source).not.toMatch(/from\s+['"]@deepseek-ai\//)
    expect(source).not.toMatch(/buildAliasRows|buildModelRows|buildRegistryRows|evaluateRegistryQuery|SOURCE_RANK|healthByRoute/)
    const imports = [...source.matchAll(/import\s+(type\s+)?[^'"]*from\s+['"](\.\.?\/[^'"]+)['"]/g)]
      .flatMap((match) => (match[2] === undefined ? [] : [{ typeOnly: match[1] !== undefined, specifier: match[2] }]))
    expect(imports.filter((entry) => !entry.typeOnly)).toEqual([])
    expect(imports.filter((entry) => entry.typeOnly).map((entry) => entry.specifier))
      .toEqual(['../../../control/index.ts', '../../../dsh/client/chunk-contracts.ts'])
  })
})

describe('客户端 chunk 迁移守卫', () => {
  it('registry chunk 不再保留本地行推导 / 查询求值 / 组级多笔计划', () => {
    const banned = /buildAliasRows|buildModelRows|buildRegistryRows|evaluateRegistryQuery|SOURCE_RANK|declaredAvailableOf|effectiveGroupOf|triggersOf|modelGroupFactsOf|availabilityFactsOf|healthByRoute|groupTogglePlanOf|resolveGroupSelection|normalizeSelectionRecord/
    const files = [
      'registry-model.ts',
      'model-links.ts',
      'model-links.tsx',
      'model-detail.ts',
      'model-detail.tsx',
      'alias-detail.ts',
      'alias-detail.tsx',
      'group-selection-state.ts',
    ]
    for (const file of files) {
      const source = readFileSync(new URL(`../src/client/chunks/registry/${file}`, import.meta.url), 'utf8')
      expect(source, file).not.toMatch(banned)
    }
  })
})
