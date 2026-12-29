/**
 * #308 public contract of the model-group pure read narrow entry and the
 * model-group public entry. Only public entries are imported.
 */
import { describe, expect, it } from 'vitest'

import {
  MODEL_GROUP_STATE_FILE_NAME,
  createGenericPolicyManager,
  createPolicyManagement,
  readGroupFacts,
} from '../src/control/model-group/index.ts'
import {
  buildGroups,
  compareCodepoint,
  declaredGroupOf,
  effectiveDisabledByOf,
  modelGroupStateOf,
  normalizeSelectionRecord,
  resolveGroupSelection,
  unlinkSelectionEntry,
} from '../src/control/model-group/read.ts'
import { createPolicyManagers } from '../src/control/policy-management/index.ts'
import { GENERIC_MANAGER_ID, MANAGEMENT_API_VERSION, RESOURCE_KINDS } from '../src/contract/index.ts'
import { createMemoryFileSystem } from './support/memory.ts'

import type { ModelDeclaration, ModelDefinition } from '../src/contract/index.ts'
import type { PolicyManager } from '../src/contract/index.ts'

function model(overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    modelName: 'chat',
    provider: 'openai',
    model: 'gpt-5',
    available: true,
    source: 'project-dsh',
    path: '/proj/.dsh/agents/registry.yaml',
    ...overrides,
  }
}

function declaration(overrides: Partial<ModelDeclaration> = {}): ModelDeclaration {
  return {
    modelName: 'chat',
    provider: 'openai',
    model: 'gpt-5',
    available: true,
    ...overrides,
  }
}

describe('model-group pure read entry', () => {
  it('normalizes and resolves selection records without I/O', () => {
    expect(normalizeSelectionRecord({ mode: 'custom', active: ['a', 'a'] })).toEqual({ mode: 'custom', active: ['a'] })
    expect(normalizeSelectionRecord({ mode: 'custom', active: [] })).toEqual({ mode: 'none', active: [] })
    const resolution = resolveGroupSelection({
      groupKey: 'team',
      effectiveMembers: ['a', 'b'],
      state: { kind: 'explicit', record: { mode: 'custom', active: ['b', 'ghost'] }, source: { managerId: 'generic' } },
      defaultMode: 'all',
    })
    expect(resolution).toMatchObject({
      status: 'resolved',
      configured: true,
      mode: 'custom',
      active: ['b', 'ghost'],
      activeMembers: ['b'],
      staleActive: ['ghost'],
      orphan: false,
    })
    expect(unlinkSelectionEntry(resolution, 'b')).toEqual({ kind: 'updated', selection: { mode: 'custom', active: ['ghost'] } })
  })

  it('derives model group and disabled facts from narrowed entry + winner / row declarations', () => {
    expect(declaredGroupOf(undefined)).toBeUndefined()
    expect(declaredGroupOf(declaration({ modelGroup: 'team' }))).toBe('team')
    expect(effectiveDisabledByOf(true, false)).toBeNull()
    expect(effectiveDisabledByOf(false, false)).toBe('declaration')
    expect(effectiveDisabledByOf(false, undefined)).toBe('group')

    const winner = declaration({ available: false, modelGroup: 'team' })
    expect(modelGroupStateOf(model({ available: false, modelGroup: 'team' }), winner)).toEqual({
      declaredAvailable: false,
      declaredGroup: 'team',
      group: 'team',
      folded: false,
      effectiveDisabledBy: 'declaration',
    })
    const row = declaration({ modelGroup: undefined })
    expect(modelGroupStateOf(model({ available: false, modelName: 'row' }), declaration({ modelName: 'row', available: true, modelGroup: 'team' }), row)).toEqual({
      declaredAvailable: true,
      group: 'row',
      folded: true,
      effectiveDisabledBy: 'group',
    })
    expect(modelGroupStateOf(model({ available: false, modelName: 'row' }), declaration({ modelName: 'row', available: true }), declaration({ modelName: 'row', available: true }))).toMatchObject({
      declaredAvailable: true,
      group: 'row',
      folded: true,
      effectiveDisabledBy: 'group',
    })
  })

  it('builds pure group facts with members, triggers, selection source and opaque names', () => {
    const models = [
      model({ modelName: 'a', model: 'ma', available: false, modelGroup: 'team', path: '/p/reg' }),
      model({ modelName: 'b', model: 'mb', available: false, modelGroup: 'team', source: 'user-dsh', path: '/u/reg' }),
    ]
    const refs = new Map([
      ['a', [{ source: 'project-dsh' as const, path: '/p/reg', declaration: declaration({ modelName: 'a', model: 'ma', available: false, modelGroup: 'team' }) }]],
      ['b', [{ source: 'user-dsh' as const, path: '/u/reg', declaration: declaration({ modelName: 'b', model: 'mb', available: false, modelGroup: 'team' }) }]],
    ])
    const groups = buildGroups({ models, modelRefsByName: refs }, 'project-dsh', {
      facts: {
        team: {
          selection: resolveGroupSelection({
            groupKey: 'team',
            effectiveMembers: ['a', 'b'],
            state: { kind: 'explicit', record: { mode: 'custom', active: ['a'] }, source: { managerId: 'generic', layer: 'project-dsh' } },
            defaultMode: 'all',
          }),
          management: { kind: 'generic', status: 'linked' },
        },
      },
      diagnostics: [],
    })
    expect(Object.keys(groups)).toEqual(['team'])
    expect(groups['team']?.members.map((member) => member.name)).toEqual(['a', 'b'])
    expect(groups['team']?.members.map((member) => member.active)).toEqual([true, false])
    expect(groups['team']?.members.map((member) => member.trigger)).toEqual([true, true])
    expect(groups['team']?.activeMembers).toEqual(['a'])
    expect(groups['team']?.selection).toEqual({ mode: 'custom', configured: true, active: ['a'] })
    expect(groups['team']?.selectionSource).toEqual({ managerId: 'generic', layer: 'project-dsh' })
    expect(groups['team']?.triggers.map((trigger) => trigger.name)).toEqual(['a', 'b'])
    expect(groups['team']?.available).toBe(false)
    expect(groups['team']?.opaque).toEqual([])
    expect(compareCodepoint('a', 'b')).toBe(-1)
    expect(compareCodepoint('b', 'a')).toBe(1)
    expect(compareCodepoint('a', 'a')).toBe(0)
  })
})

describe('model-group public entry', () => {
  it('exposes the generic manager, management route and group read seam', async () => {
    expect(MODEL_GROUP_STATE_FILE_NAME).toBe('model-groups.yaml')
    const generic = createGenericPolicyManager({ fileSystem: createMemoryFileSystem().fileSystem })
    expect(generic.id).toBe(GENERIC_MANAGER_ID)
    expect(generic.apiVersion).toBe(MANAGEMENT_API_VERSION)
    expect(generic.resources).toEqual([...RESOURCE_KINDS])
    const managers = createPolicyManagers(generic)
    const management = createPolicyManagement(managers)
    expect(management.genericManager).toBe(generic)
    const reads = await readGroupFacts({
      groups: [{ groupKey: 'team', effectiveMembers: ['a'] }],
      managers,
      scope: 'project',
      context: { projectRoot: '/p', dshHome: '/h' },
    })
    expect(reads.facts['team']?.management).toEqual({ kind: 'generic', status: 'linked' })

    const fake: PolicyManager = {
      ...generic,
      id: 'external',
      listLayers: () => [],
    }
    expect(typeof fake.readGroupSelection).toBe('function')
  })
})
